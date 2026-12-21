//! The align and distribute maths (src/app/alignDistribute.ts, alignDistribute3d.ts through it), as geom module 33: op 3301
//! alignAxis and op 3302 distributeAxis, one axis at a time; op 3303 incrementMoves (alignIncrement.ts, increment_moves).
//! An item along the axis is three numbers: its low and its high corner, and the number it lines up by (its value,
//! alignDistribute.ts valueTs: its locus point, else its low, high, insertion point or centre by the measure). The
//! TypeScript works the value out (valueTs), so the module reads three numbers an item, not six. Each TypeScript step is
//! kept, in the same order. The sorts are stable, as the TypeScript's: a comparator that answers NaN is read as equal, as
//! the TypeScript reads it.
//!
//! The items are read by index from the numbers, and the answers are written onto a caller's buffer, so the fast lane
//! makes no Vec per call (2026-12-21); the general call uses the same code over its own list.

use rodeo_format::js;
use rodeo_format::Value;

/// One item along the axis: its low and high corners, and the number it lines up by.
#[derive(Clone, Copy)]
struct It {
    lo: f64,
    hi: f64,
    val: f64,
}

/// Item `i` of the three-number items in `v`.
#[inline]
fn it_at(v: &[f64], i: usize) -> It {
    It { lo: v[3 * i], hi: v[3 * i + 1], val: v[3 * i + 2] }
}

/// How many items `v` holds (chunks of three).
#[inline]
fn count_of(v: &[f64]) -> usize {
    v.len() / 3
}

/// The measure codes: 0 min (low edge), 1 centre, 2 max (high edge), 3 insertion point, 4 spacing. The six numbers an
/// item has in the general call: low, high, insertion point, whether it has one, locus point, whether it is a locus.
#[derive(Clone, Copy)]
struct Six {
    lo: f64,
    hi: f64,
    ins: f64,
    has_ins: bool,
    loc: f64,
    has_loc: bool,
}

/// value (alignDistribute.ts): the number an item lines up by.
#[inline]
fn value(it: &Six, by: u32) -> f64 {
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

/// The indexes 0..n in the order the TypeScript's `[...list].sort((p, q) => key(p) - key(q))` leaves them: V8's own sort
/// (js::sort_by), so a NaN difference counts as equal exactly as there. `key(i)` is read in the comparator, as the TypeScript does.
///
/// When every key is finite the comparator is a consistent total order (a difference of finite numbers is zero only for
/// equal ones, and its sign is the order), so any stable sort leaves the same order: a stable insertion sort then, with
/// no allocation of TimSort's (up to 64 items). A NaN or infinite key goes to js::sort_by, which counts NaN as equal.
fn order_by(n: usize, key: impl Fn(usize) -> f64) -> Vec<usize> {
    let mut order: Vec<usize> = (0..n).collect();
    if n <= 64 {
        let mut k = [0.0f64; 64];
        let mut finite = true;
        for (i, slot) in k.iter_mut().enumerate().take(n) {
            *slot = key(i);
            finite &= slot.is_finite();
        }
        if finite {
            for i in 1..n {
                let x = order[i];
                let kx = k[x];
                let mut j = i;
                while j > 0 && k[order[j - 1]] > kx {
                    order[j] = order[j - 1];
                    j -= 1;
                }
                order[j] = x;
            }
            return order;
        }
    }
    js::sort_by(&mut order, |&p, &q| key(p) - key(q));
    order
}

/// alignAxis: how far each item moves to line up by `by` with the target: the anchor's value, or else the extent of all
/// items. `anchor` is the item that stays put (None for none); it gets no move. The answer is written onto `out` as a
/// [flag, move] pair per item: flag 1 with its move, or 0 for the anchor.
fn align_axis(n: usize, item: impl Fn(usize) -> It, by: u32, anchor: Option<usize>, out: &mut Vec<f64>, flags: bool) {
    let target = match anchor {
        Some(i) => item(i).val,
        None => {
            // Math.min over the lows, Math.max over the highs, in the item order (js::min_of's fold)
            let (mut lo, mut hi) = (f64::INFINITY, f64::NEG_INFINITY);
            if by != 2 {
                for i in 0..n {
                    lo = js::min(lo, item(i).lo);
                }
            }
            if by != 0 {
                for i in 0..n {
                    hi = js::max(hi, item(i).hi);
                }
            }
            match by {
                0 => lo,
                2 => hi,
                _ => (lo + hi) / 2.0,
            }
        }
    };
    for i in 0..n {
        if Some(i) == anchor {
            if flags {
                out.extend([0.0, 0.0]);
            }
        } else if flags {
            out.extend([1.0, target - item(i).val]);
        } else {
            out.push(target - item(i).val);
        }
    }
}

/// distributeAxis: how far each item moves to be spread evenly (by `by`, or with equal gaps for spacing, 4), the outermost
/// two staying. Written onto `out` as [index, move] pairs in the order the TypeScript sets them in its Map (the sorted
/// order), so the caller can build the Map in that insertion order.
fn distribute_axis(n: usize, item: impl Fn(usize) -> It, by: u32, out: &mut Vec<f64>) {
    if n == 0 {
        return;
    }
    if by == 4 {
        let order = order_by(n, |i| item(i).lo);
        let start = item(order[0]).lo;
        let mut end = f64::NEG_INFINITY;
        let mut sizes = 0.0f64;
        for &i in &order {
            let it = item(i);
            end = js::max(end, it.hi);
            sizes += it.hi - it.lo;
        }
        let gap = (end - start - sizes) / (n as f64 - 1.0);
        let mut cursor = start;
        for &i in &order {
            let it = item(i);
            out.extend([i as f64, cursor - it.lo]);
            cursor += (it.hi - it.lo) + gap;
        }
        return;
    }
    let order = order_by(n, |i| item(i).val);
    let first = item(order[0]).val;
    let step = (item(order[n - 1]).val - first) / (n as f64 - 1.0);
    for (k, &i) in order.iter().enumerate() {
        out.extend([i as f64, first + k as f64 * step - item(i).val]);
    }
}

/// distributeMoves (op 3305, distributeMoves in alignDistribute.ts): the same moves as distribute_axis, written at each
/// item's index (the item order), so the caller reads them by index and no pair or Map is made. The sums and the order are
/// distribute_axis's, the same operations in the same order. Spacing (by 4) reads each item's low and high; the other
/// measures read the one number each item lines up by.
fn distribute_moves(n: usize, item: impl Fn(usize) -> It, by: u32, out: &mut Vec<f64>) {
    out.clear();
    out.resize(n, 0.0);
    if n == 0 {
        return;
    }
    if by == 4 {
        let order = order_by(n, |i| item(i).lo);
        let start = item(order[0]).lo;
        let mut end = f64::NEG_INFINITY;
        let mut sizes = 0.0f64;
        for &i in &order {
            let it = item(i);
            end = js::max(end, it.hi);
            sizes += it.hi - it.lo;
        }
        let gap = (end - start - sizes) / (n as f64 - 1.0);
        let mut cursor = start;
        for &i in &order {
            let it = item(i);
            out[i] = cursor - it.lo;
            cursor += (it.hi - it.lo) + gap;
        }
        return;
    }
    let order = order_by(n, |i| item(i).val);
    let first = item(order[0]).val;
    let step = (item(order[n - 1]).val - first) / (n as f64 - 1.0);
    for (k, &i) in order.iter().enumerate() {
        out[i] = first + k as f64 * step - item(i).val;
    }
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
/// alignAxis: [by, anchor (-1 for none), three numbers an item]; the move of each item but the anchor, in item order.
/// distributeAxis: [by, three numbers an item]; [index, move] pairs. incrementMoves: [x, y, z on, plan, step, rows].
/// False for a shape with no fast form (the general call then answers it, or throws).
pub fn fast(own: u32, input: &[f64], out: &mut Vec<f64>) -> bool {
    match own {
        1 if input.len() >= 2 && (input.len() - 2) % 3 == 0 => {
            let by = input[0] as u32;
            let anchor = input[1];
            let anchor = if anchor >= 0.0 { Some(anchor as usize) } else { None };
            let items = &input[2..];
            // only the moves, in item order, the anchor left out (the TypeScript knows which it is): a short answer
            align_axis(count_of(items), |i| it_at(items, i), by, anchor, out, false);
            true
        }
        2 if !input.is_empty() && (input.len() - 1) % 3 == 0 => {
            let by = input[0] as u32;
            let items = &input[1..];
            distribute_axis(count_of(items), |i| it_at(items, i), by, out);
            true
        }
        3 if input.len() >= 5 => {
            out.extend(increment_moves(&input[0..3], input[3], input[4], &input[5..]));
            true
        }
        // distributeMoves (op 3305): [by, then two numbers an item for spacing (its low and high), else the one number it
        // lines up by]; the answer is the move of each item, in item order
        5 if !input.is_empty() => {
            let by = input[0] as u32;
            let items = &input[1..];
            if by == 4 {
                if items.len() % 2 != 0 {
                    return false;
                }
                distribute_moves(items.len() / 2, |i| It { lo: items[2 * i], hi: items[2 * i + 1], val: items[2 * i] }, by, out);
            } else {
                distribute_moves(items.len(), |i| It { lo: 0.0, hi: 0.0, val: items[i] }, by, out);
            }
            true
        }
        _ => false,
    }
}

/// The general call's list of items: six numbers an item, read from a Value, each as its three (low, high, value).
fn list_of(v: &Value, by: u32) -> Vec<It> {
    let nums = v.nums().unwrap_or_default();
    (0..nums.len() / 6)
        .map(|i| {
            let c = &nums[6 * i..6 * i + 6];
            let six = Six { lo: c[0], hi: c[1], ins: c[2], has_ins: c[3] == 1.0, loc: c[4], has_loc: c[5] == 1.0 };
            It { lo: six.lo, hi: six.hi, val: value(&six, by) }
        })
        .collect()
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // alignAxis: [by, anchor (-1 for none), [six numbers an item]]: [flag, move] per item, flag 0 for the anchor
        1 => {
            let by = input.at(0).as_f64().unwrap_or(f64::NAN) as u32;
            let anchor = input.at(1).as_f64().unwrap_or(-1.0);
            let anchor = if anchor >= 0.0 { Some(anchor as usize) } else { None };
            let list = list_of(&input.at(2), by);
            let mut out = Vec::with_capacity(list.len() * 2);
            align_axis(list.len(), |i| list[i], by, anchor, &mut out, true);
            Ok(Value::Nums(out))
        }
        // distributeAxis: [by, [six numbers an item]]: [index, move] pairs in the order the Map is set
        2 => {
            let by = input.at(0).as_f64().unwrap_or(f64::NAN) as u32;
            let list = list_of(&input.at(1), by);
            let mut out = Vec::with_capacity(list.len() * 2);
            distribute_axis(list.len(), |i| list[i], by, &mut out);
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
