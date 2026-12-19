//! legendShapes.ts's legendLayout, step for step (the same float operations in the same order as the TypeScript's body,
//! which still runs without stage.wasm as legendLayoutTs): module 9, op 901.
//!
//! The TypeScript passes the title's length and each row's signal length (UTF-16 units, as JavaScript counts them), whether
//! the counts show, and the scale. The answer is flat: the width and height, the title's point, the blank's point, then for
//! each row its four points (from, to, name, count), x then y each. legendRows (the signals and their counts) stays in
//! TypeScript: it sorts with localeCompare.

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

/// paper mm
const PAD: f64 = 2.0;
const TITLE_ROW: f64 = 6.0;
const ROW: f64 = 5.0;
const SAMPLE: f64 = 12.0;
const GAP: f64 = 3.0;
/// a character of the legend's writing, roughly, on paper
const CHAR: f64 = 1.5;
const COUNT: f64 = 8.0;
const LEGEND_TITLE_MM: f64 = 3.0;
const LEGEND_TEXT_MM: f64 = 2.5;

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // legendLayout: (title length, the rows' signal lengths, showCount, scale)
        1 => layout(input),
        _ => Err(format!("no operation {own} in legend_shapes")),
    }
}

/// A number that is finite (a hand-off for any other).
fn arg(v: &Value) -> Result<f64, String> {
    match v.as_f64() {
        Some(x) if x.is_finite() => Ok(x),
        _ => Err(to_typescript("a number that is not finite")),
    }
}

fn layout(input: &Value) -> Result<Value, String> {
    let title_len = arg(input.at(0))?;
    let lengths = input.at(1).nums().ok_or_else(|| to_typescript("the signal lengths are a list of numbers"))?;
    let show = input.at(2).as_bool().ok_or_else(|| to_typescript("showCount is true or false"))?;
    let scale = arg(input.at(3))?;
    if lengths.iter().any(|x| !x.is_finite()) {
        return Err(to_typescript("a signal length that is not finite"));
    }

    let n = lengths.len();
    let longest = lengths.iter().fold(0.0f64, |m, &x| js::max(m, x));
    let width = js::max(
        2.0 * PAD + title_len * CHAR * (LEGEND_TITLE_MM / LEGEND_TEXT_MM),
        2.0 * PAD + SAMPLE + GAP + longest * CHAR + if show { GAP + COUNT } else { 0.0 },
    );
    let height = PAD + TITLE_ROW + js::max(1.0, n as f64) * ROW + PAD;
    let y = |i: f64| -(PAD + TITLE_ROW + (i + 0.5) * ROW);

    let mut out: Vec<f64> = Vec::with_capacity(6 + 8 * n);
    out.push(width * scale);
    out.push(height * scale);
    // the title, then the blank line's point
    out.push((width / 2.0) * scale);
    out.push(-(PAD + TITLE_ROW / 2.0) * scale);
    out.push((width / 2.0) * scale);
    out.push(y(0.0) * scale);
    for i in 0..n {
        let yi = y(i as f64);
        out.extend_from_slice(&[PAD * scale, yi * scale]);
        out.extend_from_slice(&[(PAD + SAMPLE) * scale, yi * scale]);
        out.extend_from_slice(&[(PAD + SAMPLE + GAP) * scale, yi * scale]);
        out.extend_from_slice(&[(width - PAD) * scale, yi * scale]);
    }
    Ok(Value::F64s(out))
}
