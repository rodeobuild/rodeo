//! @rodeo.build/gltf in Rust: the glTF 2.0 reader (../src/read.ts, parseGltf) and the meshopt decoders (../src/meshopt.ts),
//! step for step, so they give the TypeScript's values exactly, faster. Built to WebAssembly as ../gltf.wasm
//! (`npx tsx scripts/rust.ts build gltf`). Operations: 0 parseGltf([bytes, files, facesOnly]), files a Map or null;
//! 1 decodeMeshopt([mode, count, stride, src]); 2 decodeExponential([bytes]); 3 decodeOctahedral([bytes, stride]);
//! 4 decodeQuaternion([bytes]); 5 writeGlb(scene) (write.rs: the binary glTF of gatherGlb's plain data); 6 the same of
//! the scene flat ([text, counts, opacities, triangles], glbFlat in ../src/write.ts).

pub mod jsx;
pub mod meshopt;
pub mod read;
pub mod write;

use rodeo_format::Value;

fn bytes_of(v: &Value) -> &[u8] {
    v.as_bytes().unwrap_or(&[])
}

/// The module's operations, for @rodeo.build/format's wasm.ts (the numbers listed at the top of this file).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => {
            let files = read::files_of(input.at(1));
            let model = read::parse_gltf_flat(bytes_of(input.at(0)), files.as_deref(), input.at(2).as_bool().unwrap_or(false))?;
            Ok(model)
        }
        1 => {
            let mode = input.at(0).as_str().unwrap_or("");
            let count = input.at(1).as_f64().unwrap_or(f64::NAN);
            let stride = input.at(2).as_f64().unwrap_or(f64::NAN);
            Ok(Value::Bytes(meshopt::decode_meshopt(mode, count, stride, bytes_of(input.at(3)))?))
        }
        2 => Ok(Value::Bytes(meshopt::decode_exponential(bytes_of(input.at(0)))?)),
        3 => Ok(Value::Bytes(meshopt::decode_octahedral(bytes_of(input.at(0)), input.at(1).as_f64().unwrap_or(f64::NAN))?)),
        4 => Ok(Value::Bytes(meshopt::decode_quaternion(bytes_of(input.at(0)))?)),
        5 => write::write_glb(&input),
        6 => write::write_glb_flat(&input),
        8 => write::write_cloud_block(&input),
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);
