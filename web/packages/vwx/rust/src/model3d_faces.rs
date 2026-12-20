//! model3d.ts's faces from edges, round bodies from their meridians and their vector helpers, in Rust, step for step
//! (slice 9a): planarFaces, facesInPlane, interiorPoint, pointInRing, ruledFaces, translated and meridianFaces. They take
//! a body's wire (model3d_body.rs's Wire: merged points, edge pairs, curve and straight-edge runs).

// Fx-hashed: these maps and sets are looked up and summed, never walked in an order that shows, so the hasher changes
// no answer (std's SipHash showed in a first 3D build's profile)
use crate::fast_map::{FxHashMap as HashMap, FxHashSet as HashSet};

use rodeo_format::earcut::earcut;
use rodeo_format::js;

use crate::model3d_body::Wire;

/// Plane offsets within this distance (mm) are the same plane.
pub const PLANE_TOL: f64 = 0.05;
/// Steps per unit of a plane normal's components when finding planes that are one.
pub const NORMAL_STEPS: f64 = 1e4;
/// samples along each meridian, pole to pole
pub const MERIDIAN_SAMPLES: usize = 16;
/// steps round the axis from one meridian to the next
pub const MERIDIAN_TURNS: usize = 6;

pub type Vec3 = [f64; 3];

/// Math.imul(a, b) for a number a (ToInt32 of it).
/// Skip pairs at vertices with more edges than this (dense meshes): model3d.ts MAX_PAIR_DEGREE.
const MAX_PAIR_DEGREE: usize = 24;

pub fn imul(a: f64, b: i32) -> i32 {
    js::to_int32(a).wrapping_mul(b)
}

/// cellOf(a, b, c) of readWire and planeCell's first three terms.
pub fn cell_hash(a: f64, b: f64, c: f64) -> i32 {
    imul(a, 73856093) ^ imul(b, 19349663) ^ imul(c, 83492791)
}

/// planeCell(a, b, c, e): a plane's cell, hashed to an int32.
pub fn plane_cell(a: f64, b: f64, c: f64, e: f64) -> i32 {
    imul(a, 73856093) ^ imul(b, 19349663) ^ imul(c, 83492791) ^ imul(e, 40503)
}

/// Math.hypot(...p) for a 3-vector.
pub fn hyp(p: Vec3) -> f64 {
    js::hypot3(p[0], p[1], p[2])
}

/// The unordered key of an edge between two vertices (a Set of sides in the TypeScript).
pub fn side_key(p: u32, q: u32) -> (u32, u32) {
    if p < q {
        (p, q)
    } else {
        (q, p)
    }
}

pub fn minus(p: Vec3, q: Vec3) -> Vec3 {
    [p[0] - q[0], p[1] - q[1], p[2] - q[2]]
}

pub fn dot(p: Vec3, q: Vec3) -> f64 {
    p[0] * q[0] + p[1] * q[1] + p[2] * q[2]
}

pub fn cross(p: Vec3, q: Vec3) -> Vec3 {
    [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]]
}

/// normalized(p): Math.hypot(...p) || 1 as the divisor.
pub fn normalized(p: Vec3) -> Vec3 {
    let mut l = hyp(p);
    if l == 0.0 || l.is_nan() {
        l = 1.0;
    }
    [p[0] / l, p[1] / l, p[2] / l]
}

#[derive(Clone, Debug)]
pub struct Plane {
    pub n: Vec3,
    pub d: f64,
    pub seeds: Vec<usize>,
}

#[derive(Clone, Copy)]
struct Half {
    to: usize,
    /// the index of `to` among the vertices of the plane's outgoing lists
    to_idx: usize,
    ang: f64,
}

struct Cycle {
    verts: Vec<usize>,
    area: f64,
    /// 2D outline, flat xy
    xy: Vec<f64>,
    component: usize,
}

/// planarFaces: every plane that two edges at a vertex span collects the edges lying in it; the faces of each plane's
/// planar graph are appended to `out` as triangles (x, y, z per corner).
pub fn planar_faces(w: &Wire, out: &mut Vec<f64>) {
    let pts = &w.pts;
    let nv = pts.len() / 3;
    let ev: Vec<usize> = w.edges.iter().map(|&x| x as usize).collect();
    let ne = ev.len() / 2;
    let mut adj: Vec<Vec<usize>> = vec![Vec::new(); nv];
    for e in 0..ne {
        adj[ev[2 * e]].push(e);
        adj[ev[2 * e + 1]].push(e);
    }
    let other = |e: usize, v: usize| -> usize {
        if ev[2 * e] == v {
            ev[2 * e + 1]
        } else {
            ev[2 * e]
        }
    };

    // candidate planes from pairs of edges meeting at a vertex; a shared cell hash only adds candidates to check
    let mut planes: Vec<Plane> = Vec::new();
    // the planes by their cell's hash, in the order the hashes first appear (a Map's order)
    let mut buckets: Vec<Vec<usize>> = Vec::new();
    let mut bucket_of: HashMap<i32, usize> = HashMap::default();
    let half = 0.5 / NORMAL_STEPS;
    for v in 0..nv {
        let inc = &adj[v];
        if inc.len() < 2 || inc.len() > MAX_PAIR_DEGREE {
            continue;
        }
        let (vx, vy, vz) = (pts[3 * v], pts[3 * v + 1], pts[3 * v + 2]);
        for i in 0..inc.len() {
            let a = other(inc[i], v);
            let (ax, ay, az) = (pts[3 * a] - vx, pts[3 * a + 1] - vy, pts[3 * a + 2] - vz);
            for j in i + 1..inc.len() {
                let b = other(inc[j], v);
                let (bx, by, bz) = (pts[3 * b] - vx, pts[3 * b + 1] - vy, pts[3 * b + 2] - vz);
                let (mut nx, mut ny, mut nz) = (ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx);
                let len = js::hypot3(nx, ny, nz);
                if len <= 1e-6 * js::hypot3(ax, ay, az) * js::hypot3(bx, by, bz) {
                    continue;
                }
                nx /= len;
                ny /= len;
                nz /= len;
                // one orientation per plane: largest component positive
                let big = if nx.abs() >= ny.abs() && nx.abs() >= nz.abs() {
                    nx
                } else if ny.abs() >= nz.abs() {
                    ny
                } else {
                    nz
                };
                if big < 0.0 {
                    nx = -nx;
                    ny = -ny;
                    nz = -nz;
                }
                let d = nx * vx + ny * vy + nz * vz;
                let (fx, fy, fz, fd) = (nx * NORMAL_STEPS, ny * NORMAL_STEPS, nz * NORMAL_STEPS, d / PLANE_TOL);
                let (cx, cy, cz, cd) = (fx.floor(), fy.floor(), fz.floor(), fd.floor());
                let sx = if fx - cx < 0.5 { -1.0 } else { 1.0 };
                let sy = if fy - cy < 0.5 { -1.0 } else { 1.0 };
                let sz = if fz - cz < 0.5 { -1.0 } else { 1.0 };
                let sd = if fd - cd < 0.5 { -1.0 } else { 1.0 };
                let mut found: Option<usize> = None;
                for c in 0..16 {
                    if found.is_some() {
                        break;
                    }
                    let key = plane_cell(
                        cx + if c & 1 != 0 { sx } else { 0.0 },
                        cy + if c & 2 != 0 { sy } else { 0.0 },
                        cz + if c & 4 != 0 { sz } else { 0.0 },
                        cd + if c & 8 != 0 { sd } else { 0.0 },
                    );
                    if let Some(&bi) = bucket_of.get(&key) {
                        for &q in &buckets[bi] {
                            let p = &planes[q];
                            if (p.n[0] - nx).abs() <= half && (p.n[1] - ny).abs() <= half && (p.n[2] - nz).abs() <= half && (p.d - d).abs() <= PLANE_TOL {
                                found = Some(q);
                                break;
                            }
                        }
                    }
                }
                let pi = match found {
                    Some(q) => q,
                    None => {
                        let q = planes.len();
                        planes.push(Plane { n: [nx, ny, nz], d, seeds: Vec::new() });
                        let key = plane_cell(cx, cy, cz, cd);
                        match bucket_of.get(&key) {
                            Some(&bi) => buckets[bi].push(q),
                            None => {
                                bucket_of.insert(key, buckets.len());
                                buckets.push(vec![q]);
                            }
                        }
                        q
                    }
                };
                planes[pi].seeds.push(inc[i]);
                planes[pi].seeds.push(inc[j]);
            }
        }
    }

    let mut done: HashSet<Vec<usize>> = HashSet::default();
    // an edge is in the plane being grown when its mark is that plane's stamp
    let mut mark: Vec<u32> = vec![0; ne];
    let mut stamp: u32 = 0;
    for bucket in &buckets {
        for &pi in bucket {
            stamp += 1;
            let p = &planes[pi];
            let on_plane = |v: usize| -> bool { (p.n[0] * pts[3 * v] + p.n[1] * pts[3 * v + 1] + p.n[2] * pts[3 * v + 2] - p.d).abs() <= PLANE_TOL };
            // grow the seeds to every connected edge lying in the plane
            let mut list: Vec<usize> = Vec::new();
            let mut stack: Vec<usize> = p.seeds.clone();
            while let Some(e) = stack.pop() {
                if mark[e] == stamp {
                    continue;
                }
                let (a, b) = (ev[2 * e], ev[2 * e + 1]);
                if !on_plane(a) || !on_plane(b) {
                    continue;
                }
                mark[e] = stamp;
                list.push(e);
                for &f in &adj[a] {
                    if mark[f] != stamp {
                        stack.push(f);
                    }
                }
                for &f in &adj[b] {
                    if mark[f] != stamp {
                        stack.push(f);
                    }
                }
            }
            if list.len() < 3 {
                continue;
            }
            list.sort_unstable();
            if !done.insert(list.clone()) {
                continue;
            }
            faces_in_plane(w, p.n, &list, out);
        }
    }
}

/// facesInPlane: the bounded faces of the planar graph of `list` (edge numbers) in the plane with normal `n`, cut into
/// triangles and appended to `out`. Holes are the nested faces of odd depth.
pub fn faces_in_plane(w: &Wire, n: Vec3, list: &[usize], out: &mut Vec<f64>) {
    let pts = &w.pts;
    let ev: Vec<usize> = w.edges.iter().map(|&x| x as usize).collect();
    // project by dropping the normal's largest axis, keeping orientation seen from +n
    let ax = n[0].abs();
    let ay = n[1].abs();
    let az = n[2].abs();
    let drop = if ax >= ay && ax >= az {
        0
    } else if ay >= az {
        1
    } else {
        2
    };
    let ui = match drop {
        0 => 1,
        1 => 2,
        _ => 0,
    };
    let vi = match drop {
        0 => 2,
        1 => 0,
        _ => 1,
    };
    let flip = n[drop] < 0.0;
    let sign = if flip { -1.0 } else { 1.0 };
    let u = |v: usize| -> f64 { pts[3 * v + ui] };
    let vv = |v: usize| -> f64 { sign * pts[3 * v + vi] };

    // outgoing half-edges per vertex, the vertices in the order they first appear, each list sorted counter-clockwise
    let mut keys: Vec<usize> = Vec::new();
    let mut slot: HashMap<usize, usize> = HashMap::default();
    let mut lists: Vec<Vec<Half>> = Vec::new();
    for &e in list {
        let a = ev[2 * e];
        let b = ev[2 * e + 1];
        for (s, t) in [(a, b), (b, a)] {
            let idx = match slot.get(&s) {
                Some(&i) => i,
                None => {
                    let i = lists.len();
                    slot.insert(s, i);
                    keys.push(s);
                    lists.push(Vec::new());
                    i
                }
            };
            lists[idx].push(Half { to: t, to_idx: 0, ang: js::atan2(vv(t) - vv(s), u(t) - u(s)) });
        }
    }
    for l in lists.iter_mut() {
        for h in l.iter_mut() {
            h.to_idx = slot[&h.to];
        }
        js::sort_by(l, |x, y| x.ang - y.ang);
    }

    // components, for nesting
    let mut comp = vec![usize::MAX; lists.len()];
    let mut nc = 0usize;
    for si in 0..keys.len() {
        if comp[si] != usize::MAX {
            continue;
        }
        let mut stack = vec![si];
        comp[si] = nc;
        while let Some(x) = stack.pop() {
            for h in &lists[x] {
                if comp[h.to_idx] == usize::MAX {
                    comp[h.to_idx] = nc;
                    stack.push(h.to_idx);
                }
            }
        }
        nc += 1;
    }

    // trace faces: arriving at b from a, leave by the edge just clockwise of b->a
    let mut used: HashSet<(usize, usize)> = HashSet::default();
    let mut cycles: Vec<Cycle> = Vec::new();
    for si in 0..keys.len() {
        let s = keys[si];
        for h0 in 0..lists[si].len() {
            let h0_to = lists[si][h0].to;
            if used.contains(&(s, h0_to)) {
                continue;
            }
            let mut verts: Vec<usize> = Vec::new();
            let mut a = s;
            let mut b = h0_to;
            let mut bi = lists[si][h0].to_idx;
            let mut guard = 0u32;
            while !used.contains(&(a, b)) && {
                guard += 1;
                guard <= 100_000
            } {
                used.insert((a, b));
                verts.push(a);
                let lb = &lists[bi];
                let len = lb.len() as i64;
                let pos = lb.iter().position(|h| h.to == a).map_or(-1, |p| p as i64);
                let k = (pos - 1 + len).rem_euclid(len) as usize;
                let next = lb[k];
                a = b;
                b = next.to;
                bi = next.to_idx;
            }
            if verts.len() < 3 {
                continue;
            }
            let m = verts.len();
            let mut xy: Vec<f64> = Vec::with_capacity(2 * m);
            let mut area = 0.0;
            for i in 0..m {
                let j = (i + 1) % m;
                xy.push(u(verts[i]));
                xy.push(vv(verts[i]));
                area += u(verts[i]) * vv(verts[j]) - u(verts[j]) * vv(verts[i]);
            }
            area /= 2.0;
            if area.abs() < 1e-6 {
                continue;
            }
            cycles.push(Cycle { verts, area, xy, component: comp[si] });
        }
    }
    let bounded: Vec<usize> = (0..cycles.len()).filter(|&i| cycles[i].area > 0.0).collect();
    if bounded.is_empty() {
        return;
    }
    let outer: Vec<usize> = (0..cycles.len()).filter(|&i| cycles[i].area < 0.0).collect();

    // nesting: a bounded face inside an odd number of other components' faces is a hole
    let containers = |pt: (f64, f64), self_comp: usize| -> Vec<usize> {
        bounded.iter().copied().filter(|&o| cycles[o].component != self_comp && point_in_ring(pt, &cycles[o].xy)).collect()
    };
    let mut solid: Vec<(usize, Vec<usize>)> = Vec::new();
    let mut solid_at: HashMap<usize, usize> = HashMap::default();
    for &c in &bounded {
        let pt = interior_point(&cycles[c].xy);
        if containers(pt, cycles[c].component).len() % 2 == 0 {
            solid_at.insert(c, solid.len());
            solid.push((c, Vec::new()));
        }
    }
    // each component's outer boundary is a hole of the smallest solid face around it
    for &o in &outer {
        let pt = (cycles[o].xy[0], cycles[o].xy[1]);
        let mut best: Option<usize> = None;
        for c in containers(pt, cycles[o].component) {
            match best {
                None => best = Some(c),
                Some(b) if cycles[c].area < cycles[b].area => best = Some(c),
                _ => {}
            }
        }
        if let Some(b) = best {
            if let Some(&at) = solid_at.get(&b) {
                solid[at].1.push(o);
            }
        }
    }

    for (face, holes) in &solid {
        let f = &cycles[*face];
        let mut flat: Vec<f64> = f.xy.clone();
        let mut verts: Vec<usize> = f.verts.clone();
        let mut hole_idx: Vec<usize> = Vec::new();
        for &h in holes {
            hole_idx.push(verts.len());
            flat.extend_from_slice(&cycles[h].xy);
            verts.extend_from_slice(&cycles[h].verts);
        }
        for k in earcut(&flat, &hole_idx, 2) {
            let v = verts[k];
            out.push(pts[3 * v]);
            out.push(pts[3 * v + 1]);
            out.push(pts[3 * v + 2]);
        }
    }
}

/// interiorPoint: a point just inside a counter-clockwise ring (left of its first long edge). NaN for no points.
pub fn interior_point(xy: &[f64]) -> (f64, f64) {
    let n = xy.len() / 2;
    if n == 0 {
        return (f64::NAN, f64::NAN);
    }
    let mut best = 0usize;
    let mut best_len = -1.0;
    for i in 0..n {
        let j = (i + 1) % n;
        let l = js::hypot2(xy[2 * j] - xy[2 * i], xy[2 * j + 1] - xy[2 * i + 1]);
        if l > best_len {
            best_len = l;
            best = i;
        }
    }
    let j = (best + 1) % n;
    let mx = (xy[2 * best] + xy[2 * j]) / 2.0;
    let my = (xy[2 * best + 1] + xy[2 * j + 1]) / 2.0;
    let dx = (xy[2 * j] - xy[2 * best]) / best_len;
    let dy = (xy[2 * j + 1] - xy[2 * best + 1]) / best_len;
    let step = js::min(1e-3 * best_len, 0.01);
    (mx - dy * step, my + dx * step)
}

/// pointInRing: the even-odd test of a point against a flat ring of xy.
pub fn point_in_ring(pt: (f64, f64), xy: &[f64]) -> bool {
    let (x, y) = pt;
    let n = xy.len() / 2;
    let mut inside = false;
    let mut j = n.wrapping_sub(1);
    for i in 0..n {
        let xi = xy[2 * i];
        let yi = xy[2 * i + 1];
        let xj = xy[2 * j];
        let yj = xy[2 * j + 1];
        if (yi > y) != (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi {
            inside = !inside;
        }
        j = i;
    }
    inside
}

/// ruledFaces: side faces between curves that are translated copies of each other (extruded arcs and circles).
pub fn ruled_faces(w: &Wire, out: &mut Vec<f64>) {
    let pts = &w.pts;
    // the curves by their point count, the counts in the order they first appear
    let mut groups: Vec<Vec<usize>> = Vec::new();
    let mut group_of: HashMap<usize, usize> = HashMap::default();
    for (ci, c) in w.curves.iter().enumerate() {
        match group_of.get(&c.len()) {
            Some(&g) => groups[g].push(ci),
            None => {
                group_of.insert(c.len(), groups.len());
                groups.push(vec![ci]);
            }
        }
    }
    let mut used = vec![false; w.curves.len()];
    for group in &groups {
        if group.len() < 2 || group.len() > 64 {
            continue;
        }
        for i in 0..group.len() {
            let a = group[i];
            if used[a] {
                continue;
            }
            for j in i + 1..group.len() {
                let b = group[j];
                if used[b] || !translated(pts, &w.curves[a], &w.curves[b]) {
                    continue;
                }
                used[a] = true;
                used[b] = true;
                let (ca, cb) = (&w.curves[a], &w.curves[b]);
                for k in 0..ca.len().saturating_sub(1) {
                    let q = [ca[k], ca[k + 1], cb[k + 1], ca[k], cb[k + 1], cb[k]];
                    for v in q {
                        let v = v as usize;
                        out.push(pts[3 * v]);
                        out.push(pts[3 * v + 1]);
                        out.push(pts[3 * v + 2]);
                    }
                }
                break;
            }
        }
    }
}

/// translated: whether run b is run a moved by one offset (within PLANE_TOL at every point).
pub fn translated(pts: &[f64], a: &[u32], b: &[u32]) -> bool {
    let (a0, b0) = (a[0] as usize, b[0] as usize);
    let tx = pts[3 * b0] - pts[3 * a0];
    let ty = pts[3 * b0 + 1] - pts[3 * a0 + 1];
    let tz = pts[3 * b0 + 2] - pts[3 * a0 + 2];
    if js::hypot3(tx, ty, tz) < PLANE_TOL {
        return false;
    }
    for k in 1..a.len() {
        let (ak, bk) = (a[k] as usize, b[k] as usize);
        if (pts[3 * bk] - pts[3 * ak] - tx).abs() > PLANE_TOL
            || (pts[3 * bk + 1] - pts[3 * ak + 1] - ty).abs() > PLANE_TOL
            || (pts[3 * bk + 2] - pts[3 * ak + 2] - tz).abs() > PLANE_TOL
        {
            return false;
        }
    }
    true
}

struct Meridian {
    t: Vec<f64>,
    radius: Vec<f64>,
    turn: f64,
}

/// meridianFaces: a round body whose edges are three or more meridians from one pole to another and, besides them, only
/// closed rings round it, swept round its axis into `out`. False, adding nothing, for any other body.
/// meridians a body may have to be swept round (model3d.ts MAX_MERIDIANS)
const MAX_MERIDIANS: usize = 64;

pub fn meridian_faces(w: &Wire, out: &mut Vec<f64>) -> bool {
    let pts = &w.pts;
    let runs: Vec<&[u32]> = w.curves.iter().chain(w.lines.iter()).map(|r| r.as_slice()).collect();
    let open: Vec<&[u32]> = runs.iter().copied().filter(|r| r[0] != r[r.len() - 1]).collect();
    if open.len() < 3 || open.len() > MAX_MERIDIANS {
        return false;
    }
    let (a, b) = (open[0][0], open[0][open[0].len() - 1]);
    let ends = |r: &[u32]| (r[0] == a && r[r.len() - 1] == b) || (r[0] == b && r[r.len() - 1] == a);
    if !open.iter().all(|r| ends(r)) {
        return false;
    }
    // every edge of the body is on a meridian or a ring
    let mut on_runs: HashSet<(u32, u32)> = HashSet::default();
    for r in &runs {
        for i in 1..r.len() {
            on_runs.insert(side_key(r[i - 1], r[i]));
        }
    }
    for i in (0..w.edges.len()).step_by(2) {
        if !on_runs.contains(&side_key(w.edges[i], w.edges[i + 1])) {
            return false;
        }
    }
    let at = |v: u32| -> Vec3 {
        let v = v as usize;
        [pts[3 * v], pts[3 * v + 1], pts[3 * v + 2]]
    };
    let pa = at(a);
    let axis = minus(at(b), pa);
    let length = hyp(axis);
    if length < PLANE_TOL {
        return false;
    }
    let u: Vec3 = [axis[0] / length, axis[1] / length, axis[2] / length];
    // a frame round the axis
    let helper: Vec3 = if u[2].abs() < 0.9 { [0.0, 0.0, 1.0] } else { [1.0, 0.0, 0.0] };
    let e1 = normalized(cross(helper, u));
    let e2 = cross(u, e1);
    // each meridian, a to b, at even steps along it: height along the axis, distance from it, and its turn
    let mut meridians: Vec<Meridian> = open
        .iter()
        .map(|r| {
            let run: Vec<u32> = if r[0] == a { r.to_vec() } else { r.iter().rev().copied().collect() };
            let mut lengths: Vec<f64> = vec![0.0];
            for i in 1..run.len() {
                let prev = lengths[i - 1];
                lengths.push(prev + hyp(minus(at(run[i]), at(run[i - 1]))));
            }
            let total = lengths[lengths.len() - 1];
            let mut t: Vec<f64> = Vec::new();
            let mut radius: Vec<f64> = Vec::new();
            let mut turn = 0.0;
            let mut widest = -1.0;
            let mut j = 1usize;
            for s in 0..=MERIDIAN_SAMPLES {
                let want = (total * s as f64) / MERIDIAN_SAMPLES as f64;
                while j < run.len() - 1 && lengths[j] < want {
                    j += 1;
                }
                let span = lengths[j] - lengths[j - 1];
                let f = if span > 0.0 { js::min(1.0, js::max(0.0, (want - lengths[j - 1]) / span)) } else { 0.0 };
                let p0 = minus(at(run[j - 1]), pa);
                let p1 = minus(at(run[j]), pa);
                let p: Vec3 = [p0[0] + (p1[0] - p0[0]) * f, p0[1] + (p1[1] - p0[1]) * f, p0[2] + (p1[2] - p0[2]) * f];
                let along = dot(p, u);
                let x = dot(p, e1);
                let y = dot(p, e2);
                t.push(along);
                radius.push(js::hypot2(x, y));
                if radius[s] > widest {
                    widest = radius[s];
                    turn = js::atan2(y, x);
                }
            }
            Meridian { t, radius, turn }
        })
        .collect();
    js::sort_by(&mut meridians, |p, q| p.turn - q.turn);
    let m = meridians.len();
    // Catmull-Rom through the meridians' values round the axis, which closes on itself
    let blend = |values: &dyn Fn(usize) -> f64, k: usize, f: f64| -> f64 {
        let p0 = values((k + m - 1) % m);
        let p1 = values(k);
        let p2 = values((k + 1) % m);
        let p3 = values((k + 2) % m);
        0.5 * (2.0 * p1 + (p2 - p0) * f + (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * f * f + (3.0 * p1 - p0 - 3.0 * p2 + p3) * f * f * f)
    };
    let tau = 2.0 * std::f64::consts::PI;
    let mut rings: Vec<Vec<Vec3>> = Vec::with_capacity(MERIDIAN_SAMPLES + 1);
    for s in 0..=MERIDIAN_SAMPLES {
        let mut ring: Vec<Vec3> = Vec::new();
        for k in 0..m {
            let diff = meridians[(k + 1) % m].turn - meridians[k].turn;
            let g = js::rem(js::rem(diff, tau) + tau, tau);
            let gap = if g == 0.0 || g.is_nan() { tau } else { g };
            for j in 0..MERIDIAN_TURNS {
                let f = j as f64 / MERIDIAN_TURNS as f64;
                let angle = meridians[k].turn + gap * f;
                let t = blend(&|i| meridians[i].t[s], k, f);
                let r = js::max(0.0, blend(&|i| meridians[i].radius[s], k, f));
                let (c, sn) = (js::cos(angle) * r, js::sin(angle) * r);
                ring.push([
                    pa[0] + u[0] * t + e1[0] * c + e2[0] * sn,
                    pa[1] + u[1] * t + e1[1] * c + e2[1] * sn,
                    pa[2] + u[2] * t + e1[2] * c + e2[2] * sn,
                ]);
            }
        }
        rings.push(ring);
    }
    // counter-clockwise seen from outside: away from the axis
    let half = MERIDIAN_SAMPLES >> 1;
    let n = rings[half].len();
    let (p0, p1, p2) = (rings[half][0], rings[half][1], rings[half + 1][0]);
    let normal = cross(minus(p1, p0), minus(p2, p0));
    let from = minus(p0, pa);
    let h = dot(from, u);
    let outward: Vec3 = [from[0] - u[0] * h, from[1] - u[1] * h, from[2] - u[2] * h];
    let flip = dot(normal, outward) < 0.0;
    for s in 0..MERIDIAN_SAMPLES {
        for j in 0..n {
            let (q0, q1, q2, q3) = (rings[s][j], rings[s][(j + 1) % n], rings[s + 1][(j + 1) % n], rings[s + 1][j]);
            push_face(out, flip, q0, q1, q2);
            push_face(out, flip, q0, q2, q3);
        }
    }
    true
}

/// push(...corners) of meridianFaces: a triangle, turned when the faces point inward, dropped when it is a sliver.
fn push_face(out: &mut Vec<f64>, flip: bool, c0: Vec3, c1: Vec3, c2: Vec3) {
    let (x, y, z) = if flip { (c0, c2, c1) } else { (c0, c1, c2) };
    if hyp(cross(minus(y, x), minus(z, x))) < PLANE_TOL {
        return;
    }
    out.extend_from_slice(&x);
    out.extend_from_slice(&y);
    out.extend_from_slice(&z);
}
