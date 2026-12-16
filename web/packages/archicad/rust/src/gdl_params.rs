//! The GDL parameter list of libparts.ts (readGdlParamsAt, and what it calls: cstr16, the type tables), step for step.
//! A parameter list at `B`: its byte length is the u32 before `B`, the count the u32 at `B`, the 72-byte records 16 bytes
//! on. Each param is {name, type, code, value, dims, flags} (+ text when a scalar stores one), as the TypeScript's object.

use crate::objects::{byte, f64 as read_f64, u16, u32};
use crate::text_value;
use rodeo_format::{Obj, Value};

type R<T> = Result<T, String>;

/// Where a parameter list's fields sit: the record's shift from the 25 layout, and the zero bytes before a data block's values.
#[derive(Clone, Copy)]
pub struct Layout {
    pub at: i64,
    pub data: i64,
}

pub const LAYOUT_25: Layout = Layout { at: 0, data: 0 };
pub const LAYOUT_21: Layout = Layout { at: 4, data: 4 };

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

/// Types whose values are f64; the others (but strings) are i32.
fn is_real(code: u32) -> bool {
    matches!(code, 2 | 3 | 4 | 6)
}

/// NUL-ended UTF-16 at `o`, no further than `end`: the text and where the next one starts.
fn cstr16(d: &[u8], o: i64, end: i64) -> (Vec<u16>, i64) {
    let mut text = Vec::new();
    let mut p = o;
    while p + 1 < end {
        let c = u16(d, p);
        if c == 0 {
            return (text, p + 2);
        }
        text.push(c as u16);
        p += 2;
    }
    (text, end)
}

fn dataview_i32(d: &[u8], at: i64) -> R<i32> {
    if at < 0 || at + 4 > d.len() as i64 {
        return Err(crate::objects::DATAVIEW_RANGE.to_string());
    }
    Ok(u32(d, at) as i32)
}

/// readGdlParamsAt(d, B, layout): the parameters as a Value (an array of param objects).
pub fn read_gdl_params_at(d: &[u8], b: i64, layout: Layout) -> R<Value> {
    let len = d.len() as i64;
    if b < 4 || b + 4 > len || b - 4 + u32(d, b - 4) as i64 > len {
        return Err("parameter list runs past the object".to_string());
    }
    let n = u32(d, b) as i64;
    if b + 16 + 72 * n > len {
        return Err("parameter records run past the object".to_string());
    }
    let s = layout.at;
    let mut out = Vec::with_capacity(n as usize);
    for k in 0..n {
        let r = b + 16 + 72 * k;
        let code = u16(d, r + s);
        let is_array = byte(d, r + 2 + s) != 0;
        let flags = byte(d, r + 3 + s);
        // a name is at most 0x20 bytes: one buffer, moved into the value
        let mut name = String::with_capacity(0x20);
        let mut i = r + 0x18 + s;
        while i < r + 0x38 + s && byte(d, i) != 0 {
            name.push(byte(d, i) as u8 as char);
            i += 1;
        }
        let block = b + u32(d, r + 0x38 + s) as i64;
        let off = block + layout.data;
        let len_ = u32(d, r + 0x3c + s) as i64;
        let end = block + len_;
        if len_ > 0 && end > len {
            return Err("parameter data runs past the object".to_string());
        }
        let type_name = PARAM_TYPES.get(code as usize).copied().unwrap_or("unknown");
        let real = is_real(code);
        if is_array {
            let d1 = u32(d, r + 4 + s) as i64;
            let d2 = u32(d, r + 8 + s) as i64;
            let count: f64 = d1 as f64 * (d2.max(1) as f64);
            let value = if code == 12 {
                let mut list = Vec::new();
                let mut p = off;
                let mut j = 0f64;
                while j < count && p < end {
                    let (text, next) = cstr16(d, p, end);
                    list.push(text_value(&text));
                    p = next;
                    j += 1.0;
                }
                Value::Arr(list)
            } else {
                let size = if real { 8.0 } else { 4.0 };
                if off as f64 + count * size > end as f64 {
                    return Err("parameter array runs past its data".to_string());
                }
                let n_items = count as i64;
                if code == 13 {
                    let mut bools = Vec::new();
                    for i in 0..n_items {
                        bools.push(dataview_i32(d, off + 4 * i)? != 0);
                    }
                    Value::Arr(bools.into_iter().map(Value::Bool).collect())
                } else {
                    let mut nums = Vec::new();
                    for i in 0..n_items {
                        nums.push(if real { read_f64(d, off + 8 * i)? } else { dataview_i32(d, off + 4 * i)? as f64 });
                    }
                    Value::Nums(nums)
                }
            };
            out.push(Value::from(
                Obj(vec![
                    ("name".into(), Value::Str(name)),
                    ("type".into(), Value::Str(type_name.to_string())),
                    ("code".into(), Value::Num(code as f64)),
                    ("value".into(), value),
                    ("dims".into(), Value::Arr(vec![Value::Num(d1 as f64), Value::Num(d2 as f64)])),
                    ("flags".into(), Value::Num(flags as f64)),
                ]),
            ));
            continue;
        }
        let mut text: Option<Vec<u16>> = None;
        let value: Value = if code == 12 {
            if len_ > 0 {
                text_value(&cstr16(d, off, end).0)
            } else {
                Value::Str(String::new())
            }
        } else {
            let v = if code == 14 || code == 15 {
                Value::Null
            } else if real {
                Value::Num(read_f64(d, r + 0x10 + s)?)
            } else if code == 13 {
                Value::Bool(dataview_i32(d, r + 0x10 + s)? != 0)
            } else {
                Value::Num(dataview_i32(d, r + 0x10 + s)? as f64)
            };
            if len_ > 0 {
                let t = cstr16(d, off, end).0;
                if !t.is_empty() {
                    text = Some(t);
                }
            }
            v
        };
        let base = Obj(Vec::with_capacity(7)).set("name", Value::Str(name)).set("type", type_name).set("code", code as f64).set("value", value).set("dims", Value::Null).set("flags", flags as f64);
        out.push(Value::from(match text {
            Some(t) => base.set("text", text_value(&t)),
            None => base,
        }));
    }
    Ok(Value::Arr(out))
}
