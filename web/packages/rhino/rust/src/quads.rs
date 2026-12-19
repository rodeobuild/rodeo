// The quad pairing of a piece's mesh (packages/rhino/src/rhinoQuads.ts's quadPairsTs, op 67): triangles that share an
// edge, lie flat together and turn convex at every corner are joined into quads. Step for step with the TypeScript:
// the edges are kept in the order they are first met (a Map in JavaScript), the candidate pairs are sorted by js::sort_by
// (V8's own sort, stable), and every product and sum is taken in the TypeScript's order, so the same pairs come out.

use rodeo_format::{js, Obj, Value};
use std::collections::HashMap;

/// `v[i]` as JavaScript reads it: past the end, or not a whole index, it is undefined, which arithmetic makes NaN.
fn get(v: &[f64], i: f64) -> f64 {
    if i >= 0.0 && i.fract() == 0.0 && (i as usize) < v.len() {
        v[i as usize]
    } else {
        f64::NAN
    }
}

/// A candidate pair: the slot whose edge runs u to v, the slot of the edge back, and the edge's length.
struct Pair {
    slot: usize,
    other: usize,
    length: f64,
}

/// The quads (four vertices each, as the TypeScript gives them) and the triangles left single.
pub struct Pairs {
    pub quads: Vec<[i32; 4]>,
    pub single: Vec<usize>,
}

/// quadPairsTs. `vertex_of` has three vertices a triangle, `normals` three numbers a triangle (its area-weighted
/// normal), `xyz` three numbers a point, and `tris` the point index of each corner.
pub fn quad_pairs(vertex_of: &[i32], normals: &[f64], xyz: &[f64], tris: &[f64], quad_flat: f64, quad_turn: f64) -> Pairs {
    let count = vertex_of.len() / 3;
    let len = |f: usize| js::hypot3(get(normals, (3 * f) as f64), get(normals, (3 * f + 1) as f64), get(normals, (3 * f + 2) as f64));
    // the point of a corner slot: its three coordinates (NaN where the corner or the point is not there)
    let at = |slot: usize| -> [f64; 3] {
        let c = get(tris, slot as f64);
        [get(xyz, 3.0 * c), get(xyz, 3.0 * c + 1.0), get(xyz, 3.0 * c + 2.0)]
    };
    // each edge, from vertex u to vertex v, with the slots that run it, in the order they are first met
    let mut keys: Vec<(i32, i32)> = Vec::new();
    let mut lists: Vec<Vec<usize>> = Vec::new();
    let mut index: HashMap<(i32, i32), usize> = HashMap::new();
    for f in 0..count {
        if !(len(f) > 0.0) {
            continue;
        }
        for k in 0..3 {
            let key = (vertex_of[3 * f + k], vertex_of[3 * f + (k + 1) % 3]);
            match index.get(&key) {
                Some(&i) => lists[i].push(3 * f + k),
                None => {
                    index.insert(key, keys.len());
                    keys.push(key);
                    lists.push(vec![3 * f + k]);
                }
            }
        }
    }
    let mut pairs: Vec<Pair> = Vec::new();
    for (idx, &(u, v)) in keys.iter().enumerate() {
        let slots = &lists[idx];
        let back = match index.get(&(v, u)) {
            Some(&i) => &lists[i],
            None => continue,
        };
        if slots.len() != 1 || back.len() != 1 || slots[0] > back[0] {
            continue;
        }
        let p = at(slots[0]);
        let q = at(3 * (slots[0] / 3) + (slots[0] + 1) % 3);
        pairs.push(Pair { slot: slots[0], other: back[0], length: js::hypot3(q[0] - p[0], q[1] - p[1], q[2] - p[2]) });
    }
    js::sort_by(&mut pairs, |a, b| b.length - a.length);
    let mut paired = vec![false; count];
    let mut quads: Vec<[i32; 4]> = Vec::new();
    for pair in &pairs {
        let f = pair.slot / 3;
        let g = pair.other / 3;
        if paired[f] || paired[g] || f == g {
            continue;
        }
        let nf = [get(normals, (3 * f) as f64), get(normals, (3 * f + 1) as f64), get(normals, (3 * f + 2) as f64)];
        let ng = [get(normals, (3 * g) as f64), get(normals, (3 * g + 1) as f64), get(normals, (3 * g + 2) as f64)];
        if (nf[0] * ng[0] + nf[1] * ng[1] + nf[2] * ng[2]) / (len(f) * len(g)) < quad_flat {
            continue;
        }
        // f runs u→v→w, g runs v→u→x: the quad is u, x, v, w
        let k = pair.slot % 3;
        let j = pair.other % 3;
        let slots = [3 * f + k, 3 * g + (j + 2) % 3, 3 * f + (k + 1) % 3, 3 * f + (k + 2) % 3];
        let pts = [at(slots[0]), at(slots[1]), at(slots[2]), at(slots[3])];
        let n = [nf[0] + ng[0], nf[1] + ng[1], nf[2] + ng[2]];
        let mut convex = true;
        for i in 0..4 {
            let p = pts[i];
            let a = pts[(i + 3) % 4];
            let b = pts[(i + 1) % 4];
            let e1 = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
            let e2 = [b[0] - p[0], b[1] - p[1], b[2] - p[2]];
            let turn = (e1[1] * e2[2] - e1[2] * e2[1]) * n[0] + (e1[2] * e2[0] - e1[0] * e2[2]) * n[1] + (e1[0] * e2[1] - e1[1] * e2[0]) * n[2];
            if !(turn > quad_turn * js::hypot3(e1[0], e1[1], e1[2]) * js::hypot3(e2[0], e2[1], e2[2]) * js::hypot3(n[0], n[1], n[2])) {
                convex = false;
                break;
            }
        }
        if !convex {
            continue;
        }
        paired[f] = true;
        paired[g] = true;
        quads.push([vertex_of[slots[0]], vertex_of[slots[1]], vertex_of[slots[2]], vertex_of[slots[3]]]);
    }
    let single: Vec<usize> = (0..count).filter(|&f| !paired[f]).collect();
    Pairs { quads, single }
}

/// The answer as the TypeScript's object: quads (each four vertices) and single (the triangles left alone).
pub fn pairs_value(p: &Pairs) -> Value {
    let quads: Vec<Value> = p.quads.iter().map(|q| Value::Nums(q.iter().map(|&x| x as f64).collect())).collect();
    let single: Vec<f64> = p.single.iter().map(|&f| f as f64).collect();
    Obj::new().set("quads", Value::Arr(quads)).set("single", Value::Nums(single)).into()
}
