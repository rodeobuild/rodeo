//! railingGlobals.ts, step for step: the globals a railing component part gets (a rail's RAIL_POLYLINE_GEOMETRY and the
//! rest, a post's RAILINGPOST_* globals), the heights and lines of a railing's parts, the bodies of Archicad's built-in
//! railing and curtain-wall parts (builtinComponent), and the panel share and the sibling lookup they use. Slice G2 of
//! the archicad port: probe ops 425 to 430 (host_inputs.rs routes them to railing_parts.rs, which calls these).
//!
//! The read is what the TypeScript's ArchicadRead gives these functions: the railings (the fields they read), the placed
//! library parts (owner, position, angle, parameters), the curtain walls' panels and the building materials. The check
//! picks those fields (archicadHostInputsWasm.check.ts). Per-GUID records cross as objects and are read with exact keys
//! (the TypeScript's Object.hasOwn, the fix in railingGlobals.ts). Indices are whole numbers; a number that is not one
//! indexes nothing, as the TypeScript's undefined does.

use crate::bodies::V3;
use crate::component_globals::{material_of, out_value, pos_of, table, Out, Placed, Pos3};
use rodeo_format::{js, Value};
use std::collections::HashMap;
use std::rc::Rc;
use std::f64::consts::PI;

/// The height of a railing part with no height of its own or its segment's (metres).
pub const RAIL_HEIGHT: f64 = 1.0;
/// Rail 27's RAIL_TYPE for a plain rail (RAILING_RAIL) and Railing Post 27's RAILINGPOST_TYPE for a post (POST_POST).
const RAILING_RAIL: f64 = 3.0;
const POST_POST: f64 = 1.0;
/// The thickness of a curtain-wall panel's slab when the file stores none (metres).
const CW_PANEL_THICKNESS: f64 = 0.02;

/// One railing, as read: the fields the globals and bodies look up. A record is a map from a GUID to its value.
pub struct Railing {
    /// railing.placement is not null
    pub placed: bool,
    /// the reference polyline's nodes (None: a node attached to another element, which has no point)
    pub nodes: Vec<Option<Pos3>>,
    pub component_segment: HashMap<String, f64>,
    pub node_parts: HashMap<String, f64>,
    pub part_rails: HashMap<String, String>,
    /// Object.values(parts): each owned list of GUIDs
    pub parts: Vec<Vec<String>>,
    /// segmentHeights, None where the file gives none (null)
    pub segment_heights: Vec<Option<f64>>,
    pub segment_raises: Vec<f64>,
    pub rail_heights: HashMap<String, f64>,
}

/// One curtain-wall panel: its GUID and its outline in plan (None when it has none).
pub struct CwPanel {
    pub guid: String,
    pub polygon: Option<Vec<Pos3>>,
}

/// The read railingGlobals needs: railings, placed library parts, curtain walls' panels (per wall, in order) and the
/// building materials (index, surface).
pub struct Read {
    pub railings: Vec<Railing>,
    pub objects: Rc<[Placed]>,
    pub curtain_walls: Vec<Vec<CwPanel>>,
    pub materials: Vec<(f64, Option<f64>)>,
}

/// A number list that may hold nulls (a segment's heights): an entry that is not a number is None.
fn opt_nums(v: &Value) -> Vec<Option<f64>> {
    match v {
        Value::Arr(a) => a.iter().map(|x| x.as_f64()).collect(),
        _ => v.nums().unwrap_or_default().into_iter().map(Some).collect(),
    }
}

/// A record of numbers by GUID, from an object's keys.
fn num_map(v: &Value) -> HashMap<String, f64> {
    let mut m = HashMap::new();
    if let Value::Obj(kv) = v {
        for (k, val) in kv {
            if let Some(x) = val.as_f64() {
                m.entry(k.as_str().to_string()).or_insert(x);
            }
        }
    }
    m
}

/// A record of strings by GUID.
fn str_map(v: &Value) -> HashMap<String, String> {
    let mut m = HashMap::new();
    if let Value::Obj(kv) = v {
        for (k, val) in kv {
            if let Some(s) = val.as_str() {
                m.entry(k.as_str().to_string()).or_insert(s.to_string());
            }
        }
    }
    m
}

/// A railing as the probe sends it (see the field names in `Railing`).
fn railing_of_value(v: &Value) -> Railing {
    let parts = match v.get("parts") {
        Value::Obj(kv) => kv
            .iter()
            .map(|(_, list)| list.as_arr().unwrap_or(&[]).iter().filter_map(|g| g.as_str().map(|s| s.to_string())).collect())
            .collect(),
        _ => Vec::new(),
    };
    Railing {
        placed: matches!(v.get("placed"), Value::Bool(true)),
        nodes: v.get("nodes").as_arr().unwrap_or(&[]).iter().map(point_of).collect(),
        component_segment: num_map(v.get("componentSegment")),
        node_parts: num_map(v.get("nodeParts")),
        part_rails: str_map(v.get("partRails")),
        parts,
        segment_heights: opt_nums(v.get("segmentHeights")),
        segment_raises: v.get("segmentRaises").nums().unwrap_or_default(),
        rail_heights: num_map(v.get("railHeights")),
    }
}

/// A node point [x, y, z], or None for null.
fn point_of(v: &Value) -> Option<Pos3> {
    if matches!(v, Value::Null | Value::Undefined) {
        None
    } else {
        Some(pos_of(v))
    }
}

/// The read the probe sends: {railings, objects, curtainWalls: [[{guid, polygon}]], materials: [[index, surface]]}.
pub fn read_of(read_v: &Value) -> Read {
    read_with_objects(read_v, crate::component_globals::placed_list_of(read_v))
}

/// read_of with the objects given (component_globals::placed_list_of(read_v)), so a stage that reads both shares one list.
pub fn read_with_objects(read_v: &Value, objects: Rc<[Placed]>) -> Read {
    let railings = railings_only(read_v);
    let curtain_walls = read_v
        .get("curtainWalls")
        .as_arr()
        .unwrap_or(&[])
        .iter()
        .map(|wall| {
            wall.as_arr()
                .unwrap_or(&[])
                .iter()
                .map(|p| CwPanel {
                    guid: p.get("guid").as_str().unwrap_or("").to_string(),
                    polygon: match p.get("polygon") {
                        Value::Arr(pts) => Some(pts.iter().map(pos_of).collect()),
                        _ => None,
                    },
                })
                .collect()
        })
        .collect();
    let materials = read_v.get("materials").as_arr().unwrap_or(&[]).iter().map(material_of).collect();
    Read { railings, objects, curtain_walls, materials }
}

/// The railings list of the read (kept apart so read_of reads each list once).
fn railings_only(read_v: &Value) -> Vec<Railing> {
    read_v.get("railings").as_arr().unwrap_or(&[]).iter().map(railing_of_value).collect()
}

// ---- vectors, as the TypeScript writes them (the same operations in the same order) ----------------------------------

pub fn add3(a: V3, b: V3) -> V3 {
    [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}
pub fn sub3(a: V3, b: V3) -> V3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
pub fn scale3(a: V3, k: f64) -> V3 {
    [a[0] * k, a[1] * k, a[2] * k]
}
pub fn dot3(a: V3, b: V3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
pub fn cross3(a: V3, b: V3) -> V3 {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}
/// railingGlobals' unit3: a divided by its length (zero for a zero length).
pub fn unit3(a: V3) -> V3 {
    let l = js::hypot3(a[0], a[1], a[2]);
    if l > 0.0 {
        [a[0] / l, a[1] / l, a[2] / l]
    } else {
        [0.0, 0.0, 0.0]
    }
}
/// railingParts' unit: a scaled by one over its length (zero for a zero length). Not the same bits as unit3.
pub fn unit_scaled(a: V3) -> V3 {
    let l = js::hypot3(a[0], a[1], a[2]);
    if l > 0.0 {
        scale3(a, 1.0 / l)
    } else {
        [0.0, 0.0, 0.0]
    }
}

/// Newell's normal of a polygon: its direction is the one counter-clockwise seen from.
pub fn newell(poly: &[V3]) -> V3 {
    let (mut x, mut y, mut z) = (0.0, 0.0, 0.0);
    let n = poly.len();
    for i in 0..n {
        let p = poly[i];
        let q = poly[(i + 1) % n];
        x += (p[1] - q[1]) * (p[2] + q[2]);
        y += (p[2] - q[2]) * (p[0] + q[0]);
        z += (p[0] - q[0]) * (p[1] + q[1]);
    }
    [x, y, z]
}

/// The polygon turned, if needed, so that its normal points the way `outward` says.
pub fn orient_to(mut poly: Vec<V3>, outward: V3) -> Vec<V3> {
    if dot3(newell(&poly), outward) < 0.0 {
        poly.reverse();
    }
    poly
}

/// The centroid: the sum over the points, scaled by one over the count.
pub fn centroid(poly: &[V3]) -> V3 {
    let s = poly.iter().fold([0.0, 0.0, 0.0], |s, p| add3(s, *p));
    scale3(s, 1.0 / poly.len() as f64)
}

/// A prism: the profile (across, up) swept from a to b, with both end caps; every face counter-clockwise seen from
/// outside. `unit_of` is the unit vector the sweep's direction is (railingGlobals' unit3 or railingParts' unit).
pub fn sweep(profile: &[(f64, f64)], a: V3, b: V3, across: V3, up: V3, unit_of: fn(V3) -> V3) -> Vec<Vec<V3>> {
    let dir = sub3(b, a);
    let len = js::hypot3(dir[0], dir[1], dir[2]);
    if len < 1e-9 || profile.len() < 3 {
        return Vec::new();
    }
    let d = unit_of(dir);
    let ring = |at: V3| -> Vec<V3> { profile.iter().map(|&(p, q)| add3(at, add3(scale3(across, p), scale3(up, q)))).collect() };
    let ra = ring(a);
    let rb = ring(b);
    let axis_a = centroid(&ra);
    let axis_b = centroid(&rb);
    let axis_mid = scale3(add3(axis_a, axis_b), 0.5);
    let mut faces = vec![orient_to(ra.clone(), scale3(d, -1.0)), orient_to(rb.clone(), d)];
    for i in 0..ra.len() {
        let j = (i + 1) % ra.len();
        let quad = vec![ra[i], ra[j], rb[j], rb[i]];
        let out = sub3(centroid(&quad), axis_mid);
        faces.push(orient_to(quad, out));
    }
    faces
}

/// railingGlobals' prism: the sweep with its direction by unit3.
pub fn prism(profile: &[(f64, f64)], a: V3, b: V3, across: V3, up: V3) -> Vec<Vec<V3>> {
    sweep(profile, a, b, across, up, unit3)
}

/// A slab of thickness t on a planar polygon, both faces fanned from the first corner.
fn slab(poly: &[V3], t: f64) -> Vec<Vec<V3>> {
    let n = unit3(newell(poly));
    if js::hypot3(n[0], n[1], n[2]) < 1e-9 || poly.len() < 3 {
        return Vec::new();
    }
    let front: Vec<V3> = poly.iter().map(|&p| add3(p, scale3(n, t / 2.0))).collect();
    let back: Vec<V3> = poly.iter().map(|&p| add3(p, scale3(n, -t / 2.0))).collect();
    let mid = centroid(poly);
    let mut faces = Vec::new();
    let mut i = 1;
    while i + 1 < poly.len() {
        faces.push(orient_to(vec![front[0], front[i], front[i + 1]], n));
        faces.push(orient_to(vec![back[0], back[i], back[i + 1]], scale3(n, -1.0)));
        i += 1;
    }
    for i in 0..poly.len() {
        let j = (i + 1) % poly.len();
        let quad = vec![back[i], back[j], front[j], front[i]];
        let out = sub3(centroid(&quad), mid);
        faces.push(orient_to(quad, out));
    }
    faces
}

/// A rectangle, or a 16-sided circle of width w, in the profile's (across, up) frame, centred on 0.
fn profile_of(round: bool, w: f64, h: f64) -> Vec<(f64, f64)> {
    if round {
        (0..16)
            .map(|i| {
                let t = i as f64 * 2.0 * PI;
                ((w / 2.0) * js::cos(t / 16.0), (w / 2.0) * js::sin(t / 16.0))
            })
            .collect()
    } else {
        vec![(-w / 2.0, -h / 2.0), (w / 2.0, -h / 2.0), (w / 2.0, h / 2.0), (-w / 2.0, h / 2.0)]
    }
}

// ---- the part and its railing ---------------------------------------------------------------------------------------

/// A numeric parameter by its exact name: the first parameter of that name, its number when it is finite.
pub fn num(part: &Placed, name: &str) -> Option<f64> {
    part.params.iter().find(|(n, _)| n.as_str() == name).and_then(|(_, v)| *v)
}

pub fn owner_kind(part: &Placed) -> Option<&str> {
    part.owner.as_ref().map(|(k, _)| k.as_str())
}

pub fn owner_guid(part: &Placed) -> Option<&str> {
    part.owner.as_ref().map(|(_, g)| g.as_str())
}

/// The index of a whole number inside a list of `len`, else None (the TypeScript's undefined).
fn at_index(len: usize, i: f64) -> Option<usize> {
    if i >= 0.0 && i < len as f64 && i.fract() == 0.0 {
        Some(i as usize)
    } else {
        None
    }
}

/// r.nodes[i], None when the entry is missing or null.
pub fn node_at(r: &Railing, i: f64) -> Option<Pos3> {
    at_index(r.nodes.len(), i).and_then(|k| r.nodes[k])
}

/// r.segmentRaises[i], None when it is missing.
fn raise_at(r: &Railing, i: f64) -> Option<f64> {
    at_index(r.segment_raises.len(), i).map(|k| r.segment_raises[k])
}

/// The railing whose parts include the part's owner (or one of whose nodes owns it), for railingGlobals.
pub fn railing_of(read: &Read, part: &Placed) -> Option<usize> {
    let guid = owner_guid(part)?;
    read.railings.iter().position(|r| r.component_segment.contains_key(guid) || r.node_parts.contains_key(guid) || owns(r, guid))
}

/// The railing whose parts include the part's owner, for railingParts (without the nodes that own a rail end).
pub fn railing_of_parts(read: &Read, part: &Placed) -> Option<usize> {
    let guid = owner_guid(part)?;
    read.railings.iter().position(|r| r.component_segment.contains_key(guid) || owns(r, guid))
}

/// Whether one of the railing's parts lists the GUID (Object.values(parts).some(list => list.includes(guid))).
fn owns(r: &Railing, guid: &str) -> bool {
    r.parts.iter().any(|l| l.iter().any(|g| g.as_str() == guid))
}

/// A railing component's height above its reference line, by its GUID (see railingGlobals.ts's componentHeight).
pub fn component_height(r: &Railing, guid: Option<&str>) -> f64 {
    if let Some(g) = guid {
        if let Some(&own) = r.rail_heights.get(g) {
            return own;
        }
    }
    let k = guid.and_then(|g| r.component_segment.get(g).copied());
    let seg = k.and_then(|k| at_index(r.segment_heights.len(), k)).and_then(|i| r.segment_heights[i]);
    if let Some(s) = seg {
        return s;
    }
    r.segment_heights.iter().find_map(|h| *h).unwrap_or(RAIL_HEIGHT)
}

/// A railing part's height above its reference line (partHeight).
pub fn part_height(r: &Railing, part: &Placed) -> f64 {
    component_height(r, owner_guid(part))
}

/// railingPartHeight: the part's height for its railing, or RAIL_HEIGHT when it has none.
pub fn railing_part_height(read: &Read, part: &Placed) -> f64 {
    railing_of(read, part).map_or(RAIL_HEIGHT, |i| part_height(&read.railings[i], part))
}

/// The part's top above its floor, or None when its railing has no placement.
fn railing_top(r: &Railing, part: &Placed) -> Option<f64> {
    if r.placed {
        Some(part_height(r, part))
    } else {
        None
    }
}

/// The segment a component belongs to: its index k, with the segment's start node k and end node k+1 both there.
fn segment_of(r: &Railing, part: &Placed) -> Option<(f64, Pos3, Pos3)> {
    let k = *r.component_segment.get(owner_guid(part)?)?;
    Some((k, node_at(r, k)?, node_at(r, k + 1.0)?))
}

/// A railing point in the part's frame: plan turned by the part's angle the other way, z relative to the part.
pub fn to_local(p: Pos3, part: &Placed) -> V3 {
    let dx = p.x - part.pos.x;
    let dy = p.y - part.pos.y;
    let c = js::cos(part.angle);
    let s = js::sin(part.angle);
    [c * dx + s * dy, -s * dx + c * dy, p.z - part.pos.z]
}

/// A reference line: a constant height, or a height held along a segment from its start node a to its end.
#[derive(Clone, Copy)]
pub enum Line {
    Flat(f64),
    Slope { a: Pos3, dx: f64, dy: f64, l2: f64, bz: f64 },
}

/// The height of a line at a plan point.
pub fn line_at(line: &Line, x: f64, y: f64) -> f64 {
    match *line {
        Line::Flat(v) => v,
        Line::Slope { a, dx, dy, l2, bz } => a.z + js::max(0.0, js::min(1.0, ((x - a.x) * dx + (y - a.y) * dy) / l2)) * (bz - a.z),
    }
}

/// Segment k's reference line: its nodes' heights, held to its ends (segmentLine).
fn segment_line(r: &Railing, k: f64) -> Option<Line> {
    let a = node_at(r, k)?;
    let Some(b) = node_at(r, k + 1.0) else {
        return Some(Line::Flat(a.z));
    };
    let dx = b.x - a.x;
    let dy = b.y - a.y;
    let l2 = dx * dx + dy * dy;
    if l2 < 1e-12 {
        return Some(Line::Flat(js::min(a.z, b.z)));
    }
    Some(Line::Slope { a, dx, dy, l2, bz: b.z })
}

/// railingLine: the part's railing reference line and the raise added to it (a segment's raise, when it is truthy: a
/// non-zero number that is not NaN, as the TypeScript's `up ?` reads it), or None for a part of no railing or with no
/// point it stands on. A node's line is flat at the node's height plus its raise, with no raise of its own.
pub fn railing_line(read: &Read, part: &Placed) -> Option<(Line, Option<f64>)> {
    let owner = owner_guid(part)?;
    let r = &read.railings[railing_of(read, part)?];
    if let Some(&k) = r.component_segment.get(owner) {
        let line = segment_line(r, k)?;
        let up = raise_at(r, k).unwrap_or(0.0);
        return Some((line, if up != 0.0 && !up.is_nan() { Some(up) } else { None }));
    }
    let n = *r.node_parts.get(owner)?;
    let node = node_at(r, n)?;
    let up = raise_at(r, n - 1.0).or_else(|| raise_at(r, n)).unwrap_or(0.0);
    Some((Line::Flat(node.z + up), None))
}

/// The height of a railing line at a point: the line's, plus the raise when there is one.
pub fn railing_line_at(read: &Read, part: &Placed, x: f64, y: f64) -> Option<f64> {
    let (line, raise) = railing_line(read, part)?;
    let v = line_at(&line, x, y);
    Some(match raise {
        Some(up) => v + up,
        None => v,
    })
}

/// Whether a rail, panel or baluster stands on a segment with no length in plan (its railing's foot).
pub fn on_upright_segment(read: &Read, part: &Placed) -> bool {
    let Some(owner) = owner_guid(part) else { return false };
    if !matches!(owner_kind(part), Some("rail") | Some("railing panel") | Some("baluster")) {
        return false;
    }
    let Some(i) = railing_of(read, part) else { return false };
    let r = &read.railings[i];
    let Some(&k) = r.component_segment.get(owner) else { return false };
    match (node_at(r, k), node_at(r, k + 1.0)) {
        (Some(a), Some(b)) => js::hypot2(b.x - a.x, b.y - a.y) < 1e-6,
        _ => false,
    }
}

/// Whether a rail's profile is one it names no profile of its own (ac_railProfileID at most 1, finite).
pub fn stale_rail_profile(part: &Placed) -> bool {
    if owner_kind(part) != Some("rail") {
        return false;
    }
    part.params.iter().find(|(n, _)| n.as_str() == "ac_railProfileID").and_then(|(_, v)| *v).is_some_and(|v| v <= 1.0)
}

// ---- globals ---------------------------------------------------------------------------------------------------------

/// A rail's path in the part's frame: its segment's two nodes at the rail's height, plan and z (railingGlobals).
pub fn rail_geometry(read: &Read, part: &Placed) -> Option<(V3, V3)> {
    let r = &read.railings[railing_of(read, part)?];
    let (_, a, b) = segment_of(r, part)?;
    let zc = part_height(r, part) - part.pos.z;
    let mut a3 = to_local(a, part);
    let mut b3 = to_local(b, part);
    a3[2] = zc;
    b3[2] = zc;
    Some((a3, b3))
}

/// The globals of a railing component part, by upper-case name (railingGlobals): a rail's path and cut data, a post's
/// top and cuts. None for any other part, or a rail or post whose railing or segment is not found.
pub fn railing_globals(read: &Read, part: &Placed) -> Option<Out> {
    let kind = owner_kind(part);
    if kind != Some("rail") && kind != Some("railing post") {
        return None;
    }
    let r = &read.railings[railing_of(read, part)?];
    let mut out = Out::default();
    if kind == Some("rail") {
        let (a, b) = rail_geometry(read, part)?;
        out.set("RAIL_POLYLINE_GEOMETRY", table(2, 5, vec![a[0], a[1], a[2], 0.0, 0.0, b[0], b[1], b[2], 0.0, 0.0]));
        out.set("RAIL_SEGMENT_FLAGS", table(2, 0, vec![1.0, 1.0]));
        out.set("RAIL_CUTS", table(2, 4, vec![2.0 * a[0] - b[0], 2.0 * a[1] - b[1], 2.0 * a[2] - b[2], 0.0, 2.0 * b[0] - a[0], 2.0 * b[1] - a[1], 2.0 * b[2] - a[2], 0.0]));
        out.set("RAIL_DISCONNECTED_CUTS", table(2, 4, vec![0.0; 8]));
        out.set("RAIL_COMPONENTS", table(3, 0, vec![0.0; 3]));
        out.set("RAIL_CONNECTING_POSTS_NUM", Value::Num(0.0));
        out.set("RAIL_SLANT_ANGLE", Value::Num(0.0));
        out.set("RAILING_REFLINE_DISTANCE", table(3, 0, vec![0.0; 3]));
        out.set("RAIL_TYPE", Value::Num(RAILING_RAIL));
        return Some(out);
    }
    let top = railing_top(r, part)?;
    let height = top - part.pos.z;
    out.set("RAILINGPOST_TOP_COORD", table(3, 0, vec![0.0, 0.0, height]));
    out.set("RAILINGPOST_CUTS", table(2, 4, vec![0.0, 0.0, -height, 0.0, 0.0, 0.0, 2.0 * height, 0.0]));
    out.set("RAILINGPOST_SEGMENT_CUTS", table(2, 4, vec![0.0; 8]));
    out.set("RAILINGPOST_TYPE", Value::Num(POST_POST));
    out.set("RAILING_REFLINE_DISTANCE", table(3, 0, vec![0.0; 3]));
    Some(out)
}

// ---- bodies of built-in parts ----------------------------------------------------------------------------------------

/// The curtain-wall panel's outline in the part's frame, from the first wall whose panel of its GUID has one.
fn cw_panel_outline(read: &Read, part: &Placed) -> Option<Vec<V3>> {
    let guid = owner_guid(part)?;
    for wall in &read.curtain_walls {
        if let Some(panel) = wall.iter().find(|p| p.guid == guid) {
            if let Some(poly) = &panel.polygon {
                if poly.len() >= 3 {
                    return Some(poly.iter().map(|p| to_local(*p, part)).collect());
                }
            }
        }
    }
    None
}

/// A railing panel's share of its segment from a (0) to b (1), among the segment's panels `all` (`me` is the part's
/// place in `all`, or None when it is not among them): the panels with no place of their own split the segment
/// evenly in file order; a placed panel runs from where it stands to where the next placed one stands.
pub fn panel_share(part: &Placed, all: &[&Placed], a: Pos3, b: Pos3) -> (f64, f64) {
    let placed_at = |q: &Placed| js::hypot2(q.pos.x, q.pos.y) >= 1e-9;
    if !placed_at(part) {
        let placeless: Vec<&Placed> = all.iter().copied().filter(|q| !placed_at(q)).collect();
        // The TypeScript finds the part itself by object identity; the input has no identity, so the owner (one per panel,
        // unique to its segment) and the library file name the part by.
        return match placeless.iter().position(|q| q.owner == part.owner && q.lib_file == part.lib_file) {
            None => (0.0, 1.0),
            Some(i) => (i as f64 / placeless.len() as f64, (i + 1) as f64 / placeless.len() as f64),
        };
    }
    let dx = b.x - a.x;
    let dy = b.y - a.y;
    let len2 = dx * dx + dy * dy;
    let along = |q: &Placed| -> f64 {
        if len2 > 0.0 {
            js::min(1.0, js::max(0.0, ((q.pos.x - a.x) * dx + (q.pos.y - a.y) * dy) / len2))
        } else {
            0.0
        }
    };
    let placed: Vec<&Placed> = all.iter().copied().filter(|q| placed_at(q)).collect();
    let t = along(part);
    let next = placed.iter().map(|q| along(q)).filter(|u| *u > t + 1e-6).fold(1.0, js::min);
    if placed.len() > 1 && next > t {
        (t, next)
    } else {
        (0.0, 1.0)
    }
}

/// The built-in parts of the same segment, of the same kind and library file, in file order.
pub fn siblings<'a>(read: &'a Read, part: &Placed, r: &Railing, k: f64) -> Vec<&'a Placed> {
    read.objects
        .iter()
        .filter(|q| match (&q.owner, &part.owner) {
            (Some((qk, qg)), Some((pk, _))) => qk == pk && q.lib_file == part.lib_file && r.component_segment.get(qg) == Some(&k),
            _ => false,
        })
        .collect()
}

/// The faces of Archicad's built-in railing and curtain-wall parts (builtinComponent), in the part's frame; None for a
/// part that is not one of them or whose place and sizes cannot be found.
pub fn builtin_component(read: &Read, part: &Placed) -> Option<Vec<Vec<V3>>> {
    let kind = owner_kind(part);
    if kind == Some("curtain wall panel") {
        let outline = cw_panel_outline(read, part)?;
        return Some(slab(&outline, CW_PANEL_THICKNESS));
    }
    if !matches!(kind, Some("railing post") | Some("rail") | Some("rail end") | Some("railing panel")) {
        return None;
    }
    let ri = railing_of(read, part);
    let r = ri.map(|i| &read.railings[i]);
    let top = r.and_then(|r| railing_top(r, part));
    let round = num(part, "iProfile") == Some(2.0);
    let seg = r.and_then(|r| segment_of(r, part));
    let at_origin = js::hypot2(part.pos.x, part.pos.y) < 1e-9;

    if kind == Some("railing post") {
        let w = num(part, "ac_postWidth").or_else(|| num(part, "ac_postThickness"));
        let t = num(part, "ac_postThickness").or(w);
        let height = match top {
            Some(top) => Some(top - part.pos.z),
            None => num(part, "ZZYZX"),
        };
        let (w, t, height) = match (w, t, height) {
            (Some(w), Some(t), Some(h)) if !(h <= 0.0) => (w, t, h),
            _ => return None,
        };
        let mut base = match (seg, at_origin) {
            (Some((_, a, _)), true) => to_local(a, part),
            _ => [0.0, 0.0, 0.0],
        };
        base[2] = 0.0;
        return Some(prism(&profile_of(round, w, t), base, add3(base, [0.0, 0.0, height]), [1.0, 0.0, 0.0], [0.0, 1.0, 0.0]));
    }

    if kind == Some("railing panel") {
        let thick = num(part, "ac_panelThickness")?;
        let (k, a_p, b_p) = seg?;
        let top = top?;
        let r = r?;
        let a = to_local(a_p, part);
        let b = to_local(b_p, part);
        let all: Vec<&Placed> = siblings(read, part, r, k);
        let (t0, t1) = panel_share(part, &all, a_p, b_p);
        let p0: V3 = [a[0] + (b[0] - a[0]) * t0, a[1] + (b[1] - a[1]) * t0, 0.0];
        let p1: V3 = [a[0] + (b[0] - a[0]) * t1, a[1] + (b[1] - a[1]) * t1, 0.0];
        let across = unit3(cross3(sub3(b, a), [0.0, 0.0, 1.0]));
        let h = top - part.pos.z;
        return Some(prism(&[(-thick / 2.0, 0.0), (thick / 2.0, 0.0), (thick / 2.0, h), (-thick / 2.0, h)], p0, p1, across, [0.0, 0.0, 1.0]));
    }

    // A rail (or its end): the profile swept along its segment at the railing's height.
    let w = num(part, "ac_railWidth")?;
    let h = num(part, "ac_railHeight").unwrap_or(w);
    if !(w > 0.0) {
        return None;
    }
    let zc = match top {
        Some(top) => top - part.pos.z,
        None => 0.0,
    };
    let (_, a_p, b_p) = seg?;
    let a = to_local(a_p, part);
    let b = to_local(b_p, part);
    let dir: V3 = [b[0] - a[0], b[1] - a[1], 0.0];
    let across = unit3(cross3(dir, [0.0, 0.0, 1.0]));
    let end: V3 = if kind == Some("rail end") { add3([a[0], a[1], zc], scale3(unit3(dir), w)) } else { [b[0], b[1], zc] };
    Some(prism(&profile_of(round, w, h), [a[0], a[1], zc], end, across, [0.0, 0.0, 1.0]))
}

/// The output of builtinComponent: [{faces}] (a list with one entry), or null.
pub fn builtin_value(faces: Option<Vec<Vec<V3>>>) -> Value {
    match faces {
        None => Value::Null,
        Some(faces) => {
            let fs = Value::Arr(faces.iter().map(|f| Value::Arr(f.iter().map(|p| Value::Nums(p.to_vec())).collect())).collect());
            Value::Arr(vec![Value::from(rodeo_format::Obj::new().set("faces", fs))])
        }
    }
}

/// railingGlobals' output: the globals as [key, value] pairs, or null.
pub fn globals_value(out: Option<Out>) -> Value {
    match out {
        None => Value::Null,
        Some(o) => out_value(&o),
    }
}
