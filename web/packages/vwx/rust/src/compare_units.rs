//! The drawing Compare engine, step for step from web/src/features/branches/units.ts (readUnits, hashSpan, whatOf,
//! stateOf, prints, layerName) and diff.ts (diffDocuments, diffUnits, describeUnit). Bytes in, plain values out.
//!
//!   1460 diffDocuments(a, b)   -> {added, removed, changed, unchanged}   diff.ts (the ms is the TypeScript's to add)
//!   1461 readUnits(bytes)      -> the units' summary: each unit with its what, state, print and layer name; the lists,
//!                                 the shells, the name table, the names used and their types (for the check, and for
//!                                 merge.ts when it moves to Rust: the same Units serve it)
//!
//! Every error is the TypeScript's: a crate reader's message passes as it is (they are the TypeScript's words), and any
//! other stop is handed to the TypeScript (to_typescript), which then throws its own error.

use std::collections::{HashMap, HashSet};

use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

use crate::container::read_container;
use crate::dview;
use crate::encode::read_bbox;
use crate::index_helpers::TYPE_NAMES;
use crate::model_layers::layer_name_at;
use crate::model_tree::{aux_count, read_str, subtree_end, Links, Tree};
use crate::names::read_name_table;
use crate::records::{record_sizes, Parents};
use crate::types::BBox;

type R<T> = Result<T, String>;

/** Container types whose items are units of their own: layer, class list, symbol library, symbol folder. */
const SPLIT_TYPES: [u32; 4] = [31, 57, 54, 92];
/** The key of the name table (type 55) unit. */
pub(crate) const NAMES_KEY: &str = "names";
const ZERO_GUID: &str = "00000000-0000-0000-0000-000000000000";

/** An insertion-ordered map of string keys, a Map with `set`, `get`, `has` and in-order iteration. */
pub struct Ordered<V> {
    entries: Vec<(String, V)>,
    at: HashMap<String, usize>,
}

impl<V> Ordered<V> {
    pub(crate) fn new() -> Self {
        Ordered { entries: Vec::new(), at: HashMap::new() }
    }

    /// Map.set: a key already there keeps its place and takes the new value.
    pub(crate) fn set(&mut self, key: String, v: V) {
        match self.at.get(&key) {
            Some(&i) => self.entries[i].1 = v,
            None => {
                self.at.insert(key.clone(), self.entries.len());
                self.entries.push((key, v));
            }
        }
    }

    pub fn get(&self, key: &str) -> Option<&V> {
        self.at.get(key).map(|&i| &self.entries[i].1)
    }

    pub fn has(&self, key: &str) -> bool {
        self.at.contains_key(key)
    }

    pub fn iter(&self) -> impl Iterator<Item = (&str, &V)> {
        self.entries.iter().map(|(k, v)| (k.as_str(), v))
    }
}

/** One unit: its root record's place, its holder's key, its type and its fingerprint. */
pub struct Unit {
    /** "" for the top level, else the key of the split container it sits in */
    pub parent: String,
    /** index of its root record */
    pub start: usize,
    /** index of its last record (subtreeEnd of the root), inclusive */
    pub end: usize,
    /** +0x19 of its root record */
    pub ty: u32,
    /** hashSpan over its records; for a split container over its shell only */
    pub hash: String,
    pub split: bool,
}

/** A split container's shell: where its aux records end, its terminator, and the owner its children carry. */
pub struct Shell {
    pub aux_end: usize,
    pub term: Option<usize>,
    pub owner: u64,
}

/** A drawing split into units (units.ts's Units). The records stay in `raw`, at `spans`. */
pub struct Units {
    pub header: Vec<u8>,
    raw: Vec<u8>,
    spans: Vec<(usize, usize)>,
    /** the name table in its order (a repeated index keeps its place and its last name) */
    pub names: Vec<(u32, String)>,
    names_at: HashMap<u32, usize>,
    pub units: Ordered<Unit>,
    /** list key ("" = top level, else a split container's key) to the unit keys in it, in order */
    pub lists: Ordered<Vec<String>>,
    pub shells: Ordered<Shell>,
    /** every name index used anywhere */
    pub used: HashSet<u32>,
    /** for each name index, the record types that carry it at +0x1a, in the order met */
    pub name_types: HashMap<u32, Vec<u32>>,
    pub top_name: u32,
    /// the root records (buildTree), by index in `spans`
    pub roots: Vec<usize>,
}

impl Units {
    pub(crate) fn len(&self) -> usize {
        self.spans.len()
    }

    pub(crate) fn rec(&self, i: usize) -> &[u8] {
        let (s, e) = self.spans[i];
        &self.raw[s..e]
    }

    pub(crate) fn name(&self, index: u32) -> Option<&str> {
        self.names_at.get(&index).map(|&i| self.names[i].1.as_str())
    }

    pub(crate) fn unit(&self, key: &str) -> R<&Unit> {
        self.units.get(key).ok_or_else(|| to_typescript("a unit that is missing is the TypeScript's to report"))
    }

    /** whatOf: the kind of thing a unit is. */
    pub fn what_of(&self, key: &str) -> R<&'static str> {
        let x = self.unit(key)?;
        if x.ty == 31 {
            return Ok("layer");
        }
        if self.units.get(&x.parent).is_some_and(|p| p.ty == 31) {
            return Ok("object");
        }
        if x.ty == 94 {
            return Ok("class");
        }
        if x.ty == 16 {
            return Ok("symbol");
        }
        if x.parent.is_empty() {
            return Ok("settings");
        }
        Ok("resource")
    }

    /** stateOf: "hash@parent", or "-" when the drawing lacks the unit. */
    pub fn state_of(&self, key: &str) -> String {
        match self.units.get(key) {
            Some(x) => format!("{}@{}", x.hash, x.parent),
            None => "-".to_string(),
        }
    }

    /** layerName: a layer unit's name, stored in its record; "" for anything else. */
    pub fn layer_name(&self, key: &str) -> R<String> {
        let Some(x) = self.units.get(key) else { return Ok(String::new()) };
        if x.ty != 31 {
            return Ok(String::new());
        }
        let d = self.rec(x.start);
        Ok(read_str(d, layer_name_at(d))?.0)
    }

    /** The stored bounds of an object unit (boundsOf in diff.ts): null for any other kind. */
    fn bounds_of(&self, key: &str) -> R<Option<BBox>> {
        let x = self.unit(key)?;
        if self.what_of(key)? != "object" {
            return Ok(None);
        }
        read_bbox(self.rec(x.start), 0x68)
    }

    /** prints: object units only, key to "hash@parent#name", the name "" when none. */
    fn print_of(&self, key: &str) -> R<Option<String>> {
        let x = self.unit(key)?;
        if self.what_of(key)? != "object" {
            return Ok(None);
        }
        let name = self.name(dview::u16(self.rec(x.start), 0x1a)? as u32).unwrap_or("");
        Ok(Some(format!("{}@{}#{}", x.hash, x.parent, name)))
    }
}

/** The fingerprint of records from..=to: two 32-bit FNV-style mixes of the bytes that say what a record is, 16 hex digits. */
fn hash_span(data: &[&[u8]], from: usize, to: usize) -> String {
    const M1: i32 = 0x9e37_79b1u32 as i32;
    const M2: i32 = 0x85eb_ca77u32 as i32;
    let mut h1: i32 = 0x811c_9dc5u32 as i32;
    let mut h2: i32 = 0x41c6_ce57u32 as i32;
    for d in data.iter().take(to.saturating_add(1)).skip(from) {
        // size, next marker and saved pointer (+0x00..+0x17) and the owner (+0x26..+0x2d) change with where a record sits
        for k in 0x18..0x26usize.min(d.len()) {
            h1 = (h1 ^ d[k] as i32).wrapping_mul(M1);
            h2 = (h2 ^ d[k] as i32).wrapping_mul(M2);
        }
        for &byte in d.iter().skip(0x2e) {
            h1 = (h1 ^ byte as i32).wrapping_mul(M1);
            h2 = (h2 ^ byte as i32).wrapping_mul(M2);
        }
        h1 = (h1 ^ (d.len() & 0xffff) as i32).wrapping_mul(M1);
        h2 = (h2 ^ (d.len() >> 16) as i32).wrapping_mul(M2);
    }
    format!("{:08x}{:08x}", h1 as u32, h2 as u32)
}

/** records.ts's guidAt at +0x38: the first three groups' bytes reversed, then the rest in order, lower-case hex. */
fn guid_text(d: &[u8]) -> String {
    const ORDER: [usize; 16] = [3, 2, 1, 0, 5, 4, 7, 6, 8, 9, 10, 11, 12, 13, 14, 15];
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut s = String::with_capacity(36);
    for (j, &i) in ORDER.iter().enumerate() {
        if j == 4 || j == 6 || j == 8 || j == 10 {
            s.push('-');
        }
        let b = d[0x38 + i];
        s.push(HEX[(b >> 4) as usize] as char);
        s.push(HEX[(b & 15) as usize] as char);
    }
    s
}

/** readContainer on the whole file: the header and the decoded stream of its records. */
fn container_parts(bytes: &[u8]) -> R<(Vec<u8>, Vec<u8>)> {
    let Value::Obj(kv) = read_container(bytes)? else { return Err(to_typescript("the container is the TypeScript's to read")) };
    let (mut header, mut raw) = (None, None);
    for (k, v) in kv {
        match (k.as_str(), v) {
            ("header", Value::Bytes(b)) => header = Some(b),
            ("raw", Value::Bytes(b)) => raw = Some(b),
            _ => {}
        }
    }
    match (header, raw) {
        (Some(h), Some(r)) => Ok((h, r)),
        _ => Err(to_typescript("the container is the TypeScript's to read")),
    }
}

/** The walk's state: the units, the lists and the shells, each in the order the TypeScript sets them. */
struct Walk {
    units: Ordered<Unit>,
    lists: Ordered<Vec<String>>,
    shells: Ordered<Shell>,
}

/** readUnits' walk: a list's items, each a unit (a split container's inner items are walked as a list of its own). */
fn walk(w: &mut Walk, tree: &Tree, list_key: &str, items: &[usize]) -> R<()> {
    let mut keys: Vec<String> = Vec::new();
    let mut n = 0usize;
    for &r in items {
        let ty = tree.ty(r);
        let guid = guid_text(tree.data[r]);
        // units are set before their items are walked, so a duplicate GUID inside a container falls back to a # key
        let key = if ty == 55 && !w.units.has(NAMES_KEY) {
            NAMES_KEY.to_string()
        } else if guid != ZERO_GUID && !w.units.has(&guid) {
            guid
        } else {
            let k = format!("#{ty}:{list_key}:{n}");
            n += 1;
            k
        };
        let ch = tree.children(r);
        if SPLIT_TYPES.contains(&ty) && !ch.is_empty() {
            let k = aux_count(tree, r);
            let last = ch[ch.len() - 1];
            let term = if tree.ty(last) == 0 { Some(last) } else { None };
            let inner_end = if term.is_some() { ch.len() - 1 } else { ch.len() };
            let inner: Vec<usize> = if k < inner_end { ch[k..inner_end].to_vec() } else { Vec::new() };
            let aux_end = if k > 0 { subtree_end(tree, ch[k - 1]) } else { r };
            let owner = dview::u64(tree.data[ch[0]], 0x26)?;
            w.units.set(key.clone(), Unit { parent: list_key.to_string(), start: r, end: subtree_end(tree, r), ty, hash: hash_span(&tree.data, r, aux_end), split: true });
            w.shells.set(key.clone(), Shell { aux_end, term, owner });
            keys.push(key.clone());
            walk(w, tree, &key, &inner)?;
        } else {
            let e = subtree_end(tree, r);
            w.units.set(key.clone(), Unit { parent: list_key.to_string(), start: r, end: e, ty, hash: hash_span(&tree.data, r, e), split: false });
            keys.push(key);
        }
    }
    w.lists.set(list_key.to_string(), keys);
    Ok(())
}

/** readUnits(bytes): the drawing split into units. */
pub fn read_units(bytes: &[u8]) -> R<Units> {
    let (header, raw) = container_parts(bytes)?;
    let sizes = record_sizes(&raw)?;
    let mut spans = Vec::with_capacity(sizes.len());
    let mut pos = 0usize;
    for s in sizes {
        let n = s as usize;
        spans.push((pos, pos + n));
        pos += n;
    }
    let (w, names, used, name_types, roots) = {
        let recs: Vec<&[u8]> = spans.iter().map(|&(s, e)| &raw[s..e]).collect();
        // buildTree: each record's holder, from its owner and type, then the children each holder has
        let mut p = Parents::with_capacity(recs.len());
        for d in &recs {
            p.push(dview::u32(d, 0x26)?, dview::u32(d, 0x2a)?, d[0x19] as u32);
        }
        let links = Links::new(&p.done())?;
        let roots: Vec<usize> = (0..recs.len()).filter(|&i| links.parent[i] < 0).collect();
        let tree = Tree::new(recs, &links)?;

        let names: Vec<(u32, String)> = match roots.iter().find(|&&r| tree.ty(r) == 55) {
            Some(&r) => read_name_table(tree.data[r])?,
            None => Vec::new(),
        };
        let mut used: HashSet<u32> = names.iter().map(|(i, _)| *i).collect();
        let mut name_types: HashMap<u32, Vec<u32>> = HashMap::new();
        for i in 0..tree.data.len() {
            let d = tree.data[i];
            if d.len() < 0x24 {
                continue;
            }
            let ni = dview::u16(d, 0x1a)? as u32;
            if ni != 0 {
                used.insert(ni);
                let types = name_types.entry(ni).or_default();
                let ty = tree.ty(i);
                if !types.contains(&ty) {
                    types.push(ty);
                }
            }
            let ci = dview::u32(d, 0x20)?;
            if ci > 0 && ci < 0x1000000 {
                used.insert(ci);
            }
        }

        let mut w = Walk { units: Ordered::new(), lists: Ordered::new(), shells: Ordered::new() };
        walk(&mut w, &tree, "", &roots)?;
        (w, names, used, name_types, roots)
    };
    let mut top_name = 0u32;
    for &v in &used {
        if v > top_name {
            top_name = v;
        }
    }
    let names_at: HashMap<u32, usize> = names.iter().enumerate().map(|(i, (idx, _))| (*idx, i)).collect();
    Ok(Units {
        header,
        raw,
        spans,
        names,
        names_at,
        units: w.units,
        lists: w.lists,
        shells: w.shells,
        used,
        name_types,
        top_name,
        roots,
    })
}

/** A DiffItem: one unit that was added, removed or changed (diff.ts). */
pub struct Item {
    pub id: String,
    pub kind: &'static str,
    pub what: &'static str,
    pub ty: u32,
    pub type_name: String,
    pub name: Option<String>,
    pub layer_id: Option<String>,
    pub layer_name: String,
    pub bounds: Option<BBox>,
    pub bounds_before: Option<BBox>,
    pub moved: bool,
    pub renamed: bool,
}

/** describeUnit: a unit as a DiffItem would describe it. */
pub(crate) fn describe(u: &Units, key: &str, kind: &'static str) -> R<Item> {
    let x = u.unit(key)?;
    let what = u.what_of(key)?;
    let root = u.rec(x.start);
    let object = what == "object";
    // a layer's name is in its record, not the name table
    let name = if what == "layer" {
        let n = u.layer_name(key)?;
        if n.is_empty() { None } else { Some(n) }
    } else {
        u.name(dview::u16(root, 0x1a)? as u32).map(str::to_string)
    };
    let type_name = match TYPE_NAMES.iter().find(|(k, _)| *k == x.ty) {
        Some((_, s)) => s.to_string(),
        None => format!("type-{}", x.ty),
    };
    Ok(Item {
        id: key.to_string(),
        kind,
        what,
        ty: x.ty,
        type_name,
        name,
        layer_id: if object { Some(x.parent.clone()) } else { None },
        layer_name: if object { u.layer_name(&x.parent)? } else { String::new() },
        bounds: if object { read_bbox(root, 0x68)? } else { None },
        bounds_before: None,
        moved: false,
        renamed: false,
    })
}

/** The DocumentDiff's pieces: added, removed and changed units, and the objects in b not reported. */
pub struct Diff {
    pub added: Vec<Item>,
    pub removed: Vec<Item>,
    pub changed: Vec<Item>,
    pub unchanged: usize,
}

/** diffUnits: what differs between two drawings, by unit. */
pub fn diff_units(a: &Units, b: &Units) -> R<Diff> {
    let mut added: Vec<Item> = Vec::new();
    let mut removed: Vec<Item> = Vec::new();
    let mut changed: Vec<Item> = Vec::new();
    // keys reported as added or changed, so a rename does not report them twice
    let mut reported: HashSet<String> = HashSet::new();

    for (k, after) in b.units.iter() {
        if k == NAMES_KEY {
            continue;
        }
        match a.units.get(k) {
            None => {
                added.push(describe(b, k, "added")?);
                reported.insert(k.to_string());
            }
            Some(before) => {
                // stateOf compares "hash@parent"; a hash has 16 digits, so the pair decides it
                if before.hash != after.hash || before.parent != after.parent {
                    let mut item = describe(b, k, "changed")?;
                    item.bounds_before = a.bounds_of(k)?;
                    item.moved = before.parent != after.parent;
                    changed.push(item);
                    reported.insert(k.to_string());
                }
            }
        }
    }
    for (k, _) in a.units.iter() {
        if k != NAMES_KEY && !b.units.has(k) {
            removed.push(describe(a, k, "removed")?);
        }
    }

    // a name whose entry changed leaves the records that name it the same, so their fingerprints match; they are
    // reported here as renamed
    let mut renamed_index: HashSet<u32> = HashSet::new();
    for (index, name) in a.names.iter() {
        if let Some(now) = b.name(*index) {
            if now != name.as_str() {
                renamed_index.insert(*index);
            }
        }
    }
    if !renamed_index.is_empty() {
        for (k, x) in b.units.iter() {
            if k == NAMES_KEY || reported.contains(k) {
                continue;
            }
            if !renamed_index.contains(&(dview::u16(b.rec(x.start), 0x1a)? as u32)) {
                continue;
            }
            let Some(before) = a.units.get(k) else { continue };
            let mut item = describe(b, k, "changed")?;
            item.bounds_before = a.bounds_of(k)?;
            item.moved = before.parent != x.parent;
            item.renamed = true;
            changed.push(item);
            reported.insert(k.to_string());
        }
    }

    let mut objects = 0usize;
    for (k, _) in b.units.iter() {
        if k != NAMES_KEY && b.what_of(k)? == "object" {
            objects += 1;
        }
    }
    let reported_objects = added.iter().chain(changed.iter()).filter(|i| i.what == "object").count();
    Ok(Diff { added, removed, changed, unchanged: objects - reported_objects })
}

pub(crate) fn opt_str(s: &Option<String>) -> Value {
    match s {
        Some(s) => Value::Str(s.clone()),
        None => Value::Null,
    }
}

pub(crate) fn opt_bbox(b: Option<BBox>) -> Value {
    match b {
        Some(b) => b.to_value(),
        None => Value::Null,
    }
}

/** A DiffItem as the TypeScript object, keys in describeUnit's order. */
fn item_value(i: &Item) -> Value {
    Obj::new()
        .set("id", i.id.as_str())
        .set("kind", i.kind)
        .set("what", i.what)
        .set("type", i.ty)
        .set("typeName", i.type_name.as_str())
        .set("name", opt_str(&i.name))
        .set("layerId", opt_str(&i.layer_id))
        .set("layerName", i.layer_name.as_str())
        .set("bounds", opt_bbox(i.bounds))
        .set("boundsBefore", opt_bbox(i.bounds_before))
        .set("moved", i.moved)
        .set("renamed", i.renamed)
        .into()
}

/** diffDocuments(a, b) as the TypeScript's DocumentDiff, less its ms. */
fn diff_value(a: &[u8], b: &[u8]) -> R<Value> {
    let ua = read_units(a)?;
    let ub = read_units(b)?;
    let d = diff_units(&ua, &ub)?;
    let list = |items: &[Item]| Value::Arr(items.iter().map(item_value).collect());
    Ok(Obj::new()
        .set("added", list(&d.added))
        .set("removed", list(&d.removed))
        .set("changed", list(&d.changed))
        .set("unchanged", d.unchanged)
        .into())
}

/** The units' summary for the check: what readUnits and its helpers give, in the TypeScript's order. */
fn units_value(u: &Units) -> R<Value> {
    let mut units = Vec::new();
    for (k, x) in u.units.iter() {
        let print = match u.print_of(k)? {
            Some(p) => Value::Str(p),
            None => Value::Null,
        };
        units.push(
            Obj::new()
                .set("key", k)
                .set("parent", x.parent.as_str())
                .set("start", x.start)
                .set("end", x.end)
                .set("type", x.ty)
                .set("hash", x.hash.as_str())
                .set("split", x.split)
                .set("what", u.what_of(k)?)
                .set("state", u.state_of(k))
                .set("print", print)
                .set("layerName", u.layer_name(k)?)
                .into(),
        );
    }
    let lists = u
        .lists
        .iter()
        .map(|(k, keys)| Value::Arr(vec![Value::Str(k.to_string()), Value::Arr(keys.iter().map(|s| Value::Str(s.clone())).collect())]))
        .collect();
    let shells = u
        .shells
        .iter()
        .map(|(k, s)| {
            let term = match s.term {
                Some(t) => Value::Num(t as f64),
                None => Value::Null,
            };
            Value::Arr(vec![
                Value::Str(k.to_string()),
                Obj::new().set("auxEnd", s.aux_end).set("term", term).set("owner", s.owner.to_string()).into(),
            ])
        })
        .collect();
    let names = u.names.iter().map(|(i, n)| Value::Arr(vec![Value::Num(*i as f64), Value::Str(n.clone())])).collect();
    let mut used: Vec<f64> = u.used.iter().map(|&v| v as f64).collect();
    used.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let mut name_types: Vec<(u32, Vec<f64>)> = u
        .name_types
        .iter()
        .map(|(i, ts)| {
            let mut t: Vec<f64> = ts.iter().map(|&v| v as f64).collect();
            t.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
            (*i, t)
        })
        .collect();
    name_types.sort_by_key(|(i, _)| *i);
    Ok(Obj::new()
        .set("header", Value::Bytes(u.header.clone()))
        .set("names", Value::Arr(names))
        .set("units", Value::Arr(units))
        .set("lists", Value::Arr(lists))
        .set("shells", Value::Arr(shells))
        .set("used", Value::Nums(used))
        .set("nameTypes", Value::Arr(name_types.into_iter().map(|(i, t)| Value::Arr(vec![Value::Num(i as f64), Value::Nums(t)])).collect()))
        .set("topName", u.top_name)
        .into())
}

pub fn call(op: u32, input: &Value) -> R<Value> {
    let bytes = |i: usize| input.at(i).as_bytes().ok_or_else(|| to_typescript("an argument that is not bytes is the TypeScript's to read"));
    match op {
        1460 => diff_value(bytes(0)?, bytes(1)?),
        1461 => units_value(&read_units(bytes(0)?)?),
        _ => Err(format!("no operation {op}")),
    }
}
