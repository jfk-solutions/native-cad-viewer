import assert from "node:assert/strict";
import { build } from "esbuild";
import { OrthographicCamera, PerspectiveCamera, Vector3 } from "three";

const bundle = await build({ entryPoints: ["src/formats/step-view.ts"], bundle: true, write: false, format: "esm", platform: "node" });
const { fittedStepViewHeight, stepViewDepthRange } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`);

for (const aspect of [0.5, 1, 2, 4]) {
  for (const [width, height] of [[80, 20], [20, 80]]) {
    const extent = fittedStepViewHeight(width, height, aspect);
    const distance = 100;
    const cameras = [
      new OrthographicCamera(-extent * aspect / 2, extent * aspect / 2, extent / 2, -extent / 2, 1, 200),
      new PerspectiveCamera(2 * Math.atan(extent / (2 * distance)) * 180 / Math.PI, aspect, 1, 200),
    ];
    for (const camera of cameras) {
      const corners = [-1, 1].flatMap(x => [-1, 1].map(y => new Vector3(x * width / 2, y * height / 2, -distance).project(camera)));
      for (const corner of corners) {
        assert.ok(Math.abs(corner.x) <= 1 + 1e-9, `horizontal crop at aspect ${aspect}`);
        assert.ok(Math.abs(corner.y) <= 1 + 1e-9, `vertical crop at aspect ${aspect}`);
      }
      assert.ok(corners.some(corner => Math.abs(Math.max(Math.abs(corner.x), Math.abs(corner.y)) - 1) < 1e-9), "fit must touch a viewport edge");
    }
  }
}
console.log("STEP view fitting passed: portrait/landscape windows, four viewport ratios, both camera projections.");

for (const perspective of [false, true]) {
  const { near, far } = stepViewDepthRange({ frontPlaneDistance: 5, backPlaneDistance: 150 }, 0.001, 0.01, 10, perspective);
  const camera = perspective ? new PerspectiveCamera(45, 1, near, far) : new OrthographicCamera(-1, 1, 1, -1, near, far);
  for (const [distance, expected] of [[0.005, -1], [0.15, 1]]) {
    assert.ok(Math.abs(new Vector3(0, 0, -distance).project(camera).z - expected) < 1e-9);
  }
  assert.ok(new Vector3(0, 0, -0.002).project(camera).z < -1);
  assert.ok(new Vector3(0, 0, -0.2).project(camera).z > 1);
  assert.deepEqual(stepViewDepthRange({}, 0.001, 0.01, 10, perspective), { near: 0.01, far: 10 });
  assert.deepEqual(stepViewDepthRange({ backPlaneDistance: 150 }, 0.001, 0.01, 10, perspective), { near: 0.01, far: 0.15 });
}
assert.equal(stepViewDepthRange({ frontPlaneDistance: -5 }, 0.001, 0.01, 10, false).near, -0.005);
assert.ok(stepViewDepthRange({ frontPlaneDistance: 0 }, 0.001, 0.01, 10, true).near > 0);
console.log("STEP depth clipping passed: scaled planes, disabled flags, both projections, and perspective near-plane safety.");
