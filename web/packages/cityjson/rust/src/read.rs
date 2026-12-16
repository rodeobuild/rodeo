//! @rodeo.build/cityjson in Rust: the CityJSON reader (../src/read.ts) step for step, so it gives the TypeScript's
//! MeshModel and counts to the bit: the same parts in the same order, the same warnings, the same numbers. JSON is read
//! as JavaScript reads it (jtree.rs, json.rs's reading in flat lists). The text is read as its UTF-8 bytes; a name, a CRS or
//! a kind is widened to UTF-16 only where a result keeps it, so an unpaired surrogate in one comes out the same way. Where the TypeScript takes a value of the wrong type as absent, this does the same.

use crate::jtree::{empty_obj, from_units, to_units, trim_bytes, Doc, Items, Root, J, V};
use std::borrow::Cow;
use rodeo_format::json::{self, js_order};
use rodeo_citygml::jsx::{to_locale_en, to_value, txt, Text};
use rodeo_citygml::read::{class_by_normal, clean_ring, colour_named, is_building_like, newell, triangulate, unit, Ring, V3};
use rodeo_citygml::tree::{part_value_as, tree_top_as, Part, Rgb};
use rodeo_format::{js, Obj, Value};
use std::collections::HashMap;
use std::hash::{BuildHasherDefault, Hasher};
use std::rc::Rc;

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
    /// The multiply leaves its low bits depending on the input's low bits alone, and a table indexes by them: a key of
    /// a few bytes (a city object's id) gave long probes until the state is rotated (rustc-hash's own finish).
    fn finish(&self) -> u64 {
        self.0.rotate_left(26)
    }
}

type FxMap<K, V> = HashMap<K, V, BuildHasherDefault<Fx>>;

// ---- JavaScript's reads of a JSON value ----

/// A kept text (UTF-16) as a lossy Rust string.
fn lossy_u(t: &[u16]) -> String {
    String::from_utf16_lossy(t)
}

/// A file's text (WTF-8) as a lossy Rust string: the text itself when it is UTF-8 (no copy), else the units it stands
/// for, lossily (a lone surrogate is U+FFFD, as String::from_utf16_lossy gives it).
fn lossy(t: &[u8]) -> Cow<'_, str> {
    match std::str::from_utf8(t) {
        Ok(s) => Cow::Borrowed(s),
        Err(_) => Cow::Owned(String::from_utf16_lossy(&to_units(t))),
    }
}

/// Whether a file's text is the ASCII string s (its bytes are its units, since s is ASCII).
fn is(t: &[u8], s: &str) -> bool {
    t == s.as_bytes()
}

/// Whether a kept text (UTF-16) is the ASCII string s.
fn is_u(t: &[u16], s: &str) -> bool {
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
fn member<'a>(j: Option<J<'a>>, key: &str) -> Option<J<'a>> {
    j.and_then(J::ents).and_then(|e| e.member(key))
}

/// `x ?? undefined`: a null value is undefined.
fn nn(j: Option<J>) -> Option<J> {
    j.filter(|x| !x.is_null())
}

/// `Array.isArray(x) ? x : []`.
fn arr(j: Option<J>) -> Items {
    j.and_then(J::items).unwrap_or_else(Items::none)
}

/// The string a value is, if it is one.
fn text_of(j: Option<J<'_>>) -> Option<&[u8]> {
    j.and_then(J::str)
}

/// The string a value is, as a kept text (UTF-16).
fn text_units(j: Option<J<'_>>) -> Option<Text> {
    text_of(j).map(to_units)
}

/// JavaScript truthiness of a value (undefined, null, false, 0, NaN and the empty string are false).
fn truthy(j: Option<J>) -> bool {
    match j.map(J::v) {
        None | Some(V::Null) | Some(V::Bool(false)) => false,
        Some(V::Num(n)) => n != 0.0 && !n.is_nan(),
        Some(V::Str(s)) => !s.is_empty(),
        _ => true,
    }
}

/// `items[i]` for a number index: undefined when the index is a fraction, negative or past the end.
fn item_at(items: Items, n: f64) -> Option<J> {
    js::index_of(n, items.len()).and_then(|i| items.get(i))
}

/// `arr[i]` for a number index: undefined when the index is a fraction, negative or past the end.
fn at_idx<T>(items: &[T], n: f64) -> Option<&T> {
    js::index_of(n, items.len()).map(|i| &items[i])
}

/// A number at index i of a list, or NaN when it is not a number (`Number(a[i])` for the coordinates read here).
fn num_at(j: Option<J>, i: usize) -> f64 {
    j.and_then(J::items).and_then(|a| a.get(i)).and_then(J::num).unwrap_or(f64::NAN)
}

/// The value as a JavaScript `String(x)` gives it, for the plain values of a list.
fn string_of(j: J) -> Text {
    match j.v() {
        V::Num(n) => txt(&js::num_to_string(n)),
        V::Str(s) => to_units(s),
        V::Bool(b) => txt(if b { "true" } else { "false" }),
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

/// The lowest-order fields of a city object or geometry, looked up as the TypeScript looks them up: a key that is not
/// there is undefined, a value that is not an object has no fields.
fn city_objects_of(d: J<'_>) -> Vec<(&[u8], J<'_>)> {
    match member(Some(d), "CityObjects").and_then(J::ents) {
        Some(entries) => entries.iter().map(|(k, v)| (k, if v.is_obj() { v } else { empty_obj() })).collect(),
        None => Vec::new(),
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

    /// The key's slot (made with 0 where it is new), so a count added per face skips the key's hash: `vals[slot] += n`.
    fn slot(&mut self, key: &str) -> usize {
        match self.at.get(key) {
            Some(&i) => i,
            None => {
                self.at.insert(key.to_string(), self.keys.len());
                self.keys.push(key.to_string());
                self.vals.push(0.0);
                self.keys.len() - 1
            }
        }
    }

    /// Object.entries of the record: the array-index keys ascending, then the rest in insertion order.
    fn entries(&self) -> Vec<(String, f64)> {
        let items: Vec<(Vec<u16>, f64)> = self.keys.iter().zip(&self.vals).map(|(k, v)| (k.encode_utf16().collect(), *v)).collect();
        js_order(items).into_iter().map(|(k, v)| (lossy_u(&k), v)).collect()
    }

    fn to_value(&self) -> Value {
        Value::Obj(self.keys.iter().zip(&self.vals).map(|(k, v)| (k.clone().into(), Value::Num(*v))).collect())
    }
}

// ---- the reader's pieces ----

struct Info<'a> {
    /// the class, as the file's text
    cls_b: &'a [u8],
    own_t: Text,
    top_t: Text,
    /// the class is one whose geometry with no surface kind is classed by its normal (is_building_like, once per object)
    building: bool,
    /// shared by the object's buckets; each part takes its own copy as it is made, the last without a copy
    extras: Option<Rc<Value>>,
    /// in the flat model (Mode::Flat), the object's properties' index in Out.props instead, NONE when it has none
    props_at: u32,
    /// its buckets' list in Out.groups (with Out.simple)
    group: usize,
}

/// No index (an object with no properties, a part with no colour).
const NONE: u32 = u32::MAX;

/// What read_model answers: every part as an object (operations 0 and 1), each part's faces as one list of numbers
/// (operation 2), or the whole model as flat lists (operation 3, flat_model).
#[derive(Clone, Copy, PartialEq)]
enum Mode {
    Values,
    FlatFaces,
    Flat,
    /// Flat, with the stats too (operation 4): read.ts's readCityJson
    FlatStats,
}

struct Bucket {
    name: Text,
    group: Text,
    tag: Text,
    color: Option<Rgb>,
    /// the triangles' corners, nine numbers a triangle
    xyz: Vec<f64>,
    extras: Option<Rc<Value>>,
    props_at: u32,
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
    index: FxMap<Vec<u8>, usize>,
    /// a colour's text in a bucket key and its number (one per text), by its channels' bits
    colour_keys: FxMap<[u64; 3], (Vec<u8>, u32)>,
    colour_ids: FxMap<Vec<u8>, u32>,
    /// whether no text of the file holds U+0001, the bucket key's separator (no string has the escape "\u0001"): then two
    /// keys are the same exactly when their object's top and own names, kind and colour are, and a bucket is found by
    /// its object's group (groups) and in it by kind and colour, with no key text made or hashed per surface
    simple: bool,
    /// the buckets of each top and own name, as (kind, colour, bucket), by Info.group
    groups: Vec<Vec<(usize, u32, usize)>>,
    group_index: FxMap<Text, usize>,
    /// a surface kind's text, its colour by name (colour_named), its slot in surfaces_by_kind and (once it is one) in
    /// semantic_kinds, by the kind
    kinds: FxMap<Vec<u8>, usize>,
    kind_list: Vec<Kind>,
    /// the last kinds found, by where their text lies (a semantic surface's type is one text for all its surfaces)
    kind_seen: Vec<(*const u8, usize, usize)>,
    points: Vec<(V3, Text)>,
    lines: Vec<(Vec<f64>, Text)>,
    skipped: Rec,
    stats: Stats,
    /// each object's properties, in the flat model (Info.props_at)
    props: Vec<Vec<Prop>>,
}

struct Kind {
    named: Option<Rgb>,
    surfaces: usize,
    semantic: Option<usize>,
}

fn skip(out: &mut Out, kind: &str) {
    out.skipped.add(kind, 1.0);
}

/// `m.lod` read as a LoD: a number, or a string parsed as parseFloat does it; a geometry with none is -1.
fn lod_of(g: J) -> f64 {
    let n = match member(Some(g), "lod").map(J::v) {
        Some(V::Num(n)) => n,
        Some(V::Str(s)) => js::parse_float(&lossy(s)),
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
fn leaves_of<'a>(b: Option<J<'a>>, v: Option<J<'a>>, depth: usize, out: &mut Vec<(J<'a>, Option<J<'a>>)>) {
    let j = match b {
        Some(j) if j.is_arr() => j,
        _ => return,
    };
    if depth == 0 {
        out.push((j, v));
        return;
    }
    let va = v.and_then(J::items);
    for (i, child) in arr(Some(j)).iter().enumerate() {
        let cv = match va {
            Some(va) => va.get(i),
            None => v,
        };
        leaves_of(Some(child), cv, depth - 1, out);
    }
}

/// themeOf: the appearance's theme to use: the default when the file names one that exists, else the first theme.
fn theme_of<'a>(map: Option<J<'a>>, preferred: Option<J>) -> Option<J<'a>> {
    let entries = map.and_then(J::ents)?;
    let idx = match text_of(preferred) {
        Some(p) => entries.iter().position(|(k, _)| k == p).unwrap_or(0),
        None => 0,
    };
    let (_, t) = entries.get(idx)?;
    if !t.is_obj() {
        return None;
    }
    match nn(member(Some(t), "values")) {
        Some(v) => Some(v),
        None => member(Some(t), "value"),
    }
}

/// jsonProps: a JSON value as Object Info properties ({name, kind, value}): a number, boolean or string is one property,
/// an object's keys are dotted names, a list of plain values is their text joined with ", ", and any other list is JSON.
/// One Object Info property of a city object's attributes (jsonProps' { name, kind, value }).
struct Prop {
    name: Text,
    value: PropValue,
}

enum PropValue {
    Text(Text),
    Number(f64),
    Boolean(bool),
}

fn json_props(v: Option<J>, path: &[u16], out: &mut Vec<Prop>) {
    let v = match v {
        Some(x) if !x.is_null() => x,
        _ => return,
    };
    let name = || -> Text { if path.is_empty() { a("value") } else { path.to_vec() } };
    match v.v() {
        V::Arr(items) => {
            let plain = items.iter().all(|x| matches!(x.v(), V::Num(_) | V::Str(_) | V::Bool(_)));
            let text: Text = if plain {
                join_text(items.iter().map(string_of).collect(), ", ")
            } else {
                let mut s: Vec<u16> = Vec::new();
                json::stringify(&v.to_json(), &mut s);
                s
            };
            out.push(Prop { name: name(), value: PropValue::Text(text) });
        }
        V::Obj(entries) => {
            for (k, x) in entries.iter() {
                let child: Vec<u16> = if path.is_empty() {
                    to_units(k)
                } else {
                    let mut c = path.to_vec();
                    c.push(46);
                    c.extend(to_units(k));
                    c
                };
                json_props(Some(x), &child, out);
            }
        }
        V::Num(n) => {
            if n.is_finite() {
                out.push(Prop { name: name(), value: PropValue::Number(n) });
            }
        }
        V::Bool(b) => out.push(Prop { name: name(), value: PropValue::Boolean(b) }),
        V::Str(s) => out.push(Prop { name: name(), value: PropValue::Text(to_units(s)) }),
        V::Null => {}
    }
}

/// A property as its { name, kind, value } object.
fn prop_value(p: &Prop) -> Value {
    let (kind, value) = match &p.value {
        PropValue::Text(t) => ("text", to_value(t)),
        PropValue::Number(n) => ("number", Value::Num(*n)),
        PropValue::Boolean(b) => ("boolean", Value::Bool(*b)),
    };
    Obj::new().set("name", to_value(&p.name)).set("kind", kind).set("value", value).into()
}

/// rootOf: the root of an object's parents chain (its own id when it has no parent in the file).
fn root_of<'a>(id: &'a [u8], objects: &FxMap<&'a [u8], J<'a>>) -> &'a [u8] {
    let mut cur: &'a [u8] = id;
    for _ in 0..32 {
        let parent: Option<&'a [u8]> = text_of(member(objects.get(cur).copied(), "parents").and_then(J::items).and_then(|a| a.first()));
        match parent {
            Some(p) if objects.contains_key(p) => cur = p,
            _ => return cur,
        }
    }
    cur
}

/// nameOf: the name a city object gives itself (its attributes' name, trimmed), else its id.
fn name_of(id: &[u8], obj: J) -> Text {
    if let Some(n) = text_of(member(member(Some(obj), "attributes"), "name")) {
        let t = trim_bytes(n);
        if !t.is_empty() {
            return to_units(t);
        }
    }
    to_units(id)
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
fn triple(v: Option<J>, d: [f64; 3]) -> [f64; 3] {
    match v.and_then(J::items) {
        Some(items) if items.len() == 3 && items.iter().all(|x| x.num().is_some()) => {
            let n = |i: usize| items.get(i).and_then(J::num).unwrap_or(f64::NAN);
            [n(0), n(1), n(2)]
        }
        _ => d,
    }
}

/// A value that is an object, else the empty object (what the TypeScript's `{}` stands for).
fn as_obj(g: J) -> J {
    if g.is_obj() {
        g
    } else {
        empty_obj()
    }
}

fn join_nums(v: &[f64]) -> String {
    v.iter().map(|x| js::num_to_string(*x)).collect::<Vec<_>>().join(", ")
}

/// The file's documents: one CityJSON document, or a CityJSONSeq's header and its features (seq true), each a value of
/// the one doc that holds them.
fn documents(text: &[u8]) -> Result<(Doc<'_>, Vec<Root>, bool), String> {
    // A text that is one JSON value whole is not a CityJSONSeq: a sequence's first line is a value with another after it,
    // which the whole text cannot parse past. So the whole text is tried first, and the lines (which the TypeScript
    // splits first) only when it is not JSON: the same answer, without a pass over every line of a big file.
    {
        let mut d = Doc::new(text);
        if let Some(doc) = d.parse(0, text.len()) {
            return one_document(d, doc);
        }
    }
    // the lines, as text.split("\n") with a line's closing "\r" taken off (not the last line's), the blank ones left out
    let mut raw: Vec<(usize, usize)> = Vec::new();
    let mut start = 0;
    for (i, &c) in text.iter().enumerate() {
        if c == 10 {
            raw.push((start, i));
            start = i + 1;
        }
    }
    raw.push((start, text.len()));
    let n = raw.len();
    let lines: Vec<(usize, usize)> = raw
        .iter()
        .enumerate()
        .map(|(i, &(s, e))| if i + 1 < n && e > s && text[e - 1] == 13 { (s, e - 1) } else { (s, e) })
        .filter(|&(s, e)| !trim_bytes(&text[s..e]).is_empty())
        .collect();
    let type_is = |d: &Doc, r: Root, ty: &str| matches!(text_of(member(Some(d.at(r)), "type")), Some(t) if is(t, ty));
    if lines.len() >= 2 {
        let mut d = Doc::new(text);
        let h = d.parse(lines[0].0, lines[0].1);
        let s = h.and_then(|_| d.parse(lines[1].0, lines[1].1));
        if let (Some(h), Some(s)) = (h, s) {
            if type_is(&d, h, "CityJSON") && type_is(&d, s, "CityJSONFeature") {
                let mut docs: Vec<Root> = vec![h, s];
                for &(a, b) in &lines[2..] {
                    let f = d.parse(a, b).ok_or_else(|| "it isn't CityJSON: a CityJSONSeq line isn't JSON".to_string())?;
                    if !type_is(&d, f, "CityJSONFeature") {
                        let ty = match text_of(member(Some(d.at(f)), "type")) {
                            Some(t) => format!("\"{}\"", lossy(t)),
                            None => "missing".to_string(),
                        };
                        return Err(format!("a CityJSONSeq line has type {ty}, not CityJSONFeature"));
                    }
                    docs.push(f);
                }
                return Ok((d, docs, true));
            }
        }
    }
    let mut d = Doc::new(text);
    let doc = d.parse(0, text.len()).ok_or_else(|| "it isn't CityJSON: its text isn't JSON".to_string())?;
    one_document(d, doc)
}

/// The document of a text that is one JSON value, or why it isn't CityJSON.
fn one_document(d: Doc<'_>, doc: Root) -> Result<(Doc<'_>, Vec<Root>, bool), String> {
    if !d.at(doc).is_obj() {
        return Err("it isn't CityJSON: the file is not a JSON object".to_string());
    }
    let ty = text_of(member(Some(d.at(doc)), "type")).map(|t| (is(t, "CityJSON"), lossy(t)));
    match ty {
        Some((true, _)) => Ok((d, vec![doc], false)),
        Some((false, t)) => Err(format!("it isn't CityJSON: its type is \"{t}\"")),
        None => Err("it isn't CityJSON: its type is missing".to_string()),
    }
}

/// Reads a CityJSON file: the mesh and the stats (see read.ts's readCityJson).
/// The model and stats; with `flat`, each part's faces as one list of numbers (part_value_as).
fn read_model(text: &[u8], mode: Mode) -> Result<(Value, Value), String> {
    let (doc, roots, seq) = documents(text)?;
    let docs: Vec<J> = roots.iter().map(|&r| doc.at(r)).collect();
    let header = docs[0];
    let version: Text = text_units(member(Some(header), "version")).unwrap_or_else(|| a("unknown"));
    let mut warnings: Vec<Text> = Vec::new();
    warnings.push(if seq {
        tcat(vec![a("CityJSON "), version.clone(), a(&format!(" (CityJSONSeq, {} feature(s))", docs.len() - 1))])
    } else if is_u(&version, "unknown") {
        a("CityJSON (no version named)")
    } else {
        tcat(vec![a("CityJSON "), version.clone()])
    });

    // The CRS: a geographic one (EPSG 4000 to 4999, 6697 or 4979) is in degrees and converted to metres about the first vertex.
    let crs: Text = text_units(member(member(Some(header), "metadata"), "referenceSystem")).unwrap_or_default();
    let epsg = epsg_code(&lossy_u(&crs));
    let geographic = matches!(epsg, Some(c) if (4000..5000).contains(&c) || c == 6697 || c == 4979);
    let tr = member(Some(header), "transform").filter(|t| t.is_obj());
    let scale = triple(member(tr, "scale"), [1.0, 1.0, 1.0]);
    let translate = triple(member(tr, "translate"), [0.0, 0.0, 0.0]);

    // Every vertex after the transform (the raw coordinates as CRS units), the first of them the origin of a geographic CRS.
    let mut all_raw: Vec<V3> = Vec::new();
    let mut feature_verts: Vec<Vec<V3>> = Vec::new();
    for &d in &docs {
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
    let mut objects: FxMap<&[u8], J> = FxMap::default();
    for &d in &docs {
        for (id, o) in city_objects_of(d) {
            objects.insert(id, o);
        }
    }

    let mut out = Out {
        buckets: Vec::new(),
        index: FxMap::default(),
        colour_keys: FxMap::default(),
        colour_ids: FxMap::default(),
        simple: !doc.escaped(1),
        groups: Vec::new(),
        group_index: FxMap::default(),
        kinds: FxMap::default(),
        kind_list: Vec::new(),
        kind_seen: Vec::new(),
        points: Vec::new(),
        lines: Vec::new(),
        skipped: Rec::default(),
        props: Vec::new(),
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
    // a bucket per object and surface kind, often three: sized so the map is not regrown (a tenth of the time on 40,000
    // buildings)
    out.index.reserve(objects.len() * 3);
    out.buckets.reserve(objects.len() * 3);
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
    for (di, &d) in docs.iter().enumerate() {
        let dv: &[V3] = &feature_verts[di];
        let gt = member(Some(d), "geometry-templates");
        let hgt = member(Some(header), "geometry-templates");
        let templates = arr(nn(member(gt, "templates")).or(member(hgt, "templates")));
        let template_verts = arr(member(nn(gt).or(hgt), "vertices-templates"));
        let materials: Vec<Rgb> = arr(member(member(Some(header), "appearance"), "materials"))
            .iter()
            .map(|m| {
                let c = arr(member(Some(m), "diffuseColor"));
                let part = |i: usize| c.get(i).and_then(J::num).unwrap_or(0.8);
                Rgb { r: part(0), g: part(1), b: part(2) }
            })
            .collect();
        let default_theme = member(member(Some(header), "appearance"), "default-theme-material");

        for (id, obj) in city_objects_of(d) {
            let cls_b: &[u8] = text_of(member(Some(obj), "type")).unwrap_or(&[]);
            out.stats.objects_by_type.add(&lossy(cls_b), 1.0);
            if cls_b.first() == Some(&b'+') {
                let cls_t = to_units(cls_b);
                if !out.stats.extensions.contains(&cls_t) {
                    out.stats.extensions.push(cls_t);
                }
            }
            let own_t = name_of(id, obj);
            let root = root_of(id, &objects);
            let top_t = name_of(root, objects.get(root).copied().unwrap_or(obj));
            let mut props: Vec<Prop> = Vec::new();
            json_props(nn(member(Some(obj), "attributes")), &[], &mut props);
            let mut props_at = NONE;
            let extras: Option<Rc<Value>> = if props.is_empty() {
                None
            } else if matches!(mode, Mode::Flat | Mode::FlatStats) {
                props_at = out.props.len() as u32;
                out.props.push(props);
                None
            } else {
                let list = Value::Arr(props.iter().map(prop_value).collect());
                Some(Rc::new(Obj::new().set("ifc", Obj::new().set("psets", Obj::new().set("CityJSON attributes", list))).into()))
            };
            let geoms: Vec<J> = arr(member(Some(obj), "geometry")).iter().map(as_obj).collect();
            let mut top1 = if geoms.is_empty() { -1.0 } else { lod_of(geoms[0]) };
            for &g in &geoms {
                top1 = js::max(top1, lod_of(g));
            }
            let building = is_building_like(&lossy(cls_b));
            let group = if out.simple {
                let mut key = top_t.clone();
                key.push(1);
                key.extend_from_slice(&own_t);
                let next = out.groups.len();
                let g = *out.group_index.entry(key).or_insert(next);
                if g == next {
                    out.groups.push(Vec::new());
                }
                g
            } else {
                0
            };
            let info = Info { cls_b, own_t, top_t, building, extras, props_at, group };
            for &g in &geoms {
                if lod_of(g) != top1 {
                    out.stats.lower_lod += 1.0;
                    continue;
                }
                if truthy(member(Some(g), "texture")) {
                    out.stats.textures += 1.0;
                }
                if matches!(text_of(member(Some(g), "type")), Some(t) if is(t, "GeometryInstance")) {
                    let tmpl_index = member(Some(g), "template").and_then(J::num).unwrap_or(-1.0);
                    let tmpl_raw = item_at(templates, tmpl_index);
                    let ref_pt: Option<V3> = match arr(member(Some(g), "boundaries")).first().and_then(J::num) {
                        Some(n) => at_idx(dv, n).copied(),
                        None => None,
                    };
                    if !truthy(tmpl_raw) || ref_pt.is_none() {
                        skip(&mut out, "geometry instance with no template or reference point");
                        continue;
                    }
                    let tmpl: J = match tmpl_raw {
                        Some(j) if j.is_obj() => j,
                        _ => empty_obj(),
                    };
                    let m: Vec<f64> = match member(Some(g), "transformationMatrix").and_then(J::items) {
                        Some(items) => items.iter().map(|x| x.num().unwrap_or(f64::NAN)).collect(),
                        None => Vec::new(),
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
                        let t = item_at(template_verts, i)?;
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

    let Out { buckets, points, lines, skipped, stats, props, .. } = out;
    let props_at: Vec<u32> = buckets.iter().map(|b| b.props_at).collect();
    let parts: Vec<Part> = buckets
        .into_iter()
        .map(|b| {
            let extras = b.extras.map(|e| Rc::try_unwrap(e).unwrap_or_else(|e| (*e).clone()));
            Part { name: b.name, xyz: b.xyz, tag: b.tag, group: b.group, color: b.color, extras }
        })
        .collect();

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
        for f in p.xyz.chunks_exact(9) {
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

    if matches!(mode, Mode::Flat | Mode::FlatStats) {
        let stats_out = if mode == Mode::FlatStats { Some(stats_value(&stats)) } else { None };
        if lines.is_empty() && points.is_empty() {
            return Ok((flat_model(&parts, &props_at, &props, skipped.to_value(), &warnings, stats_out), Value::Null));
        }
        // a model with lines or points has a tree: its parts as operation 2 gives them (with their properties, which the
        // flat reading kept aside)
        let parts: Vec<Part> = parts
            .into_iter()
            .zip(&props_at)
            .map(|(mut p, &at)| {
                if at != NONE {
                    let list = Value::Arr(props[at as usize].iter().map(prop_value).collect());
                    p.extras = Some(Obj::new().set("ifc", Obj::new().set("psets", Obj::new().set("CityJSON attributes", list))).into());
                }
                p
            })
            .collect();
        let mut top = tree_top_as(parts);
        if !lines.is_empty() {
            let lv: Vec<Value> = lines.iter().map(|(pts, tag)| Obj::new().set("points", Value::Nums(pts.clone())).set("closed", false).set("tag", to_value(tag)).into()).collect();
            top = top.set("lines", Value::Arr(lv));
        }
        if !points.is_empty() {
            let pv: Vec<Value> = points.iter().map(|(p, tag)| Obj::new().set("at", Value::Nums(p.to_vec())).set("tag", to_value(tag)).into()).collect();
            top = top.set("points", Value::Arr(pv));
        }
        let tree = Obj::new().set("symbols", Value::Arr(Vec::new())).set("top", top);
        let mesh = Obj::new()
            .set("parts", Value::Arr(Vec::new()))
            .set("skipped", skipped.to_value())
            .set("frame", Obj::new().set("mm", 1000.0).set("yUp", false))
            .set("warnings", Value::Arr(warnings.iter().map(|w| to_value(w)).collect()))
            .set("tree", tree);
        let mut answer = Obj::new().set("model", mesh);
        if let Some(s) = stats_out {
            answer = answer.set("stats", s);
        }
        return Ok((answer.into(), Value::Null));
    }
    let (parts_field, tree) = if lines.is_empty() && points.is_empty() {
        (Value::Arr(parts.into_iter().map(part_value_as).collect()), None)
    } else {
        let mut top = tree_top_as(parts);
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

    Ok((mesh.into(), stats_value(&stats)))
}

/// readCityJson's stats (the object read.ts's readCityJson returns as `stats`).
fn stats_value(stats: &Stats) -> Value {
    Obj::new()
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
        .set("triangles", stats.triangles)
        .into()
}

/// emit: one geometry's surfaces, points or lines for an object. `at` maps a boundary index to its converted vertex;
/// `tsem` is the template's semantics (absent for a geometry that is not an instance), `material_src` the geometry
/// whose material is read.
#[allow(clippy::too_many_arguments)]
fn emit(out: &mut Out, g: J, at: &dyn Fn(f64) -> Option<V3>, info: &Info<'_>, tsem: Option<J>, material_src: J, materials: &[Rgb], default_theme: Option<J>) {
    let ty: &[u8] = text_of(member(Some(g), "type")).unwrap_or(&[]);
    let sem = nn(tsem).or(member(Some(g), "semantics"));
    let surfaces = arr(member(sem, "surfaces"));
    let boundaries = member(Some(g), "boundaries");
    if is(ty, "MultiPoint") {
        let tag = to_units(info.cls_b);
        for i in arr(boundaries).iter() {
            if let Some(n) = i.num() {
                if let Some(p) = at(n) {
                    out.points.push((p, tag.clone()));
                }
            }
        }
        return;
    }
    if is(ty, "MultiLineString") {
        let tag = to_units(info.cls_b);
        for l in arr(boundaries).iter() {
            let mut flat: Vec<f64> = Vec::new();
            for i in arr(Some(l)).iter() {
                if let Some(n) = i.num() {
                    if let Some(p) = at(n) {
                        flat.extend_from_slice(&p);
                    }
                }
            }
            if flat.len() >= 6 {
                out.lines.push((flat, tag.clone()));
            }
        }
        return;
    }
    let depth = match surface_depth(&lossy(ty)) {
        Some(d) => d,
        None => {
            let name = if ty.is_empty() { "missing".to_string() } else { lossy(ty).into_owned() };
            skip(out, &format!("geometry of type {name} not read"));
            return;
        }
    };
    let mut leaves: Vec<(J, Option<J>)> = Vec::new();
    leaves_of(boundaries, member(sem, "values"), depth, &mut leaves);
    let mat_theme = theme_of(member(Some(material_src), "material"), default_theme);
    let mut mat_leaves: Vec<(J, Option<J>)> = Vec::new();
    leaves_of(boundaries, mat_theme, depth, &mut mat_leaves);

    let ring_pts = |r: Option<J>| -> Vec<V3> { arr(r).iter().filter_map(|i| i.num().and_then(at)).collect() };
    let mut key: Vec<u8> = Vec::new();
    let mut normal_kind: Vec<u8>;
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
        let sem_type: Option<&[u8]> = match value.and_then(J::num) {
            Some(f) => text_of(item_at(surfaces, f).and_then(|s| member(Some(s), "type"))),
            None => None,
        };
        let kind: &[u8] = match sem_type {
            Some(t) => t,
            None => {
                if info.building {
                    normal_kind = class_by_normal(unit(&newell(outer))[2]).as_bytes().to_vec();
                    &normal_kind
                } else {
                    info.cls_b
                }
            }
        };
        // the kind's named colour and its count's slot, made once per kind
        let kid = out.kind_id(kind, sem_type.is_some());
        let k = &mut out.kind_list[kid];
        let named = &k.named;
        let mat_idx = match mat_leaves.get(n) {
            Some((_, Some(x))) => x.num(),
            _ => None,
        };
        let color: Option<Rgb> = match mat_idx.and_then(|f| at_idx(materials, f)) {
            Some(c) => Some(*c),
            None => *named,
        };
        out.stats.surfaces_by_kind.vals[k.surfaces] += 1.0;
        if sem_type.is_some() {
            // the semantic kind is the kind itself
            let at = match k.semantic {
                Some(at) => at,
                None => {
                    let at = out.stats.semantic_kinds.slot(&lossy(kind));
                    k.semantic = Some(at);
                    at
                }
            };
            out.stats.semantic_kinds.vals[at] += 1.0;
        }
        out.stats.triangles += faces.len() as f64;
        let xyz: Vec<f64> = faces.iter().flat_map(|f| f.iter().copied()).collect();
        // the colour's text, as the bucket key holds it, cached per colour, and its number
        let colour: Option<(&[u8], u32)> = match color {
            Some(c) => {
                let bits = [(c.r + 0.0).to_bits(), (c.g + 0.0).to_bits(), (c.b + 0.0).to_bits()];
                if !out.colour_keys.contains_key(&bits) {
                    let text: Vec<u8> = format!("{},{},{}", js::num_to_string(c.r), js::num_to_string(c.g), js::num_to_string(c.b)).into_bytes();
                    let next = out.colour_ids.len() as u32;
                    let id = *out.colour_ids.entry(text.clone()).or_insert(next);
                    out.colour_keys.insert(bits, (text, id));
                }
                out.colour_keys.get(&bits).map(|(t, id)| (t.as_slice(), *id))
            }
            None => None,
        };
        let colour_id = colour.map_or(NONE, |(_, id)| id);
        // the bucket, as the TypeScript finds it by its key: top, own, kind and the colour's text
        let found = if out.simple {
            out.groups[info.group].iter().find(|&&(kd, cd, _)| kd == kid && cd == colour_id).map(|&(_, _, b)| b)
        } else {
            key.clear();
            key.extend_from_slice(&from_units(&info.top_t));
            key.push(1);
            key.extend_from_slice(&from_units(&info.own_t));
            key.push(1);
            key.extend_from_slice(kind);
            key.push(1);
            if let Some((text, _)) = colour {
                key.extend_from_slice(text);
            }
            out.index.get(key.as_slice()).copied()
        };
        match found {
            Some(i) => out.buckets[i].xyz.extend_from_slice(&xyz),
            None => {
                let mut name = info.own_t.clone();
                name.push(32);
                name.extend(to_units(kind));
                if out.simple {
                    out.groups[info.group].push((kid, colour_id, out.buckets.len()));
                } else {
                    out.index.insert(key.clone(), out.buckets.len());
                }
                out.buckets.push(Bucket { name, group: info.top_t.clone(), tag: to_units(kind), color, extras: info.extras.clone(), props_at: info.props_at, xyz });
            }
        }
    }
}

impl Out {
    /// A surface kind's number in kind_list, made (with its named colour and its count's slot) the first time it is seen.
    /// `parsed`: the kind's text is the file's own (a semantic surface's type), which lies where it is for the whole read,
    /// so where it lies names it; a kind made per surface or per object may lie where another one lay, and is not cached.
    fn kind_id(&mut self, kind: &[u8], parsed: bool) -> usize {
        let at = (kind.as_ptr(), kind.len());
        if parsed {
            if let Some(&(_, _, id)) = self.kind_seen.iter().find(|&&(p, l, _)| p == at.0 && l == at.1) {
                return id;
            }
        }
        let id = match self.kinds.get(kind) {
            Some(&id) => id,
            None => {
                let s = lossy(kind);
                let named = colour_named(&s);
                let surfaces = self.stats.surfaces_by_kind.slot(&s);
                let id = self.kind_list.len();
                self.kind_list.push(Kind { named, surfaces, semantic: None });
                self.kinds.insert(kind.to_vec(), id);
                id
            }
        };
        if parsed {
            if self.kind_seen.len() >= 16 {
                self.kind_seen.remove(0);
            }
            self.kind_seen.push((at.0, at.1, id));
        }
        id
    }
}

/// The texts of the flat model: one after another, with each one's [start, end).
struct Texts {
    t: Vec<u16>,
    s: Vec<u32>,
}

impl Texts {
    fn put(&mut self, x: &[u16]) -> u32 {
        let i = (self.s.len() / 2) as u32;
        self.s.push(self.t.len() as u32);
        self.t.extend_from_slice(x);
        self.s.push(self.t.len() as u32);
        i
    }

    /// A text written once for all that name it.
    fn intern<'a>(&mut self, seen: &mut FxMap<&'a [u16], u32>, x: &'a [u16]) -> u32 {
        if let Some(&i) = seen.get(x) {
            return i;
        }
        let i = self.put(x);
        seen.insert(x, i);
        i
    }
}

/// The model as flat lists (operation 3; ../src/cityjsonFlat.ts makes the MeshModel), for a model with no lines or
/// points: { t, s, f, u, c, p, n, skipped, warnings }.
/// - t: every text of the model, one after another, and s its [start, end) in UTF-16 units, two numbers a text;
/// - f: every part's triangles, 9 numbers each, part after part;
/// - u: six numbers a part: its name, group and tag (texts), its colour (an index in c) and its properties (an index in
///   the property lists), NONE (2^32 - 1) for none, and its triangle count;
/// - c: three numbers a colour (r, g, b), each colour once by its bits;
/// - p: the property lists, each its count and then three numbers a property: its name (a text), its kind (0 text,
///   1 number, 2 boolean) and its value (a text, an index in n, or 0 and 1);
/// - n: the properties' numbers.
fn flat_model(parts: &[Part], props_at: &[u32], props: &[Vec<Prop>], skipped: Value, warnings: &[Text], stats: Option<Value>) -> Value {
    let mut texts = Texts { t: Vec::new(), s: Vec::new() };
    // a group is the previous part's text when it is the same (an object's parts are one after another), and a tag one
    // text for every part of its kind
    let mut tags: FxMap<&[u16], u32> = FxMap::default();
    let mut last_group: (&[u16], u32) = (&[], NONE);
    let triangles: usize = parts.iter().map(|p| p.xyz.len() / 9).sum();
    let mut f: Vec<f64> = Vec::with_capacity(triangles * 9);
    let mut u: Vec<u32> = Vec::with_capacity(parts.len() * 6);
    let mut c: Vec<f64> = Vec::new();
    let mut colours: FxMap<[u64; 3], u32> = FxMap::default();
    // the property lists, each written once, the first time a part names it
    let mut p: Vec<u32> = Vec::new();
    let mut n: Vec<f64> = Vec::new();
    let mut list_at: Vec<u32> = vec![NONE; props.len()];
    for (part, &at) in parts.iter().zip(props_at) {
        let name = texts.put(&part.name);
        let group = if last_group.1 != NONE && last_group.0 == part.group.as_slice() {
            last_group.1
        } else {
            let g = texts.put(&part.group);
            last_group = (&part.group, g);
            g
        };
        let tag = texts.intern(&mut tags, &part.tag);
        let colour = match part.color {
            Some(rgb) => {
                let bits = [rgb.r.to_bits(), rgb.g.to_bits(), rgb.b.to_bits()];
                *colours.entry(bits).or_insert_with(|| {
                    c.extend_from_slice(&[rgb.r, rgb.g, rgb.b]);
                    (c.len() / 3 - 1) as u32
                })
            }
            None => NONE,
        };
        let list = if at == NONE {
            NONE
        } else {
            if list_at[at as usize] == NONE {
                list_at[at as usize] = p.len() as u32;
                let list = &props[at as usize];
                p.push(list.len() as u32);
                for q in list {
                    p.push(texts.put(&q.name));
                    match &q.value {
                        PropValue::Text(t) => p.extend_from_slice(&[0, texts.put(t)]),
                        PropValue::Number(x) => {
                            p.extend_from_slice(&[1, n.len() as u32]);
                            n.push(*x);
                        }
                        PropValue::Boolean(b) => p.extend_from_slice(&[2, u32::from(*b)]),
                    }
                }
            }
            list_at[at as usize]
        };
        u.extend_from_slice(&[name, group, tag, colour, list, (part.xyz.len() / 9) as u32]);
        f.extend_from_slice(&part.xyz);
    }
    let mut answer = Obj::new()
        .set("t", to_value(&texts.t))
        .set("s", Value::U32s(texts.s))
        .set("f", Value::F64s(f))
        .set("u", Value::U32s(u))
        .set("c", Value::F64s(c))
        .set("p", Value::U32s(p))
        .set("n", Value::F64s(n))
        .set("skipped", skipped)
        .set("warnings", Value::Arr(warnings.iter().map(|w| to_value(w)).collect()));
    if let Some(s) = stats {
        answer = answer.set("stats", s);
    }
    answer.into()
}

/// readCityJson: the MeshModel of a CityJSON file (the mesh alone, as parseCityJson gives it).
pub fn parse_city_json(text: &[u8]) -> Result<Value, String> {
    read_model(text, Mode::Values).map(|(mesh, _)| mesh)
}

/// parse_city_json with each part's faces as one list of numbers, 9 a triangle (operation 2: the caller makes the rows).
pub fn parse_city_json_flat(text: &[u8]) -> Result<Value, String> {
    read_model(text, Mode::FlatFaces).map(|(mesh, _)| mesh)
}

/// parse_city_json as flat lists (operation 3, flat_model), or { model } with operation 2's model where it has lines
/// or points.
pub fn parse_city_json_lists(text: &[u8]) -> Result<Value, String> {
    read_model(text, Mode::Flat).map(|(mesh, _)| mesh)
}

/// readCityJson as operation 3's flat lists with the stats added (operation 4): the model as parse_city_json_lists gives
/// it, plus `stats` (or `{ model, stats }` where it has lines or points). index.ts / cityjsonFlat.ts make the mesh.
pub fn read_city_json_lists(text: &[u8]) -> Result<Value, String> {
    read_model(text, Mode::FlatStats).map(|(mesh, _)| mesh)
}

/// readCityJson: { mesh, stats }.
pub fn read_city_json(text: &[u8]) -> Result<Value, String> {
    let (mesh, stats) = read_model(text, Mode::Values)?;
    Ok(Obj::new().set("mesh", mesh).set("stats", stats).into())
}
