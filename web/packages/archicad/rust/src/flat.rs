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
        Value::Obj(pairs) => {
            let mut out: Vec<(Key, Value)> = Vec::with_capacity(pairs.len() + 1);
            for (k, val) in pairs {
                if k.as_str() == "faces" && is_faces(&val) {
                    let (xyz, starts) = flat_faces(val);
                    out.push(("xyz".into(), xyz));
                    out.push(("starts".into(), starts));
                } else {
                    out.push((k, bodies(val)));
                }
            }
            Value::Obj(out)
        }
        Value::Arr(items) => Value::Arr(items.into_iter().map(bodies).collect()),
        Value::Map(pairs) => Value::Map(pairs.into_iter().map(|(k, val)| (k, bodies(val))).collect()),
        other => other,
    }
}

/// Whether a `faces` value is a face list of number lists (a body's faces, one list of corners a face). A GDL part's faces are
/// objects (`{ material, pts }`, the TypeScript's own intermediate) and stay as they are; an empty list is left as it is too.
fn is_faces(v: &Value) -> bool {
    match v {
        Value::Arr(items) => !items.is_empty() && items.iter().all(|f| matches!(f, Value::Nums(_) | Value::F64s(_) | Value::Arr(_))),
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
