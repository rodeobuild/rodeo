//! ../../src/modelBuild.ts in Rust (geom module 85): the 3D model build's per-triangle and per-edge loops, step for step.
//!   8501 pickChunks(xyz, runs, chunk) -> [start, end, obj (U32s), box (F32s, six a chunk), whole (F64s, six a run)]
//!        xyz: the group's corners (F32s), nine numbers a triangle; runs: flat [start, end, obj] per run (F64s);
//!        chunk: the triangles a chunk takes (a positive whole number). A corner past the end reads as NaN, as
//!        undefined does in the TypeScript. A run whose start or end is not a whole number, or whose end is below its
//!        start (a count the TypeScript cannot allocate), goes back to the TypeScript (to_typescript).
//!   8502 faceNormals(positions) -> Bytes: one signed byte a corner (Int8Array's bytes), 127 times the unit normal.
//!   8503 boxUvs(tris, size) -> F32s: six numbers a triangle (ceil(len / 9) of them), box projected over size.
//!   8504 lineDistances(p) -> F32s: one number a point (floor(len / 3)), the distance along each segment's run.
//! Each op keeps the TypeScript's arithmetic and order. A value written to a Float32Array or Int8Array is rounded (or
//! converted) as the typed array does. Math.round, Math.hypot and Math.min/max go through rodeo_format::js.

use std::borrow::Cow;

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

type Res<T> = Result<T, String>;

/// A list of numbers from a typed array (f64) or a plain list of numbers (Nums), as f64 values.
fn f64s_of(v: &Value) -> Res<Cow<'_, [f64]>> {
    match v {
        Value::F64s(a) => Ok(Cow::Borrowed(a.as_slice())),
        Value::Nums(a) => Ok(Cow::Borrowed(a.as_slice())),
        _ => Err(to_typescript("a list of numbers the module does not take")),
    }
}

/// The corners of a face group or of a line set (Float32Array). A plain list is cast to f32 (it came from one).
fn f32s_of(v: &Value) -> Res<Cow<'_, [f32]>> {
    match v {
        Value::F32s(a) => Ok(Cow::Borrowed(a.as_slice())),
        Value::Nums(a) => Ok(Cow::Owned(a.iter().map(|x| *x as f32).collect())),
        _ => Err(to_typescript("corners that are not a Float32Array")),
    }
}

/// A corner's value as a JavaScript read of a typed array gives it: NaN past the end.
#[inline]
fn at(xyz: &[f32], i: usize) -> f64 {
    match xyz.get(i) {
        Some(v) => *v as f64,
        None => f64::NAN,
    }
}

type Picks = (Vec<u32>, Vec<u32>, Vec<u32>, Vec<f32>, Vec<f64>);

/// pickBoxesTs's loops: the chunk boxes of each run and each run's whole box.
fn pick_chunks(xyz: &[f32], runs: &[f64], chunk: f64) -> Res<Picks> {
    // the TypeScript allocates Math.ceil((end - start) / chunk) chunks a run, and writes them from `start` in steps of
    // `chunk`: whole numbers only, with end at or above start, keep the two the same; anything else is the TypeScript's
    if !(chunk >= 1.0 && chunk.fract() == 0.0 && chunk.is_finite()) || runs.len() % 3 != 0 {
        return Err(to_typescript("a chunk size or run list the TypeScript sizes itself"));
    }
    for r in runs.chunks_exact(3) {
        let ok = r[0].is_finite() && r[1].is_finite() && r[0].fract() == 0.0 && r[1].fract() == 0.0 && r[1] >= r[0];
        if !ok {
            return Err(to_typescript("a run the TypeScript sizes or writes itself"));
        }
    }
    let mut start = Vec::new();
    let mut end = Vec::new();
    let mut obj = Vec::new();
    let mut bx: Vec<f32> = Vec::new();
    let mut whole: Vec<f64> = Vec::with_capacity(runs.len() / 3 * 6);
    for r in runs.chunks_exact(3) {
        let (run_start, run_end, run_obj) = (r[0], r[1], r[2]);
        let mut w = [f64::INFINITY, f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY];
        let mut t = run_start;
        while t < run_end {
            let stop = js::min(run_end, t + chunk);
            let (mut x0, mut y0, mut z0) = (f64::INFINITY, f64::INFINITY, f64::INFINITY);
            let (mut x1, mut y1, mut z1) = (f64::NEG_INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
            let mut i = t * 9.0;
            while i < stop * 9.0 {
                let idx = i as usize;
                let x = at(xyz, idx);
                let y = at(xyz, idx + 1);
                let z = at(xyz, idx + 2);
                if x < x0 {
                    x0 = x;
                }
                if x > x1 {
                    x1 = x;
                }
                if y < y0 {
                    y0 = y;
                }
                if y > y1 {
                    y1 = y;
                }
                if z < z0 {
                    z0 = z;
                }
                if z > z1 {
                    z1 = z;
                }
                i += 3.0;
            }
            start.push(js::to_uint32(t));
            end.push(js::to_uint32(stop));
            obj.push(js::to_uint32(run_obj));
            bx.extend_from_slice(&[x0 as f32, y0 as f32, z0 as f32, x1 as f32, y1 as f32, z1 as f32]);
            w[0] = js::min(w[0], x0);
            w[1] = js::min(w[1], y0);
            w[2] = js::min(w[2], z0);
            w[3] = js::max(w[3], x1);
            w[4] = js::max(w[4], y1);
            w[5] = js::max(w[5], z1);
            t += chunk;
        }
        whole.extend_from_slice(&w);
    }
    Ok((start, end, obj, bx, whole))
}

/// faceNormalsTs: one signed byte a corner, the unit normal times 127 (a sliver straight up).
fn face_normals(xyz: &[f32]) -> Vec<u8> {
    let n = xyz.len();
    let mut out = vec![0u8; n];
    let mut i = 0usize;
    while i < n {
        let p = |k: usize| at(xyz, i + k);
        let ux = p(3) - p(0);
        let uy = p(4) - p(1);
        let uz = p(5) - p(2);
        let vx = p(6) - p(0);
        let vy = p(7) - p(1);
        let vz = p(8) - p(2);
        let nx = uy * vz - uz * vy;
        let ny = uz * vx - ux * vz;
        let nz = ux * vy - uy * vx;
        let len = js::hypot3(nx, ny, nz);
        let (x, y, z) = if len > 0.0 { (nx / len, ny / len, nz / len) } else { (0.0, 0.0, 1.0) };
        for k in (0..9).step_by(3) {
            let vals = [js::round(x * 127.0), js::round(y * 127.0), js::round(z * 127.0)];
            for (j, v) in vals.iter().enumerate() {
                let at_index = i + k + j;
                if at_index < n {
                    out[at_index] = js::to_int32(*v) as i8 as u8;
                }
            }
        }
        i += 9;
    }
    out
}

/// boxUvsTs: six numbers a triangle (box projection over `size`); the triangle count is ceil(len / 9).
fn box_uvs(tris: &[f32], size: f64) -> Vec<f32> {
    let n = tris.len();
    let mut out = Vec::with_capacity(n.div_ceil(9) * 6);
    let mut t = 0usize;
    while t < n {
        let p = |k: usize| at(tris, t + k);
        let ux = p(3) - p(0);
        let uy = p(4) - p(1);
        let uz = p(5) - p(2);
        let vx = p(6) - p(0);
        let vy = p(7) - p(1);
        let vz = p(8) - p(2);
        let nx = (uy * vz - uz * vy).abs();
        let ny = (uz * vx - ux * vz).abs();
        let nz = (ux * vy - uy * vx).abs();
        let (iu, iv) = if nx >= ny && nx >= nz {
            (1usize, 2usize)
        } else if ny >= nz {
            (0usize, 2usize)
        } else {
            (0usize, 1usize)
        };
        for k in 0..3 {
            out.push((p(3 * k + iu) / size) as f32);
            out.push((p(3 * k + iv) / size) as f32);
        }
        t += 9;
    }
    out
}

/// lineDistancesTs: one number a point, the distance along the run of segments.
fn line_distances(p: &[f32]) -> Vec<f32> {
    let n = (p.len() / 6) * 2;
    let mut d = vec![0f32; p.len() / 3];
    let mut v = 0usize;
    while v < n {
        let a = v * 3;
        let at_a = |k: usize| p[a + k] as f64;
        let joined = v > 0 && at_a(0) == p[a - 3] as f64 && at_a(1) == p[a - 2] as f64 && at_a(2) == p[a - 1] as f64;
        d[v] = if joined { d[v - 1] } else { 0.0 };
        let len = js::hypot3(at_a(3) - at_a(0), at_a(4) - at_a(1), at_a(5) - at_a(2));
        d[v + 1] = (d[v] as f64 + len) as f32;
        v += 2;
    }
    d
}

pub fn call(own: u32, input: Value) -> Res<Value> {
    match own {
        1 => {
            let xyz = f32s_of(input.at(0))?;
            let runs = f64s_of(input.at(1))?;
            let chunk = match input.at(2).as_f64() {
                Some(c) => c,
                None => return Err(to_typescript("a chunk size that is not a number")),
            };
            let (start, end, obj, bx, whole) = pick_chunks(&xyz, &runs, chunk)?;
            Ok(Value::Arr(vec![
                Value::U32s(start),
                Value::U32s(end),
                Value::U32s(obj),
                Value::F32s(bx),
                Value::F64s(whole),
            ]))
        }
        2 => {
            let xyz = f32s_of(input.at(0))?;
            Ok(Value::Bytes(face_normals(&xyz)))
        }
        3 => {
            let tris = f32s_of(input.at(0))?;
            let size = match input.at(1).as_f64() {
                Some(s) => s,
                None => return Err(to_typescript("a size that is not a number")),
            };
            Ok(Value::F32s(box_uvs(&tris, size)))
        }
        4 => {
            let p = f32s_of(input.at(0))?;
            Ok(Value::F32s(line_distances(&p)))
        }
        _ => Err(format!("no operation {own}")),
    }
}
