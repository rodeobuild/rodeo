//! @rodeo.build/e57 in Rust: the E57 reader (../src/read.ts) step for step, so it gives the TypeScript's point cloud
//! exactly, faster. Built to WebAssembly as ../e57.wasm (`npx tsx scripts/rust.ts build e57`), where operation 0 reads
//! [bytes]; as an rlib, `parse_e57` gives the same point cloud to Rust programs.

pub mod read;

pub use read::parse_e57;
use rodeo_format::Value;

/// The module's operations, for @rodeo.build/format's wasm.ts: 0 reads [bytes].
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => parse_e57(input.at(0).as_bytes().unwrap_or(&[])),
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);
