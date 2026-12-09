//! The geometry of read.ts's beam lattices and clipping meshes (its vector helpers, the clipping solid and its grid,
//! the ray test that says which side of a closed mesh a point is on, and the convex cuts), step for step, with
//! JavaScript's Math (rodeo_format::js) wherever read.ts uses Math.

use crate::model::{ObjectDef, TexGroup};
use rodeo_format::js;
use std::collections::HashMap;

pub type V3 = [f64; 3];

pub fn sub(a: V3, b: V3) -> V3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
pub fn dot3(a: V3, b: V3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
pub fn cross3(a: V3, b: V3) -> V3 {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}
pub fn hypot3(a: V3) -> f64 {
    js::hypot3(a[0], a[1], a[2])
}
pub fn lerp3(a: V3, b: V3, t: f64) -> V3 {
    [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
}
pub fn unit3(a: V3) -> V3 {
    let l = hypot3(a);
    [a[0] / l, a[1] / l, a[2] / l]
}

/// The clipping modes: inside keeps the lattice within the clipping mesh, outside keeps the lattice beyond it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ClipMode {
    Inside,
    Outside,
}

impl ClipMode {
    pub fn name(self) -> &'static str {
        match self {
            ClipMode::Inside => "inside",
            ClipMode::Outside => "outside",
        }
    }
}

/// Which side of a solid a point is on.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Side {
    In,
    Out,
    On,
}

/// A closed triangle mesh a lattice is clipped by (read.ts's Solid): corners, normals, the colour each triangle
/// names, a grid of the triangles' boxes, and the ray directions the inside test uses (taken once).
pub struct Solid {
    pub count: usize,
    pub corners: Vec<f64>,
    pub normals: Vec<f64>,
    pub colours: Vec<(Option<String>, f64)>,
    pub min: V3,
    pub max: V3,
    pub scale: f64,
    pub n: usize,
    pub cells: Vec<Vec<usize>>,
    pub stamp: Vec<u32>,
    /// read.ts's `now`, a JavaScript number (it counts past 2^32 as a number, the stamps wrap as Uint32Array does)
    pub now: f64,
    pub e1len: Vec<f64>,
    pub e2len: Vec<f64>,
    pub ray_dirs: [V3; 3],
    pub ray_lens: [f64; 3],
}

/// Barycentric slack: a line this close to an edge or corner of a triangle counts as meeting that edge.
pub const EDGE_EPS: f64 = 1e-9;

/// The triangles of the solid whose corners have a finite x, y and z each (read.ts's usable).
pub fn usable(obj: &ObjectDef, v: f64) -> bool {
    let nv = obj.xyz.len() / 3;
    v.trunc() == v && v.is_finite() && v >= 0.0 && v < nv as f64 && obj.xyz[3 * v as usize].is_finite() && obj.xyz[3 * v as usize + 1].is_finite() && obj.xyz[3 * v as usize + 2].is_finite()
}

/// A clipping mesh as a solid, or the reason it is not one (read.ts's solidOf).
pub fn solid_of(obj: &ObjectDef, tex_groups: &HashMap<String, TexGroup>) -> Result<Solid, String> {
    let faces = &obj.tris;
    if faces.is_empty() {
        return Err("it has no triangles".into());
    }
    let nv = (obj.xyz.len() / 3) as u64;
    // the edges in the order they first appear, each with its count (read.ts's Map, insertion order)
    let mut edge_index: HashMap<u64, usize> = HashMap::new();
    let mut edge_uses: Vec<u32> = Vec::new();
    for t in faces {
        let [a, b, c] = t.v;
        if !(a != b && b != c && a != c && usable(obj, a) && usable(obj, b) && usable(obj, c)) {
            return Err("a triangle is malformed".into());
        }
        for (p, q) in [(a, b), (b, c), (c, a)] {
            let (lo, hi) = (js::min(p, q), js::max(p, q));
            let key = lo as u64 * nv + hi as u64;
            match edge_index.get(&key) {
                Some(&k) => edge_uses[k] += 1,
                None => {
                    edge_index.insert(key, edge_uses.len());
                    edge_uses.push(1);
                }
            }
        }
    }
    for &uses in &edge_uses {
        if uses != 2 {
            return Err(format!("an edge is used by {} {}, not two", uses, if uses == 1 { "triangle" } else { "triangles" }));
        }
    }

    let count = faces.len();
    let mut corners = vec![0.0f64; 9 * count];
    let mut normals = vec![0.0f64; 3 * count];
    let mut colours: Vec<(Option<String>, f64)> = Vec::with_capacity(count);
    let mut min: V3 = [f64::INFINITY; 3];
    let mut max: V3 = [f64::NEG_INFINITY; 3];
    for (i, t) in faces.iter().enumerate() {
        let q: [V3; 3] = t.v.map(|v| {
            let v = v as usize;
            [obj.xyz[3 * v], obj.xyz[3 * v + 1], obj.xyz[3 * v + 2]]
        });
        for (k, c) in q.iter().enumerate() {
            for j in 0..3 {
                corners[9 * i + 3 * k + j] = c[j];
                min[j] = js::min(min[j], c[j]);
                max[j] = js::max(max[j], c[j]);
            }
        }
        let nn = cross3(sub(q[1], q[0]), sub(q[2], q[0]));
        normals[3 * i..3 * i + 3].copy_from_slice(&nn);
        let pid = match &t.pid {
            Some(p) if tex_groups.contains_key(p) => None,
            other => other.clone(),
        };
        colours.push((pid, t.p[0]));
    }
    let n = js::max(1.0, js::min(32.0, js::round(js::cbrt(count as f64)))) as usize;
    let mut solid = Solid {
        count,
        corners,
        normals,
        colours,
        min,
        max,
        scale: hypot3(sub(max, min)),
        n,
        cells: vec![Vec::new(); n * n * n],
        stamp: vec![0u32; count],
        now: 0.0,
        e1len: vec![0.0; count],
        e2len: vec![0.0; count],
        ray_dirs: [unit3([1.0, 0.031, 0.047]), unit3([0.043, 1.0, 0.027]), unit3([0.029, 0.051, 1.0])],
        ray_lens: [0.0; 3],
    };
    for r in 0..3 {
        solid.ray_lens[r] = hypot3(solid.ray_dirs[r]);
    }
    for i in 0..count {
        let k = 9 * i;
        let c = &solid.corners;
        solid.e1len[i] = js::hypot3(c[k + 3] - c[k], c[k + 4] - c[k + 1], c[k + 5] - c[k + 2]);
        solid.e2len[i] = js::hypot3(c[k + 6] - c[k], c[k + 7] - c[k + 1], c[k + 8] - c[k + 2]);
    }
    for i in 0..count {
        let (lo, hi) = box_of(&solid, i);
        let (x0, x1) = cell_range(&solid, 0, lo, hi);
        let (y0, y1) = cell_range(&solid, 1, lo, hi);
        let (z0, z1) = cell_range(&solid, 2, lo, hi);
        for z in z0..=z1 {
            for y in y0..=y1 {
                for x in x0..=x1 {
                    let cell = x + n * (y + n * z);
                    solid.cells[cell].push(i);
                }
            }
        }
    }
    Ok(solid)
}

/// A triangle's box: its lowest and highest corner.
pub fn box_of(s: &Solid, i: usize) -> (V3, V3) {
    let k = 9 * i;
    let xs = [s.corners[k], s.corners[k + 3], s.corners[k + 6]];
    let ys = [s.corners[k + 1], s.corners[k + 4], s.corners[k + 7]];
    let zs = [s.corners[k + 2], s.corners[k + 5], s.corners[k + 8]];
    ([js::min_of(&xs), js::min_of(&ys), js::min_of(&zs)], [js::max_of(&xs), js::max_of(&ys), js::max_of(&zs)])
}

/// The first and last grid cell along `axis` that a box from lo to hi reaches (NaN where the box's values are NaN:
/// no cell, as the JavaScript loops give none).
fn cell_range(s: &Solid, axis: usize, lo: V3, hi: V3) -> (usize, usize) {
    let size = s.max[axis] - s.min[axis];
    let n = s.n;
    let at = |v: f64| -> f64 {
        if size > 0.0 {
            js::min((n - 1) as f64, js::max(0.0, (((v - s.min[axis]) / size) * n as f64).floor()))
        } else {
            0.0
        }
    };
    (at(lo[axis]) as usize, at(hi[axis]) as usize)
}

/// As cell_range, keeping NaN (a NaN cell is one no loop visits).
fn cell_range_f(s: &Solid, axis: usize, lo: V3, hi: V3) -> (f64, f64) {
    let size = s.max[axis] - s.min[axis];
    let n = s.n;
    let at = |v: f64| -> f64 {
        if size > 0.0 {
            js::min((n - 1) as f64, js::max(0.0, (((v - s.min[axis]) / size) * n as f64).floor()))
        } else {
            0.0
        }
    };
    (at(lo[axis]), at(hi[axis]))
}

/// The cell index x + n·(y + n·z), when it is a cell of the grid.
fn cell_index(s: &Solid, x: f64, y: f64, z: f64) -> Option<usize> {
    let n = s.n as f64;
    let idx = x + n * (y + n * z);
    rodeo_format::js::index_of(idx, s.cells.len())
}

/// The triangles whose boxes meet the box from lo to hi, each listed once (read.ts's candidates).
pub fn candidates(s: &mut Solid, lo: V3, hi: V3) -> Vec<usize> {
    let mut out = Vec::new();
    s.now += 1.0;
    let (x0, x1) = cell_range_f(s, 0, lo, hi);
    let (y0, y1) = cell_range_f(s, 1, lo, hi);
    let (z0, z1) = cell_range_f(s, 2, lo, hi);
    let now = s.now;
    let mut z = z0;
    while z <= z1 {
        let mut y = y0;
        while y <= y1 {
            let mut x = x0;
            while x <= x1 {
                if let Some(cell) = cell_index(s, x, y, z) {
                    for k in 0..s.cells[cell].len() {
                        let i = s.cells[cell][k];
                        if s.stamp[i] as f64 == now {
                            continue;
                        }
                        s.stamp[i] = js::to_uint32(now);
                        out.push(i);
                    }
                }
                x += 1.0;
            }
            y += 1.0;
        }
        z += 1.0;
    }
    out
}

/// Whether triangle i's box meets the box from lo to hi, to the mesh's tolerance.
pub fn box_meets(s: &Solid, i: usize, lo: V3, hi: V3) -> bool {
    let (a, b) = box_of(s, i);
    let tol = 1e-9 * s.scale;
    (0..3).all(|k| a[k] <= hi[k] + tol && b[k] >= lo[k] - tol)
}

/// Where the line from `o` along `d` meets triangle `i` (Möller–Trumbore): the parameter t in units of d, and whether
/// the meeting is on an edge or a corner. None when the line misses, or lies in the triangle's plane.
pub fn meet_tri(s: &Solid, i: usize, o: V3, d: V3, dl: f64) -> Option<(f64, bool)> {
    let k = 9 * i;
    let c = &s.corners;
    let ax = c[k];
    let ay = c[k + 1];
    let az = c[k + 2];
    let e1x = c[k + 3] - ax;
    let e1y = c[k + 4] - ay;
    let e1z = c[k + 5] - az;
    let e2x = c[k + 6] - ax;
    let e2y = c[k + 7] - ay;
    let e2z = c[k + 8] - az;
    let px = d[1] * e2z - d[2] * e2y;
    let py = d[2] * e2x - d[0] * e2z;
    let pz = d[0] * e2y - d[1] * e2x;
    let det = e1x * px + e1y * py + e1z * pz;
    if det.abs() <= 1e-12 * s.e1len[i] * s.e2len[i] * dl {
        return None;
    }
    let inv = 1.0 / det;
    let svx = o[0] - ax;
    let svy = o[1] - ay;
    let svz = o[2] - az;
    let u = (svx * px + svy * py + svz * pz) * inv;
    if u < -EDGE_EPS || u > 1.0 + EDGE_EPS {
        return None;
    }
    let qx = svy * e1z - svz * e1y;
    let qy = svz * e1x - svx * e1z;
    let qz = svx * e1y - svy * e1x;
    let v = (d[0] * qx + d[1] * qy + d[2] * qz) * inv;
    if v < -EDGE_EPS || u + v > 1.0 + EDGE_EPS {
        return None;
    }
    let t = (e2x * qx + e2y * qy + e2z * qz) * inv;
    Some((t, u < EDGE_EPS || v < EDGE_EPS || u + v > 1.0 - EDGE_EPS))
}

/// The distance along the unit direction d from p, inside the solid's box, to the box's face the ray leaves by.
fn box_exit(s: &Solid, p: V3, d: V3) -> f64 {
    let mut t = f64::INFINITY;
    for k in 0..3 {
        if d[k] > 0.0 {
            t = js::min(t, (s.max[k] - p[k]) / d[k]);
        } else if d[k] < 0.0 {
            t = js::min(t, (s.min[k] - p[k]) / d[k]);
        }
    }
    js::max(0.0, t) + 1e-9 * s.scale
}

/// Whether point p is inside the solid, outside it, or on its surface (read.ts's sideOf): the positive fill rule.
pub fn side_of(s: &mut Solid, p: V3) -> Side {
    let tol = 1e-9 * s.scale;
    if (0..3).any(|k| p[k] < s.min[k] - tol || p[k] > s.max[k] + tol) {
        return Side::Out;
    }
    for r in 0..3 {
        let d = s.ray_dirs[r];
        let mut winding: i64 = 0;
        let mut clean = true;
        let exit = box_exit(s, p, d);
        let far: V3 = [p[0] + exit * d[0], p[1] + exit * d[1], p[2] + exit * d[2]];
        let near = candidates(
            s,
            [js::min(p[0], far[0]), js::min(p[1], far[1]), js::min(p[2], far[2])],
            [js::max(p[0], far[0]), js::max(p[1], far[1]), js::max(p[2], far[2])],
        );
        let mut k = 0;
        while k < near.len() && clean {
            let i = near[k];
            k += 1;
            let Some((t, edge)) = meet_tri(s, i, p, d, s.ray_lens[r]) else {
                continue;
            };
            if t.abs() <= tol {
                return Side::On;
            }
            if t < 0.0 {
                continue;
            }
            if edge {
                clean = false;
            } else {
                let dn = s.normals[3 * i] * d[0] + s.normals[3 * i + 1] * d[1] + s.normals[3 * i + 2] * d[2];
                winding += if dn > 0.0 { 1 } else { -1 };
            }
        }
        if clean {
            return if winding >= 1 { Side::In } else { Side::Out };
        }
    }
    Side::On
}

/// Whether a point on the given side is kept: inside keeps the inside, outside the outside, and a point on the surface
/// is kept by both.
pub fn keep_side(mode: ClipMode, side: Side) -> bool {
    side == Side::On || (mode == ClipMode::Inside && side == Side::In) || (mode == ClipMode::Outside && side == Side::Out)
}

/// The area of a convex polygon: half the length of the sum of its fan's cross products.
pub fn area_of(poly: &[V3]) -> f64 {
    let mut sum: V3 = [0.0, 0.0, 0.0];
    for k in 1..poly.len().saturating_sub(1) {
        let c = cross3(sub(poly[k], poly[0]), sub(poly[k + 1], poly[0]));
        sum[0] += c[0];
        sum[1] += c[1];
        sum[2] += c[2];
    }
    hypot3(sum) / 2.0
}

/// The mean of a polygon's corners.
pub fn centre_of(poly: &[V3]) -> V3 {
    let mut c: V3 = [0.0, 0.0, 0.0];
    for p in poly {
        c[0] += p[0];
        c[1] += p[1];
        c[2] += p[2];
    }
    let n = poly.len() as f64;
    [c[0] / n, c[1] / n, c[2] / n]
}

/// A convex polygon cut by the plane through q with normal n: `cut` says whether it crosses the plane; the parts on
/// the negative and positive sides are given when each has three corners or more.
pub struct Slice {
    pub cut: bool,
    pub neg: Option<Vec<V3>>,
    pub pos: Option<Vec<V3>>,
}

pub fn slice_convex(poly: &[V3], n: V3, q: V3, eps: f64) -> Slice {
    let d: Vec<f64> = poly.iter().map(|p| dot3(n, sub(*p, q))).collect();
    let cut = d.iter().any(|&x| x > eps) && d.iter().any(|&x| x < -eps);
    let mut neg: Vec<V3> = Vec::new();
    let mut pos: Vec<V3> = Vec::new();
    for (i, &a) in poly.iter().enumerate() {
        let j = (i + 1) % poly.len();
        let da = d[i];
        let db = d[j];
        if da <= eps {
            neg.push(a);
        }
        if da >= -eps {
            pos.push(a);
        }
        if (da > eps && db < -eps) || (da < -eps && db > eps) {
            let x = lerp3(a, poly[j], da / (da - db));
            neg.push(x);
            pos.push(x);
        }
    }
    Slice {
        cut,
        neg: (neg.len() >= 3).then_some(neg),
        pos: (pos.len() >= 3).then_some(pos),
    }
}

/// The convex pieces a convex polygon is cut into by the planes it meets.
pub fn cells_of(poly: &[V3], planes: &[(V3, V3)], eps: f64) -> Vec<Vec<V3>> {
    let mut cells: Vec<Vec<V3>> = vec![poly.to_vec()];
    for &(n, q) in planes {
        cells = cells
            .into_iter()
            .flat_map(|c| {
                let s = slice_convex(&c, n, q, eps);
                match (s.cut, s.neg, s.pos) {
                    (true, Some(neg), Some(pos)) => vec![neg, pos],
                    _ => vec![c],
                }
            })
            .collect();
    }
    cells
}

/// The points where clipping triangle i's edges pierce the plane of q inside q (read.ts's endPoints).
pub fn end_points(s: &Solid, i: usize, q: &[V3], eps: f64) -> Vec<V3> {
    let nq = unit3(cross3(sub(q[1], q[0]), sub(q[2], q[0])));
    let c = &s.corners;
    let k0 = 9 * i;
    let mut out = Vec::new();
    for k in 0..3 {
        let u: V3 = [c[k0 + 3 * k], c[k0 + 3 * k + 1], c[k0 + 3 * k + 2]];
        let w = (k + 1) % 3;
        let v: V3 = [c[k0 + 3 * w], c[k0 + 3 * w + 1], c[k0 + 3 * w + 2]];
        let du = dot3(nq, sub(u, q[0]));
        let dv = dot3(nq, sub(v, q[0]));
        if !((du > eps && dv < -eps) || (du < -eps && dv > eps)) {
            continue;
        }
        let p = lerp3(u, v, du / (du - dv));
        let mut inside = true;
        let mut j = 0;
        while j < 3 && inside {
            inside = dot3(cross3(nq, unit3(sub(q[(j + 1) % 3], q[j]))), sub(p, q[j])) >= -eps;
            j += 1;
        }
        if inside {
            out.push(p);
        }
    }
    out
}

/// A convex polygon with each point of `pts` that lies in the interior of one of its edges added as a corner there.
pub fn with_corners(poly: &[V3], pts: &[V3], eps: f64) -> Vec<V3> {
    let mut out: Vec<V3> = poly.to_vec();
    for &p in pts {
        let mut next: Vec<V3> = Vec::new();
        let len_out = out.len();
        for j in 0..len_out {
            let a = out[j];
            let b = out[(j + 1) % len_out];
            next.push(a);
            let ab = sub(b, a);
            let len = hypot3(ab);
            if len == 0.0 || hypot3(sub(p, a)) <= eps || hypot3(sub(p, b)) <= eps {
                continue;
            }
            let t = dot3(sub(p, a), ab) / (len * len);
            if t <= 0.0 || t >= 1.0 {
                continue;
            }
            let off = hypot3(cross3(ab, sub(p, a))) / len;
            if off <= eps {
                next.push(p);
            }
        }
        out = next;
    }
    out
}

/// The points where the edges of the element's triangles pierce clipping triangle i, inside it (read.ts's pierceEdges).
pub fn pierce_edges(s: &Solid, i: usize, tris: &[[V3; 3]], eps: f64) -> Vec<V3> {
    let k0 = 9 * i;
    let nn: V3 = [s.normals[3 * i], s.normals[3 * i + 1], s.normals[3 * i + 2]];
    if hypot3(nn) == 0.0 {
        return Vec::new();
    }
    let nc = unit3(nn);
    let c: [V3; 3] = [0, 1, 2].map(|k| [s.corners[k0 + 3 * k], s.corners[k0 + 3 * k + 1], s.corners[k0 + 3 * k + 2]]);
    let inward: [V3; 3] = [0, 1, 2].map(|j| cross3(nc, unit3(sub(c[(j + 1) % 3], c[j]))));
    let mut out = Vec::new();
    for q in tris {
        for k in 0..3 {
            let u = q[k];
            let v = q[(k + 1) % 3];
            let du = dot3(nc, sub(u, c[0]));
            let dv = dot3(nc, sub(v, c[0]));
            if !((du > eps && dv < -eps) || (du < -eps && dv > eps)) {
                continue;
            }
            let p = lerp3(u, v, du / (du - dv));
            if dot3(inward[0], sub(p, c[0])) >= -eps && dot3(inward[1], sub(p, c[1])) >= -eps && dot3(inward[2], sub(p, c[2])) >= -eps {
                out.push(p);
            }
        }
    }
    out
}

/// A convex polygon as triangles none of which is flat (read.ts's trianglesOf). The polygon has three corners or more.
pub fn triangles_of(poly: &[V3]) -> Vec<[V3; 3]> {
    // in line: the sine of the angle at b is below 1e-9
    let ear = |a: V3, b: V3, c: V3| -> f64 {
        let twice = hypot3(cross3(sub(a, b), sub(c, b)));
        if twice > 1e-9 * hypot3(sub(a, b)) * hypot3(sub(c, b)) {
            twice
        } else {
            0.0
        }
    };
    let mut ring: Vec<V3> = poly.to_vec();
    let mut out: Vec<[V3; 3]> = Vec::new();
    while ring.len() > 3 {
        let n = ring.len() as isize;
        let at = |k: isize, ring: &Vec<V3>| -> V3 { ring[k.rem_euclid(n) as usize] };
        let ears: Vec<f64> = (0..n).map(|k| ear(at(k - 1, &ring), at(k, &ring), at(k + 1, &ring))).collect();
        let real = ears.iter().filter(|&&x| x > 0.0).count() as isize;
        let mut best: isize = -1;
        let mut most = 0.0f64;
        for k in 0..n {
            if !(ears[k as usize] > most) {
                continue;
            }
            let left = if ear(at(k - 2, &ring), at(k - 1, &ring), at(k + 1, &ring)) > 0.0 { 1 } else { 0 };
            let right = if ear(at(k - 1, &ring), at(k + 1, &ring), at(k + 2, &ring)) > 0.0 { 1 } else { 0 };
            let before = if ears[((k + n - 1) % n) as usize] > 0.0 { 1 } else { 0 };
            let after_k = if ears[((k + 1) % n) as usize] > 0.0 { 1 } else { 0 };
            let after = real - 1 - before - after_k + left + right;
            if after >= 3 {
                best = k;
                most = ears[k as usize];
            }
        }
        if best < 0 {
            return out;
        }
        let b = best as usize;
        let nn = ring.len();
        out.push([ring[(b + nn - 1) % nn], ring[b], ring[(b + 1) % nn]]);
        ring.remove(b);
    }
    if ring.len() == 3 && ear(ring[0], ring[1], ring[2]) > 0.0 {
        out.push([ring[0], ring[1], ring[2]]);
    }
    out
}
