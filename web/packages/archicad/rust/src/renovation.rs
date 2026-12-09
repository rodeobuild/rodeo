//! renovation.ts (../../src/renovation.ts): the renovation filters, their names, and the set that names them, step for step.

use crate::objects::{guid_at, guid_text, u32, Guid, Objects};
use rodeo_format::{Obj, Value};
use std::collections::HashSet;

type R<T> = Result<T, String>;

/// The renovation filter objects (named by their name text).
pub const FILTER_CLASS: &str = "e2230b3e9b5c974b81c4fe065523ffcd";
/// The set that names every filter (its 16-byte GUIDs sit inside it).
pub const SET_CLASS: &str = "13ed39d61f3d88449e8aca46d074a14d";

/// The first length-prefixed name in the data: a u32 count of characters (2 to `max`), then ASCII UTF-16 that has a letter.
/// Returns the name, or None (renovation.ts's nameOf).
pub fn name_of(d: &[u8], from: f64, max: f64) -> Option<String> {
    let len = d.len() as i64;
    let mut p = from as i64;
    while p + 4 <= len {
        let n = u32(d, p) as i64;
        if n >= 2 && (n as f64) <= max && p + 4 + 2 * n <= len {
            let mut s = String::new();
            let mut ok = true;
            for i in 0..n {
                let lo = d[(p + 4 + 2 * i) as usize] as u32;
                let hi = d[(p + 5 + 2 * i) as usize] as u32;
                let c = lo | (hi << 8);
                if !(0x20..=0x7e).contains(&c) || hi != 0 {
                    ok = false;
                    break;
                }
                s.push(c as u8 as char);
            }
            if ok && s.chars().any(|c| c.is_ascii_alphabetic()) {
                return Some(s);
            }
        }
        p += 1;
    }
    None
}

/// readRenovationFilters(objects): {guid, name} for each filter that has a name, in the file's order.
pub fn read_renovation_filters(objects: &Objects) -> Value {
    let mut out = Vec::new();
    for o in objects.get(FILTER_CLASS) {
        if let Some(name) = name_of(o.data, 39.0, 120.0) {
            out.push(Value::from(Obj::new().set("guid", guid_text(&o.guid)).set("name", name)));
        }
    }
    Value::Arr(out)
}

/// setMembers(objects): the filter GUIDs the set object names, in its order.
pub fn set_members(objects: &Objects) -> Vec<Guid> {
    let filters: HashSet<Guid> = objects.get(FILTER_CLASS).iter().map(|o| o.guid).collect();
    let mut seen: HashSet<Guid> = HashSet::new();
    let mut out = Vec::new();
    for o in objects.get(SET_CLASS) {
        let d = o.data;
        let mut p = 39i64;
        while p + 16 <= d.len() as i64 {
            let g = guid_at(d, p);
            if filters.contains(&g) && seen.insert(g) {
                out.push(g);
            }
            p += 1;
        }
    }
    out
}

pub fn read_renovation_filters_value(objects: &Objects) -> R<Value> {
    Ok(read_renovation_filters(objects))
}

pub fn set_members_value(objects: &Objects) -> R<Value> {
    Ok(Value::Arr(set_members(objects).iter().map(|g| Value::Str(guid_text(g))).collect()))
}
