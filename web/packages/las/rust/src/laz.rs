//! laz.ts in Rust: the LASzip record's finding and reading (laszipData, isLaz, laszipInfo, laszipOf), the parts of a
//! LAZ file's header and records that say which points are compressed. decompressLaz (laz-perf) stays in TypeScript.
//! Each function gives what its TypeScript gives, to the bit; where the TypeScript's DataView would throw on a file too
//! short for the bytes it reads, the module hands the call back (to_typescript), so the TypeScript throws its own error.

use crate::vlr::{u16le, u32le};
use rodeo_format::{Obj, Value};

/// The LASzip VLR's user ID and record ID, as laz.ts names them.
const LASZIP_USER: &[u8] = b"laszip encoded";
const LASZIP_RECORD: u16 = 22204;

/// textOf(bytes, at, 16) === "laszip encoded": the text at `at` with its trailing NUL and space bytes taken off.
fn is_laszip_user(bytes: &[u8], at: usize) -> bool {
    let mut end = bytes.len().min(at + 16);
    while end > at && (bytes[end - 1] == 0 || bytes[end - 1] == 32) {
        end -= 1;
    }
    &bytes[at..end] == LASZIP_USER
}

/// laszipData: the data of a file's LASzip record, if its header records have one (the header must be 104 bytes or more
/// to be read; the caller checks that).
pub fn laszip_data(bytes: &[u8]) -> Option<&[u8]> {
    let header_size = u16le(bytes, 94) as usize;
    let count = u32le(bytes, 100);
    let mut at = header_size;
    let mut i: u32 = 0;
    while i < count && at + 54 <= bytes.len() {
        let len = u16le(bytes, at + 20) as usize;
        if at + 54 + len > bytes.len() {
            return None;
        }
        if u16le(bytes, at + 18) == LASZIP_RECORD && is_laszip_user(bytes, at + 2) {
            return Some(&bytes[at + 54..at + 54 + len]);
        }
        at += 54 + len;
        i += 1;
    }
    None
}

/// isLaz: whether a LAS file's point data is compressed: bit 7 of its point data format byte, or a LASzip record.
pub fn is_laz(bytes: &[u8]) -> bool {
    if bytes.len() < 227 {
        return false;
    }
    (bytes[104] & 0x80) != 0 || laszip_data(bytes).is_some()
}

/// laszipInfo: the LASzip VLR's data as what it says (the compressor, the coder, the version, the chunk size and the
/// items of each point). Its keys are in the order laz.ts sets them.
pub fn laszip_info(data: &[u8]) -> Value {
    let n = if data.len() >= 34 { u16le(data, 32) as usize } else { 0 };
    let mut items = Vec::new();
    let mut i = 0;
    while i < n && 34 + i * 6 + 6 <= data.len() {
        let at = 34 + i * 6;
        let item = Obj::new()
            .set("type", u16le(data, at) as f64)
            .set("size", u16le(data, at + 2) as f64)
            .set("version", u16le(data, at + 4) as f64);
        items.push(Value::Obj(item.0));
        i += 1;
    }
    let compressor = if data.len() >= 2 { u16le(data, 0) as f64 } else { 0.0 };
    let coder = if data.len() >= 4 { u16le(data, 2) as f64 } else { 0.0 };
    let version = if data.len() >= 8 {
        format!("{}.{}r{}", data[4], data[5], u16le(data, 6))
    } else {
        String::new()
    };
    let chunk_size = if data.len() >= 16 { u32le(data, 12) as f64 } else { 0.0 };
    Value::Obj(
        Obj::new()
            .set("compressor", compressor)
            .set("coder", coder)
            .set("version", version)
            .set("chunkSize", chunk_size)
            .set("items", Value::Arr(items))
            .0,
    )
}

/// laszipOf: the LASzip record of a compressed file, as laszipInfo says it; undefined when the file has none. A file
/// shorter than its header's 104 bytes is the TypeScript's to refuse (its DataView throws).
pub fn laszip_of(bytes: &[u8]) -> Result<Value, String> {
    if bytes.len() < 104 {
        return Err(rodeo_format::wasm::to_typescript("a file shorter than its header"));
    }
    Ok(match laszip_data(bytes) {
        Some(data) => laszip_info(data),
        None => Value::Undefined,
    })
}
