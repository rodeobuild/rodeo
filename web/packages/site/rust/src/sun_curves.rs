//! The sun curves of a Sun Path study (src/sunCurves.ts's sunCurvesTs), op 2401: every curve of one diagram in one call.
//! A curve is a list of (declination, solar hour) pairs; the sun at each pair is astro's solar sky (the same maths as
//! astro.wasm's solarSkyMany, rodeo_astro::astro::solar_sky), and a pair the sun is above the horizon at (altitude >= 0,
//! NaN counts as below, as in the TypeScript) becomes a point on the sky's plan: compass(origin, R × radial(altitude),
//! azimuth, north).
//!
//! Input: [projection (0 stereographic, 1 equidistant, 2 orthographic), R, north, latitude, declinations (Float64Array),
//! solar hours (Float64Array), pairs per curve (Float64Array; whole numbers adding up to the length of the two lists)].
//! Output: [points (Float64Array, x and y of each point above the horizon, curve after curve), points per curve
//! (Float64Array), altitude of every pair (Float64Array), azimuth of every pair (Float64Array)].

use rodeo_astro::astro::{rev, solar_sky, wrap180};
use rodeo_format::{js, Value};

/// astro's RAD (degrees to radians), the same value as rodeo_astro's.
const RAD: f64 = std::f64::consts::PI / 180.0;

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => curves(input),
        2 => sweep(input),
        _ => Err(format!("no operation {own} in sun_curves")),
    }
}

/// The sky sweep of a Sun Chart (src/sunSweep.ts's sunSweepTs), op 2402: every column across the chart, the lowest and
/// highest altitude the sun reaches there over a year's declinations (121 steps across ±tilt) and 1,441 solar times.
/// Input: [latitude, tilt, columns]. Output: Float64Array of (x, low, high) for each column the sun reaches (high >= 0),
/// column after column.
fn sweep(input: &Value) -> Result<Value, String> {
    let latitude = number(input, 0, "the latitude")?;
    let tilt = number(input, 1, "the tilt")?;
    let columns = number(input, 2, "the columns")?;
    if !(columns >= 1.0 && columns.fract() == 0.0 && columns <= 100_000.0) {
        return Err("the columns are not a whole number".into());
    }
    let columns = columns as usize;
    let (min, max) = if latitude >= 0.0 { (0.0, 360.0) } else { (-180.0, 180.0) };
    let mut low = vec![f64::INFINITY; columns];
    let mut high = vec![f64::NEG_INFINITY; columns];
    // astro's solar sky (rodeo_astro::astro::solar_sky) with every sin and cos of the latitude, the declination and the hour
    // angle taken once: each is the same call on the same number, so the same bits, and a js trig call (a host call
    // into the engine) is what made the sweep slow. Each product is formed in solar_sky's order.
    let (sin_lat, cos_lat) = (js::sin(latitude * RAD), js::cos(latitude * RAD));
    let mut sin_ha = [0.0f64; 1441];
    let mut cos_ha = [0.0f64; 1441];
    for i in 0..=1440usize {
        let ha = 15.0 * ((i as f64 / 60.0) - 12.0);
        sin_ha[i] = js::sin(ha * RAD);
        cos_ha[i] = js::cos(ha * RAD);
    }
    for d in 0..=120u32 {
        let dec = -tilt + (2.0 * tilt * d as f64) / 120.0;
        let (sin_dec, cos_dec) = (js::sin(dec * RAD), js::cos(dec * RAD));
        let sd_sl = sin_lat * sin_dec;
        let cd_cl = cos_lat * cos_dec;
        let sd_cl = sin_dec * cos_lat;
        let cd_sl = cos_dec * sin_lat;
        for i in 0..=1440usize {
            let altitude = js::asin(js::max(-1.0, js::min(1.0, sd_sl + cd_cl * cos_ha[i]))) / RAD;
            if altitude < 0.0 {
                continue;
            }
            let y = -sin_ha[i] * cos_dec;
            let x = sd_cl - cd_sl * cos_ha[i];
            let azimuth = rev(js::atan2(y, x) / RAD);
            let bearing = if latitude >= 0.0 { rev(azimuth) } else { wrap180(azimuth) };
            let k = js::min((columns - 1) as f64, (((bearing - min) / (max - min)) * columns as f64).floor());
            // NaN (and anything below 0) is not a column: the TypeScript's array takes it as a property, not an entry
            if !(k >= 0.0) {
                continue;
            }
            let k = k as usize;
            low[k] = js::min(low[k], altitude);
            high[k] = js::max(high[k], altitude);
        }
    }
    let mut out: Vec<f64> = Vec::with_capacity(3 * columns);
    for k in 0..columns {
        if high[k] >= 0.0 {
            out.push(min + ((k as f64 + 0.5) * (max - min)) / columns as f64);
            out.push(low[k]);
            out.push(high[k]);
        }
    }
    Ok(Value::F64s(out))
}

fn number(input: &Value, i: usize, what: &str) -> Result<f64, String> {
    input.at(i).as_f64().ok_or_else(|| format!("{what} is not a number"))
}

fn list<'a>(input: &'a Value, i: usize, what: &str) -> Result<&'a [f64], String> {
    match input.at(i) {
        Value::F64s(f) => Ok(f),
        _ => Err(format!("{what} must be a Float64Array")),
    }
}

/// How far from the centre an altitude falls, as a fraction of the horizon's radius (sunPath's radial).
pub(crate) fn radial(projection: f64, altitude: f64) -> f64 {
    let a = js::max(0.0, js::min(90.0, altitude));
    if projection == 1.0 {
        (90.0 - a) / 90.0
    } else if projection == 2.0 {
        js::cos((a * std::f64::consts::PI) / 180.0)
    } else {
        js::tan((((90.0 - a) / 2.0) * std::f64::consts::PI) / 180.0)
    }
}

/// draw.ts's polar(c, r, deg) from the origin, and compass(c, r, bearing, north) = polar(c, r, 90 - bearing + north).
pub(crate) fn compass(r: f64, bearing: f64, north: f64) -> (f64, f64) {
    let deg = 90.0 - bearing + north;
    let t = (deg * std::f64::consts::PI) / 180.0;
    (0.0 + r * js::cos(t), 0.0 + r * js::sin(t))
}

fn curves(input: &Value) -> Result<Value, String> {
    let projection = number(input, 0, "the projection")?;
    let radius = number(input, 1, "R")?;
    let north = number(input, 2, "north")?;
    let latitude = number(input, 3, "the latitude")?;
    let decs = list(input, 4, "the declinations")?;
    let hours = list(input, 5, "the solar hours")?;
    let counts = list(input, 6, "the pairs per curve")?;
    if decs.len() != hours.len() {
        return Err("the declinations and the solar hours are not the same length".into());
    }
    let mut total = 0usize;
    for &n in counts {
        if !(n >= 0.0 && n.fract() == 0.0) {
            return Err("a curve's pair count is not a whole number".into());
        }
        total += n as usize;
    }
    if total != decs.len() {
        return Err("the pair counts do not add up to the pairs".into());
    }

    let mut xy: Vec<f64> = Vec::new();
    let mut points: Vec<f64> = Vec::with_capacity(counts.len());
    let mut alt: Vec<f64> = Vec::with_capacity(decs.len());
    let mut az: Vec<f64> = Vec::with_capacity(decs.len());
    let mut at = 0usize;
    for &n in counts {
        let mut inside = 0usize;
        for j in at..at + n as usize {
            let s = solar_sky(decs[j], hours[j], latitude);
            alt.push(s.altitude);
            az.push(s.azimuth);
            if s.altitude >= 0.0 {
                let (x, y) = compass(radius * radial(projection, s.altitude), s.azimuth, north);
                xy.push(x);
                xy.push(y);
                inside += 1;
            }
        }
        at += n as usize;
        points.push(inside as f64);
    }
    Ok(Value::Arr(vec![Value::F64s(xy), Value::F64s(points), Value::F64s(alt), Value::F64s(az)]))
}
