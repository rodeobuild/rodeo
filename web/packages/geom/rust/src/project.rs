//! projectShapes.ts in Rust (module 13, ops 1306 to 1310): the loops of the 3D Modeling set's Project tool that run
//! over a mesh's triangles or points, and the pieces around them that the csg calls need. The csg booleans (intersect,
//! subtract, union, trim), healed and ringSlab stay in TypeScript between these steps, and each op is one call for the
//! whole job. Each port runs the TypeScript's operations in the same order with the same float operations, so its
//! values are the same to the bit (Math.hypot is js::hypot3, Math.min, Math.max and Math.abs their JavaScript
//! semantics). Lists cross as flat numbers with their lengths, rebuilt into arrays in TypeScript.
//!
//! Ops: 1306 endsMeet(flat triangles, first, last, normal): whether the line through each end meets the mesh, as 1 or 0.
//! 1307 connectedParts(flat triangles): the pieces that share no corner, as [count, lengths..., coordinates...].
//! 1308 ribScan(flat triangles, flat ring, u, v, way): [far, count, the facing triangles' nine numbers each...].
//! 1309 columns(flat facing triangles, origin, way, far, subtracting): the prism under each facing triangle, 72 numbers each.
//! 1310 prismRange(flat triangles, origin, normal): the lowest and highest distance of a mesh's points along normal.

use crate::solid::stitched;
use rodeo_format::js;
use rodeo_format::Value;
use std::collections::HashMap;

type V3 = [f64; 3];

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
/// length(a): Math.hypot(a0, a1, a2)
fn length(a: V3) -> f64 {
    js::hypot3(a[0], a[1], a[2])
}
/// unit(a): a scaled to length 1, or none when it has no length (the TypeScript's `n ? ... : [0, 0, 0]`)
fn unit(a: V3) -> V3 {
    let n = length(a);
    if n == 0.0 || n.is_nan() {
        [0.0, 0.0, 0.0]
    } else {
        scale(a, 1.0 / n)
    }
}

/// The corner at flat index `i` of a list of triangles' numbers
fn corner(flat: &[f64], i: usize) -> V3 {
    [flat[i], flat[i + 1], flat[i + 2]]
}

/// pointsOf: every three numbers as a point, for i + 2 < length
fn points_of(flat: &[f64]) -> Vec<V3> {
    let mut out = Vec::with_capacity(flat.len() / 3);
    let mut i = 0;
    while i + 2 < flat.len() {
        out.push(corner(flat, i));
        i += 3;
    }
    out
}

/// acrossOf: two ways across a normal
fn across_of(normal: V3) -> (V3, V3) {
    let other = if normal[2].abs() < 0.9 { [0.0, 0.0, 1.0] } else { [1.0, 0.0, 0.0] };
    let u = unit(cross(normal, other));
    (u, cross(normal, u))
}

/// lineMeets: whether the line through `p` along `normal` meets the mesh.
fn line_meets(p: V3, normal: V3, tris: &[f64]) -> bool {
    let (u, v) = across_of(normal);
    let at = |q: V3| -> (f64, f64) { (dot(sub(q, p), u), dot(sub(q, p), v)) };
    let mut i = 0;
    while i + 8 < tris.len() {
        let a = at(corner(tris, i));
        let b = at(corner(tris, i + 3));
        let c = at(corner(tris, i + 6));
        i += 9;
        let area = (b.0 - a.0) * (c.1 - a.1) - (b.1 - a.1) * (c.0 - a.0);
        if area.abs() < 1e-9 {
            continue;
        }
        let s = (a.1 * c.0 - a.0 * c.1) / area;
        let t = (b.1 * a.0 - b.0 * a.1) / area;
        if s >= 0.0 && t >= 0.0 && s + t <= 1.0 {
            return true;
        }
    }
    false
}

/// find, as connectedParts' TypeScript: the root of i, with its path compressed (the roots do not depend on that)
fn find(parent: &mut [usize], i: usize) -> usize {
    let mut r = i;
    while parent[r] != r {
        r = parent[r];
    }
    let mut j = i;
    while parent[j] != r {
        let next = parent[j];
        parent[j] = r;
        j = next;
    }
    r
}

/// connectedParts: the mesh's corners welded, then grouped by triangle connection; the pieces in the order their
/// first triangle appears, each holding its triangles' corners in order.
fn connected_parts(flat: &[f64]) -> Result<Vec<Vec<f64>>, String> {
    let (_tol, points, triangles) = stitched(flat)?;
    let mut parent: Vec<usize> = (0..points.len()).collect();
    for t in &triangles {
        let r1 = find(&mut parent, t[1]);
        let r0 = find(&mut parent, t[0]);
        parent[r1] = r0;
        let r2 = find(&mut parent, t[2]);
        let r0 = find(&mut parent, t[0]);
        parent[r2] = r0;
    }
    let mut index: HashMap<usize, usize> = HashMap::new();
    let mut parts: Vec<Vec<f64>> = Vec::new();
    for t in &triangles {
        let r = find(&mut parent, t[0]);
        let k = match index.get(&r) {
            Some(&k) => k,
            None => {
                parts.push(Vec::new());
                index.insert(r, parts.len() - 1);
                parts.len() - 1
            }
        };
        for &v in t {
            parts[k].extend_from_slice(&points[v]);
        }
    }
    Ok(parts)
}

/// The prism under a triangle (triangleColumn): its low side at `near` of each corner's height, its high side at `far`.
fn triangle_column(t: [V3; 3], origin: V3, way: V3, subtracting: bool, far: f64, out: &mut Vec<f64>) {
    let place = |p: V3, at: f64| add(p, scale(way, at - dot(sub(p, origin), way)));
    let low: [V3; 3] = [0, 1, 2].map(|k| {
        let height = dot(sub(t[k], origin), way);
        place(t[k], if subtracting { height } else { 0.0 })
    });
    let high: [V3; 3] = [0, 1, 2].map(|k| place(t[k], far));
    for p in [low[0], low[2], low[1], high[0], high[1], high[2]] {
        out.extend_from_slice(&p);
    }
    for k in 0..3 {
        let j = (k + 1) % 3;
        for p in [low[k], low[j], high[j], low[k], high[j], high[k]] {
            out.extend_from_slice(&p);
        }
    }
}

/// ribScan: the far reach of the mesh along `way` (raw, before the margin), and the triangles facing the profile that
/// lie in its band and ahead of it. Nothing facing when the mesh is not ahead of the profile (far <= 0).
fn rib_scan(tris: &[f64], ring: &[V3], u: V3, v: V3, way: V3) -> Result<(f64, Vec<[V3; 3]>), String> {
    let origin = *ring.first().ok_or("an empty ring")?;
    let mut far = f64::NEG_INFINITY;
    for p in points_of(tris) {
        far = js::max(far, dot(sub(p, origin), way));
    }
    if far <= 0.0 {
        return Ok((far, Vec::new()));
    }
    let mut lo = [f64::INFINITY, f64::INFINITY];
    let mut hi = [f64::NEG_INFINITY, f64::NEG_INFINITY];
    for p in ring {
        let q = [dot(sub(*p, origin), u), dot(sub(*p, origin), v)];
        for k in 0..2 {
            lo[k] = js::min(lo[k], q[k]);
            hi[k] = js::max(hi[k], q[k]);
        }
    }
    let mut facing: Vec<[V3; 3]> = Vec::new();
    let mut i = 0;
    while i + 8 < tris.len() {
        let t = [corner(tris, i), corner(tris, i + 3), corner(tris, i + 6)];
        i += 9;
        // back at the profile, ahead of it, and over it
        if dot(cross(sub(t[1], t[0]), sub(t[2], t[0])), way) >= -1e-6 {
            continue;
        }
        if t.iter().all(|p| dot(sub(*p, origin), way) <= 0.0) {
            continue;
        }
        let across: [[f64; 2]; 3] = [0, 1, 2].map(|k| [dot(sub(t[k], origin), u), dot(sub(t[k], origin), v)]);
        if across.iter().all(|q| q[0] < lo[0]) || across.iter().all(|q| q[0] > hi[0]) || across.iter().all(|q| q[1] < lo[1]) || across.iter().all(|q| q[1] > hi[1]) {
            continue;
        }
        facing.push(t);
    }
    Ok((far, facing))
}

/// The module's operations of this file (see the header).
pub fn call(own: u32, input: Value) -> Result<Value, String> {
    match own {
        6 => {
            // 1306 endsMeet(flat triangles, first, last, normal)
            let tris = floats(input.at(0))?;
            let e = floats(input.at(1))?;
            if e.len() != 9 {
                return Err("first, last and normal are nine numbers".into());
            }
            let (first, last, normal) = (corner(&e, 0), corner(&e, 3), corner(&e, 6));
            let a = line_meets(first, normal, &tris);
            let b = line_meets(last, normal, &tris);
            Ok(Value::Nums(vec![a as u8 as f64, b as u8 as f64]))
        }
        7 => {
            // 1307 connectedParts(flat triangles)
            let parts = connected_parts(&floats(input.at(0))?)?;
            let mut out = Vec::with_capacity(1 + parts.len() + parts.iter().map(|p| p.len()).sum::<usize>());
            out.push(parts.len() as f64);
            for p in &parts {
                out.push(p.len() as f64);
            }
            for p in &parts {
                out.extend_from_slice(p);
            }
            Ok(Value::Nums(out))
        }
        8 => {
            // 1308 ribScan(flat triangles, flat ring, u, v, way)
            let tris = floats(input.at(0))?;
            let ring_flat = floats(input.at(1))?;
            let uvw = floats(input.at(2))?;
            if ring_flat.len() % 3 != 0 || ring_flat.is_empty() {
                return Err("the ring is points, at least one".into());
            }
            if uvw.len() != 9 {
                return Err("u, v and way are nine numbers".into());
            }
            let ring = points_of(&ring_flat);
            let (far, facing) = rib_scan(&tris, &ring, corner(&uvw, 0), corner(&uvw, 3), corner(&uvw, 6))?;
            let mut out = Vec::with_capacity(2 + facing.len() * 9);
            out.push(far);
            out.push(facing.len() as f64);
            for t in &facing {
                for p in t {
                    out.extend_from_slice(p);
                }
            }
            Ok(Value::Nums(out))
        }
        9 => {
            // 1309 columns(flat facing triangles, origin, way, far, subtracting: origin, way, far, flag in 8 numbers)
            let facing = floats(input.at(0))?;
            let p = floats(input.at(1))?;
            if facing.len() % 9 != 0 {
                return Err("the facing triangles come in nines".into());
            }
            if p.len() != 8 {
                return Err("origin, way, far and the flag are eight numbers".into());
            }
            let (origin, way, far, subtracting) = (corner(&p, 0), corner(&p, 3), p[6], p[7] != 0.0);
            let mut out = Vec::with_capacity(facing.len() / 9 * 72);
            let mut i = 0;
            while i + 8 < facing.len() {
                triangle_column([corner(&facing, i), corner(&facing, i + 3), corner(&facing, i + 6)], origin, way, subtracting, far, &mut out);
                i += 9;
            }
            Ok(Value::Nums(out))
        }
        10 => {
            // 1310 prismRange(flat triangles, origin, normal)
            let tris = floats(input.at(0))?;
            let p = floats(input.at(1))?;
            if p.len() != 6 {
                return Err("an origin and a normal are six numbers".into());
            }
            let (origin, normal) = (corner(&p, 0), corner(&p, 3));
            let (mut lo, mut hi) = (f64::INFINITY, f64::NEG_INFINITY);
            for q in points_of(&tris) {
                let d = dot(sub(q, origin), normal);
                lo = js::min(lo, d);
                hi = js::max(hi, d);
            }
            Ok(Value::Nums(vec![lo, hi]))
        }
        _ => Err(format!("no operation 13{:02}", own)),
    }
}

fn floats(v: &Value) -> Result<Vec<f64>, String> {
    v.nums().ok_or_else(|| "expected a list of numbers".to_string())
}
