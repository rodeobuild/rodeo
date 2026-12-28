# Format ledger

How much of every CAD, BIM and 3D file format Rodeo understands, part by part and version by version. The goal is every byte of every file, of every program and every version, decoded and understood. Each format has a page here listing every part of its files (header, sections, records, entities, objects, fields) with how far it is decoded, what Rodeo does with it, and what is still unknown, so the next person can pick up where the last one stopped.

This sits under two other ledgers:

- [docs/VERSIONS.md](../VERSIONS.md): which **versions** of each format Rodeo opens and saves (one tick per version).
- [FORMAT.md](../../FORMAT.md) and [docs/RODEO-FORMAT.md](../RODEO-FORMAT.md): the byte-level notes for `.vwx` and `.rodeo`. Other formats' byte notes live in their pages here, or in the spec they point to.

## Status marks

| Mark | Meaning |
|:-:|---|
| ✅ | **Done.** Every byte of this part is understood (its meaning is known, or it is shown to be constant or padding across files), and Rodeo handles it as far as it matters: reads it, writes it, or keeps it when it carries nothing to draw. Only these lines are ticked `[x]`. |
| 🟡 | **Partly decoded.** Rodeo reads or uses it, but some fields or bytes are unknown or guessed, some variants or versions aren't handled, or it was checked on very few files. The line says what is missing. |
| 🟠 | **Located only.** Rodeo can find it (its bounds, its length, its type), skip it or carry it through byte for byte, but doesn't know what is inside. |
| ⬜ | **Not started.** Known to exist, from files, a spec or another project, and nothing is decoded or read yet. |

Each ledger line reads:

```
- [ ] 🟡 **LWPOLYLINE** — R14–2018 — Rodeo: reads, writes — vertices, bulges and widths read; constant width ignored
```

`Rodeo:` says what Rodeo does with the part: `reads` (into the drawing), `writes` (on export or save), `keeps` (carried through unchanged), or `—` (nothing).

The mark is about understanding, `Rodeo:` about use. A part decoded by a library Rodeo ships (openskp, rhino3dm, rvt-rs, cadmpeg, OpenCascade) counts as decoded, and the line says which library; a 🟡 line with `Rodeo: —` is decoded but unused, usually the easiest work left.

## Keeping it up to date

Anyone working on a file format (a reader, a writer, a new format or version, decoding records or fields, reverse-engineering bytes, an import or export fix) updates that format's page in the same commit:

1. **Change the lines you moved.** Tick a part when it is done, move it from ⬜ to 🟡 when Rodeo starts reading it, note the fields you decoded and the ones still unknown.
2. **Log what you found, even if you didn't work on it.** A record type you saw but skipped, a field that differs between versions, a flag nobody has explained, a version marker: add it as a ⬜ or 🟠 line (or under Open questions) with what you saw and where, so a later session can pick it up.
3. **Keep the Versions table and Next list current.** A new version gets a row; finished work leaves Next; new leads join it, best first.
4. **A format with no page yet** gets one copied from [_template.md](_template.md), and leaves [backlog.md](backlog.md).
5. **Run the script**, which checks every page and rewrites the index below:
   `node web/scripts/format-ledger.ts write` (and `check` to only check).

A format with its own package ([web/packages/](../../web/packages/README.md), published as `@rodeo.build/<name>`) keeps its version rows and how its files are told apart in the package's `src/info.ts`; docs/VERSIONS.md takes them from there. Its page here stays the place for what is known of it part by part. After changing a package, run `npx tsx scripts/packages.ts write` in `web/` as well.

This repository is public. Never name, quote or describe a private sample file, its layers, its text or its client; call it "a private sample".

## Index

<!-- index:start -->
Written by `node web/scripts/format-ledger.ts write` from the pages; don't edit it by hand.

89 pages, 4796 parts: 745 ✅, 2931 🟡, 433 🟠, 687 ⬜. **Done** is the share of a format's parts that are ✅; **Read** counts 🟡 too.

### Programs' own files

| Format | Parts | ✅ | 🟡 | 🟠 | ⬜ | Done | Read | Swept | Next |
|---|--:|--:|--:|--:|--:|--:|--:|---|---|
| [Vectorworks objects (.vwx)](vwx-objects.md) | 282 | 3 | 242 | 23 | 14 | 1% | 87% | 2026-12-07 | Turned ellipses: an oval in a turned frame, or placed turned, is drawn as a 96-point polygon, since the arc s… |
| [Archicad (.pln, .pla, .tpl)](pln.md) | 256 | 4 | 185 | 35 | 32 | 2% | 74% | 2026-12-16 | Done 2026-12-21 (team virtsy): per-view element drawings are wired into the import (read.ts and the Rust buil… |
| [Vectorworks (.vwx, .sta, .mcd)](vwx.md) | 248 | 39 | 143 | 44 | 22 | 16% | 73% | 2026-12-22 | **Open a Rodeo-written 2026 or 2027 file in Vectorworks (or the free Vectorworks Viewer).** A Vectorworks 202… |
| [AutoCAD DWG (.dwg)](dwg.md) | 203 | 11 | 155 | 18 | 19 | 5% | 82% | 2026-12-08 | Find a public file with a perspective VIEW or VPORT (none in the samples yet). Searched 2026-12-07: every VIE… |
| [Revit (.rvt, .rfa, .rte, .rft)](rvt.md) | 115 | 0 | 94 | 8 | 13 | 0% | 82% | 2026-12-27 | Find a 2013 project (`.rvt`). The 2011 and 2012 projects of the content set open (Versions 2011, 2012), and i… |
| [Rhino (.3dm)](3dm.md) | 106 | 13 | 76 | 8 | 9 | 12% | 84% | 2026-12-08 | Read a printed hatch pattern at paper size (cut now only when it is model distances). Printed dashes are draw… |
| [Blender (.blend)](blend.md) | 86 | 7 | 57 | 4 | 18 | 8% | 74% | 2026-12-07 | Compare the public 5.x files with Blender 5. Blender 4.4 cannot open them and no Blender 5 is installed. Need… |
| [SketchUp (.skp)](skp.md) | 70 | 0 | 64 | 0 | 6 | 0% | 91% | 2026-12-08 | Confirm the north sign and find a real 2021+ file with a place: save a SketchUp model (2021 or later) with Ad… |
| [MicroStation (.dgn)](dgn.md) | 57 | 0 | 42 | 8 | 7 | 0% | 74% | 2026-12-08 | Settle the justification anchor and the tilt's local axes on a MicroStation-written V7 file with a justified… |
| [Allplan (.ndw)](ndw.md) | 52 | 0 | 34 | 12 | 6 | 0% | 65% | 2026-12-07 | Arcs: no arc's end point meets a line or text in its file (0 of 44), so the sweep and its direction are still… |
| [Sweet Home 3D (.sh3d, .sh3f, .sh3p, .sh3t)](sh3d.md) | 49 | 2 | 29 | 13 | 5 | 4% | 63% | 2026-12-08 | Check the front outline on a picture: the sign of the front, a mirrored door, and a door whose front is not a… |
| [Tekla Structures (.db1)](db1.md) | 39 | 4 | 15 | 2 | 18 | 10% | 49% | 2026-12-07 | Check the Renato model's members against its IFC export (Tekla writes one) for offsets, positions and the con… |
| [Rodeo file (.rodeo)](rodeo.md) | 34 | 26 | 6 | 0 | 2 | 76% | 94% | 2026-12-07 | Add a 4 GB file to the check, written and read by range, so the ZIP64 lines are tested at the size they exist… |
| [3ds Max (.max)](max.md) | 33 | 2 | 15 | 3 | 13 | 6% | 52% | 2026-12-07 | Find a public `.max` with an Editable Mesh, from 2008 to 2021, with a licence that allows a test file (CC0, C… |
| [Cinema 4D (.c4d)](c4d.md) | 33 | 0 | 18 | 10 | 5 | 0% | 55% | 2026-12-07 | Resolve the `0x04` / `DD 02` array in the macaw (byte 14573975) and the unknown-tag stops: `local_thickness_s… |
| [CATIA (.CATPart, .CATProduct, .model)](catpart.md) | 32 | 0 | 7 | 3 | 22 | 0% | 22% | 2026-12-07 | Classify each of the fourteen public files by variant family (cadmpeg `catia.md` §8 to §11, and the FBB and E… |
| [Maya (.ma, .mb)](mb.md) | 28 | 0 | 21 | 0 | 7 | 0% | 75% | 2026-12-07 | Verify rotation about a pivot, a non-default `.ro`, `.ra` and a joint chain's `.jo` against world positions M… |
| [SolidWorks part (.sldprt)](sldprt.md) | 28 | 0 | 9 | 0 | 19 | 0% | 32% | 2026-12-07 | Test the implode streams (1997 to 2010) through the reader with a public sample, and record the result on the… |
| [Chief Architect (.plan)](plan.md) | 24 | 1 | 2 | 12 | 9 | 4% | 13% | 2026-12-08 | Find a `.plan` saved by X8 to X12 or by X4 to X6 (a public file, with its own version name) to test the save-… |
| [Navisworks (.nwd, .nwc, .nwf)](nwd.md) | 24 | 1 | 11 | 0 | 12 | 4% | 50% | 2026-12-07 | Find a real NWD with a review body (viewpoints, markups or clash results) and read its framing; this tests th… |
| [FreeCAD (.FCStd)](fcstd.md) | 22 | 9 | 4 | 0 | 9 | 41% | 59% | 2026-12-08 | Read a schema-2 and a schema-3 document and record each in its version row. |
| [Inventor part (.ipt)](ipt.md) | 22 | 0 | 8 | 0 | 14 | 0% | 36% | 2026-12-06 | Record the Inventor years and their RSe schemas and majors from the public corpus, and fill the years note. M… |
| [NX and Creo parts (.prt)](prt.md) | 22 | 0 | 10 | 0 | 12 | 0% | 45% | 2026-12-27 | Record, for each public NX and Creo part in the corpus, its release (from the NX product header or the Creo b… |
| [Solid Edge (.par, .asm, .psm)](par.md) | 22 | 0 | 9 | 4 | 9 | 0% | 41% | 2026-12-07 | Check the 2025 L2 reads and the 2026 L0 reads against a second source (a Solid Edge export of the same part a… |
| [Fusion (.f3d)](f3d.md) | 18 | 0 | 7 | 0 | 11 | 0% | 39% | 2026-12-27 | Read the timeline's recipes for extrude and revolve (fission's replay is a reference) into parametric feature… |
| [Shapr3D (.shapr)](shapr.md) | 10 | 0 | 4 | 1 | 5 | 0% | 40% | 2026-12-27 | Open a real file from each of the three layouts (bodies line, materials line). |
| [Plasticity (.plasticity)](plasticity.md) | 9 | 0 | 6 | 0 | 3 | 0% | 67% | 2026-12-27 | Open a real file from each scene version and compare its size and colours with the program (units line, bodie… |
| [Alibre Design (.AD_PRT, .AD_ASM, .AD_SMP)](alibre.md) | 7 | 0 | 3 | 0 | 4 | 0% | 43% | 2026-12-07 | Add an Alibre assembly refusal message that says the assembly's parts are not read (moves the assembly line). |
| [IronCAD (.ics)](ironcad.md) | 7 | 0 | 5 | 0 | 2 | 0% | 71% | 2026-12-07 | Find an older IronCAD release and record its stream names (moves the releases row). |
| [eDrawings (.eprt, .easm, .edrw)](edrawings.md) | 3 | 0 | 0 | 1 | 2 | 0% | 0% | 2026-12-08 | Find a public `.eprt` (a vendor sample, or one exported from a public model) and run it through the reader, m… |
| [Creo View (.pvz)](pvz.md) | 2 | 0 | 0 | 1 | 1 | 0% | 0% | 2026-12-08 | Find a public `.pvz` and run it through the reader, moving the part lines above. |

### Exchange formats

| Format | Parts | ✅ | 🟡 | 🟠 | ⬜ | Done | Read | Swept | Next |
|---|--:|--:|--:|--:|--:|--:|--:|---|---|
| [AutoCAD DXF (.dxf)](dxf.md) | 125 | 4 | 106 | 1 | 14 | 3% | 88% | 2026-12-27 | IMAGE's brightness (281) and contrast (282) (Open questions): a written formula would let them be applied in… |
| [IFC (.ifc, .ifcxml, .ifczip)](ifc.md) | 93 | 1 | 88 | 0 | 4 | 1% | 96% | 2026-12-08 | IFC 2x2 in IFC-JSON and IFC-XML: `ifcText.ts`'s schema table refuses IFC2X2 by name (`ifcText.check.ts`). Rea… |
| [STEP (.stp, .step)](step.md) | 87 | 1 | 75 | 2 | 9 | 1% | 87% | 2026-12-07 | Curved surfaces on export: blocked here. `Model3D` (packages/vwx/src/scene3d.ts) holds only triangles per pie… |
| [BCF (BIM Collaboration Format, .bcf, .bcfzip)](bcf.md) | 61 | 37 | 16 | 5 | 3 | 61% | 87% | 2026-12-07 | Select, show, hide and colour a viewpoint's components when its saved view opens, finding them by the GlobalI… |
| [ACIS (.sat, .sab)](sat.md) | 58 | 0 | 39 | 5 | 14 | 0% | 67% | 2026-12-07 | Read the procedural spline surfaces with no approximation (`rbblnsur`, `sweepsur`, `sumsur`, `skinsur`, `ref`… |
| [Worksheet files (.xlsx, .csv, .txt, .dif, .slk)](xlsx.md) | 55 | 12 | 32 | 0 | 11 | 22% | 80% | 2026-12-07 | A public SYLK file with bold cells (Excel or LibreOffice) to confirm the `S` `D` reading and the alignment le… |
| [IGES (.igs, .iges)](iges.md) | 53 | 0 | 33 | 10 | 10 | 0% | 62% | 2026-12-07 | Check a file with both surfaces and free curves (a curve that is neither a boundary nor physically dependent)… |
| [GDTF (.gdtf)](gdtf.md) | 44 | 6 | 17 | 6 | 15 | 14% | 52% | 2026-12-06 | Read Connectors and Properties/PowerConsumption per connector (voltage, frequency and the connector name), so… |
| [gbXML (.gbxml, .xml)](gbxml.md) | 42 | 7 | 21 | 11 | 3 | 17% | 67% | 2026-12-06 | Read the 6.01 and 7.03 XSDs and check every element, attribute and value name in this ledger (the `surfaceTyp… |
| [My Virtual Rig (.mvr)](mvr.md) | 39 | 19 | 12 | 0 | 8 | 49% | 79% | 2026-12-06 | Open an export in a lighting program (Vectorworks Spotlight, Capture, grandMA3 or the GDTF share's MVR viewer… |
| [JT (.jt)](jt.md) | 36 | 7 | 20 | 2 | 7 | 19% | 75% | 2026-12-07 | Normals, colours and texture coordinates of the topologically compressed rep (JT 9 and 10: the Deering normal… |
| [Parasolid (.x_t, .x_b)](x_t.md) | 33 | 0 | 21 | 4 | 8 | 0% | 64% | 2026-12-27 | Try real `.x_b` files from SolidWorks, NX and Onshape, whole parts and assemblies. Moves the version row. |
| [USITT ASCII lighting (.asc)](usitt.md) | 19 | 0 | 14 | 0 | 5 | 0% | 74% | 2026-12-06 | Find the convention's text (a copy of the USITT ASCII 3.0 document, or a public console or visualiser export… |
| [OpenCascade BREP (.brep, .brp)](brep.md) | 16 | 14 | 2 | 0 | 0 | 88% | 100% | 2026-12-07 | Find a V2 file written by OpenCascade (an OCCT 7.0 to 7.5 era tool) and tick V2. |
| [OpenSCAD (.scad)](scad.md) | 14 | 5 | 7 | 0 | 2 | 36% | 86% | 2026-12-28 | `text()`, from a bundled font (2D primitives). |

### 3D models and scenes

| Format | Parts | ✅ | 🟡 | 🟠 | ⬜ | Done | Read | Swept | Next |
|---|--:|--:|--:|--:|--:|--:|--:|---|---|
| [Autodesk FBX (.fbx)](fbx.md) | 95 | 35 | 40 | 4 | 16 | 37% | 79% | 2026-12-07 | Read LayerElementNormal (Normals with their mapping modes) into the mesh so shading comes in. Needs a normal… |
| [USD (.usd, .usda, .usdc, .usdz)](usdz.md) | 92 | 13 | 67 | 1 | 11 | 14% | 87% | 2026-12-07 | Read `primvars:normals` (and `normals`) into the part, with their interpolation, so shading comes in; moves t… |
| [glTF (.glb, .gltf)](glb.md) | 86 | 6 | 68 | 4 | 8 | 7% | 86% | 2026-12-08 | Carry a shared mesh's Object Info to its symbol placements (the "glTF material" and extras sets, now only on… |
| [Alembic (.abc)](abc.md) | 62 | 33 | 10 | 6 | 13 | 53% | 69% | 2026-12-07 | Read the first `uv` and `N` samples of a PolyMesh (`unity/cubes_normals.abc`, `unity/deformingSubdTest.abc`)… |
| [Houdini geometry (.geo, .bgeo)](houdini.md) | 60 | 44 | 8 | 7 | 1 | 73% | 87% | 2026-12-07 | Find a public binary `.bgeo` from Houdini 17 to 22 (the 22.0 `hapi.geo` has only a text form in the samples),… |
| [Collada (.dae)](dae.md) | 58 | 1 | 46 | 2 | 9 | 2% | 81% | 2026-12-08 | Settle the Illusoft transparency case: it needs a rendered reference (Blender's alpha is the other reading; t… |
| [LightWave 3D object (.lwo)](lwo.md) | 54 | 12 | 15 | 10 | 17 | 22% | 50% | 2026-12-07 | **Planar, cylindrical and spherical projections (BLOK `TMAP`, `PROJ` 0 to 4).** Read `CNTR`, `SIZE`, `ROTA` a… |
| [Wavefront OBJ (.obj, .mtl)](obj.md) | 47 | 14 | 27 | 0 | 6 | 30% | 87% | 2026-12-07 | Homogeneous vertices (`v x y z w`): the first decision was to divide by `w`, but Blender 4.4 ignores `w`, and… |
| [VRML and X3D (.wrl, .x3d, .x3dv, .x3db)](wrl.md) | 44 | 2 | 28 | 11 | 3 | 5% | 68% | 2026-12-07 | Read a conforming X3D 4.0 file with geometry, not a lower-case one (the coxeter solids need their tags capita… |
| [3D Studio (.3ds)](3ds.md) | 42 | 2 | 24 | 2 | 14 | 5% | 62% | 2026-12-08 | Master scale: settle multiply or divide from a file that is scaled. No public scaled file was found: 15 of th… |
| [OGC 3D Tiles (.b3dm, .i3dm, .pnts, .cmpt, tileset.json)](3dtiles.md) | 41 | 17 | 10 | 4 | 10 | 41% | 66% | 2026-12-07 | Walk implicit tiling (`3DTILES_implicit_tiling`): fetch the 1.1 SparseImplicitOctree and SparseImplicitQuadtr… |
| [AVEVA RVM plant model (.rvm, with its .att)](rvm.md) | 35 | 19 | 12 | 3 | 1 | 54% | 89% | 2026-12-07 | Find a licensed public RVM with a version 3 group, an OBST or INSU, a snout, a sphere or an elliptical dish,… |
| [3MF (.3mf)](3mf.md) | 34 | 1 | 26 | 0 | 7 | 3% | 79% | 2026-12-07 | Read the slices (`/2D/…` parts, `slicestack` and `slice` polygons) and draw a sliced object from them, not fr… |
| [PLY (.ply)](ply.md) | 33 | 7 | 19 | 4 | 3 | 21% | 79% | 2026-12-06 | Check a big-endian file from a scanner (the Stanford repository's) or from Blender's exporter, and move the b… |
| [DirectX mesh (.x)](x.md) | 27 | 16 | 6 | 4 | 1 | 59% | 81% | 2026-12-07 | Get a .x exported by a Direct3D tool (3ds Max, Blender's exporter, or the DirectX SDK samples) with a known l… |
| [MagicaVoxel (.vox)](vox.md) | 26 | 18 | 4 | 3 | 1 | 69% | 85% | 2026-12-07 | Find a `.vox` with a rotated frame and check the centre rule and the rotation bytes against MagicaVoxel's own… |
| [AC3D (.ac, .acc)](ac.md) | 25 | 14 | 5 | 6 | 0 | 56% | 76% | 2026-12-07 | Find an AC3D file with a rotated child object and check the rot row order against its picture. |
| [AMF (.amf)](amf.md) | 23 | 0 | 16 | 3 | 4 | 0% | 70% | 2026-12-06 | Get the ISO/ASTM 52915 text (paid, or a copy the user has) and check the element names, the unit list and the… |
| [STL (.stl)](stl.md) | 23 | 5 | 16 | 0 | 2 | 22% | 91% | 2026-12-06 | Find a public STL written by VisCAM, SolidView or Materialise (with colours), and check the bit-15 five-bit s… |
| [MilkShape 3D (.ms3d)](ms3d.md) | 22 | 15 | 0 | 5 | 2 | 68% | 68% | 2026-12-07 | Work out the trailing data after the joints from `Wuson.ms3d` (29682 bytes), first checking whether it holds… |
| [Object File Format (.off)](off.md) | 16 | 9 | 4 | 1 | 2 | 56% | 81% | 2026-12-07 | Find public COFF, NOFF, STOFF and 4OFF files (a Geomview or Princeton release with colours or normals) and ti… |

### Pages and pictures

| Format | Parts | ✅ | 🟡 | 🟠 | ⬜ | Done | Read | Swept | Next |
|---|--:|--:|--:|--:|--:|--:|--:|---|---|
| [PDF (.pdf)](pdf.md) | 137 | 10 | 112 | 2 | 13 | 7% | 89% | 2026-12-08 | Caps, joins and mitre limits: apply them once Rodeo's lines have a field for them (the page already notes the… |
| [Photoshop (.psd, .psb)](psd.md) | 68 | 9 | 44 | 13 | 2 | 13% | 78% | 2026-12-20 | Apply the adjustment settings that are read (`brit`, `blnc`) on import instead of skipping them; read `levl`,… |
| [Windows metafile (.emf, .wmf)](emf.md) | 58 | 0 | 51 | 3 | 4 | 0% | 88% | 2026-12-08 | The middle and innermost metafiles of lo-TestEmfPlusDrawImagePointsWithMetafile: the middle one's comment at… |
| [SVG (.svg)](svg.md) | 48 | 2 | 38 | 0 | 8 | 4% | 83% | 2026-12-07 | The CSS `clip` property on an image or nested svg (`masking_clip/simple-case`): not applied, as resvg and rsv… |
| [U3D and PRC (3D in PDF)](u3d.md) | 48 | 5 | 24 | 1 | 18 | 10% | 60% | 2026-12-07 | A PRC file with tessellation (a CAD export: SolidWorks, Creo, Inventor, or NIST's PMI 3D PDFs). Then `prc.ts`… |
| [Encapsulated PostScript (.eps)](eps.md) | 43 | 16 | 15 | 5 | 7 | 37% | 72% | 2026-12-08 | Confirm the DSC order (`%%Trailer` after the last page, `showpage` before it) against the DSC text, or with a… |
| [HPGL and HP-GL/2 (.plt, .hpgl)](hpgl.md) | 36 | 0 | 30 | 0 | 6 | 0% | 83% | 2026-12-06 | Trace the missing segments in `ezdxf__PLOTFILE.plt` (180) and `ezdxf__GB01_Stahlbau.plt` (435): the `PE` runs… |
| [DWF (.dwf, .dwfx)](dwf.md) | 32 | 15 | 5 | 8 | 4 | 47% | 63% | 2026-12-07 | Read the W2D colour map (indexed colours) so the colours match the viewer. Moves the indexed-colour line to ✅. |

### Survey, GIS and point clouds

| Format | Parts | ✅ | 🟡 | 🟠 | ⬜ | Done | Read | Swept | Next |
|---|--:|--:|--:|--:|--:|--:|--:|---|---|
| [ESRI Shapefile (.shp, .shx, .dbf, .prj)](shp.md) | 52 | 13 | 34 | 0 | 5 | 25% | 90% | 2026-12-07 | Find public samples for the lines still unchecked against a real file: a PolyLineZ, a MultiPointM, a `.dbt` m… |
| [CityGML (.gml)](citygml.md) | 51 | 8 | 34 | 5 | 4 | 16% | 82% | 2026-12-07 | Cut openings that span several wall polygons: merge the coplanar polygons of one wall before cutting its hole… |
| [LAS and LAZ (.las, .laz)](las.md) | 50 | 28 | 15 | 5 | 2 | 56% | 86% | 2026-12-07 | Decode the waveform LAZ items and the LASzip 1.x pointwise files, with a codec that does (laz-rs built to Web… |
| [E57 (.e57)](e57.md) | 30 | 21 | 4 | 5 | 0 | 70% | 83% | 2026-12-06 | Read `cartesianBounds` and skip scans or packets outside a requested window before decoding (line `cartesianB… |
| [KML (.kml, .kmz)](kml.md) | 30 | 7 | 16 | 6 | 1 | 23% | 77% | 2026-12-06 | Write `innerBoundaryIs` for faces with holes, instead of splitting them into triangles. Moves the holes line'… |
| [Esri Indexed 3D Scene Layer (.slpk)](i3s.md) | 29 | 9 | 8 | 3 | 9 | 31% | 59% | 2026-12-07 | Port the LEPCC decoder (Esri's LEPCC, `github.com/Esri/lepcc`, Apache-2.0 per its repository; save the licenc… |
| [LandXML (.xml)](landxml.md) | 29 | 3 | 21 | 4 | 1 | 10% | 83% | 2026-12-07 | Find a public LandXML file with a grid surface (a Civil 3D, 12d or OpenRoads surface export), then prove the… |
| [GeoJSON (.geojson, .json)](geojson.md) | 24 | 18 | 6 | 0 | 0 | 75% | 100% | 2026-12-06 | Cut lines and polygons that cross the antimeridian (RFC 7946 section 3.1.9) in the reader, so a world file im… |
| [CityJSON (.city.json, .cityjson, .city.jsonl)](cityjson.md) | 16 | 5 | 10 | 0 | 1 | 31% | 94% | 2026-12-09 | The Rust reader (operation 3) is routed for every text, with no size gate (line `Performance`, 2026-12-15 fig… |
| [PTX, PTS and XYZ point clouds (.ptx, .pts, .xyz, .asc)](ptx.md) | 11 | 6 | 2 | 2 | 1 | 55% | 73% | 2026-12-28 | Speed: about 1.6 µs a point (2,000,000 points in 3.3 s on this Mac, `ptx-time` in the scratchpad). A gigabyte… |

### Parts, plug-ins and scripts

| Format | Parts | ✅ | 🟡 | 🟠 | ⬜ | Done | Read | Swept | Next |
|---|--:|--:|--:|--:|--:|--:|--:|---|---|
| [Archicad library parts and GDL (.gsm, .gdl)](gsm.md) | 230 | 22 | 164 | 30 | 14 | 10% | 81% | 2026-12-06 | Log the unknown command and REQUEST names over the sample corpus (`GDL_CORPUS`): the most frequent of the ⬜ c… |
| [Grasshopper definitions (.gh, .ghx)](gh.md) | 65 | 21 | 35 | 4 | 5 | 32% | 86% | 2026-12-06 | Read every item of a persistent item, not only the first, once a real file with several is found. Moves Persi… |
| [Vectorworks plug-ins (.vso, .vsm, .vst, .vlb)](vwplugin.md) | 36 | 2 | 27 | 1 | 6 | 6% | 81% | 2026-12-06 | Get a Vectorworks-written `.vso`, `.vsm` and `.vst` (the SDK's sample plug-ins, or a plug-in from Vectorworks… |
| [AutoCAD patterns (.pat, .lin)](pat.md) | 10 | 7 | 1 | 0 | 2 | 70% | 80% | 2026-12-27 | Line types with text or shapes along them, once Rodeo can make one. |

<!-- index:end -->

## Backlog

Programs and formats with no page yet are listed in [backlog.md](backlog.md), from the open-source survey of 282 CAD, BIM and 3D programs and standards.
