//! y_up.rs's yUpModel on a file of flat parts (xyz and starts, as the readers give them), done on the arrays: each part's
//! corners are turned in its own xyz (the file's array, not a copy), its starts stay as they are and its places (uvs) are
//! copied run by run with their starts rebuilt from the faces'. No face is a Vec or a Value of its own, where the
//! one-array-a-face path (flat.rs's unflat, y_up.rs, flat.rs's flat) made one of each per face and two more trees over
//! them. It gives what that path gives, to the bit, with the keys in the same order. A file it does not take the same way
//! (a tree, a part that is not regular, a key it does not know, a value that is not a whole list) comes back as it was
//! given, for the one-array-a-face path.

use rodeo_format::{Key, Obj, Value};

fn truthy(v: &Value) -> bool {
    match v {
        Value::Undefined | Value::Null => false,
        Value::Bool(b) => *b,
        Value::Num(n) => *n != 0.0 && !n.is_nan(),
        Value::Str(s) => !s.is_empty(),
        _ => true,
    }
}

/// The numbers of an xyz or uvs array (a Float64Array or a number list).
fn nums(v: &Value) -> Option<&[f64]> {
    match v {
        Value::F64s(a) | Value::Nums(a) => Some(a),
        _ => None,
    }
}

/// The starts of a flat part (a Uint32Array).
fn u32s(v: &Value) -> Option<&[u32]> {
    match v {
        Value::U32s(a) => Some(a),
        _ => None,
    }
}

/// Whether a value holds a part anywhere (an object with xyz or faces): such a file is not taken flat.
fn holds_part(v: &Value) -> bool {
    match v {
        Value::Obj(kv) => kv.iter().any(|(k, v)| matches!(k.as_str(), "xyz" | "faces") || holds_part(v)),
        Value::Arr(a) => a.iter().any(holds_part),
        Value::Map(kv) => kv.iter().any(|(k, v)| holds_part(k) || holds_part(v)),
        _ => false,
    }
}

/// Puts `value` under `key` where the object has it, else at its end (Obj::put's order).
fn put_at(kv: &mut Vec<(Key, Value)>, key: &'static str, value: Value) {
    match kv.iter_mut().find(|(k, _)| k.as_str() == key) {
        Some((_, v)) => *v = value,
        None => kv.push((key.into(), value)),
    }
}

/// yUpModel's turn of one face's corners, in place: (x, y, z) to (x, z, -y), and the trailing numbers of a face that
/// ends in a partial corner to 0, as `turn` gives them.
fn turn_in_place(a: &mut [f64]) {
    let mut i = 0;
    while i + 2 < a.len() {
        let (x, y, z) = (a[i], a[i + 1], a[i + 2]);
        a[i] = x;
        a[i + 1] = z;
        a[i + 2] = -y;
        i += 3;
    }
    while i < a.len() {
        a[i] = 0.0;
        i += 1;
    }
}

/// What a part's places come to, checked before any array is changed: the new uvs and their starts, and whether the
/// starts follow the corners (then no uvStarts key is written).
struct Places {
    uvs: Vec<f64>,
    us: Vec<u32>,
    follows: bool,
}

/// A flat part's places, or None when it has no uvs key; Err (None outer) when the part is not one this takes.
fn places_of(kv: &[(Key, Value)], starts: &[u32]) -> Option<Option<Places>> {
    let find = |name: &str| kv.iter().find(|(k, _)| k.as_str() == name).map(|(_, v)| v);
    let Some(uv) = find("uvs") else { return Some(None) };
    let uvs = nums(uv)?;
    let n = starts.len() - 1;
    let uv_starts = find("uvStarts").and_then(u32s);
    if uv_starts.is_some_and(|us| us.len() < n + 1) {
        return None;
    }
    let mut out: Vec<f64> = Vec::new();
    let mut us: Vec<u32> = Vec::with_capacity(n + 1);
    for i in 0..n {
        let (s, e) = match uv_starts {
            Some(us_in) => (us_in[i] as usize, us_in[i + 1] as usize),
            None => ((starts[i] / 3 * 2) as usize, (starts[i + 1] / 3 * 2) as usize),
        };
        if s > e || e > uvs.len() {
            return None;
        }
        us.push(out.len() as u32);
        out.extend_from_slice(&uvs[s..e]);
    }
    us.push(out.len() as u32);
    let follows = us.len() == starts.len() && us.iter().zip(starts).all(|(u, s)| *u == s / 3 * 2);
    Some(Some(Places { uvs: out, us, follows }))
}

/// Whether a flat part is one this takes: xyz and starts as numbers, starts from 0, never falling, to within xyz, and
/// its places checkable. Nothing is changed here.
fn takes(kv: &[(Key, Value)]) -> bool {
    if kv.iter().any(|(k, _)| k.as_str() == "faces") {
        return false;
    }
    let find = |name: &str| kv.iter().find(|(k, _)| k.as_str() == name).map(|(_, v)| v);
    let (Some(xyz), Some(starts)) = (find("xyz").and_then(nums), find("starts").and_then(u32s)) else { return false };
    let (Some(&first), Some(&last)) = (starts.first(), starts.last()) else { return false };
    if first != 0 || last as usize > xyz.len() || starts.windows(2).any(|w| w[1] < w[0]) {
        return false;
    }
    places_of(kv, starts).is_some()
}

/// The turn of one flat part, its arrays changed in place; its keys in the order the one-array-a-face path leaves them:
/// xyz with starts after it, uvs with uvStarts after it where they do not follow the corners. Only for a part `takes`
/// accepted.
fn turn_part(kv: Vec<(Key, Value)>) -> Vec<(Key, Value)> {
    let starts: Vec<u32> = match kv.iter().find(|(k, _)| k.as_str() == "starts") {
        Some((_, v)) => u32s(v).unwrap_or(&[]).to_vec(),
        None => Vec::new(),
    };
    let places = places_of(&kv, &starts).flatten();
    let mut out: Vec<(Key, Value)> = Vec::with_capacity(kv.len() + 2);
    let mut places = places;
    for (k, v) in kv {
        match k.as_str() {
            "xyz" => {
                let mut xyz = match v {
                    Value::F64s(a) | Value::Nums(a) => a,
                    other => unreachable!("takes checked xyz: {other:?}"),
                };
                xyz.truncate(*starts.last().unwrap_or(&0) as usize);
                for w in starts.windows(2) {
                    turn_in_place(&mut xyz[w[0] as usize..w[1] as usize]);
                }
                out.push(("xyz".into(), Value::F64s(xyz)));
                out.push(("starts".into(), Value::U32s(starts.clone())));
            }
            "starts" | "uvStarts" => {}
            "uvs" => {
                if let Some(p) = places.take() {
                    out.push(("uvs".into(), Value::F64s(p.uvs)));
                    if !p.follows {
                        out.push(("uvStarts".into(), Value::U32s(p.us)));
                    }
                }
            }
            _ => out.push((k, v)),
        }
    }
    out
}

/// yUpModel(file) on a file of flat parts, the file given back as it was for any other (see the header).
pub fn y_up_flat(file: Value) -> Result<Value, Value> {
    let Value::Obj(kv) = &file else { return Err(file) };
    let frame = file.get("frame");
    let z = matches!(frame.get("yUp"), Value::Bool(false)) || !file.get("tree").is_undefined();
    if !z || truthy(file.get("tree")) {
        return Err(file);
    }
    let Value::Arr(parts) = file.get("parts") else { return Err(file) };
    if kv.iter().any(|(k, v)| k.as_str() != "parts" && k.as_str() != "tree" && holds_part(v)) {
        return Err(file);
    }
    for p in parts {
        match p {
            Value::Obj(pkv) if takes(pkv) => {}
            _ => return Err(file),
        }
    }
    let mm = match frame {
        Value::Undefined | Value::Null => Value::Num(1.0),
        f => match f.get("mm") {
            Value::Undefined | Value::Null => Value::Num(1.0),
            v => v.clone(),
        },
    };
    // every part is one this takes, so nothing below can refuse
    let Value::Obj(mut kv) = file else { unreachable!("checked above") };
    let parts = match kv.iter_mut().find(|(k, _)| k.as_str() == "parts") {
        Some((_, Value::Arr(a))) => std::mem::take(a),
        _ => unreachable!("checked above"),
    };
    let turned: Vec<Value> = parts
        .into_iter()
        .map(|p| match p {
            Value::Obj(pkv) => Value::Obj(turn_part(pkv)),
            other => unreachable!("takes checked parts: {other:?}"),
        })
        .collect();
    kv.retain(|(k, _)| k.as_str() != "tree");
    put_at(&mut kv, "parts", Value::Arr(turned));
    put_at(&mut kv, "frame", Obj::new().set("mm", mm).set("yUp", true).into());
    Ok(Value::Obj(kv))
}
