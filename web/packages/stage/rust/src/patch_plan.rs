//! stage/src/patchPlan.ts's wizard maps, step for step (the same float operations in the same order as the TypeScript
//! bodies, which still run without stage.wasm as conflictsTs and so on): module 56, ops 5601 to 5605.
//!
//! The strings stay in TypeScript: ids, positions, channels and purposes are text, and the orders (inOrder) are sorts with
//! localeCompare, so they never come here. What crosses is numbers only.
//!
//! - conflictPairs (5601): the patched spans in the TypeScript's sorted order, 3 numbers each (universe, from, to). Gives
//!   4 numbers a pair: the first span's index, the second's, the second's start and the shared end (Math.min of the two).
//! - universeUsed (5602): the blocks of each universe in the TypeScript's order, 3 numbers each (universe group from 0,
//!   start, end). Gives each group's count of distinct addresses from 1 to 512 that its blocks take. A block's start that
//!   is not a whole number takes no address, as a Uint8Array takes no fractional index.
//! - planPlace (5603): the plan's universe, address and gap, then each instrument's span in order. Gives 3 numbers a
//!   placed instrument: its index, its universe and its address (instruments wider than a universe are left out).
//! - unitNumbers (5604): the first number, then a flag per instrument (1 when it shares the position of the one before).
//!   Gives each instrument's unit number before it is written as text.
//! - channelNumbers (5605): the first number, then each instrument's slot. Gives first + slot for each.

use rodeo_format::js;
use rodeo_format::Value;

const UNIVERSE_SIZE: f64 = 512.0;

/** conflictPairs: every pair of spans (sorted by universe then start) whose addresses overlap, in the TypeScript's loop order */
fn conflict_pairs(spans: &[f64]) -> Vec<f64> {
    let n = spans.len() / 3;
    let u = |i: usize| spans[3 * i];
    let from = |i: usize| spans[3 * i + 1];
    let to = |i: usize| spans[3 * i + 2];
    let mut out = Vec::new();
    for i in 0..n {
        let mut j = i + 1;
        while j < n && u(j) == u(i) && from(j) <= to(i) {
            out.extend([i as f64, j as f64, from(j), js::min(to(i), to(j))]);
            j += 1;
        }
    }
    out
}

/** universeUsed: each group's distinct addresses from 1 to 512 taken by its blocks, groups in order from 0 */
fn universe_used(blocks: &[f64]) -> Vec<f64> {
    let n = blocks.len() / 3;
    let mut out = Vec::new();
    let mut taken = [false; 513];
    let mut group = -1.0;
    for k in 0..n {
        let g = blocks[3 * k];
        if g != group {
            if group >= 0.0 {
                out.push(taken.iter().filter(|&&t| t).count() as f64);
            }
            taken.fill(false);
            group = g;
        }
        let (start, end) = (blocks[3 * k + 1], blocks[3 * k + 2]);
        // taken[a] = 1 for a = start, start + 1, ... while a <= min(end, 512); a fraction is no index of a typed array
        let cap = js::min(end, UNIVERSE_SIZE);
        let mut a = start;
        while a <= cap {
            if a == a.floor() && a >= 0.0 && a <= UNIVERSE_SIZE {
                taken[a as usize] = true;
            }
            a += 1.0;
        }
    }
    if group >= 0.0 {
        out.push(taken.iter().filter(|&&t| t).count() as f64);
    }
    out
}

/** planPlace: the patch's universe and address from the plan's first values, then each span in order */
fn plan_place(plan: &[f64]) -> Vec<f64> {
    let gap = js::max(0.0, plan[2].floor());
    let mut universe = js::max(1.0, plan[0].floor());
    let mut address = js::min(UNIVERSE_SIZE, js::max(1.0, plan[1].floor()));
    let mut out = Vec::new();
    for k in 0..plan.len() - 3 {
        let span = plan[3 + k];
        if span > UNIVERSE_SIZE {
            continue;
        }
        if address + span - 1.0 > UNIVERSE_SIZE {
            universe += 1.0;
            address = 1.0;
        }
        out.extend([k as f64, universe, address]);
        address += span + gap;
    }
    out
}

/** unitNumbers: first + the count of the run of instruments sharing a position before each */
fn unit_numbers(input: &[f64]) -> Vec<f64> {
    let first = input[0];
    let mut at = 0.0;
    let mut out = Vec::with_capacity(input.len() - 1);
    for k in 1..input.len() {
        at = if k > 1 && input[k] != 0.0 { at + 1.0 } else { 0.0 };
        out.push(first + at);
    }
    out
}

/** channelNumbers: first + each slot */
fn channel_numbers(input: &[f64]) -> Vec<f64> {
    let first = input[0];
    input[1..].iter().map(|&s| first + s).collect()
}

/** The module's operations for patchPlan.ts (module 56). */
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    let nums = |i: usize, what: &str| input.at(i).nums().ok_or_else(|| format!("the {what} are numbers"));
    match own {
        1 => Ok(Value::F64s(conflict_pairs(&nums(0, "spans")?))),
        2 => Ok(Value::F64s(universe_used(&nums(0, "blocks")?))),
        3 => Ok(Value::F64s(plan_place(&nums(0, "plan")?))),
        4 => Ok(Value::F64s(unit_numbers(&nums(0, "flags")?))),
        5 => Ok(Value::F64s(channel_numbers(&nums(0, "slots")?))),
        _ => Err(format!("no operation {own} in patchPlan")),
    }
}
