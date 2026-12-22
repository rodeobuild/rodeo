//! print3d.ts's printCheck, step for step (the same float operations in the same order, the same stable sorts, the same
//! maps' insertion order): op 404, in check3d's range. The solids cross as one flat list of numbers (their triangles,
//! 9 to a triangle, world mm), with each solid's count of numbers and its id, and the answer comes back flat too (see
//! `print_check`). The TypeScript's printCheckTs does the work when this hands the input back (to_typescript): a
//! coordinate that is not finite, or a solid whose numbers are not a whole number of triangles.

use crate::check3d::closure_of;
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};
use std::cell::RefCell;
use std::collections::HashMap;
use std::hash::{BuildHasherDefault, Hasher};
use std::sync::OnceLock;

/// The TypeScript's ray stack: Int32Array(128) (check3d and print3d.ts's cross).
const STACK: usize = 128;

/// A multiplicative hash for the maps here, which are only looked up (never iterated), so their answers don't depend on
/// the hash: SipHash spent a fifth of a weld's time.
#[derive(Default)]
struct Fx(u64);

impl Hasher for Fx {
    fn finish(&self) -> u64 {
        self.0
    }
    fn write(&mut self, bytes: &[u8]) {
        for &b in bytes {
            self.write_u64(b as u64);
        }
    }
    fn write_u64(&mut self, i: u64) {
        self.0 = (self.0.rotate_left(5) ^ i).wrapping_mul(0x517c_c1b7_2722_0a95);
    }
    fn write_i32(&mut self, i: i32) {
        self.write_u64(i as u32 as u64);
    }
    fn write_i64(&mut self, i: i64) {
        self.write_u64(i as u64);
    }
    fn write_usize(&mut self, i: usize) {
        self.write_u64(i as u64);
    }
}

type FxMap<K, V> = HashMap<K, V, BuildHasherDefault<Fx>>;

type V3 = [f64; 3];

/// points put on the faces to measure walls from, over the whole model
const WALL_POINTS: f64 = 60_000.0;
/// the most points on one triangle
const FACE_POINTS: f64 = 64.0;
/// faces looked at as overhangs, the largest first
const OVERHANG_FACES: usize = 40_000;
/// points put in the space two solids may share, over the whole model, and for one pair
const CLASH_POINTS: f64 = 200_000.0;
const PAIR_POINTS: f64 = 600.0;
const PAIR_POINTS_MIN: f64 = 48.0;
const MOST_PAIRS: usize = 4_000;
/// solids sharing less than this in any direction only touch, mm
const TOUCH: f64 = 0.05;
/// a wall's two faces are within about 30° of parallel
const PARALLEL: f64 = 0.866;
/// places reported for one solid
const PLACES: usize = 4;

/// directions along no axis, edge or diagonal a drawing is likely to have, to count crossings along (normalised as the
/// TypeScript's PROBES, with Math.hypot)
fn probes() -> &'static [V3; 3] {
    static P: OnceLock<[V3; 3]> = OnceLock::new();
    P.get_or_init(|| {
        [[0.267261, 0.534897, 0.801521], [-0.683013, 0.331295, 0.650976], [0.412289, -0.759836, 0.502611]].map(|d| {
            let l = js::hypot3(d[0], d[1], d[2]);
            [d[0] / l, d[1] / l, d[2] / l]
        })
    })
}

/// Which way a solid's faces are measured on the way up: the axis (0 x, 1 y, 2 z) and its sign, from the code the
/// TypeScript gives: 2 * axis, plus 1 for the way down ("-x" is 1, "y" is 2, "-z" is 5).
fn up_of(code: usize) -> (usize, f64) {
    (code / 2, if code % 2 == 1 { -1.0 } else { 1.0 })
}

/// Math.imul's key of a weld cell: the same int32 for the same cell (the TypeScript's key, `| 0`).
fn cell_key(x: f64, y: f64, z: f64) -> i32 {
    js::to_int32(x).wrapping_mul(73856093) ^ js::to_int32(y).wrapping_mul(19349663) ^ js::to_int32(z).wrapping_mul(83492791)
}

/// The corners of `t` (9 numbers a triangle), those closer than `near` taken as one: which one each corner is, and how
/// many there are. The same cells, chains and search order as the TypeScript's weld.
fn weld(t: &[f64], near: f64) -> (Vec<usize>, usize) {
    let corners = t.len() / 9 * 3;
    let mut of = vec![0usize; corners];
    let mut pts: Vec<f64> = Vec::new();
    let mut next: Vec<i64> = Vec::new();
    let mut cells: FxMap<i32, i64> = FxMap::default();
    // wide cells, so a corner is seldom near enough to a cell's side to need the next one looked in
    let wide = near * 64.0;
    let mut cell = [0.0f64; 3];
    let mut side = [0.0f64; 3];
    for c in 0..corners {
        let p = [t[c * 3], t[c * 3 + 1], t[c * 3 + 2]];
        for k in 0..3 {
            cell[k] = (p[k] / wide).floor();
            let into = p[k] - cell[k] * wide;
            side[k] = if into < near {
                -1.0
            } else if into > wide - near {
                1.0
            } else {
                0.0
            };
        }
        let mut found: i64 = -1;
        let mut m = 0usize;
        while m < 8 && found < 0 {
            let (b0, b1, b2) = (m & 1 != 0, m & 2 != 0, m & 4 != 0);
            if (b0 && side[0] == 0.0) || (b1 && side[1] == 0.0) || (b2 && side[2] == 0.0) {
                m += 1;
                continue;
            }
            let k = cell_key(
                cell[0] + if b0 { side[0] } else { 0.0 },
                cell[1] + if b1 { side[1] } else { 0.0 },
                cell[2] + if b2 { side[2] } else { 0.0 },
            );
            let mut q = cells.get(&k).copied().unwrap_or(-1);
            while q >= 0 {
                let qi = q as usize;
                if (pts[qi * 3] - p[0]).abs() <= near && (pts[qi * 3 + 1] - p[1]).abs() <= near && (pts[qi * 3 + 2] - p[2]).abs() <= near {
                    found = q;
                    break;
                }
                q = next[qi];
            }
            m += 1;
        }
        if found < 0 {
            found = next.len() as i64;
            pts.extend_from_slice(&p);
            let k = cell_key(cell[0], cell[1], cell[2]);
            next.push(cells.get(&k).copied().unwrap_or(-1));
            cells.insert(k, found);
        }
        of[c] = found as usize;
    }
    (of, next.len())
}

/// The root of `i` in a union-find forest, halving the path as the TypeScript does.
fn root(parent: &mut [usize], mut i: usize) -> usize {
    while parent[i] != i {
        let g = parent[parent[i]];
        parent[i] = g;
        i = g;
    }
    i
}

fn join(parent: &mut [usize], a: usize, b: usize) {
    let ra = root(parent, a);
    let rb = root(parent, b);
    if ra != rb {
        parent[ra] = rb;
    }
}

/// One closed solid ready to be asked about: its triangles in a tree of boxes, and the shells they form.
struct Solid {
    id: String,
    n: usize,
    min: V3,
    max: V3,
    /// the rounding of the coordinates, a few times over
    eps: f64,
    /// 9 numbers a triangle (each a 32-bit coordinate's value)
    t: Vec<f64>,
    order: Vec<usize>,
    /// the triangles in the order the tree's leaves hold them, as their first corner and the two edges from it (9
    /// numbers each, the differences the TypeScript takes at each test): a leaf reads its triangles in a row
    leaf: Vec<f64>,
    /// 6 a node: its box
    boxes: Vec<f64>,
    /// a node's first child (the other follows it), or -1 - its first triangle
    child: Vec<i32>,
    count: Vec<i32>,
    /// each triangle's twice-area and normal (normal's answer), computed once
    area2: Vec<f64>,
    nrm: Vec<V3>,
    /// the shell each triangle is of
    shell: Vec<usize>,
    nshells: usize,
    /// by shell: 1 for one that is material, -1 for a hollow in another
    sign: Vec<i8>,
    /// the ray's stack: the TypeScript's Int32Array(STACK), whose slots past its end it cannot write (see cross)
    stack: RefCell<Vec<usize>>,
    /// the parity of each shell along a ray, reused between rays
    odd: RefCell<Vec<u8>>,
}

/// The triangles' box tree, as the TypeScript's grow builds it (the same partitions, the same node order).
fn grow(t: &[f64], n: usize, order: &mut [usize], boxes: &mut [f64], child: &mut [i32], count: &mut [i32]) {
    let mid = |i: usize, k: usize| (t[i * 9 + k] + t[i * 9 + 3 + k] + t[i * 9 + 6 + k]) / 3.0;
    let mut nodes = 1usize;
    let mut todo: Vec<(usize, usize, usize)> = vec![(0, 0, n)];
    while let Some((node, from, to)) = todo.pop() {
        let mut lo: V3 = [f64::INFINITY; 3];
        let mut hi: V3 = [f64::NEG_INFINITY; 3];
        let mut clo: V3 = [f64::INFINITY; 3];
        let mut chi: V3 = [f64::NEG_INFINITY; 3];
        for q in from..to {
            let i = order[q];
            for k in 0..3 {
                for c in [0usize, 3, 6] {
                    let v = t[i * 9 + c + k];
                    if v < lo[k] {
                        lo[k] = v;
                    }
                    if v > hi[k] {
                        hi[k] = v;
                    }
                }
                let m = mid(i, k);
                if m < clo[k] {
                    clo[k] = m;
                }
                if m > chi[k] {
                    chi[k] = m;
                }
            }
        }
        boxes[node * 6..node * 6 + 6].copy_from_slice(&[lo[0], lo[1], lo[2], hi[0], hi[1], hi[2]]);
        let mut axis = 0usize;
        for k in 0..3 {
            if chi[k] - clo[k] > chi[axis] - clo[axis] {
                axis = k;
            }
        }
        if to - from <= 4 || !(chi[axis] > clo[axis]) {
            child[node] = -1 - from as i32;
            count[node] = (to - from) as i32;
            continue;
        }
        let half = (clo[axis] + chi[axis]) / 2.0;
        let mut a = from as isize;
        let mut b = to as isize - 1;
        while a <= b {
            if mid(order[a as usize], axis) < half {
                a += 1;
            } else {
                order.swap(a as usize, b as usize);
                b -= 1;
            }
        }
        let mut a = a as usize;
        // all on one side of the middle by rounding: cut the list in half
        if a == from || a == to {
            a = (from + to) >> 1;
        }
        child[node] = nodes as i32;
        todo.push((nodes, from, a));
        todo.push((nodes + 1, a, to));
        nodes += 2;
    }
}

/// Which shell each triangle is of: those joined by their corners.
fn shells(t: &[f64], n: usize, eps: f64) -> (Vec<usize>, usize) {
    let (corner, corners) = weld(t, eps);
    let mut parent: Vec<usize> = (0..corners).collect();
    for i in 0..n {
        join(&mut parent, corner[i * 3], corner[i * 3 + 1]);
        join(&mut parent, corner[i * 3], corner[i * 3 + 2]);
    }
    let mut names: FxMap<usize, usize> = FxMap::default();
    let mut of = vec![0usize; n];
    for i in 0..n {
        let r = root(&mut parent, corner[i * 3]);
        let next = names.len();
        let s = *names.entry(r).or_insert(next);
        of[i] = s;
    }
    (of, names.len().max(1))
}

impl Solid {
    fn new(id: String, t: Vec<f64>) -> Solid {
        let n = t.len() / 9;
        let mut min: V3 = [f64::INFINITY; 3];
        let mut max: V3 = [f64::NEG_INFINITY; 3];
        let mut far = 0.0f64;
        for i in 0..n * 9 {
            let k = i % 3;
            if t[i] < min[k] {
                min[k] = t[i];
            }
            if t[i] > max[k] {
                max[k] = t[i];
            }
            far = js::max(far, t[i].abs());
        }
        let eps = js::max(1e-4, far * 5e-7);
        let mut order: Vec<usize> = (0..n).collect();
        let mut boxes = vec![0.0f64; (2 * n).max(1) * 6];
        let mut child = vec![0i32; (2 * n).max(1)];
        let mut count = vec![0i32; (2 * n).max(1)];
        grow(&t, n, &mut order, &mut boxes, &mut child, &mut count);
        let (shell, nshells) = shells(&t, n, eps);
        // each leaf's triangle as its first corner and its two edges, the differences taken once (the same values)
        let mut leaf = vec![0f64; n * 9];
        for q in 0..n {
            let o = order[q] * 9;
            let (ax, ay, az) = (t[o], t[o + 1], t[o + 2]);
            let vals = [ax, ay, az, t[o + 3] - ax, t[o + 4] - ay, t[o + 5] - az, t[o + 6] - ax, t[o + 7] - ay, t[o + 8] - az];
            leaf[q * 9..q * 9 + 9].copy_from_slice(&vals);
        }
        let mut area2 = Vec::with_capacity(n);
        let mut nrm = Vec::with_capacity(n);
        for i in 0..n {
            let (a, v) = normal_of(&t, i);
            area2.push(a);
            nrm.push(v);
        }
        let mut s = Solid {
            id,
            n,
            min,
            max,
            eps,
            t,
            order,
            leaf,
            boxes,
            child,
            count,
            area2,
            nrm,
            shell,
            nshells,
            sign: vec![1i8; nshells],
            stack: RefCell::new(vec![0usize; STACK]),
            odd: RefCell::new(Vec::new()),
        };
        if nshells > 1 {
            s.sign = s.hollows(nshells);
        }
        s
    }

    /// Calls `hit` with the distance and triangle of every face a line from `at` along `d` (length 1) crosses, up to
    /// `reach`. The stack is the TypeScript's: STACK slots, a push past them is lost, and a pop past them reads nothing,
    /// so the subtrees the TypeScript can't stack are not searched (the same answers, deep trees or not).
    fn cross(&self, at: V3, d: V3, reach: f64, mut hit: impl FnMut(f64, usize)) {
        let mut stack = self.stack.borrow_mut();
        let mut top = 0usize;
        stack[0] = 0;
        top += 1;
        let inv = [1.0 / d[0], 1.0 / d[1], 1.0 / d[2]];
        let g = self.eps;
        while top > 0 {
            top -= 1;
            if top >= STACK {
                continue;
            }
            let node = stack[top];
            let b = node * 6;
            // the box, a little grown: a flat face's has no thickness
            let mut near = 0.0f64;
            let mut far = reach;
            for k in 0..3 {
                let o = at[k];
                if d[k] == 0.0 {
                    if o < self.boxes[b + k] - g || o > self.boxes[b + 3 + k] + g {
                        far = -1.0;
                    }
                    continue;
                }
                let p = (self.boxes[b + k] - g - o) * inv[k];
                let q = (self.boxes[b + 3 + k] + g - o) * inv[k];
                near = js::max(near, js::min(p, q));
                far = js::min(far, js::max(p, q));
            }
            if near > far {
                continue;
            }
            if self.child[node] >= 0 {
                let c = self.child[node] as usize;
                for v in [c, c + 1] {
                    if top < STACK {
                        stack[top] = v;
                    }
                    top += 1;
                }
                continue;
            }
            let first = (-1 - self.child[node]) as usize;
            for q in first..first + self.count[node] as usize {
                let v = &self.leaf[q * 9..q * 9 + 9];
                let (ax, ay, az) = (v[0], v[1], v[2]);
                let (e1x, e1y, e1z) = (v[3], v[4], v[5]);
                let (e2x, e2y, e2z) = (v[6], v[7], v[8]);
                let px = d[1] * e2z - d[2] * e2y;
                let py = d[2] * e2x - d[0] * e2z;
                let pz = d[0] * e2y - d[1] * e2x;
                let det = e1x * px + e1y * py + e1z * pz;
                if det == 0.0 {
                    continue;
                }
                let (sx, sy, sz) = (at[0] - ax, at[1] - ay, at[2] - az);
                let u = (sx * px + sy * py + sz * pz) / det;
                if u < 0.0 || u > 1.0 {
                    continue;
                }
                let qx = sy * e1z - sz * e1y;
                let qy = sz * e1x - sx * e1z;
                let qz = sx * e1y - sy * e1x;
                let vv = (d[0] * qx + d[1] * qy + d[2] * qz) / det;
                if vv < 0.0 || u + vv > 1.0 {
                    continue;
                }
                let dist = (e2x * qx + e2y * qy + e2z * qz) / det;
                if dist > 0.0 && dist <= reach {
                    hit(dist, self.order[q]);
                }
            }
        }
    }

    /// A shell wholly inside an odd number of others is a hollow.
    fn hollows(&self, count: usize) -> Vec<i8> {
        let mut lo = vec![f64::INFINITY; count * 3];
        let mut hi = vec![f64::NEG_INFINITY; count * 3];
        let mut some = vec![-1i64; count];
        for i in 0..self.n {
            let s = self.shell[i];
            if some[s] < 0 {
                some[s] = i as i64;
            }
            for c in 0..9 {
                let k = s * 3 + c % 3;
                let v = self.t[i * 9 + c];
                if v < lo[k] {
                    lo[k] = v;
                }
                if v > hi[k] {
                    hi[k] = v;
                }
            }
        }
        let mut sign = vec![1i8; count];
        for s in 0..count {
            let i = some[s] as usize * 9;
            let at: V3 = [0, 1, 2].map(|k| (self.t[i + k] + self.t[i + 3 + k] + self.t[i + 6 + k]) / 3.0);
            let around = self.crossings(at, probes()[0]);
            let mut depth = 0usize;
            for o in 0..count {
                if o == s || around[o] == 0 {
                    continue;
                }
                let within = (0..3).all(|k| lo[s * 3 + k] > lo[o * 3 + k] && hi[s * 3 + k] < hi[o * 3 + k]);
                if within {
                    depth += 1;
                }
            }
            if depth % 2 == 1 {
                sign[s] = -1;
            }
        }
        sign
    }

    /// By shell, whether a line from `at` along `d` crosses it an odd number of times (it starts inside it).
    fn crossings(&self, at: V3, d: V3) -> Vec<u8> {
        let mut odd = vec![0u8; self.nshells];
        self.cross(at, d, f64::INFINITY, |_, i| odd[self.shell[i]] ^= 1);
        odd
    }

    /// Whether the material is on the way of a line from `at` along `d`: the shells it crosses an odd number of times,
    /// summed by their signs. The parities are the solid's own buffer, reused between rays.
    fn material_along(&self, at: V3, d: V3) -> bool {
        let mut odd = self.odd.borrow_mut();
        odd.clear();
        odd.resize(self.nshells, 0);
        self.cross(at, d, f64::INFINITY, |_, i| odd[self.shell[i]] ^= 1);
        let mut depth = 0i32;
        for s in 0..odd.len() {
            if odd[s] != 0 {
                depth += self.sign[s] as i32;
            }
        }
        depth > 0
    }

    /// Whether `at` is inside the solid's material: two lines from it agreeing, or a third to settle it (one can graze an
    /// edge).
    fn material(&self, at: V3) -> bool {
        for k in 0..3 {
            if at[k] < self.min[k] || at[k] > self.max[k] {
                return false;
            }
        }
        let p = probes();
        let a = self.material_along(at, p[0]);
        if self.material_along(at, p[1]) == a {
            a
        } else {
            self.material_along(at, p[2])
        }
    }

    /// Twice a triangle's area (the length of its cross product, as Math.hypot gives it), and its normal (length 1),
    /// either way round.
    fn normal(&self, i: usize) -> (f64, V3) {
        (self.area2[i], self.nrm[i])
    }
}

/// normal, for triangle i of `t`: the cross product's length (Math.hypot), and its direction (length 1 when it has one).
fn normal_of(t: &[f64], i: usize) -> (f64, V3) {
    let o = i * 9;
    let a = [t[o + 3] - t[o], t[o + 4] - t[o + 1], t[o + 5] - t[o + 2]];
    let b = [t[o + 6] - t[o], t[o + 7] - t[o + 1], t[o + 8] - t[o + 2]];
    let n: V3 = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    let l = js::hypot3(n[0], n[1], n[2]);
    (l, if l > 0.0 { [n[0] / l, n[1] / l, n[2] / l] } else { n })
}

/// The k-th of a run of points spread evenly over a triangle, as shares of its three corners; never on an edge.
fn spread(k: usize) -> V3 {
    let kf = k as f64;
    let mut u = (0.4142135 + kf * 0.7548776662466927) % 1.0;
    let mut v = (0.3178372 + kf * 0.5698402909980532) % 1.0;
    if u + v > 1.0 {
        let (nu, nv) = (1.0 - u, 1.0 - v);
        u = nu;
        v = nv;
    }
    [1.0 - u - v, u, v]
}

/// A thin place: on one side of a wall, and straight through it on the other.
#[derive(Clone)]
struct Wall {
    solid: usize,
    at: V3,
    to: V3,
    thickness: f64,
}

/// Whether two thin places are one wall: the straight way between them stays inside it, with open air as near on both
/// sides.
fn same_wall(s: &Solid, a: &Wall, b: &Wall) -> bool {
    let steps = 12usize;
    let out = (0.6 * js::max(a.thickness, b.thickness)) / a.thickness;
    for i in 1..steps {
        let f = i as f64 / steps as f64;
        let p: V3 = [0, 1, 2].map(|k| ((a.at[k] + a.to[k]) * (1.0 - f) + (b.at[k] + b.to[k]) * f) / 2.0);
        if !s.material(p) {
            return false;
        }
        for way in [out, -out] {
            let q = [
                p[0] + (a.to[0] - a.at[0]) * way,
                p[1] + (a.to[1] - a.at[1]) * way,
                p[2] + (a.to[2] - a.at[2]) * way,
            ];
            if s.material(q) {
                return false;
            }
        }
    }
    true
}

/// The thinnest places of `found`, one for each wall and no two nearer than `apart`.
fn places(s: &Solid, found: Vec<Wall>, apart: f64) -> Vec<Wall> {
    let mut found = found;
    js::sort_by(&mut found, |p, q| p.thickness - q.thickness);
    // indexes into found: those reported, and those on a wall already reported
    let mut out: Vec<usize> = Vec::new();
    let mut seen: Vec<usize> = Vec::new();
    for fi in 0..found.len() {
        if out.len() >= PLACES {
            break;
        }
        let f = &found[fi];
        let mut nearest: Option<usize> = None;
        let mut least = f64::INFINITY;
        for &oi in &seen {
            let o = &found[oi];
            let d = js::hypot3(o.at[0] - f.at[0], o.at[1] - f.at[1], o.at[2] - f.at[2]);
            if d < least {
                nearest = Some(oi);
                least = d;
            }
        }
        if least < apart {
            continue;
        }
        seen.push(fi);
        let same_as_nearest = match nearest {
            Some(oi) => same_wall(s, &found[oi], f),
            None => false,
        };
        if !same_as_nearest && !out.iter().any(|&oi| same_wall(s, &found[oi], f)) {
            out.push(fi);
        }
    }
    out.into_iter().map(|i| found[i].clone()).collect()
}

/// The thin walls of the closed solids, thinnest first.
fn thin_walls(solids: &[Solid], wall: f64) -> Vec<Wall> {
    let mut area = 0.0f64;
    let mut faces = 0usize;
    for s in solids {
        faces += s.n;
        for i in 0..s.n {
            area += s.normal(i).0;
        }
    }
    let spare = js::max(0.0, WALL_POINTS - faces as f64);
    // more faces than points: every so many
    let step = js::max(1.0, (faces as f64 / WALL_POINTS).ceil()) as usize;
    let mut out: Vec<Wall> = Vec::new();
    for (si, s) in solids.iter().enumerate() {
        let mut found: Vec<Wall> = Vec::new();
        let h = js::max(4.0 * s.eps, wall * 0.01);
        let mut hits: Vec<f64> = Vec::new();
        for i in (0..s.n).step_by(step) {
            let (area2, n) = s.normal(i);
            if area2 <= s.eps * s.eps {
                continue;
            }
            let points = js::min(FACE_POINTS, 1.0 + ((spare * area2) / js::max(area, 1e-9)).floor()) as usize;
            for k in 0..points {
                let w = spread(k);
                let at: V3 = [0, 1, 2].map(|c| s.t[i * 9 + c] * w[0] + s.t[i * 9 + 3 + c] * w[1] + s.t[i * 9 + 6 + c] * w[2]);
                for way in [1.0f64, -1.0] {
                    let d: V3 = [n[0] * way, n[1] * way, n[2] * way];
                    hits.clear();
                    s.cross(at, d, wall * 0.99, |t, j| {
                        let m = s.normal(j).1;
                        if t > 2.0 * s.eps && (m[0] * d[0] + m[1] * d[1] + m[2] * d[2]).abs() >= PARALLEL {
                            hits.push(t);
                        }
                    });
                    if hits.is_empty() {
                        continue;
                    }
                    let along = |t: f64| -> V3 { [at[0] + d[0] * t, at[1] + d[1] * t, at[2] + d[2] * t] };
                    js::sort_by(&mut hits, |p, q| p - q);
                    // into the material here, and out of the open air behind
                    if !s.material(along(js::min(h, hits[0] / 2.0))) || s.material(along(-h)) {
                        continue;
                    }
                    // the first face with open air past it: others are where two of its shells meet
                    if let Some(t) = hits.iter().copied().find(|&x| !s.material(along(x + h))) {
                        found.push(Wall { solid: si, at, to: along(t), thickness: t });
                    }
                }
            }
        }
        let apart = js::max(5.0 * wall, js::hypot3(s.max[0] - s.min[0], s.max[1] - s.min[1], s.max[2] - s.min[2]) / 6.0);
        out.extend(places(s, found, apart));
    }
    js::sort_by(&mut out, |p, q| p.thickness - q.thickness);
    out
}

/// An overhang: the faces of one solid that hang out, joined by corners, as the TypeScript's overhangs reports them.
struct Hang {
    solid: usize,
    at: V3,
    area: f64,
    size: [f64; 2],
    angle: f64,
    tris: Vec<f64>,
}

/// A face that may hang: its solid, its triangle, twice its area and how far its normal leans on the way up.
struct Face {
    solid: usize,
    tri: usize,
    area2: f64,
    tilt: f64,
}

fn overhangs(solids: &[Solid], limit: f64, up: usize) -> Vec<Hang> {
    let (axis, way) = up_of(up);
    let level: Vec<usize> = (0..3).filter(|&k| k != axis).collect();
    // a little over the limit, so faces drawn at exactly 45° pass
    let least = js::sin((js::min(89.5, limit + 0.5) * std::f64::consts::PI) / 180.0);
    let mut all: Vec<Face> = Vec::new();
    for (si, s) in solids.iter().enumerate() {
        // what stands on the bed needs no support
        let bed = if way > 0.0 { s.min[axis] } else { -s.max[axis] };
        let rest = bed + js::max(4.0 * s.eps, 0.05);
        for i in 0..s.n {
            let (area2, n) = s.normal(i);
            let tilt = n[axis].abs();
            if tilt <= least || area2 <= 0.0 {
                continue;
            }
            if [0usize, 3, 6].iter().all(|&c| s.t[i * 9 + c + axis] * way <= rest) {
                continue;
            }
            all.push(Face { solid: si, tri: i, area2, tilt });
        }
    }
    // the largest faces, when there are too many
    if all.len() > OVERHANG_FACES {
        js::sort_by(&mut all, |p, q| q.area2 - p.area2);
        all.truncate(OVERHANG_FACES);
    }
    // the faces with air under them and material over them, by solid in first-seen order
    let mut groups: Vec<(usize, Vec<usize>)> = Vec::new();
    let mut slot: FxMap<usize, usize> = FxMap::default();
    for (fi, f) in all.iter().enumerate() {
        let s = &solids[f.solid];
        let w = spread(0);
        let at: V3 = [0, 1, 2].map(|c| s.t[f.tri * 9 + c] * w[0] + s.t[f.tri * 9 + 3 + c] * w[1] + s.t[f.tri * 9 + 6 + c] * w[2]);
        let h = js::max(4.0 * s.eps, 0.01);
        let mut over = at;
        let mut under = at;
        over[axis] += h * way;
        under[axis] -= h * way;
        if !s.material(over) || s.material(under) {
            continue;
        }
        match slot.get(&f.solid) {
            Some(&g) => groups[g].1.push(fi),
            None => {
                slot.insert(f.solid, groups.len());
                groups.push((f.solid, vec![fi]));
            }
        }
    }
    let mut out: Vec<Hang> = Vec::new();
    for (si, list) in groups {
        let s = &solids[si];
        // the faces of this solid, as one list of numbers
        let mut t: Vec<f64> = Vec::with_capacity(list.len() * 9);
        for &fi in &list {
            let tri = all[fi].tri;
            t.extend_from_slice(&s.t[tri * 9..tri * 9 + 9]);
        }
        // faces joined by a corner hang together
        let (corner, count) = weld(&t, s.eps);
        let mut parent: Vec<usize> = (0..count).collect();
        for k in 0..list.len() {
            join(&mut parent, corner[k * 3], corner[k * 3 + 1]);
            join(&mut parent, corner[k * 3], corner[k * 3 + 2]);
        }
        let mut gmap: FxMap<usize, usize> = FxMap::default();
        let mut gs: Vec<Vec<usize>> = Vec::new();
        for k in 0..list.len() {
            let r = root(&mut parent, corner[k * 3]);
            match gmap.get(&r) {
                Some(&g) => gs[g].push(k),
                None => {
                    gmap.insert(r, gs.len());
                    gs.push(vec![k]);
                }
            }
        }
        let middle = |k: usize| -> V3 { [0, 1, 2].map(|c| (t[k * 9 + c] + t[k * 9 + 3 + c] + t[k * 9 + 6 + c]) / 3.0) };
        for g in gs {
            let mut lo = [f64::INFINITY; 2];
            let mut hi = [f64::NEG_INFINITY; 2];
            let mut mid: V3 = [0.0; 3];
            let mut area2 = 0.0f64;
            let mut tilt = 0.0f64;
            for &k in &g {
                let f = &all[list[k]];
                let m = middle(k);
                for c in 0..3 {
                    mid[c] += m[c] * f.area2;
                }
                area2 += f.area2;
                tilt = js::max(tilt, f.tilt);
                for c in [0usize, 3, 6] {
                    for (e, &axis_at) in level.iter().enumerate() {
                        lo[e] = js::min(lo[e], t[k * 9 + c + axis_at]);
                        hi[e] = js::max(hi[e], t[k * 9 + c + axis_at]);
                    }
                }
            }
            // the two level extents, the shorter first (two numbers sorted by p - q)
            let (mut s0, mut s1) = (hi[0] - lo[0], hi[1] - lo[1]);
            if s1 - s0 < 0.0 {
                std::mem::swap(&mut s0, &mut s1);
            }
            // a printer bridges a gap this small
            if s0 < 1.0 {
                continue;
            }
            for c in 0..3 {
                mid[c] /= area2;
            }
            let from = |k: usize| -> f64 {
                let m = middle(k);
                js::hypot3(m[0] - mid[0], m[1] - mid[1], m[2] - mid[2])
            };
            let mut best = g[0];
            for &k in &g {
                if from(k) < from(best) {
                    best = k;
                }
            }
            let at = middle(best);
            let mut tris: Vec<f64> = Vec::with_capacity(g.len() * 9);
            for &k in &g {
                tris.extend_from_slice(&t[k * 9..k * 9 + 9]);
            }
            out.push(Hang {
                solid: si,
                at,
                area: area2 / 2.0,
                size: [s0, s1],
                angle: (js::asin(js::min(1.0, tilt)) * 180.0) / std::f64::consts::PI,
                tris,
            });
        }
    }
    js::sort_by(&mut out, |p, q| q.area - p.area);
    out
}

/// A clash: two solids that share some space, the point at its middle and about how much.
struct Clash {
    a: usize,
    b: usize,
    at: V3,
    volume: f64,
}

fn clashes(solids: &[Solid]) -> (Vec<Clash>, usize) {
    let mut sorted: Vec<usize> = (0..solids.len()).collect();
    js::sort_by(&mut sorted, |&p, &q| solids[p].min[0] - solids[q].min[0]);
    let mut pairs: Vec<(usize, usize)> = Vec::new();
    let mut left = 0usize;
    for i in 0..sorted.len() {
        let a = &solids[sorted[i]];
        let mut j = i + 1;
        while j < sorted.len() && solids[sorted[j]].min[0] < a.max[0] - TOUCH {
            let b = &solids[sorted[j]];
            let overlap = (0..3).all(|k| js::min(a.max[k], b.max[k]) - js::max(a.min[k], b.min[k]) > TOUCH);
            if overlap {
                if pairs.len() < MOST_PAIRS {
                    pairs.push((sorted[i], sorted[j]));
                } else {
                    left += 1;
                }
            }
            j += 1;
        }
    }
    let points = js::max(PAIR_POINTS_MIN, js::min(PAIR_POINTS, (CLASH_POINTS / js::max(1.0, pairs.len() as f64)).floor()));
    let mut found: Vec<Clash> = Vec::new();
    for &(ai, bi) in &pairs {
        let a = &solids[ai];
        let b = &solids[bi];
        let lo: V3 = [0, 1, 2].map(|k| js::max(a.min[k], b.min[k]));
        let side: V3 = [0, 1, 2].map(|k| js::min(a.max[k], b.max[k]) - lo[k]);
        let mut both: Vec<V3> = Vec::new();
        for i in 0..points as usize {
            let fi = (i + 1) as f64;
            let at: V3 = [
                lo[0] + side[0] * ((0.5 + fi * 0.8191725133961645) % 1.0),
                lo[1] + side[1] * ((0.5 + fi * 0.6710436067037893) % 1.0),
                lo[2] + side[2] * ((0.5 + fi * 0.5497004779019703) % 1.0),
            ];
            if a.material(at) && b.material(at) {
                both.push(at);
            }
        }
        if both.is_empty() {
            continue;
        }
        let mut mid: V3 = [0.0; 3];
        for k in 0..3 {
            let mut sum = 0.0f64;
            for p in &both {
                sum += p[k];
            }
            mid[k] = sum / both.len() as f64;
        }
        let from = |p: &V3| js::hypot3(p[0] - mid[0], p[1] - mid[1], p[2] - mid[2]);
        let mut best = both[0];
        for p in &both[1..] {
            if from(p) < from(&best) {
                best = *p;
            }
        }
        let volume = (side[0] * side[1] * side[2] * both.len() as f64) / points;
        found.push(Clash { a: ai, b: bi, at: best, volume });
    }
    js::sort_by(&mut found, |p, q| q.volume - p.volume);
    (found, left)
}

/// A solid as the input gives it: its id, its group (when it is a piece of one), and where its numbers are.
struct Part {
    id: String,
    group: Option<String>,
    range: std::ops::Range<usize>,
}

/// The open pieces that meet each other, together, as lists of indexes into `pieces`: some files bring one solid in as
/// a piece for each of its colours or faces, grouped, and only together do they close.
fn touching(pieces: &[&Part], tris: &[f64]) -> Vec<Vec<usize>> {
    if pieces.len() < 2 {
        return (0..pieces.len()).map(|i| vec![i]).collect();
    }
    let mut all: Vec<f64> = Vec::new();
    for p in pieces {
        all.extend_from_slice(&tris[p.range.clone()]);
    }
    let mut size = 0.0f64;
    for &v in &all {
        size = js::max(size, v.abs());
    }
    let (of, count) = weld(&all, js::max(1e-4, size * 5e-7));
    let mut parent: Vec<usize> = (0..count + pieces.len()).collect();
    let mut corner = 0usize;
    for (i, p) in pieces.iter().enumerate() {
        for _ in 0..(p.range.end - p.range.start) / 3 {
            join(&mut parent, count + i, of[corner]);
            corner += 1;
        }
    }
    let mut map: FxMap<usize, usize> = FxMap::default();
    let mut sets: Vec<Vec<usize>> = Vec::new();
    for i in 0..pieces.len() {
        let r = root(&mut parent, count + i);
        match map.get(&r) {
            Some(&g) => sets[g].push(i),
            None => {
                map.insert(r, sets.len());
                sets.push(vec![i]);
            }
        }
    }
    sets
}

fn num(v: &Value) -> Result<f64, String> {
    v.as_f64().ok_or_else(|| "a number is expected".to_string())
}

fn strings(v: &Value) -> Result<Vec<String>, String> {
    let list = v.as_arr().ok_or("a list of strings is expected")?;
    list.iter().map(|x| x.as_str().map(|s| s.to_string()).ok_or_else(|| "a string is expected".to_string())).collect()
}

/// printCheck: the input is the solids' triangles (one flat list, 9 numbers a triangle, world mm), each solid's count of
/// numbers, its id, its group and whether it has one, then the resolved wall, overhang limit and up code (see
/// `up_of`). The answer is flat: `thin` 7 numbers a wall (at, to, thickness) with `thinIds`; `overhang` 7 numbers an
/// overhang (at, area, the two level sizes, the angle) with `overhangIds`, the triangles of all of them in
/// `overhangTris` and each one's count of numbers in `overhangLens`; `clash` 4 numbers a clash (at, volume) with
/// `clashIds` (two ids a clash); `open` and `pairsLeft` as printCheck gives them.
fn print_check(input: &Value) -> Result<Value, String> {
    let tris = input.at(0).nums().ok_or("the triangles are a list of numbers")?;
    let lens = input.at(1).nums().ok_or("the lengths are a list of numbers")?;
    let ids = strings(input.at(2))?;
    let groups = strings(input.at(3))?;
    let has_group = input.at(4).nums().ok_or("the group flags are a list of numbers")?;
    let wall = num(input.at(5))?;
    let overhang = num(input.at(6))?;
    let up = num(input.at(7))? as usize;
    if tris.iter().any(|t| !t.is_finite()) {
        return Err(to_typescript("a coordinate is not finite"));
    }
    if lens.len() != ids.len() || has_group.len() != ids.len() || groups.len() != ids.len() {
        return Err(to_typescript("the solids' lists are not the same length"));
    }
    let mut parts: Vec<Part> = Vec::with_capacity(ids.len());
    let mut at = 0usize;
    for k in 0..ids.len() {
        let len = lens[k] as usize;
        if at + len > tris.len() || len % 9 != 0 {
            return Err(to_typescript("a solid's numbers are not whole triangles"));
        }
        parts.push(Part {
            id: ids[k].clone(),
            group: if has_group[k] != 0.0 { Some(groups[k].clone()) } else { None },
            range: at..at + len,
        });
        at += len;
    }
    let all_count = parts.len();

    let mut closed: Vec<Solid> = Vec::new();
    let mut open: Vec<String> = Vec::new();
    let mut pieces: Vec<&Part> = Vec::new();
    for p in &parts {
        let mine = &tris[p.range.clone()];
        if closure_of(mine, None).open == 0 {
            closed.push(Solid::new(p.id.clone(), mine.to_vec()));
        } else if p.group.is_none() {
            open.push(p.id.clone());
        } else {
            pieces.push(p);
        }
    }
    for together in touching(&pieces, &tris) {
        let members: Vec<&Part> = together.iter().map(|&i| pieces[i]).collect();
        let whole: Option<Vec<f64>> = if members.len() > 1 {
            let mut w: Vec<f64> = Vec::new();
            for p in &members {
                w.extend_from_slice(&tris[p.range.clone()]);
            }
            Some(w)
        } else {
            None
        };
        match whole {
            Some(w) if closure_of(&w, None).open == 0 => {
                // all there is in its group: the group itself; else the largest of the pieces stands for them
                let id = if together.len() == all_count {
                    members[0].group.clone().unwrap_or_default()
                } else {
                    let mut big = members[0];
                    for p in &members[1..] {
                        if p.range.len() > big.range.len() {
                            big = p;
                        }
                    }
                    big.id.clone()
                };
                closed.push(Solid::new(id, w));
            }
            _ => {
                for p in &members {
                    open.push(p.id.clone());
                }
            }
        }
    }

    let (clash_found, left) = clashes(&closed);
    let thin = thin_walls(&closed, wall);
    let hangs = overhangs(&closed, overhang, up);

    let mut thin_ids = Vec::new();
    let mut thin_nums = Vec::new();
    for w in &thin {
        thin_ids.push(Value::Str(closed[w.solid].id.clone()));
        thin_nums.extend_from_slice(&[w.at[0], w.at[1], w.at[2], w.to[0], w.to[1], w.to[2], w.thickness]);
    }
    let mut over_ids = Vec::new();
    let mut over_nums = Vec::new();
    let mut over_lens = Vec::new();
    let mut over_tris: Vec<f64> = Vec::new();
    for h in &hangs {
        over_ids.push(Value::Str(closed[h.solid].id.clone()));
        over_nums.extend_from_slice(&[h.at[0], h.at[1], h.at[2], h.area, h.size[0], h.size[1], h.angle]);
        over_lens.push(h.tris.len() as f64);
        over_tris.extend_from_slice(&h.tris);
    }
    let mut clash_ids = Vec::new();
    let mut clash_nums = Vec::new();
    for c in &clash_found {
        clash_ids.push(Value::Str(closed[c.a].id.clone()));
        clash_ids.push(Value::Str(closed[c.b].id.clone()));
        clash_nums.extend_from_slice(&[c.at[0], c.at[1], c.at[2], c.volume]);
    }
    let solids = closed.len() + open.len();
    Ok(Obj::new()
        .set("solids", Value::Num(solids as f64))
        .set("thinIds", Value::Arr(thin_ids))
        .set("thin", Value::Nums(thin_nums))
        .set("overhangIds", Value::Arr(over_ids))
        .set("overhang", Value::Nums(over_nums))
        .set("overhangLens", Value::Nums(over_lens))
        .set("overhangTris", Value::Nums(over_tris))
        .set("clashIds", Value::Arr(clash_ids))
        .set("clash", Value::Nums(clash_nums))
        .set("open", Value::Arr(open.into_iter().map(Value::Str).collect()))
        .set("pairsLeft", Value::Num(left as f64))
        .into())
}

/// The operations of print3d.ts: 4 printCheck (op 404).
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        4 => print_check(input),
        _ => Err(format!("no operation {own}")),
    }
}
