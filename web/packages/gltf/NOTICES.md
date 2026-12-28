# Third-party notices

@rodeo.build/gltf is licensed under MIT OR Apache-2.0 (LICENSE-MIT, LICENSE-APACHE). Parts of it follow the work of other projects:

## meshoptimizer

`src/meshopt.ts` is a TypeScript port of the scalar vertex, index and filter decoders of meshoptimizer (https://github.com/zeux/meshoptimizer), changed to read from typed arrays without WebAssembly.

```text
MIT License

Copyright (C) 2016-2026, by Arseny Kapoulkine (arseny.kapoulkine@gmail.com)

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

## Draco

`src/draco.ts` unpacks `KHR_draco_mesh_compression` geometry with draco3d (https://github.com/google/draco), a dependency under the Apache License 2.0, Copyright 2016-2026 The Draco Authors. No Draco code is in this package.

## Basis Universal

`src/ktx2.ts` unpacks `KHR_texture_basisu` pictures with Basis Universal's transcoder (https://github.com/BinomialLLC/basis_universal), under the Apache License 2.0, Copyright Binomial LLC. The program that uses this package gives it the transcoder; none of it is in this package.
