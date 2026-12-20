//! @rodeo.build/kml in Rust: the KML and KMZ readers (../src/read.ts) step for step, so they give the TypeScript's sets,
//! counts and notes to the bit, and the same messages for the files they refuse. Built to WebAssembly as ../kml.wasm.
//!
//! Operations: 0 readKml([text, name]) gives {sets, features, noGeometry, notes}; 1 parseKml([text, name]) gives the sets;
//! 2 readKmz([bytes, name]) gives the same read as 0; 3 parseKmzPlacemarks([bytes, name]) gives the sets. A refused file
//! gives {fail: message} (the message as the TypeScript throws it, as a value so every unit of it survives). A trap (the
//! stack running out on a very deep file) gives no result, and the TypeScript reads the file.

use std::collections::HashMap;

pub mod write;

use rodeo_codecs::unzip::unzip;
use rodeo_codecs::xml::{parse_xml, XmlNode};
use rodeo_format::js;
use rodeo_format::json::J;
use rodeo_format::{Obj, Value};
use rodeo_shapefile::geo::{self, GeoRecord, Geom, Pt, Props, Shapefile, Tally, records_owned, wgs84};

/// A JavaScript string's UTF-16 units.
type Units = Vec<u16>;
/// A failure: the message the TypeScript throws.
type Res<T> = Result<T, Units>;

/// The module's operations, for @rodeo.build/format's wasm.ts (the numbers are listed in this file's head).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    if op == 4 {
        return Ok(Value::Str(write_document(&input)));
    }
    let name = input.at(1);
    let result = match op {
        0 | 1 => read_kml_text(&text_of(input.at(0)), name),
        2 | 3 => read_kmz(input.at(0).as_bytes().unwrap_or(&[]), name),
        _ => return Err(format!("no operation {op}")),
    };
    Ok(match (op, result) {
        (0 | 2, Ok(r)) => read_value(&r),
        (_, Ok(r)) => Value::Arr(r.sets.iter().map(geo::shapefile_value).collect()),
        (_, Err(m)) => Obj::new().set("fail", js::string_from_utf16(&m)).into(),
    })
}

/// Operation 4, the KML writer (write.rs): [name, styles, layer names, object names, each object's layer, style and
/// triangle count, corners (Float64Array, nine numbers a triangle)], objects in the order the file places them.
fn write_document(input: &Value) -> String {
    let texts = |v: &Value| -> Vec<String> { v.as_arr().unwrap_or(&[]).iter().map(|s| s.as_str().unwrap_or("").to_string()).collect() };
    let nums = |v: &Value| -> Vec<f64> { v.nums().unwrap_or_default() };
    let name = input.at(0).as_str().unwrap_or("");
    let styles = texts(input.at(1));
    let layer_names = texts(input.at(2));
    let object_names = texts(input.at(3));
    let (obj_layer, obj_style, obj_tris) = (nums(input.at(4)), nums(input.at(5)), nums(input.at(6)));
    let corners: &[f64] = match input.at(7) {
        Value::F64s(c) => c.as_slice(),
        _ => &[],
    };
    let mut layers: Vec<write::Layer> = layer_names.iter().map(|n| write::Layer { name: n, objects: Vec::new() }).collect();
    let mut at = 0usize;
    for (o, oname) in object_names.iter().enumerate() {
        let n = obj_tris[o] as usize * 9;
        layers[obj_layer[o] as usize].objects.push(write::Object { name: oname, style: obj_style[o] as usize, triangles: &corners[at..at + n] });
        at += n;
    }
    let style_refs: Vec<&str> = styles.iter().map(|s| s.as_str()).collect();
    write::document(name, &style_refs, &layers)
}

/// The text: a string (the module is never given one with an unpaired surrogate), or its UTF-8 bytes.
fn text_of(v: &Value) -> String {
    match v.as_bytes() {
        Some(b) => String::from_utf8_lossy(b).into_owned(),
        None => v.as_str().unwrap_or("").to_string(),
    }
}

fn read_value(r: &Read) -> Value {
    Obj::new()
        .set("sets", Value::Arr(r.sets.iter().map(geo::shapefile_value).collect()))
        .set("features", r.features)
        .set("noGeometry", r.no_geometry)
        .set("notes", Value::Arr(r.notes.clone()))
        .into()
}

/// What a KML file reads to (read.ts's KmlRead).
pub struct Read {
    pub sets: Vec<Shapefile>,
    pub features: usize,
    pub no_geometry: usize,
    pub notes: Vec<Value>,
}

fn u(s: &str) -> Units {
    s.encode_utf16().collect()
}

/// The units of a string, as a JavaScript string value for a property.
fn str_value(s: &str) -> J {
    J::Str(u(s))
}

/// An element's name without its namespace prefix ("gx:Track" is "Track").
fn local(name: &str) -> &str {
    match name.find(':') {
        Some(i) => &name[i + 1..],
        None => name,
    }
}

/// The child elements of `node` with this local name.
fn kids<'a>(node: &'a XmlNode, name: &str) -> Vec<&'a XmlNode> {
    node.children.iter().filter(|c| local(&c.name) == name).collect()
}

/// The first child element with this local name.
fn kid<'a>(node: &'a XmlNode, name: &str) -> Option<&'a XmlNode> {
    node.children.iter().find(|c| local(&c.name) == name)
}

/// The text of a child element, as its raw text (empty when there is no such element: `kid(...)?.text ?? ""`).
fn kid_text<'a>(node: &'a XmlNode, name: &str) -> &'a str {
    kid(node, name).map_or("", |k| k.text.as_str())
}

/// The trimmed text of a child element, or None when there is no such element.
fn text_of_child(node: &XmlNode, name: &str) -> Option<String> {
    kid(node, name).map(|e| js::trim(&e.text).to_string())
}

/// `Number(x)` where x is a child's trimmed text or null: a missing child is null, and Number(null) is 0.
fn number_or_null(text: Option<String>) -> f64 {
    match text {
        None => 0.0,
        Some(s) => js::to_number(&s),
    }
}

/// `text.replace(/\s*,\s*/g, ",")`: each comma with the white space round it becomes one comma.
fn comma_spaces(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut skipping = false;
    for c in text.chars() {
        if c == ',' {
            while out.chars().last().is_some_and(js::is_space) {
                out.pop();
            }
            out.push(',');
            skipping = true;
        } else if skipping && js::is_space(c) {
            // white space after a comma is part of the comma
        } else {
            skipping = false;
            out.push(c);
        }
    }
    out
}

/// The positions of a coordinates text: tuples separated by white space, each longitude,latitude[,altitude]. A tuple
/// that is not two numbers is counted and skipped.
fn positions_of(text: &str, tally: &mut Tally) -> Vec<Pt> {
    let mut out = Vec::new();
    let replaced = comma_spaces(text);
    for tuple in replaced.split(js::is_space).filter(|t| !t.is_empty()) {
        let v: Vec<&str> = tuple.split(',').collect();
        let (x, y) = (js::to_number(v[0]), v.get(1).map_or(f64::NAN, |s| js::to_number(s)));
        if v.len() < 2 || v[0].is_empty() || v[1].is_empty() || !x.is_finite() || !y.is_finite() {
            tally.add("coordinate tuples that aren't two numbers, skipped", 1);
            continue;
        }
        if v.len() > 2 {
            tally.add("positions with an altitude or a third value (not used in plan)", 1);
        }
        out.push(Pt::xy(x, y));
    }
    out
}

/// A gx:coord's position: "longitude latitude [altitude]" with spaces between.
fn coord_of(text: &str, tally: &mut Tally) -> Option<Pt> {
    let v: Vec<&str> = js::trim(text).split(js::is_space).filter(|t| !t.is_empty()).collect();
    let (x, y) = (v.first().map_or(f64::NAN, |s| js::to_number(s)), v.get(1).map_or(f64::NAN, |s| js::to_number(s)));
    if v.len() < 2 || !x.is_finite() || !y.is_finite() {
        tally.add("gx:coord values that aren't two numbers, skipped", 1);
        return None;
    }
    if v.len() > 2 {
        tally.add("positions with an altitude or a third value (not used in plan)", 1);
    }
    Some(Pt::xy(x, y))
}

/// A line's parts from its positions, or none when it has fewer than two.
fn line_part(pts: Vec<Pt>, tally: &mut Tally) -> Vec<Geom> {
    if pts.len() < 2 {
        tally.add("lines with fewer than two positions, dropped", 1);
        return vec![];
    }
    vec![Geom::Line(vec![pts])]
}

/// The shape parts of one geometry element, the wrappers' members flattened.
fn geometry_parts(node: &XmlNode, tally: &mut Tally) -> Vec<Geom> {
    match local(&node.name) {
        "Point" => {
            let pts = positions_of(kid_text(node, "coordinates"), tally);
            if pts.is_empty() {
                vec![]
            } else {
                vec![Geom::Point(pts)]
            }
        }
        // a ring on its own is drawn as a line, as Google Earth draws it
        "LineString" | "LinearRing" => {
            let pts = positions_of(kid_text(node, "coordinates"), tally);
            line_part(pts, tally)
        }
        "Polygon" => {
            let outer_parent = kid(node, "outerBoundaryIs").unwrap_or(node);
            let Some(outer_ring) = kid(outer_parent, "LinearRing") else {
                tally.add("polygons with no outerBoundaryIs ring, dropped", 1);
                return vec![];
            };
            let mut rings: Vec<Vec<Pt>> = vec![positions_of(kid_text(outer_ring, "coordinates"), tally)];
            for inner in kids(node, "innerBoundaryIs") {
                for r in kids(inner, "LinearRing") {
                    rings.push(positions_of(kid_text(r, "coordinates"), tally));
                }
            }
            match geo::polygon_of(&rings, tally) {
                Some(p) => vec![Geom::Polygon(vec![p])],
                None => vec![],
            }
        }
        "Track" => {
            let mut pts = Vec::new();
            for c in kids(node, "coord") {
                if let Some(p) = coord_of(&c.text, tally) {
                    pts.push(p);
                }
            }
            line_part(pts, tally)
        }
        // the wrappers KML 2.2 and Google's own files use, their members read one by one
        "MultiGeometry" | "MultiTrack" | "MultiPoint" | "MultiLineString" | "MultiPolygon" => {
            let mut out = Vec::new();
            for m in &node.children {
                out.extend(geometry_parts(m, tally));
            }
            out
        }
        "Model" => {
            tally.add("models not read (placemarks with a model are left out)", 1);
            vec![]
        }
        _ => vec![],
    }
}

/// An attribute's value when it is there and not empty (JavaScript's truthy check on `d.attrs.name`).
fn attr_nonempty<'a>(node: &'a XmlNode, name: &str) -> Option<&'a str> {
    node.attrs.iter().find(|(k, _)| k == name).map(|(_, v)| v.as_str()).filter(|v| !v.is_empty())
}

/// A Placemark's attributes: its name, description, folder path and styleUrl, then its ExtendedData's values. The
/// object has no prototype, so a key named "__proto__" is an ordinary key.
fn attributes_of(pm: &XmlNode, folders: &[String]) -> Props {
    let mut props = Props::new();
    let opt = |v: Option<String>| v.map_or(J::Null, |s| str_value(&s));
    props.set(&u("name"), opt(text_of_child(pm, "name")));
    props.set(&u("description"), opt(text_of_child(pm, "description")));
    let folder = if folders.is_empty() { None } else { Some(folders.join(" / ")) };
    props.set(&u("folder"), opt(folder));
    props.set(&u("styleUrl"), opt(text_of_child(pm, "styleUrl")));
    for ext in kids(pm, "ExtendedData") {
        for d in kids(ext, "Data") {
            if let Some(key) = attr_nonempty(d, "name") {
                let value = text_of_child(d, "value").unwrap_or_default();
                props.set(&u(key), str_value(&value));
            }
        }
        for schema in kids(ext, "SchemaData") {
            for s in kids(schema, "SimpleData") {
                if let Some(key) = attr_nonempty(s, "name") {
                    props.set(&u(key), str_value(js::trim(&s.text)));
                }
            }
        }
    }
    props
}

/// A ground overlay's footprint on the ground: its LatLonBox (north, south, east, west, unrotated) or its LatLonQuad's
/// four corners, as a polygon. Nothing when it has neither. A rotation is counted.
fn footprint_of(node: &XmlNode, tally: &mut Tally) -> Vec<Geom> {
    if let Some(bx) = kid(node, "LatLonBox") {
        let v: Vec<f64> = ["west", "south", "east", "north"].iter().map(|n| number_or_null(text_of_child(bx, n))).collect();
        if v.iter().all(|n| n.is_finite()) {
            let (w, s, e, n) = (v[0], v[1], v[2], v[3]);
            let ring = vec![Pt::xy(w, s), Pt::xy(e, s), Pt::xy(e, n), Pt::xy(w, n), Pt::xy(w, s)];
            if number_or_null(text_of_child(bx, "rotation")) != 0.0 {
                tally.add("ground overlays with a rotation, read unrotated", 1);
            }
            return match geo::polygon_of(&[ring], tally) {
                Some(p) => vec![Geom::Polygon(vec![p])],
                None => vec![],
            };
        }
    }
    if let Some(quad) = kid(node, "LatLonQuad") {
        let pts = positions_of(kid_text(quad, "coordinates"), tally);
        if pts.len() >= 4 {
            let mut ring = pts[..4].to_vec();
            ring.push(pts[0]);
            return match geo::polygon_of(&[ring], tally) {
                Some(p) => vec![Geom::Polygon(vec![p])],
                None => vec![],
            };
        }
    }
    tally.add("ground overlays with no footprint, left out", 1);
    vec![]
}

/// The elements whose inside holds no placemarks to read, so they are not walked.
const NOT_WALKED: [&str; 8] = ["NetworkLink", "ScreenOverlay", "PhotoOverlay", "Style", "StyleMap", "Schema", "Region", "ExtendedData"];

/// Reads a KML document's text (read.ts's readKml): its placemarks under their folders, as Shapefile sets.
pub fn read_kml_text(text: &str, name: &Value) -> Res<Read> {
    let text = text.strip_prefix('\u{FEFF}').unwrap_or(text);
    let root = parse_xml(text).map_err(|e| u(&e))?;
    if local(&root.name) != "kml" {
        return Err(u(&format!("this isn't a KML file: its root element is {}", root.name)));
    }
    let mut tally = Tally::new();
    let mut records: Vec<GeoRecord> = Vec::new();
    let mut features = 0usize;
    let mut no_geometry = 0usize;
    // the elements still to walk, each with the folder names above it; the last pushed is walked first
    let mut todo: Vec<(&XmlNode, Vec<String>)> = vec![(&root, Vec::new())];
    while let Some((node, folders)) = todo.pop() {
        let l = local(&node.name);
        if l == "Placemark" || l == "GroundOverlay" {
            // a ground overlay is read as its footprint on the ground, as GDAL reads it
            features += 1;
            let parts: Vec<Geom> = if l == "GroundOverlay" {
                footprint_of(node, &mut tally)
            } else {
                let mut parts = Vec::new();
                for g in &node.children {
                    parts.extend(geometry_parts(g, &mut tally));
                }
                parts
            };
            if parts.is_empty() {
                no_geometry += 1;
            }
            let props = attributes_of(node, &folders);
            records.extend(records_owned(props, parts));
            continue;
        }
        if NOT_WALKED.contains(&l) {
            continue;
        }
        // a Folder adds its name to the path; a Document and the other containers do not
        let path = match text_of_child(node, "name") {
            Some(folder_name) if l == "Folder" && !folder_name.is_empty() => {
                let mut p = folders;
                p.push(folder_name);
                p
            }
            _ => folders,
        };
        for child in node.children.iter().rev() {
            todo.push((child, path.clone()));
        }
    }
    if no_geometry > 0 {
        // read.ts adds this once, whatever the count (its tally line reads 1)
        tally.add("placemarks with no geometry, their attributes not imported", 1);
    }
    let sets = geo::shapefile_sets(&name, &records, Some(&wgs84()));
    Ok(Read { sets, features, no_geometry, notes: tally.lines() })
}

/// The KML read from a KMZ: its doc.kml, or else the first .kml in it (read.ts's readKmz). The archive's names are
/// taken as its Map of files would give them: each once, in the order first met, with the entry given last.
pub fn read_kmz(bytes: &[u8], name: &Value) -> Res<Read> {
    let zip = unzip(bytes).map_err(|e| u(&e))?;
    let mut order: Vec<&str> = Vec::new();
    let mut last: HashMap<&str, usize> = HashMap::new();
    for (i, n) in zip.names().into_iter().enumerate() {
        if last.insert(n, i).is_none() {
            order.push(n);
        }
    }
    let names: Vec<&str> = order.into_iter().filter(|n| !n.starts_with("__MACOSX/") && !n.contains("/__MACOSX/") && !n.ends_with('/')).collect();
    let is_doc = |n: &str| {
        let lower = n.to_ascii_lowercase();
        lower == "doc.kml" || lower.ends_with("/doc.kml")
    };
    let is_kml = |n: &str| n.to_ascii_lowercase().ends_with(".kml");
    let Some(pick) = names.iter().copied().find(|n| is_doc(n)).or_else(|| names.iter().copied().find(|n| is_kml(n))) else {
        return Err(u("this KMZ has no KML file in it"));
    };
    let index = last[pick];
    let data = zip.read_at(index).map_err(|e| u(&e))?;
    // TextDecoder drops one byte order mark, and the KML reader drops one more
    let decoded = String::from_utf8_lossy(&data).into_owned();
    read_kml_text(decoded.strip_prefix('\u{FEFF}').unwrap_or(&decoded), name)
}

rodeo_format::exports!(call);
