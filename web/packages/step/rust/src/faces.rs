//! ../../../vwx/src/faces3d.ts's facesOf in Rust (vwx has no crate yet, so its port lives here): the triangles of one
//! object merged back into the flat faces they were cut from. Points welded by Math.round(x / WELD) as a key (keyed by
//! the rounded number's bits, -0 as 0 and NaN as one key, which String(n) gives too); every Map and Set walked in the
//! order the TypeScript walks it.

use rodeo_format::js;
use std::collections::{HashMap, HashSet};

/// points this close (mm) are one point
pub const WELD: f64 = 1e-4;
/// planes this close in direction (1 - cos) and offset (mm) are one plane
const SAME_DIRECTION: f64 = 1e-9;
const SAME_OFFSET: f64 = 1e-4;

/// The key of one coordinate after welding: String(Math.round(x / WELD)) as bits (NaN and -0 canonical).
pub fn weld_key(x: f64) -> u64 {
    let r = js::round(x / WELD);
    if r.is_nan() {
        f64::NAN.to_bits()
    } else if r == 0.0 {
        0
    } else {
        r.to_bits()
    }
}

/// The faces of `tris` (nine numbers a triangle), each its corners as x, y, z triples in order round it.
pub fn faces_of(tris: &[f64]) -> Vec<Vec<f64>> {
    let mut pts: Vec<f64> = Vec::new();
    let mut by_key: HashMap<(u64, u64, u64), usize> = HashMap::new();
    let mut point = |i: usize, pts: &mut Vec<f64>| -> usize {
        let key = (weld_key(tris[i]), weld_key(tris[i + 1]), weld_key(tris[i + 2]));
        match by_key.get(&key) {
            Some(&n) => n,
            None => {
                let n = pts.len() / 3;
                pts.push(tris[i]);
                pts.push(tris[i + 1]);
                pts.push(tris[i + 2]);
                by_key.insert(key, n);
                n
            }
        }
    };
    let mut corners: Vec<[usize; 3]> = Vec::new();
    let mut planes: Vec<([f64; 3], f64)> = Vec::new();
    let mut i = 0;
    while i + 8 < tris.len() {
        let a = point(i, &mut pts);
        let b = point(i + 3, &mut pts);
        let c = point(i + 6, &mut pts);
        i += 9;
        if a == b || b == c || a == c {
            continue;
        }
        let Some(n) = normal(&pts, a, b, c) else { continue };
        corners.push([a, b, c]);
        let d = n[0] * pts[3 * a] + n[1] * pts[3 * a + 1] + n[2] * pts[3 * a + 2];
        planes.push((n, d));
    }
    // triangles of one plane sharing an edge are one face
    let mut root: Vec<usize> = (0..corners.len()).collect();
    let count = (pts.len() / 3) as u64;
    let mut by_edge: HashMap<u64, Vec<usize>> = HashMap::new();
    for (i, t) in corners.iter().enumerate() {
        for k in 0..3 {
            let (u, v) = (t[k] as u64, t[(k + 1) % 3] as u64);
            let key = if u < v { u * count + v } else { v * count + u };
            by_edge.entry(key).or_default().push(i);
        }
    }
    for list in by_edge.values() {
        if list.len() != 2 {
            continue;
        }
        let (p, q) = (planes[list[0]], planes[list[1]]);
        let cos = p.0[0] * q.0[0] + p.0[1] * q.0[1] + p.0[2] * q.0[2];
        if 1.0 - cos <= SAME_DIRECTION && (p.1 - q.1).abs() <= SAME_OFFSET {
            let a = find(&mut root, list[0]);
            let b = find(&mut root, list[1]);
            root[a] = b;
        }
    }
    // the groups in the order their first triangle is
    let mut group_of: HashMap<usize, usize> = HashMap::new();
    let mut groups: Vec<Vec<usize>> = Vec::new();
    for i in 0..corners.len() {
        let g = find(&mut root, i);
        match group_of.get(&g) {
            Some(&k) => groups[k].push(i),
            None => {
                group_of.insert(g, groups.len());
                groups.push(vec![i]);
            }
        }
    }

    let mut out: Vec<Vec<f64>> = Vec::new();
    let as_triangles = |list: &[usize], out: &mut Vec<Vec<f64>>| {
        for &i in list {
            let mut f = Vec::with_capacity(9);
            for &v in &corners[i] {
                f.extend_from_slice(&pts[3 * v..3 * v + 3]);
            }
            out.push(f);
        }
    };
    for list in &groups {
        if list.len() == 1 {
            as_triangles(list, &mut out);
            continue;
        }
        let tris: Vec<[usize; 3]> = list.iter().map(|&i| corners[i]).collect();
        let Some(lp) = outline(&tris, count) else {
            as_triangles(list, &mut out);
            continue;
        };
        let kept = drop_straight(&pts, &lp);
        let mut f = Vec::with_capacity(kept.len() * 3);
        for v in kept {
            f.extend_from_slice(&pts[3 * v..3 * v + 3]);
        }
        out.push(f);
    }
    out
}

fn find(root: &mut [usize], mut i: usize) -> usize {
    while root[i] != i {
        root[i] = root[root[i]];
        i = root[i];
    }
    i
}

/// Unit normal of triangle a, b, c (points numbered in `pts`), or None when it has no area.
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

/// The one outline of triangles that share edges, in their winding; None for a hole, or an outline touching itself.
fn outline(tris: &[[usize; 3]], count: u64) -> Option<Vec<usize>> {
    let mut edges: HashSet<u64> = HashSet::new();
    for t in tris {
        for k in 0..3 {
            edges.insert(t[k] as u64 * count + t[(k + 1) % 3] as u64);
        }
    }
    // next: a Map in insertion order
    let mut keys: Vec<usize> = Vec::new();
    let mut next: HashMap<usize, usize> = HashMap::new();
    for t in tris {
        for k in 0..3 {
            let (u, v) = (t[k], t[(k + 1) % 3]);
            if edges.contains(&(v as u64 * count + u as u64)) {
                continue;
            }
            if next.contains_key(&u) {
                return None;
            }
            next.insert(u, v);
            keys.push(u);
        }
    }
    if keys.len() < 3 {
        return None;
    }
    let start = keys[0];
    let mut lp = vec![start];
    let mut v: Option<usize> = next.get(&start).copied();
    while v != Some(start) {
        let x = v?;
        if lp.len() > keys.len() {
            return None;
        }
        lp.push(x);
        v = next.get(&x).copied();
    }
    if lp.len() == keys.len() {
        Some(lp)
    } else {
        None
    }
}

/// The outline without the corners that lie on a straight run between their neighbours.
fn drop_straight(pts: &[f64], lp: &[usize]) -> Vec<usize> {
    let n = lp.len();
    let kept: Vec<usize> = (0..n)
        .filter(|&i| {
            let v = lp[i];
            let (a, c) = (lp[(i + n - 1) % n], lp[(i + 1) % n]);
            let (ux, uy, uz) = (pts[3 * v] - pts[3 * a], pts[3 * v + 1] - pts[3 * a + 1], pts[3 * v + 2] - pts[3 * a + 2]);
            let (wx, wy, wz) = (pts[3 * c] - pts[3 * v], pts[3 * c + 1] - pts[3 * v + 1], pts[3 * c + 2] - pts[3 * v + 2]);
            let cross = js::hypot3(uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx);
            let dot = ux * wx + uy * wy + uz * wz;
            !(dot > 0.0 && cross <= WELD * js::max(js::hypot3(ux, uy, uz), js::hypot3(wx, wy, wz)))
        })
        .map(|i| lp[i])
        .collect();
    if kept.len() >= 3 {
        kept
    } else {
        lp.to_vec()
    }
}
