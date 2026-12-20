//! rerouteShapes.ts's busSteps, step for step (the same float operations in the same order as the TypeScript's, which runs
//! without stage.wasm): module 18, op 1801. The bus's points and the sources' points cross flat (x, y pairs); the steps
//! answer as one number a source. busCorners and offsetPath stay in TypeScript: schematic.ts calls them once per circuit
//! in its own loop, and a crossing there costs more than their few sums. nearestOn and sideOf are busSteps' helpers.
//! Odd inputs go to the TypeScript: a non-finite number, a bus with no points for a source to be near (TypeScript throws).

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

/// rerouteShapes.ts's EPS
const EPS: f64 = 1e-9;

type P = (f64, f64);

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // busSteps: (the bus's points flat; the sources' points flat)
        1 => bus_steps_op(input),
        _ => Err(format!("no operation {own} in reroute_shapes")),
    }
}

fn hand(why: &str) -> String {
    to_typescript(why)
}

/// The points as x, y pairs; handed to the TypeScript unless every number is finite.
fn points(v: &Value, why: &str) -> Result<Vec<P>, String> {
    let flat = v.nums().ok_or_else(|| hand(why))?;
    if flat.len() % 2 != 0 || flat.iter().any(|x| !x.is_finite()) {
        return Err(hand(why));
    }
    Ok(flat.chunks_exact(2).map(|c| (c[0], c[1])).collect())
}

fn sub(a: P, b: P) -> P {
    (a.0 - b.0, a.1 - b.1)
}

fn dist(a: P, b: P) -> f64 {
    js::hypot2(a.0 - b.0, a.1 - b.1)
}

/// A path without its repeated points (reroute's distinct): each point against the one before it in the given path.
fn distinct(pts: &[P]) -> Vec<P> {
    (0..pts.len()).filter(|&i| i == 0 || dist(pts[i], pts[i - 1]) > EPS).map(|i| pts[i]).collect()
}

/// nearestOn's answer, the parts busSteps uses: where, on which piece, and how far.
struct Near {
    at: P,
    piece: usize,
    distance: f64,
}

/// nearestOn: None for a path with no points (the TypeScript throws there).
fn nearest_on(pts: &[P], p: P) -> Option<Near> {
    let first = *pts.first()?;
    let mut best = Near { at: first, piece: 0, distance: dist(p, first) };
    for i in 1..pts.len() {
        let a = pts[i - 1];
        let d = sub(pts[i], a);
        let len = js::hypot2(d.0, d.1);
        let t = if len < EPS {
            0.0
        } else {
            js::max(0.0, js::min(1.0, ((p.0 - a.0) * d.0 + (p.1 - a.1) * d.1) / (len * len)))
        };
        let at = (a.0 + d.0 * t, a.1 + d.1 * t);
        let distance = dist(p, at);
        if distance < best.distance - EPS {
            best = Near { at, piece: i - 1, distance };
        }
    }
    Some(best)
}

/// sideOf: 1 on the path's left, -1 on its right, 0 on it (by the piece nearest the point). None where nearestOn throws.
fn side_of(pts: &[P], p: P) -> Option<f64> {
    let path = distinct(pts);
    if path.len() < 2 {
        return Some(0.0);
    }
    let near = nearest_on(&path, p)?;
    let d = sub(path[near.piece + 1], path[near.piece]);
    let cross = d.0 * (p.1 - near.at.1) - d.1 * (p.0 - near.at.0);
    Some(if cross.abs() < EPS { 0.0 } else { js::sign(cross) })
}

/// busSteps: how far from the bus each circuit runs, in steps of the gap: the sources on the bus's left take 1, 2…, those
/// on its right -1, -2…, nearest first, ties in source order (a stable sort on distance, then index).
fn bus_steps_op(input: &Value) -> Result<Value, String> {
    let bus = points(input.at(0), "the bus points are finite numbers")?;
    let sources = points(input.at(1), "the source points are finite numbers")?;
    if sources.is_empty() {
        return Ok(Value::F64s(Vec::new()));
    }
    let path = distinct(&bus);
    if path.is_empty() {
        return Err(hand("a bus with points for its sources"));
    }
    let mut facts: Vec<(usize, f64, f64)> = Vec::with_capacity(sources.len());
    for (i, &p) in sources.iter().enumerate() {
        let s = side_of(&path, p).ok_or_else(|| hand("a bus with points for its sources"))?;
        // JavaScript's `sideOf(...) || 1`: 0 and NaN count as 1
        let side = if s == 0.0 || s.is_nan() { 1.0 } else { s };
        let distance = nearest_on(&path, p).ok_or_else(|| hand("a bus with points for its sources"))?.distance;
        facts.push((i, side, distance));
    }
    let mut steps = vec![0.0; sources.len()];
    for side in [1.0, -1.0] {
        let mut list: Vec<(usize, f64)> = facts.iter().filter(|f| f.1 == side).map(|f| (f.0, f.2)).collect();
        // a - b || i - j: the second key when the first is 0 or NaN
        js::sort_by(&mut list, |a, b| {
            let d = a.1 - b.1;
            if d != 0.0 && !d.is_nan() {
                d
            } else {
                a.0 as f64 - b.0 as f64
            }
        });
        for (n, f) in list.iter().enumerate() {
            steps[f.0] = side * (n as f64 + 1.0);
        }
    }
    Ok(Value::F64s(steps))
}
