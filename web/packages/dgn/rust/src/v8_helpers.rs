//! dgnV8.ts's pure helpers, step for step: isDgnV8, cellNameOf, skippedKey, hasNamedCell and blankTextsOf (which the
//! TypeScript gives cadkit's entity objects; here the same objects arrive as values, read by their keys). The cadkit
//! reads themselves (loadCadkit, entitiesOf, meshesOf) stay in TypeScript.

use rodeo_codecs::cfb::is_compound_file;
use rodeo_format::{js, Value};

/// Whether a value is the string `s`.
fn is_str(v: &Value, s: &str) -> bool {
    matches!(v, Value::Str(x) if x == s)
}

/// JavaScript's truthiness for the values cadkit gives a group's name (a string, or nothing).
fn truthy(v: &Value) -> bool {
    match v {
        Value::Str(s) => !s.is_empty(),
        Value::Num(n) => *n != 0.0 && !n.is_nan(),
        Value::Bool(b) => *b,
        Value::Undefined | Value::Null => false,
        _ => true,
    }
}

/// cellNameOf: the group name in an entity's CADKIT_GROUP xdata pairs (group code 1000), or null when there is none or it
/// is blank. `pairs` is the array of { code, value } (or nothing when the entity has no CADKIT_GROUP record).
pub fn cell_name_of(pairs: &Value) -> Value {
    let found = pairs.as_arr().unwrap_or(&[]).iter().find(|p| p.get("code").as_f64() == Some(1000.0));
    match found.map(|p| p.get("value")) {
        None | Some(Value::Undefined) => Value::Null,
        Some(Value::Str(s)) if s.is_empty() => Value::Null,
        Some(name) => name.clone(),
    }
}

/// skippedKey: the name a cadkit warning is counted under in the import's skipped list. "dgn.type_36" gives "DGN type 36";
/// otherwise the message's text before its first colon, or the warning's code when that is empty.
pub fn skipped_key(message: &str, code: &str) -> String {
    let first = message.split(':').next().unwrap_or("");
    if let Some(digits) = first.strip_prefix("dgn.type_") {
        if !digits.is_empty() && digits.bytes().all(|c| c.is_ascii_digit()) {
            return format!("DGN type {digits}");
        }
    }
    if first.is_empty() {
        code.to_string()
    } else {
        first.to_string()
    }
}

/// hasNamedCell: whether a placed cell with a name is among the entities or the groups in them.
pub fn has_named_cell(entities: &Value) -> bool {
    entities.as_arr().unwrap_or(&[]).iter().any(|e| {
        let kind = e.get("kind");
        is_str(kind.get("type"), "group") && ((is_str(kind.get("group_kind"), "cell") && truthy(kind.get("name"))) || has_named_cell(kind.get("children")))
    })
}

/// blankTextsOf's count: the text elements whose string is blank (JavaScript's trim), groups opened.
pub fn blank_texts(entities: &Value) -> usize {
    entities
        .as_arr()
        .unwrap_or(&[])
        .iter()
        .map(|e| {
            let kind = e.get("kind");
            if is_str(kind.get("type"), "group") {
                blank_texts(kind.get("children"))
            } else if is_str(kind.get("type"), "text") && js::trim(kind.get("value").as_str().unwrap_or("")).is_empty() {
                1
            } else {
                0
            }
        })
        .sum()
}

/// The operations of this module: 50 isDgnV8, 51 cellNameOf, 52 skippedKey, 53 hasNamedCell, 54 blankTextsOf's count.
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    Ok(match op {
        50 => Value::Bool(is_compound_file(input.as_bytes().unwrap_or(&[]))),
        51 => cell_name_of(&input),
        52 => Value::Str(skipped_key(input.get("message").as_str().unwrap_or(""), input.get("code").as_str().unwrap_or(""))),
        53 => Value::Bool(has_named_cell(&input)),
        54 => Value::Num(blank_texts(&input) as f64),
        _ => return Err(format!("no operation {op}")),
    })
}
