# CATIA (.CATPart, .CATProduct, .model)

Dassault Systèmes' CATIA files. A V5 `.CATPart` is one solid part (B-rep, feature tree, sketches, parameters) and a `.CATProduct` is an assembly that points at parts. Both sit in a nested compound container (V5_CFV2) whose outer header carries a version marker. V4 `.model` files (1993 era) are a different, big-endian binary, and V6 and 3DEXPERIENCE files are ZIPs of XML (`.3dxml`). The formats are closed. Dassault gives the 3DXML documentation to requesters; the V5 layout is known only through clean-room readers. Rodeo reads a `.CATPart` or `.CATProduct` through cadmpeg's `catia` module (WebAssembly, upstream level L3), and the STEP it writes is read by `readStep`. The V4, V6 and drawing formats are not read. The one public V5 part in the version-samples folder (R2019, a NIST PMI model) reads as 4 bodies, 3,278 triangles, with cadmpeg's warnings.

| | |
|---|---|
| Kind | program |
| Extensions | `.CATPart`, `.CATProduct`, `.CATDrawing`, `.cgr`, `.model`, `.exp`, `.session`, `.3dxml` |
| Versions | [docs/VERSIONS.md](../VERSIONS.md#catia-catpart-catproduct-model) has the import/export tick for every version |
| Byte notes | none yet; V5 header notes are in catpart-parser's `header.md` and cadmpeg's `catia.md` (see References) |
| Rodeo code | read: `web/src/import/native.ts` (`BY_EXTENSION` for `.catpart` and `.catproduct`, `MODULES.catia`, `WASM.catia`, `sniffOf`: a file that starts `V5_CFV2`); the module `web/vendor/cadmpeg/catia/`; write: none |
| Checks | `web/src/import/native.check.ts` (the V5 sniff and the CATIA assembly title; the public R2019 part in the corpus run) |
| References | [cadmpeg/cadmpeg](https://github.com/cadmpeg/cadmpeg), cadmpeg's `catia.md` (Apache-2.0; Rust reader, L3 for `.CATPart`, variant families and LastSaveVersion; docs CC-BY-4.0). [MadManJohnSmith/catpart-parser](https://github.com/MadManJohnSmith/catpart-parser) (Apache-2.0; Python; V5R15 to V5R32 scope, CNEXTINFOS marker, L1 metadata, L2 mesh, L3 exact B-rep 0 of 1,442 parts). [gcourchinoux/catia-sketch-cpp](https://github.com/gcourchinoux/catia-sketch-cpp) (Apache-2.0; sketch records only). [sghr/iGeo](https://github.com/sghr/iGeo) (LGPL-3.0; reads the main XML out of a 3DXML ZIP). HOOPS Exchange and the Ansys and Altair readers (commercial, V4 readers described in docs only). |
| Test files | public: `catia-v5-6r2019/nist_ftc_07_asme1_rd_ct5290_ra.CATPart` (NIST PMI, cadmpeg's corpus at 98f2ce90, `LicenseRef-NIST-PD` per its SOURCES.tsv row): 4 parts, 3,278 triangles, L3 |
| Last swept | 2026-12-07 against `239e787d` (2026-12-07 sweep: no new CATIA file; GitHub's Guilherme115/Motor-V6 `Assembly_Caixa_de_Marcha.CATProduct` has no licence and was not downloaded) |

## Versions

How each version is told apart and what changed in its layout. Import/export ticks stay in docs/VERSIONS.md.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| CATIA V4 `.model` (1993 era) | No public signature; the survey calls it big-endian binary (per a web source, not verified against files). `.exp` and `.session` are its siblings | Unknown: no open reader or layout doc | ⬜ nothing read |
| CATIA V5 R15 to R32 (`.CATPart`, `.CATProduct`) | `CNEXTINFOS` marker in an 8 KB window of the header (64 KB fallback). Outer header bytes 0 to 32 (bytes 24 to 32 in `catpart.header`). Inner container signature `V5_CFV2` | Layout varies in a few families: the standard nested V5_CFV2, the FBB partial spine, the `E5 0D 03` stream, a zero-entity `a9 03` stream, and float-packed inner-no-FBB (cadmpeg) | ⬜ nothing read |
| CATIA V5 with `LastSaveVersion` | `SummaryInformation` property `LastSaveVersion`: `<Version>`, `<Release>`, `<ServicePack>`, `<BuildDate>`, `<HotFix>` tags. Written by all V5 releases that write the summary | Gives the exact save release, where the outer marker only gives a range | ⬜ nothing read |
| CATIA V5 after R32 | Not measured. catpart-parser's corpus stops at R32 | Unknown | ⬜ nothing read |
| CATIA V5 R2019 (one public part) | `V5_CFV2` sniff in `sniffOf`; the release is the corpus folder name (`catia-v5-6r2019`), not checked in the file | Not measured against other releases | 🟡 read by cadmpeg, L3: 4 parts, 3,278 triangles |
| CATIA V6 and 3DEXPERIENCE (`.3dxml`) | A ZIP whose main member is XML. Version attributes not checked | Whole format changes from binary V5 to XML inside a ZIP | ⬜ nothing read |
| `.CATDrawing` (V5) | Presumed `V5_CFV2` container; not checked | Drawing sheets and views; no open reader | ⬜ nothing read |
| `.cgr` (CGR) | Not documented in sources read | Tessellated visualisation of a part or product, separate from the solid | ⬜ nothing read |

## Ledger

Every part of the file, from the outside in. Nothing is read by Rodeo, so every line is ⬜.

### V5 outer container and header

Code: none yet. `web/src/import/cfb.ts` reads a standard OLE/CFB file, which is not the same as the V5_CFV2 container; check the signature before reuse.

- [ ] ⬜ **Outer header (bytes 0 to 32)** — V5 — Rodeo: — — 32-byte header; bytes 24 to 32 carry part of the version key (catpart-parser `header.md`)
- [ ] ⬜ **`V5_CFV2` nested container signature** — V5 — Rodeo: — — the inner container; null-terminated signature string; cadmpeg reads the standard nested form
- [ ] ⬜ **`CNEXTINFOS` version marker** — V5 — Rodeo: — — found in an 8 KB window of the header (64 KB fallback); catpart.version reads it
- [ ] ⬜ **Container directory (streams)** — V5 — Rodeo: — — the stream table of the container; layout per cadmpeg `catia.md`, not read here
- [ ] ⬜ **`FBB` partial spine** — V5 variant — Rodeo: — — a spine that appears in some files instead of the standard nesting (cadmpeg variant family)
- [ ] ⬜ **`E5 0D 03` stream** — V5 variant — Rodeo: — — a stream marked by these bytes in some files; role not stated
- [ ] ⬜ **Zero-entity `a9 03` stream** — V5 variant — Rodeo: — — stream with no entities, marked `a9 03`
- [ ] ⬜ **Float-packed inner, no FBB** — V5 variant — Rodeo: — — inner data stored as packed floats with no FBB spine (cadmpeg)
- [ ] ⬜ **`SummaryInformation` `LastSaveVersion`** — V5 — Rodeo: — — exact save version: Version, Release, ServicePack, BuildDate, HotFix tags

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
- [ ] ⬜ **Preview image (thumbnail)** — V5 — Rodeo: — — image stored in the file, not read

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
- Which V5 variant families (`FBB`, `E5 0D 03`, `a9 03`, float-packed) occur in which releases is not mapped.
- catpart-parser stops at R32; no source covers V5 releases after R32 or the 2020s files.
- Exact B-rep is 0 of 1,442 parts in catpart-parser, because it fits quadrics from tessellation; how cadmpeg reaches L3 is not described in this survey.
- What the `E5 0D 03` and `a9 03` streams hold is not stated in any source read.
- The `.cgr` and `.CATDrawing` containers are not checked.

## Next

1. Read cadmpeg's `catia.md` (Apache-2.0) for the nested V5_CFV2 container and the five variant families; that is the source for the container and variant lines.
2. Read catpart-parser's docs/format folder (Apache-2.0) for the outer header bytes 0 to 32, the `CNEXTINFOS` marker and the R15 to R32 version scope, to fill the version column.
3. Use cadmpeg's L3 B-rep output on a public V5 part as the reference for the exact-geometry lines, since catpart-parser gets none exact.
4. Decode the `LastSaveVersion` summary property to give each V5 file its exact save release, and extend the version table past R32 from real files.
5. Read the product structure of a `.CATProduct` (occurrences and placements) with catpart-parser's L1 metadata path, so an assembly import can at least list its parts.
6. Start the V4 `.model` header from a public V4 sample: no open reader exists, so the first job is the signature and byte order.
