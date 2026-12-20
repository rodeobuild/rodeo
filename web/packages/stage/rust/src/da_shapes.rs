//! daShapes.ts's nearestOnPath, step for step (the same float operations in the same order as the TypeScript body, which
//! runs without stage.wasm). Module 34, op 3401: the point of a run of lines nearest a point, in one call.
//!
//! Input: the run's points as one flat list of x, y pairs, and the point as two numbers. Output: 1 then the point's x and y
//! and the distance when the run has two points or more, or 0 then zeros (null in the TypeScript).

use rodeo_format::js;
use rodeo_format::Value;

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => {
            let pts = input.at(0).nums().ok_or_else(|| rodeo_format::wasm::to_typescript("the points are not a list of numbers"))?;
            let p = input.at(1).nums().ok_or_else(|| rodeo_format::wasm::to_typescript("the point is not a list of numbers"))?;
            if pts.len() % 2 != 0 || p.len() < 2 {
                return Err(rodeo_format::wasm::to_typescript("the points are not pairs, or the point is short"));
            }
            let (px, py) = (p[0], p[1]);
            let n = pts.len() / 2;
            // best: the point's x, y and distance; the first segment that gives the least, as the TypeScript keeps it
            let mut best: Option<(f64, f64, f64)> = None;
            for i in 1..n {
                let (ax, ay) = (pts[2 * (i - 1)], pts[2 * (i - 1) + 1]);
                let (bx, by) = (pts[2 * i], pts[2 * i + 1]);
                let dx = bx - ax;
                let dy = by - ay;
                let len2 = dx * dx + dy * dy;
                let t = if len2 < 1e-12 { 0.0 } else { js::max(0.0, js::min(1.0, ((px - ax) * dx + (py - ay) * dy) / len2)) };
                let (atx, aty) = (ax + dx * t, ay + dy * t);
                let distance = js::hypot2(px - atx, py - aty);
                let better = match best {
                    None => true,
                    Some((_, _, d)) => distance < d,
                };
                if better {
                    best = Some((atx, aty, distance));
                }
            }
            Ok(Value::from(match best {
                Some((x, y, d)) => vec![1.0, x, y, d],
                None => vec![0.0, 0.0, 0.0, 0.0],
            }))
        }
        _ => Err(format!("no operation {own} in da_shapes")),
    }
}
