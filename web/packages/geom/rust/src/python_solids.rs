//! The Python script's 3D host answers (module 45), ported step for step from ../src/pythonSolids.ts, which keeps the
//! TypeScript bodies (box3Ts, solidVolumeAreaTs). The editor's threeDSteps.ts reads the drawing and calls these.
//!
//! 4501 box3: the box of a list of points, input flat x, y, z triples (NaN kept, as Math.min keeps it), output
//! [x0, y0, z0, x1, y1, z1] (Infinity and -Infinity for an empty list; the caller answers null before that).
//! 4502 solidVolumeArea: input the solid's triangles, nine numbers each (the corners a, b, c); a triangle is read only
//! while nine more numbers are there, as the TypeScript's loop reads them. Output [|volume| mm3, area mm2]: the signed
//! tetrahedra against the origin over 6, and the triangles' Math.hypot of the cross product over 2, summed in order.

use rodeo_format::js;
use rodeo_format::Value;

pub fn call(own: u32, input: Value) -> Result<Value, String> {
    if own == 3 {
        return box3_room_value(&input);
    }
    let v = input.nums().ok_or("the python host's numbers")?;
    match own {
        1 => Ok(Value::F64s(box3(&v))),
        2 => Ok(Value::F64s(solid_volume_area(&v))),
        _ => Err(format!("no operation {}", 4500 + own)),
    }
}

/// 4503 box3Room (input [at, n]): box3 (4501) of the n f64s at `at`, a room the TypeScript wrote (8-byte aligned) and reads
/// no more; the points are read in place, so the big list is written into the module once and never copied through a call's
/// message. Output as box3's: [x0, y0, z0, x1, y1, z1].
fn box3_room_value(input: &Value) -> Result<Value, String> {
    let at = input.at(0).as_f64().ok_or_else(|| rodeo_format::wasm::to_typescript("the room is not a number"))? as usize;
    let n = input.at(1).as_f64().ok_or_else(|| rodeo_format::wasm::to_typescript("the count is not a number"))? as usize;
    if n == 0 {
        return Ok(Value::F64s(box3(&[])));
    }
    if at == 0 || at % 8 != 0 {
        return Err(rodeo_format::wasm::to_typescript("the room is empty or not aligned to 8 bytes"));
    }
    // SAFETY: the TypeScript wrote n f64s at `at` before the call and reads nothing else from the room while it runs
    let xyz = unsafe { std::slice::from_raw_parts(at as *const f64, n) };
    Ok(Value::F64s(box3(xyz)))
}

/// boxOf: the box of the points (three numbers each), lowest corner then highest.
fn box3(v: &[f64]) -> Vec<f64> {
    let mut lo = [f64::INFINITY; 3];
    let mut hi = [f64::NEG_INFINITY; 3];
    let mut i = 0;
    while i + 2 < v.len() {
        for k in 0..3 {
            lo[k] = js::min(lo[k], v[i + k]);
            hi[k] = js::max(hi[k], v[i + k]);
        }
        i += 3;
    }
    vec![lo[0], lo[1], lo[2], hi[0], hi[1], hi[2]]
}

/// The solid's volume (signed tetrahedra against the origin, over six) and surface area (half the cross product's length
/// per triangle), in the TypeScript's order of operations.
fn solid_volume_area(v: &[f64]) -> Vec<f64> {
    let mut volume = 0.0;
    let mut area = 0.0;
    let mut i = 0;
    while i + 8 < v.len() {
        let (ax, ay, az) = (v[i], v[i + 1], v[i + 2]);
        let (bx, by, bz) = (v[i + 3], v[i + 4], v[i + 5]);
        let (cx, cy, cz) = (v[i + 6], v[i + 7], v[i + 8]);
        volume += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6.0;
        let (ux, uy, uz) = (bx - ax, by - ay, bz - az);
        let (vx, vy, vz) = (cx - ax, cy - ay, cz - az);
        area += js::hypot3(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2.0;
        i += 9;
    }
    vec![volume.abs(), area]
}
