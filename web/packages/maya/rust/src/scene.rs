//! mayaScene.ts: the scene a Maya file holds, before any geometry is worked out. Nodes are kept in the order the file
//! made them (the TypeScript's Map order), and refer to each other by index. The Map keyed by path and the Map of
//! short names are HashMaps, which only ever look things up.
//!
//! The scene's short texts (types, names, paths, attribute keys, values, connections) are `Text`s: a text of up to
//! INLINE bytes is held in the value itself, so a node, its name and its path cost no allocation. A scene of many
//! small nodes made of Strings spent most of its time in the allocator (a 20,000-node binary scene: 23 allocations a
//! node).

use rodeo_format::js;

use std::collections::HashMap;
use std::fmt;
use std::hash::{BuildHasherDefault, Hash, Hasher};
use std::ops::Deref;

/// A hasher for the scene's indexes of short texts (names, paths, attribute keys and the flat answer's text ids):
/// cheaper than SipHash on them, and eight bytes a step rather than one. Only ever used to look things up, so its
/// values never reach an answer.
#[derive(Default)]
pub struct Fnv(u64);

const MIX: u64 = 0x9e37_79b9_7f4a_7c15;

impl Hasher for Fnv {
    fn finish(&self) -> u64 {
        // the finaliser of murmur3, so the low bits (the table's index) depend on every bit of the text
        let mut h = self.0;
        h ^= h >> 33;
        h = h.wrapping_mul(0xff51_afd7_ed55_8ccd);
        h ^ (h >> 33)
    }
    fn write(&mut self, bytes: &[u8]) {
        let mut h = if self.0 == 0 { 0xcbf2_9ce4_8422_2325 } else { self.0 };
        let mut words = bytes.chunks_exact(8);
        for w in &mut words {
            let mut a = [0u8; 8];
            a.copy_from_slice(w);
            h = (h.rotate_left(23) ^ u64::from_le_bytes(a)).wrapping_mul(MIX);
        }
        for &b in words.remainder() {
            h = (h ^ b as u64).wrapping_mul(MIX);
        }
        self.0 = h;
    }
}

/// A HashMap keyed by FNV-1a. It only ever looks things up: nothing is built by iterating one.
pub type FnvMap<K, V> = HashMap<K, V, BuildHasherDefault<Fnv>>;

/// The longest text held in a `Text` without an allocation.
pub const INLINE: usize = 22;

/// A text of the scene: held in the value when it is INLINE bytes or fewer, else on the heap. It reads as its `str`
/// (Deref, Borrow, Hash and Eq agree with `str`'s), so a `Text` is looked up by `&str` in a map.
#[derive(Clone)]
pub enum Text {
    Inline { len: u8, bytes: [u8; INLINE] },
    Heap(String),
}

impl Default for Text {
    fn default() -> Text {
        Text::Inline { len: 0, bytes: [0; INLINE] }
    }
}

impl Text {
    /// The text `s`, held inline when it fits.
    pub fn new(s: &str) -> Text {
        Text::from_parts(&[s])
    }

    /// The parts end to end as one text (no intermediate String).
    pub fn from_parts(parts: &[&str]) -> Text {
        let n: usize = parts.iter().map(|p| p.len()).sum();
        if n <= INLINE {
            let mut bytes = [0u8; INLINE];
            let mut at = 0;
            for p in parts {
                bytes[at..at + p.len()].copy_from_slice(p.as_bytes());
                at += p.len();
            }
            Text::Inline { len: n as u8, bytes }
        } else {
            let mut s = String::with_capacity(n);
            for p in parts {
                s.push_str(p);
            }
            Text::Heap(s)
        }
    }

    /// The text's bytes (UTF-8, as the `str` it was made from).
    pub fn bytes(&self) -> &[u8] {
        match self {
            Text::Inline { len, bytes } => &bytes[..*len as usize],
            Text::Heap(s) => s.as_bytes(),
        }
    }

    pub fn as_str(&self) -> &str {
        match self {
            // only whole `str`s are ever stored, so this is valid UTF-8
            Text::Inline { .. } => std::str::from_utf8(self.bytes()).unwrap_or(""),
            Text::Heap(s) => s,
        }
    }
}

impl Deref for Text {
    type Target = str;
    fn deref(&self) -> &str {
        self.as_str()
    }
}

impl AsRef<str> for Text {
    fn as_ref(&self) -> &str {
        self.as_str()
    }
}

impl Hash for Text {
    fn hash<H: Hasher>(&self, state: &mut H) {
        state.write(self.bytes());
        state.write_u8(0xff);
    }
}

impl PartialEq for Text {
    fn eq(&self, other: &Text) -> bool {
        self.bytes() == other.bytes()
    }
}

impl Eq for Text {}

impl PartialEq<str> for Text {
    fn eq(&self, other: &str) -> bool {
        self.bytes() == other.as_bytes()
    }
}

impl PartialEq<&str> for Text {
    fn eq(&self, other: &&str) -> bool {
        self.bytes() == other.as_bytes()
    }
}

impl PartialEq<String> for Text {
    fn eq(&self, other: &String) -> bool {
        self.bytes() == other.as_bytes()
    }
}

impl fmt::Display for Text {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

impl fmt::Debug for Text {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt::Debug::fmt(self.as_str(), f)
    }
}

impl From<&str> for Text {
    fn from(s: &str) -> Text {
        Text::new(s)
    }
}

impl From<String> for Text {
    fn from(s: String) -> Text {
        if s.len() <= INLINE {
            Text::new(&s)
        } else {
            Text::Heap(s)
        }
    }
}

/// Up to this many attributes a node's are found by comparing keys; past it, by an index built then.
const ATTRS_SCANNED: usize = 12;

/// One value of an attribute: a number, or a word or string.
#[derive(Clone, Debug, PartialEq)]
pub enum MayaValue {
    Num(f64),
    Str(Text),
}

const NO_VALUE: MayaValue = MayaValue::Num(0.0);

/// The values one setAttr (or binary attribute chunk) gives. Up to three are held in the piece itself (a double3, a
/// matrix's row, most attributes), so a node's usual attributes cost no allocation; more go on the heap.
#[derive(Clone, Debug, PartialEq)]
pub enum Values {
    Inline { len: u8, vals: [MayaValue; 3] },
    Heap(Vec<MayaValue>),
}

impl Values {
    pub fn new() -> Values {
        Values::Inline { len: 0, vals: [NO_VALUE; 3] }
    }

    pub fn push(&mut self, v: MayaValue) {
        match self {
            Values::Inline { len, vals } if (*len as usize) < 3 => {
                vals[*len as usize] = v;
                *len += 1;
            }
            Values::Inline { len, vals } => {
                let mut heap: Vec<MayaValue> = Vec::with_capacity(8);
                heap.extend(vals[..*len as usize].iter().cloned());
                heap.push(v);
                *self = Values::Heap(heap);
            }
            Values::Heap(h) => h.push(v),
        }
    }
}

impl Default for Values {
    fn default() -> Values {
        Values::new()
    }
}

impl From<Vec<MayaValue>> for Values {
    fn from(v: Vec<MayaValue>) -> Values {
        if v.len() > 3 {
            return Values::Heap(v);
        }
        let mut out = Values::new();
        for x in v {
            out.push(x);
        }
        out
    }
}

impl std::ops::Deref for Values {
    type Target = [MayaValue];
    fn deref(&self) -> &[MayaValue] {
        match self {
            Values::Inline { len, vals } => &vals[..*len as usize],
            Values::Heap(h) => h,
        }
    }
}

impl<'a> IntoIterator for &'a Values {
    type Item = &'a MayaValue;
    type IntoIter = std::slice::Iter<'a, MayaValue>;
    fn into_iter(self) -> Self::IntoIter {
        self.iter()
    }
}

/// The values one setAttr (or binary attribute chunk) gives: from `start` when the plug is a ranged array.
#[derive(Clone, Debug, PartialEq)]
pub struct MayaAttr {
    pub start: Option<f64>,
    pub values: Values,
}

/// An attribute's pieces, in the order they were added. The first is held in place (most attributes are set once),
/// so an attribute set once costs no allocation.
#[derive(Clone, Debug, PartialEq, Default)]
pub enum Pieces {
    #[default]
    Empty,
    One(MayaAttr),
    Many(Vec<MayaAttr>),
}

impl Pieces {
    fn push(&mut self, piece: MayaAttr) {
        match self {
            Pieces::Empty => *self = Pieces::One(piece),
            Pieces::One(_) => {
                let Pieces::One(first) = std::mem::take(self) else { unreachable!() };
                *self = Pieces::Many(vec![first, piece]);
            }
            Pieces::Many(v) => v.push(piece),
        }
    }

    pub fn as_slice(&self) -> &[MayaAttr] {
        match self {
            Pieces::Empty => &[],
            Pieces::One(a) => std::slice::from_ref(a),
            Pieces::Many(v) => v,
        }
    }
}

impl std::ops::Deref for Pieces {
    type Target = [MayaAttr];
    fn deref(&self) -> &[MayaAttr] {
        self.as_slice()
    }
}

impl<'a> IntoIterator for &'a Pieces {
    type Item = &'a MayaAttr;
    type IntoIter = std::slice::Iter<'a, MayaAttr>;
    fn into_iter(self) -> Self::IntoIter {
        self.as_slice().iter()
    }
}

#[derive(Clone, Debug)]
pub struct MayaNode {
    pub type_: Text,
    /// the node's name, without its path or namespace colon
    pub name: Text,
    /// the node's path: its parent's path and its name, joined by `|`
    pub path: Text,
    /// the transforms it is placed under, as names or paths (the first is its parent, the rest are instances)
    pub parents: Vec<Text>,
    /// attributes by name, in the order they were first added
    pub attrs: Vec<(Text, Pieces)>,
    /// the attributes' places by key, once there are more than ATTRS_SCANNED (empty until then)
    attr_index: FnvMap<Text, usize>,
}

impl MayaNode {
    /// Where the attribute with this key is in `attrs`.
    fn attr_at(&self, key: &str) -> Option<usize> {
        if self.attrs.len() <= ATTRS_SCANNED {
            self.attrs.iter().position(|(k, _)| k.bytes() == key.as_bytes())
        } else {
            self.attr_index.get(&Text::new(key)).copied()
        }
    }

    /// The attribute pieces with this key (empty when the file does not set it).
    pub fn pieces(&self, key: &str) -> &[MayaAttr] {
        match self.attr_at(key) {
            Some(i) => self.attrs[i].1.as_slice(),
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
    /// "binary" for a Maya binary file, "ascii" for the rest (the TypeScript's `format`)
    pub binary: bool,
    /// the Maya version the header names
    pub version: Option<String>,
    /// the file's own fileInfo key and value pairs, in order
    pub file_info: Vec<(String, String)>,
    pub units: Units,
    /// the nodes, in the order the file made them
    pub nodes: Vec<MayaNode>,
    path_index: FnvMap<Text, usize>,
    /// the first node made with each short name (findNode reads only the first of byName's list)
    by_name: FnvMap<Text, usize>,
    /// plug connections: (source plug, destination plug)
    pub connections: Vec<(Text, Text)>,
    pub references: Vec<String>,
    pub requires: Vec<String>,
    /// commands and chunks the reader does not read, by name, with how many, in the order first counted
    pub unread: Vec<(String, f64)>,
    unread_index: FnvMap<String, usize>,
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
        if let [MayaValue::Num(a), MayaValue::Num(b), MayaValue::Num(c), ..] = &piece.values[..] {
            return [*a, *b, *c];
        }
    }
    fallback
}

/// `wordAttr`: the first word or string of an attribute, when the file gives one.
pub fn word_attr(node: &MayaNode, key: &str) -> Option<String> {
    for piece in node.pieces(key) {
        if let Some(MayaValue::Str(s)) = piece.values.first() {
            return Some(s.to_string());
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
            if let Some(&i) = self.path_index.get(&Text::new(&key)) {
                return Some(i);
            }
        }
        self.by_name.get(&Text::new(short_name(name))).copied()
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
            Some(u) => Text::from_parts(&[self.nodes[u].path.as_str(), "|", short]),
            None => Text::from_parts(&["|", short]),
        };
        if let Some(&i) = self.path_index.get(&path) {
            if self.nodes[i].type_ == "unknown" {
                self.nodes[i].type_ = Text::new(type_);
            }
            return i;
        }
        let parents = match (up, parent) {
            (Some(u), _) => vec![self.nodes[u].path.clone()],
            (None, Some(p)) if !p.is_empty() => vec![Text::new(p)],
            _ => Vec::new(),
        };
        let idx = self.nodes.len();
        self.nodes.push(MayaNode {
            type_: Text::new(type_),
            name: Text::new(short),
            path: path.clone(),
            parents,
            attrs: Vec::new(),
            attr_index: FnvMap::default(),
        });
        self.path_index.insert(path, idx);
        if !self.by_name.contains_key(&Text::new(short)) {
            self.by_name.insert(Text::new(short), idx);
        }
        idx
    }

    /// `nodeNamed`: the node with this name, made when the file has not made it yet.
    pub fn node_named(&mut self, name: &str, type_: &str) -> usize {
        if let Some(i) = self.find_node(name) {
            if self.nodes[i].type_ == "unknown" && type_ != "unknown" {
                self.nodes[i].type_ = Text::new(type_);
            }
            return i;
        }
        self.create_node_at(name, type_, None)
    }

    /// `countUnread`: counts one thing the reader did not read.
    pub fn count_unread(&mut self, what: &str) {
        match self.unread_index.get(what) {
            Some(&i) => self.unread[i].1 += 1.0,
            None => {
                self.unread_index.insert(what.to_string(), self.unread.len());
                self.unread.push((what.to_string(), 1.0));
            }
        }
    }

    /// `addAttr`: adds values to an attribute of a node (a later range is added after the earlier ones).
    pub fn add_attr(&mut self, node: usize, path: &str, values: Values) {
        let (key, start) = attr_key(path);
        self.insert_attr(node, key, start, values);
    }

    /// Adds a node as a scene the TypeScript made holds it (flat.rs's scene_from_flat): at its path, the first of its
    /// name unless one came before, nothing looked up or merged.
    pub fn push_node(&mut self, type_: Text, name: Text, path: Text, parents: Vec<Text>) -> usize {
        let idx = self.nodes.len();
        if !self.by_name.contains_key(&name) {
            self.by_name.insert(name.clone(), idx);
        }
        self.path_index.insert(path.clone(), idx);
        self.nodes.push(MayaNode { type_, name, path, parents, attrs: Vec::new(), attr_index: FnvMap::default() });
        idx
    }

    /// Adds one piece to a node's attribute `key` (after the attribute's earlier pieces).
    pub fn insert_attr(&mut self, node: usize, key: &str, start: Option<f64>, values: Values) {
        let n = &mut self.nodes[node];
        let i = match n.attr_at(key) {
            Some(i) => i,
            None => {
                n.attrs.push((Text::new(key), Pieces::Empty));
                let i = n.attrs.len() - 1;
                if i == ATTRS_SCANNED {
                    // past the scanned few: index them all from now on
                    for (j, (k, _)) in n.attrs.iter().enumerate() {
                        n.attr_index.insert(k.clone(), j);
                    }
                } else if i > ATTRS_SCANNED {
                    n.attr_index.insert(Text::new(key), i);
                }
                i
            }
        };
        n.attrs[i].1.push(MayaAttr { start, values });
    }
}
