//! helvetica.ts in Rust (op 1407): helveticaWidth, a line set in Helvetica (or Helvetica-Bold), in ems.
//!
//!   1407 helveticaWidth(text, bold) -> number
//!   1428 helveticaWidths(texts, bold) -> number[]   (the batch: one call for a list of lines; the same width as 1407 each)
//!
//! The same loop as the TypeScript: each code point is one step, a printable ASCII code (32 to 126) adds its width from
//! the table and anything else adds 556. A surrogate pair is one code point, so it adds 556 once, as the TypeScript's
//! for-of does; a lone surrogate reads as one unit (any value above 126 gives 556), so its replacement character does too.

use rodeo_format::Value;

type R<T> = Result<T, String>;

/// Helvetica advance widths (1/1000 em) for ASCII 32-126, from the standard AFM.
const HELVETICA_WIDTHS: [u32; 95] = [
    278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584,
    278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556,
    556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722,
    722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
    667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278,
    278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556,
    556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500,
    278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];

/// Helvetica-Bold advance widths (1/1000 em) for ASCII 32-126, from the standard AFM.
const HELVETICA_BOLD_WIDTHS: [u32; 95] = [
    278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584,
    278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556,
    556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722,
    722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778,
    667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333,
    278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611,
    611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556,
    333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584,
];

/// The width of `text` in ems: a total of the code points' advances, divided by 1000 at the end.
fn width(text: &str, bold: bool) -> f64 {
    let widths = if bold { &HELVETICA_BOLD_WIDTHS } else { &HELVETICA_WIDTHS };
    let mut w = 0.0f64;
    for ch in text.chars() {
        let c = ch as u32;
        w += if (32..=126).contains(&c) { widths[(c - 32) as usize] as f64 } else { 556.0 };
    }
    w / 1000.0
}

pub fn call(op: u32, input: &Value) -> R<Value> {
    match op {
        1407 => {
            let text = match input.at(0) {
                Value::Str(s) => s.clone(),
                Value::Str16(u) => String::from_utf16_lossy(u),
                _ => return Err(rodeo_format::wasm::to_typescript("text that is not a string")),
            };
            let bold = match input.at(1) {
                Value::Bool(b) => *b,
                Value::Undefined => false,
                _ => return Err(rodeo_format::wasm::to_typescript("bold that is not a boolean")),
            };
            Ok(Value::Num(width(&text, bold)))
        }
        1428 => {
            let items = match input.at(0) {
                Value::Arr(items) => items,
                _ => return Err(rodeo_format::wasm::to_typescript("texts that are not a list")),
            };
            let bold = match input.at(1) {
                Value::Bool(b) => *b,
                Value::Undefined => false,
                _ => return Err(rodeo_format::wasm::to_typescript("bold that is not a boolean")),
            };
            let mut out = Vec::with_capacity(items.len());
            for item in items {
                let text = match item {
                    Value::Str(s) => s.clone(),
                    Value::Str16(u) => String::from_utf16_lossy(u),
                    _ => return Err(rodeo_format::wasm::to_typescript("a text that is not a string")),
                };
                out.push(width(&text, bold));
            }
            Ok(Value::Nums(out))
        }
        _ => Err(format!("no operation {op}")),
    }
}
