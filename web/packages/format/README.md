# @rodeo.build/format

What every one of [Rodeo](https://rodeo.build)'s format packages shares:

- **The contract** (`FormatSpec`, `FormatLib`). A package's `info` entry exports a spec: the format's id, names, extensions, MIME type, every version with how far the package reads and writes it (`VersionRow`), and `detect(bytes)`, which tells its files by their first bytes. Its main entry exports a `FormatLib`: the spec with `read(bytes, { name, files })` and, where it writes the format, `write(model, { version })`.
- **The 3D model readers give** (`MeshModel`): parts, each a named list of flat faces in the file's own units and axes with its colour, opacity, texture and tag; the textures; lights and cameras; what was left out; or, for a file whose repeated parts are blocks, a tree of symbols. A part's faces are flat: `xyz` holds every face's corners one after another, and `starts` where each face begins, so it has `starts.length - 1` faces; `facesOf(part)` gives them as one array each.
- **The 3D model writers take** (`Model3D`): layers of objects, each its pieces of one colour as triangles in millimetres with z up, and symbols placed by matrices.
- Small helpers: `triangulate` (any polygon's corners as triangles), `baseKey` (the key a picked file is found by), `decodeText` (UTF-8, or UTF-16 by its byte order mark) and `head` (first bytes as text, for `detect`).
- **WebAssembly** (`wasmSlot`, `NO_WASM`, `encodeValue`, `decodeValue`, `differ`): where a package ported to Rust keeps its module. Hand the slot a package's `.wasm` once (`await wasm.use(bytes)`) and its readers run there, giving the same values as its TypeScript; without one, or if it ever traps, the TypeScript runs. Its Rust side is the `rodeo-format` crate in `rust/`, which every package's crate builds on: JavaScript's own number and text rules, earcut, the values passed both ways and the module's entry points.

```js
import { ply } from "@rodeo.build/ply";
import { off } from "@rodeo.build/off";

const lib = [ply, off].find((f) => f.detect(bytes));
const model = lib?.read?.(bytes, { name });
```

Plain ECMAScript with no DOM and no Node APIs. Its one dependency is [earcut](https://github.com/mapbox/earcut).

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). The code is in [web/packages/format](https://github.com/rodeobuild/rodeo/tree/main/web/packages/format).
