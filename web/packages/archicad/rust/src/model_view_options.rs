//! modelViewOptions.ts (../../src/modelViewOptions.ts): the project's Model View Options combination and the blocks of
//! library-global parameters a combination holds, step for step.
//!
//! A combination's name is read as UTF-16 units and lower-cased by jsx::to_lower (JavaScript's toLowerCase, see
//! src/archicadLowerWasm.check.ts); a name with a lone surrogate is handed to the TypeScript (a Rust string can't hold it).

use crate::gdl_params::{read_gdl_params_at, LAYOUT_25};
use crate::objects::{guid_at, u16, u32, Guid, Objects};
use rodeo_format::Value;

type R<T> = Result<T, String>;

/// A saved Model View Options combination.
pub const MVO_CLASS: &str = "c684523bb4086247aafdb16f994b6aa6";
/// The project's current view settings, which name the combination in use.
pub const CURRENT_VIEW_SETTINGS_CLASS: &str = "9b51d3a2775cb24395b01ae32caea931";

/// readCombination(d) as a Value (a Map of each library-global part's lower-case name to its parameters).
pub fn read_combination(d: &[u8]) -> R<Value> {
    // a Map keyed by the lower-case name: a name set again keeps its first place and takes the new parameters
    let mut names: Vec<String> = Vec::new();
    let mut params_of: Vec<Value> = Vec::new();
    let len = d.len() as i64;
    let mut p: i64 = 0;
    while p + 8 <= len {
        if u16(d, p) != 3 || u16(d, p + 2) != 1 {
            p += 1;
            continue;
        }
        let n = u32(d, p + 4) as i64;
        if !(1..=128).contains(&n) {
            p += 1;
            continue;
        }
        let name_at = p + 8;
        let b = name_at + 2 * n + 16 + 16 + 8;
        if b + 4 > len || u16(d, b - 8) != 1 || u16(d, b - 6) != 1 {
            p += 1;
            continue;
        }
        let mut name: Vec<u16> = Vec::new();
        for i in 0..n {
            let c = u16(d, name_at + 2 * i);
            if !(32..=0xfffd).contains(&c) {
                break;
            }
            name.push(c as u16);
        }
        if name.len() as i64 != n {
            p += 1;
            continue;
        }
        // a lone surrogate can't be a key of a Rust string: the TypeScript reads that file
        let key_units = crate::jsx::to_lower(&name);
        let Ok(key) = String::from_utf16(&key_units) else {
            return Err(rodeo_format::wasm::to_typescript("a Model View Options name with a lone surrogate"));
        };
        let params = match read_gdl_params_at(d, b, LAYOUT_25) {
            Ok(v) => v,
            Err(_) => {
                p += 1;
                continue;
            }
        };
        match names.iter().position(|k| *k == key) {
            Some(i) => params_of[i] = params,
            None => {
                names.push(key);
                params_of.push(params);
            }
        }
        // the loop's p++ lands on the byte after this block's parameter list
        p = b - 4 + u32(d, b - 4) as i64;
    }
    let pairs: Vec<(Value, Value)> = names.into_iter().zip(params_of).map(|(k, v)| (Value::Str(k), v)).collect();
    Ok(Value::Map(pairs))
}

/// The combination the project uses; empty when the file names none it keeps.
pub fn read_model_view_options(objects: &Objects) -> R<Value> {
    let combos = objects.get(MVO_CLASS);
    if combos.is_empty() {
        return Ok(Value::Map(Vec::new()));
    }
    let current = objects.get(CURRENT_VIEW_SETTINGS_CLASS);
    let mut chosen = if combos.len() == 1 { Some(&combos[0]) } else { None };
    if current.len() == 1 {
        let d = current[0].data;
        let named: Vec<_> = combos.iter().filter(|c| index_of_guid(d, &c.guid) >= 0).collect();
        if named.len() == 1 {
            chosen = Some(named[0]);
        }
    }
    match chosen {
        Some(c) => read_combination(c.data),
        None => Ok(Value::Map(Vec::new())),
    }
}

/// Where the GUID sits in `d` as its 16 stored bytes, or -1.
fn index_of_guid(d: &[u8], g: &Guid) -> i64 {
    let len = d.len() as i64;
    let mut p = 0i64;
    while p + 16 <= len {
        if guid_at(d, p) == *g {
            return p;
        }
        p += 1;
    }
    -1
}

/// The Value entry point for operation 4.
pub fn read_model_view_options_value(objects: &Objects) -> R<Value> {
    read_model_view_options(objects)
}

/// The Value entry point for operation 5 (readCombination on a combination's payload).
pub fn read_combination_value(d: &[u8]) -> R<Value> {
    read_combination(d)
}
