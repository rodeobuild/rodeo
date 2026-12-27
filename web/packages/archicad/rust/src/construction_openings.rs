//! construction.ts's openings, the footprints and readConstruction (lines 1640 to 1727): readOpening and openingOutline,
//! wallFootprints, and readConstruction itself, which runs every construction class's reader over the objects and counts
//! those that don't decode. `read_construction_value` is operation 30 and `probe` operations 160 to 173 (lib.rs): both
//! probe-only, since the TypeScript stays the reader (archicadBodiesWasm.check.ts compares them with it).

use crate::construction::{
    box_at, base_of, f, find_bytes, finite, header_of, linked_first, need, point3_value, polygon_at, polygon_opt_value, polygon_value,
    read_roof, read_slab, read_wall, links_of, ByGuid, ConstructionBase, Point2, Point3, Polygon, PolygonArc, Wall, Slab, Roof,
    CLASS_BODY, CLASS_FLOOR_INDIRECTION, CLASS_MESH, CLASS_MORPH, CLASS_OPENING, CLASS_ROOF, CLASS_SHELL, CLASS_SHELL23, CLASS_SLAB, CLASS_WALL,
    CLASS_WALL_CROP, CLASS_WALL_FOOTPRINT, CLASS_WALL_PROFILE, LINK_DATABASE, LINK_FOOTPRINT_WALL, LINK_HOST, construction_class_name, slab_value,
    roof_value, wall_value,
};
use crate::construction_shells::{
    body_at, body_value, loop_follows_arcs, mesh_outline, mesh_value, morph_value, outline_value, read_body, read_mesh, read_morph,
    read_shell, read_shell_with, revolved_profile, revolved_value, shell_value, Mesh, Morph, Shell,
};
use crate::mesh_cache::MESH_CACHE_CLASS;
use crate::objects::{byte, guid_text, u32, Guid, Object, Objects};
use rodeo_format::{js, Obj, Value};
use std::collections::HashMap;

type R<T> = Result<T, String>;

/// An opening's frame is a block 01 01 + size (0xf1, more with its own outline): 01 00 01 00, then its origin and three axes
/// (x, y, extrusion), three f64 each; its size a block 01 03 + size (0x46): the shape (u32), width, height, u32 2, u16 1,
/// u16 1, u16 0, the anchor (u32), its absolute height (f64), the limit (u32 0 through, 2 from an offset) and its offset and
/// length (f64s), then two u32 flags; its own outline (a Polygon2D, empty unless shape 3) right after.
const OPENING_SIZE: [u8; 6] = [1, 3, 0x46, 0, 0, 0];

/// An Opening (construction.ts): a hole of its own cut through its host, in the host's frame.
#[derive(Clone, Debug, PartialEq)]
pub struct Opening {
    pub base: ConstructionBase,
    pub host: Option<Guid>,
    pub database: Option<Guid>,
    pub shape: i64,
    pub width: f64,
    pub height: f64,
    pub anchor: i64,
    pub origin: Point3,
    pub axis_x: Point3,
    pub axis_y: Point3,
    pub extrusion: Point3,
    pub polygon: Option<Polygon>,
}

pub fn read_opening(o: &Object) -> R<Opening> {
    let d = o.data;
    let h = header_of(d, false, false)?;
    let end = h.frame.end;
    let len = d.len() as i64;
    let mut fb: i64 = -1;
    let mut p = h.end;
    while p + 10 + 96 <= end && p < len && fb < 0 {
        if byte(d, p) == 1 && byte(d, p + 1) == 1 && u32(d, p + 2) >= 100 && u32(d, p + 2) < 4096 && u32(d, p + 6) == 0x10001 {
            fb = p;
        }
        p += 1;
    }
    need(fb >= 0, "no opening frame")?;
    let sb = find_bytes(d, &OPENING_SIZE, fb, end);
    need(sb >= 0 && sb + 76 <= end, "no opening size")?;
    let v3 = |p: i64| -> R<Point3> { Ok(Point3 { x: f(d, p)?, y: f(d, p + 8)?, z: f(d, p + 16)? }) };
    let origin = v3(fb + 10)?;
    let axis_x = v3(fb + 10 + 24)?;
    let axis_y = v3(fb + 10 + 48)?;
    let extrusion = v3(fb + 10 + 72)?;
    need(
        finite(&[origin.x, origin.y, origin.z, axis_x.x, axis_x.y, axis_x.z, axis_y.x, axis_y.y, axis_y.z]),
        "opening frame",
    )?;
    let shape = u32(d, sb + 6) as i64;
    let width = f(d, sb + 10)?;
    let height = f(d, sb + 18)?;
    let anchor = u32(d, sb + 36) as i64;
    need(finite(&[width, height]) && width >= 0.0 && height >= 0.0 && shape >= 1 && shape <= 3, "opening size")?;
    let polygon = if shape == 3 { polygon_at(d, sb + 76).map(|pa| pa.polygon) } else { None };
    Ok(Opening {
        base: base_of(&o.guid, &h),
        host: linked_first(&h.links, &LINK_HOST),
        database: linked_first(&h.links, &LINK_DATABASE),
        shape,
        width,
        height,
        anchor: if anchor >= 1 && anchor <= 9 { anchor } else { 1 },
        origin,
        axis_x,
        axis_y,
        extrusion,
        polygon: match polygon {
            Some(pg) if !pg.contours.is_empty() => Some(pg),
            _ => None,
        },
    })
}

/// The anchor's (column, row) for anchors 1 to 9 (ANCHORS in construction.ts; index = anchor - 1).
const ANCHORS: [(f64, f64); 9] = [(1.0, 1.0), (1.0, 0.0), (2.0, 0.0), (2.0, 1.0), (2.0, 2.0), (1.0, 2.0), (0.0, 2.0), (0.0, 1.0), (0.0, 0.0)];

/// openingOutline on the values an opening carries (any numbers, as the probes give them): its corners in the host's frame,
/// or null when it has no size. The polygon, when there is one with contours, is its outline.
pub fn outline_of(width: f64, height: f64, shape: f64, anchor: f64, origin: Point3, axis_x: Point3, axis_y: Point3, polygon: Option<&Polygon>) -> Option<Vec<Point3>> {
    // column (left, middle, right) and row (top, middle, bottom) of the anchor
    let a = anchor - 1.0;
    let (col, row) = if a.fract() == 0.0 && a >= 0.0 && a <= 8.0 { ANCHORS[a as usize] } else { (1.0, 1.0) };
    let u0 = -(col * width) / 2.0;
    let v0 = -height + (row * height) / 2.0;
    let uv: Vec<(f64, f64)> = match polygon {
        Some(pg) if !pg.contours.is_empty() => pg.contours[0].iter().map(|p| (p.x, p.y)).collect(),
        _ => {
            if width <= 0.0 || height <= 0.0 {
                return None;
            }
            if shape == 2.0 {
                (0..24)
                    .map(|k| {
                        let ang = (2.0 * std::f64::consts::PI * k as f64) / 24.0;
                        (u0 + (width / 2.0) * (1.0 + js::cos(ang)), v0 + (height / 2.0) * (1.0 + js::sin(ang)))
                    })
                    .collect()
            } else {
                vec![(u0, v0), (u0 + width, v0), (u0 + width, v0 + height), (u0, v0 + height)]
            }
        }
    };
    Some(
        uv.into_iter()
            .map(|(u, v)| Point3 {
                x: origin.x + u * axis_x.x + v * axis_y.x,
                y: origin.y + u * axis_x.y + v * axis_y.y,
                z: origin.z + u * axis_x.z + v * axis_y.z,
            })
            .collect(),
    )
}

/// openingOutline of a read opening.
pub fn opening_outline(op: &Opening) -> Option<Vec<Point3>> {
    outline_of(op.width, op.height, op.shape as f64, op.anchor as f64, op.origin, op.axis_x, op.axis_y, op.polygon.as_ref())
}

pub fn opening_value(op: &Opening) -> Value {
    crate::construction::base_fields(&op.base)
        .set("host", crate::construction::opt_guid(&op.host))
        .set("database", crate::construction::opt_guid(&op.database))
        .set("shape", op.shape as f64)
        .set("width", op.width)
        .set("height", op.height)
        .set("anchor", op.anchor as f64)
        .set("origin", point3_value(&op.origin))
        .set("axisX", point3_value(&op.axis_x))
        .set("axisY", point3_value(&op.axis_y))
        .set("extrusion", point3_value(&op.extrusion))
        .set("polygon", polygon_opt_value(&op.polygon))
        .into()
}

/// The footprints kept in footprint objects, by the wall each one is linked to, in the order the objects come (wallFootprints, a Map). An object holds two
/// polygons; the first is the wall's footprint, the second is not read. Only the first is kept, and only for a wall
/// whose own footprint is empty.
pub fn wall_footprints(list: &[Object]) -> Vec<(Guid, Polygon)> {
    let mut out: Vec<(Guid, Polygon)> = Vec::new();
    let mut seen: HashMap<Guid, ()> = HashMap::new();
    for o in list {
        let d = o.data;
        let Some(wall) = linked_first(&links_of(d), &LINK_FOOTPRINT_WALL) else {
            continue;
        };
        if seen.contains_key(&wall) {
            continue;
        }
        // the first section starts with 01 00 01 00 03 00 00, then the polygon
        let mut p: i64 = 39;
        while p < 64 && p + 9 <= d.len() as i64 {
            if byte(d, p) != 2 || byte(d, p + 1) != 1 {
                p += 1;
                continue;
            }
            if let Some(at) = polygon_at(d, p) {
                if !at.polygon.contours.is_empty() {
                    seen.insert(wall, ());
                    out.push((wall, at.polygon));
                    break;
                }
            }
            p += 1;
        }
    }
    out
}

/// readConstruction's result: each class's objects as read, and the count of those that didn't decode, by class name.
#[derive(Clone, Debug, PartialEq)]
pub struct Construction {
    pub walls: Vec<Wall>,
    pub slabs: Vec<Slab>,
    pub roofs: Vec<Roof>,
    pub meshes: Vec<Mesh>,
    pub morphs: Vec<Morph>,
    pub shells: Vec<Shell>,
    pub openings: Vec<Opening>,
    pub problems: Vec<(String, f64)>,
}

/// Every class's objects, in the order the class map has them (the TypeScript's `objects.get(cls) ?? []`).
fn class_list<'a, 'b>(objects: &'b Objects<'a>, cls: &Guid) -> &'b [Object<'a>] {
    objects.get(&guid_text(cls))
}

/// readConstruction: the byGuid map of the bodies, floor indirections, wall profiles and mesh caches (the last one of a
/// GUID wins), the footprints, then each class read in the TypeScript's order, the objects that don't read counted.
pub fn read_construction(objects: &Objects) -> Construction {
    let mut by_guid: ByGuid = HashMap::new();
    for cls in [CLASS_BODY, CLASS_FLOOR_INDIRECTION, CLASS_WALL_PROFILE, CLASS_WALL_CROP] {
        for o in class_list(objects, &cls) {
            by_guid.insert(o.guid, o.data);
        }
    }
    for o in objects.get(MESH_CACHE_CLASS) {
        by_guid.insert(o.guid, o.data);
    }
    let footprints: HashMap<Guid, Polygon> = wall_footprints(class_list(objects, &CLASS_WALL_FOOTPRINT)).into_iter().collect();
    let mut problems: Vec<(String, f64)> = Vec::new();
    let walls = each(objects, &CLASS_WALL, &mut problems, |o| {
        let mut w = read_wall(o, &by_guid)?;
        if w.footprint.is_none() {
            w.footprint = footprints.get(&w.base.guid).cloned();
        }
        Ok(w)
    });
    let slabs = each(objects, &CLASS_SLAB, &mut problems, read_slab);
    let roofs = each(objects, &CLASS_ROOF, &mut problems, read_roof);
    let meshes = each(objects, &CLASS_MESH, &mut problems, |o| read_mesh(o, &by_guid));
    let morphs = each(objects, &CLASS_MORPH, &mut problems, |o| read_morph(o, &by_guid));
    // readConstruction: CLASS.shell then CLASS.shell23 (marker 0x8a)
    let mut shells = each(objects, &CLASS_SHELL, &mut problems, read_shell);
    shells.extend(each(objects, &CLASS_SHELL23, &mut problems, |o| read_shell_with(o, 0x8a)));
    let openings = each(objects, &CLASS_OPENING, &mut problems, read_opening);
    Construction { walls, slabs, roofs, meshes, morphs, shells, openings, problems }
}

/// `each` in readConstruction: the class's objects read one by one; one that throws is counted under its class name.
fn each<T>(objects: &Objects, cls: &Guid, problems: &mut Vec<(String, f64)>, mut read: impl FnMut(&Object) -> R<T>) -> Vec<T> {
    let mut out = Vec::new();
    for o in class_list(objects, cls) {
        match read(o) {
            Ok(v) => out.push(v),
            Err(_) => {
                let name = construction_class_name(cls);
                match problems.iter_mut().find(|(k, _)| *k == name) {
                    Some(slot) => slot.1 += 1.0,
                    None => problems.push((name, 1.0)),
                }
            }
        }
    }
    out
}

pub fn construction_value(c: &Construction) -> Value {
    let mut problems = Obj::new();
    for (name, n) in &c.problems {
        problems = problems.set(name.clone(), *n);
    }
    Obj::new()
        .set("walls", Value::Arr(c.walls.iter().map(wall_value).collect()))
        .set("slabs", Value::Arr(c.slabs.iter().map(slab_value).collect()))
        .set("roofs", Value::Arr(c.roofs.iter().map(roof_value).collect()))
        .set("meshes", Value::Arr(c.meshes.iter().map(mesh_value).collect()))
        .set("morphs", Value::Arr(c.morphs.iter().map(morph_value).collect()))
        .set("shells", Value::Arr(c.shells.iter().map(shell_value).collect()))
        .set("openings", Value::Arr(c.openings.iter().map(opening_value).collect()))
        .set("problems", problems)
        .into()
}

/// Operation 30: readConstruction over the objects of the classes it reads (their [guid, payload] pairs, as wasm.ts sends them).
pub fn read_construction_value(objects: &Objects) -> R<Value> {
    Ok(construction_value(&read_construction(objects)))
}

// ---- probes (operations 160 to 179) -----------------------------------------------------------------------------------

fn bytes_at(input: &Value, i: usize) -> &[u8] {
    input.at(i).as_bytes().unwrap_or(&[])
}

fn num(v: &Value) -> f64 {
    v.as_f64().unwrap_or(f64::NAN)
}

fn point_of(v: &Value) -> Point2 {
    Point2 { x: num(v.get("x")), y: num(v.get("y")) }
}

fn point3_of(v: &Value) -> Point3 {
    Point3 { x: num(v.get("x")), y: num(v.get("y")), z: num(v.get("z")) }
}

/// A Polygon2D's value (contours, arcs, vertexIds) as the probes pass it; null is no polygon.
fn polygon_of(v: &Value) -> Option<Polygon> {
    if !matches!(v, Value::Obj(_)) {
        return None;
    }
    let contours: Vec<Vec<Point2>> = v.get("contours").as_arr().unwrap_or(&[]).iter().map(|c| c.as_arr().unwrap_or(&[]).iter().map(point_of).collect()).collect();
    let arcs: Vec<PolygonArc> = v
        .get("arcs")
        .as_arr()
        .unwrap_or(&[])
        .iter()
        .map(|a| PolygonArc { contour: num(a.get("contour")).max(0.0) as usize, edge: num(a.get("edge")).max(0.0) as usize, angle: num(a.get("angle")) })
        .collect();
    let vertex_ids: Vec<Vec<u32>> = v
        .get("vertexIds")
        .as_arr()
        .unwrap_or(&[])
        .iter()
        .map(|c| match c {
            Value::Nums(x) => x.iter().map(|&n| n as u32).collect(),
            _ => c.as_arr().unwrap_or(&[]).iter().map(|n| num(n) as u32).collect(),
        })
        .collect();
    Some(Polygon { contours, arcs, vertex_ids })
}

/// Pairs of [guid, payload] as the probes pass a byGuid list or an object list.
fn pairs_of(input: &Value, i: usize) -> Vec<(Guid, Vec<u8>)> {
    let mut out = Vec::new();
    if let Value::Arr(list) = input.at(i) {
        for pair in list {
            let guid = crate::objects::parse_guid(pair.at(0).as_str().unwrap_or(""));
            out.push((guid, pair.at(1).as_bytes().unwrap_or(&[]).to_vec()));
        }
    }
    out
}

fn by_guid_of(pairs: &[(Guid, Vec<u8>)]) -> ByGuid<'_> {
    let mut m: ByGuid = HashMap::new();
    for (gd, data) in pairs {
        m.insert(*gd, data.as_slice());
    }
    m
}

/// The per-element helpers on one payload (see the module's header). Each probe's inputs are described beside it.
pub fn probe(op: u32, input: &Value) -> R<Value> {
    let d = bytes_at(input, 0);
    let guid_in = |i: usize| -> Guid { crate::objects::parse_guid(input.at(i).as_str().unwrap_or("")) };
    Ok(match op {
        // [payload, guid]: readShell
        160 => shell_value(&read_shell(&Object { guid: guid_in(1), data: d })?),
        // [payload, from, end]: revolvedProfile
        161 => revolved_value(&revolved_profile(d, num(input.at(1)) as i64, num(input.at(2)) as i64)?),
        // [polygon, cache payload or null]: meshOutline (the cache's data when the mesh links one)
        162 => {
            let poly = polygon_of(input.at(0)).ok_or("no polygon")?;
            let cache = input.at(1).as_bytes();
            outline_value(&mesh_outline(&poly, cache)?)
        }
        // [ring of points, polygon]: loopFollowsArcs
        163 => {
            let ring: Vec<Point2> = input.at(0).as_arr().unwrap_or(&[]).iter().map(point_of).collect();
            let poly = polygon_of(input.at(1)).ok_or("no polygon")?;
            Value::Bool(loop_follows_arcs(&ring, &poly)?)
        }
        // [payload, guid, [[guid, payload]…]]: readMesh
        164 => {
            let obj = Object { guid: guid_in(1), data: d };
            let pairs = pairs_of(input, 2);
            mesh_value(&read_mesh(&obj, &by_guid_of(&pairs))?)
        }
        // [payload, p]: bodyAt
        165 => body_value(&body_at(d, num(input.at(1)) as i64)?),
        // [payload]: readBody
        166 => body_value(&read_body(d)?),
        // [payload, guid, [[guid, payload]…]]: readMorph
        167 => {
            let obj = Object { guid: guid_in(1), data: d };
            let pairs = pairs_of(input, 2);
            morph_value(&read_morph(&obj, &by_guid_of(&pairs))?)
        }
        // [payload, pattern, from, to]: findBytes
        168 => {
            let pat: Vec<u8> = match input.at(1) {
                Value::Nums(x) => x.iter().map(|&n| n as i64 as u8).collect(),
                other => other.as_arr().unwrap_or(&[]).iter().map(|n| num(n) as i64 as u8).collect(),
            };
            Value::Num(find_bytes(d, &pat, num(input.at(2)) as i64, num(input.at(3)) as i64) as f64)
        }
        // [payload, guid]: readOpening
        169 => opening_value(&read_opening(&Object { guid: guid_in(1), data: d })?),
        // [opening]: openingOutline, the opening's fields as the probe gives them (NaN and infinities as read)
        170 => {
            let v = input.at(0);
            let polygon = match v.get("polygon") {
                Value::Undefined | Value::Null => None,
                p => polygon_of(p),
            };
            match outline_of(
                num(v.get("width")),
                num(v.get("height")),
                num(v.get("shape")),
                num(v.get("anchor")),
                point3_of(v.get("origin")),
                point3_of(v.get("axisX")),
                point3_of(v.get("axisY")),
                polygon.as_ref(),
            ) {
                Some(pts) => Value::Arr(pts.iter().map(point3_value).collect()),
                None => Value::Null,
            }
        }
        // [[guid, payload]…]: wallFootprints, as a Map of wall guid → polygon
        171 => {
            let pairs = pairs_of(input, 0);
            let objs: Vec<Object> = pairs.iter().map(|(gd, data)| Object { guid: *gd, data }).collect();
            Value::Map(wall_footprints(&objs).into_iter().map(|(gd, p)| (Value::Str(guid_text(&gd)), polygon_value(&p))).collect())
        }
        // [payload, guid]: the base fields of an element (the header every class shares)
        172 => {
            let h = header_of(d, false, false)?;
            crate::construction::header_value(&h)
        }
        // [payload, o]: boxAt
        173 => match box_at(d, num(input.at(1)) as i64) {
            Some(b) => crate::construction::box3_value(&Some(b)),
            None => Value::Null,
        },
        _ => return Err(format!("no operation {op}")),
    })
}

