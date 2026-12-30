# Third-party notices

This package uses `fzstd` for ZIP method 93 (Zstandard) entries. `fzstd` is
Copyright (c) 2021 Arjun Barrett and is distributed under the MIT License.

All stored and Deflate ZIP entries are decoded with browser APIs and do not use
an additional compression library.

This package uses `earcut` for bounded triangulation of validated face polygons
and contained holes. `earcut` is Copyright (c) 2016 Mapbox and is distributed
under the ISC License.

The C# translation of Mapbox Earcut 3.2.3 includes the ISC license in
csharp/FusionFileFormat/EarcutKernel.cs. The C# project uses ZstdSharp.Port
for ZIP method 93, System.IO.Compression for Deflate and StbImageSharp for
texture image decoding. SceneExchange originated in JFK Solutions'
inventor-file-format (MIT).
