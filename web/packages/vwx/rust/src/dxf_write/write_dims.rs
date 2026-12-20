//! The DXF writer's dimensions and lights (dxfDimension.ts and dxfLights.ts), step for step: anyDimensionLayout (linear,
//! angular, radial and ordinate), dimensionPairs, dimensionEntity, and the LIGHT's fields (dxfLightOf) and pairs (lightPairs).
//! Each takes the TypeScript's object as a Value and returns the TypeScript's object or pairs.

use crate::dxf_write::write_entities::{start, Writer};
use crate::dxf_write::write_text::precise_num;
use rodeo_format::js;
use rodeo_format::Value;
use crate::types::{field, number_list, Pt};

/// The R12 DIMENSION groups' bit that makes the block the dimension's own (write.ts's OWN_BLOCK: 32).
const OWN_BLOCK: u32 = 32;
/// How far along its direction a spot or distant light's target is (dxfLights.ts's TARGET_DISTANCE).
const TARGET_DISTANCE: f64 = 1000.0;
/// The largest intensity a LIGHT takes (dxfLights.ts's MAX_INTENSITY).
const MAX_INTENSITY: f64 = 10.0;
/// The smallest intensity written (dxfLights.ts's MIN_INTENSITY).
const MIN_INTENSITY: f64 = 1e-9;

/// A point as the TypeScript object it is (x and y only, the shape the dimension facts carry).
fn pt_of(v: &Value) -> Pt {
    Pt::from_value(v)
}

/// The TypeScript's `text ?? mid`: a point given, else the middle.
fn text_or(text: &Value, mid: Pt) -> Pt {
    match text {
        Value::Undefined | Value::Null => mid,
        t => pt_of(t),
    }
}

/// A DXF layout as the TypeScript object (the keys in the order dxfDimension.ts sets them).
fn obj(pairs: Vec<(&'static str, Value)>) -> Value {
    Value::Obj(pairs.into_iter().map(|(k, v)| (k.into(), v)).collect())
}

fn n(v: f64) -> Value {
    Value::Num(v)
}

/// dimensionLayout: a linear dimension's layout from its facts (`text` is a point or null).
pub fn dimension_layout(f: &Value, text: &Value) -> Value {
    let a = pt_of(field(f, "a"));
    let b = pt_of(field(f, "b"));
    let u = pt_of(field(f, "u"));
    let offset = num_of(field(f, "offset"));
    let nrm = Pt { x: -u.y, y: u.x };
    let line = Pt { x: a.x + nrm.x * offset, y: a.y + nrm.y * offset };
    let dx = b.x - a.x;
    let dy = b.y - a.y;
    // a linear dimension measures along its own direction: the points' distance along `u`
    let length = dx * u.x + dy * u.y;
    let span = js::hypot(&[dx, dy]);
    // the points run along the line when the cross product of the line's direction and the points' is nil
    let aligned = (u.x * dy - u.y * dx).abs() <= 1e-9 * js::max(1.0, span);
    // ((x % 360) + 360) % 360: an angle from 0 up to 360
    let deg = (js::atan2(u.y, u.x) * 180.0) / std::f64::consts::PI;
    let angle = js::rem(js::rem(deg, 360.0) + 360.0, 360.0);
    let mid = Pt { x: line.x + (u.x * length) / 2.0, y: line.y + (u.y * length) / 2.0 };
    let t = text_or(text, mid);
    obj(vec![
        ("kind", Value::Str("linear".into())),
        ("a", a.to_value()),
        ("b", b.to_value()),
        ("line", line.to_value()),
        ("text", t.to_value()),
        ("length", n(length)),
        ("aligned", Value::Bool(aligned)),
        ("angle", n(angle)),
    ])
}

/// JavaScript's `Number(x)` for a field the facts give (a number; anything else is NaN).
fn num_of(v: &Value) -> f64 {
    crate::types::num(v)
}

/// angularLayout: a three-point angular dimension's layout.
pub fn angular_layout(f: &Value, text: &Value) -> Value {
    let a = pt_of(field(f, "a"));
    let b = pt_of(field(f, "b"));
    let vertex = pt_of(field(f, "vertex"));
    let arc = pt_of(field(f, "arc"));
    let p = Pt { x: a.x - vertex.x, y: a.y - vertex.y };
    let q = Pt { x: b.x - vertex.x, y: b.y - vertex.y };
    let cos = (p.x * q.x + p.y * q.y) / (js::hypot(&[p.x, p.y]) * js::hypot(&[q.x, q.y]));
    let angle = (js::acos(js::max(-1.0, js::min(1.0, cos))) * 180.0) / std::f64::consts::PI;
    let mid = Pt { x: (arc.x + vertex.x) / 2.0, y: (arc.y + vertex.y) / 2.0 };
    let t = text_or(text, mid);
    obj(vec![
        ("kind", Value::Str("angular".into())),
        ("a", a.to_value()),
        ("b", b.to_value()),
        ("vertex", vertex.to_value()),
        ("arc", arc.to_value()),
        ("text", t.to_value()),
        ("angle", n(angle)),
    ])
}

/// radialLayout: a radius's or diameter's layout.
pub fn radial_layout(f: &Value, text: &Value) -> Value {
    let a = pt_of(field(f, "a"));
    let b = pt_of(field(f, "b"));
    let length = js::hypot(&[b.x - a.x, b.y - a.y]);
    let mid = Pt { x: (a.x + b.x) / 2.0, y: (a.y + b.y) / 2.0 };
    let t = text_or(text, mid);
    obj(vec![
        ("kind", Value::Str("radial".into())),
        ("diameter", field(f, "diameter").clone()),
        ("a", a.to_value()),
        ("b", b.to_value()),
        ("text", t.to_value()),
        ("length", n(length)),
    ])
}

/// ordinateLayout: an ordinate's layout from its facts; without a text point its text sits at the middle of feature and leader.
pub fn ordinate_layout(f: &Value, text: &Value) -> Value {
    let feature = pt_of(field(f, "feature"));
    let leader = pt_of(field(f, "leader"));
    let mid = Pt { x: (feature.x + leader.x) / 2.0, y: (feature.y + leader.y) / 2.0 };
    let t = text_or(text, mid);
    obj(vec![
        ("kind", Value::Str("ordinate".into())),
        ("origin", pt_of(field(f, "origin")).to_value()),
        ("feature", feature.to_value()),
        ("leader", leader.to_value()),
        ("text", t.to_value()),
        ("xType", field(f, "xType").clone()),
        ("measurement", field(f, "measurement").clone()),
    ])
}

/// anyDimensionLayout: the layout of any dimension's facts, by its kind (a facts object with no kind is linear).
pub fn any_dimension_layout(f: &Value, text: &Value) -> Value {
    match field(f, "kind") {
        Value::Str(k) if k == "ordinate" => ordinate_layout(f, text),
        Value::Str(k) if k == "angular" => angular_layout(f, text),
        Value::Str(_) => radial_layout(f, text),
        _ => dimension_layout(f, text),
    }
}

/// The DIMENSION's groups after its common ones (dimensionPairs): `block` names its anonymous block, `modern` adds the
/// subclass markers (a file of AutoCAD 2000 or later). Points and numbers are written as preciseNum writes them.
pub fn dimension_pairs(l: &Value, block: &str, modern: bool) -> Vec<(u32, String)> {
    let mut out: Vec<(u32, String)> = Vec::new();
    let point = |out: &mut Vec<(u32, String)>, code: u32, p: Pt| {
        out.push((code, precise_num(p.x)));
        out.push((code + 10, precise_num(p.y)));
        out.push((code + 20, "0".into()));
    };
    let kind = match field(l, "kind") {
        Value::Str(k) => k.as_str(),
        _ => "",
    };
    if modern {
        out.push((100, "AcDbDimension".into()));
    }
    out.push((2, block.into()));
    match kind {
        "linear" => {
            let aligned = truthy_num_value(field(l, "aligned"));
            point(&mut out, 10, pt_of(field(l, "line")));
            point(&mut out, 11, pt_of(field(l, "text")));
            out.push((70, ((if aligned { 1 } else { 0 }) | OWN_BLOCK).to_string()));
            out.push((3, "Standard".into()));
            out.push((42, precise_num(num_of(field(l, "length")))));
            if modern {
                out.push((100, if aligned { "AcDbAlignedDimension" } else { "AcDbRotatedDimension" }.into()));
            }
            // the second measured point is group 13 and the first is group 14, the order Vectorworks' DWG export writes them in
            point(&mut out, 13, pt_of(field(l, "b")));
            point(&mut out, 14, pt_of(field(l, "a")));
            if !aligned {
                out.push((50, precise_num(num_of(field(l, "angle")))));
            }
        }
        "angular" => {
            // type 5, the three-point angular: the arc point is group 10, the measured points 13 and 14, the vertex 15
            point(&mut out, 10, pt_of(field(l, "arc")));
            point(&mut out, 11, pt_of(field(l, "text")));
            out.push((70, (5 | OWN_BLOCK).to_string()));
            out.push((3, "Standard".into()));
            if modern {
                out.push((100, "AcDb3PointAngularDimension".into()));
            }
            point(&mut out, 13, pt_of(field(l, "a")));
            point(&mut out, 14, pt_of(field(l, "b")));
            point(&mut out, 15, pt_of(field(l, "vertex")));
        }
        "ordinate" => {
            // type 6 ordinate, with bit 64 for an X-type one: the datum is group 10, the feature point 13 and the leader's end 14
            let x_type = truthy_num_value(field(l, "xType"));
            point(&mut out, 10, pt_of(field(l, "origin")));
            point(&mut out, 11, pt_of(field(l, "text")));
            out.push((70, (6 | if x_type { 64 } else { 0 } | OWN_BLOCK).to_string()));
            out.push((3, "Standard".into()));
            out.push((42, precise_num(num_of(field(l, "measurement")))));
            if modern {
                out.push((100, "AcDbOrdinateDimension".into()));
            }
            point(&mut out, 13, pt_of(field(l, "feature")));
            point(&mut out, 14, pt_of(field(l, "leader")));
        }
        _ => {
            // type 4 radius or 3 diameter: the first point is group 10 and the second 15, with the leader length 40 at 0
            let diameter = truthy_num_value(field(l, "diameter"));
            point(&mut out, 10, pt_of(field(l, "a")));
            point(&mut out, 11, pt_of(field(l, "text")));
            out.push((70, ((if diameter { 3 } else { 4 }) | OWN_BLOCK).to_string()));
            out.push((3, "Standard".into()));
            if modern {
                out.push((100, if diameter { "AcDbDiametricDimension" } else { "AcDbRadialDimension" }.into()));
            }
            point(&mut out, 15, pt_of(field(l, "b")));
            out.push((40, "0".into()));
        }
    }
    out
}

/// JavaScript's truthiness of a value (a boolean, or a number: not 0 and not NaN).
pub fn truthy_num_value(v: &Value) -> bool {
    crate::types::truthy(v)
}

/// dimensionEntity: a DIMENSION on a layer, its common groups (layer, handle, owner) then dimensionPairs.
pub fn dimension_entity(w: &mut Writer, layer: &str, block: &str, layout: &Value) {
    start(w, "DIMENSION", layer, None, None);
    let modern = w.ctx.is_some();
    for (code, value) in dimension_pairs(layout, block, modern) {
        w.pair(&code.to_string(), &value);
    }
}

/// dxfLightOf: a LIGHT's fields from the drawing's own light (Light3D). A colour that is not #rrggbb is written as black.
pub fn dxf_light_of(l: &Value) -> Value {
    let mut notes: Vec<String> = Vec::new();
    let kind = match field(l, "kind") {
        Value::Str(k) => k.as_str(),
        _ => "",
    };
    let ty: f64 = match kind {
        "point" => 2.0,
        "spot" => 3.0,
        _ => 1.0,
    };
    let rgb = match hex6(field(l, "color")) {
        Some(v) => v,
        None => {
            notes.push("light colour not #rrggbb (written as black)".into());
            0.0
        }
    };
    let mut intensity = num_of(field(l, "brightness"));
    if !(intensity > 0.0) {
        intensity = MIN_INTENSITY;
        notes.push("light at 0 % brightness (written as a tiny intensity: the reader would read 0 as 100 %)".into());
    } else if intensity > MAX_INTENSITY {
        intensity = MAX_INTENSITY;
        notes.push("light brightness over 1000 % (written as 1000 %: a LIGHT reads only up to that)".into());
    }
    // a point light has no direction; a spot or distant light shines along its unit direction, its target that far on
    let d = number_list(field(l, "direction"));
    let (d0, d1, d2) = (at3(&d, 0), at3(&d, 1), at3(&d, 2));
    let len = js::hypot3(d0, d1, d2);
    let unit = if len > 0.0 { [d0 / len, d1 / len, d2 / len] } else { [0.0, 0.0, -1.0] };
    let pos = number_list(field(l, "position"));
    let at = [at3(&pos, 0), at3(&pos, 1), at3(&pos, 2)];
    let name = match field(l, "name") {
        Value::Str(s) => s.clone(),
        _ => String::new(),
    };
    let mut out: Vec<(&'static str, Value)> = vec![
        ("type", n(ty)),
        ("name", Value::Str(name)),
        ("on", field(l, "on").clone()),
        ("at", Value::Nums(at.to_vec())),
        ("rgb", n(rgb)),
        ("intensity", n(intensity)),
        ("notes", Value::Arr(notes.into_iter().map(Value::Str).collect())),
    ];
    if ty != 2.0 {
        out.push((
            "target",
            Value::Nums(vec![at[0] + unit[0] * TARGET_DISTANCE, at[1] + unit[1] * TARGET_DISTANCE, at[2] + unit[2] * TARGET_DISTANCE]),
        ));
    }
    if ty == 3.0 {
        out.push(("hotspot", n((num_of(field(l, "beam")) * 180.0) / std::f64::consts::PI)));
        out.push(("falloff", n((num_of(field(l, "spread")) * 180.0) / std::f64::consts::PI)));
    }
    obj(out)
}

/// The Vec3's i-th number (undefined reads as NaN).
fn at3(v: &[f64], i: usize) -> f64 {
    v.get(i).copied().unwrap_or(f64::NAN)
}

/// `/^#([0-9a-fA-F]{6})$/`: a colour that is exactly # and six hex digits, as 0xRRGGBB.
fn hex6(v: &Value) -> Option<f64> {
    let s = v.as_str()?;
    if s.len() != 7 || !s.starts_with('#') || !s[1..].bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    u32::from_str_radix(&s[1..], 16).ok().map(f64::from)
}

/// lightPairs: a LIGHT's groups after its subclass marker: `index` is the nearest index colour (63).
pub fn light_pairs(f: &Value, index: f64) -> Vec<(u32, String)> {
    let mut p: Vec<(u32, String)> = Vec::new();
    let at = number_list(field(f, "at"));
    let target = field(f, "target");
    let ty = num_of(field(f, "type"));
    let name = match field(f, "name") {
        Value::Str(s) => s.clone(),
        _ => String::new(),
    };
    p.push((90, "1".into()));
    p.push((1, name));
    p.push((70, ns(ty)));
    p.push((290, if truthy_num_value(field(f, "on")) { "1" } else { "0" }.into()));
    p.push((63, ns(index)));
    p.push((421, ns(num_of(field(f, "rgb")))));
    p.push((291, "0".into()));
    p.push((40, precise_num(num_of(field(f, "intensity")))));
    p.push((10, precise_num(at3(&at, 0))));
    p.push((20, precise_num(at3(&at, 1))));
    p.push((30, precise_num(at3(&at, 2))));
    if !target.is_undefined() {
        let t = number_list(target);
        p.push((11, precise_num(at3(&t, 0))));
        p.push((21, precise_num(at3(&t, 1))));
        p.push((31, precise_num(at3(&t, 2))));
    }
    p.push((72, "0".into()));
    p.push((292, "0".into()));
    p.push((41, "1".into()));
    p.push((42, "10".into()));
    let hot = field(f, "hotspot");
    let fall = field(f, "falloff");
    if !hot.is_undefined() && !fall.is_undefined() {
        p.push((50, precise_num(num_of(hot))));
        p.push((51, precise_num(num_of(fall))));
    }
    p.push((293, "1".into()));
    p.push((73, "0".into()));
    p.push((91, "256".into()));
    p.push((280, "1".into()));
    p
}

/// A number's text (String(n)).
fn ns(v: f64) -> String {
    js::num_to_string(v)
}
