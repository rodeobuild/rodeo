//! Small pure functions of pdf's TypeScript: pictureKindOf (pdfImage.ts), faxRunCodes (pdfFax.ts: the code words of one
//! run, as indexes into the TypeScript's tables), opacityPercent (read.ts) and paperScale (write.ts), step for step, so the
//! same values to the bit.
//!
//! Operations (see lib.rs):
//!   250 pictureKindOf(bytes)                                          string
//!   251 opacityPercent(defined (1 or 0), opacity)                     number
//!   252 paperScale(isDesign (1 or 0), scale)                          number
//!   253 faxRunCodes(run, black (unused: the indexes are the same for either colour), terminating, makeup, extended lengths)
//!       [kind, index, kind, index, ...] with kind 0 for extended makeup, 1 for makeup, 2 for terminating; the TypeScript
//!       reads its own tables at those indexes. An index out of its table hands the call to the TypeScript.

use rodeo_format::js;
use rodeo_format::Value;

/// pdfImage.ts's MAX_SIDE.
const MAX_SIDE: u32 = 20000;

fn num(input: &Value, i: usize) -> f64 {
    input.at(i).as_f64().unwrap_or(f64::NAN)
}

/// bytes at `at` of length `n`, as JavaScript's String.fromCharCode over a subarray (clamped to the end).
fn ascii(b: &[u8], at: usize, n: usize) -> String {
    let start = at.min(b.len());
    let end = (at + n).min(b.len());
    b[start..end].iter().map(|&c| c as char).collect()
}

/// pdfImage.ts's pictureKindOf: what a picture is called in the report when it cannot be drawn.
fn picture_kind_of(b: &[u8]) -> String {
    let at = |i: usize| b.get(i).copied();
    if at(0) == Some(0x89) && ascii(b, 1, 3) == "PNG" {
        if b.len() >= 24 {
            let be32 = |i: usize| u32::from_be_bytes([b[i], b[i + 1], b[i + 2], b[i + 3]]);
            if be32(16) > MAX_SIDE || be32(20) > MAX_SIDE {
                return "a PNG over 20,000 pixels a side".to_string();
            }
        }
        return "a PNG it can't read".to_string();
    }
    if at(0) == Some(0xff) && at(1) == Some(0xd8) {
        return "a JPEG it can't read".to_string();
    }
    if ascii(b, 0, 4) == "GIF8" {
        return "GIF".to_string();
    }
    if ascii(b, 0, 2) == "BM" {
        return "BMP".to_string();
    }
    if ascii(b, 0, 4) == "RIFF" && ascii(b, 8, 4) == "WEBP" {
        return "WebP".to_string();
    }
    if ascii(b, 0, 4) == "II*\0" || ascii(b, 0, 4) == "MM\0*" {
        return "TIFF".to_string();
    }
    if ascii(b, 4, 4) == "ftyp" {
        return "HEIF".to_string();
    }
    "a format Rodeo does not read".to_string()
}

/// read.ts's opacityPercent: an undefined opacity is 100; else the opacity clamped to 0..1, as a whole percent.
fn opacity_percent(input: &Value) -> f64 {
    if input.at(0).as_f64() != Some(1.0) {
        return 100.0;
    }
    js::round(js::max(0.0, js::min(1.0, num(input, 1))) * 100.0)
}

/// write.ts's paperScale: a design layer's scale when it is a positive finite one, else 1.
fn paper_scale(input: &Value) -> f64 {
    let scale = num(input, 1);
    if input.at(0).as_f64() == Some(1.0) && scale > 0.0 && scale.is_finite() {
        scale
    } else {
        1.0
    }
}

/// pdfFax.ts's faxRunCodes, as indexes: the code words of a run of `run` pixels, each as (kind, index). Anything the
/// TypeScript's tables would not index (a run that is not a whole number, an index past a table) is handed over.
fn fax_run_codes(input: &Value) -> Result<Value, String> {
    let mut left = num(input, 0);
    let term_len = num(input, 2);
    let makeup_len = num(input, 3);
    let ext_len = num(input, 4);
    let mut out: Vec<f64> = Vec::new();
    let check = |i: f64, len: f64| -> Result<f64, String> {
        if i.fract() == 0.0 && i >= 0.0 && i < len {
            Ok(i)
        } else {
            Err(rodeo_format::wasm::to_typescript("a fax code past its table"))
        }
    };
    while left >= 2560.0 {
        out.push(0.0);
        out.push(check(ext_len - 1.0, ext_len)?);
        left -= 2560.0;
    }
    if left >= 1792.0 {
        let i = ((left - 1792.0) / 64.0).floor();
        out.push(0.0);
        out.push(check(i, ext_len)?);
        left -= 1792.0 + 64.0 * i;
    }
    if left >= 64.0 {
        let i = (left / 64.0).floor() - 1.0;
        out.push(1.0);
        out.push(check(i, makeup_len)?);
        left -= 64.0 * (i + 1.0);
    }
    out.push(2.0);
    out.push(check(left, term_len)?);
    Ok(Value::Nums(out))
}

/// Operations 250 to 253 (see the top of this file).
pub fn call(op: u32, input: &Value) -> Result<Value, String> {
    Ok(match op {
        250 => {
            let b: &[u8] = match input.at(0) {
                Value::Bytes(b) => b.as_slice(),
                _ => return Err(rodeo_format::wasm::to_typescript("a picture that is not bytes")),
            };
            Value::Str(picture_kind_of(b))
        }
        251 => Value::Num(opacity_percent(input)),
        252 => Value::Num(paper_scale(input)),
        253 => fax_run_codes(input)?,
        _ => return Err(format!("no operation {op}")),
    })
}
