//! @rodeo.build/3mf in Rust: the 3MF reader (../src/read.ts) step for step, so it gives the TypeScript's MeshModel
//! exactly, faster. Built to WebAssembly as ../3mf.wasm (`npx tsx scripts/rust.ts build 3mf`), where operation 0 reads
//! [bytes]; as an rlib, `parse_3mf` gives the same model to Rust programs.

pub mod geom;
pub mod lattice;
pub mod model;
pub mod read;

pub use read::parse_3mf;
use rodeo_format::Value;

/// The module's operations, for @rodeo.build/format's wasm.ts: 0 reads [bytes].
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => parse_3mf(input.at(0).as_bytes().unwrap_or(&[])),
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);
