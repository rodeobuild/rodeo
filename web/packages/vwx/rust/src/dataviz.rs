//! dataviz.ts in Rust, step for step (probes 544-548 in readers.rs). A visualisation's strings are UTF-16 units (a
//! record's text can hold a lone surrogate), so they stay `Units` until they go out as Values.
//!
//! readDataViz, viewportDataViz, fieldViz, fieldText and vizMatches are ported. vizFieldValue takes the object's field
//! reader as a callback, so it stays in the TypeScript (it is one line over fieldText).

use crate::dview::{u16, u32};
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};
use std::collections::HashMap;

pub type Units = Vec<u16>;
type R<T> = Result<T, String>;

const AUX: f64 = 76.0;
const AUX_TAG: usize = 0x50;
const ROOT: u64 = 0x54;
const VIZ_NODE: u16 = 1;
const VALUE_NODE: u16 = 0;

const F_GUID: usize = 0;
const F_NAME: usize = 1;
const F_BY: usize = 2;
const F_FIELD: usize = 3;
const F_CRITERIA: usize = 14;
const V_ENABLED: usize = 1;
const V_VALUE: usize = 3;
const V_FILL: usize = 7;
const V_FILL_FORE: usize = 8;
const V_FILL_BACK: usize = 9;
const V_PATTERN: usize = 14;
const V_PEN: usize = 16;
const V_PEN_COLOR: usize = 17;
const V_HATCH: usize = 27;
const V_LINE_TYPE: usize = 28;

const T_STRING: i64 = 0;
const T_PLUGIN: i64 = 0x328;
const T_LAYER: i64 = 0x305;
const T_CLASS: i64 = 0x306;
const T_STORY: i64 = 0x332;
const T_TYPE: i64 = 0x327;
const T_EQUALS: i64 = 0x65b;
const T_CLASS_IS: i64 = 0x2a3;
const T_OR: i64 = 0x648;

const TDMD_KIND: usize = 0x56;
const TDMD_DIR: usize = 0x5a;
const TDMD_BASE: usize = 0x60;
const GUID_SIZE: u64 = 16;
const VIZ_LIST_KEY: u16 = 2;

/// Nesting deeper than this is handed to the TypeScript (the wasm stack is not that deep). No real file nests so.
const MAX_DEPTH: u32 = 1000;

/// dataviz.ts's FIELD_COLOURS.
pub const FIELD_COLOURS: [&str; 12] = [
    "#a6cee3", "#b2df8a", "#fdbf6f", "#cab2d6", "#ffff99", "#fb9a99", "#8dd3c7", "#ffed6f", "#bebada", "#fccde5", "#d9d9d9", "#80b1d3",
];

/// TEST_TYPES: the object type code that a "type" test's number means (509 is the slab, 71).
const TEST_TYPE_CODE: f64 = 509.0;
const TEST_TYPE_RECORD: f64 = 71.0;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Field {
    Plugin,
    Layer,
    Class,
    Story,
    Type,
}

impl Field {
    fn name(self) -> &'static str {
        match self {
            Field::Plugin => "plugin",
            Field::Layer => "layer",
            Field::Class => "class",
            Field::Story => "story",
            Field::Type => "type",
        }
    }

    fn of(name: &str) -> Option<Field> {
        Some(match name {
            "plugin" => Field::Plugin,
            "layer" => Field::Layer,
            "class" => Field::Class,
            "story" => Field::Story,
            "type" => Field::Type,
            _ => return None,
        })
    }
}

#[derive(Clone, Debug, PartialEq)]
pub enum Criteria {
    Test(Field, Units),
    Or(Box<Criteria>, Box<Criteria>),
    And(Vec<Criteria>),
}

#[derive(Clone, Debug, PartialEq)]
pub enum Fill {
    None,
    Solid(String),
    Pattern { index: f64, fore: String, back: String },
    Hatch(Units),
}

#[derive(Clone, Debug, PartialEq)]
pub enum Pen {
    None,
    Solid(String),
    LineType { name: Units, color: String },
}

#[derive(Clone, Debug, PartialEq, Default)]
pub struct Style {
    pub fill: Option<Fill>,
    pub pen: Option<Pen>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct DataViz {
    pub guid: Units,
    pub name: Units,
    pub by: Units,
    pub criteria: Option<Criteria>,
    pub values: Vec<(Units, Style)>,
    pub field: Option<(Units, Units)>,
}

/// Map.set on an insertion-ordered Map: a key already there keeps its place and takes the new value.
struct OrderedMap<V> {
    items: Vec<(Units, V)>,
    at: HashMap<Units, usize>,
}

impl<V> OrderedMap<V> {
    fn new() -> Self {
        OrderedMap { items: Vec::new(), at: HashMap::new() }
    }

    fn set(&mut self, key: Units, value: V) {
        match self.at.get(&key) {
            Some(&i) => self.items[i].1 = value,
            None => {
                self.at.insert(key.clone(), self.items.len());
                self.items.push((key, value));
            }
        }
    }
}

fn units_eq(u: &[u16], s: &str) -> bool {
    u.iter().copied().eq(s.encode_utf16())
}

/// A string as a Value: a Str when UTF-8 can hold it, else a Str16.
fn sv(u: &[u16]) -> Value {
    js::string_from_utf16(u)
}

/// The tag at `at` (four bytes, "" when the data is too short for it).
fn tag_is(d: &[u8], at: usize, want: &str) -> bool {
    d.len() >= at + 4 && d[at..at + 4].iter().copied().eq(want.bytes())
}

/// A string field: FF FE, UTF-16LE, 00 00 ("" when it isn't one). Reads units while three bytes are left past them.
fn text(b: Option<&[u8]>) -> Units {
    let b = match b {
        Some(b) if b.len() >= 4 && b[0] == 0xff && b[1] == 0xfe => b,
        _ => return Vec::new(),
    };
    let mut out = Vec::new();
    let mut i = 2;
    while i + 3 < b.len() {
        out.push(b[i] as u16 | ((b[i + 1] as u16) << 8));
        i += 2;
    }
    out
}

/// A 1, 2 or 4 byte integer field (-1 for another length).
fn int(b: Option<&[u8]>) -> f64 {
    match b {
        None => -1.0,
        Some(b) => match b.len() {
            1 => b[0] as f64,
            2 => u16(b, 0).unwrap_or(0) as f64,
            4 => u32(b, 0).unwrap_or(0) as f64,
            _ => -1.0,
        },
    }
}

/// "r,g,b" as CSS hex: each part's Number (NaN and 0 as 0), clamped to 0..255 and rounded to a whole channel.
fn css(b: Option<&[u8]>) -> String {
    let t = text(b);
    let parts: Vec<&[u16]> = t.split(|&c| c == b',' as u16).collect();
    let mut vals = [0.0f64; 3];
    for (i, part) in parts.iter().take(3).enumerate() {
        let s = String::from_utf16_lossy(part);
        let n = js::to_number(&s);
        let n = if n.is_nan() || n == 0.0 { 0.0 } else { n };
        vals[i] = js::round(js::max(0.0, js::min(255.0, n)));
    }
    let mut out = String::from("#");
    for v in vals {
        out.push_str(&format!("{:02x}", v as u32));
    }
    out
}

fn guid_string(d: &[u8], at: usize) -> String {
    let h: String = d[at..at + GUID_SIZE as usize].iter().map(|x| format!("{x:02x}")).collect();
    format!("{}-{}-{}-{}-{}", &h[0..8], &h[8..12], &h[12..16], &h[16..20], &h[20..])
}

struct Node<'a> {
    kind: u16,
    fields: Vec<&'a [u8]>,
    kids: Vec<Node<'a>>,
}

/// dataviz.ts's readNode: a node at `at` whose end lies within `limit`; None where it doesn't read.
fn read_node(d: &[u8], at: u64, limit: u64, depth: u32) -> R<Option<Node<'_>>> {
    if at + 6 > limit {
        return Ok(None);
    }
    let kind = u16(d, at as usize)?;
    let end = at + u32(d, at as usize + 2)? as u64;
    if end <= at + 6 || end > limit {
        return Ok(None);
    }
    if depth > MAX_DEPTH {
        return Err(to_typescript("a node nested deeper than the module reads"));
    }
    let mut fields = Vec::new();
    let mut p = at + 6;
    while p + 4 <= end && u32(d, p as usize)? != 0 {
        let n = u32(d, p as usize)? as u64;
        if p + 4 + n > end {
            return Ok(None);
        }
        fields.push(&d[(p + 4) as usize..(p + 4 + n) as usize]);
        p += 4 + n;
    }
    p += 4;
    let mut kids = Vec::new();
    while p + 6 <= end {
        match read_node(d, p, end, depth + 1)? {
            None => break,
            Some(c) => {
                kids.push(c);
                p += u32(d, p as usize + 2)? as u64;
            }
        }
    }
    Ok(Some(Node { kind, fields, kids }))
}

/// dataviz.ts's readCriteria: the postfix tokens, read while two bytes are left (a word past the end reads -1).
fn read_criteria(b: &[u8]) -> R<Option<Criteria>> {
    let word = |i: usize| -> i64 {
        if i + 1 < b.len() {
            u16(b, i).unwrap_or(0) as i64
        } else {
            -1
        }
    };
    let mut stack: Vec<Criteria> = Vec::new();
    let mut i: usize = 0;
    while i + 1 < b.len() {
        let t = word(i);
        i += 2;
        let field = match t {
            T_PLUGIN => Some(Field::Plugin),
            T_LAYER => Some(Field::Layer),
            T_CLASS => Some(Field::Class),
            T_STORY => Some(Field::Story),
            _ => None,
        };
        let mut taken = false;
        if let Some(f) = field {
            if (word(i) == T_EQUALS || word(i) == T_CLASS_IS) && word(i + 4) == T_STRING {
                // operator, name index, then the name
                i += 6;
                let mut value: Units = Vec::new();
                let mut ch = word(i);
                while ch > 0 {
                    value.push(ch as u16);
                    i += 2;
                    ch = word(i);
                }
                i += 2;
                stack.push(Criteria::Test(f, value));
                taken = true;
            }
        }
        if taken {
        } else if t == T_TYPE {
            stack.push(Criteria::Test(Field::Type, num_units(word(i) as f64)));
            i += 2;
        } else if t == T_OR && stack.len() >= 2 {
            let b2 = stack.pop().unwrap_or(Criteria::And(Vec::new()));
            let a = stack.pop().unwrap_or(Criteria::And(Vec::new()));
            stack.push(Criteria::Or(Box::new(a), Box::new(b2)));
        } else if t == T_STRING {
            while word(i) > 0 {
                i += 2;
            }
            i += 2;
        }
    }
    Ok(match stack.len() {
        0 => None,
        1 => stack.pop(),
        _ => Some(Criteria::And(stack)),
    })
}

fn num_units(x: f64) -> Units {
    js::num_to_string(x).encode_utf16().collect()
}

/// dataviz.ts's readStyle.
fn read_style(f: &[&[u8]]) -> Style {
    let mut style = Style::default();
    let fill = int(Some(f[V_FILL]));
    if fill == 0.0 {
        style.fill = Some(Fill::None);
    } else if fill == 1.0 {
        style.fill = Some(Fill::Solid(css(Some(f[V_FILL_BACK]))));
    } else if fill == 2.0 {
        style.fill = Some(Fill::Pattern { index: int(Some(f[V_PATTERN])), fore: css(Some(f[V_FILL_FORE])), back: css(Some(f[V_FILL_BACK])) });
    } else if fill == 3.0 {
        style.fill = Some(Fill::Hatch(text(Some(f[V_HATCH]))));
    }
    let pen = int(Some(f[V_PEN]));
    if pen == 0.0 {
        style.pen = Some(Pen::None);
    } else if pen == 1.0 {
        style.pen = Some(Pen::Solid(css(Some(f[V_PEN_COLOR]))));
    } else if pen == 3.0 {
        style.pen = Some(Pen::LineType { name: text(Some(f[V_LINE_TYPE])), color: css(Some(f[V_PEN_COLOR])) });
    }
    style
}

/// A record's data as the probe gives it: its type and bytes.
pub struct RecRef<'a> {
    pub kind: f64,
    pub data: &'a [u8],
}

/// dataviz.ts's readDataViz: the visualisations of every type-76 record tagged "rOSC", by GUID (a repeated GUID keeps its
/// first place and takes the later value).
pub fn read_dataviz(recs: &[RecRef]) -> R<Vec<DataViz>> {
    let mut out: OrderedMap<DataViz> = OrderedMap::new();
    for r in recs {
        if r.kind != AUX || !tag_is(r.data, AUX_TAG, "rOSC") {
            continue;
        }
        let root = read_node(r.data, ROOT, r.data.len() as u64, 0)?;
        let first = match root.as_ref().and_then(|n| n.kids.first()) {
            Some(n) => n,
            None => continue,
        };
        for n in &first.kids {
            if n.kind != VIZ_NODE || n.fields.len() <= F_CRITERIA {
                continue;
            }
            let by = text(Some(n.fields[F_BY]));
            let field = text(Some(n.fields[F_FIELD]));
            let guid = text(Some(n.fields[F_GUID]));
            let mut viz = DataViz {
                guid: guid.clone(),
                name: text(Some(n.fields[F_NAME])),
                by: by.clone(),
                criteria: read_criteria(n.fields[F_CRITERIA])?,
                values: Vec::new(),
                field: None,
            };
            let plain = !units_eq(&by, "") && !units_eq(&by, "C") && !units_eq(&by, "MATERIAL") && !units_eq(&by, "OSTYLE");
            if plain && !units_eq(&field, "") {
                viz.field = Some((by.clone(), field));
            }
            let mut values: OrderedMap<Style> = OrderedMap::new();
            for v in &n.kids {
                if v.kind != VALUE_NODE || v.fields.len() <= V_LINE_TYPE || v.fields[V_ENABLED].first() != Some(&1) {
                    continue;
                }
                values.set(text(Some(v.fields[V_VALUE])), read_style(&v.fields));
            }
            viz.values = values.items;
            out.set(guid, viz);
        }
    }
    Ok(out.items.into_iter().map(|(_, v)| v).collect())
}

/// The DataViz's Value, as the TypeScript object has it (keys in its order, a Map for values).
pub fn dataviz_value(v: &DataViz) -> Value {
    let values = v
        .values
        .iter()
        .map(|(k, s)| (sv(k), style_value(s)))
        .collect::<Vec<_>>();
    let mut o = Obj::new()
        .set("guid", sv(&v.guid))
        .set("name", sv(&v.name))
        .set("by", sv(&v.by))
        .set("criteria", v.criteria.as_ref().map_or(Value::Null, criteria_value))
        .set("values", Value::Map(values));
    if let Some((record, field)) = &v.field {
        o = o.set("field", Obj::new().set("record", sv(record)).set("field", sv(field)));
    }
    o.into()
}

fn style_value(s: &Style) -> Value {
    let mut o = Obj::new();
    match &s.fill {
        None => {}
        Some(Fill::None) => o = o.set("fill", Obj::new().set("kind", "none")),
        Some(Fill::Solid(c)) => o = o.set("fill", Obj::new().set("kind", "solid").set("color", c.as_str())),
        Some(Fill::Pattern { index, fore, back }) => {
            o = o.set(
                "fill",
                Obj::new().set("kind", "pattern").set("index", *index).set("fore", fore.as_str()).set("back", back.as_str()),
            )
        }
        Some(Fill::Hatch(name)) => o = o.set("fill", Obj::new().set("kind", "hatch").set("name", sv(name))),
    }
    match &s.pen {
        None => {}
        Some(Pen::None) => o = o.set("pen", Obj::new().set("kind", "none")),
        Some(Pen::Solid(c)) => o = o.set("pen", Obj::new().set("kind", "solid").set("color", c.as_str())),
        Some(Pen::LineType { name, color }) => {
            o = o.set("pen", Obj::new().set("kind", "line-type").set("name", sv(name)).set("color", color.as_str()))
        }
    }
    o.into()
}

pub fn criteria_value(c: &Criteria) -> Value {
    match c {
        Criteria::Test(f, v) => Obj::new().set("test", f.name()).set("value", sv(v)).into(),
        Criteria::Or(a, b) => Obj::new().set("or", Value::Arr(vec![criteria_value(a), criteria_value(b)])).into(),
        Criteria::And(list) => Obj::new().set("and", Value::Arr(list.iter().map(criteria_value).collect())).into(),
    }
}

/// viewportDataViz: the GUIDs a viewport applies, from its TDMD record of kind "cSCV" (key 2), in its order. `children`
/// are the viewport's child records.
pub fn viewport_dataviz(children: &[RecRef]) -> R<Vec<String>> {
    for c in children {
        let d = c.data;
        if c.kind != AUX || d.len() < TDMD_BASE || !tag_is(d, AUX_TAG, "TDMD") || !tag_is(d, TDMD_KIND, "cSCV") {
            continue;
        }
        let n = u16(d, TDMD_DIR)? as usize;
        let mut i = 0usize;
        while i < n && TDMD_BASE + 6 * i + 6 <= d.len() {
            let entry = TDMD_BASE + 6 * i;
            if u16(d, entry)? != VIZ_LIST_KEY {
                i += 1;
                continue;
            }
            let at = TDMD_BASE as u64 + u32(d, entry + 2)? as u64;
            if at + 6 > d.len() as u64 {
                return Ok(Vec::new());
            }
            let at = at as usize;
            let size = u32(d, at + 2)? as u64;
            let end = d.len().min((at as u64 + 6 + size).min(usize::MAX as u64) as usize);
            let mut out = Vec::new();
            let mut p = at + 6;
            while p as u64 + GUID_SIZE <= end as u64 {
                out.push(guid_string(d, p));
                p += GUID_SIZE as usize;
            }
            return Ok(out);
        }
    }
    Ok(Vec::new())
}

/// fieldViz: a visualisation made in memory, one solid fill per distinct non-empty value in sorted order (the colours
/// repeat after twelve). `plugin` "" matches every object.
pub fn field_viz(name: &[u16], plugin: &[u16], record: &[u16], field: &[u16], values: &[Units]) -> DataViz {
    let mut distinct: Vec<Units> = Vec::new();
    for v in values {
        if !v.is_empty() && !distinct.contains(v) {
            distinct.push(v.clone());
        }
    }
    distinct.sort();
    let mut entries: OrderedMap<Style> = OrderedMap::new();
    for (i, v) in distinct.into_iter().enumerate() {
        entries.set(v, Style { fill: Some(Fill::Solid(FIELD_COLOURS[i % FIELD_COLOURS.len()].to_string())), pen: None });
    }
    let mut guid: Units = "local:".encode_utf16().collect();
    guid.extend_from_slice(record);
    guid.extend(".".encode_utf16());
    guid.extend_from_slice(field);
    DataViz {
        guid,
        name: name.to_vec(),
        by: record.to_vec(),
        criteria: if plugin.is_empty() { None } else { Some(Criteria::Test(Field::Plugin, plugin.to_vec())) },
        values: entries.items,
        field: Some((record.to_vec(), field.to_vec())),
    }
}

/// The object a visualisation is tested on (vizMatches's VizSubject, without its field callback).
pub struct Subject {
    pub plugin: Option<Units>,
    pub layer: Units,
    pub story: Option<Units>,
    pub class_name: Units,
    pub kind: f64,
}

/// vizMatches: whether the criteria match the object (null matches every object).
pub fn viz_matches(c: Option<&Criteria>, o: &Subject) -> bool {
    let c = match c {
        None => return true,
        Some(c) => c,
    };
    match c {
        Criteria::Or(a, b) => viz_matches(Some(a), o) || viz_matches(Some(b), o),
        Criteria::And(list) => list.iter().all(|x| viz_matches(Some(x), o)),
        Criteria::Test(f, v) => match f {
            Field::Plugin => o.plugin.as_deref() == Some(v.as_slice()),
            Field::Layer => o.layer == *v,
            Field::Class => o.class_name == *v,
            Field::Story => o.story.as_deref() == Some(v.as_slice()),
            Field::Type => {
                let code = js::to_number(&String::from_utf16_lossy(v));
                code == TEST_TYPE_CODE && o.kind == TEST_TYPE_RECORD
            }
        },
    }
}

/// fieldText: a record field's value as a visualisation value: its text, or None when it is empty. A choice field's
/// text stops at its first NUL.
pub fn field_text(value: &Value) -> Option<Value> {
    let units: Units = match value {
        Value::Num(n) => return Some(Value::Str(js::num_to_string(*n))),
        Value::Bool(b) => return Some(Value::Str(if *b { "true" } else { "false" }.into())),
        Value::Str(s) => s.encode_utf16().collect(),
        Value::Str16(u) => u.clone(),
        _ => return None,
    };
    let part: &[u16] = match units.iter().position(|&c| c == 0) {
        Some(i) => &units[..i],
        None => &units,
    };
    if part.is_empty() {
        None
    } else {
        Some(sv(part))
    }
}

/// A criteria Value (as readDataViz gives it) read back; null is no criteria.
pub fn criteria_from_value(v: &Value) -> R<Option<Criteria>> {
    match v {
        Value::Null | Value::Undefined => Ok(None),
        Value::Obj(_) => Ok(Some(criteria_of(v)?)),
        _ => Err(to_typescript("a criteria that is not an object")),
    }
}

fn criteria_of(v: &Value) -> R<Criteria> {
    if let Some(t) = v.get("test").as_str() {
        let f = Field::of(t).ok_or_else(|| to_typescript("a test name that is not known"))?;
        return Ok(Criteria::Test(f, units_arg(v.get("value"))?));
    }
    match v.get("or") {
        Value::Arr(items) if items.len() == 2 => return Ok(Criteria::Or(Box::new(criteria_of(&items[0])?), Box::new(criteria_of(&items[1])?))),
        Value::Undefined => {}
        _ => return Err(to_typescript("an or that is not two criteria")),
    }
    match v.get("and") {
        Value::Arr(items) => Ok(Criteria::And(items.iter().map(criteria_of).collect::<R<Vec<_>>>()?)),
        _ => Err(to_typescript("a criteria that is not a test, or or and")),
    }
}

/// A string argument as UTF-16 units.
pub fn units_arg(v: &Value) -> R<Units> {
    match v {
        Value::Str(s) => Ok(s.encode_utf16().collect()),
        Value::Str16(u) => Ok(u.clone()),
        _ => Err(to_typescript("a value that is not a string")),
    }
}

/// A Subject read from its Value: { plugin, layer, story, className, type }.
pub fn subject_of(v: &Value) -> R<Subject> {
    let opt = |x: &Value| -> R<Option<Units>> {
        match x {
            Value::Null | Value::Undefined => Ok(None),
            other => Ok(Some(units_arg(other)?)),
        }
    };
    Ok(Subject {
        plugin: opt(v.get("plugin"))?,
        layer: units_arg(v.get("layer"))?,
        story: opt(v.get("story"))?,
        class_name: units_arg(v.get("className"))?,
        kind: v.get("type").as_f64().ok_or_else(|| to_typescript("a type that is not a number"))?,
    })
}

/// Ops 544-548: the probes for dataviz.ts (readers.rs routes them here).
///   544  readDataViz(recs)                 -> Map<string, DataViz>
///   545  viewportDataViz(children)         -> string[]
///   546  fieldViz(name, plugin, record, field, values) -> DataViz
///   547  fieldText(value)                  -> string | null
///   548  vizMatches(criteria, subject)     -> boolean
/// A list of {type, data} records from the probe's input, their bytes borrowed from it.
pub fn recs_of(v: &Value) -> R<Vec<RecRef<'_>>> {
    match v {
        Value::Arr(items) => items
            .iter()
            .map(|r| {
                Ok(RecRef {
                    kind: r.get("type").as_f64().ok_or_else(|| to_typescript("a record whose type is not a number"))?,
                    data: r.get("data").as_bytes().ok_or_else(|| to_typescript("a record whose data is not bytes"))?,
                })
            })
            .collect(),
        _ => Err(to_typescript("the records are not a list")),
    }
}

pub fn probe(op: u32, input: &Value) -> R<Value> {
    Ok(match op {
        544 => {
            let list = read_dataviz(&recs_of(input.at(0))?)?;
            Value::Map(list.iter().map(|v| (sv(&v.guid), dataviz_value(v))).collect())
        }
        545 => Value::Arr(viewport_dataviz(&recs_of(input.at(0))?)?.into_iter().map(Value::Str).collect()),
        546 => {
            let values = match input.at(4) {
                Value::Arr(items) => items.iter().map(units_arg).collect::<R<Vec<Units>>>()?,
                _ => return Err(to_typescript("the values are not a list")),
            };
            let viz = field_viz(&units_arg(input.at(0))?, &units_arg(input.at(1))?, &units_arg(input.at(2))?, &units_arg(input.at(3))?, &values);
            dataviz_value(&viz)
        }
        547 => field_text(input.at(0)).unwrap_or(Value::Null),
        548 => {
            let c = criteria_from_value(input.at(0))?;
            let s = subject_of(input.at(1))?;
            Value::Bool(viz_matches(c.as_ref(), &s))
        }
        _ => return Err(format!("no dataviz operation {op}")),
    })
}
