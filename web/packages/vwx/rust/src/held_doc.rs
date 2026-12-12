//! An opened drawing kept in the module (slice 10): the file's bytes are read once, with the container code in Rust, and
//! its records are kept here under an id the caller gave, so readers run on the held drawing with no copy in. The
//! module keeps at most MAX_OPEN drawings; opening another drops the one used longest ago, and close drops one.
//!
//! Operations (the input is an array, its items the operation's arguments in order):
//!   700 open [bytes, id]            -> { header, createdWith, savedWith, build, units, count }  (keeps the drawing under id)
//!   701 close [id]                  -> null
//!   702 decodeShapes [id]           -> (Shape | null)[]: decodeShape of every drawable record, in record order
//!   703 drawableIndexes [id]        -> Uint32Array: each drawable record's index in record order (what 702 gives, by place)
//!
//! A drawing the module no longer holds (closed, dropped by a newer open, or lost when the module was renewed) answers
//! "the file was closed" as a hand-off to the TypeScript, so the caller reopens it or reads it in TypeScript.
//! Records are split and hung as the TypeScript's splitRecords and buildTree do (an older layout's converted records
//! included, as the Model reads them from its raw stream): the owner's halves, the kind byte, and records.rs's
//! tree_parents.

use std::cell::{Cell, RefCell};

use crate::container::read_container;
use crate::geometry::{decode_shape, Rec};
use crate::records::{record_sizes, tree_parents};
use rodeo_format::wasm::{held_changed, to_typescript};
use rodeo_format::{Obj, Value};

/// The most drawings the module keeps at once.
pub const MAX_OPEN: usize = 4;

/// The record types decodeShape turns into shapes (the list the TypeScript's checks filter by: geometry's drawable types).
const DRAWABLE: [u8; 14] = [2, 17, 81, 3, 13, 5, 9, 25, 111, 21, 4, 6, 10, 14];

/// A record's type byte (Rec.type is data[0x19]), its owner's two halves at 0x26 and 0x2a.
const TYPE_AT: usize = 0x19;
const OWNER_LO_AT: usize = 0x26;
const OWNER_HI_AT: usize = 0x2a;

/// A drawing held in the module: its decompressed record stream, where each record starts and ends in it, the index of
/// each record's holder (-1 for a top-level one), and the drawable records in record order.
struct Held {
    id: f64,
    used: u64,
    raw: Vec<u8>,
    starts: Vec<usize>,
    ends: Vec<usize>,
    parents: Vec<i32>,
    drawable: Vec<u32>,
    /// a value the caller keeps with this drawing (worksheet_live's context), dropped with it
    live: Option<Box<dyn std::any::Any>>,
    /// the walk's caches for this drawing (model3d_walk.rs), dropped with it
    memo: crate::model3d_build::model3d_walk::WalkMemo,
}

thread_local! {
    static HELD: RefCell<Vec<Held>> = const { RefCell::new(Vec::new()) };
    static CLOCK: Cell<u64> = const { Cell::new(0) };
}

fn tick() -> u64 {
    CLOCK.with(|c| {
        let t = c.get() + 1;
        c.set(t);
        t
    })
}

fn id_of(v: &Value) -> Result<f64, String> {
    match v {
        Value::Num(n) => Ok(*n),
        _ => Err(to_typescript("the id of a held drawing is not a number")),
    }
}

fn u32_at(d: &[u8], at: usize) -> u32 {
    u32::from_le_bytes([d[at], d[at + 1], d[at + 2], d[at + 3]])
}

/// Operation 700: reads the file (bytes, the container code's read) and keeps its records under `id`.
pub fn open_op(input: &Value) -> Result<Value, String> {
    let bytes = input.at(0).as_bytes().ok_or_else(|| to_typescript("the file is not bytes"))?;
    let id = id_of(input.at(1))?;
    let c = read_container(bytes)?;
    let raw: Vec<u8> = match c.get("raw").as_bytes() {
        Some(b) => b.to_vec(),
        None => return Err(to_typescript("the container has no record stream")),
    };
    let sizes = record_sizes(&raw)?;
    let mut starts = Vec::with_capacity(sizes.len());
    let mut ends = Vec::with_capacity(sizes.len());
    let mut at = 0usize;
    for s in &sizes {
        starts.push(at);
        at += *s as usize;
        ends.push(at);
    }
    let n = starts.len();
    let mut lo = Vec::with_capacity(n);
    let mut hi = Vec::with_capacity(n);
    let mut kind = Vec::with_capacity(n);
    for i in 0..n {
        let d = &raw[starts[i]..ends[i]];
        lo.push(u32_at(d, OWNER_LO_AT));
        hi.push(u32_at(d, OWNER_HI_AT));
        kind.push(d[TYPE_AT] as u32);
    }
    let parents = tree_parents(&lo, &hi, &kind);
    let drawable: Vec<u32> = (0..n).filter(|&i| DRAWABLE.contains(&raw[starts[i] + TYPE_AT])).map(|i| i as u32).collect();
    let header = c.get("header").clone();
    let summary = Obj::new()
        .set("header", header)
        .set("createdWith", c.get("createdWith").clone())
        .set("savedWith", c.get("savedWith").clone())
        .set("build", c.get("build").clone())
        .set("units", c.get("units").clone())
        .set("count", n as f64);
    let held = Held { id, used: tick(), raw, starts, ends, parents, drawable, live: None, memo: Default::default() };
    HELD.with(|h| {
        let mut files = h.borrow_mut();
        let before = files.len();
        files.retain(|e| e.id != id);
        if files.len() >= MAX_OPEN {
            if let Some(i) = (0..files.len()).min_by_key(|&i| files[i].used) {
                files.remove(i);
            }
        }
        files.push(held);
        held_changed(before, files.len());
    });
    Ok(summary.into())
}

/// Operation 701: drops the drawing held under `id` (nothing when it is not held).
pub fn close_op(input: &Value) -> Result<Value, String> {
    let id = id_of(input.at(0))?;
    HELD.with(|h| {
        let mut files = h.borrow_mut();
        let before = files.len();
        files.retain(|e| e.id != id);
        held_changed(before, files.len());
    });
    Ok(Value::Null)
}

/// Runs `f` on the drawing held under `id` (marking it used), or hands the call to the TypeScript when it is not held.
fn with_held<T>(input: &Value, f: impl FnOnce(&Held) -> Result<T, String>) -> Result<T, String> {
    let id = id_of(input.at(0))?;
    HELD.with(|h| {
        let mut files = h.borrow_mut();
        let Some(e) = files.iter_mut().find(|e| e.id == id) else {
            return Err(to_typescript("the file was closed"));
        };
        e.used = tick();
        f(e)
    })
}

/// The Rec decodeShape reads for record `i`: its type, its data, and its holder (type and data only, which is all
/// decodeShape reads of a parent; its children are not read by any drawable's decode).
fn view<'a>(h: &'a Held, i: usize) -> Rec<'a> {
    let data = &h.raw[h.starts[i]..h.ends[i]];
    let parent = match h.parents[i] {
        p if p >= 0 => {
            let p = p as usize;
            Some(Box::new(Rec { ty: h.raw[h.starts[p] + TYPE_AT] as f64, data: &h.raw[h.starts[p]..h.ends[p]], children: Vec::new(), parent: None }))
        }
        _ => None,
    };
    Rec { ty: data[TYPE_AT] as f64, data, children: Vec::new(), parent }
}

/// Operation 702: decodeShape of every drawable record of the held drawing, in record order.
pub fn decode_shapes_op(input: &Value) -> Result<Value, String> {
    with_held(input, |h| {
        let mut out = Vec::with_capacity(h.drawable.len());
        for &i in &h.drawable {
            let shape = decode_shape(&view(h, i as usize))?;
            out.push(match shape {
                Some(s) => s.to_value(),
                None => Value::Null,
            });
        }
        Ok(Value::Arr(out))
    })
}

/// Operation 703: the record index of each drawable record, in the order 702 gives them.
pub fn drawable_indexes_op(input: &Value) -> Result<Value, String> {
    with_held(input, |h| Ok(Value::U32s(h.drawable.clone())))
}

/// The module's operations 700 to 703 (lib.rs dispatches 700 to 719 here).
pub fn call(op: u32, input: &Value) -> Result<Value, String> {
    match op {
        700 => open_op(input),
        701 => close_op(input),
        702 => decode_shapes_op(input),
        703 => drawable_indexes_op(input),
        _ => Err(format!("no held-drawing operation {op}")),
    }
}

/// Runs `f` on the records of the drawing held under `id` (slice 9d's build reads them): each record's bytes, and each
/// record's holder (-1 for a top-level one), as records.rs's tree_parents gives them. The drawing is marked used.
pub fn with_records<T>(id: f64, f: impl FnOnce(&[&[u8]], &[i32]) -> Result<T, String>) -> Result<T, String> {
    HELD.with(|h| {
        let mut files = h.borrow_mut();
        let Some(e) = files.iter_mut().find(|e| e.id == id) else {
            return Err(to_typescript("the file was closed"));
        };
        e.used = tick();
        let recs: Vec<&[u8]> = (0..e.starts.len()).map(|i| &e.raw[e.starts[i]..e.ends[i]]).collect();
        f(&recs, &e.parents)
    })
}

/// Keeps `value` with the drawing held under `id` (the one a caller set before), replacing what was kept there. The
/// drawing's records are not touched; the value goes with the drawing when it is closed or dropped by a newer open.
/// Hands the call to the TypeScript when the drawing is not held.
pub fn set_live<T: 'static>(id: f64, value: T) -> Result<(), String> {
    HELD.with(|h| {
        let mut files = h.borrow_mut();
        let Some(e) = files.iter_mut().find(|e| e.id == id) else {
            return Err(to_typescript("the file was closed"));
        };
        e.used = tick();
        e.live = Some(Box::new(value));
        Ok(())
    })
}

/// Runs `f` on the value of type T kept with the drawing held under `id` (marking it used). Hands the call to the
/// TypeScript when the drawing is not held, or when nothing of type T is kept with it.
pub fn with_live<T: 'static, U>(id: f64, f: impl FnOnce(&mut T) -> Result<U, String>) -> Result<U, String> {
    HELD.with(|h| {
        let mut files = h.borrow_mut();
        let Some(e) = files.iter_mut().find(|e| e.id == id) else {
            return Err(to_typescript("the file was closed"));
        };
        e.used = tick();
        match e.live.as_mut().and_then(|b| b.downcast_mut::<T>()) {
            Some(v) => f(v),
            None => Err(to_typescript("no live context is kept with the file")),
        }
    })
}

/// Takes the walk's caches of the drawing held under `id` (model3d_walk.rs keeps them with the drawing; put them back with
/// put_memo). The drawing is marked used; a drawing not held hands the call to the TypeScript.
pub fn take_memo(id: f64) -> Result<crate::model3d_build::model3d_walk::WalkMemo, String> {
    HELD.with(|h| {
        let mut files = h.borrow_mut();
        let Some(e) = files.iter_mut().find(|e| e.id == id) else {
            return Err(to_typescript("the file was closed"));
        };
        e.used = tick();
        Ok(std::mem::take(&mut e.memo))
    })
}

/// Puts back the walk's caches taken with take_memo (nothing when the drawing has closed meanwhile).
pub fn put_memo(id: f64, memo: crate::model3d_build::model3d_walk::WalkMemo) {
    HELD.with(|h| {
        if let Some(e) = h.borrow_mut().iter_mut().find(|e| e.id == id) {
            e.memo = memo;
        }
    })
}
