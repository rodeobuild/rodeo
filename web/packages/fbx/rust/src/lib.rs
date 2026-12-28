//! @rodeo.build/fbx in Rust: the FBX reader (../src/read.ts with fbxNurbs.ts and fbxTexture.ts) step for step, so it
//! gives the TypeScript's MeshFile exactly, faster, and the writer's pure step (../src/write.ts, fbxBytes) from the
//! scene gatherFbx makes, to the same bytes. Built to WebAssembly as ../fbx.wasm (`npx tsx scripts/rust.ts build fbx`),
//! where operation 0 reads [bytes], operation 1 writes [scene] and operation 2 gives the records of [bytes] flat
//! (fbxRecords, flat.rs); as an rlib, `parse_fbx` and `write::write_fbx`
//! give the same values to Rust programs.

pub mod flat;
pub mod jsx;
mod legacy;
pub mod math;
pub mod nurbs;
pub mod read;
pub mod records;
pub mod scene;
pub mod texture;
pub mod write;

pub use read::parse_fbx;

use rodeo_format::Value;

/// The module's operations, for @rodeo.build/format's wasm.ts: 0 parses [bytes] (parseFbx); 1 writes [scene] (fbxBytes);
/// 2 gives the records of [bytes] (fbxRecords) flat, which ../src/fbxFlat.ts makes into read.ts's tree.
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => parse_fbx(input.at(0).as_bytes().unwrap_or(&[])),
        1 => Ok(Value::Bytes(write::write_fbx(&input)?)),
        2 => flat::records_flat(input.at(0).as_bytes().unwrap_or(&[])),
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);
