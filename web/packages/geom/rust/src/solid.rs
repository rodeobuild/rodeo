//! solidOps.ts's mesh work, step for step (the same float operations in the same order as the TypeScript's bodies):
//! op 501 stitched (the welding of corners, the splitting of sides and the grid that finds them). The triangles come in
//! as a flat Float64Array of 9 numbers each; stitched gives back the tolerance, the welded points as flat x, y, z triples
//! and the triangles as flat point numbers. Math.min and Math.max follow JavaScript (NaN wins, -0 below +0); the
//! `outward` call that orients the result stays in TypeScript, as it comes from the csg module. Where the TypeScript
//! would loop forever or lose a point (a non-finite coordinate, or a cell number past 2^52) this answers with an
//! error, so the TypeScript runs instead.

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Key, Value};
use std::collections::{HashMap, HashSet};

type V3 = [f64; 3];

/// past this a cell number is not whole, and the TypeScript's cell loops would not end
const CELL_LIMIT: f64 = 4503599627370496.0; // 2^52

/// Math.min(a, b): NaN if either is, and -0 below +0
pub fn js_min(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        return f64::NAN;
    }
    if a == 0.0 && b == 0.0 {
        return if a.is_sign_negative() { a } else { b };
    }
    if a < b {
        a
    } else {
        b
    }
}

/// Math.max(a, b): NaN if either is, and +0 above -0
pub fn js_max(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        return f64::NAN;
    }
    if a == 0.0 && b == 0.0 {
        return if a.is_sign_positive() { a } else { b };
    }
    if a > b {
        a
    } else {
        b
    }
}

/// A number as a map key the way JavaScript's Map has it: -0 is 0
fn key(v: f64) -> u64 {
    if v == 0.0 {
        0
    } else {
        v.to_bits()
    }
}

fn sub(a: V3, b: V3) -> V3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

fn add(a: V3, b: V3) -> V3 {
    [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}

fn scale(a: V3, k: f64) -> V3 {
    [a[0] * k, a[1] * k, a[2] * k]
}

fn dot(a: V3, b: V3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

fn cross(a: V3, b: V3) -> V3 {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

fn length(a: V3) -> f64 {
    js::hypot3(a[0], a[1], a[2])
}

/// whether point p lies on the side from a to b, short of its ends
fn on_side(points: &[V3], tol: f64, p: usize, a: usize, b: usize) -> bool {
    if p == a || p == b {
        return false;
    }
    let ab = sub(points[b], points[a]);
    let t = dot(sub(points[p], points[a]), ab) / dot(ab, ab);
    t > 0.0 && t < 1.0 && length(sub(points[p], add(points[a], scale(ab, t)))) <= tol
}

/// Splits a triangle wherever a point near it lies on one of its sides, then keeps the pieces.
fn divide(points: &[V3], tol: f64, t: [usize; 3], near: &[usize], out: &mut Vec<[usize; 3]>) {
    for k in 0..3 {
        let (a, b, c) = (t[k], t[(k + 1) % 3], t[(k + 2) % 3]);
        if let Some(&p) = near.iter().find(|&&q| on_side(points, tol, q, a, b)) {
            divide(points, tol, [a, p, c], near, out);
            divide(points, tol, [p, b, c], near, out);
            return;
        }
    }
    out.push([t[0], t[1], t[2]]);
}

/// The points of the welded solid, with the cells they sit in (a cell is 2 × tol on a side, keyed by x and by y, z).
struct Welder {
    points: Vec<V3>,
    tol: f64,
    y0: f64,
    z0: f64,
    nz: f64,
    cells: HashMap<(u64, u64), Vec<usize>>,
}

impl Welder {
    fn cell_key(&self, cy: f64, cz: f64) -> f64 {
        (cy - self.y0) * self.nz + (cz - self.z0)
    }

    /// pointAt(p): the number of a point within tol of p, or a new one.
    fn point_at(&mut self, p: V3) -> Result<usize, String> {
        let d = 2.0 * self.tol;
        let (cx, cy, cz) = ((p[0] / d).floor(), (p[1] / d).floor(), (p[2] / d).floor());
        if !(cx.abs() <= CELL_LIMIT && cy.abs() <= CELL_LIMIT && cz.abs() <= CELL_LIMIT) {
            return Err(to_typescript("a cell past 2^52"));
        }
        let mut x = cx - 1.0;
        while x <= cx + 1.0 {
            let mut y = cy - 1.0;
            while y <= cy + 1.0 {
                let mut z = cz - 1.0;
                while z <= cz + 1.0 {
                    let k = key(self.cell_key(y, z));
                    if let Some(list) = self.cells.get(&(key(x), k)) {
                        for &i in list {
                            let diff = sub(self.points[i], p);
                            if length(diff) <= self.tol {
                                return Ok(i);
                            }
                        }
                    }
                    z += 1.0;
                }
                y += 1.0;
            }
            x += 1.0;
        }
        self.points.push(p);
        let idx = self.points.len() - 1;
        let k = key(self.cell_key(cy, cz));
        self.cells.entry((key(cx), k)).or_default().push(idx);
        Ok(idx)
    }
}

/// stitched(flat): the welded points, the triangles on them (sides split where a corner lies on them), the tolerance.
pub fn stitched(flat: &[f64]) -> Result<(f64, Vec<V3>, Vec<[usize; 3]>), String> {
    if flat.iter().any(|v| !v.is_finite()) {
        return Err(to_typescript("a coordinate that is not finite"));
    }
    let mut lo = [f64::INFINITY; 3];
    let mut hi = [f64::NEG_INFINITY; 3];
    for (i, &v) in flat.iter().enumerate() {
        lo[i % 3] = js_min(lo[i % 3], v);
        hi[i % 3] = js_max(hi[i % 3], v);
    }
    let size = js_max(js_max(hi[0] - lo[0], hi[1] - lo[1]), hi[2] - lo[2]);
    let tol = js_max(1e-6, size * 1e-6);
    let d = 2.0 * tol;
    let y0 = (lo[1] / d).floor() - 1.0;
    let z0 = (lo[2] / d).floor() - 1.0;
    let nz = (hi[2] / d).floor() - z0 + 2.0;
    let mut w = Welder { points: Vec::new(), tol, y0, z0, nz, cells: HashMap::new() };

    let mut whole: Vec<[usize; 3]> = Vec::new();
    let mut i = 0;
    while i + 8 < flat.len() {
        let a = w.point_at([flat[i], flat[i + 1], flat[i + 2]])?;
        let b = w.point_at([flat[i + 3], flat[i + 4], flat[i + 5]])?;
        let c = w.point_at([flat[i + 6], flat[i + 7], flat[i + 8]])?;
        let t = [a, b, c];
        i += 9;
        if t[0] == t[1] || t[1] == t[2] || t[0] == t[2] {
            continue;
        }
        // one with no height is a side, which its neighbours' sides are split to meet
        let ab = sub(w.points[t[1]], w.points[t[0]]);
        let ac = sub(w.points[t[2]], w.points[t[0]]);
        if length(cross(ab, ac)) > tol * js_max(length(ab), length(ac)) {
            whole.push(t);
        }
    }

    let points = w.points;
    let mut triangles: Vec<[usize; 3]> = Vec::new();

    // sides: the total length of the whole triangles' sides, and the grid's cell size
    let mut sides = 0.0f64;
    for &[a, b, c] in &whole {
        let s = length(sub(points[b], points[a])) + length(sub(points[c], points[b])) + length(sub(points[a], points[c]));
        sides += s;
    }
    let extent = js_max(js_max(hi[0] - lo[0], hi[1] - lo[1]), hi[2] - lo[2]);
    let step = js_max(js_max(if !whole.is_empty() { sides / (3.0 * whole.len() as f64) } else { 0.0 }, extent / 131072.0), tol);
    let span: [f64; 3] = [0, 1, 2].map(|k| ((hi[k] - lo[k]) / step).floor() + 1.0);
    let cell_of = |k: usize, v: f64| -> f64 { js_min(span[k] - 1.0, js_max(0.0, ((v - lo[k]) / step).floor())) };

    let mut grid: HashMap<u64, Vec<usize>> = HashMap::new();
    for (i, p) in points.iter().enumerate() {
        let gk = (cell_of(0, p[0]) * span[1] + cell_of(1, p[1])) * span[2] + cell_of(2, p[2]);
        grid.entry(key(gk)).or_default().push(i);
    }

    for &t in &whole {
        let (a, b, c) = (points[t[0]], points[t[1]], points[t[2]]);
        let min: V3 = [0, 1, 2].map(|k| js_min(js_min(a[k], b[k]), c[k]) - tol);
        let max: V3 = [0, 1, 2].map(|k| js_max(js_max(a[k], b[k]), c[k]) + tol);
        let mut near: Vec<usize> = Vec::new();
        let from: V3 = [0, 1, 2].map(|k| cell_of(k, min[k]));
        let to: V3 = [0, 1, 2].map(|k| cell_of(k, max[k]));
        let box_cells = (to[0] - from[0] + 1.0) * (to[1] - from[1] + 1.0) * (to[2] - from[2] + 1.0);
        let try_point = |i: usize, near: &mut Vec<usize>| {
            let p = points[i];
            for k in 0..3 {
                if p[k] < min[k] || p[k] > max[k] {
                    return;
                }
            }
            if on_side(&points, tol, i, t[0], t[1]) || on_side(&points, tol, i, t[1], t[2]) || on_side(&points, tol, i, t[2], t[0]) {
                near.push(i);
            }
        };
        if box_cells > grid.len() as f64 {
            for i in 0..points.len() {
                try_point(i, &mut near);
            }
        } else {
            let mut x = from[0];
            while x <= to[0] {
                let mut y = from[1];
                while y <= to[1] {
                    let mut z = from[2];
                    while z <= to[2] {
                        if let Some(list) = grid.get(&key((x * span[1] + y) * span[2] + z)) {
                            for &i in list {
                                try_point(i, &mut near);
                            }
                        }
                        z += 1.0;
                    }
                    y += 1.0;
                }
                x += 1.0;
            }
            // in the points' order, as trying them all would have them
            near.sort_unstable();
        }
        divide(&points, tol, t, &near, &mut triangles);
    }
    // the same points now share exact numbers, so outward's welding can't split them
    let mut again: Vec<f64> = Vec::with_capacity(9 * triangles.len());
    for t in &triangles {
        for &v in t {
            again.extend_from_slice(&points[v]);
        }
    }
    let oriented = outward(&again, tol / 4.0);
    let facing: Vec<[usize; 3]> = triangles
        .iter()
        .enumerate()
        .map(|(i, &t)| {
            let same = oriented[9 * i + 3] == again[9 * i + 3] && oriented[9 * i + 4] == again[9 * i + 4] && oriented[9 * i + 5] == again[9 * i + 5];
            if same {
                t
            } else {
                [t[0], t[2], t[1]]
            }
        })
        .collect();
    Ok((tol, points, facing))
}

/// The JavaScript's Math.round: halves round up, so -2.5 is -2
fn js_round(x: f64) -> f64 {
    let r = x.floor();
    if x - r >= 0.5 {
        r + 1.0
    } else {
        r
    }
}

/// A number as a string key the way JavaScript's template strings have it: -0 is 0, every NaN the same
fn text_key(v: f64) -> u64 {
    if v.is_nan() {
        f64::NAN.to_bits()
    } else {
        key(v)
    }
}

/// outward(tris, weld): the triangles (9 numbers each) turned to face outward. Triangles sharing a side run along it in
/// opposite directions, and each connected piece is turned round if it encloses a negative volume. Points within weld
/// are one. A port of vwx's csg outward (its TypeScript body, which stays as outwardTs in geom's outward.ts).
pub fn outward(tris: &[f64], weld: f64) -> Vec<f64> {
    let mut out = tris.to_vec();
    let count = out.len() / 9;
    let mut ids: HashMap<(u64, u64, u64), u32> = HashMap::new();
    let mut corners = vec![0u32; 3 * count];
    for t in 0..count {
        for k in 0..3 {
            let i = 9 * t + 3 * k;
            let id = (text_key(js_round(out[i] / weld)), text_key(js_round(out[i + 1] / weld)), text_key(js_round(out[i + 2] / weld)));
            let n = ids.len() as u32;
            corners[3 * t + k] = *ids.entry(id).or_insert(n);
        }
    }
    let side_key = |a: u32, b: u32| -> (u32, u32) {
        if a < b {
            (a, b)
        } else {
            (b, a)
        }
    };
    let mut by_side: HashMap<(u32, u32), Vec<usize>> = HashMap::new();
    for t in 0..count {
        for k in 0..3 {
            let key = side_key(corners[3 * t + k], corners[3 * t + (k + 1) % 3]);
            by_side.entry(key).or_default().push(t);
        }
    }
    let mut turned = vec![false; count];
    let mut seen = vec![false; count];
    // whether triangle t, as it now runs, goes from a to b
    let runs = |turned: &[bool], t: usize, a: u32, b: u32| -> bool {
        let c = if turned[t] {
            [corners[3 * t], corners[3 * t + 2], corners[3 * t + 1]]
        } else {
            [corners[3 * t], corners[3 * t + 1], corners[3 * t + 2]]
        };
        (c[0] == a && c[1] == b) || (c[1] == a && c[2] == b) || (c[2] == a && c[0] == b)
    };
    for start in 0..count {
        if seen[start] {
            continue;
        }
        let mut piece: Vec<usize> = Vec::new();
        let mut queue = vec![start];
        seen[start] = true;
        while let Some(t) = queue.pop() {
            piece.push(t);
            for k in 0..3 {
                let (a, b) = (corners[3 * t + k], corners[3 * t + (k + 1) % 3]);
                let (from, to) = if runs(&turned, t, a, b) { (a, b) } else { (b, a) };
                let list = by_side.get(&side_key(a, b)).cloned().unwrap_or_default();
                for u in list {
                    if seen[u] {
                        continue;
                    }
                    seen[u] = true;
                    if runs(&turned, u, from, to) {
                        turned[u] = true;
                    }
                    queue.push(u);
                }
            }
        }
        // measured from one of its points, where the numbers are small
        let mut volume = 0.0f64;
        let o = 9 * start;
        for &t in &piece {
            let i = 9 * t;
            let (j, k) = if turned[t] { (i + 6, i + 3) } else { (i + 3, i + 6) };
            let (ax, ay, az) = (out[i] - out[o], out[i + 1] - out[o + 1], out[i + 2] - out[o + 2]);
            let (bx, by, bz) = (out[j] - out[o], out[j + 1] - out[o + 1], out[j + 2] - out[o + 2]);
            let (cx, cy, cz) = (out[k] - out[o], out[k + 1] - out[o + 1], out[k + 2] - out[o + 2]);
            volume += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
        }
        if volume < 0.0 {
            for &t in &piece {
                turned[t] = !turned[t];
            }
        }
    }
    for t in 0..count {
        if !turned[t] {
            continue;
        }
        let i = 9 * t;
        for k in 0..3 {
            out.swap(i + 3 + k, i + 6 + k);
        }
    }
    out
}

/// unit(a): the vector scaled by the reciprocal of its length (a multiply, as the TypeScript has it), or zero
fn unit(a: V3) -> V3 {
    let n = length(a);
    if n > 0.0 {
        scale(a, 1.0 / n)
    } else {
        [0.0; 3]
    }
}

fn normal_of(points: &[V3], t: [usize; 3]) -> V3 {
    cross(sub(points[t[1]], points[t[0]]), sub(points[t[2]], points[t[0]]))
}

/// spare(normals): whether every three of the faces' normals are coplanar (the corner shapes nothing)
fn spare(normals: &[V3]) -> bool {
    for i in 0..normals.len() {
        for j in i + 1..normals.len() {
            let c = cross(normals[i], normals[j]);
            for k in j + 1..normals.len() {
                if dot(c, normals[k]).abs() > 1e-6 {
                    return false;
                }
            }
        }
    }
    true
}

/// withoutSpareCorners: the triangles with the corners that shape nothing merged into a neighbour, round until none
/// changes. The corners are taken in the order the TypeScript's Map has them (first appearance in the list), and the
/// neighbours in the order its Set has them.
pub fn without_spare_corners(points: &[V3], triangles: &[[usize; 3]], tol: f64) -> Vec<[usize; 3]> {
    let mut list: Vec<[usize; 3]> = triangles.to_vec();
    let mut changed = true;
    while changed {
        changed = false;
        let mut order: Vec<usize> = Vec::new();
        let mut around: HashMap<usize, Vec<usize>> = HashMap::new();
        for (i, t) in list.iter().enumerate() {
            for &v in t {
                around
                    .entry(v)
                    .or_insert_with(|| {
                        order.push(v);
                        Vec::new()
                    })
                    .push(i);
            }
        }
        let mut touched = vec![false; list.len()];
        let mut gone = vec![false; list.len()];
        let mut next = list.clone();
        for &v in &order {
            let tris = around[&v].clone();
            if tris.iter().any(|&i| touched[i]) {
                continue;
            }
            let normals: Vec<V3> = tris.iter().map(|&i| unit(normal_of(points, list[i]))).collect();
            if !spare(&normals) {
                continue;
            }
            let mut neighbours: Vec<usize> = Vec::new();
            for &i in &tris {
                for &u in &list[i] {
                    if u != v && !neighbours.contains(&u) {
                        neighbours.push(u);
                    }
                }
            }
            for w in neighbours {
                let away = sub(points[w], points[v]);
                if !normals.iter().all(|n| dot(*n, away).abs() <= tol) {
                    continue;
                }
                let moved: Vec<(usize, [usize; 3])> = tris
                    .iter()
                    .filter(|&&i| !list[i].contains(&w))
                    .map(|&i| (i, list[i].map(|u| if u == v { w } else { u })))
                    .collect();
                let fine = moved.iter().all(|&(i, t)| {
                    let was = unit(normal_of(points, list[i]));
                    let now = normal_of(points, t);
                    let (ab, ac) = (sub(points[t[1]], points[t[0]]), sub(points[t[2]], points[t[0]]));
                    dot(now, was) > 0.0 && length(now) > tol * js_max(length(ab), length(ac))
                });
                if !fine {
                    continue;
                }
                for &i in &tris {
                    touched[i] = true;
                    if list[i].contains(&w) {
                        gone[i] = true;
                    }
                }
                for (i, t) in moved {
                    next[i] = t;
                }
                changed = true;
                break;
            }
        }
        list = next.into_iter().enumerate().filter(|(i, _)| !gone[*i]).map(|(_, t)| t).collect();
    }
    list
}

/// indexed(flat): the welded solid less its spare corners (the TypeScript's indexed, with the stitched in the module)
fn indexed(flat: &[f64]) -> Result<(Vec<V3>, Vec<[usize; 3]>), String> {
    let (tol, points, triangles) = stitched(flat)?;
    let list = without_spare_corners(&points, &triangles, tol);
    Ok((points, list))
}

/// The faces of a side run (the TypeScript's SolidEdge with its corner numbers), as the edges are grown from them.
struct Piece {
    p: usize,
    q: usize,
    n1: V3,
    n2: V3,
    d1: V3,
    d2: V3,
    convex: bool,
}

fn same_faces(e: &Piece, o: &Piece) -> bool {
    let same = |u: V3, v: V3| dot(u, v) > 0.99999;
    (same(e.n1, o.n1) && same(e.n2, o.n2)) || (same(e.n1, o.n2) && same(e.n2, o.n1))
}

/// grow(from): the far end of the straight run of pieces from a corner, the run taken while the faces stay the same
fn grow(from: usize, e: &Piece, pieces: &[Piece], at: &HashMap<usize, Vec<usize>>, used: &mut [bool]) -> usize {
    let mut tip = from;
    loop {
        let next = at.get(&tip).and_then(|list| list.iter().copied().find(|&j| !used[j] && same_faces(e, &pieces[j])));
        match next {
            None => return tip,
            Some(j) => {
                used[j] = true;
                tip = if pieces[j].p == tip { pieces[j].q } else { pieces[j].p };
            }
        }
    }
}

/// solidEdges(flat): the solid's creases as flat numbers, 19 to an edge: a, b, n1, n2, d1, d2 (3 each) and convex as 1 or 0.
/// Port of the TypeScript solidEdges over the indexed solid.
pub fn solid_edges(flat: &[f64]) -> Result<Vec<f64>, String> {
    let (points, list) = indexed(flat)?;
    // sides in the order first seen, keyed by their sorted corners
    struct Side {
        p: usize,
        q: usize,
        n: Vec<V3>,
        third: Vec<usize>,
    }
    let mut keys: HashMap<(usize, usize), usize> = HashMap::new();
    let mut sides: Vec<Side> = Vec::new();
    for t in &list {
        let n = unit(normal_of(&points, *t));
        let l = length(n);
        if l == 0.0 || l.is_nan() {
            continue;
        }
        for k in 0..3 {
            let (p, q, o) = (t[k], t[(k + 1) % 3], t[(k + 2) % 3]);
            let key = if p < q { (p, q) } else { (q, p) };
            let idx = *keys.entry(key).or_insert_with(|| {
                sides.push(Side { p, q, n: Vec::new(), third: Vec::new() });
                sides.len() - 1
            });
            sides[idx].n.push(n);
            sides[idx].third.push(o);
        }
    }
    // CREASE = (20 * Math.PI) / 180, and Math.cos(CREASE) through js::cos as the TypeScript's trig is
    let cos_crease = js::cos((20.0 * std::f64::consts::PI) / 180.0);
    let mut pieces: Vec<Piece> = Vec::new();
    for s in &sides {
        if s.n.len() != 2 || dot(s.n[0], s.n[1]) > cos_crease {
            continue;
        }
        let a = points[s.p];
        let e = unit(sub(points[s.q], a));
        // across the edge in each face, toward that triangle's third corner
        let across = |normal: V3, corner: usize| -> V3 {
            let d = unit(cross(normal, e));
            if dot(d, sub(points[corner], a)) >= 0.0 {
                d
            } else {
                scale(d, -1.0)
            }
        };
        let d1 = across(s.n[0], s.third[0]);
        let d2 = across(s.n[1], s.third[1]);
        pieces.push(Piece { p: s.p, q: s.q, n1: s.n[0], n2: s.n[1], d1, d2, convex: dot(d1, s.n[1]) < -1e-9 });
    }
    // pieces running straight on between the same two faces are one edge
    let mut at: HashMap<usize, Vec<usize>> = HashMap::new();
    for (i, e) in pieces.iter().enumerate() {
        for v in [e.p, e.q] {
            at.entry(v).or_default().push(i);
        }
    }
    let mut used = vec![false; pieces.len()];
    let mut out: Vec<f64> = Vec::new();
    for i in 0..pieces.len() {
        if used[i] {
            continue;
        }
        used[i] = true;
        let q = grow(pieces[i].q, &pieces[i], &pieces, &at, &mut used);
        let p = grow(pieces[i].p, &pieces[i], &pieces, &at, &mut used);
        let e = &pieces[i];
        for v in [points[p], points[q], e.n1, e.n2, e.d1, e.d2] {
            out.extend_from_slice(&v);
        }
        out.push(if e.convex { 1.0 } else { 0.0 });
    }
    Ok(out)
}

/// a chain of edges turns by no more than this to stay tangent (the TypeScript's TANGENT)
const TANGENT: f64 = (35.0 * std::f64::consts::PI) / 180.0;

/// toleranceOf: how close two points are to count as one in this mesh, a millionth of its size (at least 1e-6)
fn tolerance_of(tris: &[f64]) -> f64 {
    let mut lo = [f64::INFINITY; 3];
    let mut hi = [f64::NEG_INFINITY; 3];
    for (i, &v) in tris.iter().enumerate() {
        lo[i % 3] = js_min(lo[i % 3], v);
        hi[i % 3] = js_max(hi[i % 3], v);
    }
    js_max(1e-6, js_max(js_max(hi[0] - lo[0], hi[1] - lo[1]), hi[2] - lo[2]) * 1e-6)
}

/// Whether the ray from `p` (direction `ray`) crosses the triangle a, a+e1, a+e2 in front of p (the TypeScript's loop body)
fn ray_crosses(ray: V3, p: V3, a: V3, e1: V3, e2: V3) -> bool {
    let h = cross(ray, e2);
    let det = dot(e1, h);
    if det.abs() < 1e-12 {
        return false;
    }
    let s = sub(p, a);
    let u = dot(s, h) / det;
    if u < 0.0 || u > 1.0 {
        return false;
    }
    let q = cross(s, e1);
    let v = dot(ray, q) / det;
    if v < 0.0 || u + v > 1.0 {
        return false;
    }
    dot(e2, q) / det > 0.0
}

/// insideMesh: whether a point is inside the mesh, by how many of its faces a ray from there crosses (an odd count).
/// The ray is not along an axis, where it would run through a mesh's edges.
pub fn inside_mesh(tris: &[f64], p: V3) -> bool {
    let ray: V3 = [0.3713, 0.5281, 0.7637];
    let mut crossings: u64 = 0;
    let mut i = 0;
    while i + 8 < tris.len() {
        let a: V3 = [tris[i], tris[i + 1], tris[i + 2]];
        let e1 = sub([tris[i + 3], tris[i + 4], tris[i + 5]], a);
        let e2 = sub([tris[i + 6], tris[i + 7], tris[i + 8]], a);
        if ray_crosses(ray, p, a, e1, e2) {
            crossings += 1;
        }
        i += 9;
    }
    crossings % 2 == 1
}

/// One solid edge, from its 19 numbers: a, b, n1, n2, d1, d2 (convex is not used by the cuts)
#[derive(Clone, Copy)]
struct Edge {
    a: V3,
    b: V3,
    n1: V3,
    n2: V3,
    d1: V3,
    d2: V3,
}

fn edge_at(f: &[f64], i: usize) -> Edge {
    let v = |k: usize| -> V3 { [f[k], f[k + 1], f[k + 2]] };
    Edge { a: v(i), b: v(i + 3), n1: v(i + 6), n2: v(i + 9), d1: v(i + 12), d2: v(i + 15) }
}

/// section: the polygon of what the cut takes off an edge, in the plane through its first end, and how far it could reach past an end
struct Section {
    points: Vec<V3>,
    reach: f64,
}

fn section(e: &Edge, fillet: bool, size: f64) -> Result<Section, String> {
    if !fillet {
        return Ok(Section {
            points: vec![add(e.a, scale(add(e.n1, e.n2), size)), add(e.a, scale(e.d1, size)), add(e.a, scale(e.d2, size))],
            reach: size * 2.0,
        });
    }
    // the circle touching both faces, and what lies between it and the corner
    let half_angle = js::acos(js_min(1.0, js_max(-1.0, dot(e.d1, e.d2)))) / 2.0;
    let tangent = size / js::tan(half_angle);
    let centre = add(e.a, scale(unit(add(e.d1, e.d2)), size / js::sin(half_angle)));
    let t1 = add(e.a, scale(e.d1, tangent));
    let t2 = add(e.a, scale(e.d2, tangent));
    let u = unit(sub(t1, centre));
    let w = sub(t2, centre);
    let v = unit(sub(w, scale(u, dot(w, u))));
    let sweep = js::atan2(dot(w, v), dot(w, u));
    let steps_f = js_max(3.0, (sweep.abs() / (std::f64::consts::PI / 2.0) * 12.0).ceil());
    if !steps_f.is_finite() {
        return Err(to_typescript("a fillet whose sweep is not finite"));
    }
    let steps = steps_f as usize;
    let mut points = vec![add(e.a, scale(add(e.n1, e.n2), js_max(tangent, size)))];
    for i in 0..=steps {
        let a = (sweep * i as f64) / steps_f;
        points.push(add(add(centre, scale(u, size * js::cos(a))), scale(v, size * js::sin(a))));
    }
    Ok(Section { points, reach: js_max(tangent, size) * 2.0 })
}

/// prism: a closed prism between two copies of a polygon, a fan about its first point at each end (9 numbers a triangle)
fn prism(start: &[V3], end: &[V3]) -> Vec<f64> {
    let mut out: Vec<f64> = Vec::new();
    let mut tri = |p: V3, q: V3, r: V3| {
        out.extend_from_slice(&p);
        out.extend_from_slice(&q);
        out.extend_from_slice(&r);
    };
    let n = start.len();
    for i in 1..n.saturating_sub(1) {
        tri(start[0], start[i], start[i + 1]);
        tri(end[0], end[i + 1], end[i]);
    }
    for i in 0..n {
        let j = (i + 1) % n;
        tri(start[i], start[j], end[j]);
        tri(start[i], end[j], end[i]);
    }
    out
}

/// edgeCuts(flat triangles, flat edges (19 numbers each), chosen (edge indices), fillet, size): one closed prism per
/// chosen edge, as the TypeScript gives. An edge is named by its index, so the TypeScript's identity test (`o === e`)
/// becomes a test that the two indices are the same.
pub fn edge_cuts(tris: &[f64], flat: &[f64], chosen: &[f64], fillet: bool, size: f64) -> Result<Vec<Vec<f64>>, String> {
    if !size.is_finite() || tris.iter().any(|v| !v.is_finite()) || flat.iter().any(|v| !v.is_finite()) {
        return Err(to_typescript("a cut with a number that is not finite"));
    }
    let count = flat.len() / 19;
    let mut picks: Vec<usize> = Vec::with_capacity(chosen.len());
    for &c in chosen {
        if !(c >= 0.0 && c.fract() == 0.0 && (c as usize) < count) {
            return Err(to_typescript("an edge that is not one of the solid's"));
        }
        picks.push(c as usize);
    }
    let tol = js_max(1e-3, tolerance_of(tris) * 10.0);
    let near = |p: V3, q: V3| length(sub(p, q)) <= tol;
    let cos_tangent = js::cos(TANGENT);
    let edges: Vec<Edge> = (0..count).map(|i| edge_at(flat, i * 19)).collect();
    let mut out: Vec<Vec<f64>> = Vec::with_capacity(picks.len());
    for &ei in &picks {
        let e = edges[ei];
        let Section { points, reach } = section(&e, fillet, size)?;
        // out past this end, along the edge
        let end = |at: V3, far: V3| -> Vec<V3> {
            let u = unit(sub(at, far));
            let base: Vec<V3> = points.iter().map(|&p| add(p, sub(at, e.a))).collect();
            let mut onward: Option<V3> = None;
            let mut best = cos_tangent;
            for &oi in &picks {
                if oi == ei {
                    continue;
                }
                let o = edges[oi];
                let other = if near(o.a, at) {
                    o.b
                } else if near(o.b, at) {
                    o.a
                } else {
                    continue;
                };
                let v = unit(sub(other, at));
                if dot(u, v) >= best {
                    best = dot(u, v);
                    onward = Some(v);
                }
            }
            if let Some(v) = onward {
                let m = unit(add(u, v));
                return base.iter().map(|&p| add(p, scale(u, -dot(sub(p, at), m) / dot(u, m)))).collect();
            }
            let beyond = add(add(at, scale(u, size * 0.05)), scale(unit(add(e.d1, e.d2)), size * 0.25));
            if inside_mesh(tris, beyond) {
                base
            } else {
                base.iter().map(|&p| add(p, scale(u, reach))).collect()
            }
        };
        out.push(prism(&end(e.a, e.b), &end(e.b, e.a)));
    }
    Ok(out)
}

/// A face the user picked: a point on it and its normal (the TypeScript's FacePick), 6 numbers flat
#[derive(Clone, Copy)]
pub struct Pick {
    pub point: V3,
    pub normal: V3,
}

fn pick_at(f: &[f64], i: usize) -> Pick {
    Pick { point: [f[i], f[i + 1], f[i + 2]], normal: [f[i + 3], f[i + 4], f[i + 5]] }
}

/// A plane of the welded mesh: its unit normal and its offset along it
#[derive(Clone, Copy)]
pub(crate) struct Plane {
    pub(crate) n: V3,
    pub(crate) d: f64,
}

/// The TypeScript's WeldedMesh: the mesh's points and triangles (the ones that span a plane), its planes in the order
/// first met, the plane of each triangle, and the planes at each point (in the order a Set has them).
#[derive(Clone)]
pub(crate) struct Welded {
    pub(crate) points: Vec<V3>,
    pub(crate) triangles: Vec<[usize; 3]>,
    pub(crate) planes: Vec<Plane>,
    pub(crate) plane_of: Vec<usize>,
    pub(crate) planes_at: Vec<Vec<usize>>,
    pub(crate) tol: f64,
}

/// welded: the mesh's triangles grouped by the plane each lies in (planes keyed by their rounded normal and offset)
pub(crate) fn welded(flat: &[f64]) -> Result<Welded, String> {
    let (tol, points, tris) = stitched(flat)?;
    let list = without_spare_corners(&points, &tris, tol);
    let mut planes: Vec<Plane> = Vec::new();
    let mut index: HashMap<(u64, u64, u64, u64), usize> = HashMap::new();
    let mut triangles: Vec<[usize; 3]> = Vec::new();
    let mut plane_of: Vec<usize> = Vec::new();
    let mut planes_at: Vec<Vec<usize>> = vec![Vec::new(); points.len()];
    for t in list {
        let n = unit(cross(sub(points[t[1]], points[t[0]]), sub(points[t[2]], points[t[0]])));
        let l = length(n);
        if l == 0.0 || l.is_nan() {
            continue;
        }
        let d = dot(n, points[t[0]]);
        let k = (key(js_round(n[0] * 1e4)), key(js_round(n[1] * 1e4)), key(js_round(n[2] * 1e4)), key(js_round(d / (tol * 10.0))));
        let p = match index.get(&k) {
            Some(&p) => p,
            None => {
                planes.push(Plane { n, d });
                index.insert(k, planes.len() - 1);
                planes.len() - 1
            }
        };
        triangles.push(t);
        plane_of.push(p);
        for v in t {
            if !planes_at[v].contains(&p) {
                planes_at[v].push(p);
            }
        }
    }
    Ok(Welded { points, triangles, planes, plane_of, planes_at, tol })
}

/// solve(rows): the x nearest to satisfying n·x = b for every (n, b), as the TypeScript does it
fn solve(rows: &[(V3, f64)]) -> V3 {
    let mut m = [[1e-9, 0.0, 0.0, 0.0], [0.0, 1e-9, 0.0, 0.0], [0.0, 0.0, 1e-9, 0.0]];
    for &(n, b) in rows {
        for i in 0..3 {
            for j in 0..3 {
                m[i][j] += n[i] * n[j];
            }
            m[i][3] += n[i] * b;
        }
    }
    for c in 0..3 {
        let mut pivot = c;
        for r in c + 1..3 {
            if m[r][c].abs() > m[pivot][c].abs() {
                pivot = r;
            }
        }
        m.swap(c, pivot);
        for r in 0..3 {
            if r == c {
                continue;
            }
            let k = m[r][c] / m[c][c];
            for j in c..4 {
                let x = k * m[c][j];
                m[r][j] -= x;
            }
        }
    }
    [m[0][3] / m[0][0], m[1][3] / m[1][1], m[2][3] / m[2][2]]
}

/// moved: the mesh with its points moved, as flat triangles; None when a face or a side turned over
fn moved(mesh: &Welded, points: &[V3]) -> Option<Vec<f64>> {
    let side = |p: usize, q: usize| dot(sub(points[q], points[p]), sub(mesh.points[q], mesh.points[p])) > 0.0;
    let mut out: Vec<f64> = Vec::with_capacity(mesh.triangles.len() * 9);
    for t in &mesh.triangles {
        let (a, b, c) = (t[0], t[1], t[2]);
        let n = cross(sub(points[b], points[a]), sub(points[c], points[a]));
        let was = cross(sub(mesh.points[b], mesh.points[a]), sub(mesh.points[c], mesh.points[a]));
        if dot(n, was) <= 0.0 || !side(a, b) || !side(b, c) || !side(c, a) {
            return None;
        }
        out.extend_from_slice(&points[a]);
        out.extend_from_slice(&points[b]);
        out.extend_from_slice(&points[c]);
    }
    Some(out)
}

/// planesPicked: the planes the picked faces lie on, in the order first met (a Set)
fn planes_picked(mesh: &Welded, picks: &[Pick]) -> Vec<usize> {
    let mut m = 0.0f64;
    for &p in &mesh.points {
        m = js_max(m, length(p));
    }
    let tol = js_max(1.0, m * 1e-5);
    let mut out: Vec<usize> = Vec::new();
    for pick in picks {
        for (i, p) in mesh.planes.iter().enumerate() {
            if dot(p.n, pick.normal) > 0.9999 && (dot(p.n, pick.point) - p.d).abs() < tol && !out.contains(&i) {
                out.push(i);
            }
        }
    }
    out
}

/// A tagged answer for the TypeScript: [0, value] for the answer, [1, message] for the string it returns instead
fn answer(v: Value) -> Value {
    Value::Arr(vec![Value::Num(0.0), v])
}
fn refusal(msg: &str) -> Value {
    Value::Arr(vec![Value::Num(1.0), Value::Str(msg.to_string())])
}

/// tangentFaces(flat triangles, pick): every flat piece running smoothly on from the picked one, as 6 numbers a pick
pub fn tangent_faces(flat: &[f64], pick: Pick) -> Result<Vec<f64>, String> {
    let mesh = welded(flat)?;
    let start = planes_picked(&mesh, &[pick]);
    // planes meeting along a side, in the order the sides are first met
    let mut sides: Vec<((usize, usize), Vec<usize>)> = Vec::new();
    let mut side_index: HashMap<(usize, usize), usize> = HashMap::new();
    for (i, t) in mesh.triangles.iter().enumerate() {
        for k in 0..3 {
            let (p, q) = (t[k], t[(k + 1) % 3]);
            let key = if p < q { (p, q) } else { (q, p) };
            let at = match side_index.get(&key) {
                Some(&j) => j,
                None => {
                    sides.push((key, Vec::new()));
                    side_index.insert(key, sides.len() - 1);
                    sides.len() - 1
                }
            };
            sides[at].1.push(mesh.plane_of[i]);
        }
    }
    let mut beside: HashMap<usize, Vec<usize>> = HashMap::new();
    for (_, list) in &sides {
        if list.len() != 2 || list[0] == list[1] {
            continue;
        }
        for (a, b) in [(list[0], list[1]), (list[1], list[0])] {
            let set = beside.entry(a).or_default();
            if !set.contains(&b) {
                set.push(b);
            }
        }
    }
    let cos = js::cos(TANGENT);
    let mut seen: Vec<usize> = start.clone();
    let mut stack: Vec<usize> = start;
    while let Some(a) = stack.pop() {
        let next: Vec<usize> = beside.get(&a).cloned().unwrap_or_default();
        for b in next {
            if !seen.contains(&b) && dot(mesh.planes[a].n, mesh.planes[b].n) >= cos {
                seen.push(b);
                stack.push(b);
            }
        }
    }
    let mut out: Vec<f64> = Vec::with_capacity(seen.len() * 6);
    for &k in &seen {
        let i = mesh.plane_of.iter().position(|&p| p == k).unwrap_or(0);
        let t = mesh.triangles[i];
        let (a, b, c) = (mesh.points[t[0]], mesh.points[t[1]], mesh.points[t[2]]);
        let point = scale(add(add(a, b), c), 1.0 / 3.0);
        out.extend_from_slice(&point);
        out.extend_from_slice(&mesh.planes[k].n);
    }
    Ok(out)
}

/// shellCopies(flat triangles, thickness, inside, open picks): the two solids of a shell, or the string why not
pub fn shell_copies(flat: &[f64], thickness: f64, inside: bool, open: &[Pick]) -> Result<Value, String> {
    let mesh = welded(flat)?;
    if mesh.triangles.is_empty() {
        return Ok(refusal("That object has no faces to shell."));
    }
    let opened = planes_picked(&mesh, open);
    if opened.len() == mesh.planes.len() {
        return Ok(refusal("Leave at least one face closed."));
    }
    // each corner moves by the thickness along its faces' normals; the open faces' copies stand off the solid
    let shifted = |amount: f64, stand_off: f64| -> Vec<V3> {
        (0..mesh.points.len())
            .map(|i| {
                let rows: Vec<(V3, f64)> = mesh.planes_at[i].iter().map(|&k| (mesh.planes[k].n, if opened.contains(&k) { stand_off } else { amount })).collect();
                add(mesh.points[i], solve(&rows))
            })
            .collect()
    };
    let too_thick = "The shell's too thick for this solid: its faces would cross.";
    let original = match moved(&mesh, &mesh.points) {
        Some(f) => f,
        None => return Err(to_typescript("a mesh whose corners do not move back to themselves")),
    };
    if inside {
        return Ok(match moved(&mesh, &shifted(-thickness, thickness)) {
            Some(inner) => answer(Value::Arr(vec![Value::Nums(original), Value::Nums(inner)])),
            None => refusal(too_thick),
        });
    }
    let outer = match moved(&mesh, &shifted(thickness, 0.0)) {
        Some(o) => o,
        None => return Ok(refusal(too_thick)),
    };
    if opened.is_empty() {
        return Ok(answer(Value::Arr(vec![Value::Nums(outer), Value::Nums(original)])));
    }
    Ok(match moved(&mesh, &shifted(0.0, thickness * 2.0)) {
        Some(inner) => answer(Value::Arr(vec![Value::Nums(outer), Value::Nums(inner)])),
        None => refusal(too_thick),
    })
}

/// taperedFace(flat triangles, face, reference, angle): the solid with the face turned, or the string why not
pub fn tapered_face(flat: &[f64], face: Pick, reference: Pick, angle: f64) -> Result<Value, String> {
    let mesh = welded(flat)?;
    let picked = planes_picked(&mesh, &[face]);
    let k = match picked.first() {
        Some(&k) => k,
        None => return Ok(refusal("Click a flat face of the solid to taper.")),
    };
    let n = mesh.planes[k].n;
    // the reference's direction square to the face, from that plane toward the face's middle
    let mut across = sub(reference.normal, scale(n, dot(reference.normal, n)));
    if length(across) < 1e-6 {
        return Ok(refusal("The reference plane is parallel to that face: nothing to turn it about."));
    }
    across = unit(across);
    let face_points: Vec<V3> = (0..mesh.points.len()).filter(|&i| mesh.planes_at[i].contains(&k)).map(|i| mesh.points[i]).collect();
    let sum = face_points.iter().fold([0.0, 0.0, 0.0], |a, &p| add(a, p));
    let middle = scale(sum, 1.0 / face_points.len() as f64);
    let off = dot(reference.normal, sub(middle, reference.point));
    if off * dot(reference.normal, across) < 0.0 {
        across = scale(across, -1.0);
    }
    let a = (angle * std::f64::consts::PI) / 180.0;
    let turned = add(scale(n, js::cos(a)), scale(across, js::sin(a)));
    // a point on the line the face turns about: in the face, in the reference plane
    let rn = unit(cross(n, reference.normal));
    let line = solve(&[(n, mesh.planes[k].d), (reference.normal, dot(reference.normal, reference.point)), (rn, dot(rn, middle))]);
    let plane_d = dot(turned, line);
    let points: Vec<V3> = (0..mesh.points.len())
        .map(|i| {
            let p = mesh.points[i];
            let at = &mesh.planes_at[i];
            if !at.contains(&k) {
                return p;
            }
            // from where it is, so a corner partway along a side stays on that side
            let mut rows: Vec<(V3, f64)> = vec![(turned, plane_d - dot(turned, p))];
            for &o in at.iter().filter(|&&o| o != k) {
                rows.push((mesh.planes[o].n, mesh.planes[o].d - dot(mesh.planes[o].n, p)));
            }
            add(p, solve(&rows))
        })
        .collect();
    Ok(match moved(&mesh, &points) {
        Some(f) => answer(Value::Nums(f)),
        None => refusal("That taper's too steep for this solid: its faces would cross."),
    })
}

/// meshVolume(flat triangles): the sum of each triangle's signed volume against the origin, made positive
pub fn mesh_volume(flat: &[f64]) -> f64 {
    let mut v = 0.0f64;
    for t in flat.chunks_exact(9) {
        let a: V3 = [t[0], t[1], t[2]];
        let b: V3 = [t[3], t[4], t[5]];
        let c: V3 = [t[6], t[7], t[8]];
        v += dot(a, cross(b, c)) / 6.0;
    }
    v.abs()
}

/// isClosedMesh(flat triangles): whether every side of the welded mesh is shared by exactly two triangles
pub fn is_closed_mesh(flat: &[f64]) -> Result<bool, String> {
    let (_, _, tris) = stitched(flat)?;
    let mut sides: HashMap<(usize, usize), u32> = HashMap::new();
    for t in &tris {
        for k in 0..3 {
            let (a, b) = (t[k], t[(k + 1) % 3]);
            let key = if a < b { (a, b) } else { (b, a) };
            *sides.entry(key).or_insert(0) += 1;
        }
    }
    Ok(sides.values().all(|&n| n == 2))
}

/// healed(flat triangles): the welded solid less its spare corners, as flat triangles (indexed)
pub fn healed(flat: &[f64]) -> Result<Vec<f64>, String> {
    let (points, list) = indexed(flat)?;
    let mut out: Vec<f64> = Vec::with_capacity(list.len() * 9);
    for t in &list {
        for &i in t {
            out.extend_from_slice(&points[i]);
        }
    }
    Ok(out)
}

/// faceOutline(flat triangles, picks): the sides with the picked faces on just one of their two triangles, 6 numbers
/// each, in the order the TypeScript's Map gives them (first met; a repeat keeps its place and takes the later p, q)
pub fn face_outline(flat: &[f64], picks: &[Pick]) -> Result<Vec<f64>, String> {
    let mesh = welded(flat)?;
    let picked = planes_picked(&mesh, picks);
    let mut order: Vec<(usize, usize, bool)> = Vec::new();
    let mut at: HashMap<(usize, usize), usize> = HashMap::new();
    for (i, t) in mesh.triangles.iter().enumerate() {
        let mine = picked.contains(&mesh.plane_of[i]);
        for k in 0..3 {
            let (p, q) = (t[k], t[(k + 1) % 3]);
            let key = if p < q { (p, q) } else { (q, p) };
            match at.get(&key) {
                Some(&slot) => {
                    let was = order[slot].2;
                    order[slot] = (p, q, was != mine);
                }
                None => {
                    at.insert(key, order.len());
                    order.push((p, q, mine));
                }
            }
        }
    }
    let mut out: Vec<f64> = Vec::new();
    for (p, q, keep) in order {
        if keep {
            out.extend_from_slice(&mesh.points[p]);
            out.extend_from_slice(&mesh.points[q]);
        }
    }
    Ok(out)
}

/// CREASE = (20 * Math.PI) / 180, as the TypeScript's Math.cos(CREASE) takes it through js::cos
fn crease_cos() -> f64 {
    js::cos((20.0 * std::f64::consts::PI) / 180.0)
}

/// distanceToSegment(p, a, b)
fn dist_seg(p: V3, a: V3, b: V3) -> f64 {
    let ab = sub(b, a);
    let t = js::min(1.0, js::max(0.0, dot(sub(p, a), ab) / js::max(dot(ab, ab), 1e-12)));
    length(sub(p, add(a, scale(ab, t))))
}

/// distanceToTriangle(p, a, b, c)
fn dist_tri(p: V3, a: V3, b: V3, c: V3) -> f64 {
    let n = cross(sub(b, a), sub(c, a));
    let on = dot(cross(sub(b, a), sub(p, a)), n) >= 0.0 && dot(cross(sub(c, b), sub(p, b)), n) >= 0.0 && dot(cross(sub(a, c), sub(p, c)), n) >= 0.0;
    if on {
        return dot(n, sub(p, a)).abs() / js::max(length(n), 1e-12);
    }
    js::min_of(&[dist_seg(p, a, b), dist_seg(p, b, c), dist_seg(p, c, a)])
}

/// turningOf(ring): the sum of each point's cross with the next
fn turning_of(ring: &[V3]) -> V3 {
    let n = ring.len();
    ring.iter().enumerate().fold([0.0, 0.0, 0.0], |sum, (i, &p)| add(sum, cross(p, ring[(i + 1) % n])))
}

/// A SolidFace as the TypeScript has it: its welded mesh, the triangles that make it (in the order its Set has them),
/// whether it is flat, its plane, normal, the click, its loops and the corners that travel with it (both in order)
pub(crate) struct Face {
    pub(crate) mesh: Welded,
    pub(crate) tris: Vec<usize>,
    pub(crate) flat: bool,
    pub(crate) plane: usize,
    pub(crate) normal: V3,
    pub(crate) point: V3,
    pub(crate) rings: Vec<Vec<usize>>,
    pub(crate) carried: Vec<usize>,
}

/// The face's 11 arguments from the TypeScript (faceArgs in solidOps.ts), from argument `at` on
pub(crate) fn read_face(input: &Value, at: usize) -> Result<Face, String> {
    let arr = |i: usize| -> Result<Vec<f64>, String> {
        match input.at(at + i) {
            Value::F64s(f) => Ok(f.clone()),
            _ => Err("a face's arguments must be Float64Arrays".into()),
        }
    };
    let points: Vec<V3> = arr(0)?.chunks_exact(3).map(|t| [t[0], t[1], t[2]]).collect();
    let triangles: Vec<[usize; 3]> = arr(1)?.chunks_exact(3).map(|t| [t[0] as usize, t[1] as usize, t[2] as usize]).collect();
    let planes: Vec<Plane> = arr(2)?.chunks_exact(4).map(|t| Plane { n: [t[0], t[1], t[2]], d: t[3] }).collect();
    let plane_of: Vec<usize> = arr(3)?.iter().map(|&v| v as usize).collect();
    let (flat_at, counts) = (arr(4)?, arr(5)?);
    let mut planes_at: Vec<Vec<usize>> = Vec::with_capacity(counts.len());
    let mut k = 0usize;
    for &c in &counts {
        let c = c as usize;
        planes_at.push(flat_at[k..k + c].iter().map(|&v| v as usize).collect());
        k += c;
    }
    let tris: Vec<usize> = arr(6)?.iter().map(|&v| v as usize).collect();
    let (rings_flat, ring_counts) = (arr(7)?, arr(8)?);
    let mut rings: Vec<Vec<usize>> = Vec::with_capacity(ring_counts.len());
    let mut k = 0usize;
    for &c in &ring_counts {
        let c = c as usize;
        rings.push(rings_flat[k..k + c].iter().map(|&v| v as usize).collect());
        k += c;
    }
    let carried: Vec<usize> = arr(9)?.iter().map(|&v| v as usize).collect();
    let s = arr(10)?;
    if s.len() < 9 {
        return Err("the face's scalars must be nine numbers".into());
    }
    Ok(Face {
        mesh: Welded { points, triangles, planes, plane_of, planes_at, tol: s[8] },
        tris,
        flat: s[0] == 1.0,
        plane: s[1] as usize,
        normal: [s[2], s[3], s[4]],
        point: [s[5], s[6], s[7]],
        rings,
        carried,
    })
}

/// The face as the TypeScript's SolidFace (solidFace's answer): the wire the TypeScript rebuilds its objects from
pub(crate) fn face_value(f: &Face) -> Value {
    let ints = |v: &[usize]| Value::Nums(v.iter().map(|&i| i as f64).collect());
    let mesh = Value::Obj(vec![
        (Key::from("points"), Value::Nums(f.mesh.points.iter().flat_map(|p| p.iter().copied()).collect())),
        (Key::from("triangles"), Value::Nums(f.mesh.triangles.iter().flat_map(|t| t.iter().map(|&i| i as f64)).collect())),
        (
            Key::from("planes"),
            Value::Arr(f.mesh.planes.iter().map(|p| Value::Obj(vec![(Key::from("n"), Value::Nums(p.n.to_vec())), (Key::from("d"), Value::Num(p.d))])).collect()),
        ),
        (Key::from("planeOf"), ints(&f.mesh.plane_of)),
        (Key::from("planesAt"), Value::Arr(f.mesh.planes_at.iter().map(|s| ints(s)).collect())),
        (Key::from("tol"), Value::Num(f.mesh.tol)),
    ]);
    Value::Obj(vec![
        (Key::from("mesh"), mesh),
        (Key::from("triangles"), ints(&f.tris)),
        (Key::from("flat"), Value::Bool(f.flat)),
        (Key::from("plane"), Value::Num(f.plane as f64)),
        (Key::from("normal"), Value::Nums(f.normal.to_vec())),
        (Key::from("point"), Value::Nums(f.point.to_vec())),
        (Key::from("rings"), Value::Arr(f.rings.iter().map(|r| ints(r)).collect())),
        (Key::from("carried"), ints(&f.carried)),
    ])
}

/// solidFace(flat triangles, pick): the face a click landed on, or the string saying there is none
fn solid_face(flat: &[f64], pick: Pick) -> Result<Value, String> {
    Ok(match face_of(welded(flat)?, pick)? {
        Ok(face) => answer(face_value(&face)),
        Err(msg) => refusal(&msg),
    })
}

/// The face a pick lands on in a welded mesh: Ok(Err(why)) is the string solidFace returns instead of a face.
pub(crate) fn face_of(mesh: Welded, pick: Pick) -> Result<Result<Face, String>, String> {
    let planes = planes_picked(&mesh, std::slice::from_ref(&pick));
    let n = mesh.triangles.len();
    let mut start: Option<usize> = None;
    let mut nearest = f64::INFINITY;
    for (i, t) in mesh.triangles.iter().enumerate() {
        if !planes.is_empty() && !planes.contains(&mesh.plane_of[i]) {
            continue;
        }
        let d = dist_tri(pick.point, mesh.points[t[0]], mesh.points[t[1]], mesh.points[t[2]]);
        if d < nearest {
            nearest = d;
            start = Some(i);
        }
    }
    let start = match start {
        Some(s) => s,
        None => return Ok(Err("That object has no face there.".to_string())),
    };
    let side_key = |p: usize, q: usize| if p < q { (p, q) } else { (q, p) };
    let mut by_side: HashMap<(usize, usize), Vec<usize>> = HashMap::new();
    for (i, t) in mesh.triangles.iter().enumerate() {
        for k in 0..3 {
            by_side.entry(side_key(t[k], t[(k + 1) % 3])).or_default().push(i);
        }
    }
    let smooth = crease_cos();
    let mut chosen: Vec<usize> = vec![start];
    let mut in_chosen = vec![false; n];
    in_chosen[start] = true;
    let mut stack = vec![start];
    let mut flat = true;
    while let Some(i) = stack.pop() {
        let t = mesh.triangles[i];
        for k in 0..3 {
            if let Some(list) = by_side.get(&side_key(t[k], t[(k + 1) % 3])) {
                for &o in list {
                    if in_chosen[o] {
                        continue;
                    }
                    let same = mesh.plane_of[o] == mesh.plane_of[i];
                    if !same && dot(mesh.planes[mesh.plane_of[o]].n, mesh.planes[mesh.plane_of[i]].n) < smooth {
                        continue;
                    }
                    if !same {
                        flat = false;
                    }
                    in_chosen[o] = true;
                    chosen.push(o);
                    stack.push(o);
                }
            }
        }
    }
    // the sides with the face on one of their two triangles, each way round it (a directed Map: a side taken off by its reverse)
    let mut rim: Vec<Option<(usize, usize)>> = Vec::new();
    let mut rim_at: HashMap<(usize, usize), usize> = HashMap::new();
    for &i in &chosen {
        let t = mesh.triangles[i];
        for k in 0..3 {
            let (p, q) = (t[k], t[(k + 1) % 3]);
            if let Some(slot) = rim_at.remove(&(q, p)) {
                rim[slot] = None;
            } else if !rim_at.contains_key(&(p, q)) {
                rim_at.insert((p, q), rim.len());
                rim.push(Some((p, q)));
            }
        }
    }
    let live: Vec<(usize, usize)> = rim.iter().flatten().copied().collect();
    let mut from: HashMap<usize, Vec<usize>> = HashMap::new();
    for &(p, q) in &live {
        from.entry(p).or_default().push(q);
    }
    let mut rings: Vec<Vec<usize>> = Vec::new();
    for &(p, _) in &live {
        if from.get(&p).map_or(true, |v| v.is_empty()) {
            continue;
        }
        let mut ring = vec![p];
        let mut at = from.get_mut(&p).and_then(|v| v.pop()).unwrap_or(p);
        while at != p {
            ring.push(at);
            match from.get_mut(&at).and_then(|v| v.pop()) {
                None => break,
                Some(next) => at = next,
            }
        }
        rings.push(ring);
    }
    let mut keyed: Vec<(f64, Vec<usize>)> = rings
        .into_iter()
        .map(|r| {
            let pts: Vec<V3> = r.iter().map(|&v| mesh.points[v]).collect();
            (length(turning_of(&pts)), r)
        })
        .collect();
    keyed.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
    let rings: Vec<Vec<usize>> = keyed.into_iter().map(|(_, r)| r).collect();
    // the rest of the solid in connected pieces: one that doesn't reach the outer loop stands on the face or is sunk in it
    let outer: HashSet<(usize, usize)> = match rings.first() {
        Some(r) => (0..r.len()).map(|i| side_key(r[i], r[(i + 1) % r.len()])).collect(),
        None => HashSet::new(),
    };
    let mut carried: Vec<usize> = Vec::new();
    let mut carried_mark = vec![false; mesh.points.len()];
    let mut seen = in_chosen.clone();
    for i in 0..n {
        if seen[i] {
            continue;
        }
        let mut piece = vec![i];
        seen[i] = true;
        let mut reaches = false;
        let mut j = 0;
        while j < piece.len() {
            let t = mesh.triangles[piece[j]];
            for k in 0..3 {
                let key = side_key(t[k], t[(k + 1) % 3]);
                if outer.contains(&key) {
                    reaches = true;
                }
                if let Some(list) = by_side.get(&key) {
                    for &o in list {
                        if seen[o] {
                            continue;
                        }
                        seen[o] = true;
                        piece.push(o);
                    }
                }
            }
            j += 1;
        }
        if !reaches {
            for &p in &piece {
                for &v in &mesh.triangles[p] {
                    if !carried_mark[v] {
                        carried_mark[v] = true;
                        carried.push(v);
                    }
                }
            }
        }
    }
    let plane = mesh.plane_of[start];
    Ok(Ok(Face { normal: mesh.planes[plane].n, mesh, tris: chosen, flat, plane, point: pick.point, rings, carried }))
}

/// planesOfFace: the planes at each corner of the face, in the order a Set has them
fn planes_of_face(f: &Face) -> HashMap<usize, Vec<usize>> {
    let mut out: HashMap<usize, Vec<usize>> = HashMap::new();
    for &i in &f.tris {
        let p = f.mesh.plane_of[i];
        for &v in &f.mesh.triangles[i] {
            let set = out.entry(v).or_default();
            if !set.contains(&p) {
                set.push(p);
            }
        }
    }
    out
}

/// offCorner: where a corner of the face goes when the face stands off by `distance`, square to its own planes
fn off_corner(f: &Face, planes_of: &HashMap<usize, Vec<usize>>, v: usize, distance: f64) -> V3 {
    let ks: Vec<usize> = planes_of.get(&v).cloned().unwrap_or_else(|| vec![f.plane]);
    let rows: Vec<(V3, f64)> = ks.iter().map(|&k| (f.mesh.planes[k].n, distance)).collect();
    add(f.mesh.points[v], solve(&rows))
}

/// turnedOver: each triangle facing the other way
fn turned_over(tris: &[f64]) -> Vec<f64> {
    let mut out: Vec<f64> = Vec::with_capacity(tris.len());
    for t in tris.chunks_exact(9) {
        out.extend_from_slice(&t[6..9]);
        out.extend_from_slice(&t[3..6]);
        out.extend_from_slice(&t[0..3]);
    }
    out
}

/// faceSlab(face, distance): the closed solid between a face and its copy, square sides
fn face_slab(f: &Face, distance: f64) -> Vec<f64> {
    let planes = planes_of_face(f);
    let top = |v: usize| off_corner(f, &planes, v, distance);
    let pts = &f.mesh.points;
    let mut out: Vec<f64> = Vec::new();
    for &i in &f.tris {
        let [a, b, c] = f.mesh.triangles[i];
        out.extend_from_slice(&pts[c]);
        out.extend_from_slice(&pts[b]);
        out.extend_from_slice(&pts[a]);
        out.extend_from_slice(&top(a));
        out.extend_from_slice(&top(b));
        out.extend_from_slice(&top(c));
    }
    for ring in &f.rings {
        let n = ring.len();
        for (i, &p) in ring.iter().enumerate() {
            let q = ring[(i + 1) % n];
            out.extend_from_slice(&pts[p]);
            out.extend_from_slice(&pts[q]);
            out.extend_from_slice(&top(q));
            out.extend_from_slice(&pts[p]);
            out.extend_from_slice(&top(q));
            out.extend_from_slice(&top(p));
        }
    }
    if distance < 0.0 {
        turned_over(&out)
    } else {
        out
    }
}

/// ringCorners(points): the corners (the points turning past CREASE), or four round a smooth ring
fn ring_corners(points: &[V3]) -> Vec<usize> {
    let n = points.len();
    let cc = crease_cos();
    let sharp: Vec<usize> = (0..n)
        .filter(|&i| {
            let a = unit(sub(points[i], points[(i + n - 1) % n]));
            let b = unit(sub(points[(i + 1) % n], points[i]));
            dot(a, b) < cc
        })
        .collect();
    if !sharp.is_empty() {
        sharp
    } else {
        (0..4).map(|k| (k * n) / 4).collect()
    }
}

/// travelLines(face, to): the lines of a face's loops, their copies and lines between, 12 numbers each (a point at each end)
fn travel_lines(f: &Face, to: &dyn Fn(usize) -> V3) -> Vec<f64> {
    let pts = &f.mesh.points;
    let mut out: Vec<f64> = Vec::new();
    for ring in &f.rings {
        let n = ring.len();
        for (i, &p) in ring.iter().enumerate() {
            let q = ring[(i + 1) % n];
            out.extend_from_slice(&pts[p]);
            out.extend_from_slice(&pts[q]);
            out.extend_from_slice(&to(p));
            out.extend_from_slice(&to(q));
        }
        let rp: Vec<V3> = ring.iter().map(|&v| pts[v]).collect();
        for i in ring_corners(&rp) {
            out.extend_from_slice(&pts[ring[i]]);
            out.extend_from_slice(&to(ring[i]));
        }
    }
    out
}

/// movedCorner: where a point of the solid goes when Move Face moves the face
fn moved_corner(f: &Face, on_face: &HashMap<usize, Vec<usize>>, v: usize, distance: f64) -> V3 {
    let p = f.mesh.points[v];
    if f.carried.contains(&v) {
        return add(p, scale(f.normal, distance));
    }
    if !on_face.contains_key(&v) {
        return p;
    }
    let mut rows: Vec<(V3, f64)> = vec![(f.normal, distance)];
    for &k in f.mesh.planes_at[v].iter().filter(|&&k| k != f.plane) {
        rows.push((f.mesh.planes[k].n, 0.0));
    }
    add(p, solve(&rows))
}

/// movedFace(face, distance): the solid with a flat face moved; a tagged answer
fn moved_face(f: &Face, distance: f64) -> Result<Value, String> {
    if !f.flat {
        return Ok(refusal("Move Face takes a flat face. Use Extrude Face for a curved one."));
    }
    let on_face = planes_of_face(f);
    let points: Vec<V3> = (0..f.mesh.points.len()).map(|v| moved_corner(f, &on_face, v, distance)).collect();
    let result = match moved(&f.mesh, &points) {
        Some(r) => r,
        None => return Ok(refusal("That's too far for this solid: its faces would cross.")),
    };
    let original = moved(&f.mesh, &f.mesh.points).ok_or_else(|| to_typescript("a solid whose own corners do not move back"))?;
    if mesh_volume(&result) < 1e-6 * mesh_volume(&original) {
        return Ok(refusal("That's too far for this solid: its faces would cross."));
    }
    Ok(answer(Value::Nums(result)))
}

/// ringSlab(ring, normal, distance): the closed solid on a flat ring; a tagged answer
pub(crate) fn ring_slab(ring: &[V3], normal: V3, distance: f64) -> Value {
    let way = dot(turning_of(ring), normal);
    if way.abs() < 1e-6 {
        return refusal("That curve has no area on this face.");
    }
    let round: Vec<V3> = if way > 0.0 { ring.to_vec() } else { ring.iter().rev().copied().collect() };
    let caps = crate::loft::cap_triangles(&round);
    if caps.is_empty() {
        return refusal("That curve crosses itself.");
    }
    let off = |p: V3| add(p, scale(normal, distance));
    let n = round.len();
    let mut out: Vec<f64> = Vec::new();
    for [a, b, c] in caps {
        out.extend_from_slice(&round[c]);
        out.extend_from_slice(&round[b]);
        out.extend_from_slice(&round[a]);
        out.extend_from_slice(&off(round[a]));
        out.extend_from_slice(&off(round[b]));
        out.extend_from_slice(&off(round[c]));
    }
    for i in 0..n {
        let (p, q) = (round[i], round[(i + 1) % n]);
        out.extend_from_slice(&p);
        out.extend_from_slice(&q);
        out.extend_from_slice(&off(q));
        out.extend_from_slice(&p);
        out.extend_from_slice(&off(q));
        out.extend_from_slice(&off(p));
    }
    answer(Value::Nums(if distance < 0.0 { turned_over(&out) } else { out }))
}

// ---- ops 524 to 534: the rings, the face wire's loops and the solid edges' helpers (Part 7) ----

/// Argument `i` as a Float64Array.
fn flat_arg(input: &Value, i: usize, what: &str) -> Result<Vec<f64>, String> {
    match input.at(i) {
        Value::F64s(f) => Ok(f.clone()),
        _ => Err(format!("{what} must be a Float64Array")),
    }
}

/// Argument `i` as a number.
fn num_arg(input: &Value, i: usize, what: &str) -> Result<f64, String> {
    match input.at(i) {
        Value::Num(v) => Ok(*v),
        _ => Err(format!("{what} must be a number")),
    }
}

/// Three numbers as a point.
fn v3_of(f: &[f64]) -> Result<V3, String> {
    if f.len() != 3 {
        return Err("a point must be a Float64Array of 3".into());
    }
    Ok([f[0], f[1], f[2]])
}

/// Flat numbers, three to a point, as points.
fn points_of(f: &[f64]) -> Vec<V3> {
    f.chunks_exact(3).map(|t| [t[0], t[1], t[2]]).collect()
}

/// A whole number from a float, when it is an index into a list of `len`.
fn index_of(v: f64, len: usize) -> Option<usize> {
    if v >= 0.0 && v.fract() == 0.0 && (v as usize) < len {
        Some(v as usize)
    } else {
        None
    }
}

/// A SolidEdge's point on the face's plane (op 522's formula).
fn on_face_plane(face: &Face, p: V3) -> V3 {
    sub(p, scale(face.normal, dot(face.normal, sub(p, face.point))))
}

/// The edges from their flat 19 numbers each.
fn edges_of(f: &[f64]) -> Vec<Edge> {
    (0..f.len() / 19).map(|i| edge_at(f, i * 19)).collect()
}

/// Whether the edge at index i is an outside corner (its 19th number).
fn convex_of(f: &[f64], i: usize) -> bool {
    f[i * 19 + 18] == 1.0
}

/// insideRing(p, ring, normal): the ring seen along the normal, in the two axes across it.
fn inside_ring(p: V3, ring: &[V3], normal: V3) -> bool {
    let (an, bn, cn) = (normal[0].abs(), normal[1].abs(), normal[2].abs());
    let axis = if cn >= an && cn >= bn {
        2
    } else if bn >= an {
        1
    } else {
        0
    };
    let (u, v) = ((axis + 1) % 3, (axis + 2) % 3);
    let mut inside = false;
    let n = ring.len();
    let mut j = n.wrapping_sub(1);
    for i in 0..n {
        let (a, b) = (ring[i], ring[j]);
        if (a[v] > p[v]) != (b[v] > p[v]) && p[u] < ((b[u] - a[u]) * (p[v] - a[v])) / (b[v] - a[v]) + a[u] {
            inside = !inside;
        }
        j = i;
    }
    inside
}

/// nestedRings(rings, normal): per shape, its outer ring and its holes (indices into rings), in the TypeScript's order.
pub(crate) fn nested_rings(rings: &[Vec<V3>], normal: V3) -> Vec<(usize, Vec<usize>)> {
    let count = rings.len();
    let depth: Vec<usize> = (0..count).map(|i| (0..count).filter(|&j| j != i && inside_ring(rings[i][0], &rings[j], normal)).count()).collect();
    let mut out = Vec::new();
    for i in 0..count {
        if depth[i] % 2 == 1 {
            continue;
        }
        let holes: Vec<usize> = (0..count).filter(|&j| depth[j] == depth[i] + 1 && inside_ring(rings[j][0], &rings[i], normal)).collect();
        out.push((i, holes));
    }
    out
}

/// A point's nearest place on a loop of points (nearestOnRing).
struct Near {
    side: usize,
    along: f64,
    point: V3,
    off: f64,
}

fn nearest_on_ring(ring: &[V3], p: V3) -> Near {
    let mut best = Near { side: 0, along: 0.0, point: ring.first().copied().unwrap_or([0.0; 3]), off: f64::INFINITY };
    for side in 0..ring.len() {
        let a = ring[side];
        let b = ring[(side + 1) % ring.len()];
        let ab = sub(b, a);
        let along = js::min(1.0, js::max(0.0, dot(sub(p, a), ab) / js::max(dot(ab, ab), 1e-12)));
        let point = add(a, scale(ab, along));
        let off = length(sub(p, point));
        if off < best.off {
            best = Near { side, along, point, off };
        }
    }
    best
}

/// splitFaceRing(face, curve, at): [0, flat points] or [1, message]
fn split_face_ring(face: &Face, curve: &[V3], at: V3) -> Value {
    let ring: Vec<V3> = face.rings.first().map(|r| r.iter().map(|&v| face.mesh.points[v]).collect()).unwrap_or_default();
    let c: Vec<V3> = curve.iter().map(|&p| on_face_plane(face, p)).collect();
    if ring.len() < 3 || c.len() < 2 {
        return refusal("That face has no edge to split from.");
    }
    let s = nearest_on_ring(&ring, c[0]);
    let e = nearest_on_ring(&ring, c[c.len() - 1]);
    let reach = js::max(1.0, ring.iter().fold(0.0, |m, &p| js::max(m, length(sub(p, ring[0])))) * 2e-3);
    if s.off > reach || e.off > reach {
        return refusal("An open curve must run from edge to edge. Close it, or draw it to the edges.");
    }
    let walk = |from: &Near, to: &Near| -> Vec<V3> {
        if from.side == to.side && to.along >= from.along {
            return Vec::new();
        }
        let mut out = Vec::new();
        let mut i = from.side;
        loop {
            i = (i + 1) % ring.len();
            out.push(ring[i]);
            if i == to.side {
                break;
            }
        }
        out
    };
    let mut line = vec![s.point];
    line.extend_from_slice(&c[1..c.len() - 1]);
    line.push(e.point);
    let mut one = line.clone();
    one.extend(walk(&e, &s));
    let out = if inside_ring(at, &one, face.normal) {
        one
    } else {
        let mut rev = line.clone();
        rev.reverse();
        rev.extend(walk(&s, &e));
        rev
    };
    answer(Value::Nums(out.iter().flat_map(|p| p.iter().copied()).collect()))
}

/// faceAndNeighbours(face): the triangles of the face, then of the faces next to it, in the order the Set has them.
fn face_and_neighbours(face: &Face) -> Vec<usize> {
    let side_key = |p: usize, q: usize| if p < q { (p, q) } else { (q, p) };
    let mut by_side: HashMap<(usize, usize), Vec<usize>> = HashMap::new();
    for (i, t) in face.mesh.triangles.iter().enumerate() {
        for k in 0..3 {
            by_side.entry(side_key(t[k], t[(k + 1) % 3])).or_default().push(i);
        }
    }
    let next = |i: usize| -> Vec<usize> {
        let t = face.mesh.triangles[i];
        (0..3).flat_map(|k| by_side.get(&side_key(t[k], t[(k + 1) % 3])).cloned().unwrap_or_default()).collect()
    };
    let smooth = crease_cos();
    let mut out: Vec<usize> = Vec::new();
    let mut members: HashSet<usize> = HashSet::new();
    for &i in &face.tris {
        if members.insert(i) {
            out.push(i);
        }
    }
    let mut stack: Vec<usize> = Vec::new();
    for &i in &face.tris {
        for o in next(i) {
            if members.insert(o) {
                out.push(o);
                stack.push(o);
            }
        }
    }
    while let Some(i) = stack.pop() {
        for o in next(i) {
            if members.contains(&o) {
                continue;
            }
            let same = face.mesh.plane_of[o] == face.mesh.plane_of[i];
            if !same && dot(face.mesh.planes[face.mesh.plane_of[o]].n, face.mesh.planes[face.mesh.plane_of[i]].n) < smooth {
                continue;
            }
            members.insert(o);
            out.push(o);
            stack.push(o);
        }
    }
    out
}

/// rimSideAt(face, p): the loop nearest p and the side of it
fn rim_side_at(face: &Face, p: V3) -> (usize, usize) {
    let mut best = (0usize, 0usize);
    let mut off = f64::INFINITY;
    for (r, ring) in face.rings.iter().enumerate() {
        let pts: Vec<V3> = ring.iter().map(|&v| face.mesh.points[v]).collect();
        let found = nearest_on_ring(&pts, p);
        if found.off < off {
            off = found.off;
            best = (r, found.side);
        }
    }
    best
}

/// inwardOfSide(face, ring, side): which way into the face a side of its loop looks (the caller checks the indices)
fn inward_of_side(face: &Face, ring: usize, side: usize) -> V3 {
    let r = &face.rings[ring];
    unit(cross(face.normal, sub(face.mesh.points[r[(side + 1) % r.len()]], face.mesh.points[r[side]])))
}

/// runOf(sides, count): the sides in order round a loop, when they run on from one another (sides are unique, in order)
fn run_of(sides: &[usize], count: usize) -> Option<Vec<usize>> {
    if sides.len() == count {
        return Some((0..count).collect());
    }
    let set: HashSet<usize> = sides.iter().copied().collect();
    let start: Vec<usize> = sides.iter().copied().filter(|&i| !set.contains(&((i + count - 1) % count))).collect();
    if start.len() != 1 {
        return None;
    }
    Some((0..sides.len()).map(|k| (start[0] + k) % count).collect())
}

/// offsetRim(face, ring, sides, distance): [0, closed, flat points] or [1, message]
fn offset_rim(face: &Face, ring: usize, sides: &[usize], distance: f64) -> Value {
    let points: Vec<V3> = face.rings[ring].iter().map(|&v| face.mesh.points[v]).collect();
    let n = points.len();
    let normal = face.normal;
    let tagged = |closed: bool, pts: &[V3]| Value::Arr(vec![Value::Num(0.0), Value::Bool(closed), Value::Nums(pts.iter().flat_map(|p| p.iter().copied()).collect())]);
    let Some(run) = run_of(sides, n) else {
        return refusal("Only edges that run on from one another can be offset together.");
    };
    let look = |i: usize| inward_of_side(face, ring, i);
    let joined = |a: usize, b: usize, p: V3| add(p, solve(&[(look(a), distance), (look(b), distance), (normal, 0.0)]));
    let too_far = "That's too far for this face: the curve would cross itself.";
    let keeps_way = |out: &[V3], was: &[V3]| (0..out.len()).all(|i| i + 1 >= out.len() || dot(sub(out[i + 1], out[i]), sub(was[i + 1], was[i])) > 0.0);
    if run.len() == n {
        let out: Vec<V3> = (0..n).map(|i| joined((i + n - 1) % n, i, points[i])).collect();
        let mut closed_out = out.clone();
        closed_out.push(out[0]);
        let mut closed_was = points.clone();
        closed_was.push(points[0]);
        return if keeps_way(&closed_out, &closed_was) { tagged(true, &out) } else { refusal(too_far) };
    }
    let mut was: Vec<V3> = run.iter().map(|&i| points[i]).collect();
    was.push(points[(run[run.len() - 1] + 1) % n]);
    let mut out: Vec<V3> = Vec::with_capacity(was.len());
    for (k, &p) in was.iter().enumerate() {
        out.push(if k == 0 {
            add(p, scale(look(run[0]), distance))
        } else if k == run.len() {
            add(p, scale(look(run[k - 1]), distance))
        } else {
            joined(run[k - 1], run[k], p)
        });
    }
    if !keeps_way(&out, &was) {
        return refusal(too_far);
    }
    if distance <= 0.0 {
        return tagged(false, &out);
    }
    // into the face, its ends run on to the edge
    let to_edge = |from: V3, along: V3| -> Option<V3> {
        let mut best: Option<V3> = None;
        let mut nearest = f64::INFINITY;
        for r in &face.rings {
            for (i, &v) in r.iter().enumerate() {
                let a = face.mesh.points[v];
                let b = face.mesh.points[r[(i + 1) % r.len()]];
                let across = dot(normal, cross(along, sub(b, a)));
                if across.abs() < 1e-9 {
                    continue;
                }
                let t = dot(normal, cross(sub(a, from), sub(b, a))) / across;
                let s = dot(normal, cross(sub(a, from), along)) / across;
                if s < -1e-9 || s > 1.0 + 1e-9 || t.abs() >= nearest {
                    continue;
                }
                nearest = t.abs();
                best = Some(add(from, scale(along, t)));
            }
        }
        best
    };
    let m = out.len();
    let start = to_edge(out[0], unit(sub(out[0], out[1])));
    let end = to_edge(out[m - 1], unit(sub(out[m - 1], out[m - 2])));
    let (Some(start), Some(end)) = (start, end) else {
        return refusal("That's farther than this face reaches.");
    };
    out[0] = start;
    out[m - 1] = end;
    if keeps_way(&out, &was) {
        tagged(false, &out)
    } else {
        refusal(too_far)
    }
}

/// Nearest edge to a point among those bounding the face there (onFace's test with its tolerance).
fn on_face(e: &Edge, point: V3, normal: V3, tol: f64) -> bool {
    let same = |n: V3| dot(n, normal) > 0.999 && dot(n, sub(e.a, point)).abs() < tol;
    same(e.n1) || same(e.n2)
}

/// tangentChain(edges, start): the edges running on smoothly from start, in the order the TypeScript's Set has them.
fn tangent_chain(edges: &[Edge], start: usize) -> Vec<usize> {
    let tol = js::max(1e-3, length(edges[start].a) * 1e-6);
    let near = |p: V3, q: V3| length(sub(p, q)) <= tol;
    let cos = js::cos((35.0 * std::f64::consts::PI) / 180.0);
    let mut in_chain = vec![false; edges.len()];
    in_chain[start] = true;
    let mut order = vec![start];
    let mut stack = vec![start];
    while let Some(ei) = stack.pop() {
        let e = &edges[ei];
        let dir = unit(sub(e.b, e.a));
        for (i, o) in edges.iter().enumerate() {
            if in_chain[i] {
                continue;
            }
            let other = unit(sub(o.b, o.a));
            let joined = if near(o.a, e.b) || near(o.b, e.a) {
                1.0
            } else if near(o.a, e.a) || near(o.b, e.b) {
                -1.0
            } else {
                0.0
            };
            if joined != 0.0 && dot(dir, other) * joined >= cos {
                in_chain[i] = true;
                order.push(i);
                stack.push(i);
            }
        }
    }
    order
}

pub fn call(own: u32, input: Value) -> Result<Value, String> {
    match own {
        1 => {
            // 501 stitched(flat triangles): the welded points and the triangles facing out
            let flat = match input.at(0) {
                Value::F64s(f) => f.clone(),
                _ => return Err("the triangles must be a Float64Array".into()),
            };
            let (tol, points, triangles) = stitched(&flat)?;
            let pts: Vec<f64> = points.iter().flat_map(|p| p.iter().copied()).collect();
            let tris: Vec<f64> = triangles.iter().flat_map(|t| t.iter().map(|&i| i as f64)).collect();
            Ok(Value::Arr(vec![Value::Num(tol), Value::Nums(pts), Value::Nums(tris)]))
        }
        2 => {
            // 502 outward(flat triangles, weld)
            let flat = match input.at(0) {
                Value::F64s(f) => f.clone(),
                _ => return Err("the triangles must be a Float64Array".into()),
            };
            let weld = match input.at(1) {
                Value::Num(w) => *w,
                _ => return Err("the weld must be a number".into()),
            };
            Ok(Value::F64s(outward(&flat, weld)))
        }
        3 => {
            // 503 solidEdges(flat triangles): 19 numbers an edge (see solid_edges)
            let flat = match input.at(0) {
                Value::F64s(f) => f.clone(),
                _ => return Err("the triangles must be a Float64Array".into()),
            };
            Ok(Value::Nums(solid_edges(&flat)?))
        }
        4 => {
            // 504 insideMesh(flat triangles, point): a Boolean
            let flat = match input.at(0) {
                Value::F64s(f) => f.clone(),
                _ => return Err("the triangles must be a Float64Array".into()),
            };
            let p = match input.at(1) {
                Value::F64s(f) if f.len() == 3 => [f[0], f[1], f[2]],
                _ => return Err("the point must be a Float64Array of 3".into()),
            };
            if !p.iter().all(|v| v.is_finite()) || !flat.iter().all(|v| v.is_finite()) {
                return Err(to_typescript("a point or mesh that is not finite"));
            }
            Ok(Value::Bool(inside_mesh(&flat, p)))
        }
        5 => {
            // 505 edgeCuts(flat triangles, flat edges, chosen edge indices, fillet (1) or chamfer (0), size): one flat prism each
            let flat = match input.at(0) {
                Value::F64s(f) => f.clone(),
                _ => return Err("the triangles must be a Float64Array".into()),
            };
            let edges = match input.at(1) {
                Value::F64s(f) => f.clone(),
                _ => return Err("the edges must be a Float64Array".into()),
            };
            let chosen = match input.at(2) {
                Value::F64s(f) => f.clone(),
                _ => return Err("the chosen edges must be a Float64Array".into()),
            };
            let fillet = match input.at(3) {
                Value::Num(k) => *k == 1.0,
                _ => return Err("the kind must be a number".into()),
            };
            let size = match input.at(4) {
                Value::Num(s) => *s,
                _ => return Err("the size must be a number".into()),
            };
            let cuts = edge_cuts(&flat, &edges, &chosen, fillet, size)?;
            Ok(Value::Arr(cuts.into_iter().map(Value::Nums).collect()))
        }
        10 => {
            // 510 tangentFaces(flat triangles, pick (point, normal)): 6 numbers a pick, the faces running on smoothly
            let flat = match input.at(0) {
                Value::F64s(f) => f.clone(),
                _ => return Err("the triangles must be a Float64Array".into()),
            };
            let pick = match input.at(1) {
                Value::F64s(f) if f.len() == 6 => pick_at(f, 0),
                _ => return Err("the pick must be a Float64Array of 6".into()),
            };
            Ok(Value::Nums(tangent_faces(&flat, pick)?))
        }
        11 => {
            // 511 shellCopies(flat triangles, thickness, inside (1 or 0), open picks (6 numbers each))
            let flat = match input.at(0) {
                Value::F64s(f) => f.clone(),
                _ => return Err("the triangles must be a Float64Array".into()),
            };
            let thickness = match input.at(1) {
                Value::Num(t) => *t,
                _ => return Err("the thickness must be a number".into()),
            };
            let inside = match input.at(2) {
                Value::Num(k) => *k == 1.0,
                _ => return Err("the side must be a number".into()),
            };
            let open: Vec<Pick> = match input.at(3) {
                Value::F64s(f) => (0..f.len() / 6).map(|i| pick_at(f, i * 6)).collect(),
                _ => return Err("the open faces must be a Float64Array".into()),
            };
            shell_copies(&flat, thickness, inside, &open)
        }
        12 => {
            // 512 taperedFace(flat triangles, face pick, reference pick, angle in degrees)
            let flat = match input.at(0) {
                Value::F64s(f) => f.clone(),
                _ => return Err("the triangles must be a Float64Array".into()),
            };
            let face = match input.at(1) {
                Value::F64s(f) if f.len() == 6 => pick_at(f, 0),
                _ => return Err("the face must be a Float64Array of 6".into()),
            };
            let reference = match input.at(2) {
                Value::F64s(f) if f.len() == 6 => pick_at(f, 0),
                _ => return Err("the reference must be a Float64Array of 6".into()),
            };
            let angle = match input.at(3) {
                Value::Num(a) => *a,
                _ => return Err("the angle must be a number".into()),
            };
            tapered_face(&flat, face, reference, angle)
        }
        13 => {
            // 513 meshVolume(flat triangles): the volume, made positive
            let flat = match input.at(0) {
                Value::F64s(f) => f.clone(),
                _ => return Err("the triangles must be a Float64Array".into()),
            };
            Ok(Value::Num(mesh_volume(&flat)))
        }
        14 => {
            // 514 isClosedMesh(flat triangles): a Boolean
            let flat = match input.at(0) {
                Value::F64s(f) => f.clone(),
                _ => return Err("the triangles must be a Float64Array".into()),
            };
            Ok(Value::Bool(is_closed_mesh(&flat)?))
        }
        15 => {
            // 515 healed(flat triangles): flat triangles, indexed
            let flat = match input.at(0) {
                Value::F64s(f) => f.clone(),
                _ => return Err("the triangles must be a Float64Array".into()),
            };
            Ok(Value::Nums(healed(&flat)?))
        }
        16 => {
            // 516 faceOutline(flat triangles, picks (6 numbers each)): 6 numbers a side
            let flat = match input.at(0) {
                Value::F64s(f) => f.clone(),
                _ => return Err("the triangles must be a Float64Array".into()),
            };
            let picks: Vec<Pick> = match input.at(1) {
                Value::F64s(f) => (0..f.len() / 6).map(|i| pick_at(f, i * 6)).collect(),
                _ => return Err("the picks must be a Float64Array".into()),
            };
            Ok(Value::Nums(face_outline(&flat, &picks)?))
        }
        17 => {
            // 517 solidFace(flat triangles, pick (6 numbers)): [0, face] or [1, message]
            let flat = match input.at(0) {
                Value::F64s(f) => f.clone(),
                _ => return Err("the triangles must be a Float64Array".into()),
            };
            let pick = match input.at(1) {
                Value::F64s(f) if f.len() == 6 => pick_at(f, 0),
                _ => return Err("the pick must be a Float64Array of 6".into()),
            };
            solid_face(&flat, pick)
        }
        18 => {
            // 518 faceSlab(face (11 arguments), distance): flat triangles
            let face = read_face(&input, 0)?;
            let d = match input.at(11) {
                Value::Num(d) => *d,
                _ => return Err("the distance must be a number".into()),
            };
            Ok(Value::Nums(face_slab(&face, d)))
        }
        19 => {
            // 519 faceSlabLines(face, distance): flat lines, 6 numbers each
            let face = read_face(&input, 0)?;
            let d = match input.at(11) {
                Value::Num(d) => *d,
                _ => return Err("the distance must be a number".into()),
            };
            let on_face = planes_of_face(&face);
            Ok(Value::Nums(travel_lines(&face, &|v: usize| off_corner(&face, &on_face, v, d))))
        }
        20 => {
            // 520 movedFace(face, distance): [0, flat triangles] or [1, message]
            let face = read_face(&input, 0)?;
            let d = match input.at(11) {
                Value::Num(d) => *d,
                _ => return Err("the distance must be a number".into()),
            };
            moved_face(&face, d)
        }
        21 => {
            // 521 movedFaceLines(face, distance): flat lines, 6 numbers each
            let face = read_face(&input, 0)?;
            let d = match input.at(11) {
                Value::Num(d) => *d,
                _ => return Err("the distance must be a number".into()),
            };
            let on_face = planes_of_face(&face);
            Ok(Value::Nums(travel_lines(&face, &|v: usize| moved_corner(&face, &on_face, v, d))))
        }
        22 => {
            // 522 onFacePlane(face, points flat): the points carried onto the face's plane, flat
            let face = read_face(&input, 0)?;
            let pts = match input.at(11) {
                Value::F64s(f) => f.clone(),
                _ => return Err("the points must be a Float64Array".into()),
            };
            let out: Vec<f64> = pts
                .chunks_exact(3)
                .map(|t| sub([t[0], t[1], t[2]], scale(face.normal, dot(face.normal, sub([t[0], t[1], t[2]], face.point)))))
                .flat_map(|p| p)
                .collect();
            Ok(Value::Nums(out))
        }
        23 => {
            // 523 ringSlab(flat ring, normal (3), distance): [0, flat triangles] or [1, message]
            let ring = match input.at(0) {
                Value::F64s(f) => f.chunks_exact(3).map(|t| [t[0], t[1], t[2]]).collect::<Vec<V3>>(),
                _ => return Err("the ring must be a Float64Array".into()),
            };
            let normal = match input.at(1) {
                Value::F64s(f) if f.len() == 3 => [f[0], f[1], f[2]],
                _ => return Err("the normal must be a Float64Array of 3".into()),
            };
            let d = match input.at(2) {
                Value::Num(d) => *d,
                _ => return Err("the distance must be a number".into()),
            };
            if !ring.iter().flatten().chain(normal.iter()).chain(std::iter::once(&d)).all(|v| v.is_finite()) {
                return Err(to_typescript("a point that is not finite"));
            }
            Ok(ring_slab(&ring, normal, d))
        }
        24 => {
            // 524 insideRing(point, flat ring, normal): a Boolean
            let p = v3_of(&flat_arg(&input, 0, "the point")?)?;
            let ring = points_of(&flat_arg(&input, 1, "the ring")?);
            let normal = v3_of(&flat_arg(&input, 2, "the normal")?)?;
            Ok(Value::Bool(inside_ring(p, &ring, normal)))
        }
        25 => {
            // 525 nestedRings(flat points, ring lengths, normal): per shape, its outer ring, its hole count, then the holes
            let pts = points_of(&flat_arg(&input, 0, "the rings")?);
            let counts = flat_arg(&input, 1, "the ring lengths")?;
            let normal = v3_of(&flat_arg(&input, 2, "the normal")?)?;
            let mut rings: Vec<Vec<V3>> = Vec::with_capacity(counts.len());
            let mut k = 0usize;
            for &c in &counts {
                let c = c as usize;
                rings.push(pts[k..k + c].to_vec());
                k += c;
            }
            // an empty ring makes the TypeScript throw (r[0] is undefined), so it runs there
            if rings.iter().any(|r| r.is_empty()) {
                return Err(to_typescript("a ring with no points"));
            }
            let mut out: Vec<f64> = Vec::new();
            for (outer, holes) in nested_rings(&rings, normal) {
                out.push(outer as f64);
                out.push(holes.len() as f64);
                out.extend(holes.iter().map(|&h| h as f64));
            }
            Ok(Value::Nums(out))
        }
        26 => {
            // 526 splitFaceRing(face (11 arguments), flat curve, point): [0, flat points] or [1, message]
            let face = read_face(&input, 0)?;
            let curve = points_of(&flat_arg(&input, 11, "the curve")?);
            let at = v3_of(&flat_arg(&input, 12, "the point")?)?;
            Ok(split_face_ring(&face, &curve, at))
        }
        27 => {
            // 527 faceAndNeighbours(face): the triangles, in the order the Set has them
            let face = read_face(&input, 0)?;
            Ok(Value::Nums(face_and_neighbours(&face).into_iter().map(|i| i as f64).collect()))
        }
        28 => {
            // 528 rimSideAt(face, point): [ring, side]
            let face = read_face(&input, 0)?;
            let p = v3_of(&flat_arg(&input, 11, "the point")?)?;
            let (ring, side) = rim_side_at(&face, p);
            Ok(Value::Nums(vec![ring as f64, side as f64]))
        }
        29 => {
            // 529 inwardOfSide(face, ring, side): the way into the face, 3 numbers
            let face = read_face(&input, 0)?;
            let ring = num_arg(&input, 11, "the ring")?;
            let side = num_arg(&input, 12, "the side")?;
            let Some(r) = index_of(ring, face.rings.len()) else {
                return Err(to_typescript("a ring that is not one of the face's"));
            };
            let Some(s) = index_of(side, face.rings[r].len()) else {
                return Err(to_typescript("a side that is not one of the ring's"));
            };
            Ok(Value::Nums(inward_of_side(&face, r, s).to_vec()))
        }
        30 => {
            // 530 offsetRim(face, ring, sides (flat, in order), distance): [0, closed, flat points] or [1, message]
            let face = read_face(&input, 0)?;
            let ring = num_arg(&input, 11, "the ring")?;
            let sides_f = flat_arg(&input, 12, "the sides")?;
            let distance = num_arg(&input, 13, "the distance")?;
            let Some(r) = index_of(ring, face.rings.len()) else {
                return Err(to_typescript("a ring that is not one of the face's"));
            };
            let n = face.rings[r].len();
            if n == 0 {
                return Err(to_typescript("an empty ring"));
            }
            let mut sides: Vec<usize> = Vec::with_capacity(sides_f.len());
            for &s in &sides_f {
                match index_of(s, n) {
                    Some(i) => sides.push(i),
                    None => return Err(to_typescript("a side that is not one of the ring's")),
                }
            }
            Ok(offset_rim(&face, r, &sides, distance))
        }
        31 => {
            // 531 nearestEdge(flat edges, point, normal): the index, or null
            let edges = edges_of(&flat_arg(&input, 0, "the edges")?);
            let point = v3_of(&flat_arg(&input, 1, "the point")?)?;
            let normal = v3_of(&flat_arg(&input, 2, "the normal")?)?;
            let tol = js::max(1.0, length(point) * 1e-5);
            let mut best: Option<usize> = None;
            let mut best_d = f64::INFINITY;
            for (i, e) in edges.iter().enumerate() {
                if !on_face(e, point, normal, tol) {
                    continue;
                }
                let d = dist_seg(point, e.a, e.b);
                if d < best_d {
                    best_d = d;
                    best = Some(i);
                }
            }
            Ok(match best {
                Some(i) => Value::Num(i as f64),
                None => Value::Null,
            })
        }
        32 => {
            // 532 faceEdges(flat edges, point, normal): the indices of the edges round the face
            let edges = edges_of(&flat_arg(&input, 0, "the edges")?);
            let point = v3_of(&flat_arg(&input, 1, "the point")?)?;
            let normal = v3_of(&flat_arg(&input, 2, "the normal")?)?;
            let tol = js::max(1.0, length(point) * 1e-5);
            Ok(Value::Nums(edges.iter().enumerate().filter(|(_, e)| on_face(e, point, normal, tol)).map(|(i, _)| i as f64).collect()))
        }
        33 => {
            // 533 tangentChain(flat edges, start): the chain's indices
            let f = flat_arg(&input, 0, "the edges")?;
            let start = num_arg(&input, 1, "the start")?;
            let edges = edges_of(&f);
            let Some(s) = index_of(start, edges.len()) else {
                return Err(to_typescript("a start that is not one of the edges"));
            };
            Ok(Value::Nums(tangent_chain(&edges, s).into_iter().map(|i| i as f64).collect()))
        }
        34 => {
            // 534 edgeProblem(flat edge of 19): a Boolean, whether the edge is an outside corner (its problem is none)
            let f = flat_arg(&input, 0, "the edge")?;
            if f.len() != 19 {
                return Err("an edge is 19 numbers".into());
            }
            Ok(Value::Bool(convex_of(&f, 0)))
        }
        _ => Err(format!("no solidOps operation {own}")),
    }
}

/// pickedEdges (module 30, op 3006, solid_tools.rs): the edges a click on a solid picks, by the Edge Select mode: 0 every
/// convex edge ("all"), 1 the edges round the face clicked ("faces"), 2 the nearest edge ("edge"), 3 the nearest edge's
/// tangent chain ("tangent"). The same steps as solidOps' nearestEdge, faceEdges and tangentChain.
pub(crate) fn picked_edges(flat: &[f64], mode: u32, point: V3, normal: V3) -> Result<Vec<usize>, String> {
    let edges = edges_of(flat);
    if mode == 0 {
        // the 19th number of each edge is its convex flag (1 or 0)
        return Ok((0..edges.len()).filter(|&i| flat[i * 19 + 18] != 0.0).collect());
    }
    let tol = js::max(1.0, length(point) * 1e-5);
    if mode == 1 {
        return Ok(edges.iter().enumerate().filter(|(_, e)| on_face(e, point, normal, tol)).map(|(i, _)| i).collect());
    }
    // nearestEdge: the nearest edge on the clicked face, or none
    let mut best: Option<usize> = None;
    let mut best_d = f64::INFINITY;
    for (i, e) in edges.iter().enumerate() {
        if !on_face(e, point, normal, tol) {
            continue;
        }
        let d = dist_seg(point, e.a, e.b);
        if d < best_d {
            best_d = d;
            best = Some(i);
        }
    }
    Ok(match best {
        None => Vec::new(),
        Some(i) if mode == 3 => tangent_chain(&edges, i),
        Some(i) => vec![i],
    })
}
