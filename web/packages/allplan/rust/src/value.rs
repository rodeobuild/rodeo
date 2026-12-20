//! The Values the readers give back: AllplanDrawing (readAllplan) and the ColourTable (readColourTable), with their keys
//! in the order read.ts and allplanColours.ts build them. Nothing here is a bigint or a function, so the whole drawing
//! crosses to the TypeScript.

use crate::read::{Arc, Body, Drawing, Element, Line, Macro, Placed, Placement, Text};
use rodeo_format::{Obj, Value};

pub fn nums(v: &[f64]) -> Value {
    Value::Nums(v.to_vec())
}

pub fn key_value(k: (u32, u16)) -> Value {
    Value::Nums(vec![k.0 as f64, k.1 as f64])
}

/// A body as AllplanBody.
pub fn body_value(b: &Body) -> Value {
    let faces = Value::Arr(b.faces.iter().map(|f| nums(f)).collect());
    let bbox = match b.bbox {
        None => Value::Null,
        Some((lo, hi)) => Obj::new().set("lo", nums(&lo)).set("hi", nums(&hi)).into(),
    };
    Obj::new()
        .set("offset", b.offset as f64)
        .set("recordType", b.record_type as f64)
        .set("form", b.form as f64)
        .set("kind", b.kind as f64)
        .set("open", b.open)
        .set("auxiliary", b.auxiliary)
        .set("key", key_value(b.key))
        .set("element", b.element.map_or(Value::Null, |e| Value::Num(e as f64)))
        .set("colorNumber", b.color_number as f64)
        .set("faces", faces)
        .set("triangles", b.triangles as f64)
        .set("box", bbox)
        .into()
}

fn element_value(e: &Element) -> Value {
    let type_code = match e.type_code {
        None => Value::Null,
        Some((g, s)) => Value::Nums(vec![g as f64, s as f64]),
    };
    Obj::new()
        .set("offset", e.offset as f64)
        .set("class", e.class as f64)
        .set("name", e.name.as_str())
        .set("quantities", nums(&e.quantities))
        .set("typeCode", type_code)
        .into()
}

fn macro_value(m: &Macro) -> Value {
    Obj::new()
        .set("number", m.number as f64)
        .set("name", m.name.as_str())
        .set("bodies", Value::Arr(m.bodies.iter().map(body_value).collect()))
        .set("triangles", m.triangles as f64)
        .into()
}

fn placed_value(p: Placed) -> Value {
    match p {
        Placed::Macro(i) => Obj::new().set("macro", i as f64).into(),
        Placed::WithoutThreeD => "without 3D".into(),
        Placed::UnknownMacro => "unknown macro".into(),
        Placed::Unreadable => "unreadable".into(),
        Placed::OverTriangleLimit => "over the triangle limit".into(),
    }
}

fn placement_value(p: &Placement) -> Value {
    Obj::new()
        .set("offset", p.offset as f64)
        .set("number", p.number as f64)
        .set("name", p.name.as_str())
        .set("matrix", nums(&p.matrix))
        .set("placed", placed_value(p.placed))
        .into()
}

fn line_value(l: &Line) -> Value {
    let points = Value::Arr(l.points.iter().map(|p| nums(p)).collect());
    Obj::new().set("class", l.class as f64).set("key", key_value(l.key)).set("points", points).into()
}

fn arc_value(a: &Arc) -> Value {
    Obj::new()
        .set("key", key_value(a.key))
        .set("center", nums(&a.center))
        .set("radius", a.radius)
        .set("startAngle", a.start_angle)
        .into()
}

fn text_value(t: &Text) -> Value {
    let frame = Obj::new().set("x0", t.frame[0]).set("y0", t.frame[1]).set("x1", t.frame[2]).set("y1", t.frame[3]);
    Obj::new()
        .set("key", key_value(t.key))
        .set("at", nums(&t.at))
        .set("frame", frame)
        .set("text", t.text.as_str())
        .set("size", t.size.map_or(Value::Null, Value::Num))
        .set("charWidth", t.char_width.map_or(Value::Null, Value::Num))
        .set("found", match t.found {
            crate::read::Found::Field => "field",
            crate::read::Found::Scan => "scan",
        })
        .into()
}

/// AllplanDrawing, keys in read.ts's order.
pub fn drawing_value(d: &Drawing) -> Value {
    Obj::new()
        .set("name", d.name.as_str())
        .set("version", d.version as f64)
        .set("pages", d.pages as f64)
        .set("bodies", Value::Arr(d.bodies.iter().map(body_value).collect()))
        .set("elements", Value::Arr(d.elements.iter().map(element_value).collect()))
        .set("macros", Value::Arr(d.macros.iter().map(macro_value).collect()))
        .set("placements", Value::Arr(d.placements.iter().map(placement_value).collect()))
        .set("lines", Value::Arr(d.lines.iter().map(line_value).collect()))
        .set("arcs", Value::Arr(d.arcs.iter().map(arc_value).collect()))
        .set("texts", Value::Arr(d.texts.iter().map(text_value).collect()))
        .set("arcsUnreadable", d.arcs_unreadable as f64)
        .set("textsUnreadable", d.texts_unreadable as f64)
        .set("arcsWith3d", d.arcs_with_3d as f64)
        .set("textsWith3d", d.texts_with_3d as f64)
        .set("linesWith3d", d.lines_with_3d as f64)
        .set("linesUnreadable", d.lines_unreadable as f64)
        .set("macroCopies", d.macro_copies as f64)
        .set("skippedClip", d.skipped_clip as f64)
        .set("skippedNoFaces", d.skipped_no_faces as f64)
        .set("skippedUnreadable", d.skipped_unreadable as f64)
        .into()
}

/// The ColourTable as a Map: colour number to [r, g, b], in the order the file names them.
pub fn colour_table_value(entries: &[(u32, [f64; 3])]) -> Value {
    Value::Map(entries.iter().map(|(n, rgb)| (Value::Num(*n as f64), nums(rgb))).collect())
}
