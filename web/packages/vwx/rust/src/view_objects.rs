//! viewObjects.ts in Rust (op 1360): cameraDrawing, the plan drawing of a camera made from nothing. The camera's and the
//! Heliodon's parameters (cameraFields, heliodonParams) and the Heliodon's drawing (heliodonDrawing) are constant tables
//! the TypeScript builds each time; they stay there.
//!
//!   1360 cameraDrawing(reach, angle) -> NewShape[]
//!
//! The same shapes, in the same order and key order, as the TypeScript: a body and a lens (closed polygons) and the two edges
//! of the view. The tangent is the engine's own Math.tan (js::tan). A reach or angle that is not a number goes to the
//! TypeScript.

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

type R<T> = Result<T, String>;

fn num(v: &Value) -> R<f64> {
    match v {
        Value::Num(n) => Ok(*n),
        _ => Err(to_typescript("a camera size that is not a number")),
    }
}

fn pt(x: f64, y: f64) -> Value {
    Obj::new().set("x", x).set("y", y).into()
}

fn poly(points: &[(f64, f64)]) -> Value {
    let pts: Vec<Value> = points.iter().map(|&(x, y)| pt(x, y)).collect();
    Obj::new().set("kind", "polygon").set("points", Value::Arr(pts)).set("closed", true).into()
}

fn line(a: (f64, f64), b: (f64, f64)) -> Value {
    Obj::new().set("kind", "line").set("a", pt(a.0, a.1)).set("b", pt(b.0, b.1)).into()
}

/// cameraDrawing(reach, angle): a body (-250..150 by -150..150), a lens (150..320, flared), and the two edges of the view.
fn camera_drawing(reach: f64, angle: f64) -> Value {
    let half = js::tan((angle * std::f64::consts::PI) / 360.0) * reach;
    Value::Arr(vec![
        poly(&[(-250.0, -150.0), (150.0, -150.0), (150.0, 150.0), (-250.0, 150.0)]),
        poly(&[(150.0, -90.0), (320.0, -170.0), (320.0, 170.0), (150.0, 90.0)]),
        line((0.0, 0.0), (reach, half)),
        line((0.0, 0.0), (reach, -half)),
    ])
}

pub fn call(op: u32, input: &Value) -> R<Value> {
    match op {
        1360 => Ok(camera_drawing(num(input.at(0))?, num(input.at(1))?)),
        _ => Err(format!("no operation {op}")),
    }
}
