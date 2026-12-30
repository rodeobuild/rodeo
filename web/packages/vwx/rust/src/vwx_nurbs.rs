//! vwxNurbs.ts in Rust, step for step: a type-111 NURBS record's curves (readNurbsCurves), their points by de Boor's
//! algorithm (nurbsCurvePoints), and a free curve's plan points (nurbsPlanPoints, with the turning points of x and y).
//!
//! Counts read from the file are u64 in the bounds checks: a 32-bit count times 32 overflows usize on WebAssembly.

use crate::dview::{f64 as rf64, u32};
use crate::types::{field, items, number_list};
use rodeo_format::js;
use rodeo_format::{Obj, Value};

pub const NURBS_CURVE: u32 = 111;
const COUNT: usize = 0x8c;
const FIRST: usize = 0x90;
/// the kind of a straight line kept as its start and its run (vwxNurbs.ts), and the bytes after its knots
const LINE_KIND: u32 = 2;
const LINE_TAIL: u64 = 48;
/// curves that follow one another meet within this, mm
const JOIN: f64 = 1e-3;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct P3 {
    pub x: f64,
    pub y: f64,
    pub z: f64,
}

/// A NurbsCurve: its degree, its unweighted control points, weights and knots.
#[derive(Clone, Debug)]
pub struct NurbsCurve {
    pub degree: f64,
    pub points: Vec<P3>,
    pub weights: Vec<f64>,
    pub knots: Vec<f64>,
}

/// readNurbsCurves: the curves of a type-111 record, or None when its counts don't fit its length. Every read is inside
/// the record (checked first), so a DataView error can't come from here.
pub fn read_nurbs_curves(d: &[u8]) -> Result<Option<Vec<NurbsCurve>>, String> {
    if d.len() < FIRST {
        return Ok(None);
    }
    let count = u32(d, COUNT)?;
    if count < 1 || count > 1024 {
        return Ok(None);
    }
    let mut out = Vec::with_capacity(count as usize);
    let mut at: u64 = FIRST as u64;
    for _ in 0..count {
        if at + 16 > d.len() as u64 {
            return Ok(None);
        }
        let a = at as usize;
        let n = u32(d, a)? as u64;
        let k = u32(d, a + 4)? as u64;
        let degree = u32(d, a + 8)? as u64;
        let line = u32(d, a + 12)? == LINE_KIND && n == 2 && degree == 1;
        let tail = if line { LINE_TAIL } else { 0 };
        // a degree below the point count (vwxNurbs.ts): de Boor's algorithm reads the points from p to n - 1
        if n < 2 || degree < 1 || degree >= n || k != n + degree + 1 || at + 16 + 32 * n + 8 * k + tail > d.len() as u64 {
            return Ok(None);
        }
        at += 16;
        let mut points: Vec<P3> = Vec::with_capacity(n as usize);
        let mut weights: Vec<f64> = Vec::with_capacity(n as usize);
        for _ in 0..n {
            let p = at as usize;
            let w = rf64(d, p + 24)?;
            if !(w > 0.0) {
                return Ok(None);
            }
            points.push(P3 { x: rf64(d, p)? / w, y: rf64(d, p + 8)? / w, z: rf64(d, p + 16)? / w });
            weights.push(w);
            at += 32;
        }
        if line {
            points[1] = P3 { x: points[0].x + points[1].x, y: points[0].y + points[1].y, z: points[0].z + points[1].z };
        }
        let mut knots: Vec<f64> = Vec::with_capacity(k as usize);
        for _ in 0..k {
            knots.push(rf64(d, at as usize)?);
            at += 8;
        }
        at += tail;
        if !knots.iter().all(|x| x.is_finite()) || !points.iter().all(|q| q.x.is_finite() && q.y.is_finite() && q.z.is_finite()) {
            return Ok(None);
        }
        out.push(NurbsCurve { degree: degree as f64, points, weights, knots });
    }
    Ok(if at == d.len() as u64 { Some(out) } else { None })
}

/// pointAt: the curve's point at `t` by de Boor's algorithm.
fn point_at(c: &NurbsCurve, t: f64) -> P3 {
    let p = c.degree as usize;
    let points = &c.points;
    let weights = &c.weights;
    let knots = &c.knots;
    let n = points.len();
    // the span holding t: the last j with knots[j] <= t < knots[j + 1], kept inside p..n-1
    let mut j = p;
    while j < n - 1 && knots[j + 1] <= t {
        j += 1;
    }
    let mut h: Vec<[f64; 4]> = Vec::with_capacity(p + 1);
    for i in 0..=p {
        let q = points[j - p + i];
        let w = weights[j - p + i];
        h.push([q.x * w, q.y * w, q.z * w, w]);
    }
    for r in 1..=p {
        let mut i = p;
        while i >= r {
            let g = j - p + i;
            let den = knots[g + p - r + 1] - knots[g];
            let a = if den == 0.0 { 0.0 } else { (t - knots[g]) / den };
            let prev = h[i - 1];
            let cur = h[i];
            let mut next = [0.0f64; 4];
            for m in 0..4 {
                next[m] = (1.0 - a) * prev[m] + a * cur[m];
            }
            h[i] = next;
            if i == 0 {
                break;
            }
            i -= 1;
        }
    }
    let [x, y, z, w] = h[p];
    P3 { x: x / w, y: y / w, z: z / w }
}

/// sampleParams: the parameters `per_span` to each non-empty knot span (4000 at most), evenly in t.
fn sample_params(c: &NurbsCurve, per_span: f64) -> Vec<f64> {
    let p = c.degree as usize;
    let n = c.points.len();
    let knots = &c.knots;
    let lo = knots[p];
    let hi = knots[n];
    if !(hi > lo) {
        return Vec::new();
    }
    // a Set's size: the distinct values (SameValueZero: -0 and 0 are one, and NaN one; knots are finite here)
    // knots.slice(p, n + 1): clamped, empty when p is past n
    let window: &[f64] = if p < n + 1 { &knots[p..(n + 1).min(knots.len())] } else { &[] };
    let mut distinct: Vec<f64> = Vec::new();
    for &x in window {
        if !distinct.iter().any(|&y| y == x) {
            distinct.push(x);
        }
    }
    let spans = distinct.len() as f64 - 1.0;
    let samples = js::min(4000.0, js::max(8.0, spans * per_span));
    let mut out = Vec::new();
    let mut s = 0.0;
    while s <= samples {
        out.push(if s == samples { hi } else { lo + ((hi - lo) * s) / samples });
        s += 1.0;
    }
    out
}

/// nurbsCurvePoints: points along a curve, `per_span` to each non-empty knot span (4000 at most).
pub fn nurbs_curve_points(c: &NurbsCurve, per_span: f64) -> Vec<P3> {
    sample_params(c, per_span).into_iter().map(|t| point_at(c, t)).collect()
}

/// turningParams: the parameters where the curve turns in x or in y, each between the two samples of `ts` that bracket
/// it: the root of that axis's slope, found by bisection on the sign of a central difference.
fn turning_params(c: &NurbsCurve, ts: &[f64]) -> Vec<f64> {
    let pts: Vec<P3> = ts.iter().map(|&t| point_at(c, t)).collect();
    let mut out = Vec::new();
    // ts[ts.length - 1] - ts[0]: NaN when there are no samples (JavaScript's undefined), and the loop below then runs not at all
    let h = 1e-6 * (ts.last().copied().unwrap_or(f64::NAN) - ts.first().copied().unwrap_or(f64::NAN));
    let mut i = 1;
    while i + 1 < ts.len() {
        for axis in 0..2 {
            let coord = |q: P3| if axis == 0 { q.x } else { q.y };
            let up = coord(pts[i]) - coord(pts[i - 1]);
            let down = coord(pts[i + 1]) - coord(pts[i]);
            if up * down >= 0.0 {
                continue;
            }
            let slope = |t: f64| coord(point_at(c, t + h)) - coord(point_at(c, t - h));
            let mut lo = ts[i - 1];
            let mut hi = ts[i + 1];
            let s_lo = js::sign(slope(lo));
            if s_lo == 0.0 || js::sign(slope(hi)) != -s_lo {
                continue;
            }
            let mut it = 0;
            while it < 80 && hi - lo > 1e-15 * js::max(1.0, hi.abs()) {
                let mid = (lo + hi) / 2.0;
                if js::sign(slope(mid)) == s_lo {
                    lo = mid;
                } else {
                    hi = mid;
                }
                it += 1;
            }
            out.push((lo + hi) / 2.0);
        }
        i += 1;
    }
    out
}

/// planOf: one curve's plan, its even samples and its turning points in x and y.
fn plan_of(c: &NurbsCurve) -> Vec<(f64, f64)> {
    let ts = sample_params(c, 32.0);
    let mut all: Vec<f64> = ts.clone();
    all.extend(turning_params(c, &ts));
    // all.sort((a, b) => a - b), V8's sort
    js::sort_by(&mut all, |a, b| a - b);
    all.iter().map(|&t| point_at(c, t)).map(|q| (q.x, q.y)).collect()
}

/// nurbsPlanPoints: a free NURBS curve's plan (its points seen from above), or None when the record doesn't read, when
/// its curves don't follow one another end to end, or when it is seen end on.
pub fn nurbs_plan_points(d: &[u8]) -> Result<Option<Vec<(f64, f64)>>, String> {
    let Some(curves) = read_nurbs_curves(d)? else { return Ok(None) };
    let mut pts: Vec<(f64, f64)> = Vec::new();
    for c in &curves {
        let own = plan_of(c);
        if own.len() < 2 {
            return Ok(None);
        }
        let last = pts.last().copied();
        if let Some(l) = last {
            if !((own[0].0 - l.0).abs() <= JOIN && (own[0].1 - l.1).abs() <= JOIN) {
                return Ok(None);
            }
        }
        pts.extend_from_slice(&own[if last.is_some() { 1 } else { 0 }..]);
    }
    let (first, end) = (pts[0], pts[pts.len() - 1]);
    // an outline that comes back to its start closes on it
    if curves.len() > 1 && (end.0 - first.0).abs() <= JOIN && (end.1 - first.1).abs() <= JOIN {
        let at = pts.len() - 1;
        pts[at] = first;
    }
    Ok(if pts.iter().any(|q| (q.0 - first.0).abs() > 1e-9 || (q.1 - first.1).abs() > 1e-9) { Some(pts) } else { None })
}

/// A curve as the TypeScript holds it, from its object (degree, points as {x, y, z}, weights, knots).
pub fn curve_from_value(v: &Value) -> Result<NurbsCurve, String> {
    let degree = num_of(field(v, "degree"))?;
    let points = items(field(v, "points"))
        .iter()
        .map(|q| Ok(P3 { x: num_of(field(q, "x"))?, y: num_of(field(q, "y"))?, z: num_of(field(q, "z"))? }))
        .collect::<Result<Vec<P3>, String>>()?;
    let weights = number_list(field(v, "weights"));
    let knots = number_list(field(v, "knots"));
    Ok(NurbsCurve { degree, points, weights, knots })
}

fn num_of(v: &Value) -> Result<f64, String> {
    match v {
        Value::Num(n) => Ok(*n),
        _ => Err(rodeo_format::wasm::to_typescript("a coordinate that is not a number")),
    }
}

pub fn p3_value(p: P3) -> Value {
    Obj::new().set("x", p.x).set("y", p.y).set("z", p.z).into()
}

pub fn curve_value(c: &NurbsCurve) -> Value {
    Obj::new()
        .set("degree", c.degree)
        .set("points", Value::Arr(c.points.iter().map(|&p| p3_value(p)).collect()))
        .set("weights", Value::Nums(c.weights.clone()))
        .set("knots", Value::Nums(c.knots.clone()))
        .into()
}
