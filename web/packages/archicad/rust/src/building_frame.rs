//! building.ts's beams and columns, stairs and railings in plan, and curtain walls (slice G6b, after the roofs, meshes and morphs):
//! archicadBeamsColumns, archicadStairsRailings and archicadCurtainWalls, step for step. Each takes the setup state
//! (building_setup.rs) and the structure read's values, and makes what it makes in the TypeScript's order. A curtain wall
//! panel made by its own library part runs GDL (G6c's), so the module hands the whole file to the TypeScript then.
//! Probe operation 337 (`probe`) runs one of the three over the input's `structure` and `stage`.

use crate::bodies::{box_faces, clean_ring, contour_with_arcs, member_section_into, sheet_faces, P, V3};
use crate::building_geom::{arc_points, cross, field, fnum, p3_of, panel_box, pt_of, pt_value, pts_value, truthy, M, P3};
use crate::building_setup::{arr, entries_get, key_eq, nullish, round3, strict_eq, text_row, KeyedRefs, Setup};
use crate::building_slabs::with_classified;
use crate::building_walls::{body_value, body_value_flat, length_row, member_body, placer, section_name, section_outline};
use rodeo_format::{js, Obj, Value};
use std::collections::HashMap;

type R<T> = Result<T, String>;

/// A list the TypeScript reads with `.length`, `.map` or `for … of`: a missing one makes the TypeScript throw, so the module hands over.
fn strict_list(v: &Value) -> R<&[Value]> {
    match v {
        Value::Arr(a) => Ok(a),
        _ => Err(rodeo_format::wasm::to_typescript("a list the TypeScript reads and the file lacks")),
    }
}

/// An object the TypeScript reads a field of: missing, it throws, so the module hands over.
fn need(v: &Value) -> R<&Value> {
    match v {
        Value::Undefined | Value::Null => Err(rodeo_format::wasm::to_typescript("a field of a missing object")),
        _ => Ok(v),
    }
}

/// `{ name, kind: "angle", value }` as building.ts's angle (degrees, rounded to a thousandth).
fn angle_row(name: &str, rad: f64) -> Value {
    Value::Obj(Obj::new().set("name", name).set("kind", "angle").set("value", round3((rad * 180.0) / std::f64::consts::PI)).0)
}

/// A point of a list, in millimetres.
fn mm(p: &Value) -> P {
    P { x: field(p, "x") * M, y: field(p, "y") * M }
}

/// `buildingMaterials.get(key)?.surface`: the surface of a building material, undefined for none.
fn surface_of_building(setup: &Setup, key: &Value) -> Value {
    entries_get(&setup.building_materials, key).map_or(Value::Undefined, |b| b.get("surface").clone())
}

/// `buildingMaterials.get(seg?.material ?? -1)?.surface`.
fn surface_of_segment_material(setup: &Setup, material: &Value) -> Value {
    if nullish(material) {
        surface_of_building(setup, &Value::Num(-1.0))
    } else {
        surface_of_building(setup, material)
    }
}

/// The face list of a body as the TypeScript builds it: `{ faces, box: true, color: undefined }` for a box of the profile.
fn see_through(faces: Vec<Vec<f64>>) -> Value {
    Value::Obj(Obj::new().set("faces", Value::Arr(faces.into_iter().map(Value::Nums).collect())).set("box", true).set("color", Value::Undefined).0)
}

/// A profile's parts, read once per stage and kept for every member of it: each part's rings (centred on the profile's
/// bounds, cleaned, in mm) and its building material, plus its paint once it is first needed.
struct PartGeom {
    rings: Vec<Vec<P>>,
    material: Value,
    paint: Option<Value>,
}

/// A profile's geometry: `has_points` when any of its parts has a point (else a member falls back to its section's body).
struct ProfileGeom {
    has_points: bool,
    parts: Vec<PartGeom>,
}

/// The profile geometries of one stage, keyed by the address of the profile's Value (they live in the stage's input).
type ProfileCache = HashMap<usize, ProfileGeom>;

/// A profile's parts as building.ts reads them for every member: each contour's points and arcs, the rings' centre over all
/// points, and each ring moved by it.
fn profile_geometry<'c>(cache: &'c mut ProfileCache, pr: &Value) -> R<&'c mut ProfileGeom> {
    let key = pr as *const Value as usize;
    match cache.entry(key) {
        std::collections::hash_map::Entry::Occupied(e) => Ok(e.into_mut()),
        std::collections::hash_map::Entry::Vacant(v) => {
            let mut raw: Vec<Vec<Vec<P>>> = Vec::new();
            let mut materials: Vec<Value> = Vec::new();
            for part in strict_list(pr.get("parts"))? {
                let mut rings = Vec::new();
                for c in strict_list(part.get("contours"))? {
                    let points: Vec<P> = strict_list(c.get("points"))?.iter().map(mm).collect();
                    let arcs: Vec<(f64, f64)> = strict_list(c.get("arcs"))?.iter().map(|arc| (field(arc, "from"), field(arc, "angle"))).collect();
                    rings.push(contour_with_arcs(&points, &arcs));
                }
                raw.push(rings);
                materials.push(part.get("buildingMaterial").clone());
            }
            let all: Vec<&P> = raw.iter().flatten().flatten().collect();
            let mut parts = Vec::new();
            let has_points = !all.is_empty();
            if has_points {
                let xs: Vec<f64> = all.iter().map(|p| p.x).collect();
                let ys: Vec<f64> = all.iter().map(|p| p.y).collect();
                let cx = (js::min_of(&xs) + js::max_of(&xs)) / 2.0;
                let cy = (js::min_of(&ys) + js::max_of(&ys)) / 2.0;
                for (rings, material) in raw.iter().zip(materials) {
                    let moved: Vec<Vec<P>> = rings.iter().map(|ring| clean_ring(&ring.iter().map(|p| P { x: p.x - cx, y: p.y - cy }).collect::<Vec<P>>())).collect();
                    parts.push(PartGeom { rings: moved, material, paint: None });
                }
            }
            Ok(v.insert(ProfileGeom { has_points, parts }))
        }
    }
}

/// building.ts's memberBodies: a member's bodies along `from` → `to`: a profile part by part in their materials, else its
/// section's box or cylinder, or the see-through box of its profile's bounds. None when the member has no body.
fn member_bodies(setup: &Setup, profiles: &[(Value, &Value)], cache: &mut ProfileCache, from: V3, to: V3, seg: &Value, turn_by: f64) -> R<Option<Vec<Value>>> {
    let section = seg.get("section");
    let surface = seg.get("surface");
    // materialOfSurface(seg.surface) !== undefined ? paintOf(seg.surface) : paintOf(buildingMaterials' surface of seg.material ?? -1)
    let paint = if matches!(setup.material_of_surface(surface), Value::Undefined) {
        setup.paint_of(&surface_of_segment_material(setup, seg.get("material")))?
    } else {
        setup.paint_of(surface)?
    };
    if strict_eq(section.get("kind"), &Value::Str("profile".to_string())) {
        // the segment's own copy of its profile (the section's parts), else the project's profile of that index, borrowed
        let profile: Option<&Value> = if !strict_list(section.get("parts"))?.is_empty() {
            Some(section)
        } else if !matches!(section.get("profile"), Value::Null) {
            let pk = section.get("profile");
            profiles.iter().find(|(k, _)| key_eq(k, pk)).map(|(_, v)| *v)
        } else {
            None
        };
        if let Some(pr) = profile {
            let geom = profile_geometry(cache, pr)?;
            if geom.has_points {
                let mut bodies: Vec<Value> = Vec::new();
                for part in geom.parts.iter_mut() {
                    let (outline, holes): (&[P], &[Vec<P>]) = match part.rings.split_first() {
                        Some((o, h)) => (o, h),
                        None => (&[], &[]),
                    };
                    let mut xyz: Vec<f64> = Vec::new();
                    let mut starts: Vec<u32> = Vec::new();
                    member_section_into(from, to, outline, holes, turn_by, &mut xyz, &mut starts);
                    if !starts.is_empty() {
                        // profile.parts[k].buildingMaterial, through the building materials
                        let part_paint = match &part.paint {
                            Some(p) => p.clone(),
                            None => {
                                let p = setup.paint_of(&surface_of_building(setup, &part.material))?;
                                part.paint = Some(p.clone());
                                p
                            }
                        };
                        bodies.push(body_value_flat(xyz, starts, part_paint));
                    }
                }
                if !bodies.is_empty() {
                    return Ok(Some(bodies));
                }
            }
        }
    }
    let bounds = seg.get("bounds");
    match member_body(from, to, section, bounds, turn_by) {
        None => Ok(None),
        Some(mut list) => {
            let (faces, boxed) = list.remove(0);
            Ok(Some(vec![if boxed { see_through(faces) } else { body_value(faces, paint) }]))
        }
    }
}

/// The profiles of the project by index, as `new Map(a.profiles.map(p => [p.index, p]))`: each borrowed, a repeated index
/// keeping its first place and its last profile.
fn profiles_by_index(profiles: &Value) -> R<Vec<(Value, &Value)>> {
    let mut out: Vec<(Value, &Value)> = Vec::new();
    for p in strict_list(profiles)? {
        let k = p.get("index");
        match out.iter_mut().find(|(key, _)| key_eq(key, k)) {
            Some(slot) => slot.1 = p,
            None => out.push((k.clone(), p)),
        }
    }
    Ok(out)
}

/// archicadBeamsColumns's stage: each beam (a body of its section along its centre line, a curved one along its arc) and each
/// column (a body along its axis, a leaning one along its cache's), a column's section drawn in plan (`drawing`).
pub fn beams_columns_stage(setup: &mut Setup, st: &Value, profiles: &Value, objects: &mut Vec<Value>, drawing: &mut Vec<Value>) -> R<()> {
    let profiles = profiles_by_index(profiles)?;
    let mut cache: ProfileCache = HashMap::new();
    let undef = Value::Undefined;
    let null = Value::Null;
    for b in strict_list(st.get("beams"))? {
        let storey = setup.story_of(b.get("floor"), b.get("story"));
        if matches!(storey, Value::Null) {
            continue;
        }
        let z0 = fnum(&setup.elevation(&storey)?);
        let seg: &Value = strict_list(b.get("segments"))?.first().unwrap_or(&undef);
        let section: &Value = seg.get("section");
        // the section's centre line: from Archicad's cache, else the reference line raised by the anchor
        let (from, to): (V3, V3) = if truthy(b.get("axis")) {
            let ax = need(b.get("axis"))?;
            let (ab, ae) = (ax.get("begin"), ax.get("end"));
            ([field(ab, "x") * M, field(ab, "y") * M, z0 + field(ab, "z") * M], [field(ae, "x") * M, field(ae, "y") * M, z0 + field(ae, "z") * M])
        } else {
            let depth = match section.get("kind").as_str() {
                Some("rectangular") => field(section, "height"),
                Some("circular") => field(section, "diameter"),
                _ => 0.0,
            };
            let row = (field(b, "anchor") / 3.0).floor();
            let z = z0 + (field(b, "level") + if row == 0.0 { depth / 2.0 } else if row == 2.0 { -depth / 2.0 } else { 0.0 }) * M;
            let len = js::hypot2(field(b.get("end"), "x") - field(b.get("begin"), "x"), field(b.get("end"), "y") - field(b.get("begin"), "y")) * M;
            (
                [field(b.get("begin"), "x") * M, field(b.get("begin"), "y") * M, z],
                [field(b.get("end"), "x") * M, field(b.get("end"), "y") * M, z + js::tan(field(b, "slant")) * len],
            )
        };
        // a curved beam: its centre line along the arc, in pieces of at most 5 degrees
        let along: Vec<V3> = if truthy(b.get("arc")) { arc_points(from, to, fnum(b.get("arc"))) } else { vec![from, to] };
        let mut pieces: Vec<Option<Vec<Value>>> = Vec::new();
        for w in along.windows(2) {
            pieces.push(member_bodies(setup, &profiles, &mut cache, w[0], w[1], seg, 0.0)?);
        }
        if pieces.iter().any(|p| p.is_none()) {
            setup.skip("beams with no section", 1.0);
            continue;
        }
        let bodies: Vec<Value> = pieces.into_iter().flatten().flatten().collect();
        let category = setup.category_of(b.get("layer"))?;
        let props = with_classified(
            Obj::new().set("Archicad Beam", Value::Arr(vec![text_row("Element ID", b.get("id").clone()), length_row("Level", field(b, "level")), angle_row("Slant", field(b, "slant"))])),
            &setup.classified(b.get("guid"))?,
        );
        let material = if strict_eq(section.get("kind"), &Value::Str("profile".to_string())) { Value::Undefined } else { setup.material_of_building(seg.get("material")) };
        objects.push(Value::Obj(
            Obj::new()
                .set("storey", storey)
                .set("category", category)
                .set("name", b.get("id").clone())
                .set("type", section_name(section))
                .set("properties", props)
                .set("material", material)
                .set("bodies", Value::Arr(bodies))
                .0,
        ));
        setup.made_as(b.get("guid"), objects.len() - 1);
    }

    for col in strict_list(st.get("columns"))? {
        let storey = setup.story_of(col.get("floor"), col.get("story"));
        if matches!(storey, Value::Null) {
            continue;
        }
        let e0 = fnum(&setup.elevation(&storey)?);
        let bottom = e0 + field(col, "bottomOffset") * M;
        let top_storey: Option<Value> = if truthy(col.get("topFloor")) { entries_get(&setup.by_floor, col.get("topFloor")).cloned() } else { None };
        let height = if !matches!(col.get("height"), Value::Null) {
            field(col, "height") * M
        } else if let Some(top) = top_storey {
            fnum(&setup.elevation(&top)?) + field(col, "topOffset") * M - bottom
        } else {
            field(col, "storedHeight") * M
        };
        let seg: &Value = strict_list(col.get("segments"))?.first().unwrap_or(&undef);
        let section: &Value = match seg.get("section") {
            Value::Undefined | Value::Null => &null,
            s => s,
        };
        let origin = col.get("origin");
        let o = P { x: field(origin, "x") * M, y: field(origin, "y") * M };
        // a column that leans runs along its axis as Archicad last drew it (the 3D cache)
        let ax = col.get("axis");
        if matches!(ax, Value::Undefined) {
            return Err(rodeo_format::wasm::to_typescript("a column whose axis is missing"));
        }
        let leans = !matches!(ax, Value::Null) && js::hypot2(field(ax.get("end"), "x") - field(ax.get("begin"), "x"), field(ax.get("end"), "y") - field(ax.get("begin"), "y")) > 1e-3;
        if !truthy(ax) && truthy(col.get("slant")) && (field(col, "slant") - std::f64::consts::PI / 2.0).abs() > 1e-6 {
            setup.approx("slanted columns with no 3D of their own stand upright");
        }
        let from: V3 = if leans { [field(ax.get("begin"), "x") * M, field(ax.get("begin"), "y") * M, e0 + field(ax.get("begin"), "z") * M] } else { [o.x, o.y, bottom] };
        let to: V3 = if leans { [field(ax.get("end"), "x") * M, field(ax.get("end"), "y") * M, e0 + field(ax.get("end"), "z") * M] } else { [o.x, o.y, bottom + height] };
        // a leaning member's section frame starts square to its lean, an upright one's at plan x
        let rotation = field(col, "rotation");
        let turn = if leans { rotation - js::atan2(field(ax.get("end"), "x") - field(ax.get("begin"), "x"), -(field(ax.get("end"), "y") - field(ax.get("begin"), "y"))) } else { rotation };
        let bodies = if height > 0.0 { member_bodies(setup, &profiles, &mut cache, from, to, seg, turn)? } else { None };
        let Some(bodies) = bodies else {
            setup.skip("columns with no section", 1.0);
            continue;
        };
        let category = setup.category_of(col.get("layer"))?;
        let props = with_classified(
            Obj::new().set(
                "Archicad Column",
                Value::Arr(vec![text_row("Element ID", col.get("id").clone()), length_row("Height", height / M), length_row("Bottom Offset", field(col, "bottomOffset"))]),
            ),
            &setup.classified(col.get("guid"))?,
        );
        let material = if strict_eq(section.get("kind"), &Value::Str("profile".to_string())) { Value::Undefined } else { setup.material_of_building(seg.get("material")) };
        objects.push(Value::Obj(
            Obj::new()
                .set("storey", storey.clone())
                .set("category", category.clone())
                .set("name", col.get("id").clone())
                .set("type", section_name(section))
                .set("properties", props)
                .set("material", material)
                .set("bodies", Value::Arr(bodies))
                .0,
        ));
        setup.made_as(col.get("guid"), objects.len() - 1);
        // its section in plan
        if let Some(plan) = section_outline(section, seg.get("bounds"), o, rotation) {
            drawing.push(draw_item(&storey, &category, Value::Obj(Obj::new().set("kind", "polygon").set("points", pts_value(plan)).set("closed", true).0), outline_attrs()));
        }
    }
    Ok(())
}

/// A drawing item as archicadBuilding's draw makes it (no gradient, line or symbol).
fn draw_item(storey: &Value, category: &Value, shape: Value, attrs: Value) -> Value {
    Value::Obj(Obj::new().set("storey", storey.clone()).set("category", category.clone()).set("shape", shape).set("attrs", attrs).0)
}

/// The attributes of a plan outline (building.ts's outlineAttrs).
fn outline_attrs() -> Value {
    Value::Obj(Obj::new().set("fillPattern", 0.0).0)
}

/// archicadStairsRailings's stage, in plan: a stair's step lines, its outline and walking line, and each railing's reference
/// line (`drawing`). Returns the number of stairs drawn, for archicadBuilding's note.
pub fn stairs_railings_stage(setup: &mut Setup, st: &Value, drawing: &mut Vec<Value>) -> R<f64> {
    let mut stairs_drawn = 0.0;
    for s in strict_list(st.get("stairs"))? {
        let storey = setup.story_of(s.get("floor"), s.get("story"));
        if matches!(storey, Value::Null) {
            continue;
        }
        // (`!s.placement || !s.stepLines.length`: the step lines are read only when there is a placement)
        if !truthy(s.get("placement")) || strict_list(s.get("stepLines"))?.is_empty() {
            setup.skip("stairs with no step lines", 1.0);
            continue;
        }
        let step_lines = strict_list(s.get("stepLines"))?;
        let placement = s.get("placement");
        let place = |p: P| placer(placement, p);
        let category = setup.category_of(s.get("layer"))?;
        for l in step_lines {
            let shape = Value::Obj(Obj::new().set("kind", "line").set("a", pt_value(place(pt_of(l.get("a"))))).set("b", pt_value(place(pt_of(l.get("b"))))).0);
            drawing.push(draw_item(&storey, &category, shape, Value::Undefined));
        }
        let outline = strict_list(s.get("outline"))?;
        if outline.len() >= 3 {
            let points: Vec<P> = outline.iter().map(|q| place(pt_of(q))).collect();
            drawing.push(draw_item(&storey, &category, polygon(pts_value(points), true), outline_attrs()));
        }
        let walking = strict_list(s.get("walkingLine"))?;
        if walking.len() >= 2 {
            let points: Vec<P> = walking.iter().map(|q| place(pt_of(q))).collect();
            drawing.push(draw_item(&storey, &category, polygon(pts_value(points), false), outline_attrs()));
        }
        stairs_drawn += 1.0;
    }

    let mut railings_drawn = 0.0;
    for rl in strict_list(st.get("railings"))? {
        let storey = setup.story_of(rl.get("floor"), rl.get("story"));
        if matches!(storey, Value::Null) {
            continue;
        }
        let nodes: Vec<&Value> = strict_list(rl.get("nodes"))?.iter().filter(|p| !matches!(p, Value::Null)).collect();
        if nodes.len() < 2 {
            setup.skip("railings with no reference line", 1.0);
            continue;
        }
        let placement = rl.get("placement");
        let points: Vec<P> = nodes
            .iter()
            .map(|p| {
                if truthy(placement) {
                    placer(placement, pt_of(p))
                } else {
                    let q = pt_of(p);
                    P { x: q.x * M, y: q.y * M }
                }
            })
            .collect();
        let category = setup.category_of(rl.get("layer"))?;
        drawing.push(draw_item(&storey, &category, polygon(pts_value(points), false), Value::Undefined));
        railings_drawn += 1.0;
    }
    if railings_drawn > 0.0 {
        setup.approx("railings are their reference lines in plan, their rails, posts and panels at the heights the file gives (1 m where it gives none)");
    }
    Ok(stairs_drawn)
}

/// A polygon shape: `{ kind, points, closed }`.
fn polygon(points: Value, closed: bool) -> Value {
    Value::Obj(Obj::new().set("kind", "polygon").set("points", points).set("closed", closed).0)
}

/// archicadCurtainWalls' ownPanel (building_placed.rs's own_panel_object): the setup, the library part, its panel's corners (file
/// units; None when none), the panel's segment and the storey. Its object, or None to draw the panel plainly.
pub(crate) type OwnPanel<'f> = dyn FnMut(&mut Setup, &Value, Option<&[[f64; 3]]>, &Value, &Value) -> R<Option<Value>> + 'f;

/// A curtain wall's frames and panels, as archicadCurtainWalls makes them. `own_parts` are the library parts that make a
/// panel (the owner's guid and the part, the last of a guid winning as the TypeScript's Map does); a panel whose guid is one
/// of them goes to `own_panel`, and is drawn there when that gives its object. Answers the guids of those parts drawn.
pub(crate) fn curtain_walls_stage(setup: &mut Setup, st: &Value, own_parts: &[(Value, Value)], own_panel: &mut OwnPanel<'_>, objects: &mut Vec<Value>) -> R<Vec<Value>> {
    let mut drawn: Vec<Value> = Vec::new();
    let undef = Value::Undefined;
    let at = |p: &Value| -> V3 { [field(p, "x") * M, field(p, "y") * M, field(p, "z") * M] };
    for cw in strict_list(st.get("curtainWalls"))? {
        let storey = setup.story_of(cw.get("floor"), cw.get("story"));
        if matches!(storey, Value::Null) {
            continue;
        }
        let segs = strict_list(cw.get("segments"))?;
        // the segments and axes are borrowed from the wall (a Map of them, the last one for a guid winning as the TypeScript's does)
        let mut segments = KeyedRefs::default();
        for s in segs {
            segments.set(s.get("guid").clone(), s);
        }
        let first_segment: &Value = segs.first().unwrap_or(&undef);
        let mut frames: Vec<Vec<f64>> = Vec::new();
        let mut frame_axis = KeyedRefs::default();
        for f in strict_list(cw.get("frames"))? {
            frame_axis.set(f.get("guid").clone(), f.get("axis"));
            // (f.segment && segments.get(f.segment)) || cw.segments[0]
            let found: Option<&Value> = if truthy(f.get("segment")) { segments.get(f.get("segment")).filter(|s| truthy(s)) } else { None };
            let seg: &Value = found.unwrap_or(first_segment);
            if truthy(f.get("section")) && truthy(seg) {
                let section = need(f.get("section"))?;
                let axis = need(f.get("axis"))?;
                let (a, b) = (at(axis.get("begin")), at(axis.get("end")));
                let d = [field(seg.get("end"), "x") - field(seg.get("begin"), "x"), field(seg.get("end"), "y") - field(seg.get("begin"), "y")];
                let dl0 = js::hypot2(d[0], d[1]);
                let dl = if truthy(&Value::Num(dl0)) { dl0 } else { 1.0 };
                let n: V3 = [-d[1] / dl, d[0] / dl, 0.0];
                let along: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
                let al = js::hypot(&along);
                if !truthy(&Value::Num(al)) {
                    continue;
                }
                let unit: V3 = [along[0] / al, along[1] / al, along[2] / al];
                let across = cross(n, unit);
                let w = field(section, "width") * M;
                let depth_from = field(section, "depthFrom");
                let o: V3 = [a[0] + n[0] * depth_from * M - across[0] * (w / 2.0), a[1] + n[1] * depth_from * M - across[1] * (w / 2.0), a[2] - across[2] * (w / 2.0)];
                let depth = (field(section, "depthTo") - depth_from) * M;
                if !truthy(&Value::Num(depth)) || !truthy(&Value::Num(w)) {
                    continue;
                }
                frames.extend(box_faces(o, along, [across[0] * w, across[1] * w, across[2] * w], [n[0] * depth, n[1] * depth, 0.0]));
            } else if truthy(f.get("boundsOfBody")) {
                let bounds = need(f.get("bounds"))?;
                let (lo, hi) = (at(bounds.get("min")), at(bounds.get("max")));
                frames.extend(box_faces(lo, [hi[0] - lo[0], 0.0, 0.0], [0.0, hi[1] - lo[1], 0.0], [0.0, 0.0, hi[2] - lo[2]]));
            }
        }

        let mut panels: Vec<Vec<f64>> = Vec::new();
        let mut open = 0.0;
        for p in strict_list(cw.get("panels"))? {
            let own = own_parts.iter().rev().find(|(g, _)| strict_eq(g, p.get("guid"))).map(|(_, o)| o);
            if let Some(own) = own {
                // the panel's corners (its polygon, else the rectangle its frames span), and its segment (or the first one)
                let polygon = p.get("polygon");
                let corners: Option<Vec<[f64; 3]>> = if matches!(polygon, Value::Undefined | Value::Null) {
                    let mut ends: Vec<P3> = Vec::new();
                    for g in strict_list(p.get("frames"))? {
                        if let Some(axis) = frame_axis.get(g).filter(|a| !matches!(a, Value::Undefined | Value::Null)) {
                            ends.push(p3_of(axis.get("begin")));
                            ends.push(p3_of(axis.get("end")));
                        }
                    }
                    panel_box(&ends).map(|c| c.iter().map(|q| [q.x, q.y, q.z]).collect())
                } else {
                    Some(strict_list(polygon)?.iter().map(|q| [field(q, "x"), field(q, "y"), field(q, "z")]).collect())
                };
                let seg_guid = arr(p.get("segments")).first().cloned().unwrap_or(Value::Undefined);
                let seg: &Value = segments.get(&seg_guid).filter(|s| truthy(s)).unwrap_or(first_segment);
                if let Some(made) = own_panel(setup, own, corners.as_deref(), seg, &storey)? {
                    objects.push(made);
                    drawn.push(own.get("guid").clone());
                    continue;
                }
            }
            if truthy(p.get("polygon")) && strict_list(p.get("polygon"))?.len() >= 3 {
                let corners: Vec<V3> = strict_list(p.get("polygon"))?.iter().map(at).collect();
                panels.extend(sheet_faces(&corners));
                continue;
            }
            // the frames' axes, their ends (a frame with no axis is none)
            let mut ends: Vec<P3> = Vec::new();
            for g in strict_list(p.get("frames"))? {
                let axis = frame_axis.get(g).filter(|a| !matches!(a, Value::Undefined | Value::Null));
                if let Some(axis) = axis {
                    ends.push(p3_of(axis.get("begin")));
                    ends.push(p3_of(axis.get("end")));
                }
            }
            match panel_box(&ends) {
                Some(corners) => {
                    let c: Vec<V3> = corners.iter().map(|q| [q.x * M, q.y * M, q.z * M]).collect();
                    panels.extend(sheet_faces(&c));
                    setup.approx("curtain wall panels whose frames don't close round them are the rectangle their frames span");
                }
                None => open += 1.0,
            }
        }
        if open > 0.0 {
            setup.approx("some curtain wall panels couldn't be placed");
        }

        let mut bodies: Vec<Value> = Vec::new();
        if !frames.is_empty() {
            bodies.push(body_value(frames, Value::Obj(Obj::new().set("color", rgb(0.55, 0.57, 0.6)).0)));
        }
        if !panels.is_empty() {
            bodies.push(body_value(panels, Value::Obj(Obj::new().set("color", rgb(0.72, 0.84, 0.9)).0)));
        }
        if bodies.is_empty() {
            setup.skip("curtain walls with no frames or panels", 1.0);
            continue;
        }
        let category = setup.category_of(cw.get("layer"))?;
        let props = with_classified(
            Obj::new().set("Archicad Curtain Wall", Value::Arr(vec![text_row("Element ID", cw.get("id").clone())])),
            &setup.classified(cw.get("guid"))?,
        );
        objects.push(Value::Obj(
            Obj::new()
                .set("storey", storey)
                .set("category", category)
                .set("name", cw.get("id").clone())
                .set("type", "Curtain Wall")
                .set("properties", props)
                .set("bodies", Value::Arr(bodies))
                .0,
        ));
    }
    Ok(drawn)
}

/// A colour `{ r, g, b }` as building.ts's FRAME and GLASS.
fn rgb(r: f64, g: f64, b: f64) -> Value {
    Value::Obj(Obj::new().set("r", r).set("g", g).set("b", b).0)
}

/// The stages after the roofs, meshes and morphs in archicadBuilding's order: the beams and columns, then the stairs and
/// railings in plan, on the structure read's values (`structure` and the attributes' `profiles`). The curtain walls come
/// after them, in archicadObjects (building_doors' objects_stages). Answers the stairs drawn (stairs_railings_stage's count,
/// which archicadObjects' tail reads).
pub fn frame_stages(setup: &mut Setup, structure: &Value, profiles: &Value, objects: &mut Vec<Value>, drawing: &mut Vec<Value>) -> R<f64> {
    beams_columns_stage(setup, structure, profiles, objects, drawing)?;
    stairs_railings_stage(setup, structure, drawing)
}

/// The curtain walls stage for the probes (operations 337 and 470), which hand a file's panels made by their own library parts
/// over to the TypeScript (`own_panels` are their owners' guids, as the probes' inputs give them).
pub(crate) fn curtain_walls_probe(setup: &mut Setup, st: &Value, own_panels: &[Value], objects: &mut Vec<Value>) -> R<()> {
    let own: Vec<(Value, Value)> = own_panels.iter().map(|g| (g.clone(), Value::Undefined)).collect();
    let mut hand_over = |_: &mut Setup, _: &Value, _: Option<&[[f64; 3]]>, _: &Value, _: &Value| -> R<Option<Value>> {
        Err(rodeo_format::wasm::to_typescript("a curtain wall panel made by its own library part"))
    };
    curtain_walls_stage(setup, st, &own, &mut hand_over, objects)?;
    Ok(())
}

/// Operation 337: one of the three stages (`stage`: "beams", "stairs" or "curtain") over the input's `structure`, with the setup
/// built as operation 461 builds it (attributes, penColours, classifications, properties). Answers the objects, the drawing,
/// the stairs drawn (for "stairs") and the setup's state. `ownPanels` are the guids of the panels their own library parts make.
pub fn probe(input: &Value) -> R<Value> {
    let mut setup = Setup::new(input)?;
    let st = input.get("structure");
    let mut objects: Vec<Value> = Vec::new();
    let mut drawing: Vec<Value> = Vec::new();
    let mut stairs = Value::Undefined;
    match input.get("stage").as_str().unwrap_or("") {
        "beams" => beams_columns_stage(&mut setup, st, input.get("attributes").get("profiles"), &mut objects, &mut drawing)?,
        "stairs" => stairs = Value::Num(stairs_railings_stage(&mut setup, st, &mut drawing)?),
        "curtain" => curtain_walls_probe(&mut setup, st, arr(input.get("ownPanels")), &mut objects)?,
        _ => return Err("no frame stage named".to_string()),
    }
    Ok(Value::Obj(
        Obj::new().set("objects", Value::Arr(objects)).set("drawing", Value::Arr(drawing)).set("stairsDrawn", stairs).set("state", setup.state()).0,
    ))
}
