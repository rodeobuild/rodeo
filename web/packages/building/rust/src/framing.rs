//! framingShapes.ts's framingMember, step for step (the same float operations in the same order as the TypeScript), module 21,
//! op 2101 framingMember(a, b, m, textSize): the member's outline, its centre line, its span and its label's place, as one
//! call. A member that can't be drawn comes back as its message (a string, as the TypeScript returns it). A field that is not
//! a number is handed to the TypeScript. geom's dist is copied here as building's other modules copy geom's helpers.

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};
use std::f64::consts::PI;

/** MAX_MITER: the steepest miter offered, degrees either way from a square cut */
const MAX_MITER: f64 = 80.0;

#[derive(Clone, Copy, Debug, PartialEq)]
struct P {
    x: f64,
    y: f64,
}

fn at(x: f64, y: f64) -> P {
    P { x, y }
}

/** geom's dist: Math.hypot(a.x - b.x, a.y - b.y) */
fn dist(a: P, b: P) -> f64 {
    js::hypot(&[a.x - b.x, a.y - b.y])
}

fn point_value(p: P) -> Value {
    Value::from(Obj::new().set("x", p.x).set("y", p.y))
}

fn num(v: &Value) -> Result<f64, String> {
    match v {
        Value::Num(n) => Ok(*n),
        _ => Err(to_typescript("a framing member's number is not a number")),
    }
}

fn point(v: &Value) -> Result<P, String> {
    Ok(at(num(v.get("x"))?, num(v.get("y"))?))
}

/** framingMember(a, b, m, textSize): either the plan or the message the TypeScript gives. */
fn framing_member(a: P, b: P, width: f64, start_miter: f64, end_miter: f64, inset: f64, overhang: f64, text_size: f64) -> Result<Value, String> {
    let span = dist(a, b);
    if !(span > 0.0) {
        return Ok(Value::from("Click two points apart for the framing member."));
    }
    if !(width > 0.0) {
        return Ok(Value::from("Set a Width over 0."));
    }
    if start_miter.abs() > MAX_MITER || end_miter.abs() > MAX_MITER {
        return Ok(Value::from(format!("Keep the miters within {}° of square.", js::num_to_string(MAX_MITER))));
    }
    let u = at((b.x - a.x) / span, (b.y - a.y) / span);
    let n = at(-u.y, u.x);
    let s = at(a.x - u.x * inset, a.y - u.y * inset);
    let e = at(b.x + u.x * overhang, b.y + u.y * overhang);
    let length = span + inset + overhang;
    if !(length > 0.0) {
        return Ok(Value::from("The bearing inset and overhang leave nothing of the framing member."));
    }
    let half = width / 2.0;
    let ts = js::tan((start_miter * PI) / 180.0) * half;
    let te = js::tan((end_miter * PI) / 180.0) * half;
    // the left edge runs ts + te longer than the middle, the right edge as much shorter
    if !(length - (ts + te).abs() > 0.0) {
        return Ok(Value::from("The miters cross: make the framing member longer or its miters smaller."));
    }
    let p = |o: P, across: f64, along: f64| -> P { at(o.x + n.x * across + u.x * along, o.y + n.y * across + u.y * along) };
    let outline = [p(s, half, -ts), p(s, -half, ts), p(e, -half, -te), p(e, half, te)];
    let mid = at((s.x + e.x) / 2.0, (s.y + e.y) / 2.0);
    let mut angle = (js::atan2(u.y, u.x) * 180.0) / PI;
    if angle > 90.0 {
        angle -= 180.0;
    } else if angle <= -90.0 {
        angle += 180.0;
    }
    // above the member as its label reads
    let r = (angle * PI) / 180.0;
    let off = half + text_size;
    let label_at = at(mid.x - js::sin(r) * off, mid.y + js::cos(r) * off);
    let flat_outline: Vec<f64> = outline.iter().flat_map(|q| [q.x, q.y]).collect();
    Ok(Value::from(
        Obj::new()
            .set("outline", Value::Nums(flat_outline))
            .set("centre", Value::Nums(vec![s.x, s.y, e.x, e.y]))
            .set("span", span)
            .set("label", Value::from(Obj::new().set("at", point_value(label_at)).set("angle", angle))),
    ))
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // framingMember(a, b, m, textSize)
        1 => {
            let a = point(input.at(0))?;
            let b = point(input.at(1))?;
            let m = input.at(2);
            let width = num(m.get("width"))?;
            let start_miter = num(m.get("startMiter"))?;
            let end_miter = num(m.get("endMiter"))?;
            let inset = num(m.get("inset"))?;
            let overhang = num(m.get("overhang"))?;
            let text_size = num(input.at(3))?;
            framing_member(a, b, width, start_miter, end_miter, inset, overhang, text_size)
        }
        _ => Err(format!("no operation {own}")),
    }
}
