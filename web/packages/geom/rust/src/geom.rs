//! geom.ts's whole-polyline functions, step for step (the same float operations in the same order as the TypeScript's
//! `*Ts` bodies): op 101 distToPolyline, 102 pointInPolygon, 103 signedArea, 104 nearestSegment, 105 offsetSide,
//! 106 offsetPolyline. The points come in as a flat [x0, y0, x1, y1, …] (Float64Array); offsetPolyline gives its
//! vertices back the same way. Not ported: ellipsePoints (it takes Math.cos and Math.sin, which V8 computes its own
//! way), and the scalar one-liners, which stay in TypeScript as glue.

use rodeo_format::js;
use rodeo_format::Value;

const EPS: f64 = 1e-9;

#[derive(Clone, Copy, Debug)]
pub struct P {
    pub x: f64,
    pub y: f64,
}

fn sub(a: P, b: P) -> P {
    P { x: a.x - b.x, y: a.y - b.y }
}

fn add(a: P, b: P) -> P {
    P { x: a.x + b.x, y: a.y + b.y }
}

fn scale_by(a: P, k: f64) -> P {
    P { x: a.x * k, y: a.y * k }
}

fn dot(a: P, b: P) -> f64 {
    a.x * b.x + a.y * b.y
}

fn cross(a: P, b: P) -> f64 {
    a.x * b.y - a.y * b.x
}

pub fn dist(a: P, b: P) -> f64 {
    js::hypot(&[a.x - b.x, a.y - b.y])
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

fn normalized(v: P) -> P {
    let len = js::hypot(&[v.x, v.y]);
    if len > EPS {
        scale_by(v, 1.0 / len)
    } else {
        P { x: 0.0, y: 0.0 }
    }
}

fn unit_vector(a: P, b: P) -> P {
    normalized(sub(b, a))
}

fn side_of(p: P, a: P, b: P) -> f64 {
    let len = dist(a, b);
    if len <= EPS {
        return 0.0;
    }
    let offset = cross(sub(b, a), sub(p, a)) / len;
    if offset > EPS {
        1.0
    } else if offset < -EPS {
        -1.0
    } else {
        0.0
    }
}

fn dist_to_segment(p: P, a: P, b: P) -> f64 {
    let vx = b.x - a.x;
    let vy = b.y - a.y;
    let len2 = vx * vx + vy * vy;
    let t = if len2 > 0.0 { clamp(((p.x - a.x) * vx + (p.y - a.y) * vy) / len2, 0.0, 1.0) } else { 0.0 };
    js::hypot(&[a.x + vx * t - p.x, a.y + vy * t - p.y])
}

/// Distance from p to a polyline; `closed` adds the segment back to the first point (distToPolyline).
pub fn dist_to_polyline(p: P, pts: &[P], closed: bool) -> f64 {
    if pts.is_empty() {
        return f64::INFINITY;
    }
    if pts.len() == 1 {
        return dist(p, pts[0]);
    }
    let mut best = f64::INFINITY;
    let last = pts.len() - 1;
    for i in 0..last {
        best = js::min(best, dist_to_segment(p, pts[i], pts[i + 1]));
    }
    if closed {
        best = js::min(best, dist_to_segment(p, pts[last], pts[0]));
    }
    best
}

/// Whether p is inside a ring (pointInPolygon).
pub fn point_in_polygon(p: P, pts: &[P]) -> bool {
    let mut inside = false;
    let n = pts.len();
    let mut j = n.wrapping_sub(1);
    for i in 0..n {
        let a = pts[i];
        let b = pts[j];
        if (a.y > p.y) != (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x {
            inside = !inside;
        }
        j = i;
    }
    inside
}

/// Shoelace area over two, positive when counter-clockwise (signedArea).
pub fn signed_area(pts: &[P]) -> f64 {
    let n = pts.len();
    let mut sum = 0.0;
    let mut j = n.wrapping_sub(1);
    for i in 0..n {
        sum += pts[j].x * pts[i].y - pts[i].x * pts[j].y;
        j = i;
    }
    sum / 2.0
}

/// Index of the segment nearest p, or None (nearestSegment).
pub fn nearest_segment(p: P, pts: &[P], closed: bool) -> Option<usize> {
    let n = pts.len();
    let count = if closed { n } else { n.saturating_sub(1) };
    let mut best: Option<usize> = None;
    let mut best_dist = f64::INFINITY;
    for i in 0..count {
        let d = dist_to_segment(p, pts[i], pts[(i + 1) % n]);
        if d < best_dist {
            best_dist = d;
            best = Some(i);
        }
    }
    best
}

/// The multiplier for an offset towards p (offsetSide).
pub fn offset_side(p: P, pts: &[P], closed: bool) -> f64 {
    if closed {
        let ccw = signed_area(pts) >= 0.0;
        return if point_in_polygon(p, pts) == ccw { 1.0 } else { -1.0 };
    }
    match nearest_segment(p, pts, false) {
        None => 1.0,
        Some(i) => {
            if side_of(p, pts[i], pts[i + 1]) < 0.0 {
                -1.0
            } else {
                1.0
            }
        }
    }
}

/// Intersection of the lines p + s·pd and q + t·qd, or None when they are parallel (intersectLines).
fn intersect_lines(p: P, pd: P, q: P, qd: P) -> Option<P> {
    let den = cross(pd, qd);
    let scale = js::hypot(&[pd.x, pd.y]) * js::hypot(&[qd.x, qd.y]);
    if !(den.abs() > 1e-12 * scale) {
        return None;
    }
    let s = cross(sub(q, p), qd) / den;
    Some(add(p, scale_by(pd, s)))
}

/// Offsets an open or closed polyline by d along the left normal of each edge (offsetPolyline). None when the offset
/// collapses an edge, or d is not finite.
pub fn offset_polyline(pts: &[P], closed: bool, d: f64) -> Option<Vec<P>> {
    if !d.is_finite() {
        return None;
    }
    // repeated points have no direction; a closed outline may repeat its first point at the end
    let mut src: Vec<P> = Vec::new();
    for &p in pts {
        let keep = match src.last() {
            None => true,
            Some(&last) => dist(last, p) > EPS,
        };
        if keep {
            src.push(p);
        }
    }
    if closed && src.len() > 1 && dist(src[0], src[src.len() - 1]) <= EPS {
        src.pop();
    }
    let n = src.len();
    if n < if closed { 3 } else { 2 } {
        return None;
    }
    let edges = if closed { n } else { n - 1 };
    let mut dirs: Vec<P> = Vec::with_capacity(edges);
    let mut normals: Vec<P> = Vec::with_capacity(edges);
    for e in 0..edges {
        let u = unit_vector(src[e], src[(e + 1) % n]);
        dirs.push(u);
        normals.push(P { x: -u.y, y: u.x });
    }
    // where edge e starts on its offset line
    let start = |e: usize| -> P { add(src[e], scale_by(normals[e], d)) };

    let mut out: Vec<P> = Vec::with_capacity(n);
    for i in 0..n {
        let in_edge: Option<usize> = if closed {
            Some((i + n - 1) % n)
        } else if i > 0 {
            Some(i - 1)
        } else {
            None
        };
        let out_edge: Option<usize> = if i < edges { Some(i) } else { None };
        match (in_edge, out_edge) {
            (None, Some(o)) => out.push(start(o)),
            (Some(ie), None) => out.push(add(src[i], scale_by(normals[ie], d))),
            (Some(ie), Some(oe)) => out.push(intersect_lines(start(ie), dirs[ie], start(oe), dirs[oe]).unwrap_or_else(|| start(oe))),
            (None, None) => return None,
        }
    }

    // an offset edge that turns back on itself or shrinks to nothing means the offset has collapsed
    for e in 0..edges {
        let a = out[e];
        let b = out[(e + 1) % n];
        if dist(a, b) <= EPS || dot(sub(b, a), dirs[e]) <= 0.0 {
            return None;
        }
    }
    Some(out)
}

fn read_points(v: &Value) -> Result<Vec<P>, String> {
    let f = match v {
        Value::F64s(f) => f,
        _ => return Err("the points must be a Float64Array".into()),
    };
    if f.len() % 2 != 0 {
        return Err("the points come in pairs".into());
    }
    Ok(f.chunks_exact(2).map(|c| P { x: c[0], y: c[1] }).collect())
}

fn read_point(v: &Value) -> Result<P, String> {
    let n = v.nums().ok_or("a point is two numbers")?;
    if n.len() != 2 {
        return Err("a point is two numbers".into());
    }
    Ok(P { x: n[0], y: n[1] })
}

fn nums_value(v: Vec<f64>) -> Value {
    Value::Nums(v)
}

pub fn call(own: u32, input: Value) -> Result<Value, String> {
    match own {
        1 => {
            let p = read_point(input.at(0))?;
            let pts = read_points(input.at(1))?;
            let closed = matches!(input.at(2), Value::Bool(true));
            Ok(Value::Num(dist_to_polyline(p, &pts, closed)))
        }
        2 => {
            let p = read_point(input.at(0))?;
            let pts = read_points(input.at(1))?;
            Ok(Value::Bool(point_in_polygon(p, &pts)))
        }
        3 => {
            let pts = read_points(input.at(0))?;
            Ok(Value::Num(signed_area(&pts)))
        }
        4 => {
            let p = read_point(input.at(0))?;
            let pts = read_points(input.at(1))?;
            let closed = matches!(input.at(2), Value::Bool(true));
            Ok(match nearest_segment(p, &pts, closed) {
                Some(i) => Value::Num(i as f64),
                None => Value::Null,
            })
        }
        5 => {
            let p = read_point(input.at(0))?;
            let pts = read_points(input.at(1))?;
            let closed = matches!(input.at(2), Value::Bool(true));
            Ok(Value::Num(offset_side(p, &pts, closed)))
        }
        6 => {
            let pts = read_points(input.at(0))?;
            let closed = matches!(input.at(1), Value::Bool(true));
            let d = input.at(2).as_f64().ok_or("the offset is a number")?;
            Ok(match offset_polyline(&pts, closed, d) {
                Some(out) => nums_value(out.iter().flat_map(|p| [p.x, p.y]).collect()),
                None => Value::Null,
            })
        }
        _ => Err(format!("no operation {own} in geom")),
    }
}
