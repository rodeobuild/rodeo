//! The boundaries between a Soil Profile's layers (src/soilBoundaries.ts's boundariesTs), op 2501: every boundary of the
//! column in one call. Each boundary is `samples` points from the left edge to the right; an inner boundary wobbles by
//! unit(j, 1) and unit(j, 2) (Math.imul's hash, as the TypeScript has it).
//!
//! Input: [width, mmPerMetre, wavy, samples, thicknesses (Float64Array, one per layer)].
//! Output: Float64Array of (x, y) for every point, boundary after boundary (layers + 1 boundaries of `samples` points).

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => boundaries(input),
        _ => Err(format!("no operation {own} in soil_profile")),
    }
}

fn number(input: &Value, i: usize) -> Result<f64, String> {
    input.at(i).as_f64().ok_or_else(|| to_typescript("a soil profile input is not a number"))
}

/// ToInt32 of a whole number (the hash's inputs are whole numbers): the low 32 bits of its integer, as js::to_int32 gives
/// them, but without its float remainder (a software fmod, the slow part of every hash). Other values take js::to_int32.
#[inline]
fn int32(x: f64) -> i32 {
    if x.abs() < 9.0e15 {
        (x.trunc() as i64) as i32
    } else {
        js::to_int32(x)
    }
}

/// unit(a, b) for whole numbers a, b: Math.imul's hash, then the top 32 bits over 2^32 (soilBoundaries.ts's unit).
pub(crate) fn unit(a: f64, b: f64) -> f64 {
    let mut h: i32 = int32(a + 1.0).wrapping_mul(374761393) ^ int32(b + 7.0).wrapping_mul(668265263);
    h = (h ^ ((h as u32) >> 13) as i32).wrapping_mul(1274126177);
    ((h ^ ((h as u32) >> 16) as i32) as u32) as f64 / 4294967296.0
}

fn boundaries(input: &Value) -> Result<Value, String> {
    let width = number(input, 0)?;
    let mm_per_metre = number(input, 1)?;
    let wavy = number(input, 2)?;
    let samples = number(input, 3)?;
    // A whole number of points only: anything else is the TypeScript's to answer
    if !(samples >= 0.0 && samples.fract() == 0.0) {
        return Err(to_typescript("the samples are not a whole number"));
    }
    let thick: &[f64] = match input.at(4) {
        Value::F64s(f) => f,
        _ => return Err(to_typescript("the thicknesses must be a Float64Array")),
    };
    let n = thick.len();
    let mut cum: Vec<f64> = Vec::new();
    cum.push(0.0);
    for &t in thick {
        let last = cum[cum.len() - 1];
        cum.push(last + t);
    }
    let mut out: Vec<f64> = Vec::new();
    for j in 0..=n {
        let base = -cum[j] * mm_per_metre;
        let amp = if j == 0 || j == n {
            0.0
        } else {
            0.18 * wavy * js::min(thick[j - 1], thick[j]) * mm_per_metre
        };
        let p1 = unit(j as f64, 1.0);
        let p2 = unit(j as f64, 2.0);
        for i in 0..samples as usize {
            let s = i as f64 / (samples - 1.0);
            let wob = js::sin(std::f64::consts::PI * s)
                * (0.6 * js::sin(2.0 * std::f64::consts::PI * (1.1 * s + p1)) + 0.4 * js::sin(2.0 * std::f64::consts::PI * (2.3 * s + p2)));
            out.push(width * s);
            out.push(base + amp * wob);
        }
    }
    Ok(Value::F64s(out))
}
