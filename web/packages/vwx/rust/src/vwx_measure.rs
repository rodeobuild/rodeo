//! vwxMeasure.ts in Rust: sweepAngles (op 1370), the four f64 angles a sweep keeps at 0x140, 0x148, 0x150 and 0x158 of its
//! record's bytes; fontEntries (op 1371), the font list (type 74); and meshWordParts (op 1372), the core of meshWords: its
//! count and vertex words, and the two u64s at 0x8c and 0x94 split into low and high u32s (BigInt is composed in TypeScript).
//! colourTable stays in TypeScript (it returns closures over the bytes).
//!
//!   1370 sweepAngles(d) -> { at140, at148, at150, at158 }
//!   1371 fontEntries(d) -> [{ id, name, tail16, flag8, last8 }]
//!   1372 meshWordParts(d) -> { count, words, lo8c, hi8c, lo94, hi94 }
//!
//! Bytes shorter than 0x160 (the TypeScript's f64 read past the end throws) are handed to the TypeScript. Any u16 or u32
//! read past the end (which the TypeScript's DataView throws on) is handed over too.

use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

type R<T> = Result<T, String>;

fn f64_at(d: &[u8], at: usize) -> f64 {
    let mut b = [0u8; 8];
    b.copy_from_slice(&d[at..at + 8]);
    f64::from_le_bytes(b)
}

fn u16_at(d: &[u8], at: usize) -> Option<u16> {
    Some(u16::from_le_bytes([*d.get(at)?, *d.get(at + 1)?]))
}

fn u32_at(d: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_le_bytes([*d.get(at)?, *d.get(at + 1)?, *d.get(at + 2)?, *d.get(at + 3)?]))
}

/// fontEntries(d): the entries of the font list, 518 bytes each from 0x52, after a u16 count at 0x50. A name stops at its first
/// 0 character or before byte 514 of the entry; a name with an unpaired surrogate is kept as its code units.
fn font_entries(d: &[u8]) -> R<Value> {
    let n = u16_at(d, 0x50).ok_or_else(|| to_typescript("a font list shorter than its count"))?;
    let mut out: Vec<Value> = Vec::new();
    for i in 0..n as usize {
        let p = 0x52 + 518 * i;
        if p + 518 > d.len() {
            break;
        }
        let mut units: Vec<u16> = Vec::new();
        let mut q = p + 4;
        while q + 1 < p + 514 {
            let c = u16_at(d, q).unwrap_or(0);
            if c == 0 {
                break;
            }
            units.push(c);
            q += 2;
        }
        let name = match String::from_utf16(&units) {
            Ok(s) => Value::Str(s),
            Err(_) => Value::Str16(units),
        };
        out.push(
            Value::obj()
                .set("id", Value::Num(u16_at(d, p + 2).unwrap_or(0) as f64))
                .set("name", name)
                .set("tail16", Value::Num(u16_at(d, p + 514).unwrap_or(0) as f64))
                .set("flag8", Value::Num(d[p + 516] as f64))
                .set("last8", Value::Num(d[p + 517] as f64))
                .into(),
        );
    }
    Ok(Value::Arr(out))
}

/// meshWords(d) (its core): the vertex count at 0xd0, the u32 at +24 of each vertex (28 bytes from 0xd4, while a whole vertex
/// fits), and the halves of the u64s at 0x8c and 0x94.
fn mesh_word_parts(d: &[u8]) -> R<Value> {
    if d.len() < 0xd4 {
        return Err(to_typescript("a mesh shorter than its vertex count"));
    }
    let count = u32_at(d, 0xd0).ok_or_else(|| to_typescript("a mesh shorter than its vertex count"))?;
    let mut words: Vec<f64> = Vec::new();
    let mut i: u64 = 0;
    while i < count as u64 && 0xd4 + 28 * i + 28 <= d.len() as u64 {
        let at = 0xd4 + 28 * i as usize + 24;
        words.push(u32_at(d, at).unwrap_or(0) as f64);
        i += 1;
    }
    Ok(Obj::new()
        .set("count", Value::Num(count as f64))
        .set("words", Value::Nums(words))
        .set("lo8c", Value::Num(u32_at(d, 0x8c).unwrap_or(0) as f64))
        .set("hi8c", Value::Num(u32_at(d, 0x90).unwrap_or(0) as f64))
        .set("lo94", Value::Num(u32_at(d, 0x94).unwrap_or(0) as f64))
        .set("hi94", Value::Num(u32_at(d, 0x98).unwrap_or(0) as f64))
        .into())
}

pub fn call(op: u32, input: &Value) -> R<Value> {
    match op {
        1371 | 1372 => {
            let d = match input.at(0).as_bytes() {
                Some(d) => d,
                None => return Err(to_typescript("bytes that are not a Uint8Array")),
            };
            if op == 1371 {
                font_entries(d)
            } else {
                mesh_word_parts(d)
            }
        }
        1370 => {
            let d = match input.at(0).as_bytes() {
                Some(d) => d,
                None => return Err(to_typescript("bytes that are not a Uint8Array")),
            };
            if d.len() < 0x160 {
                return Err(to_typescript("a sweep record shorter than its angles"));
            }
            Ok(Obj::new()
                .set("at140", Value::Num(f64_at(d, 0x140)))
                .set("at148", Value::Num(f64_at(d, 0x148)))
                .set("at150", Value::Num(f64_at(d, 0x150)))
                .set("at158", Value::Num(f64_at(d, 0x158)))
                .into())
        }
        _ => Err(format!("no operation {op}")),
    }
}
