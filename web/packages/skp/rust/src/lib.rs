//! @rodeo.build/skp in Rust: the parts of the SketchUp reader this package does by hand (../src/skpGeo.ts,
//! skpViews.ts and read.ts's text helpers), step for step, so they give the TypeScript's values exactly. Built to
//! WebAssembly as ../skp.wasm (`npx tsx scripts/rust.ts build skp`). Operation 0 reads a file's location; 1 to 4
//! are the per-call helpers (skpGeoreference, skpView, readReason, lengthText), which the TypeScript does not route.

pub mod classic;
pub mod deflate;
mod fast;
pub mod geo;
pub mod geometry;
pub mod text;
pub mod views;
pub mod vff;
pub mod zip;

use rodeo_format::{wasm::to_typescript, Value};

/// The module's operations, for @rodeo.build/format's wasm.ts:
/// 0 readSkpLocation(bytes); 1 skpGeoreference(location); 2 skpView([name, camera]); 3 readReason(why);
/// 4 lengthText([millimetres, units]); 5 writeNodeGeometry(the node's pieces, flat: write.ts's emitRouted feeds openskp);
/// 6 classic::write (the 2017 file); 7 vff::round_trip({bytes, containers}): a VFF record stream parsed and encoded again;
/// 8 vff::finish_blank({modelDat, nextId}): the blank drawing's model.dat (the 2025 writer's Template.build and finalize);
/// 9 deflate({data, level, mem}): fflate's deflateSync bytes (deflate.rs), the TypeScript working out mem from the length;
/// 10 zip({header, entries}): a SketchUp 2025 file from its header and archive entries (zip.rs, openskp's buildSkp).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => Ok(geo::read_skp_location(input.as_bytes().unwrap_or(&[]))),
        1 => Ok(geo::skp_georeference(&input)),
        2 => Ok(views::skp_view(input.at(0), input.at(1))),
        3 => match &input {
            Value::Str(why) => Ok(Value::Str(text::read_reason(why))),
            _ => Err(rodeo_format::wasm::to_typescript("why is not a plain string")),
        },
        4 => {
            let mm = input.at(0).as_f64().unwrap_or(f64::NAN);
            match input.at(1) {
                Value::Str(units) => text::length_text(mm, Some(units.as_str())).map(Value::Str),
                Value::Null | Value::Undefined => text::length_text(mm, None).map(Value::Str),
                _ => Err(rodeo_format::wasm::to_typescript("units is not a plain string")),
            }
        }
        5 => Ok(geometry::write_node(input)),
        6 => classic::write(input),
        7 => vff::round_trip(&input),
        8 => vff::finish_blank(&input),
        9 => deflate_op(&input),
        10 => zip::zip_op(&input),
        _ => Err(format!("no operation {op}")),
    }
}

/// Operation 9: fflate's deflateSync bytes of `data` at `level`, with the hash bits `mem` the TypeScript picked from the length
fn deflate_op(input: &Value) -> Result<Value, String> {
    let data = input.get("data").as_bytes().ok_or_else(|| to_typescript("no data"))?;
    let level = input.get("level").as_f64().ok_or_else(|| to_typescript("no level"))?;
    let mem = input.get("mem").as_f64().ok_or_else(|| to_typescript("no mem"))?;
    if level.fract() != 0.0 || !(0.0..=9.0).contains(&level) || mem.fract() != 0.0 || !(0.0..=24.0).contains(&mem) {
        return Err(to_typescript("level or mem out of range"));
    }
    match deflate::deflate(data, level as u32, mem as u32) {
        Some(bytes) => Ok(Value::Bytes(bytes)),
        None => Err(to_typescript("deflate gave up")),
    }
}

rodeo_format::exports!(call);
