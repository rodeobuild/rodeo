//! Byte reads as read.ts makes them. A byte past the end (or before the start) is `undefined` in JavaScript, which the
//! bit operations read as 0, so `at` gives 0 there; `u16`, `u32` and the rest are the same sums of those bytes.

use rodeo_format::wasm::to_typescript;

pub type R<T> = Result<T, String>;

/// `b[p]` as a bit operand: 0 past either end.
pub fn at(b: &[u8], p: i64) -> u32 {
    if p < 0 {
        0
    } else {
        b.get(p as usize).copied().unwrap_or(0) as u32
    }
}

/// `b[p] | (b[p + 1] << 8)`
pub fn u16(b: &[u8], p: i64) -> u32 {
    at(b, p) | (at(b, p + 1) << 8)
}

/// `(b[p] | b[p+1] << 8 | b[p+2] << 16 | b[p+3] << 24) >>> 0`
pub fn u32(b: &[u8], p: i64) -> u32 {
    at(b, p) | (at(b, p + 1) << 8) | (at(b, p + 2) << 16) | (at(b, p + 3) << 24)
}

/// The same bytes as a signed 32-bit number (`| 0`).
pub fn i32(b: &[u8], p: i64) -> i32 {
    u32(b, p) as i32
}

/// `u32(b, p) + u32(b, p + 4) * 2 ** 32`, as a number (exact below 2^53)
pub fn u64(b: &[u8], p: i64) -> f64 {
    u32(b, p) as f64 + u32(b, p + 4) as f64 * 4294967296.0
}

/// `u32(b, p) + i32(b, p + 4) * 2 ** 32`
pub fn i64(b: &[u8], p: i64) -> f64 {
    u32(b, p) as f64 + i32(b, p + 4) as f64 * 4294967296.0
}

/// latin1(b): the bytes up to the first NUL, each a character of its own code.
pub fn latin1(b: &[u8]) -> String {
    b.iter().take_while(|&&c| c != 0).map(|&c| c as char).collect()
}

/// utf16(b): little-endian units, an odd last byte left out. A lone surrogate gives the TypeScript (a Rust string
/// cannot hold it).
pub fn utf16(b: &[u8]) -> R<String> {
    let units: Vec<u16> = b.chunks_exact(2).map(|c| c[0] as u16 | ((c[1] as u16) << 8)).collect();
    String::from_utf16(&units).map_err(|_| to_typescript("a UTF-16 text with a lone surrogate"))
}

/// Removes NUL characters from the end of a text (`replace(/\0+$/, "")`).
pub fn trim_nul_end(s: &str) -> &str {
    s.trim_end_matches('\0')
}
