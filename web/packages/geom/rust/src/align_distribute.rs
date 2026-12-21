//! The align and distribute maths (src/app/alignDistribute.ts, alignDistribute3d.ts through it), as geom module 33: op 3301
//! alignAxis and op 3302 distributeAxis, one axis at a time; op 3303 incrementMoves (alignIncrement.ts, increment_moves). An item is six numbers: its low and high corners along the axis,
//! its insertion point along it and whether it has one, its locus point along it and whether it is a locus (alignDistribute.ts
//! packAxis). Each TypeScript step is kept, in the same order. The sorts are stable, as the TypeScript's: a comparator that
//! answers NaN is read as equal, as the TypeScript reads it.

use rodeo_format::js;
use rodeo_format::Value;

/// One item along the axis (see the module's note on the six numbers).
#[derive(Clone, Copy)]
struct It {
    lo: f64,
    hi: f64,
    ins: f64,
    has_ins: bool,
    loc: f64,
    has_loc: bool,
}

fn items(v: &[f64]) -> Vec<It> {
    v.chunks_exact(6)
        .map(|c| It {
            lo: c[0],
            hi: c[1],
            ins: c[2],
            has_ins: c[3] == 1.0,
            loc: c[4],
            has_loc: c[5] == 1.0,
        })
        .collect()
}

/// The measure codes: 0 min (low edge), 1 centre, 2 max (high edge), 3 insertion point, 4 spacing.
/// value (alignDistribute.ts): the number an item lines up by.
fn value(it: &It, by: u32) -> f64 {
    if it.has_loc {
        return it.loc;
    }
    match by {
        0 => it.lo,
        2 => it.hi,
        // an object without an insertion point (along this axis) goes by its centre
        3 if it.has_ins => it.ins,
        _ => (it.lo + it.hi) / 2.0,
    }
}

/// The indexes of `keys` in the order the TypeScript's `[...list].sort((p, q) => key(p) - key(q))` leaves them: V8's own sort
/// (js::sort_by), so a NaN difference counts as equal exactly as there.
fn order_by(keys: &[f64]) -> Vec<usize> {
    let mut order: Vec<usize> = (0..keys.len()).collect();
    js::sort_by(&mut order, |&p, &q| keys[p] - keys[q]);
    order
}

/// alignAxis: how far each item moves to line up by `by` with the target: the anchor's value, or else the extent of all
/// items. `anchor` is the item that stays put (None for none); it gets no move. Each entry is None for the anchor.
pub fn align_axis(list: &[It], by: u32, anchor: Option<usize>) -> Vec<Option<f64>> {
    let lo: Vec<f64> = list.iter().map(|it| it.lo).collect();
    let hi: Vec<f64> = list.iter().map(|it| it.hi).collect();
    let target = match anchor {
        Some(i) => value(&list[i], by),
        None => match by {
            0 => js::min_of(&lo),
            2 => js::max_of(&hi),
            _ => (js::min_of(&lo) + js::max_of(&hi)) / 2.0,
        },
    };
    list.iter()
        .enumerate()
        .map(|(i, it)| if Some(i) == anchor { None } else { Some(target - value(it, by)) })
        .collect()
}

/// distributeAxis: how far each item moves to be spread evenly (by `by`, or with equal gaps for spacing, 4), the outermost
/// two staying. Returns (item index, move) for each item in the order the TypeScript sets them in its Map (the sorted order),
/// so the caller can build the Map in that insertion order.
pub fn distribute_axis(list: &[It], by: u32) -> Vec<(usize, f64)> {
    let n = list.len();
    if n == 0 {
        return Vec::new();
    }
    if by == 4 {
        let lo: Vec<f64> = list.iter().map(|it| it.lo).collect();
        let order = order_by(&lo);
        let start = list[order[0]].lo;
        let mut end = f64::NEG_INFINITY;
        let mut sizes = 0.0f64;
        for &i in &order {
            end = js::max(end, list[i].hi);
            sizes += list[i].hi - list[i].lo;
        }
        let gap = (end - start - sizes) / (n as f64 - 1.0);
        let mut cursor = start;
        let mut out = Vec::with_capacity(n);
        for &i in &order {
            out.push((i, cursor - list[i].lo));
            cursor += (list[i].hi - list[i].lo) + gap;
        }
        return out;
    }
    let keys: Vec<f64> = list.iter().map(|it| value(it, by)).collect();
    let order = order_by(&keys);
    let first = keys[order[0]];
    let step = (keys[order[n - 1]] - first) / (n as f64 - 1.0);
    order
        .iter()
        .enumerate()
        .map(|(k, &i)| (i, first + k as f64 * step - keys[i]))
        .collect()
}

/// incrementMoves (alignIncrement.ts): each row's move in x, y and z to put its point on the increment: x and y to the nearest
/// multiple of `plan`, z to the nearest multiple of `step`. `flags` are x, y and z on or off; each row is [atX, atY, hasZ, z]
/// (hasZ 0 when the object has no 3D form). Returns [dx, dy, dz] per row.
pub fn increment_moves(flags: &[f64], plan: f64, step: f64, rows: &[f64]) -> Vec<f64> {
    let nearest = |v: f64, s: f64| js::round(v / s) * s;
    let on = |i: usize| flags.get(i).copied().unwrap_or(0.0) == 1.0;
    let mut out = Vec::with_capacity(rows.len() / 4 * 3);
    for r in rows.chunks_exact(4) {
        let (ax, ay) = (r[0], r[1]);
        out.push(if on(0) { nearest(ax, plan) - ax } else { 0.0 });
        out.push(if on(1) { nearest(ay, plan) - ay } else { 0.0 });
        out.push(if on(2) && r[2] == 1.0 { nearest(r[3], step) - r[3] } else { 0.0 });
    }
    out
}

/// The fast lane (lib.rs `fast`, 2026-12-21): alignAxis (op 3301), distributeAxis (3302) and incrementMoves (3303) on the
/// numbers as the TypeScript writes them into one kept array, the same functions as `call`, so the same answers to the bit.
/// alignAxis: [by, anchor (-1 for none), six numbers an item]; [flag, move] per item, flag 0 for the anchor.
/// distributeAxis: [by, six numbers an item]; [index, move] pairs. incrementMoves: [x, y, z on, plan, step, rows].
/// False for a shape with no fast form (the general call then answers it, or throws).
pub fn fast(own: u32, input: &[f64], out: &mut Vec<f64>) -> bool {
    match own {
        1 if input.len() >= 2 && (input.len() - 2) % 6 == 0 => {
            let by = input[0] as u32;
            let anchor = input[1];
            let anchor = if anchor >= 0.0 { Some(anchor as usize) } else { None };
            let list = items(&input[2..]);
            for m in align_axis(&list, by, anchor) {
                match m {
                    Some(d) => out.extend([1.0, d]),
                    None => out.extend([0.0, 0.0]),
                }
            }
            true
        }
        2 if !input.is_empty() && (input.len() - 1) % 6 == 0 => {
            let by = input[0] as u32;
            let list = items(&input[1..]);
            for (i, d) in distribute_axis(&list, by) {
                out.extend([i as f64, d]);
            }
            true
        }
        3 if input.len() >= 5 => {
            out.extend(increment_moves(&input[0..3], input[3], input[4], &input[5..]));
            true
        }
        _ => false,
    }
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // alignAxis: [by, anchor (-1 for none), [six numbers an item]]: [flag, move] per item, flag 0 for the anchor
        1 => {
            let by = input.at(0).as_f64().unwrap_or(f64::NAN) as u32;
            let anchor = input.at(1).as_f64().unwrap_or(-1.0);
            let anchor = if anchor >= 0.0 { Some(anchor as usize) } else { None };
            let list = items(&input.at(2).nums().unwrap_or_default());
            let mut out = Vec::with_capacity(list.len() * 2);
            for m in align_axis(&list, by, anchor) {
                match m {
                    Some(d) => out.extend([1.0, d]),
                    None => out.extend([0.0, 0.0]),
                }
            }
            Ok(Value::Nums(out))
        }
        // distributeAxis: [by, [six numbers an item]]: [index, move] pairs in the order the Map is set
        2 => {
            let by = input.at(0).as_f64().unwrap_or(f64::NAN) as u32;
            let list = items(&input.at(1).nums().unwrap_or_default());
            let mut out = Vec::with_capacity(list.len() * 2);
            for (i, d) in distribute_axis(&list, by) {
                out.extend([i as f64, d]);
            }
            Ok(Value::Nums(out))
        }
        // incrementMoves: [[x, y, z on], plan, step, [atX, atY, hasZ, z] per row]: [dx, dy, dz] per row
        3 => {
            let flags = input.at(0).nums().unwrap_or_default();
            let plan = input.at(1).as_f64().unwrap_or(f64::NAN);
            let step = input.at(2).as_f64().unwrap_or(f64::NAN);
            let rows = input.at(3).nums().unwrap_or_default();
            Ok(Value::Nums(increment_moves(&flags, plan, step, &rows)))
        }
        // alignLeaders (leaderAlign.ts): the leaders' shoulder and label points, leader_align.rs
        4 => crate::leader_align::call(input),
        _ => Err(format!("no operation {own} in align and distribute")),
    }
}
