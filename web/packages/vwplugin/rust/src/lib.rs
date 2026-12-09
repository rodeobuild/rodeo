//! @rodeo.build/vwplugin in Rust: the Vectorworks plug-in reader (../src/read.ts) step for step, so it gives the TypeScript's
//! plug-in exactly, faster. Built to WebAssembly as ../vwplugin.wasm (`npx tsx scripts/rust.ts build vwplugin`), where
//! operation 0 reads [bytes]; as an rlib, `read_vw_plugin` gives the same plug-in to Rust programs.

pub mod read;

pub use read::{is_vw_plugin, looks_like_vectorscript, read_vw_plugin, VwParam, VwPlugin};

use rodeo_format::Value;

/// The module's operations, for @rodeo.build/format's wasm.ts: 0 readVwPlugin([bytes]).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => read_vw_plugin(input.at(0).as_bytes().unwrap_or(&[])).map(|p| p.to_value()),
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);
