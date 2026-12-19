//! ../src/tide.ts in Rust, step for step (ops 101 to 105; the tide's own numbers are the TypeScript's arguments).
//!
//!   101 tideHeight(ms, lat, lon, springRange, neapRange, lag, age, diurnal, meanLevel)     -> Num
//!   102 tideTurns(from, to, lat, lon, springRange, neapRange, lag, age, diurnal, meanLevel) -> [{ms, height, kind}]
//!   103 tideLevels(springRange, neapRange, meanLevel)                                      -> {mhws, mhwn, msl, mlwn, mlws}
//!   104 tidalPull(ms)                                                                      -> {moon, sun}
//!   105 defaultMeanLevel(springRange)                                                      -> Num
//!
//! The moon's and the sun's places come from astro.rs (the same functions the TypeScript calls). The scan of tideTurns
//! is one call; tideHeight is called once per sample inside it.

use crate::astro::{moon_position, sidereal_time, sun_position, wrap180, AU_KM, MOON_MEAN_KM};
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

type R<T> = Result<T, String>;

const RAD: f64 = std::f64::consts::PI / 180.0;
const MOON_RATE: f64 = 14.4920521;
const SUN_RATE: f64 = 15.0;
const ELONGATION_RATE: f64 = 12.1907;

/// The TypeScript's TideModel: the mean ranges at springs and at neaps, the lag and age, the diurnal share, and the
/// mean level.
#[derive(Clone, Copy)]
pub struct Model {
    pub spring_range: f64,
    pub neap_range: f64,
    pub lag: f64,
    pub age: f64,
    pub diurnal: f64,
    pub mean_level: f64,
}

/// The sea's height at an instant at a place (tideHeight).
pub fn tide_height(ms: f64, latitude: f64, longitude: f64, m: &Model) -> f64 {
    let moon = moon_position(ms);
    let sun = sun_position(ms);
    let lst = sidereal_time(ms) + longitude;
    let hm = wrap180(lst - moon.ra);
    let hs = wrap180(lst - sun.ra);
    let am = (m.spring_range + m.neap_range) / 4.0;
    let as_ = (m.spring_range - m.neap_range) / 4.0;
    // nearer bodies pull harder (as the cube of the distance); bodies far from the equator raise less of a twice-daily tide
    let fm = js::pow(MOON_MEAN_KM / moon.km, 3.0) * (js::pow(js::cos(moon.dec * RAD), 2.0) / 0.93);
    let fs = js::pow(AU_KM / sun.km, 3.0) * (js::pow(js::cos(sun.dec * RAD), 2.0) / 0.92);
    let gm = 2.0 * MOON_RATE * m.lag;
    let gs = 2.0 * SUN_RATE * m.lag + 2.0 * ELONGATION_RATE * m.age;
    let mut h = am * fm * js::cos((2.0 * hm - gm) * RAD) + as_ * fs * js::cos((2.0 * hs - gs) * RAD);
    if m.diurnal > 0.0 {
        // the once-daily part: none with the body over the equator, most at its greatest declination, opposite in the two hemispheres
        let side = if latitude < 0.0 { -1.0 } else { 1.0 };
        let k = 1.25 * m.diurnal * side;
        h += k
            * (am * js::pow(MOON_MEAN_KM / moon.km, 3.0) * js::sin(2.0 * moon.dec * RAD) * js::cos((hm - gm / 2.0) * RAD)
                + as_ * js::sin(2.0 * sun.dec * RAD) * js::cos((hs - gs / 2.0) * RAD));
    }
    m.mean_level + h
}

/// The high and low waters from `from` up to `to` (tideTurns): one scan, in order.
pub fn tide_turns(from: f64, to: f64, latitude: f64, longitude: f64, m: &Model) -> Vec<(f64, f64, &'static str)> {
    let mut out = Vec::new();
    let step = 600_000.0;
    let h = |ms: f64| tide_height(ms, latitude, longitude, m);
    let mut a = h(from);
    let mut b = h(from + step);
    let mut t = from + step;
    while t < to {
        let c = h(t + step);
        if (b > a && b >= c) || (b < a && b <= c) {
            // the turn to a few seconds: where the slope changes sign around the sample
            let high = b > a;
            let mut lo = t - step;
            let mut hi = t + step;
            while hi - lo > 5000.0 {
                let m1 = lo + (hi - lo) / 3.0;
                let m2 = hi - (hi - lo) / 3.0;
                if (h(m1) < h(m2)) == high {
                    lo = m1;
                } else {
                    hi = m2;
                }
            }
            let at = (lo + hi) / 2.0;
            out.push((at, h(at), if high { "high" } else { "low" }));
        }
        a = b;
        b = c;
        t += step;
    }
    out
}

/// The tidal pull of the moon and the sun at an instant (tidalPull).
fn tidal_pull(ms: f64) -> (f64, f64) {
    (0.536 * js::pow(MOON_MEAN_KM / moon_position(ms).km, 3.0), 0.246 * js::pow(AU_KM / sun_position(ms).km, 3.0))
}

/// A mean level that puts the lowest spring tides just above datum (defaultMeanLevel).
fn default_mean_level(spring_range: f64) -> f64 {
    js::round(spring_range * 0.62 * 100.0) / 100.0
}

fn num(input: &Value, i: usize) -> R<f64> {
    match input.at(i) {
        Value::Num(n) => Ok(*n),
        Value::Undefined => Ok(f64::NAN),
        _ => Err(to_typescript("a value that is not a number")),
    }
}

/// The model from the operation's arguments at `i`: springRange, neapRange, lag, age, diurnal, meanLevel.
pub(crate) fn model_at(input: &Value, i: usize) -> R<Model> {
    Ok(Model {
        spring_range: num(input, i)?,
        neap_range: num(input, i + 1)?,
        lag: num(input, i + 2)?,
        age: num(input, i + 3)?,
        diurnal: num(input, i + 4)?,
        mean_level: num(input, i + 5)?,
    })
}

/// The module's operations (see the top of this file).
pub fn call(op: u32, input: &Value) -> R<Value> {
    Ok(match op {
        1 => Value::Num(tide_height(num(input, 0)?, num(input, 1)?, num(input, 2)?, &model_at(input, 3)?)),
        2 => {
            let turns = tide_turns(num(input, 0)?, num(input, 1)?, num(input, 2)?, num(input, 3)?, &model_at(input, 4)?);
            Value::Arr(
                turns
                    .into_iter()
                    .map(|(ms, height, kind)| Value::obj().set("ms", ms).set("height", height).set("kind", Value::Str(kind.to_string())).into())
                    .collect(),
            )
        }
        3 => {
            let (spring, neap, level) = (num(input, 0)?, num(input, 1)?, num(input, 2)?);
            Value::obj()
                .set("mhws", level + spring / 2.0)
                .set("mhwn", level + neap / 2.0)
                .set("msl", level)
                .set("mlwn", level - neap / 2.0)
                .set("mlws", level - spring / 2.0)
                .into()
        }
        4 => {
            let (moon, sun) = tidal_pull(num(input, 0)?);
            Value::obj().set("moon", moon).set("sun", sun).into()
        }
        5 => Value::Num(default_mean_level(num(input, 0)?)),
        _ => return Err(format!("no operation {op}")),
    })
}
