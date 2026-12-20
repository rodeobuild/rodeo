//! @rodeo.build/ms3d in Rust: the MilkShape 3D reader (../src/read.ts) step for step, so it gives the TypeScript's model
//! exactly, faster. Built to WebAssembly as ../ms3d.wasm (`npx tsx scripts/rust.ts build ms3d`), where operation 0 reads
//! [bytes, name, files]; as an rlib, `read_ms3d` gives the same model to Rust programs.

pub mod read;
mod flat;

pub use read::read_ms3d;
use rodeo_format::Value;

/// The picked files as a Map gives them, as name and bytes pairs in the Map's order.
fn files_of(v: &Value) -> Vec<(&str, &[u8])> {
    v.entries().into_iter().filter_map(|(k, f)| Some((k.as_str()?, f.as_bytes()?))).collect()
}

/// The module's operations, for @rodeo.build/format's wasm.ts: 0 reads [bytes, name, files].
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => read_ms3d(input.at(0).as_bytes().unwrap_or(&[]), input.at(1).as_str().unwrap_or(""), &files_of(input.at(2))),
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);
