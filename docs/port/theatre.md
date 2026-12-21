# Theatre and events

Claimed by: — (every line ported or judged 2026-12-21; the weak points below are open for an optimise pass)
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
- [x] ✅ **ConnectCAD label sheet layout** — `web/src/features/theatre/connectcad/labelShapes.ts` — stage 59 (5901 labelPlaces, 5902 sheetFlags, in `label_sheet.rs`, `stage/src/labelSheet.ts`) — `web/packages/stage/src/labelSheetWasm.check.ts` — labelPlaces and sheetProblems routed; TS left: labelMarks and colourDigits (strings, the colour-code digits and the QR codes' wiring); label export and each preview (QR is routed) — rest: labelMarks and colourDigits build strings, the colour-code digits and the QR wiring. ➖ for those Measured 2026-12-21: labelPlaces 129 µs module against 162 TypeScript (module faster); pageOutlines stays open (see Weak points).
- [x] ✅ **ConnectCAD label export placement** — `web/src/features/theatre/connectcad/labels.ts` — stage 59 (5903 pageOutlines) — `web/packages/stage/src/labelSheetWasm.check.ts` — the page outlines and label cells routed; TS left: the label rectangles and text (labelMarks' geometry through each mark's transform); Create/Export Labels — rest: the label rectangles and text are drawn through each mark's transform and the Create/Export Labels glue; the page outlines and cells are routed. ➖ for the drawing
- [x] ✅ **ConnectCAD Check Drawing and renumber** — `web/src/features/theatre/connectcad/ccadChecks.ts` — stage 60 (6001 ringAround, 6002 grown, 6003 renumberIndexes, in `check_shapes.rs`, `stage/src/checkShapes.ts`) — `web/packages/stage/src/checkShapesWasm.check.ts` — routed: ringAround, grown, renumberOrder's order; TS left: findIssues over devices and circuits, repeats, statusRows, labelAt, letters and letterIndex (the strings, the groups and the labels) — rest: findIssues, repeats, statusRows, labelAt and letters build the problem strings and label groups over the drawing. ➖ for those Measured 2026-12-21: ringAround 1.3 µs module against 1.3 TypeScript (fast lane, resolved); renumberIndexes stays open.
- [x] ✅ **ConnectCAD list compare** — `web/src/features/theatre/connectcad/lists.ts` — stage 61 (6101 compareList, in `list_compare.rs`, `stage/src/listShapes.ts`) — `web/packages/stage/src/listCompareWasm.check.ts` — compareList matches by codes the TypeScript interns (the ends, the numbers, the ids); endKey stays TypeScript (it is the string key itself); the has callback is asked in row order for the rows the drawing lacks
- [ ] ➖ **ConnectCAD report rows** — `web/src/features/theatre/connectcad/ccadReports.ts` — — — — ➖: the rows group devices and cables by kind, sort names, format lengths through a callback and build worksheet cells, once per report; the only numbers are sums and rack unit counts, the same as the paperwork reports (ruled ➖)
- [x] ✅ **Shop cut list window** — `web/src/features/theatre/shop/cutListWindow.ts` — stage 52 (cutListOf routed) — `web/packages/stage/src/shopCutlistWasm.check.ts` — the lumber, sheets and cost tabs now take their sticks and sheets from one cutListOf call per refresh (cutOf); costOf stays for the total
- [x] ✅ **Shop flats** — `web/src/features/theatre/shop/flats.ts` — stage 52 — `web/packages/stage/src/shopFlatsWasm.check.ts` — re-exports only
- [x] ✅ **Scene transitions** — `web/src/features/theatre/scenes/transitions.ts` — stage 53 (5301–5308) — `web/packages/stage/src/transitionsWasm.check.ts` — sweep of 40 pieces 0.79 ms against 7.3; one scrub step 0.03 against 0.28 Measured 2026-12-21: one quad overlap 0.30 µs module against 0.31 TypeScript (fast lane, resolved); posesAt stays open.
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
- [x] ✅ **Audit** — `web/src/features/theatre/docs/audit.ts` — stage 62 (6201 overlapsOf, the DMX ranges that share channels; 6202 doorOversOf, each piece's sides over the door; in `audit_numbers.rs`, `stage/src/auditNumbers.ts`) — `web/packages/stage/src/auditNumbersWasm.check.ts` — the two number loops run in Rust; rest ➖: the findings' words, the stage frame projections for the focus and iron checks, the weight sums and boxCorners (one-line sums and frame calls) Measured 2026-12-21: doorOversOf 1.57 µs module against 1.64 TypeScript (fast lane); overlapsOf stays open.
- [x] ✅ **Focus card pool plan** — `web/src/features/theatre/docs/focusCardHtml.ts` — qr 3 (the field and beam pool ellipses, in `web/packages/qr/rust/src/focus_pools.rs`, `web/packages/qr/src/focusPools.ts`) — `web/packages/qr/src/focusPoolsWasm.check.ts` — the ellipses run in Rust; rest ➖: the card's plan text, its scale and its CL and PL marks are string and layout work per card export Measured 2026-12-21: focusPools 0.23 µs module against 0.25 TypeScript (fast lane, qr op 3).
- [ ] ➖ **Paperwork report tables** — `web/src/features/theatre/paperwork/reports.ts` — — — — ➖: the reports group instruments by colour and gel text, sort names and build the rows and problem strings, once per export; the only numbers are cutsPerSheet (a floor product) and one-line sums
- [ ] ➖ **Paperwork schedules** — `web/src/features/theatre/paperwork/schedules.ts` — — — — ➖: the schedule orders are string sorts (naturalCompare), the header and sheet cells are worksheet objects, and columnWidths is a share sum over a few columns, once per export
- [x] ✅ **MVR export and import** — `web/src/features/theatre/patch/mvr.ts` — stage 64 (6401 uuid hashes: FNV-1a from four seeds, in `mvr_hash.rs`, `stage/src/mvrHash.ts`) — `web/packages/stage/src/mvrHashWasm.check.ts` — hash32 runs in Rust; uuidOf keeps the hex and the UUID layout. ➖ for the rest: fixtureXml and mvrXml build XML text, gdtfTypesOf groups instrument types by their names, and parseMvr reads the file's XML through @rodeo.build/gdtf Measured 2026-12-21: uuidHashes 0.20 µs module against 0.15 TypeScript (fast lane, within 50 ns).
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
- [x] ✅ **Event stage** — `web/src/features/theatre/event/eventStage.ts` — stage stageLayout (stageLayout, minimizeLegs, stageDeck, stagePlug, stageSteps routed) — `web/packages/stage/src/stageLayoutWasm.check.ts` — pieceSolid (stage module 2, op 204) and stepsSolid (op 205, `rust/src/stage_layout.rs`) are routed, with a local copy of geom's prism there: 693 made-up pieces and steps equal to the bit, 0 differences (7 handed to the TypeScript: NaN and the like). Placed rotation done too: vwx scene3d.ts placed is op 1473 (rust/src/scene_place.rs), checked by web/packages/vwx/src/scene3dPlacedWasm.check.ts (6,000 placements, 0 differences; 300,000 triangles TypeScript 9.56 ms, module 3.19 ms). It runs where the 3D pieces are placed (model3d.ts, dxfSymbols3d.ts). The plan placement in eventStage.ts is the stage package's placed (detailShapes), already routed.
- [ ] ➖ **Inventory sums** — `web/src/features/theatre/docs/inventory.ts` — — — — equipmentRows and the stock totals are sums over a few items, and the XML read and write is text work; per dialog change
- [ ] ➖ **Layout room** — `web/src/features/theatre/connectcad/layoutRoom.ts` — stage layoutShapes (roomPath and roomWireframe routed) — — — — ringArea (stage layoutShapes.ts:21, a shoelace sum per room), the corner placement and the clean-up of corners are a few sums; per room drawn or hit-tested
- [ ] ➖ **Equipment rack 3D** — `web/src/features/theatre/connectcad/equipmentRack.ts` — stage rackShapes (rackDrawing routed) — — — — heldBy's power and weight sums over a rack's devices, placeOf, footOf and the rackUnder hit test are a few sums; rackDrawing is routed; per command or click

## Weak points

Held-data pass of 2026-12-21 (weakHeld): none of the list bullets below could take a held copy yet. The editor builds each
of their input arrays afresh on every call from the drawing or the show record (equipmentAt's `planned` from itemsIn and
placementOf; devicesOn; the sorted patch rows in audit.ts; sceneData(), which JSON-parses the show record on every call so
posesAt's scenes are new objects each scrub step; the outline and page lists in coverageMap.ts and labels.ts; hangLevels'
labels in linesetsUi.ts), so no array survives to key a held copy on, and a key would never hit. The way in is a cache in
the editor keyed by the drawing's revision (`doc.revision()`, vwx types.ts): the derived list is kept while the revision
holds, and the module holds that cached array under a key. That changes what the editor caches, so it is the lead's call
before any of these moves. Until then each bullet stays open with these numbers. Open after the weak-points pass of 2026-12-21 (warm, best of N; the machine was loaded, so the module figures vary by
about 2x between runs). Module figures are from the same check run as the TypeScript.

- Patch wizard: nothing changed this pass. planPatch 37.0 ms module against 37.5 TypeScript and numberUnits 42.8 against
  42.1: the time is the inOrder sort (localeCompare through naturalCompare), still TypeScript. conflicts 295 µs against
  352 (module faster). universeMap's used counts, 521 µs in the module, were never timed against TypeScript. numberUnits
  and numberChannels are counters: the crossing costs more than the loop.
- ConnectCAD equipment (2,000 items): hitEquipment 85 µs module against 49 TypeScript (was 127 against 45); it needs the
  items held in the module and sent when the list changes, not sent per pointer move (open). freeAt over 40 units 0.5
  against 0.1 (was 1.6); outlinesOf 387 against 105 (was 383 against 112; objects out, not on the fast lane).
- Schematic hits: not changed this pass. deviceHit over 200 devices 67.5 µs against 9.9; nearestSocket over 500
  candidates 17.1 against 10.2. Both need the devices held in the module (open).
- Label sheets: pageOutlines of 40 pages 53.5 µs module against 23.8 TypeScript (not changed this pass; open).
- Check Drawing: renumberIndexes of 2,000 points 162 µs module against 105 TypeScript (the points cross and the order
  comes back as indexes; open, needs the points held).
- Compare Cable List (300 circuits): compareList 215 µs module against 166 TypeScript; not changed this pass (the Maps
  and the crossing; open).
- Venue lineset hang plot levels (12 labels): hangLevels 1.22 µs module against 0.42 TypeScript (was 1.8 against 0.4).
  Now on the fast lane; the remaining gap is the flat copy and the fast call's answer. Kept routed for parity (open).
- 3D beam (36 segments): beamShape 1.58 µs module against 1.26 TypeScript (was 3.3 against 1.3). Fast lane; the 116
  numbers come back and the TypeScript builds 36 points (open).
- Audit (60 seeded show checks): overlapsOf 0.72 µs module against 0.10 TypeScript for 40 ranges (was 1.4 against 0.1).
  The fast lane's answer list costs more than the sweep (open).
- Beam coverage map (extent of 768 outline points): poolExtentOf about 6 µs module against 1.5 to 3 TypeScript (was 7.9
  against 0.6). The outline crosses per call (open; needs it held per redraw).
- DMX patch: not changed this pass. patchIssues of 2,000 rows 0.79 ms against 0.56 in TypeScript (the module's events
  are replayed into Sets in TypeScript); freeStart 0.084 against 0.059 (rows cross); universeCells level (open).
- Scene transitions: posesAt of 40 pieces 7.3 µs module against 4.1 (was 6.7 against 3.9): the scene table crosses per
  scrub step (open).

Resolved in the pass of 2026-12-21 and moved to their lines above: labelPlaces, ringAround, the MVR hash, focusPools,
doorOversOf and the transitions quad overlap. Their bullets are gone.

## Notes

The four files the Notes once listed have lines above. A piece id
that is an inherited object key ("constructor") reads the inherited value in TypeScript and NaN in the transitions
table; no real id is one.
