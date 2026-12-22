//! @rodeo.build/rvt in Rust: the Revit readers that work on bytes (src/rvtLevelFrames.ts, rvtRecordLevels.ts,
//! rvtRecordGrids.ts), step for step, so they give the TypeScript's values to the bit, faster. Built to WebAssembly as
//! ../rvt.wasm; the operations are numbered here and routed in the TypeScript (see src/wasm.ts).

pub mod atom_xml;
pub mod building;
pub mod building_probes;
pub mod building_stand;
pub mod building_voids;
pub mod bytes;
pub mod detect;
pub mod family_solids;
pub mod file;
pub mod form_elem;
pub mod global_ids;
pub mod grids;
pub mod ids;
pub mod levels;
pub mod openings;

use ids::Ids;
use rodeo_format::{Obj, Value};

fn part_of(input: &Value, i: usize) -> &[u8] {
    input.at(i).as_bytes().unwrap_or(&[])
}

/// The module's operations, for @rodeo.build/format's wasm.ts. Readers: 2 inflatePartition, 3 findGridLines,
/// 4 levelsOfPartitions, 5 gridsOfFile (a whole compound file: the grid lines of its partitions, read here), 6 levelsOfFile (the same for the levels). Probes (numbered from 20) for the internal functions: 20 placesOf, 21 findLevelFrames,
/// 22 findLevelsNamedBefore, 23 findLevelRecords, 24 readLevelRecord, 25 readLevelFrame; 30 ifcGlobalIds, 31 globalIdHex.
/// The family and file readers: 40 extrusionBoxesOf, 41 readRevit (routed, the five streams in), 42 familyFile (routed), 43 rvtFamilyExtrusions'
/// JSON (not routed), 44 familyExtrusionBoxes (not routed), 45 ifcOpenings (routed); probes 50 to 63 for their helpers
/// (the family partition, vecMm, boundsOf, parseStep, the wall and opening boxes and outlines, triangulate, signedVolume,
/// isClosed, boxTriangles, holeRays, isRevitName, isRevitModelName); 64 isRevitBytes (info.ts: the header and the directory sectors in).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        2 => {
            let out = grids::inflate_partition(part_of(&input, 0));
            Ok(Obj::new().set("bytes", Value::Bytes(out.bytes)).set("members", out.members).set("failed", out.failed).into())
        }
        3 => {
            let ids = Ids::from_value(input.at(1));
            let search = search_of(input.at(2));
            Ok(Value::Arr(grids::find_grid_lines(part_of(&input, 0), &ids, search).iter().map(|g| g.to_value()).collect()))
        }
        // the whole file: its Partitions streams inflated and searched in the module, the grid lines and the failed members
        5 => {
            let ids = Ids::from_value(input.at(1));
            let search = search_of(input.at(2));
            let out = grids::grid_lines_of_file(part_of(&input, 0), &ids, search)?;
            Ok(Obj::new().set("lines", Value::Arr(out.lines.iter().map(|g| g.to_value()).collect())).set("failed", out.failed).into())
        }
        // the whole file: its Partitions streams inflated and searched in the module, the levels they give (levelsOfFile)
        6 => {
            let ids = Ids::from_value(input.at(1));
            Ok(levels::level_records_value(&levels::levels_of_file(part_of(&input, 0), &ids)?))
        }
        4 => {
            let parts: Vec<&[u8]> = input.at(0).as_arr().unwrap_or(&[]).iter().map(|p| p.as_bytes().unwrap_or(&[])).collect();
            let ids = Ids::from_value(input.at(1));
            Ok(levels::level_records_value(&levels::levels_of_partitions(&parts, &ids)))
        }
        20 => {
            let part = part_of(&input, 0);
            let ids = Ids::from_value(input.at(1));
            let places = grids::places_of(part, &ids);
            let mut entries: Vec<(u32, Vec<usize>)> = places.into_iter().collect();
            // a Map keeps the order its keys were first set in: the scan finds each id first at its lowest place
            entries.sort_by_key(|(_, at)| at[0]);
            Ok(Value::Map(
                entries
                    .into_iter()
                    .map(|(id, at)| (Value::Num(id as f64), Value::Nums(at.into_iter().map(|a| a as f64).collect())))
                    .collect(),
            ))
        }
        21 => {
            let part = part_of(&input, 0);
            let ids = Ids::from_value(input.at(1));
            let places = grids::places_of(part, &ids);
            Ok(levels::level_frames_value(&levels::find_level_frames(part, &ids, &places, &levels::names_of(part))))
        }
        22 => {
            let part = part_of(&input, 0);
            let ids = Ids::from_value(input.at(1));
            let places = grids::places_of(part, &ids);
            Ok(levels::level_records_value(&levels::find_levels_named_before(part, &ids, &places, &levels::names_of(part))))
        }
        23 => {
            let part = part_of(&input, 0);
            let ids = Ids::from_value(input.at(1));
            let places = grids::places_of(part, &ids);
            Ok(levels::level_records_value(&levels::find_level_records(part, &ids, &places)))
        }
        24 => {
            let ids = Ids::from_value(input.at(2));
            Ok(match levels::read_level_record(part_of(&input, 0), num(input.at(1)) as i64, &ids) {
                Some(r) => r.to_value(),
                None => Value::Null,
            })
        }
        25 => Ok(match levels::read_level_frame(part_of(&input, 0), num(input.at(1)) as i64) {
            Some((name, elevation_feet, frame)) => Obj::new().set("name", name.as_str()).set("elevation_feet", elevation_feet).set("frame", frame as f64).into(),
            None => Value::Null,
        }),
        30 => match input.at(0).as_str() {
            Some(ifc) => Ok(global_ids::ifc_global_ids(ifc)),
            None => Err(rodeo_format::wasm::to_typescript("the IFC text is not a string UTF-8 can hold")),
        },
        31 => match input.at(0).as_str() {
            Some(id) => global_ids::global_id_hex(id).map(Value::Str),
            None => Err(rodeo_format::wasm::to_typescript("the GlobalId is not a string UTF-8 can hold")),
        },
        40 => {
            let part = part_of(&input, 0);
            let ids = Ids::from_value(input.at(1));
            Ok(Value::Arr(family_solids::extrusion_boxes_of(part, &ids).iter().map(|b| b.to_value()).collect()))
        }
        // routed readers (rvt.ts, rvtFormElem.ts, rvtFamilySolids.ts, rvtOpenings.ts)
        41 => file::read_revit(&input),
        42 => form_elem::family_file(part_of(&input, 0), input.at(1)),
        43 => match input.at(0).as_str() {
            Some(json) => family_solids::family_extrusions(&json.encode_utf16().collect::<Vec<u16>>()),
            None => Err(rodeo_format::wasm::to_typescript("the saved parameters are not a string UTF-8 can hold")),
        },
        44 => family_solids::family_extrusion_boxes(part_of(&input, 0), &Ids::from_value(input.at(1))),
        45 => match input.at(0).as_str() {
            Some(text) => Ok(openings::if_openings_value(text)),
            None => Err(rodeo_format::wasm::to_typescript("the IFC text is not a string UTF-8 can hold")),
        },
        // rvtBuilding.ts: revitBuilding (70) and revitBuildingVoids (71); input [read, fileName, grids, levels, ifcText, csgMax].
        // Where the IFC text is first wanted the call answers `needIfc` and keeps the run: the caller makes the text and calls 65
        // with it, which finishes the same run (the input is read once, and the elements are made once, not again from the start).
        70 | 71 => {
            // a run left waiting (its caller never sent the text: making it threw) is let go here
            // (a waiting run is counted as held by the module, rodeo_held, so the glue does not start the module afresh while it waits)
            if building::WAITING.with(|w| w.borrow_mut().take()).is_some() {
                rodeo_format::wasm::release(1);
            }
            let mut input = input;
            let read = take_at(&mut input, 0);
            let grids = take_at(&mut input, 2);
            let levels = take_at(&mut input, 3);
            let file_name = input.at(1).as_str().unwrap_or("").to_string();
            let ifc = input.at(4).as_str();
            let csg_max = input.at(5).as_f64().unwrap_or(f64::INFINITY);
            match building::begin(read, &file_name, grids, &levels, ifc, csg_max) {
                Ok(building::Begun::Done(run)) => Ok(run_answer(run, op == 71)),
                Ok(building::Begun::Waiting(held)) => {
                    building::WAITING.with(|w| *w.borrow_mut() = Some((op == 71, held)));
                    rodeo_format::wasm::hold(1);
                    Ok(Obj::new().set("needIfc", true).into())
                }
                Err(building::Stop::Ts(why)) => Err(rodeo_format::wasm::to_typescript(&why)),
                Err(building::Stop::NeedIfc) => Err(rodeo_format::wasm::to_typescript("the IFC text was asked for twice")),
            }
        }
        // the second pass of 70 or 71 (see above): the IFC text in, the run it began finished
        65 => {
            let Some(text) = input.at(0).as_str() else {
                return Err(rodeo_format::wasm::to_typescript("the IFC text is not a string UTF-8 can hold"));
            };
            let Some((voids, held)) = building::WAITING.with(|w| w.borrow_mut().take()) else {
                return Err(rodeo_format::wasm::to_typescript("no revitBuilding run waits for its IFC text"));
            };
            rodeo_format::wasm::release(1);
            match building::finish(held, text) {
                Ok(run) => Ok(run_answer(run, voids)),
                Err(building::Stop::Ts(why)) => Err(rodeo_format::wasm::to_typescript(&why)),
                Err(building::Stop::NeedIfc) => Err(rodeo_format::wasm::to_typescript("the IFC text was asked for twice")),
            }
        }
        72..=99 => building_probes::probe(op, &input).unwrap_or_else(|| Err(format!("no operation {op}"))),
        // probes (rvtFormElem.ts, rvtOpenings.ts) and the name tests (rvt.ts)
        50 => Ok(form_elem::family_partition(part_of(&input, 0), &form_elem::class_of_of(input.at(1))).to_value()),
        51 => Ok(Value::Nums(form_elem::vec_mm(vec3_of(input.at(0))).to_vec())),
        52 => Ok(match form_elem::bounds_of(&boxes_of(input.at(0))) {
            Some((min, max)) => Obj::new().set("min", Value::Nums(min.to_vec())).set("max", Value::Nums(max.to_vec())).into(),
            None => Value::Null,
        }),
        53 => match input.at(0).as_str() {
            Some(text) => Ok(openings::step_value(&openings::parse_step(text))),
            None => Err(rodeo_format::wasm::to_typescript("the STEP text is not a string UTF-8 can hold")),
        },
        54 => Ok(openings::probe_wall_frame_of(input.at(0))),
        55 => Ok(openings::probe_opening_box_in(input.at(0), input.at(1))),
        56 => Ok(openings::probe_outline_in(input.at(0), input.at(1))),
        57 => Ok(Value::Nums(openings::triangulate(&openings::faces_of(input.at(0))))),
        58 => Ok(Value::Num(openings::signed_volume(&openings::nums_of(input.at(0))))),
        59 => Ok(Value::Bool(openings::is_closed(&openings::nums_of(input.at(0))))),
        60 => Ok(openings::probe_box_triangles(input.at(0), input.at(1))),
        61 => Ok(openings::probe_hole_rays(input.at(0), input.at(1), input.at(2))),
        62 => Ok(Value::Bool(file::is_revit_name(input.at(0).as_str().unwrap_or("")))),
        63 => Ok(Value::Bool(file::is_revit_model_name(input.at(0).as_str().unwrap_or("")))),
        // info.ts's isRevitBytes (the OLE signature and the BasicFileInfo name): the bytes in, yes or no
        64 => Ok(Value::Bool(detect::is_revit_bytes(part_of(&input, 0), part_of(&input, 1)))),
        _ => Err(format!("no operation {op}")),
    }
}

/// Item `i` of a call's input, moved out (so the read is not copied).
fn take_at(input: &mut Value, i: usize) -> Value {
    match input {
        Value::Arr(a) => a.get_mut(i).map_or(Value::Undefined, |v| v.take()),
        _ => Value::Undefined,
    }
}

/// The answer of op 70 (the model) or 71 (the model and its voids).
fn run_answer(run: building::Run, voids: bool) -> Value {
    if voids {
        Obj::new().set("voids", Value::Arr(run.voids.iter().map(|r| r.to_value()).collect())).set("model", run.model).into()
    } else {
        run.model
    }
}

fn num(v: &Value) -> f64 {
    v.as_f64().unwrap_or(f64::NAN)
}

/// A triple from a number list (the first three numbers; a missing one is 0, as the probes' inputs always give three).
fn vec3_of(v: &Value) -> [f64; 3] {
    let n = openings::nums_of(v);
    [n.first().copied().unwrap_or(0.0), n.get(1).copied().unwrap_or(0.0), n.get(2).copied().unwrap_or(0.0)]
}

/// The boxes of a list of { min, max } triples.
fn boxes_of(v: &Value) -> Vec<([f64; 3], [f64; 3])> {
    match v {
        Value::Arr(items) => items.iter().map(|b| (vec3_of(b.get("min")), vec3_of(b.get("max")))).collect(),
        _ => Vec::new(),
    }
}

/// findGridLines' optional search: { name, frameMin, frameMax }, the default when there is none.
fn search_of(v: &Value) -> grids::Search {
    match v {
        Value::Obj(_) => grids::Search {
            name: num(v.get("name")) as i64,
            frame_min: num(v.get("frameMin")) as i64,
            frame_max: num(v.get("frameMax")) as i64,
        },
        _ => grids::DEFAULT_SEARCH,
    }
}

rodeo_format::exports!(call);
