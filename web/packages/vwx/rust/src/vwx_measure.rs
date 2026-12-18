//! vwxMeasure.ts in Rust (op 1370): sweepAngles, the four f64 angles a sweep keeps at 0x140, 0x148, 0x150 and 0x158 of its
//! record's bytes. colourTable, fontEntries and meshWords (they read records' tables into objects and lists) stay in
//! TypeScript for now.
//!
//!   1370 sweepAngles(d) -> { at140, at148, at150, at158 }
//!
//! Bytes shorter than 0x160 (the TypeScript's f64 read past the end throws) are handed to the TypeScript.

use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

type R<T> = Result<T, String>;

fn f64_at(d: &[u8], at: usize) -> f64 {
    let mut b = [0u8; 8];
    b.copy_from_slice(&d[at..at + 8]);
    f64::from_le_bytes(b)
}

pub fn call(op: u32, input: &Value) -> R<Value> {
    match op {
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
