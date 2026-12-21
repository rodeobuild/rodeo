//! The shape hits of a click (module 69, op 6900 hits), step for step with ../src/hitShapes.ts, which keeps the TypeScript
//! body (hitsTs). hittest.ts's hitsShape asks, per candidate object of a click: is the point within `tol` of the shape's
//! polyline, or, for a closed filled shape with more than two points, inside it. The editor packs every candidate's points
//! once per click and reads the answers back in one call.
//!
//! Input: [px, py, tol], then one record per candidate in order: flags (closed + 2 x filled, 0 to 3), n (the number of
//! points), then the n points' x, y. Output: one number per record, 1 where the shape is hit, else 0.
//!
//! Math.hypot (two arguments) through js::hypot2, Math.min through js::min, the segment clamp as geom.ts's clamp, and the
//! point-in-ring test as geom.ts's pointInPolygonTs, on the flat coordinates (no per-point objects).

use rodeo_format::js;
use rodeo_format::Value;

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        0 => hits(input),
        _ => Err(format!("no operation {}", 6900 + own)),
    }
}

fn clamp(v: f64, lo: f64, hi: f64) -> f64 {
    if v < lo {
        lo
    } else if v > hi {
        hi
    } else {
        v
    }
}

/// distToSegment: the distance from (px, py) to the segment from a to b.
fn dist_to_segment(px: f64, py: f64, ax: f64, ay: f64, bx: f64, by: f64) -> f64 {
    let vx = bx - ax;
    let vy = by - ay;
    let len2 = vx * vx + vy * vy;
    let t = if len2 > 0.0 { clamp(((px - ax) * vx + (py - ay) * vy) / len2, 0.0, 1.0) } else { 0.0 };
    js::hypot2(ax + vx * t - px, ay + vy * t - py)
}

/// distToPolyline on flat points c (x0, y0, x1, y1, ...); `closed` adds the segment back to the first point.
fn dist_to_polyline(px: f64, py: f64, c: &[f64], closed: bool) -> f64 {
    let n = c.len() / 2;
    if n == 0 {
        return f64::INFINITY;
    }
    if n == 1 {
        return js::hypot2(px - c[0], py - c[1]);
    }
    let mut best = f64::INFINITY;
    for i in 0..n - 1 {
        best = js::min(best, dist_to_segment(px, py, c[2 * i], c[2 * i + 1], c[2 * i + 2], c[2 * i + 3]));
    }
    if closed {
        best = js::min(best, dist_to_segment(px, py, c[2 * (n - 1)], c[2 * (n - 1) + 1], c[0], c[1]));
    }
    best
}

/// pointInPolygonTs on flat points c: the even-odd crossing count, with j one behind i as in the TypeScript loop.
fn point_in_polygon(px: f64, py: f64, c: &[f64]) -> bool {
    let n = c.len() / 2;
    let mut inside = false;
    let mut j = n.wrapping_sub(1);
    for i in 0..n {
        let (ax, ay) = (c[2 * i], c[2 * i + 1]);
        let (bx, by) = (c[2 * j], c[2 * j + 1]);
        if (ay > py) != (by > py) && px < ((bx - ax) * (py - ay)) / (by - ay) + ax {
            inside = !inside;
        }
        j = i;
    }
    inside
}

fn hits(input: &Value) -> Result<Value, String> {
    let v = input.nums().ok_or("the hit records are numbers")?;
    if v.len() < 3 {
        return Err(rodeo_format::wasm::to_typescript("the hit records do not line up"));
    }
    let (px, py, tol) = (v[0], v[1], v[2]);
    let mut out: Vec<f64> = Vec::new();
    let mut i = 3;
    while i < v.len() {
        if i + 2 > v.len() {
            return Err(rodeo_format::wasm::to_typescript("the hit records do not line up"));
        }
        let flags = v[i] as usize;
        let n = v[i + 1] as usize;
        let start = i + 2;
        let end = start + 2 * n;
        if end > v.len() {
            return Err(rodeo_format::wasm::to_typescript("the hit records do not line up"));
        }
        let c = &v[start..end];
        let closed = flags & 1 == 1;
        let filled = flags & 2 == 2;
        let hit = dist_to_polyline(px, py, c, closed) <= tol || (closed && filled && n > 2 && point_in_polygon(px, py, c));
        out.push(if hit { 1.0 } else { 0.0 });
        i = end;
    }
    Ok(Value::F64s(out))
}
