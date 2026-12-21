//! A CAD plug-in guest polyline's bulges as Rodeo's vertices (src/guestBulge.ts, bulgedVertices in features/cadplugins/guestDoc.ts),
//! as geom module 64: op 6401 bulgedVertices. Input: the points flat as x y z, the bulges (one per point, 0 when none), and
//! the closed flag as a Float64Array of one. Output: a Float64Array of the count, then x y per output point, then one kind
//! per point (0 corner, 1 through). The same float operations in the same order as the TypeScript's `*Ts` body; Math.hypot as
//! js::hypot2. A non-finite number is handed to the TypeScript.

use rodeo_format::{js, wasm, Value};

/// the tolerance below which a bulge, or an edge, counts as none (guestDoc.ts EPS)
const EPS: f64 = 1e-9;

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => {
            let flat = match input.at(0) {
                Value::F64s(f) if f.len() % 3 == 0 => f,
                _ => return Err(wasm::to_typescript("points as x y z")),
            };
            let bulges = match input.at(1) {
                Value::F64s(f) => f,
                _ => return Err(wasm::to_typescript("bulges")),
            };
            let closed = match input.at(2) {
                Value::F64s(f) if f.len() == 1 => f[0] != 0.0,
                _ => return Err(wasm::to_typescript("the closed flag")),
            };
            let n = flat.len() / 3;
            if bulges.len() != n || !flat.iter().chain(bulges.iter()).all(|x| x.is_finite()) {
                return Err(wasm::to_typescript("a number that is not finite, or bulges that do not match the points"));
            }
            // written by index into arrays made full size (a push per number cost the module a capacity check each): a corner
            // for each point, and a through point after it for each bulged edge, so at most two records a point
            let mut coords = vec![0f64; 4 * n];
            let mut kinds = vec![0f64; 2 * n];
            let mut count = 0usize;
            for i in 0..n {
                let p = [flat[3 * i], flat[3 * i + 1]];
                coords[2 * count] = p[0];
                coords[2 * count + 1] = p[1];
                kinds[count] = 0.0;
                count += 1;
                let b = bulges[i];
                if b.abs() < EPS || (!closed && i == n - 1) {
                    continue;
                }
                let j = (i + 1) % n;
                let q = [flat[3 * j], flat[3 * j + 1]];
                let dx = q[0] - p[0];
                let dy = q[1] - p[1];
                let d = js::hypot2(dx, dy);
                if d < EPS {
                    continue;
                }
                let sag = (b * d) / 2.0;
                coords[2 * count] = (p[0] + q[0]) / 2.0 + (sag * dy) / d;
                coords[2 * count + 1] = (p[1] + q[1]) / 2.0 - (sag * dx) / d;
                kinds[count] = 1.0;
                count += 1;
            }
            let mut out: Vec<f64> = Vec::with_capacity(1 + 3 * count);
            out.push(count as f64);
            out.extend_from_slice(&coords[..2 * count]);
            out.extend_from_slice(&kinds[..count]);
            Ok(Value::F64s(out))
        }
        _ => Err(format!("no operation {}", 6400 + own)),
    }
}
