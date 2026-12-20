//! rvtGlobalIds.ts in Rust: the IFC GlobalIds Revit gave its elements, read from the IFC text rvt-rs writes, and a GlobalId
//! as its 128-bit hex. Each line is read as the TypeScript's regular expressions read it, so the same entities count.

use rodeo_format::{js, Obj, Value};
use std::collections::HashMap;

const IFC64: &[u8] = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$";

/// /^[0-9A-Za-z_$]{22}$/
pub fn is_global_id(s: &str) -> bool {
    s.len() == 22 && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'$')
}

/// One entity line's GlobalId, entity and tag, or None when the line doesn't count.
fn entity_of(line: &str) -> Option<(&str, &str, &str)> {
    let b = line.as_bytes();
    // /^#\d+=(IFC[A-Z0-9]+)\('([^']*)',/
    if b.first() != Some(&b'#') {
        return None;
    }
    let mut i = 1;
    while i < b.len() && b[i].is_ascii_digit() {
        i += 1;
    }
    if i == 1 || b.get(i) != Some(&b'=') {
        return None;
    }
    i += 1;
    let start = i;
    if !b[i..].starts_with(b"IFC") {
        return None;
    }
    while i < b.len() && (b[i].is_ascii_uppercase() || b[i].is_ascii_digit()) {
        i += 1;
    }
    if i - start < 4 || b.get(i) != Some(&b'(') || b.get(i + 1) != Some(&b'\'') {
        return None;
    }
    let entity = &line[start..i];
    let field_start = i + 2;
    let close = field_start + line[field_start..].find('\'')?;
    if b.get(close + 1) != Some(&b',') {
        return None;
    }
    let gid = &line[field_start..close];
    if !is_global_id(gid) {
        return None;
    }
    // line.replace(/\);\s*$/, "") then /'(\d+)'[^']*$/
    let t0 = js::trim_end(line);
    let t = if t0.ends_with(");") { &t0[..t0.len() - 2] } else { line };
    let q2 = t.rfind('\'')?;
    let q1 = t[..q2].rfind('\'')?;
    let tag = &t[q1 + 1..q2];
    if tag.is_empty() || !tag.bytes().all(|c| c.is_ascii_digit()) {
        return None;
    }
    Some((gid, entity, tag))
}

/// ifcGlobalIds: the GlobalId of each entity with a tag, keyed by the tag, in the order the tags were first set.
pub fn ifc_global_ids(ifc: &str) -> Value {
    let mut order: Vec<(String, Value)> = Vec::new();
    let mut at: HashMap<&str, usize> = HashMap::new();
    for line in ifc.split('\n') {
        let Some((gid, entity, tag)) = entity_of(line) else { continue };
        let value: Value = Obj::new().set("globalId", gid).set("entity", entity).into();
        match at.get(tag) {
            Some(&k) => order[k].1 = value,
            None => {
                at.insert(tag, order.len());
                order.push((tag.to_string(), value));
            }
        }
    }
    Value::Map(order.into_iter().map(|(k, v)| (Value::Str(k), v)).collect())
}

/// globalIdHex: the 128 bits the GlobalId compresses, as 32 lower-case hex digits. Err for a string that isn't one.
pub fn global_id_hex(id: &str) -> Result<String, String> {
    if !is_global_id(id) {
        return Err(format!("not an IFC GlobalId: {id}"));
    }
    let mut bits: u128 = 0;
    for &c in id.as_bytes() {
        let v = IFC64.iter().position(|&x| x == c).unwrap_or(0) as u128;
        bits = (bits << 6) | v;
    }
    Ok(format!("{bits:032x}"))
}
