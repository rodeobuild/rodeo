//! read.ts's yUpModel on the reader's whole MeshFile, as operation 2 takes it from the TypeScript: a file that is z up
//! (its frame says so, or it has a tree, which is z up) comes back y up, its tree unfolded into parts (format's
//! unfoldTree) and each face turned by (x, y, z) to (x, z, -y); any other file comes back as it is. Every key the file,
//! its parts and its tree's parts carry stays where the TypeScript's spreads leave it. model.rs's `y_up` is the same step
//! on the parts the home reads, inside operations 0 and 1.

use rodeo_format::wasm::to_typescript;
use rodeo_format::{js, Key, Obj, Value};

type R<T> = Result<T, String>;

/// JavaScript's truthiness of a value.
fn truthy(v: &Value) -> bool {
    match v {
        Value::Undefined | Value::Null => false,
        Value::Bool(b) => *b,
        Value::Num(n) => *n != 0.0 && !n.is_nan(),
        Value::Str(s) => !s.is_empty(),
        Value::Str16(u) => !u.is_empty(),
        _ => true,
    }
}

/// `a ?? b`
pub(crate) fn nullish(v: &Value) -> bool {
    matches!(v, Value::Undefined | Value::Null)
}

/// A face's numbers. Anything but a list of numbers (which the readers never give) is handed to the TypeScript.
fn face_nums(v: &Value) -> R<&[f64]> {
    match v {
        Value::Nums(a) | Value::F64s(a) => Ok(a),
        Value::Arr(a) if a.is_empty() => Ok(&[]),
        _ => Err(to_typescript("a face that is not a list of numbers")),
    }
}

/// A list's items; anything else is handed to the TypeScript (where `.map` or `for of` would throw).
fn list(v: &Value) -> R<&[Value]> {
    match v {
        Value::Arr(a) => Ok(a),
        Value::Nums(a) if a.is_empty() => Ok(&[]),
        _ => Err(to_typescript("a list that is not one")),
    }
}

/// An object's entries; anything else is handed to the TypeScript.
fn entries(v: &Value) -> R<&[(Key, Value)]> {
    match v {
        Value::Obj(kv) => Ok(kv),
        _ => Err(to_typescript("an object that is not one")),
    }
}

/// format's det3 on a placement's numbers (a missing one undefined, so NaN).
pub(crate) fn det3(m: &[f64]) -> f64 {
    let g = |k: usize| m.get(k).copied().unwrap_or(f64::NAN);
    g(0) * (g(4) * g(8) - g(5) * g(7)) - g(1) * (g(3) * g(8) - g(5) * g(6)) + g(2) * (g(3) * g(7) - g(4) * g(6))
}

/// format's compose: a after b, both placements of 12 numbers.
pub(crate) fn compose(a: &[f64], b: &[f64]) -> Vec<f64> {
    let ag = |k: usize| a.get(k).copied().unwrap_or(f64::NAN);
    let bg = |k: usize| b.get(k).copied().unwrap_or(f64::NAN);
    let mut m = vec![0.0f64; 12];
    for r in 0..4 {
        let (x, y, z) = (bg(3 * r), bg(3 * r + 1), bg(3 * r + 2));
        for k in 0..3 {
            let off = if r == 3 { ag(9 + k) } else { 0.0 };
            m[3 * r + k] = x * ag(k) + y * ag(3 + k) + z * ag(6 + k) + off;
        }
    }
    m
}

/// format's placeCorners, its loop as JavaScript runs it on any length: `n = f.length / 3` corners (a fraction when the
/// length is not a multiple of 3, so the loop runs to the next whole corner and reads undefined, NaN, past the end or
/// at a fractional index), the array growing to the last corner written.
fn place_corners(f: &[f64], m: &[f64], flip: bool) -> Vec<f64> {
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
    let mut out = vec![0.0f64; f.len().max(3 * corners)];
    for i in 0..corners {
        let j = 3.0 * (if flip { n - 1.0 - i as f64 } else { i as f64 });
        let (x, y, z) = (at(j), at(j + 1.0), at(j + 2.0));
        out[3 * i] = x * mg(0) + y * mg(3) + z * mg(6) + mg(9);
        out[3 * i + 1] = x * mg(1) + y * mg(4) + z * mg(7) + mg(10);
        out[3 * i + 2] = x * mg(2) + y * mg(5) + z * mg(8) + mg(11);
    }
    out
}

/// The numbers of a placement (a matrix of an instance): a missing or other value reads as no numbers, each NaN.
pub(crate) fn matrix_of(v: &Value) -> Vec<f64> {
    match v {
        Value::Nums(a) | Value::F64s(a) => a.clone(),
        Value::F32s(a) => a.iter().map(|&x| x as f64).collect(),
        _ => Vec::new(),
    }
}

/// yUpModel's turn: (x, y, z) to (x, z, -y) for each whole corner, a last part corner (never in a reader's face) as 0.
fn turn(f: &[f64]) -> Vec<f64> {
    let mut out = vec![0.0f64; f.len()];
    let mut i = 0;
    while i + 2 < f.len() {
        out[i] = f[i];
        out[i + 1] = f[i + 2];
        out[i + 2] = -f[i + 1];
        i += 3;
    }
    out
}

/// `{ ...p, faces: turned }`: a part with its faces turned, its other keys where they are.
fn turned_part(p: &Value, placed: Option<Vec<Value>>, group: Option<&Value>) -> R<Value> {
    let kv = entries(p)?;
    let faces: Vec<Value> = match placed {
        Some(faces) => faces.iter().map(|f| face_nums(f).map(|f| Value::Nums(turn(f)))).collect::<R<_>>()?,
        None => list(p.get("faces"))?.iter().map(|f| face_nums(f).map(|f| Value::Nums(turn(f)))).collect::<R<_>>()?,
    };
    let mut out = Obj(kv.to_vec());
    out.put("faces", Value::Arr(faces));
    if let Some(g) = group {
        // unfoldTree's `...(group !== undefined ? { group } : {})`, set after faces, before yUpModel's faces again
        let mut placed = Obj(kv.to_vec());
        placed.put("faces", Value::Undefined);
        placed.put("group", g.clone());
        let turned = out.get("faces").cloned().unwrap_or(Value::Undefined);
        placed.put("faces", turned);
        return Ok(placed.into());
    }
    Ok(out.into())
}

/// unfoldTree's walk, each part turned as it is pushed.
fn walk(node: &Value, m: Option<&[f64]>, group: &Value, depth: usize, symbols: &[Value], out: &mut Vec<Value>) -> R<()> {
    let flip = m.is_some_and(|m| det3(m) < 0.0);
    for p in list(node.get("parts"))? {
        let placed = match m {
            Some(m) => Some(list(p.get("faces"))?.iter().map(|f| face_nums(f).map(|f| Value::Nums(place_corners(f, m, flip)))).collect::<R<Vec<_>>>()?),
            None => None,
        };
        let g = if group.is_undefined() { None } else { Some(group) };
        out.push(turned_part(p, placed, g)?);
    }
    for g in list(node.get("groups"))? {
        let next = if nullish(group) { g.get("name") } else { group };
        walk(g, m, next, depth, symbols, out)?;
    }
    for i in list(node.get("instances"))? {
        let s = match i.get("symbol") {
            Value::Num(n) => js::index_of(*n, symbols.len()).map(|k| &symbols[k]),
            Value::Undefined => None,
            // a symbol named by text is looked up as a key: the readers never give one
            _ => return Err(to_typescript("a symbol that is not a number")),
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
        walk(s.get("content"), Some(&next), group, depth + 1, symbols, out)?;
    }
    Ok(())
}

/// yUpModel(file).
pub fn y_up_model(file: Value) -> R<Value> {
    let kv = match file {
        Value::Obj(kv) => kv,
        other => return Err(to_typescript(if nullish(&other) { "no file" } else { "a file that is not an object" })),
    };
    let file = Value::Obj(kv);
    let frame = file.get("frame");
    let z = matches!(frame.get("yUp"), Value::Bool(false)) || !file.get("tree").is_undefined();
    if !z {
        return Ok(file);
    }
    let tree = file.get("tree");
    let parts: Vec<Value> = if truthy(tree) {
        let symbols = match tree.get("symbols") {
            Value::Undefined => return Err(to_typescript("a tree without symbols")),
            s => list(s)?,
        };
        let mut out = Vec::new();
        walk(tree.get("top"), None, &Value::Undefined, 0, symbols, &mut out)?;
        out
    } else {
        list(file.get("parts"))?.iter().map(|p| turned_part(p, None, None)).collect::<R<_>>()?
    };
    let mm = match frame {
        Value::Undefined | Value::Null => Value::Num(1.0),
        f => match f.get("mm") {
            Value::Undefined | Value::Null => Value::Num(1.0),
            v => v.clone(),
        },
    };
    let Value::Obj(kv) = file else { unreachable!() };
    let mut rest = Obj(kv.into_iter().filter(|(k, _)| k.as_str() != "tree").collect());
    rest.put("parts", Value::Arr(parts));
    rest.put("frame", Obj::new().set("mm", mm).set("yUp", true));
    Ok(rest.into())
}
