//! fixtureShapes.ts's focusPoint, step for step (the same float operations in the same order as the TypeScript), module 20,
//! op 2001 focusPoint(size, octagon, name, textSize): a focus point's octagon (a flat side up, or none for a locus) and its
//! name to the right, as one call. The name is trimmed with JavaScript's trim (js::trim). A name that is not a string, and
//! a flag that is not a boolean, are handed to the TypeScript (its trim throws on a non-string).

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};
use std::f64::consts::PI;

/** OCTAGON: points round a focus point's octagon */
const OCTAGON: usize = 8;

fn num(v: &Value) -> Result<f64, String> {
    match v {
        Value::Num(n) => Ok(*n),
        _ => Err(to_typescript("a focus point's number is not a number")),
    }
}

/** focusPoint: the octagon's corners (one ring, or none), and the name's text (one, or none when blank). */
fn focus_point(size: f64, octagon: bool, name: &str, text_size: f64) -> Value {
    let (outline, reach): (Vec<f64>, f64) = if octagon {
        let r = size / 2.0 / js::cos(PI / OCTAGON as f64);
        let flat: Vec<f64> = (0..OCTAGON)
            .flat_map(|i| {
                let a = ((2 * i + 1) as f64 * PI) / OCTAGON as f64;
                [r * js::cos(a), r * js::sin(a)]
            })
            .collect();
        (flat, size / 2.0)
    } else {
        (Vec::new(), 0.0)
    };
    let outline_counts: Vec<f64> = if octagon { vec![OCTAGON as f64] } else { Vec::new() };
    let label = js::trim(name);
    let texts: Vec<Value> = if label.is_empty() {
        Vec::new()
    } else {
        vec![Value::from(
            Obj::new()
                .set("at", Value::from(Obj::new().set("x", reach + text_size * 0.5).set("y", 0.0)))
                .set("text", label)
                .set("height", text_size)
                .set("justify", "left"),
        )]
    };
    Value::from(
        Obj::new()
            .set("outlineCounts", Value::Nums(outline_counts))
            .set("outlinePts", Value::Nums(outline))
            .set("texts", Value::Arr(texts)),
    )
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // focusPoint(size, octagon, name, textSize)
        1 => {
            let size = num(input.at(0))?;
            let octagon = input.at(1).as_bool().ok_or_else(|| to_typescript("a focus point's octagon is not a boolean"))?;
            let name = input.at(2).as_str().ok_or_else(|| to_typescript("a focus point's name is not a string"))?;
            let text_size = num(input.at(3))?;
            Ok(focus_point(size, octagon, name, text_size))
        }
        _ => Err(format!("no operation {own}")),
    }
}
