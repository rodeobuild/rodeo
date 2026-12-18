//! edit.ts's flatParts in Rust (op 1420): a call's parts, each given as faces (arrays of numbers), flat.
//!
//!   1420 flatParts(parts) -> [{ xyz: Float64Array, starts: Uint32Array }, ...]
//!
//! The same steps as flatParts and flatFaces in edit.ts and @rodeo.build/format: a part whose faces are all plain arrays
//! of numbers (plainFacesOk) is flattened, its faces' numbers in order and each face's start among them with one more at
//! the end. A part that is not plain (typed faces, or a value that is not a number) keeps its arrays for the TypeScript
//! to read, so the whole call hands over to the TypeScript.

use rodeo_format::{Obj, Value};

type R<T> = Result<T, String>;

fn hand_over(why: &str) -> String {
    rodeo_format::wasm::to_typescript(why)
}

/// flatFaces (plus plainFacesOk) for one part: its faces' numbers in order and each face's start, one more at the end.
fn flat_part(faces: &Value) -> R<(Vec<f64>, Vec<u32>)> {
    let Value::Arr(faces) = faces else {
        return Err(hand_over("a part that is not a list of faces"));
    };
    let mut xyz: Vec<f64> = Vec::new();
    let mut starts: Vec<u32> = Vec::with_capacity(faces.len() + 1);
    for face in faces {
        starts.push(xyz.len() as u32);
        match face {
            Value::Arr(corners) => {
                for c in corners {
                    match c {
                        Value::Num(x) => xyz.push(*x),
                        _ => return Err(hand_over("a face with a value that is not a number")),
                    }
                }
            }
            Value::Nums(corners) => xyz.extend_from_slice(corners),
            _ => return Err(hand_over("a face that is not a plain array")),
        }
    }
    starts.push(xyz.len() as u32);
    Ok((xyz, starts))
}

pub fn call(op: u32, input: &Value) -> R<Value> {
    match op {
        1420 => {
            let Value::Arr(parts) = input.at(0) else {
                return Err(hand_over("parts that are not a list"));
            };
            let mut out = Vec::with_capacity(parts.len());
            for p in parts {
                let (xyz, starts) = flat_part(p)?;
                out.push(Value::from(Obj::new().set("xyz", Value::F64s(xyz)).set("starts", Value::U32s(starts))));
            }
            Ok(Value::Arr(out))
        }
        _ => Err(format!("no operation {op}")),
    }
}
