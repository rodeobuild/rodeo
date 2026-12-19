//! layoutShapes.ts's room builders, step for step (the same float operations in the same order as the TypeScript's bodies,
//! which still run without stage.wasm as roomWireframeTs, roundRoomTs, roundDrawingTs and roomPathTs): module 10, ops 1001
//! to 1004. insideRing and ringArea are the helpers the other modules use (rack_elevation.rs, cable_length.rs).
//!
//! Rings and sizes cross flat: a ring is x then y for each corner. roomWireframe answers the polylines' points flat and
//! the count of numbers in each; roundRoom and roundDrawing answer x, y and angle for each spot; roomPath answers the
//! Room ID as text. A ring with no corners, where the TypeScript throws, is handed back to it.

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

/// A corner (x, y).
pub type Pt = (f64, f64);

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // roomWireframe: (ring, z0, z1)
        1 => wireframe(input),
        // roundRoom: (ring, sizes as width, depth pairs, gap)
        2 => round_room(input),
        // roundDrawing: (box x0, box y1, sizes as width, depth, rack triples, gap)
        3 => round_drawing(input),
        // roomPath: (the room IDs, the rooms' rings flat, the point)
        4 => room_path(input),
        _ => Err(format!("no operation {own} in layout_shapes")),
    }
}

/// A number (a hand-off for anything else).
fn num(v: &Value) -> Result<f64, String> {
    v.as_f64().ok_or_else(|| to_typescript("a number"))
}

/// Corners from a flat list of x, y pairs (a hand-off for an odd count).
pub fn corners_of(flat: &[f64]) -> Result<Vec<Pt>, String> {
    if flat.len() % 2 != 0 {
        return Err(to_typescript("corners in pairs"));
    }
    Ok(flat.chunks_exact(2).map(|c| (c[0], c[1])).collect())
}

fn corners(v: &Value) -> Result<Vec<Pt>, String> {
    let flat = v.nums().ok_or_else(|| to_typescript("the corners are numbers"))?;
    corners_of(&flat)
}

/// The area a ring of corners closes (layoutShapes.ts's ringArea).
pub fn ring_area(ring: &[Pt]) -> f64 {
    let n = ring.len();
    let mut sum = 0.0;
    for i in 0..n {
        let p = ring[i];
        let q = ring[(i + 1) % n];
        sum = sum + p.0 * q.1 - q.0 * p.1;
    }
    sum.abs() / 2.0
}

/// Whether `p` is inside a ring of corners, even-odd (layoutShapes.ts's insideRing).
pub fn inside_ring(p: Pt, ring: &[Pt]) -> bool {
    let n = ring.len();
    let mut inside = false;
    let mut j = n.wrapping_sub(1);
    for i in 0..n {
        let a = ring[i];
        let b = ring[j];
        if (a.1 > p.1) != (b.1 > p.1) && p.0 < (b.0 - a.0) * (p.1 - a.1) / (b.1 - a.1) + a.0 {
            inside = !inside;
        }
        j = i;
    }
    inside
}

/// roomWireframeTs's answer: the three kinds of polyline, the rings at z0 and at z1 (each closed by its first corner), then
/// one line up each corner. The points come flat with the count of numbers in each.
fn wireframe(input: &Value) -> Result<Value, String> {
    let ring = corners(input.at(0))?;
    let z0 = num(input.at(1))?;
    let z1 = num(input.at(2))?;
    if ring.is_empty() {
        return Err(to_typescript("a room with corners"));
    }
    let mut pts: Vec<f64> = Vec::with_capacity(3 * (2 * (ring.len() + 1) + 2 * ring.len()));
    let mut counts: Vec<f64> = Vec::with_capacity(2 + ring.len());
    for z in [z0, z1] {
        for p in ring.iter().chain(std::iter::once(&ring[0])) {
            pts.extend_from_slice(&[p.0, p.1, z]);
        }
        counts.push((3 * (ring.len() + 1)) as f64);
    }
    for p in &ring {
        pts.extend_from_slice(&[p.0, p.1, z0, p.0, p.1, z1]);
        counts.push(6.0);
    }
    Ok(Value::Arr(vec![Value::F64s(pts), Value::F64s(counts)]))
}

/// Equipment round the inside of a room (layoutShapes.ts's roundRoomTs): along each wall from its first corner, the spots'
/// x, y and angle, three numbers a spot.
fn round_room(input: &Value) -> Result<Value, String> {
    let ring = corners(input.at(0))?;
    let sizes = input.at(1).nums().ok_or_else(|| to_typescript("the sizes are numbers"))?;
    let gap = num(input.at(2))?;
    if sizes.len() % 2 != 0 {
        return Err(to_typescript("sizes in pairs"));
    }
    if ring.is_empty() {
        if sizes.is_empty() {
            return Ok(Value::F64s(Vec::new()));
        }
        return Err(to_typescript("a room with corners"));
    }
    let n = ring.len();
    let mut signed = 0.0;
    for i in 0..n {
        let p = ring[i];
        let q = ring[(i + 1) % n];
        signed = signed + p.0 * q.1 - q.0 * p.1;
    }
    let corners: Vec<Pt> = if signed < 0.0 { ring.iter().rev().copied().collect() } else { ring.clone() };
    let mut depths: Vec<f64> = Vec::with_capacity(sizes.len() / 2 + 1);
    depths.push(0.0);
    for pair in sizes.chunks_exact(2) {
        depths.push(pair[1]);
    }
    let deepest = js::max_of(&depths);
    let start = gap + deepest;
    let length = |k: usize| -> f64 {
        let a = corners[k];
        let b = corners[(k + 1) % n];
        js::hypot2(b.0 - a.0, b.1 - a.1)
    };
    let mut wall = 0usize;
    let mut along = start;
    let mut out: Vec<f64> = Vec::with_capacity(3 * (sizes.len() / 2));
    for pair in sizes.chunks_exact(2) {
        let (width, depth) = (pair[0], pair[1]);
        let mut tried = 0usize;
        while along + width > length(wall) - start && tried < n {
            wall = (wall + 1) % n;
            along = start;
            tried += 1;
        }
        let a = corners[wall];
        let b = corners[(wall + 1) % n];
        let l0 = length(wall);
        let l = if l0 == 0.0 || l0.is_nan() { 1.0 } else { l0 };
        let e = ((b.0 - a.0) / l, (b.1 - a.1) / l);
        let middle = along + width / 2.0;
        along = along + (width + gap);
        let x = a.0 + e.0 * middle - e.1 * depth;
        let y = a.1 + e.1 * middle + e.0 * depth;
        let angle = (js::atan2(-e.1, -e.0) * 180.0) / std::f64::consts::PI;
        out.extend_from_slice(&[x, y, angle]);
    }
    Ok(Value::F64s(out))
}

/// Equipment round a drawing's bounds (layoutShapes.ts's roundDrawingTs), x, y and angle a spot.
fn round_drawing(input: &Value) -> Result<Value, String> {
    let box_x0 = num(input.at(0))?;
    let box_y1 = num(input.at(1))?;
    let sizes = input.at(2).nums().ok_or_else(|| to_typescript("the sizes are numbers"))?;
    let gap = num(input.at(3))?;
    if sizes.len() % 3 != 0 {
        return Err(to_typescript("sizes in triples"));
    }
    let mut down = box_y1;
    let mut across = box_x0;
    let mut out: Vec<f64> = Vec::with_capacity(sizes.len());
    for t in sizes.chunks_exact(3) {
        let (width, depth, rack) = (t[0], t[1], t[2] != 0.0);
        if rack {
            let at = (box_x0 - gap - width / 2.0, down - depth);
            down = at.1 - gap;
            out.extend_from_slice(&[at.0, at.1, 0.0]);
        } else {
            let at = (across + width / 2.0, box_y1 + gap);
            across = across + (width + gap);
            out.extend_from_slice(&[at.0, at.1, 0.0]);
        }
    }
    Ok(Value::F64s(out))
}

/// The Room ID of a point (layoutShapes.ts's roomPathTs): the rooms round it joined by dots, the largest first; a stable
/// sort by area, as JavaScript's.
fn room_path(input: &Value) -> Result<Value, String> {
    let ids = input.at(0).as_arr().ok_or_else(|| to_typescript("the room IDs are a list"))?;
    let rings = input.at(1).as_arr().ok_or_else(|| to_typescript("the rings are a list"))?;
    let p = input.at(2).nums().ok_or_else(|| to_typescript("the point is numbers"))?;
    if p.len() != 2 || ids.len() != rings.len() {
        return Err(to_typescript("a point and a ring for each room"));
    }
    let point = (p[0], p[1]);
    let mut found: Vec<(String, f64)> = Vec::new();
    for (id, ring_v) in ids.iter().zip(rings.iter()) {
        let id = match id {
            Value::Str(s) => s,
            _ => return Err(to_typescript("a room ID that is text")),
        };
        let flat = ring_v.nums().ok_or_else(|| to_typescript("a ring of numbers"))?;
        let ring = corners_of(&flat)?;
        if !id.is_empty() && ring.len() >= 3 && inside_ring(point, &ring) {
            found.push((id.clone(), ring_area(&ring)));
        }
    }
    found.sort_by(|a, b| {
        let c = b.1 - a.1;
        if c < 0.0 {
            std::cmp::Ordering::Less
        } else if c > 0.0 {
            std::cmp::Ordering::Greater
        } else {
            std::cmp::Ordering::Equal
        }
    });
    let joined: Vec<&str> = found.iter().map(|(id, _)| id.as_str()).collect();
    Ok(Value::Str(joined.join(".")))
}
