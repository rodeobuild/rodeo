# Format packages

Rodeo's file formats, one package each, so any program can read and write them, not only Rodeo. Each package is plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun. Every package keeps the same contract, and its readers return the same model, so a program takes any format the same way.

The shared packages:

| Package | What it does |
|---|---|
| [@rodeo.build/format](format) | The contract every package keeps (`FormatSpec`, `FormatLib`), the 3D model readers give (`MeshModel`) and writers take (`Model3D`), the Object Info sets readers fill (`Property`, `PropertySets`), and small helpers (`triangulate`, `treeTop`, `treeFaces`, `treeLines`, `unfoldTree`, `placementOf`, `det3`, `baseKey`, `decodeText`) |
| [@rodeo.build/vwx](vwx) | Vectorworks (.vwx, .sta, MiniCAD .mcd), read and write, and the drawing model Rodeo keeps every drawing in, which the other drawing formats read into and write from |
| [@rodeo.build/codecs](codecs) | The byte formats files are built from: numbers, CRC-32, zlib, gzip, zip, XML, TGA, PNG, JPEG, TIFF and BMP, Windows bitmaps (DIB), OLE compound files, STEP strings, and the parts writer big files are streamed through |
| [@rodeo.build/brep](brep) | The neutral B-rep model (bodies, faces, loops, curves and surfaces) the solid formats read into, its STEP and BREP writing, and OpenCascade's mesher (occt-import-js), which the program loads and passes in |

The formats, by kind:

| Kind | Packages |
|---|---|
| Drawings | [dxf](dxf) (DXF, read and write), [dwg](dwg) (DWG R9 to 2018, read), [dgn](dgn) (MicroStation V7 and V8, read), [dwf](dwf) (DWF and DWFx, read), [hpgl](hpgl) (HP-GL and HP-GL/2, read), [pdf](pdf) (PDF, read and write), [svg](svg) (SVG, read and write), [emf](emf) (EMF read and write, WMF read), [eps](eps) (EPS, write; its header read), [worksheet](worksheet) (CSV, TSV, DIF, SYLK and XLSX, read and write) |
| Buildings | [ifc](ifc) (IFC, read and write), [rvt](rvt) (Revit, read), [archicad](archicad) (Archicad, read, with a GDL interpreter), [allplan](allplan) (Allplan .ndw, read), [tekla](tekla) (Tekla Structures, read), [sh3d](sh3d) (Sweet Home 3D, read), [plan](plan) (Chief Architect, told by version only), [gbxml](gbxml) (gbXML, read), [bcf](bcf) (BIM Collaboration Format, read) |
| 3D models | Read and write: [3ds](3ds), [3mf](3mf), [collada](collada) (Collada and KMZ), [fbx](fbx), [gltf](gltf), [obj](obj), [ply](ply), [rhino](rhino), [skp](skp) (SketchUp), [stl](stl), [usd](usd). Read: [ac3d](ac3d), [alembic](alembic), [amf](amf), [blend](blend) (Blender), [c4d](c4d) (Cinema 4D), [directx](directx), [gdtf](gdtf), [houdini](houdini), [jt](jt), [lwo](lwo) (LightWave), [max](max) (3ds Max), [maya](maya), [mvr](mvr) (My Virtual Rig lighting scenes), [ms3d](ms3d) (MilkShape), [navisworks](navisworks), [off](off), [rvm](rvm) (AVEVA), [scad](scad) (OpenSCAD scripts), [u3d](u3d) (U3D and PRC), [vox](vox) (MagicaVoxel), [vrml](vrml) (VRML and X3D) |
| Solids and CAD parts | [step](step) (STEP and IGES read and write, BREP read), [acis](acis) (SAT and SAB, read), [fcstd](fcstd) (FreeCAD, read), [mcad](mcad) (SolidWorks, Inventor, Fusion 360, NX, Creo, CATIA, Solid Edge, Alibre, IronCAD, eDrawings, Creo View, read) |
| Maps, surveys and scans | [geojson](geojson) (GeoJSON, read), [kml](kml) (KML and KMZ, read and write), [shapefile](shapefile) (Shapefile, read and write), [landxml](landxml) (LandXML, read), [citygml](citygml) (CityGML, read), [cityjson](cityjson) (CityJSON, read), [3dtiles](3dtiles) (3D Tiles, read), [i3s](i3s) (I3S scene layers, read), [las](las) (LAS, LAZ and COPC, read), [e57](e57) (E57, read) |
| Scripts and plug-ins | [grasshopper](grasshopper) (Grasshopper .gh and .ghx definitions, read), [vwplugin](vwplugin) (Vectorworks plug-ins, read) |

Each package's README says what it reads and writes, version by version. What stays in the editor is what only a program can do with a file: placing what a reader gives into the open drawing (`web/src/app/*Import.ts`, `web/src/import/mesh.ts`, `underlayFrame.ts`, `shapeAttrs.ts`), drawing on a canvas (`web/src/import/pdfPage.ts`, `web/src/export/png.ts`, `web/src/app/archicadPictures.ts`), and loading WebAssembly from the editor's own files (`web/src/app/occtLib.ts`, `ifcLoader.ts`, `cadmpegLoaders.ts`, `lazLoader.ts`, `rhino3dm.ts`, `rvtBrowser.ts`, `pdfCMapFiles.ts`), which it passes to the packages.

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

`web/packages/vwx/src/bytes.ts` only re-exports `@rodeo.build/codecs`'s numbers, for the drawing model's own modules; new code imports the package.

## The rules

`npx tsx scripts/packages.ts check` (from `web/`) keeps them:

- A package is a folder with `package.json`, `README.md` and `src/index.ts`, named `@rodeo.build/<folder>`.
- Its code imports only its own files, the packages and npm modules its `package.json` depends on, and nothing from the editor, Node or the DOM. `packages/tsconfig.json` typechecks every package with ECMAScript and the few web APIs every runtime has only (`env.d.ts`): `TextDecoder`, `TextEncoder`, `atob`, `btoa`, `Blob`, `AbortSignal`, `crypto.getRandomValues`, `WebAssembly.RuntimeError`, `performance.now`, and the streams that inflate and deflate (`ReadableStream`, `WritableStream`, `DecompressionStream`, `CompressionStream`).
- Packages depend on each other one way (no cycles).
- A package is imported as `@rodeo.build/<name>` or `@rodeo.build/<name>/info`, or by one of its modules when it opens them (`"./*"`).
- A format package exports its spec from `src/info.ts` and its `FormatLib` from `src/index.ts`, is listed in `web/src/convert/packages.ts`, has `write` exactly when its spec names a version it writes, and its README's versions table is the one `npx tsx scripts/packages.ts write` makes from the spec. Formats that share their code may share a package (`vrml` has VRML and X3D, `emf` EMF and WMF, `step` STEP, IGES and BREP, `mcad` eleven CAD formats): each has its own spec and `FormatLib`, and the README a table for each.
- A reader that needs what only a program has (a WebAssembly file loaded by its URL, a canvas to decode pictures) takes it as a parameter or an option; the program keeps the loading (in Rodeo, `web/src/app/occtLib.ts` and its neighbours).
- Its checks (`src/*.check.ts`, run with `npx tsx packages/<name>/src/<name>.check.ts`) import only its own files, its dependencies, its `devDependencies` (a check may read a file of another format to test with) and `node:`.
- Its `package.json` says `"sideEffects": false`, so bundlers leave out what a program doesn't use. A module imported only to run its top-level code (`import "./commands.ts"`, as archicad's GDL commands register themselves) is then left out too, by Vite in the editor as by esbuild here, so a package with one lists those files and `./dist/*.js` instead (`check` and `build` fail otherwise).

## Moving a format here

1. Move its files with `npx tsx scripts/packages.ts move <name> src/import/foo.ts=read.ts src/export/foo.ts=write.ts …` (`=<as>` renames; a folder keeps its files' paths). It runs `git mv`, so history follows, and rewrites every import of them, in the editor and in the moved files, to the package; it prints what the moved files still import from the editor. Several sessions can move formats in one folder at once: it takes a lock (`web/.packages.lock`). A check of the editor's own code (as `nearOrigin`, which the importer runs after the CityGML reader) stays in `web/src` as its own check.
2. Point what is left at the packages: `@rodeo.build/format` (the model types, `triangulate`, the tree helpers, `baseKey`, `decodeText`), `@rodeo.build/codecs`, `@rodeo.build/brep`, and the drawing model's modules (`@rodeo.build/vwx/<module>`; `meshFile` holds the `MeshFile` the 3D readers give the editor, `bounds` the extents of shapes). Something it needs from the editor means the shared part belongs in one of those first; what only the editor can do (load a WebAssembly file by its URL, draw on a canvas) it passes in, as `web/src/app/occtLib.ts` passes OpenCascade's loader.
3. Write `src/info.ts` (its spec, with the version rows moved out of `web/src/convert/versions.ts`), `src/index.ts` (its `FormatLib`), `package.json` and `README.md` (copy a neighbour's), and a `NOTICES.md` when its code follows another project's code (see Licence).
4. Point the editor at it: the `import()` in `web/src/app/meshImport.ts` and `web/src/convert/read.ts`, its row in `formats.ts` (`fromSpec`), its versions in `versions.ts`, and its spec in `web/src/convert/packages.ts`.
5. Run `npx tsx scripts/packages.ts write`, `npx tsc --noEmit`, the package's checks, `npx tsx scripts/versions.ts check` and `npx tsx scripts/packages.ts try`. Update the format's ledger page (docs/formats/) with its new paths.

## Building and publishing

`npx tsx scripts/packages.ts build [name…]` makes each package's `dist/`: its entries bundled as ES modules (its dependencies left as imports), its types, and its licence's texts. `npx tsx scripts/packages.ts try` builds them all, packs each as `npm pack` does, installs the packs in an empty project outside the repository, reads and writes files through them under Node, and typechecks a strict TypeScript project against them.

They are on npm as `@rodeo.build/<name>`. To release, raise `version` in the changed packages' `package.json` (and in the dependencies that name them: `check` says where), commit that to main, and push a `packages-v*` tag on the commit (`git tag packages-v2026.12.08 && git push origin packages-v2026.12.08`). `.github/workflows/publish-packages.yml` then runs `trusted` (does npm take the workflow's sign-in for every package there is to send? if not, nothing is sent), `check` and `try` and `npx tsx scripts/packages.ts publish`, which publishes every package whose version npm doesn't have yet, dependencies first, through npm trusted publishing: npm trusts that workflow file for each package, so no token is kept anywhere, and adds provenance. `publish --dry-run` packs them all without sending. A new package is published once by hand (`npx tsx scripts/packages.ts publish <name>` with an npm login), then trusted with the command `npx tsx scripts/packages.ts trust` prints for it.

## Licence

The packages are licensed under MIT OR Apache-2.0: anyone may use them, in any program, under either licence. Rodeo itself (the editor, the server, the desktop app) stays AGPL-3.0. A package whose code follows copyleft code keeps that code's licence: `dwg`, `dwf`, `tekla` and `blend` are AGPL-3.0-only, and `allplan` is LGPL-3.0-or-later. `check` keeps it so:

- A package's `license` is `MIT OR Apache-2.0`, `AGPL-3.0-only` or `LGPL-3.0-or-later`, and its README's Licence section names it. One that isn't MIT OR Apache-2.0 has a `NOTICES.md` that says why.
- A package that is MIT OR Apache-2.0 depends on no package that isn't (its checks may, through `devDependencies`, as they aren't shipped).
- Code that follows another project's code credits it, with that project's licence text, in the package's `NOTICES.md`, which the pack ships.

The licence texts are in [licences/](licences); `build` copies the ones a package's licence names into it (`LICENSE-MIT` and `LICENSE-APACHE`, or `LICENSE`, with `LICENSE-GPL` for the LGPL). The MIT text's copyright line is "The Rodeo authors". Contributions to a package are under its licence (CONTRIBUTING.md).

## Rust

A package's contract doesn't say what is behind it. A format whose reader is better written in Rust (for speed, or for memory on big files) can keep its `FormatSpec` and `FormatLib` in TypeScript and call a Rust crate compiled to WebAssembly from `read` and `write`, as Rodeo already does for Revit (rvt-rs) and the CAD parts (cadmpeg). The desktop app can call the same crate natively.

The packages themselves are being ported to Rust one at a time ([RUST.md](RUST.md)): a ported package keeps its TypeScript and adds a crate in its `rust/` folder, built to `<name>.wasm`, which gives the same values to the bit once the package is handed it (`await wasm.use(bytes)`). [Cargo.toml](Cargo.toml) is the workspace; `npx tsx scripts/rust.ts build <name>` builds one, and `packages.ts check` fails when a module no longer matches its Rust.
