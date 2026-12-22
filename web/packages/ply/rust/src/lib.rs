//! @rodeo.build/ply in Rust: the PLY reader (../src/read.ts) step for step, so it gives the TypeScript's model exactly,
//! faster. Built to WebAssembly as ../ply.wasm (`npx tsx scripts/rust.ts build ply`), where operation 0 reads
//! [bytes, name, files]; as an rlib, `read_ply` gives the same model to Rust programs. Operation 1 writes a PLY file
//! ../src/write.ts's way: [pieces, colours, version], where pieces is the list of each piece's triangles
//! (Float32Arrays), colours its three bytes a piece (flat) and version "ascii" or "binary". Operation 2 writes the same
//! file from the model flat, [triangles, counts, version] (write.ts's plyFlat): every piece's floats in one
//! Float32Array, or a list of each piece's, and four numbers a piece in a Float64Array, its float count and colour. Operation 3
//! is operation 2 with point clouds after the vertices (write.rs's Cloud).

pub mod read;
pub mod write;
mod flat;

pub use read::read_ply;
use rodeo_format::Value;

/// The module's operations, for @rodeo.build/format's wasm.ts: 0 reads [bytes, name, files] (files a Map, or
/// undefined); 1 writes [pieces, colours, version]; 2 writes [triangles, counts, version]; 3 writes the same with the point
/// clouds, [triangles, counts, version, cloudMeta, xyz, rgb].
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        1 => write::write_pieces(&input),
        2 => write::write_flat(&input),
        3 => write::write_clouds(&input),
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
