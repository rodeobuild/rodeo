//! A stroke's start picture (the paint modes' `before`, cloned once per stroke and only read) kept in the module between calls,
//! so a stroke's dabs send its key and window, not the start picture's bytes on every call. Module 39, ops 3905 and 3906
//! (the held-data pattern of ../../../site/src/heldGround.ts):
//!   3905 hold(key, W, H, bytes): keeps the start picture (W × H × 4 bytes) under key, replacing what is kept there. Answer 1.
//!   3906 drop(key): lets the picture under key go. Answer 1 when it was kept, else 0.
//! A paint op that is given the key (a Float64Array of one number) in input 1, where its before window goes, cuts its window
//! from the kept picture (cut). lib.rs answers -1 for such a call when key is not held (is_miss): the caller holds the
//! picture again and asks once more. Keys are never reused by the TypeScript (paint/heldStart.ts), so a module that lost a
//! picture can only say "not held". Each kept picture is one thing held (wasm::hold, wasm::release).

use std::cell::RefCell;
use std::collections::HashMap;

use rodeo_format::{wasm, Value};

use crate::paint_basic::{take_bytes, Win};

struct Held {
    w: usize,
    h: usize,
    bytes: Vec<u8>,
}

thread_local! {
    static HELD: RefCell<HashMap<u64, Held>> = RefCell::new(HashMap::new());
}

/// Runs `f` on the start picture kept under `key` (its width, height and bytes), or gives None when it is not kept.
pub(crate) fn with_held<R>(key: u64, f: impl FnOnce(usize, usize, &[u8]) -> R) -> Option<R> {
    HELD.with(|h| h.borrow().get(&key).map(|g| f(g.w, g.h, &g.bytes)))
}

/// A key: a whole, non-negative number.
pub(crate) fn key_of(v: f64) -> Result<u64, String> {
    if v >= 0.0 && v.fract() == 0.0 && v < 9.0e15 {
        Ok(v as u64)
    } else {
        Err("the key is a whole number".into())
    }
}

/// Whether input 1 names a key the module does not hold (the window's before is then not there to cut).
pub(crate) fn is_miss(input: &Value) -> bool {
    match input.at(1) {
        Value::F64s(k) => match k.first().and_then(|&v| key_of(v).ok()) {
            Some(key) => !HELD.with(|h| h.borrow().contains_key(&key)),
            None => false,
        },
        _ => false,
    }
}

/// The window of the start picture under the key input (a Float64Array of one number), cut out as the window's bytes
/// (4 a pixel). Nothing when `need` is false (the op does not read the before picture).
pub(crate) fn cut(key: &[f64], win: &Win, need: bool) -> Result<Vec<u8>, String> {
    if !need {
        return Ok(Vec::new());
    }
    let key = key_of(key.first().copied().unwrap_or(f64::NAN))?;
    HELD.with(|h| {
        let h = h.borrow();
        let Some(g) = h.get(&key) else {
            return Err("paint: the start picture is not held".to_string());
        };
        if win.ox < 0 || win.oy < 0 || win.ox as usize + win.ww > g.w || win.oy as usize + win.wh > g.h {
            return Err("paint: the window is outside the start picture".to_string());
        }
        let row = win.ww * 4;
        let mut out = vec![0u8; row * win.wh];
        for y in 0..win.wh {
            let s = ((win.oy as usize + y) * g.w + win.ox as usize) * 4;
            out[y * row..(y + 1) * row].copy_from_slice(&g.bytes[s..s + row]);
        }
        Ok(out)
    })
}

/// hold: input [key, W, H, bytes]. The bytes are taken over, not copied again.
fn hold(input: &mut Value) -> Result<Value, String> {
    let num = |i: usize| input.at(i).as_f64().unwrap_or(f64::NAN);
    let key = key_of(num(0))?;
    let (w, h) = (num(1), num(2));
    if !(w >= 0.0 && h >= 0.0 && w.fract() == 0.0 && h.fract() == 0.0) {
        return Err("paint: the start picture's size is not whole".into());
    }
    let (w, h) = (w as usize, h as usize);
    let bytes = take_bytes(input, 3)?;
    if bytes.len() != w * h * 4 {
        return Err("paint: the start picture's bytes differ from its size".into());
    }
    let fresh = HELD.with(|m| m.borrow_mut().insert(key, Held { w, h, bytes }).is_none());
    if fresh {
        wasm::hold(1);
    }
    Ok(Value::Num(1.0))
}

/// drop: input [key]. Answer 1 when the picture was kept, else 0.
fn drop_held(input: &Value) -> Result<Value, String> {
    let key = key_of(input.at(0).as_f64().unwrap_or(f64::NAN))?;
    let gone = HELD.with(|m| m.borrow_mut().remove(&key).is_some());
    if gone {
        wasm::release(1);
    }
    Ok(Value::Num(if gone { 1.0 } else { 0.0 }))
}

pub(crate) fn call(own: u32, input: &mut Value) -> Result<Value, String> {
    match own {
        5 => hold(input),
        6 => drop_held(input),
        _ => Err(format!("no operation {} in held_start", 3900 + own)),
    }
}
