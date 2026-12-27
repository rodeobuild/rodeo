# @rodeo.build/mcad

Reads the parts of SolidWorks, Inventor, Fusion 360, NX and Creo, CATIA, Solid Edge, Alibre, IronCAD, eDrawings and Creo View, and Parasolid, Shapr3D and Plasticity files. Each file is turned into a STEP file by [cadmpeg](https://github.com/), a Rust reader compiled to WebAssembly (in several modules), and the STEP file is read by [@rodeo.build/step](../step), so a part comes in as a STEP import's does: its shapes as parts, coloured where the STEP keeps colour.

One of [Rodeo](https://rodeo.build)'s format packages. The readers give `MeshFile` (from [@rodeo.build/vwx](../vwx)). Plain ECMAScript with no DOM and no Node APIs, so it runs in a browser, a worker, Node, Deno or Bun.

The package loads no WebAssembly itself. The program loads each format's module and its WebAssembly file, and the OpenCascade mesher, and passes them in:

## Use

```js
import { sldprt } from "@rodeo.build/mcad";
import { loadOcct } from "@rodeo.build/brep";

const convert = (format, bytes, name) => /* runs format's cadmpeg module: { step, format, level, warnings } */ convertWith(format, bytes, name);
const load = () => loadOcct(wasmUrl); // OpenCascade, for the STEP shapes
const file = await sldprt.read(bytes, { name: "Bracket.sldprt", convert, load });
```

A `.prt` is NX or Creo: NX is tried first and Creo when NX can't read it. A Solid Edge part whose cadmpeg module can't read it may be meshed from its Parasolid transmit streams by a mesher the program passes in as `xt`.

`import { sldprtSpec } from "@rodeo.build/mcad/info"` gives what each format is (its extensions, versions and `detect`) without loading the readers. The readers are also exported under their own names (`readNative`, `sniffOf`), and every module is importable by name (`@rodeo.build/mcad/read`, `@rodeo.build/mcad/sniff`).

## Versions

<!-- versions:start -->
Made from the package's specs (src/info.ts) by `npx tsx scripts/packages.ts write`.

**Alibre Design part** (`alibre`)

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| Alibre Design 28 |  | partly | — | the 18 public 28.1.1 parts and sheet-metal parts read through cadmpeg, at its level 4; assemblies (.AD_ASM) are refused; other releases not tried |

**CATIA part** (`catpart`)

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| CATIA V4 (.model) |  | — | — |  |
| CATIA V5 | `V5_CFV2` | partly | — | a .CATPart is read through cadmpeg at its level 3: 14 public NIST parts, 11 saved by V5-6R2019 (release 29) and 3 by V5-6R2021 (release 31); one R2019 part comes in with 4 triangles and 693 warnings; .CATProduct assemblies are not read |
| CATIA V6 and 3DEXPERIENCE |  | — | — |  |

**eDrawings part** (`edrawings`)

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| eDrawings |  | untested | — | parts (.eprt) are read through cadmpeg, but no public file has been tried; assemblies and drawings are not read |

**Fusion 360 part** (`f3d`)

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| Fusion 360 |  | partly | — |  |

**Inventor part** (`ipt`)

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| Inventor |  | partly | — | which years is not measured |

**IronCAD part** (`ironcad`)

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| IronCAD 2025 |  | partly | — | the 11 public 2025 PU1 SP2 files read through cadmpeg (parts and assemblies, Parasolid and ACIS bodies), at its level 3; other releases not tried |

**Solid Edge part** (`par`)

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| Solid Edge ST5 | `DocVersion2 release 105, Parasolid 25 partition (PARASOLID/STREAM0.P_B)` | partly | — | one public part (Heart Ring, CC0) read through cadmpeg at its level 2, to its 25.5 mm size; other ST releases not tried; assemblies (.asm) are refused |
| Solid Edge 2025 | `DocVersion2 release 225, Parasolid 37 partition (PARASOLID/STREAM0.P_B)` | partly | — | nine public files (MIT): the six parts and two sheet metal parts read through cadmpeg at its level 2; the assembly is refused |
| Solid Edge 2026 | `DocVersion2 release 226, Parasolid 38 transmit file (PARASOLID/STREAM0.X_B)` | partly | — | 29 public parts, one author's exercises: cadmpeg reads no solid from their transmit stream, so Rodeo's own Parasolid mesher meshes it (shape only, no colours or names); assemblies (.asm) are refused |

**Plasticity file** (`plasticity`)

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| Plasticity |  | untested | — | its bodies are read through cadmpeg, but no public file has been tried |

**NX or Creo part** (`prt`)

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| NX, Creo |  | partly | — | which releases is not measured |

**Creo View file** (`pvz`)

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| Creo View |  | untested | — | read through cadmpeg, but no public file has been tried |

**Shapr3D file** (`shapr`)

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| Shapr3D |  | untested | — | its bodies are read through cadmpeg, at its level 4, but no public file has been tried |

**SolidWorks part** (`sldprt`)

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| SolidWorks 2015 and newer |  | partly | — | the Parasolid body inside is read; which years is not measured |

**Parasolid file** (`x_t`)

| Version | The file says | Reads | Writes | Notes |
|---|---|---|---|---|
| Parasolid text and binary |  | partly | — | read through cadmpeg: binary bodies such as SolidWorks, NX and Onshape write; some text files come in empty and are refused |
<!-- versions:end -->

This package reads; none of these formats is written.

What is known of each format part by part, and what is still unknown: [docs/formats](https://github.com/rodeobuild/rodeo/tree/main/docs/formats) (sldprt, ipt, f3d, prt, catpart, par, alibre, ironcad, edrawings, pvz).

## Licence

MIT OR Apache-2.0: use it under either licence (LICENSE-MIT, LICENSE-APACHE). The code is in [web/packages/mcad](https://github.com/rodeobuild/rodeo/tree/main/web/packages/mcad).
