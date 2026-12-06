# Navisworks (.nwd, .nwc, .nwf)

Autodesk Navisworks' three file kinds. A `.nwc` is a geometry cache of one source model (made from a DWG, Revit or other model at export). A `.nwd` is a document holding all of a review's geometry and its review data (viewpoints, markups, clash results). A `.nwf` is a federated list: it names the models, and their placements, that are shown together. All three are one custom binary family, an `LcUStream` chunk stream; the first line of every file is a text header that names the stream and its release. The format is closed. Open readers (NwcIO, MIT) decode triangle strips, polylines and stored normals; the rest is not decoded. Rodeo has no reader; a Navisworks file is refused by name.

| | |
|---|---|
| Kind | program |
| Extensions | `.nwd`, `.nwc`, `.nwf` |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#navisworks-nwd-nwc-nwf) has the import/export tick for every version |
| Byte notes | none yet; the header markers are in PRONOM's records (see References) |
| Rodeo code | none yet (refused by name, as for any unknown extension: `web/src/convert/read.ts` `refuse`) |
| Checks | none |
| References | [IOExtend/NwcIO](https://github.com/IOExtend/NwcIO) (MIT; C#; reads NWC, NWD and NWF without Navisworks, tested on 2016 to 2026 files per its NuGet pages; writes NWC only; active, pushed 2026-12-05). [nwcreate2swig](https://github.com/Vinny-Environment/nwcreate2swig) (GPL-3.0; wraps Autodesk's closed NWcreate SDK for NWC writing, facts only). [PRONOM fmt/857](https://pronom.nationalarchives.gov.uk/fmt/857.xml) (generic NWD signature) and [fmt/860](https://pronom.nationalarchives.gov.uk/fmt/860) (V84 signature). Navisworks API (.NET, needs Navisworks installed). ODA BimNv SDK (commercial; reads NWD, NWC, NWF). |
| Test files | none yet |
| Last swept | 2026-12-06 against `baa91b41` |

## Versions

How each version is told apart and what changed in its layout. Import/export ticks stay in docs/VERSIONS.md.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| Navisworks generic document (2010 to 2012 era) | Offset 0: `#LcUStream-V1.1 binary double release C lichunk-` then a three-digit number (007 and 008 seen). PRONOM `fmt/857` | First layout in the survey; no per-release change log is public | ⬜ nothing read |
| Navisworks 2012 (V84) | As above, and within the first 1024 bytes: `#LcUStream-V1.1 binary double release utf8 navisworks:238`. PRONOM changelog gives V84 (21 January 2016) | Release string gains `utf8` and the `navisworks:` number; the lichunk number is the only other marker | ⬜ nothing read |
| Navisworks 2016 to 2026 | The lichunk number and the `navisworks:NNN` trailer are the only public markers. The exact mapping from release to number is not published. NwcIO says it is tested against 2016 to 2026 files | Not mapped; NwcIO reads these files without a per-release switch | ⬜ nothing read |
| Navisworks 2027 | Not checked. No open project states 2027 coverage | Unknown | ⬜ nothing read |

## Ledger

Every part of the file, from the outside in. Nothing is read by Rodeo, so every line is ⬜. NwcIO's decoded records are the only ones with a known layout in open code.

### Container and header

Code: none yet.

- [ ] ⬜ **Text header line** — all — Rodeo: — — `#LcUStream-V1.1 binary double release` at offset 0, then the release string; PRONOM fmt/857 and fmt/860 give the signature bytes
- [ ] ⬜ **Lichunk number** — generic 007 and 008; 2012 onward — Rodeo: — — three-digit number after `lichunk-`; the only per-release marker known
- [ ] ⬜ **`utf8` release flag and `navisworks:NNN` trailer** — 2012 (V84) onward — Rodeo: — — found within the first 1024 bytes; NNN is 238 for V84
- [ ] ⬜ **LcUStream chunk framing** — all — Rodeo: — — the stream is a chunk stream; the chunk header layout (type, size, nesting) is not documented in any source read
- [ ] ⬜ **File-level summary (model name, units, bounds)** — all — Rodeo: — — not decoded by open readers

### Geometry (NWC and NWD)

Code: none yet.

- [ ] ⬜ **Triangle strips** — all — Rodeo: — — the main geometry record; NwcIO decodes these (MIT, readable)
- [ ] ⬜ **Polylines** — all — Rodeo: — — line geometry; NwcIO decodes these
- [ ] ⬜ **Stored normals** — all — Rodeo: — — per-vertex normals NwcIO decodes with the strips
- [ ] ⬜ **Point records** — all — Rodeo: — — point geometry; NwcIO does not decode them
- [ ] ⬜ **Quantised positions** — all — Rodeo: — — vertices stored quantised; NwcIO does not decode them, so such files lose positions there
- [ ] ⬜ **Transforms (per node)** — all — Rodeo: — — placement of each geometry node in its parent; layout not documented in sources read
- [ ] ⬜ **Colours and materials on geometry** — all — Rodeo: — — colour and transparency per node; not decoded by NwcIO

### Model tree and properties

Code: none yet.

- [ ] ⬜ **Node hierarchy (model tree)** — all — Rodeo: — — the tree of models, layers and objects, with names; not decoded by open readers
- [ ] ⬜ **Object properties and categories** — all — Rodeo: — — property sets per object (for example category and quantity values); not decoded
- [ ] ⬜ **Source model name and source file link** — NWC — Rodeo: — — a `.nwc` is a cache of one source model (survey); whether the name and path of that source sit inside the file is not stated in sources read

### Review data (NWD)

Code: none yet.

- [ ] ⬜ **Saved viewpoints** — NWD — Rodeo: — — camera positions and views; not decoded
- [ ] ⬜ **Markups and comments** — NWD — Rodeo: — — review marks on the model; not decoded
- [ ] ⬜ **Clash results and clash tests** — NWD — Rodeo: — — review results; the survey names review data but not clash records; not decoded
- [ ] ⬜ **Selection sets and saved searches** — NWD — Rodeo: — — named selections; not decoded
- [ ] ⬜ **Animation (timeliner) data** — NWD — Rodeo: — — construction and timeliner tasks; not decoded

### Federated list (NWF)

Code: none yet.

- [ ] ⬜ **Model list with paths** — NWF — Rodeo: — — the list of `.nwc` and `.nwd` files the federation shows; paths relative to the `.nwf`; not decoded
- [ ] ⬜ **Per-model placement and visibility** — NWF — Rodeo: — — transform, hidden flag and display options per model; not decoded
- [ ] ⬜ **Federation selection and search sets** — NWF — Rodeo: — — sets saved in the `.nwf`; not decoded

## Open questions

- No public spec describes the LcUStream chunk framing or the chunk type numbers. Every decoded record in NwcIO is what the open code shows; the rest is not documented.
- The release number behind each lichunk value (007, 008) and the `navisworks:238` string is only known for V84; the mapping for 2016 to 2026 is not published.
- NwcIO does not decode point records or quantised positions. Which files use them, and why, is not stated in the survey.
- NWF has no open format spec at all; the layout is not known beyond the fact that it lists models.
- Clash results: whether they are stored in the NWD or elsewhere is not confirmed by any source read.
- 2027 is not covered by any open project.

## Next

1. Read NwcIO's triangle-strip, polyline and stored-normal readers (MIT) and port the logic into a Rodeo reader for NWC geometry; that moves the three geometry lines toward 🟡 and gives the first picture of an NWC file.
2. Write a read-only header check: report the lichunk number and the `navisworks:NNN` string of a file, so the Versions column can be filled from real files.
3. Work out the LcUStream chunk framing from NwcIO's chunk reader on a 2016 and a 2026 file, which unlocks the other container and node-tree lines.
4. Decode the model tree and object properties from the same chunks, so a Navisworks import can name its objects and their categories.
5. Decode quantised positions and point records: NwcIO skips them, so these need a sample file that uses them and a reading from another reader (ODA BimNv is commercial, so only its output can be compared).
6. Read the NWF model list and placements (paths and transforms), so a federated set can be opened as a set of imports.
