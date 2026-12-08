# @rodeo.build/rvt

Reads Autodesk Revit files: `.rvt` projects, `.rfa` families and `.rte`/`.rft` templates. What a file says about itself (its release and build, its project name, parameters, types, linked files and preview) comes from its small streams. A project's building model (levels, walls, slabs, doors and windows, rooms, each element's body and its property sets) comes through rvt-rs (Apache-2.0), a Rust reader compiled to WebAssembly.

One of [Rodeo](https://rodeo.build)'s format packages. The package does not load rvt-rs: the program does, from the module's JavaScript build and its `.wasm` file, and passes the loaded module in as `options.rvt`, so a browser, a worker, Node or Deno each loads it the way it can. The package's code has no DOM and no Node APIs.

## Use

```js
import { rvt } from "@rodeo.build/rvt";
import { readRevit } from "@rodeo.build/rvt/rvt";

if (rvt.detect(bytes)) {
  const file = readRevit(bytes, name); // what the file says about itself
  const model = await rvt.read(bytes, { name, rvt: loadedRvtRs }); // BuildingModel: levels, walls, slabs, openings, rooms
}
```

`import { rvtSpec } from "@rodeo.build/rvt/info"` gives what the format is (its extensions, versions and `detect`) without the reader.

Revit files are not written: the spec has no `writes`.

## Versions

<!-- versions:start -->
Made from the package's spec (src/info.ts) by `npx tsx scripts/packages.ts write`.

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| Revit 2010 |  | partly | — | thirteen public 2010 projects from an Autodesk content set open: walls, and the other elements as see-through boxes; one holding only details opens empty |
| Revit 2011 |  | partly | — | one public 2011 project opens: 315 elements, all see-through boxes; 2011 families show their release only |
| Revit 2012 |  | partly | — | two public 2012 projects open, their elements as see-through boxes; 2012 families show their categories and types |
| Revit 2013 |  | — | — | no 2013 project is public; 2013 families show their category and types |
| Revit 2014 |  | partly | — | Autodesk's public 2014 sample projects open: 811 and 249 objects, 351 of the first drawn as see-through boxes |
| Revit 2015 |  | yes | — |  |
| Revit 2016 |  | yes | — |  |
| Revit 2017 |  | yes | — |  |
| Revit 2018 |  | yes | — |  |
| Revit 2019 |  | yes | — |  |
| Revit 2020 |  | yes | — |  |
| Revit 2021 |  | yes | — |  |
| Revit 2022 |  | yes | — |  |
| Revit 2023 |  | yes | — |  |
| Revit 2024 |  | yes | — |  |
| Revit 2025 |  | yes | — |  |
| Revit 2026 |  | yes | — |  |
| Revit 2027 |  | yes | — |  |
<!-- versions:end -->

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). The code is in [web/packages/rvt](https://github.com/rodeobuild/rodeo/tree/main/web/packages/rvt).
