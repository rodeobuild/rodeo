//! loftShapes.ts's flat-polygon and loft-face loops, step for step (the same float operations in the same order as the
//! TypeScript's bodies): op 401 capTriangles, 402 loftFaces, 403 loftWires. Points come in as flat Float64Arrays of
//! x, y, z triples; the triangles and lines come back as flat number lists. Math.hypot of three numbers is
//! js::hypot3, which calls the engine's own function, so it matches V8 to the bit. Not ported in this part: the
//! loft builders (loftRings, oneRailRings, birailRings) and shareNearest, which stay in TypeScript for now.

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Key, Value};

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

/// Curves from the flat points of all of them, the points per curve, and each curve's closed flag (1 or 0)
fn flat_curves(flat: &[f64], counts: &[f64], closes: &[f64]) -> Vec<Curve> {
    let mut curves: Vec<Curve> = Vec::with_capacity(counts.len());
    let mut at = 0usize;
    for (c, &cnt) in counts.iter().enumerate() {
        let n = cnt as usize;
        let pts: Vec<V3> = (0..n).map(|i| [flat[(at + i) * 3], flat[(at + i) * 3 + 1], flat[(at + i) * 3 + 2]]).collect();
        curves.push((pts, closes[c] == 1.0));
        at += n;
    }
    curves
}

/// A flat list of x, y, z triples as points
fn finite(values: &[f64]) -> bool {
    values.iter().all(|v| v.is_finite())
}

fn flat_points(flat: &[f64]) -> Vec<V3> {
    flat.chunks_exact(3).map(|t| [t[0], t[1], t[2]]).collect()
}

/// The rings as flat lists, one list a ring
fn rings_out(rings: &[Vec<V3>]) -> Value {
    Value::Arr(rings.iter().map(|r| Value::Nums(r.iter().flat_map(|p| p.iter().copied()).collect())).collect())
}

/// A point's frame on a rail: where it is, and three unit axes (x across, y, z along the rail)
struct Frame {
    at: V3,
    x: V3,
    y: V3,
    z: V3,
}

/// The rail's tangent at point i (its neighbours' difference, unitised), as the TypeScript's `tangent`
fn rail_tangent(points: &[V3], i: usize) -> V3 {
    let n = points.len();
    unit(sub(points[(i + 1).min(n - 1)], points[i.saturating_sub(1)]))
}

/// railFrames(points): each point's frame, its x carried on from the one before
fn rail_frames(points: &[V3]) -> Vec<Frame> {
    let z0 = rail_tangent(points, 0);
    let seed: V3 = if z0[2].abs() < 0.9 { [0.0, 0.0, 1.0] } else { [1.0, 0.0, 0.0] };
    let mut x = unit(cross(seed, z0));
    let mut out: Vec<Frame> = Vec::with_capacity(points.len());
    for (i, &at) in points.iter().enumerate() {
        let z = rail_tangent(points, i);
        x = unit(sub(x, scale(z, dot(x, z))));
        out.push(Frame { at, x, y: cross(z, x), z });
    }
    out
}

fn to_frame(f: &Frame, p: V3) -> V3 {
    let d = sub(p, f.at);
    [dot(d, f.x), dot(d, f.y), dot(d, f.z)]
}

fn from_frame(f: &Frame, q: V3) -> V3 {
    add(add(add(f.at, scale(f.x, q[0])), scale(f.y, q[1])), scale(f.z, q[2]))
}

/// divided(rail): the rail's points, its long sides in pieces no longer than a share of its length (at most 32 a side)
fn divided(points: &[V3], closed: bool) -> Vec<V3> {
    let pts = cleaned(points, closed);
    let mut list: Vec<V3> = pts.clone();
    if closed {
        list.push(pts[0]);
    }
    let mut total = 0.0f64;
    for i in 1..list.len() {
        total = total + length(sub(list[i], list[i - 1]));
    }
    let mut out: Vec<V3> = vec![list[0]];
    for i in 1..list.len() {
        let pieces = js::max(1.0, js::min(32.0, ((length(sub(list[i], list[i - 1])) / total) * 32.0).ceil()));
        let mut k = 1.0f64;
        while k <= pieces {
            out.push(add(list[i - 1], scale(sub(list[i], list[i - 1]), k / pieces)));
            k += 1.0;
        }
    }
    out
}

/// A section's place on a rail, and its points in that place's frame
struct Stop {
    index: usize,
    local: Vec<V3>,
}

/// oneRailRings(rail, curves): each section carried along the rail as its frame turns, changing into the next between
/// the places on the rail nearest each
fn one_rail_rings(rail: &Curve, curves: &[Curve]) -> Result<Vec<Vec<V3>>, String> {
    let frames = rail_frames(&divided(&rail.0, rail.1));
    let rings = matched(&same_way(curves));
    let mut stops: Vec<Stop> = rings
        .iter()
        .map(|ring| {
            let mut sum: V3 = [0.0, 0.0, 0.0];
            for &p in ring {
                sum = add(sum, p);
            }
            let middle = scale(sum, 1.0 / ring.len() as f64);
            let mut best = 0usize;
            for (i, f) in frames.iter().enumerate() {
                if length(sub(f.at, middle)) < length(sub(frames[best].at, middle)) {
                    best = i;
                }
            }
            Stop { index: best, local: ring.iter().map(|&p| to_frame(&frames[best], p)).collect() }
        })
        .collect();
    if stops.iter().any(|s| s.local.len() != stops[0].local.len()) {
        return Err(to_typescript("sections of unequal counts on the rail"));
    }
    stops.sort_by_key(|s| s.index);
    let mut out: Vec<Vec<V3>> = Vec::with_capacity(frames.len());
    for (i, f) in frames.iter().enumerate() {
        let mut k = 0usize;
        while k + 1 < stops.len() && stops[k + 1].index <= i {
            k += 1;
        }
        let a = &stops[k];
        let b = &stops[(k + 1).min(stops.len() - 1)];
        let span = b.index as f64 - a.index as f64;
        let u = if span > 0.0 { js::min(1.0, js::max(0.0, (i as f64 - a.index as f64) / span)) } else { 0.0 };
        out.push(a.local.iter().zip(b.local.iter()).map(|(&q, &bq)| from_frame(f, add(q, scale(sub(bq, q), u)))).collect());
    }
    Ok(out)
}

/// birailRings(railA, railB, section): the section carried along two rails, turned to keep its place across the line
/// between them, and growing as they part
fn birail_rings(a: &Curve, b: &Curve, section: &Curve) -> Result<Vec<Vec<V3>>, String> {
    let rails = matched(&[(divided(&a.0, a.1), false), (divided(&b.0, b.1), false)]);
    let (ra, rb) = (&rails[0], &rails[1]);
    let count = ra.len();
    let frame = |i: usize| -> (Frame, f64) {
        let across = sub(rb[i], ra[i]);
        let x = unit(across);
        let (lo, hi) = (i.saturating_sub(1), (i + 1).min(count - 1));
        let along = unit(add(sub(ra[hi], ra[lo]), sub(rb[hi], rb[lo])));
        let z = unit(sub(along, scale(x, dot(along, x))));
        (Frame { at: ra[i], x, y: cross(z, x), z }, length(across))
    };
    let (start, start_width) = frame(0);
    let local: Vec<V3> = cleaned(&section.0, section.1).iter().map(|&p| to_frame(&start, p)).collect();
    let mut out: Vec<Vec<V3>> = Vec::with_capacity(count);
    for i in 0..count {
        let (f, width) = frame(i);
        let k = if start_width > 0.0 { width / start_width } else { 1.0 };
        out.push(local.iter().map(|&q| from_frame(&f, scale(q, k))).collect());
    }
    Ok(out)
}

/// shareNearest(curve, point): the share of the curve's length nearest the point, taken mod 1
fn share_nearest(c: &Curve, p: V3) -> f64 {
    let points = cleaned(&c.0, c.1);
    let (at, total) = shares(&points, c.1);
    let mut best = 0.0f64;
    let mut best_d = f64::INFINITY;
    let n = if c.1 { points.len() } else { points.len().saturating_sub(1) };
    for i in 0..n {
        let (a, b) = (points[i], points[(i + 1) % points.len()]);
        let ab = sub(b, a);
        let u = js::min(1.0, js::max(0.0, dot(sub(p, a), ab) / js::max(dot(ab, ab), 1e-12)));
        let d = length(sub(p, add(a, scale(ab, u))));
        if d < best_d {
            best_d = d;
            best = at[i] + (u * length(ab)) / js::max(total, 1e-9);
        }
    }
    js::rem(best, 1.0)
}

/// The curve segment nearest the pointer on the screen (the Loft tool's curveUnder scan): the first curve and segment
/// (in order) whose screen distance from the pointer is least and below `limit`, with the share `u` of the segment
/// there. `screen` and `valid` hold each point of all the curves in turn (x, y, and 1 when on screen, else 0); `counts`
/// and `closed` the points and closed flag of each curve. Returns (curve, segment, u), or None.
/// A list of the scan's, a Float64Array, read in place (not copied).
fn floats_of(v: &Value) -> Result<&[f64], String> {
    match v {
        Value::F64s(f) => Ok(f.as_slice()),
        _ => Err("the scan's lists must be Float64Arrays".into()),
    }
}

fn nearest_segment(screen: &[f64], valid: &[f64], counts: &[f64], closed: &[f64], px: f64, py: f64, limit: f64) -> Option<(usize, usize, f64)> {
    let mut best = None;
    let mut best_d = limit;
    let mut base = 0usize;
    for (c, (&count, &is_closed)) in counts.iter().zip(closed).enumerate() {
        let n = count as usize;
        let segments = if is_closed == 1.0 { n } else { n.saturating_sub(1) };
        for i in 0..segments {
            let a = base + i;
            let b = base + (i + 1) % n;
            if valid[a] == 0.0 || valid[b] == 0.0 {
                continue;
            }
            let (sax, say) = (screen[2 * a], screen[2 * a + 1]);
            let (sbx, sby) = (screen[2 * b], screen[2 * b + 1]);
            let dx = sbx - sax;
            let dy = sby - say;
            let u = js::min(1.0, js::max(0.0, ((px - sax) * dx + (py - say) * dy) / js::max(dx * dx + dy * dy, 1e-9)));
            // the engine's hypot is asked only for a segment that can be nearer than the best so far: a segment whose legs'
            // length is clearly longer than best_d (by 1e-9, far past hypot's rounding) is never the one, so it is passed by
            let (ex, ey) = (px - (sax + u * dx), py - (say + u * dy));
            let q = ex * ex + ey * ey;
            if q >= 1e-280 && q.is_finite() && best_d >= 0.0 && best_d.is_finite() && q.sqrt() > best_d * (1.0 + 1e-9) {
                continue;
            }
            let d = js::hypot2(ex, ey);
            if d < best_d {
                best_d = d;
                best = Some((c, i, u));
            }
        }
        base += n;
    }
    best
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
        5 => {
            // 405 oneRailRings(rail flat points, rail closed (1 or 0), curves flat points, points per curve, closed per curve): rings flat
            let rail_raw = match input.at(0) {
                Value::F64s(f) => f.clone(),
                _ => return Err("the rail must be a Float64Array".into()),
            };
            let rail_closed = matches!(input.at(1), Value::Num(x) if *x == 1.0);
            let (flat, counts, closes) = match (input.at(2), input.at(3), input.at(4)) {
                (Value::F64s(a), Value::F64s(b), Value::F64s(c)) => (a.clone(), b.clone(), c.clone()),
                _ => return Err("the curves must be Float64Arrays".into()),
            };
            let rail = flat_points(&rail_raw);
            if rail.is_empty() || counts.is_empty() || !flat.iter().chain(rail_raw.iter()).all(|v| v.is_finite()) {
                return Err(to_typescript("a rail or curve with no points, or a point that is not finite"));
            }
            let curves = flat_curves(&flat, &counts, &closes);
            let rings = one_rail_rings(&(rail, rail_closed), &curves)?;
            Ok(rings_out(&rings))
        }
        6 => {
            // 406 birailRings(rail A flat, rail A closed, rail B flat, rail B closed, section flat, section closed): rings flat
            let (a, b, s) = match (input.at(0), input.at(2), input.at(4)) {
                (Value::F64s(a), Value::F64s(b), Value::F64s(s)) => (a.clone(), b.clone(), s.clone()),
                _ => return Err("the rails and the section must be Float64Arrays".into()),
            };
            let flag = |v: &Value| matches!(v, Value::Num(x) if *x == 1.0);
            let (ca, cb, cs) = (flag(input.at(1)), flag(input.at(3)), flag(input.at(5)));
            if a.is_empty() || b.is_empty() || s.is_empty() || !a.iter().chain(b.iter()).chain(s.iter()).all(|v| v.is_finite()) {
                return Err(to_typescript("a rail or section with no points, or a point that is not finite"));
            }
            let rings = birail_rings(&(flat_points(&a), ca), &(flat_points(&b), cb), &(flat_points(&s), cs))?;
            Ok(rings_out(&rings))
        }
        7 => {
            // 407 shareNearest(curve flat points, closed (1 or 0), point): the share of the curve's length, a number
            let flat = match input.at(0) {
                Value::F64s(f) => f.clone(),
                _ => return Err("the points must be a Float64Array".into()),
            };
            let closed = matches!(input.at(1), Value::Num(x) if *x == 1.0);
            let p = match input.at(2) {
                Value::F64s(f) if f.len() == 3 => [f[0], f[1], f[2]],
                _ => return Err("the point must be a Float64Array of 3".into()),
            };
            if !flat.iter().chain(p.iter()).all(|v| v.is_finite()) {
                return Err(to_typescript("a point that is not finite"));
            }
            Ok(Value::Num(share_nearest(&(flat_points(&flat), closed), p)))
        }
        8 => {
            // 408 nearestSegment(screen x y per point, on-screen flag per point, counts per curve, closed flag per curve,
            // pointer x, y, limit): [curve, segment, u] or null
            // the lists are read in place (the input is not copied first)
            let screen = floats_of(input.at(0))?;
            let valid = floats_of(input.at(1))?;
            let counts = floats_of(input.at(2))?;
            let closed = floats_of(input.at(3))?;
            let pointer = floats_of(input.at(4))?;
            if pointer.len() != 3 || screen.len() != 2 * valid.len() || counts.len() != closed.len() {
                return Err("the screen, the flags, the counts and the pointer must agree".into());
            }
            let total: usize = counts.iter().map(|&c| c as usize).sum();
            if total != valid.len() {
                return Err("the counts must add up to the points".into());
            }
            Ok(match nearest_segment(screen, valid, counts, closed, pointer[0], pointer[1], pointer[2]) {
                Some((c, i, u)) => Value::Nums(vec![c as f64, i as f64, u]),
                None => Value::Null,
            })
        }
        9 => {
            // 409 aligned(flat points, closed, reverse, startShare): the curve as the loft proposes it, from its start
            // share (aligned in TypeScript). Output { points (x y z flat), closed }. A closed reversed curve with no
            // points is left to the TypeScript, which reads its first point of nothing.
            let flat: &[f64] = match input.at(0) {
                Value::F64s(f) => f.as_slice(),
                _ => return Err("the points must be a Float64Array".into()),
            };
            let closed = matches!(input.at(1), Value::Bool(true));
            let reverse = matches!(input.at(2), Value::Bool(true));
            let start = input.at(3).as_f64().ok_or_else(|| "a start share must be a number".to_string())?;
            let points0 = flat_points(&flat);
            if !finite(&flat) || !start.is_finite() || (closed && reverse && points0.is_empty()) {
                return Err(to_typescript("a number that is not finite, or no points to turn"));
            }
            let mut points = cleaned(&points0, closed);
            if reverse {
                points = if closed {
                    let mut v = vec![points[0]];
                    v.extend(points[1..].iter().rev().copied());
                    v
                } else {
                    points.into_iter().rev().collect()
                };
            }
            let mut out_closed = closed;
            if closed && start > 0.0 && points.len() >= 2 {
                let (at, _) = shares(&points, true);
                let t = start % 1.0;
                match at.iter().position(|&v| (v - t).abs() < 1e-4) {
                    Some(near) => {
                        let mut v: Vec<V3> = points[near..].to_vec();
                        v.extend_from_slice(&points[..near]);
                        points = v;
                    }
                    None => {
                        let after = at.iter().position(|&v| v > t);
                        let k = after.unwrap_or(points.len());
                        let first = point_at(&points, true, &at, t);
                        let mut v = vec![first];
                        v.extend_from_slice(&points[k..]);
                        v.extend_from_slice(&points[..k]);
                        points = v;
                    }
                }
                out_closed = true;
            }
            let flat_out: Vec<f64> = points.iter().flat_map(|p| *p).collect();
            Ok(Value::Obj(vec![(Key::from("points"), Value::F64s(flat_out)), (Key::from("closed"), Value::Bool(out_closed))]))
        }
        _ => Err(format!("no loftShapes operation {own}")),
    }
}
