//! The scene readers of ../src/read.ts: classic VRML and X3D text (ClassicReader: PROTOs and their instances, USE,
//! IS, EXTERNPROTO), X3D XML (nodeFromXml), and readScene, which reads one file to its top-level nodes. Nodes are
//! shared the way JavaScript shares objects: a USE and a PROTO's instance keep the node they name, and an IS gives the
//! field the instance gave (a list is one list, so a child pushed to it is seen by each).

use std::cell::{Cell, RefCell};
use std::collections::HashMap;
use std::rc::Rc;

use rodeo_codecs::gzip::gunzip;
use rodeo_codecs::xml::{attr, child, parse_xml, XmlNode};
use rodeo_format::{js, text};

use crate::tokens::{is_hex, is_number, tokenize, Kind, Tok};
use crate::{Level, EXPAND_LIMIT, FIELD_KINDS_LIST, MAX_FILE_DEPTH, MAX_PROTO_DEPTH, READ_LIMIT};

pub type NodeRef = Rc<VNode>;

/// A field's value (read.ts's Field): numbers, strings, a boolean, or the nodes it holds (a list shared as JavaScript
/// shares it).
#[derive(Clone)]
pub enum Field {
    N(Rc<Vec<f64>>),
    S(Rc<Vec<String>>),
    B(bool),
    Nodes(Rc<RefCell<Vec<NodeRef>>>),
}

impl Field {
    pub fn n(v: Vec<f64>) -> Field {
        Field::N(Rc::new(v))
    }
    pub fn s(v: Vec<String>) -> Field {
        Field::S(Rc::new(v))
    }
    pub fn nodes(v: Vec<NodeRef>) -> Field {
        Field::Nodes(Rc::new(RefCell::new(v)))
    }
}

/// One node of a scene: its kind (the node type's name), its DEF name, and its fields by name.
#[derive(Clone)]
pub struct VNode {
    pub kind: String,
    pub def: Option<String>,
    pub fields: HashMap<String, Field>,
}

impl VNode {
    /// read.ts's nodesOf: the nodes a field holds ([] when it holds none).
    pub fn nodes(&self, f: &str) -> Vec<NodeRef> {
        match self.fields.get(f) {
            Some(Field::Nodes(v)) => v.borrow().clone(),
            _ => Vec::new(),
        }
    }

    /// read.ts's nodeOf: the first node a field holds.
    pub fn node(&self, f: &str) -> Option<NodeRef> {
        match self.fields.get(f) {
            Some(Field::Nodes(v)) => v.borrow().first().cloned(),
            _ => None,
        }
    }

    /// read.ts's nums.
    pub fn nums(&self, f: &str) -> &[f64] {
        match self.fields.get(f) {
            Some(Field::N(v)) => v,
            _ => &[],
        }
    }

    /// read.ts's num1: the first number, or the default.
    pub fn num1(&self, f: &str, d: f64) -> f64 {
        self.nums(f).first().copied().unwrap_or(d)
    }

    /// read.ts's strs.
    pub fn strs(&self, f: &str) -> &[String] {
        match self.fields.get(f) {
            Some(Field::S(v)) => v,
            _ => &[],
        }
    }

    /// read.ts's flag.
    pub fn flag(&self, f: &str, d: bool) -> bool {
        match self.fields.get(f) {
            None => d,
            Some(Field::B(b)) => *b,
            Some(Field::N(v)) if !v.is_empty() => v[0] != 0.0,
            Some(Field::S(v)) if !v.is_empty() => v[0] == "TRUE" || v[0] == "true",
            _ => d,
        }
    }
}

/// A PROTO's interface field: its kind (field, exposedField, ...), type, name and default value.
pub struct ProtoField {
    pub kind: String,
    pub typ: String,
    pub name: String,
    pub value: Field,
}

/// A PROTO: its interface, and its body as tokens, which each instance reads again with the instance's field values.
pub struct ProtoDef {
    pub name: String,
    pub fields: Vec<ProtoField>,
    pub body: Rc<Vec<Tok>>,
}

/// The files picked with a scene, by base name in lower case (a Map's keys are unique).
pub struct Files<'a> {
    pub map: HashMap<&'a str, &'a [u8]>,
}

/// What one parse has spent across the files it reads (read.ts's Budget).
pub struct Budget {
    pub expanded: Cell<usize>,
    pub read: Cell<usize>,
}

impl Budget {
    pub fn new() -> Budget {
        Budget { expanded: Cell::new(0), read: Cell::new(0) }
    }
}

/// What a file's classic readers share (read.ts's Shared): the DEF names, PROTOs and warnings; the files beside it;
/// how deep its files nest; and the parse's budget.
pub struct Shared<'a> {
    pub defs: RefCell<HashMap<String, NodeRef>>,
    pub protos: RefCell<HashMap<String, Rc<ProtoDef>>>,
    pub warnings: RefCell<Vec<String>>,
    pub files: Option<&'a Files<'a>>,
    pub file_depth: usize,
    pub budget: &'a Budget,
}

impl<'a> Shared<'a> {
    fn warn(&self, msg: String) {
        self.warnings.borrow_mut().push(msg);
    }
}

/// The base name of a URL (read.ts's baseName): its last path part, without a `#fragment`, in lower case.
pub fn base_name(url: &str) -> String {
    let mut s = js::trim(url);
    if s.starts_with(['"', '\'']) {
        s = &s[1..];
    }
    if s.ends_with(['"', '\'']) {
        s = &s[..s.len() - 1];
    }
    let s = s.split('#').next().unwrap_or("");
    s.rsplit(['/', '\\']).next().unwrap_or("").to_lowercase()
}

/// The bytes of the file beside the scene that a URL names (read.ts's siblingOf), or None when none is in the import.
pub fn sibling_of<'a>(files: Option<&Files<'a>>, url: &str) -> Option<&'a [u8]> {
    let f = files?;
    if url.contains("://") {
        return None;
    }
    let name = base_name(url);
    if name.is_empty() {
        return None;
    }
    f.map.get(name.as_str()).copied()
}

/// The value a field of this type has when an instance does not give it (read.ts's defaultOf).
fn default_of(typ: &str) -> Field {
    match typ {
        "SFNode" | "MFNode" => Field::nodes(Vec::new()),
        "SFString" | "MFString" => Field::s(Vec::new()),
        "SFBool" => Field::B(false),
        _ => Field::n(Vec::new()),
    }
}

/// Reads classic text into the scene's top-level nodes (read.ts's ClassicReader).
pub struct ClassicReader<'a> {
    t: Rc<Vec<Tok>>,
    at: usize,
    shared: Rc<Shared<'a>>,
    env: Option<Rc<HashMap<String, Field>>>,
    depth: usize,
    /// millimetres per unit, when the file gives an X3D UNIT length
    pub unit_mm: Option<f64>,
}

impl<'a> ClassicReader<'a> {
    pub fn new(t: Rc<Vec<Tok>>, shared: Rc<Shared<'a>>, env: Option<Rc<HashMap<String, Field>>>, depth: usize) -> Self {
        ClassicReader { t, at: 0, shared, env, depth, unit_mm: None }
    }

    fn is_p(&self, c: &str, o: usize) -> bool {
        self.t.get(self.at + o).is_some_and(|x| x.k == Kind::P && x.s == c)
    }

    /// read.ts's word(): the next token's text (empty past the end), always moving past it.
    fn word(&mut self) -> String {
        let w = self.t.get(self.at).map(|x| x.v()).unwrap_or_default();
        self.at += 1;
        w
    }

    /// whether the token `o` ahead starts a node: DEF, USE, or a type name followed by its brace
    fn starts_node(&self, o: usize) -> bool {
        match self.t.get(self.at + o) {
            Some(x) if x.k == Kind::I => {
                if x.s == "DEF" || x.s == "USE" {
                    true
                } else {
                    self.is_p("{", o + 1)
                }
            }
            _ => false,
        }
    }

    /// the tokens on the line the current token is on, consumed (a header statement, a ROUTE)
    fn line_tokens(&mut self) -> Vec<Tok> {
        let t = Rc::clone(&self.t);
        let mut out = Vec::new();
        if let Some(first) = t.get(self.at) {
            let line = first.line;
            while self.at < t.len() && t[self.at].line == line && !self.is_p("{", 0) && !self.is_p("}", 0) {
                out.push(t[self.at].clone());
                self.at += 1;
            }
        }
        out
    }

    fn warn(&self, msg: String) {
        self.shared.warn(msg);
    }

    /// A PROTO or EXTERNPROTO statement (read.ts's protoDef).
    fn proto_def(&mut self) -> Result<(), String> {
        let t = Rc::clone(&self.t);
        let external = t[self.at].is("EXTERNPROTO");
        self.at += 1;
        let name = self.word();
        let mut fields: Vec<ProtoField> = Vec::new();
        if self.is_p("[", 0) {
            self.at += 1;
            while self.at < t.len() && !self.is_p("]", 0) {
                let kind = self.word();
                let typ = self.word();
                let fname = self.word();
                let value = if !external && FIELD_KINDS_LIST.contains(&kind.as_str()) { self.value()? } else { None };
                let value = value.unwrap_or_else(|| default_of(&typ));
                fields.push(ProtoField { kind, typ, name: fname, value });
            }
            self.at += 1;
        }
        if external {
            let mut urls: Vec<String> = Vec::new();
            if t.get(self.at).is_some_and(|x| x.k == Kind::S) {
                urls.push(t[self.at].s.clone());
                self.at += 1;
            } else if self.is_p("[", 0) {
                self.at += 1;
                while self.at < t.len() && !self.is_p("]", 0) {
                    let y = &t[self.at];
                    self.at += 1;
                    if y.k == Kind::S {
                        urls.push(y.s.clone());
                    }
                }
                self.at += 1;
            }
            self.external_proto(&name, &urls);
            return Ok(());
        }
        if !self.is_p("{", 0) {
            self.warn(format!("PROTO {name} has no body"));
            return Ok(());
        }
        // the body runs to the brace that closes the one it opens
        let from = self.at + 1;
        let mut to = from;
        let mut depth: i64 = 0;
        for (i, x) in t.iter().enumerate().skip(self.at) {
            if x.k != Kind::P {
                continue;
            }
            if x.s == "{" {
                depth += 1;
            } else if x.s == "}" {
                depth -= 1;
                if depth == 0 {
                    to = i;
                    break;
                }
            }
        }
        let body = Rc::new(t[from..to].to_vec());
        self.shared.protos.borrow_mut().insert(name.clone(), Rc::new(ProtoDef { name, fields, body }));
        self.at = to + 1;
        Ok(())
    }

    /// An EXTERNPROTO's definition, read from the first file beside the scene (of its URLs) that holds a PROTO of its name.
    fn external_proto(&mut self, name: &str, urls: &[String]) {
        let sh = Rc::clone(&self.shared);
        for url in urls {
            let Some(bytes) = sibling_of(sh.files, url) else { continue };
            if sh.budget.read.get() + bytes.len() > READ_LIMIT {
                sh.warn(format!("EXTERNPROTO {name} is in {url}, which is not read: more than {} MB of files are read already", READ_LIMIT / 1024 / 1024));
                return;
            }
            sh.budget.read.set(sh.budget.read.get() + bytes.len());
            match read_scene(bytes, sh.files, sh.file_depth + 1, sh.budget) {
                Ok(sc) => {
                    if let Some(found) = sc.protos.get(name) {
                        sh.protos.borrow_mut().insert(name.to_string(), Rc::clone(found));
                        return;
                    }
                }
                Err(e) => {
                    sh.warn(format!("EXTERNPROTO {name} is in {url}, which is not read: {e}"));
                    return;
                }
            }
        }
        sh.warn(format!("EXTERNPROTO {name} is not in the import (pick or drop its file with the scene to read it): its instances are counted as skipped"));
    }

    /// An instance of a PROTO: its body read again with the instance's field values (read.ts's instance).
    fn instance(&mut self, proto: Rc<ProtoDef>, fields: &HashMap<String, Field>, def: Option<String>) -> Result<Option<NodeRef>, String> {
        if self.depth >= MAX_PROTO_DEPTH {
            self.warn(format!("PROTO {} is nested more than {MAX_PROTO_DEPTH} deep (or calls itself): this instance is left out", proto.name));
            return Ok(None);
        }
        let sh = Rc::clone(&self.shared);
        if sh.budget.expanded.get() + proto.body.len() > EXPAND_LIMIT {
            if !sh.warnings.borrow().iter().any(|w| w.starts_with("PROTO expansion")) {
                sh.warn(format!("PROTO expansion is cut past {EXPAND_LIMIT} tokens: the rest of its instances are left out"));
            }
            return Ok(None);
        }
        sh.budget.expanded.set(sh.budget.expanded.get() + proto.body.len());
        let mut env: HashMap<String, Field> = HashMap::new();
        for f in &proto.fields {
            if FIELD_KINDS_LIST.contains(&f.kind.as_str()) {
                env.insert(f.name.clone(), fields.get(&f.name).cloned().unwrap_or_else(|| f.value.clone()));
            }
        }
        let mut sub = ClassicReader::new(Rc::clone(&proto.body), Rc::clone(&sh), Some(Rc::new(env)), self.depth + 1);
        let top = sub.scene()?;
        let Some(root) = top.into_iter().next() else {
            self.warn(format!("PROTO {} has no node in its body", proto.name));
            return Ok(None);
        };
        match def {
            None => Ok(Some(root)),
            Some(d) => {
                let named = Rc::new(VNode { kind: root.kind.clone(), def: Some(d.clone()), fields: root.fields.clone() });
                sh.defs.borrow_mut().insert(d, Rc::clone(&named));
                Ok(Some(named))
            }
        }
    }

    /// the scene's top-level nodes; PROTO and EXTERNPROTO definitions are skipped
    pub fn scene(&mut self) -> Result<Vec<NodeRef>, String> {
        let t = Rc::clone(&self.t);
        let mut top = Vec::new();
        while self.at < t.len() {
            let x = &t[self.at];
            if x.k == Kind::I && (x.s == "PROTO" || x.s == "EXTERNPROTO") {
                self.proto_def()?;
            } else if x.k == Kind::I && x.s == "UNIT" {
                let toks = self.line_tokens();
                let category = toks.get(1).map(|y| y.v()).unwrap_or_default();
                let factor = match toks.get(3) {
                    Some(y) if y.k == Kind::N => Some(y.n),
                    _ => None,
                };
                if category == "length" {
                    if let Some(f) = factor {
                        self.unit_mm = Some(f * 1000.0);
                    }
                }
            } else if x.k == Kind::I && ["PROFILE", "COMPONENT", "META", "EXPORT", "IMPORT", "ROUTE"].contains(&x.s.as_str()) {
                self.line_tokens();
            } else if self.starts_node(0) {
                if let Some(c) = self.node()? {
                    top.push(c);
                }
            } else {
                self.warn(format!("unexpected {} at the top of the file", x.v()));
                self.at += 1;
            }
        }
        Ok(top)
    }

    /// a node: `DEF name Type { … }`, `USE name`, or `Type { … }`
    fn node(&mut self) -> Result<Option<NodeRef>, String> {
        let _level = Level::enter();
        self.node_inner()
    }

    fn node_inner(&mut self) -> Result<Option<NodeRef>, String> {
        let t = Rc::clone(&self.t);
        let x = &t[self.at];
        self.at += 1;
        if x.is("USE") {
            let name = self.word();
            let found = self.shared.defs.borrow().get(&name).cloned();
            if found.is_none() {
                self.warn(format!("USE {name} has no DEF before it in the file"));
            }
            return Ok(found);
        }
        let mut def: Option<String> = None;
        let mut kind = x.v();
        if x.is("DEF") {
            def = Some(self.word());
            kind = self.word();
        }
        if !self.is_p("{", 0) {
            self.warn(format!("{kind} has no body"));
            return Ok(None);
        }
        self.at += 1;
        let mut fields: HashMap<String, Field> = HashMap::new();
        self.body(&mut fields)?;
        let proto = self.shared.protos.borrow().get(&kind).cloned();
        if let Some(p) = proto {
            return self.instance(p, &fields, def);
        }
        let n = Rc::new(VNode { kind, def: def.clone(), fields });
        if let Some(d) = def {
            self.shared.defs.borrow_mut().insert(d, Rc::clone(&n));
        }
        Ok(Some(n))
    }

    /// a node's fields and child nodes, up to its closing brace; a child node without a field name goes to `children`
    fn body(&mut self, fields: &mut HashMap<String, Field>) -> Result<(), String> {
        let t = Rc::clone(&self.t);
        while self.at < t.len() && !self.is_p("}", 0) {
            let x = &t[self.at];
            if x.k == Kind::I && (x.s == "ROUTE" || x.s == "IS") {
                self.line_tokens();
            } else if x.k == Kind::I && (x.s == "PROTO" || x.s == "EXTERNPROTO") {
                self.proto_def()?;
            } else if self.starts_node(0) {
                if let Some(c) = self.node()? {
                    if let Some(Field::Nodes(v)) = fields.get("children") {
                        v.borrow_mut().push(c);
                    } else {
                        fields.insert("children".to_string(), Field::nodes(vec![c]));
                    }
                }
            } else if x.k == Kind::I && x.s.starts_with(|c: char| c.is_ascii_lowercase()) {
                let key = x.s.clone();
                self.at += 1;
                if let Some(v) = self.value()? {
                    fields.insert(key, v);
                }
            } else {
                self.warn(format!("unexpected {} inside a node", x.v()));
                self.at += 1;
            }
        }
        self.at += 1;
        Ok(())
    }

    /// a field's value: a list, a node, a run of numbers or strings, a boolean or an enumeration
    fn value(&mut self) -> Result<Option<Field>, String> {
        let t = Rc::clone(&self.t);
        let Some(x) = t.get(self.at) else { return Ok(None) };
        if x.k == Kind::P && x.s == "[" {
            self.at += 1;
            let mut nodes: Vec<NodeRef> = Vec::new();
            let mut ns: Vec<f64> = Vec::new();
            let mut ss: Vec<String> = Vec::new();
            while self.at < t.len() && !self.is_p("]", 0) && !self.is_p("}", 0) {
                if self.starts_node(0) {
                    if let Some(c) = self.node()? {
                        nodes.push(c);
                    }
                } else {
                    let y = &t[self.at];
                    self.at += 1;
                    if y.k == Kind::N {
                        ns.push(y.n);
                    } else if y.k == Kind::S || y.k == Kind::I {
                        ss.push(y.v());
                    }
                }
            }
            self.at += 1;
            if !nodes.is_empty() {
                return Ok(Some(Field::nodes(nodes)));
            }
            if !ss.is_empty() && ns.is_empty() {
                return Ok(Some(Field::s(ss)));
            }
            return Ok(Some(Field::n(ns)));
        }
        if self.starts_node(0) {
            let c = self.node()?;
            return Ok(Some(Field::nodes(c.into_iter().collect())));
        }
        if x.k == Kind::N {
            let mut ns: Vec<f64> = Vec::new();
            while let Some(y) = t.get(self.at) {
                if y.k != Kind::N {
                    break;
                }
                ns.push(y.n);
                self.at += 1;
            }
            return Ok(Some(Field::n(ns)));
        }
        if x.k == Kind::S {
            let mut ss: Vec<String> = Vec::new();
            while let Some(y) = t.get(self.at) {
                if y.k != Kind::S {
                    break;
                }
                ss.push(y.s.clone());
                self.at += 1;
            }
            return Ok(Some(Field::s(ss)));
        }
        if x.k == Kind::I && x.s == "NULL" {
            self.at += 1;
            return Ok(Some(Field::nodes(Vec::new())));
        }
        if x.k == Kind::I && (x.s == "TRUE" || x.s == "FALSE") {
            self.at += 1;
            return Ok(Some(Field::B(x.s == "TRUE")));
        }
        if x.k == Kind::I && x.s == "IS" {
            // a PROTO connection (IS): the interface field it names, as this instance gives it (nothing outside a PROTO body)
            let target = t.get(self.at + 1).map(|y| y.v()).unwrap_or_default();
            self.at += 2;
            return Ok(self.env.as_ref().and_then(|e| e.get(&target).cloned()));
        }
        self.at += 1;
        Ok(Some(Field::s(vec![x.v()])))
    }
}

// ---- XML (X3D's XML encoding) ----

/// The fields whose attribute values are strings even when they look like numbers.
const STRING_ATTR: [&str; 9] = ["url", "string", "description", "name", "type", "language", "filename", "key", "title"];
/// The element names that are not nodes: the header, the routes and the prototype bodies.
const NOT_NODE: [&str; 15] = [
    "head",
    "meta",
    "component",
    "unit",
    "ROUTE",
    "IS",
    "connect",
    "ProtoDeclare",
    "ExternProtoDeclare",
    "ProtoInterface",
    "ProtoBody",
    "field",
    "fieldValue",
    "Scene",
    "X3D",
];

fn is_texture_kind(kind: &str) -> bool {
    matches!(kind, "ImageTexture" | "PixelTexture" | "MovieTexture" | "MultiTexture")
}

/// The field a geometry's child element goes into, by the element's name (read.ts's GEOMETRY_FIELD).
fn geometry_field(kind: &str) -> Option<&'static str> {
    match kind {
        "Coordinate" | "CoordinateDouble" => Some("coord"),
        "Normal" => Some("normal"),
        "TextureCoordinate" => Some("texCoord"),
        "Color" | "ColorRGBA" => Some("color"),
        _ => None,
    }
}

/// The field an XML child element goes into under its parent: the one the classic syntax names for it.
fn container_for(parent: &str, kind: &str) -> String {
    if parent == "Appearance" {
        if kind == "TextureTransform" {
            return "textureTransform".to_string();
        }
        if is_texture_kind(kind) {
            return "texture".to_string();
        }
        // a material is a Material (or one of its X3D kinds); other children (LineProperties, FillProperties) keep their own field
        if kind.ends_with("Material") {
            return "material".to_string();
        }
        let mut chars = kind.chars();
        return match chars.next() {
            Some(c) => c.to_lowercase().collect::<String>() + chars.as_str(),
            None => String::new(),
        };
    }
    if parent == "Shape" {
        return if kind == "Appearance" { "appearance".to_string() } else { "geometry".to_string() };
    }
    geometry_field(kind).unwrap_or("children").to_string()
}

/// The quoted strings of an attribute value, as a global regex reads them: `"…"` or `'…'`, each escape kept as written,
/// and no escape across a line break (read.ts's `/"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'/g`).
fn quoted_parts(value: &str) -> Vec<String> {
    let c: Vec<char> = value.chars().collect();
    let n = c.len();
    let line_end = |ch: char| matches!(ch, '\n' | '\r' | '\u{2028}' | '\u{2029}');
    let mut out = Vec::new();
    let mut p = 0;
    while p < n {
        let q = c[p];
        if q == '"' || q == '\'' {
            let mut j = p + 1;
            let mut end = None;
            while j < n {
                if c[j] == q {
                    end = Some(j);
                    break;
                }
                if c[j] == '\\' {
                    if j + 1 < n && !line_end(c[j + 1]) {
                        j += 2;
                        continue;
                    }
                    break;
                }
                j += 1;
            }
            if let Some(j) = end {
                out.push(c[p + 1..j].iter().collect());
                p = j + 1;
                continue;
            }
        }
        p += 1;
    }
    out
}

/// An XML attribute's value as a field: quoted strings, a boolean, numbers, or one string.
fn attr_field(name: &str, value: &str) -> Field {
    if js::trim_start(value).starts_with(['"', '\'']) || STRING_ATTR.contains(&name) {
        let out = quoted_parts(value);
        return Field::s(if out.is_empty() { vec![value.to_string()] } else { out });
    }
    let t = js::trim(value);
    if t == "true" || t == "false" {
        return Field::B(t == "true");
    }
    let parts: Vec<&str> = t.split(|ch: char| js::is_space(ch) || ch == ',').filter(|p| !p.is_empty()).collect();
    if !parts.is_empty() && parts.iter().all(|p| is_number(p) || is_hex(p)) {
        return Field::n(parts.iter().map(|p| js::to_number(p)).collect());
    }
    Field::s(vec![value.to_string()])
}

/// The node's child under a field, appended to its list (created when the field is new or holds no nodes).
fn push_node(fields: &mut HashMap<String, Field>, name: &str, n: NodeRef) {
    if let Some(Field::Nodes(v)) = fields.get(name) {
        v.borrow_mut().push(n);
    } else {
        fields.insert(name.to_string(), Field::nodes(vec![n]));
    }
}

/// An XML element as a node: its attributes as fields, its element children as nodes under their fields (nodeFromXml).
fn node_from_xml(el: &XmlNode, defs: &mut HashMap<String, NodeRef>, warnings: &mut Vec<String>) -> Result<Option<NodeRef>, String> {
    let _level = Level::enter();
    if let Some(u) = attr(el, "USE") {
        let found = defs.get(u).cloned();
        if found.is_none() {
            warnings.push(format!("USE {u} has no DEF before it in the file"));
        }
        return Ok(found);
    }
    let mut fields: HashMap<String, Field> = HashMap::new();
    for (k, v) in &el.attrs {
        if k == "DEF" || k == "containerField" || k.starts_with("xmlns") || k.starts_with("xsd") || k.starts_with("xsi") {
            continue;
        }
        fields.insert(k.clone(), attr_field(k, v));
    }
    for c in &el.children {
        if c.name == "ProtoInstance" {
            // a PROTO instance is a node of the name it was declared with: counted as skipped when the walk meets it
            let field = attr(c, "containerField").unwrap_or("children");
            let kind = attr(c, "name").unwrap_or("ProtoInstance");
            let n = Rc::new(VNode { kind: kind.to_string(), def: None, fields: HashMap::new() });
            push_node(&mut fields, field, n);
            continue;
        }
        if NOT_NODE.contains(&c.name.as_str()) {
            continue;
        }
        if let Some(made) = node_from_xml(c, defs, warnings)? {
            let field = match attr(c, "containerField") {
                Some(f) => f.to_string(),
                None => container_for(&el.name, &c.name),
            };
            push_node(&mut fields, &field, made);
        }
    }
    let def = attr(el, "DEF").map(|d| d.to_string());
    let n = Rc::new(VNode { kind: el.name.clone(), def: def.clone(), fields });
    if let Some(d) = def {
        defs.insert(d, Rc::clone(&n));
    }
    Ok(Some(n))
}

/// The millimetres per unit an X3D XML file's `unit` element gives for length (a factor to metres), or None.
fn unit_of_xml(root: &XmlNode) -> Option<f64> {
    let head = child(root, "head")?;
    for u in &head.children {
        if u.name != "unit" || attr(u, "category") != Some("length") {
            continue;
        }
        let f = attr(u, "conversionFactor").map_or(f64::NAN, js::to_number);
        if f.is_finite() && f > 0.0 {
            return Some(f * 1000.0);
        }
    }
    None
}

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Version {
    V1,
    Classic,
    Xml,
}

/// A file read down to its top-level nodes (read.ts's Scene).
pub struct Scene {
    pub version: Version,
    pub top: Vec<NodeRef>,
    pub mm: f64,
    pub early: Vec<String>,
    pub protos: HashMap<String, Rc<ProtoDef>>,
}

/// A VRML or X3D file read to its nodes, gunzipped first (read.ts's readScene). An Err says why the file is refused.
pub fn read_scene<'a>(bytes: &[u8], files: Option<&'a Files<'a>>, file_depth: usize, budget: &'a Budget) -> Result<Scene, String> {
    if file_depth > MAX_FILE_DEPTH {
        return Err(format!("it is nested more than {MAX_FILE_DEPTH} files deep"));
    }
    let _level = Level::enter();
    let gz;
    let data: &[u8] = if bytes.len() >= 2 && bytes[0] == 0x1f && bytes[1] == 0x8b {
        gz = gunzip(bytes)?;
        &gz
    } else {
        bytes
    };
    let head64 = &data[..data.len().min(64)];
    let head = text::decode_latin1(head64);
    if head.contains("X3DB") || (head64.contains(&0) && !js::trim_start(&head).starts_with(['#', '<'])) {
        return Err("X3D binary (.x3db) isn't read yet".to_string());
    }
    let full = js::decode_utf8(data);
    let trimmed = js::trim_start(&full);
    let version = if trimmed.starts_with("#VRML V1.0") {
        Version::V1
    } else if trimmed.starts_with("#VRML V2.0") || trimmed.starts_with("#X3D") {
        Version::Classic
    } else if trimmed.starts_with('<') {
        Version::Xml
    } else {
        return Err("it isn't a VRML or X3D file".to_string());
    };

    if version == Version::Xml {
        let root = parse_xml(&full).map_err(|_| "it isn't an X3D XML file".to_string())?;
        if root.name.to_lowercase() == "x3d" && root.name != "X3D" {
            return Err("its root is <x3d>, not <X3D>: X3D XML names are case-sensitive, so it is not read".to_string());
        }
        if root.name != "X3D" {
            return Err("it isn't an X3D XML file".to_string());
        }
        let mm = unit_of_xml(&root).unwrap_or(1000.0);
        let mut defs: HashMap<String, NodeRef> = HashMap::new();
        let mut early: Vec<String> = Vec::new();
        let mut top = Vec::new();
        if let Some(scene_el) = child(&root, "Scene") {
            for c in &scene_el.children {
                if NOT_NODE.contains(&c.name.as_str()) || c.name == "ProtoDeclare" || c.name == "ExternProtoDeclare" {
                    continue;
                }
                if let Some(n) = node_from_xml(c, &mut defs, &mut early)? {
                    top.push(n);
                }
            }
        }
        return Ok(Scene { version, top, mm, early, protos: HashMap::new() });
    }

    let shared = Rc::new(Shared {
        defs: RefCell::new(HashMap::new()),
        protos: RefCell::new(HashMap::new()),
        warnings: RefCell::new(Vec::new()),
        files,
        file_depth,
        budget,
    });
    let mut reader = ClassicReader::new(Rc::new(tokenize(&full)), Rc::clone(&shared), None, 0);
    let top = reader.scene()?;
    let mut mm = 1000.0;
    if version == Version::Classic {
        if let Some(u) = reader.unit_mm {
            mm = u;
        }
    }
    let early = shared.warnings.borrow().clone();
    let protos = shared.protos.borrow().clone();
    Ok(Scene { version, top, mm, early, protos })
}
