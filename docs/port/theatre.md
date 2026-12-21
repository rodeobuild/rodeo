# Theatre and events

Claimed by: worktree-agent-a4e5f15428e71f3a3
Paths: `web/src/features/theatre`
Crates: stage (modules 3 coverage image, 15 circuits, 17 cable ways, 49 photometry, 52 shop, 53 transitions, 54 DMX patch, 55 magic sheet; the rest in the dispatcher), qr.

## Brief

Most theatre maths already runs in stage.wasm. What's left is per-pointer-move hit tests and placement in ConnectCAD
(equipment, devices), the patch wizard's conflict and universe maps (every wizard change), and one-off report and
export builders. Start with ConnectCAD equipment placement and the schematic's device hit test, then the patch
wizard, then the label sheet and checks; reports and MVR/USITT exports last. Some stage modules the editor calls have
no Rust yet (listShapes, fixture, gels, markerShapes, stageFrame and others): porting their functions moves lines here.

## Items

- [x] ✅ **ConnectCAD equipment placement and rack occupancy** — `web/src/features/theatre/connectcad/equipmentItem.ts` — stage rackShapes (firstFreeUnit, firstFreeSlot, frameFront) and stage 57 (5701–5704, in `connectcad_equipment.rs`) — `web/packages/stage/src/connectcadEquipmentWasm.check.ts` — routed: freeAt 5701 (the unit overlap test), equipmentAt's hit test 5702, equipmentSpots' outlines 5703, belowRack 5704; in `stage/src/connectcadEquipment.ts`. TS left: takenIn, freeUnit, slotsTaken, freeSlot and placementOf (the doc walks and placement arithmetic, O(items) each, so the rack sums stay with their lookups) — rest: takenIn, freeUnit, slotsTaken, freeSlot and placementOf walk the drawing's objects and call the routed kernels (freeAt, hitEquipment, belowRack, and firstFreeUnit and firstFreeSlot through rackShapes). ➖ for the walks
- [x] ✅ **ConnectCAD schematic hit tests and reports** — `web/src/features/theatre/connectcad/schematic.ts` — stage 58 (5801 deviceHit, 5802 nearestSocket, in `schematic_hits.rs`, `stage/src/schematicHits.ts`); stage ccadShapes, circuitRedraw 1508, circuitDrawn 1517, circuitText 1509–1513 — `web/packages/stage/src/schematicHitsWasm.check.ts` — routed: deviceAt (5801) and socketUnder's choice (5802); TS left: adapterMoves, hostOf (~80 lines per edit), reportFacts, staleIn, usedSockets (the strings and the adapter bookkeeping) — rest: adapterMoves, hostOf, reportFacts, staleIn and usedSockets are adapter and report bookkeeping over the drawing's strings and objects. ➖ for those
- [x] ✅ **DMX patch wizard maps** — `web/src/features/theatre/patch/patch.ts` — stage 56 (5601–5605, in `patch_plan.rs`) — `web/packages/stage/src/patchPlanWasm.check.ts` — conflicts 5601, universeMap's used count 5602, planPatch 5603, numberUnits 5604 and numberChannels 5605 (both counters); moved to `stage/src/patchPlan.ts`, the editor file re-exports it; inOrder stays TS (localeCompare sort)
- [x] ✅ **ConnectCAD label sheet layout** — `web/src/features/theatre/connectcad/labelShapes.ts` — stage 59 (5901 labelPlaces, 5902 sheetFlags, in `label_sheet.rs`, `stage/src/labelSheet.ts`) — `web/packages/stage/src/labelSheetWasm.check.ts` — labelPlaces and sheetProblems routed; TS left: labelMarks and colourDigits (strings, the colour-code digits and the QR codes' wiring); label export and each preview (QR is routed) — rest: labelMarks and colourDigits build strings, the colour-code digits and the QR wiring. ➖ for those
- [x] ✅ **ConnectCAD label export placement** — `web/src/features/theatre/connectcad/labels.ts` — stage 59 (5903 pageOutlines) — `web/packages/stage/src/labelSheetWasm.check.ts` — the page outlines and label cells routed; TS left: the label rectangles and text (labelMarks' geometry through each mark's transform); Create/Export Labels — rest: the label rectangles and text are drawn through each mark's transform and the Create/Export Labels glue; the page outlines and cells are routed. ➖ for the drawing
- [x] ✅ **ConnectCAD Check Drawing and renumber** — `web/src/features/theatre/connectcad/ccadChecks.ts` — stage 60 (6001 ringAround, 6002 grown, 6003 renumberIndexes, in `check_shapes.rs`, `stage/src/checkShapes.ts`) — `web/packages/stage/src/checkShapesWasm.check.ts` — routed: ringAround, grown, renumberOrder's order; TS left: findIssues over devices and circuits, repeats, statusRows, labelAt, letters and letterIndex (the strings, the groups and the labels) — rest: findIssues, repeats, statusRows, labelAt and letters build the problem strings and label groups over the drawing. ➖ for those
- [x] ✅ **ConnectCAD list compare** — `web/src/features/theatre/connectcad/lists.ts` — stage 61 (6101 compareList, in `list_compare.rs`, `stage/src/listShapes.ts`) — `web/packages/stage/src/listCompareWasm.check.ts` — compareList matches by codes the TypeScript interns (the ends, the numbers, the ids); endKey stays TypeScript (it is the string key itself); the has callback is asked in row order for the rows the drawing lacks
- [ ] ➖ **ConnectCAD report rows** — `web/src/features/theatre/connectcad/ccadReports.ts` — — — — ➖: the rows group devices and cables by kind, sort names, format lengths through a callback and build worksheet cells, once per report; the only numbers are sums and rack unit counts, the same as the paperwork reports (ruled ➖)
- [x] ✅ **Shop cut list window** — `web/src/features/theatre/shop/cutListWindow.ts` — stage 52 (cutListOf routed) — `web/packages/stage/src/shopCutlistWasm.check.ts` — the lumber, sheets and cost tabs now take their sticks and sheets from one cutListOf call per refresh (cutOf); costOf stays for the total
- [x] ✅ **Shop flats** — `web/src/features/theatre/shop/flats.ts` — stage 52 — `web/packages/stage/src/shopFlatsWasm.check.ts` — re-exports only
- [x] ✅ **Scene transitions** — `web/src/features/theatre/scenes/transitions.ts` — stage 53 (5301–5308) — `web/packages/stage/src/transitionsWasm.check.ts` — sweep of 40 pieces 0.79 ms against 7.3; one scrub step 0.03 against 0.28
- [x] ✅ **Scene shift plot diff** — `web/packages/stage/src/transitionsWasm.check.ts` — rest ➖: sceneDiff builds the rows as words per piece from the poses and the caller's format (its numbers are a hypot, a turn and a seconds estimate on one piece each, all one-line sums)
- [x] ✅ **DMX patch sums** — `web/src/features/theatre/patch/dmxPatch.ts` — stage 54 (5401–5405) — `web/packages/stage/src/dmxPatchWasm.check.ts` — re-export; patchOrder sorts stay TS (localeCompare)
- [x] ✅ **Magic sheet** — `web/src/features/theatre/docs/magicSheet.ts` — stage 55 (5501–5504) — `web/packages/stage/src/magicSheetWasm.check.ts` — 500 fixtures 0.83 ms against 3.7; legend and names stay TS
- [x] ✅ **ConnectCAD cable routing** — `web/src/features/theatre/connectcad/cableRouting.ts` — stage 17 (1711–1714) — `web/packages/stage/src/cableWaysWasm.check.ts` — wrapper only
- [x] ✅ **Beam coverage map** — `web/src/features/theatre/beam/coverageMap.ts` — stage 49 and op 306 (the picture), op 307 (poolExtentOf, the extent of the pools' outline points, in `coverage_image.rs`) — `web/packages/stage/src/photometryWasm.check.ts` — the extent runs in Rust. inStage is ➖: it shapes each instrument's fields into the stage frame, a field read and a frame call per fixture, which is object work in the editor
- [x] ✅ **Sightline coverage map** — `web/src/features/theatre/sightlines/coverageMap.ts` — stage sightlineCoverage — `web/packages/stage/src/sightlineCoverageWasm.check.ts` — heat and paint are canvas glue
- [x] ✅ **Masking and rake windows** — `web/src/features/theatre/sightlines/maskingWindow.ts` — stage sightlineMasking, sightlineRake — `web/packages/stage/src/sightlineMaskingWasm.check.ts` — sketches and dialog only; rakeWindow.ts the same
- [x] ✅ **Audience seats** — `web/src/features/theatre/sightlines/audienceWindow.ts` — stage sightlineSeats — `web/packages/stage/src/sightlineSeatsWasm.check.ts` — block editing and table glue
- [x] ✅ **Hanging position numbering** — `web/src/features/theatre/hanging/hangingPosition.ts` — stage hangingNumbering (4801 numberOrder, 4802 unitNumbers, 4805 lowestZ for the lowest of the 3D faces) — `web/packages/stage/src/hangingNumberingWasm.check.ts` — the numbers, the order and the lowest point run in Rust. planLinesFor and numberDevices are glue over the drawing (its objects, its fixtures and writes) around those routed calls: ➖
- [x] ✅ **Hanging position lookup** — `web/src/features/theatre/hanging/positions.ts` — stage hangingNumbering positionUnder — `web/packages/stage/src/hangingNumberingWasm.check.ts` — wrappers
- [x] ✅ **Power panel phase sums** — `web/src/features/theatre/loads/powerPanel.ts` — stage loadPower (balancePhases) — `web/packages/stage/src/loadPowerWasm.check.ts` — phaseAmps, neutralAmps, serviceAmps, imbalanceOf still TS; per redraw — rest: phaseAmps, neutralAmps, serviceAmps and imbalanceOf are one-line sums over the balance, and balancePhases is routed. ➖ for the sums
- [x] ✅ **Load check** — `web/src/features/theatre/loads/loadCheck.ts` — stage loadBeam, loadPositions — `web/packages/stage/src/loadBeamWasm.check.ts` — SVG charts and tables only
- [x] ✅ **Lectern stage top** — `web/src/features/theatre/event/lectern.ts` — stage 36 (3601 highestAt, in lectern_shapes) — `web/packages/stage/src/lecternShapesWasm.check.ts` — the stage top's height is routed (highestAt, stage 36 op 3601); rest ➖: stageTop walks the drawing's stage objects, and mapSolid in geom maps each part with a callback (no numeric kernel to port)
- [x] ✅ **Venue lineset clashes** — `web/src/features/theatre/venue/linesetsUi.ts` — stage 49 (4903 hangLevels, in `venue_linesets.rs`, `stage/src/venueLinesets.ts`) — `web/packages/stage/src/venueLinesetsWasm.check.ts` — the hang plot's clash test and its level loop run in Rust; the plot's geometry and labels stay in the editor (drawing, not sums): the lineset checks were already routed
- [ ] ➖ **Instrument read and edit** — `web/src/features/theatre/instrument.ts` — stage fixture (no Rust) — — — ➖: readFixtures walks the drawing's plug-in objects and their record fields, editValues maps an edit to field values, and instrumentFields is the field spec list; all document and text work, per instrument
- [x] ✅ **Numbering** — `web/src/features/theatre/numbering/numbering.ts` — stage numberingShapes (4702 sequenceSteps: each object's number, universe and the stop, in `numbering_order.rs`) — `web/packages/stage/src/numberingShapesWasm.check.ts` — the numbers run in Rust; the text is written in TypeScript. numberInOrder is ➖ (the batch, selection and toast around the writes) and valuesAt is ➖ (it shapes each object's record fields, object work)
- [x] ✅ **Audit** — `web/src/features/theatre/docs/audit.ts` — stage 62 (6201 overlapsOf, the DMX ranges that share channels; 6202 doorOversOf, each piece's sides over the door; in `audit_numbers.rs`, `stage/src/auditNumbers.ts`) — `web/packages/stage/src/auditNumbersWasm.check.ts` — the two number loops run in Rust; rest ➖: the findings' words, the stage frame projections for the focus and iron checks, the weight sums and boxCorners (one-line sums and frame calls)
- [x] ✅ **Focus card pool plan** — `web/src/features/theatre/docs/focusCardHtml.ts` — qr 3 (the field and beam pool ellipses, in `web/packages/qr/rust/src/focus_pools.rs`, `web/packages/qr/src/focusPools.ts`) — `web/packages/qr/src/focusPoolsWasm.check.ts` — the ellipses run in Rust; rest ➖: the card's plan text, its scale and its CL and PL marks are string and layout work per card export
- [ ] ➖ **Paperwork report tables** — `web/src/features/theatre/paperwork/reports.ts` — — — — ➖: the reports group instruments by colour and gel text, sort names and build the rows and problem strings, once per export; the only numbers are cutsPerSheet (a floor product) and one-line sums
- [ ] ➖ **Paperwork schedules** — `web/src/features/theatre/paperwork/schedules.ts` — — — — ➖: the schedule orders are string sorts (naturalCompare), the header and sheet cells are worksheet objects, and columnWidths is a share sum over a few columns, once per export
- [x] ✅ **MVR export and import** — `web/src/features/theatre/patch/mvr.ts` — stage 64 (6401 uuid hashes: FNV-1a from four seeds, in `mvr_hash.rs`, `stage/src/mvrHash.ts`) — `web/packages/stage/src/mvrHashWasm.check.ts` — hash32 runs in Rust; uuidOf keeps the hex and the UUID layout. ➖ for the rest: fixtureXml and mvrXml build XML text, gdtfTypesOf groups instrument types by their names, and parseMvr reads the file's XML through @rodeo.build/gdtf
- [ ] ➖ **Device data import and linking** — `web/src/features/theatre/patch/deviceData.ts` — — — — ➖: the exchange is text: column headings are matched by squeezed strings (likelyField, autoLink), keys and rows are read as text, and planImport writes edits per instrument; no numeric loop to port
- [ ] ➖ **USITT and ASCII console patch** — `web/src/features/theatre/patch/usitt.ts` — — — — ➖: a one-off text export; the patch rows are sorted by absolute address (a one-line sum) and the console lines are text
- [x] ✅ **3D beams** — `web/src/features/theatre/looks/beamShape.ts`, `web/src/features/theatre/looks/beams3d.ts` — stage 63 (6301 beamShape: the cone, its rim on the floor, the spot and whether it pools, in `beam_shape.rs`, `stage/src/beamShape.ts`) — `web/packages/stage/src/beamShapeWasm.check.ts` — beamShape runs in Rust; rest ➖: beams3d.ts builds the THREE meshes from the shape, which is object work
- [ ] ➖ **Paperwork dialog and settings** — `web/src/features/theatre/paperwork/generatePaperwork.ts` — — — — dialog glue; paperwork.ts the same
- [ ] ➖ **Venue drawing helpers** — `web/src/features/theatre/venue/venueDraw.ts` — stage venueShapes, venueSection (routed) — — — sketch wrappers; sectionPanel.ts and newVenue.ts are UI
- [ ] ➖ **Looks, gels and cues** — `web/src/features/theatre/looks/gelMatrixPanel.ts` — — — — gel multiply is tiny; looksPalette, manageScenes, animateScenes, crossfade, cues, lightScenes are UI
- [ ] ➖ **Scenes overlay, spike sheet, palette** — `web/src/features/theatre/scenes/spikeSheet.ts` — — — — UI and small arithmetic; scenesData, scenesOverlay, spikeMarkTool, scenesPalette
- [ ] ➖ **Theatre UI, tools and dialogs** — `web/src/features/theatre/ui.ts` — — — — show, levels, registry, stageTool, devices, inventory, controls, panels, event screens, rackElevation.ts and the rest
- [ ] ➖ **ConnectCAD tools, dialogs and glue over routed calls** — `web/src/features/theatre/connectcad/tools.ts`, `web/src/features/theatre/connectcad/dialogs.ts`, `web/src/features/theatre/connectcad/panelLayout.ts`, `web/src/features/theatre/connectcad/cableRoute.ts`, `web/src/features/theatre/connectcad/cableAnalysis.ts` — stage (routed) — — — UI and orchestration; the heavy sums go through stage; cableAnalysis is a ~10-line tally, panelLayout a short circle loop
- [ ] ➖ **Theatre documents and patch dialogs** — `web/src/features/theatre/docs/equipmentKey.ts`, `web/src/features/theatre/docs/inventoryDialog.ts`, `web/src/features/theatre/patch/dmxPatchDialog.ts` — stage equipmentKeyShapes (routed) — — — dialogs and data shaping

## Weak points

- Patch wizard (checked 2,000 instruments, warm, best of 3): planPatch 37.5 ms TypeScript against 37.0 module, and
  numberUnits 42.1 against 42.8: both are the inOrder sort (localeCompare through naturalCompare), which stays
  TypeScript, so the module part is nothing. conflicts 295 µs against 352 (the pairs cross back as numbers);
  universeMap's used counts 521 µs in the module, the TypeScript never timed alone. numberUnits and numberChannels are
  counters: the module adds 1 and the crossing costs more than the loop.
- ConnectCAD equipment (2,000 items, warm): hitEquipment 127 µs module against 45 TypeScript, outlinesOf 383 against
  112, freeAt over 40 units 1.6 against 0.1. The module part is small; the cost is building the Float64Array of
  placements each call and reading the answer back. A pointer move also runs placementOf per item in TypeScript, which
  dominates and stays there, so the hit test's routing gains little until placements come across whole.
- Schematic hits (warm): deviceHit over 200 devices of 10 sockets 67.5 µs module against 9.9 TypeScript, nearestSocket
  over 500 candidates 17.1 against 10.2. The module part is a few hundred multiplies; the Float64Array of the devices is
  built per pointer move, so the crossing is most of the time. The hit test should take the devices' flat table kept
  from one move to the next before it routes a drawing of many devices.
- Label sheets (warm): labelPlaces of 500 rows of 10 copies 129 µs module against 162 TypeScript; pageOutlines of 40
  pages 53.5 against 23.8 (the crossing of 40 small rectangles' origins and cells back out costs more than the loop).
- Check Drawing (warm): renumberIndexes of 2,000 points 161 µs module against 103 TypeScript (the points cross and the
  order comes back as indexes); ringAround of 20 points 2.4 µs against 1.2 (a call per issue, so it is small either way).
- Compare Cable List (300 circuits): compareList 215 µs module against 166 TypeScript. The matching is cheap; the
  module's time is the codes' Maps in TypeScript (the strings intern once per call) plus the crossing back.
- Venue lineset hang plot levels (12 labels): hangLevels 1.8 µs module against 0.4 TypeScript; a short loop, so the crossing costs more than it saves. Kept routed for parity.
- 3D beam (36 segments): beamShape 3.3 µs module against 1.3 TypeScript; the cone's 36 rim points cross back as one array, so the crossing costs more than the trig. Kept routed for parity.
- MVR UUID hashes (19 characters): uuidHashes 1.8 µs module against 0.2 TypeScript; a few multiplies per character, so the copy of the codes costs more. Kept routed for parity.
- Focus card pool ellipses (two pools): focusPools 1.5 µs module against 0.3 TypeScript; a few trig calls, so the crossing costs more. Kept routed for parity.
- Audit (60 seeded show checks): overlapsOf 1.4 µs module against 0.1 TypeScript for 40 ranges, and doorOversOf 2.1 against 1.6 for 12 pieces; both are short loops, so the crossing costs more than it saves. Kept routed for parity.
- Beam coverage map (extent of 768 outline points): poolExtentOf 7.9 µs module against 0.6 TypeScript; the copy of the points across costs more than the four min and max sums. Kept routed for parity.
- DMX patch: patchIssues of 2,000 rows 0.79 ms against 0.56 in TypeScript (the module's events are replayed into Sets in
  TS); freeStart 0.084 against 0.059 (rows cross); universeCells level.
- Scene transitions: posesAt of 40 pieces 6.7 µs against 3.9; a single overlap of two quads 0.73 µs against 0.30 (the
  crossing costs more than the arithmetic; sweep and clashesAt, which call them in bulk, are 9 times faster).

## Notes

Not yet read in full: event/eventStage.ts, docs/inventory.ts, connectcad/layoutRoom.ts, equipmentRack.ts. A piece id
that is an inherited object key ("constructor") reads the inherited value in TypeScript and NaN in the transitions
table; no real id is one.
