# Timelapse, embeds, Photoshop, branches and plug-ins

Claimed by: — (every line ported or judged 2026-12-21; the weak points below are open for an optimise pass)
Paths: `web/src/features/timelapse` `web/src/features/embed` `web/src/features/photoshop` `web/src/features/xray` `web/src/features/branches` `web/src/features/landmark` `web/src/features/plugins` `web/src/features/vwplugins` `web/src/features/usdz`
Crates: codecs (1600–1601 GIF), psd, branches, xray, site (landmark shapes).

## Brief

Mostly done. Left: the USDZ export's scene build (per-vertex bounds, normals and UVs on every export) and the plug-in
host's mesh digests. Port USDZ first.

## Items

- [x] ✅ **USDZ scene build** — `web/src/features/usdz/model.ts` — usd (sceneMaths: ops 5 and 6) — `web/packages/usd/src/sceneMathsWasm.check.ts` — layerStats (extend), fillGroup, unitNormal and boxUv in Rust (300 made-up scenes, 0 differences; 1.3M triangles TypeScript 121 ms, module 82 ms warm, positions, normals and texture coordinates); layerStats's per-layer fold is usd operation 8 `layerBoxes` (`web/packages/usd/src/layerBoxesWasm.check.ts`: 400 scenes, 8,484 numbers against the old Map fold, 0 differences; 200,000 meshes over 50 layers TypeScript 1.7 ms, module 1.6 ms warm), and unionOf is usd operation 7, already routed (`sceneMathsWasm.check.ts`: 500 box lists, 0 differences); nothing in the scene build's maths is left; per export
- [x] ✅ **Plug-in mesh digests** — `web/src/features/plugins/meshes.ts` — psd hashWords (operation 16, `web/packages/psd/rust/src/hash.rs`, `web/packages/psd/src/hash.ts`) — `web/packages/psd/src/hashWasm.check.ts` — the two hashes of a word list are in psd.wasm (600 made-up word lists, both seeds, 0 differences against the old text digest; 4,000,000 words TypeScript 6.5 ms, module 6.9 ms warm); the base-36 text is made in TypeScript. partDigest, objectDigest and meshDigests stay TypeScript: they build the text keys from each object's name, layer and colour, once per object per call. The hash lives in psd, not the format crate, because psd has no dependents: a change rebuilds no other module (the lead's call; move it if format is preferred)
- [x] ✅ **Timelapse GIF** — `web/src/features/timelapse/encode.ts` — codecs 1600–1601 — `web/packages/codecs/src/gifWasm.check.ts` — 100 frames 67 s against gifenc's 235; 225 frames peak 215 MB against 318; byte-identical
- [x] ✅ **Embed turning picture** — `web/src/features/embed/preview.ts` — codecs 1600–1601 — `web/packages/codecs/src/gifWasm.check.ts` — same encoder
- [x] ✅ **Photoshop open and save** — `web/src/features/photoshop/open.ts` — psd — `web/packages/psd/src/psdWasm.check.ts` — palettes are UI
- [x] ✅ **Branches compare and merge** — `web/src/features/branches/compare.ts` — branches — `web/src/features/branches/mergeWasm.check.ts` — merge flow, blame view and requests are UI
- [x] ✅ **X-ray** — `web/src/features/xray/analyse.ts` — xray — `web/src/features/xray/xrayWasm.check.ts` — dialog is UI
- [x] ✅ **Landmark shapes** — `web/src/features/landmark/areas.ts` — site landmarkShapes, stage detailShapes — `web/packages/site/src/landmarkShapesWasm.check.ts` — tree, plant, massing and schedules wrap routed calls
- [ ] ➖ **Plug-in host and sandbox** — `web/src/features/plugins/host.ts` — — — — dispatch, bootstrap, worker, editor, manager
- [ ] ➖ **Workspace plug-ins** — `web/src/features/vwplugins/index.ts` — — — — event loop, runner, tiny pose transforms
- [ ] ➖ **USDZ export dialog** — `web/src/features/usdz/export.ts` — — — — dialog and text
- [x] ✅ **Branch units** — `web/src/features/branches/units.ts` — vwx branch_merge (keepOnly) — `web/src/features/branches/mergeWasm.check.ts` — keepOnly is routed (the check compares it with keepOnlyTs); hashSpan is routed too: units.ts's readUnits hashes every unit after its walk in one call (op 1469 hashSpans, vwx branch_merge.rs, which holds the fingerprint now that compare_units.rs uses it), checked by web/src/features/branches/hashSpansWasm.check.ts: 20,022 units of 25 public samples and 4,875 made-up spans compared, 0 differences; renumberNames is routed too: writeDocument hands the copied records and the map to one call (op 1472 renumberNamesAll, vwx branch_merge.rs renumber_all), checked by web/src/features/branches/renumberAllWasm.check.ts: 2,000 made-up batches of up to 60 records, 0 differences. writeDocument's walk (emitSpan, emitContainer, emitNames, the fresh owners) is routed too (2026-12-21, vwx op 1475 write_document in branch_merge.rs, which is the same Rust writer merge's mergeDocuments uses): the plan's drawings go across as bytes, the module splits each again and writes the same bytes. `web/src/features/branches/writeDocumentWasm.check.ts`: 24 plans from 6 public drawings (identity, keepOnly-style, mixed with another drawing's units, renumber maps and name tables), 0 differences; units.check.ts and mergeWasm.check.ts pass. 2026-12-21 (branch2): the editor's mergeFlow now calls mergeDocuments (vwx op 1462, branch_merge.rs merge_units), so names, unit decisions, lists and the write all run in Rust per merge; the TypeScript body is mergeUnitsTs, the fallback. `web/src/features/branches/mergeWasm.check.ts` (extended: swaps asserted, routed merge equal to the module): 25 public samples, 790 merges (304 with conflicts, 76 settled with choices), 75 keepOnly sets, 102 damaged inputs that threw the same message, 12 handed over, 0 differences. Still TypeScript on purpose: the conflict and summary dialogs (glue, they need the user) and readUnits for compare and blame. Found by the 2026-12-21 survey. Measured 2026-12-21 (hashSpan, the weak point resolved: hashSpans now takes the records in one room and answers one string, 16 hex digits a span, cut in TypeScript; `web/src/features/branches/hashSpansWasm.check.ts`: 20,361 units and 6,825 made-up spans, 0 differences; readUnits on the largest public sample (147,423 records, warm, best of three) TypeScript 218 ms, module 201 ms, was 241 and 278). Measured 2026-12-21 (mergeDocuments, op 1462, as mergeFlow runs it: 53.4 MB sample merged with an edited copy, warm, best of three): mergeUnitsTs 533 ms against 411 module (first call 546 and 429); routed and faster.

## Weak points

- Branch units, renumberNamesAll (op 1472): 20,000 records of 320 bytes, TypeScript loop 5.3 ms, module batch 8.7 ms (measured 2026-12-21, renumberAllWasm.check.ts, copies on both sides, best of three). The records now go into one room of the module, renumbered in place there and read back (was a packed copy out and back, 8.1 ms). Measured parts: writing the records in 0.5 ms, the call with the renumber 0.9 ms (the map's lookups are SipHash HashMap calls in renumber_names, not yet cheaper), reading back 0.7 ms; the rest is the renumber itself. Kept routed; the next lever is a faster map (a keyed table in place of the default hasher).
- Branch units, writeDocument (op 1475): identity write of the largest sampled drawing (9.9 MB, 5,298 records), best of three
  warm: TypeScript 91.2 ms, vwx.wasm 157.0 ms (2026-12-21, writeDocumentWasm.check.ts, 0 differences). Measured: the module's
  snappy compression of 9.9 MB is 92 ms on its own (op 45 on a 9.9 MB buffer), and reading the container 50 ms (op 49), so
  the compression is most of the cost; the TypeScript pays the same compression. The copies were cut (the writer appends each
  record straight into one buffer, without a copy per record or a join; no measured change in time). A CPU profile of the
  identity write of a 54 MB drawing (2026-12-21) puts 51% of the self time in one wasm function, 13%, 12% and 7% in three
  more (the module has no name section, so they are found by index only; the compressor's match loop is the likely one). Kept
  routed for parity; the lever left is the snappy compressor itself (rust/src/snappy.rs, about 107 MB/s), which must stay
  bit-identical.

- Branch units, writeDocument (op 1475): identity write of the largest sampled drawing (9.9 MB, 5,298 records), best of three
  warm: TypeScript 87.6 ms, vwx.wasm 153.3 ms (2026-12-21, writeDocumentWasm.check.ts, 0 differences). Measured: the module's
  snappy compression of 9.9 MB is 92 ms on its own (op 45 on a 9.9 MB buffer), and reading the container 50 ms (op 49), so
  the compression is most of the cost; the TypeScript pays the same compression. The copies were cut (the writer appends each
  record straight into one buffer, without a copy per record or a join; no measured change in time). Kept routed for parity;
  the lever left is the snappy compressor itself (rust/src/snappy.rs, about 107 MB/s), which must stay bit-identical.

## Notes

branches/units.ts has a line above (the Branch units item).
