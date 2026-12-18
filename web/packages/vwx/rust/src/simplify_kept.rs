//! simplify.ts in Rust (op 1290): keptVertices, the vertices of an outline that stay when it is simplified, by deviation
//! (Douglas-Peucker between pinned vertices) or by distance (each vertex within the tolerance of the last kept one goes).
//! simplifiedRecord (it reads and rebuilds Rec records) and the SIMPLIFIABLE set stay in TypeScript.
//!
//!   1290 keptVertices(pts, closed, fixed, by, tolerance) -> number[] | null
//!
//! Each vertex must be a list of numbers, all of one length (JavaScript's dist would read a missing coordinate as NaN, which
//! is not reproduced here), and `fixed` a list of booleans; anything else is handed to the TypeScript. Squares use the
//! engine's Math.pow (as `** 2` does in JavaScript), and the lengths its Math.sqrt.

use std::collections::BTreeSet;

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

type R<T> = Result<T, String>;

/// Lengths this close are the same (mm): simplify.ts's EPS.
const EPS: f64 = 1e-6;

fn dist(a: &[f64], b: &[f64]) -> f64 {
    let mut s = 0.0f64;
    for k in 0..a.len() {
        s += js::pow(a[k] - b[k], 2.0);
    }
    s.sqrt()
}

/// The distance from `p` to the segment from `a` to `b`.
fn segment_dist(p: &[f64], a: &[f64], b: &[f64]) -> f64 {
    let mut ab2 = 0.0f64;
    let mut t = 0.0f64;
    for k in 0..a.len() {
        ab2 += js::pow(b[k] - a[k], 2.0);
        t += (p[k] - a[k]) * (b[k] - a[k]);
    }
    t = if ab2 > 0.0 { js::max(0.0, js::min(1.0, t / ab2)) } else { 0.0 };
    let mut s = 0.0f64;
    for k in 0..a.len() {
        s += js::pow(p[k] - (a[k] + t * (b[k] - a[k])), 2.0);
    }
    s.sqrt()
}

/// byDeviation: Douglas-Peucker between the pinned vertices.
fn by_deviation(pts: &[Vec<f64>], closed: bool, pinned: &dyn Fn(usize) -> bool, tolerance: f64) -> Vec<usize> {
    let n = pts.len();
    let mut keep: BTreeSet<usize> = (0..n).filter(|&i| pinned(i)).collect();
    // a closed outline held at its start alone is split at the vertex farthest from it
    if closed && keep.len() == 1 {
        let mut far = 0usize;
        for i in 1..n {
            if dist(&pts[i], &pts[0]) > dist(&pts[far], &pts[0]) {
                far = i;
            }
        }
        if far > 0 {
            keep.insert(far);
        }
    }
    let anchors: Vec<usize> = keep.iter().copied().collect();
    let mut runs: Vec<(usize, usize)> = Vec::new();
    for k in 0..anchors.len().saturating_sub(1) {
        runs.push((anchors[k], anchors[k + 1]));
    }
    if closed && !anchors.is_empty() {
        runs.push((anchors[anchors.len() - 1], anchors[0] + n));
    }
    let at = |i: usize| -> &[f64] { &pts[i % n] };
    while let Some((a, b)) = runs.pop() {
        let mut worst: isize = -1;
        let mut far = -1.0f64;
        for i in a + 1..b {
            let d = segment_dist(at(i), at(a), at(b));
            if d > far {
                far = d;
                worst = i as isize;
            }
        }
        if worst < 0 || far <= tolerance + EPS {
            continue;
        }
        let w = worst as usize;
        keep.insert(w % n);
        runs.push((a, w));
        runs.push((w, b));
    }
    keep.into_iter().collect()
}

/// byDistance: a vertex goes when it lies within the tolerance of the vertex kept before it or after it.
fn by_distance(pts: &[Vec<f64>], closed: bool, pinned: &dyn Fn(usize) -> bool, tolerance: f64) -> Vec<usize> {
    let n = pts.len();
    let mut kept: Vec<usize> = vec![0];
    for i in 1..n {
        if pinned(i) || dist(&pts[i], &pts[*kept.last().unwrap()]) > tolerance + EPS {
            kept.push(i);
        }
    }
    // one left near the vertex after it (the end's included; a closed outline's last wraps to its start)
    let orig = kept.len();
    for k in (1..orig).rev() {
        let i = kept[k];
        if pinned(i) {
            continue;
        }
        let next: isize = if k + 1 < kept.len() {
            kept[k + 1] as isize
        } else if closed {
            0
        } else {
            -1
        };
        if next >= 0 && dist(&pts[i], &pts[next as usize]) <= tolerance + EPS {
            kept.remove(k);
        }
    }
    kept
}

fn vertices_of(v: &Value) -> R<Vec<Vec<f64>>> {
    let items = match v {
        Value::Arr(items) => items,
        _ => return Err(to_typescript("vertices that are not a list")),
    };
    let mut out: Vec<Vec<f64>> = Vec::with_capacity(items.len());
    let mut dims: Option<usize> = None;
    for it in items {
        let xs: Vec<f64> = match it {
            Value::Nums(n) => n.clone(),
            Value::Arr(xs) => xs
                .iter()
                .map(|x| match x {
                    Value::Num(n) => Ok(*n),
                    _ => Err(to_typescript("a coordinate that is not a number")),
                })
                .collect::<R<Vec<f64>>>()?,
            _ => return Err(to_typescript("a vertex that is not a list")),
        };
        match dims {
            None => dims = Some(xs.len()),
            Some(d) if d != xs.len() => return Err(to_typescript("vertices of different lengths")),
            _ => {}
        }
        out.push(xs);
    }
    Ok(out)
}

/// keptVertices(pts, closed, fixed, by, tolerance).
fn kept_vertices(pts: &[Vec<f64>], closed: bool, fixed: &[bool], deviation: bool, tolerance: f64) -> Option<Vec<usize>> {
    let n = pts.len();
    if n < if closed { 4 } else { 3 } {
        return None;
    }
    let pinned = |i: usize| -> bool { i == 0 || (!closed && i == n - 1) || fixed.get(i).copied().unwrap_or(false) };
    let keep = if deviation { by_deviation(pts, closed, &pinned, tolerance) } else { by_distance(pts, closed, &pinned, tolerance) };
    if keep.len() == n || keep.len() < if closed { 3 } else { 2 } {
        return None;
    }
    Some(keep)
}

pub fn call(op: u32, input: &Value) -> R<Value> {
    match op {
        1290 => {
            let pts = vertices_of(input.at(0))?;
            let closed = match input.at(1) {
                Value::Bool(b) => *b,
                _ => return Err(to_typescript("closed that is not a boolean")),
            };
            let fixed: Vec<bool> = match input.at(2) {
                Value::Arr(items) => items
                    .iter()
                    .map(|x| match x {
                        Value::Bool(b) => Ok(*b),
                        Value::Undefined => Ok(false),
                        _ => Err(to_typescript("a fixed flag that is not a boolean")),
                    })
                    .collect::<R<Vec<bool>>>()?,
                _ => return Err(to_typescript("fixed that is not a list")),
            };
            let deviation = match input.at(3) {
                Value::Str(s) => s == "deviation",
                _ => return Err(to_typescript("by that is not a string")),
            };
            let tolerance = match input.at(4) {
                Value::Num(n) => *n,
                _ => return Err(to_typescript("a tolerance that is not a number")),
            };
            Ok(match kept_vertices(&pts, closed, &fixed, deviation, tolerance) {
                Some(keep) => Value::Nums(keep.into_iter().map(|i| i as f64).collect()),
                None => Value::Null,
            })
        }
        _ => Err(format!("no operation {op}")),
    }
}
