# Solid Edge (.par, .asm, .psm)

Siemens' Solid Edge part (`.par`), sheet metal part (`.psm`) and assembly (`.asm`). Each is a Microsoft Compound File (OLE/CFB) with a Parasolid model inside. cadmpeg (at 98f2ce90) detects a Solid Edge file by its `JSitesList` and `PSMroots` streams, or by `FamilyInfo` and `FOAPublishData`; it does not look for a `PARASOLID` storage name. The Parasolid partition and its deltas (the edit history) sit in those streams. Solid Edge's own features and history are not decoded by any open reader. The format is closed; the stream map is described in cadmpeg's clean-room notes. Rodeo reads a `.par`, `.psm` or `.asm` through cadmpeg's `solidedge` module (WebAssembly, upstream level L2), and the STEP it writes is read by `readStep`. No public Solid Edge sample is in the version-samples folder, so the module is built but not checked against a real file.

| | |
|---|---|
| Kind | program |
| Extensions | `.par`, `.psm`, `.asm`, `.dft`, `.pwd` |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#solid-edge-par-asm-psm) has the import/export tick for every version |
| Byte notes | none yet; the stream map and schema-token rule are in cadmpeg's `solidedge.md` (see References) |
| Rodeo code | read: `web/src/import/native.ts` (`BY_EXTENSION` for `.par`, `.psm` (part) and `.asm` (assembly), `MODULES.solidedge`, `WASM.solidedge`, `sniffOf`: CFB with `JSitesList` and `PSMroots`, or `FamilyInfo` and `FOAPublishData`); the module `web/vendor/cadmpeg/solidedge/`; the app takes `.par` and `.psm` and refuses `.asm` by name with the assembly advice (`web/src/app/meshImport.ts`, `ELSEWHERE`); write: none |
| Checks | `web/src/import/native.check.ts` (the Solid Edge sniff and the assembly title, against a stand-in; no public file) |
| References | [cadmpeg/cadmpeg](https://github.com/cadmpeg/cadmpeg), cadmpeg's `solidedge.md` (Apache-2.0; Rust; CFB stream map, Parasolid schema tokens; L2 for `.par`, `.psm`, `.asm`). [SolidEdgeCommunity/SolidEdge.Community.Reader](https://github.com/SolidEdgeCommunity/SolidEdge.Community.Reader) (MIT; C#; archived in 2020; structured storage reader for older releases, compare stream names). [LeonardoNardiko/TurboCAD](https://github.com/LeonardoNardiko/TurboCAD) (GPL-2.0, facts only; stream-signature detection for `PARASOLID` and `PSM`). [dutchman-cad/dutchman](https://github.com/dutchman-cad/dutchman) (Apache-2.0; converter built on the cadmpeg codecs). Solid Edge API (COM, needs an installed Solid Edge). |
| Test files | none public yet: no Solid Edge sample in the version-samples folder |
| Last swept | 2026-12-07 against `f87cc8d5` |

## Versions

How each version is told apart and what changed in its layout. Import/export ticks stay in docs/VERSIONS.md.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| Solid Edge compound documents (all releases seen) | Root streams `Versions`, `DocVersion2` and `BuildVersions` carry the document version declarations. The Parasolid payload starts `PS`, then a length-prefixed description and a kernel schema token | Not mapped to Solid Edge releases by any source. The schema token changes with the Parasolid kernel version | 🟡 read by cadmpeg (upstream level L2); no public sample checked |
| Solid Edge older releases (structured storage reader) | Not stated; SolidEdge.Community.Reader was written for older releases (last push 2015) | Not known; its stream names are a comparison point for cadmpeg's map | ⬜ nothing read |
| `.psm` sheet metal part | Stream signature `PSM` as well as `PARASOLID` (TurboCAD README) | Sheet-metal data beside the Parasolid partition; not decoded | ⬜ nothing read |
| `.dft` drawing and `.pwd` | Presumed CFB; not checked. `.pwd` kind not checked | Drawings and views; no open reader found | ⬜ nothing read |

## Ledger

Every part of the file, from the outside in. Nothing is read by Rodeo, so every line is ⬜.

### Compound file and root streams

Code: `web/src/import/native.ts` (`sniffOf`, the Solid Edge stream names); `web/src/import/cfb.ts` reads the OLE/CFB container for the sniff.

- [ ] ⬜ **OLE/CFB container** — all — Rodeo: — — Microsoft Compound File, sector size and directory as any CFB file
- [ ] ⬜ **`Versions` root stream** — all — Rodeo: — — document version declaration; layout not decoded
- [ ] ⬜ **`DocVersion2` root stream** — all — Rodeo: — — document version declaration; layout not decoded
- [ ] ⬜ **`BuildVersions` root stream** — all — Rodeo: — — build version declaration; layout not decoded
- [ ] ⬜ **Other root streams and preview** — all — Rodeo: — — thumbnail and other root streams are not listed in the survey; not checked

### PARASOLID storage

Code: none yet. `web/src/core/parasolid.ts` and `web/vendor/cadmpeg-xt` already mesh Parasolid XT transmit files (from Vectorworks), a different Parasolid form from the partition kept in a Solid Edge file.

- [ ] ⬜ **`PARASOLID` storage name** — all — Rodeo: — — not a name cadmpeg detects (it uses `JSitesList`/`PSMroots` or `FamilyInfo`/`FOAPublishData`); the `PARASOLID` stream signature in TurboCAD is a web-source claim, not checked
- [ ] ⬜ **`STREAM<n>` streams** — all — Rodeo: — — numbered Parasolid streams of the partition and its deltas; the mapping of `n` to partition or delta is not stated in sources read
- [ ] ⬜ **`KEY` stream** — all — Rodeo: — — named in cadmpeg's stream map; role not stated in sources read
- [ ] ⬜ **`FILE` stream** — all — Rodeo: — — named in cadmpeg's stream map; role not stated in sources read
- [ ] ⬜ **`SCH` stream (schema)** — all — Rodeo: — — schema stream of the Parasolid kernel; holds the schema token
- [ ] ⬜ **`USFLD_SIZE` stream** — all — Rodeo: — — user field size entry; role not stated in sources read
- [ ] ⬜ **Parasolid header `PS`** — all — Rodeo: — — starts with `PS`, then a length-prefixed description and the kernel schema token
- [ ] ⬜ **Parasolid partition (bodies, faces, edges, geometry)** — all — Rodeo: — — the solid model at the last save; cadmpeg reaches L2 for these files, so faces and mesh come out, but the entity layout is not described in the survey
- [ ] ⬜ **Parasolid deltas (edit history)** — all — Rodeo: — — the delta partitions that record the model's edit history; not read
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

- Which `STREAM<n>` holds the partition and which the deltas is not stated in any source read.
- The roles of `KEY`, `FILE` and `USFLD_SIZE` are named but not described.
- Solid Edge version numbers are not mapped to the Parasolid schema token. The token seems to be the only per-release key, and its values were not listed.
- Whether a Solid Edge partition is the same byte form as the Parasolid XT transmit file that Rodeo's cadmpeg-xt meshes (for Vectorworks) is not known; the survey treats them as different forms.
- Synchronous and ordered feature data have no open reader.

## Next

1. Read cadmpeg's `solidedge.md` (Apache-2.0) for the stream map and the schema-token rule; move the CFB, `PARASOLID` and `PS` header lines to 🟡 once a reader lists the streams.
2. Write a read-only CFB check with `web/src/import/cfb.ts` that lists the root and `PARASOLID` streams of one part, reads `Versions` and `DocVersion2`, and reports the schema token.
3. Use cadmpeg's L2 path (mesh out of the Parasolid partition) as the reference output for a Solid Edge part, and check it against the existing XT mesher in `web/vendor/cadmpeg-xt`.
4. Compare the stream names with SolidEdge.Community.Reader (MIT) to settle the `KEY`, `FILE` and `USFLD_SIZE` roles.
5. Map the schema token to Solid Edge releases from a set of public sample parts, to fill the Versions table.
6. Read `.asm` references (part file names and placements) so an assembly import can at least place its parts.
