//! cuts.ts in Rust, step for step (slice F3d of the GDL port): the cut commands (CUTPLANE and its versions, CUTPOLY, CUTPOLYA,
//! CUTSHAPE, CUTFORM, CUTEND), the cuts in effect that apply to every body made after them (Cutting::hook_body, called by
//! Model3::add), and the groups (GROUP, ENDGROUP, PLACEGROUP, KILLGROUP and the functions ADDGROUP, SUBGROUP, ISECTGROUP,
//! ISECTLINES, SWEEPGROUP). The layouts, warnings and budget charges are cuts.ts's (see its header). The group booleans call
//! rodeo-csg, the Rust twin of csg.ts, with no limit: a boolean past MAX_CSG_TRIANGLES triangles hands the run to the
//! TypeScript, which decides it with or without csg.wasm.
//!
//! The hook runs inside Model3::add, which has no Rt. So what it would do to the budget and the warnings it leaves as
//! Notes in Cutting.notes; the interpreter applies them in order after each command (and before the budget is read).

use super::ast::Expr;
use super::polygon::triangulate;
use super::prisms::{signed_volume, Patch};
use super::runtime::{apply, det, text, Body, Command, Face, LocalFace, Mat, Rt, SpaceSnapshot, Units, Value as GdlValue, Vec3};

type Vec2 = [f64; 2];
use rodeo_format::js;
use std::collections::{HashMap, HashSet};

/// Distances this small, in metres, are on the plane.
const EPS: f64 = 1e-7;
/// The triangles past which a boolean is the TypeScript's: csgLimit() without csg.wasm.
const MAX_CSG_TRIANGLES: f64 = 300_000.0;
/// The share of a triangulation's quadratic work charged to the budget (runtime.ts TRIANGULATE_SHARE).
const TRIANGULATE_SHARE: f64 = super::runtime::TRIANGULATE_SHARE;

type Key3 = [u64; 3];
type PlaneKeyT = [u64; 4];

// ---- small vector helpers (cuts.ts) ------------------------------------------------------------------

fn dot(a: &[f64], b: &[f64]) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
fn cross(a: &[f64], b: &[f64]) -> Vec3 {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}
fn sub(a: &[f64], b: &[f64]) -> Vec3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
fn scale(a: &[f64], k: f64) -> Vec3 {
    [a[0] * k, a[1] * k, a[2] * k]
}
fn len(a: &[f64]) -> f64 {
    // a short list reads its missing values as undefined, which is NaN in JavaScript's arithmetic
    let g = |i: usize| a.get(i).copied().unwrap_or(f64::NAN);
    js::hypot3(g(0), g(1), g(2))
}
fn unit(a: &[f64]) -> Vec3 {
    let l = len(a);
    if l > 0.0 {
        [a[0] / l, a[1] / l, a[2] / l]
    } else {
        [0.0, 0.0, 0.0]
    }
}
fn lerp(a: &[f64], b: &[f64], t: f64) -> Vec3 {
    [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
}
/// A number as a Map key keys it in the TypeScript's keyOf strings: -0 and 0 are one key, NaN is one key.
fn kbits(x: f64) -> u64 {
    if x.is_nan() {
        0x7ff8_0000_0000_0000
    } else if x == 0.0 {
        0
    } else {
        x.to_bits()
    }
}
/// keyOf: a point's coordinates rounded to a micrometre, as the TypeScript's string key.
fn key3(p: &[f64]) -> Key3 {
    [kbits(js::round(p[0] * 1e6)), kbits(js::round(p[1] * 1e6)), kbits(js::round(p[2] * 1e6))]
}

/// Newell's normal of a planar polygon: counter-clockwise seen from its front.
fn newell(pts: &[Vec3]) -> Vec3 {
    let mut n: Vec3 = [0.0, 0.0, 0.0];
    let k = pts.len();
    for i in 0..k {
        let a = pts[i];
        let b = pts[(i + 1) % k];
        n[0] += (a[1] - b[1]) * (a[2] + b[2]);
        n[1] += (a[2] - b[2]) * (a[0] + b[0]);
        n[2] += (a[0] - b[0]) * (a[1] + b[1]);
    }
    n
}

/// The inverse of a 3×4 affine matrix (the identity when it is singular).
pub fn inv_affine(m: &Mat) -> Mat {
    let d = det(m);
    if d == 0.0 || d.is_nan() {
        return [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0];
    }
    let c = [
        [m[5] * m[10] - m[6] * m[9], -(m[4] * m[10] - m[6] * m[8]), m[4] * m[9] - m[5] * m[8]],
        [-(m[1] * m[10] - m[2] * m[9]), m[0] * m[10] - m[2] * m[8], -(m[0] * m[9] - m[1] * m[8])],
        [m[1] * m[6] - m[2] * m[5], -(m[0] * m[6] - m[2] * m[4]), m[0] * m[5] - m[1] * m[4]],
    ];
    // inverse = transpose of the cofactors over the determinant
    let mut inv = [[0.0f64; 3]; 3];
    for i in 0..3 {
        for j in 0..3 {
            inv[i][j] = c[j][i] / d;
        }
    }
    let t = [m[3], m[7], m[11]];
    let it: Vec<f64> = (0..3).map(|i| -(inv[i][0] * t[0] + inv[i][1] * t[1] + inv[i][2] * t[2])).collect();
    [inv[0][0], inv[0][1], inv[0][2], it[0], inv[1][0], inv[1][1], inv[1][2], it[1], inv[2][0], inv[2][1], inv[2][2], it[2]]
}

// ---- cuts ----------------------------------------------------------------------------------------------

/// A plane: what it leaves is the part where n·p <= k.
#[derive(Clone, Copy)]
pub struct PlaneCut {
    pub n: Vec3,
    pub k: f64,
}

/// A half-space: the part where n·p <= k.
#[derive(Clone, Copy)]
pub struct HalfSpace {
    pub n: Vec3,
    pub k: f64,
}

/// A convex piece of a prism: the cut takes away the points inside all its half-spaces.
pub type ConvexPiece = Vec<HalfSpace>;

/// A pyramid from its base in the local x-y plane to its apex (None when it runs past the body).
#[derive(Clone)]
pub struct PyramidCut {
    pub m: Mat,
    pub base: Vec<Vec2>,
    pub apex: Option<Vec3>,
    pub dir: Vec3,
}

#[derive(Clone)]
pub enum Cut {
    Plane(PlaneCut),
    Convex(Vec<ConvexPiece>),
    Pyramid(PyramidCut),
}

/// The cut hook in force on the model: what a body made now becomes. Stack applies the cuts open (none: the body itself);
/// Local is GROUP's, which applies the cuts opened since the group began (`from` were open then) and takes what they leave back into
/// the group's own frame (its inverse, and a turn back when it mirrors).
#[derive(Clone)]
pub enum CutHook {
    Stack,
    Local { inv: Mat, flip: bool, from: usize },
}

/// What the cut hook leaves for the interpreter to apply after its command: a warning, a budget charge, or the run's hand-over.
pub enum Note {
    Warn(Units),
    Spend(f64),
    Hand(String),
}

/// The cuts and groups of one model (cuts.ts's State).
pub struct Cutting {
    /// the cuts open, innermost last; None where a cut command could not make its cut (so CUTEND still balances)
    stack: Vec<Option<Cut>>,
    hook: CutHook,
    /// the groups being defined, innermost last: the hook and the transformation stack each began with, restored at its ENDGROUP
    open: Vec<(CutHook, SpaceSnapshot)>,
    /// counter for the handles of groups that functions make
    seq: u64,
    /// notes the hook left (see the module's header)
    pub notes: Vec<Note>,
}

impl Default for Cutting {
    fn default() -> Self {
        Cutting { stack: Vec::new(), hook: CutHook::Stack, open: Vec::new(), seq: 0, notes: Vec::new() }
    }
}

/// The corners a triangulation may take with the room left (cuts.ts cornerCap).
fn corner_cap(room: f64) -> f64 {
    js::max(3.0, (js::max(0.0, room) * TRIANGULATE_SHARE).sqrt().floor())
}
/// What a triangulation of n corners is charged (cuts.ts triangulateCost).
fn triangulate_cost(n: usize) -> f64 {
    ((n * n) as f64 / TRIANGULATE_SHARE).ceil()
}

fn over_limit(triangles_times_nine: usize) -> bool {
    triangles_times_nine as f64 / 9.0 > MAX_CSG_TRIANGLES
}

impl Cutting {
    /// The hook: what a body made now becomes (Model3::add puts each piece in the output or the group being defined).
    pub fn hook_body(&mut self, body: Body) -> Vec<Body> {
        match &self.hook {
            CutHook::Local { inv, flip, from } => {
                let opened = self.stack.get(*from..).unwrap_or(&[]);
                apply_stack(opened, body, &mut self.notes).into_iter().map(|b| local_hook(inv, *flip, b)).collect()
            }
            CutHook::Stack => apply_stack(&self.stack, body, &mut self.notes),
        }
    }
}

impl Cutting {
    /// What the cuts leave of a line from a to b, its pieces in order: a plane's kept side, and what lies outside each convex
    /// piece. A pyramid (CUTFORM to a point) is a solid's cut and leaves a line whole.
    pub fn cut_line(&self, a: Vec3, b: Vec3) -> Vec<(Vec3, Vec3)> {
        let mut spans: Vec<(f64, f64)> = vec![(0.0, 1.0)];
        for c in self.stack.iter().flatten() {
            match c {
                Cut::Pyramid(_) => continue,
                Cut::Plane(p) => {
                    spans = match held_span(&[HalfSpace { n: p.n, k: p.k }], &a, &b, true) {
                        Some((lo, hi)) => spans.iter().map(|&(s, e)| (js::max(s, lo), js::min(e, hi))).collect(),
                        None => Vec::new(),
                    };
                }
                Cut::Convex(pieces) => {
                    for piece in pieces {
                        if let Some((lo, hi)) = held_span(piece, &a, &b, false) {
                            spans = spans.iter().flat_map(|&(s, e)| [(s, js::min(e, lo)), (js::max(s, hi), e)]).collect();
                        }
                    }
                }
            }
            spans.retain(|&(s, e)| e - s > EPS);
        }
        let at = |t: f64| -> Vec3 {
            if t == 0.0 {
                a
            } else if t == 1.0 {
                b
            } else {
                [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]
            }
        };
        spans.into_iter().map(|(s, e)| (at(s), at(e))).collect()
    }
}

/// Where along a line from a (0) to b (1) all of the half-spaces hold it, or None where none of it is held; one the line lies on
/// holds it when `on` (cuts.ts heldSpan).
fn held_span(hs: &[HalfSpace], a: &Vec3, b: &Vec3, on: bool) -> Option<(f64, f64)> {
    let (mut lo, mut hi) = (f64::NEG_INFINITY, f64::INFINITY);
    for h in hs {
        let fa = dot(&h.n, a) - h.k;
        let fb = dot(&h.n, b) - h.k;
        if fa.abs() <= EPS && fb.abs() <= EPS {
            if !on {
                return None;
            }
            continue;
        }
        let d = fb - fa;
        if d == 0.0 {
            if fa > 0.0 {
                return None;
            }
            continue;
        }
        let t = -fa / d;
        if d > 0.0 {
            hi = js::min(hi, t);
        } else {
            lo = js::max(lo, t);
        }
    }
    if hi > lo {
        Some((lo, hi))
    } else {
        None
    }
}

fn local_hook(inv: &Mat, flip: bool, body: Body) -> Body {
    Body {
        closed: body.closed,
        faces: body
            .faces
            .iter()
            .map(|f| {
                let mut pts: Vec<Vec3> = f.pts.iter().map(|p| apply(inv, p)).collect();
                if flip {
                    pts.reverse();
                }
                Face { pts, material: f.material }
            })
            .collect(),
    }
}

fn apply_stack(cuts: &[Option<Cut>], body: Body, notes: &mut Vec<Note>) -> Vec<Body> {
    let mut bodies = vec![body];
    for c in cuts {
        let Some(c) = c else { continue };
        let mut next = Vec::new();
        for b in bodies {
            next.extend(cut_one(c, b, notes));
        }
        bodies = next;
        if bodies.is_empty() {
            break;
        }
    }
    bodies
}

fn cut_one(c: &Cut, b: Body, notes: &mut Vec<Note>) -> Vec<Body> {
    match c {
        Cut::Plane(p) => plane_body(&b, *p, &mut |n| notes.push(Note::Spend(n))),
        Cut::Convex(pieces) => {
            let mut bs = vec![b];
            for piece in pieces {
                let mut next = Vec::new();
                for x in &bs {
                    next.extend(subtract_convex(x, piece, &mut |n| notes.push(Note::Spend(n))));
                }
                bs = next;
            }
            bs
        }
        Cut::Pyramid(p) => subtract_pyramid(&b, p, notes),
    }
}

/// The corners of a bounding box, in cuts.ts's order.
fn corners(min: Vec3, max: Vec3) -> Vec<Vec3> {
    let mut out = Vec::new();
    for x in [min[0], max[0]] {
        for y in [min[1], max[1]] {
            for z in [min[2], max[2]] {
                out.push([x, y, z]);
            }
        }
    }
    out
}

/// The axis-aligned box round a body's faces, or None when it has no points.
fn bounds_of(faces: &[Face]) -> Option<(Vec3, Vec3)> {
    let mut mm: Option<(Vec3, Vec3)> = None;
    for f in faces {
        for p in &f.pts {
            match mm {
                None => mm = Some(([p[0], p[1], p[2]], [p[0], p[1], p[2]])),
                Some((ref mut min, ref mut max)) => {
                    for i in 0..3 {
                        if p[i] < min[i] {
                            min[i] = p[i];
                        }
                        if p[i] > max[i] {
                            max[i] = p[i];
                        }
                    }
                }
            }
        }
    }
    mm
}

/// The least and greatest of n·p over a box: a half-space misses it, or holds all of it, by these.
fn extremes_of(n: &[f64], bb: (Vec3, Vec3)) -> (f64, f64) {
    let (mut lo, mut hi) = (0.0, 0.0);
    for i in 0..3 {
        let a = n[i] * bb.0[i];
        let b = n[i] * bb.1[i];
        lo += js::min(a, b);
        hi += js::max(a, b);
    }
    (lo, hi)
}

/// A plane cut, with the body's box decided first.
fn plane_body(b: &Body, c: PlaneCut, charge: &mut dyn FnMut(f64)) -> Vec<Body> {
    let Some(bb) = bounds_of(&b.faces) else { return Vec::new() };
    let (lo, hi) = extremes_of(&c.n, bb);
    if hi <= c.k + EPS {
        return vec![b.clone()];
    }
    if lo > c.k + EPS {
        return Vec::new();
    }
    clip_plane(b, c, charge)
}

/// The body without one convex piece, as the disjoint pieces outside it (cuts.ts subtractConvex).
pub fn subtract_convex(body: &Body, piece: &ConvexPiece, charge: &mut dyn FnMut(f64)) -> Vec<Body> {
    let Some(bb) = bounds_of(&body.faces) else { return Vec::new() };
    let mut inside = true;
    for h in piece {
        let (lo, hi) = extremes_of(&h.n, bb);
        if lo > h.k + EPS {
            return vec![body.clone()];
        }
        if hi > h.k + EPS {
            inside = false;
        }
    }
    if inside {
        return Vec::new();
    }
    let mut out = Vec::new();
    let mut rest: Vec<Body> = vec![body.clone()];
    for h in piece {
        let flipped = PlaneCut { n: scale(&h.n, -1.0), k: -h.k };
        let mut next_out = Vec::new();
        for b in &rest {
            next_out.extend(clip_plane(b, flipped, charge));
        }
        out.extend(next_out);
        let kept = PlaneCut { n: h.n, k: h.k };
        let mut next_rest = Vec::new();
        for b in &rest {
            next_rest.extend(clip_plane(b, kept, charge));
        }
        rest = next_rest;
        if rest.is_empty() {
            break;
        }
    }
    out
}

/// An ordered map of the cap's edges (a JavaScript Map: a set key keeps its place, a deleted one goes to the end).
#[derive(Clone, Copy)]
struct Edge {
    a: Vec3,
    b: Vec3,
}

#[derive(Default)]
struct EdgeMap {
    slots: Vec<Option<(Key3, Edge)>>,
    index: HashMap<Key3, usize>,
}

impl EdgeMap {
    fn get(&self, k: &Key3) -> Option<Edge> {
        self.index.get(k).and_then(|&i| self.slots[i].as_ref().map(|(_, e)| *e))
    }
    fn set(&mut self, k: Key3, e: Edge) {
        if let Some(&i) = self.index.get(&k) {
            self.slots[i] = Some((k, e));
        } else {
            self.index.insert(k, self.slots.len());
            self.slots.push(Some((k, e)));
        }
    }
    fn delete(&mut self, k: &Key3) {
        if let Some(i) = self.index.remove(k) {
            self.slots[i] = None;
        }
    }
    fn keys(&self) -> Vec<Key3> {
        self.slots.iter().flatten().map(|(k, _)| *k).collect()
    }
}

/// The body clipped to the plane's kept side, with the section capped (cuts.ts clipPlane).
pub fn clip_plane(body: &Body, c: PlaneCut, charge: &mut dyn FnMut(f64)) -> Vec<Body> {
    charge(body.faces.len() as f64);
    let PlaneCut { n, k } = c;
    let on_plane = |p: &[f64]| (dot(&n, p) - k).abs() <= EPS;
    let mut faces: Vec<Face> = Vec::new();
    let mut edges = EdgeMap::default();
    for f in &body.faces {
        let pts = &f.pts;
        let fv: Vec<f64> = pts.iter().map(|p| dot(&n, p) - k).collect();
        if fv.iter().all(|x| x.abs() <= EPS) {
            if dot(&newell(pts), &n) > 0.0 {
                faces.push(f.clone());
            }
            continue;
        }
        let inside: Vec<bool> = fv.iter().map(|x| *x <= EPS).collect();
        if !inside.iter().any(|b| *b) {
            continue;
        }
        // the kept corners, with the crossings where an edge leaves or enters the kept side
        let mut out: Vec<Vec3> = Vec::new();
        let m = pts.len();
        for i in 0..m {
            let j = (i + 1) % m;
            if inside[i] {
                out.push(pts[i]);
            }
            if (fv[i] < -EPS && fv[j] > EPS) || (fv[i] > EPS && fv[j] < -EPS) {
                out.push(lerp(&pts[i], &pts[j], fv[i] / (fv[i] - fv[j])));
            }
        }
        if out.len() < 3 {
            continue;
        }
        let o = out.len();
        faces.push(Face { pts: out.clone(), material: f.material });
        // every kept edge lying on the plane is part of the section, whether or not the cut made it
        for i in 0..o {
            let j = (i + 1) % o;
            if !on_plane(&out[i]) || !on_plane(&out[j]) {
                continue;
            }
            // the cap runs the kept face's edge backwards: from out[j] to out[i]
            let s = key3(&out[j]);
            let e = key3(&out[i]);
            let cancels = edges.get(&e).is_some_and(|eg| key3(&eg.b) == s);
            if cancels {
                edges.delete(&e);
            } else {
                edges.set(s, Edge { a: out[j], b: out[i] });
            }
        }
    }
    if body.closed {
        let mut loops: Vec<Vec<Vec3>> = Vec::new();
        let mut seen: HashSet<Key3> = HashSet::new();
        for start in edges.keys() {
            if seen.contains(&start) {
                continue;
            }
            let mut lp: Vec<Vec3> = Vec::new();
            let mut key = Some(start);
            while let Some(kk) = key {
                if seen.contains(&kk) {
                    break;
                }
                seen.insert(kk);
                let Some(e) = edges.get(&kk) else { break };
                lp.push(e.a);
                key = Some(key3(&e.b));
            }
            if lp.len() >= 3 {
                loops.push(lp);
            }
        }
        let material = body.faces.first().map_or(0.0, |f| f.material);
        faces.extend(cap_faces(&loops, n, material, charge));
    }
    if faces.is_empty() {
        Vec::new()
    } else {
        vec![Body { faces, closed: body.closed }]
    }
}

/// Ring area in the plane's (u, v) coordinates: positive counter-clockwise.
fn area2(r: &[Vec2]) -> f64 {
    let mut a = 0.0;
    for i in 0..r.len() {
        let p = r[i];
        let q = r[(i + 1) % r.len()];
        a += p[0] * q[1] - q[0] * p[1];
    }
    a / 2.0
}

/// Whether a point lies inside a ring (even–odd ray crossing).
fn inside2(p: Vec2, r: &[Vec2]) -> bool {
    let mut c = false;
    let mut j = r.len().wrapping_sub(1);
    for i in 0..r.len() {
        let a = r[i];
        let b = r[j];
        if ((a[1] > p[1]) != (b[1] > p[1])) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0] {
            c = !c;
        }
        j = i;
    }
    c
}

/// A loop in space and its (u, v) picture.
#[derive(Clone)]
struct Loop2 {
    p3: Vec<Vec3>,
    p2: Vec<Vec2>,
}

/// Faces that close the section of a cut (cuts.ts capFaces): counter-clockwise loops are outlines, the clockwise ones holes,
/// each hole going to the smallest outline round it; the faces face along n.
pub fn cap_faces(loops: &[Vec<Vec3>], n: Vec3, material: f64, charge: &mut dyn FnMut(f64)) -> Vec<Face> {
    if loops.is_empty() {
        return Vec::new();
    }
    let a: Vec3 = if n[0].abs() < 0.9 { [1.0, 0.0, 0.0] } else { [0.0, 1.0, 0.0] };
    let u = unit(&cross(&n, &a));
    let v = cross(&n, &u);
    let flat = |r: &[Vec3]| -> Vec<Vec2> { r.iter().map(|p| [dot(p, &u), dot(p, &v)]).collect() };
    let mut outers: Vec<(Loop2, Vec<Loop2>)> = Vec::new();
    let mut holes: Vec<Loop2> = Vec::new();
    for l in loops {
        let p2 = flat(l);
        let ar = area2(&p2);
        if ar.abs() < EPS {
            continue;
        }
        let lp = Loop2 { p3: l.clone(), p2 };
        if ar > 0.0 {
            outers.push((lp, Vec::new()));
        } else {
            holes.push(lp);
        }
    }
    for h in holes {
        let mut best: Option<usize> = None;
        for (oi, (o, _)) in outers.iter().enumerate() {
            if !inside2(h.p2[0], &o.p2) {
                continue;
            }
            match best {
                None => best = Some(oi),
                Some(bi) => {
                    if area2(&o.p2) < area2(&outers[bi].0.p2) {
                        best = Some(oi);
                    }
                }
            }
        }
        if let Some(bi) = best {
            outers[bi].1.push(h);
        }
    }
    let mut faces: Vec<Face> = Vec::new();
    for (o, holes) in &outers {
        // a cap without holes is one face, as the body's own faces are polygons; holes need triangles
        if holes.is_empty() {
            faces.push(Face { pts: o.p3.clone(), material });
            continue;
        }
        let mut p3 = o.p3.clone();
        for h in holes {
            p3.extend(h.p3.iter().copied());
        }
        let mut rings: Vec<Vec<Vec2>> = vec![o.p2.clone()];
        for h in holes {
            rings.push(h.p2.clone());
        }
        charge(triangulate_cost(p3.len()));
        for t in triangulate(&rings) {
            faces.push(Face { pts: vec![p3[t[0]], p3[t[1]], p3[t[2]]], material });
        }
    }
    faces
}

/// The triangles of a face list, fanned from each face's first corner (cuts.ts trisOf), as 9 numbers a triangle.
pub fn tris_of(faces: &[Face]) -> Vec<f64> {
    let mut out = Vec::new();
    for f in faces {
        let n = f.pts.len();
        let mut i = 1;
        while i + 1 < n {
            for p in [f.pts[0], f.pts[i], f.pts[i + 1]] {
                out.extend_from_slice(&p);
            }
            i += 1;
        }
    }
    out
}

/// A plane's key: its unit normal and offset, rounded and with a canonical sign (cuts.ts planeKey); None for no plane.
fn plane_key(n: &[f64], p: &[f64]) -> Option<PlaneKeyT> {
    let l = len(n);
    if !(l > 0.0) {
        return None;
    }
    let mut u = [n[0] / l, n[1] / l, n[2] / l];
    let mut off = dot(&u, p);
    let first = if u[0].abs() > 1e-6 {
        u[0]
    } else if u[1].abs() > 1e-6 {
        u[1]
    } else {
        u[2]
    };
    if first < 0.0 {
        u = [-u[0], -u[1], -u[2]];
        off = -off;
    }
    Some([kbits(js::round(u[0] * 1e3)), kbits(js::round(u[1] * 1e3)), kbits(js::round(u[2] * 1e3)), kbits(js::round(off * 1e3))])
}

/// Faces of a triangle soup from a boolean (cuts.ts meshFaces): each triangle takes the material of the operand face on its
/// plane, or `fallback` where the boolean made a new face.
pub fn mesh_faces(tris: &[f64], sets: &[&[Face]], fallback: f64) -> Vec<Face> {
    let mut mats: HashMap<PlaneKeyT, f64> = HashMap::new();
    for set in sets {
        for f in *set {
            if f.pts.len() < 3 {
                continue;
            }
            if let Some(key) = plane_key(&newell(&f.pts), &f.pts[0]) {
                mats.entry(key).or_insert(f.material);
            }
        }
    }
    let mut faces = Vec::new();
    let mut i = 0;
    while i + 8 < tris.len() {
        let a: Vec3 = [tris[i], tris[i + 1], tris[i + 2]];
        let b: Vec3 = [tris[i + 3], tris[i + 4], tris[i + 5]];
        let c: Vec3 = [tris[i + 6], tris[i + 7], tris[i + 8]];
        let nrm = cross(&sub(&b, &a), &sub(&c, &a));
        i += 9;
        if !(len(&nrm) > 1e-18) {
            continue;
        }
        let material = plane_key(&nrm, &a).and_then(|k| mats.get(&k).copied()).unwrap_or(fallback);
        faces.push(Face { pts: vec![a, b, c], material });
    }
    faces
}

/// A pyramid taken away by csg (cuts.ts subtractPyramid); a closed body is subtracted, an open one trimmed.
fn subtract_pyramid(body: &Body, c: &PyramidCut, notes: &mut Vec<Note>) -> Vec<Body> {
    let Some(bb) = bounds_of(&body.faces) else { return Vec::new() };
    let apex = match c.apex {
        Some(a) => a,
        None => {
            let inv = inv_affine(&c.m);
            let mut far = 0.0;
            for q in corners(bb.0, bb.1) {
                far = js::max(far, len(&apply(&inv, &q)));
            }
            scale(&c.dir, 2.0 * far + 1.0)
        }
    };
    let pyramid = pyramid_faces(&c.base, apex, &mut |n| notes.push(Note::Spend(n)));
    let tris = world_tris(&pyramid, &c.m);
    if tris.is_empty() {
        return vec![body.clone()];
    }
    let own = tris_of(&body.faces);
    notes.push(Note::Spend(((own.len() + tris.len()) / 9) as f64));
    if over_limit(own.len() + tris.len()) {
        notes.push(Note::Hand("a cut's boolean past 300,000 triangles is the TypeScript's".to_string()));
        return vec![body.clone()];
    }
    let cos = js::cos(CREASE);
    let res = if body.closed { rodeo_csg::subtract(&own, &[tris.as_slice()], f64::INFINITY, cos).map(|m| m.triangles) } else { rodeo_csg::trimmed(&own, &tris, false, f64::INFINITY, cos).map(|m| m.triangles) };
    let Some(res) = res else {
        notes.push(Note::Warn(crate::jsx::ascii("cut: over the CSG limit, the body is left uncut")));
        return vec![body.clone()];
    };
    let material = body.faces.first().map_or(0.0, |f| f.material);
    let faces = mesh_faces(&res, &[body.faces.as_slice()], material);
    if faces.is_empty() {
        Vec::new()
    } else {
        vec![Body { faces, closed: body.closed }]
    }
}

/// The crease angle's cosine (cuts.ts: CREASE is 20 degrees; csgWasm takes its Math.cos).
const CREASE: f64 = (20.0 * std::f64::consts::PI) / 180.0;

/// A frame with w along the prism's axis and u, v across it.
#[derive(Clone, Copy)]
pub struct Frame {
    pub u: Vec3,
    pub v: Vec3,
    pub w: Vec3,
}

pub fn frame_of(dir: &[f64]) -> Frame {
    let w = unit(dir);
    let a: Vec3 = if w[0].abs() < 0.9 { [1.0, 0.0, 0.0] } else { [0.0, 1.0, 0.0] };
    let u = unit(&sub(&a, &scale(&w, dot(&a, &w))));
    Frame { u, v: cross(&w, &u), w }
}

fn frame_at(f: &Frame, t: f64, p: Vec2) -> Vec3 {
    [t * f.w[0] + p[0] * f.u[0] + p[1] * f.v[0], t * f.w[1] + p[0] * f.u[1] + p[1] * f.v[1], t * f.w[2] + p[0] * f.u[2] + p[1] * f.v[2]]
}

/// A plane through the local point p with the local normal n, as a half-space in the part's coordinates.
fn half_space_of(m: &Mat, p: &[f64], n: &[f64]) -> HalfSpace {
    let inv = inv_affine(m);
    let nw = unit(&[
        inv[0] * n[0] + inv[4] * n[1] + inv[8] * n[2],
        inv[1] * n[0] + inv[5] * n[1] + inv[9] * n[2],
        inv[2] * n[0] + inv[6] * n[1] + inv[10] * n[2],
    ]);
    HalfSpace { n: nw, k: dot(&nw, &apply(m, p)) }
}

/// Whether a polygon (counter-clockwise, as triangulate gives) has no reflex corner.
fn is_convex_ring(pts: &[Vec2]) -> bool {
    let k = pts.len();
    for i in 0..k {
        let a = pts[(i + k - 1) % k];
        let b = pts[i];
        let c = pts[(i + 1) % k];
        if (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]) < -EPS {
            return false;
        }
    }
    true
}

/// The union of two counter-clockwise rings that share a diagonal a→b in p and b→a in q, or None (cuts.ts mergeAcross).
fn merge_across(p: &[usize], q: &[usize]) -> Option<Vec<usize>> {
    for i in 0..p.len() {
        let a = p[i];
        let b = p[(i + 1) % p.len()];
        for j in 0..q.len() {
            if q[j] != b || q[(j + 1) % q.len()] != a {
                continue;
            }
            let mut out = Vec::new();
            for k in 1..=p.len() {
                out.push(p[(i + k) % p.len()]);
            }
            for k in 2..q.len() {
                out.push(q[(j + k) % q.len()]);
            }
            return Some(out);
        }
    }
    None
}

/// The convex pieces of a section, as vertex indices (cuts.ts convexPieces, Hertel and Mehlhorn).
pub fn convex_pieces(section: &[Vec2], charge: &mut dyn FnMut(f64)) -> Vec<Vec<usize>> {
    charge(triangulate_cost(section.len()));
    let mut pieces: Vec<Vec<usize>> = triangulate(&[section.to_vec()]).into_iter().map(|t| t.to_vec()).collect();
    let mut joined = true;
    while joined {
        joined = false;
        'search: for i in 0..pieces.len() {
            for j in (i + 1)..pieces.len() {
                let Some(m) = merge_across(&pieces[i], &pieces[j]) else { continue };
                let ring: Vec<Vec2> = m.iter().map(|&k| section[k]).collect();
                if !is_convex_ring(&ring) {
                    continue;
                }
                pieces[i] = m;
                pieces.remove(j);
                joined = true;
                break 'search;
            }
        }
    }
    pieces
}

/// The convex pieces of a prism over a section (cuts.ts prismPieces).
pub fn prism_pieces(section: &[Vec2], lo: Option<f64>, hi: Option<f64>, f: &Frame, m: &Mat, charge: &mut dyn FnMut(f64)) -> Vec<ConvexPiece> {
    let mut out: Vec<ConvexPiece> = Vec::new();
    for idx in convex_pieces(section, charge) {
        let ring: Vec<Vec2> = idx.iter().map(|&k| section[k]).collect();
        let mut area = 0.0;
        for k in 0..ring.len() {
            let q = ring[(k + 1) % ring.len()];
            area += ring[k][0] * q[1] - q[0] * ring[k][1];
        }
        if area.abs() < EPS || ring.len() < 3 {
            continue;
        }
        let pts: Vec<Vec3> = idx.iter().map(|&k| frame_at(f, 0.0, section[k])).collect();
        let sum = pts.iter().fold([0.0, 0.0, 0.0], |acc, q| [acc[0] + q[0], acc[1] + q[1], acc[2] + q[2]]);
        let centre = scale(&sum, 1.0 / pts.len() as f64);
        let mut sides: ConvexPiece = Vec::new();
        for e in 0..pts.len() {
            let a = pts[e];
            let b = pts[(e + 1) % pts.len()];
            // the side plane holds the edge and the axis; its normal points out of the piece
            let mut nl = cross(&sub(&b, &a), &f.w);
            if dot(&nl, &sub(&centre, &a)) > 0.0 {
                nl = scale(&nl, -1.0);
            }
            sides.push(half_space_of(m, &a, &nl));
        }
        if let Some(h) = hi {
            sides.push(half_space_of(m, &scale(&f.w, h), &f.w));
        }
        if let Some(l) = lo {
            sides.push(half_space_of(m, &scale(&f.w, l), &scale(&f.w, -1.0)));
        }
        out.push(sides);
    }
    out
}

/// A pyramid from the section in the local x-y plane to the apex, closed, faces outward (cuts.ts pyramidFaces).
pub fn pyramid_faces(section: &[Vec2], apex: Vec3, charge: &mut dyn FnMut(f64)) -> Vec<Face> {
    charge(triangulate_cost(section.len()));
    let tris = triangulate(&[section.to_vec()]);
    let b = |i: usize| -> Vec3 { [section[i][0], section[i][1], 0.0] };
    let mut faces: Vec<Face> = Vec::new();
    for t in &tris {
        faces.push(Face { pts: vec![b(t[2]), b(t[1]), b(t[0])], material: 0.0 });
    }
    let n = section.len();
    for i in 0..n {
        faces.push(Face { pts: vec![b(i), b((i + 1) % n), apex], material: 0.0 });
    }
    let patches: Vec<Patch> = faces.iter().map(|f| Patch { pts: f.pts.clone(), material: f.material }).collect();
    if signed_volume(&patches) < 0.0 {
        for x in &mut faces {
            x.pts.reverse();
        }
    }
    faces
}

/// The faces' triangles in the part's coordinates (cuts.ts worldTris).
fn world_tris(faces: &[Face], m: &Mat) -> Vec<f64> {
    let moved: Vec<Face> = faces.iter().map(|f| Face { pts: f.pts.iter().map(|p| apply(m, p)).collect(), material: 0.0 }).collect();
    tris_of(&moved)
}

/// The cut a command opened: pushed whether or not it could be made (None keeps CUTEND balanced).
fn push_cut(rt: &mut dyn Rt, cut: Option<Cut>) {
    rt.rt().model.cutting.stack.push(cut);
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Form {
    Plain,
    Two,
    Three,
}

/// The plane of a CUTPLANE, in the part's coordinates, kept where its side leaves (cuts.ts planeOf).
fn plane_of(rt: &mut dyn Rt, name: &str, nums: &[f64], form: Form) -> Option<Cut> {
    let m = rt.rt().space.current();
    let plain = form == Form::Plain || (form == Form::Two && nums.len() > 2);
    // no values or one is an angle; CUTPLANE{2} with two values is an angle and its status
    let angle_form = nums.len() <= 1 || (form == Form::Two && nums.len() == 2);
    let at = |i: usize| nums.get(i).copied();
    let p: [Vec3; 3] = if angle_form {
        // the plane through the x axis, tilted by the angle from the x-y plane
        let a = (at(0).unwrap_or(0.0) * std::f64::consts::PI) / 180.0;
        [[0.0, 0.0, 0.0], [1.0, 0.0, 0.0], [0.0, js::cos(a), js::sin(a)]]
    } else if nums.len() == 2 {
        // intercepts x and y, with the plane parallel to z
        [[nums[0], 0.0, 0.0], [0.0, nums[1], 0.0], [nums[0], 0.0, 1.0]]
    } else {
        [[at(0).unwrap_or(0.0), 0.0, 0.0], [0.0, at(1).unwrap_or(0.0), 0.0], [0.0, 0.0, at(2).unwrap_or(0.0)]]
    };
    // side 0 removes the part above the plane, side 1 the part below; plain CUTPLANE ignores it when five values are given
    let side = if plain {
        if nums.len() == 4 {
            nums[3]
        } else {
            0.0
        }
    } else {
        at(3).unwrap_or(0.0)
    };
    let w: [Vec3; 3] = [apply(&m, &p[0]), apply(&m, &p[1]), apply(&m, &p[2])];
    let mut normal = cross(&sub(&w[1], &w[0]), &sub(&w[2], &w[0]));
    if !(len(&normal) > 1e-12) {
        rt.warn(&crate::jsx::ascii(&format!("{name}: the plane is undefined (two or more zeros)")));
        return None;
    }
    normal = unit(&normal);
    // the points' cross product turns with the mirror; the local side's normal is its sign times that
    if det(&m) < 0.0 {
        normal = scale(&normal, -1.0);
    }
    let above = if side >= 0.5 { scale(&normal, -1.0) } else { normal };
    Some(Cut::Plane(PlaneCut { n: above, k: dot(&above, &w[0]) }))
}

/// A prism cut from its section (local x, y) between lo and hi along dir; None where lo or hi is open.
fn prism_cut(rt: &mut dyn Rt, section: &[Vec2], lo: Option<f64>, hi: Option<f64>, dir: &[f64]) -> Option<Cut> {
    if section.len() < 3 || !(len(dir) > 0.0) {
        return None;
    }
    if let (Some(l), Some(h)) = (lo, hi) {
        if !(h > l) {
            return None;
        }
    }
    let m = rt.rt().space.current();
    let mut spend = |n: f64| rt.spend(n);
    let pieces = prism_pieces(section, lo, hi, &frame_of(dir), &m, &mut spend);
    if pieces.is_empty() {
        None
    } else {
        Some(Cut::Convex(pieces))
    }
}

/// The rows of x, y pairs from `from`, `count` of them (cuts.ts rowsAt), `width` values each.
fn rows_at(nums: &[f64], from: usize, count: f64, width: usize) -> Vec<Vec2> {
    let mut out = Vec::new();
    let mut i = 0usize;
    while (i as f64) < count {
        let at0 = from + i * width;
        if at0 + 1 >= nums.len() {
            break;
        }
        out.push([nums[at0], nums[at0 + 1]]);
        i += 1;
    }
    out
}

fn num_at(nums: &[f64], i: usize, dflt: f64) -> f64 {
    nums.get(i).copied().unwrap_or(dflt)
}

/// A plane command: CUTPLANE, CUTPLANE{2}, CUTPLANE{3}.
fn plane_command(rt: &mut dyn Rt, args: &[Expr], name: &str, form: Form) {
    let nums = rt.numbers(args, 0);
    let cut = plane_of(rt, name, &nums, form);
    push_cut(rt, cut);
}
fn cut_plane(rt: &mut dyn Rt, args: &[Expr]) {
    plane_command(rt, args, "CUTPLANE", Form::Plain)
}
fn cut_plane2(rt: &mut dyn Rt, args: &[Expr]) {
    plane_command(rt, args, "CUTPLANE{2}", Form::Two)
}
fn cut_plane3(rt: &mut dyn Rt, args: &[Expr]) {
    plane_command(rt, args, "CUTPLANE{3}", Form::Three)
}

/// CUTPOLY n, rows of x, y [, dx, dy, dz]: an infinite prism along z (or the given direction).
fn cut_poly(rt: &mut dyn Rt, args: &[Expr]) {
    let nums = rt.numbers(args, 0);
    let n = js::round(num_at(&nums, 0, 0.0));
    let cap = corner_cap(rt.room());
    let pts = rows_at(&nums, 1, js::min(n, cap), 2);
    let dir: Vec<f64> = if (nums.len() as f64) >= 1.0 + 2.0 * n + 3.0 { js::slice(&nums, 1.0 + 2.0 * n, 4.0 + 2.0 * n) } else { vec![0.0, 0.0, 1.0] };
    let cut = prism_cut(rt, &pts, None, None, &dir);
    push_cut(rt, cut);
}

/// CUTPOLYA n, status, d, rows of x, y, mask [, dx, dy, dz]: a prism from 0 to d, infinite when d is 0.
fn cut_polya(rt: &mut dyn Rt, args: &[Expr]) {
    let nums = rt.numbers(args, 0);
    let n = js::round(num_at(&nums, 0, 0.0));
    let d = num_at(&nums, 2, 0.0);
    let cap = corner_cap(rt.room());
    let pts = rows_at(&nums, 3, js::min(n, cap), 3);
    let dir: Vec<f64> = if (nums.len() as f64) >= 3.0 + 3.0 * n + 3.0 { js::slice(&nums, 3.0 + 3.0 * n, 6.0 + 3.0 * n) } else { vec![0.0, 0.0, 1.0] };
    let (lo, hi) = if d == 0.0 { (None, None) } else { (Some(js::min(0.0, d)), Some(js::max(0.0, d))) };
    let cut = prism_cut(rt, &pts, lo, hi, &dir);
    push_cut(rt, cut);
}

/// CUTSHAPE d [, status]: a block d thick along x, unbounded along y and standing above the x-y plane.
fn cut_shape(rt: &mut dyn Rt, args: &[Expr]) {
    let nums = rt.numbers(args, 0);
    let d = num_at(&nums, 0, 0.0);
    let cut = if d == 0.0 {
        None
    } else {
        let m = rt.rt().space.current();
        let lo = js::min(0.0, d);
        let hi = js::max(0.0, d);
        Some(Cut::Convex(vec![vec![half_space_of(&m, &[hi, 0.0, 0.0], &[1.0, 0.0, 0.0]), half_space_of(&m, &[lo, 0.0, 0.0], &[-1.0, 0.0, 0.0]), half_space_of(&m, &[0.0, 0.0, 0.0], &[0.0, 0.0, -1.0])]]))
    };
    push_cut(rt, cut);
}

/// CUTFORM n, method, status, rx, ry, rz, d, rows of x, y, mask [, mat]: a prism, pyramid or wedge (cuts.ts cutForm).
fn cut_form(rt: &mut dyn Rt, args: &[Expr]) {
    let nums = rt.numbers(args, 0);
    let n = js::round(num_at(&nums, 0, 0.0));
    let method = js::round(num_at(&nums, 1, 1.0));
    let status = js::round(num_at(&nums, 2, 0.0));
    let r: Vec3 = [num_at(&nums, 3, 0.0), num_at(&nums, 4, 0.0), num_at(&nums, 5, 0.0)];
    let d = num_at(&nums, 6, 0.0);
    let bits = js::to_int32(status);
    let width = if bits & 256 != 0 { 4 } else { 3 };
    let cap = corner_cap(rt.room());
    let section = rows_at(&nums, 7, js::min(n, cap), width);
    // status bits 8 and 16 set the limit: both clear finite (0 to d), 16 alone semi-infinite (back to -INF), both infinite
    let j4 = bits & 8 != 0;
    let j5 = bits & 16 != 0;
    // a None end is open: infinite leaves both, semi-infinite only the end at d
    let (lo, hi) = if j4 && j5 {
        (None, None)
    } else if !j4 && j5 {
        (None, Some(d))
    } else {
        (Some(js::min(0.0, d)), Some(js::max(0.0, d)))
    };
    let cut = if method == 1.0 {
        prism_cut(rt, &section, lo, hi, &r)
    } else if method == 2.0 {
        let l = len(&r);
        if !(l > 0.0) || section.len() < 3 {
            None
        } else {
            let m = rt.rt().space.current();
            Some(Cut::Pyramid(PyramidCut { m, base: section, apex: if j4 && j5 { None } else { Some(r) }, dir: unit(&r) }))
        }
    } else {
        rt.warn(&crate::jsx::ascii("CUTFORM: the wedge method is not cut yet"));
        None
    };
    push_cut(rt, cut);
}

fn cut_end(rt: &mut dyn Rt, _args: &[Expr]) {
    if rt.rt().model.cutting.stack.is_empty() {
        rt.warn(&crate::jsx::ascii("CUTEND without a cut"));
    } else {
        rt.rt().model.cutting.stack.pop();
    }
}

// ---- groups --------------------------------------------------------------------------------------------

/// The name of a group given as a string, a handle or a bare word the script never set (cuts.ts groupKey).
fn group_key(rt: &mut dyn Rt, e: &Expr) -> Option<Units> {
    let v = rt.value(e);
    if let GdlValue::Str(s) = &v {
        return Some(crate::jsx::to_upper(s));
    }
    if let Expr::Ref(lv) = e {
        if lv.path.is_empty() {
            return Some(crate::jsx::to_upper(&crate::jsx::ascii(&lv.name)));
        }
    }
    None
}

fn bodies_of(rt: &mut dyn Rt, e: &Expr) -> Vec<Body> {
    let Some(key) = group_key(rt, e) else {
        rt.warn(&crate::jsx::ascii("group: not a group name"));
        return Vec::new();
    };
    match rt.rt().model.groups.get(&key).cloned() {
        Some(b) => b,
        None => {
            let mut what = crate::jsx::ascii("group: no group ");
            what.extend_from_slice(&key);
            rt.warn(&what);
            Vec::new()
        }
    }
}

/// Makes a group under a handle the function returns (cuts.ts newGroup).
fn new_group(rt: &mut dyn Rt, bodies: Vec<Body>) -> Units {
    let seq = {
        let cutting = &mut rt.rt().model.cutting;
        cutting.seq += 1;
        cutting.seq
    };
    let key = crate::jsx::ascii(&format!("#GROUP{seq}"));
    rt.rt().model.groups.insert(key.clone(), bodies);
    key
}

/// GROUP "name" … ENDGROUP: the bodies made between are kept in the frame they were made in. A macro called in a definition may
/// define groups of its own, each kept apart; what it draws or places goes to the group around it. A cut opened in the definition
/// cuts its bodies; one open around it waits for PLACEGROUP.
fn group_cmd(rt: &mut dyn Rt, args: &[Expr]) {
    let raw = if args.is_empty() { Vec::new() } else { rt.string(&args[0]) };
    let name = crate::jsx::to_upper(&raw);
    let m = rt.rt().space.current();
    let snapshot = rt.rt().space.snapshot();
    rt.rt().model.brep = Default::default();
    let cutting = &mut rt.rt().model.cutting;
    let previous = cutting.hook.clone();
    cutting.open.push((previous, snapshot));
    let inv = inv_affine(&m);
    cutting.hook = CutHook::Local { inv, flip: det(&m) < 0.0, from: cutting.stack.len() };
    rt.rt().model.defining.push(super::runtime::Defining { name, bodies: Vec::new() });
}

fn endgroup(rt: &mut dyn Rt, _args: &[Expr]) {
    let Some(g) = rt.rt().model.defining.pop() else {
        rt.warn(&crate::jsx::ascii("ENDGROUP without a GROUP"));
        return;
    };
    let r = rt.rt();
    r.model.brep = Default::default();
    r.model.groups.insert(g.name, g.bodies);
    let cutting = &mut r.model.cutting;
    let began = cutting.open.pop();
    // the transformations a definition leaves on the stack are its own: the script goes on from the stack it had at GROUP
    match began {
        Some((hook, space)) => {
            cutting.hook = hook;
            r.space.reset(&space);
        }
        None => cutting.hook = CutHook::Stack,
    }
}

fn place_body(rt: &mut dyn Rt, b: &Body) {
    let local: Vec<LocalFace> = b.faces.iter().map(|f| LocalFace { pts: f.pts.iter().map(|p| p.to_vec()).collect(), material: f.material }).collect();
    let r = rt.rt();
    r.model.body(&r.space, &local, b.closed);
}

fn placegroup(rt: &mut dyn Rt, args: &[Expr]) {
    let Some(a) = args.first() else { return };
    let bodies = bodies_of(rt, a);
    for b in &bodies {
        place_body(rt, b);
    }
}

fn killgroup(rt: &mut dyn Rt, args: &[Expr]) {
    let Some(a) = args.first() else { return };
    if let Some(key) = group_key(rt, a) {
        rt.rt().model.groups.insert(key, Vec::new());
    }
}

/// The bodies of a group as closed soups of triangles, one each, or None when a body is open (cuts.ts soupsOf).
fn soups_of(bodies: &[Body]) -> Option<Vec<Vec<f64>>> {
    if bodies.iter().any(|b| !b.closed) {
        return None;
    }
    Some(bodies.iter().map(|b| tris_of(&b.faces)).collect())
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Op {
    Add,
    Sub,
    Isect,
}

impl Op {
    fn name(self) -> &'static str {
        match self {
            Op::Add => "add",
            Op::Sub => "sub",
            Op::Isect => "isect",
        }
    }
}

/// ADDGROUP, SUBGROUP, ISECTGROUP: the boolean of two groups, as a new group (cuts.ts operate).
fn operate(rt: &mut dyn Rt, args: &[Expr], op: Op) -> Units {
    let b1 = if !args.is_empty() { bodies_of(rt, &args[0]) } else { Vec::new() };
    let b2 = if args.len() > 1 { bodies_of(rt, &args[1]) } else { Vec::new() };
    let trailing = rt.numbers(args, 2);
    let material_id = js::round(trailing.get(1).copied().unwrap_or(0.0));
    let out = if b1.is_empty() || b2.is_empty() {
        // with an empty operand a sum is the other one, a difference is the first one, an intersection nothing
        match op {
            Op::Add => [b1, b2].concat(),
            Op::Sub => b1,
            Op::Isect => Vec::new(),
        }
    } else {
        boolean_bodies(rt, op, &b1, &b2, material_id)
    };
    new_group(rt, out)
}

/// What is left of an open surface outside each closed cutter, one after another (cuts.ts trimmedByAll).
fn trimmed_by_all(surface: &[f64], cutters: &[&[f64]], cos: f64) -> Option<Vec<f64>> {
    let mut left = surface.to_vec();
    for c in cutters {
        if !left.is_empty() {
            left = rodeo_csg::trimmed(&left, c, false, f64::INFINITY, cos)?.triangles;
        }
    }
    Some(left)
}

fn boolean_bodies(rt: &mut dyn Rt, op: Op, b1: &[Body], b2: &[Body], material_id: f64) -> Vec<Body> {
    let fallback = |rt: &mut dyn Rt| -> Vec<Body> {
        rt.warn(&crate::jsx::ascii(&format!("group {}: a group is open or the boolean failed, the groups are kept as they are", op.name())));
        match op {
            Op::Add => [b1.to_vec(), b2.to_vec()].concat(),
            Op::Sub => b1.to_vec(),
            Op::Isect => Vec::new(),
        }
    };
    // an open body of the first group (a sheet) keeps the part of its surface outside the second group's solids, or inside them
    let first = if op == Op::Add { soups_of(b1) } else { Some(b1.iter().map(|b| tris_of(&b.faces)).collect::<Vec<_>>()) };
    let (Some(s1), Some(s2)) = (first, soups_of(b2)) else { return fallback(rt) };
    let total: usize = s1.iter().chain(&s2).map(Vec::len).sum();
    rt.spend((total / 9) as f64);
    if over_limit(total) {
        rt.hand("a group's boolean past 300,000 triangles is the TypeScript's");
        return Vec::new();
    }
    let cos = js::cos(CREASE);
    let tools: Vec<&[f64]> = s2.iter().map(Vec::as_slice).collect();
    // a difference and an intersection are taken of each body of the first group by itself: its bodies may touch (a window
    // frame's four members), and a soup with two faces back to back is no solid
    let res: Option<Vec<Vec<f64>>> = match op {
        Op::Add => {
            let all: Vec<&[f64]> = s1.iter().map(Vec::as_slice).chain(tools.iter().copied()).collect();
            rodeo_csg::union(&all, f64::INFINITY, cos).map(|r| vec![r.triangles])
        }
        Op::Sub => s1
            .iter()
            .zip(b1)
            .map(|(s, b)| if b.closed { rodeo_csg::subtract(s, &tools, f64::INFINITY, cos).map(|r| r.triangles) } else { trimmed_by_all(s, &tools, cos) })
            .collect(),
        Op::Isect => {
            let tool = if tools.len() > 1 { rodeo_csg::union(&tools, f64::INFINITY, cos).map(|r| r.triangles) } else { Some(s2[0].clone()) };
            tool.and_then(|t| {
                s1.iter()
                    .zip(b1)
                    .map(|(s, b)| {
                        if b.closed {
                            rodeo_csg::intersect(&[s.as_slice(), t.as_slice()], f64::INFINITY, cos).map(|r| r.triangles)
                        } else {
                            rodeo_csg::trimmed(s, &t, true, f64::INFINITY, cos).map(|r| r.triangles)
                        }
                    })
                    .collect()
            })
        }
    };
    let Some(res) = res else { return fallback(rt) };
    let fb = if material_id > 0.0 {
        material_id
    } else {
        b1.first().and_then(|b| b.faces.first()).map_or(0.0, |f| f.material)
    };
    let set1: Vec<Face> = b1.iter().flat_map(|b| b.faces.iter().cloned()).collect();
    let set2: Vec<Face> = b2.iter().flat_map(|b| b.faces.iter().cloned()).collect();
    res.iter()
        .enumerate()
        .map(|(i, t)| Body { faces: mesh_faces(t, &[set1.as_slice(), set2.as_slice()], fb), closed: op == Op::Add || b1[i].closed })
        .filter(|b| !b.faces.is_empty())
        .collect()
}

/// SWEEPGROUP and ISECTLINES are not built yet: the group comes back as its first operand, or empty.
fn not_built(rt: &mut dyn Rt, args: &[Expr], name: &str) -> Units {
    rt.warn(&crate::jsx::ascii(&format!("{name} is not built yet")));
    let bodies = match args.first() {
        Some(a) => bodies_of(rt, a),
        None => Vec::new(),
    };
    new_group(rt, bodies)
}

/// CREATEGROUPWITHMATERIAL(group, what, pen, material): a new group of the group's bodies, in another pen (`what` has 1), which
/// bodies don't keep, or all in one material (`what` has 2).
fn recoloured(rt: &mut dyn Rt, args: &[Expr]) -> Units {
    let mut bodies = match args.first() {
        Some(a) => bodies_of(rt, a),
        None => Vec::new(),
    };
    let n = rt.numbers(args, 1);
    let material = js::round(n.get(2).copied().unwrap_or(0.0));
    if (js::round(n.first().copied().unwrap_or(0.0)) / 2.0).floor() % 2.0 == 1.0 && material > 0.0 {
        for f in bodies.iter_mut().flat_map(|b| b.faces.iter_mut()) {
            f.material = material;
        }
    }
    new_group(rt, bodies)
}

/// The group functions (ADDGROUP, SUBGROUP, ISECTGROUP, ISECTLINES, SWEEPGROUP), as functions.ts's table has them.
/// None for a name this module doesn't have.
pub fn group_function(name: &str, rt: &mut dyn Rt, args: &[Expr]) -> Option<GdlValue> {
    Some(match name {
        "ADDGROUP" => text(operate(rt, args, Op::Add)),
        "SUBGROUP" => text(operate(rt, args, Op::Sub)),
        "ISECTGROUP" => text(operate(rt, args, Op::Isect)),
        "CREATEGROUPWITHMATERIAL" => text(recoloured(rt, args)),
        "ISECTLINES" => text(not_built(rt, args, "ISECTLINES")),
        "SWEEPGROUP" => text(not_built(rt, args, "SWEEPGROUP")),
        _ => return None,
    })
}

/// The commands of this module, by their upper-case names with any {n} suffix.
pub fn command_of(name: &str) -> Option<Command> {
    Some(match name {
        "CUTPLANE" => cut_plane as Command,
        "CUTPLANE{2}" => cut_plane2,
        "CUTPLANE{3}" => cut_plane3,
        "CUTPOLY" => cut_poly,
        "CUTPOLYA" => cut_polya,
        "CUTSHAPE" => cut_shape,
        "CUTFORM" | "CUTFORM{2}" => cut_form,
        "CUTEND" => cut_end,
        "GROUP" => group_cmd,
        "ENDGROUP" => endgroup,
        "PLACEGROUP" => placegroup,
        "KILLGROUP" => killgroup,
        _ => return None,
    })
}

use rodeo_format::Value;

// ---- probes (operations 328 to 335): the pure pieces, for the check against cuts.ts ------------------------------

fn g3(c: &[f64]) -> Vec3 {
    [c.first().copied().unwrap_or(f64::NAN), c.get(1).copied().unwrap_or(f64::NAN), c.get(2).copied().unwrap_or(f64::NAN)]
}

/// A face as the probes take it: { pts: [[x, y, z]…], material }.
fn read_face(f: &Value) -> Face {
    Face {
        pts: f.get("pts").as_arr().unwrap_or(&[]).iter().map(|p| g3(&p.nums().unwrap_or_default())).collect(),
        material: f.get("material").as_f64().unwrap_or(f64::NAN),
    }
}

/// A body as the probes take it: { closed, faces: [face…] }.
fn read_body(v: &Value) -> Body {
    Body { faces: v.get("faces").as_arr().unwrap_or(&[]).iter().map(read_face).collect(), closed: v.get("closed").as_bool().unwrap_or(false) }
}

fn face_value(f: &Face) -> Value {
    Value::Obj(vec![("pts".into(), Value::Arr(f.pts.iter().map(|p| Value::Nums(p.to_vec())).collect())), ("material".into(), Value::Num(f.material))])
}

fn faces_value(fs: &[Face]) -> Value {
    Value::Arr(fs.iter().map(face_value).collect())
}

fn body_value(b: &Body) -> Value {
    Value::Obj(vec![("closed".into(), Value::Bool(b.closed)), ("faces".into(), faces_value(&b.faces))])
}

fn section_of(v: &Value) -> Vec<Vec2> {
    v.as_arr().unwrap_or(&[]).iter().map(|p| {
        let c = p.nums().unwrap_or_default();
        [c.first().copied().unwrap_or(f64::NAN), c.get(1).copied().unwrap_or(f64::NAN)]
    }).collect()
}

fn mat_of(v: &Value) -> Mat {
    let c = v.nums().unwrap_or_default();
    let mut m = [0.0; 12];
    for (i, x) in m.iter_mut().enumerate() {
        *x = c.get(i).copied().unwrap_or(f64::NAN);
    }
    m
}

/// A half-space or plane as [n0, n1, n2, k].
fn half_of(v: &Value) -> HalfSpace {
    let c = v.nums().unwrap_or_default();
    HalfSpace { n: g3(&c), k: c.get(3).copied().unwrap_or(f64::NAN) }
}

/// The probes of the cut pieces, each as cuts.ts's function gives it (archicadGdl3dWasm.check.ts compares them):
///   328 clipPlane([body, [n0, n1, n2, k]]) → [body…]            329 capFaces([loops, n, material]) → [face…]
///   330 subtractConvex([body, [[n0, n1, n2, k]…]]) → [body…]    331 convexPieces(section) → [[i, j, k…]…]
///   332 prismPieces([section, lo, hi, dir, m]) → [[[n0, n1, n2, k]…]…]
///   333 pyramidFaces([section, apex]) → [face…]                 334 meshFaces([tris, [[face…]…], fallback]) → [face…]
///   335 invAffine(m) → the 12 numbers
pub fn probe(op: u32, input: &Value) -> Result<Value, String> {
    let mut noop = |_: f64| {};
    Ok(match op {
        328 => {
            let body = read_body(input.at(0));
            let p = half_of(input.at(1));
            let plane = PlaneCut { n: p.n, k: p.k };
            Value::Arr(clip_plane(&body, plane, &mut noop).iter().map(body_value).collect())
        }
        329 => {
            let loops: Vec<Vec<Vec3>> = input.at(0).as_arr().unwrap_or(&[]).iter().map(|l| l.as_arr().unwrap_or(&[]).iter().map(|p| g3(&p.nums().unwrap_or_default())).collect()).collect();
            let n = g3(&input.at(1).nums().unwrap_or_default());
            let material = input.at(2).as_f64().unwrap_or(f64::NAN);
            faces_value(&cap_faces(&loops, n, material, &mut noop))
        }
        330 => {
            let body = read_body(input.at(0));
            let piece: ConvexPiece = input.at(1).as_arr().unwrap_or(&[]).iter().map(half_of).collect();
            Value::Arr(subtract_convex(&body, &piece, &mut noop).iter().map(body_value).collect())
        }
        331 => {
            let section = section_of(input.at(0));
            Value::Arr(convex_pieces(&section, &mut noop).into_iter().map(|p| Value::Nums(p.into_iter().map(|i| i as f64).collect())).collect())
        }
        332 => {
            let section = section_of(input.at(0));
            let lo = input.at(1).as_f64();
            let hi = input.at(2).as_f64();
            let dir = input.at(3).nums().unwrap_or_default();
            let m = mat_of(input.at(4));
            let pieces = prism_pieces(&section, lo, hi, &frame_of(&dir), &m, &mut noop);
            Value::Arr(pieces.iter().map(|p| Value::Arr(p.iter().map(|h| Value::Nums(vec![h.n[0], h.n[1], h.n[2], h.k])).collect())).collect())
        }
        333 => {
            let section = section_of(input.at(0));
            let apex = g3(&input.at(1).nums().unwrap_or_default());
            faces_value(&pyramid_faces(&section, apex, &mut noop))
        }
        334 => {
            let tris = input.at(0).nums().unwrap_or_default();
            let sets: Vec<Vec<Face>> = input.at(1).as_arr().unwrap_or(&[]).iter().map(|s| s.as_arr().unwrap_or(&[]).iter().map(read_face).collect()).collect();
            let fallback = input.at(2).as_f64().unwrap_or(f64::NAN);
            let refs: Vec<&[Face]> = sets.iter().map(|s| s.as_slice()).collect();
            faces_value(&mesh_faces(&tris, &refs, fallback))
        }
        335 => Value::Nums(inv_affine(&mat_of(input)).to_vec()),
        _ => return Err(format!("no cuts operation {op}")),
    })
}
