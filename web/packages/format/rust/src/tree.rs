//! format/src/tree.ts in Rust: treeTop, which builds the top of a model's tree from a reader's parts, instances and
//! shapes, and placementOf and det3 for placements of 12 numbers (the images of x, y and z, then where the origin goes).

use crate::value::{Obj, Value};
use std::collections::HashMap;

/// An item's group as treeTop reads it (`x.group ?? ""`): its `group` text, or "" when it has none. Readers give a
/// string or nothing.
fn group_of(x: &Value) -> &str {
    x.get("group").as_str().unwrap_or("")
}

/// The node `{ parts, groups: [], instances, shapes? }` (with `name` first for a group), as treeTop writes it.
fn node(name: Option<&str>, parts: Vec<Value>, groups: Vec<Value>, instances: Vec<Value>, shapes: Vec<Value>) -> Value {
    let mut o = Obj::new();
    if let Some(n) = name {
        o = o.set("name", n);
    }
    o = o.set("parts", Value::Arr(parts)).set("groups", Value::Arr(groups)).set("instances", Value::Arr(instances));
    if !shapes.is_empty() {
        o = o.set("shapes", Value::Arr(shapes));
    }
    o.into()
}

/// treeTop(parts, instances, shapes): the items as they are when none names a group (or all name the same one), else
/// one group per name, in the order the names first come (parts, then instances, then shapes), with the items naming
/// none left at the top. Each list keeps its order.
pub fn tree_top(parts: Vec<Value>, instances: Vec<Value>, shapes: Vec<Value>) -> Value {
    let mut keys: Vec<String> = Vec::new();
    let mut index: HashMap<String, usize> = HashMap::new();
    for x in parts.iter().chain(instances.iter()).chain(shapes.iter()) {
        let g = group_of(x);
        if !index.contains_key(g) {
            index.insert(g.to_string(), keys.len());
            keys.push(g.to_string());
        }
    }
    if keys.len() < 2 {
        return node(None, parts, Vec::new(), instances, shapes);
    }
    let held = |list: Vec<Value>| -> Vec<Vec<Value>> {
        let mut by: Vec<Vec<Value>> = (0..keys.len()).map(|_| Vec::new()).collect();
        for x in list {
            let k = index[group_of(&x)];
            by[k].push(x);
        }
        by
    };
    let (mut p, mut i, mut s) = (held(parts), held(instances), held(shapes));
    let mut groups: Vec<Value> = Vec::new();
    let loose = index.get("").copied();
    for (k, name) in keys.iter().enumerate() {
        if Some(k) == loose {
            continue;
        }
        groups.push(node(Some(name), std::mem::take(&mut p[k]), Vec::new(), std::mem::take(&mut i[k]), std::mem::take(&mut s[k])));
    }
    match loose {
        Some(k) => node(None, std::mem::take(&mut p[k]), groups, std::mem::take(&mut i[k]), std::mem::take(&mut s[k])),
        None => node(None, Vec::new(), groups, Vec::new(), Vec::new()),
    }
}

/// The determinant of a placement's axes (12 numbers: the images of x, y and z, then the offset), in tree.ts's order.
pub fn det3(m: &[f64; 12]) -> f64 {
    m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6])
}

/// A row-major 4 × 4 (applied to column vectors, as Rhino, Collada and FBX keep them) as a tree instance's 12 numbers:
/// its columns, the images of x, y and z, then where the origin goes.
pub fn placement_of(m: &[f64; 16]) -> [f64; 12] {
    [m[0], m[4], m[8], m[1], m[5], m[9], m[2], m[6], m[10], m[3], m[7], m[11]]
}
