//! adapterSlotShapes.ts's slotPlaces and slotNames, step for step (the same float operations in the same order as the
//! TypeScript's bodies, which still run without stage.wasm as slotPlacesTs and slotNamesTs): module 13, ops 1301 and 1302.
//! slotProblem, slotLabel and readSlots have no loop beyond their text and stay in TypeScript.
//!
//! A slot's width and height must be above 0 (the TypeScript's counts are NaN otherwise, and the input is handed back).
//! A name's number has at most 15 digits (a longer one is handed back: its text is the JavaScript number's, which Rust does
//! not reproduce).

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;
use std::cmp::Ordering;
use std::collections::HashSet;

/// the most slots an array makes at once (adapterSlotShapes.ts's MOST_SLOTS)
const MOST_SLOTS: f64 = 200.0;

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // slotPlaces: (mode 0 single, 1 linear, 2 rect; from x, from y; to x, to y; width; height)
        1 => places(input),
        // slotNames: (name; count; the taken names)
        2 => names(input),
        _ => Err(format!("no operation {own} in adapter_slots")),
    }
}

fn hand(why: &str) -> String {
    to_typescript(why)
}

fn num(v: &Value) -> Result<f64, String> {
    v.as_f64().filter(|x| x.is_finite()).ok_or_else(|| hand("a number that is finite"))
}

/// adapterSlotShapes.ts's count: as many as reach a distance at a pitch, most MOST_SLOTS.
fn count(d: f64, pitch: f64) -> f64 {
    js::min(MOST_SLOTS, js::round(d.abs() / pitch) + 1.0)
}

/// slotPlaces: where slots go for a mode (slotPlacesTs), sorted top to bottom then left to right, flat x and y.
fn places(input: &Value) -> Result<Value, String> {
    let mode = num(input.at(0))?;
    let from = (num(input.at(1))?, num(input.at(2))?);
    let to = (num(input.at(3))?, num(input.at(4))?);
    let width = num(input.at(5))?;
    let height = num(input.at(6))?;
    if !(width > 0.0 && height > 0.0) {
        return Err(hand("a slot with a width and a height above 0"));
    }
    if mode.fract() != 0.0 || !(0.0..=2.0).contains(&mode) {
        return Err(hand("a mode the TypeScript knows"));
    }
    let dx = to.0 - from.0;
    let dy = to.1 - from.1;
    let mut out: Vec<(f64, f64)> = Vec::new();
    if mode == 0.0 {
        out.push(from);
    } else if mode == 1.0 {
        let level = dx.abs() >= dy.abs();
        let n = if level { count(dx, width) } else { count(dy, height) };
        let step = if level { (js::sign(dx) * width, 0.0) } else { (0.0, js::sign(dy) * height) };
        let mut k = 0.0;
        while k < n {
            out.push((from.0 + k * step.0, from.1 + k * step.1));
            k += 1.0;
        }
    } else {
        let across = count(dx, width);
        let up = js::min(count(dy, height), (MOST_SLOTS / across).floor());
        // the TypeScript's `|| 1` takes over when the floor is 0 (a block wider than the most slots: not reachable here)
        let up = if up == 0.0 { 1.0 } else { up };
        let mut j = 0.0;
        while j < up {
            let mut i = 0.0;
            while i < across {
                out.push((from.0 + i * js::sign(dx) * width, from.1 + j * js::sign(dy) * height));
                i += 1.0;
            }
            j += 1.0;
        }
    }
    // the sort: by y descending, then x ascending (JavaScript's `b.y - a.y || a.x - b.x`), stable
    out.sort_by(|a, b| {
        let c = b.1 - a.1;
        let c = if c != 0.0 { c } else { a.0 - b.0 };
        if c < 0.0 {
            Ordering::Less
        } else if c > 0.0 {
            Ordering::Greater
        } else {
            Ordering::Equal
        }
    });
    let flat: Vec<f64> = out.iter().flat_map(|&(x, y)| [x, y]).collect();
    Ok(Value::F64s(flat))
}

/// slotNames: `count` names from a stem with counting suffixes, past those taken (slotNamesTs's loop; a single slot that is
/// free keeps its name, which the TypeScript checks before it gets here).
fn names(input: &Value) -> Result<Value, String> {
    let base = input.at(0).as_str().ok_or_else(|| hand("a name that is text"))?.to_string();
    let want = num(input.at(1))?;
    let taken_v = input.at(2).as_arr().ok_or_else(|| hand("the taken names are a list"))?;
    if want.fract() != 0.0 || want < 0.0 {
        return Err(hand("a whole count"));
    }
    let mut taken: HashSet<String> = HashSet::with_capacity(taken_v.len());
    for v in taken_v {
        match v {
            Value::Str(s) => {
                taken.insert(s.clone());
            }
            _ => return Err(hand("a taken name that is text")),
        }
    }
    // /^(.*?)(\d+)$/: the stem is everything before the trailing run of ASCII digits (none: the whole name, width 1, from 1).
    // `.` matches no line terminator, so a stem holding one fails the match, as no digits does
    let mut digits_len = base.bytes().rev().take_while(|b| b.is_ascii_digit()).count();
    if base[..base.len() - digits_len].contains(['\n', '\r', '\u{2028}', '\u{2029}']) {
        digits_len = 0;
    }
    let (stem, width, mut n): (&str, usize, u64) = if digits_len == 0 {
        (base.as_str(), 1, 1)
    } else {
        let split = base.len() - digits_len;
        if digits_len > 15 {
            return Err(hand("a number in a name of at most 15 digits"));
        }
        let value: u64 = base[split..].parse().unwrap_or(0);
        (&base[..split], digits_len, value)
    };
    let mut out: Vec<Value> = Vec::new();
    while (out.len() as f64) < want {
        let next = format!("{}{:0width$}", stem, n, width = width);
        if !taken.contains(&next) {
            out.push(Value::Str(next));
        }
        n += 1;
    }
    Ok(Value::Arr(out))
}
