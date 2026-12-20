//! model.ts's Model, as far as the 3D walk reads it (slice 9e of the vwx port), for a drawing held in the module: the
//! design layers, the name table, the class records, the symbol definitions, the colour table and palette, and the
//! attributes of an object (attrsOf). Each is read from the held drawing's records the way Model.rebuild reads them
//! (model.ts, "rebuild"): the top-level records are the roots, the name table is the first root of type 55, the class
//! list the first root of type 57, and a class or symbol record is keyed by its name index (Map.set: the last one wins).
//!
//! Probe operations (the input is an array, its items the arguments in order; lib.rs sends 940 to 999 to model3d_build,
//! which sends these here):
//!  956  docIndex(id)              -> { roots, layerRecs, names, classRecs, symbols, palette, colorTable, colorNames }
//!                                    (indexes of records; names, classRecs, symbols as [key, value] pairs in Map order)
//!  957  attrsOf(id)               -> (Attributes | null)[]: attrsOf of every record, in record order
//!  958  colorOf(id, indexes)      -> string[]: color(index) for each index
//!  959  pluginName(id)               -> (string | null)[]: pluginName of every record
//!  960  dlvpShows(id)                -> ({layers, classes} | null)[]: dlvpShows of every record
//!  961  walkResources(id)              -> the fills, textures and shades maps (model_resources.rs)

use std::collections::HashMap;

use rodeo_format::{Obj, Value};

use crate::attrs::{color_of, read_attrs, read_color_names, read_color_table, read_palette, resolve_attrs, BY_CLASS};
use crate::model_layers::visibility;
use crate::model_sheet::{dlvp_layer_names, dlvp_list, is_design_layer_viewport};
use crate::params::{read_format, record_format, FormatDef};
use crate::dview;
use crate::names::read_name_table;
use crate::model_tree::Tree;

type R<T> = Result<T, String>;

/// Rec.type (data[0x19]) of the records Model reads from the top level and the class list.
const NAME_TABLE: u32 = 55;
const CLASS_LIST: u32 = 57;
const CLASS: u32 = 94;
const PALETTE: u32 = 80;
const SYMBOL_DEFINITION: u32 = 16;
/// LAYER: a design layer's record type (31)
pub const LAYER: u32 = 31;
/// RECORD_FORMAT (47) and RECORD (48): a format's definition, and a record of a plug-in object that uses one
const RECORD_FORMAT: u32 = 47;
const RECORD: u32 = 48;
/// PLUGIN (86)
const PLUGIN: u32 = 86;

/// A drawing's top level as Model reads it. `class_of` and `symbol_of` hold the last record set under each key; the
/// `*_order` lists keep the keys in the order a Map would iterate them (first set first).
pub struct Doc<'a, 'l> {
    pub tree: Tree<'a, 'l>,
    pub roots: Vec<usize>,
    pub layer_recs: Vec<usize>,
    pub name_order: Vec<(u32, String)>,
    pub name_of: crate::fast_map::FxHashMap<u32, String>,
    pub class_order: Vec<(u32, usize)>,
    pub class_of: crate::fast_map::FxHashMap<u32, usize>,
    pub symbol_order: Vec<(u32, usize)>,
    pub symbol_of: crate::fast_map::FxHashMap<u32, usize>,
    pub palette: Vec<String>,
    pub color_table: Vec<String>,
    pub color_names: Vec<String>,
    /// formatDefs by name index (the last record set under a name wins), or the error readFormat threw when it was first
    /// asked for (formatDefs is built on first use, so the error comes with that use)
    pub formats: Result<HashMap<u32, FormatDef>, String>,
    /// what readers keep of the drawing between calls, built on first use (a held drawing keeps its Doc, so these last
    /// until its records change, as the Model's own caches do)
    pub memo: DocMemo<'a>,
}

/// The Doc's own caches: each is read from the records alone, so it holds for as long as the Doc does.
#[derive(Default)]
pub struct DocMemo<'a> {
    /// the plug-in objects' records (type 86), in record order, for the Marionette reads (marionette.rs)
    pub plugins: std::cell::OnceCell<Vec<usize>>,
    /// dlvpsOn's map: the design-layer viewports on each layer (model_viewports.rs)
    pub dlvps: std::cell::OnceCell<HashMap<usize, Vec<usize>>>,
    /// readDataViz of every record, or the error it threw (model_viewports.rs)
    pub vizs: std::cell::OnceCell<Result<Vec<crate::dataviz::DataViz>, String>>,
    /// each GUID's records among the layers' object walks (model_gather.rs's viewport lookup)
    pub guids: std::cell::OnceCell<HashMap<[u8; 16], Vec<usize>>>,
    /// hasPlanGeometry's answers (planParts) and the records it is looking at now (model_index_plan.rs)
    pub plan_parts: std::cell::RefCell<HashMap<usize, bool>>,
    pub plan_looking: std::cell::RefCell<std::collections::HashSet<usize>>,
    /// notInPlan's selection-group answers by plug-in (planBesides)
    pub plan_besides: std::cell::RefCell<HashMap<usize, bool>>,
    /// the worksheets by name index (the last record set under a name wins) and the name table as a Map, for the
    /// object index's worksheet images (model_index.rs)
    pub worksheets: std::cell::OnceCell<HashMap<u32, usize>>,
    /// each picture fill's top-level PREVIEW record by its name index: the first under the name (model_pictures.rs)
    pub pictures: std::cell::OnceCell<HashMap<u32, usize>>,
    pub names_map: std::cell::OnceCell<Value>,
    /// the object index of every layer, kept with the units its worksheet images were read in (model_index.rs)
    pub index: std::cell::RefCell<Option<crate::model_index::Built>>,
    /// the index from before the drawing's last edits (held_doc.rs keeps it across them), patched by the next index_of
    pub prior: std::cell::RefCell<Option<crate::model_index::Prior>>,
    /// the formula engine's object index (model_recalc.rs's database_index) with the units it was read in, for
    /// worksheetLive (op 1183): built once per Doc, as Model.databaseIndex keeps its own per data list
    pub(crate) live_index: std::cell::RefCell<Option<(String, std::rc::Rc<crate::worksheet_live::LiveIndex>)>>,
    /// the names and record fields a typed formula's parse reads (model_recalc.rs's parse_context), for op 1184
    pub(crate) parse_ctx: std::cell::RefCell<Option<Result<crate::formula_ast::ParseCtx, String>>>,
    /// every layer's walk without its listing (model_index.rs's walks_of), for the formula engine's index
    #[allow(clippy::type_complexity)]
    pub walks: std::cell::RefCell<Option<Result<std::rc::Rc<Vec<Vec<(bool, u32)>>>, String>>>,
    /// placementsOf over the drawing's records, as model3d_walk.rs's walks read them (kept until the records change)
    pub placements: std::cell::OnceCell<Result<Vec<(usize, f64)>, String>>,
    /// the line types, hatches, gradients and fonts the writers' gathers read (model_gather.rs's tables)
    pub tables: std::cell::OnceCell<Result<std::rc::Rc<crate::model_gather::Tables>, String>>,
    /// layers() and classes() as the writers' gathers read them, with no counts (model_gather.rs's lists)
    #[allow(clippy::type_complexity)]
    pub lists: std::cell::OnceCell<Result<std::rc::Rc<(Vec<Value>, Vec<Value>)>, String>>,
    /// the PDF export's typed object index, with its units and layer records (pdf_write/gather.rs's pdf_index_of)
    pub pdf_index: std::cell::RefCell<Option<crate::pdf_write::pdf_build::PdfBuilt>>,
    /// every object's place in the object index by id, with the index it was made from (pdf_write/gather.rs's ObjectIds)
    pub object_ids: std::cell::RefCell<Option<std::rc::Rc<crate::pdf_write::gather::ObjectIds>>>,
    /// what the held DXF export keeps between exports (dxf_held.rs's DxfCache)
    pub dxf: std::cell::OnceCell<std::rc::Rc<crate::dxf_held::DxfCache>>,
    /// textureUses' counts by texture index (held_reads.rs): the texture dictionaries and the classes naming each texture
    #[allow(clippy::type_complexity)]
    pub texture_counts: std::cell::OnceCell<Result<std::collections::HashMap<u64, (f64, f64)>, String>>,
    /// symbolDefs' rows in the symbol map's order (held_reads.rs)
    pub symbol_rows: std::cell::OnceCell<Result<std::rc::Rc<Vec<crate::held_reads::SymbolRow>>, String>>,
    /// the walk's nodes of the records (model3d_walk.rs's forest_in), built as walks reach them and kept for the Doc: each
    /// walk probe used to build a node for every record
    pub walk_forest: std::cell::OnceCell<crate::model3d_solids::Forest<'a>>,
    /// the records the resource list reads, in record order: a resource type with a name (model_resources_list.rs), so a
    /// walk of the list touches these and not every record of a large drawing (147,000 on Ladybug's sample)
    pub resource_recs: std::cell::OnceCell<Result<Vec<(usize, &'static str, u32)>, String>>,
    /// walkResources of the Doc with its textures' list (model3d_walk.rs's resources_in), built once: the walk probes
    /// (ops 965 and 966) used to read every record's resources again per call
    #[allow(clippy::type_complexity)]
    pub walk_res: std::cell::OnceCell<Result<(std::rc::Rc<crate::model3d_build::model3d_walk::Resources>, Vec<crate::model3d_textures::Res>), String>>,
    /// the placements as a map by record (model3d_walk.rs's placements_map), built once from placements: the probe that
    /// takes them (op 965) used to build the map again per call
    pub walk_placements: std::cell::OnceCell<std::rc::Rc<HashMap<usize, f64>>>,
}

/// A Map as its keys first came in: the value of a key is its last set, its place its first.
fn map_pairs(pairs: impl Iterator<Item = (u32, usize)>) -> (Vec<(u32, usize)>, crate::fast_map::FxHashMap<u32, usize>) {
    let mut order: Vec<(u32, usize)> = Vec::new();
    let mut at: crate::fast_map::FxHashMap<u32, usize> = Default::default();
    for (k, v) in pairs {
        match at.get(&k) {
            Some(&i) => order[i].1 = v,
            None => {
                at.insert(k, order.len());
                order.push((k, v));
            }
        }
    }
    let of: crate::fast_map::FxHashMap<u32, usize> = order.iter().copied().collect();
    (order, of)
}

impl<'a, 'l> Doc<'a, 'l> {
    /// Model.rebuild's reads over a tree of the held drawing's records.
    pub fn new(tree: Tree<'a, 'l>) -> R<Doc<'a, 'l>> {
        let n = tree.data.len();
        let roots: Vec<usize> = (0..n).filter(|&i| tree.parent_of(i).is_none()).collect();
        let layer_recs = layers_of(&tree, &roots);
        let (name_order, name_of) = names_of(&tree, &roots)?;
        let (class_order, class_of) = classes_of(&tree, &roots)?;
        let (symbol_order, symbol_of) = symbols_of(&tree)?;
        let (palette, color_table, color_names) = colours_of(&tree, &roots)?;
        let formats = format_defs(&tree);
        Ok(Doc { tree, roots, layer_recs, name_order, name_of, class_order, class_of, symbol_order, symbol_of, palette, color_table, color_names, formats, memo: DocMemo::default() })
    }

    /// Doc::new's tables again after an edit (held_doc.rs's shift_doc), its tree already spliced, `roots` the new roots
    /// and the other tables' record indexes moved by the caller: the layers, names, palette and colours, classes,
    /// symbols and record formats each when asked for (an edit that touched no record of theirs leaves them). An error
    /// is the caller's sign to build the Doc again (as Doc::new would give it).
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn retable(&mut self, roots: Vec<usize>, layers: bool, names: bool, colours: bool, classes: bool, symbols: bool, formats: bool) -> R<()> {
        let tree = &self.tree;
        let layer_recs = layers.then(|| layers_of(tree, &roots));
        let nms = if names { Some(names_of(tree, &roots)?) } else { None };
        let cls = if classes { Some(classes_of(tree, &roots)?) } else { None };
        let syms = if symbols { Some(symbols_of(tree)?) } else { None };
        let cols = if colours { Some(colours_of(tree, &roots)?) } else { None };
        if formats {
            self.formats = format_defs(tree);
        }
        if let Some(l) = layer_recs {
            self.layer_recs = l;
        }
        if let Some((order, of)) = nms {
            self.name_order = order;
            self.name_of = of;
        }
        if let Some((order, of)) = cls {
            self.class_order = order;
            self.class_of = of;
        }
        if let Some((order, of)) = syms {
            self.symbol_order = order;
            self.symbol_of = of;
        }
        if let Some((palette, color_table, color_names)) = cols {
            self.palette = palette;
            self.color_table = color_table;
            self.color_names = color_names;
        }
        self.roots = roots;
        Ok(())
    }

    /// attrsOf(r): readAttrs of the record, resolved by its +0x24 flags against its class record's block.
    pub fn attrs_of(&self, i: usize) -> R<Option<crate::attrs::Pen>> {
        let d = self.tree.data[i];
        let Some(a) = read_attrs(d)? else { return Ok(None) };
        let flags = dview::u16(d, BY_CLASS)?;
        let cls = self.class_of.get(&(dview::u32(d, 0x20)?)).map(|&c| self.tree.data[c]);
        Ok(Some(resolve_attrs(a, flags, cls)?))
    }

    /// color(index)
    pub fn color(&self, index: f64) -> String {
        color_of(&self.color_table, &self.palette, index)
    }

    /// color(index), borrowed (no copy)
    pub fn color_ref(&self, index: f64) -> &str {
        crate::attrs::color_ref(&self.color_table, &self.palette, index)
    }
}

fn layers_of(tree: &Tree, roots: &[usize]) -> Vec<usize> {
    roots.iter().copied().filter(|&i| tree.ty(i) == LAYER).collect()
}

fn first_root(tree: &Tree, roots: &[usize], ty: u32) -> Option<usize> {
    roots.iter().copied().find(|&i| tree.ty(i) == ty)
}

/// names: readNameTable of the first name table among the roots
#[allow(clippy::type_complexity)]
fn names_of(tree: &Tree, roots: &[usize]) -> R<(Vec<(u32, String)>, crate::fast_map::FxHashMap<u32, String>)> {
    Ok(match first_root(tree, roots, NAME_TABLE) {
        Some(i) => {
            let entries = read_name_table(tree.data[i])?;
            let of: crate::fast_map::FxHashMap<u32, String> = entries.iter().cloned().collect();
            (entries, of)
        }
        None => (Vec::new(), Default::default()),
    })
}

/// classRecs: the class records of the first class list, keyed by their name index
#[allow(clippy::type_complexity)]
fn classes_of(tree: &Tree, roots: &[usize]) -> R<(Vec<(u32, usize)>, crate::fast_map::FxHashMap<u32, usize>)> {
    let mut class_pairs: Vec<(u32, usize)> = Vec::new();
    if let Some(list) = first_root(tree, roots, CLASS_LIST) {
        for &c in tree.children(list) {
            if tree.ty(c) == CLASS {
                class_pairs.push((dview::u16(tree.data[c], 0x1a)? as u32, c));
            }
        }
    }
    Ok(map_pairs(class_pairs.into_iter()))
}

/// symbols: every definition record in the drawing, keyed by its name index (all records, not only the roots)
#[allow(clippy::type_complexity)]
fn symbols_of(tree: &Tree) -> R<(Vec<(u32, usize)>, crate::fast_map::FxHashMap<u32, usize>)> {
    let mut symbol_pairs: Vec<(u32, usize)> = Vec::new();
    for i in 0..tree.data.len() {
        if tree.ty(i) == SYMBOL_DEFINITION {
            symbol_pairs.push((dview::u16(tree.data[i], 0x1a)? as u32, i));
        }
    }
    Ok(map_pairs(symbol_pairs.into_iter()))
}

/// the palette, colour table and colour names, from the roots
#[allow(clippy::type_complexity)]
fn colours_of(tree: &Tree, roots: &[usize]) -> R<(Vec<String>, Vec<String>, Vec<String>)> {
    let palette = read_palette(first_root(tree, roots, PALETTE).map(|i| tree.data[i]))?;
    let aux_roots: Vec<(u32, &[u8])> = roots.iter().map(|&i| (tree.ty(i), tree.data[i])).collect();
    let color_table = read_color_table(&aux_roots)?;
    let color_names = read_color_names(&aux_roots)?;
    Ok((palette, color_table, color_names))
}


/// formatDefs: every record format of the drawing (type 47, named) read by readFormat, by name index; the parametric
/// flag of each is what pluginName reads. A format that fails to read is the error the TypeScript throws on first use.
fn format_defs(tree: &Tree) -> Result<HashMap<u32, FormatDef>, String> {
    let mut out: HashMap<u32, FormatDef> = HashMap::new();
    for i in 0..tree.data.len() {
        if tree.ty(i) != RECORD_FORMAT {
            continue;
        }
        let name = dview::u16(tree.data[i], 0x1a)? as u32;
        if name == 0 {
            continue;
        }
        out.insert(name, read_format(tree.data[i])?);
    }
    Ok(out)
}

impl Doc<'_, '_> {
    /// `this.names` as a Map: each name index in the place it first came, with its last name.
    pub fn name_order_map(&self) -> Vec<(Value, Value)> {
        let mut seen = std::collections::HashSet::new();
        let mut out = Vec::new();
        for (k, _) in &self.name_order {
            if seen.insert(*k) {
                out.push((Value::Num(*k as f64), Value::Str(self.name_of.get(k).cloned().unwrap_or_default())));
            }
        }
        out
    }

    /// pluginName(r) for the record `i`: a plug-in object's parametric record format's name, else None.
    pub fn plugin_name(&self, i: usize) -> R<Option<String>> {
        if self.tree.ty(i) != PLUGIN {
            return Ok(None);
        }
        for &c in self.tree.children(i) {
            if self.tree.ty(c) != RECORD {
                continue;
            }
            let format = record_format(self.tree.data[c])? as u32;
            let parametric = self.formats.as_ref().map_err(|e| e.clone())?.get(&format).is_some_and(|f| f.parametric);
            if parametric {
                return Ok(self.name_of.get(&format).cloned());
            }
        }
        Ok(None)
    }

    /// dlvpShows(r) for the record `i`: the layers a design-layer viewport shows (those not hidden) and its classes'
    /// visibility, or None when it is not a design-layer viewport. Layers are the design layers by name index.
    pub fn dlvp_shows(&self, i: usize) -> R<Option<(Vec<(usize, &'static str)>, Vec<(u32, &'static str)>)>> {
        if !is_design_layer_viewport(&self.tree, i) {
            return Ok(None);
        }
        let (layers, classes) = dlvp_list(&self.tree, i)?;
        let mut order: HashMap<u32, usize> = HashMap::new();
        for (k, &l) in self.layer_recs.iter().enumerate() {
            order.insert(u16_at(self.tree.data[l], 0x1a) as u32, k);
        }
        // the layer names the viewport has entries for, unique, filtered to the drawing's layers, sorted by their place
        let mut names: Vec<u32> = Vec::new();
        for n in dlvp_layer_names(&self.tree, i)? {
            if order.contains_key(&n) && !names.contains(&n) {
                names.push(n);
            }
        }
        names.sort_by_key(|n| order[n]);
        let vis_of = |n: u32| layers.iter().find(|(k, _)| *k == n).map(|(_, v)| *v as f64).unwrap_or(0.0);
        let mut shown = Vec::new();
        for n in names {
            let v = visibility(vis_of(n));
            if v != "hidden" {
                shown.push((self.layer_recs[order[&n]], v));
            }
        }
        let class_vis = classes.iter().map(|&(k, v)| (k, visibility(v as f64))).collect();
        Ok(Some((shown, class_vis)))
    }
}

fn u16_at(d: &[u8], at: usize) -> u16 {
    u16::from_le_bytes([d[at], d[at + 1]])
}

/// Runs `f` on the held drawing `id`'s Doc, kept with the drawing between calls until its records change
/// (held_doc.rs's DocCache).
pub fn with_doc<T>(id: f64, f: impl FnOnce(&Doc) -> R<T>) -> R<T> {
    crate::held_doc::with_cached_doc(id, f)
}

fn nums_value(v: &[usize]) -> Value {
    Value::Nums(v.iter().map(|&i| i as f64).collect())
}

fn strs_value(v: &[String]) -> Value {
    Value::Arr(v.iter().map(|s| Value::Str(s.clone())).collect())
}

fn pairs_value(v: &[(u32, usize)]) -> Value {
    Value::Arr(v.iter().map(|&(k, x)| Value::Nums(vec![k as f64, x as f64])).collect())
}

/// The module's probe operations 956 to 958.
pub fn call(op: u32, input: &Value) -> R<Value> {
    let id = input.at(0).as_f64().ok_or("the held id is not a number")?;
    match op {
        956 => with_doc(id, |doc| {
            let names: Vec<(u32, String)> = doc.name_order.clone();
            Ok(Obj::new()
                .set("roots", nums_value(&doc.roots))
                .set("layerRecs", nums_value(&doc.layer_recs))
                .set("names", Value::Arr(names.iter().map(|(k, s)| Value::Arr(vec![Value::Num(*k as f64), Value::Str(s.clone())])).collect()))
                .set("classRecs", pairs_value(&doc.class_order))
                .set("symbols", pairs_value(&doc.symbol_order))
                .set("palette", strs_value(&doc.palette))
                .set("colorTable", strs_value(&doc.color_table))
                .set("colorNames", strs_value(&doc.color_names))
                .into())
        }),
        957 => with_doc(id, |doc| {
            let mut out = Vec::with_capacity(doc.tree.data.len());
            for i in 0..doc.tree.data.len() {
                out.push(match doc.attrs_of(i)? {
                    Some(p) => p.to_value(),
                    None => Value::Null,
                });
            }
            Ok(Value::Arr(out))
        }),
        958 => {
            let indexes = input.at(1).nums().ok_or("the indexes are not numbers")?;
            with_doc(id, |doc| Ok(Value::Arr(indexes.iter().map(|&k| Value::Str(doc.color(k))).collect())))
        }
        959 => with_doc(id, |doc| {
            let mut out = Vec::with_capacity(doc.tree.data.len());
            for i in 0..doc.tree.data.len() {
                out.push(match doc.plugin_name(i)? {
                    Some(n) => Value::Str(n),
                    None => Value::Null,
                });
            }
            Ok(Value::Arr(out))
        }),
        960 => with_doc(id, |doc| {
            let mut out = Vec::with_capacity(doc.tree.data.len());
            for i in 0..doc.tree.data.len() {
                out.push(match doc.dlvp_shows(i)? {
                    None => Value::Null,
                    Some((layers, classes)) => Obj::new()
                        .set(
                            "layers",
                            Value::Arr(layers.iter().map(|&(rec, v)| Obj::new().set("rec", rec as f64).set("visibility", v).into()).collect()),
                        )
                        .set("classes", Value::Arr(classes.iter().map(|&(k, v)| Value::Arr(vec![Value::Num(k as f64), Value::Str(v.to_string())])).collect()))
                        .into(),
                });
            }
            Ok(Value::Arr(out))
        }),
        961 => crate::model_resources::call(op, input),
        _ => Err(format!("no model operation {op}")),
    }
}
