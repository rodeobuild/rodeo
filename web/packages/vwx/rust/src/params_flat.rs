//! writeValues on flat input (op 1119, called from params.ts's writeValues once the drawing's module is in use).
//!
//! The TypeScript writeValues takes the format as a FormatDef (an object of objects), which costs more to hand over than
//! the write itself, so this op takes what the write reads: each field's class and value offset as two numbers, and the
//! fields set as indices with their values. Every refusal (a value of the wrong type, a field that can't be edited, a
//! record that doesn't fit, a name the TypeScript looks up) is to_typescript, so the TypeScript writes that case and throws
//! its own error. The bytes are writeValues' bytes otherwise: a text value that doesn't change keeps the record's own UTF-16
//! (what the TypeScript reads and writes back unchanged), and the pool is rebuilt after the fixed part.

use crate::dview::{set_f64, set_i32, set_u16, set_u32, set_u64, u16, u32};
use crate::params::{values_at, RecVal, RECORD_COUNT, RECORD_FLAGS};
use rodeo_codecs::bytes::{concat, encode_utf16};
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

/// What a field is written as (params.ts's WRITE_CLASS codes 0 to 5).
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Class {
    /// no kind: the field can't be edited
    Unset,
    Text,
    Real,
    Boolean,
    Color,
    /// any other kind: a whole number, written as an i32
    Whole,
}

pub fn class_of(code: f64) -> Result<Class, String> {
    if code.fract() != 0.0 {
        return Err(to_typescript("a field class that is not a whole number"));
    }
    Ok(match code as i64 {
        0 => Class::Unset,
        1 => Class::Text,
        2 => Class::Real,
        3 => Class::Boolean,
        4 => Class::Color,
        5 => Class::Whole,
        _ => return Err(to_typescript("an unknown field class")),
    })
}

/// The bytes a field of class `c` takes among a record's values (sizeOf in params.ts; a field with no kind counts as 4).
fn class_size(c: Class) -> usize {
    match c {
        Class::Text => 8,
        Class::Real => 10,
        Class::Boolean | Class::Color => 2,
        Class::Unset | Class::Whole => 4,
    }
}

/// writeValues on fields given by index: `fields[i]` is (class, value offset) of the format's i-th field, `set` the
/// (index, value) pairs in the order they are written.
pub fn write_values_at(d: &[u8], fields: &[(Class, usize)], set: &[(usize, RecVal)]) -> Result<Vec<u8>, String> {
    let refuse = || to_typescript("writeValues goes to the TypeScript");
    if d.len() < RECORD_FLAGS {
        return Err(refuse());
    }
    let n = u16(d, RECORD_COUNT)? as usize;
    if n != 0 && n != fields.len() {
        return Err(refuse());
    }
    let at = values_at(d)?;
    // fitsFormat: every field with a kind lies inside the record, and a text field's pool entry too
    for &(c, off) in fields {
        if c == Class::Unset {
            continue;
        }
        let o = at + off;
        if o + class_size(c) > d.len() {
            return Err(refuse());
        }
        if c == Class::Text {
            let len = u32(d, o)? as usize;
            let from = at + u32(d, o + 4)? as usize;
            if len % 2 != 0 || from + len > d.len() {
                return Err(refuse());
            }
        }
    }
    let all_kinds = fields.iter().all(|&(c, _)| c != Class::Unset);
    let fixed = fields.iter().map(|&(c, off)| off + class_size(c)).max().unwrap_or(0);
    let mut out = d.to_vec();
    let mut pooled: Vec<Option<Vec<u8>>> = vec![None; fields.len()];
    for (i, value) in set {
        let (c, off) = *fields.get(*i).ok_or_else(refuse)?;
        let o = at + off;
        match c {
            Class::Unset => return Err(refuse()),
            Class::Text => {
                let s = match value {
                    RecVal::Str(s) => s,
                    _ => return Err(refuse()),
                };
                if !all_kinds {
                    return Err(refuse());
                }
                pooled[*i] = Some(encode_utf16(s));
            }
            Class::Real => {
                let x = match value {
                    RecVal::Num(x) if x.is_finite() => *x,
                    _ => return Err(refuse()),
                };
                set_f64(&mut out, o, x).map_err(|_| refuse())?;
            }
            Class::Boolean => set_u16(&mut out, o, if value.truthy() { 1 } else { 0 }).map_err(|_| refuse())?,
            Class::Color | Class::Whole => {
                let x = match value {
                    RecVal::Num(x) if x.is_finite() && x.trunc() == *x => *x,
                    _ => return Err(refuse()),
                };
                if c == Class::Color {
                    set_u16(&mut out, o, js::to_uint32(x) as u16).map_err(|_| refuse())?;
                } else {
                    set_i32(&mut out, o, js::to_int32(x)).map_err(|_| refuse())?;
                }
            }
        }
    }
    if pooled.iter().all(Option::is_none) {
        return Ok(out);
    }
    // the fixed part (zero where the record is shorter than it), then the pool of every text field in field order
    let mut head = vec![0u8; at + fixed];
    let m = out.len().min(at + fixed);
    head[..m].copy_from_slice(&out[..m]);
    let mut next = fixed;
    let mut pool: Vec<Vec<u8>> = Vec::new();
    for (k, &(c, off)) in fields.iter().enumerate() {
        if c != Class::Text {
            continue;
        }
        let text = match pooled[k].take() {
            Some(t) => t,
            None => {
                let len = u32(d, at + off)? as usize;
                let from = at + u32(d, at + off + 4)? as usize;
                d[from..from + len].to_vec()
            }
        };
        set_u32(&mut head, at + off, text.len() as u32)?;
        set_u32(&mut head, at + off + 4, next as u32)?;
        next += text.len();
        pool.push(text);
    }
    let mut parts: Vec<&[u8]> = vec![&head];
    parts.extend(pool.iter().map(|p| p.as_slice()));
    let mut whole = concat(&parts);
    let n = whole.len() as u64;
    set_u64(&mut whole, 0, n)?;
    Ok(whole)
}

/// The flat form (op 1119): input is [record bytes, the format's (class, offset) pairs as numbers, the indices of the fields
/// set as numbers, and their values as a list in the same order].
pub fn call_flat(input: &Value) -> Result<Value, String> {
    let refuse = || to_typescript("writeValues goes to the TypeScript");
    let d = input.at(0).as_bytes().ok_or_else(refuse)?;
    let desc = input.at(1).nums().ok_or_else(refuse)?;
    let idx = input.at(2).nums().ok_or_else(refuse)?;
    let vals = match input.at(3) {
        Value::Arr(items) => items,
        _ => return Err(refuse()),
    };
    if desc.len() % 2 != 0 || idx.len() != vals.len() {
        return Err(refuse());
    }
    let mut fields = Vec::with_capacity(desc.len() / 2);
    for pair in desc.chunks_exact(2) {
        if pair[1].fract() != 0.0 || pair[1] < 0.0 {
            return Err(refuse());
        }
        fields.push((class_of(pair[0])?, pair[1] as usize));
    }
    let mut set = Vec::with_capacity(idx.len());
    for (k, &i) in idx.iter().enumerate() {
        if i.fract() != 0.0 || i < 0.0 || i as usize >= fields.len() {
            return Err(refuse());
        }
        set.push((i as usize, RecVal::from_value(&vals[k])?));
    }
    Ok(Value::Bytes(write_values_at(d, &fields, &set)?))
}
