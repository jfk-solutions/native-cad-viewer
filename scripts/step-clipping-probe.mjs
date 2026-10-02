import assert from "node:assert/strict";

export async function checkRenderedStepCaps(page, bytes) {
  const result = await page.evaluate(async bytes => {
    const runtime = await import("/vendor/cad-viewer-runtime.min.js");
    const { loadOcctModel } = await import("/src/formats/step.ts");
    const T = runtime.THREE;
    const { model } = await loadOcctModel(runtime, new File([new Uint8Array(bytes)], "caps.step"), new T.LoadingManager());
    const renderer = new T.WebGLRenderer(), target = new T.WebGLRenderTarget(128, 128);
    renderer.setSize(128, 128);
    renderer.setClearColor(0x000000, 1);
    renderer.setRenderTarget(target);
    const scene = new T.Scene();
    scene.add(model, new T.AmbientLight(0xffffff, 1));
    const camera = new T.PerspectiveCamera(40, 1, 0.001, 1);
    camera.position.set(-0.05, 0.035, 0.04);
    camera.lookAt(0.01, 0.01, -0.01);
    const pixels = new Uint8Array(128 * 128 * 4);
    const orangePixels = () => {
      renderer.render(scene, camera);
      renderer.readRenderTargetPixels(target, 0, 0, 128, 128, pixels);
      let count = 0;
      for (let offset = 0; offset < pixels.length; offset += 4) {
        const [r, g, b] = pixels.subarray(offset, offset + 3);
        if (r > 40 && r > g * 1.2 && g > b * 1.2) count++;
      }
      return count;
    };
    try {
      const visible = orangePixels();
      let caps = 0;
      model.traverse(object => {
        if (object.userData.stepSectionCap) { caps++; object.parent.visible = false; }
      });
      return { visible, hidden: orangePixels(), caps };
    } finally {
      model.traverse(object => {
        object.geometry?.dispose();
        for (const material of Array.isArray(object.material) ? object.material : object.material ? [object.material] : []) {
          material.map?.dispose(); material.dispose();
        }
      });
      target.dispose(); renderer.dispose();
    }
  }, [...bytes]);
  assert.ok(result.caps > 0);
  assert.ok(result.visible > 50, `section caps must draw orange pixels, got ${result.visible}`);
  assert.equal(result.hidden, 0, "hiding a source part must also hide its caps");
}

export async function checkStepSectionCaps(page, input) {
  const result = await page.evaluate(({ name, bytes }) => new Promise((resolve, reject) => {
    const worker = new Worker("/vendor/step-file-format.worker.min.js", { type: "module" });
    const timeout = setTimeout(() => { worker.terminate(); reject(new Error("Section-cap worker timed out")); }, 30000);
    const finish = callback => { clearTimeout(timeout); worker.terminate(); callback(); };
    worker.onerror = event => finish(() => reject(new Error(event.message)));
    worker.onmessage = ({ data }) => {
      if (data.type === "error") finish(() => reject(new Error(data.message)));
      if (data.type !== "complete") return;
      const scene = data.scene, view = scene.views.find(view => view.isDefault);
      finish(() => resolve({
        count: scene.sectionCaps.length,
        valid: scene.sectionCaps.every(({ meshIndex, mesh }) => view.meshIndices.includes(meshIndex)
          && mesh.positions.length > 0 && mesh.normals.length === mesh.positions.length
          && mesh.indices.length > 0 && mesh.indices.length % 3 === 0),
      }));
    };
    const buffer = new Uint8Array(bytes).buffer;
    if (name.endsWith(".zip")) {
      worker.postMessage({ type: "catalog", inputs: [{ file: new File([buffer], name) }], selectedContainerName: name, selectedPath: "models/saved-views.step", selectedName: "saved-views.step", tessellation: { subdivisionDepth: 0 } });
    } else worker.postMessage({ type: "load", bytes: buffer, tessellation: { subdivisionDepth: 0 } }, [buffer]);
  }), { name: input.name, bytes: [...input.buffer] });
  assert.ok(result.count > 0, "default section must contain caps");
  assert.equal(result.valid, true, "caps must retain valid geometry and source visibility membership");
}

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
      for (const clipping of [undefined, { kind: "plane", position: [0, 0, 0], normal: [-1, 0, 0] }, { kind: "plane", position: [0, 0, 0], normal: [1, 0, 0] }, undefined]) {
        applyStepClipping(T, root, clipping);
        renderer.render(scene, camera);
        for (const x of [-.5, .5]) {
          const projected = new T.Vector3(x, .5, 0).applyMatrix4(root.matrixWorld).project(camera);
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
  assert.deepEqual(results, [false, false, true, true, false, false, true, true, true, true, true, false, false, true, true, true]);
}
