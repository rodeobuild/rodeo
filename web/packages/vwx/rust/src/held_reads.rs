//! model.ts's textureUses, stories and symbolDefs on a drawing held in the module (the first build of each list, or a
//! count, read from the held copy's records and nothing crossing but the answer). Values, and the order of every key, are
//! the TypeScript's.
//!
//! Operations (the input is an array, its items the arguments in order; lib.rs sends 1124 to 1127 here):
//!  1124 textureUses(id, index)  -> { objects, classes }: the texture settings records (texmap's isTextureDict) whose parts
//!                                  name the texture `index`, and the class records whose texture field is `index`
//!  1125 stories(id)             -> StoryInfo[]: every story record's readStory with its name and layers, the top one first
//!                                  (sorted by elevation with the TypeScript's comparator, through js::sort_by)
//!  1126 symbolDefs(id)          -> SymbolInfo[] sorted as localeCompare sorts printable ASCII names (folder, then name;
//!                                  the collation table of model_resources_list). The caller checks the names are ASCII.
//!  1127 symbolDefs(id)          -> SymbolInfo[] in the symbol map's order, unsorted: for a name table with other characters,
//!                                  which the TypeScript sorts with localeCompare itself.

use rodeo_format::{js, Obj, Value};

use crate::dview;
use crate::model_doc::{with_doc, Doc};
use crate::model_index::symbol_drawables;
use crate::model_layers::{fits, layer_kind_at};
use crate::model_plan::union_shape_box;
use crate::model_resources_list::collate;
use crate::stories;
use crate::texmap;
use crate::types::{BBox, Shape};

type R<T> = Result<T, String>;

/// Rec.nameIndex (u16 at +0x1a) and Rec.type (+0x19) of the records read here.
const NAME_INDEX_AT: usize = 0x1a;
/// AUX (76): the type of a story record and of a texture settings record.
const STORY_TYPE: u32 = 76;
/// The story tag "YRTS" at +0x50 (stories.ts's TAG_AT and STORY_TAG).
const STORY_TAG_AT: usize = 0x50;
/// LAYER_STORY (u16 at +0xf4) and LAYER_KIND, the layer records' fields (model_gather.rs, model_layers.rs).
const LAYER_STORY: usize = 0xf4;
/// The class record's texture field (i32 at +0x9e, attrs.ts's CLASS_TEXTURE).
const CLASS_TEXTURE: usize = 0x9e;
/// FOLDER (92): the record type of a folder (model.ts's FOLDER).
const FOLDER: u32 = 92;

fn held_id(input: &Value) -> R<f64> {
    input.at(0).as_f64().ok_or_else(|| "the held id is not a number".to_string())
}

pub fn call(op: u32, input: &Value) -> R<Value> {
    let id = held_id(input)?;
    match op {
        1124 => {
            let index = input.at(1).as_f64().ok_or("the texture index is not a number")?;
            with_doc(id, |doc| texture_uses(doc, index))
        }
        1125 => with_doc(id, stories),
        1126 => with_doc(id, |doc| symbol_defs(doc, true)),
        1127 => with_doc(id, |doc| symbol_defs(doc, false)),
        _ => Err(format!("no operation {op}")),
    }
}

/// textureUses(index): the texture settings records whose parts name `index`, and the class records whose texture is it.
fn texture_uses(doc: &Doc, index: f64) -> R<Value> {
    let t = &doc.tree;
    let mut objects = 0.0;
    for i in 0..t.data.len() {
        let d = t.data[i];
        if !texmap::is_texture_dict(t.ty(i), d) {
            continue;
        }
        let owner = match t.parent_of(i) {
            Some(p) => t.ty(p),
            None => u32::MAX,
        };
        if texmap::read_texture_parts(d, owner)?.iter().any(|p| p.get("texture").and_then(|v| v.as_f64()) == Some(index)) {
            objects += 1.0;
        }
    }
    let mut classes = 0.0;
    for &c in doc.class_of.values() {
        let d = t.data[c];
        if d.len() >= CLASS_TEXTURE + 4 && dview::i32(d, CLASS_TEXTURE)? as f64 == index {
            classes += 1.0;
        }
    }
    Ok(Obj::new().set("objects", objects).set("classes", classes).into())
}

/// stories(): model.ts's stories() before its copies: each story record's readStory, its name, its layers (design layers
/// on it, in layer order) and the list sorted by elevation, the top one first.
fn stories(doc: &Doc) -> R<Value> {
    let t = &doc.tree;
    let mut out: Vec<(f64, Obj)> = Vec::new();
    for i in 0..t.data.len() {
        let d = t.data[i];
        if t.ty(i) != STORY_TYPE || d.len() < STORY_TAG_AT + 4 || &d[STORY_TAG_AT..STORY_TAG_AT + 4] != b"YRTS" {
            continue;
        }
        let story = stories::read_story(d)?;
        if matches!(story, Value::Null) {
            continue;
        }
        let name_index = dview::u16(d, NAME_INDEX_AT)? as u32;
        let Some(name) = doc.name_of.get(&name_index) else { continue };
        let layers: Vec<Value> = doc
            .layer_recs
            .iter()
            .filter(|&&l| {
                let ld = t.data[l];
                ld.get(layer_kind_at(ld)).copied() != Some(2) && (if fits(ld, LAYER_STORY as f64, 2.0) { dview::u16(ld, LAYER_STORY).unwrap_or(0) as u32 } else { 0 }) == name_index
            })
            .map(|&l| Value::Str(t.guid(l)))
            .collect();
        let elevation = story.get("elevation").as_f64().unwrap_or(f64::NAN);
        let obj = Obj::new()
            .set("index", name_index as f64)
            .set("name", name.as_str())
            .set("suffix", story.get("suffix").clone())
            .set("elevation", elevation)
            .set("levels", story.get("levels").clone())
            .set("layers", Value::Arr(layers));
        out.push((elevation, obj));
    }
    // the top story first, as Vectorworks lists them: b.elevation - a.elevation, through V8's sort
    js::sort_by(&mut out, |a, b| b.0 - a.0);
    Ok(Value::Arr(out.into_iter().map(|(_, o)| Value::from(o)).collect()))
}

/// symbolDefs(): every symbol definition's index, name, folder, folders and bbox (symbolDrawables' union), in the map's
/// order, or sorted by folder then name as localeCompare sorts ASCII.
fn symbol_defs(doc: &Doc, sorted: bool) -> R<Value> {
    let t = &doc.tree;
    let name_at = |i: usize| -> String { doc.name_of.get(&(dview::u16(t.data[i], NAME_INDEX_AT).unwrap_or(0) as u32)).cloned().unwrap_or_default() };
    let mut rows: Vec<(String, String, Obj)> = Vec::with_capacity(doc.symbol_order.len());
    for &(index, r) in &doc.symbol_order {
        let mut bbox: Option<BBox> = None;
        for d in symbol_drawables(doc, r, crate::encode::IDENTITY, 0)? {
            bbox = union_shape_box(bbox, &Shape::from_value(&d.shape))?;
        }
        let parent = t.parent_of(r);
        let folder = match parent {
            Some(p) if t.ty(p) == FOLDER => name_at(p),
            _ => String::new(),
        };
        let mut folders: Vec<Value> = Vec::new();
        let mut p = parent;
        while let Some(q) = p {
            if t.ty(q) != FOLDER {
                break;
            }
            folders.insert(0, Value::Str(name_at(q)));
            p = t.parent_of(q);
        }
        let name = match doc.name_of.get(&index) {
            Some(n) => n.clone(),
            None => format!("Symbol {index}"),
        };
        let obj = Obj::new()
            .set("index", index as f64)
            .set("name", name.as_str())
            .set("folder", folder.as_str())
            .set("folders", Value::Arr(folders))
            .set("bbox", bbox.map(|b| b.to_value()).unwrap_or(Value::Null));
        rows.push((folder, name, obj));
    }
    if sorted {
        rows.sort_by(|a, b| collate(&a.0, &b.0).then_with(|| collate(&a.1, &b.1)));
    }
    Ok(Value::Arr(rows.into_iter().map(|(_, _, o)| Value::from(o)).collect()))
}
