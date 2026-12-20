//! params.ts in Rust, step for step: record formats (type 47: readFormat, recordFormat, the new formats encodeFormat and
//! encodePluginFormat) and record data (type 48: readValues, writeValue, writeValues, encodeRecord), with the same
//! errors. The TypeScript's Uint8Array is a `&[u8]` (a copy comes back as a Vec). Reads and writes past the end give
//! the DataView's RangeError message, as bytes.ts does (dview.rs).
//!
//! Field kinds: KINDS maps a Vectorworks type code to its kind; an unknown code is no kind (None), which readValues
//! reports as "other" with an empty value and writeValue refuses. A None kind is sized and checked as an integer, as the
//! TypeScript's `else` branches do.

use crate::dview::{f64 as rf64, i32 as ri32, set_f64, set_i32, set_u16, set_u32, set_u64, u16, u32};
use rodeo_codecs::bytes::{concat, encode_utf16, read_utf16};
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

pub const RECORD_FORMAT: u32 = 47;
pub const RECORD: u32 = 48;
const FIELD_COUNT: usize = 0x50;
/// u16: 1 when the format holds a plug-in's parameters
const FORMAT_PLUGIN: usize = 0x58;
const FIELDS_AT: usize = 0x60;
const FIELD_SIZE: usize = 0x88;
const RECORD_FORMAT_REF: usize = 0x50;
pub(crate) const RECORD_COUNT: usize = 0x54;
pub(crate) const RECORD_FLAGS: usize = 0x56;
/// MAX_FIELD_NAME
pub const MAX_FIELD_NAME: usize = 63;

/// A field's kind (FieldKind), as KINDS and the editor name it.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Kind {
    Integer,
    Boolean,
    Number,
    Text,
    Dimension,
    Choice,
    Class,
    Layer,
    Angle,
    Area,
    Volume,
    Color,
    Other,
}

impl Kind {
    pub fn of(s: &str) -> Option<Kind> {
        Some(match s {
            "integer" => Kind::Integer,
            "boolean" => Kind::Boolean,
            "number" => Kind::Number,
            "text" => Kind::Text,
            "dimension" => Kind::Dimension,
            "choice" => Kind::Choice,
            "class" => Kind::Class,
            "layer" => Kind::Layer,
            "angle" => Kind::Angle,
            "area" => Kind::Area,
            "volume" => Kind::Volume,
            "color" => Kind::Color,
            "other" => Kind::Other,
            _ => return None,
        })
    }

    pub fn name(self) -> &'static str {
        match self {
            Kind::Integer => "integer",
            Kind::Boolean => "boolean",
            Kind::Number => "number",
            Kind::Text => "text",
            Kind::Dimension => "dimension",
            Kind::Choice => "choice",
            Kind::Class => "class",
            Kind::Layer => "layer",
            Kind::Angle => "angle",
            Kind::Area => "area",
            Kind::Volume => "volume",
            Kind::Color => "color",
            Kind::Other => "other",
        }
    }

    /// TEXT: stored as a string in the pool
    fn is_text(self) -> bool {
        matches!(self, Kind::Text | Kind::Choice | Kind::Class | Kind::Layer)
    }

    /// REAL: an f64
    fn is_real(self) -> bool {
        matches!(self, Kind::Number | Kind::Dimension | Kind::Angle | Kind::Area | Kind::Volume)
    }
}

/// KINDS: a Vectorworks type code's kind, or None for a code Rodeo doesn't read.
pub fn kind_of_type(t: u32) -> Option<Kind> {
    Some(match t {
        1 => Kind::Integer,
        2 => Kind::Boolean,
        3 => Kind::Number,
        4 => Kind::Text,
        7 => Kind::Dimension,
        8 | 9 => Kind::Choice,
        10 | 11 => Kind::Dimension,
        14 => Kind::Text,
        16 => Kind::Integer,
        18 => Kind::Class,
        19 => Kind::Layer,
        20 => Kind::Angle,
        21 => Kind::Area,
        22 => Kind::Volume,
        23..=27 => Kind::Integer,
        28 => Kind::Color,
        29 | 30 => Kind::Integer,
        _ => return None,
    })
}

/// NEW_TYPES: the type code a new field of a kind is written with.
fn new_type(kind: &str) -> Option<u16> {
    Some(match kind {
        "integer" => 1,
        "boolean" => 2,
        "number" => 3,
        "text" => 4,
        "dimension" => 7,
        _ => return None,
    })
}

/// sizeOf: how many bytes a field's value takes (a None kind counts as an integer).
fn size_of(kind: Option<Kind>) -> usize {
    match kind {
        Some(k) if k.is_text() => 8,
        Some(k) if k.is_real() => 10,
        Some(Kind::Boolean) | Some(Kind::Color) => 2,
        _ => 4,
    }
}

fn is_boolean(kind: Option<Kind>) -> bool {
    kind == Some(Kind::Boolean)
}

fn is_color(kind: Option<Kind>) -> bool {
    kind == Some(Kind::Color)
}

fn is_text(kind: Option<Kind>) -> bool {
    kind.is_some_and(|k| k.is_text())
}

fn is_real(kind: Option<Kind>) -> bool {
    kind.is_some_and(|k| k.is_real())
}

/// A FieldDef: a field's name, its type code, its kind (None where unknown) and its offset in the values.
#[derive(Clone, Debug)]
pub struct FieldDef {
    pub name: String,
    pub ty: u32,
    pub kind: Option<Kind>,
    pub off: usize,
}

#[derive(Clone, Debug)]
pub struct FormatDef {
    pub parametric: bool,
    pub fields: Vec<FieldDef>,
}

/// A record value (RecordValue: a string, a number or a boolean), or anything else as far as the TypeScript's
/// truthiness and typeof checks go: `Other` keeps only whether it is truthy.
#[derive(Clone, Debug)]
pub enum RecVal {
    Str(String),
    Num(f64),
    Bool(bool),
    Other(bool),
}

impl RecVal {
    pub(crate) fn truthy(&self) -> bool {
        match self {
            RecVal::Str(s) => !s.is_empty(),
            RecVal::Num(n) => *n != 0.0 && !n.is_nan(),
            RecVal::Bool(b) => *b,
            RecVal::Other(t) => *t,
        }
    }

    /// A value from the TypeScript; a string with an unpaired surrogate is the TypeScript's to write.
    pub fn from_value(v: &Value) -> Result<RecVal, String> {
        Ok(match v {
            Value::Str(s) => RecVal::Str(s.clone()),
            Value::Str16(_) => return Err(to_typescript("a text value with an unpaired surrogate")),
            Value::Num(n) => RecVal::Num(*n),
            Value::Bool(b) => RecVal::Bool(*b),
            Value::Undefined | Value::Null => RecVal::Other(false),
            _ => RecVal::Other(true),
        })
    }

    pub fn to_value(&self) -> Value {
        match self {
            RecVal::Str(s) => Value::Str(s.clone()),
            RecVal::Num(n) => Value::Num(*n),
            RecVal::Bool(b) => Value::Bool(*b),
            RecVal::Other(_) => Value::Undefined,
        }
    }
}

/// A FormatDef as the TypeScript passes it back (what readFormat gave).
impl FormatDef {
    pub fn from_value(v: &Value) -> Result<FormatDef, String> {
        let fields = match v.get("fields") {
            Value::Arr(items) => items.iter().map(FieldDef::from_value).collect::<Result<Vec<_>, _>>()?,
            _ => return Err(to_typescript("a format whose fields are not a list")),
        };
        let parametric = match v.get("parametric") {
            Value::Bool(b) => *b,
            _ => return Err(to_typescript("a format whose parametric flag is not a boolean")),
        };
        Ok(FormatDef { parametric, fields })
    }

    pub fn to_value(&self) -> Value {
        let fields = self.fields.iter().map(FieldDef::to_value).collect();
        Obj::new().set("parametric", self.parametric).set("fields", Value::Arr(fields)).into()
    }
}

impl FieldDef {
    fn from_value(v: &Value) -> Result<FieldDef, String> {
        let name = match v.get("name") {
            Value::Str(s) => s.clone(),
            _ => return Err(to_typescript("a field without a name")),
        };
        let ty = match v.get("type") {
            Value::Num(n) if *n >= 0.0 && n.trunc() == *n && *n < 65536.0 => *n as u32,
            _ => return Err(to_typescript("a field whose type is not a u16")),
        };
        let kind = match v.get("kind") {
            Value::Undefined | Value::Null => None,
            Value::Str(s) => match Kind::of(s) {
                Some(k) => Some(k),
                None => return Err(to_typescript("a field of a kind this module does not know")),
            },
            _ => return Err(to_typescript("a field whose kind is not a string")),
        };
        let off = match v.get("off") {
            Value::Num(n) if *n >= 0.0 && n.trunc() == *n && *n < 65536.0 => *n as usize,
            _ => return Err(to_typescript("a field whose offset is not a u16")),
        };
        Ok(FieldDef { name, ty, kind, off })
    }

    fn to_value(&self) -> Value {
        Obj::new()
            .set("name", self.name.as_str())
            .set("type", self.ty as f64)
            .set("kind", match self.kind {
                Some(k) => Value::Str(k.name().into()),
                None => Value::Null,
            })
            .set("off", self.off as f64)
            .into()
    }
}

/// readFormat: the format of a record of type 47.
pub fn read_format(d: &[u8]) -> Result<FormatDef, String> {
    let n = u16(d, FIELD_COUNT)? as usize;
    let mut fields: Vec<FieldDef> = Vec::new();
    for i in 0..n {
        let o = FIELDS_AT + i * FIELD_SIZE;
        if o + FIELD_SIZE > d.len() {
            break;
        }
        let mut end = o + 8;
        while end + 1 < o + FIELD_SIZE && u16(d, end)? != 0 {
            end += 2;
        }
        let ty = u16(d, o)? as u32;
        let name = read_utf16(d, o + 8, end - o - 8);
        fields.push(FieldDef { name, ty, kind: kind_of_type(ty), off: u16(d, o + 2)? as usize });
    }
    Ok(FormatDef { parametric: u16(d, FORMAT_PLUGIN)? == 1, fields })
}

/// recordFormat: the name index of the format a record holds values for.
pub fn record_format(d: &[u8]) -> Result<u16, String> {
    u16(d, RECORD_FORMAT_REF)
}

/// valuesAt: where a record's values start.
pub(crate) fn values_at(d: &[u8]) -> Result<usize, String> {
    Ok(RECORD_FLAGS + u16(d, RECORD_COUNT)? as usize)
}

/// One value read from a record: the field's name and kind (`other` for none), and its value.
pub struct RecordField {
    pub name: String,
    pub kind: Kind,
    pub value: RecVal,
}

/// readValues: the record's values in field order, or None when it doesn't fit its format.
pub fn read_values(d: &[u8], fmt: &FormatDef) -> Result<Option<Vec<RecordField>>, String> {
    if d.len() < RECORD_FLAGS {
        return Ok(None);
    }
    let n = u16(d, RECORD_COUNT)? as usize;
    if n != 0 && n != fmt.fields.len() {
        return Ok(None);
    }
    let at = values_at(d)?;
    let mut out = Vec::with_capacity(fmt.fields.len());
    for f in &fmt.fields {
        let o = at + f.off;
        if let Some(k) = f.kind {
            if o + size_of(Some(k)) > d.len() {
                return Ok(None);
            }
        }
        let value = match f.kind {
            None => RecVal::Str(String::new()),
            Some(k) if k.is_text() => {
                let len = u32(d, o)? as usize;
                // in 64 bits: a 32-bit offset or length plus another overflows usize on WebAssembly (32-bit)
                let from = at as u64 + u32(d, o + 4)? as u64;
                if len % 2 != 0 || from + len as u64 > d.len() as u64 {
                    return Ok(None);
                }
                RecVal::Str(read_utf16(d, from as usize, len))
            }
            Some(k) if k.is_real() => RecVal::Num(rf64(d, o)?),
            Some(Kind::Boolean) => RecVal::Bool(u16(d, o)? != 0),
            Some(Kind::Color) => RecVal::Num(u16(d, o)? as f64),
            Some(_) => RecVal::Num(ri32(d, o)? as f64),
        };
        out.push(RecordField { name: f.name.clone(), kind: f.kind.unwrap_or(Kind::Other), value });
    }
    Ok(Some(out))
}

/// A value readValues gives, with a text's bytes left undecoded: where its UTF-16LE lies in the record.
#[derive(Clone, Copy, Debug)]
pub enum RawVal {
    /// a field of no kind: readValues' ""
    Empty,
    /// a text: its bytes at [from, from + len)
    Text(usize, usize),
    Num(f64),
    Bool(bool),
}

/// readValues with only the fields `want` picks read (by their place in the format), each as a RawVal: None where
/// readValues gives null, the same checks made on every field. For readers that look at a few named fields of many
/// records (marionette.rs), so that no name or text is made for the rest.
pub fn read_values_some(d: &[u8], fmt: &FormatDef, mut want: impl FnMut(usize, &FieldDef) -> bool, out: &mut Vec<(usize, RawVal)>) -> Result<bool, String> {
    out.clear();
    if d.len() < RECORD_FLAGS {
        return Ok(false);
    }
    let n = u16(d, RECORD_COUNT)? as usize;
    if n != 0 && n != fmt.fields.len() {
        return Ok(false);
    }
    let at = values_at(d)?;
    for (i, f) in fmt.fields.iter().enumerate() {
        let o = at + f.off;
        if let Some(k) = f.kind {
            if o + size_of(Some(k)) > d.len() {
                out.clear();
                return Ok(false);
            }
        }
        let value = match f.kind {
            None => RawVal::Empty,
            Some(k) if k.is_text() => {
                let len = u32(d, o)? as usize;
                let from = at as u64 + u32(d, o + 4)? as u64;
                if len % 2 != 0 || from + len as u64 > d.len() as u64 {
                    out.clear();
                    return Ok(false);
                }
                RawVal::Text(from as usize, len)
            }
            Some(k) if k.is_real() => RawVal::Num(rf64(d, o)?),
            Some(Kind::Boolean) => RawVal::Bool(u16(d, o)? != 0),
            Some(Kind::Color) => RawVal::Num(u16(d, o)? as f64),
            Some(_) => RawVal::Num(ri32(d, o)? as f64),
        };
        if want(i, f) {
            out.push((i, value));
        }
    }
    Ok(true)
}

/// checkValue: `value` as the kind takes it, or the TypeScript's error. A None kind is checked as an integer.
fn check_value(kind: Option<Kind>, name: &str, value: &RecVal) -> Result<(), String> {
    if is_text(kind) {
        if !matches!(value, RecVal::Str(_)) {
            return Err(format!("field \"{name}\" takes text"));
        }
    } else if is_real(kind) {
        match value {
            RecVal::Num(n) if n.is_finite() => {}
            _ => return Err(format!("field \"{name}\" takes a number")),
        }
    } else if is_boolean(kind) {
        if !matches!(value, RecVal::Bool(_)) {
            return Err(format!("field \"{name}\" takes true or false"));
        }
    } else {
        match value {
            RecVal::Num(n) if n.is_finite() && n.trunc() == *n => {}
            _ => return Err(format!("field \"{name}\" takes a whole number")),
        }
    }
    Ok(())
}

/// The record with one field set (writeValue). Numbers are written in place; text rebuilds the string pool.
pub fn write_value(d: &[u8], fmt: &FormatDef, field: &str, value: &RecVal) -> Result<Vec<u8>, String> {
    let values = read_values(d, fmt)?;
    let i = fmt.fields.iter().position(|f| f.name == field);
    let (values, i) = match (values, i) {
        (Some(v), Some(i)) => (v, i),
        _ => return Err(format!("no field \"{field}\" in this record")),
    };
    let f = &fmt.fields[i];
    let at = values_at(d)?;
    let o = at + f.off;
    let kind = match f.kind {
        Some(k) => k,
        None => return Err(format!("field \"{field}\" can't be edited")),
    };
    if kind.is_text() {
        let text = match value {
            RecVal::Str(s) => s,
            _ => return Err(format!("field \"{field}\" takes text")),
        };
        if fmt.fields.iter().any(|g| g.kind.is_none()) {
            return Err(format!("field \"{field}\" can't be edited"));
        }
        let fixed = fixed_size(fmt);
        let mut head = d[..d.len().min(at + fixed)].to_vec();
        let mut pool: Vec<Vec<u8>> = Vec::new();
        let mut next = fixed;
        for (k, g) in fmt.fields.iter().enumerate() {
            if !is_text(g.kind) {
                continue;
            }
            let s = if k == i {
                encode_utf16(text)
            } else {
                match &values[k].value {
                    RecVal::Str(v) => encode_utf16(v),
                    _ => encode_utf16(""),
                }
            };
            set_u32(&mut head, at + g.off, s.len() as u32)?;
            set_u32(&mut head, at + g.off + 4, next as u32)?;
            next += s.len();
            pool.push(s);
        }
        let mut parts: Vec<&[u8]> = vec![&head];
        parts.extend(pool.iter().map(|p| p.as_slice()));
        let mut out = concat(&parts);
        let n = out.len() as u64;
    set_u64(&mut out, 0, n)?;
        return Ok(out);
    }
    let mut out = d.to_vec();
    if kind.is_real() {
        let n = match value {
            RecVal::Num(n) if n.is_finite() => *n,
            _ => return Err(format!("field \"{field}\" takes a number")),
        };
        set_f64(&mut out, o, n)?;
    } else if kind == Kind::Boolean {
        set_u16(&mut out, o, if value.truthy() { 1 } else { 0 })?;
    } else {
        let n = match value {
            RecVal::Num(n) if n.is_finite() && n.trunc() == *n => *n,
            _ => return Err(format!("field \"{field}\" takes a whole number")),
        };
        if kind == Kind::Color {
            set_u16(&mut out, o, js::to_uint32(n) as u16)?;
        } else {
            set_i32(&mut out, o, js::to_int32(n))?;
        }
    }
    Ok(out)
}

/// The end of the fixed values: the largest offset plus size over the fields (0 for none).
fn fixed_size(fmt: &FormatDef) -> usize {
    fmt.fields.iter().map(|g| g.off + size_of(g.kind)).max().unwrap_or(0)
}

/// writeValues: each of `fields` (name, value, in their order) set on the record, with writeValue's errors, the record
/// read and copied once and its string pool rebuilt once. An empty list gives the record back.
pub fn write_values(d: &[u8], fmt: &FormatDef, fields: &[(String, RecVal)]) -> Result<Vec<u8>, String> {
    if fields.is_empty() {
        return Ok(d.to_vec());
    }
    let values = read_values(d, fmt)?;
    let at = values_at(d)?;
    let mut out = d.to_vec();
    // every field's value once a text field is set, as the pool is then written again
    let mut pooled: Option<Vec<String>> = None;
    for (field, value) in fields {
        let i = fmt.fields.iter().position(|f| f.name == *field);
        let (vals, i) = match (&values, i) {
            (Some(v), Some(i)) => (v, i),
            _ => return Err(format!("no field \"{field}\" in this record")),
        };
        let f = &fmt.fields[i];
        let o = at + f.off;
        let kind = match f.kind {
            Some(k) => k,
            None => return Err(format!("field \"{field}\" can't be edited")),
        };
        if kind.is_text() {
            let text = match value {
                RecVal::Str(s) => s,
                _ => return Err(format!("field \"{field}\" takes text")),
            };
            if fmt.fields.iter().any(|g| g.kind.is_none()) {
                return Err(format!("field \"{field}\" can't be edited"));
            }
            let p = pooled.get_or_insert_with(|| {
                vals.iter()
                    .map(|v| match &v.value {
                        RecVal::Str(s) => s.clone(),
                        _ => String::new(),
                    })
                    .collect()
            });
            p[i] = text.clone();
        } else if kind.is_real() {
            let n = match value {
                RecVal::Num(n) if n.is_finite() => *n,
                _ => return Err(format!("field \"{field}\" takes a number")),
            };
            set_f64(&mut out, o, n)?;
        } else if kind == Kind::Boolean {
            set_u16(&mut out, o, if value.truthy() { 1 } else { 0 })?;
        } else {
            let n = match value {
                RecVal::Num(n) if n.is_finite() && n.trunc() == *n => *n,
                _ => return Err(format!("field \"{field}\" takes a whole number")),
            };
            if kind == Kind::Color {
                set_u16(&mut out, o, js::to_uint32(n) as u16)?;
            } else {
                set_i32(&mut out, o, js::to_int32(n))?;
            }
        }
    }
    let pooled = match pooled {
        Some(p) => p,
        None => return Ok(out),
    };
    let fixed = fixed_size(fmt);
    let mut head = out[..out.len().min(at + fixed)].to_vec();
    let mut pool: Vec<Vec<u8>> = Vec::new();
    let mut next = fixed;
    for (k, g) in fmt.fields.iter().enumerate() {
        if !is_text(g.kind) {
            continue;
        }
        let s = encode_utf16(&pooled[k]);
        set_u32(&mut head, at + g.off, s.len() as u32)?;
        set_u32(&mut head, at + g.off + 4, next as u32)?;
        next += s.len();
        pool.push(s);
    }
    let mut parts: Vec<&[u8]> = vec![&head];
    parts.extend(pool.iter().map(|p| p.as_slice()));
    let mut whole = concat(&parts);
    let n = whole.len() as u64;
    set_u64(&mut whole, 0, n)?;
    Ok(whole)
}

/// A spec of a new or kept field (RecordFieldSpec), as the editor sends it.
pub struct FieldSpec {
    pub name: String,
    pub kind: String,
    pub value: RecVal,
    pub from: Option<String>,
}

impl FieldSpec {
    pub fn from_value(v: &Value) -> Result<FieldSpec, String> {
        let name = match v.get("name") {
            Value::Str(s) => s.clone(),
            _ => return Err(to_typescript("a field spec whose name is not text")),
        };
        let kind = match v.get("kind") {
            Value::Str(s) => s.clone(),
            _ => return Err(to_typescript("a field spec whose kind is not text")),
        };
        let from = match v.get("from") {
            Value::Undefined => None,
            Value::Str(s) => Some(s.clone()),
            _ => return Err(to_typescript("a field spec whose from is not text")),
        };
        Ok(FieldSpec { name, kind, value: RecVal::from_value(v.get("value"))?, from })
    }
}

/// `name.trim()` as JavaScript's trim.
fn js_trim(s: &str) -> &str {
    js::trim(s)
}

/// checkFieldName: `name` (of the spec at index `idx`; usize::MAX for none) must be able to name a field among `names`.
fn check_field_name(name: &str, idx: usize, names: &[String]) -> Result<(), String> {
    if name.is_empty() {
        return Err("every field needs a name".into());
    }
    if js::utf16_len(name) > MAX_FIELD_NAME {
        return Err(format!("\"{name}\" is longer than {MAX_FIELD_NAME} characters"));
    }
    let lower = name.to_lowercase();
    let same = names
        .iter()
        .enumerate()
        .filter(|(j, x)| {
            let text: &str = if *j == idx { name } else { x.as_str() };
            text.to_lowercase() == lower
        })
        .count();
    if same > 1 {
        return Err(format!("two fields are named \"{name}\""));
    }
    Ok(())
}

/// newFieldsProblem: why a new record format can't have these fields (as its checks say), or None.
pub fn new_fields_problem(specs: &[FieldSpec]) -> Result<Option<String>, String> {
    let names: Vec<String> = specs.iter().map(|s| s.name.clone()).collect();
    let run = || -> Result<(), String> {
        for (k, spec) in specs.iter().enumerate() {
            let name = js_trim(&spec.name).to_string();
            check_field_name(&name, k, &names)?;
            if new_type(&spec.kind).is_none() {
                return Err(format!("a new field can't be a {} field", spec.kind));
            }
            let kind = Kind::of(&spec.kind);
            check_value(kind.map(Some).unwrap_or(None), &name, &spec.value)?;
        }
        Ok(())
    };
    match run() {
        Ok(()) => Ok(None),
        Err(e) if rodeo_format::wasm::is_to_typescript(&e) => Err(e),
        Err(e) => Ok(Some(e)),
    }
}

/// encodeFormat: the format record `d` with its fields replaced by `specs`.
pub fn encode_format(d: &[u8], specs: &[FieldSpec]) -> Result<Vec<u8>, String> {
    let old = read_format(d)?;
    if old.parametric {
        return Err("a plug-in's parameters can't be edited as a record format".into());
    }
    if old.fields.iter().any(|f| f.kind.is_none()) {
        return Err("this format has a field Rodeo can't read, so it can't be edited".into());
    }
    let names: Vec<String> = specs.iter().map(|s| s.name.clone()).collect();
    let mut kept: Vec<String> = Vec::new();
    let mut defs: Vec<Vec<u8>> = Vec::new();
    let mut off: usize = 0;
    for (k, spec) in specs.iter().enumerate() {
        // findIndex by name: the first field with that name (-1 when there is none, or no `from`)
        let i: Option<usize> = match &spec.from {
            None => None,
            Some(from) => old.fields.iter().position(|f| f.name == *from),
        };
        let f = i.map(|i| &old.fields[i]);
        // a kept field keeps its whole definition, so a name it already has needn't pass the checks
        let name = match f {
            Some(f) if spec.name == f.name => spec.name.clone(),
            _ => js_trim(&spec.name).to_string(),
        };
        if Some(name.as_str()) != f.map(|f| f.name.as_str()) {
            check_field_name(&name, k, &names)?;
        }
        let def: Vec<u8>;
        let kind: Option<Kind>;
        if let Some(from) = &spec.from {
            let f = match f {
                Some(f) if !kept.contains(from) => f,
                _ => return Err(format!("no field \"{from}\" to keep")),
            };
            if f.kind.map(|k| k.name()) != Some(spec.kind.as_str()) {
                return Err(format!("field \"{}\" can't change its kind", f.name));
            }
            kept.push(from.clone());
            let i = i.unwrap_or(0);
            let mut dd = d[FIELDS_AT + i * FIELD_SIZE..FIELDS_AT + (i + 1) * FIELD_SIZE].to_vec();
            if name != f.name {
                for b in dd[8..].iter_mut() {
                    *b = 0;
                }
                let units = encode_utf16(&name);
                dd[8..8 + units.len()].copy_from_slice(&units);
            }
            def = dd;
            kind = f.kind;
        } else {
            let ty = match new_type(&spec.kind) {
                Some(t) => t,
                None => return Err(format!("a new field can't be a {} field", spec.kind)),
            };
            let mut dd = vec![0u8; FIELD_SIZE];
            set_u16(&mut dd, 0, ty)?;
            set_u16(&mut dd, 6, if spec.kind == "dimension" { 5 } else { 0 })?;
            let units = encode_utf16(&name);
            dd[8..8 + units.len()].copy_from_slice(&units);
            def = dd;
            kind = Kind::of(&spec.kind);
        }
        check_value(kind, &name, &spec.value)?;
        let mut def = def;
        set_u16(&mut def, 2, (off % 65536) as u16)?;
        defs.push(def);
        off += size_of(kind);
    }
    let mut head = d[..d.len().min(FIELDS_AT)].to_vec();
    set_u16(&mut head, FIELD_COUNT, (specs.len() % 65536) as u16)?;
    let mut parts: Vec<&[u8]> = vec![&head];
    parts.extend(defs.iter().map(|p| p.as_slice()));
    let mut out = concat(&parts);
    let n = out.len() as u64;
    set_u64(&mut out, 0, n)?;
    Ok(out)
}

/// The kind of a Vectorworks type code, as fieldKind gives it (a number or a text of one), or None.
pub fn field_kind(type_code: &Value) -> Result<Option<Kind>, String> {
    match type_code {
        Value::Num(n) if *n >= 0.0 && n.trunc() == *n && *n < 65536.0 => Ok(kind_of_type(*n as u32)),
        Value::Num(_) | Value::Undefined | Value::Null | Value::Bool(_) => Ok(None),
        _ => Err(to_typescript("a type code that is not a number")),
    }
}

/// encodePluginFormat: the format record `d` holding a plug-in's parameters, each of its own type.
pub fn encode_plugin_format(d: &[u8], specs: &[(Value, FieldSpec)]) -> Result<Vec<u8>, String> {
    let names: Vec<String> = specs.iter().map(|(_, s)| s.name.clone()).collect();
    let mut defs: Vec<Vec<u8>> = Vec::new();
    let mut off: usize = 0;
    for (type_value, spec) in specs {
        let kind = match type_value {
            Value::Num(n) if *n >= 0.0 && n.trunc() == *n && *n < 65536.0 => kind_of_type(*n as u32),
            Value::Num(_) | Value::Undefined | Value::Null | Value::Bool(_) => None,
            _ => return Err(to_typescript("a plug-in parameter whose type is not a number")),
        };
        let kind = match kind {
            Some(k) => k,
            None => return Err(format!("a plug-in parameter can't be of type {}", type_text(type_value))),
        };
        check_field_name(&spec.name, usize::MAX, &names)?;
        check_value(Some(kind), &spec.name, &spec.value)?;
        let mut def = vec![0u8; FIELD_SIZE];
        let ty = match type_value {
            Value::Num(n) => js::to_uint32(*n) as u16,
            _ => 0,
        };
        set_u16(&mut def, 0, ty)?;
        set_u16(&mut def, 2, (off % 65536) as u16)?;
        set_u16(&mut def, 6, if kind == Kind::Dimension { 5 } else { 0 })?;
        let units = encode_utf16(&spec.name);
        def[8..8 + units.len()].copy_from_slice(&units);
        defs.push(def);
        off += size_of(Some(kind));
    }
    let mut head = d[..d.len().min(FIELDS_AT)].to_vec();
    set_u16(&mut head, FIELD_COUNT, (specs.len() % 65536) as u16)?;
    let flags = u16(&head, FORMAT_PLUGIN + 2)?;
    set_u16(&mut head, FORMAT_PLUGIN, 1)?;
    set_u16(&mut head, FORMAT_PLUGIN + 2, flags | 1)?;
    let mut parts: Vec<&[u8]> = vec![&head];
    parts.extend(defs.iter().map(|p| p.as_slice()));
    let mut out = concat(&parts);
    let n = out.len() as u64;
    set_u64(&mut out, 0, n)?;
    Ok(out)
}

/// `${spec.type}` for the error message: a number as JavaScript writes it, a text as it is.
fn type_text(v: &Value) -> String {
    match v {
        Value::Num(n) => js::num_to_string(*n),
        Value::Bool(b) => b.to_string(),
        _ => "undefined".into(),
    }
}

/// encodeRecord: a record of format `fmt` holding `values` (in field order), keeping `d`'s header. With `old` (`d`'s
/// format) and `from` (each field's index there, or -1 for a new one), a kept field starts from its old bytes.
pub fn encode_record(d: &[u8], fmt: &FormatDef, values: &[RecVal], old: Option<&FormatDef>, from: Option<&[f64]>) -> Result<Vec<u8>, String> {
    if d.len() < RECORD_FLAGS {
        return Err("not a record".into());
    }
    let n = if u16(d, RECORD_COUNT)? == 0 { 0 } else { fmt.fields.len() };
    let fixed = fmt.fields.iter().map(|f| f.off + size_of(f.kind)).max().unwrap_or(0);
    let at = RECORD_FLAGS + n;
    let mut head = vec![0u8; at + fixed];
    head[..RECORD_COUNT].copy_from_slice(&d[..RECORD_COUNT]);
    set_u16(&mut head, RECORD_COUNT, n as u16)?;
    let mut pool: Vec<Vec<u8>> = Vec::new();
    let mut next = fixed;
    let was = if old.is_some() { values_at(d)? } else { 0 };
    for (i, f) in fmt.fields.iter().enumerate() {
        let kind = f.kind;
        let v = values.get(i).cloned().unwrap_or(RecVal::Other(false));
        check_value(kind, &f.name, &v)?;
        let o = at + f.off;
        // the old field this one keeps (from[i] >= 0 and an index of the old format: a whole number in range)
        let g: Option<&FieldDef> = match (old, from.and_then(|fr| fr.get(i).copied())) {
            (Some(old), Some(fi)) if fi >= 0.0 => js::index_of(fi, old.fields.len()).map(|j| &old.fields[j]),
            _ => None,
        };
        if let Some(g) = g {
            if was + g.off + size_of(kind) <= d.len() {
                let size = size_of(kind);
                head[o..o + size].copy_from_slice(&d[was + g.off..was + g.off + size]);
                // an unchanged value keeps its bytes as they were (a true stored as other than 1, say)
                let same = if is_real(kind) {
                    rf64(&head, o)? == num_of(&v)
                } else if is_boolean(kind) {
                    (u16(&head, o)? != 0) == bool_of(&v)
                } else if is_color(kind) {
                    u16(&head, o)? as f64 == num_of(&v)
                } else {
                    !is_text(kind) && ri32(&head, o)? as f64 == num_of(&v)
                };
                if same {
                    continue;
                }
            }
        }
        if is_text(kind) {
            let s = match &v {
                RecVal::Str(s) => encode_utf16(s),
                _ => encode_utf16(""),
            };
            set_u32(&mut head, o, s.len() as u32)?;
            set_u32(&mut head, o + 4, next as u32)?;
            next += s.len();
            pool.push(s);
        } else if is_real(kind) {
            set_f64(&mut head, o, num_of(&v))?;
        } else if is_boolean(kind) {
            set_u16(&mut head, o, if v.truthy() { 1 } else { 0 })?;
        } else if is_color(kind) {
            set_u16(&mut head, o, js::to_uint32(num_of(&v)) as u16)?;
        } else {
            set_i32(&mut head, o, js::to_int32(num_of(&v)))?;
        }
    }
    let mut parts: Vec<&[u8]> = vec![&head];
    parts.extend(pool.iter().map(|p| p.as_slice()));
    let mut out = concat(&parts);
    let n = out.len() as u64;
    set_u64(&mut out, 0, n)?;
    Ok(out)
}

/// The number a checked value holds (checkValue has already made it one for every kind that reads it).
fn num_of(v: &RecVal) -> f64 {
    match v {
        RecVal::Num(n) => *n,
        _ => f64::NAN,
    }
}

fn bool_of(v: &RecVal) -> bool {
    matches!(v, RecVal::Bool(true))
}
