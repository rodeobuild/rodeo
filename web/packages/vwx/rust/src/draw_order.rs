//! drawOrder.ts in Rust (op 1350): sortByDrawOrder's permutation. The TypeScript keeps the drawing orders (a WeakMap of items,
//! setDrawOrder and drawOrderOf) and reads each item's order into a list: [level, sequence] or null for an item with none.
//! This gives where each keyed item goes and which keyed item goes there, and the TypeScript puts the items in their places.
//!
//!   1350 sortByDrawOrder(keys) -> { slots, from }
//!
//! slots[j] is the index of the j-th keyed position in the list, from[j] the index of the item that goes there: keyed items
//! sorted by level, then sequence, then their place (stable, as keyed.sort in the TypeScript). Keys that are not two finite
//! numbers are handed to the TypeScript.

use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

type R<T> = Result<T, String>;

/// The keyed items' (level, sequence, place), in their places, sorted as the TypeScript sorts them.
fn keyed_of(keys: &[Value]) -> R<Vec<(f64, f64, usize)>> {
    let mut keyed = Vec::new();
    for (i, k) in keys.iter().enumerate() {
        match k {
            Value::Null | Value::Undefined => {}
            Value::Arr(_) | Value::Nums(_) => {
                let v = k.nums().unwrap_or_default();
                if v.len() != 2 || !v[0].is_finite() || !v[1].is_finite() {
                    return Err(to_typescript("a drawing order that is not two finite numbers"));
                }
                keyed.push((v[0], v[1], i));
            }
            _ => return Err(to_typescript("a drawing order that is not a list")),
        }
    }
    // a.key[0] - b.key[0] || a.key[1] - b.key[1] || a.at - b.at: a total order (places are distinct), so any stable sort gives it
    keyed.sort_by(|a, b| {
        let d = a.0 - b.0;
        let d = if d != 0.0 { d } else { a.1 - b.1 };
        let d = if d != 0.0 { d } else { a.2 as f64 - b.2 as f64 };
        d.partial_cmp(&0.0).unwrap_or(std::cmp::Ordering::Equal)
    });
    Ok(keyed)
}

pub fn call(op: u32, input: &Value) -> R<Value> {
    match op {
        1350 => {
            let keys: Vec<Value> = match input.at(0) {
                Value::Arr(items) => items.clone(),
                _ => return Err(to_typescript("keys that are not a list")),
            };
            let keyed = keyed_of(&keys)?;
            let slots: Vec<f64> = keyed_slots(&keys);
            let from: Vec<f64> = keyed.iter().map(|k| k.2 as f64).collect();
            Ok(Obj::new().set("slots", Value::Nums(slots)).set("from", Value::Nums(from)).into())
        }
        _ => Err(format!("no operation {op}")),
    }
}

/// The places that hold a keyed item, in order.
fn keyed_slots(keys: &[Value]) -> Vec<f64> {
    keys.iter()
        .enumerate()
        .filter(|(_, k)| !matches!(k, Value::Null | Value::Undefined))
        .map(|(i, _)| i as f64)
        .collect()
}
