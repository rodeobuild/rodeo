//! textureEdit.ts in Rust (ops 1320 to 1323): the colour and value arithmetic of the texture editor.
//!
//!   1320 parseRgb(rgb)                          -> [r, g, b]   R, G, B from #rrggbb; throws when it is not one
//!   1321 channelScale(current)                  -> number      1 (0 to 255) when the three are all within 0 to 255, else 257
//!   1322 checkShaderValue(kind, value, what)    -> string|null the message checkShaderValue throws, or null when the value is right
//!   1323 withF64(d, at, v)                      -> Uint8Array  a copy of d with the f64 v written at `at`
//!
//! Left in TypeScript: shaderEntries, textureShaderList, writeShaderField and firstOf (they walk the editor's shader
//! entries and FormatDef objects by identity or by name). checkShaderValue takes the field's kind from the caller (the
//! format's field list), so the TypeScript looks the kind up and passes it on; an absent field passes "" (no kind matches it,
//! as undefined does not).
//!
//! Anything the TypeScript would throw as a TypeError, or the module cannot give exactly (a withF64 past the end of d or at a
//! position that is not a whole number, a NaN value, a non-string colour), is handed to the TypeScript.

use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

type R<T> = Result<T, String>;

/// parseRgb: "#rrggbb" (either case) to its three channels.
fn parse_rgb(rgb: &str) -> R<[f64; 3]> {
    let b = rgb.as_bytes();
    if b.len() != 7 || b[0] != b'#' || !b[1..].iter().all(|c| c.is_ascii_hexdigit()) {
        return Err("a colour is #rrggbb".to_string());
    }
    let ch = |i: usize| -> f64 {
        let h = std::str::from_utf8(&b[i..i + 2]).unwrap_or("0");
        u32::from_str_radix(h, 16).unwrap_or(0) as f64
    };
    Ok([ch(1), ch(3), ch(5)])
}

/// channelScale: 1 when every channel is at most 255, else 257.
fn channel_scale(current: &[f64]) -> f64 {
    if current.iter().all(|v| *v <= 255.0) {
        1.0
    } else {
        257.0
    }
}

/// checkShaderValue's test: the message it throws for this kind and value, or None.
fn shader_value_error(kind: &str, value: &Value, what: &str) -> Option<String> {
    match kind {
        "boolean" => match value {
            Value::Bool(_) => None,
            _ => Some(format!("{what} takes true or false")),
        },
        "integer" => match value {
            Value::Num(n) if n.is_finite() && n.trunc() == *n => None,
            _ => Some(format!("{what} takes a whole number")),
        },
        "number" | "dimension" => match value {
            Value::Num(n) if n.is_finite() => None,
            _ => Some(format!("{what} takes a number")),
        },
        _ => Some(format!("{what} can't be set")),
    }
}

pub fn call(op: u32, input: &Value) -> R<Value> {
    match op {
        1320 => {
            let rgb = match input.at(0).as_str() {
                Some(s) => s,
                None => return Err(to_typescript("a colour that is not a string")),
            };
            Ok(Value::Nums(parse_rgb(rgb)?.to_vec()))
        }
        1321 => {
            let current = match input.at(0).nums() {
                Some(v) => v,
                None => return Err(to_typescript("channels that are not numbers")),
            };
            Ok(Value::Num(channel_scale(&current)))
        }
        1322 => {
            let kind = match input.at(0).as_str() {
                Some(s) => s,
                None => return Err(to_typescript("a kind that is not a string")),
            };
            let what = match input.at(2).as_str() {
                Some(s) => s,
                None => return Err(to_typescript("a name that is not a string")),
            };
            Ok(match shader_value_error(kind, input.at(1), what) {
                Some(msg) => Value::Str(msg),
                None => Value::Null,
            })
        }
        1323 => {
            let d = match input.at(0).as_bytes() {
                Some(b) => b,
                None => return Err(to_typescript("bytes that are not a Uint8Array")),
            };
            let at = match input.at(1) {
                Value::Num(a) if *a >= 0.0 && a.trunc() == *a => *a as usize,
                _ => return Err(to_typescript("an offset that is not a whole number")),
            };
            let v = match input.at(2) {
                Value::Num(v) if !v.is_nan() => *v,
                _ => return Err(to_typescript("a value that is not a number")),
            };
            if at.checked_add(8).map_or(true, |end| end > d.len()) {
                return Err(to_typescript("an offset past the end of the bytes"));
            }
            let mut out = d.to_vec();
            out[at..at + 8].copy_from_slice(&v.to_le_bytes());
            Ok(Value::Bytes(out))
        }
        1433 => {
            // withF64 for every record of the list at its own offset, with the one value: 1323 for each, in order
            let Value::Arr(items) = input.at(0) else {
                return Err(to_typescript("the records are not a list"));
            };
            let ats = match input.at(1) {
                Value::U32s(v) => v,
                _ => return Err(to_typescript("the offsets are not a Uint32Array")),
            };
            let v = match input.at(2) {
                Value::Num(v) if !v.is_nan() => *v,
                _ => return Err(to_typescript("a value that is not a number")),
            };
            if ats.len() != items.len() {
                return Err(to_typescript("the offsets do not match the records"));
            }
            let mut out = Vec::with_capacity(items.len());
            for (item, &at) in items.iter().zip(ats.iter()) {
                let d = item.as_bytes().ok_or_else(|| to_typescript("bytes that are not a Uint8Array"))?;
                let at = at as usize;
                if at.checked_add(8).map_or(true, |end| end > d.len()) {
                    return Err(to_typescript("an offset past the end of the bytes"));
                }
                let mut b = d.to_vec();
                b[at..at + 8].copy_from_slice(&v.to_le_bytes());
                out.push(Value::Bytes(b));
            }
            Ok(Value::Arr(out))
        }
        _ => Err(format!("no operation {op}")),
    }
}
