//! ifcQuantities.ts in Rust: measureTriangles, the size of an element from its triangles (9 numbers each, mm, z up).

use rodeo_format::js;
use std::collections::HashMap;

/// An element's measured size (ifcQuantities.ts's Measure).
#[derive(Clone, Copy, Debug, Default)]
pub struct Measure {
    pub x: f64,
    pub y: f64,
    pub z: f64,
    pub area: f64,
    pub top: f64,
    pub perimeter: f64,
    pub volume: f64,
}

type V3 = [f64; 3];

fn sub(a: &V3, b: &V3) -> V3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

fn dot(a: &V3, b: &V3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

fn cross(a: &V3, b: &V3) -> V3 {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

fn round(v: f64) -> f64 {
    js::round(v * 1000.0) / 1000.0
}

fn triangle_area(c: &[V3; 3]) -> f64 {
    let n = cross(&sub(&c[1], &c[0]), &sub(&c[2], &c[0]));
    js::hypot3(n[0], n[1], n[2]) / 2.0
}

/// The measure of the triangles of several meshes together (each a flat list of corner triples); all zero for none.
pub fn measure_triangles(meshes: &[Vec<f64>]) -> Measure {
    let mut lo = [f64::INFINITY; 3];
    let mut hi = [f64::NEG_INFINITY; 3];
    let mut area = 0.0;
    let mut volume = 0.0;
    // every triangle's centroid height, and its corners when it is horizontal (else None)
    let mut flat: Vec<(f64, Option<[V3; 3]>)> = Vec::new();
    for t in meshes {
        // each mesh's own enclosed volume, without sign, so two meshes facing different ways don't cancel
        let mut own = 0.0;
        let mut i = 0;
        while i + 9 <= t.len() {
            let p: [V3; 3] = [
                [t[i], t[i + 1], t[i + 2]],
                [t[i + 3], t[i + 4], t[i + 5]],
                [t[i + 6], t[i + 7], t[i + 8]],
            ];
            // a triangle with a NaN or infinite corner is left out of every measure (rule 8, as in ifcQuantities.ts)
            if p.iter().any(|c| c.iter().any(|x| !x.is_finite())) {
                i += 9;
                continue;
            }
            for c in &p {
                for k in 0..3 {
                    lo[k] = js::min(lo[k], c[k]);
                    hi[k] = js::max(hi[k], c[k]);
                }
            }
            let u = sub(&p[1], &p[0]);
            let v = sub(&p[2], &p[0]);
            let n = cross(&u, &v);
            let a = js::hypot3(n[0], n[1], n[2]) / 2.0;
            area += a;
            own += dot(&p[0], &cross(&p[1], &p[2])) / 6.0;
            let horizontal = a > 0.0 && n[2].abs() / (2.0 * a) > 0.999;
            flat.push(((p[0][2] + p[1][2] + p[2][2]) / 3.0, if horizontal { Some(p) } else { None }));
            i += 9;
        }
        volume += own.abs();
    }
    if flat.is_empty() {
        return Measure::default();
    }
    let z_top = hi[2];
    let mut top = 0.0;
    // each edge of the top faces: its length and how many top triangles use it, in the order first met
    let mut edges: Vec<(f64, u32)> = Vec::new();
    let mut index: HashMap<String, usize> = HashMap::new();
    for (z, corners) in &flat {
        let Some(c) = corners else { continue };
        if (z - z_top).abs() > 1e-3 {
            continue;
        }
        top += triangle_area(c);
        for (i, j) in [(0, 1), (1, 2), (2, 0)] {
            let a = c[i];
            let b = c[j];
            let text = |p: &V3| format!("{},{},{}", js::num_to_string(round(p[0])), js::num_to_string(round(p[1])), js::num_to_string(round(p[2])));
            let mut parts = [text(&a), text(&b)];
            parts.sort();
            let key = format!("{}|{}", parts[0], parts[1]);
            let e = match index.get(&key) {
                Some(&k) => k,
                None => {
                    let d = sub(&a, &b);
                    edges.push((js::hypot3(d[0], d[1], d[2]), 0));
                    index.insert(key, edges.len() - 1);
                    edges.len() - 1
                }
            };
            edges[e].1 += 1;
        }
    }
    let mut perimeter = 0.0;
    for (length, count) in &edges {
        if *count == 1 {
            perimeter += length;
        }
    }
    Measure {
        x: hi[0] - lo[0],
        y: hi[1] - lo[1],
        z: hi[2] - lo[2],
        area,
        top,
        perimeter,
        volume,
    }
}
