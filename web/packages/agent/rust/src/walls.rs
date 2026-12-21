//! build.ts's walls, with the windows and doors in them, step for step: operation 4 of the build module, walls(where, spec,
//! name) gives { used, events }. used: the element's fields read (the TypeScript's Reader marks them). events: what the
//! TypeScript does to its output, in order: next (a name from the output's counter), group (a group key), add (a part),
//! note (a note). Each name, label or note is a list of pieces: a string, or a number standing for the result of the
//! earlier next or group event with that number (the counters are the TypeScript's, so the names come out the same).
//! An opening's unused fields become notes here, as the TypeScript's reader would.

use crate::build::{is_num, signed_area, P};
use crate::solids::{fmt, loft, mesh_of, prism_of, prism_of_clean, Rd, Shape, Unit};
use rodeo_format::js;
use rodeo_format::Value;
use std::borrow::Cow;
use std::collections::HashMap;

type V3 = [f64; 3];

const WALL_COLOR: &str = "#e9e4d8";
const FRAME_COLOR: &str = "#f4f4f0";
const GLASS_COLOR: &str = "#a9c7d6";
const STONE: &str = "#d8d2c4";
const TIMBER: &str = "#6b4a2f";
const OAK: &str = "#8a6a48";
const WINDOW_STYLES: [&str; 4] = ["casement", "sash", "fixed", "tilt"];
const DOOR_STYLES: [&str; 7] = ["panel", "plank", "ledged", "glazed", "french", "double", "stable"];

// ---- pieces of text, and the events ------------------------------------------------------------

/// One piece of a name or note: text, or the result of the event with this number.
#[derive(Clone, Debug)]
pub(crate) enum Pc {
    S(String),
    /// text known at compile time (a part's name, its " " and its kind): no String made for it
    St(&'static str),
    Slot(usize),
}

pub(crate) type Txt = Vec<Pc>;

pub(crate) fn lit(s: &str) -> Txt {
    vec![Pc::S(s.to_string())]
}

/// Pieces one after another.
pub(crate) fn tx(parts: &[Txt]) -> Txt {
    parts.iter().flatten().cloned().collect()
}

/// The events the TypeScript replays onto its output, written as they are made (the answer's layout: see `Em::flat`).
/// An event is written into the answer's body at once, with no event object kept: a part's name is written from its label
/// by reference (`add_named`), so a part makes no copy of its label and no String.
pub(crate) struct Em {
    body: Vec<f64>,
    nev: usize,
    tab: Tab,
    slots: usize,
}

// The flat answer (2026-12-21, one encoder for every element; 2026-12-22 with a string table): a Float64Array holding
// the strings once, then the fields read, then the events. Layout: string count, then each string (its length in UTF-16
// units, then the units); used count, then each used key (its table index); event count, then each event: its kind (1
// next, 2 group, 3 add, 4 note), then its fields, a string as its table index. A name or note (Txt) is its piece count,
// then per piece 0 and a string index, or 1 and the slot number. A shape is 0 (none), 1 and the prism (outline point
// count, the x and y of each point, z0, z1), or 2 and the mesh (face count, then per face its number count and its
// numbers). An add's group is 0 or 1 and a Txt; its opacity is 0 or 1 and a number.
/// Reads the flat input of a fast-lane call (the TypeScript writes it: numbers, and text as its length then its UTF-16
/// units, a length of 0 for none). None where the input is not as written (the TypeScript then runs the general call).
pub(crate) struct Cur<'a> {
    pub(crate) v: &'a [f64],
    pub(crate) at: usize,
}

impl<'a> Cur<'a> {
    pub(crate) fn new(v: &'a [f64]) -> Cur<'a> {
        Cur { v, at: 0 }
    }

    pub(crate) fn num(&mut self) -> Option<f64> {
        let x = *self.v.get(self.at)?;
        self.at += 1;
        Some(x)
    }

    /// A count or an index: a whole number of 0 or more.
    pub(crate) fn count(&mut self) -> Option<usize> {
        let x = self.num()?;
        if x < 0.0 || x.fract() != 0.0 || x > 1e7 {
            return None;
        }
        Some(x as usize)
    }

    /// Text: its length, then its units; None for a length of 0 (absent) or units that are not a string.
    pub(crate) fn text(&mut self) -> Option<Option<String>> {
        let n = self.count()?;
        if n == 0 {
            return Some(None);
        }
        let units = self.v.get(self.at..self.at + n)?;
        self.at += n;
        if units.iter().any(|&x| x < 0.0 || x > 65535.0 || x.fract() != 0.0) {
            return None;
        }
        // the same text as String::from_utf16 (a lone surrogate is None), with one String made
        let mut s = String::with_capacity(n);
        for r in char::decode_utf16(units.iter().map(|&x| x as u16)) {
            s.push(r.ok()?);
        }
        Some(Some(s))
    }

    /// Whether every number was read.
    pub(crate) fn done(&self) -> bool {
        self.at == self.v.len()
    }
}

fn put_str(out: &mut Vec<f64>, s: &str) {
    out.reserve(s.len() + 1);
    let at = out.len();
    out.push(0.0);
    for u in s.encode_utf16() {
        out.push(u as f64);
    }
    out[at] = (out.len() - at - 1) as f64;
}

/// A cheap hash for the answer's table (the default hasher costs more than the strings it looks up).
#[derive(Default)]
struct Fx(u64);

impl std::hash::Hasher for Fx {
    fn finish(&self) -> u64 {
        self.0
    }
    fn write(&mut self, bytes: &[u8]) {
        for &b in bytes {
            self.0 = (self.0.rotate_left(5) ^ b as u64).wrapping_mul(0x51_7c_c1_b7_27_22_0a_95);
        }
    }
}

/// The strings a flat answer names by index into this list rather than its own table (written as -(index + 1), so a
/// string is never written twice): the categories, the names and pieces of parts, and the fields read. build.ts's
/// FLAT_VOCAB is the same list in the same order (the checks compare the answers, so a difference shows).
pub(crate) const VOCAB: [&str; 114] = [
    "Walls",
    "Floors",
    "Windows",
    "Glazing",
    "Doors",
    "Steps",
    "Chimneys",
    "Garden",
    "Planting",
    "Fences",
    "Roof",
    "Window",
    "Door",
    "Wall",
    "Floor",
    "Slab",
    "Hedge",
    "Dormer",
    "Chimney",
    "Tree",
    "Shrub",
    "Fence",
    "Surface",
    " ",
    "frame",
    "leaf",
    "handle",
    "sash",
    "glazing bar",
    "glass",
    "panel",
    "lintel",
    "threshold",
    "sill",
    "sash lift",
    "mullion",
    "letterbox",
    "ledge",
    "knocker",
    "fastener",
    "drip",
    "brace",
    "board",
    "slab",
    "roof",
    "parapet",
    "step",
    "stack",
    "pot",
    "cap",
    "trunk",
    "foliage",
    "canopy",
    "fruit",
    "edging",
    "cheek",
    "wall",
    "base",
    "wallThickness",
    "line",
    "height",
    "a",
    "b",
    "at",
    "facing",
    "angle",
    "width",
    "style",
    "color",
    "glassColor",
    "glassOpacity",
    "metalColor",
    "panes",
    "leaves",
    "sillBoard",
    "handles",
    "frameDepth",
    "reveal",
    "frameColor",
    "leafThickness",
    "hinge",
    "top",
    "thickness",
    "outline",
    "path",
    "closed",
    "count",
    "rise",
    "going",
    "landing",
    "name",
    " step ",
    "Paving",
    "Ground",
    "Lawn",
    "Planting bed",
    "Water",
    "Gravel",
    "Path",
    "Patio",
    "Driveway",
    "Decking",
    "#bdb5a6",
    "#cfc8bb",
    "#8c9a64",
    "#6f9a3c",
    "#5b4633",
    "#4f7f99",
    "#c9bfa6",
    "#b9ab92",
    "#a8957d",
    "#3d3d3f",
    "#8a6a48",
    "#9a948a",
];

fn vocab_index(s: &str) -> Option<usize> {
    static MAP: std::sync::OnceLock<HashMap<&'static str, usize, std::hash::BuildHasherDefault<Fx>>> = std::sync::OnceLock::new();
    MAP.get_or_init(|| VOCAB.iter().enumerate().map(|(i, v)| (*v, i)).collect()).get(s).copied()
}

/// The answer's string table: each distinct string once, under its index. Strings known at compile time are kept as
/// borrowed (`idx_s`); the rest are copied once, when first seen. Found by a hash (the fast Fx), since a part's name
/// looks up several strings and a search through the list cost more than the hash.
struct Tab {
    list: Vec<Cow<'static, str>>,
    /// each string's index, kept once the list is longer than TAB_SMALL: a short list is searched (no map is made, and a
    /// search costs less than a hash), so an element with a few strings makes no hash table
    at: Option<HashMap<Cow<'static, str>, usize, std::hash::BuildHasherDefault<Fx>>>,
    /// the last index found for each compile-time string, by its address and length (direct-mapped): a static string's
    /// address and text never change, so a hit is the same index as a lookup would give
    recent: [(usize, usize, f64); 32],
}

/// The table's length above which its strings are also kept in a map (below it, a search of the list).
const TAB_SMALL: usize = 16;

impl Tab {
    /// the index of s in the table, if it is there
    fn find(&self, s: &str) -> Option<usize> {
        match &self.at {
            Some(m) => m.get(s).copied(),
            None => self.list.iter().position(|x| x.as_ref() == s),
        }
    }

    fn push(&mut self, s: Cow<'static, str>) -> usize {
        let i = self.list.len();
        if let Some(m) = &mut self.at {
            m.insert(s.clone(), i);
        }
        self.list.push(s);
        if self.at.is_none() && self.list.len() > TAB_SMALL {
            let mut m: HashMap<Cow<'static, str>, usize, std::hash::BuildHasherDefault<Fx>> = HashMap::default();
            for (k, x) in self.list.iter().enumerate() {
                m.insert(x.clone(), k);
            }
            self.at = Some(m);
        }
        i
    }

    /// the index of s, adding it (copied) if it is new; a string of the vocabulary is its negative index, as the TypeScript
    /// reads it (FLAT_VOCAB), so it is never written into the table
    fn idx(&mut self, s: &str) -> f64 {
        if let Some(v) = vocab_index(s) {
            return -(v as f64) - 1.0;
        }
        match self.find(s) {
            Some(i) => i as f64,
            None => self.push(Cow::Owned(s.to_string())) as f64,
        }
    }

    /// the index of a string known at compile time, adding it (borrowed) if it is new
    fn idx_s(&mut self, s: &'static str) -> f64 {
        let (p, n) = (s.as_ptr() as usize, s.len());
        let k = (p >> 3) & 31;
        let hit = self.recent[k];
        if hit.0 == p && hit.1 == n {
            return hit.2;
        }
        let i = match vocab_index(s) {
            Some(v) => -(v as f64) - 1.0,
            None => match self.find(s) {
                Some(i) => i as f64,
                None => self.push(Cow::Borrowed(s)) as f64,
            },
        };
        self.recent[k] = (p, n, i);
        i
    }
}

/// The pieces of a name or note, each as put_txt writes them (no piece count).
fn put_pieces(body: &mut Vec<f64>, tab: &mut Tab, t: &Txt) {
    for p in t {
        match p {
            Pc::S(s) => {
                let i = tab.idx(s.as_str());
                body.push(0.0);
                body.push(i);
            }
            Pc::St(s) => {
                let i = tab.idx_s(s);
                body.push(0.0);
                body.push(i);
            }
            Pc::Slot(i) => {
                body.push(1.0);
                body.push(*i as f64);
            }
        }
    }
}

fn put_shape(out: &mut Vec<f64>, s: &Option<Shape>) {
    match s {
        None => out.push(0.0),
        Some(Shape::Prism { outline, z0, z1 }) => {
            out.push(1.0);
            out.push(outline.len() as f64);
            for p in outline {
                out.push(p.x);
                out.push(p.y);
            }
            out.push(*z0);
            out.push(*z1);
        }
        Some(Shape::Mesh { faces }) => {
            out.push(2.0);
            out.push(faces.len() as f64);
            for f in faces {
                out.push((f.len() * 3) as f64);
                for p in f {
                    out.extend_from_slice(p);
                }
            }
        }
    }
}

impl Em {
    pub(crate) fn new() -> Em {
        let tab = Tab {
            list: Vec::with_capacity(16),
            at: None,
            recent: [(usize::MAX, 0, 0.0); 32],
        };
        Em { body: Vec::with_capacity(256), nev: 0, tab, slots: 0 }
    }

    fn slot(&mut self) -> Txt {
        self.slots += 1;
        vec![Pc::Slot(self.slots - 1)]
    }

    /// A name or note (Txt) into the body: its piece count, then its pieces.
    fn put_txt(&mut self, t: &Txt) {
        self.body.push(t.len() as f64);
        put_pieces(&mut self.body, &mut self.tab, t);
    }

    /// out.next(base): a name from the output's counter.
    pub(crate) fn next(&mut self, base: impl Into<Cow<'static, str>>) -> Txt {
        let i = match base.into() {
            Cow::Borrowed(s) => self.tab.idx_s(s),
            Cow::Owned(s) => self.tab.idx(&s),
        };
        self.nev += 1;
        self.body.push(1.0);
        self.body.push(i);
        self.slot()
    }

    /// out.group(label): the group key for things named label.
    pub(crate) fn group(&mut self, label: &Txt) -> Txt {
        self.nev += 1;
        self.body.push(2.0);
        self.put_txt(label);
        self.slot()
    }

    /// out.add(category, name, colour, shape, group, opacity).
    pub(crate) fn add(&mut self, cat: &'static str, name: Txt, color: &str, shape: Option<Shape>, group: Option<&Txt>, opacity: Option<f64>) {
        self.add_ref(cat, &name, color, shape, group, opacity);
    }

    /// out.add with the name given by reference (a label used by more than one part, not copied for each).
    pub(crate) fn add_ref(&mut self, cat: &'static str, name: &Txt, color: &str, shape: Option<Shape>, group: Option<&Txt>, opacity: Option<f64>) {
        self.nev += 1;
        self.body.push(3.0);
        let c = self.tab.idx_s(cat);
        self.body.push(c);
        self.put_txt(name);
        self.add_rest(color, shape, group, opacity);
    }

    /// out.add with the name `label`, then " " and `suffix`: the label is written by reference (no copy of it made).
    pub(crate) fn add_named(&mut self, cat: &'static str, label: &Txt, suffix: &'static str, color: &str, shape: Option<Shape>, group: Option<&Txt>, opacity: Option<f64>) {
        self.nev += 1;
        self.body.push(3.0);
        let c = self.tab.idx_s(cat);
        self.body.push(c);
        self.body.push((label.len() + 2) as f64);
        put_pieces(&mut self.body, &mut self.tab, label);
        let sp = self.tab.idx_s(" ");
        self.body.push(0.0);
        self.body.push(sp);
        let sf = self.tab.idx_s(suffix);
        self.body.push(0.0);
        self.body.push(sf);
        self.add_rest(color, shape, group, opacity);
    }

    /// out.add with the name `label`, then `suffix` and the number `n` (the steps: "Steps step 2"): the label by reference,
    /// the suffix by its vocabulary index, the number as its digits (a piece of kind 2, the number itself).
    pub(crate) fn add_numbered(&mut self, cat: &'static str, label: &Txt, suffix: &'static str, n: usize, color: &str, shape: Option<Shape>, group: Option<&Txt>, opacity: Option<f64>) {
        self.nev += 1;
        self.body.push(3.0);
        let c = self.tab.idx_s(cat);
        self.body.push(c);
        self.body.push((label.len() + 2) as f64);
        put_pieces(&mut self.body, &mut self.tab, label);
        let sf = self.tab.idx_s(suffix);
        self.body.push(0.0);
        self.body.push(sf);
        self.body.push(2.0);
        self.body.push(n as f64);
        self.add_rest(color, shape, group, opacity);
    }

    /// the colour, shape, group and opacity of an add
    fn add_rest(&mut self, color: &str, shape: Option<Shape>, group: Option<&Txt>, opacity: Option<f64>) {
        let k = self.tab.idx(color);
        self.body.push(k);
        put_shape(&mut self.body, &shape);
        match group {
            Some(g) => {
                self.body.push(1.0);
                self.put_txt(g);
            }
            None => self.body.push(0.0),
        }
        match opacity {
            Some(o) => {
                self.body.push(1.0);
                self.body.push(o);
            }
            None => self.body.push(0.0),
        }
    }

    /// out.note(text): the TypeScript prefixes the element's name.
    pub(crate) fn note(&mut self, text: Txt) {
        self.nev += 1;
        self.body.push(4.0);
        self.put_txt(&text);
    }

    /// The answer: the fields read (`used`) and these events, in the flat layout above.
    pub(crate) fn flat(&mut self, used: &[&'static str]) -> Vec<f64> {
        // the used keys' indices first (they may add to the table), held on the stack for a usual element
        let mut small = [0.0f64; 48];
        let mut large: Vec<f64> = Vec::new();
        let u: &[f64] = if used.len() <= small.len() {
            for (j, k) in used.iter().enumerate() {
                small[j] = self.tab.idx_s(k);
            }
            &small[..used.len()]
        } else {
            large.extend(used.iter().map(|k| self.tab.idx_s(k)));
            &large
        };
        let mut out: Vec<f64> = Vec::with_capacity(self.body.len() + u.len() + 8 * self.tab.list.len() + 2);
        out.push(self.tab.list.len() as f64);
        for s in &self.tab.list {
            put_str(&mut out, s);
        }
        out.push(used.len() as f64);
        out.extend_from_slice(u);
        out.push(self.nev as f64);
        out.extend_from_slice(&self.body);
        out
    }

    /// The reply: the flat answer as a Float64Array (the TypeScript's decodeEvents reads it).
    pub(crate) fn reply(&mut self, used: &[&'static str]) -> Value {
        Value::F64s(self.flat(used))
    }
}

// ---- the reader's other kinds of field (build.ts's reader, the parts solids.rs does not have) -----

impl<'a> Rd<'a> {
    /// bool: true or false; `def` when absent.
    pub(crate) fn boolean(&mut self, key: &'static str, def: bool) -> Result<bool, String> {
        let v = self.raw(key);
        if Self::absent(v) {
            return Ok(def);
        }
        match v {
            Value::Bool(b) => Ok(*b),
            _ => Err(self.fail(&format!("{key} must be true or false"))),
        }
    }

    /// pick: one of the options (any case); `def` when absent.
    pub(crate) fn pick(&mut self, key: &'static str, options: &[&'static str], def: &'static str) -> Result<&'static str, String> {
        let key = if self.window_alias && key == "style" { "windowStyle" } else { key };
        let v = self.raw(key);
        if Self::absent(v) {
            return Ok(def);
        }
        if let Value::Str(s) = v {
            let low = s.to_lowercase();
            if let Some(hit) = options.iter().find(|x| **x == low.as_str()) {
                return Ok(*hit);
            }
        }
        Err(self.fail(&format!("{key} must be one of {}", options.join(", "))))
    }

    /// flag: false, true (the first option), or one of the options; `def` when absent (None: false).
    pub(crate) fn flag(&mut self, key: &'static str, options: &[&'static str], def: Option<&'static str>) -> Result<Option<&'static str>, String> {
        let v = self.raw(key);
        if Self::absent(v) {
            return Ok(def);
        }
        match v {
            Value::Bool(false) => return Ok(None),
            Value::Bool(true) => return Ok(Some(options[0])),
            Value::Str(s) => {
                let low = s.to_lowercase();
                if let Some(hit) = options.iter().find(|x| **x == low.as_str()) {
                    return Ok(Some(*hit));
                }
            }
            _ => {}
        }
        Err(self.fail(&format!("{key} must be true, false or one of {}", options.join(", "))))
    }

    /// text: a non-empty string, trimmed; None when absent.
    pub(crate) fn text(&mut self, key: &'static str) -> Result<Option<String>, String> {
        let v = self.raw(key);
        if Self::absent(v) {
            return Ok(None);
        }
        match v {
            Value::Str(s) if !s.trim().is_empty() => Ok(Some(s.trim().to_string())),
            _ => Err(self.fail(&format!("{key} must be a non-empty string"))),
        }
    }

    /// panes: [columns, rows], whole numbers from 1 to 12; a string "3x2", or {cols, rows}; `def` when absent.
    pub(crate) fn panes(&mut self, key: &'static str, def: (f64, f64)) -> Result<(f64, f64), String> {
        let v = self.raw(key);
        if Self::absent(v) {
            return Ok(def);
        }
        let pair: Vec<Value> = match v {
            Value::Arr(items) => items.clone(),
            Value::Nums(ns) => ns.iter().map(|x| Value::Num(*x)).collect(),
            Value::Str(s) => s
                .split(|c: char| matches!(c, 'x' | 'X' | '×' | '*'))
                .map(|part| {
                    let t = part.trim();
                    Value::Num(if t.is_empty() { 0.0 } else { t.parse::<f64>().unwrap_or(f64::NAN) })
                })
                .collect(),
            Value::Obj(_) => {
                let cols = v.get("cols");
                let cols = if Self::absent(cols) { v.get("columns").clone() } else { cols.clone() };
                vec![cols, v.get("rows").clone()]
            }
            _ => Vec::new(),
        };
        let ok = |x: &Value| is_num(x).is_some_and(|n| n.fract() == 0.0 && (1.0..=12.0).contains(&n));
        if pair.len() != 2 || !pair.iter().all(ok) {
            return Err(self.fail(&format!("{key} must be [columns, rows], whole numbers from 1 to 12")));
        }
        Ok((is_num(&pair[0]).unwrap_or(0.0), is_num(&pair[1]).unwrap_or(0.0)))
    }

    /// list: a list of objects; none when absent.
    pub(crate) fn list(&mut self, key: &'static str) -> Result<Vec<&'a Value>, String> {
        let v: &'a Value = self.raw(key);
        if Self::absent(v) {
            return Ok(Vec::new());
        }
        match v {
            Value::Arr(items) if items.iter().all(|x| matches!(x, Value::Obj(_))) => Ok(items.iter().collect()),
            Value::Nums(ns) if ns.is_empty() => Ok(Vec::new()),
            _ => Err(self.fail(&format!("{key} must be a list of objects"))),
        }
    }

    /// has: the field is set (it does not count as read).
    pub(crate) fn has(&self, key: &'static str) -> bool {
        !Self::absent(self.spec.get(key))
    }

    /// unused: the fields of an object not read (and not "kind"), in order.
    pub(crate) fn unused(&self) -> Vec<String> {
        match self.spec {
            Value::Obj(kv) => kv
                .iter()
                .filter(|(k, v)| !matches!(v, Value::Undefined) && !self.used.iter().any(|u| *u == k.as_str()))
                .map(|(k, _)| k.as_str().to_string())
                .collect(),
            _ => Vec::new(),
        }
    }
}

// ---- points and frames (build.ts's helpers) ----------------------------------------------------

pub(crate) fn pp(x: f64, y: f64) -> P {
    P { x, y }
}
pub(crate) fn padd(a: P, b: P) -> P {
    pp(a.x + b.x, a.y + b.y)
}
pub(crate) fn psub(a: P, b: P) -> P {
    pp(a.x - b.x, a.y - b.y)
}
pub(crate) fn pmul(a: P, k: f64) -> P {
    pp(a.x * k, a.y * k)
}
pub(crate) fn pdot(a: P, b: P) -> f64 {
    a.x * b.x + a.y * b.y
}
pub(crate) fn pcross(a: P, b: P) -> f64 {
    a.x * b.y - a.y * b.x
}
pub(crate) fn pleft(a: P) -> P {
    pp(-a.y, a.x)
}
fn plen(a: P) -> f64 {
    js::hypot(&[a.x, a.y])
}
pub(crate) fn pdist(a: P, b: P) -> f64 {
    js::hypot(&[a.x - b.x, a.y - b.y])
}
pub(crate) fn punit(a: P) -> P {
    let l = plen(a);
    let l = if l == 0.0 || l.is_nan() { 1.0 } else { l };
    pmul(a, 1.0 / l)
}
/// Math.min(hi, Math.max(lo, v))
pub(crate) fn clamp(v: f64, lo: f64, hi: f64) -> f64 {
    hi.min(lo.max(v))
}

/// meet: where two lines (point p, direction d; point q, direction e) cross, or None if they are parallel.
pub(crate) fn meet(p: P, d: P, q: P, e: P) -> Option<P> {
    let den = pcross(d, e);
    if den.abs() < 1e-9 {
        return None;
    }
    Some(padd(p, pmul(d, pcross(psub(q, p), e) / den)))
}

/// clip: the part of a convex loop where a·x + b·y + c ≤ 0.
pub(crate) fn clip(poly: &[P], a: f64, b: f64, c: f64) -> Vec<P> {
    let k = js::hypot(&[a, b]);
    if k < 1e-12 {
        return if c > 0.0 { Vec::new() } else { poly.to_vec() };
    }
    let f = |p: P| {
        let v = (a * p.x + b * p.y + c) / k;
        if v.abs() < 1e-7 {
            0.0
        } else {
            v
        }
    };
    let mut out = Vec::new();
    for i in 0..poly.len() {
        let p = poly[i];
        let q = poly[(i + 1) % poly.len()];
        let fp = f(p);
        let fq = f(q);
        if fp <= 0.0 {
            out.push(p);
        }
        if (fp < 0.0 && fq > 0.0) || (fp > 0.0 && fq < 0.0) {
            let t = fp / (fp - fq);
            out.push(pp(p.x + (q.x - p.x) * t, p.y + (q.y - p.y) * t));
        }
    }
    out
}

/// A box's frame: an origin, the along (s) and across (n) axes, and the height the frame stands on.
#[derive(Clone, Copy)]
pub(crate) struct Frame {
    pub(crate) o: P,
    pub(crate) s: P,
    pub(crate) n: P,
    pub(crate) z: f64,
}

pub(crate) fn fpt(f: &Frame, s: f64, n: f64) -> P {
    padd(f.o, padd(pmul(f.s, s), pmul(f.n, n)))
}

fn fv3(f: &Frame, s: f64, n: f64, z: f64) -> V3 {
    let p = fpt(f, s, n);
    [p.x, p.y, f.z + z]
}

/// A box in a frame, as an upright prism.
pub(crate) fn fbox(f: &Frame, s0: f64, s1: f64, n0: f64, n1: f64, z0: f64, z1: f64) -> Option<Shape> {
    let o = [fpt(f, s0, n0), fpt(f, s1, n0), fpt(f, s1, n1), fpt(f, s0, n1)];
    let (zlo, zhi) = (f.z + z0.min(z1), f.z + z0.max(z1));
    // a rectangle with every side over 0.02 mm is what tidy (0.01 mm) leaves as it is: each corner stands off the line
    // through its neighbours by at least side/√2 (over 0.01), and no two corners are near: so prism_of's tidy is skipped
    let side = |a: P, b: P| ((a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y)).sqrt();
    if (0..4).all(|i| side(o[i], o[(i + 1) % 4]) > 0.02) {
        return prism_of_clean(&o, zlo, zhi);
    }
    prism_of(&o, zlo, zhi)
}

/// A convex profile in a frame's s-z plane, run across from n0 to n1.
pub(crate) fn fprofile(f: &Frame, prof: &[(f64, f64)], n0: f64, n1: f64) -> Option<Shape> {
    let a: Vec<V3> = prof.iter().map(|&(s, z)| fv3(f, s, n0, z)).collect();
    let b: Vec<V3> = prof.iter().map(|&(s, z)| fv3(f, s, n1, z)).collect();
    mesh_of(&loft(&a, &b))
}

// ---- the walls' runs --------------------------------------------------------------------------

/// One straight run of a wall: its centre line, and where its faces start and end along it.
#[derive(Clone, Copy)]
pub(crate) struct Run {
    a: P,
    u: P,
    len: f64,
    l0: f64,
    l1: f64,
    r0: f64,
    r1: f64,
}

/// The runs along a centre line, mitred where they meet; very sharp corners are squared off instead.
pub(crate) fn wall_runs(path: &[P], closed: bool, t: f64) -> (Vec<Run>, usize) {
    let m = path.len();
    let n = if closed { m } else { m - 1 };
    let mut runs: Vec<Run> = Vec::with_capacity(n);
    for i in 0..n {
        let a = path[i];
        let b = path[(i + 1) % m];
        let l = pdist(a, b);
        runs.push(Run { a, u: punit(psub(b, a)), len: l, l0: 0.0, l1: l, r0: 0.0, r1: l });
    }
    let mut squared = 0;
    let start = if closed { 0 } else { 1 };
    let end = if closed { m } else { m - 1 };
    for k in start..end {
        let pi = (k + n - 1) % n;
        let qi = k;
        let (p, q) = (runs[pi], runs[qi]);
        let c = pdot(p.u, q.u);
        if c > 1.0 - 1e-9 {
            continue;
        }
        if c < -0.966 {
            squared += 1;
            continue;
        }
        for side in [1.0_f64, -1.0] {
            let pm = padd(p.a, pmul(pleft(p.u), (side * t) / 2.0));
            let qm = padd(q.a, pmul(pleft(q.u), (side * t) / 2.0));
            let Some(x) = meet(pm, p.u, qm, q.u) else { continue };
            let sp = pdot(psub(x, p.a), p.u);
            let sq = pdot(psub(x, q.a), q.u);
            if side > 0.0 {
                runs[pi].l1 = sp;
                runs[qi].l0 = sq;
            } else {
                runs[pi].r1 = sp;
                runs[qi].r0 = sq;
            }
        }
    }
    (runs, squared)
}

/// A run's footprint between two distances along its centre line (either may be infinite).
pub(crate) fn run_piece(r: &Run, t: f64, c0: f64, c1: f64) -> Vec<P> {
    let n = pleft(r.u);
    let at = |s: f64, side: f64| padd(padd(r.a, pmul(r.u, s)), pmul(n, (side * t) / 2.0));
    let mut quad = vec![at(r.r0, -1.0), at(r.r1, -1.0), at(r.l1, 1.0), at(r.l0, 1.0)];
    if c0.is_finite() {
        quad = clip(&quad, -r.u.x, -r.u.y, pdot(r.a, r.u) + c0);
    }
    if c1.is_finite() {
        quad = clip(&quad, r.u.x, r.u.y, -pdot(r.a, r.u) - c1);
    }
    quad
}

/// The straight part of a run, clear of the corners at its ends.
fn clear_of(r: &Run) -> (f64, f64) {
    (r.l0.max(r.r0).max(0.0), r.l1.min(r.r1).min(r.len))
}

/// A path's points with repeats dropped; a last point back on the first closes it.
pub(crate) fn path_of(rd: &mut Rd, key: &'static str, closed_def: bool) -> Result<(Vec<P>, bool), String> {
    let raw = rd.pts(key, 2)?;
    let closed0 = rd.boolean("closed", closed_def)?;
    let (path, closed, enough) = path_rules(&raw, closed0);
    if !enough {
        return Err(rd.fail(&format!("{key} needs at least {} distinct points", if closed { 3 } else { 2 })));
    }
    Ok((path, closed))
}

/// path_of's rules on the points as given: a point the same as the one before it is dropped, and a last point at the
/// first closes the loop. Gives the path, whether it is closed, and whether it has enough points for that.
pub(crate) fn path_rules(raw: &[P], closed0: bool) -> (Vec<P>, bool, bool) {
    let mut closed = closed0;
    let mut path: Vec<P> = raw.iter().enumerate().filter(|(i, p)| *i == 0 || pdist(**p, raw[*i - 1]) > 0.5).map(|(_, p)| *p).collect();
    if path.len() > 2 && pdist(path[0], path[path.len() - 1]) <= 0.5 {
        path.pop();
        closed = true;
    }
    let enough = !(path.len() < 2 || (closed && path.len() < 3));
    (path, closed, enough)
}

// ---- windows and doors --------------------------------------------------------------------------

// ---- the fields of a window or door, read from the agent's spec (Rd) or from the fast lane's flat spec (FlatFields) ----

/// The reads window_in, door_in and an opening's own fields make: each marks the field read, as Rd does, and fails as Rd
/// does. Rd reads the spec; FlatFields reads the numbers the TypeScript writes for the fast lane (elements.rs opening_fast).
pub(crate) trait Fields {
    fn has(&self, key: &'static str) -> bool;
    fn fail(&self, m: &str) -> String;
    fn num(&mut self, key: &'static str, def: Option<f64>, lo: f64, hi: f64, unit: Unit) -> Result<f64, String>;
    fn int(&mut self, key: &'static str, def: f64, lo: f64, hi: f64) -> Result<f64, String>;
    fn color(&mut self, key: &'static str, def: &str) -> Result<String, String>;
    fn pick(&mut self, key: &'static str, options: &[&'static str], def: &'static str) -> Result<&'static str, String>;
    fn flag(&mut self, key: &'static str, options: &[&'static str], def: Option<&'static str>) -> Result<Option<&'static str>, String>;
    fn boolean(&mut self, key: &'static str, def: bool) -> Result<bool, String>;
    fn panes(&mut self, key: &'static str, def: (f64, f64)) -> Result<(f64, f64), String>;
    fn pt(&mut self, key: &'static str) -> Result<P, String>;
    /// a door's step: true is 150, false or absent 0, a height from 0 to 1000
    fn step(&mut self) -> Result<f64, String>;
}

impl<'a> Fields for Rd<'a> {
    fn has(&self, key: &'static str) -> bool {
        Rd::has(self, key)
    }
    fn fail(&self, m: &str) -> String {
        Rd::fail(self, m)
    }
    fn num(&mut self, key: &'static str, def: Option<f64>, lo: f64, hi: f64, unit: Unit) -> Result<f64, String> {
        Rd::num(self, key, def, lo, hi, unit)
    }
    fn int(&mut self, key: &'static str, def: f64, lo: f64, hi: f64) -> Result<f64, String> {
        Rd::int(self, key, def, lo, hi)
    }
    fn color(&mut self, key: &'static str, def: &str) -> Result<String, String> {
        Rd::color(self, key, def)
    }
    fn pick(&mut self, key: &'static str, options: &[&'static str], def: &'static str) -> Result<&'static str, String> {
        Rd::pick(self, key, options, def)
    }
    fn flag(&mut self, key: &'static str, options: &[&'static str], def: Option<&'static str>) -> Result<Option<&'static str>, String> {
        Rd::flag(self, key, options, def)
    }
    fn boolean(&mut self, key: &'static str, def: bool) -> Result<bool, String> {
        Rd::boolean(self, key, def)
    }
    fn panes(&mut self, key: &'static str, def: (f64, f64)) -> Result<(f64, f64), String> {
        Rd::panes(self, key, def)
    }
    fn pt(&mut self, key: &'static str) -> Result<P, String> {
        Rd::pt(self, key)
    }
    fn step(&mut self) -> Result<f64, String> {
        let v: &'a Value = self.raw("step");
        match v {
            Value::Bool(true) => Ok(150.0),
            Value::Undefined | Value::Null | Value::Bool(false) => Ok(0.0),
            v => match is_num(v) {
                Some(x) if (0.0..=1000.0).contains(&x) => Ok(x),
                _ => Err(self.fail("step must be true, false or a height from 0 to 1000 mm")),
            },
        }
    }
}

/// The keys of an opening's flat spec, in the order the TypeScript writes them (build.ts OPENING_SPEC): each key takes two
/// numbers (the value, and a point's y; NaN absent), and a colour is written in the text tail instead.
pub(crate) const OPENING_KEYS: [&str; 31] = [
    "base", "wallThickness", "line", "height", "sill", "a", "b", "at", "facing", "angle", "width", "style", "color", "glassColor",
    "glassOpacity", "metalColor", "panes", "leaves", "sillBoard", "handles", "lintel", "frame", "frameDepth", "reveal", "frameColor",
    "leafThickness", "hinge", "handle", "letterbox", "knocker", "step",
];

/// The fields of an opening as the fast lane's flat spec gives them (elements.rs opening_fast): the numbers by key, and the
/// colours by key. Each read marks its key used, as Rd does; a value the TypeScript could not write exactly is never here
/// (it runs the general call), so a read that finds nothing it needs is a failure the general call would report.
pub(crate) struct FlatFields {
    pub(crate) vals: [[f64; 2]; 31],
    pub(crate) texts: Vec<(usize, String)>,
    pub(crate) door: bool,
    pub(crate) used: Vec<&'static str>,
}

/// OPENING_KEYS' names with their indices, in name order (binary search: a read finds its field in a few compares).
const OPENING_BY_NAME: [(&str, usize); 31] = [
    ("a", 5), ("angle", 9), ("at", 7), ("b", 6), ("base", 0), ("color", 12), ("facing", 8), ("frame", 21), ("frameColor", 24),
    ("frameDepth", 22), ("glassColor", 13), ("glassOpacity", 14), ("handle", 27), ("handles", 19), ("height", 3), ("hinge", 26),
    ("knocker", 29), ("leafThickness", 25), ("leaves", 17), ("letterbox", 28), ("line", 2), ("lintel", 20), ("metalColor", 15),
    ("panes", 16), ("reveal", 23), ("sill", 4), ("sillBoard", 18), ("step", 30), ("style", 11), ("wallThickness", 1), ("width", 10),
];

impl FlatFields {
    fn slot(key: &str) -> usize {
        match OPENING_BY_NAME.binary_search_by(|(k, _)| (*k).cmp(key)) {
            Ok(p) => OPENING_BY_NAME[p].1,
            Err(_) => usize::MAX,
        }
    }
    fn value(&self, key: &str) -> f64 {
        let i = Self::slot(key);
        if i == usize::MAX {
            f64::NAN
        } else {
            self.vals[i][0]
        }
    }
    fn text(&self, key: &str) -> Option<&String> {
        let i = Self::slot(key);
        self.texts.iter().find(|(k, _)| *k == i).map(|(_, s)| s)
    }
    fn mark(&mut self, key: &'static str) {
        self.used.push(key);
    }
}

impl Fields for FlatFields {
    fn has(&self, key: &'static str) -> bool {
        !self.value(key).is_nan() || self.text(key).is_some()
    }
    fn fail(&self, _m: &str) -> String {
        String::new()
    }
    fn num(&mut self, key: &'static str, def: Option<f64>, lo: f64, hi: f64, _unit: Unit) -> Result<f64, String> {
        self.mark(key);
        let x = self.value(key);
        if x.is_nan() {
            return def.ok_or_else(String::new);
        }
        if x < lo || x > hi {
            return Err(String::new());
        }
        Ok(x)
    }
    fn int(&mut self, key: &'static str, def: f64, lo: f64, hi: f64) -> Result<f64, String> {
        self.mark(key);
        let x = self.value(key);
        if x.is_nan() {
            return Ok(def);
        }
        if x.fract() != 0.0 || x < lo || x > hi {
            return Err(String::new());
        }
        Ok(x)
    }
    fn color(&mut self, key: &'static str, def: &str) -> Result<String, String> {
        self.mark(key);
        let v = self.text(key).cloned();
        crate::elements::color_text(v, def).ok_or_else(String::new)
    }
    fn pick(&mut self, key: &'static str, options: &[&'static str], def: &'static str) -> Result<&'static str, String> {
        self.mark(key);
        let x = self.value(key);
        if x.is_nan() {
            return Ok(def);
        }
        options.get(x as usize).copied().filter(|_| x.fract() == 0.0 && x >= 0.0).ok_or_else(String::new)
    }
    fn flag(&mut self, key: &'static str, options: &[&'static str], def: Option<&'static str>) -> Result<Option<&'static str>, String> {
        self.mark(key);
        let x = self.value(key);
        if x.is_nan() {
            return Ok(def);
        }
        if x == -1.0 {
            return Ok(None);
        }
        options.get(x as usize).copied().map(Some).filter(|_| x.fract() == 0.0 && x >= 0.0).ok_or_else(String::new)
    }
    fn boolean(&mut self, key: &'static str, def: bool) -> Result<bool, String> {
        self.mark(key);
        let x = self.value(key);
        if x.is_nan() {
            return Ok(def);
        }
        Ok(x == 1.0)
    }
    fn panes(&mut self, key: &'static str, def: (f64, f64)) -> Result<(f64, f64), String> {
        self.mark(key);
        let i = Self::slot(key);
        if self.vals[i][0].is_nan() {
            return Ok(def);
        }
        let ok = |x: f64| x.fract() == 0.0 && (1.0..=12.0).contains(&x);
        let (c, r) = (self.vals[i][0], self.vals[i][1]);
        if !(ok(c) && ok(r)) {
            return Err(String::new());
        }
        Ok((c, r))
    }
    fn pt(&mut self, key: &'static str) -> Result<P, String> {
        self.mark(key);
        let i = Self::slot(key);
        if self.vals[i][0].is_nan() || self.vals[i][1].is_nan() {
            return Err(String::new());
        }
        Ok(P { x: self.vals[i][0], y: self.vals[i][1] })
    }
    fn step(&mut self) -> Result<f64, String> {
        self.mark("step");
        let x = self.value("step");
        if x.is_nan() {
            return Ok(0.0);
        }
        if (0.0..=1000.0).contains(&x) {
            Ok(x)
        } else {
            Err(String::new())
        }
    }
}


/// The opening a window or door fills: its frame, size, wall thickness, the room for sills and lintels, and its label.
pub(crate) struct Hole {
    pub(crate) f: Frame,
    pub(crate) w: f64,
    pub(crate) h: f64,
    pub(crate) t: f64,
    pub(crate) horn: f64,
    pub(crate) above: f64,
    pub(crate) label: Txt,
}

/// Frame width, depth and set-back fitted to the wall; a note only when the agent asked for what didn't fit.
fn fit_frame<Q: Fields>(q: &mut Q, em: &mut Em, hole: &Hole, def_depth: f64, min_depth: f64) -> Result<(f64, f64, f64), String> {
    let mut f = q.num("frame", Some(60.0), 15.0, 400.0, Unit::Mm)?;
    let mut d = min_depth.max(q.num("frameDepth", Some(def_depth), 15.0, 1000.0, Unit::Mm)?);
    let mut r = q.num("reveal", Some(100.0), 0.0, 2000.0, Unit::Mm)?;
    let max_f = hole.w.min(hole.h) / 5.0;
    if f > max_f {
        if q.has("frame") {
            em.note(tx(&[hole.label.clone(), lit(&format!(": the frame was narrowed to {} to leave room for the glass", fmt(max_f)))]));
        }
        f = max_f;
    }
    if d > hole.t {
        d = hole.t;
    }
    if r + d > hole.t {
        let fit = 0.0_f64.max(hole.t - d);
        if q.has("reveal") {
            em.note(tx(&[hole.label.clone(), lit(&format!(": the reveal was cut to {} to fit the {} wall", fmt(fit), fmt(hole.t)))]));
        }
        r = fit;
    }
    Ok((f, d, r))
}

/// Glazing bars over a pane: cols by rows panes, bars 20 wide.
fn bars(f: &Frame, sa: f64, sb: f64, za: f64, zb: f64, n0: f64, n1: f64, cols: f64, rows: f64) -> Vec<Shape> {
    let mut out: Vec<Option<Shape>> = Vec::new();
    let mut i = 1.0;
    while i < cols {
        let s = sa + ((sb - sa) * i) / cols;
        out.push(fbox(f, s - 10.0, s + 10.0, n0, n1, za, zb));
        i += 1.0;
    }
    let mut j = 1.0;
    while j < rows {
        let z = za + ((zb - za) * j) / rows;
        out.push(fbox(f, sa, sb, n0, n1, z - 10.0, z + 10.0));
        j += 1.0;
    }
    out.into_iter().flatten().collect()
}

/// add one part of an opening, named `label name`, in its group.
pub(crate) fn part(em: &mut Em, label: &Txt, g: &Txt, name: &'static str, color: &str, shape: Option<Shape>, cat: &'static str, op: Option<f64>) {
    // the label, then " " and the name, written from the label by reference (no copy of it)
    em.add_named(cat, label, name, color, shape, Some(g), op);
}

/// part, with a name made at run time (the same name text as part gives).
pub(crate) fn part_text(em: &mut Em, label: &Txt, g: &Txt, name: &str, color: &str, shape: Option<Shape>, cat: &'static str, op: Option<f64>) {
    em.add(cat, tx(&[label.clone(), lit(&format!(" {name}"))]), color, shape, Some(g), op);
}

pub(crate) fn window_in<Q: Fields>(q: &mut Q, hole: &Hole, em: &mut Em) -> Result<(), String> {
    let f = hole.f;
    let (w, h) = (hole.w, hole.h);
    let label = hole.label.clone();
    let style = q.pick("style", &WINDOW_STYLES, "casement")?;
    let color = q.color("color", FRAME_COLOR)?;
    let glass = q.color("glassColor", GLASS_COLOR)?;
    let opacity = q.num("glassOpacity", Some(35.0), 0.0, 100.0, Unit::Plain)?;
    let metal = q.color("metalColor", "#b9b9b4")?;
    let (cols, rows) = q.panes("panes", if style == "sash" { (3.0, 2.0) } else { (1.0, 1.0) })?;
    let mut leaves = if style == "sash" {
        1.0
    } else {
        q.int("leaves", if w <= 900.0 { 1.0 } else if w <= 1800.0 { 2.0 } else { 3.0 }, 1.0, 8.0)?
    };
    let sill = q.flag("sillBoard", &["stone", "timber"], Some("stone"))?;
    let handles = q.boolean("handles", style != "fixed")?;
    let lintel = q.flag("lintel", &["stone", "timber"], None)?;
    let (ff, dd, rr) = fit_frame(q, em, hole, if style == "sash" { 120.0 } else { 70.0 }, if style == "sash" { 60.0 } else { 30.0 })?;
    let g = em.group(&label);
    let fpart = |em: &mut Em, name: &'static str, c: &str, shape: Option<Shape>, cat: &'static str, op: Option<f64>| part(em, &label, &g, name, c, shape, cat, op);
    let n_f0 = -rr - dd;
    let n_f1 = -rr;

    fpart(em, "frame", color.as_str(), fbox(&f, -w / 2.0, w / 2.0, n_f0, n_f1, h - ff, h), "Windows", None);
    fpart(em, "frame", color.as_str(), fbox(&f, -w / 2.0, w / 2.0, n_f0, n_f1, 0.0, ff), "Windows", None);
    fpart(em, "frame", color.as_str(), fbox(&f, -w / 2.0, -w / 2.0 + ff, n_f0, n_f1, ff, h - ff), "Windows", None);
    fpart(em, "frame", color.as_str(), fbox(&f, w / 2.0 - ff, w / 2.0, n_f0, n_f1, ff, h - ff), "Windows", None);
    let z0 = ff;
    let z1 = h - ff;
    let inner = w - 2.0 * ff;
    if (inner - (leaves - 1.0) * ff) / leaves < 200.0 {
        let fit = 1.0_f64.max(((inner + ff) / (200.0 + ff)).floor());
        if q.has("leaves") {
            em.note(tx(&[hole.label.clone(), lit(&format!(": {} leaves don't fit {}, so it has {}", js::num_to_string(leaves), fmt(w), js::num_to_string(fit)))]));
        }
        leaves = fit;
    }
    let lw = (inner - (leaves - 1.0) * ff) / leaves;
    let mut lights: Vec<(f64, f64)> = Vec::new();
    let mut i = 0.0;
    while i < leaves {
        let sa = -w / 2.0 + ff + i * (lw + ff);
        lights.push((sa, sa + lw));
        if i + 1.0 < leaves {
            fpart(em, "mullion", color.as_str(), fbox(&f, sa + lw, sa + lw + ff, n_f0, n_f1, z0, z1), "Windows", None);
        }
        i += 1.0;
    }
    let sf = 25.0_f64.max(js::round(ff * 0.75).min(lw / 5.0));

    // a sash: its frame of members, a pane of glass and the glazing bars
    let sash = |em: &mut Em, sa: f64, sb: f64, za: f64, zb: f64, n0: f64, n1: f64, top: f64, bottom: f64| {
        fpart(em, "sash", color.as_str(), fbox(&f, sa, sb, n0, n1, zb - top, zb), "Windows", None);
        fpart(em, "sash", color.as_str(), fbox(&f, sa, sb, n0, n1, za, za + bottom), "Windows", None);
        fpart(em, "sash", color.as_str(), fbox(&f, sa, sa + sf, n0, n1, za + bottom, zb - top), "Windows", None);
        fpart(em, "sash", color.as_str(), fbox(&f, sb - sf, sb, n0, n1, za + bottom, zb - top), "Windows", None);
        let nm = (n0 + n1) / 2.0;
        fpart(em, "glass", glass.as_str(), fbox(&f, sa + sf, sb - sf, nm - 3.0, nm + 3.0, za + bottom, zb - top), "Glazing", Some(opacity));
        for b in bars(&f, sa + sf, sb - sf, za + bottom, zb - top, n0 + 6.0, n1 - 6.0, cols, rows) {
            fpart(em, "glazing bar", color.as_str(), Some(b), "Windows", None);
        }
    };
    // a lever on the inner face of a sash at s, its handle pointing down
    let lever = |em: &mut Em, s: f64, z: f64, face: f64| {
        fpart(em, "handle", metal.as_str(), fbox(&f, s - 14.0, s + 14.0, face - 10.0, face, z - 35.0, z + 35.0), "Windows", None);
        fpart(em, "handle", metal.as_str(), fbox(&f, s - 10.0, s + 10.0, face - 38.0, face - 10.0, z - 90.0, z + 10.0), "Windows", None);
    };

    if style == "fixed" {
        for &(sa, sb) in &lights {
            let nm = (n_f0 + n_f1) / 2.0;
            fpart(em, "glass", glass.as_str(), fbox(&f, sa, sb, nm - 3.0, nm + 3.0, z0, z1), "Glazing", Some(opacity));
            for b in bars(&f, sa, sb, z0, z1, nm - 15.0, nm + 15.0, cols, rows) {
                fpart(em, "glazing bar", color.as_str(), Some(b), "Windows", None);
            }
        }
    } else if style == "sash" {
        let sd = 20.0_f64.max((dd - 25.0) / 2.0);
        let n_u1 = -rr - 8.0;
        let n_u0 = n_u1 - sd;
        let n_l1 = n_u0 - 5.0;
        let n_l0 = n_l1 - sd;
        let (sa, sb) = lights[0];
        let zm = (z0 + z1) / 2.0;
        let mr = 40.0;
        sash(em, sa, sb, zm - mr / 2.0, z1, n_u0, n_u1, sf, mr);
        sash(em, sa, sb, z0, zm + mr / 2.0, n_l0, n_l1, mr, 70.0_f64.max(sf));
        if handles {
            fpart(em, "fastener", metal.as_str(), fbox(&f, -35.0, 35.0, n_l0 + 5.0, n_u0 + 15.0, zm + mr / 2.0, zm + mr / 2.0 + 15.0), "Windows", None);
            for side in [-1.0_f64, 1.0] {
                let s = (side * (sb - sa)) / 4.0;
                fpart(em, "sash lift", metal.as_str(), fbox(&f, s - 25.0, s + 25.0, n_l0 - 22.0, n_l0, z0 + 20.0, z0 + 55.0), "Windows", None);
            }
        }
    } else {
        let sd = 20.0_f64.max(dd - 20.0);
        let n_s1 = -rr - 8.0;
        let n_s0 = n_s1 - sd;
        for (i, &(sa, sb)) in lights.iter().enumerate() {
            sash(em, sa, sb, z0, z1, n_s0, n_s1, sf, sf);
            // the first leaf is hung on its left, the last (when there are more) on its right; any between are fixed
            let hs = if i == 0 {
                Some(sb - sf / 2.0)
            } else if i as f64 == leaves - 1.0 {
                Some(sa + sf / 2.0)
            } else {
                None
            };
            if handles {
                if let Some(hs) = hs {
                    lever(em, hs, z0 + ((z1 - z0) / 2.0).min(700.0), n_s0);
                }
            }
        }
    }

    if let Some(stone_or_timber) = sill {
        let horn = hole.horn.min(if stone_or_timber == "stone" { 50.0 } else { 25.0 });
        let c = if stone_or_timber == "stone" { STONE } else { color.as_str() };
        fpart(em, "sill", c, fbox(&f, -w / 2.0 - horn, w / 2.0 + horn, n_f1, 45.0, if stone_or_timber == "stone" { -60.0 } else { -25.0 }, 15.0), "Windows", None);
    }
    if let Some(l) = lintel {
        if hole.above >= 50.0 {
            let horn = hole.horn.min(150.0);
            let c = if l == "stone" { STONE } else { TIMBER };
            fpart(em, "lintel", c, fbox(&f, -w / 2.0 - horn, w / 2.0 + horn, -hole.t.min(150.0), 10.0, h, h + 150.0_f64.min(hole.above)), "Windows", None);
        }
    }
    Ok(())
}

pub(crate) fn door_in<Q: Fields>(q: &mut Q, hole: &Hole, em: &mut Em) -> Result<(), String> {
    let f = hole.f;
    let (w, h) = (hole.w, hole.h);
    let label = hole.label.clone();
    let style = q.pick("style", &DOOR_STYLES, "panel")?;
    let boarded = matches!(style, "plank" | "ledged" | "stable");
    let pair = matches!(style, "french" | "double");
    let leaf_color = q.color("color", if pair { FRAME_COLOR } else if boarded { OAK } else { "#2f4a3a" })?;
    let frame_color = q.color("frameColor", FRAME_COLOR)?;
    let glass = q.color("glassColor", GLASS_COLOR)?;
    let opacity = q.num("glassOpacity", Some(35.0), 0.0, 100.0, Unit::Plain)?;
    let metal = q.color("metalColor", "#26282a")?;
    let lt = q.num("leafThickness", Some(45.0), 20.0, 150.0, Unit::Mm)?;
    let (cols, rows) = q.panes("panes", if pair { (2.0, 4.0) } else { (2.0, 3.0) })?;
    let hinge = q.pick("hinge", &["left", "right"], "left")?;
    let handle = q.boolean("handle", true)?;
    let letterbox = q.boolean("letterbox", false)?;
    let knocker = q.boolean("knocker", false)?;
    let step = q.step()?;
    let lintel = q.flag("lintel", &["stone", "timber"], None)?;
    let (ff, dd, rr) = fit_frame(q, em, hole, 100.0, (hole.t).min(lt + 25.0))?;
    let g = em.group(&label);
    let fpart = |em: &mut Em, name: &'static str, c: &str, shape: Option<Shape>, cat: &'static str, op: Option<f64>| part(em, &label, &g, name, c, shape, cat, op);
    let n_f0 = -rr - dd;
    let n_f1 = -rr;

    fpart(em, "frame", frame_color.as_str(), fbox(&f, -w / 2.0, w / 2.0, n_f0, n_f1, h - ff, h), "Doors", None);
    fpart(em, "frame", frame_color.as_str(), fbox(&f, -w / 2.0, -w / 2.0 + ff, n_f0, n_f1, 0.0, h - ff), "Doors", None);
    fpart(em, "frame", frame_color.as_str(), fbox(&f, w / 2.0 - ff, w / 2.0, n_f0, n_f1, 0.0, h - ff), "Doors", None);
    fpart(em, "threshold", OAK, fbox(&f, -w / 2.0 + ff, w / 2.0 - ff, n_f0, n_f1, 0.0, 15.0), "Doors", None);

    let l0 = -w / 2.0 + ff + 3.0;
    let l1 = w / 2.0 - ff - 3.0;
    let z0 = 18.0;
    let z1 = h - ff - 3.0;
    let n_l1 = (n_f0 + lt).max(-rr - 12.0);
    let n_l0 = n_l1 - lt;
    let leaves: Vec<(f64, f64)> = if pair { vec![(l0, -2.0), (2.0, l1)] } else { vec![(l0, l1)] };
    let lh = z1 - z0;
    let leaf_c = leaf_color.as_str();

    // raised panels, 10 proud, on both faces
    let panel = |em: &mut Em, sa: f64, sb: f64, za: f64, zb: f64| {
        fpart(em, "panel", leaf_c, fbox(&f, sa, sb, n_l1, n_l1 + 10.0, za, zb), "Doors", None);
        fpart(em, "panel", leaf_c, fbox(&f, sa, sb, n_l0 - 10.0, n_l0, za, zb), "Doors", None);
    };
    // vertical boards outside, ledges and braces inside, from za to zb
    let boards = |em: &mut Em, sa: f64, sb: f64, za: f64, zb: f64| {
        let bt = 25.0_f64.min(lt * 0.55);
        let n_b = n_l1 - bt;
        let k = 3.0_f64.max(js::round((sb - sa) / 140.0));
        let bw = (sb - sa - (k - 1.0) * 4.0) / k;
        let mut i = 0.0;
        while i < k {
            fpart(em, "board", leaf_c, fbox(&f, sa + i * (bw + 4.0), sa + i * (bw + 4.0) + bw, n_b, n_l1, za, zb), "Doors", None);
            i += 1.0;
        }
        let ledges: Vec<f64> = if zb - za > 1500.0 { vec![za + 150.0, (za + zb) / 2.0 - 75.0, zb - 300.0] } else { vec![za + 120.0, zb - 270.0] };
        for &z in &ledges {
            fpart(em, "ledge", leaf_c, fbox(&f, sa + 30.0, sb - 30.0, n_l0, n_b, z, z + 150.0), "Doors", None);
        }
        let hs = if hinge == "left" { sa + 60.0 } else { sb - 60.0 };
        let ls = if hinge == "left" { sb - 60.0 } else { sa + 60.0 };
        for i in 0..ledges.len().saturating_sub(1) {
            let lo = ledges[i] + 150.0;
            let hi = ledges[i + 1];
            if hi - lo < 300.0 {
                continue;
            }
            fpart(em, "brace", leaf_c, fprofile(&f, &[(hs, lo), (ls, hi - 130.0), (ls, hi), (hs, lo + 130.0)], n_l0, n_b), "Doors", None);
        }
    };
    // a glazed leaf: solid below low_top, stiles and a top rail round the glass above
    let glazed = |em: &mut Em, sa: f64, sb: f64, low_top: f64| {
        let st = 110.0_f64.min((sb - sa) * 0.18);
        let tr = 110.0;
        fpart(em, "leaf", leaf_c, fbox(&f, sa, sb, n_l0, n_l1, z0, low_top), "Doors", None);
        if low_top - z0 > 350.0 {
            panel(em, sa + st, sb - st, z0 + 150.0, low_top - 90.0);
        }
        fpart(em, "leaf", leaf_c, fbox(&f, sa, sa + st, n_l0, n_l1, low_top, z1 - tr), "Doors", None);
        fpart(em, "leaf", leaf_c, fbox(&f, sb - st, sb, n_l0, n_l1, low_top, z1 - tr), "Doors", None);
        fpart(em, "leaf", leaf_c, fbox(&f, sa, sb, n_l0, n_l1, z1 - tr, z1), "Doors", None);
        let nm = (n_l0 + n_l1) / 2.0;
        fpart(em, "glass", glass.as_str(), fbox(&f, sa + st, sb - st, nm - 3.0, nm + 3.0, low_top, z1 - tr), "Glazing", Some(opacity));
        for b in bars(&f, sa + st, sb - st, low_top, z1 - tr, n_l0 + 6.0, n_l1 - 6.0, cols, rows) {
            fpart(em, "glazing bar", leaf_c, Some(b), "Doors", None);
        }
    };

    let mut lock_z = z0 + 1000.0_f64.min(lh * 0.5);
    if style == "panel" {
        let (sa, sb) = leaves[0];
        fpart(em, "leaf", leaf_c, fbox(&f, sa, sb, n_l0, n_l1, z0, z1), "Doors", None);
        let lw = sb - sa;
        let st = 120.0_f64.min(lw * 0.15);
        let mu = 100.0;
        let lock = z0 + lh * 0.42;
        let nc = if lw > 500.0 { 2.0 } else { 1.0 };
        let pw = (lw - 2.0 * st - (nc - 1.0) * mu) / nc;
        let mut c = 0.0;
        while c < nc {
            let s = sa + st + c * (pw + mu);
            panel(em, s, s + pw, z0 + 220.0, lock - 80.0);
            panel(em, s, s + pw, lock + 80.0, z1 - 120.0);
            c += 1.0;
        }
        lock_z = lock;
    } else if style == "plank" || style == "ledged" {
        boards(em, leaves[0].0, leaves[0].1, z0, z1);
    } else if style == "stable" {
        let split = z0 + 1050.0_f64.min(lh * 0.5);
        boards(em, l0, l1, z0, split - 3.0);
        boards(em, l0, l1, split + 3.0, z1);
        fpart(em, "drip", leaf_c, fbox(&f, l0, l1, n_l1, n_l1 + 35.0, split - 45.0, split - 3.0), "Doors", None);
        lock_z = split - 250.0;
    } else if style == "glazed" {
        glazed(em, l0, l1, z0 + lh * 0.42);
    } else {
        for &(sa, sb) in &leaves {
            glazed(em, sa, sb, z0 + 450.0_f64.min(lh * 0.25));
        }
    }

    if handle {
        let spots: Vec<f64> = if pair { vec![-2.0 - 70.0, 2.0 + 70.0] } else { vec![if hinge == "left" { l1 - 70.0 } else { l0 + 70.0 }] };
        for s in spots {
            let to_hinge = if pair {
                if s < 0.0 {
                    -1.0
                } else {
                    1.0
                }
            } else if hinge == "left" {
                -1.0
            } else {
                1.0
            };
            let zh = if pair {
                z0 + 1000.0_f64.min(lh * 0.5)
            } else if style == "panel" {
                lock_z
            } else {
                lock_z.min(z0 + 1000.0)
            };
            for (face, dir) in [(n_l1, 1.0), (n_l0, -1.0)] {
                let nn = |a: f64, b: f64| (face + dir * a, face + dir * b);
                let (a0, a8) = nn(0.0, 8.0);
                let _ = a0;
                fpart(em, "handle", metal.as_str(), fbox(&f, s - 20.0, s + 20.0, nn(0.0, 8.0).0, a8, zh - 90.0, zh + 90.0), "Doors", None);
                let (b8, b55) = nn(8.0, 55.0);
                fpart(em, "handle", metal.as_str(), fbox(&f, s - 9.0, s + 9.0, b8, b55, zh - 9.0, zh + 9.0), "Doors", None);
                let (c45, c65) = nn(45.0, 65.0);
                fpart(em, "handle", metal.as_str(), fbox(&f, (s).min(s + to_hinge * 110.0), (s).max(s + to_hinge * 110.0), c45, c65, zh - 11.0, zh + 11.0), "Doors", None);
            }
        }
    }
    let mid = if pair { 0.0 } else { (l0 + l1) / 2.0 };
    if letterbox {
        if pair {
            em.note(tx(&[label.clone(), lit(": a pair of glazed doors has no letterbox")]));
        } else {
            let zl = if style == "panel" {
                lock_z
            } else if style == "glazed" {
                z0 + lh * 0.3
            } else {
                z0 + 780.0
            };
            fpart(em, "letterbox", metal.as_str(), fbox(&f, mid - 150.0, mid + 150.0, n_l1, n_l1 + 8.0, zl - 35.0, zl + 35.0), "Doors", None);
        }
    }
    if knocker && !pair && z1 > 1650.0 {
        fpart(em, "knocker", metal.as_str(), fbox(&f, mid - 40.0, mid + 40.0, n_l1, n_l1 + 25.0, 1380.0, 1540.0), "Doors", None);
    }
    if step > 0.0 {
        em.add("Steps", tx(&[label.clone(), lit(" step")]), STONE, fbox(&f, -w / 2.0 - 150.0, w / 2.0 + 150.0, n_f1, 350.0, -step, 0.0), Some(&g), None);
    }
    if let Some(l) = lintel {
        if hole.above >= 50.0 {
            let horn = hole.horn.min(150.0);
            let c = if l == "stone" { STONE } else { TIMBER };
            fpart(em, "lintel", c, fbox(&f, -w / 2.0 - horn, w / 2.0 + horn, -hole.t.min(150.0), 10.0, h, h + 150.0_f64.min(hole.above)), "Doors", None);
        }
    }
    Ok(())
}

/// build.ts's buildWalls: the runs of wall (with their openings cut out, and the windows and doors in them).
fn walls(rd: &mut Rd, em: &mut Em, name: Option<&str>) -> Result<(), String> {
    let (path, closed) = path_of(rd, "path", false)?;
    let t = rd.num("thickness", Some(300.0), 20.0, 3000.0, Unit::Mm)?;
    let height = rd.num("height", Some(2500.0), 50.0, 100_000.0, Unit::Mm)?;
    let base = rd.num("base", Some(0.0), -100_000.0, 100_000.0, Unit::Mm)?;
    let color = rd.color("color", WALL_COLOR)?;
    // +1: outside is on the left of the path's direction, -1: on its right
    let out_side: f64 = if closed {
        if signed_area(&path) > 0.0 {
            -1.0
        } else {
            1.0
        }
    } else if rd.pick("outside", &["right", "left"], "right")? == "right" {
        -1.0
    } else {
        1.0
    };
    let (runs, squared) = wall_runs(&path, closed, t);
    if squared > 0 {
        let s = if squared == 1 { "corner was" } else { "corners were" };
        em.note(lit(&format!("{squared} very sharp {s} squared off rather than mitred")));
    }

    let openings = rd.list("openings")?;
    let mut placed: Vec<Placed> = Vec::new();
    for (k, o) in openings.iter().enumerate() {
        let mut q = Rd::new(&format!("{}, opening {}", rd.wh, k + 1), o);
        let ty = q.pick("type", &["window", "door", "opening"], "window")?;
        let is_window = ty == "window";
        let w = q.num("width", Some(if is_window { 1000.0 } else { 900.0 }), 100.0, 50_000.0, Unit::Mm)?;
        let h = q.num("height", Some(if is_window { 1200.0 } else { 2100.0 }), 100.0, 50_000.0, Unit::Mm)?;
        let sill = q.num("sill", Some(if is_window { 900.0 } else { 0.0 }), 0.0, 50_000.0, Unit::Mm)?;
        if sill + h > height + 0.5 {
            return Err(q.fail(&format!("sill + height ({}) is above the wall's height of {}", fmt(sill + h), fmt(height))));
        }
        let (seg, at): (usize, f64) = if q.has("point") {
            let p = q.pt("point")?;
            let nearest = || {
                let mut best = 0usize;
                let mut best_d = f64::INFINITY;
                for (i, run) in runs.iter().enumerate() {
                    let s = clamp(pdot(psub(p, run.a), run.u), 0.0, run.len);
                    let d = pdist(p, padd(run.a, pmul(run.u, s)));
                    if d < best_d {
                        best_d = d;
                        best = i;
                    }
                }
                best
            };
            let seg = if q.has("segment") { q.int("segment", 0.0, 0.0, (runs.len() - 1) as f64)? as usize } else { nearest() };
            let at = clamp(pdot(psub(p, runs[seg].a), runs[seg].u), 0.0, runs[seg].len);
            (seg, at)
        } else if q.has("at") {
            if !q.has("segment") && runs.len() > 1 {
                return Err(q.fail("give segment (from 0) with at, or a point near the wall"));
            }
            let seg = q.int("segment", 0.0, 0.0, (runs.len() - 1) as f64)? as usize;
            let at = q.num("at", None, -1e6, 1e6, Unit::Mm)?;
            (seg, at)
        } else {
            return Err(q.fail("needs at (with segment) or point, to place it on the wall"));
        };
        let run = runs[seg];
        let (c0, c1) = clear_of(&run);
        if w > c1 - c0 + 0.5 {
            return Err(q.fail(&format!(
                "the {ty} is {} wide, wider than the {} of straight wall on segment {seg} between its corners",
                fmt(w),
                fmt(0.0_f64.max(c1 - c0))
            )));
        }
        let mut s0 = at - w / 2.0;
        if s0 < c0 - 0.5 || s0 + w > c1 + 0.5 {
            let moved = clamp(s0, c0, c1 - w);
            em.note(lit(&format!(
                "opening {} ran past the end of segment {seg} or into its corner, so it was moved {} along it (its middle is now at {})",
                k + 1,
                fmt((moved - s0).abs()),
                fmt(moved + w / 2.0)
            )));
            s0 = moved;
        }
        placed.push(Placed { k, q, ty: ty.to_string(), seg, s0, s1: s0 + w, w, h, sill });
    }

    for (i, run) in runs.iter().enumerate() {
        let mut list: Vec<usize> = (0..placed.len()).filter(|&x| placed[x].seg == i).collect();
        list.sort_by(|&a, &b| placed[a].s0.partial_cmp(&placed[b].s0).unwrap_or(std::cmp::Ordering::Equal));
        for j in 1..list.len() {
            let (p, q) = (&placed[list[j - 1]], &placed[list[j]]);
            if q.s0 < p.s1 - 0.5 {
                return Err(rd.fail(&format!(
                    "openings {} and {} overlap on segment {i} ({} to {} and {} to {} along it)",
                    p.k + 1,
                    q.k + 1,
                    fmt(p.s0),
                    fmt(p.s1),
                    fmt(q.s0),
                    fmt(q.s1)
                )));
            }
        }
        let name_t: Txt = match name {
            Some(n) => {
                if runs.len() == 1 {
                    lit(n)
                } else {
                    lit(&format!("{n} {}", i + 1))
                }
            }
            None => em.next("Wall"),
        };
        if list.is_empty() {
            em.add("Walls", name_t, color.as_str(), prism_of(&run_piece(run, t, f64::NEG_INFINITY, f64::INFINITY), base, base + height), None, None);
            continue;
        }
        let g = em.group(&name_t);
        let (c0, c1) = clear_of(run);
        let mut from = f64::NEG_INFINITY;
        let mut pier = 0usize;
        for j in 0..list.len() {
            let pi = list[j];
            let (ps0, ps1, ph, psill) = (placed[pi].s0, placed[pi].s1, placed[pi].h, placed[pi].sill);
            pier += 1;
            em.add(
                "Walls",
                tx(&[name_t.clone(), lit(&format!(" pier {pier}"))]),
                color.as_str(),
                prism_of(&run_piece(run, t, from, ps0), base, base + height),
                Some(&g),
                None,
            );
            let column = run_piece(run, t, ps0, ps1);
            let label: Txt = if placed[pi].ty == "opening" {
                lit(&format!("opening {}", placed[pi].k + 1))
            } else {
                match placed[pi].q.text("name")? {
                    Some(s) => lit(&s),
                    None => em.next(if placed[pi].ty == "door" { "Door" } else { "Window" }),
                }
            };
            if psill > 0.5 {
                em.add("Walls", tx(&[name_t.clone(), lit(" below "), label.clone()]), color.as_str(), prism_of(&column, base, base + psill), Some(&g), None);
            }
            if psill + ph < height - 0.5 {
                em.add("Walls", tx(&[name_t.clone(), lit(" above "), label.clone()]), color.as_str(), prism_of(&column, base + psill + ph, base + height), Some(&g), None);
            }
            if placed[pi].ty != "opening" {
                let n_out = pmul(pleft(run.u), out_side);
                let f = Frame { o: padd(padd(run.a, pmul(run.u, (ps0 + ps1) / 2.0)), pmul(n_out, t / 2.0)), s: pleft(n_out), n: n_out, z: base + psill };
                let before = if j > 0 { placed[list[j - 1]].s1 } else { c0 };
                let after = if j + 1 < list.len() { placed[list[j + 1]].s0 } else { c1 };
                let hole = Hole { f, w: placed[pi].w, h: ph, t, horn: 0.0_f64.max((ps0 - before).min(after - ps1)), above: height - psill - ph, label: label.clone() };
                if placed[pi].ty == "door" {
                    door_in(&mut placed[pi].q, &hole, em)?;
                } else {
                    window_in(&mut placed[pi].q, &hole, em)?;
                }
            }
            from = ps1;
        }
        pier += 1;
        em.add("Walls", tx(&[name_t.clone(), lit(&format!(" pier {pier}"))]), color.as_str(), prism_of(&run_piece(run, t, from, f64::INFINITY), base, base + height), Some(&g), None);
    }
    for p in &placed {
        let extra = p.q.unused();
        if !extra.is_empty() {
            let one = if extra.len() == 1 { "doesn't" } else { "don't" };
            em.note(lit(&format!("opening {}: ignored {}, which {} apply here", p.k + 1, extra.join(", "), one)));
        }
    }
    Ok(())
}

/// An opening placed on a wall, as walls() keeps it: its reader, its type and where it is on the wall.
struct Placed<'a> {
    k: usize,
    q: Rd<'a>,
    ty: String,
    seg: usize,
    s0: f64,
    s1: f64,
    pub(crate) w: f64,
    pub(crate) h: f64,
    sill: f64,
}

/// The operations of this module: 4 walls(where, spec, name).
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    if own != 4 {
        return Err(format!("no operation {}", own + 600));
    }
    let wh = input.at(0).as_str().ok_or("the element's name is a string")?;
    let spec = input.at(1);
    let name: Option<String> = input.at(2).as_str().map(|s| s.to_string());
    let mut rd = Rd::new(wh, spec);
    let mut em = Em::new();
    walls(&mut rd, &mut em, name.as_deref())?;
    let used: Vec<&'static str> = rd.used.iter().skip(1).copied().collect();
    Ok(em.reply(&used))
}
