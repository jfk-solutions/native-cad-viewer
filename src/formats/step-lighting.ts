type Point3 = readonly [number, number, number];
type LightBase = { color: Point3; sourceEntityId: number };
type LocatedLight = { position: Point3; constantAttenuation: number; distanceAttenuation: number };

export type StepLight = LightBase & (
  | { kind: "ambient" }
  | { kind: "directional"; direction: Point3 }
  | (LocatedLight & { kind: "positional" })
  | (LocatedLight & { kind: "spot"; direction: Point3; spreadAngle: number; concentrationExponent: number })
);

/** Authored STEP lights use 1 / (constant + coefficient * distance), in millimetres. */
export function createStepLighting(THREE: any, scene: any, fallbackLights: any[]) {
  let group: any;
  let restore: Array<() => void> = [];
  const materialUniforms = new WeakMap<object, number[]>();

  const clear = () => {
    for (const reset of restore.reverse()) reset();
    restore = [];
    if (group) {
      scene.remove(group);
      group.traverse((object: any) => object.dispose?.());
      group = undefined;
    }
  };

  const apply = (model: any, sources?: readonly StepLight[]) => {
    clear();
    if (sources === undefined) return;
    for (const light of fallbackLights) {
      const visible = light.visible;
      restore.push(() => { light.visible = visible; });
      light.visible = false;
    }
    model.updateWorldMatrix(true, false);
    const scaleVector = model.getWorldScale(new THREE.Vector3());
    const scale = Math.max(Math.abs(scaleVector.x), Math.abs(scaleVector.y), Math.abs(scaleVector.z), 1e-12);
    const spotExponents: number[] = [];
    group = new THREE.Group();
    group.name = "STEP saved-view lights";
    for (const source of sources) {
      const color = new THREE.Color().fromArray(source.color);
      let light: any;
      if (source.kind === "ambient") light = new THREE.AmbientLight(color, 1);
      else if (source.kind === "directional") {
        light = new THREE.DirectionalLight(color, 1);
        const direction = new THREE.Vector3().fromArray(source.direction).transformDirection(model.matrixWorld);
        light.position.copy(direction).negate();
        light.target.position.set(0, 0, 0);
        group.add(light.target);
      } else {
        light = source.kind === "spot" ? new THREE.SpotLight(color, 1) : new THREE.PointLight(color, 1);
        light.position.fromArray(source.position).applyMatrix4(model.matrixWorld);
        // These uniform slots carry STEP's coefficients for the shader below.
        light.distance = Math.max(0, source.constantAttenuation);
        light.decay = Math.max(0, source.distanceAttenuation) / scale;
        if (source.kind === "spot") {
          light.angle = Math.max(0, Math.min(Math.PI, source.spreadAngle));
          light.penumbra = 0;
          const direction = new THREE.Vector3().fromArray(source.direction).transformDirection(model.matrixWorld);
          light.target.position.copy(light.position).add(direction);
          group.add(light.target);
          spotExponents.push(Math.max(0, source.concentrationExponent));
        }
      }
      light.name = `STEP ${source.kind} light #${source.sourceEntityId}`;
      group.add(light);
    }
    scene.add(group);

    const lightParameters = THREE.ShaderChunk.lights_pars_begin
      .replace(/float getDistanceAttenuation\([^]*?\n\}/, `float getDistanceAttenuation( const in float lightDistance, const in float constantAttenuation, const in float distanceAttenuation ) {
        return 1.0 / max( constantAttenuation + distanceAttenuation * lightDistance, 1e-6 );
      }`)
      .replace(/(void getSpotLightInfo\([^)]*)\)/, "$1, const in float stepConcentrationExponent )")
      .replace("getSpotAttenuation( spotLight.coneCos, spotLight.penumbraCos, angleCos )", "(angleCos >= spotLight.coneCos ? pow(max(angleCos, 0.0), stepConcentrationExponent) : 0.0)");
    const lightFragment = THREE.ShaderChunk.lights_fragment_begin
      .replace("getSpotLightInfo( spotLight, geometryPosition, directLight );", "getSpotLightInfo( spotLight, geometryPosition, directLight, stepSpotExponents[ i ] );");
    const materials = new Set<any>();
    model.traverse((object: any) => {
      for (const material of Array.isArray(object.material) ? object.material : object.material ? [object.material] : []) {
        if (!material.isMeshPhongMaterial || materials.has(material)) continue;
        materials.add(material);
        // Three retains custom uniforms when this material reuses a program.
        // Mutate the original array so a cached program sees the current view.
        let exponents = materialUniforms.get(material);
        if (!exponents) { exponents = []; materialUniforms.set(material, exponents); }
        exponents.splice(0, exponents.length, ...spotExponents);
        const beforeCompile = material.onBeforeCompile, originalCacheKey = material.customProgramCacheKey;
        const key = originalCacheKey.call(material);
        restore.push(() => {
          material.onBeforeCompile = beforeCompile;
          material.customProgramCacheKey = originalCacheKey;
          material.needsUpdate = true;
        });
        material.customProgramCacheKey = () => `${key}|step-lighting:${spotExponents.length}`;
        material.onBeforeCompile = function (shader: any, renderer: any) {
          beforeCompile.call(this, shader, renderer);
          shader.uniforms.stepSpotExponents = { value: exponents };
          shader.fragmentShader = `#if NUM_SPOT_LIGHTS > 0\nuniform float stepSpotExponents[NUM_SPOT_LIGHTS];\n#endif\n${shader.fragmentShader}`
            .replace("#include <lights_pars_begin>", lightParameters)
            .replace("#include <lights_fragment_begin>", lightFragment);
        };
        material.needsUpdate = true;
      }
    });
  };
  return { apply, clear };
}
