//! ../../src/dib.ts in Rust, step for step: readDib (a device-independent bitmap cut to a source rectangle, as top-down
//! RGB), dibBitsOffset (where a DIB's bits start), maskAlpha (a picture's alpha from a mask bitmap) and pngRgb (RGB as a
//! PNG of stored zlib blocks, so no deflate). The bitmap's own errors come back as reason strings, not as errors.
//! Operations (op 1100 + these):
//!   0 readDib(bytes, bmi, bmiSize, bits, bitsSize, src, usage): { width, height, rgb }, or the reason string;
//!   1 pngRgb(width, height, rgb): a PNG file (Uint8Array);
//!   2 maskAlpha(mask, width, height, mode, r, g, b): the alpha bytes. The TypeScript's maskAlpha takes a function,
//!     which can't cross to the module, so the TypeScript keeps maskAlpha; mode 0 is the dark predicate (r + g + b < 384
//!     is opaque, as read.ts's dark), mode 1 makes the pixels that differ from the colour (r, g, b) opaque;
//!   3 dibBitsOffset(bytes, bmi): the offset, or -1.

use rodeo_format::{js, Obj, Value};

/// The most pixels a picture may have (dib.ts's MAX_DIB_PIXELS).
pub const MAX_DIB_PIXELS: i64 = 25_000_000;

const BI_RGB: u32 = 0;
const BI_BITFIELDS: u32 = 3;
const DIB_PAL_COLORS: i64 = 1;

/// Top-down RGB pixels, three bytes a pixel, row by row from the top left.
#[derive(Clone, Debug, PartialEq)]
pub struct Rgb {
    pub width: usize,
    pub height: usize,
    pub rgb: Vec<u8>,
}

/// A source rectangle in the bitmap's own pixels (x from the left; y from the top for a top-down bitmap, from the bottom
/// for a bottom-up one, as GDI counts it).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct SrcRect {
    pub x: i64,
    pub y: i64,
    pub w: i64,
    pub h: i64,
}

/// A channel of a 16 or 32-bit pixel: its bit mask, read as a shift and a width.
#[derive(Clone, Copy, Debug)]
struct Channel {
    shift: u32,
    bits: u32,
}

fn channel_of(mask: u32) -> Channel {
    if mask == 0 {
        return Channel { shift: 0, bits: 0 };
    }
    let mut shift = 0u32;
    while (mask >> shift) & 1 == 0 {
        shift += 1;
    }
    let mut bits = 0u32;
    // a run that reaches the top bit ends there (dib.ts's channelOf)
    while shift + bits < 32 && (mask >> (shift + bits)) & 1 == 1 {
        bits += 1;
    }
    Channel { shift, bits }
}

/// A channel's value, scaled to 0 to 255, as the number dib.ts's scale gives.
fn scale(v: u32, c: Channel) -> f64 {
    if c.bits == 0 {
        return 0.0;
    }
    let max = (1u64 << c.bits) as f64 - 1.0;
    js::round((v as f64 * 255.0) / max)
}

/// A JavaScript number stored in a Uint8Array: ToUint8 (wrapping, NaN and the infinities 0).
fn to_u8(x: f64) -> u8 {
    (js::to_int32(x) & 0xff) as u8
}

fn u16_le(b: &[u8], o: usize) -> u16 {
    u16::from_le_bytes([b[o], b[o + 1]])
}

fn u32_le(b: &[u8], o: usize) -> u32 {
    u32::from_le_bytes([b[o], b[o + 1], b[o + 2], b[o + 3]])
}

fn i32_le(b: &[u8], o: usize) -> i32 {
    i32::from_le_bytes([b[o], b[o + 1], b[o + 2], b[o + 3]])
}

/// The bitmap at `bmi` (its header and colour table or masks, `bmi_size` bytes at most) and its bits at `bits` (`bits_size`
/// bytes, or the size the rows need when 0), cut to `src` and turned top-down. A source rectangle that runs past the
/// bitmap is filled with white where it does. Err is the reason the bitmap is not read (the TypeScript's string).
pub fn read_dib(bytes: &[u8], bmi: i64, bmi_size: i64, bits: i64, bits_size: i64, src: SrcRect, usage: i64) -> Result<Rgb, String> {
    let len = bytes.len() as i64;
    assert!(bmi >= 0 && bits >= 0, "a negative offset");
    if bmi_size < 12 || bmi + 12 > len {
        return Err("a bitmap header that runs past the file".into());
    }
    let at = bmi as usize;
    let header_size = u32_le(bytes, at) as i64;
    if header_size < 12 || header_size > bmi_size {
        return Err("a bitmap header of an unknown size".into());
    }
    let core = header_size == 12;
    let width: i64;
    let height: i64;
    let bpp: i64;
    let mut compression: u32 = BI_RGB;
    let mut clr_used: i64 = 0;
    if core {
        width = u16_le(bytes, at + 4) as i64;
        height = u16_le(bytes, at + 6) as i64;
        bpp = u16_le(bytes, at + 10) as i64;
    } else {
        if bmi + 40 > len {
            return Err("a bitmap header that runs past the file".into());
        }
        width = i32_le(bytes, at + 4) as i64;
        height = i32_le(bytes, at + 8) as i64;
        bpp = u16_le(bytes, at + 14) as i64;
        compression = u32_le(bytes, at + 16);
        clr_used = u32_le(bytes, at + 32) as i64;
    }
    if usage == DIB_PAL_COLORS {
        return Err("a bitmap that takes the device palette".into());
    }
    if compression != BI_RGB && compression != BI_BITFIELDS {
        return Err("a compressed bitmap".into());
    }
    if width <= 0 || height == 0 {
        return Err("an empty bitmap".into());
    }
    let h = height.abs();
    let bottom_up = height > 0;
    if width * h > MAX_DIB_PIXELS {
        return Err("a bitmap too large to read".into());
    }
    if ![1, 4, 8, 16, 24, 32].contains(&bpp) {
        return Err(format!("a {bpp}-bit bitmap"));
    }

    // the masks of a 16 or 32-bit bitmap: after a 40-byte header they follow it, in a newer header they are in it
    let mut masks: Option<[u32; 3]> = None;
    let mut table_at = bmi + header_size;
    if bpp >= 16 {
        if compression == BI_BITFIELDS {
            if bmi + 40 + 12 > len {
                return Err("bit masks that run past the file".into());
            }
            masks = Some([u32_le(bytes, at + 40), u32_le(bytes, at + 44), u32_le(bytes, at + 48)]);
            if header_size == 40 {
                table_at = bmi + 40 + 12;
            }
        } else if bpp == 16 {
            masks = Some([0x7c00, 0x3e0, 0x1f]);
        } else {
            masks = Some([0xff0000, 0xff00, 0xff]);
        }
    }
    let entry: i64 = if core { 3 } else { 4 };
    let colours: i64 = if bpp <= 8 {
        if clr_used != 0 {
            clr_used
        } else {
            1i64 << bpp
        }
    } else {
        0
    };
    if bpp <= 8 && table_at + colours * entry > len {
        return Err("a colour table that runs past the file".into());
    }

    let stride = ((width * bpp + 31) / 32) * 4;
    let need = stride * h;
    if bits_size != 0 && bits_size < need {
        return Err("bits shorter than the rows need".into());
    }
    if bits + need > len {
        return Err("bits that run past the file".into());
    }

    let (cw, ch) = (src.w, src.h);
    if cw <= 0 || ch <= 0 {
        return Err("an empty source rectangle".into());
    }
    if cw * ch > MAX_DIB_PIXELS {
        return Err("a source rectangle too large to read".into());
    }
    let (cw, ch) = (cw as usize, ch as usize);
    let mut out = vec![0u8; cw * ch * 3];
    // the colour table, as [r, g, b] of each entry (the stored order is blue, green, red)
    let palette: Vec<[u8; 3]> = if bpp <= 8 {
        (0..colours as usize)
            .map(|k| {
                let o = table_at as usize + k * entry as usize;
                [bytes[o + 2], bytes[o + 1], bytes[o]]
            })
            .collect()
    } else {
        Vec::new()
    };
    let chans: Option<[Channel; 3]> = masks.map(|m| [channel_of(m[0]), channel_of(m[1]), channel_of(m[2])]);
    for r in 0..ch {
        // the file row the output row comes from: a bottom-up bitmap is stored bottom row first, and its source rectangle
        // counts rows from the bottom, so file row b is the bottom row b
        let file_row = if bottom_up { src.y + (ch as i64 - 1 - r as i64) } else { src.y + r as i64 };
        let row_at = bits + file_row * stride;
        for c in 0..cw {
            let x = src.x + c as i64;
            let o = (r * cw + c) * 3;
            if x < 0 || x >= width || file_row < 0 || file_row >= h {
                out[o] = 255;
                out[o + 1] = 255;
                out[o + 2] = 255;
                continue;
            }
            match bpp {
                24 => {
                    let q = (row_at + x * 3) as usize;
                    out[o] = bytes[q + 2];
                    out[o + 1] = bytes[q + 1];
                    out[o + 2] = bytes[q];
                }
                16 | 32 => {
                    let q = (row_at + x * (bpp / 8)) as usize;
                    let px: u32 = if bpp == 32 { u32_le(bytes, q) } else { u16_le(bytes, q) as u32 };
                    if let (Some(m), Some(ch3)) = (masks, chans) {
                        out[o] = to_u8(scale((px & m[0]) >> ch3[0].shift, ch3[0]));
                        out[o + 1] = to_u8(scale((px & m[1]) >> ch3[1].shift, ch3[1]));
                        out[o + 2] = to_u8(scale((px & m[2]) >> ch3[2].shift, ch3[2]));
                    }
                }
                _ => {
                    // 1, 4 and 8-bit: an index into the colour table, packed high bits first
                    let per_byte = 8 / bpp;
                    let byte = bytes[(row_at + x / per_byte) as usize] as i64;
                    let shift = 8 - bpp * ((x % per_byte) + 1);
                    let index = ((byte >> shift) & ((1i64 << bpp) - 1)) as usize;
                    let colour = palette.get(index).copied().unwrap_or([0, 0, 0]);
                    out[o] = colour[0];
                    out[o + 1] = colour[1];
                    out[o + 2] = colour[2];
                }
            }
        }
    }
    Ok(Rgb { width: cw, height: ch, rgb: out })
}

/// Where the bits of the DIB at `bmi` start, for a DIB whose bits follow its header, colour table and bit masks in one
/// block (WMF's DIBs; EMF names the bits' offset in the record). -1 when the header doesn't read.
pub fn dib_bits_offset(bytes: &[u8], bmi: i64) -> i64 {
    let len = bytes.len() as i64;
    if bmi + 16 > len {
        return -1;
    }
    let at = bmi as usize;
    let header_size = u32_le(bytes, at) as i64;
    if header_size < 12 || bmi + header_size > len {
        return -1;
    }
    let core = header_size == 12;
    let bpp: i64;
    let mut compression: u32 = BI_RGB;
    let mut clr_used: i64 = 0;
    if core {
        bpp = u16_le(bytes, at + 10) as i64;
    } else {
        if bmi + 40 > len {
            return -1;
        }
        bpp = u16_le(bytes, at + 14) as i64;
        compression = u32_le(bytes, at + 16);
        clr_used = u32_le(bytes, at + 32) as i64;
    }
    // a 40-byte header with bit masks is followed by the three masks (12 bytes) before the colour table
    let masks: i64 = if bpp >= 16 && compression == BI_BITFIELDS && header_size == 40 { 12 } else { 0 };
    let colours: i64 = if bpp <= 8 {
        if clr_used != 0 {
            clr_used
        } else {
            1i64 << bpp
        }
    } else {
        0
    };
    bmi + header_size + masks + colours * (if core { 3 } else { 4 })
}

/// The alpha of a picture `width` by `height` pixels, from a mask bitmap (sampled nearest when the sizes differ). A pixel
/// is opaque when `opaque` says so of its colour.
pub fn mask_alpha(mask: &Rgb, width: usize, height: usize, opaque: impl Fn(u8, u8, u8) -> bool) -> Vec<u8> {
    let mut out = vec![0u8; width * height];
    for r in 0..height {
        let mr = (((r * mask.height) as f64 / height as f64).floor() as usize).min(mask.height.wrapping_sub(1));
        for c in 0..width {
            let mc = (((c * mask.width) as f64 / width as f64).floor() as usize).min(mask.width.wrapping_sub(1));
            let q = (mr * mask.width + mc) * 3;
            out[r * width + c] = if opaque(mask.rgb[q], mask.rgb[q + 1], mask.rgb[q + 2]) { 255 } else { 0 };
        }
    }
    out
}

fn adler32(bytes: &[u8]) -> u32 {
    let mut a: u32 = 1;
    let mut b: u32 = 0;
    for &x in bytes {
        a = (a + x as u32) % 65521;
        b = (b + a) % 65521;
    }
    (b << 16) | a
}

fn chunk(kind: &str, data: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(12 + data.len());
    out.extend_from_slice(&(data.len() as u32).to_be_bytes());
    out.extend_from_slice(kind.as_bytes());
    out.extend_from_slice(data);
    let crc = crate::bytes::crc32(&out[4..8 + data.len()]);
    out.extend_from_slice(&crc.to_be_bytes());
    out
}

/// A PNG (8-bit RGB, no interlace) of `rgb`, `width` by `height` pixels, top row first. Its image data is zlib stored
/// blocks, so it is larger than a deflated PNG but needs no compression here.
pub fn png_rgb(width: usize, height: usize, rgb: &[u8]) -> Result<Vec<u8>, String> {
    if rgb.len() as f64 != width as f64 * height as f64 * 3.0 {
        return Err("the pixels don't fill the picture".into());
    }
    let row_bytes = width * 3 + 1;
    let mut raw = vec![0u8; row_bytes * height];
    for r in 0..height {
        raw[r * row_bytes + 1..r * row_bytes + 1 + width * 3].copy_from_slice(&rgb[r * width * 3..(r + 1) * width * 3]);
    }
    // zlib: a header, stored blocks of up to 65535 bytes, and the Adler-32 of the raw bytes
    let blocks = 1usize.max(raw.len().div_ceil(65535));
    let mut z = vec![0u8; 2 + raw.len() + blocks * 5 + 4];
    z[0] = 0x78;
    z[1] = 0x01;
    let mut o = 2usize;
    for b in 0..blocks {
        let start = b * 65535;
        let len = 65535.min(raw.len() - start);
        z[o] = if b == blocks - 1 { 1 } else { 0 };
        z[o + 1] = (len & 0xff) as u8;
        z[o + 2] = (len >> 8) as u8;
        z[o + 3] = (!(len as u32) & 0xff) as u8;
        z[o + 4] = ((!(len as u32) >> 8) & 0xff) as u8;
        o += 5;
        z[o..o + len].copy_from_slice(&raw[start..start + len]);
        o += len;
    }
    z[o..o + 4].copy_from_slice(&adler32(&raw).to_be_bytes());
    let mut ihdr = [0u8; 13];
    ihdr[0..4].copy_from_slice(&(width as u32).to_be_bytes());
    ihdr[4..8].copy_from_slice(&(height as u32).to_be_bytes());
    ihdr[8] = 8;
    ihdr[9] = 2;
    let mut png: Vec<u8> = vec![137, 80, 78, 71, 13, 10, 26, 10];
    png.extend(chunk("IHDR", &ihdr));
    png.extend(chunk("IDAT", &z[..o + 4]));
    png.extend(chunk("IEND", &[]));
    Ok(png)
}

fn bytes_arg(v: &Value) -> &[u8] {
    v.as_bytes().expect("bytes")
}

fn num(v: &Value) -> f64 {
    v.as_f64().expect("a number")
}

fn int(v: &Value) -> i64 {
    num(v) as i64
}

/// The module's operations, for @rodeo.build/format's wasm.ts (op 0 to 3, listed at the top of this file).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => {
            let src = input.at(5);
            let rect = SrcRect { x: int(src.get("x")), y: int(src.get("y")), w: int(src.get("w")), h: int(src.get("h")) };
            match read_dib(bytes_arg(input.at(0)), int(input.at(1)), int(input.at(2)), int(input.at(3)), int(input.at(4)), rect, int(input.at(6))) {
                Ok(img) => Ok(Value::from(Obj::new().set("width", img.width).set("height", img.height).set("rgb", img.rgb))),
                Err(reason) => Ok(Value::Str(reason)),
            }
        }
        1 => png_rgb(num(input.at(0)) as usize, num(input.at(1)) as usize, bytes_arg(input.at(2))).map(Value::Bytes),
        2 => {
            let mask_v = input.at(0);
            let mask = Rgb {
                width: num(mask_v.get("width")) as usize,
                height: num(mask_v.get("height")) as usize,
                rgb: bytes_arg(mask_v.get("rgb")).to_vec(),
            };
            let (width, height) = (num(input.at(1)) as usize, num(input.at(2)) as usize);
            let (mode, r, g, b) = (int(input.at(3)), input.at(4).as_f64().unwrap_or(0.0) as u8, input.at(5).as_f64().unwrap_or(0.0) as u8, input.at(6).as_f64().unwrap_or(0.0) as u8);
            let out = if mode == 0 {
                mask_alpha(&mask, width, height, |r, g, b| (r as u32 + g as u32 + b as u32) < 384)
            } else {
                mask_alpha(&mask, width, height, |x, y, z| x != r || y != g || z != b)
            };
            Ok(Value::Bytes(out))
        }
        3 => Ok(Value::Num(dib_bits_offset(bytes_arg(input.at(0)), int(input.at(1))) as f64)),
        _ => Err(format!("no operation {}", 1100 + op)),
    }
}
