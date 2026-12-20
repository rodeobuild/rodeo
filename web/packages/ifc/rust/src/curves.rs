//! ifcCurves.ts's pure parts in Rust: refId, numberOf, applyFrame, composeFrames, parseIndexedSegments and arcThrough
//! (curveReader reads web-ifc's classes and stays TypeScript).

use crate::arcarea::p3;
use crate::nums;
use rodeo_format::js;
use rodeo_format::Value;
use std::f64::consts::PI;

/// A rigid frame: a 3×3 rotation, row by row, and a translation.
#[derive(Clone, Debug)]
pub struct Frame {
    pub r: Vec<f64>,
    pub t: Vec<f64>,
}

/// Coordinate i of a number list, NaN where it has none.
fn at(v: &[f64], i: usize) -> f64 {
    v.get(i).copied().unwrap_or(f64::NAN)
}

/// A STEP reference's line id, or None: web-ifc gives a reference as { value: id, type: 5 }; the type code decides.
pub fn ref_id(v: &Value) -> Option<f64> {
    match v {
        Value::Obj(_) => {
            if !matches!(v.get("type"), Value::Num(t) if *t == 5.0) {
                return None;
            }
            match v.get("value") {
                Value::Num(x) => Some(*x),
                _ => None,
            }
        }
        _ => None,
    }
}

/// A number an attribute holds: a plain finite number, or a typed value's `value` (else `_representationValue`).
pub fn number_of(v: &Value) -> Option<f64> {
    match v {
        Value::Num(x) => {
            if x.is_finite() {
                Some(*x)
            } else {
                None
            }
        }
        Value::Obj(_) => {
            let value = v.get("value");
            // `t.value !== undefined && typeof t.value !== "object"`: null and objects take the representation value
            let x = match value {
                Value::Undefined | Value::Null | Value::Arr(_) | Value::Obj(_) | Value::Map(_) => v.get("_representationValue"),
                _ => value,
            };
            match x {
                Value::Num(n) if n.is_finite() => Some(*n),
                _ => None,
            }
        }
        _ => None,
    }
}

/// A point taken through a frame: its rotation, then its translation.
pub fn apply_frame(f: &Frame, p: &[f64]) -> Vec<f64> {
    (0..3)
        .map(|i| at(&f.r, 3 * i) * at(p, 0) + at(&f.r, 3 * i + 1) * at(p, 1) + at(&f.r, 3 * i + 2) * at(p, 2) + at(&f.t, i))
        .collect()
}

/// a after b: applying the result is applying b, then a.
pub fn compose_frames(a: &Frame, b: &Frame) -> Frame {
    let mut r = vec![0.0; 9];
    for i in 0..3 {
        for j in 0..3 {
            for k in 0..3 {
                r[3 * i + j] += at(&a.r, 3 * i + k) * at(&b.r, 3 * k + j);
            }
        }
    }
    Frame { r, t: apply_frame(a, &b.t) }
}

/// One IfcIndexedPolyCurve segment: a line or an arc (`arc`), through its 1-based point indices.
#[derive(Clone, Debug)]
pub struct IndexedSegment {
    pub arc: bool,
    pub index: Vec<f64>,
}

/// The segments of an IfcIndexedPolyCurve's STEP text: each `IFCLINEINDEX((…))` or `IFCARCINDEX((…))`, found as the
/// regex /IFC(LINE|ARC)INDEX\s*\(\s*\(([^()]*)\)\s*\)/gi finds them. None when one is not valid.
pub fn parse_indexed_segments(text: &str) -> Option<Vec<IndexedSegment>> {
    let chars: Vec<char> = text.chars().collect();
    let mut out: Vec<IndexedSegment> = Vec::new();
    let mut i = 0;
    while i < chars.len() {
        match match_segment(&chars, i) {
            Some((end, arc, content)) => {
                let index: Vec<f64> = content.split(',').map(|v| js::to_number(js::trim(v))).collect();
                if index.iter().any(|v| !(v.is_finite() && v.fract() == 0.0) || *v < 1.0) {
                    return None;
                }
                if (arc && index.len() != 3) || (!arc && index.len() < 2) {
                    return None;
                }
                out.push(IndexedSegment { arc, index });
                i = end;
            }
            None => i += 1,
        }
    }
    if out.is_empty() {
        None
    } else {
        Some(out)
    }
}

/// The regex's match at `i`: its end, whether it is an ARC, and the text between the inner parentheses.
fn match_segment(c: &[char], i: usize) -> Option<(usize, bool, String)> {
    let word = |at: usize, w: &str| -> Option<usize> {
        let mut k = at;
        for ch in w.chars() {
            if k >= c.len() || !c[k].eq_ignore_ascii_case(&ch) {
                return None;
            }
            k += 1;
        }
        Some(k)
    };
    let skip_space = |mut k: usize| -> usize {
        while k < c.len() && js::is_space(c[k]) {
            k += 1;
        }
        k
    };
    let mut k = word(i, "IFC")?;
    let (after, arc) = if let Some(e) = word(k, "LINE") {
        (e, false)
    } else {
        (word(k, "ARC")?, true)
    };
    k = word(after, "INDEX")?;
    k = skip_space(k);
    if k >= c.len() || c[k] != '(' {
        return None;
    }
    k = skip_space(k + 1);
    if k >= c.len() || c[k] != '(' {
        return None;
    }
    k += 1;
    let start = k;
    while k < c.len() && c[k] != '(' && c[k] != ')' {
        k += 1;
    }
    if k >= c.len() || c[k] != ')' {
        return None;
    }
    let content: String = c[start..k].iter().collect();
    k = skip_space(k + 1);
    if k >= c.len() || c[k] != ')' {
        return None;
    }
    Some((k + 1, arc, content))
}

fn cross(a: &[f64; 3], b: &[f64; 3]) -> [f64; 3] {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

fn len3(p: &[f64; 3]) -> f64 {
    js::hypot3(p[0], p[1], p[2])
}

/// The points of the circular arc from `a` through `b` to `c` (in their plane), from `a` to `c`; three points in a line
/// give the straight run from `a` to `c`. Empty when the points are not numbers (the TypeScript's loop runs no steps).
pub fn arc_through(a: &[f64], b: &[f64], c: &[f64]) -> Vec<Vec<f64>> {
    let (pa, pb, pc) = (p3(a), p3(b), p3(c));
    let sub = |p: &[f64; 3], q: &[f64; 3]| -> [f64; 3] { [p[0] - q[0], p[1] - q[1], p[2] - q[2]] };
    let u = sub(&pb, &pa);
    let v = sub(&pc, &pa);
    let w = cross(&u, &v);
    let lu = len3(&u);
    if lu < 1e-9 || len3(&w) < 1e-9 * lu * js::max(len3(&v), 1e-9) {
        return vec![a.to_vec(), c.to_vec()];
    }
    // the plane's axes: e1 along a to b, e2 square to it in the plane, towards c
    let e1 = [u[0] / lu, u[1] / lu, u[2] / lu];
    let n = cross(&w, &u);
    let ln = len3(&n);
    let e2 = [n[0] / ln, n[1] / ln, n[2] / ln];
    let dot = |p: &[f64; 3], q: &[f64; 3]| p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
    let cx = dot(&v, &e1);
    let cy = dot(&v, &e2);
    // the centre in the plane's coordinates (a at the origin, b at (lu, 0), c at (cx, cy))
    let ox = lu / 2.0;
    let oy = (cx * cx + cy * cy - cx * lu) / (2.0 * cy);
    let r = js::hypot2(ox, oy);
    let angle = |x: f64, y: f64| js::atan2(y - oy, x - ox);
    let ta = angle(0.0, 0.0);
    let tb = angle(lu, 0.0);
    let tc = angle(cx, cy);
    let turn = |t: f64| js::rem(js::rem(t, 2.0 * PI) + 2.0 * PI, 2.0 * PI);
    // anticlockwise from a to c when b lies on that way round, else clockwise
    let ccw = turn(tc - ta);
    let sweep = if turn(tb - ta) <= ccw { ccw } else { ccw - 2.0 * PI };
    let steps = js::max(4.0, ((sweep.abs() / (2.0 * PI)) * 96.0).ceil());
    let mut out: Vec<Vec<f64>> = Vec::new();
    if steps.is_nan() {
        // `k <= NaN` is false: no points, and the last one is set on no element
        return out;
    }
    let mut k = 0.0;
    while k <= steps {
        let t = ta + (sweep * k) / steps;
        let x = ox + r * js::cos(t);
        let y = oy + r * js::sin(t);
        out.push(vec![pa[0] + x * e1[0] + y * e2[0], pa[1] + x * e1[1] + y * e2[1], pa[2] + x * e1[2] + y * e2[2]]);
        k += 1.0;
    }
    let last = out.len() - 1;
    out[last] = c.to_vec();
    out
}

/// The frame of a Value object `{r, t}`.
pub fn frame_of(v: &Value) -> Frame {
    Frame { r: nums(v.get("r")), t: nums(v.get("t")) }
}
