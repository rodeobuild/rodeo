//! ../src/geo.ts in Rust: what the GeoJSON and KML readers share. Each feature's parts gathered by kind, the rings of a
//! polygon wound the way the shapefile reader winds them, the attribute table inferred from the features' values,
//! the Shapefile sets they come out as, and the Tally of what a reader met and did not read. The GeoJSON and KML
//! crates build on these, so they give the same sets as geo.ts to the bit.

use crate::jsx;
use rodeo_format::json::{self, J};
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Key, Obj, Value};
use std::collections::HashSet;

/// A vertex: x and y, and a z when the shape is a Z type and the file gives one for it (`p.z` set only then).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Pt {
    pub x: f64,
    pub y: f64,
    pub z: Option<f64>,
}

impl Pt {
    pub fn xy(x: f64, y: f64) -> Pt {
        Pt { x, y, z: None }
    }
}

/// An outline with the holes inside it.
#[derive(Clone, Debug, PartialEq)]
pub struct Polygon {
    pub outer: Vec<Pt>,
    pub holes: Vec<Vec<Pt>>,
}

/// A feature's geometry of one kind (geo.ts's ShapeGeometry, without the null).
#[derive(Clone, Debug, PartialEq)]
pub enum Geom {
    Point(Vec<Pt>),
    Line(Vec<Vec<Pt>>),
    Polygon(Vec<Polygon>),
}

impl Geom {
    /// The kind's name as the TypeScript gives it.
    pub fn kind(&self) -> &'static str {
        match self {
            Geom::Point(_) => "point",
            Geom::Line(_) => "line",
            Geom::Polygon(_) => "polygon",
        }
    }
}

/// A coordinate system (read.ts's CoordinateSystem).
#[derive(Clone, Debug, PartialEq)]
pub struct Crs {
    pub name: String,
    pub geographic: bool,
    pub metres_per_unit: f64,
    pub unit_name: String,
    pub datum: Option<String>,
    pub ellipsoid: Option<String>,
    pub epsg: Option<f64>,
}

/// Longitude and latitude in degrees on WGS 84 (geo.ts's WGS84).
pub fn wgs84() -> Crs {
    Crs { name: "WGS 84".into(), geographic: true, metres_per_unit: 1.0, unit_name: "degree".into(), datum: None, ellipsoid: None, epsg: None }
}

/// A field of the attribute table: its name (a JavaScript string), its type letter, width and decimals.
#[derive(Clone, Debug, PartialEq)]
pub struct Field {
    pub name: Value,
    pub kind: String,
    pub length: f64,
    pub decimals: f64,
}

/// A MultiPatch shape's triangles, nine numbers a face, for the feature at `feature`.
#[derive(Clone, Debug, PartialEq)]
pub struct Patch {
    pub feature: usize,
    pub faces: Vec<[f64; 9]>,
}

/// A Shapefile set (read.ts's Shapefile). `patches` and `notes` are set by the .shp reader only, so geo.ts's sets
/// leave them out of the object.
#[derive(Clone, Debug, PartialEq)]
pub struct Shapefile {
    pub name: Value,
    pub features: Vec<Option<Geom>>,
    pub fields: Vec<Field>,
    pub rows: Vec<Vec<Value>>,
    pub crs: Option<Crs>,
    pub skipped: usize,
    pub bbox: Option<[f64; 4]>,
    pub patches: Option<Vec<Patch>>,
    pub notes: Option<Vec<Value>>,
}

/// One feature's part of one kind, with the feature's attribute values (geo.ts's GeoRecord). The props are a JavaScript
/// object: its keys in Object.keys' order, and each value a JSON value.
#[derive(Clone, Debug, PartialEq)]
pub struct GeoRecord {
    pub props: Props,
    pub geom: Geom,
}

/// A JavaScript object built by setting keys: an existing key keeps its place and takes the new value. Keys are
/// UTF-16 units, as JavaScript holds them, so a key with a lone surrogate is kept as it is.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Props {
    pub entries: Vec<(Vec<u16>, J)>,
}

impl Props {
    pub fn new() -> Props {
        Props { entries: Vec::new() }
    }

    /// `props[key] = value`. A key that is "__proto__" is an own key here, as an object made with Object.create(null).
    pub fn set(&mut self, key: &[u16], value: J) {
        if let Some(slot) = self.entries.iter_mut().find(|(k, _)| k.as_slice() == key) {
            slot.1 = value;
        } else {
            self.entries.push((key.to_vec(), value));
        }
    }

    /// `Object.prototype.hasOwnProperty.call(props, key)`.
    pub fn get(&self, key: &[u16]) -> Option<&J> {
        self.entries.iter().find(|(k, _)| k.as_slice() == key).map(|(_, v)| v)
    }

    /// Object.keys(props): integer-like keys first in ascending order, the rest in the order they were set.
    pub fn keys(&self) -> Vec<Vec<u16>> {
        json::js_order(self.entries.clone()).into_iter().map(|(k, _)| k).collect()
    }
}

/// Twice the ring's signed area: negative when it runs clockwise (the shapefile reader's rule).
pub fn area2(ring: &[Pt]) -> f64 {
    let n = ring.len();
    let mut a = 0.0;
    for i in 0..n {
        let j = (i + n - 1) % n;
        a += (ring[j].x - ring[i].x) * (ring[j].y + ring[i].y);
    }
    a
}

/// What a reader met and did not read, as "what: count" lines for the import's message (geo.ts's Tally), in the order
/// each was first met.
#[derive(Clone, Debug, Default)]
pub struct Tally {
    counts: Vec<(Value, u64)>,
}

impl Tally {
    pub fn new() -> Tally {
        Tally { counts: Vec::new() }
    }

    /// `add(what, n)`.
    pub fn add(&mut self, what: impl Into<Value>, n: u64) {
        let what = what.into();
        if let Some(slot) = self.counts.iter_mut().find(|(w, _)| *w == what) {
            slot.1 += n;
        } else {
            self.counts.push((what, n));
        }
    }

    /// `lines`: `${what}: ${n.toLocaleString()}` for each.
    pub fn lines(&self) -> Vec<Value> {
        self.counts.iter().map(|(what, n)| concat(what, &format!(": {}", jsx::locale(*n)))).collect()
    }
}

/// `${a}${b}` for a JavaScript string `a`, as a Value (a Str16 stays one when its units do not pair up).
pub fn concat(a: &Value, b: &str) -> Value {
    match a {
        Value::Str16(u) => {
            let mut units = u.clone();
            units.extend(b.encode_utf16());
            js::string_from_utf16(&units)
        }
        Value::Str(s) => Value::Str(format!("{s}{b}")),
        _ => Value::Str(b.to_string()),
    }
}

/// The units of a JavaScript string Value.
pub fn units_of(v: &Value) -> Vec<u16> {
    match v {
        Value::Str16(u) => u.clone(),
        Value::Str(s) => s.encode_utf16().collect(),
        _ => Vec::new(),
    }
}

/// A polygon from its rings, the outer ring first and the holes after, as geo.ts's polygonOf makes them: the repeated
/// closing point left off, rings with fewer than three corners dropped, the outer clockwise and each hole
/// anticlockwise. None when the outer ring is unusable.
pub fn polygon_of(rings: &[Vec<Pt>], tally: &mut Tally) -> Option<Polygon> {
    let mut usable: Vec<Option<Vec<Pt>>> = Vec::new();
    for (i, r) in rings.iter().enumerate() {
        let closed = r.len() > 1 && r[0].x == r[r.len() - 1].x && r[0].y == r[r.len() - 1].y;
        let pts: &[Pt] = if closed {
            &r[..r.len() - 1]
        } else {
            if !r.is_empty() {
                tally.add("rings not closed in the file (closed by the reader)", 1);
            }
            r
        };
        if pts.len() < 3 {
            tally.add("rings with fewer than four positions, dropped", 1);
            usable.push(None);
            continue;
        }
        // an outer ring must run clockwise, a hole anticlockwise (RFC 7946 has the outer one the other way round)
        let a = area2(pts);
        let want_negative = i == 0;
        let turned = (a < 0.0) != want_negative && a != 0.0;
        usable.push(Some(if turned { pts.iter().rev().copied().collect() } else { pts.to_vec() }));
    }
    let mut it = usable.into_iter();
    let outer = match it.next() {
        Some(Some(o)) => o,
        _ => {
            tally.add("polygons without a usable outer ring, dropped", 1);
            return None;
        }
    };
    let holes = it.flatten().collect();
    Some(Polygon { outer, holes })
}

/// Each feature's parts, merged by kind: a feature with several members of one kind is one part of that kind, and a
/// feature with members of several kinds gives one record per kind.
pub fn records_of(props: &Props, parts: &[Geom]) -> Vec<GeoRecord> {
    let mut points: Vec<Pt> = Vec::new();
    let mut lines: Vec<Vec<Pt>> = Vec::new();
    let mut polygons: Vec<Polygon> = Vec::new();
    for p in parts {
        match p {
            Geom::Point(q) => points.extend_from_slice(q),
            Geom::Line(q) => lines.extend(q.iter().cloned()),
            Geom::Polygon(q) => polygons.extend(q.iter().cloned()),
        }
    }
    let mut out = Vec::new();
    if !points.is_empty() {
        out.push(GeoRecord { props: props.clone(), geom: Geom::Point(points) });
    }
    if !lines.is_empty() {
        out.push(GeoRecord { props: props.clone(), geom: Geom::Line(lines) });
    }
    if !polygons.is_empty() {
        out.push(GeoRecord { props: props.clone(), geom: Geom::Polygon(polygons) });
    }
    out
}

/// records_of taking the parts and the properties by value (for the GeoJSON and KML readers): the coordinates are
/// moved, not copied, and every record but the last takes a copy of the properties.
pub fn records_owned(props: Props, parts: Vec<Geom>) -> Vec<GeoRecord> {
    let mut points: Vec<Pt> = Vec::new();
    let mut lines: Vec<Vec<Pt>> = Vec::new();
    let mut polygons: Vec<Polygon> = Vec::new();
    for p in parts {
        match p {
            Geom::Point(q) => points.extend(q),
            Geom::Line(q) => lines.extend(q),
            Geom::Polygon(q) => polygons.extend(q),
        }
    }
    let mut geoms: Vec<Geom> = Vec::new();
    if !points.is_empty() {
        geoms.push(Geom::Point(points));
    }
    if !lines.is_empty() {
        geoms.push(Geom::Line(lines));
    }
    if !polygons.is_empty() {
        geoms.push(Geom::Polygon(polygons));
    }
    let last = geoms.len().saturating_sub(1);
    let mut props = Some(props);
    geoms
        .into_iter()
        .enumerate()
        .map(|(i, geom)| {
            let p = if i == last { props.take().unwrap_or_default() } else { props.clone().unwrap_or_default() };
            GeoRecord { props: p, geom }
        })
        .collect()
}

/// `Math.max` over a list read in a loop, as geo.ts's maxOf: -Infinity for none, a NaN never the largest.
fn max_of(values: impl Iterator<Item = f64>) -> f64 {
    let mut m = f64::NEG_INFINITY;
    for v in values {
        if v > m {
            m = v;
        }
    }
    m
}

/// The decimal places a number shows, as far as its text does.
fn decimals_of(n: f64) -> f64 {
    let s = js::num_to_string(n);
    if s.contains('e') {
        return 15.0;
    }
    match s.find('.') {
        Some(i) => js::utf16_len(&s[i + 1..]) as f64,
        None => 0.0,
    }
}

/// The text a value takes in a text field: nested objects and arrays as their JSON, numbers and booleans as String
/// gives them.
fn text_units(v: &J) -> Vec<u16> {
    match v {
        J::Str(u) => u.clone(),
        J::Num(n) => js::num_to_string(*n).encode_utf16().collect(),
        J::Bool(b) => (if *b { "true" } else { "false" }).encode_utf16().collect(),
        J::Null => "null".encode_utf16().collect(),
        J::Arr(_) | J::Obj(_) => {
            let mut out = Vec::new();
            json::stringify(v, &mut out);
            out
        }
    }
}

/// The attribute table of a set of records: the union of their keys in first-seen order, each key a number field when
/// every value that is there is a number, a logical field when every one is a boolean, and otherwise text (nested
/// values as JSON). A key nothing has a value for is text.
pub fn fields_of(records: &[&Props]) -> (Vec<Field>, Vec<Vec<Value>>) {
    let mut keys: Vec<Vec<u16>> = Vec::new();
    let mut seen: HashSet<Vec<u16>> = HashSet::new();
    for props in records {
        for k in props.keys() {
            if !seen.contains(&k) {
                seen.insert(k.clone());
                keys.push(k);
            }
        }
    }
    // a null value is the same as none here: both are null in the table
    let raw: Vec<Vec<Option<&J>>> = records
        .iter()
        .map(|props| keys.iter().map(|k| props.get(k).filter(|v| !matches!(v, J::Null))).collect())
        .collect();
    let mut fields: Vec<Field> = Vec::new();
    let mut rows: Vec<Vec<Value>> = raw.iter().map(|_| Vec::new()).collect();
    for (j, key) in keys.iter().enumerate() {
        let name = js::string_from_utf16(key);
        let values: Vec<&J> = raw.iter().filter_map(|row| row[j]).collect();
        if !values.is_empty() && values.iter().all(|v| matches!(v, J::Num(n) if n.is_finite())) {
            let nums: Vec<f64> = values.iter().map(|v| if let J::Num(n) = v { *n } else { f64::NAN }).collect();
            let integers = nums.iter().all(|n| n.trunc() == *n);
            let decimals = if integers { 0.0 } else { js::min(15.0, max_of(nums.iter().map(|n| decimals_of(*n)))) };
            let length = js::max(
                1.0,
                max_of(nums.iter().map(|n| {
                    if integers {
                        js::utf16_len(&js::num_to_string(*n)) as f64
                    } else {
                        js::utf16_len(&js::to_fixed(*n, decimals as u32)) as f64
                    }
                })),
            );
            fields.push(Field { name, kind: "N".into(), length, decimals });
            for (i, row) in raw.iter().enumerate() {
                rows[i].push(match row[j] {
                    Some(J::Num(n)) => Value::Num(*n),
                    _ => Value::Null,
                });
            }
        } else if !values.is_empty() && values.iter().all(|v| matches!(v, J::Bool(_))) {
            fields.push(Field { name, kind: "L".into(), length: 1.0, decimals: 0.0 });
            for (i, row) in raw.iter().enumerate() {
                rows[i].push(match row[j] {
                    Some(J::Bool(b)) => Value::Bool(*b),
                    _ => Value::Null,
                });
            }
        } else {
            let texts: Vec<Option<Vec<u16>>> = raw.iter().map(|row| row[j].map(text_units)).collect();
            let length = js::max(1.0, max_of(texts.iter().map(|t| t.as_ref().map_or(0, |u| u.len()) as f64)));
            fields.push(Field { name, kind: "C".into(), length, decimals: 0.0 });
            for (i, t) in texts.into_iter().enumerate() {
                rows[i].push(match t {
                    Some(u) => js::string_from_utf16(&u),
                    None => Value::Null,
                });
            }
        }
    }
    (fields, rows)
}

/// The bounds of the points a set's features hold, or None when it has none.
pub fn bounds_of(features: &[Option<Geom>]) -> Option<[f64; 4]> {
    let (mut x0, mut y0, mut x1, mut y1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    let mut grow = |p: &Pt| {
        x0 = js::min(x0, p.x);
        y0 = js::min(y0, p.y);
        x1 = js::max(x1, p.x);
        y1 = js::max(y1, p.y);
    };
    for f in features.iter().flatten() {
        match f {
            Geom::Point(points) => points.iter().for_each(&mut grow),
            Geom::Line(parts) => parts.iter().flatten().for_each(&mut grow),
            Geom::Polygon(polys) => polys.iter().flat_map(|p| p.outer.iter()).for_each(&mut grow),
        }
    }
    if x0.is_finite() {
        Some([x0, y0, x1, y1])
    } else {
        None
    }
}

/// The Shapefile sets of a file's records: one set per kind present (points, lines, polygons, in that order), named
/// `<name> points` and so on, each with the attributes of its own records.
pub fn shapefile_sets(name: &Value, records: &[GeoRecord], crs: Option<&Crs>) -> Vec<Shapefile> {
    let mut out = Vec::new();
    for (kind, word) in [("point", "points"), ("line", "lines"), ("polygon", "polygons")] {
        let mine: Vec<&GeoRecord> = records.iter().filter(|r| r.geom.kind() == kind).collect();
        if mine.is_empty() {
            continue;
        }
        let props: Vec<&Props> = mine.iter().map(|r| &r.props).collect();
        let (fields, rows) = fields_of(&props);
        let features: Vec<Option<Geom>> = mine.iter().map(|r| Some(r.geom.clone())).collect();
        let bbox = bounds_of(&features);
        out.push(Shapefile {
            name: concat(name, &format!(" {word}")),
            features,
            fields,
            rows,
            crs: crs.cloned(),
            skipped: 0,
            bbox,
            patches: None,
            notes: None,
        });
    }
    out
}

// ---- values ------------------------------------------------------------------------------------

/// A point as the TypeScript's object: x, y, and z when there is one.
pub fn pt_value(p: &Pt) -> Value {
    Obj::new().set("x", p.x).set("y", p.y).set_opt("z", p.z).into()
}

fn ring_value(ring: &[Pt]) -> Value {
    Value::Arr(ring.iter().map(pt_value).collect())
}

/// A feature's geometry as the TypeScript's `{ kind, ... }` object.
pub fn geom_value(g: &Geom) -> Value {
    match g {
        Geom::Point(points) => Obj::new().set("kind", "point").set("points", ring_value(points)).into(),
        Geom::Line(parts) => Obj::new().set("kind", "line").set("parts", Value::Arr(parts.iter().map(|p| ring_value(p)).collect())).into(),
        Geom::Polygon(polys) => Obj::new()
            .set("kind", "polygon")
            .set(
                "polygons",
                Value::Arr(
                    polys
                        .iter()
                        .map(|p| Obj::new().set("outer", ring_value(&p.outer)).set("holes", Value::Arr(p.holes.iter().map(|h| ring_value(h)).collect())).into())
                        .collect(),
                ),
            )
            .into(),
    }
}

/// A set's features in the flat form the TypeScript expands (src/compact.ts): `k` each feature's kind (0 point, 1 line,
/// 2 polygon, -1 none), `c` every vertex's x, y and z in order (NaN where a vertex has no height: a height is always a
/// finite number), and `n` the counts, in order: a point's count; a line's parts and each part's length; a polygon's
/// count, then each polygon's outer length, hole count and each hole's length. One array of each, not one per feature:
/// the module builds two typed arrays for a set, where one per feature cost the big set its speed.
pub fn features_flat(features: &[Option<Geom>]) -> Value {
    fn verts(c: &mut Vec<f64>, pts: &[Pt]) {
        for p in pts {
            c.push(p.x);
            c.push(p.y);
            c.push(p.z.unwrap_or(f64::NAN));
        }
    }
    let mut k: Vec<f64> = Vec::with_capacity(features.len());
    let mut c: Vec<f64> = Vec::new();
    let mut n: Vec<f64> = Vec::new();
    for f in features {
        let Some(g) = f else {
            k.push(-1.0);
            continue;
        };
        match g {
            Geom::Point(points) => {
                k.push(0.0);
                n.push(points.len() as f64);
                verts(&mut c, points);
            }
            Geom::Line(parts) => {
                k.push(1.0);
                n.push(parts.len() as f64);
                for p in parts {
                    n.push(p.len() as f64);
                    verts(&mut c, p);
                }
            }
            Geom::Polygon(polys) => {
                k.push(2.0);
                n.push(polys.len() as f64);
                for p in polys {
                    n.push(p.outer.len() as f64);
                    n.push(p.holes.len() as f64);
                    verts(&mut c, &p.outer);
                    for h in &p.holes {
                        n.push(h.len() as f64);
                        verts(&mut c, h);
                    }
                }
            }
        }
    }
    Obj::new().set("k", Value::Nums(k)).set("c", Value::F64s(c)).set("n", Value::Nums(n)).into()
}

/// A coordinate system as the TypeScript's object, its keys in the order they are set.
pub fn crs_value(c: &Crs) -> Value {
    Obj::new()
        .set("name", c.name.as_str())
        .set("geographic", c.geographic)
        .set("metresPerUnit", c.metres_per_unit)
        .set("unitName", c.unit_name.as_str())
        .set_opt("datum", c.datum.as_deref())
        .set_opt("ellipsoid", c.ellipsoid.as_deref())
        .set_opt("epsg", c.epsg)
        .into()
}

/// A field as the TypeScript's `{ name, type, length, decimals }`.
pub fn field_value(f: &Field) -> Value {
    Obj::new().set("name", f.name.clone()).set("type", f.kind.as_str()).set("length", f.length).set("decimals", f.decimals).into()
}

/// A Shapefile set as the TypeScript's object, its keys in the order the readers set them.
pub fn shapefile_value(s: &Shapefile) -> Value {
    let mut o = Obj::new()
        .set("name", s.name.clone())
        .set("features", features_flat(&s.features))
        .set("fields", Value::Arr(s.fields.iter().map(field_value).collect()))
        .set("rows", Value::Arr(s.rows.iter().map(|r| Value::Arr(r.clone())).collect()))
        .set("crs", s.crs.as_ref().map_or(Value::Null, crs_value))
        .set("skipped", s.skipped)
        .set(
            "bbox",
            s.bbox.map_or(Value::Null, |b| Obj::new().set("x0", b[0]).set("y0", b[1]).set("x1", b[2]).set("y1", b[3]).into()),
        );
    if let Some(patches) = &s.patches {
        let list = patches
            .iter()
            .map(|p| {
                Obj::new()
                    .set("feature", p.feature)
                    .set("faces", Value::Arr(p.faces.iter().map(|f| Value::Nums(f.to_vec())).collect()))
                    .into()
            })
            .collect();
        o.put("patches", Value::Arr(list));
    }
    if let Some(notes) = &s.notes {
        o.put("notes", Value::Arr(notes.clone()));
    }
    o.into()
}

// ---- the helpers as the module's operations (fieldsOf 7, recordsOf 8, polygonOf 9, shapefileSets 10) ----------------
// The input is what the TypeScript passes, read strictly: a vertex is `{x, y}` or `{x, y, z}` with its keys in that
// order, a geometry `{kind, points|parts|polygons}`, a polygon `{outer, holes}`, and a record's props a plain object of
// JSON values. Anything else (a key in another order, an undefined value, a typed array) is handed to the TypeScript,
// so the object the module gives is the TypeScript's to the bit.

/// The entries of an object value, in the order its keys were given; None for anything else.
fn entries_of(v: &Value) -> Option<&[(Key, Value)]> {
    match v {
        Value::Obj(kv) => Some(kv),
        _ => None,
    }
}

/// The items of a list value (an empty plain number[] crosses packed, as Nums).
fn items_of(v: &Value) -> Result<&[Value], String> {
    match v {
        Value::Arr(a) => Ok(a),
        Value::Nums(n) if n.is_empty() => Ok(&[]),
        _ => Err(to_typescript("a list")),
    }
}

/// Whether an object's keys are exactly `want`, in that order.
fn keys_are(kv: &[(Key, Value)], want: &[&str]) -> bool {
    kv.len() == want.len() && kv.iter().zip(want).all(|((k, _), w)| k.as_str() == *w)
}

/// A vertex, `{x, y}` or `{x, y, z}`, numbers only.
fn pt_of(v: &Value) -> Result<Pt, String> {
    let kv = entries_of(v).ok_or_else(|| to_typescript("a vertex"))?;
    let num = |i: usize| match &kv[i].1 {
        Value::Num(n) => Ok(*n),
        _ => Err(to_typescript("a vertex's number")),
    };
    if keys_are(kv, &["x", "y"]) {
        Ok(Pt { x: num(0)?, y: num(1)?, z: None })
    } else if keys_are(kv, &["x", "y", "z"]) {
        Ok(Pt { x: num(0)?, y: num(1)?, z: Some(num(2)?) })
    } else {
        Err(to_typescript("a vertex with other keys"))
    }
}

/// A ring: a list of vertices.
fn ring_of(v: &Value) -> Result<Vec<Pt>, String> {
    items_of(v)?.iter().map(pt_of).collect()
}

/// A polygon `{outer, holes}`.
fn polygon_in(v: &Value) -> Result<Polygon, String> {
    let kv = entries_of(v).ok_or_else(|| to_typescript("a polygon"))?;
    if !keys_are(kv, &["outer", "holes"]) {
        return Err(to_typescript("a polygon with other keys"));
    }
    let holes = items_of(&kv[1].1)?.iter().map(ring_of).collect::<Result<Vec<_>, String>>()?;
    Ok(Polygon { outer: ring_of(&kv[0].1)?, holes })
}

/// A geometry `{kind, points}`, `{kind, parts}` or `{kind, polygons}`, as read.ts makes them.
pub fn geom_of(v: &Value) -> Result<Geom, String> {
    let kv = entries_of(v).ok_or_else(|| to_typescript("a geometry"))?;
    if kv.len() != 2 || kv[0].0.as_str() != "kind" {
        return Err(to_typescript("a geometry with other keys"));
    }
    let body = &kv[1].1;
    match (kv[0].1.as_str(), kv[1].0.as_str()) {
        (Some("point"), "points") => Ok(Geom::Point(ring_of(body)?)),
        (Some("line"), "parts") => Ok(Geom::Line(items_of(body)?.iter().map(ring_of).collect::<Result<Vec<_>, String>>()?)),
        (Some("polygon"), "polygons") => Ok(Geom::Polygon(items_of(body)?.iter().map(polygon_in).collect::<Result<Vec<_>, String>>()?)),
        _ => Err(to_typescript("a geometry the module does not carry")),
    }
}

/// A value as JSON: what a text or number field of the table reads. Undefined, typed arrays and Maps are handed over.
fn json_of(v: &Value) -> Result<J, String> {
    Ok(match v {
        Value::Null => J::Null,
        Value::Bool(b) => J::Bool(*b),
        Value::Num(n) => J::Num(*n),
        Value::Str(s) => J::Str(s.encode_utf16().collect()),
        Value::Str16(u) => J::Str(u.clone()),
        Value::Arr(a) => J::Arr(a.iter().map(json_of).collect::<Result<Vec<_>, String>>()?),
        Value::Nums(n) => J::Arr(n.iter().map(|x| J::Num(*x)).collect()),
        Value::Obj(kv) => J::Obj(kv.iter().map(json_entry).collect::<Result<Vec<_>, String>>()?),
        _ => return Err(to_typescript("a value JSON does not carry")),
    })
}

fn json_entry(e: &(Key, Value)) -> Result<(Vec<u16>, J), String> {
    Ok((e.0.as_str().encode_utf16().collect(), json_of(&e.1)?))
}

/// A record's props: a plain object of JSON values, its keys in the order they were given.
fn props_of(v: &Value) -> Result<Props, String> {
    let kv = entries_of(v).ok_or_else(|| to_typescript("props"))?;
    Ok(Props { entries: kv.iter().map(json_entry).collect::<Result<Vec<_>, String>>()? })
}

/// A polygon `{ outer, holes }` as the TypeScript's object.
fn polygon_value(p: &Polygon) -> Value {
    Obj::new().set("outer", ring_value(&p.outer)).set("holes", Value::Arr(p.holes.iter().map(|h| ring_value(h)).collect())).into()
}

/// The tally's counts as `[what, n]` pairs, in the order each was first met.
fn tally_pairs(t: &Tally) -> Vec<Value> {
    t.counts.iter().map(|(what, n)| Value::Arr(vec![what.clone(), Value::Num(*n as f64)])).collect()
}

/// fieldsOf(records) as operation 7: `{ fields, rows }`, the attribute table of the records' props.
pub fn fields_op(input: &Value) -> Result<Value, String> {
    let props = items_of(input)?.iter().map(|r| props_of(r.get("props"))).collect::<Result<Vec<Props>, String>>()?;
    let refs: Vec<&Props> = props.iter().collect();
    let (fields, rows) = fields_of(&refs);
    Ok(Obj::new()
        .set("fields", Value::Arr(fields.iter().map(field_value).collect()))
        .set("rows", Value::Arr(rows.into_iter().map(Value::Arr).collect()))
        .into())
}

/// recordsOf(props, parts) as operation 8: each record `{ props, geom }`, with the props the caller gave as they came.
pub fn records_op(input: &Value) -> Result<Value, String> {
    let props = input.at(0);
    let parts = items_of(input.at(1))?.iter().map(geom_of).collect::<Result<Vec<Geom>, String>>()?;
    let records = records_of(&Props::new(), &parts);
    Ok(Value::Arr(records.iter().map(|r| Obj::new().set("props", props.clone()).set("geom", geom_value(&r.geom)).into()).collect()))
}

/// polygonOf(rings) as operation 9: `{ polygon, tally }`. The TypeScript adds the tally's counts to the Tally it was given.
pub fn polygon_op(input: &Value) -> Result<Value, String> {
    let rings = items_of(input.at(0))?.iter().map(ring_of).collect::<Result<Vec<Vec<Pt>>, String>>()?;
    let mut tally = Tally::new();
    let polygon = polygon_of(&rings, &mut tally);
    Ok(Obj::new()
        .set("polygon", polygon.as_ref().map_or(Value::Null, polygon_value))
        .set("tally", Value::Arr(tally_pairs(&tally)))
        .into())
}

/// shapefileSets(name, records, crs) as operation 10: the sets, each with its crs as it came.
pub fn sets_op(input: &Value) -> Result<Value, String> {
    let name = input.at(0);
    if !matches!(name, Value::Str(_) | Value::Str16(_)) {
        return Err(to_typescript("a name that is not text"));
    }
    let crs = input.at(2);
    if crs.is_undefined() {
        return Err(to_typescript("a crs that is undefined"));
    }
    let records = items_of(input.at(1))?
        .iter()
        .map(|r| -> Result<GeoRecord, String> { Ok(GeoRecord { props: props_of(r.get("props"))?, geom: geom_of(r.get("geom"))? }) })
        .collect::<Result<Vec<GeoRecord>, String>>()?;
    let mut out = Vec::new();
    for (kind, word) in [("point", "points"), ("line", "lines"), ("polygon", "polygons")] {
        let mine: Vec<&GeoRecord> = records.iter().filter(|r| r.geom.kind() == kind).collect();
        if mine.is_empty() {
            continue;
        }
        let props: Vec<&Props> = mine.iter().map(|r| &r.props).collect();
        let (fields, rows) = fields_of(&props);
        let features: Vec<Option<Geom>> = mine.iter().map(|r| Some(r.geom.clone())).collect();
        let bbox = match bounds_of(&features) {
            Some(b) => Obj::new().set("x0", b[0]).set("y0", b[1]).set("x1", b[2]).set("y1", b[3]).into(),
            None => Value::Null,
        };
        out.push(
            Obj::new()
                .set("name", concat(name, &format!(" {word}")))
                .set("features", Value::Arr(mine.iter().map(|r| geom_value(&r.geom)).collect()))
                .set("fields", Value::Arr(fields.iter().map(field_value).collect()))
                .set("rows", Value::Arr(rows.into_iter().map(Value::Arr).collect()))
                .set("crs", crs.clone())
                .set("skipped", 0.0)
                .set("bbox", bbox)
                .into(),
        );
    }
    Ok(Value::Arr(out))
}
