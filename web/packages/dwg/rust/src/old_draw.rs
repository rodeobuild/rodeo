//! dwgOld.ts's parseDwgOld: a pre-R13 file's parts drawn by dxf's walk (rodeo_dxf::walk::drawing_of), as the TypeScript
//! draws them with no xrefs, no images and insunits 0, then the counts and the release, space and unreadable keys it
//! spreads on. Also the parts as the TypeScript's readOldDwg gives them (parts_value, for the probes).
//!
//! Each block is keyed `*OLD${i}` as dwgOld.ts keys it, and an INSERT or DIMENSION names that key; the block keeps its
//! own name, which an attribute's label is taken from (read.ts's `block?.name`). Nothing is renamed or handed over.

use rodeo_dxf::blocks::Block as DBlock;
use rodeo_dxf::ordered::Ordered;
use rodeo_dxf::read::Entry;
use rodeo_dxf::source::{PaperSource, Source};
use rodeo_dxf::walk::{drawing_flat, drawing_of, Sources};
use rodeo_format::{Key, Obj, Value};

use crate::assemble::put;
use crate::old::{old_block_key, read_old_dwg, release_name, OldParts, R};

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

/// Each block as the walk keys it: under `*OLD${i}`, its own name, its base point and its entities.
fn walk_blocks(parts: &mut OldParts) -> Ordered<DBlock> {
    let mut blocks: Ordered<DBlock> = Ordered::default();
    for (i, b) in parts.blocks.iter_mut().enumerate() {
        let entries = std::mem::take(&mut b.entries);
        blocks.set(old_block_key(i), DBlock { base: b.base, base_z: 0.0, entries, name: Some(b.name.clone()) });
    }
    blocks
}

/// dwgSource of a pre-R13 file: its model space, blocks (keyed as parseDwgOld keys them) and tables, insunits 0 and no
/// xrefs, as an xref's file is read.
pub fn old_source(bytes: &[u8], code: &str) -> R<Source> {
    let mut parts = read_old_dwg(bytes, code)?;
    let blocks = walk_blocks(&mut parts);
    Ok(Source {
        entities: std::mem::take(&mut parts.model),
        blocks,
        tables: parts.tables,
        insunits: 0.0,
        xrefs: Vec::new(),
        groups: Vec::new(),
        sun: Vec::new(),
        paper: PaperSource { sheets: Vec::new(), empty: 0, orphans: 0 },
        materials: Ordered::default(),
    })
}

/// parseDwgOld: a pre-R13 drawing of `code`, as a DwgDrawing's object. Err where the TypeScript throws or hands over.
pub fn parse_dwg_old(bytes: &[u8], code: &str) -> R<Value> {
    parse_dwg_old_as(bytes, code, false)
}

/// parse_dwg_old, with the entities as dxf's flat arrays when `flat` (operation 3).
pub fn parse_dwg_old_as(bytes: &[u8], code: &str, flat: bool) -> R<Value> {
    let draw = |s: &Source, images: &Ordered<Vec<u8>>| if flat { drawing_flat(s, &Sources::default(), images) } else { drawing_of(s, images) };
    let mut parts = read_old_dwg(bytes, code)?;
    let blocks = walk_blocks(&mut parts);
    let sheet = parts.paper.iter().filter(|e| e.kind != "VIEWPORT" && e.kind != "VERTEX" && e.kind != "ATTRIB").count();
    let model = std::mem::take(&mut parts.model);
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
    let mut drawing = draw(&src, &images)?;
    let mut space = "model";
    let model_empty = crate::assemble::entities_empty(&drawing);
    if model_empty && sheet > 0 {
        let paper = std::mem::take(&mut parts.paper);
        src.entities = paper;
        drawing = draw(&src, &images)?;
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
    let pairs: Vec<Value> = e.pairs.iter().map(|p| Obj::new().set("code", p.code).set("value", &*p.value.text()).into()).collect();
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
