//! building.ts's archicadDoorsWindows (slice G6c6 step 1): the doors and windows in walls, placed in their host wall, drawn by their
//! library part's runs (run_of.rs) or as boxes, their plan symbols or footprints drawn, and the holes they cut in the walls that
//! are bodies cut into those bodies once all are known. Operation 338 (`probe`) runs the file's chain (the walls stage, the stages
//! after it, the beams, stairs and curtain walls) and then this stage, as archicadBuilding's order gives them.

use crate::attributes::read_attributes;
use crate::building_drafting::{after_objects, DraftParts};
use crate::building_placed::{out_value, placed_stage, placed_tail, ObjectSink, PlacedOut, Sources, Streamed};
use crate::drafting::read_drafting;
use crate::renovation::{add_layers, put_on_layers, read_renovation, Renovation};
use crate::bodies::{box_faces, P, V3};
use crate::building_cut::cut_bodies;
use crate::building_draft::cut_prisms;
use crate::building_frame::{curtain_parts, curtain_walls_stage, frame_stages};
use crate::building_placed::own_panel_object;
use crate::building_geom::{fnum, pt_value, pts_value, swept_ring, truthy};
use crate::building_openings::OPENING_NOT_CUT;
use crate::building_setup::{arr, text_row, Setup};
use crate::building_solid::{outward, solid_stage, split_mesh_surfaces, Parts, WELD_MM};
use crate::slab_edges::slab_edges_stage;
use crate::solid_operations::SolidOperations;
use crate::building_slabs::stages_after_walls;
use crate::building_walls::{along_wall, footprint, length_row, opening_centre, walls_stage_of, Stage};
use crate::classifications::read_classifications_value;
use crate::construction_openings::{construction_value, read_construction};
use crate::gdl_host::{frame_setting, opening_stand, part_in, Library};
use crate::geometry::FONT_SIZE;
use crate::gdl_parts::{part_key, part_lines, part_plan, Frame, PlanLook};
use crate::host_read::{arch_read_of, files_of, host_read_of, host_read_without_objects, record_of};
use crate::libparts::{owned_library, OwnedLibFile};
use crate::libparts_read::{read_lib_parts_indexed, units_of, PartTable};
use crate::objects::{objects_in_file, wanted_of, Objects};
use crate::properties::read_properties_value;
use crate::run_of::{gdl_property, object_key, opening_key, part_bodies_of, ran_clean, RunOf};
use crate::structure_read::read_structure;
use rodeo_format::{js, wasm::to_typescript, Obj, Value};
use rodeo_vwx::wall_cut3d::{Frame as CutFrame, Opening as CutOpening};

type R<T> = Result<T, String>;

/// building.ts's M (millimetres in a metre) and 2 * PLAN_SCALE * FONT_SIZE (the plan's text height).
const MM: f64 = 1000.0;
const TEXT_HEIGHT: f64 = 200.0 * FONT_SIZE;

/// building.ts's round: Math.round to three decimals.
fn round3(v: f64) -> f64 {
    js::round(v * 1000.0) / 1000.0
}

/// Whether two values are the same text (a Map keyed by guid or id compares them so).
fn text_eq(a: &Value, b: &Value) -> bool {
    matches!((a.as_str(), b.as_str()), (Some(x), Some(y)) if x == y)
}

/// `o.libPart?.name ?? ""`: the library part's name, or the empty text.
pub(crate) fn lib_name(o: &Value, table: &PartTable) -> Value {
    let lib = table.lib_part(o);
    if !truthy(lib) {
        return Value::Str(String::new());
    }
    match lib.get("name") {
        Value::Undefined | Value::Null => Value::Str(String::new()),
        n => n.clone(),
    }
}

/// archicadObjects' gdlSet: the parameters that are properties, under the part's name (trimmed; "Library Part" when empty).
pub(crate) fn gdl_set(name: &Value, params: &Value) -> Option<(String, Value)> {
    let props: Vec<Value> = arr(params).iter().filter_map(gdl_property).collect();
    if props.is_empty() {
        return None;
    }
    let trimmed = js::trim(name.as_str().unwrap_or("")).to_string();
    let key = if trimmed.is_empty() { "Library Part".to_string() } else { trimmed };
    Some((key, Value::Arr(props)))
}

/// archicadObjects' look: a surface's material as the body's colour, material and opacity; `{}` when it has none.
pub(crate) fn look_of(setup: &Setup, material: f64) -> Value {
    let i = setup.material_of_surface(&Value::Num(material));
    if matches!(i, Value::Undefined | Value::Null) {
        return Value::Obj(Obj::new().0);
    }
    let m = setup.materials.get(fnum(&i) as usize).cloned().unwrap_or(Value::Undefined);
    let mut o = Obj::new().set("color", m.get("color").clone()).set("material", i.clone());
    let t = m.get("transparency");
    if truthy(t) {
        o = o.set("opacity", js::round(100.0 * (1.0 - fnum(t))));
    }
    Value::Obj(o.0)
}

/// archicadObjects' planLook.fill: a hatch is drawn as its background, a solid fill in its pen; None when it has no colour.
pub(crate) fn plan_fill(setup: &Setup, kinds: &[(Value, Value)], pattern: f64, pen: f64, background: f64) -> Option<Value> {
    let found = kinds.iter().find(|(k, _)| {
        let x = fnum(k);
        x == pattern || (x.is_nan() && pattern.is_nan())
    });
    let kind = match found {
        None | Some((_, Value::Undefined)) | Some((_, Value::Null)) => Value::Str("solid".to_string()),
        Some((_, k)) => k.clone(),
    };
    let c = if kind.as_str() == Some("solid") {
        setup.color_of_pen(&Value::Num(pen))
    } else if background >= 0.0 {
        setup.color_of_pen(&Value::Num(background))
    } else {
        Value::Undefined
    };
    if matches!(c, Value::Undefined) {
        return None;
    }
    Some(Value::Obj(Obj::new().set("fillPattern", 1.0).set("fillFore", c.clone()).set("fillBack", c).0))
}

/// building.ts's STAND_IN_JAMB and STAND_IN_FRAME_DEPTH (mm), and its colours when the project has no surface for a part's
/// parameter (0..1, as a body's colour is).
const STAND_IN_JAMB: f64 = 60.0;
const STAND_IN_FRAME_DEPTH: f64 = 80.0;
const STAND_IN_FRAME_RGB: [f64; 3] = [235.0 / 255.0, 235.0 / 255.0, 235.0 / 255.0];
const STAND_IN_GLASS_RGB: [f64; 3] = [180.0 / 255.0, 205.0 / 255.0, 220.0 / 255.0];

/// A colour as a body's `color` value.
fn rgb_value(c: [f64; 3]) -> Value {
    Value::Obj(Obj::new().set("r", c[0]).set("g", c[1]).set("b", c[2]).0)
}

/// The number a part's parameter holds (a GDL material parameter's surface index), undefined when it has none or isn't a number.
fn surface_param(params: &Value, name: &str) -> Value {
    let want: Vec<u16> = name.encode_utf16().collect();
    match arr(params).iter().find(|p| units_of(p.get("name")) == want).map(|p| p.get("value").clone()) {
        Some(Value::Num(x)) if x.is_finite() => Value::Num(x),
        _ => Value::Undefined,
    }
}

/// building.ts's paintOfParam: the colour and material of the surface a part's parameter names, or the fallback colour when the
/// project has no such surface.
fn paint_of_param(setup: &Setup, params: &Value, name: &str, fallback: [f64; 3]) -> R<Value> {
    let p = setup.paint_of(&surface_param(params, name))?;
    if matches!(p.get("color"), Value::Undefined) {
        Ok(Value::Obj(Obj::new().set("color", rgb_value(fallback)).0))
    } else {
        Ok(p)
    }
}

/// building.ts's standInOf: a door's or window's plain stand-in in its part frame (mm), its bodies and its plan shapes. See there.
fn stand_in_of(kind: &str, f: &Frame, width: f64, height: f64, t: f64, frame_paint: &Value, inside_paint: &Value) -> (Vec<Value>, Vec<Value>) {
    let at = |x: f64, y: f64| P { x: f.o[0] + (x * f.x[0] + y * f.y[0]), y: f.o[1] + (x * f.x[1] + y * f.y[1]) };
    let at3 = |x: f64, y: f64, z: f64| -> V3 { [f.o[0] + (x * f.x[0] + y * f.y[0]), f.o[1] + (x * f.x[1] + y * f.y[1]), f.o[2] + z] };
    let piece = |x0: f64, x1: f64, y0: f64, y1: f64, z0: f64, z1: f64, paint: &Value| -> Obj {
        let faces = box_faces(at3(x0, y0, z0), [(x1 - x0) * f.x[0], (x1 - x0) * f.x[1], 0.0], [(y1 - y0) * f.y[0], (y1 - y0) * f.y[1], 0.0], [0.0, 0.0, z1 - z0]);
        let mut body = Obj::new().set("faces", Value::Arr(faces.into_iter().map(Value::Nums).collect()));
        if let Value::Obj(kv) = paint {
            for (k, v) in kv {
                body.put(k.clone(), v.clone());
            }
        }
        body
    };
    let j = STAND_IN_JAMB;
    let yc = -t / 2.0;
    let depth = STAND_IN_FRAME_DEPTH.min(t);
    let (y0, y1) = (yc - depth / 2.0, yc + depth / 2.0);
    let (xl, xr) = (-width / 2.0, width / 2.0);
    let (in_l, in_r) = (xl + j, xr - j);
    let top = height - j;
    let mut bodies: Vec<Value> = vec![
        Value::Obj(piece(xl, xl + j, y0, y1, 0.0, height, frame_paint).0),
        Value::Obj(piece(xr - j, xr, y0, y1, 0.0, height, frame_paint).0),
        Value::Obj(piece(in_l, in_r, y0, y1, top, height, frame_paint).0),
    ];
    if kind == "window" {
        bodies.push(Value::Obj(piece(in_l, in_r, y0, y1, 0.0, j, frame_paint).0));
    }
    if kind == "door" {
        bodies.push(Value::Obj(piece(in_l, in_r, yc - 20.0, yc + 20.0, 0.0, top, inside_paint).0));
    } else {
        bodies.push(Value::Obj(piece(in_l, in_r, yc - 5.0, yc + 5.0, j, top, inside_paint).set("opacity", 30.0).0));
    }
    let line = |a: P, b: P| Value::Obj(Obj::new().set("kind", "line").set("a", pt_value(a)).set("b", pt_value(b)).0);
    let jamb = |x0: f64, x1: f64| Value::Obj(Obj::new().set("kind", "polygon").set("points", pts_value(vec![at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)])).set("closed", true).0);
    let mut plan: Vec<Value> = vec![jamb(xl, xl + j), jamb(xr - j, xr)];
    if kind == "door" {
        let hinge = at(in_l, yc);
        let turn = (js::atan2(f.x[1], f.x[0]) * 180.0) / std::f64::consts::PI;
        let flip = f.x[0] * f.y[1] - f.x[1] * f.y[0] < 0.0;
        plan.push(line(at(in_l, yc), at(in_l, yc + (in_r - in_l))));
        let start = ((turn % 360.0) + 360.0) % 360.0;
        let sweep = if flip { -90.0 } else { 90.0 };
        plan.push(Value::Obj(Obj::new().set("kind", "arc").set("center", pt_value(hinge)).set("radius", in_r - in_l).set("startAngle", start).set("sweepAngle", sweep).0));
    } else {
        plan.push(line(at(in_l, yc - 5.0), at(in_r, yc - 5.0)));
        plan.push(line(at(in_l, yc + 5.0), at(in_r, yc + 5.0)));
    }
    (bodies, plan)
}

/// The output of archicadDoorsWindows: its openings, how many were drawn as boxes.
pub struct DoorsOut {
    pub openings: Vec<Value>,
    pub boxed: f64,
}

/// The body cuts of one object (archicadDoorsWindows' bodyCuts entry): its start and unit direction, and its openings' cuts.
struct BodyCut {
    object: usize,
    start: P,
    u: P,
    cuts: Vec<CutOpening>,
}

/// archicadDoorsWindows. `lp` is the library parts (doors, windows), `walls` the construction's walls, `hosts` the walls stage's
/// hosts and `module_copies` its hotlinked modules' copies (both as the walls stage answers them), `attrs` the attributes (fills).
/// The objects are changed where a body is cut (in place), the draws appended to `drawing`, the setup's skips and approximations
/// noted on `setup`. `runs` is the file's runOf.
#[allow(clippy::too_many_arguments)]
pub fn doors_windows(
    setup: &mut Setup,
    lp: &Value,
    walls: &[Value],
    hosts: &[(Value, Value)],
    module_copies: &[Value],
    attrs: &Value,
    runs: &mut RunOf<'_, '_>,
    objects: &mut [Value],
    drawing: &mut Vec<Value>,
    table: &PartTable,
) -> R<DoorsOut> {
    let mut openings: Vec<Value> = Vec::new();
    let mut boxed = 0.0;
    let mut body_cuts: Vec<BodyCut> = Vec::new();
    let fill_kinds: Vec<(Value, Value)> = arr(attrs.get("fills")).iter().map(|f| (f.get("index").clone(), f.get("kind").clone())).collect();
    let outline = Value::Obj(Obj::new().set("fillPattern", 0.0).0);
    for (kind, list) in [("door", lp.get("doors")), ("window", lp.get("windows"))] {
        for o in arr(list) {
            let host = if truthy(o.get("wall")) { hosts.iter().find(|(k, _)| text_eq(k, o.get("wall"))).map(|(_, h)| h) } else { None };
            let Some(host) = host else {
                // a door in a hotlinked module's own copy of a wall: the copy isn't placed (the module's placed walls are), nor is the door
                if !(truthy(o.get("wall")) && module_copies.iter().any(|g| text_eq(g, o.get("wall")))) {
                    setup.skip(&format!("{kind}s in walls that weren't made"), 1.0);
                }
                continue;
            };
            let width = fnum(o.get("width")) * MM;
            let height = fnum(o.get("height")) * MM;
            if width <= 0.0 || height <= 0.0 {
                setup.skip(&format!("{kind}s of no size"), 1.0);
                continue;
            }
            // hidden by the renovation filter in a wall it shows: Archicad closes the wall; in a wall it hides, it goes with the wall
            let gone = setup.renovated(host.get("category"));
            if !gone && setup.filtered_out(o.get("layer")) {
                setup.skip(&format!("{kind}s the renovation filter hides"), 1.0);
                continue;
            }
            let Some(wall) = walls.iter().find(|w| text_eq(w.get("guid"), o.get("wall"))) else {
                return Err(to_typescript("a host's wall is not among the construction's walls"));
            };
            let (p, dir) = along_wall(wall, opening_centre(o) * MM);
            let host_centre = fnum(host.get("centre"));
            let n = P { x: -dir.y, y: dir.x };
            let at = P { x: p.x + n.x * host_centre, y: p.y + n.y * host_centre };
            // the sill is measured from the opening's own story (read.ts turns ones set from the wall's base into that), which can differ from its wall's
            let own = if truthy(o.get("floor")) { setup.by_floor.iter().find(|(k, _)| text_eq(k, o.get("floor"))).map(|(_, v)| v.clone()) } else { None };
            let storey_elev = own.unwrap_or_else(|| host.get("storey").clone());
            let sill = fnum(&setup.elevation(&storey_elev)?) + fnum(o.get("sill")) * MM;
            let body = host.get("body");
            if truthy(body) {
                let c = opening_centre(o) * MM;
                let object = fnum(body.get("object")) as usize;
                let slot = match body_cuts.iter().position(|b| b.object == object) {
                    Some(i) => i,
                    None => {
                        let start = body.get("start");
                        let u = body.get("u");
                        body_cuts.push(BodyCut {
                            object,
                            start: P { x: fnum(start.get("x")), y: fnum(start.get("y")) },
                            u: P { x: fnum(u.get("x")), y: fnum(u.get("y")) },
                            cuts: Vec::new(),
                        });
                        body_cuts.len() - 1
                    }
                };
                body_cuts[slot].cuts.push(CutOpening { a0: c - width / 2.0, a1: c + width / 2.0, z0: sill, z1: sill + height });
            }
            let t = js::max(fnum(host.get("thickness")), 1.0);
            let corner: V3 = [at.x - (dir.x * width) / 2.0 - (n.x * t) / 2.0, at.y - (dir.y * width) / 2.0 - (n.y * t) / 2.0, sill];
            let category = if fnum(o.get("layer")) > 0.0 && !gone { setup.category_of(o.get("layer"))? } else { host.get("category").clone() };
            // its scripts' frame (opening_stand): x along the wall (reversed when mirrored), y across it, z up, the origin its
            // reveal's depth inside the face that is measured from, at the middle of its foot
            // no library, no run (run_of gives None): the key and the part are built only where a library can run them
            let run = if runs.has_library() {
                let key = opening_key(o, t, width, height, table);
                let part = part_in(&record_of(o, true, table));
                runs.run_of(&part, key).map_err(|h| to_typescript(&format!("a door's or window's run is handed to the TypeScript: {}", h.0)))?
            } else {
                None
            };
            let way = opening_stand(truthy(o.get("otherSide")), truthy(o.get("refSide")), fnum(o.get("revealDepthFromSide")), frame_setting(&table.params(o)), t / MM);
            let off = way.face * (t / 2.0 - way.depth * MM);
            let across = way.y * if truthy(o.get("mirrored")) { -1.0 } else { 1.0 };
            let frame = Frame { o: [at.x + n.x * off, at.y + n.y * off, sill], x: [dir.x * across, dir.y * across], y: [n.x * way.y, n.y * way.y] };
            // from here the setup is only read: its look, plan look and property rows
            let s: &Setup = setup;
            let look = |m: f64| look_of(s, m);
            let bodies: Vec<Value> = match &run {
                Some(r) => part_bodies_of(&r.bodies, Some(&r.materials), &frame, &look),
                None => Vec::new(),
            };
            let lines: Vec<Value> = match &run {
                Some(r) => part_lines(&r.wires, &frame, &|p| s.pen_of(&Value::Num(p))),
                None => Vec::new(),
            };
            // an opening its scripts draw nothing in (an empty opening) is its hole in the wall
            let empty = run.as_ref().is_some_and(|r| bodies.is_empty() && (!lines.is_empty() || ran_clean(r)));
            if bodies.is_empty() && !empty {
                boxed += 1.0;
            }
            // a door or window with no drawn body (its part isn't in the project) is a plain stand-in, unless it is wider than three
            // times its height or under 300 mm either way: then it stays a box of its size
            let stand = if bodies.is_empty() && !empty && width <= 3.0 * height && width.min(height) >= 300.0 {
                let params = table.params(o);
                let frame_paint = paint_of_param(s, &params, "gs_frame_mat", STAND_IN_FRAME_RGB)?;
                let inside_paint = if kind == "door" { paint_of_param(s, &params, "gs_leaf_mat", STAND_IN_FRAME_RGB)? } else { paint_of_param(s, &params, "gs_glass_mat", STAND_IN_GLASS_RGB)? };
                let face = Frame { o: [at.x + (n.x * way.y * t) / 2.0, at.y + (n.y * way.y * t) / 2.0, sill], x: frame.x, y: frame.y };
                Some(stand_in_of(kind, &face, width, height, t, &frame_paint, &inside_paint))
            } else {
                None
            };
            let lname = lib_name(o, table);
            let kind_key = if kind == "door" { "Archicad Door" } else { "Archicad Window" };
            let mut props = Obj::new().set(
                kind_key,
                Value::Arr(vec![
                    text_row("Element ID", o.get("id").clone()),
                    text_row("Library Part", lname.clone()),
                    length_row("Width", fnum(o.get("width"))),
                    length_row("Height", fnum(o.get("height"))),
                    length_row("Sill", fnum(o.get("sill"))),
                ]),
            );
            if let Some((k, v)) = gdl_set(&lname, &table.params(o)) {
                props = props.set(k, v);
            }
            if let Value::Obj(c) = s.classified(o.get("guid"))? {
                for (k, v) in c {
                    props = props.set(k, v);
                }
            }
            let box_bodies: Vec<Value> = if !bodies.is_empty() || empty {
                bodies.clone()
            } else if let Some((stand_bodies, _)) = &stand {
                stand_bodies.clone()
            } else {
                let faces = box_faces(corner, [dir.x * width, dir.y * width, 0.0], [n.x * t, n.y * t, 0.0], [0.0, 0.0, height]);
                vec![Value::Obj(Obj::new().set("faces", Value::Arr(faces.into_iter().map(Value::Nums).collect())).set("box", true).0)]
            };
            let mut opening = Obj::new()
                .set("kind", kind)
                .set("storey", host.get("storey").clone())
                .set("category", category.clone())
                .set("name", o.get("id").clone())
                .set("type", lname.clone())
                .set("properties", Value::Obj(props.0))
                .set("wall", host.get("wall").clone())
                .set("at", Value::Obj(Obj::new().set("x", at.x).set("y", at.y).0))
                .set("width", round3(width))
                .set("height", round3(height))
                .set("sill", round3(sill))
                .set("bodies", Value::Arr(box_bodies));
            if !lines.is_empty() {
                opening = opening.set("lines", Value::Arr(lines));
            }
            if !bodies.is_empty() && truthy(table.lib_part(o)) {
                let file = units_of(table.lib_part(o).get("fileName"));
                let params: Vec<(Vec<u16>, Value)> = arr(&table.params(o)).iter().map(|p| (units_of(p.get("name")), p.get("value").clone())).collect();
                let placement = Obj::new()
                    .set("at", Value::Obj(Obj::new().set("x", frame.o[0]).set("y", frame.o[1]).set("z", frame.o[2]).0))
                    .set("turn", js::atan2(frame.x[1], frame.x[0]));
                opening = opening.set("typeKey", Value::Str16(part_key(&file, &params))).set("placement", Value::Obj(placement.0));
            }
            openings.push(Value::Obj(opening.0));
            // its plan symbol, or its footprint across the wall
            let symbol: Vec<Value> = match &run {
                Some(r) => {
                    let pen = |p: f64| s.pen_of(&Value::Num(p));
                    let fill = |pattern: f64, pen_n: f64, background: f64| plan_fill(s, &fill_kinds, pattern, pen_n, background);
                    let plan_look = PlanLook { pen: &pen, fill: &fill, text_height: TEXT_HEIGHT };
                    part_plan(&r.plan, &frame, &plan_look)
                }
                None => Vec::new(),
            };
            let storey = host.get("storey").clone();
            if symbol.is_empty() {
                // its stand-in's plan, or its footprint across the wall
                let shapes: Vec<Value> = match &stand {
                    Some((_, plan)) => plan.clone(),
                    None => vec![Value::Obj(Obj::new().set("kind", "polygon").set("points", pts_value(footprint(corner, dir, n, width, t))).set("closed", true).0)],
                };
                for shape in shapes {
                    drawing.push(draw_row(&storey, &category, shape, outline.clone()));
                }
            } else {
                for it in &symbol {
                    drawing.push(draw_row(&storey, &category, it.get("shape").clone(), it.get("attrs").clone()));
                }
            }
        }
    }
    for cut in body_cuts {
        let bodies = arr(objects[cut.object].get("bodies")).to_vec();
        match cut_bodies(&bodies, CutFrame { sx: cut.start.x, sy: cut.start.y, ux: cut.u.x, uy: cut.u.y }, &cut.cuts) {
            Some(bodies) => {
                // the object's own fields, with its bodies put in place (no copy of the object's parameters and library part)
                let Value::Obj(o) = &mut objects[cut.object] else {
                    return Err(to_typescript("an object that is not a plain object"));
                };
                let mut fields = Obj(std::mem::take(o));
                fields.put("bodies", Value::Arr(bodies));
                *o = fields.0;
            }
            None => setup.approx("some doors and windows in walls that are bodies (slanted, profiled, of two thicknesses) aren't cut through them"),
        }
    }
    Ok(DoorsOut { openings, boxed })
}

/// How far past its roof's two faces a skylight's hole is cut, mm (building.ts SKYLIGHT_PAST).
const SKYLIGHT_PAST: f64 = 100.0;

/// building.ts's skylightCutter: the solid a skylight takes out of its roof (`thickness`, mm; `z` its roof's face there), as its
/// library's cutting macro makes it. See there for its edges and depths.
fn skylight_cutter(s: &Value, params: &Value, z: f64, thickness: f64) -> Option<Vec<f64>> {
    use std::f64::consts::PI;
    let (az, tilt) = (fnum(s.get("azimuth")), fnum(s.get("pitch")));
    let (c, k, cp, sp) = (js::cos(az), js::sin(az), js::cos(tilt), js::sin(tilt));
    let pos = s.get("position");
    let o: V3 = [fnum(pos.get("x")) * MM, fnum(pos.get("y")) * MM, z];
    let (u, v, n): (V3, V3, V3) = ([c, k, 0.0], [-k * cp, c * cp, sp], [k * sp, -c * sp, cp]);
    let height = fnum(s.get("height")) * MM;
    let pitch = (tilt * 180.0) / PI;
    let number = |name: &str| surface_param(params, name).as_f64();
    let slant_of = |edge: &str, plumb: f64, level: f64| -> f64 {
        let kind = number(&format!("AC_edge_{edge}_type")).unwrap_or(1.0);
        let deg = if kind == 0.0 {
            plumb
        } else if kind == 1.0 {
            90.0
        } else if kind == 2.0 {
            level
        } else {
            number(&format!("AC_edge_{edge}_angle")).unwrap_or(90.0)
        };
        let rad = (deg * PI) / 180.0;
        // an edge along the roof's own face never comes through it: it is cut square
        if (deg - 90.0).abs() < 1e-6 || js::sin(rad) < 0.05 {
            0.0
        } else {
            js::cos(rad) / js::sin(rad)
        }
    };
    let want: Vec<u16> = "AC_Custom_3D_Hole".encode_utf16().collect();
    let own = arr(params).iter().find(|p| units_of(p.get("name")) == want).is_some_and(|p| truthy(p.get("value")));
    let past = thickness + SKYLIGHT_PAST;
    let depth_of = |name: &str| if own { js::min(number(name).unwrap_or(0.0) * MM, past) } else { past };
    // how far each edge moves up the slope for each millimetre down
    let upper = slant_of("upper", 90.0 + pitch, pitch);
    let lower = -slant_of("lower", 90.0 - pitch, 180.0 - pitch);
    let above = depth_of("gs_hole_outside_depth");
    let mut down_upper = depth_of("gs_hole_edge_upper_depth");
    let mut down_lower = depth_of("gs_hole_edge_lower_depth");
    // edges that meet inside the roof end where they meet
    let meet = if lower > upper { height / (lower - upper) } else { f64::INFINITY };
    let met = meet < js::max(down_upper, down_lower);
    if met {
        down_upper = meet;
        down_lower = meet;
    }
    let mut profile: Vec<[f64; 2]> = vec![[0.0, above], [height, above]];
    if upper != 0.0 {
        profile.push([height, 0.0]);
    }
    profile.push([height + upper * down_upper, -down_upper]);
    if !met {
        profile.push([lower * down_lower, -down_lower]);
    }
    if lower != 0.0 {
        profile.push([0.0, 0.0]);
    }
    let ring: Vec<V3> = profile.iter().map(|&[a, b]| [o[0] + v[0] * a + n[0] * b, o[1] + v[1] * a + n[1] * b, o[2] + v[2] * a + n[2] * b]).collect();
    let width = fnum(s.get("width")) * MM;
    swept_ring(&ring, u, -width / 2.0, width / 2.0).map(|solid| outward(&solid, WELD_MM))
}

/// building.ts's cutSkylightRoofs: the holes the skylights make in their roofs, after the doors and windows and before the solid
/// element operations. A skylight in a shell cuts nothing yet, and is counted.
pub(crate) fn cut_skylight_roofs(setup: &mut Setup, skylights: &[Value], roofs: &[Value], objects: &mut [Value], table: &PartTable) -> R<()> {
    let mut cuts: Vec<(String, Vec<Vec<f64>>)> = Vec::new();
    for s in skylights {
        let storey = setup.story_of(s.get("floor"), &Value::Undefined);
        let positive = |k: &str| fnum(s.get(k)) > 0.0;
        if matches!(storey, Value::Null) || !truthy(s.get("roof")) || !positive("width") || !positive("height") || setup.filtered_out(s.get("layer")) {
            continue;
        }
        let guid = s.get("roof");
        let solid = match roofs.iter().find(|r| text_eq(r.get("guid"), guid)) {
            Some(roof) => {
                let z = fnum(&setup.elevation(&storey)?) + fnum(s.get("level")) * MM;
                skylight_cutter(s, &table.params(s), z, js::max(fnum(roof.get("thickness")) * MM, 1.0))
            }
            None => None,
        };
        match (solid, guid.as_str()) {
            (Some(solid), Some(g)) => match cuts.iter_mut().find(|(k, _)| k == g) {
                Some((_, list)) => list.push(solid),
                None => cuts.push((g.to_string(), vec![solid])),
            },
            _ => setup.skip(OPENING_NOT_CUT, 1.0),
        }
    }
    for (guid, solids) in cuts {
        for at in setup.made.get(&guid).cloned().unwrap_or_default() {
            match cut_prisms(arr(objects[at].get("bodies")), &solids) {
                Some(bodies) => {
                    let Value::Obj(o) = &mut objects[at] else {
                        return Err(to_typescript("an object that is not a plain object"));
                    };
                    let mut fields = Obj(std::mem::take(o));
                    fields.put("bodies", Value::Arr(bodies));
                    *o = fields.0;
                }
                None => setup.skip(OPENING_NOT_CUT, solids.len() as f64),
            }
        }
    }
    Ok(())
}

/// building.ts's skylightPart: a skylight as its scripts are given it, a placed part, its size its A and B, its level its height
/// above its story.
fn skylight_part(s: &Value) -> Value {
    let mut o = match s {
        Value::Obj(kv) => Obj(kv.clone()),
        _ => Obj::new(),
    };
    let pos = s.get("position");
    o.put("position", Value::Obj(Obj::new().set("x", pos.get("x").clone()).set("y", pos.get("y").clone()).set("z", s.get("level").clone()).0));
    o.put("angle", s.get("azimuth").clone());
    o.put("a", s.get("width").clone());
    o.put("b", s.get("height").clone());
    o.put("height", Value::Null);
    o.put("owner", Value::Null);
    Value::Obj(o.0)
}

/// building.ts's skylightOpenings (archicadObjects' loop after its doors and windows): each skylight is a window in its story,
/// drawn by its library part's scripts from the middle of its lower edge, turned by its azimuth, or, when they draw nothing, a
/// pane across its roof's pitch, boxed. One with no size is skipped ("skylights of no size"), one on a hotlinked module's story is
/// left out. Pushed onto `openings`.
pub(crate) fn skylight_openings(setup: &mut Setup, skylights: &[Value], openings: &mut Vec<Value>, runs: &mut RunOf<'_, '_>, table: &PartTable) -> R<()> {
    for s in skylights {
        let storey = setup.story_of(s.get("floor"), &Value::Undefined);
        if matches!(storey, Value::Null) {
            continue;
        }
        let width = fnum(s.get("width")) * MM;
        let height = fnum(s.get("height")) * MM;
        // NaN is neither, as in the TypeScript: a NaN size goes on
        if width <= 0.0 || height <= 0.0 {
            setup.skip("skylights of no size", 1.0);
            continue;
        }
        if setup.filtered_out(s.get("layer")) {
            setup.skip("skylights the renovation filter hides", 1.0);
            continue;
        }
        let z = fnum(&setup.elevation(&storey)?) + fnum(s.get("level")) * MM;
        let part = skylight_part(s);
        let run = if runs.has_library() {
            runs.run_of_with(object_key(&part, table), || part_in(&record_of(&part, false, table))).map_err(|_| to_typescript("a skylight's run is handed to the TypeScript"))?
        } else {
            None
        };
        let (az, pitch) = (fnum(s.get("azimuth")), fnum(s.get("pitch")));
        let pos = s.get("position");
        let x = [js::cos(az), js::sin(az)];
        let across = if truthy(s.get("mirrored")) { -1.0 } else { 1.0 };
        let frame = Frame { o: [fnum(pos.get("x")) * MM, fnum(pos.get("y")) * MM, z], x: [x[0] * across, x[1] * across], y: [-x[1], x[0]] };
        let (bodies, lines, empty) = {
            let held: &Setup = setup;
            let look = |m: f64| look_of(held, m);
            let bodies: Vec<Value> = match &run {
                Some(r) => part_bodies_of(&r.bodies, Some(&r.materials), &frame, &look),
                None => Vec::new(),
            };
            let lines: Vec<Value> = match &run {
                Some(r) => part_lines(&r.wires, &frame, &|p| held.pen_of(&Value::Num(p))),
                None => Vec::new(),
            };
            let empty = run.as_ref().is_some_and(|r| bodies.is_empty() && (!lines.is_empty() || ran_clean(r)));
            (bodies, lines, empty)
        };
        // a pane across the roof's pitch, rising along its azimuth
        let u: V3 = [x[0] * width, x[1] * width, 0.0];
        let v: V3 = [-js::sin(az) * js::cos(pitch) * height, js::cos(az) * js::cos(pitch) * height, js::sin(pitch) * height];
        let o: V3 = [fnum(pos.get("x")) * MM - u[0] / 2.0, fnum(pos.get("y")) * MM - u[1] / 2.0, z];
        let category = setup.category_of(s.get("layer"))?;
        let lname = lib_name(s, table);
        let mut props = Obj::new().set(
            "Archicad Skylight",
            Value::Arr(vec![
                text_row("Element ID", s.get("id").clone()),
                text_row("Library Part", lname.clone()),
                length_row("Width", fnum(s.get("width"))),
                length_row("Height", fnum(s.get("height"))),
            ]),
        );
        if let Some((k, v)) = gdl_set(&lname, &table.params(s)) {
            props = props.set(k, v);
        }
        if let Value::Obj(c) = setup.classified(s.get("guid"))? {
            for (k, v) in c {
                props = props.set(k, v);
            }
        }
        let bodies = if bodies.is_empty() && !empty {
            let faces = box_faces(o, u, v, [0.0, 0.0, 50.0]);
            vec![Value::Obj(Obj::new().set("faces", Value::Arr(faces.into_iter().map(Value::Nums).collect())).set("box", true).0)]
        } else {
            bodies
        };
        let mut opening = Obj::new()
            .set("kind", "window")
            .set("storey", storey.clone())
            .set("category", category)
            .set("name", s.get("id").clone())
            .set("type", lname)
            .set("properties", Value::Obj(props.0))
            .set("at", Value::Obj(Obj::new().set("x", fnum(pos.get("x")) * MM).set("y", fnum(pos.get("y")) * MM).0))
            .set("width", round3(width))
            .set("height", round3(height))
            .set("sill", round3(z))
            .set("bodies", Value::Arr(bodies));
        if !lines.is_empty() {
            opening = opening.set("lines", Value::Arr(lines));
        }
        openings.push(Value::Obj(opening.0));
    }
    Ok(())
}

/// One draw: `{ storey, category, shape, attrs }`, as archicadObjects' draw pushes it.
pub(crate) fn draw_row(storey: &Value, category: &Value, shape: Value, attrs: Value) -> Value {
    Value::Obj(Obj::new().set("storey", storey.clone()).set("category", category.clone()).set("shape", shape).set("attrs", attrs).0)
}

/// Operation 338: the file's bytes and wanted classes (as operation 462 takes them) and its pen colours. The walls stage, the
/// stages after it and the frame stages run as operation 462 runs them, then archicadDoorsWindows on the file's own runs.
/// Answers { objects, drawing, openings, boxed, state }, the objects and drawing after the doors' draws and cuts.
pub fn probe(input: &Value) -> R<Value> {
    doors_probe(input, false, false)
}

/// Operation 340: the doors stage, then the skylights (skylight_openings) on the same setup, as archicadObjects gives them. The
/// answer is operation 338's, with the skylights' openings after the doors'.
pub fn skylights_probe(input: &Value) -> R<Value> {
    doors_probe(input, true, false)
}

/// Operation 341: the doors, the skylights, then the placed objects (building_placed.rs) on the same setup and runs, as
/// archicadObjects gives them. The answer is operation 340's, with the placed stage's `placed` (building_placed::out_value).
pub fn placed_probe(input: &Value) -> R<Value> {
    doors_probe(input, true, true)
}

fn doors_probe(input: &Value, with_skylights: bool, with_placed: bool) -> R<Value> {
    let file = input.get("file").as_bytes().ok_or("the file is not bytes")?;
    let wanted = wanted_of(input.get("wanted"));
    let gathered = objects_in_file(file, wanted.as_ref())?;
    let objects_read = Objects::from_gathered(&gathered);
    let mut attributes = read_attributes(&objects_read)?;
    let renovation = read_renovation(&objects_read, &attributes).map(std::rc::Rc::new);
    add_layers(&mut attributes, renovation.as_deref());
    // the pens' colours: the caller's palette when it sends them, else the check palette (the TypeScript's SETUP_PALETTE)
    let pen_colours = match input.get("penColours") {
        Value::Undefined => Value::Nums(
            arr(attributes.get("pens").get("modelPens"))
                .iter()
                .map(|p| {
                    let c = p.get("color");
                    (js::round(fnum(c.get("r"))) * 3.0 + js::round(fnum(c.get("g"))) * 5.0 + js::round(fnum(c.get("b"))) * 7.0) % 256.0
                })
                .collect(),
        ),
        given => given.clone(),
    };
    let classifications = read_classifications_value(&objects_read)?;
    let properties = read_properties_value(&objects_read)?;
    let mut construction = construction_value(&read_construction(&objects_read));
    put_on_layers(&mut construction, renovation.as_deref());
    let setup_input = Value::Obj(
        Obj::new()
            .set("attributes", attributes.clone())
            .set("penColours", pen_colours)
            .set("penIndexes", Value::Arr(Vec::new()))
            .set("classifications", classifications)
            .set("properties", properties)
            .0,
    );
    let mut setup = Setup::new(&setup_input)?;
    setup.renovation = renovation.clone();
    let (mut stage, mut objects) = walls_stage_of(&mut setup, &attributes, arr(construction.get("walls")))?;
    // a hotlinked module's openings are left out, by the databases the drafting read gives (archicadOpenings)
    let pre_drafting = drafting_for_openings(&objects_read, &construction, renovation.as_deref());
    let mut after = stages_after_walls(&mut setup, &construction, &databases_of(pre_drafting.as_ref()), &mut stage.walls, &stage.hosts, &mut objects)?;
    let mut structure = read_structure(&objects_read)?;
    put_on_layers(&mut structure, renovation.as_deref());
    let (mut lib_parts, table) = read_lib_parts_indexed(&objects_read)?;
    put_on_layers(&mut lib_parts, renovation.as_deref());
    // the frame stages read the structure as readArchicad post-processes it (see host_read::post_structure)
    let frame_structure = crate::host_read::frame_structure_of(&attributes, &construction, &structure, &lib_parts);
    let stairs_drawn = frame_stages(&mut setup, &frame_structure, attributes.get("profiles"), &mut objects, &mut after.drawing)?;
    let library = owned_library(&objects_read);
    let out = objects_stages(
        &mut setup,
        &objects_read,
        ObjectsInput { attributes, construction, structure, lib_parts, table, library, made: Some(input) },
        &mut stage,
        &mut after.slabs,
        &after.slab_at,
        ObjectsFlags { skylights: with_skylights, placed: with_placed, tail: false, drafting: pre_drafting },
        stairs_drawn,
        &mut objects,
        &mut after.drawing,
        0,
        None,
        None,
        None,
    )?;
    let mut answer = Obj::new()
        .set("objects", Value::Arr(Vec::new()))
        .set("drawing", Value::Arr(Vec::new()))
        .set("openings", Value::Arr(Vec::new()))
        .set("boxed", out.doors_boxed);
    if let Some(placed) = &out.placed {
        answer = answer.set("placed", out_value(placed, &out.table)).set("placedBoxed", placed.boxed);
    }
    answer = answer.set("objects", Value::Arr(objects)).set("drawing", Value::Arr(after.drawing)).set("openings", Value::Arr(out.openings)).set("state", setup.state());
    Ok(Value::Obj(answer.0))
}

/// The file's read that the objects stages take (ArchRead's parts): its attributes, construction, structure and library parts.
/// `made`: the probe's made-up lists of library parts, which stand in for the file's (None for the file itself).
pub(crate) struct ObjectsInput<'m> {
    pub attributes: Value,
    pub construction: Value,
    pub structure: Value,
    pub lib_parts: Value,
    /// the slots of lib_parts (see PartTable)
    pub table: PartTable,
    /// the packed library's files, as the library read gives them (`owned_library`; None when the file has no library content)
    pub library: Option<Vec<OwnedLibFile>>,
    pub made: Option<&'m Value>,
}

/// Which of the objects stages run: the skylights after the doors, the placed objects after them, and archicadObjects' tail
/// after the placed objects.
pub(crate) struct ObjectsFlags {
    pub skylights: bool,
    pub placed: bool,
    pub tail: bool,
    /// the file's drafting read, when the openings' databases already took it (`drafting_for_openings`); None reads it here
    pub drafting: Option<Value>,
}

/// The file's drafting read, when an opening names an owner database: a hotlinked module's openings are left out (archicadOpenings),
/// which the openings stage can only tell from the databases. None when no opening names one (no read is made).
pub(crate) fn drafting_for_openings(file: &Objects, construction: &Value, renovation: Option<&Renovation>) -> Option<Value> {
    arr(construction.get("openings")).iter().any(|op| truthy(op.get("database"))).then(|| drafting_of(file, renovation))
}

/// The file's drafting read, what the project's renovation filter hides on its own layers (read.ts's onRenovationLayers).
pub(crate) fn drafting_of(file: &Objects, renovation: Option<&Renovation>) -> Value {
    let mut read = read_drafting(file);
    put_on_layers(&mut read, renovation);
    read
}

/// The owner databases (a Map of guid to kind) of a drafting read, as the openings stage takes them (none when there is no read).
pub(crate) fn databases_of(drafting: Option<&Value>) -> Vec<(Value, Value)> {
    match drafting.map(|d| d.get("databases")) {
        Some(Value::Map(entries)) => entries.clone(),
        _ => Vec::new(),
    }
}

/// What the objects stages answer: the doors' openings (for the drafting), the doors' boxes and the placed stage's answer when it ran.
pub(crate) struct ObjectsOut {
    /// the slots the answer's placed records point at (materialised where they are answered)
    pub table: PartTable,
    pub openings: Vec<Value>,
    pub doors_boxed: f64,
    pub placed: Option<PlacedOut>,
    /// the drafting's answer, when the caller asked for the drafting (`drafting` in objects_stages)
    pub drafted: Option<Value>,
    /// the five reads' problems (attributes, construction, structure, drafting, library parts), when the drafting ran
    pub problems: Value,
}

impl ObjectsOut {
    /// The answer of a stage the phase probe stopped (`cut`): nothing more than the objects and drawing it has built.
    fn cut() -> ObjectsOut {
        ObjectsOut { table: PartTable::default(), openings: Vec::new(), doors_boxed: 0.0, placed: None, drafted: None, problems: Value::Undefined }
    }
}

/// The drafting that runs inside the objects stages after the placed stage's tail (archicadDrafting, building.ts): the caller's
/// input (its drafting, when it sends one, and its image pictures). The walls and slabs are the stages' (the solid operations
/// may have changed them, so they are passed to the stages, not here). The drafting reads the stages' state itself (the runs, the
/// openings, the objects, the placed stage's views and stamps), so it runs here, where the library the runs read is held (a RunOf
/// borrows it, so the stages cannot hand the runs out).
pub(crate) struct DraftingIn<'d> {
    pub input: &'d Value,
    /// whether the views' own drawings leave the module packed (the whole model, buildingRoute.ts), not as items (operation 350)
    pub packed: bool,
}

/// archicadObjects (building.ts) after its frame stages, on the file's read (`file`, the objects): the doors and windows in
/// the walls of `stage`, the skylights, the placed objects and then the tail (building_placed's placed_tail), in that order. The
/// draws go to `drawing` (the stages' drawing) and the bodies to `objects`. `stairs_drawn` is the frame stage's count.
pub(crate) fn objects_stages(
    setup: &mut Setup,
    file: &Objects<'_>,
    input: ObjectsInput<'_>,
    stage: &mut Stage,
    slabs: &mut Vec<Value>,
    slab_at: &[(Value, Value)],
    flags: ObjectsFlags,
    stairs_drawn: f64,
    objects: &mut Vec<Value>,
    drawing: &mut Vec<Value>,
    cut: u32,
    drafting: Option<DraftingIn<'_>>,
    solid: Option<&SolidOperations>,
    mut stream: Option<&mut Streamed>,
) -> R<ObjectsOut> {
    // `cut` (the phase probe only, operation 463; 0 runs all): stops after the step it names, answering nothing more
    // The attributes, construction, structure and library parts are the read's, so the file is not read again (arch_read_of).
    let mut arch = arch_read_of(file, input.attributes, input.construction, input.structure, input.lib_parts, input.table, input.library)?;
    // made-up cases (the probe's check's): the input's lists of library parts stand in for the file's, in the read as well
    if let Some(made_input) = input.made {
        for key in ["doors", "windows", "skylights", "objects", "lamps"] {
            let made = made_input.get(key);
            if let (Value::Arr(_), Value::Obj(o)) = (made, &arch.libparts) {
                arch.libparts = Value::Obj(Obj(o.clone()).set(key, made.clone()).0);
            }
        }
    }
    let attributes = &arch.attributes;
    let construction = &arch.construction;
    // a file with no library has no Library, so its host read carries only the stages' fields (host_read.rs)
    // a file with a library keeps the objects in its read (the GDL host reads them through the Library); one with none leaves them out
    let mut read = if arch.library.is_some() { host_read_of(&arch) } else { host_read_without_objects(&arch) };
    let lib = arch.library.as_ref().map(|library| {
        let (files, bytes) = files_of(library);
        Library::new(&read, &files, &bytes)
    });
    let mut runs = RunOf::new(lib.as_ref());
    // the curtain walls first (archicadObjects' order), with the runs their panels made by their own library parts need
    let own_parts = curtain_parts(arr(arch.libparts.get("objects")));
    let drawn = curtain_walls_stage(setup, &arch.structure, &own_parts, &arch.table, &mut |setup, own, corners, seg, flipped, storey| own_panel_object(setup, &mut runs, own, corners, seg, flipped, storey, &arch.table), objects)?;
    if cut == 10 || cut == 11 || cut == 12 {
        return Ok(ObjectsOut::cut());
    }
    // archicadBuilding's meshes' surfaces split (building_solid.rs split_mesh_surfaces): after the solid operations when there are
    // some; with none, before the objects so far are streamed out below (a streamed model has no solid operations)
    let solids_run = solid.is_some_and(|ops| !ops.cuts_nothing());
    if !solids_run {
        split_mesh_surfaces(setup, objects);
    }
    let walls_now = arr(construction.get("walls"));
    let lp: &Value = &arch.libparts;
    let out = doors_windows(setup, lp, walls_now, &stage.hosts, &stage.module_copies, attributes, &mut runs, objects, drawing, &arch.table)?;
    // the skylights' holes in their roofs, before the roofs are written out below
    if flags.skylights {
        cut_skylight_roofs(setup, arr(lp.get("skylights")), arr(construction.get("roofs")), objects, &arch.table)?;
    }
    // the objects so far (the curtain walls and the doors) are written as they are made, in order, when the model is streamed: the
    // placed stage below writes the rest the same way, so the doors' Values are not held through it
    if let Some(s) = stream.as_deref_mut() {
        for v in objects.drain(..) {
            s.put(v);
        }
    }
    let mut openings = out.openings;
    if cut == 13 {
        return Ok(ObjectsOut::cut());
    }
    if flags.skylights {
        skylight_openings(setup, arr(lp.get("skylights")), &mut openings, &mut runs, &arch.table)?;
    }
    if cut == 14 {
        return Ok(ObjectsOut::cut());
    }
    let mut placed_out: Option<PlacedOut> = None;
    let mut boxed = out.boxed;
    let mut drafted: Option<Value> = None;
    let mut problems = Value::Undefined;
    // the file's drafting as the placed stage read it, which the drafting's loops read again (after_objects)
    let mut drafting_read: Option<Value> = None;
    if flags.placed {
        let drafting = match flags.drafting {
            Some(read) => read,
            None => drafting_of(file, setup.renovation.as_deref()),
        };
        if cut == 16 {
            return Ok(ObjectsOut::cut());
        }
        // the read's objects become Placed objects here, each Value freed as it is made (the stages below read only its stairs and materials)
        let read_objects = if arch.library.is_some() {
            crate::component_globals::placed_list_take(&mut read)
        } else {
            crate::component_globals::placed_list_picked(lp.get("objects").as_arr().unwrap_or(&[]), &arch.table)
        };
        let sources = Sources { lp, structure: &arch.structure, drafting: &drafting, read: &read, read_objects, attributes, panels_drawn: &drawn, table: &arch.table };
        // written as they are made (the whole model's answer): the objects so far first, in order
        if let Some(s) = stream.as_deref_mut() {
            for v in objects.drain(..) {
                s.put(v);
            }
        }
        let placed = placed_stage(setup, &sources, &mut runs, &mut ObjectSink { list: objects, stream: stream.as_deref_mut() }, drawing)?;
        if cut == 15 {
            return Ok(ObjectsOut::cut());
        }
        boxed += placed.boxed;
        if flags.tail {
            placed_tail(setup, &placed, stairs_drawn, boxed, drawing, &arch.table)?;
        }
        placed_out = Some(placed);
        drafting_read = Some(drafting);
    }
    // archicadBuilding's floors that stop at stronger walls (slab_edges.rs), once the doors and windows are known
    if drafting.as_ref().is_some_and(|d| d.packed) {
        // (an element cut by a solid operation or trimmed to a roof is cut as one solid, so it isn't split by height)
        let one_solid = solid.map_or_else(Default::default, |ops| ops.operations.iter().flat_map(|o| [o.target.as_str(), o.operator.as_str()]).chain(ops.trims.iter().map(|t| t.target.as_str())).collect());
        slab_edges_stage(setup, arr(attributes.get("layers")), walls_now, arr(construction.get("slabs")), &stage.walls, &stage.hosts, slabs, slab_at, &openings, &one_solid)?;
    }
    // archicadBuilding's solid element operations, after archicadObjects and before the drafting (building_solid.rs)
    if let Some(ops) = solid {
        let Stage { walls, hosts, .. } = &mut *stage;
        solid_stage(setup, ops, Parts { walls, slabs: &mut *slabs, objects: &mut *objects, openings: &mut openings, hosts: hosts.as_slice(), slab_at, construction })?;
    }
    if solids_run {
        split_mesh_surfaces(setup, objects);
    }
    if let Some(dr) = drafting {
        let Some(placed) = placed_out.as_ref() else { return Err(to_typescript("the drafting with no placed objects stage")) };
        let parts = DraftParts { walls: &stage.walls, slabs: slabs.as_slice(), openings: &openings, objects: objects.as_slice(), object_materials: stream.as_deref().map(|s| s.materials.as_slice()), in_views: &placed.in_views, stamps: &placed.stamps, table: &arch.table };
        drafted = Some(after_objects(setup, &mut runs, file, dr.input, attributes, &parts, drafting_read.as_ref(), dr.packed)?);
        // archicadBuilding's notes count the reads' problems (attributes, construction, structure, drafting, library parts)
        let drafting_problems = drafting_read.as_ref().map(|d| d.get("problems").clone()).unwrap_or(Value::Undefined);
        problems = Value::Arr(vec![attributes.get("problems").clone(), construction.get("problems").clone(), arch.structure.get("problems").clone(), drafting_problems, lp.get("problems").clone()]);
    }
    Ok(ObjectsOut { table: arch.table, openings, doors_boxed: out.boxed, placed: placed_out, drafted, problems })
}
