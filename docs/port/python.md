# Python scripts

Claimed by: — (every line ported or judged 2026-12-21; the weak points below are open for an optimise pass)
Paths: `web/src/features/python`
Crates: geom (25 dimension layout serves miscSteps' dimensions).

## Brief

Every line here that can run in Rust does (2026-12-22); the ➖ lines say why the rest stays TypeScript. What is worth doing now
is speed and memory: the notes under the items say what was measured, tried and left, and [SPEED.md](SPEED.md) and
[OFFENDERS.md](OFFENDERS.md) say where the time goes. Measure before changing anything.

## Items

- [x] ✅ **Script 3D bounds, volume and area** — `web/src/features/python/vs/threeDSteps.ts` — geom 45 (4501 box3 for Bounds3D, 4502 solidVolumeArea for Solid3D; `web/packages/geom/src/pythonSolids.ts`, rust `python_solids.rs`) — `web/packages/geom/src/pythonSolidsWasm.check.ts` — 4,000 point lists and 4,000 solids, 0 differences; threeD.check.ts and coverage.check.ts pass Measured 2026-12-21 (`pythonSolidsWasm.check.ts`): solidVolumeArea (4502) 0.73 ms against 2.88 TypeScript for 20,000 triangles, so faster routed.
- [x] ✅ **Script 2D offset path and area** — `web/src/features/python/vs/miscSteps.ts` — geom 46 (4601 offset with smoothing and dedupe, 4602 area; `web/packages/geom/src/scriptOffset.ts`, rust `script_offset.rs`) — `web/packages/geom/src/scriptOffsetWasm.check.ts` — 8,000 seeded paths (2,603 refused with the same error), 134,134 offset points and their areas, 0 differences; misc.check.ts passes. pathOf stays in the editor file (it reads the object)
- [ ] ➖ **Runner, worker and host glue** — `web/src/features/python/runner.ts` — — — — applySteps, snapshot, fieldValue, pickPoints, startWorker
- [ ] ➖ **Layout dialog** — `web/src/features/python/layoutDialog.ts` — — — — DOM
- [ ] ➖ **Export Script writer** — `web/src/features/python/exportScript.ts` — — — — writes Python text
- [ ] ➖ **VS host modules** — `web/src/features/python/vsModule.ts`, `web/src/features/python/vscriptModule.ts` — — — — worksheets, records, files, prefs, strings, walls, tool events, plug-in objects, Marionette, palettes
- [ ] ➖ **Rhino and Grasshopper bridge** — `web/src/features/python/rhino/grasshopper.ts` — — — — host bridge; the vendored Rhino Python library is guest code

## Weak points

None open (2026-12-21).

## Resolved weak points

- Script 3D box (geom 4501, now 4503 box3Room), 60,000 points, measured 2026-12-21: the points are written once into a room of
  the module's memory and read there (no copy through a call's message). Bare harness: routed 205 us against TypeScript 181 to 209
  (level, within 10%; was 278 against 247 in the check). `pythonSolidsWasm.check.ts`: 4,000 point lists and 4,000 solids, 0 differences.
  The producer (faceTriangles) still makes its array in TypeScript; writing it into the room at the source would save that copy too, not done.

## Notes
