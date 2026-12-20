//! wallCut3d.ts in Rust, step for step: cutting an opening through a wall's 3D solid and filling it back in (see that file
//! for the method). Probe operations 140 to 144 (geom.rs): solidEdges, solidVolume, cutOpening, fillOpening, lastRefusal.
//!
//! Choices made to stay bit-identical with the TypeScript: its string-keyed Maps and Sets keep their first-set order
//! (Ordered below), the string comparisons it makes on keys (`keyOf(a) > keyOf(b)`) are made on the same strings, Math
//! goes through rodeo_format::js, polygon clipping through rodeo_format::polyclip (with the grid retries of clip()),
//! earcut through rodeo_format::earcut, outward and creaseEdges through rodeo_csg (the csg crate, which the TypeScript
//! also calls through its wasm).
//!
//! splitT gives up on a solid past SPLIT_TESTS corner-against-side tests in both languages (it used to stop after 700 ms
//! of wall-clock time in the TypeScript only, so a loaded machine could give up where this module didn't).

use rodeo_csg::{crease_edges, outward};
use rodeo_format::earcut::earcut;
use rodeo_format::polyclip::{self, MultiPoly};
use rodeo_format::js;
use std::cell::RefCell;
use std::collections::{HashMap, HashSet};
use std::hash::Hash;

type R<T> = Result<T, String>;
type Multi = MultiPoly;
type P3 = [f64; 3];
type P2 = [f64; 2];

const WELD: f64 = 0.01;
const BEYOND: f64 = 1000.0;
const GROW: f64 = 100.0;
const STRIP: f64 = 60.0;
const PRISM: f64 = 0.999;
const SLIVER: f64 = 0.5;
const SAME_AREA: f64 = 1e-3;
const FLAT: f64 = 1e-9;
const MOST_TRIANGLES: usize = 4000;
/// The most corner-against-side tests split_t makes before it gives up (SPLIT_TESTS in wallCut3d.ts).
const SPLIT_TESTS: usize = 25_000_000;
const UP_MARGINS: [f64; 3] = [STRIP + 10.0, 25.0, 5.0];
const TOO_MANY_TO_JOIN: &str = "too many triangles to join";
const TOO_FINE: &str = "the wall's outline there is too fine to work out";
const TOO_MANY_FACES: &str = "that part of the wall has too many faces";

thread_local! {
    /// The module's last refusal (refusal in wallCut3d.ts).
    static REFUSAL: RefCell<String> = RefCell::new(String::new());
}

fn refuse(why: &str) {
    REFUSAL.with(|r| *r.borrow_mut() = why.to_string());
}

pub fn last_refusal() -> String {
    REFUSAL.with(|r| r.borrow().clone())
}

fn crease() -> f64 {
    (0.1 * std::f64::consts::PI) / 180.0
}

/// A wall's frame (WallFrame).
#[derive(Clone, Copy)]
pub struct Frame {
    pub sx: f64,
    pub sy: f64,
    pub ux: f64,
    pub uy: f64,
}

/// An opening (WallOpening).
#[derive(Clone, Copy)]
pub struct Opening {
    pub a0: f64,
    pub a1: f64,
    pub z0: f64,
    pub z1: f64,
}

/// A CutSolid: triangles and edges, 9 and 6 numbers each.
#[derive(Clone, Debug)]
pub struct CutSolid {
    pub triangles: Vec<f64>,
    pub edges: Vec<f64>,
}

/// Map insertion order kept: set() on an existing key replaces the value and keeps its place (a JavaScript Map).
struct Ordered<K, V> {
    index: HashMap<K, usize>,
    items: Vec<(K, V)>,
}

impl<K: Hash + Eq + Clone, V> Ordered<K, V> {
    fn new() -> Self {
        Ordered { index: HashMap::new(), items: Vec::new() }
    }
    fn set(&mut self, k: K, v: V) {
        if let Some(&i) = self.index.get(&k) {
            self.items[i].1 = v;
        } else {
            self.index.insert(k.clone(), self.items.len());
            self.items.push((k, v));
        }
    }
    fn get(&self, k: &K) -> Option<&V> {
        self.index.get(k).map(|&i| &self.items[i].1)
    }
    fn get_mut(&mut self, k: &K) -> Option<&mut V> {
        match self.index.get(k) {
            Some(&i) => Some(&mut self.items[i].1),
            None => None,
        }
    }
    fn has(&self, k: &K) -> bool {
        self.index.contains_key(k)
    }
}

/// A key of three numbers, as the TypeScript's `${round(x/WELD)},…` string: equal exactly when the numbers are.
type K3 = [u64; 3];
fn key3(x: f64, y: f64, z: f64) -> K3 {
    [js::map_key(js::round(x / WELD)), js::map_key(js::round(y / WELD)), js::map_key(js::round(z / WELD))]
}

/// The TypeScript's two-number key as a string, the same text it compares with `>`.
fn key2(p: P2) -> String {
    format!("{},{}", js::num_to_string(js::round(p[0] / WELD)), js::num_to_string(js::round(p[1] / WELD)))
}

/// Band: from y (or x, or z) zl to zh, and its region in the plane of the cut.
#[derive(Clone)]
struct Band {
    zl: f64,
    zh: f64,
    region: Multi,
}

/// The frame's (along, across, z) of the solid's points (toLocal).
fn to_local(tris: &[f64], f: Frame) -> Vec<f64> {
    let (nx, ny) = (-f.uy, f.ux);
    let mut out = vec![0.0; tris.len()];
    let mut i = 0;
    while i + 2 < tris.len() {
        let (dx, dy) = (tris[i] - f.sx, tris[i + 1] - f.sy);
        out[i] = dx * f.ux + dy * f.uy;
        out[i + 1] = dx * nx + dy * ny;
        out[i + 2] = tris[i + 2];
        i += 3;
    }
    out
}

/// Back to plan and height (toWorld).
fn to_world(loc: &[f64], f: Frame) -> Vec<f64> {
    let (nx, ny) = (-f.uy, f.ux);
    let mut out = vec![0.0; loc.len()];
    let mut i = 0;
    while i + 2 < loc.len() {
        let (a, c) = (loc[i], loc[i + 1]);
        out[i] = f.sx + a * f.ux + c * nx;
        out[i + 1] = f.sy + a * f.uy + c * ny;
        out[i + 2] = loc[i + 2];
        i += 3;
    }
    out
}

fn solid_out(tris: &[f64], edges: &[f64], f: Frame) -> CutSolid {
    CutSolid { triangles: to_world(tris, f), edges: to_world(edges, f) }
}

fn unchanged(tris: &[f64]) -> CutSolid {
    CutSolid { triangles: tris.to_vec(), edges: solid_edges(tris) }
}

/// The distinct heights of the points, ascending, welded at WELD (levelsOf).
fn levels_of(loc: &[f64]) -> Vec<f64> {
    let mut zs: Vec<f64> = (2..loc.len()).step_by(3).map(|i| loc[i]).collect();
    js::sort_by(&mut zs, |a, b| a - b);
    let mut out: Vec<f64> = Vec::new();
    for z in zs {
        if out.is_empty() || z - out[out.len() - 1] > WELD {
            out.push(z);
        }
    }
    out
}

/// The level nearest z within GROW of it, or z when none is (snapTo).
fn snap_to(levels: &[f64], z: f64) -> f64 {
    let mut best: Option<f64> = None;
    for &l in levels {
        if (l - z).abs() <= GROW && (best.is_none() || (l - z).abs() < (best.unwrap() - z).abs()) {
            best = Some(l);
        }
    }
    best.unwrap_or(z)
}

/// Plan area of a region, mm² (outer rings less holes).
fn area_of(m: &Multi) -> f64 {
    let mut total = 0.0;
    for poly in m {
        for (j, ring) in poly.iter().enumerate() {
            let mut a = 0.0;
            for i in 0..ring.len() {
                let (p, q) = (ring[i], ring[(i + 1) % ring.len()]);
                a += p[0] * q[1] - q[0] * p[1];
            }
            let sign = if j == 0 { 1.0 } else { -1.0 };
            total += (sign * a.abs()) / 2.0;
        }
    }
    total
}

#[derive(Clone, Copy)]
enum Op {
    Xor,
    Difference,
    Union,
    Intersection,
}

fn clip_once(op: Op, first: &Multi, rest: &[Multi]) -> R<Multi> {
    match op {
        Op::Xor => polyclip::xor(first, rest),
        Op::Difference => polyclip::difference(first, rest),
        Op::Union => polyclip::union(first, rest),
        Op::Intersection => polyclip::intersection(first, rest),
    }
}

/// clip(): the operation as given, then with every point on a grid of 1e-6, 1e-4, 1e-3 and 1e-2 mm; the last failure
/// when every try fails.
fn clip(op: Op, first: &Multi, rest: &[Multi]) -> R<Multi> {
    let mut failure = String::new();
    for step in [0.0, 1e-6, 1e-4, 1e-3, 1e-2] {
        let grid = |m: &Multi| -> Multi {
            m.iter()
                .map(|poly| poly.iter().map(|ring| ring.iter().map(|p| [js::round(p[0] / step) * step, js::round(p[1] / step) * step]).collect()).collect())
                .collect()
        };
        let result = if step != 0.0 {
            let f = grid(first);
            let g: Vec<Multi> = rest.iter().map(grid).collect();
            clip_once(op, &f, &g)
        } else {
            clip_once(op, first, rest)
        };
        match result {
            Ok(v) => return Ok(v),
            Err(e) => failure = e,
        }
    }
    Err(failure)
}

/// Bands with the same outline as their neighbour become one (mergeEqual).
fn merge_equal(bands: &[Band]) -> R<Vec<Band>> {
    let mut out: Vec<Band> = Vec::new();
    for b in bands {
        let same = match out.last() {
            Some(last) => area_of(&clip(Op::Xor, &last.region, std::slice::from_ref(&b.region))?) < SAME_AREA,
            None => false,
        };
        if same {
            let last = out.last_mut().unwrap();
            last.zh = b.zh;
        } else {
            out.push(b.clone());
        }
    }
    Ok(out)
}

/// Ring points without the closing repeat, nor repeats of a point beside it (open).
fn open(ring: &[P2]) -> Vec<P2> {
    let near = |p: P2, q: P2| js::hypot2(p[0] - q[0], p[1] - q[1]) <= WELD;
    let mut out: Vec<P2> = Vec::new();
    for &p in ring {
        if out.is_empty() || !near(p, out[out.len() - 1]) {
            out.push(p);
        }
    }
    while out.len() > 1 && near(out[0], out[out.len() - 1]) {
        out.pop();
    }
    out
}

fn rect(a0: f64, a1: f64, c0: f64, c1: f64) -> Multi {
    vec![vec![vec![[a0, c0], [a1, c0], [a1, c1], [a0, c1]]]]
}

/// Where the line along = x crosses the region: the across intervals it lies inside (acrossAt).
fn across_at(m: &Multi, x: f64) -> Vec<(f64, f64)> {
    let mut cs: Vec<f64> = Vec::new();
    for poly in m {
        for ring in poly {
            for i in 0..ring.len() {
                let p = ring[i];
                let q = ring[(i + 1) % ring.len()];
                if (p[0] <= x && x < q[0]) || (q[0] <= x && x < p[0]) {
                    cs.push(p[1] + ((x - p[0]) * (q[1] - p[1])) / (q[0] - p[0]));
                }
            }
        }
    }
    js::sort_by(&mut cs, |a, b| a - b);
    let mut out = Vec::new();
    let mut i = 0;
    while i + 1 < cs.len() {
        out.push((cs[i], cs[i + 1]));
        i += 2;
    }
    out
}

/// Edges that run straight on through a point where only two of them meet are one edge (joinStraight).
fn join_straight(edges: &[f64]) -> Vec<f64> {
    let e_count = edges.len() / 6;
    let ends = |e: usize| -> (K3, K3) {
        (
            key3(edges[6 * e], edges[6 * e + 1], edges[6 * e + 2]),
            key3(edges[6 * e + 3], edges[6 * e + 4], edges[6 * e + 5]),
        )
    };
    let mut pos: HashMap<K3, P3> = HashMap::new();
    let mut uses: Ordered<K3, Vec<usize>> = Ordered::new();
    for e in 0..e_count {
        let (a, b) = ends(e);
        pos.insert(a, [edges[6 * e], edges[6 * e + 1], edges[6 * e + 2]]);
        pos.insert(b, [edges[6 * e + 3], edges[6 * e + 4], edges[6 * e + 5]]);
        for k in [a, b] {
            let mut list = uses.get(&k).cloned().unwrap_or_default();
            list.push(e);
            uses.set(k, list);
        }
    }
    // a point where exactly two edges meet, running opposite ways, is straight
    let mut straight: Ordered<K3, ()> = Ordered::new();
    for (k, list) in &uses.items {
        if list.len() != 2 {
            continue;
        }
        let o: Vec<P3> = list
            .iter()
            .map(|&e| {
                let (a, b) = ends(e);
                let far = if a == *k { b } else { a };
                let pf = pos[&far];
                let pk = pos[k];
                [pf[0] - pk[0], pf[1] - pk[1], pf[2] - pk[2]]
            })
            .collect();
        let (d1, d2) = (o[0], o[1]);
        let cross = js::hypot3(
            d1[1] * d2[2] - d1[2] * d2[1],
            d1[2] * d2[0] - d1[0] * d2[2],
            d1[0] * d2[1] - d1[1] * d2[0],
        );
        let dot = d1[0] * d2[0] + d1[1] * d2[1] + d1[2] * d2[2];
        if dot < 0.0 && cross <= 1e-6 * js::hypot3(d1[0], d1[1], d1[2]) * js::hypot3(d2[0], d2[1], d2[2]) {
            straight.set(*k, ());
        }
    }
    // edges meeting at a straight point are one chain; a chain's two free ends are its new ends
    let mut parent: Vec<usize> = (0..e_count).collect();
    fn root(parent: &mut [usize], mut e: usize) -> usize {
        while parent[e] != e {
            let g = parent[parent[e]];
            parent[e] = g;
            e = g;
        }
        e
    }
    for (k, _) in &straight.items {
        let list = uses.get(k).expect("a straight point is used");
        let (a, b) = (list[0], list[1]);
        let (ra, rb) = (root(&mut parent, a), root(&mut parent, b));
        parent[ra] = rb;
    }
    struct Chain {
        free: Vec<K3>,
    }
    let mut chains: HashMap<usize, Chain> = HashMap::new();
    for e in 0..e_count {
        let r = root(&mut parent, e);
        let c = chains.entry(r).or_insert_with(|| Chain { free: Vec::new() });
        let (a, b) = ends(e);
        for k in [a, b] {
            if !straight.has(&k) {
                c.free.push(k);
            }
        }
    }
    let mut out: Vec<f64> = Vec::new();
    for e in 0..e_count {
        let r = root(&mut parent, e);
        let c = &chains[&r];
        if r != e {
            continue;
        }
        if c.free.len() != 2 {
            // a closed run of straight points, or a single edge: its own edges as they are
            for f in 0..e_count {
                if root(&mut parent, f) == e {
                    out.extend_from_slice(&edges[6 * f..6 * f + 6]);
                }
            }
            continue;
        }
        let (p0, p1) = (pos[&c.free[0]], pos[&c.free[1]]);
        out.extend_from_slice(&p0);
        out.extend_from_slice(&p1);
    }
    out
}

fn tri_area(t: &[f64], i: usize) -> f64 {
    let (ux, uy, uz) = (t[i + 3] - t[i], t[i + 4] - t[i + 1], t[i + 5] - t[i + 2]);
    let (vx, vy, vz) = (t[i + 6] - t[i], t[i + 7] - t[i + 1], t[i + 8] - t[i + 2]);
    js::hypot3(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2.0
}

fn drop_flat(tris: &[f64]) -> Vec<f64> {
    let mut out = Vec::new();
    let mut i = 0;
    while i + 8 < tris.len() {
        if tri_area(tris, i) > FLAT {
            out.extend_from_slice(&tris[i..i + 9]);
        }
        i += 9;
    }
    out
}

/// The triangles with every corner moved onto the first corner met within WELD of it (welded).
fn welded(tris: &[f64]) -> Vec<f64> {
    let mut cells: HashMap<K3, Vec<P3>> = HashMap::new();
    let mut out = vec![0.0; tris.len()];
    let mut i = 0;
    while i + 2 < tris.len() {
        let p: P3 = [tris[i], tris[i + 1], tris[i + 2]];
        let c = [(p[0] / WELD).floor(), (p[1] / WELD).floor(), (p[2] / WELD).floor()];
        let mut found: Option<P3> = None;
        'search: for dx in [-1.0, 0.0, 1.0] {
            for dy in [-1.0, 0.0, 1.0] {
                for dz in [-1.0, 0.0, 1.0] {
                    let k = [
                        js::map_key(c[0] + dx),
                        js::map_key(c[1] + dy),
                        js::map_key(c[2] + dz),
                    ];
                    if let Some(list) = cells.get(&k) {
                        for q in list {
                            if js::hypot3(q[0] - p[0], q[1] - p[1], q[2] - p[2]) <= WELD {
                                found = Some(*q);
                                break 'search;
                            }
                        }
                    }
                }
            }
        }
        let f = match found {
            Some(q) => q,
            None => {
                let k = [js::map_key(c[0]), js::map_key(c[1]), js::map_key(c[2])];
                cells.entry(k).or_default().push(p);
                p
            }
        };
        out[i] = f[0];
        out[i + 1] = f[1];
        out[i + 2] = f[2];
        i += 3;
    }
    out
}

/// The triangles with the mesh's corners joined: each side split where a corner lies on it (splitT).
fn split_t(tris: &[f64]) -> R<Vec<f64>> {
    let mut cur: Vec<f64> = tris.to_vec();
    let most = (8 * tris.len()).max(9 * 600);
    if tris.len() > 9 * MOST_TRIANGLES {
        return Err(TOO_MANY_TO_JOIN.to_string());
    }
    let mut tests: usize = 0;
    for _pass in 0..12 {
        let mut pts: Ordered<K3, P3> = Ordered::new();
        let mut i = 0;
        while i < cur.len() {
            pts.set(key3(cur[i], cur[i + 1], cur[i + 2]), [cur[i], cur[i + 1], cur[i + 2]]);
            i += 3;
        }
        let list: Vec<P3> = pts.items.iter().map(|(_, v)| *v).collect();
        let mut out: Vec<f64> = Vec::new();
        let mut changed = false;
        let mut t = 0;
        while t + 8 < cur.len() {
            let v: Vec<P3> = (0..3).map(|k| [cur[t + 3 * k], cur[t + 3 * k + 1], cur[t + 3 * k + 2]]).collect();
            let mut split = false;
            let mut s = 0;
            while s < 3 && !split {
                let (p, q, r) = (v[s], v[(s + 1) % 3], v[(s + 2) % 3]);
                let d = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
                let len2 = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
                tests += list.len();
                for x in &list {
                    let tt = ((x[0] - p[0]) * d[0] + (x[1] - p[1]) * d[1] + (x[2] - p[2]) * d[2]) / len2;
                    if !(tt > 1e-9 && tt < 1.0 - 1e-9) {
                        continue;
                    }
                    if js::hypot3(p[0] + tt * d[0] - x[0], p[1] + tt * d[1] - x[1], p[2] + tt * d[2] - x[2]) > WELD {
                        continue;
                    }
                    // a corner at an end of the side is that end
                    if js::hypot3(x[0] - p[0], x[1] - p[1], x[2] - p[2]) <= WELD || js::hypot3(x[0] - q[0], x[1] - q[1], x[2] - q[2]) <= WELD {
                        continue;
                    }
                    out.extend_from_slice(&[p[0], p[1], p[2], x[0], x[1], x[2], r[0], r[1], r[2], x[0], x[1], x[2], q[0], q[1], q[2], r[0], r[1], r[2]]);
                    split = true;
                    changed = true;
                    break;
                }
                s += 1;
            }
            if !split {
                out.extend_from_slice(&cur[t..t + 9]);
            }
            if tests > SPLIT_TESTS {
                return Err(TOO_MANY_TO_JOIN.to_string());
            }
            t += 9;
        }
        cur = out;
        if cur.len() > most {
            return Err(TOO_MANY_TO_JOIN.to_string());
        }
        if !changed {
            break;
        }
    }
    Ok(cur)
}

/// The polygon kept where f ≥ 0, its cut edges closed with points where f crosses 0 (clipHalf).
fn clip_half(poly: &[P3], f: impl Fn(&P3) -> f64) -> Vec<P3> {
    let mut out: Vec<P3> = Vec::new();
    for i in 0..poly.len() {
        let p = poly[i];
        let q = poly[(i + 1) % poly.len()];
        let (fp, fq) = (f(&p), f(&q));
        if fp >= 0.0 {
            out.push(p);
        }
        if (fp >= 0.0) != (fq >= 0.0) {
            let t = fp / (fp - fq);
            out.push([p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1]), p[2] + t * (q[2] - p[2])]);
        }
    }
    out
}

/// The whole solid from the part kept and the piece rebuilt (finishWhole).
fn finish_whole(local: &[f64], f: Frame) -> CutSolid {
    let one = welded(local);
    let joined = match split_t(&one) {
        Ok(j) => j,
        Err(_) => one,
    };
    let tris = outward(&drop_flat(&joined), WELD);
    let edges = join_straight(&crease_edges(&tris, WELD, js::cos(crease())));
    solid_out(&tris, &edges, f)
}

/// The straight edges that bound a solid's faces, as a body keeps them (solidEdges).
pub fn solid_edges(tris: &[f64]) -> Vec<f64> {
    let whole = match split_t(&welded(tris)) {
        Ok(j) => drop_flat(&j),
        Err(_) => tris.to_vec(),
    };
    join_straight(&crease_edges(&outward(&whole, WELD), WELD, js::cos(crease())))
}

/// Volume of a closed triangle solid, mm³, by the divergence theorem (solidVolume).
pub fn solid_volume(t: &[f64]) -> f64 {
    let mut v = 0.0;
    let mut i = 0;
    while i + 8 < t.len() {
        v += t[i] * (t[i + 4] * t[i + 8] - t[i + 5] * t[i + 7]) - t[i + 1] * (t[i + 3] * t[i + 8] - t[i + 5] * t[i + 6])
            + t[i + 2] * (t[i + 3] * t[i + 7] - t[i + 4] * t[i + 6]);
        i += 9;
    }
    v / 6.0
}

/// The chunk's outline bounds along the wall (chunkBounds).
fn chunk_bounds(loc: &[f64], o: Opening) -> (f64, f64) {
    let mut lo = f64::INFINITY;
    let mut hi = f64::NEG_INFINITY;
    for i in (0..loc.len()).step_by(3) {
        lo = js::min(lo, loc[i]);
        hi = js::max(hi, loc[i]);
    }
    let mut x0 = o.a0 - STRIP - 10.0;
    let mut x1 = o.a1 + STRIP + 10.0;
    if lo > x0 {
        x0 = lo - 1.0;
    }
    if hi < x1 {
        x1 = hi + 1.0;
    }
    (x0, x1)
}

fn tri_points(loc: &[f64], t: usize) -> Vec<P3> {
    (0..3).map(|k| [loc[t + 3 * k], loc[t + 3 * k + 1], loc[t + 3 * k + 2]]).collect()
}

/// A polygon's fan, as triangles into `into` (the fan in splitAlong and splitUp).
fn fan(poly: &[P3], into: &mut Vec<f64>) {
    for k in 1..poly.len().saturating_sub(1) {
        for p in [poly[0], poly[k], poly[k + 1]] {
            into.extend_from_slice(&p);
        }
    }
}

/// The solid split by the planes along = x0 and along = x1: the parts outside them, and the chunk between (splitAlong).
fn split_along(loc: &[f64], x0: f64, x1: f64) -> (Vec<f64>, Vec<f64>) {
    let mut outside = Vec::new();
    let mut chunk = Vec::new();
    let mut t = 0;
    while t + 8 < loc.len() {
        let poly = tri_points(loc, t);
        fan(&clip_half(&poly, |p| x0 - p[0]), &mut outside);
        fan(&clip_half(&poly, |p| p[0] - x1), &mut outside);
        let mid = clip_half(&clip_half(&poly, |p| p[0] - x0), |p| x1 - p[0]);
        fan(&mid, &mut chunk);
        t += 9;
    }
    (outside, chunk)
}

/// The normal of a triangle at index i of t: (n, |n|).
fn normal_at(t: &[f64], i: usize) -> (P3, f64) {
    let (ux, uy, uz) = (t[i + 3] - t[i], t[i + 4] - t[i + 1], t[i + 5] - t[i + 2]);
    let (vx, vy, vz) = (t[i + 6] - t[i], t[i + 7] - t[i + 1], t[i + 8] - t[i + 2]);
    let n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    let len = js::hypot3(n[0], n[1], n[2]);
    (n, len)
}

/// Whether every triangle runs along the wall or across it, its normal turned in plan (isPrisms).
fn is_prisms(chunk: &[f64]) -> bool {
    let mut i = 0;
    while i + 8 < chunk.len() {
        let (n, len) = normal_at(chunk, i);
        if len > SLIVER {
            let ny = n[1].abs() / len;
            if !(ny > PRISM || ny < 1.0 - PRISM) {
                return false;
            }
        }
        i += 9;
    }
    true
}

/// A point of a section graph and its two neighbours (by key).
struct Node {
    p: P2,
    nb: Vec<String>,
}

/// The rings a graph of two-neighbour points makes (sliceAcross' and sectionAt's last steps). Ok(None) with the
/// refusal set when a ring crosses itself or has no area.
fn rings_of(graph: &Ordered<String, Node>, crosses: &str, no_area: &str) -> R<Option<Multi>> {
    let mut rings: Vec<Vec<P2>> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    for (start, _) in &graph.items {
        if seen.contains(start) {
            continue;
        }
        let mut ring: Vec<P2> = Vec::new();
        let mut prev: Option<String> = None;
        let mut cur = start.clone();
        loop {
            seen.insert(cur.clone());
            let g = graph.get(&cur).expect("every neighbour is a node");
            ring.push(g.p);
            let next = if prev.as_deref() != Some(g.nb[0].as_str()) { g.nb[0].clone() } else { g.nb[1].clone() };
            prev = Some(cur.clone());
            cur = next;
            if cur == *start {
                break;
            }
            if seen.contains(&cur) {
                refuse(crosses);
                return Ok(None);
            }
        }
        if ring.len() < 3 {
            refuse(no_area);
            return Ok(None);
        }
        rings.push(ring.iter().map(|p| [js::round(p[0] * 1e6) / 1e6, js::round(p[1] * 1e6) / 1e6]).collect());
    }
    if rings.is_empty() {
        return Ok(Some(Vec::new()));
    }
    let geoms: Vec<Multi> = rings.into_iter().map(|r| vec![vec![r]]).collect();
    Ok(Some(clip(Op::Xor, &geoms[0], &geoms[1..])?))
}

/// The chunk's region in the (along, height) plane at across = ym (sliceAcross). None when they don't close.
fn slice_across(chunk: &[f64], ym: f64, x0: f64, x1: f64) -> R<Option<Multi>> {
    let mut graph: Ordered<String, Node> = Ordered::new();
    let node = |graph: &mut Ordered<String, Node>, p: P2| -> String {
        let k = key2(p);
        if !graph.has(&k) {
            graph.set(k.clone(), Node { p, nb: Vec::new() });
        }
        k
    };
    let mut t = 0;
    while t + 8 < chunk.len() {
        let v = tri_points(chunk, t);
        let mut hits: Vec<P2> = Vec::new();
        for (i, j) in [(0, 1), (1, 2), (2, 0)] {
            let (mut p, mut q) = (v[i], v[j]);
            if (p[1] - ym) * (q[1] - ym) >= 0.0 {
                continue;
            }
            if key2([p[0], p[2]]) > key2([q[0], q[2]]) {
                std::mem::swap(&mut p, &mut q);
            }
            let s = (ym - p[1]) / (q[1] - p[1]);
            hits.push([p[0] + s * (q[0] - p[0]), p[2] + s * (q[2] - p[2])]);
        }
        if hits.is_empty() {
            t += 9;
            continue;
        }
        if hits.len() != 2 {
            refuse("a face of the wall there meets the cut at a single point");
            return Ok(None);
        }
        let a = node(&mut graph, hits[0]);
        let b = node(&mut graph, hits[1]);
        if a != b {
            graph.get_mut(&a).unwrap().nb.push(b.clone());
            graph.get_mut(&b).unwrap().nb.push(a.clone());
        }
        t += 9;
    }
    // chain ends lie on the chunk's two ends: join each pair along the line, in order of height
    for x in [x0, x1] {
        let mut ends: Vec<(P2, String)> = graph
            .items
            .iter()
            .filter(|(_, g)| g.nb.len() == 1 && (g.p[0] - x).abs() <= WELD)
            .map(|(k, g)| (g.p, k.clone()))
            .collect();
        js::sort_by(&mut ends, |a, b| a.0[1] - b.0[1]);
        if ends.len() % 2 == 1 {
            refuse("the wall's outline there is open");
            return Ok(None);
        }
        let mut i = 0;
        while i < ends.len() {
            let a = key2(ends[i].0);
            let b = key2(ends[i + 1].0);
            graph.get_mut(&a).unwrap().nb.push(b.clone());
            graph.get_mut(&b).unwrap().nb.push(a.clone());
            i += 2;
        }
    }
    for (_, g) in &graph.items {
        if g.nb.len() != 2 {
            refuse("the wall's outline there doesn't close");
            return Ok(None);
        }
    }
    rings_of(&graph, "the wall's outline there crosses itself", "the wall's outline there has no area")
}

/// The chunk as bands across the wall: between each two neighbouring across-levels, its region (bandsAcross).
/// Ok(None) when a band won't close; Ok(Some(empty)) when there is no depth.
fn bands_across(chunk: &[f64], x0: f64, x1: f64, extra: &[f64], merge: bool) -> R<Option<Vec<Band>>> {
    let mut ys: Vec<f64> = (1..chunk.len()).step_by(3).map(|i| chunk[i]).collect();
    js::sort_by(&mut ys, |a, b| a - b);
    let mut levels: Vec<f64> = Vec::new();
    for y in ys {
        if levels.is_empty() || y - levels[levels.len() - 1] > WELD {
            levels.push(y);
        }
    }
    if levels.len() < 2 {
        return Ok(Some(Vec::new()));
    }
    let (first, last) = (levels[0], levels[levels.len() - 1]);
    for &y in extra {
        if y > first + WELD && y < last - WELD && levels.iter().all(|l| (l - y).abs() > WELD) {
            levels.push(y);
        }
    }
    js::sort_by(&mut levels, |a, b| a - b);
    let mut bands: Vec<Band> = Vec::new();
    for i in 0..levels.len() - 1 {
        let region = match slice_across(chunk, (levels[i] + levels[i + 1]) / 2.0, x0, x1)? {
            Some(r) => r,
            None => return Ok(None),
        };
        bands.push(Band { zl: levels[i], zh: levels[i + 1], region });
    }
    Ok(Some(if merge { merge_equal(&bands)? } else { bands }))
}

/// Splits a ring at every corner lying on one of its sides (across version).
fn split_ring_across(ring: &[P2], corners: &[P2]) -> Vec<P2> {
    let pts = open(ring);
    let mut out: Vec<P2> = Vec::new();
    for j in 0..pts.len() {
        let p = pts[j];
        let r = pts[(j + 1) % pts.len()];
        out.push(p);
        let (dx, dy) = (r[0] - p[0], r[1] - p[1]);
        let len2 = dx * dx + dy * dy;
        let mut found: Vec<(f64, P2)> = Vec::new();
        for x in corners {
            let t = ((x[0] - p[0]) * dx + (x[1] - p[1]) * dy) / len2;
            if !(t > 0.0 && t < 1.0) {
                continue;
            }
            if js::hypot2(x[0] - (p[0] + t * dx), x[1] - (p[1] + t * dy)) <= WELD {
                found.push((t, *x));
            }
        }
        js::sort_by(&mut found, |a, b| a.0 - b.0);
        for (_, x) in found {
            if key2(x) != key2(out[out.len() - 1]) {
                out.push(x);
            }
        }
    }
    out
}

/// Corners of every face and every ring, insertion-ordered by their key (a Map of corners).
fn corner_list(sets: &[&Multi]) -> Vec<P2> {
    let mut corners: Ordered<String, P2> = Ordered::new();
    for m in sets {
        for poly in m.iter() {
            for ring in poly {
                for p in open(ring) {
                    corners.set(key2(p), p);
                }
            }
        }
    }
    corners.items.iter().map(|(_, p)| *p).collect()
}

/// The chunk rebuilt from its bands across the wall (rebuildAcross). 9 numbers a triangle.
fn rebuild_across(bands0: &[Band], x0: f64, x1: f64, open_first: bool, open_last: bool) -> R<Vec<f64>> {
    let bands = merge_equal(bands0)?;
    let n = bands.len();
    if n == 0 {
        return Err("Cannot read properties of undefined (reading 'zh')".to_string());
    }
    let mut level_y: Vec<f64> = bands.iter().map(|b| b.zl).collect();
    level_y.push(bands[n - 1].zh);
    let mut faces: Vec<(f64, Multi)> = Vec::new();
    let exposed = |m: &Multi| -> R<Multi> {
        let cl = clip(Op::Difference, m, &[])?;
        Ok(cl.into_iter().filter(|poly| area_of(&vec![poly.clone()]) > SAME_AREA).collect())
    };
    for k in 0..=n {
        let below: Multi = if k > 0 { bands[k - 1].region.clone() } else { Vec::new() };
        let above: Multi = if k < n { bands[k].region.clone() } else { Vec::new() };
        // an end of the stack where the solid goes on beyond the piece has no face
        if (k == 0 && open_first) || (k == n && open_last) {
            continue;
        }
        if k < n {
            faces.push((level_y[k], exposed(&clip(Op::Difference, &above, std::slice::from_ref(&below))?)?));
        }
        if k > 0 {
            faces.push((level_y[k], exposed(&clip(Op::Difference, &below, std::slice::from_ref(&above))?)?));
        }
    }
    // every corner of every face: any edge these lie on is split there, on the walls and the faces alike
    let all_faces: Vec<&Multi> = faces.iter().map(|f| &f.1).collect();
    let corners = corner_list(&all_faces);
    let split = |ring: &[P2]| split_ring_across(ring, &corners);
    let mut tris: Vec<f64> = Vec::new();
    for (y, polys) in &faces {
        for poly in polys {
            let (data, holes) = flat_poly(poly, &split);
            if data.len() < 6 {
                continue;
            }
            let idx = earcut(&data, &holes, 2);
            for k in idx {
                tris.extend_from_slice(&[data[2 * k], *y, data[2 * k + 1]]);
            }
        }
    }
    for i in 0..n {
        let (yl, yh) = (level_y[i], level_y[i + 1]);
        for poly in &bands[i].region {
            for ring in poly {
                let pts = split(ring);
                for j in 0..pts.len() {
                    let a = pts[j];
                    let b = pts[(j + 1) % pts.len()];
                    // the solid runs on outside the chunk past either end: no wall there
                    if (a[0] - b[0]).abs() <= WELD && ((a[0] - x0).abs() <= WELD || (a[0] - x1).abs() <= WELD) {
                        continue;
                    }
                    tris.extend_from_slice(&[a[0], yl, a[1], b[0], yl, b[1], b[0], yh, b[1], a[0], yl, a[1], b[0], yh, b[1], a[0], yh, a[1]]);
                }
            }
        }
    }
    Ok(tris)
}

/// A face's flat points and its holes' starts (earcut's input), each ring split by `split`.
fn flat_poly(poly: &[Vec<P2>], split: &dyn Fn(&[P2]) -> Vec<P2>) -> (Vec<f64>, Vec<usize>) {
    let mut data: Vec<f64> = Vec::new();
    let mut holes: Vec<usize> = Vec::new();
    for (j, ring) in poly.iter().enumerate() {
        if j > 0 {
            holes.push(data.len() / 2);
        }
        for p in split(ring) {
            data.push(p[0]);
            data.push(p[1]);
        }
    }
    (data, holes)
}

fn z_range(chunk: &[f64]) -> (f64, f64) {
    let mut lo = f64::INFINITY;
    let mut hi = f64::NEG_INFINITY;
    for i in (2..chunk.len()).step_by(3) {
        lo = js::min(lo, chunk[i]);
        hi = js::max(hi, chunk[i]);
    }
    (lo, hi)
}

fn swapped(t: &[f64]) -> Vec<f64> {
    let mut out = vec![0.0; t.len()];
    let mut i = 0;
    while i + 2 < t.len() {
        out[i] = t[i];
        out[i + 1] = t[i + 2];
        out[i + 2] = t[i + 1];
        i += 3;
    }
    out
}

fn is_upright(piece: &[f64]) -> bool {
    let mut i = 0;
    while i + 8 < piece.len() {
        let (n, len) = normal_at(piece, i);
        if len > SLIVER {
            let nz = n[2].abs() / len;
            if !(nz > PRISM || nz < 1.0 - PRISM) {
                return false;
            }
        }
        i += 9;
    }
    true
}

fn up_bounds(chunk: &[f64], z0: f64, z1: f64, margin: f64) -> (f64, f64) {
    let (lo, hi) = z_range(chunk);
    (
        if lo > z0 - margin { lo - 1.0 } else { z0 - margin },
        if hi < z1 + margin { hi + 1.0 } else { z1 + margin },
    )
}

/// The chunk split by the planes z = zl and z = zh: what lies beyond them, and the piece between (splitUp).
fn split_up(chunk: &[f64], zl: f64, zh: f64) -> (Vec<f64>, Vec<f64>) {
    let mut beyond = Vec::new();
    let mut piece = Vec::new();
    let mut t = 0;
    while t + 8 < chunk.len() {
        let poly = tri_points(chunk, t);
        fan(&clip_half(&poly, |p| zl - p[2]), &mut beyond);
        fan(&clip_half(&poly, |p| p[2] - zh), &mut beyond);
        let mid = clip_half(&clip_half(&poly, |p| p[2] - zl), |p| zh - p[2]);
        fan(&mid, &mut piece);
        t += 9;
    }
    (beyond, piece)
}

fn open_up(piece: &[f64], zl: f64, zh: f64) -> (bool, bool) {
    let (lo, hi) = z_range(piece);
    ((lo - zl).abs() <= WELD, (hi - zh).abs() <= WELD)
}

/// Results of the cut and fill paths: the same (the opening misses), a piece, or no answer.
enum Res {
    Same,
    Fail,
    Done(Vec<f64>),
}

fn cut_up(piece: &[f64], x0: f64, x1: f64, zl: f64, zh: f64, o: Opening) -> R<Res> {
    let mut bands = match bands_across(&swapped(piece), x0, x1, &[o.z0, o.z1], false)? {
        Some(b) => b,
        None => return Ok(Res::Fail),
    };
    if bands.is_empty() {
        return Ok(Res::Same);
    }
    let (lo, hi) = z_range(piece);
    let from = if o.z0 <= lo + WELD { f64::NEG_INFINITY } else { o.z0 };
    let to = if o.z1 >= hi - WELD { f64::INFINITY } else { o.z1 };
    let cut = rect(o.a0, o.a1, -1e7, 1e7);
    let mut changed = false;
    for b in bands.iter_mut() {
        if !(b.zl >= from - WELD && b.zh <= to + WELD) {
            continue;
        }
        if !clip(Op::Intersection, &b.region, std::slice::from_ref(&cut))?.is_empty() {
            changed = true;
        }
        b.region = clip(Op::Difference, &b.region, std::slice::from_ref(&cut))?;
    }
    if !changed {
        return Ok(Res::Same);
    }
    let (open_first, open_last) = open_up(piece, zl, zh);
    Ok(Res::Done(swapped(&rebuild_across(&bands, x0, x1, open_first, open_last)?)))
}

fn fill_up(piece: &[f64], x0: f64, x1: f64, zl: f64, zh: f64, o: Opening, z0: f64, z1: f64) -> R<Res> {
    let mut bands = match bands_across(&swapped(piece), x0, x1, &[z0 - STRIP, z1 + STRIP], false)? {
        Some(b) => b,
        None => return Ok(Res::Fail),
    };
    if bands.is_empty() {
        return Ok(Res::Same);
    }
    let strip = rect(o.a0 - STRIP, o.a1 + STRIP, -1e7, 1e7);
    let (xl, xr) = (o.a0 - STRIP - 1.0, o.a1 + STRIP + 1.0);
    for b in bands.iter_mut() {
        if !(b.zl >= z0 - STRIP - WELD && b.zh <= z1 + STRIP + WELD) {
            continue;
        }
        let l: Vec<(f64, f64)> = across_at(&b.region, xl).into_iter().filter(|(a, c)| c > a).collect();
        let r: Vec<(f64, f64)> = across_at(&b.region, xr).into_iter().filter(|(a, c)| c > a).collect();
        let mut region = clip(Op::Difference, &b.region, std::slice::from_ref(&strip))?;
        if !l.is_empty() && !r.is_empty() {
            // in plan the wall runs straight on: a layer thicker or set otherwise on one side isn't guessed across
            if l.len() != r.len() || l.iter().enumerate().any(|(i, lv)| (lv.0 - r[i].0).abs() > 0.5 || (lv.1 - r[i].1).abs() > 0.5) {
                refuse("the wall differs on the two sides of the opening");
                return Ok(Res::Fail);
            }
            let quads: Vec<Multi> = l
                .iter()
                .enumerate()
                .map(|(i, lv)| vec![vec![vec![[xl, lv.0], [xr, r[i].0], [xr, r[i].1], [xl, lv.1]]]])
                .collect();
            region = clip(Op::Union, &region, &quads)?;
        } else if !l.is_empty() {
            let rs: Vec<Multi> = l.iter().map(|&(a, c)| rect(xl, o.a1, a, c)).collect();
            region = clip(Op::Union, &region, &rs)?;
        } else if !r.is_empty() {
            let rs: Vec<Multi> = r.iter().map(|&(a, c)| rect(o.a0, xr, a, c)).collect();
            region = clip(Op::Union, &region, &rs)?;
        }
        b.region = region;
    }
    let (open_first, open_last) = open_up(piece, zl, zh);
    Ok(Res::Done(swapped(&rebuild_across(&bands, x0, x1, open_first, open_last)?)))
}

/// Whether every triangle of the chunk stands across the wall's line or runs along it (isSections).
fn is_sections(chunk: &[f64]) -> bool {
    let mut i = 0;
    while i + 8 < chunk.len() {
        let (n, len) = normal_at(chunk, i);
        if len > SLIVER {
            let nx = n[0].abs() / len;
            if !(nx > PRISM || nx < 1.0 - PRISM) {
                return false;
            }
        }
        i += 9;
    }
    true
}

/// The piece's section in (across, height) at along = xm (sectionAt). None when they don't close.
fn section_at(chunk: &[f64], xm: f64) -> R<Option<Multi>> {
    let mut graph: Ordered<String, Node> = Ordered::new();
    let node = |graph: &mut Ordered<String, Node>, p: P2| -> String {
        let k = key2(p);
        if !graph.has(&k) {
            graph.set(k.clone(), Node { p, nb: Vec::new() });
        }
        k
    };
    let mut t = 0;
    while t + 8 < chunk.len() {
        let v = tri_points(chunk, t);
        let mut hits: Vec<P2> = Vec::new();
        for (i, j) in [(0, 1), (1, 2), (2, 0)] {
            let (mut p, mut q) = (v[i], v[j]);
            if (p[0] - xm) * (q[0] - xm) >= 0.0 {
                continue;
            }
            // one order per side, so both triangles sharing it reach the same point
            let (kp, kq) = (key2([p[1], p[2]]), key2([q[1], q[2]]));
            if kp > kq || (kp == kq && p[0] > q[0]) {
                std::mem::swap(&mut p, &mut q);
            }
            let f = (xm - p[0]) / (q[0] - p[0]);
            hits.push([p[1] + f * (q[1] - p[1]), p[2] + f * (q[2] - p[2])]);
        }
        if hits.is_empty() {
            t += 9;
            continue;
        }
        if hits.len() != 2 {
            refuse("a face of the wall there meets the cut at a single point");
            return Ok(None);
        }
        let a = node(&mut graph, hits[0]);
        let b = node(&mut graph, hits[1]);
        if a != b {
            graph.get_mut(&a).unwrap().nb.push(b.clone());
            graph.get_mut(&b).unwrap().nb.push(a.clone());
        }
        t += 9;
    }
    for (_, g) in &graph.items {
        if g.nb.len() != 2 {
            refuse("the wall's section there doesn't close");
            return Ok(None);
        }
    }
    rings_of(&graph, "the wall's section there crosses itself", "the wall's section there has no area")
}

/// The piece as sections along the wall: its own points along it and `extra` give the steps (sectionsOf).
fn sections_of(chunk: &[f64], extra: &[f64]) -> R<Option<Vec<Band>>> {
    let mut xs: Vec<f64> = (0..chunk.len()).step_by(3).map(|i| chunk[i]).collect();
    js::sort_by(&mut xs, |a, b| a - b);
    let mut levels: Vec<f64> = Vec::new();
    for x in xs {
        if levels.is_empty() || x - levels[levels.len() - 1] > WELD {
            levels.push(x);
        }
    }
    if levels.len() < 2 {
        return Ok(Some(Vec::new()));
    }
    let (first, last) = (levels[0], levels[levels.len() - 1]);
    for &x in extra {
        if x > first + WELD && x < last - WELD && levels.iter().all(|l| (l - x).abs() > WELD) {
            levels.push(x);
        }
    }
    js::sort_by(&mut levels, |a, b| a - b);
    let mut bands: Vec<Band> = Vec::new();
    for i in 0..levels.len() - 1 {
        let region = match section_at(chunk, (levels[i] + levels[i + 1]) / 2.0)? {
            Some(r) => r,
            None => return Ok(None),
        };
        bands.push(Band { zl: levels[i], zh: levels[i + 1], region });
    }
    Ok(Some(bands))
}

/// Splits a ring at every corner lying on one of its sides (sections version: corners that are the side's ends are left).
fn split_ring_sections(ring: &[P2], corners: &[P2]) -> Vec<P2> {
    let pts = open(ring);
    let mut out: Vec<P2> = Vec::new();
    for j in 0..pts.len() {
        let p = pts[j];
        let r = pts[(j + 1) % pts.len()];
        out.push(p);
        let (dx, dy) = (r[0] - p[0], r[1] - p[1]);
        let len2 = dx * dx + dy * dy;
        let mut found: Vec<(f64, P2)> = Vec::new();
        for c in corners {
            let t = ((c[0] - p[0]) * dx + (c[1] - p[1]) * dy) / len2;
            if !(t > 0.0 && t < 1.0) {
                continue;
            }
            if js::hypot2(c[0] - (p[0] + t * dx), c[1] - (p[1] + t * dy)) <= WELD {
                found.push((t, *c));
            }
        }
        js::sort_by(&mut found, |a, b| a.0 - b.0);
        for (_, c) in found {
            if key2(c) != key2(out[out.len() - 1]) && key2(c) != key2(p) && key2(c) != key2(r) {
                out.push(c);
            }
        }
    }
    out
}

/// The piece rebuilt from its sections along the wall (rebuildSections). 9 numbers a triangle.
fn rebuild_sections(bands0: &[Band], open_start: bool, open_end: bool) -> R<Vec<f64>> {
    let bands = merge_equal(bands0)?;
    let n = bands.len();
    if n == 0 {
        return Err("Cannot read properties of undefined (reading 'zh')".to_string());
    }
    let mut level_x: Vec<f64> = bands.iter().map(|b| b.zl).collect();
    level_x.push(bands[n - 1].zh);
    let exposed = |m: Multi| -> Multi { m.into_iter().filter(|poly| area_of(&vec![poly.clone()]) > SAME_AREA).collect() };
    let mut faces: Vec<(f64, Multi)> = Vec::new();
    for k in 0..=n {
        if (k == 0 && open_start) || (k == n && open_end) {
            continue;
        }
        let before: Multi = if k > 0 { bands[k - 1].region.clone() } else { Vec::new() };
        let after: Multi = if k < n { bands[k].region.clone() } else { Vec::new() };
        if k < n {
            faces.push((level_x[k], exposed(clip(Op::Difference, &after, std::slice::from_ref(&before))?)));
        }
        if k > 0 {
            faces.push((level_x[k], exposed(clip(Op::Difference, &before, std::slice::from_ref(&after))?)));
        }
    }
    // every corner of every face and every band splits the outline sides it lies on
    let mut all: Vec<&Multi> = faces.iter().map(|f| &f.1).collect();
    for b in &bands {
        all.push(&b.region);
    }
    let corners = corner_list(&all);
    let split = |ring: &[P2]| split_ring_sections(ring, &corners);
    let mut tris: Vec<f64> = Vec::new();
    for (x, polys) in &faces {
        for poly in polys {
            let (data, holes) = flat_poly(poly, &split);
            if data.len() < 6 {
                continue;
            }
            for k in earcut(&data, &holes, 2) {
                tris.extend_from_slice(&[*x, data[2 * k], data[2 * k + 1]]);
            }
        }
    }
    for i in 0..n {
        let (xl, xh) = (level_x[i], level_x[i + 1]);
        for poly in &bands[i].region {
            for ring in poly {
                let pts = split(ring);
                for j in 0..pts.len() {
                    let a = pts[j];
                    let b = pts[(j + 1) % pts.len()];
                    tris.extend_from_slice(&[xl, a[0], a[1], xl, b[0], b[1], xh, b[0], b[1], xl, a[0], a[1], xh, b[0], b[1], xh, a[0], a[1]]);
                }
            }
        }
    }
    Ok(tris)
}

fn across_range(chunk: &[f64]) -> (f64, f64) {
    let mut lo = f64::INFINITY;
    let mut hi = f64::NEG_INFINITY;
    for i in (1..chunk.len()).step_by(3) {
        lo = js::min(lo, chunk[i]);
        hi = js::max(hi, chunk[i]);
    }
    (lo, hi)
}

fn open_ends(chunk: &[f64], x0: f64, x1: f64) -> (bool, bool) {
    let mut lo = f64::INFINITY;
    let mut hi = f64::NEG_INFINITY;
    for i in (0..chunk.len()).step_by(3) {
        lo = js::min(lo, chunk[i]);
        hi = js::max(hi, chunk[i]);
    }
    ((lo - x0).abs() <= WELD, (hi - x1).abs() <= WELD)
}

fn cut_sections(chunk: &[f64], x0: f64, x1: f64, o: Opening) -> R<Res> {
    let mut bands = match sections_of(chunk, &[o.a0, o.a1])? {
        Some(b) => b,
        None => return Ok(Res::Fail),
    };
    if bands.is_empty() {
        return Ok(Res::Same);
    }
    let (zlo, zhi) = z_range(chunk);
    let (clo, chi) = across_range(chunk);
    let cut = rect(
        clo - BEYOND,
        chi + BEYOND,
        if o.z0 <= zlo + WELD { o.z0 - BEYOND } else { o.z0 },
        if o.z1 >= zhi - WELD { o.z1 + BEYOND } else { o.z1 },
    );
    let mut changed = false;
    for b in bands.iter_mut() {
        if !(b.zl >= o.a0 - WELD && b.zh <= o.a1 + WELD) {
            continue;
        }
        if !clip(Op::Intersection, &b.region, std::slice::from_ref(&cut))?.is_empty() {
            changed = true;
        }
        b.region = clip(Op::Difference, &b.region, std::slice::from_ref(&cut))?;
    }
    if !changed {
        return Ok(Res::Same);
    }
    let (open_start, open_end) = open_ends(chunk, x0, x1);
    Ok(Res::Done(rebuild_sections(&bands, open_start, open_end)?))
}

fn fill_sections(chunk: &[f64], x0: f64, x1: f64, o: Opening) -> R<Res> {
    let (xl, xr) = (o.a0 - STRIP, o.a1 + STRIP);
    let mut bands = match sections_of(chunk, &[xl, xr, o.a0, o.a1])? {
        Some(b) => b,
        None => return Ok(Res::Fail),
    };
    if bands.is_empty() {
        return Ok(Res::Same);
    }
    let levels = levels_of(chunk);
    let z0 = snap_to(&levels, o.z0);
    let z1 = snap_to(&levels, o.z1);
    if !(z1 > z0) {
        refuse("the opening has no height");
        return Ok(Res::Fail);
    }
    let over = rect(-1e7, 1e7, z0 - STRIP, z1 + STRIP);
    let side = |x: f64| -> R<Option<Multi>> {
        match section_at(chunk, x)? {
            Some(m) => Ok(Some(clip(Op::Intersection, &m, std::slice::from_ref(&over))?)),
            None => Ok(None),
        }
    };
    let (l, r) = match (side(xl - 1.0)?, side(xr + 1.0)?) {
        (Some(l), Some(r)) => (l, r),
        _ => return Ok(Res::Fail),
    };
    let mut from = xl;
    let mut to = xr;
    let plug: Multi = if !l.is_empty() && !r.is_empty() {
        if area_of(&clip(Op::Xor, &l, std::slice::from_ref(&r))?) > 1e-3 * js::max(area_of(&l), area_of(&r)) + SAME_AREA {
            refuse("the wall differs on the two sides of the opening");
            return Ok(Res::Fail);
        }
        l
    } else if !l.is_empty() {
        to = o.a1;
        l
    } else if !r.is_empty() {
        from = o.a0;
        r
    } else {
        Vec::new()
    };
    for b in bands.iter_mut() {
        if !(b.zl >= from - WELD && b.zh <= to + WELD) {
            continue;
        }
        let cleared = clip(Op::Difference, &b.region, std::slice::from_ref(&over))?;
        b.region = if !plug.is_empty() { clip(Op::Union, &cleared, std::slice::from_ref(&plug))? } else { cleared };
    }
    let (open_start, open_end) = open_ends(chunk, x0, x1);
    Ok(Res::Done(rebuild_sections(&bands, open_start, open_end)?))
}

/// The opening cut out of the solid: the chunk around it rebuilt, the rest kept (cutOpening).
pub fn cut_opening(tris: &[f64], f: Frame, o: Opening) -> Option<CutSolid> {
    refuse("");
    match cut_chunk(tris, f, o) {
        Ok(v) => v,
        Err(e) => {
            refuse(if e.starts_with("too many") { TOO_MANY_FACES } else { TOO_FINE });
            None
        }
    }
}

fn cut_chunk(tris: &[f64], f: Frame, o: Opening) -> R<Option<CutSolid>> {
    let loc = to_local(tris, f);
    let (x0, x1) = chunk_bounds(&loc, o);
    let (outside, chunk) = split_along(&loc, x0, x1);
    if chunk.is_empty() {
        return Ok(Some(unchanged(tris)));
    }
    for margin in UP_MARGINS {
        // first the piece local in height too, level by level
        let (zl, zh) = up_bounds(&chunk, o.z0, o.z1, margin);
        let (beyond, piece) = split_up(&chunk, zl, zh);
        if piece.is_empty() || !is_upright(&piece) {
            continue;
        }
        match cut_up(&piece, x0, x1, zl, zh, o)? {
            Res::Same => return Ok(Some(unchanged(tris))),
            Res::Done(v) => {
                let mut local = outside.clone();
                local.extend_from_slice(&beyond);
                local.extend_from_slice(&v);
                return Ok(Some(finish_whole(&local, f)));
            }
            Res::Fail => break,
        }
    }
    if !is_prisms(&chunk) {
        // its faces lean across the wall (a top bevelled under a roof): taken as sections along the wall instead
        if !is_sections(&chunk) {
            refuse("the wall there has faces that lean both along it and across it");
            return Ok(None);
        }
        return match cut_sections(&chunk, x0, x1, o)? {
            Res::Same => Ok(Some(unchanged(tris))),
            Res::Done(v) => {
                let mut local = outside.clone();
                local.extend_from_slice(&v);
                Ok(Some(finish_whole(&local, f)))
            }
            Res::Fail => Ok(None),
        };
    }
    let mut bands = match bands_across(&chunk, x0, x1, &[], true)? {
        Some(b) => b,
        None => return Ok(None),
    };
    if bands.is_empty() {
        return Ok(Some(unchanged(tris)));
    }
    let (zlo, zhi) = z_range(&chunk);
    let cut = rect(
        o.a0,
        o.a1,
        if o.z0 <= zlo + WELD { o.z0 - BEYOND } else { o.z0 },
        if o.z1 >= zhi - WELD { o.z1 + BEYOND } else { o.z1 },
    );
    let mut changed = false;
    for b in bands.iter_mut() {
        if !clip(Op::Intersection, &b.region, std::slice::from_ref(&cut))?.is_empty() {
            changed = true;
        }
        b.region = clip(Op::Difference, &b.region, std::slice::from_ref(&cut))?;
    }
    if !changed {
        return Ok(Some(unchanged(tris)));
    }
    if bands.iter().all(|b| b.region.is_empty()) {
        refuse("nothing of the wall would be left there");
        return Ok(None);
    }
    let mut local = outside.clone();
    local.extend_from_slice(&rebuild_across(&bands, x0, x1, false, false)?);
    Ok(Some(finish_whole(&local, f)))
}

/// The opening filled back in with the solid as it runs just outside it (fillOpening).
pub fn fill_opening(tris: &[f64], f: Frame, o: Opening) -> Option<CutSolid> {
    refuse("");
    match fill_chunk(tris, f, o) {
        Ok(v) => v,
        Err(e) => {
            refuse(if e.starts_with("too many") { TOO_MANY_FACES } else { TOO_FINE });
            None
        }
    }
}

fn fill_chunk(tris: &[f64], f: Frame, o: Opening) -> R<Option<CutSolid>> {
    let loc = to_local(tris, f);
    let (x0, x1) = chunk_bounds(&loc, o);
    let (outside, chunk) = split_along(&loc, x0, x1);
    if chunk.is_empty() {
        return Ok(Some(unchanged(tris)));
    }
    {
        let all = levels_of(&chunk);
        let (z0, z1) = (snap_to(&all, o.z0), snap_to(&all, o.z1));
        let margins: &[f64] = if z1 > z0 { &UP_MARGINS } else { &[] };
        for &margin in margins {
            let (zl, zh) = up_bounds(&chunk, z0, z1, margin);
            let (beyond, piece) = split_up(&chunk, zl, zh);
            if piece.is_empty() || !is_upright(&piece) {
                continue;
            }
            match fill_up(&piece, x0, x1, zl, zh, o, z0, z1)? {
                Res::Same => return Ok(Some(unchanged(tris))),
                Res::Done(v) => {
                    let mut local = outside.clone();
                    local.extend_from_slice(&beyond);
                    local.extend_from_slice(&v);
                    return Ok(Some(finish_whole(&local, f)));
                }
                Res::Fail => break,
            }
        }
    }
    if !is_prisms(&chunk) {
        if !is_sections(&chunk) {
            refuse("the wall there has faces that lean both along it and across it");
            return Ok(None);
        }
        return match fill_sections(&chunk, x0, x1, o)? {
            Res::Same => Ok(Some(unchanged(tris))),
            Res::Done(v) => {
                let mut local = outside.clone();
                local.extend_from_slice(&v);
                Ok(Some(finish_whole(&local, f)))
            }
            Res::Fail => Ok(None),
        };
    }
    let mut bands = match bands_across(&chunk, x0, x1, &[], true)? {
        Some(b) => b,
        None => return Ok(None),
    };
    if bands.is_empty() {
        return Ok(Some(unchanged(tris)));
    }
    let levels = levels_of(&chunk);
    let z0 = snap_to(&levels, o.z0);
    let z1 = snap_to(&levels, o.z1);
    if !(z1 > z0) {
        refuse("the opening has no height");
        return Ok(None);
    }
    let (zlo, zhi) = (z0 - STRIP, z1 + STRIP);
    let strip = rect(o.a0 - STRIP, o.a1 + STRIP, zlo, zhi);
    let (xl, xr) = (o.a0 - STRIP - 1.0, o.a1 + STRIP + 1.0);
    let within = |iv: Vec<(f64, f64)>| -> Vec<(f64, f64)> {
        iv.into_iter().map(|(a, b)| (js::max(a, zlo), js::min(b, zhi))).filter(|(a, b)| b > a).collect()
    };
    for b in bands.iter_mut() {
        let l = within(across_at(&b.region, xl));
        let r = within(across_at(&b.region, xr));
        let mut region = clip(Op::Difference, &b.region, std::slice::from_ref(&strip))?;
        if !l.is_empty() && !r.is_empty() {
            if l.len() != r.len() {
                refuse("the wall differs on the two sides of the opening");
                return Ok(None);
            }
            let quads: Vec<Multi> = l
                .iter()
                .enumerate()
                .map(|(i, lv)| vec![vec![vec![[xl, lv.0], [xr, r[i].0], [xr, r[i].1], [xl, lv.1]]]])
                .collect();
            region = clip(Op::Union, &region, &quads)?;
        } else if !l.is_empty() {
            // the solid ends at the opening on the right: carry the left side across to its far jamb
            let rs: Vec<Multi> = l.iter().map(|&(a, c)| rect(xl, o.a1, a, c)).collect();
            region = clip(Op::Union, &region, &rs)?;
        } else if !r.is_empty() {
            let rs: Vec<Multi> = r.iter().map(|&(a, c)| rect(o.a0, xr, a, c)).collect();
            region = clip(Op::Union, &region, &rs)?;
        }
        b.region = region;
    }
    let mut local = outside.clone();
    local.extend_from_slice(&rebuild_across(&bands, x0, x1, false, false)?);
    Ok(Some(finish_whole(&local, f)))
}
