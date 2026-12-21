# Timelapse, embeds, Photoshop, branches and plug-ins

Claimed by: worktree-agent-a82e9dba11bc94642
Paths: `web/src/features/timelapse` `web/src/features/embed` `web/src/features/photoshop` `web/src/features/xray` `web/src/features/branches` `web/src/features/landmark` `web/src/features/plugins` `web/src/features/vwplugins` `web/src/features/usdz`
Crates: codecs (1600–1601 GIF), psd, branches, xray, site (landmark shapes).

## Brief

Mostly done. Left: the USDZ export's scene build (per-vertex bounds, normals and UVs on every export) and the plug-in
host's mesh digests. Port USDZ first.

## Items

- [ ] 🟡 **USDZ scene build** — `web/src/features/usdz/model.ts` — usd (sceneMaths: ops 5 and 6) — `web/packages/usd/src/sceneMathsWasm.check.ts` — layerStats (extend), fillGroup, unitNormal and boxUv in Rust (300 made-up scenes, 0 differences; 1.3M triangles TypeScript 121 ms, module 82 ms warm, positions, normals and texture coordinates); unionOf (a few boxes per export) stays TS; per export
- [ ] ⬜ **Plug-in mesh digests** — `web/src/features/plugins/meshes.ts` — — — — hashWords, partDigest, objectDigest, meshDigests over vertex words; per plug-in call; ~80 lines. Left in TypeScript, on purpose: neither psd nor agent fits. hashWords is a two-lane multiply-and-xor hash over a plug-in host's vertex words (the digest of a whole triangle buffer, so it is per object, not per picture), not picture maths or agent building. It belongs next to the format readers' hashing in the shared format crate, which this lane does not edit; the lead decides where it goes
- [x] ✅ **Timelapse GIF** — `web/src/features/timelapse/encode.ts` — codecs 1600–1601 — `web/packages/codecs/src/gifWasm.check.ts` — 100 frames 67 s against gifenc's 235; 225 frames peak 215 MB against 318; byte-identical
- [x] ✅ **Embed turning picture** — `web/src/features/embed/preview.ts` — codecs 1600–1601 — `web/packages/codecs/src/gifWasm.check.ts` — same encoder
- [x] ✅ **Photoshop open and save** — `web/src/features/photoshop/open.ts` — psd — `web/packages/psd/src/psdWasm.check.ts` — palettes are UI
- [x] ✅ **Branches compare and merge** — `web/src/features/branches/compare.ts` — branches — `web/src/features/branches/mergeWasm.check.ts` — merge flow, blame view and requests are UI
- [x] ✅ **X-ray** — `web/src/features/xray/analyse.ts` — xray — `web/src/features/xray/xrayWasm.check.ts` — dialog is UI
- [x] ✅ **Landmark shapes** — `web/src/features/landmark/areas.ts` — site landmarkShapes, stage detailShapes — `web/packages/site/src/landmarkShapesWasm.check.ts` — tree, plant, massing and schedules wrap routed calls
- [ ] ➖ **Plug-in host and sandbox** — `web/src/features/plugins/host.ts` — — — — dispatch, bootstrap, worker, editor, manager
- [ ] ➖ **Workspace plug-ins** — `web/src/features/vwplugins/index.ts` — — — — event loop, runner, tiny pose transforms
- [ ] ➖ **USDZ export dialog** — `web/src/features/usdz/export.ts` — — — — dialog and text
- [ ] 🟡 **Branch units** — `web/src/features/branches/units.ts` — vwx branch_merge (keepOnly) — `web/src/features/branches/mergeWasm.check.ts` — keepOnly is routed (the check compares it with keepOnlyTs); hashSpan is routed too: units.ts's readUnits hashes every unit after its walk in one call (op 1469 hashSpans, vwx branch_merge.rs, which holds the fingerprint now that compare_units.rs uses it), checked by web/src/features/branches/hashSpansWasm.check.ts: 20,022 units of 25 public samples and 4,875 made-up spans compared, 0 differences; the writer's renumber loops (renumberU16 to renumberNames, writeDocument) stay TypeScript; per read and per merge. Found by the 2026-12-21 survey

## Weak points

- Branch units, hashSpan (op 1469): readUnits 241 ms TypeScript against 278 ms with the module on the largest public sample (147,423 records, best of three, warm). The module pays one copy of every record's bytes across per read; the copy is the likely cost, not measured on its own. Kept routed for parity; a lever is to hash in Rust straight from the container bytes, without the copy.

## Notes

branches/units.ts has a line above (the Branch units item).
