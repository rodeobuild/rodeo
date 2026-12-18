//! resources.ts in Rust (op 1260): imagePixels, a PNG's or JPEG's size in pixels from its header.
//!
//!   1260 imagePixels(bytes, mime) -> {width, height} | null
//!
//! A PNG's size is the IHDR words at 16 and 20 (big-endian). A JPEG's is in its first start-of-frame segment (markers C0 to
//! CF except C4, C8 and CC), found by walking the segments. Every read is inside the bytes the loop tests for, so no read
//! past the end happens. A mime that is not a string is handed to the TypeScript.

use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

type R<T> = Result<T, String>;

fn be16(b: &[u8], at: usize) -> f64 {
    ((b[at] as u32) << 8 | b[at + 1] as u32) as f64
}

fn be32(b: &[u8], at: usize) -> f64 {
    (((b[at] as u32) << 24) | ((b[at + 1] as u32) << 16) | ((b[at + 2] as u32) << 8) | b[at + 3] as u32) as f64
}

/// imagePixels(b, mime): the size the header gives, or None.
pub fn image_pixels(b: &[u8], png: bool) -> Option<(f64, f64)> {
    if png {
        return if b.len() >= 24 { Some((be32(b, 16), be32(b, 20))) } else { None };
    }
    let mut i = 2usize;
    while i + 9 < b.len() {
        if b[i] != 0xff {
            return None;
        }
        let marker = b[i + 1];
        if (0xc0..=0xcf).contains(&marker) && marker != 0xc4 && marker != 0xc8 && marker != 0xcc {
            return Some((be16(b, i + 7), be16(b, i + 5)));
        }
        i += 2 + be16(b, i + 2) as usize;
    }
    None
}

pub fn call(op: u32, input: &Value) -> R<Value> {
    match op {
        1260 => {
            let bytes: &[u8] = match input.at(0) {
                Value::Bytes(v) => v,
                _ => return Err(to_typescript("an image that is not bytes")),
            };
            let png = match input.at(1) {
                Value::Str(s) => s == "image/png",
                _ => return Err(to_typescript("a mime that is not a string")),
            };
            Ok(match image_pixels(bytes, png) {
                Some((w, h)) => Obj::new().set("width", w).set("height", h).into(),
                None => Value::Null,
            })
        }
        _ => Err(format!("no operation {op}")),
    }
}
