//! meshPlace.ts in Rust (ops 1280 and 1281): flattenParts, which lays a call's parts out in the flat arrays op 925 reads,
//! and plainFacesOk, which says whether faces are plain arrays of numbers. plainMeshRecords (op 925, already in Rust) and
//! plainCallInput and plainMeshRecordsCall (wrappers that send and unpack those arrays) stay in TypeScript.
//!
//!   1280 flattenParts(parts, headLength) -> {likes, classes, counts, starts, corners}
//!   1281 plainFacesOk(faces)             -> boolean
//!
//! Typed arrays are read as the typed arrays the wire carries (bytes, Float64, Uint32). A part whose head is longer than
//! headLength (JavaScript's set() would throw), a head length that is not a whole number, and a class that is not a number
//! are handed to the TypeScript.

use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

type R<T> = Result<T, String>;

struct Part<'a> {
    cls: f64,
    like: &'a [u8],
    xyz: &'a [f64],
    starts: &'a [u32],
}

fn part_of(v: &Value) -> R<Part<'_>> {
    let cls = match v.get("cls") {
        Value::Num(n) => *n,
        _ => return Err(to_typescript("a part class that is not a number")),
    };
    let like = match v.get("like") {
        Value::Bytes(b) => b.as_slice(),
        _ => return Err(to_typescript("a part head that is not bytes")),
    };
    let xyz = match v.get("xyz") {
        Value::F64s(x) => x.as_slice(),
        _ => return Err(to_typescript("part corners that are not Float64s")),
    };
    let starts = match v.get("starts") {
        Value::U32s(s) => s.as_slice(),
        _ => return Err(to_typescript("part starts that are not Uint32s")),
    };
    Ok(Part { cls, like, xyz, starts })
}

/// flattenParts(parts, headLength): each part's head, class, face count, face starts and corners, one part after another.
fn flatten_parts(parts: &[Part<'_>], head: usize) -> R<Value> {
    let mut likes = vec![0u8; head * parts.len()];
    let mut classes: Vec<f64> = Vec::with_capacity(parts.len());
    let mut counts: Vec<u32> = Vec::with_capacity(parts.len());
    let mut starts: Vec<u32> = Vec::new();
    let mut corners: Vec<f64> = Vec::new();
    for (k, p) in parts.iter().enumerate() {
        if p.like.len() > head {
            return Err(to_typescript("a part head longer than the head length"));
        }
        likes[k * head..k * head + p.like.len()].copy_from_slice(p.like);
        classes.push(p.cls);
        // starts.length - 1 as a Uint32Array stores it: -1 wraps to 4294967295 for an empty list
        counts.push((p.starts.len() as u32).wrapping_sub(1));
        starts.extend_from_slice(p.starts);
        corners.extend_from_slice(p.xyz);
    }
    Ok(Obj::new()
        .set("likes", Value::Bytes(likes))
        .set("classes", Value::F64s(classes))
        .set("counts", Value::U32s(counts))
        .set("starts", Value::U32s(starts))
        .set("corners", Value::F64s(corners))
        .into())
}

/// plainFacesOk(faces): every face is an array (not a typed one) and every corner in it a number.
fn plain_faces_ok(faces: &Value) -> R<bool> {
    let items = match faces {
        Value::Arr(items) => items,
        _ => return Err(to_typescript("faces that are not a list")),
    };
    for f in items {
        match f {
            Value::Arr(xs) => {
                if !xs.iter().all(|x| matches!(x, Value::Num(_))) {
                    return Ok(false);
                }
            }
            Value::Nums(_) => {}
            _ => return Ok(false),
        }
    }
    Ok(true)
}

pub fn call(op: u32, input: &Value) -> R<Value> {
    match op {
        1280 => {
            let head = match input.at(1) {
                Value::Num(n) if *n >= 0.0 && n.fract() == 0.0 && *n <= 4_294_967_295.0 => *n as usize,
                _ => return Err(to_typescript("a head length that is not a whole number")),
            };
            let items = match input.at(0) {
                Value::Arr(items) => items,
                _ => return Err(to_typescript("parts that are not a list")),
            };
            let parts: Vec<Part<'_>> = items.iter().map(part_of).collect::<R<Vec<_>>>()?;
            flatten_parts(&parts, head)
        }
        1281 => Ok(Value::Bool(plain_faces_ok(input.at(0))?)),
        _ => Err(format!("no operation {op}")),
    }
}
