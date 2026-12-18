//! model.ts's textureUses, stories and symbolDefs on a drawing held in the module (the first build of each list, or a
//! count, read from the held copy's records and nothing crossing but the answer). Values, and the order of every key, are
//! the TypeScript's. What a Doc works out once (the texture counts, the symbol rows) is kept in its DocMemo, which lasts as
//! long as the Doc does: an edit makes a new one.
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
//!  1128 lights3d(id, names)     -> Light3D[]: the drawing's plain lights in design-layer order (held_lights.rs), or handed
//!                                  to the TypeScript when a plug-in light `names` registers or a lighting device holds a light.
//!  1129 worksheetRows(id, nameIndex, units, at)  -> string[][]: the worksheet's grid (readWorksheet) as its rows of texts, every
//!                                  row as wide as the grid; null when there is no such worksheet or a cell lies left of
//!                                  column 0 (the TypeScript sets such a cell as an array property), for the TypeScript
//!  1130 worksheetContents(id, nameIndex, units, at) -> WorksheetContents (readWorksheetContents), or null. `at` is the
//!                                  worksheet record's index in the records (Rec.index), used when that record is a
//!                                  worksheet of that name; else (or -1) the worksheet is found by name over every record
//!  1132 worksheetContentsFlat(id, nameIndex, units, at) -> 1130's answer flat (worksheet.rs's read_worksheet_contents_flat),
//!                                  decoded by model.ts's contentsOfFlat into the same WorksheetContents
//!  1133 worksheetGridFlat(id, nameIndex, units, at) -> the worksheet's grid (readWorksheet) flat (worksheet.rs's
//!                                  read_worksheet_flat), decoded by model.ts's gridOfFlat into the same WorksheetGrid; null as 1129
//!                                  for no such worksheet
//!  1135 symbolShapes(id, index) -> Shape[]: the drawables of the definition `index` (the last of that name index, as the
//!                                  symbol map keeps it) at the identity, nested instances expanded (model_index.rs's
//!                                  symbol_drawables); [] for no such definition
//!  1131 cameraRecs(id)          -> Uint32Array: the indexes, in record order, of the plug-in objects whose plug-in is
//!                                  CAMERA_PLUGIN (model.ts's cameras walk: pluginName through the Doc's record formats)

use std::collections::HashMap;
use std::rc::Rc;

use rodeo_format::wasm::to_typescript;
use rodeo_format::{js, Obj, Value};

use crate::dview;
use crate::held_lights;
use crate::model_doc::{with_doc, Doc};
use crate::model_index::{rec_in, rec_shallow, symbol_drawables, worksheet_of_name};
use crate::worksheet::{read_worksheet_contents, read_worksheet_contents_flat, WORKSHEET};
use crate::model_layers::{fits, layer_kind_at};
use crate::model_plan::union_shape_box;
use crate::model_resources_list::collate;
use crate::stories;
use crate::texmap;
use crate::types::{BBox, Shape};

type R<T> = Result<T, String>;

/// Rec.nameIndex (u16 at +0x1a): the name index of the story, symbol and folder records read here.
const NAME_INDEX_AT: usize = 0x1a;
/// AUX (76): the type of a story record.
const STORY_TYPE: u32 = 76;
/// The story tag "YRTS" at +0x50 (stories.ts's TAG_AT and STORY_TAG).
const STORY_TAG_AT: usize = 0x50;
/// LAYER_STORY (u16 at +0xf4), the design layers' story field (model_gather.rs).
const LAYER_STORY: usize = 0xf4;
/// The class record's texture field (i32 at +0x9e, attrs.ts's CLASS_TEXTURE).
const CLASS_TEXTURE: usize = 0x9e;
/// FOLDER (92): the record type of a folder (model.ts's FOLDER).
const FOLDER: u32 = 92;

/// A symbol definition's row as symbolDefs gives it, with the keys it sorts by.
pub struct SymbolRow {
    pub folder: String,
    pub name: String,
    pub value: Value,
}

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
        1135 => {
            let index = input.at(1).as_f64().ok_or("the symbol index is not a number")?;
            with_doc(id, |doc| symbol_shapes(doc, index))
        }
        1128 => {
            let names: Vec<String> = match input.at(1) {
                Value::Arr(a) => a.iter().filter_map(|v| v.as_str().map(|s| s.to_string())).collect(),
                _ => Vec::new(),
            };
            with_doc(id, |doc| lights3d(doc, &names))
        }
        1131 => with_doc(id, camera_recs),
        1129 | 1130 | 1132 | 1133 => {
            let name = input.at(1).as_f64().ok_or("the worksheet's name index is not a number")?;
            let units = input.at(2).as_str().unwrap_or("");
            let at = input.at(3).as_f64().unwrap_or(-1.0);
            with_doc(id, |doc| worksheet_read(doc, op, name, units, at))
        }
        _ => Err(format!("no operation {op}")),
    }
}

/// model.ts's CAMERA_PLUGIN: the plug-in a RenderWorks camera is.
const CAMERA_PLUGIN: &str = "RenderWorks Camera";

/// The records whose pluginName is CAMERA_PLUGIN, by index in record order.
fn camera_recs(doc: &Doc<'_, '_>) -> R<Value> {
    let mut out = Vec::new();
    for i in 0..doc.tree.data.len() {
        if doc.tree.ty(i) == PLUGIN && doc.plugin_name(i)?.as_deref() == Some(CAMERA_PLUGIN) {
            out.push(i as u32);
        }
    }
    Ok(Value::U32s(out))
}

/// worksheetRows (op 1129), worksheetContents (1130) or its flat answer (1132) of the worksheet named by name index `name` (model.ts's worksheets map: the
/// last worksheet record under a name), read from the held records with the drawing's name table.
fn worksheet_read(doc: &Doc<'_, '_>, op: u32, name: f64, units: &str, at: f64) -> R<Value> {
    if !(name >= 0.0 && name <= u32::MAX as f64 && name.fract() == 0.0) {
        return Ok(Value::Null);
    }
    let t = &doc.tree;
    let named = |i: usize| t.ty(i) == WORKSHEET && t.data[i].len() >= NAME_INDEX_AT + 2 && u16::from_le_bytes([t.data[i][NAME_INDEX_AT], t.data[i][NAME_INDEX_AT + 1]]) as f64 == name;
    let given = (at >= 0.0 && at.fract() == 0.0 && (at as usize) < t.data.len() && named(at as usize)).then_some(at as usize);
    let Some(sheet) = (match given {
        Some(i) => Some(i),
        None => worksheet_of_name(doc, name as u32)?,
    }) else {
        return Ok(Value::Null);
    };
    // the reader looks up only the worksheet's own name (worksheet.rs's name_of): the drawing's name for that index, if any
    let key = name as u32;
    if op == 1132 {
        // the contents reader reads the record's type, data and name only, so its children are not copied
        let rec = rec_shallow(t, sheet);
        let sheet_name = doc.name_of.get(&key).map_or("", String::as_str);
        return read_worksheet_contents_flat(&rec, key, sheet_name, units);
    }
    if op == 1133 {
        // readWorksheet reads the record's database blocks (its children) too
        let rec = rec_in(t, sheet);
        let sheet_name = doc.name_of.get(&key).map_or("", String::as_str);
        return crate::worksheet::read_worksheet_flat(&rec, key, sheet_name, units);
    }
    let names = Value::Map(match doc.name_of.get(&key) {
        Some(n) => vec![(Value::Num(name), Value::Str(n.clone()))],
        None => Vec::new(),
    });
    let names = &names;
    if op == 1130 {
        let rec = rec_shallow(t, sheet);
        return Ok(read_worksheet_contents(&rec, names, units)?.unwrap_or(Value::Null));
    }
    // 1129: read_worksheet_flat's walk, its cells set into the rows (worksheet.rs's worksheet_rows)
    let rec = rec_in(t, sheet);
    Ok(match crate::worksheet::worksheet_rows(&rec, units)? {
        Some(Some(rows)) => Value::Arr(rows.into_iter().map(|r| Value::Arr(r.into_iter().map(Value::Str).collect())).collect()),
        _ => Value::Null,
    })
}

/// The plug-in record type (86): a plug-in object, which may be a light or a lighting device.
const PLUGIN: u32 = 86;

/// lights3d(): the drawing's lights through its design layers (held_lights.rs). A plug-in light the editor registers
/// (`names`, lightingDevice's pluginLightNames) and a lighting device that holds a light are read by the editor's own
/// readers, so a drawing with one is handed to the TypeScript (the same gate as the held DXF export, dxf_held.rs).
fn lights3d(doc: &Doc, names: &[String]) -> R<Value> {
    for i in 0..doc.tree.data.len() {
        if doc.tree.ty(i) == PLUGIN && crate::dxf_held::plugin_reason_of(doc, i, names)?.is_some() {
            return Err(to_typescript("a plug-in light or a lighting device with a light: lights3d reads it in TypeScript"));
        }
    }
    Ok(Value::Arr(crate::held_lights::lights_of(doc)?))
}

/// The key a texture index is kept under: -0 is 0 (`===`), and NaN matches nothing (it is never kept).
fn key(v: f64) -> Option<u64> {
    if v.is_nan() {
        None
    } else if v == 0.0 {
        Some(0)
    } else {
        Some(v.to_bits())
    }
}

/// The counts of every texture index: the texture dictionaries whose parts name it (each dictionary counted once), and
/// the classes whose texture field is it. Made once per Doc.
fn texture_counts(doc: &Doc) -> R<HashMap<u64, (f64, f64)>> {
    let t = &doc.tree;
    let mut out: HashMap<u64, (f64, f64)> = HashMap::new();
    for i in 0..t.data.len() {
        let d = t.data[i];
        if !texmap::is_texture_dict(t.ty(i), d) {
            continue;
        }
        let mut seen: Vec<u64> = Vec::new();
        for v in texmap::part_textures(d)? {
            if let Some(k) = key(v) {
                if !seen.contains(&k) {
                    seen.push(k);
                    out.entry(k).or_insert((0.0, 0.0)).0 += 1.0;
                }
            }
        }
    }
    for &c in doc.class_of.values() {
        let d = t.data[c];
        if d.len() >= CLASS_TEXTURE + 4 {
            if let Some(k) = key(dview::i32(d, CLASS_TEXTURE)? as f64) {
                out.entry(k).or_insert((0.0, 0.0)).1 += 1.0;
            }
        }
    }
    Ok(out)
}

/// textureUses(index): the texture settings records whose parts name `index`, and the class records whose texture is it.
fn texture_uses(doc: &Doc, index: f64) -> R<Value> {
    let counts = doc.memo.texture_counts.get_or_init(|| texture_counts(doc)).as_ref().map_err(|e| e.clone())?;
    let (objects, classes) = key(index).and_then(|k| counts.get(&k).copied()).unwrap_or((0.0, 0.0));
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

/// symbolDefs()'s rows, in the symbol map's order, made once per Doc: each definition's index, name, folder, folders and
/// bbox (symbolDrawables' union of its shapes).
fn symbol_rows(doc: &Doc) -> R<Vec<SymbolRow>> {
    let t = &doc.tree;
    let name_at = |i: usize| -> R<String> {
        Ok(match doc.name_of.get(&(dview::u16(t.data[i], NAME_INDEX_AT)? as u32)) {
            Some(n) => n.clone(),
            None => String::new(),
        })
    };
    let mut rows: Vec<SymbolRow> = Vec::with_capacity(doc.symbol_order.len());
    for &(index, r) in &doc.symbol_order {
        let mut bbox: Option<BBox> = None;
        for d in symbol_drawables(doc, r, crate::encode::IDENTITY, 0)? {
            bbox = union_shape_box(bbox, &Shape::from_value(&d.shape))?;
        }
        let parent = t.parent_of(r);
        let folder = match parent {
            Some(p) if t.ty(p) == FOLDER => name_at(p)?,
            _ => String::new(),
        };
        let mut folders: Vec<Value> = Vec::new();
        let mut p = parent;
        while let Some(q) = p {
            if t.ty(q) != FOLDER {
                break;
            }
            folders.insert(0, Value::Str(name_at(q)?));
            p = t.parent_of(q);
        }
        let name = match doc.name_of.get(&index) {
            Some(n) => n.clone(),
            None => format!("Symbol {index}"),
        };
        let value = Obj::new()
            .set("index", index as f64)
            .set("name", name.as_str())
            .set("folder", folder.as_str())
            .set("folders", Value::Arr(folders))
            .set("bbox", bbox.map(|b| b.to_value()).unwrap_or(Value::Null));
        rows.push(SymbolRow { folder, name, value: value.into() });
    }
    Ok(rows)
}

/// symbolDefs(): every symbol definition's index, name, folder, folders and bbox, in the map's order, or sorted by folder
/// then name as localeCompare sorts ASCII.
/// symbolShapes: the shapes of the definition `index`'s drawables, in their order.
fn symbol_shapes(doc: &Doc, index: f64) -> R<Value> {
    let Some(&r) = (index >= 0.0 && index.fract() == 0.0 && index <= u32::MAX as f64).then(|| doc.symbol_of.get(&(index as u32))).flatten() else {
        return Ok(Value::Arr(Vec::new()));
    };
    Ok(Value::Arr(symbol_drawables(doc, r, crate::encode::IDENTITY, 0)?.into_iter().map(|d| d.shape).collect()))
}

fn symbol_defs(doc: &Doc, sorted: bool) -> R<Value> {
    let rows: Rc<Vec<SymbolRow>> = doc.memo.symbol_rows.get_or_init(|| symbol_rows(doc).map(Rc::new)).clone().map_err(|e| e.clone())?;
    let mut order: Vec<usize> = (0..rows.len()).collect();
    if sorted {
        order.sort_by(|&a, &b| collate(&rows[a].folder, &rows[b].folder).then_with(|| collate(&rows[a].name, &rows[b].name)));
    }
    Ok(Value::Arr(order.into_iter().map(|i| rows[i].value.clone()).collect()))
}
