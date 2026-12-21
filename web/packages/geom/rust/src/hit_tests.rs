//! The editor's pointer hit tests that run per object or per selection drag (module 43, ops 4301 to 4303), ported step for
//! step from ../src/hitTests.ts, which keeps the TypeScript bodies (planLinesHitTs, boxesInPolygonTs) and the editor's
//! hittest.ts runs them.
//!
//! 4301 planLinesHit: one object's Top/Plan lines hit by a click. Input, one flat list: [px, py, tol, hasM, ma, mb, mc,
//! md, me, mf, then the line's points as pairs of four: x0, y0, x1, y1 …]. hasM is 1 when the symbol's placing matrix is
//! given (its six numbers follow), 0 otherwise. Answers Bool.
//! 4302 boxesInPolygon (window) and 4303 boxesTouchPolygon (crossing): the bounds boxes against a closed polygon. Input:
//! [n, the polygon's n x, y pairs (2n numbers), then the boxes as x0, y0, x1, y1 (4 numbers each)]. Answers F64s, one 1 or
//! 0 per box, in order: bboxInPolygon (all of the box inside, no edge cuts in) or bboxTouchesPolygon (an edge touches the
//! box, or the polygon holds its first corner).

use crate::geom::{point_in_polygon, segment_touches_bbox, P};
use rodeo_format::js;
use rodeo_format::Value;

/// The number at `i`, or NaN past the end (an undefined read as a number).
fn n(v: &[f64], i: usize) -> f64 {
    v.get(i).copied().unwrap_or(f64::NAN)
}

pub fn call(own: u32, input: Value) -> Result<Value, String> {
    let v = input.nums().ok_or("the hit test's numbers")?;
    match own {
        1 => Ok(Value::Bool(plan_lines_hit(&v))),
        2 => Ok(Value::F64s(boxes_in_polygon(&v, false))),
        3 => Ok(Value::F64s(boxes_in_polygon(&v, true))),
        _ => Err(format!("no operation {}", 4300 + own)),
    }
}

/// hittest's onPlanLines: whether (px, py) is within tol of any of the line pieces (the pairs of points), under the
/// placing matrix m when one is given. A piece's point is (L[k], L[k + 1]) mapped by m, as the TypeScript's x and y read it.
fn plan_lines_hit(v: &[f64]) -> bool {
    let (px, py, tol) = (n(v, 0), n(v, 1), n(v, 2));
    let placed = n(v, 3) == 1.0;
    let m = [n(v, 4), n(v, 5), n(v, 6), n(v, 7), n(v, 8), n(v, 9)];
    let lines = &v[10.min(v.len())..];
    // the point whose x and y are the pair at k, as the TypeScript's x(k) and y(k + 1) give it
    let at = |k: usize| -> (f64, f64) {
        let (lx, ly) = (lines[k], lines[k + 1]);
        if placed {
            (m[0] * lx + m[2] * ly + m[4], m[1] * lx + m[3] * ly + m[5])
        } else {
            (lx, ly)
        }
    };
    let mut i = 0;
    while i + 3 < lines.len() {
        let a = at(i);
        let b = at(i + 2);
        let (dx, dy) = (b.0 - a.0, b.1 - a.1);
        let den = dx * dx + dy * dy;
        let den = if den == 0.0 || den.is_nan() { 1.0 } else { den };
        let t = js::max(0.0, js::min(1.0, ((px - a.0) * dx + (py - a.1) * dy) / den));
        if js::hypot(&[a.0 + t * dx - px, a.1 + t * dy - py]) <= tol {
            return true;
        }
        i += 4;
    }
    false
}

/// bboxInPolygon (crossing false) or bboxTouchesPolygon (crossing true) for each box, as 1 or 0.
fn boxes_in_polygon(v: &[f64], crossing: bool) -> Vec<f64> {
    let np = n(v, 0);
    let np = if np.is_finite() && np > 0.0 { np as usize } else { 0 };
    let poly: Vec<P> = (0..np).map(|k| P { x: n(v, 1 + 2 * k), y: n(v, 2 + 2 * k) }).collect();
    let boxes_at = 1 + 2 * np;
    let count = v.len().saturating_sub(boxes_at) / 4;
    let mut out = Vec::with_capacity(count);
    for k in 0..count {
        let at = boxes_at + 4 * k;
        let b = [v[at], v[at + 1], v[at + 2], v[at + 3]];
        let hit = if crossing {
            edge_touches(b, &poly) || point_in_polygon(P { x: b[0], y: b[1] }, &poly)
        } else {
            corners(b).iter().all(|&c| point_in_polygon(c, &poly)) && !edge_touches(b, &poly)
        };
        out.push(if hit { 1.0 } else { 0.0 });
    }
    out
}

/// The box's corners in the order corners() lists them: (x0, y0), (x1, y0), (x1, y1), (x0, y1).
fn corners(b: [f64; 4]) -> [P; 4] {
    [P { x: b[0], y: b[1] }, P { x: b[2], y: b[1] }, P { x: b[2], y: b[3] }, P { x: b[0], y: b[3] }]
}

/// edgeTouches: whether an edge of the closed polygon touches the box (the edge from point j to point i, j before i,
/// the first edge from the last point).
fn edge_touches(b: [f64; 4], poly: &[P]) -> bool {
    let len = poly.len();
    let mut j = len.wrapping_sub(1);
    for i in 0..len {
        if segment_touches_bbox(poly[j], poly[i], b) {
            return true;
        }
        j = i;
    }
    false
}
