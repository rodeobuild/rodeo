# Agents' drawing tools

Claimed by: —
Paths: `web/src/features/agents`
Crates: agent (build, iso, place, plan), raster (picture tools).

## Brief

The agents' model building, plan reading and picture tools run in the agent and raster modules. Left: buildParts and
placeParts in the agent package (no Rust yet), called on every agent build. Port those two.

## Items

- [x] ✅ **Agent build and place** — `web/src/features/agents/tools.ts` — agent build (partShape, partMeshOf), iso, place (paletteIndices), plan (readPlan and the rest) — `web/packages/agent/src/buildWasm.check.ts` — all fourteen builder families of buildParts run in agent.wasm, each routed from build.ts with its TypeScript body as fallback: partShape 601 and partMeshOf 603 (rust/src/build.rs), solids 602 (solids.rs), walls 604 (walls.rs), slabs 605, openings 606, steps 607, chimney 608, surfaces 609, hedges 610, fences 611, trees 612, shrubs 613, roofs 614 (elements.rs, roofs.rs); 2,460 made-up cases, 0 differences (cases with parts 336, errors 9,873, failures 0). Each part's csg (unionMeshes, subtractMeshes, cleanMesh, outward, called from buildPart) is vwx csg.ts, which runs in csg.wasm through viaWasm (lead's check 2026-12-21), so no maths is left in TypeScript; placeParts in place.ts is EditSession glue (➖: createClass, addObjects, extrudeObjects, no maths); per agent tool call. Every element answers one flat Float64Array (walls.rs `Em::flat`, decoded in build.ts `replayFlat`); hedge (610) and the grid lines (551) also take the fast lane. Measured 2026-12-21 (module ÷ TypeScript, warm, the same typical elements, three alternating runs; before → after the flat answer and the hedge's fast lane): walls 1.31–1.64 → 0.67–1.11 (level, resolved); chimney 1.23–1.51 → 0.87–0.98 (resolved); fence (three typical) 1.25–1.36 → 0.52–0.61 (resolved); tree (three typical) 0.79–1.00 → 0.51–0.63 (resolved); house gable 0.47–0.71 → 0.55–0.67 (resolved); hip roof with a dormer 0.81–1.13 → 0.66–0.67 (resolved); mansard 0.61–0.68 → 0.40–0.59 (resolved); hedge 2.46–2.47 → 0.82–0.97 (resolved 2026-12-21, see Weak points). Still open: slab, steps (at level) and water (Weak points below)
- [x] ✅ **Picture segmentation and copy** — `web/src/features/agents/picture/segment.ts` — raster flood, select — `web/packages/raster/src/floodWasm.check.ts` — glue only; copy.ts the same
- [x] ✅ **Picture transform and view** — `web/src/features/agents/picture/transform.ts`, `web/src/features/agents/picture/view.ts` — raster transform, resample; agent 551 (gridLines, `web/packages/agent/src/view.ts`) — `web/packages/raster/src/transformWasm.check.ts`, `web/packages/agent/src/viewWasm.check.ts` — linesIn is agent operation 551 (rust/src/view.rs), routed from view.ts: 612 views (12 edge cases, a zero, negative or NaN step, infinite bounds, a 1e17 origin), 0 differences; the grid lines take the fast lane (see Weak points). transform.ts has no loop of its own (raster's routed transformRaster). The checkerboard fill is canvas glue (➖)
- [ ] ➖ **Agent panel, LLM and history** — `web/src/features/agents/panel.ts` — — — — agent, llm, markdown, prompt, history, threads, settings
- [ ] ➖ **Agent look and lighting** — `web/src/features/agents/look.ts` — — — — image set-up and light settings; tiny sums
- [ ] ➖ **Agent picture tool** — `web/src/features/agents/pictureTool.ts` — raster (routed) — — — argument dispatch to routed raster calls

## Weak points

Measured 2026-12-21 in Chromium (scripts/wasm-browser-bench/run.cjs, the routed buildParts of one typical element against its TypeScript, best of seven runs, three alternating passes; the ratio moves 10 to 30 percent between runs). Node was not re-measured for the elements in this pass, except the grid lines (viewWasm.check.ts).
- Steps (607): at level, not yet inside 10 percent on every run. Chromium TypeScript 2.9 to 3.0 µs against routed 2.97 to 3.43 (0.99 to 1.14). Was 1.71 before the fast lane. Remaining: the five boxes' names and events in Rust and the replay of the answer. Open, close to level.
- Slab (605): open. Chromium TypeScript 1.30 to 1.37 µs against routed 1.47 to 1.60 (1.13 to 1.17). Remaining: the one prism's Em events and the replay. Node not re-measured this pass.
- Surface (609): lawn 0.96 to 1.05 and patio 0.87 to 0.94 resolved. Water open: TypeScript 1.30 to 1.40 µs against routed 1.43 to 1.77 (1.10 to 1.33). The water profile is the flat answer's replay and the outline's is_simple and tidy. Node ratio for water was 0.97 earlier (edged water 0.76).
- Picture view grid lines (551, viewWasm.check.ts, 818 lines at step 10 in a 4096 px view): TypeScript about 5 µs against the module about 9 µs routed (about 1.8 times). Not changed in this pass. The Rust loop is the cost; the routed answer builds the same objects the TypeScript does. The consumer strokes one canvas line per grid line, so the call is small beside the drawing. Open under the rule, not a speed problem in practice.

## Notes

## Resolved weak points

- Standalone window or door (606): resolved. Window TypeScript 11.9 µs against routed 9.0 to 9.5 (0.73 to 0.85); door 10.1 to 10.9 against 8.2 to 8.9 (0.79 to 0.87). Was window 1.56 to 1.69 and door 1.61 (bare harness, before this pass). What moved it: Rd and Em allocations removed, a fast lane (elements.rs opening_fast, build.ts openingFlat: a flat input and output, no message encode or decode), the prism tidy skipped for a clean outline (prism_of_clean), tables preallocated, and a pointer cache for the compile-time strings. The replay of the answer (replayFlat with output) went from 4.6 to 3.2 µs with the shared vocabulary (below).
- Hedge (610): resolved. TypeScript 1.90 to 2.00 µs against routed 1.57 to 1.93 (0.82 to 0.97). Was 2.19 before this pass.
- String table: resolved as a lever. walls.rs VOCAB and build.ts FLAT_VOCAB (the same 91 strings in the same order: the categories, the names and pieces of parts, and the field keys) let the answer name a common string by a negative index instead of writing it into its table, so the table holds only the rest. The reader marks a field read with mark() (no read-list copy per call), and Em's initial capacities are smaller. Checks: buildWasm.check.ts 2,460 cases, 0 failures; viewWasm, check3dWasm, placeWasm all pass.
  (Moved here 2026-12-21 by the lead: measured in Chromium, which decides; lawn and patio are resolved inside the Surface bullet, water is still open there.)
