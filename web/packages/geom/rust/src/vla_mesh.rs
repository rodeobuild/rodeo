//! The CAD plug-in VLA object model's solid meshes (objects.ts: ADDSPHERE, ADDCYLINDER, ADDCONE), in Rust. Module 65.
//!   6501 sphereFaces(cx, cy, cz, r, k): the sphere as 8 rings of 16 quads, each quad's corners de-duplicated (a face of
//!        three or more corners is kept), the corners in drawing millimetres (times k). Output: a list of faces, each a
//!        flat list of corners (x y z).
//!   6502 cylinderFaces(bx, by, bz, r, h, cone, k): a cylinder (or a cone with its apex at height h) standing on its base
//!        centre, 24 sides; sides as quads, caps as triangles. Output as 6501.
//! The same operations in the same order as objects.ts, so the values are the same to the bit (js::hypot3 for the
//! three-argument Math.hypot, js::cos and js::sin for the trigonometry).

use rodeo_format::js;
use rodeo_format::Value;

type V3 = [f64; 3];

const TAU: f64 = 2.0 * std::f64::consts::PI;

fn num(v: &Value) -> Result<f64, String> {
    v.as_f64().ok_or_else(|| "a number".to_string())
}

/// toMm: a point in the LISP unit as drawing millimetres (the unit's factor k on each coordinate).
fn to_mm(p: V3, k: f64) -> V3 {
    [p[0] * k, p[1] * k, p[2] * k]
}

/// dedupe(pts): the corners with each one that repeats the last (and the last that repeats the first) left out.
fn dedupe(pts: &[V3]) -> Vec<V3> {
    let mut out: Vec<V3> = Vec::new();
    for p in pts {
        if let Some(last) = out.last() {
            if js::hypot3(last[0] - p[0], last[1] - p[1], last[2] - p[2]) < 1e-9 {
                continue;
            }
        }
        out.push(*p);
    }
    if out.len() > 1 {
        let f = out[0];
        let l = out[out.len() - 1];
        if js::hypot3(f[0] - l[0], f[1] - l[1], f[2] - l[2]) < 1e-9 {
            out.pop();
        }
    }
    out
}

fn flat(corners: &[V3]) -> Vec<f64> {
    corners.iter().flat_map(|p| *p).collect()
}

/// The sphere's faces (ADDSPHERE: 8 rings, 16 segments).
pub fn sphere_faces(c: V3, r: f64, k: f64) -> Vec<Vec<f64>> {
    const RINGS: usize = 8;
    const SEGS: usize = 16;
    let p = |i: usize, j: usize| -> V3 {
        let lat = -std::f64::consts::PI / 2.0 + (std::f64::consts::PI * (i as f64)) / (RINGS as f64);
        let lon = (TAU * (j as f64)) / (SEGS as f64);
        to_mm(
            [c[0] + r * js::cos(lat) * js::cos(lon), c[1] + r * js::cos(lat) * js::sin(lon), c[2] + r * js::sin(lat)],
            k,
        )
    };
    let mut faces: Vec<Vec<f64>> = Vec::new();
    for i in 0..RINGS {
        for j in 0..SEGS {
            let f = dedupe(&[p(i, j), p(i, j + 1), p(i + 1, j + 1), p(i + 1, j)]);
            if f.len() >= 3 {
                faces.push(flat(&f));
            }
        }
    }
    faces
}

/// The faces of a cylinder (or a cone, with its apex at height h) standing on its base centre.
pub fn cylinder_faces(base: V3, r: f64, h: f64, cone: bool, k: f64) -> Vec<Vec<f64>> {
    const N: usize = 24;
    let ring = |z: f64| -> Vec<V3> {
        (0..N)
            .map(|j| {
                let t = (TAU * (j as f64)) / (N as f64);
                to_mm([base[0] + r * js::cos(t), base[1] + r * js::sin(t), base[2] + z], k)
            })
            .collect()
    };
    let bottom = ring(0.0);
    let mut faces: Vec<Vec<f64>> = Vec::new();
    let centre0 = to_mm(base, k);
    let apex = to_mm([base[0], base[1], base[2] + h], k);
    if cone {
        for j in 0..N {
            faces.push(flat(&[bottom[j], bottom[(j + 1) % N], apex]));
        }
    } else {
        let top = ring(h);
        let centre1 = to_mm([base[0], base[1], base[2] + h], k);
        for j in 0..N {
            let kk = (j + 1) % N;
            faces.push(flat(&[bottom[j], bottom[kk], top[kk], top[j]]));
            faces.push(flat(&[centre1, top[j], top[kk]]));
        }
    }
    for j in 0..N {
        faces.push(flat(&[centre0, bottom[(j + 1) % N], bottom[j]]));
    }
    faces
}

fn faces_value(faces: Vec<Vec<f64>>) -> Value {
    Value::Arr(faces.into_iter().map(Value::Nums).collect())
}

pub fn call(own: u32, input: Value) -> Result<Value, String> {
    match own {
        1 => {
            let c: V3 = [num(input.at(0))?, num(input.at(1))?, num(input.at(2))?];
            Ok(faces_value(sphere_faces(c, num(input.at(3))?, num(input.at(4))?)))
        }
        2 => {
            let b: V3 = [num(input.at(0))?, num(input.at(1))?, num(input.at(2))?];
            let cone = matches!(input.at(5), Value::Bool(true));
            Ok(faces_value(cylinder_faces(b, num(input.at(3))?, num(input.at(4))?, cone, num(input.at(6))?)))
        }
        _ => Err(format!("no operation 65{:02} in vla mesh", own)),
    }
}
