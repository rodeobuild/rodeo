//! A part's faces in the flat form of format's flatFaces.ts (xyz, one face after another, and starts where each face
//! begins) and its places (uvs, with uvStarts only where a face's places do not follow its corners), converted at the
//! edges of this crate: `unflat` takes the flat parts a reader gives (the 3DS, OBJ and Collada readers now answer flat)
//! to the one-array-a-face form the reading below works on, and `flat` gives that form back flat. The keys keep their
//! order: faces becomes xyz and starts where it stood, uvs becomes uvs and uvStarts where it stood.

use rodeo_format::{Key, Value};

/// The numbers of an xyz or a list of numbers, as they are; None for anything else.
fn numbers(v: &Value) -> Option<&[f64]> {
    match v {
        Value::F64s(a) | Value::Nums(a) => Some(a),
        _ => None,
    }
}

/// The starts of a flat part, as they are; None for anything else.
fn starts_of(v: &Value) -> Option<&[u32]> {
    match v {
        Value::U32s(a) => Some(a),
        _ => None,
    }
}

/// Faces one array each, from xyz and where each face starts (starts has one more entry than there are faces).
fn rows_of(xyz: &[f64], starts: &[u32]) -> Vec<Value> {
    let n = starts.len().saturating_sub(1);
    (0..n).map(|i| Value::Nums(xyz[starts[i] as usize..starts[i + 1] as usize].to_vec())).collect()
}

/// The places one array a face, from uvs and where each face's places start (uvStarts, or the corners' when absent).
fn uv_rows_of(uvs: &[f64], uv_starts: Option<&[u32]>, starts: &[u32]) -> Vec<Value> {
    let n = starts.len().saturating_sub(1);
    match uv_starts {
        Some(us) => (0..n).map(|i| Value::Nums(uvs[us[i] as usize..us[i + 1] as usize].to_vec())).collect(),
        None => (0..n).map(|i| Value::Nums(uvs[(starts[i] / 3 * 2) as usize..(starts[i + 1] / 3 * 2) as usize].to_vec())).collect(),
    }
}

/// Every flat part in `v` (its keys xyz and starts) with its faces one array each, its places too; everything else as it is.
pub fn unflat(v: Value) -> Value {
    match v {
        Value::Arr(a) => Value::Arr(a.into_iter().map(unflat).collect()),
        Value::Obj(kv) => {
            let flat_part = kv.iter().any(|(k, _)| k.as_str() == "xyz") && kv.iter().any(|(k, _)| k.as_str() == "starts");
            if !flat_part {
                return Value::Obj(kv.into_iter().map(|(k, v)| (k, unflat(v))).collect());
            }
            let (mut xyz, mut starts, mut uvs, mut uv_starts) = (None, None, None, None);
            for (k, v) in &kv {
                match k.as_str() {
                    "xyz" => xyz = numbers(v).map(|a| a.to_vec()),
                    "starts" => starts = starts_of(v).map(|a| a.to_vec()),
                    "uvs" => uvs = numbers(v).map(|a| a.to_vec()),
                    "uvStarts" => uv_starts = starts_of(v).map(|a| a.to_vec()),
                    _ => {}
                }
            }
            let (Some(xyz), Some(starts)) = (xyz, starts) else {
                return Value::Obj(kv.into_iter().map(|(k, v)| (k, unflat(v))).collect());
            };
            let mut out: Vec<(Key, Value)> = Vec::with_capacity(kv.len());
            for (k, v) in kv {
                match k.as_str() {
                    "xyz" => out.push(("faces".into(), Value::Arr(rows_of(&xyz, &starts)))),
                    "starts" | "uvStarts" => {}
                    "uvs" => match &uvs {
                        Some(u) => out.push(("uvs".into(), Value::Arr(uv_rows_of(u, uv_starts.as_deref(), &starts)))),
                        None => out.push((k, unflat(v))),
                    },
                    _ => out.push((k, unflat(v))),
                }
            }
            Value::Obj(out)
        }
        other => other,
    }
}

/// The inverse: every part in `v` with `faces` (one array a face) given flat, and its `uvs` likewise, uvStarts only where
/// a face's places do not follow its corners (as flatPart decides it).
pub fn flat(v: Value) -> Value {
    match v {
        Value::Arr(a) => Value::Arr(a.into_iter().map(flat).collect()),
        Value::Obj(kv) => {
            let is_part = kv.iter().any(|(k, v)| k.as_str() == "faces" && matches!(v, Value::Arr(_)));
            if !is_part {
                return Value::Obj(kv.into_iter().map(|(k, v)| (k, flat(v))).collect());
            }
            // the faces come before the places in every part, but the places are checked against the faces' starts whatever
            // order the keys are in
            let starts: Vec<u32> = kv
                .iter()
                .find_map(|(k, v)| match (k.as_str(), v) {
                    ("faces", Value::Arr(rows)) => Some(flat_rows(rows).1),
                    _ => None,
                })
                .unwrap_or_else(|| vec![0]);
            let mut out: Vec<(Key, Value)> = Vec::with_capacity(kv.len() + 2);
            for (k, v) in kv {
                match (k.as_str(), v) {
                    ("faces", Value::Arr(rows)) => {
                        let (xyz, st) = flat_rows(&rows);
                        out.push(("xyz".into(), Value::F64s(xyz)));
                        out.push(("starts".into(), Value::U32s(st)));
                    }
                    // flatPart leaves a part with no places (uvs undefined) without the key
                    ("uvs", Value::Undefined) => {}
                    ("uvs", Value::Arr(rows)) => {
                        let (uvs, us) = flat_rows(&rows);
                        let follows = us.len() == starts.len() && us.iter().zip(&starts).all(|(u, s)| *u == s / 3 * 2);
                        out.push(("uvs".into(), Value::F64s(uvs)));
                        if !follows {
                            out.push(("uvStarts".into(), Value::U32s(us)));
                        }
                    }
                    (_, v) => out.push((k, flat(v))),
                }
            }
            Value::Obj(out)
        }
        other => other,
    }
}

/// A part's faces (one array a face) read from its flat keys, when it has them: xyz and starts; None otherwise.
pub fn part_faces(v: &Value) -> Option<Vec<Vec<f64>>> {
    let xyz = numbers(v.get("xyz"))?;
    let starts = starts_of(v.get("starts"))?;
    let n = starts.len().saturating_sub(1);
    Some((0..n).map(|i| xyz[starts[i] as usize..starts[i + 1] as usize].to_vec()).collect())
}

/// A part's places (one array a face) read from its flat keys, following the faces' starts (uvs, and uvStarts where a
/// face's places do not follow its corners); None when it has no flat uvs.
pub fn part_uvs(v: &Value, starts: &[u32]) -> Option<Vec<Vec<f64>>> {
    let uvs = numbers(v.get("uvs"))?;
    let n = starts.len().saturating_sub(1);
    let rows = match starts_of(v.get("uvStarts")) {
        Some(us) => (0..n).map(|i| uvs[us[i] as usize..us[i + 1] as usize].to_vec()).collect(),
        None => (0..n).map(|i| uvs[(starts[i] / 3 * 2) as usize..(starts[i + 1] / 3 * 2) as usize].to_vec()).collect(),
    };
    Some(rows)
}

/// Faces one array each, as the flat xyz and starts a part is given (starts has the total at its end).
pub fn faces_flat(rows: &[Vec<f64>]) -> (Vec<f64>, Vec<u32>) {
    let mut xyz: Vec<f64> = Vec::with_capacity(rows.iter().map(|r| r.len()).sum());
    let mut starts: Vec<u32> = Vec::with_capacity(rows.len() + 1);
    for r in rows {
        starts.push(xyz.len() as u32);
        xyz.extend_from_slice(r);
    }
    starts.push(xyz.len() as u32);
    (xyz, starts)
}

/// Places one array a face, as the flat uvs a part is given, with uvStarts only where they do not follow the faces' starts.
pub fn places_flat(rows: &[Vec<f64>], starts: &[u32]) -> (Vec<f64>, Option<Vec<u32>>) {
    let (uvs, us) = faces_flat(rows);
    let follows = us.len() == starts.len() && us.iter().zip(starts).all(|(u, s)| *u == s / 3 * 2);
    (uvs, if follows { None } else { Some(us) })
}

/// The numbers of a list of rows one after another, and where each row starts (one more entry, the total, at the end).
fn flat_rows(rows: &[Value]) -> (Vec<f64>, Vec<u32>) {
    let mut xyz: Vec<f64> = Vec::new();
    let mut starts: Vec<u32> = Vec::with_capacity(rows.len() + 1);
    for r in rows {
        starts.push(xyz.len() as u32);
        if let Some(a) = numbers(r) {
            xyz.extend_from_slice(a);
        }
    }
    starts.push(xyz.len() as u32);
    (xyz, starts)
}
