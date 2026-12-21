//! scene3d.ts's placed in Rust (op 1473): triangles put through a placement, each one's last two corners swapped when the
//! placement mirrors.
//!
//!   1473 placed(triangles, m) -> Float32Array of the placed triangles (m: the 12 numbers of a placement)
//!
//! The TypeScript's loop, step for step: the determinant in f64 in the same order, each corner's three numbers in f64 and
//! stored as f32, and a loop that runs while a triangle's last corner is inside the array (a part triangle at the end is
//! left as the TypeScript leaves it). A matrix shorter than twelve numbers, or a value that is not a number, is handed
//! to the TypeScript.

use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

type R<T> = Result<T, String>;

fn placed(t: &[f32], m: &[f64]) -> Vec<f32> {
    let mut out = vec![0.0f32; t.len()];
    let det = m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6]);
    let mut i = 0usize;
    while i + 8 < t.len() {
        for c in 0..3usize {
            // a mirrored triangle's corners run 0, 2, 1
            let from = i + 3 * c;
            let to = i + 3 * (if det < 0.0 && c > 0 { 3 - c } else { c });
            let (x, y, z) = (t[from] as f64, t[from + 1] as f64, t[from + 2] as f64);
            out[to] = (x * m[0] + y * m[3] + z * m[6] + m[9]) as f32;
            out[to + 1] = (x * m[1] + y * m[4] + z * m[7] + m[10]) as f32;
            out[to + 2] = (x * m[2] + y * m[5] + z * m[8] + m[11]) as f32;
        }
        i += 9;
    }
    out
}

pub fn call(op: u32, input: &Value) -> R<Value> {
    match op {
        1473 => {
            let t = match input.at(0) {
                Value::F32s(v) => v.clone(),
                _ => return Err(to_typescript("triangles that are not a Float32Array")),
            };
            let m = input.at(1).nums().ok_or_else(|| to_typescript("a placement that is not numbers"))?;
            if m.len() < 12 {
                return Err(to_typescript("a placement shorter than twelve numbers"));
            }
            Ok(Value::F32s(placed(&t, &m)))
        }
        _ => Err(format!("no operation {op}")),
    }
}
