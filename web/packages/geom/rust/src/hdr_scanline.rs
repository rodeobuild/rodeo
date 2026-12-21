//! The Radiance HDR scanline encoder (src/hdrScanline.ts, used by the .hdr writer in the render feature), as geom module 42,
//! op 4201 encodeScanline: one row of a linear RGBA float picture becomes its bytes in the file, RGBE per pixel (the
//! largest channel's exponent shared by the three mantissas), then the new run-length coding when the row is 8 to 32,767
//! pixels wide, each of its four channels coded apart. The same operations in the same order as the TypeScript's
//! `*Ts` body; Math.log2 and Math.pow through js::, Math.max with its NaN rule. A pixel missing from the row (the input
//! is shorter) reads as NaN, as an undefined element does in TypeScript, so it is written black.

use rodeo_format::js;
use rodeo_format::Value;

/// 2 to the power e for a whole number e in the normal range: the exact power of two (the bits of e + 1023 in the exponent), which
/// Math.pow(2, e) gives too (hdrScanlineWasm.check.ts asks the engine for every exponent a row can reach). Anything else is js::pow.
fn pow2(e: f64) -> f64 {
    if e.fract() == 0.0 && (-1022.0..=1023.0).contains(&e) {
        f64::from_bits(((e as i64 + 1023) as u64) << 52)
    } else {
        js::pow(2.0, e)
    }
}

/// rgbe(r, g, b, out): one pixel's four bytes into `out` (which has four).
fn rgbe(r: f64, g: f64, b: f64, out: &mut [u8]) {
    let v = js::max(js::max(r, g), b);
    if !(v > 1e-32) || !v.is_finite() {
        out[0] = 0;
        out[1] = 0;
        out[2] = 0;
        out[3] = 0;
        return;
    }
    // v = m · 2^e with m in [0.5, 1)
    let mut e = js::log2(v).ceil();
    let mut scale = 256.0 / pow2(e);
    // log2 rounding may leave v·scale at 256: one more step of exponent
    if v * scale >= 256.0 {
        e += 1.0;
        scale /= 2.0;
    }
    if e < -127.0 {
        out[0] = 0;
        out[1] = 0;
        out[2] = 0;
        out[3] = 0;
        return;
    }
    if e > 127.0 {
        out[0] = 255;
        out[1] = 255;
        out[2] = 255;
        out[3] = 255;
        return;
    }
    // Uint8Array stores a NaN as 0 and a whole number as itself; `as u8` does the same here
    out[0] = js::max(0.0, (r * scale).floor()) as u8;
    out[1] = js::max(0.0, (g * scale).floor()) as u8;
    out[2] = js::max(0.0, (b * scale).floor()) as u8;
    out[3] = (e + 128.0) as u8;
}

/// encodeChannel(bytes, out): the run-length coding of one channel's bytes, appended to `out`.
fn encode_channel(bytes: &[u8], out: &mut Vec<u8>) {
    let n = bytes.len();
    let mut i = 0;
    while i < n {
        // the next run of at least 4 alike, within reach
        let mut run_start = i;
        let mut run = 0;
        while run_start < n {
            run = 1;
            while run < 127 && run_start + run < n && bytes[run_start + run] == bytes[run_start] {
                run += 1;
            }
            if run >= 4 {
                break;
            }
            run_start += run;
        }
        if run_start >= n {
            run_start = n;
            run = 0;
        }
        // the bytes before it, as literal stretches of up to 128
        while i < run_start {
            let count = (run_start - i).min(128);
            out.push(count as u8);
            out.extend_from_slice(&bytes[i..i + count]);
            i += count;
        }
        if run >= 4 {
            out.push((128 + run) as u8);
            out.push(bytes[run_start]);
            i = run_start + run;
        }
    }
}

/// encodeScanline(row, width): the bytes of one scanline of `width` pixels, RGBA floats in `row` (alpha ignored; a
/// missing float reads as NaN, so black).
fn encode_scanline(row: &[f32], width: usize) -> Vec<u8> {
    let mut line = vec![0u8; width * 4];
    for x in 0..width {
        let p = x * 4;
        let at = |k: usize| row.get(p + k).map_or(f64::NAN, |&v| f64::from(v));
        rgbe(at(0), at(1), at(2), &mut line[x * 4..x * 4 + 4]);
    }
    if !(8..=32767).contains(&width) {
        return line;
    }
    let mut out: Vec<u8> = vec![2, 2, (width >> 8) as u8, (width & 255) as u8];
    let mut channel = vec![0u8; width];
    for c in 0..4 {
        for x in 0..width {
            channel[x] = line[x * 4 + c];
        }
        encode_channel(&channel, &mut out);
    }
    out
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // encodeScanline(Float32Array row of width × 4 floats, width): the bytes, as a Uint8Array
        1 => {
            let row: Vec<f32> = match input.at(0) {
                Value::F32s(f) => f.clone(),
                _ => return Err("the row must be a Float32Array".into()),
            };
            let width = input.at(1).as_f64().unwrap_or(f64::NAN);
            if !(width.is_finite() && width >= 0.0 && width.fract() == 0.0 && width <= 1e7) {
                return Err("a scanline is a whole number of pixels".into());
            }
            Ok(Value::Bytes(encode_scanline(&row, width as usize)))
        }
        _ => Err(format!("no operation {own} in the HDR scanline encoder")),
    }
}
