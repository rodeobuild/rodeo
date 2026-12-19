//! The daylight study's sun over a year (packages/site/src/daylight.ts's sunRowsTs), module 27.
//!
//! Op 2701: input [year, latitude, longitude, zone, altitudes (Float64Array), dates (Float64Array: the month and day
//! of each day, as pairs)]. Output Float64Array, day after day: the day's noon (sunDay's), then for each altitude a code
//! (0 the sun crosses it, 1 it stays above all day, 2 it stays below), the clock hour it rises and the hour it sets
//! (both 0 unless it crosses). The sun is astro's sun_day (module 18's maths) and the crossing is sunDay's crossingOf,
//! to the bit.

use rodeo_astro::astro::sun_day;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{js, Value};

const RAD: f64 = std::f64::consts::PI / 180.0;

/// astro's degree sine and cosine: Math.sin(deg * RAD)
fn sin(deg: f64) -> f64 {
    js::sin(deg * RAD)
}

fn cos(deg: f64) -> f64 {
    js::cos(deg * RAD)
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => sun_rows(input),
        2 => noon_altitudes(input),
        _ => Err(format!("no operation {own} in daylight")),
    }
}

/// Op 2702: input [latitude, longitude, zone, dates (Float64Array: year, month and day of each date, as triples)].
/// Output Float64Array: each date's sun at noon, its altitude clamped at 0 (Math.max(0, sunDay's noonAltitude)).
fn noon_altitudes(input: &Value) -> Result<Value, String> {
    let latitude = number(input, 0)?;
    let longitude = number(input, 1)?;
    let zone = number(input, 2)?;
    let dates = list(input, 3)?;
    if dates.len() % 3 != 0 {
        return Err(to_typescript("the dates come in triples"));
    }
    let mut out: Vec<f64> = Vec::with_capacity(dates.len() / 3);
    for d in dates.chunks_exact(3) {
        let (_dec, _eot, _noon, noon_altitude) = sun_day(d[0], d[1], d[2], latitude, longitude, zone)?;
        out.push(js::max(0.0, noon_altitude));
    }
    Ok(Value::F64s(out))
}

fn number(input: &Value, i: usize) -> Result<f64, String> {
    input.at(i).as_f64().ok_or_else(|| to_typescript("a daylight input is not a number"))
}

fn list(input: &Value, i: usize) -> Result<&[f64], String> {
    match input.at(i) {
        Value::F64s(f) => Ok(f),
        _ => Err(to_typescript("a daylight list must be a Float64Array")),
    }
}

fn sun_rows(input: &Value) -> Result<Value, String> {
    let year = number(input, 0)?;
    let latitude = number(input, 1)?;
    let longitude = number(input, 2)?;
    let zone = number(input, 3)?;
    let altitudes = list(input, 4)?;
    let dates = list(input, 5)?;
    if dates.len() % 2 != 0 {
        return Err(to_typescript("the dates come in pairs"));
    }
    let days = dates.len() / 2;
    let mut out: Vec<f64> = Vec::with_capacity(days * (1 + 3 * altitudes.len()));
    for d in 0..days {
        let (dec, _eot, noon, _noon_altitude) = sun_day(year, dates[2 * d], dates[2 * d + 1], latitude, longitude, zone)?;
        out.push(noon);
        for &altitude in altitudes {
            // crossingOf: the sun's hour angle at the altitude, from the declination at that day's noon
            let c = (sin(altitude) - sin(latitude) * sin(dec)) / (cos(latitude) * cos(dec));
            if c <= -1.0 {
                out.extend_from_slice(&[1.0, 0.0, 0.0]);
            } else if c >= 1.0 {
                out.extend_from_slice(&[2.0, 0.0, 0.0]);
            } else {
                let half = js::acos(c) / RAD / 15.0;
                out.extend_from_slice(&[0.0, noon - half, noon + half]);
            }
        }
    }
    Ok(Value::F64s(out))
}
