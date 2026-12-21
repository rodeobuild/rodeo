//! stage/src/labelSheet.ts's sheet sums, step for step (the same float operations in the same order as the TypeScript
//! bodies, which still run without stage.wasm as labelPlacesTs and so on): module 59, ops 5901, 5902 and 5904.
//!
//! The formats and the worksheets' rows stay in TypeScript: what crosses is the sheet's numbers. A count the TypeScript
//! takes with `whole` (at least 1, rounded; 1 for a non-finite count) is taken the same way here.
//!
//! - labelPlaces (5901): across, down, copies, left, offsetX, top, offsetY, hPitch, vPitch, then the number of rows.
//!   Gives 4 numbers a label place: its row, its page, its x and its y.
//! - sheetFlags (5902): across, down, left, offsetX, top, offsetY, hPitch, vPitch, labelWidth, labelHeight, pageWidth,
//!   pageHeight (as the sheet holds them). Gives 2 flags: 1 when a label runs off the page, 1 when two labels overlap.
//! - outlineSteps (5904, the fast lane only): across, down, left, offsetX, top, offsetY, hPitch, vPitch (whole, at least 1
//!   for the counts). Gives the column offsets (across numbers, c * hPitch) then the line offsets (down numbers,
//!   (top + offsetY) + l * vPitch); pageOutlines adds each page's origin to them in the TypeScript's order.

use rodeo_format::js;
use rodeo_format::Value;

/** whole in labelShapes.ts: a count at least 1, rounded, and 1 when it isn't finite */
fn whole(n: f64) -> f64 {
    if n.is_finite() {
        js::max(1.0, js::round(n))
    } else {
        1.0
    }
}

/** labelPlaces: each label of `count` rows and its copies, on its page, row by row */
fn label_places(input: &[f64]) -> Vec<f64> {
    let (across, down, copies_in) = (whole(input[0]), whole(input[1]), whole(input[2]));
    let (left, offset_x, top, offset_y) = (input[3], input[4], input[5], input[6]);
    let (h_pitch, v_pitch) = (input[7], input[8]);
    let count = input[9];
    let copies = copies_in;
    let n = across * down;
    // Array.from({ length }): a length that isn't a positive number makes no places
    let total = count * copies;
    let total = if total.is_nan() || total <= 0.0 { 0.0 } else { total.floor() };
    let mut out = Vec::new();
    let mut i = 0.0;
    while i < total {
        let j = js::rem(i, n);
        let col = js::rem(j, across);
        let line = (j / across).floor();
        out.extend([(i / copies).floor(), (i / n).floor(), left + offset_x + col * h_pitch, top + offset_y + line * v_pitch]);
        i += 1.0;
    }
    out
}

/** sheetFlags: whether a label runs off the page, and whether two overlap */
fn sheet_flags(input: &[f64]) -> Vec<f64> {
    let (across, down) = (whole(input[0]), whole(input[1]));
    let (left, offset_x, top, offset_y) = (input[2], input[3], input[4], input[5]);
    let (h_pitch, v_pitch, label_w, label_h) = (input[6], input[7], input[8], input[9]);
    let (page_w, page_h) = (input[10], input[11]);
    let right = left + offset_x + (across - 1.0) * h_pitch + label_w;
    let bottom = top + offset_y + (down - 1.0) * v_pitch + label_h;
    let off = right > page_w + 0.01 || bottom > page_h + 0.01;
    let overlap = (across > 1.0 && h_pitch < label_w - 0.01) || (down > 1.0 && v_pitch < label_h - 0.01);
    vec![off as u8 as f64, overlap as u8 as f64]
}

/// outlineSteps (5904): the axis tables of a whole-numbered sheet's outlines, for the TypeScript to add each page's origin to
/// (labelSheet.ts pageOutlines). Input: across, down (whole and at least 1), left, offsetX, top, offsetY, hPitch, vPitch.
/// Output: across numbers, the column offsets c * hPitch, then down numbers, the line offsets (top + offsetY) + l * vPitch.
/// The same operations in the same order as pageOutlinesTs, so the TypeScript's sums are the same to the bit.
pub(crate) fn outline_steps_into(input: &[f64], out: &mut Vec<f64>) {
    let (across, down) = (input[0], input[1]);
    let (top, offset_y) = (input[4], input[5]);
    let (h_pitch, v_pitch) = (input[6], input[7]);
    for c in 0..across as usize {
        out.push(c as f64 * h_pitch);
    }
    for l in 0..down as usize {
        out.push((top + offset_y) + l as f64 * v_pitch);
    }
}

/** The module's operations for labelSheet.ts (module 59). */
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    let nums = |i: usize, what: &str| input.at(i).nums().ok_or_else(|| format!("the {what} are numbers"));
    match own {
        1 => Ok(Value::F64s(label_places(&nums(0, "sheet")?))),
        2 => Ok(Value::F64s(sheet_flags(&nums(0, "sheet")?))),
        _ => Err(format!("no operation {own} in labelSheet")),
    }
}
