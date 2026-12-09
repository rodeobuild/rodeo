//! @rodeo.build/fbx in Rust: the FBX reader (../src/read.ts with fbxNurbs.ts and fbxTexture.ts) step for step, so it
//! gives the TypeScript's MeshFile exactly, faster. Built to WebAssembly as ../fbx.wasm (`npx tsx scripts/rust.ts build
//! fbx`), where operation 0 reads [bytes]; as an rlib, `parse_fbx` gives the same value to Rust programs.

pub mod jsx;
pub mod math;
pub mod nurbs;
pub mod read;
pub mod records;
pub mod scene;
pub mod texture;

pub use read::parse_fbx;

use rodeo_format::Value;

/// The module's operations, for @rodeo.build/format's wasm.ts: 0 parses [bytes] (parseFbx).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => parse_fbx(input.at(0).as_bytes().unwrap_or(&[])),
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);
