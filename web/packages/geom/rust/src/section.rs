//! sectionCut.ts's section cuts, step for step: op 1 sectionView (the drawing's pieces: cut outlines, holes, cut lines and
//! visible lines, with the hidden ones when asked) and op 2 nearestHit. The same float operations in the same order as
//! the TypeScript (its `*Ts` bodies), f32 where the input is a Float32Array; the Maps and Sets keep the TypeScript's
//! insertion order (OMap). Input that is not finite, or a frame with a NaN, is handed back to the TypeScript.

use rodeo_format::earcut::earcut;
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Key, Value};
use std::collections::{HashMap, HashSet};

/// faces meeting at more than 25 degrees make a crease that's drawn: Math.cos((25 * Math.PI) / 180) (V8's cos, by its bits)
const CREASE: f64 = f64::from_bits(0x3fed_0079_302d_d767);

/// a point in the view: across, up, and how far beyond the plane
pub type V = [f64; 3];

/// a point on the drawing
#[derive(Clone, Copy, Debug, PartialEq, Default)]
pub struct P {
    pub x: f64,
    pub y: f64,
}

/// a box (sides may be infinite)
#[derive(Clone, Copy)]
pub struct Bx {
    pub x0: f64,
    pub y0: f64,
    pub x1: f64,
    pub y1: f64,
}

/// the frame a section looks through (SectionFrame)
#[derive(Clone, Copy)]
pub struct Frame {
    pub origin: V,
    pub right: V,
    pub up: V,
    pub toward: V,
    pub depth: f64,
    pub across: Bx,
}

/// one object's piece of a mesh (CutMesh): its triangles (9 floats a triangle) and edges (6 floats a segment)
pub struct Mesh {
    pub id: String,
    pub tris: Vec<f32>,
    pub edges: Vec<f32>,
    pub color: String,
}

/// a key of a point the chains join on: the rounded coordinates, with -0 as 0 (the TypeScript's string keys)
type K3 = [u64; 3];
type K2 = [u64; 2];

fn nb(x: f64) -> u64 {
    if x == 0.0 {
        0
    } else {
        x.to_bits()
    }
}

/// a join key in the cut: a vertex (v + its key) or an edge's two ends (canonical order), the TypeScript's `v…` and `…|…` strings
#[derive(Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Debug)]
pub enum Ck {
    Vert(K3),
    Edge(K3, K3),
}

fn edge_key(a: K3, b: K3) -> Ck {
    if a <= b {
        Ck::Edge(a, b)
    } else {
        Ck::Edge(b, a)
    }
}

/// a Map that keeps its keys in the order they were first set, as JavaScript's Map iterates
pub struct OMap<K: std::hash::Hash + Eq + Clone, T> {
    idx: HashMap<K, usize>,
    items: Vec<(K, T)>,
}

impl<K: std::hash::Hash + Eq + Clone, T> OMap<K, T> {
    pub fn new() -> Self {
        OMap { idx: HashMap::new(), items: Vec::new() }
    }
    pub fn get_mut(&mut self, k: &K) -> Option<&mut T> {
        let i = *self.idx.get(k)?;
        Some(&mut self.items[i].1)
    }
    pub fn get(&self, k: &K) -> Option<&T> {
        let i = *self.idx.get(k)?;
        Some(&self.items[i].1)
    }
    pub fn insert(&mut self, k: K, v: T) {
        if let Some(&i) = self.idx.get(&k) {
            self.items[i].1 = v;
        } else {
            self.idx.insert(k.clone(), self.items.len());
            self.items.push((k, v));
        }
    }
    pub fn values(&self) -> impl Iterator<Item = &T> {
        self.items.iter().map(|(_, v)| v)
    }
    pub fn iter(&self) -> impl Iterator<Item = (&K, &T)> {
        self.items.iter().map(|(k, v)| (k, v))
    }
}

impl<K: std::hash::Hash + Eq + Clone, T: Default> OMap<K, T> {
    /// the entry for `k`, made empty when it has none
    pub fn entry(&mut self, k: K) -> &mut T {
        if !self.idx.contains_key(&k) {
            self.insert(k.clone(), T::default());
        }
        let i = self.idx[&k];
        &mut self.items[i].1
    }
}

fn q(v: f64, tol: f64) -> f64 {
    js::round(v / (tol / 4.0))
}

fn key3(p: V, tol: f64) -> K3 {
    [nb(q(p[0], tol)), nb(q(p[1], tol)), nb(q(p[2], tol))]
}

fn key2(x: f64, y: f64, tol: f64) -> K2 {
    [nb(q(x, tol)), nb(q(y, tol))]
}

/// twice the signed area of a ring
pub fn area2(ring: &[P]) -> f64 {
    let n = ring.len();
    let mut s = 0.0;
    let mut j = n.wrapping_sub(1);
    for i in 0..n {
        s += ring[j].x * ring[i].y - ring[i].x * ring[j].y;
        j = i;
    }
    s
}

pub fn inside(p: P, ring: &[P]) -> bool {
    let mut hit = false;
    let n = ring.len();
    let mut j = n.wrapping_sub(1);
    for i in 0..n {
        let a = ring[i];
        let b = ring[j];
        if (a.y > p.y) != (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x {
            hit = !hit;
        }
        j = i;
    }
    hit
}

/// a ring cut to a box (its sides may be infinite)
pub fn clip_ring(ring: &[P], b: Bx) -> Vec<P> {
    fn half(pts: &[P], keep: impl Fn(P) -> f64) -> Vec<P> {
        let mut out = Vec::new();
        let n = pts.len();
        for i in 0..n {
            let p = pts[i];
            let r = pts[(i + 1) % n];
            let fp = keep(p);
            let fq = keep(r);
            if fp >= 0.0 {
                out.push(p);
            }
            if (fp >= 0.0) != (fq >= 0.0) {
                let t = fp / (fp - fq);
                out.push(P { x: p.x + (r.x - p.x) * t, y: p.y + (r.y - p.y) * t });
            }
        }
        out
    }
    let mut out = ring.to_vec();
    if b.x0.is_finite() {
        out = half(&out, |p| p.x - b.x0);
    }
    if b.x1.is_finite() {
        out = half(&out, |p| b.x1 - p.x);
    }
    if b.y0.is_finite() {
        out = half(&out, |p| p.y - b.y0);
    }
    if b.y1.is_finite() {
        out = half(&out, |p| b.y1 - p.y);
    }
    out
}

/// where along p→q (0..1) lies within the box, or None
fn within(p: P, q: P, b: Bx) -> Option<(f64, f64)> {
    let mut t0 = 0.0;
    let mut t1 = 1.0;
    let pairs = [
        (p.x - b.x0, q.x - b.x0),
        (b.x1 - p.x, b.x1 - q.x),
        (p.y - b.y0, q.y - b.y0),
        (b.y1 - p.y, b.y1 - q.y),
    ];
    for (fp, fq) in pairs {
        if fp < 0.0 && fq < 0.0 {
            return None;
        }
        if fp < 0.0 {
            t0 = js::max(t0, fp / (fp - fq));
        } else if fq < 0.0 {
            t1 = js::min(t1, fp / (fp - fq));
        }
    }
    if t1 > t0 {
        Some((t0, t1))
    } else {
        None
    }
}

/// Points along a line or ring with those on a straight run between their neighbours (or doubled) left out (straighten).
pub fn straighten(pts: &[P], closed: bool, tol: f64) -> Vec<P> {
    let mut out: Vec<P> = pts.iter().enumerate().filter(|&(i, p)| i == 0 || hyp(*p, pts[i - 1]) > tol).map(|(_, p)| *p).collect();
    if closed && out.len() > 1 && hyp(out[0], out[out.len() - 1]) <= tol {
        out.pop();
    }
    let mut changed = true;
    while changed && out.len() > 2 {
        changed = false;
        let mut keep: Vec<P> = Vec::new();
        let n = out.len();
        for i in 0..n {
            let end = !closed && (i == 0 || i == n - 1);
            let p = out[(i + n - 1) % n];
            let q = out[i];
            let r = out[(i + 1) % n];
            let len = hyp(r, p);
            let off = if len > 0.0 { ((r.x - p.x) * (q.y - p.y) - (r.y - p.y) * (q.x - p.x)).abs() / len } else { 0.0 };
            let dot1 = (q.x - p.x) * (r.x - p.x) + (q.y - p.y) * (r.y - p.y);
            let dot2 = (q.x - r.x) * (p.x - r.x) + (q.y - r.y) * (p.y - r.y);
            let between = dot1 >= 0.0 && dot2 >= 0.0;
            if !end && len > 0.0 && off <= tol && between && keep.len() + (n - i) > (if closed { 3 } else { 2 }) {
                changed = true;
                continue;
            }
            keep.push(q);
        }
        out = keep;
    }
    out
}

/// a chain of segments joined end to end: its keys, its points, and whether it closes round
pub struct Chain<K> {
    pub keys: Vec<K>,
    pub pts: Vec<P>,
    pub closed: bool,
}

/// Chains segments meeting end to end (each a pair of end keys, `at` a key's point) into lines, each closed one a ring
/// (chain in cutting's TypeScript: the walk order, open runs from their ends first).
pub fn chain<K: Copy + Eq + std::hash::Hash>(segs: &[(K, K)], at: &HashMap<K, P>) -> Vec<Chain<K>> {
    let mut by: OMap<K, Vec<usize>> = OMap::new();
    for (i, &(a, b)) in segs.iter().enumerate() {
        if a == b {
            continue;
        }
        by.entry(a).push(i);
        by.entry(b).push(i);
    }
    let mut used = vec![false; segs.len()];
    let mut out: Vec<Chain<K>> = Vec::new();
    let walk = |start: K, used: &mut Vec<bool>, out: &mut Vec<Chain<K>>| {
        let mut keys = vec![start];
        let mut k = start;
        loop {
            let next = by.get(&k).and_then(|l| l.iter().copied().find(|&i| !used[i]));
            let Some(next) = next else { break };
            used[next] = true;
            let (a, b) = segs[next];
            k = if a == k { b } else { a };
            keys.push(k);
            if k == start {
                break;
            }
        }
        if keys.len() < 2 {
            return;
        }
        let closed = keys.len() > 2 && keys[keys.len() - 1] == start;
        let ring: Vec<K> = if closed { keys[..keys.len() - 1].to_vec() } else { keys };
        let pts: Vec<P> = ring.iter().map(|key| *at.get(key).expect("a chain's key has a point")).collect();
        out.push(Chain { keys: ring, pts, closed });
    };
    // open runs from their ends first, then what's left goes round
    for (k, list) in by.iter() {
        if list.len() % 2 == 1 && list.iter().any(|&i| !used[i]) {
            walk(*k, &mut used, &mut out);
        }
    }
    for (k, list) in by.iter() {
        while list.iter().any(|&i| !used[i]) {
            walk(*k, &mut used, &mut out);
        }
    }
    out
}

/// a segment's length, Math.hypot(a.x - b.x, a.y - b.y)-style where the TypeScript writes it on two differences
pub fn hyp(a: P, b: P) -> f64 {
    js::hypot(&[a.x - b.x, a.y - b.y])
}

/// a line's pieces within a box
pub fn clip_line(line: &[P], b: Bx) -> Vec<Vec<P>> {
    let mut out: Vec<Vec<P>> = Vec::new();
    let mut cur: Vec<P> = Vec::new();
    let at = |p: P, q: P, t: f64| -> P {
        if t == 0.0 {
            p
        } else if t == 1.0 {
            q
        } else {
            P { x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t }
        }
    };
    let mut i = 0;
    while i + 1 < line.len() {
        let p = line[i];
        let q = line[i + 1];
        match within(p, q, b) {
            None => {
                if cur.len() > 1 {
                    out.push(std::mem::take(&mut cur));
                }
                cur = Vec::new();
            }
            Some((s0, s1)) => {
                if s0 > 0.0 || cur.is_empty() {
                    if cur.len() > 1 {
                        out.push(std::mem::take(&mut cur));
                    }
                    cur = vec![at(p, q, s0)];
                }
                cur.push(at(p, q, s1));
                if s1 < 1.0 {
                    out.push(std::mem::take(&mut cur));
                    cur = Vec::new();
                }
            }
        }
        i += 1;
    }
    if cur.len() > 1 {
        out.push(cur);
    }
    out
}
/// Where a triangle with the given corners hides a segment: the parts nothing hides, as spans.
struct Hider<'a> {
    tri: &'a [f64],
    plane3: Vec<f64>,
    min_d: Vec<f64>,
    cells: usize,
    cw: f64,
    ch: f64,
    gx0: f64,
    gy0: f64,
    count: Vec<i32>,
    list: Vec<i32>,
    stamp: Vec<i64>,
    pass: i64,
    tol: f64,
}

impl Hider<'_> {
    fn col(&self, x: f64) -> usize {
        cell_index(x, self.gx0, self.cw, self.cells)
    }
    fn row(&self, y: f64) -> usize {
        cell_index(y, self.gy0, self.ch, self.cells)
    }

    /// Where along p→r triangle k hides it, or None.
    fn hidden_by(&self, k: usize, p: V, r: V) -> Option<(f64, f64)> {
        let t = self.tri;
        let o = k * 9;
        let s = if (t[o + 3] - t[o]) * (t[o + 7] - t[o + 1]) - (t[o + 4] - t[o + 1]) * (t[o + 6] - t[o]) > 0.0 { 1.0 } else { -1.0 };
        let mut t0 = 0.0;
        let mut t1 = 1.0;
        for e in 0..3 {
            let ax = t[o + e * 3];
            let ay = t[o + e * 3 + 1];
            let f = ((e + 1) % 3) * 3;
            let ex = t[o + f] - ax;
            let ey = t[o + f + 1] - ay;
            let margin = self.tol * js::hypot(&[ex, ey]);
            let f0 = s * (ex * (p[1] - ay) - ey * (p[0] - ax)) + margin;
            let f1 = s * (ex * (r[1] - ay) - ey * (r[0] - ax)) + margin;
            if f0 <= 0.0 && f1 <= 0.0 {
                return None;
            }
            if f0 < 0.0 {
                t0 = js::max(t0, f0 / (f0 - f1));
            } else if f1 < 0.0 {
                t1 = js::min(t1, f0 / (f0 - f1));
            }
            if t0 >= t1 {
                return None;
            }
        }
        let pl = &self.plane3[k * 3..k * 3 + 3];
        let g = |t: f64| -> f64 {
            let x = p[0] + (r[0] - p[0]) * t;
            let y = p[1] + (r[1] - p[1]) * t;
            let d = p[2] + (r[2] - p[2]) * t;
            d - (pl[0] * x + pl[1] * y + pl[2]) - self.tol
        };
        let g0 = g(t0);
        let g1 = g(t1);
        if g0 <= 0.0 && g1 <= 0.0 {
            return None;
        }
        if g0 > 0.0 && g1 > 0.0 {
            return Some((t0, t1));
        }
        let tm = t0 + ((t1 - t0) * g0) / (g0 - g1);
        Some(if g0 > 0.0 { (t0, tm) } else { (tm, t1) })
    }

    /// The parts of p→r nothing hides, as 0..1 spans.
    fn seen_parts(&mut self, p: V, r: V) -> Vec<(f64, f64)> {
        self.pass += 1;
        let pass = self.pass;
        let mut hidden: Vec<(f64, f64)> = Vec::new();
        let deepest = js::max(p[2], r[2]);
        let c0 = self.col(js::min(p[0], r[0]));
        let c1 = self.col(js::max(p[0], r[0]));
        let dx = r[0] - p[0];
        for c in c0..=c1 {
            let mut ya = js::min(p[1], r[1]);
            let mut yb = js::max(p[1], r[1]);
            if dx.abs() > 1e-12 && c0 != c1 {
                let ta = js::max(0.0, js::min(1.0, (self.gx0 + c as f64 * self.cw - p[0]) / dx));
                let tb = js::max(0.0, js::min(1.0, (self.gx0 + (c + 1) as f64 * self.cw - p[0]) / dx));
                let ys = [p[1] + (r[1] - p[1]) * ta, p[1] + (r[1] - p[1]) * tb];
                ya = js::min_of(&ys);
                yb = js::max_of(&ys);
            }
            for rr in self.row(ya - self.tol)..=self.row(yb + self.tol) {
                let cell = rr * self.cells + c;
                for i in self.count[cell] as usize..self.count[cell + 1] as usize {
                    let k = self.list[i] as usize;
                    if self.stamp[k] == pass {
                        continue;
                    }
                    self.stamp[k] = pass;
                    if self.min_d[k] >= deepest - self.tol {
                        continue;
                    }
                    if let Some(h) = self.hidden_by(k, p, r) {
                        hidden.push(h);
                        if whole(&mut hidden) {
                            return Vec::new();
                        }
                    }
                }
            }
        }
        hidden.sort_by(|a, b| cmp_f(a.0 - b.0));
        let mut out = Vec::new();
        let mut at = 0.0;
        for &(a, b) in &hidden {
            if a > at {
                out.push((at, a));
            }
            at = js::max(at, b);
            if at >= 1.0 {
                break;
            }
        }
        if at < 1.0 {
            out.push((at, 1.0));
        }
        out
    }
}

/// whether what's hidden so far covers the whole segment (sorting it, as the TypeScript does)
fn whole(hidden: &mut [(f64, f64)]) -> bool {
    hidden.sort_by(|a, b| cmp_f(a.0 - b.0));
    let mut at = 0.0;
    for &(a, b) in hidden.iter() {
        if a > at {
            return false;
        }
        at = js::max(at, b);
        if at >= 1.0 {
            return true;
        }
    }
    false
}

/// a comparator's result as a sort order (NaN and 0 are equal, as in JavaScript's sort)
fn cmp_f(d: f64) -> std::cmp::Ordering {
    if d < 0.0 {
        std::cmp::Ordering::Less
    } else if d > 0.0 {
        std::cmp::Ordering::Greater
    } else {
        std::cmp::Ordering::Equal
    }
}

/// the cell (0..cells-1) a coordinate falls in along a grid starting at `origin` with cells of `size`
fn cell_index(v: f64, origin: f64, size: f64, cells: usize) -> usize {
    let f = js::max(0.0, js::min((cells - 1) as f64, ((v - origin) / size).floor()));
    f as usize
}

/// the value of one section of the meshes: what sectionView returns (pieces and box; the TypeScript adds the frame)
pub fn section_view(meshes: &[Mesh], fr: &Frame, hidden_on: bool) -> Value {
    let far = js::max(0.0, fr.depth);
    let Frame { origin: o, right: rv, up: uv, toward: nv, across: ab, .. } = *fr;
    let view = |f: &[f32], i: usize| -> V {
        let dx = f[i] as f64 - o[0];
        let dy = f[i + 1] as f64 - o[1];
        let dz = f[i + 2] as f64 - o[2];
        [dx * rv[0] + dy * rv[1] + dz * rv[2], dx * uv[0] + dy * uv[1] + dz * uv[2], dx * nv[0] + dy * nv[1] + dz * nv[2]]
    };
    let (x0, y0, x1, y1) = (ab.x0, ab.y0, ab.x1, ab.y1);

    // how near counts as the same: the model's size in float precision, or a twentieth of a millimetre
    let mut lo = f64::INFINITY;
    let mut hi = f64::NEG_INFINITY;
    for m in meshes {
        for &t in &m.tris {
            lo = js::min(lo, t as f64);
            hi = js::max(hi, t as f64);
        }
    }
    let size = if lo.is_finite() { js::max_of(&[hi - lo, hi.abs(), lo.abs()]) } else { 0.0 };
    let tol = js::max(0.05, size * 2e-6);
    let exact = Bx { x0, y0, x1, y1 };
    let snap = |v: f64, lo: f64, hi: f64| -> f64 {
        if v < lo && v >= lo - tol {
            lo
        } else if v > hi && v <= hi + tol {
            hi
        } else {
            v
        }
    };

    let mut by_object: OMap<String, Vec<usize>> = OMap::new();
    for (i, m) in meshes.iter().enumerate() {
        by_object.entry(m.id.clone()).push(i);
    }

    // what can hide things: the faces beyond the plane, 9 numbers a triangle (x, y, depth at each corner)
    let mut occ: Vec<f64> = Vec::new();
    fn add_occ(occ: &mut Vec<f64>, a: V, b: V, c: V) {
        occ.extend_from_slice(&[a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]]);
    }
    fn clip_depth(poly: &[V], keep: impl Fn(V) -> f64) -> Vec<V> {
        let mut out: Vec<V> = Vec::new();
        let n = poly.len();
        for i in 0..n {
            let p = poly[i];
            let r = poly[(i + 1) % n];
            let fp = keep(p);
            let fr = keep(r);
            if fp >= 0.0 {
                out.push(p);
            }
            if (fp >= 0.0) != (fr >= 0.0) {
                let t = fp / (fp - fr);
                out.push([p[0] + (r[0] - p[0]) * t, p[1] + (r[1] - p[1]) * t, p[2] + (r[2] - p[2]) * t]);
            }
        }
        out
    }
    fn add_edge(a: V, b: V, tol: f64, edges: &mut Vec<(V, V)>, seen: &mut HashSet<Ck>) {
        let ka = key3(a, tol);
        let kb = key3(b, tol);
        if ka == kb {
            return;
        }
        if seen.insert(edge_key(ka, kb)) {
            edges.push((a, b));
        }
    }

    struct Work {
        id: String,
        cuts: Vec<Cut>,
        cut_lines: Vec<Vec<P>>,
        edges: Vec<(V, V)>,
    }
    #[derive(Default)]
    struct OnPlane {
        a: Option<Ck>,
        b: Option<Ck>,
        pa: P,
        pb: P,
        sides: u8,
        color: String,
    }
    #[derive(Default)]
    struct Side {
        a: V,
        b: V,
        c: Vec<V>,
        n: Vec<V>,
    }
    let mut work: Vec<Work> = Vec::new();

    for (id, idxs) in by_object.iter() {
        let parts: Vec<&Mesh> = idxs.iter().map(|&i| &meshes[i]).collect();
        let mut cut_segs: Vec<(Ck, Ck)> = Vec::new();
        let mut on_plane: OMap<Ck, OnPlane> = OMap::new();
        let mut cut_at: HashMap<Ck, P> = HashMap::new();
        let mut cut_color: HashMap<Ck, String> = HashMap::new();
        let mut sides: OMap<Ck, Side> = OMap::new();
        let mut edges: Vec<(V, V)> = Vec::new();
        let mut seen_edges: HashSet<Ck> = HashSet::new();

        for m in &parts {
            let t = &m.tris;
            let mut i = 0;
            while i + 8 < t.len() {
                let v: [V; 3] = [view(t, i), view(t, i + 3), view(t, i + 6)];
                // each corner beyond the plane (1), in front of it (-1) or on it (0)
                let side: [i32; 3] = [0, 1, 2].map(|k| if v[k][2] > tol { 1 } else if v[k][2] < -tol { -1 } else { 0 });
                let on = side.iter().filter(|&&s| s == 0).count();
                let crosses = side.contains(&1) && side.contains(&-1);
                // wholly on or in front of the plane, or past as far as the view goes: neither cut nor seen
                let seen = side.contains(&1) && js::min_of(&[v[0][2], v[1][2], v[2][2]]) <= far;
                if !crosses && !seen && on != 2 {
                    i += 9;
                    continue;
                }
                let keys: [K3; 3] = [key3(v[0], tol), key3(v[1], tol), key3(v[2], tol)];
                if crosses {
                    // the plane's cut: where the triangle's edges cross from in front of it to beyond, or a corner on it
                    let mut ends: Vec<Ck> = Vec::new();
                    for k in 0..3 {
                        let j = (k + 1) % 3;
                        if side[k] == 0 {
                            let vk = Ck::Vert(keys[k]);
                            if !cut_at.contains_key(&vk) {
                                cut_at.insert(vk, P { x: v[k][0], y: v[k][1] });
                            }
                            ends.push(vk);
                        } else if side[k] * side[j] == -1 {
                            let ek = edge_key(keys[k], keys[j]);
                            if !cut_at.contains_key(&ek) {
                                let s = v[k][2] / (v[k][2] - v[j][2]);
                                cut_at.insert(ek, P { x: v[k][0] + (v[j][0] - v[k][0]) * s, y: v[k][1] + (v[j][1] - v[k][1]) * s });
                            }
                            ends.push(ek);
                        }
                    }
                    cut_segs.push((ends[0], ends[1]));
                    for &ek in &ends {
                        cut_color.insert(ek, m.color.clone());
                    }
                } else if on == 2 && !side.iter().all(|&s| s == 0) {
                    // an edge on the plane is cut where faces either side of it lie in front and beyond (touching isn't cutting)
                    let k = side.iter().position(|&s| s != 0).unwrap();
                    let (p0, p1) = ((k + 1) % 3, (k + 2) % 3);
                    let ek = edge_key(keys[p0], keys[p1]);
                    let bit: u8 = if side[k] > 0 { 2 } else { 1 };
                    if let Some(e) = on_plane.get_mut(&ek) {
                        e.sides |= bit;
                    } else {
                        on_plane.insert(
                            ek,
                            OnPlane {
                                a: Some(Ck::Vert(keys[p0])),
                                b: Some(Ck::Vert(keys[p1])),
                                pa: P { x: v[p0][0], y: v[p0][1] },
                                pb: P { x: v[p1][0], y: v[p1][1] },
                                sides: bit,
                                color: m.color.clone(),
                            },
                        );
                    }
                }
                if !seen {
                    i += 9;
                    continue;
                }
                // off the line's length it's only cut, and the cut clipped
                if js::max_of(&[v[0][0], v[1][0], v[2][0]]) < x0 - tol || js::min_of(&[v[0][0], v[1][0], v[2][0]]) > x1 + tol {
                    i += 9;
                    continue;
                }
                if js::max_of(&[v[0][1], v[1][1], v[2][1]]) < y0 - tol || js::min_of(&[v[0][1], v[1][1], v[2][1]]) > y1 + tol {
                    i += 9;
                    continue;
                }
                // its edges, for creases and the outlines curved surfaces show
                let ux1 = v[1][0] - v[0][0];
                let uy1 = v[1][1] - v[0][1];
                let ud1 = v[1][2] - v[0][2];
                let ux2 = v[2][0] - v[0][0];
                let uy2 = v[2][1] - v[0][1];
                let ud2 = v[2][2] - v[0][2];
                let cn: V = [uy1 * ud2 - ud1 * uy2, ud1 * ux2 - ux1 * ud2, ux1 * uy2 - uy1 * ux2];
                let nl = js::hypot3(cn[0], cn[1], cn[2]);
                let facing: V = if nl > 0.0 { [cn[0] / nl, cn[1] / nl, cn[2] / nl] } else { [0.0, 0.0, 0.0] };
                for k in 0..3 {
                    let j = (k + 1) % 3;
                    if keys[k] == keys[j] {
                        continue;
                    }
                    let ek = edge_key(keys[k], keys[j]);
                    let third = v[3 - k - j];
                    if let Some(s) = sides.get_mut(&ek) {
                        s.c.push(third);
                        s.n.push(facing);
                    } else {
                        sides.insert(ek, Side { a: v[k], b: v[j], c: vec![third], n: vec![facing] });
                    }
                }
                // what it hides: its part beyond the plane, as far as the view goes
                let mut poly = clip_depth(&v, |p| p[2] - tol);
                if far.is_finite() && !poly.is_empty() {
                    poly = clip_depth(&poly, |p| far - p[2]);
                }
                for k in 1..poly.len().saturating_sub(1) {
                    add_occ(&mut occ, poly[0], poly[k], poly[k + 1]);
                }
                i += 9;
            }
            let e = &m.edges;
            let mut i = 0;
            while i + 5 < e.len() {
                add_edge(view(e, i), view(e, i + 3), tol, &mut edges, &mut seen_edges);
                i += 6;
            }
        }
        for s in sides.values() {
            // an open surface's border, and a crease the faces meet at more than CREASE
            if s.c.len() == 1 {
                add_edge(s.a, s.b, tol, &mut edges, &mut seen_edges);
                continue;
            }
            if s.c.len() != 2 {
                continue;
            }
            let (m1, m2) = (s.n[0], s.n[1]);
            if (m1[0] * m2[0] + m1[1] * m2[1] + m1[2] * m2[2]).abs() < CREASE {
                add_edge(s.a, s.b, tol, &mut edges, &mut seen_edges);
                continue;
            }
            // a curved surface's outline: an edge whose two faces lie on the same side of it as seen
            let ex = s.b[0] - s.a[0];
            let ey = s.b[1] - s.a[1];
            let el = js::hypot(&[ex, ey]);
            if !(el > tol) {
                continue;
            }
            let side_of = |c: V| -> f64 { (ex * (c[1] - s.a[1]) - ey * (c[0] - s.a[0])) / el };
            let s1 = side_of(s.c[0]);
            let s2 = side_of(s.c[1]);
            if s1.abs() > tol * 1e-2 && s2.abs() > tol * 1e-2 && (s1 > 0.0) == (s2 > 0.0) {
                add_edge(s.a, s.b, tol, &mut edges, &mut seen_edges);
            }
        }

        // the cut's outlines, each with the holes inside it, across the line's length
        let mut rings: Vec<Vec<P>> = Vec::new();
        let mut ring_color: Vec<String> = Vec::new();
        let mut cut_lines: Vec<Vec<P>> = Vec::new();
        for e in on_plane.values() {
            if e.sides == 3 {
                let (a, b) = (e.a.unwrap(), e.b.unwrap());
                if !cut_at.contains_key(&a) {
                    cut_at.insert(a, e.pa);
                }
                if !cut_at.contains_key(&b) {
                    cut_at.insert(b, e.pb);
                }
                cut_segs.push((a, b));
                cut_color.insert(a, e.color.clone());
            }
        }
        for c in chain(&cut_segs, &cut_at) {
            if c.closed {
                let ring = straighten(&c.pts, true, tol);
                if ring.len() >= 3 && area2(&ring).abs() > tol * tol {
                    let col = cut_color.get(&c.keys[0]).cloned().unwrap_or_else(|| parts[0].color.clone());
                    rings.push(ring);
                    ring_color.push(col);
                }
            } else {
                for l in clip_line(&straighten(&c.pts, false, tol), exact) {
                    if l.len() > 1 {
                        cut_lines.push(l);
                    }
                }
            }
        }
        let n = rings.len();
        let depth_in: Vec<usize> = (0..n)
            .map(|i| (0..n).filter(|&j| j != i && area2(&rings[j]).abs() > area2(&rings[i]).abs() && inside(rings[i][0], &rings[j])).count())
            .collect();
        let mut cuts: Vec<Cut> = Vec::new();
        for i in 0..n {
            if depth_in[i] % 2 == 1 {
                continue;
            }
            let r = &rings[i];
            let oriented: Vec<P> = if area2(r) < 0.0 { r.iter().rev().copied().collect() } else { r.clone() };
            let outer = clip_ring(&oriented, exact);
            if outer.len() < 3 || !(area2(&outer).abs() > tol * tol) {
                continue;
            }
            let holes: Vec<Vec<P>> = (0..n)
                .filter(|&j| depth_in[j] == depth_in[i] + 1 && area2(&rings[j]).abs() < area2(r).abs() && inside(rings[j][0], r))
                .map(|j| {
                    let h = &rings[j];
                    let o: Vec<P> = if area2(h) > 0.0 { h.iter().rev().copied().collect() } else { h.clone() };
                    clip_ring(&o, exact)
                })
                .filter(|h| h.len() >= 3 && area2(h).abs() > tol * tol)
                .collect();
            cuts.push(Cut { outer, holes, color: ring_color[i].clone() });
        }
        // the cut hides what's beyond it
        for c in &cuts {
            let mut flat: Vec<f64> = Vec::new();
            let mut hole_at: Vec<usize> = Vec::new();
            for p in &c.outer {
                flat.push(p.x);
                flat.push(p.y);
            }
            for h in &c.holes {
                hole_at.push(flat.len() / 2);
                for p in h {
                    flat.push(p.x);
                    flat.push(p.y);
                }
            }
            let tri = earcut(&flat, &hole_at, 2);
            let mut k = 0;
            while k + 2 < tri.len() {
                let at = |j: usize| -> V { [flat[tri[j] * 2], flat[tri[j] * 2 + 1], 0.0] };
                add_occ(&mut occ, at(k), at(k + 1), at(k + 2));
                k += 3;
            }
        }
        work.push(Work { id: id.clone(), cuts, cut_lines, edges });
    }

    // the faces that hide, in a grid over the view so each edge tries only those near it
    let nt = occ.len() / 9;
    let tri = occ;
    let mut plane3 = vec![0.0f64; nt * 3];
    let mut min_d = vec![0.0f64; nt];
    let mut usable = vec![false; nt];
    let (mut gx0, mut gy0, mut gx1, mut gy1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    for k in 0..nt {
        let o = k * 9;
        let (ax, ay, ad) = (tri[o], tri[o + 1], tri[o + 2]);
        let (bx, by, bd) = (tri[o + 3], tri[o + 4], tri[o + 5]);
        let (cx, cy, cd) = (tri[o + 6], tri[o + 7], tri[o + 8]);
        let e1x = bx - ax;
        let e1y = by - ay;
        let e2x = cx - ax;
        let e2y = cy - ay;
        let s = e1x * e2y - e1y * e2x;
        let longest = js::max_of(&[js::hypot(&[e1x, e1y]), js::hypot(&[e2x, e2y]), js::hypot(&[cx - bx, cy - by])]);
        // seen edge on it hides nothing
        if !(s.abs() > tol * longest) {
            continue;
        }
        usable[k] = true;
        let al = ((bd - ad) * e2y - (cd - ad) * e1y) / s;
        let be = (e1x * (cd - ad) - e2x * (bd - ad)) / s;
        plane3[k * 3] = al;
        plane3[k * 3 + 1] = be;
        plane3[k * 3 + 2] = ad - al * ax - be * ay;
        min_d[k] = js::min_of(&[ad, bd, cd]);
        gx0 = js::min_of(&[gx0, ax, bx, cx]);
        gx1 = js::max_of(&[gx1, ax, bx, cx]);
        gy0 = js::min_of(&[gy0, ay, by, cy]);
        gy1 = js::max_of(&[gy1, ay, by, cy]);
    }
    let cells = js::max(1.0, js::min(256.0, ((nt as f64) / 2.0).sqrt().ceil())) as usize;
    let cw = { let v = (gx1 - gx0) / cells as f64; if v == 0.0 || v.is_nan() { 1.0 } else { v } };
    let ch = { let v = (gy1 - gy0) / cells as f64; if v == 0.0 || v.is_nan() { 1.0 } else { v } };
    let cc = cells * cells;
    let mut hider = Hider {
        tri: &tri,
        plane3,
        min_d,
        cells,
        cw,
        ch,
        gx0,
        gy0,
        count: vec![0i32; cc + 1],
        list: Vec::new(),
        stamp: vec![-1i64; nt],
        pass: 0,
        tol,
    };
    let span = |h: &Hider, k: usize| -> (usize, usize, usize, usize) {
        let o = k * 9;
        let xs = [tri[o], tri[o + 3], tri[o + 6]];
        let ys = [tri[o + 1], tri[o + 4], tri[o + 7]];
        (h.col(js::min_of(&xs)), h.col(js::max_of(&xs)), h.row(js::min_of(&ys)), h.row(js::max_of(&ys)))
    };
    for k in 0..nt {
        if !usable[k] {
            continue;
        }
        let (c0, c1, r0, r1) = span(&hider, k);
        for r in r0..=r1 {
            for c in c0..=c1 {
                hider.count[r * cells + c + 1] += 1;
            }
        }
    }
    for i in 1..hider.count.len() {
        hider.count[i] += hider.count[i - 1];
    }
    let mut fill: Vec<i32> = hider.count[..cc].to_vec();
    let mut list = vec![0i32; hider.count[cc] as usize];
    for k in 0..nt {
        if !usable[k] {
            continue;
        }
        let (c0, c1, r0, r1) = span(&hider, k);
        for r in r0..=r1 {
            for c in c0..=c1 {
                list[fill[r * cells + c] as usize] = k as i32;
                fill[r * cells + c] += 1;
            }
        }
    }
    // nearest first in each cell, so an edge hidden whole is found so soon
    for c in 0..cc {
        let (a, b) = (hider.count[c] as usize, hider.count[c + 1] as usize);
        let md = &hider.min_d;
        list[a..b].sort_by(|&x, &y| cmp_f(md[x as usize] - md[y as usize]));
    }
    hider.list = list;

    let mut bx0 = f64::INFINITY;
    let mut by0 = f64::INFINITY;
    let mut bx1 = f64::NEG_INFINITY;
    let mut by1 = f64::NEG_INFINITY;
    let mut grow = |pts: &[P]| {
        for p in pts {
            bx0 = js::min(bx0, p.x);
            bx1 = js::max(bx1, p.x);
            by0 = js::min(by0, p.y);
            by1 = js::max(by1, p.y);
        }
    };
    let mut pieces: Vec<Value> = Vec::new();
    for w in &work {
        let mut segs: Vec<(K2, K2)> = Vec::new();
        let mut at: HashMap<K2, P> = HashMap::new();
        let mut hsegs: Vec<(K2, K2)> = Vec::new();
        let mut hat: HashMap<K2, P> = HashMap::new();
        fn pt_key(map: &mut HashMap<K2, P>, x: f64, y: f64, tol: f64) -> K2 {
            let k = key2(x, y, tol);
            map.entry(k).or_insert(P { x, y });
            k
        }
        if far > 0.0 {
            for edge in &w.edges {
                // an end just off a bound counts as on it, so an edge along it isn't lost to rounding
                let a: V = [snap(edge.0[0], x0, x1), snap(edge.0[1], y0, y1), edge.0[2]];
                let b: V = [snap(edge.1[0], x0, x1), snap(edge.1[1], y0, y1), edge.1[2]];
                // the part of the edge beyond the plane, as far as the view goes and across the line's length
                let mut t0 = 0.0f64;
                let mut t1 = 1.0f64;
                let mut keep = |fa: f64, fb: f64| {
                    if fa < 0.0 && fb < 0.0 {
                        t1 = -1.0;
                    } else if fa < 0.0 {
                        t0 = js::max(t0, fa / (fa - fb));
                    } else if fb < 0.0 {
                        t1 = js::min(t1, fa / (fa - fb));
                    }
                };
                keep(a[2] - tol, b[2] - tol);
                if far.is_finite() {
                    keep(far - a[2], far - b[2]);
                }
                keep(a[0] - x0, b[0] - x0);
                keep(x1 - a[0], x1 - b[0]);
                if y0.is_finite() {
                    keep(a[1] - y0, b[1] - y0);
                }
                if y1.is_finite() {
                    keep(y1 - a[1], y1 - b[1]);
                }
                if !(t1 > t0) {
                    continue;
                }
                let lerp = |t: f64| -> V { [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t] };
                let p = lerp(t0);
                let r = lerp(t1);
                if js::hypot(&[r[0] - p[0], r[1] - p[1]]) <= tol {
                    continue;
                }
                let seen = hider.seen_parts(p, r);
                let at_span = |s: f64| -> P { P { x: p[0] + (r[0] - p[0]) * s, y: p[1] + (r[1] - p[1]) * s } };
                for &(s0, s1) in &seen {
                    let sa = at_span(s0);
                    let sb = at_span(s1);
                    if js::hypot(&[sb.x - sa.x, sb.y - sa.y]) > tol {
                        let ka = pt_key(&mut at, sa.x, sa.y, tol);
                        let kb = pt_key(&mut at, sb.x, sb.y, tol);
                        segs.push((ka, kb));
                    }
                }
                if hidden_on {
                    // what's left of the edge, the parts nearer faces hide
                    let mut from = 0.0f64;
                    let hide = |s0: f64, s1: f64, hsegs: &mut Vec<(K2, K2)>, hat: &mut HashMap<K2, P>| {
                        let sa = at_span(s0);
                        let sb = at_span(s1);
                        if js::hypot(&[sb.x - sa.x, sb.y - sa.y]) > tol {
                            let ka = pt_key(hat, sa.x, sa.y, tol);
                            let kb = pt_key(hat, sb.x, sb.y, tol);
                            hsegs.push((ka, kb));
                        }
                    };
                    for &(s0, s1) in &seen {
                        if s0 > from {
                            hide(from, s0, &mut hsegs, &mut hat);
                        }
                        from = js::max(from, s1);
                    }
                    if from < 1.0 {
                        hide(from, 1.0, &mut hsegs, &mut hat);
                    }
                }
            }
        }
        let lines = lines_of(&segs, &at, tol);
        let hidden_lines: Option<Vec<Vec<P>>> = if hidden_on { Some(lines_of(&hsegs, &hat, tol)) } else { None };
        let hidden_nonempty = hidden_lines.as_ref().map_or(false, |h| !h.is_empty());
        if w.cuts.is_empty() && w.cut_lines.is_empty() && lines.is_empty() && !hidden_nonempty {
            continue;
        }
        for c in &w.cuts {
            grow(&c.outer);
        }
        for l in w.cut_lines.iter().chain(lines.iter()).chain(hidden_lines.iter().flatten()) {
            grow(l);
        }
        let mut fields: Vec<(&'static str, Value)> = vec![
            ("id", Value::Str(w.id.clone())),
            ("cuts", Value::Arr(w.cuts.iter().map(cut_value).collect())),
            ("cutLines", Value::Arr(w.cut_lines.iter().map(|l| pts_value(l)).collect())),
            ("lines", Value::Arr(lines.iter().map(|l| pts_value(l)).collect())),
        ];
        if let Some(h) = &hidden_lines {
            fields.push(("hidden", Value::Arr(h.iter().map(|l| pts_value(l)).collect())));
        }
        pieces.push(obj(fields));
    }
    let n_pieces = pieces.len();
    let box_v = if n_pieces > 0 {
        obj(vec![("x0", Value::Num(bx0)), ("y0", Value::Num(by0)), ("x1", Value::Num(bx1)), ("y1", Value::Num(by1))])
    } else {
        Value::Null
    };
    obj(vec![("pieces", Value::Arr(pieces)), ("box", box_v)])
}

/// a chain's lines as the drawing keeps them: its chains, straightened, a closed one's first point again at its end
fn lines_of<K: Copy + Eq + std::hash::Hash>(segs: &[(K, K)], at: &HashMap<K, P>, tol: f64) -> Vec<Vec<P>> {
    chain(segs, at)
        .into_iter()
        .map(|c| {
            let pts = straighten(&c.pts, c.closed, tol);
            if c.closed && pts.len() > 2 {
                let mut v = pts.clone();
                v.push(pts[0]);
                v
            } else {
                pts
            }
        })
        .filter(|l| l.len() > 1)
        .collect()
}

fn cut_value(c: &Cut) -> Value {
    obj(vec![("outer", pts_value(&c.outer)), ("holes", Value::Arr(c.holes.iter().map(|h| pts_value(h)).collect())), ("color", Value::Str(c.color.clone()))])
}

struct Cut {
    outer: Vec<P>,
    holes: Vec<Vec<P>>,
    color: String,
}

fn pts_value(pts: &[P]) -> Value {
    Value::Arr(pts.iter().map(|p| obj(vec![("x", Value::Num(p.x)), ("y", Value::Num(p.y))])).collect())
}

fn obj(pairs: Vec<(&'static str, Value)>) -> Value {
    Value::Obj(pairs.into_iter().map(|(k, v)| (Key::from(k), v)).collect())
}

/// how far from `from` along `dir` the nearest face lies, or null (nearestHit)
pub fn nearest_hit(meshes: &[Mesh], from: [f64; 3], dir: [f64; 3]) -> Value {
    let mut best = f64::INFINITY;
    let [ox, oy, oz] = from;
    let [dx, dy, dz] = dir;
    for m in meshes {
        let t = &m.tris;
        let mut i = 0;
        while i + 8 < t.len() {
            let f = |j: usize| t[j] as f64;
            let e1x = f(i + 3) - f(i);
            let e1y = f(i + 4) - f(i + 1);
            let e1z = f(i + 5) - f(i + 2);
            let e2x = f(i + 6) - f(i);
            let e2y = f(i + 7) - f(i + 1);
            let e2z = f(i + 8) - f(i + 2);
            let px = dy * e2z - dz * e2y;
            let py = dz * e2x - dx * e2z;
            let pz = dx * e2y - dy * e2x;
            let det = e1x * px + e1y * py + e1z * pz;
            if det.abs() < 1e-12 {
                i += 9;
                continue;
            }
            let sx = ox - f(i);
            let sy = oy - f(i + 1);
            let sz = oz - f(i + 2);
            let u = (sx * px + sy * py + sz * pz) / det;
            if u < 0.0 || u > 1.0 {
                i += 9;
                continue;
            }
            let qx = sy * e1z - sz * e1y;
            let qy = sz * e1x - sx * e1z;
            let qz = sx * e1y - sy * e1x;
            let v = (dx * qx + dy * qy + dz * qz) / det;
            if v < 0.0 || u + v > 1.0 {
                i += 9;
                continue;
            }
            let d = (e2x * qx + e2y * qy + e2z * qz) / det;
            if d > 1e-6 && d < best {
                best = d;
            }
            i += 9;
        }
    }
    if best.is_finite() {
        Value::Num(best)
    } else {
        Value::Null
    }
}

fn read_meshes(v: &Value) -> Result<Vec<Mesh>, String> {
    let arr = v.as_arr().ok_or("the meshes must be an array")?;
    let mut out = Vec::with_capacity(arr.len());
    for m in arr {
        let a = m.as_arr().ok_or("a mesh must be an array")?;
        let id = a.first().and_then(|x| x.as_str()).ok_or("a mesh's id")?.to_string();
        let color = a.get(3).and_then(|x| x.as_str()).ok_or("a mesh's colour")?.to_string();
        let tris = match a.get(1) {
            Some(Value::F32s(x)) => x.clone(),
            _ => return Err("the triangles must be a Float32Array".into()),
        };
        let edges = match a.get(2) {
            Some(Value::F32s(x)) => x.clone(),
            _ => return Err("the edges must be a Float32Array".into()),
        };
        if tris.iter().chain(edges.iter()).any(|x| !x.is_finite()) {
            return Err(to_typescript("a coordinate is not finite"));
        }
        out.push(Mesh { id, tris, edges, color });
    }
    Ok(out)
}

fn read_nums(v: &Value, n: usize) -> Result<Vec<f64>, String> {
    let x = v.nums().ok_or("expected numbers")?;
    if x.len() != n {
        return Err("wrong count of numbers".into());
    }
    if x.iter().any(|y| y.is_nan()) {
        return Err(to_typescript("a number is NaN"));
    }
    Ok(x)
}

fn read_frame(v: &Value) -> Result<Frame, String> {
    // origin 3, right 3, up 3, toward 3, depth, across x0, y0, x1, y1
    let x = read_nums(v, 17)?;
    let vec3 = |i: usize| -> V { [x[i], x[i + 1], x[i + 2]] };
    Ok(Frame {
        origin: vec3(0),
        right: vec3(3),
        up: vec3(6),
        toward: vec3(9),
        depth: x[12],
        across: Bx { x0: x[13], y0: x[14], x1: x[15], y1: x[16] },
    })
}

pub fn call(own: u32, input: Value) -> Result<Value, String> {
    match own {
        1 => {
            let meshes = read_meshes(input.at(0))?;
            let frame = read_frame(input.at(1))?;
            let hidden = matches!(input.at(2), Value::Bool(true));
            Ok(section_view(&meshes, &frame, hidden))
        }
        2 => {
            let meshes = read_meshes(input.at(0))?;
            let from = read_nums(input.at(1), 3)?;
            let dir = read_nums(input.at(2), 3)?;
            Ok(nearest_hit(&meshes, [from[0], from[1], from[2]], [dir[0], dir[1], dir[2]]))
        }
        _ => Err(format!("no operation {own} in sectionCut")),
    }
}
