//! wallInserts.ts's rework of one wall's plan parts, in one call (wallCutPlan.ts's reworkPlan, operation 1450): every hole
//! closed (closePlanOpening, trim given), then every hole cut (cutPlanOpening), each change applied to the parts as the
//! last one left them. The TypeScript it replaces applied each change by rebuilding the whole parts array (map, filter, find
//! and push), so a wall of holes cost holes times parts squared. Here each part is a slot in a vector, a change finds its
//! parts through an id index (the slots with that id, in the order the parts were listed, as the TypeScript's map and filter
//! read them), a removed part is left as a dead slot, and the parts left come out in the order of their slots. Each hole's
//! plan reads the live parts as a list, as before (cut_plan_opening and close_plan_opening are wall_cut_plan.rs's).
//! Input: [parts, closes, cuts, trim]: a part {id, kind, group, points, like}, a hole {a0, a1, bands?: {y0, y1, a0, a1}} each. Output: the live parts
//! in order, {id, kind, group, points, like}. An added part's id is new0, new1, … (counted over the whole rework, as the
//! TypeScript counts them) and its root (like) is the one it is drawn like.

use crate::types::{field, items, num};
use crate::wall_cut_plan::{close_plan_opening, cut_plan_opening, Band, Change, PlanPart, P};
use rodeo_format::{Obj, Value};
use std::collections::HashMap;

/// A part of the wall: its slot stays until it is removed (`live`), and `like` is the part it is drawn like at the start.
struct Slot {
    part: PlanPart,
    like: String,
    live: bool,
}

/// The operation's dispatch (lib.rs sends 1450 here).
pub fn call(op: u32, input: &Value) -> Result<Value, String> {
    match op {
        1450 => rework_plan(input),
        _ => Err(format!("no operation {op}")),
    }
}

fn hole(v: &Value) -> (f64, f64, Vec<Band>) {
    let listed = field(v, "bands");
    let bands = matches!(listed, Value::Arr(_))
        .then(|| items(listed))
        .unwrap_or_default()
        .iter()
        .map(|b| Band { y0: num(field(b, "y0")), y1: num(field(b, "y1")), a0: num(field(b, "a0")), a1: num(field(b, "a1")) })
        .collect();
    (num(field(v, "a0")), num(field(v, "a1")), bands)
}

fn points_value(points: &[P]) -> Value {
    Value::Arr(points.iter().map(|p| Value::from(Obj::new().set("x", p.x).set("y", p.y))).collect())
}

fn rework_plan(input: &Value) -> Result<Value, String> {
    let mut slots: Vec<Slot> = Vec::new();
    let mut by_id: HashMap<String, Vec<usize>> = HashMap::new();
    for v in items(input.at(0)) {
        let part = PlanPart::from_value(v);
        let like = field(v, "like").as_str().map(str::to_string).unwrap_or_else(|| part.id.clone());
        by_id.entry(part.id.clone()).or_default().push(slots.len());
        slots.push(Slot { part, like, live: true });
    }
    let closes: Vec<(f64, f64, Vec<Band>)> = items(input.at(1)).iter().map(hole).collect();
    let cuts: Vec<(f64, f64, Vec<Band>)> = items(input.at(2)).iter().map(hole).collect();
    let trim = num(input.at(3));
    let mut made = 0usize;
    for (a0, a1, bands) in closes {
        let view = live_view(&slots);
        let changes = close_plan_opening(&view, a0, a1, trim, &bands)?;
        apply(&mut slots, &mut by_id, &mut made, &changes);
    }
    for (a0, a1, bands) in cuts {
        let view = live_view(&slots);
        let changes = cut_plan_opening(&view, a0, a1, &bands)?;
        apply(&mut slots, &mut by_id, &mut made, &changes);
    }
    let mut out = Vec::new();
    for s in slots.iter().filter(|s| s.live) {
        out.push(Value::from(
            Obj::new()
                .set("id", s.part.id.as_str())
                .set("kind", if s.part.line { "line" } else { "polygon" })
                .set("group", s.part.group.as_str())
                .set("points", points_value(&s.part.points))
                .set("like", s.like.as_str()),
        ));
    }
    Ok(Value::Arr(out))
}

/// The live parts, in order, as the plan functions read them.
fn live_view(slots: &[Slot]) -> Vec<PlanPart> {
    slots.iter().filter(|s| s.live).map(|s| s.part.clone()).collect()
}

/// Applies one hole's changes: a set changes every live part with the id, a remove takes them all out, and an add copies
/// the first live part with the `like` id (its group and root), with the next new id, when there is one.
fn apply(slots: &mut Vec<Slot>, by_id: &mut HashMap<String, Vec<usize>>, made: &mut usize, changes: &[Change]) {
    for c in changes {
        match c {
            Change::Set { id, points } => {
                if let Some(list) = by_id.get(id) {
                    for &i in list {
                        slots[i].part.points = points.clone();
                    }
                }
            }
            Change::Remove { id } => {
                if let Some(list) = by_id.remove(id) {
                    for i in list {
                        slots[i].live = false;
                    }
                }
            }
            Change::Add { like, line, points } => {
                if let Some(i) = by_id.get(like).and_then(|l| l.first().copied()) {
                    let root = slots[i].like.clone();
                    let group = slots[i].part.group.clone();
                    let id = format!("new{}", *made);
                    *made += 1;
                    let at = slots.len();
                    slots.push(Slot { part: PlanPart { id: id.clone(), line: *line, group, points: points.clone() }, like: root, live: true });
                    by_id.entry(id).or_default().push(at);
                }
            }
        }
    }
}
