//! externalShapes.ts's arrayPlaces and externalSockets, step for step (the same float operations in the same order as the
//! TypeScript's bodies, which still run without stage.wasm as arrayPlacesTs and externalSocketsTs): module 12, ops 1201 and
//! 1202. externalOutline (no loop) and arrayNames (text, bounded by its count) stay in TypeScript.
//!
//! externalSockets keeps the socket objects in TypeScript: the module decides which sockets are kept (after the sort by
//! slot, then id), the numbers of the new circuits and their ids and slots; the TypeScript builds the objects. Any
//! non-finite number is handed back to the TypeScript.

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;
use std::cmp::Ordering;
use std::collections::HashSet;

/// the most circuits an external has, and the most externals a linear array places (externalShapes.ts)
const MAX_CIRCUITS: f64 = 64.0;
const MAX_ARRAY: f64 = 100.0;

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // arrayPlaces: (a x, a y, b x, b y, box width, box height, pitch)
        1 => array_places(input),
        // externalSockets: (each existing socket as id, slot, and whether it is on the facing's side, flat; the names; circuits)
        2 => sockets(input),
        _ => Err(format!("no operation {own} in external_shapes")),
    }
}

fn hand(why: &str) -> String {
    to_typescript(why)
}

fn num(v: &Value) -> Result<f64, String> {
    v.as_f64().filter(|x| x.is_finite()).ok_or_else(|| hand("a number that is finite"))
}

fn finite(xs: &[f64]) -> bool {
    xs.iter().all(|x| x.is_finite())
}

/// externalShapes.ts's circuitCount: a whole number from 1 to MAX_CIRCUITS.
fn circuit_count(n: f64) -> f64 {
    let r = if n.is_finite() { n } else { 1.0 };
    js::max(1.0, js::min(MAX_CIRCUITS, js::round(r)))
}

/// arrayPlaces: the top-left corners of a linear array of externals from a toward b, a box and a pitch apart (arrayPlacesTs).
fn array_places(input: &Value) -> Result<Value, String> {
    let a = (num(input.at(0))?, num(input.at(1))?);
    let b = (num(input.at(2))?, num(input.at(3))?);
    let w = num(input.at(4))?;
    let h = num(input.at(5))?;
    let pitch = num(input.at(6))?;
    let len = js::hypot2(b.0 - a.0, b.1 - a.1);
    if len < 1e-6 {
        return Ok(Value::F64s(vec![a.0, a.1]));
    }
    let ux = (b.0 - a.0) / len;
    let uy = (b.1 - a.1) / len;
    let step = ux.abs() * (w + pitch) + uy.abs() * (h + pitch);
    let count = js::min(MAX_ARRAY, (len / step + 1e-9).floor() + 1.0);
    let mut out: Vec<f64> = Vec::new();
    let mut i = 0.0;
    while i < count {
        out.push(a.0 + ux * step * i);
        out.push(a.1 + uy * step * i);
        i += 1.0;
    }
    Ok(Value::F64s(out))
}

/// externalSockets: which sockets are kept (the first `circuitCount` of the sort by slot, then id), and the new circuits'
/// numbers, ids and slots, three numbers each (externalSocketsTs). The kept sockets' indices come in the sorted order.
fn sockets(input: &Value) -> Result<Value, String> {
    let ex = input.at(0).nums().ok_or_else(|| hand("the sockets are numbers"))?;
    let names_v = input.at(1).as_arr().ok_or_else(|| hand("the names are a list"))?;
    let circuits = num(input.at(2))?;
    if ex.len() % 3 != 0 || !finite(&ex) {
        return Err(hand("sockets of three finite numbers"));
    }
    let count = ex.len() / 3;
    if names_v.len() != count {
        return Err(hand("a name for each socket"));
    }
    let mut names: Vec<&str> = Vec::with_capacity(count);
    for v in names_v {
        match v {
            Value::Str(s) => names.push(s.as_str()),
            _ => return Err(hand("a name that is text")),
        }
    }
    let id = |i: usize| ex[3 * i];
    let slot = |i: usize| ex[3 * i + 1];
    let matches = |i: usize| ex[3 * i + 2] != 0.0;

    // the sort: by slot, then id (JavaScript's `a.slot - b.slot || a.id - b.id`), stable
    let mut order: Vec<usize> = (0..count).collect();
    order.sort_by(|&a, &b| {
        let d = slot(a) - slot(b);
        let c = if d != 0.0 { d } else { id(a) - id(b) };
        if c < 0.0 {
            Ordering::Less
        } else if c > 0.0 {
            Ordering::Greater
        } else {
            Ordering::Equal
        }
    });
    let target = circuit_count(circuits);
    let kept: Vec<usize> = order[..(target as usize).min(count)].to_vec();

    // Math.max(0, ...every id) and Math.max(-1, ...the kept sockets on the side), then the names taken
    let mut id_max = js::max_of(&std::iter::once(0.0).chain((0..count).map(id)).collect::<Vec<f64>>());
    let mut slot_max = js::max_of(&std::iter::once(-1.0).chain(kept.iter().filter(|&&i| matches(i)).map(|&i| slot(i))).collect::<Vec<f64>>());
    let mut taken: HashSet<String> = kept.iter().map(|&i| names[i].to_string()).collect();
    let mut k = kept.len() as f64;
    let mut n: u64 = 0;
    let mut added: Vec<f64> = Vec::new();
    while k < target {
        n += 1;
        while taken.contains(&n.to_string()) {
            n += 1;
        }
        taken.insert(n.to_string());
        id_max += 1.0;
        slot_max += 1.0;
        added.extend_from_slice(&[id_max, slot_max, n as f64]);
        k += 1.0;
    }
    let kept_f: Vec<f64> = kept.iter().map(|&i| i as f64).collect();
    Ok(Value::Arr(vec![Value::F64s(kept_f), Value::F64s(added)]))
}
