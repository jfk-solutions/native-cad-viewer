import type { CadRuntime } from "../runtime";

// JT texture types: image, normal, pre-lit image, gloss, bump, world normal,
// and spherical environment. Volume textures remain unsupported upstream.
export function nxTextureChoices(runtime: CadRuntime, document: any, mesh: any, meshIndex: number, shape: any) {
  const groups = new Map<number, Map<string, any>>();
  for (const binding of document.jtTextureBindings ?? []) {
    const dimensions = [1, 8, 12].includes(binding.textureType) ? 1
      : [2, 4, 9, 13, 16, 17, 18].includes(binding.textureType) ? 2 : 0;
    if (binding.meshIndex !== meshIndex || !dimensions || binding.textureChannel < 0) continue;
    if (shape.sceneSegmentId && (binding.sceneSegmentId !== shape.sceneSegmentId
      || binding.shapeNodeObjectId !== shape.shapeNodeObjectId
      || binding.nodePath.join(",") !== shape.nodePath.join(","))) continue;
    const channel = mesh.textureCoordinates?.find((value: any) => value.channel === binding.textureCoordinateChannel && value.componentCount >= dimensions);
    const image = document.jtTextureImages?.find((value: any) => value.objectId === binding.imageObjectId && value.segmentId === binding.sceneSegmentId);
    const inline = image?.versionData?.at(-1)?.inlineImages?.[0]?.mipmaps?.[0];
    const resolved = binding.resolvedAssets?.length === 1 ? binding.resolvedAssets[0] : undefined;
    const asset = document.materialTextures?.find((value: any) => value.path === resolved?.assetPath);
    if (!inline?.rgba8 && (!asset || asset.mediaType === "image/tiff")) continue;
    const count = mesh.positions.length / 3;
    if (channel && channel.values.length / channel.componentCount !== count) continue;
    let values = channel?.values;
    let components = channel?.componentCount ?? dimensions;
    let generationMode = 0;
    if (!values) {
      values = runtime.Nx.generateJtLinearTextureCoordinates(mesh.positions, binding.coordinateGenerationModes, binding.coordinateGenerationPlanes, dimensions);
      const modes = binding.coordinateGenerationModes?.slice(0, dimensions);
      if (!values && modes?.length === dimensions && modes.every((mode: number) => mode === 2)
        && binding.coordinateGenerationPlanes?.slice(0, dimensions).length === dimensions
        && binding.coordinateGenerationPlanes.slice(0, dimensions).every((plane: number[]) => plane.length === 4 && plane.every(Number.isFinite))) generationMode = 2;
      else if (!values && dimensions === 2 && (binding.textureType === 18 || modes?.length === dimensions && modes.every((mode: number) => mode === 3))) generationMode = 3;
      else if (!values && modes?.length === dimensions && modes.every((mode: number) => mode === 5)) generationMode = 5;
    }
    if (!values && !generationMode) continue;
    const coordinates = new Float32Array(count * 2);
    if (values) for (let vertex = 0; vertex < count; vertex++) {
      coordinates[vertex * 2] = values[vertex * components];
      coordinates[vertex * 2 + 1] = dimensions === 1 ? 0.5 : values[vertex * components + 1];
    }
    const signature = JSON.stringify([binding.sceneSegmentId, binding.imageObjectId, resolved?.assetPath,
      binding.textureType, binding.textureCoordinateChannel, binding.blendType, binding.blendColor,
      binding.sWrapMode, binding.tWrapMode, binding.textureTransform, binding.coordinateGenerationModes, binding.coordinateGenerationPlanes]);
    const choices = groups.get(binding.textureChannel) ?? new Map<string, any>();
    choices.set(signature, { binding, inline, asset, coordinates, dimensions, generationMode });
    groups.set(binding.textureChannel, choices);
  }
  return [...groups.entries()].sort(([a], [b]) => a - b)
    .flatMap(([, choices]) => choices.size === 1 ? [...choices.values()] : []).slice(-8);
}

const combine = `
vec4 nxCombine(vec4 base, vec4 texel, int mode, vec4 blend) {
  if (mode == 0) return base;
  if (mode == 1) return vec4(mix(base.rgb, texel.rgb, texel.a), base.a);
  if (mode == 3) return texel;
  if (mode == 4) return vec4(mix(base.rgb, blend.rgb, texel.rgb), base.a * texel.a);
  if (mode == 5) return vec4(base.rgb + texel.rgb, base.a * texel.a);
  return base * texel;
}`;

/** Keep JT channel order and blend modes, including camera-dependent UVs. */
export function applyNxTextureLayers(THREE: any, geometry: any, material: any, layers: any[]) {
  if (!layers.length) return;
  for (let i = 0; i < layers.length; i++) geometry.setAttribute(`nxUv${i}`, new THREE.BufferAttribute(layers[i].coordinates, 2));
  material.customProgramCacheKey = () => `nx-layers-${JSON.stringify(layers.map(({ binding, dimensions, generationMode }) => [binding.textureType, binding.blendType, dimensions, generationMode]))}`;
  material.onBeforeCompile = (shader: any) => {
    shader.uniforms.nxWorldNormalRotation = { value: new THREE.Matrix3().set(1, 0, 0, 0, 0, 1, 0, -1, 0) };
    let vertexDeclarations = "", fragmentDeclarations = `uniform mat3 nxWorldNormalRotation;\n${combine}`, assignments = "", pre = "", post = "", normals = "", gloss = "";
    layers.forEach((layer, i) => {
      const { binding, texture, dimensions, generationMode } = layer;
      const prefix = `nx${i}`;
      shader.uniforms[`${prefix}Map`] = { value: texture };
      shader.uniforms[`${prefix}Transform`] = { value: texture.matrix };
      shader.uniforms[`${prefix}Blend`] = { value: new THREE.Vector4(...(binding.blendColor ?? [0, 0, 0, 0])) };
      vertexDeclarations += `attribute vec2 nxUv${i}; varying vec2 ${prefix}Uv; uniform mat3 ${prefix}Transform;\n`;
      fragmentDeclarations += `uniform sampler2D ${prefix}Map; uniform vec4 ${prefix}Blend; varying vec2 ${prefix}Uv;\n`;
      let coordinates = `nxUv${i}`;
      if (generationMode === 2) {
        for (let component = 0; component < dimensions; component++) {
          shader.uniforms[`${prefix}Plane${component}`] = { value: new THREE.Vector4(...binding.coordinateGenerationPlanes[component]) };
          vertexDeclarations += `uniform vec4 ${prefix}Plane${component};\n`;
        }
        coordinates = `vec2(dot(${prefix}Plane0, mvPosition), ${dimensions === 1 ? "0.5" : `dot(${prefix}Plane1, mvPosition)`})`;
      } else if (generationMode === 3) {
        assignments += `vec3 ${prefix}Reflection = reflect(normalize(mvPosition.xyz), normalize(transformedNormal));\n`;
        coordinates = `(${prefix}Reflection.xy / max(2.0 * length(vec3(${prefix}Reflection.xy, ${prefix}Reflection.z + 1.0)), 1e-8) + 0.5)`;
      } else if (generationMode === 5) coordinates = `vec2(normalize(transformedNormal).x, ${dimensions === 1 ? "0.5" : "normalize(transformedNormal).y"})`;
      assignments += `${prefix}Uv = (${prefix}Transform * vec3(${coordinates}, 1.0)).xy;\n`;
      const sample = `texture2D(${prefix}Map, ${prefix}Uv)`;
      const blend = (target: string) => `${target} = nxCombine(${target}, ${sample}, ${binding.blendType ?? 2}, ${prefix}Blend);\n`;
      if ([8, 9].includes(binding.textureType)) pre += blend("diffuseColor");
      else if ([1, 2, 18].includes(binding.textureType)) post += blend("nxOutgoing");
      else if ([12, 13].includes(binding.textureType)) gloss += blend("nxGloss");
      else if (binding.textureType === 17) normals += `normal = normalize(mat3(viewMatrix) * nxWorldNormalRotation * (${sample}.xyz * 2.0 - 1.0));\n`;
      else if (binding.textureType === 4) normals += `{
        vec3 p1 = dFdx(-vViewPosition), p2 = dFdy(-vViewPosition);
        vec2 t1 = dFdx(${prefix}Uv), t2 = dFdy(${prefix}Uv);
        float det = t1.x * t2.y - t1.y * t2.x;
        if (abs(det) > 1e-8) normal = normalize(mat3(normalize((p1*t2.y-p2*t1.y)/det), normalize((-p1*t2.x+p2*t1.x)/det), normal) * (${sample}.xyz*2.0-1.0));
      }\n`;
      else if (binding.textureType === 16) normals += `{
        float height = ${sample}.r;
        vec3 p1 = dFdx(-vViewPosition), p2 = dFdy(-vViewPosition);
        vec3 r1 = cross(p2, normal), r2 = cross(normal, p1);
        float det = dot(p1, r1);
        if (abs(det) > 1e-8) normal = normalize(normal - (r1*dFdx(height)+r2*dFdy(height))/det);
      }\n`;
    });
    shader.vertexShader = vertexDeclarations + shader.vertexShader.replace("#include <project_vertex>", `#include <project_vertex>\n${assignments}`);
    shader.fragmentShader = fragmentDeclarations + shader.fragmentShader
      .replace("#include <color_fragment>", `#include <color_fragment>\n${pre}`)
      .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>\n${normals}`)
      .replace("#include <lights_physical_fragment>", `#include <lights_physical_fragment>\n${gloss ? `vec4 nxGloss = vec4(1.0);\n${gloss}material.specularColor *= nxGloss.rgb; material.specularColorBlended *= nxGloss.rgb;` : ""}`)
      .replace("#include <opaque_fragment>", `vec4 nxOutgoing = vec4(outgoingLight, diffuseColor.a);\n${post}outgoingLight = nxOutgoing.rgb; diffuseColor.a = nxOutgoing.a;\n#include <opaque_fragment>`);
  };
}
