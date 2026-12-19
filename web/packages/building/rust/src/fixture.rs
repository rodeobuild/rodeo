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

// ---- backsplashLine (op 2002). geom's pointInPolygon and signedArea are copied here from geom's TypeScript bodies
// (pointInPolygonTs, signedAreaTs); its offsetPolyline, intersectLines and unitVector are railing.rs's copies, shared.

use crate::railing::{intersect_lines, offset_polyline, unit_vector, P};

const DEEPER: &str = "The backsplash is deeper than the countertop.";

/** geom's signedArea (signedAreaTs): the shoelace sum over the edges, halved. */
fn signed_area(pts: &[P]) -> f64 {
    let n = pts.len();
    let mut sum = 0.0;
    for i in 0..n {
        let j = (i + n - 1) % n;
        sum += pts[j].x * pts[i].y - pts[i].x * pts[j].y;
    }
    sum / 2.0
}

/** geom's pointInPolygon (pointInPolygonTs): the even-odd crossing test. */
fn point_in_polygon(p: P, pts: &[P]) -> bool {
    let n = pts.len();
    let mut inside = false;
    for i in 0..n {
        let j = (i + n - 1) % n;
        let a = pts[i];
        let b = pts[j];
        if (a.y > p.y) != (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x {
            inside = !inside;
        }
    }
    inside
}

fn flat_value(pts: &[P]) -> Value {
    Value::Nums(pts.iter().flat_map(|p| [p.x, p.y]).collect())
}

/** backsplashLine(outline, edges, thickness) in the TypeScript: the flat line, or the message. */
fn backsplash_line(outline: &[P], edges: f64, thickness: f64) -> Result<Value, String> {
    let n = outline.len();
    let k = js::min_of(&[edges.floor(), n as f64]);
    if k <= 0.0 || !(thickness > 0.0) {
        return Ok(Value::Nums(Vec::new()));
    }
    // a NaN count (a NaN edges) makes the TypeScript's chain empty, which offsets to nothing
    if k.is_nan() {
        return Ok(Value::from(DEEPER));
    }
    // inside lies to the left of a counter-clockwise outline's edges
    let inward = if signed_area(outline) > 0.0 { thickness } else { -thickness };
    if k == n as f64 {
        return Ok(match offset_polyline(outline, true, inward) {
            Some(ring) if signed_area(&ring) * signed_area(outline) > 0.0 => {
                let mut pts = ring.clone();
                pts.push(ring[0]);
                flat_value(&pts)
            }
            _ => Value::from(DEEPER),
        });
    }
    let ku = k as usize;
    let chain: Vec<P> = outline[..ku + 1].to_vec();
    let inner = match offset_polyline(&chain, false, inward) {
        Some(v) => v,
        None => return Ok(Value::from(DEEPER)),
    };
    let m = inner.len();
    // its ends meet the edges either side of the chain: the last edge before it and the one after it
    let before_a = outline[n - 1];
    let before_b = outline[0];
    let after_a = outline[ku % n];
    let after_b = outline[(ku + 1) % n];
    let first = intersect_lines(inner[0], unit_vector(inner[0], inner[1]), before_a, unit_vector(before_a, before_b));
    let last = intersect_lines(inner[m - 1], unit_vector(inner[m - 2], inner[m - 1]), after_a, unit_vector(after_a, after_b));
    let (Some(first), Some(last)) = (first, last) else {
        return Ok(Value::from(DEEPER));
    };
    let mut line: Vec<P> = vec![first];
    line.extend_from_slice(&inner[1..m - 1]);
    line.push(last);
    // it fits when each stretch runs as its edge does, its ends meet the edges beside it, and its corners lie inside
    let along = |p: P, q: P, a: P, b: P| (q.x - p.x) * (b.x - a.x) + (q.y - p.y) * (b.y - a.y) > 0.0;
    let on = |p: P, a: P, b: P| -> bool {
        let t = ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / ((b.x - a.x) * (b.x - a.x) + (b.y - a.y) * (b.y - a.y));
        t >= -1e-9 && t <= 1.0 + 1e-9
    };
    let mut fits = true;
    for i in 1..line.len() {
        // chain[i] past its end is undefined in the TypeScript, which throws: the TypeScript gives that answer
        let (Some(&ca), Some(&cb)) = (chain.get(i - 1), chain.get(i)) else {
            return Err(to_typescript("the backsplash chain is short of its edges"));
        };
        if !along(line[i - 1], line[i], ca, cb) {
            fits = false;
            break;
        }
    }
    if fits {
        fits = on(first, before_a, before_b) && on(last, after_a, after_b);
    }
    if fits {
        fits = line[1..line.len() - 1].iter().all(|&q| point_in_polygon(q, outline));
    }
    Ok(if fits { flat_value(&line) } else { Value::from(DEEPER) })
}

/** A flat list of x, y pairs as points; anything else is handed to the TypeScript. */
fn flat_points(v: &Value) -> Result<Vec<P>, String> {
    let flat = v.nums().ok_or_else(|| to_typescript("the outline is a list of numbers"))?;
    if flat.len() % 2 != 0 {
        return Err(to_typescript("the points come in pairs"));
    }
    Ok(flat.chunks_exact(2).map(|c| P { x: c[0], y: c[1] }).collect())
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // backsplashLine(outline, edges, thickness): the flat line, or the message
        2 => {
            let outline = flat_points(input.at(0))?;
            let edges = match input.at(1) {
                Value::Num(n) => *n,
                _ => return Err(to_typescript("the backsplash's edges are not a number")),
            };
            let thickness = match input.at(2) {
                Value::Num(n) => *n,
                _ => return Err(to_typescript("the backsplash's thickness is not a number")),
            };
            backsplash_line(&outline, edges, thickness)
        }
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
