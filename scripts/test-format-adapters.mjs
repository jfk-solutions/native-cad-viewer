import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";
import { build } from "esbuild";
import * as runtime from "../public/vendor/cad-viewer-runtime.min.js";
import { decodeRaw3DThreeGeometry } from "@jfk-solutions/demo3d-file-format/three";

async function adapter(name) {
  const result = await build({ entryPoints: [`src/formats/${name}.ts`], bundle: true, write: false, format: "esm", platform: "node" });
  return import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`);
}
const { createNxThreeGroup, disposeNxThreeGroup } = await adapter("nx");
const { nxTextureChoices } = await adapter("nx-textures");
const { createCreoThreeGroup, disposeCreoThreeGroup } = await adapter("creo");
const { readSplan } = await adapter("splan-reader");
const { isAcceptedFile, isModelFile } = await adapter("index");
const { parsePageRange } = await adapter("page-range");

assert.deepEqual(parsePageRange("12, 3–5, 1, 4", 12), [1, 3, 4, 5, 12]);
assert.deepEqual(parsePageRange("7", 12), [7]);
for (const range of ["", "0", "13", "5-3", "1,,2", "1-12-13", "1.5"]) {
  assert.throws(() => parsePageRange(range, 12), /sheet numbers/i);
}

function splanNumber(value, float = false) {
  const bytes = Buffer.alloc(4);
  if (float) bytes.writeFloatLE(value);
  else bytes.writeInt32LE(value);
  return bytes;
}

for (const version of [7, 8]) {
  const string = (value) => {
    const bytes = Buffer.from(value, version === 7 ? "latin1" : "utf16le");
    const length = splanNumber(value.length);
    return Buffer.concat(version === 7 ? [length, Buffer.from([value.length]), bytes] : [length, bytes]);
  };
  const header = Buffer.concat([
    Buffer.from(`\x07SPLAN${version}0`), Buffer.alloc(9),
    ...(version === 8 ? [string(""), string("")] : []),
    Buffer.alloc(4), splanNumber(1),
  ]);
  const style = Buffer.alloc(23);
  style.set([0, 1, 2]);
  const frame = [100, 110, 150, 110, 150, 130, 100, 130].map((value) => splanNumber(value, true));
  const wire = Buffer.concat([
    Buffer.from([4]), style, splanNumber(1),
    ...[100, 110, 200, 210].map((value) => splanNumber(value, true)),
    Buffer.alloc(version === 7 ? 11 : 21),
  ]);
  const stringFont = Buffer.concat([splanNumber(5), Buffer.from("\x05Arial")]);
  const textBody = (text, link = "") => Buffer.concat([
    style, ...frame, string(text), stringFont, Buffer.alloc(14),
    string(link), Buffer.alloc(version === 7 ? 5 : 38),
  ]);
  const text = Buffer.concat([Buffer.from([3]), textBody("<PAGECOUNT>", "Sheet reference"), string("2")]);
  const literal = Buffer.concat([Buffer.from([3]), textBody("I < 2 A")]);
  const bmp = Buffer.alloc(58);
  bmp.write("BM");
  bmp.writeUInt32LE(bmp.length, 2);
  bmp.writeUInt32LE(54, 10);
  bmp.writeUInt32LE(40, 14);
  bmp.writeInt32LE(1, 18);
  bmp.writeInt32LE(1, 22);
  bmp.writeUInt16LE(1, 26);
  bmp.writeUInt16LE(24, 28);
  const image = Buffer.concat([
    Buffer.from([9]), style, ...frame, deflateSync(Buffer.concat([splanNumber(bmp.length), bmp])), Buffer.alloc(4),
  ]);
  const drawingElements = [wire, image, text, literal];
  if (version === 7) {
    const dimension = (points) => Buffer.concat([
      Buffer.from([14]), style, textBody("(105)"), textBody(""), textBody(""), Buffer.from([0]),
      ...points.flat().map((value) => splanNumber(value, true)), Buffer.alloc(10), string("(105)"),
      Buffer.alloc(10), splanNumber(15), splanNumber(28), Buffer.from([64, 64, 64, 0, 0, 128, 128, 0]), Buffer.alloc(5),
    ]);
    drawingElements.push(dimension([[100, 100], [300, 100], [100, 100], [200, 150]]));
    drawingElements.push(Buffer.concat([
      Buffer.from([7]), splanNumber(0), wire,
      textBody("X"), string("X1"), textBody("Terminal"), Buffer.from([0, 0, 1, 1]),
      string("Symbol"), string("X"), Buffer.alloc(17), string("Extra property"), Buffer.alloc(9),
    ]));
    drawingElements.push(dimension([[300, 120], [300, 100], [300, 100], [250, 110]]));
  }
  const makeSheet = (name, footer) => {
    const nameField = version === 7 ? Buffer.alloc(31) : string(name);
    if (version === 7) {
      nameField[0] = name.length;
      nameField.write(name, 1, "latin1");
      nameField[30] = 0x78; // Unused bytes can retain a previous sheet name.
    }
    return Buffer.concat([
      nameField, splanNumber(210), splanNumber(297), Buffer.alloc(version === 7 ? 18 : 16),
      splanNumber(drawingElements.length - 1), ...drawingElements, footer,
    ]);
  };
  const notes = Buffer.from("Notiz ".repeat(50), "latin1");
  const firstFooter = version === 7
    ? Buffer.concat([Buffer.alloc(8), splanNumber(-1), Buffer.alloc(20), splanNumber(notes.length), notes])
    : Buffer.alloc(110);
  const lastFooter = version === 7 ? Buffer.concat([Buffer.alloc(8, 255), Buffer.alloc(24)]) : Buffer.alloc(102);
  const firstSheet = makeSheet("Übersicht", firstFooter);
  const secondSheet = makeSheet("Details", lastFooter);
  const bytes = Buffer.concat([header, firstSheet, secondSheet]);
  const file = readSplan(bytes);
  assert.equal(file.version, version);
  assert.deepEqual(file.sheets.map((sheet) => sheet.name), ["Übersicht", "Details"]);
  assert.equal(file.sheets[0].width, 2970);
  assert.equal(file.sheets[0].height, 2100);
  assert.deepEqual(file.sheets[0].elements[0].points, [[100, 110], [200, 210]]);
  assert.deepEqual(Buffer.from(file.sheets[1].elements[1].bmp), bmp);
  assert.deepEqual(file.sheets[1].elements[2].lines, ["2"]);
  assert.deepEqual(file.sheets[1].elements[3].lines, ["I < 2 A"]);
  if (version === 7) {
    const [linear, component, short] = file.sheets[1].elements.slice(4);
    assert.deepEqual(linear.children[2].points, [[100, 150], [300, 150]]);
    assert.deepEqual(linear.children[3].points[0], [100, 150]);
    assert.equal(linear.children[3].points[1][0], 128);
    assert.equal(linear.children[3].fill, "rgb(0, 128, 128)");
    assert.deepEqual(linear.children[5].lines, ["(105)"]);
    assert.deepEqual(component.children[1].lines, ["X1"]);
    assert.deepEqual(short.children[2].points, [[250, 155], [250, 65]]);
    assert.equal(short.children[3].points[1][1], 148);
    assert.equal(short.children[4].points[1][1], 72);
  }
  assert.throws(() => readSplan(bytes.subarray(0, header.length + firstSheet.length)), /sheet footer|end of file/i);
  assert.ok(isAcceptedFile(`drawing.SPL${version}`));
  assert.ok(isModelFile(`drawing.SPL${version}`));
}
assert.throws(() => readSplan(Buffer.from("invalid")), /sPlan 7 or sPlan 8/);
const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const mesh = { name: "triangle", positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), indices: new Uint32Array([0, 1, 2]), colors: new Float32Array([1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 1, 1]) };
const binding = { meshIndex: 0, sceneSegmentId: "scene", shapeNodeObjectId: 1, nodePath: [1], worldTransform: identity };
const image = { objectId: 2, segmentId: "scene", versionData: [{ inlineImages: [{ mipmaps: [{ width: 1, height: 1, rgba8: new Uint8Array([128, 128, 255, 255]) }] }] }] };
const texture = { ...binding, imageObjectId: 2, textureChannel: 0, textureType: 2, textureCoordinateChannel: 0, coordinateGenerationModes: [1, 1], coordinateGenerationPlanes: [[1, 0, 0, 0], [0, 1, 0, 0]], resolvedAssets: [] };
const document = { name: "test", kind: "part", unit: "m", meshes: [mesh], jtShapeBindings: [binding], jtTextureImages: [image], jtTextureBindings: [texture], streams: [], references: [], diagnostics: [] };
const choices = nxTextureChoices(runtime, document, mesh, 0, binding);
assert.equal(choices.length, 1, "object-linear UVs must render without an explicit UV channel");
assert.deepEqual([...choices[0].coordinates], [0, 0, 1, 0, 0, 1]);
assert.equal(nxTextureChoices(runtime, { ...document, jtTextureBindings: [texture, { ...texture, blendType: 3 }] }, mesh, 0, binding).length, 0, "ambiguous channels must not pick an arbitrary binding");
assert.equal(nxTextureChoices(runtime, document, mesh, 0, { ...binding, nodePath: [2] }).length, 0, "texture state must not leak between instances");
for (const type of [1, 2, 4, 8, 9, 12, 13, 16, 17, 18]) {
  const loaded = await createNxThreeGroup(runtime, { ...document, jtTextureBindings: [{ ...texture, textureType: type }] }, "test.prt");
  const rendered = loaded.model.children[0];
  assert.equal(rendered.userData.nx.textureLayers, 1, `texture type ${type}`);
  assert.equal(rendered.geometry.attributes.color.itemSize, 4);
  assert.equal(rendered.geometry.attributes.color.array[3], 0, "per-vertex alpha must not be averaged");
  assert.equal(rendered.material.opacity, 1, "vertex opacity must not be applied twice");
  assert.equal(rendered.material.transparent, true);
  let disposed = false;
  loaded.model.userData.nxOwnedTextures[0].addEventListener("dispose", () => { disposed = true; });
  disposeNxThreeGroup(loaded.model);
  assert.ok(disposed);
}
const scene = { unit: "mm", upAxis: "y", meshes: [{ ...mesh, materialIndex: 0, sourceElementId: 42 }], materials: [{ color: [1, 0.5, 0, 1], diffuseIntensity: 0.5, highlightIntensity: 0.25 }], lineSets: [], nodes: [{ name: "part", visible: true, transform: identity, meshIndices: [0], lineSetIndices: [], children: [] }] };
const part = { name: "part", kind: "part", scene, assemblyOccurrences: [] };
const assembly = { ...part, name: "assembly", kind: "assembly", scene: { ...scene, meshes: [], materials: [], nodes: [] }, assemblyOccurrences: [{ id: 1, name: "part", kind: "part", transform: [...identity.slice(0, 12), 10, 0, 0, 1] }] };
const composed = runtime.Creo.composeCreoAssemblyScene({ documents: [{ path: "assembly.asm", document: assembly }, { path: "part.prt", document: part }] }, "assembly.asm");
assert.equal(composed.unresolvedOccurrences.length, 0);
const creo = await createCreoThreeGroup(runtime, composed.scene, assembly, "assembly.asm");
creo.model.updateMatrixWorld(true);
let renderedPart;
creo.model.traverse(object => { if (object.isMesh) renderedPart = object; });
assert.equal(renderedPart.userData.creo.sourceElementId, 42);
assert.equal(renderedPart.material.specularIntensity, 0.25);
assert.ok(Math.abs(renderedPart.matrixWorld.elements[12] - 0.01) < 1e-9, "assembly transforms and millimetre conversion must survive integration");
disposeCreoThreeGroup(creo.model);
assert.equal(runtime.THREE.REVISION, "186");
const rawGeometry = decodeRaw3DThreeGeometry({ vertexBufferIndex: 0, indexBufferIndices: [0], meshType: "TriangleList" }, {
  vertexBuffers: [{ data: new Uint8Array(mesh.positions.buffer), stride: 12, attributes: [{ usage: "Position", componentCount: 3, offset: 0 }] }],
  indexBuffers: [{ data: new Uint8Array(new Uint16Array([0, 1, 2]).buffer), format: "UInt16" }],
}, runtime.THREE);
assert.equal(rawGeometry.attributes.position.count, 3);
assert.equal(rawGeometry.index.count, 3);
assert.ok(rawGeometry instanceof runtime.THREE.BufferGeometry, "Demo3D must use the injected r186 runtime");
rawGeometry.dispose();
console.log("Format adapter regressions passed (sPlan 7/8, NX, Creo and Demo3D/r186).");
