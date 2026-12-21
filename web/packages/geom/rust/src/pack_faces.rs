//! ../../src/packFaces.ts (remapFacesTs), step for step. Module 31 (pack faces).
//!   3101 remapFaces(vertexOf, hasIndex, count) -> [triangles, ids]: the corners' new vertex numbers (Uint32Array) and
//!        the old vertex each new one is (Uint32Array), in the order each is first met. vertexOf is the index (U16s or
//!        U32s) when hasIndex is 1, else the corners are 0 … count − 1.
//!   3102 gatherCorners(positions, hasUvs, uvs, ids) -> { positions, uvs }: the corners' positions and texture coordinates,
//!        as Float32Arrays, gathered in the order of ids (the old vertex of each corner).

use rodeo_format::{Key, Value};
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

// A list of numbers from any typed array or plain list.
fn nums_of(v: &Value) -> Result<Vec<f64>, String> {
    Ok(match v {
        Value::F32s(a) => a.iter().map(|x| *x as f64).collect(),
        Value::F64s(a) | Value::Nums(a) => a.clone(),
        Value::U16s(a) => a.iter().map(|x| *x as f64).collect(),
        Value::U32s(a) => a.iter().map(|x| *x as f64).collect(),
        Value::I32s(a) => a.iter().map(|x| *x as f64).collect(),
        _ => return Err("a list of numbers".into()),
    })
}

/// gatherCorners' loop (op 3102): the corners' positions and texture coordinates in the order of `ids`, as f32. A vertex past
/// the end of its list is NaN, as the TypeScript's getters give (`get`).
fn gather_with<P: Copy + Into<f64>, U: Copy + Into<f64>, I: Copy + Into<f64>>(pos: &[P], uv: Option<&[U]>, ids: &[I]) -> (Vec<f32>, Vec<f32>) {
    #[inline(always)]
    fn get<T: Copy + Into<f64>>(list: &[T], i: usize) -> f32 {
        list.get(i).map_or(f64::NAN, |&x| x.into()) as f32
    }
    // written by index into arrays made full size up front: a push per number (a capacity check each) cost the module
    // about 7 ns a corner, the gather itself a fraction of that (2026-12-21, the bare harness and a profile)
    let n = ids.len();
    let mut positions = vec![0f32; 3 * n];
    let mut uvs = vec![0f32; if uv.is_some() { 2 * n } else { 0 }];
    for (to, &id) in ids.iter().enumerate() {
        let v: f64 = id.into();
        let v = v as usize;
        let p = &mut positions[3 * to..3 * to + 3];
        p[0] = get(pos, 3 * v);
        p[1] = get(pos, 3 * v + 1);
        p[2] = get(pos, 3 * v + 2);
        if let Some(uv) = uv {
            let t = &mut uvs[2 * to..2 * to + 2];
            t[0] = get(uv, 2 * v);
            t[1] = get(uv, 2 * v + 1);
        }
    }
    (positions, uvs)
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
        2 => {
            // 3102 gatherCorners(positions (x y z per vertex), has uvs (1 or 0), uvs (x y per vertex), ids (each new
            // vertex's old number)): the corners' positions and texture coordinates as Float32Arrays, in the order of ids.
            // A vertex past the end of its list gives NaN, as the TypeScript's getX does. Output { positions, uvs }.
            // the lists are read where they sit: a Float32Array of positions and texture coordinates with a u32 index (the
            // usual case) runs on its own slices; anything else is copied to f64 first (nums_of). The same numbers either way.
            let has_uv = matches!(input.at(1), Value::Num(x) if *x != 0.0);
            let (positions, uvs) = match (input.at(0), input.at(2), input.at(3)) {
                (Value::F32s(p), Value::F32s(u), Value::U32s(i)) if has_uv => gather_with(p.as_slice(), Some(u.as_slice()), i.as_slice()),
                (Value::F32s(p), _, Value::U32s(i)) if !has_uv => gather_with(p.as_slice(), None::<&[f32]>, i.as_slice()),
                _ => {
                    let p = nums_of(input.at(0))?;
                    let u = if has_uv { Some(nums_of(input.at(2))?) } else { None };
                    let i = nums_of(input.at(3))?;
                    gather_with(p.as_slice(), u.as_deref(), i.as_slice())
                }
            };
            Ok(Value::Obj(vec![
                (Key::from("positions"), Value::F32s(positions)),
                (Key::from("uvs"), if has_uv { Value::F32s(uvs) } else { Value::Null }),
            ]))
        }
        _ => Err(format!("no operation {own}")),
    }
}
