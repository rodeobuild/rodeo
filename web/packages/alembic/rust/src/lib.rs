//! @rodeo.build/alembic in Rust: the Ogawa reader (../src/read.ts) step for step, so it gives the TypeScript's parts
//! and facts exactly, faster. Built to WebAssembly as ../alembic.wasm (`npx tsx scripts/rust.ts build alembic`),
//! where operation 0 reads [bytes, name] (a MeshModel) and operation 1 reads [bytes] (`{ file, info }`); as an rlib,
//! `read_abc` and `read_abc_info` give the same values to Rust programs.

pub mod read;
mod flat;

pub use read::{read_abc, read_abc_info};
use rodeo_format::Value;

/// The module's operations, for @rodeo.build/format's wasm.ts.
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => read_abc(input.at(0).as_bytes().unwrap_or(&[]), input.at(1).as_str().unwrap_or("")),
        1 => read_abc_info(input.at(0).as_bytes().unwrap_or(&[])),
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);
