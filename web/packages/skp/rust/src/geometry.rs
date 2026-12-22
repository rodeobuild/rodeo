//! write.ts's writeNode geometry, step for step: a node's triangles joined into faces (healed where a corner lies on an
//! edge, outlined, the outline's loops, the corners of a line taken out), the corners welded and numbered as the
//! TypeScript numbers them, the edges between faces less than 20° apart softened, and each textured face's three
//! pins, as the TypeScript gives them to openskp. The node goes in flat and the faces, corners and edge flags come
//! back flat; write.ts's emitRouted feeds openskp from them, and its TypeScript writeNode is the same, to the bit.
//!
//! Input (an object): `pieces` (Nums, 13 numbers a piece: draws, faceCount, faceStart, triOff, triLen, uvOff, uvLen,
//! textured, material, tile, tag, lineOff, lineLen, with -1 for an absent face list, uv, tag or line), `tri` (Float64s
//! of every piece's triangles, 9 numbers each), `uv` (Float64s of the uvs of the pieces that have them, 6 each),
//! `faces` (Nums of every mesh face's corners, 3 numbers each), `faceUv` (Nums of the mesh faces' uvs), `faceMeta`
//! (Nums, 4 numbers a face: corners offset, corners length, uv offset, uv length, -1 for absent), `lines` (Nums of the
//! pieces' lines, 3 numbers a point).
//!
//! Output (an object): `pts` (Float64s, the corners in inches, 3 each: TypeScript's corner.point), `soft` and `inby`
//! (Nums, one per edge: softened, and used by a face's loop), `faces` (Nums, each face: piece, its loops (count, then
//! each: length, corners, the edge ids after each corner), its triangles (count, then each: 3 corners, the ids of its
//! three edges), and when its piece is textured, 9 numbers of its pins, then 9 for each of its triangles' pins, each
//! pin being corner, u, v), `lines` (Nums: each polyline, its count then its corners).

use rodeo_format::{js, Obj, Value};
use crate::fast::{take_f64s, FxMap, FxSet};
use std::collections::HashSet;
use std::rc::Rc;

type V3 = [f64; 3];

/** Corners a face's (u, v) are kept for in a list; past it, in a map too */
const UV_LIST: usize = 12;

/** The (u, v) of a face's corners: a list for the few most faces have (a map each took hundreds of MB on a big mesh) */
#[derive(Clone, Default)]
struct Uv {
    list: Vec<(u32, [f64; 2])>,
    /** where each corner is in the list, once it is long */
    at: Option<FxMap<u32, u32>>,
}

impl Uv {
    fn find(&self, k: &u32) -> Option<usize> {
        match &self.at {
            Some(at) => at.get(k).map(|&i| i as usize),
            None => self.list.iter().position(|(c, _)| c == k),
        }
    }
    fn get(&self, k: &u32) -> Option<&[f64; 2]> {
        self.find(k).map(|i| &self.list[i].1)
    }
    fn insert(&mut self, k: u32, w: [f64; 2]) {
        if let Some(i) = self.find(&k) {
            self.list[i].1 = w;
            return;
        }
        if let Some(at) = &mut self.at {
            at.insert(k, self.list.len() as u32);
        }
        self.list.push((k, w));
        if self.at.is_none() && self.list.len() > UV_LIST {
            self.at = Some(self.list.iter().enumerate().map(|(i, (c, _))| (*c, i as u32)).collect());
        }
    }
}

/** What an edge is in: how many times, and the first two (the only ones asked for, when there are just two) */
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

/** One node's corners, welded: their place in mm, numbered in the order the TypeScript numbers them. */
struct Corners {
    at: Vec<V3>,
    index: FxMap<[u64; 3], u32>,
}

impl Corners {
    fn new() -> Corners {
        Corners { at: Vec::new(), index: FxMap::default() }
    }

    fn id(&mut self, x: f64, y: f64, z: f64) -> u32 {
        let key = [key_bits(js::round(x * WELD)), key_bits(js::round(y * WELD)), key_bits(js::round(z * WELD))];
        if let Some(&k) = self.index.get(&key) {
            return k;
        }
        let k = self.at.len() as u32;
        self.at.push([x, y, z]);
        self.index.insert(key, k);
        k
    }

    /** a corner in inches, as write.ts's Corners.point gives it */
    fn point(&self, k: u32) -> V3 {
        let p = self.at[k as usize];
        [p[0] / MM_PER_INCH, p[1] / MM_PER_INCH, p[2] / MM_PER_INCH]
    }
}

/** An edge's key: its two corners, the smaller first (write.ts's edgeKey). */
fn edge(a: u32, b: u32) -> (u32, u32) {
    if a < b {
        (a, b)
    } else {
        (b, a)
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

/** A face to write: corner numbers into its loops, its triangles, its normal, the piece it is of, and its (u, v). */
#[derive(Clone)]
struct Face {
    piece: usize,
    loops: Vec<Vec<u32>>,
    triangles: Vec<[u32; 3]>,
    normal: V3,
    uv: Option<Rc<Uv>>,
}

/** A triangle with (u, v) at each corner when its piece is textured by its own map: `uv` is its entry in the piece's
 *  pool of (u, v) triples (NO_UV for none), so a triangle is 20 bytes where the triples were 72 */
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

/** the (u, v) of a number list at `i`, NaN past its end (a JavaScript undefined in arithmetic) */
fn at_or_nan(a: &[f64], i: usize) -> f64 {
    a.get(i).copied().unwrap_or(f64::NAN)
}

fn near(a: [f64; 2], b: [f64; 2]) -> bool {
    (a[0] - b[0]).abs() <= UV_TOL * js::max(1.0, b[0].abs()) && (a[1] - b[1]).abs() <= UV_TOL * js::max(1.0, b[1].abs())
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

fn plane_map(c: &Corners, t: [u32; 3], uv: &Uv, normal: V3) -> Option<PlaneMap> {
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
    let w0 = *uv.get(&t[0])?;
    let w1 = *uv.get(&t[1])?;
    let w2 = *uv.get(&t[2])?;
    let du = [w1[0] - w0[0], w2[0] - w0[0]];
    let dv = [w1[1] - w0[1], w2[1] - w0[1]];
    let au = (du[0] * q2[1] - du[1] * q1[1]) / det;
    let bu = (du[1] * q1[0] - du[0] * q2[0]) / det;
    let av = (dv[0] * q2[1] - dv[1] * q1[1]) / det;
    let bv = (dv[1] * q1[0] - dv[0] * q2[0]) / det;
    Some(PlaneMap { o, x, y, w0, au, bu, av, bv })
}

/** Whether (u, v) at `ks` lie on the face as one flat mapping does. */
fn affine(c: &Corners, ks: &[u32], uv: &Uv, normal: V3) -> bool {
    match plane_map(c, [ks[0], ks[1], ks[2]], uv, normal) {
        None => false,
        Some(map) => ks.iter().all(|&k| near(map.apply(c.at[k as usize]), *uv.get(&k).unwrap_or(&[f64::NAN; 2]))),
    }
}

/** A mesh's face as a face, or its fan of triangles where its corners don't lie flat or its image isn't laid flat on it. */
fn mesh_face(c: &mut Corners, piece: usize, corners: &[f64], uvs: Option<&[f64]>, textured: bool) -> Vec<Face> {
    let mut ks: Vec<u32> = Vec::new();
    let mut uv = Uv::default();
    let mut i = 0;
    while i + 2 < corners.len() {
        let k = c.id(corners[i], corners[i + 1], corners[i + 2]);
        if ks.last() != Some(&k) {
            ks.push(k);
            if let Some(u) = uvs {
                // (2 * i) / 3 in write.ts: two numbers a corner
                let j = 2 * (i / 3);
                uv.insert(k, [at_or_nan(u, j), at_or_nan(u, j + 1)]);
            }
        }
        i += 3;
    }
    if ks.len() > 1 && ks[0] == ks[ks.len() - 1] {
        ks.pop();
    }
    if ks.len() < 3 {
        return Vec::new();
    }
    let own: Option<Rc<Uv>> = if textured && uvs.is_some() { Some(Rc::new(uv)) } else { None };
    let fan = |c: &Corners, ks: &[u32]| -> Vec<Face> {
        let mut out = Vec::new();
        for i in 1..ks.len().saturating_sub(1) {
            let t = [ks[0], ks[i], ks[i + 1]];
            let n = newell(c, &t);
            let len = length(n);
            if t[0] != t[1] && t[1] != t[2] && t[0] != t[2] && len > SLIVER {
                out.push(Face { piece, loops: vec![t.to_vec()], triangles: vec![t], normal: [n[0] / len, n[1] / len, n[2] / len], uv: own.clone() });
            }
        }
        out
    };
    let n = newell(c, &ks);
    let len = length(n);
    let distinct = {
        let set: HashSet<u32> = ks.iter().copied().collect();
        set.len() == ks.len()
    };
    if len <= SLIVER || !distinct {
        return fan(c, &ks);
    }
    let normal: V3 = [n[0] / len, n[1] / len, n[2] / len];
    let d = dot(normal, c.at[ks[0] as usize]);
    let off_plane = ks.iter().any(|&k| (dot(normal, c.at[k as usize]) - d).abs() > PLANE_TOL);
    if off_plane || own.as_ref().is_some_and(|m| !affine(c, &ks, m, normal)) {
        return fan(c, &ks);
    }
    let mut triangles: Vec<[u32; 3]> = Vec::new();
    for i in 1..ks.len() - 1 {
        triangles.push([ks[0], ks[i], ks[i + 1]]);
    }
    vec![Face { piece, loops: vec![ks], triangles, normal, uv: own }]
}

/** Triangles split where a corner of another lies along one of their edges, so neighbours share whole edges. */
fn healed(c: &Corners, tris: &[Tri], pool: &mut Vec<[[f64; 2]; 3]>) -> Option<Vec<Tri>> {
    let mut uses: FxMap<(u32, u32), u32> = FxMap::default();
    for t in tris {
        for q in 0..3 {
            *uses.entry(edge(t.k[q], t.k[(q + 1) % 3])).or_insert(0) += 1;
        }
    }
    // the lone corners, in the order a Set takes them
    let mut lone: Vec<u32> = Vec::new();
    let mut lone_set: FxSet<u32> = FxSet::default();
    for t in tris {
        for q in 0..3 {
            if uses[&edge(t.k[q], t.k[(q + 1) % 3])] == 1 {
                for k in [t.k[q], t.k[(q + 1) % 3]] {
                    if lone_set.insert(k) {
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
            if uses.get(&edge(a, b)) != Some(&1) {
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

/** Joins a piece's triangles into faces: each run of neighbours in the plane of the first, facing its way (and with
 * their (u, v) laid on its image as one), becomes a face of the loops round its edge. */
fn joined(c: &mut Corners, piece: usize, t: &[f64], uv: Option<&[f64]>) -> Vec<Face> {
    let mut pool: Vec<[[f64; 2]; 3]> = Vec::new();
    let mut given: Vec<Tri> = Vec::new();
    let mut i = 0;
    while i + 8 < t.len() {
        let k = [c.id(t[i], t[i + 1], t[i + 2]), c.id(t[i + 3], t[i + 4], t[i + 5]), c.id(t[i + 6], t[i + 7], t[i + 8])];
        if k[0] != k[1] && k[1] != k[2] && k[0] != k[2] {
            let j = (i / 9) * 6;
            let uv3 = uv.map(|own| {
                let mut w = [[0.0; 2]; 3];
                for (q, slot) in w.iter_mut().enumerate() {
                    *slot = [at_or_nan(own, j + 2 * q), at_or_nan(own, j + 2 * q + 1)];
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
    // the triangles round each edge, in the order they come
    let mut at: FxMap<(u32, u32), Two> = FxMap::default();
    for (i, (tri, _)) in tris.iter().enumerate() {
        for q in 0..3 {
            at.entry(edge(tri.k[q], tri.k[(q + 1) % 3])).or_default().push(i);
        }
    }
    let mut out: Vec<Face> = Vec::new();
    let mut taken = vec![false; tris.len()];
    for s in 0..tris.len() {
        if taken[s] {
            continue;
        }
        taken[s] = true;
        let (seed, normal) = tris[s];
        let d = dot(normal, c.at[seed.k[0] as usize]);
        let mut map_uv: Option<Uv> = if uv.is_some() { Some(Uv::default()) } else { None };
        if let (Some(m), Some(w)) = (map_uv.as_mut(), uv_of(&pool, &seed)) {
            for q in 0..3 {
                m.insert(seed.k[q], w[q]);
            }
        }
        let map = match &map_uv {
            Some(m) => plane_map(c, seed.k, m, normal),
            None => None,
        };
        let mut run: Vec<usize> = vec![s];
        let mut r = 0;
        while r < run.len() {
            let cur = tris[run[r]].0;
            for q in 0..3 {
                let a = cur.k[q];
                let b = cur.k[(q + 1) % 3];
                let list = &at[&edge(a, b)];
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
                if let Some(m) = &map_uv {
                    let Some(map) = &map else { continue };
                    let Some(ow) = uv_of(&pool, &other) else { continue };
                    let bad = (0..3).any(|i| {
                        let k = other.k[i];
                        !near(map.apply(c.at[k as usize]), ow[i]) || m.get(&k).is_some_and(|w| !near(*w, ow[i]))
                    });
                    if bad {
                        continue;
                    }
                }
                taken[o] = true;
                run.push(o);
                if let (Some(m), Some(ow)) = (map_uv.as_mut(), uv_of(&pool, &other)) {
                    for i in 0..3 {
                        m.insert(other.k[i], ow[i]);
                    }
                }
            }
            r += 1;
        }
        let triangles: Vec<[u32; 3]> = run.iter().map(|&i| tris[i].0.k).collect();
        let uv_rc: Option<Rc<Uv>> = map_uv.map(Rc::new);
        let loops = if run.len() > 1 { outline(c, &triangles, normal) } else { Some(vec![triangles[0].to_vec()]) };
        match loops {
            Some(loops) => out.push(Face { piece, loops, triangles, normal, uv: uv_rc }),
            None => {
                for tri in triangles {
                    out.push(Face { piece, loops: vec![tri.to_vec()], triangles: vec![tri], normal, uv: uv_rc.clone() });
                }
            }
        }
    }
    out
}

/** Each face's corners that lie in a line between their neighbours and belong to no other face, taken out. */
fn simplify(c: &Corners, list: &mut [Face]) {
    let mut uses: FxMap<u32, u32> = FxMap::default();
    for f in list.iter() {
        for lp in &f.loops {
            for &k in lp {
                *uses.entry(k).or_insert(0) += 1;
            }
        }
    }
    for f in list.iter_mut() {
        for lp in f.loops.iter_mut() {
            let mut kept = lp.clone();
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
                if uses.get(&k) == Some(&1) && span > 0.0 && length(cross(ab, ak)) / span < PLANE_TOL && along > 0.0 && along < span * span {
                    kept.remove(i);
                } else {
                    i += 1;
                }
            }
            *lp = kept;
        }
    }
}

/** A textured face's three pins (corner, u, v), as write.ts's pins: the face's own (u, v), else its image projected along
 * the face's main axis over the tile. */
fn pins(c: &Corners, lp: &[u32], uv: Option<&Uv>, normal: V3, tile: f64) -> [f64; 9] {
    let (ax, ay, az) = (normal[0].abs(), normal[1].abs(), normal[2].abs());
    let (iu, iv) = if ax >= ay && ax >= az {
        (1, 2)
    } else if ay >= az {
        (0, 2)
    } else {
        (0, 1)
    };
    let uv_at = |k: u32| -> [f64; 2] {
        match uv.and_then(|m| m.get(&k)) {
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
    let mut out = [0.0; 9];
    for (i, k) in [p0, p1, p2].into_iter().enumerate() {
        let w = uv_at(k);
        out[3 * i] = k as f64;
        out[3 * i + 1] = w[0];
        out[3 * i + 2] = w[1];
    }
    out
}

/** write.ts's writeNode geometry for one node, as the output described in this file's header. */
pub fn write_node(mut input: Value) -> Value {
    // each list is taken out of the input (its bytes, a list of doubles, or a plain list), so a node's arrays are held once
    let tri = take_f64s(&mut input, "tri");
    let meta = take_f64s(&mut input, "pieces");
    let uvs = take_f64s(&mut input, "uv");
    let faces = take_f64s(&mut input, "faces");
    let face_uv = take_f64s(&mut input, "faceUv");
    let face_meta = take_f64s(&mut input, "faceMeta");
    let lines = take_f64s(&mut input, "lines");
    let (meta, uvs, faces, face_uv, face_meta, lines) = (&meta[..], &uvs[..], &faces[..], &face_uv[..], &face_meta[..], &lines[..]);
    let pieces = meta.len() / 13;
    let mut c = Corners::new();

    // the faces, piece by piece, as writeNode joins them
    let mut list_faces: Vec<Face> = Vec::new();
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
            for f in 0..m[1] as usize {
                let fm = &face_meta[(m[2] as usize + f) * 4..(m[2] as usize + f) * 4 + 4];
                let (co, cl) = (fm[0] as usize, fm[1] as usize);
                let corners = &faces[co..co + cl];
                let uvs_of = if fm[3] >= 0.0 {
                    let (uo, ul) = (fm[2] as usize, fm[3] as usize);
                    Some(&face_uv[uo..uo + ul])
                } else {
                    None
                };
                list_faces.extend(mesh_face(&mut c, p, corners, uvs_of, textured));
            }
        } else {
            let (to, tl) = (m[3] as usize, m[4] as usize);
            let uv_of = if textured && m[5] >= 0.0 {
                let (uo, ul) = (m[5] as usize, m[6] as usize);
                Some(&uvs[uo..uo + ul])
            } else {
                None
            };
            list_faces.extend(joined(&mut c, p, &tri[to..to + tl], uv_of));
        }
    }
    drop(tri);
    simplify(&c, &mut list_faces);

    // the edges: ids in the order their faces meet them; the faces each loop edge is in
    let mut eids: FxMap<(u32, u32), u32> = FxMap::default();
    let mut by: Vec<Two> = Vec::new();
    let mut eid = |a: u32, b: u32, by: &mut Vec<Two>| -> u32 {
        let key = edge(a, b);
        if let Some(&e) = eids.get(&key) {
            return e;
        }
        let e = eids.len() as u32;
        eids.insert(key, e);
        by.push(Two::default());
        e
    };
    for (fi, f) in list_faces.iter().enumerate() {
        for lp in &f.loops {
            for i in 0..lp.len() {
                let e = eid(lp[i], lp[(i + 1) % lp.len()], &mut by);
                by[e as usize].push(fi);
            }
        }
    }
    let in_by: Vec<bool> = by.iter().map(|v| v.count > 0).collect();
    // every triangle's edges get ids too (the ones a refused face falls back to)
    for f in &list_faces {
        for t in &f.triangles {
            for q in 0..3 {
                eid(t[q], t[(q + 1) % 3], &mut by);
            }
        }
    }
    let total = eids.len();
    let mut in_by_all = in_by;
    in_by_all.resize(total, false);
    // the edges between faces closer than 20° (cos > SOFT), but not between faces of two looks lying flat on each other
    let soft_cos = js::cos((20.0 * std::f64::consts::PI) / 180.0);
    let mut soft = vec![0.0; total];
    for e in 0..total {
        let at = &by[e];
        if at.count != 2 {
            continue;
        }
        let (a, b) = (&list_faces[at.first[0] as usize], &list_faces[at.first[1] as usize]);
        let cos = dot(a.normal, b.normal);
        let other_look = mat[a.piece] != mat[b.piece];
        if cos > soft_cos && !(cos > 1.0 - 1e-9 && other_look) {
            soft[e] = 1.0;
        }
    }

    // the faces as written: each loop's corners and edges, the triangles' and, for a textured piece, the pins
    // (its length first, so a big node's numbers don't move as they grow)
    let numbers: usize = list_faces
        .iter()
        .map(|f| 3 + f.loops.iter().map(|lp| 1 + 2 * lp.len()).sum::<usize>() + f.triangles.len() * 6 + if textured_of[f.piece] { 9 + 9 * f.triangles.len() } else { 0 })
        .sum();
    let mut out_faces: Vec<f64> = Vec::with_capacity(numbers);
    for f in &list_faces {
        out_faces.push(f.piece as f64);
        out_faces.push(f.loops.len() as f64);
        for lp in &f.loops {
            out_faces.push(lp.len() as f64);
            out_faces.extend(lp.iter().map(|&k| k as f64));
            for i in 0..lp.len() {
                out_faces.push(eids[&edge(lp[i], lp[(i + 1) % lp.len()])] as f64);
            }
        }
        out_faces.push(f.triangles.len() as f64);
        for t in &f.triangles {
            out_faces.extend(t.iter().map(|&k| k as f64));
            for q in 0..3 {
                out_faces.push(eids[&edge(t[q], t[(q + 1) % 3])] as f64);
            }
        }
        let textured = textured_of[f.piece];
        if textured {
            let tile = tile_of[f.piece];
            let uv = f.uv.as_deref();
            out_faces.extend(pins(&c, &f.loops[0], uv, f.normal, tile));
            for t in &f.triangles {
                out_faces.extend(pins(&c, t, uv, f.normal, tile));
            }
        }
    }

    // the lines: each piece's points as corners, a run of equal corners one, a polyline of two or more
    let mut out_lines: Vec<f64> = Vec::new();
    for p in 0..pieces {
        let m = &meta[p * 13..p * 13 + 13];
        if m[12] < 0.0 {
            continue;
        }
        let l = &lines[m[11] as usize..m[11] as usize + m[12] as usize];
        let mut ks: Vec<u32> = Vec::new();
        let mut i = 0;
        while i + 2 < l.len() {
            let k = c.id(l[i], l[i + 1], l[i + 2]);
            if ks.last() != Some(&k) {
                ks.push(k);
            }
            i += 3;
        }
        if ks.len() >= 2 {
            out_lines.push(ks.len() as f64);
            out_lines.extend(ks.iter().map(|&k| k as f64));
        }
    }

    let mut pts: Vec<f64> = Vec::with_capacity(c.at.len() * 3);
    for k in 0..c.at.len() {
        pts.extend(c.point(k as u32));
    }
    Obj::new()
        .set("pts", Value::F64s(pts))
        .set("soft", Value::F64s(soft))
        .set("inby", Value::F64s(in_by_all.iter().map(|&b| if b { 1.0 } else { 0.0 }).collect()))
        .set("faces", Value::F64s(out_faces))
        .set("lines", Value::F64s(out_lines))
        .into()
}
