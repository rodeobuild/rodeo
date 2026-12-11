//! pard.ts's readPard, step for step: a library part's parameter defaults from its PARD section (type, flags, default
//! value, in declaration order). The layout is pard.ts's: a u32 count at +0x41 (or +0x70 in the "mm" parts), the records
//! 16 bytes after it, 72 bytes each (64 in the "mm" parts), a data pointer before each record (inside it at +0x38 in
//! "mm"). Output: an array of {name, type, value, flags}, the value a number, a string or a GdlArray object.
//!
//! The TypeScript's accidents, fixed in pard.ts with this crate (well-formed sections read as before): a section too
//! short for the second count, or an "mm" record whose pointer runs past the section, throws a RangeError from the
//! DataView, which now stops the list (layout skips the count; the record ends the list, as a record that doesn't
//! read does); an array whose values run out before its dims fill used to pad the rest with 0 or "" (a count from
//! the file could run to billions of elements), and now ends the list at that record.

use crate::libparts::read_gsm;
use crate::text_value;
use rodeo_format::{Obj, Value};

/// PARAM_TYPES: the type names a PARD record's code indexes.
const PARAM_TYPES: [&str; 19] = [
    "integer",
    "unknown",
    "length",
    "angle",
    "real",
    "lightSwitch",
    "colorRGB",
    "intensity",
    "lineType",
    "material",
    "fillPattern",
    "penColor",
    "string",
    "boolean",
    "separator",
    "title",
    "buildingMaterial",
    "profile",
    "dictionary",
];

const RECORD_START: usize = 0x51;
const COUNT_AT: usize = 0x41;
const RECORD_BYTES: usize = 72;
const MM_RECORD_BYTES: usize = 64;
const NAME_AT: usize = 0x18;
const NAME_LEN: usize = 32;
const MAX_TEXT: usize = 4096;
const BLOCK_PREFIX: usize = 1;

/// REAL_CODES: the types stored as f64 (real, angle, length, colour's … codes 2, 3, 4, 6); the others are i32.
fn is_real(code: u16) -> bool {
    matches!(code, 2 | 3 | 4 | 6)
}

fn u16_at(p: &[u8], o: usize) -> u16 {
    u16::from_le_bytes([p[o], p[o + 1]])
}

fn u32_at(p: &[u8], o: usize) -> u32 {
    u32::from_le_bytes([p[o], p[o + 1], p[o + 2], p[o + 3]])
}

fn i32_at(p: &[u8], o: usize) -> i32 {
    u32_at(p, o) as i32
}

fn f64_at(p: &[u8], o: usize) -> f64 {
    let mut b = [0u8; 8];
    b.copy_from_slice(&p[o..o + 8]);
    f64::from_le_bytes(b)
}

/// utf16z: NUL-ended UTF-16 from o, no further than end and no more than MAX_TEXT units: the units and where the next
/// one starts.
fn utf16z(p: &[u8], o: usize, end: usize) -> (Vec<u16>, usize) {
    let mut text = Vec::new();
    let mut i = o;
    while i + 1 < end && text.len() < MAX_TEXT {
        let c = u16::from_le_bytes([p[i], p[i + 1]]);
        if c == 0 {
            return (text, i + 2);
        }
        text.push(c);
        i += 2;
    }
    (text, i)
}

/// nameAt: the name in a record's 32-byte field, ASCII up to its NUL; None when the field isn't a plain name.
fn name_at(p: &[u8], o: usize) -> Option<String> {
    let mut n = 0;
    while n < NAME_LEN && p.get(o + n).copied() != Some(0) {
        if let Some(&c) = p.get(o + n) {
            if c < 0x20 || c > 0x7e {
                return None;
            }
        }
        n += 1;
    }
    if n == 0 {
        return None;
    }
    let s: String = p[o..(o + n).min(p.len())].iter().map(|&b| b as char).collect();
    let mut chars = s.chars();
    let first = chars.next()?;
    if !(first.is_ascii_alphabetic() || first == '_') {
        return None;
    }
    if chars.all(|c| c.is_ascii_alphanumeric() || c == '_') {
        Some(s)
    } else {
        None
    }
}

/// recordAt: whether a record can start at r (a plain name and a known type).
fn record_at(p: &[u8], r: usize) -> bool {
    r + 56 <= p.len() && name_at(p, r + NAME_AT).is_some() && (u16_at(p, r) as usize) < PARAM_TYPES.len()
}

/// layout: where the records start, how many there are, and whether they are the "mm" size.
fn layout(p: &[u8]) -> (usize, u64, bool) {
    let mm = p[4] == 0x6d && p[5] == 0x6d;
    let order = if mm { [0x70, COUNT_AT] } else { [COUNT_AT, 0x70] };
    for at in order {
        // the TypeScript read the count at +0x70 past a short section and threw a RangeError: no count there
        if at + 4 > p.len() {
            continue;
        }
        let n = u32_at(p, at) as u64;
        let start = at + 16;
        if n == 0 || !record_at(p, start) {
            continue;
        }
        if n > ((p.len() - start) / MM_RECORD_BYTES) as u64 {
            continue;
        }
        return (start, n, mm);
    }
    (RECORD_START, 0, false)
}

/// nextRecord: the record after the one at r (64 bytes on for an "mm" part when a record reads there, else 72).
fn next_record(p: &[u8], r: usize, mm: bool) -> usize {
    if !mm {
        return r + RECORD_BYTES;
    }
    if record_at(p, r + MM_RECORD_BYTES) {
        r + MM_RECORD_BYTES
    } else {
        r + RECORD_BYTES
    }
}

/// The GdlArray object of pard.ts: {kind, rows, cols, data, dynamic}.
fn array_value(rows: u32, cols: u32, data: Value) -> Value {
    Value::from(Obj::new().set("kind", "array").set("rows", rows as f64).set("cols", if cols > 0 { cols as f64 } else { 0.0 }).set("data", data).set("dynamic", false))
}

/// readPard(file): the parameters of a library part file (.gsm) in their declared order: an array of {name, type,
/// value, flags}. [] when the file has no PARD section (or isn't a part file) or the section doesn't read as records.
pub fn read_pard(file: &[u8]) -> Vec<Value> {
    let Some(gsm) = read_gsm(file) else { return Vec::new() };
    let Some(s) = gsm.sections.iter().find(|x| x.name == "PARD") else { return Vec::new() };
    if s.length < RECORD_START as i64 {
        return Vec::new();
    }
    let p = &file[s.offset as usize..(s.offset + s.length) as usize];
    let (start, count, mm) = layout(p);
    let len = p.len();
    let mut out = Vec::new();
    let mut r = start;
    for k in 0..count {
        if k > 0 {
            r = next_record(p, r, mm);
        }
        if r + 56 > len {
            break;
        }
        let code = u16_at(p, r);
        let Some(name) = name_at(p, r + NAME_AT) else { break };
        if (code as usize) >= PARAM_TYPES.len() {
            break;
        }
        let ty = PARAM_TYPES[code as usize];
        let is_array = p[r + 2] != 0;
        let flags = p[r + 3];
        let d1 = u32_at(p, r + 4);
        let d2 = u32_at(p, r + 8);
        // the data pointer: in the 16 bytes before a WW record, inside an "mm" record at +0x38 (past the end: the list stops)
        let data_at = if mm {
            if r + 0x38 + 4 > len {
                break;
            }
            u32_at(p, r + 0x38)
        } else {
            u32_at(p, r - 16)
        } as usize;
        let real = is_real(code);
        let block = data_at.saturating_add(BLOCK_PREFIX);
        if !is_array {
            let value = if code == 12 {
                if block < len {
                    text_value(&utf16z(p, block, len).0)
                } else {
                    Value::Str(String::new())
                }
            } else if code == 14 || code == 15 {
                Value::Num(0.0)
            } else if real {
                Value::Num(f64_at(p, r + 0x10))
            } else {
                Value::Num(i32_at(p, r + 0x10) as f64)
            };
            out.push(Value::from(Obj::new().set("name", name.as_str()).set("type", ty).set("value", value).set("flags", flags as f64)));
            continue;
        }
        // an array: d1 rows of d2 values (d1 values when d2 is 0), its values in the data block, row by row
        let count: u64 = d1 as u64 * (d2.max(1) as u64);
        let data: Value;
        if code == 12 {
            let mut list: Vec<Value> = Vec::new();
            let mut q = block;
            while (list.len() as u64) < count {
                if q >= len {
                    break;
                }
                let (units, next) = utf16z(p, q, len);
                list.push(text_value(&units));
                q = next;
            }
            if (list.len() as u64) < count {
                break;
            }
            data = Value::Arr(list);
        } else {
            let size = if real { 8 } else { 4 };
            let mut nums: Vec<f64> = Vec::new();
            let mut i: u64 = 0;
            while i < count {
                let o = block.saturating_add(size * i as usize);
                if o + size > len {
                    break;
                }
                let v = if real {
                    f64_at(p, o)
                } else if code == 13 {
                    if i32_at(p, o) != 0 {
                        1.0
                    } else {
                        0.0
                    }
                } else {
                    i32_at(p, o) as f64
                };
                nums.push(v);
                i += 1;
            }
            if (nums.len() as u64) < count {
                break;
            }
            data = Value::Nums(nums);
        }
        out.push(Value::from(Obj::new().set("name", name.as_str()).set("type", ty).set("value", array_value(d1, if d2 > 0 { d2 } else { 0 }, data)).set("flags", flags as f64)));
    }
    out
}
