//! @rodeo.build/amf in Rust: the AMF reader (../src/read.ts) step for step, so it gives the TypeScript's model exactly,
//! faster. Built to WebAssembly as ../amf.wasm (`npx tsx scripts/rust.ts build amf`), where operation 0 reads [bytes];
//! as an rlib, `parse_amf` gives the same model to Rust programs.

pub mod read;
mod flat;

pub use read::parse_amf;
use rodeo_format::Value;

/// The module's operations, for @rodeo.build/format's wasm.ts: 0 reads [bytes].
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => parse_amf(input.at(0).as_bytes().unwrap_or(&[])),
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);
