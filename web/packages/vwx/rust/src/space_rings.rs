//! space.ts in Rust, step for step (ops 1230 to 1236): the geometry of a Space's boundary, a ring of points {x, y} in
//! mm. The functions that read a Space or the document (spaceOf, boundaryOf, ringOf, storedFigures, figureValues and the
//! rest) stay in TypeScript: they hold live objects the module cannot see.
//!
//!   1230 cleanRing(points)                 -> Pt[]
//!   1231 signedArea(ring)                  -> number
//!   1232 perimeterOf(ring)                 -> number
//!   1233 centroidOf(ring)                  -> Pt
//!   1234 insideRing(p, ring)               -> boolean
//!   1235 roomSides(ring)                   -> {length, width}
//!   1236 figuresOf(net, gross, h, f2f)     -> SpaceFigures
//!
//! A point is read by its x and y only, and each must be a number; anything else (a missing coordinate, a point that is
//! not an object) is handed to the TypeScript, which gives the NaN or undefined JavaScript gives.

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

type R<T> = Result<T, String>;

#[derive(Clone, Copy)]
pub struct Pt {
    pub x: f64,
    pub y: f64,
}

/// A number field of a point or a plain number argument; anything else goes to the TypeScript.
fn num(v: &Value) -> R<f64> {
    match v {
        Value::Num(n) => Ok(*n),
        _ => Err(to_typescript("a point coordinate that is not a number")),
    }
}

fn pt_of(v: &Value) -> R<Pt> {
    match v {
        Value::Obj(_) => Ok(Pt { x: num(v.get("x"))?, y: num(v.get("y"))? }),
        _ => Err(to_typescript("a point that is not an object")),
    }
}

fn ring_of(v: &Value) -> R<Vec<Pt>> {
    match v {
        Value::Arr(items) => items.iter().map(pt_of).collect(),
        _ => Err(to_typescript("a ring that is not an array")),
    }
}

fn pt_value(p: &Pt) -> Value {
    Obj::new().set("x", p.x).set("y", p.y).into()
}

/// cleanRing(points): the corners with each one that repeats the last (within 1e-3 mm) dropped, and the last dropped when
/// it closes on the first.
fn clean_ring(points: &[Pt]) -> Vec<Pt> {
    let mut out: Vec<Pt> = Vec::new();
    for p in points {
        let keep = match out.last() {
            None => true,
            Some(last) => js::hypot2(p.x - last.x, p.y - last.y) > 1e-3,
        };
        if keep {
            out.push(Pt { x: p.x, y: p.y });
        }
    }
    if out.len() > 1 {
        let (first, last) = (out[0], out[out.len() - 1]);
        if js::hypot2(first.x - last.x, first.y - last.y) <= 1e-3 {
            out.pop();
        }
    }
    out
}

/// signedArea(ring): the shoelace sum, halved.
fn signed_area(ring: &[Pt]) -> f64 {
    let n = ring.len();
    let mut a = 0.0f64;
    for i in 0..n {
        let p = ring[i];
        let q = ring[(i + 1) % n];
        a = a + p.x * q.y - q.x * p.y;
    }
    a / 2.0
}

/// perimeterOf(ring): the sum of the sides' lengths, each Math.hypot of its difference.
fn perimeter_of(ring: &[Pt]) -> f64 {
    let n = ring.len();
    let mut a = 0.0f64;
    for i in 0..n {
        let p = ring[i];
        let q = ring[(i + 1) % n];
        a += js::hypot2(q.x - p.x, q.y - p.y);
    }
    a
}

/// centroidOf(ring): the area's centroid, or the first corner (origin for an empty ring) when the area is about 0.
fn centroid_of(ring: &[Pt]) -> Pt {
    let a = signed_area(ring);
    if a.abs() < 1e-9 {
        return ring.first().copied().unwrap_or(Pt { x: 0.0, y: 0.0 });
    }
    let n = ring.len();
    let mut cx = 0.0f64;
    let mut cy = 0.0f64;
    for i in 0..n {
        let p = ring[i];
        let q = ring[(i + 1) % n];
        let cross = p.x * q.y - q.x * p.y;
        cx += (p.x + q.x) * cross;
        cy += (p.y + q.y) * cross;
    }
    Pt { x: cx / (6.0 * a), y: cy / (6.0 * a) }
}

/// insideRing(p, ring): the even-odd crossing test.
fn inside_ring(p: Pt, ring: &[Pt]) -> bool {
    let n = ring.len();
    let mut inside = false;
    let mut j = n.wrapping_sub(1);
    for i in 0..n {
        let a = ring[i];
        let b = ring[j];
        if (a.y > p.y) != (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x {
            inside = !inside;
        }
        j = i;
    }
    inside
}

/// roomSides(ring): the smallest rectangle round the ring, its longer side first.
fn room_sides(ring: &[Pt]) -> (f64, f64) {
    let n = ring.len();
    let mut best_length = 0.0f64;
    let mut best_width = 0.0f64;
    let mut best_area = f64::INFINITY;
    for i in 0..n {
        let a = ring[i];
        let b = ring[(i + 1) % n];
        let d = js::hypot2(b.x - a.x, b.y - a.y);
        if d < 1e-6 {
            continue;
        }
        let ux = (b.x - a.x) / d;
        let uy = (b.y - a.y) / d;
        let (mut u0, mut u1, mut v0, mut v1) = (f64::INFINITY, f64::NEG_INFINITY, f64::INFINITY, f64::NEG_INFINITY);
        for p in ring {
            let u = p.x * ux + p.y * uy;
            let v = -p.x * uy + p.y * ux;
            u0 = js::min(u0, u);
            u1 = js::max(u1, u);
            v0 = js::min(v0, v);
            v1 = js::max(v1, v);
        }
        let w = u1 - u0;
        let h = v1 - v0;
        if w * h < best_area {
            best_length = js::max(w, h);
            best_width = js::min(w, h);
            best_area = w * h;
        }
    }
    (best_length, best_width)
}

/// figuresOf(net, gross, height, floorToFloor): the figures of a room. `gross` is used only when it has 3 or more
/// corners (an array), else the net ring stands in.
fn figures_of(net: &[Pt], gross: Option<&[Pt]>, height: f64, floor_to_floor: f64) -> Obj {
    let area = signed_area(net).abs();
    let g = match gross {
        Some(gr) if gr.len() >= 3 => gr,
        _ => net,
    };
    let gross_area = signed_area(g).abs();
    let (length, width) = room_sides(net);
    Obj::new()
        .set("area", area)
        .set("perimeter", perimeter_of(net))
        .set("grossArea", gross_area)
        .set("grossPerimeter", perimeter_of(g))
        .set("volume", area * js::max(0.0, height))
        .set("grossVolume", gross_area * js::max(0.0, floor_to_floor))
        .set("length", length)
        .set("width", width)
}

/// The gross ring argument: null or undefined stand for "none", an array is a ring.
fn gross_arg(v: &Value) -> R<Option<Vec<Pt>>> {
    match v {
        Value::Null | Value::Undefined => Ok(None),
        _ => Ok(Some(ring_of(v)?)),
    }
}

pub fn call(op: u32, input: &Value) -> R<Value> {
    match op {
        1230 => Ok(Value::Arr(clean_ring(&ring_of(input.at(0))?).iter().map(pt_value).collect())),
        1231 => Ok(Value::Num(signed_area(&ring_of(input.at(0))?))),
        1232 => Ok(Value::Num(perimeter_of(&ring_of(input.at(0))?))),
        1233 => Ok(pt_value(&centroid_of(&ring_of(input.at(0))?))),
        1234 => {
            let p = pt_of(input.at(0))?;
            Ok(Value::Bool(inside_ring(p, &ring_of(input.at(1))?)))
        }
        1235 => {
            let (length, width) = room_sides(&ring_of(input.at(0))?);
            Ok(Obj::new().set("length", length).set("width", width).into())
        }
        1236 => {
            let net = ring_of(input.at(0))?;
            let gross = gross_arg(input.at(1))?;
            let height = num(input.at(2))?;
            let f2f = num(input.at(3))?;
            Ok(figures_of(&net, gross.as_deref(), height, f2f).into())
        }
        _ => Err(format!("no operation {op}")),
    }
}
