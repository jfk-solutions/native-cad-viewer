import assert from "node:assert/strict";

export async function checkStepClippingPixels(page) {
  const results = await page.evaluate(async () => {
    const { THREE: T } = await import("/vendor/cad-viewer-runtime.min.js");
    const { applyStepClipping } = await import("/src/formats/step-clipping.ts");
    const renderer = new T.WebGLRenderer();
    const target = new T.WebGLRenderTarget(128, 128);
    renderer.setSize(128, 128);
    renderer.setClearColor(0x000000, 1);
    renderer.setRenderTarget(target);
    const scene = new T.Scene(), root = new T.Group();
    const mesh = new T.Mesh(new T.PlaneGeometry(2, 2), new T.MeshBasicMaterial({ color: 0xffffff, side: T.DoubleSide }));
    mesh.position.x = 0.25;
    root.add(mesh); scene.add(root);
    const camera = new T.OrthographicCamera(-0.002, 0.002, 0.002, -0.002, 0.0001, 0.1);
    camera.position.z = 0.01;
    camera.updateMatrixWorld();
    applyStepClipping(T, root, {
      kind: "intersection", children: [
        { kind: "plane", position: [0, 0, 0], normal: [1, 0, 0] },
        { kind: "union", children: [
          { kind: "plane", position: [0, 0, 0], normal: [0, 1, 0] },
          { kind: "plane", position: [0.5, 0, 0], normal: [1, 0, 0] },
        ] },
      ],
    });
    const samples = [];
    try {
      for (const scale of [0.001, 0.0008]) {
        root.scale.setScalar(scale);
        root.rotation.z += 0.3;
        root.position.x = 0.0001;
        renderer.render(scene, camera);
        for (const [x, y] of [[-0.5, 0.5], [0.25, -0.5], [0.75, -0.5], [0.25, 0.5]]) {
          const projected = new T.Vector3(x, y, 0).applyMatrix4(root.matrixWorld).project(camera);
          const pixel = new Uint8Array(4);
          renderer.readRenderTargetPixels(target, Math.floor((projected.x + 1) * 64), Math.floor((projected.y + 1) * 64), 1, 1, pixel);
          samples.push(pixel[0] > 200);
        }
      }
      return samples;
    } finally {
      mesh.geometry.dispose(); mesh.material.dispose(); target.dispose(); renderer.dispose();
    }
  });
  assert.deepEqual(results, [false, false, true, true, false, false, true, true]);
}
