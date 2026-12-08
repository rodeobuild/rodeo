# Format packages

Rodeo's file formats, one package each, so any program can read and write them, not only Rodeo. Each package is plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun. Every package keeps the same contract, and its readers return the same model, so a program takes any format the same way.

| Package | What it does |
|---|---|
| [@rodeo.build/format](format) | The contract every package keeps (`FormatSpec`, `FormatLib`), the 3D model readers give (`MeshModel`) and writers take (`Model3D`), the Object Info sets readers fill (`Property`, `PropertySets`), and small helpers (`triangulate`, `treeTop`, `treeFaces`, `treeLines`, `unfoldTree`, `placementOf`, `det3`, `baseKey`, `decodeText`) |
| [@rodeo.build/vwx](vwx) | Vectorworks (.vwx, .sta, MiniCAD .mcd), read and write, and the drawing model Rodeo keeps every drawing in, which the other drawing formats read into and write from |
| [@rodeo.build/codecs](codecs) | The byte formats files are built from: numbers, CRC-32, zlib, gzip, zip, XML, TGA, PNG and JPEG, Windows bitmaps (DIB), OLE compound files, and the parts writer big files are streamed through |
| [@rodeo.build/brep](brep) | The neutral B-rep model (bodies, faces, loops, curves and surfaces) the solid formats read into, and OpenCascade's mesher (occt-import-js), which the program loads and passes in |
| [@rodeo.build/ply](ply) | PLY, read and write |
| [@rodeo.build/off](off) | OFF, read |
| [@rodeo.build/vox](vox) | MagicaVoxel, read |
| [@rodeo.build/ms3d](ms3d) | MilkShape 3D, read |
| [@rodeo.build/ac3d](ac3d) | AC3D, read |
| [@rodeo.build/lwo](lwo) | LightWave 3D, read |
| [@rodeo.build/amf](amf) | AMF, read |
| [@rodeo.build/directx](directx) | DirectX .x, read |
| [@rodeo.build/3mf](3mf) | 3MF, read and write |
| [@rodeo.build/vrml](vrml) | VRML and X3D, read |
| [@rodeo.build/alembic](alembic) | Alembic (Ogawa), read |
| [@rodeo.build/houdini](houdini) | Houdini .geo and .bgeo, read |
| [@rodeo.build/citygml](citygml) | CityGML, read |
| [@rodeo.build/cityjson](cityjson) | CityJSON and CityJSONSeq, read |
| [@rodeo.build/stl](stl) | STL, ASCII and binary, read |
| [@rodeo.build/obj](obj) | Wavefront OBJ with its .mtl, free-form curves and surfaces, read |
| [@rodeo.build/gltf](gltf) | glTF 2.0, .glb and .gltf, read |

The rest of Rodeo's formats are still in `web/src/import` and `web/src/export`, and move here one by one. STL, OBJ and glTF are written by the editor from its own drawing, so their writers are still in `web/src/export`; until they move, `web/src/convert/versions.ts` adds the editor's write column to those formats' rows (`editorWrites`).

## The contract

A format package has two entries:

- **`@rodeo.build/<name>/info`** exports the format's `FormatSpec`: its id, names, extensions, MIME type, every version with how far the package reads and writes it, and `detect(bytes)`, which tells its files by their first bytes. It loads no reader, so a program can list formats cheaply.
- **`@rodeo.build/<name>`** exports its `FormatLib`: the spec with `read(bytes, { name, files })` and, where the package writes the format, `write(model, { version })`. It also exports the reader and writer functions under their own names.

```js
import { ply } from "@rodeo.build/ply";
import { off } from "@rodeo.build/off";

const lib = [ply, off].find((f) => f.detect(bytes));
const model = lib?.read?.(bytes, { name }); // MeshModel: parts, textures, lights, views, what was skipped
const out = ply.write(scene, { version: "ascii" }); // from a Model3D
```

## How Rodeo uses them

The editor, the converter and the command line import a package by its npm name, from its sources: `web/tsconfig.json`'s `paths` and `web/vite.config.ts`'s `resolve.alias` map `@rodeo.build/<name>` to `packages/<name>/src/index.ts`, and `@rodeo.build/<name>/info` to its `info.ts`. Nothing is installed. The readers are loaded only when a file of their format is opened (`await import("@rodeo.build/ply")`). The format table (`web/src/convert/formats.ts`) and the version ledger (`versions.ts`, which writes docs/VERSIONS.md) take each format's names, extensions and versions from its spec, and the converter tells a file with no known extension by the specs' `detect` (`web/src/convert/packages.ts`).

The drawing model is a package too: `@rodeo.build/vwx` is the Vectorworks reader and writer and the document the editor edits, so the editor imports its modules one by one (`@rodeo.build/vwx/types`, `@rodeo.build/vwx/edit`). A package opens its modules that way by listing `"./*"` in its exports and mapping `@rodeo.build/<name>/*` in both tsconfigs' `paths` (Vite's alias maps any `@rodeo.build/<name>/<module>`); `build` then makes each module an entry, and other packages may import them too.

Some files moved here are still reached by their old paths (`web/packages/vwx/src/bytes.ts`, `web/src/export/flate.ts`, `web/src/import/zip.ts` and others), which now only re-export from `@rodeo.build/codecs`. New code imports the package.

## The rules

`npx tsx scripts/packages.ts check` (from `web/`) keeps them:

- A package is a folder with `package.json`, `README.md` and `src/index.ts`, named `@rodeo.build/<folder>`.
- Its code imports only its own files, the packages and npm modules its `package.json` depends on, and nothing from the editor, Node or the DOM. `packages/tsconfig.json` typechecks every package with ECMAScript and the few web APIs every runtime has only (`env.d.ts`): `TextDecoder`, `TextEncoder`, `atob`, `btoa`, `Blob`, `AbortSignal`, `crypto.getRandomValues` and `WebAssembly.RuntimeError`.
- Packages depend on each other one way (no cycles).
- A package is imported as `@rodeo.build/<name>` or `@rodeo.build/<name>/info`, or by one of its modules when it opens them (`"./*"`).
- A format package exports its spec from `src/info.ts` and its `FormatLib` from `src/index.ts`, is listed in `web/src/convert/packages.ts`, has `write` exactly when its spec names a version it writes, and its README's versions table is the one `npx tsx scripts/packages.ts write` makes from the spec.
- Its checks (`src/*.check.ts`, run with `npx tsx packages/<name>/src/<name>.check.ts`) import only its own files, its dependencies and `node:`.

## Moving a format here

1. Move its files with `npx tsx scripts/packages.ts move <name> src/import/foo.ts=read.ts src/export/foo.ts=write.ts …` (`=<as>` renames; a folder keeps its files' paths). It runs `git mv`, so history follows, and rewrites every import of them, in the editor and in the moved files, to the package; it prints what the moved files still import from the editor. Several sessions can move formats in one folder at once: it takes a lock (`web/.packages.lock`). A check of the editor's own code (as `nearOrigin`, which the importer runs after the CityGML reader) stays in `web/src` as its own check.
2. Point what is left at the packages: `@rodeo.build/format` (the model types, `triangulate`, the tree helpers, `baseKey`, `decodeText`), `@rodeo.build/codecs`, `@rodeo.build/brep`, and the drawing model's modules (`@rodeo.build/vwx/<module>`; `meshFile` holds the `MeshFile` the 3D readers give the editor, `bounds` the extents of shapes). Something it needs from the editor means the shared part belongs in one of those first; what only the editor can do (load a WebAssembly file by its URL, draw on a canvas) it passes in, as `web/src/app/occtLib.ts` passes OpenCascade's loader.
3. Write `src/info.ts` (its spec, with the version rows moved out of `web/src/convert/versions.ts`), `src/index.ts` (its `FormatLib`), `package.json` and `README.md` (copy a neighbour's).
4. Point the editor at it: the `import()` in `web/src/app/meshImport.ts` and `web/src/convert/read.ts`, its row in `formats.ts` (`fromSpec`), its versions in `versions.ts`, and its spec in `web/src/convert/packages.ts`.
5. Run `npx tsx scripts/packages.ts write`, `npx tsc --noEmit`, the package's checks, `npx tsx scripts/versions.ts check` and `npx tsx scripts/packages.ts try`. Update the format's ledger page (docs/formats/) with its new paths.

## Building and publishing

`npx tsx scripts/packages.ts build [name…]` makes each package's `dist/`: its entries bundled as ES modules (its dependencies left as imports), its types, and the LICENSE. `npx tsx scripts/packages.ts try` builds them all, packs each as `npm pack` does, installs the packs in an empty project outside the repository, reads and writes files through them under Node, and typechecks a strict TypeScript project against them.

They are not on npm yet. Publishing needs each name set up for npm trusted publishing (as `@rodeo.build/cli` is, through `.github/workflows/publish-cli.yml`), and a decision on their licence: they are AGPL-3.0-only, as Rodeo is, which many projects can't take as a dependency.

## Rust

A package's contract doesn't say what is behind it. A format whose reader is better written in Rust (for speed, or for memory on big files) can keep its `FormatSpec` and `FormatLib` in TypeScript and call a Rust crate compiled to WebAssembly from `read` and `write`, as Rodeo already does for Revit (rvt-rs) and the CAD parts (cadmpeg). The desktop app can call the same crate natively.
