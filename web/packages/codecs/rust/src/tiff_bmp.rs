//! ../../src/tiffBmp.ts in Rust, step for step: encodeBmp (a 24-bit bitmap, rows bottom up), encodeTiff (a baseline
//! little-endian TIFF, one uncompressed strip: RGB, RGBA with unassociated alpha, or one grey sample) and recolor (the
//! pixels grey by their luma, or black and white, in place). The arithmetic is the TypeScript's: luma as its three
//! products summed in order, Math.round (js::round), and the Uint8ClampedArray stores of whole numbers.
//! Operations (op 1200 + these): 0 encodeBmp(px, dpi); 1 encodeTiff(px, { alpha, gray, dpi }); 2 recolor(data, color),
//! which gives the recoloured bytes (the TypeScript copies them back into its Uint8ClampedArray). px is
//! { width, height, data } with data the RGBA bytes.

use rodeo_format::{js, Value};

/// RGBA pixels, 8 bits a channel, not premultiplied, rows top down (a canvas's ImageData).
#[derive(Clone, Debug, PartialEq)]
pub struct Pixels {
    pub width: usize,
    pub height: usize,
    pub data: Vec<u8>,
}

/// The colours a picture is exported in (tiffBmp.ts's ImageColor).
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum ImageColor {
    Full,
    Gray,
    Bw,
}

/// The options encodeTiff takes.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct TiffOptions {
    pub alpha: bool,
    pub gray: bool,
    pub dpi: f64,
}

const MM_PER_INCH: f64 = 25.4;

/// The pixel at `k`, or 0 past the end (a Uint8ClampedArray's undefined stored as 0).
fn at(src: &[u8], k: usize) -> u8 {
    src.get(k).copied().unwrap_or(0)
}

/// Rec. 601 luma of an RGB colour, 0–255.
fn luma(r: f64, g: f64, b: f64) -> f64 {
    0.299 * r + 0.587 * g + 0.114 * b
}

/// Turns the pixels grey (by their luma) or black and white (luma split at the middle), in place; alpha stays.
pub fn recolor(data: &mut [u8], color: ImageColor) {
    if color == ImageColor::Full {
        return;
    }
    let n = data.len();
    let mut i = 0usize;
    while i < n {
        // a trailing partial pixel reads its missing channels as undefined (NaN), as the TypeScript does
        let rd = |k: usize| data.get(k).map(|&x| x as f64);
        let y = match (rd(i), rd(i + 1), rd(i + 2)) {
            (Some(r), Some(g), Some(b)) => luma(r, g, b),
            _ => f64::NAN,
        };
        let v = if color == ImageColor::Bw {
            if y < 128.0 {
                0.0
            } else {
                255.0
            }
        } else {
            js::round(y)
        };
        // a Uint8ClampedArray stores NaN as 0 and a whole number as itself
        let stored = if v.is_nan() { 0 } else { v as u8 };
        for k in i..i + 3 {
            if k < n {
                data[k] = stored;
            }
        }
        i += 4;
    }
}

fn put_u16(out: &mut [u8], at: usize, v: u16) {
    out[at..at + 2].copy_from_slice(&v.to_le_bytes());
}

fn put_u32(out: &mut [u8], at: usize, v: u32) {
    out[at..at + 4].copy_from_slice(&v.to_le_bytes());
}

/// A baseline TIFF, little-endian, uncompressed in one strip: RGB, RGBA (unassociated alpha) with `alpha`, or one grey
/// sample a pixel with `gray` (the pixels are grey already); `dpi` is written as its resolution.
pub fn encode_tiff(px: &Pixels, opts: TiffOptions) -> Vec<u8> {
    let samples: usize = if opts.gray {
        1
    } else if opts.alpha {
        4
    } else {
        3
    };
    let (width, height) = (px.width, px.height);
    let entries: usize = if samples == 4 { 13 } else { 12 };
    let ifd = 8usize;
    let ifd_size = 2 + entries * 12 + 4;
    // what doesn't fit in an entry follows the IFD: the bits per sample (of three or four samples), then the resolutions
    let mut extra = ifd + ifd_size;
    let bits_at = if samples > 2 { extra } else { 0 };
    if samples > 2 {
        extra += samples * 2;
    }
    let x_res_at = extra;
    let y_res_at = extra + 8;
    let data_at = extra + 16;
    let bytes = width * height * samples;
    // (tag, type, count, value)
    let mut tags: Vec<(u16, u16, u32, u32)> = vec![
        (256, 4, 1, width as u32),
        (257, 4, 1, height as u32),
        (258, 3, samples as u32, if samples > 2 { bits_at as u32 } else { 8 }),
        (259, 3, 1, 1), // no compression
        (262, 3, 1, if opts.gray { 1 } else { 2 }), // black is zero, or RGB
        (273, 4, 1, data_at as u32),
        (277, 3, 1, samples as u32),
        (278, 4, 1, height as u32),
        (279, 4, 1, bytes as u32),
        (282, 5, 1, x_res_at as u32),
        (283, 5, 1, y_res_at as u32),
        (296, 3, 1, 2), // inches
    ];
    if samples == 4 {
        tags.push((338, 3, 1, 2)); // the fourth sample is unassociated alpha
    }
    assert!(tags.len() == entries, "TIFF entries miscounted");

    let mut out = vec![0u8; data_at + bytes];
    out[0] = 0x49; // "II"
    out[1] = 0x49;
    put_u16(&mut out, 2, 42);
    put_u32(&mut out, 4, ifd as u32);
    put_u16(&mut out, ifd, entries as u16);
    for (i, &(tag, typ, count, value)) in tags.iter().enumerate() {
        let at = ifd + 2 + i * 12;
        put_u16(&mut out, at, tag);
        put_u16(&mut out, at + 2, typ);
        put_u32(&mut out, at + 4, count);
        if typ == 3 && count == 1 {
            put_u16(&mut out, at + 8, value as u16);
        } else {
            put_u32(&mut out, at + 8, value);
        }
    }
    put_u32(&mut out, ifd + 2 + entries * 12, 0); // the only IFD
    if samples > 2 {
        for i in 0..samples {
            put_u16(&mut out, bits_at + i * 2, 8);
        }
    }
    let dpi = js::max(1.0, js::round(opts.dpi));
    for at in [x_res_at, y_res_at] {
        put_u32(&mut out, at, js::to_uint32(dpi));
        put_u32(&mut out, at + 4, 1);
    }
    let src = &px.data;
    let mut o = data_at;
    for i in 0..width * height {
        let s = i * 4;
        if samples == 1 {
            out[o] = at(src, s);
            o += 1;
        } else {
            out[o] = at(src, s);
            out[o + 1] = at(src, s + 1);
            out[o + 2] = at(src, s + 2);
            o += 3;
            if samples == 4 {
                out[o] = at(src, s + 3);
                o += 1;
            }
        }
    }
    out
}

/// A 24-bit Windows bitmap (rows bottom up, each padded to four bytes); `dpi` is written as its resolution.
pub fn encode_bmp(px: &Pixels, dpi: f64) -> Vec<u8> {
    let (width, height) = (px.width, px.height);
    let row = ((width * 3 + 3) / 4) * 4;
    let header = 14 + 40;
    let size = header + row * height;
    let mut out = vec![0u8; size];
    out[0] = 0x42; // "BM"
    out[1] = 0x4d;
    put_u32(&mut out, 2, size as u32);
    put_u32(&mut out, 10, header as u32);
    put_u32(&mut out, 14, 40);
    put_u32(&mut out, 18, js::to_int32(width as f64) as u32); // signed in the file
    put_u32(&mut out, 22, js::to_int32(height as f64) as u32); // positive: bottom up
    put_u16(&mut out, 26, 1);
    put_u16(&mut out, 28, 24);
    put_u32(&mut out, 30, 0); // no compression
    put_u32(&mut out, 34, (row * height) as u32);
    let per_metre = js::round((dpi / MM_PER_INCH) * 1000.0);
    put_u32(&mut out, 38, js::to_int32(per_metre) as u32);
    put_u32(&mut out, 42, js::to_int32(per_metre) as u32);
    let src = &px.data;
    for y in 0..height {
        let mut o = header + (height - 1 - y) * row;
        for x in 0..width {
            let s = (y * width + x) * 4;
            out[o] = at(src, s + 2);
            out[o + 1] = at(src, s + 1);
            out[o + 2] = at(src, s);
            o += 3;
        }
    }
    out
}

fn num(v: &Value) -> f64 {
    v.as_f64().expect("a number")
}

fn bytes_arg(v: &Value) -> &[u8] {
    v.as_bytes().expect("bytes")
}

fn pixels_arg(v: &Value) -> Pixels {
    Pixels { width: num(v.get("width")) as usize, height: num(v.get("height")) as usize, data: bytes_arg(v.get("data")).to_vec() }
}

/// The module's operations, for @rodeo.build/format's wasm.ts (op 0 to 2, listed at the top of this file).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => Ok(Value::Bytes(encode_bmp(&pixels_arg(input.at(0)), num(input.at(1))))),
        1 => {
            let opts = input.at(1);
            let tiff = TiffOptions { alpha: opts.get("alpha").as_bool().unwrap_or(false), gray: opts.get("gray").as_bool().unwrap_or(false), dpi: num(opts.get("dpi")) };
            Ok(Value::Bytes(encode_tiff(&pixels_arg(input.at(0)), tiff)))
        }
        2 => {
            let color = match input.at(1).as_str().expect("a colour") {
                "full" => ImageColor::Full,
                "gray" => ImageColor::Gray,
                _ => ImageColor::Bw,
            };
            let mut data = bytes_arg(input.at(0)).to_vec();
            recolor(&mut data, color);
            Ok(Value::Bytes(data))
        }
        _ => Err(format!("no operation {}", 1200 + op)),
    }
}
