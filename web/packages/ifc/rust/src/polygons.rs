//! ifcPolygons.ts in Rust: the faces of a triangle mesh (polygonFaces), made back into the polygons the triangles
//! came from, step for step. Indices are 0-based in the input and 1-based in the faces, as IFC counts them.

use rodeo_format::js;
use crate::fx::{HashMap, HashSet};

type V3 = [f64; 3];

/// A face: its outer loop, and the loops of its holes (empty when it has none), 1-based indices into the points.
#[derive(Clone, Debug)]
pub struct PolygonFace {
    pub outer: Vec<usize>,
    pub holes: Vec<Vec<usize>>,
}

fn sub(a: &V3, b: &V3) -> V3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

fn cross(a: &V3, b: &V3) -> V3 {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

fn dot(a: &V3, b: &V3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

/// A plane key's number as bits, with -0 as 0 and every NaN as one (as String(n) writes them alike).
fn plane_bits(v: f64) -> u64 {
    if v == 0.0 {
        0
    } else if v.is_nan() {
        f64::NAN.to_bits()
    } else {
        v.to_bits()
    }
}

/// The faces of a set of triangles (corner indices, 0-based, counter-clockwise seen from outside).
pub fn polygon_faces(points: &[V3], triangles: &[[usize; 3]]) -> Vec<PolygonFace> {
    // the triangles of each plane, keyed by its normal and offset, in the order each plane is first met
    let mut plane_list: Vec<(V3, Vec<[usize; 3]>)> = Vec::new();
    let mut plane_index: HashMap<[u64; 4], usize> = HashMap::default();
    let mut loose: Vec<Vec<usize>> = Vec::new();
    for t in triangles {
        let (a, b, c) = (points[t[0]], points[t[1]], points[t[2]]);
        let u = sub(&b, &a);
        let v = sub(&c, &a);
        let n = cross(&u, &v);
        let len = js::hypot3(n[0], n[1], n[2]);
        if !(len > 0.0) {
            loose.push(vec![t[0] + 1, t[1] + 1, t[2] + 1]);
            continue;
        }
        let normal: V3 = [n[0] / len, n[1] / len, n[2] / len];
        let offset = dot(&normal, &a);
        // the TypeScript's key is the four rounded numbers' text; String(n) tells every two numbers apart except 0 and
        // -0 (both "0") and NaN's payloads (all "NaN"), so the bits with those made one are the same key
        let key = [
            plane_bits(js::round(normal[0] * 1e4)),
            plane_bits(js::round(normal[1] * 1e4)),
            plane_bits(js::round(normal[2] * 1e4)),
            plane_bits(js::round(offset * 100.0)),
        ];
        match plane_index.get(&key) {
            Some(&k) => plane_list[k].1.push(*t),
            None => {
                plane_index.insert(key, plane_list.len());
                plane_list.push((normal, vec![*t]));
            }
        }
    }
    let mut faces: Vec<PolygonFace> = Vec::new();
    for (normal, tris) in &plane_list {
        let normal = *normal;
        let outlines = outlines_of(tris);
        let has_outlines = outlines.is_some();
        let loops = outlines.unwrap_or_default();
        let outer: Vec<Vec<usize>> = loops.iter().filter(|l| area_along(points, l, &normal) > 0.0).cloned().collect();
        let holes: Vec<Vec<usize>> = loops.iter().filter(|l| area_along(points, l, &normal) <= 0.0).cloned().collect();
        if has_outlines && holes.is_empty() {
            for l in &outer {
                faces.push(PolygonFace { outer: l.iter().map(|i| i + 1).collect(), holes: Vec::new() });
            }
            continue;
        }
        // each hole goes under the smallest outer loop that holds it; a hole no outer loop holds keeps the plane's triangles
        let mut grouped: Vec<(Vec<usize>, Vec<Vec<usize>>)> = outer.iter().map(|l| (l.clone(), Vec::new())).collect();
        let mut held = has_outlines && !outer.is_empty();
        for hole in &holes {
            if !held {
                break;
            }
            let mut best: isize = -1;
            let mut best_area = f64::INFINITY;
            for (i, l) in outer.iter().enumerate() {
                if !inside_loop(points, l, &points[hole[0]], &normal) {
                    continue;
                }
                let area = area_along(points, l, &normal).abs();
                if area < best_area {
                    best = i as isize;
                    best_area = area;
                }
            }
            if best < 0 {
                held = false;
            } else {
                grouped[best as usize].1.push(hole.clone());
            }
        }
        if held {
            for (o, hs) in grouped {
                faces.push(PolygonFace {
                    outer: o.iter().map(|i| i + 1).collect(),
                    holes: hs.iter().map(|h| h.iter().map(|i| i + 1).collect()).collect(),
                });
            }
        } else {
            for t in tris {
                faces.push(PolygonFace { outer: vec![t[0] + 1, t[1] + 1, t[2] + 1], holes: Vec::new() });
            }
        }
    }
    for f in loose {
        faces.push(PolygonFace { outer: f, holes: Vec::new() });
    }
    faces
}

/// The closed outlines of a plane's triangles, each as its corners' indices in the order they run; None when they
/// don't make one closed loop per outline.
fn outlines_of(tris: &[[usize; 3]]) -> Option<Vec<Vec<usize>>> {
    // the edges with a triangle on one side only, as each triangle runs them
    let mut directed: HashSet<(usize, usize)> = HashSet::default();
    for t in tris {
        for (x, y) in [(t[0], t[1]), (t[1], t[2]), (t[2], t[0])] {
            directed.insert((x, y));
        }
    }
    let mut next: HashMap<usize, usize> = HashMap::default();
    let mut next_order: Vec<usize> = Vec::new();
    for t in tris {
        for (x, y) in [(t[0], t[1]), (t[1], t[2]), (t[2], t[0])] {
            if directed.contains(&(y, x)) {
                continue;
            }
            if next.contains_key(&x) {
                return None;
            }
            next.insert(x, y);
            next_order.push(x);
        }
    }
    let mut loops: Vec<Vec<usize>> = Vec::new();
    let mut done: HashSet<usize> = HashSet::default();
    for &start in &next_order {
        if done.contains(&start) {
            continue;
        }
        let mut lp: Vec<usize> = Vec::new();
        let mut at = start;
        loop {
            if done.contains(&at) || lp.len() > next.len() {
                return None;
            }
            done.insert(at);
            lp.push(at);
            let to = *next.get(&at)?;
            at = to;
            if at == start {
                break;
            }
        }
        if lp.len() < 3 {
            return None;
        }
        loops.push(lp);
    }
    Some(loops)
}

/// Whether a point of a plane lies inside a loop of the plane (even-odd, seen along the normal's dominant axis dropped).
fn inside_loop(points: &[V3], lp: &[usize], p: &V3, normal: &V3) -> bool {
    let drop = if normal[0].abs() >= normal[1].abs() && normal[0].abs() >= normal[2].abs() {
        0
    } else if normal[1].abs() >= normal[2].abs() {
        1
    } else {
        2
    };
    let axes: Vec<usize> = (0..3).filter(|&i| i != drop).collect();
    let (a, b) = (axes[0], axes[1]);
    let mut inside = false;
    let n = lp.len();
    let mut j = n - 1;
    for i in 0..n {
        let pi = points[lp[i]];
        let pj = points[lp[j]];
        if (pi[b] > p[b]) != (pj[b] > p[b]) && p[a] < ((pj[a] - pi[a]) * (p[b] - pi[b])) / (pj[b] - pi[b]) + pi[a] {
            inside = !inside;
        }
        j = i;
    }
    inside
}

/// Twice the signed area of a loop, measured against `normal` (Newell's method).
fn area_along(points: &[V3], lp: &[usize], normal: &V3) -> f64 {
    let mut sum: V3 = [0.0, 0.0, 0.0];
    for i in 0..lp.len() {
        let p = points[lp[i]];
        let q = points[lp[(i + 1) % lp.len()]];
        let c = cross(&p, &q);
        sum = [sum[0] + c[0], sum[1] + c[1], sum[2] + c[2]];
    }
    dot(&sum, normal)
}
