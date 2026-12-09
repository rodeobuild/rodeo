//! format/src/tree.ts in Rust: the parts of a MeshModel as the TypeScript writes them, and treeTop, which groups them
//! by their `group` (the top-level object that holds each part).

use crate::jsx::{to_value, Text};
use rodeo_format::{Obj, Value};
use std::collections::HashMap;

/// An RGB colour, 0 to 1 per channel.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Rgb {
    pub r: f64,
    pub g: f64,
    pub b: f64,
}

/// One part of a MeshModel: its name, its triangles (nine numbers each, three corners), its tag and group, and its
/// colour and attributes when it has them.
pub struct Part {
    pub name: Text,
    pub faces: Vec<[f64; 9]>,
    pub tag: Text,
    pub group: Text,
    pub color: Option<Rgb>,
    pub extras: Option<Value>,
}

/// A part as a MeshModel's part object, its keys in the TypeScript's order.
pub fn part_value(p: &Part) -> Value {
    let faces: Vec<Value> = p.faces.iter().map(|f| Value::Nums(f.to_vec())).collect();
    let mut o = Obj::new().set("name", to_value(&p.name)).set("faces", Value::Arr(faces)).set("tag", to_value(&p.tag)).set("group", to_value(&p.group));
    if let Some(c) = p.color {
        o = o.set("color", Obj::new().set("r", c.r).set("g", c.g).set("b", c.b));
    }
    if let Some(e) = &p.extras {
        o = o.set("extras", e.clone());
    }
    o.into()
}

/// treeTop(parts, []): the parts held by no group, and the groups (each named by its top-level object, in the order
/// of the parts), with no instances. With one group or none, every part is at the top.
pub fn tree_top(parts: &[Part]) -> Obj {
    let mut keys: Vec<&[u16]> = Vec::new();
    let mut seen: HashMap<&[u16], usize> = HashMap::new();
    for p in parts {
        if !seen.contains_key(p.group.as_slice()) {
            seen.insert(p.group.as_slice(), keys.len());
            keys.push(p.group.as_slice());
        }
    }
    if keys.len() < 2 {
        let all: Vec<Value> = parts.iter().map(part_value).collect();
        return Obj::new().set("parts", Value::Arr(all)).set("groups", Value::Arr(Vec::new())).set("instances", Value::Arr(Vec::new()));
    }
    let mut held: Vec<Vec<Value>> = vec![Vec::new(); keys.len()];
    for p in parts {
        let k = seen[p.group.as_slice()];
        held[k].push(part_value(p));
    }
    let mut groups: Vec<Value> = Vec::new();
    let mut top: Vec<Value> = Vec::new();
    for (k, name) in keys.iter().enumerate() {
        if name.is_empty() {
            top = std::mem::take(&mut held[k]);
            continue;
        }
        let mine = std::mem::take(&mut held[k]);
        groups.push(Obj::new().set("name", to_value(name)).set("parts", Value::Arr(mine)).set("groups", Value::Arr(Vec::new())).set("instances", Value::Arr(Vec::new())).into());
    }
    Obj::new().set("parts", Value::Arr(top)).set("groups", Value::Arr(groups)).set("instances", Value::Arr(Vec::new()))
}
