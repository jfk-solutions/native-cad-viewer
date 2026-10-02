import assert from "node:assert/strict";

export async function checkStepViewSelection(page, bytes) {
  const result = await page.evaluate(async bytes => {
    const runtime = await import("/vendor/cad-viewer-runtime.min.js");
    const { loadOcctModel, selectStepView, toggleStepVisibility } = await import("/src/formats/step.ts");
    const { model } = await loadOcctModel(runtime, new File([new Uint8Array(bytes)], "views.step"), new runtime.THREE.LoadingManager());
    const views = model.userData.stepViews;
    const top = views.findIndex(view => view.name === "TOP"), iso = views.findIndex(view => view.isDefault);
    const snapshot = () => {
      const counts = { meshes: 0, curves: 0, points: 0, texts: 0, caps: 0 };
      model.traverseVisible(object => {
        if (object.userData.stepSectionCap) counts.caps++;
        else if (object.isPoints) counts.points++;
        else if (object.isLine) counts.curves++;
        else if (object.isMesh && object.userData.inventor?.kind === "STEP body") counts.meshes++;
        else if (object.isMesh) counts.texts++;
      });
      return counts;
    };
    try {
      const initial = snapshot();
      selectStepView(model, top);
      const topState = snapshot();
      let body;
      model.traverseVisible(object => { if (object.userData.inventor?.kind === "STEP body") body = object; });
      toggleStepVisibility(body);
      selectStepView(model, iso);
      selectStepView(model, top);
      const manualHidden = !body.visible;
      toggleStepVisibility(body);
      selectStepView(model, -1);
      const full = snapshot();
      selectStepView(model, iso);
      return { top, iso, initial, topState, manualHidden, full, restored: snapshot() };
    } finally {
      model.traverse(object => {
        object.geometry?.dispose();
        for (const material of Array.isArray(object.material) ? object.material : object.material ? [object.material] : []) {
          material.map?.dispose(); material.dispose();
        }
      });
    }
  }, [...bytes]);
  assert.ok(result.top >= 0 && result.iso >= 0);
  assert.ok(result.initial.caps > 0);
  assert.deepEqual(result.topState, { meshes: 1, curves: 1, points: 0, texts: 0, caps: 0 });
  assert.equal(result.manualHidden, true);
  assert.deepEqual(result.full, { meshes: 3, curves: 1, points: 1, texts: 1, caps: 0 });
  assert.deepEqual(result.restored, result.initial);
}

export async function checkNonDefaultSectionCaps(page, bytes) {
  const result = await page.evaluate(async bytes => {
    const runtime = await import("/vendor/cad-viewer-runtime.min.js");
    const { loadOcctModel, selectStepView } = await import("/src/formats/step.ts");
    const source = new TextDecoder().decode(new Uint8Array(bytes)).replace(
      "#21=CAMERA_MODEL_D3('TOP',#15,#20);",
      "#21=(REPRESENTATION_ITEM('TOP') GEOMETRIC_REPRESENTATION_ITEM() CAMERA_MODEL() CAMERA_MODEL_D3(#15,#20) CAMERA_MODEL_D3_MULTI_CLIPPING((#51)));",
    );
    const { model } = await loadOcctModel(runtime, new File([source], "non-default-section.step"), new runtime.THREE.LoadingManager());
    try {
      const top = model.userData.stepViews.findIndex(view => view.name === "TOP");
      selectStepView(model, top);
      let count = 0, aligned = true;
      model.traverseVisible(object => {
        if (!object.userData.stepSectionCap) return;
        count++;
        const positions = object.geometry.getAttribute("position");
        for (let index = 0; index < positions.count; index++) aligned &&= Math.abs(positions.getX(index) - 10) < 1e-5;
      });
      selectStepView(model, -1);
      let fullCaps = 0;
      model.traverseVisible(object => { if (object.userData.stepSectionCap) fullCaps++; });
      return { count, aligned, fullCaps };
    } finally {
      model.traverse(object => {
        object.geometry?.dispose();
        for (const material of Array.isArray(object.material) ? object.material : object.material ? [object.material] : []) {
          material.map?.dispose(); material.dispose();
        }
      });
    }
  }, [...bytes]);
  assert.ok(result.count > 0, "non-default clipped view must have section caps");
  assert.equal(result.aligned, true, "only the selected view's section plane may contribute caps");
  assert.equal(result.fullCaps, 0);
}
