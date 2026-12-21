//! ../../src/heldGround.ts: a surface's ground kept in the module between calls, so a query sends only its places.
//! Module 29 (held ground), ops 2900 to 2902.
//!   2900 hold(key, points, triangles): keeps the surface's ground under key, replacing what is kept there. Answer 1. A
//!        surface with no grid to look in (the TypeScript answers it) is handed to the TypeScript.
//!   2901 heights(key, places): the height at each place, as site op 4 answers them (null off the edge), or -1 when key
//!        is not held (the caller holds it again and asks once more).
//!   2902 drop(key): lets the ground under key go. Answer 1 when it was kept, else 0.
//! Each kept ground is one thing held (wasm::hold, wasm::release), so rodeo_held counts the kept grounds. Keys are never
//! reused by the TypeScript, so a module that lost a ground can only answer -1, never another surface's heights.

use std::cell::RefCell;
use std::collections::HashMap;

use rodeo_format::{wasm, Value};

use crate::site_model::Ground;
use crate::{indices, points2, points3};

thread_local! {
    static HELD: RefCell<HashMap<u64, Ground>> = RefCell::new(HashMap::new());
}

pub(crate) fn key_at(input: &Value) -> Result<u64, String> {
    match input.at(0).as_f64() {
        Some(k) if k >= 0.0 && k.fract() == 0.0 => Ok(k as u64),
        _ => Err("the key is a whole number".into()),
    }
}

/// hold: input [key, points, triangles].
fn hold(input: &Value) -> Result<Value, String> {
    let key = key_at(input)?;
    let points = points3(input.at(1))?;
    let triangles = indices(input.at(2), points.len())?;
    let Some(ground) = Ground::new(points, triangles) else {
        return Err(wasm::to_typescript("the surface has no grid to look in"));
    };
    let fresh = HELD.with(|h| h.borrow_mut().insert(key, ground).is_none());
    if fresh {
        wasm::hold(1);
    }
    Ok(Value::Num(1.0))
}

/// heights: input [key, places]. The answer is site op 4's: one height or null per place, or -1 when key is not held.
fn heights(input: &Value) -> Result<Value, String> {
    let key = key_at(input)?;
    let places = points2(input.at(1))?;
    let answer = HELD.with(|h| {
        h.borrow().get(&key).map(|g| places.iter().map(|&[x, y]| g.at(x, y)).collect::<Vec<Option<f64>>>())
    });
    Ok(match answer {
        None => Value::Num(-1.0),
        Some(heights) => Value::Arr(
            heights
                .into_iter()
                .map(|h| match h {
                    Some(z) => Value::Num(z),
                    None => Value::Null,
                })
                .collect(),
        ),
    })
}

/// drop: input [key]. Answer 1 when the ground was kept, else 0.
fn drop_ground(input: &Value) -> Result<Value, String> {
    let key = key_at(input)?;
    let gone = HELD.with(|h| h.borrow_mut().remove(&key).is_some());
    if gone {
        wasm::release(1);
    }
    Ok(Value::Num(if gone { 1.0 } else { 0.0 }))
}

/// Runs `f` on the ground kept under key, or gives None when key is not held (grade_limits and section_line read the kept
/// ground this way, for their held forms).
pub(crate) fn with_held<T>(key: u64, f: impl FnOnce(&Ground) -> T) -> Option<T> {
    HELD.with(|h| h.borrow().get(&key).map(f))
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        0 => hold(input),
        1 => heights(input),
        2 => drop_ground(input),
        _ => Err(format!("no operation {}", 2900 + own)),
    }
}
