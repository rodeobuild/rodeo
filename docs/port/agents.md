# Agents' drawing tools

Claimed by: —
Paths: `web/src/features/agents`
Crates: agent (build, iso, place, plan), raster (picture tools).

## Brief

The agents' model building, plan reading and picture tools run in the agent and raster modules. Left: buildParts and
placeParts in the agent package (no Rust yet), called on every agent build. Port those two.

## Items

- [ ] 🟡 **Agent build and place** — `web/src/features/agents/tools.ts` — agent build (partShape, partMeshOf), iso, place (paletteIndices), plan (readPlan and the rest) — `web/packages/agent/src/buildWasm.check.ts` — TS left: buildParts in agent build.ts (not ported this pass: fourteen builder families in BUILDERS, the walls, openings, slabs, roof, chimney, steps, hedge, fence, tree, shrub, surfaces and solids, each element's csg through @rodeo.build/vwx (unionMeshes, subtractMeshes, cleanMesh, outward), which is vwx's lane; port one family at a time with its csg call routed first); placeParts in place.ts (not ported: it is EditSession glue, createClass, addObjects and extrudeObjects, with no maths to move); per agent tool call
- [x] ✅ **Picture segmentation and copy** — `web/src/features/agents/picture/segment.ts` — raster flood, select — `web/packages/raster/src/floodWasm.check.ts` — glue only; copy.ts the same
- [ ] 🟡 **Picture transform and view** — `web/src/features/agents/picture/transform.ts`, `web/src/features/agents/picture/view.ts` — raster transform, resample — `web/packages/raster/src/transformWasm.check.ts` — view.ts linesIn and checkerboard canvas glue (~30 lines)
- [ ] ➖ **Agent panel, LLM and history** — `web/src/features/agents/panel.ts` — — — — agent, llm, markdown, prompt, history, threads, settings
- [ ] ➖ **Agent look and lighting** — `web/src/features/agents/look.ts` — — — — image set-up and light settings; tiny sums
- [ ] ➖ **Agent picture tool** — `web/src/features/agents/pictureTool.ts` — raster (routed) — — — argument dispatch to routed raster calls

## Weak points

## Notes
