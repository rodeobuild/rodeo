//! @rodeo.build/rvt in Rust: the Revit readers that work on bytes (src/rvtLevelFrames.ts, rvtRecordLevels.ts,
//! rvtRecordGrids.ts), step for step, so they give the TypeScript's values to the bit, faster. Built to WebAssembly as
//! ../rvt.wasm; the operations are numbered here and routed in the TypeScript (see src/wasm.ts).

pub mod bytes;
pub mod family_solids;
pub mod global_ids;
pub mod grids;
pub mod ids;
pub mod levels;

use ids::Ids;
use rodeo_format::{Obj, Value};

fn part_of(input: &Value, i: usize) -> &[u8] {
    input.at(i).as_bytes().unwrap_or(&[])
}

/// The module's operations, for @rodeo.build/format's wasm.ts. Readers: 2 inflatePartition, 3 findGridLines,
/// 4 levelsOfPartitions. Probes (numbered from 20) for the internal functions: 20 placesOf, 21 findLevelFrames,
/// 22 findLevelsNamedBefore, 23 findLevelRecords, 24 readLevelRecord, 25 readLevelFrame.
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
            Ok(levels::level_frames_value(&levels::find_level_frames(part, &ids, &places)))
        }
        22 => {
            let part = part_of(&input, 0);
            let ids = Ids::from_value(input.at(1));
            let places = grids::places_of(part, &ids);
            Ok(levels::level_records_value(&levels::find_levels_named_before(part, &ids, &places)))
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
        _ => Err(format!("no operation {op}")),
    }
}

fn num(v: &Value) -> f64 {
    v.as_f64().unwrap_or(f64::NAN)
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
