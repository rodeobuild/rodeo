//! focusCardHtml.ts's planSvg pool ellipses, step for step (the same float operations in the same order as the TypeScript body,
//! which still runs without qr.wasm as focusPoolsTs): operation 3. The ellipses are the field and the beam of a focus card's
//! instrument, each a tilted ellipse's half extents across and up on the plan, with its major and minor axes.
//!
//! Input: one Float64Array: the hanging point's across and up, the focus's across and up, the elevation (degrees), the field
//! diameter and the beam diameter (mm). Output: when the beam climbs more than 0.02 of its length (sin of the elevation), eight
//! numbers, for the field then the beam: ex, ey, major, minor. Otherwise none.

use rodeo_format::js;
use rodeo_format::Value;
use std::f64::consts::PI;

/// planSvg's pools: the field and the beam, each as ex, ey, major, minor.
pub fn focus_pools(f: &[f64]) -> Value {
    let g = |i: usize| f.get(i).copied().unwrap_or(f64::NAN);
    let (hang_across, hang_up) = (g(0), g(1));
    let (focus_across, focus_up) = (g(2), g(3));
    let elevation_deg = g(4);
    let (field_mm, beam_mm) = (g(5), g(6));
    let deg = PI / 180.0;
    let dx = focus_across - hang_across;
    let du = focus_up - hang_up;
    // Math.hypot(dx, du) || 1: a length of zero, or not a number, counts as 1
    let len = match js::hypot(&[dx, du]) {
        l if l != 0.0 && !l.is_nan() => l,
        _ => 1.0,
    };
    let ux = dx / len;
    let uy = du / len;
    let sin_e = js::sin(js::max(elevation_deg, 0.0) * deg);
    if !(sin_e > 0.02) {
        return Value::F64s(Vec::new());
    }
    let mut out: Vec<f64> = Vec::with_capacity(8);
    for diameter in [field_mm, beam_mm] {
        let minor = diameter / 2.0;
        let major = minor / sin_e;
        // the half extents of a tilted ellipse, axis-aligned
        let ex = js::hypot(&[major * ux, minor * uy]);
        let ey = js::hypot(&[major * uy, minor * ux]);
        out.extend_from_slice(&[ex, ey, major, minor]);
    }
    Value::F64s(out)
}

/// The module's operation of this file: operation 3 of qr.wasm.
pub fn call(op: u32, input: &Value) -> Result<Value, String> {
    match op {
        3 => {
            let f = input
                .at(0)
                .nums()
                .ok_or_else(|| "the numbers are numbers".to_string())?;
            Ok(focus_pools(&f))
        }
        _ => Err(format!("no operation {op}")),
    }
}
