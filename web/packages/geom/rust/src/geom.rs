//! geom.ts's whole-polyline functions and loops, step for step (the same float operations in the same order as the
//! TypeScript's `*Ts` bodies): op 101 distToPolyline, 102 pointInPolygon, 103 signedArea, 104 nearestSegment,
//! 105 offsetSide, 106 offsetPolyline, 107 bboxOfPoints, 108 segmentTouchesBBox, 109 ellipsePoints, 110 duplicateOffsets,
//! 111 distributeOffsets, 112 filletLines. The points come in as a flat [x0, y0, x1, y1, …] (Float64Array);
//! offsetPolyline gives its vertices back the same way. Math.sin, cos, tan and atan2 are js::sin and friends, which
//! call the engine's own functions, so they match V8 to the bit. Not ported: the scalar one-liners (clamp, unionBBox,
//! constrainAngle, snapAngle, polar, niceStep, referenceMove and the like), which stay in TypeScript as glue.

use rodeo_format::js;
use rodeo_format::Value;
use std::f64::consts::PI;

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

pub fn unit_vector(a: P, b: P) -> P {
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

pub fn dist_to_segment(p: P, a: P, b: P) -> f64 {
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
pub fn intersect_lines(p: P, pd: P, q: P, qd: P) -> Option<P> {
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

/// The bounding box of points as [x0, y0, x1, y1] (bboxOfPoints); None for no points.
pub fn bbox_of_points(pts: &[P]) -> Option<[f64; 4]> {
    if pts.is_empty() {
        return None;
    }
    let (mut x0, mut y0, mut x1, mut y1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    for p in pts {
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
    Some([x0, y0, x1, y1])
}

/// The fast lane of module 1 (op 107, bboxOfPoints): the points as a flat [x0, y0, …] list in, the box's four numbers
/// out (none for no points). The same walk as bbox_of_points, on the numbers as they are.
pub fn fast(own: u32, input: &[f64], out: &mut Vec<f64>) -> bool {
    match own {
        7 => {
            if input.len() % 2 != 0 {
                return false;
            }
            if input.is_empty() {
                return true;
            }
            let (mut x0, mut y0, mut x1, mut y1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
            for c in input.chunks_exact(2) {
                if c[0] < x0 {
                    x0 = c[0];
                }
                if c[0] > x1 {
                    x1 = c[0];
                }
                if c[1] < y0 {
                    y0 = c[1];
                }
                if c[1] > y1 {
                    y1 = c[1];
                }
            }
            out.extend_from_slice(&[x0, y0, x1, y1]);
            true
        }
        _ => false,
    }
}

/// Whether segment a-b touches the box [x0, y0, x1, y1] (segmentTouchesBBox, Liang-Barsky clipping).
pub fn segment_touches_bbox(a: P, b: P, bx: [f64; 4]) -> bool {
    let mut t0 = 0.0;
    let mut t1 = 1.0;
    let dx = b.x - a.x;
    let dy = b.y - a.y;
    let pairs = [(-dx, a.x - bx[0]), (dx, bx[2] - a.x), (-dy, a.y - bx[1]), (dy, bx[3] - a.y)];
    for (p, q) in pairs {
        if p == 0.0 {
            if q < 0.0 {
                return false;
            }
        } else {
            let t = q / p;
            if p < 0.0 {
                t0 = js::max(t0, t);
            } else {
                t1 = js::min(t1, t);
            }
            if t0 > t1 {
                return false;
            }
        }
    }
    true
}

/// Points on an ellipse arc as a flat list (ellipsePoints): angles in degrees, from `start` through `sweep`, in
/// `steps` steps. None when steps is not finite (the TypeScript loops as it does).
pub fn ellipse_points(c: P, rx: f64, ry: f64, start_deg: f64, sweep_deg: f64, steps: f64) -> Option<Vec<f64>> {
    if !steps.is_finite() {
        return None;
    }
    let a0 = (start_deg * PI) / 180.0;
    let total = (sweep_deg * PI) / 180.0;
    let mut out = Vec::new();
    let mut i = 0.0;
    while i <= steps {
        let t = a0 + (total * i) / steps;
        out.push(c.x + rx * js::cos(t));
        out.push(c.y + ry * js::sin(t));
        i += 1.0;
    }
    Some(out)
}

/// The number of items Array.from({ length: n }) makes; None when n is not finite.
fn array_len(n: f64) -> Option<usize> {
    if !n.is_finite() {
        return None;
    }
    Some(if n >= 1.0 { n.trunc() as usize } else { 0 })
}

/// duplicateOffsets: the vector of each copy, 1x to nx the vector (flat x, y pairs).
pub fn duplicate_offsets(dx: f64, dy: f64, n: f64) -> Option<Vec<f64>> {
    let count = array_len(n)?;
    let mut out = Vec::with_capacity(count * 2);
    for i in 0..count {
        let k = (i + 1) as f64;
        out.push(dx * k);
        out.push(dy * k);
    }
    Some(out)
}

/// distributeOffsets: n copies, the k-th at k/n of the vector, the last exactly at 1 (flat x, y pairs).
pub fn distribute_offsets(dx: f64, dy: f64, n: f64) -> Option<Vec<f64>> {
    let count = array_len(n)?;
    let mut out = Vec::with_capacity(count * 2);
    for i in 0..count {
        let k = (i + 1) as f64;
        let t = if k == n { 1.0 } else { k / n };
        out.push(dx * t);
        out.push(dy * t);
    }
    Some(out)
}

/// trimEnd: the segment trimmed to the tangent point at reach along dir from the corner (as [a, b]).
fn trim_end(a: P, b: P, corner: P, dir: P, reach: f64) -> (P, P) {
    let tangent = add(corner, scale_by(dir, reach));
    let sa = dot(sub(a, corner), dir);
    let sb = dot(sub(b, corner), dir);
    let a_is_low = sa < sb;
    let hi = if a_is_low { sb } else { sa };
    let replace_a = if hi >= reach { a_is_low } else { !a_is_low };
    if replace_a {
        (tangent, b)
    } else {
        (a, tangent)
    }
}

/// filletLines: the fillet's centre, radius, start and sweep (degrees), and both lines trimmed to the tangent points.
pub struct Fillet {
    pub centre: P,
    pub radius: f64,
    pub start: f64,
    pub sweep: f64,
    pub line1: (P, P),
    pub line2: (P, P),
}

pub fn fillet_lines(l1: (P, P), click1: P, l2: (P, P), click2: P, radius: f64) -> Option<Fillet> {
    if !(radius > 0.0) || intersect_lines(l1.0, unit_vector(l1.0, l1.1), l2.0, unit_vector(l2.0, l2.1)).is_none() {
        return None;
    }
    let u1 = unit_vector(l1.0, l1.1);
    let u2 = unit_vector(l2.0, l2.1);
    let corner = intersect_lines(l1.0, u1, l2.0, u2)?;
    let d1 = scale_by(u1, if dot(sub(click1, corner), u1) < 0.0 { -1.0 } else { 1.0 });
    let d2 = scale_by(u2, if dot(sub(click2, corner), u2) < 0.0 { -1.0 } else { 1.0 });
    let theta = js::atan2(cross(d1, d2).abs(), dot(d1, d2));
    let half = theta / 2.0;
    let bis = normalized(add(d1, d2));
    if bis.x == 0.0 && bis.y == 0.0 {
        return None;
    }
    let reach = radius / js::tan(half);
    let centre = add(corner, scale_by(bis, radius / js::sin(half)));
    let t1 = add(corner, scale_by(d1, reach));
    let t2 = add(corner, scale_by(d2, reach));
    let line1 = trim_end(l1.0, l1.1, corner, d1, reach);
    let line2 = trim_end(l2.0, l2.1, corner, d2, reach);
    if dist(line1.0, line1.1) <= EPS || dist(line2.0, line2.1) <= EPS {
        return None;
    }
    let v1 = sub(t1, centre);
    let v2 = sub(t2, centre);
    let first = if cross(v1, v2) > 0.0 { v1 } else { v2 };
    let start_deg = (js::atan2(first.y, first.x) * 180.0) / PI;
    Some(Fillet {
        centre,
        radius,
        start: ((start_deg % 360.0) + 360.0) % 360.0,
        sweep: ((PI - theta) * 180.0) / PI,
        line1,
        line2,
    })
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
        7 => {
            let pts = read_points(input.at(0))?;
            Ok(match bbox_of_points(&pts) {
                Some(b) => nums_value(b.to_vec()),
                None => Value::Null,
            })
        }
        8 => {
            let a = read_point(input.at(0))?;
            let b = read_point(input.at(1))?;
            let bx = input.at(2).nums().ok_or("the box is four numbers")?;
            if bx.len() != 4 {
                return Err("the box is four numbers".into());
            }
            Ok(Value::Bool(segment_touches_bbox(a, b, [bx[0], bx[1], bx[2], bx[3]])))
        }
        9 => {
            let c = read_point(input.at(0))?;
            let f = |i: usize| input.at(i).as_f64().ok_or("the ellipse takes numbers");
            let (rx, ry, start, sweep, steps) = (f(1)?, f(2)?, f(3)?, f(4)?, f(5)?);
            Ok(match ellipse_points(c, rx, ry, start, sweep, steps) {
                Some(out) => nums_value(out),
                None => return Err(rodeo_format::wasm::to_typescript("the steps are not finite")),
            })
        }
        10 | 11 => {
            let f = |i: usize| input.at(i).as_f64().ok_or("the offsets are numbers");
            let (dx, dy, n) = (f(0)?, f(1)?, f(2)?);
            let out = if own == 10 { duplicate_offsets(dx, dy, n) } else { distribute_offsets(dx, dy, n) };
            Ok(match out {
                Some(out) => nums_value(out),
                None => return Err(rodeo_format::wasm::to_typescript("the count is not finite")),
            })
        }
        12 => {
            let four = |i: usize| -> Result<Vec<f64>, String> {
                let n = input.at(i).nums().ok_or("a line is numbers")?;
                if n.len() != 4 {
                    return Err("a line is four numbers".into());
                }
                Ok(n)
            };
            let two = |i: usize| -> Result<P, String> { read_point(input.at(i)) };
            let l1 = four(0)?;
            let c1 = two(1)?;
            let l2 = four(2)?;
            let c2 = two(3)?;
            let radius = input.at(4).as_f64().ok_or("the radius is a number")?;
            let seg = |n: &[f64]| (P { x: n[0], y: n[1] }, P { x: n[2], y: n[3] });
            Ok(match fillet_lines(seg(&l1), c1, seg(&l2), c2, radius) {
                None => Value::Null,
                Some(fl) => nums_value(vec![
                    fl.centre.x,
                    fl.centre.y,
                    fl.radius,
                    fl.start,
                    fl.sweep,
                    fl.line1.0.x,
                    fl.line1.0.y,
                    fl.line1.1.x,
                    fl.line1.1.y,
                    fl.line2.0.x,
                    fl.line2.0.y,
                    fl.line2.1.x,
                    fl.line2.1.y,
                ]),
            })
        }
        _ => Err(format!("no operation {own} in geom")),
    }
}
