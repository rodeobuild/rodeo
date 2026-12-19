//! @rodeo.build/search in Rust: each module ports one of ../src's modules step for step (packages/RUST.md), so it gives
//! the TypeScript's values exactly. Built to WebAssembly as ../search.wasm.
//!
//! Operations: op / 100 names the module, op % 100 its own operation. Module 0 is fuzzy (ops 1 to 99: op 1, fuzzyMatchEach,
//! matches the whole list of texts against one query, in fuzzy.rs).

pub mod fuzzy;
pub mod query;

use rodeo_format::Value;

/// The module's operations: op / 100 is the module, op % 100 its own operation.
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    let own = op % 100;
    match op / 100 {
        0 => fuzzy::call(own, &input),
        1 => query::call(own, &input),
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);
