//! building.ts's archicadSolidOperations and its helpers (operated, joined, boundsOf, volumeOf, closedSolid, wallSolid, slabSolid,
//! sweptSolids), step for step: the solid element operations stage of archicadBuilding, run after archicadObjects and before
//! archicadDrafting (building_doors.rs objects_stages, in the whole-file route only). The booleans are the csg crate's subtract,
//! intersect, union and outward (rodeo_csg, as csg.ts runs them with csg.wasm loaded: no triangle limit). Each element's `made`
//! entries come from Setup::made_as at the same push sites as the TypeScript's setup.madeAs.

use crate::bodies::{flat_prism, prism_faces, P};
use crate::building_cut::{body_faces, with_flat_triangles};
use crate::building_draft::faces_from;
use crate::building_geom::{faces_to_triangles, field, points_of, truthy, M};
use crate::building_setup::{arr, entries_get, Setup};
use crate::building_walls::body_value;
use crate::solid_operations::{cuts, SolidOperation, SolidOperations};
use crate::wall_joints::{cut_face, Joint, JointCut};
use rodeo_format::{js, Obj, Value};
use rodeo_vwx::wall_cut3d::{Frame, Opening};
use std::cell::OnceCell;
use std::collections::{HashMap, HashSet};

/// Corners this near (mm) are one where a solid's triangles are turned to face outward (csg's outward).
pub(crate) const WELD_MM: f64 = 0.01;
/// A cut that takes away less than this (mm³, a cubic centimetre) leaves its element as it was.
const UNCUT_MM3: f64 = 1e3;
/// A wall or slab cut of less than this that shows (mm³, a tenth of a litre: 10 cm square, 1 cm thick) stays a wall or slab.
const UNSEEN_MM3: f64 = 1e5;
/// The largest coordinate a cut is made of (mm; building.ts's MAX_CUT_MM).
const MAX_CUT_MM: f64 = 1e12;
/// The crease angle (20 degrees), as csg.ts gives its cosine to the module.
fn crease_cos() -> f64 {
    js::cos((20.0 * std::f64::consts::PI) / 180.0)
}

/// The element's own solid, as archicadSolidOperations' solidOf gives it: the triangles, the category, and whether it is drawn as a box.
struct Solid {
    tris: Vec<f64>,
    category: Value,
    boxed: bool,
}

/// One step of a target's operations: its operators' solids taken away from it, or only what it shares with them kept.
struct Step {
    subtract: bool,
    cutters: Vec<Vec<f64>>,
}

/// The parts the stage changes: the walls and slabs (left, or cut away), the objects (cut in place, or added) and the openings
/// (pointed at the walls left), with the hosts and slabAt it reads.
pub(crate) struct Parts<'a> {
    pub walls: &'a mut Vec<Value>,
    pub slabs: &'a mut Vec<Value>,
    pub objects: &'a mut Vec<Value>,
    pub openings: &'a mut Vec<Value>,
    pub hosts: &'a [(Value, Value)],
    pub slab_at: &'a [(Value, Value)],
    /// the construction as read: the roofs and walls the trims name
    pub construction: &'a Value,
}

/// An operation, or an element trimmed to a roof as one: the roof, raised by `lift` (mm; 0 for an operation), swept up and taken
/// away, and `ends` (trim_ends) with it.
struct Cut<'a> {
    target: &'a str,
    operator: &'a str,
    subtract: bool,
    sweep: i32,
    lift: f64,
    ends: Vec<Vec<f64>>,
    /// the joined roofs `ends` cut with that the element goes up into
    also: Vec<String>,
}

impl<'a> Cut<'a> {
    fn of(op: &'a SolidOperation) -> Cut<'a> {
        Cut { target: &op.target, operator: &op.operator, subtract: op.subtract, sweep: op.sweep, lift: 0.0, ends: Vec::new(), also: Vec::new() }
    }
}

/// A roof's top this thick (mm) is never cut into by what is trimmed to it, so that its covering always covers.
const ROOF_COVER_MM: f64 = 20.0;
/// How far apart (mm) a trimmed wall's centreline is looked at.
const TRIM_STEP_MM: f64 = 5.0;
/// A stretch of a wall this long (mm) past its roofs' edges, as high as they are, joins its part above them to its part under them.
const STICKS_OUT_MM: f64 = 20.0;

// ---- csg through the crate (csg.ts's subtractMeshes, intersectMeshes, unionMeshes, outward; no limit, as csg.wasm has none) ----

fn subtract_meshes(a: &[f64], cuts: &[Vec<f64>]) -> Option<Vec<f64>> {
    let refs: Vec<&[f64]> = cuts.iter().map(|c| c.as_slice()).collect();
    rodeo_csg::subtract(a, &refs, f64::INFINITY, crease_cos()).map(|m| m.triangles)
}

fn intersect_meshes(meshes: &[&[f64]]) -> Option<Vec<f64>> {
    rodeo_csg::intersect(meshes, f64::INFINITY, crease_cos()).map(|m| m.triangles)
}

fn union_meshes(meshes: &[Vec<f64>]) -> Option<Vec<f64>> {
    let refs: Vec<&[f64]> = meshes.iter().map(|c| c.as_slice()).collect();
    rodeo_csg::union(&refs, f64::INFINITY, crease_cos()).map(|m| m.triangles)
}

// ---- the stage -----------------------------------------------------------------------------------------------------------------

/// archicadSolidOperations (building.ts): each operation's target with its operator taken away, or only what the two share kept,
/// the operator first swept up or down past the target when the operation says so, as Archicad's Solid Element Operations make
/// them, in the order the file keeps them. A target made as bodies is cut in place. A wall or slab is cut as its own solid and made
/// bodies only where the cut shows. `walls`, `slabs` and `openings` are changed in place. An element trimmed to a roof is cut last,
/// by the roof from where it stops in it (trim_reach) upwards; a wall its roofs don't divide stays whole (trim_ends). A wall cropped to
/// roofs (its crops) is cut to their planes first of all, as its own shape.
pub(crate) fn solid_stage(setup: &mut Setup, read: &SolidOperations, parts: Parts<'_>) -> Result<(), String> {
    if read.cuts_nothing() {
        return Ok(());
    }
    let ops = &read.operations;
    let Parts { walls, slabs, objects, openings, hosts, slab_at, construction } = parts;
    let walls_read: HashMap<&str, &Value> = arr(construction.get("walls")).iter().filter_map(|x| x.get("guid").as_str().map(|g| (g, x))).collect();
    // what a wall's own crops take away from it, as its first step (cropOf), and its solid so cut (asCropped)
    let crop_of = |setup: &Setup, guid: &str, tris: &[f64]| -> Result<Vec<Step>, String> {
        let Some(w) = walls_read.get(guid).copied().filter(|w| !arr(w.get("crops")).is_empty()) else { return Ok(Vec::new()) };
        let Some(host) = entries_get(hosts, &Value::Str(guid.to_string())) else { return Ok(Vec::new()) };
        let reach = box_of(tris);
        let foot = setup.elevation(host.get("storey"))?.as_f64().unwrap_or(f64::NAN) + field(w, "bottomOffset") * M;
        let cutters: Vec<Vec<f64>> = crop_cutters(w, foot, reach[5]).into_iter().filter(|c| boxes_meet(&reach, &box_of(c))).collect();
        Ok(if cutters.is_empty() { Vec::new() } else { vec![Step { subtract: true, cutters }] })
    };
    let as_cropped = |setup: &Setup, guid: &str, tris: Vec<f64>| -> Result<Vec<f64>, String> {
        let steps = crop_of(setup, guid, &tris)?;
        Ok(if steps.is_empty() { tris } else { operated(&tris, &steps).unwrap_or(tris) })
    };
    let solid_of = |setup: &Setup, guid: &str, walls: &[Value], slabs: &[Value], objects: &[Value]| -> Result<Option<Solid>, String> {
        let Some(mut s) = solid_of(setup, guid, walls, slabs, objects, hosts, slab_at)? else { return Ok(None) };
        s.tris = as_cropped(setup, guid, s.tris)?;
        Ok(Some(s))
    };
    // each operator's solid, as it was made before any operation cut it (solidOf, for every operator first)
    let mut solids: HashMap<String, Option<Solid>> = HashMap::new();
    for op in ops {
        if !solids.contains_key(&op.operator) {
            let s = solid_of(setup, &op.operator, walls, slabs, objects)?;
            solids.insert(op.operator.clone(), s);
        }
    }
    for t in read.trims.iter().filter(|t| cuts(t)) {
        if !solids.contains_key(&t.roof) {
            let s = solid_of(setup, &t.roof, walls, slabs, objects)?;
            solids.insert(t.roof.clone(), s);
        }
    }
    // each target's operations, in the order the targets first appear (byTarget)
    let mut targets: Vec<(String, Vec<Cut>)> = Vec::new();
    let mut target_at: HashMap<String, usize> = HashMap::new();
    for op in ops {
        if op.target != op.operator {
            into_target(&mut targets, &mut target_at, Cut::of(op));
        }
    }
    // the trims, after the operations, an element's together: the first carries what its roofs cut past their edges
    let by_guid = |list: &'static str| -> HashMap<&str, &Value> { arr(construction.get(list)).iter().filter_map(|x| x.get("guid").as_str().map(|g| (g, x))).collect() };
    let roofs = by_guid("roofs");
    let mut trimmed: Vec<(String, Vec<Cut>)> = Vec::new();
    let mut trimmed_at: HashMap<String, usize> = HashMap::new();
    for t in read.trims.iter().filter(|t| cuts(t)) {
        let (Some(roof), Some(Some(_))) = (roofs.get(t.roof.as_str()), solids.get(&t.roof)) else { continue };
        let lift = trim_reach(setup, roof, walls_read.get(t.target.as_str()).copied());
        into_target(&mut trimmed, &mut trimmed_at, Cut { target: &t.target, operator: &t.roof, subtract: true, sweep: 1, lift, ends: Vec::new(), also: Vec::new() });
    }
    for (target, mut list) in trimmed {
        if let Some(wall) = host_wall(hosts, &target) {
            // the roofs joined to these, and to those joined to them
            let mut seen: Vec<&str> = list.iter().map(|c| c.operator).collect();
            let named = seen.len();
            let mut k = 0;
            while k < seen.len() {
                for (a, b) in &read.joins {
                    let next = if a == seen[k] { b } else if b == seen[k] { a } else { continue };
                    if !seen.contains(&next.as_str()) {
                        seen.push(next);
                    }
                }
                k += 1;
            }
            let mut joined: Vec<(String, Vec<f64>, f64)> = Vec::new();
            for guid in &seen[named..] {
                let Some(roof) = roofs.get(guid) else { continue };
                if !solids.contains_key(*guid) {
                    let made = solid_of(setup, guid, walls, slabs, objects)?;
                    solids.insert(guid.to_string(), made);
                }
                let Some(Some(o)) = solids.get(*guid) else { continue };
                if !o.boxed && !o.tris.is_empty() {
                    joined.push((guid.to_string(), o.tris.clone(), trim_reach(setup, roof, walls_read.get(target.as_str()).copied())));
                }
            }
            let over: Vec<(&[f64], f64)> = list.iter().filter_map(|c| solids.get(c.operator).and_then(|s| s.as_ref()).map(|s| (s.tris.as_slice(), c.lift))).collect();
            // the other roofs that are shown, each with its thickness straight up (roofsBeside), made when they are asked for
            let beside = || -> Result<Vec<(Vec<f64>, f64)>, String> {
                let mut out = Vec::new();
                for x in arr(construction.get("roofs")) {
                    let Some(guid) = x.get("guid").as_str() else { continue };
                    if list.iter().any(|c| c.operator == guid) {
                        continue;
                    }
                    let made;
                    let o = match solids.get(guid) {
                        Some(known) => known.as_ref(),
                        None => {
                            made = solid_of(setup, guid, walls, slabs, objects)?;
                            made.as_ref()
                        }
                    };
                    let Some(o) = o else { continue };
                    if !o.boxed && !category_hidden(setup, &o.category) {
                        out.push((o.tris.clone(), (field(x, "thickness") * M) / js::cos(field(x, "slope"))));
                    }
                }
                Ok(out)
            };
            let partners: Vec<(&[f64], f64)> = joined.iter().map(|(_, tris, lift)| (tris.as_slice(), *lift)).collect();
            match trim_ends(wall, walls, &over, &partners, &beside)? {
                Some(ends) => {
                    list[0].ends = ends;
                    list[0].also = joined.iter().filter(|j| j.2 > 0.0).map(|j| j.0.clone()).collect();
                }
                None => continue,
            }
        }
        for c in list {
            into_target(&mut targets, &mut target_at, c);
        }
    }
    // and the walls only cropped
    for w in arr(construction.get("walls")) {
        let Some(guid) = w.get("guid").as_str() else { continue };
        if !arr(w.get("crops")).is_empty() && entries_get(hosts, &Value::Str(guid.to_string())).is_some() && !target_at.contains_key(guid) {
            target_at.insert(guid.to_string(), targets.len());
            targets.push((guid.to_string(), Vec::new()));
        }
    }

    let mut gone_walls: Vec<usize> = Vec::new();
    let mut gone_slabs: Vec<usize> = Vec::new();
    // each roof's walls that go up into it (trim_reach), as they are cut: the roof gives way to them, or its edge would lie in their faces
    let mut into_roof: Vec<(&str, Vec<Vec<f64>>)> = Vec::new();
    for (target, list) in &targets {
        let at: Vec<usize> = setup.made.get(target).cloned().unwrap_or_default();
        let wall = host_wall(hosts, target);
        let slab = slab_of(slab_at, target);
        if !at.is_empty() {
            for i in at {
                cut_in_place(setup, objects, i, &mut |setup, tris| {
                    let mut steps = crop_of(setup, target, tris)?;
                    steps.extend(steps_of(setup, &solids, list, tris));
                    Ok(steps)
                })?;
            }
            continue;
        }
        if wall.is_none() && slab.is_none() {
            continue;
        }
        // a wall or slab: cut as its own solid, made bodies where the cut shows
        let w: Option<Value> = wall.map(|k| walls[k].clone());
        let s: Option<Value> = slab.map(|k| slabs[k].clone());
        let solid: Vec<f64> = match (&w, &s) {
            (Some(w), _) => wall_solid(w),
            (None, Some(s)) => slab_solid(s),
            (None, None) => continue,
        };
        let own = as_cropped(setup, target, solid.clone())?;
        let mut steps = crop_of(setup, target, &solid)?;
        steps.extend(steps_of(setup, &solids, list, &solid));
        let Some(cut) = operated(&solid, &steps) else {
            setup.approx("solid element operations that couldn't be made are left out");
            continue;
        };
        let lost = volume_of(&solid) - volume_of(&cut);
        if lost < UNCUT_MM3 {
            continue;
        }
        // what is taken away inside a shown operator isn't seen (each subtraction's operator, as it is)
        let mut unseen = 0.0;
        if !steps.iter().any(|st| !st.subtract) {
            for op in list {
                let Some(Some(o)) = solids.get(op.operator) else { continue };
                if o.boxed || category_hidden(setup, &o.category) || !closed_solid(&o.tris) {
                    continue;
                }
                if let Some(shared) = intersect_meshes(&[own.as_slice(), o.tris.as_slice()]) {
                    unseen += volume_of(&shared);
                    // a wall goes up into the roof it is trimmed to (trim_reach): that part of it stays
                    if op.lift != 0.0 {
                        if let Some(stays) = intersect_meshes(&[cut.as_slice(), o.tris.as_slice()]) {
                            unseen -= volume_of(&stays);
                        }
                    }
                }
            }
        }
        if lost - unseen < UNSEEN_MM3 {
            continue;
        }
        let element: &Value = match (&w, &s) {
            (Some(w), _) => w,
            (None, Some(s)) => s,
            (None, None) => continue,
        };
        let material = material_of(element);
        let mut bodies: Vec<Value> = Vec::new();
        if !cut.is_empty() {
            let mut body = Obj::new().set("faces", Value::Arr(faces_from(&cut)));
            if let Some(m) = &material {
                // setup.materials[material]!.color: a material that is not an index of the list throws in the TypeScript
                let index = m.as_f64().unwrap_or(f64::NAN);
                let color = if index.fract() == 0.0 && index >= 0.0 { setup.materials.get(index as usize).map(|mat| mat.get("color").clone()) } else { None };
                let Some(color) = color else { return Err("a material that is not there".to_string()) };
                body = body.set("color", color).set("material", m.clone());
            }
            bodies.push(Value::Obj(body.0));
        }
        if let Some(w) = &w {
            // its doors and windows: each a hole through it, as through any wall made as bodies (cutBodies)
            let wall_index = wall.unwrap_or(0);
            let (sx, sy) = (field(w.get("start"), "x"), field(w.get("start"), "y"));
            let len = js::hypot2(field(w.get("end"), "x") - sx, field(w.get("end"), "y") - sy);
            let len = if len == 0.0 || len.is_nan() { 1.0 } else { len };
            let u = (((field(w.get("end"), "x") - sx) / len), ((field(w.get("end"), "y") - sy) / len));
            let mut holes: Vec<Opening> = Vec::new();
            for o in openings.iter() {
                if !wall_matches(o, wall_index) {
                    continue;
                }
                let along = (field(o.get("at"), "x") - sx) * u.0 + (field(o.get("at"), "y") - sy) * u.1;
                let width = field(o, "width");
                let sill = field(o, "sill");
                holes.push(Opening { a0: along - width / 2.0, a1: along + width / 2.0, z0: sill, z1: sill + field(o, "height") });
            }
            if !holes.is_empty() && !bodies.is_empty() {
                let frame = Frame { sx, sy, ux: u.0, uy: u.1 };
                match crate::building_cut::cut_bodies(&bodies, frame, &holes) {
                    Some(holed) => bodies = holed,
                    None => setup.approx("openings in walls drawn as bodies (not cut)"),
                }
            }
            for op in list {
                for operator in (op.lift != 0.0).then_some(op.operator).into_iter().chain(op.also.iter().map(String::as_str)) {
                    if cut.is_empty() {
                        break;
                    }
                    match into_roof.iter_mut().find(|(roof, _)| *roof == operator) {
                        Some((_, cutters)) => cutters.push(cut.clone()),
                        None => into_roof.push((operator, vec![cut.clone()])),
                    }
                }
            }
            gone_walls.push(wall_index);
            setup.approx("walls cut by solid element operations are bodies, not walls");
        } else {
            gone_slabs.push(slab.unwrap_or(0));
            setup.approx("slabs cut by solid element operations are bodies, not slabs");
        }
        let mut made = Obj::new()
            .set("storey", element.get("storey").clone())
            .set("category", element.get("category").clone())
            .set("name", element.get("name").clone())
            .set("type", element.get("type").clone())
            .set("properties", element.get("properties").clone());
        if !element.get("material").is_undefined() {
            made = made.set("material", element.get("material").clone());
        }
        made = made.set("bodies", Value::Arr(bodies));
        objects.push(Value::Obj(made.0));
    }

    for (roof, cutters) in &into_roof {
        for i in setup.made.get(*roof).cloned().unwrap_or_default() {
            cut_in_place(setup, objects, i, &mut |_, tris| {
                let reach = box_of(tris);
                let near: Vec<Vec<f64>> = cutters.iter().filter(|c| boxes_meet(&reach, &box_of(c))).cloned().collect();
                Ok(if near.is_empty() { Vec::new() } else { vec![Step { subtract: true, cutters: near }] })
            })?;
        }
    }

    // the walls and slabs left, and the openings pointed at the walls left (one in a wall made bodies stands in no wall)
    if !gone_walls.is_empty() {
        let mut index: HashMap<u64, usize> = HashMap::new();
        let mut kept: Vec<Value> = Vec::new();
        for (i, w) in walls.drain(..).enumerate() {
            if !gone_walls.contains(&i) {
                index.insert((i as f64).to_bits(), kept.len());
                kept.push(w);
            }
        }
        *walls = kept;
        for o in openings.iter_mut() {
            let Some(wf) = wall_number(o) else { continue };
            match index.get(&wf.to_bits()) {
                Some(&k) => set_field(o, "wall", Value::Num(k as f64)),
                None => remove_field(o, "wall"),
            }
        }
    }
    if !gone_slabs.is_empty() {
        let mut kept: Vec<Value> = Vec::new();
        for (i, s) in slabs.drain(..).enumerate() {
            if !gone_slabs.contains(&i) {
                kept.push(s);
            }
        }
        *slabs = kept;
    }
    Ok(())
}

/// cutInPlace (building.ts): an element made as bodies, each body cut in place by the steps asked for its triangles, the element no
/// longer one of its type's copies.
fn cut_in_place(setup: &mut Setup, objects: &mut [Value], i: usize, steps_for: &mut dyn FnMut(&mut Setup, &[f64]) -> Result<Vec<Step>, String>) -> Result<(), String> {
    let bodies_in: Vec<Value> = arr(objects[i].get("bodies")).to_vec();
    let mut changed = false;
    let mut bodies: Vec<Value> = Vec::new();
    for b in &bodies_in {
        if truthy(b.get("box")) {
            bodies.push(b.clone());
            continue;
        }
        let tris = outward(&faces_to_triangles(&body_faces(b)), WELD_MM);
        let steps = steps_for(setup, &tris)?;
        let Some(cut) = operated(&tris, &steps) else {
            setup.approx("solid element operations that couldn't be made are left out");
            bodies.push(b.clone());
            continue;
        };
        if (volume_of(&tris) - volume_of(&cut)).abs() < UNCUT_MM3 {
            bodies.push(b.clone());
            continue;
        }
        changed = true;
        if !cut.is_empty() {
            bodies.push(body_with_tris(b, &cut));
        }
    }
    if changed {
        objects[i] = with_bodies(&objects[i], bodies);
    }
    Ok(())
}

/// solidOf for one guid: the element's own solid as it was made (an object's bodies, without those drawn only as their box; a
/// wall's or slab's prism), or None when it wasn't made.
fn solid_of(setup: &Setup, guid: &str, walls: &[Value], slabs: &[Value], objects: &[Value], hosts: &[(Value, Value)], slab_at: &[(Value, Value)]) -> Result<Option<Solid>, String> {
    let at: Vec<usize> = setup.made.get(guid).cloned().unwrap_or_default();
    if !at.is_empty() {
        let mut all: Vec<&Value> = Vec::new();
        for &i in &at {
            all.extend(arr(objects[i].get("bodies")).iter());
        }
        let solid: Vec<&Value> = all.iter().copied().filter(|b| !truthy(b.get("box"))).collect();
        let mut tris: Vec<f64> = Vec::new();
        for b in &solid {
            tris.extend(faces_to_triangles(&body_faces(b)));
        }
        let boxed = solid.is_empty() && !all.is_empty();
        return Ok(Some(Solid { tris: outward(&tris, WELD_MM), category: objects[at[0]].get("category").clone(), boxed }));
    }
    let wall = host_wall(hosts, guid);
    let slab = slab_of(slab_at, guid);
    if let Some(k) = wall {
        return Ok(Some(Solid { tris: wall_solid(&walls[k]), category: walls[k].get("category").clone(), boxed: false }));
    }
    if let Some(k) = slab {
        return Ok(Some(Solid { tris: slab_solid(&slabs[k]), category: slabs[k].get("category").clone(), boxed: false }));
    }
    Ok(None)
}

/// Whether a face looks up (building.ts's faceUp): its Newell normal, made unit length, has a z above 1e-9; a degenerate face
/// looks nowhere. A face is its corners' x, y, z triples in one flat list.
pub(crate) fn face_up(face: &[f64]) -> bool {
    let n = face.len() / 3;
    let (mut nx, mut ny, mut nz) = (0.0_f64, 0.0_f64, 0.0_f64);
    for i in 0..n {
        let j = (i + 1) % n;
        let (ax, ay, az) = (face[3 * i], face[3 * i + 1], face[3 * i + 2]);
        let (bx, by, bz) = (face[3 * j], face[3 * j + 1], face[3 * j + 2]);
        nx += (ay - by) * (az + bz);
        ny += (az - bz) * (ax + bx);
        nz += (ax - bx) * (ay + by);
    }
    let len = (nx * nx + ny * ny + nz * nz).sqrt();
    len > 0.0 && nz / len > 1e-9
}

/// building.ts's splitMeshSurfaces, after the solid stage (solid_stage, or before the objects are streamed when there are no
/// solid operations): each mesh's body's faces that look up are a body painted with the top surface, the others a body painted
/// with the side surface, the top first. A body with faces on one side only stays one body (kept when it looks up, painted with
/// the side surface when it doesn't). The list is taken from setup.mesh_surfaces, which archicadMeshesMorphs' stage fills.
pub(crate) fn split_mesh_surfaces(setup: &mut Setup, objects: &mut [Value]) {
    for (i, top, side) in std::mem::take(&mut setup.mesh_surfaces) {
        let bodies_in: Vec<Value> = arr(objects[i].get("bodies")).to_vec();
        let mut bodies: Vec<Value> = Vec::new();
        for b in &bodies_in {
            let (up, down): (Vec<Vec<f64>>, Vec<Vec<f64>>) = body_faces(b).into_iter().partition(|f| face_up(f));
            if down.is_empty() {
                bodies.push(b.clone());
            } else if up.is_empty() {
                bodies.push(body_value(down, side.clone()));
            } else {
                bodies.push(body_value(up, top.clone()));
                bodies.push(body_value(down, side.clone()));
            }
        }
        set_field(&mut objects[i], "bodies", Value::Arr(bodies));
    }
}

/// A cut added to its target's, in the order the targets first appear.
fn into_target<'a>(targets: &mut Vec<(String, Vec<Cut<'a>>)>, at: &mut HashMap<String, usize>, cut: Cut<'a>) {
    match at.get(cut.target) {
        Some(&k) => targets[k].1.push(cut),
        None => {
            at.insert(cut.target.to_string(), targets.len());
            targets.push((cut.target.to_string(), vec![cut]));
        }
    }
}

/// What a wall's crops take away, as cutters (mm, model z; building.ts's cropCutters): over each plane, across the whole wall, along
/// the stretch it crops. `foot` and `top` are the heights the wall stands from and reaches.
fn crop_cutters(w: &Value, foot: f64, top: f64) -> Vec<Vec<f64>> {
    let (bx, by) = (field(w.get("begin"), "x"), field(w.get("begin"), "y"));
    let (ex, ey) = (field(w.get("end"), "x"), field(w.get("end"), "y"));
    let len = js::hypot2(ex - bx, ey - by);
    if !(len > 0.0) {
        return Vec::new();
    }
    let (ux, uy) = ((ex - bx) / len, (ey - by) / len);
    // past the wall on every side: its thickness, how far it stands off its line, and a metre
    let past = (field(w, "thickness") + field(w.get("faces"), "outside").abs() + 1.0) * M;
    let mut out = Vec::new();
    for crop in arr(w.get("crops")) {
        let n = crop.get("normal");
        let (nx, ny, nz) = (field(n, "x"), field(n, "y"), field(n, "z"));
        let distance = field(crop, "distance");
        let along = crop.get("along");
        let (x0, x1) = if truthy(along) { (js::max(field(along, "from") * M, -past), js::min(field(along, "to") * M, len * M + past)) } else { (-past, len * M + past) };
        if !(x1 > x0) {
            continue;
        }
        let under = [(x0, -past), (x1, -past), (x1, past), (x0, past)].map(|(x, y)| [bx * M + ux * x - uy * y, by * M + uy * x + ux * y, foot + (distance * M - nx * x - ny * y) / nz]);
        let z = under.iter().fold(top, |z, p| js::max(z, p[2])) + 1000.0;
        let over = under.map(|p| [p[0], p[1], z]);
        let mut faces: Vec<Vec<f64>> = vec![under.iter().rev().flatten().copied().collect(), over.concat()];
        for k in 0..4 {
            faces.push([under[k], under[(k + 1) % 4], over[(k + 1) % 4], over[k]].concat());
        }
        out.push(faces_to_triangles(&faces));
    }
    out
}

/// How far above a roof's underside (mm, straight up) an element trimmed to it stops (building.ts's trimReach): a wall goes up
/// through the roof's skins, from the lowest, as long as one of its own building materials cuts theirs (the higher intersection
/// priority), and never into the roof's top ROOF_COVER_MM. 0, the underside, for any other element.
fn trim_reach(setup: &Setup, roof: &Value, wall: Option<&Value>) -> f64 {
    let Some(wall) = wall else { return 0.0 };
    let priority_of = |index: &Value| -> f64 { entries_get(&setup.building_materials, index).map_or(0.0, |b| b.get("priority").as_f64().unwrap_or(0.0)) };
    // each skin's priority and thickness
    let skins_of = |e: &Value| -> Vec<(f64, f64)> {
        match e.get("structure").as_str() {
            Some("composite") => {
                entries_get(&setup.composites, e.get("composite")).map_or(Vec::new(), |c| arr(c.get("skins")).iter().map(|s| (priority_of(s.get("buildingMaterial")), field(s, "thickness") * M)).collect())
            }
            Some("basic") => vec![(priority_of(e.get("buildingMaterial")), field(e, "thickness") * M)],
            _ => Vec::new(),
        }
    };
    let skins = skins_of(roof);
    let mut reach = 0.0;
    for (own, _) in skins_of(wall) {
        let mut up = 0.0;
        for (priority, thickness) in skins.iter().rev() {
            if !(*priority < own) {
                break;
            }
            up += thickness;
        }
        reach = js::max(reach, up);
    }
    js::max(js::min(reach, field(roof, "thickness") * M - ROOF_COVER_MM), 0.0) / js::cos(field(roof, "slope"))
}

/// A roof's underside (building.ts's Underside): its triangles that face down, and the plane of the largest (a corner, and its fall
/// along x and y).
struct Underside<'a> {
    faces: Vec<&'a [f64]>,
    plane: [f64; 5],
}

impl<'a> Underside<'a> {
    fn of(tris: &'a [f64]) -> Underside<'a> {
        let mut faces: Vec<&[f64]> = Vec::new();
        let mut plane = [0.0, 0.0, f64::INFINITY, 0.0, 0.0];
        let mut most = 0.0;
        for t in tris.chunks_exact(9) {
            let (ux, uy, uz) = (t[3] - t[0], t[4] - t[1], t[5] - t[2]);
            let (vx, vy, vz) = (t[6] - t[0], t[7] - t[1], t[8] - t[2]);
            let nz = ux * vy - uy * vx;
            if !(nz < 0.0) {
                continue;
            }
            faces.push(t);
            if -nz > most {
                most = -nz;
                plane = [t[0], t[1], t[2], (uy * vz - uz * vy) / nz, (uz * vx - ux * vz) / nz];
            }
        }
        Underside { faces, plane }
    }

    /// The height of its plane at a point, its faces there or not.
    fn at(&self, x: f64, y: f64) -> f64 {
        let p = &self.plane;
        p[2] - (x - p[0]) * p[3] - (y - p[1]) * p[4]
    }

    /// Whether it is over a point in plan.
    fn over(&self, x: f64, y: f64) -> bool {
        self.faces.iter().any(|t| {
            let a = (t[3] - t[0]) * (y - t[1]) - (t[4] - t[1]) * (x - t[0]);
            let b = (t[6] - t[3]) * (y - t[4]) - (t[7] - t[4]) * (x - t[3]);
            let c = (t[0] - t[6]) * (y - t[7]) - (t[1] - t[7]) * (x - t[6]);
            a <= 0.0 && b <= 0.0 && c <= 0.0
        })
    }
}

/// What the roofs a wall is trimmed to cut away beyond their edges, as cutters (building.ts's trimEnds): nothing, but where the wall's
/// end stands in another wall past the roof's edge, or in the next roof (`beside`, asked for when needed: the other roofs with their
/// thickness) where the two meet, the roof's plane carried on over it. None when the roofs don't divide the wall: it runs out past
/// their edges, higher than they would be there, for more than STICKS_OUT_MM that is in neither. `trimmed_to` and `joined` are each
/// roof's solid and how far above its underside it cuts; where the named roofs don't reach, a roof joined to one cuts instead.
fn trim_ends(wall: usize, walls: &[Value], trimmed_to: &[(&[f64], f64)], joined: &[(&[f64], f64)], beside: &dyn Fn() -> Result<Vec<(Vec<f64>, f64)>, String>) -> Result<Option<Vec<Vec<f64>>>, String> {
    let w = &walls[wall];
    let (sx, sy) = (field(w.get("start"), "x"), field(w.get("start"), "y"));
    let (dx, dy) = (field(w.get("end"), "x") - sx, field(w.get("end"), "y") - sy);
    let long = js::hypot2(dx, dy);
    if !(long > 0.0) {
        return Ok(Some(Vec::new()));
    }
    let top = field(w, "bottom") + field(w, "height");
    // the joined roofs after the named ones: a point under both is the named one's
    let roofs: Vec<(&[f64], f64)> = trimmed_to.iter().chain(joined).copied().collect();
    let unders: Vec<Underside> = roofs.iter().map(|(tris, _)| Underside::of(tris)).collect();
    let z_of = |k: usize, x: f64, y: f64| -> f64 { unders[k].at(x, y) + roofs[k].1 };
    let over = |x: f64, y: f64| -> Option<usize> { unders.iter().position(|u| u.over(x, y)) };
    // whether another wall holds a point's stretch from z up to this wall's top
    let held = |x: f64, y: f64, z: f64| -> bool {
        walls.iter().enumerate().any(|(k, o)| {
            let (bottom, height) = (field(o, "bottom"), field(o, "height"));
            if k == wall || !(z > bottom && top < bottom + height + 1.0) {
                return false;
            }
            let (ox, oy) = (field(o.get("start"), "x"), field(o.get("start"), "y"));
            let (ex, ey) = (field(o.get("end"), "x") - ox, field(o.get("end"), "y") - oy);
            let len = js::hypot2(ex, ey);
            let len = if len == 0.0 || len.is_nan() { 1.0 } else { len };
            let along = ((x - ox) * ex + (y - oy) * ey) / len;
            let across = ((y - oy) * ex - (x - ox) * ey) / len;
            along > 0.0 && along < len && across.abs() < field(o, "thickness") / 2.0
        })
    };
    let n = js::max(1.0, (long / TRIM_STEP_MM).ceil());
    let count = n as usize;
    let at = |i: usize| -> (f64, f64) { (sx + (dx * (i as f64 + 0.5)) / n, sy + (dy * (i as f64 + 0.5)) / n) };
    let roof_at: Vec<Option<usize>> = (0..count).map(|i| at(i)).map(|(x, y)| over(x, y)).collect();
    let mut cutters: Vec<Vec<f64>> = Vec::new();
    let mut out = 0.0;
    let others: OnceCell<Vec<(Vec<f64>, f64)>> = OnceCell::new();
    let others_under: OnceCell<Vec<Underside>> = OnceCell::new();
    // a cutter over samples i up to (not with) j of the wall, from a roof's plane up
    let carried = |roof: usize, i: usize, j: usize| -> Vec<f64> {
        let (a0, a1) = ((long * i as f64) / n - TRIM_STEP_MM, (long * j as f64) / n + TRIM_STEP_MM);
        let h = field(w, "thickness") / 2.0 + 1.0;
        let corner = |a: f64, b: f64| -> P { P { x: sx + (dx * a - dy * b) / long, y: sy + (dy * a + dx * b) / long } };
        let ring = [corner(a0, -h), corner(a1, -h), corner(a1, h), corner(a0, h)];
        outward(&faces_to_triangles(&prism_faces(&ring, &[], &|p| z_of(roof, p.x, p.y), &|_| top + 1000.0)), WELD_MM)
    };
    let mut i = 0;
    while i < count {
        if let Some(under) = roof_at[i] {
            let mut j = i + 1;
            while j < count && roof_at[j] == Some(under) {
                j += 1;
            }
            // the named roofs cut where they are; a joined one only here
            if under >= trimmed_to.len()
                && (i..j).any(|k| {
                    let (x, y) = at(k);
                    top > z_of(under, x, y)
                })
            {
                cutters.push(carried(under, i, j));
            }
            i = j;
            continue;
        }
        // a stretch under none of the roofs, from sample i up to (not with) j: the roof beside it is the one carried on
        let mut j = i;
        while j < count && roof_at[j].is_none() {
            j += 1;
        }
        let next_to = if i > 0 { roof_at[i - 1] } else if j < count { roof_at[j] } else { None };
        let Some(roof) = next_to else { return Ok(Some(Vec::new())) };
        let mut higher = false;
        for k in i..j {
            let (x, y) = at(k);
            let z = z_of(roof, x, y);
            if top <= z {
                continue;
            }
            higher = true;
            if held(x, y, z) {
                continue;
            }
            // whether z is in another roof there, or no more than STICKS_OUT_MM under it
            if others.get().is_none() {
                let _ = others.set(beside()?);
            }
            let list: &[(Vec<f64>, f64)] = others.get().map_or(&[], |l| l.as_slice());
            let unders = others_under.get_or_init(|| list.iter().map(|(tris, _)| Underside::of(tris)).collect());
            let meets = unders.iter().zip(list).any(|(under, (_, thick))| {
                let from = under.at(x, y);
                z > from - STICKS_OUT_MM && z < from + thick && under.over(x, y)
            });
            if !meets {
                out += long / n;
            }
        }
        if higher {
            cutters.push(carried(roof, i, j));
        }
        i = j;
    }
    Ok(if out > STICKS_OUT_MM { None } else { Some(cutters) })
}

/// Triangles raised by `by` (mm).
fn raised(tris: &[f64], by: f64) -> Vec<f64> {
    tris.iter().enumerate().map(|(i, v)| if i % 3 == 2 { v + by } else { *v }).collect()
}

/// The steps of a target's operations: each operator's solid (swept past the target's own extent when the operation says so), with
/// consecutive subtractions in one step.
fn steps_of(setup: &mut Setup, solids: &HashMap<String, Option<Solid>>, list: &[Cut], tris: &[f64]) -> Vec<Step> {
    let bx = bounds_of(tris);
    let reach = box_of(tris);
    let mut steps: Vec<Step> = Vec::new();
    for op in list {
        let Some(Some(o)) = solids.get(op.operator) else {
            setup.approx("solid element operations by elements that weren't made are left out");
            continue;
        };
        if o.boxed || o.tris.is_empty() {
            setup.approx("solid element operations by elements drawn as boxes are left out");
            continue;
        }
        let closed = closed_solid(&o.tris);
        let mut cutters: Vec<Vec<f64>> = if op.sweep != 0 {
            let lifted: Vec<f64>;
            let from: &[f64] = if op.lift != 0.0 {
                lifted = raised(&o.tris, op.lift);
                &lifted
            } else {
                &o.tris
            };
            let ob = bounds_of(from);
            let far = if op.sweep > 0 { js::max(bx.1, ob.1) + 1000.0 } else { js::min(bx.0, ob.0) - 1000.0 };
            let mut swept = swept_solids(from, op.sweep as f64, far, !closed);
            swept.extend(op.ends.iter().cloned());
            swept
        } else if closed {
            vec![o.tris.clone()]
        } else {
            setup.approx("solid element operations by surfaces (not solids) are left out");
            continue;
        };
        // a cutter that doesn't reach into the target's box takes nothing from it: left out of a subtraction only (building.ts)
        if op.subtract {
            cutters.retain(|c| boxes_meet(&reach, &box_of(c)));
        }
        if cutters.is_empty() {
            continue;
        }
        let subtract = op.subtract;
        match steps.last_mut() {
            Some(last) if subtract && last.subtract => last.cutters.extend(cutters),
            _ => steps.push(Step { subtract, cutters }),
        }
    }
    steps
}

/// operated (building.ts): the triangles with each step made (subtract, or intersect with the operators' union); None when one
/// can't be made. With no steps, the triangles as they are.
fn operated(tris: &[f64], steps: &[Step]) -> Option<Vec<f64>> {
    if steps.is_empty() {
        return Some(tris.to_vec());
    }
    if !steps.iter().all(|s| s.cutters.iter().all(|c| cuttable(c))) || !cuttable(tris) {
        return None;
    }
    let mut t: Vec<f64> = tris.to_vec();
    for s in steps {
        if t.is_empty() {
            break;
        }
        if s.subtract {
            t = subtract_meshes(&t, &s.cutters)?;
        } else {
            let with_ = if s.cutters.len() > 1 { union_meshes(&s.cutters)? } else { s.cutters[0].clone() };
            t = intersect_meshes(&[t.as_slice(), with_.as_slice()])?;
        }
    }
    Some(t)
}

/// Whether every coordinate is one a cut can be made of (building.ts's cuttable).
fn cuttable(xs: &[f64]) -> bool {
    xs.iter().all(|x| x.abs() <= MAX_CUT_MM)
}

/// The z range of triangles (mm), (z0, z1): Math.min and Math.max over every third number from the third.
/// The box of triangles (mm): x0, y0, z0, x1, y1, z1 (building.ts's boxOf).
fn box_of(tris: &[f64]) -> [f64; 6] {
    let mut b = [f64::INFINITY, f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY];
    let mut i = 0;
    while i + 2 < tris.len() {
        for k in 0..3 {
            b[k] = js::min(b[k], tris[i + k]);
            b[k + 3] = js::max(b[k + 3], tris[i + k]);
        }
        i += 3;
    }
    b
}

/// Whether two boxes (box_of) overlap by more than WELD_MM along every axis (building.ts's boxesMeet).
fn boxes_meet(a: &[f64; 6], b: &[f64; 6]) -> bool {
    (0..3).all(|k| a[k] < b[k + 3] - WELD_MM && b[k] < a[k + 3] - WELD_MM)
}

fn bounds_of(tris: &[f64]) -> (f64, f64) {
    let mut z0 = f64::INFINITY;
    let mut z1 = f64::NEG_INFINITY;
    let mut i = 2;
    while i < tris.len() {
        z0 = js::min(z0, tris[i]);
        z1 = js::max(z1, tris[i]);
        i += 3;
    }
    (z0, z1)
}

/// The volume triangles enclose (mm³), each turned outward; 0 for none (building.ts's volumeOf).
pub(crate) fn volume_of(tris: &[f64]) -> f64 {
    let mut v = 0.0;
    let mut i = 0;
    while i + 8 < tris.len() {
        let (ax, ay, az) = (tris[i], tris[i + 1], tris[i + 2]);
        let (bx, by, bz) = (tris[i + 3], tris[i + 4], tris[i + 5]);
        let (cx, cy, cz) = (tris[i + 6], tris[i + 7], tris[i + 8]);
        v += ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx);
        i += 9;
    }
    (v / 6.0).abs()
}

/// Whether triangles close round a volume: their sides' areas, each the way it faces, add up to almost nothing (building.ts's
/// closedSolid).
pub(crate) fn closed_solid(tris: &[f64]) -> bool {
    let (mut sx, mut sy, mut sz, mut total) = (0.0, 0.0, 0.0, 0.0);
    let mut i = 0;
    while i + 8 < tris.len() {
        let (ux, uy, uz) = (tris[i + 3] - tris[i], tris[i + 4] - tris[i + 1], tris[i + 5] - tris[i + 2]);
        let (vx, vy, vz) = (tris[i + 6] - tris[i], tris[i + 7] - tris[i + 1], tris[i + 8] - tris[i + 2]);
        let (nx, ny, nz) = (uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
        sx += nx;
        sy += ny;
        sz += nz;
        total += js::hypot3(nx, ny, nz);
        i += 9;
    }
    total > 0.0 && js::hypot3(sx, sy, sz) < 0.01 * total
}

/// endedFaces(w, len, u, n): the faces of a wall whose ends other walls cut: its two faces, and between them a face for each
/// side of its outline.
fn ended_faces(w: &Value, len: f64, u: (f64, f64), n: (f64, f64)) -> Vec<Vec<f64>> {
    let (sx, sy) = (field(w.get("start"), "x"), field(w.get("start"), "y"));
    let (thickness, bottom, height) = (field(w, "thickness"), field(w, "bottom"), field(w, "height"));
    let h = thickness / 2.0;
    let at = |p: (f64, f64), across: f64| [sx + u.0 * p.0 + n.0 * across, sy + u.1 * p.0 + n.1 * across, bottom + p.1];
    let cuts_of = |v: &Value| -> Vec<JointCut> { arr(v).iter().map(|c| JointCut { bottom: field(c, "bottom"), top: field(c, "top"), left: field(c, "left"), right: field(c, "right") }).collect() };
    let both = arr(w.get("ends"));
    let ends: Joint = [both.first().map_or_else(Vec::new, cuts_of), both.get(1).map_or_else(Vec::new, cuts_of)];
    let ring = cut_face(&[(0.0, 0.0), (len, 0.0), (len, height), (0.0, height)], len, &ends);
    let apart = |p: (f64, f64), q: (f64, f64)| p.0 != q.0 || p.1 != q.1;
    let k = ring.right.len();
    // each face without the corners a step puts only on the other
    let own = |r: &[(f64, f64)]| -> Vec<(f64, f64)> { (0..k).filter(|&i| apart(r[i], r[(i + 1) % k])).map(|i| r[i]).collect() };
    let mut faces: Vec<Vec<f64>> = vec![own(&ring.right).into_iter().flat_map(|p| at(p, -h)).collect(), own(&ring.left).into_iter().rev().flat_map(|p| at(p, h)).collect()];
    let middle = |i: usize| ring.over[i].map(|o| at((o.x, o.y), (o.across - 0.5) * thickness));
    for i in 0..k {
        let j = (i + 1) % k;
        let (p, q, a, b) = (ring.right[i], ring.right[j], ring.left[i], ring.left[j]);
        let (mi, mj) = (middle(i), middle(j));
        let (pr, pl, ql, qr) = (at(p, -h), at(a, h), at(b, h), at(q, -h));
        match (mi, mj) {
            // a step whose two sides cross is a triangle each side of the crossing
            (Some(m), Some(_)) if ring.over[i] == ring.over[j] => {
                faces.push([pr, m, qr].concat());
                faces.push([m, pl, ql].concat());
            }
            (None, None) => {
                let mut f = [pr, pl].concat();
                if apart(a, b) {
                    f.extend(ql);
                }
                if apart(p, q) {
                    f.extend(qr);
                }
                faces.push(f);
            }
            _ => {
                let (m, round): ([f64; 3], Vec<[f64; 3]>) = match (mi, mj) {
                    (Some(m), Some(o)) => (m, vec![pl, ql, o, qr, pr]),
                    (Some(m), None) => (m, vec![pl, ql, qr, pr]),
                    (_, m) => (m.unwrap_or(pr), vec![qr, pr, pl, ql]),
                };
                for e in round.windows(2) {
                    faces.push([m, e[0], e[1]].concat());
                }
            }
        }
    }
    faces
}

/// A wall's own solid: its box from its foot to its top along its centreline, its outlined holes through it (cutOuts).
fn wall_solid(w: &Value) -> Vec<f64> {
    let (sx, sy) = (field(w.get("start"), "x"), field(w.get("start"), "y"));
    let (ex, ey) = (field(w.get("end"), "x"), field(w.get("end"), "y"));
    let len = js::hypot2(ex - sx, ey - sy);
    let len = if len == 0.0 || len.is_nan() { 1.0 } else { len };
    let u = ((ex - sx) / len, (ey - sy) / len);
    let n = (-u.1, u.0);
    let thickness = field(w, "thickness");
    let bottom = field(w, "bottom");
    let h = thickness / 2.0;
    let ring: Vec<P> = vec![
        P { x: sx + n.0 * h, y: sy + n.1 * h },
        P { x: sx - n.0 * h, y: sy - n.1 * h },
        P { x: ex - n.0 * h, y: ey - n.1 * h },
        P { x: ex + n.0 * h, y: ey + n.1 * h },
    ];
    let faces = if truthy(w.get("ends")) { ended_faces(w, len, u, n) } else { flat_prism(&ring, &[], bottom, bottom + field(w, "height")) };
    let box_ = outward(&faces_to_triangles(&faces), WELD_MM);
    let holes = arr(w.get("cutOuts"));
    if holes.is_empty() {
        return box_;
    }
    // each hole across the wall: its outline (x along from the start, y up from the foot) through the thickness and past it
    let cuts: Vec<Vec<f64>> = holes
        .iter()
        .map(|hole| {
            let local = faces_to_triangles(&flat_prism(&points_of(hole), &[], -h - 10.0, h + 10.0));
            let mut world: Vec<f64> = Vec::new();
            let mut i = 0;
            while i + 2 < local.len() {
                let (x, y, z) = (local[i], local[i + 1], local[i + 2]);
                world.push(sx + u.0 * x + n.0 * z);
                world.push(sy + u.1 * x + n.1 * z);
                world.push(bottom + y);
                i += 3;
            }
            outward(&world, WELD_MM)
        })
        .collect();
    subtract_meshes(&box_, &cuts).unwrap_or(box_)
}

/// A slab's own solid: its outline and holes from its underside to its top.
fn slab_solid(s: &Value) -> Vec<f64> {
    let holes: Vec<Vec<P>> = arr(s.get("holes")).iter().map(points_of).collect();
    let bottom = field(s, "bottom");
    outward(&faces_to_triangles(&flat_prism(&points_of(s.get("outline")), &holes, bottom, bottom + field(s, "thickness"))), WELD_MM)
}

/// Whether two triangles, seen straight down, lie over each other by more than WELD_MM.
fn over_each_other(a: &[f64; 9], b: &[f64; 9]) -> bool {
    for (p, q) in [(a, b), (b, a)] {
        for k in 0..3 {
            let m = (k + 1) % 3;
            let (nx, ny) = (p[3 * k + 1] - p[3 * m + 1], p[3 * m] - p[3 * k]);
            let len = (nx * nx + ny * ny).sqrt();
            if !(len > 0.0) {
                continue;
            }
            let along = |t: &[f64; 9], i: usize| (t[3 * i] * nx + t[3 * i + 1] * ny) / len;
            let (p0, p1, p2, q0, q1, q2) = (along(p, 0), along(p, 1), along(p, 2), along(q, 0), along(q, 1), along(q, 2));
            let one = js::max(js::max(p0, p1), p2) - js::min(js::min(q0, q1), q2);
            let other = js::max(js::max(q0, q1), q2) - js::min(js::min(p0, p1), p2);
            if js::min(one, other) <= WELD_MM {
                return false;
            }
        }
    }
    true
}

/// A piece's faces in groups that lie clear of each other seen straight down, each in the piece's order: one group for most.
/// A piece that lies over itself (the undersides of a sloping I-beam's flanges, joined by its sloping end) would be swept as
/// a solid that goes through itself, which the csg can't cut with.
fn clear_of_itself(faces: &[[f64; 9]], piece: &[usize]) -> Vec<Vec<usize>> {
    let mut lo = [f64::INFINITY; 2];
    let mut hi = [f64::NEG_INFINITY; 2];
    let boxes: Vec<[f64; 4]> = piece
        .iter()
        .map(|&i| {
            let t = &faces[i];
            let b = [js::min(js::min(t[0], t[3]), t[6]), js::min(js::min(t[1], t[4]), t[7]), js::max(js::max(t[0], t[3]), t[6]), js::max(js::max(t[1], t[4]), t[7])];
            for k in 0..2 {
                lo[k] = js::min(lo[k], b[k]);
                hi[k] = js::max(hi[k], b[k + 2]);
            }
            b
        })
        .collect();
    // only faces in the same cells of a grid over the piece are compared
    let cells = js::min(64.0, (piece.len() as f64).sqrt().ceil());
    let cell = |v: f64, k: usize| -> f64 {
        let span = hi[k] - lo[k];
        let span = if span == 0.0 || span.is_nan() { 1.0 } else { span };
        js::min(cells - 1.0, js::max(0.0, (((v - lo[k]) / span) * cells).floor()))
    };
    let mut out = Vec::new();
    let mut left: Vec<usize> = (0..piece.len()).collect();
    while !left.is_empty() {
        let mut group = Vec::new();
        let mut rest = Vec::new();
        let mut grid: HashMap<usize, Vec<usize>> = HashMap::new();
        for at in left {
            let b = &boxes[at];
            let mut spots = Vec::new();
            let mut x = cell(b[0], 0);
            while x <= cell(b[2], 0) {
                let mut y = cell(b[1], 1);
                while y <= cell(b[3], 1) {
                    spots.push((x * cells + y) as usize);
                    y += 1.0;
                }
                x += 1.0;
            }
            let i = piece[at];
            if spots.iter().any(|s| grid.get(s).is_some_and(|l| l.iter().any(|&j| over_each_other(&faces[i], &faces[j])))) {
                rest.push(at);
                continue;
            }
            group.push(i);
            for s in spots {
                grid.entry(s).or_default().push(i);
            }
        }
        out.push(group);
        left = rest;
    }
    out
}

/// A solid swept up (`dir` 1) to the height `far`, or down (-1) to it, as closed solids whose union is the sweep (building.ts's
/// sweptSolids): each connected piece of its faces that face away from the sweep, its outer edges drawn straight to `far` and its
/// copy there turned over (a piece that lies over itself in parts, clear_of_itself). `open` (a surface, not a solid) takes every face that isn't upright, each turned to face away.
pub(crate) fn swept_solids(tris: &[f64], dir: f64, far: f64, open: bool) -> Vec<Vec<f64>> {
    // the faces that face away from the sweep, each turned that way
    let mut picked: Vec<[f64; 9]> = Vec::new();
    let mut i = 0;
    while i + 8 < tris.len() {
        let t: [f64; 9] = [tris[i], tris[i + 1], tris[i + 2], tris[i + 3], tris[i + 4], tris[i + 5], tris[i + 6], tris[i + 7], tris[i + 8]];
        let (ux, uy, uz) = (t[3] - t[0], t[4] - t[1], t[5] - t[2]);
        let (vx, vy, vz) = (t[6] - t[0], t[7] - t[1], t[8] - t[2]);
        let nz = ux * vy - uy * vx;
        let len = js::hypot3(uy * vz - uz * vy, uz * vx - ux * vz, nz);
        i += 9;
        if !(len > 1e-9) {
            continue;
        }
        let facing = (dir * nz) / len;
        if facing < -1e-6 {
            picked.push(t);
        } else if open && facing > 1e-6 {
            picked.push([t[0], t[1], t[2], t[6], t[7], t[8], t[3], t[4], t[5]]);
        }
    }
    if picked.is_empty() {
        return Vec::new();
    }
    // corners welded at a hundredth of a millimetre; triangles joined where they share a side
    let key = |t: &[f64; 9], k: usize| -> [u64; 3] {
        let mut out = [0u64; 3];
        for (c, slot) in out.iter_mut().enumerate() {
            *slot = (js::round(t[3 * k + c] * 100.0) + 0.0).to_bits();
        }
        out
    };
    let corners: Vec<[[u64; 3]; 3]> = picked.iter().map(|t| [key(t, 0), key(t, 1), key(t, 2)]).collect();
    let side = |a: [u64; 3], b: [u64; 3]| -> ([u64; 3], [u64; 3]) {
        if a <= b {
            (a, b)
        } else {
            (b, a)
        }
    };
    let mut sides: Vec<(([u64; 3], [u64; 3]), Vec<usize>)> = Vec::new();
    let mut side_at: HashMap<([u64; 3], [u64; 3]), usize> = HashMap::new();
    for (i, c) in corners.iter().enumerate() {
        for k in 0..3 {
            let s = side(c[k], c[(k + 1) % 3]);
            match side_at.get(&s) {
                Some(&slot) => sides[slot].1.push(i),
                None => {
                    side_at.insert(s, sides.len());
                    sides.push((s, vec![i]));
                }
            }
        }
    }
    let n = picked.len();
    let mut root: Vec<usize> = (0..n).collect();
    for (_, list) in &sides {
        for k in 1..list.len() {
            let a = find(&mut root, list[k]);
            let b = find(&mut root, list[0]);
            root[a] = b;
        }
    }
    // the pieces, in the order each first appears
    let mut slot_of_root: Vec<usize> = vec![usize::MAX; n];
    let mut pieces: Vec<Vec<usize>> = Vec::new();
    for i in 0..n {
        let r = find(&mut root, i);
        if slot_of_root[r] == usize::MAX {
            slot_of_root[r] = pieces.len();
            pieces.push(Vec::new());
        }
        pieces[slot_of_root[r]].push(i);
    }
    let mut out: Vec<Vec<f64>> = Vec::new();
    for piece in pieces.iter().flat_map(|p| clear_of_itself(&picked, p)) {
        let mut solid: Vec<f64> = Vec::new();
        let own: HashSet<usize> = piece.iter().copied().collect();
        for &i in &piece {
            let t = picked[i];
            // the face, and its copy at `far` turned over
            solid.extend_from_slice(&t);
            solid.extend_from_slice(&[t[0], t[1], far, t[6], t[7], far, t[3], t[4], far]);
            // a side no other face of the piece shares: a wall from it to `far`
            for k in 0..3 {
                let shared = &sides[side_at[&side(corners[i][k], corners[i][(k + 1) % 3])]].1;
                if shared.iter().filter(|j| own.contains(j)).count() > 1 {
                    continue;
                }
                let (ax, ay, az) = (t[3 * k], t[3 * k + 1], t[3 * k + 2]);
                let m = (k + 1) % 3;
                let (bx, by, bz) = (t[3 * m], t[3 * m + 1], t[3 * m + 2]);
                solid.extend_from_slice(&[bx, by, bz, ax, ay, az, ax, ay, far, bx, by, bz, ax, ay, far, bx, by, far]);
            }
        }
        out.push(solid);
    }
    out
}

/// The root of `i` in the union-find (`root`), with its path compressed.
fn find(root: &mut [usize], i: usize) -> usize {
    let mut r = i;
    while root[r] != r {
        r = root[r];
    }
    let mut j = i;
    while root[j] != r {
        let next = root[j];
        root[j] = r;
        j = next;
    }
    r
}

/// archicadSolidOperations' `outward`: the triangles turned to face outward, points within `weld` one.
pub(crate) fn outward(tris: &[f64], weld: f64) -> Vec<f64> {
    rodeo_csg::outward(tris, weld)
}

/// The triangles' body (building.ts's `{ ...b, ...flatTriangles(cut) }`): the body with its faces replaced by the triangles, keeping
/// its other keys (its flat form when it is flat).
fn body_with_tris(b: &Value, tris: &[f64]) -> Value {
    if matches!(b.get("faces"), Value::Undefined) {
        with_flat_triangles(b, tris)
    } else {
        crate::building_draft::with_faces(b, faces_from(tris))
    }
}

/// `{ ...rest, bodies }` with typeKey and placement left out: the object's keys in their order, `bodies` set in its place.
fn with_bodies(obj: &Value, bodies: Vec<Value>) -> Value {
    let mut pairs: Vec<(rodeo_format::Key, Value)> = match obj {
        Value::Obj(kv) => kv.clone(),
        _ => Vec::new(),
    };
    pairs.retain(|(k, _)| k.as_str() != "typeKey" && k.as_str() != "placement");
    match pairs.iter().position(|(k, _)| k.as_str() == "bodies") {
        Some(i) => pairs[i].1 = Value::Arr(bodies),
        None => pairs.push(("bodies".into(), Value::Arr(bodies))),
    }
    Value::Obj(pairs)
}

/// The material an element is cut with: its own, else the first of its components that has one (`??`: null counts as none).
fn material_of(element: &Value) -> Option<Value> {
    let own = element.get("material");
    if !matches!(own, Value::Undefined | Value::Null) {
        return Some(own.clone());
    }
    arr(element.get("components")).iter().find(|c| !c.get("material").is_undefined()).map(|c| c.get("material").clone())
}

/// The index of the wall of a host entry (`hosts.get(guid)?.wall`), None when there is none.
fn host_wall(hosts: &[(Value, Value)], guid: &str) -> Option<usize> {
    let host = entries_get(hosts, &Value::Str(guid.to_string()))?;
    let k = host.get("wall").as_f64()?;
    Some(k as usize)
}

/// The index of the slab of a slabAt entry (`slabAt.get(guid)?.slab`), None when there is none.
fn slab_of(slab_at: &[(Value, Value)], guid: &str) -> Option<usize> {
    let place = entries_get(slab_at, &Value::Str(guid.to_string()))?;
    let k = place.get("slab").as_f64()?;
    Some(k as usize)
}

/// Whether an opening stands in the wall `k` (`o.wall === k`).
fn wall_matches(o: &Value, k: usize) -> bool {
    wall_number(o) == Some(k as f64)
}

/// The wall an opening stands in, as a number (None when it stands in none).
fn wall_number(o: &Value) -> Option<f64> {
    o.get("wall").as_f64()
}

/// Whether a category is hidden (`categories[c]?.hidden`).
fn category_hidden(setup: &Setup, category: &Value) -> bool {
    match category.as_f64() {
        Some(c) if c >= 0.0 => setup.categories.get(c as usize).map_or(false, |cat| truthy(cat.get("hidden"))),
        _ => false,
    }
}

/// Sets a field of an object in its place (or adds it last).
fn set_field(o: &mut Value, key: &str, v: Value) {
    if let Value::Obj(kv) = o {
        match kv.iter().position(|(k, _)| k.as_str() == key) {
            Some(i) => kv[i].1 = v,
            None => kv.push((rodeo_format::Key::Owned(key.to_string()), v)),
        }
    }
}

/// Takes a field out of an object.
fn remove_field(o: &mut Value, key: &str) {
    if let Value::Obj(kv) = o {
        kv.retain(|(k, _)| k.as_str() != key);
    }
}
