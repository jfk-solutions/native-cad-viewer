# Third-party notices

Small regression-record byte fragments are drawn from NIST's public MTC CAD assembly package,
including JT transform, material, integer-packet, polyline and line-style witnesses. We acknowledge NIST's
MBE PMI CAD-model project; their inclusion does not imply NIST endorsement. The complete
model archive is not bundled. Source downloads and usage information:
https://www.nist.gov/ctl/smart-connected-systems-division/smart-connected-manufacturing-systems-group/mbe-pmi-0
https://www.nist.gov/document/nist-cad-models-mtc-assembly

The JT integer and topological mesh decoder is an independent TypeScript adaptation informed by the
Siemens JT File Format Reference and the MIT-licensed `svr2kos2/JTReader` implementation:

> MIT License - Copyright (c) 2026 svr2kos2

The full MIT terms are reproduced in `LICENSE`; the same permission and warranty disclaimer apply.

Unsigned fixed bit-length width fields and exact code-text consumption were also cross-checked against
Johannes Raida's MIT-licensed jcadlib decoder (Copyright (c) 2014 Johannes Raida):
https://github.com/Liamsi/jcadlib/blob/master/src/de/raida/jcadlib/cadimport/jt/codec/bitlength/BitlengthDecoder.java
The implementation and regression writers here remain independent; the same MIT permission and warranty
terms reproduced in `LICENSE` apply.

Arithmetic lookahead zero-fill was cross-checked against the same author's codec driver:
https://github.com/Liamsi/jcadlib/blob/master/src/de/raida/jcadlib/cadimport/jt/codec/CodecDriver.java
The cumulative lookup, exact-product arithmetic and BigInt regression encoder here are independently implemented.

The independent LZMA/XZ TypeScript decoder is informed by Igor Pavlov's public-domain LZMA specification
and Lasse Collin/Igor Pavlov's public-domain XZ file-format specification:

- https://www.7-zip.org/sdk.html
- https://tukaani.org/xz/xz-file-format.txt

LZMA2 chunk/reset behavior was also checked against the XZ project's 0BSD-licensed decoder by Igor Pavlov
and Lasse Collin: https://github.com/tukaani-project/xz/blob/master/src/liblzma/lzma/lzma2_decoder.c
No third-party runtime library is bundled or required.

The NX `EXTREFSTREAM` layout is implemented from the cadmpeg Siemens NX format specification,
licensed under CC BY 4.0: https://github.com/cadmpeg/cadmpeg/blob/main/docs/formats/siemens_nx.md

The research-only native assembly probe also tests the OM external-index and UUID framing leads from
section 7.1 of that cadmpeg document. Its index windows are explicitly hypotheses, not a verified record
decoder; corpus findings and fixture implementation are independent. No third-party runtime code is bundled.

JT, NX, Parasolid, and Siemens are trademarks of their respective owners. This project is not affiliated
with or endorsed by Siemens.
