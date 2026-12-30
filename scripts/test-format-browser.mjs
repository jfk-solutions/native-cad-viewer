import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import { createServer } from "vite";
import initializeRhino from "rhino3dm";

const rhino = await initializeRhino();
const mesh = new rhino.Mesh();
mesh.vertices().add(0, 0, 0); mesh.vertices().add(1, 0, 0); mesh.vertices().add(0, 1, 0);
mesh.faces().addTriFace(0, 1, 2);
const document = new rhino.File3dm(), attributes = new rhino.ObjectAttributes();
document.objects().addMesh(mesh, attributes);
const bytes = [...document.toByteArray()];
attributes.delete(); mesh.delete(); document.delete();

const server = await createServer({ server: { host: "127.0.0.1", port: 0 } });
await server.listen();
let browser;
try {
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL ?? (process.platform === "win32" ? "msedge" : undefined), args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  // Keep smoke tests local and deterministic, including the analytics script.
  await page.route("**/*", route => route.request().url().startsWith("http://127.0.0.1:") ? route.continue() : route.abort());
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  await page.goto(`${origin}/src/styles.css`);
  const result = await page.evaluate(async bytes => {
    const runtime = await import("/vendor/cad-viewer-runtime.min.js");
    // ZIP method 12 exercises Inventor's lazy BZip2 import and its WASM path.
    const zip = Uint8Array.from(atob("UEsDBC4AAAAMAEpknl1GEU4VJgAAAAMAAAAIAAAAcGFydC50eHRCWmg5MUFZJlNZiAT9jQAAAIQALAAgACGYGYFhdyRThQkIgE/Y0FBLAQIuAC4AAAAMAEpknl1GEU4VJgAAAAMAAAAIAAAAAAAAAAAAAACAAQAAAABwYXJ0LnR4dFBLBQYAAAAAAQABADYAAABMAAAAAAA="), c => c.charCodeAt(0));
    const archive = await runtime.Inventor.ZipFileProvider.open(new runtime.Inventor.BlobByteSource(new Blob([zip])));
    const entry = await archive.open("part.txt");
    const content = new TextDecoder().decode(await entry.read(0, entry.size));
    await entry.close?.();
    if (content !== "CAD") throw new Error("Incorrect BZip2 ZIP entry content");
    const { applyNxTextureLayers } = await import("/src/formats/nx-textures.ts");
    const T = runtime.THREE, renderer = new T.WebGLRenderer(), scene = new T.Scene();
    const camera = new T.PerspectiveCamera(45, 1, 0.1, 10);
    renderer.setSize(128, 128); camera.position.z = 3;
    scene.add(new T.HemisphereLight(0xffffff, 0x888888, 3));
    let compiled = 0;
    for (const mode of [0, 2, 3, 5]) {
      const geometry = new T.PlaneGeometry(), material = new T.MeshStandardMaterial({ vertexColors: true });
      geometry.setAttribute("color", new T.BufferAttribute(new Float32Array(16).fill(1), 4));
      const layers = [1, 4, 8, 12, 16, 17, 18, 2].map((type, i) => {
        const texture = new T.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1); texture.needsUpdate = true;
        return { texture, coordinates: new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), dimensions: 2, generationMode: mode,
          binding: { textureType: type, blendType: i % 6, coordinateGenerationPlanes: [[1, 0, 0, 0], [0, 1, 0, 0]] } };
      });
      applyNxTextureLayers(T, geometry, material, layers);
      const object = new T.Mesh(geometry, material); scene.add(object); renderer.render(scene, camera);
      compiled++; scene.remove(object); geometry.dispose(); material.dispose(); layers.forEach(layer => layer.texture.dispose());
    }
    const loader = new runtime.Rhino3dmLoader();
    loader.setLibraryPath(`${location.origin}/vendor/rhino3dm/`);
    const model = await new Promise((resolve, reject) => loader.parse(new Uint8Array(bytes).buffer, resolve, reject));
    let triangles = 0;
    model.traverse(object => { if (object.isMesh) triangles += object.geometry.index.count / 3; });
    loader.dispose(); renderer.dispose();
    return { compiled, triangles, revision: T.REVISION };
  }, bytes);
  assert.deepEqual(errors, []);
  assert.deepEqual(result, { compiled: 4, triangles: 1, revision: "186" });
  console.log("Browser smoke passed: eight NX layers in four UV modes; Rhino worker/WASM triangle round trip.");
} finally {
  await browser?.close();
  await server.close();
}
