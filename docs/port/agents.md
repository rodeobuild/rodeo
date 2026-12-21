# Agents' drawing tools

Claimed by: —
Paths: `web/src/features/agents`
Crates: agent (build, iso, place, plan), raster (picture tools).

## Brief

The agents' model building, plan reading and picture tools run in the agent and raster modules. Left: buildParts and
placeParts in the agent package (no Rust yet), called on every agent build. Port those two.

## Items

- [x] ✅ **Agent build and place** — `web/src/features/agents/tools.ts` — agent build (partShape, partMeshOf), iso, place (paletteIndices), plan (readPlan and the rest) — `web/packages/agent/src/buildWasm.check.ts` — all fourteen builder families of buildParts run in agent.wasm, each routed from build.ts with its TypeScript body as fallback: partShape 601 and partMeshOf 603 (rust/src/build.rs), solids 602 (solids.rs), walls 604 (walls.rs), slabs 605, openings 606, steps 607, chimney 608, surfaces 609, hedges 610, fences 611, trees 612, shrubs 613, roofs 614 (elements.rs, roofs.rs); 2,460 made-up cases, 0 differences (cases with parts 336, errors 9,873, failures 0). Each part's csg (unionMeshes, subtractMeshes, cleanMesh, outward, called from buildPart) is vwx csg.ts, which runs in csg.wasm through viaWasm (lead's check 2026-12-21), so no maths is left in TypeScript; placeParts in place.ts is EditSession glue (➖: createClass, addObjects, extrudeObjects, no maths); per agent tool call. Every element answers one flat Float64Array (walls.rs `Em::flat`, decoded in build.ts `replayFlat`); hedge (610) and the grid lines (551) also take the fast lane. Measured 2026-12-21 (module ÷ TypeScript, warm, the same typical elements, three alternating runs; before → after the flat answer and the hedge's fast lane): walls 1.31–1.64 → 0.67–1.11 (level, resolved); chimney 1.23–1.51 → 0.87–0.98 (resolved); fence (three typical) 1.25–1.36 → 0.52–0.61 (resolved); tree (three typical) 0.79–1.00 → 0.51–0.63 (resolved); house gable 0.47–0.71 → 0.55–0.67 (resolved); hip roof with a dormer 0.81–1.13 → 0.66–0.67 (resolved); mansard 0.61–0.68 → 0.40–0.59 (resolved); hedge 2.46–2.47 → 1.11–1.22 (open, see Weak points). Still routed slower: window or door, steps, slab, hedge, and surface until water is measured (Weak points below)
- [x] ✅ **Picture segmentation and copy** — `web/src/features/agents/picture/segment.ts` — raster flood, select — `web/packages/raster/src/floodWasm.check.ts` — glue only; copy.ts the same
- [x] ✅ **Picture transform and view** — `web/src/features/agents/picture/transform.ts`, `web/src/features/agents/picture/view.ts` — raster transform, resample; agent 551 (gridLines, `web/packages/agent/src/view.ts`) — `web/packages/raster/src/transformWasm.check.ts`, `web/packages/agent/src/viewWasm.check.ts` — linesIn is agent operation 551 (rust/src/view.rs), routed from view.ts: 612 views (12 edge cases, a zero, negative or NaN step, infinite bounds, a 1e17 origin), 0 differences; the grid lines take the fast lane (see Weak points). transform.ts has no loop of its own (raster's routed transformRaster). The checkerboard fill is canvas glue (➖)
- [ ] ➖ **Agent panel, LLM and history** — `web/src/features/agents/panel.ts` — — — — agent, llm, markdown, prompt, history, threads, settings
- [ ] ➖ **Agent look and lighting** — `web/src/features/agents/look.ts` — — — — image set-up and light settings; tiny sums
- [ ] ➖ **Agent picture tool** — `web/src/features/agents/pictureTool.ts` — raster (routed) — — — argument dispatch to routed raster calls

## Weak points

Measured 2026-12-21 with `web/packages/agent/src/buildWasm.check.ts`'s typical elements (module ÷ TypeScript, warm, best
of three alternating runs on a busy machine; the ratio moves 10 to 30 percent between runs). Shrub (18.0 against 15.6 µs)
is faster routed and resolved.

- Standalone window or door (606): open, 2026-12-21 bare harness (alternating TypeScript and routed rounds, 200,000 calls, best of five): window TypeScript 13.5 to 15.0 µs against routed 22.9 to 23.4 (1.56 to 1.69 times; was 1.84 on the earlier run); door was 13.6 against 21.9 (1.61) on the first run. No fast lane yet: the spec has about thirty fields (panes and style, the frame and leaves) and the module's share is mostly its own Rust, not the input. Profile (routed only): about half in the wasm functions that build the frame's ~20 parts (each part's name, its Txt pieces and the Em events allocate), about 17 percent in the TypeScript replay decoding the table strings and naming each part, about 5 percent in encoding the spec. The next lever is Em/Txt writing the flat answer directly, with no Ev or Txt allocation per part.
- Steps (607): open, 2026-12-21: fast lane added (stepsFlat, elements.rs steps_fast). Bare harness TypeScript 4.2 to 4.3 µs against routed 6.7 to 7.1 (1.57 to 1.69 times; was 8.76 against 4.06 before the fast lane and the table, 2.13 times). Profile: the five boxes' names (a Txt clone and a format per box) and the Em events in Rust, and the replay of the table's strings in TypeScript. Open.
 Measured 2026-12-21 through buildParts (one steps element, bare): routed 13.2 µs against TypeScript 9.4 to 10.2. A profile of 1M routed calls (tsx, self time): about 60 percent in the module's wasm functions (the names' pieces and the Em events), about 8 percent in the TextDecoder decode of the table (a per-unit decode for small tables measured the same, so that is not the lever), the rest in the replay. Open: the Rust side builds each name with String pieces.
- Slab (605): fast lane added (slabFlat, slab_fast). Bare harness TypeScript 3.0 to 3.2 µs against routed 3.6 µs (1.14 to 1.19 times; was 5.43 against 2.85, 1.91 times). About 0.45 µs over: the Rust Em and the flat answer's table. Open, close to level.
- Surface (609): fast lane added (surfaceFlat, surface_fast; surface() and surface_emit share the body). Bare harness, typical elements: lawn TypeScript 6.1 µs against routed 5.9 (0.96, resolved); patio 9.0 against 6.5 (0.72, resolved). Water not yet measured, so this bullet stays open until it is.
- Hedge (610): bare harness 2026-12-21: TypeScript 3.7 to 4.0 µs against routed 4.6 to 4.7 (1.16 to 1.25 times; was 1.09 to 1.14). Same cause as steps: the replay and the flat answer's Em events. Open, close to level.
- String table (2026-12-21, all of the above): the flat answer now carries each string once (walls.rs Em::flat, build.ts FlatCursor and readTable), and the TypeScript reads the whole table in one decode where no unit is a surrogate. Steps routed went from 8.76 to about 7.0 µs (same harness, between runs of the same session).
- Picture view grid lines (551, `viewWasm.check.ts`, 818 lines at step 10, a 4096 px view): TypeScript 4.7 µs against the
  module at about 8.4 µs routed (fast lane). The Rust loop alone is about 4.7 µs (about 5.7 ns a line pair), and the routed
  answer then builds the same objects the TypeScript does. The consumer (`features/agents/picture/view.ts`) strokes one
  canvas line per grid line, so the call is small beside the drawing. Open under the rule, not a speed problem in practice.

## Notes
