//! plan.ts's helpers, step for step (the same float operations in the same order, the same comparisons): the intervals
//! along a line (union, intersect, subtract, measure, covers) and the segment and polygon maths (crossAt, crosses,
//! nearestOn, signedArea, inside). Operations 1 to 10, by the module's own numbers.
//!
//! Spans are [a, b] pairs and points are {x, y}. Any number that is not finite is handed back to the TypeScript
//! (to_typescript), since the TypeScript's sort and comparisons on such numbers are not worth matching here.

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};
use std::cmp::Ordering;

type Span = [f64; 2];
type Pt = (f64, f64);

/// A span: a pair of finite numbers.
fn span(v: &Value) -> Result<Span, String> {
    let n = v.nums().filter(|n| n.len() == 2).ok_or("a span is a pair of numbers")?;
    if !n.iter().all(|x| x.is_finite()) {
        return Err(to_typescript("a span is not finite"));
    }
    Ok([n[0], n[1]])
}

/// A list of spans (an empty list may come as no items at all).
fn spans(v: &Value) -> Result<Vec<Span>, String> {
    match v {
        Value::Arr(items) => items.iter().map(span).collect(),
        other => match other.nums() {
            Some(n) if n.is_empty() => Ok(Vec::new()),
            _ => Err("a list of spans is expected".to_string()),
        },
    }
}

/// A point {x, y}, finite.
fn pt(v: &Value) -> Result<Pt, String> {
    let x = v.get("x").as_f64().ok_or_else(|| to_typescript("a point has no x"))?;
    let y = v.get("y").as_f64().ok_or_else(|| to_typescript("a point has no y"))?;
    if !(x.is_finite() && y.is_finite()) {
        return Err(to_typescript("a point is not finite"));
    }
    Ok((x, y))
}

fn points(v: &Value) -> Result<Vec<Pt>, String> {
    let items = v.as_arr().ok_or("a point list is expected")?;
    items.iter().map(pt).collect()
}

fn num(v: &Value) -> Result<f64, String> {
    let x = v.as_f64().ok_or("a number is expected")?;
    if !x.is_finite() {
        return Err(to_typescript("a number is not finite"));
    }
    Ok(x)
}

fn spans_value(list: &[Span]) -> Value {
    Value::Arr(list.iter().map(|s| Value::Nums(s.to_vec())).collect())
}

fn pt_value(p: Pt) -> Value {
    Obj::new().set("x", p.0).set("y", p.1).into()
}

// ---- intervals along a line ----

/// union(spans): the spans that are not empty, sorted by start, the touching ones joined.
pub fn union(list: &[Span]) -> Vec<Span> {
    let mut s: Vec<Span> = list.iter().copied().filter(|p| p[1] > p[0]).collect();
    s.sort_by(|p, q| p[0].partial_cmp(&q[0]).unwrap_or(Ordering::Equal));
    let mut out: Vec<Span> = Vec::new();
    for [a, b] in s {
        match out.last_mut() {
            Some(last) if a <= last[1] => last[1] = js::max(last[1], b),
            _ => out.push([a, b]),
        }
    }
    out
}

/// intersect(p, q): the parts both lists cover.
pub fn intersect(p: &[Span], q: &[Span]) -> Vec<Span> {
    let mut out = Vec::new();
    let (mut i, mut j) = (0, 0);
    while i < p.len() && j < q.len() {
        let a = js::max(p[i][0], q[j][0]);
        let b = js::min(p[i][1], q[j][1]);
        if b > a {
            out.push([a, b]);
        }
        if p[i][1] < q[j][1] {
            i += 1;
        } else {
            j += 1;
        }
    }
    out
}

/// subtract(p, q): p without q.
pub fn subtract(p: &[Span], q: &[Span]) -> Vec<Span> {
    let mut out: Vec<Span> = p.to_vec();
    for &[c, d] in q {
        let mut next = Vec::new();
        for [a, b] in out {
            if d <= a || c >= b {
                next.push([a, b]);
            } else {
                if c > a {
                    next.push([a, c]);
                }
                if d < b {
                    next.push([d, b]);
                }
            }
        }
        out = next;
    }
    out
}

/// measure(s): the total length of the spans, summed in order.
pub fn measure(s: &[Span]) -> f64 {
    let mut n = 0.0;
    for &[a, b] in s {
        n = n + b - a;
    }
    n
}

/// covers(s, x): whether some span holds x, ends included.
pub fn covers(s: &[Span], x: f64) -> bool {
    s.iter().any(|&[a, b]| a <= x && x <= b)
}

// ---- segments and polygons ----

fn dot(a: Pt, b: Pt) -> f64 {
    a.0 * b.0 + a.1 * b.1
}

fn cross(a: Pt, b: Pt) -> f64 {
    a.0 * b.1 - a.1 * b.0
}

fn sub(a: Pt, b: Pt) -> Pt {
    (a.0 - b.0, a.1 - b.1)
}

/// crossAt(p, r, q, w): [s, t] where p + s·r and q + t·w cross, or None when they are parallel.
pub fn cross_at(p: Pt, r: Pt, q: Pt, w: Pt) -> Option<[f64; 2]> {
    let d = cross(r, w);
    let mut scale = js::hypot2(r.0, r.1) * js::hypot2(w.0, w.1);
    if scale.is_nan() || scale == 0.0 {
        scale = 1.0;
    }
    if d.abs() < 1e-12 * scale {
        return None;
    }
    let qp = sub(q, p);
    Some([cross(qp, w) / d, cross(qp, r) / d])
}

/// crosses(a, b, c, d): whether ab and cd cross, each strictly inside the other.
pub fn crosses(a: Pt, b: Pt, c: Pt, d: Pt) -> bool {
    match cross_at(a, sub(b, a), c, sub(d, c)) {
        Some([s, t]) => s > 0.0 && s < 1.0 && t > 0.0 && t < 1.0,
        None => false,
    }
}

/// nearestOn(p, a, b): the nearest point to p on segment ab.
pub fn nearest_on(p: Pt, a: Pt, b: Pt) -> Pt {
    let d = sub(b, a);
    let l2 = dot(d, d);
    let t = if l2 > 0.0 { js::max(0.0, js::min(1.0, dot(sub(p, a), d) / l2)) } else { 0.0 };
    (a.0 + (b.0 - a.0) * t, a.1 + (b.1 - a.1) * t)
}

/// signedArea(pts): half the shoelace sum.
pub fn signed_area(pts: &[Pt]) -> f64 {
    let mut s = 0.0;
    for i in 0..pts.len() {
        s += cross(pts[i], pts[(i + 1) % pts.len()]);
    }
    s / 2.0
}

/// inside(p, poly): the even-odd rule.
pub fn inside(p: Pt, poly: &[Pt]) -> bool {
    let mut hit = false;
    let mut j = poly.len().wrapping_sub(1);
    for i in 0..poly.len() {
        let (a, b) = (poly[i], poly[j]);
        if (a.1 > p.1) != (b.1 > p.1) && p.0 < ((b.0 - a.0) * (p.1 - a.1)) / (b.1 - a.1) + a.0 {
            hit = !hit;
        }
        j = i;
    }
    hit
}

/// plan.ts's helpers by operation (the module's own numbers, 1 to 10).
pub fn call(op: u32, input: &Value) -> Result<Value, String> {
    let arg = |i: usize| input.at(i);
    match op {
        1 => Ok(spans_value(&union(&spans(arg(0))?))),
        2 => Ok(spans_value(&intersect(&spans(arg(0))?, &spans(arg(1))?))),
        3 => Ok(spans_value(&subtract(&spans(arg(0))?, &spans(arg(1))?))),
        4 => Ok(Value::Num(measure(&spans(arg(0))?))),
        5 => Ok(Value::Bool(covers(&spans(arg(0))?, num(arg(1))?))),
        6 => Ok(match cross_at(pt(arg(0))?, pt(arg(1))?, pt(arg(2))?, pt(arg(3))?) {
            Some(st) => Value::Nums(st.to_vec()),
            None => Value::Null,
        }),
        7 => Ok(Value::Bool(crosses(pt(arg(0))?, pt(arg(1))?, pt(arg(2))?, pt(arg(3))?))),
        8 => Ok(pt_value(nearest_on(pt(arg(0))?, pt(arg(1))?, pt(arg(2))?))),
        9 => Ok(Value::Num(signed_area(&points(arg(0))?))),
        10 => Ok(Value::Bool(inside(pt(arg(0))?, &points(arg(1))?))),
        _ => Err(format!("no operation {op}")),
    }
}
