//! autoHybridShapes.ts in Rust (module 8, ops 851 to 854): joined (straight pieces chained into curves, keyed at 1e3 in
//! plan), nested (each ring's holes), keyhole (a ring and its holes as one outline) and hybridPlan (what Top/Plan shows
//! of 3D objects). Each runs the TypeScript's operations in the same order, so its values are the same to the bit. A
//! value the TypeScript would throw on is handed back (to_typescript).

use crate::pack::{cross, sub, V3};
use rodeo_format::{js, wasm::to_typescript, Key, Value};
use std::collections::{HashMap, HashSet};

pub type P2 = [f64; 2];
type Tri = [V3; 3];
type Pair<const N: usize> = ([u64; N], [u64; N]);

/// heights this close to the cut count as on it, on the side below (ON in the TypeScript)
const ON: f64 = 1e-6;

fn over(z: f64, h: f64) -> bool {
    z > h + ON
}

/// keyOf: each coordinate rounded to whole steps of `scale`, -0 as 0 (the TypeScript's string key tells them so).
fn key_n<const N: usize>(p: [f64; N], scale: f64) -> [u64; N] {
    let mut out = [0u64; N];
    for k in 0..N {
        out[k] = (js::round(p[k] * scale) + 0.0).to_bits();
    }
    out
}

/// An unordered pair of keys, in one order (the TypeScript's `ka|kb` string, sorted either way).
fn pair<const N: usize>(a: [u64; N], b: [u64; N]) -> Pair<N> {
    if a <= b {
        (a, b)
    } else {
        (b, a)
    }
}

/// Straight pieces joined end to end (joined in autoHybridShapes.ts): closed runs without their first point repeated,
/// and open ones. Returns (closed, open).
pub fn joined(segs: &[(P2, P2)]) -> (Vec<Vec<P2>>, Vec<Vec<P2>>) {
    let kept: Vec<(P2, P2)> = segs.iter().copied().filter(|(a, b)| key_n(*a, 1e3) != key_n(*b, 1e3)).collect();
    let mut ends: HashMap<[u64; 2], Vec<usize>> = HashMap::new();
    for (i, (a, b)) in kept.iter().enumerate() {
        for k in [key_n(*a, 1e3), key_n(*b, 1e3)] {
            ends.entry(k).or_default().push(i);
        }
    }
    let mut used = vec![false; kept.len()];
    let mut closed = Vec::new();
    let mut open = Vec::new();
    for i in 0..kept.len() {
        if used[i] {
            continue;
        }
        used[i] = true;
        let mut run = vec![kept[i].0, kept[i].1];
        while let Some(p) = step(*run.last().unwrap(), &kept, &ends, &mut used) {
            run.push(p);
        }
        if run.len() > 3 && key_n(run[0], 1e3) == key_n(*run.last().unwrap(), 1e3) {
            run.pop();
            closed.push(run);
            continue;
        }
        let mut back = Vec::new();
        let mut p = step(run[0], &kept, &ends, &mut used);
        while let Some(q) = p {
            back.push(q);
            p = step(*back.last().unwrap(), &kept, &ends, &mut used);
        }
        back.reverse();
        back.extend(run);
        open.push(back);
    }
    (closed, open)
}

/// The far end of the one unused piece through `from`, if exactly two pieces meet there.
fn step(from: P2, kept: &[(P2, P2)], ends: &HashMap<[u64; 2], Vec<usize>>, used: &mut [bool]) -> Option<P2> {
    let k = key_n(from, 1e3);
    let list = ends.get(&k)?;
    if list.len() != 2 {
        return None;
    }
    let i = *list.iter().find(|&&j| !used[j])?;
    used[i] = true;
    let (a, b) = kept[i];
    Some(if key_n(a, 1e3) == k { b } else { a })
}

fn area(r: &[P2]) -> f64 {
    let n = r.len();
    let mut sum = 0.0;
    for i in 0..n {
        let (p, q) = (r[i], r[(i + 1) % n]);
        sum = sum + p[0] * q[1] - q[0] * p[1];
    }
    sum.abs() / 2.0
}

/// Whether p is inside the one ring, counted even-odd (insideRings with a single ring).
fn inside_ring(p: P2, ring: &[P2]) -> bool {
    let n = ring.len();
    let mut inside = false;
    let mut j = n.wrapping_sub(1);
    for i in 0..n {
        let (a, b) = (ring[i], ring[j]);
        if (a[1] > p[1]) != (b[1] > p[1]) && p[0] < a[0] + ((p[1] - a[1]) / (b[1] - a[1])) * (b[0] - a[0]) {
            inside = !inside;
        }
        j = i;
    }
    inside
}

/// Each ring's holes (nested): rings inside an even number of others are outer, and each odd one is a hole in the
/// smallest outer ring round it.
pub fn nested(rings: &[Vec<P2>]) -> Vec<(Vec<P2>, Vec<Vec<P2>>)> {
    let n = rings.len();
    let areas: Vec<f64> = rings.iter().map(|r| area(r)).collect();
    let within: Vec<Vec<usize>> = (0..n)
        .map(|i| (0..n).filter(|&j| j != i && areas[j] > areas[i] && inside_ring(rings[i][0], &rings[j])).collect())
        .collect();
    let mut outs: Vec<(usize, Vec<Vec<P2>>)> = Vec::new();
    let mut slot: Vec<Option<usize>> = vec![None; n];
    for i in 0..n {
        if within[i].len() % 2 == 0 {
            slot[i] = Some(outs.len());
            outs.push((i, Vec::new()));
        }
    }
    for i in 0..n {
        if within[i].len() % 2 == 0 {
            continue;
        }
        // the smallest outer ring round it (sorted by area; the first of the least)
        let mut parent: Option<usize> = None;
        for &j in &within[i] {
            if slot[j].is_none() {
                continue;
            }
            parent = match parent {
                None => Some(j),
                Some(p) if areas[j] < areas[p] => Some(j),
                keep => keep,
            };
        }
        if let Some(p) = parent {
            outs[slot[p].unwrap()].1.push(rings[i].clone());
        }
    }
    outs.into_iter().map(|(i, holes)| (rings[i].clone(), holes)).collect()
}

/// One ring and its holes as a single outline that fills the same (keyhole): each hole reached along a bridge from
/// the nearest corner.
pub fn keyhole(outer: &[P2], holes: &[Vec<P2>]) -> Vec<P2> {
    let mut ring = outer.to_vec();
    for hole in holes {
        let (mut bi, mut bj, mut best) = (0usize, 0usize, f64::INFINITY);
        for i in 0..ring.len() {
            for j in 0..hole.len() {
                let d = js::pow(ring[i][0] - hole[j][0], 2.0) + js::pow(ring[i][1] - hole[j][1], 2.0);
                if d < best {
                    bi = i;
                    bj = j;
                    best = d;
                }
            }
        }
        let mut around: Vec<P2> = hole[bj..].to_vec();
        around.extend_from_slice(&hole[..bj]);
        around.push(hole[bj]);
        let cut = (bi + 1).min(ring.len());
        let mut next = ring[..cut].to_vec();
        next.extend(around);
        next.extend_from_slice(&ring[bi.min(ring.len())..]);
        ring = next;
    }
    ring
}

/// A flat x y z list as triangles, each with its unit normal; those with no area left out.
fn triangles(flat: &[f64]) -> Vec<(Tri, V3)> {
    let mut out = Vec::new();
    let mut i = 0;
    while i + 8 < flat.len() {
        let t: Tri = [[flat[i], flat[i + 1], flat[i + 2]], [flat[i + 3], flat[i + 4], flat[i + 5]], [flat[i + 6], flat[i + 7], flat[i + 8]]];
        let c = cross(sub(t[1], t[0]), sub(t[2], t[0]));
        let size = js::hypot3(c[0], c[1], c[2]);
        if size > 1e-9 {
            out.push((t, [c[0] / size, c[1] / size, c[2] / size]));
        }
        i += 9;
    }
    out
}

/// Where p-q crosses height h, worked from the same end whichever way round it's given.
fn crossing(p: V3, q: V3, h: f64) -> V3 {
    let less = p[0] < q[0] || (p[0] == q[0] && (p[1] < q[1] || (p[1] == q[1] && p[2] < q[2])));
    let (a, b) = if less { (p, q) } else { (q, p) };
    let t = (h - a[2]) / (b[2] - a[2]);
    [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]), h]
}

/// A face kept on one side of height h (above it with `up`), each side flagged when the cut made it.
fn clip(pts: &[V3], made: &[bool], h: f64, up: bool) -> (Vec<V3>, Vec<bool>) {
    let inside = |p: V3| over(p[2], h) == up;
    let (mut out, mut flags) = (Vec::new(), Vec::new());
    let n = pts.len();
    for i in 0..n {
        let (p, q) = (pts[i], pts[(i + 1) % n]);
        if inside(p) {
            out.push(p);
            flags.push(made[i]);
            if !inside(q) {
                out.push(crossing(p, q, h));
                flags.push(true);
            }
        } else if inside(q) {
            out.push(crossing(p, q, h));
            flags.push(made[i]);
        }
    }
    (out, flags)
}

#[derive(Clone)]
pub struct Face {
    pts: Vec<V3>,
    made: Vec<bool>,
    n: V3,
}

/// The part of each object kept on one side of the cut, as deep (or high) as asked; None when the side is not asked for.
fn part(tris: &[Vec<(Tri, V3)>], cut: f64, high: bool, reach: Option<f64>) -> Option<Vec<Vec<Face>>> {
    let reach = reach?;
    Some(
        tris.iter()
            .map(|list| {
                list.iter()
                    .filter_map(|(t, n)| {
                        let (mut pts, mut made) = clip(t, &[false, false, false], cut, high);
                        if reach.is_finite() && pts.len() >= 3 {
                            let h = if high { cut + reach } else { cut - reach };
                            let r = clip(&pts, &made, h, !high);
                            pts = r.0;
                            made = r.1;
                        }
                        if pts.len() >= 3 {
                            Some(Face { pts, made, n: *n })
                        } else {
                            None
                        }
                    })
                    .collect()
            })
            .collect(),
    )
}

/// A triangle seen from above or below: its corners in plan, its height at a point, its unit normal, its plan box.
struct Cover {
    x: [f64; 3],
    y: [f64; 3],
    z: [f64; 3],
    n: V3,
    bx: [f64; 4],
}

/// Triangles binned by where they lie in plan (Covers in the TypeScript).
struct Covers {
    list: Vec<Cover>,
    cells: Vec<Vec<usize>>,
    count: usize,
    x0: f64,
    y0: f64,
    size: f64,
}

impl Covers {
    fn new(list: Vec<Cover>, bounds: [f64; 4]) -> Covers {
        let count = ((list.len() as f64 / 4.0).sqrt().ceil()).min(256.0).max(1.0) as usize;
        let size = js::max(js::max(bounds[2] - bounds[0], bounds[3] - bounds[1]), 1e-6) / count as f64;
        let mut g = Covers { cells: vec![Vec::new(); count * count], list, count, x0: bounds[0], y0: bounds[1], size };
        for i in 0..g.list.len() {
            let bx = g.list[i].bx;
            let (a0, b0, a1, b1) = (g.col(bx[0]), g.row(bx[1]), g.col(bx[2]), g.row(bx[3]));
            for b in b0..=b1 {
                for a in a0..=a1 {
                    g.cells[b * count + a].push(i);
                }
            }
        }
        g
    }

    fn col(&self, x: f64) -> usize {
        js::max(0.0, js::min((self.count - 1) as f64, ((x - self.x0) / self.size).floor())) as usize
    }

    fn row(&self, y: f64) -> usize {
        js::max(0.0, js::min((self.count - 1) as f64, ((y - self.y0) / self.size).floor())) as usize
    }

    /// Whether a triangle over (x, y), or with (x, y) on its edge within `margin`, is nearer the eye than z by more than dz.
    fn hides(&self, x: f64, y: f64, z: f64, from_below: bool, margin: f64, dz: f64) -> bool {
        for &i in &self.cells[self.row(y) * self.count + self.col(x)] {
            let c = &self.list[i];
            if x < c.bx[0] - margin || x > c.bx[2] + margin || y < c.bx[1] - margin || y > c.bx[3] + margin {
                continue;
            }
            let turn = js::sign((c.x[1] - c.x[0]) * (c.y[2] - c.y[0]) - (c.y[1] - c.y[0]) * (c.x[2] - c.x[0]));
            let mut over = true;
            for k in 0..3 {
                if !over {
                    break;
                }
                let (ax, ay, bx, by) = (c.x[k], c.y[k], c.x[(k + 1) % 3], c.y[(k + 1) % 3]);
                let len = js::hypot2(bx - ax, by - ay);
                over = len > 0.0 && (turn * ((bx - ax) * (y - ay) - (by - ay) * (x - ax))) / len >= -margin;
            }
            if !over {
                continue;
            }
            let at = c.z[0] - (c.n[0] * (x - c.x[0]) + c.n[1] * (y - c.y[0])) / c.n[2];
            if (from_below && at < z - dz) || (!from_below && at > z + dz) {
                return true;
            }
        }
        false
    }
}

/// Closed rings' sides binned by height in plan (Outline in the TypeScript).
struct Outline {
    bands: Vec<Vec<(P2, P2)>>,
    size: f64,
    y0: f64,
}

impl Outline {
    fn new(rings: &[Vec<P2>], y0: f64, y1: f64) -> Outline {
        let mut sides: Vec<(P2, P2)> = Vec::new();
        for r in rings {
            for i in 0..r.len() {
                sides.push((r[i], r[(i + 1) % r.len()]));
            }
        }
        let count = ((sides.len() as f64 / 4.0).ceil()).min(1024.0).max(1.0) as usize;
        let mut o = Outline { bands: vec![Vec::new(); count], size: js::max(y1 - y0, 1e-6) / count as f64, y0 };
        for s in sides {
            let (b0, b1) = (o.band(js::min(s.0[1], s.1[1])), o.band(js::max(s.0[1], s.1[1])));
            for b in b0..=b1 {
                o.bands[b].push(s);
            }
        }
        o
    }

    fn band(&self, y: f64) -> usize {
        js::max(0.0, js::min((self.bands.len() - 1) as f64, ((y - self.y0) / self.size).floor())) as usize
    }

    fn inside(&self, x: f64, y: f64) -> bool {
        let mut inside = false;
        for &(a, b) in &self.bands[self.band(y)] {
            if (a[1] > y) != (b[1] > y) && x < a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]) {
                inside = !inside;
            }
        }
        inside
    }

    fn near(&self, x: f64, y: f64, margin: f64) -> bool {
        for b in self.band(y - margin)..=self.band(y + margin) {
            for &(a, c) in &self.bands[b] {
                let (dx, dy) = (c[0] - a[0], c[1] - a[1]);
                let den = dx * dx + dy * dy;
                let den = if den == 0.0 || den.is_nan() { 1.0 } else { den };
                let t = js::max(0.0, js::min(1.0, ((x - a[0]) * dx + (y - a[1]) * dy) / den));
                if js::hypot2(a[0] + t * dx - x, a[1] + t * dy - y) <= margin {
                    return true;
                }
            }
        }
        false
    }
}

/// The edges a part shows from above: rims, folds sharper than the smoothing angle, and where its faces turn from
/// facing up to facing down.
fn edges_of(faces: &[Face], smoothing: f64) -> Vec<(V3, V3)> {
    let mut index: HashMap<Pair<3>, usize> = HashMap::new();
    let mut sides: Vec<(V3, V3, Vec<V3>)> = Vec::new();
    for f in faces {
        for i in 0..f.pts.len() {
            if f.made[i] {
                continue;
            }
            let (a, b) = (f.pts[i], f.pts[(i + 1) % f.pts.len()]);
            let (ka, kb) = (key_n(a, 1e4), key_n(b, 1e4));
            if ka == kb {
                continue;
            }
            let k = pair(ka, kb);
            match index.get(&k) {
                Some(&s) => sides[s].2.push(f.n),
                None => {
                    index.insert(k, sides.len());
                    sides.push((a, b, vec![f.n]));
                }
            }
        }
    }
    let fold = js::cos((js::max(smoothing, 0.5) * std::f64::consts::PI) / 180.0);
    let mut out = Vec::new();
    for (a, b, normals) in &sides {
        if js::hypot2(b[0] - a[0], b[1] - a[1]) < 1e-3 {
            continue;
        }
        if normals.len() == 2 {
            let (m, n) = (normals[0], normals[1]);
            let sharp = m[0] * n[0] + m[1] * n[1] + m[2] * n[2] < fold;
            let turns = (m[2] > 1e-9 && n[2] < -1e-9) || (m[2] < -1e-9 && n[2] > 1e-9);
            if !sharp && !turns {
                continue;
            }
        }
        out.push((*a, *b));
    }
    out
}

/// The view's settings (HybridView): the cut, how far below and above it (None for none), smoothing, and up.
pub struct View {
    pub cut: f64,
    pub below: Option<f64>,
    pub above: Option<f64>,
    pub smoothing: f64,
    pub up: bool,
}

/// One object's plan (HybridPlan).
pub struct Plan {
    pub rings: Vec<Vec<P2>>,
    pub open: Vec<Vec<P2>>,
    pub below: Vec<Vec<P2>>,
    pub below_hidden: Vec<Vec<P2>>,
    pub above: Vec<Vec<P2>>,
    pub above_hidden: Vec<Vec<P2>>,
}

/// What the whole plan shares: the view, the bounds, the margins, and the step along an edge.
struct Ctx<'a> {
    v: &'a View,
    bounds: [f64; 4],
    margin: f64,
    dz: f64,
    step: f64,
}

/// One side's runs as seen and as hidden, per object (the `shown` of the TypeScript).
fn shown(faces: Option<&Vec<Vec<Face>>>, high: bool, ctx: &Ctx, caps: &[Vec<P2>], n: usize) -> Vec<(Vec<Vec<P2>>, Vec<Vec<P2>>)> {
    let faces = match faces {
        Some(f) => f,
        None => return (0..n).map(|_| (Vec::new(), Vec::new())).collect(),
    };
    let v = ctx.v;
    let mut covers = Vec::new();
    for list in faces {
        for f in list {
            if f.n[2].abs() < 1e-6 {
                continue;
            }
            for i in 1..f.pts.len() {
                if i + 1 >= f.pts.len() {
                    break;
                }
                let c = [f.pts[0], f.pts[i], f.pts[i + 1]];
                let (xs, ys) = ([c[0][0], c[1][0], c[2][0]], [c[0][1], c[1][1], c[2][1]]);
                covers.push(Cover {
                    x: xs,
                    y: ys,
                    z: [c[0][2], c[1][2], c[2][2]],
                    n: f.n,
                    bx: [js::min_of(&xs), js::min_of(&ys), js::max_of(&xs), js::max_of(&ys)],
                });
            }
        }
    }
    let grid = Covers::new(covers, ctx.bounds);
    // the cut's faces hide what's beyond them from the cut's side
    let cap_hides = high == v.up && !caps.is_empty();
    let cap = Outline::new(caps, ctx.bounds[1], ctx.bounds[3]);
    let (margin, dz) = (ctx.margin, ctx.dz);
    let hidden = |p: V3| -> bool {
        if grid.hides(p[0], p[1], p[2], v.up, margin, dz) {
            return true;
        }
        if !cap_hides || (if v.up { p[2] <= v.cut + dz } else { p[2] >= v.cut - dz }) {
            return false;
        }
        cap.inside(p[0], p[1]) || cap.near(p[0], p[1], margin)
    };
    let near_cap = |x: f64, y: f64| cap.near(x, y, margin);
    let runs = |segs: &[(P2, P2)]| -> Vec<Vec<P2>> {
        let (closed, open) = joined(segs);
        let mut out = open;
        for r in closed {
            let mut r2 = r.clone();
            r2.push(r[0]);
            out.push(r2);
        }
        out
    };
    let mut result = Vec::new();
    for list in faces {
        let mut seen: Vec<(P2, P2)> = Vec::new();
        let mut out: Vec<(P2, P2)> = Vec::new();
        // of edges right over each other in plan, the one nearer the eye stands for both
        let mut index: HashMap<Pair<2>, usize> = HashMap::new();
        let mut nearest: Vec<(V3, V3)> = Vec::new();
        for (a, b) in edges_of(list, v.smoothing) {
            let k = pair(key_n([a[0], a[1]], 1e3), key_n([b[0], b[1]], 1e3));
            match index.get(&k) {
                None => {
                    index.insert(k, nearest.len());
                    nearest.push((a, b));
                }
                Some(&s) => {
                    let was = nearest[s];
                    let nearer = (a[2] + b[2] > was.0[2] + was.1[2]) != v.up;
                    if nearer {
                        nearest[s] = (a, b);
                    }
                }
            }
        }
        for (a, b) in nearest {
            let steps = (js::hypot2(b[0] - a[0], b[1] - a[1]) / ctx.step).ceil().min(64.0).max(1.0) as usize;
            let at = |t: f64| -> V3 { [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]), a[2] + t * (b[2] - a[2])] };
            let flat = |t: f64| -> P2 { [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])] };
            let mut from = 0usize;
            let mut was = hidden(at(0.5 / steps as f64));
            for i in 1..=steps {
                let now = if i < steps { hidden(at((i as f64 + 0.5) / steps as f64)) } else { !was };
                if now == was {
                    continue;
                }
                let piece = (flat(from as f64 / steps as f64), flat(i as f64 / steps as f64));
                // hidden right under the cut's outline, which is drawn there
                let mid = ((piece.0[0] + piece.1[0]) / 2.0, (piece.0[1] + piece.1[1]) / 2.0);
                let under = was && cap_hides && near_cap(mid.0, mid.1) && near_cap(piece.0[0], piece.0[1]) && near_cap(piece.1[0], piece.1[1]);
                if !under {
                    if was {
                        out.push(piece);
                    } else {
                        seen.push(piece);
                    }
                }
                from = i;
                was = now;
            }
        }
        // an edge right over another in plan is drawn once (per object); the seen runs claim their keys first
        let mut drawn: HashSet<Pair<2>> = HashSet::new();
        let mut once = |segs: &[(P2, P2)]| -> Vec<(P2, P2)> {
            let mut kept = Vec::new();
            for &(a, b) in segs {
                if drawn.insert(pair(key_n(a, 1e3), key_n(b, 1e3))) {
                    kept.push((a, b));
                }
            }
            kept
        };
        let seen_once = once(&seen);
        let out_once = once(&out);
        result.push((runs(&seen_once), runs(&out_once)));
    }
    result
}

/// The plan of each object, given its triangles: the cut's outlines, and the edges below and above it, split into
/// those seen and those hidden (hybridPlan).
pub fn hybrid_plan(objects: &[Vec<f64>], v: &View) -> Vec<Plan> {
    let tris: Vec<Vec<(Tri, V3)>> = objects.iter().map(|f| triangles(f)).collect();
    let (mut x0, mut y0, mut x1, mut y1, mut z0, mut z1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY, f64::INFINITY, f64::NEG_INFINITY);
    for list in &tris {
        for (t, _) in list {
            for p in t {
                x0 = js::min(x0, p[0]);
                y0 = js::min(y0, p[1]);
                x1 = js::max(x1, p[0]);
                y1 = js::max(y1, p[1]);
                z0 = js::min(z0, p[2]);
                z1 = js::max(z1, p[2]);
            }
        }
    }
    let bounds = [x0, y0, x1, y1];
    let span = {
        let s = js::hypot3(x1 - x0, y1 - y0, z1 - z0);
        if s == 0.0 || s.is_nan() {
            1.0
        } else {
            s
        }
    };
    let margin = js::max(1e-3, span * 1e-7);
    let dz = js::max(1e-2, span * 1e-6);
    let ctx = Ctx { v, bounds, margin, dz, step: span / 300.0 };

    // the cut
    let cut = v.cut;
    let mut cuts: Vec<(Vec<Vec<P2>>, Vec<Vec<P2>>)> = Vec::new();
    for list in &tris {
        let mut segs: Vec<(P2, P2)> = Vec::new();
        for (t, _) in list {
            let ups = [over(t[0][2], cut), over(t[1][2], cut), over(t[2][2], cut)];
            if ups.iter().all(|&u| u) || !ups.iter().any(|&u| u) {
                continue;
            }
            let mut pts: Vec<P2> = Vec::new();
            for i in 0..3 {
                if ups[i] != ups[(i + 1) % 3] {
                    let p = crossing(t[i], t[(i + 1) % 3], cut);
                    pts.push([p[0], p[1]]);
                }
            }
            segs.push((pts[0], pts[1]));
        }
        cuts.push(joined(&segs));
    }
    let caps: Vec<Vec<P2>> = cuts.iter().flat_map(|c| c.0.iter().cloned()).collect();

    let n = objects.len();
    let below_faces = part(&tris, cut, false, v.below);
    let above_faces = part(&tris, cut, true, v.above);
    let below = shown(below_faces.as_ref(), false, &ctx, &caps, n);
    let above = shown(above_faces.as_ref(), true, &ctx, &caps, n);
    cuts.into_iter()
        .enumerate()
        .map(|(i, (rings, open))| Plan {
            rings,
            open,
            below: below[i].0.clone(),
            below_hidden: below[i].1.clone(),
            above: above[i].0.clone(),
            above_hidden: above[i].1.clone(),
        })
        .collect()
}

// ---- the module's operations ----

fn pt(p: P2) -> Value {
    Value::Obj(vec![(Key::from("x"), Value::Num(p[0])), (Key::from("y"), Value::Num(p[1]))])
}

fn pts(list: &[P2]) -> Value {
    Value::Arr(list.iter().map(|p| pt(*p)).collect())
}

fn curves(list: &[Vec<P2>]) -> Value {
    Value::Arr(list.iter().map(|c| pts(c)).collect())
}

/// A flat list of x y pairs, as points.
fn points_of(flat: &[f64]) -> Vec<P2> {
    flat.chunks_exact(2).map(|c| [c[0], c[1]]).collect()
}

fn flat_of(v: &Value, what: &str) -> Result<Vec<f64>, String> {
    match v {
        Value::F64s(f) => Ok(f.clone()),
        _ => Err(format!("{what} must be a Float64Array")),
    }
}

fn finite(flat: &[f64]) -> bool {
    flat.iter().all(|x| x.is_finite())
}

/// Rings (or holes) given as a list of flat x y lists. A ring with no points is handed back (the TypeScript throws on it).
fn rings_of(v: &Value, what: &str) -> Result<Vec<Vec<P2>>, String> {
    let items = match v {
        Value::Arr(items) => items,
        _ => return Err(format!("{what} must be a list")),
    };
    let mut out = Vec::with_capacity(items.len());
    for item in items {
        let f = flat_of(item, what)?;
        if f.is_empty() {
            return Err(to_typescript("a ring with no points"));
        }
        if !finite(&f) {
            return Err(to_typescript("a corner that is not finite"));
        }
        out.push(points_of(&f));
    }
    Ok(out)
}

/// The module's operations of this file (autoHybridShapes.ts): 51 joined, 52 nested, 53 keyhole, 54 hybridPlan. Each
/// takes its arguments in order (the TypeScript's own arguments) and gives what the TypeScript gives.
pub fn call(own: u32, input: Value) -> Result<Value, String> {
    match own {
        51 => {
            let flat = flat_of(input.at(0), "the segments")?;
            if !finite(&flat) {
                return Err(to_typescript("a corner that is not finite"));
            }
            let segs: Vec<(P2, P2)> = flat.chunks_exact(4).map(|c| ([c[0], c[1]], [c[2], c[3]])).collect();
            let (closed, open) = joined(&segs);
            Ok(Value::Obj(vec![(Key::from("closed"), curves(&closed)), (Key::from("open"), curves(&open))]))
        }
        52 => {
            let rings = rings_of(input.at(0), "the rings")?;
            Ok(Value::Arr(
                nested(&rings)
                    .into_iter()
                    .map(|(outer, holes)| Value::Obj(vec![(Key::from("outer"), pts(&outer)), (Key::from("holes"), curves(&holes))]))
                    .collect(),
            ))
        }
        53 => {
            let outer = flat_of(input.at(0), "the outer ring")?;
            if !finite(&outer) {
                return Err(to_typescript("a corner that is not finite"));
            }
            let holes = rings_of(input.at(1), "the holes")?;
            Ok(pts(&keyhole(&points_of(&outer), &holes)))
        }
        54 => {
            let objects = match input.at(0) {
                Value::Arr(items) => items.iter().map(|x| flat_of(x, "an object")).collect::<Result<Vec<_>, _>>()?,
                _ => return Err("the objects must be a list".into()),
            };
            for flat in &objects {
                if !finite(&flat[..flat.len() / 9 * 9]) {
                    return Err(to_typescript("a corner that is not finite"));
                }
            }
            let cut = input.at(1).as_f64().ok_or_else(|| "the cut must be a number".to_string())?;
            let smoothing = input.at(4).as_f64().ok_or_else(|| "the smoothing must be a number".to_string())?;
            if !cut.is_finite() || !smoothing.is_finite() {
                return Err(to_typescript("a cut or smoothing that is not finite"));
            }
            let reach = |i: usize| -> Result<Option<f64>, String> {
                match input.at(i) {
                    Value::Null => Ok(None),
                    other => other.as_f64().map(Some).ok_or_else(|| "a reach must be a number or null".to_string()),
                }
            };
            let up = input.at(5).as_bool().ok_or_else(|| "up must be a boolean".to_string())?;
            let view = View { cut, below: reach(2)?, above: reach(3)?, smoothing, up };
            let plans = hybrid_plan(&objects, &view);
            Ok(Value::Arr(
                plans
                    .into_iter()
                    .map(|p| {
                        Value::Obj(vec![
                            (Key::from("rings"), curves(&p.rings)),
                            (Key::from("open"), curves(&p.open)),
                            (Key::from("below"), curves(&p.below)),
                            (Key::from("belowHidden"), curves(&p.below_hidden)),
                            (Key::from("above"), curves(&p.above)),
                            (Key::from("aboveHidden"), curves(&p.above_hidden)),
                        ])
                    })
                    .collect(),
            ))
        }
        _ => Err(format!("no operation {own} in autoHybrid")),
    }
}
