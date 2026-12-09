//! ../src/bodies.ts in Rust: an object's pieces' triangles as flat faces (faces.rs), their corners welded into numbered
//! vertices, the faces that join along an edge one body, each body's faces turned to agree and face out. Used by the
//! STEP and IGES writers (write.rs, write_iges.rs). A colour is the index of its string in the object's colours (the
//! TypeScript compares colour strings; equal strings are one index).

use crate::faces::{faces_of, weld_key};
use rodeo_format::js;
use std::collections::HashMap;

pub type V3 = [f64; 3];

pub fn sub(a: V3, b: V3) -> V3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

pub fn len(a: V3) -> f64 {
    js::hypot3(a[0], a[1], a[2])
}

/// A face: its corners as vertex numbers in order round it (counter-clockwise seen from outside), and its colour's index.
#[derive(Clone, Debug)]
pub struct Face {
    pub v: Vec<usize>,
    pub color: usize,
}

/// One piece of an object: its colour and its triangles (nine numbers a triangle).
pub struct Piece {
    pub color: String,
    pub triangles: Vec<f64>,
}

/// An object's vertices, its bodies, and its colours (the strings Face.color indexes).
pub struct ObjectBodies {
    pub pts: Vec<V3>,
    pub bodies: Vec<Vec<Face>>,
    pub colours: Vec<String>,
}

fn edge_key(a: usize, b: usize) -> (usize, usize) {
    if a < b {
        (a, b)
    } else {
        (b, a)
    }
}

/// The faces' bodies: those joined along an edge, together, in the order their first face is.
fn bodies(faces: &[Face]) -> Vec<Vec<Face>> {
    let mut up: Vec<usize> = (0..faces.len()).collect();
    let find = |up: &mut Vec<usize>, mut i: usize| -> usize {
        while up[i] != i {
            up[i] = up[up[i]];
            i = up[i];
        }
        i
    };
    let mut by_edge: HashMap<(usize, usize), usize> = HashMap::new();
    for (i, f) in faces.iter().enumerate() {
        for k in 0..f.v.len() {
            let key = edge_key(f.v[k], f.v[(k + 1) % f.v.len()]);
            match by_edge.get(&key) {
                None => {
                    by_edge.insert(key, i);
                }
                Some(&other) => {
                    let a = find(&mut up, i);
                    let b = find(&mut up, other);
                    up[a] = b;
                }
            }
        }
    }
    let mut group_of: HashMap<usize, usize> = HashMap::new();
    let mut groups: Vec<Vec<Face>> = Vec::new();
    for (i, f) in faces.iter().enumerate() {
        let root = find(&mut up, i);
        match group_of.get(&root) {
            Some(&g) => groups[g].push(f.clone()),
            None => {
                group_of.insert(root, groups.len());
                groups.push(vec![f.clone()]);
            }
        }
    }
    groups
}

/// A body's faces turned to agree, then all turned to face out (closed: the volume positive) or, open, the way most
/// of them came. As they came when an edge has more than two faces or they can't agree.
fn orient(faces: &[Face], pts: &[V3]) -> Vec<Face> {
    let mut on_edge: HashMap<(usize, usize), Vec<usize>> = HashMap::new();
    for (i, f) in faces.iter().enumerate() {
        for k in 0..f.v.len() {
            let key = edge_key(f.v[k], f.v[(k + 1) % f.v.len()]);
            on_edge.entry(key).or_default().push(i);
        }
    }
    if on_edge.values().any(|l| l.len() > 2) {
        return faces.to_vec();
    }
    // whether face i runs a to b
    let runs = |i: usize, a: usize, b: usize| -> bool {
        let v = &faces[i].v;
        let k: isize = v.iter().position(|&x| x == a).map_or(-1, |p| p as isize);
        let n = v.len() as isize;
        let next = ((k + 1) % n + n) % n;
        v[next as usize] == b
    };
    let mut flip: Vec<Option<bool>> = vec![None; faces.len()];
    for start in 0..faces.len() {
        if flip[start].is_some() {
            continue;
        }
        flip[start] = Some(false);
        let mut queue = vec![start];
        while let Some(i) = queue.pop() {
            let v = faces[i].v.clone();
            for k in 0..v.len() {
                let (a, b) = (v[k], v[(k + 1) % v.len()]);
                let Some(other) = on_edge[&edge_key(a, b)].iter().copied().find(|&j| j != i) else { continue };
                // as turned, i runs a to b exactly when it isn't flipped; other must then run b to a
                let want = runs(other, a, b) != flip[i].unwrap_or(false);
                match flip[other] {
                    None => {
                        flip[other] = Some(want);
                        queue.push(other);
                    }
                    Some(f) if f != want => return faces.to_vec(),
                    Some(_) => {}
                }
            }
        }
    }
    let reversed = |f: &Face| Face { v: f.v.iter().rev().copied().collect(), color: f.color };
    let mut turned: Vec<Face> = faces.iter().enumerate().map(|(i, f)| if flip[i] == Some(true) { reversed(f) } else { f.clone() }).collect();
    let outward = if closes(&turned) {
        let mut volume = 0.0;
        for f in &turned {
            let p = pts[f.v[0]];
            for k in 1..f.v.len() {
                if k + 1 >= f.v.len() {
                    break;
                }
                let q = pts[f.v[k]];
                let r = pts[f.v[k + 1]];
                volume += p[0] * (q[1] * r[2] - q[2] * r[1]) + p[1] * (q[2] * r[0] - q[0] * r[2]) + p[2] * (q[0] * r[1] - q[1] * r[0]);
            }
        }
        volume >= 0.0
    } else {
        let flipped = flip.iter().filter(|f| **f == Some(true)).count();
        flipped * 2 <= faces.len()
    };
    if !outward {
        turned = turned.iter().map(reversed).collect();
    }
    turned
}

/// True when every edge of `faces` is run once each way: they close round a solid.
pub fn closes(faces: &[Face]) -> bool {
    let mut runs: HashMap<(usize, usize), u32> = HashMap::new();
    for f in faces {
        for k in 0..f.v.len() {
            *runs.entry((f.v[k], f.v[(k + 1) % f.v.len()])).or_insert(0) += 1;
        }
    }
    runs.iter().all(|(&(a, b), &n)| n == 1 && runs.get(&(b, a)) == Some(&1))
}

/// An object's pieces as its vertices and its bodies, each body's faces turned to agree and face out.
pub fn object_bodies(pieces: &[Piece]) -> ObjectBodies {
    let mut pts: Vec<V3> = Vec::new();
    let mut by_key: HashMap<(u64, u64, u64), usize> = HashMap::new();
    let mut colours: Vec<String> = Vec::new();
    let mut colour_of: HashMap<&str, usize> = HashMap::new();
    let mut faces: Vec<Face> = Vec::new();
    for piece in pieces {
        let colour = match colour_of.get(piece.color.as_str()) {
            Some(&c) => c,
            None => {
                colours.push(piece.color.clone());
                colour_of.insert(piece.color.as_str(), colours.len() - 1);
                colours.len() - 1
            }
        };
        for f in faces_of(&piece.triangles) {
            let mut v: Vec<usize> = Vec::new();
            let mut i = 0;
            while i + 2 < f.len() {
                let key = (weld_key(f[i]), weld_key(f[i + 1]), weld_key(f[i + 2]));
                let n = match by_key.get(&key) {
                    Some(&n) => n,
                    None => {
                        let n = pts.len();
                        pts.push([f[i], f[i + 1], f[i + 2]]);
                        by_key.insert(key, n);
                        n
                    }
                };
                if v.last() != Some(&n) {
                    v.push(n);
                }
                i += 3;
            }
            while v.len() > 1 && v[0] == v[v.len() - 1] {
                v.pop();
            }
            if v.len() >= 3 {
                faces.push(Face { v, color: colour });
            }
        }
    }
    let bodies = if faces.is_empty() { Vec::new() } else { bodies(&faces).iter().map(|b| orient(b, &pts)).collect() };
    ObjectBodies { pts, bodies, colours }
}

/// A face's plane: its unit normal (out of its front) and a unit x along its first edge; None when its corners lie on a line.
pub fn face_plane(f: &Face, pts: &[V3]) -> Option<(V3, V3)> {
    // Newell's normal, which runs out of the face's front
    let mut n: V3 = [0.0, 0.0, 0.0];
    for k in 0..f.v.len() {
        let p = pts[f.v[k]];
        let q = pts[f.v[(k + 1) % f.v.len()]];
        n[0] += (p[1] - q[1]) * (p[2] + q[2]);
        n[1] += (p[2] - q[2]) * (p[0] + q[0]);
        n[2] += (p[0] - q[0]) * (p[1] + q[1]);
    }
    let nl = len(n);
    let first = sub(pts[f.v[1]], pts[f.v[0]]);
    // the plane's x along the first edge, made square to its normal
    let along = first[0] * n[0] + first[1] * n[1] + first[2] * n[2];
    let x: V3 = [
        first[0] - (along * n[0]) / (nl * nl),
        first[1] - (along * n[1]) / (nl * nl),
        first[2] - (along * n[2]) / (nl * nl),
    ];
    let xl = len(x);
    if !(nl > 1e-9) || !(xl > 1e-9) {
        return None;
    }
    Some(([n[0] / nl, n[1] / nl, n[2] / nl], [x[0] / xl, x[1] / xl, x[2] / xl]))
}
