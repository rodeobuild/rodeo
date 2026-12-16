//! gbxml/src/read.ts step for step: decodeGbXml (the bytes' text) and parseGbXml (the text's MeshFile, its surfaces,
//! openings and constructions as parts and property sets). Errors are the TypeScript's messages.

use std::collections::HashMap;

use rodeo_codecs::xml::{attr, parse_xml, XmlNode};
use rodeo_format::{earcut::earcut, js, Obj, Value};

use crate::jsx::{entries_in_js_order, locale_en};

type V3 = [f64; 3];

/// Elements read for their counts only: a zone, a system or a schedule is not drawn.
const UNDRAWN: [&str; 10] = ["Zone", "AirLoop", "HydronicLoop", "Schedule", "DaySchedule", "WeekSchedule", "YearSchedule", "LightingSystem", "Results", "DocumentHistory"];

/// Millimetres in each unit a gbXML lengthUnit names; None for any other name.
fn mm_per_unit(unit: &str) -> Option<f64> {
    match unit {
        "Kilometers" => Some(1_000_000.0),
        "Meters" => Some(1000.0),
        "Centimeters" => Some(10.0),
        "Millimeters" => Some(1.0),
        "Miles" => Some(1_609_344.0),
        "Yards" => Some(914.4),
        "Feet" => Some(304.8),
        "Inches" => Some(25.4),
        _ => None,
    }
}

/// The element's name without its namespace prefix, and without the number an exporter adds to a repeated name.
fn base(name: &str) -> &str {
    let s = match name.find(':') {
        Some(i) => &name[i + 1..],
        None => name,
    };
    s.trim_end_matches(|c: char| c.is_ascii_digit())
}

/// The children of `node` whose base name is `name`, in order.
fn kids<'a>(node: Option<&'a XmlNode>, name: &str) -> Vec<&'a XmlNode> {
    match node {
        Some(n) => n.children.iter().filter(|c| base(&c.name) == name).collect(),
        None => Vec::new(),
    }
}

fn kid<'a>(node: Option<&'a XmlNode>, name: &str) -> Option<&'a XmlNode> {
    kids(node, name).into_iter().next()
}

/// Every element at or under `node` (document order, `node` included) with this base name.
fn every<'a>(node: &'a XmlNode, name: &str) -> Vec<&'a XmlNode> {
    let mut out = Vec::new();
    let mut todo: Vec<&'a XmlNode> = vec![node];
    while let Some(next) = todo.pop() {
        if base(&next.name) == name {
            out.push(next);
        }
        for c in next.children.iter().rev() {
            todo.push(c);
        }
    }
    out
}

/// The element's own text, trimmed.
fn text_of(node: Option<&XmlNode>) -> String {
    node.map_or_else(String::new, |n| js::trim(&n.text).to_string())
}

/// The element's own text as a number, or None when it is empty or not one.
fn number_of(node: Option<&XmlNode>) -> Option<f64> {
    let t = text_of(node);
    if t.is_empty() {
        return None;
    }
    let v = js::to_number(&t);
    if v.is_finite() {
        Some(v)
    } else {
        None
    }
}

/// A gbXML element's name: its own Name element, else its Name attribute, else its id, else the fallback.
fn name_of(node: &XmlNode, fallback: &str) -> String {
    let t = text_of(kid(Some(node), "Name"));
    if !t.is_empty() {
        return t;
    }
    if let Some(n) = attr(node, "Name") {
        if !n.is_empty() {
            return n.to_string();
        }
    }
    if let Some(i) = attr(node, "id") {
        if !i.is_empty() {
            return i.to_string();
        }
    }
    fallback.to_string()
}

/// The points of a PolyLoop, in the file's units; None when a point has no three numbers.
fn loop_of(lp: &XmlNode) -> Option<Vec<V3>> {
    let mut out = Vec::new();
    for cp in kids(Some(lp), "CartesianPoint") {
        let c: Vec<f64> = kids(Some(cp), "Coordinate")
            .into_iter()
            .map(|k| {
                let t = text_of(Some(k));
                if t.is_empty() {
                    f64::NAN
                } else {
                    js::to_number(&t)
                }
            })
            .collect();
        if c.len() < 3 || !c[0].is_finite() || !c[1].is_finite() || !c[2].is_finite() {
            return None;
        }
        out.push([c[0], c[1], c[2]]);
    }
    Some(out)
}

/// A ring's points with repeats (the closing point, two in a row) taken out; None when fewer than three are left.
fn clean_ring(pts: Vec<V3>) -> Option<Vec<V3>> {
    let mut out: Vec<V3> = Vec::new();
    for p in pts {
        let differs = match out.last() {
            None => true,
            Some(last) => last[0] != p[0] || last[1] != p[1] || last[2] != p[2],
        };
        if differs {
            out.push(p);
        }
    }
    while out.len() > 1 {
        let (first, last) = (out[0], out[out.len() - 1]);
        if first[0] == last[0] && first[1] == last[1] && first[2] == last[2] {
            out.pop();
        } else {
            break;
        }
    }
    if out.len() >= 3 {
        Some(out)
    } else {
        None
    }
}

/// The outline of a geometry element's own polygon: its PlanarGeometry's PolyLoop, else a PolyLoop it holds.
fn planar_of(el: Option<&XmlNode>) -> Option<Vec<V3>> {
    let planar = kid(el, "PlanarGeometry");
    let lp = kid(planar, "PolyLoop").or_else(|| kid(kid(el, "RectangularGeometry"), "PolyLoop"))?;
    loop_of(lp).and_then(clean_ring)
}

fn dot(a: V3, b: V3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

fn cross(a: V3, b: V3) -> V3 {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

fn sub(a: V3, b: V3) -> V3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

fn unit(a: V3) -> V3 {
    let l = js::hypot3(a[0], a[1], a[2]);
    if l > 0.0 {
        [a[0] / l, a[1] / l, a[2] / l]
    } else {
        [0.0, 0.0, 0.0]
    }
}

/// Newell's normal of a ring, not normalised.
fn newell(ring: &[V3]) -> V3 {
    let (mut x, mut y, mut z) = (0.0f64, 0.0f64, 0.0f64);
    for i in 0..ring.len() {
        let p = ring[i];
        let q = ring[(i + 1) % ring.len()];
        x += (p[1] - q[1]) * (p[2] + q[2]);
        y += (p[2] - q[2]) * (p[0] + q[0]);
        z += (p[0] - q[0]) * (p[1] + q[1]);
    }
    [x, y, z]
}

/// Whether a 2D point is inside a 2D ring (even-odd, by ray casting).
fn inside_ring(p: [f64; 2], ring: &[[f64; 2]]) -> bool {
    let mut inside = false;
    let n = ring.len();
    for i in 0..n {
        let j = if i == 0 { n - 1 } else { i - 1 };
        let (xi, yi) = (ring[i][0], ring[i][1]);
        let (xj, yj) = (ring[j][0], ring[j][1]);
        if (yi > p[1]) != (yj > p[1]) && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi {
            inside = !inside;
        }
    }
    inside
}

/// A polygon with holes as triangles, each face flat x, y, z corners, wound with its outer ring's normal (Newell).
/// The holes are first moved onto the outer ring's plane, and a hole whose centre is not inside the outer ring is
/// left out (counted in the second value). Earcut triangulates in that plane.
fn triangulate(outer: &[V3], holes: &[Vec<V3>]) -> (Vec<Vec<f64>>, usize) {
    let n = unit(newell(outer));
    if n[0] == 0.0 && n[1] == 0.0 && n[2] == 0.0 {
        return (Vec::new(), holes.len());
    }
    let helper: V3 = if n[0].abs() < 0.9 { [1.0, 0.0, 0.0] } else { [0.0, 1.0, 0.0] };
    let u = unit(cross(n, helper));
    let v = cross(n, u);
    let o = outer[0];
    let plane = |p: V3| -> V3 {
        let d = dot(sub(p, o), n);
        [p[0] - d * n[0], p[1] - d * n[1], p[2] - d * n[2]]
    };
    let outer2: Vec<[f64; 2]> = outer.iter().map(|p| [dot(*p, u), dot(*p, v)]).collect();
    let mut kept: Vec<Vec<V3>> = Vec::new();
    let mut dropped = 0usize;
    for h in holes {
        let hp: Vec<V3> = h.iter().map(|p| plane(*p)).collect();
        let (mut s0, mut s1) = (0.0f64, 0.0f64);
        for p in &hp {
            s0 += dot(*p, u);
            s1 += dot(*p, v);
        }
        let len = hp.len() as f64;
        if inside_ring([s0 / len, s1 / len], &outer2) {
            kept.push(hp);
        } else {
            dropped += 1;
        }
    }
    let mut all: Vec<V3> = outer.to_vec();
    let mut flat: Vec<f64> = Vec::new();
    for p in outer {
        flat.push(dot(*p, u));
        flat.push(dot(*p, v));
    }
    let mut hole_at: Vec<usize> = Vec::new();
    for h in &kept {
        hole_at.push(all.len());
        for p in h {
            all.push(*p);
            flat.push(dot(*p, u));
            flat.push(dot(*p, v));
        }
    }
    let tris = earcut(&flat, &hole_at, 2);
    let mut faces: Vec<Vec<f64>> = Vec::new();
    let mut t = 0usize;
    while t + 2 < tris.len() {
        let a = all[tris[t]];
        let mut b = all[tris[t + 1]];
        let mut c = all[tris[t + 2]];
        let area = dot(cross(sub(b, a), sub(c, a)), n);
        t += 3;
        if area.abs() < 1e-12 {
            continue;
        }
        if area < 0.0 {
            std::mem::swap(&mut b, &mut c);
        }
        faces.push(vec![a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]]);
    }
    (faces, dropped)
}

/// The area of triangles (9 numbers each), in the file's squared units.
fn area_of_faces(faces: &[Vec<f64>]) -> f64 {
    let mut total = 0.0f64;
    for f in faces {
        let mut t = 0usize;
        while t + 8 < f.len() {
            let a: V3 = [f[t], f[t + 1], f[t + 2]];
            let b: V3 = [f[t + 3], f[t + 4], f[t + 5]];
            let c: V3 = [f[t + 6], f[t + 7], f[t + 8]];
            let x = cross(sub(b, a), sub(c, a));
            total += 0.5 * js::hypot3(x[0], x[1], x[2]);
            t += 9;
        }
    }
    total
}

/// A rectangle's frame: its lower-left corner, the unit direction across its width and the unit direction up its height.
struct Frame {
    o: V3,
    w: V3,
    up: V3,
    width: f64,
    height: f64,
}

/// The outward normal of a surface from its azimuth and tilt: the sine part is east and the cosine part north,
/// clockwise from north. A tilt of 0 is a flat surface facing up, 90 a vertical one.
fn normal_of(azimuth: f64, tilt: f64) -> V3 {
    let a = (azimuth * std::f64::consts::PI) / 180.0;
    let t = (tilt * std::f64::consts::PI) / 180.0;
    [js::sin(t) * js::sin(a), js::sin(t) * js::cos(a), js::cos(t)]
}

/// A rectangular geometry's frame, or None when it lacks its corner, width or height, or when it is flat.
fn frame_of(rg: Option<&XmlNode>) -> Option<Frame> {
    let rg = rg?;
    let cp = kid(Some(rg), "CartesianPoint");
    let c: Vec<Option<f64>> = kids(cp, "Coordinate").into_iter().map(|k| number_of(Some(k))).collect();
    let width = number_of(kid(Some(rg), "Width"));
    let height = number_of(kid(Some(rg), "Height"));
    if cp.is_none() || c.len() < 3 {
        return None;
    }
    let (Some(c0), Some(c1), Some(c2)) = (c[0], c[1], c[2]) else { return None };
    let (Some(width), Some(height)) = (width, height) else { return None };
    let o: V3 = [c0, c1, c2];
    let az = number_of(kid(Some(rg), "Azimuth")).unwrap_or(0.0);
    let tilt = number_of(kid(Some(rg), "Tilt")).unwrap_or(90.0);
    let n = normal_of(az, tilt);
    let z: V3 = [0.0, 0.0, 1.0];
    let d = dot(z, n);
    let up_raw = sub(z, [d * n[0], d * n[1], d * n[2]]);
    if js::hypot3(up_raw[0], up_raw[1], up_raw[2]) < 1e-9 {
        return None;
    }
    let up = unit(up_raw);
    let w = unit(cross(up, n));
    Some(Frame { o, w, up, width, height })
}

/// The corners of the rectangle at (x, y) in the frame's own axes, lower left first.
fn corners_of(f: &Frame, x: f64, y: f64, width: f64, height: f64) -> Vec<V3> {
    let at = |a: f64, b: f64| -> V3 {
        let mut p = [0.0f64; 3];
        for i in 0..3 {
            p[i] = f.o[i] + (x + a) * f.w[i] + (y + b) * f.up[i];
        }
        p
    };
    vec![at(0.0, 0.0), at(width, 0.0), at(width, height), at(0.0, height)]
}

/// The layers', materials' and constructions' elements, by id (the first with each id, as the TypeScript keeps).
struct Lookup<'a> {
    constructions: HashMap<String, &'a XmlNode>,
    layers: HashMap<String, &'a XmlNode>,
    materials: HashMap<String, &'a XmlNode>,
    window_types: HashMap<String, &'a XmlNode>,
    spaces: HashMap<String, &'a XmlNode>,
    /// the spaces in the order they were first set (a Map's order)
    space_list: Vec<&'a XmlNode>,
}

fn by_id<'a>(list: Vec<&'a XmlNode>) -> HashMap<String, &'a XmlNode> {
    let mut m = HashMap::new();
    for el in list {
        if let Some(id) = attr(el, "id") {
            m.entry(id.to_string()).or_insert(el);
        }
    }
    m
}

/// A property record: { name, kind, value }.
fn prop(name: &str, kind: &str, value: impl Into<Value>) -> Value {
    Obj::new().set("name", name).set("kind", kind).set("value", value).into()
}

/// A number property when the element holds a number, else nothing.
fn num_prop(el: Option<&XmlNode>, name: &str, kind: &str, scale: f64) -> Vec<Value> {
    match number_of(el) {
        Some(v) => vec![prop(name, kind, v * scale)],
        None => Vec::new(),
    }
}

/// The property sets a construction gives: its own set, and one for each layer's material.
fn construction_sets(id: Option<&str>, lk: &Lookup, mm: f64) -> Obj {
    let mut out = Obj::new();
    let c = match id.and_then(|i| lk.constructions.get(i)) {
        Some(c) => *c,
        None => return out,
    };
    let layer_ids: Vec<&str> = kids(Some(c), "LayerId").into_iter().map(|l| attr(l, "layerIdRef").unwrap_or("")).collect();
    let mut layer_names: Vec<String> = Vec::new();
    let mut thickness = 0.0f64;
    for (i, lid) in layer_ids.iter().enumerate() {
        let layer = lk.layers.get(*lid).copied();
        let mat_id = kid(layer, "MaterialId").and_then(|k| attr(k, "materialIdRef")).unwrap_or("");
        let mat = lk.materials.get(mat_id).copied();
        let mat_name = match mat {
            Some(m) => name_of(m, mat_id),
            None => lid.to_string(),
        };
        layer_names.push(mat_name.clone());
        if let Some(m) = mat {
            if let Some(t) = number_of(kid(Some(m), "Thickness")) {
                thickness += t * mm;
            }
            let mut set = vec![prop("Material", "text", mat_name.as_str())];
            set.extend(num_prop(kid(Some(m), "Thickness"), "Thickness", "length", mm));
            set.extend(num_prop(kid(Some(m), "Conductivity"), "Conductivity", "number", 1.0));
            set.extend(num_prop(kid(Some(m), "Density"), "Density", "number", 1.0));
            set.extend(num_prop(kid(Some(m), "SpecificHeat"), "Specific heat", "number", 1.0));
            set.extend(num_prop(kid(Some(m), "R-value"), "R-value", "number", 1.0));
            out.put(&format!("gbXML Layer {}", i + 1), Value::Arr(set));
        }
    }
    let idv = id.unwrap_or("");
    let mut own = vec![prop("Name", "text", name_of(c, idv).as_str()), prop("id", "text", idv)];
    own.extend(num_prop(kid(Some(c), "U-value"), "U-value", "number", 1.0));
    own.push(prop("Layers", "text", layer_names.join(" / ").as_str()));
    own.push(prop("Layer count", "integer", layer_ids.len()));
    own.push(prop("Thickness", "length", thickness));
    out.put("gbXML Construction", Value::Arr(own));
    out
}

/// The text of a gbXML file's bytes: UTF-8, or UTF-16 (little or big endian, with its byte order mark or with the `<`
/// of its `<?xml` first, as Revit writes it).
pub fn decode_gbxml(bytes: &[u8]) -> String {
    let at = |i: usize| bytes.get(i).copied();
    if at(0) == Some(0xff) && at(1) == Some(0xfe) {
        return js::decode_utf16(&bytes[2.min(bytes.len())..], false);
    }
    if at(0) == Some(0xfe) && at(1) == Some(0xff) {
        return js::decode_utf16(&bytes[2.min(bytes.len())..], true);
    }
    if at(0) == Some(0x3c) && at(1) == Some(0x00) {
        return js::decode_utf16(bytes, false);
    }
    if at(0) == Some(0x00) && at(1) == Some(0x3c) {
        return js::decode_utf16(bytes, true);
    }
    let skip = if at(0) == Some(0xef) && at(1) == Some(0xbb) && at(2) == Some(0xbf) { 3 } else { 0 };
    js::decode_utf8(&bytes[skip..])
}

/// Adds a skip count under its kind, in the order the kinds were first skipped.
fn skip(skipped: &mut Vec<(String, usize)>, kind: &str, n: usize) {
    match skipped.iter_mut().find(|e| e.0 == kind) {
        Some(e) => e.1 += n,
        None => skipped.push((kind.to_string(), n)),
    }
}

/// Adds one to a kind's count, in the order the kinds were first counted.
fn bump(kinds: &mut Vec<(String, usize)>, kind: &str, n: usize) {
    match kinds.iter_mut().find(|e| e.0 == kind) {
        Some(e) => e.1 += n,
        None => kinds.push((kind.to_string(), n)),
    }
}

/// A MeshPart: its name, its faces flat (xyz, and starts: each face's first corner's index, last the length), group, tag and extras.ifc.psets.
fn part(name: &str, faces: Vec<Vec<f64>>, group: &str, tag: &str, psets: Obj) -> Value {
    let mut xyz: Vec<f64> = Vec::with_capacity(faces.len() * 9);
    let mut starts: Vec<u32> = Vec::with_capacity(faces.len() + 1);
    for (k, f) in faces.iter().enumerate() {
        starts.push((9 * k) as u32);
        xyz.extend_from_slice(f);
    }
    starts.push(xyz.len() as u32);
    let ifc = Obj::new().set("psets", psets);
    Obj::new()
        .set("name", name)
        .set("xyz", Value::F64s(xyz))
        .set("starts", Value::U32s(starts))
        .set("group", group)
        .set("tag", tag)
        .set("extras", Obj::new().set("ifc", ifc))
        .into()
}

/// Reads a gbXML file's text into a MeshFile: parts for the surfaces and openings, in the file's length unit (z up).
/// Err with the TypeScript's message when the text does not read as XML or its root is not gbXML.
pub fn parse_gbxml(text: &str) -> Result<Value, String> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let root = parse_xml(text).map_err(|e| format!("it isn't a gbXML file: {e}"))?;
    if base(&root.name) != "gbXML" {
        return Err("it isn't a gbXML file: its root element is not gbXML".to_string());
    }

    let mut warnings: Vec<String> = Vec::new();
    let mut skipped: Vec<(String, usize)> = Vec::new();
    // surfaces whose openings fill them (a curtain wall that is all glass): drawn whole, the opening over them
    let mut filled = 0usize;

    // The units: the file's own lengthUnit, in millimetres; a file without a known one is read as metres, and said so.
    let length_unit = attr(&root, "lengthUnit").unwrap_or("");
    let mm = match mm_per_unit(length_unit) {
        Some(m) => m,
        None => {
            warnings.push(if !length_unit.is_empty() { format!("lengthUnit \"{length_unit}\" is not a gbXML length unit: read as metres") } else { "no lengthUnit: read as metres".to_string() });
            1000.0
        }
    };
    let version = attr(&root, "version").unwrap_or("");
    warnings.push(if !version.is_empty() { format!("gbXML {version}") } else { "gbXML with no version attribute (an older file: read by its tags)".to_string() });
    warnings.push(format!("lengths in {} ({} mm each)", if length_unit.is_empty() { "metres" } else { length_unit }, js::num_to_string(mm)));

    let campus = every(&root, "Campus").into_iter().next();
    let campus_name = text_of(kid(campus, "Name"));
    if let Some(location) = every(&root, "Location").into_iter().next() {
        let lat = text_of(kid(Some(location), "Latitude"));
        let lon = text_of(kid(Some(location), "Longitude"));
        let place_name = text_of(kid(Some(location), "Name"));
        let place = if place_name.is_empty() { text_of(kid(Some(location), "ZipcodeOrPostalCode")) } else { place_name };
        let elevation = text_of(kid(Some(location), "Elevation"));
        let mut ps: Vec<String> = Vec::new();
        if !place.is_empty() {
            ps.push(place);
        }
        if !lat.is_empty() {
            ps.push(format!("latitude {lat}"));
        }
        if !lon.is_empty() {
            ps.push(format!("longitude {lon}"));
        }
        if !elevation.is_empty() {
            ps.push(format!("elevation {elevation}"));
        }
        if !ps.is_empty() {
            warnings.push(format!("location: {} (the file's own numbers; the model is not placed on the map)", ps.join(", ")));
        }
    }

    let mut space_list: Vec<&XmlNode> = Vec::new();
    let mut spaces: HashMap<String, &XmlNode> = HashMap::new();
    for el in every(&root, "Space") {
        if let Some(id) = attr(el, "id") {
            if !spaces.contains_key(id) {
                spaces.insert(id.to_string(), el);
                space_list.push(el);
            }
        }
    }
    let lk = Lookup {
        constructions: by_id(every(&root, "Construction")),
        layers: by_id(every(&root, "Layer")),
        materials: by_id(every(&root, "Material")),
        window_types: by_id(every(&root, "WindowType")),
        spaces,
        space_list,
    };
    let space_name = |id: &str| -> Option<String> { lk.spaces.get(id).map(|s| name_of(s, id)) };

    let building_list: Vec<String> = every(&root, "Building")
        .into_iter()
        .map(|b| {
            let btype = attr(b, "buildingType").unwrap_or("");
            let area = text_of(kid(Some(b), "Area"));
            format!(
                "{}{}{}",
                name_of(b, "Building"),
                if btype.is_empty() { String::new() } else { format!(" ({btype})") },
                if area.is_empty() { String::new() } else { format!(", Area {area}") }
            )
        })
        .collect();
    let buildings = building_list.len();
    let storeys = every(&root, "BuildingStorey").len();
    let undrawn: Vec<String> = UNDRAWN.iter().map(|k| (*k, every(&root, k).len())).filter(|(_, n)| *n > 0).map(|(k, n)| format!("{} {}", locale_en(n), k)).collect();

    let mut parts: Vec<Value> = Vec::new();
    let mut tris_total = 0usize;
    let mut kind_counts: Vec<(String, usize)> = Vec::new();
    let mut opening_count = 0usize;
    let surfaces = every(&root, "Surface");

    for &s in &surfaces {
        let stype = attr(s, "surfaceType").unwrap_or("Surface").to_string();
        let id = attr(s, "id");
        let first: Option<&str> = kid(Some(s), "AdjacentSpaceId").and_then(|k| attr(k, "spaceIdRef"));
        let group: String = match first {
            Some(f) => space_name(f).unwrap_or_else(|| f.to_string()),
            None => (if stype == "Shade" { "Shading" } else { "Building" }).to_string(),
        };
        let name = name_of(s, &stype);
        bump(&mut kind_counts, &stype, 1);

        // the outline: its planar polygon, or its rectangle when it has none
        let rg = kid(Some(s), "RectangularGeometry");
        let frame = frame_of(rg);
        let outer = planar_of(Some(s)).or_else(|| frame.as_ref().and_then(|f| clean_ring(corners_of(f, 0.0, 0.0, f.width, f.height))));

        // its openings: each a hole in the surface, and a part of its own
        let mut holes: Vec<Vec<V3>> = Vec::new();
        let mut opening_parts: Vec<(Value, usize)> = Vec::new();
        for o in kids(Some(s), "Opening") {
            opening_count += 1;
            let mut ring = planar_of(Some(o));
            if ring.is_none() {
                if let Some(f) = frame.as_ref() {
                    // an opening's rectangle is in its surface's own axes, from the surface's lower-left corner
                    let o_rg = kid(Some(o), "RectangularGeometry");
                    let ro = frame_of(o_rg);
                    let lc: Vec<Option<f64>> = kids(kid(o_rg, "CartesianPoint"), "Coordinate").into_iter().map(|k| number_of(Some(k))).collect();
                    if let (Some(ro), Some(l0), Some(l1)) = (ro, lc.first().copied().flatten(), lc.get(1).copied().flatten()) {
                        ring = clean_ring(corners_of(f, l0, l1, ro.width, ro.height));
                    }
                }
            }
            let ring = match ring {
                Some(r) => r,
                None => {
                    skip(&mut skipped, "opening with no planar geometry", 1);
                    continue;
                }
            };
            let otype = attr(o, "openingType").unwrap_or("Opening").to_string();
            let o_tri = triangulate(&ring, &[]).0;
            if o_tri.is_empty() {
                skip(&mut skipped, "degenerate opening", 1);
                continue;
            }
            // an Air opening is an air path between spaces, not a gap: it is a part of its own and cuts nothing
            if otype != "Air" {
                holes.push(ring);
            }
            let mut o_sets = Obj::new();
            let mut o_set = vec![
                prop("id", "text", attr(o, "id").unwrap_or("")),
                prop("openingType", "text", otype.as_str()),
                prop("Surface", "text", name.as_str()),
                prop("Area", "area", area_of_faces(&o_tri) * mm * mm),
            ];
            o_set.extend(num_prop(kid(Some(o), "U-value"), "U-value", "number", 1.0));
            o_set.extend(num_prop(kid(Some(o), "SolarHeatGainCoeff"), "Solar heat gain coefficient", "number", 1.0));
            o_sets.put("gbXML Opening", Value::Arr(o_set));
            let o_win = attr(o, "windowTypeIdRef");
            if let Some(wt) = o_win.and_then(|w| lk.window_types.get(w)).copied() {
                let wid = o_win.unwrap_or("");
                let mut w_set = vec![prop("Name", "text", name_of(wt, wid).as_str()), prop("id", "text", wid)];
                w_set.extend(num_prop(kid(Some(wt), "U-value"), "U-value", "number", 1.0));
                w_set.extend(num_prop(kid(Some(wt), "SolarHeatGainCoeff"), "Solar heat gain coefficient", "number", 1.0));
                w_set.extend(num_prop(kid(Some(wt), "Transmittance"), "Transmittance", "number", 1.0));
                w_set.push(prop("Glazing layers", "integer", kids(Some(wt), "Glaze").len()));
                o_sets.put("gbXML Window Type", Value::Arr(w_set));
            }
            let n = o_tri.len();
            opening_parts.push((part(&name_of(o, &otype), o_tri, &group, &otype, o_sets), n));
        }

        // the surface itself, with the holes its openings make; its openings are parts whether or not it has an outline
        match &outer {
            None => skip(&mut skipped, "surface with no geometry", 1),
            Some(outer) => {
                let (mut faces, dropped) = triangulate(outer, &holes);
                if dropped > 0 {
                    skip(&mut skipped, "opening not inside its surface", dropped);
                }
                if faces.is_empty() && !holes.is_empty() {
                    // the holes swallow the surface (an opening as big as its surface): the surface is drawn whole
                    faces = triangulate(outer, &[]).0;
                    filled += 1;
                }
                if faces.is_empty() {
                    skip(&mut skipped, "degenerate polygon", 1);
                } else {
                    let cid = attr(s, "constructionIdRef");
                    let c = cid.and_then(|k| lk.constructions.get(k)).copied();
                    let cname = match c {
                        Some(c) => name_of(c, cid.unwrap_or("")),
                        None => cid.unwrap_or("").to_string(),
                    };
                    let mut set = vec![
                        prop("id", "text", id.unwrap_or("")),
                        prop("surfaceType", "text", stype.as_str()),
                        prop("Space", "text", first.map(|f| space_name(f).unwrap_or_else(|| f.to_string())).unwrap_or_default().as_str()),
                        prop("Construction", "text", cname.as_str()),
                    ];
                    if let Some(rg) = rg {
                        set.push(prop("Tilt", "angle", number_of(kid(Some(rg), "Tilt")).unwrap_or(90.0)));
                        set.push(prop("Azimuth", "angle", number_of(kid(Some(rg), "Azimuth")).unwrap_or(0.0)));
                    }
                    set.push(prop("Area", "area", area_of_faces(&faces) * mm * mm));
                    if let Some(exposed) = attr(s, "exposedToSun") {
                        set.push(prop("Exposed to sun", "boolean", exposed == "true"));
                    }
                    let mut sets = Obj::new();
                    sets.put("gbXML Surface", Value::Arr(set));
                    for (k, v) in construction_sets(cid, &lk, mm).0 {
                        sets.put(&k, v);
                    }
                    let n = faces.len();
                    parts.push(part(&name, faces, &group, &stype, sets));
                    tris_total += n;
                }
            }
        }
        for (p, n) in opening_parts {
            parts.push(p);
            tris_total += n;
        }
    }

    // A file with no Surface elements: its spaces' shells are the surfaces (the older AnalyticalShell's ShellSurface, or a ClosedShell).
    if surfaces.is_empty() {
        let mut shells = 0usize;
        for space in lk.space_list.clone() {
            let sname = name_of(space, "Space");
            let shell_surfaces = every(space, "ShellSurface");
            let mut loops: Vec<(&XmlNode, String)> = Vec::new();
            if !shell_surfaces.is_empty() {
                for ss in &shell_surfaces {
                    for lp in kids(Some(ss), "PolyLoop") {
                        loops.push((lp, attr(ss, "surfaceType").unwrap_or("ShellSurface").to_string()));
                    }
                }
            } else {
                for shell in every(space, "ClosedShell") {
                    for lp in kids(Some(shell), "PolyLoop") {
                        loops.push((lp, "ShellSurface".to_string()));
                    }
                }
            }
            // a space with no shell either: its own PlanarGeometry is its floor outline
            if loops.is_empty() {
                for lp in kids(kid(Some(space), "PlanarGeometry"), "PolyLoop") {
                    loops.push((lp, "SpaceFloor".to_string()));
                }
            }
            for (lp, tag) in loops {
                let clean = loop_of(lp).and_then(clean_ring);
                let ring = match clean {
                    Some(r) => r,
                    None => {
                        skip(&mut skipped, "degenerate polygon", 1);
                        continue;
                    }
                };
                let faces = triangulate(&ring, &[]).0;
                if faces.is_empty() {
                    skip(&mut skipped, "degenerate polygon", 1);
                    continue;
                }
                shells += 1;
                bump(&mut kind_counts, &tag, 1);
                let area = area_of_faces(&faces) * mm * mm;
                let mut sets = Obj::new();
                sets.put("gbXML Surface", Value::Arr(vec![prop("surfaceType", "text", tag.as_str()), prop("Space", "text", sname.as_str()), prop("Area", "area", area)]));
                let n = faces.len();
                parts.push(part(&format!("{sname} {tag}"), faces, &sname, &tag, sets));
                tris_total += n;
            }
        }
        if shells > 0 {
            warnings.push(format!("no Surface elements: {shells} polygon(s) read from the spaces' shells or floor outlines"));
        }
        let shell_openings = every(&root, "ShellOpening").len();
        if shell_openings > 0 {
            skip(&mut skipped, "shell opening with no surface to cut", shell_openings);
        }
    }

    let by_type: Vec<String> = entries_in_js_order(&kind_counts).into_iter().map(|(k, n)| format!("{} {}", locale_en(n), k)).collect();
    warnings.push(format!(
        "read: {} Surface element(s), {} Opening(s); by type: {}",
        locale_en(surfaces.len()),
        locale_en(opening_count),
        if by_type.is_empty() { "none".to_string() } else { by_type.join(", ") }
    ));
    warnings.push(format!(
        "{buildings} building(s), {storeys} storey(s), {} space(s){}",
        lk.spaces.len(),
        if building_list.is_empty() { String::new() } else { format!(": {}", building_list.join("; ")) }
    ));
    if !undrawn.is_empty() {
        warnings.push(format!("not drawn: {}", undrawn.join(", ")));
    }
    if filled > 0 {
        warnings.push(format!("{} surface(s) filled by their openings: each drawn whole, its opening a part over it", locale_en(filled)));
    }
    warnings.push(format!("{} triangle(s) in {} part(s)", locale_en(tris_total), parts.len()));

    let mut skipped_obj = Obj::new();
    for (k, n) in &skipped {
        skipped_obj.put(k, *n);
    }
    let mut out = Obj::new()
        .set("parts", Value::Arr(parts))
        .set("skipped", skipped_obj)
        .set("frame", Obj::new().set("mm", mm).set("yUp", false))
        .set("warnings", Value::Arr(warnings.into_iter().map(Value::Str).collect()));
    if !campus_name.is_empty() {
        out = out.set("title", campus_name.as_str());
    }
    Ok(out.into())
}
