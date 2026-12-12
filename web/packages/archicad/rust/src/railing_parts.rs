//! railingParts.ts, step for step: the bodies of a railing's parts whose scripts draw nothing (a rail, a post, a panel, a
//! rail end or connection, a railing finish), in the part's own frame. Slice G2 of the archicad port: probe ops 425 to 430
//! (host_inputs.rs routes them here): 425 railingGlobals, 426 builtinComponent, 427 railingPartBodies, 428 railingLine at
//! points, 429 onUprightSegment, staleRailProfile and railingPartHeight, 430 panelShare. The railing helpers are in
//! railing_globals.rs.
//!
//! The vector helpers here are railingParts.ts's own: its unit is a scaling by one over the length (railing_globals.rs's
//! unit3 divides by it), and its round section is 16 points on the ellipse of the width and height (railingGlobals'
//! profile is round on the width only). Each keeps the bits its TypeScript gives.

use crate::bodies::V3;
use crate::component_globals::Placed;
use crate::railing_globals::{
    add3, builtin_component, builtin_value, component_height, cross3, globals_value, node_at, on_upright_segment, owner_guid, owner_kind, panel_share,
    part_height, rail_geometry, railing_globals, railing_line_at, railing_of_parts, railing_part_height, read_of, scale3, stale_rail_profile, sub3, sweep,
    unit_scaled, Read, Railing,
};
use crate::stair_parts::solid;
use rodeo_format::{js, Value};
use std::f64::consts::PI;

/// The guessed height of a panel's bottom above the floor, metres.
const PANEL_BOTTOM: f64 = 0.1;
/// A rail end's or connection's length into its segment, metres.
const CONNECTION_LENGTH: f64 = 0.1;
/// A railing finish's plate thickness, metres.
const FINISH_THICKNESS: f64 = 0.005;
/// A railing node within this distance (plan, metres) of a Symb is the node the part meets.
const MEET: f64 = 0.1;
/// A section's width and height when the part carries none, metres.
const DEFAULT_SECTION: f64 = 0.04;
/// A panel's thickness when the part carries none, metres.
const DEFAULT_PANEL_THICKNESS: f64 = 0.01;
const UP: V3 = [0.0, 0.0, 1.0];

/// A numeric parameter of the part, by a case-insensitive name (railingParts' num), or None.
fn num_ci(part: &Placed, name: &str) -> Option<f64> {
    let want = crate::jsx::lower_str(&name);
    part.params.iter().find(|(n, _)| crate::jsx::lower_str(&n) == want).and_then(|(_, v)| *v)
}

/// The surface of the part's building material: its bmat parameter naming its kind, else its first bmat that is not a
/// fixing's; 0 when none, or when the material has no surface.
fn surface_of(read: &Read, part: &Placed, kind: &str) -> f64 {
    let bmats: Vec<(&str, f64)> = part
        .params
        .iter()
        .filter(|(n, _)| crate::jsx::starts_with_ascii_ci(n, "bmat"))
        .filter_map(|(n, v)| v.map(|x| (n.as_str(), x)))
        .collect();
    let pick = bmats.iter().find(|(n, _)| crate::jsx::lower_str(&n).contains(kind)).or_else(|| bmats.iter().find(|(n, _)| !crate::jsx::contains_ascii_ci(n, "fixing")));
    let Some(&(_, v)) = pick else { return 0.0 };
    read.materials.iter().find(|(i, _)| *i == v).and_then(|(_, s)| *s).unwrap_or(0.0)
}

/// A point's plan position in the part's frame: turned by the part's angle the other way.
fn to_local2(p: crate::component_globals::Pos3, part: &Placed) -> [f64; 2] {
    let dx = p.x - part.pos.x;
    let dy = p.y - part.pos.y;
    let c = js::cos(part.angle);
    let s = js::sin(part.angle);
    [c * dx + s * dy, -s * dx + c * dy]
}

/// A section's outline in its own (across, up) frame, centred on 0: a rectangle, or a 16-sided ellipse for a round one.
fn section_p(round: bool, w: f64, h: f64) -> Vec<(f64, f64)> {
    if round {
        (0..16)
            .map(|i| {
                let t = i as f64 * PI;
                ((w / 2.0) * js::cos(t / 8.0), (h / 2.0) * js::sin(t / 8.0))
            })
            .collect()
    } else {
        vec![(-w / 2.0, -h / 2.0), (w / 2.0, -h / 2.0), (w / 2.0, h / 2.0), (-w / 2.0, h / 2.0)]
    }
}

/// The segment's two nodes, when the file gives both (segmentNodes).
fn segment_nodes(r: &Railing, k: f64) -> Option<(crate::component_globals::Pos3, crate::component_globals::Pos3)> {
    Some((node_at(r, k)?, node_at(r, k + 1.0)?))
}

/// The zero-length-safe height of a rail end's or connection's centre line: its rail's height when a rail names it,
/// else its own part's, less half its section.
fn centre_height(r: &Railing, part: &Placed, h: f64) -> f64 {
    let guid = owner_guid(part).unwrap_or("");
    let rail = r.part_rails.get(guid);
    let height = match rail {
        Some(g) if !g.is_empty() => component_height(r, Some(g.as_str())),
        _ => part_height(r, part),
    };
    height - h / 2.0
}

/// The railing and the node that own a rail end or connection (nodeParts), when the node has a point.
fn node_owning<'a>(read: &'a Read, part: &Placed) -> Option<(&'a Railing, f64, crate::component_globals::Pos3)> {
    let guid = owner_guid(part)?;
    for r in &read.railings {
        if let Some(&k) = r.node_parts.get(guid) {
            if let Some(node) = node_at(r, k) {
                return Some((r, k, node));
            }
        }
    }
    None
}

/// The railing node within MEET of a plan point, nearest first (the later of equal distances).
fn node_near(x: f64, y: f64, among: &[Option<crate::component_globals::Pos3>]) -> Option<crate::component_globals::Pos3> {
    let mut best = None;
    let mut best_d = MEET;
    for n in among.iter().flatten() {
        let d = js::hypot2(n.x - x, n.y - y);
        if d <= best_d {
            best = Some(*n);
            best_d = d;
        }
    }
    best
}

/// A rail: the railing's path for its segment, as a section along it with its top at the rail height.
fn rail(read: &Read, part: &Placed) -> Vec<rodeo_format::Value> {
    let Some((a3, b3)) = rail_geometry(read, part) else { return Vec::new() };
    let (ax, ay, bx, by) = (a3[0], a3[1], b3[0], b3[1]);
    if ![ax, ay, bx, by].iter().all(|v| v.is_finite()) {
        return Vec::new();
    }
    let w = num_ci(part, "ac_railWidth").unwrap_or(DEFAULT_SECTION);
    let h = num_ci(part, "ac_railHeight").unwrap_or(w);
    if !(w > 0.0) || !(h > 0.0) {
        return Vec::new();
    }
    let zc = railing_part_height(read, part) - h / 2.0;
    let a: V3 = [ax, ay, zc];
    let b: V3 = [bx, by, zc];
    let across = unit_scaled(cross3(sub3(b, a), UP));
    let faces = sweep(&section_p(num_ci(part, "iProfile") == Some(2.0), w, h), a, b, across, UP, unit_scaled);
    solid(faces, Some(surface_of(read, part, "rail")))
}

/// A railing post or baluster: a section from the floor to the rail height, standing where its Symb is placed (at its
/// segment's start node when that is the origin).
fn post(read: &Read, part: &Placed) -> Vec<rodeo_format::Value> {
    let Some(i) = railing_of_parts(read, part) else { return Vec::new() };
    let r = &read.railings[i];
    let Some(&k) = owner_guid(part).and_then(|g| r.component_segment.get(g)) else { return Vec::new() };
    // a post or baluster whose Symb has a place stands there, whatever the file gives of the segment's nodes; one at
    // the origin stands at its segment's start node
    let at_origin = js::hypot2(part.pos.x, part.pos.y) < 1e-9;
    let seg = if at_origin { segment_nodes(r, k) } else { None };
    if at_origin && seg.is_none() {
        return Vec::new();
    }
    let (x, y) = match seg {
        Some((a, _)) => {
            let [x, y] = to_local2(a, part);
            (x, y)
        }
        None => (0.0, 0.0),
    };
    let w = num_ci(part, "ac_postWidth").or_else(|| num_ci(part, "ac_postThickness")).unwrap_or(DEFAULT_SECTION);
    let t = num_ci(part, "ac_postThickness").unwrap_or(w);
    if !(w > 0.0) || !(t > 0.0) {
        return Vec::new();
    }
    let faces = sweep(
        &section_p(num_ci(part, "iProfile") == Some(2.0), w, t),
        [x, y, 0.0],
        [x, y, railing_part_height(read, part)],
        [1.0, 0.0, 0.0],
        [0.0, 1.0, 0.0],
        unit_scaled,
    );
    solid(faces, Some(surface_of(read, part, "post")))
}

/// A railing panel: a sheet between its segment's two nodes, from PANEL_BOTTOM to the rail height.
fn panel(read: &Read, part: &Placed) -> Vec<rodeo_format::Value> {
    let Some(i) = railing_of_parts(read, part) else { return Vec::new() };
    let r = &read.railings[i];
    let Some(&k) = owner_guid(part).and_then(|g| r.component_segment.get(g)) else { return Vec::new() };
    let Some((a, b)) = segment_nodes(r, k) else { return Vec::new() };
    // its share of the segment among the segment's panels
    let all: Vec<&Placed> = read
        .objects
        .iter()
        .filter(|q| owner_kind(q) == Some("railing panel") && q.owner.as_ref().is_some_and(|(_, g)| r.component_segment.get(g) == Some(&k)))
        .collect();
    let share = panel_share(part, &all, a, b);
    let [ax, ay] = to_local2(a, part);
    let [bx, by] = to_local2(b, part);
    let p0: V3 = [ax + (bx - ax) * share.0, ay + (by - ay) * share.0, 0.0];
    let p1: V3 = [ax + (bx - ax) * share.1, ay + (by - ay) * share.1, 0.0];
    let thick = num_ci(part, "ac_panelThickness").unwrap_or(DEFAULT_PANEL_THICKNESS);
    let top = railing_part_height(read, part);
    if !(thick > 0.0) || !(top > PANEL_BOTTOM) {
        return Vec::new();
    }
    let across = unit_scaled(cross3(sub3(p1, p0), UP));
    let outline = [(-thick / 2.0, PANEL_BOTTOM), (thick / 2.0, PANEL_BOTTOM), (thick / 2.0, top), (-thick / 2.0, top)];
    solid(sweep(&outline, p0, p1, across, UP, unit_scaled), Some(surface_of(read, part, "panel")))
}

/// A rail end or a railing connection: a short piece of its rail's section at its rail's height on the railing node
/// that owns it, along the railing there; one that no node owns sits on the railing node its Symb lies by.
fn connection(read: &Read, part: &Placed) -> Vec<rodeo_format::Value> {
    let w = num_ci(part, "ac_railWidth").unwrap_or(DEFAULT_SECTION);
    let h = num_ci(part, "ac_railHeight").unwrap_or(w);
    if !(w > 0.0) || !(h > 0.0) {
        return Vec::new();
    }
    let outline = section_p(num_ci(part, "iProfile") == Some(2.0), w, h);
    let material = surface_of(read, part, "rail");
    if let Some((r, k, node)) = node_owning(read, part) {
        let zc = centre_height(r, part, h);
        let [nx, ny] = to_local2(node, part);
        let at: V3 = [nx, ny, zc];
        // the plan direction from node i to node j, in the part's frame
        let along = |i: f64, j: f64| -> Option<V3> {
            let a = node_at(r, i)?;
            let b = node_at(r, j)?;
            if js::hypot2(b.x - a.x, b.y - a.y) < 1e-9 {
                return None;
            }
            let [ax, ay] = to_local2(a, part);
            let [bx, by] = to_local2(b, part);
            Some(unit_scaled([bx - ax, by - ay, 0.0]))
        };
        let back = if k > 0.0 { along(k, k - 1.0) } else { None };
        let on = if k + 1.0 < r.nodes.len() as f64 { along(k, k + 1.0) } else { None };
        let half = CONNECTION_LENGTH / 2.0;
        let piece = |d: V3, length: f64| -> Vec<rodeo_format::Value> { solid(sweep(&outline, at, add3(at, scale3(d, length)), unit_scaled(cross3(d, UP)), UP, unit_scaled), Some(material)) };
        if owner_kind(part) == Some("rail end") {
            return piece(on.or(back).unwrap_or([1.0, 0.0, 0.0]), CONNECTION_LENGTH);
        }
        return match (back, on) {
            (Some(bk), Some(fwd)) => {
                let mut v = piece(bk, half);
                v.extend(piece(fwd, half));
                v
            }
            _ => piece(on.or(back).unwrap_or([1.0, 0.0, 0.0]), half),
        };
    }
    let nodes: Vec<Option<crate::component_globals::Pos3>> = read.railings.iter().flat_map(|r| r.nodes.iter().copied()).collect();
    let Some(node) = node_near(part.pos.x, part.pos.y, &nodes) else { return Vec::new() };
    let [nx, ny] = to_local2(node, part);
    let zc = railing_part_height(read, part) - h / 2.0;
    let a: V3 = [nx - CONNECTION_LENGTH / 2.0, ny, zc];
    let b: V3 = [nx + CONNECTION_LENGTH / 2.0, ny, zc];
    solid(sweep(&outline, a, b, [0.0, 1.0, 0.0], UP, unit_scaled), Some(material))
}

/// A railing finish, a rail end's cap: a plate FINISH_THICKNESS thick of its own section on the node its rail end sits
/// on, at its rail's height, facing out of the railing.
fn finish(read: &Read, part: &Placed) -> Vec<rodeo_format::Value> {
    let Some((r, k, node)) = node_owning(read, part) else { return Vec::new() };
    let w = num_ci(part, "ac_railendWidth").or_else(|| num_ci(part, "ac_railWidth")).unwrap_or(DEFAULT_SECTION);
    let h = num_ci(part, "ac_railendHeight").or_else(|| num_ci(part, "ac_railHeight")).unwrap_or(w);
    if !(w > 0.0) || !(h > 0.0) {
        return Vec::new();
    }
    let zc = centre_height(r, part, h);
    let [nx, ny] = to_local2(node, part);
    let at: V3 = [nx, ny, zc];
    // out of the railing: away from the next node (or from the one before, at the railing's last node)
    let other = node_at(r, k + 1.0).or_else(|| node_at(r, k - 1.0));
    let mut out: V3 = [1.0, 0.0, 0.0];
    if let Some(o) = other {
        if js::hypot2(o.x - node.x, o.y - node.y) > 1e-9 {
            let [ox, oy] = to_local2(o, part);
            out = unit_scaled([nx - ox, ny - oy, 0.0]);
        }
    }
    let faces = sweep(&section_p(num_ci(part, "iProfile") == Some(2.0), w, h), at, add3(at, scale3(out, FINISH_THICKNESS)), unit_scaled(cross3(out, UP)), UP, unit_scaled);
    solid(faces, Some(surface_of(read, part, "rail")))
}

/// railingParts' railingPartBodies: the bodies of a railing part whose scripts draw nothing, [] when none can be drawn.
pub fn railing_part_bodies(read: &Read, part: &Placed) -> Vec<Value> {
    match owner_kind(part) {
        Some("rail") => rail(read, part),
        Some("railing post") => post(read, part),
        Some("railing panel") => panel(read, part),
        Some("rail end") | Some("railing connection") => connection(read, part),
        Some("railing finish") => finish(read, part),
        _ => Vec::new(),
    }
}

// ---- probe ----------------------------------------------------------------------------------------------------------

/// A list as the probe sends it: an array, or a number list when every entry is a number (an empty array may come either way).
fn is_list(v: &Value) -> bool {
    matches!(v, Value::Arr(_)) || matches!(v, Value::Nums(n) if n.is_empty())
}

/// Whether a railing is shaped as the TypeScript reads one: its node list, its per-GUID records and its segment lists.
fn railing_ok(v: &Value) -> bool {
    is_list(v.get("nodes"))
        && ["componentSegment", "nodeParts", "partRails", "parts", "railHeights"].iter().all(|k| matches!(v.get(k), Value::Obj(_)))
        && (is_list(v.get("segmentHeights")) || matches!(v.get("segmentHeights"), Value::Nums(_)))
        && (is_list(v.get("segmentRaises")) || matches!(v.get("segmentRaises"), Value::Nums(_)))
}

/// Whether a placed part is shaped as the TypeScript reads one: a position and a parameter list.
fn object_ok(v: &Value) -> bool {
    is_list(v.get("params")) && matches!(v.get("pos"), Value::Arr(_) | Value::Nums(_))
}

/// A list of whole numbers as the probe sends it (an empty array is an empty list).
fn index_list(v: &Value) -> Option<Vec<f64>> {
    match v.nums() {
        Some(n) => Some(n),
        None if matches!(v, Value::Arr(a) if a.is_empty()) => Some(Vec::new()),
        None => None,
    }
}

/// The probe: {read, parts: [index, ...]} for ops 425 to 427 and 429, and {read, queries: [...]} for 428 and 430.
/// Errors are the TypeScript's own (to_typescript) when the read is not shaped as the TypeScript reads it.
pub fn call(op: u32, input: &Value) -> Result<Value, String> {
    let read_v = input.get("read");
    let objects = read_v.get("objects").as_arr().unwrap_or(&[]);
    let objects_len = objects.len();
    let railings = read_v.get("railings");
    let shaped = matches!(read_v, Value::Obj(_))
        && is_list(railings)
        && railings.as_arr().unwrap_or(&[]).iter().all(railing_ok)
        && (is_list(read_v.get("objects")))
        && objects.iter().all(object_ok)
        && is_list(read_v.get("curtainWalls"));
    let index_ok = |i: f64| i >= 0.0 && (i as usize) < objects_len && i.fract() == 0.0;
    if !shaped {
        return Err(rodeo_format::wasm::to_typescript("a railing or placed part's field is missing or not in the shape the probe reads"));
    }
    let read = read_of(read_v);
    let bad = || Err(rodeo_format::wasm::to_typescript("a railing part's index is not one of the placed parts"));
    Ok(match op {
        425..=427 | 429 => {
            let Some(indices) = index_list(input.get("parts")) else { return Err(rodeo_format::wasm::to_typescript("parts is not a list of numbers")) };
            if !indices.iter().all(|&i| index_ok(i)) {
                return bad();
            }
            let parts: Vec<&Placed> = indices.iter().map(|&i| &read.objects[i as usize]).collect();
            match op {
                425 => Value::Arr(parts.iter().map(|p| globals_value(railing_globals(&read, p))).collect()),
                426 => Value::Arr(parts.iter().map(|p| builtin_value(builtin_component(&read, p))).collect()),
                427 => Value::Arr(parts.iter().map(|p| Value::Arr(railing_part_bodies(&read, p))).collect()),
                _ => Value::Arr(
                    parts
                        .iter()
                        .map(|p| {
                            Value::Arr(vec![
                                Value::Bool(on_upright_segment(&read, p)),
                                Value::Bool(stale_rail_profile(p)),
                                Value::Num(railing_part_height(&read, p)),
                            ])
                        })
                        .collect(),
                ),
            }
        }
        428 => {
            let queries = input.get("queries").as_arr().unwrap_or(&[]);
            let mut out = Vec::new();
            for q in queries {
                let (Some(i), Some(x), Some(y)) = (q.get("part").as_f64(), q.get("x").as_f64(), q.get("y").as_f64()) else {
                    return Err(rodeo_format::wasm::to_typescript("a railing line query is missing its part or point"));
                };
                if !index_ok(i) {
                    return bad();
                }
                out.push(railing_line_at(&read, &read.objects[i as usize], x, y).map(Value::Num).unwrap_or(Value::Null));
            }
            Value::Arr(out)
        }
        430 => {
            let queries = input.get("queries").as_arr().unwrap_or(&[]);
            let mut out = Vec::new();
            for q in queries {
                let (Some(i), Some(all), Some(a), Some(b)) = (q.get("part").as_f64(), index_list(q.get("all")), q.get("a").nums(), q.get("b").nums()) else {
                    return Err(rodeo_format::wasm::to_typescript("a panel share query is missing its part, list or segment"));
                };
                if !index_ok(i) || !all.iter().all(|&j| index_ok(j)) || a.len() < 2 || b.len() < 2 {
                    return bad();
                }
                let members: Vec<&Placed> = all.iter().map(|&j| &read.objects[j as usize]).collect();
                let (s0, s1) = panel_share(&read.objects[i as usize], &members, crate::component_globals::Pos3 { x: a[0], y: a[1], z: 0.0 }, crate::component_globals::Pos3 { x: b[0], y: b[1], z: 0.0 });
                out.push(Value::Arr(vec![Value::Num(s0), Value::Num(s1)]));
            }
            Value::Arr(out)
        }
        _ => return Err(format!("no operation {op}")),
    })
}
