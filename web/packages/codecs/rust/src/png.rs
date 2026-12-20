//! ../../src/png.ts in Rust, step for step: decodePng (PNG to 8-bit RGBA), encodePng (8-bit RGB or RGBA to a PNG) and
//! inflateZlib (the zlib stream of the IDAT chunks: stored, fixed and dynamic Huffman blocks, after puff.c). The row
//! filters and Adam7 are png_interlace.rs's, which the TypeScript shares with the PDF writer.
//! Operations (op 900 + these): 0 decodePng(bytes) gives { width, height, rgba, hasAlpha }; 1 encodePng(width, height,
//! channels, pixels); 2 inflateZlib(src); 3 unfilterRows(raw, width, height, channels, depth); 4 adam7Rows(raw, width,
//! height, channels, depth) (the last two for pngInterlace.ts's callers, which stay TypeScript).

use crate::bytes::crc32;
use crate::flate::deflate;
use crate::png_interlace::{adam7_rows, unfilter_rows};
use rodeo_format::{js, Obj, Value};

/// The RGBA pixels of a PNG: `rgba` holds width × height × 4 bytes, top row first, 8 bits to a channel.
#[derive(Clone, Debug, PartialEq)]
pub struct PngImage {
    pub width: u32,
    pub height: u32,
    pub rgba: Vec<u8>,
    /// whether the file has an alpha channel, or a transparency key (tRNS) that makes some pixels see-through
    pub has_alpha: bool,
}

const SIGNATURE: [u8; 8] = [137, 80, 78, 71, 13, 10, 26, 10];
const LENGTH_BASE: [usize; 29] = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LENGTH_EXTRA: [u32; 29] = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE: [usize; 30] = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA: [u32; 30] = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const CODE_ORDER: [usize; 19] = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

const CUT_SHORT: &str = "the PNG's compressed data is cut short";

/// A Huffman code as puff.c keeps it: how many codes have each length, and the symbols in code order.
struct Huffman {
    counts: [u16; 16],
    symbols: Vec<u16>,
}

fn huffman(lengths: &[usize]) -> Huffman {
    let mut counts = [0u16; 16];
    for &l in lengths {
        counts[l] += 1;
    }
    let mut offsets = [0usize; 16];
    for len in 1..15 {
        offsets[len + 1] = offsets[len] + counts[len] as usize;
    }
    let mut symbols = vec![0u16; lengths.len()];
    for (sym, &l) in lengths.iter().enumerate() {
        if l != 0 {
            symbols[offsets[l]] = sym as u16;
            offsets[l] += 1;
        }
    }
    Huffman { counts, symbols }
}

/// A reader of the deflate bit stream: least significant bit first.
struct Bits<'a> {
    src: &'a [u8],
    at: usize,
    bit: u32,
}

impl Bits<'_> {
    fn get(&mut self, n: u32) -> Result<u32, String> {
        let mut v = 0u32;
        for i in 0..n {
            if self.at >= self.src.len() {
                return Err(CUT_SHORT.to_string());
            }
            v |= (((self.src[self.at] >> self.bit) & 1) as u32) << i;
            self.bit += 1;
            if self.bit == 8 {
                self.bit = 0;
                self.at += 1;
            }
        }
        Ok(v)
    }

    /// one symbol of a Huffman code, read a bit at a time down the code's lengths
    fn decode(&mut self, code: &Huffman) -> Result<usize, String> {
        let mut c: i64 = 0;
        let mut first: i64 = 0;
        let mut index: i64 = 0;
        for len in 1..16 {
            c |= self.get(1)? as i64;
            let count = code.counts[len] as i64;
            if c - count < first {
                return Ok(code.symbols[(index + (c - first)) as usize] as usize);
            }
            index += count;
            first += count;
            first <<= 1;
            c <<= 1;
        }
        Err("the PNG's compressed data has a bad code".to_string())
    }
}

/// The two Huffman codes of a dynamic block (literal and length, then distance).
fn dynamic_tables(bits: &mut Bits) -> Result<(Huffman, Huffman), String> {
    let nlen = bits.get(5)? as usize + 257;
    let ndist = bits.get(5)? as usize + 1;
    let ncode = bits.get(4)? as usize + 4;
    let mut lengths = [0usize; 19];
    for &slot in CODE_ORDER.iter().take(ncode) {
        lengths[slot] = bits.get(3)? as usize;
    }
    let lencode = huffman(&lengths);
    let mut all: Vec<usize> = Vec::new();
    while all.len() < nlen + ndist {
        let sym = bits.decode(&lencode)?;
        if sym < 16 {
            all.push(sym);
        } else if sym == 16 {
            let prev = match all.last() {
                Some(&p) => p,
                None => return Err("the PNG's compressed data repeats nothing".to_string()),
            };
            let r = 3 + bits.get(2)?;
            for _ in 0..r {
                all.push(prev);
            }
        } else if sym == 17 {
            let r = 3 + bits.get(3)?;
            for _ in 0..r {
                all.push(0);
            }
        } else {
            let r = 11 + bits.get(7)?;
            for _ in 0..r {
                all.push(0);
            }
        }
    }
    if all.len() > nlen + ndist {
        return Err("the PNG's code lengths overrun".to_string());
    }
    Ok((huffman(&all[..nlen]), huffman(&all[nlen..])))
}

/// Inflates a zlib stream (the IDAT data, with its 2-byte header) into bytes.
pub fn inflate_zlib(src: &[u8]) -> Result<Vec<u8>, String> {
    if src.len() < 2 || (src[0] & 0x0f) != 8 || ((((src[0] as u32) << 8) | src[1] as u32) % 31) != 0 {
        return Err("the PNG's image data is not a zlib stream".to_string());
    }
    let mut bits = Bits { src, at: 2, bit: 0 };
    let mut out: Vec<u8> = Vec::with_capacity(std::cmp::max(1024, src.len() * 4));
    let mut fixed_lengths: Vec<usize> = Vec::with_capacity(288);
    fixed_lengths.extend(std::iter::repeat_n(8usize, 144));
    fixed_lengths.extend(std::iter::repeat_n(9usize, 112));
    fixed_lengths.extend(std::iter::repeat_n(7usize, 24));
    fixed_lengths.extend(std::iter::repeat_n(8usize, 8));
    let fixed_lit = huffman(&fixed_lengths);
    let fixed_dist = huffman(&[5usize; 30]);
    loop {
        let last = bits.get(1)?;
        let typ = bits.get(2)?;
        if typ == 0 {
            // a stored block: skip to a byte boundary, then LEN and NLEN and the bytes
            if bits.bit != 0 {
                bits.bit = 0;
                bits.at += 1;
            }
            let len = if bits.at + 1 < src.len() { src[bits.at] as usize | ((src[bits.at + 1] as usize) << 8) } else { 0 };
            bits.at += 4;
            if bits.at + len > src.len() {
                return Err("the PNG's compressed data is cut short".to_string());
            }
            out.extend_from_slice(&src[bits.at..bits.at + len]);
            bits.at += len;
        } else if typ == 1 || typ == 2 {
            let owned;
            let (lit, dist) = if typ == 2 {
                owned = dynamic_tables(&mut bits)?;
                (&owned.0, &owned.1)
            } else {
                (&fixed_lit, &fixed_dist)
            };
            loop {
                let sym = bits.decode(lit)?;
                if sym < 256 {
                    out.push(sym as u8);
                } else if sym == 256 {
                    break;
                } else {
                    let li = sym - 257;
                    if li >= 29 {
                        return Err("the PNG's compressed data has a bad length".to_string());
                    }
                    let len = LENGTH_BASE[li] + bits.get(LENGTH_EXTRA[li])? as usize;
                    let di = bits.decode(dist)?;
                    if di >= 30 {
                        return Err("the PNG's compressed data has a bad distance".to_string());
                    }
                    let d = DIST_BASE[di] + bits.get(DIST_EXTRA[di])? as usize;
                    if d > out.len() {
                        return Err("the PNG's compressed data reaches before its start".to_string());
                    }
                    for _ in 0..len {
                        let b = out[out.len() - d];
                        out.push(b);
                    }
                }
            }
        } else {
            return Err("the PNG's compressed data has a bad block type".to_string());
        }
        if last != 0 {
            break;
        }
    }
    Ok(out)
}

/// A big-endian 32-bit number at `at`; bytes past the end count as 0, as `undefined << n` does in JavaScript.
fn be32(b: &[u8], at: usize) -> u32 {
    let g = |i: usize| b.get(at + i).copied().unwrap_or(0) as u32;
    (g(0) << 24) | (g(1) << 16) | (g(2) << 8) | g(3)
}

/// A number the TypeScript would print from a missing byte: `undefined`.
fn shown(x: Option<u8>) -> String {
    match x {
        Some(v) => v.to_string(),
        None => "undefined".to_string(),
    }
}

/// tRNS's key for a gray (type 0) or RGB (type 2) image: the one value (or three) that is see-through.
fn read_key(trns: &[u8], typ: u8) -> Option<Vec<u32>> {
    let word = |at: usize| ((trns[at] as u32) << 8) | trns[at + 1] as u32;
    if typ == 0 && trns.len() >= 2 {
        return Some(vec![word(0)]);
    }
    if typ == 2 && trns.len() >= 6 {
        return Some(vec![word(0), word(2), word(4)]);
    }
    None
}

/// The scaled 8-bit value of a sample `depth` bits deep.
fn scale(v: u32, depth: usize) -> u8 {
    match depth {
        16 => (v >> 8) as u8,
        8 => v as u8,
        _ => js::round((v as f64 * 255.0) / (((1u32 << depth) - 1) as f64)) as u8,
    }
}

/// Decodes a PNG file to RGBA. Errors with the reason for a file it does not read.
pub fn decode_png(bytes: &[u8]) -> Result<PngImage, String> {
    if bytes.len() < 8 || bytes[..8] != SIGNATURE {
        return Err("it is not a PNG image".to_string());
    }
    let total = bytes.len() as u64;
    let mut at: u64 = 8;
    let mut width = 0u32;
    let mut height = 0u32;
    let mut depth: Option<u8> = None;
    let mut typ: Option<u8> = None;
    let mut interlace: Option<u8> = None;
    let mut palette: Option<&[u8]> = None;
    let mut trns: Option<&[u8]> = None;
    let mut idat: Vec<&[u8]> = Vec::new();
    while at + 8 <= total {
        let a = at as usize;
        let len = be32(bytes, a) as u64;
        let kind = &bytes[a + 4..a + 8];
        let end = (at + 8 + len).min(total) as usize;
        let body = &bytes[a + 8..end];
        if body.len() as u64 != len {
            return Err("a PNG chunk is cut short".to_string());
        }
        match kind {
            b"IHDR" => {
                width = be32(body, 0);
                height = be32(body, 4);
                depth = body.get(8).copied();
                typ = body.get(9).copied();
                interlace = body.get(12).copied();
            }
            b"PLTE" => palette = Some(body),
            b"tRNS" => trns = Some(body),
            b"IDAT" => idat.push(body),
            b"IEND" => break,
            _ => {}
        }
        at += 12 + len;
    }
    if width == 0 || height == 0 {
        return Err("the PNG has no header".to_string());
    }
    if interlace != Some(0) && interlace != Some(1) {
        return Err(format!("a PNG with interlace method {} is not read", shown(interlace)));
    }
    let channels: usize = match typ {
        Some(0) | Some(3) => 1,
        Some(2) => 3,
        Some(4) => 2,
        Some(6) => 4,
        _ => return Err(format!("a PNG of colour type {} is not read", shown(typ))),
    };
    let depth_ok = matches!(depth, Some(1) | Some(2) | Some(4) | Some(8) | Some(16));
    if !depth_ok || (typ == Some(3) && depth == Some(16)) || (matches!(typ, Some(2) | Some(4) | Some(6)) && depth.is_some_and(|d| d < 8)) {
        return Err(format!("a PNG of colour type {} at {} bits is not read", shown(typ), shown(depth)));
    }
    if typ == Some(3) && palette.is_none() {
        return Err("the PNG has no palette".to_string());
    }
    let depth = depth.unwrap() as usize;
    let typ = typ.unwrap();

    // the rows' bytes with their filters undone: one image, or (Adam7) seven passes put back in place
    let data = inflate_zlib(&idat.concat())?;
    let (w, h) = (width as u64, height as u64);
    let stride = (w * channels as u64 * depth as u64).div_ceil(8);
    let raw = if interlace == Some(1) {
        adam7_rows(&data, width as usize, height as usize, channels, depth)?
    } else {
        if (data.len() as u128) < (stride as u128 + 1) * h as u128 {
            return Err("the PNG's image data is cut short".to_string());
        }
        unfilter_rows(&data, width as usize, height as usize, channels, depth)?
    };
    let pixels = w as u128 * h as u128 * 4;
    // a picture this size is not allocated here: the TypeScript decides
    assert!(pixels < 1u128 << 32, "too large");
    let mut rgba = vec![0u8; pixels as usize];
    let stride = stride as usize;
    let key = match trns {
        Some(t) if typ == 0 || typ == 2 => read_key(t, typ),
        _ => None,
    };
    let has_alpha = matches!(typ, 4 | 6) || (typ == 3 && trns.is_some()) || key.is_some();
    let sample = |row: usize, index: usize| -> u32 {
        if depth == 8 {
            raw[row + index] as u32
        } else if depth == 16 {
            ((raw[row + 2 * index] as u32) << 8) | raw[row + 2 * index + 1] as u32
        } else {
            let bit = index * depth;
            ((raw[row + (bit >> 3)] as u32) >> (8 - depth - (bit & 7))) & ((1u32 << depth) - 1)
        }
    };
    let width = width as usize;
    for y in 0..height as usize {
        let row = y * stride;
        for x in 0..width {
            let o = (y * width + x) * 4;
            let base = x * channels;
            if typ == 3 {
                let idx = sample(row, base) as usize;
                let pal = palette.unwrap_or(&[]);
                rgba[o] = pal.get(idx * 3).copied().unwrap_or(0);
                rgba[o + 1] = pal.get(idx * 3 + 1).copied().unwrap_or(0);
                rgba[o + 2] = pal.get(idx * 3 + 2).copied().unwrap_or(0);
                rgba[o + 3] = match trns {
                    Some(t) if idx < t.len() => t[idx],
                    _ => 255,
                };
            } else if channels == 1 {
                let v = sample(row, base);
                let g = scale(v, depth);
                rgba[o] = g;
                rgba[o + 1] = g;
                rgba[o + 2] = g;
                rgba[o + 3] = match &key {
                    Some(k) if typ == 0 && v == k[0] => 0,
                    _ => 255,
                };
            } else if channels == 2 {
                let g = scale(sample(row, base), depth);
                rgba[o] = g;
                rgba[o + 1] = g;
                rgba[o + 2] = g;
                rgba[o + 3] = scale(sample(row, base + 1), depth);
            } else {
                let r = sample(row, base);
                let g = sample(row, base + 1);
                let b = sample(row, base + 2);
                rgba[o] = scale(r, depth);
                rgba[o + 1] = scale(g, depth);
                rgba[o + 2] = scale(b, depth);
                rgba[o + 3] = if channels == 4 {
                    scale(sample(row, base + 3), depth)
                } else {
                    match &key {
                        Some(k) if r == k[0] && g == k[1] && b == k[2] => 0,
                        _ => 255,
                    }
                };
            }
        }
    }
    Ok(PngImage { width: width as u32, height: height as u32, rgba, has_alpha })
}

/// A PNG chunk: its length, its type, its data and the CRC-32 of the type and data.
fn chunk(kind: &[u8; 4], data: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(12 + data.len());
    out.extend_from_slice(&(data.len() as u32).to_be_bytes());
    out.extend_from_slice(kind);
    out.extend_from_slice(data);
    let crc = crc32(&out[4..]);
    out.extend_from_slice(&crc.to_be_bytes());
    out
}

/// A PNG file of `width` × `height` pixels, 8 bits a channel, colour type `colour`, and `raw` (each row's filter byte and
/// its bytes) deflated as one IDAT. Shared by encode_png and tga.rs's png_of.
pub fn png_file(width: u32, height: u32, colour: u8, raw: &[u8]) -> Vec<u8> {
    let mut header = [0u8; 13];
    header[0..4].copy_from_slice(&width.to_be_bytes());
    header[4..8].copy_from_slice(&height.to_be_bytes());
    header[8] = 8; // bit depth
    header[9] = colour;
    let mut out = SIGNATURE.to_vec();
    out.extend(chunk(b"IHDR", &header));
    out.extend(chunk(b"IDAT", &deflate(raw)));
    out.extend(chunk(b"IEND", &[]));
    out
}

/// A PNG file of `width` × `height` pixels, `channels` (3 RGB or 4 RGBA) bytes each, rows top down, 8 bits a channel.
/// A `pixels` shorter than the picture leaves its rest zero, as the TypeScript's `set` does.
pub fn encode_png(width: usize, height: usize, channels: usize, pixels: &[u8]) -> Vec<u8> {
    let row = width * channels;
    let mut raw = vec![0u8; (row + 1) * height];
    for y in 0..height {
        raw[y * (row + 1)] = 0; // filter: none
        let s = (y * row).min(pixels.len());
        let e = ((y + 1) * row).min(pixels.len());
        let dst = y * (row + 1) + 1;
        raw[dst..dst + (e - s)].copy_from_slice(&pixels[s..e]);
    }
    png_file(width as u32, height as u32, if channels == 4 { 6 } else { 2 }, &raw)
}

fn index(x: f64) -> usize {
    assert!(x >= 0.0 && x.trunc() == x && x <= 4294967295.0, "not a size");
    x as usize
}

fn num(v: &Value) -> f64 {
    v.as_f64().expect("a number")
}

fn bytes(v: &Value) -> &[u8] {
    v.as_bytes().expect("bytes")
}

/// The module's operations, for @rodeo.build/format's wasm.ts (op 0 to 4, listed at the top of this file).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => decode_png(bytes(input.at(0))).map(|img| {
            Value::Obj(
                Obj::new()
                    .set("width", img.width)
                    .set("height", img.height)
                    .set("rgba", img.rgba)
                    .set("hasAlpha", img.has_alpha)
                    .0,
            )
        }),
        1 => {
            let channels = index(num(input.at(2)));
            assert!(channels == 3 || channels == 4, "channels");
            Ok(Value::Bytes(encode_png(index(num(input.at(0))), index(num(input.at(1))), channels, bytes(input.at(3)))))
        }
        2 => inflate_zlib(bytes(input.at(0))).map(Value::Bytes),
        3 | 4 => {
            let (width, height) = (index(num(input.at(1))), index(num(input.at(2))));
            let (channels, depth) = (index(num(input.at(3))), index(num(input.at(4))));
            // what the TypeScript takes as a PNG's: 1 to 4 channels at a bit depth PNG has
            assert!((1..=4).contains(&channels) && matches!(depth, 1 | 2 | 4 | 8 | 16), "unsupported");
            let out = if op == 3 {
                unfilter_rows(bytes(input.at(0)), width, height, channels, depth)?
            } else {
                adam7_rows(bytes(input.at(0)), width, height, channels, depth)?
            };
            Ok(Value::Bytes(out))
        }
        _ => Err(format!("no operation {}", 900 + op)),
    }
}
