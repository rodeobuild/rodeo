# @rodeo.build/ifc

Reads and writes IFC, buildingSMART's Industry Foundation Classes, the open BIM schema: a building model's elements (walls, slabs, doors, windows, stairs, spaces and the rest) as mesh parts with their property sets, storeys and placements; and a drawing written back as IFC 2x3, IFC4 or IFC4X3, with its layers as storeys, its objects as elements and its records as property sets. Reading goes through web-ifc (MPL-2.0, a WebAssembly parser by ThatOpen); the IFC-XML and IFC-JSON encodings are turned into STEP text first.

One of [Rodeo](https://rodeo.build)'s format packages. Plain ECMAScript with no DOM and no Node APIs in its code, so it runs in a browser, a worker, Node, Deno or Bun. web-ifc's WebAssembly is loaded by the program: `ifcReader(locate)` takes the URL of web-ifc.wasm where a browser needs one, and Node's build finds it beside it.

## Use

```js
import { ifc } from "@rodeo.build/ifc";
import { ifcReader } from "@rodeo.build/ifc/read";

if (ifc.detect(bytes)) {
  const model = await ifc.read(bytes, { reader: () => ifcReader(() => wasmUrl) });
  for (const part of model.parts) console.log(part.name, part.starts.length - 1, part.color);
}
const text = ifc.write(drawing, { version: "4", name: "House.vwx" }); // IFC STEP text as bytes
```

`import { ifcSpec } from "@rodeo.build/ifc/info"` gives what the format is (its extensions, versions and `detect`) without loading web-ifc.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| IFC 1.5.1 | `IFC151` | — | — |  |
| IFC 2.0 | `IFC20` | — | — |  |
| IFC 2x | `IFC2X_FINAL` | partly | — | four public files (ArchiCAD 7, ADT 2005 and 2006, Allplan) open; web-ifc warns on two, and no second reader opens 2x to compare |
| IFC 2x2 | `IFC2X2_FINAL` | partly | — | five public files open (Revit 9, the EDM Revit 17 exporter, ArchiCAD 8.10 and 10, Allplan), read through IFC 2x3 with the header renamed; 2x2-only entities are not read and IFC-JSON and IFC-XML 2x2 are still refused |
| IFC 2x3 TC1 | `IFC2X3` | yes | yes | meshes go as face-based surface models, which this schema has |
| IFC 4 RC4 (a draft of IFC 4) | `IFC4RC4` | partly | — | one public file (IFC Engine DLL 1.03 beta) read as IFC 4 with a note: web-ifc has no draft schema |
| IFC 4 ADD2 TC1 | `IFC4` | yes | yes | textures read (in the file, or beside it in an IFC-ZIP) and written as pictures in the file |
| IFC 4.1 | `IFC4X1` | partly | — | withdrawn; 6 public files read through web-ifc; alignments aren't meshed |
| IFC 4.2 | `IFC4X2` | partly | — | withdrawn; 5 of 6 public files read through web-ifc; one web-ifc refuses |
| IFC 4.3 ADD2 | `IFC4X3_ADD2` | yes | yes | bridges and roads read; alignments and TIN terrain aren't meshed; textures read and written as in IFC 4 |
<!-- versions:end -->

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). Some of it follows other projects' code, credited with their licences in NOTICES.md. Its dependency web-ifc is MPL-2.0. The code is in [web/packages/ifc](https://github.com/rodeobuild/rodeo/tree/main/web/packages/ifc).
