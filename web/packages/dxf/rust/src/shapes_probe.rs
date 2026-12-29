//! Probe operations 40 to 49 (see lib.rs): hatch.rs and shapes.rs applied the way read.ts applies them, for the check
//! (../src/dxfShapesWasm.check.ts). 40 to 42 and 45 and 46 take a DXF file (text or bytes) and apply the functions to its
//! HATCH, LWPOLYLINE, POLYLINE, LINE, RAY and XLINE entities; 43, 44, 47, 48 and 49 take a list of cases of plain values.
//! Each gives the TypeScript function's result in the same shape, so the check compares them with `differ`.

use crate::entry::{has_code, num_of, point_of};
use crate::geom::{lw_vertices, pt_value, Affine, Pt, Vertex};
use crate::hatch::{chain, edge_arc, gradient_color_at, hatch_gradient, hatch_of, hatch_out, pattern_strokes, tinted, Gradient, HatchOut, PatternLine};
use crate::leaf::{shape_of, shape_value};
use crate::read::{entries_of, read_pairs, sections_of, Entry, Input};
use crate::shapes::{
    band_outline, bulge_to, clip_line, curve_on, curve_shape, extents_of, line_shape, paper_dashes, polyline_parts, polyline_pushes, polyline_shape_of,
    ray_lines, taper_outline, trace_points, unit_mm, Bounds, PolylineParts, PolylinePush, Ray,
};
use crate::xclip::DxfShape;
use rodeo_format::js;
use rodeo_format::wasm::{is_to_typescript, to_typescript};
use rodeo_format::{Obj, Value};

/// The entries of a DXF file given as text or bytes, all its sections' entries in order (the ENTITIES section's, for the
/// entity probes, is found by name).
fn entities(arg: &Value) -> Result<Vec<Entry>, String> {
    let input = match arg {
        Value::Str(s) => Input::Text(s.as_str()),
        other => match other.as_bytes() {
            Some(b) => Input::Bytes(b),
            None => return Err(to_typescript("an input that is neither text nor bytes")),
        },
    };
    let pairs = read_pairs(input)?;
    let sections = sections_of(&pairs);
    Ok(match sections.iter().find(|(n, _)| n == "ENTITIES") {
        Some((_, r)) => entries_of(&pairs[r.clone()]),
        None => Vec::new(),
    })
}

/// A value's numbers: a number list (or an array of numbers).
fn nums(v: &Value) -> Vec<f64> {
    match v {
        Value::Nums(n) => n.clone(),
        Value::Arr(a) => a.iter().map(|x| x.as_f64().unwrap_or(f64::NAN)).collect(),
        _ => Vec::new(),
    }
}

/// A case list: the operation's first argument.
fn cases(input: &Value) -> &[Value] {
    input.at(0).as_arr().unwrap_or(&[])
}

/// A required number field of a case.
fn num_field(v: &Value, key: &str) -> f64 {
    v.get(key).as_f64().unwrap_or(f64::NAN)
}

/// An optional number field: None where the field is absent or null.
fn opt_field(v: &Value, key: &str) -> Option<f64> {
    match v.get(key) {
        Value::Undefined | Value::Null => None,
        x => x.as_f64(),
    }
}

/// A case's group 370 as numOf reads it: its number, or -1 where it is missing or not a number.
fn n370_field(v: &Value) -> f64 {
    match opt_field(v, "n370") {
        Some(n) if n.is_finite() => n,
        _ => -1.0,
    }
}

/// A point field {x, y}.
fn pt_of(v: &Value) -> Pt {
    Pt { x: num_field(v, "x"), y: num_field(v, "y") }
}

/// A list of point fields.
fn pts_field(v: &Value, key: &str) -> Vec<Pt> {
    v.get(key).as_arr().unwrap_or(&[]).iter().map(pt_of).collect()
}

/// A plan transform {a, b, c, d, e, f}.
fn affine_field(v: &Value, key: &str) -> Affine {
    let m = v.get(key);
    Affine { a: num_field(m, "a"), b: num_field(m, "b"), c: num_field(m, "c"), d: num_field(m, "d"), e: num_field(m, "e"), f: num_field(m, "f") }
}

/// A vertex {p, bulge, start, end} of a case.
fn vertex_of(v: &Value) -> Vertex {
    Vertex { p: pt_of(v.get("p")), bulge: num_field(v, "bulge"), start: opt_field(v, "start"), end: opt_field(v, "end") }
}

/// A point list as the array of {x, y} objects the TypeScript gives.
fn pts_value(pts: &[Pt]) -> Value {
    Value::Arr(pts.iter().map(|p| pt_value(*p)).collect())
}

/// Rings as the array of point arrays.
fn rings_value(rings: &[Vec<Pt>]) -> Value {
    Value::Arr(rings.iter().map(|r| pts_value(r)).collect())
}

/// A shape or null.
fn shape_or_null(s: Option<DxfShape>) -> Value {
    match s {
        Some(s) => shape_value(&s),
        None => Value::Null,
    }
}

/// A number or null.
fn num_or_null(n: Option<f64>) -> Value {
    match n {
        Some(n) => Value::Num(n),
        None => Value::Null,
    }
}

/// A line type's pattern (hatch.rs's PatternLine) as the object the TypeScript gives.
fn line_value(l: &PatternLine) -> Value {
    Value::from(Obj::new().set("angle", l.angle).set("base", pt_value(l.base)).set("offset", pt_value(l.offset)).set("dashes", Value::Nums(l.dashes.clone())))
}

/// A gradient as the object hatchGradient gives: its stops (opacity 1, midpoint 0.5) and its map.
pub fn gradient_value(g: &Gradient) -> Value {
    let stops = g
        .stops
        .iter()
        .map(|s| Value::from(Obj::new().set("at", s.at).set("color", s.color.as_str()).set("opacity", 1.0).set("midpoint", 0.5)))
        .collect();
    let map = Obj::new().set("origin", pt_value(g.map.origin)).set("u", pt_value(g.map.u)).set("v", pt_value(g.map.v)).set("shape", g.map.shape);
    Value::from(Obj::new().set("name", g.name.as_str()).set("stops", Value::Arr(stops)).set("map", Value::from(map)))
}

/// The colour a hatch entity takes when no colour is given to it here (a varied 0xRRGGBB per entity, so the colours differ).
fn own_colour(i: usize) -> f64 {
    ((i * 7919 + 0x1234) & 0xffffff) as f64
}

/// The plan transform the hatch and polyline probes use: not the identity, so the transform is tested.
fn probe_affine() -> Affine {
    Affine { a: 0.5, b: -0.25, c: 1.5, d: 2.0, e: 10.0, f: -3.0 }
}

/// Operation 40: hatchOf of each HATCH: {rings, lines}, or its error message.
fn op40(input: &Value) -> Result<Value, String> {
    let list = entities(input.at(0))?;
    let mut out = Vec::new();
    for e in list.iter().filter(|e| e.kind == "HATCH") {
        out.push(match hatch_of(e) {
            Ok(h) => Value::from(Obj::new().set("rings", rings_value(&h.rings)).set("lines", Value::Arr(h.lines.iter().map(line_value).collect()))),
            Err(msg) if is_to_typescript(&msg) => return Err(msg),
            Err(msg) => Value::Str(msg),
        });
    }
    Ok(Value::Arr(out))
}

/// Operation 41: hatch (what it draws, without the walk) of each HATCH, under probe_affine with its own colour.
fn op41(input: &Value) -> Result<Value, String> {
    let list = entities(input.at(0))?;
    let m = probe_affine();
    let mut out = Vec::new();
    for (i, e) in list.iter().filter(|e| e.kind == "HATCH").enumerate() {
        let own = own_colour(i);
        let v = match hatch_out(&m, e, own)? {
            HatchOut::Skip => Value::from(Obj::new().set("kind", "skip")),
            HatchOut::Fill { rings, color, gradient } => Value::from(
                Obj::new()
                    .set("kind", "fill")
                    .set("rings", rings_value(&rings))
                    .set("color", color.unwrap_or(own))
                    .set_opt("gradient", gradient.as_ref().map(gradient_value)),
            ),
            HatchOut::Pattern { shape: None } | HatchOut::Nothing => Value::from(Obj::new().set("kind", "skip")),
            HatchOut::Pattern { shape: Some(s) } => Value::from(Obj::new().set("kind", "pattern").set("shape", shape_value(&s))),
        };
        out.push(v);
    }
    Ok(Value::Arr(out))
}

/// Operation 42: the gradient colours (gradientColorAt at 0 and 1) and hatchGradient of each HATCH, with the loops of hatchOf
/// (untransformed, as hatch passes them), or the error message of hatchOf.
fn op42(input: &Value) -> Result<Value, String> {
    let list = entities(input.at(0))?;
    let m = probe_affine();
    let mut out = Vec::new();
    for (i, e) in list.iter().filter(|e| e.kind == "HATCH").enumerate() {
        out.push(match hatch_of(e) {
            Err(msg) if is_to_typescript(&msg) => return Err(msg),
            Err(msg) => Value::Str(msg),
            Ok(h) => {
                let rings: Vec<Vec<Pt>> = h.rings.into_iter().filter(|r| r.len() >= 3).collect();
                let grad = match hatch_gradient(e, &rings, &m, own_colour(i))? {
                    Some(g) => gradient_value(&g),
                    None => Value::Null,
                };
                Value::from(
                    Obj::new()
                        .set("c0", num_or_null(gradient_color_at(e, 0.0)))
                        .set("c1", num_or_null(gradient_color_at(e, 1.0)))
                        .set("gradient", grad),
                )
            }
        });
    }
    Ok(Value::Arr(out))
}

/// Operation 43: tinted, chain and edgeArc on cases {fn, ...}, in the order given.
fn op43(input: &Value) -> Result<Value, String> {
    let mut out = Vec::new();
    for c in cases(input) {
        let v = match c.get("fn").as_str().unwrap_or("") {
            "tinted" => Value::Num(tinted(num_field(c, "c"), num_field(c, "tint"))),
            "chain" => {
                let pieces: Vec<Vec<Pt>> = c.get("pieces").as_arr().unwrap_or(&[]).iter().map(|p| p.as_arr().unwrap_or(&[]).iter().map(pt_of).collect()).collect();
                pts_value(&chain(&pieces)?)
            }
            "edgeArc" => pts_value(&edge_arc(
                pt_of(c.get("c")),
                pt_of(c.get("u")),
                pt_of(c.get("v")),
                num_field(c, "from"),
                num_field(c, "to"),
                c.get("ccw").as_bool().unwrap_or(false),
            )),
            other => return Err(format!("no probe case {other}")),
        };
        out.push(v);
    }
    Ok(Value::Arr(out))
}

/// Operation 44: patternStrokes on cases {rings, lines}: the segments.
fn op44(input: &Value) -> Result<Value, String> {
    let mut out = Vec::new();
    for c in cases(input) {
        let rings: Vec<Vec<Pt>> = c.get("rings").as_arr().unwrap_or(&[]).iter().map(|r| r.as_arr().unwrap_or(&[]).iter().map(pt_of).collect()).collect();
        let lines: Vec<PatternLine> = c
            .get("lines")
            .as_arr()
            .unwrap_or(&[])
            .iter()
            .map(|l| PatternLine {
                angle: num_field(l, "angle"),
                base: pt_of(l.get("base")),
                offset: pt_of(l.get("offset")),
                dashes: nums(l.get("dashes")),
            })
            .collect();
        let segments = pattern_strokes(&rings, &lines);
        out.push(match segments {
            Some(segments) => Value::Arr(segments.iter().map(|[a, b]| Value::Arr(vec![pt_value(*a), pt_value(*b)])).collect()),
            None => Value::Null,
        });
    }
    Ok(Value::Arr(out))
}

/// The polyline of an entity's verts as the probe reads them: a LWPOLYLINE's (lwVertices, with widths) and a POLYLINE's
/// VERTEX entries that follow it (read as read.ts's POLYLINE branch reads them, the flag-16 frame points left out).
fn polyline_verts(list: &[Entry], i: usize) -> (Vec<Vertex>, bool) {
    let e = &list[i];
    let closed = (js::to_int32(num_of(e, 70.0, 0.0)) & 1) == 1;
    if e.kind == "LWPOLYLINE" {
        return (lw_vertices(e, true), closed);
    }
    let mut verts = Vec::new();
    let mut j = i + 1;
    while j < list.len() && list[j].kind == "VERTEX" {
        let v = &list[j];
        j += 1;
        if (js::to_int32(num_of(v, 70.0, 0.0)) & 16) != 0 {
            continue;
        }
        let Some((x, y)) = point_of(v, 10.0) else { continue };
        verts.push(Vertex {
            p: Pt { x, y },
            bulge: num_of(v, 42.0, 0.0),
            start: Some(if has_code(v, 40.0) { num_of(v, 40.0, 0.0) } else { num_of(e, 40.0, 0.0) }),
            end: Some(if has_code(v, 41.0) { num_of(v, 41.0, 0.0) } else { num_of(e, 41.0, 0.0) }),
        });
    }
    (verts, closed)
}

/// Operation 45: polylineParts (with pushPolyline's pushes) of each LWPOLYLINE and each POLYLINE that is not a 3D polyline
/// (flag 8), with the unit from the entity's index and banded when its 370 is not given.
fn op45(input: &Value) -> Result<Value, String> {
    let list = entities(input.at(0))?;
    let m = probe_affine();
    let mut out = Vec::new();
    for (i, e) in list.iter().enumerate() {
        if e.kind != "LWPOLYLINE" && e.kind != "POLYLINE" {
            continue;
        }
        if e.kind == "POLYLINE" && (js::to_int32(num_of(e, 70.0, 0.0)) & 8) != 0 {
            continue;
        }
        let (verts, closed) = polyline_verts(&list, i);
        let unit = unit_mm(((i % 17) + 1) as f64);
        let banded = num_of(e, 370.0, -1.0) < 0.0;
        let PolylineParts { parts, width } = polyline_parts(&m, &verts, closed, unit, banded);
        let pushes = polyline_pushes(&parts, width, num_of(e, 370.0, -1.0));
        out.push(polyline_value(&parts, width, &pushes));
    }
    Ok(Value::Arr(out))
}

/// A polyline's parts, its width and its pushes as the object the probes give.
fn polyline_value(parts: &[DxfShape], width: Option<f64>, pushes: &[PolylinePush]) -> Value {
    let push_values: Vec<Value> = pushes
        .iter()
        .map(|p| {
            Value::from(
                Obj::new()
                    .set("shape", shape_or_null(p.shape.clone()))
                    .set("weight", num_or_null(p.weight))
                    .set("clear", p.clear_line_type),
            )
        })
        .collect();
    Value::from(
        Obj::new()
            .set("parts", Value::Arr(parts.iter().map(shape_value).collect()))
            .set("width", num_or_null(width))
            .set("pushes", Value::Arr(push_values)),
    )
}

/// Operation 46: drawRays over a file: the lines (LINE entities) are what is drawn, each RAY and XLINE is drawn to their
/// extents: the segment of each, or null where it misses them.
fn op46(input: &Value) -> Result<Value, String> {
    let list = entities(input.at(0))?;
    let mut shapes: Vec<DxfShape> = Vec::new();
    let mut rays: Vec<Ray> = Vec::new();
    for e in &list {
        match e.kind.as_str() {
            "LINE" => {
                if let (Some((ax, ay)), Some((bx, by))) = (point_of(e, 10.0), point_of(e, 11.0)) {
                    shapes.push(DxfShape::Line { a: Pt { x: ax, y: ay }, b: Pt { x: bx, y: by }, z: None });
                }
            }
            "RAY" | "XLINE" => {
                if let (Some((ax, ay)), Some((dx, dy))) = (point_of(e, 10.0), point_of(e, 11.0)) {
                    rays.push(Ray { is_ray: e.kind == "RAY", a: Pt { x: ax, y: ay }, d: Pt { x: dx, y: dy } });
                }
            }
            _ => {}
        }
    }
    let lines = ray_lines(shapes.iter(), &rays);
    Ok(Value::Arr(lines.iter().map(|l| l.map_or(Value::Null, |[a, b]| Value::Arr(vec![pt_value(a), pt_value(b)]))).collect()))
}

/// Operation 47: extentsOf and clipLine on cases: {fn: "extents", shapes} gives the bounds (or null); {fn: "clip", a, d,
/// box, ray} gives the clipped line (or null).
fn op47(input: &Value) -> Result<Value, String> {
    let mut out = Vec::new();
    for c in cases(input) {
        let v = match c.get("fn").as_str().unwrap_or("") {
            "extents" => {
                let shapes: Vec<DxfShape> = c.get("shapes").as_arr().unwrap_or(&[]).iter().map(shape_of).collect::<Result<_, _>>()?;
                bounds_value(extents_of(shapes.iter()))
            }
            "clip" => {
                let b = c.get("box");
                let bx = Bounds { x0: num_field(b, "x0"), y0: num_field(b, "y0"), x1: num_field(b, "x1"), y1: num_field(b, "y1") };
                match clip_line(pt_of(c.get("a")), pt_of(c.get("d")), &bx, c.get("ray").as_bool().unwrap_or(false)) {
                    Some([a, b]) => Value::Arr(vec![pt_value(a), pt_value(b)]),
                    None => Value::Null,
                }
            }
            other => return Err(format!("no probe case {other}")),
        };
        out.push(v);
    }
    Ok(Value::Arr(out))
}

/// Bounds as the object extentsOf gives, or null.
fn bounds_value(b: Option<Bounds>) -> Value {
    match b {
        Some(b) => Value::from(Obj::new().set("x0", b.x0).set("y0", b.y0).set("x1", b.x1).set("y1", b.y1)),
        None => Value::Null,
    }
}

/// Operation 48: the small shape functions on cases {fn, ...}: lineShape, polylineShape, curveOn, curveShape, unitMm,
/// bandOutline, taperOutline, tracePoints, bulgeTo and paperDashes.
fn op48(input: &Value) -> Result<Value, String> {
    let mut out = Vec::new();
    for c in cases(input) {
        let v = match c.get("fn").as_str().unwrap_or("") {
            "lineShape" => shape_or_null(line_shape(&affine_field(c, "m"), pt_of(c.get("a")), pt_of(c.get("b")))),
            "polylineShape" => shape_or_null(polyline_shape_of(&affine_field(c, "m"), &pts_field(c, "pts"), c.get("closed").as_bool().unwrap_or(false))),
            "curveOn" => shape_or_null(curve_on(
                &affine_field(c, "m"),
                pt_of(c.get("c")),
                pt_of(c.get("u")),
                pt_of(c.get("v")),
                num_field(c, "t0"),
                num_field(c, "span"),
            )),
            "curveShape" => shape_or_null(curve_shape(pt_of(c.get("c")), pt_of(c.get("u")), pt_of(c.get("v")), num_field(c, "t0"), num_field(c, "span"))),
            "unitMm" => Value::Num(unit_mm(num_field(c, "insunits"))),
            "bandOutline" => shape_or_null(band_outline(
                &affine_field(c, "m"),
                &pts_field(c, "pts"),
                c.get("closed").as_bool().unwrap_or(false),
                num_field(c, "half"),
            )),
            "taperOutline" => shape_or_null(taper_outline(&affine_field(c, "m"), &pts_field(c, "pts"), num_field(c, "start"), num_field(c, "end"))),
            "tracePoints" => {
                let verts: Vec<Vertex> = c.get("verts").as_arr().unwrap_or(&[]).iter().map(vertex_of).collect();
                pts_value(&trace_points(&verts, c.get("closed").as_bool().unwrap_or(false)))
            }
            "bulgeTo" => {
                let mut pts = Vec::new();
                bulge_to(&mut pts, pt_of(c.get("a")), pt_of(c.get("b")), num_field(c, "bulge"));
                pts_value(&pts)
            }
            "paperDashes" => match paper_dashes(&nums(c.get("pattern")), num_field(c, "k")) {
                Some(d) => Value::Nums(d),
                None => Value::Null,
            },
            other => return Err(format!("no probe case {other}")),
        };
        out.push(v);
    }
    Ok(Value::Arr(out))
}

/// Operation 49: polylineParts on cases {fn: "parts", m, verts, closed, unit, banded} and pushPolyline's pushes on
/// {fn: "pushes", parts, width, n370}.
fn op49(input: &Value) -> Result<Value, String> {
    let mut out = Vec::new();
    for c in cases(input) {
        let v = match c.get("fn").as_str().unwrap_or("") {
            "parts" => {
                let verts: Vec<Vertex> = c.get("verts").as_arr().unwrap_or(&[]).iter().map(vertex_of).collect();
                let PolylineParts { parts, width } = polyline_parts(
                    &affine_field(c, "m"),
                    &verts,
                    c.get("closed").as_bool().unwrap_or(false),
                    num_field(c, "unit"),
                    c.get("banded").as_bool().unwrap_or(false),
                );
                let pushes = polyline_pushes(&parts, width, n370_field(c));
                polyline_value(&parts, width, &pushes)
            }
            "pushes" => {
                let parts: Vec<DxfShape> = c.get("parts").as_arr().unwrap_or(&[]).iter().map(shape_of).collect::<Result<_, _>>()?;
                let pushes = polyline_pushes(&parts, opt_field(c, "width"), n370_field(c));
                polyline_value(&parts, opt_field(c, "width"), &pushes)
            }
            other => return Err(format!("no probe case {other}")),
        };
        out.push(v);
    }
    Ok(Value::Arr(out))
}

/// The module's probe operations (40 to 49, see lib.rs).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        40 => op40(&input),
        41 => op41(&input),
        42 => op42(&input),
        43 => op43(&input),
        44 => op44(&input),
        45 => op45(&input),
        46 => op46(&input),
        47 => op47(&input),
        48 => op48(&input),
        49 => op49(&input),
        _ => Err(format!("no probe operation {op}")),
    }
}
