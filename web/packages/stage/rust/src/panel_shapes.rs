//! panelShapes.ts's nextPorts, step for step (module 19, op 1901). The places are the panel's group, panel and port numbers;
//! the group is worked out by the TypeScript (groupOf upper-cases with JavaScript's rules), and the module answers the
//! numbers only. Keys and names are built as the TypeScript builds them (panelName, then the port after a slash), with
//! JavaScript's number text, so the taken and others sets compare exactly. panelSockets, connectorSockets and
//! nextConnectorPorts stay in TypeScript: each is called once per placed panel or port in schematic.ts's loops, and its
//! work is a few rows.
//!
//! Wire: [prefix, group] (strings), [start panel, start port, count, size] (numbers), the taken keys (strings), the other
//! panel names (strings). The places answer flat: panel, port, panel, port… Odd inputs (a non-number, an unpaired-surrogate
//! string) go to the TypeScript.

use std::collections::HashSet;

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // nextPorts: (prefix and group; start panel, start port, count, size; taken keys; other panels)
        1 => next_ports_op(input),
        // nextConnectorPorts: (the code; start, count; taken ports): from a start above 0 only
        2 => next_connector_ports_op(input),
        _ => Err(format!("no operation {own} in panel_shapes")),
    }
}

/// nextConnectorPorts' operation (a start above 0; the TypeScript answers 0s for the others): the port numbers, in order.
fn next_connector_ports_op(input: &Value) -> Result<Value, String> {
    let code = match input.at(0).as_arr() {
        Some([c]) => c.as_str().ok_or_else(|| hand("a code"))?.to_string(),
        _ => return Err(hand("a code")),
    };
    let nums = input.at(1).nums().ok_or_else(|| hand("the start and the count are numbers"))?;
    if nums.len() != 2 || nums.iter().any(|x| !x.is_finite()) || nums[1].fract() != 0.0 || nums[1] < 0.0 {
        return Err(hand("a start and a whole count"));
    }
    let (start, count) = (nums[0], nums[1]);
    let taken: HashSet<String> = strings(input.at(2), "the taken ports are strings")?.into_iter().collect();
    // connectorPort: the code trimmed, then the port number's two digits or more (padStart 2)
    let code = js::trim(&code).to_string();
    let mut out: Vec<f64> = Vec::new();
    let mut n = whole(start);
    while (out.len() as f64) < count {
        let key = format!("{}{:0>2}", code, js::num_to_string(n));
        if !taken.contains(&key) {
            out.push(n);
        }
        n += 1.0;
    }
    Ok(Value::F64s(out))
}

fn hand(why: &str) -> String {
    to_typescript(why)
}

/// panelShapes.ts's whole: at least 1, rounded; a number that is not finite counts as 1.
fn whole(n: f64) -> f64 {
    js::max(1.0, js::round(if n.is_finite() { n } else { 1.0 }))
}

/// A list of strings: an array of strings, or none at all (an empty list may come as numbers).
fn strings(v: &Value, why: &str) -> Result<Vec<String>, String> {
    match v.as_arr() {
        Some(items) => items.iter().map(|x| x.as_str().map(str::to_string).ok_or_else(|| hand(why))).collect(),
        None => match v.nums() {
            Some(n) if n.is_empty() => Ok(Vec::new()),
            _ => Err(hand(why)),
        },
    }
}

/// nextPorts' operation: the places flat, panel then port each.
fn next_ports_op(input: &Value) -> Result<Value, String> {
    let names = input.at(0).as_arr().ok_or_else(|| hand("a prefix and a group"))?;
    let (prefix, group) = match (names.first().and_then(Value::as_str), names.get(1).and_then(Value::as_str)) {
        (Some(p), Some(g)) if names.len() == 2 => (p.to_string(), g.to_string()),
        _ => return Err(hand("a prefix and a group")),
    };
    let nums = input.at(1).nums().ok_or_else(|| hand("the start and the count are numbers"))?;
    if nums.len() != 4 || nums.iter().any(|x| !x.is_finite()) {
        return Err(hand("four finite numbers"));
    }
    let taken: HashSet<String> = strings(input.at(2), "the taken keys are strings")?.into_iter().collect();
    let others: HashSet<String> = strings(input.at(3), "the other panels are strings")?.into_iter().collect();
    let (start_panel, start_port, count, size) = (nums[0], nums[1], nums[2], nums[3]);

    let mut panel = whole(start_panel);
    let mut port = whole(start_port);
    if port > size {
        panel += 1.0;
        port = 1.0;
    }
    let mut out: Vec<f64> = Vec::new();
    let mut placed = 0.0;
    while placed < count {
        let name = format!("{prefix}{group}{}", js::num_to_string(panel));
        if others.contains(&name) {
            panel += 1.0;
            port = 1.0;
            continue;
        }
        let key = format!("{name}/{}", js::num_to_string(port));
        if !taken.contains(&key) {
            out.push(panel);
            out.push(port);
            placed += 1.0;
        }
        if port >= size {
            panel += 1.0;
            port = 1.0;
        } else {
            port += 1.0;
        }
    }
    Ok(Value::F64s(out))
}
