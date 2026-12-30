# Third-party notices

Parts of the modern SolidWorks stream-container parser and document metadata
mapping are TypeScript ports derived from the MIT-licensed OpenSWX project.

- OpenSWX: https://github.com/schwitters/openswx
- Copyright (c) 2026 OpenSWX contributors
- License: MIT

The `Contents/DisplayLists` tessellation decoder is a TypeScript port derived
from the Apache-2.0-licensed cadmpeg project. The native Parasolid named-attribute
primitive decoder and typed topology core/ownership-chain decoder also follow
cadmpeg's layouts and implementation.
Its SolidWorks format specification is published under CC-BY-4.0.

- cadmpeg: https://github.com/cadmpeg/cadmpeg
- License: Apache-2.0
- SolidWorks format specification: CC-BY-4.0

The effective PARTITION/PMARK field layouts were implemented with reference to
the base schema catalog published by the MIT-licensed ps-parser project.

- ps-parser: https://github.com/khoanguyen-3fc/ps-parser
- Schema reference: https://github.com/khoanguyen-3fc/ps-parser/blob/main/assets/sch_13006.s_t
- License: MIT

MIT License

Copyright (c) 2026 khoanguyen-3fc

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

The native `Contents/CusProps` CArchive record layout was implemented with
reference to the Apache-2.0-licensed SWFormat interoperability project.

- SWFormat: https://github.com/KenM76/swformat
- License: Apache-2.0
