//! The drawing's pieces as dwf's readers make them (the DxfEntity shapes of @rodeo.build/dxf), and the counts of what
//! was left out. Each converts to the Value the TypeScript gives, keys in the order read.ts sets them.

use rodeo_format::{Obj, Value};

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct P {
    pub x: f64,
    pub y: f64,
}

/// An affine map [a, b, c, d, e, f] (see xps.rs).
pub type Affine = [f64; 6];

/// What a reader left out, by name, in the order each name was first counted (JavaScript's object keeps that order).
pub type Skipped = Vec<(String, f64)>;

/// dwfXps.ts's count: adds `n` to the name's count, which starts at 0.
pub fn count(skipped: &mut Skipped, name: &str, n: f64) {
    match skipped.iter_mut().find(|(k, _)| k == name) {
        Some(slot) => slot.1 = slot.1 + n,
        None => skipped.push((name.to_string(), 0.0 + n)),
    }
}

pub fn skipped_value(skipped: &Skipped) -> Value {
    let mut o = Obj::new();
    for (k, v) in skipped {
        o.put(k, *v);
    }
    o.into()
}

pub fn p_value(p: P) -> Value {
    Obj::new().set("x", p.x).set("y", p.y).into()
}

#[derive(Clone, Debug)]
pub enum Shape {
    /// { kind, points, closed }
    Polyline { points: Vec<P>, closed: bool },
    /// { kind, rings }
    Fill { rings: Vec<Vec<P>> },
    /// { kind, center, radius, startAngle, sweepAngle }
    Arc { center: P, radius: f64, start_angle: f64, sweep_angle: f64 },
    /// { kind, at, text, height, rotation, hAlign, vAlign }
    Text { at: P, text: String, height: f64, rotation: f64, h_align: f64, v_align: f64 },
}

/// A DxfStyle: { color, index?, weight, lineType: null, opacity? }. A weight of None is null.
#[derive(Clone, Debug)]
pub struct Style {
    pub color: f64,
    pub index: Option<f64>,
    pub weight: Option<f64>,
    pub opacity: Option<f64>,
}

impl Style {
    pub fn value(&self) -> Value {
        let weight = match self.weight {
            Some(w) => Value::Num(w),
            None => Value::Null,
        };
        Obj::new()
            .set("color", self.color)
            .set_opt("index", self.index)
            .set("weight", weight)
            .set("lineType", Value::Null)
            .set_opt("opacity", self.opacity)
            .into()
    }
}

/// A DxfEntity: { type, layer, style, shape }.
#[derive(Clone, Debug)]
pub struct Ent {
    pub kind: &'static str,
    pub layer: String,
    pub style: Style,
    pub shape: Shape,
}

impl Ent {
    pub fn value(&self) -> Value {
        Obj::new()
            .set("type", self.kind)
            .set("layer", self.layer.as_str())
            .set("style", self.style.value())
            .set("shape", shape_value(&self.shape))
            .into()
    }
}

pub fn shape_value(s: &Shape) -> Value {
    match s {
        Shape::Polyline { points, closed } => Obj::new()
            .set("kind", "polyline")
            .set("points", Value::Arr(points.iter().map(|p| p_value(*p)).collect()))
            .set("closed", *closed)
            .into(),
        Shape::Fill { rings } => Obj::new()
            .set("kind", "fill")
            .set("rings", Value::Arr(rings.iter().map(|r| Value::Arr(r.iter().map(|p| p_value(*p)).collect())).collect()))
            .into(),
        Shape::Arc { center, radius, start_angle, sweep_angle } => Obj::new()
            .set("kind", "arc")
            .set("center", p_value(*center))
            .set("radius", *radius)
            .set("startAngle", *start_angle)
            .set("sweepAngle", *sweep_angle)
            .into(),
        Shape::Text { at, text, height, rotation, h_align, v_align } => Obj::new()
            .set("kind", "text")
            .set("at", p_value(*at))
            .set("text", text.as_str())
            .set("height", *height)
            .set("rotation", *rotation)
            .set("hAlign", *h_align)
            .set("vAlign", *v_align)
            .into(),
    }
}
