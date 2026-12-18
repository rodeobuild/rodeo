//! The helpers of model.ts's object index (slice 13f, step 1; operations 1080 to 1089, dispatched here from lib.rs), ported
//! step for step from ../../src: markers.ts's readMarkers and mirrorMarkers, shadow.ts's readDropShadow, attrs.ts's
//! byClassGroups, planLines.ts's planLinesBox, the worksheet cells' fill and text attributes (model.ts), and records.ts's
//! TYPE_NAMES. Each probe takes the TypeScript's arguments as values (a record is an object with its `type` and its
//! `children`, each child an object with `type`, `data` and `hasNext`) and gives the TypeScript's result, to the bit.
//!
//!   1080 readMarkers [rec]                 markers.ts   -> LineMarkers | null
//!   1081 mirrorMarkers [markers]           markers.ts   -> LineMarkers
//!   1082 readDropShadow [rec]              shadow.ts    -> DropShadow | null
//!   1083 byClassGroups [flags]             attrs.ts     -> ByClassGroup[]
//!   1084 planLinesBox [obj]                planLines.ts -> BBox | null
//!   1085 worksheetAttributes []            model.ts     -> {fill, text} (WORKSHEET_FILL, WORKSHEET_TEXT)
//!   1086 typeNames []                      records.ts   -> the whole TYPE_NAMES table, keys in JavaScript's order
//!   1087 typeName [type]                   records.ts   -> TYPE_NAMES[type] (undefined when there is none)

use crate::dview;
use crate::types::{field, items, num, truthy, Affine, BBox};
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

type R<T> = Result<T, String>;

/// The aux record that holds line markers (markers.ts LINE_MARKERS), and the types that carry them (MARKED_TYPES).
const LINE_MARKERS: f64 = 125.0;
const MARKED_TYPES: [f64; 4] = [2.0, 5.0, 6.0, 21.0];
const MARKER_START: usize = 0x50;
const MARKER_END: usize = 0x5a;
const MARKER_BYTES: usize = 10;
const UNITS_PER_INCH: f64 = 16384.0;
const DRAWN: u8 = 1;

/// The aux record that holds a drop shadow (shadow.ts DROP_SHADOW) and its size (SHADOW_BYTES).
const DROP_SHADOW: f64 = 101.0;
const SHADOW_BYTES: usize = 0x70;

/// The bytes of a child's `data`. The TypeScript always has them; anything else is not the module's to read.
fn data_of(v: &Value) -> R<&[u8]> {
    field(v, "data").as_bytes().ok_or_else(|| to_typescript("a record's data is not bytes"))
}

/// A record's `type` as a number.
fn type_of(v: &Value) -> f64 {
    num(field(v, "type"))
}

/// One marker of a type-125 record at `off` (markers.ts readMarker), or None when it is hidden or of a style not drawn.
pub(crate) fn read_marker(d: &[u8], off: usize) -> R<Option<Value>> {
    if off + MARKER_BYTES > d.len() || d[off + 7] != DRAWN {
        return Ok(None);
    }
    let style = match d[off] {
        0 => "arrow",
        2 => "dot",
        3 => "slash",
        _ => return Ok(None),
    };
    let size = dview::u16(d, off + 2)? as f64 / UNITS_PER_INCH;
    if size <= 0.0 {
        return Ok(None);
    }
    let angle = d[off + 4] as f64;
    let width = dview::u16(d, off + 8)? as f64 / UNITS_PER_INCH;
    Ok(Some(Obj::new().set("style", style).set("size", size).set("angle", angle).set("width", width).into()))
}

/// readMarkers: the markers of a record's type-125 aux child, or null when it has none that show.
pub fn read_markers(r: &Value) -> R<Value> {
    let t = type_of(r);
    if !MARKED_TYPES.contains(&t) {
        return Ok(Value::Null);
    }
    for c in items(field(r, "children")) {
        if type_of(c) == LINE_MARKERS {
            let d = data_of(c)?;
            let start = read_marker(d, MARKER_START)?;
            let end = read_marker(d, MARKER_END)?;
            if start.is_none() && end.is_none() {
                return Ok(Value::Null);
            }
            return Ok(Obj::new().set_opt("start", start).set_opt("end", end).into());
        }
        // the last aux record; objects follow
        if !truthy(field(c, "hasNext")) {
            break;
        }
    }
    Ok(Value::Null)
}

/// mirrorMarkers: a slash turns the other way (its angle negated, its keys in the same order); other markers are as they are.
pub fn mirror_markers(markers: &Value) -> Value {
    let flip = |m: &Value| -> Option<Value> {
        if !truthy(m) {
            return None;
        }
        if matches!(field(m, "style"), Value::Str(s) if s == "slash") {
            let mut kv = match m {
                Value::Obj(kv) => kv.clone(),
                _ => panic!("a marker is not an object"),
            };
            let angle = -num(field(m, "angle"));
            match kv.iter_mut().find(|(k, _)| *k == "angle") {
                Some((_, v)) => *v = Value::Num(angle),
                None => kv.push(("angle".into(), Value::Num(angle))),
            }
            return Some(Value::Obj(kv));
        }
        Some(m.clone())
    };
    let mut out = Obj::new();
    if let Some(s) = flip(field(markers, "start")) {
        out = out.set("start", s);
    }
    if let Some(e) = flip(field(markers, "end")) {
        out = out.set("end", e);
    }
    out.into()
}

/// readDropShadow: the drop shadow of a record's type-101 aux child, or null. The first such child decides.
pub fn read_drop_shadow(r: &Value) -> R<Value> {
    for c in items(field(r, "children")) {
        if type_of(c) == DROP_SHADOW {
            return shadow_of(data_of(c)?);
        }
        // the last aux record; objects follow
        if !truthy(field(c, "hasNext")) {
            break;
        }
    }
    Ok(Value::Null)
}

/// readDropShadow's read of one type-101 child's bytes (the shadow, or null when it is not one that shows).
fn shadow_of(d: &[u8]) -> R<Value> {
    if d.len() < SHADOW_BYTES || d[0x50] != 1 {
        return Ok(Value::Null);
    }
    let blur = dview::f64(d, 0x54)?;
    let offset = dview::f64(d, 0x5c)?;
    let angle = dview::f64(d, 0x64)?;
    let color = dview::u16(d, 0x6c)? as f64;
    let opacity = d[0x6e];
    if !(blur >= 0.0 && offset >= 0.0) || blur + offset <= 0.0 || !angle.is_finite() || opacity == 0 {
        return Ok(Value::Null);
    }
    Ok(Obj::new()
        .set("blur", blur)
        .set("offset", offset)
        .set("angle", angle)
        .set("color", color)
        .set("opacity", (opacity as f64).min(100.0))
        .into())
}

/// readDropShadow over a record's children, given in order as (type, data, hasNext) (a held drawing's tree, model_index.rs).
pub fn drop_shadow_from<'a>(kids: impl Iterator<Item = (f64, &'a [u8], bool)>) -> R<Value> {
    for (ty, d, has_next) in kids {
        if ty == DROP_SHADOW {
            return shadow_of(d);
        }
        if !has_next {
            break;
        }
    }
    Ok(Value::Null)
}

/// readMarkers over a record's children, given in order as (type, data, hasNext) (a held drawing's tree, model_index.rs).
pub fn markers_from<'a>(ty: f64, kids: impl Iterator<Item = (f64, &'a [u8], bool)>) -> R<Value> {
    if !MARKED_TYPES.contains(&ty) {
        return Ok(Value::Null);
    }
    for (kt, d, has_next) in kids {
        if kt == LINE_MARKERS {
            let start = read_marker(d, MARKER_START)?;
            let end = read_marker(d, MARKER_END)?;
            if start.is_none() && end.is_none() {
                return Ok(Value::Null);
            }
            return Ok(Obj::new().set_opt("start", start).set_opt("end", end).into());
        }
        if !has_next {
            break;
        }
    }
    Ok(Value::Null)
}

/// byClassGroups: the groups whose bits are all set in the flags (ToInt32 first), in BY_CLASS_BITS's key order.
pub fn by_class_groups(flags: f64) -> Value {
    let f = js::to_int32(flags);
    let groups: [(&str, i32); 5] = [
        ("lineWeight", 1 << 3),
        ("penColor", 1 << 4),
        ("lineStyle", 1 << 5),
        ("fill", (1 << 6) | (1 << 7)),
        ("opacity", 1 << 9),
    ];
    let mut out = Vec::with_capacity(groups.len());
    for (g, bits) in groups {
        if (f & bits) == bits {
            out.push(Value::Str(g.to_string()));
        }
    }
    Value::Arr(out)
}

/// planLinesBox: the box round a mesh's plan lines (four numbers a line) where they lie, placed by planPlace when there is one.
pub fn plan_lines_box(obj: &Value) -> R<Value> {
    let lines_v = field(obj, "planLines");
    if !truthy(lines_v) {
        return Ok(Value::Null);
    }
    let lines = lines_v.nums().ok_or_else(|| to_typescript("planLines is not a list of numbers"))?;
    if lines.len() < 2 {
        return Ok(Value::Null);
    }
    let place_v = field(obj, "planPlace");
    let m = if truthy(place_v) { Some(Affine::from_value(place_v)) } else { None };
    let mut b = BBox { x0: f64::INFINITY, y0: f64::INFINITY, x1: f64::NEG_INFINITY, y1: f64::NEG_INFINITY };
    let mut i = 0;
    while i + 1 < lines.len() {
        let (x0, y0) = (lines[i], lines[i + 1]);
        let (x, y) = match &m {
            Some(m) => (m.a * x0 + m.c * y0 + m.e, m.b * x0 + m.d * y0 + m.f),
            None => (x0, y0),
        };
        if x < b.x0 {
            b.x0 = x;
        }
        if x > b.x1 {
            b.x1 = x;
        }
        if y < b.y0 {
            b.y0 = y;
        }
        if y > b.y1 {
            b.y1 = y;
        }
        i += 2;
    }
    Ok(b.to_value())
}

/// WORKSHEET_FILL and WORKSHEET_TEXT (model.ts): how a worksheet image's cell fills and texts draw.
pub fn worksheet_attributes() -> Value {
    let fill = Obj::new()
        .set("lineStyle", 2.0)
        .set("lineWeight", 0.0)
        .set("fillPattern", 1.0)
        .set("fillFore", 0.0)
        .set("fillBack", 0.0)
        .set("penFore", 0.0)
        .set("penBack", 0.0)
        .set("fillOpacity", 100.0)
        .set("penOpacity", 0.0);
    // BLACK is palette index 255; the spread keeps WORKSHEET_FILL's key order
    let text = Obj::new()
        .set("lineStyle", 2.0)
        .set("lineWeight", 0.0)
        .set("fillPattern", 0.0)
        .set("fillFore", 0.0)
        .set("fillBack", 0.0)
        .set("penFore", 255.0)
        .set("penBack", 0.0)
        .set("fillOpacity", 100.0)
        .set("penOpacity", 100.0);
    Obj::new().set("fill", Value::from(fill)).set("text", Value::from(text)).into()
}

/// records.ts's TYPE_NAMES, in JavaScript's key order (integer keys ascending).
pub const TYPE_NAMES: &[(u32, &str)] = &[
    (0, "terminator"),
    (2, "line"),
    (3, "rectangle"),
    (5, "polygon"),
    (6, "arc"),
    (9, "3d-locus"),
    (10, "text"),
    (11, "group"),
    (13, "rounded-rectangle"),
    (14, "image"),
    (15, "symbol"),
    (16, "symbol-definition"),
    (17, "locus"),
    (21, "polyline"),
    (24, "extrude"),
    (25, "3d-polygon"),
    (31, "layer"),
    (34, "sweep"),
    (38, "multiple-extrude"),
    (40, "mesh"),
    (47, "record-format"),
    (54, "symbol-library"),
    (55, "name-table"),
    (57, "class-list"),
    (68, "wall"),
    (71, "slab"),
    (76, "aux-data"),
    (80, "layer-list-header"),
    (81, "light"),
    (84, "solid"),
    (86, "plug-in-object"),
    (92, "symbol-folder"),
    (94, "class"),
    (101, "drop-shadow"),
    (113, "generic-solid"),
    (119, "preview-image"),
    (122, "viewport"),
];

/// TYPE_NAMES[n] for a number n: the name, or undefined.
pub fn type_name(n: f64) -> Value {
    let key = js::num_to_string(n);
    TYPE_NAMES.iter().find(|(k, _)| k.to_string() == key).map_or(Value::Undefined, |(_, name)| Value::Str(name.to_string()))
}

/// The module's operations 1080 to 1089.
pub fn call(op: u32, input: &Value) -> R<Value> {
    let arg = |i: usize| input.at(i);
    match op {
        1080 => read_markers(arg(0)),
        1081 => Ok(mirror_markers(arg(0))),
        1082 => read_drop_shadow(arg(0)),
        1083 => Ok(by_class_groups(num(arg(0)))),
        1084 => plan_lines_box(arg(0)),
        1085 => Ok(worksheet_attributes()),
        1086 => Ok(TYPE_NAMES.iter().fold(Obj::new(), |o, (k, name)| o.set(k.to_string(), *name)).into()),
        1087 => Ok(type_name(num(arg(0)))),
        _ => Err(format!("no operation {op}")),
    }
}
