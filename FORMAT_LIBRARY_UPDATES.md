# Format library audit — 2026-09-19

All eight sibling 3D format repositories were fetched and checked against `origin/main`. None was behind; STEP, CATIA, Fusion and SolidWorks had additional local commits, which were retained. All eight were rebuilt before rebundling. Exact revisions and browser asset checksums are recorded in [the generated manifest](./public/vendor/manifest.json).

## Published dependencies

| Library | Previous → selected | Integration review |
| --- | --- | --- |
| Three.js | 0.185.1 → 0.186.0 | Existing loaders gain Rhino PBR/metadata improvements, basic 3MF beam lattices, glTF instancing/texture-transform fixes, PCD comment parsing fixes and USD connected attributes. Reviewed the migration guide; none of the removed APIs is used by our adapters. |
| rhino3dm | 8.17.0 → 8.35.0 | Replaced both browser JS and WASM together; verified a generated 3DM triangle through the actual Three.js worker loader. |
| acad-ts | 3.0.2 → 3.2.0 | Current reader supports DWG/DXF metadata mapping and codepage handling. Both the direct DXF parser and Inventor's optional DWG decoder now resolve the same root package; previously the latter could bundle its older private dependency. |
| Demo3D | 1.8.0, already latest | Retains the injected Three.js adapter and existing procedural/render options. A scoped npm override selects the host Three.js version because its optional peer range still names r185. |
| web-ifc | 0.0.77, already latest | JS/WASM pairing retained. |
| fflate / 7z-wasm | 0.8.3 / 1.2.0, already latest | Existing archive integrations retained. |
| OpenCascade.js | 2.0.0-beta.b5ff984, current beta | Retained the existing kernel. The npm `latest` tag is the older 1.1.1 line; replacing the beta with it would downgrade the API. |
| earcut / fzstd / bzip2-wasm | 3.2.3 / 0.1.1 / 1.1.1 | Registry versions checked; source-library dependency trees supply these decoder dependencies. |

Sources: [Three.js r186 release notes](https://github.com/mrdoob/three.js/releases/tag/r186), [migration guide](https://github.com/mrdoob/three.js/wiki/Migration-Guide#185--186), [Rhino source](https://github.com/mcneel/rhino3dm), [acad-ts documentation](https://github.com/node-projects/acad-ts), and the installed package metadata/npm registry. Package versions are pinned by `package-lock.json`.

## Native reader capabilities reviewed

| Reader | Current upstream capability and viewer action |
| --- | --- |
| Inventor | Rebuilt the parser, native B-Rep/STEP writer and Three.js adapter, including the latest typed topology selectors. Existing render-scene, texture loading, selection and exact STEP export paths continue to use those library APIs. |
| Creo | Native analytic/pcurve reconstruction, inherited appearances, saved-view orientation and assembly occurrences have expanded beyond saved display strips. The viewer now composes assembly scenes before checking geometry, preserves unresolved occurrences and face/primitive provenance, maps native diffuse/ambient/highlight coefficients, and fits using the current saved orientation. |
| Solid Edge | Rebuilt the existing workspace/Three.js integration. Newly decoded PartsLite feature/sketch bounds, reference planes and coordinate-system inventories are exposed in document properties. Existing native texture/appearance and selection handling remains delegated to its adapter. |
| Siemens NX | Updated parser plus adapter support for up to eight unambiguous JT texture channels, ordered blends, pre/post-light images, gloss, tangent/world normal maps, bump and spherical environment images. Supports 1D/2D coordinates, object-linear generation and camera-dependent eye-linear/spherical/normal generation. Preserves per-vertex alpha instead of averaging it. |
| CATIA | Rebuilt V4/V5 parsing and scene generation, including current face-owned analytic/NURBS normals and typed tessellation rejections. Existing mesh normals, materials, hierarchy and diagnostic mapping accept the resulting scene data. |
| Fusion | Rebuilt native tessellation, physical materials and the Three.js adapter. OGS render-node occurrences and transparent-layer records remain parser metadata; the upstream adapter determines which validated geometry and materials can actually render. |
| SolidWorks | Rebuilt parsing/workspace/Three.js integration, including OPC-versus-ZIP detection and structured failure context. Existing scene conversion and recursive reference loading remain compatible. |
| STEP | Rebuilt the dedicated worker, including locally refined spline volumes/curves/surfaces. Its bytes are unchanged from the previous bundle. The guarded Solid Edge shape-relationship bridge patch is still required by this source revision and remains in place. |

EPLAN is a 2D dependency with ongoing uncommitted edits in its separate repository. Its existing compiled integration was retained; this audit did not modify or rebuild that working tree. Its resulting bundled bytes are covered by the runtime checksum.

## Limits

This update follows supported reader outputs; it does not claim complete native CAD semantics. In particular, NX JT 10.x, exact Parasolid geometry, procedural mapping-surface UV generation and ambiguous texture bindings remain unsupported. TIFF assets need a decoder and remain skipped. NX shader-layer effects are viewer rendering and are not baked into exported glTF/OBJ materials. Native assembly placements remain limited to what each parser decodes; NX's diagnosed fallback layout is still approximate.

Three.js r186 also introduces Gaussian-splat/TSL capabilities. These are not connected to this viewer's conventional WebGL mesh loader/export path; PLY remains a mesh/point-cloud format here. Optional library renderer backends, editing/writing APIs and parser research inventories are not automatically new viewer features.

## Verification

- `npm ci`: dependency tree installs with the scoped Demo3D peer override.
- All eight native library builds and `npm run bundle:vendor`.
- `npm run typecheck` and `npm run build`.
- `npm run test:formats`: generated-coordinate and ambiguous/instance-bound texture cases, all supported JT image roles, per-vertex alpha, texture disposal, Creo assembly transforms/unit conversion, appearance and face provenance.
- `npm run test:browser`: actual Edge WebGL shader compilation/rendering with eight layers across four coordinate modes, and a Rhino 3DM round trip through its worker/WASM loader.

These focused checks do not constitute a full real-world CAD corpus regression. Existing build warnings remain for BZip2's inactive Node `require` branches and the large lazy IFC chunk.
