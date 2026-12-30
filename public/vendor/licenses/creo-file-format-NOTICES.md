# Third-party notices

The library runtime has no third-party dependencies. The C# translations of
Assembly, Curves, Geometry, Primdata, Scalar and Tokens retain the license
markers of their TypeScript sources. The attributions below also apply to
the corresponding C# translations.

The PSB container research in `docs/format-research.md` uses terminology and
facts published by the Apache-2.0/CC-BY-4.0 cadmpeg project. The compact
`SolidPrimdata` array grammar in `src/primdata.ts` is an independent TypeScript
adaptation of cadmpeg-codec-creo's Apache-2.0 `primdata.rs` implementation:
<https://github.com/cadmpeg/cadmpeg>. No cadmpeg runtime code is included.

The plane-specific compact support image in `src/scalar.ts` also uses the
Apache-2.0 scalar research and CC-BY-4.0 format notes from cadmpeg-codec-creo:
<https://github.com/cadmpeg/cadmpeg/blob/main/docs/formats/creo_prt.md>.
Its TypeScript implementation separates plane normals from tangent support
vectors and bounds zero-repeat expansion within the origin coordinates.

PTC, Creo, Creo Parametric, and Pro/ENGINEER are trademarks of PTC Inc. Siemens,
NX, and Parasolid are trademarks of Siemens. This project uses those names only
to identify file formats and is not affiliated with or endorsed by either vendor.
