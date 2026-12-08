# Third-party notices

@rodeo.build/jt is licensed under MIT OR Apache-2.0 (LICENSE-MIT, LICENSE-APACHE). Parts of it follow the work of other projects:

## JTReader

`src/jtCodecs.ts` and `src/jtTopoMesh.ts` follow the codec layout and decoder control flow of svr2kos2's JTReader (codec/Int32CDP.cs, codec/BitlengthDecoder.cs and its TopoMesh reader).

```text
MIT License

Copyright (c) 2026 svr2kos2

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
```

## LZMA SDK

`src/lzma.ts` follows Igor Pavlov's LzmaDec.c from the LZMA SDK (https://www.7-zip.org/sdk.html), which is in the public domain.
