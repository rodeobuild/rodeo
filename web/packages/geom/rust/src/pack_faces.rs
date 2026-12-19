//! ../../src/packFaces.ts (remapFacesTs), step for step. Module 31 (pack faces).
//!   3101 remapFaces(vertexOf, hasIndex, count) -> [triangles, ids]: the corners' new vertex numbers (Uint32Array) and
//!        the old vertex each new one is (Uint32Array), in the order each is first met. vertexOf is the index (U16s or
//!        U32s) when hasIndex is 1, else the corners are 0 … count − 1.

use rodeo_format::Value;
use std::collections::HashMap;

/// remapFacesTs: each vertex gets the next number the first time a corner uses it.
pub fn remap(vertex_of: Option<&[u32]>, count: usize) -> (Vec<u32>, Vec<u32>) {
    let mut at: HashMap<u32, u32> = HashMap::new();
    let mut ids: Vec<u32> = Vec::new();
    // no reservation from `count`: it is the caller's, and a corrupt count should fail when the data runs out
    let mut triangles: Vec<u32> = Vec::new();
    for k in 0..count {
        let v = match vertex_of {
            Some(a) => a[k],
            None => k as u32,
        };
        let n = at.len() as u32;
        let to = *at.entry(v).or_insert_with(|| {
            ids.push(v);
            n
        });
        triangles.push(to);
    }
    (triangles, ids)
}

fn vertex_ids(v: &Value, count: usize) -> Result<Vec<u32>, String> {
    let all: Vec<u32> = match v {
        Value::U16s(a) => a.iter().map(|x| *x as u32).collect(),
        Value::U32s(a) => a.clone(),
        _ => return Err("the index must be a Uint16Array or Uint32Array".into()),
    };
    if all.len() < count {
        return Err("the index is shorter than its corners".into());
    }
    Ok(all)
}

pub fn call(own: u32, input: Value) -> Result<Value, String> {
    match own {
        1 => {
            let has = matches!(input.at(1), Value::Num(x) if *x != 0.0);
            let count = input.at(2).as_f64().unwrap_or(f64::NAN);
            if !(count >= 0.0) {
                return Err("a count of corners".into());
            }
            let count = count as usize;
            let (triangles, ids) = if has {
                let a = vertex_ids(input.at(0), count)?;
                remap(Some(&a), count)
            } else {
                remap(None, count)
            };
            Ok(Value::Arr(vec![Value::U32s(triangles), Value::U32s(ids)]))
        }
        _ => Err(format!("no operation {own}")),
    }
}
