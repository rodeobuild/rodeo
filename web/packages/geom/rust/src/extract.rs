//! extractShapes.ts in Rust, the parts shared with the analysis tools so far: `joined`, which chains straight pieces
//! into curves. autoHybridShapes.ts uses the same function (one copy, here). Each port runs the TypeScript's
//! operations in the same order, so its values are the same to the bit. The extract tools (ops 801 to 849) come later.

use crate::pack::{sub, unit, dot, V3};
use rodeo_format::{js, Key, Value};
use std::collections::HashMap;

/// A curve: its points, and whether it closes.
#[derive(Clone, Debug, PartialEq)]
pub struct Curve {
    pub points: Vec<V3>,
    pub closed: bool,
}

/// Map key for a point at a tolerance: each coordinate rounded to whole steps (the TypeScript's keyMaker). Numbers
/// are told apart as JavaScript's string form tells them apart, so -0 is 0.
fn key_of(p: V3, tol: f64) -> [u64; 3] {
    let mut out = [0u64; 3];
    for k in 0..3 {
        let v = js::round(p[k] / tol) + 0.0;
        out[k] = if v == 0.0 { 0 } else { v.to_bits() };
    }
    out
}

/// A curve without the points that lie on the straight between their neighbours (withoutSpare).
fn without_spare(points: Vec<V3>, closed: bool) -> Curve {
    let n = points.len();
    let mut kept = Vec::with_capacity(n);
    for i in 0..n {
        let p = points[i];
        let keep = if !closed && (i == 0 || i == n - 1) {
            true
        } else {
            let a = unit(sub(p, points[(i + n - 1) % n]));
            let b = unit(sub(points[(i + 1) % n], p));
            dot(a, b) < 0.999999
        };
        if keep {
            kept.push(p);
        }
    }
    Curve { points: kept, closed }
}

/// Straight pieces joined end to end, through each point just two of them share: where more meet, a curve stops.
/// Points are keyed at max(size × 1e-6, 1e-4); lists keep their insertion order, as the TypeScript Map does.
pub fn joined(segments: &[(V3, V3)], size: f64) -> Vec<Curve> {
    let tol = js::max(size * 1e-6, 1e-4);
    let mut index: HashMap<[u64; 3], usize> = HashMap::new();
    let mut keys: Vec<[u64; 3]> = Vec::new();
    let mut lists: Vec<Vec<usize>> = Vec::new();
    let mut add_to = |k: [u64; 3], i: usize, index: &mut HashMap<[u64; 3], usize>| {
        let slot = match index.get(&k) {
            Some(&s) => s,
            None => {
                keys.push(k);
                lists.push(Vec::new());
                index.insert(k, keys.len() - 1);
                keys.len() - 1
            }
        };
        lists[slot].push(i);
    };
    for (i, s) in segments.iter().enumerate() {
        for p in [s.0, s.1] {
            add_to(key_of(p, tol), i, &mut index);
        }
    }
    let mut used = vec![false; segments.len()];
    let follow = |start: [u64; 3], used: &mut Vec<bool>| -> Option<Curve> {
        let first = {
            let list = &lists[index[&start]];
            list.iter().copied().find(|&i| !used[i])?
        };
        let mut points: Vec<V3> = Vec::new();
        let mut tip = start;
        let mut piece = Some(first);
        while let Some(pc) = piece {
            used[pc] = true;
            let (a, b) = segments[pc];
            let far = if key_of(a, tol) == tip { b } else { a };
            if points.is_empty() {
                points.push(if key_of(a, tol) == tip { a } else { b });
            }
            points.push(far);
            tip = key_of(far, tol);
            piece = match index.get(&tip) {
                Some(&slot) if lists[slot].len() == 2 => lists[slot].iter().copied().find(|&i| !used[i]),
                _ => None,
            };
        }
        let closed = points.len() > 3 && key_of(points[0], tol) == key_of(points[points.len() - 1], tol);
        if closed {
            points.pop();
        }
        Some(without_spare(points, closed))
    };
    let mut out = Vec::new();
    // from the points where curves end first, so a closed one isn't started halfway along another
    for slot in 0..keys.len() {
        if lists[slot].len() == 2 {
            continue;
        }
        let k = keys[slot];
        while let Some(c) = follow(k, &mut used) {
            out.push(c);
        }
    }
    for slot in 0..keys.len() {
        let k = keys[slot];
        while let Some(c) = follow(k, &mut used) {
            out.push(c);
        }
    }
    out
}

/// The module's operations of this file (extractShapes.ts): 1 joined (straight pieces chained into curves). Input:
/// the segments' corners, six numbers each, and the size. Output: each curve as { points, closed }.
pub fn call(own: u32, input: Value) -> Result<Value, String> {
    match own {
        1 => {
            let flat = match input.at(0) {
                Value::F64s(f) => f.clone(),
                _ => return Err("the segments must be a Float64Array".into()),
            };
            let size = input.at(1).as_f64().ok_or_else(|| "the size must be a number".to_string())?;
            let segs: Vec<(V3, V3)> = flat.chunks_exact(6).map(|c| ([c[0], c[1], c[2]], [c[3], c[4], c[5]])).collect();
            let curves = joined(&segs, size);
            Ok(Value::Arr(
                curves
                    .into_iter()
                    .map(|c| {
                        Value::Obj(vec![
                            (Key::from("points"), Value::Arr(c.points.into_iter().map(|p| Value::Nums(p.to_vec())).collect())),
                            (Key::from("closed"), Value::Bool(c.closed)),
                        ])
                    })
                    .collect(),
            ))
        }
        _ => Err(format!("no operation {own} in extract")),
    }
}
