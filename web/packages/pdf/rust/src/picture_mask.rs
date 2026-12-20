//! pdf's picture transparency (packages/pdf/src/pictureCompose.ts, used by src/import/pdfPage.ts): a soft mask's RGBA
//! for the canvas, and the no-canvas composite of a cut picture with its mask, step for step so the same pixels.
//!
//! Operations (see lib.rs):
//!   165 maskRgba(alpha, aw, ah)
//!       alpha: the mask's bytes; aw, ah its size. Answers aw * ah * 4 bytes: each alpha byte i at byte i * 4 + 3, the rest
//!       zero (a typed array's writes past its end are ignored, so alpha bytes past aw * ah are left out).
//!   166 composeCut(rgba, width, height, x0, y0, cw, ch, hasMask, mask, mw, mh)
//!       rgba: a decoded picture (width by height, RGBA). Answers cw * ch * 4 bytes: the cut from (x0, y0), its colour kept,
//!       its alpha the picture's own, or with a mask (mw by mh, stretched over the whole picture and sampled bilinearly)
//!       own * sample / 255 rounded. A read past an array's end gives 0, as a typed array's undefined does.
//! Sizes are checked: what is not whole, or would need more than 1 GB, is handed to the TypeScript.

use rodeo_format::{js, Value};

/// The largest answer made here (bytes); beyond it the TypeScript decides (it throws where it must).
const MAX_BYTES: f64 = 1073741824.0;

fn bytes_at(input: &Value, i: usize) -> Result<&[u8], String> {
    match input.at(i) {
        Value::Bytes(b) => Ok(b.as_slice()),
        _ => Err(rodeo_format::wasm::to_typescript("bytes that are not bytes")),
    }
}

fn num(input: &Value, i: usize) -> f64 {
    input.at(i).as_f64().unwrap_or(f64::NAN)
}

/// A whole, non-negative size (or 0); anything else is handed over.
fn whole(x: f64) -> Result<usize, String> {
    if x >= 0.0 && x.fract() == 0.0 && x <= MAX_BYTES {
        Ok(x as usize)
    } else {
        Err(rodeo_format::wasm::to_typescript("a size that is not whole"))
    }
}

fn mask_rgba(input: &Value) -> Result<Value, String> {
    let alpha = bytes_at(input, 0)?;
    let aw = whole(num(input, 1))?;
    let ah = whole(num(input, 2))?;
    let n = aw.checked_mul(ah).and_then(|p| p.checked_mul(4)).filter(|&n| (n as f64) <= MAX_BYTES).ok_or_else(|| rodeo_format::wasm::to_typescript("a mask too big to make"))?;
    let mut out = vec![0u8; n];
    for (i, &a) in alpha.iter().enumerate() {
        let at = i * 4 + 3;
        if at < n {
            out[at] = a;
        }
    }
    Ok(Value::Bytes(out))
}

/// sampleMask (pictureCompose.ts): the mask's value at picture pixel (x, y) of a width by height picture.
fn sample_mask(bytes: &[u8], mw: f64, mh: f64, x: f64, y: f64, width: f64, height: f64) -> f64 {
    let fx = js::min(mw - 1.0, js::max(0.0, ((x + 0.5) * mw) / width - 0.5));
    let fy = js::min(mh - 1.0, js::max(0.0, ((y + 0.5) * mh) / height - 0.5));
    let ax = fx.floor();
    let ay = fy.floor();
    let bx = js::min(mw - 1.0, ax + 1.0);
    let by = js::min(mh - 1.0, ay + 1.0);
    let tx = fx - ax;
    let ty = fy - ay;
    // a byte at (column, row) of the mask; NaN where a typed array would give undefined
    let at = |c: f64, r: f64| -> f64 {
        let idx = r * mw + c;
        if idx >= 0.0 && idx.fract() == 0.0 && idx < bytes.len() as f64 {
            bytes[idx as usize] as f64
        } else {
            f64::NAN
        }
    };
    let top = at(ax, ay) * (1.0 - tx) + at(bx, ay) * tx;
    let bottom = at(ax, by) * (1.0 - tx) + at(bx, by) * tx;
    top * (1.0 - ty) + bottom * ty
}

fn compose_cut(input: &Value) -> Result<Value, String> {
    let rgba = bytes_at(input, 0)?;
    let width = whole(num(input, 1))?;
    let height = whole(num(input, 2))?;
    let x0 = whole(num(input, 3))?;
    let y0 = whole(num(input, 4))?;
    let cw = whole(num(input, 5))?;
    let ch = whole(num(input, 6))?;
    let n = cw.checked_mul(ch).and_then(|p| p.checked_mul(4)).filter(|&n| (n as f64) <= MAX_BYTES).ok_or_else(|| rodeo_format::wasm::to_typescript("a cut too big to make"))?;
    let has_mask = num(input, 7) == 1.0;
    let mask = if has_mask {
        Some((bytes_at(input, 8)?, num(input, 9), num(input, 10)))
    } else {
        None
    };
    let (wf, hf) = (width as f64, height as f64);
    let mut out = vec![0u8; n];
    for y in 0..ch {
        for x in 0..cw {
            let i = ((y0 + y) * width + x0 + x) * 4;
            let o = (y * cw + x) * 4;
            out[o] = rgba.get(i).copied().unwrap_or(0);
            out[o + 1] = rgba.get(i + 1).copied().unwrap_or(0);
            out[o + 2] = rgba.get(i + 2).copied().unwrap_or(0);
            let own = rgba.get(i + 3).copied().unwrap_or(0);
            out[o + 3] = match mask {
                Some((mb, mw, mh)) => {
                    let s = sample_mask(mb, mw, mh, (x0 + x) as f64, (y0 + y) as f64, wf, hf);
                    let v = js::round((own as f64 * s) / 255.0);
                    (js::to_uint32(v) & 255) as u8
                }
                None => own,
            };
        }
    }
    Ok(Value::Bytes(out))
}

pub fn call(op: u32, input: &Value) -> Result<Value, String> {
    match op {
        165 => mask_rgba(input),
        166 => compose_cut(input),
        _ => Err(format!("no operation {op}")),
    }
}
