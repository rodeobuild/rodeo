//! parasolid.ts's triangle maths in Rust (probes 552-554): xtScale, fitXt and facesArea, step for step. The rest of
//! parasolid.ts is the queue of bodies waiting for cadmpeg's faces, the generation and the listeners (state and callbacks
//! into the editor), so it stays in the TypeScript.

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

type R<T> = Result<T, String>;

const BOX_TOL: f64 = 0.01;
const BOW_TOL: f64 = 0.03;

/// A body's box: min and max, each a Vec3.
pub struct Box3 {
    pub min: [f64; 3],
    pub max: [f64; 3],
}

/// Triangles as the TypeScript gives them: a Float64Array (or a plain number list for facesArea).
fn floats(v: &Value) -> R<&[f64]> {
    match v {
        Value::F64s(x) | Value::Nums(x) => Ok(x.as_slice()),
        // an empty list crosses as an empty array
        Value::Arr(a) if a.is_empty() => Ok(&[]),
        _ => Err(to_typescript("triangles that are not a list of numbers")),
    }
}

fn vec3(v: &Value) -> R<[f64; 3]> {
    match v.nums() {
        Some(n) if n.len() == 3 => Ok([n[0], n[1], n[2]]),
        _ => Err(to_typescript("a box corner that is not three numbers")),
    }
}

fn box_of(v: &Value) -> R<Box3> {
    Ok(Box3 { min: vec3(v.get("min"))?, max: vec3(v.get("max"))? })
}

/// boundsOf: the least and greatest of each coordinate over the triangles' numbers (a flat list, x y z in turn).
fn bounds_of(tris: &[f64]) -> ([f64; 3], [f64; 3]) {
    let mut lo = [f64::INFINITY; 3];
    let mut hi = [f64::NEG_INFINITY; 3];
    for (i, &v) in tris.iter().enumerate() {
        let k = i % 3;
        lo[k] = js::min(lo[k], v);
        hi[k] = js::max(hi[k], v);
    }
    (lo, hi)
}

/// diagonal: the diagonal of a box's extent, or NaN when it has none.
fn diagonal(lo: &[f64; 3], hi: &[f64; 3]) -> f64 {
    let d = js::hypot3(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
    if d > 0.0 && d < f64::INFINITY {
        d
    } else {
        f64::NAN
    }
}

/// xtScale: the power of ten nearest the ratio of the body's box diagonal to the mesh's (NaN when either has no size).
pub fn xt_scale(tris: &[f64], b: &Box3) -> f64 {
    let (lo, hi) = bounds_of(tris);
    let diag_t = diagonal(&lo, &hi);
    let diag_p = diagonal(&b.min, &b.max);
    if diag_t.is_nan() || diag_p.is_nan() {
        return f64::NAN;
    }
    js::pow(10.0, js::round(js::log10(diag_p / diag_t)))
}

/// fitXt: the triangles in Rodeo's millimetres, or None; kept only when the scaled box agrees with the body's box within
/// BOX_TOL of its diagonal at both corners, or reaches past it by no more than BOW_TOL.
pub fn fit_xt(tris: &[f64], b: &Box3) -> Option<Vec<f64>> {
    if tris.len() < 9 {
        return None;
    }
    let scale = xt_scale(tris, b);
    if scale.is_nan() {
        return None;
    }
    let (lo, hi) = bounds_of(tris);
    let tol = BOX_TOL * diagonal(&b.min, &b.max);
    let bow = BOW_TOL * diagonal(&b.min, &b.max);
    for k in 0..3 {
        let under = b.min[k] - lo[k] * scale;
        let over = hi[k] * scale - b.max[k];
        if !(under >= -tol && under <= bow && over >= -tol && over <= bow) {
            return None;
        }
    }
    if scale == 1.0 {
        Some(tris.to_vec())
    } else {
        Some(tris.iter().map(|v| v * scale).collect())
    }
}

/// facesArea: the area of triangles given as 9 numbers each.
pub fn faces_area(t: &[f64]) -> f64 {
    let mut a = 0.0;
    let mut i = 0;
    while i + 8 < t.len() {
        let ux = t[i + 3] - t[i];
        let uy = t[i + 4] - t[i + 1];
        let uz = t[i + 5] - t[i + 2];
        let vx = t[i + 6] - t[i];
        let vy = t[i + 7] - t[i + 1];
        let vz = t[i + 8] - t[i + 2];
        a += js::hypot3(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2.0;
        i += 9;
    }
    a
}

/// Ops 552-554: the probes for parasolid.ts (readers.rs routes them here).
///   552  xtScale(tris, box)  -> number
///   553  fitXt(tris, box)    -> Float64Array | null
///   554  facesArea(t)        -> number
pub fn probe(op: u32, input: &Value) -> R<Value> {
    Ok(match op {
        552 => Value::Num(xt_scale(floats(input.at(0))?, &box_of(input.at(1))?)),
        553 => match fit_xt(floats(input.at(0))?, &box_of(input.at(1))?) {
            Some(v) => Value::F64s(v),
            None => Value::Null,
        },
        554 => Value::Num(faces_area(floats(input.at(0))?)),
        _ => return Err(format!("no parasolid operation {op}")),
    })
}
