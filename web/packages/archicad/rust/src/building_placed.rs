//! building.ts's archicadPlacedObjects (slice G6c10): the loop over the library's objects and lamps that archicadObjects runs
//! after the doors, windows and skylights. Each placed part is drawn by its own scripts (its bodies, its plan symbol), a stair's
//! or railing's part from its stair's or railing's data, a grid line's marker from its parameters, or as the box of its size;
//! a section's marker is kept for its section, a zone's stamp for its zone, a part in a view kept for that view, a drawing
//! title left out. Operation 341 (building_doors.rs placed_probe) runs the file's chain as operation 340 does, then this stage
//! on the same setup and runs. Handed to the TypeScript: a curtain wall panel made by its own library part (the curtain walls
//! stage hands those over too).

use std::collections::{HashMap, HashSet};
use std::rc::Rc;

use crate::bodies::{box_faces, P, V3};
use crate::building_doors::{draw_row, gdl_set, lib_name, look_of, plan_fill};
use crate::building_geom::{fnum, panel_part_bodies, panel_part_lines, pts_value, truthy};
use crate::building_objects::{grid_marker, section_marks};
use crate::building_setup::{arr, entries_get, key_eq, strict_eq, text_row, Setup};
use crate::building_walls::{footprint, length_row};
use crate::component_globals::{self, unused_stair_slot, Placed};
use crate::gdl_host::{part_in, PartRun};
use crate::geometry::FONT_SIZE;
use crate::gdl_parts::{part_key, part_lines, part_plan, Frame, PlanLook};
use crate::host_read::record_of;
use crate::libparts_read::{materialized_record, units_of, PartTable};
use crate::railing_globals::{self, on_upright_segment, railing_line, railing_line_at, stale_rail_profile};
use crate::railing_parts::railing_part_bodies;
use crate::run_of::{body_of, object_key, part_bodies_of, ran_clean, RunOf};
use crate::stair_parts::{flight_stringer_bodies, stair_part_angle, stair_part_bodies};
use rodeo_format::{js, wasm::to_typescript, Obj, Value};

type R<T> = Result<T, String>;

/// building.ts's M (millimetres in a metre) and PLAN_SCALE (100).
const M: f64 = 1000.0;
const PLAN_SCALE: f64 = 100.0;
/// archicadObjects' planLook text height: 2 * PLAN_SCALE * FONT_SIZE.
const TEXT_HEIGHT: f64 = 2.0 * PLAN_SCALE * FONT_SIZE;
/// The subtypes building.ts compares (upper case).
const STORY_MARKER: &str = "7A407B90";
const OPENING_SYMBOL: &str = "1069F1B5";
const DRAWING_TITLE: &str = "E861C53A";
const SUBTYPE_MODEL_ELEMENT: &str = "103E8D2C-8230-42E1-9597-46F84CCE28C0";
const SUBTYPE_GENERAL_OBJECT: &str = "F938E33A-329D-4A36-BE3E-85E126820996";
const SUBTYPE_LAMP: &str = "51A838E5-0F40-4F6D-A658-CF2845581749";
/// The owner kinds (words) whose parts a stair's or railing's function reads (the placed stage's stair and railing branch).
const STAIR_OR_RAIL_WORDS: &[&str] = &["stair", "rail", "tread", "riser", "stringer", "post", "panel", "baluster", "curtain"];

/// What the stage reads from the file: the library parts (objects and lamps), the structure (railings), the drafting (zones
/// and owner databases), the host read (the stair and railing functions' fields) and the attributes (fills).
pub struct Sources<'a> {
    pub lp: &'a Value,
    pub structure: &'a Value,
    pub drafting: &'a Value,
    pub read: &'a Value,
    /// the read's placed objects, made by component_globals::placed_list_take (the read itself no longer holds them)
    pub read_objects: Rc<[Placed]>,
    pub attributes: &'a Value,
    /// the library parts (objects) whose panels the curtain walls stage drew (archicadCurtainWalls' panelPartsDrawn): set aside here
    pub panels_drawn: &'a [Value],
    /// the slots of the library parts and parameter lists in the placed records (see PartTable)
    pub table: &'a PartTable,
}

/// archicadCurtainWalls' ownPanel (building.ts): a panel its own library part makes, run on the panel where it stands (the
/// part's corners `corners` in file units, or None when the panel has none; `seg` its segment, `flipped` the curtain wall's side). The part's object, or None when
/// it draws no bodies (the panel is then drawn plainly).
pub(crate) fn own_panel_object(setup: &mut Setup, runs: &mut RunOf<'_, '_>, own: &Value, corners: Option<&[[f64; 3]]>, seg: &Value, flipped: bool, storey: &Value, table: &PartTable) -> R<Option<Value>> {
    let Some(corners) = corners else { return Ok(None) };
    let run = runs.run_of_with(object_key(own, table), || part_in(&record_of(own, false, table))).map_err(|_| to_typescript("a curtain wall panel's run is handed to the TypeScript"))?;
    let Some(run) = run else { return Ok(None) };
    if run.via == "builtin" || !truthy(seg) {
        return Ok(None);
    }
    let from = [fnum(seg.get("begin").get("x")), fnum(seg.get("begin").get("y"))];
    let along = [fnum(seg.get("end").get("x")) - from[0], fnum(seg.get("end").get("y")) - from[1]];
    let look = |m: f64| look_of(setup, m);
    let bodies = panel_part_bodies(&run.bodies, Some(&run.materials), corners, along, flipped, &look)?;
    if bodies.is_empty() {
        return Ok(None);
    }
    let lines = panel_part_lines(&run.wires, corners, along, flipped, &|p| setup.pen_of(&Value::Num(p)))?;
    let category = setup.category_of(own.get("layer"))?;
    let props = properties_of(setup, own, table)?;
    let mut object = Obj::new()
        .set("storey", storey.clone())
        .set("category", category)
        .set("name", own.get("id").clone())
        .set("type", lib_name(own, table))
        .set("properties", Value::Obj(props.0))
        .set("bodies", Value::Arr(bodies));
    if !lines.is_empty() {
        object = object.set("lines", Value::Arr(lines));
    }
    Ok(Some(Value::Obj(object.0)))
}

/// The stage's answer: the owned parts that drew nothing (by owner kind), the markers of each section or elevation (by the
/// section's GUID), the parts in views (with their view's kind), the zone stamps (by GUID), the stair parts drawn, the boxes.
/// The whole model's objects written as they are made (operations 464 and 465): each object into the answer's bytes and
/// dropped, so the placed objects (most of the answer) are never held together as Values. The drafting reads only the
/// materials of their bodies (draft_textures), kept here each once in the order first met.
pub(crate) struct Streamed {
    pub(crate) w: rodeo_format::value::Writer,
    /// the objects written
    pub(crate) count: usize,
    /// their bodies' materials, each once (key_eq), in the order first met
    pub(crate) materials: Vec<Value>,
}

impl Streamed {
    pub(crate) fn put(&mut self, v: Value) {
        for b in arr(v.get("bodies")) {
            let m = b.get("material");
            if !self.materials.iter().any(|x| key_eq(x, m)) {
                self.materials.push(m.clone());
            }
        }
        // its bodies flat, as every answer leaves the module (lib.rs's call, flat::bodies)
        self.w.value(&crate::flat::bodies(v));
        self.count += 1;
    }
}

/// Where the placed stage's objects go: onto the list, or written and dropped (Streamed).
pub(crate) struct ObjectSink<'a> {
    pub(crate) list: &'a mut Vec<Value>,
    pub(crate) stream: Option<&'a mut Streamed>,
}

impl ObjectSink<'_> {
    pub(crate) fn push(&mut self, v: Value) {
        match &mut self.stream {
            Some(s) => s.put(v),
            None => self.list.push(v),
        }
    }
}

pub struct PlacedOut {
    pub owned: Vec<(String, f64)>,
    pub markers: Vec<(String, Vec<Value>)>,
    pub in_views: Vec<(Value, String)>,
    pub stamps: Vec<(String, Value)>,
    pub stair_parts_drawn: f64,
    pub boxed: f64,
    /// the lamps made into lights (building.ts's lampLight), in order
    pub lights: Vec<Value>,
    /// how many of those stand at their scripts' LIGHT, and how many at their own place (no LIGHT, or no run)
    pub lamps_script: f64,
    pub lamps_origin: f64,
}

/// building.ts's lampLight: a lamp as a point light of its story, named by its element ID, its switch, colour and intensity as
/// read (white when the colour is not given, a brightness of 1 when there is no intensity). It stands where its 3D script's
/// first LIGHT stands in the part's frame (metres, through the frame as at3 gives it), else at `corner` (mm, absolute z) raised
/// by `height` (mm).
fn lamp_light(o: &Value, storey: &Value, category: &Value, run: Option<&PartRun>, frame: &Frame, corner: V3, height: f64) -> Value {
    let p: V3 = match run.and_then(|r| r.light) {
        Some(l) => [frame.o[0] + (l[0] * frame.x[0] + l[1] * frame.y[0]) * M, frame.o[1] + (l[0] * frame.x[1] + l[1] * frame.y[1]) * M, frame.o[2] + l[2] * M],
        None => [corner[0], corner[1], corner[2] + height],
    };
    let (r, g, b) = match o.get("color") {
        Value::Obj(_) => (fnum(o.get("color").get("r")) / 255.0, fnum(o.get("color").get("g")) / 255.0, fnum(o.get("color").get("b")) / 255.0),
        _ => (1.0, 1.0, 1.0),
    };
    let brightness = match o.get("intensity").as_f64() {
        Some(i) if i.is_finite() && i >= 0.0 => i / 100.0,
        _ => 1.0,
    };
    Value::Obj(
        Obj::new()
            .set("storey", storey.clone())
            .set("category", category.clone())
            .set("name", o.get("id").clone())
            .set("on", truthy(o.get("on")))
            .set("color", Value::Obj(Obj::new().set("r", r).set("g", g).set("b", b).0))
            .set("brightness", brightness)
            .set("at", Value::Obj(Obj::new().set("x", p[0]).set("y", p[1]).set("z", p[2]).0))
            .set("kind", "point")
            .0,
    )
}

/// JavaScript's `!x` for a coordinate: zero or NaN.
fn falsy(x: f64) -> bool {
    x == 0.0 || x.is_nan()
}

/// The owner's kind as text ("" when the part has no owner).
fn kind_of(o: &Value) -> String {
    if truthy(o.get("owner")) {
        o.get("owner").get("kind").as_str().unwrap_or("").to_string()
    } else {
        String::new()
    }
}

/// The owner's GUID as text ("" when there is none).
fn guid_of_owner(o: &Value) -> String {
    o.get("owner").get("guid").as_str().unwrap_or("").to_string()
}

/// The library part's subtype in upper case, when it has one (`o.libPart?.subtype?.toUpperCase()`).
fn subtype_of(o: &Value, table: &PartTable) -> Option<String> {
    table.lib_part(o).get("subtype").as_str().map(|s| crate::jsx::upper_str(&s))
}

/// Whether the text contains any of the words (the regular expressions' `test`, case as written).
fn has_any(text: &str, words: &[&str]) -> bool {
    words.iter().any(|w| text.contains(w))
}

/// An object's entries with text keys (Object.entries; empty for anything that is not an object).
fn entries_of(v: &Value) -> Vec<(String, Value)> {
    match v {
        Value::Obj(kv) => kv.iter().map(|(k, val)| (k.as_str().to_string(), val.clone())).collect(),
        _ => Vec::new(),
    }
}

/// `nodes[k]` is truthy (an index past the list, or one that is not a whole number, is undefined).
fn node_truthy(nodes: &[Value], k: &Value) -> bool {
    match k.as_f64() {
        Some(i) if i.fract() == 0.0 && i >= 0.0 && (i as usize) < nodes.len() => truthy(&nodes[i as usize]),
        _ => false,
    }
}

/// building.ts's hasSize on a run's bodies: some face point stands apart from the first.
fn has_size_body(bodies: &[crate::gdl::runtime::Body]) -> bool {
    let mut first: Option<V3> = None;
    for b in bodies {
        for f in &b.faces {
            for p in &f.pts {
                match first {
                    None => first = Some(*p),
                    Some(a) => {
                        if (p[0] - a[0]).abs() + (p[1] - a[1]).abs() + (p[2] - a[2]).abs() > 1e-9 {
                            return true;
                        }
                    }
                }
            }
        }
    }
    false
}

/// Adds `by` to a tally keyed by text, in the order its keys first appear (a JavaScript Map's order).
fn bump(tally: &mut Vec<(String, f64)>, key: &str, by: f64) {
    match tally.iter_mut().find(|(k, _)| k == key) {
        Some(slot) => slot.1 += by,
        None => tally.push((key.to_string(), by)),
    }
}

/// building.ts's objectFrame: a placed part's frame from its origin. A stair's or railing's part has its run's own placement,
/// which turns it by its stair's step line; any other its own angle and mirror, not those of the run, which parts alike share.
pub(crate) fn object_frame(o: &Value, origin: V3, run: Option<&PartRun>) -> Frame {
    match run {
        Some(r) => {
            let m = if truthy(o.get("owner")) { r.place } else { crate::gdl_host::object_turn(fnum(o.get("angle")), truthy(o.get("mirrored"))) };
            Frame { o: origin, x: [m[0], m[4]], y: [m[1], m[5]] }
        }
        None => {
            let angle = fnum(o.get("angle"));
            let sign = if truthy(o.get("mirrored")) { -1.0 } else { 1.0 };
            Frame { o: origin, x: [js::cos(angle) * sign, js::sin(angle) * sign], y: [-js::sin(angle), js::cos(angle)] }
        }
    }
}

/// partBodiesOf(run, frame, look) with the setup's look.
fn bodies_of_run(setup: &Setup, run: &PartRun, frame: &Frame) -> Vec<Value> {
    let look = |m: f64| look_of(setup, m);
    part_bodies_of(&run.bodies, Some(&run.materials), frame, &look)
}

/// partBodiesOf for the bodies a stair or railing gives (no materials), with the setup's look.
fn bodies_of_list(setup: &Setup, bodies: &[Value], frame: &Frame) -> Vec<Value> {
    let look = |m: f64| look_of(setup, m);
    let converted: Vec<crate::gdl::runtime::Body> = bodies.iter().map(body_of).collect();
    part_bodies_of(&converted, None, frame, &look)
}

/// The placed element's gdlSet and classification, in that order (`...gdlSet(...), ...classified(...)`).
fn properties_of(setup: &Setup, o: &Value, table: &PartTable) -> R<Obj> {
    let mut props = Obj::new();
    if let Some((k, v)) = gdl_set(&lib_name(o, table), &table.params(o)) {
        props = props.set(k, v);
    }
    if let Value::Obj(c) = setup.classified(o.get("guid"))? {
        for (k, v) in c {
            props = props.set(k, v);
        }
    }
    Ok(props)
}

/// Whether the object has the key (JavaScript's `"on" in o`).
fn has_key(o: &Value, key: &str) -> bool {
    matches!(o, Value::Obj(kv) if kv.iter().any(|(k, _)| k.as_str() == key))
}

/// A plan item's draw: its shape and attrs moved out of the item (the item has no later reader), as `draw_row` would clone them.
fn draw_take(storey: &Value, category: &Value, mut it: Value) -> Value {
    let mut take = |key: &str| -> Value {
        match &mut it {
            Value::Obj(kv) => kv.iter_mut().find(|(k, _)| k.as_str() == key).map(|(_, v)| v.take()).unwrap_or(Value::Undefined),
            _ => Value::Undefined,
        }
    };
    let shape = take("shape");
    let attrs = take("attrs");
    draw_row(storey, category, shape, attrs)
}

/// The part's plan symbol (partPlan with archicadObjects' planLook) as { shape, attrs } values.
pub(crate) fn plan_items(setup: &Setup, fill_kinds: &[(Value, Value)], run: &PartRun, frame: &Frame) -> Vec<Value> {
    let pen = |p: f64| setup.pen_of(&Value::Num(p));
    let fill = |pattern: f64, pen_n: f64, background: f64| plan_fill(setup, fill_kinds, pattern, pen_n, background);
    let look = PlanLook { pen: &pen, fill: &fill, text_height: TEXT_HEIGHT };
    part_plan(&run.plan, frame, &look)
}

/// turnedFrame: a part's frame at `o` turned by `turn` in plan.
fn turned_frame(o: V3, turn: f64) -> Frame {
    Frame { o, x: [js::cos(turn), js::sin(turn)], y: [-js::sin(turn), js::cos(turn)] }
}

/// Whether a placed part's GUID is one a curtain wall panel drew (`strict_eq` with each drawn panel's GUID: text is looked up in
/// the set of the drawn panels' text GUIDs, which only equal text; anything else is compared one by one).
fn drawn_panel(drawn: &[Value], guids: &HashSet<&str>, guid: &Value) -> bool {
    match guid.as_str() {
        Some(text) => guids.contains(text),
        None => drawn.iter().any(|g| strict_eq(g, guid)),
    }
}

/// The placed stage: archicadPlacedObjects over the file's objects and lamps. The bodies go onto `objects`, the draws onto
/// `drawing`, the skips and approximations on `setup`; `runs` is the file's runOf (shared with the doors' stage).
pub(crate) fn placed_stage(setup: &mut Setup, src: &Sources<'_>, runs: &mut RunOf<'_, '_>, objects: &mut ObjectSink<'_>, drawing: &mut Vec<Value>) -> R<PlacedOut> {
    let lp = src.lp;
    let railings = arr(src.structure.get("railings"));
    // the host read's stairs (host_read.rs's stair pick keeps the GUIDs) are what the stair functions read
    // one conversion of the read's objects, shared by the stair read and the railing read
    let read_objects = src.read_objects.clone();
    let stairs_read = component_globals::read_with_objects(src.read, read_objects.clone());
    let rails_read = railing_globals::read_with_objects(src.read, read_objects);
    let outline = Value::Obj(Obj::new().set("fillPattern", 0.0).0);
    let fill_kinds: Vec<(Value, Value)> = arr(src.attributes.get("fills")).iter().map(|f| (f.get("index").clone(), f.get("kind").clone())).collect();
    let stamped: HashSet<String> = arr(src.drafting.get("zones")).iter().filter_map(|z| z.get("stamp").as_str().filter(|s| !s.is_empty()).map(String::from)).collect();
    let databases: &[(Value, Value)] = match src.drafting.get("databases") {
        Value::Map(e) => e.as_slice(),
        _ => &[],
    };

    // a railing's lead-in segment's parts (kept, never placed), the rail ends it places where its first node was left, the
    // parts a later node owns (drawn on that node), and each railing part's railing (the first one that names it)
    let mut unused: HashSet<String> = HashSet::new();
    // each stair part's stair (the first one that names it), and the stringers and beams among them
    let stairs = arr(src.structure.get("stairs"));
    let mut stair_of_part: HashMap<String, usize> = HashMap::new();
    for (i, s) in stairs.iter().enumerate() {
        unused.extend(arr(s.get("unusedParts")).iter().filter_map(|g| g.as_str().map(String::from)));
        for key in ["treads", "risers", "structures"] {
            for g in arr(s.get(key)).iter().filter_map(|g| g.as_str()) {
                stair_of_part.entry(g.to_string()).or_insert(i);
            }
        }
    }
    let mut lead_in_points: Vec<(f64, f64)> = Vec::new();
    let mut node_owned: HashSet<String> = HashSet::new();
    let mut railing_of_part: HashMap<String, usize> = HashMap::new();
    for (i, rl) in railings.iter().enumerate() {
        for g in arr(rl.get("unusedParts")) {
            if let Some(s) = g.as_str() {
                unused.insert(s.to_string());
            }
        }
        if truthy(rl.get("leadIn")) {
            lead_in_points.push((fnum(rl.get("leadIn").get("x")), fnum(rl.get("leadIn").get("y"))));
        }
        let nodes = arr(rl.get("nodes"));
        for (g, k) in entries_of(rl.get("nodeParts")) {
            if node_truthy(nodes, &k) {
                node_owned.insert(g);
            }
        }
        let mut guids: Vec<String> = entries_of(rl.get("componentSegment")).into_iter().map(|(g, _)| g).collect();
        guids.extend(entries_of(rl.get("nodeParts")).into_iter().map(|(g, _)| g));
        for (_, list) in entries_of(rl.get("parts")) {
            match &list {
                Value::Arr(items) => guids.extend(items.iter().filter_map(|g| g.as_str().map(String::from))),
                other => guids.extend(other.as_str().map(String::from)),
            }
        }
        for g in guids {
            railing_of_part.entry(g).or_insert(i);
        }
    }
    let at_lead_in = |o: &Value| -> bool {
        let kind = kind_of(o);
        if !has_any(&kind, &["rail end", "railing connection"]) {
            return false;
        }
        let guid = guid_of_owner(o);
        let (px, py) = (fnum(o.get("position").get("x")), fnum(o.get("position").get("y")));
        !node_owned.contains(&guid) && lead_in_points.iter().any(|(lx, ly)| js::hypot(&[lx - px, ly - py]) < 0.5)
    };

    let mut boxed = 0.0;
    let mut owned: Vec<(String, f64)> = Vec::new();
    let mut markers: Vec<(String, Vec<Value>)> = Vec::new();
    let mut in_views: Vec<(Value, String)> = Vec::new();
    let mut stamps: Vec<(String, Value)> = Vec::new();
    let mut stair_parts_drawn = 0.0;
    let mut lights: Vec<Value> = Vec::new();
    let (mut lamps_script, mut lamps_origin) = (0.0, 0.0);
    let no_macro: Vec<u16> = "no macro ".encode_utf16().collect();
    let parts: Vec<&Value> = arr(lp.get("objects")).iter().chain(arr(lp.get("lamps")).iter()).collect();
    // the panels the curtain walls drew, by GUID text (a set; the panels with no text GUID are compared one by one)
    let drawn_guids: HashSet<&str> = src.panels_drawn.iter().filter_map(|g| g.as_str()).collect();

    // a plain rail's end caps (railing finishes with no library part of their own): each drawn on its end's node, by its
    // railing's data, sized as its rail's section (the rail's own Symb parameters, when it has one)
    for rl in railings.iter() {
        for g in arr(rl.get("caps")).iter().filter_map(|c| c.as_str().map(String::from)) {
            let Some((_, k)) = entries_of(rl.get("nodeParts")).into_iter().find(|(x, _)| *x == g) else { continue };
            let nodes = arr(rl.get("nodes"));
            if !node_truthy(nodes, &k) {
                continue;
            }
            let node = &nodes[k.as_f64().unwrap_or(0.0) as usize];
            let storey = setup.story_of(rl.get("floor"), rl.get("story"));
            if matches!(storey, Value::Null) {
                continue;
            }
            let rail = entries_of(rl.get("partRails")).into_iter().find(|(x, _)| *x == g).and_then(|(_, r)| r.as_str().map(String::from));
            let rail_part = rail.as_ref().and_then(|rg| arr(lp.get("objects")).iter().find(|q| truthy(q.get("owner")) && guid_of_owner(q) == *rg));
            let params = match rail_part {
                Some(p) => component_globals::placed_of_part(p, src.table).params,
                None => Vec::new(),
            };
            let cap = Placed {
                owner: Some(("railing finish".to_string(), g.clone())),
                pos: component_globals::Pos3 { x: fnum(node.get("x")), y: fnum(node.get("y")), z: 0.0 },
                angle: 0.0,
                lib_file: None,
                lib_subtype: None,
                params,
            };
            let drawn = railing_part_bodies(&rails_read, &cap);
            if drawn.is_empty() {
                continue;
            }
            let origin: V3 = [fnum(node.get("x")) * M, fnum(node.get("y")) * M, fnum(&setup.elevation(&storey)?)];
            let frame = Frame { o: origin, x: [1.0, 0.0], y: [0.0, 1.0] };
            let mut bodies = bodies_of_list(setup, &drawn, &frame);
            if railing_line(&rails_read, &cap).is_some() {
                bodies = bodies.iter().map(|b| lift_faces(b, &rails_read, &cap)).collect();
            }
            if !bodies.is_empty() {
                let category = setup.category_of(rl.get("layer"))?;
                let mut props = Obj::new();
                if let Value::Obj(c) = setup.classified(&Value::Str(g.clone()))? {
                    for (k2, v) in c {
                        props = props.set(k2, v);
                    }
                }
                objects.push(Value::Obj(
                    Obj::new()
                        .set("storey", storey.clone())
                        .set("category", category)
                        .set("name", Value::Str(String::new()))
                        .set("type", Value::Str("railing finish".to_string()))
                        .set("properties", Value::Obj(props.0))
                        .set("bodies", Value::Arr(bodies))
                        .0,
                ));
            }
        }
    }

    for o in parts {
        let has_owner = truthy(o.get("owner"));
        if has_owner && (unused.contains(&guid_of_owner(o)) || at_lead_in(o)) {
            continue;
        }
        // a panel the curtain walls stage drew (its own library part's bodies)
        if drawn_panel(src.panels_drawn, &drawn_guids, o.get("guid")) {
            continue;
        }
        let kind = kind_of(o);
        if has_owner && kind == "section segment" {
            // a section's or elevation's built-in marker on the plan (its story markers are drawn in its view)
            let name_is_marker = lib_name(o, src.table).as_str().is_some_and(|n| crate::jsx::contains_ascii_ci(n, "story marker"));
            let story = subtype_of(o, src.table).is_some_and(|s| s.starts_with(STORY_MARKER));
            if !name_is_marker && !story {
                let guid = guid_of_owner(o);
                match markers.iter_mut().find(|(g, _)| *g == guid) {
                    Some(slot) => slot.1.push(o.clone()),
                    None => markers.push((guid, vec![o.clone()])),
                }
            } else {
                bump(&mut owned, "story marker", 1.0);
            }
            continue;
        }
        if has_owner {
            // a stair's or railing's part: drawn in 3D by its scripts from what its stair or railing gives it; its stair or
            // railing draws the plan
            // the part as the stair and railing functions read it: built only for a kind they can read (unused_stair_slot and
            // on_upright_segment name only a stair part or a railing's kind, so other kinds need no part)
            let stair_like = has_any(&kind, STAIR_OR_RAIL_WORDS);
            let placed: Placed = if stair_like { component_globals::placed_of_part(o, src.table) } else { component_globals::placed_of_value(&Value::Undefined) };
            if stair_like && runs.has_library() && !on_upright_segment(&rails_read, &placed) {
                // a railing's part is on its railing's story: its Symb's floor is often the ground floor's; a stair's part that
                // names no floor is on its stair's story, its height the project's own
                let owner_guid = guid_of_owner(o);
                let own_stair = stair_of_part.get(&owner_guid).map(|&i| &stairs[i]);
                let own_railing = railing_of_part.get(&owner_guid).map(|&i| &railings[i]);
                let stair_height = own_railing.is_none() && own_stair.is_some() && !truthy(o.get("floor"));
                let own_storey = match own_railing.or(if stair_height { own_stair } else { None }) {
                    Some(own) => setup.story_of(own.get("floor"), own.get("story")),
                    None => Value::Null,
                };
                let storey = if matches!(own_storey, Value::Null) { setup.story_of(o.get("floor"), &Value::Undefined) } else { own_storey };
                let run: Option<Rc<PartRun>> = if matches!(storey, Value::Null) || stale_rail_profile(&placed) {
                    None
                } else {
                    // without a library there is no run (run_of gives None), so the part is built only with one
                    if runs.has_library() {
                        runs.run_of(&part_in(&record_of(o, false, src.table)), None).map_err(|_| to_typescript("a stair or railing part's run is handed to the TypeScript"))?
                    } else {
                        None
                    }
                };
                // a curtain wall's scripted part stands at the project's origin: its curtain wall draws the panel plainly
                let (x, y, z) = (fnum(o.get("position").get("x")), fnum(o.get("position").get("y")), fnum(o.get("position").get("z")));
                if kind.contains("curtain") && run.as_ref().is_some_and(|r| r.via != "builtin") && falsy(x) && falsy(y) {
                    setup.approx(if kind.contains("panel") {
                        "curtain wall panels made by their own library parts are plain panels where the panel's corners aren't read"
                    } else {
                        "curtain wall junctions and accessories made by their own library parts are left out"
                    });
                    continue;
                }
                if !matches!(storey, Value::Null) {
                    let origin: V3 = [x * M, y * M, if stair_height { 0.0 } else { fnum(&setup.elevation(&storey)?) } + z * M];
                    // a railing's part its own script drew, standing at the project's origin, is drawn from its railing's data
                    let unplaced = has_any(&kind, &["rail", "post", "panel", "baluster", "connection", "finish"]) && run.as_ref().is_some_and(|r| r.via != "builtin") && falsy(x) && falsy(y) && falsy(z);
                    // a stair's part drawn from its stair's data rather than by its script: a straight stringer, or a tread or
                    // riser whose script lacks the macro that draws it
                    let lacks_macro = run.as_deref().is_some_and(|r| r.warnings.iter().any(|(k, _)| k.starts_with(&no_macro)));
                    let stringer = flight_stringer_bodies(&stairs_read, &placed);
                    let is_stringer = !stringer.is_empty();
                    let plate = own_stair.is_some_and(|s| !arr(s.get("structures")).iter().any(|g| g.as_str() == Some(owner_guid.as_str())));
                    let plain = if is_stringer {
                        stringer
                    } else if lacks_macro && plate {
                        stair_part_bodies(&stairs_read, &placed)
                    } else {
                        Vec::new()
                    };
                    let mut bodies: Vec<Value> = match run.as_deref() {
                        _ if !plain.is_empty() => bodies_of_list(setup, &plain, &turned_frame(origin, stair_part_angle(&stairs_read, &placed))),
                        Some(r) if !unplaced => bodies_of_run(setup, r, &object_frame(o, origin, Some(r))),
                        _ => Vec::new(),
                    };
                    if !bodies.is_empty() && !plain.is_empty() && !is_stringer {
                        stair_parts_drawn += 1.0;
                    }
                    if bodies.is_empty() {
                        // a tread, riser or stringer whose macro is in Archicad's own library, or a railing part its script can't draw
                        let drew_at_a_point = match run.as_deref() {
                            Some(r) => !unplaced && r.via != "builtin" && has_size_body(&r.bodies) && !lacks_macro,
                            None => false,
                        };
                        let stair_part = if drew_at_a_point { Vec::new() } else { stair_part_bodies(&stairs_read, &placed) };
                        let drawn = if stair_part.is_empty() { railing_part_bodies(&rails_read, &placed) } else { stair_part.clone() };
                        let turn = if stair_part.is_empty() { fnum(o.get("angle")) } else { stair_part_angle(&stairs_read, &placed) };
                        if !drawn.is_empty() {
                            bodies = bodies_of_list(setup, &drawn, &turned_frame(origin, turn));
                            if !bodies.is_empty() && !stair_part.is_empty() {
                                stair_parts_drawn += 1.0;
                            }
                        }
                    }
                    if !bodies.is_empty() {
                        // a railing's part stands on its railing's reference line, which climbs a stair with its nodes
                        if has_any(&kind, &["rail", "post", "panel", "baluster", "connection", "finish"]) && railing_line(&rails_read, &placed).is_some() {
                            bodies = bodies.iter().map(|b| lift_faces(b, &rails_read, &placed)).collect();

                        }
                        let category = setup.category_of(o.get("layer"))?;
                        let props = properties_of(setup, o, src.table)?;
                        let at = objects.list.len();
                        objects.push(Value::Obj(
                            Obj::new()
                                .set("storey", storey.clone())
                                .set("category", category)
                                .set("name", o.get("id").clone())
                                .set("type", lib_name(o, src.table))
                                .set("properties", Value::Obj(props.0))
                                .set("bodies", Value::Arr(bodies))
                                .0,
                        ));
                        setup.made_as(o.get("guid"), at);
                        continue;
                    }
                }
            }
            // a tread or riser slot Archicad keeps unused draws nothing there either
            if !unused_stair_slot(&stairs_read, &placed) && !on_upright_segment(&rails_read, &placed) {
                bump(&mut owned, &kind, 1.0);
            }
            continue;
        }
        // a zone's stamp is kept for its zone (the file gives it no story)
        let guid = o.get("guid").as_str().unwrap_or("").to_string();
        if stamped.contains(&guid) {
            match stamps.iter_mut().find(|(g, _)| *g == guid) {
                Some(slot) => slot.1 = o.clone(),
                None => stamps.push((guid, o.clone())),
            }
            continue;
        }
        // a layout's drawing title is on its sheet, not in the model
        if subtype_of(o, src.table).is_some_and(|s| s.starts_with(DRAWING_TITLE)) {
            setup.skip("drawing titles", 1.0);
            continue;
        }
        // a part drawn in a view other than a floor plan isn't in the model (a hotlinked module's copy is placed with its placements)
        let view_kind: Option<&Value> = if truthy(o.get("database")) { entries_get(databases, o.get("database")) } else { None };
        if let Some(vk) = view_kind.filter(|v| truthy(v) && v.as_str() != Some("floorPlan")) {
            if vk.as_str() != Some("hotlinkModule") {
                in_views.push((o.clone(), vk.as_str().unwrap_or("").to_string()));
            }
            continue;
        }
        let storey = setup.story_of(o.get("floor"), &Value::Undefined);
        if matches!(storey, Value::Null) {
            continue;
        }
        let a2 = fnum(o.get("a")) * M;
        let b2 = fnum(o.get("b")) * M;
        let height = match o.get("height") {
            Value::Undefined | Value::Null => 0.0,
            v => fnum(v),
        };
        let h = height * M;
        let sized = a2 > 0.0 || b2 > 0.0;
        let angle = fnum(o.get("angle"));
        let dir = P { x: js::cos(angle), y: js::sin(angle) };
        let n = P { x: -dir.y, y: dir.x };
        let sx = if truthy(o.get("mirrored")) { -1.0 } else { 1.0 };
        let z = fnum(&setup.elevation(&storey)?) + fnum(o.get("position").get("z")) * M;
        let corner: V3 = [fnum(o.get("position").get("x")) * M, fnum(o.get("position").get("y")) * M, z];
        let u: V3 = [dir.x * a2 * sx, dir.y * a2 * sx, 0.0];
        let v: V3 = [n.x * b2, n.y * b2, 0.0];
        let category = setup.category_of(o.get("layer"))?;
        // without a library there is no run (run_of gives None): the key and the part are built only with one
        let run: Option<Rc<PartRun>> = if runs.has_library() {
            runs.run_of_with(object_key(o, src.table), || part_in(&record_of(o, false, src.table))).map_err(|_| to_typescript("a placed part's run is handed to the TypeScript"))?
        } else {
            None
        };
        // a grid line's marker whose script is in Archicad's own library: its line and bubbles drawn from its parameters
        if run.is_none() {
            let pen = |p: f64| -> R<Value> { Ok(setup.pen_of(&Value::Num(p))) };
            if let Some(grid) = grid_marker(o, src.table, PLAN_SCALE, &pen)? {
                // on every story's plan where it shows on all (AC_StoryVisibility "All"), as Archicad shows it
                let all = match src.table.param_list(o) {
                    Some(l) => (0..l.len()).any(|i| l.name(i) == "AC_StoryVisibility_i" && l.num(i) == Some(1.0)),
                    None => arr(&src.table.params(o)).iter().any(|q| q.get("name").as_str() == Some("AC_StoryVisibility_i") && q.get("value").as_f64() == Some(1.0)),
                };
                let stories: Vec<Value> = if all { (0..setup.storeys.len()).map(|k| Value::Num(k as f64)).collect() } else { vec![storey.clone()] };
                for k in &stories {
                    for it in &grid {
                        drawing.push(draw_row(k, &category, it.get("shape").clone(), it.get("attrs").clone()));
                    }
                }
                continue;
            }
        }
        let frame = object_frame(o, corner, run.as_deref());
        // a lamp is a light, with or without a body (lamp_light)
        if has_key(o, "on") {
            lights.push(lamp_light(o, &storey, &category, run.as_deref(), &frame, corner, h));
            if run.as_deref().is_some_and(|r| r.light.is_some()) {
                lamps_script += 1.0;
            } else {
                lamps_origin += 1.0;
            }
        }
        let bodies: Vec<Value> = match run.as_deref() {
            Some(r) => bodies_of_run(setup, r, &frame),
            None => Vec::new(),
        };
        // the lines it draws in 3D: some parts are nothing else (a person's contour)
        let lines: Vec<Value> = match run.as_deref() {
            Some(r) => part_lines(&r.wires, &frame, &|p| setup.pen_of(&Value::Num(p))),
            None => Vec::new(),
        };
        // a label, stamp, marker or plan symbol, or a part its scripts draw nothing in 3D for: its plan symbol, with nothing in 3D
        let subtype = subtype_of(o, src.table);
        let model_part = match &subtype {
            None => true,
            Some(s) => s.is_empty() || s == SUBTYPE_GENERAL_OBJECT || s == SUBTYPE_MODEL_ELEMENT || s == SUBTYPE_LAMP,
        };
        let plan_len = run.as_ref().map_or(0, |r| r.plan.len());
        if !sized && bodies.is_empty() && lines.is_empty() && plan_len == 0 {
            // a part of no size that draws nothing: a section's story marker, an opening's plan marker, else an object of no size
            // (a lamp of no size is a light all the same, made above, so it is not counted as left out)
            if !has_key(o, "on") {
                let reason = match &subtype {
                    Some(s) if s.starts_with(STORY_MARKER) => "story markers",
                    Some(s) if s.starts_with(OPENING_SYMBOL) => "openings' plan symbols (the openings are cut)",
                    _ => "objects of no size",
                };
                setup.skip(reason, 1.0);
            }
            continue;
        }
        if let Some(r) = run.as_deref() {
            if bodies.is_empty() && plan_len > 0 && (!r.has3d || !model_part || (lines.is_empty() && (ran_clean(r) || !sized))) {
                for it in plan_items(setup, &fill_kinds, r, &frame) {
                    drawing.push(draw_take(&storey, &category, it));
                }
                continue;
            }
        }
        let undrawn = if bodies.is_empty() && run.is_none() && runs.has_library() { runs.undrawn(&part_in(&record_of(o, false, src.table))) } else { None };
        if let Some(why) = undrawn {
            // an archive packs every library part it has: one it lacks, Archicad doesn't draw in 3D either (a dot stands for it)
            if sized {
                let ax = if a2 == 0.0 || a2.is_nan() { 1.0 } else { a2 };
                let scaled = P { x: u[0] / ax, y: u[1] / ax };
                let shape = Value::Obj(Obj::new().set("kind", "polygon").set("points", pts_value(footprint(corner, scaled, n, a2, b2))).set("closed", true).0);
                drawing.push(draw_row(&storey, &category, shape, outline.clone()));
            }
            setup.skip(why, 1.0);
            continue;
        }
        if bodies.is_empty() && lines.is_empty() {
            boxed += 1.0;
        }
        let kind_key = if has_key(o, "on") { "Archicad Lamp" } else { "Archicad Object" };
        let mut props = Obj::new().set(
            kind_key,
            Value::Arr(vec![
                text_row("Element ID", o.get("id").clone()),
                text_row("Library Part", lib_name(o, src.table)),
                length_row("A", fnum(o.get("a"))),
                length_row("B", fnum(o.get("b"))),
                length_row("Height", height),
            ]),
        );
        if let Some((k, val)) = gdl_set(&lib_name(o, src.table), &src.table.params(o)) {
            props = props.set(k, val);
        }
        if let Value::Obj(c) = setup.classified(o.get("guid"))? {
            for (k, val) in c {
                props = props.set(k, val);
            }
        }
        let box_bodies = if bodies.is_empty() && lines.is_empty() {
            let faces = box_faces(corner, u, v, [0.0, 0.0, js::max(h, 10.0)]);
            vec![Value::Obj(Obj::new().set("faces", Value::Arr(faces.into_iter().map(Value::Nums).collect())).set("box", true).0)]
        } else {
            bodies.clone()
        };
        let mut placed_part = Obj::new()
            .set("storey", storey.clone())
            .set("category", category.clone())
            .set("name", o.get("id").clone())
            .set("type", lib_name(o, src.table))
            .set("properties", Value::Obj(props.0))
            .set("bodies", Value::Arr(box_bodies));
        if !lines.is_empty() {
            placed_part = placed_part.set("lines", Value::Arr(lines));
        }
        if !bodies.is_empty() && truthy(src.table.lib_part(o)) {
            let file = units_of(src.table.lib_part(o).get("fileName"));
            let params: Vec<(Vec<u16>, Value)> = arr(&src.table.params(o)).iter().map(|p| (units_of(p.get("name")), p.get("value").clone())).collect();
            let placement = Obj::new().set("at", Value::Obj(Obj::new().set("x", frame.o[0]).set("y", frame.o[1]).set("z", frame.o[2]).0)).set("turn", js::atan2(frame.x[1], frame.x[0]));
            placed_part = placed_part.set("typeKey", Value::Str16(part_key(&file, &params))).set("placement", Value::Obj(placement.0));
        }
        let at = objects.list.len();
        objects.push(Value::Obj(placed_part.0));
        setup.made_as(o.get("guid"), at);
        // its plan symbol, or else its footprint where it has a size
        let symbol = match run.as_deref() {
            Some(r) => plan_items(setup, &fill_kinds, r, &frame),
            None => Vec::new(),
        };
        if !symbol.is_empty() {
            for it in symbol {
                drawing.push(draw_take(&storey, &category, it));
            }
        } else if sized {
            // (a2 || 1): a zero or NaN length divides by one
            let ax = if a2 == 0.0 || a2.is_nan() { 1.0 } else { a2 };
            let scaled = P { x: u[0] / ax, y: u[1] / ax };
            let shape = Value::Obj(Obj::new().set("kind", "polygon").set("points", pts_value(footprint(corner, scaled, n, a2, b2))).set("closed", true).0);
            drawing.push(draw_row(&storey, &category, shape, outline.clone()));
        }
    }
    // the lamps' approximation, noted as archicadPlacedObjects notes it (building.ts), after its loop
    if lamps_script + lamps_origin != 0.0 {
        setup.approx(if lamps_script == 0.0 {
            "Lamps are point lights at their lamp's place"
        } else if lamps_origin == 0.0 {
            "Lamps are point lights at their scripts' light"
        } else {
            "Lamps are point lights at their scripts' light, or at their own place where their scripts make none"
        });
    }
    Ok(PlacedOut { owned, markers, in_views, stamps, stair_parts_drawn, boxed, lights, lamps_script, lamps_origin })
}

/// A railing part's body with each z lifted to its railing's line at the x and y before it (`v + line(x, y) * M`).
fn lift_faces(b: &Value, rails: &railing_globals::Read, part: &Placed) -> Value {
    let faces: Vec<Value> = arr(b.get("faces"))
        .iter()
        .map(|f| {
            let vs: Vec<f64> = f.nums().unwrap_or_default();
            let mut out = vs.clone();
            for i in (2..vs.len()).step_by(3) {
                let up = railing_line_at(rails, part, vs[i - 2] / M, vs[i - 1] / M).unwrap_or(f64::NAN);
                out[i] = vs[i] + up * M;
            }
            Value::Nums(out)
        })
        .collect();
    match b {
        Value::Obj(kv) => Value::Obj(Obj(kv.clone()).set("faces", Value::Arr(faces)).0),
        _ => b.clone(),
    }
}

/// archicadObjects' tail after the placed stage (building.ts, from its stair and railing parts to its return): the stair and
/// railing parts that drew nothing and the story markers are skipped, the sections' and elevations' markers are drawn on every
/// story's plan, and the approximations the markers, stairs (`stairs_drawn`, the frame stage's count) and boxes (`boxed`, the
/// doors' and the placed objects') make are counted.
pub fn placed_tail(setup: &mut Setup, placed: &PlacedOut, stairs_drawn: f64, boxed: f64, drawing: &mut Vec<Value>, table: &PartTable) -> R<()> {
    let mut parts = 0.0;
    for (kind, n) in &placed.owned {
        let k = kind.as_str();
        // a stair's own plan symbols (grid, numbering, walking line, description) are drawn from its lines
        if k == "stair" {
            continue;
        } else if k.contains("stair") || k.contains("rail") {
            parts += n;
        } else if k == "story marker" {
            setup.skip("story markers", *n);
        }
    }
    setup.skip("stair and railing parts whose scripts drew nothing", parts);
    // sections and elevations on the plan, drawn plainly from their built-in markers, on every story's plan
    let mut markers_drawn = 0usize;
    for (_, group) in &placed.markers {
        let items = {
            let pen = |p: f64| -> R<Value> { Ok(setup.pen_of(&Value::Num(p))) };
            section_marks(group, table, PLAN_SCALE, &pen)?
        };
        if items.is_empty() {
            continue;
        }
        markers_drawn += 1;
        let category = setup.category_of(group[0].get("layer"))?;
        for k in 0..setup.storeys.len() {
            for it in &items {
                drawing.push(draw_row(&Value::Num(k as f64), &category, it.get("shape").clone(), it.get("attrs").clone()));
            }
        }
    }
    if markers_drawn > 0 {
        setup.approx("section and elevation markers are drawn plainly: a section's line and a bubble with its ID at each end, an elevation's bubble with its ID");
    }
    if stairs_drawn != 0.0 && !stairs_drawn.is_nan() {
        setup.approx(if placed.stair_parts_drawn != 0.0 {
            "stairs are their outline, step lines and walking line in plan; their treads, risers and stringers are drawn plainly from the stair's data where their scripts are in Archicad's own library"
        } else {
            "stairs are their outline, step lines and walking line in plan, with no 3D"
        });
    }
    if boxed != 0.0 && !boxed.is_nan() {
        setup.approx("doors, windows and objects whose library part isn't in the project, or whose scripts drew nothing, are drawn as plain stand-ins (doors and windows) or boxes of their size (objects)");
    }
    Ok(())
}

/// Operation 341: see building_doors.rs placed_probe (the chain, then this stage).
pub fn out_value(out: &PlacedOut, table: &PartTable) -> Value {
    Value::Obj(
        Obj::new()
            .set("owned", Value::Map(out.owned.iter().map(|(k, n)| (Value::Str(k.clone()), Value::Num(*n))).collect()))
            .set("markers", Value::Map(out.markers.iter().map(|(g, list)| (Value::Str(g.clone()), Value::Arr(list.iter().map(|r| materialized_record(r.clone(), table)).collect()))).collect()))
            .set("inViews", Value::Arr(out.in_views.iter().map(|(o, k)| Value::Obj(Obj::new().set("o", materialized_record(o.clone(), table)).set("kind", k.as_str()).0)).collect()))
            .set("stamps", Value::Map(out.stamps.iter().map(|(g, o)| (Value::Str(g.clone()), materialized_record(o.clone(), table))).collect()))
            .set("stairPartsDrawn", out.stair_parts_drawn)
            .set("placedBoxed", out.boxed)
            .set("lights", Value::Arr(out.lights.clone()))
            .0,
    )
}
