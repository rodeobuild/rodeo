//! The conductor sizing calculator's maths (src/app/conductorSizing.ts), as geom module 29: op 2901 kAt (the resistivity at a
//! temperature), 2902 solveConductor (the voltage drop formula solved for the value `calc` asks for, or null when there is
//! none), 2903 approxAwgNumber (the AWG gauge nearest an area in circular mils; 0 and below are 1/0, 2/0 and so on). Each
//! TypeScript step is kept in the same order, with `**` as rodeo_format::js::pow and Math functions through js.

use rodeo_format::js;
use rodeo_format::Value;

fn num(v: &Value) -> f64 {
    v.as_f64().unwrap_or(f64::NAN)
}

/// kAt: the resistivity at t °C, from its value at 75 °C and the temperature coefficient alpha.
pub fn k_at(k75: f64, alpha: f64, t: f64) -> f64 {
    k75 * (1.0 + alpha * (t - 75.0))
}

/// approxAwgNumber: the gauge number nearest a wire of `cmil` circular mils (Math.round of the AWG formula inverted).
pub fn approx_awg_number(cmil: f64) -> f64 {
    js::round(36.0 - (39.0 * js::log(cmil.sqrt() / 5.0)) / js::log(92.0))
}

/// solveConductor: the value `calc` asks for, from phase factor, k, cm, amps, length and drop, and the voltage as a
/// percentage `pct` (NaN when not used). None unless the answer is a finite number above nought.
pub fn solve_conductor(calc: &str, phase: f64, k: f64, cm: f64, amps: f64, length: f64, drop: f64, pct: f64) -> Option<f64> {
    let r = match calc {
        "size" => (phase * k * amps * length) / drop,
        "k" => (drop * cm) / (phase * amps * length),
        "drop" => (phase * k * amps * length) / cm,
        "phase" => (drop * cm) / (k * amps * length),
        "voltage" => (((phase * k * amps * length) / cm) * 100.0) / pct,
        "amps" => (drop * cm) / (phase * k * length),
        _ => (drop * cm) / (phase * k * amps),
    };
    if r.is_finite() && r > 0.0 {
        Some(r)
    } else {
        None
    }
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // kAt(k75, alpha, t)
        1 => Ok(Value::from(k_at(num(input.at(0)), num(input.at(1)), num(input.at(2))))),
        // solveConductor(calc, [phase, k, cm, amps, length, drop], pct): null when there is none
        2 => {
            let calc = input.at(0).as_str().unwrap_or("").to_string();
            let v = input.at(1).nums().unwrap_or_default();
            let at = |i: usize| v.get(i).copied().unwrap_or(f64::NAN);
            Ok(match solve_conductor(&calc, at(0), at(1), at(2), at(3), at(4), at(5), num(input.at(2))) {
                Some(r) => Value::from(r),
                None => Value::Null,
            })
        }
        // approxAwgNumber(cmil)
        3 => Ok(Value::from(approx_awg_number(num(input.at(0))))),
        _ => Err(format!("no operation {own} in conductor sizing")),
    }
}
