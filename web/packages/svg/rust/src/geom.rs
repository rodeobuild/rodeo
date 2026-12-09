//! The matrices, points and transform lists of read.ts (mul, applyM, linScale, boxOf, keepsCircles, translate,
//! parseTransform, viewBoxMatrix), step for step.

use rodeo_format::js;

/// A point (the TypeScript's Pt).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct P {
    pub x: f64,
    pub y: f64,
}

/// A 2D affine matrix [a, b, c, d, e, f]: x' = a x + c y + e, y' = b x + d y + f.
pub type M = [f64; 6];

pub const ID: M = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0];
pub const DEG: f64 = std::f64::consts::PI / 180.0;

/// An axis-aligned box in its space: left, bottom, right, top.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Bx {
    pub x0: f64,
    pub y0: f64,
    pub x1: f64,
    pub y1: f64,
}

/// A viewBox: its origin and size in user units.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ViewBox {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

/// a · b: b is applied first, then a.
pub fn mul(a: M, b: M) -> M {
    [
        a[0] * b[0] + a[2] * b[1],
        a[1] * b[0] + a[3] * b[1],
        a[0] * b[2] + a[2] * b[3],
        a[1] * b[2] + a[3] * b[3],
        a[0] * b[4] + a[2] * b[5] + a[4],
        a[1] * b[4] + a[3] * b[5] + a[5],
    ]
}

pub fn apply_m(m: M, x: f64, y: f64) -> P {
    P {
        x: m[0] * x + m[2] * y + m[4],
        y: m[1] * x + m[3] * y + m[5],
    }
}

/// The factor the matrix scales lengths by: sqrt of |det|.
pub fn lin_scale(m: M) -> f64 {
    (m[0] * m[3] - m[1] * m[2]).abs().sqrt()
}

/// The box round some rings' points, in their own space; None when there are no points.
pub fn box_of(rings: &[&[P]]) -> Option<Bx> {
    let mut x0 = f64::INFINITY;
    let mut y0 = f64::INFINITY;
    let mut x1 = f64::NEG_INFINITY;
    let mut y1 = f64::NEG_INFINITY;
    for r in rings {
        for p in r.iter() {
            if p.x < x0 {
                x0 = p.x;
            }
            if p.x > x1 {
                x1 = p.x;
            }
            if p.y < y0 {
                y0 = p.y;
            }
            if p.y > y1 {
                y1 = p.y;
            }
        }
    }
    if x0 <= x1 && y0 <= y1 {
        Some(Bx { x0, y0, x1, y1 })
    } else {
        None
    }
}

/// Whether the matrix keeps a circle a circle (equal, perpendicular axes).
pub fn keeps_circles(m: M) -> bool {
    let n1 = m[0] * m[0] + m[1] * m[1];
    let n2 = m[2] * m[2] + m[3] * m[3];
    let dot = m[0] * m[2] + m[1] * m[3];
    let tol = 1e-9 * (n1 + n2 + 1e-300);
    (n1 - n2).abs() <= tol && dot.abs() <= tol
}

pub fn translate(x: f64, y: f64) -> M {
    [1.0, 0.0, 0.0, 1.0, x, y]
}

/// The calls of a transform list, as (name, arguments text) pairs, in the order `raw.matchAll(/([a-zA-Z]+)\s*\(([^)]*)\)/g)`
/// gives them: a run of ASCII letters, optional whitespace, then the text up to the first `)`. A run that is not
/// followed by `(` is passed over whole, since no later start inside it can match either.
fn transform_calls(s: &str) -> Vec<(&str, &str)> {
    let b = s.as_bytes();
    let mut out = Vec::new();
    let mut i = 0;
    while i < b.len() {
        if !b[i].is_ascii_alphabetic() {
            i += 1;
            continue;
        }
        let start = i;
        let mut j = i;
        while j < b.len() && b[j].is_ascii_alphabetic() {
            j += 1;
        }
        let mut k = j;
        while k < b.len() {
            let n = js::space_at(b, k);
            if n == 0 {
                break;
            }
            k += n;
        }
        if k < b.len() && b[k] == b'(' {
            match b[k + 1..].iter().position(|&c| c == b')') {
                Some(rel) => {
                    let close = k + 1 + rel;
                    out.push((&s[start..j], &s[k + 1..close]));
                    i = close + 1;
                }
                // no `)` after this point: no later call can match either
                None => break,
            }
        } else {
            i = j;
        }
    }
    out
}

/// s.split(/[\s,]+/).filter(Boolean): the non-empty pieces between runs of whitespace and commas.
fn split_list(s: &str) -> Vec<&str> {
    let b = s.as_bytes();
    let mut out = Vec::new();
    let mut start = 0;
    let mut i = 0;
    while i < b.len() {
        let n = js::space_at(b, i);
        if n > 0 || b[i] == b',' {
            if i > start {
                out.push(&s[start..i]);
            }
            i += n.max(1);
            start = i;
        } else {
            i += 1;
        }
    }
    if start < b.len() {
        out.push(&s[start..]);
    }
    out
}

/// The matrix of an SVG transform list ("translate(10) rotate(45 5 5)"); a malformed list is read as far as it goes.
pub fn parse_transform(raw: Option<&str>) -> M {
    let mut m = ID;
    let Some(raw) = raw.filter(|r| !r.is_empty()) else {
        return m;
    };
    for (name, args) in transform_calls(raw) {
        let a: Vec<f64> = split_list(args).into_iter().map(js::to_number).collect();
        if a.iter().any(|v| !v.is_finite()) {
            continue;
        }
        let at = |i: usize| a[i];
        let t: Option<M> = match name {
            "matrix" if a.len() == 6 => Some([a[0], a[1], a[2], a[3], a[4], a[5]]),
            "translate" if a.len() >= 1 => Some(translate(a[0], if a.len() > 1 { at(1) } else { 0.0 })),
            "scale" if a.len() >= 1 => Some([a[0], 0.0, 0.0, if a.len() > 1 { at(1) } else { a[0] }, 0.0, 0.0]),
            "rotate" if a.len() >= 1 => {
                let r = a[0] * DEG;
                let rot: M = [js::cos(r), js::sin(r), -js::sin(r), js::cos(r), 0.0, 0.0];
                Some(if a.len() >= 3 {
                    mul(translate(a[1], a[2]), mul(rot, translate(-a[1], -a[2])))
                } else {
                    rot
                })
            }
            "skewX" if a.len() >= 1 => Some([1.0, 0.0, js::tan(a[0] * DEG), 1.0, 0.0, 0.0]),
            "skewY" if a.len() >= 1 => Some([1.0, js::tan(a[0] * DEG), 0.0, 1.0, 0.0, 0.0]),
            _ => None,
        };
        if let Some(t) = t {
            m = mul(m, t);
        }
    }
    m
}

/// A viewBox's matrix into a viewport of w by h: `none` stretches, otherwise a uniform fit with the alignment.
pub fn view_box_matrix(vb: ViewBox, w: f64, h: f64, par: &str) -> M {
    let parts = js::split_ws(js::trim(par));
    let sx = w / vb.w;
    let sy = h / vb.h;
    if parts[0] == "none" {
        return [sx, 0.0, 0.0, sy, (-vb.x) * sx, (-vb.y) * sy];
    }
    let s = if parts.contains(&"slice") { js::max(sx, sy) } else { js::min(sx, sy) };
    let align = if parts[0] == "defer" {
        parts.get(1).copied().unwrap_or("xMidYMid")
    } else {
        parts[0]
    };
    let ax = if align.contains("xMin") {
        0.0
    } else if align.contains("xMax") {
        1.0
    } else {
        0.5
    };
    let ay = if align.contains("YMin") {
        0.0
    } else if align.contains("YMax") {
        1.0
    } else {
        0.5
    };
    [s, 0.0, 0.0, s, (w - vb.w * s) * ax - vb.x * s, (h - vb.h * s) * ay - vb.y * s]
}
