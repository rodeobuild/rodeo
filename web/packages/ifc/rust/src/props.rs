//! The property lines of a STEP file read in one pass over its bytes: IfcRelDefinesByProperties, IfcPropertySet and
//! IfcPropertySingleValue. web-ifc hands each line over as a JavaScript object, and for a big file that handover is
//! most of the open's cost (the lines are read in the reader's property pass, read.ts). Here each line's few attributes
//! go out as flat arrays: the ids, the references, and the strings in one text. A line whose attributes are anything
//! this pass doesn't read exactly (an escaped string, a non-ASCII byte, a typed value outside the list, a complex
//! entity, a repeated id) is left out, and web-ifc reads it as before.

use rodeo_format::value::Obj;
use rodeo_format::Value;

/// The three kinds of line the pass reads.
const REL_DEFINES: u8 = 1;
const PSET: u8 = 2;
const SINGLE: u8 = 3;

/// A nominal value's kinds: none ($), a string, a boolean, a number (its STEP text, read by the TypeScript as web-ifc does).
const NOM_NONE: f64 = 0.0;
const NOM_STRING: f64 = 1.0;
const NOM_BOOL: f64 = 2.0;
const NOM_NUMBER: f64 = 3.0;

/// The typed values read: their STEP type, and what kind of literal they take.
#[derive(Clone, Copy, PartialEq)]
#[derive(Debug)]
enum Lit {
    /// a string (IfcLabel('x')): the text as it is, ASCII with no quote or backslash
    Text,
    /// a real number (IfcLengthMeasure(1.5)): the token's text
    Real,
    /// an integer (IfcInteger(2)): digits with an optional sign
    Integer,
    /// IfcBoolean(.T.) and IfcBoolean(.F.)
    Boolean,
}

const TYPED: &[(&str, Lit)] = &[
    ("IFCLABEL", Lit::Text),
    ("IFCTEXT", Lit::Text),
    ("IFCIDENTIFIER", Lit::Text),
    ("IFCDESCRIPTIVEMEASURE", Lit::Text),
    ("IFCLENGTHMEASURE", Lit::Real),
    ("IFCPOSITIVELENGTHMEASURE", Lit::Real),
    ("IFCAREAMEASURE", Lit::Real),
    ("IFCVOLUMEMEASURE", Lit::Real),
    ("IFCPLANEANGLEMEASURE", Lit::Real),
    ("IFCPOSITIVEPLANEANGLEMEASURE", Lit::Real),
    ("IFCMASSMEASURE", Lit::Real),
    ("IFCTHERMODYNAMICTEMPERATUREMEASURE", Lit::Real),
    ("IFCREAL", Lit::Real),
    ("IFCNUMERICMEASURE", Lit::Real),
    ("IFCPOSITIVERATIOMEASURE", Lit::Real),
    ("IFCRATIOMEASURE", Lit::Real),
    ("IFCMONETARYMEASURE", Lit::Real),
    ("IFCTIMEMEASURE", Lit::Real),
    ("IFCFREQUENCYMEASURE", Lit::Real),
    ("IFCPOWERMEASURE", Lit::Real),
    ("IFCFORCEMEASURE", Lit::Real),
    ("IFCPRESSUREMEASURE", Lit::Real),
    ("IFCCOUNTMEASURE", Lit::Integer),
    ("IFCINTEGER", Lit::Integer),
    ("IFCBOOLEAN", Lit::Boolean),
];

/// One attribute of a line, as the pass reads it.
#[derive(Debug)]
enum Field<'a> {
    Null,
    Ref(u32),
    /// a string, the text between its quotes, checked to be plain ASCII
    Str(&'a str),
    /// a list of references (a `$` in it is skipped, as web-ifc's references are)
    List(Vec<u32>),
    /// a typed value: its type (upper case) and its literal's text
    Typed(&'static str, Lit, &'a str),
}

/// The output: flat arrays, one entry per accepted line; strings are pieces of one text joined by newlines.
#[derive(Default)]
struct Out {
    id: Vec<f64>,
    code: Vec<f64>,
    def: Vec<f64>,
    list_at: Vec<f64>,
    list: Vec<f64>,
    name: Vec<f64>,
    nominal: Vec<f64>,
    type_name: Vec<f64>,
    payload: Vec<f64>,
    /// the strings, a newline between each two, and how many there are
    text: String,
    strings: usize,
}

impl Out {
    fn string(&mut self, s: &str) -> f64 {
        if self.strings > 0 {
            self.text.push('\n');
        }
        self.text.push_str(s);
        self.strings += 1;
        (self.strings - 1) as f64
    }
}

/// The data section's start (after the header's ENDSEC;) and its end, or None when the file has no data section.
fn data_range(bytes: &[u8]) -> Option<(usize, usize)> {
    let header = find(bytes, 0, b"HEADER;")?;
    let header_end = find(bytes, header, b"ENDSEC;")?;
    let data = find(bytes, header_end, b"DATA;")?;
    Some((data + 5, bytes.len()))
}

fn find(bytes: &[u8], from: usize, needle: &[u8]) -> Option<usize> {
    bytes[from..].windows(needle.len()).position(|w| w == needle).map(|p| p + from)
}

fn is_space(b: u8) -> bool {
    matches!(b, b' ' | b'\t' | b'\n' | b'\r' | 0x0b | 0x0c)
}

/// The position after the spaces and comments from `p`.
fn skip_space(bytes: &[u8], mut p: usize) -> usize {
    loop {
        while p < bytes.len() && is_space(bytes[p]) {
            p += 1;
        }
        if p + 1 < bytes.len() && bytes[p] == b'/' && bytes[p + 1] == b'*' {
            match find(bytes, p + 2, b"*/") {
                Some(end) => p = end + 2,
                None => return bytes.len(),
            }
        } else {
            return p;
        }
    }
}

/// The position of the `)` or `;` that ends the record, from `p` (inside its brackets): strings and comments are passed.
/// `close` is the byte that ends it at depth zero.
fn record_end(bytes: &[u8], mut p: usize, close: u8) -> Option<usize> {
    let mut depth = 0i32;
    while p < bytes.len() {
        match bytes[p] {
            b'\'' => {
                p += 1;
                loop {
                    if p >= bytes.len() {
                        return None;
                    }
                    if bytes[p] == b'\'' {
                        if p + 1 < bytes.len() && bytes[p + 1] == b'\'' {
                            p += 2;
                            continue;
                        }
                        break;
                    }
                    p += 1;
                }
            }
            b'/' if p + 1 < bytes.len() && bytes[p + 1] == b'*' => {
                p = find(bytes, p + 2, b"*/")? + 1;
            }
            b'(' => depth += 1,
            b')' => {
                if depth == 0 && close == b')' {
                    return Some(p);
                }
                depth -= 1;
            }
            b';' if depth == 0 && close == b';' => return Some(p),
            _ => {}
        }
        p += 1;
    }
    None
}

/// Whether one of the word's eight bytes is `b`, eight copies of which are `all` (no false answers either way).
#[inline(always)]
fn holds(word: u64, all: u64) -> bool {
    let x = word ^ all;
    x.wrapping_sub(0x0101_0101_0101_0101) & !x & 0x8080_8080_8080_8080 != 0
}

const QUOTES: u64 = 0x2727_2727_2727_2727;
const SLASHES: u64 = 0x2f2f_2f2f_2f2f_2f2f;
const SEMIS: u64 = 0x3b3b_3b3b_3b3b_3b3b;

/// The position of the `;` that ends the record `p` is in, strings and comments passed: eight bytes at a time, as most of
/// a file is the numbers of its geometry, which nothing here reads.
fn past_record(bytes: &[u8], mut p: usize) -> Option<usize> {
    loop {
        while let Some(w) = bytes.get(p..p + 8) {
            let w = u64::from_le_bytes([w[0], w[1], w[2], w[3], w[4], w[5], w[6], w[7]]);
            if holds(w, SEMIS) || holds(w, QUOTES) || holds(w, SLASHES) {
                break;
            }
            p += 8;
        }
        while p < bytes.len() && !matches!(bytes[p], b';' | b'\'' | b'/') {
            p += 1;
        }
        match *bytes.get(p)? {
            b';' => return Some(p),
            // to the closing quote; a doubled one opens the next string at once, which comes to the same
            b'\'' => p += 1 + bytes[p + 1..].iter().position(|&b| b == b'\'')? + 1,
            _ if bytes.get(p + 1) == Some(&b'*') => p = find(bytes, p + 2, b"*/")? + 2,
            _ => p += 1,
        }
    }
}

/// The text's top-level comma-separated parts (inside its brackets and strings the commas don't count).
fn split_fields(text: &str) -> Option<Vec<&str>> {
    let bytes = text.as_bytes();
    let mut out = Vec::new();
    let mut depth = 0i32;
    let mut start = 0usize;
    let mut p = 0usize;
    while p < bytes.len() {
        match bytes[p] {
            b'\'' => {
                p += 1;
                loop {
                    if p >= bytes.len() {
                        return None;
                    }
                    if bytes[p] == b'\'' {
                        if p + 1 < bytes.len() && bytes[p + 1] == b'\'' {
                            p += 2;
                            continue;
                        }
                        break;
                    }
                    p += 1;
                }
            }
            b'(' => depth += 1,
            b')' => depth -= 1,
            b',' if depth == 0 => {
                out.push(&text[start..p]);
                start = p + 1;
            }
            _ => {}
        }
        if depth < 0 {
            return None;
        }
        p += 1;
    }
    if depth != 0 {
        return None;
    }
    out.push(&text[start..]);
    Some(out)
}

/// A string literal's content when the field is exactly one plain string: printable ASCII, no quote and no backslash.
fn plain_string(field: &str) -> Option<&str> {
    let inner = field.strip_prefix('\'')?.strip_suffix('\'')?;
    if inner.bytes().all(|b| (0x20..=0x7e).contains(&b) && b != b'\'' && b != b'\\') {
        Some(inner)
    } else {
        None
    }
}

fn ref_id(field: &str) -> Option<u32> {
    let digits = field.strip_prefix('#')?;
    if digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    digits.parse::<u32>().ok()
}

/// A number token as the TypeScript reads it: an optional sign, digits with an optional point and exponent (STEP's 1.E-3 too).
fn is_real_text(s: &str) -> bool {
    let b = s.as_bytes();
    let mut i = 0;
    if i < b.len() && (b[i] == b'+' || b[i] == b'-') {
        i += 1;
    }
    let mut digits = 0;
    while i < b.len() && b[i].is_ascii_digit() {
        i += 1;
        digits += 1;
    }
    if i < b.len() && b[i] == b'.' {
        i += 1;
        while i < b.len() && b[i].is_ascii_digit() {
            i += 1;
            digits += 1;
        }
    }
    if digits == 0 {
        return false;
    }
    if i < b.len() && (b[i] == b'E' || b[i] == b'e') {
        i += 1;
        if i < b.len() && (b[i] == b'+' || b[i] == b'-') {
            i += 1;
        }
        let exp_start = i;
        while i < b.len() && b[i].is_ascii_digit() {
            i += 1;
        }
        if i == exp_start {
            return false;
        }
    }
    i == b.len()
}

fn is_integer_text(s: &str) -> bool {
    let body = s.strip_prefix(['+', '-']).unwrap_or(s);
    !body.is_empty() && body.bytes().all(|b| b.is_ascii_digit())
}

fn field(text: &str) -> Option<Field<'_>> {
    let t = text.trim_matches(|c: char| c.is_ascii_whitespace());
    if t == "$" {
        return Some(Field::Null);
    }
    if t.starts_with('#') {
        return ref_id(t).map(Field::Ref);
    }
    if t.starts_with('\'') {
        return plain_string(t).map(Field::Str);
    }
    if let Some(inner) = t.strip_prefix('(').and_then(|r| r.strip_suffix(')')) {
        let mut ids = Vec::new();
        if inner.trim().is_empty() {
            return Some(Field::List(ids));
        }
        for item in split_fields(inner)? {
            let item = item.trim_matches(|c: char| c.is_ascii_whitespace());
            if item == "$" {
                continue;
            }
            ids.push(ref_id(item)?);
        }
        return Some(Field::List(ids));
    }
    // a typed value: TYPE(literal), the type named in the list above
    let open = t.find('(')?;
    let name = &t[..open];
    let literal = t[open + 1..].strip_suffix(')')?.trim_matches(|c: char| c.is_ascii_whitespace());
    let (typed, lit) = TYPED.iter().find(|(n, _)| *n == name).copied()?;
    let ok = match lit {
        // the literal is a quoted string: its text, checked as the plain strings are
        Lit::Text => return plain_string(literal).map(|text| Field::Typed(typed, lit, text)),
        Lit::Real => is_real_text(literal),
        Lit::Integer => is_integer_text(literal),
        Lit::Boolean => literal == ".T." || literal == ".F.",
    };
    if ok {
        Some(Field::Typed(typed, lit, literal))
    } else {
        None
    }
}

/// The line's attribute fields, or None when it has another number of them (it is then left to web-ifc).
fn attributes(args: &str, count: usize) -> Option<Vec<Field<'_>>> {
    let parts = split_fields(args)?;
    if parts.len() != count {
        return None;
    }
    parts.into_iter().map(field).collect()
}

/// Reads the data section's lines of the three kinds, in the order they are in the file.
pub fn scan(bytes: &[u8]) -> Result<Value, String> {
    let mut out = Out::default();
    let Some((start, end)) = data_range(bytes) else {
        return Ok(empty());
    };
    let mut ids: Vec<u32> = Vec::new();
    let mut p = start;
    loop {
        p = skip_space(bytes, p);
        if p >= end || bytes[p] != b'#' {
            // a line that isn't a #id = record: the end of the data (ENDSEC;) or something this pass doesn't read
            if p < end && bytes[p..].starts_with(b"ENDSEC") {
                break;
            }
            if p >= end {
                break;
            }
            // skip to the record's end and go on
            match record_end(bytes, p, b';') {
                Some(semi) => {
                    p = semi + 1;
                    continue;
                }
                None => break,
            }
        }
        let id_start = p + 1;
        let mut q = id_start;
        while q < end && bytes[q].is_ascii_digit() {
            q += 1;
        }
        let id = std::str::from_utf8(&bytes[id_start..q]).ok().and_then(|s| s.parse::<u32>().ok());
        q = skip_space(bytes, q);
        if q >= end || bytes[q] != b'=' {
            break;
        }
        q = skip_space(bytes, q + 1);
        if q >= end {
            break;
        }
        if bytes[q] == b'(' {
            // a complex entity: several records in one, read by web-ifc
            match record_end(bytes, q, b';') {
                Some(semi) => {
                    p = semi + 1;
                    continue;
                }
                None => break,
            }
        }
        let name_start = q;
        while q < end && (bytes[q].is_ascii_uppercase() || bytes[q].is_ascii_digit() || bytes[q] == b'_') {
            q += 1;
        }
        let type_name = &bytes[name_start..q];
        q = skip_space(bytes, q);
        if q >= end || bytes[q] != b'(' {
            break;
        }
        let code = match type_name {
            b"IFCRELDEFINESBYPROPERTIES" => REL_DEFINES,
            b"IFCPROPERTYSET" => PSET,
            b"IFCPROPERTYSINGLEVALUE" => SINGLE,
            _ => match past_record(bytes, q + 1) {
                Some(semi) => {
                    p = semi + 1;
                    continue;
                }
                None => break,
            },
        };
        let args_start = q + 1;
        let Some(args_close) = record_end(bytes, args_start, b')') else { break };
        let after = skip_space(bytes, args_close + 1);
        if after >= end || bytes[after] != b';' {
            break;
        }
        p = after + 1;
        let Some(id) = id else { continue };
        ids.push(id);
        let Ok(args) = std::str::from_utf8(&bytes[args_start..args_close]) else { continue };
        accept(&mut out, id, code, args);
    }
    // a line id given twice (an invalid file): web-ifc picks between them, so the pass gives the file to web-ifc
    ids.sort_unstable();
    if ids.windows(2).any(|w| w[0] == w[1]) {
        return Ok(empty());
    }
    Ok(to_value(out))
}

/// Adds one line to the output when every attribute it has is one the pass reads exactly.
fn accept(out: &mut Out, id: u32, code: u8, args: &str) {
    match code {
        REL_DEFINES => {
            // GlobalId, OwnerHistory, Name, Description, RelatedObjects, RelatingPropertyDefinition
            let Some(f) = attributes(args, 6) else { return };
            let (Field::List(objects), def) = (&f[4], &f[5]) else { return };
            let def = match def {
                Field::Ref(r) => *r as f64,
                Field::Null => -1.0,
                _ => return,
            };
            out.id.push(id as f64);
            out.code.push(code as f64);
            out.def.push(def);
            out.list_at.push(out.list.len() as f64);
            out.list.extend(objects.iter().map(|r| *r as f64));
            out.name.push(-1.0);
            out.nominal.push(NOM_NONE);
            out.type_name.push(-1.0);
            out.payload.push(0.0);
        }
        PSET => {
            // GlobalId, OwnerHistory, Name, Description, HasProperties
            let Some(f) = attributes(args, 5) else { return };
            let Field::List(props) = &f[4] else { return };
            let name = match &f[2] {
                Field::Str(s) => out.string(s),
                Field::Null => -1.0,
                _ => return,
            };
            out.id.push(id as f64);
            out.code.push(code as f64);
            out.def.push(-1.0);
            out.list_at.push(out.list.len() as f64);
            out.list.extend(props.iter().map(|r| *r as f64));
            out.name.push(name);
            out.nominal.push(NOM_NONE);
            out.type_name.push(-1.0);
            out.payload.push(0.0);
        }
        SINGLE => {
            // Name, Description, NominalValue, Unit
            let Some(f) = attributes(args, 4) else { return };
            let name = match &f[0] {
                Field::Str(s) => out.string(s),
                Field::Null => -1.0,
                _ => return,
            };
            let (nominal, type_name, payload) = match &f[2] {
                Field::Null => (NOM_NONE, -1.0, 0.0),
                Field::Typed(typed, lit, literal) => {
                    let t = out.string(typed);
                    match lit {
                        Lit::Text => (NOM_STRING, t, out.string(literal)),
                        Lit::Real | Lit::Integer => (NOM_NUMBER, t, out.string(literal)),
                        Lit::Boolean => (NOM_BOOL, t, if *literal == ".T." { 1.0 } else { 0.0 }),
                    }
                }
                _ => return,
            };
            out.id.push(id as f64);
            out.code.push(code as f64);
            out.def.push(-1.0);
            out.list_at.push(out.list.len() as f64);
            out.name.push(name);
            out.nominal.push(nominal);
            out.type_name.push(type_name);
            out.payload.push(payload);
        }
        _ => {}
    }
}

fn to_value(mut out: Out) -> Value {
    out.list_at.push(out.list.len() as f64);
    Value::Obj(
        Obj::new()
            .set("id", Value::Nums(out.id))
            .set("code", Value::Nums(out.code))
            .set("def", Value::Nums(out.def))
            .set("listAt", Value::Nums(out.list_at))
            .set("list", Value::Nums(out.list))
            .set("name", Value::Nums(out.name))
            .set("nominal", Value::Nums(out.nominal))
            .set("typeName", Value::Nums(out.type_name))
            .set("payload", Value::Nums(out.payload))
            .set("text", Value::Str(out.text))
            .0,
    )
}

fn empty() -> Value {
    to_value(Out::default())
}
