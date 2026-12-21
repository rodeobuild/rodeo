//! stage/src/dmxPatch.ts's sums, step for step (the same float operations in the same order as the TypeScript bodies, which
//! still run without stage.wasm as patchIssuesTs and so on): module 54, ops 5401 to 5405.
//!
//! The strings stay in TypeScript: ids and channels are text, so a row crosses as numbers and a code. A channel's code is
//! its trimmed text's index (equal codes are equal texts), and an id's code is its index too, so a duplicate id finds the
//! same row a Map of the rows would (the last one). The sorts stay in TypeScript: patchOrder compares channels with
//! localeCompare, and the patch-issue sort is JavaScript's own.
//!
//! - patchIssues (5401): the patched rows in the TypeScript's sorted order, 4 numbers each (universe, address, span, channel
//!   code). Gives the problems in the order the TypeScript adds them, [row, issue] pairs: issue 0 overlap, 1 identical, 2
//!   multi, 3 outside.
//! - universeCells (5402): the universe's rows in order, 4 numbers each (address, span, channel code, id code), then the
//!   last address. Gives each address's state: 0 free, 1 ok, 2 overlap, 3 identical, 4 multi, 5 outside, 6 several.
//! - patchRun (5403): settings (channels, addresses, channel, increment, universe, address), the found rows in ids order
//!   (span, id code), then every row of all (universe, address, span, patched, id code). Gives 4 numbers a found row (left,
//!   channel number, universe, address), then the indexes into all that the new rows land on.
//! - freeStart (5404): the rows (universe, address, span, patched, skip), then the span. Gives the universe and address.
//! - nextConflict (5405): a flag per row in patch order (1 when it has a problem), then the index to start after (-1 for
//!   none). Gives the index of the next flagged row round to the start, or -1.

use rodeo_format::js;
use rodeo_format::Value;

const UNIVERSE_SIZE: f64 = 512.0;

/** the code of a pair's issue (pairIssue) */
fn pair_issue(addr_a: f64, addr_b: f64, same_channel: bool) -> f64 {
    if addr_a != addr_b {
        0.0
    } else if same_channel {
        1.0
    } else {
        2.0
    }
}

/// patchIssues: the sorted patched rows (4 each); the problems as [row, issue] pairs in the order they are added.
/// Only the first time a row takes an issue is sent: the TypeScript's add is idempotent for a (row, issue) it has
/// already added, so the answer is the same to the Set and the Map, and a row gets at most four pairs, not one per
/// overlap.
pub(crate) fn patch_issues(rows: &[f64]) -> Vec<f64> {
    let n = rows.len() / 4;
    let u = |i: usize| rows[4 * i];
    let a = |i: usize| rows[4 * i + 1];
    let span = |i: usize| rows[4 * i + 2];
    let ch = |i: usize| rows[4 * i + 3];
    let last = |i: usize| a(i) + span(i) - 1.0;
    // the issues each row has taken so far, one bit per issue code
    let mut seen = vec![0u8; n];
    let mut out = Vec::new();
    for i in 0..n {
        if last(i) > UNIVERSE_SIZE && seen[i] & 8 == 0 {
            seen[i] |= 8;
            out.extend([i as f64, 3.0]);
        }
        let mut j = i + 1;
        while j < n && u(j) == u(i) && a(j) <= last(i) {
            let code = pair_issue(a(i), a(j), ch(i) == ch(j));
            let bit = 1u8 << (code as u8);
            if seen[i] & bit == 0 {
                seen[i] |= bit;
                out.extend([i as f64, code]);
            }
            if seen[j] & bit == 0 {
                seen[j] |= bit;
                out.extend([j as f64, code]);
            }
            j += 1;
        }
    }
    out
}

/** universeCells: each address's state code, from the rows on it (rows as 4 numbers each, the last address given) */
pub(crate) fn universe_cells(rows: &[f64], end: f64) -> Vec<f64> {
    let mut out = Vec::new();
    universe_cells_into(rows, end, &mut out);
    out
}

/// universe_cells written onto `out` (the fast lane's). The rows on each address are kept as one flat index (a count per
/// address, then the rows in row order), so nothing is allocated per address; the lists, and so the codes, are the same.
pub(crate) fn universe_cells_into(rows: &[f64], end: f64, out: &mut Vec<f64>) {
    let n = rows.len() / 4;
    let addr = |i: usize| rows[4 * i];
    let span = |i: usize| rows[4 * i + 1];
    let ch = |i: usize| rows[4 * i + 2];
    let id = |i: usize| rows[4 * i + 3] as usize;
    // byId: the last row with each id
    let mut last_of_id: Vec<usize> = vec![usize::MAX; n + 1];
    for i in 0..n {
        let k = id(i);
        if k < last_of_id.len() {
            last_of_id[k] = i;
        }
    }
    let row_of = |entry: usize| last_of_id[id(entry)];
    let end = end as usize;
    // the addresses each row covers: from its address while within its span and the end
    let covers = |r: usize, each: &mut dyn FnMut(usize)| {
        let last = addr(r) + span(r) - 1.0;
        let mut a = addr(r) as usize;
        while (a as f64) <= last && a <= end {
            each(a);
            a += 1;
        }
    };
    let mut start: Vec<u32> = vec![0; end + 2];
    for r in 0..n {
        covers(r, &mut |a| start[a + 1] += 1);
    }
    for a in 0..=end {
        start[a + 1] += start[a];
    }
    let mut fill: Vec<u32> = start[..=end].to_vec();
    let mut on: Vec<u32> = vec![0; start[end + 1] as usize];
    for r in 0..n {
        covers(r, &mut |a| {
            on[fill[a] as usize] = r as u32;
            fill[a] += 1;
        });
    }
    out.reserve(end + 1);
    for a in 0..=end {
        let list = &on[start[a] as usize..start[a + 1] as usize];
        let code = if a == 0 || list.is_empty() {
            0.0
        } else if a as f64 > UNIVERSE_SIZE {
            5.0
        } else if list.len() == 1 {
            1.0
        } else {
            let mut kinds = [false; 4];
            for i in 0..list.len() {
                for j in (i + 1)..list.len() {
                    let (x, y) = (row_of(list[i] as usize), row_of(list[j] as usize));
                    let k = pair_issue(addr(x), addr(y), ch(x) == ch(y));
                    kinds[k as usize] = true;
                }
            }
            let count = kinds.iter().filter(|&&k| k).count();
            if count > 1 {
                6.0
            } else {
                // the cell code of the one issue: overlap 2, identical 3, multi 4 (a pair's code plus 2)
                kinds.iter().position(|&k| k).unwrap_or(0) as f64 + 2.0
            }
        };
        out.push(code);
    }
}

/** patchRun: the new rows' numbers, then the indexes of the other rows they land on */
fn patch_run(settings: &[f64], entries: &[f64], all: &[f64]) -> Vec<f64> {
    let channels = settings[0] != 0.0;
    let addresses = settings[1] != 0.0;
    let mut universe = js::max(1.0, settings[4].floor());
    let mut address = js::min(UNIVERSE_SIZE, js::max(1.0, settings[5].floor()));
    let ch0 = settings[2].floor();
    let inc = settings[3].floor();
    let mut out = Vec::new();
    // the rows that move: their spans and ids (a row's span is needed by the hits)
    let mut moved: Vec<(f64, f64, f64, f64)> = Vec::new(); // (universe, address, span, id code)
    let mut n = 0.0;
    for e in 0..entries.len() / 2 {
        let span = entries[2 * e];
        let id = entries[2 * e + 1];
        if addresses && span > UNIVERSE_SIZE {
            out.extend([1.0, 0.0, 0.0, 0.0]);
            continue;
        }
        let channel = ch0 + n * inc;
        let (mut row_universe, mut row_address) = (0.0, 0.0);
        if addresses {
            if address + span - 1.0 > UNIVERSE_SIZE {
                universe += 1.0;
                address = 1.0;
            }
            row_universe = universe;
            row_address = address;
            address += span;
            moved.push((row_universe, row_address, span, id));
        }
        out.extend([0.0, channel, row_universe, row_address]);
        n += 1.0;
    }
    if addresses {
        let moving: Vec<f64> = moved.iter().map(|m| m.3).collect();
        for o in 0..all.len() / 5 {
            let base = 5 * o;
            let (ou, oa, ospan, patched, oid) = (all[base], all[base + 1], all[base + 2], all[base + 3], all[base + 4]);
            if moving.contains(&oid) || patched == 0.0 {
                continue;
            }
            let o_last = oa + ospan - 1.0;
            if moved.iter().any(|&(ru, ra, rspan, _)| ru == ou && ra <= o_last && oa <= ra + rspan - 1.0) {
                out.push(o as f64);
            }
        }
    }
    out
}

/// Math.max of two numbers as the engine has it (NaN spreads; +0 is greater than -0), without a call into the engine for
/// each row: the loops below run it per row and per address.
fn max_js(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else if a > b {
        a
    } else if b > a {
        b
    } else if a.is_sign_negative() {
        b
    } else {
        a
    }
}

/// Math.min of two numbers as the engine has it (NaN spreads; -0 is less than +0), as max_js.
fn min_js(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else if a < b {
        a
    } else if b < a {
        b
    } else if a.is_sign_positive() {
        b
    } else {
        a
    }
}

/** freeStart: the first universe and address a span fits in, universe by universe from 1 */
pub fn free_start(rows: &[f64], span: f64) -> (f64, f64) {
    let n = rows.len() / 5;
    let need = js::min(UNIVERSE_SIZE, js::max(1.0, js::round(span)));
    let patched: Vec<usize> = (0..n).filter(|&r| rows[5 * r + 3] != 0.0 && rows[5 * r + 4] == 0.0).collect();
    let mut top = 0.0;
    for &r in &patched {
        top = max_js(top, rows[5 * r]);
    }
    let mut universe = 1.0;
    while universe <= top + 1.0 {
        let mut taken = [false; 514];
        for &r in &patched {
            if rows[5 * r] != universe {
                continue;
            }
            let (address, span_r) = (rows[5 * r + 1], rows[5 * r + 2]);
            let last = address + span_r - 1.0;
            let mut a = address;
            while a <= min_js(last, UNIVERSE_SIZE) {
                if a.fract() == 0.0 && a >= 0.0 && (a as usize) < taken.len() {
                    taken[a as usize] = true;
                }
                a += 1.0;
            }
        }
        let mut run = 0.0;
        for a in 1..=(UNIVERSE_SIZE as usize) {
            run = if taken[a] { 0.0 } else { run + 1.0 };
            if run == need {
                return (universe, a as f64 - need + 1.0);
            }
        }
        universe += 1.0;
    }
    (top + 1.0, 1.0)
}

/** nextConflict: the first flagged row after `from` round to the start, or -1 */
fn next_conflict(flags: &[f64], from: f64) -> f64 {
    let len = flags.len() as i64;
    if len == 0 {
        return -1.0;
    }
    for k in 1..=len {
        let idx = ((from as i64) + k + len) % len;
        if flags[idx as usize] != 0.0 {
            return idx as f64;
        }
    }
    -1.0
}

/** The module's operations for dmxPatch.ts (module 54). */
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    let nums = |i: usize, what: &str| input.at(i).nums().ok_or_else(|| format!("the {what} are numbers"));
    match own {
        1 => Ok(Value::F64s(patch_issues(&nums(0, "rows")?))),
        2 => {
            let rows = nums(0, "rows")?;
            let end = nums(1, "end")?.first().copied().unwrap_or(f64::NAN);
            Ok(Value::F64s(universe_cells(&rows, end)))
        }
        3 => {
            let settings = nums(0, "settings")?;
            let entries = nums(1, "entries")?;
            let all = nums(2, "rows")?;
            Ok(Value::F64s(patch_run(&settings, &entries, &all)))
        }
        4 => {
            let rows = nums(0, "rows")?;
            let span = nums(1, "span")?.first().copied().unwrap_or(f64::NAN);
            let (universe, address) = free_start(&rows, span);
            Ok(Value::F64s(vec![universe, address]))
        }
        5 => {
            let flags = nums(0, "flags")?;
            let from = nums(1, "start")?.first().copied().unwrap_or(-1.0);
            Ok(Value::Num(next_conflict(&flags, from)))
        }
        _ => Err(format!("no operation {own} in dmxPatch")),
    }
}
