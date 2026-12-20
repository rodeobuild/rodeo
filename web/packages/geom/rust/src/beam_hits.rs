//! ../src/beamHits.ts (firstHitsTs), step for step. Module 16 (beam hits).
//!   1600 firstHits(head, rays, mesh...): for each ray the distance to the nearest triangle, as a Float64Array, NaN for
//!        none (no hit nearer than the ray's far).
//!        head = Float64Array [ray count, mesh count, then per mesh: its drawn count, and 1 when it has an index];
//!        rays = Float64Array, seven numbers a ray: origin x, y, z, direction x, y, z, far;
//!        then for each mesh two inputs: its positions (Float32Array or Float64Array, x, y, z per vertex) and its index
//!        (Uint32Array, Uint16Array or Float64Array; an empty Float64Array when the mesh has none).
//!        A drawn count that is not a whole number of triangles, or an index or position past the data, is handed to
//!        the TypeScript (to_typescript), which keeps its own answer for such a mesh.

use rodeo_format::js;
use rodeo_format::{wasm, Value};

/// Nearer than this a hit does not count (a ray's own start, and the faces it leaves).
const NEAR_MISS: f64 = 300.0;

fn f64s(v: &Value) -> Result<Vec<f64>, String> {
    match v {
        Value::F64s(f) => Ok(f.clone()),
        Value::F32s(f) => Ok(f.iter().map(|&x| x as f64).collect()),
        _ => Err("the positions must be a typed array of numbers".into()),
    }
}

fn indices(v: &Value) -> Result<Vec<usize>, String> {
    match v {
        Value::U32s(f) => Ok(f.iter().map(|&x| x as usize).collect()),
        Value::U16s(f) => Ok(f.iter().map(|&x| x as usize).collect()),
        Value::F64s(f) => Ok(f.iter().map(|&x| x as usize).collect()),
        _ => Err("the index must be a typed array of integers".into()),
    }
}

struct Mesh {
    pos: Vec<f64>,
    index: Option<Vec<usize>>,
    count: usize,
}

/// The first hit of each ray: best[r] starts at its far, and each triangle nearer than best[r] takes its place.
fn first_hits(rays: &[[f64; 7]], meshes: &[Mesh]) -> Vec<f64> {
    let n = rays.len();
    let mut best: Vec<f64> = rays.iter().map(|r| r[6]).collect();
    let mut lo = vec![0f64; n * 3];
    let mut hi = vec![0f64; n * 3];
    let boxed = |r: usize, best: &[f64], lo: &mut [f64], hi: &mut [f64]| {
        let ray = &rays[r];
        for k in 0..3 {
            let a = ray[k] + ray[3 + k] * NEAR_MISS;
            let b = ray[k] + ray[3 + k] * best[r];
            lo[r * 3 + k] = js::min(a, b);
            hi[r * 3 + k] = js::max(a, b);
        }
    };
    for r in 0..n {
        boxed(r, &best, &mut lo, &mut hi);
    }
    for g in meshes {
        let pos = &g.pos;
        let count = g.count;
        let mut k = 0usize;
        while k < count {
            let vert = |j: usize| -> usize {
                match &g.index {
                    Some(ix) => ix[j],
                    None => j,
                }
            };
            let a = vert(k) * 3;
            let b = vert(k + 1) * 3;
            let c = vert(k + 2) * 3;
            let ax = pos[a];
            let ay = pos[a + 1];
            let az = pos[a + 2];
            let bx = pos[b];
            let by = pos[b + 1];
            let bz = pos[b + 2];
            let cx = pos[c];
            let cy = pos[c + 1];
            let cz = pos[c + 2];
            let x0 = js::min(js::min(ax, bx), cx);
            let x1 = js::max(js::max(ax, bx), cx);
            let y0 = js::min(js::min(ay, by), cy);
            let y1 = js::max(js::max(ay, by), cy);
            let z0 = js::min(js::min(az, bz), cz);
            let z1 = js::max(js::max(az, bz), cz);
            for r in 0..n {
                let o = r * 3;
                if x1 < lo[o] || x0 > hi[o] || y1 < lo[o + 1] || y0 > hi[o + 1] || z1 < lo[o + 2] || z0 > hi[o + 2] {
                    continue;
                }
                // Möller–Trumbore
                let ray = &rays[r];
                let (aim0, aim1, aim2) = (ray[3], ray[4], ray[5]);
                let e1x = bx - ax;
                let e1y = by - ay;
                let e1z = bz - az;
                let e2x = cx - ax;
                let e2y = cy - ay;
                let e2z = cz - az;
                let px = aim1 * e2z - aim2 * e2y;
                let py = aim2 * e2x - aim0 * e2z;
                let pz = aim0 * e2y - aim1 * e2x;
                let det = e1x * px + e1y * py + e1z * pz;
                if det.abs() < 1e-12 {
                    continue;
                }
                let inv = 1.0 / det;
                let tx = ray[0] - ax;
                let ty = ray[1] - ay;
                let tz = ray[2] - az;
                let u = (tx * px + ty * py + tz * pz) * inv;
                if u < 0.0 || u > 1.0 {
                    continue;
                }
                let qx = ty * e1z - tz * e1y;
                let qy = tz * e1x - tx * e1z;
                let qz = tx * e1y - ty * e1x;
                let v = (aim0 * qx + aim1 * qy + aim2 * qz) * inv;
                if v < 0.0 || u + v > 1.0 {
                    continue;
                }
                let t = (e2x * qx + e2y * qy + e2z * qz) * inv;
                if t > NEAR_MISS && t < best[r] {
                    best[r] = t;
                    boxed(r, &best, &mut lo, &mut hi);
                }
            }
            k += 3;
        }
    }
    rays.iter().enumerate().map(|(r, ray)| if best[r] < ray[6] { best[r] } else { f64::NAN }).collect()
}

pub fn call(own: u32, input: Value) -> Result<Value, String> {
    match own {
        0 => {
            let head = f64s(input.at(0))?;
            if head.len() < 2 {
                return Err("the beam head".into());
            }
            let n = head[0] as usize;
            let m = head[1] as usize;
            if head.len() < 2 + 2 * m {
                return Err("the beam head".into());
            }
            let flat = f64s(input.at(1))?;
            if flat.len() < n * 7 {
                return Err("the rays".into());
            }
            let rays: Vec<[f64; 7]> = (0..n)
                .map(|r| {
                    let mut ray = [0f64; 7];
                    ray.copy_from_slice(&flat[r * 7..r * 7 + 7]);
                    ray
                })
                .collect();
            let mut meshes: Vec<Mesh> = Vec::with_capacity(m);
            for i in 0..m {
                let count = head[2 + 2 * i] as usize;
                let has_index = head[3 + 2 * i] == 1.0;
                let pos = f64s(input.at(2 + 2 * i))?;
                let index = if has_index { Some(indices(input.at(3 + 2 * i))?) } else { None };
                // a mesh the TypeScript must answer itself: a count that is not whole triangles, or reads past the data
                if count % 3 != 0 {
                    return Err(wasm::to_typescript("a count that is not whole triangles"));
                }
                let ok = (0..count).all(|k| {
                    let v = match &index {
                        Some(ix) => match ix.get(k) {
                            Some(&x) => x,
                            None => return false,
                        },
                        None => k,
                    };
                    v * 3 + 2 < pos.len()
                });
                if !ok {
                    return Err(wasm::to_typescript("an index past the positions"));
                }
                meshes.push(Mesh { pos, index, count });
            }
            Ok(Value::F64s(first_hits(&rays, &meshes)))
        }
        _ => Err(format!("no operation {own}")),
    }
}
