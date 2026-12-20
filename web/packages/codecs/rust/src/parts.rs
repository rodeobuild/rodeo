//! ../../src/parts.ts in Rust: joinParts and encodeParts, step for step (the pieces, and each piece's UTF-8 bytes
//! joined). The line-by-line PartsWriter and partsBlob stay TypeScript: they build a Blob or hold a file as lines.
//! A piece counts the UTF-16 length of each line, as the TypeScript's `.length` does.
//!
//! Operations (op 1300 + these): 0 joinParts(lines, sep) → strings (sep defaults to "\n"); 1 encodeParts(parts) → bytes.

use rodeo_format::{js, Value};

/// About the most characters one piece of a file's text holds (the TypeScript's PART_CHARS).
const PART_CHARS: usize = 16 * 1024 * 1024;

/// Pieces whose concatenation is `lines.join(sep)`, each about PART_CHARS long at most (a longer line is a piece of its own).
pub fn join_parts(lines: &[&str], sep: &str) -> Vec<String> {
    let mut parts = Vec::new();
    let mut from = 0usize;
    let mut chars = 0usize;
    let n = lines.len();
    let sep_chars = js::utf16_len(sep);
    for i in 0..n {
        chars += js::utf16_len(lines[i]) + sep_chars;
        if chars >= PART_CHARS || i == n - 1 {
            let last = i == n - 1;
            let mut s = lines[from..=i].join(sep);
            if !last {
                s.push_str(sep);
            }
            parts.push(s);
            from = i + 1;
            chars = 0;
        }
    }
    parts
}

/// The UTF-8 bytes of the pieces joined.
pub fn encode_parts(parts: &[&str]) -> Vec<u8> {
    let total: usize = parts.iter().map(|p| p.len()).sum();
    let mut out = Vec::with_capacity(total);
    for p in parts {
        out.extend_from_slice(p.as_bytes());
    }
    out
}

/// The module's operations, for @rodeo.build/codecs' index.ts (op 0 and 1 listed at the top of this file).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        0 => {
            let lines: Vec<&str> = input.at(0).as_arr().expect("array").iter().map(|v| v.as_str().expect("string")).collect();
            let sep = match input.at(1) {
                Value::Undefined => "\n",
                v => v.as_str().expect("string"),
            };
            Ok(Value::Arr(join_parts(&lines, sep).into_iter().map(Value::Str).collect()))
        }
        1 => {
            let parts: Vec<&str> = input.at(0).as_arr().expect("array").iter().map(|v| v.as_str().expect("string")).collect();
            Ok(Value::Bytes(encode_parts(&parts)))
        }
        _ => Err(format!("no operation {}", 1300 + op)),
    }
}
