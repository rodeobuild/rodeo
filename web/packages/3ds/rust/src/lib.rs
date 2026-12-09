//! @rodeo.build/3ds in Rust: the 3D Studio reader (../src/read.ts) step for step, so it gives the TypeScript's model
//! exactly, faster. Built to WebAssembly as ../3ds.wasm (`npx tsx scripts/rust.ts build 3ds`), where operation 0 reads
//! [bytes, files] (files a Map of picture paths to bytes, or undefined) and operation 1 reads [bytes] as a zip of a
//! 3DS; as an rlib, `parse3ds` and `parse3ds_zip` give the same model to Rust programs.

pub mod read;

pub use read::{parse3ds, parse3ds_zip};
use rodeo_format::Value;

/// The pictures a Map of paths to bytes gives, as (path, bytes) in the Map's order (anything else: none).
fn files_of(v: &Value) -> Vec<(String, Vec<u8>)> {
    match v {
        Value::Map(_) => v
            .entries()
            .into_iter()
            .filter_map(|(k, x)| match (k, x) {
                (Value::Str(k), Value::Bytes(b)) => Some((k.clone(), b.clone())),
                _ => None,
            })
            .collect(),
        _ => Vec::new(),
    }
}

/// The module's operations, for @rodeo.build/format's wasm.ts: 0 reads [bytes, files]; 1 reads [bytes] as a zip.
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => parse3ds(input.at(0).as_bytes().unwrap_or(&[]), &files_of(input.at(1))),
        1 => parse3ds_zip(input.at(0).as_bytes().unwrap_or(&[])),
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);
