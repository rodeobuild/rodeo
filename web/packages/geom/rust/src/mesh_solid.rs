//! meshSolid.ts in Rust (module 7, ops 751 to 752; the analysis module's ops 51 to 99 come here through analysis.rs's
//! call): solidOf (the surface area, and where the faces close round a volume, the volume, the centre and the second
//! moments) and massProperties (the mass and the moments at a density or a specific gravity). Each port runs the
//! TypeScript's operations in the same order, so its values are the same to the bit. The welding and the edge map are
//! keyed the way the TypeScript keys them (a rounded position's number, -0 and NaN as one key), and the faces are
//! walked in the same order, which decides which faces are turned.

use rodeo_format::{js, Key, Value};
use std::collections::HashMap;

/// how far the faces' outward areas may fail to cancel, as a share of their area, and still count as closed (OPEN_SHARE)
const OPEN_SHARE: f64 = 1e-3;

/// a rounded coordinate as a map key: `${Math.round(v)}` keys -0 as 0 and every NaN alike
fn key_part(v: f64) -> u64 {
    let r = js::round(v);
    if r.is_nan() {
        f64::NAN.to_bits()
    } else if r == 0.0 {
        0
    } else {
        r.to_bits()
    }
}

/// the faces as corner numbers into one list of points, corners closer than rounding welded (weld): each point's
/// position less the first point's, the first point being the first corner of the first mesh with a face
fn weld(meshes: &[&[f32]], first: &[f32]) -> (Vec<f64>, Vec<usize>) {
    let mut far = 0.0f64;
    for t in meshes {
        for &v in t.iter() {
            far = js::max(far, (v as f64).abs());
        }
    }
    // a 32-bit float is good to about 1 part in 8 million
    let step = js::max(1e-3, far * 2.5e-7);
    let mut ids: HashMap<[u64; 3], usize> = HashMap::new();
    let mut pts: Vec<f64> = Vec::new();
    let mut tris: Vec<usize> = Vec::new();
    let mut id = |x: f64, y: f64, z: f64, pts: &mut Vec<f64>| -> usize {
        let key = [key_part(js::round(x / step)), key_part(js::round(y / step)), key_part(js::round(z / step))];
        if let Some(&n) = ids.get(&key) {
            return n;
        }
        let n = pts.len() / 3;
        ids.insert(key, n);
        pts.push(x - first[0] as f64);
        pts.push(y - first[1] as f64);
        pts.push(z - first[2] as f64);
        n
    };
    for t in meshes {
        let mut i = 0;
        while i + 8 < t.len() {
            let a = id(t[i] as f64, t[i + 1] as f64, t[i + 2] as f64, &mut pts);
            let b = id(t[i + 3] as f64, t[i + 4] as f64, t[i + 5] as f64, &mut pts);
            let c = id(t[i + 6] as f64, t[i + 7] as f64, t[i + 8] as f64, &mut pts);
            if a != b && b != c && c != a {
                tris.push(a);
                tris.push(b);
                tris.push(c);
            }
            i += 9;
        }
    }
    (pts, tris)
}

/// the key of an edge between two corners (orient's `min * count + max`, as the TypeScript computes it)
fn edge_key(u: usize, v: usize, count: f64) -> u64 {
    let (lo, hi) = if u < v { (u, v) } else { (v, u) };
    (lo as f64 * count + hi as f64).to_bits()
}

/// which faces to turn over so each run of faces joined edge to edge is wound one way (orient): each face's run from
/// 0, whether it is turned, and how many runs there are
fn orient(tris: &[usize], count: f64) -> (Vec<i32>, Vec<u8>, usize) {
    let n = tris.len() / 3;
    // each edge's faces: the face's number, doubled, plus 1 when it runs from the lower corner to the higher
    let mut edges: HashMap<u64, Vec<usize>> = HashMap::new();
    for f in 0..n {
        for k in 0..3 {
            let (u, v) = (tris[3 * f + k], tris[3 * f + (k + 1) % 3]);
            let entry = 2 * f + usize::from(u < v);
            edges.entry(edge_key(u, v, count)).or_default().push(entry);
        }
    }
    let mut run = vec![-1i32; n];
    let mut turned = vec![0u8; n];
    let mut runs = 0usize;
    for start in 0..n {
        if run[start] >= 0 {
            continue;
        }
        run[start] = runs as i32;
        // the TypeScript's queue pops from its end
        let mut queue = vec![start];
        while let Some(f) = queue.pop() {
            for k in 0..3 {
                let (u, v) = (tris[3 * f + k], tris[3 * f + (k + 1) % 3]);
                let list = &edges[&edge_key(u, v, count)];
                // only an edge two faces share says which way round the other goes
                if list.len() != 2 {
                    continue;
                }
                let other = if list[0] >> 1 == f { list[1] } else { list[0] };
                let g = other >> 1;
                if run[g] >= 0 {
                    continue;
                }
                let up = u8::from(u < v) ^ turned[f];
                // g must run along the edge the other way
                turned[g] = (other & 1) as u8 ^ (up ^ 1);
                run[g] = runs as i32;
                queue.push(g);
            }
        }
        runs += 1;
    }
    (run, turned, runs)
}

/// one run's sums: twice the area, the normals' sum, six times the volume, the volume-weighted corner sums, and 120
/// times the second moments about the first point
#[derive(Clone, Copy, Default)]
struct Sums {
    area2: f64,
    nx: f64,
    ny: f64,
    nz: f64,
    v6: f64,
    cx: f64,
    cy: f64,
    cz: f64,
    xx: f64,
    yy: f64,
    zz: f64,
    xy: f64,
    yz: f64,
    zx: f64,
}

fn num_obj(pairs: &[(&'static str, f64)]) -> Value {
    Value::Obj(pairs.iter().map(|&(k, v)| (Key::from(k), Value::Num(v))).collect())
}

/// solidOf: the solid's area and, where the faces close, its volume, centre and inertia (solidOfTs's answer, or null)
fn solid_of(meshes: &[&[f32]]) -> Value {
    let first_mesh = match meshes.iter().find(|m| m.len() >= 9) {
        Some(m) => *m,
        None => return Value::Null,
    };
    let (pts, tris) = weld(meshes, first_mesh);
    if tris.is_empty() {
        return Value::Null;
    }
    let (run, turned, runs) = orient(&tris, (pts.len() / 3) as f64);
    let mut sums = vec![Sums::default(); runs];
    for f in 0..tris.len() / 3 {
        let s = &mut sums[run[f] as usize];
        // a face turned over runs b, a, c
        let (i, j) = if turned[f] != 0 { (3 * tris[3 * f + 1], 3 * tris[3 * f]) } else { (3 * tris[3 * f], 3 * tris[3 * f + 1]) };
        let l = 3 * tris[3 * f + 2];
        let (ax, ay, az) = (pts[i], pts[i + 1], pts[i + 2]);
        let (bx, by, bz) = (pts[j], pts[j + 1], pts[j + 2]);
        let (qx, qy, qz) = (pts[l], pts[l + 1], pts[l + 2]);
        // the face's normal, twice its area long
        let (ex, ey, ez) = (bx - ax, by - ay, bz - az);
        let (fx, fy, fz) = (qx - ax, qy - ay, qz - az);
        let (kx, ky, kz) = (ey * fz - ez * fy, ez * fx - ex * fz, ex * fy - ey * fx);
        s.area2 += js::hypot3(kx, ky, kz);
        s.nx += kx;
        s.ny += ky;
        s.nz += kz;
        // six times the signed volume of the tetrahedron from the first point to the face
        let v = ax * (by * qz - bz * qy) - ay * (bx * qz - bz * qx) + az * (bx * qy - by * qx);
        s.v6 += v;
        let (sx, sy, sz) = (ax + bx + qx, ay + by + qy, az + bz + qz);
        s.cx += v * sx;
        s.cy += v * sy;
        s.cz += v * sz;
        s.xx += v * (ax * ax + bx * bx + qx * qx + sx * sx);
        s.yy += v * (ay * ay + by * by + qy * qy + sy * sy);
        s.zz += v * (az * az + bz * bz + qz * qz + sz * sz);
        s.xy += v * (ax * ay + bx * by + qx * qy + sx * sy);
        s.yz += v * (ay * az + by * bz + qy * qz + sy * sz);
        s.zx += v * (az * ax + bz * bx + qz * qx + sz * sx);
    }
    let (mut area2, mut v6, mut cx, mut cy, mut cz) = (0.0f64, 0.0f64, 0.0f64, 0.0f64, 0.0f64);
    // second moments in the TypeScript's key order: xx, yy, zz, xy, yz, zx
    let mut second = [0.0f64; 6];
    let mut closed = true;
    for s in &sums {
        area2 += s.area2;
        if js::hypot3(s.nx, s.ny, s.nz) > OPEN_SHARE * s.area2 || s.v6 == 0.0 {
            closed = false;
        }
        // a run wound inwards comes out negative
        let sign = js::sign(s.v6);
        v6 += sign * s.v6;
        cx += sign * s.cx;
        cy += sign * s.cy;
        cz += sign * s.cz;
        for (k, m) in [s.xx, s.yy, s.zz, s.xy, s.yz, s.zx].into_iter().enumerate() {
            second[k] += (sign * m) / 120.0;
        }
    }
    if area2 == 0.0 {
        return Value::Null;
    }
    if !closed {
        return Value::Obj(vec![
            (Key::from("area"), Value::Num(area2 / 2.0)),
            (Key::from("volume"), Value::Null),
            (Key::from("center"), Value::Null),
            (Key::from("inertia"), Value::Null),
        ]);
    }
    let volume = v6 / 6.0;
    // the centre from the first point, and the moments moved to it
    let (x, y, z) = (cx / (4.0 * v6), cy / (4.0 * v6), cz / (4.0 * v6));
    let xx = second[0] - volume * x * x;
    let yy = second[1] - volume * y * y;
    let zz = second[2] - volume * z * z;
    let (f0, f1, f2) = (first_mesh[0] as f64, first_mesh[1] as f64, first_mesh[2] as f64);
    Value::Obj(vec![
        (Key::from("area"), Value::Num(area2 / 2.0)),
        (Key::from("volume"), Value::Num(volume)),
        (Key::from("center"), num_obj(&[("x", f0 + x), ("y", f1 + y), ("z", f2 + z)])),
        (
            Key::from("inertia"),
            num_obj(&[
                ("xx", yy + zz),
                ("yy", xx + zz),
                ("zz", xx + yy),
                ("xy", second[3] - volume * x * y),
                ("yz", second[4] - volume * y * z),
                ("zx", second[5] - volume * z * x),
            ]),
        ),
    ])
}

/// massProperties: the mass, weight and moments at a density (or a specific gravity, by = 1) in the english (0) or
/// metric (1) system (massProperties in meshSolid.ts)
fn mass_properties(volume: f64, inertia: [f64; 3], english: bool, gravity: bool, value: f64) -> Value {
    let water = if english { 62.428 / 1728.0 } else { 1000.0 };
    let density = if gravity { value * water } else { value };
    let (l3, l5) = if english { (js::pow(25.4, 3.0), js::pow(25.4, 5.0)) } else { (1e9, 1e15) };
    let mass = (density * volume) / l3;
    let weight = if english { mass } else { mass * 9.80665 };
    num_obj(&[
        ("density", density),
        ("mass", mass),
        ("weight", weight),
        ("xx", (density * inertia[0]) / l5),
        ("yy", (density * inertia[1]) / l5),
        ("zz", (density * inertia[2]) / l5),
    ])
}

/// the triangles of each mesh, as Float32Arrays
fn read_meshes(v: &Value) -> Result<Vec<&[f32]>, String> {
    match v {
        Value::Arr(items) => items
            .iter()
            .map(|m| match m {
                Value::F32s(f) => Ok(f.as_slice()),
                _ => Err("each mesh's triangles must be a Float32Array".to_string()),
            })
            .collect(),
        _ => Err("the meshes must be a list".into()),
    }
}

/// The module's operations of this file: 751 solidOf, 752 massProperties.
pub fn call(own: u32, input: Value) -> Result<Value, String> {
    match own {
        51 => {
            // 751 solidOf(meshes' triangles)
            let meshes = read_meshes(input.at(0))?;
            Ok(solid_of(&meshes))
        }
        52 => {
            // 752 massProperties(volume, [xx, yy, zz, xy, yz, zx], english flag, gravity flag, value)
            let volume = input.at(0).as_f64().ok_or("the volume is a number")?;
            let inertia = input.at(1).nums().ok_or("the inertia is a list")?;
            if inertia.len() != 6 {
                return Err("the inertia is six numbers".into());
            }
            let english = input.at(2).as_f64().ok_or("the system is a number")? == 0.0;
            let gravity = input.at(3).as_f64().ok_or("the basis is a number")? != 0.0;
            let value = input.at(4).as_f64().ok_or("the value is a number")?;
            Ok(mass_properties(volume, [inertia[0], inertia[1], inertia[2]], english, gravity, value))
        }
        _ => Err(format!("no operation {own} in mesh solids")),
    }
}
