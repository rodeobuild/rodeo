//! @rodeo.build/brep in Rust: the neutral B-rep written as a STEP file (../src/brepStep.ts's writeBrepTs) step for
//! step, so it gives the TypeScript's text exactly. Built to WebAssembly as ../brep.wasm (`npx tsx scripts/rust.ts
//! build brep`), where operation 0 reads the packed bodies (model.rs) and gives { text, skipped, written }.

pub mod model;
pub mod step;

use rodeo_format::{Obj, Value};

/// The module's operations, for @rodeo.build/format's wasm.ts: 0 writes the packed bodies as STEP.
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => {
            let (text, skipped, written) = step::write_brep(&input)?;
            Ok(Obj::new().set("text", text).set("skipped", skipped).set("written", written).into())
        }
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);
