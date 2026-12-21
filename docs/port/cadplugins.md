# CAD plug-ins (AutoLISP, SketchUp Ruby, Rhino Python)

Claimed by: — (every line ported or judged 2026-12-21; the weak points below are open for an optimise pass)
Paths: `web/src/features/cadplugins`
Crates: geom (20 LISP curves, 28 LISP commands, 61 LISP selection, 62 LISP point input, 63 LISP regions and circumcentre, 64 guest bulges), dxf (LISP DXF lists).

## Brief

The LISP curve and command geometry is in Rust. Left: the VLA object model's solid meshing and transform
decomposition, the selection tests (window, crossing, fence), the STRETCH and mesh face loops in the extra commands,
and the guest document's bulge vertices. Start with selection (every pick) and the VLA meshing.

## Items

- [x] ✅ **LISP curves** — `web/src/features/cadplugins/lisp/vla/curves.ts` — geom 20 (2000–2010) — `web/packages/geom/src/lispCurvesWasm.check.ts` — vlax-curve functions, IntersectWith, Offset; batch forms
- [x] ✅ **LISP modify commands** — `web/src/features/cadplugins/lisp/builtins/commands/modify.ts` — geom 28 (offsetShape, corner, trimLine, joinChains) — `web/packages/geom/src/lispCommandsWasm.check.ts` — ➖ the offset shape pick (modify.ts:191–215: shapeOfEnt reads an entity's fields and offsetShape maps the routed offset's answer back onto a new object; the offset maths is geom 28's offsetShape, routed); ➖ scaleAbout and mirrorAcross (one affine from a few multiplies, once per command: a host call costs more), ➖ centreOf (a min and max over the selection's bounds, once per command), cornerOf (builds the two lines' objects around the routed corner; object glue)
- [x] ✅ **LISP draw commands** — `web/src/features/cadplugins/lisp/builtins/commands/draw.ts` — geom 28 (arcWithRadius, arcThrough, ringFaces) — `web/packages/geom/src/lispCommandsWasm.check.ts` — ➖ emitCircle and emitArc: they only pass the routed numbers to cx.emit (no arithmetic); the offset shape pick and the tests remain TS; ➖ POLYGON's vertex loop (draw.ts: one cos and sin per side, once per command) and ELLIPSE's semi-minor (a few sums with the point's offset) stay TypeScript: a call costs more than the sums, and the arcs and rings they feed are routed
- [x] ✅ **LISP extra commands** — `web/src/features/cadplugins/lisp/builtins/commands/extra.ts` — geom 28 (hitsOnLine, linePieces) — `web/packages/geom/src/lispCommandsWasm.check.ts` — TS left: ➖ edgesOf, pathOf, paramOf (entity-shaped object reads, once per command: object glue), ➖ newLength (three branches), ➖ quad (a flatten), ➖ the 3DMESH face loop (an index walk over the M × N grid the user has picked point by point: a few adds per face), STRETCH window tests (their box tests are the routed 61 calls; the glue remains); ➖ 3DMESH's face walk (extra.ts: an index walk and copies of the picked corners, a few adds per face, object glue) stays TypeScript
- [x] ✅ **LISP selection** — `web/src/features/cadplugins/lisp/builtins/selection.ts` — geom 61 (ops 6101 windowInside, 6102 windowTouches, 6103 polygonEncloses, 6104 polygonCrosses, 6105 fenceHits; `web/packages/geom/src/lispSelect.ts`) — `web/packages/geom/src/lispSelectWasm.check.ts` — W, C, WP, CP and F: one batch of box flags per pick; the point pick (PT, one box) and the filter lists stay TypeScript
- [x] ✅ **VLA object model meshing** — `web/src/features/cadplugins/lisp/vla/objects.ts` — geom 65 (vla_mesh.rs: 6501 sphereFaces, 6502 cylinderFaces, the dedupe inside both; `web/packages/geom/src/vlaMesh.ts`) — `web/packages/geom/src/vlaMeshWasm.check.ts` (2,000 spheres and 2,000 cylinders or cones, 0 differences; 2,000 spheres TS 137 ms, module 77 ms; 2,000 cylinders TS 10.7 ms, module 9.1 ms) — ➖ the leftovers, read in full this time, each with a reason: the ellipse radii (objects.ts:480: one hypot of the major axis, one ratio and an atan2 per ellipse made) and the transform decomposition (objects.ts:741–774: six products per call, per object transformed, with the 4 by 4 read) are a few sums per object, where a crossing costs more than the work
- [x] ✅ **LISP region selection** — `web/src/features/cadplugins/lisp/builtins/commands/engine.ts` — geom 63 (op 6301 regionFlags, op 6302 circumcentre; `web/packages/geom/src/lispRegion.ts`) — `web/packages/geom/src/lispRegionWasm.check.ts` — regionIds and segmentTouches now call regionFlags; circumcentre moved to lispRegion.ts (draw.ts imports it). Left in engine.ts: boxArea (the pick's nearest-box sort, one line) and crossLines (no caller in src; dead code, not ported)
- [x] ✅ **LISP point input** — `web/src/features/cadplugins/lisp/builtins/input.ts` — geom 62 (op 6201 transPoint: ocsAxes, ocsToWorld, worldToOcs) — `web/packages/geom/src/lispInputWasm.check.ts` — TS left: parsePointText (the typed point text, a regex parse of words; stays TypeScript as string work). Closed: the only TypeScript left is that string parse (➖), no maths
- [x] ✅ **Guest document bulges** — `web/src/features/cadplugins/guestDoc.ts` — geom 64 (op 6401 bulgedVertices; `web/packages/geom/src/guestBulge.ts`) — `web/packages/geom/src/guestBulgeWasm.check.ts` — bulgedVertices; turnAbout stays TypeScript (a 2D affine from one angle, used once per turned object, not worth a call)
- [ ] ➖ **SketchUp Ruby geometry** — `web/src/features/cadplugins/ruby/api/10_geom.rb` — — — — mat_mul, mat_inverse, ear_clip run inside the Ruby guest; not ported: they are Ruby code the guest interpreter runs, and moving them means a host call from the Ruby VM for every matrix product or triangle, which costs more than the Ruby body on the small matrices and faces it handles; the ear clip runs once per face on import, not per pointer move
- [ ] ➖ **Interpreters, DCL, strings and tables** — `web/src/features/cadplugins/lisp/eval.ts`, `web/src/features/cadplugins/lisp/builtins/strings.ts` — — — — LISP reader, printer, tables, files, lists, DCL dialogs, Ruby VM and UI, library, store

## Weak points

- Single small calls: sideOf over 20,000 calls 10.8 ms in the module against 0.32 in TypeScript (the crossing per call);
  the batch forms (distsToSegments, hitsOnLine) are level or faster.
- LISP selection, one batch over 20,000 boxes (best of three, warm): window (W) TypeScript 0.29 ms, module 0.67 ms;
  crossing (C) 0.32 ms against 0.66 ms (the copy of the boxes in is the cost); polygon (WP) 1.40 ms against 1.11 ms;
  polygon crossing (CP) 16.06 ms against 4.68 ms; fence (F) 9.40 ms against 3.52 ms. The window modes are slower on the
  module at this size; they stay one call per pick.
- Guest bulges (bulgedVertices, op 6401): one 2,000-vertex polyline, TypeScript 0.219 ms against module 0.291 ms; the copy
  of the points and bulges in and the points out costs about what the few multiplies per edge save.
- LISP point input (TRANS, op 6201): one point, 20,000 calls, TypeScript 9.02 ms against module 21.93 ms. Each call copies
  the point and two normals in and the answer out for a few multiplies, so the single call is slower on the module; it is
  one call per typed point, so the cost is small in use.
- LISP region selection, one batch over 20,000 boxes: window TypeScript 0.85 ms, module 0.76 ms; crossing 0.78 ms against
  0.72 ms; fence (a 6-point fence) 30.53 ms against 1.39 ms. circumcentre is a single call, as TRANS is.

## Notes

The vendored Rhino Python library (`web/src/features/python/rhino/lib`) also holds geometry maths in guest code; it is
not counted here.
