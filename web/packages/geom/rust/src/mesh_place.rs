//! ../../src/meshPlace.ts (placeCornersTs), step for step. Module 30, op 3002.
//!   3002 placeCorners(xyz, [mm, yUp, dx, dy, dz]) -> the corners placed, as Float64Array of the same layout.

use rodeo_format::Value;

fn flat(v: &Value) -> Result<&[f64], String> {
    match v {
        Value::F64s(f) => Ok(f),
        _ => Err("the corners must be a Float64Array".into()),
    }
}

/// placeCornersTs: x * mm + dx; y and z turn when the file is y up, (x, -z, y), then the same scale and offset.
pub fn place_corners(xyz: &[f64], mm: f64, y_up: bool, dx: f64, dy: f64, dz: f64) -> Vec<f64> {
    let mut out = vec![0.0f64; xyz.len()];
    let mut i = 0;
    while i < xyz.len() {
        out[i] = xyz[i] * mm + dx;
        out[i + 1] = (if y_up { -xyz[i + 2] } else { xyz[i + 1] }) * mm + dy;
        out[i + 2] = (if y_up { xyz[i + 1] } else { xyz[i + 2] }) * mm + dz;
        i += 3;
    }
    out
}

pub fn call(own: u32, input: Value) -> Result<Value, String> {
    match own {
        2 => {
            let xyz = flat(input.at(0))?;
            let p = flat(input.at(1))?;
            if p.len() != 5 || xyz.len() % 3 != 0 {
                return Err("corners in threes, and five placing numbers".into());
            }
            Ok(Value::F64s(place_corners(xyz, p[0], p[1] != 0.0, p[2], p[3], p[4])))
        }
        _ => Err(format!("no operation {own}")),
    }
}
