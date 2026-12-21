//! The corner transform of a flat mesh part on placement (../src/placeCorners.ts, operation 255; convert/place.ts's flatModel):
//! each corner (x, y, z) of a part goes to millimetres, and a y-up file turns into z-up as (x, -z, y). A tail that is not
//! a whole corner stays 0, as the TypeScript's new Float64Array leaves it. The operands are [yUp (1 or 0), mm].
use rodeo_format::Value;

/// The part's corners placed: the same length as `xyz`, each corner's three values from its input corner.
pub fn place_corners(xyz: &[f64], y_up: bool, mm: f64) -> Vec<f64> {
    let mut out = vec![0.0; xyz.len()];
    let mut k = 0;
    while k + 2 < xyz.len() {
        let x = xyz[k];
        let y = xyz[k + 1];
        let z = xyz[k + 2];
        out[k] = x * mm;
        out[k + 1] = (if y_up { -z } else { y }) * mm;
        out[k + 2] = (if y_up { y } else { z }) * mm;
        k += 3;
    }
    out
}

/// Operation 255's value: the placed corners as a Float64Array.
pub fn place_corners_value(input: &Value) -> Value {
    let xyz = input.at(0).nums().unwrap_or_default();
    let ops = input.at(1).nums().unwrap_or_default();
    let y_up = ops.first().copied().unwrap_or(0.0) != 0.0;
    let mm = ops.get(1).copied().unwrap_or(f64::NAN);
    Value::F64s(place_corners(&xyz, y_up, mm))
}
