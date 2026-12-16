//! The model of a drawing (allplanModel and parseAllplan in ../src/read.ts): the visible bodies in a class per category,
//! the macros as symbols placed by each placement, the 2D lines, arcs and texts, and the auxiliary bodies in a hidden
//! class; a MeshFile in millimetres, z up, as a Value (keys in read.ts's order).

use crate::colours::Colours;
use crate::read::{read_allplan, Body, Drawing, Line, Placed, Placement};
use rodeo_format::{Obj, Value};
use std::collections::{HashMap, HashSet};

pub const MACRO_CLASS: &str = "Macros";
pub const LINE_CLASS: &str = "2D lines";
pub const ARC_CLASS: &str = "2D arcs";
pub const TEXT_CLASS: &str = "Texts";
pub const AUXILIARY_CLASS: &str = "Auxiliary bodies";

const CATEGORIES: [&str; 7] = ["Walls", "Slabs", "Columns", "Beams", "Foundations", "Stairs", "Other"];

#[derive(Clone, Copy)]
struct Rgb {
    r: f64,
    g: f64,
    b: f64,
}

fn rgb(r: f64, g: f64, b: f64) -> Rgb {
    Rgb { r, g, b }
}

/// Fixed colours by category (the drawing file holds no colour table, §8.5).
fn category_color(category: &str) -> Rgb {
    match category {
        "Walls" => rgb(0.82, 0.79, 0.74),
        "Slabs" => rgb(0.66, 0.69, 0.73),
        "Columns" => rgb(0.6, 0.65, 0.75),
        "Beams" => rgb(0.72, 0.62, 0.52),
        "Foundations" => rgb(0.52, 0.52, 0.5),
        "Stairs" => rgb(0.8, 0.7, 0.55),
        _ => rgb(0.75, 0.75, 0.75),
    }
}

/// Colour of the macro bodies (§9.4).
const MACRO_COLOR: Rgb = Rgb { r: 0.78, g: 0.64, b: 0.5 };
const AUXILIARY_COLOR: Rgb = Rgb { r: 0.6, g: 0.76, b: 0.92 };

/// The element types (§8.3): (group, subtype) to label and category.
const ELEMENT_TYPES: [(u16, &str, &str); 22] = [
    (0x0101, "Wall", "Walls"),
    (0x0103, "Column", "Columns"),
    (0x0104, "Slab", "Slabs"),
    (0x0106, "Beam", "Beams"),
    (0x0107, "Foundation", "Foundations"),
    (0x010a, "Chimney", "Other"),
    (0x010e, "Pier", "Walls"),
    (0x013e, "Finish", "Other"),
    (0x0147, "Stair part", "Stairs"),
    (0x0901, "Profile wall", "Other"),
    (0x093d, "Room", "Other"),
    (0x095f, "Terrain element", "Other"),
    (0x5916, "Door opening", "Other"),
    (0x5917, "Window opening", "Other"),
    (0x5918, "Niche", "Other"),
    (0x5919, "Wall opening", "Other"),
    (0x591b, "Beam recess", "Other"),
    (0x5923, "Slab opening", "Other"),
    (0x5924, "Slab recess", "Other"),
    (0x592a, "Door element", "Other"),
    (0x592b, "Window element", "Other"),
    (0x592d, "Recess element", "Other"),
];

/// The label and category of an element type (§8.3); None for codes not in the table.
pub fn element_type(group: u8, subtype: u8) -> Option<(&'static str, &'static str)> {
    element_type_key(((group as i32) << 8) | subtype as i32)
}

/// elementType for any numbers: read.ts keys its Map by `(group << 8) | subtype` (ToInt32 of each), so `key` is that
/// int32 as the TypeScript computes it, and a group or subtype past a byte finds the entry its bits make.
pub fn element_type_key(key: i32) -> Option<(&'static str, &'static str)> {
    ELEMENT_TYPES.iter().find(|e| e.0 as i32 == key).map(|e| (e.1, e.2))
}

/// The class of a visible body: the category of its element type, Other without one (§8.5).
fn category_of(d: &Drawing, body: &Body) -> &'static str {
    let code = body.element.and_then(|i| d.elements[i].type_code);
    code.and_then(|(g, s)| element_type(g, s)).map_or("Other", |(_, c)| c)
}

/// A body's name: its element's, else its element type's label; empty without either.
fn body_name(d: &Drawing, body: &Body) -> String {
    let Some(i) = body.element else { return String::new() };
    let element = &d.elements[i];
    if !element.name.is_empty() {
        return element.name.clone();
    }
    match element.type_code.and_then(|(g, s)| element_type(g, s)) {
        Some((label, _)) => label.to_string(),
        None => String::new(),
    }
}

/// The colour a body takes: its colour number's colour in the table when it has it, else the fallback. Colour
/// number 0 is always the fallback.
fn colour_of(body: &Body, colours: Option<&Colours>, fallback: Rgb) -> Rgb {
    let found = if body.color_number != 0 { colours.and_then(|c| c.get(body.color_number)) } else { None };
    match found {
        Some(c) => rgb(c[0] / 255.0, c[1] / 255.0, c[2] / 255.0),
        None => fallback,
    }
}

fn rgb_value(c: Rgb) -> Value {
    Obj::new().set("r", c.r).set("g", c.g).set("b", c.b).into()
}

fn xy(p: [f64; 2]) -> Value {
    Obj::new().set("x", p[0]).set("y", p[1]).into()
}

/// A MeshPart in the flat form: its name, its faces' corners (x, y, z triples, one face after another) as one run, where
/// each face starts in it (one more at the end), its colour and tag; marks the tag used. Built straight from the body's
/// faces, each copied once, with no array a face.
fn part(name: &str, body: &Body, tag: &'static str, color: Rgb, used: &mut HashSet<&'static str>) -> Value {
    used.insert(tag);
    let total: usize = body.faces.iter().map(|f| f.len()).sum();
    let mut xyz: Vec<f64> = Vec::with_capacity(total);
    let mut starts: Vec<u32> = Vec::with_capacity(body.faces.len() + 1);
    starts.push(0);
    for f in &body.faces {
        xyz.extend_from_slice(f);
        starts.push(xyz.len() as u32);
    }
    Obj::new().set("name", name).set("xyz", Value::F64s(xyz)).set("starts", Value::U32s(starts)).set("color", rgb_value(color)).set("tag", tag).into()
}

/// A 2D line as a line, a polyline as an open one, or closed when it ends where it starts.
fn line_shape(line: &Line) -> Value {
    let n = line.points.len();
    if n == 2 {
        return Obj::new().set("kind", "line").set("a", xy(line.points[0])).set("b", xy(line.points[1])).into();
    }
    // read.ts reads the ends only past four points, so a line of none or one is an open polyline as it is
    let closed = n >= 4 && line.points[0][0] == line.points[n - 1][0] && line.points[0][1] == line.points[n - 1][1];
    let kept = if closed { &line.points[..n - 1] } else { &line.points[..] };
    Obj::new()
        .set("kind", "polyline")
        .set("points", Value::Arr(kept.iter().map(|p| xy(*p)).collect()))
        .set("closed", closed)
        .into()
}

fn count(skipped: &mut Obj, what: &str, n: usize) {
    if n > 0 {
        let before = skipped.get(what).and_then(Value::as_f64).unwrap_or(0.0);
        skipped.put(what.to_string(), before + n as f64);
    }
}

/// allplanModel: the drawing as a MeshFile. Throws (Err) for a drawing with nothing Rodeo reads in it.
pub fn allplan_model(d: &Drawing, colours: Option<&Colours>) -> Result<Value, String> {
    let placed: Vec<&Placement> = d.placements.iter().filter(|p| matches!(p.placed, Placed::Macro(_))).collect();
    if d.bodies.is_empty() && placed.is_empty() && d.lines.is_empty() && d.arcs.is_empty() && d.texts.is_empty() {
        let name = if d.name.is_empty() { String::new() } else { format!(" \"{}\"", d.name) };
        return Err(format!(
            "the drawing file{name} has no 3D bodies, 2D lines, arcs or texts. Rodeo reads an Allplan drawing file's 3D bodies, macros, 2D lines, arcs and texts, not yet its hatchings or layouts"
        ));
    }
    let mut used: HashSet<&'static str> = HashSet::new();
    let mut top_parts: Vec<Value> = Vec::new();
    for body in &d.bodies {
        let name = body_name(d, body);
        let category = category_of(d, body);
        top_parts.push(if body.auxiliary {
            part(&name, body, AUXILIARY_CLASS, AUXILIARY_COLOR, &mut used)
        } else {
            part(&name, body, category, colour_of(body, colours, category_color(category)), &mut used)
        });
    }
    // a symbol per macro placed, in the order first placed; a placement is one element (§9.4)
    let mut symbols: Vec<Value> = Vec::new();
    let mut symbol_of: HashMap<usize, usize> = HashMap::new();
    let mut instances: Vec<Value> = Vec::new();
    for p in &placed {
        let Placed::Macro(index) = p.placed else { continue };
        let definition = &d.macros[index];
        let symbol = match symbol_of.get(&index) {
            Some(&s) => s,
            None => {
                let mut parts: Vec<Value> = Vec::new();
                for b in &definition.bodies {
                    parts.push(if b.auxiliary {
                        part("", b, AUXILIARY_CLASS, AUXILIARY_COLOR, &mut used)
                    } else {
                        part("", b, MACRO_CLASS, colour_of(b, colours, MACRO_COLOR), &mut used)
                    });
                }
                let name = if definition.name.is_empty() { format!("Macro {}", definition.number) } else { definition.name.clone() };
                let content = Obj::new().set("parts", Value::Arr(parts)).set("groups", Value::Arr(Vec::new())).set("instances", Value::Arr(Vec::new()));
                symbols.push(Obj::new().set("name", name.as_str()).set("content", content).into());
                symbol_of.insert(index, symbols.len() - 1);
                symbols.len() - 1
            }
        };
        used.insert(MACRO_CLASS);
        let name = if p.name.is_empty() { definition.name.as_str() } else { p.name.as_str() };
        let mut instance = Obj::new().set("symbol", symbol as f64).set("matrix", Value::Nums(p.matrix.clone())).set("tag", MACRO_CLASS);
        if !name.is_empty() {
            instance = instance.set("name", name);
        }
        instances.push(instance.into());
    }
    let mut shapes: Vec<Value> = Vec::new();
    for line in &d.lines {
        used.insert(LINE_CLASS);
        shapes.push(Obj::new().set("shape", line_shape(line)).set("tag", LINE_CLASS).into());
    }
    // an arc is a quarter turn from its start angle (the sweep is not read yet)
    for arc in &d.arcs {
        used.insert(ARC_CLASS);
        let shape = Obj::new()
            .set("kind", "arc")
            .set("center", xy(arc.center))
            .set("radius", arc.radius)
            .set("startAngle", (arc.start_angle * 180.0) / std::f64::consts::PI)
            .set("sweepAngle", 90.0);
        shapes.push(Obj::new().set("shape", shape).set("tag", ARC_CLASS).into());
    }
    // a text sits at its anchor; its frame is 5/3 of its height, so the text is 3/5 of the frame high
    for t in &d.texts {
        used.insert(TEXT_CLASS);
        let h = t.frame[3] - t.frame[1];
        let w = t.frame[2] - t.frame[0];
        let height = if t.size.is_some() { (h * 3.0) / 5.0 } else { h };
        let fx = if w > 0.0 { (t.at[0] - t.frame[0]) / w } else { 0.0 };
        let fy = if h > 0.0 { (t.at[1] - t.frame[1]) / h } else { 0.0 };
        let h_align = if fx < 0.25 {
            1.0
        } else if fx > 0.75 {
            3.0
        } else {
            2.0
        };
        let v_align = if (fy - 0.22).abs() <= (fy - 0.5).abs() { 4.0 } else { 3.0 };
        let shape = Obj::new()
            .set("kind", "text")
            .set("at", xy(t.at))
            .set("text", t.text.as_str())
            .set("height", height)
            .set("hAlign", h_align)
            .set("vAlign", v_align);
        shapes.push(Obj::new().set("shape", shape).set("tag", TEXT_CLASS).into());
    }
    let mut skipped = Obj::new();
    count(&mut skipped, "clip volume", d.skipped_clip);
    count(&mut skipped, "body without faces", d.skipped_no_faces);
    count(&mut skipped, "unreadable body", d.skipped_unreadable);
    count(&mut skipped, "unreadable 2D line", d.lines_unreadable);
    count(&mut skipped, "unreadable arc", d.arcs_unreadable);
    count(&mut skipped, "2D text record not read", d.texts_unreadable);
    for p in &d.placements {
        let what = match p.placed {
            Placed::WithoutThreeD => "macro placement without 3D",
            Placed::UnknownMacro => "placement of an unknown macro",
            Placed::Unreadable => "unreadable macro placement",
            Placed::OverTriangleLimit => "macro placement over the triangle limit",
            Placed::Macro(_) => continue,
        };
        count(&mut skipped, what, 1);
    }
    let order: [&str; 12] = [
        CATEGORIES[0],
        CATEGORIES[1],
        CATEGORIES[2],
        CATEGORIES[3],
        CATEGORIES[4],
        CATEGORIES[5],
        CATEGORIES[6],
        MACRO_CLASS,
        LINE_CLASS,
        ARC_CLASS,
        TEXT_CLASS,
        AUXILIARY_CLASS,
    ];
    let tags: Vec<Value> = order.iter().filter(|t| used.contains(*t)).map(|t| Obj::new().set("name", *t).into()).collect();
    let top = Obj::new()
        .set("parts", Value::Arr(top_parts))
        .set("groups", Value::Arr(Vec::new()))
        .set("instances", Value::Arr(instances))
        .set("shapes", Value::Arr(shapes));
    let tree = Obj::new().set("symbols", Value::Arr(symbols)).set("top", top);
    let mut file = Obj::new()
        .set("parts", Value::Arr(Vec::new()))
        .set("skipped", skipped)
        .set("frame", Obj::new().set("mm", 1.0).set("yUp", false))
        .set("tree", tree)
        .set("tags", Value::Arr(tags));
    if used.contains(AUXILIARY_CLASS) {
        file = file.set("hiddenTags", Value::Arr(vec![Value::Str(AUXILIARY_CLASS.to_string())]));
    }
    if !d.name.is_empty() {
        file = file.set("title", d.name.as_str());
    }
    Ok(file.into())
}

/// parseAllplan: a drawing file's bytes as its MeshFile, with the colour table's colours when given.
pub fn parse_allplan(bytes: &[u8], colours: Option<&Colours>) -> Result<Value, String> {
    let drawing = read_allplan(bytes)?;
    allplan_model(&drawing, colours)
}
