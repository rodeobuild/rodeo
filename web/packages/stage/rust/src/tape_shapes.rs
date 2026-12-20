//! tapeShapes.ts's dimensionTape, step for step (the same float operations in the same order as the TypeScript body):
//! module 25, op 2501, the whole tape in one call. The TypeScript checks the tape first (its length, spacing and the hash
//! limit) and writes each number's text, in the order the hash marks come; the module draws the line and the marks, and
//! places them and the numbers' anchors.
//!
//! Input: a (x, y), b (x, y), spacing, subdivisions, hash height, subdivision height, negative (1 or 0), numbers above
//! (1 or 0), from centre (1 or 0), centre offset, text height. Output: the numbers' angle (degrees), the line count, each
//! line's point count, the placed points (x, y) of the lines, the number count, then each number's placed x, y and its
//! value (the TypeScript writes the text from it).

use std::f64::consts::PI;

use rodeo_format::js;
use rodeo_format::Value;

use crate::detail::{num_arg, placed, P};

/** marks no further than this share of a mark's spacing past the tape's ends still count as on it */
const END_SLACK: f64 = 1e-6;
/** the gap between a hash mark's end and its number, in text heights */
const NUMBER_GAP: f64 = 0.4;

fn at(x: f64, y: f64) -> P {
    P { x, y }
}

/** The tape's settings after its checks. */
struct Tape {
    spacing: f64,
    subdivisions: f64,
    hash_h: f64,
    sub_h: f64,
    negative: bool,
    above: bool,
    from_centre: bool,
    centre_offset: f64,
    h: f64,
}

/** dimensionTape(a, b, t, h) after its checks: the tape's lines and numbers, placed. */
fn dimension_tape(a: P, b: P, t: &Tape) -> Vec<f64> {
    let length = js::hypot2(b.x - a.x, b.y - a.y);
    let angle = js::atan2(b.y - a.y, b.x - a.x);
    let zero = if t.from_centre { length / 2.0 + t.centre_offset } else { 0.0 };
    let sign = if t.negative { -1.0 } else { 1.0 };
    // the side the numbers go, in the tape's own terms (+1 to the left of the way it runs)
    let (left_x, left_y) = (-js::sin(angle), js::cos(angle));
    let left_is_above = left_y > 1e-9 || (left_y.abs() <= 1e-9 && left_x > 0.0);
    let side = if t.above == left_is_above { 1.0 } else { -1.0 };
    // numbers read along the tape, turned the right way up
    let (c, s) = (js::cos(angle), js::sin(angle));
    let text_angle = (if c < -1e-9 || (c.abs() <= 1e-9 && s < 0.0) { angle + PI } else { angle }) * (180.0 / PI);

    let mut lines: Vec<Vec<P>> = vec![vec![at(0.0, 0.0), at(length, 0.0)]];
    let mut numbers: Vec<(P, f64)> = Vec::new();
    let on_tape = |x: f64| x >= -END_SLACK * t.spacing && x <= length + END_SLACK * t.spacing;
    let subs = js::max(0.0, js::round(t.subdivisions));
    let first = ((0.0 - zero) / t.spacing - END_SLACK).ceil();
    let last = ((length - zero) / t.spacing + END_SLACK).floor();
    // subdivisions before the first hash mark and after the last count too
    let mut k = first - 1.0;
    while k <= last {
        let x = zero + k * t.spacing;
        if k >= first {
            lines.push(vec![at(x, -t.hash_h / 2.0), at(x, t.hash_h / 2.0)]);
            // counted in whole spacings, so 0 reads as 0 and not a rounding error either side of it
            let value = if k == 0.0 { 0.0 } else { sign * k * t.spacing };
            numbers.push((at(x, side * (t.hash_h / 2.0 + (NUMBER_GAP + 0.5) * t.h)), value));
        }
        let mut j = 1.0;
        while j <= subs {
            let s = x + (j * t.spacing) / (subs + 1.0);
            if on_tape(s) {
                lines.push(vec![at(s, -t.sub_h / 2.0), at(s, t.sub_h / 2.0)]);
            }
            j += 1.0;
        }
        k += 1.0;
    }
    let placed_lines: Vec<Vec<P>> = lines.iter().map(|l| placed(l, a, angle)).collect();
    let mut out = vec![text_angle, placed_lines.len() as f64];
    for l in &placed_lines {
        out.push(l.len() as f64);
    }
    for l in &placed_lines {
        for p in l {
            out.push(p.x);
            out.push(p.y);
        }
    }
    out.push(numbers.len() as f64);
    for (p, value) in &numbers {
        let q = placed(&[*p], a, angle)[0];
        out.extend_from_slice(&[q.x, q.y, *value]);
    }
    out
}

/** The module's operations of this file: called by lib.rs for the ops 2501 and up. */
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // dimensionTape(a, b, spacing, subdivisions, hashHeight, subdivisionHeight, negative, numbers above, fromCentre,
        // centreOffset, text height)
        1 => {
            let a = at(num_arg(input.at(0), "a x")?, num_arg(input.at(1), "a y")?);
            let b = at(num_arg(input.at(2), "b x")?, num_arg(input.at(3), "b y")?);
            let flag = |i: usize, what: &str| -> Result<bool, String> { Ok(num_arg(input.at(i), what)? != 0.0) };
            let t = Tape {
                spacing: num_arg(input.at(4), "the spacing")?,
                subdivisions: num_arg(input.at(5), "the subdivisions")?,
                hash_h: num_arg(input.at(6), "the hash height")?,
                sub_h: num_arg(input.at(7), "the subdivision height")?,
                negative: flag(8, "negative")?,
                above: flag(9, "the numbers above")?,
                from_centre: flag(10, "from centre")?,
                centre_offset: num_arg(input.at(11), "the centre offset")?,
                h: num_arg(input.at(12), "the text height")?,
            };
            Ok(Value::from(dimension_tape(a, b, &t)))
        }
        _ => Err(format!("no operation {own} in tapeShapes")),
    }
}
