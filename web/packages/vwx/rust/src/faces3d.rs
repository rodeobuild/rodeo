//! faces3d.ts in Rust (op 1418): facesOf, the faces of a set of triangles, each its corners as x, y, z triples in order
//! round it. Triangles of one plane that share edges become one face; an outline with a hole or a touch is left as its
//! triangles, and a straight run of corners is dropped.
//!
//!   1418 facesOf(tris) -> number[][]     (tris: 9 numbers a triangle, Float64Array or number[])
//!
//! The same steps and the same order of work as faces3d.ts: points welded by their rounded coordinates (in the order they
//! come), corners numbered as the triangles give them, planes taken from the normals, the union of planes that agree,
//! the groups in the order of their first corner, and the outlines as JavaScript's Map and Set iterate them (insertion
//! order). A coordinate that is not finite, or whose rounded value is past 2^53, is handed over: its key would not be an
//! exact string there.

use std::collections::{HashMap, HashSet};

use rodeo_format::{js, Value};

type R<T> = Result<T, String>;

/// planes this close in direction (1 − cos) and offset (mm) are one plane
const SAME_DIRECTION: f64 = 1e-9;
const SAME_OFFSET: f64 = 1e-4;
/// points closer than WELD are taken as one
const WELD: f64 = 1e-4;

fn hand_over(why: &str) -> String {
    rodeo_format::wasm::to_typescript(why)
}

/// The integer a welding key prints: Math.round(v / WELD) as a whole number, exact for these sizes.
fn key_part(v: f64) -> R<i64> {
    let r = js::round(v / WELD);
    if !r.is_finite() || r.abs() > 9007199254740992.0 {
        return Err(hand_over("a coordinate whose key is not exact"));
    }
    Ok(r as i64)
}

/// The key of an edge from point u to v (`u * count + v` in faces3d.ts), as its bits (the values are not negative).
fn edge_key(u: usize, v: usize, count: f64) -> u64 {
    let k = u as f64 * count + v as f64;
    (k + 0.0).to_bits()
}

/// The points of the faces, numbered in the order they are met, with their welding keys.
struct Welder {
    pts: Vec<f64>,
    by_key: HashMap<(i64, i64, i64), usize>,
}

impl Welder {
    fn point(&mut self, tris: &[f64], i: usize) -> R<usize> {
        let key = (key_part(tris[i])?, key_part(tris[i + 1])?, key_part(tris[i + 2])?);
        if let Some(&n) = self.by_key.get(&key) {
            return Ok(n);
        }
        let n = self.pts.len() / 3;
        self.pts.extend_from_slice(&[tris[i], tris[i + 1], tris[i + 2]]);
        self.by_key.insert(key, n);
        Ok(n)
    }
}

/// normal in faces3d.ts: the unit normal of triangle a, b, c, or None when it has no area.
fn normal(pts: &[f64], a: usize, b: usize, c: usize) -> Option<[f64; 3]> {
    let (ux, uy, uz) = (pts[3 * b] - pts[3 * a], pts[3 * b + 1] - pts[3 * a + 1], pts[3 * b + 2] - pts[3 * a + 2]);
    let (vx, vy, vz) = (pts[3 * c] - pts[3 * a], pts[3 * c + 1] - pts[3 * a + 1], pts[3 * c + 2] - pts[3 * a + 2]);
    let n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    let len = js::hypot3(n[0], n[1], n[2]);
    if len > 0.0 {
        Some([n[0] / len, n[1] / len, n[2] / len])
    } else {
        None
    }
}

/// outline in faces3d.ts: the one outline of triangles that share edges, in their winding; None for a hole, or an outline
/// touching itself.
fn outline(tris: &[[usize; 3]], count: f64) -> Option<Vec<usize>> {
    let mut edges: HashSet<u64> = HashSet::new();
    for t in tris {
        for k in 0..3 {
            edges.insert(edge_key(t[k], t[(k + 1) % 3], count));
        }
    }
    // a Map: the keys in the order they were set, so the first is the start
    let mut keys: Vec<usize> = Vec::new();
    let mut next: HashMap<usize, usize> = HashMap::new();
    for t in tris {
        for k in 0..3 {
            let (u, v) = (t[k], t[(k + 1) % 3]);
            if edges.contains(&edge_key(v, u, count)) {
                continue;
            }
            if next.contains_key(&u) {
                return None;
            }
            next.insert(u, v);
            keys.push(u);
        }
    }
    if next.len() < 3 {
        return None;
    }
    let start = keys[0];
    let mut looped = vec![start];
    let mut v = next.get(&start).copied();
    loop {
        match v {
            // undefined !== start, and undefined is not a point: null
            None => return None,
            Some(x) if x == start => break,
            Some(x) => {
                if looped.len() > next.len() {
                    return None;
                }
                looped.push(x);
                v = next.get(&x).copied();
            }
        }
    }
    if looped.len() == next.len() {
        Some(looped)
    } else {
        None
    }
}

/// dropStraight in faces3d.ts: the outline without the corners that lie on a straight run between their neighbours.
fn drop_straight(pts: &[f64], looped: &[usize]) -> Vec<usize> {
    let n = looped.len();
    let mut kept = Vec::with_capacity(n);
    for (i, &v) in looped.iter().enumerate() {
        let a = looped[(i + n - 1) % n];
        let c = looped[(i + 1) % n];
        let (ux, uy, uz) = (pts[3 * v] - pts[3 * a], pts[3 * v + 1] - pts[3 * a + 1], pts[3 * v + 2] - pts[3 * a + 2]);
        let (wx, wy, wz) = (pts[3 * c] - pts[3 * v], pts[3 * c + 1] - pts[3 * v + 1], pts[3 * c + 2] - pts[3 * v + 2]);
        let cross = js::hypot3(uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx);
        let dot = ux * wx + uy * wy + uz * wz;
        let straight = dot > 0.0 && cross <= WELD * js::max(js::hypot3(ux, uy, uz), js::hypot3(wx, wy, wz));
        if !straight {
            kept.push(v);
        }
    }
    if kept.len() >= 3 {
        kept
    } else {
        looped.to_vec()
    }
}

/// facesOf in faces3d.ts.
pub(crate) fn faces_of(tris: &[f64]) -> R<Vec<Vec<f64>>> {
    let mut w = Welder { pts: Vec::new(), by_key: HashMap::new() };
    let mut corners: Vec<[usize; 3]> = Vec::new();
    let mut planes: Vec<([f64; 3], f64)> = Vec::new();
    let mut i = 0usize;
    while i + 8 < tris.len() {
        let a = w.point(tris, i)?;
        let b = w.point(tris, i + 3)?;
        let c = w.point(tris, i + 6)?;
        if a != b && b != c && a != c {
            if let Some(n) = normal(&w.pts, a, b, c) {
                corners.push([a, b, c]);
                let d = n[0] * w.pts[3 * a] + n[1] * w.pts[3 * a + 1] + n[2] * w.pts[3 * a + 2];
                planes.push((n, d));
            }
        }
        i += 9;
    }
    let pts = &w.pts;
    // triangles of one plane sharing an edge are one face
    let mut root: Vec<usize> = (0..corners.len()).collect();
    fn find(root: &mut [usize], mut i: usize) -> usize {
        while root[i] != i {
            let x = root[root[i]];
            root[i] = x;
            i = x;
        }
        i
    }
    let count = (pts.len() / 3) as f64;
    // the triangles on each edge, in the order the edges are met
    let mut by_edge_index: HashMap<u64, usize> = HashMap::new();
    let mut by_edge: Vec<Vec<usize>> = Vec::new();
    for (i, t) in corners.iter().enumerate() {
        for k in 0..3 {
            let (u, v) = (t[k], t[(k + 1) % 3]);
            let key = if u < v { edge_key(u, v, count) } else { edge_key(v, u, count) };
            let idx = match by_edge_index.get(&key) {
                Some(&x) => x,
                None => {
                    by_edge.push(Vec::new());
                    by_edge_index.insert(key, by_edge.len() - 1);
                    by_edge.len() - 1
                }
            };
            by_edge[idx].push(i);
        }
    }
    for list in &by_edge {
        if list.len() != 2 {
            continue;
        }
        let (p, q) = (planes[list[0]], planes[list[1]]);
        let cos = p.0[0] * q.0[0] + p.0[1] * q.0[1] + p.0[2] * q.0[2];
        if 1.0 - cos <= SAME_DIRECTION && (p.1 - q.1).abs() <= SAME_OFFSET {
            let ra = find(&mut root, list[0]);
            let rb = find(&mut root, list[1]);
            root[ra] = rb;
        }
    }
    // the groups, in the order their first corner comes
    let mut group_index: HashMap<usize, usize> = HashMap::new();
    let mut groups: Vec<Vec<usize>> = Vec::new();
    for i in 0..corners.len() {
        let g = find(&mut root, i);
        let idx = match group_index.get(&g) {
            Some(&x) => x,
            None => {
                groups.push(Vec::new());
                group_index.insert(g, groups.len() - 1);
                groups.len() - 1
            }
        };
        groups[idx].push(i);
    }
    let as_triangles = |list: &[usize], out: &mut Vec<Vec<f64>>| {
        for &i in list {
            let mut face = Vec::with_capacity(9);
            for &v in &corners[i] {
                face.extend_from_slice(&[pts[3 * v], pts[3 * v + 1], pts[3 * v + 2]]);
            }
            out.push(face);
        }
    };
    let mut out: Vec<Vec<f64>> = Vec::new();
    for list in &groups {
        if list.len() == 1 {
            as_triangles(list, &mut out);
            continue;
        }
        let tris: Vec<[usize; 3]> = list.iter().map(|&i| corners[i]).collect();
        match outline(&tris, count) {
            None => as_triangles(list, &mut out),
            Some(looped) => {
                let kept = drop_straight(pts, &looped);
                let mut face = Vec::with_capacity(kept.len() * 3);
                for &v in &kept {
                    face.extend_from_slice(&[pts[3 * v], pts[3 * v + 1], pts[3 * v + 2]]);
                }
                out.push(face);
            }
        }
    }
    Ok(out)
}

pub fn call(op: u32, input: &Value) -> R<Value> {
    match op {
        1418 => {
            let tris = match input.at(0) {
                Value::F64s(v) => v.as_slice(),
                Value::Nums(v) => v.as_slice(),
                _ => return Err(hand_over("triangles that are not numbers")),
            };
            let faces = faces_of(tris)?;
            Ok(Value::Arr(faces.into_iter().map(Value::Nums).collect()))
        }
        _ => Err(format!("no operation {op}")),
    }
}
