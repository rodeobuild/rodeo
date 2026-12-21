//! stage/src/listShapes.ts's compareList, step for step (the same matching as the TypeScript body, which still runs without
//! stage.wasm as compareListTs): module 61, op 6101.
//!
//! The strings stay in TypeScript: each circuit's ends are text, so each distinct end pair, each distinct number and each
//! circuit's id cross as codes (equal codes are equal texts), and the drawing's circuits keep their order. The list's rows
//! and the drawing's circuits are matched here by those codes.
//!
//! compareList (6101): the drawing's circuits, 3 numbers each (the code of its two ends, the code of its number, the code of
//! its id), then the list's circuits, 3 numbers each (the code of its two ends, the code of its number, 1 when it has a
//! number). Gives, for each list row in order, 2 numbers: its kind (0 not on the drawing, for the caller to look up; 1 ok;
//! 2 its number differs) and the index of the drawing's circuit it matched (-1 for none). Then the indexes of the drawing's
//! circuits no row matched, in the drawing's order.

use rodeo_format::Value;
use std::collections::{HashMap, HashSet};

/** compareList: the matches of the list's rows to the drawing's circuits, then the drawing's circuits left unmatched */
fn compare_list(drawn: &[f64], list: &[f64]) -> Vec<f64> {
    let nd = drawn.len() / 3;
    let nl = list.len() / 3;
    // the drawing's circuits by their pair of ends, in the drawing's order
    let mut by: HashMap<u64, Vec<usize>> = HashMap::new();
    for d in 0..nd {
        by.entry(drawn[3 * d] as u64).or_default().push(d);
    }
    // used by the circuit's id (the TypeScript keeps a Set of ids)
    let mut used: HashSet<u64> = HashSet::new();
    // the rows whose number the drawing has first (a stable order: rows with no number come last)
    let mut order: Vec<usize> = (0..nl).collect();
    order.sort_by_key(|&i| list[3 * i + 2] == 0.0);
    let mut kinds = vec![(0.0f64, -1.0f64); nl];
    for &i in &order {
        let pair = list[3 * i] as u64;
        let number = list[3 * i + 1];
        let has_number = list[3 * i + 2] != 0.0;
        let free: Vec<usize> = match by.get(&pair) {
            Some(v) => v.iter().copied().filter(|&d| !used.contains(&(drawn[3 * d + 2] as u64))).collect(),
            None => Vec::new(),
        };
        let found = free.iter().copied().find(|&d| drawn[3 * d + 1] == number).or_else(|| free.first().copied());
        if let Some(d) = found {
            used.insert(drawn[3 * d + 2] as u64);
            // a number the list gives that the drawing's circuit doesn't have differs
            let differs = has_number && drawn[3 * d + 1] != number;
            kinds[i] = (if differs { 2.0 } else { 1.0 }, d as f64);
        }
    }
    let mut out = Vec::with_capacity(2 * nl + nd);
    for (kind, d) in kinds {
        out.push(kind);
        out.push(d);
    }
    for d in 0..nd {
        if !used.contains(&(drawn[3 * d + 2] as u64)) {
            out.push(d as f64);
        }
    }
    out
}

/** The module's operations for listShapes.ts (module 61). */
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    let nums = |i: usize, what: &str| input.at(i).nums().ok_or_else(|| format!("the {what} are numbers"));
    match own {
        1 => Ok(Value::F64s(compare_list(&nums(0, "drawn circuits")?, &nums(1, "listed circuits")?))),
        _ => Err(format!("no operation {own} in listShapes")),
    }
}
