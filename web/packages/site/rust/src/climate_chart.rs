//! The climate chart's frame (packages/site/src/studies/climateChart.ts's climateFrameTs), module 32, op 3201: the temperature
//! scale, the rainfall scale, the sunshine scale, and the points and bar heights of a year's twelve months.
//!
//! Input: [width, height, highs (Float64Array), lows, rain, sun (Float64Array: the sunshine, or empty), sunOn (1 or 0)].
//! Output Float64Array: tsMin, tsMax, tsStep, rsTop, rsStep, sunTop, hasSun, 12, then highs' x and y (12 each), lows' x
//! and y, means' x and y, the rain bars' heights (12), and when hasSun the sunshine bars' heights (12).
//! The points use plot()'s mapping (x0 + ((v - xMin) / (xMax - xMin)) × (x1 - x0), and y the same), so they agree to the bit.
//! Any series that is not twelve months (and a sunshine list that is not twelve when it is in use) is handed back.

use rodeo_format::wasm::to_typescript;
use rodeo_format::{js, Value};

const RAIN_NICE: [f64; 16] = [20.0, 40.0, 50.0, 60.0, 80.0, 100.0, 120.0, 150.0, 200.0, 250.0, 300.0, 400.0, 500.0, 600.0, 800.0, 1000.0];
const RAIN_STEPS: [f64; 6] = [20.0, 50.0, 100.0, 200.0, 500.0, 1000.0];

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => frame(input),
        _ => Err(format!("no operation {own} in climate_chart")),
    }
}

fn number(input: &Value, i: usize) -> Result<f64, String> {
    input.at(i).as_f64().ok_or_else(|| to_typescript("a climate input is not a number"))
}

fn list(input: &Value, i: usize) -> Result<&[f64], String> {
    match input.at(i) {
        Value::F64s(f) => Ok(f),
        _ => Err(to_typescript("a climate list must be a Float64Array")),
    }
}

/// plot()'s x and y for a 0..12 axis across `w` and a value axis from `lo` to `hi` up `h` (both plots start at 0).
fn map_x(v: f64, w: f64) -> f64 {
    0.0 + ((v - 0.0) / (12.0 - 0.0)) * (w - 0.0)
}

fn map_y(v: f64, lo: f64, hi: f64, h: f64) -> f64 {
    0.0 + ((v - lo) / (hi - lo)) * (h - 0.0)
}

fn frame(input: &Value) -> Result<Value, String> {
    let w = number(input, 0)?;
    let h = number(input, 1)?;
    let highs = list(input, 2)?;
    let lows = list(input, 3)?;
    let rain = list(input, 4)?;
    let sun = list(input, 5)?;
    let sun_on = number(input, 6)?;
    let mut out: Vec<f64> = Vec::new();
    layout(w, h, highs, lows, rain, sun, sun_on == 1.0, &mut out)?;
    Ok(Value::F64s(out))
}

/// The fast lane (lib.rs `fast`, op 3201): the same frame from numbers alone, flat: [width, height, sunOn (1 or 0), the twelve
/// highs, the twelve lows, the twelve rains, then the twelve sunshines when sunOn is 1]. Any other length is handed back.
pub fn fast(input: &[f64], out: &mut Vec<f64>) -> bool {
    if input.len() < 39 {
        return false;
    }
    let has_sun = input[2] == 1.0;
    if has_sun && input.len() < 51 {
        return false;
    }
    let sun: &[f64] = if has_sun { &input[39..51] } else { &[] };
    layout(input[0], input[1], &input[3..15], &input[15..27], &input[27..39], sun, has_sun, out).is_ok()
}

/// The frame's numbers, appended to `out` (the same operations in the same order whichever way the months came in).
#[allow(clippy::too_many_arguments)]
fn layout(w: f64, h: f64, highs: &[f64], lows: &[f64], rain: &[f64], sun: &[f64], has_sun: bool, out: &mut Vec<f64>) -> Result<(), String> {
    if highs.len() != 12 || lows.len() != 12 || rain.len() != 12 || (has_sun && sun.len() != 12) {
        return Err(to_typescript("the months come in twelves"));
    }

    // tempScale: a round step, from a round number at or below the lowest low (at most 0) to one above the highest high
    let hi = js::max_of(highs);
    let lo = js::min_of(lows);
    let ts_step = if hi - lo <= 25.0 { 5.0 } else { 10.0 };
    let ts_min = js::min(0.0, (lo / ts_step).floor() * ts_step);
    let ts_max = (hi / ts_step).floor() * ts_step + ts_step;

    // rainScale: the first round top above 110% of the wettest month, and a step giving about eight ticks
    let wet = js::max(0.0, js::max_of(rain));
    let rs_top = RAIN_NICE.iter().copied().find(|&n| n >= wet * 1.1).unwrap_or_else(|| ((wet * 1.1) / 100.0).ceil() * 100.0);
    let rs_step = RAIN_STEPS.iter().copied().find(|&n| n >= rs_top / 8.0).unwrap_or_else(|| (rs_top / 8.0 / 1000.0).ceil() * 1000.0);

    // the sunshine scale (only when it is drawn; an empty list gives the least)
    let sun_top = js::max(100.0, ((js::max_of(sun) * 1.25) / 100.0).ceil() * 100.0);
    let sun_h_scale = 0.14 * w;

    out.extend_from_slice(&[ts_min, ts_max, ts_step, rs_top, rs_step, sun_top, if has_sun { 1.0 } else { 0.0 }, 12.0]);
    for i in 0..12 {
        out.push(map_x(i as f64 + 0.5, w));
        out.push(map_y(highs[i], ts_min, ts_max, h));
    }
    for i in 0..12 {
        out.push(map_x(i as f64 + 0.5, w));
        out.push(map_y(lows[i], ts_min, ts_max, h));
    }
    for i in 0..12 {
        let mean = (highs[i] + lows[i]) / 2.0;
        out.push(map_x(i as f64 + 0.5, w));
        out.push(map_y(mean, ts_min, ts_max, h));
    }
    for &r in rain {
        out.push((r / rs_top) * h);
    }
    if has_sun {
        for &hours in sun {
            out.push((hours / sun_top) * sun_h_scale);
        }
    }
    Ok(())
}
