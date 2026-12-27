//! The voids of rvtBuilding.ts in Rust (cutVoids and what it reaches): each VoidOpening's outline is a hole through its host,
//! a slab's hole or a body's cut (the csg subtraction, rodeo-csg). Plan rings are lists of (x, y) pairs, mm.

use crate::building::{self, faces_of_body, jn, key, list, nz, pt_value, truthy, Build, FT};
use crate::openings;
use rodeo_format::{js, Value};

/// How far, mm, a void's cut runs above and below its host's body.
const VOID_MARGIN: f64 = 10.0;
/// The rays of a void lie in its outline shrunk to this share of its size about its middle.
const VOID_INSET: f64 = 0.9;

/// What became of one VoidOpening (the TypeScript's VoidRecord, its keys in the same order).
pub struct VoidRec {
    pub entity: usize,
    pub tag: Value,
    pub outcome: &'static str,
    pub rays: u64,
    pub hits: u64,
    pub removed: Option<f64>,
    pub prism: Option<f64>,
}

impl VoidRec {
    pub fn to_value(&self) -> Value {
        let mut o = rodeo_format::Obj::new()
            .set("entity", self.entity)
            .set("tag", self.tag.clone())
            .set("outcome", self.outcome)
            .set("rays", self.rays as f64)
            .set("hits", self.hits as f64);
        if let Some(r) = self.removed {
            o.put("removed", r);
        }
        if let Some(p) = self.prism {
            o.put("prism", p);
        }
        o.into()
    }
}

/// Whether a point lies in the plan of a triangle soup (its nine-number triangles, any z).
pub fn covered_in_plan(tris: &[f64], p: (f64, f64)) -> bool {
    let mut k = 0;
    while k + 8 < tris.len() {
        let (ax, ay, bx, by, cx, cy) = (tris[k], tris[k + 1], tris[k + 3], tris[k + 4], tris[k + 6], tris[k + 7]);
        let d = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
        if d != 0.0 {
            let u = ((p.0 - ax) * (cy - ay) - (cx - ax) * (p.1 - ay)) / d;
            let v = ((bx - ax) * (p.1 - ay) - (p.0 - ax) * (by - ay)) / d;
            if u >= 0.0 && v >= 0.0 && u + v <= 1.0 {
                return true;
            }
        }
        k += 9;
    }
    false
}

/// inRing: whether a point lies inside a plan ring (even-odd).
pub fn in_ring(p: (f64, f64), ring: &[(f64, f64)]) -> bool {
    let mut inside = false;
    let n = ring.len();
    let mut j = n.wrapping_sub(1);
    for i in 0..n {
        let a = ring[i];
        let b = ring[j];
        if (a.1 > p.1) != (b.1 > p.1) && p.0 < ((b.0 - a.0) * (p.1 - a.1)) / (b.1 - a.1) + a.0 {
            inside = !inside;
        }
        j = i;
    }
    inside
}

/// ringInside: whether a closed plan ring lies inside an outer one (every corner inside, no edges crossing).
pub fn ring_inside(ring: &[(f64, f64)], outer: &[(f64, f64)]) -> bool {
    if !ring.iter().all(|&p| in_ring(p, outer)) {
        return false;
    }
    let o = |p: (f64, f64), q: (f64, f64), r: (f64, f64)| js::sign((q.0 - p.0) * (r.1 - p.1) - (q.1 - p.1) * (r.0 - p.0));
    let cross = |a: (f64, f64), b: (f64, f64), c: (f64, f64), d: (f64, f64)| o(a, b, c) * o(a, b, d) < 0.0 && o(c, d, a) * o(c, d, b) < 0.0;
    let n = ring.len();
    for i in 0..n {
        for j in 0..outer.len() {
            if cross(ring[i], ring[(i + 1) % n], outer[j], outer[(j + 1) % outer.len()]) {
                return false;
            }
        }
    }
    true
}

/// prismTriangles: a prism between two heights over a plan ring, as a closed triangle soup (top and bottom earcut and facing out).
pub fn prism_triangles(ring: &[(f64, f64)], z0: f64, z1: f64) -> Vec<f64> {
    let area = |a: (f64, f64), b: (f64, f64), c: (f64, f64)| (b.0 - a.0) * (c.1 - a.1) - (c.0 - a.0) * (b.1 - a.1);
    let flat: Vec<f64> = ring.iter().flat_map(|&(x, y)| [x, y]).collect();
    let tri = rodeo_format::earcut::earcut(&flat, &[], 2);
    let at = |p: (f64, f64), z: f64| [p.0, p.1, z];
    let mut out: Vec<f64> = Vec::new();
    let mut k = 0;
    while k + 2 < tri.len() {
        let (a, b, c) = if area(ring[tri[k]], ring[tri[k + 1]], ring[tri[k + 2]]) > 0.0 {
            (tri[k], tri[k + 1], tri[k + 2])
        } else {
            (tri[k], tri[k + 2], tri[k + 1])
        };
        for p in [at(ring[a], z1), at(ring[b], z1), at(ring[c], z1), at(ring[a], z0), at(ring[c], z0), at(ring[b], z0)] {
            out.extend_from_slice(&p);
        }
        k += 3;
    }
    let n = ring.len();
    let mut twice = 0.0;
    for k in 0..n {
        twice += ring[k].0 * ring[(k + 1) % n].1 - ring[(k + 1) % n].0 * ring[k].1;
    }
    let ccw: Vec<(f64, f64)> = if twice > 0.0 { ring.to_vec() } else { ring.iter().rev().copied().collect() };
    for k in 0..ccw.len() {
        let p = ccw[k];
        let q = ccw[(k + 1) % ccw.len()];
        for c in [at(p, z0), at(q, z0), at(q, z1), at(p, z0), at(q, z1), at(p, z1)] {
            out.extend_from_slice(&c);
        }
    }
    out
}

/// voidRays: vertical rays through a grid inside a void's outline (shrunk about its middle), and how many hit the body.
pub fn void_rays(bodies: &[Value], ring: &[(f64, f64)], shrink: f64) -> (u64, u64) {
    let n = ring.len() as f64;
    let cx = ring.iter().fold(0.0, |s, p| s + p.0) / n;
    let cy = ring.iter().fold(0.0, |s, p| s + p.1) / n;
    let inset: Vec<(f64, f64)> = ring.iter().map(|p| (cx + (p.0 - cx) * shrink, cy + (p.1 - cy) * shrink)).collect();
    let x0 = inset.iter().fold(f64::INFINITY, |s, p| js::min(s, p.0));
    let x1 = inset.iter().fold(f64::NEG_INFINITY, |s, p| js::max(s, p.0));
    let y0 = inset.iter().fold(f64::INFINITY, |s, p| js::min(s, p.1));
    let y1 = inset.iter().fold(f64::NEG_INFINITY, |s, p| js::max(s, p.1));
    const N: usize = 8;
    let mut pts: Vec<(f64, f64)> = Vec::new();
    for i in 0..N {
        for j in 0..N {
            let p = (x0 + ((i as f64 + 0.5) / N as f64) * (x1 - x0), y0 + ((j as f64 + 0.5) / N as f64) * (y1 - y0));
            if in_ring(p, &inset) {
                pts.push(p);
            }
        }
    }
    if pts.is_empty() {
        pts.push((cx, cy));
    }
    let tris: Vec<f64> = bodies.iter().flat_map(|b| building::triangulate_body(b)).collect();
    let hits = pts.iter().filter(|&&p| covered_in_plan(&tris, p)).count();
    (pts.len() as u64, hits as u64)
}

/// voidOutline: a void's outline in plan, mm, in its host's own frame (its location and turn).
pub fn void_outline(host: &Value, outline: &[Value]) -> Vec<(f64, f64)> {
    // a host with no location is at the origin (voidOutline's `location_feet ?? [0, 0]`)
    let loc = host.get("location_feet");
    let (lx, ly) = if building::nullish(loc) { (0.0, 0.0) } else { (jn(&building::pair_item(loc, 0)), jn(&building::pair_item(loc, 1))) };
    let turn = nz(host.get("rotation_radians"));
    outline
        .iter()
        .map(|p| {
            let (x, y) = (jn(&building::pair_item(p, 0)), jn(&building::pair_item(p, 1)));
            (
                (lx + x * js::cos(turn) - y * js::sin(turn)) * FT,
                (ly + x * js::sin(turn) + y * js::cos(turn)) * FT,
            )
        })
        .collect()
}

pub fn ring_value(ring: &[(f64, f64)]) -> Value {
    Value::Arr(ring.iter().map(|&(x, y)| pt_value(x, y)).collect())
}

pub fn ring_of(v: &Value) -> Vec<(f64, f64)> {
    list(v).iter().map(|p| building::pt_of(p)).collect()
}

/// cutVoids: each VoidOpening with an outline, and what becomes of it. Slabs and bodies are changed in place.
pub fn cut_voids(ents: &[Value], b: &mut Build) -> Vec<VoidRec> {
    let mut out: Vec<VoidRec> = Vec::new();
    for (entity, e) in ents.iter().enumerate() {
        if !matches!(e.get("kind"), Value::Str(s) if s == "VoidOpening") {
            continue;
        }
        let outline = match e.get("outline_feet") {
            Value::Arr(a) if a.len() >= 3 => a.clone(),
            _ => continue,
        };
        let tag = if e.get("tag").is_undefined() || matches!(e.get("tag"), Value::Null) { Value::Str(String::new()) } else { e.get("tag").clone() };
        let mut rec = |outcome: &'static str, rays: u64, hits: u64, removed: Option<f64>, prism: Option<f64>| {
            out.push(VoidRec { entity, tag: tag.clone(), outcome, rays, hits, removed, prism });
        };
        let host_idx = match e.get("host") {
            Value::Num(n) if n.trunc() == *n && *n >= 0.0 => Some(*n as usize),
            _ => None,
        };
        if let Some(h) = host_idx {
            if b.wall_of.contains_key(&key(h)) {
                rec("wall", 0, 0, None, None);
                continue;
            }
        }
        let host = host_idx.and_then(|h| ents.get(h));
        let host_ok = host.is_some_and(|h| truthy(h.get("location_feet")));
        let Some(host) = host.filter(|_| host_ok) else {
            rec("no host", 0, 0, None, None);
            continue;
        };
        let ring = void_outline(host, &outline);
        let host_key = host_idx.map(key);
        if let Some(&s) = host_key.and_then(|k| b.slab_of.get(&k)) {
            let slab_outline = ring_of(b.slabs[s].get("outline").unwrap_or(&Value::Undefined));
            if !ring_inside(&ring, &slab_outline) {
                rec("outside", 0, 0, None, None);
                continue;
            }
            let holes: Vec<Vec<(f64, f64)>> = match b.slabs[s].get("holes") {
                Some(h) => list(h).iter().map(ring_of).collect(),
                None => Vec::new(),
            };
            // two holes in one slab that overlap are not a hole each
            if holes.iter().any(|h| ring.iter().any(|&p| in_ring(p, h)) || h.iter().any(|&p| in_ring(p, &ring))) {
                rec("failed", 0, 0, None, None);
                continue;
            }
            let mut all: Vec<Value> = holes.iter().map(|h| ring_value(h)).collect();
            all.push(ring_value(&ring));
            b.slabs[s].put("holes", Value::Arr(all));
            rec("slab", 0, 0, None, None);
            continue;
        }
        let Some(&o) = host_key.and_then(|k| b.object_of.get(&k)) else {
            rec("no host", 0, 0, None, None);
            continue;
        };
        let bodies = list(b.objects[o].get("bodies").unwrap_or(&Value::Undefined));
        if bodies.iter().any(|bd| truthy(bd.get("box"))) {
            rec("box", 0, 0, None, None);
            continue;
        }
        let Some((x0, y0, x1, y1)) = building::plan_box(&bodies) else {
            rec("outside", 0, 0, None, None);
            continue;
        };
        let (rays, hits) = void_rays(&bodies, &ring, VOID_INSET);
        // the reader cuts the openings out of the bodies it draws, one hanging off the body's edge too
        if hits > 0 && !ring.iter().all(|p| p.0 >= x0 - 1.0 && p.0 <= x1 + 1.0 && p.1 >= y0 - 1.0 && p.1 <= y1 + 1.0) {
            rec("outside", 0, 0, None, None);
            continue;
        }
        // a body already open under the outline (Revit's saved mesh has the hole) or open in part is not cut at all
        if hits == 0 {
            rec("already open", rays, hits, None, None);
            continue;
        }
        if (hits as f64) < rays as f64 {
            rec("part open", rays, hits, None, None);
            continue;
        }
        let zs: Vec<f64> = bodies.iter().flat_map(|bd| faces_of_body(bd).into_iter().flat_map(|f| f.into_iter().skip(2).step_by(3)).collect::<Vec<f64>>()).collect();
        let zmin = zs.iter().fold(f64::INFINITY, |s, &z| js::min(s, z));
        let zmax = zs.iter().fold(f64::NEG_INFINITY, |s, &z| js::max(s, z));
        let cutter = prism_triangles(&ring, zmin - VOID_MARGIN, zmax + VOID_MARGIN);
        let next = building::subtract_from(&bodies, &cutter, b.csg_max);
        let prism = openings::signed_volume(&cutter).abs();
        let Some(next) = next else {
            rec("failed", rays, hits, None, Some(prism));
            continue;
        };
        // what the cut takes out must be a part of the prism, and more than nothing
        let before: Vec<f64> = bodies.iter().flat_map(|bd| building::triangulate_body(bd)).collect();
        let after: Vec<f64> = next.iter().flat_map(|bd| building::triangulate_body(bd)).collect();
        let removed = openings::signed_volume(&before) - openings::signed_volume(&after);
        if !(removed > 0.0) {
            rec("outside", rays, hits, Some(removed), Some(prism));
            continue;
        }
        if removed > prism * 1.001 + 1.0 {
            rec("failed", rays, hits, Some(removed), Some(prism));
            continue;
        }
        b.objects[o].put("bodies", Value::Arr(next));
        rec("body", rays, hits, Some(removed), Some(prism));
    }
    out
}
