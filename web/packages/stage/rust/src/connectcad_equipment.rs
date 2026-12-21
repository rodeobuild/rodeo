//! stage/src/connectcadEquipment.ts's sums, step for step (the same float operations in the same order as the TypeScript
//! bodies, which still run without stage.wasm as freeAtTs and so on): module 57, ops 5701 to 5704.
//!
//! The objects stay in TypeScript: each item's placement, its rack and its frame are read from the drawing. What crosses
//! is numbers.
//!
//! - freeOf (5701): the rack's units taken on one side, 3 numbers each (u, units, half: 1 for a half-width item), then the
//!   query (u, units, half). Gives 1 when the units are free, else 0 (the filter and the half-width rule of freeAt).
//! - hitEquipment (5702): each item's placement and depth, 5 numbers each (x, y, angle, width, depth) and then its frame
//!   flag (1 for a rack frame), then the point (x, y). Gives the index of the item the point is on (the smallest, a frame
//!   losing to an item in it), or -1.
//! - ringsOf (5703): each item's placement, the cosine and sine of its angle (the TypeScript's Math.cos and Math.sin of
//!   angle * PI / 180), its width and depth, 6 numbers each. Gives the 8 numbers of its outline in plan (the four corners,
//!   from its front-left, through toWorld).
//! - belowRack (5704): the units of the items below a rack, each one's lowest unit, as numbers. Gives the least of them
//!   and 0 (Math.min(0, ...)).

use rodeo_format::js;
use rodeo_format::Value;

use crate::held_lists;

/** EAR in rackShapes.ts: how far an item's outline reaches out in front of its frame */
const EAR: f64 = 25.0;

/** toWorld: a point in an item's own frame at its placement (rotation by the angle in degrees, then the translation) */
fn to_world(x: f64, y: f64, angle: f64, qx: f64, qy: f64) -> (f64, f64) {
    let t = (angle * std::f64::consts::PI) / 180.0;
    (x + qx * js::cos(t) - qy * js::sin(t), y + qx * js::sin(t) + qy * js::cos(t))
}

/** freeOf: 1 when no taken run overlaps the units (or the one half-width run sharing the unit is the query's own) */
pub fn free_of(taken: &[f64], query: &[f64]) -> f64 {
    free_skipping(taken, query, usize::MAX)
}

/** freeOf with the taken run at index `skip` left out (the item being moved: its own units are not taken). */
pub fn free_skipping(taken: &[f64], query: &[f64], skip: usize) -> f64 {
    let (u, units, half) = (query[0], query[1], query[2] != 0.0);
    let mut count = 0usize;
    let mut first = (0.0, 0.0, false);
    // the runs as triples read in order (no index check per number)
    for (t, run) in taken.chunks_exact(3).enumerate() {
        if t == skip {
            continue;
        }
        let (tu, tunits, thalf) = (run[0], run[1], run[2] != 0.0);
        if tu >= 1.0 && tu < u + units && u < tu + tunits {
            if count == 0 {
                first = (tu, tunits, thalf);
            }
            count += 1;
            // the answer is settled once a second run is hit, or the first one when no half-width run may be let by
            if count >= 2 || !half {
                break;
            }
        }
    }
    if count == 0 || (half && count == 1 && first.2 && first.0 == u) {
        1.0
    } else {
        0.0
    }
}

/** hitEquipment: the winning item's index (the smallest outline, a frame behind an item in it), or -1 */
pub fn hit_equipment(items: &[f64], p: (f64, f64)) -> f64 {
    let n = items.len() / 6;
    let mut best: Option<(usize, bool, f64)> = None; // (index, frame, area)
    for i in 0..n {
        let (ax, ay, angle, width, depth) = (items[6 * i], items[6 * i + 1], items[6 * i + 2], items[6 * i + 3], items[6 * i + 4]);
        let frame = items[6 * i + 5] != 0.0;
        // in its own frame: across from its front's middle, back into its depth (and a little in front)
        let t = (-angle * std::f64::consts::PI) / 180.0;
        let (dx, dy) = (p.0 - ax, p.1 - ay);
        let qx = dx * js::cos(t) - dy * js::sin(t);
        let qy = dx * js::sin(t) + dy * js::cos(t);
        if qx.abs() > width / 2.0 || qy < -EAR || qy > depth {
            continue;
        }
        let area = width * depth;
        let take = match best {
            None => true,
            Some((_, bframe, barea)) => (bframe && !frame) || (bframe == frame && area < barea),
        };
        if take {
            best = Some((i, frame, area));
        }
    }
    best.map_or(-1.0, |(i, _, _)| i as f64)
}

/** hitEquipment over the held items (8 numbers each: x, y, angle, width, depth, frame flag, then cos and sin of -angle in
 * degrees, computed in TypeScript with Math.cos and Math.sin as hitEquipmentTs does, so the rotation is the same to the
 * bit and the module does no trigonometry per query). Same answer as hit_equipment. */
pub fn hit_held(items: &[f64], p: (f64, f64)) -> f64 {
    let n = items.len() / 8;
    let mut best: Option<(usize, bool, f64)> = None; // (index, frame, area)
    for i in 0..n {
        let r = &items[8 * i..8 * i + 8];
        let (ax, ay, width, depth) = (r[0], r[1], r[3], r[4]);
        let frame = r[5] != 0.0;
        let (c, s) = (r[6], r[7]);
        let (dx, dy) = (p.0 - ax, p.1 - ay);
        let qx = dx * c - dy * s;
        let qy = dx * s + dy * c;
        if qx.abs() > width / 2.0 || qy < -EAR || qy > depth {
            continue;
        }
        let area = width * depth;
        let take = match best {
            None => true,
            Some((_, bframe, barea)) => (bframe && !frame) || (bframe == frame && area < barea),
        };
        if take {
            best = Some((i, frame, area));
        }
    }
    best.map_or(-1.0, |(i, _, _)| i as f64)
}

/** ringsOf: each item's outline in plan, 8 numbers each: the corners (-w, 0), (w, 0), (w, d), (-w, d) through toWorld */
fn rings_of(items: &[f64]) -> Vec<f64> {
    let mut out = Vec::new();
    rings_into(items, &mut out);
    out
}

/// ringsOf's outline numbers, appended to `out` (8 a item).
fn rings_into(items: &[f64], out: &mut Vec<f64>) {
    let n = items.len() / 6;
    // the answer made full size once and written by index (a push per number cost a capacity check each)
    out.clear();
    out.resize(8 * n, 0.0);
    // the cosine and sine of each item's angle come from the TypeScript (the same Math calls toWorld makes), so the module
    // asks the engine for none: the engine's trig crossing was most of the call
    for (item, o) in items.chunks_exact(6).zip(out.chunks_exact_mut(8)) {
        let (ax, ay, c, s, width, depth) = (item[0], item[1], item[2], item[3], item[4], item[5]);
        let w = width / 2.0;
        for (k, (qx, qy)) in [(-w, 0.0), (w, 0.0), (w, depth), (-w, depth)].into_iter().enumerate() {
            o[2 * k] = ax + qx * c - qy * s;
            o[2 * k + 1] = ay + qx * s + qy * c;
        }
    }
}

/** belowRack: the least of 0 and each item's lowest unit */
pub fn below_rack(units: &[f64]) -> f64 {
    units.iter().fold(0.0, |least, &u| js::min(least, u))
}

/** The held forms (fast lane, 2026-12-21): the list is kept in the module under its key (held_lists.rs, module 66), so a
 * query sends its key and its own numbers only. 5707 hitHeld: [key, x, y] over the held items (eight numbers each, see
 * hit_held), answers the index of the item plus one (0 for none, so -1 is left for a key the module does not hold); 5708
 * freeHeld: [key, u, units, half, skip] over the held runs (three each; skip: the index of the run left out, or -1),
 * answers 1 or 0. Each answers what 5702 and 5701 would, encoded as said; -1 when the key is not held. */
pub fn fast(own: u32, input: &[f64], out: &mut Vec<f64>) -> bool {
    match own {
        // ringsOf (5703): the items' six numbers each, the outline's eight numbers each written into the answer
        3 if input.len() % 6 == 0 => {
            rings_into(input, out);
            true
        }
        7 if input.len() == 3 => {
            let got = held_lists::with(input[0], |items| hit_held(items, (input[1], input[2])) + 1.0);
            out.push(got.unwrap_or(held_lists::NOT_HELD));
            true
        }
        8 if input.len() == 5 => {
            let skip = if input[4] >= 0.0 { input[4] as usize } else { usize::MAX };
            let query = [input[1], input[2], input[3]];
            let got = held_lists::with(input[0], |taken| free_skipping(taken, &query, skip));
            out.push(got.unwrap_or(held_lists::NOT_HELD));
            true
        }
        _ => false,
    }
}

/** The module's operations for connectcadEquipment.ts (module 57). */
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    let nums = |i: usize, what: &str| input.at(i).nums().ok_or_else(|| format!("the {what} are numbers"));
    match own {
        1 => {
            let taken = nums(0, "taken")?;
            let query = nums(1, "query")?;
            Ok(Value::Num(free_of(&taken, &query)))
        }
        2 => {
            let items = nums(0, "items")?;
            let p = nums(1, "point")?;
            Ok(Value::Num(hit_equipment(&items, (p[0], p[1]))))
        }
        3 => Ok(Value::F64s(rings_of(&nums(0, "items")?))),
        4 => Ok(Value::Num(below_rack(&nums(0, "units")?))),
        _ => Err(format!("no operation {own} in connectcadEquipment")),
    }
}
