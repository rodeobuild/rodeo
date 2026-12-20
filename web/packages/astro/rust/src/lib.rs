//! @rodeo.build/astro in Rust: each module ports one of ../src's modules step for step (packages/RUST.md), so it gives
//! the TypeScript's values exactly. Built to WebAssembly as ../astro.wasm.
//!
//! Operations: op / 100 names the module, op % 100 its own operation (each module's `call` lists them). Module 0 is
//! astro (the sun, moon, sky, phases, passages, seasons and the day's sun: ops 1 to 99), module 1 is tide (the tide
//! model: ops 101 to 199), module 2 is the grid (the studies' raster: ops 201 to 299), module 3 the shadow study (ops
//! 301 to 399) and module 4 the batches over instants (ops 401 to 499), module 5 the render sky (ops 501 to 599).

pub mod astro;
pub mod batch;
pub mod grid;
pub mod shadow;
pub mod sky;
pub mod tide;

use rodeo_format::Value;

/// The module's operations: op / 100 is the module (astro 0, tide 1, grid 2), op % 100 its own operation.
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    let own = op % 100;
    match op / 100 {
        0 => astro::call(own, &input),
        1 => tide::call(own, &input),
        2 => grid::call(own, &input),
        3 => shadow::call(own, &input),
        4 => batch::call(own, &input),
        5 => sky::call(own, &input),
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);
