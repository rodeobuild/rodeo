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
- [x] ✅ **LISP draw commands** — `web/src/features/cadplugins/lisp/builtins/commands/draw.ts` — geom 28 (arcWithRadius, arcThrough, ringFaces) — `web/packages/geom/src/lispCommandsWasm.check.ts` — ➖ emitCircle and emitArc: they only pass the routed numbers to cx.emit (no arithmetic); the offset shape pick and the tests remain TS; ➖ POLYGON's vertex loop (draw.ts: one cos and sin per side, once per command) and ELLIPSE's semi-minor (a few sums with the point's offset) stay TypeScript: a call costs more than the sums, and the arcs and rings they feed are routed Measured 2026-12-21: sideOf (geom 28 op 2800) is on the fast lane: 20,000 calls, module 0.41 to 0.53 ms against 0.35 to 0.41 ms TypeScript (was 10.8 ms); strict check, 0 failures.
- [x] ✅ **LISP extra commands** — `web/src/features/cadplugins/lisp/builtins/commands/extra.ts` — geom 28 (hitsOnLine, linePieces) — `web/packages/geom/src/lispCommandsWasm.check.ts` — TS left: ➖ edgesOf, pathOf, paramOf (entity-shaped object reads, once per command: object glue), ➖ newLength (three branches), ➖ quad (a flatten), ➖ the 3DMESH face loop (an index walk over the M × N grid the user has picked point by point: a few adds per face), STRETCH window tests (their box tests are the routed 61 calls; the glue remains); ➖ 3DMESH's face walk (extra.ts: an index walk and copies of the picked corners, a few adds per face, object glue) stays TypeScript
- [x] ✅ **LISP selection** — `web/src/features/cadplugins/lisp/builtins/selection.ts` — geom 61 (ops 6101 windowInside, 6102 windowTouches, 6103 polygonEncloses, 6104 polygonCrosses, 6105 fenceHits; `web/packages/geom/src/lispSelect.ts`) — `web/packages/geom/src/lispSelectWasm.check.ts` — W, C, WP, CP and F: one batch of box flags per pick; the point pick (PT, one box) and the filter lists stay TypeScript
- [x] ✅ **VLA object model meshing** — `web/src/features/cadplugins/lisp/vla/objects.ts` — geom 65 (vla_mesh.rs: 6501 sphereFaces, 6502 cylinderFaces, the dedupe inside both; `web/packages/geom/src/vlaMesh.ts`) — `web/packages/geom/src/vlaMeshWasm.check.ts` (2,000 spheres and 2,000 cylinders or cones, 0 differences; 2,000 spheres TS 137 ms, module 77 ms; 2,000 cylinders TS 10.7 ms, module 9.1 ms) — ➖ the leftovers, read in full this time, each with a reason: the ellipse radii (objects.ts:480: one hypot of the major axis, one ratio and an atan2 per ellipse made) and the transform decomposition (objects.ts:741–774: six products per call, per object transformed, with the 4 by 4 read) are a few sums per object, where a crossing costs more than the work
- [x] ✅ **LISP region selection** — `web/src/features/cadplugins/lisp/builtins/commands/engine.ts` — geom 63 (op 6301 regionFlags, op 6302 circumcentre; `web/packages/geom/src/lispRegion.ts`) — `web/packages/geom/src/lispRegionWasm.check.ts` — regionIds and segmentTouches now call regionFlags; circumcentre moved to lispRegion.ts (draw.ts imports it). Left in engine.ts: boxArea (the pick's nearest-box sort, one line) and crossLines (no caller in src; dead code, not ported) Measured 2026-12-21 (`lispRegionWasm.check.ts`, 20,000 boxes): window 0.85 ms module against 1.22 TypeScript, crossing 0.85 against 0.87, fence 1.57 against 40.02 (the fence bullet was resolved: the module is faster).
- [x] ✅ **LISP point input** — `web/src/features/cadplugins/lisp/builtins/input.ts` — geom 62 (op 6201 transPoint: ocsAxes, ocsToWorld, worldToOcs) — `web/packages/geom/src/lispInputWasm.check.ts` — TS left: parsePointText (the typed point text, a regex parse of words; stays TypeScript as string work). Closed: the only TypeScript left is that string parse (➖), no maths Measured 2026-12-21 on the fast lane (fastInto): 20,000 TRANS calls, module 5.96 ms against 10.88 ms TypeScript (was 21.93 against 9.02); strict check 20,008 checks, 0 failures.
- [x] ✅ **Guest document bulges** — `web/src/features/cadplugins/guestDoc.ts` — geom 64 (op 6401 bulgedVertices; `web/packages/geom/src/guestBulge.ts`) — `web/packages/geom/src/guestBulgeWasm.check.ts` — bulgedVertices; turnAbout stays TypeScript (a 2D affine from one angle, used once per turned object, not worth a call)
- [ ] ➖ **SketchUp Ruby geometry** — `web/src/features/cadplugins/ruby/api/10_geom.rb` — — — — mat_mul, mat_inverse, ear_clip run inside the Ruby guest; not ported: they are Ruby code the guest interpreter runs, and moving them means a host call from the Ruby VM for every matrix product or triangle, which costs more than the Ruby body on the small matrices and faces it handles; the ear clip runs once per face on import, not per pointer move
- [ ] ➖ **Interpreters, DCL, strings and tables** — `web/src/features/cadplugins/lisp/eval.ts`, `web/src/features/cadplugins/lisp/builtins/strings.ts` — — — — LISP reader, printer, tables, files, lists, DCL dialogs, Ruby VM and UI, library, store

## Weak points

- Guest bulges (bulgedVertices, op 6401, now on the fast lane: geom guest_bulge.rs `fast`, 2026-12-21): one 2,000-vertex polyline,
  interleaved best of 9 runs of 100 calls, the machine under load: routed 1.05 to 1.23 TypeScript (was 92 against 51 to 60 µs, 1.9 times).
  What changed: the points and bulges go into a kept array, the TypeScript passes each bulged edge's length (its Math.hypot, the same
  value, so the module asks the engine for none), the module writes the answer by index into a kept answer as x y kind triples, and
  TypeScript reads it. A try with the module computing the lengths (through its engine import) was 36 µs of module time against 12 for
  the loop alone. Measured parts: the module's loop about 5 ns a vertex (11 µs for 2,000 with no bulges), the TypeScript's hypot for the
  667 bulged edges about 12 µs (both bodies pay it), the 2,667 point objects both bodies build. Checks: guestBulgeWasm.check.ts (4,000
  polylines, 0 differences), guestDoc.check.ts (40 checks). Chromium 156 (scripts/wasm-browser-bench, the judge for maths-heavy weak points): routed 57.5 µs against TypeScript 37.5 to 45 (ratio 1.3 to 1.5; 0 differences of 2,667). Open: the module's loop and the answer copies (the hypot is TypeScript's now), not profiled further.

## Resolved weak points

- LISP selection, window (W) and crossing (C), one batch over 20,000 boxes, measured 2026-12-21 (bare harness, best of seven;
  `lispSelectWasm.check.ts`: 10,007 checks, 0 differences): W routed 0.233 ms against TypeScript 0.289 to 0.305; C routed 0.239 ms
  against 0.302 to 0.340 (was 0.65 ms routed for both, against 0.31 to 0.34). The cost was the TypeScript around the call: the box
  flattening ran an inner loop per box and the flags went through Array.from with a function per element (about 0.4 ms of a 0.7 ms
  call). Both are plain loops now, and the module writes its flags by index. The polygon, crossing-polygon and fence modes share
  both and were already module-faster (WP 1.63 against 2.77 ms; CP 6.62 against 20.36; F 5.41 against 14.11).

The vendored Rhino Python library (`web/src/features/python/rhino/lib`) also holds geometry maths in guest code; it is
not counted here.
