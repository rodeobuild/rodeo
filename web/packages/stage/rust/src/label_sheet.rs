//! stage/src/labelSheet.ts's sheet sums, step for step (the same float operations in the same order as the TypeScript
//! bodies, which still run without stage.wasm as labelPlacesTs and so on): module 59, ops 5901 to 5903.
//!
//! The formats and the worksheets' rows stay in TypeScript: what crosses is the sheet's numbers. A count the TypeScript
//! takes with `whole` (at least 1, rounded; 1 for a non-finite count) is taken the same way here.
//!
//! - labelPlaces (5901): across, down, copies, left, offsetX, top, offsetY, hPitch, vPitch, then the number of rows.
//!   Gives 4 numbers a label place: its row, its page, its x and its y.
//! - sheetFlags (5902): across, down, left, offsetX, top, offsetY, hPitch, vPitch, labelWidth, labelHeight, pageWidth,
//!   pageHeight (as the sheet holds them). Gives 2 flags: 1 when a label runs off the page, 1 when two labels overlap.
//! - outlinePoints (5903): across, down (as held), left, offsetX, top, offsetY, hPitch, vPitch, labelWidth, labelHeight,
//!   pageWidth, pageHeight, then each page's origin x and y. Gives, per page, its cell count, then the page's four corners
//!   and each label cell's four corners, 2 numbers each, in the order drawLabels adds them.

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

/** outlinePoints: each page's cell count, then the page's four corners and each label cell's four corners (2 numbers
 *  each), from the page's origin, in drawLabels' order */
pub(crate) fn outline_points(input: &[f64]) -> Vec<f64> {
    let (across, down) = (input[0], input[1]);
    let (left, offset_x, top, offset_y) = (input[2], input[3], input[4], input[5]);
    let (h_pitch, v_pitch, label_w, label_h) = (input[6], input[7], input[8], input[9]);
    let (page_w, page_h) = (input[10], input[11]);
    let origins = &input[12..];
    let mut out = Vec::new();
    // rect(x0, y0, x1, y1): the corners top left, top right, bottom right, bottom left
    let rect = |out: &mut Vec<f64>, x0: f64, y0: f64, x1: f64, y1: f64| out.extend([x0, y0, x1, y0, x1, y1, x0, y1]);
    for k in 0..origins.len() / 2 {
        let (ox, oy) = (origins[2 * k], origins[2 * k + 1]);
        let at = out.len();
        out.push(0.0);
        rect(&mut out, ox, oy, ox + page_w, oy - page_h);
        let cells = across * down;
        let mut j = 0.0;
        let mut count = 0.0;
        while j < cells {
            let x = ox + left + offset_x + js::rem(j, across) * h_pitch;
            let y = oy - (top + offset_y + (j / across).floor() * v_pitch);
            rect(&mut out, x, y, x + label_w, y - label_h);
            j += 1.0;
            count += 1.0;
        }
        out[at] = count;
    }
    out
}

/** The module's operations for labelSheet.ts (module 59). */
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    let nums = |i: usize, what: &str| input.at(i).nums().ok_or_else(|| format!("the {what} are numbers"));
    match own {
        1 => Ok(Value::F64s(label_places(&nums(0, "sheet")?))),
        2 => Ok(Value::F64s(sheet_flags(&nums(0, "sheet")?))),
        3 => Ok(Value::F64s(outline_points(&nums(0, "sheet")?))),
        _ => Err(format!("no operation {own} in labelSheet")),
    }
}
