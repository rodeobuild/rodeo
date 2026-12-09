//! @rodeo.build/obj in Rust: the OBJ reader (../src/read.ts with curves.ts and surfaces.ts) step for step, so it gives the
//! TypeScript's model exactly, faster. Built to WebAssembly as ../obj.wasm (`npx tsx scripts/rust.ts build obj`), where
//! operation 0 reads [text, files, objName] (parseObj), 1 reads the same and gives { file, materials } (readObj) and 2
//! reads [bytes] as a zip (parseObjZip); as an rlib, `parse_obj`, `read_obj` and `parse_obj_zip` give the same to Rust.

pub mod curves;
pub mod jsx;
pub mod read;
pub mod surfaces;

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

rodeo_format::exports!(call);
