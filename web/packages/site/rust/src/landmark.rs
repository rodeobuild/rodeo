//! landmarkShapes.ts's faces and areas, step for step (the same float operations in the same order, the trigonometry
//! through the engine's own Math functions, so the same values to the bit): op 601 canopyFaces (an ellipsoid's faces), 602
//! trunkFaces (a round post's faces), 603 prismFaces (a slab's top, bottom and sides), 604 bedFace (a flat face over a
//! ring), 605 signedArea (the area inside a ring), 606 perimeter (the length round a ring), 607 absAreas (the absolute
//! signed area of each of many rings, in one call), 608 absAreas read from a room the TypeScript wrote (no copy in the
//! message: its flat rings are in the module's memory already).
//!
//! Faces come back as one flat list of coordinates and one list of how many numbers each face has: `[flat, lengths]`
//! (Float64Array, Uint32Array), not one list per face. The TypeScript rebuilds the number[][] in one loop. Points cross as
//! one flat list of x, y pairs.

use crate::points2;
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;
use std::f64::consts::PI;

/// steps round a canopy or trunk, and up a canopy (landmarkShapes.ts's ROUND and UP)
const ROUND: usize = 16;
const UP: usize = 8;

fn num(v: &Value) -> Result<f64, String> {
    match v.as_f64() {
        Some(x) if x.is_finite() => Ok(x),
        _ => Err(to_typescript("a number is not finite")),
    }
}

/// The faces in one flat list of coordinates, and the count of numbers in each.
#[derive(Default)]
pub struct Faces {
    flat: Vec<f64>,
    lens: Vec<u32>,
}

impl Faces {
    /// One face: its points (x, y, z) in order, written straight into the flat list.
    fn push_face<I: IntoIterator<Item = [f64; 3]>>(&mut self, pts: I) {
        let start = self.flat.len();
        for p in pts {
            self.flat.extend_from_slice(&p);
        }
        self.lens.push((self.flat.len() - start) as u32);
    }

    fn value(self) -> Value {
        Value::Arr(vec![Value::F64s(self.flat), Value::U32s(self.lens)])
    }
}

/// canopyFaces: an ellipsoid's faces, `rx` and `ry` across (turned `turn`), from `z0` up to `z1`, round (`at_x`, `at_y`).
pub fn canopy_faces(at_x: f64, at_y: f64, rx: f64, ry: f64, turn: f64, z0: f64, z1: f64) -> Faces {
    let mut faces = Faces::default();
    if !(rx > 0.0) || !(ry > 0.0) || !(z1 > z0) {
        return faces;
    }
    let c = js::cos(turn);
    let s = js::sin(turn);
    let rz = (z1 - z0) / 2.0;
    let mid = z0 + rz;
    let point = |i: usize, j: usize| -> [f64; 3] {
        let phi = (PI * j as f64) / UP as f64;
        let theta = (2.0 * PI * i as f64) / ROUND as f64;
        let x = rx * js::sin(phi) * js::cos(theta);
        let y = ry * js::sin(phi) * js::sin(theta);
        [at_x + x * c - y * s, at_y + x * s + y * c, mid - rz * js::cos(phi)]
    };
    for j in 0..UP {
        for i in 0..ROUND {
            let a = point(i, j);
            let b = point(i + 1, j);
            let d = point(i + 1, j + 1);
            let e = point(i, j + 1);
            // the poles' rings close on a point: triangles there
            if j == 0 {
                faces.push_face([a, d, e]);
            } else if j == UP - 1 {
                faces.push_face([a, b, d]);
            } else {
                faces.push_face([a, b, d, e]);
            }
        }
    }
    faces
}

/// trunkFaces: a round post's faces, radius `r` at (`at_x`, `at_y`), from `z0` up to `z1`, its ends closed.
pub fn trunk_faces(at_x: f64, at_y: f64, r: f64, z0: f64, z1: f64) -> Faces {
    if !(r > 0.0) || !(z1 > z0) {
        return Faces::default();
    }
    let ring: Vec<[f64; 2]> = (0..ROUND)
        .map(|i| [at_x + r * js::cos((2.0 * PI * i as f64) / ROUND as f64), at_y + r * js::sin((2.0 * PI * i as f64) / ROUND as f64)])
        .collect();
    prism_faces(&ring, z0, z1)
}

/// The ring as it runs anticlockwise (reversed when it does not).
fn anticlockwise(ring: &[[f64; 2]]) -> Vec<[f64; 2]> {
    if signed_area(ring) > 0.0 {
        ring.to_vec()
    } else {
        ring.iter().rev().copied().collect()
    }
}

/// prismFaces: a flat-topped slab's faces over `ring` (either way round) from `z0` up to `z1`: top, bottom, then the sides.
pub fn prism_faces(ring: &[[f64; 2]], z0: f64, z1: f64) -> Faces {
    let mut faces = Faces::default();
    if ring.len() < 3 || !(z1 > z0) {
        return faces;
    }
    let up = anticlockwise(ring);
    faces.push_face(up.iter().map(|p| [p[0], p[1], z1]));
    faces.push_face(up.iter().rev().map(|p| [p[0], p[1], z0]));
    let n = up.len();
    for i in 0..n {
        let p = up[i];
        let q = up[(i + 1) % n];
        faces.push_face([[p[0], p[1], z0], [q[0], q[1], z0], [q[0], q[1], z1], [p[0], p[1], z1]]);
    }
    faces
}

/// bedFace: a flat face over `ring` at `z`, facing up.
pub fn bed_face(ring: &[[f64; 2]], z: f64) -> Faces {
    let mut faces = Faces::default();
    if ring.len() < 3 {
        return faces;
    }
    let up = anticlockwise(ring);
    faces.push_face(up.iter().map(|p| [p[0], p[1], z]));
    faces
}

/// signedArea: the area inside a ring, positive when it runs anticlockwise.
pub fn signed_area(ring: &[[f64; 2]]) -> f64 {
    let mut a = 0.0;
    let n = ring.len();
    for i in 0..n {
        let p = ring[i];
        let q = ring[(i + 1) % n];
        a += p[0] * q[1] - q[0] * p[1];
    }
    a / 2.0
}

/// perimeter: the length round a ring.
pub fn perimeter(ring: &[[f64; 2]]) -> f64 {
    let mut n = 0.0;
    let len = ring.len();
    for i in 0..len {
        let p = ring[i];
        let q = ring[(i + 1) % len];
        n += js::hypot(&[q[0] - p[0], q[1] - p[1]]);
    }
    n
}

/// The absolute signed area of each ring: `input` is the rings' points as one flat list of x, y pairs (the rings one
/// after another) and how many points each ring has. Read in place from the crossed list (no copy of the rings), with
/// signedArea's own order of operations, so the same values.
fn ring_areas(f: &[f64], counts: &[f64]) -> Result<Vec<f64>, String> {
    if f.len() % 2 != 0 {
        return Err("the points come in pairs".into());
    }
    if !f.iter().all(|v| v.is_finite()) {
        return Err(to_typescript("a site point is not finite"));
    }
    ring_areas_checked(f, counts)
}

/// ring_areas on points already known to be finite pairs.
fn ring_areas_checked(f: &[f64], counts: &[f64]) -> Result<Vec<f64>, String> {
    let n = f.len() / 2;
    let mut out = Vec::with_capacity(counts.len());
    let mut at = 0usize;
    for &c in counts {
        if !(c >= 0.0 && c.fract() == 0.0) {
            return Err(to_typescript("a ring's count is not a number of points"));
        }
        let end = at + c as usize;
        if end > n {
            return Err(to_typescript("the counts run past the points"));
        }
        // the corners of this ring, as x, y pairs; the terms in signedArea's order: corner i with corner i + 1, the last
        // with the first
        let ring = &f[2 * at..2 * end];
        let m = end - at;
        let mut a = 0.0;
        if m > 0 {
            for (p, q) in ring.chunks_exact(2).zip(ring.chunks_exact(2).skip(1)) {
                a += p[0] * q[1] - q[0] * p[1];
            }
            let (last, first) = (&ring[2 * (m - 1)..2 * m], &ring[..2]);
            a += last[0] * first[1] - first[0] * last[1];
        }
        out.push((a / 2.0).abs());
        at = end;
    }
    if at != n {
        return Err(to_typescript("the points are not all in a ring"));
    }
    Ok(out)
}

/// absAreas' rings as the module answers them: the points (x, y pairs, the rings one after another) and the count of
/// points each ring has (op 607 reads them from its input).
fn abs_areas(input: &Value) -> Result<Vec<f64>, String> {
    let f = match input.at(0) {
        Value::F64s(f) => f,
        _ => return Err("the points must be a Float64Array".into()),
    };
    let counts = input.at(1).nums().ok_or_else(|| to_typescript("the counts are a list of numbers"))?;
    ring_areas(f, &counts)
}

/// absAreas' flat rings in a room the TypeScript wrote into the module (wasm.room): input [at, points, counts], where the
/// points are `points` f64s from byte `at`, which must be a multiple of 8 (x, y pairs, the rings one after another). The
/// room is read in place, not copied, and not taken over: the TypeScript gives it back after the call.
fn abs_areas_room(input: &Value) -> Result<Vec<f64>, String> {
    let at = input.at(0).as_f64().ok_or_else(|| to_typescript("the room is a number"))? as usize;
    let n = input.at(1).as_f64().ok_or_else(|| to_typescript("the point count is a number"))? as usize;
    let counts = input.at(2).nums().ok_or_else(|| to_typescript("the counts are a list of numbers"))?;
    if n == 0 {
        return ring_areas(&[], &counts);
    }
    if at % 8 != 0 {
        return Err(to_typescript("the room is not aligned to 8 bytes"));
    }
    // SAFETY: the TypeScript wrote n f64s at `at` (inside a room from rodeo_alloc, live until it frees it after this call,
    // 8-byte aligned here) and does not write during the call; they are only read
    let f = unsafe { std::slice::from_raw_parts(at as *const f64, n) };
    ring_areas(f, &counts)
}

fn ring_of(v: &Value) -> Result<Vec<[f64; 2]>, String> {
    points2(v)
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => {
            let [x, y, rx, ry, turn, z0, z1] = [0, 1, 2, 3, 4, 5, 6].map(|i| input.at(i));
            let faces = canopy_faces(num(x)?, num(y)?, num(rx)?, num(ry)?, num(turn)?, num(z0)?, num(z1)?);
            Ok(faces.value())
        }
        2 => {
            let faces = trunk_faces(num(input.at(0))?, num(input.at(1))?, num(input.at(2))?, num(input.at(3))?, num(input.at(4))?);
            Ok(faces.value())
        }
        3 => {
            let ring = ring_of(input.at(0))?;
            Ok(prism_faces(&ring, num(input.at(1))?, num(input.at(2))?).value())
        }
        4 => {
            let ring = ring_of(input.at(0))?;
            Ok(bed_face(&ring, num(input.at(1))?).value())
        }
        5 => Ok(Value::Num(signed_area(&ring_of(input.at(0))?))),
        6 => Ok(Value::Num(perimeter(&ring_of(input.at(0))?))),
        7 => Ok(Value::F64s(abs_areas(input)?)),
        8 => Ok(Value::F64s(abs_areas_room(input)?)),
        _ => Err(format!("no landmark operation {own}")),
    }
}
