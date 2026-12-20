//! @rodeo.build/off in Rust: the OFF reader (../src/read.ts) step for step, so it gives the TypeScript's model
//! exactly, faster. Built to WebAssembly as ../off.wasm (`npx tsx scripts/rust.ts build off`), where operation 0
//! reads [bytes, name]; as an rlib, `read_off` gives the same model to Rust programs.

pub mod read;
mod flat;

pub use read::read_off;
use rodeo_format::Value;

/// The module's operations, for @rodeo.build/format's wasm.ts: 0 reads [bytes, name].
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => read_off(input.at(0).as_bytes().unwrap_or(&[]), input.at(1).as_str().unwrap_or("")),
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);
