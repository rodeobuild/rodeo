//! @rodeo.build/rhino's mesh faces, held flat (read.ts's meshFaces, through rhinoMeshFaces.ts's meshFacesTs, op 80), and
//! the import prints' pieces (rhinoTrip.ts's printFacesTs, op 74), step for step as the TypeScript does them. A mesh's
//! corners are looked up, validated, mirrored and given their places in one call: the faces come in as four indices a
//! face (a triangle repeats its third corner as its fourth), the vertices as one list of coordinates, and the answer is
//! one list of corners with where each face starts. meshPieces is vwx's (packages/vwx/rust/src/edit_sweep.rs), copied
//! here because a crate of this package can't depend on vwx's crate; the two are checked against the same TypeScript.

use crate::walk::nums;
use rodeo_format::earcut::earcut;
use rodeo_format::{js, Obj, Value};

/// edit.ts's MAX_FACE_CORNERS
const MAX_FACE_CORNERS: usize = 10;
const INF: f64 = f64::INFINITY;

/// A list of vertex coordinates (x, y, z a vertex) as numbers, from either typed array.
fn coords_of(v: &Value) -> Vec<f64> {
    match v {
        Value::F32s(x) => x.iter().map(|&c| c as f64).collect(),
        Value::F64s(x) => x.clone(),
        _ => Vec::new(),
    }
}

/// A list of numbers from any of the typed arrays a caller sends, or a plain list (walk.rs's nums reads only the float ones).
fn numbers(v: &Value) -> Vec<f64> {
    match v {
        Value::U32s(x) => x.iter().map(|&a| a as f64).collect(),
        Value::I32s(x) => x.iter().map(|&a| a as f64).collect(),
        Value::F32s(x) => x.iter().map(|&a| a as f64).collect(),
        other => nums(other),
    }
}

/// A list of face indices (Int32Array), or none.
fn indices_of(v: &Value) -> &[i32] {
    match v {
        Value::I32s(x) => x,
        _ => &[],
    }
}

/// The number of distinct values among the first `k` of `c` (JavaScript's new Set(c).size).
fn distinct(c: &[i32]) -> usize {
    (0..c.len()).filter(|&a| !c[..a].contains(&c[a])).count()
}

/// op 80, meshFaces: input [vertices (F32s or F64s, x y z a vertex), faces (I32s, four a face), mirror (bool),
/// uv (F32s or F64s, u v a vertex, or null), uvw (the texture's transform, a 4 x 4 of which the first eight are used, or null)].
/// Output: xyz (F64s, the kept faces' corners x y z, mirrored when asked), starts (U32s: where each kept face starts in
/// xyz, one more at the end), uvs (F64s, u v a corner in the same order, or null) and bad (the faces left out).
pub fn mesh_faces_value(input: &Value) -> Value {
    let pos = coords_of(input.at(0));
    let idx = indices_of(input.at(1));
    let mirror = matches!(input.at(2), Value::Bool(true));
    let uv: Option<Vec<f64>> = match input.at(3) {
        Value::F32s(x) => Some(x.iter().map(|&c| c as f64).collect()),
        Value::F64s(x) => Some(x.clone()),
        _ => None,
    };
    let uvw = nums(input.at(4));
    // the texture's transform: a 4 x 4 (sixteen numbers) of which the first two rows make the places
    let uvw = (uvw.len() >= 8).then_some(uvw);
    let n = pos.len() / 3;
    let places = match (&uv, &uvw) {
        (Some(u), Some(w)) if u.len() >= 2 * n => Some((u, w)),
        _ => None,
    };
    let mut xyz: Vec<f64> = Vec::with_capacity(idx.len() / 4 * 9);
    let mut uvs: Vec<f64> = Vec::new();
    let mut starts: Vec<u32> = Vec::new();
    let mut bad = 0usize;
    for q in idx.chunks_exact(4) {
        // a triangle is a quad whose last two corners are the same
        let k = if q[2] == q[3] { 3 } else { 4 };
        let c = &q[..k];
        // each corner a vertex of the mesh, and at least three different ones
        if !c.iter().all(|&i| i >= 0 && (i as usize) < n) || distinct(c) < 3 {
            bad += 1;
            continue;
        }
        starts.push(xyz.len() as u32);
        for j in 0..k {
            let i = (if mirror { c[k - 1 - j] } else { c[j] }) as usize;
            xyz.extend_from_slice(&pos[3 * i..3 * i + 3]);
            if let Some((u, w)) = places {
                let (s, t) = (u[2 * i], u[2 * i + 1]);
                uvs.push(w[0] * s + w[1] * t + w[3]);
                uvs.push(w[4] * s + w[5] * t + w[7]);
            }
        }
    }
    starts.push(xyz.len() as u32);
    Obj::new()
        .set("xyz", Value::F64s(xyz))
        .set("starts", Value::U32s(starts))
        .set("uvs", if places.is_some() { Value::F64s(uvs) } else { Value::Null })
        .set("bad", bad as f64)
        .into()
}

/// op 74, the import prints' faces: input [corners (F64s, x y z a corner, the groups' faces one after another), starts
/// (U32s: where each face starts, one more at the end), groups (U32s: the faces in each group, in order), mm (f64)].
/// Each face is scaled by mm and cut into the pieces a mesh object holds (mesh_pieces); each piece is rounded to single
/// precision, and the answer per group is its reach (x0, y0, z0, x1, y1, z1) and its area, as seven numbers.
pub fn faces_print_value(input: &Value) -> Value {
    let xyz = numbers(input.at(0));
    let starts = numbers(input.at(1));
    let groups = numbers(input.at(2));
    let mm = input.at(3).as_f64().unwrap_or(f64::NAN);
    let mut out = Vec::with_capacity(groups.len());
    let mut face = 0usize;
    for g in groups {
        let mut b = [INF, INF, INF, -INF, -INF, -INF];
        let mut area = 0.0;
        for _ in 0..(g.max(0.0) as usize) {
            let (s, e) = (starts[face] as usize, starts[face + 1] as usize);
            face += 1;
            let scaled: Vec<f64> = xyz[s..e].iter().map(|&v| v * mm).collect();
            for piece in mesh_pieces(&scaled) {
                let c: Vec<f64> = piece.iter().map(|&v| (v as f32) as f64).collect();
                // JavaScript's loops: each corner of the fan's points (i + 2 < length), then each fan triangle after the first
                let mut i = 0;
                while i + 2 < c.len() {
                    b[0] = js::min(b[0], c[i]);
                    b[1] = js::min(b[1], c[i + 1]);
                    b[2] = js::min(b[2], c[i + 2]);
                    b[3] = js::max(b[3], c[i]);
                    b[4] = js::max(b[4], c[i + 1]);
                    b[5] = js::max(b[5], c[i + 2]);
                    i += 3;
                }
                let mut i = 3;
                while i + 5 < c.len() {
                    area += tri_area(&c, 0, i, i + 3);
                    i += 3;
                }
            }
        }
        out.push(Value::Nums(vec![b[0], b[1], b[2], b[3], b[4], b[5], area]));
    }
    Value::Arr(out)
}

/// triangleArea: the triangle whose corners start at a, b and c in `v`, half its parallelogram.
fn tri_area(v: &[f64], a: usize, b: usize, c: usize) -> f64 {
    let at = |i: usize| v.get(i).copied().unwrap_or(f64::NAN);
    let ux = at(b) - at(a);
    let uy = at(b + 1) - at(a + 1);
    let uz = at(b + 2) - at(a + 2);
    let wx = at(c) - at(a);
    let wy = at(c + 1) - at(a + 1);
    let wz = at(c + 2) - at(a + 2);
    js::hypot3(uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx) / 2.0
}

type V3 = [f64; 3];

fn has_area(t: &[f64]) -> bool {
    let u = [t[3] - t[0], t[4] - t[1], t[5] - t[2]];
    let v = [t[6] - t[0], t[7] - t[1], t[8] - t[2]];
    js::hypot3(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) > 0.0
}

/// meshPieces (vwx's edit.ts, its own check): a face (flat xyz triples) as the pieces a mesh object holds: itself (or
/// fans of MAX_FACE_CORNERS corners) when convex, else its triangles, a bow tie as both its triangles.
pub fn mesh_pieces(face: &[f64]) -> Vec<Vec<f64>> {
    let n = face.len() / 3;
    if n < 3 {
        return Vec::new();
    }
    let at = |i: usize| -> V3 {
        let k = 3 * (i % n);
        [face[k], face[k + 1], face[k + 2]]
    };
    let flat = |pts: &[V3]| -> Vec<f64> { pts.iter().flat_map(|p| p.iter().copied()).collect() };
    // the face's normal (Newell's method)
    let mut nrm = [0.0f64; 3];
    for i in 0..n {
        let (a, b) = (at(i), at(i + 1));
        nrm[0] += (a[1] - b[1]) * (a[2] + b[2]);
        nrm[1] += (a[2] - b[2]) * (a[0] + b[0]);
        nrm[2] += (a[0] - b[0]) * (a[1] + b[1]);
    }
    let len = js::hypot3(nrm[0], nrm[1], nrm[2]);
    if !(len > 0.0) {
        // a quad twisted evenly, its two lobes cancelling out, faces no one way: its 0-1-2, 0-2-3 split, as Rhino draws it
        return if n == 4 {
            [flat(&[at(0), at(1), at(2)]), flat(&[at(0), at(2), at(3)])].into_iter().filter(|t| has_area(t)).collect()
        } else {
            Vec::new()
        };
    }
    let turn = |a: V3, b: V3, c: V3| -> f64 {
        let u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
        let v = [c[0] - b[0], c[1] - b[1], c[2] - b[2]];
        let t = (u[1] * v[2] - u[2] * v[1]) * nrm[0] + (u[2] * v[0] - u[0] * v[2]) * nrm[1] + (u[0] * v[1] - u[1] * v[0]) * nrm[2];
        t / (len * js::max(js::hypot3(u[0], u[1], u[2]) * js::hypot3(v[0], v[1], v[2]), 1e-300))
    };
    let convex = (0..n).all(|i| turn(at(i), at(i + 1), at(i + 2)) >= -1e-9);
    if convex {
        let mut out = Vec::new();
        let mut s = 1;
        while s < n - 1 {
            let e = (s + MAX_FACE_CORNERS - 2).min(n - 1);
            let mut piece = flat(&[at(0)]);
            for i in s..=e {
                piece.extend(flat(&[at(i)]));
            }
            out.push(piece);
            s = e;
        }
        return out;
    }
    // flattened along the normal's largest part
    let absn = nrm.map(f64::abs);
    let biggest = js::max_of(&absn);
    let drop = absn.iter().position(|&v| v == biggest).map_or(-1isize, |p| p as isize);
    let mut flat2: Vec<f64> = Vec::with_capacity(2 * n);
    for i in 0..n {
        for (k, &c) in at(i).iter().enumerate() {
            if k as isize != drop {
                flat2.push(c);
            }
        }
    }
    let tris = earcut(&flat2, &[], 2);
    // a bow tie: both triangles, each as wound as the quad is
    if n == 4 && tris.len() < 6 {
        return vec![flat(&[at(0), at(1), at(2)]), flat(&[at(0), at(2), at(3)])];
    }
    let mut out = Vec::new();
    let mut t = 0;
    while t + 2 < tris.len() {
        let (a, b, c) = (at(tris[t]), at(tris[t + 1]), at(tris[t + 2]));
        out.push(if turn(a, b, c) >= 0.0 { flat(&[a, b, c]) } else { flat(&[a, c, b]) });
        t += 3;
    }
    out
}
