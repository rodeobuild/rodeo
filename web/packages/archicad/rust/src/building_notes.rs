//! building.ts's archicadNotes (op 505) step for step: the notes of an Archicad model, and which hidden layers (categories) are to
//! be shown because every layer with model elements is hidden. The TypeScript flattens its objects into the input:
//! {approximated: the approximated keys' texts, hidden: each category's hidden flag, used: the category number of each model
//! element, problemKeys and problemValues: each problem record's entries in order, textured}. It answers {notes, unhide}, where
//! unhide lists the categories whose hidden flag the TypeScript clears.

use std::collections::HashSet;

use rodeo_format::{Obj, Value};

fn handed(why: &str) -> String {
    rodeo_format::wasm::to_typescript(why)
}

/// An integer with its thousands separated by commas, as toLocaleString("en") gives it. Past 2^53, or not whole, the TypeScript.
fn grouped(n: f64) -> Result<String, String> {
    if n.fract() != 0.0 || n.abs() >= 9007199254740992.0 {
        return Err(handed("a count of problems that is not a whole number"));
    }
    let digits = (n.abs() as u64).to_string();
    let mut out = String::new();
    for (i, c) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i) % 3 == 0 {
            out.push(',');
        }
        out.push(c);
    }
    Ok(if n < 0.0 { format!("-{out}") } else { out })
}

/// A key an object keeps in its own order: a whole number (an array index) goes first in JavaScript, so it is handed over.
fn is_index_like(k: &str) -> bool {
    !k.is_empty() && k.bytes().all(|b| b.is_ascii_digit())
}

pub fn notes(input: &Value) -> Result<Value, String> {
    let mut notes: Vec<String> = Vec::new();
    for k in input.get("approximated").as_arr().unwrap_or(&[]) {
        match k {
            Value::Str(s) => notes.push(s.clone()),
            _ => return Err(handed("an approximated key that is not plain text")),
        }
    }
    let hidden: Vec<bool> = input
        .get("hidden")
        .as_arr()
        .unwrap_or(&[])
        .iter()
        .map(|h| matches!(h, Value::Bool(true)))
        .collect();
    // the used categories: each distinct category number that names a category (categories[i] is undefined for the rest)
    let used_nums = input.get("used").nums().unwrap_or_default();
    let mut seen: HashSet<usize> = HashSet::new();
    let mut used: Vec<usize> = Vec::new();
    for x in used_nums {
        if x.fract() == 0.0 && x >= 0.0 && (x as usize) < hidden.len() && seen.insert(x as usize) {
            used.push(x as usize);
        }
    }
    let mut unhide: Vec<f64> = Vec::new();
    if !used.is_empty() && used.iter().all(|&i| hidden[i]) {
        unhide = used.iter().map(|&i| i as f64).collect();
        notes.push("Every layer with model elements was hidden in the file; they're shown".to_string());
    }
    // Object.assign({}, ...problemsByRead): a later record's value replaces an earlier one's, in the key's first place
    let keys = input.get("problemKeys").as_arr().unwrap_or(&[]);
    // a list of numbers crosses packed (nums()); a NaN in it sums to NaN, which gives no note either way
    let values = input.get("problemValues").nums().unwrap_or_default();
    let mut merged_keys: Vec<String> = Vec::new();
    let mut merged: Vec<f64> = Vec::new();
    for (k, v) in keys.iter().zip(values.iter()) {
        let (k, v) = match k {
            Value::Str(k) => (k.as_str(), *v),
            _ => return Err(handed("a problem record whose key is not plain text")),
        };
        if is_index_like(k) {
            return Err(handed("a problem record with an index-like key"));
        }
        match merged_keys.iter().position(|m| m == k) {
            Some(p) => merged[p] = v,
            None => {
                merged_keys.push(k.to_string());
                merged.push(v);
            }
        }
    }
    let mut problems = 0.0;
    for n in &merged {
        problems = problems + n;
    }
    if problems != 0.0 && !problems.is_nan() {
        notes.push(format!("{} of the file's records couldn't be read", grouped(problems)?));
    }
    if matches!(input.get("textured"), Value::Bool(true)) {
        notes.push("surface textures are laid on each face from its plan or elevation, not as Archicad's texture placement sets them".to_string());
    }
    Ok(Obj::new()
        .set("notes", Value::Arr(notes.into_iter().map(Value::Str).collect()))
        .set("unhide", Value::Nums(unhide))
        .into())
}
