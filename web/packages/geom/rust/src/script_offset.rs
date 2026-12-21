//! The Python script's 2D offset of a path (module 46), ported step for step from ../src/scriptOffset.ts, which keeps the
//! TypeScript bodies (offsetPathTs, areaTs). The editor's miscSteps.ts offsets a path and reads its area with these.
//!
//! 4601 offset: input [closed (1 or 0), d, smooth (1 or 0), then the path's points as x, y pairs]. Output: [status, then
//! the offset's points as x, y pairs]. Status 0 is an offset; status 1 is the path the offset refuses (fewer than two
//! distinct points, or fewer than three for a closed shape), which the caller throws for.
//! 4602 area: the signed area of the points (x, y pairs, the shoelace over two, positive counter-clockwise), no
//! dedupe. Output: one number.

use rodeo_format::js;
use rodeo_format::Value;

#[derive(Clone, Copy, Debug)]
struct P {
    x: f64,
    y: f64,
}

fn n(v: &[f64], i: usize) -> f64 {
    v.get(i).copied().unwrap_or(f64::NAN)
}

pub fn call(own: u32, input: Value) -> Result<Value, String> {
    let v = input.nums().ok_or("the offset's numbers")?;
    match own {
        1 => Ok(Value::F64s(offset_call(&v))),
        2 => Ok(Value::Num(area(&points(&v, 0)))),
        _ => Err(format!("no operation {}", 4600 + own)),
    }
}

/// The points from the number at `start`, as x, y pairs (a trailing odd number is left out).
fn points(v: &[f64], start: usize) -> Vec<P> {
    let mut out = Vec::with_capacity(v.len().saturating_sub(start) / 2);
    let mut i = start;
    while i + 1 < v.len() {
        out.push(P { x: v[i], y: v[i + 1] });
        i += 2;
    }
    out
}

fn offset_call(v: &[f64]) -> Vec<f64> {
    let closed = n(v, 0) == 1.0;
    let d = n(v, 1);
    let smooth = n(v, 2) == 1.0;
    let pts = points(v, 3);
    match offset_path(&pts, closed, d, smooth) {
        None => vec![1.0],
        Some(out) => {
            let mut res = Vec::with_capacity(1 + 2 * out.len());
            res.push(0.0);
            for p in out {
                res.push(p.x);
                res.push(p.y);
            }
            res
        }
    }
}

/// area (scriptOffset.ts): half the shoelace sum, the points taken as a ring.
fn area(pts: &[P]) -> f64 {
    let mut s = 0.0;
    for i in 0..pts.len() {
        let a = pts[i];
        let b = pts[(i + 1) % pts.len()];
        s += a.x * b.y - b.x * a.y;
    }
    s / 2.0
}

fn dist(a: P, b: P) -> f64 {
    js::hypot(&[a.x - b.x, a.y - b.y])
}

/// dedupe: the points without repeats in a row, and for a closed path without a last point that repeats the first.
fn dedupe(pts: &[P], closed: bool) -> Vec<P> {
    let mut out: Vec<P> = Vec::with_capacity(pts.len());
    for &p in pts {
        let keep = match out.last() {
            None => true,
            Some(&last) => dist(last, p) > 1e-9,
        };
        if keep {
            out.push(p);
        }
    }
    if closed {
        while out.len() > 1 && dist(out[0], out[out.len() - 1]) <= 1e-9 {
            out.pop();
        }
    }
    out
}

/// offsetPath: the path offset by d (positive outward for a closed one, to its left for an open one), with the joins of
/// its corners mitred (cut back to two points when far past the corner) or, with smooth, arcs. None when the path is too
/// short to offset.
fn offset_path(input: &[P], closed: bool, d: f64, smooth: bool) -> Option<Vec<P>> {
    let pts = dedupe(input, closed);
    let len = pts.len();
    if len < 2 || (closed && len < 3) {
        return None;
    }
    let side = if closed {
        if area(&pts) > 0.0 {
            -1.0
        } else {
            1.0
        }
    } else {
        1.0
    };
    let segs = if closed { len } else { len - 1 };
    // the unit direction of each segment
    let u: Vec<P> = (0..segs)
        .map(|i| {
            let p = pts[i];
            let q = pts[(i + 1) % len];
            let l = js::hypot(&[q.x - p.x, q.y - p.y]);
            P { x: (q.x - p.x) / l, y: (q.y - p.y) / l }
        })
        .collect();
    // the offset vector of segment k: its left normal, turned to the offset's side, d long
    let off = |k: usize| P { x: -u[k].y * side * d, y: u[k].x * side * d };
    let at = |p: P, v: P| P { x: p.x + v.x, y: p.y + v.y };
    let mut out: Vec<P> = Vec::with_capacity(len + 8);
    for j in 0..len {
        let p = pts[j];
        if !closed && j == 0 {
            out.push(at(p, off(0)));
            continue;
        }
        if !closed && j == len - 1 {
            out.push(at(p, off(segs - 1)));
            continue;
        }
        let prev = if closed { (j + segs - 1) % segs } else { j - 1 };
        let next = if closed { j % segs } else { j };
        let a = at(p, off(prev));
        let b = at(p, off(next));
        let up = u[prev];
        let un = u[next];
        let cross = up.x * un.y - up.y * un.x;
        if (cross.abs()) < 1e-12 {
            out.push(a);
            continue;
        }
        // an outer corner is the offset's side turning away: smooth joins it with an arc, else a mitre
        if cross * side < 0.0 && smooth {
            let r = d.abs();
            let a0 = js::atan2(a.y - p.y, a.x - p.x);
            let mut sweep = js::atan2(b.y - p.y, b.x - p.x) - a0;
            while sweep > std::f64::consts::PI {
                sweep -= 2.0 * std::f64::consts::PI;
            }
            while sweep <= -std::f64::consts::PI {
                sweep += 2.0 * std::f64::consts::PI;
            }
            let steps = 8.0;
            for k in 0..=8 {
                let ang = a0 + (sweep * k as f64) / steps;
                out.push(P { x: p.x + r * js::cos(ang), y: p.y + r * js::sin(ang) });
            }
            continue;
        }
        let t = ((b.x - a.x) * un.y - (b.y - a.y) * un.x) / cross;
        let m = P { x: a.x + t * up.x, y: a.y + t * up.y };
        if dist(m, p) <= 4.0 * d.abs() {
            out.push(m);
        } else {
            out.push(a);
            out.push(b);
        }
    }
    Some(out)
}
