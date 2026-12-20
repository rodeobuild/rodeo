//! @rodeo.build/geojson in Rust: the GeoJSON reader (../src/read.ts) step for step, so it gives the TypeScript's sets,
//! counts and notes to the bit, and the same messages for the files it refuses. Built to WebAssembly as
//! ../geojson.wasm.
//!
//! Operations: 0 readGeoJson([text, name]) gives {sets, features, noGeometry, notes}; 1 parseGeoJson([text, name]) gives
//! the sets. A file that is refused gives {fail: message} instead, the message as the TypeScript throws it (a message
//! can hold a lone surrogate, which an error string cannot, so the message travels as a value). A trap (the stack
//! running out on a very deep file) gives no result, and the TypeScript reads the file. Operation 2 readGeoJson([text])
//! gives the same reading flat (flat.rs; ../src/geojsonFlat.ts makes it read.ts's GeoJsonRead): the one index.ts routes,
//! as it is faster than read.ts where operations 0 and 1 were not. They stay as probes.

pub mod flat;
pub mod jb;

use rodeo_format::json::{self, J};
use rodeo_format::js;
use rodeo_format::{Obj, Value};
use rodeo_shapefile::geo::{self, Crs, GeoRecord, Geom, Pt, Polygon, Props, Shapefile, Tally, records_owned, units_of, wgs84};

/// A JavaScript string's UTF-16 units.
pub(crate) type Units = Vec<u16>;
/// A failure: the message the TypeScript throws.
type Res<T> = Result<T, Units>;

/// The module's operations, for @rodeo.build/format's wasm.ts (the numbers are listed in this file's head).
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    if op == 2 {
        // the text read as its UTF-8 bytes (a string the slot sends is UTF-8; one with a lone surrogate never comes)
        return match input.at(0) {
            Value::Str(s) => flat::read_flat(s.as_bytes()),
            _ => Err(rodeo_format::wasm::to_typescript("not a string")),
        };
    }
    // the text comes as a string (never with an unpaired surrogate: the slot keeps those for the TypeScript), or as its UTF-8 bytes
    let text: Units = match input.at(0).as_bytes() {
        Some(b) => String::from_utf8_lossy(b).encode_utf16().collect(),
        None => units_of(input.at(0)),
    };
    let name = input.at(1);
    match op {
        0 => Ok(match read_geojson(&text, name) {
            Ok(r) => read_value(&r),
            Err(m) => fail_value(m),
        }),
        1 => Ok(match read_geojson(&text, name) {
            Ok(r) => Value::Arr(r.sets.iter().map(geo::shapefile_value).collect()),
            Err(m) => fail_value(m),
        }),
        _ => Err(format!("no operation {op}")),
    }
}

pub(crate) fn fail_value(m: Units) -> Value {
    Obj::new().set("fail", js::string_from_utf16(&m)).into()
}

fn read_value(r: &Read) -> Value {
    Obj::new()
        .set("sets", Value::Arr(r.sets.iter().map(geo::shapefile_value).collect()))
        .set("features", r.features)
        .set("noGeometry", r.no_geometry)
        .set("notes", Value::Arr(r.notes.clone()))
        .into()
}

/// What a GeoJSON file reads to (read.ts's GeoJsonRead).
pub struct Read {
    pub sets: Vec<Shapefile>,
    pub features: usize,
    pub no_geometry: usize,
    pub notes: Vec<Value>,
}

pub(crate) fn u(s: &str) -> Units {
    s.encode_utf16().collect()
}

fn err<T>(s: &str) -> Res<T> {
    Err(u(s))
}

/// `a${b}c` for units b.
pub(crate) fn around(a: &str, b: &[u16], c: &str) -> Units {
    let mut out = u(a);
    out.extend_from_slice(b);
    out.extend(u(c));
    out
}

pub(crate) const POSITION: &str = "a GeoJSON position isn't two numbers, longitude and latitude";
pub(crate) const COORDINATES: &str = "a GeoJSON geometry's coordinates aren't an array";
pub(crate) const NOT_JSON: &str = "it isn't GeoJSON: its text isn't JSON";
pub(crate) const GEOMETRY_TYPES: [&str; 7] = ["Point", "MultiPoint", "LineString", "MultiLineString", "Polygon", "MultiPolygon", "GeometryCollection"];

/// The entries of a JSON object (a J::Obj), or None for anything else (an array, a string, null: all not objects here).
fn as_obj(j: &J) -> Option<&[(Vec<u16>, J)]> {
    match j {
        J::Obj(e) => Some(e.as_slice()),
        _ => None,
    }
}

/// A key's value in a JSON object, None when it is missing (JavaScript's undefined).
fn get<'a>(entries: &'a [(Vec<u16>, J)], key: &str) -> Option<&'a J> {
    entries.iter().find(|(kk, _)| kk.iter().copied().eq(key.encode_utf16())).map(|(_, v)| v)
}

/// Whether a value is the string `s` (a missing value is not).
fn str_is(j: Option<&J>, s: &str) -> bool {
    matches!(j, Some(J::Str(v)) if v.iter().copied().eq(s.encode_utf16()))
}

/// `String(value)` for a JSON value (a missing one is undefined): an array joins its members with commas, and
/// null and undefined members are empty.
pub(crate) fn to_str(j: Option<&J>) -> Units {
    match j {
        None => u("undefined"),
        Some(j) => to_str_j(j),
    }
}

fn to_str_j(j: &J) -> Units {
    match j {
        J::Null => u("null"),
        J::Bool(b) => u(if *b { "true" } else { "false" }),
        J::Num(n) => u(&js::num_to_string(*n)),
        J::Str(s) => s.clone(),
        J::Arr(items) => {
            let mut out = Vec::new();
            for (i, item) in items.iter().enumerate() {
                if i > 0 {
                    out.push(b',' as u16);
                }
                if !matches!(item, J::Null) {
                    out.extend(to_str_j(item));
                }
            }
            out
        }
        J::Obj(_) => u("[object Object]"),
    }
}

/// One position as a point: its first two numbers, longitude and latitude; a third is counted and not used.
fn position(v: &J, tally: &mut Tally) -> Res<Pt> {
    let J::Arr(items) = v else { return err(POSITION) };
    if items.len() < 2 {
        return err(POSITION);
    }
    let (J::Num(x), J::Num(y)) = (&items[0], &items[1]) else { return err(POSITION) };
    if !x.is_finite() || !y.is_finite() {
        return err(POSITION);
    }
    if items.len() > 2 {
        tally.add("positions with an altitude or a third value (not used in plan)", 1);
    }
    Ok(Pt::xy(*x, *y))
}

/// A list of positions in an array of them; a null member is left out and counted.
fn positions(v: &J, tally: &mut Tally) -> Res<Vec<Pt>> {
    let J::Arr(items) = v else { return err(COORDINATES) };
    let mut out = Vec::new();
    for p in items {
        if matches!(p, J::Null) {
            tally.add("null positions, left out", 1);
        } else {
            out.push(position(p, tally)?);
        }
    }
    Ok(out)
}

/// A line's positions, or None when it has fewer than two (a line cannot be drawn from one).
fn line_of(v: &J, tally: &mut Tally) -> Res<Option<Vec<Pt>>> {
    let pts = positions(v, tally)?;
    if pts.len() < 2 {
        tally.add("lines with fewer than two positions, dropped", 1);
        return Ok(None);
    }
    Ok(Some(pts))
}

/// The rings of a polygon's positions, a null ring left out (read.ts's `c.filter(r => r !== null).map(positions)`).
fn rings_of(rings: &[J], tally: &mut Tally) -> Res<Vec<Vec<Pt>>> {
    let mut out = Vec::new();
    for r in rings {
        if !matches!(r, J::Null) {
            out.push(positions(r, tally)?);
        }
    }
    Ok(out)
}

/// The shape parts of a geometry object, a GeometryCollection's members flattened, each kind's parts in order.
fn parts_of(g: &J, tally: &mut Tally) -> Res<Vec<Geom>> {
    let Some(o) = as_obj(g) else { return err("a GeoJSON geometry isn't an object") };
    static NULL: J = J::Null;
    // a missing coordinates member reads as null: every use checks for an array first, as undefined fails it too
    let c = get(o, "coordinates").unwrap_or(&NULL);
    let ty = get(o, "type");
    if str_is(ty, "Point") {
        return Ok(vec![Geom::Point(vec![position(c, tally)?])]);
    }
    if str_is(ty, "MultiPoint") {
        let pts = positions(c, tally)?;
        return Ok(if pts.is_empty() { vec![] } else { vec![Geom::Point(pts)] });
    }
    if str_is(ty, "LineString") {
        return Ok(match line_of(c, tally)? {
            Some(line) => vec![Geom::Line(vec![line])],
            None => vec![],
        });
    }
    if str_is(ty, "MultiLineString") {
        let J::Arr(lines) = c else { return err("a MultiLineString's coordinates aren't an array") };
        let mut parts = Vec::new();
        for l in lines {
            if matches!(l, J::Null) {
                continue;
            }
            if let Some(line) = line_of(l, tally)? {
                parts.push(line);
            }
        }
        return Ok(if parts.is_empty() { vec![] } else { vec![Geom::Line(parts)] });
    }
    if str_is(ty, "Polygon") {
        let J::Arr(rings) = c else { return err("a Polygon's coordinates aren't an array") };
        let rings = rings_of(rings, tally)?;
        return Ok(match geo::polygon_of(&rings, tally) {
            Some(p) => vec![Geom::Polygon(vec![p])],
            None => vec![],
        });
    }
    if str_is(ty, "MultiPolygon") {
        let J::Arr(polys) = c else { return err("a MultiPolygon's coordinates aren't an array") };
        let mut out: Vec<Polygon> = Vec::new();
        for poly in polys {
            if matches!(poly, J::Null) {
                continue;
            }
            let J::Arr(rings) = poly else { return err("a MultiPolygon's polygon isn't an array of rings") };
            let rings = rings_of(rings, tally)?;
            if let Some(p) = geo::polygon_of(&rings, tally) {
                out.push(p);
            }
        }
        return Ok(if out.is_empty() { vec![] } else { vec![Geom::Polygon(out)] });
    }
    if str_is(ty, "GeometryCollection") {
        let Some(J::Arr(members)) = get(o, "geometries") else { return err("a GeometryCollection has no geometries array") };
        let mut out = Vec::new();
        for m in members {
            if matches!(m, J::Null) {
                tally.add("null members of a GeometryCollection, left out", 1);
            } else {
                out.extend(parts_of(m, tally)?);
            }
        }
        return Ok(out);
    }
    Err(around("a GeoJSON geometry has the unknown type \"", &to_str(ty), "\""))
}

/// A geometry's parts, or none when it is null or broken: a broken one is counted and its feature left out.
fn geometry_parts(g: Option<&J>, tally: &mut Tally) -> Vec<Geom> {
    match g {
        None | Some(J::Null) => vec![],
        Some(g) => match parts_of(g, tally) {
            Ok(parts) => parts,
            Err(m) => {
                tally.add(js::string_from_utf16(&around("features with an invalid geometry, left out (", &m, ")")), 1);
                vec![]
            }
        },
    }
}

/// ASCII letters compare without case here, as the regular expressions' i flag does (a non-ASCII unit never matches).
fn ci_eq(units: &[u16], word: &str) -> bool {
    units.len() == word.len() && units.iter().zip(word.bytes()).all(|(&c, b)| c < 128 && (c as u8).eq_ignore_ascii_case(&b))
}

fn is_ws(c: u16) -> bool {
    char::from_u32(c as u32).is_some_and(js::is_space)
}

fn is_word(c: u16) -> bool {
    c < 128 && ((c as u8).is_ascii_alphanumeric() || c == b'_' as u16)
}

/// /CRS\s*:?\s*84$/i
fn is_crs84(s: &[u16]) -> bool {
    if s.len() < 2 || s[s.len() - 2] != b'8' as u16 || s[s.len() - 1] != b'4' as u16 {
        return false;
    }
    let mut t = trim_end(&s[..s.len() - 2]);
    if let Some((last, rest)) = t.split_last() {
        if *last == b':' as u16 {
            t = trim_end(rest);
        }
    }
    t.len() >= 3 && ci_eq(&t[t.len() - 3..], "CRS")
}

fn trim_end(s: &[u16]) -> &[u16] {
    let mut end = s.len();
    while end > 0 && is_ws(s[end - 1]) {
        end -= 1;
    }
    &s[..end]
}

/// /EPSG\W+(\d+)\s*$/i: the digits of the first match, as text.
fn epsg_code(s: &[u16]) -> Option<String> {
    for i in 0..s.len() {
        if i + 4 > s.len() || !ci_eq(&s[i..i + 4], "EPSG") {
            continue;
        }
        let mut k = i + 4;
        let w0 = k;
        while k < s.len() && !is_word(s[k]) {
            k += 1;
        }
        if k == w0 {
            continue;
        }
        let d0 = k;
        while k < s.len() && (b'0' as u16..=b'9' as u16).contains(&s[k]) {
            k += 1;
        }
        if k == d0 {
            continue;
        }
        if s[k..].iter().all(|&c| is_ws(c)) {
            return Some(String::from_utf16_lossy(&s[d0..k]));
        }
    }
    None
}

const GEOGRAPHIC_SYSTEMS: [(&str, &str); 3] = [("4326", "WGS 84"), ("4269", "NAD83"), ("4258", "ETRS89")];
const METRE_SYSTEMS: [(&str, &str); 11] = [
    ("3857", "WGS 84 / Pseudo-Mercator"),
    ("900913", "WGS 84 / Pseudo-Mercator"),
    ("3395", "WGS 84 / World Mercator"),
    ("27700", "OSGB 1936 / British National Grid"),
    ("2154", "RGF93 v1 / Lambert-93"),
    ("3035", "ETRS89-extended / LAEA Europe"),
    ("28992", "Amersfoort / RD New"),
    ("2056", "CH1903+ / LV95"),
    ("2193", "NZGD2000 / New Zealand Transverse Mercator 2000"),
    ("3413", "WGS 84 / NSIDC Sea Ice Polar Stereographic North"),
    ("3031", "WGS 84 / Antarctic Polar Stereographic"),
];

fn geographic(name: &str) -> Crs {
    Crs { name: name.into(), geographic: true, metres_per_unit: 1.0, unit_name: "degree".into(), datum: None, ellipsoid: None, epsg: None }
}

fn metre(name: &str) -> Crs {
    Crs { name: name.into(), geographic: false, metres_per_unit: 1.0, unit_name: "metre".into(), datum: None, ellipsoid: None, epsg: None }
}

/// The coordinate system a 2008 `crs` member names (read.ts's crsOf): None when it is a link or not known.
fn crs_of(c: &J, tally: &mut Tally) -> Res<Option<Crs>> {
    if matches!(c, J::Null) {
        return Ok(Some(wgs84()));
    }
    let Some(o) = as_obj(c) else { return err("a GeoJSON crs member isn't an object") };
    if str_is(get(o, "type"), "link") {
        tally.add("linked coordinate systems (the link is not followed; units asked on import)", 1);
        return Ok(None);
    }
    let name: Units = match get(o, "properties") {
        Some(J::Obj(props)) => match get(props, "name") {
            Some(J::Str(s)) => s.clone(),
            _ => Vec::new(),
        },
        _ => Vec::new(),
    };
    Ok(crs_named(name, tally))
}

/// The coordinate system a 2008 crs member's name names (the rest of read.ts's crsOf), counting a name not known.
pub(crate) fn crs_named(name: Units, tally: &mut Tally) -> Option<Crs> {
    if is_crs84(&name) {
        return Some(wgs84());
    }
    if let Some(code) = epsg_code(&name) {
        if let Some((_, n)) = GEOGRAPHIC_SYSTEMS.iter().find(|(c, _)| *c == code) {
            return Some(geographic(n));
        }
        if let Some((_, n)) = METRE_SYSTEMS.iter().find(|(c, _)| *c == code) {
            return Some(metre(n));
        }
        let n: f64 = code.parse().unwrap_or(f64::NAN);
        if (32601.0..=32660.0).contains(&n) || (32701.0..=32760.0).contains(&n) {
            let hemisphere = if n < 32700.0 { "N" } else { "S" };
            let zone = (n % 100.0) as u64;
            return Some(metre(&format!("WGS 84 / UTM zone {zone}{hemisphere}")));
        }
        if (26901.0..=26923.0).contains(&n) {
            return Some(metre(&format!("NAD83 / UTM zone {}N", n as u64 - 26900)));
        }
        if (25828.0..=25838.0).contains(&n) {
            return Some(metre(&format!("ETRS89 / UTM zone {}N", n as u64 - 25800)));
        }
    }
    let shown = if name.is_empty() { u("unnamed") } else { name };
    tally.add(js::string_from_utf16(&around("coordinate systems not known (", &shown, "; units asked on import)")), 1);
    None
}

/// One Feature: its geometry's records with its properties, and an id kept as a field. A null or broken geometry gives none.
fn feature_records(f: &J, tally: &mut Tally) -> Res<Vec<GeoRecord>> {
    let Some(o) = as_obj(f) else { return err("a feature in a GeoJSON file isn't an object") };
    let ty = get(o, "type");
    if !str_is(ty, "Feature") {
        return Err(around("a GeoJSON feature has the type \"", &to_str(ty), "\" instead of \"Feature\""));
    }
    // Object.assign(props, properties): the keys in the order the object has them (Props puts integer keys first when
    // it lists them, as Object.keys does)
    let mut props = Props::new();
    if let Some(p) = get(o, "properties") {
        if !matches!(p, J::Null) {
            let Some(entries) = as_obj(p) else { return err("a feature's properties aren't an object") };
            for (k, v) in entries {
                props.set(k, v.clone());
            }
        }
    }
    const ID: [u16; 2] = [b'i' as u16, b'd' as u16];
    if let Some(id) = get(o, "id") {
        if !matches!(id, J::Null) && props.get(&ID).is_none() {
            props.set(&ID, id.clone());
        }
    }
    let parts = geometry_parts(get(o, "geometry"), tally);
    Ok(records_owned(props, parts))
}

/// The text as its JSON documents: one document, or one per record (text sequences and newline-delimited files).
fn documents(text: &[u16]) -> Res<Vec<J>> {
    if let Some(j) = json::parse(text) {
        return Ok(vec![j]);
    }
    let mut out = Vec::new();
    for piece in text.split(|&c| c == 0x1e || c == 0x0a) {
        let trimmed = trim(piece);
        if trimmed.is_empty() {
            continue;
        }
        match json::parse(trimmed) {
            Some(j) => out.push(j),
            None => return err(NOT_JSON),
        }
    }
    if out.is_empty() {
        return err(NOT_JSON);
    }
    Ok(out)
}

/// JavaScript's String.prototype.trim on units.
fn trim(s: &[u16]) -> &[u16] {
    let start = s.iter().position(|&c| !is_ws(c)).unwrap_or(s.len());
    let end = trim_end(s).len();
    if start >= end { &s[0..0] } else { &s[start..end] }
}

/// Reads a GeoJSON file's text (read.ts's readGeoJson).
pub fn read_geojson(text: &[u16], name: &Value) -> Res<Read> {
    let text = if text.first() == Some(&0xFEFF) { &text[1..] } else { text };
    let mut tally = Tally::new();
    let docs = documents(text)?;
    let mut records: Vec<GeoRecord> = Vec::new();
    let mut features = 0usize;
    let mut no_geometry = 0usize;
    // None: no crs member seen yet (undefined); Some(None): a crs that is not known
    let mut crs: Option<Option<Crs>> = None;
    for d in &docs {
        let Some(o) = as_obj(d) else { return err("it isn't GeoJSON: a record isn't a JSON object") };
        let ty = get(o, "type");
        if str_is(ty, "Topology") {
            return err("this is a TopoJSON file, which Rodeo doesn't read yet: export it to GeoJSON first");
        }
        if crs.is_none() {
            if let Some(c) = get(o, "crs") {
                crs = Some(crs_of(c, &mut tally)?);
            }
        }
        if str_is(ty, "FeatureCollection") {
            let Some(J::Arr(list)) = get(o, "features") else { return err("a FeatureCollection has no features array") };
            for f in list {
                features += 1;
                let got = feature_records(f, &mut tally)?;
                if got.is_empty() {
                    no_geometry += 1;
                }
                records.extend(got);
            }
        } else if str_is(ty, "Feature") {
            features += 1;
            let got = feature_records(d, &mut tally)?;
            if got.is_empty() {
                no_geometry += 1;
            }
            records.extend(got);
        } else if matches!(ty, Some(J::Str(t)) if GEOMETRY_TYPES.iter().any(|g| t.iter().copied().eq(g.encode_utf16()))) {
            // a bare geometry, as a feature with no properties
            features += 1;
            let parts = geometry_parts(Some(d), &mut tally);
            let got = records_owned(Props::new(), parts);
            if got.is_empty() {
                no_geometry += 1;
            }
            records.extend(got);
        } else {
            let msg = match ty {
                Some(J::Str(t)) => around("it isn't GeoJSON: the object's type is \"", t, "\""),
                _ => u("it isn't GeoJSON: the object's type is missing"),
            };
            return Err(msg);
        }
    }
    let used: Option<Crs> = match crs {
        None => Some(wgs84()),
        Some(c) => c,
    };
    let sets = geo::shapefile_sets(name, &records, used.as_ref());
    // a longitude and latitude system with numbers past its range is a projected file under the wrong name
    if used.as_ref().is_some_and(|c| c.geographic)
        && sets.iter().any(|s| s.bbox.is_some_and(|b| b[0].abs() > 180.0 || b[2].abs() > 180.0 || b[1].abs() > 90.0 || b[3].abs() > 90.0))
    {
        tally.add("positions outside the longitude and latitude ranges (check the file's coordinate system)", 1);
    }
    if no_geometry > 0 {
        tally.add("features with no usable geometry, their attributes not imported", no_geometry as u64);
    }
    Ok(Read { sets, features, no_geometry, notes: tally.lines() })
}

rodeo_format::exports!(call);
