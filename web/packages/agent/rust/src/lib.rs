//! @rodeo.build/agent in Rust: each module ports one of ../src's modules step for step (packages/RUST.md), so it gives
//! the TypeScript's values exactly. Built to WebAssembly as ../agent.wasm.
//!
//! Operations, by range: plan 1 to 199, iso 201 to 399, check3d 401 to 449 (print3d takes 404, print3d.rs), place 451 to 499, history 501 to 549 (not
//! ported: its module imports the editor's llm.ts types), view 551 to 599 (the picture view's grid lines, view.rs), build 601 to 999. Each module's own call lists its operations
//! (the operation less the range's start, as its own number).

pub mod build;
pub mod check3d;
pub mod grid;
pub mod iso;
pub mod place;
pub mod plan;
pub mod print3d;
pub mod solids;
pub mod read;
pub mod readplan;
pub mod unproject;
pub mod wallpaths;
pub mod walls;
pub mod elements;
pub mod roofs;
pub mod view;

use rodeo_format::Value;

/// The module's operations, by range (see the module doc).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        1..=199 => plan::call(op, &input),
        201..=399 => iso::call(op - 200, &input),
        404 => print3d::call(op - 400, &input),
        401..=449 => check3d::call(op - 400, &input),
        451..=499 => place::call(op - 450, &input),
        551..=599 => view::call(op - 550, &input),
        601..=999 => build::call(op - 600, &input),
        _ => Err(format!("no operation {op}")),
    }
}

/// The fast lane (rodeo_format::wasm::fast_call, 2026-12-21): the operations whose input is flat numbers, under the same
/// op numbers as `call`, with the same answers to the bit. False for an op or input it has no fast form for (the
/// TypeScript then runs the general call).
pub fn fast(op: u32, input: &[f64], out: &mut Vec<f64>) -> bool {
    match op {
        605 => elements::slab_fast(input, out),
        609 => elements::surface_fast(input, out),
        607 => elements::steps_fast(input, out),
        610 => elements::hedge_fast(input, out),
        551 => view::fast_lines(input, out),
        606 => elements::opening_fast(input, out),
        _ => false,
    }
}

rodeo_format::exports!(call, fast);
