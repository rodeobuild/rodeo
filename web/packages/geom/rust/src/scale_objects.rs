//! The Scale Objects maths (src/app/scaleObjects.ts, through scaleObjects.ts in the package), as geom module 34: op 3401
//! scaleAbout (the affine that scales by fx and fy about a centre, as six numbers a b c d e f) and op 3402 distanceFactor (the
//! New Distance over the Current Distance, or null when either is not more than nothing or the factor is not a factor).

use rodeo_format::Value;

/// isFactor: a positive, finite number.
fn is_factor(f: f64) -> bool {
    f.is_finite() && f > 0.0
}

/// distanceFactor: the New Distance over the Current Distance; None unless both are more than 0 and the factor is a factor.
pub fn distance_factor(current: f64, next: f64) -> Option<f64> {
    if !(current > 0.0) || !(next > 0.0) {
        return None;
    }
    let f = next / current;
    if is_factor(f) {
        Some(f)
    } else {
        None
    }
}

/// scaleAbout: the affine { a: fx, b: 0, c: 0, d: fy, e: cx (1 - fx), f: cy (1 - fy) }, as [a, b, c, d, e, f].
pub fn scale_about(fx: f64, fy: f64, cx: f64, cy: f64) -> [f64; 6] {
    [fx, 0.0, 0.0, fy, cx * (1.0 - fx), cy * (1.0 - fy)]
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    let num = |i: usize| input.at(i).as_f64().unwrap_or(f64::NAN);
    match own {
        // scaleAbout(fx, fy, centre x, centre y)
        1 => Ok(Value::Nums(scale_about(num(0), num(1), num(2), num(3)).to_vec())),
        // distanceFactor(current, next): null when there is none
        2 => Ok(match distance_factor(num(0), num(1)) {
            Some(f) => Value::from(f),
            None => Value::Null,
        }),
        _ => Err(format!("no operation {own} in scale objects")),
    }
}

/// The fast lane's form (lib.rs `fast`, 2026-12-21): op 2 distanceFactor as one number, NaN where the call answers null
/// (a factor is never NaN), and op 1 scaleAbout as its six numbers.
pub fn fast(own: u32, input: &[f64], out: &mut Vec<f64>) -> bool {
    match own {
        1 if input.len() == 4 => {
            out.extend_from_slice(&scale_about(input[0], input[1], input[2], input[3]));
            true
        }
        2 if input.len() == 2 => {
            out.push(distance_factor(input[0], input[1]).unwrap_or(f64::NAN));
            true
        }
        _ => false,
    }
}
