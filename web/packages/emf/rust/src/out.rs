//! The page as the TypeScript's plain objects: each object's keys in the order read.ts sets them.

use crate::types::{Alpha, Col, EmfPage, PdfPath, Picture, Sub, Text, P};
use rodeo_format::{js, Obj, Value};

fn point(p: P) -> Value {
    Obj::new().set("x", p.x).set("y", p.y).into()
}

fn colour(c: Col) -> Value {
    Obj::new().set("r", c.r).set("g", c.g).set("b", c.b).into()
}

fn opt_colour(c: Option<Col>) -> Value {
    match c {
        Some(c) => colour(c),
        None => Value::Null,
    }
}

fn subpath(s: &Sub) -> Value {
    let pts: Vec<Value> = s.points.iter().map(|&p| point(p)).collect();
    Obj::new().set("points", Value::Arr(pts)).set("closed", s.closed).into()
}

fn path(p: &PdfPath) -> Value {
    let subs: Vec<Value> = p.subpaths.iter().map(subpath).collect();
    Obj::new()
        .set("subpaths", Value::Arr(subs))
        .set("stroke", opt_colour(p.stroke))
        .set("fill", opt_colour(p.fill))
        .set("width", p.width)
        .set("dashes", Value::Nums(p.dashes.clone()))
        .set("cap", p.cap)
        .set("join", p.join)
        .set("miter", p.miter)
        .into()
}

fn text(t: &Text) -> Value {
    Obj::new()
        .set("at", point(t.at))
        .set("angle", t.angle)
        .set("size", t.size)
        .set("text", js::string_from_utf16(&t.text))
        .set("color", colour(t.color))
        .set("face", js::string_from_utf16(&t.face))
        .set("bold", t.bold)
        .set("italic", t.italic)
        .into()
}

fn alpha(a: &Alpha) -> Value {
    Obj::new().set("width", a.width).set("height", a.height).set("bytes", Value::Bytes(a.bytes.clone())).into()
}

fn picture(p: &Picture) -> Value {
    let mut o = Obj::new()
        .set("x0", p.x0)
        .set("y0", p.y0)
        .set("x1", p.x1)
        .set("y1", p.y1)
        .set("mime", p.mime)
        .set("bytes", Value::Bytes(p.bytes.clone()))
        .set("width", p.width)
        .set("height", p.height)
        .set("over", p.over);
    if let Some(a) = &p.alpha {
        o = o.set("alpha", alpha(a));
    }
    o.into()
}

/// The page (read.ts's emfPage): width and height in points, the paths, texts and pictures, the skipped counts, no layers,
/// and the notes.
pub fn page_value(page: &EmfPage) -> Value {
    let skipped = page.skipped.iter().fold(Obj::new(), |o, (k, n)| o.set(k.clone(), *n));
    Obj::new()
        .set("width", page.width)
        .set("height", page.height)
        .set("paths", Value::Arr(page.paths.iter().map(path).collect()))
        .set("texts", Value::Arr(page.texts.iter().map(text).collect()))
        .set("pictures", Value::Arr(page.pictures.iter().map(picture).collect()))
        .set("skipped", Value::Obj(skipped.0))
        .set("layers", Value::Arr(Vec::new()))
        .set("notes", Value::Arr(page.notes.iter().map(|n| Value::Str(n.clone())).collect()))
        .into()
}
