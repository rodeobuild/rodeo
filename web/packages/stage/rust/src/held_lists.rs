//! Held lists (module 66): a flat list of numbers the editor sends once and asks about many times, kept in the module under
//! a key, so a query sends only its point or its query. Used where the editor's list is cached per drawing revision
//! (connectcad equipment, the schematic's devices). See ../../src/heldList.ts.
//!   6601 hold(key, numbers): keeps the list under key, replacing what was kept there. Answer 1.
//!   6602 drop(key): lets the list under key go. Answer 1 when it was kept, else 0.
//! Queries that read a held list are fast-lane ops in their own modules (57: 5707 and 5708); they answer -1 when key is not
//! held, and the caller holds the list again and asks once more (so a query's answer is never -1 when it is held). Keys are
//! never reused by the TypeScript. Each kept list is one thing held (wasm::hold, wasm::release), so rodeo_held counts them.

use std::cell::RefCell;
use std::collections::HashMap;
use std::hash::{BuildHasherDefault, Hasher};

use rodeo_format::{wasm, Value};

/// The keys are whole numbers the TypeScript counts up from 1, so SipHash (HashMap's default) is wasted on a query's
/// lookup: a multiply by the golden ratio spreads them over the table's bits (2026-12-21, the held query's cost).
#[derive(Default)]
struct KeyHasher(u64);

impl Hasher for KeyHasher {
    fn finish(&self) -> u64 {
        self.0
    }
    fn write(&mut self, bytes: &[u8]) {
        for &b in bytes {
            self.0 = (self.0.rotate_left(8)) ^ (b as u64);
        }
    }
    fn write_u64(&mut self, n: u64) {
        self.0 = n.wrapping_mul(0x9E37_79B9_7F4A_7C15);
    }
}

thread_local! {
    static HELD: RefCell<HashMap<u64, Vec<f64>, BuildHasherDefault<KeyHasher>>> = RefCell::new(HashMap::default());
}

/** The answer a fast-lane query gives when its key is not held. */
pub const NOT_HELD: f64 = -1.0;

/** The key as a whole number, or None (a key the TypeScript never makes). */
pub fn key_of(x: f64) -> Option<u64> {
    if x >= 0.0 && x.fract() == 0.0 && x < 9.0e15 {
        Some(x as u64)
    } else {
        None
    }
}

/** Runs `f` on the list kept under key, or gives None when key is not held. */
pub fn with<T>(key: f64, f: impl FnOnce(&[f64]) -> T) -> Option<T> {
    let k = key_of(key)?;
    HELD.with(|h| h.borrow().get(&k).map(|list| f(list)))
}

/** hold: input [key, numbers]. */
fn hold(input: &Value) -> Result<Value, String> {
    let key = key_of(input.at(0).as_f64().unwrap_or(-1.0)).ok_or("the key is a whole number")?;
    let list = input.at(1).nums().ok_or("the list is numbers")?;
    let fresh = HELD.with(|h| h.borrow_mut().insert(key, list).is_none());
    if fresh {
        wasm::hold(1);
    }
    Ok(Value::Num(1.0))
}

/** drop: input [key]. */
fn drop_list(input: &Value) -> Result<Value, String> {
    let key = key_of(input.at(0).as_f64().unwrap_or(-1.0)).ok_or("the key is a whole number")?;
    let gone = HELD.with(|h| h.borrow_mut().remove(&key).is_some());
    if gone {
        wasm::release(1);
    }
    Ok(Value::Num(if gone { 1.0 } else { 0.0 }))
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => hold(input),
        2 => drop_list(input),
        _ => Err(format!("no operation {}", 6600 + own)),
    }
}
