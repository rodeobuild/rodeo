//! cornersOf (src/buildingCorners.ts, the TypeScript) for a batch of elements, op 1094: [pts, counts, frames] ->
//! [origins, cornerCounts, corners].
//!
//! `pts` holds every body's points, x, y, z, one body after another and one job after another: each face's first
//! floor(length / 3) points (its numbers past those are not read, as the TypeScript's loop never reads them). `counts`
//! (u32) holds, per job, its body count and then each body's point count, in the same order. `frames` (f64) holds, per
//! job, the frame it is read in: at.x, at.y, at.z, turn, and mirror (1 when mirrored, else 0).
//!
//! The answer, one entry per job and per body in the same order: `origins` the box's corner, x y z per job; `cornerCounts`
//! each body's unique corner count; `corners` each body's corners, x y z, in the order the TypeScript sorts them.
//!
//! The same numbers as the TypeScript: Math.cos and Math.sin of the turn are the engine's (js::cos, js::sin), Math.min
//! and Math.round are js::min and js::round, and every expression keeps the TypeScript's operation order (f64 throughout,
//! no fused multiply-add). Corners are unique by their rounded place, the first point of a place fixes its position and
//! the last its value, and the corners are sorted by their rounded places: the same as the TypeScript's Map and sort, which
//! give distinct keys within a body, so the sort has no ties to break. A non-finite number anywhere (a NaN or an
//! infinity in the points, the frame, or the box's corner) hands the whole batch to the TypeScript: its comparator and
//! Map keys give those a meaning this port does not copy.

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

/// One body's corner, its place rounded (-0 as 0) and its value (the last point met at that place).
#[derive(Clone, Copy)]
struct Corner {
    key: [f64; 3],
    at: [f64; 3],
}

/// A hash of a rounded place (its bits, normalised: -0 and 0 are one place).
/// The high bits of a rounded integer carry its value (the low bits of its f64 are zero), so each axis is multiplied up
/// and the three rotated into one word, then mixed down: its low bits must differ for places that differ.
#[inline]
fn hash_of(k: &[f64; 3]) -> usize {
    let a = k[0].to_bits().wrapping_mul(0x9E37_79B9_7F4A_7C15);
    let b = k[1].to_bits().wrapping_mul(0xC2B2_AE3D_27D4_EB4F);
    let c = k[2].to_bits().wrapping_mul(0x1656_67B1_9E37_79F9);
    let mut h = a ^ b.rotate_left(23) ^ c.rotate_left(47);
    h ^= h >> 29;
    h = h.wrapping_mul(0xBF58_476D_1CE4_E5B9);
    (h ^ (h >> 32)) as usize
}

/// The corners of one body: `pts` its points already in the frame (x, y, z), each point's place found or made.
/// `table` and `corners` are reused between bodies. Returns the sorted corners in `out`.
fn body_corners(pts: &[f64], lo: [f64; 3], table: &mut Vec<u32>, corners: &mut Vec<Corner>, out: &mut Vec<f64>) -> usize {
    let n = pts.len() / 3;
    let mut cap = 16usize;
    while cap < 2 * n {
        cap *= 2;
    }
    table.clear();
    table.resize(cap, 0);
    corners.clear();
    let mask = cap - 1;
    for q in pts.chunks_exact(3) {
        let x = q[0] - lo[0];
        let y = q[1] - lo[1];
        let z = q[2] - lo[2];
        // Math.round, with -0 as 0 (the same place as +0 in the TypeScript's key)
        let key = [js::round(x) + 0.0, js::round(y) + 0.0, js::round(z) + 0.0];
        let mut s = hash_of(&key) & mask;
        loop {
            let e = table[s];
            if e == 0 {
                corners.push(Corner { key, at: [x, y, z] });
                table[s] = corners.len() as u32;
                break;
            }
            let c = &mut corners[e as usize - 1];
            if c.key == key {
                c.at = [x, y, z];
                break;
            }
            s = (s + 1) & mask;
        }
    }
    corners.sort_unstable_by(|a, b| {
        a.key[0]
            .partial_cmp(&b.key[0])
            .unwrap_or(std::cmp::Ordering::Equal)
            .then(a.key[1].partial_cmp(&b.key[1]).unwrap_or(std::cmp::Ordering::Equal))
            .then(a.key[2].partial_cmp(&b.key[2]).unwrap_or(std::cmp::Ordering::Equal))
    });
    for c in corners.iter() {
        out.extend_from_slice(&c.at);
    }
    corners.len()
}

fn finite(v: f64) -> Result<f64, String> {
    if v.is_finite() {
        Ok(v)
    } else {
        Err(to_typescript("a corner that is not a finite number"))
    }
}

/// The batch: `pts`, `counts`, `frames` as the module's header describes them.
pub fn corners_batch(pts: &[f64], counts: &[u32], frames: &[f64]) -> Result<(Vec<f64>, Vec<u32>, Vec<f64>), String> {
    if frames.len() % 5 != 0 {
        return Err("frames that are not five numbers a job".to_string());
    }
    let jobs = frames.len() / 5;
    let mut origins: Vec<f64> = Vec::with_capacity(3 * jobs);
    let mut corner_counts: Vec<u32> = Vec::new();
    let mut corners_out: Vec<f64> = Vec::with_capacity(pts.len() / 8);
    let mut table: Vec<u32> = Vec::new();
    let mut corners: Vec<Corner> = Vec::new();
    let mut moved: Vec<f64> = Vec::new();
    let mut ci = 0usize;
    let mut pi = 0usize;
    for j in 0..jobs {
        let f = &frames[5 * j..5 * j + 5];
        let nb = *counts.get(ci).ok_or("counts that run short")? as usize;
        ci += 1;
        let body_counts = counts.get(ci..ci + nb).ok_or("counts that run short")?;
        ci += nb;
        let total: usize = body_counts.iter().map(|&c| c as usize).sum();
        let span = pts.get(pi..pi + 3 * total).ok_or("points that run short")?;
        pi += 3 * total;
        let (at_x, at_y, at_z) = (f[0], f[1], f[2]);
        let turn = f[3];
        let mirror = f[4] != 0.0;
        if !(at_x.is_finite() && at_y.is_finite() && at_z.is_finite() && turn.is_finite()) {
            return Err(to_typescript("a frame that is not finite"));
        }
        // Math.cos and Math.sin of the turn, and the mirror's sign, as cornersOf has them
        let (c, n) = (js::cos(turn), js::sin(turn));
        let m = if mirror { -1.0 } else { 1.0 };
        // every point in the frame, and the box's least corner over all of the element's bodies
        moved.clear();
        let mut lo = [f64::INFINITY; 3];
        for q in span.chunks_exact(3) {
            let dx = q[0] - at_x;
            let dy = q[1] - at_y;
            let x = finite(m * (dx * c + dy * n))?;
            let y = finite(dy * c - dx * n)?;
            let z = finite(q[2] - at_z)?;
            lo[0] = js::min(lo[0], x);
            lo[1] = js::min(lo[1], y);
            lo[2] = js::min(lo[2], z);
            moved.extend_from_slice(&[x, y, z]);
        }
        // the box's corner back in the world (the TypeScript's origin)
        let origin = [finite(at_x + m * lo[0] * c - lo[1] * n)?, finite(at_y + m * lo[0] * n + lo[1] * c)?, finite(at_z + lo[2])?];
        origins.extend_from_slice(&origin);
        // the bodies one after another, each's corners from its own points
        let mut at = 0usize;
        for &cnt in body_counts {
            let cnt = cnt as usize;
            let body = &moved[3 * at..3 * (at + cnt)];
            at += cnt;
            let made = body_corners(body, lo, &mut table, &mut corners, &mut corners_out);
            corner_counts.push(made as u32);
        }
    }
    Ok((origins, corner_counts, corners_out))
}

pub fn call(input: &Value) -> Result<Value, String> {
    let pts: &[f64] = match input.at(0) {
        Value::F64s(v) => v,
        _ => return Err("points that are not a Float64Array".to_string()),
    };
    let counts: &[u32] = match input.at(1) {
        Value::U32s(v) => v,
        _ => return Err("counts that are not a Uint32Array".to_string()),
    };
    let frames: &[f64] = match input.at(2) {
        Value::F64s(v) => v,
        _ => return Err("frames that are not a Float64Array".to_string()),
    };
    let (origins, corner_counts, corners) = corners_batch(pts, counts, frames)?;
    Ok(Value::Arr(vec![Value::F64s(origins), Value::U32s(corner_counts), Value::F64s(corners)]))
}
