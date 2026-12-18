//! @rodeo.build/vwplugin in Rust: the Vectorworks plug-in reader (../src/read.ts) step for step, so it gives the TypeScript's
//! plug-in exactly, faster. Built to WebAssembly as ../vwplugin.wasm (`npx tsx scripts/rust.ts build vwplugin`), where
//! operation 0 reads [bytes]; as an rlib, `read_vw_plugin` gives the same plug-in to Rust programs.

pub mod read;
pub mod shape;

pub use read::{is_vw_plugin, looks_like_vectorscript, read_vw_plugin, VwParam, VwPlugin};

use rodeo_format::Value;

/// The module's operations, for @rodeo.build/format's wasm.ts: 0 readVwPlugin([bytes]); 1 controlPointsOf(the parameters'
/// kinds), as the index pairs shape::control_points_of gives; 2 objectShape(the sources).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => read_vw_plugin(input.at(0).as_bytes().unwrap_or(&[])).map(|p| p.to_value()),
        1 => Ok(Value::Nums(shape::control_points_of(&input))),
        2 => Ok(Value::Str(shape::object_shape(&input).to_string())),
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);
