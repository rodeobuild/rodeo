//! mayaScene.ts: the scene a Maya file holds, before any geometry is worked out. Nodes are kept in the order the file
//! made them (the TypeScript's Map order), and refer to each other by index. The Map keyed by path and the Map of
//! short names are HashMaps, which only ever look things up.

use rodeo_format::js;
use std::collections::HashMap;

/// One value of an attribute: a number, or a word or string.
#[derive(Clone, Debug, PartialEq)]
pub enum MayaValue {
    Num(f64),
    Str(String),
}

/// The values one setAttr (or binary attribute chunk) gives: from `start` when the plug is a ranged array.
#[derive(Clone, Debug, PartialEq)]
pub struct MayaAttr {
    pub start: Option<f64>,
    pub values: Vec<MayaValue>,
}

#[derive(Clone, Debug)]
pub struct MayaNode {
    pub type_: String,
    /// the node's name, without its path or namespace colon
    pub name: String,
    /// the node's path: its parent's path and its name, joined by `|`
    pub path: String,
    /// the transforms it is placed under, as names or paths (the first is its parent, the rest are instances)
    pub parents: Vec<String>,
    /// attributes by name, in the order they were first added
    pub attrs: Vec<(String, Vec<MayaAttr>)>,
    attr_index: HashMap<String, usize>,
}

impl MayaNode {
    /// The attribute pieces with this key (empty when the file does not set it).
    pub fn pieces(&self, key: &str) -> &[MayaAttr] {
        match self.attr_index.get(key) {
            Some(&i) => &self.attrs[i].1,
            None => &[],
        }
    }
}

#[derive(Clone, Debug, Default)]
pub struct Units {
    pub linear: Option<String>,
    pub angle: Option<String>,
    pub time: Option<String>,
}

#[derive(Clone, Debug, Default)]
pub struct Scene {
    /// the Maya version the header names
    pub version: Option<String>,
    /// the file's own fileInfo key and value pairs, in order
    pub file_info: Vec<(String, String)>,
    pub units: Units,
    /// the nodes, in the order the file made them
    pub nodes: Vec<MayaNode>,
    path_index: HashMap<String, usize>,
    by_name: HashMap<String, Vec<usize>>,
    /// plug connections: (source plug, destination plug)
    pub connections: Vec<(String, String)>,
    pub references: Vec<String>,
    pub requires: Vec<String>,
    pub warnings: Vec<String>,
}

/// A node's name as a plug or a path gives it: the last `|` part, with the namespace's leading colons taken off.
pub fn short_name(name: &str) -> &str {
    let last = match name.rfind('|') {
        Some(i) => &name[i + 1..],
        None => name,
    };
    last.trim_start_matches(':')
}

/// `plugOf`: `node.attr.path` split at its first dot (the attribute is empty when there is no dot).
pub fn plug_of(plug: &str) -> (&str, &str) {
    match plug.find('.') {
        Some(d) => (&plug[..d], &plug[d + 1..]),
        None => (plug, ""),
    }
}

/// `attrKey`: `vt[0:41]` is `vt` from 0, `iog[0].og[1].gcl` keeps its name whole.
pub fn attr_key(path: &str) -> (&str, Option<f64>) {
    if let Some(open) = path.find('[') {
        let ident = &path[..open];
        let ident_ok = ident.bytes().enumerate().all(|(i, c)| {
            if i == 0 {
                c.is_ascii_alphabetic() || c == b'_'
            } else {
                c.is_ascii_alphanumeric() || c == b'_'
            }
        });
        if ident_ok && !ident.is_empty() && path.ends_with(']') && path.len() > open + 1 {
            let inner = &path[open + 1..path.len() - 1];
            let digits = inner.bytes().take_while(|c| c.is_ascii_digit()).count();
            let rest = &inner[digits..];
            let rest_ok = rest.is_empty() || (rest.starts_with(':') && rest.len() > 1 && rest[1..].bytes().all(|c| c.is_ascii_digit()));
            if digits > 0 && rest_ok {
                return (ident, Some(js::to_number(&inner[..digits])));
            }
        }
    }
    (path, None)
}

/// `numberAttr`: the first number of an attribute, or the fallback when the file does not set it.
pub fn number_attr(node: &MayaNode, key: &str, fallback: f64) -> f64 {
    for piece in node.pieces(key) {
        if let Some(MayaValue::Num(v)) = piece.values.first() {
            return *v;
        }
    }
    fallback
}

/// `triple`: a node's first three numbers of an attribute (a double3), or the fallback when the file does not set them.
pub fn triple_of(node: &MayaNode, key: &str, fallback: [f64; 3]) -> [f64; 3] {
    for piece in node.pieces(key) {
        if let [MayaValue::Num(a), MayaValue::Num(b), MayaValue::Num(c), ..] = piece.values.as_slice() {
            return [*a, *b, *c];
        }
    }
    fallback
}

/// `wordAttr`: the first word or string of an attribute, when the file gives one.
pub fn word_attr(node: &MayaNode, key: &str) -> Option<String> {
    for piece in node.pieces(key) {
        if let Some(MayaValue::Str(s)) = piece.values.first() {
            return Some(s.clone());
        }
    }
    None
}

impl Scene {
    pub fn new() -> Scene {
        Scene::default()
    }

    /// `findNode`: a path (`|group|pCube1`) is looked up whole; a bare name is the first node the file made with
    /// that name. None when the file holds no such node.
    pub fn find_node(&self, name: &str) -> Option<usize> {
        if name.is_empty() {
            return None;
        }
        if name.contains('|') {
            let key = format!("|{}", name.trim_start_matches('|'));
            if let Some(&i) = self.path_index.get(&key) {
                return Some(i);
            }
        }
        self.by_name.get(short_name(name)).and_then(|v| v.first().copied())
    }

    /// `createNodeAt`: makes a node under a parent (or at the top), at the path its parent and name give; a node
    /// already at that path is returned, its type set when it was unknown.
    pub fn create_node_at(&mut self, name: &str, type_: &str, parent: Option<&str>) -> usize {
        let short = short_name(name);
        let up = match parent {
            Some(p) if !p.is_empty() => self.find_node(p),
            _ => None,
        };
        let path = match up {
            Some(u) => format!("{}|{}", self.nodes[u].path, short),
            None => format!("|{short}"),
        };
        if let Some(&i) = self.path_index.get(&path) {
            if self.nodes[i].type_ == "unknown" {
                self.nodes[i].type_ = type_.to_string();
            }
            return i;
        }
        let parents = match (up, parent) {
            (Some(u), _) => vec![self.nodes[u].path.clone()],
            (None, Some(p)) if !p.is_empty() => vec![p.to_string()],
            _ => Vec::new(),
        };
        let idx = self.nodes.len();
        self.nodes.push(MayaNode {
            type_: type_.to_string(),
            name: short.to_string(),
            path: path.clone(),
            parents,
            attrs: Vec::new(),
            attr_index: HashMap::new(),
        });
        self.path_index.insert(path, idx);
        self.by_name.entry(short.to_string()).or_default().push(idx);
        idx
    }

    /// `nodeNamed`: the node with this name, made when the file has not made it yet.
    pub fn node_named(&mut self, name: &str, type_: &str) -> usize {
        if let Some(i) = self.find_node(name) {
            if self.nodes[i].type_ == "unknown" && type_ != "unknown" {
                self.nodes[i].type_ = type_.to_string();
            }
            return i;
        }
        self.create_node_at(name, type_, None)
    }

    /// `addAttr`: adds values to an attribute of a node (a later range is added after the earlier ones).
    pub fn add_attr(&mut self, node: usize, path: &str, values: Vec<MayaValue>) {
        let (key, start) = attr_key(path);
        let n = &mut self.nodes[node];
        let i = match n.attr_index.get(key) {
            Some(&i) => i,
            None => {
                n.attrs.push((key.to_string(), Vec::new()));
                let i = n.attrs.len() - 1;
                n.attr_index.insert(key.to_string(), i);
                i
            }
        };
        n.attrs[i].1.push(MayaAttr { start, values });
    }
}
