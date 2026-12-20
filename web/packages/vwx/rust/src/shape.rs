//! Reading the worksheet probes' inputs without panicking. A JavaScript array crosses as Value::Arr, except that an empty
//! one, or one of numbers, crosses as Value::Nums; an input the TypeScript would throw on (a missing list, a property of
//! null, an object where a number list is) is not a panic: the probe hands the call to the TypeScript (to_typescript),
//! which throws its own error. A panic would trap the module and leave it renewing for the rest of the session.

use std::cell::Cell;

use rodeo_format::Value;

use crate::types::num;

thread_local! {
    /// set by a reader that met an input the TypeScript would throw on; the guard below clears it
    static BAD_SHAPE: Cell<bool> = const { Cell::new(false) };
}

/// An array's items, borrowed. An empty number list counts as an empty array; anything else is a shape the TypeScript
/// throws on.
pub fn arr_of(v: &Value) -> &[Value] {
    match v {
        Value::Arr(a) => a,
        other => {
            if !other.nums().is_some_and(|n| n.is_empty()) {
                BAD_SHAPE.with(|b| b.set(true));
            }
            &[]
        }
    }
}

/// A list of numbers: a number list's numbers, or an array's values as numbers.
pub fn nums_of(v: &Value) -> Vec<f64> {
    match v.nums() {
        Some(n) => n,
        None => match v {
            Value::Arr(a) => a.iter().map(num).collect(),
            _ => {
                BAD_SHAPE.with(|b| b.set(true));
                Vec::new()
            }
        },
    }
}

/// A property of an object. A property of anything else (null, a number) is a shape the TypeScript throws on.
pub fn prop_of<'a>(v: &'a Value, key: &str) -> &'a Value {
    match v {
        Value::Obj(_) | Value::Map(_) => v.get(key),
        _ => {
            BAD_SHAPE.with(|b| b.set(true));
            &Value::Undefined
        }
    }
}

/// Runs a probe's reader: when the input's shape was one the TypeScript throws on, the call goes to the TypeScript.
pub fn shape_guard<T>(f: impl FnOnce() -> Result<T, String>) -> Result<T, String> {
    BAD_SHAPE.with(|b| b.set(false));
    let r = f();
    if BAD_SHAPE.with(|b| b.replace(false)) {
        return Err(rodeo_format::wasm::to_typescript("the input is not the shape the TypeScript takes"));
    }
    r
}
