//! @rodeo.build/stl in Rust: the STL reader (../src/read.ts) step for step, so it gives the TypeScript's model exactly,
//! faster. Built to WebAssembly as ../stl.wasm (`npx tsx scripts/rust.ts build stl`), where operation 0 reads
//! [bytes, name]; as an rlib, `read_stl` gives the same model to Rust programs.

pub mod read;

pub use read::read_stl;
use rodeo_format::Value;

/// The module's operations, for @rodeo.build/format's wasm.ts: 0 reads [bytes, name].
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => read_stl(input.at(0).as_bytes().unwrap_or(&[]), input.at(1).as_str().unwrap_or("")),
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);
