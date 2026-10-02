export type StepClipping = {
  kind: "plane";
  position: readonly [number, number, number];
  normal: readonly [number, number, number];
} | {
  kind: "intersection" | "union";
  children: readonly StepClipping[];
};

const clippingCleanup = new WeakMap<object, () => void>();
const clippingUniforms = new WeakMap<object, { planes: any[]; worldToModel: any }>();

/** Replace STEP clipping without stacking shader or render callbacks. */
export function applyStepClipping(THREE: any, model: any, clipping?: StepClipping): void {
  clippingCleanup.get(model)?.();
  clippingCleanup.delete(model);
  if (!clipping) return;
  const restore: Array<() => void> = [];
  let uniforms = clippingUniforms.get(model);
  if (!uniforms) {
    uniforms = { planes: [], worldToModel: new THREE.Matrix4() };
    clippingUniforms.set(model, uniforms);
  }
  const { planes, worldToModel } = uniforms;
  planes.length = 0;
  const expression = (node: StepClipping): string => {
    if (node.kind === "plane") {
      const index = planes.length;
      const [x, y, z] = node.normal;
      planes.push(new THREE.Vector4(x, y, z, -(x * node.position[0] + y * node.position[1] + z * node.position[2])));
      return `(dot(vec4(stepClipPosition, 1.0), stepClipPlanes[${index}]) >= 0.0)`;
    }
    if (!node.children.length) return node.kind === "intersection" ? "true" : "false";
    return `(${node.children.map(expression).join(node.kind === "intersection" ? " && " : " || ")})`;
  };
  const retained = expression(clipping);
  const materials = new Set<any>();
  model.traverse((object: any) => {
    // Generated caps already follow the complete Boolean section boundary.
    if (!object.material || object.userData?.stepSectionCap) return;
    const beforeRender = object.onBeforeRender;
    restore.push(() => { object.onBeforeRender = beforeRender; });
    object.onBeforeRender = function (...args: any[]) {
      worldToModel.copy(model.matrixWorld).invert();
      beforeRender?.apply(this, args);
    };
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      if (materials.has(material)) continue;
      materials.add(material);
      const beforeCompile = material.onBeforeCompile;
      const originalCacheKey = material.customProgramCacheKey;
      restore.push(() => {
        material.onBeforeCompile = beforeCompile;
        material.customProgramCacheKey = originalCacheKey;
        material.needsUpdate = true;
      });
      const cacheKey = material.customProgramCacheKey();
      material.customProgramCacheKey = () => `${cacheKey}|step-clipping:${retained}`;
      material.onBeforeCompile = function (shader: any, renderer: any) {
        beforeCompile.call(this, shader, renderer);
        shader.uniforms.stepWorldToModel = { value: worldToModel };
        shader.uniforms.stepClipPlanes = { value: planes };
        shader.vertexShader = `uniform mat4 stepWorldToModel;\nvarying vec3 stepClipPosition;\n${shader.vertexShader}`
          .replace("#include <project_vertex>", "#include <project_vertex>\nstepClipPosition = (stepWorldToModel * modelMatrix * vec4(transformed, 1.0)).xyz;");
        shader.fragmentShader = `varying vec3 stepClipPosition;\n${planes.length ? `uniform vec4 stepClipPlanes[${planes.length}];\n` : ""}${shader.fragmentShader}`
          .replace("#include <clipping_planes_fragment>", `#include <clipping_planes_fragment>\nif (!(${retained})) discard;`);
      };
      material.needsUpdate = true;
    }
  });
  clippingCleanup.set(model, () => { for (const reset of restore) reset(); });
}
