//! spaces.ts's figuresOf and spaceDraw.ts's labelPoint, step for step (the same float operations in the same order as the
//! TypeScript's bodies in src/spaceFigures.ts): op 4101 roomFigures (a room's area, perimeter and the sides of the rectangle
//! round it) and op 4102 labelPoint (the label's point: the handle when set and inside the room, else the centroid).
//!
//! A ring is a Float64Array of x, y pairs. The ring helpers the TypeScript takes from vwx's space module (signedArea,
//! insideRing, centroidOf) are copied here (vwx's own copies run in vwx's module; this one is building's).
//!
//! The fast lane (fast, 2026-12-21): the same two operations on plain numbers, roomFigures as its four numbers (area,
//! perimeter, length, width) and labelPoint as its two (x, y), the handle first in the input. Both are a few sums, so
//! a redraw's call costs the bridge and no more.

use crate::kit::P;
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

/// signedArea (vwx space.ts): half the shoelace sum, the reduce starting at 0.
fn signed_area(ring: &[P]) -> f64 {
    let n = ring.len();
    let mut a = 0.0;
    for i in 0..n {
        let (p, q) = (ring[i], ring[(i + 1) % n]);
        a = a + p.x * q.y - q.x * p.y;
    }
    a / 2.0
}

/// insideRing (vwx space.ts): the even-odd crossing test, edge by edge from the last corner to the first.
fn inside_ring(p: P, ring: &[P]) -> bool {
    let n = ring.len();
    let mut inside = false;
    for i in 0..n {
        let j = if i == 0 { n - 1 } else { i - 1 };
        let (a, b) = (ring[i], ring[j]);
        if (a.y > p.y) != (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x {
            inside = !inside;
        }
    }
    inside
}

/// centroidOf (vwx space.ts): the first corner (or the origin) when the ring has no area, else the area's centroid.
fn centroid(ring: &[P]) -> P {
    let a = signed_area(ring);
    if a.abs() < 1e-9 {
        return ring.first().copied().unwrap_or(P { x: 0.0, y: 0.0 });
    }
    let n = ring.len();
    let (mut cx, mut cy) = (0.0, 0.0);
    for i in 0..n {
        let (p, q) = (ring[i], ring[(i + 1) % n]);
        let cross = p.x * q.y - q.x * p.y;
        cx += (p.x + q.x) * cross;
        cy += (p.y + q.y) * cross;
    }
    P { x: cx / (6.0 * a), y: cy / (6.0 * a) }
}

fn points(flat: &[f64]) -> Result<Vec<P>, String> {
    if flat.len() % 2 != 0 {
        return Err(to_typescript("a ring is pairs of numbers"));
    }
    Ok(flat.chunks_exact(2).map(|c| P { x: c[0], y: c[1] }).collect())
}

/// roomFigures(ring) as its four numbers: area (ringArea: the absolute value of the half shoelace sum), perimeter, and the
/// length and width of the rectangle round the ring (Math.max and Math.min over the corners' x and y).
fn room_figures_nums(ring: &[P]) -> [f64; 4] {
    let n = ring.len();
    let mut perimeter = 0.0;
    for i in 0..n {
        let (p, q) = (ring[i], ring[(i + 1) % n]);
        perimeter = perimeter + js::hypot(&[q.x - p.x, q.y - p.y]);
    }
    let xs: Vec<f64> = ring.iter().map(|p| p.x).collect();
    let ys: Vec<f64> = ring.iter().map(|p| p.y).collect();
    let across = js::max_of(&xs) - js::min_of(&xs);
    let up = js::max_of(&ys) - js::min_of(&ys);
    [signed_area(ring).abs(), perimeter, js::max(across, up), js::min(across, up)]
}

/// labelPoint(handle, ring): the handle when it is set (either coordinate not 0) and inside the ring, else the centroid.
fn label_point_xy(h: P, ring: &[P]) -> P {
    if (h.x != 0.0 || h.y != 0.0) && inside_ring(h, ring) {
        h
    } else if ring.is_empty() {
        P { x: 0.0, y: 0.0 }
    } else {
        centroid(ring)
    }
}

fn room_figures(flat: &[f64]) -> Result<Value, String> {
    let [area, perimeter, length, width] = room_figures_nums(&points(flat)?);
    Ok(Value::from(Obj::new().set("area", area).set("perimeter", perimeter).set("length", length).set("width", width)))
}

fn label_point(handle: &[f64], flat: &[f64]) -> Result<Value, String> {
    if handle.len() != 2 {
        return Err(to_typescript("a label's handle is a pair of numbers"));
    }
    let at = label_point_xy(P { x: handle[0], y: handle[1] }, &points(flat)?);
    Ok(Value::from(Obj::new().set("x", at.x).set("y", at.y)))
}

/// The fast lane: roomFigures (op 1) on the flat ring, labelPoint (op 2) on [handle x, handle y, the flat ring...].
pub fn fast(own: u32, input: &[f64], out: &mut Vec<f64>) -> bool {
    match own {
        1 => match points(input) {
            Ok(ring) => {
                out.extend_from_slice(&room_figures_nums(&ring));
                true
            }
            Err(_) => false,
        },
        2 if input.len() >= 2 => match points(&input[2..]) {
            Ok(ring) => {
                let at = label_point_xy(P { x: input[0], y: input[1] }, &ring);
                out.extend_from_slice(&[at.x, at.y]);
                true
            }
            Err(_) => false,
        },
        _ => false,
    }
}

/// The module's operations: op 1 is roomFigures(ring), op 2 labelPoint(handle, ring).
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => room_figures(&input.at(0).nums().ok_or_else(|| to_typescript("a ring is a list of numbers"))?),
        2 => {
            let handle = input.at(0).nums().ok_or_else(|| to_typescript("a label's handle is a list of numbers"))?;
            let flat = input.at(1).nums().ok_or_else(|| to_typescript("a ring is a list of numbers"))?;
            label_point(&handle, &flat)
        }
        _ => Err(format!("no operation {own}")),
    }
}
