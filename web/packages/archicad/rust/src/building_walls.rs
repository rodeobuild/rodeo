//! building.ts's wall, opening, section and member helpers (slice G3): alongWall, footprintOnWall, wallOutline,
//! openingCentre, lowestCorner, footprint, placer, memberBody, sectionName, sectionOutline and unitAlong, step for step.
//! Probe operations 450 to 469 (building_geom.rs routes them here); each takes the plain data the TypeScript reads.

use crate::bodies::{clean_ring, contour_with_arcs, flat_prism, member_box, member_cylinder, member_section, P, V3};
use crate::building_draft;
use crate::building_geom::{arc_points, field, fnum, nat, nums_of, or_num, pt_of, pt_value, pts_value, truthy, v3_of, M};
use crate::building_setup::{arr, entries_get, key_eq, map_set, nullish, round3, strict_eq, text_row, Setup};
use rodeo_format::{js, Obj, Value};
use std::collections::HashSet;
use crate::attributes::read_attributes;
use crate::classifications::read_classifications_value;
use crate::construction_openings::{construction_value, read_construction};
use crate::objects::{objects_in_file, objects_in_file_streamed, wanted_of as objects_wanted_of, Gathered, Objects};
use crate::properties::read_properties_value;
use crate::building_slabs::{stages_after_walls, After};
use crate::building_frame::{beams_columns_stage, curtain_walls_probe, frame_stages, stairs_railings_stage};
use crate::renovation::{add_layers, put_on_layers, read_renovation};
use crate::building_doors::{databases_of, drafting_for_openings, objects_stages, DraftingIn, ObjectsFlags, ObjectsInput};
use crate::solid_operations::{read_solid_operations, SolidOperations};
use crate::wall_joints::{ends_fit, wall_joints, Joint, JointCut, JointWall};
use crate::building_placed::Streamed;
use crate::libparts_read::read_lib_parts_with;
use crate::structure_read::read_structure;

/// The wall's reference line in millimetres: its begin and its end.
fn line_of(w: &Value) -> (P, P) {
    (P { x: field(w.get("begin"), "x") * M, y: field(w.get("begin"), "y") * M }, P { x: field(w.get("end"), "x") * M, y: field(w.get("end"), "y") * M })
}

fn centre_of(w: &Value) -> P {
    P { x: field(w.get("centre"), "x") * M, y: field(w.get("centre"), "y") * M }
}

/// building.ts's unitAlong: a wall's direction along its line, from its start.
pub fn unit_along(start: P, end: P) -> P {
    let len = or_num(js::hypot2(end.x - start.x, end.y - start.y), 1.0);
    P { x: (end.x - start.x) / len, y: (end.y - start.y) / len }
}

/// A point `d` mm along a wall's reference line (an arc when it is curved), and the direction there (alongWall).
pub fn along_wall(w: &Value, d: f64) -> (P, P) {
    let (b, e) = line_of(w);
    let arc = field(w, "arcAngle");
    if truthy(w.get("arcAngle")) && truthy(w.get("centre")) {
        let c = centre_of(w);
        let r = or_num(js::hypot2(b.x - c.x, b.y - c.y), 1.0);
        let a0 = js::atan2(b.y - c.y, b.x - c.x);
        let sign = js::sign(arc);
        let t = a0 + (sign * d) / r;
        return (P { x: c.x + r * js::cos(t), y: c.y + r * js::sin(t) }, P { x: -js::sin(t) * sign, y: js::cos(t) * sign });
    }
    let len = or_num(js::hypot2(e.x - b.x, e.y - b.y), 1.0);
    let dir = P { x: (e.x - b.x) / len, y: (e.y - b.y) / len };
    (P { x: b.x + dir.x * d, y: b.y + dir.y * d }, dir)
}

/// building.ts's footprintOnWall: whether a straight wall's cached footprint lies along it (curved walls: always).
pub fn footprint_on_wall(w: &Value, footprint: &Value) -> bool {
    if truthy(w.get("arcAngle")) {
        return true;
    }
    let (bx, by) = (field(w.get("begin"), "x"), field(w.get("begin"), "y"));
    let dx = field(w.get("end"), "x") - bx;
    let dy = field(w.get("end"), "y") - by;
    let len = js::hypot2(dx, dy);
    if len == 0.0 || len.is_nan() {
        // `!len` (NaN is falsy too)
        return true;
    }
    let reach = js::max(fnum(w.get("thickness")), fnum(w.get("endThickness"))) + field(w, "referenceOffset").abs() + 0.05;
    footprint.get("contours").as_arr().unwrap_or(&[]).iter().all(|c| {
        c.as_arr().unwrap_or(&[]).iter().all(|p| {
            let (px, py) = (field(p, "x"), field(p, "y"));
            let along = ((px - bx) * dx + (py - by) * dy) / len;
            let across = (-(px - bx) * dy + (py - by) * dx) / len;
            along > -reach && along < len + reach && across.abs() < reach
        })
    })
}

/// building.ts's wallOutline: a wall's plan outline from its reference line and faces, mm; None when it has no length.
pub fn wall_outline(w: &Value) -> Result<Option<Vec<Vec<P>>>, String> {
    let (b, e) = line_of(w);
    let len = js::hypot2(e.x - b.x, e.y - b.y);
    if len == 0.0 || len.is_nan() {
        return Ok(None);
    }
    let faces = w.get("faces");
    let (outside, in_begin, in_end) = (field(faces, "outside") * M, field(faces, "insideBegin") * M, field(faces, "insideEnd") * M);
    let arc = field(w, "arcAngle");
    if truthy(w.get("arcAngle")) && truthy(w.get("centre")) {
        // the faces are arcs about the same centre, offset from the reference arc
        let c = centre_of(w);
        let r = js::hypot2(b.x - c.x, b.y - c.y);
        let a0 = js::atan2(b.y - c.y, b.x - c.x);
        let n = js::max(2.0, (arc.abs() / (std::f64::consts::PI / 18.0)).ceil());
        // Array.from({ length: n + 1 }) past the length a JavaScript array can hold throws
        if !(n <= 4294967295.0) {
            return Err("Invalid array length".to_string());
        }
        // the left normal of a counter-clockwise arc points to its centre
        let side = |k: f64, off: f64| -> P {
            let t = a0 + (arc * k) / n;
            let rr = r - js::sign(arc) * off;
            P { x: c.x + rr * js::cos(t), y: c.y + rr * js::sin(t) }
        };
        let mut out: Vec<P> = Vec::new();
        let mut k = 0.0;
        while k <= n {
            out.push(side(k, outside));
            k += 1.0;
        }
        let mut inner: Vec<P> = Vec::new();
        let mut k = 0.0;
        while k <= n {
            inner.push(side(n - k, in_begin + ((in_end - in_begin) * (n - k)) / n));
            k += 1.0;
        }
        out.extend(inner);
        return Ok(Some(vec![clean_ring(&out)]));
    }
    let nx = -(e.y - b.y) / len;
    let ny = (e.x - b.x) / len;
    let at = |p: P, off: f64| -> P { P { x: p.x + nx * off, y: p.y + ny * off } };
    Ok(Some(vec![vec![at(b, outside), at(e, outside), at(e, in_end), at(b, in_begin)]]))
}

/// building.ts's openingCentre: where along its wall an opening's middle is, metres from the wall's begin.
pub fn opening_centre(o: &Value) -> f64 {
    field(o, "along")
}

/// building.ts's lowestCorner: a flat roof's lowest-numbered outline corner (Archicad's vertex ids), mm; None when it
/// has none.
pub fn lowest_corner(poly: &Value) -> Option<P> {
    let ids = nums_of(poly.get("vertexIds").at(0));
    let contour = poly.get("contours").at(0);
    let index = if ids.is_empty() {
        0.0
    } else {
        // indexOf(Math.min(...ids)): NaN is never found
        let m = js::min_of(&ids);
        match ids.iter().position(|&x| x == m) {
            Some(i) => i as f64,
            None => -1.0,
        }
    };
    if index < 0.0 {
        return None;
    }
    let p = contour.as_arr()?.get(index as usize)?;
    if p.is_undefined() {
        return None;
    }
    let q = pt_of(p);
    Some(P { x: q.x * M, y: q.y * M })
}

/// building.ts's footprint: the plan rectangle from `corner` along `dir` for `a` and across it (along `n`) for `b`.
pub fn footprint(corner: V3, dir: P, n: P, a: f64, b: f64) -> Vec<P> {
    let o = P { x: corner[0], y: corner[1] };
    vec![o, P { x: o.x + dir.x * a, y: o.y + dir.y * a }, P { x: o.x + dir.x * a + n.x * b, y: o.y + dir.y * a + n.y * b }, P { x: o.x + n.x * b, y: o.y + n.y * b }]
}

/// building.ts's placer: a stair's or railing's plan point to world millimetres.
pub fn placer(pl: &Value, p: P) -> P {
    let m = nums_of(pl.get("matrix"));
    let origin = pl.get("origin");
    let (ox, oy) = (field(origin, "x"), field(origin, "y"));
    P { x: (ox + nat(&m, 0.0) * p.x + nat(&m, 1.0) * p.y) * M, y: (oy + nat(&m, 3.0) * p.x + nat(&m, 4.0) * p.y) * M }
}

/// Math.round(n * M) as the names built from a section read.
fn round_mm(v: f64) -> f64 {
    js::round(v * M)
}

/// building.ts's sectionName: "Rectangular 300 × 500", "Round Ø 400", "Profile", or "" for none.
pub fn section_name(s: &Value) -> String {
    let kind = s.get("kind").as_str().unwrap_or("").to_string();
    if !truthy(s) {
        return String::new();
    }
    if kind == "rectangular" {
        return format!("Rectangular {} × {}", js::num_to_string(round_mm(field(s, "width"))), js::num_to_string(round_mm(field(s, "height"))));
    }
    if kind == "circular" {
        return format!("Round Ø {}", js::num_to_string(round_mm(field(s, "diameter"))));
    }
    "Profile".to_string()
}

/// building.ts's sectionOutline: a column's section in plan about its origin, turned by `rotation`; mm.
pub fn section_outline(s: &Value, bounds: &Value, o: P, rotation: f64) -> Option<Vec<P>> {
    let (c, sn) = (js::cos(rotation), js::sin(rotation));
    let at = |x: f64, y: f64| -> P { P { x: o.x + x * c - y * sn, y: o.y + x * sn + y * c } };
    let kind = s.get("kind").as_str().unwrap_or("");
    let is_rect = kind == "rectangular";
    if kind == "circular" && field(s, "diameter") > 0.0 {
        let r = (field(s, "diameter") * M) / 2.0;
        let k_pi = std::f64::consts::PI;
        return Some((0..24).map(|k| at(r * js::cos((k as f64 * k_pi) / 12.0), r * js::sin((k as f64 * k_pi) / 12.0))).collect());
    }
    let (w, h) = if is_rect {
        (field(s, "width") * M, field(s, "height") * M)
    } else if truthy(bounds) {
        ((field(bounds, "maxX") - field(bounds, "minX")) * M, (field(bounds, "maxY") - field(bounds, "minY")) * M)
    } else {
        (0.0, 0.0)
    };
    if !(w > 0.0 && h > 0.0) {
        return None;
    }
    Some(vec![at(-w / 2.0, -h / 2.0), at(w / 2.0, -h / 2.0), at(w / 2.0, h / 2.0), at(-w / 2.0, h / 2.0)])
}

/// building.ts's memberBody: a member's body along `from` → `to`; a profiled one is the box of its profile, drawn
/// see-through. Gives the body's faces (and whether it is the profile's box), or None.
pub fn member_body(from: V3, to: V3, section: &Value, bounds: &Value, turn_by: f64) -> Option<Vec<(Vec<Vec<f64>>, bool)>> {
    let kind = section.get("kind").as_str().unwrap_or("").to_string();
    if truthy(section) && kind == "rectangular" && field(section, "width") > 0.0 && field(section, "height") > 0.0 {
        return Some(vec![(member_box(from, to, field(section, "width") * M, field(section, "height") * M, turn_by), false)]);
    }
    if truthy(section) && kind == "circular" && field(section, "diameter") > 0.0 {
        return Some(vec![(member_cylinder(from, to, field(section, "diameter") * M, 16.0), false)]);
    }
    if truthy(bounds) && field(bounds, "maxX") > field(bounds, "minX") && field(bounds, "maxY") > field(bounds, "minY") {
        let (w, d) = ((field(bounds, "maxX") - field(bounds, "minX")) * M, (field(bounds, "maxY") - field(bounds, "minY")) * M);
        return Some(vec![(member_box(from, to, w, d, turn_by), true)]);
    }
    None
}

/// The operations of this file: 450 alongWall([wall, d]), 451 footprintOnWall([wall, footprint]), 452 wallOutline(wall),
/// 453 openingCentre(opening), 454 lowestCorner(polygon), 455 footprint([corner, dir, n, a, b]), 456 placer([placed, p]),
/// 457 memberBody([from, to, section, bounds, turnBy]), 458 sectionName(section), 459 sectionOutline([section, bounds, o,
/// rotation]), 460 unitAlong([start, end]).
pub fn call(op: u32, input: &Value) -> Result<Value, String> {
    let at = |i: usize| input.at(i);
    Ok(match op {
        450 => {
            let (p, dir) = along_wall(at(0), fnum(at(1)));
            Value::from(Obj::new().set("p", pt_value(p)).set("dir", pt_value(dir)))
        }
        451 => Value::Bool(footprint_on_wall(at(0), at(1))),
        452 => match wall_outline(at(0))? {
            Some(rings) => Value::Arr(rings.into_iter().map(pts_value).collect()),
            None => Value::Null,
        },
        453 => Value::Num(opening_centre(at(0))),
        454 => match lowest_corner(at(0)) {
            Some(q) => pt_value(q),
            None => Value::Null,
        },
        455 => pts_value(footprint(v3_of(at(0)), pt_of(at(1)), pt_of(at(2)), fnum(at(3)), fnum(at(4)))),
        456 => pt_value(placer(at(0), pt_of(at(1)))),
        457 => match member_body(v3_of(at(0)), v3_of(at(1)), at(2), at(3), fnum(at(4))) {
            Some(bodies) => {
                let (faces, box_) = &bodies[0];
                let mut o = Obj::new().set("faces", Value::Arr(faces.iter().cloned().map(Value::Nums).collect()));
                if *box_ {
                    o = o.set("box", true);
                }
                Value::from(o)
            }
            None => Value::Null,
        },
        458 => Value::Str(section_name(at(0))),
        459 => match section_outline(at(0), at(1), pt_of(at(2)), fnum(at(3))) {
            Some(pts) => pts_value(pts),
            None => Value::Null,
        },
        460 => pt_value(unit_along(pt_of(at(0).get("start")), pt_of(at(0).get("end")))),
        461 => walls_probe(input)?,
        462 => walls_from_file_probe(input)?,
        463 => walls_phase_probe(input)?,
        464 => walls_from_file_chain(input, 9, true, true)?,
        466 => crate::slab_edges::probe(input)?,
        _ => return Err(format!("no operation {op}")),
    })
}

// ---- the walls stage of archicadBuilding (building.ts's walls, moved into archicadWalls; operation 461) ----

/// The walls stage's answer: the straight walls, the openings' hosts (a Map by guid, as hosts.set keeps them), and the
/// guids of a hotlinked module's own copies, in order. The bodies go into the objects the caller passed.
pub(crate) struct Stage {
    pub(crate) walls: Vec<Value>,
    pub(crate) hosts: Vec<(Value, Value)>,
    pub(crate) module_copies: Vec<Value>,
}

/// A wall's host, as building.ts's hosts entry without its `along` closure: the storey, category, centre and thickness, and
/// `wall` (its index in walls) or `body` (bodyOf's reference line, or undefined).
fn host_entry(storey: &Value, category: &Value, centre: f64, thickness: f64, extra: (String, Value)) -> Value {
    Value::Obj(Obj::new().set("storey", storey.clone()).set("category", category.clone()).set("centre", centre).set("thickness", thickness).set(extra.0, extra.1).0)
}

/// `{ ...element, extra }`: the element's keys in their order, with each of `extra` set after them.
fn with_keys(element: &Value, extra: Vec<(String, Value)>) -> Value {
    let mut o = match element {
        Value::Obj(e) => Obj(e.clone()),
        _ => Obj::new(),
    };
    for (k, v) in extra {
        o.put(k, v);
    }
    Value::Obj(o.0)
}

/// A property row of length (building.ts's length): the metres as millimetres, rounded.
pub(crate) fn length_row(name: &str, metres: f64) -> Value {
    Value::Obj(Obj::new().set("name", name).set("kind", "length").set("value", round3(metres * M)).0)
}

/// body_value for faces already flat: `xyz` and each face's first index (no final entry), as member_section_flat gives them.
pub(crate) fn body_value_flat(xyz: Vec<f64>, mut starts: Vec<u32>, paint: Value) -> Value {
    starts.push(xyz.len() as u32);
    let mut o = Obj::new().set("xyz", Value::F64s(xyz)).set("starts", Value::U32s(starts));
    if let Value::Obj(entries) = paint {
        for (k, v) in entries {
            o.put(k, v);
        }
    }
    Value::Obj(o.0)
}

/// `{ ...flatFaces(faces), ...paint }` as a body: its faces flat (xyz, starts; no faces gives xyz [] and starts [0]),
/// then the paint's colour and material.
pub(crate) fn body_value(faces: Vec<Vec<f64>>, paint: Value) -> Value {
    let mut xyz: Vec<f64> = Vec::new();
    let mut starts: Vec<u32> = Vec::with_capacity(faces.len() + 1);
    for f in &faces {
        starts.push(xyz.len() as u32);
        xyz.extend_from_slice(f);
    }
    starts.push(xyz.len() as u32);
    let mut o = Obj::new().set("xyz", Value::F64s(xyz)).set("starts", Value::U32s(starts));
    if let Value::Obj(entries) = paint {
        for (k, v) in entries {
            o.put(k, v);
        }
    }
    Value::Obj(o.0)
}

/// levelOf(floor) of the stories' levels (undefined when the floor is not a story, or its level is undefined).
fn level_of(levels: &[(Value, Value)], floor: &Value) -> Option<Value> {
    entries_get(levels, floor).filter(|v| !matches!(v, Value::Undefined)).cloned()
}

/// wallTop(w, levelOf): the top floor's level plus the top offset, less the wall's own floor's level, when both floors are
/// stories; otherwise the bottom offset plus the height.
fn wall_top(w: &Value, levels: &[(Value, Value)]) -> f64 {
    let (top_floor, floor) = (w.get("topFloor"), w.get("floor"));
    if !matches!(top_floor, Value::Null) && !matches!(floor, Value::Null) {
        if let (Some(top), Some(home)) = (level_of(levels, top_floor), level_of(levels, floor)) {
            return (fnum(&top) + field(w, "topOffset")) - fnum(&home);
        }
    }
    field(w, "bottomOffset") + field(w, "height")
}

/// w.surfaces[0]: a wall with no surface hands over (the TypeScript throws on it).
fn first_surface(w: &Value) -> Result<&Value, String> {
    w.get("surfaces").as_arr().and_then(|s| s.first()).ok_or_else(|| rodeo_format::wasm::to_typescript("a wall with no surface"))
}

/// `value === n` for a number n (-0 is 0).
fn is_num(v: &Value, n: f64) -> bool {
    matches!(v, Value::Num(x) if *x == n)
}

/// `Math.abs(t - Math.PI / 2) < 1e-6`: an angle that stands upright.
fn upright(t: f64) -> bool {
    (t - std::f64::consts::FRAC_PI_2).abs() < 1e-6
}

/// bodyOf(w, bottom, vertical): the wall's body, its reference line from its begin (mm, a unit direction) and its object
/// (`object`, the index of its body in the objects); undefined for a curved, polygonal or zero-length wall.
fn body_of(w: &Value, bottom: f64, vertical: bool, object: usize) -> Value {
    let (b, e) = (w.get("begin"), w.get("end"));
    let (bx, by) = (field(b, "x"), field(b, "y"));
    let (ex, ey) = (field(e, "x"), field(e, "y"));
    let len = js::hypot2(ex - bx, ey - by);
    if truthy(w.get("arcAngle")) || truthy(w.get("polygon")) || len == 0.0 || len.is_nan() {
        return Value::Undefined;
    }
    Value::Obj(
        Obj::new()
            .set("object", object as f64)
            .set("start", pt_value(P { x: bx * M, y: by * M }))
            .set("u", pt_value(P { x: (ex - bx) / len, y: (ey - by) / len }))
            .set("bottom", bottom)
            .set("vertical", vertical)
            .0,
    )
}

/// slantedWallSection(w, height): a slanted wall's section across its line (mm: x along its left normal, y up from its
/// foot), each face leaning by its angle; none for a wall of two thicknesses, or with no height.
fn slanted_wall_section(w: &Value, height: f64) -> Option<Vec<P>> {
    let faces = w.get("faces");
    let o = field(faces, "outside") * M;
    let i = field(faces, "insideBegin") * M;
    if !(height > 0.0) || (field(faces, "insideEnd") - field(faces, "insideBegin")).abs() > 1e-6 || (i - o).abs() < 1e-6 {
        return None;
    }
    let inward = js::sign(i - o);
    let lean = |t: f64| (-height / js::tan(t)) * inward;
    let di = lean(if is_num(w.get("profileType"), 2.0) { field(w, "slantBeta") } else { field(w, "slantAlpha") });
    let dout = lean(field(w, "slantAlpha"));
    Some(vec![P { x: o, y: 0.0 }, P { x: i, y: 0.0 }, P { x: i + di, y: height }, P { x: o + dout, y: height }])
}

/// leans(w): a slanted wall whose angles are not both upright.
fn leans(w: &Value) -> bool {
    !is_num(w.get("profileType"), 0.0) && (!upright(field(w, "slantAlpha")) || (is_num(w.get("profileType"), 2.0) && !upright(field(w, "slantBeta"))))
}

/// profileRing: a profile's part's contour as a ring, its arcs drawn, mm: x from the wall's outside face, y up from its foot.
fn profile_ring(c: &Value) -> Vec<P> {
    let points: Vec<P> = arr(c.get("points")).iter().map(|q| P { x: field(q, "x") * M, y: field(q, "y") * M }).collect();
    let arcs: Vec<(f64, f64)> = arr(c.get("arcs")).iter().map(|a| (fnum(a.get("from")), fnum(a.get("angle")))).collect();
    contour_with_arcs(&points, &arcs)
}

/// The room a complex-profile wall's profile takes, metres: up from the wall's foot, and to the left of its reference line.
struct Room {
    bottom: f64,
    top: f64,
    left: f64,
    right: f64,
}

/// profileRoom: often not the wall's own height and thickness (a footing hangs below its wall's foot); None for any other wall.
fn profile_room(w: &Value) -> Option<Room> {
    if w.get("structure").as_str() != Some("profile") || truthy(w.get("polygon")) {
        return None;
    }
    let sign = if truthy(w.get("flipped")) { -1.0 } else { 1.0 };
    let outside = field(w.get("faces"), "outside");
    let mut room = Room { bottom: f64::INFINITY, top: f64::NEG_INFINITY, left: f64::NEG_INFINITY, right: f64::INFINITY };
    for q in arr(w.get("profileParts")).iter().filter_map(|p| arr(p.get("contours")).first()).flat_map(profile_ring) {
        let across = outside + (sign * q.x) / M;
        room.bottom = js::min(room.bottom, q.y / M);
        room.top = js::max(room.top, q.y / M);
        room.left = js::max(room.left, across);
        room.right = js::min(room.right, across);
    }
    if room.top > room.bottom && room.left > room.right {
        Some(room)
    } else {
        None
    }
}

/// wallJoints(jointWalls(…)): how the walls that stand on a story cut each other where they meet, by their place in the walls read (metres).
fn joints_of(setup: &Setup, walls: &[Value], levels: &[(Value, Value)], layers: &[Value]) -> Result<Vec<Joint>, String> {
    let mut groups: Vec<(Value, Value)> = Vec::new();
    for l in layers {
        map_set(&mut groups, l.get("index").clone(), l.get("intersectionGroup").clone());
    }
    let mut list = Vec::with_capacity(walls.len());
    for w in walls {
        let storey = setup.story_of(w.get("floor"), w.get("story"));
        let stands = !matches!(storey, Value::Null);
        let foot = if stands { fnum(&setup.elevation(&storey)?) / M + field(w, "bottomOffset") } else { 0.0 };
        let faces = w.get("faces");
        let (outside, inside) = (field(faces, "outside"), field(faces, "insideBegin"));
        // a complex-profile wall joins others as its profile stands
        let profile = profile_room(w);
        let bottom = foot + profile.as_ref().map_or(0.0, |p| p.bottom);
        let top = foot + profile.as_ref().map_or_else(|| wall_top(w, levels) - field(w, "bottomOffset"), |p| p.top);
        // a curved or free-form wall, one of two thicknesses and a module's own copy take no part; a leaning one stands in
        // the way of others by the furthest it reaches over its height
        let leaning = if leans(w) { slanted_wall_section(w, (top - bottom) * M) } else { None };
        let joins = stands && !truthy(w.get("polygon")) && !truthy(w.get("arcAngle")) && (!leans(w) || leaning.is_some()) && (inside - field(faces, "insideEnd")).abs() < 1e-6;
        let across: Vec<f64> = leaning.as_ref().map_or_else(|| profile.as_ref().map_or_else(|| vec![outside, inside], |p| vec![p.left, p.right]), |s| s.iter().map(|p| p.x / M).collect());
        list.push(JointWall {
            begin: (field(w.get("begin"), "x"), field(w.get("begin"), "y")),
            end: (field(w.get("end"), "x"), field(w.get("end"), "y")),
            left: across.iter().copied().fold(f64::NEG_INFINITY, js::max),
            right: across.iter().copied().fold(f64::INFINITY, js::min),
            bottom,
            top,
            group: if joins { entries_get(&groups, w.get("layer")).filter(|v| !nullish(v)).map_or(0.0, fnum) } else { 0.0 },
            serial: field(w, "serial"),
            leans: leaning.is_some(),
        });
    }
    Ok(wall_joints(&list))
}

/// endsOf(cuts, len): a wall's joints as its model keeps them (mm, up from its foot); none for square ends, and where they
/// would leave nothing between them.
fn ends_of(cuts: &Joint, len: f64) -> Option<Joint> {
    let foot = cuts[0].first().or(cuts[1].first())?.bottom;
    let mm = |list: &[JointCut]| -> Vec<JointCut> {
        list.iter().map(|c| JointCut { bottom: round3((c.bottom - foot) * M), top: round3((c.top - foot) * M), left: round3(c.left * M), right: round3(c.right * M) }).collect()
    };
    let ends = [mm(&cuts[0]), mm(&cuts[1])];
    if ends_fit(len, &ends) {
        Some(ends)
    } else {
        None
    }
}

/// A wall's `ends` as the model holds them.
fn ends_value(ends: &Joint) -> Value {
    let cuts = |list: &[JointCut]| -> Value { Value::Arr(list.iter().map(|c| Obj::new().set("bottom", c.bottom).set("top", c.top).set("left", c.left).set("right", c.right).into()).collect()) };
    Value::Arr(vec![cuts(&ends[0]), cuts(&ends[1])])
}

/// cutSweep: the ends of a wall swept from `from` to `to` cut where other walls meet it, each corner of its faces at an end
/// slid along the wall by how far across it stands between its profile's two sides; an end cut differently at different heights
/// takes the tallest cut.
fn cut_sweep(faces: &mut [Vec<f64>], from: V3, to: V3, w: &Value, ends: &Joint) {
    let len = js::hypot2(to[0] - from[0], to[1] - from[1]);
    let u = ((to[0] - from[0]) / len, (to[1] - from[1]) / len);
    let Some(room) = profile_room(w) else { return };
    let (l, r) = (room.left * M, room.right * M);
    let tallest = |list: &[JointCut]| -> Option<JointCut> { list.iter().copied().reduce(|most, c| if c.top - c.bottom > most.top - most.bottom { c } else { most }) };
    let (begin, end) = (tallest(&ends[0]), tallest(&ends[1]));
    for f in faces {
        let mut i = 0;
        while i + 2 < f.len() {
            let (dx, dy) = (f[i] - from[0], f[i + 1] - from[1]);
            let along = dx * u.0 + dy * u.1;
            let (cut, way) = if along.abs() < 0.01 {
                (begin, 1.0)
            } else if (along - len).abs() < 0.01 {
                (end, -1.0)
            } else {
                (None, 1.0)
            };
            if let Some(cut) = cut {
                let across = dy * u.0 - dx * u.1;
                let slide = (cut.right + ((cut.left - cut.right) * (across - r)) / (l - r)) * way;
                f[i] += u.0 * slide;
                f[i + 1] += u.1 * slide;
            }
            i += 3;
        }
    }
}

/// profileWallBodies(w, bottom, joint): a profile wall's bodies, its profile parts swept along its reference line (round its
/// arc when curved), its ends cut where other walls meet it, each in its building material's colour; none when it has no
/// profile or the profile has no area.
fn profile_wall_bodies(setup: &Setup, w: &Value, surf0: &Value, bottom: f64, joint: &Joint) -> Result<Option<Vec<Value>>, String> {
    let parts = arr(w.get("profileParts"));
    if !parts.iter().any(|p| !arr(p.get("contours")).is_empty()) {
        return Ok(None);
    }
    // x from the outside face (the flipped walls the other way), y up from the wall's foot
    let sign = if truthy(w.get("flipped")) { -1.0 } else { 1.0 };
    let outside = field(w.get("faces"), "outside") * M;
    let from: V3 = [field(w.get("begin"), "x") * M, field(w.get("begin"), "y") * M, bottom];
    let to: V3 = [field(w.get("end"), "x") * M, field(w.get("end"), "y") * M, bottom];
    if js::hypot2(to[0] - from[0], to[1] - from[1]) < 1e-6 {
        return Ok(None);
    }
    let line: Vec<V3> = if truthy(w.get("arcAngle")) { arc_points(from, to, fnum(w.get("arcAngle"))) } else { vec![from, to] };
    let ends = if truthy(w.get("arcAngle")) { None } else { ends_of(joint, js::hypot2(to[0] - from[0], to[1] - from[1])) };
    let mut bodies = Vec::new();
    for part in parts {
        let rings: Vec<Vec<P>> = arr(part.get("contours"))
            .iter()
            .map(|c| {
                let moved: Vec<P> = profile_ring(c).into_iter().map(|q| P { x: outside + sign * q.x, y: q.y }).collect();
                clean_ring(&moved)
            })
            .collect();
        let Some(first) = rings.first().filter(|r| r.len() >= 3) else { continue };
        let no_holes: Vec<Vec<P>> = rings[1..].to_vec();
        let mut faces: Vec<Vec<f64>> = Vec::new();
        for k in 1..line.len() {
            faces.extend(member_section(line[k - 1], line[k], first, &no_holes, 0.0));
        }
        if let Some(ends) = &ends {
            cut_sweep(&mut faces, from, to, w, ends);
        }
        let surface = entries_get(&setup.building_materials, part.get("buildingMaterial")).map_or(Value::Undefined, |b| b.get("surface").clone());
        if !faces.is_empty() {
            let paint = if !matches!(setup.material_of_surface(&surface), Value::Undefined) { setup.paint_of(&surface)? } else { setup.paint_of(surf0.get("index"))? };
            bodies.push(body_value(faces, paint));
        }
    }
    Ok(if bodies.is_empty() { None } else { Some(bodies) })
}

/// The composite's first skin's building material (composites.get(c)?.skins[0]?.buildingMaterial); a composite whose skins
/// are not a list hands over.
fn skin_material(setup: &Setup, composite: &Value) -> Result<Value, String> {
    let Some(c) = entries_get(&setup.composites, composite) else { return Ok(Value::Undefined) };
    let skins = c.get("skins").as_arr().ok_or_else(|| rodeo_format::wasm::to_typescript("a composite with no skin list"))?;
    Ok(skins.first().map_or(Value::Undefined, |s| s.get("buildingMaterial").clone()))
}

/// The walls stage (archicadWalls in ../src/building.ts), step for step: each wall of the construction read is a straight
/// wall (its centreline, thickness and height), or the bodies of its outline, profile or slanted section, added to `objects`.
fn walls_stage(setup: &mut Setup, walls_in: &[Value], levels: &[(Value, Value)], layers: &[Value], objects: &mut Vec<Value>) -> Result<Stage, String> {
    let mut walls: Vec<Value> = Vec::new();
    let mut hosts: Vec<(Value, Value)> = Vec::new();
    let mut module_copies: Vec<Value> = Vec::new();
    let joints = joints_of(setup, walls_in, levels, layers)?;
    for (index, w) in walls_in.iter().enumerate() {
        let guid = w.get("guid").clone();
        let floor = w.get("floor");
        let storey = setup.story_of(floor, w.get("story"));
        if matches!(storey, Value::Null) {
            // a hotlinked module's own copy: not drawn (its placed copies are)
            if truthy(floor) && setup.module_floors.iter().any(|g| key_eq(g, floor)) && !module_copies.iter().any(|g| key_eq(g, &guid)) {
                module_copies.push(guid.clone());
            }
            continue;
        }
        let category = setup.category_of(w.get("layer"))?;
        let bottom_offset = field(w, "bottomOffset");
        let bottom = fnum(&setup.elevation(&storey)?) + bottom_offset * M;
        let height = (wall_top(w, levels) - bottom_offset) * M;
        let structure = w.get("structure");
        let composite = w.get("composite");
        let building_material = w.get("buildingMaterial");
        let surf0 = first_surface(w)?;
        let thickness_m = field(w, "thickness");
        let type_name = setup.type_of(structure, building_material, composite)?;
        let mut props = Obj::new().set(
            "Archicad Wall",
            Value::Arr(vec![
                text_row("Element ID", w.get("id").clone()),
                length_row("Thickness", thickness_m),
                length_row("Height", height / M),
                length_row("Bottom Offset", bottom_offset),
                text_row("Structure", if nullish(structure) { Value::Str(String::new()) } else { structure.clone() }),
            ]),
        );
        if let Value::Obj(entries) = setup.classified(&guid)? {
            for (k, v) in entries {
                props.put(k, v);
            }
        }
        let material = if truthy(surf0.get("overridden")) {
            setup.material_of_surface(surf0.get("index"))
        } else if strict_eq(structure, &Value::Str("basic".to_string())) {
            setup.material_of_building(building_material)
        } else {
            Value::Undefined
        };
        let element = Value::Obj(
            Obj::new()
                .set("storey", storey.clone())
                .set("category", category.clone())
                .set("name", w.get("id").clone())
                .set("type", type_name)
                .set("properties", Value::Obj(props.0))
                .set("material", material)
                .0,
        );

        let faces = w.get("faces");
        let (outside, inside_begin, inside_end) = (field(faces, "outside"), field(faces, "insideBegin"), field(faces, "insideEnd"));
        let centre = ((outside + (inside_begin + inside_end) / 2.0) / 2.0) * M;
        // Math.abs(insideBegin - outside) * M || thickness * M
        let cut = (inside_begin - outside).abs() * M;
        let thickness = if cut != 0.0 && !cut.is_nan() { cut } else { thickness_m * M };
        let host = |extra: (String, Value)| host_entry(&storey, &category, centre, thickness, extra);

        let polygon = w.get("polygon");
        let arc = w.get("arcAngle");
        // a slanted wall whose angles are upright (Vacation Home keeps type 1 at 90° on its SIPS walls) stands as any other
        let slanted = leans(w);
        let plain = !truthy(polygon) && !truthy(arc) && !slanted && (inside_begin - inside_end).abs() < 1e-6 && !strict_eq(structure, &Value::Str("profile".to_string()));
        if plain && height > 0.0 && thickness > 0.0 {
            let (bx, by) = (field(w.get("begin"), "x") * M, field(w.get("begin"), "y") * M);
            let (ex, ey) = (field(w.get("end"), "x") * M, field(w.get("end"), "y") * M);
            let len = js::hypot2(ex - bx, ey - by);
            if len > 0.0 {
                let (nx, ny) = (-(ey - by) / len, (ex - bx) / len);
                let start = pt_value(P { x: bx + nx * centre, y: by + ny * centre });
                let end = pt_value(P { x: ex + nx * centre, y: ey + ny * centre });
                let components = setup.components_of(structure, composite)?;
                let mut keys = vec![
                    ("start".to_string(), start),
                    ("end".to_string(), end),
                    ("thickness".to_string(), Value::Num(round3(thickness))),
                    ("bottom".to_string(), Value::Num(round3(bottom))),
                    ("height".to_string(), Value::Num(round3(height))),
                    ("components".to_string(), components),
                ];
                if let Some(ends) = ends_of(&joints[index], len) {
                    keys.push(("ends".to_string(), ends_value(&ends)));
                }
                walls.push(with_keys(&element, keys));
                map_set(&mut hosts, guid.clone(), host(("wall".to_string(), Value::Num((walls.len() - 1) as f64))));
                continue;
            }
        }
        // a complex-profile wall: its own profile swept along its reference line
        let swept = if strict_eq(structure, &Value::Str("profile".to_string())) && !truthy(polygon) { profile_wall_bodies(&*setup, w, surf0, bottom, &joints[index])? } else { None };
        if let Some(bodies) = swept {
            objects.push(with_keys(&element, vec![("bodies".to_string(), Value::Arr(bodies))]));
            setup.made_as(&guid, objects.len() - 1);
            let body = body_of(w, bottom, !slanted, objects.len() - 1);
            map_set(&mut hosts, guid.clone(), host(("body".to_string(), body)));
            continue;
        }
        // a wall of no thickness that keeps no outline either has nothing to stand: counted, not made
        if is_num(w.get("thickness"), 0.0) && is_num(w.get("endThickness"), 0.0) && !truthy(polygon) && !truthy(w.get("footprint")) {
            setup.skip("walls of no thickness", 1.0);
            continue;
        }
        // any other wall: its outline standing from its foot to its top; a cached outline that has drifted off the wall is rebuilt
        let footprint = w.get("footprint");
        let outline: Option<Vec<Vec<P>>> = if truthy(polygon) {
            Some(building_draft::rings(polygon))
        } else if truthy(footprint) && footprint_on_wall(w, footprint) {
            Some(building_draft::rings(footprint))
        } else {
            wall_outline(w)?
        };
        let outline = match outline {
            Some(o) if !o.is_empty() && !(height <= 0.0) => o,
            _ => {
                setup.skip("walls with no outline", 1.0);
                continue;
            }
        };
        // a slanted wall: its section (foot from its outside face to its inside one, each face leaning) along its line
        let leaning: Option<Vec<P>> = if slanted && !truthy(polygon) { slanted_wall_section(w, height) } else { None };
        let note = if truthy(polygon) {
            "polygonal walls are bodies, not walls"
        } else if truthy(arc) && leaning.is_none() {
            "curved walls are bodies, not walls"
        } else if slanted && leaning.is_none() {
            "slanted walls stand upright"
        } else if slanted {
            "slanted walls are bodies, not walls"
        } else if strict_eq(structure, &Value::Str("profile".to_string())) {
            "profiled walls are their outline's height"
        } else {
            "walls of two thicknesses are bodies, not walls"
        };
        setup.approx(note);
        // a side's own surface where it overrides; else its building material's (a composite's first skin's)
        let side_material = if strict_eq(structure, &Value::Str("composite".to_string())) { skin_material(&*setup, composite)? } else { building_material.clone() };
        let side_key = if nullish(&side_material) { Value::Num(-1.0) } else { side_material.clone() };
        let bm_surface = entries_get(&setup.building_materials, &side_key).map_or(Value::Undefined, |b| b.get("surface").clone());
        let side_surface = if truthy(surf0.get("overridden")) {
            surf0.get("index").clone()
        } else if !matches!(setup.material_of_surface(&bm_surface), Value::Undefined) {
            bm_surface
        } else {
            surf0.get("index").clone()
        };
        let line: Vec<V3> = vec![[field(w.get("begin"), "x") * M, field(w.get("begin"), "y") * M, bottom], [field(w.get("end"), "x") * M, field(w.get("end"), "y") * M, bottom]];
        let along: Vec<V3> = match &leaning {
            Some(_) if truthy(arc) => arc_points(line[0], line[1], fnum(arc)),
            Some(_) => line.clone(),
            None => Vec::new(),
        };
        let faces_out: Vec<Vec<f64>> = match &leaning {
            Some(section) => {
                let no_holes: Vec<Vec<P>> = Vec::new();
                let mut out = Vec::new();
                for k in 1..along.len() {
                    out.extend(member_section(along[k - 1], along[k], section, &no_holes, 0.0));
                }
                out
            }
            None => flat_prism(&outline[0], &outline[1..], bottom, bottom + height),
        };
        let paint = setup.paint_of(&side_surface)?;
        objects.push(with_keys(&element, vec![("bodies".to_string(), Value::Arr(vec![body_value(faces_out, paint)]))]));
        setup.made_as(&guid, objects.len() - 1);
        let body = body_of(w, bottom, !slanted, objects.len() - 1);
        map_set(&mut hosts, guid.clone(), host(("body".to_string(), body)));
    }
    Ok(Stage { walls, hosts, module_copies })
}

/// The walls stage's probe (operation 461): the setup's input (attributes, penColours, penIndexes, classifications,
/// properties) and the construction read's `walls`; returns walls, objects, hosts (a Map by guid), moduleCopyWalls and the
/// setup state the stage leaves (categories, skipped, approximated, lineCounts, symbolBudget).
fn walls_probe(input: &Value) -> Result<Value, String> {
    walls_run(input, arr(input.get("walls")))
}

/// The file probe (operation 462): the input's `file` bytes read by the crate's own readers (objects, attributes,
/// classifications, properties, construction), then the walls stage on those walls with the same setup as operation 461, the
/// stages after the walls and the frame stages, and then archicadObjects (the doors and windows, the skylights, the placed
/// objects and the tail) to its return. Its input's `penColours` is the drawing's pen colours, as the TypeScript passes them.
fn walls_from_file_probe(input: &Value) -> Result<Value, String> {
    walls_from_file_chain(input, 9, false, false)
}

/// The file probe cut short (operation 463, for the phase timing in archicadBuildingPhasesWasm.check.ts): the same calls as
/// operation 462 in the same order, stopping after stage `stop`, each answering a count of what it built (nodes of the
/// Values, the walls and bodies made), so the copy out is not timed with the stage. The stops: 0 the file's bytes in;
/// 1 objectsInFile; 2 the Objects and read_attributes; 3 the classifications and properties; 4 read_construction;
/// 5 construction_value; 6 Setup::new; 7 the walls stage; 8 the frame stages' answer (the stages after the walls and the
/// beams, stairs and curtain walls); 17 the stages after the walls, 18 the structure and library parts read, 19 the beams and
/// columns; 10 to 16 archicadObjects cut after its own steps (curtain walls, arch read, host read and RunOf, doors and windows,
/// skylights, drafting, placed objects); 9 the whole of operation 462's answer (archicadObjects too, Value, copied out).
fn walls_phase_probe(input: &Value) -> Result<Value, String> {
    let stop = input.get("stop").as_f64().unwrap_or(9.0) as u32;
    walls_from_file_chain(input, stop, false, false)
}

/// Moves the field `key` out of an object, leaving undefined in its place (undefined when there is none): the caller takes
/// what it no longer reads, without a copy.
fn take_field(v: &mut Value, key: &str) -> Value {
    if let Value::Obj(fields) = v {
        if let Some(i) = fields.iter().position(|(k, _)| k.as_str() == key) {
            return std::mem::replace(&mut fields[i].1, Value::Undefined);
        }
    }
    Value::Undefined
}

/// The field `key` of an object, to change in place (None when there is none).
fn field_mut<'v>(v: &'v mut Value, key: &str) -> Option<&'v mut Value> {
    match v {
        Value::Obj(fields) => fields.iter_mut().find(|(k, _)| k.as_str() == key).map(|(_, x)| x),
        _ => None,
    }
}

/// Each item's drawing order (`order`: [level, sequence] or null) taken out of it, as three numbers an item: 1 and the order,
/// or 0, 0, 0 for none (operation 464: the TypeScript gives each item its order beside it, setDrawOrder, with no copy of it).
fn orders_apart(items: &mut [Value]) -> Value {
    let mut out = Vec::with_capacity(items.len() * 3);
    for it in items.iter_mut() {
        let order = match it {
            Value::Obj(fields) => match fields.iter().position(|(k, _)| k.as_str() == "order") {
                Some(i) => fields.remove(i).1,
                None => Value::Null,
            },
            _ => Value::Null,
        };
        match order {
            Value::Arr(pair) if pair.len() == 2 => out.extend([1.0, fnum(&pair[0]), fnum(&pair[1])]),
            _ => out.extend([0.0, 0.0, 0.0]),
        }
    }
    Value::F64s(out)
}

/// Counts the nodes of a Value (an object's and array's entries and the typed arrays' elements), for the phase probe.
fn nodes(v: &Value) -> f64 {
    match v {
        Value::Arr(a) => 1.0 + a.iter().map(nodes).sum::<f64>(),
        Value::Obj(o) => 1.0 + o.iter().map(|(_, x)| nodes(x)).sum::<f64>(),
        Value::Map(m) => 1.0 + m.iter().map(|(k, x)| nodes(k) + nodes(x)).sum::<f64>(),
        Value::Nums(n) => n.len() as f64,
        Value::F64s(n) => n.len() as f64,
        Value::F32s(n) => n.len() as f64,
        Value::U16s(n) => n.len() as f64,
        Value::U32s(n) => n.len() as f64,
        Value::I32s(n) => n.len() as f64,
        Value::Bytes(n) => n.len() as f64,
        _ => 1.0,
    }
}

/// The chain of operation 462 cut after stage `stop`; `drafting` adds the drafting's loops after its objects (operation 350);
/// `whole` (operation 464, archicadBuilding's model: buildingRoute.ts) adds what the model takes besides: the storeys, the
/// openings and the five reads' problems (attributes, construction, structure, drafting, library parts, in that order).
pub(crate) fn walls_from_file_chain(input: &Value, stop: u32, drafting: bool, whole: bool) -> Result<Value, String> {
    let file = input.get("file").as_bytes().ok_or("the file is not bytes")?;
    if stop == 0 {
        return Ok(Value::Num(file.len() as f64));
    }
    // the classes to gather: the TypeScript's readArchicad set, as its readObjects takes it (every class when none is sent)
    let wanted = objects_wanted_of(input.get("wanted"));
    let gathered = objects_in_file(file, wanted.as_ref())?;
    walls_from_gathered(input, gathered, stop, drafting, whole, None)
}

/// Operation 464 (the whole model) with its input owned: the file's bytes are taken out of the input and dropped once the
/// classes are gathered (the gathered objects are copies of them), so the stages after the gather do not hold them too.
pub(crate) fn whole_from_file(mut input: Value) -> Result<Value, String> {
    // a run left waiting for its pictures (the caller never sent them) is let go here, as rvt's op 70 lets its waiting run go
    if PICTURE_WAIT.with(|w| w.borrow_mut().take()).is_some() {
        rodeo_format::wasm::release(1);
    }
    let file = take_field(&mut input, "file");
    let wanted = objects_wanted_of(input.get("wanted"));
    let gathered = objects_in_file_streamed(file.as_bytes().ok_or("the file is not bytes")?, wanted.as_ref())?;
    drop(file);
    walls_from_gathered(&input, gathered, 9, true, true, None)
}

/// The packed library and its read, before the scans of walls_from_gathered (operation 464 without pictures): the content class is
/// released once the packed library has its copies (`owned`), and the read records the scans' link facts (Objects::note_decoded).
fn read_library_early(gathered: &mut Gathered) -> Result<(crate::libparts::PackedLibrary, Value, crate::libparts_read::PartTable), String> {
    let packed = crate::libparts::packed_library(&Objects::from_gathered(gathered));
    gathered.free_class(&crate::objects::parse_guid(crate::libparts::CLS_CONTENT));
    let objects = Objects::from_gathered(gathered);
    let (lib_parts, table) = read_lib_parts_with(&objects, &packed.links)?;
    Ok((packed, lib_parts, table))
}

/// What operation 464 makes from the gathered classes before it releases the content class, for operation 465: the packed library
/// (its links and owned files) and the classifications, which read every gathered object (so they are read before the release).
pub(crate) struct Pending {
    packed: crate::libparts::PackedLibrary,
    classifications: Value,
}

thread_local! {
    /// The whole-file run operation 464 began and left waiting for its pictures (`pictureFiles`): its input without the file, and
    /// the classes it gathered. Operation 465 finishes it.
    static PICTURE_WAIT: std::cell::RefCell<Option<(Value, Gathered, Pending)>> = const { std::cell::RefCell::new(None) };
}

/// Operation 465: the decoded pictures (`imageFills`, `textureImages`) in, and the run operation 464 left waiting for its pictures
/// finished: the model, from the classes gathered by that call (the file is not read again).
pub(crate) fn finish_pictures(mut input: Value) -> Result<Value, String> {
    let Some((mut held, gathered, pending)) = PICTURE_WAIT.with(|w| w.borrow_mut().take()) else {
        return Err(rodeo_format::wasm::to_typescript("no whole-file run waits for its pictures"));
    };
    rodeo_format::wasm::release(1);
    if matches!(input.get("textureImages"), Value::Undefined) {
        return Err(rodeo_format::wasm::to_typescript("the pictures were not sent"));
    }
    if let Value::Obj(entries) = &mut held {
        let mut o = Obj(std::mem::take(entries));
        // moved, not cloned: the decoded pictures are the bulk of this input, and it is held until the model is made
        o.put("imageFills", take_field(&mut input, "imageFills"));
        o.put("textureImages", take_field(&mut input, "textureImages"));
        *entries = o.0;
    }
    walls_from_gathered(&held, gathered, 9, true, true, Some(pending))
}

/// The whole model's keys (walls_from_gathered's answer when `whole`), in its order.
static WHOLE_KEYS: [&str; 12] = ["walls", "objects", "slabs", "drawing", "state", "drafting", "storeys", "openings", "problems", "drawingOrders", "viewOrders", "lights"];

/// The chain after the classes are gathered (`stop` 1 answers their count).
fn walls_from_gathered(input: &Value, mut gathered: Gathered, stop: u32, drafting: bool, whole: bool, pending: Option<Pending>) -> Result<Value, String> {
    let (packed, pre_classifications) = match pending {
        Some(p) => (Some(p.packed), Some(p.classifications)),
        None => (None, None),
    };
    // the link facts are recorded only when a classification scan reads them after the library read (not a picture run's second half)
    gathered.record_facts = pre_classifications.is_none();
    if stop == 1 {
        return Ok(Value::Num(gathered.classes.iter().map(|(_, list)| list.len() as f64).sum()));
    }
    let objects = Objects::from_gathered(&gathered);
    let mut attributes = read_attributes(&objects)?;
    // made-up surfaces for the drafting probe (operation 350 only, for the check's textured cases): the input's `surfaces` replace the
    // file's, in the setup and the drafting alike (a Value::Arr; the file's read is kept otherwise)
    if drafting {
        if let (Value::Arr(_), Value::Obj(entries)) = (input.get("surfaces"), &mut attributes) {
            let mut o = Obj(std::mem::take(entries));
            o.put("surfaces", input.get("surfaces").clone());
            *entries = o.0;
        }
    }
    // what the project's renovation filter hides goes on a hidden layer of its own (renovation.ts), in each read below
    let renovation = read_renovation(&objects, &attributes).map(std::rc::Rc::new);
    add_layers(&mut attributes, renovation.as_deref());
    if stop == 2 {
        return Ok(Value::Num(nodes(&attributes)));
    }
    // a caller that decodes pictures (`pictures`, operation 464 in a browser) gets the library's picture files that the image fills
    // and the surface textures name, before the model is made: it decodes them (archicadPictures.ts) and calls again with the
    // decoded pictures (`imageFills`, `textureImages`), which makes the model with them (the drafting below)
    if whole && truthy(input.get("pictures")) && matches!(input.get("textureImages"), Value::Undefined) {
        let files = library_picture_files(&objects, &attributes)?;
        if !files.is_empty() {
            // the run is kept, as the gathered classes and the input without the file: operation 465 finishes it with the decoded
            // pictures, so the file is not read again (rodeo_held counts the waiting run, as rvt's op 70 does)
            // the packed library is read here and the content class freed before the call returns: operation 465's input is then
            // taken into memory that holds no more than the other classes and the library's copies (format's call reserves four
            // times its input before it parses it, and the reserve grows the memory when the content class is still held)
            let classifications = read_classifications_value(&objects)?;
            let packed = crate::libparts::packed_library(&objects);
            drop(objects);
            gathered.free_class(&crate::objects::parse_guid(crate::libparts::CLS_CONTENT));
            gathered.compact();
            PICTURE_WAIT.with(|w| *w.borrow_mut() = Some((input.clone(), gathered, Pending { packed, classifications })));
            rodeo_format::wasm::hold(1);
            return Ok(Value::Obj(Obj::new().set("pictureFiles", Value::Arr(files)).0));
        }
    }
    // the pens' colours: the caller's palette when it sends them (`penColours`, one per model pen, or `palette`, the drawing's
    // colours as [index, r, g, b, …] for each pen's nearest: model.ts's paletteOf), else the check palette (SETUP_PALETTE)
    let pen_colours = match (input.get("penColours"), input.get("palette")) {
        (Value::Undefined, Value::Undefined) => Value::Nums(
            arr(attributes.get("pens").get("modelPens"))
                .iter()
                .map(|p| {
                    let c = p.get("color");
                    (js::round(fnum(c.get("r"))) * 3.0 + js::round(fnum(c.get("g"))) * 5.0 + js::round(fnum(c.get("b"))) * 7.0) % 256.0
                })
                .collect(),
        ),
        (Value::Undefined, palette) => {
            let table = palette.nums().unwrap_or_default();
            Value::Nums(arr(attributes.get("pens").get("modelPens")).iter().map(|p| nearest_colour(&table, p.get("color"))).collect())
        }
        (given, _) => given.clone(),
    };
    // the library read comes before the scans (each stored object decoded once): its decode of each parameter list records the link
    // facts the classification scan reads (Objects::note_decoded), so that scan decodes only the stored objects no list read. A picture
    // run (`packed`) read its library before it waited, and reads it after the stages, as before.
    drop(objects);
    let early_lib = match &packed {
        Some(_) => None,
        None => Some(read_library_early(&mut gathered)?),
    };
    let objects = Objects::from_gathered(&gathered);
    let classifications = match pre_classifications {
        Some(c) => c,
        None => read_classifications_value(&objects)?,
    };
    // the facts are read: the scan's record is released (the stages after hold the gathered classes on)
    objects.release_facts();
    let properties = read_properties_value(&objects)?;
    // the attribute classes have no reader after the attributes, classifications (which scan every object's links) and properties
    // are read: their payload is released now, and the objects are gathered again for the stages after
    drop(objects);
    for cls in crate::attributes::ATTRIBUTE_CLASSES {
        gathered.free_class(&crate::objects::parse_guid(cls));
    }
    let objects = Objects::from_gathered(&gathered);
    // archicadBuilding's Solid Element Operations (solidOperations.ts, read as decodeArchicad reads them): the whole model only
    let mut solid_read: Option<SolidOperations> = if whole { Some(read_solid_operations(&objects)?) } else { None };
    if stop == 3 {
        return Ok(Value::Num(nodes(&classifications) + nodes(&properties)));
    }
    let construction = read_construction(&objects);
    if let Some(r) = &mut solid_read {
        r.crops = construction.walls.iter().any(|w| !w.crops.is_empty());
    }
    if stop == 4 {
        let c = &construction;
        let n = c.walls.len() + c.slabs.len() + c.roofs.len() + c.meshes.len() + c.morphs.len() + c.shells.len() + c.openings.len();
        return Ok(Value::Num(n as f64));
    }
    let mut construction = construction_value(&construction);
    put_on_layers(&mut construction, renovation.as_deref());
    if stop == 5 {
        return Ok(Value::Num(nodes(&construction)));
    }
    let mut setup_input = Value::Obj(
        Obj::new()
            .set("attributes", attributes)
            .set("penColours", pen_colours)
            .set("penIndexes", Value::Arr(Vec::new()))
            .set("classifications", classifications)
            .set("properties", properties)
            .0,
    );
    let mut setup = Setup::new(&setup_input)?;
    setup.renovation = renovation.clone();
    if stop == 6 {
        return Ok(Value::Num(nodes(&setup.state())));
    }
    let walls = arr(construction.get("walls"));
    let (mut stage, mut objects_out) = walls_stage_of(&mut setup, setup_input.get("attributes"), walls)?;
    if stop == 7 {
        return Ok(Value::Num((stage.walls.len() + objects_out.len() + stage.hosts.len()) as f64));
    }
    // a hotlinked module's openings are left out, by the databases the drafting read gives (archicadOpenings)
    let pre_drafting = drafting_for_openings(&objects, &construction, renovation.as_deref());
    let mut after = stages_after_walls(&mut setup, &construction, &databases_of(pre_drafting.as_ref()), &mut stage.walls, &stage.hosts, &mut objects_out)?;
    if stop == 17 {
        return Ok(walls_answer(&setup, stage, objects_out, Some(after)));
    }
    let mut structure = read_structure(&objects)?;
    put_on_layers(&mut structure, renovation.as_deref());
    // the packed library: read here, unless the picture call read it (then the content class is already released). The content
    // class is not read again: its library copies (`owned`) and the links the library read takes are all the later stages have
    let (packed, mut lib_parts, table) = match early_lib {
        Some(read) => read,
        None => {
            let p = packed.expect("a picture run keeps its packed library");
            let (lib_parts, table) = read_lib_parts_with(&objects, &p.links)?;
            (p, lib_parts, table)
        }
    };
    put_on_layers(&mut lib_parts, renovation.as_deref());
    // the embedded library's items are read by the library read alone (read_lib_parts_with and read_library_files): released here
    drop(objects);
    gathered.free_class(&crate::objects::parse_guid(crate::libparts::CLS_EMBEDDED));
    // the three parameter-list classes are read by the library read alone (libparts_read's Reader), so their payload is released
    // here too: no later stage reads them (grep CLS_USER_PARAMS etc.), and their Values live on in the PartTable. The other
    // library classes go with them: the library read's doors, windows, skylights, symbols, lamps and references (libparts_read), and
    // the headers, folders and symbol headers that packed_library read before it (no stage after reads any of these classes).
    for cls in [
        crate::libparts::CLS_USER_PARAMS,
        crate::libparts::CLS_CURRENT_PARAMS,
        crate::libparts::CLS_PROGRAM_PARAMS,
        crate::libparts::CLS_SYMB,
        crate::libparts::CLS_LIGHT,
        crate::libparts::CLS_DOOR,
        crate::libparts::CLS_WINDOW,
        crate::libparts::CLS_SKYLIGHT,
        crate::libparts::CLS_REFERENCE,
        crate::libparts::CLS_REFERENCE21,
        crate::libparts::CLS_PERSISTENT,
        crate::libparts::CLS_FOLDER,
        crate::libparts::CLS_HEADER,
        crate::libparts::CLS_SYMBOL_HEADER,
    ] {
        gathered.free_class(&crate::objects::parse_guid(cls));
    }
    // the freed classes' chunks are given back: the kept classes' bytes are copied into one exact-sized buffer
    gathered.compact();
    let objects = Objects::from_gathered(&gathered);
    let library = packed.owned;
    if stop == 18 {
        return Ok(walls_answer(&setup, stage, objects_out, Some(after)));
    }
    // the frame stages read the structure as readArchicad post-processes it (flights, walks, railing nodes, attached nodes)
    let frame_structure = crate::host_read::frame_structure_of(setup_input.get("attributes"), &construction, &structure, &lib_parts);
    // frame_stages, its two stages apart (the beams and columns, then the stairs and railings): the same calls in the same order
    let profiles = setup_input.get("attributes").get("profiles");
    beams_columns_stage(&mut setup, &frame_structure, profiles, &mut objects_out, &mut after.drawing)?;
    if stop == 19 {
        return Ok(walls_answer(&setup, stage, objects_out, Some(after)));
    }
    let stairs_drawn = stairs_railings_stage(&mut setup, &frame_structure, &mut after.drawing)?;
    if stop == 8 {
        return Ok(walls_answer(&setup, stage, objects_out, Some(after)));
    }
    // archicadObjects after the frame stages: the doors and windows, the skylights, the placed objects and the tail. Stops
    // 10 to 16 cut it after its own steps (building_doors.rs objects_stages), 9 runs it all.
    // the attributes move into the objects' read (setup_input is not read again): no copy of the whole attributes tree; the
    // drafting (probe 350) reads them from the objects' read, with the walls and slabs (DraftingIn)
    let attributes = take_field(&mut setup_input, "attributes");
    let drafting_in = if drafting { Some(DraftingIn { input, packed: whole }) } else { None };
    // the whole model's answer written as it is made (value.rs's Writer, the same bytes as to_bytes of the Value it was): its
    // walls now, then its objects as the stages make them, each dropped once written (the placed objects are most of the
    // answer, which as Values took about five times its bytes), then the rest in WHOLE_KEYS's order
    // `valueAnswer` (checks only: archicadWholeBytesWasm.check.ts) builds the same model as one Value instead, encoded by lib.rs's
    // call through to_bytes, so the Writer's bytes can be compared with to_bytes's on a real model (the input is held for 465 too)
    // with solid operations the objects are kept (the operation changes them by index), so the whole model is answered as Values
    let no_solids = solid_read.as_ref().map_or(true, |r| r.cuts_nothing());
    let mut streamed = if whole && !truthy(input.get("valueAnswer")) && no_solids {
        let mut w = rodeo_format::value::Writer::with_capacity(1 << 20);
        w.obj_static(&WHOLE_KEYS);
        w.arr(stage.walls.len());
        // flat, as every answer leaves the module (lib.rs's call, flat::bodies): a copy, as the stages still read the walls
        for x in &stage.walls {
            w.value(&crate::flat::bodies(x.clone()));
        }
        let open = w.arr_open();
        Some((Streamed { w, count: 0, materials: Vec::new() }, open))
    } else {
        None
    };
    let solid_ops: Option<&SolidOperations> = if whole { solid_read.as_ref() } else { None };
    let out = objects_stages(
        &mut setup,
        &objects,
        ObjectsInput { attributes, construction, structure, lib_parts, table, library, made: None },
        &mut stage,
        &mut after.slabs,
        &after.slab_at,
        ObjectsFlags { skylights: true, placed: true, tail: true, drafting: pre_drafting },
        stairs_drawn,
        &mut objects_out,
        &mut after.drawing,
        stop,
        drafting_in,
        solid_ops,
        streamed.as_mut().map(|(s, _)| s),
    )?;
    let mut problems = out.problems;
    // the lamps made into lights (building.ts's lampLight), kept on the model's own key
    let lights_out: Vec<Value> = out.placed.as_ref().map(|p| p.lights.clone()).unwrap_or_default();
    let drafted = out.drafted;
    // archicadBuilding's notes take the solid operations' problems as a sixth read (buildingRoute.ts's problemsByRead)
    if let Some(r) = &solid_read {
        if let Value::Arr(items) = &mut problems {
            items.push(Value::Obj(if r.problems > 0 { Obj::new().set("solid element operations", r.problems as f64).0 } else { Vec::new() }));
        }
    }
    if whole {
        // the model's parts only: the openings' hosts, the module copies' walls and the slabs by guid stay here; the drafting's
        // items come without their drawing order, which comes apart as numbers (orders_apart)
        let Some(mut d) = drafted else { return Err("no drafting".to_string()) };
        let drawing_orders = match field_mut(&mut d, "drawing") {
            Some(Value::Arr(items)) => orders_apart(items),
            _ => Value::F64s(Vec::new()),
        };
        let mut view_orders = Vec::new();
        if let Some(Value::Arr(views)) = field_mut(&mut d, "views") {
            for v in views.iter_mut() {
                view_orders.push(match field_mut(v, "items") {
                    Some(Value::Arr(items)) => orders_apart(items),
                    _ => Value::F64s(Vec::new()),
                });
            }
        }
        let Some((mut s, open)) = streamed else {
            // the Value form (`valueAnswer`): the same parts in WHOLE_KEYS's order, the objects in the order the Writer takes them
            return Ok(Value::Obj(
                Obj::new()
                    .set("walls", Value::Arr(stage.walls))
                    .set("objects", Value::Arr(objects_out))
                    .set("slabs", Value::Arr(after.slabs))
                    .set("drawing", Value::Arr(after.drawing))
                    .set("state", setup.state())
                    .set("drafting", d)
                    .set("storeys", Value::Arr(setup.storeys.clone()))
                    .set("openings", Value::Arr(out.openings))
                    .set("problems", problems)
                    .set("drawingOrders", drawing_orders)
                    .set("viewOrders", Value::Arr(view_orders))
                    .set("lights", Value::Arr(lights_out))
                    .0,
            ));
        };
        drop(stage);
        for v in objects_out.drain(..) {
            s.put(v);
        }
        let mut w = s.w;
        w.arr_close(open, s.count);
        // each part flat (flat::bodies, as lib.rs's call leaves every answer) and dropped once written
        let one = |w: &mut rodeo_format::value::Writer, v: Value| w.value(&crate::flat::bodies(v));
        let list = |w: &mut rodeo_format::value::Writer, items: Vec<Value>| {
            w.arr(items.len());
            for x in items {
                one(w, x);
            }
        };
        list(&mut w, after.slabs);
        list(&mut w, after.drawing);
        one(&mut w, setup.state());
        one(&mut w, d);
        list(&mut w, setup.storeys.clone());
        list(&mut w, out.openings);
        one(&mut w, problems);
        one(&mut w, drawing_orders);
        list(&mut w, view_orders);
        list(&mut w, lights_out);
        return Ok(rodeo_format::wasm::encoded(w.finish()));
    }
    let answer = walls_answer(&setup, stage, objects_out, Some(after));
    Ok(match (drafted, answer) {
        (Some(d), Value::Obj(entries)) => Value::Obj(Obj(entries).set("drafting", d).0),
        (_, answer) => answer,
    })
}

/// paletteOf (model.ts): the index of the palette colour nearest `c` by the square of the distance, the first of equals (the
/// palette as [index, r, g, b, …]; 0 when it is empty).
pub(crate) fn nearest_colour(table: &[f64], c: &Value) -> f64 {
    nearest_rgb(table, [fnum(c.get("r")), fnum(c.get("g")), fnum(c.get("b"))])
}

/// nearest_colour of a colour's channels.
pub(crate) fn nearest_rgb(table: &[f64], [r, g, b]: [f64; 3]) -> f64 {
    let mut d = f64::INFINITY;
    let mut best = 0.0;
    for p in table.chunks_exact(4) {
        let e = (p[1] - r).powi(2) + (p[2] - g).powi(2) + (p[3] - b).powi(2);
        if e < d {
            d = e;
            best = p[0];
        }
    }
    best
}

/// The picture files of the file's packed library that its image fills and surface textures name (imageColors.ts's libraryImages: the
/// first file of each imageFileKey whose MIME type is an image's, in the library's order), each as `{ key, mime, bytes, fill, texture }`
/// with `fill` and `texture` saying which of the two names it. Only when the library's content was gathered (readArchicad's `library`).
/// A picture whose name or MIME type is not well-formed UTF-16 is the TypeScript's (an error here).
fn library_picture_files(objects: &Objects, attributes: &Value) -> Result<Vec<Value>, String> {
    if objects.get(crate::libparts::CLS_CONTENT).is_empty() && objects.streamed().is_empty() {
        return Ok(Vec::new());
    }
    let mut fills: HashSet<String> = HashSet::new();
    for f in arr(attributes.get("fills")) {
        if f.get("kind").as_str() == Some("image") {
            if let Some(name) = f.get("image").as_str() {
                if !name.is_empty() {
                    fills.insert(crate::image_colors::image_file_key(name)?);
                }
            }
        }
    }
    let mut textures: HashSet<String> = HashSet::new();
    // those a surface shows cut out by their alpha (imageColors.ts's ALPHA_CUTS)
    let mut cut_out: HashSet<String> = HashSet::new();
    for s in arr(attributes.get("surfaces")) {
        if let Some(name) = s.get("texture").get("name").as_str() {
            if !name.is_empty() {
                let key = crate::image_colors::image_file_key(name)?;
                if js::to_int32(fnum(s.get("texture").get("flags"))) & 9 == 9 {
                    cut_out.insert(key.clone());
                }
                textures.insert(key);
            }
        }
    }
    let mut out: Vec<Value> = Vec::new();
    if fills.is_empty() && textures.is_empty() {
        return Ok(out);
    }
    let mut seen: HashSet<String> = HashSet::new();
    for f in crate::libparts::read_library_files(objects).0 {
        let Ok(mime) = String::from_utf16(&f.mime) else {
            return Err(rodeo_format::wasm::to_typescript("a library file's MIME type that is not well-formed"));
        };
        if !mime.starts_with("image/") {
            continue;
        }
        let Ok(name) = String::from_utf16(&f.file_name) else {
            return Err(rodeo_format::wasm::to_typescript("a library picture's name that is not well-formed"));
        };
        let key = crate::image_colors::image_file_key(&name)?;
        let (fill, texture) = (fills.contains(&key), textures.contains(&key));
        if (!fill && !texture) || !seen.insert(key.clone()) {
            continue;
        }
        let cut = cut_out.contains(&key);
        let mut file = Obj::new().set("key", Value::Str(key)).set("mime", Value::Str(mime)).set("bytes", Value::Bytes(f.bytes.to_vec())).set("fill", Value::Bool(fill)).set("texture", Value::Bool(texture));
        if cut {
            file = file.set("cutOut", Value::Bool(true));
        }
        out.push(Value::Obj(file.0));
    }
    Ok(out)
}

/// The chain probe (operation 470): the walls stage and every stage after it (slabs, openings, roofs, meshes, morphs), on the
/// setup's input (attributes, penColours, classifications, properties) and the construction read's values (`construction`:
/// walls, slabs, roofs, meshes, morphs, openings), with the drafting's databases (a Map) for the openings' hotlinked modules.
pub fn chain_probe(input: &Value) -> Result<Value, String> {
    let construction = input.get("construction");
    let setup_input = Value::Obj(
        Obj::new()
            .set("attributes", input.get("attributes").clone())
            .set("penColours", input.get("penColours").clone())
            .set("penIndexes", Value::Arr(Vec::new()))
            .set("classifications", input.get("classifications").clone())
            .set("properties", input.get("properties").clone())
            .0,
    );
    let mut setup = Setup::new(&setup_input)?;
    let (mut stage, mut objects) = walls_stage_of(&mut setup, setup_input.get("attributes"), arr(construction.get("walls")))?;
    let databases: Vec<(Value, Value)> = match input.get("databases") {
        Value::Map(entries) => entries.clone(),
        _ => Vec::new(),
    };
    let mut after = stages_after_walls(&mut setup, construction, &databases, &mut stage.walls, &stage.hosts, &mut objects)?;
    // the frame stages on the structure the input sends (the file path reads it itself), when it sends one
    if !matches!(input.get("structure"), Value::Undefined) {
        frame_stages(&mut setup, input.get("structure"), setup_input.get("attributes").get("profiles"), &mut objects, &mut after.drawing)?;
        curtain_walls_probe(&mut setup, input.get("structure"), arr(input.get("ownParts")), &mut objects)?;
    }
    Ok(walls_answer(&setup, stage, objects, Some(after)))
}

fn walls_run(input: &Value, walls: &[Value]) -> Result<Value, String> {
    let mut setup = Setup::new(input)?;
    let (stage, objects) = walls_stage_of(&mut setup, input.get("attributes"), walls)?;
    Ok(walls_answer(&setup, stage, objects, None))
}

/// The walls stage with its levels (the stories' and the modules' stories' levels by guid, a Map: the last one for a guid)
/// and its objects, as operations 461 and 462 run it.
pub(crate) fn walls_stage_of(setup: &mut Setup, attrs: &Value, walls: &[Value]) -> Result<(Stage, Vec<Value>), String> {
    let mut levels: Vec<(Value, Value)> = Vec::new();
    let module_stories = arr(attrs.get("modules")).iter().flat_map(|m| arr(m.get("stories")).iter());
    for s in arr(attrs.get("stories")).iter().chain(module_stories) {
        map_set(&mut levels, s.get("guid").clone(), s.get("level").clone());
    }
    let mut objects: Vec<Value> = Vec::new();
    let stage = walls_stage(setup, walls, &levels, arr(attrs.get("layers")), &mut objects)?;
    Ok((stage, objects))
}

/// The walls stage's answer: walls, objects, hosts (a Map by guid), moduleCopyWalls and the setup state it leaves; with the
/// stages after the walls (`after`), their slabs, slabAt and drawing too.
fn walls_answer(setup: &Setup, stage: Stage, objects: Vec<Value>, after: Option<After>) -> Value {
    let mut o = Obj::new()
        .set("walls", Value::Arr(stage.walls))
        .set("objects", Value::Arr(objects))
        .set("hosts", Value::Map(stage.hosts))
        .set("moduleCopyWalls", Value::Arr(stage.module_copies))
        .set("state", setup.state());
    if let Some(after) = after {
        o = o.set("slabs", Value::Arr(after.slabs)).set("slabAt", Value::Map(after.slab_at)).set("drawing", Value::Arr(after.drawing));
    }
    Value::Obj(o.0)
}
