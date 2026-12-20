//! The JavaScript rules the 3D Tiles reader needs beyond rodeo_format's js.rs and rodeo_gltf's jsx.rs: `Number` and
//! `String` of a parsed JSON value, property reads on one (null throws, so the TypeScript does), toLowerCase and
//! toUpperCase on UTF-16 text with a lone surrogate kept, and the messages a JavaScript error carries.

use rodeo_format::json::J;
use rodeo_format::{js, wasm, Value};

/// A JavaScript error's message, as UTF-16 units (a file's name or path can hold a lone surrogate).
pub type R<T> = Result<T, Vec<u16>>;

pub fn u(s: &str) -> Vec<u16> {
    s.encode_utf16().collect()
}

/// The units of several pieces of text joined, e.g. `${path}: ${n}`.
pub fn cat(parts: &[&[u16]]) -> Vec<u16> {
    let mut out = Vec::new();
    for p in parts {
        out.extend_from_slice(p);
    }
    out
}

/// A message the TypeScript throws as its own JavaScript error: this crate hands the input over rather than give it.
pub fn hand(why: &str) -> Vec<u16> {
    u(&wasm::to_typescript(why))
}

/// Whether an error is a hand-over (`hand`), which every catch passes on.
pub fn is_hand(m: &[u16]) -> bool {
    String::from_utf16(m).map_or(false, |s| wasm::is_to_typescript(&s))
}

/// An error's text for the Err that `call` returns: a message with a lone surrogate (which a Rust string cannot hold)
/// is handed over instead.
pub fn message_of(m: &[u16]) -> String {
    match String::from_utf16(m) {
        Ok(s) => s,
        Err(_) => wasm::to_typescript("an error message with a lone surrogate"),
    }
}

/// `String(x)` of a parsed JSON value (`Array.prototype.join` for an array, where null is "").
pub fn string_of(j: &J) -> Vec<u16> {
    match j {
        J::Null => u("null"),
        J::Bool(b) => u(if *b { "true" } else { "false" }),
        J::Num(n) => u(&js::num_to_string(*n)),
        J::Str(s) => s.clone(),
        J::Arr(items) => {
            let mut out = Vec::new();
            for (i, x) in items.iter().enumerate() {
                if i > 0 {
                    out.push(b',' as u16);
                }
                if !matches!(x, J::Null) {
                    out.extend(string_of(x));
                }
            }
            out
        }
        J::Obj(_) => u("[object Object]"),
    }
}

/// `Number(x)` of a parsed JSON value.
pub fn number_of(j: &J) -> f64 {
    match j {
        J::Null => 0.0,
        J::Bool(b) => {
            if *b {
                1.0
            } else {
                0.0
            }
        }
        J::Num(n) => *n,
        J::Str(s) => to_number_units(s),
        J::Arr(_) | J::Obj(_) => to_number_units(&string_of(j)),
    }
}

fn to_number_units(s: &[u16]) -> f64 {
    match String::from_utf16(s) {
        Ok(t) => js::to_number(&t),
        Err(_) => f64::NAN,
    }
}

/// `Number(x ?? 0)`, with x possibly missing.
pub fn number_or_zero(j: Option<&J>) -> f64 {
    match j {
        None | Some(J::Null) => 0.0,
        Some(v) => number_of(v),
    }
}

/// `x.key` on a parsed JSON value: a missing key is None; a property read on null throws (the TypeScript's TypeError,
/// so the module hands over). An array or a primitive has no such key here.
pub fn get<'a>(j: &'a J, key: &str) -> R<Option<&'a J>> {
    match j {
        J::Null => Err(hand(&format!("Cannot read properties of null (reading '{key}')"))),
        J::Obj(kv) => Ok(kv.iter().find(|(k, _)| is(k, key)).map(|(_, v)| v)),
        _ => Ok(None),
    }
}

/// `x.key` where x may be missing (undefined): a read on it throws.
pub fn get_of<'a>(j: Option<&'a J>, key: &str) -> R<Option<&'a J>> {
    match j {
        None => Err(hand(&format!("Cannot read properties of undefined (reading '{key}')"))),
        Some(v) => get(v, key),
    }
}

/// `s === key` for an ASCII key.
pub fn is(s: &[u16], key: &str) -> bool {
    s.len() == key.len() && s.iter().zip(key.bytes()).all(|(&a, b)| a == b as u16)
}

/// JavaScript's truthiness of a parsed JSON value, missing included.
pub fn truthy(j: Option<&J>) -> bool {
    match j {
        None | Some(J::Null) => false,
        Some(J::Bool(b)) => *b,
        Some(J::Num(n)) => *n != 0.0 && !n.is_nan(),
        Some(J::Str(s)) => !s.is_empty(),
        Some(_) => true,
    }
}

/// Maps each maximal run of valid text in `units` through `f` (so a whole run keeps the case rules of its string), a
/// lone surrogate passing through as it is.
fn map_runs(units: &[u16], f: fn(&str) -> String) -> Vec<u16> {
    let mut out: Vec<u16> = Vec::with_capacity(units.len());
    let mut run: Vec<u16> = Vec::new();
    let mut i = 0;
    while i < units.len() {
        let c = units[i];
        if (0xd800..0xdc00).contains(&c) && i + 1 < units.len() && (0xdc00..0xe000).contains(&units[i + 1]) {
            run.push(c);
            run.push(units[i + 1]);
            i += 2;
            continue;
        }
        if (0xd800..0xe000).contains(&c) {
            if !run.is_empty() {
                out.extend(f(&String::from_utf16_lossy(&run)).encode_utf16());
                run.clear();
            }
            out.push(c);
        } else {
            run.push(c);
        }
        i += 1;
    }
    if !run.is_empty() {
        out.extend(f(&String::from_utf16_lossy(&run)).encode_utf16());
    }
    out
}

/// `s.toLowerCase()` of UTF-16 text.
pub fn lower(units: &[u16]) -> Vec<u16> {
    map_runs(units, |s| s.to_lowercase())
}

/// Whether `s.toUpperCase() === "ADD"`.
pub fn upper_is_add(units: &[u16]) -> bool {
    String::from_utf16(units).map_or(false, |s| s.to_uppercase() == "ADD")
}

/// `Array.isArray(x) ? x : undefined`.
pub fn arr_of(j: Option<&J>) -> Option<&[J]> {
    match j {
        Some(J::Arr(a)) => Some(a),
        _ => None,
    }
}

/// `typeof x === "string" ? x : undefined`.
pub fn str_of(j: Option<&J>) -> Option<&[u16]> {
    match j {
        Some(J::Str(s)) => Some(s),
        _ => None,
    }
}

/// A Value's string as units (a file's name the caller passes).
pub fn units_of_value(v: &Value) -> Option<Vec<u16>> {
    match v {
        Value::Str(s) => Some(u(s)),
        Value::Str16(s) => Some(s.clone()),
        _ => None,
    }
}

/// `Number(arr[i])` for the first three items of an array of at least three (`vec3` of the TypeScript).
pub fn vec3(j: Option<&J>) -> Option<[f64; 3]> {
    let a = arr_of(j)?;
    if a.len() < 3 {
        return None;
    }
    Some([number_of(&a[0]), number_of(&a[1]), number_of(&a[2])])
}
