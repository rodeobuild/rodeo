# Agents' drawing tools

Claimed by: —
Paths: `web/src/features/agents`
Crates: agent (build, iso, place, plan), raster (picture tools).

## Brief

The agents' model building, plan reading and picture tools run in the agent and raster modules. Left: buildParts and
placeParts in the agent package (no Rust yet), called on every agent build. Port those two.

## Items

- [x] ✅ **Agent build and place** — `web/src/features/agents/tools.ts` — agent build (partShape, partMeshOf), iso, place (paletteIndices), plan (readPlan and the rest) — `web/packages/agent/src/buildWasm.check.ts` — all fourteen builder families of buildParts run in agent.wasm, each routed from build.ts with its TypeScript body as fallback: partShape 601 and partMeshOf 603 (rust/src/build.rs), solids 602 (solids.rs), walls 604 (walls.rs), slabs 605, openings 606, steps 607, chimney 608, surfaces 609, hedges 610, fences 611, trees 612, shrubs 613, roofs 614 (elements.rs, roofs.rs); 2,460 made-up cases, 0 differences (cases with parts 336, errors 9,873, failures 0). Each part's csg (unionMeshes, subtractMeshes, cleanMesh, outward, called from buildPart) is vwx csg.ts, which runs in csg.wasm through viaWasm (lead's check 2026-12-21), so no maths is left in TypeScript; placeParts in place.ts is EditSession glue (➖: createClass, addObjects, extrudeObjects, no maths); per agent tool call. Every element answers one flat Float64Array (walls.rs `Em::flat`, decoded in build.ts `replayFlat`); hedge (610) and the grid lines (551) also take the fast lane. Measured 2026-12-21 (module ÷ TypeScript, warm, the same typical elements, three alternating runs; before → after the flat answer and the hedge's fast lane): walls 1.31–1.64 → 0.67–1.11 (level, resolved); chimney 1.23–1.51 → 0.87–0.98 (resolved); fence (three typical) 1.25–1.36 → 0.52–0.61 (resolved); tree (three typical) 0.79–1.00 → 0.51–0.63 (resolved); house gable 0.47–0.71 → 0.55–0.67 (resolved); hip roof with a dormer 0.81–1.13 → 0.66–0.67 (resolved); mansard 0.61–0.68 → 0.40–0.59 (resolved); hedge 2.46–2.47 → 1.11–1.22 (open, see Weak points). Still routed slower: window or door, steps, slab, surface, hedge (Weak points below)
- [x] ✅ **Picture segmentation and copy** — `web/src/features/agents/picture/segment.ts` — raster flood, select — `web/packages/raster/src/floodWasm.check.ts` — glue only; copy.ts the same
- [x] ✅ **Picture transform and view** — `web/src/features/agents/picture/transform.ts`, `web/src/features/agents/picture/view.ts` — raster transform, resample; agent 551 (gridLines, `web/packages/agent/src/view.ts`) — `web/packages/raster/src/transformWasm.check.ts`, `web/packages/agent/src/viewWasm.check.ts` — linesIn is agent operation 551 (rust/src/view.rs), routed from view.ts: 612 views (12 edge cases, a zero, negative or NaN step, infinite bounds, a 1e17 origin), 0 differences; the grid lines take the fast lane (see Weak points). transform.ts has no loop of its own (raster's routed transformRaster). The checkerboard fill is canvas glue (➖)
- [ ] ➖ **Agent panel, LLM and history** — `web/src/features/agents/panel.ts` — — — — agent, llm, markdown, prompt, history, threads, settings
- [ ] ➖ **Agent look and lighting** — `web/src/features/agents/look.ts` — — — — image set-up and light settings; tiny sums
- [ ] ➖ **Agent picture tool** — `web/src/features/agents/pictureTool.ts` — raster (routed) — — — argument dispatch to routed raster calls

## Weak points

Measured 2026-12-21 with `web/packages/agent/src/buildWasm.check.ts`'s typical elements (module ÷ TypeScript, warm, best
of three alternating runs on a busy machine; the ratio moves 10 to 30 percent between runs). Shrub (18.0 against 15.6 µs)
is faster routed and resolved.

- Standalone window or door (606): bare harness 2026-12-21, per element: TypeScript 13.8 µs against routed 25.3 µs (1.84 times; before the flat answer 2.32 to 2.55). Open. Not profiled in this pass. The next step is the hedge's route: a flat input (build.ts `hedgeFlat`-style writer with a count first) on the fast lane, with the Rust side reading the numbers directly rather than through `Rd` and `Value`.
- Steps (607): bare harness 2026-12-21, per element: TypeScript 4.06 µs against routed 8.80 µs (2.17 times; before 2.69 to 2.97). Open, same next step as the window or door.
- Slab (605): bare harness 2026-12-21, per element: TypeScript 2.85 µs against routed 5.43 µs (1.91 times; before 2.21 to 2.33). Open, same next step.
- Surface (609): bare harness 2026-12-21, per element (three typical): TypeScript 6.12 µs against routed 7.92 µs (1.29 times; before 1.36 to 1.74). Open, same next step.
- Hedge (610): bare harness 2026-12-21, one element: TypeScript 3.95 to 4.06 µs against routed 4.52 µs (1.09 to 1.14 times; before 2.46 in the check). Open, close to level. What is left is about 0.5 µs a hedge: the Rust set-up of `Em`, the path's vectors and the flat answer, and the JS replay of the answer.
- Picture view grid lines (551, `viewWasm.check.ts`, 818 lines at step 10, a 4096 px view): TypeScript 4.7 µs against the
  module at about 8.4 µs routed (fast lane). The Rust loop alone is about 4.7 µs (about 5.7 ns a line pair), and the routed
  answer then builds the same objects the TypeScript does. The consumer (`features/agents/picture/view.ts`) strokes one
  canvas line per grid line, so the call is small beside the drawing. Open under the rule, not a speed problem in practice.

## Notes
