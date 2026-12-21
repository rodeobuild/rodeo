//! The CAD plug-in LISP region selection (src/lispRegion.ts: regionIds in features/cadplugins/lisp/builtins/commands/engine.ts)
//! and the circumcentre the LISP arc uses (draw.ts), as geom module 63: op 6301 regionFlags, one flag per object's bounds box
//! for a window (inside), a crossing (touching) or a fence (a segment crosses the box's sides); op 6302 circumcentre. A box
//! that is not finite (no bounds, passed as NaN) is never taken. The same float operations in the same order as the
//! TypeScript's `*Ts` bodies.

use rodeo_format::{wasm, Value};

/// the regions a selection takes: a window (inside the box), a crossing (touching it), a fence (crossing its segments)
const WINDOW: f64 = 0.0;
const CROSSING: f64 = 1.0;
const FENCE: f64 = 2.0;

type Pt = [f64; 2];
type Box4 = [f64; 4];

/// segmentTouches(a, b, box): an end inside the box, or a crossing of one of the box's sides (no tolerance).
fn segment_touches(a: Pt, b: Pt, bx: &Box4) -> bool {
    let [x0, y0, x1, y1] = *bx;
    let inside = |p: Pt| x0 <= p[0] && p[0] <= x1 && y0 <= p[1] && p[1] <= y1;
    if inside(a) || inside(b) {
        return true;
    }
    let cross = |p1: Pt, p2: Pt, p3: Pt, p4: Pt| -> bool {
        let d = (p2[0] - p1[0]) * (p4[1] - p3[1]) - (p2[1] - p1[1]) * (p4[0] - p3[0]);
        if d == 0.0 {
            return false;
        }
        let t = ((p3[0] - p1[0]) * (p4[1] - p3[1]) - (p3[1] - p1[1]) * (p4[0] - p3[0])) / d;
        let u = ((p3[0] - p1[0]) * (p2[1] - p1[1]) - (p3[1] - p1[1]) * (p2[0] - p1[0])) / d;
        t >= 0.0 && t <= 1.0 && u >= 0.0 && u <= 1.0
    };
    let corners = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
    (0..4).any(|i| cross(a, b, corners[i], corners[(i + 1) % 4]))
}

/// Math.min over a list (NaN when a number is NaN; the points are checked finite before)
fn min_of(v: impl Iterator<Item = f64>) -> f64 {
    v.fold(f64::INFINITY, |m, x| if x < m { x } else { m })
}

fn max_of(v: impl Iterator<Item = f64>) -> f64 {
    v.fold(f64::NEG_INFINITY, |m, x| if x > m { x } else { m })
}

fn finite(b: &Box4) -> bool {
    b.iter().all(|x| x.is_finite())
}

/// circumcentre(a, b, c): the centre of the circle through three points, or None when they are in a line.
/// The z of `a` is taken as the centre's z (the caller passes x and y only in the ones it reads).
fn circumcentre(a: Pt, b: Pt, c: Pt) -> Option<Pt> {
    let (ax, ay) = (a[0], a[1]);
    let (bx, by) = (b[0], b[1]);
    let (cx, cy) = (c[0], c[1]);
    let d = 2.0 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
    if d.abs() < 1e-12 {
        return None;
    }
    let a2 = ax * ax + ay * ay;
    let b2 = bx * bx + by * by;
    let c2 = cx * cx + cy * cy;
    Some([(a2 * (by - cy) + b2 * (cy - ay) + c2 * (ay - by)) / d, (a2 * (cx - bx) + b2 * (ax - cx) + c2 * (bx - ax)) / d])
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => {
            // regionFlags(boxes, kind, pts): boxes as x0 y0 x1 y1 (NaN where none), kind 0 window, 1 crossing, 2 fence,
            // pts the picked points in millimetres as x y (the window's two corners, or the polygon or fence's points)
            let boxes = match input.at(0) {
                Value::F64s(f) if f.len() % 4 == 0 => f,
                _ => return Err(wasm::to_typescript("boxes as x0 y0 x1 y1")),
            };
            let kind = match input.at(1) {
                Value::Num(k) => *k,
                _ => return Err(wasm::to_typescript("a kind")),
            };
            let pts = match input.at(2) {
                Value::F64s(f) if f.len() % 2 == 0 => f,
                _ => return Err(wasm::to_typescript("points as x y")),
            };
            if !pts.iter().all(|x| x.is_finite()) {
                return Err(wasm::to_typescript("a number that is not finite"));
            }
            let mm: Vec<Pt> = pts.chunks_exact(2).map(|p| [p[0], p[1]]).collect();
            let xmin = min_of(mm.iter().map(|p| p[0]));
            let ymin = min_of(mm.iter().map(|p| p[1]));
            let xmax = max_of(mm.iter().map(|p| p[0]));
            let ymax = max_of(mm.iter().map(|p| p[1]));
            let bx: Box4 = [xmin, ymin, xmax, ymax];
            let out: Vec<u8> = boxes
                .chunks_exact(4)
                .map(|b| {
                    let b: Box4 = [b[0], b[1], b[2], b[3]];
                    let hit = finite(&b)
                        && if kind == WINDOW {
                            bx[0] <= b[0] && b[2] <= bx[2] && bx[1] <= b[1] && b[3] <= bx[3]
                        } else if kind == CROSSING {
                            !(b[2] < bx[0] || b[0] > bx[2] || b[3] < bx[1] || b[1] > bx[3])
                        } else if kind == FENCE {
                            (0..mm.len().saturating_sub(1)).any(|i| segment_touches(mm[i], mm[i + 1], &b))
                        } else {
                            false
                        };
                    u8::from(hit)
                })
                .collect();
            Ok(Value::Bytes(out))
        }
        2 => {
            // circumcentre(a, b, c) as x y z (the z of a); empty when the points are in a line
            let v = match input.at(0) {
                Value::F64s(f) if f.len() == 9 => f,
                _ => return Err(wasm::to_typescript("three points as x y z")),
            };
            if !v.iter().all(|x| x.is_finite()) {
                return Err(wasm::to_typescript("a number that is not finite"));
            }
            Ok(Value::F64s(match circumcentre([v[0], v[1]], [v[3], v[4]], [v[6], v[7]]) {
                Some(c) => vec![c[0], c[1], v[2]],
                None => Vec::new(),
            }))
        }
        _ => Err(format!("no operation {}", 6300 + own)),
    }
}
