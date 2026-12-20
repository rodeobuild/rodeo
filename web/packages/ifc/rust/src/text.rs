//! ifcText.ts in Rust: IFC-JSON and IFC-XML turned into IFC-SPF text (ifcJsonToSpfWithNotes, ifcXmlToSpfWithNotes), step for
//! step. Objects of the readers are arena nodes (`Ctx::objs`), so an object's identity is its index. The schema comes from
//! the TypeScript (ifcText.ts's schemaTables: each entity's attributes with their resolved kinds, each type's basic kind),
//! so no web-ifc schema is embedded here.

use crate::js_text::*;
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;
use crate::fx::{HashMap, HashSet};
use std::borrow::Cow;
use std::rc::Rc;

type Res<T> = Result<T, String>;

// ---- the schema -------------------------------------------------------------------------------------------------------

/// An entity: its name as the schema spells it (upper case) and its attributes in order, with their kinds.
#[derive(Clone, Debug)]
pub struct EntityInfo {
    pub name: String,
    pub attrs: Vec<(String, String)>,
}

/// One schema: its entities by upper-case name, and its types' basic kinds (-1 for a list type) by upper-case name.
#[derive(Debug, Default)]
pub struct Schema {
    entities: HashMap<String, EntityInfo>,
    types: HashMap<String, i64>,
}

impl Schema {
    /// `[[entityName, [attr, kind, attr, kind, …]], …]` and `[[typeName, kind], …]`, kind a number or "list".
    pub fn from_value(v: &Value) -> Schema {
        let mut s = Schema::default();
        for e in v.at(0).as_arr().unwrap_or(&[]) {
            let name = e.at(0).as_str().unwrap_or("").to_string();
            let flat = e.at(1).as_arr().unwrap_or(&[]);
            let attrs: Vec<(String, String)> = flat
                .chunks(2)
                .map(|p| (p[0].as_str().unwrap_or("").to_string(), p.get(1).and_then(|k| k.as_str()).unwrap_or("").to_string()))
                .collect();
            s.entities.insert(name.to_uppercase(), EntityInfo { name: name.to_uppercase(), attrs });
        }
        for t in v.at(1).as_arr().unwrap_or(&[]) {
            let name = t.at(0).as_str().unwrap_or("").to_uppercase();
            let kind = match t.at(1) {
                Value::Num(x) => *x as i64,
                _ => -1,
            };
            s.types.insert(name, kind);
        }
        s
    }

    /// Schema `which` (0..3) of a schemaTablesBlob: the strings, then each schema's entities and types (ifcText.ts).
    fn from_blob(b: &[u8], which: usize) -> Schema {
        let mut at = 0usize;
        let u16_at = |at: &mut usize| -> usize {
            let v = u16::from_le_bytes([b[*at], b[*at + 1]]) as usize;
            *at += 2;
            v
        };
        let count = u16_at(&mut at);
        let mut strings: Vec<&str> = Vec::with_capacity(count);
        for _ in 0..count {
            let n = b[at] as usize;
            strings.push(std::str::from_utf8(&b[at + 1..at + 1 + n]).unwrap_or(""));
            at += 1 + n;
        }
        let mut s = Schema::default();
        for k in 0..=which {
            let entities = u16_at(&mut at);
            if k == which {
                s.entities.reserve(entities);
            }
            for _ in 0..entities {
                let name = u16_at(&mut at);
                let n = b[at] as usize;
                at += 1;
                if k < which {
                    at += 4 * n;
                    continue;
                }
                let mut attrs = Vec::with_capacity(n);
                for _ in 0..n {
                    let a = u16_at(&mut at);
                    let kind = u16_at(&mut at);
                    attrs.push((strings[a].to_string(), strings[kind].to_string()));
                }
                let upper = strings[name].to_uppercase();
                s.entities.insert(upper.clone(), EntityInfo { name: upper, attrs });
            }
            let types = u16_at(&mut at);
            if k < which {
                at += 4 * types;
                continue;
            }
            s.types.reserve(types);
            for _ in 0..types {
                let name = u16_at(&mut at);
                let kind = u16_at(&mut at) as u16 as i16 as i64;
                s.types.insert(strings[name].to_uppercase(), kind);
            }
        }
        s
    }

    fn is_entity(&self, name: &str) -> bool {
        self.entities.contains_key(upper_key(name).as_ref())
    }

    fn entity(&self, name: &str) -> Option<&EntityInfo> {
        self.entities.get(upper_key(name).as_ref())
    }

    /// web-ifc's basic kind of a type: Some(code), Some(-1) for a list, None for none.
    fn basic_type(&self, name: &str) -> Option<i64> {
        self.types.get(upper_key(name).as_ref()).copied()
    }

    /// The entity's spelling in the schema, or the name as given.
    fn entity_name(&self, name: &str) -> String {
        match self.entity(name) {
            Some(e) => e.name.clone(),
            None => name.to_string(),
        }
    }
}

/// `name.toUpperCase()` as a map key, borrowed when the name is ASCII with no lower-case letter (most schema names).
fn upper_key(name: &str) -> Cow<'_, str> {
    if name.bytes().all(|b| b.is_ascii() && !b.is_ascii_lowercase()) {
        Cow::Borrowed(name)
    } else if name.is_ascii() {
        Cow::Owned(name.to_ascii_uppercase())
    } else {
        Cow::Owned(name.to_uppercase())
    }
}

/// `a.toLowerCase() === b.toLowerCase()` (str::to_lowercase of each), with no String made when both are ASCII.
fn lower_eq(a: &str, b: &str) -> bool {
    // two ASCII first letters that differ in more than case: the lower-case texts start differently
    if let (Some(&p), Some(&q)) = (a.as_bytes().first(), b.as_bytes().first()) {
        if p.is_ascii() && q.is_ascii() && !p.eq_ignore_ascii_case(&q) {
            return false;
        }
    }
    // texts that differ only in ASCII letters' case lower to the same text (the other characters are the same, in the
    // same places, and an ASCII letter's case does not change how they lower)
    if a.eq_ignore_ascii_case(b) {
        return true;
    }
    if a.is_ascii() && b.is_ascii() {
        return false;
    }
    a.to_lowercase() == b.to_lowercase()
}

/// The reader parse_json walks the text's bytes with: json.rs's grammar on UTF-8 (whitespace is space, tab, line feed and
/// carriage return; a number as Number reads it; no control character in a string), and the first lone surrogate met.
struct JsonIn<'a> {
    b: &'a [u8],
    i: usize,
    lone: Option<&'static str>,
}

impl JsonIn<'_> {
    fn ws(&mut self) {
        while self.i < self.b.len() && matches!(self.b[self.i], b' ' | b'\t' | b'\n' | b'\r') {
            self.i += 1;
        }
    }

    fn word(&mut self, w: &[u8], v: V) -> Option<V> {
        if self.b[self.i..].starts_with(w) {
            self.i += w.len();
            Some(v)
        } else {
            None
        }
    }

    fn digits(&mut self) -> usize {
        let start = self.i;
        while self.i < self.b.len() && self.b[self.i].is_ascii_digit() {
            self.i += 1;
        }
        self.i - start
    }

    fn number(&mut self) -> Option<V> {
        let start = self.i;
        if self.b.get(self.i) == Some(&b'-') {
            self.i += 1;
        }
        match *self.b.get(self.i)? {
            b'0' => self.i += 1,
            b'1'..=b'9' => {
                self.digits();
            }
            _ => return None,
        }
        if self.b.get(self.i) == Some(&b'.') {
            self.i += 1;
            if self.digits() == 0 {
                return None;
            }
        }
        if matches!(self.b.get(self.i), Some(b'e') | Some(b'E')) {
            self.i += 1;
            if matches!(self.b.get(self.i), Some(b'+') | Some(b'-')) {
                self.i += 1;
            }
            if self.digits() == 0 {
                return None;
            }
        }
        std::str::from_utf8(&self.b[start..self.i]).ok()?.parse::<f64>().ok().map(V::Num)
    }

    fn hex4(&mut self) -> Option<u32> {
        let h = self.b.get(self.i..self.i + 4)?;
        let mut v = 0u32;
        for &c in h {
            v = v * 16 + (c as char).to_digit(16)?;
        }
        self.i += 4;
        Some(v)
    }

    /// A string from its opening quote; a lone surrogate (an escape of one, unpaired) is noted as `what`, the first only.
    fn string(&mut self, what: &'static str) -> Option<String> {
        self.i += 1;
        let mut out = String::new();
        loop {
            // a run of plain bytes is copied in one go (the text is UTF-8, and a run ends only at an ASCII byte)
            let start = self.i;
            let mut j = start;
            while j < self.b.len() && !matches!(self.b[j], b'"' | b'\\' | 0x00..=0x1f) {
                j += 1;
            }
            out.push_str(std::str::from_utf8(&self.b[start..j]).ok()?);
            self.i = j;
            match *self.b.get(self.i)? {
                b'"' => {
                    self.i += 1;
                    return Some(out);
                }
                b'\\' => {
                    let e = *self.b.get(self.i + 1)?;
                    self.i += 2;
                    match e {
                        b'"' => out.push('"'),
                        b'\\' => out.push('\\'),
                        b'/' => out.push('/'),
                        b'b' => out.push('\u{8}'),
                        b'f' => out.push('\u{c}'),
                        b'n' => out.push('\n'),
                        b'r' => out.push('\r'),
                        b't' => out.push('\t'),
                        b'u' => {
                            let u = self.hex4()?;
                            let c = if (0xd800..0xdc00).contains(&u) && self.b.get(self.i..self.i + 2) == Some(&b"\\u"[..]) {
                                // a high surrogate: paired with a low one's escape after it, else alone
                                let at = self.i;
                                self.i += 2;
                                match self.hex4() {
                                    Some(lo) if (0xdc00..0xe000).contains(&lo) => char::from_u32(0x10000 + ((u - 0xd800) << 10) + (lo - 0xdc00)),
                                    Some(_) => {
                                        self.i = at;
                                        None
                                    }
                                    None => return None,
                                }
                            } else {
                                char::from_u32(u)
                            };
                            match c {
                                Some(c) => out.push(c),
                                None => {
                                    self.lone.get_or_insert(what);
                                    out.push('\u{fffd}');
                                }
                            }
                        }
                        _ => return None,
                    }
                }
                // a control character is not allowed in a string
                _ => return None,
            }
        }
    }
}

/// Where a value is, for the writer's messages: its entity's name and the attribute (`IFCWALL.Name`), formatted only
/// when a message is made.
#[derive(Clone, Copy)]
pub struct At<'a> {
    cls: &'a str,
    attr: &'a str,
}

impl std::fmt::Display for At<'_> {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}.{}", self.cls, self.attr)
    }
}

// ---- the arena of readers' objects ------------------------------------------------------------------------------------

/// A value in the readers' objects: null, a string, a number, a boolean, an array, or an object (its arena index).
#[derive(Clone, Debug)]
pub enum V {
    Null,
    Bool(bool),
    Num(f64),
    Str(String),
    Arr(Vec<V>),
    Obj(usize),
}

/// An object's keys and values in the order they were set (JavaScript's own key order is applied when it is enumerated).
#[derive(Default)]
struct Obj {
    keys: Vec<String>,
    vals: Vec<V>,
}

/// One entity line to write: its number, its object, and the entity's upper-case name.
struct Line {
    n: usize,
    node: usize,
    info: String,
}

/// The state of one conversion: the schema, the objects, the writer's numbering and the notes.
pub struct Ctx {
    sch: Rc<Schema>,
    objs: Vec<Obj>,
    /// the XML reader's pending relations (the entity they name may come later in the file)
    pending: Vec<(String, String, String)>,
    /// the counter for ids the XML reader gives entities that have none
    auto: u64,
    /// the reader's notes, in the order they are met
    notes: Vec<String>,
    /// the writer's notes: kept as the TypeScript keeps them, and not returned (its `notes.push(...writer.notes)` runs
    /// before the lines are written, so the notes the lines make are never copied out)
    wnotes: Vec<String>,
    /// the writer's numbering: each object's line number (0 when it has none)
    numbers: HashMap<usize, usize>,
    ids: HashMap<String, usize>,
    lines: Vec<Line>,
}

impl Ctx {
    fn new(sch: Rc<Schema>) -> Ctx {
        Ctx {
            sch,
            objs: Vec::new(),
            pending: Vec::new(),
            auto: 0,
            notes: Vec::new(),
            wnotes: Vec::new(),
            numbers: HashMap::default(),
            ids: HashMap::default(),
            lines: Vec::new(),
        }
    }

    fn new_obj(&mut self) -> usize {
        self.objs.push(Obj::default());
        self.objs.len() - 1
    }

    fn get(&self, id: usize, key: &str) -> Option<&V> {
        let o = &self.objs[id];
        o.keys.iter().position(|k| k == key).map(|i| &o.vals[i])
    }

    fn set(&mut self, id: usize, key: &str, v: V) {
        let o = &mut self.objs[id];
        match o.keys.iter().position(|k| k == key) {
            Some(i) => o.vals[i] = v,
            None => {
                o.keys.push(key.to_string());
                o.vals.push(v);
            }
        }
    }

    /// The keys of an object in JavaScript's order (integer-like keys first, ascending; then the others as set).
    fn keys_js(&self, id: usize) -> Vec<String> {
        js_key_order(&self.objs[id].keys).into_iter().map(|i| self.objs[id].keys[i].clone()).collect()
    }

    /// The entries of an object (Object.entries) in JavaScript's order.
    fn entries(&self, id: usize) -> Vec<(String, V)> {
        js_key_order(&self.objs[id].keys)
            .into_iter()
            .map(|i| (self.objs[id].keys[i].clone(), self.objs[id].vals[i].clone()))
            .collect()
    }

    fn is_reference(&self, id: usize) -> bool {
        let has = matches!(self.get(id, "ref"), Some(V::Str(_))) || matches!(self.get(id, "href"), Some(V::Str(_)));
        has && self.objs[id].keys.iter().all(|k| k == "type" || k == "ref" || k == "href")
    }

    /// `idOf`: an entity's globalId, else its id (an `id` key is no id when the entity has an attribute of that name).
    fn id_of(&self, id: usize, attrs: &[(String, String)]) -> Option<String> {
        let o = &self.objs[id];
        let order = js_key_order(&o.keys);
        // the first key of the name in JavaScript's order, whose value (the object's own, under that exact key) is a string
        let first_str = |name: &str| {
            order.iter().find_map(|&i| match &o.vals[i] {
                V::Str(s) if lower_eq(&o.keys[i], name) => Some(s.clone()),
                _ => None,
            })
        };
        if let Some(g) = first_str("globalid") {
            return Some(g);
        }
        if attrs.iter().any(|(n, _)| lower_eq(n, "id")) {
            return None;
        }
        first_str("id")
    }

    fn ref_text(&self, id: Option<&V>, where_: At<'_>) -> Res<String> {
        let s = match id {
            Some(V::Str(s)) => s,
            _ => return Err(format!("{where_} refers to something that has no id")),
        };
        match self.ids.get(s) {
            Some(n) => Ok(format!("#{n}")),
            None => Err(format!("{where_} refers to {s}, which the file does not define")),
        }
    }

    // ---- the readers (ifcText.ts's readers that build the objects) -------------------------------------------------

    /// JSON.parse of the text, straight into the arena (no UTF-16 copy of the text and no tree of its own): json.rs's
    /// parse and the arena's objects built from it, to the value. A repeated key keeps its first place and its last value
    /// (`set`); the keys are kept as written, and every reader of them takes JavaScript's order (js_key_order). A text
    /// that is not JSON is refused as such; one that is, with a lone surrogate in a string or a key, goes to TypeScript.
    fn parse_json(&mut self, text: &str) -> Res<V> {
        let mut p = JsonIn { b: text.as_bytes(), i: 0, lone: None };
        p.ws();
        let v = self.json_value(&mut p);
        p.ws();
        match v {
            Some(v) if p.i == p.b.len() => match p.lone {
                Some(what) => Err(to_typescript(what)),
                None => Ok(v),
            },
            _ => Err("it isn't IFC-JSON: its text is not JSON".into()),
        }
    }

    fn json_value(&mut self, p: &mut JsonIn) -> Option<V> {
        match *p.b.get(p.i)? {
            b'{' => {
                p.i += 1;
                let id = self.new_obj();
                p.ws();
                if p.b.get(p.i) == Some(&b'}') {
                    p.i += 1;
                    return Some(V::Obj(id));
                }
                loop {
                    if p.b.get(p.i) != Some(&b'"') {
                        return None;
                    }
                    let key = p.string("a lone surrogate in a key")?;
                    p.ws();
                    if p.b.get(p.i) != Some(&b':') {
                        return None;
                    }
                    p.i += 1;
                    p.ws();
                    let val = self.json_value(p)?;
                    self.set(id, &key, val);
                    p.ws();
                    match p.b.get(p.i) {
                        Some(b',') => {
                            p.i += 1;
                            p.ws();
                        }
                        Some(b'}') => {
                            p.i += 1;
                            return Some(V::Obj(id));
                        }
                        _ => return None,
                    }
                }
            }
            b'[' => {
                p.i += 1;
                p.ws();
                let mut items = Vec::new();
                if p.b.get(p.i) == Some(&b']') {
                    p.i += 1;
                    return Some(V::Arr(items));
                }
                loop {
                    items.push(self.json_value(p)?);
                    p.ws();
                    match p.b.get(p.i) {
                        Some(b',') => {
                            p.i += 1;
                            p.ws();
                        }
                        Some(b']') => {
                            p.i += 1;
                            return Some(V::Arr(items));
                        }
                        _ => return None,
                    }
                }
            }
            b'"' => p.string("a lone surrogate in a string").map(V::Str),
            b't' => p.word(b"true", V::Bool(true)),
            b'f' => p.word(b"false", V::Bool(false)),
            b'n' => p.word(b"null", V::Null),
            b'-' | b'0'..=b'9' => p.number(),
            _ => None,
        }
    }

    /// `nodesById`: the first object in each id (pre-order over values), with the id as its key.
    fn nodes_by_id(&self, roots: &[V]) -> HashMap<String, usize> {
        let mut by = HashMap::default();
        fn walk(c: &Ctx, v: &V, by: &mut HashMap<String, usize>) {
            match v {
                V::Arr(items) => {
                    for x in items {
                        walk(c, x, by);
                    }
                }
                V::Obj(id) => {
                    if let Some(V::Str(s)) = c.get(*id, "id") {
                        by.entry(s.clone()).or_insert(*id);
                    }
                    for (_, x) in c.entries(*id) {
                        walk(c, &x, by);
                    }
                }
                _ => {}
            }
        }
        for r in roots {
            walk(self, r, &mut by);
        }
        by
    }

    /// `setBack`: a relation's attribute `name` names the entity `id` (a list gets it appended).
    fn set_back(&mut self, rel: usize, name: &str, id: &str) {
        let key = self.keys_js(rel).into_iter().find(|k| lower_eq(k, name)).unwrap_or_else(|| name.to_string());
        let v = self.get(rel, &key).cloned();
        let target = self.new_obj();
        self.set(target, "ref", V::Str(id.to_string()));
        if name == "RelatedObjects" || name == "RelatedElements" {
            let mut items = match v {
                Some(V::Arr(items)) => items,
                _ => Vec::new(),
            };
            items.push(V::Obj(target));
            self.set(rel, &key, V::Arr(items));
        } else if v.is_none() {
            self.set(rel, &key, V::Obj(target));
        }
    }

    /// `applyPendingBacks`: sets each pending relation's attribute on the entity it names, found anywhere in `nodes`.
    fn apply_pending_backs(&mut self, nodes: &[V]) {
        let by = self.nodes_by_id(nodes);
        let pending = std::mem::take(&mut self.pending);
        for (id, back, pid) in pending {
            if let Some(&target) = by.get(&id) {
                self.set_back(target, &back, &pid);
            }
        }
    }

    /// `autoId`: an id for an entity that has none, so the relations nested under it can name it.
    fn auto_id(&mut self, node: usize) -> String {
        self.auto += 1;
        let id = format!("ifcxml-{}", self.auto);
        self.set(node, "id", V::Str(id.clone()));
        id
    }

    /// `holdsEntity`: whether an element is an entity, or holds one (an inline entity or a list of them) at any depth.
    fn holds_entity(&self, el: &El) -> bool {
        let t = el.attr("xsi:type").or_else(|| el.attr("type"));
        self.sch.is_entity(&el.name) || t.map(|t| self.sch.is_entity(t)).unwrap_or(false) || el.children.iter().any(|c| self.holds_entity(c))
    }

    /// `xmlNode`: an XML element as an object: its class (the type it names, else `fallback`), its attributes and children.
    fn xml_node(&mut self, el: &El, fallback: &str) -> Res<usize> {
        let t = el.attr("xsi:type").or_else(|| el.attr("type"));
        let cls = match t {
            Some(t) if self.sch.is_entity(t) => self.sch.entity_name(t),
            _ => fallback.to_string(),
        };
        let node = self.new_obj();
        self.set(node, "type", V::Str(cls.clone()));
        for (k, v) in el.attrs_js() {
            let name = local_attr(&k);
            if name == "type" || name.starts_with("xsi") || name.starts_with("xmlns") || name == "ref" || name == "href" || name == "path" || name == "pos" {
                continue;
            }
            if name == "id" {
                self.set(node, "id", V::Str(v));
            } else {
                self.set(node, &name, V::Str(v));
            }
        }
        if let Some(r) = el.attr("ref") {
            self.set(node, "ref", V::Str(r.to_string()));
        }
        let attrs_of: Vec<(String, String)> = self.sch.entity(&cls).map(|e| e.attrs.clone()).unwrap_or_default();
        for child in &el.children {
            let attr = attrs_of.iter().rev().find(|(n, _)| lower_eq(n, &child.name)).cloned();
            let back = inverse_to(&child.name);
            let rel_class = inverse_class(&child.name);
            // the relation element is checked before the attributes: IsTypedBy is an inverse, listed among the attributes
            if let (Some(back), Some(rel_class)) = (back, rel_class) {
                if self.holds_entity(child) {
                    let info_attrs = attrs_of.clone();
                    let pid = match self.id_of(node, &info_attrs) {
                        Some(p) => p,
                        None => self.auto_id(node),
                    };
                    let rel = self.xml_node(child, rel_class)?;
                    self.set_back(rel, back, &pid);
                    self.set(node, &child.name, V::Obj(rel));
                    continue;
                }
            }
            if let Some((attr_name, attr_kind)) = attr {
                let v = self.xml_value(child, &attr_kind)?;
                self.set(node, &attr_name, v);
            } else if let Some(back) = back.filter(|_| self.holds_entity(child)) {
                // the file nests a relation under the entity it relates: the relation names that entity in `back`
                let info_attrs = attrs_of.clone();
                let pid = match self.id_of(node, &info_attrs) {
                    Some(p) => p,
                    None => self.auto_id(node),
                };
                let rel = self.xml_value(child, "")?;
                let rels: Vec<V> = match &rel {
                    V::Arr(items) => items.clone(),
                    other => vec![other.clone()],
                };
                // an object gets the relation set on it; any other item has no `ref` the TypeScript could pend
                for r in &rels {
                    if let V::Obj(rid) = r {
                        self.set_back(*rid, back, &pid);
                    }
                }
                self.set(node, &child.name, rel);
            } else if self.holds_entity(child) {
                let v = self.xml_value(child, "")?;
                self.set(node, &child.name, v);
            } else {
                self.notes.push(format!("{cls}.{} is not an attribute of {cls}, so it is not written", child.name));
            }
        }
        Ok(node)
    }

    /// `xmlValue`: the value of a child element: a reference, an entity, a typed wrapper, a list of them, or a basic text.
    fn xml_value(&mut self, el: &El, kind: &str) -> Res<V> {
        let k = kind_of(kind);
        if let Some(r) = el.attr("ref") {
            return Ok(self.ref_obj(r));
        }
        if let Some(h) = el.attr("href") {
            return Ok(self.ref_obj(h));
        }
        let t = el.attr("xsi:type").or_else(|| el.attr("type"));
        if let Some(t) = t {
            if self.sch.is_entity(t) {
                let name = self.sch.entity_name(t);
                return Ok(V::Obj(self.xml_node(el, &name)?));
            }
            if self.sch.basic_type(t).is_some() {
                let value = match el.attr("value") {
                    Some(v) => V::Str(v.to_string()),
                    None => V::Str(js::trim(&el.text).to_string()),
                };
                let id = self.new_obj();
                self.set(id, "type", V::Str(t.to_string()));
                self.set(id, "value", value);
                return Ok(V::Obj(id));
            }
        }
        if let Some(stripped) = el.name.strip_suffix("-wrapper") {
            let id = self.new_obj();
            self.set(id, "type", V::Str(stripped.to_string()));
            self.set(id, "value", V::Str(js::trim(&el.text).to_string()));
            return Ok(V::Obj(id));
        }
        // a single entity whose element holds its attributes, with no element of its class
        if k.base == "r" && k.depth == 0 && !k.decl.is_empty() && !el.children.iter().any(|c| self.sch.is_entity(&c.name) || c.attr("ref").is_some()) && (!el.children.is_empty() || !el.attrs.is_empty()) {
            let name = self.sch.entity_name(&k.decl);
            return Ok(V::Obj(self.xml_node(el, &name)?));
        }
        if !el.children.is_empty() {
            let mut items: Vec<V> = Vec::new();
            for c in &el.children {
                if let Some(r) = c.attr("ref").or_else(|| c.attr("href")) {
                    items.push(self.ref_obj(r));
                } else if self.sch.is_entity(&c.name) {
                    let name = self.sch.entity_name(&c.name);
                    items.push(V::Obj(self.xml_node(c, &name)?));
                } else {
                    let sub = if k.decl.is_empty() { String::new() } else { format!("r:{}", k.decl) };
                    items.push(self.xml_value(c, &sub)?);
                }
            }
            if k.depth > 0 {
                return Ok(V::Arr(items));
            }
            return Ok(if items.len() == 1 { items.remove(0) } else { V::Arr(items) });
        }
        // no children: a reference, or an entity of the attribute's declared class with its values as attributes
        let has_values = el.attrs.iter().any(|(a, _)| !["id", "value", "type", "xsi:type"].contains(&a.as_str()));
        if k.base == "r" && !k.decl.is_empty() && (has_values || el.attr("id").is_some()) {
            let decl = k.decl;
            return Ok(V::Obj(self.xml_node(el, &decl)?));
        }
        if k.depth > 0 {
            let t = js::trim(&el.text);
            return Ok(if t.is_empty() { V::Arr(Vec::new()) } else { V::Str(t.to_string()) });
        }
        Ok(match el.attr("value") {
            Some(v) => V::Str(v.to_string()),
            None => V::Str(js::trim(&el.text).to_string()),
        })
    }

    /// A `{ref: id}` object.
    fn ref_obj(&mut self, id: &str) -> V {
        let o = self.new_obj();
        self.set(o, "ref", V::Str(id.to_string()));
        V::Obj(o)
    }

    // ---- the writer (ifcText.ts's Writer) ---------------------------------------------------------------------------

    /// Pass one: numbers the entity `v` holds and every entity under it, and records each id.
    fn number(&mut self, v: &V, decl: &str) -> Res<()> {
        match v {
            V::Arr(items) => {
                for it in items {
                    self.number(it, decl)?;
                }
                Ok(())
            }
            V::Obj(id) => {
                let id = *id;
                if self.is_reference(id) {
                    return Ok(());
                }
                // an entity written without its type takes the class its attribute declares
                if !matches!(self.get(id, "type"), Some(V::Str(_))) && !decl.is_empty() {
                    self.set(id, "type", V::Str(decl.to_string()));
                }
                let sch = Rc::clone(&self.sch);
                let found = match self.get(id, "type") {
                    Some(V::Str(ty)) => {
                        let found = sch.entity(ty);
                        if found.is_none() && !ty.is_empty() && sch.basic_type(ty).is_none() {
                            return Err(format!("{ty} is neither an entity nor a type of the schema"));
                        }
                        found
                    }
                    _ => None,
                };
                let info = match found {
                    Some(info) => info,
                    None => {
                        // a typed value or a plain object: what it holds is numbered, in JavaScript's order (the values
                        // lent out of the arena meanwhile)
                        let order: Vec<usize> = {
                            let keys = &self.objs[id].keys;
                            js_key_order(keys).into_iter().filter(|&i| keys[i] != "type").collect()
                        };
                        let vals = std::mem::take(&mut self.objs[id].vals);
                        let mut done = Ok(());
                        for i in order {
                            done = self.number(&vals[i], "");
                            if done.is_err() {
                                break;
                            }
                        }
                        self.objs[id].vals = vals;
                        return done;
                    }
                };
                let idv = self.id_of(id, &info.attrs);
                if let Some(s) = &idv {
                    if self.ids.contains_key(s) {
                        return Ok(()); // met again: written once, referred to by its id
                    }
                }
                let n = self.lines.len() + 1;
                self.numbers.insert(id, n);
                if let Some(s) = &idv {
                    self.ids.insert(s.clone(), n);
                }
                // an XML id (the file's own name for the entity, which its refs use) is also an id for refs
                if let Some(V::Str(s)) = self.get(id, "id").cloned() {
                    if !self.ids.contains_key(&s) {
                        self.ids.insert(s, n);
                    }
                }
                self.lines.push(Line { n, node: id, info: info.name.clone() });
                // each attribute's value is numbered with the class its kind declares (the last attribute of its name, as
                // a map by lower-case name keeps); other keys (inverses) with none
                let plan: Vec<(usize, &str)> = {
                    let keys = &self.objs[id].keys;
                    js_key_order(keys)
                        .into_iter()
                        .filter(|&i| keys[i] != "type" && keys[i] != "id")
                        .map(|i| (i, info.attrs.iter().rev().find(|(name, _)| lower_eq(name, &keys[i])).map_or("", |(_, kind)| kind_of(kind).decl)))
                        .collect()
                };
                // the values are lent out of the arena while they are numbered (a value is never its own object's parent)
                let vals = std::mem::take(&mut self.objs[id].vals);
                let mut done = Ok(());
                for (i, decl) in plan {
                    done = self.number(&vals[i], decl);
                    if done.is_err() {
                        break;
                    }
                }
                self.objs[id].vals = vals;
                done
            }
            _ => Ok(()),
        }
    }

    /// Pass two: one line for the entity, its attributes in the schema's order.
    fn line_for(&mut self, idx: usize) -> Res<String> {
        let mut wn = std::mem::take(&mut self.wnotes);
        let out = self.line_text(idx, &mut wn);
        self.wnotes = wn;
        out
    }

    /// line_for's text, written into one String: the object's values borrowed, the writer's notes onto `wn`.
    fn line_text(&self, idx: usize, wn: &mut Vec<String>) -> Res<String> {
        let node = self.lines[idx].node;
        let n = self.lines[idx].n;
        let info = self.sch.entity(&self.lines[idx].info).expect("a numbered entity");
        let obj = &self.objs[node];
        let order = js_key_order(&obj.keys);
        let mut used = vec![false; obj.keys.len()];
        let mut line = String::with_capacity(32 + 16 * info.attrs.len());
        line.push('#');
        line.push_str(&n.to_string());
        line.push('=');
        line.push_str(&info.name);
        line.push('(');
        for (a, (name, kind)) in info.attrs.iter().enumerate() {
            if a > 0 {
                line.push(',');
            }
            // the key of this name, any case: the last in JavaScript's key order (as a map by lower-case name keeps)
            match order.iter().rev().copied().find(|&i| lower_eq(&obj.keys[i], name)) {
                None => line.push('$'),
                Some(i) => {
                    used[i] = true;
                    let v = obj.vals.get(i);
                    line.push_str(&self.step(wn, v, kind, At { cls: &info.name, attr: name })?);
                }
            }
        }
        // a key the schema does not have is an error when it holds a basic value, and an inverse when it holds entities
        for &i in &order {
            let k = &obj.keys[i];
            if used[i] || k == "type" || k == "href" || k == "ref" {
                continue;
            }
            if lower_eq(k, "id") || lower_eq(k, "globalid") {
                continue;
            }
            match &obj.vals[i] {
                V::Obj(_) | V::Arr(_) => {
                    // an inverse attribute: a STEP file does not store it (the note is not returned, as in the TypeScript)
                }
                _ => return Err(format!("{} has no attribute {k}", info.name)),
            }
        }
        line.push_str(");");
        Ok(line)
    }

    /// One attribute's value: `$` for none, a list in brackets, or the value's STEP form.
    fn step(&self, wn: &mut Vec<String>, v: Option<&V>, kind: &str, where_: At<'_>) -> Res<String> {
        let v = match v {
            None | Some(V::Null) => return Ok("$".to_string()),
            Some(v) => v,
        };
        let k = kind_of(kind);
        if k.depth > 0 {
            return self.list(wn, v, &k, where_);
        }
        self.scalar(wn, v, k.base, k.decl, where_)
    }

    /// A list: an array, or a text of numbers (GeometryGym writes `"0 0 0"`), or one item when the file gives one.
    fn list(&self, wn: &mut Vec<String>, v: &V, k: &Kind, where_: At<'_>) -> Res<String> {
        if let V::Str(text) = v {
            if k.base != "n" && k.base != "i" {
                return Err(format!("{where_} is a list written as one text"));
            }
            let cls = where_.cls;
            // the writer's notes (ifcText.ts's Writer.notes): the file's notes do not take them
            let items = numbers_in(text, k.depth, cls, wn);
            let mut out = String::from("(");
            for (n, it) in items.iter().enumerate() {
                if n > 0 {
                    out.push(',');
                }
                match it {
                    NumItem::Num(x) => out.push_str(&self.number1(wn, &V::Num(*x), k.base, where_)?),
                    NumItem::Arr(xs) => {
                        out.push('(');
                        for (m, x) in xs.iter().enumerate() {
                            if m > 0 {
                                out.push(',');
                            }
                            out.push_str(&self.number1(wn, &V::Num(*x), k.base, where_)?);
                        }
                        out.push(')');
                    }
                }
            }
            out.push(')');
            return Ok(out);
        }
        let items: &[V] = match v {
            V::Arr(a) => a,
            other => std::slice::from_ref(other),
        };
        let inner = Kind { depth: k.depth.saturating_sub(1), base: k.base, decl: k.decl };
        let mut out = String::with_capacity(2 + 12 * items.len());
        out.push('(');
        for (n, it) in items.iter().enumerate() {
            if n > 0 {
                out.push(',');
            }
            if inner.depth > 0 {
                out.push_str(&self.list(wn, it, &inner, where_)?);
            } else {
                out.push_str(&self.scalar(wn, it, inner.base, inner.decl, where_)?);
            }
        }
        out.push(')');
        Ok(out)
    }

    fn number1(&self, wn: &mut Vec<String>, v: &V, base: &str, where_: At<'_>) -> Res<String> {
        let mut v = v.clone();
        if let V::Str(s) = &v {
            let t = js::trim(s).to_string();
            if is_decimal_comma(&t) {
                // buildingSMART's ADD2_TC1 ifcXML examples write one real with a decimal comma (Precision="0,0001")
                wn.push(format!("{where_} is written \"{t}\" with a decimal comma, and is read as a point"));
                v = V::Num(js::to_number(&t.replace(',', ".")));
            }
        }
        if let V::Str(s) = &v {
            if !js::trim(s).is_empty() && js::to_number(s).is_finite() {
                v = V::Num(js::to_number(s));
            }
        }
        let x = match v {
            V::Num(x) if !x.is_nan() => x,
            _ => return Err(format!("{where_} has a value that is not a number")),
        };
        if base == "i" {
            integer_text(x)
        } else {
            real_text(x)
        }
    }

    /// A basic value, a reference, an enumeration or a typed wrapper, by its kind.
    fn scalar(&self, wn: &mut Vec<String>, v: &V, base: &str, decl: &str, where_: At<'_>) -> Res<String> {
        match v {
            V::Null => return Ok("$".to_string()),
            V::Str(s) if s == "*" => return Ok("*".to_string()),
            // a list of a type whose kind the table does not give: its items written as they come
            V::Arr(items) => {
                let mut parts: Vec<String> = Vec::new();
                for it in items {
                    parts.push(self.scalar(wn, it, "s", "", where_)?);
                }
                return Ok(format!("({})", parts.join(",")));
            }
            V::Obj(id) => {
                let id = *id;
                if self.is_reference(id) {
                    let target = match self.get(id, "ref") {
                        Some(V::Null) | None => self.get(id, "href").cloned(),
                        Some(r) => Some(r.clone()),
                    };
                    return self.ref_text(target.as_ref(), where_);
                }
                if let Some(V::Str(t)) = self.get(id, "type").cloned() {
                    if self.sch.is_entity(&t) {
                        if let Some(&n) = self.numbers.get(&id) {
                            return Ok(format!("#{n}"));
                        }
                        let attrs = self.sch.entity(&t).map(|e| e.attrs.clone()).unwrap_or_default();
                        let idv = self.id_of(id, &attrs).map(V::Str);
                        return self.ref_text(idv.as_ref(), where_);
                    }
                    // a SELECT takes its typed value (`IFCLABEL('x')`); a plain attribute takes the value inside the wrapper
                    if base == "x" || base == "r" {
                        return self.typed(wn, id, where_);
                    }
                    let inner = self.only_value(id, where_)?;
                    return self.scalar(wn, &inner, base, decl, where_);
                }
                return Err(format!("{where_} has an object with no type"));
            }
            _ => {}
        }
        if base == "r" {
            if let V::Str(s) = v {
                return self.ref_text(Some(&V::Str(s.clone())), where_);
            }
            return Err(format!("{where_} should refer to {}, and the value is not an id", if decl.is_empty() { "an entity" } else { decl }));
        }
        if base == "e" {
            let s = match v {
                V::Str(s) => s,
                _ => return Err(format!("{where_} is an enumeration, and the value is not a name")),
            };
            return Ok(format!(".{}.", strip_dots(s).to_uppercase()));
        }
        if base == "b" {
            if let V::Bool(b) = v {
                return Ok(if *b { ".T.".into() } else { ".F.".into() });
            }
            if matches!(v, V::Arr(_)) || matches!(v, V::Obj(_)) {
                return Err(to_typescript("a boolean given as an object"));
            }
            let t = js_string(v).to_lowercase();
            if t == "true" || t == "t" {
                return Ok(".T.".into());
            }
            if t == "false" || t == "f" {
                return Ok(".F.".into());
            }
            if t == "unknown" || t == "u" {
                return Ok(".U.".into());
            }
            return Err(format!("{where_} is a boolean, and the value is {}", json_of(v)));
        }
        if base == "i" || base == "n" {
            if let (V::Str(_), "n") = (v, base) {
                return self.number1(wn, v, "n", where_);
            }
            let x = match v {
                V::Str(s) => js::to_number(s),
                V::Num(x) => *x,
                V::Bool(_) => f64::NAN,
                _ => return Err(to_typescript("a number given as an object")),
            };
            if x.is_nan() {
                return Err(format!("{where_} is a number, and the value is {}", json_of(v)));
            }
            return if base == "i" { integer_text(x) } else { real_text(x) };
        }
        // a basic value of no known kind: a text, a boolean, or a number (an integer when it is whole)
        match v {
            V::Str(s) => Ok(step_string(s)),
            V::Bool(b) => Ok(if *b { ".T.".into() } else { ".F.".into() }),
            V::Num(x) => {
                if x.fract() == 0.0 {
                    integer_text(*x)
                } else {
                    real_text(*x)
                }
            }
            _ => Err(format!("{where_} has a value the reader does not take")),
        }
    }

    /// A typed wrapper: `IFCLENGTHMEASURE(3.)`. Its one value is the only key but `type`.
    fn typed(&self, wn: &mut Vec<String>, node: usize, where_: At<'_>) -> Res<String> {
        let tname = match self.get(node, "type") {
            Some(V::Str(t)) => t.clone(),
            _ => String::new(),
        };
        let ty = tname.to_uppercase();
        let v = self.only_value(node, where_)?;
        let kind = match self.sch.basic_type(&ty) {
            Some(k) => k,
            None => return Err(format!("{where_} has a type {tname} that the schema does not have")),
        };
        if kind == -1 {
            let k = guess_list_kind(&v);
            return Ok(format!("{ty}({})", self.step(wn, Some(&v), &k, where_)?));
        }
        if kind == 10 || kind == 4 {
            let arg = match &v {
                V::Str(s) => V::Num(js::to_number(s)),
                other => other.clone(),
            };
            let base = if kind == 10 { "i" } else { "n" };
            return Ok(format!("{ty}({})", self.number1(wn, &arg, base, where_)?));
        }
        if kind == 1 {
            return Ok(format!("{ty}({})", step_string(&js_string(&v))));
        }
        Ok(format!("{ty}({})", self.scalar(wn, &v, "b", "", where_)?))
    }

    /// The one value a typed wrapper holds, besides its `type` and `id`; null when it holds none.
    fn only_value(&self, node: usize, where_: At<'_>) -> Res<V> {
        let keys: Vec<String> = self.keys_js(node).into_iter().filter(|k| k != "type" && k != "id").collect();
        if keys.is_empty() {
            return Ok(V::Null);
        }
        if keys.len() != 1 {
            let tname = match self.get(node, "type") {
                Some(V::Str(t)) => t.clone(),
                _ => String::new(),
            };
            return Err(format!("{where_} has a typed value {tname} with {} values, where it has one", keys.len()));
        }
        Ok(self.get(node, &keys[0]).cloned().unwrap_or(V::Null))
    }

    /// The whole file's lines, after the numbering. The writer's notes are not returned, as the TypeScript does not.
    fn file(&mut self, header: &[String]) -> Res<String> {
        let mut data: Vec<String> = Vec::with_capacity(self.lines.len());
        for i in 0..self.lines.len() {
            data.push(self.line_for(i)?);
        }
        let mut out: Vec<String> = vec!["ISO-10303-21;".into(), "HEADER;".into()];
        out.extend(header.iter().cloned());
        out.push("ENDSEC;".into());
        out.push("DATA;".into());
        out.extend(data);
        out.push("ENDSEC;".into());
        out.push("END-ISO-10303-21;".into());
        out.push(String::new());
        Ok(out.join("\n"))
    }

    /// `headerLines`: the SPF header, from the header the reader found (`h`), with the defaults for what it does not give.
    fn header_lines(&self, schema_name: &str, h: Option<usize>) -> Vec<String> {
        let hget = |k: &str| -> Option<V> { h.and_then(|id| self.get(id, k).cloned()) };
        let node_of = |v: Option<V>| -> Option<usize> {
            match v {
                Some(V::Obj(id)) => Some(id),
                _ => None,
            }
        };
        let desc = node_of(hget("FILE_DESCRIPTION"));
        let name = node_of(hget("FILE_NAME"));
        let dget = |k: &str| -> Option<V> { desc.and_then(|id| self.get(id, k).cloned()) };
        let nget = |k: &str| -> Option<V> { name.and_then(|id| self.get(id, k).cloned()) };
        let description = nullish(dget("description"), hget("description"));
        let text = |v: Option<V>, fallback: &str| -> String {
            match v {
                Some(V::Str(s)) => s,
                Some(V::Arr(items)) if matches!(items.first(), Some(V::Str(_))) => items.iter().map(join_item).collect::<Vec<_>>().join(", "),
                _ => fallback.to_string(),
            }
        };
        let list = |v: Option<V>| -> String {
            match v {
                Some(V::Str(s)) => format!("({})", step_string(&s)),
                Some(V::Arr(items)) => format!("({})", items.iter().map(|x| step_string(&js_string(x))).collect::<Vec<_>>().join(",")),
                _ => "('')".to_string(),
            }
        };
        vec![
            format!("FILE_DESCRIPTION({},{});", list(description), step_string(&text(dget("implementation_level"), "2;1"))),
            format!(
                "FILE_NAME({},{},{},{},{},{},{});",
                step_string(&text(nullish(nget("name"), hget("name")), "")),
                step_string(&text(nullish(nget("time_stamp"), hget("timeStamp")), "")),
                list(nget("author")),
                list(nget("organization")),
                step_string(&text(nullish(nget("preprocessor_version"), hget("preprocessorVersion")), "")),
                step_string(&text(nullish(nget("originating_system"), hget("originatingSystem")), "")),
                step_string(&text(nget("authorization"), "")),
            ),
            format!("FILE_SCHEMA(({}));", step_string(schema_name)),
        ]
    }
}

/// `String(v)` for a reader's value: null is "null", an array joins its items, an object is "[object Object]".
pub fn js_string(v: &V) -> String {
    match v {
        V::Null => "null".into(),
        V::Bool(b) => b.to_string(),
        V::Num(x) => js::num_to_string(*x),
        V::Str(s) => s.clone(),
        V::Arr(items) => items.iter().map(join_item).collect::<Vec<_>>().join(","),
        V::Obj(_) => "[object Object]".into(),
    }
}

/// How `Array.prototype.join` writes an item: null is empty, anything else as `String` writes it.
pub fn join_item(v: &V) -> String {
    match v {
        V::Null => String::new(),
        other => js_string(other),
    }
}

/// `JSON.stringify(v)` for the values an error message quotes (a text, a number, a boolean or null).
pub fn json_of(v: &V) -> String {
    match v {
        V::Null => "null".into(),
        V::Bool(b) => b.to_string(),
        V::Num(x) => json_number(*x),
        V::Str(s) => json_string(s),
        // objects and lists are not quoted by the errors that use this
        other => js_string(other),
    }
}

/// `a ?? b`: a when it is neither null nor undefined, else b.
fn nullish(a: Option<V>, b: Option<V>) -> Option<V> {
    match a {
        Some(V::Null) | None => b,
        other => other,
    }
}

/// The kind of an attribute: its list depth, its base letter, and the class a reference or entity names.
#[derive(Clone, Debug)]
pub struct Kind<'a> {
    pub depth: usize,
    pub base: &'a str,
    pub decl: &'a str,
}

/// `kindOf`: a kind's list depth (the leading L's), and its base (`r:CLASS` for a reference to a class).
pub fn kind_of(kind: &str) -> Kind<'_> {
    let depth = kind.chars().take_while(|c| *c == 'L').count();
    let rest = &kind[depth..];
    if let Some(decl) = rest.strip_prefix("r:") {
        return Kind { depth, base: "r", decl };
    }
    Kind { depth, base: rest, decl: "" }
}

/// A number item of a list text: a number, or a point (its numbers) when the text is grouped by the point's dimension.
enum NumItem {
    Num(f64),
    Arr(Vec<f64>),
}

/// The numbers in a list written as one text (ifcText.ts's numbersIn), with the notes it makes.
fn numbers_in(text: &str, depth: usize, cls: &str, notes: &mut Vec<String>) -> Vec<NumItem> {
    let words: Vec<&str> = js::split_ws_iter(js::trim(text)).filter(|w| !w.is_empty()).collect();
    let upper = cls.to_uppercase();
    let dim = if upper.ends_with("2D") {
        2
    } else if upper.ends_with("3D") {
        3
    } else {
        0
    };
    let read = |w: &str, notes: &mut Vec<String>| -> f64 {
        if is_decimal_comma(w) && dim > 0 {
            notes.push(format!("{cls} has the coordinate {w} with a decimal comma, and is read as a point"));
            return js::to_number(&w.replace(',', "."));
        }
        js::to_number(w)
    };
    if depth <= 1 {
        return words.iter().map(|w| NumItem::Num(read(w, notes))).collect();
    }
    if dim > 0 {
        let flat: Vec<f64> = words.iter().map(|w| read(w, notes)).collect();
        let mut points: Vec<NumItem> = Vec::new();
        let mut i = 0;
        while i + dim <= flat.len() {
            points.push(NumItem::Arr(flat[i..i + dim].to_vec()));
            i += dim;
        }
        return points;
    }
    words.iter().map(|w| NumItem::Arr(w.split(',').map(js::to_number).collect())).collect()
}

/// `/^[+-]?\d+,\d+(E[+-]?\d+)?$/i`
fn is_decimal_comma(s: &str) -> bool {
    let c: Vec<char> = s.chars().collect();
    let mut i = 0;
    if i < c.len() && (c[i] == '+' || c[i] == '-') {
        i += 1;
    }
    let digits = |i: &mut usize| -> bool {
        let start = *i;
        while *i < c.len() && c[*i].is_ascii_digit() {
            *i += 1;
        }
        *i > start
    };
    if !digits(&mut i) {
        return false;
    }
    if i >= c.len() || c[i] != ',' {
        return false;
    }
    i += 1;
    if !digits(&mut i) {
        return false;
    }
    if i < c.len() && (c[i] == 'E' || c[i] == 'e') {
        let save = i;
        i += 1;
        if i < c.len() && (c[i] == '+' || c[i] == '-') {
            i += 1;
        }
        if !digits(&mut i) {
            i = save;
        }
    }
    i == c.len()
}

/// `guessListKind`: the kind of a list typed by a wrapper: integers when every number is whole, reals otherwise, nested when its items are lists.
fn guess_list_kind(v: &V) -> String {
    let mut nums: Vec<f64> = Vec::new();
    let mut nested = false;
    fn walk(x: &V, depth: usize, nums: &mut Vec<f64>, nested: &mut bool) {
        match x {
            V::Arr(items) => {
                if depth > 0 {
                    *nested = true;
                }
                for y in items {
                    walk(y, depth + 1, nums, nested);
                }
            }
            V::Str(s) => {
                for w in s.split(|c: char| c == ',' || js::is_space(c)).filter(|w| !w.is_empty()) {
                    nums.push(js::to_number(w));
                }
            }
            V::Num(n) => nums.push(*n),
            _ => {}
        }
    }
    walk(v, 0, &mut nums, &mut nested);
    let base = if nums.iter().all(|n| n.fract() == 0.0) { "i" } else { "n" };
    format!("{}{}", if nested { "LL" } else { "L" }, base)
}

/// The XML element (ifcText.ts's XmlElement): its name, its attributes in the order set, its children and its text.
#[derive(Debug, Default)]
pub struct El {
    name: String,
    attrs: Vec<(String, String)>,
    children: Vec<El>,
    text: String,
}

impl El {
    fn attr(&self, k: &str) -> Option<&str> {
        self.attrs.iter().find(|(n, _)| n == k).map(|(_, v)| v.as_str())
    }

    /// The attributes in JavaScript's key order.
    fn attrs_js(&self) -> Vec<(String, String)> {
        let keys: Vec<String> = self.attrs.iter().map(|(k, _)| k.clone()).collect();
        js_key_order(&keys).into_iter().map(|i| self.attrs[i].clone()).collect()
    }
}

/// `localAttr`: the local name of an attribute: `xsi:type` stays as it is, the rest drop any prefix.
fn local_attr(name: &str) -> String {
    if name.starts_with("xsi:") {
        return name.to_string();
    }
    match name.find(':') {
        Some(i) => name[i + 1..].to_string(),
        None => name.to_string(),
    }
}

/// `INVERSE_TO`: the attribute of a relation that names the entity it is nested under, by the element's name.
fn inverse_to(name: &str) -> Option<&'static str> {
    Some(match name {
        "IsDecomposedBy" => "RelatingObject",
        "ContainsElements" => "RelatingStructure",
        "IsDefinedBy" => "RelatedObjects",
        "HasAssociations" => "RelatedObjects",
        "ContainedInStructure" => "RelatedElements",
        "HasSubContexts" => "ParentContext",
        "IsTypedBy" => "RelatedObjects",
        _ => return None,
    })
}

/// `INVERSE_CLASS`: the relation class an inverse element stands for, when its element has no xsi:type.
fn inverse_class(name: &str) -> Option<&'static str> {
    match name {
        "IsTypedBy" => Some("IfcRelDefinesByType"),
        _ => None,
    }
}

/// `decode`: the XML entities of a text (the five named, and numeric references); a code point that is a lone surrogate
/// (which a Rust string cannot hold) goes to TypeScript, and one past U+10FFFF is the RangeError fromCodePoint throws.
fn decode(s: &str) -> Res<String> {
    let c: Vec<char> = s.chars().collect();
    let mut out = String::new();
    let mut i = 0;
    while i < c.len() {
        if c[i] != '&' {
            out.push(c[i]);
            i += 1;
            continue;
        }
        let rest: String = c[i + 1..].iter().take(40).collect();
        let named = [("amp;", "&"), ("lt;", "<"), ("gt;", ">"), ("quot;", "\""), ("apos;", "'")];
        if let Some((k, v)) = named.iter().find(|(k, _)| rest.starts_with(k)) {
            out.push_str(v);
            i += 1 + k.chars().count();
            continue;
        }
        // #x[0-9a-fA-F]+ or #[0-9]+, then ';'
        let mut j = i + 1;
        let mut matched: Option<(usize, u32)> = None;
        if j < c.len() && c[j] == '#' {
            j += 1;
            let hex = j < c.len() && c[j] == 'x';
            if hex {
                j += 1;
            }
            let start = j;
            while j < c.len() && (if hex { c[j].is_ascii_hexdigit() } else { c[j].is_ascii_digit() }) {
                j += 1;
            }
            if j > start && j < c.len() && c[j] == ';' {
                let digits: String = c[start..j].iter().collect();
                let v = js::parse_int(&digits, if hex { 16 } else { 10 });
                matched = Some((j + 1, 0));
                if !(v.is_finite() && v.fract() == 0.0 && (0.0..=1114111.0).contains(&v)) {
                    return Err(format!("Invalid code point {}", js::num_to_string(v)));
                }
                let cp = v as u32;
                if (0xD800..=0xDFFF).contains(&cp) {
                    return Err(to_typescript("a lone surrogate in a character reference"));
                }
                out.push(char::from_u32(cp).unwrap_or('\u{fffd}'));
            }
        }
        match matched {
            Some((end, _)) => i = end,
            None => {
                out.push('&');
                i += 1;
            }
        }
    }
    Ok(out)
}

/// `parseXml`: the elements, attributes, text, comments and the prolog of an ifcXML file, scanned as the TypeScript's regex
/// scans them (a stray `<` is skipped, and text runs to the next `<`).
pub fn parse_xml(text: &str) -> Res<El> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let c: Vec<char> = text.chars().collect();
    let n = c.len();
    let mut stack: Vec<El> = vec![El { name: "#document".into(), ..Default::default() }];
    let starts = |i: usize, s: &str| -> bool {
        let mut k = i;
        for ch in s.chars() {
            if k >= n || c[k] != ch {
                return false;
            }
            k += 1;
        }
        true
    };
    let find = |from: usize, s: &str| -> Option<usize> {
        let pat: Vec<char> = s.chars().collect();
        let mut k = from;
        while k + pat.len() <= n {
            if c[k..k + pat.len()] == pat[..] {
                return Some(k);
            }
            k += 1;
        }
        None
    };
    let mut i = 0;
    while i < n {
        if c[i] != '<' {
            let mut j = i;
            while j < n && c[j] != '<' {
                j += 1;
            }
            let t = decode(&c[i..j].iter().collect::<String>())?;
            stack.last_mut().expect("the document").text.push_str(&t);
            i = j;
            continue;
        }
        if starts(i, "<!--") {
            if let Some(end) = find(i + 4, "-->") {
                i = end + 3;
                continue;
            }
        }
        if starts(i, "<?") {
            if let Some(end) = find(i + 2, "?>") {
                i = end + 2;
                continue;
            }
        }
        if starts(i, "<!DOCTYPE") {
            if let Some(end) = (i + 9..n).find(|&k| c[k] == '>') {
                i = end + 1;
                continue;
            }
        }
        if starts(i, "<![CDATA[") {
            if let Some(end) = find(i + 9, "]]>") {
                let content: String = c[i + 9..end].iter().collect();
                stack.last_mut().expect("the document").text.push_str(&content);
                i = end + 3;
                continue;
            }
        }
        if let Some((next, closing, name, attrs, selfclose)) = tag_at(&c, i) {
            if closing {
                if stack.len() > 1 {
                    let el = stack.pop().expect("open element");
                    stack.last_mut().expect("parent").children.push(el);
                }
            } else {
                let local = match name.find(':') {
                    Some(p) => name[p + 1..].to_string(),
                    None => name.clone(),
                };
                let mut el = El { name: local, ..Default::default() };
                for (k, v) in attrs {
                    let val = decode(&v)?;
                    match el.attrs.iter().position(|(n, _)| *n == k) {
                        Some(p) => el.attrs[p].1 = val,
                        None => el.attrs.push((k, val)),
                    }
                }
                if selfclose {
                    stack.last_mut().expect("parent").children.push(el);
                } else {
                    stack.push(el);
                }
            }
            i = next;
            continue;
        }
        i += 1;
    }
    while stack.len() > 1 {
        let el = stack.pop().expect("open element");
        stack.last_mut().expect("parent").children.push(el);
    }
    Ok(stack.pop().expect("the document"))
}

/// The tag alternative of the regex at `i`: its end, whether it closes, its name, its attributes (name, raw value text with
/// quotes removed) and whether it is self-closing; None when no tag starts here.
fn tag_at(c: &[char], i: usize) -> Option<(usize, bool, String, Vec<(String, String)>, bool)> {
    let n = c.len();
    let mut j = i + 1;
    let closing = j < n && c[j] == '/';
    if closing {
        j += 1;
    }
    let name_start = j;
    let is_name_end = |ch: char| js::is_space(ch) || ch == '/' || ch == '>' || ch == '!' || ch == '?';
    while j < n && !is_name_end(c[j]) {
        j += 1;
    }
    if j == name_start {
        return None;
    }
    let name: String = c[name_start..j].iter().collect();
    let mut attrs: Vec<(String, String)> = Vec::new();
    loop {
        // (\s+ name \s* = \s* ("…" | '…'))
        let mut k = j;
        while k < n && js::is_space(c[k]) {
            k += 1;
        }
        if k == j {
            break;
        }
        let an_start = k;
        while k < n && !js::is_space(c[k]) && c[k] != '=' && c[k] != '/' && c[k] != '>' {
            k += 1;
        }
        if k == an_start {
            break;
        }
        let an: String = c[an_start..k].iter().collect();
        while k < n && js::is_space(c[k]) {
            k += 1;
        }
        if k >= n || c[k] != '=' {
            break;
        }
        k += 1;
        while k < n && js::is_space(c[k]) {
            k += 1;
        }
        if k >= n || (c[k] != '"' && c[k] != '\'') {
            break;
        }
        let q = c[k];
        let vs = k + 1;
        let mut e = vs;
        while e < n && c[e] != q {
            e += 1;
        }
        if e >= n {
            break;
        }
        let value: String = c[vs..e].iter().collect();
        attrs.push((an, value));
        j = e + 1;
    }
    let mut k = j;
    while k < n && js::is_space(c[k]) {
        k += 1;
    }
    let mut selfclose = false;
    if k < n && c[k] == '/' {
        selfclose = true;
        k += 1;
    }
    if k < n && c[k] == '>' {
        return Some((k + 1, closing, name, attrs, selfclose));
    }
    None
}

/// `ifcXmlToSpfWithNotes`: an IFC-XML text as SPF, with its notes.
pub fn ifc_xml_to_spf(text: &str, tables: &Value) -> Res<(String, Vec<String>)> {
    let doc = parse_xml(text)?;
    let root = match doc.children.first() {
        Some(r) => r,
        None => return Err("it isn't IFC-XML: it has no element".into()),
    };
    let s = root_schema(root, &doc, tables);
    let mut ctx = Ctx::new(s.0);
    let s_index = s.1;
    if s.2 {
        ctx.notes.push("the file names no schema: IFC4 is assumed".into());
    }
    // the root holds the entities, or is the one entity (IFC.JAVA's XML, whose root is the project)
    let holder: Vec<&El> = if ctx.sch.is_entity(&root.name) || root.attr("type").is_some() { vec![root] } else { root.children.iter().collect() };
    let entities: Vec<&El> = holder.iter().copied().filter(|c| ctx.sch.is_entity(&c.name) || c.attr("xsi:type").is_some()).collect();
    let others: Vec<&El> = holder.iter().copied().filter(|c| !entities.iter().any(|e| std::ptr::eq(*e, *c))).collect();
    for c in &others {
        if !c.name.to_lowercase().contains("header") {
            ctx.notes.push(format!("{} is not an entity, so it is not written", c.name));
        }
    }
    if !others.is_empty() && others.iter().any(|c| c.name.to_lowercase().contains("header")) {
        ctx.notes.push("the XML header is not read: the SPF header is written with defaults".into());
    }
    ctx.pending.clear();
    let mut nodes: Vec<V> = Vec::new();
    for c in &entities {
        let name = ctx.sch.entity_name(&c.name);
        nodes.push(V::Obj(ctx.xml_node(c, &name)?));
    }
    ctx.apply_pending_backs(&nodes);
    let extra = ctx.unreached_entities(&doc, &nodes)?;
    nodes.extend(extra);
    for nd in &nodes {
        ctx.number(nd, "")?;
    }
    let header = ctx.header_lines(&SCHEMA_NAMES[s_index - 1], None);
    let spf = ctx.file(&header)?;
    Ok((spf, dedupe(ctx.notes)))
}

const SCHEMA_NAMES: [&str; 3] = ["IFC2X3", "IFC4", "IFC4X3"];

/// The schema of an XML file's root, as the TypeScript picks it: (the table, the index 1..3, whether the file named none).
fn root_schema(root: &El, _doc: &El, tables: &Value) -> (Rc<Schema>, usize, bool) {
    let where_ = {
        let mut parts: Vec<String> = vec![root.attr("xmlns").unwrap_or("").to_string()];
        parts.extend(root.attrs.iter().map(|(_, v)| v.clone()));
        parts.join(" ")
    };
    let upper = where_.to_uppercase();
    let (index, none) = if upper.contains("IFC2X3") {
        (1, false)
    } else if upper.contains("IFC4X3") {
        (3, false)
    } else if upper.contains("IFC4") {
        (2, false)
    } else {
        (2, true)
    };
    (table_for(tables, index), index, none)
}

/// The schema tables ifc.wasm is built with: ifcText.ts's schemaTablesBlob of web-ifc's schemas (rust/schema_tables_gen.ts
/// writes it; ifcWasm.check.ts holds it to the TypeScript's tables).
static SCHEMA_BLOB: &[u8] = include_bytes!("schema_tables.bin");

thread_local! {
    /// Each built-in schema, built from SCHEMA_BLOB the first time it is asked for.
    static BUILT: std::cell::RefCell<[Option<Rc<Schema>>; 3]> = Default::default();
}

/// The table for schema `index` (1, 2 or 3): the built-in one when the TypeScript sends no tables (the module's own
/// tables, its usual call), or from the tables it sends, `[table1, table2, table3]`, as ifcWasm.check.ts does.
fn table_for(tables: &Value, index: usize) -> Rc<Schema> {
    if !matches!(tables, Value::Null | Value::Undefined) {
        return Rc::new(Schema::from_value(tables.at(index - 1)));
    }
    BUILT.with(|cell| {
        let mut built = cell.borrow_mut();
        built[index - 1].get_or_insert_with(|| Rc::new(Schema::from_blob(SCHEMA_BLOB, index - 1))).clone()
    })
}

/// Removes repeated notes, keeping the first of each (a JavaScript Set's order).
fn dedupe(notes: Vec<String>) -> Vec<String> {
    let mut seen: HashSet<String> = HashSet::default();
    notes.into_iter().filter(|n| seen.insert(n.clone())).collect()
}

impl Ctx {
    /// `unreachedEntities`: the entities the file names by reference that the containment walk did not reach, each converted
    /// from its own element, so that the reference has an entity to point at.
    fn unreached_entities(&mut self, doc: &El, nodes: &[V]) -> Res<Vec<V>> {
        let mut ref_ids: Vec<String> = Vec::new();
        let mut seen_ref: HashSet<String> = HashSet::default();
        let mut raw: HashMap<String, &El> = HashMap::default();
        fn walk<'a>(el: &'a El, ref_ids: &mut Vec<String>, seen: &mut HashSet<String>, raw: &mut HashMap<String, &'a El>) {
            for key in ["ref", "href"] {
                if let Some(v) = el.attr(key) {
                    if seen.insert(v.to_string()) {
                        ref_ids.push(v.to_string());
                    }
                }
            }
            if let Some(id) = el.attr("id") {
                raw.entry(id.to_string()).or_insert(el);
            }
            for c in &el.children {
                walk(c, ref_ids, seen, raw);
            }
        }
        walk(doc, &mut ref_ids, &mut seen_ref, &mut raw);
        let mut extra: Vec<V> = Vec::new();
        let have_init = self.nodes_by_id(nodes);
        let mut have: HashMap<String, usize> = have_init;
        let mut again = true;
        while again {
            again = false;
            for id in &ref_ids {
                if have.contains_key(id) {
                    continue;
                }
                let el = match raw.get(id) {
                    Some(el) => *el,
                    None => continue,
                };
                let t = el.attr("xsi:type").unwrap_or(&el.name).to_string();
                if !self.sch.is_entity(&t) {
                    continue;
                }
                let name = self.sch.entity_name(&t);
                let n = self.xml_node(el, &name)?;
                extra.push(V::Obj(n));
                for (k, v) in self.nodes_by_id(&[V::Obj(n)]) {
                    have.insert(k, v);
                }
                again = true;
            }
        }
        Ok(extra)
    }
}

/// `ifcJsonToSpfWithNotes`: an IFC-JSON text as SPF, with its notes.
pub fn ifc_json_to_spf(text: &str, tables: &Value) -> Res<(String, Vec<String>)> {

    // the sides of the reader that are not on the schema yet: the objects are built with the schema the header names
    let mut ctx = Ctx::new(Rc::new(Schema::default()));
    let root = ctx.parse_json(text)?;
    // the entities: under `data` or `DATA` (with a header beside them), or the root itself, or a list of them
    let (entities, header): (Vec<V>, Option<usize>) = match &root {
        V::Arr(items) => (items.clone(), None),
        V::Obj(rid) if matches!(ctx.get(*rid, "data"), Some(V::Arr(_))) || matches!(ctx.get(*rid, "DATA"), Some(V::Arr(_))) => {
            let data = nullish(ctx.get(*rid, "data").cloned(), ctx.get(*rid, "DATA").cloned()).unwrap_or(V::Null);
            let header = match ctx.get(*rid, "HEADER") {
                Some(V::Obj(h)) => Some(*h),
                _ => Some(*rid),
            };
            match data {
                V::Arr(items) => (items, header),
                // not a list: the TypeScript's own loop over it decides
                _ => return Err(to_typescript("the entities are not a list")),
            }
        }
        V::Obj(rid) if matches!(ctx.get(*rid, "type"), Some(V::Str(_))) => (vec![root.clone()], None),
        _ => return Err("it isn't IFC-JSON: it holds no entities".into()),
    };
    let header_id = header;
    let file_schema: Option<V> = match header_id {
        Some(h) => match ctx.get(h, "FILE_SCHEMA").cloned() {
            Some(V::Obj(fs)) => ctx.get(fs, "schema_identifiers").cloned(),
            _ => nullish(ctx.get(h, "schemaIdentifier").cloned(), ctx.get(h, "schemaIdentifiers").cloned()),
        },
        None => None,
    };
    let first = match &file_schema {
        Some(V::Arr(items)) => items.first().cloned(),
        other => other.clone(),
    };
    let schema_text = match first {
        None | Some(V::Null) => String::new(),
        Some(v) => js_string(&v),
    };
    let s_index = if schema_text.is_empty() {
        ctx.notes.push("the file names no schema: IFC4 is assumed".into());
        2
    } else {
        schema_index(&schema_text)?
    };
    ctx.sch = table_for(tables, s_index);
    for e in &entities {
        ctx.number(e, "")?;
    }
    let header_text = if schema_text.is_empty() { SCHEMA_NAMES[s_index - 1].to_string() } else { schema_text };
    let header = ctx.header_lines(&header_text, header_id);
    let spf = ctx.file(&header)?;
    Ok((spf, dedupe(ctx.notes)))
}

/// `schemaOf`: the schema a header names, as its table index; a schema Rodeo doesn't read is refused by name.
fn schema_index(name: &str) -> Res<usize> {
    let n = name.to_uppercase();
    if n.starts_with("IFC2X3") {
        return Ok(1);
    }
    if n.starts_with("IFC4X3") {
        return Ok(3);
    }
    if n.starts_with("IFC4") {
        return Ok(2);
    }
    Err(format!("it is {name}, a schema Rodeo doesn't read"))
}
