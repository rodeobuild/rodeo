//! rvtBuilding.ts in Rust: a Revit read (rvt-rs's model, plain data) turned into the building model Rodeo imports, step for
//! step. Records stay Values whose keys are set in the TypeScript's order (`Obj::put` keeps a key's place, as `o[k] = v`
//! does); a body is `{ faces, color?, box? }`. The csg cut (cutBodyWall, subtractFrom) is rodeo-csg's subtract, which gives
//! csg.ts's numbers. The voids are in building_voids.rs, the stand-ins in building_stand.rs.

use crate::building_stand as stand;
use crate::building_voids as voids;
use crate::openings::{self, IfcOpening, WallBox, WallFrame};
use rodeo_format::{js, Obj, Value};
use std::borrow::Cow;
use std::cell::RefCell;
use std::collections::{HashMap, HashSet};
use std::rc::Rc;
use std::hash::{BuildHasherDefault, Hasher};

/// The hasher of the building's maps (keys are the file's own entity indices and names, read in no order that matters):
/// a multiply and rotate per word, where SipHash with a random state was about a sixth of the call.
#[derive(Default)]
pub struct Mix(u64);

impl Hasher for Mix {
    fn finish(&self) -> u64 {
        self.0
    }
    fn write(&mut self, bytes: &[u8]) {
        for &b in bytes {
            self.write_u64(u64::from(b));
        }
    }
    fn write_u64(&mut self, n: u64) {
        self.0 = (self.0.rotate_left(5) ^ n).wrapping_mul(0x51_7c_c1_b7_27_22_0a_95);
    }
    fn write_usize(&mut self, n: usize) {
        self.write_u64(n as u64);
    }
}

pub type Map<K, V> = HashMap<K, V, BuildHasherDefault<Mix>>;
pub type Set<K> = HashSet<K, BuildHasherDefault<Mix>>;

pub const FT: f64 = 304.8;
const SLANT_SLACK: f64 = 0.1;
const GRID_TAG_GAP: f64 = 400.0;
const GRID_TAG_HEIGHT: f64 = 400.0;
const PANEL_THICKNESS: f64 = 10.0;

pub static UNDEF: Value = Value::Undefined;

/// Why a run stops: the IFC text is needed (the caller reads it and runs again), or the input can't be given to the bit.
#[derive(Debug)]
pub enum Stop {
    NeedIfc,
    Ts(String),
}

/// ToNumber of a value (undefined NaN, null 0, a string as Number reads it).
pub fn jn(v: &Value) -> f64 {
    match v {
        Value::Num(n) => *n,
        Value::Null => 0.0,
        Value::Bool(b) => f64::from(u8::from(*b)),
        Value::Str(s) => js::to_number(s),
        _ => f64::NAN,
    }
}

/// `v ?? 0` as a number: undefined and null are 0.
pub fn nz(v: &Value) -> f64 {
    if nullish(v) {
        0.0
    } else {
        jn(v)
    }
}

/// JavaScript's truth for a value.
/// Item `i` of a list as JavaScript reads `v[i]`: a plain number list crosses packed (Nums), so its items are numbers
/// here, which `Value::at` cannot read; anything else goes through `at`. Past the end it is undefined.
pub fn pair_item(v: &Value, i: usize) -> Value {
    match v {
        Value::Nums(n) | Value::F64s(n) => n.get(i).map_or(Value::Undefined, |x| Value::Num(*x)),
        _ => v.at(i).clone(),
    }
}

pub fn truthy(v: &Value) -> bool {
    match v {
        Value::Undefined | Value::Null => false,
        Value::Bool(b) => *b,
        Value::Num(n) => *n != 0.0 && !n.is_nan(),
        Value::Str(s) => !s.is_empty(),
        _ => true,
    }
}

pub fn nullish(v: &Value) -> bool {
    matches!(v, Value::Undefined | Value::Null)
}

/// A value as a template literal or String() gives it (the parts this file reads).
pub fn js_str(v: &Value) -> String {
    match v {
        Value::Str(s) => s.clone(),
        Value::Num(n) => js::num_to_string(*n),
        Value::Bool(b) => b.to_string(),
        Value::Null => "null".into(),
        Value::Undefined => "undefined".into(),
        _ => String::new(),
    }
}

/// `v ?? default` for a text field.
pub fn str_or(v: &Value, default: &str) -> String {
    if nullish(v) {
        default.into()
    } else {
        js_str(v)
    }
}

/// The elements of a Value list, borrowed where they are held as Values (empty for anything but an array). A plain number
/// list crosses packed: its items are made as numbers here.
pub fn items(v: &Value) -> Cow<'_, [Value]> {
    match v {
        Value::Arr(items) => Cow::Borrowed(items.as_slice()),
        Value::Nums(n) | Value::F64s(n) => Cow::Owned(n.iter().map(|x| Value::Num(*x)).collect()),
        _ => Cow::Owned(Vec::new()),
    }
}

/// The elements of a Value list, owned (the probes' copy; the building itself reads them with `items`).
pub fn list(v: &Value) -> Vec<Value> {
    items(v).into_owned()
}

/// A number list's numbers, borrowed where the Value holds them as numbers (`nums()` gives the same values, copied).
fn nums_of(v: &Value) -> Cow<'_, [f64]> {
    match v {
        Value::Nums(n) | Value::F64s(n) => Cow::Borrowed(n.as_slice()),
        _ => Cow::Owned(v.nums().unwrap_or_default()),
    }
}

/// `arr[n]` for a number n of a Value list (undefined past the end or for a fraction).
fn item(l: &Value, n: f64) -> &Value {
    match l {
        Value::Arr(items) => match js::index_of(n, items.len()) {
            Some(i) => &items[i],
            None => &UNDEF,
        },
        _ => &UNDEF,
    }
}

/// `{ x, y }`.
pub fn pt_value(x: f64, y: f64) -> Value {
    Obj::new().set("x", x).set("y", y).into()
}

/// `{ x, y }` read as numbers.
pub fn pt_of(v: &Value) -> (f64, f64) {
    (jn(v.get("x")), jn(v.get("y")))
}

/// `[x, y]` read as numbers (destructuring a pair).
fn pair(v: &Value) -> (f64, f64) {
    (jn(&pair_item(v, 0)), jn(&pair_item(v, 1)))
}

/// A body `{ xyz, starts, color?, box? }` with its faces held flat (xyz: every face's corners; starts: where each face
/// starts in xyz, with one more entry at the end), its keys in the TypeScript's order.
pub fn body_flat(xyz: Vec<f64>, starts: Vec<u32>, color: Option<Value>, boxed: bool) -> Value {
    let mut o = Obj::new().set("xyz", Value::F64s(xyz)).set("starts", Value::U32s(starts));
    if let Some(c) = color {
        o.put("color", c);
    }
    if boxed {
        o.put("box", true);
    }
    o.into()
}

/// A body from its faces one array a face (a stand-in's): the same numbers, held flat.
pub fn body_value(faces: Vec<Vec<f64>>, color: Option<Value>, boxed: bool) -> Value {
    let (xyz, starts) = flat_of(&faces);
    body_flat(xyz, starts, color, boxed)
}

/// Faces one array a face, as flat corners and starts.
pub fn flat_of(faces: &[Vec<f64>]) -> (Vec<f64>, Vec<u32>) {
    let mut xyz = Vec::with_capacity(faces.iter().map(|f| f.len()).sum());
    let mut starts = Vec::with_capacity(faces.len() + 1);
    starts.push(0u32);
    for f in faces {
        xyz.extend_from_slice(f);
        starts.push(xyz.len() as u32);
    }
    (xyz, starts)
}

/// A body's `xyz` and `starts`, as they are in its value (empty where it has none).
pub fn body_parts(b: &Value) -> (&[f64], &[u32]) {
    let xyz: &[f64] = match b.get("xyz") {
        Value::F64s(x) | Value::Nums(x) => x,
        _ => &[],
    };
    let starts: &[u32] = match b.get("starts") {
        Value::U32s(s) => s,
        _ => &[],
    };
    (xyz, starts)
}

/// A body's faces, one array a face (a copy; for code off the hot path).
pub fn faces_of_body(b: &Value) -> Vec<Vec<f64>> {
    let (xyz, starts) = body_parts(b);
    openings::face_slices(xyz, starts).map(|f| f.to_vec()).collect()
}

/// triangulate of a body's faces, read from its flat corners.
pub fn triangulate_body(b: &Value) -> Vec<f64> {
    let (xyz, starts) = body_parts(b);
    openings::triangulate_faces(openings::face_slices(xyz, starts))
}

/// `{ ...body, xyz, starts }`: the body with its faces replaced, its other keys in their places.
fn with_flat(body: &Value, xyz: Vec<f64>, starts: Vec<u32>) -> Value {
    let mut o = match body {
        Value::Obj(kv) => Obj(kv.clone()),
        _ => Obj::new(),
    };
    o.put("xyz", Value::F64s(xyz));
    o.put("starts", Value::U32s(starts));
    o.into()
}

/// `{ ...body, box: true }`.
fn with_box(body: &Value) -> Value {
    let mut o = match body {
        Value::Obj(kv) => Obj(kv.clone()),
        _ => Obj::new(),
    };
    o.put("box", true);
    o.into()
}

/// splitName: a Revit element's name, "Family:Type:id", in its parts.
pub fn split_name(name: &str) -> [String; 3] {
    let mut parts: Vec<&str> = name.split(':').collect();
    let mut id = String::new();
    if parts.len() >= 2 {
        let last = parts[parts.len() - 1];
        if !last.is_empty() && last.bytes().all(|b| b.is_ascii_digit()) {
            id = last.to_string();
            parts.pop();
        }
    }
    if parts.len() >= 2 {
        return [parts[0].to_string(), parts[1..].join(":"), id];
    }
    [String::new(), parts.first().copied().unwrap_or("").to_string(), id]
}

/// `splitName(e.name ?? "")`.
fn split_of(e: &Value) -> [String; 3] {
    split_name(&str_or(e.get("name"), ""))
}

/// elementId: the type_guid (a number's text) when it is one, else the number at the end of the name.
pub fn element_id(e: &Value) -> String {
    let tg = e.get("type_guid");
    if truthy(tg) {
        let s = js_str(tg);
        if !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit()) {
            return s;
        }
    }
    split_of(e)[2].clone()
}

/// READING_NOTE: /(Source|Resolved|Stream)$|^Join|ElementId$|^BoundingBox|^RevitClass$/.
pub fn reading_note(name: &str) -> bool {
    name.ends_with("Source")
        || name.ends_with("Resolved")
        || name.ends_with("Stream")
        || name.starts_with("Join")
        || name.ends_with("ElementId")
        || name.starts_with("BoundingBox")
        || name == "RevitClass"
}

fn is_word(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_'
}

/// /\d"|\d'|\d+\/\d+"/: a digit then a quote mark.
pub fn has_inch_mark(text: &str) -> bool {
    let c: Vec<char> = text.chars().collect();
    (0..c.len().saturating_sub(1)).any(|i| c[i].is_ascii_digit() && (c[i + 1] == '"' || c[i + 1] == '\''))
}

/// /\d\s?mm\b/i: a digit, an optional space, "mm", then a word's end.
pub fn has_mm(text: &str) -> bool {
    let c: Vec<char> = text.chars().collect();
    (0..c.len()).any(|i| {
        if !c[i].is_ascii_digit() {
            return false;
        }
        let mut j = i + 1;
        if j < c.len() && js::is_space(c[j]) {
            j += 1;
        }
        if j + 2 > c.len() {
            return false;
        }
        let mm = c[j].to_ascii_lowercase() == 'm' && c[j + 1].to_ascii_lowercase() == 'm';
        mm && (j + 2 == c.len() || !is_word(c[j + 2]))
    })
}

/// imperial: more of the project's types are feet and inches than millimetres.
pub fn imperial(ents: &[Value]) -> bool {
    let (mut inches, mut mm) = (0, 0);
    for e in ents {
        if js_str(e.get("kind")) != "BuildingElement" {
            continue;
        }
        let ty = split_of(e)[1].clone();
        if has_inch_mark(&ty) {
            inches += 1;
        } else if has_mm(&ty) {
            mm += 1;
        }
    }
    inches > mm
}

/// packed: a Revit colour as rvt-rs packs it (red in the low byte).
pub fn packed(c: f64) -> Value {
    let c = js::to_int32(c);
    Obj::new()
        .set("r", f64::from(c & 0xff) / 255.0)
        .set("g", f64::from((c >> 8) & 0xff) / 255.0)
        .set("b", f64::from((c >> 16) & 0xff) / 255.0)
        .into()
}

/// title: the first character as it is, the rest lower case (IFC class names are ASCII; anything else goes to the TypeScript).
pub fn title(s: &str) -> Result<String, Stop> {
    if !s.is_ascii() {
        return Err(Stop::Ts("a class name that is not ASCII".into()));
    }
    let mut c = s.chars();
    Ok(match c.next() {
        Some(f) => format!("{f}{}", c.as_str().to_ascii_lowercase()),
        None => String::new(),
    })
}

/// property(name, v): a parameter as a property, lengths, areas and volumes from feet into mm; None where it drops out.
pub fn property(name: &str, v: &Value) -> Option<Value> {
    let k = str_or(v.get("kind"), "undefined");
    let kl = k.to_ascii_lowercase();
    match v.get("value") {
        Value::Bool(b) => Some(Obj::new().set("name", name).set("kind", "boolean").set("value", *b).into()),
        Value::Num(n) => {
            let n = *n;
            if !n.is_finite() {
                return None;
            }
            let (kind, out) = if kl.contains("length") {
                ("length", n * FT)
            } else if kl.contains("area") {
                ("area", n * FT * FT)
            } else if kl.contains("volume") {
                ("volume", n * FT * FT * FT)
            } else if kl.contains("angle") {
                ("angle", if kl.contains("radian") { (n * 180.0) / std::f64::consts::PI } else { n })
            } else if kl.contains("integer") || kl.contains("count") {
                ("integer", js::round(n))
            } else {
                ("number", n)
            };
            Some(Obj::new().set("name", name).set("kind", kind).set("value", out).into())
        }
        Value::Str(s) => {
            if js::trim(s).is_empty() {
                None
            } else {
                Some(Obj::new().set("name", name).set("kind", "text").set("value", s.as_str()).into())
            }
        }
        _ => None,
    }
}

/// profileOutline(p, width, depth): a profile's outline around its own origin, ft; None where there is none.
pub fn profile_outline(p: &Value, width: f64, depth: f64) -> Option<Vec<(f64, f64)>> {
    if let Value::Arr(points) = p.get("ArbitraryClosed").get("points") {
        if points.len() >= 3 {
            return Some(points.iter().map(pair).collect());
        }
    }
    if truthy(p) && !truthy(p.get("Rectangle")) {
        return None;
    }
    let rect = p.get("Rectangle");
    let or = |v: &Value, d: f64| if nullish(v) { d } else { jn(v) };
    let w = if nullish(rect) { width } else { or(rect.get("width_feet"), width) };
    let d = if nullish(rect) { depth } else { or(rect.get("depth_feet"), depth) };
    if !(w > 0.0 && d > 0.0) {
        return None;
    }
    Some(vec![(-w / 2.0, -d / 2.0), (w / 2.0, -d / 2.0), (w / 2.0, d / 2.0), (-w / 2.0, d / 2.0)])
}

/// componentsOf: a wall's or floor's layers when they add up to its thickness (ft), outside first.
pub fn components_of(e: &Value, sets: &Value, thickness: f64) -> Option<Value> {
    let set = if nullish(e.get("material_layer_set_index")) { &UNDEF } else { item(sets, jn(e.get("material_layer_set_index"))) };
    let Value::Arr(layers) = set.get("layers") else { return None };
    if layers.is_empty() {
        return None;
    }
    let sum = layers.iter().fold(0.0, |s, l| s + jn(l.get("thickness_feet")));
    if (sum - thickness).abs() > 0.01 {
        return None;
    }
    Some(Value::Arr(
        layers
            .iter()
            .map(|l| Obj::new().set("material", l.get("material_index").clone()).set("thickness", jn(l.get("thickness_feet")) * FT).into())
            .collect(),
    ))
}

/// planBox: the plan box round some bodies' faces (x0, y0, x1, y1); None unless it has an area.
pub fn plan_box(bodies: &[Value]) -> Option<(f64, f64, f64, f64)> {
    let (mut x0, mut y0, mut x1, mut y1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    for b in bodies {
        let (xyz, starts) = body_parts(b);
        for f in openings::face_slices(xyz, starts) {
            let mut k = 0;
            while k < f.len() {
                x0 = js::min(x0, f[k]);
                x1 = js::max(x1, f[k]);
                y0 = js::min(y0, f[k + 1]);
                y1 = js::max(y1, f[k + 1]);
                k += 3;
            }
        }
    }
    if x1 > x0 && y1 > y0 {
        Some((x0, y0, x1, y1))
    } else {
        None
    }
}

/// roomNames: a room's number and name, Revit's RoomNumber and RoomName, else the Reference, else the element's name.
pub fn room_names(e: &Value, sets: Option<&[&Value]>) -> (String, String) {
    let text = |props: &[Value], field: &str| -> String {
        for p in props {
            if matches!(p.get("name"), Value::Str(s) if s == field) {
                return match p.get("value").get("value") {
                    Value::Str(s) => js::trim(s).to_string(),
                    _ => String::new(),
                };
            }
        }
        String::new()
    };
    let own = items(e.get("property_set").get("properties"));
    let number = text(&own, "RoomNumber");
    let name = text(&own, "RoomName");
    if !number.is_empty() && !name.is_empty() {
        return (number, name);
    }
    let all: Vec<Value> = match sets {
        Some(l) => l.iter().flat_map(|s| list(s.get("properties"))).collect(),
        None => Vec::new(),
    };
    let reference = text(&all, "Reference");
    let chosen = [reference, name, number].into_iter().find(|s| !s.is_empty());
    (String::new(), chosen.unwrap_or_else(|| split_of(e)[1].clone()))
}

/// Whether a name has one of `words` (case-insensitive) with `lead` in front of it and, when `tail`, a word's end after it.
pub fn word_in(text: &str, words: &[&str], lead_ok: impl Fn(Option<char>) -> bool, tail: bool) -> bool {
    let c: Vec<char> = text.chars().collect();
    for w in words {
        let wc: Vec<char> = w.chars().collect();
        if wc.len() > c.len() {
            continue;
        }
        for i in 0..=c.len() - wc.len() {
            let before = if i == 0 { None } else { Some(c[i - 1]) };
            if !lead_ok(before) {
                continue;
            }
            if !(0..wc.len()).all(|k| c[i + k].to_ascii_lowercase() == wc[k]) {
                continue;
            }
            let end = i + wc.len();
            if !tail || end == c.len() || !is_word(c[end]) {
                return true;
            }
        }
    }
    false
}

/// entourage(name, ex): what an RPC element stands for, from its name, else its box's shape (feet).
pub fn entourage(name: &str, ex: Option<[f64; 3]>) -> Option<&'static str> {
    // LINE_TREE: ^(M_)?(Tree|Shrub)\b, case-insensitive
    if word_in(name.get(..2).filter(|m| m.eq_ignore_ascii_case("m_")).map_or(name, |_| &name[2..]), &["tree", "shrub"], |b| b.is_none(), true) {
        return Some("tree");
    }
    // RPC: (^|[^a-z])RPC\b, or ^Entourage\b, case-insensitive
    let rpc = word_in(name, &["rpc"], |b| b.map_or(true, |c| !c.is_ascii_alphabetic()), true) || word_in(name, &["entourage"], |b| b.is_none(), true);
    if !rpc {
        return None;
    }
    let boundary = |b: Option<char>| b.map_or(true, |c| !is_word(c));
    if word_in(name, &["tree", "plant", "shrub", "bush", "palm", "conifer", "deciduous", "evergreen"], boundary, false) {
        return Some("tree");
    }
    let [w, d, h] = ex?;
    if word_in(name, &["male", "female", "man", "woman", "people", "person", "child", "kid", "boy", "girl"], boundary, true) {
        return Some("person");
    }
    if word_in(name, &["beetle", "car", "truck", "van", "bus", "suv", "sedan", "vehicle", "jeep", "taxi", "lorry", "pickup"], boundary, true) {
        return Some("vehicle");
    }
    if h > 3.5 && h < 8.0 && js::max(w, d) < h / 1.5 {
        return Some("person");
    }
    if js::max(w, d) > 8.0 && h < js::max(w, d) / 2.0 {
        return Some("vehicle");
    }
    None
}

/// The Build's state: the records made so far, by entity index where the TypeScript keys them so.
pub struct Build {
    pub ents: Rc<Vec<Value>>,
    pub layer_sets: Value,
    /// per element index, the entity indices (in `ents`) of its property-set entities, whose `set` is read
    pub extra_sets: Map<u64, Vec<usize>>,
    pub bodies: Map<u64, Vec<Value>>,
    pub categories: Vec<Value>,
    category_index: Map<String, usize>,
    pub skipped: Obj,
    pub notes: Vec<String>,
    pub walls: Vec<Obj>,
    pub wall_of: Map<u64, usize>,
    pub slabs: Vec<Obj>,
    pub slab_of: Map<u64, usize>,
    pub openings: Vec<Obj>,
    pub opening_host: Vec<Option<f64>>,
    pub objects: Vec<Obj>,
    pub object_of: Map<u64, usize>,
    pub rooms: Vec<Value>,
    pub boxes: i64,
    /// tree, person, vehicle, panel
    pub stand_ins: [i64; 4],
    pub flights: bool,
    /// the elements drawn by their parts, by entity index (an Aggregate's whole, where one of its parts has a body)
    pub wholes: Set<u64>,
    pub hosted_by: Map<u64, Vec<usize>>,
    /// holed, cut, from IFC, no body, failed, (unused), part open
    pub holes: [u64; 7],
    outlines: Option<Map<String, IfcOpening>>,
    /// per original storey index, its place once sorted by elevation
    pub storey_at: Vec<usize>,
    /// name, elevation (mm), original index, sorted by elevation
    pub storeys: Vec<(Value, f64, usize)>,
    pub csg_max: f64,
    pub mat_count: usize,
}

impl Build {
    /// An empty build over `ents` (the probes' starting point; the main pass makes its own).
    pub fn bare(ents: Rc<Vec<Value>>, layer_sets: Value, csg_max: f64) -> Build {
        Build {
            ents,
            layer_sets,
            extra_sets: Map::default(),
            bodies: Map::default(),
            categories: Vec::new(),
            category_index: Map::default(),
            skipped: Obj::new(),
            notes: Vec::new(),
            walls: Vec::new(),
            wall_of: Map::default(),
            slabs: Vec::new(),
            slab_of: Map::default(),
            openings: Vec::new(),
            opening_host: Vec::new(),
            objects: Vec::new(),
            object_of: Map::default(),
            rooms: Vec::new(),
            boxes: 0,
            stand_ins: [0; 4],
            flights: false,
            wholes: Set::default(),
            hosted_by: Map::default(),
            holes: [0; 7],
            outlines: None,
            storey_at: Vec::new(),
            storeys: Vec::new(),
            csg_max,
            mat_count: 0,
        }
    }
}

pub fn key(i: usize) -> u64 {
    js::map_key(i as f64)
}

impl Build {
    /// category(e): Revit's category for the element's IFC class, numbered in the order first met.
    fn category(&mut self, e: &Value) -> Result<usize, Stop> {
        let ifc = str_or(e.get("ifc_type"), "");
        let pre = str_or(e.get("predefined_type"), "");
        let name = match category_by_key(&format!("{ifc}.{pre}")) {
            Some(n) => n.to_string(),
            None => match category_by_key(&ifc) {
                Some(n) => n.to_string(),
                None if !ifc.is_empty() => title(ifc.strip_prefix("IFC").unwrap_or(&ifc))?,
                None => "Other".to_string(),
            },
        };
        if let Some(&i) = self.category_index.get(&name) {
            return Ok(i);
        }
        let i = self.categories.len();
        self.categories.push(Obj::new().set("name", name.as_str()).into());
        self.category_index.insert(name, i);
        Ok(i)
    }

    fn skip(&mut self, kind: &str) {
        let n = match self.skipped.get(kind) {
            Some(Value::Num(n)) => *n,
            _ => 0.0,
        };
        self.skipped.put(kind.to_string(), n + 1.0);
    }

    /// outlineOf: the IFC opening of a door or window by its Element ID. The IFC text is needed the first time one is wanted.
    fn outline_of(&mut self, id: &str, ifc: Option<&str>) -> Result<Option<IfcOpening>, Stop> {
        if self.outlines.is_none() {
            let text = ifc.ok_or(Stop::NeedIfc)?;
            let (list, _) = openings::if_openings(text);
            let mut map = Map::default();
            for o in list {
                map.insert(o.element.clone(), o);
            }
            self.outlines = Some(map);
        }
        Ok(self.outlines.as_ref().and_then(|m| m.get(id)).cloned())
    }

    /// storey(e, z): the element's own storey, else the highest storey at or below its foot.
    fn storey(&self, e: &Value, z: f64) -> usize {
        if let Value::Num(n) = e.get("storey_index") {
            if let Some(i) = js::index_of(*n, self.storey_at.len()) {
                let _ = i;
                if n.trunc() == *n {
                    return self.storey_at[*n as usize];
                }
            }
        }
        let mut best = 0;
        for (i, s) in self.storeys.iter().enumerate() {
            if s.1 <= z + 1.0 {
                best = i;
            }
        }
        best
    }
}

/// CATEGORIES: Revit's category for an IFC class, or for the class with its predefined type.
pub fn category_by_key(key: &str) -> Option<&'static str> {
    Some(match key {
        "IFCWALL" => "Walls",
        "IFCCURTAINWALL" => "Curtain Walls",
        "IFCSLAB" => "Floors",
        "IFCSLAB.ROOF" => "Roofs",
        "IFCSLAB.LANDING" => "Stairs",
        "IFCSLAB.BASESLAB" => "Structural Foundations",
        "IFCROOF" => "Roofs",
        "IFCDOOR" => "Doors",
        "IFCWINDOW" => "Windows",
        "IFCCOLUMN" => "Columns",
        "IFCBEAM" => "Structural Framing",
        "IFCMEMBER" => "Structural Framing",
        "IFCMEMBER.MULLION" => "Curtain Wall Mullions",
        "IFCMEMBER.STRINGER" => "Stairs",
        "IFCPLATE" => "Curtain Panels",
        "IFCFOOTING" => "Structural Foundations",
        "IFCSTAIR" => "Stairs",
        "IFCSTAIRFLIGHT" => "Stairs",
        "IFCRAMP" => "Ramps",
        "IFCRAILING" => "Railings",
        "IFCCOVERING" => "Ceilings",
        "IFCCOVERING.INSULATION" => "Insulation",
        "IFCFURNITURE" => "Furniture",
        "IFCSYSTEMFURNITUREELEMENT" => "Furniture Systems",
        "IFCFLOWTERMINAL" => "Plumbing Fixtures",
        "IFCSANITARYTERMINAL" => "Plumbing Fixtures",
        "IFCWASTETERMINAL" => "Plumbing Fixtures",
        "IFCLIGHTFIXTURE" => "Lighting Fixtures",
        "IFCELECTRICAPPLIANCE" => "Electrical Equipment",
        "IFCAIRTERMINAL" => "Air Terminals",
        "IFCDUCTSEGMENT" => "Ducts",
        "IFCDUCTFITTING" => "Duct Fittings",
        "IFCPIPESEGMENT" => "Pipes",
        "IFCPIPEFITTING" => "Pipe Fittings",
        "IFCFIRESUPPRESSIONTERMINAL" => "Sprinklers",
        "IFCALARM" => "Fire Alarm Devices",
        "IFCTRANSPORTELEMENT" => "Elevators",
        "IFCSHADINGDEVICE" => "Shading Devices",
        "IFCREINFORCINGBAR" => "Structural Rebar",
        "IFCELEMENTASSEMBLY" => "Assemblies",
        "IFCELEMENTASSEMBLY.BEAM_GRID" => "Structural Beam Systems",
        "IFCELEMENTASSEMBLY.TRUSS" => "Structural Trusses",
        "IFCCABLECARRIERSEGMENT.CONDUITSEGMENT" => "Conduits",
        "IFCCABLECARRIERSEGMENT.CABLETRAYSEGMENT" => "Cable Trays",
        "IFCGEOGRAPHICELEMENT" => "Site",
        "IFCSPACE" => "Rooms",
        "IFCSPACE.NOTDEFINED" => "Spaces",
        "IFCBUILDINGELEMENTPROXY" => "Generic Models",
        _ => return None,
    })
}

/// gridDrawing: the file's grids as lines and their names, on storey 0 (pushes the "Grids" category).
pub fn grid_drawing(grids: &Value, categories: &mut Vec<Value>, notes: &mut Vec<String>) -> Vec<Value> {
    let n_ids = items(grids.get("ids")).len();
    if n_ids == 0 {
        return Vec::new();
    }
    let lines = items(grids.get("lines"));
    if !truthy(grids.get("complete")) {
        notes.push(format!("{} of the file's {} grids read, so none are drawn: a set with some missing would mislead", lines.len(), n_ids));
        return Vec::new();
    }
    let category = categories.len();
    categories.push(Obj::new().set("name", "Grids").into());
    let mut drawing = Vec::new();
    for g in lines.iter() {
        let (sx, sy) = pair(g.get("start"));
        let (ex, ey) = pair(g.get("end"));
        let a = (sx * FT, sy * FT);
        let b = (ex * FT, ey * FT);
        let len = js::hypot(&[b.0 - a.0, b.1 - a.1]);
        let len = if len == 0.0 || len.is_nan() { 1.0 } else { len };
        let dir = ((b.0 - a.0) / len, (b.1 - a.1) / len);
        drawing.push(
            Obj::new()
                .set("storey", 0.0)
                .set("category", category)
                .set("shape", Obj::new().set("kind", "line").set("a", pt_value(a.0, a.1)).set("b", pt_value(b.0, b.1)))
                .into(),
        );
        let at = (b.0 + dir.0 * GRID_TAG_GAP, b.1 + dir.1 * GRID_TAG_GAP);
        drawing.push(
            Obj::new()
                .set("storey", 0.0)
                .set("category", category)
                .set("shape", Obj::new().set("kind", "text").set("at", pt_value(at.0, at.1)).set("text", g.get("name").clone()).set("height", GRID_TAG_HEIGHT))
                .into(),
        );
    }
    drawing
}

/// Whether two of the levels read sit at one elevation (within 1e-6 ft).
pub fn levels_clash(levels: &[Value]) -> bool {
    let mut e: Vec<f64> = levels.iter().map(|l| jn(l.get("elevation_feet"))).collect();
    js::sort_by(&mut e, |a, b| a - b);
    (1..e.len()).any(|i| (e[i] - e[i - 1]).abs() < 1e-6)
}

/// storeysOf: rvt-rs's building storeys when it gives any, else the levels read from the records (name, elevation in ft).
pub fn storeys_of(model: &Value, levels: &Value) -> Vec<(Value, f64)> {
    let bs = items(model.get("building_storeys"));
    if !bs.is_empty() {
        return bs.iter().map(|s| (s.get("name").clone(), jn(s.get("elevation_feet")))).collect();
    }
    let read = if nullish(levels) { Vec::new() } else { list(levels.get("levels")) };
    if read.is_empty() || levels_clash(&read) {
        return vec![(Value::Str("Level 1".into()), 0.0)];
    }
    let mut out: Vec<(Value, f64)> = read.iter().map(|l| (l.get("name").clone(), jn(l.get("elevation_feet")))).collect();
    if !out.iter().any(|l| l.1.abs() < 1e-6) {
        out.push((Value::Str("Level 1".into()), 0.0));
    }
    js::sort_by(&mut out, |a, b| a.1 - b.1);
    out
}

/// The count as toLocaleString("en") gives it: thousands grouped with commas.
pub fn grouped(k: f64) -> String {
    if !k.is_finite() {
        return js::num_to_string(k);
    }
    let digits = format!("{}", k.abs().trunc() as u64);
    let mut out = String::new();
    for (i, ch) in digits.chars().enumerate() {
        if i > 0 && (digits.len() - i) % 3 == 0 {
            out.push(',');
        }
        out.push(ch);
    }
    if k < 0.0 {
        format!("-{out}")
    } else {
        out
    }
}

/// The bodies of the glTF's parts by their entity index (revitBuilding's `bodies`).
fn bodies_by_entity(parts: &[rodeo_gltf::read::Part]) -> Map<u64, Vec<Value>> {
    let mut out: Map<u64, Vec<Value>> = Map::default();
    for part in parts {
        let index = match part.extras.as_deref() {
            Some(e) => e.get("entityIndex"),
            None => &Value::Undefined,
        };
        // a part's faces are its corners' x, y, z, nine a triangle, held flat: made flat as rvt-rs draws them, with
        // the same numbers in the same order as before
        if nullish(index) || part.xyz.is_empty() {
            continue;
        }
        let Value::Num(idx) = index else { continue };
        let tris = part.xyz.len() / 9;
        let mut xyz = vec![0.0; tris * 9];
        for (fv, out) in part.xyz.chunks_exact(9).zip(xyz.chunks_exact_mut(9)) {
            for k in (0..9).step_by(3) {
                out[k] = fv[k] * 1000.0;
                out[k + 1] = -fv[k + 2] * 1000.0;
                out[k + 2] = fv[k + 1] * 1000.0;
            }
        }
        let starts: Vec<u32> = (0..=tris).map(|i| (i * 9) as u32).collect();
        let color: Option<Value> = part.color.map(|c| Obj::new().set("r", c.r).set("g", c.g).set("b", c.b).into());
        let mut body = Obj::new().set("xyz", Value::F64s(xyz)).set("starts", Value::U32s(starts));
        if let Some(c) = color {
            body.put("color", c);
        }
        // glass and the like: how see-through the file's material is (Body's opacity is out of 100)
        if let Some(o) = part.opacity {
            body.put("opacity", js::round(100.0 * o));
        }
        out.entry(js::map_key(*idx)).or_default().push(body.into());
    }
    out
}

/// A host index: a whole, non-negative number.
fn host_index(v: &Value) -> Option<usize> {
    match v {
        Value::Num(n) if n.trunc() == *n && *n >= 0.0 => Some(*n as usize),
        _ => None,
    }
}

/// One door or window's cut in a wall drawn as a body: its box as it stands, and the box it cuts.
pub struct CutOpening {
    pub bx: WallBox,
    pub cutter: WallBox,
    pub from_ifc: bool,
}

/// cutBodyWall's result: the bodies, and what became of each opening.
pub struct BodyWallCuts {
    pub bodies: Vec<Value>,
    pub holed: u64,
    pub cut: u64,
    pub from_ifc: u64,
    pub failed: u64,
    pub partly: u64,
}

/// cutBodyWall: the solid openings of a wall drawn as a body, cut together in one subtraction, or none when it fails.
pub fn cut_body_wall(bodies: &[Value], frame: &WallFrame, cut: &[CutOpening], max: f64) -> BodyWallCuts {
    let mut out = BodyWallCuts { bodies: bodies.to_vec(), holed: 0, cut: 0, from_ifc: 0, failed: 0, partly: 0 };
    let parts: Vec<Vec<f64>> = bodies.iter().map(triangulate_body).collect();
    let all: Vec<f64> = parts.iter().flatten().copied().collect();
    let mut solid: Vec<&CutOpening> = Vec::new();
    for o in cut {
        let rays = openings::hole_rays(&all, frame, &o.bx);
        if rays.iter().all(|r| *r == 0.0) {
            out.holed += 1;
        } else if rays.iter().any(|r| *r == 0.0) {
            out.partly += 1;
        } else {
            solid.push(o);
        }
    }
    if solid.is_empty() {
        return out;
    }
    let cutters: Vec<f64> = solid.iter().flat_map(|o| openings::box_triangles(frame, &o.cutter)).collect();
    let next = cut_parts(bodies, &parts, &cutters, max);
    let failed = match &next {
        None => true,
        Some(n) => {
            let flat: Vec<f64> = n.iter().flat_map(triangulate_body).collect();
            solid.iter().any(|o| openings::hole_rays(&flat, frame, &o.bx).iter().any(|r| *r != 0.0))
        }
    };
    if failed {
        out.failed = solid.len() as u64;
        return out;
    }
    out.bodies = next.unwrap_or_default();
    out.cut = solid.len() as u64;
    out.from_ifc = solid.iter().filter(|o| o.from_ifc).count() as u64;
    out
}

/// The corners' extent of a triangle soup, per axis.
fn bounds(tris: &[f64]) -> ([f64; 3], [f64; 3]) {
    let mut lo = [f64::INFINITY; 3];
    let mut hi = [f64::NEG_INFINITY; 3];
    for (k, &v) in tris.iter().enumerate() {
        lo[k % 3] = js::min(lo[k % 3], v);
        hi[k % 3] = js::max(hi[k % 3], v);
    }
    (lo, hi)
}

fn reaches(a: &([f64; 3], [f64; 3]), b: &([f64; 3], [f64; 3])) -> bool {
    (0..3).all(|c| a.0[c] <= b.1[c] + 1.0 && b.0[c] <= a.1[c] + 1.0)
}

/// cutParts: each body with the cutter taken from every part it reaches; None when a part can't be cut.
pub fn cut_parts(bodies: &[Value], parts: &[Vec<f64>], cutter: &[f64], max: f64) -> Option<Vec<Value>> {
    let bx = bounds(cutter);
    let mut next = Vec::new();
    for (k, body) in bodies.iter().enumerate() {
        let tris = &parts[k];
        if tris.is_empty() || !reaches(&bounds(tris), &bx) {
            next.push(body.clone());
            continue;
        }
        if !openings::is_closed(tris) {
            return None;
        }
        let cos = js::cos(20.0 * std::f64::consts::PI / 180.0);
        let res = rodeo_csg::subtract(tris, &[cutter], max, cos)?;
        let tris = res.triangles.len() / 9;
        if tris > 0 {
            let starts: Vec<u32> = (0..=tris).map(|i| (i * 9) as u32).collect();
            next.push(with_flat(body, res.triangles[..tris * 9].to_vec(), starts));
        }
    }
    Some(next)
}

/// subtractFrom: the bodies with a closed cutter taken out of every part it reaches.
pub fn subtract_from(bodies: &[Value], cutter: &[f64], max: f64) -> Option<Vec<Value>> {
    let parts: Vec<Vec<f64>> = bodies.iter().map(triangulate_body).collect();
    cut_parts(bodies, &parts, cutter, max)
}

/// The body list of an entity (undefined when it has none), by its index.
pub fn bodies_for<'b>(b: &'b Build, i: usize) -> Option<&'b Vec<Value>> {
    b.bodies.get(&key(i))
}

/// holesIn: a wall drawn as a body, with each door or window in it cut as a hole where its body has none.
pub fn holes_in(b: &mut Build, ifc: Option<&str>, wall: usize, e: &Value, drawn: Vec<Value>, boxed: bool) -> Result<Vec<Value>, Stop> {
    let Some(doors) = b.hosted_by.get(&key(wall)).cloned() else { return Ok(drawn) };
    let frame = if boxed { None } else { openings::wall_frame_of(e) };
    let frame = match frame {
        Some(f) if !drawn.is_empty() => f,
        _ => {
            b.holes[3] += doors.len() as u64;
            return Ok(drawn);
        }
    };
    let wall_tris: Vec<f64> = drawn.iter().flat_map(|b| triangulate_body(b)).collect();
    // what each door needs, worked out before anything is counted: where an outline is wanted and the IFC text is not
    // yet here, the pass stops (NeedIfc) with nothing changed, so it can be begun again with the text
    let mut plan: Vec<(usize, Option<(WallBox, bool)>)> = Vec::new();
    for d in doors {
        let door_faces: Vec<Vec<f64>> = b.bodies.get(&key(d)).map(|v| v.iter().flat_map(faces_of_body).collect()).unwrap_or_default();
        let found = openings::opening_box_in(&frame, &door_faces).map(|bx| (bx, openings::hole_rays(&wall_tris, &frame, &bx).iter().all(|r| *r != 0.0)));
        plan.push((d, found));
    }
    if ifc.is_none() && b.outlines.is_none() && plan.iter().any(|(_, f)| matches!(f, Some((_, true)))) {
        return Err(Stop::NeedIfc);
    }
    let mut cuts: Vec<CutOpening> = Vec::new();
    for (d, found) in plan {
        let Some((bx, stopped)) = found else {
            b.holes[3] += 1;
            continue;
        };
        let id = split_of(&b.ents[d])[2].clone();
        let outline = if stopped { b.outline_of(&id, ifc)? } else { None };
        cuts.push(match outline {
            Some(o) => CutOpening { bx, cutter: openings::outline_in(&frame, &o.corners), from_ifc: true },
            None => CutOpening { bx, cutter: bx, from_ifc: false },
        });
    }
    let r = cut_body_wall(&drawn, &frame, &cuts, b.csg_max);
    b.holes[0] += r.holed;
    b.holes[1] += r.cut;
    b.holes[2] += r.from_ifc;
    b.holes[4] += r.failed;
    b.holes[6] += r.partly;
    Ok(r.bodies)
}

/// properties: the element's Revit parameters and the property sets rvt-rs files for it (propertiesOf).
pub fn properties_of(ents: &[Value], extra: &Map<u64, Vec<usize>>, e: &Value, i: usize) -> Obj {
    let mut sets = Obj::new();
    let [family, typ, _] = split_of(e);
    let mut revit: Vec<Value> = Vec::new();
    if !family.is_empty() {
        revit.push(Obj::new().set("name", "Family").set("kind", "text").set("value", family.as_str()).into());
    }
    if !typ.is_empty() {
        revit.push(Obj::new().set("name", "Type").set("kind", "text").set("value", typ.as_str()).into());
    }
    let id = element_id(e);
    if !id.is_empty() {
        revit.push(Obj::new().set("name", "Element ID").set("kind", "integer").set("value", js::to_number(&id)).into());
    }
    for p in items(e.get("property_set").get("properties")).iter() {
        let name = str_or(p.get("name"), "undefined");
        if reading_note(&name) || name == "FamilyName" || name == "TypeName" {
            continue;
        }
        if let Some(v) = property(&name, p.get("value")) {
            revit.push(v);
        }
    }
    if !revit.is_empty() {
        sets.put("Revit", Value::Arr(revit));
    }
    for &k in extra.get(&key(i)).map(|v| v.as_slice()).unwrap_or(&[]) {
        let s = ents[k].get("set");
        let props: Vec<Value> = items(s.get("properties")).iter().filter_map(|p| property(&str_or(p.get("name"), "undefined"), p.get("value"))).collect();
        let raw = str_or(s.get("name"), "undefined");
        let name = if raw.starts_with("Pset_") || raw.starts_with("Qto_") { raw } else { format!("Revit {raw}") };
        if !props.is_empty() {
            let mut all = match sets.get(&name) {
                Some(Value::Arr(a)) => a.clone(),
                _ => Vec::new(),
            };
            all.extend(props);
            sets.put(name, Value::Arr(all));
        }
    }
    sets
}

/// The category names of the built list, by index (for a skip's note).
fn category_name_lower(b: &Build, c: usize) -> String {
    match b.categories.get(c).map(|o| o.get("name").clone()) {
        Some(Value::Str(s)) => s.to_ascii_lowercase(),
        _ => String::new(),
    }
}

/// The per-element pass (the forEach body of revitBuildingVoids) for entity `i`.
fn entity(b: &mut Build, ifc: Option<&str>, i: usize, e: &Value) -> Result<(), Stop> {
    let props = items(e.get("property_set").get("properties"));
    let is_name = |p: &Value, n: &str| matches!(p.get("name"), Value::Str(s) if s == n);
    let source = props.iter().find(|p| is_name(p, "BodySource")).map(|p| p.get("value").get("value").clone()).unwrap_or(Value::Undefined);
    let profiled = props.iter().any(|p| is_name(p, "ProfileResolved") && matches!(p.get("value").get("value"), Value::Bool(true)));
    let loc = e.get("location_feet");
    let loc_on = truthy(loc);
    let (lx, ly) = (nz(&pair_item(loc, 0)), nz(&pair_item(loc, 1)));
    let z = nz(&pair_item(loc, 2)) * FT;
    let storey = b.storey(e, z);
    let category = b.category(e)?;
    let base_props = properties_of(&b.ents, &b.extra_sets, e, i);
    let mut base = Obj::new()
        .set("storey", storey as f64)
        .set("category", category)
        .set("name", "")
        .set("type", split_of(e)[1].as_str())
        .set("properties", Value::Obj(base_props.0.clone()));
    if !nullish(e.get("material_index")) {
        if let Value::Num(m) = e.get("material_index") {
            if js::index_of(*m, b.mat_count).is_some() {
                base.put("material", *m);
            }
        }
    }
    let ty = match e.get("ifc_type") {
        Value::Str(s) => s.clone(),
        _ => String::new(),
    };
    let predef = match e.get("predefined_type") {
        Value::Str(s) => s.clone(),
        _ => String::new(),
    };
    let src_text = js_str(&source);
    let boxed = matches!(&source, Value::Str(s) if s.contains("box")) && !profiled && ty != "IFCSPACE";
    if boxed {
        b.boxes += 1;
    }
    let ex = e.get("extrusion");
    let turn = nz(e.get("rotation_radians"));
    let placed = |x: f64, y: f64| -> (f64, f64) {
        (
            (lx + x * js::cos(turn) - y * js::sin(turn)) * FT,
            (ly + x * js::sin(turn) + y * js::cos(turn)) * FT,
        )
    };
    let ex_w = jn(ex.get("width_feet"));
    let ex_d = jn(ex.get("depth_feet"));
    let ex_h = jn(ex.get("height_feet"));
    let own_thickness_prop = props.iter().find(|p| is_name(p, "Thickness")).map(|p| p.get("value").get("value").clone());

    // a wall, drawn as a Rodeo wall along its profile's longer side when it is a box rather than a solid
    if ty == "IFCWALL" && truthy(ex) && loc_on && !truthy(e.get("solid_shape")) && !(src_text.contains("arc") || src_text.contains("tapered")) {
        let along_x = ex_w >= ex_d;
        let length = js::max(ex_w, ex_d);
        let across = js::min(ex_w, ex_d);
        let thickness = match own_thickness_prop {
            Some(Value::Num(n)) if n > 0.0 => n,
            _ => across,
        };
        if across <= thickness + SLANT_SLACK && length > 0.0 && thickness > 0.0 {
            let half = length / 2.0;
            let (start, end) = if along_x { (placed(-half, 0.0), placed(half, 0.0)) } else { (placed(0.0, -half), placed(0.0, half)) };
            let mut wall = base.clone();
            wall.put("start", pt_value(start.0, start.1));
            wall.put("end", pt_value(end.0, end.1));
            wall.put("thickness", thickness * FT);
            wall.put("bottom", z);
            wall.put("height", ex_h * FT);
            if let Some(c) = components_of(e, &b.layer_sets, thickness) {
                wall.put("components", c);
            }
            b.wall_of.insert(key(i), b.walls.len());
            b.walls.push(wall);
            return Ok(());
        }
    }

    // a floor or roof (not a roof slab) drawn from its outline; a pile cap known only by its box is no slab
    if ty == "IFCSLAB" && truthy(ex) && loc_on && !truthy(e.get("solid_shape")) && predef != "ROOF" && !(boxed && predef == "BASESLAB") {
        if let Some(outline) = profile_outline(ex.get("profile_override"), ex_w, ex_d) {
            let mut slab = base.clone();
            let pts: Vec<Value> = outline.iter().map(|&(x, y)| {
                let p = placed(x, y);
                pt_value(p.0, p.1)
            }).collect();
            slab.put("outline", Value::Arr(pts));
            slab.put("bottom", z);
            slab.put("thickness", ex_h * FT);
            if let Some(c) = components_of(e, &b.layer_sets, ex_h) {
                slab.put("components", c);
            }
            b.slab_of.insert(key(i), b.slabs.len());
            b.slabs.push(slab);
            return Ok(());
        }
    }

    // a room: its outline and name, never its box
    if ty == "IFCSPACE" {
        let profile = if truthy(ex) && loc_on { profile_outline(ex.get("profile_override"), ex_w, ex_d) } else { None };
        let bx = bodies_for(b, i).and_then(|bs| plan_box(bs));
        let outline: Option<Vec<(f64, f64)>> = match profile {
            Some(p) => Some(p.iter().map(|&(x, y)| placed(x, y)).collect()),
            None => bx.map(|(x0, y0, x1, y1)| vec![(x0, y0), (x1, y0), (x1, y1), (x0, y1)]),
        };
        match outline {
            Some(outline) => {
                let sets: Vec<&Value> = b.extra_sets.get(&key(i)).map(|v| v.iter().map(|&k| b.ents[k].get("set")).collect()).unwrap_or_default();
                let (number, name) = room_names(e, Some(sets.as_slice()));
                let height = if truthy(ex) && ex_h > 0.0 { ex_h * FT } else { 0.0 };
                let room = Obj::new()
                    .set("storey", storey as f64)
                    .set("category", category)
                    .set("outline", Value::Arr(outline.iter().map(|&(x, y)| pt_value(x, y)).collect()))
                    .set("name", name.as_str())
                    .set("number", number.as_str())
                    .set("height", height)
                    .set("properties", base.get("properties").cloned().unwrap_or(Value::Undefined));
                b.rooms.push(room.into());
            }
            None => b.skip("rooms without an outline"),
        }
        return Ok(());
    }

    // an opening is the hole in its host, not a body of its own
    if ty == "IFCOPENINGELEMENT" {
        return Ok(());
    }

    // RPC entourage: a tree, person or car drawn as a stand-in filling its box
    let dims = if truthy(ex) { Some([ex_w, ex_d, ex_h]) } else { None };
    let kind = if boxed { entourage(&str_or(e.get("name"), ""), dims) } else { None };
    let own_bodies: Option<Vec<Value>> = bodies_for(b, i).cloned();
    let stood: Option<Vec<Value>> = match kind {
        Some("tree") => stand::tree(&own_bodies.clone().unwrap_or_default()),
        Some(k) if truthy(ex) && loc_on => {
            let parts = if k == "person" { stand::person(ex_w * FT, ex_d * FT, ex_h * FT) } else { stand::car(ex_w * FT, ex_d * FT, ex_h * FT) };
            Some(
                parts
                    .into_iter()
                    .map(|(faces, color)| {
                        let moved: Vec<Vec<f64>> = faces
                            .iter()
                            .map(|f| {
                                let mut out = Vec::with_capacity(f.len());
                                let mut k2 = 0;
                                while k2 < f.len() {
                                    let p = placed(f[k2] / FT, f[k2 + 1] / FT);
                                    out.push(p.0);
                                    out.push(p.1);
                                    out.push(z + f[k2 + 2]);
                                    k2 += 3;
                                }
                                out
                            })
                            .collect();
                        body_value(moved, Some(color), false)
                    })
                    .collect(),
            )
        }
        _ => None,
    };
    if let (Some(_), Some(k)) = (&stood, kind) {
        b.boxes -= 1;
        b.stand_ins[match k {
            "tree" => 0,
            "person" => 1,
            _ => 2,
        }] += 1;
    }
    let own: Vec<Value> = match stood {
        Some(s) => s,
        None if boxed => own_bodies.unwrap_or_default().iter().map(with_box).collect(),
        None => own_bodies.unwrap_or_default(),
    };
    if own.is_empty() {
        if boxed {
            b.boxes -= 1;
        }
        // curtain walls are drawn by their panels and mullions, a stair by its flights and landings, and any other whole by its parts
        if ty != "IFCCURTAINWALL" && !(ty == "IFCSTAIR" && b.flights) && !b.wholes.contains(&key(i)) {
            let msg = format!("{} without a body", category_name_lower(b, category));
            b.skip(&msg);
        }
        return Ok(());
    }

    // its family and type, and where its own frame lies, so those can be one symbol
    let [family, typ, _] = split_of(e);
    let type_key = [family, typ].into_iter().filter(|s| !s.is_empty()).collect::<Vec<String>>().join(": ");
    let mut rec = base.clone();
    if !type_key.is_empty() && loc_on && !boxed {
        rec.put("typeKey", type_key.as_str());
        rec.put(
            "placement",
            Obj::new().set("at", Obj::new().set("x", jn(&pair_item(loc, 0)) * FT).set("y", jn(&pair_item(loc, 1)) * FT).set("z", z)).set("turn", turn),
        );
    }
    if (ty == "IFCDOOR" || ty == "IFCWINDOW") && truthy(ex) && loc_on {
        let host = match e.get("host_element_index") {
            Value::Num(n) => Some(*n),
            _ => None,
        };
        b.opening_host.push(host);
        let at = placed(0.0, 0.0);
        rec.put("kind", if ty == "IFCDOOR" { "door" } else { "window" });
        rec.put("at", pt_value(at.0, at.1));
        rec.put("width", ex_w * FT);
        rec.put("height", ex_h * FT);
        rec.put("sill", z);
        rec.put("bodies", Value::Arr(own));
        b.openings.push(rec);
        return Ok(());
    }
    let bodies = if ty == "IFCWALL" { holes_in(b, ifc, i, e, own, boxed)? } else { own };
    rec.put("bodies", Value::Arr(bodies));
    b.object_of.insert(key(i), b.objects.len());
    b.objects.push(rec);
    Ok(())
}

/// The result of a run: the model and what became of each VoidOpening.
pub struct Run {
    pub model: Value,
    pub voids: Vec<voids::VoidRec>,
}

/// What the first pass makes that the last one needs: the notes so far, the materials, the grids, the file's name, whether
/// the read was plain, the notes of the file's warnings and phases (which come last) and the project's name value.
pub struct Pre {
    notes: Vec<String>,
    materials: Vec<Value>,
    grids: Value,
    file_name: String,
    plain: bool,
    tail: Vec<String>,
    project_name: Value,
}

/// A run between its two passes: the build as it stands at entity `at`, where the IFC text is first wanted.
pub struct Held {
    b: Build,
    at: usize,
    pre: Pre,
}

/// A run begun: its answer, or the state that waits for the IFC text (`finish`).
pub enum Begun {
    Done(Run),
    Waiting(Held),
}

thread_local! {
    /// The run that asked for the IFC text, with whether it is op 71's (which also gives its voids); op 65 finishes it.
    pub static WAITING: RefCell<Option<(bool, Held)>> = const { RefCell::new(None) };
}

/// A field moved out of an object, leaving Undefined, so a read's big lists are moved and not copied.
fn take_field(v: &mut Value, key: &str) -> Value {
    match v {
        Value::Obj(kv) => kv.iter_mut().find(|(k, _)| k.as_str() == key).map_or(Value::Undefined, |(_, x)| x.take()),
        _ => Value::Undefined,
    }
}

/// The items of a list, moved out (the packed numbers as numbers, as `items` reads them).
fn owned_items(v: Value) -> Vec<Value> {
    match v {
        Value::Arr(items) => items,
        Value::Nums(n) | Value::F64s(n) => n.into_iter().map(Value::Num).collect(),
        _ => Vec::new(),
    }
}

/// revitBuildingVoids's entity loop from entity `from`: Ok(None) once every element is made, else Ok(Some(i)) where the IFC
/// text is first wanted, with entity i left uncounted (so the loop can begin again there).
fn make_entities(b: &mut Build, ifc: Option<&str>, from: usize) -> Result<Option<usize>, Stop> {
    let ents = b.ents.clone();
    for (i, e) in ents.iter().enumerate().skip(from) {
        if js_str(e.get("kind")) != "BuildingElement" {
            continue;
        }
        let (boxes, stand_ins) = (b.boxes, b.stand_ins);
        match entity(b, ifc, i, e) {
            Ok(()) => {}
            Err(Stop::NeedIfc) => {
                b.boxes = boxes;
                b.stand_ins = stand_ins;
                return Ok(Some(i));
            }
            Err(stop) => return Err(stop),
        }
    }
    Ok(None)
}

/// revitBuildingVoids, first pass: the model's records made as far as the IFC text is needed. `Done` is the answer; `Waiting`
/// is the state `finish` takes the text into, so the file is read once rather than again from the start.
pub fn begin(mut read: Value, file_name: &str, grids: Value, levels: &Value, ifc: Option<&str>, csg_max: f64) -> Result<Begun, Stop> {
    let plain = truthy(read.get("plain"));
    let mut tail: Vec<String> = Vec::new();
    for w in items(read.get("diagnostics").get("warnings")).iter() {
        let s = js_str(&w);
        let l = s.to_ascii_lowercase();
        if l.contains("not read whole") || l.contains("resource limit") {
            tail.push(s);
        }
    }
    let phases: Vec<String> = items(read.get("phases")).iter().map(|p| if truthy(p.get("name")) { js_str(p.get("name")) } else { format!("phase {}", js_str(p.get("id"))) }).collect();
    if phases.len() > 1 {
        tail.push(format!(
            "the project has {} phases ({}); the drawing shows the last, {}, and leaves out what exists only in the others",
            phases.len(),
            phases.join(", "),
            phases[phases.len() - 1]
        ));
    }
    let glb = read.get("glb").as_bytes().unwrap_or(&[]);
    let parts = match rodeo_gltf::read::read_parts(glb, None, true) {
        Ok(v) => v,
        Err(m) => return Err(Stop::Ts(m)),
    };
    let bodies = bodies_by_entity(&parts);
    let mut model = take_field(&mut read, "model");
    let ents: Rc<Vec<Value>> = Rc::new(owned_items(take_field(&mut model, "entities")));
    let mut notes: Vec<String> = Vec::new();
    let mat_count = items(model.get("materials")).len();

    // the storeys: named Level i+1 where unnamed, sorted by elevation (a NaN comparison counts as equal)
    let raw = storeys_of(&model, levels);
    let mut storeys: Vec<(Value, f64, usize)> = raw.iter().enumerate().map(|(i, (name, elev))| (name.clone(), elev * FT, i)).collect();
    for (i, s) in storeys.iter_mut().enumerate() {
        if !truthy(&s.0) {
            s.0 = Value::Str(format!("Level {}", i + 1));
        }
    }
    if items(model.get("building_storeys")).is_empty() && truthy(levels) {
        let lv = items(levels.get("levels"));
        let records = nz(levels.get("records"));
        if !lv.is_empty() && levels_clash(&lv) {
            notes.push(format!("{} levels read from the records, two of them at one elevation, so they are not used: one Level 1 at zero", lv.len()));
        } else if !lv.is_empty() {
            let text: Vec<String> = lv.iter().map(|l| format!("{} at {} m", js_str(l.get("name")), js::to_fixed(jn(l.get("elevation_feet")) * 304.8 / 1000.0, 3))).collect();
            notes.push(format!(
                "{} {} read from the records ({}) of the file's {} Level records; the rest are not read",
                lv.len(),
                if lv.len() == 1 { "level" } else { "levels" },
                text.join(", "),
                js::num_to_string(records)
            ));
        } else {
            notes.push(format!(
                "no level read from the records ({} {} in the file): one Level 1 at zero",
                js::num_to_string(records),
                if records == 1.0 { "Level record" } else { "Level records" }
            ));
        }
    }
    let mut order: Vec<(usize, f64)> = storeys.iter().enumerate().map(|(p, s)| (p, s.1)).collect();
    js::sort_by(&mut order, |a, b| a.1 - b.1);
    let sorted: Vec<(Value, f64, usize)> = order.iter().map(|&(p, _)| storeys[p].clone()).collect();
    let mut storey_at = vec![0usize; sorted.len()];
    for (pos, s) in sorted.iter().enumerate() {
        storey_at[s.2] = pos;
    }

    let materials: Vec<Value> = items(model.get("materials"))
        .iter()
        .map(|m| {
            let mut o = Obj::new().set("name", m.get("name").clone());
            if !nullish(m.get("color_packed")) {
                o.put("color", packed(jn(m.get("color_packed"))));
            }
            let tr = m.get("transparency");
            if truthy(tr) {
                o.put("transparency", js::min(1.0, js::max(0.0, jn(tr))));
            }
            o.into()
        })
        .collect();

    let mut extra_sets: Map<u64, Vec<usize>> = Map::default();
    for (k, e) in ents.iter().enumerate() {
        if js_str(e.get("kind")) == "ElementPropertySet" && truthy(e.get("set")) {
            if let Value::Num(el) = e.get("element") {
                extra_sets.entry(js::map_key(*el)).or_default().push(k);
            }
        }
    }

    let flights = ents.iter().any(|e| matches!(e.get("ifc_type"), Value::Str(s) if s == "IFCSTAIRFLIGHT"));

    // a sloped glazing's panels, a beam system's beams: the elements that are drawn by their parts
    let mut wholes: Set<u64> = Set::default();
    for e in ents.iter() {
        if js_str(e.get("kind")) != "Aggregate" {
            continue;
        }
        if let Value::Num(whole) = e.get("whole") {
            if items(e.get("parts")).iter().any(|p| matches!(p, Value::Num(p) if bodies.contains_key(&js::map_key(*p)))) {
                wholes.insert(js::map_key(*whole));
            }
        }
    }

    // the doors and windows each wall hosts (by the wall's entity index)
    let mut hosted_by: Map<u64, Vec<usize>> = Map::default();
    for (i, e) in ents.iter().enumerate() {
        if js_str(e.get("kind")) != "BuildingElement" {
            continue;
        }
        let ty = js_str(e.get("ifc_type"));
        if !(ty == "IFCDOOR" || ty == "IFCWINDOW") || nullish(e.get("host_element_index")) {
            continue;
        }
        let host = nz(e.get("host_element_index"));
        let is_wall = js::index_of(host, ents.len()).is_some_and(|h| js_str(ents[h].get("ifc_type")) == "IFCWALL");
        if is_wall {
            hosted_by.entry(js::map_key(host)).or_default().push(i);
        }
    }

    let mut b = Build {
        ents,
        layer_sets: take_field(&mut model, "material_layer_sets"),
        extra_sets,
        bodies,
        categories: Vec::new(),
        category_index: Map::default(),
        skipped: Obj::new(),
        notes: Vec::new(),
        walls: Vec::new(),
        wall_of: Map::default(),
        slabs: Vec::new(),
        slab_of: Map::default(),
        openings: Vec::new(),
        opening_host: Vec::new(),
        objects: Vec::new(),
        object_of: Map::default(),
        rooms: Vec::new(),
        boxes: 0,
        stand_ins: [0; 4],
        flights,
        wholes,
        hosted_by,
        holes: [0; 7],
        outlines: None,
        storey_at,
        storeys: sorted,
        csg_max,
        mat_count,
    };
    let pre = Pre {
        notes,
        materials,
        grids,
        file_name: file_name.to_string(),
        plain,
        tail,
        project_name: take_field(&mut model, "project_name"),
    };
    match make_entities(&mut b, ifc, 0)? {
        Some(at) => Ok(Begun::Waiting(Held { b, at, pre })),
        None => finish_run(b, pre).map(Begun::Done),
    }
}

/// revitBuildingVoids, second pass: the IFC text is here, so the entity the first pass stopped at is made, and the rest.
pub fn finish(held: Held, ifc: &str) -> Result<Run, Stop> {
    let Held { mut b, at, pre } = held;
    make_entities(&mut b, Some(ifc), at)?;
    finish_run(b, pre)
}

/// The rest of revitBuildingVoids once every element is made: openings, cuts, voids, notes and the model.
fn finish_run(mut b: Build, pre: Pre) -> Result<Run, Stop> {
    let Pre { mut notes, materials, grids, file_name, plain, tail, project_name } = pre;
    let ents_rc = b.ents.clone();
    let ents: &[Value] = &ents_rc;
    // a door or window in a wall: the opening it cuts, from the wall's body within its thickness
    for k in 0..b.openings.len() {
        let Some(h) = b.opening_host[k] else { continue };
        let Some(&w) = b.wall_of.get(&key_f(h)) else { continue };
        let wall = b.walls[w].clone();
        let (sx, sy) = pt_of(wall.get("start").unwrap_or(&UNDEF));
        let (ex, ey) = pt_of(wall.get("end").unwrap_or(&UNDEF));
        let thick = jn(wall.get("thickness").unwrap_or(&UNDEF));
        let len = js::hypot(&[ex - sx, ey - sy]);
        let u = ((ex - sx) / len, (ey - sy) / len);
        let o = b.openings[k].clone();
        // (along, z, inside the wall's thickness)
        let mut corners: Vec<(f64, f64, bool)> = Vec::new();
        for bd in items(o.get("bodies").unwrap_or(&UNDEF)).iter() {
            for f in faces_of_body(&bd) {
                let mut q = 0;
                while q < f.len() {
                    let dx = f[q] - sx;
                    let dy = f[q + 1] - sy;
                    let along = dx * u.0 + dy * u.1;
                    let inwall = (dy * u.0 - dx * u.1).abs() <= thick / 2.0 + 1.0;
                    corners.push((along, f[q + 2], inwall));
                    q += 3;
                }
            }
        }
        let any_in = corners.iter().any(|c| c.2);
        let (mut a0, mut a1, mut z0, mut z1) = (f64::INFINITY, f64::NEG_INFINITY, f64::INFINITY, f64::NEG_INFINITY);
        for c in corners.iter().filter(|c| !any_in || c.2) {
            a0 = js::min(a0, c.0);
            a1 = js::max(a1, c.0);
            z0 = js::min(z0, c.1);
            z1 = js::max(z1, c.1);
        }
        let width = jn(o.get("width").unwrap_or(&UNDEF));
        let sill = jn(o.get("sill").unwrap_or(&UNDEF));
        let height = jn(o.get("height").unwrap_or(&UNDEF));
        let at = pt_of(o.get("at").unwrap_or(&UNDEF));
        if !(a1 > a0 && z1 > z0) {
            let along = (at.0 - sx) * u.0 + (at.1 - sy) * u.1;
            a0 = along - width / 2.0;
            a1 = along + width / 2.0;
            z0 = sill;
            z1 = sill + height;
        }
        let mid = (a0 + a1) / 2.0;
        let op = &mut b.openings[k];
        op.put("wall", w as f64);
        op.put("at", pt_value(sx + u.0 * mid, sy + u.1 * mid));
        op.put("width", a1 - a0);
        op.put("sill", z0);
        op.put("height", z1 - z0);
    }
    // a door or window drawn as its box is drawn as a plain panel in its wall instead
    for k in 0..b.openings.len() {
        let o = &b.openings[k];
        let Some(w) = o.get("wall").and_then(|v| if let Value::Num(n) = v { Some(*n as usize) } else { None }) else { continue };
        let has_box = items(o.get("bodies").unwrap_or(&UNDEF)).iter().any(|bd| truthy(bd.get("box")));
        if !has_box || !(jn(o.get("height").unwrap_or(&UNDEF)) > 0.0) {
            continue;
        }
        let panel = panel_in(o, &b.walls[w]);
        b.openings[k].put("bodies", Value::Arr(vec![panel]));
        b.stand_ins[3] += 1;
        b.boxes -= 1;
    }

    // a wall's edited elevation profile, and each opening Revit cuts in a wall: holes in the Rodeo walls
    let mut cuts_left = 0i64;
    for e in ents {
        let kind = js_str(e.get("kind"));
        if kind != "WallProfileOpening" && kind != "WallCutOpening" {
            continue;
        }
        let outline = items(e.get("outline_feet"));
        if !matches!(e.get("outline_feet"), Value::Arr(_)) || outline.len() < 3 {
            continue;
        }
        let host = host_index(e.get("host"));
        let w = host.and_then(|h| b.wall_of.get(&key(h)).copied());
        let host_e = host.and_then(|h| ents.get(h));
        let host_loc = host_e.map(|h| h.get("location_feet").clone()).unwrap_or(Value::Undefined);
        let (Some(w), Some(host_e), true) = (w, host_e, truthy(&host_loc)) else {
            cuts_left += 1;
            continue;
        };
        let wall = b.walls[w].clone();
        let (sx, sy) = pt_of(wall.get("start").unwrap_or(&UNDEF));
        let (ex, ey) = pt_of(wall.get("end").unwrap_or(&UNDEF));
        let len = js::hypot(&[ex - sx, ey - sy]);
        let u = ((ex - sx) / len, (ey - sy) / len);
        let turn = nz(host_e.get("rotation_radians")) + nz(e.get("axis_turn_radians"));
        let way = js::cos(turn) * u.0 + js::sin(turn) * u.1;
        let half = jn(wall.get("thickness").unwrap_or(&UNDEF)) / FT / 2.0;
        let off = nz(e.get("plane_offset_feet")).abs();
        if (way.abs() - 1.0).abs() > 1e-3 || off > half + nz(e.get("thickness_feet")) / 2.0 + 1e-3 {
            cuts_left += 1;
            continue;
        }
        let from = (jn(&pair_item(&host_loc, 0)) * FT - sx) * u.0 + (jn(&pair_item(&host_loc, 1)) * FT - sy) * u.1;
        let sgn = js::sign(way);
        let outs: Vec<Value> = outline.iter().map(|p| pt_value(from + sgn * jn(&pair_item(p, 0)) * FT, jn(&pair_item(p, 1)) * FT)).collect();
        let wl = &mut b.walls[w];
        match wl.get_mut("cutOuts") {
            Some(Value::Arr(a)) => a.push(Value::Arr(outs)),
            _ => wl.put("cutOuts", Value::Arr(vec![Value::Arr(outs)])),
        }
    }

    let h = b.holes;
    if h[0] > 0 {
        notes.push(format!(
            "{} in a wall drawn as a body whose body already has {}",
            count_phrase(h[0], "door or window stands", "doors and windows stand"),
            if h[0] == 1 { "its hole" } else { "their holes" }
        ));
    }
    if h[1] > 0 {
        notes.push(format!(
            "{} cut in walls drawn as bodies, {} from the opening's outline in IFC and {} from the door's or window's own box",
            count_phrase(h[1], "hole", "holes"),
            grouped(h[2] as f64),
            grouped((h[1] - h[2]) as f64)
        ));
    }
    let unholed = h[4] + h[6] + h[3];
    if unholed > 0 {
        let mut why: Vec<String> = Vec::new();
        if h[3] > 0 {
            why.push(format!("{} with no body drawn for it or its wall", grouped(h[3] as f64)));
        }
        if h[6] > 0 {
            why.push(format!("{} where the wall's body is part open", grouped(h[6] as f64)));
        }
        if h[4] > 0 {
            why.push(format!("{} where the cut failed, so the wall is drawn as it was", grouped(h[4] as f64)));
        }
        notes.push(format!(
            "{} in walls drawn as bodies {} no hole cut: {}",
            count_phrase(unholed, "door or window", "doors and windows"),
            if unholed == 1 { "has" } else { "have" },
            why.join("; ")
        ));
    }
    if cuts_left > 0 {
        notes.push(format!(
            "{} wall {} not cut: {} across the wall, or in a wall not drawn as a Rodeo wall",
            grouped(cuts_left as f64),
            if cuts_left == 1 { "opening is" } else { "openings are" },
            if cuts_left == 1 { "it lies" } else { "they lie" }
        ));
    }

    // the voids: each is a hole through its host
    let voids_out = voids::cut_voids(ents, &mut b);
    let count = |o: &str| voids_out.iter().filter(|r| r.outcome == o).count() as i64;
    let slab_n = count("slab");
    let body_n = count("body");
    let cut = slab_n + body_n;
    if cut > 0 {
        notes.push(format!(
            "{} {} in floors, roofs or other objects {} cut out of {}: {} in slabs and {} through bodies",
            grouped(cut as f64),
            if cut == 1 { "opening" } else { "openings" },
            if cut == 1 { "is" } else { "are" },
            if cut == 1 { "its host" } else { "their hosts" },
            grouped(slab_n as f64),
            grouped(body_n as f64)
        ));
    }
    let left = voids_out.len() as i64 - cut - count("already open");
    if left != 0 {
        let mut why: Vec<String> = Vec::new();
        let parts_of: [(&str, &str); 6] = [
            ("part open", "where the body is open in part, so left whole"),
            ("outside", "lie partly outside their host or outside its body"),
            ("box", "in a host drawn as a box"),
            ("failed", "where the cut failed, so the host is drawn as it was"),
            ("wall", "in a wall, which takes only its wall openings"),
            ("no host", "with no host drawn"),
        ];
        for (o, text) in parts_of {
            let c = count(o);
            if c == 0 {
                continue;
            }
            let s = match o {
                "part open" => format!("{} {}", grouped(c as f64), text),
                "outside" => format!("{} {}", grouped(c as f64), text),
                "box" | "wall" => format!("{} {} {}", grouped(c as f64), if c == 1 { "is" } else { "are" }, text),
                _ => format!("{} {}", grouped(c as f64), text),
            };
            why.push(s);
        }
        notes.push(format!(
            "{} {} in floors, roofs or other objects {} not cut: {}",
            grouped(left as f64),
            if left == 1 { "opening" } else { "openings" },
            if left == 1 { "is" } else { "are" },
            why.join("; ")
        ));
    }

    if b.boxes > 0 {
        let why = if plain {
            format!("the model is too big to draw {} from the meshes Revit saved in the 4 GB of memory the reader can use", if b.boxes == 1 { "it" } else { "them" })
        } else {
            format!("Revit's geometry for {} isn't decoded yet", if b.boxes == 1 { "it" } else { "them" })
        };
        notes.push(format!(
            "{} element{} drawn as {} bounding box{}, see-through: {}",
            grouped(b.boxes as f64),
            if b.boxes == 1 { " is" } else { "s are" },
            if b.boxes == 1 { "its" } else { "their" },
            if b.boxes == 1 { "" } else { "es" },
            why
        ));
    }
    let [trees, people, vehicles, panels] = b.stand_ins;
    if trees > 0 {
        notes.push(format!(
            "{} RPC tree{} drawn as a plain trunk and crown, their size: Revit keeps no model of {}",
            grouped(trees as f64),
            if trees == 1 { " is" } else { "s are" },
            if trees == 1 { "it" } else { "them" }
        ));
    }
    if people > 0 {
        notes.push(format!(
            "{} RPC {} drawn as a plain figure, {} size: Revit keeps no model of {}",
            grouped(people as f64),
            if people == 1 { "person is" } else { "people are" },
            if people == 1 { "its" } else { "their" },
            if people == 1 { "it" } else { "them" }
        ));
    }
    if vehicles > 0 {
        notes.push(format!(
            "{} RPC vehicle{} drawn as a plain car body, {} size: Revit keeps no model of {}",
            grouped(vehicles as f64),
            if vehicles == 1 { " is" } else { "s are" },
            if vehicles == 1 { "its" } else { "their" },
            if vehicles == 1 { "it" } else { "them" }
        ));
    }
    if panels > 0 {
        notes.push(format!(
            "{} {} drawn as a plain panel in {} wall: Revit's geometry for {} isn't decoded yet",
            grouped(panels as f64),
            if panels == 1 { "door or window is" } else { "doors and windows are" },
            if panels == 1 { "its" } else { "their" },
            if panels == 1 { "it" } else { "them" }
        ));
    }
    notes.extend(tail);

    let mut categories = std::mem::take(&mut b.categories);
    let grid_items = if truthy(&grids) { grid_drawing(&grids, &mut categories, &mut notes) } else { Vec::new() };
    let name = match &project_name {
        Value::Undefined | Value::Null => String::new(),
        Value::Str(s) => js::trim(s).to_string(),
        _ => return Err(Stop::Ts("a project name that is not text".into())),
    };
    let name = if name.is_empty() { strip_extension(&file_name) } else { name };
    let storey_list: Vec<Value> = b.storeys.iter().map(|s| Obj::new().set("name", s.0.clone()).set("elevation", s.1).into()).collect();
    let model_out = Obj::new()
        .set("name", name.as_str())
        .set("units", if imperial(ents) { "ftin" } else { "mm" })
        .set("storeys", Value::Arr(storey_list))
        .set("categories", Value::Arr(categories))
        .set("materials", Value::Arr(materials))
        .set("walls", Value::Arr(b.walls.drain(..).map(Value::from).collect()))
        .set("slabs", Value::Arr(b.slabs.drain(..).map(Value::from).collect()))
        .set("openings", Value::Arr(b.openings.drain(..).map(Value::from).collect()))
        .set("objects", Value::Arr(b.objects.drain(..).map(Value::from).collect()))
        .set("drawing", Value::Arr(grid_items))
        .set("rooms", Value::Arr(b.rooms.drain(..).collect()))
        .set("skipped", Value::Obj(b.skipped.0.clone()))
        .set("notes", Value::Arr(notes.into_iter().map(Value::Str).collect()));
    Ok(Run { model: model_out.into(), voids: voids_out })
}

/// A number-keyed map key from an f64 host (a Map keyed by a number).
fn key_f(h: f64) -> u64 {
    js::map_key(h)
}

/// `n(k, one, many)`: "1,234 openings", the count and its noun.
fn count_phrase(k: u64, one: &str, many: &str) -> String {
    format!("{} {}", grouped(k as f64), if k == 1 { one } else { many })
}

/// `e.name.replace(/\.[^.]+$/, "")`: the name without its last extension.
fn strip_extension(name: &str) -> String {
    match name.rfind('.') {
        Some(d) if d + 1 < name.len() => name[..d].to_string(),
        _ => name.to_string(),
    }
}

/// panelIn: a plain panel in a door's or window's wall, as wide and tall as its opening, across the wall's middle.
pub fn panel_in(o: &Obj, wall: &Obj) -> Value {
    let (sx, sy) = pt_of(wall.get("start").unwrap_or(&UNDEF));
    let (ex, ey) = pt_of(wall.get("end").unwrap_or(&UNDEF));
    let len = js::hypot(&[ex - sx, ey - sy]);
    let u = ((ex - sx) / len, (ey - sy) / len);
    let n = (-u.1, u.0);
    let half = jn(o.get("width").unwrap_or(&UNDEF)) / 2.0;
    let across = js::min(PANEL_THICKNESS, jn(wall.get("thickness").unwrap_or(&UNDEF))) / 2.0;
    let at = pt_of(o.get("at").unwrap_or(&UNDEF));
    let p = |a: f64, b: f64| (at.0 + u.0 * a + n.0 * b, at.1 + u.1 * a + n.1 * b);
    let ring = [p(-half, -across), p(half, -across), p(half, across), p(-half, across)];
    let sill = jn(o.get("sill").unwrap_or(&UNDEF));
    let height = jn(o.get("height").unwrap_or(&UNDEF));
    body_value(stand::prism(&ring, sill, sill + height), Some(Obj::new().set("r", 0.62).set("g", 0.76).set("b", 0.86).into()), false)
}
