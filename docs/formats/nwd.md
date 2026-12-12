# Navisworks (.nwd, .nwc, .nwf)

Autodesk Navisworks' three file kinds. A `.nwc` is a geometry cache of one source model (made from a DWG, Revit or other model at export). A `.nwd` is a document holding all of a review's geometry and its review data (viewpoints, markups, clash results). A `.nwf` is a federated list: it names the models, and their placements, that are shown together. All three are one custom binary family, an `LcUStream` chunk stream; the first line of every file is a text header that names the stream and its release. The format is closed. Open readers (NwcIO, MIT) decode triangle strips, polylines and stored normals. Rodeo reads NWC geometry and the model tree from `web/packages/navisworks/src/read.ts`, and the NWF model list through `readNwf`. File › Import › Import Navisworks…, File › Open, a drop and the converter take `.nwc` and `.nwd`; a `.nwf` is refused with the models it names.

| | |
|---|---|
| Kind | program |
| Extensions | `.nwd`, `.nwc`, `.nwf` |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#navisworks-nwd-nwc-nwf) has the import/export tick for every version |
| Byte notes | none in a separate file; each record and header below carries its layout, and the decoded layouts are in `web/packages/navisworks/src/read.ts` |
| Rodeo code | the package `@rodeo.build/navisworks` ([web/packages/navisworks](../../web/packages/navisworks)), whose `src/info.ts` holds the version rows and how files are told apart (`detect`). `web/packages/navisworks/src/read.ts` (`navisworksModel`, the import's entry: `parseNavisworks` for NWC and NWD, a `.nwf` refused with `readNwf`'s model list), dispatched from `web/src/app/meshImport.ts` (format `nwd`; `ndw` is Allplan) and `web/src/convert/read.ts`. A file that names no length unit is taken as metres, z up. Opened in the app (Playwright, 2026-12-07): `rme_basic_sample_project.nwc` 7,273 meshes, 842,079 faces, 3,686 with Navisworks property records, upright; `rst_advanced_sample_project.nwc` 1,136 meshes, 2,437,670 faces in 37 s, every mesh with records; `ENGyn-Sample.nwf` refused, naming `rme_basic_sample_project.nwc`; the reader is also in Rust (`web/packages/navisworks/rust`, `navisworksSections`, `navisworksDirectory`, `parseNavisworks` with its stats, `navisworksModel` and `readNwf` step for step, built to `navisworks.wasm`, 2026-12-09), which the editor's import and the converter fetch the first time a Navisworks file is read; the module's faces cross as one flat Float64Array a part, split into nine-number rows by `triangleRows` (@rodeo.build/format, 2026-12-12): the `Array.from(subarray)` it replaced took 1,354 ms of the routed read's 1,413 on the largest public file (2.4 million triangles), the module itself 404, so the routed read was twice as slow as read.ts (709 ms); the split now takes 34 ms (routed 453 ms against read.ts's 513, quiet machine) |
| Checks | `web/packages/navisworks/src/navisworks.check.ts`: about 40 checks on bytes it builds, and with `NWD_SAMPLES` set to a folder it walks every real file there; `web/packages/navisworks/src/navisworksWasm.check.ts` (2026-12-09): `navisworks.wasm` against read.ts and the routed package, the same model, stats or message to the bit, on 63,173 comparisons over 4,800 made-up and changed files and the 4 public samples; the largest public sample (15.5 MB) reads in 410 ms against 869 in read.ts, a made-up file of 20,000 fragments in 30 ms against 63 |
| References | [IOExtend/NwcIO](https://github.com/IOExtend/NwcIO) (MIT; C#; reads NWC, NWD and NWF without Navisworks, tested on 2016 to 2026 files per its NuGet pages; writes NWC only; active, pushed 2026-12-05). [nwcreate2swig](https://github.com/Vinny-Environment/nwcreate2swig) (GPL-3.0; wraps Autodesk's closed NWcreate SDK for NWC writing, facts only). [PRONOM fmt/857](https://pronom.nationalarchives.gov.uk/fmt/857.xml) (generic NWD signature) and [fmt/860](https://pronom.nationalarchives.gov.uk/fmt/860) (V84 signature). Navisworks API (.NET, needs Navisworks installed). ODA BimNv SDK (commercial; reads NWD, NWC, NWF). |
| Test files | `version-samples/nwd/lichunk-008/rme_basic_sample_project.nwc`, `rst_advanced_sample_project.nwc` (both NWC, lichunk-008, `navisworks:448`); `version-samples/nwd/lichunk-008/ENGyn-Sample.nwf` (NWF); `version-samples/nwd/skeleton-238/skel_droid_fmt860.nwd` (NWD, header only). Sources and licences in `version-samples/SOURCES.tsv`. No NWD with a review body has been read yet |
| Last swept | 2026-12-07 against `f9ef23b7` |

## Versions

How each version is told apart and what changed in its layout. Import/export ticks stay in docs/VERSIONS.md.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| Navisworks generic document (2010 to 2012 era) | Offset 0: `#LcUStream-V1.1 binary double release C lichunk-` then a three-digit number (008 read on two real NWC files; 007 known from PRONOM only). PRONOM `fmt/857` | First layout in the survey; no per-release change log is public | 🟡 008 read; 007 not read |
| Navisworks 2012 (V84) | As above, and within the first 1024 bytes: `#LcUStream-V1.1 binary double release utf8 navisworks:238`. PRONOM changelog gives V84 (21 January 2016). Read on a header-only skeleton NWD | Release string gains `utf8` and the `navisworks:` number; the lichunk number is the only other marker | 🟡 header read; body not read |
| Navisworks 2016 to 2026 | The lichunk number and the `navisworks:NNN` trailer are the only public markers. Two real NWC files carry `utf8 navisworks:448` in section 1 (`lizlib`) with lichunk-008; the file does not state its year, and the release-to-number mapping is not published. NwcIO says it is tested against 2016 to 2026 files | Not mapped; the reader takes the number from the file without a per-release switch | 🟡 448 read on two NWC files; no year mapping |
| Navisworks 2027 | Not checked. No open project states 2027 coverage | Unknown | ⬜ nothing read |

## Ledger

Every part of the file, from the outside in. The reader decodes the container, the header, the NWC geometry and the model tree; the review data and NWF placements are not read.

### Container and header

Code: `web/packages/navisworks/src/read.ts` (`navisworksSections`, `navisworksDirectory`, `zlibAt`, `parseDirectory`).

- [x] ✅ **Text header line** — all — Rodeo: reads — `#LcUStream-V1.1 binary double release` at offset 0, then the release string. Checked on the two NWC files, the NWF and the skeleton NWD; a non-Navisworks input is refused with "is not a Navisworks file"
- [ ] 🟡 **Lichunk number** — generic 007 and 008; 2012 onward — Rodeo: reads — three-digit number after `lichunk-`; 008 read on the two NWC, the NWF and the skeleton NWD samples, 007 not in any file read
- [ ] 🟡 **`utf8` release flag and `navisworks:NNN` trailer** — 2012 (V84) onward — Rodeo: reads — found within the first 1024 bytes; 448 read on two NWC files, 238 on the skeleton NWD header. No year is mapped to 448
- [ ] 🟡 **LcUStream chunk framing** — all — Rodeo: reads — the file is a run of sections, each a header then back-to-back zlib streams; section 1 (`utf8 navisworks:448 lizlib`) holds a DbCache directory with seven zero bytes before it and a footer. Cache entries are either one stream (flags 1, zlib, `(0,0)`) or a 4-byte prefix plus chunk streams and a TOC last (`(4,b)`). Every chunk kind seen is logged in the stats; only the kinds in the tree and geometry below are decoded. Stream ends are found from the Adler-32 trailer because the shipped inflate does not return the consumed length
- [ ] ⬜ **File-level summary (model name, units, bounds)** — all — Rodeo: — — not decoded. The unit is taken from the loader name in the first section-0 stream: a Revit loader (`lcldrevit` or `nwexportrevit`) means feet (304.8 mm). Other loaders give no unit, so the frame is omitted with a warning. Bounds and the model name are not read

### Geometry (NWC and NWD)

Code: `web/packages/navisworks/src/read.ts` (`geometryRecords`, `parseRecord`, `RecordReader`, `mapVertices`, `placer`, `fragmentsOf`).

- [ ] 🟡 **Triangle strips (class 94)** — all — Rodeo: reads — into one part per node per colour, placed by the fragment pose. Alternating winding; a negative determinant reverses it. Tokens and MSB-first packed indices read. The count of triangles matches each record's own primitive count on both real NWC files (0 mismatches). The 8-bit normal palette (NWD) is covered only by a synthetic check; no real NWD body has been read
- [ ] 🟡 **Polylines (class 95)** — all — Rodeo: — — parsed and counted as skipped, not emitted: `MeshFile` has no slot for lines outside `tree.top.lines`
- [ ] 🟡 **Stored normals** — all — Rodeo: — — decoded with the strips (palette of 16 in NWC, 8 in NWD) but not emitted: `MeshPart` has no normals field
- [ ] ⬜ **Point records (class 96)** — all — Rodeo: — — not decoded; counted as skipped. NwcIO does not decode them either
- [ ] ⬜ **Parametric records (classes 104, 105) and text (class 103)** — all — Rodeo: — — not decoded; counted as skipped
- [ ] ⬜ **Quantised positions** — all — Rodeo: — — vertices stored quantised; refused and counted as a bad record, so such a file loses those positions. NwcIO does not decode them. No sample in the set uses them
- [ ] 🟡 **Transforms (per node)** — all — Rodeo: reads — fragment poses (classes 14 to 17, including the class-17 basis matrix) place each triangle record. The node transforms (classes 40, 41, 39) are read but not composed into the placement, matching NwcIO's scene, which uses only fragment poses. Whether a moved node is ever wrong is not yet checked
- [ ] 🟡 **Colours and materials on geometry** — all — Rodeo: reads — diffuse colour (floats 3 to 5) and transparency (float 13) from appearance (class 55) through material (class 54), one part per colour. Textures are not decoded. The shared-nodes material index (`LcOpSharedNodes`) is read as one word, its meaning not confirmed

### Model tree and properties

Code: `web/packages/navisworks/src/read.ts` (`HierarchyReader`, `ObjectReader`, `expandTree`, `psetsOf`).

- [ ] 🟡 **Node hierarchy (model tree)** — all — Rodeo: reads — group (53), leaf (22), partition (32) and username (52) classes give the names and categories of the tree, used as part names, groups (by top level) and tags. Leaf objects are matched to fragments by preorder index
- [ ] 🟡 **Object properties and categories** — all — Rodeo: reads — property tabs (class 86) are read into `extras.ifc.psets` (the same shape as IFC property sets). The partition roots (`LcOaPartitionProps`) are not fully read: null attribute slots are passed over, so tab values stored there are missing; element IDs and GUIDs are not read
- [ ] ⬜ **Source model name and source file link** — NWC — Rodeo: — — a `.nwc` is a cache of one source model (survey); the name and path of that source are not located in the partition roots yet

### Review data (NWD)

Code: none yet.

- [ ] ⬜ **Saved viewpoints** — NWD — Rodeo: — — camera positions and views; not decoded
- [ ] ⬜ **Markups and comments** — NWD — Rodeo: — — review marks on the model; not decoded
- [ ] ⬜ **Clash results and clash tests** — NWD — Rodeo: — — review results; the survey names review data but not clash records; not decoded
- [ ] ⬜ **Selection sets and saved searches** — NWD — Rodeo: — — named selections; not decoded
- [ ] ⬜ **Animation (timeliner) data** — NWD — Rodeo: — — construction and timeliner tasks; not decoded. Hyperlinks (class 79) and asset selectors (class 200) are seen in the tree and skipped

### Federated list (NWF)

Code: `web/packages/navisworks/src/read.ts` (`readNwf`).

- [ ] 🟡 **Model list with paths** — NWF — Rodeo: reads — `readNwf` returns the model names and paths the federation names, from the one NWF read (`ENGyn-Sample.nwf`). Paths are relative to the `.nwf`; the list is reported, not imported
- [ ] ⬜ **Per-model placement and visibility** — NWF — Rodeo: — — transform, hidden flag and display options per model; not decoded
- [ ] ⬜ **Federation selection and search sets** — NWF — Rodeo: — — sets saved in the `.nwf`; not decoded

## Open questions

- Reader fixes (2026-12-09, with the Rust port; the 4 public samples read the same before and after): the expanded tree's occurrence limit is checked as each occurrence is added, not after the whole expansion; a DbCache name's padding is worked out without `& ~3`, which wrapped a length near 2^31 to a negative pad; property tabs are merged in a Map, so a tab named `constructor` is read rather than making the read throw; a .nwf's model paths are found in one pass rather than by a regex that was quadratic on a long run of printable text (the same paths on 3,000 made-up texts); loader names are decoded with format's `decodeLatin1`.
- The LcUStream chunk framing is worked out from two NWC files and the directory layout. Chunk kind numbers beyond those in the tree and geometry are logged, not decoded, and no public spec lists them.
- The release number behind each lichunk value (007, 008) and the `navisworks:` string is only known for V84 (238) and from two files for 448. The mapping for 2016 to 2026 is not published, and the year of the 448 files is not stated in them.
- NWD bodies are untested: the only NWD in the set is a header-only skeleton, so the NWD geometry path (8-bit normal palette) and any review data are not checked on a real file.
- Partition roots hold the element IDs, GUIDs and tab values for objects, but null attribute slots are passed over, so some values are missing. Which slots hold them is not yet confirmed.
- The loader name is the only unit source. Files with other loaders name no unit, so the frame is omitted.
- NWC files with quantised positions or point records are not in the set, so the layout of those records is unchecked.
- NWF per-model placements have no open spec; only the model names and paths are read.
- Clash results: whether they are stored in the NWD or elsewhere is not confirmed by any source read.
- 2027 is not covered by any open project.

## Next

1. Find a real NWD with a review body (viewpoints, markups or clash results) and read its framing; this tests the 8-bit normal path and the NWD section layout, which are only covered by a synthetic check.
2. Decode the null attribute slots in the partition roots (`LcOaPartitionProps`) to recover the missing tab values, element IDs and the source model name and path.
3. Compose the node transforms (classes 40, 41, 39) into the placement on a file where nodes are moved, and check the result against the source model.
4. Emit the polylines (2,472 in `rme_basic_sample_project.nwc`) as tree lines (`tree.top.lines`, as the CityGML reader does), and the stored normals once `MeshPart` has a normals field (a decision that waits on Cal).
5. Decode the parametric (104, 105) and text (103) records and the point records (96) from a sample that contains them; the quantised-position records also need such a sample.
6. Read the NWF per-model placements and visibility, so a federated set can be opened as a set of imports.
