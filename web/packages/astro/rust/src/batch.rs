//! Batches over instants (ops 401 to 499: module 4, its own operations 1 to 99). A study's loop over its times crosses
//! into the module once here, rather than once an instant (each crossing costs about a microsecond).
//!
//!    401 sunSkyMany(instants, latitude, longitude)        -> [{altitude, azimuth, hourAngle}]   (each as sunSky)
//!    402 solarSkyMany(declinations, solarHours, latitude) -> [{altitude, azimuth, hourAngle}]   (each as solarSky; equal lengths)
//!    403 tideHeightMany(times, latitude, longitude, model) -> [Num]                              (each as tideHeight)
//!    404 moonPhaseMany(instants)                          -> [{angle, lit, age, name, waxing, km}]   (each as moonPhase)
//!    405 moonPositionMany(instants)                       -> [{lon, lat, ra, dec, km}]          (each as moonPosition)
//!
//! The model of 403 is its six numbers in order (springRange, neapRange, lag, age, diurnal, meanLevel), as tideHeight takes
//! them. A value that is not a number where a number is read is handed to the TypeScript.

use crate::astro::{moon_phase, moon_phase_value, moon_position, solar_sky, sky_value, sun_sky};
use crate::tide::{model_at, tide_height};
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

type R<T> = Result<T, String>;

fn num(input: &Value, i: usize) -> R<f64> {
    match input.at(i) {
        Value::Num(n) => Ok(*n),
        Value::Undefined => Ok(f64::NAN),
        _ => Err(to_typescript("a value that is not a number")),
    }
}

fn list(input: &Value, i: usize) -> R<Vec<f64>> {
    input.at(i).nums().ok_or_else(|| to_typescript("a value that is not a list of numbers"))
}

/// Operations of module 4 (ops 401 to 499; `own` is op % 100).
pub fn call(own: u32, input: &Value) -> R<Value> {
    Ok(match own {
        1 => {
            let instants = list(input, 0)?;
            let (latitude, longitude) = (num(input, 1)?, num(input, 2)?);
            Value::Arr(instants.iter().map(|&ms| sky_value(sun_sky(ms, latitude, longitude))).collect())
        }
        2 => {
            let declinations = list(input, 0)?;
            let hours = list(input, 1)?;
            let latitude = num(input, 2)?;
            if declinations.len() != hours.len() {
                return Err(to_typescript("solar sky lists of different lengths"));
            }
            Value::Arr(declinations.iter().zip(hours.iter()).map(|(&dec, &h)| sky_value(solar_sky(dec, h, latitude))).collect())
        }
        3 => {
            let times = list(input, 0)?;
            let (latitude, longitude) = (num(input, 1)?, num(input, 2)?);
            let m = model_at(input, 3)?;
            Value::Nums(times.iter().map(|&ms| tide_height(ms, latitude, longitude, &m)).collect())
        }
        4 => Value::Arr(list(input, 0)?.iter().map(|&ms| moon_phase_value(moon_phase(ms))).collect()),
        5 => Value::Arr(list(input, 0)?.iter().map(|&ms| moon_position(ms).value()).collect()),
        _ => return Err(format!("no batch operation {own}")),
    })
}
