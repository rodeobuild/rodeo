//! extractShapes.ts in Rust: `joined` (op 801), which chains straight pieces into curves, and the rest of the extract
//! tools (ops 802 to 812): a solid's edges (pieces, nearestPiece, wholeEdges), an edge's points (circleCentre, edgeLoci,
//! onePerPlace), a face's parts (trianglesOf, ringsOf), the faces at a pick (facesAt, allFaces) and the iso-parametric
//! curve through one (isoCurve), and a picking's edge list held under a key for nearestPiece (ops 813 to 815). autoHybridShapes.ts uses `joined` too (its own copy in auto.rs keys it differently).
//! Each port runs the TypeScript's operations in the same order, so its values are the same to the bit. The welds, faces
//! and crossings come from solid.rs and pack.rs.

use crate::pack::{add, cross, crossing_of_plane, dot, length, scale, sub, unit, Tri, V3};
use crate::solid::{self, face_of, face_value, read_face, tangent_faces, welded, Face, Pick, Welded};
use rodeo_format::js;
use rodeo_format::wasm::{hold, release, to_typescript};
use rodeo_format::{Key, Value};
use std::cell::RefCell;
use std::collections::{HashMap, HashSet};

thread_local! {
    /// The edge lists held under a key (ops 813 to 815): the module keeps each one until it is dropped, or the module is
    /// started afresh. A key the module does not keep answers -1 to nearestPiece, and the TypeScript holds it again.
    static HELD_PIECES: RefCell<HashMap<u64, Vec<SEdge>>> = RefCell::new(HashMap::new());
}

/// The key at input position 0: a whole number the TypeScript handed out.
fn held_key(input: &Value) -> Result<u64, String> {
    match input.at(0) {
        Value::Num(n) if *n >= 0.0 && n.fract() == 0.0 && *n < 9.0e15 => Ok(*n as u64),
        _ => Err("the held key is a whole number".to_string()),
    }
}

/// the most a faceted curve turns from one piece to the next, the same as the most a smooth surface folds
const MOST_TURN: f64 = (20.0 * std::f64::consts::PI) / 180.0;
/// the least a turn counts as one (a straight run turns by less)
const LEAST_TURN: f64 = (0.05 * std::f64::consts::PI) / 180.0;
/// how different in length a faceted curve's pieces can be
const PIECE_RATIO: f64 = 1.6;
/// how far off its circle a point of a circular edge can lie, as a share of the radius
const CIRCLE_SHARE: f64 = 0.005;

/// A curve: its points, and whether it closes.
#[derive(Clone, Debug, PartialEq)]
pub struct Curve {
    pub points: Vec<V3>,
    pub closed: bool,
}

/// Map key for a point at a tolerance: each coordinate rounded to whole steps (the TypeScript's keyMaker, whose string
/// tells numbers apart as JavaScript does: -0 is 0, and every NaN is the one key).
fn key_of(p: V3, tol: f64) -> [u64; 3] {
    let mut out = [0u64; 3];
    for k in 0..3 {
        let v = js::round(p[k] / tol) + 0.0;
        out[k] = if v.is_nan() {
            1
        } else if v == 0.0 {
            0
        } else {
            v.to_bits()
        };
    }
    out
}

/// A curve without the points that lie on the straight between their neighbours (withoutSpare).
fn without_spare(points: Vec<V3>, closed: bool) -> Curve {
    let n = points.len();
    let mut kept = Vec::with_capacity(n);
    for i in 0..n {
        let p = points[i];
        let keep = if !closed && (i == 0 || i == n - 1) {
            true
        } else {
            let a = unit(sub(p, points[(i + n - 1) % n]));
            let b = unit(sub(points[(i + 1) % n], p));
            dot(a, b) < 0.999999
        };
        if keep {
            kept.push(p);
        }
    }
    Curve { points: kept, closed }
}

/// Straight pieces joined end to end, through each point just two of them share: where more meet, a curve stops.
/// Points are keyed at max(size × 1e-6, 1e-4); lists keep their insertion order, as the TypeScript Map does.
pub fn joined(segments: &[(V3, V3)], size: f64) -> Vec<Curve> {
    let tol = js::max(size * 1e-6, 1e-4);
    let mut index: HashMap<[u64; 3], usize> = HashMap::new();
    let mut keys: Vec<[u64; 3]> = Vec::new();
    let mut lists: Vec<Vec<usize>> = Vec::new();
    let mut add_to = |k: [u64; 3], i: usize, index: &mut HashMap<[u64; 3], usize>| {
        let slot = match index.get(&k) {
            Some(&s) => s,
            None => {
                keys.push(k);
                lists.push(Vec::new());
                index.insert(k, keys.len() - 1);
                keys.len() - 1
            }
        };
        lists[slot].push(i);
    };
    for (i, s) in segments.iter().enumerate() {
        for p in [s.0, s.1] {
            add_to(key_of(p, tol), i, &mut index);
        }
    }
    let mut used = vec![false; segments.len()];
    let follow = |start: [u64; 3], used: &mut Vec<bool>| -> Option<Curve> {
        let first = {
            let list = &lists[index[&start]];
            list.iter().copied().find(|&i| !used[i])?
        };
        let mut points: Vec<V3> = Vec::new();
        let mut tip = start;
        let mut piece = Some(first);
        while let Some(pc) = piece {
            used[pc] = true;
            let (a, b) = segments[pc];
            let far = if key_of(a, tol) == tip { b } else { a };
            if points.is_empty() {
                points.push(if key_of(a, tol) == tip { a } else { b });
            }
            points.push(far);
            tip = key_of(far, tol);
            piece = match index.get(&tip) {
                Some(&slot) if lists[slot].len() == 2 => lists[slot].iter().copied().find(|&i| !used[i]),
                _ => None,
            };
        }
        let closed = points.len() > 3 && key_of(points[0], tol) == key_of(points[points.len() - 1], tol);
        if closed {
            points.pop();
        }
        Some(without_spare(points, closed))
    };
    let mut out = Vec::new();
    // from the points where curves end first, so a closed one isn't started halfway along another
    for slot in 0..keys.len() {
        if lists[slot].len() == 2 {
            continue;
        }
        let k = keys[slot];
        while let Some(c) = follow(k, &mut used) {
            out.push(c);
        }
    }
    for slot in 0..keys.len() {
        let k = keys[slot];
        while let Some(c) = follow(k, &mut used) {
            out.push(c);
        }
    }
    out
}

/// A solid's edge as extractShapes' SolidEdge has it: its ends, the two faces' normals, the way each face runs from it
/// and whether it is convex.
#[derive(Clone, Copy, Debug)]
pub struct SEdge {
    pub a: V3,
    pub b: V3,
    pub n1: V3,
    pub n2: V3,
    pub d1: V3,
    pub d2: V3,
    pub convex: bool,
}

/// An edge as the TypeScript's object: a, b, n1, n2, d1, d2, convex, in that order.
fn edge_value(e: &SEdge) -> Value {
    Value::Obj(vec![
        (Key::from("a"), Value::Nums(e.a.to_vec())),
        (Key::from("b"), Value::Nums(e.b.to_vec())),
        (Key::from("n1"), Value::Nums(e.n1.to_vec())),
        (Key::from("n2"), Value::Nums(e.n2.to_vec())),
        (Key::from("d1"), Value::Nums(e.d1.to_vec())),
        (Key::from("d2"), Value::Nums(e.d2.to_vec())),
        (Key::from("convex"), Value::Bool(e.convex)),
    ])
}

/// Edges from their 19 numbers each (solid.rs's solid_edges, and the TypeScript's edgesArg): a, b, n1, n2, d1, d2 and
/// convex as 1 or 0.
fn read_edges(f: &[f64]) -> Vec<SEdge> {
    let v3 = |i: usize| -> V3 { [f[i], f[i + 1], f[i + 2]] };
    (0..f.len() / 19)
        .map(|k| {
            let i = 19 * k;
            SEdge { a: v3(i), b: v3(i + 3), n1: v3(i + 6), n2: v3(i + 9), d1: v3(i + 12), d2: v3(i + 15), convex: f[i + 18] == 1.0 }
        })
        .collect()
}

/// The points of a flat list of corners, three numbers each.
fn points_of(f: &[f64]) -> Vec<V3> {
    f.chunks_exact(3).map(|t| [t[0], t[1], t[2]]).collect()
}

/// pieces(flat triangles): every edge to extract (extractShapes' pieces): a closed solid's creases, and on an open
/// surface its rim as well. When no side has just one face, the creases are solid.rs's solid_edges.
pub fn pieces(flat: &[f64]) -> Result<Vec<SEdge>, String> {
    let (_tol, points, list) = solid::stitched(flat)?;
    struct Side {
        p: usize,
        q: usize,
        n: Vec<V3>,
        third: Vec<usize>,
    }
    // sides in the order first met, keyed by their sorted corners
    let mut index: HashMap<(usize, usize), usize> = HashMap::new();
    let mut sides: Vec<Side> = Vec::new();
    for t in &list {
        let n = unit(cross(sub(points[t[1]], points[t[0]]), sub(points[t[2]], points[t[0]])));
        for k in 0..3 {
            let (p, q, third) = (t[k], t[(k + 1) % 3], t[(k + 2) % 3]);
            let key = if p < q { (p, q) } else { (q, p) };
            let at = match index.get(&key) {
                Some(&i) => i,
                None => {
                    sides.push(Side { p, q, n: Vec::new(), third: Vec::new() });
                    index.insert(key, sides.len() - 1);
                    sides.len() - 1
                }
            };
            sides[at].n.push(n);
            sides[at].third.push(third);
        }
    }
    if !sides.iter().any(|v| v.n.len() == 1) {
        return Ok(read_edges(&solid::solid_edges(flat)?));
    }
    let cos_most = js::cos(MOST_TURN);
    let kept: Vec<&Side> = sides.iter().filter(|v| v.n.len() == 1 || (v.n.len() == 2 && dot(v.n[0], v.n[1]) <= cos_most)).collect();
    // pieces running straight on between the same faces are one edge
    let mut at: HashMap<usize, Vec<usize>> = HashMap::new();
    for (i, e) in kept.iter().enumerate() {
        for v in [e.p, e.q] {
            at.entry(v).or_default().push(i);
        }
    }
    let same = |u: V3, v: V3| dot(u, v) > 0.99999;
    let mut used = vec![false; kept.len()];
    let mut out: Vec<SEdge> = Vec::new();
    for i in 0..kept.len() {
        if used[i] {
            continue;
        }
        used[i] = true;
        let e = kept[i];
        let dir = unit(sub(points[e.q], points[e.p]));
        let (n1, n2) = (e.n[0], e.n[e.n.len() - 1]);
        let grow = |from: usize, used: &mut Vec<bool>| -> usize {
            let mut tip = from;
            loop {
                let next = at.get(&tip).and_then(|list| {
                    list.iter().copied().find(|&j| {
                        if used[j] {
                            return false;
                        }
                        let o = kept[j];
                        let (m1, m2) = (o.n[0], o.n[o.n.len() - 1]);
                        dot(unit(sub(points[o.q], points[o.p])), dir).abs() > 0.99999 && ((same(m1, n1) && same(m2, n2)) || (same(m1, n2) && same(m2, n1)))
                    })
                });
                match next {
                    None => return tip,
                    Some(j) => {
                        used[j] = true;
                        tip = if kept[j].p == tip { kept[j].q } else { kept[j].p };
                    }
                }
            }
        };
        let b = grow(e.q, &mut used);
        let a = grow(e.p, &mut used);
        // across the edge in a face, toward that triangle's third corner
        let across = |n: V3, third: usize| -> V3 {
            let d = unit(cross(n, dir));
            if dot(d, sub(points[third], points[e.p])) >= 0.0 {
                d
            } else {
                scale(d, -1.0)
            }
        };
        let d1 = across(n1, e.third[0]);
        let d2 = across(n2, e.third[e.third.len() - 1]);
        let convex = e.n.len() == 2 && dot(d1, n2) < -1e-9;
        out.push(SEdge { a: points[a], b: points[b], n1, n2, d1, d2, convex });
    }
    Ok(out)
}

/// toSegment: how far a point is from a straight piece, to its nearest point on it.
fn to_segment(p: V3, a: V3, b: V3) -> f64 {
    let ab = sub(b, a);
    let t = js::min(1.0, js::max(0.0, dot(sub(p, a), ab) / js::max(dot(ab, ab), 1e-12)));
    length(sub(p, add(a, scale(ab, t))))
}

/// nearestPiece: the piece nearest a point, of any face (its index), or None for no pieces.
pub fn nearest_piece(edges: &[SEdge], point: V3) -> Option<usize> {
    let mut best: Option<usize> = None;
    let mut best_d = f64::INFINITY;
    for (i, e) in edges.iter().enumerate() {
        let d = to_segment(point, e.a, e.b);
        if d < best_d {
            best_d = d;
            best = Some(i);
        }
    }
    best
}

/// One edge as a person sees it: a straight piece, or the pieces of a faceted curve in order.
pub struct WholeEdge {
    pub pieces: Vec<usize>,
    pub points: Vec<V3>,
    pub closed: bool,
}

/// The state of wholeEdges: the pieces, the keys of their ends and the tolerance those keys are made at.
struct Whole<'a> {
    edges: &'a [SEdge],
    tol: f64,
    at: HashMap<[u64; 3], Vec<usize>>,
}

impl Whole<'_> {
    fn key(&self, p: V3) -> [u64; 3] {
        key_of(p, self.tol)
    }

    fn length_of(&self, i: usize) -> f64 {
        length(sub(self.edges[i].b, self.edges[i].a))
    }

    /// nextFrom: the piece that goes on from a far end `tip`, having come along `dir`: the least turn, within the limits.
    fn next_from(&self, i: usize, tip: V3, dir: V3, used: &[bool]) -> Option<usize> {
        let key_tip = self.key(tip);
        let mut best: Option<usize> = None;
        let mut best_turn = MOST_TURN;
        for &j in self.at.get(&key_tip).map(|v| v.as_slice()).unwrap_or(&[]) {
            if used[j] || j == i {
                continue;
            }
            let e = self.edges[j];
            let out = if self.key(e.a) == key_tip { sub(e.b, e.a) } else { sub(e.a, e.b) };
            let turn = js::acos(js::min(1.0, js::max(-1.0, dot(dir, unit(out)))));
            let (li, lj) = (self.length_of(i), self.length_of(j));
            let ratio = js::max(li, lj) / js::max(js::min(li, lj), 1e-9);
            if turn > LEAST_TURN && turn < best_turn && ratio < PIECE_RATIO {
                best = Some(j);
                best_turn = turn;
            }
        }
        best
    }

    /// walk: the pieces on from a piece's far end, in order (each marked used), and the points they reach.
    fn walk(&self, from: V3, to: V3, start: usize, used: &mut [bool]) -> (Vec<V3>, Vec<usize>) {
        let mut points: Vec<V3> = Vec::new();
        let mut list: Vec<usize> = Vec::new();
        let (mut piece, mut a, mut b) = (start, from, to);
        loop {
            let tip = b;
            let next = match self.next_from(piece, tip, unit(sub(b, a)), used) {
                Some(n) => n,
                None => return (points, list),
            };
            used[next] = true;
            let e = self.edges[next];
            let flip = self.key(e.a) != self.key(tip);
            let far = if flip { e.a } else { e.b };
            points.push(far);
            list.push(next);
            piece = next;
            a = tip;
            b = far;
        }
    }
}

/// wholeEdges: the pieces joined into whole edges, each piece in exactly one.
pub fn whole_edges(edges: &[SEdge], size: f64) -> Vec<WholeEdge> {
    let tol = js::max(size * 1e-6, 1e-4);
    let mut at: HashMap<[u64; 3], Vec<usize>> = HashMap::new();
    for (i, e) in edges.iter().enumerate() {
        for p in [e.a, e.b] {
            at.entry(key_of(p, tol)).or_default().push(i);
        }
    }
    let w = Whole { edges, tol, at };
    let mut used = vec![false; edges.len()];
    let mut out: Vec<WholeEdge> = Vec::new();
    for i in 0..edges.len() {
        if used[i] {
            continue;
        }
        used[i] = true;
        let e = edges[i];
        let (ahead_points, ahead_list) = w.walk(e.a, e.b, i, &mut used);
        let (mut behind_points, mut behind_list) = w.walk(e.b, e.a, i, &mut used);
        behind_points.reverse();
        behind_list.reverse();
        let mut points = behind_points;
        points.push(e.a);
        points.push(e.b);
        points.extend(ahead_points);
        let closed = points.len() > 3 && w.key(points[0]) == w.key(points[points.len() - 1]);
        if closed {
            points.pop();
        }
        let mut pieces = behind_list;
        pieces.push(i);
        pieces.extend(ahead_list);
        out.push(WholeEdge { pieces, points, closed });
    }
    out
}

/// circleCentre: the centre of the circle these points lie on, when they do; None for anything else, or too few to tell.
pub fn circle_centre(points: &[V3]) -> Option<V3> {
    if points.len() < 4 {
        return None;
    }
    let n = points.len();
    let (p, q, r) = (points[0], points[n / 3], points[(2 * n) / 3]);
    let (u, v) = (sub(q, p), sub(r, p));
    let normal = cross(u, v);
    let nn = dot(normal, normal);
    if nn < 1e-12 {
        return None;
    }
    let centre = add(p, scale(add(scale(cross(v, normal), dot(u, u)), scale(cross(normal, u), dot(v, v))), 1.0 / (2.0 * nn)));
    let radius = length(sub(p, centre));
    let off = radius * CIRCLE_SHARE;
    let axis = unit(normal);
    let on_circle = points.iter().all(|&o| (length(sub(o, centre)) - radius).abs() <= off && dot(sub(o, centre), axis).abs() <= off);
    if on_circle {
        Some(centre)
    } else {
        None
    }
}

/// edgeLoci: where 3D loci go on an edge: its start, end and middle, and a circular edge's centre. Hands off an edge
/// with no points, which the TypeScript answers with undefined.
pub fn edge_loci(points: &[V3], closed: bool) -> Result<Vec<V3>, String> {
    if points.is_empty() {
        return Err(to_typescript("an edge with no points"));
    }
    let mut list: Vec<V3> = points.to_vec();
    if closed {
        list.push(points[0]);
    }
    let mut stretch: Vec<f64> = Vec::with_capacity(list.len().saturating_sub(1));
    let mut all = 0.0;
    for i in 1..list.len() {
        stretch.push(length(sub(list[i], list[i - 1])));
        all += stretch[i - 1];
    }
    let mut left = all / 2.0;
    let mut middle = list[0];
    for i in 0..stretch.len() {
        if left <= stretch[i] {
            let s = stretch[i];
            let k = if s != 0.0 && !s.is_nan() { left / s } else { 0.0 };
            middle = add(list[i], scale(sub(list[i + 1], list[i]), k));
            break;
        }
        left -= stretch[i];
    }
    let mut out: Vec<V3> = vec![list[0]];
    if !closed {
        out.push(list[list.len() - 1]);
    }
    out.push(middle);
    if let Some(c) = circle_centre(points) {
        out.push(c);
    }
    Ok(out)
}

/// onePerPlace: the points of several lists, each place once (the first kept), in list order.
pub fn one_per_place(points: &[V3], size: f64) -> Vec<V3> {
    let tol = js::max(size * 1e-6, 1e-4);
    let mut seen: HashSet<[u64; 3]> = HashSet::new();
    points.iter().filter(|&&p| seen.insert(key_of(p, tol))).copied().collect()
}

/// trianglesOf: a face's triangles, flat.
fn triangles_of_face(f: &Face) -> Vec<f64> {
    let mut out: Vec<f64> = Vec::new();
    for &i in &f.tris {
        for &v in &f.mesh.triangles[i] {
            out.extend_from_slice(&f.mesh.points[v]);
        }
    }
    out
}

/// A face's loops as points, outer first.
fn rings_of_face(f: &Face) -> Vec<Vec<V3>> {
    f.rings.iter().map(|ring| ring.iter().map(|&v| f.mesh.points[v]).collect()).collect()
}

/// A straight piece's line through a curve's points, as the closed-or-open point list isoCurve measures.
fn curve_list(c: &Curve) -> Vec<V3> {
    let mut list = c.points.clone();
    if c.closed {
        if let Some(&p0) = c.points.first() {
            list.push(p0);
        }
    }
    list
}

/// facesAt: the faces at a pick: the one clicked, or with Select Tangent Entities those running smoothly on from it.
/// A face that shares a triangle with one already taken is left out.
pub(crate) fn faces_at(flat: &[f64], pick: Pick, tangent: bool) -> Result<Vec<Face>, String> {
    let picks: Vec<Pick> = if tangent {
        tangent_faces(flat, pick)?.chunks_exact(6).map(|c| Pick { point: [c[0], c[1], c[2]], normal: [c[3], c[4], c[5]] }).collect()
    } else {
        vec![pick]
    };
    let mut mesh: Option<Welded> = None;
    let mut seen: HashSet<usize> = HashSet::new();
    let mut out: Vec<Face> = Vec::new();
    for p in picks {
        if mesh.is_none() {
            mesh = Some(welded(flat)?);
        }
        let base = match &mesh {
            Some(m) => m.clone(),
            None => return Err(to_typescript("no mesh")),
        };
        let face = match face_of(base, p)? {
            Ok(f) => f,
            Err(_) => continue,
        };
        if face.tris.iter().any(|i| seen.contains(i)) {
            continue;
        }
        for &i in &face.tris {
            seen.insert(i);
        }
        out.push(face);
    }
    Ok(out)
}

/// allFaces: every face of the object, a face taken once (a face is told by what it has already taken).
pub(crate) fn all_faces(flat: &[f64]) -> Result<Vec<Face>, String> {
    let mut mesh: Option<Welded> = None;
    let mut seen: HashSet<usize> = HashSet::new();
    let mut out: Vec<Face> = Vec::new();
    for t in (0..flat.len()).step_by(9) {
        if t + 8 >= flat.len() {
            break;
        }
        let corner = |k: usize| -> V3 { [flat[t + k], flat[t + k + 1], flat[t + k + 2]] };
        let corners = [corner(0), corner(3), corner(6)];
        let normal = unit(cross(sub(corners[1], corners[0]), sub(corners[2], corners[0])));
        let l = length(normal);
        if l == 0.0 || l.is_nan() {
            continue;
        }
        let point = scale(add(add(corners[0], corners[1]), corners[2]), 1.0 / 3.0);
        if mesh.is_none() {
            mesh = Some(welded(flat)?);
        }
        let base = match &mesh {
            Some(m) => m.clone(),
            None => return Err(to_typescript("no mesh")),
        };
        let face = match face_of(base, Pick { point, normal })? {
            Ok(f) => f,
            Err(_) => continue,
        };
        if face.tris.iter().any(|i| seen.contains(i)) {
            continue;
        }
        for &i in &face.tris {
            seen.insert(i);
        }
        out.push(face);
    }
    Ok(out)
}

/// steadiest: the way with the least change in a set of normals (a cylinder's axis), or None when there is no one way.
fn steadiest(normals: &[(V3, f64)]) -> Option<V3> {
    let mut m = [0.0f64; 9];
    let mut all = 0.0;
    for &(n, w) in normals {
        all += w;
        for i in 0..3 {
            for j in 0..3 {
                m[3 * i + j] += w * n[i] * n[j];
            }
        }
    }
    if all == 0.0 || all.is_nan() {
        return None;
    }
    let mine: Vec<f64> = m.iter().map(|v| v / all).collect();
    let trace = mine[0] + mine[4] + mine[8];
    let apply = |v: V3| -> V3 {
        [
            trace * v[0] - (mine[0] * v[0] + mine[1] * v[1] + mine[2] * v[2]),
            trace * v[1] - (mine[3] * v[0] + mine[4] * v[1] + mine[5] * v[2]),
            trace * v[2] - (mine[6] * v[0] + mine[7] * v[1] + mine[8] * v[2]),
        ]
    };
    let mut v = unit([0.31, 0.57, 0.76]);
    for _ in 0..64 {
        let next = unit(apply(v));
        let l = length(next);
        if l == 0.0 || l.is_nan() {
            return None;
        }
        v = next;
    }
    let least = dot(v, sub(scale(v, trace), apply(v)));
    // a ball has about the same moment each way
    if least < 0.05 {
        Some(v)
    } else {
        None
    }
}

/// faceRuns: the way a face runs: a flat face along its longest side, a curved one along its axis, or up the way the world does.
fn face_runs(face: &Face, pick: Pick) -> V3 {
    if face.flat {
        let ring: &[usize] = face.rings.first().map(|r| r.as_slice()).unwrap_or(&[]);
        let mut best: V3 = [1.0, 0.0, 0.0];
        let mut longest = 0.0;
        for (i, &v) in ring.iter().enumerate() {
            let side = sub(face.mesh.points[ring[(i + 1) % ring.len()]], face.mesh.points[v]);
            if length(side) > longest {
                longest = length(side);
                best = unit(side);
            }
        }
        return best;
    }
    let normals: Vec<(V3, f64)> = face
        .tris
        .iter()
        .map(|&i| {
            let t = face.mesh.triangles[i];
            let c = cross(sub(face.mesh.points[t[1]], face.mesh.points[t[0]]), sub(face.mesh.points[t[2]], face.mesh.points[t[0]]));
            (unit(c), length(c) / 2.0)
        })
        .collect();
    if let Some(axis) = steadiest(&normals) {
        return axis;
    }
    let up: V3 = if pick.normal[2].abs() > 0.99 { [1.0, 0.0, 0.0] } else { [0.0, 0.0, 1.0] };
    unit(sub(up, scale(pick.normal, dot(up, pick.normal))))
}

/// sizeOf: the longest way of the points' box, at least 1.
fn size_of_flat(tris: &[f64]) -> f64 {
    let mut lo = [f64::INFINITY; 3];
    let mut hi = [f64::NEG_INFINITY; 3];
    let mut i = 0;
    while i + 2 < tris.len() {
        for k in 0..3 {
            lo[k] = js::min(lo[k], tris[i + k]);
            hi[k] = js::max(hi[k], tris[i + k]);
        }
        i += 3;
    }
    js::max(js::max(js::max(hi[0] - lo[0], hi[1] - lo[1]), hi[2] - lo[2]), 1.0)
}

/// isoCurve: the iso-parametric curve through a click: the face sliced along the way it runs (U), or across it (V).
/// Ok(Err(why)) is the string the TypeScript returns instead of a curve.
pub fn iso_curve(flat: &[f64], pick: Pick, across_way: bool) -> Result<Result<Curve, String>, String> {
    let face = match face_of(welded(flat)?, pick)? {
        Ok(f) => f,
        Err(msg) => return Ok(Err(msg)),
    };
    let runs = face_runs(&face, pick);
    let size = size_of_flat(flat);
    let across = if across_way { runs } else { unit(cross(pick.normal, runs)) };
    let l = length(across);
    if l == 0.0 || l.is_nan() {
        return Ok(Err("That face has no way to slice it there.".to_string()));
    }
    let tol = js::max(size * 1e-7, 1e-5);
    let mut segments: Vec<(V3, V3)> = Vec::new();
    for &i in &face.tris {
        let t = face.mesh.triangles[i];
        let tri: Tri = [face.mesh.points[t[0]], face.mesh.points[t[1]], face.mesh.points[t[2]]];
        if let Some(hit) = crossing_of_plane(&tri, across, pick.point, tol) {
            if length(sub(hit.0, hit.1)) > tol {
                segments.push(hit);
            }
        }
    }
    let curves = joined(&segments, size);
    let mut best: Option<usize> = None;
    let mut nearest = f64::INFINITY;
    for (ci, c) in curves.iter().enumerate() {
        let list = curve_list(c);
        for i in 1..list.len() {
            let d = to_segment(pick.point, list[i - 1], list[i]);
            if d < nearest {
                nearest = d;
                best = Some(ci);
            }
        }
    }
    match best {
        Some(ci) => Ok(Ok(curves[ci].clone())),
        None => Ok(Err("That face has no curve through that point.".to_string())),
    }
}

fn flat_arg(input: &Value, at: usize, what: &str) -> Result<Vec<f64>, String> {
    match input.at(at) {
        Value::F64s(f) => Ok(f.clone()),
        _ => Err(format!("{what} must be a Float64Array")),
    }
}

fn pick_arg(input: &Value, at: usize) -> Result<Pick, String> {
    match input.at(at) {
        Value::F64s(f) if f.len() == 6 => Ok(Pick { point: [f[0], f[1], f[2]], normal: [f[3], f[4], f[5]] }),
        _ => Err("the pick must be a Float64Array of 6".into()),
    }
}

fn num_arg(input: &Value, at: usize, what: &str) -> Result<f64, String> {
    input.at(at).as_f64().ok_or_else(|| format!("{what} must be a number"))
}

fn nums_value(v: &[V3]) -> Value {
    Value::Arr(v.iter().map(|p| Value::Nums(p.to_vec())).collect())
}

/// Answers: [0, value] for the value, [1, message] for the string the TypeScript returns instead.
fn tagged(r: Result<Value, String>) -> Value {
    match r {
        Ok(v) => Value::Arr(vec![Value::Num(0.0), v]),
        Err(msg) => Value::Arr(vec![Value::Num(1.0), Value::Str(msg)]),
    }
}

/// The module's operations of this file (extractShapes.ts): 1 joined (straight pieces chained into curves), 2 pieces, 3
/// nearestPiece, 4 wholeEdges, 5 circleCentre, 6 edgeLoci, 7 onePerPlace, 8 trianglesOf, 9 ringsOf, 10 facesAt, 11
/// allFaces, 12 isoCurve. Points arrive as flat numbers, three to a point; faces as faceArgs gives them (solidOps.ts).
pub fn call(own: u32, input: Value) -> Result<Value, String> {
    match own {
        1 => {
            let flat = flat_arg(&input, 0, "the segments")?;
            let size = num_arg(&input, 1, "the size")?;
            let segs: Vec<(V3, V3)> = flat.chunks_exact(6).map(|c| ([c[0], c[1], c[2]], [c[3], c[4], c[5]])).collect();
            let curves = joined(&segs, size);
            Ok(Value::Arr(
                curves
                    .into_iter()
                    .map(|c| Value::Obj(vec![(Key::from("points"), nums_value(&c.points)), (Key::from("closed"), Value::Bool(c.closed))]))
                    .collect(),
            ))
        }
        2 => {
            let flat = flat_arg(&input, 0, "the triangles")?;
            Ok(Value::Arr(pieces(&flat)?.iter().map(edge_value).collect()))
        }
        3 => {
            let edges = read_edges(&flat_arg(&input, 0, "the edges")?);
            let point = points_of(&flat_arg(&input, 1, "the point")?);
            let p = *point.first().ok_or_else(|| "the point must be a Float64Array of 3".to_string())?;
            Ok(match nearest_piece(&edges, p) {
                Some(i) => Value::Num(i as f64),
                None => Value::Null,
            })
        }
        4 => {
            let edges = read_edges(&flat_arg(&input, 0, "the edges")?);
            let size = num_arg(&input, 1, "the size")?;
            Ok(Value::Arr(
                whole_edges(&edges, size)
                    .into_iter()
                    .map(|w| {
                        Value::Obj(vec![
                            (Key::from("pieces"), Value::Nums(w.pieces.iter().map(|&i| i as f64).collect())),
                            (Key::from("points"), nums_value(&w.points)),
                            (Key::from("closed"), Value::Bool(w.closed)),
                        ])
                    })
                    .collect(),
            ))
        }
        5 => Ok(match circle_centre(&points_of(&flat_arg(&input, 0, "the points")?)) {
            Some(c) => Value::Nums(c.to_vec()),
            None => Value::Null,
        }),
        6 => {
            let points = points_of(&flat_arg(&input, 0, "the points")?);
            let closed = num_arg(&input, 1, "closed")? == 1.0;
            Ok(nums_value(&edge_loci(&points, closed)?))
        }
        7 => {
            let points = points_of(&flat_arg(&input, 0, "the points")?);
            let size = num_arg(&input, 1, "the size")?;
            Ok(nums_value(&one_per_place(&points, size)))
        }
        8 => {
            let face = read_face(&input, 0)?;
            Ok(Value::Nums(triangles_of_face(&face)))
        }
        9 => {
            let face = read_face(&input, 0)?;
            Ok(Value::Arr(
                rings_of_face(&face)
                    .iter()
                    .map(|ring| Value::Obj(vec![(Key::from("points"), nums_value(ring)), (Key::from("closed"), Value::Bool(true))]))
                    .collect(),
            ))
        }
        10 => {
            let flat = flat_arg(&input, 0, "the triangles")?;
            let pick = pick_arg(&input, 1)?;
            let tangent = num_arg(&input, 2, "the tangent flag")? == 1.0;
            let faces = faces_at(&flat, pick, tangent)?;
            Ok(Value::Arr(faces.iter().map(face_value).collect()))
        }
        11 => {
            let flat = flat_arg(&input, 0, "the triangles")?;
            let faces = all_faces(&flat)?;
            Ok(Value::Arr(faces.iter().map(face_value).collect()))
        }
        12 => {
            let flat = flat_arg(&input, 0, "the triangles")?;
            let pick = pick_arg(&input, 1)?;
            let across = num_arg(&input, 2, "the way")? == 1.0;
            let r = iso_curve(&flat, pick, across)?;
            Ok(tagged(match r {
                Ok(c) => Ok(Value::Obj(vec![(Key::from("points"), nums_value(&c.points)), (Key::from("closed"), Value::Bool(c.closed))])),
                Err(msg) => Err(msg),
            }))
        }
        // held edge lists (813 to 815): hold [key, edges] answers 1; nearest by key [key, point] answers the piece's
        // index, null for no edges, or -1 when key is not kept; drop [key] answers 1 when it was kept, else 0
        13 => {
            let key = held_key(&input)?;
            let edges = read_edges(&flat_arg(&input, 1, "the edges")?);
            let fresh = HELD_PIECES.with(|h| h.borrow_mut().insert(key, edges).is_none());
            if fresh {
                hold(1);
            }
            Ok(Value::Num(1.0))
        }
        14 => {
            let key = held_key(&input)?;
            let point = points_of(&flat_arg(&input, 1, "the point")?);
            let p = *point.first().ok_or_else(|| "the point must be a Float64Array of 3".to_string())?;
            let answer = HELD_PIECES.with(|h| h.borrow().get(&key).map(|edges| nearest_piece(edges, p)));
            Ok(match answer {
                None => Value::Num(-1.0),
                Some(Some(i)) => Value::Num(i as f64),
                Some(None) => Value::Null,
            })
        }
        15 => {
            let key = held_key(&input)?;
            let gone = HELD_PIECES.with(|h| h.borrow_mut().remove(&key).is_some());
            if gone {
                release(1);
            }
            Ok(Value::Num(if gone { 1.0 } else { 0.0 }))
        }
        _ => Err(format!("no operation {own} in extract")),
    }
}
