//! @rodeo.build/bcf in Rust: the BCF reader (../src/read.ts) step for step, so it gives the TypeScript's value exactly,
//! faster. Built to WebAssembly as ../bcf.wasm (`npx tsx scripts/rust.ts build bcf`), where operation 0 reads
//! readBcf([bytes, name]). A model's zip entry comes back as its path only (`inZip: { path }`): index.ts attaches the
//! reader that inflates it when asked. As an rlib, `read::read_bcf` gives the same value to Rust programs.

pub mod read;

use rodeo_format::Value;

/// The module's operations, for @rodeo.build/format's wasm.ts (listed at the top of this file).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => read::read_bcf(input.at(0).as_bytes().unwrap_or(&[]), input.at(1).as_str().unwrap_or("")),
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);
