//! A layer's values (read.ts's `Value`) and the JavaScript rules the reader applies to them: `nums` (flat(3) then
//! Number), String(), Number(), Object.entries' key order, and an ordered map standing for a JavaScript Map or a
//! plain object's own keys.

use rodeo_format::{js, Value};
use std::collections::HashMap;

/// A layer value. `Undef` is a time-sampled lookup past a table's end (an undefined in the TypeScript's array).
#[derive(Clone, Debug)]
pub enum LVal {
    Undef,
    Null,
    Bool(bool),
    Num(f64),
    Str(String),
    /// `{ asset }`
    Asset(String),
    /// `{ path }`
    Path(String),
    /// `{ asset, path }`
    AssetPath(String, String),
    /// `{ dict }`: a dictionary's entries (a null-prototype object in the TypeScript)
    Dict(OMap<LVal>),
    List(Vec<LVal>),
}

/// An insertion-ordered map: a JavaScript Map, or an object's own keys in the order they were first set. Setting a
/// key again keeps its place and replaces its value, as both do.
#[derive(Clone, Debug)]
pub struct OMap<V> {
    pub items: Vec<(String, V)>,
    idx: HashMap<String, usize>,
}

impl<V: Clone> OMap<V> {
    pub fn new() -> Self {
        OMap { items: Vec::new(), idx: HashMap::new() }
    }
    pub fn set(&mut self, k: &str, v: V) {
        if let Some(&i) = self.idx.get(k) {
            self.items[i].1 = v;
        } else {
            self.idx.insert(k.to_string(), self.items.len());
            self.items.push((k.to_string(), v));
        }
    }
    pub fn get(&self, k: &str) -> Option<&V> {
        self.idx.get(k).map(|&i| &self.items[i].1)
    }
    pub fn has(&self, k: &str) -> bool {
        self.idx.contains_key(k)
    }
    pub fn len(&self) -> usize {
        self.items.len()
    }
    pub fn is_empty(&self) -> bool {
        self.items.is_empty()
    }
}

impl<V: Clone> Default for OMap<V> {
    fn default() -> Self {
        Self::new()
    }
}

/// The array-index form of a key (`"0"`, `"17"`, never `"01"`), below 2^32 - 1.
pub fn array_index(k: &str) -> Option<u64> {
    let b = k.as_bytes();
    if b.is_empty() || b.len() > 10 || !b.iter().all(|c| c.is_ascii_digit()) || (b[0] == b'0' && b.len() > 1) {
        return None;
    }
    let n: u64 = k.parse().ok()?;
    if n < 4294967295 {
        Some(n)
    } else {
        None
    }
}

/// Object.entries of a plain object: its array-index keys ascending, then the rest in the order they were set.
pub fn entries_js(m: &OMap<LVal>) -> Vec<(String, LVal)> {
    let mut idx: Vec<(u64, usize)> = Vec::new();
    let mut rest: Vec<usize> = Vec::new();
    for (i, (k, _)) in m.items.iter().enumerate() {
        match array_index(k) {
            Some(n) => idx.push((n, i)),
            None => rest.push(i),
        }
    }
    idx.sort_by_key(|&(n, _)| n);
    idx.iter().map(|&(_, i)| i).chain(rest).map(|i| m.items[i].clone()).collect()
}

/// `arr.flat(depth)`, the items copied in order.
fn flat_into<'a>(items: &'a [LVal], depth: u32, out: &mut Vec<&'a LVal>) {
    for x in items {
        match x {
            LVal::List(inner) if depth > 0 => flat_into(inner, depth - 1, out),
            _ => out.push(x),
        }
    }
}

/// `Number(v)`.
pub fn num_of(v: &LVal) -> f64 {
    match v {
        LVal::Undef => f64::NAN,
        LVal::Null => 0.0,
        LVal::Bool(b) => {
            if *b {
                1.0
            } else {
                0.0
            }
        }
        LVal::Num(n) => *n,
        LVal::Str(s) => js::to_number(s),
        LVal::List(_) => js::to_number(&str_of(v)),
        _ => f64::NAN,
    }
}

/// `String(v)`.
pub fn str_of(v: &LVal) -> String {
    match v {
        LVal::Undef => "undefined".into(),
        LVal::Null => "null".into(),
        LVal::Bool(b) => b.to_string(),
        LVal::Num(n) => js::num_to_string(*n),
        LVal::Str(s) => s.clone(),
        LVal::List(items) => items
            .iter()
            .map(|x| match x {
                LVal::Undef | LVal::Null => String::new(),
                _ => str_of(x),
            })
            .collect::<Vec<_>>()
            .join(","),
        _ => "[object Object]".into(),
    }
}

/// `v.flat(3).map(Number)` for an array; `[v]` for a number; `[]` for anything else (read.ts's `nums`).
pub fn nums(v: Option<&LVal>) -> Vec<f64> {
    match v {
        Some(LVal::List(items)) => {
            let mut flat = Vec::new();
            flat_into(items, 3, &mut flat);
            flat.into_iter().map(num_of).collect()
        }
        Some(LVal::Num(n)) => vec![*n],
        _ => Vec::new(),
    }
}

/// `typeof v === "string" && v === s`, the comparison read.ts makes with its string values.
pub fn is_str(v: Option<&LVal>, s: &str) -> bool {
    matches!(v, Some(LVal::Str(x)) if x == s)
}

/// The text of a string value, or None.
pub fn as_str(v: Option<&LVal>) -> Option<&str> {
    match v {
        Some(LVal::Str(s)) => Some(s),
        _ => None,
    }
}

/// `String(v ?? fallback)`: the text of a value, the fallback when it is missing or null.
pub fn str_or(v: Option<&LVal>, fallback: &str) -> String {
    match v {
        None | Some(LVal::Null) | Some(LVal::Undef) => fallback.to_string(),
        Some(x) => str_of(x),
    }
}

/// `pathOf`: the path a value names, through a list's first item; None when it names none.
pub fn path_of(v: Option<&LVal>) -> Option<String> {
    match v {
        Some(LVal::Path(p)) | Some(LVal::AssetPath(_, p)) => Some(p.clone()),
        Some(LVal::List(items)) if !items.is_empty() => path_of(Some(&items[0])),
        _ => None,
    }
}

/// `assetOf`: a layer's asset path without a leading "./", through a list's first item; None when it names none.
pub fn asset_of(v: Option<&LVal>) -> Option<String> {
    match v {
        Some(LVal::Asset(a)) | Some(LVal::AssetPath(a, _)) => Some(a.strip_prefix("./").unwrap_or(a).to_string()),
        Some(LVal::List(items)) if !items.is_empty() => asset_of(Some(&items[0])),
        _ => None,
    }
}

/// The Value a layer value gives the TypeScript (only for the values read.ts's MeshFile carries as they are).
pub fn to_value(v: &LVal) -> Value {
    match v {
        LVal::Num(n) => Value::Num(*n),
        LVal::Str(s) => Value::Str(s.clone()),
        LVal::Bool(b) => Value::Bool(*b),
        _ => Value::Undefined,
    }
}
