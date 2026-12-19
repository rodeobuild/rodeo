//! rackRulerShapes.ts's rackRuler, step for step (the same float operations in the same order as the TypeScript's body,
//! which still runs without stage.wasm as rackRulerTs): module 7, op 701.
//!
//! The TypeScript checks the height and the text height first and passes the drawing units' labels: the length of every
//! fifth unit from 0 up (the length callback runs in TypeScript, and is a formatter, so calling it for every fifth unit is
//! the same). The answer is flat: the two columns' outlines (16 numbers, x then y for each of four corners, the unit
//! column then the length column); the ticks (four numbers a line: x, y, x, y); the texts (three numbers each: x, y,
//! height) and, two each, their kind and reference: 0 a unit number (its text is the number), 1 a length label (its
//! reference is its index among the labels passed), 2 the "U" heading, 3 the drawing units' heading (its text is
//! TypeScript's). The texts come in the TypeScript's push order.

use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

/// one rack unit, mm (EIA-310: 1.75 in), as rackRulerShapes.ts has it
const RACK_UNIT: f64 = 44.45;
/// steps the unit numbers may be labelled at, the smallest whose labels don't crowd
const LABEL_STEPS: [f64; 7] = [1.0, 2.0, 5.0, 10.0, 20.0, 50.0, 100.0];
/// a unit tick's length, and every fifth unit's, against the text height
const TICK: f64 = 0.3;
const LONG_TICK: f64 = 0.6;
/// room either side of a column's labels, against the text height
const PAD: f64 = 0.25;
/// the width of one character, against the text height (markerShapes.ts's CHAR_WIDTH)
const CHAR_WIDTH: f64 = 0.6;

/// The ruler's kinds of text.
const UNIT_LABEL: f64 = 0.0;
const LENGTH_LABEL: f64 = 1.0;
const U_HEADING: f64 = 2.0;
const NAME_HEADING: f64 = 3.0;

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // rackRuler: (units, baseOffset, textHeight, the labels of every fifth unit from 0)
        1 => ruler(input),
        _ => Err(format!("no operation {own} in rack_ruler")),
    }
}

/// A number that is finite (a hand-off for any other).
fn arg(v: &Value) -> Result<f64, String> {
    match v.as_f64() {
        Some(x) if x.is_finite() => Ok(x),
        _ => Err(to_typescript("a number that is not finite")),
    }
}

/// A text's length in UTF-16 units, as JavaScript's length counts it (a hand-off for anything that is not text).
fn utf16_len(v: &Value) -> Result<f64, String> {
    match v {
        Value::Str(s) => Ok(s.encode_utf16().count() as f64),
        Value::Str16(u) => Ok(u.len() as f64),
        _ => Err(to_typescript("a length label that is text")),
    }
}

/// Math.max over a list that is never empty here (the lists always hold a zero).
fn max_of(xs: &[f64]) -> f64 {
    xs.iter().fold(f64::NEG_INFINITY, |m, &x| m.max(x))
}

/// The labels of every `every` units from 0 to `units` (rackRulerShapes.ts's numbered).
fn numbered(units: f64, every: f64) -> Vec<f64> {
    let count = (units / every).floor() as u64 + 1;
    (0..count).map(|k| k as f64 * every).collect()
}

/// The box with corners (x0, y0), (x1, y0), (x1, y1), (x0, y1), as rackRulerShapes.ts's box.
fn push_box(outline: &mut Vec<f64>, x0: f64, x1: f64, y0: f64, y1: f64) {
    outline.extend_from_slice(&[x0, y0, x1, y0, x1, y1, x0, y1]);
}

/// The texts, appended as their three numbers and their two kind numbers.
fn push_text(nums: &mut Vec<f64>, kinds: &mut Vec<f64>, x: f64, y: f64, h: f64, kind: f64, reference: f64) {
    nums.extend_from_slice(&[x, y, h]);
    kinds.extend_from_slice(&[kind, reference]);
}

fn ruler(input: &Value) -> Result<Value, String> {
    let units = arg(input.at(0))?;
    if units.fract() != 0.0 || units < 1.0 {
        return Err(to_typescript("a whole number of rack units"));
    }
    let y0 = arg(input.at(1))?;
    let h = arg(input.at(2))?;
    if !(h > 0.0) {
        return Err(to_typescript("a text height above 0"));
    }
    let labels = input.at(3).as_arr().ok_or_else(|| to_typescript("the length labels are a list"))?;
    let mut label_len: Vec<f64> = Vec::with_capacity(labels.len());
    for v in labels {
        label_len.push(utf16_len(v)?);
    }

    let y_at = |u: f64| y0 + u * RACK_UNIT;
    let top = y_at(units);
    let step = LABEL_STEPS.iter().copied().find(|s| *s * RACK_UNIT >= 1.25 * h).unwrap_or(LABEL_STEPS[LABEL_STEPS.len() - 1]);
    let length_step = 5.0f64.max(step);

    let mut outline: Vec<f64> = Vec::with_capacity(16);
    let mut lines: Vec<f64> = Vec::new();
    let mut nums: Vec<f64> = Vec::new();
    let mut kinds: Vec<f64> = Vec::new();

    // the rack units' column, against the rack (x ≤ 0): a tick at every unit, longer every fifth
    let units_list = numbered(units, step);
    let unit_lens: Vec<f64> = units_list.iter().map(|u| format!("{}", *u as u64).len() as f64).collect();
    let u_wide = LONG_TICK * h + max_of(&unit_lens) * CHAR_WIDTH * h + 2.0 * PAD * h;
    push_box(&mut outline, -u_wide, 0.0, y0, top);
    for u in 0..=(units as u64) {
        let uf = u as f64;
        let tick = (if u % 5 == 0 { LONG_TICK } else { TICK }) * h;
        lines.extend_from_slice(&[0.0, y_at(uf), -tick, y_at(uf)]);
    }
    for &u in &units_list {
        push_text(&mut nums, &mut kinds, -(LONG_TICK + PAD) * h, y_at(u), h, UNIT_LABEL, u);
    }

    // the drawing units' column outside it: every fifth unit's height, from the labels passed in
    let heights = numbered(units, length_step);
    let mut height_idx: Vec<usize> = Vec::with_capacity(heights.len());
    for &u in &heights {
        let idx = (u / 5.0) as usize;
        if idx >= label_len.len() {
            return Err(to_typescript("a length label for every fifth unit"));
        }
        height_idx.push(idx);
    }
    let height_lens: Vec<f64> = height_idx.iter().map(|&i| label_len[i]).collect();
    let l_wide = LONG_TICK * h + max_of(&height_lens) * CHAR_WIDTH * h + 2.0 * PAD * h;
    push_box(&mut outline, -u_wide - l_wide, -u_wide, y0, top);
    for (&u, &idx) in heights.iter().zip(height_idx.iter()) {
        lines.extend_from_slice(&[-u_wide, y_at(u), -u_wide - LONG_TICK * h, y_at(u)]);
        push_text(&mut nums, &mut kinds, -u_wide - (LONG_TICK + PAD) * h, y_at(u), h, LENGTH_LABEL, idx as f64);
    }

    // the columns' headings
    let above = top + 1.3 * h;
    push_text(&mut nums, &mut kinds, -u_wide / 2.0, above, h, U_HEADING, 0.0);
    push_text(&mut nums, &mut kinds, -u_wide - l_wide / 2.0, above, h, NAME_HEADING, 0.0);

    Ok(Value::Arr(vec![
        Value::F64s(outline),
        Value::F64s(lines),
        Value::F64s(nums),
        Value::F64s(kinds),
    ]))
}
