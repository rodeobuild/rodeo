//! structure.ts's readStructure (op 50) and the probes of the rest of structure.ts (182 to 202). readStructure reads the
//! beams, columns, curtain walls, stairs and railings of a file's objects in the TypeScript's order, with one problem
//! count shared by all of them. The with-functions, the attachment placement and the helpers stay probe-only.

use crate::junctions::links_section_value;
use crate::objects::{hex_of, parse_guid, Guid, Objects};
use crate::structure::{by_guid, read_beam, read_column, ByGuid, Problems, CLASS_BEAM, CLASS_COLUMN, CLASS_CURTAIN_WALL, CLASS_RAILING, CLASS_RAILING_NODE, CLASS_STAIR, R, STRUCTURE_CLASS_ORDER};
use crate::structure_curtain::read_curtain_wall;
use crate::structure_railings::{
    component_segments_value, place_attached_nodes, rail_heights_value, read_railing, segment_heights_value, segments_in_order_value, vertex_of_value,
    with_railing_node_points,
};
use crate::structure_stairs::{
    align_steps, flight_of, p2_of, points_of, points_value, read_stair, scheme_polygons, seg_value, step_lines, tread_outlines, walk_of, walk_treads,
    with_flight_steps, with_walk_steps, Seg2,
};
use rodeo_format::{Obj, Value};
use std::collections::HashMap;

/// The class of each structure object by GUID (the TypeScript's classOf): a later class in STRUCTURE_CLASS_ORDER wins.
fn class_of_map(objects: &Objects) -> HashMap<Guid, Guid> {
    let mut class_of: HashMap<Guid, Guid> = HashMap::new();
    for cls in STRUCTURE_CLASS_ORDER {
        for o in objects.get(&hex_of(&cls)) {
            class_of.insert(o.guid, cls);
        }
    }
    class_of
}

/// readStructure (structure.ts): `{ beams, columns, curtainWalls, stairs, railings, problems }`.
pub fn read_structure(objects: &Objects) -> R<Value> {
    let by: ByGuid = by_guid(objects);
    let class_of = class_of_map(objects);
    let mut problems = Problems::default();
    let mut beams = Vec::new();
    for o in objects.get(&hex_of(&CLASS_BEAM)) {
        match read_beam(o.guid, o.data, &by, &mut problems) {
            Ok(Some(v)) => beams.push(v),
            _ => problems.bump(&hex_of(&CLASS_BEAM)),
        }
    }
    let mut columns = Vec::new();
    for o in objects.get(&hex_of(&CLASS_COLUMN)) {
        match read_column(o.guid, o.data, &by, &mut problems) {
            Ok(Some(v)) => columns.push(v),
            _ => problems.bump(&hex_of(&CLASS_COLUMN)),
        }
    }
    let mut curtains = Vec::new();
    for o in objects.get(&hex_of(&CLASS_CURTAIN_WALL)) {
        match read_curtain_wall(o.guid, o.data, &by, &mut problems) {
            Ok(Some(v)) => curtains.push(v),
            _ => problems.bump(&hex_of(&CLASS_CURTAIN_WALL)),
        }
    }
    let mut stairs = Vec::new();
    for o in objects.get(&hex_of(&CLASS_STAIR)) {
        match read_stair(o.guid, o.data, &by) {
            Ok(Some(v)) => stairs.push(v),
            _ => problems.bump(&hex_of(&CLASS_STAIR)),
        }
    }
    let mut railings = Vec::new();
    for o in objects.get(&hex_of(&CLASS_RAILING)) {
        match read_railing(o.guid, o.data, &by, &mut problems, &class_of) {
            Ok(Some(v)) => railings.push(v),
            _ => problems.bump(&hex_of(&CLASS_RAILING)),
        }
    }
    Ok(Obj::new()
        .set("beams", Value::Arr(beams))
        .set("columns", Value::Arr(columns))
        .set("curtainWalls", Value::Arr(curtains))
        .set("stairs", Value::Arr(stairs))
        .set("railings", Value::Arr(railings))
        .set("problems", problems.into_value())
        .into())
}

/// Op 50: readStructure over a Map of class → [guid, payload] pairs.
pub fn read_structure_value(objects: &Objects) -> R<Value> {
    read_structure(objects)
}

fn guids_of(v: &Value) -> Vec<Guid> {
    v.as_arr().unwrap_or(&[]).iter().filter_map(|x| x.as_str().map(parse_guid)).collect()
}

fn steps_of(v: &Value) -> Vec<Seg2> {
    v.as_arr().unwrap_or(&[]).iter().map(|s| Seg2 { a: p2_of(s.get("a")), b: p2_of(s.get("b")) }).collect()
}

fn opt_value(v: Option<Value>) -> Value {
    v.unwrap_or(Value::Null)
}

/// The probes of the rest of structure.ts (structure_stairs.rs, structure_railings.rs), each over its inputs:
/// 182 placementAfter([bytes, from, to, plan]); 183 stepLines(bytes); 184 schemePolygons(bytes); 185 treadOutlinesOf([bytes, steps]);
/// 186 flightOf(bytes); 187 walkOf(bytes); 188 walkTreads([steps, outline]); 189 alignSteps(steps); 190 withWalkSteps([structure, parts]);
/// 191 withFlightSteps([structure, parts]); 192 readStairs(objects); 193 readRailings(objects); 194 vertexOf(objects) (every railing node);
/// 195 componentSegments([segment guids, node guids, objects]); 196 segmentsInOrder([segment guids, node guids, objects]);
/// 197 withRailingNodePoints([structure, parts]); 198 placeAttachedNodes([structure, slabs, walls]); 199 segmentHeightsOf([segment guids, objects]);
/// 200 railHeightsOf([rail guids, objects]); 202 linksSection(bytes) (junctions.ts, junctions.rs).
pub fn probe(op: u32, input: &Value) -> R<Value> {
    let bytes = |i: usize| input.at(i).as_bytes();
    let num = |v: &Value| v.as_f64().unwrap_or(f64::NAN);
    Ok(match op {
        182 => {
            let d = bytes(0).unwrap_or(&[]);
            opt_value(crate::structure_stairs::placement_after(d, num(input.at(1)) as i64, num(input.at(2)) as i64, input.at(3).as_bool() == Some(true))?)
        }
        183 => seg_list(&step_lines(input.as_bytes())),
        184 => Value::Arr(scheme_polygons(input.as_bytes().unwrap_or(&[])).iter().map(|p| points_value(p)).collect()),
        185 => {
            let steps = steps_of(input.at(1));
            match tread_outlines(bytes(0), &steps) {
                Some(t) => Obj::new().set("treadOutlines", Value::Arr(t.into_iter().map(|x| x.map_or(Value::Null, |p| points_value(&p))).collect())).into(),
                None => Obj::new().into(),
            }
        }
        186 => match flight_of(input.as_bytes().unwrap_or(&[])) {
            Some((a, b)) => Obj::new().set("a", points_value(&a)).set("b", points_value(&b)).into(),
            None => Value::Null,
        },
        187 => match walk_of(input.as_bytes().unwrap_or(&[])) {
            Some((o, l, b)) => Obj::new()
                .set("outline", points_value(&o))
                .set("line", points_value(&l))
                .set("bounds", Value::Arr(b.into_iter().map(|(p, q)| Value::Arr(vec![crate::structure::p2_value(p), crate::structure::p2_value(q)])).collect()))
                .into(),
            None => Value::Null,
        },
        188 => {
            let steps = steps_of(input.at(0));
            let outline = points_of(input.at(1));
            Value::Arr(walk_treads(&steps, &outline).into_iter().map(|x| x.map_or(Value::Null, |p| points_value(&p))).collect())
        }
        189 => seg_list(&align_steps(&steps_of(input))),
        190 => with_walk_steps(input.at(0), input.at(1)),
        191 => with_flight_steps(input.at(0), input.at(1)),
        192 => {
            let objects = Objects::from_value(input)?;
            let by = by_guid(&objects);
            let mut out = Vec::new();
            for o in objects.get(&hex_of(&CLASS_STAIR)) {
                out.push(match read_stair(o.guid, o.data, &by) {
                    Ok(Some(v)) => v,
                    _ => Value::Null,
                });
            }
            Value::Arr(out)
        }
        193 => {
            let objects = Objects::from_value(input)?;
            let by = by_guid(&objects);
            let class_of = class_of_map(&objects);
            let mut problems = Problems::default();
            let mut out = Vec::new();
            for o in objects.get(&hex_of(&CLASS_RAILING)) {
                out.push(match read_railing(o.guid, o.data, &by, &mut problems, &class_of) {
                    Ok(Some(v)) => v,
                    _ => Value::Null,
                });
            }
            Value::Arr(out)
        }
        194 => {
            let objects = Objects::from_value(input)?;
            let by = by_guid(&objects);
            let mut out = Vec::new();
            for o in objects.get(&hex_of(&CLASS_RAILING_NODE)) {
                out.push(vertex_of_value(&o.guid, &by)?);
            }
            Value::Arr(out)
        }
        195 => {
            let objects = Objects::from_value(input.at(2))?;
            let by = by_guid(&objects);
            component_segments_value(&guids_of(input.at(0)), &guids_of(input.at(1)), &by)
        }
        196 => {
            let objects = Objects::from_value(input.at(2))?;
            let by = by_guid(&objects);
            segments_in_order_value(&guids_of(input.at(0)), &guids_of(input.at(1)), &by)
        }
        197 => with_railing_node_points(input.at(0), input.at(1)),
        198 => place_attached_nodes(input.at(0), input.at(1), input.at(2)),
        199 => {
            let objects = Objects::from_value(input.at(1))?;
            let by = by_guid(&objects);
            segment_heights_value(&guids_of(input.at(0)), &by)?
        }
        200 => {
            let objects = Objects::from_value(input.at(1))?;
            let by = by_guid(&objects);
            rail_heights_value(&guids_of(input.at(0)), &by)?
        }
        202 => links_section_value(input.as_bytes().unwrap_or(&[])),
        _ => return Err(format!("no structure probe {op}")),
    })
}

fn seg_list(v: &[Seg2]) -> Value {
    Value::Arr(v.iter().map(seg_value).collect())
}
