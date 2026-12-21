//! pointsBox.ts in Rust (op 1470): the least and greatest x, y and z over a flat list of x, y, z triples, as
//! rotate3d.ts's selectionBox made it with Math.min and Math.max.
//!
//!   1470 pointsBox(xyz) -> Float64Array of six: lo x, y, z then hi x, y, z
//!
//! The list is whole triples (the TypeScript leaves out a part short of one). Math.min and Math.max are followed as
//! they are: a NaN in any value gives NaN from then on, and -0 is the least of 0 and -0 (js_min / js_max). A list
//! that is not numbers is handed to the TypeScript.

use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

type R<T> = Result<T, String>;

/// Math.min(a, b): NaN if either is NaN, and -0 below +0.
fn js_min(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        return f64::NAN;
    }
    if a == 0.0 && b == 0.0 {
        return if a.is_sign_negative() { a } else { b };
    }
    if a < b {
        a
    } else {
        b
    }
}

/// Math.max(a, b): NaN if either is NaN, and +0 above -0.
fn js_max(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        return f64::NAN;
    }
    if a == 0.0 && b == 0.0 {
        return if a.is_sign_positive() { a } else { b };
    }
    if a > b {
        a
    } else {
        b
    }
}

/// The box of `xyz`'s triples: [lo x, lo y, lo z, hi x, hi y, hi z], Infinity and -Infinity when there is no point.
pub fn points_box(xyz: &[f64]) -> [f64; 6] {
    box_of(xyz.chunks_exact(3).map(|p| [p[0], p[1], p[2]]))
}

/// The same box over f32 values, each read as the f64 it is (every f32 is one exactly): no copy of the list is made.
pub fn points_box_f32(xyz: &[f32]) -> [f64; 6] {
    box_of(xyz.chunks_exact(3).map(|p| [p[0] as f64, p[1] as f64, p[2] as f64]))
}

fn box_of(points: impl Iterator<Item = [f64; 3]>) -> [f64; 6] {
    let mut lo = [f64::INFINITY; 3];
    let mut hi = [f64::NEG_INFINITY; 3];
    for p in points {
        for k in 0..3 {
            lo[k] = js_min(lo[k], p[k]);
            hi[k] = js_max(hi[k], p[k]);
        }
    }
    [lo[0], lo[1], lo[2], hi[0], hi[1], hi[2]]
}

fn numbers(v: &Value) -> R<Vec<f64>> {
    match v.nums() {
        Some(xs) => Ok(xs),
        None => Err(to_typescript("points that are not numbers")),
    }
}

pub fn call(op: u32, input: &Value) -> R<Value> {
    match op {
        1470 => {
            // a selection of Float32Arrays comes across as f32 (pointsBox.ts): read in place, no list of f64 made
            if let Value::F32s(xyz) = input.at(0) {
                if xyz.len() % 3 != 0 {
                    return Err(to_typescript("points that are not whole x, y, z triples"));
                }
                return Ok(Value::F64s(points_box_f32(xyz).to_vec()));
            }
            let xyz = numbers(input.at(0))?;
            if xyz.len() % 3 != 0 {
                return Err(to_typescript("points that are not whole x, y, z triples"));
            }
            Ok(Value::F64s(points_box(&xyz).to_vec()))
        }
        _ => Err(format!("no operation {op}")),
    }
}
