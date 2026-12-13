//! The types the drawing helpers take, from ../../src/types.ts: Pt, BBox, Affine, Shape (every ShapeKind and every
//! optional field), Attributes, HatchFill, FillMapping, LineMarkers, DropShadow, and the few fields of an ObjectInfo the
//! holes read (holes.rs works on the values themselves). `from_value` reads a TypeScript value, `to_value` writes one
//! with the keys in the order types.ts declares them, and an optional field that is undefined is left out.
//!
//! Reading: a number a TypeScript value holds is taken as JavaScript's arithmetic takes it (`num`): undefined is NaN,
//! null 0, a boolean 1 or 0. Optional fields read undefined and null alike, as `??` does; the TypeScript types allow
//! no null there. A field whose object or array the TypeScript reads (a point, the points, a hatch's lines) must be
//! there: where it is not, the crate panics, the module traps, and the TypeScript throws its own TypeError.

use crate::obj_build::Add as _;
use rodeo_format::js;
use rodeo_format::{Obj, Value};

/// A JavaScript number read as arithmetic reads it.
pub fn num(v: &Value) -> f64 {
    match v {
        Value::Num(n) => *n,
        Value::Bool(b) => {
            if *b {
                1.0
            } else {
                0.0
            }
        }
        Value::Null => 0.0,
        Value::Str(s) => js::to_number(s),
        _ => f64::NAN,
    }
}

/// An optional number: None when undefined or null (`??` reads them alike).
pub fn opt_num(v: &Value) -> Option<f64> {
    match v {
        Value::Undefined | Value::Null => None,
        _ => Some(num(v)),
    }
}

/// Truthiness, as `!!v` reads it.
pub fn truthy(v: &Value) -> bool {
    match v {
        Value::Undefined | Value::Null => false,
        Value::Bool(b) => *b,
        Value::Num(n) => *n != 0.0 && !n.is_nan(),
        Value::Str(s) => !s.is_empty(),
        _ => true,
    }
}

/// An object's (or Map's) field, undefined when it has none; panics when `v` is not an object, where the TypeScript
/// would read a property of undefined.
pub fn field<'a>(v: &'a Value, key: &str) -> &'a Value {
    match v {
        Value::Obj(_) | Value::Map(_) => v.get(key),
        _ => panic!("a property of {key} of a value that is not an object"),
    }
}

/// An array's items; panics when `v` is not an array.
pub fn items(v: &Value) -> &[Value] {
    match v {
        Value::Arr(a) => a,
        _ => panic!("not an array"),
    }
}

/// The numbers of a number list (a number[] or a typed array); panics when `v` holds none.
pub fn number_list(v: &Value) -> Vec<f64> {
    v.nums().expect("not a list of numbers")
}

/// A point {x, y}.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Pt {
    pub x: f64,
    pub y: f64,
}

impl Pt {
    pub fn from_value(v: &Value) -> Pt {
        Pt { x: num(field(v, "x")), y: num(field(v, "y")) }
    }
    pub fn to_value(self) -> Value {
        crate::obj_build::obj(2).add("x", self.x).add("y", self.y).into()
    }
}

/// Axis-aligned bounds {x0, y0, x1, y1}.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct BBox {
    pub x0: f64,
    pub y0: f64,
    pub x1: f64,
    pub y1: f64,
}

impl BBox {
    pub fn from_value(v: &Value) -> BBox {
        BBox {
            x0: num(field(v, "x0")),
            y0: num(field(v, "y0")),
            x1: num(field(v, "x1")),
            y1: num(field(v, "y1")),
        }
    }
    pub fn to_value(self) -> Value {
        crate::obj_build::obj(4).add("x0", self.x0).add("y0", self.y0).add("x1", self.x1).add("y1", self.y1).into()
    }
}

/// A 2D affine transform: x' = a·x + c·y + e, y' = b·x + d·y + f.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Affine {
    pub a: f64,
    pub b: f64,
    pub c: f64,
    pub d: f64,
    pub e: f64,
    pub f: f64,
}

impl Affine {
    pub fn from_value(v: &Value) -> Affine {
        Affine {
            a: num(field(v, "a")),
            b: num(field(v, "b")),
            c: num(field(v, "c")),
            d: num(field(v, "d")),
            e: num(field(v, "e")),
            f: num(field(v, "f")),
        }
    }
    pub fn to_value(self) -> Value {
        crate::obj_build::obj(6).add("a", self.a).add("b", self.b).add("c", self.c).add("d", self.d).add("e", self.e).add("f", self.f).into()
    }
}

/// ShapeKind.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum ShapeKind {
    Line,
    Rect,
    Polygon,
    Polyline,
    Arc,
    Text,
    Image,
    Locus,
    Light,
}

impl ShapeKind {
    /// The kind's name as types.ts writes it; None for a name no ShapeKind has.
    pub fn of(s: &str) -> Option<ShapeKind> {
        Some(match s {
            "line" => ShapeKind::Line,
            "rect" => ShapeKind::Rect,
            "polygon" => ShapeKind::Polygon,
            "polyline" => ShapeKind::Polyline,
            "arc" => ShapeKind::Arc,
            "text" => ShapeKind::Text,
            "image" => ShapeKind::Image,
            "locus" => ShapeKind::Locus,
            "light" => ShapeKind::Light,
            _ => return None,
        })
    }
    pub fn name(self) -> &'static str {
        match self {
            ShapeKind::Line => "line",
            ShapeKind::Rect => "rect",
            ShapeKind::Polygon => "polygon",
            ShapeKind::Polyline => "polyline",
            ShapeKind::Arc => "arc",
            ShapeKind::Text => "text",
            ShapeKind::Image => "image",
            ShapeKind::Locus => "locus",
            ShapeKind::Light => "light",
        }
    }
}

/// A polyline vertex {p, kind, radius}.
#[derive(Clone, Debug, PartialEq)]
pub struct Vertex {
    pub p: Pt,
    pub kind: String,
    pub radius: f64,
}

/// image: a picture left in its file (heldImage).
#[derive(Clone, Debug, PartialEq)]
pub struct HeldImage {
    pub table: f64,
    pub index: f64,
    pub length: f64,
    pub mime: f64,
    pub clear: bool,
}

/// light: its kind, whether it is on, and where it shines.
#[derive(Clone, Debug, PartialEq)]
pub struct Light {
    pub kind: String,
    pub on: bool,
    pub aim: Pt,
}

/// rounded rectangle: its corners and radii.
#[derive(Clone, Debug, PartialEq)]
pub struct RoundRect {
    pub corners: Vec<Pt>,
    pub rx: f64,
    pub ry: f64,
}

/// A decoded drawable (types.ts Shape). `points` (and the other fields a TypeScript Shape may leave out) are None
/// when the TypeScript object has no such key; a helper that reads `points` on a Shape without them panics.
#[derive(Clone, Debug, PartialEq, Default)]
pub struct Shape {
    pub kind: String,
    pub points: Option<Vec<Pt>>,
    pub closed: bool,
    /// null in the TypeScript: None
    pub bbox: Option<BBox>,
    pub hidden: Option<Vec<f64>>,
    pub vertices: Option<Vec<Vertex>>,
    pub center: Option<Pt>,
    pub rx: Option<f64>,
    pub ry: Option<f64>,
    pub start_angle: Option<f64>,
    pub sweep_angle: Option<f64>,
    pub text: Option<String>,
    pub lines: Option<Vec<String>>,
    /// the TypeScript's `lines` key is there with undefined (a text with no stored lines): to_value keeps the key
    pub lines_undefined: bool,
    pub anchor: Option<Pt>,
    pub text_size: Option<f64>,
    pub text_angle: Option<f64>,
    pub h_align: Option<f64>,
    pub v_align: Option<f64>,
    pub font_index: Option<f64>,
    pub text_style: Option<f64>,
    pub bold: Option<bool>,
    pub italic: Option<bool>,
    pub underline: Option<bool>,
    pub image: Option<Vec<u8>>,
    pub image_mime: Option<String>,
    pub held_image: Option<HeldImage>,
    pub light: Option<Light>,
    pub round_rect: Option<RoundRect>,
}

fn opt_bool(v: &Value) -> Option<bool> {
    match v {
        Value::Undefined | Value::Null => None,
        _ => Some(truthy(v)),
    }
}

fn opt_str(v: &Value) -> Option<String> {
    match v {
        Value::Str(s) => Some(s.clone()),
        Value::Undefined | Value::Null => None,
        _ => panic!("not a string"),
    }
}

fn opt_pt(v: &Value) -> Option<Pt> {
    match v {
        Value::Undefined | Value::Null => None,
        _ => Some(Pt::from_value(v)),
    }
}

fn opt_nums(v: &Value) -> Option<Vec<f64>> {
    match v {
        Value::Undefined | Value::Null => None,
        _ => Some(number_list(v)),
    }
}

/// The keys Shape::from_value reads, in the order of shape_fields' slots.
const SHAPE_KEYS: [&str; 28] = ["kind", "points", "bbox", "vertices", "heldImage", "light", "roundRect", "image", "closed", "hidden", "center", "rx", "ry", "startAngle", "sweepAngle", "text", "lines", "anchor", "textSize", "textAngle", "hAlign", "vAlign", "fontIndex", "textStyle", "bold", "italic", "underline", "imageMime"];

/// A shape object's fields that Shape::from_value reads, each as `field` finds it (its first key of that name, undefined
/// without one), read in one pass over the object's keys rather than a search a key. A Map, or a value that is not an
/// object (where `field` panics), is read key by key.
fn shape_fields(v: &Value) -> [&Value; 28] {
    let mut out: [&Value; 28] = [&Value::Undefined; 28];
    match v {
        Value::Obj(kv) => {
            let mut seen = 0u32;
            for (k, x) in kv {
                let Some(i) = SHAPE_KEYS.iter().position(|s| *s == &**k) else { continue };
                if seen & (1 << i) == 0 {
                    seen |= 1 << i;
                    out[i] = x;
                }
            }
        }
        _ => {
            for (i, k) in SHAPE_KEYS.iter().enumerate() {
                out[i] = field(v, k);
            }
        }
    }
    out
}

impl Shape {
    /// The TypeScript Shape object's fields. An absent key, undefined or null where the type allows null, reads as None.
    pub fn from_value(v: &Value) -> Shape {
        let f = shape_fields(v);
        let kind = match f[0] {
            Value::Str(s) => s.clone(),
            _ => panic!("a shape without a kind"),
        };
        let points = match f[1] {
            Value::Undefined => None,
            p => Some(items(p).iter().map(Pt::from_value).collect()),
        };
        let bbox = match f[2] {
            Value::Undefined | Value::Null => None,
            b => Some(BBox::from_value(b)),
        };
        let vertices = match f[3] {
            Value::Undefined | Value::Null => None,
            vs => Some(
                items(vs)
                    .iter()
                    .map(|x| Vertex {
                        p: Pt::from_value(field(x, "p")),
                        kind: opt_str(field(x, "kind")).unwrap_or_default(),
                        radius: num(field(x, "radius")),
                    })
                    .collect(),
            ),
        };
        let held_image = match f[4] {
            Value::Undefined | Value::Null => None,
            h => Some(HeldImage {
                table: num(field(h, "table")),
                index: num(field(h, "index")),
                length: num(field(h, "length")),
                mime: num(field(h, "mime")),
                clear: truthy(field(h, "clear")),
            }),
        };
        let light = match f[5] {
            Value::Undefined | Value::Null => None,
            l => Some(Light { kind: opt_str(field(l, "kind")).unwrap_or_default(), on: truthy(field(l, "on")), aim: Pt::from_value(field(l, "aim")) }),
        };
        let round_rect = match f[6] {
            Value::Undefined | Value::Null => None,
            r => Some(RoundRect {
                corners: items(field(r, "corners")).iter().map(Pt::from_value).collect(),
                rx: num(field(r, "rx")),
                ry: num(field(r, "ry")),
            }),
        };
        let image = match f[7] {
            Value::Undefined | Value::Null => None,
            b => Some(b.as_bytes().expect("image bytes").to_vec()),
        };
        Shape {
            kind,
            points,
            closed: truthy(f[8]),
            bbox,
            hidden: opt_nums(f[9]),
            vertices,
            center: opt_pt(f[10]),
            rx: opt_num(f[11]),
            ry: opt_num(f[12]),
            start_angle: opt_num(f[13]),
            sweep_angle: opt_num(f[14]),
            text: opt_str(f[15]),
            lines: match f[16] {
                Value::Undefined | Value::Null => None,
                ls => Some(items(ls).iter().map(|x| opt_str(x).unwrap_or_default()).collect()),
            },
            lines_undefined: false,
            anchor: opt_pt(f[17]),
            text_size: opt_num(f[18]),
            text_angle: opt_num(f[19]),
            h_align: opt_num(f[20]),
            v_align: opt_num(f[21]),
            font_index: opt_num(f[22]),
            text_style: opt_num(f[23]),
            bold: opt_bool(f[24]),
            italic: opt_bool(f[25]),
            underline: opt_bool(f[26]),
            image,
            image_mime: opt_str(f[27]),
            held_image,
            light,
            round_rect,
        }
    }

    /// The Shape object as types.ts declares its keys: kind, points, closed, bbox, then the optional fields in
    /// declaration order, each left out when it is None.
    pub fn to_value(&self) -> Value {
        let points = match &self.points {
            Some(ps) => Value::Arr(ps.iter().map(|p| p.to_value()).collect()),
            None => Value::Undefined,
        };
        let bbox = match self.bbox {
            Some(b) => b.to_value(),
            None => Value::Null,
        };
        let mut o = crate::obj_build::obj(8)
            .add("kind", self.kind.as_str())
            .add("points", points)
            .add("closed", self.closed)
            .add("bbox", bbox)
            .add_opt("hidden", self.hidden.clone().map(Value::Nums))
            .add_opt(
                "vertices",
                self.vertices.as_ref().map(|vs| {
                    Value::Arr(
                        vs.iter()
                            .map(|v| crate::obj_build::obj(3).add("p", v.p.to_value()).add("kind", v.kind.as_str()).add("radius", v.radius).into())
                            .collect(),
                    )
                }),
            )
            .add_opt("center", self.center.map(|p| p.to_value()))
            .add_opt("rx", self.rx)
            .add_opt("ry", self.ry)
            .add_opt("startAngle", self.start_angle)
            .add_opt("sweepAngle", self.sweep_angle)
            .add_opt("text", self.text.as_deref())
            .add_opt(
                "lines",
                match (&self.lines, self.lines_undefined) {
                    (Some(ls), _) => Some(Value::Arr(ls.iter().map(|l| Value::Str(l.clone())).collect())),
                    (None, true) => Some(Value::Undefined),
                    (None, false) => None,
                },
            )
            .add_opt("anchor", self.anchor.map(|p| p.to_value()))
            .add_opt("textSize", self.text_size)
            .add_opt("textAngle", self.text_angle)
            .add_opt("hAlign", self.h_align)
            .add_opt("vAlign", self.v_align)
            .add_opt("fontIndex", self.font_index)
            .add_opt("textStyle", self.text_style)
            .add_opt("bold", self.bold)
            .add_opt("italic", self.italic)
            .add_opt("underline", self.underline)
            .add_opt("image", self.image.clone())
            .add_opt("imageMime", self.image_mime.as_deref());
        if let Some(h) = &self.held_image {
            o = o.set(
                "heldImage",
                Obj::new().set("table", h.table).set("index", h.index).set("length", h.length).set("mime", h.mime).set("clear", h.clear),
            );
        }
        if let Some(l) = &self.light {
            o = o.set("light", Obj::new().set("kind", l.kind.as_str()).set("on", l.on).set("aim", l.aim.to_value()));
        }
        if let Some(r) = &self.round_rect {
            o = o.set(
                "roundRect",
                Obj::new().set("corners", Value::Arr(r.corners.iter().map(|p| p.to_value()).collect())).set("rx", r.rx).set("ry", r.ry),
            );
        }
        o.into()
    }

    /// The points, which the TypeScript reads as an array: panics where it is missing.
    pub fn pts(&self) -> &[Pt] {
        self.points.as_deref().expect("a shape without points")
    }
}

/// Pen and fill attributes, as far as the helpers read them.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Attributes {
    /// i32: 0 = no pen
    pub line_style: f64,
    /// mils
    pub line_weight: f64,
}

impl Attributes {
    pub fn from_value(v: &Value) -> Attributes {
        Attributes { line_style: num(field(v, "lineStyle")), line_weight: num(field(v, "lineWeight")) }
    }
}

/// A hatch's line family (types.ts HatchLine).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct HatchLine {
    pub base: Pt,
    pub period: Pt,
    pub offset: Pt,
    pub dash: f64,
    pub color: f64,
    pub weight: f64,
}

impl HatchLine {
    pub fn from_value(v: &Value) -> HatchLine {
        HatchLine {
            base: Pt::from_value(field(v, "base")),
            period: Pt::from_value(field(v, "period")),
            offset: Pt::from_value(field(v, "offset")),
            dash: num(field(v, "dash")),
            color: num(field(v, "color")),
            weight: num(field(v, "weight")),
        }
    }
}

/// A hatch fill (types.ts HatchFill), as far as the helpers read it: its lines. `lines` is None when the TypeScript
/// object has no such key.
#[derive(Clone, Debug, PartialEq, Default)]
pub struct HatchFill {
    pub lines: Option<Vec<HatchLine>>,
}

impl HatchFill {
    pub fn from_value(v: &Value) -> HatchFill {
        HatchFill {
            lines: match field(v, "lines") {
                Value::Undefined => None,
                ls => Some(items(ls).iter().map(HatchLine::from_value).collect()),
            },
        }
    }
    pub fn lines(&self) -> &[HatchLine] {
        self.lines.as_deref().expect("a hatch without lines")
    }
}

/// How a fill lays its hatch, tile or gradient (types.ts FillMapping).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct FillMapping {
    pub origin: Pt,
    pub u: Pt,
    pub v: Pt,
    pub shape: f64,
}

impl FillMapping {
    pub fn from_value(v: &Value) -> FillMapping {
        FillMapping {
            origin: Pt::from_value(field(v, "origin")),
            u: Pt::from_value(field(v, "u")),
            v: Pt::from_value(field(v, "v")),
            shape: num(field(v, "shape")),
        }
    }
}

/// A line marker's style (types.ts MarkerStyle). A style no marker has is None: markerPath draws nothing for it.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum MarkerStyle {
    Arrow,
    Dot,
    Slash,
}

impl MarkerStyle {
    pub fn of(s: &Value) -> Option<MarkerStyle> {
        match s {
            Value::Str(s) => match s.as_str() {
                "arrow" => Some(MarkerStyle::Arrow),
                "dot" => Some(MarkerStyle::Dot),
                "slash" => Some(MarkerStyle::Slash),
                _ => None,
            },
            _ => None,
        }
    }
}

/// One marker at a line end (types.ts LineMarker).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct LineMarker {
    /// None for a style the TypeScript would not match
    pub style: Option<MarkerStyle>,
    pub size: f64,
    pub angle: f64,
    pub width: f64,
}

impl LineMarker {
    pub fn from_value(v: &Value) -> LineMarker {
        LineMarker {
            style: MarkerStyle::of(field(v, "style")),
            size: num(field(v, "size")),
            angle: num(field(v, "angle")),
            width: num(field(v, "width")),
        }
    }
}

/// An object's markers at its start and end (types.ts LineMarkers); None for an end the object has no marker at.
#[derive(Clone, Copy, Debug, PartialEq, Default)]
pub struct LineMarkers {
    pub start: Option<LineMarker>,
    pub end: Option<LineMarker>,
}

impl LineMarkers {
    pub fn from_value(v: &Value) -> LineMarkers {
        let one = |x: &Value| match x {
            Value::Undefined | Value::Null => None,
            m => Some(LineMarker::from_value(m)),
        };
        LineMarkers { start: one(field(v, "start")), end: one(field(v, "end")) }
    }
}

/// A drop shadow (types.ts DropShadow).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct DropShadow {
    pub blur: f64,
    pub offset: f64,
    pub angle: f64,
    pub color: f64,
    pub opacity: f64,
}

impl DropShadow {
    pub fn from_value(v: &Value) -> DropShadow {
        DropShadow {
            blur: num(field(v, "blur")),
            offset: num(field(v, "offset")),
            angle: num(field(v, "angle")),
            color: num(field(v, "color")),
            opacity: num(field(v, "opacity")),
        }
    }
}
