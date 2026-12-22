//! write.ts's writeNode geometry, step for step: a node's triangles joined into faces (healed where a corner lies on an
//! edge, outlined, the outline's loops, the corners of a line taken out), the corners welded and numbered as the
//! TypeScript numbers them, the edges between faces less than 20° apart softened, and each textured face's three
//! pins, as the TypeScript gives them to openskp. The node goes in flat and the faces, corners and edge flags come
//! back flat; write.ts's emitRouted feeds openskp from them, and its TypeScript writeNode is the same, to the bit.
//!
//! Storage: every structure that lives for the whole node is flat. The corners are one list with a hash table of
//! their ids (sized from the input, grown past half full); the edges are one open-addressed table of (corner, corner)
//! keys; a face is a row of arrays (piece, normal, uv set, its loops and triangles as ranges into one list each); the
//! (u, v) of the textured faces are one table keyed by (set, corner). Per-run maps (an outline's, one run's) are local
//! and freed when the run is written.
//!
//! Input (an object): `pieces` (Nums, 13 numbers a piece: draws, faceCount, faceStart, triOff, triLen, uvOff, uvLen,
//! textured, material, tile, tag, lineOff, lineLen, with -1 for an absent face list, uv, tag or line), `tri` (Float64s
//! of every piece's triangles, 9 numbers each), `uv` (Float64s of the uvs of the pieces that have them, 6 each),
//! `faces` (Float64s of every mesh face's corners, 3 numbers each), `faceUv` (Float64s of the mesh faces' uvs),
//! `faceMeta` (Float64s, 4 numbers a face: corners offset, corners length, uv offset, uv length, -1 for absent), `lines`
//! (Float64s of the pieces' lines, 3 numbers a point). Byte views are read where they lie (see fast.rs's Vals).
//!
//! Output (an object): `pts` (Float64s, the corners in inches, 3 each: TypeScript's corner.point), `soft` and `inby`
//! (Bytes, one per edge: softened, and used by a face's loop), `faces` (U32s, each face: piece, its loops (count, then
//! each: length, corners, the edge ids after each corner), its triangles (count, then each: 3 corners, the ids of its
//! three edges), and when its piece is textured, 3 corners for each pin set: the face's, then each of its triangles'),
//! `pins` (Float64s: the (u, v) of those pin sets, 6 each, in the same order), `lines` (U32s: each polyline, its count
//! then its corners).

use rodeo_format::{js, Obj, Value};
use crate::fast::{take_f64s, take_vals, FxMap, FxSet, Vals};
use std::collections::HashSet;

type V3 = [f64; 3];

/** millimetres in an inch (write.ts's MM_PER_INCH) */
const MM_PER_INCH: f64 = 25.4;
/** how far a corner may lie off the plane of a face it is joined into, in mm */
const PLANE_TOL: f64 = 1e-5;
/** how far apart two (u, v) may be, over their size, and still be the same place on an image */
const UV_TOL: f64 = 1e-6;
/** a triangle's doubled area below this (mm²) draws nothing */
const SLIVER: f64 = 1e-6;
/** corners are welded at this many steps a millimetre */
const WELD: f64 = 1e5;
/** how far off an edge a corner may lie and still split it (mm) */
const ON_EDGE: f64 = 1e-4;
/** no face, no set, no corner, no key: the value of a slot nothing is in */
const NO_SET: u32 = u32::MAX;
const NO_KEY: u64 = u64::MAX;

fn sub(a: V3, b: V3) -> V3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
fn dot(a: V3, b: V3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
fn cross(a: V3, b: V3) -> V3 {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}
/** write.ts's `length`: Math.hypot of the three */
fn length(a: V3) -> f64 {
    js::hypot3(a[0], a[1], a[2])
}

/** A key a number makes in a Map or in `${Math.round(x)}` text: NaN is one key, -0 is 0. */
fn key_bits(v: f64) -> u64 {
    if v.is_nan() {
        f64::NAN.to_bits()
    } else if v == 0.0 {
        0
    } else {
        v.to_bits()
    }
}

/** A corner's welded key: its place in steps of 1e-5 mm, as bits */
fn weld_key(x: f64, y: f64, z: f64) -> [u64; 3] {
    [key_bits(js::round(x * WELD)), key_bits(js::round(y * WELD)), key_bits(js::round(z * WELD))]
}

/** A hash of a welded key, spread over the bits (the table's slot is its low bits) */
fn mix3(k: &[u64; 3]) -> u64 {
    let mut h = k[0].wrapping_mul(0x9E37_79B9_7F4A_7C15) ^ k[1].rotate_left(21).wrapping_mul(0xC2B2_AE3D_27D4_EB4F) ^ k[2].rotate_left(42).wrapping_mul(0x1656_67B1_9E37_79F9);
    h ^= h >> 31;
    h = h.wrapping_mul(0xBF58_476D_1CE4_E5B9);
    h ^ (h >> 29)
}

/** The hash of a u64 key pair (an edge or a loop's corner pair) */
fn mix1(key: u64) -> u64 {
    let h = key.wrapping_mul(0x9E37_79B9_7F4A_7C15);
    h ^ (h >> 32)
}

/** An open-addressed table from a u64 key to a u32 value: keys are (corner, corner) pairs packed in a u64 (never the empty
 * key), in one list each, sized from the input and grown past three quarters full */
struct PairTable {
    keys: Vec<u64>,
    vals: Vec<u32>,
    len: usize,
}

impl PairTable {
    fn with_hint(n: usize) -> PairTable {
        let cap = ((n * 4) / 3 + 16).next_power_of_two();
        PairTable { keys: vec![NO_KEY; cap], vals: vec![0; cap], len: 0 }
    }

    /** the slot `key` is in, or the empty slot it would go in */
    fn probe(&self, key: u64) -> usize {
        let mask = self.keys.len() - 1;
        let mut i = mix1(key) as usize & mask;
        while self.keys[i] != key && self.keys[i] != NO_KEY {
            i = (i + 1) & mask;
        }
        i
    }

    fn get(&self, key: u64) -> Option<u32> {
        let i = self.probe(key);
        (self.keys[i] == key).then(|| self.vals[i])
    }

    /** the slot of `key`, made with the value `init` gives when it is not there yet: (slot, whether it was made) */
    fn entry(&mut self, key: u64, init: impl FnOnce() -> u32) -> (usize, bool) {
        let i = self.probe(key);
        if self.keys[i] == key {
            return (i, false);
        }
        self.keys[i] = key;
        self.vals[i] = init();
        self.len += 1;
        if self.len * 4 > self.keys.len() * 3 {
            self.grow();
            return (self.probe(key), true);
        }
        (i, true)
    }

    fn grow(&mut self) {
        let cap = self.keys.len() * 2;
        let old_keys = std::mem::replace(&mut self.keys, vec![NO_KEY; cap]);
        let old_vals = std::mem::replace(&mut self.vals, vec![0; cap]);
        for (k, v) in old_keys.into_iter().zip(old_vals) {
            if k != NO_KEY {
                let i = self.probe(k);
                self.keys[i] = k;
                self.vals[i] = v;
            }
        }
    }
}

/** A key of an edge: its two corners, the smaller first (write.ts's edgeKey) */
fn edge_key(a: u32, b: u32) -> u64 {
    let (x, y) = if a < b { (a, b) } else { (b, a) };
    ((x as u64) << 32) | y as u64
}

/** One node's corners, welded: their place in mm, numbered in the order the TypeScript numbers them. Their ids are in
 * one table, slots of corner numbers, sized from the input's corner count (a corner's key is recomputed from its place). */
struct Corners {
    at: Vec<V3>,
    slots: Vec<u32>,
}

impl Corners {
    fn with_hint(n: usize) -> Corners {
        Corners { at: Vec::new(), slots: vec![NO_SET; (n / 4 + 16).next_power_of_two()] }
    }

    fn id(&mut self, x: f64, y: f64, z: f64) -> u32 {
        let key = weld_key(x, y, z);
        let mut i = mix3(&key) as usize & (self.slots.len() - 1);
        loop {
            let k = self.slots[i];
            if k == NO_SET {
                break;
            }
            let p = self.at[k as usize];
            if weld_key(p[0], p[1], p[2]) == key {
                return k;
            }
            i = (i + 1) & (self.slots.len() - 1);
        }
        let k = self.at.len() as u32;
        self.at.push([x, y, z]);
        self.slots[i] = k;
        if self.at.len() * 2 > self.slots.len() {
            self.grow();
        }
        k
    }

    fn grow(&mut self) {
        let cap = self.slots.len() * 2;
        self.slots = vec![NO_SET; cap];
        for k in 0..self.at.len() {
            let p = self.at[k];
            let mut i = mix3(&weld_key(p[0], p[1], p[2])) as usize & (cap - 1);
            while self.slots[i] != NO_SET {
                i = (i + 1) & (cap - 1);
            }
            self.slots[i] = k as u32;
        }
    }

    /** a corner in inches, as write.ts's Corners.point gives it */
    fn point(&self, k: u32) -> V3 {
        let p = self.at[k as usize];
        [p[0] / MM_PER_INCH, p[1] / MM_PER_INCH, p[2] / MM_PER_INCH]
    }
}

/** A loop's normal times twice its area (Newell's). */
fn newell(c: &Corners, lp: &[u32]) -> V3 {
    let mut n: V3 = [0.0, 0.0, 0.0];
    for i in 0..lp.len() {
        let a = c.at[lp[i] as usize];
        let b = c.at[lp[(i + 1) % lp.len()] as usize];
        n[0] += (a[1] - b[1]) * (a[2] + b[2]);
        n[1] += (a[2] - b[2]) * (a[0] + b[0]);
        n[2] += (a[0] - b[0]) * (a[1] + b[1]);
    }
    n
}

/** The (u, v) of every corner of every face's image, one set a face (or a run of triangles) has: a table keyed by set
 * and corner, so a set is a few entries and nothing per face is allocated */
#[derive(Default)]
struct UvStore {
    map: FxMap<u64, [f64; 2]>,
    sets: u32,
}

impl UvStore {
    fn new_set(&mut self) -> u32 {
        self.sets += 1;
        self.sets - 1
    }
    fn key(set: u32, k: u32) -> u64 {
        ((set as u64) << 32) | k as u64
    }
    fn get(&self, set: u32, k: u32) -> Option<&[f64; 2]> {
        self.map.get(&Self::key(set, k))
    }
    fn insert(&mut self, set: u32, k: u32, w: [f64; 2]) {
        self.map.insert(Self::key(set, k), w);
    }
}

/** The faces to write, as rows of arrays: a face's loops are `loop_n` entries of `loops` from `loop_first`, each loop a
 * (start, length) in `corners`; its triangles are `tri_n` entries of `tris` from `tri_first`. */
#[derive(Default)]
struct Faces {
    piece: Vec<u32>,
    normal: Vec<V3>,
    set: Vec<u32>,
    loop_first: Vec<u32>,
    loop_n: Vec<u32>,
    tri_first: Vec<u32>,
    tri_n: Vec<u32>,
    loops: Vec<(u32, u32)>,
    corners: Vec<u32>,
    tris: Vec<[u32; 3]>,
}

impl Faces {
    fn len(&self) -> usize {
        self.piece.len()
    }

    /** a face, its loops and triangles to come after it (pushed one face at a time) */
    fn open(&mut self, piece: usize, normal: V3, set: u32) {
        self.piece.push(piece as u32);
        self.normal.push(normal);
        self.set.push(set);
        self.loop_first.push(self.loops.len() as u32);
        self.loop_n.push(0);
        self.tri_first.push(self.tris.len() as u32);
        self.tri_n.push(0);
    }

    fn loop_of(&mut self, lp: &[u32]) {
        let start = self.corners.len() as u32;
        self.corners.extend_from_slice(lp);
        self.loops.push((start, lp.len() as u32));
        *self.loop_n.last_mut().expect("a face is open") += 1;
    }

    fn tri_of(&mut self, t: [u32; 3]) {
        self.tris.push(t);
        *self.tri_n.last_mut().expect("a face is open") += 1;
    }
}

/** A triangle with (u, v) at each corner when its piece is textured by its own map: `uv` is its entry in the piece's
 *  pool of (u, v) triples (NO_UV for none), so a triangle is 16 bytes where the triples were 72 */
#[derive(Clone, Copy)]
struct Tri {
    k: [u32; 3],
    uv: u32,
}

/** A triangle's `uv` when it has none */
const NO_UV: u32 = u32::MAX;

/** The (u, v) triple of a triangle in its piece's pool, if it has one */
fn uv_of(pool: &[[[f64; 2]; 3]], t: &Tri) -> Option<[[f64; 2]; 3]> {
    if t.uv == NO_UV {
        None
    } else {
        Some(pool[t.uv as usize])
    }
}

fn near(a: [f64; 2], b: [f64; 2]) -> bool {
    (a[0] - b[0]).abs() <= UV_TOL * js::max(1.0, b[0].abs()) && (a[1] - b[1]).abs() <= UV_TOL * js::max(1.0, b[1].abs())
}

/** A window on a list of doubles: `len` of them from `off` (a JavaScript undefined past its end, in arithmetic) */
#[derive(Clone, Copy)]
struct View<'a> {
    v: &'a Vals,
    off: usize,
    len: usize,
}

impl View<'_> {
    fn at(&self, i: usize) -> f64 {
        self.v.at(self.off + i)
    }
    fn at_or_nan(&self, i: usize) -> f64 {
        if i < self.len {
            self.at(i)
        } else {
            f64::NAN
        }
    }
}

/** The flat mapping of a plane through three corners, which gives each its (u, v). */
struct PlaneMap {
    o: V3,
    x: V3,
    y: V3,
    w0: [f64; 2],
    au: f64,
    bu: f64,
    av: f64,
    bv: f64,
}

impl PlaneMap {
    fn apply(&self, p: V3) -> [f64; 2] {
        let e = sub(p, self.o);
        let px = dot(e, self.x);
        let py = dot(e, self.y);
        [self.w0[0] + self.au * px + self.bu * py, self.w0[1] + self.av * px + self.bv * py]
    }
}

fn plane_map(c: &Corners, t: [u32; 3], uv: &UvStore, set: u32, normal: V3) -> Option<PlaneMap> {
    let o = c.at[t[0] as usize];
    let e1 = sub(c.at[t[1] as usize], o);
    let l1 = length(e1);
    if !(l1 > 0.0) {
        return None;
    }
    let x: V3 = [e1[0] / l1, e1[1] / l1, e1[2] / l1];
    let y = cross(normal, x);
    let q1 = [dot(e1, x), dot(e1, y)];
    let e2 = sub(c.at[t[2] as usize], o);
    let q2 = [dot(e2, x), dot(e2, y)];
    let det = q1[0] * q2[1] - q2[0] * q1[1];
    if det.abs() < 1e-12 {
        return None;
    }
    let w0 = *uv.get(set, t[0])?;
    let w1 = *uv.get(set, t[1])?;
    let w2 = *uv.get(set, t[2])?;
    let du = [w1[0] - w0[0], w2[0] - w0[0]];
    let dv = [w1[1] - w0[1], w2[1] - w0[1]];
    let au = (du[0] * q2[1] - du[1] * q1[1]) / det;
    let bu = (du[1] * q1[0] - du[0] * q2[0]) / det;
    let av = (dv[0] * q2[1] - dv[1] * q1[1]) / det;
    let bv = (dv[1] * q1[0] - dv[0] * q2[0]) / det;
    Some(PlaneMap { o, x, y, w0, au, bu, av, bv })
}

/** Whether (u, v) at `ks` lie on the face as one flat mapping does. */
fn affine(c: &Corners, ks: &[u32], uv: &UvStore, set: u32, normal: V3) -> bool {
    match plane_map(c, [ks[0], ks[1], ks[2]], uv, set, normal) {
        None => false,
        Some(map) => ks.iter().all(|&k| near(map.apply(c.at[k as usize]), *uv.get(set, k).unwrap_or(&[f64::NAN; 2]))),
    }
}

/** A mesh's fan of triangles from its first corner, each one a face (those with no area, or a repeated corner, not) */
fn fan(c: &Corners, f: &mut Faces, piece: usize, set: u32, ks: &[u32]) {
    for i in 1..ks.len().saturating_sub(1) {
        let t = [ks[0], ks[i], ks[i + 1]];
        let n = newell(c, &t);
        let len = length(n);
        if t[0] != t[1] && t[1] != t[2] && t[0] != t[2] && len > SLIVER {
            f.open(piece, [n[0] / len, n[1] / len, n[2] / len], set);
            f.loop_of(&t);
            f.tri_of(t);
        }
    }
}

/** A mesh's face as a face, or its fan of triangles where its corners don't lie flat or its image isn't laid flat on it. */
fn mesh_face(c: &mut Corners, f: &mut Faces, uv: &mut UvStore, piece: usize, corners: View, uvs: Option<View>, textured: bool) {
    // the face's (u, v) are its own set, when it is textured and has them
    let set = if textured && uvs.is_some() { uv.new_set() } else { NO_SET };
    let mut ks: Vec<u32> = Vec::new();
    let mut i = 0;
    while i + 2 < corners.len {
        let k = c.id(corners.at(i), corners.at(i + 1), corners.at(i + 2));
        if ks.last() != Some(&k) {
            ks.push(k);
            if let (Some(u), true) = (uvs, set != NO_SET) {
                // (2 * i) / 3 in write.ts: two numbers a corner
                let j = 2 * (i / 3);
                uv.insert(set, k, [u.at_or_nan(j), u.at_or_nan(j + 1)]);
            }
        }
        i += 3;
    }
    if ks.len() > 1 && ks[0] == ks[ks.len() - 1] {
        ks.pop();
    }
    if ks.len() < 3 {
        return;
    }
    let n = newell(c, &ks);
    let len = length(n);
    let distinct = {
        let set: HashSet<u32> = ks.iter().copied().collect();
        set.len() == ks.len()
    };
    if len <= SLIVER || !distinct {
        return fan(c, f, piece, set, &ks);
    }
    let normal: V3 = [n[0] / len, n[1] / len, n[2] / len];
    let d = dot(normal, c.at[ks[0] as usize]);
    let off_plane = ks.iter().any(|&k| (dot(normal, c.at[k as usize]) - d).abs() > PLANE_TOL);
    if off_plane || (set != NO_SET && !affine(c, &ks, uv, set, normal)) {
        return fan(c, f, piece, set, &ks);
    }
    f.open(piece, normal, set);
    f.loop_of(&ks);
    for i in 1..ks.len() - 1 {
        f.tri_of([ks[0], ks[i], ks[i + 1]]);
    }
}

/** Triangles split where a corner of another lies along one of their edges, so neighbours share whole edges. */
fn healed(c: &Corners, tris: &[Tri], pool: &mut Vec<[[f64; 2]; 3]>) -> Option<Vec<Tri>> {
    // how many triangles each edge is in
    let mut uses = PairTable::with_hint(tris.len() * 3);
    for t in tris {
        for q in 0..3 {
            let (slot, _) = uses.entry(edge_key(t.k[q], t.k[(q + 1) % 3]), || 0);
            uses.vals[slot] += 1;
        }
    }
    // the lone corners, in the order a Set takes them
    let mut lone: Vec<u32> = Vec::new();
    let mut seen = vec![false; c.at.len()];
    for t in tris {
        for q in 0..3 {
            if uses.get(edge_key(t.k[q], t.k[(q + 1) % 3])) == Some(1) {
                for k in [t.k[q], t.k[(q + 1) % 3]] {
                    if !seen[k as usize] {
                        seen[k as usize] = true;
                        lone.push(k);
                    }
                }
            }
        }
    }
    if lone.is_empty() {
        return None;
    }
    // the candidates by x (a stable sort, as the TypeScript's)
    let mut by_x = lone;
    js::sort_by(&mut by_x, |&a, &b| c.at[a as usize][0] - c.at[b as usize][0]);
    let xs: Vec<f64> = by_x.iter().map(|&k| c.at[k as usize][0]).collect();
    let from = |x: f64| -> usize {
        let (mut lo, mut hi) = (0usize, xs.len());
        while lo < hi {
            let mid = (lo + hi) >> 1;
            if xs[mid] < x {
                lo = mid + 1;
            } else {
                hi = mid;
            }
        }
        lo
    };
    let mut out: Vec<Tri> = Vec::new();
    // the stack is the input's triangles last to first, with the splits pushed on top (as a Vec popped from its end): the
    // input is read in place, and only the splits are held
    let mut todo: Vec<Tri> = Vec::new();
    let mut next = tris.len();
    while let Some(t) = todo.pop().or_else(|| {
        next = next.checked_sub(1)?;
        Some(tris[next])
    }) {
        let mut split = false;
        let tuv = uv_of(pool, &t);
        for q in 0..3 {
            if split {
                break;
            }
            let a = t.k[q];
            let b = t.k[(q + 1) % 3];
            // an edge made by a split here, or shared, holds none
            // (an edge a split made is in no count: undefined in the TypeScript, which is not 1)
            if uses.get(edge_key(a, b)) != Some(1) {
                continue;
            }
            let pa = c.at[a as usize];
            let pb = c.at[b as usize];
            let ab = sub(pb, pa);
            let span = dot(ab, ab);
            if !(span > 0.0) {
                continue;
            }
            let lo_x = js::min(pa[0], pb[0]) - ON_EDGE;
            let hi_x = js::max(pa[0], pb[0]) + ON_EDGE;
            let mut on: Vec<(f64, u32)> = Vec::new();
            let mut i = from(lo_x);
            while i < by_x.len() && xs[i] <= hi_x {
                let k = by_x[i];
                i += 1;
                if k == a || k == b {
                    continue;
                }
                let ak = sub(c.at[k as usize], pa);
                let s = dot(ak, ab) / span;
                if s <= 1e-9 || s >= 1.0 - 1e-9 {
                    continue;
                }
                if length(sub(ak, [ab[0] * s, ab[1] * s, ab[2] * s])) <= ON_EDGE {
                    on.push((s, k));
                }
            }
            if on.is_empty() {
                continue;
            }
            js::sort_by(&mut on, |x, y| x.0 - y.0);
            // a fan from the opposite corner over the edge's pieces, each turning the triangle's way
            let o = t.k[(q + 2) % 3];
            let lerp = |s: f64| -> [f64; 2] {
                let uv = tuv.expect("a healed triangle has uvs when its piece is textured");
                let [ua, va] = uv[q];
                let [ub, vb] = uv[(q + 1) % 3];
                [ua + (ub - ua) * s, va + (vb - va) * s]
            };
            let mut run: Vec<(f64, u32)> = Vec::with_capacity(on.len() + 2);
            run.push((0.0, a));
            run.extend(on.iter().copied());
            run.push((1.0, b));
            for w in 0..run.len() - 1 {
                let (s0, k0) = run[w];
                let (s1, k1) = run[w + 1];
                let uv = match tuv {
                    Some(u) => {
                        pool.push([lerp(s0), lerp(s1), u[(q + 2) % 3]]);
                        (pool.len() - 1) as u32
                    }
                    None => NO_UV,
                };
                todo.push(Tri { k: [k0, k1, o], uv });
            }
            split = true;
        }
        if !split {
            out.push(t);
        }
    }
    Some(out)
}

/** The loops round a run of triangles: its outside first, then its holes; None when its edge touches itself. */
fn outline(c: &Corners, triangles: &[[u32; 3]], normal: V3) -> Option<Vec<Vec<u32>>> {
    let mut inside: FxSet<(u32, u32)> = FxSet::default();
    for t in triangles {
        for q in 0..3 {
            inside.insert((t[q], t[(q + 1) % 3]));
        }
    }
    // next, in the order its keys were first set (a Map's)
    let mut next: FxMap<u32, u32> = FxMap::default();
    let mut order: Vec<u32> = Vec::new();
    for t in triangles {
        for q in 0..3 {
            let a = t[q];
            let b = t[(q + 1) % 3];
            if inside.contains(&(b, a)) {
                continue;
            }
            // two boundary edges leaving one corner: the run touches itself there
            if next.contains_key(&a) {
                return None;
            }
            next.insert(a, b);
            order.push(a);
        }
    }
    let mut loops: Vec<Vec<u32>> = Vec::new();
    let mut done: FxSet<u32> = FxSet::default();
    for &start in &order {
        if done.contains(&start) {
            continue;
        }
        let mut lp: Vec<u32> = Vec::new();
        let mut k = Some(start);
        while let Some(kk) = k {
            if done.contains(&kk) {
                break;
            }
            done.insert(kk);
            lp.push(kk);
            k = next.get(&kk).copied();
        }
        if lp.len() < 3 || next.get(&lp[lp.len() - 1]) != Some(&start) {
            return None;
        }
        loops.push(lp);
    }
    let outside: Vec<usize> = (0..loops.len()).filter(|&i| dot(newell(c, &loops[i]), normal) > 0.0).collect();
    if outside.len() != 1 {
        return None;
    }
    let first = outside[0];
    let mut out = vec![loops[first].clone()];
    for (i, l) in loops.into_iter().enumerate() {
        if i != first {
            out.push(l);
        }
    }
    Some(out)
}

/** A run's edges' use: how many triangles of the run it is in, and the first two (the only ones asked for, when there are two) */
#[derive(Clone, Copy, Default)]
struct Two {
    count: u32,
    first: [u32; 2],
}

impl Two {
    fn push(&mut self, i: usize) {
        if let Some(slot) = self.first.get_mut(self.count as usize) {
            *slot = i as u32;
        }
        self.count += 1;
    }
}

/** Joins a piece's triangles into faces: each run of neighbours in the plane of the first, facing its way (and with
 * their (u, v) laid on its image as one), becomes a face of the loops round its edge. */
fn joined(c: &mut Corners, f: &mut Faces, uv: &mut UvStore, piece: usize, t: View, own_uv: Option<View>) {
    let mut pool: Vec<[[f64; 2]; 3]> = Vec::new();
    let mut given: Vec<Tri> = Vec::new();
    let mut i = 0;
    while i + 8 < t.len {
        let k = [c.id(t.at(i), t.at(i + 1), t.at(i + 2)), c.id(t.at(i + 3), t.at(i + 4), t.at(i + 5)), c.id(t.at(i + 6), t.at(i + 7), t.at(i + 8))];
        if k[0] != k[1] && k[1] != k[2] && k[0] != k[2] {
            let j = (i / 9) * 6;
            let uv3 = own_uv.map(|own| {
                let mut w = [[0.0; 2]; 3];
                for (q, slot) in w.iter_mut().enumerate() {
                    *slot = [own.at_or_nan(j + 2 * q), own.at_or_nan(j + 2 * q + 1)];
                }
                w
            });
            let uv = match uv3 {
                Some(w) => {
                    pool.push(w);
                    (pool.len() - 1) as u32
                }
                None => NO_UV,
            };
            given.push(Tri { k, uv });
        }
        i += 9;
    }
    // the triangles, with their normals (those with no area draw nothing)
    let mut tris: Vec<(Tri, V3)> = Vec::new();
    // the input's triangles are done with once they are healed: freed before the piece's own lists are made
    let healed_tris = match healed(c, &given, &mut pool) {
        Some(v) => {
            drop(given);
            v
        }
        None => given,
    };
    for tri in healed_tris {
        let n = cross(sub(c.at[tri.k[1] as usize], c.at[tri.k[0] as usize]), sub(c.at[tri.k[2] as usize], c.at[tri.k[0] as usize]));
        let len = length(n);
        if len > SLIVER {
            tris.push((tri, [n[0] / len, n[1] / len, n[2] / len]));
        }
    }
    // the triangles round each edge, in the order they come: a Two for each edge, by its slot in the table
    let mut at = PairTable::with_hint(tris.len() * 3);
    let mut twos: Vec<Two> = Vec::new();
    for (i, (tri, _)) in tris.iter().enumerate() {
        for q in 0..3 {
            let (slot, made) = at.entry(edge_key(tri.k[q], tri.k[(q + 1) % 3]), || twos.len() as u32);
            if made {
                twos.push(Two::default());
            }
            twos[at.vals[slot] as usize].push(i);
        }
    }
    let mut taken = vec![false; tris.len()];
    let mut run: Vec<usize> = Vec::new();
    for s in 0..tris.len() {
        if taken[s] {
            continue;
        }
        taken[s] = true;
        let (seed, normal) = tris[s];
        let d = dot(normal, c.at[seed.k[0] as usize]);
        let set = if own_uv.is_some() { uv.new_set() } else { NO_SET };
        if set != NO_SET {
            if let Some(w) = uv_of(&pool, &seed) {
                for q in 0..3 {
                    uv.insert(set, seed.k[q], w[q]);
                }
            }
        }
        let map = if set != NO_SET { plane_map(c, seed.k, uv, set, normal) } else { None };
        run.clear();
        run.push(s);
        let mut r = 0;
        while r < run.len() {
            let cur = tris[run[r]].0;
            for q in 0..3 {
                let a = cur.k[q];
                let b = cur.k[(q + 1) % 3];
                let list = twos[at.get(edge_key(a, b)).expect("an edge of a triangle is in the table") as usize];
                if list.count != 2 {
                    continue;
                }
                let o = if list.first[0] as usize == run[r] { list.first[1] } else { list.first[0] } as usize;
                if taken[o] {
                    continue;
                }
                let (other, other_normal) = tris[o];
                // the neighbour runs the shared edge the other way, so faces the same way round it
                let qa = other.k.iter().position(|&k| k == a).map(|x| x as i64).unwrap_or(-1);
                let idx = (qa + 2).rem_euclid(3) as usize;
                if other.k[idx] != b {
                    continue;
                }
                if dot(other_normal, normal) <= 0.0 || other.k.iter().any(|&k| (dot(normal, c.at[k as usize]) - d).abs() > PLANE_TOL) {
                    continue;
                }
                if set != NO_SET {
                    let Some(map) = &map else { continue };
                    let Some(ow) = uv_of(&pool, &other) else { continue };
                    let bad = (0..3).any(|i| {
                        let k = other.k[i];
                        !near(map.apply(c.at[k as usize]), ow[i]) || uv.get(set, k).is_some_and(|w| !near(*w, ow[i]))
                    });
                    if bad {
                        continue;
                    }
                }
                taken[o] = true;
                run.push(o);
                if set != NO_SET {
                    if let Some(ow) = uv_of(&pool, &other) {
                        for i in 0..3 {
                            uv.insert(set, other.k[i], ow[i]);
                        }
                    }
                }
            }
            r += 1;
        }
        let triangles: Vec<[u32; 3]> = run.iter().map(|&i| tris[i].0.k).collect();
        let loops = if run.len() > 1 { outline(c, &triangles, normal) } else { Some(vec![triangles[0].to_vec()]) };
        match loops {
            Some(loops) => {
                f.open(piece, normal, set);
                for lp in &loops {
                    f.loop_of(lp);
                }
                for t in triangles {
                    f.tri_of(t);
                }
            }
            None => {
                for tri in triangles {
                    f.open(piece, normal, set);
                    f.loop_of(&tri);
                    f.tri_of(tri);
                }
            }
        }
    }
}

/** Each face's corners that lie in a line between their neighbours and belong to no other face, taken out. The loops
 * are compacted in place: a loop's corners are written at or before where they were. */
fn simplify(c: &Corners, f: &mut Faces) {
    let mut uses = vec![0u32; c.at.len()];
    for &k in &f.corners {
        uses[k as usize] += 1;
    }
    let mut kept: Vec<u32> = Vec::new();
    let mut w = 0usize;
    for li in 0..f.loops.len() {
        let (start, len) = f.loops[li];
        let (start, len) = (start as usize, len as usize);
        kept.clear();
        kept.extend_from_slice(&f.corners[start..start + len]);
        let mut i = 0;
        while kept.len() > 3 && i < kept.len() {
            let k = kept[i];
            let n = kept.len();
            let a = c.at[kept[(i + n - 1) % n] as usize];
            let b = c.at[kept[(i + 1) % n] as usize];
            let ab = sub(b, a);
            let span = length(ab);
            let ak = sub(c.at[k as usize], a);
            let along = dot(ak, ab);
            if uses[k as usize] == 1 && span > 0.0 && length(cross(ab, ak)) / span < PLANE_TOL && along > 0.0 && along < span * span {
                kept.remove(i);
            } else {
                i += 1;
            }
        }
        f.corners[w..w + kept.len()].copy_from_slice(&kept);
        f.loops[li] = (w as u32, kept.len() as u32);
        w += kept.len();
    }
    f.corners.truncate(w);
}

/** A textured face's three pins, as write.ts's pins: the corner of each, and its (u, v): the face's own (u, v), else its
 * image projected along the face's main axis over the tile. */
fn pins(c: &Corners, lp: &[u32], uv: &UvStore, set: u32, normal: V3, tile: f64) -> ([u32; 3], [f64; 6]) {
    let (ax, ay, az) = (normal[0].abs(), normal[1].abs(), normal[2].abs());
    let (iu, iv) = if ax >= ay && ax >= az {
        (1, 2)
    } else if ay >= az {
        (0, 2)
    } else {
        (0, 1)
    };
    let uv_at = |k: u32| -> [f64; 2] {
        match if set != NO_SET { uv.get(set, k) } else { None } {
            Some(w) => *w,
            None => [c.at[k as usize][iu] / tile, c.at[k as usize][iv] / tile],
        }
    };
    let p0 = lp[0];
    let mut p1 = lp[1];
    for &k in lp {
        if length(sub(c.at[k as usize], c.at[p0 as usize])) > length(sub(c.at[p1 as usize], c.at[p0 as usize])) {
            p1 = k;
        }
    }
    let e = sub(c.at[p1 as usize], c.at[p0 as usize]);
    let mut p2 = lp[2];
    for &k in lp {
        if length(cross(e, sub(c.at[k as usize], c.at[p0 as usize]))) > length(cross(e, sub(c.at[p2 as usize], c.at[p0 as usize]))) {
            p2 = k;
        }
    }
    let mut out = [0.0; 6];
    for (i, k) in [p0, p1, p2].into_iter().enumerate() {
        let w = uv_at(k);
        out[2 * i] = w[0];
        out[2 * i + 1] = w[1];
    }
    ([p0, p1, p2], out)
}

/** write.ts's writeNode geometry for one node, as the output described in this file's header. */
pub fn write_node(mut input: Value) -> Value {
    // each list is taken out of the input (its bytes read where they lie, or a plain list), so a node's arrays are held once
    let tri = take_vals(&mut input, "tri");
    let meta = take_f64s(&mut input, "pieces");
    let uvs = take_vals(&mut input, "uv");
    let faces_in = take_vals(&mut input, "faces");
    let face_uv = take_vals(&mut input, "faceUv");
    let face_meta = take_vals(&mut input, "faceMeta");
    let lines_in = take_vals(&mut input, "lines");
    let pieces = meta.len() / 13;
    // every corner is given three numbers: the welded table is sized from how many there are
    let mut c = Corners::with_hint((tri.len() + faces_in.len() + lines_in.len()) / 3);
    let mut uv = UvStore::default();
    let mut f = Faces::default();

    // the faces, piece by piece, as writeNode joins them
    let mut mat: Vec<f64> = Vec::with_capacity(pieces);
    let mut tile_of: Vec<f64> = Vec::with_capacity(pieces);
    let mut textured_of: Vec<bool> = Vec::with_capacity(pieces);
    for p in 0..pieces {
        let m = &meta[p * 13..p * 13 + 13];
        mat.push(m[8]);
        tile_of.push(m[9]);
        textured_of.push(m[7] == 1.0);
        if m[0] != 1.0 {
            continue;
        }
        let textured = m[7] == 1.0;
        if m[1] >= 0.0 {
            for fi in 0..m[1] as usize {
                let base = (m[2] as usize + fi) * 4;
                let (co, cl) = (face_meta.at(base) as usize, face_meta.at(base + 1) as usize);
                let corners = View { v: &faces_in, off: co, len: cl };
                let uvs_of = if face_meta.at(base + 3) >= 0.0 {
                    let (uo, ul) = (face_meta.at(base + 2) as usize, face_meta.at(base + 3) as usize);
                    Some(View { v: &face_uv, off: uo, len: ul })
                } else {
                    None
                };
                mesh_face(&mut c, &mut f, &mut uv, p, corners, uvs_of, textured);
            }
        } else {
            let (to, tl) = (m[3] as usize, m[4] as usize);
            let uv_of = if textured && m[5] >= 0.0 {
                let (uo, ul) = (m[5] as usize, m[6] as usize);
                Some(View { v: &uvs, off: uo, len: ul })
            } else {
                None
            };
            joined(&mut c, &mut f, &mut uv, p, View { v: &tri, off: to, len: tl }, uv_of);
        }
    }
    drop(tri);
    drop(faces_in);
    drop(face_uv);
    drop(face_meta);
    drop(uvs);
    simplify(&c, &mut f);

    // the edges: ids in the order their faces meet them, and the faces each loop edge is in; each loop corner's edge id
    // and each triangle's three are kept beside them, so the output needs no second lookup
    let mut eids = PairTable::with_hint(f.corners.len() + 3 * f.tris.len());
    let mut by: Vec<Two> = Vec::new();
    let mut loop_eid: Vec<u32> = Vec::with_capacity(f.corners.len());
    let eid = |a: u32, b: u32, eids: &mut PairTable, by: &mut Vec<Two>| -> u32 {
        let n = by.len() as u32;
        let (slot, made) = eids.entry(edge_key(a, b), || n);
        if made {
            by.push(Two::default());
        }
        eids.vals[slot]
    };
    for fi in 0..f.len() {
        let (l0, ln) = (f.loop_first[fi] as usize, f.loop_n[fi] as usize);
        for li in l0..l0 + ln {
            let (start, len) = (f.loops[li].0 as usize, f.loops[li].1 as usize);
            for i in 0..len {
                let e = eid(f.corners[start + i], f.corners[start + (i + 1) % len], &mut eids, &mut by);
                loop_eid.push(e);
                by[e as usize].push(fi);
            }
        }
    }
    // every triangle's edges get ids too (the ones a refused face falls back to)
    let mut tri_eid: Vec<u32> = Vec::with_capacity(f.tris.len() * 3);
    for t in &f.tris {
        for q in 0..3 {
            tri_eid.push(eid(t[q], t[(q + 1) % 3], &mut eids, &mut by));
        }
    }
    drop(eids);
    let total = by.len();
    // an edge is in a loop when a face has it as a loop's edge
    let inby: Vec<u8> = by.iter().map(|v| (v.count > 0) as u8).collect();
    // the edges between faces closer than 20° (cos > SOFT), but not between faces of two looks lying flat on each other
    let soft_cos = js::cos((20.0 * std::f64::consts::PI) / 180.0);
    let mut soft = vec![0u8; total];
    for e in 0..total {
        let at = &by[e];
        if at.count != 2 {
            continue;
        }
        let (a, b) = (at.first[0] as usize, at.first[1] as usize);
        let cos = dot(f.normal[a], f.normal[b]);
        let other_look = mat[f.piece[a] as usize] != mat[f.piece[b] as usize];
        if cos > soft_cos && !(cos > 1.0 - 1e-9 && other_look) {
            soft[e] = 1;
        }
    }
    drop(by);

    // the faces as written: each loop's corners and edges, the triangles' and, for a textured piece, the pins. The
    // numbers' count is taken first, so the lists are never grown while they are written.
    let (mut n_faces, mut n_pins) = (0usize, 0usize);
    for fi in 0..f.len() {
        let mut n = 2 + 1 + f.tri_n[fi] as usize * 6;
        for li in f.loop_first[fi] as usize..(f.loop_first[fi] + f.loop_n[fi]) as usize {
            n += 1 + 2 * f.loops[li].1 as usize;
        }
        n_faces += n;
        if textured_of[f.piece[fi] as usize] {
            n_faces += 3 + 3 * f.tri_n[fi] as usize;
            n_pins += 6 + 6 * f.tri_n[fi] as usize;
        }
    }
    let mut out_faces: Vec<u32> = Vec::with_capacity(n_faces);
    let mut out_pins: Vec<f64> = Vec::with_capacity(n_pins);
    for fi in 0..f.len() {
        let piece = f.piece[fi];
        out_faces.push(piece);
        out_faces.push(f.loop_n[fi]);
        for li in f.loop_first[fi] as usize..(f.loop_first[fi] + f.loop_n[fi]) as usize {
            let (s, l) = (f.loops[li].0 as usize, f.loops[li].1 as usize);
            out_faces.push(l as u32);
            out_faces.extend_from_slice(&f.corners[s..s + l]);
            out_faces.extend_from_slice(&loop_eid[s..s + l]);
        }
        out_faces.push(f.tri_n[fi]);
        for t in f.tri_first[fi] as usize..(f.tri_first[fi] + f.tri_n[fi]) as usize {
            out_faces.extend_from_slice(&f.tris[t]);
            out_faces.extend_from_slice(&tri_eid[3 * t..3 * t + 3]);
        }
        if textured_of[piece as usize] {
            let tile = tile_of[piece as usize];
            let set = f.set[fi];
            let normal = f.normal[fi];
            let s0 = f.loops[f.loop_first[fi] as usize];
            let lp0 = &f.corners[s0.0 as usize..(s0.0 + s0.1) as usize];
            let (cs, uvs) = pins(&c, lp0, &uv, set, normal, tile);
            out_faces.extend_from_slice(&cs);
            out_pins.extend_from_slice(&uvs);
            for t in f.tri_first[fi] as usize..(f.tri_first[fi] + f.tri_n[fi]) as usize {
                let (cs, uvs) = pins(&c, &f.tris[t], &uv, set, normal, tile);
                out_faces.extend_from_slice(&cs);
                out_pins.extend_from_slice(&uvs);
            }
        }
    }
    drop(loop_eid);
    drop(tri_eid);
    drop(f);
    drop(uv);

    // the lines: each piece's points as corners, a run of equal corners one, a polyline of two or more
    let mut out_lines: Vec<u32> = Vec::new();
    for p in 0..pieces {
        let m = &meta[p * 13..p * 13 + 13];
        if m[12] < 0.0 {
            continue;
        }
        let l = View { v: &lines_in, off: m[11] as usize, len: m[12] as usize };
        let mut ks: Vec<u32> = Vec::new();
        let mut i = 0;
        while i + 2 < l.len {
            let k = c.id(l.at(i), l.at(i + 1), l.at(i + 2));
            if ks.last() != Some(&k) {
                ks.push(k);
            }
            i += 3;
        }
        if ks.len() >= 2 {
            out_lines.push(ks.len() as u32);
            out_lines.extend_from_slice(&ks);
        }
    }
    drop(lines_in);

    let mut pts: Vec<f64> = Vec::with_capacity(c.at.len() * 3);
    for k in 0..c.at.len() {
        pts.extend(c.point(k as u32));
    }
    drop(c);
    Obj::new()
        .set("pts", Value::F64s(pts))
        .set("soft", Value::Bytes(soft))
        .set("inby", Value::Bytes(inby))
        .set("faces", Value::U32s(out_faces))
        .set("pins", Value::F64s(out_pins))
        .set("lines", Value::U32s(out_lines))
        .into()
}
