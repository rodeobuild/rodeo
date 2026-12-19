//! @rodeo.build/stage in Rust: each module ports one of ../src's modules step for step (packages/RUST.md), so it gives
//! the TypeScript's values exactly. Built to WebAssembly as ../stage.wasm.
//!
//! Operations: op / 100 names the module, op % 100 its own operation. Module 0 is detailShapes (ops 1 to 99).
//! Module 2 is stageLayout (ops 201 to 299). Modules 1 and 3 to 5 (stage shapes, wash plan and photometry, lighting devices)
//! are added as they are ported.

pub mod detail;
pub mod stage_layout;

use rodeo_format::Value;

/// The module's operations: op / 100 is the module, op % 100 its own operation.
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    let own = op % 100;
    match op / 100 {
        0 => detail::call(own, &input),
        2 => stage_layout::call(own, &input),
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);
