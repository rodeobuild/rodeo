//! meshFile.ts's nearOrigin, the decision and the shift, in Rust (op 1427). The TypeScript walks the MeshFile's tree and
//! flattens every point to its x and y (the pairs of each xyz array, and each instance's origin), then the module gives
//! the move, and the TypeScript moves the points in place (the mutation stays in TypeScript).
//!
//!   1427 nearOriginMove(mm, pairs) -> [dx, dy] | null
//!
//! `pairs` is x0, y0, x1, y1, ... over every point. null when there are no points, their x reads as not finite, or the
//! largest coordinate is within 10 km (FAR_MM). The extent uses strict comparisons, as the TypeScript does: a NaN never
//! updates it.

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

type R<T> = Result<T, String>;

/// How far from the origin a model's x or y may lie before it is moved (mm).
const FAR_MM: f64 = 10_000_000.0;

pub fn call(op: u32, input: &Value) -> R<Value> {
    match op {
        1427 => {
            let mm = input.at(0).as_f64().ok_or_else(|| to_typescript("a unit size that is not a number"))?;
            let pairs = input.at(1).nums().ok_or_else(|| to_typescript("points that are not numbers"))?;
            let mut x0 = f64::INFINITY;
            let mut y0 = f64::INFINITY;
            let mut x1 = f64::NEG_INFINITY;
            let mut y1 = f64::NEG_INFINITY;
            for p in pairs.chunks_exact(2) {
                let (x, y) = (p[0], p[1]);
                if x < x0 {
                    x0 = x;
                }
                if x > x1 {
                    x1 = x;
                }
                if y < y0 {
                    y0 = y;
                }
                if y > y1 {
                    y1 = y;
                }
            }
            if !x0.is_finite() {
                return Ok(Value::Null);
            }
            let largest = js::max_of(&[x0.abs(), x1.abs(), y0.abs(), y1.abs()]);
            let far = largest * mm > FAR_MM;
            if !far {
                return Ok(Value::Null);
            }
            let metre = 1000.0 / mm;
            let dx = js::round((x0 + x1) / 2.0 / metre) * metre;
            let dy = js::round((y0 + y1) / 2.0 / metre) * metre;
            Ok(Value::Nums(vec![dx, dy]))
        }
        _ => Err(format!("no mesh origin op {op}")),
    }
}
