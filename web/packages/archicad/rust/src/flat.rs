//! The module's bodies held flat, as format's flatFaces.ts holds them. Every body in an answer (an object with a `faces` key,
//! one list of numbers a face, as the readers and builders make them) becomes `xyz` (every face's corners, x, y, z triples,
//! one face after another, one f64 run) and `starts` (where each face starts in `xyz`, one more at the end, one u32 run), in
//! the `faces` key's place, the other keys as they were. That is the TypeScript's `{ ...flatFaces(faces), ...rest }`, so the
//! answer reads as the flat bodies the TypeScript builds, to the bit. Each face's list is taken apart as it is copied, so
//! only one face's list and the run being filled are held together at a moment.

use rodeo_format::{Key, Value};

/// Every body in `v`, flattened (see the module comment). Values are moved, not copied, apart from the bodies' numbers.
pub fn bodies(v: Value) -> Value {
    match v {
        Value::Obj(mut pairs) => {
            // an object's own faces are flattened in its place; any other value is walked where it stands, so no list is copied
            if let Some(i) = pairs.iter().position(|(k, val)| k.as_str() == "faces" && is_faces(val)) {
                let (xyz, starts) = flat_faces(std::mem::replace(&mut pairs[i].1, Value::Undefined));
                let flat: [(Key, Value); 2] = [("xyz".into(), xyz), ("starts".into(), starts)];
                pairs.splice(i..i + 1, flat);
            }
            for (_, val) in pairs.iter_mut() {
                *val = bodies(std::mem::replace(val, Value::Undefined));
            }
            Value::Obj(pairs)
        }
        Value::Arr(mut items) => {
            for item in items.iter_mut() {
                *item = bodies(std::mem::replace(item, Value::Undefined));
            }
            Value::Arr(items)
        }
        Value::Map(mut pairs) => {
            for (_, val) in pairs.iter_mut() {
                *val = bodies(std::mem::replace(val, Value::Undefined));
            }
            Value::Map(pairs)
        }
        other => other,
    }
}

/// Whether a `faces` value is a face list of number lists (a body's faces, one list of corners a face). A GDL part's faces are
/// objects (`{ material, pts }`) and a railing's are lists of points (`faces: number[][][]`): the TypeScript's own
/// intermediates, which stay as they are. An empty list is left as it is too.
fn is_faces(v: &Value) -> bool {
    match v {
        Value::Arr(items) => !items.is_empty() && items.iter().all(is_face),
        _ => false,
    }
}

/// One face: a packed number list, or an array of numbers.
fn is_face(f: &Value) -> bool {
    match f {
        Value::Nums(_) | Value::F64s(_) => true,
        Value::Arr(corners) => corners.iter().all(|c| matches!(c, Value::Num(_))),
        _ => false,
    }
}

/// The face list as its flat runs: `xyz` as F64s, `starts` as U32s (one more than the faces, the last the run's length).
fn flat_faces(faces: Value) -> (Value, Value) {
    let items = match faces {
        Value::Arr(items) => items,
        _ => Vec::new(),
    };
    let mut starts: Vec<u32> = Vec::with_capacity(items.len() + 1);
    // grown as the faces are taken apart (not sized up front: a run allocated whole beside the faces raised the peak, 264 to
    // 280 MB against 255 on Pavilion_Final.pla, measured 2026-12-16)
    let mut xyz: Vec<f64> = Vec::new();
    for face in items {
        starts.push(xyz.len() as u32);
        match face {
            Value::Nums(corners) => xyz.extend(corners),
            Value::F64s(corners) => xyz.extend(corners),
            Value::Arr(corners) => xyz.extend(corners.iter().map(|c| c.as_f64().unwrap_or(f64::NAN))),
            _ => {}
        }
    }
    starts.push(xyz.len() as u32);
    (Value::F64s(xyz), Value::U32s(starts))
}
