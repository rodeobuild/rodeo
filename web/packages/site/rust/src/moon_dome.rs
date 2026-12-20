//! The Moon Path's sky mapping (packages/site/src/studies/moonPath.ts's domePlanarTs), module 37, op 3701: each altitude and
//! azimuth on the place's stereographic dome, as the point on the drawing (radial's share of the radius, then compass's
//! turn). Input: one Float64Array [R, north, altitude0, azimuth0, altitude1, azimuth1, ...]. Output: x0, y0, x1, y1, ...
//! js::tan, js::cos, js::sin, js::min and js::max keep the values equal to the TypeScript's to the bit.

use rodeo_format::wasm::to_typescript;
use rodeo_format::{js, Value};

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => plane(input),
        _ => Err(format!("no operation {own} in moon_dome")),
    }
}

/// radial: the moon's altitude from the dome: the zenith at the centre, the horizon at 1.
fn radial(altitude: f64) -> f64 {
    let a = js::max(0.0, js::min(90.0, altitude));
    js::tan((((90.0 - a) / 2.0) * std::f64::consts::PI) / 180.0)
}

fn plane(input: &Value) -> Result<Value, String> {
    let f = match input.at(0) {
        Value::F64s(f) => f,
        _ => return Err(to_typescript("the dome input must be a Float64Array")),
    };
    if f.len() < 2 || f.len() % 2 != 0 {
        return Err(to_typescript("the dome input comes in pairs after the radius and north"));
    }
    let (size, north) = (f[0], f[1]);
    let r_size = size;
    let mut out = Vec::with_capacity(f.len() - 2);
    for pair in f[2..].chunks_exact(2) {
        let (altitude, azimuth) = (pair[0], pair[1]);
        // compass(c, R × radial(altitude), azimuth, north) = polar(c, r, 90 - azimuth + north) on c = (0, 0)
        let r = r_size * radial(altitude);
        let deg = 90.0 - azimuth + north;
        let t = (deg * std::f64::consts::PI) / 180.0;
        out.push(0.0 + r * js::cos(t));
        out.push(0.0 + r * js::sin(t));
    }
    Ok(Value::F64s(out))
}
