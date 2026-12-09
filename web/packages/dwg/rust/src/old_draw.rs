//! dwgOld.ts's parseDwgOld: a pre-R13 file's parts drawn by dxf's walk (rodeo_dxf::walk::drawing_of), as the TypeScript
//! draws them with no xrefs, no images and insunits 0, then the counts and the release, space and unreadable keys it
//! spreads on. Also the parts as the TypeScript's readOldDwg gives them (parts_value, for the probes).
//!
//! The walk keys a block by its name in upper case, where the TypeScript keys it `*OLD${i}` and reads the name off the
//! block for an attribute's label. So an INSERT or DIMENSION naming `*OLD${i}` is named by block i's name here, which
//! gives the same block and the same label. That holds when every name is its own key: a name with a space at either end,
//! an empty name, two names alike in upper case, or one that starts `*OLD` is handed to the TypeScript (to_typescript).

use std::collections::HashSet;

use rodeo_dxf::blocks::Block as DBlock;
use rodeo_dxf::ordered::Ordered;
use rodeo_dxf::read::Entry;
use rodeo_dxf::source::{PaperSource, Source};
use rodeo_dxf::walk::drawing_of;
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Key, Obj, Value};

use crate::assemble::put;
use crate::old::{old_block_key, read_old_dwg, release_name, OldParts, R};

/// The block names the walk can key by name (see the module's comment), or the reason to hand the file to the TypeScript.
fn check_names(names: &[String]) -> R<()> {
    let mut seen: HashSet<String> = HashSet::new();
    for n in names {
        let up = n.to_uppercase();
        if js::trim(n) != n.as_str() || up.starts_with("*OLD") || !seen.insert(up) {
            return Err(to_typescript("a pre-R13 block name the walk cannot key by name"));
        }
    }
    Ok(())
}

/// The block index an `*OLD${i}` key names (canonical digits only), or None.
fn old_index(value: &str) -> Option<usize> {
    let digits = value.strip_prefix("*OLD")?;
    let n: usize = digits.parse().ok()?;
    if old_block_key(n) == value {
        Some(n)
    } else {
        None
    }
}

/// Names an INSERT's or DIMENSION's block reference by the block's name, where it refers to a block the file has.
fn name_refs(e: &mut Entry, names: &[String]) {
    if e.kind != "INSERT" && e.kind != "DIMENSION" {
        return;
    }
    for p in e.pairs.iter_mut() {
        if p.code == 2.0 {
            if let Some(n) = old_index(&p.value) {
                if let Some(name) = names.get(n) {
                    p.value = name.clone();
                }
            }
        }
    }
}

/// `{...o, key: val}` on an object's key list: the key set in place, or added last.
fn set_key(list: &mut Vec<(Key, Value)>, key: &str, val: Value) {
    match list.iter_mut().find(|(k, _)| k.as_str() == key) {
        Some(slot) => slot.1 = val,
        None => list.push((Key::from(key.to_string()), val)),
    }
}

/// `counts[key] = (counts[key] ?? 0) + n` on an object's key list.
fn add_count(list: &mut Vec<(Key, Value)>, key: &str, n: f64) {
    match list.iter_mut().find(|(k, _)| k.as_str() == key) {
        Some(slot) => slot.1 = Value::Num(slot.1.as_f64().unwrap_or(f64::NAN) + n),
        None => list.push((Key::from(key.to_string()), Value::Num(n))),
    }
}

fn obj_items(v: &Value) -> Vec<(Key, Value)> {
    match v {
        Value::Obj(list) => list.clone(),
        _ => Vec::new(),
    }
}

/// A count object: its keys in the order they were counted.
fn counts_value(c: &Ordered<f64>) -> Value {
    Value::Obj(c.iter().map(|(k, v)| (Key::from(k.clone()), Value::Num(*v))).collect())
}

/// Each block as the walk keys it: its upper-case name, its base point and its entities, with the references renamed.
fn walk_blocks(parts: &mut OldParts, names: &[String]) -> Ordered<DBlock> {
    let mut blocks: Ordered<DBlock> = Ordered::default();
    for b in parts.blocks.iter_mut() {
        let mut entries = std::mem::take(&mut b.entries);
        for e in entries.iter_mut() {
            name_refs(e, names);
        }
        blocks.set(b.name.to_uppercase(), DBlock { base: b.base, base_z: 0.0, entries });
    }
    blocks
}

/// parseDwgOld: a pre-R13 drawing of `code`, as a DwgDrawing's object. Err where the TypeScript throws or hands over.
pub fn parse_dwg_old(bytes: &[u8], code: &str) -> R<Value> {
    let mut parts = read_old_dwg(bytes, code)?;
    let names = parts.block_names.clone();
    check_names(&names)?;
    let blocks = walk_blocks(&mut parts, &names);
    let sheet = parts.paper.iter().filter(|e| e.kind != "VIEWPORT" && e.kind != "VERTEX" && e.kind != "ATTRIB").count();
    let mut model = std::mem::take(&mut parts.model);
    for e in model.iter_mut() {
        name_refs(e, &names);
    }
    let images: Ordered<Vec<u8>> = Ordered::default();
    let mut src = Source {
        entities: model,
        blocks,
        tables: parts.tables,
        insunits: 0.0,
        xrefs: Vec::new(),
        groups: Vec::new(),
        sun: Vec::new(),
        paper: PaperSource { sheets: Vec::new(), empty: 0, orphans: 0 },
        materials: Ordered::default(),
    };
    let mut drawing = drawing_of(&src, &images)?;
    let mut space = "model";
    let model_empty = drawing.get("entities").as_arr().map_or(true, |a| a.is_empty());
    if model_empty && sheet > 0 {
        let mut paper = std::mem::take(&mut parts.paper);
        for e in paper.iter_mut() {
            name_refs(e, &names);
        }
        src.entities = paper;
        drawing = drawing_of(&src, &images)?;
        space = "paper";
    } else if sheet > 0 {
        let mut skipped = obj_items(drawing.get("skipped"));
        set_key(&mut skipped, "PAPER SPACE", Value::Num(sheet as f64));
        put(&mut drawing, "skipped", Value::Obj(skipped));
    }
    let mut skipped = obj_items(drawing.get("skipped"));
    for (k, n) in parts.skipped.iter() {
        add_count(&mut skipped, k, *n);
    }
    for (k, n) in parts.unreadable.iter() {
        add_count(&mut skipped, k, *n);
    }
    put(&mut drawing, "skipped", Value::Obj(skipped));
    put(&mut drawing, "release", Value::Str(release_name(code).unwrap_or(code).to_string()));
    put(&mut drawing, "space", Value::Str(space.to_string()));
    put(&mut drawing, "unreadable", counts_value(&parts.unreadable));
    Ok(drawing)
}

/// An entity as the TypeScript's Entry: its type and its pairs' codes and values.
fn entry_value(e: &Entry) -> Value {
    let pairs: Vec<Value> = e.pairs.iter().map(|p| Obj::new().set("code", p.code).set("value", p.value.as_str()).into()).collect();
    Obj::new().set("type", e.kind.as_str()).set("pairs", Value::Arr(pairs)).into()
}

fn point_value(p: (f64, f64)) -> Value {
    Obj::new().set("x", p.0).set("y", p.1).into()
}

/// readOldDwg's parts as the TypeScript's OldParts (Maps for blocks and tables, in their order).
pub fn parts_value(p: &OldParts) -> Value {
    let entries = |es: &[Entry]| Value::Arr(es.iter().map(entry_value).collect());
    let layers = Value::Map(
        p.tables
            .layers
            .iter()
            .map(|(k, l)| {
                let o: Value = Obj::new().set("color", l.color).set("index", l.index.unwrap_or(0.0)).set("lineType", l.line_type.as_str()).set("weight", l.weight).set("shown", l.shown).into();
                (Value::Str(k.clone()), o)
            })
            .collect(),
    );
    let line_types = Value::Map(
        p.tables
            .line_types
            .iter()
            .map(|(k, l)| (Value::Str(k.clone()), Obj::new().set("name", l.name.as_str()).set("dashes", Value::Nums(l.dashes.clone())).into()))
            .collect(),
    );
    let styles = Value::Map(
        p.tables
            .styles
            .iter()
            .map(|(k, s)| {
                let o: Value = Obj::new().set("font", s.font.as_str()).set("widthFactor", s.width_factor).set("oblique", s.oblique).set("height", s.height).into();
                (Value::Str(k.clone()), o)
            })
            .collect(),
    );
    let tables = Obj::new().set("layers", layers).set("lineTypes", line_types).set("styles", styles).set("ltscale", p.tables.ltscale);
    let blocks = Value::Map(
        p.blocks
            .iter()
            .enumerate()
            .map(|(i, b)| {
                let o: Value = Obj::new().set("name", b.name.as_str()).set("base", point_value(b.base)).set("baseZ", 0.0).set("entries", entries(&b.entries)).into();
                (Value::Str(old_block_key(i)), o)
            })
            .collect(),
    );
    Obj::new()
        .set("blockNames", Value::from(p.block_names.clone()))
        .set("model", entries(&p.model))
        .set("paper", entries(&p.paper))
        .set("blocks", blocks)
        .set("tables", tables)
        .set("skipped", counts_value(&p.skipped))
        .set("unreadable", counts_value(&p.unreadable))
        .into()
}
