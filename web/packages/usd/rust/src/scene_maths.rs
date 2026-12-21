//! The USDZ scene build's maths (../src/sceneMaths.ts; the editor's src/features/usdz/model.ts): the extents of each mesh's
//! triangles (layerStats) and a group's positions, flat normals and box-projected texture coordinates (fillGroup,
//! unitNormal, boxUv), step for step as the TypeScript does them, to the bit. Triangles come in as Float32Array values, and
//! every stored value is rounded to Float32 as a Float32Array store rounds it.

use rodeo_format::js;

/// How far (mm) a recessed face (a wall) is pushed back along its normal, so a face lying on it wins (model.ts's RECESS_MM).
pub const RECESS_MM: f64 = 0.5;

/// The normal of a degenerate triangle in the scene: up (model.ts's UP).
const UP: [f64; 3] = [0.0, 1.0, 0.0];

/// The extents of each mesh's triangles: six numbers per mesh (min x, y, z, then max x, y, z). `counts` gives each mesh's
/// length in floats; only whole triangles count. A mesh with none keeps the infinities it starts from.
pub fn mesh_extents(tris: &[f32], counts: &[u32]) -> Vec<f64> {
    let mut out = Vec::with_capacity(counts.len() * 6);
    let mut at = 0usize;
    for &c in counts {
        let c = c as usize;
        let n = (c / 9) * 9;
        let p = &tris[at..at + c];
        at += c;
        let mut mn = [f64::INFINITY; 3];
        let mut mx = [f64::NEG_INFINITY; 3];
        for i in (0..n).step_by(3) {
            for k in 0..3 {
                let v = p[i + k] as f64;
                if v < mn[k] {
                    mn[k] = v;
                }
                if v > mx[k] {
                    mx[k] = v;
                }
            }
        }
        out.extend_from_slice(&mn);
        out.extend_from_slice(&mx);
    }
    out
}

/// The unit normal of the triangle at `b` (nine floats, three points), or `fallback` when it has no area (unitNormal).
pub fn unit_normal(a: &[f32], b: usize, fallback: [f64; 3]) -> [f64; 3] {
    let ux = a[b + 3] as f64 - a[b] as f64;
    let uy = a[b + 4] as f64 - a[b + 1] as f64;
    let uz = a[b + 5] as f64 - a[b + 2] as f64;
    let vx = a[b + 6] as f64 - a[b] as f64;
    let vy = a[b + 7] as f64 - a[b + 1] as f64;
    let vz = a[b + 8] as f64 - a[b + 2] as f64;
    let x = uy * vz - uz * vy;
    let y = uz * vx - ux * vz;
    let z = ux * vy - uy * vx;
    let len = js::hypot3(x, y, z);
    if len > 0.0 {
        [x / len, y / len, z / len]
    } else {
        fallback
    }
}

/// Texture coordinates by box projection (boxUv): each triangle is projected along its dominant normal axis, and u and v
/// are the other two coordinates over the image's size. Writes six numbers at `out[o..]`.
fn box_uv(src: &[f32], b: usize, size: f64, out: &mut [f32], o: usize) {
    let ux = src[b + 3] as f64 - src[b] as f64;
    let uy = src[b + 4] as f64 - src[b + 1] as f64;
    let uz = src[b + 5] as f64 - src[b + 2] as f64;
    let vx = src[b + 6] as f64 - src[b] as f64;
    let vy = src[b + 7] as f64 - src[b + 1] as f64;
    let vz = src[b + 8] as f64 - src[b + 2] as f64;
    let nx = (uy * vz - uz * vy).abs();
    let ny = (uz * vx - ux * vz).abs();
    let nz = (ux * vy - uy * vx).abs();
    // dominant z: x and y
    let mut iu = 0;
    let mut iv = 1;
    if nx >= ny && nx >= nz {
        // dominant x: y and z
        iu = 1;
        iv = 2;
    } else if ny >= nz {
        // dominant y: x and z
        iu = 0;
        iv = 2;
    }
    for c in 0..3 {
        out[o + 2 * c] = (src[b + 3 * c + iu] as f64 / size) as f32;
        out[o + 2 * c + 1] = (src[b + 3 * c + iv] as f64 / size) as f32;
    }
}

/// One group's part: its triangles (Float32Array values, nine floats each) and whether its faces are recessed.
pub struct Part<'a> {
    pub tris: &'a [f32],
    pub recessed: bool,
}

/// What fillGroup gives: positions, flat normals, and (for a picture) texture coordinates, in the scene's space.
pub struct Filled {
    pub position: Vec<f32>,
    pub normal: Vec<f32>,
    pub uv: Option<Vec<f32>>,
}

/// fillGroup: the group's parts in the scene's space (`offset` in millimetres, z up, then `k` metres per millimetre, and the
/// turn from z up to y up), each triangle's flat normal, and, when `uv_size` is given, its box-projected texture coordinates.
pub fn fill_group(parts: &[Part], offset: [f64; 3], k: f64, uv_size: Option<f64>) -> Filled {
    let total: usize = parts.iter().map(|p| p.tris.len() / 9).sum();
    let mut position = vec![0f32; total * 9];
    let mut normal = vec![0f32; total * 9];
    let mut uv = uv_size.map(|_| vec![0f32; total * 6]);
    let mut t0 = 0usize;
    for part in parts {
        let src = part.tris;
        let tris = src.len() / 9;
        for t in 0..tris {
            let b = t * 9;
            let o = t0 * 9;
            // a recessed face moves back along its normal (millimetres, z up)
            let (mut sx, mut sy, mut sz) = (0.0f64, 0.0f64, 0.0f64);
            if part.recessed {
                let [nx, ny, nz] = unit_normal(src, b, [0.0, 0.0, 1.0]);
                sx = -nx * RECESS_MM;
                sy = -ny * RECESS_MM;
                sz = -nz * RECESS_MM;
            }
            for c in 0..3 {
                let x = src[b + 3 * c] as f64 + offset[0] + sx;
                let y = src[b + 3 * c + 1] as f64 + offset[1] + sy;
                let z = src[b + 3 * c + 2] as f64 + offset[2] + sz;
                // z up to y up: (x, y, z) becomes (x, z, -y), a turn that keeps the winding
                position[o + 3 * c] = (x * k) as f32;
                position[o + 3 * c + 1] = (z * k) as f32;
                position[o + 3 * c + 2] = (-y * k) as f32;
            }
            let [nx, ny, nz] = unit_normal(&position, o, UP);
            for c in 0..3 {
                normal[o + 3 * c] = nx as f32;
                normal[o + 3 * c + 1] = ny as f32;
                normal[o + 3 * c + 2] = nz as f32;
            }
            if let (Some(uv), Some(size)) = (uv.as_mut(), uv_size) {
                box_uv(src, b, size, uv, t0 * 6);
            }
            t0 += 1;
        }
    }
    Filled { position, normal, uv }
}

/// unionOf: the box round several boxes, each six numbers (its least corner, then its greatest); None when there are
/// none. The first box is taken as it is, then each box is folded in with Math.min and Math.max (a NaN corner stays NaN).
pub fn union_of(boxes: &[f64]) -> Option<[f64; 6]> {
    let n = boxes.len() / 6;
    if n == 0 {
        return None;
    }
    let mut out = [0.0f64; 6];
    out.copy_from_slice(&boxes[0..6]);
    for b in 1..n {
        for k in 0..3 {
            out[k] = js::min(out[k], boxes[6 * b + k]);
            out[3 + k] = js::max(out[3 + k], boxes[6 * b + 3 + k]);
        }
    }
    Some(out)
}
