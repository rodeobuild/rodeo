//! ../../../src/subdivide.ts in Rust: Catmull-Clark subdivision with creases, step for step as the TypeScript
//! (subdivideLevel, subdivideMesh, smoothLevels). Edges are numbered in the order the faces first make them, as the
//! TypeScript's Map keeps them.

use rodeo_format::js;
use std::collections::HashMap;

/// How many faces the smoothed meshes of one file may have: past it, fewer levels, then the cage.
pub const SMOOTH_MAX_FACES: f64 = 300_000.0;

/// The most levels any file's meshes are subdivided.
pub const SMOOTH_MAX_LEVELS: f64 = 3.0;

/// The levels to subdivide a mesh of `sides` sides in all, when `want` are asked for and `room` faces are left.
pub fn smooth_levels(sides: f64, want: f64, room: f64) -> f64 {
    let mut levels = 0.0;
    let mut faces = sides;
    while levels < js::min(want.floor(), SMOOTH_MAX_LEVELS) && faces > 0.0 && faces <= room {
        levels += 1.0;
        faces *= 4.0;
    }
    levels
}

/// A mesh to subdivide. Creases and corners keep their numbers (one may name no point).
#[derive(Clone)]
pub struct Mesh {
    pub points: Vec<[f64; 3]>,
    pub faces: Vec<Vec<usize>>,
    pub creases: Vec<[f64; 3]>,
    pub corners: Vec<[f64; 2]>,
    pub keep_corners: bool,
    pub uvs: Option<Vec<Vec<f64>>>,
    /// for each face, the face of the first mesh it came from; empty before the first level
    pub from: Vec<usize>,
}

/// A sharpness as USD and Alembic write it: 10 is sharp for good.
fn of_ten(s: f64) -> f64 {
    if s >= 10.0 {
        f64::INFINITY
    } else if s > 0.0 {
        s
    } else {
        0.0
    }
}

/// subdivide.ts's sharpRuns: creases and corners as USD and Alembic write them.
pub fn sharp_runs(indices: &[f64], lengths: &[f64], sharpnesses: &[f64], corner_indices: &[f64], corner_sharpnesses: &[f64]) -> (Vec<[f64; 3]>, Vec<[f64; 2]>) {
    let mut creases = Vec::new();
    let edges: f64 = lengths.iter().map(|&l| js::max(0.0, l - 1.0)).sum();
    let per_edge = sharpnesses.len() as f64 == edges && edges != lengths.len() as f64;
    let mut at = 0.0;
    let mut edge = 0usize;
    for (r, &len) in lengths.iter().enumerate() {
        if at >= indices.len() as f64 {
            break;
        }
        let mut k = 1.0;
        while k < len && at + k < indices.len() as f64 {
            let s = of_ten(sharpnesses.get(if per_edge { edge } else { r }).copied().unwrap_or(0.0));
            if s != 0.0 {
                creases.push([js::at(indices, at + k - 1.0).unwrap_or(f64::NAN), js::at(indices, at + k).unwrap_or(f64::NAN), s]);
            }
            k += 1.0;
            edge += 1;
        }
        at += js::max(0.0, len);
    }
    let mut corners = Vec::new();
    for (i, &v) in corner_indices.iter().enumerate() {
        let s = of_ten(corner_sharpnesses.get(i).copied().unwrap_or(0.0));
        if s != 0.0 {
            corners.push([v, s]);
        }
    }
    (creases, corners)
}

struct Edge {
    a: usize,
    b: usize,
    faces: Vec<usize>,
    sharp: f64,
    point: usize,
}

/// One level of subdivision.
pub fn subdivide_level(mesh: &Mesh) -> Mesh {
    let points = &mesh.points;
    let faces = &mesh.faces;
    let n = points.len();
    let nf = n as f64;
    // the TypeScript's number key a * n + b (or b * n + a)
    let key = |a: f64, b: f64| js::map_key(if a < b { a * nf + b } else { b * nf + a });
    let mut edges: Vec<Edge> = Vec::new();
    let mut index: HashMap<u64, usize> = HashMap::new();
    for (fi, f) in faces.iter().enumerate() {
        for i in 0..f.len() {
            let (a, b) = (f[i], f[(i + 1) % f.len()]);
            let ei = *index.entry(key(a as f64, b as f64)).or_insert_with(|| {
                edges.push(Edge { a, b, faces: Vec::new(), sharp: 0.0, point: 0 });
                edges.len() - 1
            });
            edges[ei].faces.push(fi);
        }
    }
    for c in &mesh.creases {
        if let Some(&ei) = index.get(&key(c[0], c[1])) {
            if c[2] > 0.0 {
                edges[ei].sharp = c[2];
            }
        }
    }
    for (ei, e) in edges.iter_mut().enumerate() {
        if e.faces.len() != 2 {
            e.sharp = f64::INFINITY;
        }
        e.point = n + ei;
    }
    let face_base = n + edges.len();
    let mut corner_sharp: HashMap<u64, f64> = HashMap::new();
    for c in &mesh.corners {
        if c[1] > 0.0 {
            corner_sharp.insert(js::map_key(c[0]), c[1]);
        }
    }

    let face_pts: Vec<[f64; 3]> = faces.iter().map(|f| centroid(f, points)).collect();
    let mut around: Vec<Vec<usize>> = vec![Vec::new(); n];
    let mut touching: Vec<Vec<usize>> = vec![Vec::new(); n];
    for (ei, e) in edges.iter().enumerate() {
        around[e.a].push(ei);
        around[e.b].push(ei);
    }
    for (fi, f) in faces.iter().enumerate() {
        for &i in f {
            touching[i].push(fi);
        }
    }

    let mut out: Vec<[f64; 3]> = Vec::with_capacity(n + edges.len() + faces.len());
    for i in 0..n {
        let p = points[i];
        let es = &around[i];
        let vs = corner_sharp.get(&js::map_key(i as f64)).copied().unwrap_or(0.0);
        if es.len() < 2 || (es.len() == 2 && mesh.keep_corners) || vs >= 1.0 {
            out.push(p);
            continue;
        }
        let mut now: Vec<usize> = Vec::new();
        let mut next: Vec<usize> = Vec::new();
        let mut passing = 0.0;
        let mut weight = 0.0;
        for &ei in es {
            let sharp = edges[ei].sharp;
            if sharp > 0.0 {
                now.push(ei);
            }
            if sharp > 1.0 {
                next.push(ei);
            } else if sharp > 0.0 {
                passing += 1.0;
                weight += sharp;
            }
        }
        let place = |sharp: &[usize]| -> [f64; 3] {
            if sharp.len() > 2 {
                return p;
            }
            if sharp.len() == 2 {
                let (e0, e1) = (&edges[sharp[0]], &edges[sharp[1]]);
                let q = points[if e0.a == i { e0.b } else { e0.a }];
                let r = points[if e1.a == i { e1.b } else { e1.a }];
                return [0, 1, 2].map(|k| (6.0 * p[k] + q[k] + r[k]) / 8.0);
            }
            let k = es.len() as f64;
            let f = centroid(&touching[i], &face_pts);
            let mut r = [0.0f64; 3];
            for &ei in es {
                let a = points[edges[ei].a];
                let b = points[edges[ei].b];
                for c in 0..3 {
                    r[c] += (a[c] + b[c]) / 2.0;
                }
            }
            [0, 1, 2].map(|c| (f[c] + 2.0 * (r[c] / k) + (k - 3.0) * p[c]) / k)
        };
        let mut at = place(&now);
        if passing > 0.0 && now.len().min(3) != next.len().min(3) && (now.len() >= 2 || next.len() >= 2) {
            at = lerp(place(&next), at, js::min(1.0, weight / passing));
        }
        out.push(if vs > 0.0 { lerp(at, p, vs) } else { at });
    }
    for e in &edges {
        let a = points[e.a];
        let b = points[e.b];
        let mid = [0, 1, 2].map(|k| (a[k] + b[k]) / 2.0);
        if e.sharp >= 1.0 {
            out.push(mid);
            continue;
        }
        let c = face_pts[e.faces[0]];
        let d = face_pts[e.faces[1]];
        let smooth = [0, 1, 2].map(|k| (a[k] + b[k] + c[k] + d[k]) / 4.0);
        out.push(if e.sharp > 0.0 { lerp(smooth, mid, e.sharp) } else { smooth });
    }
    out.extend(face_pts.iter().copied());

    let mut quads: Vec<Vec<usize>> = Vec::new();
    let mut came: Vec<usize> = Vec::new();
    let mut uvs: Option<Vec<Vec<f64>>> = mesh.uvs.as_ref().map(|_| Vec::new());
    for (fi, f) in faces.iter().enumerate() {
        let m = f.len();
        let uv = mesh.uvs.as_ref().map(|all| &all[fi]);
        let (mut u, mut v) = (0.0, 0.0);
        if let Some(t) = uv {
            for i in 0..m {
                u += t[2 * i];
                v += t[2 * i + 1];
            }
            u /= m as f64;
            v /= m as f64;
        }
        for i in 0..m {
            let j = (i + 1) % m;
            let h = (i + m - 1) % m;
            let next = edges[index[&key(f[i] as f64, f[j] as f64)]].point;
            let last = edges[index[&key(f[h] as f64, f[i] as f64)]].point;
            quads.push(vec![f[i], next, face_base + fi, last]);
            came.push(if mesh.from.is_empty() { fi } else { mesh.from[fi] });
            if let (Some(all), Some(t)) = (uvs.as_mut(), uv) {
                all.push(vec![
                    t[2 * i],
                    t[2 * i + 1],
                    (t[2 * i] + t[2 * j]) / 2.0,
                    (t[2 * i + 1] + t[2 * j + 1]) / 2.0,
                    u,
                    v,
                    (t[2 * h] + t[2 * i]) / 2.0,
                    (t[2 * h + 1] + t[2 * i + 1]) / 2.0,
                ]);
            }
        }
    }
    let mut creases: Vec<[f64; 3]> = Vec::new();
    for e in &edges {
        if e.faces.len() != 2 || !(e.sharp > 1.0) {
            continue;
        }
        creases.push([e.a as f64, e.point as f64, e.sharp - 1.0]);
        creases.push([e.point as f64, e.b as f64, e.sharp - 1.0]);
    }
    let corners = mesh.corners.iter().filter(|c| c[1] > 1.0).map(|c| [c[0], c[1] - 1.0]).collect();
    Mesh { points: out, faces: quads, creases, corners, keep_corners: mesh.keep_corners, uvs, from: came }
}

/// The mesh subdivided `levels` times.
pub fn subdivide(mesh: &Mesh, levels: f64) -> Mesh {
    let mut out: Option<Mesh> = None;
    let mut i = 0.0;
    while i < levels {
        out = Some(subdivide_level(out.as_ref().unwrap_or(mesh)));
        i += 1.0;
    }
    out.unwrap_or_else(|| {
        let mut same = mesh.clone();
        same.from = (0..mesh.faces.len()).collect();
        same
    })
}

/// The mean of the points `ring` names.
fn centroid(ring: &[usize], points: &[[f64; 3]]) -> [f64; 3] {
    let mut c = [0.0f64; 3];
    for &i in ring {
        for k in 0..3 {
            c[k] += points[i][k];
        }
    }
    let d = js::max(1.0, ring.len() as f64);
    [c[0] / d, c[1] / d, c[2] / d]
}

fn lerp(a: [f64; 3], b: [f64; 3], t: f64) -> [f64; 3] {
    [0, 1, 2].map(|k| a[k] + (b[k] - a[k]) * t)
}
