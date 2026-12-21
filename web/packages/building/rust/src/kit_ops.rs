//! kit.ts's rings, holes, heights and solids, step for step (the same float operations in the same order as the
//! TypeScript): the helpers a building kind's builder calls, and the operations module 35 exposes so kit.ts routes
//! through them. The faces, rings and points cross as flat Float64Arrays: a face is its length and its coordinates
//! (lens and coords), a ring is x y pairs, a sloped ring is x y bottom top quadruples.
//!
//! Ops (module 35, op / 100 = 35): 3501 prism, 3502 slopedPrism, 3503 swept, 3504 turned, 3505 volume, 3506 boundsOf,
//! 3507 pathLength, 3508 centroid, 3509 offsetRing, 3510 cleanRing, 3511 ringArea. kit.ts's earcut for a polygon
//! with holes is rodeo_format::earcut (the same triangles, in the same order).

use crate::kit::{swept_flat, turned_about, Face, P, P3};
use rodeo_format::{Obj, Value};
use rodeo_format::js;

/// A ring's corner with the bottom and the top height there (kit.ts's bottom(p) and top(p)).
#[derive(Clone, Copy, Debug)]
pub struct HP {
    pub p: P,
    pub b: f64,
    pub t: f64,
}

fn dist(a: P, b: P) -> f64 {
    js::hypot(&[b.x - a.x, b.y - a.y])
}

/** kit.ts's ringArea: half the shoelace sum, positive counter-clockwise. */
pub fn ring_area(ring: &[P]) -> f64 {
    let mut a = 0.0;
    for i in 0..ring.len() {
        let (p, q) = (ring[i], ring[(i + 1) % ring.len()]);
        a += p.x * q.y - q.x * p.y;
    }
    a / 2.0
}

fn ring_area_h(ring: &[HP]) -> f64 {
    let mut a = 0.0;
    for i in 0..ring.len() {
        let (p, q) = (ring[i].p, ring[(i + 1) % ring.len()].p);
        a += p.x * q.y - q.x * p.y;
    }
    a / 2.0
}

/** kit.ts's cleanRing with tolerance `tol`: no point repeated or closer than `tol` to the one before, nor to the first. */
pub fn clean_ring_tol(ring: &[P], tol: f64) -> Vec<P> {
    let mut out: Vec<P> = Vec::new();
    for &p in ring {
        if out.is_empty() || dist(out[out.len() - 1], p) > tol {
            out.push(p);
        }
    }
    while out.len() > 1 && dist(out[0], out[out.len() - 1]) <= tol {
        out.pop();
    }
    out
}

fn clean_h(ring: &[HP]) -> Vec<HP> {
    let tol = 0.01;
    let mut out: Vec<HP> = Vec::new();
    for &h in ring {
        if out.is_empty() || dist(out[out.len() - 1].p, h.p) > tol {
            out.push(h);
        }
    }
    while out.len() > 1 && dist(out[0].p, out[out.len() - 1].p) <= tol {
        out.pop();
    }
    out
}

/** kit.ts's ccw: the ring running counter-clockwise (a copy). */
pub fn ccw(ring: &[P]) -> Vec<P> {
    if ring_area(ring) < 0.0 {
        ring.iter().rev().copied().collect()
    } else {
        ring.to_vec()
    }
}

fn ccw_h(ring: &[HP]) -> Vec<HP> {
    if ring_area_h(ring) < 0.0 {
        ring.iter().rev().copied().collect()
    } else {
        ring.to_vec()
    }
}

fn cw_h(ring: &[HP]) -> Vec<HP> {
    if ring_area_h(ring) > 0.0 {
        ring.iter().rev().copied().collect()
    } else {
        ring.to_vec()
    }
}

/** kit.ts's unit: the unit vector from a to b ((1, 0) when they are the same point). */
pub fn unit(a: P, b: P) -> P {
    let d = dist(a, b);
    if d > 1e-9 {
        P { x: (b.x - a.x) / d, y: (b.y - a.y) / d }
    } else {
        P { x: 1.0, y: 0.0 }
    }
}

/** kit.ts's cappedWithHoles: the caps of a prism over a ring with holes, as earcut's triangles; `z` the height of a corner. */
fn capped_with_holes(outer: &[HP], holes: &[Vec<HP>], z: &dyn Fn(HP) -> f64, up: bool) -> Vec<Face> {
    let mut all: Vec<HP> = outer.to_vec();
    let mut starts: Vec<usize> = Vec::new();
    let mut at = outer.len();
    for h in holes {
        starts.push(at);
        all.extend(h.iter().copied());
        at += h.len();
    }
    let flat: Vec<f64> = all.iter().flat_map(|h| [h.p.x, h.p.y]).collect();
    let tri = rodeo_format::earcut::earcut(&flat, &starts, 2);
    let mut out: Vec<Face> = Vec::new();
    let mut i = 0;
    while i + 2 < tri.len() {
        let (a, b, c) = (all[tri[i]], all[tri[i + 1]], all[tri[i + 2]]);
        i += 3;
        let turn = (b.p.x - a.p.x) * (c.p.y - a.p.y) - (b.p.y - a.p.y) * (c.p.x - a.p.x);
        if turn.abs() < 1e-9 {
            continue;
        }
        let order = if (turn > 0.0) == up { [a, b, c] } else { [a, c, b] };
        out.push(order.iter().flat_map(|h| [h.p.x, h.p.y, z(*h)]).collect());
    }
    out
}

/** kit.ts's slopedPrism: the solid over `ring` between the heights each corner carries, `holes` cut right through. */
pub fn sloped_prism_h(ring: &[HP], holes: &[Vec<HP>]) -> Vec<Face> {
    let outer = ccw_h(&clean_h(ring));
    if outer.len() < 3 {
        return Vec::new();
    }
    let inner: Vec<Vec<HP>> = holes.iter().map(|h| cw_h(&clean_h(h))).filter(|h| h.len() >= 3).collect();
    let mut faces: Vec<Face> = Vec::new();
    for r in std::iter::once(&outer).chain(inner.iter()) {
        let n = r.len();
        for i in 0..n {
            let (a, b) = (r[i], r[(i + 1) % n]);
            let mut side: Vec<f64> = vec![a.p.x, a.p.y, a.b, b.p.x, b.p.y, b.b, b.p.x, b.p.y, b.t, a.p.x, a.p.y, a.t];
            let (ha, hb) = (a.t - a.b, b.t - b.b);
            // a side with no height at one end is a triangle
            if ha.abs() < 1e-9 {
                side.drain(9..12);
            } else if hb.abs() < 1e-9 {
                side.drain(6..9);
            }
            if side.len() >= 9 && (ha.abs() > 1e-9 || hb.abs() > 1e-9) {
                faces.push(side);
            }
        }
    }
    if !inner.is_empty() {
        faces.extend(capped_with_holes(&outer, &inner, &|h| h.t, true));
        faces.extend(capped_with_holes(&outer, &inner, &|h| h.b, false));
    } else {
        faces.push(outer.iter().flat_map(|h| [h.p.x, h.p.y, h.t]).collect());
        faces.push(outer.iter().rev().flat_map(|h| [h.p.x, h.p.y, h.b]).collect());
    }
    faces
}

/** kit.ts's prism: the solid over `ring` from z0 up to z1 (the lower at the bottom), `holes` cut right through. */
pub fn prism(ring: &[P], z0: f64, z1: f64, holes: &[Vec<P>]) -> Vec<Face> {
    let (lo, hi) = (js::min(z0, z1), js::max(z0, z1));
    let ring_h: Vec<HP> = ring.iter().map(|&p| HP { p, b: lo, t: hi }).collect();
    let holes_h: Vec<Vec<HP>> = holes.iter().map(|h| h.iter().map(|&p| HP { p, b: lo, t: hi }).collect()).collect();
    sloped_prism_h(&ring_h, &holes_h)
}

/** kit.ts's volume: the volume the faces close, mm³ (positive when the faces face out). */
pub fn volume(faces: &[Face]) -> f64 {
    let mut v = 0.0;
    for f in faces {
        let mut i = 3;
        while i + 5 < f.len() {
            let (a, b, c) = (&f[0..3], &f[i..i + 3], &f[i + 3..i + 6]);
            v += a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
            i += 3;
        }
    }
    v / 6.0
}

/** kit.ts's boundsOf: the box round the faces as (min, max), or None with none. */
pub fn bounds_of(faces: &[Face]) -> Option<([f64; 3], [f64; 3])> {
    let mut min = [f64::INFINITY; 3];
    let mut max = [f64::NEG_INFINITY; 3];
    for f in faces {
        for (i, &v) in f.iter().enumerate() {
            min[i % 3] = js::min(min[i % 3], v);
            max[i % 3] = js::max(max[i % 3], v);
        }
    }
    if min[0].is_finite() {
        Some((min, max))
    } else {
        None
    }
}

/** kit.ts's pathLength: the length along the points, and back to the first point when closed. */
pub fn path_length(points: &[P], closed: bool) -> f64 {
    let mut d = 0.0;
    for i in 0..points.len().saturating_sub(1) {
        d += dist(points[i], points[i + 1]);
    }
    if closed && points.len() > 1 {
        d + dist(points[points.len() - 1], points[0])
    } else {
        d
    }
}

/** kit.ts's centroid: a ring's centre of area (its corners' mean when it has no area). */
pub fn centroid(ring: &[P]) -> P {
    let a = ring_area(ring);
    if a.abs() < 1e-9 {
        let mut sum = P { x: 0.0, y: 0.0 };
        for &p in ring {
            sum = P { x: sum.x + p.x, y: sum.y + p.y };
        }
        let k = 1.0 / js::max(1.0, ring.len() as f64);
        return P { x: sum.x * k, y: sum.y * k };
    }
    let (mut cx, mut cy) = (0.0, 0.0);
    for i in 0..ring.len() {
        let (p, q) = (ring[i], ring[(i + 1) % ring.len()]);
        let k = p.x * q.y - q.x * p.y;
        cx += (p.x + q.x) * k;
        cy += (p.y + q.y) * k;
    }
    P { x: cx / (6.0 * a), y: cy / (6.0 * a) }
}

/** kit.ts's offsetRing: a ring moved out by `d` (in by a negative d), its corners mitred. */
pub fn offset_ring(ring: &[P], d: f64) -> Vec<P> {
    let r = ccw(&clean_ring_tol(ring, 0.01));
    let n = r.len();
    if n < 3 || d == 0.0 {
        return r;
    }
    (0..n)
        .map(|i| {
            let (p, prev, next) = (r[i], r[(i + n - 1) % n], r[(i + 1) % n]);
            let u = unit(prev, p);
            let v = unit(p, next);
            // outward of a counter-clockwise ring is the right of travel
            let (nu, nv) = (P { x: u.y, y: -u.x }, P { x: v.y, y: -v.x });
            let m = P { x: nu.x + nv.x, y: nu.y + nv.y };
            let len = js::hypot(&[m.x, m.y]);
            if len < 1e-6 {
                return P { x: p.x + nu.x * d, y: p.y + nu.y * d };
            }
            let k = d / js::max(0.2, (m.x * nu.x + m.y * nu.y) / len);
            P { x: p.x + m.x * (k / len), y: p.y + m.y * (k / len) }
        })
        .collect()
}

fn xy(flat: &[f64]) -> Vec<P> {
    flat.chunks_exact(2).map(|c| P { x: c[0], y: c[1] }).collect()
}

fn flat_xy(pts: &[P]) -> Vec<f64> {
    pts.iter().flat_map(|p| [p.x, p.y]).collect()
}

fn heighted(flat: &[f64]) -> Vec<HP> {
    flat.chunks_exact(4).map(|c| HP { p: P { x: c[0], y: c[1] }, b: c[2], t: c[3] }).collect()
}

/** Faces from the wire's lengths and coordinates (a face's corners one after another). */
fn faces_from(lens: &[f64], coords: &[f64]) -> Result<Vec<Face>, String> {
    let mut out = Vec::with_capacity(lens.len());
    let mut at = 0usize;
    for &l in lens {
        let n = l as usize;
        if at + n > coords.len() {
            return Err("the faces' coordinates run out".to_string());
        }
        out.push(coords[at..at + n].to_vec());
        at += n;
    }
    Ok(out)
}

/** Faces as the wire gives them: each face's length, then every coordinate. */
fn faces_value(faces: &[Face]) -> Value {
    let lens: Vec<f64> = faces.iter().map(|f| f.len() as f64).collect();
    let coords: Vec<f64> = faces.iter().flat_map(|f| f.iter().copied()).collect();
    Value::from(Obj::new().set("lens", Value::Nums(lens)).set("coords", Value::F64s(coords)))
}

fn nums_at(input: &Value, i: usize) -> Result<Vec<f64>, String> {
    input.at(i).nums().ok_or_else(|| format!("argument {i} is not a list of numbers"))
}

/// Splits flat points into the holes, by each hole's count of points.
fn split<T: Copy>(flat: &[T], lens: &[f64]) -> Result<Vec<Vec<T>>, String> {
    let mut out = Vec::with_capacity(lens.len());
    let mut at = 0usize;
    for &l in lens {
        let n = l as usize;
        if at + n > flat.len() {
            return Err("the holes' points run out".to_string());
        }
        out.push(flat[at..at + n].to_vec());
        at += n;
    }
    Ok(out)
}

/// The fast lane (lib.rs `fast`), swept (op 3) on numbers only: the path's point count, its x y z, the section's corner
/// count, then its across up pairs. The answer: the face count, each face's corner count, then every coordinate (the
/// faces as swept gives them). false for another op or an input that is not that shape.
pub fn fast(own: u32, input: &[f64], out: &mut Vec<f64>) -> bool {
    if own != 3 {
        return false;
    }
    let Some(&np) = input.first() else { return false };
    if !(np >= 0.0 && np.fract() == 0.0) || input.len() < 2 + 3 * np as usize {
        return false;
    }
    let np = np as usize;
    let mc = input[1 + 3 * np];
    if !(mc >= 0.0 && mc.fract() == 0.0) || input.len() != 2 + 3 * np + 2 * mc as usize {
        return false;
    }
    let path: Vec<P3> = input[1..1 + 3 * np].chunks_exact(3).map(|c| [c[0], c[1], c[2]]).collect();
    let section: Vec<(f64, f64)> = input[2 + 3 * np..].chunks_exact(2).map(|c| (c[0], c[1])).collect();
    let (mut lens, mut coords) = (Vec::new(), Vec::new());
    swept_flat(&path, &section, &mut lens, &mut coords);
    out.push(lens.len() as f64);
    out.extend_from_slice(&lens);
    out.extend_from_slice(&coords);
    true
}

/// kit.ts's kit solids and rings, one operation each (module 35).
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // prism(head [z0, z1], ring x y, holeLens, holes x y)
        1 => {
            let head = nums_at(input, 0)?;
            let ring = xy(&nums_at(input, 1)?);
            let holes = split(&xy(&nums_at(input, 3)?), &nums_at(input, 2)?)?;
            Ok(faces_value(&prism(&ring, head[0], head[1], &holes)))
        }
        // slopedPrism(ring x y bottom top, holeLens, holes x y bottom top); the arguments count from 0 here
        2 => {
            let ring = heighted(&nums_at(input, 0)?);
            let holes: Vec<Vec<HP>> = split(&heighted(&nums_at(input, 2)?), &nums_at(input, 1)?)?;
            Ok(faces_value(&sloped_prism_h(&ring, &holes)))
        }
        // swept(path x y z, section across up)
        3 => {
            let path: Vec<P3> = nums_at(input, 0)?.chunks_exact(3).map(|c| [c[0], c[1], c[2]]).collect();
            let section: Vec<(f64, f64)> = nums_at(input, 1)?.chunks_exact(2).map(|c| (c[0], c[1])).collect();
            let (mut lens, mut coords) = (Vec::new(), Vec::new());
            swept_flat(&path, &section, &mut lens, &mut coords);
            Ok(Value::from(Obj::new().set("lens", Value::Nums(lens)).set("coords", Value::F64s(coords))))
        }
        // turned(faces: lens, coords; [deg, about x, about y])
        4 => {
            let faces = faces_from(&nums_at(input, 0)?, &nums_at(input, 1)?)?;
            let a = nums_at(input, 2)?;
            Ok(faces_value(&turned_about(&faces, a[0], P { x: a[1], y: a[2] })))
        }
        // volume(faces: lens, coords)
        5 => {
            let faces = faces_from(&nums_at(input, 0)?, &nums_at(input, 1)?)?;
            Ok(Value::Num(volume(&faces)))
        }
        // boundsOf(faces: lens, coords): min x y z then max x y z, or nothing with no faces
        6 => {
            let faces = faces_from(&nums_at(input, 0)?, &nums_at(input, 1)?)?;
            Ok(Value::Nums(match bounds_of(&faces) {
                Some((min, max)) => vec![min[0], min[1], min[2], max[0], max[1], max[2]],
                None => Vec::new(),
            }))
        }
        // pathLength(points x y, [closed])
        7 => {
            let pts = xy(&nums_at(input, 0)?);
            Ok(Value::Num(path_length(&pts, nums_at(input, 1)?[0] != 0.0)))
        }
        // centroid(ring x y): x, y
        8 => {
            let c = centroid(&xy(&nums_at(input, 0)?));
            Ok(Value::Nums(vec![c.x, c.y]))
        }
        // offsetRing(ring x y, [d]): x y
        9 => {
            let d = nums_at(input, 1)?[0];
            Ok(Value::Nums(flat_xy(&offset_ring(&xy(&nums_at(input, 0)?), d))))
        }
        // cleanRing(ring x y, [tol]): x y
        10 => {
            let tol = nums_at(input, 1)?[0];
            Ok(Value::Nums(flat_xy(&clean_ring_tol(&xy(&nums_at(input, 0)?), tol))))
        }
        // ringArea(ring x y)
        11 => Ok(Value::Num(ring_area(&xy(&nums_at(input, 0)?)))),
        _ => Err(format!("no operation {own}")),
    }
}
