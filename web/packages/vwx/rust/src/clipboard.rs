//! edit.ts's expandClipboard in Rust, its pure parts (the held parts' bytes are read in TypeScript, from the file a
//! drawing was opened from, which is async):
//!   1167 [texts]                  -> null when no copied record holds a part left in a file (anyHeld of every record
//!                                    decoded); else, record by record, null or its part [at, table, index, length,
//!                                    mime] (heldPart). Checked, not used: sending every record's text costs more than
//!                                    the TypeScript's whole reading (see RUST-COVERAGE.md).
//!   1168 [before, part, after]    -> a record put back, as base64 text: expansion's bytes before the token (its size
//!                                    and a body's sections already moved), the part, the bytes after (expandRecords'
//!                                    record, then toBase64). Routed: expandClipboard sends each held record.
//! Base64 is read as atob reads it (edit_solids.rs) and written as btoa writes it.

use rodeo_format::wasm::{is_to_typescript, to_typescript};
use rodeo_format::Value;

use crate::edit_solids::from_base64;
use crate::held::held_part;

type R<T> = Result<T, String>;

const B64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

fn text_of(v: &Value) -> R<&[u8]> {
    v.as_str().map(str::as_bytes).ok_or_else(|| to_typescript("a clipboard record that is not text"))
}

/// The held part of each copied record, or None when none holds one.
fn held_parts(texts: &Value) -> R<Value> {
    let items = crate::types::items(texts);
    let mut parts: Vec<Value> = Vec::with_capacity(items.len());
    let mut any = false;
    for t in items {
        let d = from_base64(text_of(t)?)?;
        match held_part(&d)? {
            Some((at, r)) => {
                any = true;
                parts.push(Value::Arr(vec![Value::Num(at as f64), Value::Num(r.table as f64), Value::Num(r.index as f64), Value::Num(r.length), Value::Num(r.mime as f64)]));
            }
            None => parts.push(Value::Null),
        }
    }
    Ok(if any { Value::Arr(parts) } else { Value::Null })
}

/// btoa over the bytes of `pieces` one after another: the standard alphabet, padded.
fn base64_of(pieces: &[&[u8]]) -> String {
    let n: usize = pieces.iter().map(|p| p.len()).sum();
    let mut all: Vec<u8> = Vec::with_capacity(n);
    for p in pieces {
        all.extend_from_slice(p);
    }
    let mut out: Vec<u8> = Vec::with_capacity(4 * n.div_ceil(3));
    let mut whole = all.chunks_exact(3);
    for c in &mut whole {
        let v = ((c[0] as u32) << 16) | ((c[1] as u32) << 8) | c[2] as u32;
        out.extend_from_slice(&[B64[(v >> 18) as usize & 63], B64[(v >> 12) as usize & 63], B64[(v >> 6) as usize & 63], B64[v as usize & 63]]);
    }
    let rest = whole.remainder();
    if !rest.is_empty() {
        let v = ((rest[0] as u32) << 16) | ((*rest.get(1).unwrap_or(&0) as u32) << 8);
        out.push(B64[(v >> 18) as usize & 63]);
        out.push(B64[(v >> 12) as usize & 63]);
        out.push(if rest.len() > 1 { B64[(v >> 6) as usize & 63] } else { b'=' });
        out.push(b'=');
    }
    // every byte is from the alphabet or '='
    String::from_utf8(out).unwrap_or_default()
}

pub fn call(op: u32, input: &Value) -> R<Value> {
    let out = match op {
        1167 => held_parts(input.at(0)),
        1168 => {
            let piece = |k: usize| input.at(k).as_bytes().ok_or_else(|| to_typescript("a piece that is not bytes"));
            Ok(Value::Str(base64_of(&[piece(0)?, piece(1)?, piece(2)?])))
        }
        _ => return Err(format!("no operation {op}")),
    };
    out.map_err(|e| if is_to_typescript(&e) { e } else { to_typescript(&format!("clipboard: {e}")) })
}
