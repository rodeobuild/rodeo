//! unprojectIso (iso.ts) in Rust, iso operation 204 (module 4): the whole of unprojectIso, its cleaning, the spanning
//! trees and their loops, the placing of pieces, the wireframe and the faces, in the TypeScript's order. Maps and sets
//! that the TypeScript iterates keep their insertion order here (vectors, or first-seen lists beside a lookup). The
//! segments' hidden flag reaches nothing in the result, so it is not carried. Each expression keeps the TypeScript's
//! grouping and order, so the values are the same to the bit.

use std::cmp::Ordering;
use std::collections::{HashMap, HashSet};

use crate::iso::{cross2, cross3, dot2, dot3, len2, norm3, projection, round, sub2, unit3, Projection, AXIS_DEGREES, V3};
use crate::readplan::Pt;
use rodeo_format::js;
use rodeo_format::{Obj, Value};

const NONE: usize = usize::MAX;
/** iso.ts's PLANE_EDGES and MAX_FACES */
const PLANE_EDGES: usize = 4000;
const MAX_FACES: usize = 50_000;
/** the world axes as unit vectors (iso.ts's AXES3) */
const AXES3: [V3; 3] = [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]];

fn add3(a: V3, b: V3) -> V3 {
    [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}

fn sub3(a: V3, b: V3) -> V3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

fn mul3(a: V3, k: f64) -> V3 {
    [a[0] * k, a[1] * k, a[2] * k]
}

/** a JS comparator's sign for numbers (a NaN difference counts as equal, as it does in JS) */
fn cmp_num(a: f64, b: f64) -> Ordering {
    a.partial_cmp(&b).unwrap_or(Ordering::Equal)
}

/** iso.ts's lift: the world point nearest the origin drawn at q. */
fn lift(p: &Projection, q: Pt) -> V3 {
    let [a, b, c] = p.inv;
    let ux = a * q.0 + b * q.1;
    let uy = b * q.0 + c * q.1;
    [p.m[0].0 * ux + p.m[0].1 * uy, p.m[1].0 * ux + p.m[1].1 * uy, p.m[2].0 * ux + p.m[2].1 * uy]
}

/** iso.ts's axisOf: which axis a drawn line runs along (0, 1, 2), or -1 for none. */
fn axis_of(p: &Projection, d: Pt, tol: f64) -> i32 {
    let l = len2(d);
    let mut best: i32 = -1;
    let mut best_off = f64::INFINITY;
    for k in 0..3 {
        let off = cross2(d, p.dirs[k]).abs();
        if off <= f64::max(tol * 0.5, l * js::tan((AXIS_DEGREES * std::f64::consts::PI) / 180.0)) && off < best_off {
            best = k as i32;
            best_off = off;
        }
    }
    best
}

/** iso.ts's along: how far p lies from segment ab, and where along it (0 to 1). */
fn along(p: Pt, a: Pt, b: Pt) -> (f64, f64) {
    let d = sub2(b, a);
    let l2 = dot2(d, d);
    let t = if l2 > 0.0 { dot2(sub2(p, a), d) / l2 } else { 0.0 };
    let q = (a.0 + d.0 * t, a.1 + d.1 * t);
    (len2(sub2(p, q)), t)
}

/** iso.ts's meet: how far along the view the piece holding pv must move for it to lie on edge ab of a placed piece. */
fn meet(pv: V3, pa: V3, pb: V3, view: V3, other: f64) -> f64 {
    let a = add3(pa, mul3(view, other));
    let e = sub3(pb, pa);
    let r = sub3(a, pv);
    let m11 = dot3(view, view);
    let m12 = -dot3(view, e);
    let m22 = dot3(e, e);
    let b1 = dot3(view, r);
    let b2 = -dot3(e, r);
    let det = m11 * m22 - m12 * m12;
    if det.abs() < 1e-12 {
        return other;
    }
    (b1 * m22 - m12 * b2) / det
}

/** iso.ts's UnionFind: path halving, and a union that reports whether the sets were apart. */
struct Uf {
    parent: Vec<usize>,
}

impl Uf {
    fn new(n: usize) -> Uf {
        Uf { parent: (0..n).collect() }
    }

    fn find(&mut self, mut x: usize) -> usize {
        while self.parent[x] != x {
            let p = self.parent[self.parent[x]];
            self.parent[x] = p;
            x = p;
        }
        x
    }

    fn union(&mut self, a: usize, b: usize) -> bool {
        let ra = self.find(a);
        let rb = self.find(b);
        if ra == rb {
            return false;
        }
        self.parent[ra] = rb;
        true
    }
}

/** iso.ts's segmentGrid: a grid over segments' bounding boxes. near() lists the segments in first-seen order. */
struct SegGrid {
    x0: f64,
    y0: f64,
    size: f64,
    cells: HashMap<(i64, i64), Vec<usize>>,
}

impl SegGrid {
    fn new(pts: &[Pt], edges: &[(usize, usize)]) -> SegGrid {
        let (mut x0, mut y0, mut x1, mut y1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
        for p in pts {
            x0 = x0.min(p.0);
            y0 = y0.min(p.1);
            x1 = x1.max(p.0);
            y1 = y1.max(p.1);
        }
        let n = ((edges.len() as f64).sqrt() * 2.0).ceil().min(512.0).max(1.0);
        let size = f64::max(f64::max(x1 - x0, y1 - y0), 1e-9) / n;
        let mut cells: HashMap<(i64, i64), Vec<usize>> = HashMap::new();
        for (k, &(a, b)) in edges.iter().enumerate() {
            let (pa, pb) = (pts[a], pts[b]);
            let i0 = ((pa.0.min(pb.0) - x0) / size).floor() as i64;
            let i1 = ((pa.0.max(pb.0) - x0) / size).floor() as i64;
            let j0 = ((pa.1.min(pb.1) - y0) / size).floor() as i64;
            let j1 = ((pa.1.max(pb.1) - y0) / size).floor() as i64;
            for i in i0..=i1 {
                for j in j0..=j1 {
                    cells.entry((i, j)).or_default().push(k);
                }
            }
        }
        SegGrid { x0, y0, size, cells }
    }

    fn near(&self, p: Pt, r: f64) -> Vec<usize> {
        let mut out: Vec<usize> = Vec::new();
        let mut seen: HashSet<usize> = HashSet::new();
        let i0 = ((p.0 - r - self.x0) / self.size).floor() as i64;
        let i1 = ((p.0 + r - self.x0) / self.size).floor() as i64;
        for i in i0..=i1 {
            let j0 = ((p.1 - r - self.y0) / self.size).floor() as i64;
            let j1 = ((p.1 + r - self.y0) / self.size).floor() as i64;
            for j in j0..=j1 {
                if let Some(list) = self.cells.get(&(i, j)) {
                    for &k in list {
                        if seen.insert(k) {
                            out.push(k);
                        }
                    }
                }
            }
        }
        out
    }
}

/** iso.ts's mergeCollinear: pieces of one line joined into one, end to end or drawn twice. */
fn merge_collinear(segs: &[(Pt, Pt)], p: &Projection, tol: f64) -> Vec<(Pt, Pt)> {
    // the end counts: the endpoints of every segment, by rounded place
    let mut ends: HashMap<(i64, i64), i64> = HashMap::new();
    for s in segs {
        for q in [s.0, s.1] {
            *ends.entry((js::round(q.0 / tol) as i64, js::round(q.1 / tol) as i64)).or_insert(0) += 1;
        }
    }
    let ends_near = |q: Pt| -> i64 {
        let cx = js::round(q.0 / tol) as i64;
        let cy = js::round(q.1 / tol) as i64;
        let mut n = 0;
        for i in -1..=1 {
            for j in -1..=1 {
                n += ends.get(&(cx + i, cy + j)).copied().unwrap_or(0);
            }
        }
        n
    };
    #[derive(Clone, Copy)]
    struct Item {
        o: f64,
        t0: f64,
        t1: f64,
        a: Pt,
        b: Pt,
    }
    // groups in first-seen order: (key, direction, items)
    let mut groups: Vec<(i64, Pt, Vec<Item>)> = Vec::new();
    for &(sa, sb) in segs {
        let d = sub2(sb, sa);
        let axis = axis_of(p, d, tol);
        let (dir, key): (Pt, i64) = if axis >= 0 {
            (p.dirs[axis as usize], -10 - axis as i64)
        } else {
            let deg = (((js::atan2(d.1, d.0) * 180.0) / std::f64::consts::PI) % 180.0 + 180.0) % 180.0;
            let bucket = (js::round(deg / 0.5) % 360.0) as i64;
            let r = ((bucket as f64 * 0.5) * std::f64::consts::PI) / 180.0;
            ((js::cos(r), js::sin(r)), bucket)
        };
        let mid = ((sa.0 + sb.0) / 2.0, (sa.1 + sb.1) / 2.0);
        let mut ta = dot2(sa, dir);
        let mut tb = dot2(sb, dir);
        let (mut a, mut b) = (sa, sb);
        if tb < ta {
            std::mem::swap(&mut ta, &mut tb);
            std::mem::swap(&mut a, &mut b);
        }
        let item = Item { o: cross2(dir, mid), t0: ta, t1: tb, a, b };
        match groups.iter_mut().find(|g| g.0 == key) {
            Some(g) => g.2.push(item),
            None => groups.push((key, dir, vec![item])),
        }
    }
    let mut out: Vec<(Pt, Pt)> = Vec::new();
    for (_, _, items) in groups.iter_mut() {
        items.sort_by(|x, y| cmp_num(x.o, y.o));
        let mut i = 0;
        while i < items.len() {
            let mut j = i + 1;
            while j < items.len() && items[j].o - items[i].o <= tol {
                j += 1;
            }
            let mut line: Vec<Item> = items[i..j].to_vec();
            line.sort_by(|x, y| cmp_num(x.t0, y.t0));
            let mut cur = line[0];
            for it in line[1..].iter().copied() {
                // pieces meeting end to end, or the same piece twice; lines that only overlap in part are different edges
                let abutting = (it.t0 - cur.t1).abs() <= tol && ends_near(it.a) <= 2;
                let same = (it.t0 - cur.t0).abs() <= tol && (it.t1 - cur.t1).abs() <= tol;
                let within = it.t0 >= cur.t0 - tol && it.t1 <= cur.t1 + tol && same;
                if abutting || within {
                    if it.t1 > cur.t1 {
                        cur.t1 = it.t1;
                        cur.b = it.b;
                    }
                } else {
                    out.push((cur.a, cur.b));
                    cur = it;
                }
            }
            out.push((cur.a, cur.b));
            i = j;
        }
    }
    out
}

/** iso.ts's joinBreaks: corners where two pieces run on in a straight line are joined back into one line. */
fn join_breaks(verts: &[Pt], lines: &[(usize, usize)], tol: f64) -> Vec<(usize, usize)> {
    let mut out: Vec<(usize, usize)> = lines.to_vec();
    let mut gone = vec![false; out.len()];
    let mut at: Vec<Vec<usize>> = vec![Vec::new(); verts.len()];
    for (i, &(a, b)) in out.iter().enumerate() {
        at[a].push(i);
        at[b].push(i);
    }
    for v in 0..verts.len() {
        if at[v].len() != 2 {
            continue;
        }
        let (i, j) = (at[v][0], at[v][1]);
        let p = if out[i].0 == v { out[i].1 } else { out[i].0 };
        let q = if out[j].0 == v { out[j].1 } else { out[j].0 };
        if p == q {
            continue;
        }
        let (dist, t) = along(verts[v], verts[p], verts[q]);
        if dist > tol || t <= 0.0 || t >= 1.0 {
            continue;
        }
        out[i] = (p, q);
        gone[j] = true;
        at[v] = Vec::new();
        let list = std::mem::take(&mut at[q]);
        at[q] = list.into_iter().map(|k| if k == j { i } else { k }).collect();
    }
    out.into_iter().enumerate().filter(|(i, _)| !gone[*i]).map(|(_, e)| e).collect()
}

/** iso.ts's touchings: corners drawn on another edge's middle, where pieces of the line work touch. */
fn touchings(verts: &[Pt], edges: &[(usize, usize)], tol: f64) -> Vec<(usize, usize, usize)> {
    let grid = SegGrid::new(verts, edges);
    let mut used = vec![false; verts.len()];
    for &(a, b) in edges {
        used[a] = true;
        used[b] = true;
    }
    let mut out: Vec<(usize, usize, usize)> = Vec::new();
    for v in 0..verts.len() {
        if !used[v] {
            continue;
        }
        for k in grid.near(verts[v], tol) {
            let (ea, eb) = edges[k];
            if ea == v || eb == v {
                continue;
            }
            let l = len2(sub2(verts[eb], verts[ea]));
            let (dist, t) = along(verts[v], verts[ea], verts[eb]);
            if dist <= tol && t * l > tol && (1.0 - t) * l > tol {
                out.push((v, ea, eb));
            }
        }
    }
    out
}

/** iso.ts's splitAtCorners: edges split where another edge's corner lies on them in 3D. */
fn split_at_corners(pts: &[V3], drawn: &[Pt], edges: &[(usize, usize)], tol: f64) -> Vec<(usize, usize)> {
    let grid = SegGrid::new(drawn, edges);
    let mut cuts: HashMap<usize, Vec<(f64, usize)>> = HashMap::new();
    for v in 0..pts.len() {
        for k in grid.near(drawn[v], tol) {
            let (a, b) = edges[k];
            if a == v || b == v {
                continue;
            }
            let e = sub3(pts[b], pts[a]);
            let l2 = dot3(e, e);
            if !(l2 > 0.0) {
                continue;
            }
            let t = dot3(sub3(pts[v], pts[a]), e) / l2;
            let l = l2.sqrt();
            if t * l <= tol || (1.0 - t) * l <= tol {
                continue;
            }
            if norm3(sub3(pts[v], add3(pts[a], mul3(e, t)))) > tol {
                continue;
            }
            cuts.entry(k).or_default().push((t, v));
        }
    }
    let mut out: Vec<(usize, usize)> = Vec::new();
    let mut seen: HashSet<(usize, usize)> = HashSet::new();
    fn push(out: &mut Vec<(usize, usize)>, seen: &mut HashSet<(usize, usize)>, a: usize, b: usize) {
        if a == b {
            return;
        }
        let key = if a < b { (a, b) } else { (b, a) };
        if seen.insert(key) {
            out.push((a, b));
        }
    }
    for (k, &(a, b)) in edges.iter().enumerate() {
        match cuts.get_mut(&k) {
            None => push(&mut out, &mut seen, a, b),
            Some(list) => {
                list.sort_by(|x, y| cmp_num(x.0, y.0));
                let mut prev = a;
                for &(_, v) in list.iter() {
                    push(&mut out, &mut seen, prev, v);
                    prev = v;
                }
                push(&mut out, &mut seen, prev, b);
            }
        }
    }
    out
}

/** iso.ts's flat: a point of the plane's frame, (u, w). */
fn flat_of(pts: &[V3], u: V3, w: V3, v: usize) -> Pt {
    (dot3(pts[v], u), dot3(pts[v], w))
}

/** iso.ts's inside: a point just inside an anticlockwise loop, off the middle of its longest side. */
fn inside(poly: &[Pt]) -> Pt {
    let mut best = 0;
    let mut best_len = -1.0;
    for i in 0..poly.len() {
        let l = len2(sub2(poly[(i + 1) % poly.len()], poly[i]));
        if l > best_len {
            best = i;
            best_len = l;
        }
    }
    let a = poly[best];
    let b = poly[(best + 1) % poly.len()];
    let d = sub2(b, a);
    let k = 1e-4;
    ((a.0 + b.0) / 2.0 - d.1 * k, (a.1 + b.1) / 2.0 + d.0 * k)
}

/** iso.ts's pointIn: even-odd test of a point against a polygon. */
fn point_in(p: Pt, poly: &[Pt]) -> bool {
    let mut in_poly = false;
    let mut j = poly.len().wrapping_sub(1);
    for i in 0..poly.len() {
        let a = poly[i];
        let b = poly[j];
        if (a.1 > p.1) != (b.1 > p.1) && p.0 < ((b.0 - a.0) * (p.1 - a.1)) / (b.1 - a.1) + a.0 {
            in_poly = !in_poly;
        }
        j = i;
    }
    in_poly
}

/** iso.ts's simple: a loop that doesn't come back through a corner it passed. */
fn simple(vs: &[usize]) -> bool {
    vs.iter().copied().collect::<HashSet<usize>>().len() == vs.len()
}

/** iso.ts's planeFaces: the closed loops of the edges in one plane. New crossing corners are appended to pts. */
fn plane_faces(pts: &mut Vec<V3>, edges: &[(usize, usize)], ids: &[usize], n: V3, tol: f64) -> Vec<Vec<usize>> {
    let u = unit3(if n[2].abs() < 0.9 { cross3([0.0, 0.0, 1.0], n) } else { cross3([1.0, 0.0, 0.0], n) });
    let w = cross3(n, u);
    let mut segs: Vec<(usize, usize)> = ids.iter().map(|&i| edges[i]).collect();
    if segs.len() <= 1500 {
        let mut cuts: Vec<Vec<(f64, usize)>> = vec![Vec::new(); segs.len()];
        for i in 0..segs.len() {
            let (a, b) = segs[i];
            let pa = flat_of(&pts[..], u, w, a);
            let pb = flat_of(&pts[..], u, w, b);
            for j in i + 1..segs.len() {
                let (c, d) = segs[j];
                if c == a || c == b || d == a || d == b {
                    continue;
                }
                let pc = flat_of(&pts[..], u, w, c);
                let pd = flat_of(&pts[..], u, w, d);
                let r = sub2(pb, pa);
                let s = sub2(pd, pc);
                let den = cross2(r, s);
                if den.abs() < 1e-12 {
                    continue;
                }
                let t = cross2(sub2(pc, pa), s) / den;
                let q = cross2(sub2(pc, pa), r) / den;
                let lr = len2(r);
                let ls = len2(s);
                if t * lr <= tol || (1.0 - t) * lr <= tol || q * ls <= tol || (1.0 - q) * ls <= tol {
                    continue;
                }
                let cross_point = add3(pts[a], mul3(sub3(pts[b], pts[a]), t));
                let v = pts.len();
                pts.push(cross_point);
                cuts[i].push((t, v));
                cuts[j].push((q, v));
            }
        }
        let mut next: Vec<(usize, usize)> = Vec::new();
        for (i, &(a, b)) in segs.iter().enumerate() {
            let mut list = std::mem::take(&mut cuts[i]);
            list.sort_by(|x, y| cmp_num(x.0, y.0));
            let mut prev = a;
            for &(_, v) in &list {
                next.push((prev, v));
                prev = v;
            }
            next.push((prev, b));
        }
        segs = next;
    }
    // dangling edges bound no face: pruned, so the loops they sit in stay simple
    loop {
        let mut degree: HashMap<usize, usize> = HashMap::new();
        for &(a, b) in &segs {
            *degree.entry(a).or_insert(0) += 1;
            *degree.entry(b).or_insert(0) += 1;
        }
        let kept: Vec<(usize, usize)> = segs.iter().copied().filter(|&(a, b)| degree[&a] > 1 && degree[&b] > 1).collect();
        if kept.len() < segs.len() {
            segs = kept;
        } else {
            break;
        }
    }
    if segs.len() < 3 {
        return Vec::new();
    }
    let flat = |v: usize| flat_of(&pts[..], u, w, v);
    let mut around: HashMap<usize, Vec<(usize, f64)>> = HashMap::new();
    for &(a, b) in &segs {
        let pa = flat(a);
        let pb = flat(b);
        around.entry(a).or_default().push((b, js::atan2(pb.1 - pa.1, pb.0 - pa.0)));
        around.entry(b).or_default().push((a, js::atan2(pa.1 - pb.1, pa.0 - pb.0)));
    }
    for list in around.values_mut() {
        list.sort_by(|p, q| cmp_num(p.1, q.1));
    }
    let mut used: HashSet<(usize, usize)> = HashSet::new();
    let mut loops: Vec<(Vec<usize>, f64)> = Vec::new();
    for &(a, b) in &segs {
        for (s0, s1) in [(a, b), (b, a)] {
            if used.contains(&(s0, s1)) {
                continue;
            }
            let mut vs: Vec<usize> = Vec::new();
            let (mut x, mut y) = (s0, s1);
            let mut ok = false;
            for _guard in 0..(4 * segs.len() + 8) {
                used.insert((x, y));
                vs.push(x);
                let list = &around[&y];
                let back = list.iter().position(|e| e.0 == x).map(|p| p as i64).unwrap_or(-1);
                let len = list.len() as i64;
                let nxt = list[((back - 1 + len).rem_euclid(len)) as usize].0;
                x = y;
                y = nxt;
                if x == s0 && y == s1 {
                    ok = true;
                    break;
                }
            }
            if !ok || vs.len() < 3 {
                continue;
            }
            let mut area = 0.0;
            for i in 0..vs.len() {
                area += cross2(flat(vs[i]), flat(vs[(i + 1) % vs.len()]));
            }
            if area / 2.0 > tol * tol {
                loops.push((vs, area / 2.0));
            }
        }
    }
    // a loop inside a larger one is a hole in it: the larger face covers it
    if loops.len() <= 400 {
        loops.sort_by(|p, q| cmp_num(q.1, p.1));
        let mut keep: Vec<Vec<usize>> = Vec::new();
        for i in 0..loops.len() {
            let probe = inside(&loops[i].0.iter().map(|&v| flat(v)).collect::<Vec<Pt>>());
            let l_area = loops[i].1;
            let covered = loops[..i].iter().any(|big| big.1 > l_area && point_in(probe, &big.0.iter().map(|&v| flat(v)).collect::<Vec<Pt>>()));
            if !covered {
                keep.push(loops[i].0.clone());
            }
        }
        return keep.into_iter().filter(|vs| simple(vs)).collect();
    }
    loops.into_iter().map(|l| l.0).filter(|vs| simple(vs)).collect()
}

/** iso.ts's findFaces: closed loops of edges in each plane two edges at a corner span, outer loops only. */
fn find_faces(pts: &mut Vec<V3>, edges: &[(usize, usize)], tol: f64, notes: &mut Vec<String>) -> Vec<Vec<usize>> {
    let dirs: Vec<V3> = edges.iter().map(|&(a, b)| unit3(sub3(pts[b], pts[a]))).collect();
    let mut at: Vec<Vec<usize>> = vec![Vec::new(); pts.len()];
    for (i, &(a, b)) in edges.iter().enumerate() {
        at[a].push(i);
        at[b].push(i);
    }
    // the normals two edges at a corner give, each kept once (first seen, with the last value written)
    let canon = |n: V3| -> V3 {
        let e = 1e-6;
        if n[2] < -e || (n[2].abs() <= e && (n[1] < -e || (n[1].abs() <= e && n[0] < 0.0))) {
            mul3(n, -1.0)
        } else {
            n
        }
    };
    let mut normals: Vec<((i64, i64, i64), V3)> = Vec::new();
    for list in &at {
        let k = list.len().min(12);
        for i in 0..k {
            for j in i + 1..k {
                let c = cross3(dirs[list[i]], dirs[list[j]]);
                if norm3(c) < js::sin((3.0 * std::f64::consts::PI) / 180.0) {
                    continue;
                }
                let n = canon(unit3(c));
                let key = (js::round(n[0] * 500.0) as i64, js::round(n[1] * 500.0) as i64, js::round(n[2] * 500.0) as i64);
                match normals.iter_mut().find(|e| e.0 == key) {
                    Some(e) => e.1 = n,
                    None => normals.push((key, n)),
                }
            }
        }
    }
    let mut faces: Vec<Vec<usize>> = Vec::new();
    let mut keys: HashSet<Vec<usize>> = HashSet::new();
    let mut crowded = 0usize;
    for (_, n) in normals.iter().copied() {
        // the edges lying across this normal, by their distance along it
        let mut flat: Vec<(f64, usize)> = Vec::new();
        for (i, &(a, b)) in edges.iter().enumerate() {
            if dot3(dirs[i], n).abs() > 2e-3 {
                continue;
            }
            let oa = dot3(pts[a], n);
            if (dot3(pts[b], n) - oa).abs() > tol {
                continue;
            }
            flat.push((oa, i));
        }
        flat.sort_by(|x, y| cmp_num(x.0, y.0));
        let mut i = 0;
        while i < flat.len() {
            let mut j = i + 1;
            while j < flat.len() && flat[j].0 - flat[i].0 <= tol {
                j += 1;
            }
            if j - i >= 3 {
                if j - i > PLANE_EDGES {
                    crowded += 1;
                } else {
                    let ids: Vec<usize> = flat[i..j].iter().map(|x| x.1).collect();
                    for f in plane_faces(pts, edges, &ids, n, tol) {
                        let mut key = f.clone();
                        key.sort();
                        if keys.contains(&key) {
                            continue;
                        }
                        keys.insert(key);
                        faces.push(f);
                        if faces.len() >= MAX_FACES {
                            notes.push(format!("Stopped at {MAX_FACES} faces."));
                            return faces;
                        }
                    }
                }
            }
            i = j;
        }
    }
    if crowded > 0 {
        notes.push(format!("{} plane{} held too many edges to look for faces in.", crowded, if crowded == 1 { " held" } else { "s held" }));
    }
    faces
}

/** The empty model (iso.ts's empty): nothing placed, with why. */
fn empty_model(skipped: usize, why: &str) -> Value {
    Obj::new()
        .set(
            "axes",
            Obj::new()
                .set("x", pt_obj((1.0, 0.0)))
                .set("y", pt_obj((0.0, 1.0)))
                .set("z", pt_obj((0.0, 1.0)))
                .set("scale", Value::Arr(vec![Value::Num(0.0), Value::Num(0.0), Value::Num(0.0)])),
        )
        .set("vertices", Value::Arr(vec![]))
        .set("edges", Value::Arr(vec![]))
        .set("faces", Value::Arr(vec![]))
        .set("components", 0.0)
        .set("skipped", skipped as f64)
        .set("notes", Value::Arr(vec![Value::Str(why.to_string())]))
        .into()
}

fn pt_obj(p: Pt) -> Value {
    Obj::new().set("x", p.0).set("y", p.1).into()
}

/** The cleaned line work and its spanning trees, as unprojectIso holds them while it places pieces. */
struct Ctx {
    verts: Vec<Pt>,
    edges: Vec<Edge>,
    adj: Vec<Vec<usize>>,
    proj: Projection,
    tol3: f64,
    pos: Vec<V3>,
    tree: Vec<usize>,
    parent: Vec<usize>,
    depth: Vec<usize>,
    tree_edges: Vec<bool>,
    trees: Vec<Vec<usize>>,
    shift: Vec<f64>,
    placed: Vec<bool>,
}

#[derive(Clone, Copy)]
struct Edge {
    a: usize,
    b: usize,
    /** 0, 1, 2: along that world axis; -1: along none */
    axis: i32,
    step: f64,
    len: f64,
    dropped: bool,
    /** a slope drawn along an axis, from a to b in the world */
    alt: Option<V3>,
}

impl Ctx {
    fn live(&self, ei: usize) -> bool {
        !self.edges[ei].dropped
    }

    /** an edge's run from a to b in the world, along its axis or its slope */
    fn run(&self, ei: usize) -> V3 {
        let e = &self.edges[ei];
        match e.alt {
            Some(a) => a,
            None => {
                if e.axis < 0 {
                    [0.0, 0.0, 0.0]
                } else {
                    mul3(AXES3[e.axis as usize], e.step)
                }
            }
        }
    }

    fn fits(&self, i: usize) -> bool {
        let e = &self.edges[i];
        norm3(sub3(add3(self.pos[e.a], self.run(i)), self.pos[e.b])) <= f64::max(self.tol3, e.len * 0.02)
    }

    fn grow(&mut self) {
        let n = self.verts.len();
        let mut uf = Uf::new(n);
        self.tree_edges = vec![false; self.edges.len()];
        let mut order: Vec<usize> = (0..self.edges.len()).filter(|&i| self.edges[i].axis >= 0 && !self.edges[i].dropped).collect();
        order.sort_by(|&i, &j| cmp_num(self.edges[j].len, self.edges[i].len));
        for i in order {
            if uf.union(self.edges[i].a, self.edges[i].b) {
                self.tree_edges[i] = true;
            }
        }
        self.tree = vec![NONE; n];
        self.parent = vec![NONE; n];
        self.trees = Vec::new();
        for v in 0..n {
            if self.tree[v] != NONE || self.adj[v].is_empty() {
                continue;
            }
            let id = self.trees.len();
            let mut members = vec![v];
            self.tree[v] = id;
            self.depth[v] = 0;
            self.pos[v] = lift(&self.proj, self.verts[v]);
            let mut k = 0;
            while k < members.len() {
                let u = members[k];
                for idx in 0..self.adj[u].len() {
                    let ei = self.adj[u][idx];
                    if !self.tree_edges[ei] {
                        continue;
                    }
                    let e = self.edges[ei];
                    let w = if e.a == u { e.b } else { e.a };
                    if self.tree[w] != NONE {
                        continue;
                    }
                    self.tree[w] = id;
                    self.parent[w] = ei;
                    self.depth[w] = self.depth[u] + 1;
                    let r = self.run(ei);
                    self.pos[w] = add3(self.pos[u], if e.a == u { r } else { mul3(r, -1.0) });
                    members.push(w);
                }
                k += 1;
            }
            self.trees.push(members);
        }
    }

    /** the tree edges between two corners of one tree */
    fn path(&self, a: usize, b: usize) -> Vec<usize> {
        let mut out: Vec<usize> = Vec::new();
        let up = |v: usize, out: &mut Vec<usize>| -> usize {
            let p = self.parent[v];
            out.push(p);
            let e = &self.edges[p];
            if e.a == v {
                e.b
            } else {
                e.a
            }
        };
        let (mut a, mut b) = (a, b);
        while self.depth[a] > self.depth[b] && out.len() < 5000 {
            a = up(a, &mut out);
        }
        while self.depth[b] > self.depth[a] && out.len() < 5000 {
            b = up(b, &mut out);
        }
        while a != b && out.len() < 5000 {
            a = up(a, &mut out);
            b = up(b, &mut out);
        }
        out
    }

    fn at(&self, v: usize) -> V3 {
        add3(self.pos[v], mul3(self.proj.view, self.shift[self.tree[v]]))
    }

    fn neighbours(&self, v: usize) -> Vec<usize> {
        self.adj[v]
            .iter()
            .filter(|&&ei| self.live(ei))
            .map(|&ei| {
                let e = &self.edges[ei];
                if e.a == v {
                    e.b
                } else {
                    e.a
                }
            })
            .collect()
    }

    /** a single corner joined by exactly two sloping lines: a point along a curve or a broken slope */
    fn is_chain(&self, t: usize) -> bool {
        self.trees[t].len() == 1 && self.adj[self.trees[t][0]].iter().filter(|&&ei| self.live(ei)).count() == 2
    }

    /** across chains of curve points, the corners at their far ends */
    fn reach(&self, v: usize) -> Vec<usize> {
        let mut out: Vec<usize> = Vec::new();
        for w0 in self.neighbours(v) {
            let mut w = w0;
            let mut prev = v;
            let mut guard = 0;
            while guard < 10_000 && self.is_chain(self.tree[w]) {
                match self.neighbours(w).into_iter().find(|&x| x != prev) {
                    None => break,
                    Some(next) => {
                        prev = w;
                        w = next;
                    }
                }
                guard += 1;
            }
            if !self.is_chain(self.tree[w]) {
                out.push(w);
            }
        }
        out
    }

    /** iso.ts's lowest: the lowest corner of a group of pieces, moved extra along the view */
    fn lowest(&self, comp_trees: &HashMap<usize, Vec<usize>>, c: usize, extra: f64) -> f64 {
        let mut low = f64::INFINITY;
        if let Some(list) = comp_trees.get(&c) {
            for &t in list {
                for &v in &self.trees[t] {
                    low = low.min(self.at(v)[2] + extra * self.proj.view[2]);
                }
            }
        }
        low
    }

    fn ground(&self, comp_trees: &HashMap<usize, Vec<usize>>, c: usize) -> f64 {
        if self.proj.view[2].abs() > 1e-9 {
            -self.lowest(comp_trees, c, 0.0) / self.proj.view[2]
        } else {
            0.0
        }
    }
}

/** iso.ts's unprojectIso: the axonometric line work as 3D corners, edges and faces. */
fn unproject(segs_in: &[(Pt, Pt)], tolerance: Option<f64>, scale: Option<f64>) -> Value {
    let segs: Vec<(Pt, Pt)> = segs_in.iter().copied().filter(|&(a, b)| len2(sub2(b, a)) > 0.0).collect();
    let mut notes: Vec<String> = Vec::new();
    if segs.len() < 3 {
        return empty_model(segs.len(), "There are too few lines to work from.");
    }
    let (mut x0, mut y0, mut x1, mut y1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    for &(a, b) in &segs {
        x0 = x0.min(a.0).min(b.0);
        y0 = y0.min(a.1).min(b.1);
        x1 = x1.max(a.0).max(b.0);
        y1 = y1.max(a.1).max(b.1);
    }
    let extent = f64::max(x1 - x0, y1 - y0);
    let tol = match tolerance {
        Some(t) if t > 0.0 => t,
        _ => f64::max(0.5, extent * 2e-5),
    };
    let proj = match projection(&segs, scale, &mut notes) {
        Some(p) => p,
        None => {
            let why = notes.first().cloned().unwrap_or_else(|| "The lines don't run along three directions, so this isn't an axonometric drawing.".to_string());
            return empty_model(segs.len(), &why);
        }
    };

    // ---- the line work, cleaned
    let merged = merge_collinear(&segs, &proj, tol);
    let mut verts: Vec<Pt> = Vec::new();
    let mut grid: HashMap<(i64, i64), Vec<usize>> = HashMap::new();
    let mut snap = |p: Pt, verts: &mut Vec<Pt>| -> usize {
        let cx = (p.0 / tol).floor() as i64;
        let cy = (p.1 / tol).floor() as i64;
        for i in -1..=1 {
            for j in -1..=1 {
                if let Some(list) = grid.get(&(cx + i, cy + j)) {
                    for &v in list {
                        if len2(sub2(verts[v], p)) <= tol {
                            return v;
                        }
                    }
                }
            }
        }
        verts.push(p);
        let idx = verts.len() - 1;
        grid.entry((cx, cy)).or_default().push(idx);
        idx
    };
    let mut lines: Vec<(usize, usize)> = Vec::new();
    for (sa, sb) in merged {
        let a = snap(sa, &mut verts);
        let b = snap(sb, &mut verts);
        if a != b {
            lines.push((a, b));
        }
    }
    let mut edges: Vec<Edge> = Vec::new();
    let mut seen: HashSet<(usize, usize)> = HashSet::new();
    for (a, b) in join_breaks(&verts, &lines, tol) {
        let key = if a < b { (a, b) } else { (b, a) };
        if !seen.insert(key) {
            continue;
        }
        let d = sub2(verts[b], verts[a]);
        let axis = axis_of(&proj, d, tol);
        let step = if axis >= 0 {
            let m = proj.m[axis as usize];
            dot2(d, m) / dot2(m, m)
        } else {
            0.0
        };
        edges.push(Edge { a, b, axis, step, len: len2(d), dropped: false, alt: None });
    }
    if edges.is_empty() {
        return empty_model(segs.len(), "Nothing was left once the lines were joined up.");
    }
    let n = verts.len();
    let mut adj: Vec<Vec<usize>> = vec![Vec::new(); n];
    for (i, e) in edges.iter().enumerate() {
        adj[e.a].push(i);
        adj[e.b].push(i);
    }

    // two lines leaving a corner the same way along a horizontal axis can't both run along it: the shorter is a slope
    let from = |edges: &[Edge], i: usize, v: usize| -> f64 {
        if edges[i].a == v {
            edges[i].step
        } else {
            -edges[i].step
        }
    };
    let mut leaning = 0usize;
    for v in 0..n {
        let level: Vec<usize> = adj[v].iter().copied().filter(|&i| edges[i].axis == 0 || edges[i].axis == 1).collect();
        for &i in &level {
            let far = if edges[i].a == v { edges[i].b } else { edges[i].a };
            let axis = edges[i].axis as usize;
            if edges[i].alt.is_some() || adj[far].len() < 2 || proj.view[axis].abs() < 1e-6 {
                continue;
            }
            let longer = level.iter().any(|&j| j != i && edges[j].axis == edges[i].axis && from(&edges[..], j, v) * from(&edges[..], i, v) > 0.0 && edges[j].len > edges[i].len + tol);
            if !longer {
                continue;
            }
            let step = edges[i].step;
            edges[i].alt = Some(add3(mul3(AXES3[axis], step), mul3(proj.view, -step / proj.view[axis])));
            leaning += 1;
        }
    }
    if leaning > 0 {
        notes.push(format!(
            "{} line{} drawn along an axis inside a longer one from the same corner {} read as sloping across it (a 45° roof in true isometric).",
            leaning,
            if leaning == 1 { "" } else { "s" },
            if leaning == 1 { "was" } else { "were" }
        ));
    }

    let mut ctx = Ctx {
        verts,
        edges,
        adj,
        proj,
        tol3: tol * 3.0,
        pos: vec![[0.0; 3]; n],
        tree: vec![NONE; n],
        parent: vec![NONE; n],
        depth: vec![0; n],
        tree_edges: Vec::new(),
        trees: Vec::new(),
        shift: Vec::new(),
        placed: Vec::new(),
    };
    let tol3 = ctx.tol3;

    // corners placed along axis edges: one spanning tree per rigid piece, then the doubtful lines taken as sloping
    let mut sloped = 0usize;
    let mut pass = 0usize;
    loop {
        ctx.grow();
        let mut vouched = vec![false; ctx.edges.len()];
        let mut open: Vec<Vec<usize>> = Vec::new();
        for i in 0..ctx.edges.len() {
            let e = ctx.edges[i];
            if e.axis < 0 || e.dropped || ctx.tree_edges[i] || ctx.tree[e.a] != ctx.tree[e.b] {
                continue;
            }
            let mut lp = vec![i];
            lp.extend(ctx.path(e.a, e.b));
            if ctx.fits(i) {
                for &x in &lp {
                    vouched[x] = true;
                }
            } else {
                open.push(lp);
            }
        }
        if open.is_empty() {
            break;
        }
        if pass >= 8 {
            // still open: the closing lines are left out
            for lp in &open {
                ctx.edges[lp[0]].dropped = true;
            }
            ctx.grow();
            break;
        }
        let mut firm = vec![false; n];
        for i in 0..ctx.edges.len() {
            if vouched[i] {
                firm[ctx.edges[i].a] = true;
                firm[ctx.edges[i].b] = true;
            }
        }
        for lp in &open {
            let doubtful: Vec<usize> = lp.iter().copied().filter(|&i| !vouched[i] && ctx.edges[i].axis >= 0).collect();
            let hanging: Vec<usize> = doubtful.iter().copied().filter(|&i| firm[ctx.edges[i].a] || firm[ctx.edges[i].b]).collect();
            let chosen: Vec<usize> = if !hanging.is_empty() {
                hanging
            } else if !doubtful.is_empty() {
                doubtful
            } else {
                vec![lp[0]]
            };
            for i in chosen {
                if ctx.edges[i].axis < 0 {
                    continue;
                }
                ctx.edges[i].axis = -1;
                ctx.edges[i].step = 0.0;
                ctx.edges[i].alt = None;
                sloped += 1;
            }
        }
        pass += 1;
    }
    let skipped = ctx.edges.iter().filter(|e| e.dropped).count();
    if sloped > 0 {
        notes.push(format!(
            "{} line{} drawn along an axis didn't fit as one and {} taken as sloping.",
            sloped,
            if sloped == 1 { "" } else { "s" },
            if sloped == 1 { "was" } else { "were" }
        ));
    }
    if skipped > 0 {
        notes.push(format!(
            "{} line{} along an axis disagreed with the rest and {} left out.",
            skipped,
            if skipped == 1 { "" } else { "s" },
            if skipped == 1 { "was" } else { "were" }
        ));
    }

    // ---- pieces joined only by sloping lines: each tree moves as one along the view
    let mut comp = Uf::new(n);
    for e in &ctx.edges {
        if !e.dropped {
            comp.union(e.a, e.b);
        }
    }
    let tree_comp: Vec<usize> = (0..ctx.trees.len()).map(|t| comp.find(ctx.trees[t][0])).collect();
    let tree_size: Vec<f64> = ctx
        .trees
        .iter()
        .map(|m| {
            let mut total = 0.0;
            for &v in m {
                for &ei in &ctx.adj[v] {
                    if ctx.live(ei) {
                        total += ctx.edges[ei].len / 2.0;
                    }
                }
            }
            total
        })
        .collect();
    let nt = ctx.trees.len();
    ctx.shift = vec![0.0; nt];
    ctx.placed = vec![false; nt];
    let view = ctx.proj.view;
    let horizontal_view = js::hypot2(view[0], view[1]);
    let mut by_comp: Vec<(usize, Vec<usize>)> = Vec::new();
    let mut by_comp_index: HashMap<usize, usize> = HashMap::new();
    for t in 0..nt {
        match by_comp_index.get(&tree_comp[t]) {
            Some(&ix) => by_comp[ix].1.push(t),
            None => {
                by_comp_index.insert(tree_comp[t], by_comp.len());
                by_comp.push((tree_comp[t], vec![t]));
            }
        }
    }
    let mut ridges = 0usize;
    for (_, list) in &by_comp {
        let solid: Vec<usize> = list.iter().copied().filter(|&t| !ctx.is_chain(t)).collect();
        if solid.is_empty() {
            continue;
        }
        let root = solid.iter().copied().fold(solid[0], |best, t| if tree_size[t] > tree_size[best] { t } else { best });
        ctx.placed[root] = true;
        let mut queue = vec![root];
        let mut k = 0;
        while k < queue.len() {
            let members = ctx.trees[queue[k]].clone();
            for v in members {
                for w in ctx.reach(v) {
                    let t = ctx.tree[w];
                    if ctx.placed[t] || ctx.is_chain(t) {
                        continue;
                    }
                    // over the middle of the placed corners it joins, as near as it can be
                    let mut num = 0.0;
                    let mut den = 0.0;
                    for &u in &ctx.trees[t].clone() {
                        let near: Vec<usize> = ctx.reach(u).into_iter().filter(|&x| ctx.placed[ctx.tree[x]]).collect();
                        if near.is_empty() {
                            continue;
                        }
                        let mut cx = 0.0;
                        let mut cy = 0.0;
                        for &x in &near {
                            let p = ctx.at(x);
                            cx += p[0] / near.len() as f64;
                            cy += p[1] / near.len() as f64;
                        }
                        num += (cx - ctx.pos[u][0]) * view[0] + (cy - ctx.pos[u][1]) * view[1];
                        den += horizontal_view * horizontal_view;
                    }
                    ctx.shift[t] = if den > 1e-12 { num / den } else { 0.0 };
                    ctx.placed[t] = true;
                    ridges += 1;
                    queue.push(t);
                }
            }
            k += 1;
        }
    }
    // points along curves: in the vertical plane through the corners at the curve's ends
    let mut curves = 0usize;
    for t in 0..nt {
        if !ctx.is_chain(t) || ctx.placed[t] {
            continue;
        }
        let v = ctx.trees[t][0];
        let ends = ctx.reach(v);
        let anchors: Vec<usize> = ends.into_iter().filter(|&x| ctx.placed[ctx.tree[x]]).collect();
        if anchors.is_empty() {
            continue;
        }
        let pa = ctx.at(anchors[0]);
        let pb = ctx.at(anchors[anchors.len() - 1]);
        let along3: V3 = [pb[0] - pa[0], pb[1] - pa[1], 0.0];
        let base = ctx.pos[v];
        if anchors.len() >= 2 && norm3(along3) > tol {
            let nn: V3 = [-along3[1], along3[0], 0.0];
            let den = dot3(nn, view);
            ctx.shift[t] = if den.abs() > 1e-9 { dot3(nn, sub3(pa, base)) / den } else { 0.0 };
        } else {
            ctx.shift[t] = dot3(sub3(pa, base), view);
        }
        ctx.placed[t] = true;
        curves += 1;
    }
    if ridges > 0 {
        notes.push(format!(
            "{} piece{} joined only by sloping lines (ridges, hips) and set over the middle of what they join.",
            ridges,
            if ridges == 1 { " was" } else { "s were" }
        ));
    }
    if curves > 0 {
        notes.push(format!(
            "{} point{} along curves were set in the vertical plane of the curve's ends.",
            curves,
            if curves == 1 { "" } else { "s" }
        ));
    }

    // ---- separate pieces: touching ones where they touch, the rest standing on the ground
    let live2: Vec<(usize, usize)> = ctx.edges.iter().filter(|e| !e.dropped).map(|e| (e.a, e.b)).collect();
    let touches = touchings(&ctx.verts, &live2, tol);
    let mut comps: Vec<usize> = Vec::new();
    for &c in &tree_comp {
        if !comps.contains(&c) {
            comps.push(c);
        }
    }
    let mut comp_trees: HashMap<usize, Vec<usize>> = HashMap::new();
    for (c, list) in &by_comp {
        comp_trees.insert(*c, list.clone());
    }
    let mut comp_size: HashMap<usize, f64> = HashMap::new();
    for &c in &comps {
        let total = comp_trees.get(&c).map(|l| l.iter().fold(0.0, |s, &t| s + tree_size[t])).unwrap_or(0.0);
        comp_size.insert(c, total);
    }
    let mut lift3: HashMap<usize, f64> = HashMap::new();
    let mut group_of: HashMap<usize, usize> = HashMap::new();
    let mut grounded = 0usize;
    let mut attached = 0usize;
    while lift3.len() < comps.len() {
        // the piece touching placed ones most, else the largest left
        let mut candidates: Vec<(usize, Vec<f64>, usize)> = Vec::new();
        for &(v, ea, eb) in &touches {
            let ca = comp.find(v);
            let cb = comp.find(ea);
            for (mine, other) in [(ca, cb), (cb, ca)] {
                if lift3.contains_key(&mine) || !lift3.contains_key(&other) {
                    continue;
                }
                let lo = lift3[&other];
                // where this piece's corner meets the placed one's edge, or the placed corner meets this piece's edge
                let s = if mine == ca {
                    meet(ctx.at(v), ctx.at(ea), ctx.at(eb), view, lo)
                } else {
                    -meet(ctx.at(v), ctx.at(ea), ctx.at(eb), view, -lo)
                };
                match candidates.iter_mut().find(|c| c.0 == mine) {
                    Some(c) => c.1.push(s),
                    None => {
                        let group = group_of.get(&other).copied().unwrap_or(other);
                        candidates.push((mine, vec![s], group));
                    }
                }
            }
        }
        let mut best: Option<usize> = None;
        for (ci, c) in candidates.iter().enumerate() {
            match best {
                None => best = Some(ci),
                Some(bi) => {
                    if c.1.len() > candidates[bi].1.len() {
                        best = Some(ci);
                    }
                }
            }
        }
        if let Some(bi) = best {
            let key = candidates[bi].0;
            let mut moves = candidates[bi].1.clone();
            let group = candidates[bi].2;
            moves.sort_by(|a, b| cmp_num(*a, *b));
            let s = moves[moves.len() / 2];
            if ctx.lowest(&comp_trees, key, s) < -tol3 {
                let g = ctx.ground(&comp_trees, key);
                lift3.insert(key, g);
                group_of.insert(key, key);
                grounded += 1;
            } else {
                lift3.insert(key, s);
                group_of.insert(key, group);
                attached += 1;
            }
            continue;
        }
        let mut largest: Option<usize> = None;
        for &c in &comps {
            if !lift3.contains_key(&c) {
                match largest {
                    None => largest = Some(c),
                    Some(l) => {
                        if comp_size[&c] > comp_size[&l] {
                            largest = Some(c);
                        }
                    }
                }
            }
        }
        let Some(l) = largest else { break };
        let g = ctx.ground(&comp_trees, l);
        lift3.insert(l, g);
        group_of.insert(l, l);
        grounded += 1;
    }
    if attached > 0 {
        notes.push(format!(
            "{} separate piece{} placed where they touch others in the drawing.",
            attached,
            if attached == 1 { " was" } else { "s were" }
        ));
    }
    if grounded > 1 {
        notes.push(format!("{} separate pieces were each stood on the ground.", grounded));
    }

    // ---- the 3D wireframe
    let comp_root: Vec<usize> = (0..n).map(|v| comp.find(v)).collect();
    let g_of: Vec<usize> = (0..n).map(|v| group_of.get(&comp_root[v]).copied().unwrap_or(comp_root[v])).collect();
    let world = |ctx: &Ctx, v: usize| -> V3 { add3(ctx.at(v), mul3(view, lift3.get(&comp_root[v]).copied().unwrap_or(0.0))) };
    let mut group_low: HashMap<usize, f64> = HashMap::new();
    for v in 0..n {
        if !ctx.adj[v].iter().any(|&ei| ctx.live(ei)) {
            continue;
        }
        let g = g_of[v];
        let w = world(&ctx, v)[2];
        let cur = group_low.get(&g).copied().unwrap_or(f64::INFINITY);
        group_low.insert(g, cur.min(w));
    }
    let mut index = vec![NONE; n];
    let mut out: Vec<V3> = Vec::new();
    let mut out2: Vec<Pt> = Vec::new();
    for v in 0..n {
        if !ctx.adj[v].iter().any(|&ei| ctx.live(ei)) {
            continue;
        }
        let mut p = world(&ctx, v);
        // each group's lowest point exactly on the ground, against rounding
        let low = group_low.get(&g_of[v]).copied().unwrap_or(0.0);
        if low.abs() < tol3 {
            p[2] -= low;
        }
        index[v] = out.len();
        out.push(p);
        out2.push(ctx.verts[v]);
    }
    let wire0: Vec<(usize, usize)> = live2.iter().map(|&(a, b)| (index[a], index[b])).collect();
    let wire = split_at_corners(&out, &out2, &wire0, tol3);
    let faces = find_faces(&mut out, &wire, tol3, &mut notes);

    let axes = Obj::new()
        .set("x", pt_obj(ctx.proj.dirs[0]))
        .set("y", pt_obj(ctx.proj.dirs[1]))
        .set("z", pt_obj(ctx.proj.dirs[2]))
        .set(
            "scale",
            Value::Arr(vec![
                Value::Num(len2(ctx.proj.m[0])),
                Value::Num(len2(ctx.proj.m[1])),
                Value::Num(len2(ctx.proj.m[2])),
            ]),
        );
    Obj::new()
        .set("axes", axes)
        .set(
            "vertices",
            Value::Arr(out.iter().map(|p| Value::Arr(vec![Value::Num(round(p[0])), Value::Num(round(p[1])), Value::Num(round(p[2]))])).collect()),
        )
        .set("edges", Value::Arr(wire.iter().map(|&(a, b)| Value::Arr(vec![Value::Num(a as f64), Value::Num(b as f64)])).collect()))
        .set("faces", Value::Arr(faces.iter().map(|f| Value::Arr(f.iter().map(|&v| Value::Num(v as f64)).collect())).collect()))
        .set("components", comps.len() as f64)
        .set("skipped", skipped as f64)
        .set("notes", Value::Arr(notes.into_iter().map(Value::Str).collect()))
        .into()
}

/** The module's operation 204 (the input: the segments, then the options). */
pub fn call(segs: &[(Pt, Pt)], tolerance: Option<f64>, scale: Option<f64>) -> Value {
    unproject(segs, tolerance, scale)
}
