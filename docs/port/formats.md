# File formats (readers and writers)

Claimed by: worktree-agent-ae1b254569ecf543d
Paths: `web/packages`
Crates: every format package has its own crate (`npx tsx scripts/rust.ts check` lists them: 79 modules).

## Brief

The format side is mostly in Rust: every format package has a module built from its crate, and an audit of the 383
public functions found 247 routed, 68 with checked Rust that isn't used (most measured slower) and 68 TypeScript only,
nearly all third-party engine work. What's left that pays is the Vectorworks model work on open, import and save (the
lines below, from the profile of the editor's flows). Function by function detail: [RUST-COVERAGE.md](../../web/packages/RUST-COVERAGE.md);
byte by byte decoding: [docs/formats/](../formats/README.md). Paths here are package code, so the unsurveyed count
doesn't apply.

## Items

- [ ] ⬜ **Records attached on import** — `web/packages/vwx/src/edit.ts` — — — — attachRecords: 58 ms of an 18 MB IFC import (the profile's 4th TypeScript hot spot); no Rust yet; flat answer for the records
- [ ] ⬜ **Record type lookups** — `web/packages/vwx/src/records.ts` — — — — `get type`: 56 ms over six flows; a flat type array built once in the held model and read by index
- [ ] 🟠 **Model walk** — `web/packages/vwx/src/model.ts` — vwx `web/packages/vwx/rust/src/model_tree.rs` — — — `visit`: 51 ms on DWG, IFC, open and SKP; the Rust walk exists but the editor doesn't route it
- [ ] 🟠 **Object index** — `web/packages/vwx/src/objectIndex.ts` — vwx `web/packages/vwx/rust/src/model_index.rs` (op 1092) — — — 50 ms on DWG, IFC and open; built in Rust for the PDF warm-up only
- [ ] ⬜ **Record splicing** — `web/packages/vwx/src/model.ts` — — — — splicedRecs: 44 ms over four flows; a flat splice on a Vec of records
- [ ] ⬜ **Object info** — `web/packages/vwx/src/model.ts` — — — — info_: 41 ms over five flows; port, or cache per object in the held model
- [ ] 🟠 **Export PDF** — `web/packages/pdf/src/index.ts` — vwx op 1113 (held copy) — `web/packages/pdf/src/pdfHeldExport.check.ts` — routed once the dialog's warm-up has run; the cold total (warm-up plus first export) still loses at 100 and at 100,000+ objects; a typed PDF index is the lever
- [ ] 🟠 **PDF layers page** — `web/packages/pdf/src/index.ts` — vwx op 1116 — `web/packages/pdf/src/layersPageHeld.check.ts` — same warm-up story as Export PDF
- [ ] 🟠 **Rust kept for checks only** — `web/packages/RUST-COVERAGE.md` — 68 functions — — — checked to the bit and measured slower than the TypeScript (allplan, citygml, rvt, shapefile, worksheet and others); their rows give the numbers; revisit once the crossings are cheaper
- [ ] ➖ **Third-party engines** — `web/packages/RUST-COVERAGE.md` — — — — rhino3dm, web-ifc, OpenCascade (STEP, IGES, BREP, ACIS, FCStd), cadmpeg, openskp, cadkit (DGN V8), rvt-rs, laz-perf; the packages' own steps around them are routed where it pays
- [x] ✅ **Format modules** — `web/packages/RUST.md` — 79 modules — `web/packages/vwx/src/vwxEditWasm.check.ts` — every format package reads and writes through its module, each with its own `*Wasm.check.ts`; 247 of 383 public functions routed

## Weak points

- Vectorworks open of a 50 MB file: 560 ms wall, 267 of it TypeScript, 109 in the module (2026-12-15 profile in
  RUST-COVERAGE.md); the hot spots above are most of the TypeScript.
- Export PDF and DXF: the first export on a fresh page waits for the dialog's warm-up (the held copy and object index,
  70 to 112 ms on a 50 MB drawing).

## Notes

The Vectorworks and Archicad decoders move slice by slice in [docs/formats/vwx.md](../formats/vwx.md) and
[docs/formats/pln.md](../formats/pln.md).
