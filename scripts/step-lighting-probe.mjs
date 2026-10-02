import assert from "node:assert/strict";

export async function checkStepLighting(page) {
  const result = await page.evaluate(async () => {
    const { THREE: T } = await import("/vendor/cad-viewer-runtime.min.js");
    const { createStepLighting } = await import("/src/formats/step-lighting.ts");
    const scene = new T.Scene(), model = new T.Group();
    model.scale.setScalar(.001);
    const material = new T.MeshPhongMaterial({ color: 0xffffff, specular: 0x000000 });
    const mesh = new T.Mesh(new T.PlaneGeometry(1000, 1000), material);
    model.add(mesh);
    const fallback = new T.AmbientLight(0xffffff, .4);
    scene.add(model, fallback);
    const lighting = createStepLighting(T, scene, [fallback]);
    const renderer = new T.WebGLRenderer(), target = new T.WebGLRenderTarget(64, 64);
    renderer.outputColorSpace = T.LinearSRGBColorSpace;
    renderer.setSize(64, 64);
    renderer.setRenderTarget(target);
    renderer.setClearColor(0, 1);
    const camera = new T.OrthographicCamera(-.5, .5, .5, -.5, .01, 10);
    camera.position.z = 3;
    const pixel = (x = 32) => {
      renderer.render(scene, camera);
      const bytes = new Uint8Array(4);
      renderer.readRenderTargetPixels(target, x, 32, 1, 1, bytes);
      return [...bytes.slice(0, 3)];
    };
    const base = { sourceEntityId: 1, color: [1, 1, 1] };
    const point = (z, constant = 1, distance = 0) => ({ ...base, kind: "positional", position: [0, 0, z], constantAttenuation: constant, distanceAttenuation: distance });
    try {
      const original = pixel();
      lighting.apply(model, [{ ...base, kind: "ambient", color: [1, 0, 0] }]);
      const ambient = pixel(), fallbackHidden = !fallback.visible;
      lighting.apply(model, [{ ...base, kind: "directional", color: [0, 1, 0], direction: [0, 0, -1] }]);
      const directional = pixel();
      const brightness = [];
      for (const source of [point(1000), point(2000), point(1000, 2), point(1000, 1, .001), point(2000, 1, .001)]) {
        lighting.apply(model, [source]); brightness.push(pixel()[0]);
      }
      const spot = { ...point(1000), kind: "spot", direction: [0, 0, -1], spreadAngle: .3, concentrationExponent: 0 };
      lighting.apply(model, [spot]);
      const inside = pixel(), outside = pixel(63);
      lighting.apply(model, [{ ...spot, spreadAngle: 1, concentrationExponent: 8 }]);
      const concentrated = pixel(63)[0];
      lighting.apply(model, [{ ...spot, spreadAngle: 1, concentrationExponent: 0 }]);
      const unconcentrated = pixel(63)[0];
      lighting.clear();
      const restored = pixel(), fallbackRestored = fallback.visible;
      // Confirm authored positions and ray directions follow the model transform.
      model.position.set(1, 2, 3); model.rotation.y = Math.PI / 2;
      lighting.apply(model, [point(1000), { ...base, kind: "directional", direction: [0, 0, -1] }]);
      const group = scene.getObjectByName("STEP saved-view lights");
      const located = group.children.find(object => object.isPointLight).position.toArray();
      const ray = group.children.find(object => object.isDirectionalLight);
      const direction = ray.target.position.clone().sub(ray.position).normalize().toArray();
      return { original, ambient, directional, fallbackHidden, brightness, inside, outside, concentrated, unconcentrated, restored, fallbackRestored, located, direction };
    } finally {
      lighting.clear(); mesh.geometry.dispose(); material.dispose(); target.dispose(); renderer.dispose();
    }
  });
  assert.ok(result.ambient[0] > 20 && result.ambient[1] === 0 && result.ambient[2] === 0);
  assert.ok(result.directional[1] > 20 && result.directional[0] === 0 && result.directional[2] === 0);
  assert.equal(result.fallbackHidden, true);
  const [near, far, constant, attenuatedNear, attenuatedFar] = result.brightness;
  assert.ok(Math.abs(near - far) <= 1, "zero distance coefficient must preserve brightness with distance");
  assert.ok(Math.abs(constant / near - .5) < .03);
  assert.ok(Math.abs(attenuatedNear / near - .5) < .03);
  assert.ok(Math.abs(attenuatedFar / near - 1 / 3) < .03);
  assert.ok(result.inside[0] > 20 && result.outside[0] === 0, "spotlight must respect its authored cone");
  assert.ok(result.concentrated < result.unconcentrated * .6, `spotlight concentration must affect intensity: ${JSON.stringify(result)}`);
  assert.deepEqual(result.restored, result.original);
  assert.equal(result.fallbackRestored, true);
  result.located.forEach((value, axis) => assert.ok(Math.abs(value - [2, 2, 3][axis]) < 1e-6));
  result.direction.forEach((value, axis) => assert.ok(Math.abs(value - [-1, 0, 0][axis]) < 1e-6));
}
