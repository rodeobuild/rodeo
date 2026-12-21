//! pointsBox.ts in Rust (op 1470): the least and greatest x, y and z over a flat list of x, y, z triples, as
//! rotate3d.ts's selectionBox made it with Math.min and Math.max.
//!
//!   1470 pointsBox(xyz) -> Float64Array of six: lo x, y, z then hi x, y, z
//!   1478 pointsBoxRoom([at, n]) -> the same six, the n f32s at byte `at` of the module's memory (a wasm.room the
//!        TypeScript wrote its selection's triples into, once, from the arrays: no message copy of them)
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
///
/// The same answer as the JS min and max fold (box_of), without a branch per value. Each value becomes an integer key that
/// orders as the float does, with -0 below +0 (the bits, with the lower 31 flipped when the sign is set), so the least
/// and greatest are integer compares; a flag records a NaN on an axis, which makes that axis's corners NaN from then on,
/// as js_min and js_max do.
pub fn points_box_f32(xyz: &[f32]) -> [f64; 6] {
    let mut lo = [key(f32::INFINITY); 3];
    let mut hi = [key(f32::NEG_INFINITY); 3];
    let mut nan = [false; 3];
    for p in xyz.chunks_exact(3) {
        for k in 0..3 {
            let v = p[k];
            let g = key(v);
            lo[k] = if g < lo[k] { g } else { lo[k] };
            hi[k] = if g > hi[k] { g } else { hi[k] };
            nan[k] |= v.is_nan();
        }
    }
    let mut out = [0.0f64; 6];
    for k in 0..3 {
        out[k] = if nan[k] { f64::NAN } else { unkey(lo[k]) as f64 };
        out[3 + k] = if nan[k] { f64::NAN } else { unkey(hi[k]) as f64 };
    }
    out
}

/// A float's order-preserving integer: the bits, with the 31 bits below the sign flipped when the sign is set. -0 is -1
/// and +0 is 0, so -0 sorts below +0 and the rest of the order is the float's.
#[inline]
fn key(v: f32) -> i32 {
    let b = v.to_bits() as i32;
    b ^ (((b >> 31) as u32) >> 1) as i32
}

/// The float of a key (key is its own inverse).
#[inline]
fn unkey(k: i32) -> f32 {
    f32::from_bits((k ^ (((k >> 31) as u32) >> 1) as i32) as u32)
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

/// pointsBoxRoom([at, n]) (op 1478): the box of the n f32s at byte `at`, whole triples, read in place (pointsBox.ts's
/// pointsBoxRoom writes them into the room before the call and frees the room after it).
///
/// # Safety
/// The TypeScript wrote the n f32s at `at` before the call and does not touch the room during it.
fn points_box_room(input: &Value) -> R<Value> {
    let at = input.at(0).as_f64().ok_or_else(|| to_typescript("the room is not a number"))? as usize;
    let n = input.at(1).as_f64().ok_or_else(|| to_typescript("the count is not a number"))? as usize;
    if n % 3 != 0 {
        return Err(to_typescript("points that are not whole x, y, z triples"));
    }
    if n == 0 {
        return Ok(Value::F64s(points_box_f32(&[]).to_vec()));
    }
    if at == 0 || at % 4 != 0 {
        return Err(to_typescript("the room is empty or not aligned to 4 bytes"));
    }
    // SAFETY: see the function's safety note; the room holds n f32s from an aligned address
    let xyz = unsafe { std::slice::from_raw_parts(at as *const f32, n) };
    Ok(Value::F64s(points_box_f32(xyz).to_vec()))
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
        1478 => points_box_room(input),
        _ => Err(format!("no operation {op}")),
    }
}
