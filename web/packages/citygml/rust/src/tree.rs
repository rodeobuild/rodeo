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

/// One part of a MeshModel: its name, its triangles' corners (nine numbers a triangle, in order: xyz), its tag and group,
/// and its colour and attributes when it has them.
pub struct Part {
    pub name: Text,
    pub xyz: Vec<f64>,
    pub tag: Text,
    pub group: Text,
    pub color: Option<Rgb>,
    pub extras: Option<Value>,
}

/// A part as a MeshModel's part object, its keys in the TypeScript's order (flatPart's: xyz and starts where faces stood).
pub fn part_value(p: &Part) -> Value {
    part_object(&p.name, p.xyz.clone(), &p.tag, &p.group, p.color, p.extras.clone())
}

/// part_value of a part given up (its corners moved, not copied).
pub fn part_value_as(p: Part) -> Value {
    part_object(&p.name, p.xyz, &p.tag, &p.group, p.color, p.extras)
}

/// The part's corners and where each triangle starts in them (every triangle nine numbers, so 0, 9, 18, …).
fn part_object(name: &[u16], xyz: Vec<f64>, tag: &[u16], group: &[u16], color: Option<Rgb>, extras: Option<Value>) -> Value {
    let starts: Vec<u32> = (0..=xyz.len() / 9).map(|f| (f * 9) as u32).collect();
    let mut o = Obj::new().set("name", to_value(name)).set("xyz", Value::F64s(xyz)).set("starts", Value::U32s(starts)).set("tag", to_value(tag)).set("group", to_value(group));
    if let Some(c) = color {
        o = o.set("color", Obj::new().set("r", c.r).set("g", c.g).set("b", c.b));
    }
    if let Some(e) = extras {
        o = o.set("extras", e);
    }
    o.into()
}

/// treeTop(parts, []): the parts held by no group, and the groups (each named by its top-level object, in the order
/// of the parts), with no instances. With one group or none, every part is at the top.
pub fn tree_top(parts: &[Part]) -> Obj {
    top_of(parts.iter().map(|p| (p.group.clone(), part_value(p))))
}

/// tree_top of parts given up, each made by part_value_as.
pub fn tree_top_as(parts: Vec<Part>) -> Obj {
    top_of(parts.into_iter().map(|p| {
        let g = p.group.clone();
        (g, part_value_as(p))
    }))
}

/// treeTop of parts already made, each with its group, the groups in the order their first parts come.
fn top_of(parts: impl Iterator<Item = (Text, Value)>) -> Obj {
    let mut keys: Vec<Text> = Vec::new();
    let mut seen: HashMap<Text, usize> = HashMap::new();
    let mut held: Vec<Vec<Value>> = Vec::new();
    for (g, v) in parts {
        let k = match seen.get(&g) {
            Some(&k) => k,
            None => {
                seen.insert(g.clone(), keys.len());
                keys.push(g);
                held.push(Vec::new());
                keys.len() - 1
            }
        };
        held[k].push(v);
    }
    if keys.len() < 2 {
        let all: Vec<Value> = held.pop().unwrap_or_default();
        return Obj::new().set("parts", Value::Arr(all)).set("groups", Value::Arr(Vec::new())).set("instances", Value::Arr(Vec::new()));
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
