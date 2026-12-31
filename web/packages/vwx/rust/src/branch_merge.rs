//! The branches merge, step for step from web/src/features/branches/merge.ts (mergeDocuments, mergeUnits and their
//! name table merge) and the writers of units.ts that it uses (writeDocument, identityPlan, renumberNames and the
//! renumber helpers) with keepOnly. Bytes in, the merged bytes and the conflicts out.
//!
//!   1462 mergeDocuments(base, ours, theirs, choices) -> {bytes, conflicts, notes, taken, removed}
//!        choices: [[key, "ours" | "theirs"], ...] (the TypeScript's Map, with the order it has)
//!   1463 keepOnly(bytes, keep)                       -> the drawing with only the objects in keep (keep: the keys)
//!   1472 renumberNamesAll(recs, lens, pairs)         -> the copied records, renumbered (units.ts writeDocument)
//!   1475 writeDocument(keys, lists, names, renumber) -> the drawing's bytes (units.ts writeDocument, write_document);
//!        the drawings are the held units under keys, or -1 when one is not held (the caller holds it and asks again)
//!   1476 holdUnits(key, bytes)                      -> 1: the drawing's units are parsed once and kept under key
//!   1477 dropUnits(key)                              -> 1 when they were kept, else 0
//!
//! Every stop is the TypeScript's: a reader's message passes as it is, and any other stop is handed to the TypeScript
//! (to_typescript), which then runs its own body and throws its own error.

use std::cell::RefCell;
use std::collections::{HashMap, HashSet};
use std::hash::{BuildHasherDefault, Hasher};

use rodeo_format::wasm::{self, to_typescript};
use rodeo_format::{Obj, Value};

use crate::attrs::ATTR_END;
use crate::compare_units::{describe, opt_bbox, opt_str, read_units, Item, Unit, Units, NAMES_KEY};
use crate::container::write_container;
use crate::dview;
use crate::geometry::text_style_at;
use crate::names::write_name_table;
use crate::types::BBox;

/// The renumber map: name indices (whole numbers, small) to their new indices. Only looked up, never iterated, so the
/// hasher changes no result. A multiply hasher in place of SipHash: the key goes in as one word and the top bits index it.
#[derive(Default)]
pub struct MulHasher(u64);

impl Hasher for MulHasher {
    fn finish(&self) -> u64 {
        self.0
    }
    fn write(&mut self, bytes: &[u8]) {
        for &b in bytes {
            self.0 = (self.0.rotate_left(5) ^ b as u64).wrapping_mul(0x9e37_79b9_7f4a_7c15);
        }
    }
    fn write_u64(&mut self, i: u64) {
        self.0 = (self.0 ^ i).wrapping_mul(0x9e37_79b9_7f4a_7c15);
    }
}

pub type RenumMap = HashMap<u64, u64, BuildHasherDefault<MulHasher>>;

thread_local! {
    /// The units of the drawings writeDocument takes from, parsed once and kept between calls (the held-ground pattern,
    /// site's held_ground.rs). Keyed by the TypeScript's Units object, which is never changed after it is split, so a
    /// kept copy never goes stale; a key is never reused, so a module that lost one can only answer "not held".
    static HELD_UNITS: RefCell<HashMap<u64, Units>> = RefCell::new(HashMap::new());
}

type R<T> = Result<T, String>;

/** units.ts: RESOURCE_TYPES, the types a drawing holds by name. */
const RESOURCE_TYPES: &[u32] = &[94, 16, 47, 66, 96, 97, 109, 127, 19, 92];
/** units.ts: UNSAFE_RENUMBER_TYPES. */
const UNSAFE_RENUMBER_TYPES: &[u32] = &[122, 18, 56];
/** units.ts: ATTR_TYPES, the types with the attribute block at +0x50. */
const ATTR_TYPES: &[u32] = &[2, 3, 5, 6, 10, 11, 13, 14, 15, 21, 24, 25, 38, 68, 71, 84, 86, 94, 113];
/** model.ts: MATERIAL_TYPES and MATERIAL_AT. */
const MATERIAL_TYPES: &[u32] = &[3, 5, 6, 21, 24, 25, 84, 86, 113];
const MATERIAL_AT: usize = 0x88;
/** units.ts: ADDRESS_LIMIT, owner and saved-pointer values at or above it are not heap addresses. */
const ADDRESS_LIMIT: u64 = 0x7f00_0000_0000;

/** A Map of name indices in insertion order: `set` on a key already there keeps its place. */
#[derive(Clone, Default)]
struct NameMap {
    entries: Vec<(u64, String)>,
    at: HashMap<u64, usize>,
}

impl NameMap {
    fn from_units(u: &Units) -> NameMap {
        let mut m = NameMap::default();
        for (i, n) in &u.names {
            m.set(*i as u64, n.clone());
        }
        m
    }

    fn get(&self, i: u64) -> Option<&str> {
        self.at.get(&i).map(|&p| self.entries[p].1.as_str())
    }

    fn set(&mut self, i: u64, v: String) {
        match self.at.get(&i) {
            Some(&p) => self.entries[p].1 = v,
            None => {
                self.at.insert(i, self.entries.len());
                self.entries.push((i, v));
            }
        }
    }
}

/** units.ts's Placed: a unit to write, and the drawing its records come from. */
#[derive(Clone)]
pub struct Placed<'a> {
    pub key: String,
    pub from: &'a Units,
}

/** units.ts's WritePlan. `names` is the Map's entries in order, or None to keep home's record as it is. */
pub struct Plan<'a> {
    pub home: &'a Units,
    pub lists: HashMap<String, Vec<Placed<'a>>>,
    pub names: Option<Vec<(u64, String)>>,
    pub renumber: RenumMap,
}

/** The record's u64 at `at` after a bounds check the writers already did. */
fn put_u64(d: &mut [u8], at: usize, v: u64) -> R<()> {
    dview::set_u64(d, at, v)
}

/** renumberU16: a u16 name index at `at`; 0 is unnamed and is left alone. */
fn renumber_u16(d: &mut [u8], at: usize, map: &RenumMap) {
    if at + 2 > d.len() {
        return;
    }
    let old = u16::from_le_bytes([d[at], d[at + 1]]) as u64;
    if old == 0 {
        return;
    }
    if let Some(&to) = map.get(&old) {
        d[at..at + 2].copy_from_slice(&(to as u16).to_le_bytes());
    }
}

/** renumberU32: a u32 name index at `at`; 0 is unnamed and is left alone. */
fn renumber_u32(d: &mut [u8], at: usize, map: &RenumMap) {
    if at + 4 > d.len() {
        return;
    }
    let old = u32::from_le_bytes([d[at], d[at + 1], d[at + 2], d[at + 3]]) as u64;
    if old == 0 {
        return;
    }
    if let Some(&to) = map.get(&old) {
        d[at..at + 4].copy_from_slice(&(to as u32).to_le_bytes());
    }
}

/** renumberPositive: a positive i32 name index at `at` (a class's texture, a text's style); 0 and below mean none. */
fn renumber_positive(d: &mut [u8], at: usize, map: &RenumMap) {
    if at + 4 > d.len() {
        return;
    }
    let old = i32::from_le_bytes([d[at], d[at + 1], d[at + 2], d[at + 3]]);
    if old <= 0 {
        return;
    }
    if let Some(&to) = map.get(&(old as u64)) {
        d[at..at + 4].copy_from_slice(&(to as u32).to_le_bytes());
    }
}

/** renumberNegative32: an i32 holding −n for a line type named n, at `at`. */
fn renumber_negative32(d: &mut [u8], at: usize, map: &RenumMap) {
    if at + 4 > d.len() {
        return;
    }
    let v = i32::from_le_bytes([d[at], d[at + 1], d[at + 2], d[at + 3]]);
    if v >= 0 {
        return;
    }
    if let Some(&to) = map.get(&((-(v as i64)) as u64)) {
        d[at..at + 4].copy_from_slice(&((-(to as i64)) as i32).to_le_bytes());
    }
}

/** renumberNegative16: an i16 holding −n for a hatch, tile or gradient named n, at `at`. */
fn renumber_negative16(d: &mut [u8], at: usize, map: &RenumMap) {
    if at + 2 > d.len() {
        return;
    }
    let v = i16::from_le_bytes([d[at], d[at + 1]]);
    if v >= 0 {
        return;
    }
    if let Some(&to) = map.get(&((-(v as i64)) as u64)) {
        d[at..at + 2].copy_from_slice(&((-(to as i64)) as i16).to_le_bytes());
    }
}

/** units.ts renumberNames: the name indices in one record (a copy) rewritten by `map`, where Rodeo knows a record names something. */
fn renumber_names(d: &mut [u8], map: &RenumMap) -> R<()> {
    // a record too short for its type byte names nothing (the TypeScript reads undefined there)
    let t = if d.len() > 0x19 { d[0x19] as u32 } else { u32::MAX };
    if d.len() >= 0x24 {
        renumber_u16(d, 0x1a, map);
        renumber_u32(d, 0x20, map);
    }
    if ATTR_TYPES.contains(&t) && d.len() >= ATTR_END {
        renumber_negative32(d, 0x50, map);
        renumber_negative16(d, 0x64, map);
    }
    if MATERIAL_TYPES.contains(&t) {
        renumber_u32(d, MATERIAL_AT, map);
    }
    if t == 15 {
        renumber_u16(d, 0x8e, map);
    }
    if t == 48 {
        renumber_u16(d, 0x50, map);
    }
    if t == 68 {
        renumber_u32(d, 0xf7, map);
    }
    if t == 31 {
        renumber_u16(d, 0xf4, map);
    }
    if t == 94 {
        renumber_positive(d, 0x9e, map);
        renumber_positive(d, 0xb8, map);
    }
    if t == 71 {
        renumber_u32(d, 0x104, map);
    }
    if t == 10 {
        let at = text_style_at(d)?;
        renumber_positive(d, at, map);
    }
    Ok(())
}

/** units.ts writeDocument's state: the output's records and the fresh addresses handed out so far. */
struct Writer<'p, 'a> {
    plan: &'p Plan<'a>,
    /// the records written so far, each as join_records joins it (its size, then the bytes after its first eight)
    out: Vec<u8>,
    /// a record shorter than its size field was written: the join refuses it, after every record is written
    short: bool,
    next: u64,
}

impl<'p, 'a> Writer<'p, 'a> {
    fn fresh(&mut self) -> u64 {
        self.next += 0x40;
        self.next
    }

    /// Writes one record as join_records would join it, with no copy of the record made first.
    fn put(&mut self, rec: &[u8]) {
        if rec.len() < 8 {
            self.short = true;
            return;
        }
        self.out.extend_from_slice(&(rec.len() as u64).to_le_bytes());
        self.out.extend_from_slice(&rec[8..]);
    }

    fn is_home(&self, from: &Units) -> bool {
        std::ptr::eq(from, self.plan.home)
    }

    fn emit_list(&mut self, list_key: &str, list_owner: u64) -> R<()> {
        let plan = self.plan;
        let Some(items) = plan.lists.get(list_key) else { return Ok(()) };
        for p in items {
            let Some(u) = p.from.units.get(&p.key) else {
                return Err(to_typescript("a unit that is missing is the TypeScript's to report"));
            };
            if p.key == NAMES_KEY {
                self.emit_names(p.from, u, list_owner)?;
            } else if u.split {
                self.emit_container(p.from, &p.key, u, list_owner)?;
            } else {
                self.emit_span(p.from, u.start, u.end, Some(list_owner), &mut RenumMap::default())?;
            }
        }
        Ok(())
    }

    /** A span of records. With a root owner, the record at `start` is a root in a list owned by it; otherwise every record is a child and its owners are mapped. */
    fn emit_span(&mut self, from: &Units, start: usize, end: usize, root_owner: Option<u64>, map: &mut RenumMap) -> R<()> {
        let home = self.is_home(from);
        for i in start..=end {
            let src = from.rec(i);
            if home {
                let mut owner_differs = false;
                if let Some(ro) = root_owner {
                    if i == start && dview::u64(src, 0x26)? != ro {
                        owner_differs = true;
                    }
                }
                if owner_differs {
                    let mut d = src.to_vec();
                    put_u64(&mut d, 0x26, root_owner.unwrap_or(0))?;
                    self.put(&d);
                } else {
                    self.put(src);
                }
                continue;
            }
            let mut d = src.to_vec();
            match root_owner {
                Some(ro) if i == start => put_u64(&mut d, 0x26, ro)?,
                _ => {
                    // siblings share an owner, so each old owner maps to one fresh owner across the span
                    let ow = dview::u64(&d, 0x26)?;
                    let mapped = match map.get(&ow) {
                        Some(&m) => m,
                        None => {
                            let m = self.fresh();
                            map.insert(ow, m);
                            m
                        }
                    };
                    put_u64(&mut d, 0x26, mapped)?;
                }
            }
            if dview::u64(&d, 0x10)? != 0 {
                let f = self.fresh();
                put_u64(&mut d, 0x10, f)?;
            }
            if !self.plan.renumber.is_empty() {
                renumber_names(&mut d, &self.plan.renumber)?;
            }
            self.put(&d);
        }
        Ok(())
    }

    fn emit_container(&mut self, from: &Units, key: &str, u: &Unit, list_owner: u64) -> R<()> {
        let Some(sh) = from.shells.get(key) else {
            return Err(to_typescript("a container with no shell is the TypeScript's to report"));
        };
        let child_owner = if self.is_home(from) { sh.owner } else { self.fresh() };
        // the shell's aux records and terminator follow childOwner
        let mut map: RenumMap = RenumMap::default();
        map.insert(sh.owner, child_owner);
        self.emit_span(from, u.start, sh.aux_end, Some(list_owner), &mut map)?;
        self.emit_list(key, child_owner)?;
        if let Some(t) = sh.term {
            self.emit_span(from, t, t, Some(child_owner), &mut map)?;
        }
        Ok(())
    }

    fn emit_names(&mut self, from: &Units, u: &Unit, list_owner: u64) -> R<()> {
        let plan = self.plan;
        let Some(names) = &plan.names else {
            self.emit_span(from, u.start, u.end, Some(list_owner), &mut RenumMap::default())?;
            return Ok(());
        };
        let entries: Vec<(f64, Value)> = names.iter().map(|(i, n)| (*i as f64, Value::Str(n.clone()))).collect();
        let mut data = write_name_table(from.rec(u.start), &entries)?;
        if !self.is_home(from) || dview::u64(&data, 0x26)? != list_owner {
            put_u64(&mut data, 0x26, list_owner)?;
        }
        if !self.is_home(from) && dview::u64(&data, 0x10)? != 0 {
            let f = self.fresh();
            put_u64(&mut data, 0x10, f)?;
        }
        self.put(&data);
        // the table's children are its own list, not a list of roots, so none is treated as a root
        if u.end > u.start {
            self.emit_span(from, u.start + 1, u.end, None, &mut RenumMap::default())?;
        }
        Ok(())
    }
}

/** units.ts writeDocument: the drawing the plan describes, as a container's bytes. */
pub fn write_document(plan: &Plan) -> R<Vec<u8>> {
    // fresh addresses sit above every owner and saved pointer of the drawings the output takes from
    let mut sources: Vec<&Units> = vec![plan.home];
    for list in plan.lists.values() {
        for p in list {
            if !sources.iter().any(|s| std::ptr::eq(*s, p.from)) {
                sources.push(p.from);
            }
        }
    }
    let mut max: u64 = 0;
    for from in &sources {
        for i in 0..from.len() {
            let d = from.rec(i);
            let owner = dview::u64(d, 0x26)?;
            if owner < ADDRESS_LIMIT && owner > max {
                max = owner;
            }
            let ptr = dview::u64(d, 0x10)?;
            if ptr < ADDRESS_LIMIT && ptr > max {
                max = ptr;
            }
        }
    }
    let next = ((max >> 4) + 0x10000) << 4;
    let top_owner = match plan.home.roots.first() {
        Some(&r) => dview::u64(plan.home.rec(r), 0x26)?,
        None => return Err(to_typescript("a drawing with no root records is the TypeScript's to report")),
    };
    let mut w = Writer { plan, out: Vec::new(), short: false, next };
    w.emit_list("", top_owner)?;
    if w.short {
        return Err(to_typescript("a record shorter than its size field is the TypeScript's to refuse"));
    }
    write_container(&plan.home.header, &w.out)
}

/** units.ts keepOnly: `u` with only the objects (items of layers) in `keep`; everything else stays. */
fn keep_only(bytes: &[u8], keep: &HashSet<String>) -> R<Vec<u8>> {
    let u = read_units(bytes)?;
    let mut lists: HashMap<String, Vec<Placed>> = HashMap::new();
    for (list_key, keys) in u.lists.iter() {
        let in_layer = u.units.get(list_key).is_some_and(|x| x.ty == 31);
        let items: Vec<Placed> = keys.iter().filter(|k| !in_layer || keep.contains(k.as_str())).map(|k| Placed { key: k.clone(), from: &u }).collect();
        lists.insert(list_key.to_string(), items);
    }
    write_document(&Plan { home: &u, lists, names: None, renumber: RenumMap::default() })
}

/** A conflict (merge.ts's Conflict), its fields in the TypeScript's order. */
pub struct Conflict {
    pub key: String,
    pub what: &'static str,
    pub label: String,
    pub ours: &'static str,
    pub theirs: &'static str,
    pub layer_id: Option<String>,
    pub bounds: Option<BBox>,
}

/** The side a unit's decision takes. */
#[derive(Clone, Copy, PartialEq)]
enum Dec {
    Ours,
    Theirs,
    Gone,
}

/** unitLabel: a unit in plain words, as diff.ts gives it. */
fn unit_label(item: &Item) -> String {
    if item.what == "settings" {
        return "Document settings".to_string();
    }
    let name = item.name.as_deref().filter(|n| !n.is_empty());
    match item.what {
        "layer" => return match name { Some(n) => format!("Layer \"{n}\""), None => "Layer".to_string() },
        "class" => return match name { Some(n) => format!("Class \"{n}\""), None => "Class".to_string() },
        "symbol" => return match name { Some(n) => format!("Symbol \"{n}\""), None => "Symbol".to_string() },
        _ => {}
    }
    let ty = if item.type_name.starts_with("type-") {
        "Object".to_string()
    } else {
        let s = item.type_name.replace('-', " ").replacen("nurbs", "NURBS", 1);
        let mut c = s.chars();
        match c.next() {
            Some(f) => f.to_uppercase().collect::<String>() + c.as_str(),
            None => String::new(),
        }
    };
    if item.what == "resource" {
        return match name { Some(n) => format!("{ty} \"{n}\""), None => ty };
    }
    let layer = if item.layer_name.is_empty() { "a layer" } else { item.layer_name.as_str() };
    let named = match name { Some(n) => format!(" \"{n}\""), None => String::new() };
    format!("{ty}{named} on {layer}")
}

/** conflictOf: a conflict on a unit, described from the drawing that holds it. */
fn conflict_of(key: &str, side: &Units, ours: &'static str, theirs: &'static str) -> R<Conflict> {
    let item = describe(side, key, "changed")?;
    Ok(Conflict { key: key.to_string(), what: item.what, label: unit_label(&item), ours, theirs, layer_id: item.layer_id.clone(), bounds: item.bounds })
}

/** kindOf: how a unit changed from the base. */
fn kind_of(sb: &str, s: &str) -> &'static str {
    if sb == "-" {
        "added"
    } else if s == "-" {
        "removed"
    } else {
        "changed"
    }
}

/** nameIndexOf: a unit's name index, the u16 at +0x1a of its root record. */
fn name_index_of(u: &Units, key: &str) -> R<u32> {
    let x = u.unit(key)?;
    Ok(dview::u16(u.rec(x.start), 0x1a)? as u32)
}

/** holdsUnsafe: the unit's records include a type Rodeo can't renumber yet. */
fn holds_unsafe(u: &Units, key: &str) -> R<bool> {
    let x = u.unit(key)?;
    for i in x.start..=x.end {
        if UNSAFE_RENUMBER_TYPES.contains(&(u.rec(i)[0x19] as u32)) {
            return Ok(true);
        }
    }
    Ok(false)
}

/** The unit keys of the three drawings, Main's first, then the branch's, then the base's, each once; the name table left out. */
fn unit_keys(o: &Units, t: &Units, b: &Units) -> Vec<String> {
    let mut seen: HashSet<String> = HashSet::new();
    let mut keys = Vec::new();
    for u in [o, t, b] {
        for (k, _) in u.units.iter() {
            if k == NAMES_KEY || seen.contains(k) {
                continue;
            }
            seen.insert(k.to_string());
            keys.push(k.to_string());
        }
    }
    keys
}

/** True when two lists hold the same keys in the same order. */
fn same_array(a: &[&str], b: &[&str]) -> bool {
    a == b
}

/** A name index's unit, built once per drawing (namedBy in merge.ts). */
fn named_by(cache: &mut Option<HashMap<u32, String>>, u: &Units, i: u32) -> R<Option<String>> {
    if cache.is_none() {
        let mut m: HashMap<u32, String> = HashMap::new();
        for (k, _) in u.units.iter() {
            if k == NAMES_KEY {
                continue;
            }
            let ni = name_index_of(u, k)?;
            if ni != 0 {
                m.insert(ni, k.to_string());
            }
        }
        *cache = Some(m);
    }
    Ok(cache.as_ref().and_then(|m| m.get(&i).cloned()))
}

/** rename in mergeNames: a name entry replaced, the by-name index kept in step. */
fn rename(names: &mut NameMap, by_name: &mut HashMap<String, u64>, i: u64, t: &str) {
    if let Some(old) = names.get(i).map(str::to_string) {
        if by_name.get(&old) == Some(&i) {
            by_name.remove(&old);
        }
    }
    names.set(i, t.to_string());
    by_name.insert(t.to_string(), i);
}

/** The name table merged entry by entry (mergeNames): the names, the renumbering the branch's records need, the name conflicts. */
fn merge_names(b: &Units, o: &Units, t: &Units, choices: &HashMap<String, String>) -> R<(NameMap, RenumMap, Vec<Conflict>)> {
    let mut names = NameMap::from_units(o);
    let mut renumber: RenumMap = RenumMap::default();
    let mut name_conflicts: Vec<Conflict> = Vec::new();
    let mut by_name: HashMap<String, u64> = HashMap::new();
    for (i, n) in names.entries.iter() {
        by_name.insert(n.clone(), *i);
    }
    // above every index any of the three drawings uses, so a fresh one clashes with nothing
    let mut next: u64 = b.top_name.max(o.top_name).max(t.top_name) as u64 + 1;
    let mut namers_o: Option<HashMap<u32, String>> = None;
    let mut namers_t: Option<HashMap<u32, String>> = None;

    for (i32_, tn) in t.names.iter() {
        let i = *i32_ as u64;
        let tn: &str = tn.as_str();
        let bn = b.name(*i32_);
        let on = o.name(*i32_);
        if let Some(bn) = bn {
            // theirs did not rename it, both did alike, or ours removed it
            if tn == bn || on == Some(tn) || on.is_none() {
                continue;
            }
            if on == Some(bn) {
                rename(&mut names, &mut by_name, i, tn);
                continue;
            }
            name_conflicts.push(Conflict {
                key: format!("name:{i}"),
                what: "name",
                label: format!("Name \"{bn}\""),
                ours: "changed",
                theirs: "changed",
                layer_id: None,
                bounds: None,
            });
            if choices.get(&format!("name:{i}")).map(String::as_str) == Some("theirs") {
                rename(&mut names, &mut by_name, i, tn);
            }
            continue;
        }
        // added on theirs. Both sides naming the same index is one entry only when it is one unit (or a resource)
        let only_resources = match t.name_types.get(i32_) {
            Some(types) => types.iter().all(|ty| RESOURCE_TYPES.contains(ty)),
            None => true,
        };
        if on.is_some() && on != Some(tn) {
            if let Some(owner) = named_by(&mut namers_o, o, *i32_)? {
                if named_by(&mut namers_t, t, *i32_)?.as_deref() == Some(owner.as_str()) {
                    // one object given two names on the two sides: a conflict on its name
                    let mut c = conflict_of(&owner, o, "added", "added")?;
                    c.key = format!("name:{i}");
                    c.what = "name";
                    name_conflicts.push(c);
                    if choices.get(&format!("name:{i}")).map(String::as_str) == Some("theirs") {
                        rename(&mut names, &mut by_name, i, tn);
                    }
                    continue;
                }
            }
        } else if on == Some(tn) {
            let owner_t = named_by(&mut namers_t, t, *i32_)?;
            let owner_o = named_by(&mut namers_o, o, *i32_)?;
            if only_resources || owner_o.is_none() || owner_t.is_none() || owner_o == owner_t {
                continue;
            }
        }
        let j = by_name.get(tn).copied();
        if let Some(j) = j {
            if only_resources {
                if j != i {
                    renumber.insert(i, j);
                }
                continue;
            }
        }
        // Main already names something else this; an object name must stay unique, so the branch's gets a suffix
        let mut label = tn.to_string();
        if j.is_some() {
            let mut n = 2;
            while by_name.contains_key(&format!("{tn} ({n})")) {
                n += 1;
            }
            label = format!("{tn} ({n})");
        }
        if !o.used.contains(i32_) && label == tn {
            rename(&mut names, &mut by_name, i, tn);
            continue;
        }
        let n = next;
        next += 1;
        names.set(n, label.clone());
        by_name.insert(label, n);
        renumber.insert(i, n);
    }
    // names theirs removed are kept: something kept may still use them, and an unused entry is harmless
    Ok((names, renumber, name_conflicts))
}

/** The result of a merge, before it is a value. */
pub struct MergeOut {
    pub bytes: Option<Vec<u8>>,
    pub conflicts: Vec<Conflict>,
    pub notes: Vec<String>,
    pub taken: usize,
    pub removed: usize,
}

/** The three-way state of the merge: the drawings, the decisions and what was found. */
struct Merge<'a> {
    b: &'a Units,
    o: &'a Units,
    t: &'a Units,
    decision: HashMap<String, Dec>,
    conflicts: Vec<Conflict>,
    conflict_at: HashSet<String>,
}

impl<'a> Merge<'a> {
    fn dec(&self, k: &str) -> Option<Dec> {
        self.decision.get(k).copied()
    }

    fn side(&self, d: Dec) -> &'a Units {
        if d == Dec::Theirs {
            self.t
        } else {
            self.o
        }
    }

    fn add_conflict(&mut self, c: Conflict) {
        self.conflict_at.insert(c.key.clone());
        self.conflicts.push(c);
    }

    /** parentOf: the container a unit's decision keeps it in, on the side it was taken from. */
    fn parent_of(&self, k: &str) -> String {
        let u = match self.dec(k) {
            Some(Dec::Theirs) => self.t.units.get(k),
            Some(Dec::Ours) => self.o.units.get(k),
            _ => self.o.units.get(k).or_else(|| self.t.units.get(k)).or_else(|| self.b.units.get(k)),
        };
        u.map(|x| x.parent.clone()).unwrap_or_default()
    }

    /** revive in step 3b: a kept container's contents from the side it came from. */
    fn revive(&mut self, parent: &str, from: &'a Units, side: Dec) {
        let Some(list) = from.lists.get(parent) else { return };
        for c in list {
            if self.dec(c) == Some(Dec::Gone) && !self.conflict_at.contains(c) {
                self.decision.insert(c.clone(), side);
            }
            if self.dec(c) == Some(side) && from.units.get(c).is_some_and(|x| x.split) {
                self.revive(c, from, side);
            }
        }
    }

    /** mergeList: the units of list `l`, merged. */
    fn merge_list(&self, l: &str) -> Vec<Placed<'a>> {
        let empty: Vec<String> = Vec::new();
        let b_l = self.b.lists.get(l).unwrap_or(&empty);
        let o_l = self.o.lists.get(l).unwrap_or(&empty);
        let t_l = self.t.lists.get(l).unwrap_or(&empty);
        let keep = |k: &str| -> bool {
            match self.dec(k) {
                Some(d @ (Dec::Ours | Dec::Theirs)) => self.side(d).units.get(k).is_some_and(|x| x.parent == l),
                _ => false,
            }
        };
        let b_set: HashSet<&str> = b_l.iter().map(String::as_str).collect();
        let o_set: HashSet<&str> = o_l.iter().map(String::as_str).collect();
        let t_set: HashSet<&str> = t_l.iter().map(String::as_str).collect();
        let in_all = |k: &str| b_set.contains(k) && o_set.contains(k) && t_set.contains(k);
        // the side that reordered what all three hold sets the order
        let b_kept: Vec<&str> = b_l.iter().map(String::as_str).filter(|k| in_all(k)).collect();
        let o_kept: Vec<&str> = o_l.iter().map(String::as_str).filter(|k| in_all(k)).collect();
        let ours_kept_order = same_array(&b_kept, &o_kept);
        let (primary, secondary) = if ours_kept_order { (t_l, o_l) } else { (o_l, t_l) };
        let in_primary: HashSet<&str> = primary.iter().map(String::as_str).filter(|k| keep(k)).collect();
        // additions from the secondary side go after the kept unit they followed ("" = the start)
        let mut after: HashMap<String, Vec<String>> = HashMap::new();
        let mut anchor = String::new();
        for k in secondary {
            if in_primary.contains(k.as_str()) {
                anchor = k.clone();
                continue;
            }
            if !keep(k) {
                continue;
            }
            after.entry(anchor.clone()).or_default().push(k.clone());
        }
        let mut order: Vec<String> = after.get("").cloned().unwrap_or_default();
        for k in primary {
            if !keep(k) {
                continue;
            }
            order.push(k.clone());
            if let Some(more) = after.get(k) {
                order.extend(more.iter().cloned());
            }
        }
        order
            .into_iter()
            .map(|key| {
                let from = match self.dec(&key) {
                    Some(Dec::Theirs) => self.t,
                    _ => self.o,
                };
                Placed { key, from }
            })
            .collect()
    }
}

/** mergeUnits(B, O, T, choices): the three-way merge of the split drawings. */
fn merge_units<'a>(b: &'a Units, o: &'a Units, t: &'a Units, choices: &'a HashMap<String, String>) -> R<MergeOut> {
    let mut notes: Vec<String> = Vec::new();

    // 1. names: entry by entry, with the renumbering the incoming records need
    let (names, renumber, name_conflicts) = merge_names(b, o, t, choices)?;
    let mut st = Merge { b, o, t, decision: HashMap::new(), conflicts: Vec::new(), conflict_at: HashSet::new() };
    for c in name_conflicts {
        st.add_conflict(c);
    }

    // 2. each unit's decision, from its state in the three drawings
    let keys = unit_keys(o, t, b);
    // the name table is never compared as bytes; it is written from Main's record, or the branch's
    if o.units.has(NAMES_KEY) {
        st.decision.insert(NAMES_KEY.to_string(), Dec::Ours);
    } else if t.units.has(NAMES_KEY) {
        st.decision.insert(NAMES_KEY.to_string(), Dec::Theirs);
    }

    for k in &keys {
        let sb = b.state_of(k);
        let so = o.state_of(k);
        let stt = t.state_of(k);
        if so == stt || stt == sb {
            st.decision.insert(k.clone(), if so == "-" { Dec::Gone } else { Dec::Ours });
        } else if so == sb {
            st.decision.insert(k.clone(), if stt == "-" { Dec::Gone } else { Dec::Theirs });
        } else if so != "-" && stt != "-" && (o.what_of(k)? == "settings" || o.units.get(k).is_some_and(|x| x.split)) {
            // document settings and shells changed on both: Main's stands
            st.decision.insert(k.clone(), Dec::Ours);
            let item = describe(o, k, "changed")?;
            notes.push(format!("{} changed on both sides: kept Main's.", unit_label(&item)));
        } else {
            // one side removed the unit and the other changed it. If the side removed the container it sat in too,
            // the container's conflict (step 3) covers this unit, so it is kept from the other side
            let lacking: Option<&Units> = if so == "-" {
                Some(o)
            } else if stt == "-" {
                Some(t)
            } else {
                None
            };
            let container = b.units.get(k).map(|x| x.parent.clone()).unwrap_or_default();
            if let Some(l) = lacking {
                if !container.is_empty() && !l.units.has(&container) {
                    st.decision.insert(k.clone(), if so == "-" { Dec::Theirs } else { Dec::Ours });
                    continue;
                }
            }
            let side = if o.units.has(k) { o } else { t };
            st.add_conflict(conflict_of(k, side, kind_of(&sb, &so), kind_of(&sb, &stt))?);
            let pick = choices.get(k).map(String::as_str).unwrap_or("ours");
            let d = if pick == "theirs" {
                if stt == "-" { Dec::Gone } else { Dec::Theirs }
            } else if so == "-" {
                Dec::Gone
            } else {
                Dec::Ours
            };
            st.decision.insert(k.clone(), d);
        }
    }

    // 3. a container one side removed, with units the other side kept inside it, is one conflict on the container
    let mut under: Vec<(String, Vec<String>)> = Vec::new();
    let mut under_at: HashMap<String, usize> = HashMap::new();
    for k in &keys {
        if st.dec(k) == Some(Dec::Gone) {
            continue;
        }
        let mut top = String::new();
        let mut p = st.parent_of(k);
        while !p.is_empty() {
            if st.dec(&p) == Some(Dec::Gone) {
                top = p.clone();
            }
            p = st.parent_of(&p);
        }
        if !top.is_empty() {
            match under_at.get(&top) {
                Some(&i) => under[i].1.push(k.clone()),
                None => {
                    under_at.insert(top.clone(), under.len());
                    under.push((top, vec![k.clone()]));
                }
            }
        }
    }
    for (top, kids) in under {
        let has_o = o.units.has(&top);
        if !st.conflict_at.contains(&top) {
            let side = if has_o { o } else { t };
            let ours = if has_o { "changed" } else { "removed" };
            let theirs = if t.units.has(&top) { "changed" } else { "removed" };
            st.add_conflict(conflict_of(&top, side, ours, theirs)?);
        }
        // undecided: keep it for now, as the step-2 choice does
        let (keep, keep_s) = if has_o { (Dec::Ours, "ours") } else { (Dec::Theirs, "theirs") };
        let choice = choices.get(&top).map(String::as_str);
        if choice == Some(keep_s) || choice.is_none() {
            st.decision.insert(top, keep);
        } else {
            for k in kids {
                st.decision.insert(k, Dec::Gone);
            }
        }
    }

    // 3b. a container kept from one side, which the other side lacks, takes that side's contents back
    for k in &keys {
        let d = match st.dec(k) {
            Some(d @ (Dec::Ours | Dec::Theirs)) => d,
            _ => continue,
        };
        let (from, other) = if d == Dec::Theirs { (t, o) } else { (o, t) };
        if from.units.get(k).is_some_and(|x| x.split) && !other.units.has(k) {
            st.revive(k, from, d);
        }
    }

    // 4. a resource both sides added under the same name: Main's stands
    let mut o_resources: HashMap<String, String> = HashMap::new();
    for (j, x) in o.units.iter() {
        if st.dec(j) == Some(Dec::Ours) && RESOURCE_TYPES.contains(&x.ty) {
            o_resources.insert(format!("{}|{}|{}", x.parent, x.ty, name_index_of(o, j)?), j.to_string());
        }
    }
    for k in &keys {
        let Some(u) = t.units.get(k) else { continue };
        if st.dec(k) != Some(Dec::Theirs) || b.units.has(k) || o.units.has(k) || !RESOURCE_TYPES.contains(&u.ty) {
            continue;
        }
        let mut ni = name_index_of(t, k)? as u64;
        ni = renumber.get(&ni).copied().unwrap_or(ni);
        if ni != 0 && o_resources.contains_key(&format!("{}|{}|{}", u.parent, u.ty, ni)) {
            st.decision.insert(k.clone(), Dec::Gone);
            let item = describe(t, k, "added")?;
            notes.push(format!("{} was added on both sides: kept Main's.", unit_label(&item)));
        }
    }

    // 5. renumbering Rodeo can't do safely yet: what the branch holds of those types is not carried over
    if !renumber.is_empty() {
        for k in &keys {
            if st.dec(k) != Some(Dec::Theirs) || !holds_unsafe(t, k)? {
                continue;
            }
            st.decision.insert(k.clone(), if o.units.has(k) { Dec::Ours } else { Dec::Gone });
            let item = describe(t, k, "changed")?;
            notes.push(format!("{} wasn't carried over: both sides added names it uses. Redo it.", unit_label(&item)));
        }
    }
    // a unit whose container is gone is gone too (step 5 can remove a container)
    let mut changed = true;
    while changed {
        changed = false;
        for k in &keys {
            if matches!(st.dec(k), Some(Dec::Ours | Dec::Theirs)) && st.dec(&st.parent_of(k)) == Some(Dec::Gone) {
                st.decision.insert(k.clone(), Dec::Gone);
                changed = true;
            }
        }
    }

    // 6. the lists: the top level, then every split container kept
    let mut list_keys: Vec<String> = vec![String::new()];
    for k in &keys {
        if let Some(d @ (Dec::Ours | Dec::Theirs)) = st.dec(k) {
            if st.side(d).units.get(k).is_some_and(|x| x.split) {
                list_keys.push(k.clone());
            }
        }
    }
    let mut lists: HashMap<String, Vec<Placed>> = HashMap::new();
    for l in &list_keys {
        lists.insert(l.clone(), st.merge_list(l));
    }

    // 7. the result
    let undecided = st.conflicts.iter().any(|c| !choices.contains_key(&c.key));
    let mut taken = 0usize;
    let mut removed = 0usize;
    for k in &keys {
        let d = st.dec(k);
        if d == Some(Dec::Theirs) && o.state_of(k) != t.state_of(k) {
            taken += 1;
        } else if d == Some(Dec::Gone) && o.units.has(k) {
            removed += 1;
        }
    }
    let bytes = if undecided {
        None
    } else {
        let entries: Vec<(u64, String)> = names.entries.clone();
        Some(write_document(&Plan { home: o, lists, names: Some(entries), renumber })?)
    };
    Ok(MergeOut { bytes, conflicts: st.conflicts, notes, taken, removed })
}

fn opt_str_value(s: &Option<String>) -> Value {
    opt_str(s)
}

fn conflict_value(c: &Conflict) -> Value {
    Obj::new()
        .set("key", c.key.as_str())
        .set("what", c.what)
        .set("label", c.label.as_str())
        .set("ours", c.ours)
        .set("theirs", c.theirs)
        .set("layerId", opt_str_value(&c.layer_id))
        .set("bounds", opt_bbox(c.bounds))
        .into()
}

/** The merge's MergeResult as the TypeScript object, keys in its order. */
fn merge_value(m: &MergeOut) -> Value {
    let bytes = match &m.bytes {
        Some(b) => Value::Bytes(b.clone()),
        None => Value::Null,
    };
    Obj::new()
        .set("bytes", bytes)
        .set("conflicts", Value::Arr(m.conflicts.iter().map(conflict_value).collect()))
        .set("notes", Value::Arr(m.notes.iter().map(|s| Value::Str(s.clone())).collect()))
        .set("taken", m.taken)
        .set("removed", m.removed)
        .into()
}

/** The choices argument: [[key, choice], ...] (an empty list when there are none). */
fn read_choices(v: &Value) -> R<HashMap<String, String>> {
    let mut out = HashMap::new();
    let entries = match v {
        Value::Arr(a) => a.as_slice(),
        _ => &[],
    };
    for e in entries {
        let Some(pair) = e.as_arr() else {
            return Err(to_typescript("a choice that is not a pair is the TypeScript's to report"));
        };
        let (Some(k), Some(c)) = (pair.first().and_then(Value::as_str), pair.get(1).and_then(Value::as_str)) else {
            return Err(to_typescript("a choice that is not a pair is the TypeScript's to report"));
        };
        out.insert(k.to_string(), c.to_string());
    }
    Ok(out)
}

/** The keep set argument: a list of keys (an empty list when there are none). */
fn read_keep(v: &Value) -> R<HashSet<String>> {
    let mut out = HashSet::new();
    let entries = match v {
        Value::Arr(a) => a.as_slice(),
        _ => &[],
    };
    for e in entries {
        let Some(k) = e.as_str() else {
            return Err(to_typescript("a key that is not a string is the TypeScript's to report"));
        };
        out.insert(k.to_string());
    }
    Ok(out)
}

/** The fingerprint of records from..=to: two 32-bit FNV-style mixes of the bytes that say what a record is, 16 hex digits. */
pub(crate) fn hash_span(data: &[&[u8]], from: usize, to: usize) -> String {
    let (h1, h2) = hash_pair(data, from, to);
    format!("{:08x}{:08x}", h1, h2)
}

/// The two mixes of hash_span, as numbers (its 16 hex digits are these two, eight each).
fn hash_pair(data: &[&[u8]], from: usize, to: usize) -> (u32, u32) {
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
    (h1 as u32, h2 as u32)
}

/// Appends `v` to `out` as eight lowercase hex digits (no format! per span: hashSpans answers one string).
fn push_hex8(out: &mut String, v: u32) {
    const DIGITS: &[u8; 16] = b"0123456789abcdef";
    for shift in (0..8).rev() {
        out.push(DIGITS[((v >> (shift * 4)) & 0xf) as usize] as char);
    }
}

/// renumberNamesAll (op 1472): renumberNames over many copied records at once, as units.ts's writeDocument makes them.
/// The records are in a room the TypeScript wrote into the module (wasm.room): `at` its address, `total` its bytes, every
/// record's bytes end to end, `lens` each record's length and `pairs` the map's (from, to) pairs. They are renumbered in
/// place: the TypeScript reads them back from the room after the call (no copy here or on the way out). A map or a length
/// that is not a whole number, or any record the TypeScript would stop on, is handed to the TypeScript, which renumbers
/// its own copies (nothing it reads back is written on that path).
pub(crate) fn renumber_all_room(at: usize, total: usize, lens: &[f64], pairs: &[f64]) -> R<()> {
    if pairs.len() % 2 != 0 {
        return Err(to_typescript("a renumber map that is not pairs"));
    }
    let whole = |x: f64| x >= 0.0 && x < 9007199254740992.0 && x.fract() == 0.0;
    let mut map: RenumMap = RenumMap::with_capacity_and_hasher(pairs.len() / 2, Default::default());
    for kv in pairs.chunks_exact(2) {
        if !whole(kv[0]) || !whole(kv[1]) {
            return Err(to_typescript("a name index that is not a whole number"));
        }
        map.insert(kv[0] as u64, kv[1] as u64);
    }
    if at == 0 || total == 0 {
        return Err(to_typescript("a renumber room that is empty"));
    }
    // SAFETY: the TypeScript wrote `total` bytes at `at` (a room from rodeo_alloc, live until it frees it after this call)
    // and does not touch them during the call; they are changed in place here and read back by the TypeScript after it
    let out = unsafe { std::slice::from_raw_parts_mut(at as *mut u8, total) };
    let mut start = 0usize;
    for &l in lens {
        if !whole(l) {
            return Err(to_typescript("a record length that is not a whole number"));
        }
        let end = start.checked_add(l as usize).filter(|&e| e <= out.len()).ok_or_else(|| to_typescript("record lengths past the bytes given"))?;
        renumber_names(&mut out[start..end], &map).map_err(|_| to_typescript("a record the renumber stops on"))?;
        start = end;
    }
    Ok(())
}

/// hashSpans (op 1469): the fingerprints of many spans at once. The records are in a room the TypeScript wrote into the
/// module (wasm.room), `at` its address and `total` its bytes, read in place: `lens` each record's length and `spans` the
/// pairs (from, to) inclusive, record indices. One string out: each span's 16 hex digits, the spans end to end.
pub(crate) fn hash_spans_room(at: usize, total: usize, lens: &[f64], spans: &[f64]) -> R<String> {
    if spans.len() % 2 != 0 {
        return Err(to_typescript("spans that are not pairs"));
    }
    if at == 0 || total == 0 {
        return Err(to_typescript("a hash room that is empty"));
    }
    // SAFETY: the TypeScript wrote `total` bytes at `at` (a room from rodeo_alloc, live until it frees it after this call)
    // and does not write during the call; they are only read
    let recs = unsafe { std::slice::from_raw_parts(at as *const u8, total) };
    let mut data: Vec<&[u8]> = Vec::with_capacity(lens.len());
    let mut start = 0usize;
    for &l in lens {
        let n = l as usize;
        let end = start.checked_add(n).filter(|&e| e <= recs.len()).ok_or_else(|| to_typescript("record lengths past the bytes given"))?;
        data.push(&recs[start..end]);
        start = end;
    }
    let mut out = String::with_capacity(16 * (spans.len() / 2));
    for p in spans.chunks_exact(2) {
        let (from, to) = (p[0] as usize, p[1] as usize);
        if from <= to && to >= data.len() {
            return Err(to_typescript("a span outside the records given"));
        }
        let (h1, h2) = hash_pair(&data, from, to);
        push_hex8(&mut out, h1);
        push_hex8(&mut out, h2);
    }
    Ok(out)
}

/// writeDocument (op 1475, units.ts): the plan the TypeScript writeDocument builds, with its drawings as their bytes.
/// `input[0]` the drawings (index 0 is home), `input[1]` each list key with its units as (key, index of the drawing),
/// `input[2]` the name table's (index, name) entries or null (keep home's record), `input[3]` the renumber map's
/// (from, to) pairs end to end. Each drawing is split again here, as the TypeScript split it, and written by write_document.
fn write_document_op(input: &Value) -> R<Value> {
    let not_bytes = || to_typescript("a plan that does not hold drawings' bytes is the TypeScript's to report");
    let keys = input.at(0).nums().ok_or_else(not_bytes)?;
    if keys.is_empty() {
        return Err(to_typescript("a plan with no drawing is the TypeScript's to report"));
    }
    HELD_UNITS.with(|h| {
        let h = h.borrow();
        let mut units: Vec<&Units> = Vec::with_capacity(keys.len());
        for &k in &keys {
            match h.get(&key_of(k)?) {
                Some(u) => units.push(u),
                None => return Ok(Value::Num(-1.0)),
            }
        }
        write_document_held(input, &units).map(Value::Bytes)
    })
}

/// A held key from the TypeScript: a whole number.
fn key_of(k: f64) -> R<u64> {
    if k >= 0.0 && k.fract() == 0.0 && k < 9007199254740992.0 {
        Ok(k as u64)
    } else {
        Err(to_typescript("a held key that is not a whole number"))
    }
}

/// holdUnits (op 1476): parses the drawing's bytes once and keeps its units under key, replacing what was kept there.
fn hold_units(input: &Value) -> R<Value> {
    let key = key_of(input.at(0).as_f64().ok_or_else(|| to_typescript("a held key that is not a number"))?)?;
    let bytes = input.at(1).as_bytes().ok_or_else(|| to_typescript("a drawing that is not bytes is the TypeScript's to read"))?;
    let units = read_units(bytes).map_err(|_| to_typescript("a drawing the reader stops on is the TypeScript's to report"))?;
    let fresh = HELD_UNITS.with(|h| h.borrow_mut().insert(key, units).is_none());
    if fresh {
        wasm::hold(1);
    }
    Ok(Value::Num(1.0))
}

/// dropUnits (op 1477): lets the units under key go. Answer 1 when they were kept, else 0.
fn drop_units(input: &Value) -> R<Value> {
    let key = key_of(input.at(0).as_f64().ok_or_else(|| to_typescript("a held key that is not a number"))?)?;
    let gone = HELD_UNITS.with(|h| h.borrow_mut().remove(&key).is_some());
    if gone {
        wasm::release(1);
    }
    Ok(Value::Num(if gone { 1.0 } else { 0.0 }))
}

/// The plan of input[1..3] over the held drawings `units` (index 0 is home), written by write_document.
fn write_document_held(input: &Value, units: &[&Units]) -> R<Vec<u8>> {
    let not_bytes = || to_typescript("a plan that does not hold drawings' bytes is the TypeScript's to report");
    let mut lists: HashMap<String, Vec<Placed>> = HashMap::new();
    let list_entries: &[Value] = input.at(1).as_arr().unwrap_or(&[]);
    for entry in list_entries {
        let pair = entry.as_arr().ok_or_else(not_bytes)?;
        let key = pair.first().and_then(Value::as_str).ok_or_else(not_bytes)?;
        let items: &[Value] = pair.get(1).and_then(Value::as_arr).unwrap_or(&[]);
        let mut list = Vec::with_capacity(items.len());
        for it in items {
            let e = it.as_arr().ok_or_else(not_bytes)?;
            let unit_key = e.first().and_then(Value::as_str).ok_or_else(not_bytes)?;
            let i = e.get(1).and_then(Value::as_f64).ok_or_else(not_bytes)?;
            let from: &Units = units.get(i as usize).copied().ok_or_else(not_bytes)?;
            list.push(Placed { key: unit_key.to_string(), from });
        }
        lists.insert(key.to_string(), list);
    }
    let names = match input.at(2) {
        Value::Arr(entries) => {
            let mut out = Vec::with_capacity(entries.len());
            for e in entries {
                let pair = e.as_arr().ok_or_else(not_bytes)?;
                let i = pair.first().and_then(Value::as_f64).ok_or_else(not_bytes)?;
                let name = pair.get(1).and_then(Value::as_str).ok_or_else(not_bytes)?;
                out.push((i as u64, name.to_string()));
            }
            Some(out)
        }
        _ => None,
    };
    let pairs = input.at(3).nums().unwrap_or_default();
    let renumber: RenumMap = pairs.chunks_exact(2).map(|p| (p[0] as u64, p[1] as u64)).collect();
    write_document(&Plan { home: units[0], lists, names, renumber })
}

pub fn call(op: u32, input: &Value) -> R<Value> {
    let bytes = |i: usize| input.at(i).as_bytes().ok_or_else(|| to_typescript("an argument that is not bytes is the TypeScript's to read"));
    match op {
        1462 => {
            let base = bytes(0)?;
            let ours = bytes(1)?;
            let theirs = bytes(2)?;
            let choices = read_choices(input.at(3))?;
            let b = read_units(base)?;
            let o = read_units(ours)?;
            let t = read_units(theirs)?;
            let m = merge_units(&b, &o, &t, &choices)?;
            Ok(merge_value(&m))
        }
        // hashSpans([at, total, lens, spans]): the records in a room (hash_spans_room); one string, 16 hex digits a span
        1469 => {
            let at = input.at(0).as_f64().ok_or_else(|| to_typescript("the room is not a number"))? as usize;
            let total = input.at(1).as_f64().ok_or_else(|| to_typescript("the room's size is not a number"))? as usize;
            let lens = input.at(2).nums().ok_or_else(|| to_typescript("record lengths that are not numbers"))?;
            let spans = input.at(3).nums().ok_or_else(|| to_typescript("spans that are not numbers"))?;
            Ok(Value::Str(hash_spans_room(at, total, &lens, &spans)?))
        }
        // renumberNamesAll([at, total, lens, pairs]): renumbers the records in their room in place; answers null
        1472 => {
            let at = input.at(0).as_f64().ok_or_else(|| to_typescript("the room is not a number"))? as usize;
            let total = input.at(1).as_f64().ok_or_else(|| to_typescript("the room's size is not a number"))? as usize;
            let lens = input.at(2).nums().ok_or_else(|| to_typescript("record lengths that are not numbers"))?;
            let pairs = input.at(3).nums().ok_or_else(|| to_typescript("a renumber map that is not numbers"))?;
            renumber_all_room(at, total, &lens, &pairs)?;
            Ok(Value::Null)
        }
        1475 => write_document_op(input),
        1476 => hold_units(input),
        1477 => drop_units(input),
        1463 => {
            let u = bytes(0)?;
            let keep = read_keep(input.at(1))?;
            Ok(Value::Bytes(keep_only(u, &keep)?))
        }
        _ => Err(format!("no operation {op}")),
    }
}
