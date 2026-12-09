//! @rodeo.build/hpgl in Rust: the HP-GL and HP-GL/2 reader (../src/read.ts) step for step, so it gives the
//! TypeScript's drawing exactly, faster. Built to WebAssembly as ../hpgl.wasm (`npx tsx scripts/rust.ts build hpgl`),
//! where operation 0 reads [bytes] and gives the command stream, and operation 1 reads [bytes] and gives the drawing
//! (without its hiddenLayers Set, which index.ts adds); as an rlib, `read::parse_hpgl` gives the same to Rust programs.

pub mod read;

pub use read::{commands_value, parse_hpgl};

use rodeo_format::Value;

/// The module's operations, for @rodeo.build/format's wasm.ts: 0 reads [bytes], 1 reads [bytes].
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    let bytes = input.at(0).as_bytes().unwrap_or(&[]);
    match op {
        0 => Ok(commands_value(bytes)),
        1 => parse_hpgl(bytes),
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);
