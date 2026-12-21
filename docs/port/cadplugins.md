# CAD plug-ins (AutoLISP, SketchUp Ruby, Rhino Python)

Claimed by: worktree-agent-aad145639188c9f42 (geomB)
Paths: `web/src/features/cadplugins`
Crates: geom (20 LISP curves, 28 LISP commands), dxf (LISP DXF lists).

## Brief

The LISP curve and command geometry is in Rust. Left: the VLA object model's solid meshing and transform
decomposition, the selection tests (window, crossing, fence), the STRETCH and mesh face loops in the extra commands,
and the guest document's bulge vertices. Start with selection (every pick) and the VLA meshing.

## Items

- [x] ✅ **LISP curves** — `web/src/features/cadplugins/lisp/vla/curves.ts` — geom 20 (2000–2010) — `web/packages/geom/src/lispCurvesWasm.check.ts` — vlax-curve functions, IntersectWith, Offset; batch forms
- [ ] 🟡 **LISP modify commands** — `web/src/features/cadplugins/lisp/builtins/commands/modify.ts` — geom 28 (offsetShape, corner, trimLine, joinChains) — `web/packages/geom/src/lispCommandsWasm.check.ts` — TS left: the offset shape pick (~35 lines), scaleAbout and mirrorAcross (tiny), cornerOf, centreOf
- [ ] 🟡 **LISP draw commands** — `web/src/features/cadplugins/lisp/builtins/commands/draw.ts` — geom 28 (arcWithRadius, arcThrough, ringFaces) — `web/packages/geom/src/lispCommandsWasm.check.ts` — emitCircle and emitArc are small (~20 lines)
- [ ] 🟡 **LISP extra commands** — `web/src/features/cadplugins/lisp/builtins/commands/extra.ts` — geom 28 (hitsOnLine, linePieces) — `web/packages/geom/src/lispCommandsWasm.check.ts` — TS left: edgesOf, pathOf (~55 lines), paramOf, STRETCH window tests, 3DMESH and surface face loops (~100 lines), newLength, quad
- [ ] 🟡 **LISP selection** — `web/src/features/cadplugins/lisp/builtins/selection.ts` — geom 28 hitsOnLine — `web/packages/geom/src/lispCommandsWasm.check.ts` — TS left: inside, touches, inPolygon, segmentsMeet, segmentHitsBox, boxMeetsPolygon (~90 lines) per pick
- [ ] ⬜ **VLA object model meshing** — `web/src/features/cadplugins/lisp/vla/objects.ts` — — — — sphere, cone and cylinder faces, dedupe, ellipse radii, transform decomposition; per object made or read; ~140 lines
- [ ] 🟡 **LISP region selection** — `web/src/features/cadplugins/lisp/builtins/commands/engine.ts` — — — — regionIds, segmentTouches, boxArea, circumcentre, crossLines (a local copy of a geom 28 function); ~70 lines
- [ ] 🟡 **LISP point input** — `web/src/features/cadplugins/lisp/builtins/input.ts` — — — — ocsAxes, ocsToWorld, worldToOcs, parsePointText; per point input; ~40 lines
- [ ] ⬜ **Guest document bulges** — `web/src/features/cadplugins/guestDoc.ts` — — — — bulgedVertices (~50 lines per polyline read), turnAbout
- [ ] ⬜ **SketchUp Ruby geometry** — `web/src/features/cadplugins/ruby/api/10_geom.rb` — — — — mat_mul, mat_inverse, ear_clip run inside the Ruby guest; porting means native host functions; low
- [ ] ➖ **Interpreters, DCL, strings and tables** — `web/src/features/cadplugins/lisp/eval.ts`, `web/src/features/cadplugins/lisp/builtins/strings.ts` — — — — LISP reader, printer, tables, files, lists, DCL dialogs, Ruby VM and UI, library, store

## Weak points

- Single small calls: sideOf over 20,000 calls 10.8 ms in the module against 0.32 in TypeScript (the crossing per call);
  the batch forms (distsToSegments, hitsOnLine) are level or faster.

## Notes

The vendored Rhino Python library (`web/src/features/python/rhino/lib`) also holds geometry maths in guest code; it is
not counted here.
