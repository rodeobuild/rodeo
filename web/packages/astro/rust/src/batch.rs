//! Batches over instants (ops 401 to 499: module 4, its own operations 1 to 99): one call for a list of instants, so a
//! study's loop crosses into the module once rather than once an instant.
//!
//!    401 sunSkyMany(instants, latitude, longitude) -> [{altitude, azimuth, hourAngle}]   (each as sunSky)
//!
//! A value that is not a number where a number is read is handed to the TypeScript.

use crate::astro::{sky_value, sun_sky};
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

/// Operations of module 4 (ops 401 to 499; `own` is op % 100).
pub fn call(own: u32, input: &Value) -> R<Value> {
    Ok(match own {
        1 => {
            let instants = input.at(0).nums().ok_or_else(|| to_typescript("instants that are not a list"))?;
            let (latitude, longitude) = (num(input, 1)?, num(input, 2)?);
            Value::Arr(instants.iter().map(|&ms| sky_value(sun_sky(ms, latitude, longitude))).collect())
        }
        _ => return Err(format!("no batch operation {own}")),
    })
}
