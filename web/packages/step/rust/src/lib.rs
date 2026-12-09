//! @rodeo.build/step's text side in Rust (../src/read.ts, stepSplit.ts): the STEP text the OpenCascade reader is given,
//! cut into batches. Built to WebAssembly as ../step.wasm (`npx tsx scripts/rust.ts build step`); operation 0 reads
//! [bytes, batch] and gives { said, batches, shapes }, step for step as read.ts's readStep does before it reads.

pub mod body;
pub mod split;

use rodeo_format::Value;

/// The module's operations, for @rodeo.build/format's wasm.ts: 0 is the body of [bytes, batch].
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => body::step_body_value(input.at(0).as_bytes().unwrap_or(&[]), input.at(1).as_f64().unwrap_or(f64::NAN)),
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);
