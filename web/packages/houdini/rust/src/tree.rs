//! The value tree of a Houdini file, as read.ts's `Json` (JSON text by JSON.parse's grammar, read here without
//! recursion so a file may nest as deep as it likes until the depth check), and read.ts's helpers over it: fields,
//! str, numbers, and JavaScript's Number() and String() of a value. A key is a list of UTF-16 units, so a key with a
//! lone surrogate matches as it does in JavaScript. An object keeps its last value for a key; its order is never read.

use rodeo_format::js;
use std::collections::HashMap;

#[derive(Clone, Debug)]
pub enum Json {
    Null,
    Bool(bool),
    Num(f64),
    Str(Vec<u16>),
    Arr(Vec<Json>),
    /// an object's entries, its keys unique (see `unique`), in the order the reader reads them in
    Obj(Vec<(Vec<u16>, Json)>),
}

/// How deep lists and maps may nest before the recursive walks risk the wasm stack. Past it the module panics, which
/// traps (panic = "abort"); the slot then falls back to read.ts, which reads the file as it always has.
pub const MAX_DEPTH: usize = 1000;

pub fn utf16(s: &str) -> Vec<u16> {
    s.encode_utf16().collect()
}

/// The text of UTF-16 units, a lone surrogate as U+FFFD (only for messages and text that JavaScript reads as numbers
/// or names by their own rules, which a replacement character does not change).
pub fn lossy(units: &[u16]) -> String {
    if units.iter().all(|&u| u < 0x80) {
        return units.iter().map(|&u| u as u8 as char).collect();
    }
    String::from_utf16_lossy(units)
}

/// JavaScript's Number(v) of a value.
pub fn to_number(v: &Json) -> f64 {
    match v {
        Json::Null => 0.0,
        Json::Bool(b) => {
            if *b {
                1.0
            } else {
                0.0
            }
        }
        Json::Num(n) => *n,
        Json::Str(s) => js::to_number(&lossy(s)),
        Json::Arr(_) | Json::Obj(_) => js::to_number(&js_string(v)),
    }
}

/// JavaScript's String(v) of a value that is not null (a list joins its items with commas, null items as "").
pub fn js_string(v: &Json) -> String {
    match v {
        Json::Null => "null".to_string(),
        Json::Bool(b) => b.to_string(),
        Json::Num(n) => js::num_to_string(*n),
        Json::Str(s) => lossy(s),
        Json::Arr(items) => items
            .iter()
            .map(|x| if matches!(x, Json::Null) { String::new() } else { js_string(x) })
            .collect::<Vec<_>>()
            .join(","),
        Json::Obj(_) => "[object Object]".to_string(),
    }
}

/// The fields of a flat key-and-value list, or of an object map (read.ts's fields), as a lookup. Not a map: a primitive
/// has two or three fields, and building a map of them for every primitive cost more than reading them. An object's
/// entries are borrowed as they are (its keys are unique); a flat list's later pair for a key wins, as a Map's set does.
pub enum Fields<'a> {
    Entries(&'a [(Vec<u16>, Json)]),
    Pairs(Vec<(&'a [u16], &'a Json)>),
}

impl Default for Fields<'_> {
    fn default() -> Self {
        Fields::Pairs(Vec::new())
    }
}

impl<'a> Fields<'a> {
    /// The value of a key written in the source; None where JavaScript's Map gives undefined.
    pub fn get(&self, key: &str) -> Option<&'a Json> {
        match self {
            Fields::Entries(o) => o.iter().find(|(k, _)| k.iter().copied().eq(key.encode_utf16())).map(|(_, v)| v),
            Fields::Pairs(p) => p.iter().rev().find(|(k, _)| k.iter().copied().eq(key.encode_utf16())).map(|(_, v)| *v),
        }
    }

    /// Whether the map has the key written in the source.
    pub fn has(&self, key: &str) -> bool {
        self.get(key).is_some()
    }
}

pub fn fields(v: Option<&Json>) -> Fields<'_> {
    match v {
        Some(Json::Arr(a)) => {
            let mut pairs = Vec::new();
            let mut i = 0;
            while i + 1 < a.len() {
                if let Json::Str(k) = &a[i] {
                    pairs.push((k.as_slice(), &a[i + 1]));
                }
                i += 2;
            }
            Fields::Pairs(pairs)
        }
        Some(Json::Obj(o)) => Fields::Entries(o),
        _ => Fields::default(),
    }
}

/// `m.get(key)` for a key written in the source: None where JavaScript's Map gives undefined.
pub fn at<'a>(m: &Fields<'a>, key: &str) -> Option<&'a Json> {
    m.get(key)
}

/// `v ?? d`: a null is nullish, like an undefined.
pub fn nn(v: Option<&Json>) -> Option<&Json> {
    match v {
        Some(Json::Null) | None => None,
        Some(x) => Some(x),
    }
}

/// Number(v) of an optional value: undefined is NaN.
pub fn num(v: Option<&Json>) -> f64 {
    match v {
        None => f64::NAN,
        Some(x) => to_number(x),
    }
}

/// Number(v ?? d).
pub fn num_or(v: Option<&Json>, d: f64) -> f64 {
    match nn(v) {
        None => d,
        Some(x) => to_number(x),
    }
}

/// read.ts's str(v): the text of a string, "" for anything else.
pub fn text_of(v: Option<&Json>) -> Vec<u16> {
    match v {
        Some(Json::Str(s)) => s.clone(),
        _ => Vec::new(),
    }
}

/// read.ts's str(v) as a Rust string (lossy for a lone surrogate, which only names and messages carry).
pub fn str_of(v: Option<&Json>) -> String {
    lossy(&text_of(v))
}

/// `typeof v === "string" && v === s`.
pub fn is_text(v: Option<&Json>, s: &str) -> bool {
    matches!(v, Some(Json::Str(u)) if u.iter().copied().eq(s.encode_utf16()))
}

/// Every number in a nested list, in order (a boolean counts as 1 or 0); what names the value in the error.
pub fn numbers(v: Option<&Json>, what: &str) -> Result<Vec<f64>, String> {
    let mut out = Vec::new();
    walk_numbers(v, what, &mut out)?;
    Ok(out)
}

fn walk_numbers(v: Option<&Json>, what: &str, out: &mut Vec<f64>) -> Result<(), String> {
    match v {
        Some(Json::Num(n)) => out.push(*n),
        Some(Json::Bool(b)) => out.push(if *b { 1.0 } else { 0.0 }),
        Some(Json::Arr(items)) => {
            for y in items {
                walk_numbers(Some(y), what, out)?;
            }
        }
        _ => return Err(format!("{what} is not a list of numbers")),
    }
    Ok(())
}

/// `arr[n]` of a list for a number n read from the file (undefined for a fraction, a negative or past the end).
pub fn arr_at(items: &[Json], n: isize) -> Option<&Json> {
    if n >= 0 {
        items.get(n as usize)
    } else {
        None
    }
}

/// The items of a list, or none.
pub fn items(v: Option<&Json>) -> &[Json] {
    match v {
        Some(Json::Arr(a)) => a,
        _ => &[],
    }
}

/// `value ?? []` when it is a list: the list's own items, or none.
pub fn strings_of(v: Option<&Json>) -> Vec<Vec<u16>> {
    items(v).iter().map(|x| text_of(Some(x))).collect()
}

/// The first position of `name` in a list of texts (JavaScript's indexOf), or -1.
pub fn index_of_text(list: &[Vec<u16>], name: &str) -> isize {
    let want = utf16(name);
    list.iter().position(|x| *x == want).map_or(-1, |i| i as isize)
}

/// An object's entries with its keys made unique as JavaScript's object does: a repeated key keeps its first place and
/// takes its last value. A small object is checked by scanning; a large one by a map of its keys.
pub fn unique(mut entries: Vec<(Vec<u16>, Json)>) -> Vec<(Vec<u16>, Json)> {
    if entries.len() <= 8 {
        // in place: the kept entries are the first `w`; a repeat takes its value into the kept one
        let mut w = 0;
        for r in 0..entries.len() {
            match (0..w).find(|&j| entries[j].0 == entries[r].0) {
                Some(j) => {
                    let v = std::mem::replace(&mut entries[r].1, Json::Null);
                    entries[j].1 = v;
                }
                None => {
                    entries.swap(w, r);
                    w += 1;
                }
            }
        }
        entries.truncate(w);
        return entries;
    }
    let mut index: HashMap<Vec<u16>, usize> = HashMap::with_capacity(entries.len());
    let mut out: Vec<(Vec<u16>, Json)> = Vec::with_capacity(entries.len());
    for (k, v) in entries {
        match index.get(&k) {
            Some(&i) => out[i].1 = v,
            None => {
                index.insert(k.clone(), out.len());
                out.push((k, v));
            }
        }
    }
    out
}
