//! epsPicture.ts in Rust: psPicture (a PNG or JPEG as PostScript Level 2 image data), and ascii85 (the ASCII85 text of
//! bytes), step for step. A read past the bytes is what the TypeScript's typed arrays give: undefined, which is 0 in bit
//! operations, NaN in arithmetic (a Uint8Array stores NaN as 0), and 0 for a sub-byte sample.

use rodeo_codecs::{flate, png_interlace};
use rodeo_format::{js, Value};

/// Largest picture written, in samples: a bigger one is left out rather than make a file that is too big to print.
const MAX_SAMPLES: u64 = 16 * 1024 * 1024;

/// A picture: its size, its colour components (1 grey, 3 RGB) and its data (JPEG bytes, or 8-bit samples rows top down).
struct Pic {
    width: u64,
    height: u64,
    comps: u8,
    data: Vec<u8>,
    jpeg: bool,
}

impl Pic {
    fn value(self) -> Value {
        Value::Obj(vec![
            ("width".into(), Value::Num(self.width as f64)),
            ("height".into(), Value::Num(self.height as f64)),
            ("comps".into(), Value::Num(self.comps as f64)),
            ("data".into(), Value::Bytes(self.data)),
            ("jpeg".into(), Value::Bool(self.jpeg)),
        ])
    }
}

/// `b[i]` as a JavaScript read gives it: None past the end (undefined).
fn at(b: &[u8], i: usize) -> Option<u8> {
    b.get(i).copied()
}

/// `b[i]` in a bit operation: undefined is 0.
fn bits(b: &[u8], i: usize) -> u32 {
    at(b, i).unwrap_or(0) as u32
}

/// The PostScript-ready picture for the bytes of a PNG or JPEG, or None when it can't be written (psPicture's null).
pub fn ps_picture(bytes: &[u8]) -> Option<Value> {
    let pic = if at(bytes, 0) == Some(0x89) && at(bytes, 1) == Some(0x50) && at(bytes, 2) == Some(0x4e) && at(bytes, 3) == Some(0x47) {
        png_picture(bytes).ok().flatten()
    } else if at(bytes, 0) == Some(0xff) && at(bytes, 1) == Some(0xd8) {
        jpeg_picture(bytes)
    } else {
        None
    };
    pic.map(Pic::value)
}

/// The ASCII85 text of bytes, with the `~>` end mark, in lines of 72 characters.
pub fn ascii85(bytes: &[u8]) -> String {
    let mut lines: Vec<String> = Vec::new();
    let mut line = String::new();
    fn put(group: &str, line: &mut String, lines: &mut Vec<String>) {
        line.push_str(group);
        if line.len() >= 72 {
            lines.push(std::mem::take(line));
        }
    }
    // the five digits of n, most significant first
    fn digits_of(mut n: u64) -> Vec<u8> {
        let mut d: Vec<u8> = Vec::with_capacity(5);
        for _ in 0..5 {
            d.push(33 + (n % 85) as u8);
            n /= 85;
        }
        d.reverse();
        d
    }
    let mut i = 0usize;
    while i + 4 <= bytes.len() {
        let n = u32::from_be_bytes([bytes[i], bytes[i + 1], bytes[i + 2], bytes[i + 3]]) as u64;
        let group: String = digits_of(n).into_iter().map(|c| c as char).collect();
        put(&group, &mut line, &mut lines);
        i += 4;
    }
    let rest = bytes.len() - i;
    if rest > 0 {
        // a last group of 1 to 3 bytes is padded with zeros, and only rest + 1 of its five digits are written
        let mut n: u64 = 0;
        for k in 0..4 {
            n = n * 256 + if i + k < bytes.len() { bytes[i + k] as u64 } else { 0 };
        }
        let group: String = digits_of(n).into_iter().take(rest + 1).map(|c| c as char).collect();
        put(&group, &mut line, &mut lines);
    }
    if !line.is_empty() {
        lines.push(line);
    }
    lines.push("~>".into());
    lines.join("\n")
}

// ---- JPEG ---------------------------------------------------------------------------------

fn jpeg_picture(b: &[u8]) -> Option<Pic> {
    let mut i = 2usize;
    while i + 4 <= b.len() {
        if b[i] != 0xff {
            return None;
        }
        let marker = b[i + 1];
        if marker == 0xff {
            i += 1;
            continue;
        }
        if marker == 0xd8 || (0xd0..=0xd7).contains(&marker) || marker == 0x01 {
            i += 2;
            continue;
        }
        let seg_len = ((b[i + 2] as usize) << 8) | b[i + 3] as usize;
        // start of frame: baseline (C0) or progressive (C2) with 8-bit samples; the others aren't written
        if marker == 0xc0 || marker == 0xc2 {
            let bpc = at(b, i + 4);
            let height = (bits(b, i + 5) << 8) | bits(b, i + 6);
            let width = (bits(b, i + 7) << 8) | bits(b, i + 8);
            let comps = at(b, i + 9);
            let factor: u64 = if comps == Some(1) { 1 } else { 3 };
            if bpc != Some(8) || width == 0 || height == 0 || (width as u64) * (height as u64) * factor > MAX_SAMPLES {
                return None;
            }
            return match comps {
                Some(1) => Some(Pic { width: width as u64, height: height as u64, comps: 1, data: b.to_vec(), jpeg: true }),
                Some(3) => Some(Pic { width: width as u64, height: height as u64, comps: 3, data: b.to_vec(), jpeg: true }),
                _ => None,
            };
        }
        i += 2 + seg_len;
    }
    None
}

// ---- PNG ----------------------------------------------------------------------------------

/// A PNG's picture; Err where the TypeScript throws (a damaged stream), which psPicture reads as null.
fn png_picture(b: &[u8]) -> Result<Option<Pic>, String> {
    // a big-endian u32 at `i`, with the bytes past the end as 0 (bit operations on undefined)
    let u32_at = |i: usize| -> u64 { ((bits(b, i) << 24) | (bits(b, i + 1) << 16) | (bits(b, i + 2) << 8) | bits(b, i + 3)) as u64 };
    let mut width: u64 = 0;
    let mut height: u64 = 0;
    let mut depth: u32 = 0;
    let mut colour: Option<u32> = Some(0);
    let mut interlace: u32 = 0;
    let mut palette: Option<&[u8]> = None;
    let mut idat: Vec<&[u8]> = Vec::new();
    let mut i = 8usize;
    while i + 8 <= b.len() {
        let len = u32_at(i);
        let kind = &b[i + 4..i + 8];
        let start = (i + 8).min(b.len());
        let end = (i as u64 + 8 + len).min(b.len() as u64) as usize;
        let data = &b[start..end.max(start)];
        if kind == b"IHDR" {
            width = u32_at(i + 8);
            height = u32_at(i + 12);
            depth = bits(b, i + 16);
            colour = at(b, i + 17).map(|c| c as u32);
            interlace = bits(b, i + 20);
        } else if kind == b"PLTE" {
            palette = Some(data);
        } else if kind == b"IDAT" {
            idat.push(data);
        } else if kind == b"IEND" {
            break;
        }
        // the next chunk: past the bytes ends the loop, as read.ts's `i + 8 <= b.length` does
        let next = i as u64 + 12 + len;
        if next + 8 > b.len() as u64 {
            break;
        }
        i = next as usize;
    }
    if width == 0 || height == 0 || interlace > 1 || width * height > MAX_SAMPLES {
        return Ok(None);
    }
    // [1, 0, 3, 1, 2, 0, 4][colour] ?? 0, for the colour types PNG has
    let channels: usize = match colour {
        Some(0) => 1,
        Some(2) => 3,
        Some(3) => 1,
        Some(4) => 2,
        Some(6) => 4,
        _ => 0,
    };
    if channels == 0 || ![1, 2, 4, 8, 16].contains(&depth) || idat.is_empty() {
        return Ok(None);
    }
    let colour = colour.unwrap_or(0);
    if colour == 3 && palette.is_none() {
        return Ok(None);
    }
    let joined: Vec<u8> = idat.concat();
    let raw = flate::inflate(&joined)?;
    let (w, h, d) = (width as usize, height as usize, depth as usize);
    let rows = if interlace == 1 { png_interlace::adam7_rows(&raw, w, h, channels, d)? } else { png_interlace::unfilter_rows(&raw, w, h, channels, d)? };
    let stride = (w * channels * d).div_ceil(8);
    let grey = colour == 0 || colour == 4;
    let comps: usize = if grey { 1 } else { 3 };
    let mut out = vec![0u8; w * h * comps];
    let pal = palette.unwrap_or(&[]);
    for y in 0..h {
        // read.ts's row: a subarray of `stride` bytes, past which (and past the rows' end) a read is undefined
        let row_get = |i: usize| -> Option<u8> {
            if i < stride {
                rows.get(y * stride + i).copied()
            } else {
                None
            }
        };
        for x in 0..w {
            let at_out = (y * w + x) * comps;
            if colour == 3 {
                let idx = sample_index(&row_get, x, d);
                for c in 0..3 {
                    out[at_out + c] = match idx {
                        Some(k) => pal.get(3 * k + c).copied().unwrap_or(0),
                        None => 0,
                    };
                }
                continue;
            }
            // the 8-bit value of each sample (NaN past the row, as undefined is in arithmetic), the alpha taken off the colour
            let k = if depth == 16 { 2 } else { 1 };
            let base = x * channels * k;
            let value = |c: usize| -> f64 {
                if depth == 16 {
                    row_get(base + c * k).map_or(f64::NAN, |v| v as f64)
                } else {
                    level(sample_value(&row_get, x * channels + c, d), d)
                }
            };
            let a = if colour == 4 || colour == 6 { value(channels - 1) / 255.0 } else { 1.0 };
            for c in 0..comps {
                out[at_out + c] = to_u8(js::round(value(c) * a + 255.0 * (1.0 - a)));
            }
        }
    }
    Ok(Some(Pic { width, height, comps: comps as u8, data: out, jpeg: false }))
}

/// read.ts's sample for colour type 3: the palette index, None when a byte past the row makes it undefined (8- and 16-bit),
/// and 0 for a sub-byte sample past the row.
fn sample_index(row_get: &dyn Fn(usize) -> Option<u8>, i: usize, depth: usize) -> Option<usize> {
    match depth {
        8 => row_get(i).map(|v| v as usize),
        16 => row_get(i * 2).map(|v| v as usize),
        _ => Some(sub_sample(row_get, i, depth)),
    }
}

/// A sample's raw value as read.ts's `sample` gives it: undefined (None) past the row for 8- and 16-bit, 0 for sub-byte.
fn sample_value(row_get: &dyn Fn(usize) -> Option<u8>, i: usize, depth: usize) -> Option<f64> {
    match depth {
        8 => row_get(i).map(|v| v as f64),
        16 => row_get(i * 2).map(|v| v as f64),
        _ => Some(sub_sample(row_get, i, depth) as f64),
    }
}

/// Sample i of a row of 1-, 2- or 4-bit samples: its bits, with a byte past the row read as 0.
fn sub_sample(row_get: &dyn Fn(usize) -> Option<u8>, i: usize, depth: usize) -> usize {
    let per = 8 / depth;
    let byte = row_get(i / per).unwrap_or(0) as usize;
    let shift = 8 - depth * ((i % per) + 1);
    (byte >> shift) & ((1 << depth) - 1)
}

/// read.ts's level: an 8-bit sample is itself, a sub-byte one scaled to 0-255 and rounded; undefined stays undefined.
fn level(v: Option<f64>, depth: usize) -> f64 {
    match v {
        None => f64::NAN,
        Some(v) => {
            if depth == 8 {
                v
            } else {
                js::round((v * 255.0) / (((1u32 << depth) - 1) as f64))
            }
        }
    }
}

/// A number stored in a Uint8Array: NaN is 0, else the value modulo 256.
fn to_u8(x: f64) -> u8 {
    if x.is_nan() {
        0
    } else {
        (x.trunc() as i64).rem_euclid(256) as u8
    }
}
