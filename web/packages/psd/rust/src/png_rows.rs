//! pngRows (op 14): the row filter of an indexed PNG, step for step as ../src/pngRows.ts's filterRowsTs
//! (pngQuantise.ts's indexedPng). Each row of indices is filtered with Up (type 2) when that leaves fewer nonzero
//! numbers than the row itself, and left unfiltered otherwise; the first row is never Up-filtered. The result is the raw
//! scanlines, a filter byte then the row's indices, for deflate.
//!
//! Input: { w, h, indices } with indices one byte each (w × h). Output: the raw bytes, (w + 1) × h.

use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

/// The raw scanlines of `indices` (w × h bytes): Up-filtered rows where that packs tighter, the rest as they are.
pub fn filter_rows(indices: &[u8], w: usize, h: usize) -> Vec<u8> {
    let mut raw = vec![0u8; (w + 1) * h];
    for y in 0..h {
        let row = y * (w + 1);
        let plain = &indices[y * w..(y + 1) * w];
        if y > 0 {
            let above = &indices[(y - 1) * w..y * w];
            let mut up = 0usize;
            let mut none = 0usize;
            for x in 0..w {
                if plain[x].wrapping_sub(above[x]) != 0 {
                    up += 1;
                }
                if plain[x] != 0 {
                    none += 1;
                }
            }
            if up < none {
                raw[row] = 2;
                for x in 0..w {
                    raw[row + 1 + x] = plain[x].wrapping_sub(above[x]);
                }
                continue;
            }
        }
        raw[row + 1..row + 1 + w].copy_from_slice(plain);
    }
    raw
}

/// The operation: { w, h, indices } in, the raw scanlines out as bytes.
pub fn filter_rows_op(input: &Value) -> Result<Value, String> {
    let bad = || to_typescript("the indices are not one byte each for the picture");
    let whole = |x: Option<f64>| x.filter(|v| v.is_finite() && *v >= 0.0 && v.fract() == 0.0).map(|v| v as usize).ok_or_else(bad);
    let w = whole(input.get("w").as_f64())?;
    let h = whole(input.get("h").as_f64())?;
    let indices = input.get("indices").as_bytes().ok_or_else(bad)?;
    if indices.len() < w * h {
        return Err(bad());
    }
    Ok(Value::Bytes(filter_rows(indices, w, h)))
}
