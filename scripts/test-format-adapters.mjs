import assert from "node:assert/strict";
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
console.log("Format adapter regressions passed (NX, Creo and Demo3D/r186).");
