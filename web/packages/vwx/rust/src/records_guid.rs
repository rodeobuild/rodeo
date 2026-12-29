//! records.ts in Rust (op 1250): uuidString, the GUID text of 16 bytes as records.ts writes it (each byte two lower-case
//! hex digits, grouped 4-2-2-2-6 bytes).
//!
//!   1250 uuidString(bytes16) -> string
//!
//! The rest of records.ts stays TypeScript: it builds and walks Rec objects (splitRecords, buildTree, rehang, rehangSpliced),
//! and it writes the size into each record's own bytes in place (stampLength, joinRecords, joinRecordChunks), which a copy
//! given to the module could not do. A value that is not 16 whole bytes is handed to the TypeScript, which reads undefined
//! as text.

use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

type R<T> = Result<T, String>;

fn bytes16(v: &Value) -> R<[u8; 16]> {
    let mut out = [0u8; 16];
    match v {
        Value::Bytes(b) if b.len() == 16 => out.copy_from_slice(b),
        Value::Nums(n) if n.len() == 16 => {
            for (i, x) in n.iter().enumerate() {
                if !(*x >= 0.0 && *x <= 255.0 && x.fract() == 0.0) {
                    return Err(to_typescript("a byte that is not a whole number from 0 to 255"));
                }
                out[i] = *x as u8;
            }
        }
        _ => return Err(to_typescript("a GUID that is not 16 bytes")),
    }
    Ok(out)
}

/// Whether a record's GUID can be one of Vectorworks' (records.ts maker): Some(true) for Vectorworks' and for one of no
/// version (before 2018), Some(false) for Rodeo's or none, None where it could be either's.
fn made_by_vectorworks(d: &[u8]) -> Option<bool> {
    if d.len() < 0x48 || d[0x38..0x48].iter().all(|&b| b == 0) {
        return Some(false);
    }
    if d[0x40] >> 6 != 2 {
        return Some(true);
    }
    match (d[0x3e] >> 4 == 4, d[0x3f] >> 4 == 4) {
        (true, true) => None,
        (false, true) => Some(false),
        _ => Some(true),
    }
}

/// polylineClosed (records.ts): whether a polyline record (21) is closed, by +0x8d, or by the side its last vertex draws back
/// to its first in one Vectorworks saved.
pub fn polyline_closed(d: &[u8]) -> bool {
    if d.len() < 0x90 {
        return false;
    }
    if d[0x8d] != 0 {
        return true;
    }
    let n = u16::from_le_bytes([d[0x8e], d[0x8f]]) as usize;
    if n < 3 || d.get(0xa0 + 36 * (n - 1)).is_none_or(|&b| b & 0x80 == 0) {
        return false;
    }
    made_by_vectorworks(d).unwrap_or(d[0x2f] != 0)
}

/// uuidString(u): 8-4-4-4-12 lower-case hex.
pub fn uuid_string(u: &[u8; 16]) -> String {
    let mut s = String::with_capacity(36);
    for (i, b) in u.iter().enumerate() {
        if i == 4 || i == 6 || i == 8 || i == 10 {
            s.push('-');
        }
        s.push_str(&format!("{:02x}", b));
    }
    s
}

pub fn call(op: u32, input: &Value) -> R<Value> {
    match op {
        1250 => Ok(Value::Str(uuid_string(&bytes16(input.at(0))?))),
        _ => Err(format!("no operation {op}")),
    }
}
