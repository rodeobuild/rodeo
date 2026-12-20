//! The fastener redraws in one call each (module 22: op 2200 and up). A step takes one fastener's settings, where it stands
//! (at) and how it is turned (angle), and gives its drawing already placed: outlines and lines as runs of points, circles as
//! (x, y, radius) triples, the hidden lines placed, and the hidden lines' dashes placed as four numbers a dash. Each step is
//! the same steps as its `...StepTs` body in ../../src (the same float operations in the same order), and a refusal comes
//! back as a code the TypeScript maps to the same words.
//!
//! Op 2201 retainingRingStep 1: a retaining ring or washer (see ring_shapes.rs). Arguments: the ring's arguments as module 16
//! takes them (its form, the flag, five figures and the view, word 8), then atX, atY and angle. A status 1 answer carries the
//! code ring_problem_code gave (1 to 5, the words ringProblemWords maps).
//!
//! Op 2200 wingStep 0: a wing nut (see wing_shapes.rs for its drawing). Arguments: [spread, height, thickness, between,
//! boss, bossHeight, thread, form, view, beyond, atX, atY, angle, dash, period, dashed (1 when the document's dashed line
//! type is in use: no dashes then)]. A status 1 answer carries code 1 (its wings must stand higher than its boss) or 2
//! (its wings must spread wider than its boss).

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

use crate::machine_shapes::P;
use crate::ring_shapes;
use crate::wing_shapes::{self, opt_num, num, runs, word, Wing};

/// Most steps the hidden lines' dashing takes in one call (the same limit as geom's DASH_STEP_LIMIT).
const DASH_STEP_LIMIT: u64 = 20_000_000;

fn p(x: f64, y: f64) -> P {
    P { x, y }
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        0 => wing_step(input),
        1 => ring_step(input),
        _ => Err(format!("no fastener step operation {own}")),
    }
}

/// The dash ends of every run of hidden lines, flat as four numbers a dash, in the unplaced drawing's place (dashPiecesTs
/// in geom's hiddenDashes.ts, the same steps). Too many dashes is handed to the TypeScript, which throws the same error.
fn dash_ends(runs: &[Vec<P>], dash: f64, period: f64) -> Result<Vec<f64>, String> {
    let mut out: Vec<f64> = Vec::new();
    // no period to step by: no dashes
    if !(period > 0.0) {
        return Ok(out);
    }
    let mut steps: u64 = 0;
    for line in runs {
        let mut along = 0.0f64;
        for k in 1..line.len() {
            let (a, b) = (line[k - 1], line[k]);
            let len = js::hypot(&[a.x - b.x, a.y - b.y]);
            let mut t = -(along % period);
            while t < len {
                steps += 1;
                if steps > DASH_STEP_LIMIT {
                    return Err(to_typescript("hidden lines: too many dashes to draw"));
                }
                let from = js::max(0.0, t);
                let to = js::min(len, t + dash);
                if to - from > 1e-9 {
                    out.push(a.x + ((b.x - a.x) * from) / len);
                    out.push(a.y + ((b.y - a.y) * from) / len);
                    out.push(a.x + ((b.x - a.x) * to) / len);
                    out.push(a.y + ((b.y - a.y) * to) / len);
                }
                t += period;
            }
            along += len;
        }
    }
    Ok(out)
}

/// A step's status answer without a drawing: status 1 with its code.
fn refused(code: f64) -> Value {
    Value::from(
        Obj::new()
            .set("status", Value::from(1.0))
            .set("code", Value::from(code))
            .set("outlines", Value::F64s(Vec::new()))
            .set("outlineLens", Value::Nums(Vec::new()))
            .set("lines", Value::F64s(Vec::new()))
            .set("lineLens", Value::Nums(Vec::new()))
            .set("circles", Value::F64s(Vec::new()))
            .set("hidden", Value::F64s(Vec::new()))
            .set("hiddenLens", Value::Nums(Vec::new()))
            .set("dashes", Value::F64s(Vec::new())),
    )
}

/// wingStep(w, view, beyond, at, angle, dashing): the wing nut's drawing placed in one answer (see the module's notes).
fn wing_step(input: &Value) -> Result<Value, String> {
    let w = Wing {
        spread: num(input, 0)?,
        height: num(input, 1)?,
        thickness: num(input, 2)?,
        between: num(input, 3)?,
        boss: num(input, 4)?,
        boss_height: num(input, 5)?,
        thread: num(input, 6)?,
        stamped: word(input, 7) == "stamped",
        hollow: word(input, 7) == "hollow",
    };
    let view = word(input, 8);
    let beyond = opt_num(input, 9)?;
    let at = p(num(input, 10)?, num(input, 11)?);
    let angle = num(input, 12)?;
    let dash = num(input, 13)?;
    let period = num(input, 14)?;
    let dashed = num(input, 15)? != 0.0;
    if !(w.height > w.boss_height) {
        return Ok(refused(1.0));
    }
    if !(w.spread > w.boss) {
        return Ok(refused(2.0));
    }
    let d = wing_shapes::wing_nut(&w, view, beyond);
    let (c, s) = (js::cos(angle), js::sin(angle));
    let place = |q: &P| p(at.x + q.x * c - q.y * s, at.y + q.x * s + q.y * c);
    let outlines: Vec<Vec<P>> = d.outlines.iter().map(|r| r.iter().map(place).collect()).collect();
    let lines: Vec<Vec<P>> = d.lines.iter().map(|r| r.iter().map(place).collect()).collect();
    let hidden: Vec<Vec<P>> = d.hidden.iter().map(|r| r.iter().map(place).collect()).collect();
    let mut circles = Vec::with_capacity(d.circles.len() * 3);
    for (q, radius) in &d.circles {
        let o = place(q);
        circles.extend_from_slice(&[o.x, o.y, *radius]);
    }
    let mut dashes = Vec::new();
    if !dashed {
        let flat = dash_ends(&d.hidden, dash, period)?;
        for k in (0..flat.len()).step_by(4) {
            let (a, b) = (place(&p(flat[k], flat[k + 1])), place(&p(flat[k + 2], flat[k + 3])));
            dashes.extend_from_slice(&[a.x, a.y, b.x, b.y]);
        }
    }
    let (flat_outlines, outline_lens) = runs(&outlines);
    let (flat_lines, line_lens) = runs(&lines);
    let (flat_hidden, hidden_lens) = runs(&hidden);
    Ok(Value::from(
        Obj::new()
            .set("status", Value::from(0.0))
            .set("code", Value::from(0.0))
            .set("outlines", Value::F64s(flat_outlines))
            .set("outlineLens", Value::Nums(outline_lens))
            .set("lines", Value::F64s(flat_lines))
            .set("lineLens", Value::Nums(line_lens))
            .set("circles", Value::F64s(circles))
            .set("hidden", Value::F64s(flat_hidden))
            .set("hiddenLens", Value::Nums(hidden_lens))
            .set("dashes", Value::F64s(dashes)),
    ))
}

/// retainingRingStep(ring, view, at, angle): the ring's drawing placed in one answer (see the module's notes).
fn ring_step(input: &Value) -> Result<Value, String> {
    let ring = ring_shapes::ring_of(input)?;
    let code = ring_shapes::ring_problem_code(&ring);
    if code != 0 {
        return Ok(refused(code as f64));
    }
    let d = ring_shapes::retaining_ring(&ring, word(input, 8));
    let at = p(num(input, 9)?, num(input, 10)?);
    let angle = num(input, 11)?;
    let (c, s) = (js::cos(angle), js::sin(angle));
    let place = |q: &P| p(at.x + q.x * c - q.y * s, at.y + q.x * s + q.y * c);
    let outlines: Vec<Vec<P>> = d.outlines.iter().map(|r| r.iter().map(place).collect()).collect();
    let lines: Vec<Vec<P>> = d.lines.iter().map(|r| r.iter().map(place).collect()).collect();
    let mut circles = Vec::with_capacity(d.circles.len() * 3);
    for (q, radius) in &d.circles {
        let o = place(q);
        circles.extend_from_slice(&[o.x, o.y, *radius]);
    }
    let (flat_outlines, outline_lens) = runs(&outlines);
    let (flat_lines, line_lens) = runs(&lines);
    Ok(Value::from(
        Obj::new()
            .set("status", Value::from(0.0))
            .set("code", Value::from(0.0))
            .set("outlines", Value::F64s(flat_outlines))
            .set("outlineLens", Value::Nums(outline_lens))
            .set("lines", Value::F64s(flat_lines))
            .set("lineLens", Value::Nums(line_lens))
            .set("circles", Value::F64s(circles))
            .set("hidden", Value::F64s(Vec::new()))
            .set("hiddenLens", Value::Nums(Vec::new()))
            .set("dashes", Value::F64s(Vec::new())),
    ))
}
