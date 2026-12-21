//! The editor's calculators' pure maths (src/app/calculators.ts), as geom module 24: op 2401 beltLength, 2402 beltCenter
//! (null when the belt is too short), 2403 beltMinCenter, 2404 chainPitchesOf, 2405 chainCenterOf (null when too short),
//! 2406 solveTriangle (the triangles the known values make, or a code for the message, which calculator_maths.ts words), and
//! 2407 triangleAreaOf (Heron's formula). Each TypeScript step is kept, in the same order, with `**` as rodeo_format::js::pow
//! and Math functions through rodeo_format::js.

use std::f64::consts::PI;

use rodeo_format::js;
use rodeo_format::Value;

fn num(v: &Value) -> f64 {
    v.as_f64().unwrap_or(f64::NAN)
}

/// beltLength: an open belt's length round pulleys d1 and d2 with centres c apart.
pub fn belt_length(d1: f64, d2: f64, c: f64) -> f64 {
    2.0 * c + (PI * (d1 + d2)) / 2.0 + js::pow(d1 - d2, 2.0) / (4.0 * c)
}

/// beltMinCenter: the pitch circles touching.
pub fn belt_min_center(d1: f64, d2: f64) -> f64 {
    (d1 + d2) / 2.0
}

/// beltCenter: the centre distance at which the belt fits, or None when it is too short to go round the pulleys apart.
pub fn belt_center(d1: f64, d2: f64, length: f64) -> Option<f64> {
    let b = length - (PI * (d1 + d2)) / 2.0;
    let disc = b * b - 2.0 * js::pow(d1 - d2, 2.0);
    if !(b > 0.0) || disc < 0.0 {
        return None;
    }
    let c = (b + disc.sqrt()) / 4.0;
    if c >= belt_min_center(d1, d2) {
        Some(c)
    } else {
        None
    }
}

/// chainPitchesOf: a roller chain's length in pitches round sprockets n1 and n2 teeth, centres c apart (c in mm).
pub fn chain_pitches(pitch: f64, n1: f64, n2: f64, c: f64) -> f64 {
    let cp = c / pitch;
    2.0 * cp + (n1 + n2) / 2.0 + js::pow(n2 - n1, 2.0) / (4.0 * PI * PI * cp)
}

/// chainCenterOf: the centre distance (mm) at which a chain of `pitches` pitches fits, or None; `min_c` is chainMinCenter.
pub fn chain_center(pitch: f64, n1: f64, n2: f64, pitches: f64, min_c: f64) -> Option<f64> {
    let b = pitches - (n1 + n2) / 2.0;
    let disc = b * b - 8.0 * js::pow((n2 - n1) / (2.0 * PI), 2.0);
    if !(b > 0.0) || disc < 0.0 {
        return None;
    }
    let c = (pitch / 4.0) * (b + disc.sqrt());
    if c >= min_c {
        Some(c)
    } else {
        None
    }
}

/// triangleAreaOf: Heron's formula.
pub fn triangle_area(a: f64, b: f64, c: f64) -> f64 {
    let s = (a + b + c) / 2.0;
    js::max(0.0, s * (s - a) * (s - b) * (s - c)).sqrt()
}

const RAD: f64 = PI / 180.0;

fn law(x: f64, y: f64, angle: f64) -> f64 {
    js::max(0.0, x * x + y * y - 2.0 * x * y * js::cos(angle * RAD)).sqrt()
}

fn angle_of(opposite: f64, x: f64, y: f64) -> f64 {
    js::acos(js::min(1.0, js::max(-1.0, (x * x + y * y - opposite * opposite) / (2.0 * x * y)))) / RAD
}

/// The answer of solveTriangle: the triangles [a, b, c, A, B, C], or the code of the message and its key.
pub enum Solved {
    Triangles(Vec<[f64; 6]>),
    Problem(u32, String),
}

/// solveTriangle. `known` lists the keys the kind needs (a b c A B C), `v` holds all six values (NaN where the caller had none).
pub fn solve_triangle(kind: &str, known: &[String], v: [f64; 6]) -> Result<Solved, String> {
    let index = |k: &str| match k {
        "a" => 0,
        "b" => 1,
        "c" => 2,
        "A" => 3,
        "B" => 4,
        _ => 5,
    };
    for k in known {
        let x = v[index(k)];
        if !(x > 0.0) {
            return Ok(Solved::Problem(1, k.clone()));
        }
        if k.to_uppercase() == *k && x >= 180.0 {
            return Ok(Solved::Problem(2, k.clone()));
        }
    }
    let [a, b, c, big_a, big_b, big_c] = v;
    let none = |code: u32| Ok(Solved::Problem(code, String::new()));
    match kind {
        "sss" => {
            if a >= b + c || b >= a + c || c >= a + b {
                return none(3);
            }
            Ok(Solved::Triangles(vec![[
                a,
                b,
                c,
                angle_of(a, b, c),
                angle_of(b, a, c),
                180.0 - angle_of(a, b, c) - angle_of(b, a, c),
            ]]))
        }
        "sas" => {
            let cc = law(a, b, big_c);
            let aa = angle_of(a, b, cc);
            Ok(Solved::Triangles(vec![[a, b, cc, aa, 180.0 - big_c - aa, big_c]]))
        }
        "asa" | "aas" => {
            let cc = 180.0 - big_a - big_b;
            if !(cc > 0.0) {
                return none(4);
            }
            let k = if kind == "asa" { c / js::sin(cc * RAD) } else { a / js::sin(big_a * RAD) };
            Ok(Solved::Triangles(vec![[
                k * js::sin(big_a * RAD),
                k * js::sin(big_b * RAD),
                k * js::sin(cc * RAD),
                big_a,
                big_b,
                cc,
            ]]))
        }
        "ssa" => {
            let sin_b = (b * js::sin(big_a * RAD)) / a;
            if sin_b > 1.0 + 1e-12 {
                return none(5);
            }
            let mut out: Vec<[f64; 6]> = Vec::new();
            let b1 = js::asin(js::min(1.0, sin_b)) / RAD;
            let candidates = if b1 > 90.0 - 1e-9 { vec![90.0] } else { vec![b1, 180.0 - b1] };
            for bb in candidates {
                let cc = 180.0 - big_a - bb;
                if cc > 1e-9 {
                    out.push([a, b, (a * js::sin(cc * RAD)) / js::sin(big_a * RAD), big_a, bb, cc]);
                }
            }
            if out.is_empty() {
                return none(6);
            }
            Ok(Solved::Triangles(out))
        }
        _ => Err(format!("no triangle case {kind}")),
    }
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // beltLength(d1, d2, c)
        1 => Ok(Value::from(belt_length(num(input.at(0)), num(input.at(1)), num(input.at(2))))),
        // beltCenter(d1, d2, length): null when there is none
        2 => Ok(match belt_center(num(input.at(0)), num(input.at(1)), num(input.at(2))) {
            Some(c) => Value::from(c),
            None => Value::Null,
        }),
        // beltMinCenter(d1, d2)
        3 => Ok(Value::from(belt_min_center(num(input.at(0)), num(input.at(1))))),
        // chainPitchesOf(pitch, n1, n2, c)
        4 => Ok(Value::from(chain_pitches(num(input.at(0)), num(input.at(1)), num(input.at(2)), num(input.at(3))))),
        // chainCenterOf(pitch, n1, n2, pitches, minC): null when there is none
        5 => Ok(match chain_center(num(input.at(0)), num(input.at(1)), num(input.at(2)), num(input.at(3)), num(input.at(4))) {
            Some(c) => Value::from(c),
            None => Value::Null,
        }),
        // solveTriangle(kind, known, [a, b, c, A, B, C]): [0, triangles...] or [code, key]
        6 => {
            let kind = input.at(0).as_str().unwrap_or("").to_string();
            let known: Vec<String> = input.at(1).as_arr().unwrap_or(&[]).iter().map(|k| k.as_str().unwrap_or("").to_string()).collect();
            let vals = input.at(2).nums().unwrap_or_default();
            let mut v = [f64::NAN; 6];
            for (i, x) in vals.iter().take(6).enumerate() {
                v[i] = *x;
            }
            Ok(match solve_triangle(&kind, &known, v)? {
                Solved::Triangles(ts) => {
                    let mut out = vec![Value::from(0.0)];
                    out.extend(ts.into_iter().map(|t| Value::Nums(t.to_vec())));
                    Value::Arr(out)
                }
                Solved::Problem(code, key) => Value::Arr(vec![Value::from(code as f64), Value::from(key)]),
            })
        }
        // triangleAreaOf(a, b, c)
        7 => Ok(Value::from(triangle_area(num(input.at(0)), num(input.at(1)), num(input.at(2))))),
        _ => Err(format!("no operation {own} in calculator maths")),
    }
}

/// The fast lane's form (lib.rs `fast`, 2026-12-21): op 2402 beltCenter and 2405 chainCenterOf as one number, NaN where
/// the call answers null (their answers are never NaN otherwise).
pub fn fast(own: u32, input: &[f64], out: &mut Vec<f64>) -> bool {
    match own {
        2 if input.len() == 3 => {
            out.push(belt_center(input[0], input[1], input[2]).unwrap_or(f64::NAN));
            true
        }
        5 if input.len() == 5 => {
            out.push(chain_center(input[0], input[1], input[2], input[3], input[4]).unwrap_or(f64::NAN));
            true
        }
        // solveTriangle (op 2406) on numbers (2026-12-21): [kind code 0 sss, 1 sas, 2 asa, 3 aas, 4 ssa, the known sides as
        // bits in the order a b c A B C, the six values]. The triangles' six numbers each, flat; a problem (or a kind it
        // does not know) is left to the TypeScript body, which words it.
        6 if input.len() == 8 => {
            const KINDS: [&str; 5] = ["sss", "sas", "asa", "aas", "ssa"];
            let code = input[0] as usize;
            let Some(kind) = KINDS.get(code) else { return false };
            let mask = input[1] as u32;
            let mut v = [f64::NAN; 6];
            v.copy_from_slice(&input[2..8]);
            // the checks solve_triangle makes on the known sides (a problem for each), made here so no list of names is built:
            // a known side must be above zero, and a known angle below 180; otherwise the TypeScript words the problem
            for (i, &x) in v.iter().enumerate() {
                if (mask >> i) & 1 == 1 && (!(x > 0.0) || (i >= 3 && x >= 180.0)) {
                    return false;
                }
            }
            match solve_triangle(kind, &[], v) {
                Ok(Solved::Triangles(ts)) => {
                    for t in ts {
                        out.extend(t);
                    }
                    true
                }
                _ => false,
            }
        }
        _ => false,
    }
}
