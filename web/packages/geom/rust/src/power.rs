//! powerPackShapes.ts in Rust (module 6, ops 601 to 699): the sums behind Model > 3D Power Pack. This first part is the
//! open ends of a mesh: openLoops (602), and planarCaps (601), which closes the flat ones. Each port runs the
//! TypeScript's operations in the same order, so its values are the same to the bit. The loops keep the order the
//! TypeScript's Maps keep (insertion order), which the pops depend on.

use crate::loft::cap_triangles;
use crate::pack::{add, cross, dot, length, sub, unit, V3};
use crate::solid::{js_max, js_min, outward, stitched};
use rodeo_format::Value;
use std::collections::HashMap;

/// the size of the points' box, the longest way
fn size_of(points: &[V3]) -> f64 {
    let mut lo = [f64::INFINITY; 3];
    let mut hi = [f64::NEG_INFINITY; 3];
    for p in points {
        for k in 0..3 {
            lo[k] = js_min(lo[k], p[k]);
            hi[k] = js_max(hi[k], p[k]);
        }
    }
    js_max(js_max(hi[0] - lo[0], hi[1] - lo[1]), hi[2] - lo[2])
}

/// the way a ring of points faces, by Newell's sum
fn ring_normal(ring: &[V3]) -> V3 {
    let mut n: V3 = [0.0, 0.0, 0.0];
    for i in 0..ring.len() {
        n = add(n, cross(ring[i], ring[(i + 1) % ring.len()]));
    }
    n
}

/// whether the ring lies in one plane, to a thousandth of its size
pub fn is_flat_ring(ring: &[V3]) -> bool {
    let n = unit(ring_normal(ring));
    if length(n) == 0.0 {
        return false;
    }
    let size = size_of(ring);
    ring.iter().all(|&p| dot(n, sub(p, ring[0])).abs() <= size * 1e-3)
}

/// The loops of sides with a triangle on one side only, each of point numbers (openLoopsTs).
pub fn open_loops(triangles: &[[usize; 3]]) -> Vec<Vec<usize>> {
    // sides as the Map keeps them: in the order each first appears, with the first occurrence's ends
    let mut sides: Vec<(usize, usize, usize)> = Vec::new();
    let mut side_at: HashMap<(usize, usize), usize> = HashMap::new();
    for t in triangles {
        for k in 0..3 {
            let (a, b) = (t[k], t[(k + 1) % 3]);
            let key = if a < b { (a, b) } else { (b, a) };
            match side_at.get(&key) {
                Some(&i) => sides[i].2 += 1,
                None => {
                    side_at.insert(key, sides.len());
                    sides.push((a, b, 1));
                }
            }
        }
    }
    // next: from each end point b, the points a that a side back to it runs from, in the Map's key order
    let mut keys: Vec<(usize, Vec<usize>)> = Vec::new();
    let mut key_at: HashMap<usize, usize> = HashMap::new();
    for &(a, b, count) in &sides {
        if count != 1 {
            continue;
        }
        let i = match key_at.get(&b) {
            Some(&i) => i,
            None => {
                key_at.insert(b, keys.len());
                keys.push((b, Vec::new()));
                keys.len() - 1
            }
        };
        keys[i].1.push(a);
    }
    let starts: Vec<usize> = keys.iter().map(|(k, _)| *k).collect();
    let mut loops: Vec<Vec<usize>> = Vec::new();
    for start in starts {
        loop {
            let si = key_at[&start];
            if keys[si].1.is_empty() {
                break;
            }
            let mut lp = vec![start];
            let mut at = keys[si].1.pop().unwrap();
            loop {
                if at == start {
                    if lp.len() >= 3 {
                        loops.push(lp);
                    }
                    break;
                }
                lp.push(at);
                match key_at.get(&at) {
                    Some(&oi) if !keys[oi].1.is_empty() => at = keys[oi].1.pop().unwrap(),
                    _ => break,
                }
            }
        }
    }
    loops
}

pub struct PlanarCaps {
    /// one flat list of triangles for each open end that lies in a plane
    pub caps: Vec<Vec<f64>>,
    /// the open ends that don't
    pub not_flat: usize,
}

/// planarCaps(flat triangles): the flat faces closing the mesh's open ends, turned to face out with it (planarCapsTs).
pub fn planar_caps(flat: &[f64]) -> Result<PlanarCaps, String> {
    let (tol, points, tris) = stitched(flat)?;
    let mut all: Vec<f64> = Vec::with_capacity(tris.len() * 9);
    for t in &tris {
        for &i in t {
            all.extend_from_slice(&points[i]);
        }
    }
    let flat_len = all.len();
    let mut caps: Vec<Vec<f64>> = Vec::new();
    let mut not_flat = 0usize;
    for lp in open_loops(&tris) {
        let ring: Vec<V3> = lp.iter().map(|&i| points[i]).collect();
        if !is_flat_ring(&ring) {
            not_flat += 1;
            continue;
        }
        let mut cap: Vec<f64> = Vec::new();
        for t in cap_triangles(&ring) {
            for &i in &t {
                cap.extend_from_slice(&ring[i]);
            }
        }
        if cap.is_empty() {
            not_flat += 1;
        } else {
            caps.push(cap);
        }
    }
    // turned as the whole they make faces
    let mut whole_in = all;
    for c in &caps {
        whole_in.extend_from_slice(c);
    }
    let whole = outward(&whole_in, tol / 4.0);
    let mut at = flat_len;
    let caps: Vec<Vec<f64>> = caps
        .iter()
        .map(|c| {
            let out = whole[at..at + c.len()].to_vec();
            at += c.len();
            out
        })
        .collect();
    Ok(PlanarCaps { caps, not_flat })
}

fn read_f64s(v: &Value) -> Result<Vec<f64>, String> {
    match v {
        Value::F64s(f) => Ok(f.clone()),
        _ => Err("the triangles must be a Float64Array".into()),
    }
}

/// The module's operations of this file: 601 planarCaps, 602 openLoops.
pub fn call(own: u32, input: Value) -> Result<Value, String> {
    match own {
        1 => {
            // 601 planarCaps(flat triangles): [notFlat, the caps, each flat]
            let flat = read_f64s(input.at(0))?;
            let r = planar_caps(&flat)?;
            Ok(Value::Arr(vec![Value::Num(r.not_flat as f64), Value::Arr(r.caps.into_iter().map(Value::Nums).collect())]))
        }
        2 => {
            // 602 openLoops(point numbers, 3 a triangle): each loop's point numbers
            let idx = read_f64s(input.at(0))?;
            let tris: Vec<[usize; 3]> = idx.chunks_exact(3).map(|c| [c[0] as usize, c[1] as usize, c[2] as usize]).collect();
            let loops = open_loops(&tris);
            Ok(Value::Arr(loops.into_iter().map(|l| Value::Nums(l.into_iter().map(|i| i as f64).collect())).collect()))
        }
        _ => Err(format!("no operation {own} in power")),
    }
}
