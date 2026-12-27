//! The Model reads the writers' gather makes besides objects, viewports and resources (the gather's other Model
//! reads, toward the dxf gather in Rust), on a drawing held in the module, step for step from model.ts: layers(), classes(),
//! lineTypes(), color(), viewportIds() and viewport(). Values, and the order of every key, are the TypeScript's; an
//! error the TypeScript throws (a record too short for a read) is the same message here.
//!
//! What goes through the drawing's object index (Model.index), which has no Rust reader in this slice, is taken from
//! the caller or handed to the TypeScript:
//!   - layers() and classes() give each layer's and class's object count from the index (byLayer, classCounts). The
//!     caller passes them (`counts`, a Map of layer id or class index to count); without them the read is handed over.
//!   - viewport(id) finds its record through the index's record lookup. Here it is the one record with that GUID among
//!     the layers and what objectWalk reaches from them; when there is none, or more than one, the read is handed over
//!     (the index keeps the last of several, which depends on how it was built).
//!
//! Operations (the input is an array, its items the arguments in order; lib.rs sends 1102 to 1109 here):
//!  1102 layers(id, counts?)       -> LayerInfo[]
//!  1103 classes(id, counts?)      -> ClassInfo[]
//!  1104 lineTypes(id)             -> LineType[]
//!  1105 colors(id, indexes)       -> string[]: color(index) of each
//!  1106 viewportIds(id, layerIds) -> string[][]: viewportIds(layerId) of each
//!  1107 viewport(id, ids)         -> (ViewportInfo | null)[]: viewport(id) of each
//!  1108 holdsParts(id)           -> boolean: Model.holdsParts() (held.ts's anyHeld over every record of the drawing, read in
//!                                 place from the held tree; nothing crosses but the answer)
//! 1109 is free.

use std::collections::HashMap;

use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

use crate::attrs::read_class_attrs;
use crate::dview;
use crate::geometry::{viewport_is_plan, viewport_lists, viewport_scale};
use crate::model_doc::{with_doc, Doc};
use crate::model_layers::{fits, layer_kind_at, layer_page_at, page_of, view_of, visibility};
use crate::model_sheet::{viewport_box, viewport_crop, Crop};
use crate::types::Affine;
use crate::model_tree::{layer_texts, object_walk, R};

/// model.ts's LAYER_VIS (i16), LAYER_STORY (u16), LAYER_SCALE (f64), CLASS_VIS (i16); attrs.ts's CLASS_TEXTURE and
/// CLASS_TEXT_STYLE (i32)
const LAYER_VIS: usize = 0xd8;
/// model.ts's LAYER_FLAGS and LAYER_ACTIVE: the bit of the layer Vectorworks was showing when it saved
const LAYER_FLAGS: usize = 0x1f;
const LAYER_ACTIVE: u8 = 0x01;
const LAYER_STORY: usize = 0xf4;
const LAYER_SCALE: usize = 0xf8;
const CLASS_VIS: usize = 0xb6;
const CLASS_TEXTURE: usize = 0x9e;
const CLASS_TEXT_STYLE: usize = 0xb8;
/// the line type record (96): its dash count at +0x61 and its dashes (f64) from +0x62; attrs.ts's MAX_DASHES
const LINE_TYPE: u32 = 96;
const MAX_DASHES: usize = 11;
/// geometry.ts's VIEWPORT
const VIEWPORT: u32 = 122;
/// Rec.nameIndex: u16 at +0x1a
const NAME_INDEX_AT: usize = 0x1a;

fn i16_at(d: &[u8], at: usize) -> R<f64> {
    Ok(dview::u16(d, at)? as i16 as f64)
}

/// The counts the caller gave (a Map), or a hand-over when none were given.
fn counts_of<'v>(v: &'v Value, what: &str) -> R<Vec<(&'v Value, f64)>> {
    match v {
        Value::Map(kv) => Ok(kv.iter().map(|(k, n)| (k, n.as_f64().unwrap_or(0.0))).collect()),
        _ => Err(to_typescript(&format!("the {what}' object counts read the object index, not in Rust yet (no counts given)"))),
    }
}

/// layers(): LayerInfo of every layer, in the drawing's order.
pub(crate) fn layers(doc: &Doc, counts: &Value) -> R<Value> {
    let counts = counts_of(counts, "layers")?;
    let t = &doc.tree;
    let mut out = Vec::with_capacity(doc.layer_recs.len());
    for (i, &l) in doc.layer_recs.iter().enumerate() {
        let d = t.data[l];
        let texts = layer_texts(d);
        let design = d.get(layer_kind_at(d)).copied() != Some(2);
        let id = t.guid(l);
        // a record too short for a field reads it as 0 rather than throwing
        let scale = if fits(d, LAYER_SCALE as f64, 8.0) { dview::f64(d, LAYER_SCALE)? } else { 0.0 };
        let vis = visibility(if fits(d, LAYER_VIS as f64, 2.0) { i16_at(d, LAYER_VIS)? } else { 0.0 });
        let count = counts.iter().find(|(k, _)| k.as_str() == Some(id.as_str())).map(|(_, n)| *n).unwrap_or(0.0);
        let mut o = Obj::new()
            .set("id", id.as_str())
            .set("name", texts.name.clone().unwrap_or_else(|| format!("Layer {}", i + 1)))
            .set("title", texts.title.as_str())
            .set("kind", if design { "design" } else { "sheet" })
            .set("scale", scale)
            .set("visibility", vis)
            .set("objectCount", count);
        if d.get(LAYER_FLAGS).copied().unwrap_or(0) & LAYER_ACTIVE != 0 {
            o = o.set("active", true);
        }
        if design {
            let at = crate::model_layers::layer_elevation_at(d);
            o = o.set("elevation", if fits(d, at as f64, 8.0) { dview::f64(d, at)? } else { 0.0 });
            o = o.set("story", if fits(d, LAYER_STORY as f64, 2.0) { dview::u16(d, LAYER_STORY)? as f64 } else { 0.0 });
        }
        let rest = if design { view_of(d) } else { page_of(d)? };
        for (k, v) in rest.0 {
            o = o.set(k, v);
        }
        if !design {
            o = o.set("canHoldPage", layer_page_at(d) + 16 <= d.len());
        }
        out.push(Value::from(o));
    }
    Ok(Value::Arr(out))
}

/// classes(): ClassInfo of every class record, in the class map's order.
pub(crate) fn classes(doc: &Doc, counts: &Value) -> R<Value> {
    let counts = counts_of(counts, "classes")?;
    let t = &doc.tree;
    let mut out = Vec::with_capacity(doc.class_order.len());
    for &(_, c) in &doc.class_order {
        let d = t.data[c];
        let index = dview::u16(d, NAME_INDEX_AT)? as f64;
        let name = doc.name_of.get(&(index as u32)).cloned().unwrap_or_else(|| format!("#{index}"));
        let vis = visibility(i16_at(d, CLASS_VIS)?);
        let count = counts.iter().find(|(k, _)| k.as_f64() == Some(index)).map(|(_, n)| *n).unwrap_or(0.0);
        let attrs = match read_class_attrs(d)? {
            Some(p) => p.to_value(),
            None => Value::Null,
        };
        let texture = if d.len() >= CLASS_TEXTURE + 4 { (dview::i32(d, CLASS_TEXTURE)? as f64).max(0.0) } else { 0.0 };
        let text_style = if d.len() >= CLASS_TEXT_STYLE + 4 { (dview::i32(d, CLASS_TEXT_STYLE)? as f64).max(0.0) } else { 0.0 };
        out.push(Value::from(
            Obj::new()
                .set("index", index)
                .set("name", name)
                .set("visibility", vis)
                .set("objectCount", count)
                .set("attrs", attrs)
                .set("texture", texture)
                .set("textStyle", text_style),
        ));
    }
    Ok(Value::Arr(out))
}

/// lineTypes(): readLineTypes over every record (type 96, at least 0x62 bytes), in record order.
pub(crate) fn line_types(doc: &Doc) -> R<Value> {
    let t = &doc.tree;
    let mut out = Vec::new();
    for i in 0..t.data.len() {
        let d = t.data[i];
        if t.ty(i) != LINE_TYPE || d.len() < 0x62 {
            continue;
        }
        let n = d[0x61] as usize;
        let mut dashes = Vec::new();
        if (2..=MAX_DASHES).contains(&n) && n % 2 == 0 && 0x62 + 8 * n <= d.len() {
            for k in 0..n {
                dashes.push(dview::f64(d, 0x62 + 8 * k)?);
            }
        }
        let valid = dashes.iter().all(|v| v.is_finite() && *v >= 0.0) && dashes.iter().any(|v| *v > 0.0);
        let index = dview::u16(d, NAME_INDEX_AT)? as u32;
        let name = doc.name_of.get(&index).cloned().unwrap_or_else(|| format!("Line type {index}"));
        out.push(Value::from(
            Obj::new()
                .set("style", -(index as f64))
                .set("name", name)
                .set("dashes", Value::Arr(if valid { dashes.into_iter().map(Value::Num).collect() } else { Vec::new() })),
        ));
    }
    Ok(Value::Arr(out))
}

/// What the writers' gathers (pdf_write/gather.rs, svg_held.rs) read of the drawing's tables and resources: each line
/// type's style and dashes (line_types, as lineTypes lists them), the hatches and gradients (model_resources_list.rs)
/// and the font list. Read once per Doc (DocMemo.tables), as the Model keeps them until its records change: each is a
/// walk over every record, which an export of a big drawing would otherwise pay each time.
pub struct Tables {
    pub line_types: Vec<(f64, Vec<f64>)>,
    pub hatches: Vec<(u32, crate::resources::Hatch)>,
    pub gradients: Vec<(u32, Vec<crate::resources::Stop>)>,
    pub fonts: Vec<String>,
}

/// layers() and classes() with no counts, made once for the Doc (a small drawing's export would otherwise spend most of
/// its time making them again), for the writers' gathers (pdf_write/gather.rs, svg_held.rs).
pub(crate) fn lists(doc: &Doc) -> R<std::rc::Rc<(Vec<Value>, Vec<Value>)>> {
    doc.memo
        .lists
        .get_or_init(|| {
            let layers = match layers(doc, &Value::Map(Vec::new()))? {
                Value::Arr(a) => a,
                _ => return Err("the layers are not a list".to_string()),
            };
            let classes = match classes(doc, &Value::Map(Vec::new()))? {
                Value::Arr(a) => a,
                _ => return Err("the classes are not a list".to_string()),
            };
            Ok(std::rc::Rc::new((layers, classes)))
        })
        .clone()
}

pub(crate) fn tables(doc: &Doc) -> R<std::rc::Rc<Tables>> {
    doc.memo
        .tables
        .get_or_init(|| {
            let line_types = match line_types(doc)? {
                Value::Arr(a) => a.iter().map(|lt| (lt.get("style").as_f64().unwrap_or(f64::NAN), lt.get("dashes").nums().unwrap_or_default())).collect(),
                _ => Vec::new(),
            };
            let (hatches, gradients) = crate::model_resources_list::hatches_and_gradients(doc)?;
            let fonts = crate::pdf_write::gather::font_list(doc)?;
            Ok(std::rc::Rc::new(Tables { line_types, hatches, gradients, fonts }))
        })
        .clone()
}

/// layerRec(id): the first layer record whose GUID is `id`.
fn layer_rec(doc: &Doc, id: &str) -> Option<usize> {
    doc.layer_recs.iter().copied().find(|&l| doc.tree.guid(l) == id)
}

/// viewportIds(layerId): the GUIDs of the viewports objectWalk reaches from the layer.
pub(crate) fn viewport_ids(doc: &Doc, layer: &str) -> Value {
    let Some(sheet) = layer_rec(doc, layer) else { return Value::Arr(Vec::new()) };
    let t = &doc.tree;
    Value::Arr(object_walk(t, sheet).into_iter().filter(|&r| t.ty(r) == VIEWPORT).map(|r| Value::Str(t.guid(r))).collect())
}

/// The 16 bytes at +0x38 that Tree.guid shows as `id`, or None when `id` is not a GUID as it shows them.
fn guid_bytes(id: &str) -> Option<[u8; 16]> {
    let hex: Vec<u8> = id.bytes().filter(|&c| c != b'-').collect();
    let dashes_at = [8usize, 13, 18, 23];
    if id.len() != 36 || hex.len() != 32 || !dashes_at.iter().all(|&k| id.as_bytes()[k] == b'-') {
        return None;
    }
    let digit = |c: u8| match c {
        b'0'..=b'9' => Some(c - b'0'),
        b'a'..=b'f' => Some(c - b'a' + 10),
        _ => None,
    };
    let order = [3usize, 2, 1, 0, 5, 4, 7, 6, 8, 9, 10, 11, 12, 13, 14, 15];
    let mut out = [0u8; 16];
    for (i, &k) in order.iter().enumerate() {
        out[k] = digit(hex[2 * i])? * 16 + digit(hex[2 * i + 1])?;
    }
    Some(out)
}

pub(crate) fn guid_at(d: &[u8]) -> [u8; 16] {
    let mut out = [0u8; 16];
    for (k, b) in out.iter_mut().enumerate() {
        *b = d.get(0x38 + k).copied().unwrap_or(0);
    }
    out
}

/// The records the index can look an id up among: the layers, and what objectWalk reaches from each, by GUID bytes
/// (kept with the Doc).
pub(crate) fn lookup<'d>(doc: &'d Doc) -> &'d HashMap<[u8; 16], Vec<usize>> {
    doc.memo.guids.get_or_init(|| guid_map(doc))
}

fn guid_map(doc: &Doc) -> HashMap<[u8; 16], Vec<usize>> {
    let t = &doc.tree;
    let mut out: HashMap<[u8; 16], Vec<usize>> = HashMap::new();
    for &l in &doc.layer_recs {
        // objectWalk gives the layer first, then its objects
        for r in object_walk(t, l) {
            out.entry(guid_at(t.data[r])).or_default().push(r);
        }
    }
    out
}

/// viewport(id): a viewport's settings, or null when `id` is not a viewport (or one whose scale or box can't be read).
pub(crate) fn viewport(doc: &Doc, found: &HashMap<[u8; 16], Vec<usize>>, id: &str) -> R<Value> {
    let Some(key) = guid_bytes(id) else { return Ok(Value::Null) };
    let r = match found.get(&key).map(|v| v.as_slice()) {
        Some([r]) => *r,
        _ => return Err(to_typescript("a viewport's record is found through the object index, not in Rust yet (no single record has its id)")),
    };
    let t = &doc.tree;
    let d = t.data[r];
    if t.ty(r) != VIEWPORT {
        return Ok(Value::Null);
    }
    let Some(scale) = viewport_scale(d)? else { return Ok(Value::Null) };
    let Some(bx) = viewport_box(d)? else { return Ok(Value::Null) };
    let lists = viewport_lists(d)?;
    // new Map(lists.layers.map(...)): a name listed twice takes its last visibility
    let mut listed: Vec<(u32, &'static str)> = Vec::new();
    if let Some((ls, _)) = &lists {
        for &(n, v) in ls {
            let v = visibility(v);
            match listed.iter_mut().find(|(k, _)| *k == n as u32) {
                Some(slot) => slot.1 = v,
                None => listed.push((n as u32, v)),
            }
        }
    }
    // its crop on the sheet: the crop object's outline (sheet points), null when it has none
    let crop = match viewport_crop(t, r, &Affine { a: 1.0 / scale, b: 0.0, c: 0.0, d: 1.0 / scale, e: 0.0, f: 0.0 }, &bx)? {
        Crop::Outline { outline, .. } => Value::Arr(outline.into_iter().map(|p| p.to_value()).collect()),
        Crop::Box(_) => Value::Null,
    };
    let name_index = dview::u16(d, NAME_INDEX_AT)? as u32;
    let mut layers = Vec::new();
    for (i, &l) in doc.layer_recs.iter().enumerate() {
        let ld = t.data[l];
        if ld.get(layer_kind_at(ld)).copied() == Some(2) {
            continue;
        }
        let name = dview::u16(ld, NAME_INDEX_AT)? as u32;
        layers.push(Value::from(
            Obj::new()
                .set("id", t.guid(l))
                .set("name", layer_texts(ld).name.unwrap_or_else(|| format!("Layer {}", i + 1)))
                .set("visibility", listed.iter().find(|(k, _)| *k == name).map(|(_, v)| *v).unwrap_or("hidden")),
        ));
    }
    let classes = match &lists {
        Some((_, cs)) => cs.iter().map(|&(n, v)| Value::from(Obj::new().set("index", n).set("visibility", visibility(v)))).collect(),
        None => Vec::new(),
    };
    Ok(Value::from(
        Obj::new()
            .set("id", id)
            .set("name", doc.name_of.get(&name_index).cloned().unwrap_or_default())
            .set("plan", viewport_is_plan(d)?)
            .set("scale", scale)
            .set("box", bx.to_value())
            .set("crop", crop)
            .set("layers", Value::Arr(layers))
            .set("classes", Value::Arr(classes)),
    ))
}

fn strs_of(v: &Value) -> Vec<String> {
    v.as_arr().unwrap_or(&[]).iter().map(|x| x.as_str().unwrap_or("").to_string()).collect()
}

fn id_of(v: &Value) -> R<f64> {
    match v {
        Value::Num(n) => Ok(*n),
        _ => Err(to_typescript("the id of a held drawing is not a number")),
    }
}

/// The module's operations 1102 to 1109.
pub fn call(op: u32, input: &Value) -> R<Value> {
    let id = id_of(input.at(0))?;
    match op {
        1102 => with_doc(id, |doc| layers(doc, input.at(1))),
        1103 => with_doc(id, |doc| classes(doc, input.at(1))),
        1104 => with_doc(id, line_types),
        1105 => {
            let indexes = input.at(1).nums().unwrap_or_default();
            with_doc(id, |doc| Ok(Value::Arr(indexes.iter().map(|&k| Value::Str(doc.color(k))).collect())))
        }
        1106 => {
            let ids = strs_of(input.at(1));
            with_doc(id, |doc| Ok(Value::Arr(ids.iter().map(|l| viewport_ids(doc, l)).collect())))
        }
        1108 => with_doc(id, |doc| Ok(Value::Bool(crate::held::any_held(&doc.tree.data)?))),
        1107 => {
            let ids = strs_of(input.at(1));
            with_doc(id, |doc| {
                let found = lookup(doc);
                let mut out = Vec::with_capacity(ids.len());
                for v in &ids {
                    out.push(viewport(doc, found, v)?);
                }
                Ok(Value::Arr(out))
            })
        }
        _ => Err(format!("no operation {op}")),
    }
}
