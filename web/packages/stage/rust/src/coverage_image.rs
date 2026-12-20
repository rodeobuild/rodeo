//! coverageMap.ts's paint, as stage module 3's op 306 (photometry::call hands it over): the light coverage map's RGBA,
//! one cell a pixel, row 0 first. Each TypeScript step is kept: the ramp's colour at t (rampAt, a NaN t falls to the last
//! colour), the alpha (rounded with Math.round, zero where t is not above 0), and the stores into a Uint8ClampedArray
//! (NaN and below to 0, above 255 to 255, halves to the even whole number).

use rodeo_format::{js, Value};

const RAMP: [(f64, [f64; 3]); 4] = [
    (0.0, [31.0, 59.0, 255.0]),
    (0.35, [22.0, 179.0, 100.0]),
    (0.7, [255.0, 214.0, 10.0]),
    (1.0, [255.0, 59.0, 31.0]),
];
const FADE: f64 = 0.05;
const ALPHA: f64 = 0.7;

/// A Uint8ClampedArray store.
fn clamp8(v: f64) -> u8 {
    if v.is_nan() || v <= 0.0 {
        0
    } else if v >= 255.0 {
        255
    } else {
        v.round_ties_even() as u8
    }
}

/// rampAt: the colour at t, interpolated between the stops either side; past the last stop (or NaN) it is the last colour.
fn ramp_at(t: f64) -> [f64; 3] {
    for i in 1..RAMP.len() {
        let (hi_at, hi) = RAMP[i];
        if t <= hi_at {
            let (lo_at, lo) = RAMP[i - 1];
            let k = (t - lo_at) / (hi_at - lo_at);
            return [
                lo[0] + (hi[0] - lo[0]) * k,
                lo[1] + (hi[1] - lo[1]) * k,
                lo[2] + (hi[2] - lo[2]) * k,
            ];
        }
    }
    RAMP[RAMP.len() - 1].1
}

/// The map's RGBA bytes from the lux cells and the most lux on the map (`top`).
pub fn paint(lux: &[f32], top: f64) -> Vec<u8> {
    let mut d = vec![0u8; lux.len() * 4];
    for (i, &l) in lux.iter().enumerate() {
        let t = if top > 0.0 { l as f64 / top } else { 0.0 };
        let c = ramp_at(t);
        d[i * 4] = clamp8(c[0]);
        d[i * 4 + 1] = clamp8(c[1]);
        d[i * 4 + 2] = clamp8(c[2]);
        d[i * 4 + 3] = if t > 0.0 {
            clamp8(js::round(255.0 * ALPHA * js::min(1.0, t / FADE)))
        } else {
            0
        };
    }
    d
}

/// The module's entry: input [lux (Float32Array), top].
pub fn call(input: &Value) -> Result<Value, String> {
    let lux = match input.at(0) {
        Value::F32s(a) => a,
        _ => return Err("the lux is a Float32Array".into()),
    };
    let top = input.at(1).as_f64().unwrap_or(f64::NAN);
    Ok(Value::Bytes(paint(lux, top)))
}
