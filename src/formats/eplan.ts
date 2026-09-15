import type { CadRuntime } from "../runtime";

type BrowserProjectFile = {
  readonly name: string;
  readonly path: string;
  readonly length: number;
  read(): Promise<Uint8Array>;
};

type EplanReadResult = {
  readonly format: string;
  readonly project: any;
  readonly drawings: readonly any[];
  readonly symbolDefinitions: readonly any[];
  readonly formDefinitions: readonly any[];
  readonly graphicLayers: readonly any[];
  readonly availableLanguageCodes?: readonly string[];
  readonly preferredLanguageCode?: string;
};

type EplanProgress = (status: string, progress: number) => void;

const MAX_EXTRACTED_FILES = 100_000;
const MAX_EXTRACTED_BYTES = 1024 * 1024 * 1024;
const browserFileBytes = new WeakMap<File, Promise<Uint8Array>>();

function readBrowserFile(file: File): Promise<Uint8Array> {
  let bytes = browserFileBytes.get(file);
  if (bytes === undefined) {
    bytes = file.arrayBuffer().then((buffer) => new Uint8Array(buffer));
    browserFileBytes.set(file, bytes);
  }
  return bytes;
}

export type EplanWorkspace = {
  readonly result: EplanReadResult;
  readonly pagesByPath: ReadonlyMap<string, {
    page: any;
    drawing: any;
    renderResult?: any;
    unresolvedSymbolDiagnostics: readonly Record<string, unknown>[];
  }>;
  /** Resolves expensive form/symbol/autoconnection geometry once, when a page is opened. */
  readonly resolvePage: (path: string) => {
    page: any;
    drawing: any;
    renderResult?: any;
    unresolvedSymbolDiagnostics: readonly Record<string, unknown>[];
  } | undefined;
  readonly roots: readonly { path: string; label: string; kind: string }[];
  readonly availableLanguageCodes: readonly string[];
  readonly preferredLanguageCode?: string;
};

export type EplanWorkspaceOptions = {
  readonly preferredLanguageCode?: string;
};

function selectedPath(file: File) {
  return ((file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name).replace(/\\/g, "/");
}

function projectRelativeFiles(files: readonly File[]) {
  const paths = files.map(selectedPath);
  const firstSegments = paths.map((path) => path.includes("/") ? path.slice(0, path.indexOf("/")) : "");
  const commonRoot = firstSegments[0] && firstSegments.every((segment) => segment === firstSegments[0]) ? `${firstSegments[0]}/` : "";
  return files.map((file, index) => ({ file, path: commonRoot ? paths[index].slice(commonRoot.length) : paths[index] }));
}

function browserProjectFile(file: File, path = file.name): BrowserProjectFile {
  return {
    name: path.slice(path.lastIndexOf("/") + 1),
    path,
    length: file.size,
    read: () => readBrowserFile(file),
  };
}

function browserProjectDirectory(files: readonly File[]) {
  const entries = projectRelativeFiles(files);
  const byPath = new Map(entries.map(({ file, path }) => [path.toLocaleLowerCase(), browserProjectFile(file, path)]));
  const directories = new Set<string>([""]);
  for (const { path } of entries) {
    const segments = path.split("/");
    for (let count = 1; count < segments.length; count += 1) directories.add(segments.slice(0, count).join("/"));
  }
  const create = (path: string): any => ({
    name: path.slice(path.lastIndexOf("/") + 1),
    path,
    getFiles: async () => entries
      .filter((entry) => entry.path.slice(0, Math.max(entry.path.lastIndexOf("/"), 0)) === path)
      .map((entry) => byPath.get(entry.path.toLocaleLowerCase())),
    getDirectories: async () => [...directories]
      .filter((candidate) => candidate && candidate.slice(0, Math.max(candidate.lastIndexOf("/"), 0)) === path)
      .map(create),
    getFile: async (relativePath: string) => byPath.get((path ? `${path}/${relativePath}` : relativePath).replace(/\\/g, "/").toLocaleLowerCase()),
    getDirectory: async (relativePath: string) => {
      const candidate = (path ? `${path}/${relativePath}` : relativePath).replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
      return directories.has(candidate) ? create(candidate) : undefined;
    },
  });
  return create("");
}

function extractedFile(data: Uint8Array, path: string) {
  const bytes = data.slice();
  const file = new File([bytes.buffer], path.slice(path.lastIndexOf("/") + 1));
  browserFileBytes.set(file, Promise.resolve(bytes));
  try {
    Object.defineProperty(file, "webkitRelativePath", { configurable: true, value: path });
    return file;
  } catch {
    return file;
  }
}

/** The decoder and its WASM binary are fetched only when a P8 backup is opened. */
async function extractZw1(file: File, onProgress?: EplanProgress) {
  onProgress?.("Loading 7-Zip decoder…", 24);
  const moduleUrl = new URL(`${import.meta.env.BASE_URL}vendor/7z-wasm/7zz.es6.js`, window.location.href).href;
  const { default: createSevenZip } = await import(/* @vite-ignore */ moduleUrl) as { default: import("7z-wasm").SevenZipModuleFactory };
  const output: string[] = [];
  const sevenZip = await createSevenZip({
    print: (line) => output.push(line),
    printErr: (line) => output.push(line),
  });
  const archivePath = "/project.zw1";
  const outputPath = "/eplan";
  sevenZip.FS.writeFile(archivePath, await readBrowserFile(file));
  sevenZip.FS.mkdir(outputPath);
  onProgress?.(`Extracting ${file.name}…`, 32);
  const callMain = sevenZip.callMain as unknown as (args: string[]) => number;
  const exitCode = callMain(["x", archivePath, `-o${outputPath}`, "-y", "-bd", "-bb0"]);
  if (exitCode) throw new Error(`7-Zip could not extract ${file.name} (exit code ${exitCode}). ${output.slice(-2).join(" ")}`.trim());

  const files: File[] = [];
  let extractedBytes = 0;
  const collect = (directory: string, prefix = "") => {
    for (const name of sevenZip.FS.readdir(directory).filter((entry) => entry !== "." && entry !== "..").sort((left, right) => left.localeCompare(right, undefined, { numeric: true }))) {
      const sourcePath = `${directory}/${name}`;
      const relativePath = prefix ? `${prefix}/${name}` : name;
      const stat = sevenZip.FS.lstat(sourcePath);
      if (sevenZip.FS.isDir(stat.mode)) {
        collect(sourcePath, relativePath);
      } else if (sevenZip.FS.isFile(stat.mode)) {
        if (files.length >= MAX_EXTRACTED_FILES) throw new Error(`The EPLAN backup contains more than ${MAX_EXTRACTED_FILES.toLocaleString()} files.`);
        extractedBytes += stat.size;
        if (extractedBytes > MAX_EXTRACTED_BYTES) throw new Error("The EPLAN backup expands beyond the 1 GiB browser safety limit.");
        files.push(extractedFile(sevenZip.FS.readFile(sourcePath), relativePath));
      }
    }
  };
  collect(outputPath);
  if (!files.length) throw new Error(`The EPLAN backup ${file.name} did not contain any files.`);
  onProgress?.(`Reading extracted EPLAN project…`, 42);
  return files;
}

function pageRootPath(page: any, index: number) {
  const safeName = String(page.name || `Page ${index + 1}`).replace(/[\\/:*?"<>|]+/g, "_");
  return `EPLAN/${String(index + 1).padStart(4, "0")} - ${safeName}.eplan`;
}

function workspaceFromResult(Eplan: any, ElectricalGraphics: any, result: EplanReadResult): EplanWorkspace {
  const drawingByPage = new Map(result.drawings.map((drawing) => [drawing.pageId, drawing]));
  const renderResultByPage = new Map<string, any>();
  const definitionIds = new Set(result.symbolDefinitions.map((definition: any) => definition.symbolDefinitionId));
  const pagesByPath = new Map<string, {
    page: any;
    drawing: any;
    renderResult?: any;
    unresolvedSymbolDiagnostics: readonly Record<string, unknown>[];
  }>();
  const roots = result.project.pages.map((page: any, index: number) => {
    const path = pageRootPath(page, index);
    const drawing = drawingByPage.get(page.id) ?? { pageId: page.id, elements: [] };
    const unresolvedSymbolDiagnostics = drawing.elements
      .filter((element: any) => element instanceof ElectricalGraphics.SymbolGraphicElement &&
        !definitionIds.has(element.symbolDefinitionId))
      .map((element: any) => ({
        kind: "unresolved-symbol",
        elementId: element.id,
        symbolDefinitionId: element.symbolDefinitionId,
        routingOnly: element.isConnectionRoutingSymbol === true,
        ...sourceMetadata(element.source),
      }));
    pagesByPath.set(path.toLocaleLowerCase(), {
      page,
      drawing,
      unresolvedSymbolDiagnostics: Object.freeze(unresolvedSymbolDiagnostics),
    });
    return { path, label: page.name || `Page ${index + 1}`, kind: "EPLAN page drawing", hasGraphics: drawing.elements.length > 0, index };
  }).sort((left: any, right: any) => Number(!left.hasGraphics) - Number(!right.hasGraphics) || left.index - right.index)
    .map(({ path, label, kind }: any) => ({ path, label, kind }));
  const resolvePage = (path: string) => {
    const entry = pagesByPath.get(path.toLocaleLowerCase());
    if (!entry || result.format !== "p8") return entry;
    let renderResult = renderResultByPage.get(entry.page.id);
    if (renderResult === undefined) {
      renderResult = Eplan.EplanProjectDrawingResolver.resolveElectricalSchematicWithMetadata(result, entry.drawing);
      renderResultByPage.set(entry.page.id, renderResult);
    }
    return { ...entry, renderResult };
  };
  return {
    result,
    pagesByPath,
    resolvePage,
    roots,
    availableLanguageCodes: Object.freeze([...(result.availableLanguageCodes ?? [])]),
    ...(result.preferredLanguageCode === undefined ? {} : { preferredLanguageCode: result.preferredLanguageCode }),
  };
}

export function isExtractedEplanSelection(files: readonly File[]) {
  return extractedEplanFolderSelection(files) !== undefined;
}

function extractedEplanFolderSelection(files: readonly File[]) {
  const entries = projectRelativeFiles(files);
  const normalizedPaths = new Set(entries.map(({ path }) => path.replace(/\\/g, "/").toLocaleLowerCase()));
  const projectPaths = [...new Set(entries
    .map(({ path }) => path.replace(/\\/g, "/"))
    .filter((path) => path.toLocaleLowerCase() === "_bakinfo.xml" || path.toLocaleLowerCase().endsWith("/_bakinfo.xml"))
    .map((path) => path.slice(0, Math.max(0, path.lastIndexOf("/")))))]
    .filter((path) => normalizedPaths.has(path ? `${path.toLocaleLowerCase()}/page.eod` : "page.eod"));
  if (projectPaths.length !== 1) return undefined;

  const root = browserProjectDirectory(files);
  const projectPath = projectPaths[0];
  const directoryPaths = new Set<string>();
  for (const { path } of entries) {
    const segments = path.replace(/\\/g, "/").split("/");
    for (let count = 1; count < segments.length; count += 1) directoryPaths.add(segments.slice(0, count).join("/"));
  }
  const overridePaths = [...directoryPaths]
    .filter((path) => path.toLocaleLowerCase().endsWith(".sdb"))
    .filter((path) => {
      const parent = path.slice(0, Math.max(0, path.lastIndexOf("/")));
      return parent.toLocaleLowerCase() !== projectPath.toLocaleLowerCase();
    })
    .sort((left, right) => left.localeCompare(right, undefined, { numeric: true }));
  return { root, projectPath, overridePaths };
}

export async function openEplanWorkspace(runtime: CadRuntime, files: readonly File[], onProgress?: EplanProgress,
  options: EplanWorkspaceOptions = {}): Promise<EplanWorkspace | undefined> {
  const { Eplan, ElectricalGraphics } = runtime;
  const folderSelection = extractedEplanFolderSelection(files);
  if (folderSelection) {
    const directory = folderSelection.projectPath
      ? await folderSelection.root.getDirectory(folderSelection.projectPath)
      : folderSelection.root;
    if (!directory) throw new Error(`The selected EPLAN project folder '${folderSelection.projectPath}' is unavailable.`);
    const overrides = (await Promise.all(folderSelection.overridePaths
      .map((path) => folderSelection.root.getDirectory(path))))
      .filter((candidate) => candidate !== undefined);
    const detection = await Eplan.EplanProjectReader.detectDirectory(directory);
    if (!detection.canRead) throw new Error(detection.diagnostic || "The selected folder is not a readable extracted EPLAN P8 project.");
    return workspaceFromResult(Eplan, ElectricalGraphics, await Eplan.EplanProjectReader.readDirectory(directory, {
      p8SymbolDatabaseOverrides: overrides,
      preferredLanguageCode: options.preferredLanguageCode,
    }));
  }

  const candidates = files.filter((file) => /\.(?:z13|zw1)$/i.test(file.name));
  if (files.length === 1 && /\.zip$/i.test(files[0].name)) candidates.push(files[0]);
  for (const file of candidates) {
    const source = browserProjectFile(file);
    const detection = await Eplan.EplanProjectReader.detectFile(source);
    if (detection.canRead) return workspaceFromResult(
      Eplan, ElectricalGraphics, await Eplan.EplanProjectReader.readFile(source));
    if (/\.zw1$/i.test(file.name)) {
      const extracted = await extractZw1(file, onProgress);
      const directory = browserProjectDirectory(extracted);
      const directoryDetection = await Eplan.EplanProjectReader.detectDirectory(directory);
      if (!directoryDetection.canRead) throw new Error(directoryDetection.diagnostic || "The EPLAN P8 backup does not contain a readable project.");
      return workspaceFromResult(Eplan, ElectricalGraphics, await Eplan.EplanProjectReader.readDirectory(directory, {
        preferredLanguageCode: options.preferredLanguageCode,
      }));
    }
  }
  return undefined;
}

function sourceMetadata(source: any) {
  return source ? {
    sourcePath: source.filePath,
    sourceFormat: source.formatId,
    nativeObjectId: source.nativeObjectId,
    recordIndex: source.recordIndex,
    byteOffset: source.byteOffset,
  } : {};
}

function lineObject(THREE: any, points: readonly any[], material: any, closed = false) {
  const vertices = points.map((point) => new THREE.Vector3(point.xMillimeters, point.yMillimeters, 0));
  const pattern = material.userData?.eplanDashPattern as readonly number[] | undefined;
  if (pattern?.length && vertices.length > 1) {
    const segments: any[] = [];
    const path = closed ? [...vertices, vertices[0]] : vertices;
    let patternIndex = 0;
    let patternRemaining = pattern[0];
    let drawing = true;
    for (let index = 1; index < path.length; index += 1) {
      const first = path[index - 1];
      const second = path[index];
      const length = first.distanceTo(second);
      if (length <= Number.EPSILON) continue;
      const direction = second.clone().sub(first).normalize();
      let offset = 0;
      while (offset < length - Number.EPSILON) {
        const step = Math.min(patternRemaining, length - offset);
        if (drawing && step > Number.EPSILON) {
          segments.push(first.clone().addScaledVector(direction, offset));
          segments.push(first.clone().addScaledVector(direction, offset + step));
        }
        offset += step;
        patternRemaining -= step;
        if (patternRemaining <= Number.EPSILON) {
          patternIndex = (patternIndex + 1) % pattern.length;
          patternRemaining = pattern[patternIndex];
          drawing = patternIndex % 2 === 0;
        }
      }
    }
    return new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(segments), material);
  }
  const geometry = new THREE.BufferGeometry().setFromPoints(vertices);
  const line = closed ? new THREE.LineLoop(geometry, material) : new THREE.Line(geometry, material);
  return line;
}

function appendLineSegments(target: number[], points: readonly any[], material: any, closed = false) {
  if (points.length < 2) return;
  const pattern = material.userData?.eplanDashPattern as readonly number[] | undefined;
  let patternIndex = 0;
  let patternRemaining = pattern?.[0] ?? 0;
  let drawing = true;
  const segmentCount = closed ? points.length : points.length - 1;
  for (let index = 0; index < segmentCount; index += 1) {
    const first = points[index];
    const second = points[(index + 1) % points.length];
    const firstX = first.xMillimeters;
    const firstY = first.yMillimeters;
    const deltaX = second.xMillimeters - firstX;
    const deltaY = second.yMillimeters - firstY;
    const length = Math.hypot(deltaX, deltaY);
    if (length <= Number.EPSILON) continue;
    if (!pattern?.length) {
      target.push(firstX, firstY, 0, second.xMillimeters, second.yMillimeters, 0);
      continue;
    }
    let offset = 0;
    while (offset < length - Number.EPSILON) {
      const step = Math.min(patternRemaining, length - offset);
      if (drawing && step > Number.EPSILON) {
        const from = offset / length;
        const to = (offset + step) / length;
        target.push(firstX + deltaX * from, firstY + deltaY * from, 0,
          firstX + deltaX * to, firstY + deltaY * to, 0);
      }
      offset += step;
      patternRemaining -= step;
      if (patternRemaining <= Number.EPSILON) {
        patternIndex = (patternIndex + 1) % pattern.length;
        patternRemaining = pattern[patternIndex];
        drawing = patternIndex % 2 === 0;
      }
    }
  }
}

function dashPattern(element: any) {
  const units = [undefined, [4, 2], [1, 2], [4, 2, 1, 2], [4, 2, 1, 2, 1, 2], [4, 2, 1, 2, 1, 4], [8, 2, 1, 2]][element.strokeStyle ?? 0] as readonly number[] | undefined;
  if (!units) return undefined;
  const factor = element.strokePatternLengthMillimeters === undefined
    ? element.strokePatternScaleFactor ?? 1
    : element.strokePatternLengthMillimeters / units.reduce((sum, item) => sum + item, 0);
  return units.map((unit) => unit * factor);
}

function filledShape(THREE: any, points: readonly { x: number; y: number }[], material: any) {
  if (points.length < 3) return undefined;
  const shape = new THREE.Shape();
  shape.moveTo(points[0].x, points[0].y);
  for (const point of points.slice(1)) shape.lineTo(point.x, point.y);
  shape.closePath();
  return new THREE.Mesh(new THREE.ShapeGeometry(shape), material);
}

function filledShapeWithOutline(
  THREE: any,
  points: readonly { x: number; y: number }[],
  fillMaterial: any,
  lineMaterial: any,
  outlineClosed = true,
) {
  const fill = filledShape(THREE, points, fillMaterial);
  if (!fill) return lineObject(THREE, points.map((point) => ({ xMillimeters: point.x, yMillimeters: point.y })), lineMaterial, outlineClosed);
  const group = new THREE.Group();
  fill.position.z = -0.01;
  group.add(fill);
  group.add(lineObject(THREE, points.map((point) => ({ xMillimeters: point.x, yMillimeters: point.y })), lineMaterial, outlineClosed));
  return group;
}

function rotatePoints(points: readonly { x: number; y: number }[], centerX: number, centerY: number, degrees = 0) {
  if (!degrees) return points;
  const radians = degrees * Math.PI / 180;
  const cosine = Math.cos(radians);
  const sine = Math.sin(radians);
  return points.map((point) => {
    const x = point.x - centerX;
    const y = point.y - centerY;
    return { x: centerX + x * cosine - y * sine, y: centerY + x * sine + y * cosine };
  });
}

function ellipsePoints(THREE: any, centerX: number, centerY: number, radiusX: number, radiusY: number, start = 0, end = Math.PI * 2) {
  return new THREE.EllipseCurve(centerX, centerY, radiusX, radiusY, start, end, false, 0).getPoints(Math.max(24, Math.ceil(Math.abs(end - start) * 10)));
}

function textSprite(THREE: any, element: any, color: number, cache: Map<string, { material: any; aspect: number }>) {
  const display = String(element.text).replace(/\r/g, "").split("\n");
  const lineSpacing = Math.max(0.1, (element.rowSpacingPercent ?? 120) / 100);
  const cssColor = `#${color.toString(16).padStart(6, "0")}`;
  const key = `${cssColor}:${lineSpacing}:${display.join("\n")}`;
  let cached = cache.get(key);
  if (!cached) {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d")!;
    const fontSize = 40;
    context.font = `${fontSize}px Arial, sans-serif`;
    const width = Math.min(2048, Math.max(32, ...display.map((line) => Math.ceil(context.measureText(line).width + 16))));
    const lineAdvance = fontSize * lineSpacing;
    const height = Math.max(48, Math.ceil(fontSize + Math.max(0, display.length - 1) * lineAdvance + 8));
    canvas.width = width;
    canvas.height = height;
    context.font = `${fontSize}px Arial, sans-serif`;
    context.fillStyle = cssColor;
    context.textBaseline = "top";
    display.forEach((line, index) => context.fillText(line, 8, 4 + index * lineAdvance, width - 16));
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.minFilter = THREE.LinearFilter;
    cached = { material: new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false }), aspect: width / height };
    cache.set(key, cached);
  }
  const sprite = new THREE.Sprite(cached.material);
  const textHeight = element.heightMillimeters ?? 2.5;
  const blockHeight = textHeight * (1 + Math.max(0, display.length - 1) * lineSpacing);
  sprite.scale.set(blockHeight * cached.aspect, blockHeight, 1);
  const justification = element.justification ?? 10;
  const column = (justification - 1) % 3;
  const row = justification <= 3 ? 0 : justification <= 6 ? 1 : justification <= 9 ? 2 : 3;
  sprite.center.set(column === 0 ? 0 : column === 1 ? 0.5 : 1, row === 0 ? 1 : row === 1 ? 0.5 : row === 2 ? 0 : 0.2);
  sprite.material = cached.material.clone();
  sprite.material.rotation = THREE.MathUtils.degToRad(element.rotationDegrees ?? 0);
  sprite.renderOrder = 50;
  return sprite;
}

function applyElementMetadata(object: any, element: any, electricalFunction?: any, device?: any) {
  object.name = electricalFunction?.designation || `${element.constructor?.name?.replace(/GraphicElement$/, "") || "Graphic"} ${element.id}`;
  object.userData.eplan = {
    kind: element.constructor?.name?.replace(/GraphicElement$/, " graphic") || "page graphic",
    elementId: element.id,
    ...(element.symbolDefinitionId ? { symbolDefinition: element.symbolDefinitionId } : {}),
    ...(element.text ? { text: element.text } : {}),
    ...(element.nativePath ? { imagePath: element.nativePath, comment: element.comment } : {}),
    ...(electricalFunction ? {
      functionId: electricalFunction.id,
      designation: electricalFunction.designation,
      terminalOrPin: electricalFunction.terminalOrPinDesignation,
      plcAddress: electricalFunction.plcAddress,
      plcDataType: electricalFunction.plcDataType,
      plcChannel: electricalFunction.plcChannelDesignation,
      cableOrConduitType: electricalFunction.cableOrConduitType,
      device: device?.designation,
    } : {}),
    ...sourceMetadata(element.source),
  };
  object.traverse?.((child: any) => {
    child.name ||= object.name;
    child.userData.eplan ||= object.userData.eplan;
  });
}

export function createEplanPageGroup(runtime: CadRuntime, workspace: EplanWorkspace, path: string) {
  const { THREE, ElectricalGraphics } = runtime;
  const entry = workspace.resolvePage(path);
  if (!entry) throw new Error(`The EPLAN page ${path} is unavailable.`);
  const { page, drawing, renderResult, unresolvedSymbolDiagnostics } = entry;
  const project = workspace.result.project;
  const sourceSymbols = drawing.elements.filter((element: any) =>
    element instanceof ElectricalGraphics.SymbolGraphicElement);
  const routingHelpers = sourceSymbols.filter((element: any) => element.isConnectionRoutingSymbol);
  const renderDrawing = renderResult?.drawing ?? drawing;
  const functionsByGraphic = new Map<string, any>();
  for (const fn of project.functions) {
    if (fn.pageId !== page.id) continue;
    for (const graphic of fn.graphics) if (graphic.pageId === page.id) functionsByGraphic.set(graphic.elementId, fn);
  }
  const devicesById = new Map(project.devices.map((device: any) => [device.id, device]));
  const group = new THREE.Group();
  group.name = page.name || path;
  group.userData.eplan = {
    kind: "EPLAN page drawing",
    project: project.name,
    generation: workspace.result.format === "p8" ? "EPLAN P8" : "EPLAN 4/5",
    pageId: page.id,
    pageName: page.name,
    description: page.description,
    functionsOnPage: project.functions.filter((fn: any) => fn.pageId === page.id).length,
    projectPages: project.pages.length,
    projectDevices: project.devices.length,
    projectConnections: project.connections.length,
    sourceElements: drawing.elements.length,
    decodedElements: renderDrawing.elements.length,
    unresolvedSymbols: unresolvedSymbolDiagnostics.length,
    unresolvedSymbolDiagnostics,
    routingHelpers: routingHelpers.length,
    generatedAutoconnections: renderResult?.autoconnections?.length ?? 0,
    ...sourceMetadata(page.source),
  };

  const defaultColor = 0x000000;
  const strokeColors = [
    0x000000, 0xff0000, 0xffff00, 0x008000, 0x00ffff, 0x0000ff, 0xff00ff,
    0xffffff, 0x404040, 0x808080, 0x70a348, 0xd3d3d3, 0x00ff00, 0xff7f7f, 0x767676,
  ];
  const lineMaterials = new Map<string, any>();
  const fillMaterials = new Map<number, any>();
  const colorFor = (element: any) => strokeColors[element.strokeColor] ?? defaultColor;
  const lineMaterialFor = (element: any) => {
    const color = colorFor(element);
    const width = element.strokeWidthMillimeters ?? 0.18;
    const style = element.strokeStyle ?? 0;
    const pattern = dashPattern(element);
    const key = `${color}:${width}:${style}:${pattern?.join(",") ?? "solid"}:${element.strokeLineCap ?? 2}`;
    let material = lineMaterials.get(key);
    if (!material) {
      const lineCap = element.strokeLineCap === 0 ? "round" : element.strokeLineCap === 1 ? "square" : "butt";
      material = new THREE.LineBasicMaterial({
        color,
        linewidth: Math.max(1, width),
        linecap: lineCap,
        linejoin: "round",
        toneMapped: false,
        transparent: true,
        depthTest: false,
        depthWrite: false,
      });
      material.userData.eplanExactColor = true;
      material.userData.eplanDashPattern = pattern;
      material.userData.eplanStrokeLineCap = element.strokeLineCap ?? 2;
      lineMaterials.set(key, material);
    }
    return material;
  };
  const fillMaterialFor = (element: any) => {
    const color = colorFor(element);
    let material = fillMaterials.get(color);
    if (!material) {
      material = new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide,
        transparent: true, depthTest: false, depthWrite: false, toneMapped: false });
      fillMaterials.set(color, material);
    }
    return material;
  };
  const textCache = new Map<string, { material: any; aspect: number }>();
  // A 2D drawing uses paint order, not material sorting or coincident depth.
  // Only consecutive strokes can be batched without crossing a symbol/fill.
  const polylineBatches: { material: any; positions: number[]; count: number; order: number }[] = [];
  let activeBatch: typeof polylineBatches[number] | undefined;
  let paintOrder = 0;

  for (const element of renderDrawing.elements) {
    const order = paintOrder++ * 2;
    let object: any;
    const lineMaterial = lineMaterialFor(element);
    const fillMaterial = fillMaterialFor(element);
    const sourceElementId = renderResult?.getSourceElementIds(element.id)?.[0] ??
      String(element.id).split(":resolved:", 1)[0];
    const fn = functionsByGraphic.get(element.id) ?? functionsByGraphic.get(sourceElementId);
    if (element instanceof ElectricalGraphics.PolylineGraphicElement) {
      if (!element.isFilled && !fn) {
        let batch = activeBatch;
        if (!batch || batch.material !== lineMaterial) {
          batch = { material: lineMaterial, positions: [], count: 0, order };
          polylineBatches.push(batch);
          activeBatch = batch;
        }
        appendLineSegments(batch.positions, element.points, lineMaterial, element.isClosed);
        batch.count += 1;
        continue;
      }
      const points = element.points.map((point: any) => ({ x: point.xMillimeters, y: point.yMillimeters }));
      object = element.isFilled
        ? filledShapeWithOutline(THREE, points, fillMaterial, lineMaterial, element.isClosed)
        : lineObject(THREE, element.points, lineMaterial, element.isClosed);
    } else if (element instanceof ElectricalGraphics.RectangleGraphicElement) {
      const minX = Math.min(element.cornerA.xMillimeters, element.cornerB.xMillimeters);
      const maxX = Math.max(element.cornerA.xMillimeters, element.cornerB.xMillimeters);
      const minY = Math.min(element.cornerA.yMillimeters, element.cornerB.yMillimeters);
      const maxY = Math.max(element.cornerA.yMillimeters, element.cornerB.yMillimeters);
      const radius = Math.min(element.chamferRadiusMillimeters ?? 0, (maxX - minX) / 2, (maxY - minY) / 2);
      const points = radius > 0
        ? [{ x: minX + radius, y: minY }, { x: maxX - radius, y: minY }, { x: maxX, y: minY + radius },
          { x: maxX, y: maxY - radius }, { x: maxX - radius, y: maxY }, { x: minX + radius, y: maxY },
          { x: minX, y: maxY - radius }, { x: minX, y: minY + radius }]
        : [{ x: minX, y: minY }, { x: maxX, y: minY }, { x: maxX, y: maxY }, { x: minX, y: maxY }];
      const rotated = rotatePoints(points, (minX + maxX) / 2, (minY + maxY) / 2, element.rotationDegrees ?? 0);
      object = element.isFilled
        ? filledShapeWithOutline(THREE, rotated, fillMaterial, lineMaterial)
        : lineObject(THREE, rotated.map((point) => ({ xMillimeters: point.x, yMillimeters: point.y })), lineMaterial, true);
    } else if (element instanceof ElectricalGraphics.CircleGraphicElement || element instanceof ElectricalGraphics.EllipseGraphicElement) {
      const circle = element instanceof ElectricalGraphics.CircleGraphicElement;
      const centerX = circle ? element.center.xMillimeters : (element.cornerA.xMillimeters + element.cornerB.xMillimeters) / 2;
      const centerY = circle ? element.center.yMillimeters : (element.cornerA.yMillimeters + element.cornerB.yMillimeters) / 2;
      const radiusX = circle ? element.diameterMillimeters / 2 : Math.abs(element.cornerB.xMillimeters - element.cornerA.xMillimeters) / 2;
      const radiusY = circle ? element.diameterMillimeters / 2 : Math.abs(element.cornerB.yMillimeters - element.cornerA.yMillimeters) / 2;
      const points = ellipsePoints(THREE, centerX, centerY, radiusX, radiusY);
      object = element.isFilled
        ? filledShapeWithOutline(THREE, points, fillMaterial, lineMaterial)
        : lineObject(THREE, points.map((point: any) => ({ xMillimeters: point.x, yMillimeters: point.y })), lineMaterial, true);
    } else if (element instanceof ElectricalGraphics.ArcGraphicElement) {
      const start = THREE.MathUtils.degToRad(element.startAngleDegrees);
      const end = THREE.MathUtils.degToRad(element.endAngleDegrees);
      const radius = element.diameterMillimeters / 2;
      const curve = ellipsePoints(THREE, element.center.xMillimeters, element.center.yMillimeters, radius, radius, start, end);
      if (element.isSegment) curve.push(new THREE.Vector2(element.center.xMillimeters, element.center.yMillimeters));
      object = element.isFilled
        ? filledShapeWithOutline(THREE, curve, fillMaterial, lineMaterial, element.isSegment)
        : lineObject(THREE, curve.map((point: any) => ({ xMillimeters: point.x, yMillimeters: point.y })), lineMaterial, element.isSegment);
    } else if (element instanceof ElectricalGraphics.EllipticalArcGraphicElement) {
      const start = THREE.MathUtils.degToRad(element.startAngleDegrees);
      const end = THREE.MathUtils.degToRad(element.endAngleDegrees);
      const curve = ellipsePoints(THREE, 0, 0, element.radiusXMillimeters, element.radiusYMillimeters, start, end);
      const points = rotatePoints(curve, 0, 0, element.rotationDegrees).map((point) => ({
        x: point.x + element.center.xMillimeters,
        y: point.y + element.center.yMillimeters,
      }));
      if (element.isSegment) points.push({ x: element.center.xMillimeters, y: element.center.yMillimeters });
      object = element.isFilled
        ? filledShapeWithOutline(THREE, points, fillMaterial, lineMaterial, element.isSegment)
        : lineObject(THREE, points.map((point) => ({ xMillimeters: point.x, yMillimeters: point.y })), lineMaterial, element.isSegment);
    } else if (element instanceof ElectricalGraphics.TextGraphicElement) {
      object = textSprite(THREE, element, strokeColors[element.color] ?? defaultColor, textCache);
      const isPlotFrameText = String(element.id).startsWith("eplan-p8-default-plot-frame:");
      object.position.set(element.position.xMillimeters, element.position.yMillimeters, isPlotFrameText ? -0.08 : 0.08);
      if (isPlotFrameText) {
        // eView paints the plot-frame group before the page group. Keep its
        // watermark/title text depth-tested so later schematic geometry can
        // cover it while retaining sprite-based text rendering.
        object.material.depthTest = true;
        object.material.depthWrite = false;
        object.renderOrder = 0;
      }
    } else if (element instanceof ElectricalGraphics.SymbolGraphicElement) {
      continue;
    } else if (element instanceof ElectricalGraphics.ImageGraphicElement) {
      const x = element.position.xMillimeters;
      const y = element.position.yMillimeters;
      const content = element.content;
      if (content && element.contentMimeType) {
        const imageUrl = URL.createObjectURL(new Blob([content], { type: element.contentMimeType }));
        const texture = new THREE.TextureLoader().load(imageUrl,
          () => URL.revokeObjectURL(imageUrl),
          undefined,
          () => URL.revokeObjectURL(imageUrl));
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.minFilter = THREE.LinearFilter;
        const material = new THREE.MeshBasicMaterial({ map: texture, transparent: true, side: THREE.DoubleSide, toneMapped: false });
        object = new THREE.Mesh(new THREE.PlaneGeometry(element.widthMillimeters, element.heightMillimeters), material);
        object.position.set(x + element.widthMillimeters / 2, y + element.heightMillimeters / 2, -0.02);
      } else {
        const points = [
          { xMillimeters: x, yMillimeters: y },
          { xMillimeters: x + element.widthMillimeters, yMillimeters: y },
          { xMillimeters: x + element.widthMillimeters, yMillimeters: y + element.heightMillimeters },
          { xMillimeters: x, yMillimeters: y + element.heightMillimeters },
        ];
        object = lineObject(THREE, points, lineMaterial, true);
      }
    }
    activeBatch = undefined;
    if (!object) continue;
    let childOrder = order;
    object.traverse((child: any) => {
      child.renderOrder = child.material ? childOrder : 0;
      if (child.material) {
        for (const material of Array.isArray(child.material) ? child.material : [child.material]) {
          material.transparent = true;
          material.depthTest = false;
          material.depthWrite = false;
        }
        childOrder += 1;
      }
    });
    applyElementMetadata(object, element, fn, fn?.deviceId ? devicesById.get(fn.deviceId) : undefined);
    group.add(object);
  }
  for (const batch of polylineBatches) {
    if (!batch.positions.length) continue;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(batch.positions, 3));
    const object = new THREE.LineSegments(geometry, batch.material);
    object.renderOrder = batch.order;
    object.name = `${batch.count.toLocaleString()} polyline graphics`;
    object.userData.eplan = { kind: "batched polyline graphics", entities: batch.count };
    group.add(object);
  }
  return group;
}

export function disposeEplanPageGroup(model: any) {
  if (!model?.userData?.eplan) return false;
  const geometries = new Set<any>();
  const materials = new Set<any>();
  model.traverse?.((object: any) => {
    if (object.geometry) geometries.add(object.geometry);
    const values = Array.isArray(object.material) ? object.material : object.material ? [object.material] : [];
    values.forEach((material: any) => materials.add(material));
  });
  geometries.forEach((geometry) => geometry.dispose?.());
  materials.forEach((material) => { material.map?.dispose?.(); material.dispose?.(); });
  return true;
}
