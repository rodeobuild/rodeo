//! flat.ts in Rust: the flat surface a piece's triangles make (flatOf), step for step as the TypeScript, with the union
//! of its triangles by polygon-clipping (rodeo_format::polyclip). Each ring point remembers the corner it is (the
//! TypeScript's `own` Map, keyed by the point's identity): a point of the outline keeps its corner's exact position in
//! the model, a point of a union does not.

use crate::prism::{ring_area, straightened_ix, FastMap, FastSet, P};
use rodeo_format::{js, Obj, Value};
use rodeo_format::polyclip::{self, MultiPoly, Pair};
use std::collections::HashMap;

/// A piece in more separate parts than this stays one mesh rather than becoming that many surfaces.
pub const MOST_REGIONS: usize = 16;
/// The most triangles whose union is taken when their outline does not close cleanly.
const MOST_UNION: usize = 500;
/// No own corner (the point is a union's, or a ring point with no corner).
const NONE: usize = usize::MAX;

type Vec3 = [f64; 3];

/// A ring point: its plan point, and the corner it is (NONE when none).
#[derive(Clone, Copy)]
pub struct RP {
    pub p: P,
    pub own: usize,
}

/// One part: its outline and its holes.
pub struct Region {
    pub outer: Vec<RP>,
    pub holes: Vec<Vec<RP>>,
}

pub struct Flat {
    pub origin: Vec3,
    pub u: Vec3,
    pub v: Vec3,
    pub n: Vec3,
    pub regions: Vec<Region>,
    /// the corners' positions, by index (the TypeScript's `xyz`)
    pub xyz: Vec<f64>,
}

impl Flat {
    /// The model position of a region point (the TypeScript's `at`): its own corner where it has one, else the plane's.
    pub fn at(&self, r: &RP) -> Vec3 {
        if r.own != NONE {
            return [self.xyz[3 * r.own], self.xyz[3 * r.own + 1], self.xyz[3 * r.own + 2]];
        }
        let (o, u, v, p) = (self.origin, self.u, self.v, r.p);
        [o[0] + p.x * u[0] + p.y * v[0], o[1] + p.x * u[1] + p.y * v[1], o[2] + p.x * u[2] + p.y * v[2]]
    }
}

fn dist(a: P, b: P) -> f64 {
    js::hypot2(b.x - a.x, b.y - a.y)
}

fn dot(a: Vec3, b: Vec3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

fn cross(a: Vec3, b: Vec3) -> Vec3 {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

/// `Math.hypot(...a) || 1` then a / that.
fn unit(a: Vec3) -> Vec3 {
    let l = js::hypot3(a[0], a[1], a[2]);
    let l = if l == 0.0 || l.is_nan() { 1.0 } else { l };
    [a[0] / l, a[1] / l, a[2] / l]
}

/// The flat surface of the piece's triangles (9 floats each), or None. `most` is the most parts allowed.
pub fn flat_of(t: &[f32], most: usize) -> Option<Flat> {
    let count = t.len() / 9;
    if count < 1 {
        return None;
    }
    let mut big = 0.0f64;
    for i in 0..9 * count {
        big = js::max(big, (t[i] as f64).abs());
    }
    // a few float32 steps at the corners' size, at least a hundredth of a millimetre
    let tol = js::max(0.01, 4e-7 * big);

    // the corners, by exact position, and the triangles that have three different ones
    let mut ids: FastMap<(u64, u64, u64), usize> = FastMap::default();
    let mut xyz: Vec<f64> = Vec::new();
    let mut id_of = |i: usize, xyz: &mut Vec<f64>| -> usize {
        let k = (js::map_key(t[i] as f64), js::map_key(t[i + 1] as f64), js::map_key(t[i + 2] as f64));
        match ids.get(&k) {
            Some(&id) => id,
            None => {
                let id = xyz.len() / 3;
                xyz.extend([t[i] as f64, t[i + 1] as f64, t[i + 2] as f64]);
                ids.insert(k, id);
                id
            }
        }
    };
    let mut tris: Vec<usize> = Vec::new();
    // twice the area-weighted normal
    let (mut sx, mut sy, mut sz) = (0.0f64, 0.0f64, 0.0f64);
    let mut i = 0;
    while i < 9 * count {
        let a = id_of(i, &mut xyz);
        let b = id_of(i + 3, &mut xyz);
        let c = id_of(i + 6, &mut xyz);
        if a == b || b == c || c == a {
            i += 9;
            continue;
        }
        let f = |k: usize| t[k] as f64;
        let (ux, uy, uz) = (f(i + 3) - f(i), f(i + 4) - f(i + 1), f(i + 5) - f(i + 2));
        let (vx, vy, vz) = (f(i + 6) - f(i), f(i + 7) - f(i + 1), f(i + 8) - f(i + 2));
        sx += uy * vz - uz * vy;
        sy += uz * vx - ux * vz;
        sz += ux * vy - uy * vx;
        tris.extend([a, b, c]);
        i += 9;
    }
    let len = js::hypot3(sx, sy, sz);
    if !(len > 0.0) || tris.is_empty() {
        return None;
    }
    let n: Vec3 = [sx / len, sy / len, sz / len];

    // the plane through the corners' middle, every corner on it
    let corners = xyz.len() / 3;
    let mut origin: Vec3 = [0.0; 3];
    for k in 0..corners {
        for j in 0..3 {
            origin[j] += xyz[3 * k + j] / corners as f64;
        }
    }
    for k in 0..corners {
        let off = (xyz[3 * k] - origin[0]) * n[0] + (xyz[3 * k + 1] - origin[1]) * n[1] + (xyz[3 * k + 2] - origin[2]) * n[2];
        if off.abs() > tol {
            return None;
        }
    }
    // its axes: u level unless the plane is nearly so (then along x), v up the plane
    let u = unit(if n[2].abs() > 0.9 { cross([0.0, 1.0, 0.0], n) } else { cross([0.0, 0.0, 1.0], n) });
    let v = cross(n, u);
    let mut pts: Vec<P> = Vec::with_capacity(corners);
    for k in 0..corners {
        let d: Vec3 = [xyz[3 * k] - origin[0], xyz[3 * k + 1] - origin[1], xyz[3 * k + 2] - origin[2]];
        pts.push(P { x: dot(d, u), y: dot(d, v) });
    }

    // each triangle facing n (a sliver either way)
    let mut k = 0;
    while k < tris.len() {
        let (a, b, c) = (pts[tris[k]], pts[tris[k + 1]], pts[tris[k + 2]]);
        let area2 = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
        let longest = js::max(js::max(dist(a, b), dist(b, c)), dist(c, a));
        if area2 < -tol * longest {
            return None;
        }
        k += 3;
    }
    let loops = match outline(&tris, &pts, tol) {
        Some(l) => l,
        None => union(&tris, &pts, tol)?,
    };

    // each outline anticlockwise, each hole clockwise and inside the smallest outline round it
    let plain: Vec<Vec<P>> = loops.iter().map(|l| l.iter().map(|r| r.p).collect()).collect();
    let areas: Vec<f64> = plain.iter().map(|r| ring_area(r)).collect();
    if areas.iter().any(|a| !(a.abs() > 0.0)) {
        return None;
    }
    let outers: Vec<usize> = (0..loops.len()).filter(|&i| areas[i] > 0.0).collect();
    if outers.is_empty() || outers.len() > most {
        return None;
    }
    let mut regions: Vec<Region> = outers.iter().map(|&i| Region { outer: loops[i].clone(), holes: Vec::new() }).collect();
    for i in 0..loops.len() {
        if areas[i] > 0.0 {
            continue;
        }
        let mut best: Option<usize> = None;
        for &o in &outers {
            if inside(plain[i][0], &plain[o]) && (best.is_none() || areas[o] < areas[best.unwrap()]) {
                best = Some(o);
            }
        }
        let best = best?;
        let slot = outers.iter().position(|&o| o == best).unwrap();
        regions[slot].holes.push(loops[i].clone());
    }
    Some(Flat { origin, u, v, n, regions, xyz })
}

/// The rings of the sides no triangle runs back along, each straightened; None when a side is run twice the same way,
/// a corner is left by two of them, or the rings cross or touch.
fn outline(tris: &[usize], pts: &[P], tol: f64) -> Option<Vec<Vec<RP>>> {
    let corners = pts.len();
    let mut runs_set: FastSet<usize> = FastSet::default();
    let mut runs: Vec<usize> = Vec::new();
    let mut k = 0;
    while k < tris.len() {
        for j in 0..3 {
            let key = tris[k + j] * corners + tris[k + (j + 1) % 3];
            if runs_set.contains(&key) {
                return None;
            }
            runs_set.insert(key);
            runs.push(key);
        }
        k += 3;
    }
    // each corner's next corner, in the order the sides were run
    let mut next: Vec<(usize, usize)> = Vec::new();
    let mut next_at: FastMap<usize, usize> = FastMap::default();
    for &key in &runs {
        let a = key / corners;
        let b = key - a * corners;
        if runs_set.contains(&(b * corners + a)) {
            continue;
        }
        if next_at.contains_key(&a) {
            return None;
        }
        next_at.insert(a, next.len());
        next.push((a, b));
    }
    if next.len() < 3 {
        return None;
    }
    let to_of = |a: usize| next_at.get(&a).map(|&i| next[i].1);
    let mut loops: Vec<Vec<RP>> = Vec::new();
    let mut taken: FastSet<usize> = FastSet::default();
    for &(start, _) in &next {
        if taken.contains(&start) {
            continue;
        }
        let mut lp: Vec<RP> = Vec::new();
        let mut at = start;
        loop {
            if taken.contains(&at) {
                return None;
            }
            taken.insert(at);
            lp.push(RP { p: pts[at], own: at });
            at = to_of(at)?;
            if at == start {
                break;
            }
        }
        let ring: Vec<RP> = straightened_ix(&lp.iter().map(|r| r.p).collect::<Vec<_>>(), tol).into_iter().map(|i| lp[i]).collect();
        if ring.len() < 3 {
            return None;
        }
        loops.push(ring);
    }
    let plain: Vec<Vec<P>> = loops.iter().map(|l| l.iter().map(|r| r.p).collect()).collect();
    if crossing(&plain, tol) {
        None
    } else {
        Some(loops)
    }
}

/// The rings of the triangles' union (polygon-clipping), each straightened; None when there are too many, it fails, or
/// they cross or touch.
fn union(tris: &[usize], pts: &[P], tol: f64) -> Option<Vec<Vec<RP>>> {
    if tris.len() / 3 > MOST_UNION {
        return None;
    }
    let mut polys: Vec<MultiPoly> = Vec::new();
    let mut k = 0;
    while k < tris.len() {
        let ring: Vec<Pair> = [tris[k], tris[k + 1], tris[k + 2], tris[k]].iter().map(|&i| [pts[i].x, pts[i].y]).collect();
        polys.push(vec![vec![ring]]);
        k += 3;
    }
    let merged: MultiPoly = if polys.len() > 1 {
        let (first, rest) = polys.split_first()?;
        polyclip::union(first, rest).ok()?
    } else {
        polys[0].clone()
    };
    let mut loops: Vec<Vec<RP>> = Vec::new();
    for poly in &merged {
        for r in poly {
            // closed, its first point repeated
            let open = &r[..r.len() - 1];
            let ps: Vec<P> = open.iter().map(|q| P { x: q[0], y: q[1] }).collect();
            let ring: Vec<RP> = straightened_ix(&ps, tol).into_iter().map(|i| RP { p: ps[i], own: NONE }).collect();
            if ring.len() < 3 {
                return None;
            }
            loops.push(ring);
        }
    }
    let plain: Vec<Vec<P>> = loops.iter().map(|l| l.iter().map(|r| r.p).collect()).collect();
    if !loops.is_empty() && !crossing(&plain, tol) {
        Some(loops)
    } else {
        None
    }
}

/// Whether any two sides of the rings cross or touch, other than a ring's neighbouring sides at their shared corner: the
/// sides are put in the cells of a grid they pass over, and those sharing a cell are tried.
fn crossing(rings: &[Vec<P>], tol: f64) -> bool {
    // (a, b, ring, index) for each side
    let mut sides: Vec<(P, P, usize, usize)> = Vec::new();
    let (mut x0, mut y0, mut x1, mut y1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    for (k, r) in rings.iter().enumerate() {
        for i in 0..r.len() {
            sides.push((r[i], r[(i + 1) % r.len()], k, i));
            x0 = js::min(x0, r[i].x);
            y0 = js::min(y0, r[i].y);
            x1 = js::max(x1, r[i].x);
            y1 = js::max(y1, r[i].y);
        }
    }
    let cells = js::max(1.0, (sides.len() as f64).sqrt().ceil());
    let cw = match (x1 - x0) / cells {
        v if v == 0.0 || v.is_nan() => 1.0,
        v => v,
    };
    let ch = match (y1 - y0) / cells {
        v if v == 0.0 || v.is_nan() => 1.0,
        v => v,
    };
    let cell_of = |x: f64, size: f64, from: f64| js::min(cells - 1.0, js::max(0.0, ((x - from) / size).floor()));
    let mut grid: HashMap<u64, Vec<usize>> = HashMap::new();
    for (s, &(a, b, _, _)) in sides.iter().enumerate() {
        let ci0 = cell_of(js::min(a.x, b.x) - tol, cw, x0);
        let ci1 = cell_of(js::max(a.x, b.x) + tol, cw, x0);
        let cj0 = cell_of(js::min(a.y, b.y) - tol, ch, y0);
        let cj1 = cell_of(js::max(a.y, b.y) + tol, ch, y0);
        let mut i = ci0;
        while i <= ci1 {
            let mut j = cj0;
            while j <= cj1 {
                grid.entry(js::map_key(j * cells + i)).or_default().push(s);
                j += 1.0;
            }
            i += 1.0;
        }
    }
    for list in grid.values() {
        for p in 0..list.len() {
            for q in p + 1..list.len() {
                let (a, b, ka, ia) = sides[list[p]];
                let (c, d, kc, ic) = sides[list[q]];
                if ka == kc {
                    let size = rings[ka].len();
                    // neighbours share a corner, and only that
                    if (ia + 1) % size == ic || (ic + 1) % size == ia {
                        if size > 3 && overlapping(a, b, c, d, tol) {
                            return true;
                        }
                        continue;
                    }
                }
                if meet(a, b, c, d, tol) {
                    return true;
                }
            }
        }
    }
    false
}

fn same_pt(a: P, b: P) -> bool {
    a.x == b.x && a.y == b.y
}

/// Whether neighbouring sides a-b and c-d (sharing one corner) double back along each other.
fn overlapping(a: P, b: P, c: P, d: P, tol: f64) -> bool {
    // the shared corner and the two far ends
    let (shared, p, q) = if same_pt(b, c) { (b, a, d) } else { (a, b, c) };
    let ux = p.x - shared.x;
    let uy = p.y - shared.y;
    let vx = q.x - shared.x;
    let vy = q.y - shared.y;
    let lu = js::hypot2(ux, uy);
    let lv = js::hypot2(vx, vy);
    (ux * vy - uy * vx).abs() <= tol * js::max(lu, lv) && ux * vx + uy * vy > 0.0
}

/// Whether segments a-b and c-d meet, ends and touching included (within `tol`).
fn meet(a: P, b: P, c: P, d: P, tol: f64) -> bool {
    if js::max(a.x, b.x) < js::min(c.x, d.x) - tol || js::max(c.x, d.x) < js::min(a.x, b.x) - tol {
        return false;
    }
    if js::max(a.y, b.y) < js::min(c.y, d.y) - tol || js::max(c.y, d.y) < js::min(a.y, b.y) - tol {
        return false;
    }
    let or1 = |x: f64| if x == 0.0 || x.is_nan() { 1.0 } else { x };
    let lab = or1(dist(a, b));
    let lcd = or1(dist(c, d));
    // signed distances of each segment's ends from the other's line
    let dc = side(a, b, c) / lab;
    let dd = side(a, b, d) / lab;
    let da = side(c, d, a) / lcd;
    let db = side(c, d, b) / lcd;
    if ((dc > tol && dd < -tol) || (dc < -tol && dd > tol)) && ((da > tol && db < -tol) || (da < -tol && db > tol)) {
        return true;
    }
    // an end on the other segment
    near(c, a, b, tol) || near(d, a, b, tol) || near(a, c, d, tol) || near(b, c, d, tol)
}

/// Twice the signed area of a, b, p: positive when p is left of a→b.
fn side(a: P, b: P, p: P) -> f64 {
    (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)
}

/// Whether p lies on segment a-b, within `tol`.
fn near(p: P, a: P, b: P, tol: f64) -> bool {
    let l2 = js::pow(b.x - a.x, 2.0) + js::pow(b.y - a.y, 2.0);
    let s = if l2 > 0.0 { js::max(0.0, js::min(1.0, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / l2)) } else { 0.0 };
    js::hypot2(a.x + s * (b.x - a.x) - p.x, a.y + s * (b.y - a.y) - p.y) <= tol
}

/// Whether p is inside ring r (even-odd), p not on it.
fn inside(p: P, r: &[P]) -> bool {
    let mut hit = false;
    let mut j = r.len().wrapping_sub(1);
    for i in 0..r.len() {
        let a = r[i];
        let b = r[j];
        if (a.y > p.y) != (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x {
            hit = !hit;
        }
        j = i;
    }
    hit
}

/// The surface as the TypeScript's Flat (without its `at`, which the wrapper rebuilds from `outerAt` and `holesAt`).
/// flatOf's result as flat numbers, for the TypeScript to make its objects (flatOf in flat.ts): the origin, u, v and n
/// (three each), the part count, then each part's outline and its hole count and holes. A ring is its point count, then
/// each point as its plan x and y and then its model position (the TypeScript's `at`), five numbers in all. Or null.
pub fn flat_nums(f: &Flat) -> Value {
    let mut out: Vec<f64> = Vec::new();
    for v in [f.origin, f.u, f.v, f.n] {
        out.extend_from_slice(&v);
    }
    out.push(f.regions.len() as f64);
    for r in &f.regions {
        push_ring_at(&mut out, f, &r.outer);
        out.push(r.holes.len() as f64);
        for h in &r.holes {
            push_ring_at(&mut out, f, h);
        }
    }
    Value::Nums(out)
}

fn push_ring_at(out: &mut Vec<f64>, f: &Flat, r: &[RP]) {
    out.push(r.len() as f64);
    for p in r {
        let w = f.at(p);
        out.extend_from_slice(&[p.p.x, p.p.y, w[0], w[1], w[2]]);
    }
}

pub fn flat_value(f: &Flat) -> Value {
    let xyz_of = |r: &RP| Value::Nums(f.at(r).to_vec());
    let pt = |r: &RP| -> Value { Obj::new().set("x", r.p.x).set("y", r.p.y).into() };
    let regions: Vec<Value> = f
        .regions
        .iter()
        .map(|r| {
            Obj::new()
                .set("outer", Value::Arr(r.outer.iter().map(pt).collect()))
                .set("outerAt", Value::Arr(r.outer.iter().map(xyz_of).collect()))
                .set("holes", Value::Arr(r.holes.iter().map(|h| Value::Arr(h.iter().map(pt).collect())).collect()))
                .set("holesAt", Value::Arr(r.holes.iter().map(|h| Value::Arr(h.iter().map(xyz_of).collect())).collect()))
                .into()
        })
        .collect();
    Obj::new()
        .set("origin", Value::Nums(f.origin.to_vec()))
        .set("u", Value::Nums(f.u.to_vec()))
        .set("v", Value::Nums(f.v.to_vec()))
        .set("n", Value::Nums(f.n.to_vec()))
        .set("regions", Value::Arr(regions))
        .into()
}
