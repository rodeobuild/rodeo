//! beamShape.ts's beamShape, step for step (the same float operations in the same order as the TypeScript body, which still
//! runs without stage.wasm as beamShapeTs): module 63, op 6301. Math.hypot is js::hypot, the cosine and sine are js::cos and
//! js::sin, and Math.max is js::max, so every value comes out the same to the bit.
//!
//! Input: one Float64Array: the lens x, y and z, the focus x, y and z, the field angle in degrees, the segments. Output: one
//! Float64Array: the apex x, y, z; then the pools flag (1 or 0) and the spot flag (1 when there is a spot, else 0), then the
//! spot's x, y and z (zeros when none); then each rim point's x, y and z, `segments` of them.

use rodeo_format::js;
use rodeo_format::Value;

pub fn beam_shape(f: &[f64]) -> Value {
    let g = |i: usize| f.get(i).copied().unwrap_or(f64::NAN);
    let lens = [g(0), g(1), g(2)];
    let focus = [g(3), g(4), g(5)];
    let field_deg = g(6);
    let segments = g(7).max(0.0) as usize;

    // the axis, from the lens to the focus, and its length (a focus at the lens points straight down)
    let d = [focus[0] - lens[0], focus[1] - lens[1], focus[2] - lens[2]];
    let len = js::hypot(&d);
    let u: [f64; 3] = if len > 1e-9 {
        [d[0] / len, d[1] / len, d[2] / len]
    } else {
        [0.0, 0.0, -1.0]
    };
    // the cosine and sine of the half angle, and of each segment's angle, are the engine's (the TypeScript computes them with
    // Math.cos and Math.sin and passes them in: an engine call from the module costs about 15 ns, and there are two a segment)
    let cos_a = g(8);
    let sin_a = g(9);

    // v1 is across the axis in its vertical plane, pointing up; v2 is across both
    let up = [-u[2] * u[0], -u[2] * u[1], 1.0 - u[2] * u[2]];
    let n = js::hypot(&up);
    let v1: [f64; 3] = if n > 1e-9 {
        [up[0] / n, up[1] / n, up[2] / n]
    } else {
        [1.0, 0.0, 0.0]
    };
    let v2 = [
        u[1] * v1[2] - u[2] * v1[1],
        u[2] * v1[0] - u[0] * v1[2],
        u[0] * v1[1] - u[1] * v1[0],
    ];

    // an edge that never reaches the floor stops this far from the lens
    let cap = js::max(js::max(2.0 * len, 2.0 * lens[2]), 1000.0);
    let mut rim: Vec<f64> = Vec::with_capacity(3 * segments);
    let mut all_on_floor = true;
    for i in 0..segments {
        let across = sin_a * g(10 + 2 * i);
        let round = sin_a * g(11 + 2 * i);
        let dir = [
            cos_a * u[0] + across * v1[0] + round * v2[0],
            cos_a * u[1] + across * v1[1] + round * v2[1],
            cos_a * u[2] + across * v1[2] + round * v2[2],
        ];
        let down = dir[2] < -1e-9 && lens[2] > 0.0;
        let k = if down { -lens[2] / dir[2] } else { cap };
        rim.push(lens[0] + k * dir[0]);
        rim.push(lens[1] + k * dir[1]);
        let z = if down { 0.0 } else { lens[2] + k * dir[2] };
        rim.push(z);
        if z != 0.0 {
            all_on_floor = false;
        }
    }

    // where the axis meets the floor, when it comes down to it
    let axis_down = u[2] < -1e-9 && lens[2] > 0.0;
    let (has_spot, spot) = if axis_down {
        let t = -lens[2] / u[2];
        (1.0, [lens[0] + t * u[0], lens[1] + t * u[1], 0.0])
    } else {
        (0.0, [0.0, 0.0, 0.0])
    };
    let pools = has_spot == 1.0 && all_on_floor;

    let mut out = vec![lens[0], lens[1], lens[2], if pools { 1.0 } else { 0.0 }, has_spot, spot[0], spot[1], spot[2]];
    out.extend(rim);
    Value::F64s(out)
}

/** The module's operations of this file: called by lib.rs for the ops 6301 and up. */
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    let f = input
        .at(0)
        .nums()
        .ok_or_else(|| "the numbers are numbers".to_string())?;
    match own {
        1 => Ok(beam_shape(&f)),
        _ => Err(format!("no operation {own} in beamShape")),
    }
}
