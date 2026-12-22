# Interface (stays TypeScript)

Claimed by: claude/rust-port-optimization-507bb5 (team preview, 2026-12-22)
Paths: `web/src/admin` `web/src/landing` `web/src/convert/page` `web/src/app/looks` `web/src/features/touch` `web/src/mcpviewer` `web/src/platform` `web/src/app/dock.ts` `web/src/app/toolbar.ts` `web/src/app/viewPanes.ts` `web/src/app/floatingPanes.ts` `web/src/app/app.ts`
Crates: none.

## Brief

Files that look heavy to the inventory (many loops) but do interface work: layout of bars and panels, the admin
globe and charts, the landing page's 3D scene, icon making. They stay TypeScript. A file here that turns out to hold
real geometry moves to its section's page.

## Items

- [ ] ➖ **Dock and panels layout** — `web/src/app/dock.ts` — — — — DOM layout of docked panels
- [ ] ➖ **Toolbar** — `web/src/app/toolbar.ts` — — — — DOM
- [ ] ➖ **Toolbar layout maths** — `web/src/app/looks/toolbarLayoutMath.ts` — — — — fitting buttons into bars; a few sums per resize
- [ ] ➖ **View panes** — `web/src/app/viewPanes.ts` — — — — DOM split panes
- [ ] ➖ **Floating panes** — `web/src/app/floatingPanes.ts` — — — — DOM
- [ ] ➖ **Editor wiring** — `web/src/app/app.ts` — — — — wiring of menus, tools and panels
- [ ] ➖ **Status bar** — `web/src/app/looks/statusBar.ts` — — — — DOM
- [ ] ➖ **Layer table** — `web/src/app/looks/panels/layerTable.ts` — — — — DOM table
- [ ] ➖ **Admin globe and charts** — `web/src/admin/globe.ts`, `web/src/admin/charts.ts` — — — — canvas drawing of admin figures
- [ ] ➖ **Landing scene** — `web/src/landing/scene/index.ts`, `web/src/landing/scene/house.ts` — — — — THREE scene of the landing page
- [ ] ➖ **Converter page** — `web/src/convert/page/main.ts` — — — — DOM of the converter page
- [ ] ➖ **Touch icons** — `web/src/features/touch/make-icons.ts` — — — — icon drawing script
- [x] ✅ **Preview triangles and dots** — `web/src/convert/page/previewMesh.ts` — geom 73 (ops 7301 to 7306, `rust/src/preview_mesh.rs`) — `web/packages/geom/src/previewMeshWasm.check.ts` — previewOfMeshes (clustering, the plan held in the module, positions and colours written into the caller's arrays) and previewOfClouds (placing, colours by stride); the editor file keeps the limits and previewMesh(drawing); worker.ts and mcpviewer/read.ts start geom.wasm without waiting

## Weak points

- **Preview of a 4.5 million triangle model, memory**: whole-process peak 995 MB on the module against 546 MB in TypeScript
  (input alone 268 MB; `/usr/bin/time -l`, separate processes, geom plan with 3M and 1.5M triangles, limit 4M). The module
  copies the triangles in (162 MB, held from the plan to the free so the positions and colours can be written), and builds
  each output array in its own memory before it is encoded into a message, so each array costs two copies in the module.
  Fixing it needs a format change (an output room the caller allocates, as the input rooms are) — not made, as packages/format
  is out of this change. The module's memory stays at its peak until the worker's instance is renewed: wasm.ts renews it
  after IDLE_RENEW_MS once nothing is held and memory is past 64 MB, so an idle worker gives it back.
- **Preview of a 300,000 triangle model (fits)**: module 6.4 ms against TypeScript 2.4 ms: the input copy and the two output
  copies, with nothing clustered. Small models (2,000 triangles) are level (0.1 ms each).
- **Clustering grid search**: 4.5 million triangles, the grid passes (about a dozen, each stopped at the limit once it is past
  it) take 0.58 s in the module, the whole preview 0.83 s against 1.03 s in TypeScript. The passes cannot be shared: a
  coarser grid's cells are not provably the finer grid's cells in floating point, and keeping per-triangle cells costs the
  input's size again.
- **Point clouds**: placed by the module in one call per cloud and colours in another (the colours are the TypeScript's
  coloursOf, which the module does not take); not timed separately.

## Notes

## Panel timings, many objects selected (2026-12-22)

Measured with `web/scripts/ui-bench.ts` (paint = call to frame, median of 3; longest and blocked are long tasks, none over 50 ms
except Center Drawing). Selections: 200 and all (455 on the house, 702 on the Revit sample). Revit = rvt/2014 rac_basic_sample_project.

- Turn the 3D view (GPU, not ours): house 372 / 366 ms, Revit 358 / 370 ms.
- Center Drawing on Internal Origin (known, left): house 226 / 224 ms, longest 186 ms, blocked 136 ms.
- Create Report: house 191 / 206 ms, Revit 132 / 178 ms. No long task; sub-50 ms work. Profile: house time is mostly the 3D model
  rebuilt after the edit (update3d, buildModel3d) and a texture upload; Revit time is two forced layouts (tabStops in showDialog and
  editWorksheet, 32 ms each) and the worksheet made in vwx.
- Create Schedule: house 111 / 99 ms (the dialog says "No doors yet", so little work), Revit 133 / 130 ms (vwx createSchedule and recalc).
- Recalculate Worksheets: house 89 / 91 ms, Revit 95 / 91 ms. All in vwx (recalculateWorksheets, edit.ts).
- Everything else over 100 ms in the bench is a 3D display mode (GPU) or a Studies window that opens no dialog.

Tried, no measurable gain, not committed: skip the tab-stop layout read (checkVisibility instead of getClientRects) — Create Report
unchanged (Revit 164 to 165 ms); measure each object once and a shared collator in reportRows — within noise (146 to 172 ms).

Found there and fixed, 2026-12-22: a worksheet made or typed in threw the whole 3D model away. It now keeps every mesh
(`drawnAsBefore`, model3d.ts), the object index is patched where no worksheet is placed (`gapsKept`, objectIndex.ts), and the 3D view
compares the textures, not the whole resource list (`isShown`, view3d.ts; pictures are compared by where their bytes lie, so an edit no
longer sends every texture to the graphics card again). A new worksheet with the 3D open, `ops-bench.ts --3d --more --op "new worksheet"`:
sh3d Loft 874 to 85 ms, a Revit project 202 to 87, ifc4 house 135 to 85. Checks: `model3dClasses.check.ts` (every mesh kept),
`objectIndex.check.ts` (made, typed in, undone, placed, deleted: reads as the file reopened), `ops-bench.ts --same sh3d` (66 steps, none
differ from a view made from nothing).

Still open: a whole object index built by the module on a drawing whose 3D is open took 56 ms where the TypeScript, whose shapes are
already read, took 6.5 (Revit project); a gate that knows the shapes are read would pick the TypeScript. A new hatch, line type or text
style still drops the 3D model as a worksheet did.