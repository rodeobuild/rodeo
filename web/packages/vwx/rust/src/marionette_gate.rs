//! marionette.ts in Rust (ops 1421, 1422): the two gates that say whether the module reads a drawing's nodes or wires.
//!
//!   1421 moduleReadsNodes(records, built, warm, at) -> boolean
//!   1422 moduleReadsWires(nodes, built, warm) -> boolean
//!
//! The same comparisons as marionette.ts, with its thresholds (MODULE_MIN_NODES 100, WIRES_WARM_MIN_NODES 10,
//! NODES_WARM_MIN_RECORDS 4000, NODE_AT_WARM_MIN_RECORDS 25000). A value that is not a number or a boolean hands over.

use rodeo_format::Value;

type R<T> = Result<T, String>;

const MODULE_MIN_NODES: f64 = 100.0;
const WIRES_WARM_MIN_NODES: f64 = 10.0;
const NODES_WARM_MIN_RECORDS: f64 = 4000.0;
const NODE_AT_WARM_MIN_RECORDS: f64 = 25000.0;

fn hand_over(why: &str) -> String {
    rodeo_format::wasm::to_typescript(why)
}

fn number(v: &Value) -> R<f64> {
    match v {
        Value::Num(x) => Ok(*x),
        _ => Err(hand_over("a count that is not a number")),
    }
}

fn flag(v: &Value) -> R<bool> {
    match v {
        Value::Bool(b) => Ok(*b),
        _ => Err(hand_over("a flag that is not a boolean")),
    }
}

/// `at` has a default of false in the TypeScript, so an absent one is false there too.
fn at_flag(v: &Value) -> R<bool> {
    match v {
        Value::Undefined => Ok(false),
        _ => flag(v),
    }
}

/// moduleReadsNodes in marionette.ts: `warm && built && records >= (at ? 25000 : 4000)`.
fn module_reads_nodes(records: f64, built: bool, warm: bool, at: bool) -> bool {
    warm && built && records >= if at { NODE_AT_WARM_MIN_RECORDS } else { NODES_WARM_MIN_RECORDS }
}

/// moduleReadsWires in marionette.ts: `nodes >= (warm && built ? 10 : 100)`.
fn module_reads_wires(nodes: f64, built: bool, warm: bool) -> bool {
    nodes >= if warm && built { WIRES_WARM_MIN_NODES } else { MODULE_MIN_NODES }
}

pub fn call(op: u32, input: &Value) -> R<Value> {
    match op {
        1421 => {
            let records = number(input.at(0))?;
            let built = flag(input.at(1))?;
            let warm = flag(input.at(2))?;
            let at = at_flag(input.at(3))?;
            Ok(Value::Bool(module_reads_nodes(records, built, warm, at)))
        }
        1422 => {
            let nodes = number(input.at(0))?;
            let built = flag(input.at(1))?;
            let warm = flag(input.at(2))?;
            Ok(Value::Bool(module_reads_wires(nodes, built, warm)))
        }
        _ => Err(format!("no operation {op}")),
    }
}
