//! ccadShapes.ts's loop helpers, step for step (the same float operations in the same order as the TypeScript bodies, the
//! ...Ts names, which still run without stage.wasm): module 15. pathLength (op 1501), along (1502), simplify (1503),
//! crossings (1504) and hopped (1505, which uses hopOver's hopPoints and hopRefusal from hop_over.rs, module 16).
//! loopArc, rowSlots, cleanLoops, the numbering and the rest stay in TypeScript for now.
//!
//! Points cross as x, y pairs (flat). `hopped` takes its hops as five numbers each: the piece, the crossing's x and y, the
//! radius, and down (1 or 0). It answers as the point count, the points, then one kind code a point (0 corner, 3 through).
//! A non-finite number, or a run that a sort cannot order (a key that is not a number), is handed to the TypeScript.

use crate::hop_over::{hop_points, hop_refusal, P};
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

/// ccadShapes.ts's EPS (hopOver.ts has its own, 1e-9)
const EPS: f64 = 1e-6;
const CORNER: f64 = 0.0;
const THROUGH: f64 = 3.0;

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // pathLength: (the points flat)
        1 => path_length(input),
        // along: (the points flat; the distance)
        2 => along_op(input),
        // simplify: (the points flat)
        3 => simplify_op(input),
        // crossings: (run a's points flat; run b's points flat)
        4 => crossings_op(input),
        // hopped: (the points flat; the hops, five numbers each)
        5 => hopped_op(input),
        _ => Err(format!("no operation {own} in ccad_shapes")),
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

fn finite(v: &Value, why: &str) -> Result<f64, String> {
    v.as_f64().filter(|x| x.is_finite()).ok_or_else(|| hand(why))
}

/// ccadShapes.ts's pathLength: the sum of the piece lengths, from 0.
pub(crate) fn path_length_of(pts: &[P]) -> f64 {
    let mut n = 0.0;
    for i in 1..pts.len() {
        n += js::hypot2(pts[i].0 - pts[i - 1].0, pts[i].1 - pts[i - 1].1);
    }
    n
}

fn path_length(input: &Value) -> Result<Value, String> {
    let pts = points(input, "the points are finite numbers")?;
    Ok(Value::Num(path_length_of(&pts)))
}

/// ccadShapes.ts's along: the point `d` along the path and the way it runs there.
pub(crate) fn along_at(pts: &[P], d: f64) -> (P, P) {
    let mut left = js::max(0.0, d);
    for i in 1..pts.len() {
        let a = pts[i - 1];
        let b = pts[i];
        let n = js::hypot2(b.0 - a.0, b.1 - a.1);
        if n < EPS {
            continue;
        }
        let dir = ((b.0 - a.0) / n, (b.1 - a.1) / n);
        if left <= n || i == pts.len() - 1 {
            let k = js::min(left, n);
            return ((a.0 + dir.0 * k, a.1 + dir.1 * k), dir);
        }
        left -= n;
    }
    (pts.first().copied().unwrap_or((0.0, 0.0)), (1.0, 0.0))
}

fn along_op(input: &Value) -> Result<Value, String> {
    let pts = points(input.at(0), "the points are finite numbers")?;
    let d = finite(input.at(1), "the distance is a finite number")?;
    let (at, dir) = along_at(&pts, d);
    Ok(Value::F64s(vec![at.0, at.1, dir.0, dir.1]))
}

/// ccadShapes.ts's simplify: takes out repeated points and the middle of three in a line.
fn simplify_pts(pts: &[P]) -> Vec<P> {
    let mut out: Vec<P> = Vec::with_capacity(pts.len());
    for &p in pts {
        if let Some(&last) = out.last() {
            if js::hypot2(p.0 - last.0, p.1 - last.1) < EPS {
                continue;
            }
        }
        if out.len() >= 2 {
            let last = out[out.len() - 1];
            let before = out[out.len() - 2];
            let cross = (last.0 - before.0) * (p.1 - before.1) - (last.1 - before.1) * (p.0 - before.0);
            if cross.abs() < EPS * js::max(1.0, js::hypot2(p.0 - before.0, p.1 - before.1)) {
                out.pop();
            }
        }
        out.push(p);
    }
    out
}

fn simplify_op(input: &Value) -> Result<Value, String> {
    let pts = points(input, "the points are finite numbers")?;
    let out = simplify_pts(&pts);
    Ok(Value::F64s(out.iter().flat_map(|p| [p.0, p.1]).collect()))
}

/// ccadShapes.ts's crossings: where run b's straight pieces cross run a's, as piece, x, y triples.
fn crossings_pts(a: &[P], b: &[P]) -> Vec<f64> {
    let mut out: Vec<f64> = Vec::new();
    for i in 1..a.len() {
        let p = a[i - 1];
        let r = (a[i].0 - p.0, a[i].1 - p.1);
        for j in 1..b.len() {
            let q = b[j - 1];
            let s = (b[j].0 - q.0, b[j].1 - q.1);
            let den = r.0 * s.1 - r.1 * s.0;
            if den.abs() < EPS * js::hypot2(r.0, r.1) * js::hypot2(s.0, s.1) {
                continue;
            }
            let t = ((q.0 - p.0) * s.1 - (q.1 - p.1) * s.0) / den;
            let u = ((q.0 - p.0) * r.1 - (q.1 - p.1) * r.0) / den;
            if t > EPS && t < 1.0 - EPS && u > EPS && u < 1.0 - EPS {
                out.extend_from_slice(&[(i - 1) as f64, p.0 + r.0 * t, p.1 + r.1 * t]);
            }
        }
    }
    out
}

fn crossings_op(input: &Value) -> Result<Value, String> {
    let a = points(input.at(0), "run a's points are finite numbers")?;
    let b = points(input.at(1), "run b's points are finite numbers")?;
    Ok(Value::F64s(crossings_pts(&a, &b)))
}

struct Hop {
    piece: f64,
    at: P,
    radius: f64,
    down: bool,
}

/// ccadShapes.ts's hopped: the run drawn with a hop over each crossing in `hops`; the points and their kind codes. Refused
/// (handed) when a sort key is not a number, as the TypeScript's comparator would give NaN.
fn hopped_pts(pts: &[P], hops: &[Hop]) -> Result<(Vec<P>, Vec<f64>), String> {
    let mut out: Vec<P> = vec![pts[0]];
    let mut kinds: Vec<f64> = vec![CORNER];
    for i in 1..pts.len() {
        let a = pts[i - 1];
        let b = pts[i];
        let len = js::hypot2(b.0 - a.0, b.1 - a.1);
        // `len || 1`: a zero or NaN length divides by 1
        let denom = if len == 0.0 || len.is_nan() { 1.0 } else { len };
        let along = |p: P| ((p.0 - a.0) * (b.0 - a.0) + (p.1 - a.1) * (b.1 - a.1)) / denom;
        let here: Vec<&Hop> = hops.iter().filter(|h| h.piece == (i - 1) as f64).collect();
        let keys: Vec<f64> = here.iter().map(|h| along(h.at)).collect();
        if keys.iter().any(|k| !k.is_finite()) {
            return Err(hand("a hop's place along its piece is a number"));
        }
        let mut order: Vec<usize> = (0..here.len()).collect();
        order.sort_by(|&x, &y| keys[x].partial_cmp(&keys[y]).unwrap_or(std::cmp::Ordering::Equal));
        let mut reached = 0.0;
        for &k in &order {
            let h = here[k];
            let key = keys[k];
            if len < EPS || hop_refusal(a, b, h.at, h.radius) || key - h.radius < reached - EPS {
                continue;
            }
            let [before, top, after] = hop_points(a, b, h.at, h.radius, h.down);
            out.push(before);
            out.push(top);
            out.push(after);
            kinds.extend_from_slice(&[CORNER, THROUGH, CORNER]);
            reached = key + h.radius;
        }
        out.push(b);
        kinds.push(CORNER);
    }
    Ok((out, kinds))
}

fn hopped_op(input: &Value) -> Result<Value, String> {
    let pts = points(input.at(0), "the points are finite numbers")?;
    if pts.is_empty() {
        return Err(hand("a run with points"));
    }
    let flat = input.at(1).nums().ok_or_else(|| hand("the hops are numbers"))?;
    if flat.len() % 5 != 0 || flat.iter().any(|x| !x.is_finite()) {
        return Err(hand("hops of five finite numbers"));
    }
    let hops: Vec<Hop> = flat
        .chunks_exact(5)
        .map(|c| Hop { piece: c[0], at: (c[1], c[2]), radius: c[3], down: c[4] != 0.0 })
        .collect();
    let (out, kinds) = hopped_pts(&pts, &hops)?;
    let mut f: Vec<f64> = Vec::with_capacity(1 + 2 * out.len() + kinds.len());
    f.push(out.len() as f64);
    for p in &out {
        f.push(p.0);
        f.push(p.1);
    }
    f.extend(kinds);
    Ok(Value::F64s(f))
}
