//! @rodeo.build/plan in Rust: the Chief Architect .plan reader (../src/read.ts) step for step. Built to WebAssembly as
//! ../plan.wasm (`npx tsx scripts/rust.ts build plan`), where operation 0 reads [bytes] (chiefPlanSave) and operation 1
//! reads [name, bytes] (chiefPlanRefusal); as an rlib, the same functions serve Rust programs.

pub mod read;

pub use read::{chief_plan_refusal, chief_plan_save};

use rodeo_format::Value;

/// The module's operations, for @rodeo.build/format's wasm.ts: 0 chiefPlanSave([bytes]), 1 chiefPlanRefusal([name, bytes]).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => Ok(match chief_plan_save(input.at(0).as_bytes().unwrap_or(&[])) {
            Some(save) => save.to_value(),
            None => Value::Null,
        }),
        1 => Ok(match chief_plan_refusal(input.at(0).as_str().unwrap_or(""), input.at(1).as_bytes().unwrap_or(&[])) {
            Some(s) => Value::Str(s),
            None => Value::Null,
        }),
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);
