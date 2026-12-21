# Agents' drawing tools

Claimed by: —
Paths: `web/src/features/agents`
Crates: agent (build, iso, place, plan), raster (picture tools).

## Brief

The agents' model building, plan reading and picture tools run in the agent and raster modules. Left: buildParts and
placeParts in the agent package (no Rust yet), called on every agent build. Port those two.

## Items

- [x] ✅ **Agent build and place** — `web/src/features/agents/tools.ts` — agent build (partShape, partMeshOf), iso, place (paletteIndices), plan (readPlan and the rest) — `web/packages/agent/src/buildWasm.check.ts` — all fourteen builder families of buildParts run in agent.wasm, each routed from build.ts with its TypeScript body as fallback: partShape 601 and partMeshOf 603 (rust/src/build.rs), solids 602 (solids.rs), walls 604 (walls.rs), slabs 605, openings 606, steps 607, chimney 608, surfaces 609, hedges 610, fences 611, trees 612, shrubs 613, roofs 614 (elements.rs, roofs.rs); 2,460 made-up cases, 0 differences (cases with parts 336, errors 9,873, failures 0). Each part's csg (unionMeshes, subtractMeshes, cleanMesh, outward, called from buildPart) is vwx csg.ts, which runs in csg.wasm through viaWasm (lead's check 2026-12-21), so no maths is left in TypeScript; placeParts in place.ts is EditSession glue (➖: createClass, addObjects, extrudeObjects, no maths); per agent tool call. Weak points below
- [x] ✅ **Picture segmentation and copy** — `web/src/features/agents/picture/segment.ts` — raster flood, select — `web/packages/raster/src/floodWasm.check.ts` — glue only; copy.ts the same
- [x] ✅ **Picture transform and view** — `web/src/features/agents/picture/transform.ts`, `web/src/features/agents/picture/view.ts` — raster transform, resample; agent 551 (gridLines, `web/packages/agent/src/view.ts`) — `web/packages/raster/src/transformWasm.check.ts`, `web/packages/agent/src/viewWasm.check.ts` — linesIn is agent operation 551 (rust/src/view.rs), routed from view.ts: 612 views (12 edge cases, a zero, negative or NaN step, infinite bounds, a 1e17 origin), 0 differences; 4096 px view at step 10 TypeScript 0.005 ms, module 0.011 ms (Weak points). transform.ts has no loop of its own (raster's routed transformRaster). The checkerboard fill is canvas glue (➖)
- [ ] ➖ **Agent panel, LLM and history** — `web/src/features/agents/panel.ts` — — — — agent, llm, markdown, prompt, history, threads, settings
- [ ] ➖ **Agent look and lighting** — `web/src/features/agents/look.ts` — — — — image set-up and light settings; tiny sums
- [ ] ➖ **Agent picture tool** — `web/src/features/agents/pictureTool.ts` — raster (routed) — — — argument dispatch to routed raster calls

## Weak points

- Agent build families (per element, warm, `buildWasm.check.ts`, two runs 2026-12-21; TypeScript µs against module µs, the module
  routed): walls (three typical) 281 and 267 against 236 and 227: faster routed, resolved. Chimney 27.4 against 27.4 and 27.3
  against 27.8, and surface (three typical) 17.6 against 17.7: level, resolved. Still slower routed, both runs: a standalone window or
  door 18.5 and 16.6 against 50.5; steps 12.5 and 12.2 against 21.0 and 19.8; fence (three typical) 164 and 176 against 228 and 223;
  hedge 4.3 and 9.4 against 22.8 and 18.1; hip roof with a dormer 88 and 89 against 114 and 112. Slab, tree and shrub swing between
  the two runs (the machine is busy), so they are not called either way. Kept routed for parity; not profiled (the mesh answers built
  back into objects are the likely cost).
- Picture view grid lines (viewWasm.check.ts, 818 lines at step 10): TypeScript 0.005 ms against module 0.011 ms. Kept routed for parity; batch with the view's other numbers if it ever matters.

## Notes
