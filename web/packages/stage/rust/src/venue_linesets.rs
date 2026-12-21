//! venueLinesets.ts's linesetProblems and newLinesets, step for step (the same float operations in the same order as the
//! TypeScript bodies, which still run without stage.wasm as linesetProblemsTs and newLinesetsTs): module 49.
//!
//! 4901 linesetProblems (the numbers of each lineset's check: its load, whether it is overweight, which linesets are too
//! close to it and which drops or legs are within the heat distance, and which venue and cloth checks it fails). The
//! TypeScript matches the instruments to each lineset by name (strings), sums their weights, and groups the linesets by id
//! (the first with each id), so that "another lineset" means another id as the TypeScript's `o.id !== ls.id` does; it writes
//! the flags' text.
//! Input: one Float64Array: the count, whether there is a venue (1 or 0), the venue's stage depth, stage width and grid
//! height, then each lineset's upMm, battenMm, capacityKg, inTrimMm, outTrimMm, weightKg, clothMm, kind (its index in
//! LINESET_KINDS, or 7 for none), its instrumentKg and its id group. Output: per lineset, in order: usedKg, overweight (1
//! or 0), the venue and cloth bits (bit 0 upstage of the stage depth, 1 batten wider than the stage, 2 in trim above the grid,
//! 3 out trim within the clearance of the grid, 4 cloth below the floor at trim), then the count and indexes of the close
//! linesets, then the count and indexes of the near drops and legs (only for an electric).
//!
//! 4902 newLinesets: input count, firstUp, spacing; output each lineset's upMm (firstUp + i * spacing). A count above
//! 10,000 is refused (the TypeScript refuses it too).
//!
//! 4903 hangLevels: input the level step, the count, then each label's x, base and length (in the order the hang plot places
//! them). Output: each label's level, the least that no earlier label runs into (the hang plot's loop).

use rodeo_format::js;
use rodeo_format::Value;

/** CLEARANCE.closeMm: two linesets closer than this are flagged */
const CLOSE_MM: f64 = 150.0;
/** CLEARANCE.heatMm: an electric within this of a drop or leg is flagged */
const HEAT_MM: f64 = 300.0;
/** CLEARANCE.outGridMm: an out trim this close to the grid is flagged */
const OUT_GRID_MM: f64 = 1000.0;
/** the kinds' indexes in LINESET_KINDS: electric, border, leg, drop */
const KIND_ELECTRIC: u32 = 1;
const KIND_BORDER: u32 = 2;
const KIND_LEG: u32 = 3;
const KIND_DROP: u32 = 4;
/** the most linesets a count may ask for */
const MAX_LINESETS: f64 = 10000.0;

/** One lineset's numbers, read from the input. */
#[derive(Clone, Copy)]
struct Line {
    up: f64,
    batten: f64,
    cap: f64,
    in_trim: f64,
    out_trim: f64,
    weight: f64,
    cloth: f64,
    kind: u32,
    inst_kg: f64,
    group: f64,
}

/** linesetProblems' numbers. */
fn problems(f: &[f64]) -> Value {
    let g = |i: usize| f.get(i).copied().unwrap_or(f64::NAN);
    let n = g(0) as usize;
    let venue = g(1) != 0.0;
    let (depth, width, grid) = (g(2), g(3), g(4));
    let lines: Vec<Line> = (0..n)
        .map(|k| {
            let b = 5 + 10 * k;
            Line {
                up: g(b),
                batten: g(b + 1),
                cap: g(b + 2),
                in_trim: g(b + 3),
                out_trim: g(b + 4),
                weight: g(b + 5),
                cloth: g(b + 6),
                kind: if g(b + 7).is_nan() { 7 } else { g(b + 7) as u32 },
                inst_kg: g(b + 8),
                group: g(b + 9),
            }
        })
        .collect();

    let mut out: Vec<f64> = Vec::new();
    for (k, ls) in lines.iter().enumerate() {
        let used = ls.weight + ls.inst_kg;
        let overweight = ls.cap > 0.0 && used > ls.cap;
        // the other linesets (another id) within the close distance, in order
        let close: Vec<usize> = lines
            .iter()
            .enumerate()
            .filter(|(j, o)| *j != k && o.group != ls.group && (o.up - ls.up).abs() < CLOSE_MM)
            .map(|(j, _)| j)
            .collect();
        // the drops and legs within the heat distance of an electric
        let near: Vec<usize> = if ls.kind == KIND_ELECTRIC {
            lines
                .iter()
                .enumerate()
                .filter(|(_, o)| (o.kind == KIND_DROP || o.kind == KIND_LEG) && (o.up - ls.up).abs() < HEAT_MM)
                .map(|(j, _)| j)
                .collect()
        } else {
            Vec::new()
        };
        let mut bits = 0u32;
        if venue {
            if ls.up > depth {
                bits |= 1;
            }
            if ls.batten > width {
                bits |= 2;
            }
            if ls.in_trim > grid {
                bits |= 4;
            }
            if ls.out_trim > grid - OUT_GRID_MM {
                bits |= 8;
            }
        }
        if (ls.kind == KIND_BORDER || ls.kind == KIND_LEG) && ls.cloth > 0.0 && ls.in_trim - ls.cloth < 0.0 {
            bits |= 16;
        }
        out.push(used);
        out.push(if overweight { 1.0 } else { 0.0 });
        out.push(bits as f64);
        out.push(close.len() as f64);
        out.extend(close.iter().map(|&j| j as f64));
        out.push(near.len() as f64);
        out.extend(near.iter().map(|&j| j as f64));
    }
    Value::F64s(out)
}

/** newLinesets' numbers: each lineset's upMm. */
fn new_ups(f: &[f64]) -> Result<Value, String> {
    let g = |i: usize| f.get(i).copied().unwrap_or(f64::NAN);
    let (count, first_up, spacing) = (g(0), g(1), g(2));
    if count > MAX_LINESETS {
        return Err(format!("a venue has at most {MAX_LINESETS} linesets"));
    }
    let n = js::max(0.0, js::round(count));
    let mut out: Vec<f64> = Vec::new();
    let mut i = 0.0;
    while i < n {
        out.push(first_up + i * spacing);
        i += 1.0;
    }
    Ok(Value::F64s(out))
}

/** Whether label b runs into label a (the hang plot's clashes): the two lie within a text's height across the run and overlap along it. */
fn clashes(ax: f64, ay: f64, alen: f64, bx: f64, by: f64, blen: f64) -> bool {
    let dx = bx - ax;
    let dy = by - ay;
    let across = 0.71 * (dx + dy);
    let along = 0.71 * (dx - dy);
    across.abs() < 12.0 && along < alen && along + blen > 0.0
}

/** hangLevels(items, level): each label's level, the least that no earlier label runs into, in the order given. Input: the
 level step, the count, then each label's x, base and length. Output: each level as a number. */
pub fn hang_levels(f: &[f64]) -> Value {
    let g = |i: usize| f.get(i).copied().unwrap_or(f64::NAN);
    let level = g(0);
    let n = g(1) as usize;
    // each placed label's x, y and length, in the order given
    let mut placed: Vec<(f64, f64, f64)> = Vec::with_capacity(n);
    let mut out = Vec::with_capacity(n);
    for k in 0..n {
        let (x, base, len) = (g(2 + 3 * k), g(3 + 3 * k), g(4 + 3 * k));
        let mut l: f64 = 0.0;
        while placed.iter().any(|&(ax, ay, alen)| clashes(ax, ay, alen, x, base - l * level, len)) {
            l += 1.0;
        }
        placed.push((x, base - l * level, len));
        out.push(l);
    }
    Value::F64s(out)
}

/** The module's operations of this file: called by lib.rs for the ops 4901 and up. */
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    let f = input
        .at(0)
        .nums()
        .ok_or_else(|| "the numbers are numbers".to_string())?;
    match own {
        1 => Ok(problems(&f)),
        2 => new_ups(&f),
        3 => Ok(hang_levels(&f)),
        _ => Err(format!("no operation {own} in venueLinesets")),
    }
}
