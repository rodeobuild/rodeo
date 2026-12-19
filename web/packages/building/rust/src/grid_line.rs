//! gridLineShapes.ts's grid line, step for step (the same float operations in the same order as gridLineTs): op 801
//! gridLine(path, look). The path is one flat Float64Array of (x, y) pairs; the look is the object the TypeScript takes.
//! Its label must be a string (its length counted in UTF-16 units, as JavaScript counts it) and its numbers numbers, or the
//! input is handed to the TypeScript (to_typescript). Its bubbles are read as the TypeScript reads them: "both", "none" and
//! "start" by their names, anything else as the end (as `[look.bubbles]` gives the TypeScript one end to draw).

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

const LABEL_SHARE: f64 = 0.6;
const LABEL_FIT: f64 = 0.8;
/// stage's markerShapes CHAR_WIDTH, kept in step with it.
const CHAR_WIDTH: f64 = 0.6;

#[derive(Clone, Copy)]
struct P {
    x: f64,
    y: f64,
}

fn add(a: P, b: P, k: f64) -> P {
    P { x: a.x + b.x * k, y: a.y + b.y * k }
}

/// geom's dist: Math.hypot of the difference.
fn dist(a: P, b: P) -> f64 {
    js::hypot(&[a.x - b.x, a.y - b.y])
}

/// The unit direction from `a` to `b`, or None when they meet.
fn unit(a: P, b: P) -> Option<P> {
    let d = dist(a, b);
    if d > 0.0 {
        Some(P { x: (b.x - a.x) / d, y: (b.y - a.y) / d })
    } else {
        None
    }
}

/// The way out of the path past its start (`start`) or its end: from the nearest other point toward that end.
fn outward(path: &[P], start: bool) -> Option<P> {
    let rev: Vec<P> = if start { Vec::new() } else { path.iter().rev().copied().collect() };
    let pts: &[P] = if start { path } else { &rev };
    for i in 1..pts.len() {
        if let Some(u) = unit(pts[i], pts[0]) {
            return Some(u);
        }
    }
    None
}

fn pt_value(p: P) -> Value {
    Value::from(Obj::new().set("x", p.x).set("y", p.y))
}

fn ring_value(ring: &[P]) -> Value {
    Value::Arr(ring.iter().map(|p| pt_value(*p)).collect())
}

fn text_value(anchor: P, text: &str, height: f64) -> Value {
    Value::from(
        Obj::new()
            .set("at", pt_value(anchor))
            .set("text", text)
            .set("height", height)
            .set("justify", "centre"),
    )
}

fn num(v: &Value) -> Result<f64, String> {
    match v {
        Value::Num(n) => Ok(*n),
        _ => Err(to_typescript("a grid line's number is not a number")),
    }
}

/// gridLine(path, look): the drawing, or null when the path has no length or the bubble no size.
fn grid_line(path: &[P], label: &str, r: f64, shoulder_start: f64, shoulder_end: f64, both: bool, none: bool, start_only: bool) -> Result<Value, String> {
    if path.len() < 2 || !(r > 0.0) || outward(path, true).is_none() {
        return Ok(Value::Null);
    }
    // which ends get a bubble, in the TypeScript's order: start first when both
    let ends: Vec<bool> = if both {
        vec![true, false]
    } else if none {
        Vec::new()
    } else {
        vec![start_only]
    };
    let mut lines: Vec<Vec<P>> = vec![path.to_vec()];
    let mut circles: Vec<(P, f64)> = Vec::new();
    let mut texts: Vec<Value> = Vec::new();
    let len = label.encode_utf16().count() as f64;
    let height = js::min(LABEL_SHARE * r, (2.0 * LABEL_FIT * r) / (CHAR_WIDTH * js::max(1.0, len)));
    for start in ends {
        let at = if start { path[0] } else { path[path.len() - 1] };
        let u = match outward(path, start) {
            Some(u) => u,
            None => return Err(to_typescript("a grid line's way out is missing")),
        };
        let shoulder = js::max(0.0, if start { shoulder_start } else { shoulder_end });
        if shoulder > 0.0 {
            lines.push(vec![at, add(at, u, shoulder)]);
        }
        let c = add(at, u, shoulder + r);
        circles.push((c, r));
        if !label.is_empty() {
            texts.push(text_value(c, label, height));
        }
    }
    Ok(Value::from(
        Obj::new()
            .set("outlines", Value::Arr(Vec::new()))
            .set("lines", Value::Arr(lines.iter().map(|l| ring_value(l)).collect()))
            .set(
                "circles",
                Value::Arr(circles.iter().map(|(c, r)| Value::from(Obj::new().set("center", pt_value(*c)).set("radius", *r))).collect()),
            )
            .set("filled", Value::Arr(Vec::new()))
            .set("texts", Value::Arr(texts)),
    ))
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // gridLine(path, look)
        1 => {
            let flat = input.at(0).nums().ok_or("the path is a list of numbers")?;
            if flat.len() % 2 != 0 {
                return Err("the path comes in pairs".into());
            }
            let path: Vec<P> = flat.chunks_exact(2).map(|c| P { x: c[0], y: c[1] }).collect();
            let look = input.at(1);
            let label = match look.get("label") {
                Value::Str(s) => s.as_str(),
                _ => return Err(to_typescript("a grid line's label is not a string")),
            };
            let r = num(look.get("r"))?;
            let shoulder_start = num(look.get("shoulderStart"))?;
            let shoulder_end = num(look.get("shoulderEnd"))?;
            let bubbles = look.get("bubbles").as_str();
            let both = bubbles == Some("both");
            let none = bubbles == Some("none");
            let start_only = bubbles == Some("start");
            grid_line(&path, label, r, shoulder_start, shoulder_end, both, none, start_only)
        }
        _ => Err(format!("no operation {own}")),
    }
}
