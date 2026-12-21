# Python scripts

Claimed by: worktree-agent-a37af509eb13561dc (geomC)
Paths: `web/src/features/python`
Crates: geom (25 dimension layout serves miscSteps' dimensions).

## Brief

Scripts call the host through step files. Two of them still compute geometry in TypeScript on every host call: 3D
bounds, volume and area, and 2D offset paths and areas. Port those two; the rest is host glue.

## Items

- [ ] ⬜ **Script 3D bounds, volume and area** — `web/src/features/python/vs/threeDSteps.ts` — — — — boxOf, Bounds3D and Solid3D loops over triangles; per host call; ~60 lines
- [ ] ⬜ **Script 2D offset path and area** — `web/src/features/python/vs/miscSteps.ts` — — — — offsetPath with smoothing, area, dedupe, pathOf; per host call; ~120 lines
- [ ] ➖ **Runner, worker and host glue** — `web/src/features/python/runner.ts` — — — — applySteps, snapshot, fieldValue, pickPoints, startWorker
- [ ] ➖ **Layout dialog** — `web/src/features/python/layoutDialog.ts` — — — — DOM
- [ ] ➖ **Export Script writer** — `web/src/features/python/exportScript.ts` — — — — writes Python text
- [ ] ➖ **VS host modules** — `web/src/features/python/vsModule.ts`, `web/src/features/python/vscriptModule.ts` — — — — worksheets, records, files, prefs, strings, walls, tool events, plug-in objects, Marionette, palettes
- [ ] ➖ **Rhino and Grasshopper bridge** — `web/src/features/python/rhino/grasshopper.ts` — — — — host bridge; the vendored Rhino Python library is guest code

## Weak points

## Notes
