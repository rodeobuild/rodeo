//! powerPackShapes.ts in Rust (module 6, ops 601 to 699): the sums behind Model > 3D Power Pack. This first part is the
//! open ends of a mesh: openLoops (602), and planarCaps (601), which closes the flat ones. Each port runs the
//! 616 rimEdges (rim_cut_edges): each open loop of a rim cut at its corners into edges (the loops from openLoops).
//! TypeScript's operations in the same order, so its values are the same to the bit. The loops keep the order the
//! TypeScript's Maps keep (insertion order), which the pops depend on.

use crate::extract::Curve;
use crate::loft::cap_triangles;
use crate::pack::{add, boxes_meet, cross, crossing_of, dot, length, mix, nearest_on_triangle, normal_of, scale, sub, triangles_of, unit, Tri, V3};
use crate::solid::{js_max, js_min, outward, stitched};
use rodeo_format::js::round as js_round;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{js, Key, Value};
use std::collections::{HashMap, HashSet};

/// the size of the points' box, the longest way
fn size_of(points: &[V3]) -> f64 {
    let mut lo = [f64::INFINITY; 3];
    let mut hi = [f64::NEG_INFINITY; 3];
    for p in points {
        for k in 0..3 {
            lo[k] = js_min(lo[k], p[k]);
            hi[k] = js_max(hi[k], p[k]);
        }
    }
    js_max(js_max(hi[0] - lo[0], hi[1] - lo[1]), hi[2] - lo[2])
}

/// the way a ring of points faces, by Newell's sum
fn ring_normal(ring: &[V3]) -> V3 {
    let mut n: V3 = [0.0, 0.0, 0.0];
    for i in 0..ring.len() {
        n = add(n, cross(ring[i], ring[(i + 1) % ring.len()]));
    }
    n
}

/// whether the ring lies in one plane, to a thousandth of its size
pub fn is_flat_ring(ring: &[V3]) -> bool {
    let n = unit(ring_normal(ring));
    if length(n) == 0.0 {
        return false;
    }
    let size = size_of(ring);
    ring.iter().all(|&p| dot(n, sub(p, ring[0])).abs() <= size * 1e-3)
}

/// The loops of sides with a triangle on one side only, each of point numbers (openLoopsTs).
pub fn open_loops(triangles: &[[usize; 3]]) -> Vec<Vec<usize>> {
    // sides as the Map keeps them: in the order each first appears, with the first occurrence's ends
    let mut sides: Vec<(usize, usize, usize)> = Vec::new();
    let mut side_at: HashMap<(usize, usize), usize> = HashMap::new();
    for t in triangles {
        for k in 0..3 {
            let (a, b) = (t[k], t[(k + 1) % 3]);
            let key = if a < b { (a, b) } else { (b, a) };
            match side_at.get(&key) {
                Some(&i) => sides[i].2 += 1,
                None => {
                    side_at.insert(key, sides.len());
                    sides.push((a, b, 1));
                }
            }
        }
    }
    // next: from each end point b, the points a that a side back to it runs from, in the Map's key order
    let mut keys: Vec<(usize, Vec<usize>)> = Vec::new();
    let mut key_at: HashMap<usize, usize> = HashMap::new();
    for &(a, b, count) in &sides {
        if count != 1 {
            continue;
        }
        let i = match key_at.get(&b) {
            Some(&i) => i,
            None => {
                key_at.insert(b, keys.len());
                keys.push((b, Vec::new()));
                keys.len() - 1
            }
        };
        keys[i].1.push(a);
    }
    let starts: Vec<usize> = keys.iter().map(|(k, _)| *k).collect();
    let mut loops: Vec<Vec<usize>> = Vec::new();
    for start in starts {
        loop {
            let si = key_at[&start];
            if keys[si].1.is_empty() {
                break;
            }
            let mut lp = vec![start];
            let mut at = keys[si].1.pop().unwrap();
            loop {
                if at == start {
                    if lp.len() >= 3 {
                        loops.push(lp);
                    }
                    break;
                }
                lp.push(at);
                match key_at.get(&at) {
                    Some(&oi) if !keys[oi].1.is_empty() => at = keys[oi].1.pop().unwrap(),
                    _ => break,
                }
            }
        }
    }
    loops
}

pub struct PlanarCaps {
    /// one flat list of triangles for each open end that lies in a plane
    pub caps: Vec<Vec<f64>>,
    /// the open ends that don't
    pub not_flat: usize,
}

/// planarCaps(flat triangles): the flat faces closing the mesh's open ends, turned to face out with it (planarCapsTs).
pub fn planar_caps(flat: &[f64]) -> Result<PlanarCaps, String> {
    let (tol, points, tris) = stitched(flat)?;
    let mut all: Vec<f64> = Vec::with_capacity(tris.len() * 9);
    for t in &tris {
        for &i in t {
            all.extend_from_slice(&points[i]);
        }
    }
    let flat_len = all.len();
    let mut caps: Vec<Vec<f64>> = Vec::new();
    let mut not_flat = 0usize;
    for lp in open_loops(&tris) {
        let ring: Vec<V3> = lp.iter().map(|&i| points[i]).collect();
        if !is_flat_ring(&ring) {
            not_flat += 1;
            continue;
        }
        let mut cap: Vec<f64> = Vec::new();
        for t in cap_triangles(&ring) {
            for &i in &t {
                cap.extend_from_slice(&ring[i]);
            }
        }
        if cap.is_empty() {
            not_flat += 1;
        } else {
            caps.push(cap);
        }
    }
    // turned as the whole they make faces
    let mut whole_in = all;
    for c in &caps {
        whole_in.extend_from_slice(c);
    }
    let whole = outward(&whole_in, tol / 4.0);
    let mut at = flat_len;
    let caps: Vec<Vec<f64>> = caps
        .iter()
        .map(|c| {
            let out = whole[at..at + c.len()].to_vec();
            at += c.len();
            out
        })
        .collect();
    Ok(PlanarCaps { caps, not_flat })
}

fn read_f64s(v: &Value) -> Result<Vec<f64>, String> {
    match v {
        Value::F64s(f) => Ok(f.clone()),
        _ => Err("the triangles must be a Float64Array".into()),
    }
}

/// `a || 1` for a step: JavaScript's || takes 0, -0 and NaN as false
fn or_one(x: f64) -> f64 {
    if x == 0.0 || x.is_nan() {
        1.0
    } else {
        x
    }
}

/// drapeFaces(flat triangles, u, v, planeZ): the rectangle of u by v points over the triangles, as 9-number faces (603).
/// Hands off a count that isn't a whole number, and a range that runs to infinity (the TypeScript loops forever there).
pub fn drape_faces(flat: &[f64], u: f64, v: f64, plane_z: f64) -> Result<Vec<Vec<f64>>, String> {
    if !(u >= 0.0 && v >= 0.0 && u.fract() == 0.0 && v.fract() == 0.0) {
        return Err(to_typescript("a drape count that is not a whole number"));
    }
    let (nu, nv) = (u as usize, v as usize);
    let mut lo = [f64::INFINITY; 2];
    let mut hi = [f64::NEG_INFINITY; 2];
    let mut i = 0;
    while i + 2 < flat.len() {
        for k in 0..2 {
            lo[k] = js_min(lo[k], flat[i + k]);
            hi[k] = js_max(hi[k], flat[i + k]);
        }
        i += 3;
    }
    let step_x = or_one((hi[0] - lo[0]) / (u - 3.0));
    let step_y = or_one((hi[1] - lo[1]) / (v - 3.0));
    let (x0, y0) = (lo[0] - step_x, lo[1] - step_y);
    let mut z = vec![plane_z; nu * nv];
    // raise: the height at a point, when it is the highest so far (i and j are whole numbers or NaN)
    fn raise(z: &mut [f64], nu: usize, nv: usize, i: f64, j: f64, h: f64) {
        if i >= 0.0 && j >= 0.0 && i < nu as f64 && j < nv as f64 {
            let k = (j * nu as f64 + i) as usize;
            if h > z[k] {
                z[k] = h;
            }
        }
    }
    let mut t = 0;
    while t + 8 < flat.len() {
        let c = &flat[t..t + 9];
        let (ax, ay, az, bx, by, bz, cx, cy, cz) = (c[0], c[1], c[2], c[3], c[4], c[5], c[6], c[7], c[8]);
        // a corner lifts the point nearest it, so nothing thin slips between the points
        for (px, py, pz) in [(ax, ay, az), (bx, by, bz), (cx, cy, cz)] {
            raise(&mut z, nu, nv, js_round((px - x0) / step_x), js_round((py - y0) / step_y), pz);
        }
        let area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
        if area.abs() < 1e-9 {
            t += 9;
            continue;
        }
        let i0 = ((js_min(js_min(ax, bx), cx) - x0) / step_x - 1e-9).ceil();
        let i1 = ((js_max(js_max(ax, bx), cx) - x0) / step_x + 1e-9).floor();
        let j0 = ((js_min(js_min(ay, by), cy) - y0) / step_y - 1e-9).ceil();
        let j1 = ((js_max(js_max(ay, by), cy) - y0) / step_y + 1e-9).floor();
        if [i0, i1, j0, j1].iter().any(|x| x.is_infinite()) {
            return Err(to_typescript("a drape range that is not finite"));
        }
        let mut j = j0;
        while j <= j1 {
            let y = y0 + j * step_y;
            let mut i = i0;
            while i <= i1 {
                let x = x0 + i * step_x;
                let b = ((x - ax) * (cy - ay) - (cx - ax) * (y - ay)) / area;
                let c = ((bx - ax) * (y - ay) - (x - ax) * (by - ay)) / area;
                if b >= -1e-9 && c >= -1e-9 && b + c <= 1.0 + 1e-9 {
                    raise(&mut z, nu, nv, i, j, az + b * (bz - az) + c * (cz - az));
                }
                i += 1.0;
            }
            j += 1.0;
        }
        t += 9;
    }
    let at = |i: usize, j: usize| -> Vec<f64> { vec![x0 + i as f64 * step_x, y0 + j as f64 * step_y, z[j * nu + i]] };
    let mut faces: Vec<Vec<f64>> = Vec::new();
    for j in 0..nv.saturating_sub(1) {
        for i in 0..nu.saturating_sub(1) {
            faces.push([at(i, j), at(i + 1, j), at(i + 1, j + 1)].concat());
            faces.push([at(i, j), at(i + 1, j + 1), at(i, j + 1)].concat());
        }
    }
    Ok(faces)
}

/// The answer of railedRevolve: the rings, and whether each runs on into its start.
pub struct RailedRevolve {
    pub rings: Vec<Vec<V3>>,
    pub closed_ring: bool,
}

/// railedRevolve(axis, profile, rail): the rings of a profile turned about an axis, one to each of the rail's points,
/// or the sentence saying what's wrong (604). Hands off a curve with no points, which the TypeScript cannot read.
pub fn railed_revolve(axis: &Curve, profile: &Curve, rail: &Curve) -> Result<Result<RailedRevolve, String>, String> {
    if axis.points.is_empty() || profile.points.is_empty() || rail.points.is_empty() {
        return Err(to_typescript("a curve with no points"));
    }
    let all: Vec<V3> = axis.points.iter().chain(profile.points.iter()).chain(rail.points.iter()).copied().collect();
    let size = size_of(&all);
    let tol = js_max(size * 1e-3, 1e-6);
    let a = axis.points[0];
    let b = axis.points[axis.points.len() - 1];
    let along = unit(sub(b, a));
    if axis.closed || length(along) == 0.0 {
        return Ok(Err("The axis must be a straight line.".into()));
    }
    let radial = |p: V3| -> V3 {
        let w = sub(p, a);
        sub(w, scale(along, dot(w, along)))
    };
    if axis.points.iter().any(|&p| length(radial(p)) > tol) {
        return Ok(Err("The axis must be a straight line.".into()));
    }
    let arms: Vec<V3> = profile.points.iter().map(|&p| radial(p)).collect();
    let reach = arms.iter().map(|&w| length(w)).fold(f64::NEG_INFINITY, js_max);
    if profile.points.len() < 2 || reach <= tol {
        return Ok(Err("The profile must reach away from the axis.".into()));
    }
    let at = match arms.iter().position(|&w| length(w) == reach) {
        Some(i) => i,
        None => return Err(to_typescript("a profile whose reach is not a number")),
    };
    let e = unit(arms[at]);
    for &w in &arms {
        if length(sub(w, scale(e, dot(w, e)))) > tol {
            return Ok(Err("The profile must lie in one plane with the axis.".into()));
        }
        if dot(w, e) < -tol {
            return Ok(Err("The profile can touch the axis but not cross it.".into()));
        }
    }
    let spokes: Vec<V3> = rail.points.iter().map(|&p| radial(p)).collect();
    if rail.points.len() < 2 {
        return Ok(Err("The rail must have two points or more.".into()));
    }
    if spokes.iter().any(|&w| length(w) <= tol) {
        return Ok(Err("The rail can't touch the axis.".into()));
    }
    let rail_normal = if rail.points.len() > 2 { Some(unit(ring_normal(&rail.points))) } else { None };
    if let Some(n) = rail_normal {
        if length(n) > 0.0 {
            if rail.points.iter().any(|&p| dot(n, sub(p, rail.points[0])).abs() > tol) {
                return Ok(Err("The rail must lie in one plane.".into()));
            }
            // square to the plane of the axis and profile, and not one holding the axis
            if dot(n, cross(along, e)).abs() > 0.02 || dot(n, along).abs() < 0.02 {
                return Ok(Err("The rail must lie in a plane square to the plane of the axis and profile.".into()));
            }
        }
    }
    let turn = |w: V3| -> f64 { js::atan2(dot(w, cross(along, e)), dot(w, e)) };
    let first_turn = turn(spokes[0]);
    if spokes.iter().all(|&w| (turn(w) - first_turn).abs() < 1e-6) {
        return Ok(Err("The rail must go round the axis.".into()));
    }
    let ring = |w: V3| -> Vec<V3> {
        profile
            .points
            .iter()
            .enumerate()
            .map(|(i, &p)| add(add(a, scale(along, dot(sub(p, a), along))), scale(w, length(arms[i]) / reach)))
            .collect()
    };
    let mut rings: Vec<Vec<V3>> = spokes.iter().map(|&w| ring(w)).collect();
    if rail.closed {
        let first = rings[0].clone();
        rings.push(first);
    }
    Ok(Ok(RailedRevolve { rings, closed_ring: profile.closed }))
}

/// joinedSides(curves): the curves' points as sides of one loop, end to end, or the sentence saying what's wrong (605).
/// Hands off a list with no curves, or a curve with no points (the TypeScript throws on those).
pub fn joined_sides(curves: &[Curve]) -> Result<Result<Vec<Vec<V3>>, String>, String> {
    if curves.is_empty() || curves.iter().any(|c| c.points.is_empty()) {
        return Err(to_typescript("curves with no points"));
    }
    let all: Vec<V3> = curves.iter().flat_map(|c| c.points.iter().copied()).collect();
    let size = size_of(&all);
    let tol = js_max(size * 1e-3, 1e-6);
    let near = |p: V3, q: V3| -> bool { length(sub(p, q)) <= tol };
    let enclosed = "No region is enclosed. Select one closed curve, or open curves meeting end to end.";
    if curves.len() == 1 {
        let c = &curves[0];
        let first = c.points[0];
        let last = c.points[c.points.len() - 1];
        if !c.closed && !near(first, last) {
            return Ok(Err(enclosed.into()));
        }
        let side = if near(first, last) { c.points[..c.points.len() - 1].to_vec() } else { c.points.clone() };
        return Ok(Ok(vec![side]));
    }
    if curves.iter().any(|c| c.closed) {
        return Ok(Err("A surface takes one region: one closed curve, or open curves meeting end to end.".into()));
    }
    let mut left: Vec<Vec<V3>> = curves.iter().map(|c| c.points.clone()).collect();
    let mut sides: Vec<Vec<V3>> = vec![left.remove(0)];
    let end = |sides: &Vec<Vec<V3>>| -> V3 {
        let s = &sides[sides.len() - 1];
        s[s.len() - 1]
    };
    while !left.is_empty() {
        let e = end(&sides);
        let i = match left.iter().position(|c| near(c[0], e) || near(c[c.len() - 1], e)) {
            Some(i) => i,
            None => return Ok(Err(enclosed.into())),
        };
        let c = left.remove(i);
        if near(c[0], end(&sides)) {
            sides.push(c);
        } else {
            let mut r = c;
            r.reverse();
            sides.push(r);
        }
    }
    if near(end(&sides), sides[0][0]) {
        Ok(Ok(sides))
    } else {
        Ok(Err(enclosed.into()))
    }
}

/// sharesOf: each point's share of a side's length, from 0 to 1
fn shares_of(side: &[V3]) -> Vec<f64> {
    let mut at: Vec<f64> = vec![0.0];
    for i in 1..side.len() {
        let next = at[i - 1] + length(sub(side[i], side[i - 1]));
        at.push(next);
    }
    let total = or_one(at[at.len() - 1]);
    at.iter().map(|v| v / total).collect()
}

/// pointOn: the point a share of the way along a side
fn point_on(side: &[V3], shares: &[f64], t: f64) -> V3 {
    let mut i = 0;
    while i + 2 < side.len() && shares[i + 1] < t {
        i += 1;
    }
    let span = shares[i + 1] - shares[i];
    let k = if span > 0.0 { js_min(1.0, js_max(0.0, (t - shares[i]) / span)) } else { 0.0 };
    mix(side[i], side[i + 1], k)
}

/// patchSteps: every share in the lists and some more, so a patch keeps its sides' points and has some inside
fn patch_steps(lists: &[Vec<f64>]) -> Vec<f64> {
    let mut all: Vec<f64> = lists.iter().flatten().copied().chain((0..25).map(|i| i as f64 / 24.0)).collect();
    all.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let mut out: Vec<f64> = Vec::new();
    for t in all {
        if out.is_empty() || t - out[out.len() - 1] > 1e-5 {
            out.push(t);
        }
    }
    out
}

/// patchFaces: the surface four sides bound, each side's shape fading across to the opposite one (a Coons patch)
fn patch_faces(sides: &[Vec<V3>]) -> Vec<Vec<f64>> {
    let shares: Vec<Vec<f64>> = sides.iter().map(|s| shares_of(s)).collect();
    // s0 from A to B, s1 from B to C, s2 from C to D, s3 from D to A
    let (a, b, c, d) = (sides[0][0], sides[1][0], sides[2][0], sides[3][0]);
    let us = patch_steps(&[shares[0].clone(), shares[2].iter().map(|t| 1.0 - t).collect()]);
    let vs = patch_steps(&[shares[1].clone(), shares[3].iter().map(|t| 1.0 - t).collect()]);
    let at = |u: f64, v: f64| -> V3 {
        let bottom = point_on(&sides[0], &shares[0], u);
        let top = point_on(&sides[2], &shares[2], 1.0 - u);
        let left = point_on(&sides[3], &shares[3], 1.0 - v);
        let right = point_on(&sides[1], &shares[1], v);
        let corners = mix(mix(a, b, u), mix(d, c, u), v);
        sub(add(mix(bottom, top, v), mix(left, right, u)), corners)
    };
    let mut faces: Vec<Vec<f64>> = Vec::new();
    for j in 0..vs.len().saturating_sub(1) {
        for i in 0..us.len().saturating_sub(1) {
            let (p, q, r, s) = (at(us[i], vs[j]), at(us[i + 1], vs[j]), at(us[i + 1], vs[j + 1]), at(us[i], vs[j + 1]));
            faces.push([p, q, r].concat());
            faces.push([p, r, s].concat());
        }
    }
    faces
}

/// rings inside a curve that isn't flat, and how often they're smoothed toward their neighbours (FILM_RINGS, FILM_PASSES)
const FILM_RINGS: usize = 10;
const FILM_PASSES: usize = 60;

/// filmFaces: a surface stretched across a ring that isn't flat: rings of points inside it, evened out as a soap film is
fn film_faces(ring: &[V3]) -> Vec<Vec<f64>> {
    let sum_of = |pts: &[V3]| -> V3 { pts.iter().fold([0.0, 0.0, 0.0], |s, &p| add(s, p)) };
    let centre = scale(sum_of(ring), 1.0 / ring.len() as f64);
    let mut rings: Vec<Vec<V3>> = (0..FILM_RINGS).map(|k| ring.iter().map(|&p| mix(p, centre, k as f64 / FILM_RINGS as f64)).collect()).collect();
    let mut middle = centre;
    let n = ring.len();
    for _ in 0..FILM_PASSES {
        let was: Vec<Vec<V3>> = rings.clone();
        for k in 1..FILM_RINGS {
            for i in 0..n {
                let inner = if k + 1 < FILM_RINGS { was[k + 1][i] } else { middle };
                let sum = add(add(was[k][(i + 1) % n], was[k][(i + n - 1) % n]), add(was[k - 1][i], inner));
                rings[k][i] = scale(sum, 1.0 / 4.0);
            }
        }
        middle = scale(sum_of(&was[FILM_RINGS - 1]), 1.0 / n as f64);
    }
    let mut faces: Vec<Vec<f64>> = Vec::new();
    for k in 0..FILM_RINGS - 1 {
        for i in 0..n {
            let j = (i + 1) % n;
            faces.push([rings[k][i], rings[k][j], rings[k + 1][j]].concat());
            faces.push([rings[k][i], rings[k + 1][j], rings[k + 1][i]].concat());
        }
    }
    for i in 0..n {
        faces.push([rings[FILM_RINGS - 1][i], rings[FILM_RINGS - 1][(i + 1) % n], middle].concat());
    }
    faces
}

/// surfaceFromCurves(curves): the surface the curves enclose, 9-number triangles: flat when they lie in a plane, a patch
/// between four sides, and otherwise stretched across them; or the sentence saying what's wrong (606).
pub fn surface_from_curves(curves: &[Curve]) -> Result<Result<Vec<Vec<f64>>, String>, String> {
    if curves.is_empty() {
        return Ok(Err("Select the curves to make the surface from.".into()));
    }
    let sides = match joined_sides(curves)? {
        Ok(s) => s,
        Err(msg) => return Ok(Err(msg)),
    };
    let ring: Vec<V3> = if sides.len() == 1 { sides[0].clone() } else { sides.iter().flat_map(|s| s[..s.len() - 1].iter().copied()).collect() };
    if ring.len() < 3 {
        return Ok(Err("The curves don't enclose a region: they need three corners or more.".into()));
    }
    if is_flat_ring(&ring) {
        let flat: Vec<Vec<f64>> = cap_triangles(&ring).iter().map(|t| [ring[t[0]], ring[t[1]], ring[t[2]]].concat()).collect();
        return Ok(if flat.is_empty() { Err("The curves don't enclose a region: it has no area.".into()) } else { Ok(flat) });
    }
    Ok(Ok(if sides.len() == 4 { patch_faces(&sides) } else { film_faces(&ring) }))
}

/// The module's operations of this file: 601 planarCaps, 602 openLoops.
pub fn call(own: u32, input: Value) -> Result<Value, String> {
    match own {
        1 => {
            // 601 planarCaps(flat triangles): [notFlat, the caps, each flat]
            let flat = read_f64s(input.at(0))?;
            let r = planar_caps(&flat)?;
            Ok(Value::Arr(vec![Value::Num(r.not_flat as f64), Value::Arr(r.caps.into_iter().map(Value::Nums).collect())]))
        }
        2 => {
            // 602 openLoops(point numbers, 3 a triangle): each loop's point numbers
            let idx = read_f64s(input.at(0))?;
            let tris: Vec<[usize; 3]> = idx.chunks_exact(3).map(|c| [c[0] as usize, c[1] as usize, c[2] as usize]).collect();
            let loops = open_loops(&tris);
            Ok(Value::Arr(loops.into_iter().map(|l| Value::Nums(l.into_iter().map(|i| i as f64).collect())).collect()))
        }
        3 => {
            // 603 drapeFaces(flat triangles, u, v, planeZ): the faces, 9 numbers each
            let flat = read_f64s(input.at(0))?;
            let num = |i: usize| -> Result<f64, String> { input.at(i).as_f64().ok_or_else(|| "a drape number must be a number".to_string()) };
            let faces = drape_faces(&flat, num(1)?, num(2)?, num(3)?)?;
            Ok(Value::Arr(faces.into_iter().map(Value::Nums).collect()))
        }
        4 => {
            // 604 railedRevolve(axis, profile, rail), each curve as its points flat then closed as 1 or 0:
            // [0, { rings, closedRing }] for the rings, [1, sentence] for what's wrong
            let axis = curve_arg(&input, 0)?;
            let profile = curve_arg(&input, 2)?;
            let rail = curve_arg(&input, 4)?;
            Ok(match railed_revolve(&axis, &profile, &rail)? {
                Ok(rr) => Value::Arr(vec![
                    Value::Num(0.0),
                    Value::Obj(vec![
                        (Key::from("rings"), Value::Arr(rr.rings.iter().map(|ring| point_list(ring)).collect())),
                        (Key::from("closedRing"), Value::Bool(rr.closed_ring)),
                    ]),
                ]),
                Err(msg) => Value::Arr(vec![Value::Num(1.0), Value::Str(msg)]),
            })
        }
        5 => {
            // 605 joinedSides(curves): [0, the sides] or [1, sentence]; the curves as curves_arg reads them
            let curves = curves_arg(&input)?;
            Ok(match joined_sides(&curves)? {
                Ok(sides) => Value::Arr(vec![Value::Num(0.0), Value::Arr(sides.iter().map(|s| point_list(s)).collect())]),
                Err(msg) => Value::Arr(vec![Value::Num(1.0), Value::Str(msg)]),
            })
        }
        6 => {
            // 606 surfaceFromCurves(curves): [0, the faces, 9 numbers each] or [1, sentence]
            let curves = curves_arg(&input)?;
            Ok(match surface_from_curves(&curves)? {
                Ok(faces) => Value::Arr(vec![Value::Num(0.0), Value::Arr(faces.into_iter().map(Value::Nums).collect())]),
                Err(msg) => Value::Arr(vec![Value::Num(1.0), Value::Str(msg)]),
            })
        }
        8 => {
            // 608 stitchAndTrim(flat, counts): each surface's flat coordinates, then how many numbers each holds;
            // [0, the shells] or [1, sentence]
            let flat = read_f64s(input.at(0))?;
            let counts = read_f64s(input.at(1))?;
            let mut surfaces: Vec<Vec<f64>> = Vec::with_capacity(counts.len());
            let mut at = 0usize;
            for c in counts {
                let n = c as usize;
                if at + n > flat.len() {
                    return Err(to_typescript("surface counts that run past the coordinates"));
                }
                surfaces.push(flat[at..at + n].to_vec());
                at += n;
            }
            Ok(match stitch_and_trim(&surfaces)? {
                Ok(shells) => Value::Arr(vec![Value::Num(0.0), Value::Arr(shells.into_iter().map(Value::Nums).collect())]),
                Err(msg) => Value::Arr(vec![Value::Num(1.0), Value::Str(msg)]),
            })
        }
        7 => {
            // 607 unfolded(flat triangles): [0, the pieces] with each piece as [outline flat, holes flat each, width,
            // height], or [1, sentence]
            let flat = read_f64s(input.at(0))?;
            Ok(match unfolded(&flat)? {
                Ok(pieces) => Value::Arr(vec![
                    Value::Num(0.0),
                    Value::Arr(
                        pieces
                            .into_iter()
                            .map(|p| {
                                Value::Arr(vec![
                                    Value::Nums(flat_points(&p.outline)),
                                    Value::Arr(p.holes.iter().map(|h| Value::Nums(flat_points(h))).collect()),
                                    Value::Num(p.width),
                                    Value::Num(p.height),
                                ])
                            })
                            .collect(),
                    ),
                ]),
                Err(msg) => Value::Arr(vec![Value::Num(1.0), Value::Str(msg)]),
            })
        }
        9 => {
            // 609 extendedCurve(points flat, closed, atStart, distance, smooth): [0, the points flat] or [1, sentence]
            let flat = read_f64s(input.at(0))?;
            let (closed, at_start) = (num_at(&input, 1)? == 1.0, num_at(&input, 2)? == 1.0);
            let (distance, smooth) = (num_at(&input, 3)?, num_at(&input, 4)? == 1.0);
            Ok(match extended_curve(&triples_of(&flat), closed, at_start, distance, smooth) {
                Ok(points) => Value::Arr(vec![Value::Num(0.0), Value::Nums(flat3(&points))]),
                Err(msg) => Value::Arr(vec![Value::Num(1.0), Value::Str(msg)]),
            })
        }
        10 => {
            // 610 surfaceExtension(mesh points flat, mesh triangles flat, edge point numbers, closed, distance, smooth):
            // [0, the edge's lines flat, the rings flat each]; an edge with no points hands off to the TypeScript
            let points = triples_of(&read_f64s(input.at(0))?);
            let flat_tris = read_f64s(input.at(1))?;
            let tris: Vec<[usize; 3]> = flat_tris.chunks_exact(3).map(|c| [c[0] as usize, c[1] as usize, c[2] as usize]).collect();
            let edge: Vec<usize> = read_f64s(input.at(2))?.iter().map(|&x| x as usize).collect();
            let (closed, distance, smooth) = (num_at(&input, 3)? == 1.0, num_at(&input, 4)?, num_at(&input, 5)? == 1.0);
            let (lines, rings) = surface_extension(&points, &tris, &edge, closed, distance, smooth)?;
            Ok(Value::Arr(vec![Value::Num(0.0), Value::Nums(lines), Value::Arr(rings.iter().map(|r| Value::Nums(flat3(r))).collect())]))
        }
        11 => {
            // 611 rebuiltCurve(points flat, closed, count): [the points flat, the deviation]; a count that is not a whole
            // number of two or more hands off to the TypeScript
            let flat = read_f64s(input.at(0))?;
            let (closed, count) = (num_at(&input, 1)? == 1.0, num_at(&input, 2)?);
            let (pts, deviation) = rebuilt_curve(&triples_of(&flat), closed, count)?;
            Ok(Value::Arr(vec![Value::Nums(flat3(&pts)), Value::Num(deviation)]))
        }
        12 => {
            // 612 rebuiltSurface(triangles flat, u, v): [0, the rings flat each, closedRing, deviation] or [1, sentence]
            let flat = read_f64s(input.at(0))?;
            let (u, v) = (num_at(&input, 1)?, num_at(&input, 2)?);
            Ok(match rebuilt_surface(&flat, u, v)? {
                Ok((rings, closed_ring, deviation)) => Value::Arr(vec![
                    Value::Num(0.0),
                    Value::Arr(rings.iter().map(|r| Value::Nums(flat3(r))).collect()),
                    Value::Bool(closed_ring),
                    Value::Num(deviation),
                ]),
                Err(msg) => Value::Arr(vec![Value::Num(1.0), Value::Str(msg)]),
            })
        }
        13 => {
            // 613 filletSurface(a flat, b flat, radius, section 0 circular 1 linear 2 tangent 3 curvature, flipA, flipB):
            // [0, the rings flat each, closedChain, trimmedA, trimmedB] or [1, sentence]
            let (a, b) = (read_f64s(input.at(0))?, read_f64s(input.at(1))?);
            let kind = match num_at(&input, 3)? as i64 {
                0 => FilletKind::Circular,
                1 => FilletKind::Linear,
                2 => FilletKind::Tangent,
                _ => FilletKind::Curvature,
            };
            let o = FilletOpts { radius: num_at(&input, 2)?, kind, flip_a: num_at(&input, 4)? == 1.0, flip_b: num_at(&input, 5)? == 1.0 };
            Ok(match fillet_surface(&a, &b, &o)? {
                Ok((rings, closed, trimmed_a, trimmed_b)) => Value::Arr(vec![
                    Value::Num(0.0),
                    Value::Arr(rings.iter().map(|r| Value::Nums(flat3(r))).collect()),
                    Value::Bool(closed),
                    Value::Nums(trimmed_a),
                    Value::Nums(trimmed_b),
                ]),
                Err(msg) => Value::Arr(vec![Value::Num(1.0), Value::Str(msg)]),
            })
        }
        14 => {
            // 614 thickenedSurface(triangles flat, thickness, inside): [0, the shell flat] or [1, sentence]
            let flat = read_f64s(input.at(0))?;
            let (thickness, inside) = (num_at(&input, 1)?, num_at(&input, 2)? == 1.0);
            Ok(match thickened_surface(&flat, thickness, inside)? {
                Ok(out) => Value::Arr(vec![Value::Num(0.0), Value::Nums(out)]),
                Err(msg) => Value::Arr(vec![Value::Num(1.0), Value::Str(msg)]),
            })
        }
        15 => {
            // 615 ringSheet(ring flat, up x, y, z): the triangles flat; a ring under three points hands off
            let ring = triples_of(&read_f64s(input.at(0))?);
            let up = [num_at(&input, 1)?, num_at(&input, 2)?, num_at(&input, 3)?];
            Ok(Value::Nums(ring_sheet(&ring, up)?))
        }
        // 616 rimEdges(points x, y, z flat; loops: a count, then each loop's length and its point numbers): [edge count,
        // then per edge: closed 1 or 0, its point count, its point numbers]
        16 => {
            let flat_pts = read_f64s(input.at(0))?;
            if flat_pts.len() % 3 != 0 {
                return Err(to_typescript("the points come in threes"));
            }
            let points: Vec<[f64; 3]> = flat_pts.chunks_exact(3).map(|c| [c[0], c[1], c[2]]).collect();
            let lf = read_f64s(input.at(1))?;
            let malformed = || to_typescript("the loops are a count, then each length and its numbers");
            let count = *lf.first().ok_or_else(malformed)? as usize;
            let mut at = 1usize;
            let mut loops: Vec<Vec<usize>> = Vec::with_capacity(count);
            for _ in 0..count {
                let len = *lf.get(at).ok_or_else(malformed)? as usize;
                at += 1;
                let run = lf.get(at..at + len).ok_or_else(malformed)?;
                loops.push(run.iter().map(|&v| v as usize).collect());
                at += len;
            }
            let edges = rim_cut_edges(&points, &loops);
            let mut out = vec![edges.len() as f64];
            for (closed, pts) in edges {
                out.push(if closed { 1.0 } else { 0.0 });
                out.push(pts.len() as f64);
                out.extend(pts.iter().map(|&p| p as f64));
            }
            Ok(Value::Nums(out))
        }
        _ => Err(format!("no operation {own} in power")),
    }
}

// ---- Rim edges (op 616) -------------------------------------------------------------------------

/// RIM_CORNER: a rim loop turns more than this (30 degrees, in radians) at a corner.
const RIM_CORNER: f64 = (30.0 * std::f64::consts::PI) / 180.0;

/// rimEdges (powerPackShapes.ts): each open loop of the rim cut at its corners into edges. A loop with no corner is one
/// closed edge; otherwise each run from a corner to the next is an open edge (round to itself when there is one corner).
/// Returns (closed, point numbers) for each edge, in the order the TypeScript makes them.
fn rim_cut_edges(points: &[[f64; 3]], loops: &[Vec<usize>]) -> Vec<(bool, Vec<usize>)> {
    let sub3 = |a: [f64; 3], b: [f64; 3]| [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
    let dot3 = |a: [f64; 3], b: [f64; 3]| a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    // unit: a / length, or the zero vector for no length (as powerPackShapes.ts's unit)
    let unit3 = |a: [f64; 3]| {
        let n = js::hypot(&a);
        if n > 0.0 {
            let k = 1.0 / n;
            [a[0] * k, a[1] * k, a[2] * k]
        } else {
            [0.0; 3]
        }
    };
    let mut edges = Vec::new();
    for lp in loops {
        let n = lp.len();
        if n == 0 {
            continue;
        }
        let turn_at = |i: usize| -> f64 {
            let a = unit3(sub3(points[lp[i]], points[lp[(i + n - 1) % n]]));
            let b = unit3(sub3(points[lp[(i + 1) % n]], points[lp[i]]));
            js::acos(js::min(1.0, js::max(-1.0, dot3(a, b))))
        };
        let corners: Vec<usize> = (0..n).filter(|&i| turn_at(i) > RIM_CORNER).collect();
        if corners.is_empty() {
            edges.push((true, lp.clone()));
            continue;
        }
        let m = corners.len();
        for k in 0..m {
            let c = corners[k];
            let next = corners[(k + 1) % m];
            let mut pts = vec![lp[c]];
            let mut i = c;
            while i != next || pts.len() == 1 {
                i = (i + 1) % n;
                pts.push(lp[i]);
                if i == next {
                    break;
                }
            }
            edges.push((false, pts));
        }
    }
    edges
}

// ---- Unfold Surfaces (op 607) -----------------------------------------------

type P2 = [f64; 2];

const CREASE: f64 = (20.0 * std::f64::consts::PI) / 180.0;
/// the most curvature, added over a surface's points in radians, it can have and still count as developable
const CURVED: f64 = (3.0 * std::f64::consts::PI) / 180.0;

/// One flat piece: its outline, anticlockwise, with its longest side along x and its box's corner at 0, 0; the holes in
/// the same frame; and the box's width and height.
pub struct FlatPiece {
    pub outline: Vec<P2>,
    pub holes: Vec<Vec<P2>>,
    pub width: f64,
    pub height: f64,
}

/// A side of a mesh: the corners the first triangle that has it gives, and every triangle that has it.
struct USide {
    a: usize,
    b: usize,
    tris: Vec<usize>,
}

/// The sides of a mesh in the order the TypeScript's Map keeps them.
fn unfold_sides(tris: &[[usize; 3]]) -> Vec<USide> {
    let mut index: HashMap<(usize, usize), usize> = HashMap::new();
    let mut sides: Vec<USide> = Vec::new();
    for (i, t) in tris.iter().enumerate() {
        for k in 0..3 {
            let (a, b) = (t[k], t[(k + 1) % 3]);
            let key = if a < b { (a, b) } else { (b, a) };
            match index.get(&key) {
                Some(&s) => sides[s].tris.push(i),
                None => {
                    index.insert(key, sides.len());
                    sides.push(USide { a, b, tris: vec![i] });
                }
            }
        }
    }
    sides
}

/// find with the halving the TypeScript's parent maps use
fn union_find(parent: &mut [usize], mut i: usize) -> usize {
    while parent[i] != i {
        let g = parent[parent[i]];
        parent[i] = g;
        i = g;
    }
    i
}

/// The triangles in pieces, joined across any side where the faces turn by no more than `most`.
fn groups_by(count: usize, sides: &[USide], turn: &[f64], most: f64) -> Vec<Vec<usize>> {
    let mut parent: Vec<usize> = (0..count).collect();
    for (k, s) in sides.iter().enumerate() {
        if s.tris.len() == 2 && turn[k] <= most {
            let ra = union_find(&mut parent, s.tris[0]);
            let rb = union_find(&mut parent, s.tris[1]);
            parent[ra] = rb;
        }
    }
    let mut slot: HashMap<usize, usize> = HashMap::new();
    let mut groups: Vec<Vec<usize>> = Vec::new();
    for i in 0..count {
        let r = union_find(&mut parent, i);
        match slot.get(&r) {
            Some(&g) => groups[g].push(i),
            None => {
                slot.insert(r, groups.len());
                groups.push(vec![i]);
            }
        }
    }
    groups
}

/// Whether the triangles flatten without stretching: no point inside them curved, but for a cone's one tip.
fn developable(tris: &[[usize; 3]], pts: &[V3], group: &[usize], sides: &[USide]) -> bool {
    let mut inside = vec![false; tris.len()];
    for &g in group {
        inside[g] = true;
    }
    let mut rim = vec![false; pts.len()];
    for s in sides {
        let here = s.tris.iter().filter(|&&t| inside[t]).count();
        if here == 1 || here > 2 {
            rim[s.a] = true;
            rim[s.b] = true;
        }
    }
    let mut angles = vec![0.0f64; pts.len()];
    let mut touched = vec![false; pts.len()];
    for &i in group {
        let t = tris[i];
        for k in 0..3 {
            if rim[t[k]] {
                continue;
            }
            let u = unit(sub(pts[t[(k + 1) % 3]], pts[t[k]]));
            let v = unit(sub(pts[t[(k + 2) % 3]], pts[t[k]]));
            touched[t[k]] = true;
            angles[t[k]] += js::acos(js::min(1.0, js::max(-1.0, dot(u, v))));
        }
    }
    let mut curved: Vec<f64> = (0..pts.len()).filter(|&p| touched[p]).map(|p| (2.0 * std::f64::consts::PI - angles[p]).abs()).collect();
    curved.sort_by(|a, b| b.partial_cmp(a).unwrap_or(std::cmp::Ordering::Equal));
    curved.iter().skip(1).fold(0.0, |n, c| n + c) <= CURVED
}

/// The triangles laid out flat, each hinged to a neighbour across its flattest side; each triangle's corners in the
/// plane, in the order the triangles were placed (the TypeScript's Map order).
fn laid_out(tris: &[[usize; 3]], pts: &[V3], group: &[usize], sides: &[USide], turn: &[f64]) -> Result<Vec<[P2; 3]>, String> {
    let mut inside = vec![false; tris.len()];
    for &g in group {
        inside[g] = true;
    }
    let mut hinges: Vec<usize> = (0..sides.len()).filter(|&k| sides[k].tris.len() == 2 && inside[sides[k].tris[0]] && inside[sides[k].tris[1]]).collect();
    hinges.sort_by(|&p, &q| turn[p].partial_cmp(&turn[q]).unwrap_or(std::cmp::Ordering::Equal));
    let mut parent: Vec<usize> = (0..tris.len()).collect();
    let mut tree: Vec<Vec<usize>> = vec![Vec::new(); tris.len()];
    for &k in &hinges {
        let s = &sides[k];
        let x = union_find(&mut parent, s.tris[0]);
        let y = union_find(&mut parent, s.tris[1]);
        if x == y {
            continue;
        }
        parent[x] = y;
        for &t in &s.tris {
            tree[t].push(k);
        }
    }
    let mut placed: Vec<Option<[P2; 3]>> = vec![None; tris.len()];
    let mut order: Vec<usize> = Vec::new();
    let start = group[0];
    let [p, q, r] = tris[start].map(|i| pts[i]);
    let ab = sub(q, p);
    let along = length(ab);
    let s0 = dot(sub(r, p), ab) / (along * along);
    placed[start] = Some([[0.0, 0.0], [along, 0.0], [s0 * along, length(sub(sub(r, p), scale(ab, s0)))]]);
    order.push(start);
    let mut queue = vec![start];
    while let Some(t) = queue.pop() {
        let flat = placed[t].ok_or_else(|| to_typescript("a triangle laid out before it is placed"))?;
        let corners = tris[t];
        for &k in &tree[t] {
            let side = &sides[k];
            let other = if side.tris[0] == t { side.tris[1] } else { side.tris[0] };
            if placed[other].is_some() {
                continue;
            }
            let (ia, ib) = match (corners.iter().position(|&c| c == side.a), corners.iter().position(|&c| c == side.b)) {
                (Some(a), Some(b)) => (a, b),
                _ => return Err(to_typescript("a side whose corners are not in its triangle")),
            };
            let (pp, qq) = (flat[ia], flat[ib]);
            let third = match (0..3).find(|&m| corners[m] != side.a && corners[m] != side.b) {
                Some(m) => flat[m],
                None => return Err(to_typescript("a triangle with no third corner")),
            };
            let its = tris[other];
            let far = match its.iter().find(|&&v| v != side.a && v != side.b) {
                Some(&v) => v,
                None => return Err(to_typescript("a triangle with no far corner")),
            };
            let d = sub(pts[side.b], pts[side.a]);
            let w = sub(pts[far], pts[side.a]);
            let s = dot(w, d) / dot(d, d);
            let h = length(sub(w, scale(d, s)));
            let (qx, qy) = (qq[0] - pp[0], qq[1] - pp[1]);
            let hn = js::hypot2(qx, qy);
            let n = if hn == 0.0 || hn.is_nan() { 1.0 } else { hn };
            // across the hinge from its neighbour
            let away = if qx * (third[1] - pp[1]) - qy * (third[0] - pp[0]) > 0.0 { -1.0 } else { 1.0 };
            let rr: P2 = [pp[0] + s * qx + (away * h * -qy) / n, pp[1] + s * qy + (away * h * qx) / n];
            let mut out = [[0.0f64; 2]; 3];
            for (m, &v) in its.iter().enumerate() {
                out[m] = if v == side.a {
                    pp
                } else if v == side.b {
                    qq
                } else {
                    rr
                };
            }
            placed[other] = Some(out);
            order.push(other);
            queue.push(other);
        }
    }
    Ok(order.iter().map(|&t| placed[t].unwrap_or([[0.0; 2]; 3])).collect())
}

/// The key a cell number keeps in a Map: -0 is 0 and every NaN is one key, as their strings are.
fn cell_key(v: f64) -> u64 {
    if v.is_nan() {
        f64::NAN.to_bits()
    } else if v == 0.0 {
        0
    } else {
        v.to_bits()
    }
}

/// The index of the point within tol of p (the first in the cells' order), or a new one for it.
fn outline_id(points: &mut Vec<P2>, cells: &mut HashMap<(u64, u64), Vec<usize>>, p: P2, tol: f64) -> Result<usize, String> {
    let (cx, cy) = ((p[0] / (2.0 * tol)).floor(), (p[1] / (2.0 * tol)).floor());
    if cx.is_infinite() || cy.is_infinite() {
        return Err(to_typescript("a point too far off to cell"));
    }
    let mut x = cx - 1.0;
    while x <= cx + 1.0 {
        let mut y = cy - 1.0;
        while y <= cy + 1.0 {
            if let Some(list) = cells.get(&(cell_key(x), cell_key(y))) {
                for &i in list {
                    if js::hypot2(points[i][0] - p[0], points[i][1] - p[1]) <= tol {
                        return Ok(i);
                    }
                }
            }
            y += 1.0;
        }
        x += 1.0;
    }
    points.push(p);
    let id = points.len() - 1;
    cells.entry((cell_key(cx), cell_key(cy))).or_default().push(id);
    Ok(id)
}

/// The outlines of triangles in the plane, as loops running anticlockwise round what they hold.
fn outlines_of(placed: &[[P2; 3]], tol: f64) -> Result<Vec<Vec<P2>>, String> {
    let mut points: Vec<P2> = Vec::new();
    let mut cells: HashMap<(u64, u64), Vec<usize>> = HashMap::new();
    let mut directed: HashSet<(usize, usize)> = HashSet::new();
    let mut all: Vec<(usize, usize)> = Vec::new();
    for c in placed {
        let area = (c[1][0] - c[0][0]) * (c[2][1] - c[0][1]) - (c[2][0] - c[0][0]) * (c[1][1] - c[0][1]);
        let corners = if area >= 0.0 { [c[0], c[1], c[2]] } else { [c[0], c[2], c[1]] };
        let mut ids = [0usize; 3];
        for k in 0..3 {
            ids[k] = outline_id(&mut points, &mut cells, corners[k], tol)?;
        }
        for k in 0..3 {
            let (a, b) = (ids[k], ids[(k + 1) % 3]);
            all.push((a, b));
            directed.insert((a, b));
        }
    }
    let mut next: HashMap<usize, Vec<usize>> = HashMap::new();
    let mut keys: Vec<usize> = Vec::new();
    for &(a, b) in &all {
        if a == b || directed.contains(&(b, a)) {
            continue;
        }
        match next.get_mut(&a) {
            Some(v) => v.push(b),
            None => {
                next.insert(a, vec![b]);
                keys.push(a);
            }
        }
    }
    let mut loops: Vec<Vec<P2>> = Vec::new();
    for &start in &keys {
        while next.get(&start).is_some_and(|v| !v.is_empty()) {
            let mut lp = vec![start];
            let mut at = next.get_mut(&start).and_then(|v| v.pop()).unwrap_or(start);
            while at != start {
                lp.push(at);
                match next.get_mut(&at) {
                    Some(out) if !out.is_empty() => at = out.pop().unwrap_or(start),
                    _ => break,
                }
            }
            if lp.len() >= 3 {
                loops.push(lp.iter().map(|&i| points[i]).collect());
            }
        }
    }
    Ok(loops)
}

/// The loop without the points along a straight run.
fn without_straights(lp: &[P2]) -> Vec<P2> {
    let n = lp.len();
    (0..n)
        .filter(|&i| {
            let (a, p, b) = (lp[(i + n - 1) % n], lp[i], lp[(i + 1) % n]);
            let (ux, uy, vx, vy) = (p[0] - a[0], p[1] - a[1], b[0] - p[0], b[1] - p[1]);
            (ux * vy - uy * vx).abs() > 1e-5 * js::hypot2(ux, uy) * js::hypot2(vx, vy)
        })
        .map(|i| lp[i])
        .collect()
}

/// areaOf: the loop's area, signed
fn area_of(lp: &[P2]) -> f64 {
    let n = lp.len();
    let sum = (0..n).fold(0.0, |acc, i| {
        let (p, q) = (lp[i], lp[(i + 1) % n]);
        acc + p[0] * q[1] - q[0] * p[1]
    });
    sum / 2.0
}

fn flat_points(ps: &[P2]) -> Vec<f64> {
    ps.iter().flat_map(|p| [p[0], p[1]]).collect()
}

/// unfolded: the surface flattened, one piece to each developable group of triangles. Ok(Err) is a sentence.
pub fn unfolded(flat: &[f64]) -> Result<Result<Vec<FlatPiece>, String>, String> {
    let (tol, pts, tris) = stitched(flat)?;
    if tris.is_empty() {
        return Ok(Err("This object shows no faces to unfold.".into()));
    }
    let sides = unfold_sides(&tris);
    let normals: Vec<V3> = tris.iter().map(|t| unit(cross(sub(pts[t[1]], pts[t[0]]), sub(pts[t[2]], pts[t[0]])))).collect();
    let turn: Vec<f64> = sides
        .iter()
        .map(|s| {
            if s.tris.len() == 2 {
                js::acos(js::min(1.0, js::max(-1.0, dot(normals[s.tris[0]], normals[s.tris[1]]))))
            } else {
                std::f64::consts::PI
            }
        })
        .collect();
    // the TypeScript sorts hinges by these; a NaN would make its sort order depend on the engine, so it answers those
    if turn.iter().any(|t| t.is_nan()) {
        return Err(to_typescript("a turn that is not a number"));
    }
    let count = tris.len();
    let whole = groups_by(count, &sides, &turn, std::f64::consts::PI);
    let groups = if whole.iter().all(|g| developable(&tris, &pts, g, &sides)) {
        whole
    } else {
        groups_by(count, &sides, &turn, CREASE)
    };
    if !groups.iter().all(|g| developable(&tris, &pts, g, &sides)) {
        return Ok(Err("This surface is curved two ways and won't flatten without stretching.".into()));
    }
    let mut pieces: Vec<FlatPiece> = Vec::new();
    for g in &groups {
        let placed = laid_out(&tris, &pts, g, &sides, &turn)?;
        let loops: Vec<Vec<P2>> = outlines_of(&placed, tol * 4.0)?.iter().map(|l| without_straights(l)).filter(|l| l.len() >= 3).collect();
        if loops.is_empty() {
            continue;
        }
        let areas: Vec<f64> = loops.iter().map(|l| area_of(l)).collect();
        // the sort below compares these; a NaN or an infinity there would make V8's sort order depend on the engine
        if loops.len() >= 2 && areas.iter().any(|a| !a.is_finite()) {
            return Err(to_typescript("an area that is not a number"));
        }
        // biggest first, the rest in the order they came (a stable sort, as the TypeScript's)
        let mut idx: Vec<usize> = (0..loops.len()).collect();
        idx.sort_by(|&x, &y| areas[y].abs().partial_cmp(&areas[x].abs()).unwrap_or(std::cmp::Ordering::Equal));
        let ordered: Vec<&Vec<P2>> = idx.iter().map(|&i| &loops[i]).collect();
        let outer = ordered[0];
        // square to the page by its longest side
        let mut best = 0.0f64;
        let mut turn_a = 0.0f64;
        for i in 0..outer.len() {
            let (p, q) = (outer[i], outer[(i + 1) % outer.len()]);
            let d = js::hypot2(q[0] - p[0], q[1] - p[1]);
            if d > best + 1e-9 {
                best = d;
                turn_a = js::atan2(q[1] - p[1], q[0] - p[0]);
            }
        }
        let (c, s) = (js::cos(-turn_a), js::sin(-turn_a));
        let round = |p: P2| -> P2 { [p[0] * c - p[1] * s, p[0] * s + p[1] * c] };
        let o: Vec<P2> = outer.iter().map(|&p| round(p)).collect();
        let h: Vec<Vec<P2>> = ordered[1..].iter().map(|l| l.iter().map(|&p| round(p)).collect()).collect();
        let xs: Vec<f64> = o.iter().map(|p| p[0]).collect();
        let ys: Vec<f64> = o.iter().map(|p| p[1]).collect();
        let (x0, y0) = (js::min_of(&xs), js::min_of(&ys));
        let at_origin = |l: &[P2]| -> Vec<P2> { l.iter().map(|p| [p[0] - x0, p[1] - y0]).collect() };
        pieces.push(FlatPiece {
            outline: at_origin(&o),
            holes: h.iter().map(|l| at_origin(l)).collect(),
            width: js::max_of(&xs) - x0,
            height: js::max_of(&ys) - y0,
        });
    }
    if pieces.is_empty() {
        return Ok(Err("This object shows no faces to unfold.".into()));
    }
    Ok(Ok(pieces))
}

// ---- Extend (ops 609, 610) ---------------------------------------------------

const SMOOTH_STEPS: usize = 8;

fn triples_of(flat: &[f64]) -> Vec<V3> {
    flat.chunks_exact(3).map(|c| [c[0], c[1], c[2]]).collect()
}

fn flat3(ps: &[V3]) -> Vec<f64> {
    ps.iter().flat_map(|p| *p).collect()
}

fn num_at(input: &Value, at: usize) -> Result<f64, String> {
    match input.at(at) {
        Value::Num(x) => Ok(*x),
        _ => Err("an argument that is not a number".into()),
    }
}

/// turned(v, n, angle): v turned by `angle` about the unit axis n
fn turned(v: V3, n: V3, angle: f64) -> V3 {
    let (c, s) = (js::cos(angle), js::sin(angle));
    add(add(scale(v, c), scale(cross(n, v), s)), scale(n, dot(n, v) * (1.0 - c)))
}

/// continuing: the points carrying on from the end of the trail by `distance`, straight along `straight` or round the
/// circle through its last three points (the smooth kind only)
fn continuing(trail: &[V3], distance: f64, smooth: bool, straight: Option<V3>) -> Vec<V3> {
    let end = trail[trail.len() - 1];
    let before = trail[trail.len() - 2];
    let way = straight.unwrap_or_else(|| unit(sub(end, before)));
    let steps = if smooth { SMOOTH_STEPS } else { 1 };
    let ahead = || -> Vec<V3> { (0..steps).map(|i| add(end, scale(way, (distance * (i + 1) as f64) / steps as f64))).collect() };
    if !smooth || trail.len() < 3 {
        return ahead();
    }
    let earlier = trail[trail.len() - 3];
    let (u, v) = (sub(before, earlier), sub(end, before));
    let normal = cross(u, v);
    let area = length(normal);
    if area <= 1e-9 * length(u) * length(v) {
        return ahead();
    }
    let n = unit(normal);
    // the circle's centre, from the triangle of the three points
    let (ab, ac) = (sub(before, earlier), sub(end, earlier));
    let across = cross(ab, ac);
    let k = 1.0 / (2.0 * dot(across, across));
    let centre = add(earlier, scale(add(scale(cross(ac, across), dot(ab, ab)), scale(cross(across, ab), dot(ac, ac))), k));
    let radius = length(sub(end, centre));
    let from = sub(end, centre);
    (0..steps).map(|i| add(centre, turned(from, n, (distance * (i + 1) as f64) / steps as f64 / radius))).collect()
}

/// extendedCurve: the curve carried on past one end (Ok), or the sentence for why it can't be (Err)
fn extended_curve(points: &[V3], closed: bool, at_start: bool, distance: f64, smooth: bool) -> Result<Vec<V3>, String> {
    if closed {
        return Err("A closed curve can't be extended.".into());
    }
    let mut pts = points.to_vec();
    if at_start {
        pts.reverse();
    }
    let mut out: Vec<V3> = Vec::new();
    for p in pts {
        if out.last().is_none_or(|&last| length(sub(p, last)) > 1e-6) {
            out.push(p);
        }
    }
    if out.len() < 2 {
        return Err("This curve has no length to carry on from.".into());
    }
    let from = out.len().saturating_sub(3);
    let carried = continuing(&out[from..], distance, smooth, None);
    out.extend(carried);
    if at_start {
        out.reverse();
    }
    Ok(out)
}

/// surfaceExtension: the edge's lines (6 numbers each) and the rings carried out from it, the first being the edge
/// itself. Err hands the input to the TypeScript.
fn surface_extension(points: &[V3], tris: &[[usize; 3]], edge: &[usize], closed: bool, distance: f64, smooth: bool) -> Result<(Vec<f64>, Vec<Vec<V3>>), String> {
    let count = edge.len();
    if count == 0 {
        return Err(to_typescript("an edge with no points"));
    }
    let mut neighbours: Vec<Vec<usize>> = vec![Vec::new(); points.len()];
    let mut third: HashMap<(usize, usize), usize> = HashMap::new();
    for t in tris {
        for k in 0..3 {
            let (a, b, c) = (t[k], t[(k + 1) % 3], t[(k + 2) % 3]);
            for x in [b, c] {
                if !neighbours[a].contains(&x) {
                    neighbours[a].push(x);
                }
            }
            third.insert((a, b), c);
            third.insert((b, a), c);
        }
    }
    let sides_at = |i: usize| -> Vec<(usize, usize)> {
        let mut out = Vec::new();
        if closed || i > 0 {
            out.push((edge[(i + count - 1) % count], edge[i]));
        }
        if closed || i + 1 < count {
            out.push((edge[i], edge[(i + 1) % count]));
        }
        out
    };
    // the way each point of the edge faces off the surface
    let away: Vec<V3> = (0..count)
        .map(|i| {
            let mut sum: V3 = [0.0; 3];
            for (a, b) in sides_at(i) {
                let (pa, pb) = (points[a], points[b]);
                let Some(&tp) = third.get(&(a, b)) else { continue };
                let across = sub(points[tp], pa);
                let along = unit(sub(pb, pa));
                sum = add(sum, unit(sub(scale(along, dot(across, along)), across)));
            }
            unit(sum)
        })
        .collect();
    // the neighbour of `from` that lies most along `way` (more than half), the first of the largest
    let best = |from: usize, way: V3| -> Option<usize> {
        let mut pick = None;
        let mut most = 0.5;
        for &u in &neighbours[from] {
            let c = dot(unit(sub(points[from], points[u])), way);
            if c > most {
                pick = Some(u);
                most = c;
            }
        }
        pick
    };
    // up the surface from one point of the edge, the way it runs on inward
    let trail_of = |i: usize| -> Vec<V3> {
        let v0 = edge[i];
        match best(v0, away[i]) {
            None => vec![sub(points[v0], away[i]), points[v0]],
            Some(v1) => match best(v1, unit(sub(points[v0], points[v1]))) {
                None => vec![points[v1], points[v0]],
                Some(v2) => vec![points[v2], points[v1], points[v0]],
            },
        }
    };
    let carried: Vec<Vec<V3>> = (0..count).map(|i| continuing(&trail_of(i), distance, smooth, if smooth { None } else { Some(away[i]) })).collect();
    let mut rings: Vec<Vec<V3>> = vec![edge.iter().map(|&p| points[p]).collect()];
    for k in 0..carried[0].len() {
        rings.push(carried.iter().map(|c| c[k]).collect());
    }
    let mut lines: Vec<f64> = Vec::new();
    let n_lines = count + usize::from(closed);
    for i in 0..n_lines - 1 {
        lines.extend(points[edge[i]]);
        lines.extend(points[edge[(i + 1) % count]]);
    }
    Ok((lines, rings))
}

/// Curves from the module's input: all their points flat, how many points each has, and whether each closes (1 or 0).
fn curves_arg(input: &Value) -> Result<Vec<Curve>, String> {
    let flat = read_f64s(input.at(0))?;
    let counts = read_f64s(input.at(1))?;
    let closed = read_f64s(input.at(2))?;
    if closed.len() != counts.len() {
        return Err(to_typescript("curves whose closed flags and counts differ"));
    }
    let mut out: Vec<Curve> = Vec::with_capacity(counts.len());
    let mut at = 0usize;
    for (k, &c) in counts.iter().enumerate() {
        let n = c as usize;
        let part = match flat.get(at * 3..(at + n) * 3) {
            Some(p) => p,
            None => return Err(to_typescript("curve points that run past the list")),
        };
        out.push(Curve { points: part.chunks_exact(3).map(|p| [p[0], p[1], p[2]]).collect(), closed: closed[k] == 1.0 });
        at += n;
    }
    Ok(out)
}

/// A curve from the module's input: its points flat, then whether it closes as 1 or 0.
fn curve_arg(input: &Value, at: usize) -> Result<Curve, String> {
    let flat = read_f64s(input.at(at))?;
    let closed = match input.at(at + 1) {
        Value::Num(c) => *c == 1.0,
        _ => return Err("a curve's closed flag must be a number".into()),
    };
    Ok(Curve { points: flat.chunks_exact(3).map(|c| [c[0], c[1], c[2]]).collect(), closed })
}

/// A list of points as arrays of three numbers.
fn point_list(ring: &[V3]) -> Value {
    Value::Arr(ring.iter().map(|p| Value::Nums(p.to_vec())).collect())
}

/// splitByPlane: a triangle cut by the plane through `at` with normal `n`, into its pieces on each side; the triangle
/// itself when it doesn't cross the plane by more than `tol`.
fn split_by_plane(t: &Tri, n: V3, at: V3, tol: f64) -> Vec<Tri> {
    let d = [dot(n, sub(t[0], at)), dot(n, sub(t[1], at)), dot(n, sub(t[2], at))];
    if d.iter().all(|&v| v >= -tol) || d.iter().all(|&v| v <= tol) {
        return vec![*t];
    }
    // the corner alone on its side, or the two that are, as the triangle's corners run
    for k in 0..3 {
        let (i, j, m) = (k, (k + 1) % 3, (k + 2) % 3);
        let (di, dj, dm) = (d[i], d[j], d[m]);
        if di.abs() <= tol {
            // through a corner, across the side opposite
            let p = mix(t[j], t[m], dj / (dj - dm));
            return vec![[t[i], t[j], p], [t[i], p, t[m]]];
        }
        if di * dj < 0.0 && di * dm < 0.0 {
            let p = mix(t[i], t[j], di / (di - dj));
            let q = mix(t[i], t[m], di / (di - dm));
            return vec![[t[i], p, q], [p, t[j], t[m]], [p, t[m], q]];
        }
    }
    vec![*t]
}

/// The normal of a triangle of points, as stitchAndTrim's faces are turned.
fn face_normal_of(points: &[V3], t: [usize; 3]) -> V3 {
    cross(sub(points[t[1]], points[t[0]]), sub(points[t[2]], points[t[0]]))
}

/// find in a union-find (parent is the TypeScript's array; the root is returned)
fn uf_find(parent: &mut [usize], mut i: usize) -> usize {
    while parent[i] != i {
        let p = parent[parent[i]];
        parent[i] = p;
        i = p;
    }
    i
}

/// A side of the welded mesh: its first corners as they are first met, and the triangles on it, in order.
struct StitchSide {
    a: usize,
    b: usize,
    tris: Vec<usize>,
}

/// stitchAndTrim(surfaces): the closed shells, facing out, round the volumes the surfaces enclose (608). Each
/// surface comes in as its flat coordinates, read as triangles the way trianglesOf reads them.
/// Ok(Err(why)) is the sentence the TypeScript returns instead. Hands off what the stitching hands off.
pub fn stitch_and_trim(surfaces: &[Vec<f64>]) -> Result<Result<Vec<Vec<f64>>, String>, String> {
    let lists: Vec<Vec<Tri>> = surfaces.iter().map(|s| triangles_of(s)).collect();
    let all: Vec<V3> = lists.iter().flatten().flat_map(|t| t.iter().copied()).collect();
    let size = size_of(&all);
    let tol = js_max(size * 1e-7, 1e-7);
    // each surface split where another crosses it
    let mut pieces: Vec<f64> = Vec::new();
    for (s, list) in lists.iter().enumerate() {
        for t in list {
            let mut parts: Vec<Tri> = vec![*t];
            for (o, other) in lists.iter().enumerate() {
                if o == s {
                    continue;
                }
                for u in other {
                    if !boxes_meet(t, u, tol) || crossing_of(t, u, tol).is_none() {
                        continue;
                    }
                    let n = unit(normal_of(u));
                    parts = parts.iter().flat_map(|p| split_by_plane(p, n, u[0], tol)).collect();
                }
            }
            for p in &parts {
                for v in p.iter() {
                    pieces.extend_from_slice(v);
                }
            }
        }
    }
    let (_tol, points, tris) = stitched(&pieces)?;
    // sidesOfMesh: the sides in the order first met, each with its triangles
    let mut side_at: HashMap<(usize, usize), usize> = HashMap::new();
    let mut sides: Vec<StitchSide> = Vec::new();
    for (i, t) in tris.iter().enumerate() {
        for k in 0..3 {
            let (a, b) = (t[k], t[(k + 1) % 3]);
            let key = if a < b { (a, b) } else { (b, a) };
            match side_at.get(&key) {
                Some(&s) => sides[s].tris.push(i),
                None => {
                    sides.push(StitchSide { a, b, tris: vec![i] });
                    side_at.insert(key, sides.len() - 1);
                }
            }
        }
    }
    // the flaps: a triangle with a side no other shares goes, and takes its neighbours' share of it
    let n = tris.len();
    let mut by_side: Vec<Vec<usize>> = vec![Vec::new(); n];
    for (si, s) in sides.iter().enumerate() {
        for &t in &s.tris {
            by_side[t].push(si);
        }
    }
    let mut live: Vec<usize> = sides.iter().map(|s| s.tris.len()).collect();
    let mut gone = vec![false; n];
    let mut gone_count = 0usize;
    let mut queue: Vec<usize> = (0..n).collect();
    while let Some(t) = queue.pop() {
        if gone[t] || !by_side[t].iter().any(|&s| live[s] == 1) {
            continue;
        }
        gone[t] = true;
        gone_count += 1;
        for &s in &by_side[t] {
            live[s] -= 1;
            for &u in &sides[s].tris {
                if !gone[u] {
                    queue.push(u);
                }
            }
        }
    }
    if gone_count == n {
        return Ok(Err("These surfaces don't enclose a volume.".into()));
    }
    // both faces of each triangle: 2t its front, 2t + 1 its back; those round one volume join up
    let mut parent: Vec<usize> = (0..2 * n).collect();
    let spoke_of = |s: &StitchSide, t: usize, p: V3, axis: V3| -> Result<V3, String> {
        let far = tris[t].iter().copied().find(|&v| v != s.a && v != s.b).ok_or_else(|| to_typescript("a triangle with no third corner"))?;
        let w = sub(points[far], p);
        Ok(unit(sub(w, scale(axis, dot(w, axis)))))
    };
    for si in 0..sides.len() {
        let s = &sides[si];
        let here: Vec<usize> = s.tris.iter().copied().filter(|&t| !gone[t]).collect();
        if here.len() < 2 {
            continue;
        }
        let (p, q) = (points[s.a], points[s.b]);
        let axis = unit(sub(q, p));
        let e = spoke_of(s, here[0], p, axis)?;
        let f = cross(axis, e);
        let mut round: Vec<(usize, f64)> = Vec::with_capacity(here.len());
        for &t in &here {
            let sp = spoke_of(s, t, p, axis)?;
            let angle = js::atan2(dot(sp, f), dot(sp, e));
            if angle.is_nan() {
                return Err(to_typescript("a spoke with no angle"));
            }
            round.push((t, angle));
        }
        round.sort_by(|x, y| x.1.partial_cmp(&y.1).unwrap_or(std::cmp::Ordering::Equal));
        let len = round.len();
        for i in 0..len {
            let (t, next) = (round[i].0, round[(i + 1) % len].0);
            // the face of each toward the wedge between them, which runs on from t and back from next
            let facing = |tri: usize, way: f64| -> Result<usize, String> {
                let sp = spoke_of(s, tri, p, axis)?;
                let side = dot(face_normal_of(&points, tris[tri]), scale(cross(axis, sp), way));
                Ok(if side > 0.0 { 2 * tri } else { 2 * tri + 1 })
            };
            let key = facing(t, 1.0)?;
            let root_key = uf_find(&mut parent, key);
            let root_next = uf_find(&mut parent, facing(next, -1.0)?);
            parent[root_key] = root_next;
        }
    }
    // the shells, in the order their roots are first met
    let mut shell_at: HashMap<usize, usize> = HashMap::new();
    let mut shells: Vec<Vec<usize>> = Vec::new();
    for t in 0..n {
        if gone[t] {
            continue;
        }
        for h in [2 * t, 2 * t + 1] {
            let root = uf_find(&mut parent, h);
            let idx = match shell_at.get(&root) {
                Some(&i) => i,
                None => {
                    shells.push(Vec::new());
                    shell_at.insert(root, shells.len() - 1);
                    shells.len() - 1
                }
            };
            shells[idx].push(h);
        }
    }
    let mut out: Vec<Vec<f64>> = Vec::new();
    for shell in &shells {
        // each face turned away from the volume it's on: a shell round the outside comes out negative
        let mut flat: Vec<f64> = Vec::new();
        for &h in shell {
            let t = tris[h >> 1];
            let (a, b, c) = (points[t[0]], points[t[1]], points[t[2]]);
            if h & 1 == 1 {
                flat.extend_from_slice(&[a, b, c].concat());
            } else {
                flat.extend_from_slice(&[a, c, b].concat());
            }
        }
        let mut volume = 0.0;
        let mut i = 0;
        while i + 8 < flat.len() {
            let d = |k: usize| flat[i + k] - flat[k % 3];
            let (ax, ay, az, bx, by, bz, cx, cy, cz) = (d(0), d(1), d(2), d(3), d(4), d(5), d(6), d(7), d(8));
            volume += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
            i += 9;
        }
        if volume / 6.0 > size * size * size * 1e-9 {
            out.push(flat);
        }
    }
    if out.is_empty() {
        return Ok(Err("These surfaces don't enclose a volume.".into()));
    }
    Ok(Ok(out))
}


// ---- Rebuild NURBS (ops 611, 612) -------------------------------------------

/// evenPoints: `count` points evenly along a ring (closed, the first point again at its end) or a line
fn even_points(points: &[V3], closed: bool, count: usize) -> Vec<V3> {
    let mut path = points.to_vec();
    if closed {
        path.push(points[0]);
    }
    let shares = shares_of(&path);
    (0..count)
        .map(|i| {
            let t = if closed { i as f64 / count as f64 } else { i as f64 / (count - 1) as f64 };
            point_on(&path, &shares, t)
        })
        .collect()
}

/// distanceToSegment: how far a point is from a segment
fn distance_to_segment(p: V3, a: V3, b: V3) -> f64 {
    let ab = sub(b, a);
    let span = dot(ab, ab);
    let t = if span > 0.0 { js_min(1.0, js_max(0.0, dot(sub(p, a), ab) / span)) } else { 0.0 };
    length(sub(p, add(a, scale(ab, t))))
}

/// rebuiltCurve(c, count): the curve with `count` points evenly along it, and the farthest any old point is from it (611).
/// Hands off a count that is not a whole number of two or more, fewer than two points, and a coordinate that is not finite.
fn rebuilt_curve(points: &[V3], closed: bool, count: f64) -> Result<(Vec<V3>, f64), String> {
    if count.fract() != 0.0 || count < 2.0 || points.len() < 2 || points.iter().any(|p| p.iter().any(|v| !v.is_finite())) {
        return Err(to_typescript("a rebuild the TypeScript answers"));
    }
    let n = count as usize;
    let pts = even_points(points, closed, n);
    let m = if closed { n } else { n - 1 };
    let mut deviation = 0.0f64;
    for p in points {
        let mut near = f64::INFINITY;
        for i in 0..m {
            near = js_min(near, distance_to_segment(*p, pts[i], pts[(i + 1) % n]));
        }
        deviation = js_max(deviation, near);
    }
    Ok((pts, deviation))
}

/// nearestOnMesh: the nearest point to p on any triangle, and which triangle (the first of the nearest on a tie)
fn nearest_on_mesh(p: V3, tris: &[Tri]) -> (V3, usize) {
    let mut best = tris[0][0];
    let mut tri = 0usize;
    let mut best_d = f64::INFINITY;
    for (i, t) in tris.iter().enumerate() {
        let q = nearest_on_triangle(p, t);
        let d = length(sub(q, p));
        if d < best_d {
            best = q;
            tri = i;
            best_d = d;
        }
    }
    (best, tri)
}

/// A rim edge: its point numbers and whether it runs round (rimEdges in powerPackShapes.ts)
struct RimEdgeN {
    points: Vec<usize>,
    closed: bool,
}

/// rimEdges(mesh): the open loops of the mesh, each cut at its corners (a turn past 30 degrees) into edges
fn rim_edges(points: &[V3], tris: &[[usize; 3]]) -> Vec<RimEdgeN> {
    let rim_corner: f64 = (30.0 * std::f64::consts::PI) / 180.0;
    let mut edges = Vec::new();
    for lp in open_loops(tris) {
        let n = lp.len();
        let turn_at = |i: usize| -> f64 {
            let a = unit(sub(points[lp[i]], points[lp[(i + n - 1) % n]]));
            let b = unit(sub(points[lp[(i + 1) % n]], points[lp[i]]));
            js::acos(js::min(1.0, js::max(-1.0, dot(a, b))))
        };
        let corners: Vec<usize> = (0..n).filter(|&i| turn_at(i) > rim_corner).collect();
        if corners.is_empty() {
            edges.push(RimEdgeN { points: lp, closed: true });
            continue;
        }
        for (k, &c) in corners.iter().enumerate() {
            let next = corners[(k + 1) % corners.len()];
            let mut pts = vec![lp[c]];
            let mut i = c;
            while i != next || pts.len() == 1 {
                i = (i + 1) % n;
                pts.push(lp[i]);
                if i == next {
                    break;
                }
            }
            edges.push(RimEdgeN { points: pts, closed: false });
        }
    }
    edges
}

/// rebuiltSurface(triangles, u, v): the grid of u by v points on the surface, as rings, and the farthest any old point
/// is from the new grid (612). A sentence for a surface of another shape; hands off what the TypeScript answers itself.
fn rebuilt_surface(flat: &[f64], u: f64, v: f64) -> Result<Result<(Vec<Vec<V3>>, bool, f64), String>, String> {
    if u.fract() != 0.0 || v.fract() != 0.0 || u < 2.0 || v < 2.0 {
        return Err(to_typescript("a grid the TypeScript answers"));
    }
    let (u, v) = (u as usize, v as usize);
    let (_, points, tri_list) = stitched(flat)?;
    let tris: Vec<[usize; 3]> = tri_list;
    let edges = rim_edges(&points, &tris);
    let tri_pts: Vec<Tri> = tris.iter().map(|t| [points[t[0]], points[t[1]], points[t[2]]]).collect();
    if tri_pts.is_empty() {
        return Err(to_typescript("a surface with no triangles"));
    }
    let on = |p: V3| -> V3 { nearest_on_mesh(p, &tri_pts).0 };
    let line = |e: &RimEdgeN| -> Vec<V3> { e.points.iter().map(|&i| points[i]).collect() };
    let mut rings: Vec<Vec<V3>>;
    let mut closed_ring = false;
    if edges.len() == 2 && edges.iter().all(|e| e.closed) {
        closed_ring = true;
        if edges.iter().any(|e| e.points.len() < 2) {
            return Err(to_typescript("an edge with too few points"));
        }
        let a = even_points(&line(&edges[0]), true, u);
        let b = even_points(&line(&edges[1]), true, u);
        // the second run the same way as the first, from the nearest point
        let fit = |list: &[V3]| -> (Vec<V3>, f64) {
            let mut best_at = 0usize;
            let mut cost = f64::INFINITY;
            for s in 0..u {
                let mut sum = 0.0f64;
                for i in 0..u {
                    sum += length(sub(a[i], list[(i + s) % u]));
                }
                if sum < cost {
                    best_at = s;
                    cost = sum;
                }
            }
            ((0..u).map(|i| list[(i + best_at) % u]).collect(), cost)
        };
        let (same_list, same_cost) = fit(&b);
        let rev: Vec<V3> = b.iter().rev().copied().collect();
        let (other_list, other_cost) = fit(&rev);
        let c = if same_cost <= other_cost { same_list } else { other_list };
        rings = (0..v)
            .map(|j| {
                (0..u)
                    .map(|i| {
                        if j == 0 {
                            a[i]
                        } else if j == v - 1 {
                            c[i]
                        } else {
                            on(mix(a[i], c[i], j as f64 / (v - 1) as f64))
                        }
                    })
                    .collect()
            })
            .collect();
    } else if edges.len() == 4 && edges.iter().all(|e| !e.closed) {
        if edges.iter().any(|e| e.points.len() < 2) {
            return Err(to_typescript("an edge with too few points"));
        }
        let sides: Vec<Vec<V3>> = edges.iter().map(line).collect();
        let shares: Vec<Vec<f64>> = sides.iter().map(|s| shares_of(s)).collect();
        let (a0, b0, c0, d0) = (sides[0][0], sides[1][0], sides[2][0], sides[3][0]);
        let at = |s: f64, t: f64| -> V3 {
            let bottom = point_on(&sides[0], &shares[0], s);
            let top = point_on(&sides[2], &shares[2], 1.0 - s);
            let left = point_on(&sides[3], &shares[3], 1.0 - t);
            let right = point_on(&sides[1], &shares[1], t);
            sub(add(mix(bottom, top, t), mix(left, right, s)), mix(mix(a0, b0, s), mix(d0, c0, s), t))
        };
        rings = (0..v)
            .map(|j| (0..u).map(|i| on(at(i as f64 / (u - 1) as f64, j as f64 / (v - 1) as f64))).collect())
            .collect();
    } else {
        return Ok(Err("Rebuild NURBS takes a surface with four sides, or a tube with two open ends.".into()));
    }
    let mut made: Vec<Tri> = Vec::new();
    for j in 0..v - 1 {
        for i in 0..(if closed_ring { u } else { u - 1 }) {
            let k = (i + 1) % u;
            made.push([rings[j][i], rings[j][k], rings[j + 1][k]]);
            made.push([rings[j][i], rings[j + 1][k], rings[j + 1][i]]);
        }
    }
    if made.is_empty() {
        return Err(to_typescript("a grid with no triangles"));
    }
    let mut deviation = 0.0f64;
    for p in &points {
        deviation = js_max(deviation, length(sub(*p, nearest_on_mesh(*p, &made).0)));
    }
    Ok(Ok((rings, closed_ring, deviation)))
}

// ---- Thicken a surface and ring sheet (ops 614, 615) --------------------------

/// facingOneWay(mesh): the faces turned so neighbours face the same way; None when a side has more than two faces
fn facing_one_way(tris: &[[usize; 3]]) -> Option<Vec<[usize; 3]>> {
    let mut sides: HashMap<(usize, usize), Vec<usize>> = HashMap::new();
    for (i, t) in tris.iter().enumerate() {
        for k in 0..3 {
            let (a, b) = (t[k], t[(k + 1) % 3]);
            sides.entry((a.min(b), a.max(b))).or_default().push(i);
        }
    }
    if sides.values().any(|on| on.len() > 2) {
        return None;
    }
    let mut list: Vec<[usize; 3]> = tris.to_vec();
    let mut seen = vec![false; list.len()];
    for start in 0..list.len() {
        if seen[start] {
            continue;
        }
        seen[start] = true;
        let mut piece = vec![start];
        let mut turned = 0usize;
        let mut n = 0usize;
        while n < piece.len() {
            let t = list[piece[n]];
            for k in 0..3 {
                let (a, b) = (t[k], t[(k + 1) % 3]);
                let on = sides[&(a.min(b), a.max(b))].clone();
                for j in on {
                    if seen[j] {
                        continue;
                    }
                    seen[j] = true;
                    let other = list[j];
                    // sides shared the same way round mean the faces fold over each other
                    if (0..3).any(|m| other[m] == a && other[(m + 1) % 3] == b) {
                        list[j] = [other[0], other[2], other[1]];
                        turned += 1;
                    }
                    piece.push(j);
                }
            }
            n += 1;
        }
        if turned * 2 > piece.len() {
            for &i in &piece {
                list[i] = [list[i][0], list[i][2], list[i][1]];
            }
        }
    }
    Some(list)
}

/// thickenedSurface(triangles, thickness, inside): the closed shell (614), flat, or a sentence for what can't be
/// thickened. Hands off a surface with a coordinate that is not finite.
pub(crate) fn thickened_surface(flat: &[f64], thickness: f64, inside: bool) -> Result<Result<Vec<f64>, String>, String> {
    let (_, points, tris) = stitched(flat)?;
    if tris.is_empty() {
        return Ok(Err("That surface has no faces to thicken.".into()));
    }
    let list = match facing_one_way(&tris) {
        Some(l) => l,
        None => return Ok(Err("That surface has a side shared by more than two faces, so it can't be thickened.".into())),
    };
    let mut ways: Vec<Vec<V3>> = vec![Vec::new(); points.len()];
    for t in &list {
        let n = unit(normal_of(&[points[t[0]], points[t[1]], points[t[2]]]));
        for &v in t {
            if !ways[v].iter().any(|w| dot(*w, n) > 1.0 - 1e-9) {
                ways[v].push(n);
            }
        }
    }
    let moved: Vec<V3> = (0..points.len())
        .map(|i| {
            let sum = ways[i].iter().fold([0.0, 0.0, 0.0], |a, w| add(a, *w));
            let along = unit(sum);
            // sharper than this and the corner would run far past the fold
            let least = ways[i].iter().fold(f64::INFINITY, |m, w| js_min(m, dot(along, *w)));
            let stretch = 1.0 / js_max(0.25, least);
            add(points[i], scale(along, (if inside { -thickness } else { thickness }) * stretch))
        })
        .collect();
    for t in &list {
        let before = normal_of(&[points[t[0]], points[t[1]], points[t[2]]]);
        let after = normal_of(&[moved[t[0]], moved[t[1]], moved[t[2]]]);
        if dot(before, after) <= 0.0 {
            return Ok(Err("The shell's too thick for this surface: its faces would cross.".into()));
        }
    }
    let (over, under) = if inside { (&points, &moved) } else { (&moved, &points) };
    let mut out: Vec<f64> = Vec::new();
    // the sides, in the order the first face meets them; a side kept by one face only is open
    let mut open_at: HashMap<(usize, usize), usize> = HashMap::new();
    let mut open: Vec<Option<(usize, usize)>> = Vec::new();
    for t in &list {
        out.extend(over[t[0]]);
        out.extend(over[t[1]]);
        out.extend(over[t[2]]);
        out.extend(under[t[2]]);
        out.extend(under[t[1]]);
        out.extend(under[t[0]]);
        for k in 0..3 {
            let (a, b) = (t[k], t[(k + 1) % 3]);
            let key = (a.min(b), a.max(b));
            match open_at.get(&key) {
                Some(&at) => open[at] = None,
                None => {
                    open_at.insert(key, open.len());
                    open.push(Some((a, b)));
                }
            }
        }
    }
    for side in open.iter().flatten() {
        let (a, b) = *side;
        out.extend(over[b]);
        out.extend(over[a]);
        out.extend(under[a]);
        out.extend(over[b]);
        out.extend(under[a]);
        out.extend(under[b]);
    }
    Ok(Ok(out))
}

/// ringSheet(ring, up): the flat ring's triangles, turned to look toward `up`'s side (615), flat
fn ring_sheet(ring: &[V3], up: V3) -> Result<Vec<f64>, String> {
    if ring.len() < 3 {
        return Err(to_typescript("a ring with fewer than three points"));
    }
    let round: Vec<V3> = if dot(ring_normal(ring), up) < 0.0 { ring.iter().rev().copied().collect() } else { ring.to_vec() };
    let mut out = Vec::new();
    for t in cap_triangles(&round) {
        out.extend(round[t[0]]);
        out.extend(round[t[1]]);
        out.extend(round[t[2]]);
    }
    Ok(out)
}

// ---- Fillet a surface (op 613) ------------------------------------------------

/// The section kinds of powerPackShapes' FilletSection: 0 circular, 1 linear, 2 tangent, 3 curvature.
#[derive(Clone, Copy, PartialEq)]
enum FilletKind {
    Circular,
    Linear,
    Tangent,
    Curvature,
}

struct FilletOpts {
    radius: f64,
    kind: FilletKind,
    flip_a: bool,
    flip_b: bool,
}

/// offsetMesh(mesh, distance, flip): the triangles moved along their normals, each point by the average of the faces at it.
fn offset_tris(points: &[V3], tris: &[[usize; 3]], distance: f64, flip: bool) -> Vec<Tri> {
    let sign = if flip { -1.0 } else { 1.0 };
    let normals: Vec<V3> = tris.iter().map(|t| scale(unit(normal_of(&[points[t[0]], points[t[1]], points[t[2]]])), sign)).collect();
    let mut sum: Vec<V3> = vec![[0.0, 0.0, 0.0]; points.len()];
    for (i, t) in tris.iter().enumerate() {
        for &v in t {
            sum[v] = add(sum[v], normals[i]);
        }
    }
    let moved: Vec<V3> = points.iter().enumerate().map(|(i, &p)| add(p, scale(unit(sum[i]), distance))).collect();
    tris.iter().map(|t| [moved[t[0]], moved[t[1]], moved[t[2]]]).collect()
}

/// Joins two segment ends into the adjacency lists: each key in the order it first gets a neighbour (a Map of Sets).
fn add_link(nbrs: &mut Vec<Vec<usize>>, keys: &mut Vec<usize>, a: usize, b: usize) {
    let need = a.max(b) + 1;
    if nbrs.len() < need {
        nbrs.resize(need, Vec::new());
    }
    for (x, y) in [(a, b), (b, a)] {
        if nbrs[x].is_empty() {
            keys.push(x);
        }
        if !nbrs[x].contains(&y) {
            nbrs[x].push(y);
        }
    }
}

/// The id of the first point within `tol` of `p` (idOf in longestChain), adding `p` when none is.
fn chain_id(points: &mut Vec<V3>, p: V3, tol: f64) -> usize {
    if let Some(i) = points.iter().position(|&q| length(sub(q, p)) <= tol) {
        return i;
    }
    points.push(p);
    points.len() - 1
}

/// longestChain(segments, tol): the longest run of segments joined end to end, and whether it comes round to its start.
/// None when there are no segments.
fn longest_chain(segments: &[(V3, V3)], tol: f64) -> Option<(Vec<V3>, bool)> {
    let mut points: Vec<V3> = Vec::new();
    let mut nbrs: Vec<Vec<usize>> = Vec::new();
    let mut keys: Vec<usize> = Vec::new();
    for (p, q) in segments {
        let a = chain_id(&mut points, *p, tol);
        let b = chain_id(&mut points, *q, tol);
        if a == b {
            continue;
        }
        add_link(&mut nbrs, &mut keys, a, b);
    }
    let mut starts = keys.clone();
    starts.sort_by_key(|&k| nbrs[k].len());
    let mut seen = vec![false; nbrs.len()];
    let mut best: Option<(Vec<V3>, bool, f64)> = None;
    for &start in &starts {
        if seen[start] {
            continue;
        }
        let mut chain = vec![start];
        seen[start] = true;
        let mut at = start;
        while let Some(on) = nbrs[at].iter().copied().find(|&n| !seen[n]) {
            chain.push(on);
            seen[on] = true;
            at = on;
        }
        let closed = chain.len() > 2 && nbrs[chain[chain.len() - 1]].contains(&start);
        let mut run = 0.0;
        for i in 1..chain.len() {
            run += length(sub(points[chain[i]], points[chain[i - 1]]));
        }
        if best.as_ref().map_or(true, |b| run > b.2) {
            best = Some((chain.iter().map(|&i| points[i]).collect(), closed, run));
        }
    }
    best.map(|(p, closed, _)| (p, closed))
}

/// filletSection(centre, a, b, o): one cross section from foot to foot about the ball's centre.
fn fillet_section(centre: V3, a: V3, b: V3, kind: FilletKind) -> Vec<V3> {
    let (ua, ub) = (sub(a, centre), sub(b, centre));
    let angle = js::acos(js::min(1.0, js::max(-1.0, dot(unit(ua), unit(ub)))));
    let axis = unit(cross(ua, ub));
    let steps: Vec<f64> = (0..=12).map(|i| i as f64 / 12.0).collect();
    if kind == FilletKind::Linear {
        return steps.iter().map(|&t| mix(a, b, t)).collect();
    }
    if kind == FilletKind::Circular || length(axis) == 0.0 {
        return steps.iter().map(|&t| add(centre, turned(ua, axis, angle * t))).collect();
    }
    // leaving each surface along it, as the arc does
    let ta = unit(cross(axis, ua));
    let tb = unit(cross(axis, ub));
    let reach = length(sub(b, a));
    if kind == FilletKind::Tangent {
        let (p1, p2) = (add(a, scale(ta, reach / 3.0)), sub(b, scale(tb, reach / 3.0)));
        return steps
            .iter()
            .map(|&t| mix(mix(mix(a, p1, t), mix(p1, p2, t), t), mix(mix(p1, p2, t), mix(p2, b, t), t), t))
            .collect();
    }
    // no bend at either end: the first and last three control points in a line
    let control = [
        a,
        add(a, scale(ta, reach / 5.0)),
        add(a, scale(ta, (2.0 * reach) / 5.0)),
        sub(b, scale(tb, (2.0 * reach) / 5.0)),
        sub(b, scale(tb, reach / 5.0)),
        b,
    ];
    steps
        .iter()
        .map(|&t| {
            let mut row: Vec<V3> = control.to_vec();
            while row.len() > 1 {
                row = (1..row.len()).map(|i| mix(row[i - 1], row[i], t)).collect();
            }
            row[0]
        })
        .collect()
}

/// trimmedBy(tris, feet, towards, closed, tol): the surface less what lies toward the fillet from the line of its feet,
/// as flat corners.
fn trimmed_by(tris: &[Tri], feet: &[V3], towards: &[V3], closed: bool, tol: f64) -> Vec<f64> {
    let n = feet.len();
    let count = if closed { n } else { n - 1 };
    let walls: Vec<(V3, V3, V3)> = (0..count)
        .map(|i| {
            let j = (i + 1) % n;
            let along = unit(sub(feet[j], feet[i]));
            let way = add(towards[i], towards[j]);
            (feet[i], feet[j], unit(sub(way, scale(along, dot(way, along)))))
        })
        .collect();
    let mut out: Vec<f64> = Vec::new();
    let reach = tol * 4.0;
    for t in tris {
        let mut parts: Vec<Tri> = vec![*t];
        for &(wa, wb, wm) in &walls {
            // only where the foot line passes over this triangle
            let q = nearest_on_triangle(mix(wa, wb, 0.5), t);
            let near = js_min(js_min(distance_to_segment(q, wa, wb), length(sub(nearest_on_triangle(wa, t), wa))), length(sub(nearest_on_triangle(wb, t), wb)));
            if near > reach {
                continue;
            }
            parts = parts.iter().flat_map(|p| split_by_plane(p, wm, wa, tol)).collect();
        }
        for p in &parts {
            let c = scale(add(add(p[0], p[1]), p[2]), 1.0 / 3.0);
            let mut near = walls[0];
            let mut d = f64::INFINITY;
            for w in &walls {
                let e = distance_to_segment(c, w.0, w.1);
                if e < d {
                    near = *w;
                    d = e;
                }
            }
            if dot(sub(c, near.0), near.2) <= tol {
                for v in p {
                    out.extend(*v);
                }
            }
        }
    }
    out
}

/// filletSurface(a, b, o): the rolling-ball fillet's rings, whether its centre line closes, and what each surface keeps.
/// Ok(Err) is the sentence the TypeScript returns; an input the stitching hands off goes to the TypeScript.
fn fillet_surface(a: &[f64], b: &[f64], o: &FilletOpts) -> Result<Result<(Vec<Vec<V3>>, bool, Vec<f64>, Vec<f64>), String>, String> {
    let (_, pa, ia) = stitched(a)?;
    let (_, pb, ib) = stitched(b)?;
    let tris_a: Vec<Tri> = ia.iter().map(|t| [pa[t[0]], pa[t[1]], pa[t[2]]]).collect();
    let tris_b: Vec<Tri> = ib.iter().map(|t| [pb[t[0]], pb[t[1]], pb[t[2]]]).collect();
    let mut both = pa.clone();
    both.extend(pb.iter().copied());
    let tol = js_max(size_of(&both) * 1e-6, 1e-6);
    let oa = offset_tris(&pa, &ia, o.radius, o.flip_a);
    let ob = offset_tris(&pb, &ib, o.radius, o.flip_b);
    let mut segments: Vec<(V3, V3)> = Vec::new();
    for u in &oa {
        for w in &ob {
            if !boxes_meet(u, w, tol) {
                continue;
            }
            if let Some(s) = crossing_of(u, w, tol * 1e-2) {
                segments.push(s);
            }
        }
    }
    let (points, closed) = match longest_chain(&segments, tol * 10.0) {
        Some(c) if c.0.len() >= 2 => c,
        _ => return Ok(Err("The surfaces are too far apart for this radius. Try a smaller one or reverse a normal.".into())),
    };
    let feet_a: Vec<V3> = points.iter().map(|&c| nearest_on_mesh(c, &tris_a).0).collect();
    let feet_b: Vec<V3> = points.iter().map(|&c| nearest_on_mesh(c, &tris_b).0).collect();
    let mut rings: Vec<Vec<V3>> = points.iter().enumerate().map(|(i, &c)| fillet_section(c, feet_a[i], feet_b[i], o.kind)).collect();
    if closed {
        let first = rings[0].clone();
        rings.push(first);
    }
    let towards_a: Vec<V3> = points
        .iter()
        .enumerate()
        .map(|(i, &c)| {
            let arm = sub(feet_b[i], feet_a[i]);
            let face = unit(sub(c, feet_a[i]));
            sub(arm, scale(face, dot(arm, face)))
        })
        .collect();
    let towards_b: Vec<V3> = points
        .iter()
        .enumerate()
        .map(|(i, &c)| {
            let arm = sub(feet_a[i], feet_b[i]);
            let face = unit(sub(c, feet_b[i]));
            sub(arm, scale(face, dot(arm, face)))
        })
        .collect();
    let trimmed_a = trimmed_by(&tris_a, &feet_a, &towards_a, closed, tol);
    let trimmed_b = trimmed_by(&tris_b, &feet_b, &towards_b, closed, tol);
    Ok(Ok((rings, closed, trimmed_a, trimmed_b)))
}
