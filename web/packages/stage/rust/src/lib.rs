//! @rodeo.build/stage in Rust: each module ports one of ../src's modules step for step (packages/RUST.md), so it gives
//! the TypeScript's values exactly. Built to WebAssembly as ../stage.wasm.
//!
//! Operations: op / 100 names the module, op % 100 its own operation. Module 0 is detailShapes (ops 1 to 99).
//! Module 1 is stageShapes (ops 101 to 199: stageDeck, stagePlug, stageSteps, rampFloorLength, stageRamp and
//! ropeAndStanchion, in stage_shapes.rs). Module 2 is stageLayout (ops 201 to 299), module 3 photometry (ops 301 to 399:
//! poolRing, statsOf, luxOn, coverage, planWash at 305 in wash_plan.rs, and the light coverage map's picture at 306 in coverage_image.rs). Module 4 is the lighting devices (401 the
//! outline, 402 lensHeight, in lighting.rs) and module 5 is lightHeight's layerTop (501, in light_height.rs).
//! Module 7 is rackRulerShapes' rackRuler (701, in rack_ruler.rs; the ConnectCAD shapes start at module 6 for rackShapes).
//! Module 8 is rackElevationShapes' rackRows, rackElevation and equipmentDetail (801 to 803, in rack_elevation.rs).
//! Module 9 is legendShapes' legendLayout (901, in legend_shapes.rs). Module 10 is layoutShapes' room builders (1001 to
//! 1004, in layout_shapes.rs); cable_length.rs holds gapBetween, which has no operation of its own yet. Module 11 is
//! panelLayoutShapes' builders (1101 to 1106, in panel_layout.rs). Module 12 is externalShapes' arrayPlaces and
//! externalSockets (1201 and 1202, in external_shapes.rs). Module 14 is cableSheetShapes (1401 cablingMarks, in cable_sheet.rs).
//! Module 15 is ccadShapes' loop helpers and builders (1501 to 1507: pathLength, along, simplify, crossings, hopped, loopArc
//! and rowSlots, in ccad_shapes.rs).
//! Module 16 is hopOver's straightPieces and hopArc (1601 and 1602, in hop_over.rs). Module 17 is cableRouteShapes (1701 to
//! 1710, in cable_route.rs). Module 18 is rerouteShapes' busSteps (1801, in reroute_shapes.rs). Module 19 is panelShapes'
//! nextPorts (1901, in panel_shapes.rs). Module 20 is photometerShapes' gridPoints (2001, in photometer_shapes.rs).
//! Module 21 is rigShapes' straightTruss, curvedTruss, junction and tower, then the ladders, lighting pipe, distributed load,
//! bridle and symbols (2101 to 2114, in rig_shapes.rs). Module 25 is tapeShapes' dimensionTape (2501, in tape_shapes.rs).
//! Module 22 is gdtShapes' featureControlFrame (2201, in gdt_shapes.rs).
//! Module 40 is sightlineSeats' seatsOf (4001, in sightline_seats.rs). Module 41 is sightlineCoverage's coverageGrid (4101,
//! in sightline_coverage.rs). Module 42 is loadBeam's solveBeam (4201, in beam_loads.rs).
//! in sightline_coverage.rs). Module 42 is loadBeam's solveBeam (4201, in beam_loads.rs). Module 44 is sightlineMasking's
//! solveMasking (4401, in sightline_masking.rs). Module 43 is loadPower's balancePhases (4301, in power_balance.rs).
//! in sightline_coverage.rs). Module 42 is loadBeam's solveBeam (4201, in beam_loads.rs). Module 44 is sightlineMasking's
//! solveMasking (4401, in sightline_masking.rs); module 43 is loadPower (not yet).
//! Module 45 is sightlineRake's solveRake (4501, in sightline_rake.rs).
//! Module 45 is sightlineRake's solveRake (4501, in sightline_rake.rs). Module 47 is numberingShapes' numberingOrder
//! (4701, in numbering_order.rs). Module 46 is venueShapes' venueParts (4601, in venue_shapes.rs). Module 48 is
//! hangingNumbering's numberOrder, unitNumbers, positionUnder and hungWeight (4801 to 4804, in hanging_numbering.rs).
//! Module 49 is venueLinesets' linesetProblems and newLinesets (4901 and 4902, in venue_linesets.rs).
//! Module 50 is loadPositions' positionsOf (5001, in load_positions.rs). Module 51 is venueSection's beams (5101, in
//! venue_section.rs).
//! Module 52 is the Scene Shop: shop/cutlist.ts's cutStock, nestSheets, costOf and the whole cut list (5201 to 5204, in
//! shop_cutlist.rs), and shop/flats.ts's flatParts, platformParts, legPositions, joistCount and sheetPieces (5205 to 5209,
//! in shop_flats.rs).
//! Module 53 is transitions.ts's scene geometry (5301 to 5308, in transitions.rs): posesAt, footprint, overlap, clashesAt,
//! sweep, moveMatrix, spikes and rectangleOf.
//! Module 55 is magicSheet.ts's layout numbers (5501 to 5504, in magic_sheet.rs): dotsOf, clearSpot, boxOf's core and the rows.
//! Module 58 is schematicHits.ts's hit tests (5801 and 5802, in schematic_hits.rs): deviceHit and nearestSocket.
//! Module 57 is connectcadEquipment.ts's sums (5701 to 5704, in connectcad_equipment.rs): freeAt, hitEquipment, outlinesOf, belowRack;
//! its held forms are 5707 (hit) and 5708 (freeAt) over module 66's held lists (6601 hold, 6602 drop, in held_lists.rs).
//! Module 58's deviceHit has a held fast form at 5803; module 60's renumberOrder has a held form at 6004.
//! Module 56 is patchPlan.ts's wizard maps (5601 to 5605, in patch_plan.rs): conflictPairs, universeUsed, planPlace, unitNumbers, channelNumbers.
//! Module 54 is dmxPatch.ts's patch sums (5401 to 5405, in dmx_patch.rs): patchIssues, universeCells, patchRun, freeStart and nextConflict.

pub mod held_lists;
pub mod beam_loads;
pub mod cable_length;
pub mod coverage_image;
pub mod sightline_coverage;
pub mod numbering_order;
pub mod power_balance;
pub mod sightline_rake;
pub mod sightline_masking;
pub mod sightline_seats;
pub mod cable_route;
pub mod cable_ways;
pub mod ccad_shapes;
pub mod circuit_redraw;
pub mod circuit_text;
pub mod circuit_joins;
pub mod gdt_shapes;
pub mod hop_over;
pub mod hole_note;
pub mod weld_shapes;
pub mod screen_shapes;
pub mod tape_shapes;
pub mod detail;
pub mod adapter_slots;
pub mod cable_sheet;
pub mod detail_shapes;
pub mod external_shapes;
pub mod layout_shapes;
pub mod rack_elevation;
pub mod legend_shapes;
pub mod light_height;
pub mod lighting;
pub mod panel_layout;
pub mod panel_shapes;
pub mod photometer_shapes;
pub mod photometry;
pub mod rack_ruler;
pub mod reroute_shapes;
pub mod rig_shapes;
pub mod rig_solids;
pub mod lectern_shapes;
pub mod stage_layout;
pub mod stage_shapes;
pub mod wash_plan;
pub mod cable_shapes;
pub mod linear_material;
pub mod gang_shapes;
pub mod video_camera;
pub mod focus_path;
pub mod equipment_key;
pub mod screen_extra;
pub mod soft_goods_shapes;
pub mod da_shapes;
pub mod rack_shapes;
pub mod venue_shapes;
pub mod hanging_numbering;
pub mod venue_linesets;
pub mod load_positions;
pub mod venue_section;
pub mod shop_cutlist;
pub mod shop_flats;
pub mod transitions;
pub mod dmx_patch;
pub mod patch_plan;
pub mod connectcad_equipment;
pub mod schematic_hits;
pub mod label_sheet;
pub mod audit_numbers;
pub mod beam_shape;
pub mod check_shapes;
pub mod list_compare;
pub mod mvr_hash;
pub mod marker_shapes;
pub mod magic_sheet;

use rodeo_format::Value;

/// The module's operations: op / 100 is the module, op % 100 its own operation.
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    let own = op % 100;
    match op / 100 {
        0 => match own {
            // the shapes in detail_shapes.rs (ops 4, 5, 8, 9, 10 and 12 to 15); the rest, placed included, in detail.rs
            4 | 5 | 8 | 9 | 10 | 12..=15 => detail_shapes::call(own, &input),
            _ => detail::call(own, &input),
        },
        1 => stage_shapes::call(own, &input),
        2 => stage_layout::call(own, &input),
        3 => photometry::call(own, &input),
        4 => lighting::call(own, &input),
        5 => light_height::call(own, &input),
        7 => rack_ruler::call(own, &input),
        9 => legend_shapes::call(own, &input),
        8 => rack_elevation::call(own, &input),
        10 => layout_shapes::call(own, &input),
        11 => panel_layout::call(own, &input),
        12 => external_shapes::call(own, &input),
        13 => adapter_slots::call(own, &input),
        14 => cable_sheet::call(own, &input),
        15 => ccad_shapes::call(own, &input),
        16 => hop_over::call(own, &input),
        17 => match own {
            11..=14 => cable_ways::call(own, &input),
            _ => cable_route::call(own, &input),
        },
        18 => reroute_shapes::call(own, &input),
        19 => panel_shapes::call(own, &input),
        20 => photometer_shapes::call(own, &input),
        21 => rig_shapes::call(own, &input),
        22 => gdt_shapes::call(own, &input),
        // weldingSymbol (op 2301): weld_shapes.rs
        // ledScreen (op 2401): screen_shapes.rs
        // ledScreen (2401), videoScreen (2402), blendedScreen (2403); television (2404) and blendAreas (2405): screen_extra.rs
        24 => match own {
            4 | 5 => screen_extra::call(own, &input),
            _ => screen_shapes::call(own, &input),
        },
        25 => tape_shapes::call(own, &input),
        // cableShapes' between (2601) and cable (2602): cable_shapes.rs
        26 => cable_shapes::call(own, &input),
        // softGoodsShapes' softGoods (2701): soft_goods_shapes.rs
        27 => soft_goods_shapes::call(own, &input),
        40 => sightline_seats::call(own, &input),
        41 => sightline_coverage::call(own, &input),
        42 => beam_loads::call(own, &input),
        43 => power_balance::call(own, &input),
        44 => sightline_masking::call(own, &input),
        45 => sightline_rake::call(own, &input),
        46 => venue_shapes::call(own, &input),
        48 => hanging_numbering::call(own, &input),
        49 => venue_linesets::call(own, &input),
        50 => load_positions::call(own, &input),
        51 => venue_section::call(own, &input),
        52 => match own {
            1..=4 => shop_cutlist::call(own, &input),
            5..=9 => shop_flats::call(own, &input),
            _ => Err(format!("no operation {op}")),
        },
        47 => numbering_order::call(own, &input),
        // transitions.ts's scene geometry: posesAt to moveMatrix and rectangleOf (5301 to 5308, in transitions.rs)
        53 => transitions::call(own, &input),
        // dmxPatch.ts's patch sums: patchIssues, universeCells, patchRun, freeStart and nextConflict (5401 to 5405, in dmx_patch.rs)
        54 => dmx_patch::call(own, &input),
        // patch.ts's wizard maps: conflictPairs, universeUsed, planPlace, unitNumbers and channelNumbers (5601 to 5605, in patch_plan.rs)
        56 => patch_plan::call(own, &input),
        // connectcadEquipment.ts's sums: freeAt, hitEquipment, outlinesOf and belowRack (5701 to 5704, in connectcad_equipment.rs)
        57 => connectcad_equipment::call(own, &input),
        66 => held_lists::call(own, &input),
        // schematic.ts's hit tests: deviceHit and nearestSocket (5801 and 5802, in schematic_hits.rs)
        58 => schematic_hits::call(own, &input),
        // labelSheet.ts's sheet sums: labelPlaces, sheetFlags and pageOutlines' axis tables (5901, 5902 and 5904, in label_sheet.rs)
        59 => label_sheet::call(own, &input),
        // checkShapes.ts's geometry: ringAround, grown and renumberIndexes (6001 to 6003, in check_shapes.rs)
        60 => check_shapes::call(own, &input),
        // listShapes.ts's compareList, the cable list against the drawing's circuits (6101, in list_compare.rs)
        61 => list_compare::call(own, &input),
        // audit.ts's overlapping DMX ranges and the door fit of each piece (6201, 6202, in audit_numbers.rs)
        62 => audit_numbers::call(own, &input),
        // beamShape.ts's cone of an instrument's beam on the floor (6301, in beam_shape.rs)
        63 => beam_shape::call(own, &input),
        // mvr.ts's uuid hashes (6401, in mvr_hash.rs)
        64 => mvr_hash::call(own, &input),
        65 => marker_shapes::call(own, &input),
        // magicSheet.ts's layout numbers: dotsOf, clearSpot, boxOf's core and magicLayout's rows (5501 to 5504, in magic_sheet.rs)
        55 => magic_sheet::call(own, &input),
        // linearMaterial (op 2801): linear_material.rs
        33 => cable_length::call(own, &input),
        34 => da_shapes::call(own, &input),
        // rigSolids.ts's truss, tower, junction and pipe member loops (3501 to 3505): rig_solids.rs
        35 => rig_solids::call(own, &input),
        // lecternShapes.ts's highestAt, viewFaces and lecternSize (3601 to 3603): lectern_shapes.rs
        36 => lectern_shapes::call(own, &input),
        // rackShapes.ts's frameFront, firstFreeSlot, firstFreeUnit, rackDrawing, the frame dividers and leanBack (601 to 606)
        6 => rack_shapes::call(own, &input),
        28 => linear_material::call(own, &input),
        // twoFer (op 2901): gang_shapes.rs
        29 => gang_shapes::call(own, &input),
        // cameraPlan (op 3001): video_camera.rs
        30 => video_camera::call(own, &input),
        // focusTargets (op 3201): focus_path.rs
        31 => equipment_key::call(own, &input),
        32 => focus_path::call(own, &input),
        23 => match own {
            1 => weld_shapes::call(&input),
            _ => Err(format!("no operation {op}")),
        },
        _ => Err(format!("no operation {op}")),
    }
}

/// The fast lane (rodeo_format::wasm::fast_call): the number-only operations, the same op numbers as `call`, the same
/// answers to the bit (each arm calls the same function as the general call). false for an op with no fast form, which the
/// TypeScript then reads through its general call or its body.
pub fn fast(op: u32, input: &[f64], out: &mut Vec<f64>) -> bool {
    let own = op % 100;
    match op / 100 {
        16 => hop_over::fast(own, input, out),
        20 => photometer_shapes::fast(own, input, out),
        26 => cable_shapes::fast(own, input, out),
        // poolExtentOf (307): the outline points, flat
        3 if own == 7 => {
            out.extend(coverage_image::pool_extent_of(input));
            true
        }
        // poolExtent of the instruments' outlines (308): their rays reduced in place, the extent flat
        3 if own == 8 => match photometry::pool_extent_outlines(input) {
            Some(extent) => {
                out.extend(extent);
                true
            }
            None => false,
        },
        // outlineSteps (5904): the axis tables of a sheet's outlines (label_sheet.rs)
        59 if own == 4 && input.len() == 8 => {
            label_sheet::outline_steps_into(input, out);
            true
        }
        // hangLevels (4903): the labels, flat
        49 if own == 3 => push_value(venue_linesets::hang_levels(input), out),
        // patchIssues (5401): the sorted rows in, the problems as [row, issue] pairs out (dmx_patch.rs)
        54 if own == 1 => {
            out.extend(dmx_patch::patch_issues(input));
            true
        }
        // universeCells (5402): the end, then the universe's rows (address, span, channel code, id code); a code per address
        54 if own == 2 => match input.split_first() {
            Some((&end, rows)) if rows.len() % 4 == 0 => {
                dmx_patch::universe_cells_into(rows, end, out);
                true
            }
            _ => false,
        },
        // freeStart (5404): the span, then the rows (universe, address, span, patched, skip); the universe and address out
        54 if own == 4 => match input.split_first() {
            Some((&span, rows)) if rows.len() % 5 == 0 => {
                let (universe, address) = dmx_patch::free_start(rows, span);
                out.push(universe);
                out.push(address);
                true
            }
            _ => false,
        },
        // posesAt (5301): t, then the pose table; x, y, deg, out for each piece
        53 if own == 1 && !input.is_empty() => {
            transitions::poses_into(&input[1..], input[0], out);
            true
        }
        // overlap (5303): [count of the first polygon's numbers, its numbers, the second's]
        53 if own == 3 => match input.split_first() {
            Some((&na, rest)) if na >= 0.0 && (na as usize) <= rest.len() => {
                let (a, b) = rest.split_at(na as usize);
                let poly = |v: &[f64]| -> Vec<[f64; 2]> { v.chunks_exact(2).map(|c| [c[0], c[1]]).collect() };
                out.push(if transitions::overlap(&poly(a), &poly(b)) { 1.0 } else { 0.0 });
                true
            }
            _ => false,
        },
        // freeAt (5701): the taken units then the query; hitEquipment (5702): the items then the point; belowRack (5704)
        57 => match own {
            1 if input.len() >= 3 => {
                let (taken, query) = input.split_at(input.len() - 3);
                out.push(connectcad_equipment::free_of(taken, query));
                true
            }
            2 if input.len() >= 2 => {
                let (items, p) = input.split_at(input.len() - 2);
                out.push(connectcad_equipment::hit_equipment(items, (p[0], p[1])));
                true
            }
            4 => {
                out.push(connectcad_equipment::below_rack(input));
                true
            }
            // hitHeld (5707) and freeHeld (5708): the held forms, the list kept under its key in module 66
            _ => connectcad_equipment::fast(own, input, out),
        },
        // ringAround (6001): the centre x and y, the radius, the count
        60 if own == 1 && input.len() == 4 => {
            out.extend(check_shapes::ring_around(input[0], input[1], input[2], input[3]));
            true
        }
        // the two number loops of the audit: the flat ranges, the flat pieces
        // overlapsOf ranges (6201): written straight into the answer (audit_numbers::overlaps_into), no copy of the input
        62 if own == 1 => {
            audit_numbers::overlaps_into(input, out);
            true
        }
        62 if own == 2 => via(audit_numbers::call, own, vec![Value::F64s(input.to_vec())], out),
        // beamShape (6301) and the MVR UUID hashes (6401): the numbers, flat
        58 => schematic_hits::fast(own, input, out),
        63 if own == 1 => push_value(beam_shape::beam_shape(input), out),
        64 if own == 1 => push_value(mvr_hash::uuid_hashes(input), out),
        // sectionMarker (6502) and slopeDimension (6518): the drawing's flat encoding
        65 => marker_shapes::fast(own, input, out),
        _ => false,
    }
}

/// The numbers of an answer, written to `out`: a list of numbers, one number, or a flag. false for any other answer.
fn push_value(v: Value, out: &mut Vec<f64>) -> bool {
    match v {
        Value::F64s(x) => {
            out.extend_from_slice(&x);
            true
        }
        Value::Num(n) => {
            out.push(n);
            true
        }
        Value::Bool(b) => {
            out.push(if b { 1.0 } else { 0.0 });
            true
        }
        _ => false,
    }
}

/// The fast lane's generic form for the ops that take one numbers argument: the op's own call on `args` (the layout the
/// general call's arguments have), its numeric answer written to `out`. false where the answer is not numbers or the call errs.
fn via(f: fn(u32, &Value) -> Result<Value, String>, own: u32, args: Vec<Value>, out: &mut Vec<f64>) -> bool {
    match f(own, &Value::Arr(args)) {
        Ok(v) => push_value(v, out),
        Err(_) => false,
    }
}

rodeo_format::exports!(call, fast);
