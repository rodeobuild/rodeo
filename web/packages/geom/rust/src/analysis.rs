//! analysisShapes.ts in Rust (ops 701 to 706): how near two things come (closest), where two meshes cross
//! (meshCrossing), where curves meet and pass through faces (curvesMeet, curveCrossings), and how a curve or a
//! surface bends at a point (curveBend, surfaceBend). They run on every pointer move, so each is one call.
//! Each port runs the TypeScript's operations in the same order, so its values are the same to the bit.
//! Non-finite input goes back to the TypeScript (to_typescript).

use crate::extract::{joined, Curve};
use crate::pack::{add, box_of, boxes_meet, cross, crossing_of, dot, length, nearest_on_triangle, scale, sub, triangles_of, unit, Tri, V3};
use crate::solid::stitched;
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Key, Value};
use std::collections::HashSet;

/// how far apart two faces' normals can be and still count as one smooth surface: cos(20°)
fn smooth() -> f64 {
    js::cos((20.0 * std::f64::consts::PI) / 180.0)
}
const FLAT: f64 = 1e-3;
const FLAT_BESIDE: f64 = 0.02;

type Segment = (V3, V3);

/// A thing: a point, a curve (its points and whether it closes), or a mesh (its flat corners).
enum Thing {
    Point(V3),
    Curve { points: Vec<V3>, closed: bool },
    Mesh(Vec<f64>),
}

struct Parts {
    segments: Vec<Segment>,
    points: Vec<V3>,
    tris: Vec<Tri>,
}

fn parts_of(thing: &Thing) -> Result<Parts, String> {
    match thing {
        Thing::Point(p) => Ok(Parts { segments: vec![(*p, *p)], points: vec![*p], tris: Vec::new() }),
        Thing::Curve { points, closed } => {
            let n = points.len();
            let count = if *closed { n } else { n.saturating_sub(1) };
            let segments = (0..count).map(|i| (points[i], points[(i + 1) % n])).collect();
            Ok(Parts { segments, points: points.clone(), tris: Vec::new() })
        }
        Thing::Mesh(flat) => {
            let (_, pts, tris) = stitched(flat)?;
            let mut seen: HashSet<(usize, usize)> = HashSet::new();
            let mut segments = Vec::new();
            for t in &tris {
                for k in 0..3 {
                    let (p, q) = (t[k], t[(k + 1) % 3]);
                    let key = if p < q { (p, q) } else { (q, p) };
                    if !seen.insert(key) {
                        continue;
                    }
                    segments.push((pts[p], pts[q]));
                }
            }
            Ok(Parts { segments, points: pts, tris: triangles_of(flat) })
        }
    }
}

/// The nearest points of two straight pieces (a piece may be a single point).
fn nearest_of_segments(a: Segment, b: Segment) -> (V3, V3) {
    let (d1, d2, r) = (sub(a.1, a.0), sub(b.1, b.0), sub(a.0, b.0));
    let (aa, ee, f) = (dot(d1, d1), dot(d2, d2), dot(d2, r));
    let clamp = |v: f64| js::min(1.0, js::max(0.0, v));
    let (mut s, mut t) = (0.0f64, 0.0f64);
    if aa <= 1e-12 && ee <= 1e-12 {
        return (a.0, b.0);
    }
    if aa <= 1e-12 {
        t = clamp(f / ee);
    } else {
        let c = dot(d1, r);
        if ee <= 1e-12 {
            s = clamp(-c / aa);
        } else {
            let bb = dot(d1, d2);
            let denom = aa * ee - bb * bb;
            s = if denom > 1e-12 { clamp((bb * f - c * ee) / denom) } else { 0.0 };
            t = (bb * s + f) / ee;
            if t < 0.0 {
                t = 0.0;
                s = clamp(-c / aa);
            } else if t > 1.0 {
                t = 1.0;
                s = clamp((bb - c) / aa);
            }
        }
    }
    (add(a.0, scale(d1, s)), add(b.0, scale(d2, t)))
}

fn box_gap(a: &[f64; 6], b: &[f64; 6]) -> f64 {
    let x = js::max_of(&[0.0, a[0] - b[3], b[0] - a[3]]);
    let y = js::max_of(&[0.0, a[1] - b[4], b[1] - a[4]]);
    let z = js::max_of(&[0.0, a[2] - b[5], b[2] - a[5]]);
    js::hypot3(x, y, z)
}

/// The size of what a thing spans: its points' box, at least 1 (the TypeScript's sizeOf).
fn size_of(thing: &Thing) -> Result<f64, String> {
    let points = parts_of(thing)?.points;
    let b = box_of(&points);
    Ok(js::max_of(&[b[3] - b[0], b[4] - b[1], b[5] - b[2], 1.0]))
}

/// The points given, once each, in order (onceEach).
fn once_each(points: &[V3], tol: f64) -> Vec<V3> {
    let mut out: Vec<V3> = Vec::new();
    for &p in points {
        if !out.iter().any(|&q| length(sub(p, q)) <= tol) {
            out.push(p);
        }
    }
    out
}

fn finite(values: &[f64]) -> bool {
    values.iter().all(|v| v.is_finite())
}

/// closest(first, second): the distance, and the nearest point on each. Best-so-far, first offer wins a tie.
pub fn closest(first: &Thing, second: &Thing) -> Result<(f64, V3, V3), String> {
    let (a, b) = (parts_of(first)?, parts_of(second)?);
    let mut best: (f64, V3, V3) = (f64::INFINITY, [0.0; 3], [0.0; 3]);
    let offer = |best: &mut (f64, V3, V3), p: V3, q: V3| {
        let distance = length(sub(p, q));
        if distance < best.0 {
            *best = (distance, p, q);
        }
    };
    let boxed_a: Vec<(Tri, [f64; 6])> = a.tris.iter().map(|t| (*t, box_of(&t[..]))).collect();
    let boxed_b: Vec<(Tri, [f64; 6])> = b.tris.iter().map(|t| (*t, box_of(&t[..]))).collect();
    // each point against the other's faces
    for &p in &a.points {
        let bx = [p[0], p[1], p[2], p[0], p[1], p[2]];
        for (t, tb) in &boxed_b {
            if box_gap(&bx, tb) < best.0 {
                offer(&mut best, p, nearest_on_triangle(p, t));
            }
        }
    }
    for &p in &b.points {
        let bx = [p[0], p[1], p[2], p[0], p[1], p[2]];
        for (t, ta) in &boxed_a {
            if box_gap(&bx, ta) < best.0 {
                offer(&mut best, nearest_on_triangle(p, t), p);
            }
        }
    }
    // each piece against the other's
    let segs_b: Vec<(Segment, [f64; 6])> = b.segments.iter().map(|&s| (s, box_of(&[s.0, s.1]))).collect();
    for &s in &a.segments {
        let bx = box_of(&[s.0, s.1]);
        for (o, ob) in &segs_b {
            if box_gap(&bx, ob) >= best.0 {
                continue;
            }
            let (p, q) = nearest_of_segments(s, *o);
            offer(&mut best, p, q);
        }
    }
    Ok(best)
}

/// meshCrossing(a, b): where two meshes cross, as curves; none when they don't.
pub fn mesh_crossing(a: &[f64], b: &[f64]) -> Result<Vec<Curve>, String> {
    let (ta, tb) = (triangles_of(a), triangles_of(b));
    let size = js::max(size_of(&Thing::Mesh(a.to_vec()))?, size_of(&Thing::Mesh(b.to_vec()))?);
    let tol = size * 1e-7;
    let mut segments: Vec<Segment> = Vec::new();
    for p in &ta {
        for q in &tb {
            if !boxes_meet(p, q, tol) {
                continue;
            }
            if let Some(hit) = crossing_of(p, q, tol) {
                if length(sub(hit.0, hit.1)) > tol {
                    segments.push(hit);
                }
            }
        }
    }
    Ok(joined(&segments, size))
}

/// curvesMeet(a, b): where two things' pieces touch, the points once each.
pub fn curves_meet(a: &Thing, b: &Thing) -> Result<Vec<V3>, String> {
    let tol = js::max(size_of(a)?, size_of(b)?) * 1e-7;
    let mut out = Vec::new();
    let others = parts_of(b)?.segments;
    for s in parts_of(a)?.segments {
        for &o in &others {
            let (p, q) = nearest_of_segments(s, o);
            if length(sub(p, q)) <= tol {
                out.push(p);
            }
        }
    }
    Ok(once_each(&out, tol * 10.0))
}

/// curveCrossings(curve, triangles): where a curve passes through a mesh's faces.
pub fn curve_crossings(curve: &Thing, tris: &[f64]) -> Result<Vec<V3>, String> {
    let segments = parts_of(curve)?.segments;
    let list = triangles_of(tris);
    let mut out: Vec<V3> = Vec::new();
    for &(p, q) in &segments {
        let dir = sub(q, p);
        for t in &list {
            let (e1, e2) = (sub(t[1], t[0]), sub(t[2], t[0]));
            let h = cross(dir, e2);
            let det = dot(e1, h);
            if det.abs() < 1e-12 {
                continue;
            }
            let s = sub(p, t[0]);
            let u = dot(s, h) / det;
            if u < 0.0 || u > 1.0 {
                continue;
            }
            let o = cross(s, e1);
            let v = dot(dir, o) / det;
            if v < 0.0 || u + v > 1.0 {
                continue;
            }
            let w = dot(e2, o) / det;
            if w >= 0.0 && w <= 1.0 {
                out.push(add(p, scale(dir, w)));
            }
        }
    }
    // through a line two faces share, it meets both
    let tol = js::max(size_of(curve)?, size_of(&Thing::Mesh(tris.to_vec()))?) * 1e-6;
    Ok(once_each(&out, tol))
}

/// The bend of a polyline near a point on it: the point, tangent, and the circle through the points about it
/// (radius, centre, axis) when the curve bends there. Each None-able part is flagged, as the TypeScript's nulls.
pub struct CurveBend {
    pub point: V3,
    pub tangent: V3,
    pub circle: Option<(f64, V3, V3)>,
}

pub fn curve_bend(points: &[V3], closed: bool, at: V3) -> Result<CurveBend, String> {
    let n = points.len();
    if n == 0 {
        return Err(to_typescript("a curve with no points"));
    }
    let mut best = 0usize;
    let mut best_d = f64::INFINITY;
    let mut nearest = at;
    let count = if closed { n } else { n - 1 };
    for i in 0..count {
        let (p, q) = nearest_of_segments((at, at), (points[i], points[(i + 1) % n]));
        let d = length(sub(p, q));
        if d < best_d {
            best_d = d;
            best = i;
            nearest = q;
        }
    }
    let tangent = unit(sub(points[(best + 1) % n], points[best]));
    // the corner nearest the point, with one each side
    let near = if length(sub(nearest, points[best])) <= length(sub(nearest, points[(best + 1) % n])) { best } else { (best + 1) % n };
    let middle = if closed {
        near as i64
    } else {
        let n2 = n as i64 - 2;
        n2.min(1i64.max(near as i64))
    };
    if n < 3 {
        return Ok(CurveBend { point: nearest, tangent, circle: None });
    }
    let nn_ = n as i64;
    let m = middle;
    let ia = (m + nn_ - 1) % nn_;
    let ib = m % nn_;
    let ic = (m + 1) % nn_;
    let (a, b, c) = (points[ia as usize], points[ib as usize], points[ic as usize]);
    let (u, v) = (sub(a, b), sub(c, b));
    let normal = cross(u, v);
    let nn = dot(normal, normal);
    let span = js::max(length(u), length(v));
    let q = span * span * 1e-5;
    if nn <= q * q {
        return Ok(CurveBend { point: nearest, tangent, circle: None });
    }
    let centre = add(b, scale(add(scale(cross(v, normal), dot(u, u)), scale(cross(normal, u), dot(v, v))), 1.0 / (2.0 * nn)));
    let radius = length(sub(b, centre));
    // through the point on the curve itself, so it touches where the pointer is
    let to_centre = unit(sub(centre, nearest));
    Ok(CurveBend { point: nearest, tangent, circle: Some((radius, add(nearest, scale(to_centre, radius)), unit(normal))) })
}

/// The two ways a surface bends at a point: curvature, the way across it, and the circle (radius, centre) when
/// it bends there.
pub struct PrincipalBend {
    pub curvature: f64,
    pub along: V3,
    pub circle: Option<(f64, V3)>,
}

pub struct SurfaceBend {
    pub point: V3,
    pub normal: V3,
    pub bends: [PrincipalBend; 2],
}

/// surfaceBend(points, triangles, normals, size, point, clickNormal): the same as the TypeScript's surfaceBend,
/// with the surface's data (surfaceData) passed in. Ordered sets stay ordered, as the TypeScript's Sets do.
pub fn surface_bend(points: &[V3], triangles: &[[usize; 3]], normals: &[V3], size: f64, point: V3, click: V3) -> Result<SurfaceBend, String> {
    if triangles.is_empty() {
        return Err(to_typescript("a surface with no faces"));
    }
    let smooth = smooth();
    let mut start = 0usize;
    let mut best_d = f64::INFINITY;
    let mut best_align = -1.0f64;
    // nearest the point; where it's on a line two faces share, the one facing as the click did
    for (i, t) in triangles.iter().enumerate() {
        let d = length(sub(nearest_on_triangle(point, &[points[t[0]], points[t[1]], points[t[2]]]), point));
        let align = dot(normals[i], click).abs();
        if d < best_d - size * 1e-6 || (d <= best_d + size * 1e-6 && align > best_align) {
            start = i;
            best_d = d;
            best_align = align;
        }
    }
    // the faces round it, across smooth folds only: those touching its corners, then those touching theirs
    let flip = if dot(normals[start], click) < 0.0 { -1.0 } else { 1.0 };
    let mut at_point: Vec<Vec<usize>> = vec![Vec::new(); points.len()];
    for (i, t) in triangles.iter().enumerate() {
        for &v in t {
            at_point[v].push(i);
        }
    }
    let grown = |from: &[usize]| -> Vec<usize> {
        let mut out = from.to_vec();
        let mut seen: HashSet<usize> = from.iter().copied().collect();
        for &i in from {
            for &v in &triangles[i] {
                for &o in &at_point[v] {
                    if dot(normals[o], normals[i]).abs() > smooth && seen.insert(o) {
                        out.push(o);
                    }
                }
            }
        }
        out
    };
    let ring = grown(&[start]);
    let round = grown(&ring);
    // the surface's normal at each point: its faces', weighted by the angle each has there
    let mut facing: std::collections::HashMap<usize, V3> = std::collections::HashMap::new();
    for &i in &round {
        let t = triangles[i];
        let n = scale(normals[i], if dot(normals[i], normals[start]) < 0.0 { -flip } else { flip });
        for k in 0..3 {
            let (u, v) = (sub(points[t[(k + 1) % 3]], points[t[k]]), sub(points[t[(k + 2) % 3]], points[t[k]]));
            let prev = facing.get(&t[k]).copied().unwrap_or([0.0, 0.0, 0.0]);
            facing.insert(t[k], add(prev, scale(n, js::atan2(length(cross(u, v)), dot(u, v)))));
        }
    }
    let normal_at = |v: usize| -> V3 { unit(facing.get(&v).copied().unwrap_or_else(|| scale(normals[start], flip))) };
    // and where the click is, from its face's corners
    let t = triangles[start];
    let (ta, tb, tc) = (points[t[0]], points[t[1]], points[t[2]]);
    let (e0, e1v, ep) = (sub(tb, ta), sub(tc, ta), sub(point, ta));
    let (d00, d01, d11, d20, d21) = (dot(e0, e0), dot(e0, e1v), dot(e1v, e1v), dot(ep, e0), dot(ep, e1v));
    let mut area = d00 * d11 - d01 * d01;
    if area == 0.0 || area.is_nan() {
        area = 1.0;
    }
    let wb = (d11 * d20 - d01 * d21) / area;
    let wc = (d00 * d21 - d01 * d20) / area;
    let (na, nb, nc) = (normal_at(t[0]), normal_at(t[1]), normal_at(t[2]));
    let normal = unit(add(add(scale(na, 1.0 - wb - wc), scale(nb, wb)), scale(nc, wc)));
    let across = if normal[2].abs() < 0.9 { [0.0, 0.0, 1.0] } else { [1.0, 0.0, 0.0] };
    let e1 = unit(cross(normal, across));
    let e2 = cross(normal, e1);
    // the least squares fit of a symmetric map from moves across the surface to turns of its normal
    let (mut a11, mut a12, mut a22, mut a23, mut a33) = (0.0f64, 0.0f64, 0.0f64, 0.0f64, 0.0f64);
    let (mut b1, mut b2, mut b3) = (0.0f64, 0.0f64, 0.0f64);
    let mut corners: Vec<usize> = Vec::new();
    let mut corner_seen: HashSet<usize> = HashSet::new();
    for &i in &ring {
        for &v in &triangles[i] {
            if corner_seen.insert(v) {
                corners.push(v);
            }
        }
    }
    for &c in &corners {
        let dp = sub(points[c], point);
        let dn = sub(normal_at(c), normal);
        let (x, y) = (dot(dp, e1), dot(dp, e2));
        let (u, v) = (dot(dn, e1), dot(dn, e2));
        a11 += x * x;
        a12 += x * y;
        a22 += x * x + y * y;
        a23 += x * y;
        a33 += y * y;
        b1 += u * x;
        b2 += u * y + v * x;
        b3 += v * y;
    }
    // by Cramer's rule; too few faces round it to tell reads as flat
    let det = a11 * (a22 * a33 - a23 * a23) - a12 * (a12 * a33);
    let (mut s11, mut s12, mut s22) = (0.0f64, 0.0f64, 0.0f64);
    if det.abs() > 1e-9 {
        s11 = (b1 * (a22 * a33 - a23 * a23) - a12 * (b2 * a33 - a23 * b3)) / det;
        s12 = (a11 * (b2 * a33 - a23 * b3) - b1 * (a12 * a33)) / det;
        s22 = (a11 * (a22 * b3 - b2 * a23) - a12 * (a12 * b3) + b1 * (a12 * a23)) / det;
    }
    // its two axes
    let mean = (s11 + s22) / 2.0;
    let diff = js::hypot(&[(s11 - s22) / 2.0, s12]);
    let (k1, k2) = (mean + diff, mean - diff);
    let angle = 0.5 * js::atan2(2.0 * s12, s11 - s22);
    let d1 = unit(add(scale(e1, js::cos(angle)), scale(e2, js::sin(angle))));
    let d2 = cross(normal, d1);
    let bend = |curvature: f64, along: V3| -> PrincipalBend {
        if curvature.abs() * size < FLAT || curvature.abs() < FLAT_BESIDE * js::max(k1.abs(), k2.abs()) {
            return PrincipalBend { curvature: 0.0, along, circle: None };
        }
        PrincipalBend { curvature, along, circle: Some((1.0 / curvature.abs(), add(point, scale(normal, -1.0 / curvature)))) }
    };
    let bends = if k1.abs() >= k2.abs() {
        [bend(k1, d1), bend(k2, d2)]
    } else {
        [bend(k2, d2), bend(k1, d1)]
    };
    Ok(SurfaceBend { point, normal, bends })
}

/// The flat list of points (3 numbers each) as points.
fn points_of(flat: &[f64]) -> Vec<V3> {
    flat.chunks_exact(3).map(|c| [c[0], c[1], c[2]]).collect()
}

fn flat_of(points: &[V3]) -> Vec<f64> {
    points.iter().flat_map(|p| p.iter().copied()).collect()
}

/// A thing from its wire form: the kind (0 point, 1 curve, 2 mesh), its flat numbers and whether a curve closes.
fn read_thing(kind: &Value, flat: &Value, closed: &Value) -> Result<Thing, String> {
    let flat = match flat {
        Value::F64s(f) => f.clone(),
        _ => return Err("a thing's numbers must be a Float64Array".into()),
    };
    let closed = matches!(closed, Value::Num(x) if *x == 1.0);
    let kind = match kind {
        Value::Num(k) => *k,
        _ => return Err("a thing's kind must be a number".into()),
    };
    if !finite(&flat) {
        return Err(to_typescript("a number that is not finite"));
    }
    match kind as u32 {
        0 => {
            if flat.len() != 3 {
                return Err("a point is 3 numbers".into());
            }
            Ok(Thing::Point([flat[0], flat[1], flat[2]]))
        }
        1 => Ok(Thing::Curve { points: points_of(&flat), closed }),
        _ => Ok(Thing::Mesh(flat)),
    }
}

fn f64s(input: &Value, i: usize, what: &str) -> Result<Vec<f64>, String> {
    match input.at(i) {
        Value::F64s(f) => Ok(f.clone()),
        _ => Err(format!("{what} must be a Float64Array")),
    }
}

fn num(input: &Value, i: usize, what: &str) -> Result<f64, String> {
    match input.at(i) {
        Value::Num(v) => Ok(*v),
        _ => Err(format!("{what} must be a number")),
    }
}

pub fn call(own: u32, input: Value) -> Result<Value, String> {
    match own {
        1 => {
            // 701 closest(kind a, flat a, closed a, kind b, flat b, closed b): [distance, a, b]
            let first = read_thing(input.at(0), input.at(1), input.at(2))?;
            let second = read_thing(input.at(3), input.at(4), input.at(5))?;
            let (d, a, b) = closest(&first, &second)?;
            let mut out = vec![d];
            out.extend_from_slice(&a);
            out.extend_from_slice(&b);
            Ok(Value::Nums(out))
        }
        2 => {
            // 702 meshCrossing(flat a, flat b): an array of curves, each [closed (1 or 0), points flat]
            let a = f64s(&input, 0, "the first mesh")?;
            let b = f64s(&input, 1, "the second mesh")?;
            if !finite(&a) || !finite(&b) {
                return Err(to_typescript("a coordinate that is not finite"));
            }
            let curves = mesh_crossing(&a, &b)?;
            Ok(Value::Arr(curves.iter().map(|c| Value::Nums(std::iter::once(if c.closed { 1.0 } else { 0.0 }).chain(flat_of(&c.points)).collect())).collect()))
        }
        3 => {
            // 703 curvesMeet(kind a, flat a, closed a, kind b, flat b, closed b): the points, flat
            let a = read_thing(input.at(0), input.at(1), input.at(2))?;
            let b = read_thing(input.at(3), input.at(4), input.at(5))?;
            Ok(Value::Nums(flat_of(&curves_meet(&a, &b)?)))
        }
        4 => {
            // 704 curveCrossings(kind, flat, closed, flat triangles): the points, flat
            let curve = read_thing(input.at(0), input.at(1), input.at(2))?;
            let tris = f64s(&input, 3, "the triangles")?;
            if !finite(&tris) {
                return Err(to_typescript("a coordinate that is not finite"));
            }
            Ok(Value::Nums(flat_of(&curve_crossings(&curve, &tris)?)))
        }
        5 => {
            // 705 curveBend(flat points, closed, point): [point 3, tangent 3, has circle, radius, centre 3, axis 3]
            let flat = f64s(&input, 0, "the points")?;
            let closed = matches!(input.at(1), Value::Num(x) if *x == 1.0);
            let at = f64s(&input, 2, "the point")?;
            if at.len() != 3 || !finite(&flat) || !finite(&at) {
                return Err(to_typescript("a point or curve that is not finite"));
            }
            let bend = curve_bend(&points_of(&flat), closed, [at[0], at[1], at[2]])?;
            let mut out = Vec::with_capacity(13);
            out.extend_from_slice(&bend.point);
            out.extend_from_slice(&bend.tangent);
            match bend.circle {
                Some((r, c, axis)) => {
                    out.push(1.0);
                    out.push(r);
                    out.extend_from_slice(&c);
                    out.extend_from_slice(&axis);
                }
                None => {
                    out.push(0.0);
                    out.extend_from_slice(&[0.0; 7]);
                }
            }
            Ok(Value::Nums(out))
        }
        6 => {
            // 706 surfaceBend(flat points, flat triangles, flat normals, size, point, click): the point, the normal,
            // then each of the two bends: curvature, along 3, has circle, radius, centre 3 (24 numbers)
            let pts = f64s(&input, 0, "the points")?;
            let tris = f64s(&input, 1, "the triangles")?;
            let normals = f64s(&input, 2, "the normals")?;
            let size = num(&input, 3, "the size")?;
            let point = f64s(&input, 4, "the point")?;
            let click = f64s(&input, 5, "the click normal")?;
            if !finite(&pts) || !finite(&normals) || !finite(&point) || !finite(&click) || !size.is_finite() {
                return Err(to_typescript("a number that is not finite"));
            }
            let triangles: Vec<[usize; 3]> = tris.chunks_exact(3).map(|c| [c[0] as usize, c[1] as usize, c[2] as usize]).collect();
            let r = surface_bend(&points_of(&pts), &triangles, &points_of(&normals), size, [point[0], point[1], point[2]], [click[0], click[1], click[2]])?;
            let mut out = Vec::with_capacity(24);
            out.extend_from_slice(&r.point);
            out.extend_from_slice(&r.normal);
            for b in &r.bends {
                out.push(b.curvature);
                out.extend_from_slice(&b.along);
                match b.circle {
                    Some((radius, c)) => {
                        out.push(1.0);
                        out.push(radius);
                        out.extend_from_slice(&c);
                    }
                    None => {
                        out.push(0.0);
                        out.extend_from_slice(&[0.0; 4]);
                    }
                }
            }
            Ok(Value::Nums(out))
        }
        7 => {
            // 707 circlePoints(centre, radius, axis, n): the circle's n points, x y z each, flat (circlePoints in TypeScript)
            let c = f64s(&input, 0, "the centre")?;
            let radius = num(&input, 1, "the radius")?;
            let a = f64s(&input, 2, "the axis")?;
            let n = num(&input, 3, "the step count")?;
            if !finite(&c) || !finite(&a) || !radius.is_finite() || !n.is_finite() || n < 0.0 {
                return Err(to_typescript("a number that is not finite"));
            }
            let centre: V3 = [c[0], c[1], c[2]];
            let axis: V3 = [a[0], a[1], a[2]];
            let u = unit(cross(axis, if axis[2].abs() < 0.9 { [0.0, 0.0, 1.0] } else { [1.0, 0.0, 0.0] }));
            let v = cross(axis, u);
            let steps = n as usize;
            let mut out: Vec<f64> = Vec::with_capacity(3 * steps);
            for i in 0..steps {
                let t = (2.0 * std::f64::consts::PI * (i as f64)) / n;
                let p = add(centre, add(scale(u, radius * js::cos(t)), scale(v, radius * js::sin(t))));
                out.extend_from_slice(&p);
            }
            Ok(Value::Nums(out))
        }
        8 => {
            // 708 surfaceData(flat triangles): the welded points, the triangles on them, each face's normal, the triangles
            // at each point (flat, with a count per point), and the size. Output { points, triangles, normals, atPoint,
            // counts, size } (surfaceDataTs in analysisShapes.ts).
            let tris = f64s(&input, 0, "the triangles")?;
            let (_tol, points, triangles) = stitched(&tris)?;
            let mut at_point: Vec<Vec<f64>> = vec![Vec::new(); points.len()];
            let mut normals: Vec<f64> = Vec::with_capacity(3 * triangles.len());
            for (i, t) in triangles.iter().enumerate() {
                for &v in t {
                    at_point[v].push(i as f64);
                }
                let n = unit(cross(sub(points[t[1]], points[t[0]]), sub(points[t[2]], points[t[0]])));
                normals.extend_from_slice(&n);
            }
            let counts: Vec<f64> = at_point.iter().map(|l| l.len() as f64).collect();
            let flat_points: Vec<f64> = points.iter().flat_map(|p| *p).collect();
            let flat_triangles: Vec<f64> = triangles.iter().flat_map(|t| [t[0] as f64, t[1] as f64, t[2] as f64]).collect();
            let flat_at: Vec<f64> = at_point.into_iter().flatten().collect();
            let b = box_of(&points);
            let size = js::max_of(&[b[3] - b[0], b[4] - b[1], b[5] - b[2], 1.0]);
            Ok(Value::Obj(vec![
                (Key::from("points"), Value::Nums(flat_points)),
                (Key::from("triangles"), Value::Nums(flat_triangles)),
                (Key::from("normals"), Value::Nums(normals)),
                (Key::from("atPoint"), Value::Nums(flat_at)),
                (Key::from("counts"), Value::Nums(counts)),
                (Key::from("size"), Value::Num(size)),
            ]))
        }
        // 751 and 752: meshSolid.ts (mesh_solid.rs), in the same module's numbers
        51 | 52 => crate::mesh_solid::call(own, input),
        _ => Err(format!("no analysisShapes operation {own}")),
    }
}
