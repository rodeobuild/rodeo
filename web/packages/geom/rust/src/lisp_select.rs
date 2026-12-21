//! The CAD plug-in LISP selection tests (src/lispSelect.ts, the ssget window, crossing, polygon and fence modes in
//! features/cadplugins/lisp/builtins/selection.ts), as geom module 61: one call tests every object's bounds box against
//! the window, polygon or fence (ops 6101 to 6105), returning one 0 or 1 per box. A box that is not finite (an object with
//! no bounds, passed as NaN) is never a hit. The same float operations in the same order as the TypeScript's `*Ts` bodies.

use rodeo_format::{wasm, Value};

/// the tolerance the selection tests use on box edges and polygon edges (selection.ts EPS)
const EPS: f64 = 1e-9;

/// A box as x0, y0, x1, y1.
type Box4 = [f64; 4];
type Pt = [f64; 2];

/// The boxes as they came, four numbers each (read in place: no list of boxes is made per call).
fn boxes_of(input: &Value, i: usize) -> Result<&[f64], String> {
    let f = match input.at(i) {
        Value::F64s(f) => f,
        _ => return Err(wasm::to_typescript("a Float64Array of boxes")),
    };
    if f.len() % 4 != 0 {
        return Err(wasm::to_typescript("boxes as x0 y0 x1 y1"));
    }
    Ok(f.as_slice())
}

fn points_of(input: &Value, i: usize) -> Result<Vec<Pt>, String> {
    let f = match input.at(i) {
        Value::F64s(f) => f,
        _ => return Err(wasm::to_typescript("a Float64Array of points")),
    };
    if f.len() % 2 != 0 {
        return Err(wasm::to_typescript("points as x y"));
    }
    Ok(f.chunks_exact(2).map(|p| [p[0], p[1]]).collect())
}

fn finite(b: &Box4) -> bool {
    b.iter().all(|x| x.is_finite())
}

/// inside(b, w): the box lies wholly in the window.
fn inside(b: &Box4, w: &Box4) -> bool {
    b[0] >= w[0] - EPS && b[1] >= w[1] - EPS && b[2] <= w[2] + EPS && b[3] <= w[3] + EPS
}

/// touches(b, w): the box and the window share some part.
fn touches(b: &Box4, w: &Box4) -> bool {
    b[0] <= w[2] + EPS && b[2] >= w[0] - EPS && b[1] <= w[3] + EPS && b[3] >= w[1] - EPS
}

fn corners(b: &Box4) -> [Pt; 4] {
    [[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]]
}

/// inPolygon(x, y, poly): the even-odd rule.
fn in_polygon(x: f64, y: f64, poly: &[Pt]) -> bool {
    let mut hit = false;
    let n = poly.len();
    let mut j = n.wrapping_sub(1);
    for i in 0..n {
        let a = poly[i];
        let b = poly[j];
        if (a[1] > y) != (b[1] > y) && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0] {
            hit = !hit;
        }
        j = i;
    }
    hit
}

fn orient(a: Pt, b: Pt, c: Pt) -> f64 {
    (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
}

fn on_segment(a: Pt, b: Pt, c: Pt) -> bool {
    a[0].min(b[0]) - EPS <= c[0] && c[0] <= a[0].max(b[0]) + EPS && a[1].min(b[1]) - EPS <= c[1] && c[1] <= a[1].max(b[1]) + EPS
}

/// segmentsMeet(a, b, c, d): segment ab and segment cd meet (touching counts).
fn segments_meet(a: Pt, b: Pt, c: Pt, d: Pt) -> bool {
    let d1 = orient(c, d, a);
    let d2 = orient(c, d, b);
    let d3 = orient(a, b, c);
    let d4 = orient(a, b, d);
    if ((d1 > 0.0 && d2 < 0.0) || (d1 < 0.0 && d2 > 0.0)) && ((d3 > 0.0 && d4 < 0.0) || (d3 < 0.0 && d4 > 0.0)) {
        return true;
    }
    if d1.abs() <= EPS && on_segment(c, d, a) {
        return true;
    }
    if d2.abs() <= EPS && on_segment(c, d, b) {
        return true;
    }
    if d3.abs() <= EPS && on_segment(a, b, c) {
        return true;
    }
    if d4.abs() <= EPS && on_segment(a, b, d) {
        return true;
    }
    false
}

/// The four edges of a box, each from a corner to the next (selection.ts boxEdges).
fn box_edges(b: &Box4) -> [(Pt, Pt); 4] {
    let c = corners(b);
    [(c[0], c[1]), (c[1], c[2]), (c[2], c[3]), (c[3], c[0])]
}

/// segmentHitsBox(a, b, box): an end inside the box, or the segment crosses an edge.
fn segment_hits_box(a: Pt, b: Pt, bx: &Box4) -> bool {
    let lo = [a[0].min(b[0]), a[1].min(b[1]), a[0].max(b[0]), a[1].max(b[1])];
    if inside(&lo, bx) {
        return true;
    }
    if a[0] >= bx[0] && a[0] <= bx[2] && a[1] >= bx[1] && a[1] <= bx[3] {
        return true;
    }
    if b[0] >= bx[0] && b[0] <= bx[2] && b[1] >= bx[1] && b[1] <= bx[3] {
        return true;
    }
    box_edges(bx).iter().any(|(p, q)| segments_meet(a, b, *p, *q))
}

/// boxMeetsPolygon(box, poly): a corner of the box in the polygon, a point of the polygon in the box, or an edge meets.
fn box_meets_polygon(bx: &Box4, poly: &[Pt]) -> bool {
    if corners(bx).iter().any(|p| in_polygon(p[0], p[1], poly)) {
        return true;
    }
    if poly.iter().any(|p| p[0] >= bx[0] && p[0] <= bx[2] && p[1] >= bx[1] && p[1] <= bx[3]) {
        return true;
    }
    let n = poly.len();
    let edges_of_box = box_edges(bx);
    (0..n).any(|i| {
        let a = poly[i];
        let b = poly[(i + 1) % n];
        edges_of_box.iter().any(|(c, d)| segments_meet(a, b, *c, *d))
    })
}

/// One flag per box: 1 when `hit` holds for a finite box, 0 otherwise. The flags are written by index into an array made
/// full size (a push per box cost the module a capacity check each).
fn flags(boxes: &[f64], hit: impl Fn(&Box4) -> bool) -> Value {
    let mut out = vec![0u8; boxes.len() / 4];
    for (k, b) in boxes.chunks_exact(4).enumerate() {
        let b: Box4 = [b[0], b[1], b[2], b[3]];
        out[k] = u8::from(finite(&b) && hit(&b));
    }
    Value::Bytes(out)
}

/// The window as a box, from its two corners (x0 y0 x1 y1 in the points' order).
fn window_of(input: &Value) -> Result<Box4, String> {
    let w = points_of(input, 1)?;
    if w.len() != 2 {
        return Err(wasm::to_typescript("window as x0 y0 x1 y1"));
    }
    Ok([w[0][0], w[0][1], w[1][0], w[1][1]])
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => {
            // windowInside(boxes, window): the box lies wholly in the window (W)
            let boxes = boxes_of(input, 0)?;
            let w = window_of(input)?;
            Ok(flags(boxes, |b| inside(b, &w)))
        }
        2 => {
            // windowTouches(boxes, window): the box and the window share a part (C)
            let boxes = boxes_of(input, 0)?;
            let w = window_of(input)?;
            Ok(flags(boxes, |b| touches(b, &w)))
        }
        3 => {
            // polygonEncloses(boxes, poly): every corner of the box is inside the polygon (WP)
            let boxes = boxes_of(input, 0)?;
            let poly = points_of(input, 1)?;
            if poly.len() < 3 {
                return Err(wasm::to_typescript("a polygon of three points"));
            }
            Ok(flags(boxes, |b| corners(b).iter().all(|p| in_polygon(p[0], p[1], &poly))))
        }
        4 => {
            // polygonCrosses(boxes, poly): the box meets the polygon (CP)
            let boxes = boxes_of(input, 0)?;
            let poly = points_of(input, 1)?;
            if poly.len() < 3 {
                return Err(wasm::to_typescript("a polygon of three points"));
            }
            Ok(flags(boxes, |b| box_meets_polygon(b, &poly)))
        }
        5 => {
            // fenceHits(boxes, fence): a segment of the fence meets the box (F)
            let boxes = boxes_of(input, 0)?;
            let fence = points_of(input, 1)?;
            if fence.len() < 2 {
                return Err(wasm::to_typescript("a fence of two points"));
            }
            Ok(flags(boxes, |b| (0..fence.len() - 1).any(|k| segment_hits_box(fence[k], fence[k + 1], b))))
        }
        _ => Err(format!("no operation {}", 6100 + own)),
    }
}
