import type { CadRuntime } from "../runtime";
import { fileExtension, SPLAN_MODEL_EXTENSIONS } from "./index";
import { readSplan, type SplanElement, type SplanSheet, type SplanVersion } from "./splan-reader";

export type SplanPage = { sourcePath: string; version: SplanVersion; sheet: SplanSheet; index: number; total: number };
type Frame = Extract<SplanElement, { kind: "text" }>["frame"];
type Point = Frame[number];

export function isSplanFile(path: string) {
  return SPLAN_MODEL_EXTENSIONS.some((extension) => extension === fileExtension(path));
}

export const MAX_SPLAN_FILE_BYTES = 64 * 1024 * 1024;

export async function readSplanFile(file: File) {
  if (file.size > MAX_SPLAN_FILE_BYTES) throw new Error(`${file.name} is too large to open as an sPlan drawing.`);
  try {
    return readSplan(new Uint8Array(await file.arrayBuffer()));
  } catch (cause) {
    throw new Error(`${file.name}: ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
  }
}

function frameTransform(context: CanvasRenderingContext2D, [a, b, , d]: Frame) {
  const width = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const height = Math.hypot(d[0] - a[0], d[1] - a[1]);
  if (width <= 0 || height <= 0) return;
  context.transform((b[0] - a[0]) / width, (b[1] - a[1]) / width,
    (d[0] - a[0]) / height, (d[1] - a[1]) / height, ...a);
  return { width, height };
}

function drawText(context: CanvasRenderingContext2D, text: Extract<SplanElement, { kind: "text" }>) {
  if (!text.lines.some(Boolean)) return;
  context.save();
  const frame = frameTransform(context, text.frame);
  if (frame) {
    const lineHeight = frame.height / text.lines.length;
    const size = text.size && text.size <= lineHeight * 2 ? text.size : lineHeight * 0.82;
    const font = text.font.replace(/["\\\r\n]/g, "") || "Arial";
    context.font = `${text.style & 2 ? "italic " : ""}${text.style & 1 ? "bold " : ""}${size}px "${font}", Arial, sans-serif`;
    context.textBaseline = "alphabetic";
    context.fillStyle = text.color;
    text.lines.forEach((line, index) => {
      const width = Math.min(context.measureText(line).width, frame.width);
      const x = text.alignment === 1 ? (frame.width - width) / 2 : text.alignment === 2 ? frame.width - width : 0;
      const y = (index + 0.82) * lineHeight;
      context.fillText(line, x, y, frame.width);
      if (text.style & 12) {
        context.strokeStyle = text.color;
        context.lineWidth = Math.max(0.5, size / 16);
        context.beginPath();
        if (text.style & 4) {
          context.moveTo(x, y + size * 0.1);
          context.lineTo(x + width, y + size * 0.1);
        }
        if (text.style & 8) {
          context.moveTo(x, y - size * 0.3);
          context.lineTo(x + width, y - size * 0.3);
        }
        context.stroke();
      }
    });
  }
  context.restore();
}

function drawArrow(context: CanvasRenderingContext2D, point: Point, from: Point, type: number, width: number) {
  if (!type || (point[0] === from[0] && point[1] === from[1])) return;
  const size = Math.max(12, width * 5);
  context.save();
  context.translate(...point);
  context.rotate(Math.atan2(point[1] - from[1], point[0] - from[0]));
  context.setLineDash([]);
  context.beginPath();
  context.moveTo(-size, -size / 3);
  context.lineTo(0, 0);
  context.lineTo(-size, size / 3);
  if (type === 2) {
    context.closePath();
    context.fillStyle = context.strokeStyle;
    context.fill();
  } else {
    context.stroke();
  }
  context.restore();
}

async function drawElements(context: CanvasRenderingContext2D, elements: SplanElement[], scale: number, signal: AbortSignal) {
  for (const element of elements) {
    signal.throwIfAborted();
    switch (element.kind) {
      case "group":
        await drawElements(context, element.children, scale, signal);
        break;
      case "dot":
        context.beginPath();
        context.arc(...element.point, element.diameter / 2, 0, Math.PI * 2);
        context.fillStyle = element.color;
        context.fill();
        break;
      case "text":
        drawText(context, element);
        break;
      case "image": {
        const bitmap = await createImageBitmap(new Blob([element.bmp], { type: "image/bmp" }));
        context.save();
        try {
          signal.throwIfAborted();
          const frame = frameTransform(context, element.frame);
          if (frame) context.drawImage(bitmap, 0, 0, frame.width, frame.height);
        } finally {
          context.restore();
          bitmap.close();
        }
        break;
      }
      case "path": {
        const { points, width, dash } = element;
        if (points.length < 2) break;
        context.beginPath();
        context.moveTo(...points[0]);
        let next = 1;
        if (element.bezier) {
          for (; next + 2 < points.length; next += 3) context.bezierCurveTo(...points[next], ...points[next + 1], ...points[next + 2]);
        }
        for (; next < points.length; next++) context.lineTo(...points[next]);
        if (element.closed) context.closePath();
        if (element.fill) {
          context.fillStyle = element.fill;
          context.fill();
        }
        context.strokeStyle = element.stroke;
        context.lineWidth = Math.max(width, 1 / scale);
        context.setLineDash(dash === 1 ? [10, 5] : dash === 2 ? [2, 4] : dash === 3 ? [12, 4, 2, 4] : []);
        context.stroke();
        if (element.arrows) {
          drawArrow(context, points[0], points[1], element.arrows[0], width);
          drawArrow(context, points[points.length - 1], points[points.length - 2], element.arrows[1], width);
        }
        break;
      }
    }
  }
}

export async function renderSplanSheet(sheet: SplanSheet, maxDimension: number, signal: AbortSignal, pixelsPerUnit = Infinity) {
  signal.throwIfAborted();
  const bounds = { left: 0, top: 0, right: sheet.width, bottom: sheet.height };
  const include = ([x, y]: Point, padding: number) => {
    bounds.left = Math.min(bounds.left, x - padding);
    bounds.top = Math.min(bounds.top, y - padding);
    bounds.right = Math.max(bounds.right, x + padding);
    bounds.bottom = Math.max(bounds.bottom, y + padding);
  };
  const includeElement = (element: SplanElement) => {
    if (element.kind === "group") element.children.forEach(includeElement);
    else if (element.kind === "path") element.points.forEach((point) => include(point, element.width / 2));
    else if (element.kind === "dot") include(element.point, element.diameter / 2);
    else element.frame.forEach((point) => include(point, 0));
  };
  sheet.elements.forEach(includeElement);
  const width = bounds.right - bounds.left;
  const height = bounds.bottom - bounds.top;
  const canvas = document.createElement("canvas");
  const scale = Math.min(pixelsPerUnit, maxDimension / Math.max(width, height));
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) throw new Error("The browser could not create the sPlan drawing canvas.");
  context.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
  context.translate(-bounds.left, -bounds.top);
  context.fillStyle = "#fff";
  context.fillRect(bounds.left, bounds.top, width, height);
  context.lineJoin = "round";
  context.lineCap = "round";
  await drawElements(context, sheet.elements, scale, signal);
  signal.throwIfAborted();
  return { canvas, width, height };
}

export async function createSplanPageGroup({ THREE }: CadRuntime, page: SplanPage, textureLimit: number, signal: AbortSignal) {
  const { sheet, version, sourcePath, index, total } = page;
  const { canvas, width, height } = await renderSplanSheet(sheet, Math.min(textureLimit, 4096), signal);
  const metadata = { kind: "sPlan drawing", sourcePath, version, sheet: index + 1, totalSheets: total, widthMm: sheet.width / 10, heightMm: sheet.height / 10 };
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const surface = new THREE.Mesh(
    new THREE.PlaneGeometry(width / 10, height / 10),
    new THREE.MeshBasicMaterial({ map: texture, toneMapped: false, fog: false }),
  );
  surface.name = sheet.name;
  surface.userData.splan = metadata;
  const model = new THREE.Group();
  model.name = sheet.name;
  model.userData.splan = metadata;
  model.add(surface);
  return model;
}

export function disposeSplanPageGroup(model: any) {
  if (!model?.userData?.splan) return false;
  const surface = model.children[0];
  surface.geometry.dispose();
  surface.material.map.dispose();
  surface.material.dispose();
  return true;
}
