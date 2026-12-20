//! The bounds passes of boundsIndex.ts (module 50): packShownBoxes (op 5000), touchMask (op 5001), rectMask (op 5002)
//! and pickMask (op 5003). Each gives the TypeScript body's answer element for element: the same comparisons, the same
//! crop with js::max and js::min, and the same truthiness of the flags (0, -0 and NaN are false, as in JavaScript).
//!
//! Held layers (ops 5004 to 5007): a layer's packed boxes (and pick flags) are kept in the module between calls under a
//! key the TypeScript hands out per index build. hold (5004) keeps them, drop (5005) lets them go, and touchHeld (5006)
//! and pickHeld (5007) answer from the kept copy, sending only the window or the click. A key the module does not hold
//! (never held, dropped, or lost when the module was started afresh) answers the number -1, and the TypeScript holds
//! again and asks once more, so an answer never depends on what was kept. Each held layer counts once as held
//! (rodeo_held), so the module keeps its instance while any layer is held.

use std::cell::RefCell;
use std::collections::HashMap;

use rodeo_format::js;
use rodeo_format::wasm::{hold, release, to_typescript};
use rodeo_format::Value;

/// The kind bits and flags of a click's candidate (boundsIndex.ts's PICK_*).
const PICK_PLAN_LINES: i32 = 1;
const PICK_KIND: i32 = 3;
const PICK_CLIP: i32 = 4;
const PICK_GEOM: i32 = 8;
const PICK_LIGHT: i32 = 16;

/// A layer kept between calls: its boxes (four or eight numbers an object) and, for a click, its pick flags.
struct Held {
    boxes: Vec<f64>,
    flags: Vec<f64>,
}

thread_local! {
    static HELD_LAYERS: RefCell<HashMap<u64, Held>> = RefCell::new(HashMap::new());
}

/// JavaScript's truthiness of a number: not 0, -0 or NaN.
fn truthy(v: f64) -> bool {
    v != 0.0 && !v.is_nan()
}

/// The module's operations, by own op (op 5000 + own).
pub fn call(own: u32, input: Value) -> Result<Value, String> {
    match own {
        0 => pack_shown(&input),
        1 => touch(&input),
        2 => rect(&input),
        3 => pick(&input),
        4 => hold_layer(&input),
        5 => drop_layer(&input),
        6 => touch_held(&input),
        7 => pick_held(&input),
        _ => Err(format!("no operation {}", 5000 + own)),
    }
}

/// packShownBoxes: input [has, boxes, clipOn, clips]. Answer [kept, boxes]: the positions of the objects with a box
/// (cropped to their clip, when they have one and the crop is not empty) and their four numbers each.
fn pack_shown(input: &Value) -> Result<Value, String> {
    let has = input.at(0).nums().ok_or("the box flags are numbers")?;
    let boxes = input.at(1).nums().ok_or("the boxes are numbers")?;
    let clip_on = input.at(2).nums().ok_or("the clip flags are numbers")?;
    let clips = input.at(3).nums().ok_or("the clips are numbers")?;
    let n = has.len();
    if boxes.len() != 4 * n || clip_on.len() != n || clips.len() != 4 * n {
        return Err(to_typescript("the packed boxes do not line up"));
    }
    let mut kept: Vec<f64> = Vec::with_capacity(n);
    let mut out: Vec<f64> = Vec::with_capacity(4 * n);
    for i in 0..n {
        if !truthy(has[i]) {
            continue;
        }
        let k = 4 * i;
        let (mut x0, mut y0, mut x1, mut y1) = (boxes[k], boxes[k + 1], boxes[k + 2], boxes[k + 3]);
        if truthy(clip_on[i]) {
            let x0c = js::max(x0, clips[k]);
            let y0c = js::max(y0, clips[k + 1]);
            let x1c = js::min(x1, clips[k + 2]);
            let y1c = js::min(y1, clips[k + 3]);
            if !(x0c <= x1c && y0c <= y1c) {
                continue;
            }
            x0 = x0c;
            y0 = y0c;
            x1 = x1c;
            y1 = y1c;
        }
        kept.push(i as f64);
        out.extend_from_slice(&[x0, y0, x1, y1]);
    }
    Ok(Value::Arr(vec![Value::Nums(kept), Value::Nums(out)]))
}

/// touchMask: input [boxes, r] with r = [x0, y0, x1, y1]. Answer 1 for each box that touches r, else 0.
fn touch(input: &Value) -> Result<Value, String> {
    let boxes = input.at(0).nums().ok_or("the boxes are numbers")?;
    let r = input.at(1).nums().ok_or("the rectangle is numbers")?;
    Ok(Value::Nums(touch_of(&boxes, &r)?.iter().map(|&v| v as f64).collect()))
}

/// touchMask's answer for boxes and a rectangle (the same for a held layer's boxes).
fn touch_of(boxes: &[f64], r: &[f64]) -> Result<Vec<u8>, String> {
    if boxes.len() % 4 != 0 || r.len() != 4 {
        return Err(to_typescript("the boxes and the rectangle do not line up"));
    }
    let n = boxes.len() / 4;
    let mut out = Vec::with_capacity(n);
    for i in 0..n {
        let k = 4 * i;
        let hit = boxes[k + 2] >= r[0] && boxes[k] <= r[2] && boxes[k + 3] >= r[1] && boxes[k + 1] <= r[3];
        out.push(if hit { 1u8 } else { 0u8 });
    }
    Ok(out)
}

/// rectMask: input [boxes, ok, r, crossing] with r = [x0, y0, x1, y1]. Answer 1 for each usable box that the rectangle
/// takes: crossing (the box touches r) or window (the box lies inside r).
fn rect(input: &Value) -> Result<Value, String> {
    let boxes = input.at(0).nums().ok_or("the boxes are numbers")?;
    let ok = input.at(1).nums().ok_or("the usable flags are numbers")?;
    let r = input.at(2).nums().ok_or("the rectangle is numbers")?;
    let crossing = input.at(3).nums().ok_or("the crossing flag is a number")?;
    if boxes.len() != 4 * ok.len() || r.len() != 4 {
        return Err(to_typescript("the boxes and the rectangle do not line up"));
    }
    let crossing = crossing.first().map_or(false, |&v| truthy(v));
    let mut out = Vec::with_capacity(ok.len());
    for i in 0..ok.len() {
        if !truthy(ok[i]) {
            out.push(0.0);
            continue;
        }
        let k = 4 * i;
        let (x0, y0, x1, y1) = (boxes[k], boxes[k + 1], boxes[k + 2], boxes[k + 3]);
        let hit = if crossing {
            x0 <= r[2] && x1 >= r[0] && y0 <= r[3] && y1 >= r[1]
        } else {
            x0 >= r[0] && x1 <= r[2] && y0 >= r[1] && y1 <= r[3]
        };
        out.push(if hit { 1.0 } else { 0.0 });
    }
    Ok(Value::Nums(out))
}

/// pickMask: input [boxes, flags, head] with head = [px, py, tol, ring]. Answer 1 for each object whose box does not
/// put the point out of reach (see boundsIndex.ts's pickMask for the flags).
fn pick(input: &Value) -> Result<Value, String> {
    let boxes = input.at(0).nums().ok_or("the boxes are numbers")?;
    let flags = input.at(1).nums().ok_or("the flags are numbers")?;
    let head = input.at(2).nums().ok_or("the click is numbers")?;
    Ok(Value::Nums(pick_of(&boxes, &flags, &head)?.iter().map(|&v| v as f64).collect()))
}

/// pickMask's answer for boxes, flags and a click (the same for a held layer).
fn pick_of(boxes: &[f64], flags: &[f64], head: &[f64]) -> Result<Vec<u8>, String> {
    if boxes.len() != 8 * flags.len() || head.len() != 4 {
        return Err(to_typescript("the boxes, flags and click do not line up"));
    }
    let (px, py, tol, ring) = (head[0], head[1], head[2], head[3]);
    let mut out = Vec::with_capacity(flags.len());
    for i in 0..flags.len() {
        // a whole number in i32 range is its own ToInt32 (-0 too); anything else (NaN, fractions, big values) takes the full conversion
        let whole = flags[i] as i32;
        let f = if whole as f64 == flags[i] { whole } else { js::to_int32(flags[i]) };
        let kind = f & PICK_KIND;
        if kind == 0 {
            out.push(0u8);
            continue;
        }
        let k = 8 * i;
        if f & PICK_CLIP != 0 && outside(px, py, boxes, k, tol) {
            out.push(0u8);
            continue;
        }
        if kind == PICK_PLAN_LINES {
            out.push(1u8);
            continue;
        }
        if f & PICK_GEOM != 0 {
            let reach = if f & PICK_LIGHT != 0 { ring } else { tol };
            if outside(px, py, boxes, k + 4, reach) {
                out.push(0u8);
                continue;
            }
        }
        out.push(1u8);
    }
    Ok(out)
}

/// True when (px, py) is farther than `tol` outside the box of four numbers at k.
fn outside(px: f64, py: f64, boxes: &[f64], k: usize, tol: f64) -> bool {
    px < boxes[k] - tol || px > boxes[k + 2] + tol || py < boxes[k + 1] - tol || py > boxes[k + 3] + tol
}

/// The layer key at input position 0: a whole number the TypeScript handed out.
fn key_at(input: &Value) -> Result<u64, String> {
    match input.at(0) {
        Value::Num(n) if *n >= 0.0 && n.fract() == 0.0 && *n < 9.0e15 => Ok(*n as u64),
        _ => Err("the layer key is a whole number".to_string()),
    }
}

/// hold: input [key, boxes, flags] (flags may be left out). Keeps the layer under key (replacing one already kept
/// under it). Answer 1.
fn hold_layer(input: &Value) -> Result<Value, String> {
    let key = key_at(input)?;
    let boxes = input.at(1).nums().ok_or("the boxes are numbers")?;
    let flags = if input.at(2).is_undefined() { Vec::new() } else { input.at(2).nums().ok_or("the flags are numbers")? };
    let fresh = HELD_LAYERS.with(|h| h.borrow_mut().insert(key, Held { boxes, flags }).is_none());
    if fresh {
        hold(1);
    }
    Ok(Value::Num(1.0))
}

/// drop: input [key]. Lets the layer under key go (nothing when it is not kept). Answer 1 when it was kept, else 0.
fn drop_layer(input: &Value) -> Result<Value, String> {
    let key = key_at(input)?;
    let gone = HELD_LAYERS.with(|h| h.borrow_mut().remove(&key).is_some());
    if gone {
        release(1);
    }
    Ok(Value::Num(if gone { 1.0 } else { 0.0 }))
}

/// The 0/1 answers as bytes: a held answer is one byte an object, where a number array is eight.
fn as_bytes(out: Vec<u8>) -> Value {
    Value::Bytes(out)
}

/// touchHeld: input [key, r]. touchMask over the kept boxes of key, as bytes; -1 when key is not kept.
fn touch_held(input: &Value) -> Result<Value, String> {
    let key = key_at(input)?;
    let r = input.at(1).nums().ok_or("the rectangle is numbers")?;
    let answer = HELD_LAYERS.with(|h| h.borrow().get(&key).map(|l| touch_of(&l.boxes, &r)));
    match answer {
        None => Ok(Value::Num(-1.0)),
        Some(out) => Ok(as_bytes(out?)),
    }
}

/// pickHeld: input [key, head]. pickMask over the kept boxes and flags of key, as bytes; -1 when key is not kept.
fn pick_held(input: &Value) -> Result<Value, String> {
    let key = key_at(input)?;
    let head = input.at(1).nums().ok_or("the click is numbers")?;
    let answer = HELD_LAYERS.with(|h| h.borrow().get(&key).map(|l| pick_of(&l.boxes, &l.flags, &head)));
    match answer {
        None => Ok(Value::Num(-1.0)),
        Some(out) => Ok(as_bytes(out?)),
    }
}
