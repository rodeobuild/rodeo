//! @rodeo.build/astro in Rust: each module ports one of ../src's modules step for step (packages/RUST.md), so it gives
//! the TypeScript's values exactly. Built to WebAssembly as ../astro.wasm.
//!
//! Operations: op / 100 names the module, op % 100 its own operation (each module's `call` lists them). Module 0 is
//! astro (the sun, moon, sky, phases, passages, seasons and the day's sun: ops 1 to 99), module 1 is tide (the tide
//! model: ops 101 to 199).

pub mod astro;
pub mod tide;

use rodeo_format::Value;

/// The module's operations: op / 100 is the module (astro 0, tide 1), op % 100 its own operation.
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    let own = op % 100;
    match op / 100 {
        0 => astro::call(own, &input),
        1 => tide::call(own, &input),
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);
