//! The walkthrough route's corners (module 70, op 7000 corners), step for step with ../src/routeCorners.ts, which keeps the
//! TypeScript body (cornersTs). movie.ts's selectedRoute takes the turn at each interior point of the route: the bearing
//! in and out (Math.atan2 of each segment), the wrapped difference (Math.sin and Math.cos, then atan2), in degrees, and
//! keeps the points that turn more than the limit.
//!
//! Input: the limit in degrees, then the route's points as x, y pairs (flat). Output: the indices of the corners, in order.
//! Math.atan2, Math.sin and Math.cos through js::atan2, js::sin and js::cos; degrees as (r * 180) / Math.PI.

use rodeo_format::js;
use rodeo_format::Value;
use std::f64::consts::PI;

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        0 => corners(input),
        _ => Err(format!("no operation {}", 7000 + own)),
    }
}

fn corners(input: &Value) -> Result<Value, String> {
    let v = input.nums().ok_or("the route's numbers")?;
    if v.is_empty() || (v.len() - 1) % 2 != 0 {
        return Err(rodeo_format::wasm::to_typescript("the route's points do not line up"));
    }
    let limit = v[0];
    let p = &v[1..];
    let n = p.len() / 2;
    let mut out: Vec<f64> = Vec::new();
    if n < 3 {
        return Ok(Value::F64s(out));
    }
    for i in 1..n - 1 {
        let (px, py) = (p[2 * i], p[2 * i + 1]);
        let a = js::atan2(py - p[2 * i - 1], px - p[2 * i - 2]);
        let b = js::atan2(p[2 * i + 3] - py, p[2 * i + 2] - px);
        let turn = ((js::atan2(js::sin(b - a), js::cos(b - a)) * 180.0) / PI).abs();
        if turn > limit {
            out.push(i as f64);
        }
    }
    Ok(Value::F64s(out))
}
