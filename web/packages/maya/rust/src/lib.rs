//! @rodeo.build/maya in Rust: the Maya reader (../src/read.ts, mayaAscii.ts, mayaBinary.ts, mayaScene.ts and
//! mayaPrimitives.ts) step for step, so it gives the TypeScript's model exactly, faster. Built to WebAssembly as
//! ../maya.wasm (`npx tsx scripts/rust.ts build maya`), where operation 0 reads [bytes, name]; as an rlib,
//! `parse_maya` gives the same model to Rust programs, and `parse_maya_ascii`, `parse_maya_binary` and
//! `build_maya_model` give the scene and the model in their two steps.

pub mod ascii;
pub mod binary;
pub mod primitives;
pub mod read;
pub mod scene;
pub mod type_ids;

pub use ascii::parse_maya_ascii;
pub use binary::parse_maya_binary;
pub use read::{build_maya_model, maya_scene_of, parse_maya};
pub use scene::Scene;

use rodeo_format::Value;

/// The module's operations, for @rodeo.build/format's wasm.ts: 0 reads [bytes, name].
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => parse_maya(input.at(0).as_bytes().unwrap_or(&[]), input.at(1).as_str().unwrap_or("")),
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);
