//! @rodeo.build/las in Rust: parseLas (../src/read.ts) and the readers it calls (lasVlr.ts, copc.ts), step for step, so
//! it gives the TypeScript's point cloud exactly, faster. Built to WebAssembly as ../las.wasm (`npx tsx scripts/rust.ts
//! build las`), where operation 0 reads [bytes]; as an rlib, `parse_las` gives the same cloud to Rust programs.
//! A LAZ file is decoded in TypeScript (laz-perf) and then comes here as LAS bytes.

pub mod copc;
pub mod read;
pub mod vlr;

pub use read::parse_las;

use rodeo_format::Value;

/// The module's operations, for @rodeo.build/format's wasm.ts: 0 parses [bytes].
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => parse_las(input.at(0).as_bytes().unwrap_or(&[])),
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);
