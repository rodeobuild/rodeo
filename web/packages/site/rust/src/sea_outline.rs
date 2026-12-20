//! The tide forces picture's sea outline (packages/site/src/seaOutline.ts's seaOutlineTs, module 27, op 2708).
//!
//! Input: [M, S, a, size] (the two pulls in metres, the phase angle in degrees, the picture's size). Output: a
//! Float64Array of 72 x, y pairs, the sea's outline in paper mm about the Earth's centre, in the order of the angles.

use rodeo_format::wasm::to_typescript;
use rodeo_format::{js, Value};

const EARTH: f64 = 0.085;
const EARTH_OVER_SEA: f64 = 0.6;
const EXAGGERATION: f64 = 0.34;
const SEA_POINTS: usize = 72;

pub fn call(input: &Value) -> Result<Value, String> {
    let (big_m, big_s) = (number(input, 0)?, number(input, 1)?);
    let a = number(input, 2)?;
    let size = number(input, 3)?;
    let r_mean = (EARTH * size) / EARTH_OVER_SEA;
    let m = big_m / (big_m + big_s);
    let s = big_s / (big_m + big_s);
    let rad = std::f64::consts::PI / 180.0;
    let mut xy: Vec<f64> = Vec::with_capacity(2 * SEA_POINTS);
    for i in 0..SEA_POINTS {
        let theta = (360.0 * i as f64) / SEA_POINTS as f64;
        let factor = 1.0 + EXAGGERATION * (m * js::cos(2.0 * (theta - a) * rad) + s * js::cos(2.0 * theta * rad));
        let r = r_mean * factor;
        let t = (theta * std::f64::consts::PI) / 180.0;
        xy.push(0.0 + r * js::cos(t));
        xy.push(0.0 + r * js::sin(t));
    }
    Ok(Value::F64s(xy))
}

fn number(input: &Value, i: usize) -> Result<f64, String> {
    input.at(i).as_f64().ok_or_else(|| to_typescript("a sea outline input is not a number"))
}
