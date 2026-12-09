//! @rodeo.build/pdf's JBIG2 decoder (../src/pdfJbig2.ts) in Rust, step for step: the segment headers, the MQ arithmetic
//! decoder (T.88 Annex E), the generic and refinement regions, symbol dictionaries, pattern dictionaries, halftone and
//! text regions (arithmetic and Huffman), and the Huffman tables of jbig2_huffman.rs, so the same packed rows and the
//! same damage counts to the bit. The MMR regions go through fax.rs as in the TypeScript (pdfFax.ts).
//!
//! Errors: a DataError of the TypeScript is JErr::Data (its segment counts as damaged); any other error is JErr::Other
//! and ends the decoding, as in the TypeScript.

use crate::fax;
use crate::jbig2_huffman::{parse_custom_table, standard_table, value_table, BitReader, HuffTable};
use rodeo_format::{Obj, Value};
use std::collections::{BTreeMap, HashMap};
use std::rc::Rc;

/// A decoding error: Data is the TypeScript's DataError (counted as a damaged segment), Other ends the decoding.
#[derive(Debug)]
pub enum JErr {
    Data(String),
    Other(String),
}

pub type R<T> = Result<T, JErr>;

fn data_err<T>(msg: impl Into<String>) -> R<T> {
    Err(JErr::Data(msg.into()))
}

/// One pixel per byte, 1 for black (JBIG2's sense).
#[derive(Clone, Debug)]
pub struct Bitmap {
    pub width: usize,
    pub height: usize,
    pub px: Vec<u8>,
}

fn filled(width: usize, height: usize, fill: u8) -> Bitmap {
    Bitmap { width, height, px: vec![fill; width * height] }
}

/// The largest bitmap a segment may ask for, in pixels.
const MAX_PIXELS: f64 = 268_435_456.0;

/// JavaScript's String() of a number as the messages print it (NaN, and integers without a fraction).
fn js_num(x: f64) -> String {
    if x.is_nan() {
        "NaN".to_string()
    } else if x == f64::INFINITY {
        "Infinity".to_string()
    } else if x == f64::NEG_INFINITY {
        "-Infinity".to_string()
    } else if x == 0.0 {
        "0".to_string()
    } else {
        format!("{}", x)
    }
}

fn check_size(width: f64, height: f64) -> R<(usize, usize)> {
    if !(width >= 0.0 && height >= 0.0) || width * height > MAX_PIXELS {
        return data_err(format!("a JBIG2 bitmap of {} by {} is too large", js_num(width), js_num(height)));
    }
    Ok((width as usize, height as usize))
}

/// The byte at `i`, or 0 past the data (JavaScript's undefined reads as 0 in the bit operations).
fn byte(d: &[u8], i: usize) -> u32 {
    d.get(i).copied().unwrap_or(0) as u32
}

fn u32_at(d: &[u8], p: usize) -> u32 {
    (byte(d, p) << 24) | (byte(d, p + 1) << 16) | (byte(d, p + 2) << 8) | byte(d, p + 3)
}

fn u16_at(d: &[u8], p: usize) -> u32 {
    (byte(d, p) << 8) | byte(d, p + 1)
}

/// The signed byte at `i`: `(d[i] << 24) >> 24`.
fn sbyte(d: &[u8], i: usize) -> i64 {
    (byte(d, i) as u8) as i8 as i64
}

/// The sub-slice from `a` to `b`, clamped as JavaScript's subarray clamps it.
fn sub(d: &[u8], a: usize, b: usize) -> &[u8] {
    let len = d.len();
    let a = a.min(len);
    let b = b.min(len);
    if b < a {
        &[]
    } else {
        &d[a..b]
    }
}

/// The MQ arithmetic decoder's probability table (T.88 Table E.1): Qe, the next index on an MPS and on an LPS, and
/// whether an LPS switches the sense of the MPS.
const QE: &[i64] = &[
    0x5601, 0x3401, 0x1801, 0x0ac1, 0x0521, 0x0221, 0x5601, 0x5401, 0x4801, 0x3801, 0x3001, 0x2401, 0x1c01, 0x1601, 0x5601, 0x5401,
    0x5101, 0x4801, 0x3801, 0x3401, 0x3001, 0x2801, 0x2401, 0x2201, 0x1c01, 0x1801, 0x1601, 0x1401, 0x1201, 0x1101, 0x0ac1, 0x09c1,
    0x08a1, 0x0521, 0x0441, 0x02a1, 0x0221, 0x0141, 0x0111, 0x0085, 0x0049, 0x0025, 0x0015, 0x0009, 0x0005, 0x0001, 0x5601,
];
const NMPS: &[usize] = &[
    1, 2, 3, 4, 5, 38, 7, 8, 9, 10, 11, 12, 13, 29, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34,
    35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 45, 46,
];
const NLPS: &[usize] = &[
    1, 6, 9, 12, 29, 33, 6, 14, 14, 14, 17, 18, 20, 21, 14, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30,
    31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 46,
];
const SWITCH: &[u8] = &[
    1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0,
];

/// The MQ arithmetic decoder (T.88 Annex E.3). A context is one byte: its probability index shifted left by one, with
/// the most probable symbol in the low bit. Bytes past the end read as 0xFF.
pub struct ArithDecoder<'a> {
    data: &'a [u8],
    end: usize,
    chigh: i64,
    clow: i64,
    ct: i64,
    a: i64,
    bp: usize,
}

impl<'a> ArithDecoder<'a> {
    pub fn new(data: &'a [u8], start: usize, end: usize) -> ArithDecoder<'a> {
        let mut s = ArithDecoder { data, end, chigh: 0, clow: 0, ct: 0, a: 0, bp: start };
        s.chigh = s.byte_at(start);
        s.byte_in();
        s.chigh = ((s.chigh << 7) & 0xffff) | ((s.clow >> 9) & 0x7f);
        s.clow = (s.clow << 7) & 0xffff;
        s.ct -= 7;
        s.a = 0x8000;
        s
    }

    fn byte_at(&self, i: usize) -> i64 {
        if i < self.end {
            self.data.get(i).copied().unwrap_or(0) as i64
        } else {
            0xff
        }
    }

    fn byte_in(&mut self) {
        let mut bp = self.bp;
        if self.byte_at(bp) == 0xff {
            let b1 = self.byte_at(bp + 1);
            if b1 > 0x8f {
                // a marker: the coder reads 1 bits from here on
                self.clow += 0xff00;
                self.ct = 8;
            } else {
                bp += 1;
                self.clow += b1 << 9;
                self.ct = 7;
                self.bp = bp;
            }
        } else {
            bp += 1;
            self.clow += if bp < self.end { self.byte_at(bp) << 8 } else { 0xff00 };
            self.ct = 8;
            self.bp = bp;
        }
        if self.clow > 0xffff {
            self.chigh += self.clow >> 16;
            self.clow &= 0xffff;
        }
    }

    /// One decision in the context at `cx[pos]`, which is updated (T.88 Figure E.15, DECODE).
    pub fn read_bit(&mut self, cx: &mut [u8], pos: usize) -> u8 {
        let mut index = (cx[pos] >> 1) as usize;
        let mut mps = cx[pos] & 1;
        let qe = QE[index];
        let d: u8;
        let mut a = self.a - qe;
        if self.chigh < qe {
            // the LPS sub-interval
            if a < qe {
                a = qe;
                d = mps;
                index = NMPS[index];
            } else {
                a = qe;
                d = 1 - mps;
                if SWITCH[index] == 1 {
                    mps = d;
                }
                index = NLPS[index];
            }
        } else {
            self.chigh -= qe;
            if a & 0x8000 != 0 {
                self.a = a;
                return mps;
            }
            // the MPS sub-interval, which may be the smaller one
            if a < qe {
                d = 1 - mps;
                if SWITCH[index] == 1 {
                    mps = d;
                }
                index = NLPS[index];
            } else {
                d = mps;
                index = NMPS[index];
            }
        }
        // renormalise until the interval is at least 0x8000 again
        loop {
            if self.ct == 0 {
                self.byte_in();
            }
            a <<= 1;
            self.chigh = ((self.chigh << 1) & 0xffff) | ((self.clow >> 15) & 1);
            self.clow = (self.clow << 1) & 0xffff;
            self.ct -= 1;
            if a & 0x8000 != 0 {
                break;
            }
        }
        self.a = a;
        cx[pos] = ((index << 1) as u8) | mps;
        d
    }
}

/// The integer decoders of T.88 Annex A (IAx) and the symbol ID decoder (IAID, A.3), each with its own contexts.
#[derive(Default)]
pub struct Ints {
    sets: HashMap<String, Vec<u8>>,
}

fn ibit(dec: &mut ArithDecoder, cx: &mut [u8], prev: &mut usize) -> i64 {
    let b = dec.read_bit(cx, *prev) as usize;
    *prev = if *prev < 256 { (*prev << 1) | b } else { (((*prev << 1) | b) & 511) | 256 };
    b as i64
}

fn ibits(dec: &mut ArithDecoder, cx: &mut [u8], prev: &mut usize, n: u32) -> i64 {
    let mut v: i64 = 0;
    for _ in 0..n {
        v = v * 2 + ibit(dec, cx, prev);
    }
    v
}

impl Ints {
    fn ctx(&mut self, name: &str, size: usize) -> &mut Vec<u8> {
        self.sets.entry(name.to_string()).or_insert_with(|| vec![0u8; size])
    }

    /// An IAx integer (A.2): the value, or None for the out-of-band value.
    pub fn int(&mut self, dec: &mut ArithDecoder, name: &str) -> Option<i64> {
        let cx = self.ctx(name, 512);
        let mut prev: usize = 1;
        let s = ibit(dec, cx, &mut prev);
        let v = if ibit(dec, cx, &mut prev) == 0 {
            ibits(dec, cx, &mut prev, 2)
        } else if ibit(dec, cx, &mut prev) == 0 {
            ibits(dec, cx, &mut prev, 4) + 4
        } else if ibit(dec, cx, &mut prev) == 0 {
            ibits(dec, cx, &mut prev, 6) + 20
        } else if ibit(dec, cx, &mut prev) == 0 {
            ibits(dec, cx, &mut prev, 8) + 84
        } else if ibit(dec, cx, &mut prev) == 0 {
            ibits(dec, cx, &mut prev, 12) + 340
        } else {
            ibits(dec, cx, &mut prev, 32) + 4436
        };
        if s == 1 && v == 0 {
            return None;
        }
        Some(if s == 1 { -v } else { v })
    }

    /// IAID (A.3): a symbol ID of `len` bits.
    pub fn id(&mut self, dec: &mut ArithDecoder, len: u32) -> i64 {
        let cx = self.ctx(&format!("IAID{len}"), 1usize << (len + 1));
        let mut prev: usize = 1;
        for _ in 0..len {
            prev = (prev << 1) | dec.read_bit(cx, prev) as usize;
        }
        (prev - (1usize << len)) as i64
    }
}

/// A tap of a generic region's context: the pixel at (dx, dy) sets bit `bit` of the context when it is black.
#[derive(Clone, Copy)]
struct Tap {
    dx: i64,
    dy: i64,
    bit: u32,
}

/// The context's bits for each template (6.2.5.3, Figures 3 to 6), in the standard's numbering.
fn generic_taps(template: u32, at: &[i64]) -> Vec<Tap> {
    let fixed: &[(i64, i64, u32)] = match template {
        0 => &[(-1, 0, 0), (-2, 0, 1), (-3, 0, 2), (-4, 0, 3), (2, -1, 5), (1, -1, 6), (0, -1, 7), (-1, -1, 8), (-2, -1, 9), (1, -2, 12), (0, -2, 13), (-1, -2, 14)],
        1 => &[(-1, 0, 0), (-2, 0, 1), (-3, 0, 2), (2, -1, 4), (1, -1, 5), (0, -1, 6), (-1, -1, 7), (-2, -1, 8), (2, -2, 9), (1, -2, 10), (0, -2, 11), (-1, -2, 12)],
        2 => &[(-1, 0, 0), (-2, 0, 1), (1, -1, 3), (0, -1, 4), (-1, -1, 5), (-2, -1, 6), (1, -2, 7), (0, -2, 8), (-1, -2, 9)],
        _ => &[(-1, 0, 0), (-2, 0, 1), (-3, 0, 2), (-4, 0, 3), (1, -1, 5), (0, -1, 6), (-1, -1, 7), (-2, -1, 8), (-3, -1, 9)],
    };
    let mut out: Vec<Tap> = fixed.iter().map(|&(dx, dy, bit)| Tap { dx, dy, bit }).collect();
    // the adaptive pixels: each pair of AT values with the bit the standard gives it
    let adaptive: &[u32] = match template {
        0 => &[4, 10, 11, 15],
        1 => &[3],
        2 => &[2],
        _ => &[4],
    };
    for (i, &bit) in adaptive.iter().enumerate() {
        out.push(Tap { dx: at[2 * i], dy: at[2 * i + 1], bit });
    }
    out
}

/// The context that the TPGDON flag uses, as the standard names it for each template (6.2.5.7, step 2).
const SLTP_CONTEXT: [usize; 4] = [0x9b25, 0x0795, 0x00e5, 0x0195];

/// The contexts a generic region needs: 2^16 for template 0 and 2^13, 2^10, 2^10 for the others.
pub fn generic_contexts(template: u32) -> Vec<u8> {
    vec![0u8; if template == 0 { 1 << 16 } else if template == 1 { 1 << 13 } else { 1 << 10 }]
}

/// A generic region decoded by the arithmetic coder (6.2.5.7). `cx` holds the contexts; pixels outside are white.
pub fn decode_generic_arith(dec: &mut ArithDecoder, cx: &mut [u8], width: usize, height: usize, template: u32, tpgdon: bool, at: &[i64], skip: Option<&[u8]>) -> Bitmap {
    let mut px = vec![0u8; width * height];
    let taps = generic_taps(template, at);
    // the taps' reach: pixels nearer than these to an edge are checked one by one, the rest are read straight
    let mut min_dx: i64 = 0;
    let mut max_dx: i64 = 0;
    let mut min_dy: i64 = 0;
    for t in &taps {
        min_dx = min_dx.min(t.dx);
        max_dx = max_dx.max(t.dx);
        min_dy = min_dy.min(t.dy);
    }
    let sltp = SLTP_CONTEXT[template as usize];
    let w = width as i64;
    let h = height as i64;
    let mut ltp: u8 = 0;
    for y in 0..height {
        if tpgdon {
            // a typical prediction bit: the row is a copy of the row above
            ltp ^= dec.read_bit(cx, sltp);
            if ltp == 1 {
                if y > 0 {
                    px.copy_within((y - 1) * width..y * width, y * width);
                }
                continue;
            }
        }
        let in_rows = y as i64 + min_dy >= 0;
        for x in 0..width {
            let xi = x as i64;
            let yi = y as i64;
            let mut c: usize = 0;
            if in_rows && xi >= -min_dx && xi < w - max_dx {
                let base = (y * width + x) as i64;
                for t in &taps {
                    let idx = base + t.dy * w + t.dx;
                    // past the end of the picture the read is undefined, which the TypeScript takes as set
                    let set = if idx < 0 || idx >= px.len() as i64 { true } else { px[idx as usize] != 0 };
                    if set {
                        c |= 1 << t.bit;
                    }
                }
            } else {
                for t in &taps {
                    let xx = xi + t.dx;
                    let yy = yi + t.dy;
                    if xx >= 0 && xx < w && yy >= 0 && yy < h && px[(yy * w + xx) as usize] != 0 {
                        c |= 1 << t.bit;
                    }
                }
            }
            // a skipped pixel (6.6.5.1, the halftone skip grid) is white and is not decoded
            if let Some(s) = skip {
                if s[y * width + x] != 0 {
                    continue;
                }
            }
            px[y * width + x] = dec.read_bit(cx, c);
        }
    }
    Bitmap { width, height, px }
}

/// Combines `src` into `dst` at (x0, y0) with a combination operator (7.4.7.5: 0 OR, 1 AND, 2 XOR, 3 XNOR, 4 REPLACE).
fn compose(dst: &mut Bitmap, src: &Bitmap, x0: f64, y0: f64, op: u32) {
    for y in 0..src.height {
        let dy = y0 + y as f64;
        if dy < 0.0 || dy >= dst.height as f64 {
            continue;
        }
        for x in 0..src.width {
            let dx = x0 + x as f64;
            if dx < 0.0 || dx >= dst.width as f64 {
                continue;
            }
            let s = src.px[y * src.width + x];
            let di = dy as usize * dst.width + dx as usize;
            let d = dst.px[di];
            dst.px[di] = match op {
                0 => d | s,
                1 => d & s,
                2 => d ^ s,
                3 => 1 - (d ^ s),
                _ => s,
            };
        }
    }
}

/// The packed rows (MSB first, each padded to a byte) to one pixel a byte; missing bytes read as 0.
fn unpack(bits: &[u8], width: usize, height: usize) -> Bitmap {
    let row_bytes = (width + 7) / 8;
    let mut px = vec![0u8; width * height];
    for y in 0..height {
        for x in 0..width {
            let b = bits.get(y * row_bytes + (x >> 3)).copied().unwrap_or(0) as u32;
            px[y * width + x] = ((b >> (7 - (x & 7))) & 1) as u8;
        }
    }
    Bitmap { width, height, px }
}

/// The packed rows of a page, a black pixel (1 in JBIG2) as a 0 bit, which is black for DeviceGray at one bit a sample.
fn pack(bm: &Bitmap) -> Vec<u8> {
    let row_bytes = (bm.width + 7) / 8;
    let mut out = vec![0xffu8; row_bytes * bm.height];
    for y in 0..bm.height {
        for x in 0..bm.width {
            if bm.px[y * bm.width + x] != 0 {
                out[y * row_bytes + (x >> 3)] &= !(0x80u8 >> (x & 7));
            }
        }
    }
    out
}

/// The part of a bitmap that is `width` by `height` from column `x0`.
fn crop_bitmap(bm: &Bitmap, x0: usize, width: usize, height: usize) -> Bitmap {
    let mut out = filled(width, height, 0);
    for y in 0..height {
        for x in 0..width {
            out.px[y * width + x] = bm.px.get(y * bm.width + x0 + x).copied().unwrap_or(0);
        }
    }
    out
}

/// The page's pixels under a box, as a bitmap of its own (pixels off the page are white).
fn crop_page(bm: &Bitmap, x0: i64, y0: i64, width: usize, height: usize) -> Bitmap {
    let mut out = filled(width, height, 0);
    for y in 0..height {
        let sy = y0 + y as i64;
        if sy < 0 || sy >= bm.height as i64 {
            continue;
        }
        for x in 0..width {
            let sx = x0 + x as i64;
            if sx >= 0 && sx < bm.width as i64 {
                out.px[y * width + x] = bm.px[sy as usize * bm.width + sx as usize];
            }
        }
    }
    out
}

/// A segment header (7.2) and where its data is.
struct Segment {
    number: u64,
    typ: u32,
    refs: Vec<u64>,
    page: u64,
    start: usize,
    end: usize,
}

fn find_end_marker(d: &[u8], from: usize, mmr: bool) -> Option<usize> {
    let mut i = from;
    while i + 6 <= d.len() {
        let hit = if mmr { d[i] == 0 && d[i + 1] == 0 } else { d[i] == 0xff && d[i + 1] == 0xac };
        if hit {
            return Some(i);
        }
        i += 1;
    }
    None
}

/// The rows of an unknown-length region: the four bytes after its end marker.
fn unknown_rows(d: &[u8], seg: &Segment) -> u64 {
    match find_end_marker(d, seg.start + 18, byte(d, seg.start + 17) & 1 == 1) {
        None => 0,
        Some(at) => u32_at(d, at + 2) as u64,
    }
}

/// The segment headers of a stream, in order, with each segment's data (readSegments in the TypeScript). The bool is
/// whether reading stopped at damage.
fn read_segments(d: &[u8]) -> (Vec<Segment>, bool) {
    let mut out: Vec<Segment> = Vec::new();
    let mut p: usize = 0;
    while p + 11 <= d.len() {
        let number = u32_at(d, p) as u64;
        let flags = byte(d, p + 4);
        let typ = flags & 0x3f;
        let page_size4 = flags & 0x40 != 0;
        let mut q = p + 5;
        let mut count = (byte(d, q) >> 5) as u64;
        if count == 7 {
            count = (u32_at(d, q) & 0x1fffffff) as u64;
            q += 4 + ((count + 1) as f64 / 8.0).ceil() as usize;
        } else {
            q += 1;
        }
        let ref_size = if number <= 256 { 1 } else if number <= 65536 { 2 } else { 4 };
        let mut refs: Vec<u64> = Vec::new();
        let mut ran_past = false;
        for _ in 0..count {
            // past the data the reads are damage, and the header is then stopped before its references are read
            if q + ref_size > d.len() {
                ran_past = true;
                break;
            }
            refs.push(match ref_size {
                1 => byte(d, q) as u64,
                2 => u16_at(d, q) as u64,
                _ => u32_at(d, q) as u64,
            });
            q += ref_size;
        }
        if ran_past || q + (if page_size4 { 4 } else { 1 }) + 4 > d.len() {
            return (out, true);
        }
        let page = if page_size4 { u32_at(d, q) as u64 } else { byte(d, q) as u64 };
        q += if page_size4 { 4 } else { 1 };
        let length = u32_at(d, q);
        q += 4;
        let start = q;
        let end;
        if length == 0xffffffff {
            // only an immediate generic region may end at a marker
            if typ != 38 || start + 18 > d.len() {
                return (out, true);
            }
            let marker = match find_end_marker(d, start + 18, byte(d, start + 17) & 1 == 1) {
                Some(m) => m,
                None => return (out, true),
            };
            end = marker + 6;
        } else {
            end = (start + length as usize).min(d.len());
        }
        out.push(Segment { number, typ, refs, page, start, end });
        p = end;
        if typ == 51 {
            break;
        }
    }
    (out, false)
}

/// A generic region's parameters from its data (7.4.6): the region info.
#[derive(Clone, Copy)]
struct RegionInfo {
    width: f64,
    height: f64,
    x: f64,
    y: f64,
    op: u32,
}

fn region_info(d: &[u8], p: usize) -> RegionInfo {
    RegionInfo {
        width: u32_at(d, p) as f64,
        height: u32_at(d, p + 4) as f64,
        x: u32_at(d, p + 8) as f64,
        y: u32_at(d, p + 12) as f64,
        op: byte(d, p + 16) & 7,
    }
}

/// A decoded region and where it goes.
struct Region {
    bitmap: Bitmap,
    x: f64,
    y: f64,
    op: u32,
}

/// The decoding state of one page: its bitmap, its defaults, and the dictionaries and intermediate regions decoded.
#[derive(Default)]
struct Page {
    bitmap: Option<Bitmap>,
    default_pixel: u32,
    page_number: Option<u64>,
    symbols: HashMap<u64, Vec<Rc<Bitmap>>>,
    intermediate: HashMap<u64, Rc<Bitmap>>,
    /// the generic and refinement contexts a symbol dictionary retained (flags bit 9), by its segment number
    retained: HashMap<u64, (Vec<u8>, Vec<u8>)>,
    tables: HashMap<u64, Rc<HuffTable>>,
    patterns: HashMap<u64, Vec<Rc<Bitmap>>>,
}

/// What a JBIG2 stream gave (Jbig2Detail in the TypeScript).
#[derive(Default)]
pub struct Detail {
    pub bits: Vec<u8>,
    pub seen: BTreeMap<u32, u64>,
    pub skipped: BTreeMap<u32, u64>,
    pub damaged: u64,
    pub decoded: u64,
    pub unknown_height: bool,
    pub end_of_stripes: u64,
    pub unknown_length_regions: u64,
}

/// The default refinement adaptive positions: (-1, -1) twice.
const REFINE_DEFAULT_AT: [i64; 4] = [-1, -1, -1, -1];

/// The contexts of a refinement region: 2^13 for template 0, 2^10 for template 1.
fn refinement_contexts(template: u32) -> Vec<u8> {
    vec![0u8; if template == 0 { 1 << 13 } else { 1 << 10 }]
}

/// Decodes a JBIG2 stream's segments into packed rows of the picture's size (jbig2Detail in the TypeScript).
pub fn jbig2_detail(data: &[u8], globals: Option<&[u8]>, width: f64, height: f64) -> Result<Detail, String> {
    if !(width >= 1.0 && height >= 1.0) {
        return Err("the JBIG2 picture has no size".to_string());
    }
    let (wu, hu) = check_size(width, height).map_err(err_text)?;
    let mut detail = Detail::default();
    let mut page = Page { bitmap: Some(filled(wu, hu, 0)), ..Page::default() };
    let streams: Vec<&[u8]> = match globals {
        Some(g) => vec![g, data],
        None => vec![data],
    };
    for stream in streams {
        let (segments, stopped) = read_segments(stream);
        for seg in &segments {
            *detail.seen.entry(seg.typ).or_insert(0) += 1;
            match decode_segment(stream, seg, &mut page, &mut detail, wu, hu) {
                Ok(()) => {}
                Err(JErr::Data(_)) => detail.damaged += 1,
                Err(JErr::Other(m)) => return Err(m),
            }
        }
        if stopped {
            detail.damaged += 1;
        }
    }
    detail.bits = pack(page.bitmap.as_ref().expect("a page bitmap"));
    if detail.decoded == 0 {
        return Err("the JBIG2 stream decodes to no segment".to_string());
    }
    Ok(detail)
}

fn err_text(e: JErr) -> String {
    match e {
        JErr::Data(m) | JErr::Other(m) => m,
    }
}

/// Decodes one segment into the page, the dictionaries or the intermediate regions. Segments not decoded are skipped.
fn decode_segment(d: &[u8], seg: &Segment, page: &mut Page, detail: &mut Detail, pw: usize, ph: usize) -> R<()> {
    match seg.typ {
        0 => symbol_dictionary(d, seg, page, detail),
        4 | 6 | 7 => {
            let r = text_region(d, seg, page)?;
            store(seg, r, page, detail);
            Ok(())
        }
        36 | 38 | 39 => {
            let r = generic_region(d, seg, detail)?;
            store(seg, r, page, detail);
            Ok(())
        }
        40 | 42 | 43 => {
            if let Some(r) = refinement_region(d, seg, page, detail)? {
                store(seg, r, page, detail);
            }
            Ok(())
        }
        48 => {
            // page information (7.4.8): the first page's default pixel; the bitmap keeps the picture's size
            if page.page_number.is_some() {
                return Ok(());
            }
            page.page_number = Some(seg.page);
            let flags = byte(d, seg.start + 16);
            page.default_pixel = (flags >> 2) & 1;
            if u32_at(d, seg.start + 4) == 0xffffffff {
                detail.unknown_height = true;
            }
            page.bitmap = Some(filled(pw, ph, page.default_pixel as u8));
            detail.decoded += 1;
            Ok(())
        }
        16 => pattern_dictionary(d, seg, page, detail),
        20 | 22 | 23 => {
            if let Some(r) = halftone_region(d, seg, page, detail)? {
                store(seg, r, page, detail);
            }
            Ok(())
        }
        49 | 51 => Ok(()),
        53 => {
            // a code table (B.2) for a Huffman-coded segment that refers to it
            let t = parse_custom_table(d, seg.start, seg.end)?;
            page.tables.insert(seg.number, Rc::new(t));
            Ok(())
        }
        50 => {
            detail.end_of_stripes += 1;
            Ok(())
        }
        52 | 62 => Ok(()),
        _ => {
            *detail.skipped.entry(seg.typ).or_insert(0) += 1;
            Ok(())
        }
    }
}

/// A decoded region is combined onto the page when it is immediate, and kept as an intermediate result when it is not
/// (types 4, 20, 36 and 40).
fn store(seg: &Segment, r: Region, page: &mut Page, detail: &mut Detail) {
    if seg.typ == 4 || seg.typ == 20 || seg.typ == 36 || seg.typ == 40 {
        page.intermediate.insert(seg.number, Rc::new(r.bitmap));
    } else if let Some(bm) = page.bitmap.as_mut() {
        compose(bm, &r.bitmap, r.x, r.y, r.op);
    }
    detail.decoded += 1;
}

/// The adaptive pixels of a generic region or a symbol dictionary (their count depends on the template).
fn adaptive_pixels(d: &[u8], p: usize, template: u32) -> Vec<i64> {
    let n = if template == 0 { 8 } else { 2 };
    (0..n).map(|i| sbyte(d, p + i)).collect()
}

/// A generic region (7.4.6), decoded by the arithmetic coder or by MMR.
fn generic_region(d: &[u8], seg: &Segment, detail: &mut Detail) -> R<Region> {
    let p = seg.start;
    let info = region_info(d, p);
    let mut height = info.height;
    if height == 4294967295.0 {
        height = unknown_rows(d, seg) as f64;
        detail.unknown_length_regions += 1;
    }
    let flags = byte(d, p + 17);
    let mmr = flags & 1 == 1;
    let template = (flags >> 1) & 3;
    let tpgdon = (flags >> 3) & 1 == 1;
    // MMR regions have no adaptive pixels; the arithmetic data starts after the template's AT bytes
    let at = if mmr { vec![] } else { adaptive_pixels(d, p + 18, template) };
    let data_start = p + 18 + if mmr { 0 } else if template == 0 { 8 } else { 2 };
    let (wu, hu) = check_size(info.width, height)?;
    let bitmap = if mmr {
        let bits = mmr_decode(sub(d, data_start, seg.end), info.width, height)?;
        unpack(&bits, wu, hu)
    } else {
        let mut cx = generic_contexts(template);
        let mut dec = ArithDecoder::new(d, data_start, seg.end);
        decode_generic_arith(&mut dec, &mut cx, wu, hu, template, tpgdon, &at, None)
    };
    Ok(Region { bitmap, x: info.x, y: info.y, op: info.op })
}

/// The MMR (T.6) data of a bitmap of `width` by `height`, through pdfFax.ts's routing: the packed rows.
fn mmr_decode(data: &[u8], width: f64, height: f64) -> R<Vec<u8>> {
    let obj = Obj::new()
        .set("K", -1.0)
        .set("Columns", width)
        .set("Rows", height)
        .set("EncodedByteAlign", false)
        .set("EndOfBlock", true)
        .set("BlackIs1", true);
    let parms_value = fax::fax_parms(&Value::Obj(obj.0), &Value::Null).map_err(JErr::Other)?;
    let parms = fax::parms_of(&parms_value).map_err(JErr::Other)?;
    let decoded = fax::decode(data, &parms).map_err(JErr::Other)?;
    Ok(decoded.bits)
}

/// A generic refinement region (7.4.7): the reference is an intermediate region the segment names, or the page under it.
fn refinement_region(d: &[u8], seg: &Segment, page: &mut Page, detail: &mut Detail) -> R<Option<Region>> {
    let p = seg.start;
    let info = region_info(d, p);
    let flags = byte(d, p + 17);
    let template = flags & 1;
    let tpgron = (flags >> 1) & 1 == 1;
    let at: [i64; 4] = if template == 0 { [sbyte(d, p + 18), sbyte(d, p + 19), sbyte(d, p + 20), sbyte(d, p + 21)] } else { REFINE_DEFAULT_AT };
    let data_start = p + 18 + if template == 0 { 4 } else { 0 };
    let (wu, hu) = check_size(info.width, info.height)?;
    let reference: Rc<Bitmap> = match seg.refs.iter().find_map(|r| page.intermediate.get(r).cloned()) {
        Some(r) => r,
        None => Rc::new(crop_page(page.bitmap.as_ref().expect("a page bitmap"), info.x as i64, info.y as i64, wu, hu)),
    };
    if tpgron {
        // the typical prediction (TPGRON) decodes different pixels from poppler's, so the region is left out
        *detail.skipped.entry(seg.typ).or_insert(0) += 1;
        return Ok(None);
    }
    let mut dec = ArithDecoder::new(d, data_start, seg.end);
    let mut cx = refinement_contexts(template);
    let bitmap = decode_refinement_arith(&mut dec, &mut cx, wu, hu, template, &reference, 0, 0, false, &at);
    Ok(Some(Region { bitmap, x: info.x, y: info.y, op: info.op }))
}

/// The pixel of a bitmap at (x, y), or 0 off the bitmap.
fn px_at(bm: &[u8], w: usize, h: usize, x: i64, y: i64) -> u32 {
    if x >= 0 && x < w as i64 && y >= 0 && y < h as i64 {
        bm[y as usize * w + x as usize] as u32
    } else {
        0
    }
}

/// A generic refinement region (T.88 6.3.5.6): coded against a reference bitmap at an offset (dx, dy).
pub fn decode_refinement_arith(dec: &mut ArithDecoder, cx: &mut [u8], width: usize, height: usize, template: u32, reference: &Bitmap, dx: i64, dy: i64, tpgron: bool, at: &[i64; 4]) -> Bitmap {
    let mut px = vec![0u8; width * height];
    let rw = reference.width;
    let rh = reference.height;
    let r = |x: i64, y: i64| -> u32 { px_at(&reference.px, rw, rh, x, y) };
    let sltp = if template == 0 { 0x0100 } else { 0x0040 };
    let mut ltp: u8 = 0;
    for y in 0..height {
        if tpgron {
            ltp ^= dec.read_bit(cx, sltp);
        }
        for x in 0..width {
            let xi = x as i64;
            let yi = y as i64;
            let rx = xi - dx;
            let ry = yi - dy;
            if ltp == 1 {
                // typical prediction: a uniform 3 by 3 reference neighbourhood gives the pixel, with no decision coded
                let v = r(rx, ry);
                let mut uniform = true;
                for j in -1..=1 {
                    for i in -1..=1 {
                        if r(rx + i, ry + j) != v {
                            uniform = false;
                        }
                    }
                }
                if uniform {
                    px[y * width + x] = v as u8;
                    continue;
                }
            }
            let c = |xx: i64, yy: i64| -> u32 { px_at(&px, width, height, xx, yy) };
            let context: u32 = if template == 0 {
                c(xi - 1, yi)
                    | (c(xi + 1, yi - 1) << 1)
                    | (c(xi, yi - 1) << 2)
                    | (c(xi + at[0], yi + at[1]) << 3)
                    | (r(rx + 1, ry + 1) << 4)
                    | (r(rx, ry + 1) << 5)
                    | (r(rx - 1, ry + 1) << 6)
                    | (r(rx + 1, ry) << 7)
                    | (r(rx, ry) << 8)
                    | (r(rx - 1, ry) << 9)
                    | (r(rx + 1, ry - 1) << 10)
                    | (r(rx, ry - 1) << 11)
                    | (r(rx + at[2], ry + at[3]) << 12)
            } else {
                c(xi - 1, yi)
                    | (c(xi + 1, yi - 1) << 1)
                    | (c(xi, yi - 1) << 2)
                    | (c(xi - 1, yi - 1) << 3)
                    | (r(rx + 1, ry + 1) << 4)
                    | (r(rx, ry + 1) << 5)
                    | (r(rx + 1, ry) << 6)
                    | (r(rx, ry) << 7)
                    | (r(rx - 1, ry) << 8)
                    | (r(rx, ry - 1) << 9)
            };
            px[y * width + x] = dec.read_bit(cx, context as usize);
        }
    }
    Bitmap { width, height, px }
}

/// A symbol dictionary (7.4.2): arithmetic or Huffman coded. Its exported symbols are kept for the text regions.
fn symbol_dictionary(d: &[u8], seg: &Segment, page: &mut Page, detail: &mut Detail) -> R<()> {
    let p = seg.start;
    let flags = u16_at(d, p);
    let huff = flags & 1 == 1;
    let refagg = (flags >> 1) & 1 == 1;
    let template = (flags >> 10) & 3;
    let rtemplate = (flags >> 12) & 1;
    if huff && refagg {
        // aggregate symbols in a Huffman dictionary use the Huffman form of the refinement data, not decoded yet
        *detail.skipped.entry(seg.typ).or_insert(0) += 1;
        return Ok(());
    }
    if huff {
        return symbol_dictionary_huff(d, seg, page, detail, flags);
    }
    let mut q = p + 2;
    let at = adaptive_pixels(d, q, template);
    q += if template == 0 { 8 } else { 2 };
    let rat: [i64; 4] = if refagg && rtemplate == 0 { [sbyte(d, q), sbyte(d, q + 1), sbyte(d, q + 2), sbyte(d, q + 3)] } else { REFINE_DEFAULT_AT };
    if refagg && rtemplate == 0 {
        q += 4;
    }
    let num_new = u32_at(d, q + 4) as usize;
    q += 8;
    if num_new > 1_000_000 {
        return data_err("a symbol dictionary has too many symbols");
    }
    // the input symbols are the exported symbols of the dictionaries it refers to, in order
    let input = input_symbols(seg, page);
    let mut dec = ArithDecoder::new(d, q, seg.end);
    let mut ints = Ints::default();
    // flags bit 8 reuses the contexts the last referred dictionary retained (bit 9); otherwise they start afresh
    let reused = if (flags >> 8) & 1 == 1 { seg.refs.iter().rev().find_map(|r| page.retained.get(r).cloned()) } else { None };
    // a copy, so this dictionary's changes do not reach the ones it reuses from
    let mut cx = match &reused {
        Some((gb, _)) => gb.clone(),
        None => generic_contexts(template),
    };
    let mut gr_cx = match &reused {
        Some((_, gr)) => gr.clone(),
        None => refinement_contexts(rtemplate),
    };
    let sym_code_len = ceil_log2(input.len() + num_new);
    let body = sd_arith_body(&mut dec, &mut ints, &mut cx, &mut gr_cx, template, rtemplate, &at, &rat, refagg, num_new, &input, sym_code_len);
    if (flags >> 9) & 1 == 1 {
        page.retained.insert(seg.number, (cx, gr_cx));
    }
    let exported = body?;
    page.symbols.insert(seg.number, exported);
    detail.decoded += 1;
    Ok(())
}

/// The exported symbols of the dictionaries a segment refers to, in order.
fn input_symbols(seg: &Segment, page: &Page) -> Vec<Rc<Bitmap>> {
    let mut input: Vec<Rc<Bitmap>> = Vec::new();
    for r in &seg.refs {
        if let Some(syms) = page.symbols.get(r) {
            input.extend(syms.iter().cloned());
        }
    }
    input
}

/// The arithmetic symbol dictionary's height classes, symbols, aggregates and export runs (6.5.5).
#[allow(clippy::too_many_arguments)]
fn sd_arith_body(
    dec: &mut ArithDecoder,
    ints: &mut Ints,
    cx: &mut [u8],
    gr_cx: &mut [u8],
    template: u32,
    rtemplate: u32,
    at: &[i64],
    rat: &[i64; 4],
    refagg: bool,
    num_new: usize,
    input: &[Rc<Bitmap>],
    sym_code_len: u32,
) -> R<Vec<Rc<Bitmap>>> {
    let mut created: Vec<Rc<Bitmap>> = Vec::new();
    let mut height: f64 = 0.0;
    while created.len() < num_new {
        let dh = match ints.int(dec, "IADH") {
            Some(v) => v,
            None => return data_err("a symbol dictionary's height class is out of band"),
        };
        height += dh as f64;
        let mut width: f64 = 0.0;
        loop {
            let dw = match ints.int(dec, "IADW") {
                Some(v) => v,
                None => break,
            };
            if created.len() >= num_new {
                return data_err("a symbol dictionary has more symbols than it says");
            }
            width += dw as f64;
            let (wu, hu) = check_size(width, height)?;
            if !refagg {
                created.push(Rc::new(decode_generic_arith(dec, cx, wu, hu, template, false, at, None)));
                continue;
            }
            let n_inst = match ints.int(dec, "IAAI") {
                Some(v) => v,
                None => return data_err("a symbol dictionary's aggregate count is out of band"),
            };
            if n_inst == 1 {
                let id = ints.id(dec, sym_code_len);
                let rdx = ints.int(dec, "IARDX");
                let rdy = ints.int(dec, "IARDY");
                let total = input.len() + created.len();
                let (rdx, rdy) = match (rdx, rdy) {
                    (Some(a), Some(b)) if (id as usize) < total && id >= 0 => (a, b),
                    _ => return data_err("a refined symbol names a symbol that is not there"),
                };
                let id = id as usize;
                let reference = if id < input.len() { input[id].clone() } else { created[id - input.len()].clone() };
                let bm = decode_refinement_arith(dec, gr_cx, wu, hu, rtemplate, &reference, rdx, rdy, false, rat);
                created.push(Rc::new(bm));
            } else {
                let mut all: Vec<Rc<Bitmap>> = input.to_vec();
                all.extend(created.iter().cloned());
                let params = TextParams {
                    strips: 1,
                    ref_corner: 1,
                    transposed: false,
                    combop: 0,
                    ds_offset: 0,
                    num_inst: n_inst as f64,
                    sym_code_len,
                    refine: true,
                };
                let mut region = filled(wu, hu, 0);
                let mut src = ArithSource { ints: &mut *ints, dec: &mut *dec, gr: &mut *gr_cx, rtemplate, rat: *rat, sym_code_len };
                decode_text(&mut src, &mut region, &all, &params)?;
                created.push(Rc::new(region));
            }
        }
    }
    // which symbols are exported: runs of not exported and exported, alternating from not exported (6.5.10)
    let mut all: Vec<Rc<Bitmap>> = input.to_vec();
    all.extend(created.iter().cloned());
    let mut exported: Vec<Rc<Bitmap>> = Vec::new();
    let mut i: usize = 0;
    let mut cur = 0;
    while i < all.len() {
        let run = match ints.int(dec, "IAEX") {
            Some(v) if v >= 0 => v,
            _ => return data_err("a symbol dictionary's export runs are damaged"),
        };
        let mut k: i64 = 0;
        while k < run && i < all.len() {
            if cur == 1 {
                exported.push(all[i].clone());
            }
            k += 1;
            i += 1;
        }
        cur = 1 - cur;
    }
    Ok(exported)
}

/// The ceiling of log2 of n, as the symbol ID length in bits.
fn ceil_log2(n: usize) -> u32 {
    let mut len = 0;
    while (1usize << len) < n {
        len += 1;
    }
    len
}

/// A pattern dictionary (7.4.4): the patterns are the cells of one collective bitmap, MMR- or arithmetic-coded.
fn pattern_dictionary(d: &[u8], seg: &Segment, page: &mut Page, detail: &mut Detail) -> R<()> {
    let p = seg.start;
    let flags = byte(d, p);
    let mmr = flags & 1 == 1;
    let template = (flags >> 1) & 3;
    // a byte past the data is undefined in the TypeScript, which is NaN in the arithmetic below
    let pw = d.get(p + 1).map_or(f64::NAN, |&b| b as f64);
    let ph = d.get(p + 2).map_or(f64::NAN, |&b| b as f64);
    let gray_max = u32_at(d, p + 3) as f64;
    if pw == 0.0 || ph == 0.0 {
        return data_err("a pattern dictionary has no size");
    }
    if gray_max > 65535.0 {
        return data_err("a pattern dictionary has too many patterns");
    }
    let n = gray_max + 1.0;
    let width = n * pw;
    let (wu, hu) = check_size(width, ph)?;
    let start = p + 7;
    let coll = if mmr {
        let bits = mmr_decode(sub(d, start, seg.end), width, ph)?;
        unpack(&bits, wu, hu)
    } else {
        // the adaptive pixel A1 is one pattern to the left; the other template's pixels are as in a generic region
        let at: Vec<i64> = if template == 0 { vec![-(pw as i64), 0, -3, -1, 2, -2, -2, -2] } else { vec![-(pw as i64), 0] };
        let mut cx = generic_contexts(template);
        let mut dec = ArithDecoder::new(d, start, seg.end);
        decode_generic_arith(&mut dec, &mut cx, wu, hu, template, false, &at, None)
    };
    let pats: Vec<Rc<Bitmap>> = (0..n as usize).map(|i| Rc::new(crop_bitmap(&coll, i * pw as usize, pw as usize, ph as usize))).collect();
    page.patterns.insert(seg.number, pats);
    detail.decoded += 1;
    Ok(())
}

/// A halftone region (7.4.5, decoded as 6.6.5). MMR-coded halftones are not decoded yet, and are skipped.
fn halftone_region(d: &[u8], seg: &Segment, page: &mut Page, detail: &mut Detail) -> R<Option<Region>> {
    let p = seg.start;
    let info = region_info(d, p);
    let flags = byte(d, p + 17);
    let mmr = flags & 1 == 1;
    let template = (flags >> 1) & 3;
    let enable_skip = (flags >> 3) & 1 == 1;
    let combop = (flags >> 4) & 7;
    let def_pixel = (flags >> 7) & 1;
    let gw = u32_at(d, p + 18) as f64;
    let gh = u32_at(d, p + 22) as f64;
    let gx = u32_at(d, p + 26) as i32;
    let gy = u32_at(d, p + 30) as i32;
    let rx = u16_at(d, p + 34) as i64;
    let ry = u16_at(d, p + 36) as i64;
    let dict: Vec<Rc<Bitmap>> = match seg.refs.iter().find_map(|r| page.patterns.get(r).cloned()) {
        Some(v) => v,
        None => return data_err("a halftone region refers to no pattern dictionary"),
    };
    if dict.is_empty() {
        return data_err("a halftone region refers to no pattern dictionary");
    }
    if mmr {
        *detail.skipped.entry(seg.typ).or_insert(0) += 1;
        return Ok(None);
    }
    let (gwu, ghu) = check_size(gw, gh)?;
    let pw = dict[0].width as i64;
    let ph = dict[0].height as i64;
    let (wu, hu) = check_size(info.width, info.height)?;
    let mut region = filled(wu, hu, def_pixel as u8);
    // the grid cell's position (6.6.5.2): the 32-bit sums of JavaScript's shifts
    let cell = |mg: i64, ng: i64| -> (i64, i64) {
        let x = ((gx as i64 + mg * ry + ng * rx) as i32) >> 8;
        let y = ((gy as i64 + mg * rx - ng * ry) as i32) >> 8;
        (x as i64, y as i64)
    };
    // the cells that fall wholly outside the region are skipped when the flag says so (6.6.5.1)
    let mut skip: Option<Vec<u8>> = None;
    if enable_skip {
        let mut s = vec![0u8; gwu * ghu];
        for mg in 0..ghu as i64 {
            for ng in 0..gwu as i64 {
                let (x, y) = cell(mg, ng);
                if x + pw <= 0 || x >= wu as i64 || y + ph <= 0 || y >= hu as i64 {
                    s[mg as usize * gwu + ng as usize] = 1;
                }
            }
        }
        skip = Some(s);
    }
    let hbpp = ceil_log2(dict.len()) as usize;
    let mut dec = ArithDecoder::new(d, p + 38, seg.end);
    let mut cx = generic_contexts(template);
    let at: Vec<i64> = match template {
        0 => vec![3, -1, -3, -1, 2, -2, -2, -2],
        1 => vec![3, -1],
        _ => vec![2, -1],
    };
    let mut planes: Vec<Vec<u8>> = vec![Vec::new(); hbpp];
    for j in (0..hbpp).rev() {
        planes[j] = decode_generic_arith(&mut dec, &mut cx, gwu, ghu, template, false, &at, skip.as_deref()).px;
    }
    // Gray decoding: each plane is XORed with the plane above it, from the top down (C.5)
    if hbpp >= 2 {
        for j in (0..=hbpp - 2).rev() {
            let (lo, hi) = planes.split_at_mut(j + 1);
            let here = &mut lo[j];
            let above = &hi[0];
            for (h, a) in here.iter_mut().zip(above.iter()) {
                *h ^= *a;
            }
        }
    }
    let mut grey = vec![0u32; gwu * ghu];
    for (j, plane) in planes.iter().enumerate() {
        for (i, g) in grey.iter_mut().enumerate() {
            *g |= (plane[i] as u32) << j;
        }
    }
    for mg in 0..ghu {
        for ng in 0..gwu {
            let (x, y) = cell(mg as i64, ng as i64);
            let v = (grey[mg * gwu + ng] as usize).min(dict.len() - 1);
            compose(&mut region, &dict[v], x as f64, y as f64, combop);
        }
    }
    Ok(Some(Region { bitmap: region, x: info.x, y: info.y, op: info.op }))
}

/// The user code tables a segment refers to, in the order it refers to them.
struct UserTables {
    tables: Vec<Rc<HuffTable>>,
    next: usize,
}

impl UserTables {
    fn of(seg: &Segment, page: &Page) -> UserTables {
        let tables = seg.refs.iter().filter_map(|r| page.tables.get(r).cloned()).collect();
        UserTables { tables, next: 0 }
    }

    fn take(&mut self) -> R<Rc<HuffTable>> {
        let t = self.tables.get(self.next).cloned();
        self.next += 1;
        match t {
            Some(t) => Ok(t),
            None => data_err("a Huffman-coded segment asks for a code table that it does not refer to"),
        }
    }
}

/// The table a selector picks: one of the standard tables in `std` (selectors 0 up), or the next user table for the
/// selector `user_sel`.
fn pick_table(sel: u32, std: &[u32], user_sel: u32, user: &mut UserTables) -> R<Rc<HuffTable>> {
    if (sel as usize) < std.len() {
        return Ok(Rc::new(standard_table(std[sel as usize])?));
    }
    if sel == user_sel {
        return user.take();
    }
    data_err(format!("a Huffman table selector of {} is not allowed", sel))
}

/// A symbol dictionary with Huffman coding (6.5.5 and 6.5.9, no aggregates): one collective bitmap per height class.
fn symbol_dictionary_huff(d: &[u8], seg: &Segment, page: &mut Page, detail: &mut Detail, flags: u32) -> R<()> {
    let mut user = UserTables::of(seg, page);
    // the user tables are taken in this order: height classes, widths, collective bitmap sizes
    let dh_t = pick_table((flags >> 2) & 3, &[4, 5], 3, &mut user)?;
    let dw_t = pick_table((flags >> 4) & 3, &[2, 3], 3, &mut user)?;
    let bm_t = pick_table((flags >> 6) & 1, &[1], 1, &mut user)?;
    // no AT bytes in Huffman mode; the symbol counts follow the flags
    let q = seg.start + 2;
    let num_new = u32_at(d, q + 4) as usize;
    if num_new > 1_000_000 {
        return data_err("a symbol dictionary has too many symbols");
    }
    let input = input_symbols(seg, page);
    let mut r = BitReader::new(d, q + 8, seg.end);
    let mut created: Vec<Rc<Bitmap>> = Vec::new();
    let mut height: f64 = 0.0;
    while created.len() < num_new {
        let dh = match dh_t.decode(&mut r)? {
            Some(v) => v,
            None => return data_err("a Huffman symbol dictionary's height class is out of band"),
        };
        height += dh;
        let (_, hu) = check_size(0.0, height)?;
        let mut widths: Vec<f64> = Vec::new();
        let mut width: f64 = 0.0;
        loop {
            let dw = match dw_t.decode(&mut r)? {
                Some(v) => v,
                None => break,
            };
            if created.len() + widths.len() >= num_new {
                return data_err("a symbol dictionary has more symbols than it says");
            }
            width += dw;
            check_size(width, height)?;
            widths.push(width);
        }
        let total: f64 = widths.iter().fold(0.0, |a, b| a + b);
        check_size(total, height)?;
        let bm_size = match bm_t.decode(&mut r)? {
            Some(v) if v >= 0.0 => v as usize,
            _ => return data_err("a Huffman symbol dictionary's collective bitmap size is damaged"),
        };
        r.align();
        let coll = collective_bitmap(d, &mut r, seg.end, total, height, bm_size)?;
        let mut x0 = 0usize;
        for w in widths {
            let wu = w as usize;
            created.push(Rc::new(crop_bitmap(&coll, x0, wu, hu)));
            x0 += wu;
        }
    }
    // the exported symbols, as in the arithmetic form: runs of not exported and exported, from not exported, in table B.1
    let b1 = standard_table(1)?;
    let mut all: Vec<Rc<Bitmap>> = input;
    all.extend(created.iter().cloned());
    let mut exported: Vec<Rc<Bitmap>> = Vec::new();
    let mut i: usize = 0;
    let mut cur = 0;
    while i < all.len() {
        let run = match b1.decode(&mut r)? {
            Some(v) if v >= 0.0 => v,
            _ => return data_err("a symbol dictionary's export runs are damaged"),
        };
        let mut k: f64 = 0.0;
        while k < run && i < all.len() {
            if cur == 1 {
                exported.push(all[i].clone());
            }
            k += 1.0;
            i += 1;
        }
        cur = 1 - cur;
    }
    page.symbols.insert(seg.number, exported);
    detail.decoded += 1;
    Ok(())
}

/// The collective bitmap of a height class (6.5.9): `size` bytes of MMR data, or, when `size` is 0, rows padded to a
/// byte each. Leaves the reader after its data.
fn collective_bitmap(d: &[u8], r: &mut BitReader, seg_end: usize, width: f64, height: f64, size: usize) -> R<Bitmap> {
    let start = r.byte_pos();
    if width == 0.0 || height == 0.0 {
        r.seek_byte(start + size);
        return Ok(filled(width as usize, height as usize, 0));
    }
    let (wu, hu) = (width as usize, height as usize);
    if size == 0 {
        let row_bytes = (wu + 7) / 8;
        if start + row_bytes * hu > seg_end {
            return data_err("an uncompressed collective bitmap is cut short");
        }
        let bits = sub(d, start, start + row_bytes * hu);
        r.seek_byte(start + bits.len());
        return Ok(unpack(bits, wu, hu));
    }
    let end = start + size;
    if end > seg_end {
        return data_err("a collective bitmap runs past its segment");
    }
    let bits = mmr_decode(sub(d, start, end), width, height)?;
    r.seek_byte(end);
    Ok(unpack(&bits, wu, hu))
}

/// A text region's parameters (7.4.3).
#[derive(Clone, Copy)]
struct TextParams {
    strips: u32,
    ref_corner: u32,
    transposed: bool,
    combop: u32,
    ds_offset: i64,
    num_inst: f64,
    sym_code_len: u32,
    refine: bool,
}

/// Where a text region's values come from: the integer decoders of the arithmetic form, or the Huffman tables.
trait TextSource {
    /// a strip's T value (the first one is the strip's start, the rest are deltas)
    fn dt(&mut self) -> R<Option<f64>>;
    /// a first-symbol delta
    fn dfs(&mut self) -> R<Option<f64>>;
    /// the T offset inside a strip of `strips` strips
    fn cur_t(&mut self, strips: u32) -> R<f64>;
    /// a symbol ID
    fn id(&mut self) -> R<i64>;
    /// the refinement flag of an instance
    fn ri(&mut self) -> R<i64>;
    /// the four refinement offsets: width change, height change, x offset and y offset
    fn refine_offsets(&mut self) -> R<[f64; 4]>;
    /// the refined symbol, from the symbol and the offsets just read
    fn refine(&mut self, sym: &Bitmap, offs: [f64; 4]) -> R<Bitmap>;
    /// a delta between symbols, or None at the end of a strip
    fn ids(&mut self) -> R<Option<f64>>;
}

/// The arithmetic form's values: the integer decoders and the arithmetic refinement contexts.
struct ArithSource<'s, 'a> {
    ints: &'s mut Ints,
    dec: &'s mut ArithDecoder<'a>,
    gr: &'s mut [u8],
    rtemplate: u32,
    rat: [i64; 4],
    sym_code_len: u32,
}

impl TextSource for ArithSource<'_, '_> {
    fn dt(&mut self) -> R<Option<f64>> {
        Ok(self.ints.int(self.dec, "IADT").map(|v| v as f64))
    }
    fn dfs(&mut self) -> R<Option<f64>> {
        Ok(self.ints.int(self.dec, "IAFS").map(|v| v as f64))
    }
    fn cur_t(&mut self, _strips: u32) -> R<f64> {
        Ok(self.ints.int(self.dec, "IAIT").unwrap_or(0) as f64)
    }
    fn id(&mut self) -> R<i64> {
        Ok(self.ints.id(self.dec, self.sym_code_len))
    }
    fn ri(&mut self) -> R<i64> {
        Ok(self.ints.int(self.dec, "IARI").unwrap_or(0))
    }
    fn refine_offsets(&mut self) -> R<[f64; 4]> {
        let rdw = self.ints.int(self.dec, "IARDW");
        let rdh = self.ints.int(self.dec, "IARDH");
        let rdx = self.ints.int(self.dec, "IARDX");
        let rdy = self.ints.int(self.dec, "IARDY");
        match (rdw, rdh, rdx, rdy) {
            (Some(a), Some(b), Some(c), Some(e)) => Ok([a as f64, b as f64, c as f64, e as f64]),
            _ => data_err("a refined instance's offsets are out of band"),
        }
    }
    fn refine(&mut self, sym: &Bitmap, offs: [f64; 4]) -> R<Bitmap> {
        let [rdw, rdh, rdx, rdy] = offs;
        let wo = sym.width as f64 + rdw;
        let ho = sym.height as f64 + rdh;
        let (wu, hu) = check_size(wo, ho)?;
        // the reference lies half the size change in from the symbol's corner (6.4.11.3)
        let dx = (to_i32(rdw) >> 1) as i64 + rdx as i64;
        let dy = (to_i32(rdh) >> 1) as i64 + rdy as i64;
        Ok(decode_refinement_arith(self.dec, self.gr, wu, hu, self.rtemplate, sym, dx, dy, false, &self.rat))
    }
    fn ids(&mut self) -> R<Option<f64>> {
        Ok(self.ints.int(self.dec, "IADS").map(|v| v as f64))
    }
}

fn to_i32(x: f64) -> i32 {
    (x as i64) as i32
}

/// The Huffman form's values, read in the order of the instances (huffTextSource in the TypeScript).
struct HuffSource<'a> {
    d: &'a [u8],
    seg_end: usize,
    r: BitReader<'a>,
    fs: Rc<HuffTable>,
    ds: Rc<HuffTable>,
    dt: Rc<HuffTable>,
    rdw: Rc<HuffTable>,
    rdh: Rc<HuffTable>,
    rdx: Rc<HuffTable>,
    rdy: Rc<HuffTable>,
    rsize: Rc<HuffTable>,
    id_table: HuffTable,
    gr: Vec<u8>,
    rtemplate: u32,
    rat: [i64; 4],
}

fn need(v: Option<f64>, what: &str) -> R<f64> {
    match v {
        Some(x) => Ok(x),
        None => data_err(format!("a Huffman text region's {what} is out of band")),
    }
}

impl TextSource for HuffSource<'_> {
    fn dt(&mut self) -> R<Option<f64>> {
        self.dt.decode(&mut self.r)
    }
    fn dfs(&mut self) -> R<Option<f64>> {
        self.fs.decode(&mut self.r)
    }
    fn cur_t(&mut self, strips: u32) -> R<f64> {
        self.r.bits((strips as f64).log2().round() as u32)
    }
    fn id(&mut self) -> R<i64> {
        let v = self.id_table.decode(&mut self.r)?;
        Ok(need(v, "symbol ID")? as i64)
    }
    fn ri(&mut self) -> R<i64> {
        Ok(self.r.bits(1)? as i64)
    }
    fn refine_offsets(&mut self) -> R<[f64; 4]> {
        let a = self.rdw.decode(&mut self.r)?;
        let a = need(a, "width change")?;
        let b = self.rdh.decode(&mut self.r)?;
        let b = need(b, "height change")?;
        let c = self.rdx.decode(&mut self.r)?;
        let c = need(c, "x offset")?;
        let e = self.rdy.decode(&mut self.r)?;
        let e = need(e, "y offset")?;
        Ok([a, b, c, e])
    }
    fn refine(&mut self, sym: &Bitmap, offs: [f64; 4]) -> R<Bitmap> {
        let [rdw, rdh, rdx, rdy] = offs;
        let size_v = self.rsize.decode(&mut self.r)?;
        let size = need(size_v, "refinement size")? as i64;
        self.r.align();
        let start = self.r.byte_pos();
        if size < 0 || start as i64 + size > self.seg_end as i64 {
            return data_err("a refinement's data runs past its segment");
        }
        let size = size as usize;
        let wo = sym.width as f64 + rdw;
        let ho = sym.height as f64 + rdh;
        let (wu, hu) = check_size(wo, ho)?;
        let dx = (to_i32(rdw) >> 1) as i64 + rdx as i64;
        let dy = (to_i32(rdh) >> 1) as i64 + rdy as i64;
        let mut dec = ArithDecoder::new(self.d, start, start + size);
        let out = decode_refinement_arith(&mut dec, &mut self.gr, wu, hu, self.rtemplate, sym, dx, dy, false, &self.rat);
        self.r.seek_byte(start + size);
        Ok(out)
    }
    fn ids(&mut self) -> R<Option<f64>> {
        self.ds.decode(&mut self.r)
    }
}

/// The strips and instances of a text region (6.4.5), placed into `region`.
fn decode_text<S: TextSource>(src: &mut S, region: &mut Bitmap, syms: &[Rc<Bitmap>], t: &TextParams) -> R<()> {
    // reference corners: 0 bottom-left, 1 top-left, 2 bottom-right, 3 top-right (7.4.3.1.1)
    let right = t.ref_corner == 2 || t.ref_corner == 3;
    let bottom = t.ref_corner == 0 || t.ref_corner == 2;
    let first = match src.dt()? {
        Some(v) => v,
        None => return data_err("a text region's first strip is out of band"),
    };
    let strips = t.strips as f64;
    let mut strip_t = -first * strips;
    let mut first_s: f64 = 0.0;
    let mut n: f64 = 0.0;
    let mut guard: f64 = 0.0;
    while n < t.num_inst {
        guard += 1.0;
        if guard > t.num_inst + 1000.0 {
            return data_err("a text region's strips do not end");
        }
        let dt = match src.dt()? {
            Some(v) => v,
            None => return data_err("a text region's strip delta is out of band"),
        };
        strip_t += dt * strips;
        let dfs = match src.dfs()? {
            Some(v) => v,
            None => return data_err("a text region's first symbol is out of band"),
        };
        first_s += dfs;
        let mut cur_s = first_s;
        loop {
            let cur_t = if t.strips == 1 { 0.0 } else { src.cur_t(t.strips)? };
            let tv = strip_t + cur_t;
            let id = src.id()?;
            if id < 0 || id as usize >= syms.len() {
                return data_err("a text region names a symbol that is not there");
            }
            let idx = id as usize;
            let mut refined: Option<Bitmap> = None;
            if t.refine && src.ri()? != 0 {
                let offs = src.refine_offsets()?;
                refined = Some(src.refine(&syms[idx], offs)?);
            }
            let s: &Bitmap = match &refined {
                Some(b) => b,
                None => &syms[idx],
            };
            let wi = s.width as f64;
            let hi = s.height as f64;
            if !t.transposed && right {
                cur_s += wi - 1.0;
            }
            if t.transposed && bottom {
                cur_s += hi - 1.0;
            }
            let sc = cur_s;
            let (x, y) = if t.transposed { (tv, sc) } else { (sc, tv) };
            let left = if right { x - wi + 1.0 } else { x };
            let top = if bottom { y - hi + 1.0 } else { y };
            compose(region, s, left, top, t.combop);
            if !t.transposed && !right {
                cur_s += wi - 1.0;
            }
            if t.transposed && !bottom {
                cur_s += hi - 1.0;
            }
            n += 1.0;
            let ids = match src.ids()? {
                Some(v) => v,
                None => break,
            };
            cur_s += ids + t.ds_offset as f64;
            if n >= t.num_inst {
                break;
            }
        }
    }
    Ok(())
}

/// A text region (7.4.3). With arithmetic coding the symbols are placed by the integer decoders; with Huffman coding
/// the tables its flags pick and its symbol ID table are read first.
fn text_region(d: &[u8], seg: &Segment, page: &Page) -> R<Region> {
    let p = seg.start;
    let info = region_info(d, p);
    let flags = u16_at(d, p + 17);
    let huff = flags & 1 == 1;
    let refine = (flags >> 1) & 1 == 1;
    let log_strips = (flags >> 2) & 3;
    let ref_corner = (flags >> 4) & 3;
    let transposed = (flags >> 6) & 1 == 1;
    let combop = (flags >> 7) & 3;
    let def_pixel = (flags >> 9) & 1;
    let mut ds_offset = ((flags >> 10) & 0x1f) as i64;
    if ds_offset > 15 {
        ds_offset -= 32;
    }
    let rtemplate = (flags >> 15) & 1;
    let mut q = p + 19;
    let mut hflags: u32 = 0;
    if huff {
        hflags = u16_at(d, q);
        q += 2;
    }
    let rat: [i64; 4] = if refine && rtemplate == 0 { [sbyte(d, q), sbyte(d, q + 1), sbyte(d, q + 2), sbyte(d, q + 3)] } else { REFINE_DEFAULT_AT };
    if refine && rtemplate == 0 {
        q += 4;
    }
    let num_inst = u32_at(d, q) as f64;
    q += 4;
    // the symbols: the exported symbols of the dictionaries the segment refers to, in order
    let syms = input_symbols(seg, page);
    let (wu, hu) = check_size(info.width, info.height)?;
    let mut region = filled(wu, hu, def_pixel as u8);
    let params = TextParams {
        strips: 1 << log_strips,
        ref_corner,
        transposed,
        combop,
        ds_offset,
        num_inst,
        sym_code_len: ceil_log2(syms.len()),
        refine,
    };
    if !syms.is_empty() {
        if huff {
            let mut user = UserTables::of(seg, page);
            // the user tables are taken in the order of the flags' fields (7.4.3.1.6)
            let fs = pick_table(hflags & 3, &[6, 7], 3, &mut user)?;
            let ds = pick_table((hflags >> 2) & 3, &[8, 9, 10], 3, &mut user)?;
            let dt = pick_table((hflags >> 4) & 3, &[11, 12, 13], 3, &mut user)?;
            let rdw = pick_table((hflags >> 6) & 3, &[14, 15], 3, &mut user)?;
            let rdh = pick_table((hflags >> 8) & 3, &[14, 15], 3, &mut user)?;
            let rdx = pick_table((hflags >> 10) & 3, &[14, 15], 3, &mut user)?;
            let rdy = pick_table((hflags >> 12) & 3, &[14, 15], 3, &mut user)?;
            let rsize = pick_table((hflags >> 14) & 1, &[1], 1, &mut user)?;
            let mut r = BitReader::new(d, q, seg.end);
            let id_table = symbol_id_table(&mut r, syms.len())?;
            let mut src = HuffSource {
                d,
                seg_end: seg.end,
                r,
                fs,
                ds,
                dt,
                rdw,
                rdh,
                rdx,
                rdy,
                rsize,
                id_table,
                gr: refinement_contexts(rtemplate),
                rtemplate,
                rat,
            };
            decode_text(&mut src, &mut region, &syms, &params)?;
        } else {
            let mut dec = ArithDecoder::new(d, q, seg.end);
            let mut ints = Ints::default();
            let mut gr = refinement_contexts(rtemplate);
            let mut src = ArithSource { ints: &mut ints, dec: &mut dec, gr: &mut gr, rtemplate, rat, sym_code_len: params.sym_code_len };
            decode_text(&mut src, &mut region, &syms, &params)?;
        }
    }
    Ok(Region { bitmap: region, x: info.x, y: info.y, op: info.op })
}

/// The symbol ID code table of a Huffman text region (7.4.3.1.7): 35 run-code lengths, then the code length of each
/// symbol, read with the run codes. Leaves the reader at the next byte boundary.
fn symbol_id_table(r: &mut BitReader, n: usize) -> R<HuffTable> {
    let mut run_lens: Vec<u32> = Vec::with_capacity(35);
    for _ in 0..35 {
        run_lens.push(r.bits(4)? as u32);
    }
    let run_codes = value_table(&run_lens)?;
    let mut lens: Vec<u32> = Vec::new();
    while lens.len() < n {
        let c = match run_codes.decode(r)? {
            Some(v) => v as u32,
            None => return data_err("a symbol ID run code is out of band"),
        };
        if c < 32 {
            lens.push(c);
        } else {
            let (rep, value) = if c == 32 {
                let rep = 3 + r.bits(2)? as usize;
                (rep, lens.last().copied().unwrap_or(0))
            } else if c == 33 {
                (3 + r.bits(3)? as usize, 0)
            } else {
                (11 + r.bits(7)? as usize, 0)
            };
            for _ in 0..rep {
                lens.push(value);
            }
        }
        if lens.len() > n {
            return data_err("a symbol ID run overruns the symbols");
        }
    }
    r.align();
    value_table(&lens)
}

/// A JBIG2 picture's packed rows (jbig2 in the TypeScript).
pub fn bits_value(data: &[u8], globals: Option<&[u8]>, width: f64, height: f64) -> Result<Value, String> {
    Ok(Value::Bytes(jbig2_detail(data, globals, width, height)?.bits))
}

fn counts_value(m: &BTreeMap<u32, u64>) -> Value {
    let mut o = Obj::new();
    for (k, v) in m {
        o = o.set(k.to_string(), *v as f64);
    }
    Value::Obj(o.0)
}

/// jbig2Detail's value: { bits, seen, skipped, damaged, decoded, unknownHeight, endOfStripes, unknownLengthRegions }.
pub fn detail_value(data: &[u8], globals: Option<&[u8]>, width: f64, height: f64) -> Result<Value, String> {
    let d = jbig2_detail(data, globals, width, height)?;
    let obj = Obj::new()
        .set("bits", Value::Bytes(d.bits.clone()))
        .set("seen", counts_value(&d.seen))
        .set("skipped", counts_value(&d.skipped))
        .set("damaged", d.damaged as f64)
        .set("decoded", d.decoded as f64)
        .set("unknownHeight", d.unknown_height)
        .set("endOfStripes", d.end_of_stripes as f64)
        .set("unknownLengthRegions", d.unknown_length_regions as f64);
    Ok(Value::Obj(obj.0))
}
