//! @rodeo.build/skp in Rust: the parts of the SketchUp reader this package does by hand (../src/skpGeo.ts,
//! skpViews.ts and read.ts's text helpers), step for step, so they give the TypeScript's values exactly. Built to
//! WebAssembly as ../skp.wasm (`npx tsx scripts/rust.ts build skp`). Operation 0 reads a file's location; 1 to 4
//! are the per-call helpers (skpGeoreference, skpView, readReason, lengthText), which the TypeScript does not route.

pub mod classic;
pub mod geo;
pub mod geometry;
pub mod text;
pub mod views;

use rodeo_format::Value;

/// The module's operations, for @rodeo.build/format's wasm.ts:
/// 0 readSkpLocation(bytes); 1 skpGeoreference(location); 2 skpView([name, camera]); 3 readReason(why);
/// 4 lengthText([millimetres, units]); 5 writeNodeGeometry(the node's pieces, flat: write.ts's emitRouted feeds openskp).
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
        5 => Ok(geometry::write_node(&input)),
        6 => classic::write(&input),
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);
