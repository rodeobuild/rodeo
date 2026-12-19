//! prism.ts in Rust: the vertical prism a triangle mesh makes (prismOf), ringArea and straightened, step for step as the
//! TypeScript. Corners are matched by their exact coordinates; the TypeScript's Maps are kept in insertion order (OMap),
//! since the order of its loops and holes is part of the answer.

use crate::walk::nums;
use rodeo_format::{js, Obj, Value};
use std::collections::{HashMap, HashSet};

/// A plan point (the TypeScript's Pt).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct P {
    pub x: f64,
    pub y: f64,
}

/// A hasher for the maps below, which are only ever looked up (never iterated, so their order is never read): std's
/// SipHash costs more than the rest of a small prism, and these keys are numbers the multiply mixes well enough.
#[derive(Default)]
pub struct Mix(u64);

impl std::hash::Hasher for Mix {
    fn finish(&self) -> u64 {
        self.0
    }
    fn write(&mut self, bytes: &[u8]) {
        for &b in bytes {
            self.write_u64(b as u64);
        }
    }
    fn write_u64(&mut self, x: u64) {
        self.0 = (self.0.rotate_left(5) ^ x).wrapping_mul(0x51_7c_c1_b7_27_22_0a_95);
    }
    fn write_usize(&mut self, x: usize) {
        self.write_u64(x as u64);
    }
}

pub type FastMap<K, V> = HashMap<K, V, std::hash::BuildHasherDefault<Mix>>;
pub type FastSet<K> = HashSet<K, std::hash::BuildHasherDefault<Mix>>;

/// A Map in insertion order: keys are small numbers (corner ids).
pub struct OMap<V> {
    pub items: Vec<(usize, V)>,
    at: FastMap<usize, usize>,
}

impl<V> OMap<V> {
    pub fn new() -> Self {
        OMap { items: Vec::new(), at: FastMap::default() }
    }
    pub fn get(&self, k: usize) -> Option<&V> {
        self.at.get(&k).map(|&i| &self.items[i].1)
    }
    pub fn get_mut(&mut self, k: usize) -> Option<&mut V> {
        match self.at.get(&k) {
            Some(&i) => Some(&mut self.items[i].1),
            None => None,
        }
    }
    pub fn has(&self, k: usize) -> bool {
        self.at.contains_key(&k)
    }
    pub fn len(&self) -> usize {
        self.items.len()
    }
    /// The value at `k`, inserted by `make` when absent (Map's get-or-set).
    pub fn entry(&mut self, k: usize, make: impl FnOnce() -> V) -> &mut V {
        let i = match self.at.get(&k) {
            Some(&i) => i,
            None => {
                self.items.push((k, make()));
                self.at.insert(k, self.items.len() - 1);
                self.items.len() - 1
            }
        };
        &mut self.items[i].1
    }
}

impl<V> Default for OMap<V> {
    fn default() -> Self {
        Self::new()
    }
}

/// A vertical prism: its bottom and top heights, its outline (anticlockwise, no point on a straight run), its holes.
pub struct Prism {
    pub z0: f64,
    pub z1: f64,
    pub outer: Vec<P>,
    pub holes: Vec<Vec<P>>,
}

/// Two heights, areas or lengths agree to this part of their size.
const AGREE: f64 = 1e-4;

fn agree(a: f64, b: f64) -> bool {
    (a - b).abs() <= AGREE * js::max(a.abs(), b.abs())
}

fn dist(a: P, b: P) -> f64 {
    js::hypot2(b.x - a.x, b.y - a.y)
}

/// A Map key for a point's coordinate pair: `${x} ${y}` keys the TypeScript's ids, and two numbers share that text
/// exactly when they are the same number (-0 and 0 alike, NaN with NaN).
fn pt_key(x: f64, y: f64) -> (u64, u64) {
    (js::map_key(x), js::map_key(y))
}

/// A corner's id: the first time its coordinates are seen, the next number; the point is kept as first seen.
fn id_of(ids: &mut FastMap<(u64, u64), usize>, pts: &mut Vec<P>, x: f64, y: f64) -> usize {
    let k = pt_key(x, y);
    match ids.get(&k) {
        Some(&id) => id,
        None => {
            let id = pts.len();
            pts.push(P { x, y });
            ids.insert(k, id);
            id
        }
    }
}

/// The triangle's area in 3D, from its 9 floats at `i` (widened to numbers, as a Float32Array reads).
fn area3(t: &[f32], i: usize) -> f64 {
    let f = |k: usize| t[k] as f64;
    let ux = f(i + 3) - f(i);
    let uy = f(i + 4) - f(i + 1);
    let uz = f(i + 5) - f(i + 2);
    let vx = f(i + 6) - f(i);
    let vy = f(i + 7) - f(i + 1);
    let vz = f(i + 8) - f(i + 2);
    js::hypot3(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2.0
}

/// The prism the piece's triangles (9 floats each, mm, z up) make, or None.
pub fn prism_of(t: &[f32]) -> Option<Prism> {
    let n = t.len() / 9;
    // a triangle's prism has 8 triangles: 2 ends and 3 sides of 2
    if n < 8 {
        return None;
    }
    let mut z0 = f64::INFINITY;
    let mut z1 = f64::NEG_INFINITY;
    let mut big = 0.0f64;
    let mut i = 0;
    while i < 9 * n {
        let (a, b, c) = (t[i] as f64, t[i + 1] as f64, t[i + 2] as f64);
        z0 = js::min(z0, c);
        z1 = js::max(z1, c);
        big = js::max(js::max(js::max(big, a.abs()), b.abs()), c.abs());
        i += 3;
    }
    // a few float32 steps at the corners' size, at least a hundredth of a millimetre
    let tol = js::max(0.01, 4e-7 * big);
    if !(z1 - z0 > 100.0 * tol) {
        return None;
    }
    let level_of = |z: f64| -> i32 {
        if (z - z0).abs() <= tol {
            0
        } else if (z - z1).abs() <= tol {
            1
        } else {
            -1
        }
    };

    // each corner's plan point, by its exact x and y
    let mut ids: FastMap<(u64, u64), usize> = FastMap::default();
    let mut pts: Vec<P> = Vec::new();

    // the ends: their signed plan areas and unsigned ones, and the edges of each (directed as its triangles run)
    let mut signed = [0.0f64; 2];
    let mut unsigned = [0.0f64; 2];
    let mut edges: [OMap<OMap<usize>>; 2] = [OMap::new(), OMap::new()];
    let add_edge = |edges: &mut [OMap<OMap<usize>>; 2], level: usize, a: usize, b: usize| {
        let out = edges[level].entry(a, OMap::new);
        *out.entry(b, || 0) += 1;
    };
    let mut wall_area = 0.0f64;
    let mut walls: Vec<usize> = Vec::new();
    let mut i = 0;
    while i < 9 * n {
        let la = level_of(t[i + 2] as f64);
        let lb = level_of(t[i + 5] as f64);
        let lc = level_of(t[i + 8] as f64);
        if la < 0 || lb < 0 || lc < 0 {
            return None;
        }
        let a = id_of(&mut ids, &mut pts, t[i] as f64, t[i + 1] as f64);
        let b = id_of(&mut ids, &mut pts, t[i + 3] as f64, t[i + 4] as f64);
        let c = id_of(&mut ids, &mut pts, t[i + 6] as f64, t[i + 7] as f64);
        let (pa, pb, pc) = (pts[a], pts[b], pts[c]);
        let cross = (pb.x - pa.x) * (pc.y - pa.y) - (pb.y - pa.y) * (pc.x - pa.x);
        let longest = js::max(js::max(dist(pa, pb), dist(pb, pc)), dist(pc, pa));
        if la == lb && lb == lc {
            // a degenerate sliver adds nothing
            if cross.abs() <= tol * longest {
                i += 9;
                continue;
            }
            let l = la as usize;
            signed[l] += cross / 2.0;
            unsigned[l] += cross.abs() / 2.0;
            add_edge(&mut edges, l, a, b);
            add_edge(&mut edges, l, b, c);
            add_edge(&mut edges, l, c, a);
        } else {
            // a side: upright, so flat in plan
            if cross.abs() > tol * longest {
                return None;
            }
            wall_area += area3(t, i);
            walls.extend([a, b, c]);
        }
        i += 9;
    }
    // one end as large as the other, each with nothing doubled over or turned the other way
    let cap_area = signed[1].abs();
    if !(cap_area > 0.0) || !agree(signed[0].abs(), cap_area) || !agree(unsigned[0], cap_area) || !agree(unsigned[1], cap_area) {
        return None;
    }

    // each end's boundary: the edges no other triangle of that end runs back along, as they run when the end faces up
    let boundary = |level: usize, flip: bool| -> OMap<Vec<usize>> {
        let mut out: OMap<Vec<usize>> = OMap::new();
        for (a, to) in &edges[level].items {
            for (b, k) in &to.items {
                let back = edges[level].get(*b).and_then(|m| m.get(*a)).copied().unwrap_or(0);
                for _ in back..*k {
                    let (p, q) = if flip { (*b, *a) } else { (*a, *b) };
                    out.entry(p, Vec::new).push(q);
                }
            }
        }
        out
    };
    let top = boundary(1, signed[1] < 0.0);
    let bottom = boundary(0, signed[0] < 0.0);
    // the same outline at both ends, each corner leaving by one edge
    let mut count = 0usize;
    for (a, to) in &top.items {
        if to.len() != 1 {
            return None;
        }
        match bottom.get(*a) {
            Some(below) if below.len() == 1 && below[0] == to[0] => {}
            _ => return None,
        }
        count += 1;
    }
    if count != bottom.len() {
        return None;
    }

    // the outline's loops, walked from each corner not yet taken
    let mut loops: Vec<Vec<P>> = Vec::new();
    let mut taken: FastSet<usize> = FastSet::default();
    let mut perimeter = 0.0f64;
    for (start, _) in &top.items {
        let start = *start;
        if taken.contains(&start) {
            continue;
        }
        let mut lp: Vec<P> = Vec::new();
        let mut at = start;
        loop {
            let next = top.get(at)?[0];
            if taken.contains(&at) || !top.has(next) {
                return None;
            }
            taken.insert(at);
            lp.push(pts[at]);
            perimeter += dist(pts[at], pts[next]);
            at = next;
            if at == start {
                break;
            }
        }
        if lp.len() < 3 {
            return None;
        }
        loops.push(lp);
    }
    // one outline, anticlockwise; holes clockwise inside it, the end's area what they leave
    let areas: Vec<f64> = loops.iter().map(|l| ring_area(l)).collect();
    let outers = areas.iter().filter(|&&a| a > 0.0).count();
    let total = areas.iter().fold(0.0, |s, a| s + a);
    if outers != 1 || !agree(total, cap_area) {
        return None;
    }
    // the sides stand on the outline and cover it to the top, no more
    let runs: Vec<(P, P)> = top.items.iter().map(|(a, to)| (pts[*a], pts[to[0]])).collect();
    let on_outline = |p: P| -> bool {
        runs.iter().any(|&(a, b)| {
            let len = dist(a, b);
            let along = (p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y);
            len > 0.0 && ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)).abs() <= tol * len && along >= 0.0 && along <= len * len
        })
    };
    let mut checked: FastSet<usize> = FastSet::default();
    for &id in &walls {
        if taken.contains(&id) || checked.contains(&id) {
            continue;
        }
        if !on_outline(pts[id]) {
            return None;
        }
        checked.insert(id);
    }
    if !agree(wall_area, perimeter * (z1 - z0)) {
        return None;
    }

    let outer_at = areas.iter().position(|&a| a > 0.0)?;
    let outer = straightened(&loops[outer_at], tol);
    let holes: Vec<Vec<P>> = loops.iter().enumerate().filter(|(i, _)| areas[*i] < 0.0).map(|(_, l)| straightened(l, tol)).collect();
    if outer.len() < 3 || holes.iter().any(|h| h.len() < 3) {
        return None;
    }
    Some(Prism { z0, z1, outer, holes })
}

/// A closed ring's signed area, positive anticlockwise.
pub fn ring_area(r: &[P]) -> f64 {
    let mut s = 0.0;
    for i in 0..r.len() {
        let a = r[i];
        let b = r[(i + 1) % r.len()];
        s += a.x * b.y - b.x * a.y;
    }
    s / 2.0
}

/// A closed ring without its points on a straight run (within `tol` of the line through their neighbours).
pub fn straightened(r: &[P], tol: f64) -> Vec<P> {
    straightened_ix(r, tol).into_iter().map(|i| r[i]).collect()
}

/// The indices of the points `straightened` keeps, in the ring's order.
pub fn straightened_ix(r: &[P], tol: f64) -> Vec<usize> {
    let mut out: Vec<usize> = (0..r.len()).collect();
    let mut changed = true;
    while changed && out.len() > 3 {
        changed = false;
        let mut i = 0;
        while i < out.len() && out.len() > 3 {
            let len_ = out.len();
            let a = r[out[(i + len_ - 1) % len_]];
            let p = r[out[i]];
            let b = r[out[(i + 1) % len_]];
            let len = dist(a, b);
            let off = ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)).abs();
            // on the run between its neighbours, not doubling back
            let along = (p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y);
            if len > 0.0 && off <= tol * len && along > 0.0 && along < len * len {
                out.remove(i);
                changed = true;
            } else {
                i += 1;
            }
        }
    }
    out
}

/// A ring as the TypeScript's array of {x, y}.
pub fn ring_value(r: &[P]) -> Value {
    Value::Arr(r.iter().map(|p| Obj::new().set("x", p.x).set("y", p.y).into()).collect())
}

/// prismOf's result as the TypeScript's Prism (or null).
pub fn prism_value(p: Option<Prism>) -> Value {
    match p {
        None => Value::Null,
        Some(p) => Obj::new()
            .set("z0", p.z0)
            .set("z1", p.z1)
            .set("outer", ring_value(&p.outer))
            .set("holes", Value::Arr(p.holes.iter().map(|h| ring_value(h)).collect()))
            .into(),
    }
}

/// prismOf's result as flat numbers, for the TypeScript to make its objects: z0, z1, the outline's point count and its
/// points (x, y), then the holes' count and each hole the same (or null for none). The objects are made in TypeScript,
/// which is cheaper than handing them over one by one.
pub fn prism_nums(p: Option<Prism>) -> Value {
    match p {
        None => Value::Null,
        Some(p) => {
            let mut out = vec![p.z0, p.z1];
            push_ring_nums(&mut out, &p.outer);
            out.push(p.holes.len() as f64);
            for h in &p.holes {
                push_ring_nums(&mut out, h);
            }
            Value::Nums(out)
        }
    }
}

/// Every piece's prism in one call (operation 72): `flat` is the pieces' triangles one after another, and `counts` each
/// piece's number of floats; the answer is each piece's prism_nums, in order, as prism_nums gives them. A piece's
/// floats past the end of `flat` are left out, as a short list would be.
pub fn prisms_value(flat: &Value, counts: &Value) -> Value {
    let all: &[f32] = match flat {
        Value::F32s(x) => x,
        _ => &[],
    };
    let mut at = 0usize;
    let mut out = Vec::new();
    for c in nums(counts) {
        let n = if c.is_finite() && c > 0.0 { c as usize } else { 0 };
        let next = at.saturating_add(n);
        let start = at.min(all.len());
        let end = next.min(all.len());
        out.push(prism_nums(prism_of(&all[start..end])));
        at = next;
    }
    Value::Arr(out)
}

fn push_ring_nums(out: &mut Vec<f64>, r: &[P]) {
    out.push(r.len() as f64);
    for p in r {
        out.push(p.x);
        out.push(p.y);
    }
}

/// A ring from the TypeScript's array of {x, y}.
pub fn ring_of(v: &Value) -> Vec<P> {
    v.as_arr()
        .unwrap_or(&[])
        .iter()
        .map(|p| P { x: p.get("x").as_f64().unwrap_or(f64::NAN), y: p.get("y").as_f64().unwrap_or(f64::NAN) })
        .collect()
}
