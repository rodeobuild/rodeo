//! ../src/maxPrimitives.ts in Rust: 3ds Max's standard primitives built from their parameter blocks, and the Extrude and
//! Bevel lifts of a shape, step for step. Triangles are 9 numbers (three points), as the TypeScript's flat arrays are.

use std::collections::HashMap;
use std::f64::consts::PI;

use rodeo_format::{earcut::earcut, js};

use crate::chunks::{first_chunk, u32_le, Chunk};

pub type Pt = [f64; 3];
pub type Tri = [f64; 9];
/// A parameter block's values by parameter id, each the raw 4 bytes of its last four.
pub type Params = HashMap<i64, [u8; 4]>;

pub const BOX: u64 = 0x10;
pub const SPHERE: u64 = 0x11;
pub const CYLINDER: u64 = 0x12;
pub const TORUS: u64 = 0x20;
pub const TUBE: u64 = 0x7b21;
pub const CONE: u64 = 0xa86c23dd;
pub const PLANE: u64 = 0x77566f65081f1dfc;
pub const EXTRUDE: u64 = 0xa0;
pub const BEVEL: u64 = 0x7f9e00001017;
/// OSM_CLASS_ID: the superclass of object-space modifiers.
pub const MODIFIER_SUPER: u32 = 0x810;

/// The name a message gives a primitive class, when this file builds it.
pub fn primitive_name(id: u64) -> Option<&'static str> {
    match id {
        BOX => Some("Box"),
        SPHERE => Some("Sphere"),
        CYLINDER => Some("Cylinder"),
        TORUS => Some("Torus"),
        TUBE => Some("Tube"),
        CONE => Some("Cone"),
        PLANE => Some("Plane"),
        _ => None,
    }
}

/// A shape's splines (object-space points) and whether each is closed.
#[derive(Clone)]
pub struct Curve {
    pub points: Vec<f64>,
    pub closed: bool,
}

/// primitiveParameters: the parameter block's records by their id (ParamBlock2 records, 0x0002 containers, or the old
/// packed block), each the last four bytes of the record.
pub fn primitive_parameters(block: Option<&Chunk>) -> Params {
    let mut out = Params::new();
    let block = match block {
        Some(b) => b,
        None => return out,
    };
    let tail = |d: &[u8]| -> [u8; 4] {
        let n = d.len();
        [d[n - 4], d[n - 3], d[n - 2], d[n - 1]]
    };
    for c in &block.children {
        let d = c.data;
        if !c.container
            && ((c.kind == 0x000a && d.len() == 15) || (c.kind == 0x000e && d.len() == 19) || (c.kind == 0x100e && d.len() >= 11))
        {
            out.insert(d[0] as i64 | ((d[1] as i64) << 8), tail(d));
        } else if c.container && c.kind == 0x0002 {
            let index = first_chunk(&c.children, 0x0003);
            let value = first_chunk(&c.children, 0x0100).or_else(|| first_chunk(&c.children, 0x0101));
            if let (Some(index), Some(value)) = (index, value) {
                if index.data.len() == 4 && value.data.len() == 4 {
                    out.insert(u32_le(index.data, 0) as i32 as i64, tail(value.data));
                }
            }
        }
    }
    if out.is_empty() {
        for (i, c) in block.children.iter().skip(1).enumerate() {
            if !c.container && c.data.len() == 19 {
                out.insert(i as i64, tail(c.data));
            }
        }
    }
    out
}

/// A float parameter, or the fallback when it is absent or not finite.
fn num(p: &Params, id: i64, fallback: f64) -> f64 {
    match p.get(&id) {
        Some(b) => {
            let v = f32::from_le_bytes(*b) as f64;
            if v.is_finite() {
                v
            } else {
                fallback
            }
        }
        None => fallback,
    }
}

/// An int32 parameter, as the DataView's getInt32 reads it.
fn int32(p: &Params, id: i64) -> Option<i64> {
    p.get(&id).map(|b| i32::from_le_bytes(*b) as i64)
}

/// An int parameter in [min, max], or the fallback.
fn count(p: &Params, id: i64, fallback: i64, min: i64, max: i64) -> i64 {
    match int32(p, id) {
        Some(v) if v >= min && v <= max => v,
        _ => fallback,
    }
}

fn tri(a: Pt, b: Pt, c: Pt) -> Tri {
    [a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]]
}

fn quad(out: &mut Vec<Tri>, a: Pt, b: Pt, c: Pt, d: Pt) {
    out.push(tri(a, b, c));
    out.push(tri(a, c, d));
}

/// A ring of `sides` points of radius r at height z, counter-clockwise from +x.
fn ring(r: f64, z: f64, sides: usize) -> Vec<Pt> {
    (0..sides)
        .map(|i| {
            let a = (i as f64 / sides as f64) * PI * 2.0;
            [r * js::cos(a), r * js::sin(a), z]
        })
        .collect()
}

/// A frustum standing on z = 0: bottom radius r1, top radius r2 (0 for a point), height h, with caps where they have area.
fn frustum(r1: f64, r2: f64, h: f64, sides: usize) -> Vec<Tri> {
    let mut out = Vec::new();
    let lo = ring(r1, 0.0, sides);
    let hi = ring(r2, h, sides);
    for i in 0..sides {
        let j = (i + 1) % sides;
        if r2 > 0.0 && r1 > 0.0 {
            quad(&mut out, lo[i], lo[j], hi[j], hi[i]);
        } else if r1 > 0.0 {
            out.push(tri(lo[i], lo[j], [0.0, 0.0, h]));
        } else if r2 > 0.0 {
            out.push(tri([0.0, 0.0, 0.0], hi[j], hi[i]));
        }
        if r1 > 0.0 {
            out.push(tri([0.0, 0.0, 0.0], lo[j], lo[i]));
        }
        if r2 > 0.0 {
            out.push(tri([0.0, 0.0, h], hi[i], hi[j]));
        }
    }
    out
}

/// A shape built upward, mirrored to build downward when its height is negative (with its faces turned back).
fn orient(tris: Vec<Tri>, h: f64) -> Vec<Tri> {
    if h >= 0.0 {
        return tris;
    }
    tris.into_iter()
        .map(|t| [t[0], t[1], -t[2], t[6], t[7], -t[8], t[3], t[4], -t[5]])
        .collect()
}

/// The triangles of a primitive in its object space, or None when the class is not built here, its parameters were not
/// found, or it has no size (so the caller counts it as left out).
pub fn primitive_mesh(id: u64, p: &Params) -> Option<Vec<Tri>> {
    if p.is_empty() {
        return None;
    }
    let tris = build(id, p)?;
    if !tris.is_empty() && tris.iter().any(|t| t.iter().any(|&v| v != 0.0)) {
        Some(tris)
    } else {
        None
    }
}

fn build(id: u64, p: &Params) -> Option<Vec<Tri>> {
    match id {
        BOX => {
            let l = num(p, 0, 0.0);
            let w = num(p, 1, 0.0);
            let h = num(p, 2, 0.0);
            if l == 0.0 || w == 0.0 {
                return None;
            }
            let x = w / 2.0;
            let y = l / 2.0;
            let v: [Pt; 8] = [
                [-x, -y, 0.0],
                [x, -y, 0.0],
                [x, y, 0.0],
                [-x, y, 0.0],
                [-x, -y, h],
                [x, -y, h],
                [x, y, h],
                [-x, y, h],
            ];
            let faces = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];
            let mut out = Vec::new();
            for f in faces {
                quad(&mut out, v[f[0]], v[f[1]], v[f[2]], v[f[3]]);
            }
            // a negative height turns the box inside out: put its faces back the right way round
            if h < 0.0 {
                out = out.into_iter().map(|t| [t[0], t[1], t[2], t[6], t[7], t[8], t[3], t[4], t[5]]).collect();
            }
            Some(out)
        }
        SPHERE => {
            let r = num(p, 0, 0.0).abs();
            let segs = count(p, 1, 32, 4, 128);
            // parameter 5 (Base To Pivot) stands the sphere on its pivot
            let lift = if int32(p, 5).unwrap_or(0) != 0 { r } else { 0.0 };
            let rows = js::max(2.0, js::round(segs as f64 / 2.0)) as i64;
            let cols = segs;
            let pt = |i: i64, j: i64| -> Pt {
                let t = (i as f64 / rows as f64) * PI;
                let a = (j as f64 / cols as f64) * PI * 2.0;
                [r * js::sin(t) * js::cos(a), r * js::sin(t) * js::sin(a), r * js::cos(t) + lift]
            };
            let mut out = Vec::new();
            for i in 0..rows {
                for j in 0..cols {
                    let a = pt(i, j);
                    let b = pt(i + 1, j);
                    let c = pt(i + 1, j + 1);
                    let d = pt(i, j + 1);
                    if i == 0 {
                        out.push(tri(a, b, c));
                    } else if i == rows - 1 {
                        out.push(tri(a, b, d));
                    } else {
                        quad(&mut out, a, b, c, d);
                    }
                }
            }
            Some(out)
        }
        CYLINDER => {
            let r = num(p, 0, 0.0).abs();
            let h = num(p, 1, 0.0);
            Some(orient(frustum(r, r, h.abs(), count(p, 4, 18, 3, 64) as usize), h))
        }
        CONE => {
            let r1 = num(p, 0, 0.0).abs();
            let r2 = num(p, 1, 0.0).abs();
            let h = num(p, 2, 0.0);
            Some(orient(frustum(r1, r2, h.abs(), count(p, 5, 24, 3, 64) as usize), h))
        }
        TUBE => {
            let r1 = num(p, 0, 0.0).abs();
            let r2 = num(p, 1, 0.0).abs();
            let h = num(p, 2, 0.0);
            let sides = count(p, 5, 18, 3, 64) as usize;
            let outer = js::max(r1, r2);
            let inner = js::min(r1, r2);
            let hh = h.abs();
            let mut out = Vec::new();
            let ob = ring(outer, 0.0, sides);
            let ot = ring(outer, hh, sides);
            let ib = ring(inner, 0.0, sides);
            let it = ring(inner, hh, sides);
            for i in 0..sides {
                let j = (i + 1) % sides;
                quad(&mut out, ob[i], ob[j], ot[j], ot[i]);
                quad(&mut out, ib[j], ib[i], it[i], it[j]);
                quad(&mut out, ot[i], ot[j], it[j], it[i]);
                quad(&mut out, ob[j], ob[i], ib[i], ib[j]);
            }
            Some(orient(out, h))
        }
        TORUS => {
            let big_r = num(p, 0, 0.0).abs();
            let r = num(p, 1, 0.0).abs();
            let segs = count(p, 4, 24, 3, 128);
            let sides = count(p, 5, 12, 3, 64);
            let pt = |i: i64, j: i64| -> Pt {
                let u = (i as f64 / segs as f64) * PI * 2.0;
                let v = (j as f64 / sides as f64) * PI * 2.0;
                let d = big_r + r * js::cos(v);
                [d * js::cos(u), d * js::sin(u), r * js::sin(v)]
            };
            let mut out = Vec::new();
            for i in 0..segs {
                for j in 0..sides {
                    quad(&mut out, pt(i, j), pt(i + 1, j), pt(i + 1, j + 1), pt(i, j + 1));
                }
            }
            Some(out)
        }
        PLANE => {
            let l = num(p, 0, 0.0);
            let w = num(p, 1, 0.0);
            let x = w / 2.0;
            let y = l / 2.0;
            let mut out = Vec::new();
            quad(&mut out, [-x, -y, 0.0], [x, -y, 0.0], [x, y, 0.0], [-x, y, 0.0]);
            Some(out)
        }
        _ => None,
    }
}

/// How far an Extrude or Bevel modifier lifts its shape, and whether it caps the ends.
#[derive(Clone, Copy)]
pub struct Lift {
    pub height: f64,
    pub cap_start: bool,
    pub cap_end: bool,
    pub outlined: bool,
}

/// liftOf: from an Extrude's parameter block (0 amount, 2 cap start, 3 cap end) or a Bevel's (0 and 1 caps, then three
/// levels of height and outline: 10, 11; 12 enables 13 and 14; 15 enables 16 and 17). The outlines are not applied.
pub fn lift_of(id: u64, p: &Params) -> Option<Lift> {
    let flag = |k: i64, d: bool| -> bool {
        if p.contains_key(&k) {
            int32(p, k).unwrap_or(0) != 0
        } else {
            d
        }
    };
    if id == EXTRUDE {
        if !p.contains_key(&0) {
            return None;
        }
        return Some(Lift { height: num(p, 0, 0.0), cap_start: flag(2, true), cap_end: flag(3, true), outlined: false });
    }
    if id == BEVEL {
        if !p.contains_key(&10) {
            return None;
        }
        let mut height = num(p, 10, 0.0);
        let mut outlined = num(p, 9, 0.0) != 0.0 || num(p, 11, 0.0) != 0.0;
        if flag(12, false) {
            height += num(p, 13, 0.0);
            outlined = outlined || num(p, 14, 0.0) != 0.0;
        }
        if flag(15, false) {
            height += num(p, 16, 0.0);
            outlined = outlined || num(p, 17, 0.0) != 0.0;
        }
        return Some(Lift { height, cap_start: flag(0, true), cap_end: flag(1, true), outlined });
    }
    None
}

/// The signed area of a shape's points (x, y, z triples), halved.
fn signed_area(pts: &[f64]) -> f64 {
    let n = pts.len() / 3;
    let mut a = 0.0f64;
    for i in 0..n {
        let j = (i + 1) % n;
        a += pts[i * 3] * pts[j * 3 + 1] - pts[j * 3] * pts[i * 3 + 1];
    }
    a / 2.0
}

/// Whether (x, y) is inside the polygon of `pts` (the even-odd rule).
fn inside(x: f64, y: f64, pts: &[f64]) -> bool {
    let n = pts.len() / 3;
    let mut c = false;
    if n == 0 {
        return c;
    }
    let mut j = n - 1;
    for i in 0..n {
        let xi = pts[i * 3];
        let yi = pts[i * 3 + 1];
        let xj = pts[j * 3];
        let yj = pts[j * 3 + 1];
        if ((yi > y) != (yj > y)) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi {
            c = !c;
        }
        j = i;
    }
    c
}

fn reversed(pts: &[f64]) -> Vec<f64> {
    let mut out = Vec::with_capacity(pts.len());
    for i in (0..pts.len() / 3).rev() {
        out.push(pts[i * 3]);
        out.push(pts[i * 3 + 1]);
        out.push(pts[i * 3 + 2]);
    }
    out
}

/// A shape's splines lifted along z by `height`: walls along every spline, and, where capped, its closed splines filled
/// at both ends, each spline inside an odd number of others a hole in the one around it.
pub fn extrude_curves(curves: &[Curve], height: f64, cap_start: bool, cap_end: bool) -> Vec<Tri> {
    let mut out: Vec<Tri> = Vec::new();
    if height == 0.0 {
        return out;
    }
    let closed_idx: Vec<usize> = (0..curves.len()).filter(|&i| curves[i].closed && curves[i].points.len() >= 9).collect();
    let depth: Vec<usize> = (0..closed_idx.len())
        .map(|i| {
            let c = &curves[closed_idx[i]].points;
            (0..closed_idx.len())
                .filter(|&k| k != i && inside(c[0], c[1], &curves[closed_idx[k]].points))
                .count()
        })
        .collect();
    let oriented: Vec<Vec<f64>> = (0..curves.len())
        .map(|ci| match closed_idx.iter().position(|&x| x == ci) {
            None => curves[ci].points.clone(),
            Some(k) => {
                let ccw = signed_area(&curves[ci].points) > 0.0;
                if ccw == (depth[k] % 2 == 0) {
                    curves[ci].points.clone()
                } else {
                    reversed(&curves[ci].points)
                }
            }
        })
        .collect();
    let up = |p: Pt| -> Pt { [p[0], p[1], p[2] + height] };
    let pt_at = |pts: &[f64], k: usize| -> Pt { [pts[k * 3], pts[k * 3 + 1], pts[k * 3 + 2]] };
    for (ci, c) in curves.iter().enumerate() {
        let pts = &oriented[ci];
        let n = pts.len() / 3;
        let spans = if c.closed { n } else { n.saturating_sub(1) };
        for i in 0..spans {
            let j = (i + 1) % n;
            let a = pt_at(pts, i);
            let b = pt_at(pts, j);
            let a2 = up(a);
            let b2 = up(b);
            out.push(tri(a, b, b2));
            out.push(tri(a, b2, a2));
        }
    }
    if !cap_start && !cap_end {
        return out;
    }
    for (i, &ci) in closed_idx.iter().enumerate() {
        if depth[i] % 2 != 0 {
            continue;
        }
        let c = &curves[ci].points;
        // this outline's holes: the splines one level deeper that sit inside it
        let holes: Vec<usize> = (0..closed_idx.len())
            .filter(|&k| depth[k] == depth[i] + 1 && inside(curves[closed_idx[k]].points[0], curves[closed_idx[k]].points[1], c))
            .collect();
        let mut rings: Vec<&Vec<f64>> = vec![&oriented[ci]];
        for &k in &holes {
            rings.push(&oriented[closed_idx[k]]);
        }
        let mut flat: Vec<f64> = Vec::new();
        let mut all: Vec<f64> = Vec::new();
        let mut hole_at: Vec<usize> = Vec::new();
        for (r, ring) in rings.iter().enumerate() {
            if r > 0 {
                hole_at.push(flat.len() / 2);
            }
            let mut k = 0;
            while k < ring.len() {
                flat.push(ring[k]);
                flat.push(ring[k + 1]);
                all.push(ring[k]);
                all.push(ring[k + 1]);
                all.push(ring[k + 2]);
                k += 3;
            }
        }
        let tri_ix = earcut(&flat, &hole_at, 2);
        let v = |k: usize| -> Pt { [all[k * 3], all[k * 3 + 1], all[k * 3 + 2]] };
        let mut t = 0;
        while t < tri_ix.len() {
            let a = v(tri_ix[t]);
            let b = v(tri_ix[t + 1]);
            let d = v(tri_ix[t + 2]);
            let ccw = (b[0] - a[0]) * (d[1] - a[1]) - (b[1] - a[1]) * (d[0] - a[0]) > 0.0;
            let (p, q, r) = if ccw { (a, b, d) } else { (a, d, b) };
            // the bottom faces down, the top faces up (a negative height swaps them, which the walls follow too)
            if cap_start {
                out.push(tri(p, r, q));
            }
            if cap_end {
                out.push(tri(up(p), up(q), up(r)));
            }
            t += 3;
        }
    }
    out
}
