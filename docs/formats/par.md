# Solid Edge (.par, .asm, .psm)

Siemens' Solid Edge part (`.par`), sheet metal part (`.psm`) and assembly (`.asm`). Each is a Microsoft Compound File (OLE/CFB) with a Parasolid model inside. cadmpeg (at 98f2ce90) detects a Solid Edge file by its `JSitesList` and `PSMroots` streams, or by `FamilyInfo` and `FOAPublishData`; it does not look for a `PARASOLID` storage name. The Parasolid partition and its deltas (the edit history) sit in those streams. Solid Edge's own features and history are not decoded by any open reader. The format is closed; the stream map is described in cadmpeg's clean-room notes. Rodeo reads a `.par`, `.psm` or `.asm` through cadmpeg's `solidedge` module (WebAssembly, upstream level L2), and the STEP it writes is read by `readStep`. No public Solid Edge sample is in the version-samples folder, so the module is built but not checked against a real file.

| | |
|---|---|
| Kind | program |
| Extensions | `.par`, `.psm`, `.asm`, `.dft`, `.pwd` |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#solid-edge-par-asm-psm) has the import/export tick for every version |
| Byte notes | none yet; the stream map and schema-token rule are in cadmpeg's `solidedge.md` (see References) |
| Rodeo code | read: `web/src/import/native.ts` (`BY_EXTENSION` for `.par`, `.psm` (part) and `.asm` (assembly), `MODULES.solidedge`, `WASM.solidedge`, `sniffOf`: CFB with `JSitesList` and `PSMroots`, or `FamilyInfo` and `FOAPublishData`); the module `web/vendor/cadmpeg/solidedge/`; when that module reads no solid (or isn't in the build), `solidEdgeTransmitStreams` takes the part's `PARASOLID/*.X_B` streams and Rodeo's own Parasolid mesher (`web/vendor/cadmpeg-xt`, the one that meshes Vectorworks solids) meshes them: in the app in a worker (`meshXtInWorker`, `web/src/app/nativeImport.ts`), in the converter through `libraries().xt` (`web/src/convert/read.ts`); the app takes `.par` and `.psm` and refuses `.asm` by name with the assembly advice (`web/src/app/meshImport.ts`, `ELSEWHERE`); write: none |
| Checks | `web/src/import/native.check.ts`: the Solid Edge sniff and the assembly title, against a stand-in; a built part holding a `PARASOLID/STREAM0.X_B` transmit stream and a `SKETCH.P_B` (the stream cut at its PS signature, the sketch left out, meshed when the module refuses it, has no solid or is missing, not meshed when the module reads it, refused as before with no mesher or nothing meshed). With `CADMPEG_CORPUS=version-samples/solidedge`, all 5 public parts read (below) |
| References | [cadmpeg/cadmpeg](https://github.com/cadmpeg/cadmpeg), cadmpeg's `solidedge.md` (Apache-2.0; Rust; CFB stream map, Parasolid schema tokens; L2 for `.par`, `.psm`, `.asm`). [SolidEdgeCommunity/SolidEdge.Community.Reader](https://github.com/SolidEdgeCommunity/SolidEdge.Community.Reader) (MIT; C#; archived in 2020; structured storage reader for older releases, compare stream names). [LeonardoNardiko/TurboCAD](https://github.com/LeonardoNardiko/TurboCAD) (GPL-2.0, facts only; stream-signature detection for `PARASOLID` and `PSM`). [dutchman-cad/dutchman](https://github.com/dutchman-cad/dutchman) (Apache-2.0; converter built on the cadmpeg codecs). Solid Edge API (COM, needs an installed Solid Edge). |
| Test files | public, in `version-samples/solidedge/` (SOURCES.tsv): Heart Ring (Thingiverse 140729, CC0-1.0, Solid Edge ST5 per its author's note): `heart_ring_1.par`, read by cadmpeg at L2 as 1 part, 2,448 triangles, 25.5 x 25.5 x 7.0 mm; Rodeo's Parasolid mesher reads its partition to 25.47 x 25.47 x 7.00 mm, so the size stands (the zip's `heart_ring_2.stl`, 24.565 x 24.565 x 6.752 mm, is another iteration of the ring, not this part). Four exercise parts from ocakiroglu/Solid-Edge-Practicing (MIT repository licence; Solid Edge 2026 by their version streams): cadmpeg's module reads no solid from them; their `STREAM0.X_B` meshes in Rodeo to 76.7 x 5.0 x 80.0, 90 x 10 x 90, 280 x 25 x 280 and 100 x 60 x 55 mm (9 to 67 faces, none refused) |
| Last swept | 2026-12-07 against `239e787d` |

## Versions

How each version is told apart and what changed in its layout. Import/export ticks stay in docs/VERSIONS.md.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| Solid Edge ST5 (2013) | `DocVersion2` = u16 15, u16 105; `BuildVersions` = 66 00 00 69 twice (top byte 105); Parasolid schema `SCH_2500155_25001` (Parasolid 25.0.155) in every stream's header | The solid is a partition, `PARASOLID/STREAM0.P_B` (GUISE `transmit_partition`), with its deltas `STREAM0.D_B` (`transmit_deltas`) and the sketches `SKETCH.P_B` | 🟡 read by cadmpeg (L2) on one public part (Heart Ring); Rodeo's own mesher reads the same partition to 43 of its 44 faces |
| Solid Edge 2026 | `DocVersion2` = u16 6, u16 226; `BuildVersions` = 04 01 00 E2 twice (top byte 226); Parasolid schema `SCH_3800150_37102` (Parasolid 38.0.150); headers dated March and April 2026 | The solid is a plain transmit file, `PARASOLID/STREAM0.X_B` (GUISE `transmit`), not a partition, and no deltas stream; `SKETCH.P_B` stays a partition | 🟡 read: cadmpeg's module reads no solid; Rodeo meshes `STREAM0.X_B` (4 public parts) |
| Solid Edge older releases (structured storage reader) | Not stated; SolidEdge.Community.Reader was written for older releases (last push 2015) | Not known; its stream names are a comparison point for cadmpeg's map | ⬜ nothing read |
| `.psm` sheet metal part | Stream signature `PSM` as well as `PARASOLID` (TurboCAD README) | Sheet-metal data beside the Parasolid partition; not decoded | ⬜ nothing read |
| `.dft` drawing and `.pwd` | Presumed CFB; not checked. `.pwd` kind not checked | Drawings and views; no open reader found | ⬜ nothing read |

## Ledger

Every part of the file, from the outside in.

### Compound file and root streams

Code: `web/src/import/native.ts` (`sniffOf`, the Solid Edge stream names); `web/src/import/cfb.ts` reads the OLE/CFB container for the sniff.

- [ ] ⬜ **OLE/CFB container** — all — Rodeo: — — Microsoft Compound File, sector size and directory as any CFB file
- [ ] ⬜ **`Versions` root stream** — all — Rodeo: — — document version declaration; layout not decoded
- [ ] 🟠 **`DocVersion2` root stream** — all — Rodeo: — — two u16: a number (15 in ST5, 6 in 2026) and the release, 105 in the ST5 part and 226 in the 2026 parts, as Solid Edge numbers its releases (ST5 = 105 per the Heart Ring's author; 226 matches 2026 headers and Parasolid 38). Read in the probe only; the first u16 is not explained
- [ ] 🟠 **`BuildVersions` root stream** — all — Rodeo: — — 8 bytes, the same 4 twice: the top byte is the release (0x69 = 105, 0xE2 = 226) and the low two bytes a build (0x66 in ST5, 0x0104 in 2026). Read in the probe only
- [ ] ⬜ **Other root streams and preview** — all — Rodeo: — — thumbnail and other root streams are not listed in the survey; not checked

### PARASOLID storage

Code: `web/src/import/native.ts` (`solidEdgeTransmitStreams`) reads the storage's `.X_B` streams for the transmit fallback; `web/vendor/cadmpeg-xt` meshes them. Probed with olefile on the 5 public parts (2026-12-07): the ST5 part holds `SKETCH.P_B`, `STREAM0.D_B` and `STREAM0.P_B`; the 2026 parts hold `STREAM0.X_B` and, in three of four, `SKETCH.P_B`.

- [ ] 🟡 **`PARASOLID` storage** — all — Rodeo: reads — a CFB storage of Parasolid streams in every public part (ST5 and 2026); Rodeo lists it for the `.X_B` fallback. cadmpeg's sniff does not use the name
- [ ] 🟡 **`STREAM<n>` and `SKETCH` streams** — all — Rodeo: reads `.X_B` — the extension names the form, as the header's GUISE does: `.P_B` a partition (`transmit_partition`), `.D_B` its deltas (`transmit_deltas`), `.X_B` a plain transmit file (`transmit`); `_B` is binary (FORMAT=binary). `STREAM0` holds the solid, `SKETCH` the sketches (always a partition). Only `STREAM0` was seen; a part with `STREAM1` would show what a second number means
- [ ] 🟡 **Parasolid text header (`**PART1` to `**END_OF_HEADER`)** — all — Rodeo: reads its end — each stream opens with Parasolid's text header: PART1 gives the machine and user that saved it, `APPL=SolidEdge`, `FORMAT=binary`, `GUISE`, `KEY` (the stream's name, `STREAM0`), `FILE` (its file name, `STREAM0.X_B`) and `DATE`; PART2 gives `SCH` (the schema) and `USFLD_SIZE` (0 in all 5 parts); PART3 is empty. They are fields of this header, not streams. Rodeo finds `END_OF_HEADER` and starts the stream at the `PS` after it; the fields are read in the probe only
- [ ] 🟡 **Parasolid binary stream (`PS` on)** — all — Rodeo: reads (decoded by cadmpeg-xt) — `PS`, then the modeller's description ("TRANSMIT FILE created by modeller version 3800150", "(partition)", "(deltas)"), then the schema and the model, which Rodeo's Parasolid mesher reads
- [ ] 🟡 **Parasolid partition `STREAM0.P_B` (bodies, faces, edges, geometry)** — ST5 — Rodeo: reads (decoded by cadmpeg) — the solid at the last save; cadmpeg reaches L2 and writes it as STEP, which `readStep` reads: the Heart Ring as 1 body, 2,448 triangles, 25.5 x 25.5 x 7.0 mm. Rodeo's own mesher reads the same partition to 25.47 x 25.47 x 7.00 mm with 43 of 44 faces (one refused: "a wrapping loop bounds a strip with no far side"), so cadmpeg stays first
- [ ] 🟡 **Parasolid transmit `STREAM0.X_B` (bodies, faces, edges, geometry)** — 2026 — Rodeo: reads (decoded by cadmpeg-xt) — the solid as a plain transmit file; cadmpeg's Solid Edge module gives a STEP with no solid for it, so Rodeo meshes the stream with its own Parasolid mesher: the 4 public 2026 parts, 9 to 67 faces each, none refused, in round sizes (80 x 76.7 x 5 mm and up). Colours and names are not read from it
- [ ] ⬜ **Parasolid deltas `STREAM0.D_B` (edit history)** — ST5 — Rodeo: — — the deltas to the partition (GUISE `transmit_deltas`); not read: Rodeo's mesher finds no faces in it, as a deltas stream holds none of its own. The 2026 parts have none
- [ ] ⬜ **Parasolid `PSM` form (sheet metal)** — `.psm` — Rodeo: — — sheet metal stream signature; not decoded

### Solid Edge features and document data

Code: none yet.

- [ ] ⬜ **Feature tree and synchronous feature data** — all — Rodeo: — — Solid Edge's own feature record, beside the Parasolid data; no open reader decodes synchronous or ordered features
- [ ] ⬜ **Sketches and constraints** — all — Rodeo: — — 2D sketch geometry and constraints per feature; not decoded
- [ ] ⬜ **Variables and relations** — all — Rodeo: — — named variables and formulas; not decoded
- [ ] ⬜ **Material and appearance** — all — Rodeo: — — material and colour per body or face; not read
- [ ] ⬜ **Assembly references (`.asm`)** — all — Rodeo: — — links to part files and placements; assembly references beyond cadmpeg's read are not covered
- [ ] ⬜ **Draft (`.dft`) views and sheets** — all — Rodeo: — — drawing views and annotations; no open reader found (native-cad-viewer lists the format without a reader)
- [ ] ⬜ **Pattern (`.pwd`) data** — all — Rodeo: — — not checked

## Open questions

- What the first u16 of `DocVersion2` (15 in ST5, 6 in 2026) and the low bytes of `BuildVersions` count.
- Why Solid Edge 2026 keeps the solid as a plain transmit file and no deltas: whether every 2026 part does, or only these exercise parts (one author). A 2026 part from another source would say.
- Solid Edge version numbers are not mapped to the Parasolid schema token. The token seems to be the only per-release key, and its values were not listed.
- Rodeo's Parasolid mesher reads both a partition (ST5) and a plain transmit stream (2026), so the two forms differ in the header's GUISE and their description, not in a way the mesher minds; one partition face is refused by it (a wrapping loop) that cadmpeg meshes.
- Synchronous and ordered feature data have no open reader.

## Next

1. Read cadmpeg's `solidedge.md` (Apache-2.0) for the stream map and the schema-token rule; move the CFB, `PARASOLID` and `PS` header lines to 🟡 once a reader lists the streams.
2a. Tell cadmpeg upstream that its Solid Edge module reads no solid from a 2026 part whose `STREAM0.X_B` is a plain transmit file (the four public exercise parts show it), so its L2 path covers them too.
2. Write a read-only CFB check with `web/src/import/cfb.ts` that lists the root and `PARASOLID` streams of one part, reads `Versions` and `DocVersion2`, and reports the schema token.
3. Done 2026-12-07: Rodeo's Parasolid mesher read the ST5 partition to cadmpeg's size (43 of 44 faces). Left: find why it refuses the one wrapping-loop face.
4. Compare the stream names with SolidEdge.Community.Reader (MIT) to settle the `KEY`, `FILE` and `USFLD_SIZE` roles.
5. Map the schema token to Solid Edge releases from a set of public sample parts, to fill the Versions table.
6. Read `.asm` references (part file names and placements) so an assembly import can at least place its parts.
