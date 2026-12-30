//! building.ts's slabs, roofs, meshes and morphs (slice G6a5, after the walls): archicadSlabs, archicadRoofs and
//! archicadMeshesMorphs, step for step. Each takes the setup state (building_setup.rs) and the construction read's values,
//! and makes what it makes in the order the TypeScript does. The openings that cut the slabs and roofs are building_openings.rs.

use crate::bodies::{area2, prism_faces, terrain_faces, P, V3};
use crate::building_draft::{cut_prisms, rings};
use crate::building_geom::{edge_chains, field, fnum, nums_of, pt_value, pts_value, revolved_faces, revolved_of, swept_ring, truthy, M};
use crate::building_openings::openings_stage;
use crate::building_setup::{arr, map_set, nullish, round3, strict_eq, text_row, Setup};
use crate::building_walls::{body_value, length_row, lowest_corner};
use rodeo_format::{js, Obj, Value};

/// A slab's place: its index in the slabs, and the corner its openings are measured from (mm). The TypeScript's slabAt is a
/// Map by guid; a repeated guid keeps the last entry (see `slab_place`).
#[derive(Clone)]
pub struct SlabAt {
    pub guid: Value,
    pub slab: usize,
    pub origin: P,
}

/// The place of a slab by guid: the last entry with it (a Map keeps the last value set for a key).
pub fn slab_place<'a>(slab_at: &'a [SlabAt], guid: &Value) -> Option<&'a SlabAt> {
    slab_at.iter().rev().find(|s| crate::building_setup::key_eq(&s.guid, guid))
}

/// `round(deg(rad))` as the angle row: (rad * 180) / Math.PI, rounded to a thousandth.
fn angle_row(name: &str, rad: f64) -> Value {
    Value::Obj(Obj::new().set("name", name).set("kind", "angle").set("value", round3((rad * 180.0) / std::f64::consts::PI)).0)
}

/// building.ts's area: the outline's area less its holes', in mm² (rounded to a thousandth).
fn area_row(name: &str, rings: &[Vec<P>]) -> Value {
    let holes = rings[1..].iter().fold(0.0, |s, r| s + area2(r).abs() / 2.0);
    let mm2 = area2(&rings[0]).abs() / 2.0 - holes;
    Value::Obj(Obj::new().set("name", name).set("kind", "area").set("value", round3(mm2)).0)
}

/// `{ ...properties, ...classified }`: the object's own keys, then the classified ones set over them.
pub(crate) fn with_classified(props: Obj, classified: &Value) -> Value {
    let mut o = props;
    if let Value::Obj(entries) = classified {
        for (k, v) in entries {
            o.put(k.clone(), v.clone());
        }
    }
    Value::Obj(o.0)
}

/// A point of a list of plan points (x, y) read from the construction's Value, as mm (`p.x * M`).
fn mm_point(p: &Value) -> P {
    P { x: field(p, "x") * M, y: field(p, "y") * M }
}

/// Items of a value (an array), as the TypeScript's `for (x of list)`: none when the list is missing.
fn items(v: &Value) -> &[Value] {
    arr(v)
}

/// The setup's state for a missing `surfaces[0]`: the TypeScript reads `.index` of undefined and throws, so the module hands over.
fn surface0<'a>(v: &'a Value) -> Result<&'a Value, String> {
    match v.at(0) {
        Value::Undefined => Err(rodeo_format::wasm::to_typescript("a surface list with no first surface")),
        s => Ok(s),
    }
}

/// archicadSlabs's stage: each slab on a story as a slab (its outline, holes, bottom, thickness, components and material),
/// and where each one's openings are measured from. Returns the slabs and their places (`slabAt`).
pub fn slabs_stage(setup: &mut Setup, slabs_in: &[Value]) -> Result<(Vec<Value>, Vec<SlabAt>), String> {
    let mut slabs: Vec<Value> = Vec::new();
    let mut slab_at: Vec<SlabAt> = Vec::new();
    for s in slabs_in {
        let storey = setup.story_of(s.get("floor"), s.get("story"));
        if matches!(storey, Value::Null) {
            continue;
        }
        let outline = rings(s.get("outline"));
        let thickness = field(s, "thickness");
        if outline.is_empty() || thickness <= 0.0 {
            setup.skip("slabs with no outline", 1.0);
            continue;
        }
        let top_m = field(s, "top");
        let top = fnum(&setup.elevation(&storey)?) + top_m * M;
        let category = setup.category_of(s.get("layer"))?;
        let structure = s.get("structure");
        let building_material = s.get("buildingMaterial");
        let composite = s.get("composite");
        let id = s.get("id").clone();
        let type_name = setup.type_of(structure, building_material, composite)?;
        let props = with_classified(
            Obj::new().set(
                "Archicad Slab",
                Value::Arr(vec![text_row("Element ID", id.clone()), length_row("Thickness", thickness), length_row("Top", top_m), area_row("Area", &outline)]),
            ),
            &setup.classified(s.get("guid"))?,
        );
        let surfaces_top = s.get("surfaces").get("top");
        let components = setup.components_of(structure, composite)?;
        let own = if strict_eq(structure, &Value::Str("basic".to_string())) { setup.material_of_building(building_material) } else { Value::Undefined };
        let material = if truthy(surfaces_top.get("overridden")) { setup.material_of_surface(surfaces_top.get("index")) } else { own.clone() };
        // its edges and underside: their own surface where it overrides, else its building material's (a composite's thickest
        // skin's for the edges, its lowest skin's for the underside), given where they show another than its top
        let skins = arr(&components);
        let face = if nullish(&material) { skins.first().map_or(Value::Undefined, |c| c.get("material").clone()) } else { material.clone() };
        let other = |m: Value| if nullish(&m) || strict_eq(&m, &face) { None } else { Some(m) };
        let of = |setup: &Setup, name: &str, skin: Option<&Value>| {
            let surface = s.get("surfaces").get(name);
            if truthy(surface.get("overridden")) {
                setup.material_of_surface(surface.get("index"))
            } else {
                skin.map_or_else(|| own.clone(), |c| c.get("material").clone())
            }
        };
        let thickest = skins.iter().reduce(|a, b| if field(b, "thickness") > field(a, "thickness") { b } else { a });
        let sides = other(of(setup, "side", thickest));
        let underside = other(of(setup, "bottom", skins.last()));
        let holes = if outline.len() > 1 { Value::Arr(outline[1..].iter().map(|h| pts_value(h.clone())).collect()) } else { Value::Undefined };
        let mut slab = Obj::new()
            .set("storey", storey.clone())
            .set("category", category)
            .set("name", id)
            .set("type", type_name)
            .set("properties", props)
            .set("material", material)
            .set("outline", pts_value(outline[0].clone()))
            .set("holes", holes)
            .set("bottom", round3(top - thickness * M))
            .set("thickness", round3(thickness * M))
            .set("components", components);
        if let Some(m) = sides {
            slab = slab.set("sides", m);
        }
        if let Some(m) = underside {
            slab = slab.set("underside", m);
        }
        slabs.push(Value::Obj(slab.0));
        // the corner its openings are measured from: the lowest-numbered vertex of its outline's first contour
        if let Some(first) = lowest_corner(s.get("outline")) {
            slab_at.push(SlabAt { guid: s.get("guid").clone(), slab: slabs.len() - 1, origin: first });
        }
    }
    Ok((slabs, slab_at))
}

/// A roof's outline drawn, as draw(storey, category, shape, outlineAttrs) makes its item (no gradient, line or symbol).
pub fn roof_drawing(storey: &Value, category: &Value, outline: &[P]) -> Value {
    Value::Obj(
        Obj::new()
            .set("storey", storey.clone())
            .set("category", category.clone())
            .set("shape", Value::Obj(Obj::new().set("kind", "polygon").set("points", pts_value(outline.to_vec())).set("closed", true).0))
            .set("attrs", Value::Obj(Obj::new().set("fillPattern", 0.0).0))
            .0,
    )
}

/// archicadRoofs's stage: each roof is a body (its underside rising from its pivot line, cut by its openings), added to
/// `objects`, and its outline is drawn into `drawing`. `cutters` holds each roof's openings' rings by its guid.
pub fn roofs_stage(setup: &mut Setup, roofs: &[Value], cutters: &[(Value, Vec<Vec<V3>>)], objects: &mut Vec<Value>, drawing: &mut Vec<Value>) -> Result<(), String> {
    for roof in roofs {
        let storey = setup.story_of(roof.get("floor"), roof.get("story"));
        if matches!(storey, Value::Null) {
            continue;
        }
        let outline = rings(roof.get("outline"));
        let pivot = roof.get("pivot");
        let b = mm_point(pivot.get("begin"));
        let e = mm_point(pivot.get("end"));
        let len = js::hypot2(e.x - b.x, e.y - b.y);
        let thickness = field(roof, "thickness");
        if outline.is_empty() || len == 0.0 || len.is_nan() || thickness < 0.0 {
            setup.skip("roofs with no outline", 1.0);
            continue;
        }
        // the underside rises from the pivot line on the roof's side of it
        let side = field(roof, "side");
        let n = P { x: (-(e.y - b.y) / len) * side, y: ((e.x - b.x) / len) * side };
        let rise = js::tan(field(roof, "slope"));
        let pivot_height = fnum(&setup.elevation(&storey)?) + field(roof, "level") * M;
        let under = |p: P| pivot_height + rise * ((p.x - b.x) * n.x + (p.y - b.y) * n.y);
        // a roof of no thickness (a plane the project keeps as a roof) is a millimetre thick
        if thickness == 0.0 {
            setup.approx("roofs of no thickness are 1 mm thick");
        }
        let depth = js::max(thickness * M, 1.0) / js::cos(field(roof, "slope"));
        let category = setup.category_of(roof.get("layer"))?;
        let faces = prism_faces(&outline[0], &outline[1..], &|p| under(p), &|p| under(p) + depth);
        // its openings (a skylight's shaft) are taken out through the whole roof, as a slab's are through its thickness
        let roof_guid = roof.get("guid");
        let cut_rings: Option<&Vec<Vec<V3>>> = cutters.iter().find(|(g, _)| crate::building_setup::key_eq(g, roof_guid)).map(|(_, c)| c);
        let first = surface0(roof.get("surfaces"))?;
        let paint = setup.top_paint(roof, first)?;
        let mut bodies: Vec<Value> = vec![body_value(faces.clone(), paint)];
        if let Some(cuts) = cut_rings.filter(|c| !c.is_empty()) {
            let heights: Vec<f64> = faces.iter().flat_map(|f| f.iter().enumerate().filter(|(i, _)| i % 3 == 2).map(|(_, &z)| z)).collect();
            let (lo, hi) = (js::min_of(&heights), js::max_of(&heights));
            let prisms: Vec<Vec<f64>> = cuts.iter().filter_map(|ring| swept_ring(ring, [0.0, 0.0, 1.0], lo - M, hi + M)).collect();
            let cut = if prisms.len() == cuts.len() { cut_prisms(&bodies, &prisms) } else { None };
            match cut {
                Some(c) => bodies = c,
                None => setup.skip("openings in elements other than walls and slabs (not cut)", cuts.len() as f64),
            }
        }
        let type_name = setup.type_of(roof.get("structure"), roof.get("buildingMaterial"), roof.get("composite"))?;
        let id = roof.get("id").clone();
        let props = with_classified(
            Obj::new().set(
                "Archicad Roof",
                Value::Arr(vec![
                    text_row("Element ID", id.clone()),
                    length_row("Thickness", thickness),
                    angle_row("Slope", field(roof, "slope")),
                    length_row("Pivot Height", field(roof, "level")),
                ]),
            ),
            &setup.classified(roof_guid)?,
        );
        let material = setup.top_material(roof, first);
        objects.push(Value::Obj(
            Obj::new()
                .set("storey", storey.clone())
                .set("category", category.clone())
                .set("name", id)
                .set("type", type_name)
                .set("properties", props)
                .set("material", material)
                .set("bodies", Value::Arr(bodies))
                .0,
        ));
        setup.made_as(roof_guid, objects.len() - 1);
        drawing.push(roof_drawing(&storey, &category, &outline[0]));
    }
    Ok(())
}

/// The number at `i` of a list of numbers, NaN past its end (a typed array's undefined) or at a non-index.
fn at_index(list: &[f64], i: f64) -> f64 {
    if i >= 0.0 && i.fract() == 0.0 && (i as usize) < list.len() {
        list[i as usize]
    } else {
        f64::NAN
    }
}

/// archicadMeshesMorphs's stage: each mesh is its terrain's faces, and each morph a body per surface (or its edges as lines),
/// added to `objects` in the TypeScript's order (the meshes first).
pub fn meshes_morphs_stage(setup: &mut Setup, c: &Value, objects: &mut Vec<Value>) -> Result<(), String> {
    for m in items(c.get("meshes")) {
        let storey = setup.story_of(m.get("floor"), m.get("story"));
        if matches!(storey, Value::Null) {
            continue;
        }
        let level = fnum(&setup.elevation(&storey)?) + field(m, "level") * M;
        let to_mm = |p: &Value| -> V3 { [field(p, "x") * M, field(p, "y") * M, level + field(p, "z") * M] };
        let outline: Vec<Vec<V3>> = items(m.get("outline")).iter().map(|ring| items(ring).iter().map(to_mm).collect()).collect();
        let inner: Vec<V3> = items(m.get("points")).iter().map(to_mm).collect();
        let floor = level - field(m, "skirt") * M;
        let cache = m.get("cacheTriangles");
        let triangles: Option<Vec<[V3; 3]>> = match cache {
            Value::Undefined | Value::Null => None,
            list => {
                let mut out = Vec::new();
                for t in items(list) {
                    let pts = items(t);
                    if pts.len() != 3 {
                        return Err(rodeo_format::wasm::to_typescript("a cached triangle that is not three points"));
                    }
                    out.push([to_mm(&pts[0]), to_mm(&pts[1]), to_mm(&pts[2])]);
                }
                Some(out)
            }
        };
        let faces = terrain_faces(&outline, &inner, floor, triangles.as_deref());
        if faces.is_empty() {
            setup.skip("meshes with no outline", 1.0);
            continue;
        }
        let category = setup.category_of(m.get("layer"))?;
        let id = m.get("id").clone();
        let props = with_classified(
            Obj::new().set("Archicad Mesh", Value::Arr(vec![text_row("Element ID", id.clone()), length_row("Level", field(m, "level")), length_row("Skirt", field(m, "skirt"))])),
            &setup.classified(m.get("guid"))?,
        );
        // a mesh's surfaces are plain numbers (a packed number list from the read, or an array): the top (the first) and the
        // side (the second), or none; one that doesn't override gives way to the building material's
        let surface_at = |setup: &Setup, k: usize| -> Value {
            let stored = match m.get("surfaces").nums() {
                Some(list) => list.get(k).map_or(Value::Undefined, |s| Value::Num(*s)),
                None => m.get("surfaces").at(k).clone(),
            };
            if matches!(m.get("overridden").at(k), Value::Bool(false)) {
                let own = setup.surface_of_building(m.get("buildingMaterial"));
                if !matches!(own, Value::Undefined | Value::Null) {
                    return own;
                }
            }
            stored
        };
        let (top_surface, side_surface) = (surface_at(setup, 0), surface_at(setup, 1));
        let paint = setup.paint_of(&top_surface)?;
        objects.push(Value::Obj(
            Obj::new()
                .set("storey", storey.clone())
                .set("category", category)
                .set("name", id)
                .set("type", "Mesh")
                .set("properties", props)
                .set("bodies", Value::Arr(vec![body_value(faces, paint)]))
                .0,
        ));
        setup.made_as(m.get("guid"), objects.len() - 1);
        // the meshes whose surfaces differ and whose side paints: split after the solid operations (split_mesh_surfaces)
        let side = setup.paint_of(&side_surface)?;
        if !strict_eq(&top_surface, &side_surface) && matches!(&side, Value::Obj(kv) if !kv.is_empty()) {
            let top_paint = setup.paint_of(&top_surface)?;
            setup.mesh_surfaces.push((objects.len() - 1, top_paint, side));
        }
    }
    for m in items(c.get("morphs")) {
        let storey = setup.story_of(m.get("floor"), m.get("story"));
        if matches!(storey, Value::Null) {
            continue;
        }
        let z0 = fnum(&setup.elevation(&storey)?);
        // a body per surface, in the order the surfaces first appear
        let p = nums_of(m.get("positions"));
        let tri = nums_of(m.get("triangles"));
        let tri_surfaces = nums_of(m.get("triangleSurfaces"));
        let mut by_surface: Vec<(f64, Vec<Vec<f64>>)> = Vec::new();
        let mut t = 0usize;
        while t < tri.len() {
            let mut face: Vec<f64> = Vec::new();
            for k in 0..3 {
                let v = at_index(&tri, (t + k) as f64);
                face.push(at_index(&p, 3.0 * v) * M);
                face.push(at_index(&p, 3.0 * v + 1.0) * M);
                face.push(z0 + at_index(&p, 3.0 * v + 2.0) * M);
            }
            let s = at_index(&tri_surfaces, (t / 3) as f64);
            let s = if s.is_nan() { -1.0 } else { s };
            match by_surface.iter_mut().find(|(k, _)| *k == s) {
                Some((_, faces)) => faces.push(face),
                None => by_surface.push((s, vec![face])),
            }
            t += 3;
        }
        let id = m.get("id").clone();
        if by_surface.is_empty() {
            // a morph of edges only (Jooste's section outlines): its edges as 3D polygons
            let edges = nums_of(m.get("edges"));
            let lines: Vec<Value> = edge_chains(&edges)
                .into_iter()
                .map(|(chain, closed)| {
                    let mut points: Vec<f64> = Vec::new();
                    for &v in &chain {
                        points.push(at_index(&p, 3.0 * v) * M);
                        points.push(at_index(&p, 3.0 * v + 1.0) * M);
                        points.push(z0 + at_index(&p, 3.0 * v + 2.0) * M);
                    }
                    Value::Obj(Obj::new().set("points", Value::Nums(points)).set("closed", closed).0)
                })
                .collect();
            if lines.is_empty() {
                setup.skip("morphs with no body", 1.0);
                continue;
            }
            let category = setup.category_of(m.get("layer"))?;
            let props = with_classified(Obj::new().set("Archicad Morph", Value::Arr(vec![text_row("Element ID", id.clone())])), &setup.classified(m.get("guid"))?);
            objects.push(Value::Obj(
                Obj::new()
                    .set("storey", storey.clone())
                    .set("category", category)
                    .set("name", id)
                    .set("type", "Morph")
                    .set("properties", props)
                    .set("bodies", Value::Arr(Vec::new()))
                    .set("lines", Value::Arr(lines))
                    .0,
            ));
            continue;
        }
        if truthy(m.get("failedPolygons")) {
            setup.approx("some morph faces couldn't be read");
        }
        let category = setup.category_of(m.get("layer"))?;
        let props = with_classified(Obj::new().set("Archicad Morph", Value::Arr(vec![text_row("Element ID", id.clone())])), &setup.classified(m.get("guid"))?);
        let mut bodies: Vec<Value> = Vec::new();
        for (s, faces) in by_surface {
            let paint = setup.paint_of(&if s >= 0.0 { Value::Num(s) } else { setup.surface_of_building(m.get("buildingMaterial")) })?;
            bodies.push(body_value(faces, paint));
        }
        objects.push(Value::Obj(
            Obj::new()
                .set("storey", storey.clone())
                .set("category", category)
                .set("name", id)
                .set("type", "Morph")
                .set("properties", props)
                .set("bodies", Value::Arr(bodies))
                .0,
        ));
        setup.made_as(m.get("guid"), objects.len() - 1);
    }
    Ok(())
}

/// What the stages after the walls leave: the slabs, the slabAt Map (by guid, its values `{ slab, origin }`) and the roofs'
/// drawing items (draw's items, in the order the roofs are drawn).
pub struct After {
    pub slabs: Vec<Value>,
    pub slab_at: Vec<(Value, Value)>,
    pub drawing: Vec<Value>,
}

/// archicadShells (building.ts) after the meshes and morphs: a revolved shell on a story is its profile turned about its axis
/// (revolvedFaces), a body of its faces with the paint of its first surface; an extruded or ruled shell, or one on no story,
/// is skipped. A shell whose surfaces list is empty makes the TypeScript throw, so the module hands over.
pub fn shells_stage(setup: &mut Setup, c: &Value, objects: &mut Vec<Value>) -> Result<(), String> {
    for sh in items(c.get("shells")) {
        let storey = setup.story_of(sh.get("floor"), sh.get("story"));
        let faces = if matches!(storey, Value::Null) {
            None
        } else {
            let z0 = fnum(&setup.elevation(&storey)?);
            let rv = revolved_of(sh.get("revolved"));
            let m = nums_of(sh.get("matrix"));
            revolved_faces(rv.as_ref(), &m, z0)
        };
        let faces = match faces {
            Some(f) if !f.is_empty() => f,
            _ => {
                setup.skip("shells (only revolved ones are read)", 1.0);
                continue;
            }
        };
        let rv = sh.get("revolved");
        if truthy(rv) && !truthy(rv.get("closed")) {
            setup.approx("open shell profiles are revolved as thin surfaces");
        }
        let category = setup.category_of(sh.get("layer"))?;
        let kind = setup.type_of(sh.get("structure"), sh.get("buildingMaterial"), sh.get("composite"))?;
        let props = with_classified(
            Obj::new().set("Archicad Shell", Value::Arr(vec![text_row("Element ID", sh.get("id").clone()), length_row("Thickness", field(sh, "thickness"))])),
            &setup.classified(sh.get("guid"))?,
        );
        let first = surface0(sh.get("surfaces"))?;
        let material = setup.top_material(sh, first);
        let paint = setup.top_paint(sh, first)?;
        objects.push(Value::Obj(
            Obj::new()
                .set("storey", storey.clone())
                .set("category", category)
                .set("name", sh.get("id").clone())
                .set("type", Value::Str(kind))
                .set("properties", props)
                .set("material", material)
                .set("bodies", Value::Arr(vec![body_value(faces, paint)]))
                .0,
        ));
        setup.made_as(sh.get("guid"), objects.len() - 1);
    }
    Ok(())
}

/// archicadBuilding's stages after the walls, in its order: the slabs, the openings that cut the walls, slabs and roofs, the
/// roofs, then the meshes and morphs and the shells. `walls` and `objects` are the walls stage's (changed in place), `hosts` its hosts.
pub fn stages_after_walls(setup: &mut Setup, c: &Value, databases: &[(Value, Value)], walls: &mut Vec<Value>, hosts: &[(Value, Value)], objects: &mut Vec<Value>) -> Result<After, String> {
    let (mut slabs, places) = slabs_stage(setup, arr(c.get("slabs")))?;
    let cutters = openings_stage(setup, c, databases, walls, hosts, &mut slabs, &places, objects)?;
    let mut drawing: Vec<Value> = Vec::new();
    roofs_stage(setup, arr(c.get("roofs")), &cutters, objects, &mut drawing)?;
    meshes_morphs_stage(setup, c, objects)?;
    shells_stage(setup, c, objects)?;
    let mut slab_at: Vec<(Value, Value)> = Vec::new();
    for place in &places {
        map_set(&mut slab_at, place.guid.clone(), Value::Obj(Obj::new().set("slab", place.slab as f64).set("origin", pt_value(place.origin)).0));
    }
    Ok(After { slabs, slab_at, drawing })
}
