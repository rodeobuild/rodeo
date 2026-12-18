//! vwxHeaderProbe.ts in Rust (op 1408): fileWords, the few header words of a file read as they are written.
//!
//!   1408 fileWords(file) -> { format, b8f, length54, w58, w5c }
//!
//! A byte past the end of the file reads as 0, as the TypeScript's `file[i] ?? 0` gives, so a file cut short gives zeros.
//! Big-endian words are the four bytes shifted and OR-ed, then made unsigned (`>>> 0`).

use rodeo_format::{Obj, Value};

type R<T> = Result<T, String>;

pub fn call(op: u32, input: &Value) -> R<Value> {
    match op {
        1408 => file_words(input),
        _ => Err(format!("no operation {op}")),
    }
}

fn file_words(input: &Value) -> R<Value> {
    let file: &[u8] = match input.at(0) {
        Value::Bytes(b) => b,
        _ => return Err(rodeo_format::wasm::to_typescript("a file that is not bytes")),
    };
    let at = |i: usize| -> u32 { file.get(i).copied().unwrap_or(0) as u32 };
    let be = |i: usize| -> u32 { (at(i) << 24) | (at(i + 1) << 16) | (at(i + 2) << 8) | at(i + 3) };
    Ok(Obj::new()
        .set("format", Value::Num(((at(0x36) << 8) | at(0x37)) as f64))
        .set("b8f", Value::Num(at(0x8f) as f64))
        .set("length54", Value::Num(be(0x54) as f64))
        .set("w58", Value::Num(be(0x58) as f64))
        .set("w5c", Value::Num(be(0x5c) as f64))
        .into())
}
