import assert from "node:assert/strict";
import { build } from "esbuild";
import { OrthographicCamera, PerspectiveCamera, Vector3 } from "three";

const bundle = await build({ entryPoints: ["src/formats/step-view.ts"], bundle: true, write: false, format: "esm", platform: "node" });
const { fittedStepViewHeight } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`);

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
