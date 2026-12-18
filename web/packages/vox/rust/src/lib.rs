//! @rodeo.build/vox in Rust: the MagicaVoxel reader (../src/read.ts) step for step, so it gives the TypeScript's model
//! exactly, faster. Built to WebAssembly as ../vox.wasm (`npx tsx scripts/rust.ts build vox`), where operation 0 reads
//! [bytes, name] and operation 1 reads [bytes, name, merge]; as an rlib, `read_vox` and `read_vox_with` give the same
//! model to Rust programs.

pub mod model;
pub mod read;

pub use model::model_of;
pub use read::{read_vox, read_vox_with};
use rodeo_format::Value;

/// The module's operations, for @rodeo.build/format's wasm.ts: 0 reads [bytes, name]; 1 reads [bytes, name, merge];
/// 2 makes the model of a raw one (the answer of 0 or 1: model::model_of, index.ts's modelOf).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    let bytes = input.at(0).as_bytes().unwrap_or(&[]);
    let name = input.at(1).as_str().unwrap_or("");
    match op {
        0 => read_vox(bytes, name),
        1 => read_vox_with(bytes, name, input.at(2).as_bool().unwrap_or(true)),
        2 => Ok(model_of(&input)),
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);
