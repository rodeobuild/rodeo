//! trimPlan (module 90, ../../src/trimPlan.ts): the stretch a Trim click removes from one hovered path, given the
//! paths of the other objects on the layer. One call does what trimPlan.ts does in three: nearestParam of the click,
//! intersections of the path with every boundary, and trimRange. The boundaries come flat, each path's numbers end to
//! end (cutting.ts's pathArg), with starts[i] where boundary i begins, so a hover over a layer is one crossing.
//!
//! Held boundaries (ops 9002 to 9004): a layer's boundary paths are kept in the module under a key, parsed once, so a
//! hover sends only the hovered path, the click, and the position in the list of the object to leave out. hold (9002)
//! keeps the list, drop (9003) lets it go, and planHeld (9004) answers from it, or -1 when the key is not kept.

use crate::cutting::{hand_off_nan, intersections, intersections_of, nearest_param, path_from_nums, trim_range, Path};
use crate::geom::P;
use rodeo_format::wasm::{hold, release, to_typescript};
use rodeo_format::Value;
use std::cell::RefCell;
use std::collections::HashMap;

thread_local! {
    /// The boundary paths kept under a key, in list order.
    static HELD: RefCell<HashMap<u64, Vec<Path>>> = RefCell::new(HashMap::new());
}

/// A key: a whole number the TypeScript handed out.
fn key_of(v: &Value) -> Result<u64, String> {
    match v {
        Value::Num(n) if *n >= 0.0 && n.fract() == 0.0 && *n < 9.0e15 => Ok(*n as u64),
        _ => Err(to_typescript("the key is a whole number")),
    }
}

/// hold (9002): input [key, boundaries, starts]. Keeps the boundary paths under key, replacing a list kept under it. Answer 1.
fn hold_boundaries(input: &Value) -> Result<Value, String> {
    let key = key_of(input.at(0))?;
    let flat = input.at(1).nums().ok_or("boundaries are numbers")?;
    let starts = input.at(2).nums().ok_or("starts are numbers")?;
    let mut paths = Vec::with_capacity(starts.len());
    for i in 0..starts.len() {
        let lo = starts[i] as usize;
        let hi = if i + 1 < starts.len() { starts[i + 1] as usize } else { flat.len() };
        let part = flat.get(lo..hi).ok_or("a boundary's range is in the list")?;
        paths.push(path_from_nums(part)?);
    }
    let fresh = HELD.with(|h| h.borrow_mut().insert(key, paths).is_none());
    if fresh {
        hold(1);
    }
    Ok(Value::Num(1.0))
}

/// drop (9003): input [key]. Lets the list under key go. Answer 1 when it was kept, else 0.
fn drop_boundaries(input: &Value) -> Result<Value, String> {
    let key = key_of(input.at(0))?;
    let gone = HELD.with(|h| h.borrow_mut().remove(&key).is_some());
    if gone {
        release(1);
    }
    Ok(Value::Num(if gone { 1.0 } else { 0.0 }))
}

/// planHeld (9004): input [key, path, at, skip]. trimPlan over the kept list with the entry at position skip left out
/// (-1 leaves none out); the answer as 9001's, or -1 when the key is not kept.
fn plan_held(input: &Value) -> Result<Value, String> {
    let key = key_of(input.at(0))?;
    let path_f = input.at(1).nums().ok_or("a path is numbers")?;
    let path: Path = path_from_nums(&path_f)?;
    let at_n = input.at(2).nums().ok_or("a point is two numbers")?;
    if at_n.len() != 2 {
        return Err("a point is two numbers".into());
    }
    hand_off_nan(&at_n)?;
    let at = P { x: at_n[0], y: at_n[1] };
    let skip = match input.at(3) {
        Value::Num(n) => *n,
        _ => return Err(to_typescript("the skipped position is a number")),
    };
    HELD.with(|h| -> Result<Value, String> {
        let map = h.borrow();
        let paths = match map.get(&key) {
            Some(p) => p,
            None => return Ok(Value::Num(-1.0)),
        };
        let others = paths.iter().enumerate().filter(|(i, _)| *i as f64 != skip).map(|(_, p)| p);
        let hits = intersections_of(&path, others);
        hand_off_nan(&hits)?;
        let t = nearest_param(&path, at);
        hand_off_nan(&[t])?;
        Ok(match trim_range(&path, t, &hits) {
            Some((t0, t1)) => Value::Nums(vec![t0, t1]),
            None => Value::Null,
        })
    })
}

/// The module's operations: op 9001 is trimPlan.
pub fn call(own: u32, input: Value) -> Result<Value, String> {
    match own {
        1 => {
            // 9001 trimPlan(path, at, boundaries, starts): [t0, t1], or null
            let path_f = input.at(0).nums().ok_or("a path is numbers")?;
            let path: Path = path_from_nums(&path_f)?;
            let at_n = input.at(1).nums().ok_or("a point is two numbers")?;
            if at_n.len() != 2 {
                return Err("a point is two numbers".into());
            }
            hand_off_nan(&at_n)?;
            let at = P { x: at_n[0], y: at_n[1] };
            let flat = input.at(2).nums().ok_or("boundaries are numbers")?;
            let starts = input.at(3).nums().ok_or("starts are numbers")?;
            let mut others: Vec<Path> = Vec::new();
            for i in 0..starts.len() {
                let lo = starts[i] as usize;
                let hi = if i + 1 < starts.len() { starts[i + 1] as usize } else { flat.len() };
                let part = flat.get(lo..hi).ok_or("a boundary's range is in the list")?;
                others.push(path_from_nums(part)?);
            }
            let hits = intersections(&path, &others);
            hand_off_nan(&hits)?;
            let t = nearest_param(&path, at);
            hand_off_nan(&[t])?;
            Ok(match trim_range(&path, t, &hits) {
                Some((t0, t1)) => Value::Nums(vec![t0, t1]),
                None => Value::Null,
            })
        }
        2 => hold_boundaries(&input),
        3 => drop_boundaries(&input),
        4 => plan_held(&input),
        _ => Err(format!("no operation {own} in trimPlan")),
    }
}
