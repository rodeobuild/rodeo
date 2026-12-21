//! The conductor sizing calculator's maths (src/app/conductorSizing.ts), as geom module 29: op 2901 kAt (the resistivity at a
//! temperature), 2902 solveConductor (the voltage drop formula solved for the value `calc` asks for, or null when there is
//! none), 2903 approxAwgNumber (the AWG gauge nearest an area in circular mils; 0 and below are 1/0, 2/0 and so on). Each
//! TypeScript step is kept in the same order, with `**` as rodeo_format::js::pow and Math functions through js.
//! The conduit sizing calculator (src/app/conduitSizing.ts) is in module 29 too: op 2904 suggestedFill (the NEC Table 1
//! fill) and op 2905 conduitFor (the conduit a wire area needs, with the index of its trade size, or null).

use std::f64::consts::PI;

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

/// suggestedFill: NEC Table 1's fill in percent for `wires` in `conduits`.
pub fn suggested_fill(wires: f64, conduits: f64) -> f64 {
    let each = (wires / js::max(1.0, conduits)).ceil();
    if each <= 1.0 {
        53.0
    } else if each == 2.0 {
        31.0
    } else {
        40.0
    }
}

/// conduitFor: None when a value is out of range; else the area, the diameter and the index of the first trade size of
/// `sizes` (their areas) whose area holds it.
pub fn conduit_for(wire_area: f64, conduits: f64, fill: f64, sizes: &[f64]) -> Option<(f64, f64, Option<usize>)> {
    if !(wire_area > 0.0 && conduits >= 1.0 && conduits.is_finite() && conduits.fract() == 0.0 && fill > 0.0 && fill <= 100.0) {
        return None;
    }
    let area = wire_area / conduits / (fill / 100.0);
    let hit = sizes.iter().position(|&a| a >= area);
    Some((area, ((4.0 * area) / PI).sqrt(), hit))
}

/// The fast lane (lib.rs `fast`, 2026-12-21): the conductor ops on numbers. kAt (2901) and approxAwgNumber (2903) answer one
/// number; solveConductor (2902) takes the calc as a code (0 size, 1 k, 2 drop, 3 phase, 4 voltage, 5 amps, 6 length, any
/// other as length) and answers nothing for null; conduitFor (2905) takes the trade areas after its three numbers and
/// answers area, diameter, index (or nothing for null). The same functions as `call`.
pub fn fast(own: u32, input: &[f64], out: &mut Vec<f64>) -> bool {
    match own {
        1 if input.len() == 3 => {
            out.push(k_at(input[0], input[1], input[2]));
            true
        }
        2 if input.len() == 8 => {
            const CALCS: [&str; 7] = ["size", "k", "drop", "phase", "voltage", "amps", "length"];
            let calc = CALCS.get(input[0] as usize).copied().unwrap_or("length");
            if let Some(r) = solve_conductor(calc, input[1], input[2], input[3], input[4], input[5], input[6], input[7]) {
                out.push(r);
            }
            true
        }
        3 if input.len() == 1 => {
            out.push(approx_awg_number(input[0]));
            true
        }
        5 if input.len() >= 3 => {
            if let Some((area, diameter, hit)) = conduit_for(input[0], input[1], input[2], &input[3..]) {
                out.extend([area, diameter, hit.map_or(-1.0, |i| i as f64)]);
            }
            true
        }
        _ => false,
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
        // suggestedFill(wires, conduits)
        4 => Ok(Value::from(suggested_fill(num(input.at(0)), num(input.at(1))))),
        // conduitFor(wireArea, conduits, fill, [trade areas]): null when out of range, else [area, diameter, index or -1]
        5 => {
            let sizes = input.at(3).nums().unwrap_or_default();
            Ok(match conduit_for(num(input.at(0)), num(input.at(1)), num(input.at(2)), &sizes) {
                Some((area, diameter, hit)) => Value::Nums(vec![area, diameter, hit.map_or(-1.0, |i| i as f64)]),
                None => Value::Null,
            })
        }
        _ => Err(format!("no operation {own} in conductor sizing")),
    }
}
