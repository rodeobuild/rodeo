//! @rodeo.build/obj in Rust: the OBJ reader (../src/read.ts with curves.ts and surfaces.ts) step for step, so it gives the
//! TypeScript's model exactly, faster. Built to WebAssembly as ../obj.wasm (`npx tsx scripts/rust.ts build obj`), where
//! operation 0 reads [text, files, objName] (parseObj), 1 reads the same and gives { file, materials } (readObj) and 2
//! reads [bytes] as a zip (parseObjZip); as an rlib, `parse_obj`, `read_obj` and `parse_obj_zip` give the same to Rust.

pub mod curves;
mod fast;
pub mod jsx;
pub mod read;
pub mod surfaces;
pub mod write;

pub use read::{parse_obj, parse_obj_zip, read_obj, ObjRead};

use rodeo_format::{Obj, Value};

/// The text argument: a string JavaScript holds with an unpaired surrogate goes to the TypeScript.
fn text_arg(v: &Value) -> Result<&str, String> {
    match v {
        Value::Str(s) => Ok(s),
        Value::Str16(_) => Err(rodeo_format::wasm::to_typescript("the OBJ text has an unpaired surrogate")),
        _ => Ok(""),
    }
}

/// The OBJ's own name (optional): read when the file names no library.
fn name_arg(v: &Value) -> Result<Option<&str>, String> {
    match v {
        Value::Str(s) => Ok(Some(s)),
        Value::Str16(_) => Err(rodeo_format::wasm::to_typescript("the OBJ name has an unpaired surrogate")),
        _ => Ok(None),
    }
}

/// The sibling files as a Map gives them: name and bytes, in the Map's order.
fn files_of(v: &Value) -> Result<Vec<(&str, &[u8])>, String> {
    let mut out: Vec<(&str, &[u8])> = Vec::new();
    for (k, f) in v.entries() {
        let key = match k {
            Value::Str(s) => s.as_str(),
            _ => return Err(rodeo_format::wasm::to_typescript("a file name has an unpaired surrogate")),
        };
        if let Some(b) = f.as_bytes() {
            out.push((key, b));
        }
    }
    Ok(out)
}

/// The module's operations, for @rodeo.build/format's wasm.ts: 0 parseObj([text, files, objName]), 1 readObj (the same
/// input, giving { file, materials }), 2 parseObjZip([bytes]).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        3 => write_obj(&input),
        0 => {
            let files = files_of(input.at(1))?;
            Ok(read_obj(text_arg(input.at(0))?, &files, name_arg(input.at(2))?).file)
        }
        1 => {
            let files = files_of(input.at(1))?;
            let r = read_obj(text_arg(input.at(0))?, &files, name_arg(input.at(2))?);
            Ok(Value::Obj(Obj::new().set("file", r.file).set("materials", r.materials as f64).0))
        }
        2 => parse_obj_zip(input.at(0).as_bytes().unwrap_or(&[])),
        _ => Err(format!("no operation {op}")),
    }
}

/// Operation 3, the OBJ writer's pure step (write.rs): [textured, base name, layer names, layer starts, object names,
/// colours (three a mesh), material keys, opacities, textures, file types, triangles, texture coordinates], one entry
/// a mesh in each list (a texture is 0 and its coordinates empty where the mesh shows none). It gives {parts, mtl,
/// images}, the texture indexes in the order their files come.
/// A list of Float32Arrays, each as its floats.
fn floats_of(v: &Value) -> Vec<&[f32]> {
    v.as_arr()
        .unwrap_or(&[])
        .iter()
        .map(|x| match x {
            Value::F32s(a) => a.as_slice(),
            _ => &[],
        })
        .collect()
}

fn write_obj(input: &Value) -> Result<Value, String> {
    let texts = |v: &Value| -> Vec<String> { v.as_arr().unwrap_or(&[]).iter().map(|s| s.as_str().unwrap_or("").to_string()).collect() };
    let nums = |v: &Value| -> Vec<f64> { v.nums().unwrap_or_default() };
    let textured = input.at(0).as_bool().unwrap_or(false);
    let lib = input.at(1).as_str().unwrap_or("model").to_string();
    let layer_names = texts(input.at(2));
    let layer_starts = nums(input.at(3));
    let object_names = texts(input.at(4));
    let colours = nums(input.at(5));
    let keys = texts(input.at(6));
    let opacities = nums(input.at(7));
    let textures = nums(input.at(8));
    let exts = nums(input.at(9));
    let triangles = floats_of(input.at(10));
    let uvs = floats_of(input.at(11));
    let meshes: Vec<write::Mesh> = (0..object_names.len())
        .map(|m| write::Mesh {
            layer_name: &layer_names[m],
            layer_start: layer_starts[m] != 0.0,
            object_name: &object_names[m],
            rgb: [colours[3 * m], colours[3 * m + 1], colours[3 * m + 2]],
            key: &keys[m],
            opacity: opacities[m],
            texture: textures[m] as usize,
            ext: exts[m] as u8,
            triangles: triangles[m],
            uvs: uvs[m],
        })
        .collect();
    let files = write::obj_files(&meshes, textured, &lib);
    Ok(Value::Obj(
        Obj::new()
            .set("parts", Value::from(files.parts))
            .set("mtl", files.mtl)
            .set("images", Value::Nums(files.images.iter().map(|i| *i as f64).collect()))
            .0,
    ))
}

rodeo_format::exports!(call);
