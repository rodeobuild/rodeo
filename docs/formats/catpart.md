# CATIA (.CATPart, .CATProduct, .model)

Dassault Systèmes' CATIA files. A V5 `.CATPart` is one solid part (B-rep, feature tree, sketches, parameters) and a `.CATProduct` is an assembly that points at parts. Both sit in a nested compound container (V5_CFV2) whose outer header carries a version marker. V4 `.model` files (1993 era) are a different, big-endian binary, and V6 and 3DEXPERIENCE files are ZIPs of XML (`.3dxml`). The formats are closed. Dassault gives the 3DXML documentation to requesters; the V5 layout is known only through clean-room readers. Rodeo reads a `.CATPart` or `.CATProduct` through cadmpeg's `catia` module (WebAssembly, upstream level L3), and the STEP it writes is read by `readStep`. The V4, V6 and drawing formats are not read. Fourteen public V5 parts in two releases are in the version-samples folder (eleven R2019, three R2021). cadmpeg's module reads all fourteen at L3 (the corpus run of `native.check.ts`); the R2019 part `nist_ftc_07` reads as 4 bodies, 3,278 triangles, with cadmpeg's warnings. A read-only probe (`catiaProbe.ts`) proves the outer header, both stream directories and the save release on all fourteen.

| | |
|---|---|
| Kind | program |
| Extensions | `.CATPart`, `.CATProduct`, `.CATDrawing`, `.cgr`, `.model`, `.exp`, `.session`, `.3dxml` |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#catia-catpart-catproduct-model) has the import/export tick for every version |
| Byte notes | the outer header, the two stream directories and the markers are read by `web/packages/mcad/src/catiaProbe.ts`, from cadmpeg's `catia.md` §3.1 to §3.4 and §3.3 (cadmpeg's layout table sits beside the spec in its docs/layouts folder); catpart-parser's `header.md` (see References) is the older note |
| Rodeo code | the package `@rodeo.build/mcad` ([web/packages/mcad](../../web/packages/mcad)), whose `src/info.ts` holds the version rows and how files are told apart (`detect`); the loaders are `web/src/app/cadmpegLoaders.ts`; read: `web/packages/mcad/src/read.ts` (`BY_EXTENSION` for `.catpart` and `.catproduct`, `MODULES.catia`, `WASM.catia`, `sniffOf`: a file that starts `V5_CFV2`); the module `web/vendor/cadmpeg/catia/`; the probe `web/packages/mcad/src/catiaProbe.ts` (read-only, not wired into the import); write: none. Rust (2026-12-09): the sniff before the format's module loads (`sniff.ts`), the CATIA and Solid Edge probes (`catiaProbe.ts`, `solidEdgeProbe.ts`) and the Solid Edge Parasolid stream scan (`read.ts`'s solidEdgeTransmitStreams) are also in `web/packages/mcad/rust` built to `mcad.wasm`, the TypeScript kept as the fallback and a file the module cannot read handed back; the editor does not hand it over (each is under a millisecond either way); Rust since 2026-12-18: `catiaDescriptors` (`mcad.wasm` op 4, `catiaDescriptorsWasm.check.ts`; the TypeScript body is `catiaDescriptorsTs`) |
| Checks | `web/src/import/native.check.ts` (the V5 sniff and the CATIA assembly title; the public R2019 part in the corpus run); `web/packages/mcad/src/catiaProbe.check.ts` (built bytes: outer header, a two-stream inner container, the zero, ordinal and other trailing-word forms, a bad extent sum, two save tuples, a non-CATIA file; `CATIA_SAMPLES=<folder>` walks the public files, one row each). `web/packages/mcad/src/mcadWasm.check.ts` (2026-12-09): 12,430 sniffs, 213 probes and 1,138 transmit scans through mcad.wasm read the same as the TypeScript on the public CAD samples whole, cut in half, cut to 64 bytes and with bytes changed |
| References | [cadmpeg/cadmpeg](https://github.com/cadmpeg/cadmpeg), cadmpeg's `catia.md` (Apache-2.0; Rust reader, L3 for `.CATPart`, variant families and LastSaveVersion; docs CC-BY-4.0). [MadManJohnSmith/catpart-parser](https://github.com/MadManJohnSmith/catpart-parser) (Apache-2.0; Python; V5R15 to V5R32 scope, CNEXTINFOS marker, L1 metadata, L2 mesh, L3 exact B-rep 0 of 1,442 parts). [gcourchinoux/catia-sketch-cpp](https://github.com/gcourchinoux/catia-sketch-cpp) (Apache-2.0; sketch records only). [sghr/iGeo](https://github.com/sghr/iGeo) (LGPL-3.0; reads the main XML out of a 3DXML ZIP). HOOPS Exchange and the Ansys and Altair readers (commercial, V4 readers described in docs only). |
| Test files | public, in `version-samples/catia/` (SOURCES.tsv): fourteen CATParts from NIST's native FTC/CTC CAD zip (`LicenseRef-NIST-PD`; NIST's statement, and cadmpeg's manifest for the one already held). Eleven are CATIA V5-6R2019 (`catia-v5-6r2019/`, release 29, SP3, build 06-20-2019.20.00), three are V5-6R2021 (`catia-v5-6r2021/`, release 31, SP5 or SP6, the `ct5315` set NIST names for CAx-IF). Corpus run of `native.check.ts` (cadmpeg, L3 on all fourteen): `nist_ftc_07` 4 parts, 3,278 triangles; `nist_ctc_01` 776; `nist_ctc_02` 4 (693 warnings); `nist_ftc_06` 1,712 in both releases |
| Last swept | 2026-12-07 against `9e167544` (2026-12-07 sweeps: NIST's native zip gave eleven R2019 and three R2021 parts; GitHub's Guilherme115/Motor-V6 `.CATProduct`/`.CATPart` files have no licence and were not downloaded; holydrone's `.CATPart` files are Git LFS pointers of 131 bytes) |

## Versions

How each version is told apart and what changed in its layout. Import/export ticks stay in docs/VERSIONS.md.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| CATIA V4 `.model` (1993 era) | No public signature; the survey calls it big-endian binary (per a web source, not verified against files). `.exp` and `.session` are its siblings | Unknown: no open reader or layout doc | ⬜ nothing read |
| CATIA V5 R15 to R32 (`.CATPart`, `.CATProduct`) | Outer header bytes 0 to 64 (cadmpeg §3.1; the magic, the two big-endian directory words, FF fill and zero fill, then 8 flag bytes). Inner container signature `V5_CFV2`, its directory at inner + A. The `LastSaveVersion` tuple and `MinimalVersionToRead` name the release. The old note that bytes 24 to 32 carry a version key (catpart-parser) is not borne out: bytes 24 to 55 are zero in all fourteen public files. `CNEXTINFOS` is not inside the 8 KB or 64 KB window that note gave; it sits 75,707 to 198,079 bytes into the file | Layout varies in a few families: the standard nested V5_CFV2, the FBB partial spine, the `E5 0D 03` stream, a zero-entity `a9 03` stream, and float-packed inner-no-FBB (cadmpeg). The public R2019 and R2021 files are all the standard form, as far as the descriptor scan shows (zero trailing words, no FBB or E5 test made) | 🟡 probe reads the outer header, both directories and the save release in 14 of 14 files |
| CATIA V5 with `LastSaveVersion` | `LastSaveVersion` property inside the project-flags FINJPL segment (type `0x01010003`, cadmpeg §3.3): `<Version>`, `<Release>`, `<ServicePack>`, `<BuildDate>`, `<HotFix>` tags, closed by `/<Tag>` (not `</Tag>`). One tuple per file in all fourteen | Gives the exact save release, where the outer marker only gives a range | 🟡 probe reads it in 14 of 14; it finds it by byte search, not by segment (it lies in the `0x01010003` segment in `nist_ftc_07`) |
| CATIA V5 R2019 (`V5-6R2019`, release 29) | `LastSaveVersion` 5 / 29 / SP3 / `06-20-2019.20.00` / hot fix 0; `MinimalVersionToRead` `CATIAV5R29`; `CATBuildLevel` the same date | Not measured against an earlier release (no public R15 to R28 file was found) | 🟡 probe on 11 files; cadmpeg reads all eleven at L3 (corpus run), `nist_ftc_07`: 4 parts, 3,278 triangles; `nist_ctc_02` reads as 4 triangles with 693 warnings, so L3 does not mean the whole solid |
| CATIA V5 R2021 (`V5-6R2021`, release 31) | `LastSaveVersion` 5 / 31 / SP5 / `02-25-2022.22.30` (`ftc_06`, `ftc_11`) or SP6 / `04-08-2022.22.30` (`ftc_10`); `MinimalVersionToRead` `CATIAV5R31` | Inner directory is the same shape (A from 20,552 to 387,820 bytes past the magic; B 2,702 or 2,724); the release number moves 29 to 31 | 🟡 probe reads it in 3 of 3 files; cadmpeg reads all three at L3 (corpus run: 1, 2 and 1 parts, 678 to 3,686 triangles) |
| CATIA V5 after R32 | Not measured: no public R32 or later file found | Unknown | ⬜ nothing read |
| CATIA V6 and 3DEXPERIENCE (`.3dxml`) | A ZIP whose main member is XML. Version attributes not checked | Whole format changes from binary V5 to XML inside a ZIP | ⬜ nothing read |
| `.CATDrawing` (V5) | Presumed `V5_CFV2` container; not checked | Drawing sheets and views; no open reader | ⬜ nothing read |
| `.cgr` (CGR) | Not documented in sources read | Tessellated visualisation of a part or product, separate from the solid | ⬜ nothing read |

## Ledger

Every part of the file, from the outside in. Nothing is read by Rodeo's import except the sniff; the probe reads the rest, and its marks say what it proves on the fourteen public files.

### V5 outer container and header

Code: `web/packages/mcad/src/catiaProbe.ts` (`probeCatia`, `catiaDescriptors`); the sniff is in `native.ts`. `web/packages/codecs/src/cfb.ts` reads a standard OLE/CFB file, which is not the same as the V5_CFV2 container; check the signature before reuse.

- [ ] 🟡 **Magic `V5_CFV2\0` (bytes 0 to 7)** — V5 — Rodeo: reads (sniff) — the magic opens all fourteen public files; cadmpeg §3.1
- [ ] 🟡 **Directory offset and length (bytes 8 to 15, u32 big-endian)** — V5 — Rodeo: — — offset + length equals the file size in 14 of 14; the directory at that offset opens with `CATIA_V5 CB0001` and holds `CB__END` (probe); cadmpeg §3.1
- [ ] 🟡 **Fill bytes (bytes 16 to 55)** — V5 — Rodeo: — — bytes 16 to 23 are `FF`, bytes 24 to 55 are zero, in 14 of 14 files (probe); the old 'version key in bytes 24 to 32' note is refuted for these files
- [ ] 🟠 **Flag bytes (bytes 56 to 63)** — V5 — Rodeo: — — raw; `00 00 00 02 5f 0d 0a 00` in all 14 public files; cadmpeg says they are not constant; meaning not known
- [ ] 🟡 **`V5_CFV2` inner container header (magic, A, B)** — V5 — Rodeo: — — the first magic after byte 8 (at 1,116,448 in `nist_ftc_07`); A (u32 BE at +8) gives the directory at inner + A; the directory title and `CB__END` are found there in 14 of 14 (probe); cadmpeg §3.2
- [ ] 🟠 **`CNEXTINFOS` version marker** — V5 — Rodeo: — — found at 75,707 to 198,079 bytes in all 14 files, not in the first 8 KB or 64 KB as the old note said; in `nist_ftc_07` it lies before the first FINJPL marker (so no segment), inside the stream-block name `NOTHING-CNEXTINFOS-UpdateVersion-StreamBlock`; its role is not stated in cadmpeg's notes
- [ ] 🟡 **Container directory (streams)** — V5 — Rodeo: — — standard descriptors found by the cadmpeg §3.4 self-consistency scan: 57 outer and 12 inner descriptors in `nist_ftc_07`; inner names MAIN, Describe, MainDataStream, Header, SceneGraph, SurfacicReps; outer names Data, ProjectHeader, Project, TimeStamp, CATPropertySets, CATStorageProperty, `Cont_` and others; trailing words all zero in the 14 files (the ordinal form is not seen); the legacy name form (name at ds+0x10) is not read; one name is a dot and 32 hex digits, and `Describe`, `Header` and `MainDataStream` repeat (the rule keeps the largest `MainDataStream`), none explained
- [ ] ⬜ **`FBB` partial spine** — V5 variant — Rodeo: — — a spine that appears in some files instead of the standard nesting (cadmpeg variant family); not classified by the probe
- [ ] ⬜ **`E5 0D 03` stream** — V5 variant — Rodeo: — — a stream marked by these bytes in some files; role not stated; not classified by the probe
- [ ] ⬜ **Zero-entity `a9 03` stream** — V5 variant — Rodeo: — — stream with no entities, marked `a9 03`; not classified by the probe
- [ ] ⬜ **Float-packed inner, no FBB** — V5 variant — Rodeo: — — inner data stored as packed floats with no FBB spine (cadmpeg); not classified by the probe
- [ ] 🟡 **`LastSaveVersion` property (exact save release)** — V5 — Rodeo: — — tags Version, Release, ServicePack, BuildDate, HotFix, closed `/<Tag>`; one distinct tuple per file, so each file has a governing save version; R29 SP3 for 11 files, R31 SP5 or SP6 for 3 (probe); cadmpeg §3.3 places it in the project-flags segment
- [ ] 🟡 **`MinimalVersionToRead` and `CATBuildLevel`** — V5 — Rodeo: — — `CATIAV5R29` or `CATIAV5R31` after `MinimalVersionToRead`, and the build date after `CATBuildLevel`, in all 14 files (probe); the release number matches NIST's folder names
- [ ] 🟠 **FINJPL segment markers** — V5 — Rodeo: — — `FINJPL  ` (two spaces) then a u32 BE type; 14 to 16 per file; types seen: `0x01010001`, `0x8c`, `0x8e`, `0x4d110000`, `0x01010003` (project flags, cadmpeg §3.3), `0x47e`; only `0x01010003` is named in cadmpeg's notes

### V5 part and product data

Code: none yet.

- [ ] ⬜ **Feature tree (parts and features)** — V5 — Rodeo: — — the ordered feature list (pads, pockets, fillets, patterns); parameters and their links are not decoded
- [ ] ⬜ **Parameters and relations** — V5 — Rodeo: — — named parameters, formulas and relations between features
- [ ] ⬜ **Sketches and constraints** — V5 — Rodeo: — — sketch geometry (lines, arcs, splines) and constraints; gcourchinoux/catia-sketch-cpp has sketch record notes only
- [ ] ⬜ **B-rep solids and faces (exact geometry)** — V5 — Rodeo: — — catpart-parser gets exact B-rep for 0 of 1,442 parts (it fits quadrics from tessellation); cadmpeg reaches L3 for `.CATPart`
- [ ] ⬜ **Mesh (tessellation stored with the part)** — V5 — Rodeo: — — catpart-parser's L2 path reads mesh at 90.44% on its dev set
- [ ] ⬜ **Product structure (instances, occurrences, placements)** — V5 — Rodeo: — — `.CATProduct` links to parts and places them with transforms; not read
- [ ] ⬜ **Material and colour attributes** — V5 — Rodeo: — — colour and material per body or face; not decoded
- [ ] ⬜ **Metadata (part number, description, author)** — V5 — Rodeo: — — catpart-parser's L1 metadata covers 99.66% of its dev set
- [ ] ⬜ **Assembly constraints** — V5 — Rodeo: — — mates and constraints between product occurrences; not read
- [ ] ⬜ **Preview image (thumbnail)** — V5 — Rodeo: — — cadmpeg §3.3 puts a JPEG (`ff d8` to `ff d9`) in the project-flags segment; the probe does not look for it yet

### V4 `.model`, `.exp`, `.session`

Code: none yet.

- [ ] ⬜ **V4 file header and byte order** — V4 — Rodeo: — — big-endian binary per a web source; no public signature
- [ ] ⬜ **V4 geometry records (surfaces, curves, solids)** — V4 — Rodeo: — — no open reader; HOOPS Exchange and Ansys read V4 commercially
- [ ] ⬜ **V4 assembly and session records** — V4 — Rodeo: — — `.exp` and `.session` are V4 siblings; not read

### V6 and 3DEXPERIENCE (`.3dxml`)

Code: none yet.

- [ ] ⬜ **3DXML ZIP container** — V6 onward — Rodeo: — — a ZIP with the main XML member (sghr/iGeo reads it by path)
- [ ] ⬜ **3DXML main XML (product structure, reps, geometry)** — V6 onward — Rodeo: — — XML schema not read; Dassault provides documentation to requesters
- [ ] ⬜ **3DXML version attributes** — V6 onward — Rodeo: — — not checked; no maintained reader

### Drawings and graphical representations

Code: none yet.

- [ ] ⬜ **`.CATDrawing` sheets and views** — V5 — Rodeo: — — no open reader found; container presumed V5_CFV2
- [ ] ⬜ **`.cgr` tessellated representation** — V5 — Rodeo: — — container not documented in sources read; eDrawings, CAD Exchanger and Glovius read it with closed code

## Open questions

- The V4 byte order and signature are not confirmed against files; the big-endian claim is from a web source.
- Which V5 variant families (`FBB`, `E5 0D 03`, `a9 03`, float-packed) occur in which releases is not mapped. All fourteen public files show zero trailing words in their standard descriptors; the probe does not yet classify them.
- The old note's 'version key in bytes 24 to 32' (catpart-parser `header.md`) is not borne out: those bytes are zero in all fourteen public files. Its source has not been re-read against these files.
- The old `CNEXTINFOS` window (8 KB, then 64 KB) is not borne out: the marker is 75 KB to 198 KB into the fourteen files.
- Bytes 56 to 63 are the same in all fourteen files, `00 00 00 02 5f 0d 0a 00`; cadmpeg says the field is not constant in its corpus; the 14 public files here agree with each other. What it encodes is not known.
- The probe's descriptor names show a dot and 32 hex digits, `Cont_` names, and repeated `Describe`, `Header` and `MainDataStream` entries. Whether the repeats are real streams or artefacts of the scan is not settled.
- Which FINJPL type words beyond `0x01010003` name what is not stated in cadmpeg's §3.3.
- catpart-parser stops at R32; no public file of R32 or later was found, so R31 (2022 builds) is the newest here.
- Exact B-rep is 0 of 1,442 parts in catpart-parser, because it fits quadrics from tessellation; how cadmpeg reaches L3 is not described in this survey.
- What the `E5 0D 03` and `a9 03` streams hold is not stated in any source read.
- The `.cgr` and `.CATDrawing` containers are not checked.
- cadmpeg reads all fourteen public files at L3, but `nist_ctc_02` comes out as 4 triangles with 693 warnings and `nist_ctc_01` with 84; whether the reader drops most of those parts' faces is not known.

## Next

1. Classify each of the fourteen public files by variant family (cadmpeg `catia.md` §8 to §11, and the FBB and E5 signatures in §3.4 and §5), so the four variant lines get evidence or a 'not in public files' note.
2. Check the R2019 `nist_ctc_02` read (4 triangles, 693 warnings from cadmpeg) against the NIST model's PMI and faces, to see whether L3 drops most of that part.
3. Find the meaning of the non-`0x01010003` FINJPL type words (`0x01010001`, `0x8c`, `0x8e`, `0x4d110000`, `0x47e`) from cadmpeg §3.3 and the segment bodies.
4. Test the preview JPEG (project-flags segment, `ff d8` to `ff d9`) against the R2019 part's preview, and add it to the probe.
5. Decode the `CNEXTINFOS` stream block's name in cadmpeg's notes, so its line can move past 🟠.
6. Find a public V5 file of R32 or later, and a licensed `.CATProduct` with its `.CATPart` links, so the product structure line can be probed; and a V4 `.model` sample for the V4 header.
