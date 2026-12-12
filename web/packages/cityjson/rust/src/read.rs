//! @rodeo.build/cityjson in Rust: the CityJSON reader (../src/read.ts) step for step, so it gives the TypeScript's
//! MeshModel and counts to the bit: the same parts in the same order, the same warnings, the same numbers. JSON is read
//! as JavaScript reads it (json.rs); the text is UTF-16 where the TypeScript's is, so an unpaired surrogate in a name or a
//! CRS comes out the same way. Where the TypeScript takes a value of the wrong type as absent, this does the same.

use rodeo_format::json::{self, js_order, J, EMPTY_OBJ};
use rodeo_citygml::jsx::{to_locale_en, to_value, txt, Text};
use rodeo_citygml::read::{class_by_normal, clean_ring, colour_named, is_building_like, newell, triangulate, unit, Ring, V3};
use rodeo_citygml::tree::{part_value_as, tree_top_as, Part, Rgb};
use rodeo_format::{js, Obj, Value};
use std::collections::HashMap;
use std::hash::{BuildHasherDefault, Hasher};

const EARTH_RADIUS: f64 = 6378137.0;

/// A fast hasher (FxHash's step) for the reader's maps: their keys come from one file, and no output depends on a map's
/// order (each keeps its insertion order beside it), so SipHash's resistance to chosen keys buys nothing here.
#[derive(Default, Clone, Copy)]
struct Fx(u64);

impl Fx {
    #[inline]
    fn add(&mut self, w: u64) {
        self.0 = (self.0.rotate_left(5) ^ w).wrapping_mul(0x517c_c1b7_2722_0a95);
    }
}

impl Hasher for Fx {
    #[inline]
    fn write(&mut self, bytes: &[u8]) {
        let mut chunks = bytes.chunks_exact(8);
        for c in &mut chunks {
            self.add(u64::from_le_bytes([c[0], c[1], c[2], c[3], c[4], c[5], c[6], c[7]]));
        }
        let rest = chunks.remainder();
        if !rest.is_empty() {
            let mut b = [0u8; 8];
            b[..rest.len()].copy_from_slice(rest);
            self.add(u64::from_le_bytes(b) ^ ((rest.len() as u64) << 59));
        }
    }
    #[inline]
    fn write_u8(&mut self, i: u8) {
        self.add(i as u64);
    }
    #[inline]
    fn write_u16(&mut self, i: u16) {
        self.add(i as u64);
    }
    #[inline]
    fn write_u32(&mut self, i: u32) {
        self.add(i as u64);
    }
    #[inline]
    fn write_u64(&mut self, i: u64) {
        self.add(i);
    }
    #[inline]
    fn write_usize(&mut self, i: usize) {
        self.add(i as u64);
    }
    #[inline]
    fn finish(&self) -> u64 {
        self.0
    }
}

type FxMap<K, V> = HashMap<K, V, BuildHasherDefault<Fx>>;

// ---- JavaScript's reads of a JSON value ----

fn lossy(t: &[u16]) -> String {
    String::from_utf16_lossy(t)
}

/// Whether a text is the ASCII string s.
fn is(t: &[u16], s: &str) -> bool {
    t.iter().copied().eq(s.encode_utf16())
}

fn a(s: &str) -> Text {
    txt(s)
}

fn tcat(parts: Vec<Text>) -> Text {
    parts.concat()
}

/// `obj[key]` for a JSON object; undefined (None) for anything that is not an object or has no such key. A null value is
/// returned as Some(Null): `??` below takes it for undefined.
fn member<'a>(j: Option<&'a J>, key: &str) -> Option<&'a J> {
    match j {
        Some(J::Obj(e)) => e.iter().find(|(k, _)| is(k, key)).map(|(_, v)| v),
        _ => None,
    }
}

/// `x ?? undefined`: a null value is undefined.
fn nn(j: Option<&J>) -> Option<&J> {
    match j {
        None | Some(J::Null) => None,
        x => x,
    }
}

/// `Array.isArray(x) ? x : []`.
fn arr(j: Option<&J>) -> &[J] {
    match j {
        Some(J::Arr(items)) => items,
        _ => &[],
    }
}

/// JavaScript truthiness of a value (undefined, null, false, 0, NaN and the empty string are false).
fn truthy(j: Option<&J>) -> bool {
    match j {
        None | Some(J::Null) | Some(J::Bool(false)) => false,
        Some(J::Num(n)) => *n != 0.0 && !n.is_nan(),
        Some(J::Str(s)) => !s.is_empty(),
        _ => true,
    }
}

/// `arr[i]` for a number index: undefined when the index is a fraction, negative or past the end.
fn at_idx<T>(items: &[T], n: f64) -> Option<&T> {
    js::index_of(n, items.len()).map(|i| &items[i])
}

/// A number at index i of a list, or NaN when it is not a number (`Number(a[i])` for the coordinates read here).
fn num_at(j: Option<&J>, i: usize) -> f64 {
    match j {
        Some(J::Arr(items)) => match items.get(i) {
            Some(J::Num(n)) => *n,
            _ => f64::NAN,
        },
        _ => f64::NAN,
    }
}

/// The value as a JavaScript `String(x)` gives it, for the plain values of a list.
fn string_of(j: &J) -> Text {
    match j {
        J::Num(n) => txt(&js::num_to_string(*n)),
        J::Str(s) => s.clone(),
        J::Bool(b) => txt(if *b { "true" } else { "false" }),
        _ => Vec::new(),
    }
}

fn join_text(parts: Vec<Text>, sep: &str) -> Text {
    let mut out: Text = Vec::new();
    for (i, p) in parts.into_iter().enumerate() {
        if i > 0 {
            out.extend(txt(sep));
        }
        out.extend(p);
    }
    out
}

/// Number.prototype.toLocaleString("en") of a count, as text.
fn loc(x: f64) -> String {
    to_locale_en(x, 3)
}

/// JavaScript's trim for a UTF-16 text: its whitespace (and line terminators, and the BOM) taken off both ends.
fn is_js_space(c: u16) -> bool {
    matches!(c, 9..=13 | 32 | 0xA0 | 0x1680 | 0x2000..=0x200A | 0x2028 | 0x2029 | 0x202F | 0x205F | 0x3000 | 0xFEFF)
}

fn trim_text(t: &[u16]) -> &[u16] {
    let start = t.iter().position(|&c| !is_js_space(c)).unwrap_or(t.len());
    let end = t.iter().rposition(|&c| !is_js_space(c)).map_or(start, |p| p + 1);
    &t[start..end.max(start)]
}

/// The lowest-order fields of a city object or geometry, looked up as the TypeScript looks them up: a key that is not
/// there is undefined, a value that is not an object has no fields.
fn city_objects_of(d: &J) -> Vec<(&[u16], &J)> {
    match member(Some(d), "CityObjects") {
        Some(J::Obj(entries)) => entries
            .iter()
            .map(|(k, v)| {
                let o: &J = if let J::Obj(_) = v { v } else { &EMPTY_OBJ };
                (k.as_slice(), o)
            })
            .collect(),
        _ => Vec::new(),
    }
}

// ---- counts keyed by names from the file: JavaScript's record, in insertion order (the output's own order is JavaScript's) ----

#[derive(Default)]
struct Rec {
    keys: Vec<String>,
    vals: Vec<f64>,
    at: FxMap<String, usize>,
}

impl Rec {
    /// `rec[key] = (rec[key] ?? 0) + n`
    fn add(&mut self, key: &str, n: f64) {
        match self.at.get(key) {
            Some(&i) => self.vals[i] += n,
            None => {
                self.at.insert(key.to_string(), self.keys.len());
                self.keys.push(key.to_string());
                self.vals.push(n);
            }
        }
    }

    /// Object.entries of the record: the array-index keys ascending, then the rest in insertion order.
    fn entries(&self) -> Vec<(String, f64)> {
        let items: Vec<(Vec<u16>, f64)> = self.keys.iter().zip(&self.vals).map(|(k, v)| (k.encode_utf16().collect(), *v)).collect();
        js_order(items).into_iter().map(|(k, v)| (lossy(&k), v)).collect()
    }

    fn to_value(&self) -> Value {
        Value::Obj(self.keys.iter().zip(&self.vals).map(|(k, v)| (k.clone().into(), Value::Num(*v))).collect())
    }
}

// ---- the reader's pieces ----

struct Info {
    cls: Text,
    own: Text,
    top: Text,
    /// the class is one whose geometry with no surface kind is classed by its normal (is_building_like, once per object)
    building: bool,
    extras: Option<Value>,
}

struct Bucket {
    name: Text,
    group: Text,
    tag: Text,
    color: Option<Rgb>,
    faces: Vec<[f64; 9]>,
    extras: Option<Value>,
}

struct Stats {
    version: Text,
    seq: bool,
    objects_by_type: Rec,
    surfaces_by_kind: Rec,
    semantic_kinds: Rec,
    vertices: usize,
    bbox: Option<[f64; 6]>,
    instances: f64,
    extensions: Vec<Text>,
    lower_lod: f64,
    textures: f64,
    triangles: f64,
}

struct Out {
    buckets: Vec<Bucket>,
    index: FxMap<Text, usize>,
    /// a colour's text in a bucket key, by its channels' bits
    colour_keys: FxMap<[u64; 3], Text>,
    /// a surface kind's text and its colour by name (colour_named), by the kind
    kinds: FxMap<Text, (String, Option<Rgb>)>,
    points: Vec<(V3, Text)>,
    lines: Vec<(Vec<f64>, Text)>,
    skipped: Rec,
    stats: Stats,
}

fn skip(out: &mut Out, kind: &str) {
    out.skipped.add(kind, 1.0);
}

/// `m.lod` read as a LoD: a number, or a string parsed as parseFloat does it; a geometry with none is -1.
fn lod_of(g: &J) -> f64 {
    let n = match member(Some(g), "lod") {
        Some(J::Num(n)) => *n,
        Some(J::Str(s)) => js::parse_float(&lossy(s)),
        _ => f64::NAN,
    };
    if n.is_finite() {
        n
    } else {
        -1.0
    }
}

/// The nesting depth of a geometry's surfaces, by its type.
fn surface_depth(ty: &str) -> Option<usize> {
    match ty {
        "MultiSurface" | "CompositeSurface" => Some(1),
        "Solid" => Some(2),
        "MultiSolid" | "CompositeSolid" => Some(3),
        _ => None,
    }
}

/// leavesOf: the leaves of a nested list at a depth, each with its value (a value that is a list is read by position,
/// one that is not holds for every leaf under it).
fn leaves_of<'a>(b: Option<&'a J>, v: Option<&'a J>, depth: usize, out: &mut Vec<(&'a J, Option<&'a J>)>) {
    let j = match b {
        Some(j @ J::Arr(_)) => j,
        _ => return,
    };
    if depth == 0 {
        out.push((j, v));
        return;
    }
    let items = arr(Some(j));
    for (i, child) in items.iter().enumerate() {
        let cv = match v {
            Some(J::Arr(va)) => va.get(i),
            other => other,
        };
        leaves_of(Some(child), cv, depth - 1, out);
    }
}

/// themeOf: the appearance's theme to use: the default when the file names one that exists, else the first theme.
fn theme_of<'a>(map: Option<&'a J>, preferred: Option<&J>) -> Option<&'a J> {
    let entries = match map {
        Some(J::Obj(e)) => e,
        _ => return None,
    };
    let idx = match preferred {
        Some(J::Str(p)) => entries.iter().position(|(k, _)| k == p).unwrap_or(0),
        _ => 0,
    };
    let (_, t) = entries.get(idx)?;
    if !matches!(t, J::Obj(_)) {
        return None;
    }
    match nn(member(Some(t), "values")) {
        Some(v) => Some(v),
        None => member(Some(t), "value"),
    }
}

/// jsonProps: a JSON value as Object Info properties ({name, kind, value}): a number, boolean or string is one property,
/// an object's keys are dotted names, a list of plain values is their text joined with ", ", and any other list is JSON.
fn json_props(v: Option<&J>, path: &[u16], out: &mut Vec<Value>) {
    let name: Text = if path.is_empty() { a("value") } else { path.to_vec() };
    let v = match v {
        None | Some(J::Null) => return,
        Some(x) => x,
    };
    match v {
        J::Arr(items) => {
            let plain = items.iter().all(|x| matches!(x, J::Num(_) | J::Str(_) | J::Bool(_)));
            let text: Text = if plain {
                join_text(items.iter().map(string_of).collect(), ", ")
            } else {
                let mut s: Vec<u16> = Vec::new();
                json::stringify(v, &mut s);
                s
            };
            out.push(prop(&name, "text", to_value(&text)));
        }
        J::Obj(entries) => {
            for (k, x) in entries {
                let child: Vec<u16> = if path.is_empty() {
                    k.clone()
                } else {
                    let mut c = path.to_vec();
                    c.push(46);
                    c.extend_from_slice(k);
                    c
                };
                json_props(Some(x), &child, out);
            }
        }
        J::Num(n) => {
            if n.is_finite() {
                out.push(prop(&name, "number", Value::Num(*n)));
            }
        }
        J::Bool(b) => out.push(prop(&name, "boolean", Value::Bool(*b))),
        J::Str(s) => out.push(prop(&name, "text", to_value(s))),
        J::Null => {}
    }
}

fn prop(name: &[u16], kind: &str, value: Value) -> Value {
    Obj::new().set("name", to_value(name)).set("kind", kind).set("value", value).into()
}

/// rootOf: the root of an object's parents chain (its own id when it has no parent in the file).
fn root_of<'a>(id: &'a [u16], objects: &FxMap<&'a [u16], &'a J>) -> &'a [u16] {
    let mut cur: &'a [u16] = id;
    for _ in 0..32 {
        let parent: Option<&'a [u16]> = match member(objects.get(cur).copied(), "parents") {
            Some(J::Arr(items)) => match items.first() {
                Some(J::Str(s)) => Some(s.as_slice()),
                _ => None,
            },
            _ => None,
        };
        match parent {
            Some(p) if objects.contains_key(p) => cur = p,
            _ => return cur,
        }
    }
    cur
}

/// nameOf: the name a city object gives itself (its attributes' name, trimmed), else its id.
fn name_of(id: &[u16], obj: &J) -> Text {
    if let Some(J::Str(n)) = member(member(Some(obj), "attributes"), "name") {
        let t = trim_text(n);
        if !t.is_empty() {
            return t.to_vec();
        }
    }
    id.to_vec()
}

/// The EPSG code a CRS names (/EPSG[:/]+(?:\d+[:/]+)?(\d{4,5})/i), if any: the first match, as the regular expression
/// finds it. The optional group is tried first, then the digits straight after the separators.
fn epsg_code(s: &str) -> Option<u32> {
    let b = s.as_bytes();
    let is_sep = |c: u8| c == b':' || c == b'/';
    for p in 0..b.len() {
        if p + 4 > b.len() || !b[p..p + 4].eq_ignore_ascii_case(b"EPSG") {
            continue;
        }
        let mut r = p + 4;
        while r < b.len() && is_sep(b[r]) {
            r += 1;
        }
        if r == p + 4 {
            continue;
        }
        let mut e = r;
        while e < b.len() && b[e].is_ascii_digit() {
            e += 1;
        }
        if e > r && e < b.len() && is_sep(b[e]) {
            let mut s2 = e;
            while s2 < b.len() && is_sep(b[s2]) {
                s2 += 1;
            }
            if let Some(v) = digits_at(b, s2) {
                return Some(v);
            }
        }
        if let Some(v) = digits_at(b, r) {
            return Some(v);
        }
    }
    None
}

/// \d{4,5} at a position: up to five digits, at least four.
fn digits_at(b: &[u8], at: usize) -> Option<u32> {
    let mut e = at;
    while e < b.len() && e - at < 5 && b[e].is_ascii_digit() {
        e += 1;
    }
    if e - at >= 4 {
        std::str::from_utf8(&b[at..e]).ok()?.parse().ok()
    } else {
        None
    }
}

/// triple: a transform's scale or translate, exactly three numbers, else the default.
fn triple(v: Option<&J>, d: [f64; 3]) -> [f64; 3] {
    match v {
        Some(J::Arr(items)) if items.len() == 3 && items.iter().all(|x| matches!(x, J::Num(_))) => {
            let n = |x: &J| if let J::Num(n) = x { *n } else { f64::NAN };
            [n(&items[0]), n(&items[1]), n(&items[2])]
        }
        _ => d,
    }
}

/// A value that is an object, else the empty object (what the TypeScript's `{}` stands for).
fn as_obj(g: &J) -> &J {
    if let J::Obj(_) = g {
        g
    } else {
        &EMPTY_OBJ
    }
}

fn join_nums(v: &[f64]) -> String {
    v.iter().map(|x| js::num_to_string(*x)).collect::<Vec<_>>().join(", ")
}

/// The file's documents: one CityJSON document, or a CityJSONSeq's header and its features (seq true).
fn documents(text: &[u16]) -> Result<(Vec<J>, bool), String> {
    let raw: Vec<&[u16]> = text.split(|&c| c == 10).collect();
    let n = raw.len();
    let lines: Vec<&[u16]> = raw
        .iter()
        .enumerate()
        .map(|(i, l)| -> &[u16] {
            if i + 1 < n && l.last() == Some(&13) {
                &l[..l.len() - 1]
            } else {
                *l
            }
        })
        .filter(|l| !trim_text(l).is_empty())
        .collect();
    if lines.len() >= 2 {
        if let (Some(h), Some(s)) = (json::parse(lines[0]), json::parse(lines[1])) {
            if matches!(member(Some(&h), "type"), Some(J::Str(t)) if is(t, "CityJSON")) && matches!(member(Some(&s), "type"), Some(J::Str(t)) if is(t, "CityJSONFeature")) {
                let mut docs: Vec<J> = vec![h];
                for l in &lines[1..] {
                    let f = json::parse(l).ok_or_else(|| "it isn't CityJSON: a CityJSONSeq line isn't JSON".to_string())?;
                    let ok = matches!(member(Some(&f), "type"), Some(J::Str(t)) if is(t, "CityJSONFeature"));
                    if !ok {
                        let ty = match member(Some(&f), "type") {
                            Some(J::Str(t)) => format!("\"{}\"", lossy(t)),
                            _ => "missing".to_string(),
                        };
                        return Err(format!("a CityJSONSeq line has type {ty}, not CityJSONFeature"));
                    }
                    docs.push(f);
                }
                return Ok((docs, true));
            }
        }
    }
    let doc = json::parse(text).ok_or_else(|| "it isn't CityJSON: its text isn't JSON".to_string())?;
    if !matches!(doc, J::Obj(_)) {
        return Err("it isn't CityJSON: the file is not a JSON object".to_string());
    }
    match member(Some(&doc), "type") {
        Some(J::Str(t)) if is(t, "CityJSON") => Ok((vec![doc], false)),
        Some(J::Str(t)) => Err(format!("it isn't CityJSON: its type is \"{}\"", lossy(t))),
        _ => Err("it isn't CityJSON: its type is missing".to_string()),
    }
}

/// Reads a CityJSON file: the mesh and the stats (see read.ts's readCityJson).
/// The model and stats; with `flat`, each part's faces as one list of numbers (part_value_as).
fn read_model(text: &[u16], flat: bool) -> Result<(Value, Value), String> {
    let (docs, seq) = documents(text)?;
    let header = &docs[0];
    let version: Text = match member(Some(header), "version") {
        Some(J::Str(s)) => s.clone(),
        _ => a("unknown"),
    };
    let mut warnings: Vec<Text> = Vec::new();
    warnings.push(if seq {
        tcat(vec![a("CityJSON "), version.clone(), a(&format!(" (CityJSONSeq, {} feature(s))", docs.len() - 1))])
    } else if is(&version, "unknown") {
        a("CityJSON (no version named)")
    } else {
        tcat(vec![a("CityJSON "), version.clone()])
    });

    // The CRS: a geographic one (EPSG 4000 to 4999, 6697 or 4979) is in degrees and converted to metres about the first vertex.
    let crs: Text = match member(member(Some(header), "metadata"), "referenceSystem") {
        Some(J::Str(s)) => s.clone(),
        _ => Vec::new(),
    };
    let epsg = epsg_code(&lossy(&crs));
    let geographic = matches!(epsg, Some(c) if (4000..5000).contains(&c) || c == 6697 || c == 4979);
    let tr = member(Some(header), "transform").filter(|t| matches!(t, J::Obj(_)));
    let scale = triple(member(tr, "scale"), [1.0, 1.0, 1.0]);
    let translate = triple(member(tr, "translate"), [0.0, 0.0, 0.0]);

    // Every vertex after the transform (the raw coordinates as CRS units), the first of them the origin of a geographic CRS.
    let mut all_raw: Vec<V3> = Vec::new();
    let mut feature_verts: Vec<Vec<V3>> = Vec::new();
    for d in &docs {
        let raw: Vec<V3> = arr(member(Some(d), "vertices"))
            .iter()
            .map(|v| {
                let v = Some(v);
                [num_at(v, 0) * scale[0] + translate[0], num_at(v, 1) * scale[1] + translate[1], num_at(v, 2) * scale[2] + translate[2]]
            })
            .collect();
        all_raw.extend_from_slice(&raw);
        feature_verts.push(raw);
    }
    let origin = all_raw.first().copied().unwrap_or([0.0, 0.0, 0.0]);
    let rad = std::f64::consts::PI / 180.0;
    let conv = |raw: V3| -> V3 {
        if !geographic {
            return raw;
        }
        let lat = raw[0];
        let lon = raw[1];
        [EARTH_RADIUS * (lon - origin[1]) * rad * js::cos(origin[0] * rad), EARTH_RADIUS * (lat - origin[0]) * rad, raw[2]]
    };

    if crs.is_empty() {
        warnings.push(a("no referenceSystem: coordinates read as metres, projected"));
    } else if geographic {
        warnings.push(tcat(vec![a("CRS "), crs.clone(), a(" is geographic (degrees): converted to metres about the first vertex, an equirectangular approximation good to a few kilometres")]));
    } else {
        warnings.push(tcat(vec![a("CRS "), crs.clone(), a(": read as easting then northing, in metres")]));
    }
    if tr.is_some() {
        warnings.push(a(&format!("transform: scale {}, translate {}", join_nums(&scale), join_nums(&translate))));
    } else {
        warnings.push(a("no transform: the vertices are read as they are"));
    }

    // The objects of every document, by id, for the parents chains (a later document's object replaces an earlier one's).
    let mut objects: FxMap<&[u16], &J> = FxMap::default();
    for d in &docs {
        for (id, o) in city_objects_of(d) {
            objects.insert(id, o);
        }
    }

    let mut out = Out {
        buckets: Vec::new(),
        index: FxMap::default(),
        colour_keys: FxMap::default(),
        kinds: FxMap::default(),
        points: Vec::new(),
        lines: Vec::new(),
        skipped: Rec::default(),
        stats: Stats {
            version: version.clone(),
            seq,
            objects_by_type: Rec::default(),
            surfaces_by_kind: Rec::default(),
            semantic_kinds: Rec::default(),
            vertices: all_raw.len(),
            bbox: None,
            instances: 0.0,
            extensions: Vec::new(),
            lower_lod: 0.0,
            textures: 0.0,
            triangles: 0.0,
        },
    };
    if !all_raw.is_empty() {
        let mut bb = [f64::INFINITY, f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY];
        for v in &all_raw {
            for k in 0..3 {
                bb[k] = js::min(bb[k], v[k]);
                bb[k + 3] = js::max(bb[k + 3], v[k]);
            }
        }
        out.stats.bbox = Some(bb);
    }

    // Every object of every document: its highest LoD's geometries, read into its group (its root's name).
    for (di, d) in docs.iter().enumerate() {
        let dv: &[V3] = &feature_verts[di];
        let gt = member(Some(d), "geometry-templates");
        let hgt = member(Some(header), "geometry-templates");
        let templates = arr(nn(member(gt, "templates")).or(member(hgt, "templates")));
        let template_verts = arr(member(nn(gt).or(hgt), "vertices-templates"));
        let materials: Vec<Rgb> = arr(member(member(Some(header), "appearance"), "materials"))
            .iter()
            .map(|m| {
                let c = arr(member(Some(m), "diffuseColor"));
                let part = |i: usize| match c.get(i) {
                    Some(J::Num(n)) => *n,
                    _ => 0.8,
                };
                Rgb { r: part(0), g: part(1), b: part(2) }
            })
            .collect();
        let default_theme = member(member(Some(header), "appearance"), "default-theme-material");

        for (id, obj) in city_objects_of(d) {
            let cls: Text = match member(Some(obj), "type") {
                Some(J::Str(s)) => s.clone(),
                _ => Vec::new(),
            };
            out.stats.objects_by_type.add(&lossy(&cls), 1.0);
            if cls.first() == Some(&(b'+' as u16)) && !out.stats.extensions.contains(&cls) {
                out.stats.extensions.push(cls.clone());
            }
            let own = name_of(id, obj);
            let root = root_of(id, &objects);
            let top = name_of(root, objects.get(root).copied().unwrap_or(obj));
            let mut props: Vec<Value> = Vec::new();
            json_props(nn(member(Some(obj), "attributes")), &[], &mut props);
            let extras: Option<Value> = if props.is_empty() {
                None
            } else {
                Some(Obj::new().set("ifc", Obj::new().set("psets", Obj::new().set("CityJSON attributes", Value::Arr(props)))).into())
            };
            let geoms: Vec<&J> = arr(member(Some(obj), "geometry")).iter().map(as_obj).collect();
            let mut top1 = if geoms.is_empty() { -1.0 } else { lod_of(geoms[0]) };
            for g in &geoms {
                top1 = js::max(top1, lod_of(g));
            }
            let building = is_building_like(&lossy(&cls));
            let info = Info { cls, own, top, building, extras };
            for g in &geoms {
                let g: &J = g;
                if lod_of(g) != top1 {
                    out.stats.lower_lod += 1.0;
                    continue;
                }
                if truthy(member(Some(g), "texture")) {
                    out.stats.textures += 1.0;
                }
                if matches!(member(Some(g), "type"), Some(J::Str(t)) if is(t, "GeometryInstance")) {
                    let tmpl_index = match member(Some(g), "template") {
                        Some(J::Num(n)) => *n,
                        _ => -1.0,
                    };
                    let tmpl_raw = at_idx(templates, tmpl_index);
                    let ref_pt: Option<V3> = match arr(member(Some(g), "boundaries")).first() {
                        Some(J::Num(n)) => at_idx(dv, *n).copied(),
                        _ => None,
                    };
                    if !truthy(tmpl_raw) || ref_pt.is_none() {
                        skip(&mut out, "geometry instance with no template or reference point");
                        continue;
                    }
                    let tmpl: &J = match tmpl_raw {
                        Some(j @ J::Obj(_)) => j,
                        _ => &EMPTY_OBJ,
                    };
                    let m: Vec<f64> = match member(Some(g), "transformationMatrix") {
                        Some(J::Arr(items)) => items.iter().map(|x| if let J::Num(n) = x { *n } else { f64::NAN }).collect(),
                        _ => Vec::new(),
                    };
                    let mm: [f64; 16] = if m.len() == 16 {
                        let mut f = [0.0; 16];
                        f.copy_from_slice(&m);
                        f
                    } else {
                        [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0]
                    };
                    let rp = ref_pt.unwrap_or([0.0; 3]);
                    let placed = |i: f64| -> Option<V3> {
                        let t = at_idx(template_verts, i)?;
                        if !truthy(Some(t)) {
                            return None;
                        }
                        let (a0, a1, a2) = (num_at(Some(t), 0), num_at(Some(t), 1), num_at(Some(t), 2));
                        let x = mm[0] * a0 + mm[1] * a1 + mm[2] * a2 + mm[3];
                        let y = mm[4] * a0 + mm[5] * a1 + mm[6] * a2 + mm[7];
                        let z = mm[8] * a0 + mm[9] * a1 + mm[10] * a2 + mm[11];
                        Some(conv([x + rp[0], y + rp[1], z + rp[2]]))
                    };
                    out.stats.instances += 1.0;
                    let tsem = member(Some(tmpl), "semantics");
                    emit(&mut out, tmpl, &placed, &info, tsem, g, &materials, default_theme);
                    continue;
                }
                let at_fn = |i: f64| -> Option<V3> { at_idx(dv, i).map(|v| conv(*v)) };
                emit(&mut out, g, &at_fn, &info, None, g, &materials, default_theme);
            }
        }
    }
    out.stats.extensions.sort();

    let Out { buckets, points, lines, skipped, stats, .. } = out;
    let parts: Vec<Part> = buckets.into_iter().map(|b| Part { name: b.name, faces: b.faces, tag: b.tag, group: b.group, color: b.color, extras: b.extras }).collect();

    // reduce((n, c) => n + c, 0): a sum from +0 (Rust's own sum of nothing is -0)
    let object_count: f64 = stats.objects_by_type.vals.iter().fold(0.0, |n, c| n + c);
    let by_type: Vec<String> = stats.objects_by_type.entries().iter().map(|(k, n)| format!("{} {}", loc(*n), k)).collect();
    let by_type = if by_type.join(", ").is_empty() { "none".to_string() } else { by_type.join(", ") };
    warnings.push(a(&format!("read: {} city object(s): {}", loc(object_count), by_type)));
    let kinds: Vec<String> = stats.surfaces_by_kind.entries().iter().map(|(k, n)| format!("{} {}", loc(*n), k)).collect();
    if !kinds.is_empty() {
        warnings.push(a(&format!("surfaces by kind: {}", kinds.join(", "))));
    }
    if stats.instances != 0.0 {
        warnings.push(a(&format!("{} geometry instance(s) placed by their transformation matrix and reference point", js::num_to_string(stats.instances))));
    }
    if !stats.extensions.is_empty() {
        let mut list: Vec<Text> = Vec::new();
        for e in &stats.extensions {
            list.push(e.clone());
        }
        warnings.push(tcat(vec![a("extensions read by their geometry, their attributes kept in Object Info: "), join_text(list, ", ")]));
    }
    if stats.lower_lod != 0.0 {
        let n = stats.lower_lod;
        warnings.push(a(&format!("{} geometr{} at a lower LoD than their object's highest not read", loc(n), if n == 1.0 { "y" } else { "ies" })));
    }
    if stats.textures != 0.0 {
        let n = stats.textures;
        warnings.push(a(&format!("{} textured geometr{} not read: the surfaces take their material colour", js::num_to_string(n), if n == 1.0 { "y" } else { "ies" })));
    }
    for (k, n) in skipped.entries() {
        warnings.push(a(&format!("{} not read: {}", loc(n), k)));
    }
    warnings.push(a(&format!("{} triangle(s) in {} part(s)", loc(stats.triangles), parts.len())));

    // Where the model lies: the extent in metres and the lower-left corner.
    let (mut min_x, mut min_y, mut max_x, mut max_y) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    for p in &parts {
        for f in &p.faces {
            let mut i = 0;
            while i + 2 < f.len() {
                min_x = js::min(min_x, f[i]);
                min_y = js::min(min_y, f[i + 1]);
                max_x = js::max(max_x, f[i]);
                max_y = js::max(max_y, f[i + 1]);
                i += 3;
            }
        }
    }
    for (pts, _) in &lines {
        let mut i = 0;
        while i + 2 < pts.len() {
            min_x = js::min(min_x, pts[i]);
            min_y = js::min(min_y, pts[i + 1]);
            max_x = js::max(max_x, pts[i]);
            max_y = js::max(max_y, pts[i + 1]);
            i += 3;
        }
    }
    for (p, _) in &points {
        min_x = js::min(min_x, p[0]);
        min_y = js::min(min_y, p[1]);
        max_x = js::max(max_x, p[0]);
        max_y = js::max(max_y, p[1]);
    }
    if min_x != f64::INFINITY {
        warnings.push(a(&format!(
            "extent {} m east by {} m north; lower-left corner at E {} m, N {} m",
            to_locale_en(max_x - min_x, 1),
            to_locale_en(max_y - min_y, 1),
            to_locale_en(min_x, 3),
            to_locale_en(min_y, 3)
        )));
        if min_x.abs() >= 10000.0 || min_y.abs() >= 10000.0 {
            warnings.push(a(&format!(
                "city coordinates are large: the file's own origin is far from zero. The reader keeps them; the import moves the model's middle to the origin (nearOrigin in mesh.ts). The lower-left corner alone would shift by E {} m and N {} m",
                to_locale_en(-min_x, 3),
                to_locale_en(-min_y, 3)
            )));
        }
    }

    let (parts_field, tree) = if lines.is_empty() && points.is_empty() {
        (Value::Arr(parts.into_iter().map(|p| part_value_as(p, flat)).collect()), None)
    } else {
        let mut top = tree_top_as(parts, flat);
        if !lines.is_empty() {
            let lv: Vec<Value> = lines.iter().map(|(pts, tag)| Obj::new().set("points", Value::Nums(pts.clone())).set("closed", false).set("tag", to_value(tag)).into()).collect();
            top = top.set("lines", Value::Arr(lv));
        }
        if !points.is_empty() {
            let pv: Vec<Value> = points.iter().map(|(p, tag)| Obj::new().set("at", Value::Nums(p.to_vec())).set("tag", to_value(tag)).into()).collect();
            top = top.set("points", Value::Arr(pv));
        }
        (Value::Arr(Vec::new()), Some(Obj::new().set("symbols", Value::Arr(Vec::new())).set("top", top)))
    };
    let mut mesh = Obj::new()
        .set("parts", parts_field)
        .set("skipped", skipped.to_value())
        .set("frame", Obj::new().set("mm", 1000.0).set("yUp", false))
        .set("warnings", Value::Arr(warnings.iter().map(|w| to_value(w)).collect()));
    if let Some(t) = tree {
        mesh = mesh.set("tree", t);
    }

    let stats_value = Obj::new()
        .set("version", to_value(&stats.version))
        .set("seq", stats.seq)
        .set("objectsByType", stats.objects_by_type.to_value())
        .set("surfacesByKind", stats.surfaces_by_kind.to_value())
        .set("semanticKinds", stats.semantic_kinds.to_value())
        .set("vertices", stats.vertices as f64)
        .set("bbox", match stats.bbox {
            Some(b) => Value::Nums(b.to_vec()),
            None => Value::Null,
        })
        .set("instances", stats.instances)
        .set("extensions", Value::Arr(stats.extensions.iter().map(|e| to_value(e)).collect()))
        .set("lowerLod", stats.lower_lod)
        .set("textures", stats.textures)
        .set("triangles", stats.triangles);
    Ok((mesh.into(), stats_value.into()))
}

/// emit: one geometry's surfaces, points or lines for an object. `at` maps a boundary index to its converted vertex;
/// `tsem` is the template's semantics (absent for a geometry that is not an instance), `material_src` the geometry
/// whose material is read.
#[allow(clippy::too_many_arguments)]
fn emit(out: &mut Out, g: &J, at: &dyn Fn(f64) -> Option<V3>, info: &Info, tsem: Option<&J>, material_src: &J, materials: &[Rgb], default_theme: Option<&J>) {
    let ty: Text = match member(Some(g), "type") {
        Some(J::Str(s)) => s.clone(),
        _ => Vec::new(),
    };
    let sem = nn(tsem).or(member(Some(g), "semantics"));
    let surfaces = arr(member(sem, "surfaces"));
    let boundaries = member(Some(g), "boundaries");
    if is(&ty, "MultiPoint") {
        for i in arr(boundaries) {
            if let J::Num(n) = i {
                if let Some(p) = at(*n) {
                    out.points.push((p, info.cls.clone()));
                }
            }
        }
        return;
    }
    if is(&ty, "MultiLineString") {
        for l in arr(boundaries) {
            let mut flat: Vec<f64> = Vec::new();
            for i in arr(Some(l)) {
                if let J::Num(n) = i {
                    if let Some(p) = at(*n) {
                        flat.extend_from_slice(&p);
                    }
                }
            }
            if flat.len() >= 6 {
                out.lines.push((flat, info.cls.clone()));
            }
        }
        return;
    }
    let depth = match surface_depth(&lossy(&ty)) {
        Some(d) => d,
        None => {
            let name = if ty.is_empty() { "missing".to_string() } else { lossy(&ty) };
            skip(out, &format!("geometry of type {name} not read"));
            return;
        }
    };
    let mut leaves: Vec<(&J, Option<&J>)> = Vec::new();
    leaves_of(boundaries, member(sem, "values"), depth, &mut leaves);
    let mat_theme = theme_of(member(Some(material_src), "material"), default_theme);
    let mut mat_leaves: Vec<(&J, Option<&J>)> = Vec::new();
    leaves_of(boundaries, mat_theme, depth, &mut mat_leaves);

    let ring_pts = |r: Option<&J>| -> Vec<V3> { arr(r).iter().filter_map(|i| if let J::Num(n) = i { at(*n) } else { None }).collect() };
    let mut key: Text = Vec::new();
    let mut normal_kind: Text;
    for (n, &(rings_j, value)) in leaves.iter().enumerate() {
        let rings = arr(Some(rings_j));
        let outer = match clean_ring(&ring_pts(rings.first())) {
            Some(o) => o,
            None => {
                skip(out, "polygon with no exterior");
                continue;
            }
        };
        let mut holes: Vec<Vec<V3>> = Vec::new();
        for r in rings.iter().skip(1) {
            if let Some(h) = clean_ring(&ring_pts(Some(r))) {
                holes.push(h);
            }
        }
        let ring = Ring { outer, holes };
        let faces = triangulate(&ring, false);
        if faces.is_empty() {
            skip(out, "degenerate polygon");
            continue;
        }
        let outer = &ring.outer;
        let sem_type: Option<&Text> = match value {
            Some(J::Num(f)) => at_idx(surfaces, *f).and_then(|s| match member(Some(s), "type") {
                Some(J::Str(t)) => Some(t),
                _ => None,
            }),
            _ => None,
        };
        let kind: &[u16] = match sem_type {
            Some(t) => t,
            None => {
                if info.building {
                    normal_kind = a(class_by_normal(unit(&newell(outer))[2]));
                    &normal_kind
                } else {
                    &info.cls
                }
            }
        };
        // the kind's text and named colour, made once per kind
        if !out.kinds.contains_key(kind) {
            let s = lossy(kind);
            let c = colour_named(&s);
            out.kinds.insert(kind.to_vec(), (s, c));
        }
        let (kind_s, named) = &out.kinds[kind];
        let mat_idx = match mat_leaves.get(n) {
            Some((_, Some(J::Num(f)))) => Some(*f),
            _ => None,
        };
        let color: Option<Rgb> = match mat_idx.and_then(|f| at_idx(materials, f)) {
            Some(c) => Some(*c),
            None => *named,
        };
        out.stats.surfaces_by_kind.add(kind_s, 1.0);
        if sem_type.is_some() {
            // the semantic kind is the kind itself
            out.stats.semantic_kinds.add(kind_s, 1.0);
        }
        out.stats.triangles += faces.len() as f64;
        // the bucket's key, as the TypeScript builds it: top, own, kind and the colour's text, which is cached per colour
        key.clear();
        key.extend_from_slice(&info.top);
        key.push(1);
        key.extend_from_slice(&info.own);
        key.push(1);
        key.extend_from_slice(kind);
        key.push(1);
        if let Some(c) = color {
            let bits = [(c.r + 0.0).to_bits(), (c.g + 0.0).to_bits(), (c.b + 0.0).to_bits()];
            let text = out.colour_keys.entry(bits).or_insert_with(|| txt(&format!("{},{},{}", js::num_to_string(c.r), js::num_to_string(c.g), js::num_to_string(c.b))));
            key.extend_from_slice(text);
        }
        match out.index.get(key.as_slice()).copied() {
            Some(i) => out.buckets[i].faces.extend(faces),
            None => {
                let mut name = info.own.clone();
                name.push(32);
                name.extend_from_slice(kind);
                out.index.insert(key.clone(), out.buckets.len());
                out.buckets.push(Bucket { name, group: info.top.clone(), tag: kind.to_vec(), color, extras: info.extras.clone(), faces });
            }
        }
    }
}

/// readCityJson: the MeshModel of a CityJSON file (the mesh alone, as parseCityJson gives it).
pub fn parse_city_json(text: &[u16]) -> Result<Value, String> {
    read_model(text, false).map(|(mesh, _)| mesh)
}

/// parse_city_json with each part's faces as one list of numbers, 9 a triangle (operation 2: the caller makes the rows).
pub fn parse_city_json_flat(text: &[u16]) -> Result<Value, String> {
    read_model(text, true).map(|(mesh, _)| mesh)
}

/// readCityJson: { mesh, stats }.
pub fn read_city_json(text: &[u16]) -> Result<Value, String> {
    let (mesh, stats) = read_model(text, false)?;
    Ok(Obj::new().set("mesh", mesh).set("stats", stats).into())
}
