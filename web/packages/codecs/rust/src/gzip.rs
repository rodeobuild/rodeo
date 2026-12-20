//! ../../src/gzip.ts in Rust: gunzip (RFC 1952), step for step: the header's optional parts are skipped, the deflate
//! body is read behind a zlib header, and any failure in it is "the gzip file is damaged", as gzip.ts throws.
//!
//! Operations (op 200 + these): 0 gunzip(bytes) → bytes.

use crate::flate::inflate;
use rodeo_format::Value;

/// A gzip file's inflated bytes.
pub fn gunzip(bytes: &[u8]) -> Result<Vec<u8>, String> {
    // bytes[i] past the end is undefined, which reads as 0 in the bit operations
    let at_or_0 = |i: usize| bytes.get(i).copied().unwrap_or(0) as usize;
    let flags = bytes.get(3).copied().unwrap_or(0);
    let mut at = 10usize;
    if flags & 4 != 0 {
        at += 2 + (at_or_0(at) | (at_or_0(at + 1) << 8));
    }
    if flags & 8 != 0 {
        while at < bytes.len() && bytes[at] != 0 {
            at += 1;
        }
        at += 1;
    }
    if flags & 16 != 0 {
        while at < bytes.len() && bytes[at] != 0 {
            at += 1;
        }
        at += 1;
    }
    if flags & 2 != 0 {
        at += 2;
    }
    if at + 8 > bytes.len() {
        return Err("the gzip file is damaged".into());
    }
    let mut z = Vec::with_capacity(bytes.len() - at - 8 + 2);
    z.extend_from_slice(&[0x78, 0x9c]);
    z.extend_from_slice(&bytes[at..bytes.len() - 8]);
    inflate(&z).map_err(|_| "the gzip file is damaged".to_string())
}

/// The module's operations, for @rodeo.build/format's wasm.ts (op 0, listed at the top of this file).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => gunzip(input.at(0).as_bytes().expect("bytes")).map(Value::Bytes),
        _ => Err(format!("no operation {}", 200 + op)),
    }
}
