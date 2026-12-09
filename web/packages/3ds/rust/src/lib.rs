//! @rodeo.build/3ds in Rust: the 3D Studio reader (../src/read.ts) step for step, so it gives the TypeScript's model
//! exactly, faster. Built to WebAssembly as ../3ds.wasm (`npx tsx scripts/rust.ts build 3ds`), where operation 0 reads
//! [bytes, files] (files a Map of picture paths to bytes, or undefined) and operation 1 reads [bytes] as a zip of a
//! 3DS; as an rlib, `parse3ds` and `parse3ds_zip` give the same model to Rust programs.

pub mod read;
pub mod write;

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
        2 => Ok(Value::Bytes(write_3ds(&input))),
        _ => Err(format!("no operation {op}")),
    }
}

/// Operation 2, the 3DS writer (write.rs): [keys (each mesh's material key), colours (the material's colour as a number,
/// one a mesh), see-through percentages (one a mesh), triangles (a Float32Array a mesh)] gives the file's bytes.
fn write_3ds(input: &Value) -> Vec<u8> {
    let keys: Vec<String> = input.at(0).as_arr().unwrap_or(&[]).iter().map(|k| k.as_str().unwrap_or("").to_string()).collect();
    let colours = input.at(1).nums().unwrap_or_default();
    let transparency = input.at(2).nums().unwrap_or_default();
    let triangles: Vec<&[f32]> = input
        .at(3)
        .as_arr()
        .unwrap_or(&[])
        .iter()
        .map(|t| match t {
            Value::F32s(a) => a.as_slice(),
            _ => &[],
        })
        .collect();
    let meshes: Vec<write::Mesh> = (0..keys.len())
        .map(|m| write::Mesh { key: &keys[m], colour: colours[m], transparency: transparency[m], triangles: triangles[m] })
        .collect();
    write::export(&meshes)
}

rodeo_format::exports!(call);
