//! decimate.ts in Rust, step for step: Modify > Simplify Mesh (quadric error edge collapse, see that file for the rules).
//! Probe operation 120 (geom.rs) puts simplifyMesh to the check. Where the TypeScript keys a Map by a string of numbers,
//! this keys it by the same numbers (js::map_key: -0 as 0, NaN one key), and where it iterates a Map or Set, this keeps
//! the first-set order, so the same collapses are made in the same order.

use rodeo_format::js;
use std::collections::{HashMap, HashSet};

/// WELD: points this close (mm) are one point
const WELD: f64 = 1e-4;
/// BORDER: how much more a border's plane weighs than a triangle's, by the square of the edge's length
const BORDER: f64 = 1000.0;
/// FAR: a solved place this many edge lengths from the edge's middle is taken as ill-defined
const FAR: f64 = 2.0;
/// MIN_TURN: the cosine of the most a collapse may turn a triangle round it (60°)
const MIN_TURN: f64 = 0.5;

/// The result (Simplified): points, carried values, triangles and parts, and the triangles given to start with.
pub struct Simplified {
    pub points: Vec<f64>,
    pub carried: Vec<f64>,
    pub triangles: Vec<f64>,
    pub parts: Vec<f64>,
    pub given: usize,
}

/// A map from a key to an entry, keeping the entries in the order they were first set (a Map's iteration).
struct Ordered<K: std::hash::Hash + Eq + Copy, V> {
    index: HashMap<K, usize>,
    entries: Vec<(K, V)>,
}

impl<K: std::hash::Hash + Eq + Copy, V> Ordered<K, V> {
    fn new() -> Self {
        Ordered { index: HashMap::new(), entries: Vec::new() }
    }
}

/// Each point's place key: the rounded corner.
fn place_key(x: f64, y: f64, z: f64) -> [u64; 3] {
    [js::map_key(js::round(x / WELD)), js::map_key(js::round(y / WELD)), js::map_key(js::round(z / WELD))]
}

/// simplifyMesh(m, keep). `carried` is (values, size) when the mesh has carried values. Returns None to hand the mesh
/// to the TypeScript (values the TypeScript would read as undefined).
pub fn simplify_mesh(points: &[f64], carried: Option<(&[f64], usize)>, triangles: &[f64], parts: &[f64], keep: f64) -> Result<Simplified, String> {
    let size = carried.map(|c| c.1).unwrap_or(0);
    let onto = size > 0;
    // points by place, vertices ("wedges") by place and values
    let mut pos: Vec<f64> = Vec::new();
    let mut carry: Vec<f64> = Vec::new();
    let mut point_of: Vec<usize> = Vec::new();
    let mut point_by_key: HashMap<[u64; 3], usize> = HashMap::new();
    let mut wedge_by_key: HashMap<Vec<u64>, usize> = HashMap::new();
    let mut wedge_of: Vec<usize> = Vec::new();
    let vertex_count = points.len() / 3;
    for v in 0..vertex_count {
        let place = place_key(points[3 * v], points[3 * v + 1], points[3 * v + 2]);
        let p = match point_by_key.get(&place) {
            Some(&p) => p,
            None => {
                let p = pos.len() / 3;
                point_by_key.insert(place, p);
                pos.extend_from_slice(&[points[3 * v], points[3 * v + 1], points[3 * v + 2]]);
                p
            }
        };
        let mut key: Vec<u64> = place.to_vec();
        let values = match carried {
            Some((vals, _)) => vals,
            None => &[],
        };
        for k in 0..size {
            let x = match js::index_of((size * v + k) as f64, values.len()) {
                Some(i) => values[i],
                None => return Err(rodeo_format::wasm::to_typescript("the carried values are fewer than the vertices'")),
            };
            key.push(js::map_key(x));
        }
        let w = match wedge_by_key.get(&key) {
            Some(&w) => w,
            None => {
                let w = point_of.len();
                wedge_by_key.insert(key, w);
                point_of.push(p);
                for k in 0..size {
                    carry.push(values[size * v + k]);
                }
                w
            }
        };
        wedge_of.push(w);
    }
    let nv = pos.len() / 3;
    let mut tv: Vec<usize> = Vec::new();
    let mut tw: Vec<usize> = Vec::new();
    let mut tp: Vec<f64> = Vec::new();
    let mut i = 0;
    while i + 2 < triangles.len() {
        let ws: Option<[usize; 3]> = (|| {
            Some([
                *wedge_of.get(js::index_of(triangles[i], wedge_of.len())?)?,
                *wedge_of.get(js::index_of(triangles[i + 1], wedge_of.len())?)?,
                *wedge_of.get(js::index_of(triangles[i + 2], wedge_of.len())?)?,
            ])
        })();
        if let Some(ws) = ws {
            let (a, b, c) = (point_of[ws[0]], point_of[ws[1]], point_of[ws[2]]);
            if !(a == b || b == c || a == c) {
                tv.extend_from_slice(&[a, b, c]);
                tw.extend_from_slice(&ws);
                tp.push(parts[i / 3]);
            }
        }
        i += 3;
    }
    let nt = tp.len();
    // Math.max(0, Math.ceil(nt * Math.min(1, Math.max(0, keep)))): NaN when keep is NaN, so no collapse runs
    let target: f64 = js::max(0.0, (nt as f64 * js::min(1.0, js::max(0.0, keep))).ceil());
    let mut tri = tv;
    let mut wedge = tw;
    let mut alive = vec![true; nt];
    let mut live = nt;
    let mut round: Vec<Vec<usize>> = vec![Vec::new(); nv];
    for t in 0..nt {
        for k in 0..3 {
            round[tri[3 * t + k]].push(t);
        }
    }
    let mut held = vec![false; nv];
    let mut border = vec![false; nv];

    // each point's quadric: a², ab, ac, ad, b², bc, bd, c², cd, d² of its planes, summed
    let mut q = vec![0.0f64; 10 * nv];
    let add_plane = |q: &mut Vec<f64>, v: usize, nx: f64, ny: f64, nz: f64, d: f64, w: f64| {
        let o = 10 * v;
        q[o] += w * nx * nx;
        q[o + 1] += w * nx * ny;
        q[o + 2] += w * nx * nz;
        q[o + 3] += w * nx * d;
        q[o + 4] += w * ny * ny;
        q[o + 5] += w * ny * nz;
        q[o + 6] += w * ny * d;
        q[o + 7] += w * nz * nz;
        q[o + 8] += w * nz * d;
        q[o + 9] += w * d * d;
    };
    let normal_of = |pos: &[f64], tri: &[usize], t: usize| -> [f64; 3] {
        let (a, b, c) = (tri[3 * t], tri[3 * t + 1], tri[3 * t + 2]);
        let ux = pos[3 * b] - pos[3 * a];
        let uy = pos[3 * b + 1] - pos[3 * a + 1];
        let uz = pos[3 * b + 2] - pos[3 * a + 2];
        let vx = pos[3 * c] - pos[3 * a];
        let vy = pos[3 * c + 1] - pos[3 * a + 1];
        let vz = pos[3 * c + 2] - pos[3 * a + 2];
        [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]
    };
    for t in 0..nt {
        let [nx, ny, nz] = normal_of(&pos, &tri, t);
        let len = js::hypot3(nx, ny, nz);
        if !(len > 0.0) {
            continue;
        }
        let a = tri[3 * t];
        let d = -(nx * pos[3 * a] + ny * pos[3 * a + 1] + nz * pos[3 * a + 2]) / len;
        for k in 0..3 {
            add_plane(&mut q, tri[3 * t + k], nx / len, ny / len, nz / len, d, len / 2.0);
        }
    }
    // the vertex triangle t has at point v
    let wedge_at = |tri: &[usize], wedge: &[usize], t: usize, v: usize| -> usize {
        wedge[3 * t + if tri[3 * t] == v { 0 } else if tri[3 * t + 1] == v { 1 } else { 2 }]
    };
    // each edge's triangles: one is a border, two of different parts or vertices a seam, more a fin
    struct EdgeInfo {
        t: usize,
        n: usize,
        seam: bool,
    }
    let mut edges: Ordered<u64, EdgeInfo> = Ordered::new();
    for t in 0..nt {
        for k in 0..3 {
            let a = tri[3 * t + k];
            let b = tri[3 * t + (k + 1) % 3];
            let key = (a.min(b) as u64) * (nv as u64) + a.max(b) as u64;
            match edges.index.get(&key) {
                None => {
                    edges.index.insert(key, edges.entries.len());
                    edges.entries.push((key, EdgeInfo { t, n: 1, seam: false }));
                }
                Some(&i) => {
                    let e = &mut edges.entries[i].1;
                    e.n += 1;
                    let et = e.t;
                    if tp[et] != tp[t] || wedge_at(&tri, &wedge, et, a) != wedge_at(&tri, &wedge, t, a) || wedge_at(&tri, &wedge, et, b) != wedge_at(&tri, &wedge, t, b) {
                        edges.entries[i].1.seam = true;
                    }
                }
            }
        }
    }
    for (key, e) in &edges.entries {
        let a = (*key / nv as u64) as usize;
        let b = (*key % nv as u64) as usize;
        if e.n > 2 {
            held[a] = true;
            held[b] = true;
            continue;
        }
        if e.n == 1 {
            border[a] = true;
            border[b] = true;
        }
        if e.n == 2 && !e.seam {
            continue;
        }
        // a plane through the edge, upright across its triangle
        let [nx, ny, nz] = normal_of(&pos, &tri, e.t);
        let ex = pos[3 * b] - pos[3 * a];
        let ey = pos[3 * b + 1] - pos[3 * a + 1];
        let ez = pos[3 * b + 2] - pos[3 * a + 2];
        let (mut px, mut py, mut pz) = (ey * nz - ez * ny, ez * nx - ex * nz, ex * ny - ey * nx);
        let len = js::hypot3(px, py, pz);
        if !(len > 0.0) {
            continue;
        }
        px /= len;
        py /= len;
        pz /= len;
        let d = -(px * pos[3 * a] + py * pos[3 * a + 1] + pz * pos[3 * a + 2]);
        let w = BORDER * (ex * ex + ey * ey + ez * ez);
        add_plane(&mut q, a, px, py, pz, d, w);
        add_plane(&mut q, b, px, py, pz, d, w);
    }

    let mut qs = [0.0f64; 10];
    let error = |qs: &[f64; 10], x: f64, y: f64, z: f64| -> f64 {
        js::max(
            0.0,
            qs[0] * x * x
                + 2.0 * qs[1] * x * y
                + 2.0 * qs[2] * x * z
                + 2.0 * qs[3] * x
                + qs[4] * y * y
                + 2.0 * qs[5] * y * z
                + 2.0 * qs[6] * y
                + qs[7] * z * z
                + 2.0 * qs[8] * z
                + qs[9],
        )
    };

    // the point a collapse of a and b leaves: where, and what it costs; held points don't go
    #[derive(Clone, Copy)]
    struct Place {
        stay: usize,
        x: f64,
        y: f64,
        z: f64,
        cost: f64,
    }
    let place = |pos: &[f64], q: &[f64], held: &[bool], qs: &mut [f64; 10], onto: bool, a: usize, b: usize| -> Option<Place> {
        if held[a] && held[b] {
            return None;
        }
        for k in 0..10 {
            qs[k] = q[10 * a + k] + q[10 * b + k];
        }
        let at = |v: usize, stay: usize, qs: &[f64; 10]| Place {
            stay,
            x: pos[3 * v],
            y: pos[3 * v + 1],
            z: pos[3 * v + 2],
            cost: error(qs, pos[3 * v], pos[3 * v + 1], pos[3 * v + 2]),
        };
        if held[a] {
            return Some(at(a, a, qs));
        }
        if held[b] {
            return Some(at(b, b, qs));
        }
        let mut best = at(a, a, qs);
        let try_at = |x: f64, y: f64, z: f64, stay: usize, qs: &[f64; 10], best: &mut Place| {
            let cost = error(qs, x, y, z);
            if cost < best.cost {
                *best = Place { stay, x, y, z, cost };
            }
        };
        try_at(pos[3 * b], pos[3 * b + 1], pos[3 * b + 2], b, qs, &mut best);
        if onto {
            return Some(best);
        }
        let mx = (pos[3 * a] + pos[3 * b]) / 2.0;
        let my = (pos[3 * a + 1] + pos[3 * b + 1]) / 2.0;
        let mz = (pos[3 * a + 2] + pos[3 * b + 2]) / 2.0;
        try_at(mx, my, mz, a, qs, &mut best);
        // the least-cost point: solve the quadric's 3 × 3 part against its linear part
        let [a11, a12, a13, b1, a22, a23, b2, a33, b3] = [qs[0], qs[1], qs[2], qs[3], qs[4], qs[5], qs[6], qs[7], qs[8]];
        let c11 = a22 * a33 - a23 * a23;
        let c12 = a13 * a23 - a12 * a33;
        let c13 = a12 * a23 - a13 * a22;
        let det = a11 * c11 + a12 * c12 + a13 * c13;
        let scale = (a11 + a22 + a33) / 3.0;
        if det.abs() > 1e-9 * scale * scale * scale {
            let c22 = a11 * a33 - a13 * a13;
            let c23 = a12 * a13 - a11 * a23;
            let c33 = a11 * a22 - a12 * a12;
            let x = -(c11 * b1 + c12 * b2 + c13 * b3) / det;
            let y = -(c12 * b1 + c22 * b2 + c23 * b3) / det;
            let z = -(c13 * b1 + c23 * b2 + c33 * b3) / det;
            let reach = FAR
                * js::hypot3(
                    pos[3 * b] - pos[3 * a],
                    pos[3 * b + 1] - pos[3 * a + 1],
                    pos[3 * b + 2] - pos[3 * a + 2],
                );
            if (x + y + z).is_finite() && js::hypot3(x - mx, y - my, z - mz) <= reach {
                try_at(x, y, z, a, qs, &mut best);
            }
        }
        Some(best)
    };

    // a heap of collapses, cheapest on top; each notes its ends' versions, and is stale once either changed
    struct Heap {
        c: Vec<f64>,
        a: Vec<usize>,
        b: Vec<usize>,
        va: Vec<u32>,
        vb: Vec<u32>,
    }
    impl Heap {
        fn swap(&mut self, i: usize, j: usize) {
            self.c.swap(i, j);
            self.a.swap(i, j);
            self.b.swap(i, j);
            self.va.swap(i, j);
            self.vb.swap(i, j);
        }
    }
    let mut heap = Heap { c: Vec::new(), a: Vec::new(), b: Vec::new(), va: Vec::new(), vb: Vec::new() };
    let mut version = vec![0u32; nv];

    // a collapse is pushed with the cost of its place
    fn push_entry(heap: &mut Heap, p: Place, a: usize, b: usize, va: u32, vb: u32) {
        let mut i = heap.c.len();
        heap.c.push(p.cost);
        heap.a.push(a);
        heap.b.push(b);
        heap.va.push(va);
        heap.vb.push(vb);
        while i > 0 {
            let up = (i - 1) >> 1;
            if heap.c[up] <= heap.c[i] {
                break;
            }
            heap.swap(i, up);
            i = up;
        }
    }
    let pop = |heap: &mut Heap| -> (usize, usize, u32, u32) {
        let top = (heap.a[0], heap.b[0], heap.va[0], heap.vb[0]);
        let last = heap.c.len() - 1;
        heap.swap(0, last);
        heap.c.pop();
        heap.a.pop();
        heap.b.pop();
        heap.va.pop();
        heap.vb.pop();
        let mut i = 0;
        loop {
            let l = 2 * i + 1;
            let r = l + 1;
            let mut m = i;
            if l < heap.c.len() && heap.c[l] < heap.c[m] {
                m = l;
            }
            if r < heap.c.len() && heap.c[r] < heap.c[m] {
                m = r;
            }
            if m == i {
                break;
            }
            heap.swap(i, m);
            i = m;
        }
        top
    };
    for (key, _) in &edges.entries {
        let a = (*key / nv as u64) as usize;
        let b = (*key % nv as u64) as usize;
        if let Some(p) = place(&pos, &q, &held, &mut qs, onto, a, b) {
            push_entry(&mut heap, p, a, b, version[a], version[b]);
        }
    }

    let mut dead = vec![false; nv];
    let live_round = |round: &mut Vec<Vec<usize>>, alive: &[bool], v: usize| {
        let kept: Vec<usize> = round[v].iter().copied().filter(|t| alive[*t]).collect();
        round[v] = kept;
    };
    let has = |tri: &[usize], t: usize, v: usize| tri[3 * t] == v || tri[3 * t + 1] == v || tri[3 * t + 2] == v;
    // whether moving v's corners of the triangles round it (but those holding `other` too) to p turns none more than 60°
    let keeps_turn = |pos: &mut Vec<f64>, tri: &[usize], round: &[Vec<usize>], v: usize, other: usize, x: f64, y: f64, z: f64| -> bool {
        if pos[3 * v] == x && pos[3 * v + 1] == y && pos[3 * v + 2] == z {
            return true;
        }
        for &t in &round[v] {
            if has(tri, t, other) {
                continue;
            }
            let [ox, oy, oz] = normal_of(pos, tri, t);
            let (sx, sy, sz) = (pos[3 * v], pos[3 * v + 1], pos[3 * v + 2]);
            pos[3 * v] = x;
            pos[3 * v + 1] = y;
            pos[3 * v + 2] = z;
            let [nx, ny, nz] = normal_of(pos, tri, t);
            pos[3 * v] = sx;
            pos[3 * v + 1] = sy;
            pos[3 * v + 2] = sz;
            let was = js::hypot3(ox, oy, oz);
            let now = js::hypot3(nx, ny, nz);
            if !(now > 1e-12 * was) || ox * nx + oy * ny + oz * nz <= MIN_TURN * was * now {
                return false;
            }
        }
        true
    };
    // the neighbours of v, each once, in the order they are first met (a Set's order)
    let neighbours = |tri: &[usize], round: &[Vec<usize>], v: usize| -> Vec<usize> {
        let mut seen: HashSet<usize> = HashSet::new();
        let mut out: Vec<usize> = Vec::new();
        for &t in &round[v] {
            for k in 0..3 {
                let c = tri[3 * t + k];
                if c != v && seen.insert(c) {
                    out.push(c);
                }
            }
        }
        out
    };
    // for `gone` moving onto `stay`: each vertex of gone's the vertex of stay its triangles take
    let pairing = |tri: &[usize], wedge: &[usize], round: &[Vec<usize>], gone: usize, stay: usize, shared: &[usize]| -> Option<HashMap<usize, usize>> {
        let mut to: HashMap<usize, usize> = HashMap::new();
        for &t in shared {
            let from = wedge_at(tri, wedge, t, gone);
            let w = wedge_at(tri, wedge, t, stay);
            if *to.get(&from).unwrap_or(&w) != w {
                return None;
            }
            to.insert(from, w);
        }
        for &t in &round[gone] {
            if !has(tri, t, stay) && !to.contains_key(&wedge_at(tri, wedge, t, gone)) {
                return None;
            }
        }
        Some(to)
    };

    // the collapse of `gone` onto `stay`, its point moved to (x, y, z), when it may be made; whether it was
    let collapse = |pos: &mut Vec<f64>,
                        q: &mut Vec<f64>,
                        tri: &mut Vec<usize>,
                        wedge: &mut Vec<usize>,
                        round: &mut Vec<Vec<usize>>,
                        alive: &mut Vec<bool>,
                        live: &mut usize,
                        border: &mut Vec<bool>,
                        dead: &mut Vec<bool>,
                        version: &mut Vec<u32>,
                        stay: usize,
                        gone: usize,
                        x: f64,
                        y: f64,
                        z: f64|
     -> bool {
        let shared: Vec<usize> = round[stay].iter().copied().filter(|t| has(tri, *t, gone)).collect();
        if shared.is_empty() || shared.len() > 2 {
            return false;
        }
        if shared.len() == 2 && border[stay] && border[gone] {
            return false;
        }
        // the ends' common neighbours must be the shared triangles' third corners only
        let ns = neighbours(tri, round, stay);
        let ng = neighbours(tri, round, gone);
        let ns_set: HashSet<usize> = ns.iter().copied().collect();
        let mut common = 0usize;
        for c in &ng {
            if *c != stay && ns_set.contains(c) {
                common += 1;
            }
        }
        if common != shared.len() {
            return false;
        }
        // a closed piece of four points would fold flat
        if shared.len() == 2 && (ns.len() + ng.len()) as i64 - common as i64 - 2 <= 2 {
            return false;
        }
        if !keeps_turn(pos, tri, round, stay, gone, x, y, z) || !keeps_turn(pos, tri, round, gone, stay, x, y, z) {
            return false;
        }
        let mut to: Option<HashMap<usize, usize>> = None;
        if onto {
            match pairing(tri, wedge, round, gone, stay, &shared) {
                Some(m) => to = Some(m),
                None => return false,
            }
        }
        pos[3 * stay] = x;
        pos[3 * stay + 1] = y;
        pos[3 * stay + 2] = z;
        for k in 0..10 {
            q[10 * stay + k] += q[10 * gone + k];
        }
        border[stay] = border[stay] | border[gone];
        // without values to keep, a point is one vertex: the one that stays
        let sole: usize = if to.is_some() { 0 } else { wedge_at(tri, wedge, round[stay][0], stay) };
        let gone_tris = round[gone].clone();
        for t in gone_tris {
            if has(tri, t, stay) {
                alive[t] = false;
                *live -= 1;
                continue;
            }
            for k in 0..3 {
                if tri[3 * t + k] != gone {
                    continue;
                }
                tri[3 * t + k] = stay;
                wedge[3 * t + k] = match &to {
                    Some(m) => *m.get(&wedge[3 * t + k]).expect("a pairing for every vertex of the gone point"),
                    None => sole,
                };
            }
            round[stay].push(t);
        }
        round[gone] = Vec::new();
        dead[gone] = true;
        live_round(round, alive, stay);
        version[stay] += 1;
        true
    };

    while (live as f64) > target && !heap.c.is_empty() {
        let (a, b, va, vb) = pop(&mut heap);
        if dead[a] || dead[b] || version[a] != va || version[b] != vb {
            continue;
        }
        let Some(p) = place(&pos, &q, &held, &mut qs, onto, a, b) else { continue };
        live_round(&mut round, &alive, a);
        live_round(&mut round, &alive, b);
        let (stay, gone) = if p.stay == a { (a, b) } else { (b, a) };
        let mut made = collapse(
            &mut pos, &mut q, &mut tri, &mut wedge, &mut round, &mut alive, &mut live, &mut border, &mut dead, &mut version, stay, gone, p.x, p.y, p.z,
        );
        // moving onto the other end instead, when that end may go
        if !made && onto && !held[stay] {
            let (gx, gy, gz) = (pos[3 * gone], pos[3 * gone + 1], pos[3 * gone + 2]);
            made = collapse(
                &mut pos, &mut q, &mut tri, &mut wedge, &mut round, &mut alive, &mut live, &mut border, &mut dead, &mut version, gone, stay, gx, gy, gz,
            );
        }
        if !made {
            continue;
        }
        let kept = if dead[a] { b } else { a };
        for c in neighbours(&tri, &round, kept) {
            if let Some(p) = place(&pos, &q, &held, &mut qs, onto, kept, c) {
                push_entry(&mut heap, p, kept, c, version[kept], version[c]);
            }
        }
    }

    // what's left, its vertices numbered afresh
    let mut number: HashMap<usize, usize> = HashMap::new();
    let mut out = Simplified { points: Vec::new(), carried: Vec::new(), triangles: Vec::new(), parts: Vec::new(), given: nt };
    for t in 0..nt {
        if !alive[t] {
            continue;
        }
        for k in 0..3 {
            let w = wedge[3 * t + k];
            let n = match number.get(&w) {
                Some(&n) => n,
                None => {
                    let n = number.len();
                    number.insert(w, n);
                    let v = tri[3 * t + k];
                    out.points.extend_from_slice(&[pos[3 * v], pos[3 * v + 1], pos[3 * v + 2]]);
                    for j in 0..size {
                        out.carried.push(carry[size * w + j]);
                    }
                    n
                }
            };
            out.triangles.push(n as f64);
        }
        out.parts.push(tp[t]);
    }
    Ok(out)
}
