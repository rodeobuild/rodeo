//! decimate.ts in Rust, step for step: Modify > Simplify Mesh (quadric error edge collapse, see that file for the rules).
//! Probe operation 120 (geom.rs) puts simplifyMesh to the check. Where the TypeScript keys a Map by a string of numbers,
//! this keys it by the same numbers (js::map_key: -0 as 0, NaN one key), and where it iterates a Map or Set, this keeps
//! the first-set order, so the same collapses are made in the same order.
//!
//! The TypeScript's Sets of a point's neighbours are marks in a table here (the same members, in the same first-met order),
//! its Map of a collapse's pairing is a short list, the heap is one array of entries (the same swaps as the TypeScript's
//! five arrays), and the wedges of a point with no carried values are the points themselves (one key per place either way).
//! 2026-12-22: the faces' decimation no longer allocates a Set per neighbour lookup nor a Vec per wedge.

use rodeo_format::js;
use std::collections::HashMap;
use std::hash::{BuildHasherDefault, Hasher};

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

/// A hasher for keys that are numbers (no need to resist attack): one multiply per word, as rustc's FxHash.
#[derive(Default)]
struct Fx(u64);

impl Fx {
    #[inline]
    fn add(&mut self, w: u64) {
        self.0 = (self.0.rotate_left(5) ^ w).wrapping_mul(0x51_7c_c1_b7_27_22_0a_95);
    }
}

impl Hasher for Fx {
    fn write(&mut self, bytes: &[u8]) {
        let mut chunks = bytes.chunks_exact(8);
        for c in &mut chunks {
            self.add(u64::from_le_bytes([c[0], c[1], c[2], c[3], c[4], c[5], c[6], c[7]]));
        }
        for &b in chunks.remainder() {
            self.add(b as u64);
        }
    }
    fn write_u64(&mut self, i: u64) {
        self.add(i);
    }
    fn write_usize(&mut self, i: usize) {
        self.add(i as u64);
    }
    fn finish(&self) -> u64 {
        self.0
    }
}

type FxMap<K, V> = HashMap<K, V, BuildHasherDefault<Fx>>;

/// Each point's place key: the rounded corner.
fn place_key(x: f64, y: f64, z: f64) -> [u64; 3] {
    [js::map_key(js::round(x / WELD)), js::map_key(js::round(y / WELD)), js::map_key(js::round(z / WELD))]
}

/// A collapse waiting in the heap: its cost, its two ends and their versions when it was pushed.
#[derive(Clone, Copy)]
struct Entry {
    c: f64,
    a: usize,
    b: usize,
    va: u32,
    vb: u32,
}

/// The point a collapse of two ends leaves: the end that stays, where, and what it costs.
#[derive(Clone, Copy)]
struct Place {
    stay: usize,
    x: f64,
    y: f64,
    z: f64,
    cost: f64,
}

thread_local! {
    /// The working state of the last decimation, kept for the next one: its buffers are reused, their values are not.
    static NET: std::cell::RefCell<Net> = std::cell::RefCell::new(Net::default());
}

/// simplifyMesh(m, keep). `carried` is (values, size) when the mesh has carried values. Returns None to hand the mesh
/// to the TypeScript (values the TypeScript would read as undefined).
pub fn simplify_mesh(points: &[f64], carried: Option<(&[f64], usize)>, triangles: &[f64], parts: &[f64], keep: f64) -> Result<Simplified, String> {
    let mut net = NET.with(|c| std::mem::take(&mut *c.borrow_mut()));
    let out = run(&mut net, points, carried, triangles, parts, keep);
    // a mesh bigger than KEEP_TRIANGLES is let go with its buffers (module memory never shrinks, so a big one kept would
    // hold its size for every later call); a smaller one keeps them for the next
    if net.tri.capacity() > 3 * KEEP_TRIANGLES {
        net = Net::default();
    }
    NET.with(|c| *c.borrow_mut() = net);
    out
}

/// The most triangles whose buffers are kept from one decimation to the next (see simplify_mesh).
const KEEP_TRIANGLES: usize = 1 << 18;

/// simplify_mesh's work, in the buffers of `net` (cleared here, their capacity kept from the last mesh).
fn run(net: &mut Net, points: &[f64], carried: Option<(&[f64], usize)>, triangles: &[f64], parts: &[f64], keep: f64) -> Result<Simplified, String> {
    let size = carried.map(|c| c.1).unwrap_or(0);
    let onto = size > 0;
    let values: &[f64] = match carried {
        Some((vals, _)) => vals,
        None => &[],
    };
    let vertex_count = points.len() / 3;
    net.begin(vertex_count);
    // points by place, vertices ("wedges") by place and values
    for v in 0..vertex_count {
        let place = place_key(points[3 * v], points[3 * v + 1], points[3 * v + 2]);
        let p = match net.point_by_key.get(&place) {
            Some(&p) => p,
            None => {
                let p = net.pos.len() / 3;
                net.point_by_key.insert(place, p);
                net.pos.extend_from_slice(&[points[3 * v], points[3 * v + 1], points[3 * v + 2]]);
                p
            }
        };
        let w = if size == 0 {
            // a point is its one wedge: a new place is a new point and a new wedge, in the same order
            if net.point_of.len() <= p {
                net.point_of.push(p);
            }
            p
        } else {
            net.keybuf.clear();
            net.keybuf.extend_from_slice(&place);
            for k in 0..size {
                let x = match js::index_of((size * v + k) as f64, values.len()) {
                    Some(i) => values[i],
                    None => return Err(rodeo_format::wasm::to_typescript("the carried values are fewer than the vertices'")),
                };
                net.keybuf.push(js::map_key(x));
            }
            match net.find_wedge(size) {
                Some(w) => w,
                None => {
                    let w = net.point_of.len();
                    net.add_wedge(p);
                    for k in 0..size {
                        net.carry.push(values[size * v + k]);
                    }
                    w
                }
            }
        };
        net.wedge_of.push(w);
    }
    let nv = net.pos.len() / 3;
    net.tri.reserve(triangles.len());
    net.wedge.reserve(triangles.len());
    net.tpart.reserve(triangles.len() / 3);
    let mut i = 0;
    while i + 2 < triangles.len() {
        let ws: Option<[usize; 3]> = (|| {
            Some([
                *net.wedge_of.get(js::index_of(triangles[i], net.wedge_of.len())?)?,
                *net.wedge_of.get(js::index_of(triangles[i + 1], net.wedge_of.len())?)?,
                *net.wedge_of.get(js::index_of(triangles[i + 2], net.wedge_of.len())?)?,
            ])
        })();
        if let Some(ws) = ws {
            let (a, b, c) = (net.point_of[ws[0]], net.point_of[ws[1]], net.point_of[ws[2]]);
            if !(a == b || b == c || a == c) {
                net.tri.extend_from_slice(&[a, b, c]);
                net.wedge.extend_from_slice(&ws);
                net.tpart.push(parts[i / 3]);
            }
        }
        i += 3;
    }
    let nt = net.tpart.len();
    // Math.max(0, Math.ceil(nt * Math.min(1, Math.max(0, keep)))): NaN when keep is NaN, so no collapse runs
    let target: f64 = js::max(0.0, (nt as f64 * js::min(1.0, js::max(0.0, keep))).ceil());
    net.setup(nv, nt, onto);

    // each point's quadric: a², ab, ac, ad, b², bc, bd, c², cd, d² of its planes, summed
    for t in 0..nt {
        let [nx, ny, nz] = net.normal_of(t);
        let len = js::hypot3(nx, ny, nz);
        if !(len > 0.0) {
            continue;
        }
        let a = net.tri[3 * t];
        let d = -(nx * net.pos[3 * a] + ny * net.pos[3 * a + 1] + nz * net.pos[3 * a + 2]) / len;
        for k in 0..3 {
            let v = net.tri[3 * t + k];
            add_plane(&mut net.q, v, nx / len, ny / len, nz / len, d, len / 2.0);
        }
    }
    // each edge's triangles: one is a border, two of different parts or vertices a seam, more a fin
    let mut edges = std::mem::take(&mut net.edges);
    edges.clear();
    let mut edge_index = std::mem::take(&mut net.edge_index);
    reset_map(&mut edge_index, nt);
    for t in 0..nt {
        for k in 0..3 {
            let a = net.tri[3 * t + k];
            let b = net.tri[3 * t + (k + 1) % 3];
            let key = (a.min(b) as u64) * (nv as u64) + a.max(b) as u64;
            match edge_index.get(&key) {
                None => {
                    edge_index.insert(key, edges.len());
                    edges.push((key, t, 1, false));
                }
                Some(&i) => {
                    let et = edges[i].1;
                    edges[i].2 += 1;
                    if net.tpart[et] != net.tpart[t] || net.wedge_at(et, a) != net.wedge_at(t, a) || net.wedge_at(et, b) != net.wedge_at(t, b) {
                        edges[i].3 = true;
                    }
                }
            }
        }
    }
    for &(key, et, n, seam) in &edges {
        let a = (key / nv as u64) as usize;
        let b = (key % nv as u64) as usize;
        if n > 2 {
            net.held[a] = true;
            net.held[b] = true;
            continue;
        }
        if n == 1 {
            net.border[a] = true;
            net.border[b] = true;
        }
        if n == 2 && !seam {
            continue;
        }
        // a plane through the edge, upright across its triangle
        let [nx, ny, nz] = net.normal_of(et);
        let p = &net.pos;
        let ex = p[3 * b] - p[3 * a];
        let ey = p[3 * b + 1] - p[3 * a + 1];
        let ez = p[3 * b + 2] - p[3 * a + 2];
        let (mut px, mut py, mut pz) = (ey * nz - ez * ny, ez * nx - ex * nz, ex * ny - ey * nx);
        let len = js::hypot3(px, py, pz);
        if !(len > 0.0) {
            continue;
        }
        px /= len;
        py /= len;
        pz /= len;
        let d = -(px * p[3 * a] + py * p[3 * a + 1] + pz * p[3 * a + 2]);
        let w = BORDER * (ex * ex + ey * ey + ez * ez);
        add_plane(&mut net.q, a, px, py, pz, d, w);
        add_plane(&mut net.q, b, px, py, pz, d, w);
    }

    // a heap of collapses, cheapest on top; each notes its ends' versions, and is stale once either changed
    let mut heap = std::mem::take(&mut net.heap);
    heap.clear();
    for &(key, _, _, _) in &edges {
        let a = (key / nv as u64) as usize;
        let b = (key % nv as u64) as usize;
        if let Some(p) = net.place(a, b) {
            push_entry(&mut heap, p, a, b, net.version[a], net.version[b]);
        }
    }

    while (net.live as f64) > target && !heap.is_empty() {
        let (a, b, va, vb) = pop_entry(&mut heap);
        if net.dead[a] || net.dead[b] || net.version[a] != va || net.version[b] != vb {
            continue;
        }
        let Some(p) = net.place(a, b) else { continue };
        net.live_round(a);
        net.live_round(b);
        let (stay, gone) = if p.stay == a { (a, b) } else { (b, a) };
        let mut made = net.collapse(stay, gone, p.x, p.y, p.z);
        // moving onto the other end instead, when that end may go
        if !made && onto && !net.held[stay] {
            let (gx, gy, gz) = (net.pos[3 * gone], net.pos[3 * gone + 1], net.pos[3 * gone + 2]);
            made = net.collapse(gone, stay, gx, gy, gz);
        }
        if !made {
            continue;
        }
        let kept = if net.dead[a] { b } else { a };
        net.neighbours(kept);
        let mut buf = std::mem::take(&mut net.buf);
        for &c in &buf {
            if let Some(p) = net.place(kept, c) {
                push_entry(&mut heap, p, kept, c, net.version[kept], net.version[c]);
            }
        }
        buf.clear();
        net.buf = buf;
    }

    // what's left, its vertices numbered afresh
    let mut number = std::mem::take(&mut net.number);
    number.clear();
    number.resize(net.point_of.len(), usize::MAX);
    let mut count = 0usize;
    let mut out = Simplified { points: Vec::new(), carried: Vec::new(), triangles: Vec::with_capacity(3 * net.live), parts: Vec::with_capacity(net.live), given: nt };
    for t in 0..nt {
        if !net.alive[t] {
            continue;
        }
        for k in 0..3 {
            let w = net.wedge[3 * t + k];
            let n = if number[w] != usize::MAX {
                number[w]
            } else {
                let n = count;
                count += 1;
                number[w] = n;
                let v = net.tri[3 * t + k];
                out.points.extend_from_slice(&[net.pos[3 * v], net.pos[3 * v + 1], net.pos[3 * v + 2]]);
                for j in 0..size {
                    out.carried.push(net.carry[size * w + j]);
                }
                n
            };
            out.triangles.push(n as f64);
        }
        out.parts.push(net.tpart[t]);
    }
    net.number = number;
    net.edges = edges;
    net.edge_index = edge_index;
    net.heap = heap;
    Ok(out)
}

/// The quadric of point v gets a plane (its normal (nx, ny, nz), offset d) with weight w.
fn add_plane(q: &mut [f64], v: usize, nx: f64, ny: f64, nz: f64, d: f64, w: f64) {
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
}

/// Pushes a collapse: sifts it up the heap by cost (a parent at most as costly stays above it).
fn push_entry(heap: &mut Vec<Entry>, p: Place, a: usize, b: usize, va: u32, vb: u32) {
    let mut i = heap.len();
    heap.push(Entry { c: p.cost, a, b, va, vb });
    while i > 0 {
        let up = (i - 1) >> 1;
        if heap[up].c <= heap[i].c {
            break;
        }
        heap.swap(i, up);
        i = up;
    }
}

/// Takes the cheapest collapse off the heap: its ends and their versions.
fn pop_entry(heap: &mut Vec<Entry>) -> (usize, usize, u32, u32) {
    let top = heap[0];
    let last = heap.len() - 1;
    heap.swap(0, last);
    heap.pop();
    let mut i = 0;
    loop {
        let l = 2 * i + 1;
        let r = l + 1;
        let mut m = i;
        if l < heap.len() && heap[l].c < heap[m].c {
            m = l;
        }
        if r < heap.len() && heap[r].c < heap[m].c {
            m = r;
        }
        if m == i {
            break;
        }
        heap.swap(i, m);
        i = m;
    }
    (top.a, top.b, top.va, top.vb)
}

/// Where a list of entries ends (and where a point's list is empty).
const NIL: u32 = u32::MAX;

/// Each point's triangles, in the order they were added: one linked list per point, its entries in one pool, the freed
/// entries reused. The TypeScript's Sets (and the Rust's first-met order) walk them in this order.
#[derive(Default)]
struct Lists {
    head: Vec<u32>,
    tail: Vec<u32>,
    tri: Vec<u32>,
    next: Vec<u32>,
    free: Vec<u32>,
}

impl Lists {
    fn reset(&mut self, points: usize, entries: usize) {
        self.head.clear();
        self.head.resize(points, NIL);
        self.tail.clear();
        self.tail.resize(points, NIL);
        self.tri.clear();
        self.next.clear();
        self.free.clear();
        self.tri.reserve(entries);
        self.next.reserve(entries);
    }

    /// Adds entry e (not on any list) at the end of point v's list.
    fn append(&mut self, v: usize, e: u32) {
        self.next[e as usize] = NIL;
        if self.head[v] == NIL {
            self.head[v] = e;
        } else {
            let t = self.tail[v];
            self.next[t as usize] = e;
        }
        self.tail[v] = e;
    }

    /// Adds triangle t at the end of point v's list.
    fn push(&mut self, v: usize, t: usize) {
        let e = match self.free.pop() {
            Some(e) => {
                self.tri[e as usize] = t as u32;
                e
            }
            None => {
                self.tri.push(t as u32);
                self.next.push(NIL);
                (self.tri.len() - 1) as u32
            }
        };
        self.append(v, e);
    }

    /// Takes the dead triangles out of point v's list (its live ones stay in their order).
    fn retain_alive(&mut self, v: usize, alive: &[bool]) {
        let mut prev = NIL;
        let mut e = self.head[v];
        while e != NIL {
            let nx = self.next[e as usize];
            if !alive[self.tri[e as usize] as usize] {
                if prev == NIL {
                    self.head[v] = nx;
                } else {
                    self.next[prev as usize] = nx;
                }
                if self.tail[v] == e {
                    self.tail[v] = prev;
                }
                self.free.push(e);
            } else {
                prev = e;
            }
            e = nx;
        }
    }
}

/// Clears a map for about `want` entries: a map that grew for a much bigger mesh is let go (clearing it walks its whole
/// table, which a small mesh would pay for on every call), else it is cleared and kept.
fn reset_map<K: std::hash::Hash + Eq, V>(m: &mut FxMap<K, V>, want: usize) {
    if m.capacity() > 4 * want + 1024 {
        *m = FxMap::default();
    } else {
        m.clear();
    }
}

/// A hash of a wedge's key (its place and carried values), for the chains of wedges that share one.
fn hash_key(k: &[u64]) -> u64 {
    let mut h = 0u64;
    for &w in k {
        h = (h.rotate_left(5) ^ w).wrapping_mul(0x51_7c_c1_b7_27_22_0a_95);
    }
    h
}

/// The working state of a decimation: the points, the triangles and each point's triangles, with the marks that stand in
/// for the Sets the TypeScript builds. Kept between calls (NET): every call clears it and reuses its buffers.
#[derive(Default)]
struct Net {
    pos: Vec<f64>,
    /// the carried values of each wedge (size per wedge)
    carry: Vec<f64>,
    /// the point each wedge is at
    point_of: Vec<usize>,
    point_by_key: FxMap<[u64; 3], usize>,
    /// the keys of the wedges (3 + size numbers a wedge), their chains by hash (wkey_head, wkey_next)
    wkey: Vec<u64>,
    wkey_head: FxMap<u64, u32>,
    wkey_next: Vec<u32>,
    keybuf: Vec<u64>,
    wedge_of: Vec<usize>,
    tri: Vec<usize>,
    wedge: Vec<usize>,
    tpart: Vec<f64>,
    q: Vec<f64>,
    alive: Vec<bool>,
    live: usize,
    lists: Lists,
    held: Vec<bool>,
    border: Vec<bool>,
    dead: Vec<bool>,
    version: Vec<u32>,
    onto: bool,
    /// a point's mark: the generation it was last met in (a Set's membership for one lookup)
    mark: Vec<u32>,
    gen: u32,
    qs: [f64; 10],
    /// the neighbours of the point last looked up (in the order they are first met)
    buf: Vec<usize>,
    buf2: Vec<usize>,
    /// the triangles the ends of a collapse share, and the pairing of the gone point's wedges
    shared: Vec<usize>,
    pair: Vec<(usize, usize)>,
    edges: Vec<(u64, usize, usize, bool)>,
    edge_index: FxMap<u64, usize>,
    heap: Vec<Entry>,
    number: Vec<usize>,
}

impl Net {
    /// Clears the points and wedges for a mesh of `vertices` vertices, keeping the buffers.
    fn begin(&mut self, vertices: usize) {
        self.pos.clear();
        self.carry.clear();
        self.point_of.clear();
        reset_map(&mut self.point_by_key, vertices);
        self.wkey.clear();
        reset_map(&mut self.wkey_head, vertices);
        self.wkey_next.clear();
        self.keybuf.clear();
        self.wedge_of.clear();
        self.wedge_of.reserve(vertices);
        self.tri.clear();
        self.wedge.clear();
        self.tpart.clear();
    }

    /// The wedge whose key is in keybuf (size carried values after its place), if one was added.
    fn find_wedge(&self, size: usize) -> Option<usize> {
        let stride = 3 + size;
        let mut e = self.wkey_head.get(&hash_key(&self.keybuf)).copied().unwrap_or(NIL);
        while e != NIL {
            let w = e as usize;
            if self.wkey[w * stride..(w + 1) * stride] == self.keybuf[..] {
                return Some(w);
            }
            e = self.wkey_next[w];
        }
        None
    }

    /// Adds a wedge at point p with the key in keybuf (its index is the number of wedges so far).
    fn add_wedge(&mut self, p: usize) {
        let h = hash_key(&self.keybuf);
        let w = self.point_of.len() as u32;
        let prev = self.wkey_head.get(&h).copied().unwrap_or(NIL);
        self.wkey.extend_from_slice(&self.keybuf);
        self.wkey_next.push(prev);
        self.wkey_head.insert(h, w);
        self.point_of.push(p);
    }

    /// Sizes the per-mesh state for nv points and nt triangles (the triangles are in tri and wedge), with every
    /// point's list of its triangles.
    fn setup(&mut self, nv: usize, nt: usize, onto: bool) {
        self.live = nt;
        self.onto = onto;
        self.alive.clear();
        self.alive.resize(nt, true);
        self.q.clear();
        self.q.resize(10 * nv, 0.0);
        self.held.clear();
        self.held.resize(nv, false);
        self.border.clear();
        self.border.resize(nv, false);
        self.dead.clear();
        self.dead.resize(nv, false);
        self.version.clear();
        self.version.resize(nv, 0);
        self.mark.clear();
        self.mark.resize(nv, 0);
        self.gen = 0;
        self.lists.reset(nv, 3 * nt);
        for t in 0..nt {
            for k in 0..3 {
                let v = self.tri[3 * t + k];
                self.lists.push(v, t);
            }
        }
    }

    fn normal_of(&self, t: usize) -> [f64; 3] {
        let (a, b, c) = (self.tri[3 * t], self.tri[3 * t + 1], self.tri[3 * t + 2]);
        let p = &self.pos;
        let ux = p[3 * b] - p[3 * a];
        let uy = p[3 * b + 1] - p[3 * a + 1];
        let uz = p[3 * b + 2] - p[3 * a + 2];
        let vx = p[3 * c] - p[3 * a];
        let vy = p[3 * c + 1] - p[3 * a + 1];
        let vz = p[3 * c + 2] - p[3 * a + 2];
        [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]
    }

    /// the vertex triangle t has at point v
    fn wedge_at(&self, t: usize, v: usize) -> usize {
        self.wedge[3 * t + if self.tri[3 * t] == v { 0 } else if self.tri[3 * t + 1] == v { 1 } else { 2 }]
    }

    fn has(&self, t: usize, v: usize) -> bool {
        self.tri[3 * t] == v || self.tri[3 * t + 1] == v || self.tri[3 * t + 2] == v
    }

    /// The point a collapse of a and b leaves: the end that stays, where, and what it costs; held points don't go.
    fn place(&mut self, a: usize, b: usize) -> Option<Place> {
        if self.held[a] && self.held[b] {
            return None;
        }
        for k in 0..10 {
            self.qs[k] = self.q[10 * a + k] + self.q[10 * b + k];
        }
        let qs = self.qs;
        let pos = &self.pos;
        let at = |v: usize, stay: usize| Place { stay, x: pos[3 * v], y: pos[3 * v + 1], z: pos[3 * v + 2], cost: error(&qs, pos[3 * v], pos[3 * v + 1], pos[3 * v + 2]) };
        if self.held[a] {
            return Some(at(a, a));
        }
        if self.held[b] {
            return Some(at(b, b));
        }
        let mut best = at(a, a);
        let try_at = |x: f64, y: f64, z: f64, stay: usize, best: &mut Place| {
            let cost = error(&qs, x, y, z);
            if cost < best.cost {
                *best = Place { stay, x, y, z, cost };
            }
        };
        try_at(pos[3 * b], pos[3 * b + 1], pos[3 * b + 2], b, &mut best);
        if self.onto {
            return Some(best);
        }
        let mx = (pos[3 * a] + pos[3 * b]) / 2.0;
        let my = (pos[3 * a + 1] + pos[3 * b + 1]) / 2.0;
        let mz = (pos[3 * a + 2] + pos[3 * b + 2]) / 2.0;
        try_at(mx, my, mz, a, &mut best);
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
            if (x + y + z).is_finite() {
                let (ex, ey, ez) = (pos[3 * b] - pos[3 * a], pos[3 * b + 1] - pos[3 * a + 1], pos[3 * b + 2] - pos[3 * a + 2]);
                let near = match within_by_squares(x - mx, y - my, z - mz, FAR * ex.hypot(ey).hypot(ez)) {
                    Some(inside) => inside,
                    None => js::hypot3(x - mx, y - my, z - mz) <= FAR * js::hypot3(ex, ey, ez),
                };
                if near {
                    try_at(x, y, z, a, &mut best);
                }
            }
        }
        Some(best)
    }

    /// Drops the triangles no longer alive from v's list (in place).
    fn live_round(&mut self, v: usize) {
        let alive = &self.alive;
        self.lists.retain_alive(v, alive);
    }

    /// v's neighbours, each once, in the order they are first met, into `self.buf` (a Set's order).
    fn neighbours(&mut self, v: usize) {
        self.gen = self.gen.wrapping_add(1);
        if self.gen == 0 {
            self.mark.iter_mut().for_each(|m| *m = 0);
            self.gen = 1;
        }
        let gen = self.gen;
        self.buf.clear();
        let mut e = self.lists.head[v];
        while e != NIL {
            let t = self.lists.tri[e as usize] as usize;
            for k in 0..3 {
                let c = self.tri[3 * t + k];
                if c != v && self.mark[c] != gen {
                    self.mark[c] = gen;
                    self.buf.push(c);
                }
            }
            e = self.lists.next[e as usize];
        }
    }

    /// Whether moving v (to x, y, z) turns none of the triangles round it, but those holding `other`, more than 60°.
    fn keeps_turn(&mut self, v: usize, other: usize, x: f64, y: f64, z: f64) -> bool {
        if self.pos[3 * v] == x && self.pos[3 * v + 1] == y && self.pos[3 * v + 2] == z {
            return true;
        }
        let mut e = self.lists.head[v];
        while e != NIL {
            let t = self.lists.tri[e as usize] as usize;
            e = self.lists.next[e as usize];
            if self.has(t, other) {
                continue;
            }
            let [ox, oy, oz] = self.normal_of(t);
            let (sx, sy, sz) = (self.pos[3 * v], self.pos[3 * v + 1], self.pos[3 * v + 2]);
            self.pos[3 * v] = x;
            self.pos[3 * v + 1] = y;
            self.pos[3 * v + 2] = z;
            let [nx, ny, nz] = self.normal_of(t);
            self.pos[3 * v] = sx;
            self.pos[3 * v + 1] = sy;
            self.pos[3 * v + 2] = sz;
            match turn_by_squares(ox, oy, oz, nx, ny, nz) {
                Some(true) => {}
                Some(false) => return false,
                None => {
                    let was = js::hypot3(ox, oy, oz);
                    let now = js::hypot3(nx, ny, nz);
                    if !(now > 1e-12 * was) || ox * nx + oy * ny + oz * nz <= MIN_TURN * was * now {
                        return false;
                    }
                }
            }
        }
        true
    }

    /// For `gone` moving onto `stay`: each wedge of gone's the wedge of stay its triangles take (the one the shared
    /// triangles pair it with), into `to`; false when a wedge has none or two. A short list, looked up by search.
    fn pairing(&self, gone: usize, stay: usize, shared: &[usize], to: &mut Vec<(usize, usize)>) -> bool {
        to.clear();
        for &t in shared {
            let from = self.wedge_at(t, gone);
            let w = self.wedge_at(t, stay);
            match to.iter().find(|e| e.0 == from) {
                Some(e) if e.1 != w => return false,
                Some(_) => {}
                None => to.push((from, w)),
            }
        }
        let mut e = self.lists.head[gone];
        while e != NIL {
            let t = self.lists.tri[e as usize] as usize;
            e = self.lists.next[e as usize];
            if !self.has(t, stay) && !to.iter().any(|x| x.0 == self.wedge_at(t, gone)) {
                return false;
            }
        }
        true
    }

    /// The collapse of `gone` onto `stay`, its point moved to (x, y, z), when it may be made; whether it was.
    fn collapse(&mut self, stay: usize, gone: usize, x: f64, y: f64, z: f64) -> bool {
        let mut shared = std::mem::take(&mut self.shared);
        let mut pair = std::mem::take(&mut self.pair);
        let made = self.collapse_with(stay, gone, (x, y, z), &mut shared, &mut pair);
        self.shared = shared;
        self.pair = pair;
        made
    }

    fn collapse_with(&mut self, stay: usize, gone: usize, (x, y, z): (f64, f64, f64), shared: &mut Vec<usize>, pair: &mut Vec<(usize, usize)>) -> bool {
        shared.clear();
        let mut e = self.lists.head[stay];
        while e != NIL {
            let t = self.lists.tri[e as usize] as usize;
            e = self.lists.next[e as usize];
            if self.has(t, gone) {
                shared.push(t);
            }
        }
        if shared.is_empty() || shared.len() > 2 {
            return false;
        }
        if shared.len() == 2 && self.border[stay] && self.border[gone] {
            return false;
        }
        // the ends' common neighbours must be the shared triangles' third corners only
        self.neighbours(stay);
        let mut ns = std::mem::take(&mut self.buf2);
        ns.clear();
        ns.extend_from_slice(&self.buf);
        self.neighbours(gone);
        let ng_len = self.buf.len();
        self.gen = self.gen.wrapping_add(1);
        if self.gen == 0 {
            self.mark.iter_mut().for_each(|m| *m = 0);
            self.gen = 1;
        }
        let gen = self.gen;
        for &c in &ns {
            self.mark[c] = gen;
        }
        let mut common = 0usize;
        for &c in &self.buf {
            if c != stay && self.mark[c] == gen {
                common += 1;
            }
        }
        let ns_len = ns.len();
        self.buf2 = ns;
        if common != shared.len() {
            return false;
        }
        // a closed piece of four points would fold flat
        if shared.len() == 2 && (ns_len + ng_len) as i64 - common as i64 - 2 <= 2 {
            return false;
        }
        if !self.keeps_turn(stay, gone, x, y, z) || !self.keeps_turn(gone, stay, x, y, z) {
            return false;
        }
        if self.onto && !self.pairing(gone, stay, shared, pair) {
            return false;
        }
        self.pos[3 * stay] = x;
        self.pos[3 * stay + 1] = y;
        self.pos[3 * stay + 2] = z;
        for k in 0..10 {
            self.q[10 * stay + k] += self.q[10 * gone + k];
        }
        self.border[stay] = self.border[stay] | self.border[gone];
        // without values to keep, a point is one vertex: the one that stays
        let sole: usize = if self.onto { 0 } else { self.wedge_at(self.lists.tri[self.lists.head[stay] as usize] as usize, stay) };
        // gone's triangles move to stay's list (in their order); those holding stay die
        let mut e = self.lists.head[gone];
        self.lists.head[gone] = NIL;
        self.lists.tail[gone] = NIL;
        while e != NIL {
            let nx = self.lists.next[e as usize];
            let t = self.lists.tri[e as usize] as usize;
            if self.has(t, stay) {
                self.alive[t] = false;
                self.live -= 1;
                self.lists.free.push(e);
            } else {
                for k in 0..3 {
                    if self.tri[3 * t + k] != gone {
                        continue;
                    }
                    self.tri[3 * t + k] = stay;
                    self.wedge[3 * t + k] = if self.onto {
                        pair.iter().find(|p| p.0 == self.wedge[3 * t + k]).expect("a pairing for every wedge of the gone point").1
                    } else {
                        sole
                    };
                }
                self.lists.append(stay, e);
            }
            e = nx;
        }
        self.dead[gone] = true;
        self.live_round(stay);
        self.version[stay] += 1;
        true
    }
}

/// Whether a length is clearly inside the given range, decided by the square roots of the squares (each within a few
/// ulps of Math.hypot, which is within a few ulps of the true length): Some(true) when hypot(x, y, z) <= reach is clear,
/// Some(false) when clearly not, None when a value is too big or small for the squares to keep their bits, or the
/// comparison is near its line (then the caller asks the engine's Math.hypot, so the answer is the engine's).
fn within_by_squares(x: f64, y: f64, z: f64, reach: f64) -> Option<bool> {
    let l = fast_length(x, y, z)?;
    if !reach.is_finite() || reach < 0.0 {
        return None;
    }
    let margin = 1e-12 * (l + reach) + 1e-300;
    if l + margin < reach {
        Some(true)
    } else if l - margin > reach {
        Some(false)
    } else {
        None
    }
}

/// The turn test of keeps_turn, decided without Math.hypot where it is clear: Some(true) when the triangle with normal
/// (nx, ny, nz) (was (ox, oy, oz)) keeps its turn (its normal's length is more than 1e-12 of the old one's and the cosine
/// more than MIN_TURN), Some(false) when clearly not, None when a value is too big or small for the squares to keep their
/// bits, or a comparison is near its line.
fn turn_by_squares(ox: f64, oy: f64, oz: f64, nx: f64, ny: f64, nz: f64) -> Option<bool> {
    let was = fast_length(ox, oy, oz)?;
    let now = fast_length(nx, ny, nz)?;
    // now > 1e-12 × was: each length is within a few ulps of its engine value, so a gap of 1e-13 of the two sides' sizes
    // decides it
    let thr = 1e-12 * was;
    let gap = 1e-13 * (now + thr) + 1e-300;
    if now < thr - gap {
        return Some(false);
    }
    if now <= thr + gap {
        return None;
    }
    let dot = ox * nx + oy * ny + oz * nz;
    let scale = (ox * nx).abs() + (oy * ny).abs() + (oz * nz).abs();
    let bound = 1e-12 * (scale + MIN_TURN * was * now) + 1e-300;
    let rhs = MIN_TURN * was * now;
    if dot - bound > rhs {
        Some(true)
    } else if dot + bound <= rhs {
        Some(false)
    } else {
        None
    }
}

/// sqrt(x² + y² + z²), when each component is zero or of a size whose squares keep their bits; None otherwise.
fn fast_length(x: f64, y: f64, z: f64) -> Option<f64> {
    fn fine(v: f64) -> bool {
        v == 0.0 || (1e-100..=1e100).contains(&v.abs())
    }
    if !(fine(x) && fine(y) && fine(z)) {
        return None;
    }
    Some((x * x + y * y + z * z).sqrt())
}

/// The quadric's error at (x, y, z): the sum of the planes' squared distances, never below 0.
fn error(qs: &[f64; 10], x: f64, y: f64, z: f64) -> f64 {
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
}
