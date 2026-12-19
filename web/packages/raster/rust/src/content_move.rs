//! ../../src/contentMoveMath.ts, step for step. Module 12 (content move).
//!   1201 boxBlur(src f32 × w × h, w, h, r) -> f32 × w × h: running sums, edges clamped, each row and column stored as a
//!        Float32Array stores it (round to nearest, even on ties).
//!   1202 featherAlpha(mask bytes, w, h, radius) -> f32 × w × h: the mask over 255, box blurred, doubled and capped at 1.
//!   1203 blendPatch(dst bytes, patch bytes, w, h, alpha f32, radius, color) -> bytes: the patch's mean colour moved toward
//!        the surroundings, the patch laid over dst where alpha says, alpha channel kept as the picture's own.
//!   1204 movePatchBlend(base bytes, src bytes, mask bytes, w, h, dx, dy, radius, color) -> bytes: the patch laid at its new
//!        place from src, the mask moved by (dx, dy), feathered and blended over base (movePicture's steps after the fill).
//! The TypeScript routes only whole numbers, pictures of their size, finite colours and radii within its own bounds
//! (MAX_BLUR_RADIUS in contentMoveMath.ts), so every loop here terminates and reads inside its arrays.

use rodeo_format::js;
use rodeo_format::Value;

/// A Uint8ClampedArray store of a whole number: NaN and below go to 0, above 255 to 255.
fn clamp8(v: f64) -> u8 {
    if v.is_nan() || v <= 0.0 {
        0
    } else if v >= 255.0 {
        255
    } else {
        v as u8
    }
}

/// boxBlur (contentMoveMath.ts): the mean over the (2r + 1)² pixels round each one, edges clamped, by running sums.
/// The first pass stores its row sums in a Float32Array, as the TypeScript does. r <= 0 returns a copy.
pub fn box_blur(src: &[f32], w: usize, h: usize, r: i64) -> Vec<f32> {
    if r <= 0 || w == 0 || h == 0 {
        return src.to_vec();
    }
    let n = (2 * r + 1) as f64;
    let (wi, hi) = (w as i64, h as i64);
    let mut tmp = vec![0f32; w * h];
    let mut out = vec![0f32; w * h];
    // horizontal pass
    for y in 0..h {
        let row = y * w;
        let mut sum = 0f64;
        for k in -r..=r {
            sum += src[row + k.max(0).min(wi - 1) as usize] as f64;
        }
        for x in 0..w {
            tmp[row + x] = (sum / n) as f32;
            let xa = (x as i64 + r + 1).min(wi - 1) as usize;
            let xb = (x as i64 - r).max(0) as usize;
            sum += src[row + xa] as f64 - src[row + xb] as f64;
        }
    }
    // vertical pass
    for x in 0..w {
        let mut sum = 0f64;
        for k in -r..=r {
            sum += tmp[k.max(0).min(hi - 1) as usize * w + x] as f64;
        }
        for y in 0..h {
            out[y * w + x] = (sum / n) as f32;
            let ya = (y as i64 + r + 1).min(hi - 1) as usize;
            let yb = (y as i64 - r).max(0) as usize;
            sum += tmp[ya * w + x] as f64 - tmp[yb * w + x] as f64;
        }
    }
    out
}

/// featherAlpha (contentMoveMath.ts): the mask's alpha, 0 to 1, box blurred by the radius, doubled and capped at 1.
/// radius <= 0 returns the unblurred alpha.
pub fn feather_alpha(mask: &[u8], w: usize, h: usize, radius: i64) -> Vec<f32> {
    let a: Vec<f32> = mask.iter().map(|&m| (m as f64 / 255.0) as f32).collect();
    if radius <= 0 {
        return a;
    }
    let mut b = box_blur(&a, w, h, radius);
    for v in b.iter_mut() {
        *v = js::min(1.0, 2.0 * (*v as f64)) as f32;
    }
    b
}

/// blendPatch (contentMoveMath.ts), step for step: the surroundings' colour from the blurred alpha, then the patch's
/// colour moved toward it by k = color / 10 (clamped to 0..10), then the patch laid over dst where alpha > 0.
pub fn blend_patch(dst: &[u8], patch: &[u8], w: usize, h: usize, alpha: &[f32], radius: i64, color: f64) -> Vec<u8> {
    let n = w * h;
    let near = box_blur(alpha, w, h, 2i64.max(radius * 2));
    let mut ring = vec![0f32; n];
    for p in 0..n {
        ring[p] = ((1.0 - alpha[p] as f64) * js::min(1.0, near[p] as f64 * 4.0)) as f32;
    }
    let k = js::min(10.0, js::max(0.0, color)) / 10.0;
    let mut out = dst.to_vec();
    for c in 0..3 {
        let (mut pw, mut ps, mut dw, mut ds) = (0f64, 0f64, 0f64, 0f64);
        for p in 0..n {
            let a = alpha[p] as f64;
            if a > 0.0 {
                pw += a;
                ps += a * patch[p * 4 + c] as f64;
            }
            let rw = ring[p] as f64;
            if rw > 0.0 {
                dw += rw;
                ds += rw * dst[p * 4 + c] as f64;
            }
        }
        let shift = if pw > 0.0 && dw > 0.0 { k * (ds / dw - ps / pw) } else { 0.0 };
        for p in 0..n {
            let a = alpha[p] as f64;
            if a <= 0.0 {
                continue;
            }
            let i = p * 4 + c;
            let own = patch[i] as f64 + shift;
            let d = dst[i] as f64;
            let v = d + a * (own - d);
            out[i] = clamp8(js::min(255.0, js::max(0.0, js::round(v))));
        }
    }
    for p in 0..n {
        let a = alpha[p] as f64;
        if a <= 0.0 {
            continue;
        }
        out[p * 4 + 3] = clamp8(js::max(dst[p * 4 + 3] as f64, js::round(a * 255.0)));
    }
    out
}

/// shiftMask (contentMoveMath.ts): the mask moved by (dx, dy) whole pixels; pixels moved off the picture are lost.
fn shift_mask(m: &[u8], w: usize, h: usize, dx: i64, dy: i64) -> Vec<u8> {
    let mut out = vec![0u8; w * h];
    for y in 0..h {
        let sy = y as i64 - dy;
        if sy < 0 || sy >= h as i64 {
            continue;
        }
        for x in 0..w {
            let sx = x as i64 - dx;
            if sx < 0 || sx >= w as i64 {
                continue;
            }
            out[y * w + x] = m[sy as usize * w + sx as usize];
        }
    }
    out
}

/// The patch of movePicture: base's picture with the selected pixels of src laid at their new place (dx, dy), then the
/// feathered alpha of the moved mask blended over base (blendPatch). Returns the picture's bytes.
pub fn move_patch_blend(base: &[u8], src: &[u8], mask: &[u8], w: usize, h: usize, dx: i64, dy: i64, radius: i64, color: f64) -> Vec<u8> {
    let mut patch = base.to_vec();
    for y in 0..h {
        let ny = y as i64 + dy;
        if ny < 0 || ny >= h as i64 {
            continue;
        }
        for x in 0..w {
            let nx = x as i64 + dx;
            if nx < 0 || nx >= w as i64 || mask[y * w + x] == 0 {
                continue;
            }
            let s = (y * w + x) * 4;
            let t = (ny as usize * w + nx as usize) * 4;
            patch[t..t + 4].copy_from_slice(&src[s..s + 4]);
        }
    }
    let alpha = feather_alpha(&shift_mask(mask, w, h, dx, dy), w, h, radius);
    blend_patch(base, &patch, w, h, &alpha, radius, color)
}

fn bytes_of(v: &Value) -> Result<&[u8], String> {
    match v {
        Value::Bytes(b) => Ok(b),
        _ => Err("a Uint8Array was expected".into()),
    }
}

fn f32s_of(v: &Value) -> Result<&[f32], String> {
    match v {
        Value::F32s(a) => Ok(a),
        _ => Err("a Float32Array was expected".into()),
    }
}

fn num(v: &Value) -> f64 {
    v.as_f64().unwrap_or(f64::NAN)
}

pub fn call(own: u32, input: Value) -> Result<Value, String> {
    match own {
        1 => {
            let src = f32s_of(input.at(0))?;
            let (w, h) = (num(input.at(1)) as usize, num(input.at(2)) as usize);
            let r = num(input.at(3)) as i64;
            if src.len() != w * h {
                return Err("a picture of its size".into());
            }
            Ok(Value::F32s(box_blur(src, w, h, r)))
        }
        2 => {
            let mask = bytes_of(input.at(0))?;
            let (w, h) = (num(input.at(1)) as usize, num(input.at(2)) as usize);
            let r = num(input.at(3)) as i64;
            if mask.len() != w * h {
                return Err("a mask of its size".into());
            }
            Ok(Value::F32s(feather_alpha(mask, w, h, r)))
        }
        3 => {
            let dst = bytes_of(input.at(0))?;
            let patch = bytes_of(input.at(1))?;
            let (w, h) = (num(input.at(2)) as usize, num(input.at(3)) as usize);
            let alpha = f32s_of(input.at(4))?;
            let r = num(input.at(5)) as i64;
            let color = num(input.at(6));
            if dst.len() != w * h * 4 || patch.len() != dst.len() || alpha.len() != w * h {
                return Err("pictures and alpha of their size".into());
            }
            Ok(Value::Bytes(blend_patch(dst, patch, w, h, alpha, r, color)))
        }
        4 => {
            let base = bytes_of(input.at(0))?;
            let src = bytes_of(input.at(1))?;
            let mask = bytes_of(input.at(2))?;
            let (w, h) = (num(input.at(3)) as usize, num(input.at(4)) as usize);
            let (dx, dy) = (num(input.at(5)) as i64, num(input.at(6)) as i64);
            let r = num(input.at(7)) as i64;
            let color = num(input.at(8));
            if base.len() != w * h * 4 || src.len() != base.len() || mask.len() != w * h {
                return Err("pictures and a mask of their size".into());
            }
            Ok(Value::Bytes(move_patch_blend(base, src, mask, w, h, dx, dy, r, color)))
        }
        _ => Err(format!("no operation {own}")),
    }
}
