//! The editor's engineering calculators' pure maths, as geom module 27: op 2701 the simple beam calculator's solveBeam
//! (src/app/simpleBeam.ts, the beam diagrams' supports and the shear, moment and deflected shape integrated over 20,000
//! steps). Each TypeScript step is kept in the same order, with `**` as rodeo_format::js::pow.

use std::f64::consts::PI;

use rodeo_format::js;
use rodeo_format::Value;

use crate::geom::{dist, P};

/// engineeringProperties.ts polygonSection: [area, perimeter, centroid x, centroid y, ix, iy, ixy, reachX, reachY] for the
/// closed polygon `pts` (each corner taken about the first), or None when it has fewer than three corners or no area.
pub fn polygon_section(pts: &[P]) -> Option<[f64; 9]> {
    if pts.len() < 3 {
        return None;
    }
    let o = pts[0];
    let n = pts.len();
    let (mut a2, mut cx, mut cy, mut xx, mut yy, mut xy) = (0.0f64, 0.0f64, 0.0f64, 0.0f64, 0.0f64, 0.0f64);
    for i in 0..n {
        let x0 = pts[i].x - o.x;
        let y0 = pts[i].y - o.y;
        let x1 = pts[(i + 1) % n].x - o.x;
        let y1 = pts[(i + 1) % n].y - o.y;
        let c = x0 * y1 - x1 * y0;
        a2 += c;
        cx += (x0 + x1) * c;
        cy += (y0 + y1) * c;
        yy += (y0 * y0 + y0 * y1 + y1 * y1) * c;
        xx += (x0 * x0 + x0 * x1 + x1 * x1) * c;
        xy += (x0 * y1 + 2.0 * x0 * y0 + 2.0 * x1 * y1 + x1 * y0) * c;
    }
    if a2.abs() < 1e-12 {
        return None;
    }
    // corners clockwise give every sum the other sign
    let s = js::sign(a2);
    let area = a2.abs() / 2.0;
    let gx = cx / (3.0 * a2);
    let gy = cy / (3.0 * a2);
    let (mut min_x, mut max_x) = (f64::INFINITY, f64::NEG_INFINITY);
    let (mut min_y, mut max_y) = (f64::INFINITY, f64::NEG_INFINITY);
    for p in pts {
        min_x = js::min(min_x, p.x - o.x);
        max_x = js::max(max_x, p.x - o.x);
        min_y = js::min(min_y, p.y - o.y);
        max_y = js::max(max_y, p.y - o.y);
    }
    // pathLength(pts, true): the chain through the corners and back to the first
    let mut perimeter = 0.0;
    for i in 1..n {
        perimeter += dist(pts[i - 1], pts[i]);
    }
    perimeter += dist(pts[n - 1], pts[0]);
    Some([
        area,
        perimeter,
        o.x + gx,
        o.y + gy,
        (s * yy) / 12.0 - area * gy * gy,
        (s * xx) / 12.0 - area * gx * gx,
        (s * xy) / 24.0 - area * gx * gy,
        js::max(max_x - gx, gx - min_x),
        js::max(max_y - gy, gy - min_y),
    ])
}

/// ellipseSection: [area, perimeter, centre x, centre y, ix, iy, 0, rx, ry] of an ellipse with semi-axes rx and ry.
pub fn ellipse_section(cx: f64, cy: f64, rx: f64, ry: f64) -> [f64; 9] {
    [
        PI * rx * ry,
        ellipse_perimeter(rx, ry),
        cx,
        cy,
        (PI * rx * js::pow(ry, 3.0)) / 4.0,
        (PI * js::pow(rx, 3.0) * ry) / 4.0,
        0.0,
        rx,
        ry,
    ]
}

/// ellipsePerimeter (dimensionLayout.ts): Ramanujan's approximation, exact for a circle.
fn ellipse_perimeter(a: f64, b: f64) -> f64 {
    if a == b {
        return 2.0 * PI * a;
    }
    PI * (3.0 * (a + b) - ((3.0 * a + b) * (a + 3.0 * b)).sqrt())
}

/// The steps the deflected shape is integrated over (simpleBeam.ts STEPS).
const STEPS: usize = 20000;

/// The beam's cases: the support at each end (pinned, fixed or free) and the kind of load, by the case's key.
#[derive(Clone, Copy, PartialEq)]
enum End {
    Pinned,
    Fixed,
    Free,
}

fn case_ends(key: &str) -> Option<(End, End, &'static str)> {
    use End::*;
    Some(match key {
        "simple-uniform" => (Pinned, Pinned, "uniform"),
        "simple-center" => (Pinned, Pinned, "center"),
        "simple-point" => (Pinned, Pinned, "point"),
        "simple-two" => (Pinned, Pinned, "two"),
        "fixed-uniform" => (Fixed, Fixed, "uniform"),
        "fixed-center" => (Fixed, Fixed, "center"),
        "fixed-point" => (Fixed, Fixed, "point"),
        "propped-uniform" => (Fixed, Pinned, "uniform"),
        "propped-center" => (Fixed, Pinned, "center"),
        "cantilever-uniform" => (Fixed, Free, "uniform"),
        "cantilever-end" => (Fixed, Free, "end"),
        "cantilever-point" => (Fixed, Free, "point"),
        _ => return None,
    })
}

/// A beam and its load in SI units (BeamInput): length l, concentrated load p, its distance a from the left end, the
/// uniform load w, modulus e, moment of inertia i and section modulus s.
pub struct BeamIn {
    pub l: f64,
    pub p: f64,
    pub a: f64,
    pub w: f64,
    pub e: f64,
    pub i: f64,
    pub s: f64,
}

/// loadsOf: the point loads (x from the left, P) and the uniform load w.
fn loads(load: &str, b: &BeamIn) -> (Vec<(f64, f64)>, f64) {
    match load {
        "uniform" => (Vec::new(), b.w),
        "center" => (vec![(b.l / 2.0, b.p)], 0.0),
        "end" => (vec![(b.l, b.p)], 0.0),
        "point" => (vec![(b.a, b.p)], 0.0),
        _ => (vec![(b.a, b.p), (b.l - b.a, b.p)], 0.0),
    }
}

/// supportsOf: the left reaction, and the hogging moments at the left and right ends, by the beam diagrams' formulas.
fn supports(key: &str, load: &str, b: &BeamIn) -> (f64, f64, f64) {
    let (l, p, w) = (b.l, b.p, b.w);
    let a = if load == "center" { l / 2.0 } else { b.a };
    let r = l - a;
    match key {
        "simple-uniform" => ((w * l) / 2.0, 0.0, 0.0),
        "simple-center" | "simple-point" => ((p * r) / l, 0.0, 0.0),
        "simple-two" => (p, 0.0, 0.0),
        "fixed-uniform" => ((w * l) / 2.0, (w * l * l) / 12.0, (w * l * l) / 12.0),
        "fixed-center" | "fixed-point" => (
            (p * r * r * (3.0 * a + r)) / js::pow(l, 3.0),
            (p * a * r * r) / (l * l),
            (p * a * a * r) / (l * l),
        ),
        "propped-uniform" => ((5.0 * w * l) / 8.0, (w * l * l) / 8.0, 0.0),
        "propped-center" => ((11.0 * p) / 16.0, (3.0 * p * l) / 16.0, 0.0),
        "cantilever-uniform" => (w * l, (w * l * l) / 2.0, 0.0),
        // a cantilever's load at its end or a point along it
        _ => (p, p * if load == "end" { l } else { a }, 0.0),
    }
}

/// solveBeam: [rL, rR, mL, mR, vMax, mMax, stress, deflection, at], SI as BeamResult. None for a key that is no case.
pub fn solve_beam(key: &str, b: &BeamIn) -> Option<[f64; 9]> {
    let (left, right, load) = case_ends(key)?;
    let (points, w) = loads(load, b);
    let (rl, ml, mr) = supports(key, load, b);
    let l = b.l;
    let sum_p = points.iter().fold(0.0, |s, p| s + p.1);
    let total = w * l + sum_p;
    let rr = if right == End::Free { 0.0 } else { total - rl };
    // bending moment (sagging positive) and shear along the beam
    let moment = |x: f64| -> f64 {
        let pts = points.iter().fold(0.0, |s, p| s + if x > p.0 { p.1 * (x - p.0) } else { 0.0 });
        -ml + rl * x - (w * x * x) / 2.0 - pts
    };
    let shear = |x: f64| -> f64 {
        let pts = points.iter().fold(0.0, |s, p| s + if x > p.0 { p.1 } else { 0.0 });
        rl - w * x - pts
    };
    let mut m_max = js::max(moment(0.0).abs(), moment(l).abs());
    for p in &points {
        m_max = js::max(m_max, moment(p.0).abs());
    }
    let mut v_max = js::max(js::max(shear(0.0).abs(), shear(l).abs()), rr.abs());
    // the slope and deflection, the moment over EI integrated twice (trapezoids); a pinned left end turns
    let h = l / STEPS as f64;
    let mut slope = vec![0.0f64; STEPS + 1];
    let mut y = vec![0.0f64; STEPS + 1];
    let mut prev = moment(0.0);
    for i in 1..=STEPS {
        let x = i as f64 * h;
        let m = moment(x);
        m_max = js::max(m_max, m.abs());
        v_max = js::max(v_max, shear(x).abs());
        slope[i] = slope[i - 1] + ((prev + m) / 2.0) * h;
        y[i] = y[i - 1] + ((slope[i - 1] + slope[i]) / 2.0) * h;
        prev = m;
    }
    // a pinned left end: the turn there that brings the right end back onto its support
    let turn = if left == End::Pinned { -y[STEPS] / l } else { 0.0 };
    let mut deflection = 0.0;
    let mut at = 0.0;
    for i in 0..=STEPS {
        let d = -(y[i] + turn * i as f64 * h) / (b.e * b.i);
        if d > deflection {
            deflection = d;
            at = i as f64 * h;
        }
    }
    Some([rl, rr, ml, mr, v_max, m_max, m_max / b.s, deflection, at])
}

/// The fast lane (lib.rs `fast`, 2026-12-21): polygonSection (op 2702) on the flat x, y pairs, its nine numbers. A polygon
/// with no area, or fewer than three corners, is left to the TypeScript body, which answers the same null.
pub fn fast(own: u32, input: &[f64], out: &mut Vec<f64>) -> bool {
    match own {
        2 if input.len() % 2 == 0 => {
            let pts: Vec<P> = input.chunks_exact(2).map(|c| P { x: c[0], y: c[1] }).collect();
            match polygon_section(&pts) {
                Some(r) => {
                    out.extend_from_slice(&r);
                    true
                }
                None => false,
            }
        }
        _ => false,
    }
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // solveBeam(key, [L, P, a, w, E, I, S])
        1 => {
            let key = input.at(0).as_str().unwrap_or("");
            let v = input.at(1).nums().unwrap_or_default();
            if v.len() < 7 {
                return Err("solveBeam needs seven values".to_string());
            }
            let b = BeamIn { l: v[0], p: v[1], a: v[2], w: v[3], e: v[4], i: v[5], s: v[6] };
            match solve_beam(key, &b) {
                Some(out) => Ok(Value::Nums(out.to_vec())),
                None => Err(format!("no beam case {key}")),
            }
        }
        // polygonSection(corners, flat x y pairs): null when there is none
        2 => {
            let v = input.nums().unwrap_or_default();
            let pts: Vec<P> = v.chunks_exact(2).map(|c| P { x: c[0], y: c[1] }).collect();
            Ok(match polygon_section(&pts) {
                Some(r) => Value::Nums(r.to_vec()),
                None => Value::Null,
            })
        }
        // ellipseSection(cx, cy, rx, ry)
        3 => {
            let v = input.nums().unwrap_or_default();
            let g = |i: usize| v.get(i).copied().unwrap_or(f64::NAN);
            Ok(Value::Nums(ellipse_section(g(0), g(1), g(2), g(3)).to_vec()))
        }
        _ => Err(format!("no operation {own} in engineering maths")),
    }
}
