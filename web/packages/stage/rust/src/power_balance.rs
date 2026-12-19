//! loadPower.ts's balancePhases, step for step (the same float operations in the same order as the TypeScript body, which
//! still runs without stage.wasm as balancePhasesTs): module 43, op 4301, the whole balance in one call. The heaviest-first
//! assignment and the swap search (bestSwap, which tries every pair of loads on the heaviest and lightest phases, for as long
//! as one narrows the spread) are the loops here. imbalanceOf is inside the call too (it sums the phases in order).
//!
//! Input: one Float64Array: the phase count (a whole number from 1; the TypeScript sends anything else to its own body, which
//! throws as it always has), the load count, then each load's watts.
//!
//! Output: one Float64Array: each load's phase (0 to phases - 1) in the order given, then the imbalance (%), then each phase's
//! watts. The TypeScript builds the Balance from them.

use rodeo_format::js;
use rodeo_format::Value;

/** lowest(values): the index of the smallest value (the first of equals). */
fn lowest(values: &[f64]) -> usize {
    let mut best = 0usize;
    for i in 1..values.len() {
        if values[i] < values[best] {
            best = i;
        }
    }
    best
}

/** highest(values): the index of the largest value (the first of equals). */
fn highest(values: &[f64]) -> usize {
    let mut best = 0usize;
    for i in 1..values.len() {
        if values[i] > values[best] {
            best = i;
        }
    }
    best
}

/** spreadOf(values): Math.max(...values) - Math.min(...values), NaN as Math gives it and -Infinity - Infinity for none. */
fn spread_of(values: &[f64]) -> f64 {
    let max = values.iter().fold(f64::NEG_INFINITY, |m, &x| js::max(m, x));
    let min = values.iter().fold(f64::INFINITY, |m, &x| js::min(m, x));
    max - min
}

/** bestSwap(loads, assignment, sums): the swap of a load on the heaviest phase with one on the lightest that narrows the
 *  spread most, or None when none does. */
fn best_swap(loads: &[f64], assignment: &[usize], sums: &[f64]) -> Option<(usize, usize)> {
    let hi = highest(sums);
    let lo = lowest(sums);
    let mut spread = spread_of(sums);
    let mut best: Option<(usize, usize)> = None;
    for a in 0..loads.len() {
        if assignment[a] != hi {
            continue;
        }
        for b in 0..loads.len() {
            if assignment[b] != lo {
                continue;
            }
            let mut next = sums.to_vec();
            next[hi] += loads[b] - loads[a];
            next[lo] += loads[a] - loads[b];
            let s = spread_of(&next);
            if s < spread - 1e-9 {
                spread = s;
                best = Some((a, b));
            }
        }
    }
    best
}

/** imbalanceOf(phaseWatts): (largest - smallest) / average phase, %; 0 for no load. */
fn imbalance_of(phase_watts: &[f64]) -> f64 {
    let mut total = 0.0f64;
    for &w in phase_watts {
        total += w;
    }
    if total <= 0.0 {
        return 0.0;
    }
    (spread_of(phase_watts) / (total / phase_watts.len() as f64)) * 100.0
}

/** balancePhases(loads, phases): the heaviest first, each to the lightest phase, then swaps for as long as one narrows the
 *  spread. */
fn balance(loads: &[f64], phases: usize) -> (Vec<usize>, Vec<f64>, f64) {
    let mut assignment = vec![0usize; loads.len()];
    let mut sums = vec![0.0f64; phases];
    // the loads' indices, heaviest first and by index among equals (the TypeScript's comparator, V8's sort)
    let mut heaviest: Vec<usize> = (0..loads.len()).collect();
    js::sort_by(&mut heaviest, |&a, &b| {
        let d = loads[b] - loads[a];
        if d == 0.0 || d.is_nan() {
            a as f64 - b as f64
        } else {
            d
        }
    });
    for &i in &heaviest {
        let p = lowest(&sums);
        assignment[i] = p;
        sums[p] += loads[i];
    }
    let mut swap = if phases > 1 { best_swap(loads, &assignment, &sums) } else { None };
    while let Some((a, b)) = swap {
        let hi = assignment[a];
        let lo = assignment[b];
        sums[hi] += loads[b] - loads[a];
        sums[lo] += loads[a] - loads[b];
        assignment[a] = lo;
        assignment[b] = hi;
        swap = best_swap(loads, &assignment, &sums);
    }
    let imbalance = imbalance_of(&sums);
    (assignment, sums, imbalance)
}

/** The module's operations of this file: called by lib.rs for the ops 4301 and up. */
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => {
            let f = input
                .at(0)
                .nums()
                .ok_or_else(|| "the loads are numbers".to_string())?;
            let phases = f.first().copied().unwrap_or(f64::NAN) as usize;
            let n = f.get(1).copied().unwrap_or(0.0) as usize;
            let loads: Vec<f64> = (0..n).map(|k| f.get(2 + k).copied().unwrap_or(f64::NAN)).collect();
            let (assignment, watts, imbalance) = balance(&loads, phases);
            let mut out: Vec<f64> = assignment.iter().map(|&p| p as f64).collect();
            out.push(imbalance);
            out.extend_from_slice(&watts);
            Ok(Value::F64s(out))
        }
        _ => Err(format!("no operation {own} in powerBalance")),
    }
}
