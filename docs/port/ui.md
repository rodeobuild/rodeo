# Interface (stays TypeScript)

Claimed by: —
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
- [ ] ⬜ **Preview triangles and dots** — `web/src/convert/page/previewMesh.ts` — — — — previewOfMeshes (vertex clustering of up to 4M triangles, grids tried in turn) and previewOfClouds (a drawing's point clouds placed by their matrices, every n-th past 4M points); once per file read on the converter page, the chat viewer and Send, in a worker; about 200 lines

## Weak points

## Notes
