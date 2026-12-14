//! @rodeo.build/stl in Rust: the STL reader (../src/read.ts) step for step, so it gives the TypeScript's model exactly,
//! faster, and the STL writer (../src/write.ts) for the same bytes and text. Built to WebAssembly as ../stl.wasm
//! (`npx tsx scripts/rust.ts build stl`); as an rlib, `read_stl`, `write::binary` and `write::ascii_parts` serve Rust
//! programs.
//!
//! Operations: 0 reads [bytes, name]; 1 writes binary from [meshes], where meshes is a list of each mesh's triangles
//! (Float32Arrays) and gives the file's bytes; 2 writes ASCII from [meshes, solid] (solid already ASCII) and gives the
//! text's parts.

pub mod read;
pub mod write;

pub use read::read_stl;
use rodeo_format::Value;

/// The triangles of each mesh in a list of Float32Arrays.
fn meshes_of(v: &Value) -> Result<Vec<&[f32]>, String> {
    let list = v.as_arr().ok_or("the meshes are not a list")?;
    list.iter()
        .map(|m| match m {
            Value::F32s(t) => Ok(t.as_slice()),
            _ => Err("a mesh's triangles are not a Float32Array".to_string()),
        })
        .collect()
}

/// The module's operations, for @rodeo.build/format's wasm.ts: 0 reads [bytes, name]; 1 writes the binary STL of
/// [meshes]; 2 writes the ASCII STL of [meshes, solid] as its parts; 3 counts the facets of [meshes] (stlTriangleCount).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => read_stl(input.at(0).as_bytes().unwrap_or(&[]), input.at(1).as_str().unwrap_or("")),
        1 => Ok(Value::Bytes(write::binary(&meshes_of(input.at(0))?))),
        2 => Ok(Value::from(write::ascii_parts(&meshes_of(input.at(0))?, input.at(1).as_str().unwrap_or("")))),
        3 => Ok(Value::Num(write::facet_count(&meshes_of(input.at(0))?) as f64)),
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);
