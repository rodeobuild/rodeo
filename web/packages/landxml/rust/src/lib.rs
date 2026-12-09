//! @rodeo.build/landxml in Rust: the LandXML reader (../src/read.ts) step for step, so it gives the TypeScript's model
//! exactly, faster. Built to WebAssembly as ../landxml.wasm (`npx tsx scripts/rust.ts build landxml`), where operation 0
//! reads [text]; as an rlib, `read_landxml` gives the same model to Rust programs.

pub mod jsx;
pub mod read;

pub use read::read_landxml;
use rodeo_format::Value;

/// The module's operations, for @rodeo.build/format's wasm.ts: 0 reads [text].
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => read_landxml(input.at(0).as_str().unwrap_or("")),
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);
