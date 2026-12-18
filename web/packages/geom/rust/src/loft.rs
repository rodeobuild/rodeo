//! loftShapes.ts's flat-polygon and loft-face loops, step for step (the same float operations in the same order as the
//! TypeScript's bodies): op 401 capTriangles, 402 loftFaces, 403 loftWires. Points come in as flat Float64Arrays of
//! x, y, z triples; the triangles and lines come back as flat number lists. Math.hypot of three numbers is
//! js::hypot3, which calls the engine's own function, so it matches V8 to the bit. Not ported in this part: the
//! loft builders (loftRings, oneRailRings, birailRings) and shareNearest, which stay in TypeScript for now.

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

type V3 = [f64; 3];

fn sub(a: V3, b: V3) -> V3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

fn add(a: V3, b: V3) -> V3 {
    [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}

fn scale(a: V3, k: f64) -> V3 {
    [a[0] * k, a[1] * k, a[2] * k]
}

fn dot(a: V3, b: V3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

fn cross(a: V3, b: V3) -> V3 {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

fn length(a: V3) -> f64 {
    js::hypot3(a[0], a[1], a[2])
}

fn unit(a: V3) -> V3 {
    let n = length(a);
    if n > 0.0 {
        scale(a, 1.0 / n)
    } else {
        [0.0, 0.0, 0.0]
    }
}

/// turning(points): the sum of each point's cross with the next, the ring's normal before it is unitised.
fn turning(points: &[V3]) -> V3 {
    let mut n: V3 = [0.0, 0.0, 0.0];
    for i in 0..points.len() {
        n = add(n, cross(points[i], points[(i + 1) % points.len()]));
    }
    n
}

/// capTriangles(ring): the ring's triangles as triples of point numbers, by cutting off ears.
pub fn cap_triangles(ring: &[V3]) -> Vec<[usize; 3]> {
    let normal = unit(turning(ring));
    let mut left: Vec<usize> = (0..ring.len()).collect();
    let mut out: Vec<[usize; 3]> = Vec::new();
    let area = |a: usize, b: usize, c: usize| -> f64 { dot(cross(sub(ring[b], ring[a]), sub(ring[c], ring[a])), normal) };
    let inside = |p: usize, a: usize, b: usize, c: usize| -> bool {
        area(a, b, p) >= -1e-9 && area(b, c, p) >= -1e-9 && area(c, a, p) >= -1e-9
    };
    let mut guard = ring.len() * ring.len() + 8;
    while left.len() > 3 && {
        let go = guard > 0;
        guard = guard.wrapping_sub(1);
        go
    } {
        let mut cut = false;
        for i in 0..left.len() {
            let n = left.len();
            let (a, b, c) = (left[(i + n - 1) % n], left[i], left[(i + 1) % n]);
            if area(a, b, c) <= 1e-9 {
                continue;
            }
            if left.iter().any(|&p| p != a && p != b && p != c && inside(p, a, b, c)) {
                continue;
            }
            out.push([a, b, c]);
            left.remove(i);
            cut = true;
            break;
        }
        if !cut {
            // a corner with no area, a point along a straight side, can go
            let n = left.len();
            let flat = (0..n).find(|&i| area(left[(i + n - 1) % n], left[i], left[(i + 1) % n]).abs() <= 1e-9);
            match flat {
                None => break,
                Some(f) => {
                    left.remove(f);
                }
            }
        }
    }
    if left.len() == 3 {
        out.push([left[0], left[1], left[2]]);
    }
    out
}

fn read_points3(v: &Value) -> Result<Vec<V3>, String> {
    let f = match v {
        Value::F64s(f) => f,
        _ => return Err("the points must be a Float64Array".into()),
    };
    if f.len() % 3 != 0 {
        return Err("the points come in triples".into());
    }
    Ok(f.chunks_exact(3).map(|c| [c[0], c[1], c[2]]).collect())
}

/// loftFaces(rings, closedRing, solid) on rings of the same count, given flat: each face's 9 numbers.
fn loft_faces(rings: &[Vec<V3>], count: usize, closed_ring: bool, solid: bool, ends: bool) -> Vec<f64> {
    let mut faces: Vec<f64> = Vec::new();
    let tri = |a: V3, b: V3, c: V3, faces: &mut Vec<f64>| {
        if length(cross(sub(b, a), sub(c, a))) > 1e-9 {
            faces.extend_from_slice(&[a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]]);
        }
    };
    let steps = if closed_ring { count } else { count.saturating_sub(1) };
    for i in 0..rings.len().saturating_sub(1) {
        let (r0, r1) = (&rings[i], &rings[i + 1]);
        for j in 0..steps {
            let k = (j + 1) % count;
            tri(r0[j], r0[k], r1[k], &mut faces);
            tri(r0[j], r1[k], r1[j], &mut faces);
        }
    }
    if solid && closed_ring && !ends {
        let first = &rings[0];
        let last = &rings[rings.len() - 1];
        for [a, b, c] in cap_triangles(first) {
            tri(first[c], first[b], first[a], &mut faces);
        }
        for [a, b, c] in cap_triangles(last) {
            tri(last[a], last[b], last[c], &mut faces);
        }
    }
    faces
}

/// loftWires(rings, closedRing): the sections and the lines along the loft, 6 numbers a line.
fn loft_wires(rings: &[Vec<V3>], count: usize, closed_ring: bool) -> Vec<f64> {
    let mut out: Vec<f64> = Vec::new();
    let steps = if closed_ring { count } else { count.saturating_sub(1) };
    for ring in rings {
        for j in 0..steps {
            let (p, q) = (ring[j], ring[(j + 1) % count]);
            out.extend_from_slice(&[p[0], p[1], p[2], q[0], q[1], q[2]]);
        }
    }
    let every = std::cmp::max(1, count / 12);
    let mut j = 0;
    while j < count {
        for i in 0..rings.len().saturating_sub(1) {
            let (p, q) = (rings[i][j], rings[i + 1][j]);
            out.extend_from_slice(&[p[0], p[1], p[2], q[0], q[1], q[2]]);
        }
        j += every;
    }
    out
}

/// The rings in one flat list: nrings, count, then the x, y, z of every point ring by ring.
fn read_rings(input: &Value) -> Result<(Vec<Vec<V3>>, usize), String> {
    let nrings = input.at(0).as_f64().ok_or("the ring count is a number")? as usize;
    let count = input.at(1).as_f64().ok_or("the point count is a number")? as usize;
    let flat = read_points3(input.at(2))?;
    if flat.len() != nrings * count {
        return Err("the rings are the wrong size".into());
    }
    Ok((flat.chunks_exact(count.max(1)).take(nrings).map(|c| c.to_vec()).collect(), count))
}

/// BETWEEN: the rings an interval gets between two sections; MAX_RING: the most points a ring is measured at
const BETWEEN: usize = 8;
const MAX_RING: f64 = 400.0;

/// A curve as the loft reads it: its points and whether it is closed
type Curve = (Vec<V3>, bool);

/// cleaned(c): the points with each repeat (within 1e-6) taken out, and the closing point of a closed curve
fn cleaned(points: &[V3], closed: bool) -> Vec<V3> {
    let mut out: Vec<V3> = Vec::new();
    for &p in points {
        if out.is_empty() || length(sub(p, out[out.len() - 1])) > 1e-6 {
            out.push(p);
        }
    }
    if closed && out.len() > 1 && length(sub(out[0], out[out.len() - 1])) <= 1e-6 {
        out.pop();
    }
    out
}

/// shares(points, closed): the share of the curve's length each vertex is at, and the whole length
fn shares(points: &[V3], closed: bool) -> (Vec<f64>, f64) {
    let mut at = vec![0.0];
    let mut run = 0.0;
    for i in 1..points.len() {
        run += length(sub(points[i], points[i - 1]));
        at.push(run);
    }
    let total = if closed { run + length(sub(points[0], points[points.len() - 1])) } else { run };
    let at = at.into_iter().map(|v| if total > 0.0 { v / total } else { 0.0 }).collect();
    (at, total)
}

/// pointAt(points, closed, at, t): the point at this share of the curve's length (needs two points or more)
fn point_at(points: &[V3], closed: bool, at: &[f64], t: f64) -> V3 {
    let n = points.len();
    let mut list: Vec<f64> = at.to_vec();
    if closed {
        list.push(1.0);
    }
    let mut i = 0;
    while i + 2 < list.len() && list[i + 1] < t {
        i += 1;
    }
    let a = points[i % n];
    let b = points[(i + 1) % n];
    let span = list[i + 1] - list[i];
    let u = if span > 0.0 { js::min(1.0, js::max(0.0, (t - list[i]) / span)) } else { 0.0 };
    add(a, scale(sub(b, a), u))
}

/// matched(curves): the curves measured at the same shares, each with as many points (a ring per share)
fn matched(curves: &[Curve]) -> Vec<Vec<V3>> {
    let data: Vec<(Vec<V3>, bool, Vec<f64>)> = curves
        .iter()
        .map(|(pts, closed)| {
            let p = cleaned(pts, *closed);
            let (at, _) = shares(&p, *closed);
            (p, *closed, at)
        })
        .collect();
    let mut all: Vec<f64> = data.iter().flat_map(|d| d.2.iter().copied()).collect();
    all.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    all.dedup();
    // shares closer than this are one, so many sections don't make a ring too long to use
    let gap = 1.0 / MAX_RING;
    let mut params: Vec<f64> = Vec::new();
    for t in all {
        if params.last().map_or(true, |&l| t - l >= gap) {
            params.push(t);
        }
    }
    if curves.iter().all(|c| !c.1) && params.last().map_or(false, |&l| l < 1.0) {
        params.push(1.0);
    }
    data.iter().map(|(p, closed, at)| params.iter().map(|&t| point_at(p, *closed, at, t)).collect()).collect()
}

/// sameWay(curves): the curves in order, each closed one running the same way round as the first
fn same_way(curves: &[Curve]) -> Vec<Curve> {
    let first = if curves[0].1 { Some(turning(&cleaned(&curves[0].0, true))) } else { None };
    curves
        .iter()
        .enumerate()
        .map(|(i, c)| match first {
            Some(f) if i > 0 && !(dot(turning(&cleaned(&c.0, c.1)), f) >= 0.0) => {
                let p = cleaned(&c.0, c.1);
                let mut q = vec![p[0]];
                q.extend(p[1..].iter().rev().copied());
                (q, true)
            }
            _ => c.clone(),
        })
        .collect()
}

/// through(p0, a, b, p3, t): a smooth point between a and b, with p0 and p3 setting how it leaves and arrives (Catmull-Rom)
fn through(p0: V3, a: V3, b: V3, p3: V3, t: f64) -> V3 {
    let mut out = [0.0; 3];
    for i in 0..3 {
        out[i] = 0.5 * (2.0 * a[i] + (b[i] - p0[i]) * t + (2.0 * p0[i] - 5.0 * a[i] + 4.0 * b[i] - p3[i]) * t * t + (3.0 * a[i] - p0[i] - 3.0 * b[i] + p3[i]) * t * t * t);
    }
    out
}

/// loftRings(curves, ruled, closed): the rings of a loft through the sections, with no rail (the TypeScript's loftRings).
/// The last ring of an open loft is the last section's; a closed loft's last ring is its first again.
pub fn loft_rings(curves: &[Curve], ruled: bool, closed: bool) -> Result<Vec<Vec<V3>>, String> {
    if curves.is_empty() || curves.iter().any(|c| cleaned(&c.0, c.1).len() < 2) {
        return Err(to_typescript("a curve with fewer than two points, or no curves"));
    }
    let rings = matched(&same_way(curves));
    let n = rings.len();
    // two sections have nothing to bend them, unless closed into a loop
    if ruled || (n < 3 && !closed) {
        let mut out = rings.clone();
        if closed {
            out.push(rings[0].clone());
        }
        return Ok(out);
    }
    let idx = |i: isize| -> usize {
        if closed {
            i.rem_euclid(n as isize) as usize
        } else {
            i.max(0).min(n as isize - 1) as usize
        }
    };
    let spans = if closed { n } else { n - 1 };
    let mut out: Vec<Vec<V3>> = Vec::new();
    for i in 0..spans as isize {
        let (p0, pa, pb, p3) = (&rings[idx(i - 1)], &rings[idx(i)], &rings[idx(i + 1)], &rings[idx(i + 2)]);
        for k in 0..BETWEEN {
            let t = k as f64 / BETWEEN as f64;
            out.push((0..pa.len()).map(|j| through(p0[j], pa[j], pb[j], p3[j], t)).collect());
        }
    }
    let last = if closed { out[0].clone() } else { rings[n - 1].clone() };
    out.push(last);
    Ok(out)
}

pub fn call(own: u32, input: Value) -> Result<Value, String> {
    match own {
        1 => {
            // 401 capTriangles(flat points)
            let ring = read_points3(input.at(0))?;
            let tris = cap_triangles(&ring);
            Ok(Value::Nums(tris.iter().flat_map(|t| t.iter().map(|&i| i as f64)).collect()))
        }
        2 => {
            // 402 loftFaces(nrings, count, flat rings, closedRing, solid, ends)
            let (rings, count) = read_rings(&input)?;
            if rings.is_empty() {
                return Ok(Value::Nums(Vec::new()));
            }
            let closed = matches!(input.at(3), Value::Bool(true));
            let solid = matches!(input.at(4), Value::Bool(true));
            let ends = matches!(input.at(5), Value::Bool(true));
            Ok(Value::Nums(loft_faces(&rings, count, closed, solid, ends)))
        }
        3 => {
            // 403 loftWires(nrings, count, flat rings, closedRing)
            let (rings, count) = read_rings(&input)?;
            if rings.is_empty() {
                return Ok(Value::Nums(Vec::new()));
            }
            let closed = matches!(input.at(3), Value::Bool(true));
            Ok(Value::Nums(loft_wires(&rings, count, closed)))
        }
        4 => {
            // 404 loftRings(flat points of every curve, points per curve, closed per curve (1 or 0), ruled (1 or 0), closed (1 or 0))
            let flat = match input.at(0) {
                Value::F64s(f) => f.clone(),
                _ => return Err("the points must be a Float64Array".into()),
            };
            let counts = match input.at(1) {
                Value::F64s(f) => f.clone(),
                _ => return Err("the counts must be a Float64Array".into()),
            };
            let closes = match input.at(2) {
                Value::F64s(f) => f.clone(),
                _ => return Err("the closed flags must be a Float64Array".into()),
            };
            let flag = |v: &Value| matches!(v, Value::Num(x) if *x == 1.0);
            let ruled = flag(input.at(3));
            let closed = flag(input.at(4));
            if !flat.iter().all(|v| v.is_finite()) {
                return Err(to_typescript("a point that is not finite"));
            }
            let mut curves: Vec<(Vec<V3>, bool)> = Vec::with_capacity(counts.len());
            let mut at = 0usize;
            for (c, &cnt) in counts.iter().enumerate() {
                let n = cnt as usize;
                let pts: Vec<V3> = (0..n).map(|i| [flat[(at + i) * 3], flat[(at + i) * 3 + 1], flat[(at + i) * 3 + 2]]).collect();
                curves.push((pts, closes[c] == 1.0));
                at += n;
            }
            let rings = loft_rings(&curves, ruled, closed)?;
            Ok(Value::Arr(rings.iter().map(|r| Value::Nums(r.iter().flat_map(|p| p.iter().copied()).collect())).collect()))
        }
        _ => Err(format!("no loftShapes operation {own}")),
    }
}
