//! The GDL parameter list of libparts.ts (readGdlParamsAt, and what it calls: cstr16, the type tables), step for step.
//! A parameter list at `B`: its byte length is the u32 before `B`, the count the u32 at `B`, the 72-byte records 16 bytes
//! on. Each param is {name, type, code, value, dims, flags} (+ text when a scalar stores one), as the TypeScript's object.

use crate::objects::{byte, f64 as read_f64, u16, u32};
use crate::text_value;
use rodeo_format::{Obj, Value};
use std::collections::HashSet;
use std::rc::Rc;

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

/// The parameter names one read shares: each distinct name is one Rc<str>, and every row with that name holds a clone of it.
pub type Names = HashSet<Rc<str>>;

/// The name of a parameter, shared through `names` (one allocation per distinct name in the read).
fn intern(names: &mut Names, s: &str) -> Rc<str> {
    if let Some(n) = names.get(s) {
        return n.clone();
    }
    let rc: Rc<str> = Rc::from(s);
    names.insert(rc.clone());
    rc
}

/// A parameter's value, kept as the TypeScript reads it: a number, a string, a boolean, null or a number list. Anything else
/// (a string with an unpaired surrogate, a list of strings, a list of booleans) is kept as the Value itself.
#[derive(Clone)]
pub enum Val {
    Null,
    Bool(bool),
    Num(f64),
    Str(Rc<str>),
    Nums(Box<[f64]>),
    Other(Box<Value>),
}

impl Val {
    fn of(v: Value) -> Val {
        match v {
            Value::Null => Val::Null,
            Value::Bool(b) => Val::Bool(b),
            Value::Num(x) => Val::Num(x),
            Value::Str(s) => Val::Str(Rc::from(s)),
            Value::Nums(n) => Val::Nums(n.into_boxed_slice()),
            other => Val::Other(Box::new(other)),
        }
    }

    fn to_value(&self) -> Value {
        match self {
            Val::Null => Value::Null,
            Val::Bool(b) => Value::Bool(*b),
            Val::Num(x) => Value::Num(*x),
            Val::Str(s) => Value::Str(s.to_string()),
            Val::Nums(n) => Value::Nums(n.to_vec()),
            Val::Other(v) => (**v).clone(),
        }
    }
}

/// One GDL parameter, as its Value has it: {name, type, code, value, dims, flags} and text when a scalar stores some. The type
/// name is the code's (PARAM_TYPES) and is not stored; `dims` is Null for a scalar and [d1, d2] for an array.
#[derive(Clone)]
pub struct ParamRow {
    name: Rc<str>,
    val: Val,
    text: Option<Box<Value>>,
    dims: [u32; 2],
    code: u32,
    flags: u8,
    is_array: bool,
}

impl ParamRow {
    /// The row's Value, with its keys in the order the TypeScript sets them.
    pub fn to_value(&self) -> Value {
        let type_name = PARAM_TYPES.get(self.code as usize).copied().unwrap_or("unknown");
        if self.is_array {
            return Value::from(Obj(vec![
                ("name".into(), Value::Str(self.name.to_string())),
                ("type".into(), Value::Str(type_name.to_string())),
                ("code".into(), Value::Num(self.code as f64)),
                ("value".into(), self.val.to_value()),
                ("dims".into(), Value::Arr(vec![Value::Num(self.dims[0] as f64), Value::Num(self.dims[1] as f64)])),
                ("flags".into(), Value::Num(self.flags as f64)),
            ]));
        }
        let base = Obj(Vec::with_capacity(7))
            .set("name", Value::Str(self.name.to_string()))
            .set("type", type_name)
            .set("code", self.code as f64)
            .set("value", self.val.to_value())
            .set("dims", Value::Null)
            .set("flags", self.flags as f64);
        match &self.text {
            Some(t) => Value::from(base.set("text", (**t).clone())),
            None => Value::from(base),
        }
    }
}


/// A parameter list (readGdlParams' array) as compact rows: the same Values as the TypeScript's, one row per parameter, built
/// on demand by value_at / to_value.
#[derive(Clone, Default)]
pub struct ParamList(pub Vec<ParamRow>);

impl ParamList {
    pub fn len(&self) -> usize {
        self.0.len()
    }

    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    /// parameter i's name
    pub fn name(&self, i: usize) -> &str {
        &self.0[i].name
    }

    /// parameter i's code (its type's number)
    pub fn code(&self, i: usize) -> u32 {
        self.0[i].code
    }

    /// parameter i's value when it is a number (a scalar's), else None
    pub fn num(&self, i: usize) -> Option<f64> {
        match self.0[i].val {
            Val::Num(x) => Some(x),
            _ => None,
        }
    }

    /// parameter i's value (its `value` field) as a Value
    pub fn value(&self, i: usize) -> Value {
        self.0[i].val.to_value()
    }

    /// parameter i as the Value the list holds at i
    pub fn value_at(&self, i: usize) -> Value {
        self.0[i].to_value()
    }

    /// the whole list as the Value array it was
    pub fn to_value(&self) -> Value {
        Value::Arr(self.0.iter().map(ParamRow::to_value).collect())
    }
}

/// readGdlParamsAt(d, B, layout): the parameters as a Value (an array of param objects).
pub fn read_gdl_params_at(d: &[u8], b: i64, layout: Layout) -> R<Value> {
    let mut names = Names::new();
    Ok(read_param_list_at(d, b, layout, &mut names)?.to_value())
}

/// readGdlParamsAt(d, B, layout) as rows, names shared through `names`.
pub fn read_param_list_at(d: &[u8], b: i64, layout: Layout, names: &mut Names) -> R<ParamList> {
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
    let mut buf = String::with_capacity(0x20);
    for k in 0..n {
        let r = b + 16 + 72 * k;
        let code = u16(d, r + s);
        let is_array = byte(d, r + 2 + s) != 0;
        let flags = byte(d, r + 3 + s) as u8;
        // a name is at most 0x20 bytes
        buf.clear();
        let mut i = r + 0x18 + s;
        while i < r + 0x38 + s && byte(d, i) != 0 {
            buf.push(byte(d, i) as u8 as char);
            i += 1;
        }
        let name = intern(names, &buf);
        let block = b + u32(d, r + 0x38 + s) as i64;
        let off = block + layout.data;
        let len_ = u32(d, r + 0x3c + s) as i64;
        let end = block + len_;
        if len_ > 0 && end > len {
            return Err("parameter data runs past the object".to_string());
        }
        let real = is_real(code);
        if is_array {
            let d1 = u32(d, r + 4 + s);
            let d2 = u32(d, r + 8 + s);
            let count: f64 = d1 as f64 * (d2.max(1) as f64);
            let val = if code == 12 {
                let mut list = Vec::new();
                let mut p = off;
                let mut j = 0f64;
                while j < count && p < end {
                    let (text, next) = cstr16(d, p, end);
                    list.push(text_value(&text));
                    p = next;
                    j += 1.0;
                }
                Val::Other(Box::new(Value::Arr(list)))
            } else {
                let size = if real { 8.0 } else { 4.0 };
                if off as f64 + count * size > end as f64 {
                    return Err("parameter array runs past its data".to_string());
                }
                let n_items = count as i64;
                if code == 13 {
                    let mut bools = Vec::new();
                    for i in 0..n_items {
                        bools.push(Value::Bool(dataview_i32(d, off + 4 * i)? != 0));
                    }
                    Val::Other(Box::new(Value::Arr(bools)))
                } else {
                    let mut nums = Vec::new();
                    for i in 0..n_items {
                        nums.push(if real { read_f64(d, off + 8 * i)? } else { dataview_i32(d, off + 4 * i)? as f64 });
                    }
                    Val::Nums(nums.into_boxed_slice())
                }
            };
            out.push(ParamRow { name, val, text: None, dims: [d1, d2], code, flags, is_array: true });
            continue;
        }
        let mut text: Option<Vec<u16>> = None;
        let val: Val = if code == 12 {
            if len_ > 0 {
                Val::of(text_value(&cstr16(d, off, end).0))
            } else {
                Val::Str(Rc::from(""))
            }
        } else {
            let v = if code == 14 || code == 15 {
                Val::Null
            } else if real {
                Val::Num(read_f64(d, r + 0x10 + s)?)
            } else if code == 13 {
                Val::Bool(dataview_i32(d, r + 0x10 + s)? != 0)
            } else {
                Val::Num(dataview_i32(d, r + 0x10 + s)? as f64)
            };
            if len_ > 0 {
                let t = cstr16(d, off, end).0;
                if !t.is_empty() {
                    text = Some(t);
                }
            }
            v
        };
        out.push(ParamRow { name, val, text: text.map(|t| Box::new(text_value(&t))), dims: [0, 0], code, flags, is_array: false });
    }
    Ok(ParamList(out))
}
