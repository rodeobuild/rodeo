//! lasVlr.ts in Rust: the variable-length records' readers (the classification lookup, the extra bytes descriptions,
//! the WKT's first length unit and its vertical system) and the byte readers the LAS reader uses. Text is UTF-8 as
//! TextDecoder reads it. A WKT is searched by UTF-16 positions in the TypeScript; here it is searched by bytes, which
//! give the same parts because every position searched for is at an ASCII letter.

use rodeo_format::js;
use rodeo_format::{Obj, Value};

/// One variable-length record (or extended one): its user ID (as its text), record ID and data.
pub struct Rec<'a> {
    pub user: String,
    pub id: u16,
    pub data: &'a [u8],
}

pub fn u16le(b: &[u8], at: usize) -> u16 {
    u16::from_le_bytes([b[at], b[at + 1]])
}

pub fn u32le(b: &[u8], at: usize) -> u32 {
    u32::from_le_bytes([b[at], b[at + 1], b[at + 2], b[at + 3]])
}

pub fn i32le(b: &[u8], at: usize) -> i32 {
    i32::from_le_bytes([b[at], b[at + 1], b[at + 2], b[at + 3]])
}

pub fn f64le(b: &[u8], at: usize) -> f64 {
    let mut a = [0u8; 8];
    a.copy_from_slice(&b[at..at + 8]);
    f64::from_le_bytes(a)
}

/// A 64-bit unsigned field as a number: `Number(dv.getBigUint64(at, true))`, rounded to nearest as JavaScript rounds.
pub fn u64f(b: &[u8], at: usize) -> f64 {
    let mut a = [0u8; 8];
    a.copy_from_slice(&b[at..at + 8]);
    u64::from_le_bytes(a) as f64
}

/// vlrText (lasVlr.ts): the text at `at`, up to `len` bytes, with its NUL and space padding taken off.
pub fn vlr_text(bytes: &[u8], at: usize, len: usize) -> String {
    let mut end = (at + len).min(bytes.len());
    while end > at && (bytes[end - 1] == 0 || bytes[end - 1] == 32) {
        end -= 1;
    }
    if end <= at {
        return String::new();
    }
    js::decode_utf8(&bytes[at..end])
}

/// classLookup: the classification names by code (only the codes with a name), in the order a Map keeps them.
pub fn class_lookup(data: &[u8]) -> Value {
    let mut names: Vec<Option<String>> = vec![None; 256];
    let mut order: Vec<usize> = Vec::new();
    let mut at = 0;
    while at + 16 <= data.len() {
        let name = vlr_text(data, at + 1, 15);
        if !name.is_empty() {
            let code = data[at] as usize;
            if names[code].is_none() {
                order.push(code);
            }
            names[code] = Some(name);
        }
        at += 16;
    }
    Value::Map(
        order
            .into_iter()
            .map(|c| (Value::Num(c as f64), Value::Str(names[c].take().unwrap_or_default())))
            .collect(),
    )
}

/// extraBytesDescriptions: each entry's name, type, description and first scale and offset.
pub fn extra_bytes_descriptions(data: &[u8]) -> Value {
    let mut out = Vec::new();
    let mut at = 0;
    while at + 192 <= data.len() {
        let entry = Obj::new()
            .set("name", vlr_text(data, at + 4, 32))
            .set("type", data[at + 2] as f64)
            .set("description", vlr_text(data, at + 160, 32))
            .set("scale", f64le(data, at + 112))
            .set("offset", f64le(data, at + 136));
        out.push(Value::Obj(entry.0));
        at += 192;
    }
    Value::Arr(out)
}

/// Whether ASCII `needle` is in `hay` ignoring ASCII case (a /i regex's test, for these ASCII words: no non-ASCII
/// character case-folds to ASCII in a regex without the u flag).
fn contains_ci(hay: &str, needle: &str) -> bool {
    let h = hay.as_bytes();
    let n = needle.as_bytes();
    h.len() >= n.len() && (0..=h.len() - n.len()).any(|i| h[i..i + n.len()].eq_ignore_ascii_case(n))
}

fn skip_ws(wkt: &str, mut at: usize) -> usize {
    while let Some(c) = wkt[at..].chars().next() {
        if !js::is_space(c) {
            break;
        }
        at += c.len_utf8();
    }
    at
}

/// The rest of a UNIT match from `p`, as /\s*\[\s*"([^"]+)"\s*,\s*([0-9.eE+-]+)/ reads it: the name, the number's text
/// and where the match ends (a byte index).
fn unit_at(wkt: &str, p: usize) -> Option<(&str, &str, usize)> {
    let mut at = skip_ws(wkt, p);
    if !wkt[at..].starts_with('[') {
        return None;
    }
    at = skip_ws(wkt, at + 1);
    if !wkt[at..].starts_with('"') {
        return None;
    }
    let name_start = at + 1;
    let close = name_start + wkt[name_start..].find('"')?;
    if close == name_start {
        return None;
    }
    let name = &wkt[name_start..close];
    at = skip_ws(wkt, close + 1);
    if !wkt[at..].starts_with(',') {
        return None;
    }
    let value_start = skip_ws(wkt, at + 1);
    let value_len = wkt[value_start..]
        .bytes()
        .take_while(|&c| c.is_ascii_digit() || c == b'.' || c == b'e' || c == b'E' || c == b'+' || c == b'-')
        .count();
    if value_len == 0 {
        return None;
    }
    let value_end = value_start + value_len;
    Some((name, &wkt[value_start..value_end], value_end))
}

/// The (name, number text) of each UNIT in `wkt`, as /(?:LENGTH)?UNIT\s*\[.../g finds them, in order.
fn unit_matches(wkt: &str) -> Vec<(&str, &str)> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < wkt.len() {
        let rest = &wkt[i..];
        let after = if rest.starts_with("LENGTHUNIT") {
            Some(i + 10)
        } else if rest.starts_with("UNIT") {
            Some(i + 4)
        } else {
            None
        };
        if let Some((name, value, end)) = after.and_then(|p| unit_at(wkt, p)) {
            out.push((name, value));
            i = end;
            continue;
        }
        i += rest.chars().next().map_or(1, |c| c.len_utf8());
    }
    out
}

/// wktLinearUnit: the first length UNIT in a WKT text that is not an angle, as metres per unit and its name.
pub fn wkt_linear_unit(wkt: &str) -> Option<(f64, String)> {
    for (unit_name, value) in unit_matches(wkt) {
        if ["degree", "radian", "grad", "arc", "second", "minute"].iter().any(|w| contains_ci(unit_name, w)) {
            continue;
        }
        let m = js::to_number(value);
        if !(m > 0.0) {
            return None;
        }
        let name = if contains_ci(unit_name, "us survey") {
            "US survey feet".to_string()
        } else if contains_ci(unit_name, "foot") || contains_ci(unit_name, "feet") {
            "feet".to_string()
        } else if m == 1.0 {
            "metres".to_string()
        } else {
            unit_name.to_string()
        };
        return Some((m, name));
    }
    None
}

/// The byte index of the first `VERT(_CS|CRS)\s*\[` in `wkt`, if any.
pub fn find_vert(wkt: &str) -> Option<usize> {
    for (i, _) in wkt.char_indices() {
        let rest = &wkt[i..];
        if rest.starts_with("VERT_CS") || rest.starts_with("VERTCRS") {
            let at = skip_ws(wkt, i + 7);
            if wkt[at..].starts_with('[') {
                return Some(i);
            }
        }
    }
    None
}
