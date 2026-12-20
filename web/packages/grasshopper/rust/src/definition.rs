//! definition.ts in Rust: the archive tree into the component graph (the objects of the definition with their ports, the
//! wires between them, the canvas groups and the libraries). Nothing is evaluated. The keys of each object are set in
//! the order definition.ts sets them, which is the order its Value has.

use crate::archive::{child, children, format_err, index_order, item, js_string, rec_get, Chunk, GhErr, Item, Val, P, R};
use crate::gh::parse_gh;
use crate::jsx::{contains, eq, split, to_number, trim, u, JStr};
use crate::supplement::port_from;
use rodeo_format::js;

pub struct Definition {
    pub name: JStr,
    pub plugin_version: Option<String>,
    pub objects: Vec<Object>,
    pub wires: Vec<Wire>,
    pub groups: Vec<Group>,
    pub libraries: Vec<Library>,
}

pub struct Object {
    pub id: JStr,
    pub type_id: JStr,
    pub type_name: JStr,
    pub nickname: JStr,
    pub kind: &'static str,
    pub at: Option<(f64, f64)>,
    pub inputs: Vec<Port>,
    pub outputs: Vec<Port>,
    pub enabled: bool,
    pub preview: bool,
    /// the one key the kind sets after the ports (slider, text, and so on)
    pub extra: Extra,
    /// the expression of a Container that has one, set by supplement.ts
    pub expression: Option<JStr>,
}

/// The key a kind sets on its object, after the ports.
pub enum Extra {
    None,
    Slider { min: f64, max: f64, value: f64, digits: f64, integer: bool },
    Text(JStr),
    Toggle(bool),
    Choices(Vec<Choice>),
    /// a colour swatch: its colour, or undefined (the key is still set)
    Colour(Option<Argb>),
    Script { language: &'static str, code: JStr },
    Cluster(Box<Definition>),
    /// the archive chunk of an object this reader does not turn into fields
    Raw(Chunk),
}

pub struct Choice {
    pub name: JStr,
    pub expression: JStr,
    pub selected: bool,
}

/// An ARGB colour; R, G and B are undefined where the record has no such field.
pub struct Argb {
    pub a: f64,
    pub r: Option<f64>,
    pub g: Option<f64>,
    pub b: Option<f64>,
}

pub struct Port {
    pub id: JStr,
    pub name: JStr,
    pub nickname: JStr,
    pub access: &'static str,
    pub sources: Vec<JStr>,
    pub values: Vec<PValue>,
    pub modifiers: Modifiers,
}

pub struct Modifiers {
    pub flatten: bool,
    pub graft: bool,
    pub reverse: bool,
    pub simplify: bool,
    pub expression: Option<JStr>,
}

pub struct PValue {
    pub path: Vec<f64>,
    pub ty: JStr,
    pub value: Val,
}

pub struct Wire {
    pub from: JStr,
    pub to: JStr,
}

pub struct Group {
    pub id: JStr,
    pub name: JStr,
    pub nickname: JStr,
    pub colour: Option<Argb>,
    pub members: Vec<JStr>,
}

pub struct Library {
    pub name: JStr,
    pub id: JStr,
    pub version: JStr,
    pub author: JStr,
}

/// The GH type label a persistent item is named with, mapped to the names the graph uses (an own key only).
fn label_type(name: &[u16]) -> Option<&'static str> {
    const LABELS: &[(&str, &str)] = &[
        ("Coordinate", "point"),
        ("Interval", "interval"),
        ("string", "text"),
        ("null_string", "text"),
        ("ON_Data", "geometry"),
        ("RefID", "guid"),
        ("diffuse", "colour"),
        ("ambient", "colour"),
        ("emission", "colour"),
        ("specular", "colour"),
        ("color", "colour"),
        ("Plane", "plane"),
        ("Line", "line"),
        ("Size", "size"),
        ("Integer", "integer"),
    ];
    LABELS.iter().find(|(k, _)| eq(name, k)).map(|(_, v)| *v)
}

/// The type a persistent item is stored as: "integer" for an int32 "number", else its label, else its name.
pub fn value_type(name: &[u16], code: f64) -> JStr {
    if eq(name, "number") && code == 3.0 {
        return u("integer");
    }
    match label_type(name) {
        Some(t) => u(t),
        None => name.to_vec(),
    }
}

/// A string item's text, or "" (definition.ts's text).
pub fn text(c: &Chunk, name: &str) -> JStr {
    match item(c, name).map(|i| &i.value) {
        Some(Val::Str(s)) => s.clone(),
        _ => JStr::new(),
    }
}

/// A number item's value of the chunk, or the fallback (definition.ts's num).
fn num(c: Option<&Chunk>, name: &str, fallback: f64) -> f64 {
    match c.and_then(|c| item(c, name)).map(|i| &i.value) {
        Some(Val::Num(n)) => *n,
        _ => fallback,
    }
}

/// A boolean item's value, or the fallback (flag).
fn flag(c: &Chunk, name: &str, fallback: bool) -> bool {
    match item(c, name).map(|i| &i.value) {
        Some(Val::Bool(b)) => *b,
        _ => fallback,
    }
}

/// The position of a chunk's Pivot, or None (pointOf).
fn point_of(c: Option<&Chunk>) -> Option<(f64, f64)> {
    let v = c.and_then(|c| item(c, "Pivot"))?.value.clone();
    let x = rec_get(&v, "X")?;
    let y = rec_get(&v, "Y")?;
    Some((x, y))
}

/// The ARGB colour of a value that is a record with an A (argbOf).
pub fn argb_of(v: Option<&Val>) -> Option<Argb> {
    let v = v?;
    let a = rec_get(v, "A")?;
    Some(Argb { a, r: rec_get(v, "R"), g: rec_get(v, "G"), b: rec_get(v, "B") })
}

/// A path text "{0;1}" as indexes (pathOf): braces and white space dropped, the parts read as numbers.
pub fn path_of(text: &[u16]) -> Vec<f64> {
    let body: Vec<u16> = text.iter().copied().filter(|&c| c != b'{' as u16 && c != b'}' as u16 && !crate::jsx::is_space(c)).collect();
    if body.is_empty() {
        return Vec::new();
    }
    split(&body, b';' as u16).into_iter().map(to_number).collect()
}

/// The persistent values of a parameter or a floating parameter's container (valuesOf).
fn values_of(parent: Option<&Chunk>) -> Vec<PValue> {
    let Some(pd) = parent.and_then(|p| child(p, "PersistentData")) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for branch in children(pd, "Branch") {
        let path = path_of(&text(branch, "Path"));
        for it in children(branch, "Item") {
            let Some(first) = it.items.first() else { continue };
            out.push(PValue { path: path.clone(), ty: value_type(&first.name, first.code), value: first.value.clone() });
        }
    }
    out
}

/// Input modifiers and expression of a parameter chunk (modifiersOf).
fn modifiers_of(c: &Chunk) -> Modifiers {
    let mapping = num(Some(c), "Mapping", 0.0);
    let expression = text(c, "InternalExpression");
    Modifiers {
        flatten: mapping == 1.0,
        graft: mapping == 2.0,
        reverse: false,
        simplify: mapping == 3.0 || flag(c, "SimplifyData", false),
        expression: if expression.is_empty() { None } else { Some(expression) },
    }
}

/// The access a number stands for: 2 tree, 1 list, anything else item.
pub fn access_of(n: f64) -> &'static str {
    if n == 2.0 {
        "tree"
    } else if n == 1.0 {
        "list"
    } else {
        "item"
    }
}

/// The Source items of a chunk in index order, as strings.
pub fn sources_of(c: &Chunk) -> Vec<JStr> {
    let mut srcs: Vec<&Item> = c.items.iter().filter(|i| eq(&i.name, "Source")).collect();
    srcs.sort_by(|a, b| index_order(a.index, b.index));
    srcs.into_iter().map(|i| js_string(&i.value)).collect()
}

/// A port read from a param_input or param_output chunk (portOf).
fn port_of(c: &Chunk) -> Port {
    Port {
        id: text(c, "InstanceGuid"),
        name: text(c, "Name"),
        nickname: text(c, "NickName"),
        access: access_of(num(Some(c), "Access", 0.0)),
        sources: sources_of(c),
        values: values_of(Some(c)),
        modifiers: modifiers_of(c),
    }
}

/// The chunks sorted by index, stable (definition.ts's indexed).
fn indexed(mut chunks: Vec<&Chunk>) -> Vec<&Chunk> {
    chunks.sort_by(|a, b| index_order(a.index, b.index));
    chunks
}

/// What kind of object a type name and its container make (kindOf).
fn kind_of(type_name: &[u16], c: &Chunk, has_ports: bool) -> &'static str {
    if eq(type_name, "Panel") {
        return "panel";
    }
    if eq(type_name, "Number Slider") {
        return "slider";
    }
    if eq(type_name, "Boolean Toggle") {
        return "toggle";
    }
    if eq(type_name, "Button") {
        return "button";
    }
    if eq(type_name, "Value List") {
        return "valuelist";
    }
    if eq(type_name, "Colour Swatch") {
        return "colour";
    }
    if eq(type_name, "Scribble") {
        return "scribble";
    }
    if eq(type_name, "Relay") {
        return "relay";
    }
    if eq(type_name, "Cluster") {
        return "cluster";
    }
    if eq(type_name, "Group") && item(c, "ID_Count").is_some() {
        return "group";
    }
    if type_name.ends_with(&u("Script")) && (item(c, "CodeInput").is_some() || child(c, "ScriptSource").is_some() || item(c, "ScriptSource").is_some()) {
        return "script";
    }
    if !has_ports && child(c, "PersistentData").is_some() {
        return "param";
    }
    if !has_ports && item(c, "ScriptSource").is_some() {
        return "script";
    }
    if has_ports {
        "component"
    } else {
        "other"
    }
}

/// The language and code of a script object (scriptOf).
fn script_of(type_name: &[u16], c: &Chunk) -> (&'static str, JStr) {
    if let Some(Val::Str(code)) = item(c, "CodeInput").map(|i| &i.value) {
        return ("python", code.clone());
    }
    let language = if contains(type_name, "VB") { "vb" } else { "csharp" };
    let code = match item(c, "ScriptSource").map(|i| &i.value) {
        Some(Val::Str(s)) => s.clone(),
        _ => JStr::new(),
    };
    (language, code)
}

/// A cluster's definition, read from its ClusterDocument archive (clusterOf). None when it does not read.
fn cluster_of(c: &Chunk, depth: usize) -> R<Option<Definition>> {
    if depth > crate::archive::MAX_NEST {
        panic!("the clusters nest too deeply");
    }
    let Some(doc) = item(c, "ClusterDocument") else { return Ok(None) };
    let Val::Bytes(bytes) = &doc.value else { return Ok(None) };
    match parse_gh(bytes).and_then(|root| to_definition_at(&root, u("cluster"), depth)) {
        Ok(d) => Ok(Some(d)),
        Err(GhErr::Format(_)) => Ok(None),
        Err(e) => Err(e),
    }
}

/// The graph of one archive tree, named `name` (toDefinition).
pub fn to_definition(root: &Chunk, name: JStr) -> R<Definition> {
    to_definition_at(root, name, 0)
}

/// The graph at a cluster depth (toDefinitionFromRoot).
fn to_definition_at(root: &Chunk, name: JStr, depth: usize) -> R<Definition> {
    // a top-level file keeps its definition under "Definition"; a cluster's archive is the definition itself
    let def: &Chunk = if eq(&root.name, "Document") {
        root
    } else {
        child(root, "Definition").ok_or_else(|| format_err(&[P::S("the Grasshopper archive has no Definition chunk")]))?
    };

    // a version record (one with a Major) reads as "major.minor.revision"; anything else is no version
    let plugin_version = match item(def, "plugin_version").map(|i| &i.value) {
        Some(v) if rec_get(v, "Major").is_some() => {
            let part = |k: &str| rec_get(v, k).map(js::num_to_string).unwrap_or_else(|| "undefined".to_string());
            Some(format!("{}.{}.{}", part("Major"), part("Minor"), part("Revision")))
        }
        _ => None,
    };

    let mut objects: Vec<Object> = Vec::new();
    let mut wires: Vec<Wire> = Vec::new();
    let mut groups: Vec<Group> = Vec::new();
    let object_list = match child(def, "DefinitionObjects") {
        Some(oc) => indexed(children(oc, "Object")),
        None => Vec::new(),
    };

    for o in object_list {
        let type_id = text(o, "GUID");
        let type_name = text(o, "Name");
        let c = child(o, "Container").ok_or_else(|| format_err(&[P::S("the object "), P::U(&type_name), P::S(" has no Container")]))?;
        // ports are param_input/param_output chunks, or, for some components, a ParameterData chunk holding
        // InputParam/OutputParam chunks: read both the same way
        let any_port = children(c, "param_input").len() + children(c, "param_output").len() > 0;
        let pdata = if any_port { None } else { child(c, "ParameterData") };
        let inputs: Vec<Port> = match pdata {
            Some(pd) => indexed(children(pd, "InputParam")).into_iter().map(port_from).collect(),
            None => indexed(children(c, "param_input")).into_iter().map(port_of).collect(),
        };
        let outputs: Vec<Port> = match pdata {
            Some(pd) => indexed(children(pd, "OutputParam")).into_iter().map(port_from).collect(),
            None => indexed(children(c, "param_output")).into_iter().map(port_of).collect(),
        };
        let has_ports = any_port || pdata.is_some();
        let id = text(c, "InstanceGuid");
        let kind = kind_of(&type_name, c, has_ports);
        let mut obj = Object {
            id: id.clone(),
            type_id,
            type_name: type_name.clone(),
            nickname: text(c, "NickName"),
            kind,
            at: point_of(child(c, "Attributes")),
            inputs,
            outputs,
            enabled: flag(c, "Enabled", true),
            preview: !flag(c, "Hidden", false),
            extra: Extra::None,
            expression: None,
        };

        // a floating parameter is its own output: its persistent values sit on its container
        if kind == "param" {
            obj.outputs = vec![Port {
                id: id.clone(),
                name: text(c, "Name"),
                nickname: text(c, "NickName"),
                access: "item",
                sources: Vec::new(),
                values: values_of(Some(c)),
                modifiers: Modifiers { flatten: false, graft: false, reverse: false, simplify: false, expression: None },
            }];
        }

        // wires into the object itself (relays and parameters keep their source on the container)
        for i in c.items.iter().filter(|i| eq(&i.name, "Source")) {
            wires.push(Wire { from: js_string(&i.value), to: id.clone() });
        }

        match kind {
            "slider" => {
                let sl = child(c, "Slider");
                let digits = num(sl, "Digits", 0.0);
                obj.extra = Extra::Slider {
                    min: num(sl, "Min", 0.0),
                    max: num(sl, "Max", 100.0),
                    value: num(sl, "Value", 0.0),
                    digits,
                    integer: digits == 0.0,
                };
            }
            "panel" => obj.extra = Extra::Text(text(c, "UserText")),
            "scribble" => obj.extra = Extra::Text(text(c, "Text")),
            "toggle" => {
                obj.extra = Extra::Toggle(match item(c, "ToggleValue").map(|i| &i.value) {
                    Some(Val::Bool(b)) => *b,
                    _ => false,
                })
            }
            "valuelist" => {
                obj.extra = Extra::Choices(
                    children(c, "ListItem")
                        .into_iter()
                        .map(|li| Choice { name: text(li, "Name"), expression: text(li, "Expression"), selected: flag(li, "Selected", false) })
                        .collect(),
                )
            }
            "colour" => obj.extra = Extra::Colour(argb_of(item(c, "SwatchColor").map(|i| &i.value))),
            "script" => {
                let (language, code) = script_of(&type_name, c);
                obj.extra = Extra::Script { language, code };
            }
            "cluster" => {
                obj.extra = match cluster_of(c, depth + 1)? {
                    Some(d) => Extra::Cluster(Box::new(d)),
                    None => Extra::Raw(o.clone()),
                };
            }
            "group" => {
                let mut members: Vec<&Item> = c.items.iter().filter(|i| eq(&i.name, "ID")).collect();
                members.sort_by(|a, b| index_order(a.index, b.index));
                groups.push(Group {
                    id: id.clone(),
                    name: text(c, "Name"),
                    nickname: text(c, "NickName"),
                    colour: argb_of(item(c, "Colour").map(|i| &i.value)),
                    members: members.into_iter().map(|i| js_string(&i.value)).collect(),
                });
            }
            "other" => obj.extra = Extra::Raw(o.clone()),
            _ => {}
        }

        // a port's wires
        for p in &obj.inputs {
            for s in &p.sources {
                wires.push(Wire { from: s.clone(), to: p.id.clone() });
            }
        }
        objects.push(obj);
    }

    let libraries = match child(def, "GHALibraries") {
        Some(lc) => children(lc, "Library")
            .into_iter()
            .map(|l| {
                // older files name a library only by its assembly, "Name, Version=..., Culture=...": keep the first part
                let name = {
                    let n = text(l, "Name");
                    if n.is_empty() {
                        let asm = text(l, "AssemblyFullName");
                        trim(split(&asm, b',' as u16)[0]).to_vec()
                    } else {
                        n
                    }
                };
                let version = {
                    let v = text(l, "Version");
                    if v.is_empty() {
                        text(l, "AssemblyVersion")
                    } else {
                        v
                    }
                };
                Library { name, id: text(l, "Id"), version, author: text(l, "Author") }
            })
            .collect(),
        None => Vec::new(),
    };

    Ok(Definition { name, plugin_version, objects, wires, groups, libraries })
}
