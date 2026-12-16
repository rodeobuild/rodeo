//! read.ts's yUpModel on a file of flat parts (xyz and starts, as the readers give them, its tree's parts too), done on the
//! arrays: a part's corners are turned in its own xyz (the file's array, not a copy), its starts stay as they are and its
//! places (uvs) are copied run by run with their starts rebuilt from the faces'. A tree is unfolded as format's unfoldTree
//! unfolds it: each part's corners placed by its instances' matrices (faces reversed when a matrix is left-handed) into a
//! new xyz, then turned. No face is a Vec or a Value of its own. It gives what the one-array-a-face path gives, to the bit,
//! with the keys in the same order. A file it does not take the same way (a part with faces, a part that is not regular,
//! a key it does not know, a value that is not a whole list) comes back as it was given, for the one-array-a-face path.
//! A file that is y up already comes back as it is.

use crate::y_up::{compose, det3, matrix_of, nullish};
use rodeo_format::{js, Key, Obj, Value};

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

/// Whether a value holds a part with faces (one array a face) anywhere.
fn holds_faces(v: &Value) -> bool {
    match v {
        Value::Obj(kv) => kv.iter().any(|(k, v)| k.as_str() == "faces" || holds_faces(v)),
        Value::Arr(a) => a.iter().any(holds_faces),
        Value::Map(kv) => kv.iter().any(|(k, v)| holds_faces(k) || holds_faces(v)),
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

/// format's placeCorners on one face's corners, appended to `out` (no array of its own): the placed corner i is the corner
/// j = 3 i (the last first when `flip`), its x, y, z read as the TypeScript reads them (a number past the face's end is
/// NaN). max(f.len(), 3 ceil(f.len() / 3)) numbers in all.
fn place_into(out: &mut Vec<f64>, f: &[f64], m: &[f64], flip: bool) {
    let mg = |k: usize| m.get(k).copied().unwrap_or(f64::NAN);
    let n = f.len() as f64 / 3.0;
    let at = |j: f64| -> f64 {
        if j >= 0.0 && j.fract() == 0.0 && (j as usize) < f.len() {
            f[j as usize]
        } else {
            f64::NAN
        }
    };
    let corners = n.ceil() as usize;
    let base = out.len();
    out.resize(base + f.len().max(3 * corners), 0.0);
    for i in 0..corners {
        let j = 3.0 * (if flip { n - 1.0 - i as f64 } else { i as f64 });
        let (x, y, z) = (at(j), at(j + 1.0), at(j + 2.0));
        let o = base + 3 * i;
        out[o] = x * mg(0) + y * mg(3) + z * mg(6) + mg(9);
        out[o + 1] = x * mg(1) + y * mg(4) + z * mg(7) + mg(10);
        out[o + 2] = x * mg(2) + y * mg(5) + z * mg(8) + mg(11);
    }
}

/// One flat part of a tree, placed by `m` (its faces reversed when `flip`) and turned, with `group` set as unfoldTree sets
/// it. Its xyz and starts are rebuilt where they stood; its other keys are copied as they are. None for a part this does
/// not take flat (faces, or no regular xyz and starts).
fn placed_part(kv: &[(Key, Value)], m: Option<&[f64]>, flip: bool, group: Option<&Value>) -> Option<Value> {
    let find = |name: &str| kv.iter().find(|(k, _)| k.as_str() == name).map(|(_, v)| v);
    if find("faces").is_some() {
        return None;
    }
    let xyz = nums(find("xyz")?)?;
    let starts = u32s(find("starts")?)?;
    let (&first, &last) = (starts.first()?, starts.last()?);
    if first != 0 || last as usize > xyz.len() || starts.windows(2).any(|w| w[1] < w[0]) {
        return None;
    }
    let mut new_xyz: Vec<f64> = Vec::with_capacity(last as usize);
    let mut new_starts: Vec<u32> = Vec::with_capacity(starts.len());
    for w in starts.windows(2) {
        new_starts.push(new_xyz.len() as u32);
        let face = &xyz[w[0] as usize..w[1] as usize];
        match m {
            Some(m) => place_into(&mut new_xyz, face, m, flip),
            None => new_xyz.extend_from_slice(face),
        }
    }
    new_starts.push(new_xyz.len() as u32);
    for w in new_starts.windows(2) {
        turn_in_place(&mut new_xyz[w[0] as usize..w[1] as usize]);
    }
    let mut out: Vec<(Key, Value)> = Vec::with_capacity(kv.len() + 1);
    for (k, v) in kv {
        match k.as_str() {
            "xyz" => out.push((k.clone(), Value::F64s(std::mem::take(&mut new_xyz)))),
            "starts" => out.push((k.clone(), Value::U32s(new_starts.clone()))),
            _ => out.push((k.clone(), v.clone())),
        }
    }
    if let Some(g) = group {
        put_at(&mut out, "group", g.clone());
    }
    Some(Value::Obj(out))
}

/// unfoldTree's walk on the flat parts of a tree, each part placed and turned as it is pushed (the order and the groups and
/// instances as unfoldTree walks them). None hands the file to the one-array-a-face path.
fn walk_flat(node: &Value, m: Option<&[f64]>, group: &Value, depth: usize, symbols: &[Value], out: &mut Vec<Value>) -> Option<()> {
    let flip = m.is_some_and(|m| det3(m) < 0.0);
    let Value::Arr(parts) = node.get("parts") else { return None };
    for p in parts {
        let Value::Obj(kv) = p else { return None };
        let g = if group.is_undefined() { None } else { Some(group) };
        out.push(placed_part(kv, m, flip, g)?);
    }
    let Value::Arr(groups) = node.get("groups") else { return None };
    for g in groups {
        let next = if nullish(group) { g.get("name") } else { group };
        walk_flat(g, m, next, depth, symbols, out)?;
    }
    let Value::Arr(instances) = node.get("instances") else { return None };
    for i in instances {
        let s = match i.get("symbol") {
            Value::Num(n) => js::index_of(*n, symbols.len()).map(|k| &symbols[k]),
            Value::Undefined => None,
            _ => return None,
        };
        let Some(s) = s else { continue };
        if !truthy(s) || depth >= symbols.len() {
            continue;
        }
        let matrix = matrix_of(i.get("matrix"));
        let next = match m {
            Some(m) => compose(m, &matrix),
            None => matrix,
        };
        walk_flat(s.get("content"), Some(&next), group, depth + 1, symbols, out)?;
    }
    Some(())
}

/// The parts of a file's tree, unfolded and turned (format's unfoldTree, then yUpModel's turn); None for a tree this does
/// not take flat.
fn unfold_flat(file: &Value) -> Option<Vec<Value>> {
    let tree = file.get("tree");
    let Value::Arr(symbols) = tree.get("symbols") else { return None };
    let mut out = Vec::new();
    walk_flat(tree.get("top"), None, &Value::Undefined, 0, symbols, &mut out)?;
    Some(out)
}

/// Whether the file's parts are ones this takes: a tree's are checked as they are unfolded, any other file's are checked
/// here, and no part holds faces anywhere.
fn has_flat_parts(file: &Value, tree_on: bool) -> bool {
    let Value::Obj(kv) = file else { return false };
    if kv.iter().any(|(k, v)| k.as_str() != "parts" && k.as_str() != "tree" && holds_part(v)) {
        return false;
    }
    if tree_on {
        return true;
    }
    match file.get("parts") {
        Value::Arr(parts) => parts.iter().all(|p| matches!(p, Value::Obj(pkv) if takes(pkv))),
        _ => false,
    }
}

/// The turn of a non-tree part list, in place: every part is one `takes` accepted (checked by has_flat_parts).
fn turned_parts(file: &mut Vec<(Key, Value)>) -> Vec<Value> {
    let parts = match file.iter_mut().find(|(k, _)| k.as_str() == "parts") {
        Some((_, Value::Arr(a))) => std::mem::take(a),
        _ => unreachable!("checked above"),
    };
    parts
        .into_iter()
        .map(|p| match p {
            Value::Obj(pkv) => Value::Obj(turn_part(pkv)),
            other => unreachable!("takes checked parts: {other:?}"),
        })
        .collect()
}

/// yUpModel(file) on a file of flat parts, the file given back as it was for any other (see the header).
pub fn y_up_flat(file: Value) -> Result<Value, Value> {
    if !matches!(file, Value::Obj(_)) {
        return Err(file);
    }
    let frame = file.get("frame");
    let z = matches!(frame.get("yUp"), Value::Bool(false)) || !file.get("tree").is_undefined();
    if !z {
        // yUpModel gives a file that is y up back as it is
        return if holds_faces(&file) { Err(file) } else { Ok(file) };
    }
    let tree_on = truthy(file.get("tree"));
    if !has_flat_parts(&file, tree_on) {
        return Err(file);
    }
    let mm = match file.get("frame") {
        f if f.is_undefined() || matches!(f, Value::Null) => Value::Num(1.0),
        f => match f.get("mm") {
            Value::Undefined | Value::Null => Value::Num(1.0),
            v => v.clone(),
        },
    };
    let unfolded = if tree_on {
        match unfold_flat(&file) {
            Some(p) => Some(p),
            None => return Err(file),
        }
    } else {
        None
    };
    // every part is one this takes (or a tree's part is one the unfolding took), so nothing below can refuse
    let Value::Obj(mut kv) = file else { unreachable!("checked above") };
    let parts = match unfolded {
        Some(p) => p,
        None => turned_parts(&mut kv),
    };
    kv.retain(|(k, _)| k.as_str() != "tree");
    put_at(&mut kv, "parts", Value::Arr(parts));
    put_at(&mut kv, "frame", Obj::new().set("mm", mm).set("yUp", true).into());
    Ok(Value::Obj(kv))
}
