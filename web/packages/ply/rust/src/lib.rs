//! @rodeo.build/ply in Rust: the PLY reader (../src/read.ts) step for step, so it gives the TypeScript's model exactly,
//! faster. Built to WebAssembly as ../ply.wasm (`npx tsx scripts/rust.ts build ply`), where operation 0 reads
//! [bytes, name, files]; as an rlib, `read_ply` gives the same model to Rust programs. Operation 1 writes a PLY file
//! ../src/write.ts's way: [pieces, colours, version], where pieces is the list of each piece's triangles
//! (Float32Arrays), colours its three bytes a piece (flat) and version "ascii" or "binary".

pub mod read;
pub mod write;

pub use read::read_ply;
use rodeo_format::Value;

/// The module's operations, for @rodeo.build/format's wasm.ts: 0 reads [bytes, name, files] (files a Map, or
/// undefined); 1 writes [pieces, colours, version].
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        1 => {
            let pieces = input.at(0).as_arr().ok_or("the pieces are not a list")?;
            let triangles: Vec<&[f32]> = pieces
                .iter()
                .map(|p| match p {
                    Value::F32s(t) => Ok(t.as_slice()),
                    _ => Err("a piece's triangles are not a Float32Array".to_string()),
                })
                .collect::<Result<_, String>>()?;
            let colours = input.at(1).nums().unwrap_or_default();
            let ascii = input.at(2).as_str() == Some("ascii");
            Ok(Value::Bytes(write::write(&triangles, &colours, ascii)))
        }
        0 => {
            let files: Vec<(&str, &[u8])> = match input.at(2) {
                Value::Map(kv) => kv
                    .iter()
                    .filter_map(|(k, v)| match (k, v) {
                        (Value::Str(k), Value::Bytes(v)) => Some((k.as_str(), v.as_slice())),
                        _ => None,
                    })
                    .collect(),
                _ => Vec::new(),
            };
            read_ply(input.at(0).as_bytes().unwrap_or(&[]), input.at(1).as_str().unwrap_or(""), &files)
        }
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);
