//! ../../src/bytes.ts in Rust: the little-endian and big-endian readers and writers, readAscii, readUtf16, encodeUtf16,
//! concat and CRC-32, step for step (the same table, the same loop), so they give bytes.ts's values exactly.
//!
//! Operations (op 0 + these): 0 crc32(bytes) → number; 1 crc32Update(crc, bytes) → number; 2 readUtf16(bytes, off,
//! byteLen) → string; 3 encodeUtf16(string) → bytes; 4 readAscii(bytes, start, end) → string.
//!
//! Past the end, a reader or writer panics where bytes.ts throws a RangeError. In the module a panic is a trap, and the
//! package's TypeScript then does the work and throws its own error. The operations give NO_WASM for the TypeScript's
//! odd arguments (a negative or fractional offset) through the same trap. bytes.ts itself stays TypeScript: its calls
//! are too small to cross into the module.

use rodeo_format::js;
use rodeo_format::Value;

// ---- little-endian numbers -----------------------------------------------------------------------------------------

pub fn u16(b: &[u8], off: usize) -> u16 {
    u16::from_le_bytes([b[off], b[off + 1]])
}

pub fn i16(b: &[u8], off: usize) -> i16 {
    i16::from_le_bytes([b[off], b[off + 1]])
}

pub fn u32(b: &[u8], off: usize) -> u32 {
    u32::from_le_bytes([b[off], b[off + 1], b[off + 2], b[off + 3]])
}

pub fn i32(b: &[u8], off: usize) -> i32 {
    i32::from_le_bytes([b[off], b[off + 1], b[off + 2], b[off + 3]])
}

pub fn u64(b: &[u8], off: usize) -> u64 {
    u64::from_le_bytes(b[off..off + 8].try_into().unwrap())
}

pub fn f32(b: &[u8], off: usize) -> f32 {
    f32::from_le_bytes([b[off], b[off + 1], b[off + 2], b[off + 3]])
}

pub fn f64(b: &[u8], off: usize) -> f64 {
    f64::from_le_bytes(b[off..off + 8].try_into().unwrap())
}

/// Big-endian (the container header's u32be).
pub fn u32be(b: &[u8], off: usize) -> u32 {
    u32::from_be_bytes([b[off], b[off + 1], b[off + 2], b[off + 3]])
}

pub fn set_u16(b: &mut [u8], off: usize, v: u16) {
    b[off..off + 2].copy_from_slice(&v.to_le_bytes());
}

pub fn set_i16(b: &mut [u8], off: usize, v: i16) {
    b[off..off + 2].copy_from_slice(&v.to_le_bytes());
}

pub fn set_u32(b: &mut [u8], off: usize, v: u32) {
    b[off..off + 4].copy_from_slice(&v.to_le_bytes());
}

pub fn set_i32(b: &mut [u8], off: usize, v: i32) {
    b[off..off + 4].copy_from_slice(&v.to_le_bytes());
}

pub fn set_u64(b: &mut [u8], off: usize, v: u64) {
    b[off..off + 8].copy_from_slice(&v.to_le_bytes());
}

pub fn set_f32(b: &mut [u8], off: usize, v: f32) {
    b[off..off + 4].copy_from_slice(&v.to_le_bytes());
}

pub fn set_f64(b: &mut [u8], off: usize, v: f64) {
    b[off..off + 8].copy_from_slice(&v.to_le_bytes());
}

pub fn set_u32be(b: &mut [u8], off: usize, v: u32) {
    b[off..off + 4].copy_from_slice(&v.to_be_bytes());
}

// ---- text ------------------------------------------------------------------------------------------------------------

/// UTF-16LE text of `byte_len` bytes at `off`, clipped to the bytes there are (subarray's rule). A leading byte order
/// mark is kept, as TextDecoder with ignoreBOM gives it.
pub fn read_utf16(b: &[u8], off: usize, byte_len: usize) -> String {
    let start = off.min(b.len());
    let end = off.saturating_add(byte_len).min(b.len());
    js::decode_utf16_keep_bom(&b[start..end], false)
}

/// UTF-16LE encoding of `s`: no byte order mark, no terminator.
pub fn encode_utf16(s: &str) -> Vec<u8> {
    let mut out = Vec::with_capacity(s.len() * 2);
    for c in s.encode_utf16() {
        out.push((c & 0xff) as u8);
        out.push((c >> 8) as u8);
    }
    out
}

/// Latin-1 text from `start` up to `end` (clipped to the bytes), stopping at the first 0 byte.
pub fn read_ascii(b: &[u8], start: usize, end: usize) -> String {
    let stop = end.min(b.len());
    let part: &[u8] = if start < stop { &b[start..stop] } else { &[] };
    let n = part.iter().position(|&c| c == 0).unwrap_or(part.len());
    js::latin1(&part[..n])
}

/// The parts laid end to end.
pub fn concat(parts: &[&[u8]]) -> Vec<u8> {
    let mut out = Vec::with_capacity(parts.iter().map(|p| p.len()).sum());
    for p in parts {
        out.extend_from_slice(p);
    }
    out
}

// ---- CRC-32 ----------------------------------------------------------------------------------------------------------

/// Slicing-by-8: table k gives the CRC of a byte followed by k zero bytes, so eight bytes at a time take eight lookups
/// (the same values as one byte at a time, which is table 0 alone).
const CRC_TABLES: [[u32; 256]; 8] = crc_tables();

const fn crc_tables() -> [[u32; 256]; 8] {
    let mut t = [[0u32; 256]; 8];
    let mut n = 0;
    while n < 256 {
        let mut c = n as u32;
        let mut k = 0;
        while k < 8 {
            c = if c & 1 != 0 { 0xedb88320 ^ (c >> 1) } else { c >> 1 };
            k += 1;
        }
        t[0][n] = c;
        n += 1;
    }
    let mut k = 1;
    while k < 8 {
        let mut n = 0;
        while n < 256 {
            let prev = t[k - 1][n];
            t[k][n] = (prev >> 8) ^ t[0][(prev & 0xff) as usize];
            n += 1;
        }
        k += 1;
    }
    t
}

/// CRC-32 (as PNG chunks and zip entries use it) of `b`.
pub fn crc32(b: &[u8]) -> u32 {
    crc32_update(0, b)
}

/// The CRC-32 of the bytes `crc` is the CRC-32 of, followed by `b` (crc32_update(0, b) is crc32(b)).
pub fn crc32_update(crc: u32, b: &[u8]) -> u32 {
    let t = &CRC_TABLES;
    let mut c = !crc;
    let mut i = 0;
    while i + 8 <= b.len() {
        let lo = c ^ u32::from_le_bytes([b[i], b[i + 1], b[i + 2], b[i + 3]]);
        let hi = u32::from_le_bytes([b[i + 4], b[i + 5], b[i + 6], b[i + 7]]);
        c = t[7][(lo & 0xff) as usize]
            ^ t[6][((lo >> 8) & 0xff) as usize]
            ^ t[5][((lo >> 16) & 0xff) as usize]
            ^ t[4][(lo >> 24) as usize]
            ^ t[3][(hi & 0xff) as usize]
            ^ t[2][((hi >> 8) & 0xff) as usize]
            ^ t[1][((hi >> 16) & 0xff) as usize]
            ^ t[0][(hi >> 24) as usize];
        i += 8;
    }
    while i < b.len() {
        c = t[0][((c ^ b[i] as u32) & 0xff) as usize] ^ (c >> 8);
        i += 1;
    }
    !c
}

// ---- the module's operations -----------------------------------------------------------------------------------------

/// A JavaScript number that must be an index (a whole number, not negative, not past 2^53): anything else panics, and
/// the TypeScript does the work.
fn index(x: f64) -> usize {
    assert!(x >= 0.0 && x.trunc() == x && x <= 9.0e15, "not an index");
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
        0 => Ok(Value::Num(crc32(bytes(input.at(0))) as f64)),
        1 => Ok(Value::Num(crc32_update(js::to_uint32(num(input.at(0))), bytes(input.at(1))) as f64)),
        2 => {
            let b = bytes(input.at(0));
            let off = index(num(input.at(1)));
            let len = index(num(input.at(2)));
            Ok(Value::Str(read_utf16(b, off, len)))
        }
        3 => {
            let s = input.at(0).as_str().expect("a string");
            Ok(Value::Bytes(encode_utf16(s)))
        }
        4 => {
            let b = bytes(input.at(0));
            let start = index(num(input.at(1)));
            // Math.min(end, b.length): Infinity is the whole array, NaN panics
            let stop = js::min(num(input.at(2)), b.len() as f64);
            Ok(Value::Str(read_ascii(b, start, index(stop))))
        }
        _ => Err(format!("no operation {op}")),
    }
}
