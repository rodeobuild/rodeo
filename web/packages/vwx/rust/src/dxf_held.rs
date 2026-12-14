//! Export DXF from a drawing the module holds (held_doc.rs), in one call: dxfGather.ts's gatherDxf step for step, reading
//! the drawing from the module's own copy of its records (the object index of model_index.rs, model_gather.rs's layers,
//! classes and line types, model_resources_list.rs's resources, model_viewports.rs's viewports, model_tree.rs's children
//! of a dimension), then dxf_write's file (write_file.rs, the writer dxf.wasm runs too), so nothing gathered crosses in
//! and only the file's parts come out.
//!
//! Operation (vwx.wasm, see lib.rs):
//!   1115 exportDxfParts [heldId, units, options, warmOnly] -> [string[], [string, number][]]
//!        the parts exportDxfParts gives, and the report's counts (the same answer as dxf.wasm's operation 149).
//!        `options` is DxfOptions as gatherDxf reads it: { version, layerIds|null, layersFrom, symbols } with the
//!        version settled. With warmOnly, a drawing whose object index is neither built nor patchable is handed over.
//!
//! Scope. The module answers the gather for a drawing with symbol definitions and symbol instances, as long as no record
//! builds 3D or a light (the record types below, anywhere in the drawing, definitions included). Such a drawing has an
//! empty 3D model and no lights, so the gather's answers for it are what the module reads here: the symbols' objects
//! (model_index.rs's symbol_objects_of, indexed as the definition's own layer), their drawable counts, and each instance's
//! matrix, with the colours, dimensions and definitions they reach (dxfGather.ts's visit, breadth first). Any other drawing
//! is handed to the TypeScript whole (to_typescript): 3D needs the model build (model3d), and lights need the light readers,
//! none of which is ported to Rust yet.
//!
//! What the module does not answer as the TypeScript would is handed over too: a layer id the drawing doesn't have
//! (findLayer throws), a version the writer doesn't write, a layer or symbol whose object list the index hands over.

use rodeo_format::{Obj, Value};
use std::collections::BTreeMap;
use crate::fast_map::{FxHashMap as HashMap, FxHashSet as HashSet};

use crate::dxf_write::write_file::report_of;
use crate::dxf_write::write_gather::{gather_of, num_key, objs_of_list};
use crate::encode::read_instance_placement;
use crate::model3d_build::model3d_walk::Mesh;
use crate::model_doc::{with_doc, Doc};
use crate::model_tree::Tree;
use crate::model_gather;
use crate::model_index::{index_is_cheap, index_of, symbol_objects_of, symbol_shape_count, walk_of_layer, walks_of};
use crate::model_gather::{lookup, viewport, viewport_ids};
use crate::model_resources_list::{resources_for_dxf, with_collation_ranks};
use crate::model_tree::object_children;
use crate::model_viewports::{view_value, Boxes, Views};
use crate::pdf_write::gather::handed;
use crate::types::Affine;
use crate::vwx_dimension::{dimension_facts_of, DimensionChild};
use rodeo_format::js;

type R<T> = Result<T, String>;

/// The object type of a Vectorworks dimension (DIMENSION_TYPE in dxfGather.ts).
const DIMENSION: u32 = 63;
/// The object type of a symbol instance (SYMBOL): its object's kind is "symbol" and it places a definition by its index.
const SYMBOL: u32 = 15;
/// The record's class index (Rec.classIndex, u32 at 0x20; model_index.rs's CLASS_AT).
const CLASS_AT: usize = 0x20;
/// The colour indices every file can ask for (COLOUR_RANGE in dxfGather.ts).
const COLOUR_RANGE: u32 = 258;
/// The versions the writer writes (DXF_VERSIONS in dxfGather.ts).
const VERSIONS: [&str; 7] = ["r12", "2000", "2004", "2007", "2010", "2013", "2018"];
/// Record types the module doesn't answer for yet: a light (81) is the light readers' (lights3d), so a drawing with one, in its
/// layers or in a symbol definition, is handed to the TypeScript. The 3D records (the locus 9, the poly-3D 25, the extrusion 24,
/// sweep 34, multi-extrusion 38, mesh 40 and its faces 41, wall 68, slab 71, roof 83, solid addition 84, body 114) are the
/// walk's own (model3d_walk.rs, held_meshes): a drawing with them is answered. A plug-in (86) is gated only when it is a site
/// model or a light, or holds a light (see plugin_gated).
const GATED_TYPES: [u32; 1] = [81];
/// PLUGIN (86): a plug-in object. A site model (DTM6) builds its terrain, and a light the TypeScript registers (its name comes
/// in the options as lightPlugins) builds a light; any other plug-in builds 3D only through a gated record under it.
const PLUGIN_TYPE: u32 = 86;
const SITE_MODEL: &str = "DTM6";

/// Whether a record under `i` is one of GATED_TYPES, at any depth (a plug-in's 3D parts are under it).
fn has_gated_under(t: &Tree, i: usize) -> bool {
    t.children(i).iter().any(|&c| GATED_TYPES.contains(&t.ty(c)) || has_gated_under(t, c))
}

/// Whether the plug-in object `i` can build 3D or a light (see PLUGIN_TYPE).
fn plugin_gated(doc: &Doc, i: usize, light_plugins: &[String]) -> R<bool> {
    let name = doc.plugin_name(i)?;
    if let Some(name) = name.as_deref() {
        if name == SITE_MODEL || light_plugins.iter().any(|p| p == name) {
            return Ok(true);
        }
    }
    Ok(has_gated_under(&doc.tree, i))
}

/// Why plugin_gated holds for plug-in `i`, as the hand-over's reason: a site model, a light, or the first gated record under it.
fn plugin_reason(doc: &Doc, i: usize, light_plugins: &[String]) -> R<String> {
    let name = doc.plugin_name(i)?;
    if let Some(name) = name.as_deref() {
        if name == SITE_MODEL {
            return Ok(format!("plug-in {SITE_MODEL} (a site model)"));
        }
        if light_plugins.iter().any(|p| p == name) {
            return Ok("plug-in light".to_string());
        }
    }
    let t = &doc.tree;
    let mut stack: Vec<usize> = t.children(i).to_vec();
    while let Some(c) = stack.pop() {
        if GATED_TYPES.contains(&t.ty(c)) {
            return Ok(format!("plug-in holding record type {}", t.ty(c)));
        }
        stack.extend_from_slice(t.children(c));
    }
    Ok("plug-in".to_string())
}

/// The sheet layer kind (LayerInfo.kind), for which the gather lists the viewports.
const SHEET: &str = "sheet";

/// The colours a set of attributes names: pen, fill back and fill fore (coloursOf in dxfGather.ts).
fn colours_of(a: &Value, into: &mut Vec<f64>) {
    for key in ["penFore", "fillBack", "fillFore"] {
        if let Some(n) = a.get(key).as_f64() {
            into.push(n);
        }
    }
}

/// What dxfGather.ts's visit collects from an object list: the colours its objects name, its dimensions (each once, in order),
/// each symbol instance's placement (the list's symbol, or None at the top level, and the instance's id) and each definition
/// those instances place, reached once, in the order they were reached (`queue`).
#[derive(Default)]
struct Visit {
    colours: Vec<f64>,
    dimension_ids: Vec<String>,
    dimension_seen: HashSet<String>,
    placements: Vec<(Option<f64>, String)>,
    reached: HashSet<u64>,
    queue: Vec<f64>,
}

impl Visit {
    fn list(&mut self, list: &[Value], symbol: Option<f64>) {
        for o in list {
            colours_of(o.get("attrs"), &mut self.colours);
            if o.get("type").as_f64() == Some(f64::from(DIMENSION)) {
                let oid = o.get("id").as_str().unwrap_or("");
                if self.dimension_seen.insert(oid.to_string()) {
                    self.dimension_ids.push(oid.to_string());
                }
            }
            if o.get("kind").as_str() == Some("symbol") {
                if let Some(index) = o.get("symbol").as_f64() {
                    self.placements.push((symbol, o.get("id").as_str().unwrap_or("").to_string()));
                    if self.reached.insert(num_key(index)) {
                        self.queue.push(index);
                    }
                }
            }
        }
    }
}

/// A list the index hands over (a marker in place of an object the module leaves to the TypeScript) is the TypeScript's.
fn no_markers(list: &[Value], what: &str) -> R<()> {
    match list.iter().find(|o| matches!(o.get("handOver"), Value::Bool(true))) {
        Some(o) => Err(handed(&format!("{what} hands over an object of type {}", o.get("type").as_f64().unwrap_or(-1.0)))),
        None => Ok(()),
    }
}

/// The error of a list the index couldn't give: a hand-over keeps its reason, anything else is the TypeScript's to say.
fn list_error(e: &str, what: &str) -> String {
    if e.contains("to_typescript") {
        e.to_string()
    } else {
        handed(&format!("{what} failed in the module: {e}"))
    }
}

/// The layers an export takes, as pickLayers does: the layers of layerIds in the order given (findLayer), each once; or all.
fn picked_layers(all: &[Value], layer_ids: &Value) -> R<Vec<Value>> {
    let picked: Vec<Value> = match layer_ids {
        Value::Arr(ids) => {
            let mut out = Vec::with_capacity(ids.len());
            for id in ids {
                let id = id.as_str().ok_or_else(|| handed("a layer id that is not a string"))?;
                let layer = all.iter().find(|l| l.get("id").as_str() == Some(id)).ok_or_else(|| handed("a layer id the drawing doesn't have"))?;
                out.push(layer.clone());
            }
            out
        }
        _ => all.to_vec(),
    };
    // new Map(picked.map(l => [l.id, l])) keeps each id once, where it first came
    let mut seen: Vec<&str> = Vec::with_capacity(picked.len());
    let mut once = Vec::with_capacity(picked.len());
    for l in &picked {
        let id = l.get("id").as_str().unwrap_or("");
        if !seen.contains(&id) {
            seen.push(id);
            once.push(l.clone());
        }
    }
    Ok(once)
}

/// The record of each walked object under an id: the last one under it, as the index's recs keep them.
/// A record's guid as a map key (Tree::guid_bytes): no String per record.
type GuidKey = [u8; 36];

/// The key of an id that is a guid (36 bytes); None for anything else, which no record has.
fn guid_key(id: &str) -> Option<GuidKey> {
    id.as_bytes().try_into().ok()
}

fn recs_by_id(doc: &Doc, walk: &[(bool, u32)], into: &mut HashMap<GuidKey, usize>) {
    for &(_, c) in walk {
        into.insert(doc.tree.guid_bytes(c as usize), c as usize);
    }
}

/// instancePlacement's answer for the record `rec` (a symbol instance's matrix, or None): not an instance, or a matrix with a
/// number that isn't finite, is None.
fn placement_of(doc: &Doc, rec: Option<usize>) -> R<Option<Affine>> {
    let Some(c) = rec else { return Ok(None) };
    if doc.tree.ty(c) != SYMBOL {
        return Ok(None);
    }
    let a = read_instance_placement(doc.tree.data[c])?;
    let finite = [a.a, a.b, a.c, a.d, a.e, a.f].iter().all(|v| v.is_finite());
    Ok(if finite { Some(a) } else { None })
}

/// The gather (dxfGather.ts's DxfGather) of the held drawing, as the writer reads it, and the file's parts and report from it.
/// The objects of each picked layer and of each symbol definition reached are read in place from the module's object index
/// and its definitions' indexes (no copy of the lists): the gather Value holds the other parts, and its parse gives the
/// objects' references (write_gather's objs_of_list).
/// The gate: what the module leaves to the TypeScript whatever the layers (a version it doesn't write, and any light).
fn gate(doc: &Doc, options: &Value) -> R<()> {
    let version = options.get("version").as_str().ok_or_else(|| handed("the version is not a string"))?;
    if !VERSIONS.contains(&version) {
        return Err(handed("a DXF version the writer doesn't write"));
    }
    let t = &doc.tree;
    let light_plugins: Vec<String> = match options.get("lightPlugins") {
        Value::Arr(names) => names.iter().map(|n| n.as_str().unwrap_or("").to_string()).collect(),
        _ => Vec::new(),
    };
    for i in 0..t.data.len() {
        if t.ty(i) == PLUGIN_TYPE {
            if plugin_gated(doc, i, &light_plugins)? {
                return Err(handed(&plugin_reason(doc, i, &light_plugins)?));
            }
        } else if GATED_TYPES.contains(&t.ty(i)) {
            return Err(handed(&format!("record type {} builds a light", t.ty(i))));
        }
    }
    Ok(())
}

/// An object the model holds (scene3d.ts's ModelObject): its class and pieces, or the placement of a symbol definition.
struct ObjOut {
    class: String,
    /// colour and triangles (9 floats each), in walk order
    pieces: Vec<(String, Vec<f32>)>,
    /// the made index of the placed definition, and its placement (12 numbers)
    instance: Option<(usize, [f64; 12])>,
}

/// The model being built: the objects, the definitions made (symbolOf's cache: a definition is made the first time it is
/// placed, its own placements first), and the meshes of each definition not yet made.
struct ModelBuild {
    block_mode: bool,
    symbols: BTreeMap<u32, Vec<Mesh>>,
    objs: Vec<ObjOut>,
    /// each made definition's objects, by its index in the model's symbols
    made: Vec<(String, Vec<usize>)>,
    /// symbolOf's cache by definition index: its place in `made`, or None (no 3D, or not yet made)
    at: HashMap<u32, Option<usize>>,
}

/// The record type of a group (an object that holds objects).
const GROUP_TYPE: u32 = 11;

/// gather (scene3d.ts's modelOf): each mesh with at least nine floats goes to the object its part or object id names, made
/// by its first mesh that is in scope (`in_scope` takes the mesh's layer). In block mode, a mesh that places a symbol makes
/// that object a placement of the definition (symbol_of), and an object that places one has no pieces of its own. Returns
/// the objects made, each with its mesh's layer, in the order they were made.
fn gather(model: &mut ModelBuild, doc: &Doc, meshes: Vec<Mesh>, in_scope: &dyn Fn(&str) -> bool, class_of: &dyn Fn(&str) -> String) -> R<Vec<(String, usize)>> {
    let mut by_id: HashMap<String, usize> = HashMap::default();
    let mut made = Vec::new();
    for m in meshes {
        if m.triangles.len() < 9 {
            continue;
        }
        let id = m.part_id.clone().unwrap_or_else(|| m.object_id.clone());
        let k = match by_id.get(&id) {
            Some(&k) => k,
            None => {
                if !in_scope(&m.layer_id) {
                    continue;
                }
                let symbol = match &m.instance {
                    Some(inst) if model.block_mode => symbol_of(model, doc, inst.symbol as u32)?,
                    _ => None,
                };
                let instance = symbol.zip(m.instance.as_ref().map(|i| i.matrix));
                model.objs.push(ObjOut { class: class_of(&id), pieces: Vec::new(), instance });
                let k = model.objs.len() - 1;
                by_id.insert(id, k);
                made.push((m.layer_id.clone(), k));
                k
            }
        };
        if model.objs[k].instance.is_none() {
            model.objs[k].pieces.push((m.color.clone(), m.triangles));
        }
    }
    Ok(made)
}

/// symbolOf (scene3d.ts): the made index of the definition `index`, made the first time it is placed, or None for one with
/// no 3D (or none in the drawing).
fn symbol_of(model: &mut ModelBuild, doc: &Doc, index: u32) -> R<Option<usize>> {
    if let Some(&at) = model.at.get(&index) {
        return Ok(at);
    }
    model.at.insert(index, None);
    let Some(&def) = doc.symbol_of.get(&index) else { return Ok(None) };
    let meshes = model.symbols.remove(&index).unwrap_or_default();
    let mut members: HashMap<String, usize> = HashMap::default();
    def_members(&doc.tree, def, &mut members);
    let class_of = |id: &str| members.get(id).map_or_else(|| "None".to_string(), |&c| class_name_of(doc, c));
    let objs = gather(model, doc, meshes, &|_| true, &class_of)?;
    if objs.is_empty() {
        return Ok(None);
    }
    let name = match doc.name_of.get(&index) {
        Some(n) if !n.is_empty() => n.clone(),
        _ => format!("Symbol {index}"),
    };
    model.made.push((name, objs.into_iter().map(|(_, k)| k).collect()));
    let at = model.made.len() - 1;
    model.at.insert(index, Some(at));
    Ok(Some(at))
}

/// The object records under a definition (its object children, and those of its groups), by id (symbolModel3d's members).
fn def_members(t: &Tree, parent: usize, into: &mut HashMap<String, usize>) {
    for c in object_children(t, parent) {
        into.insert(t.guid(c), c);
        if t.ty(c) == GROUP_TYPE {
            def_members(t, c, into);
        }
    }
}

/// The class name of record `i` ("None" when the drawing's name table has none).
fn class_name_of(doc: &Doc, i: usize) -> String {
    doc.name_of.get(&class_index_of(doc, i)).filter(|n| !n.is_empty()).cloned().unwrap_or_else(|| "None".to_string())
}

/// An object's value for the writer: its class and pieces, or its instance (the made index of its definition and the
/// placement), with no pieces.
fn obj_value(o: &mut ObjOut) -> Value {
    let pieces: Vec<Value> = std::mem::take(&mut o.pieces).into_iter().map(|(color, tris)| Obj::new().set("color", color.as_str()).set("triangles", Value::F32s(tris)).into()).collect();
    let mut obj = Obj::new().set("className", o.class.as_str()).set("pieces", Value::Arr(pieces));
    if let Some((symbol, matrix)) = &o.instance {
        obj = obj.set("instance", Obj::new().set("symbol", *symbol as f64).set("matrix", Value::Nums(matrix.to_vec())));
    }
    obj.into()
}

/// The model the writer reads (scene3d.ts's modelOf): the layers' objects in the drawing's order and, in block mode, the
/// symbol definitions the objects place (made in the order modelOf makes them). `symbols` holds the meshes of each definition
/// the layers' meshes place, and of those the definitions place (held_symbol_meshes), so nothing is walked here.
fn model_of(doc: &Doc, layers: &[Value], picked: &[Value], block_mode: bool, meshes: Vec<Mesh>, symbols: BTreeMap<u32, Vec<Mesh>>) -> R<Value> {
    let layer_ids: HashSet<String> = picked.iter().map(|l| l.get("id").as_str().unwrap_or("").to_string()).collect();
    let mut model = ModelBuild { block_mode, symbols, objs: Vec::new(), made: Vec::new(), at: HashMap::default() };
    // the classes of the layers' objects: the object records of the drawing's walks, by id
    let mut recs: HashMap<GuidKey, usize> = HashMap::default();
    for w in walks_of(doc)?.iter() {
        recs_by_id(doc, w, &mut recs);
    }
    let class_of = |id: &str| guid_key(id).and_then(|k| recs.get(&k)).map_or_else(|| "None".to_string(), |&c| class_name_of(doc, c));
    let made = gather(&mut model, doc, meshes, &|l| layer_ids.contains(l), &class_of)?;

    let mut layer_objs: Vec<(String, Vec<usize>)> = Vec::new();
    let mut layer_pos: HashMap<String, usize> = HashMap::default();
    for (lid, k) in made {
        let li = match layer_pos.get(&lid) {
            Some(&li) => li,
            None => {
                layer_objs.push((lid.clone(), Vec::new()));
                layer_pos.insert(lid, layer_objs.len() - 1);
                layer_objs.len() - 1
            }
        };
        layer_objs[li].1.push(k);
    }
    let order: HashMap<&str, usize> = layers.iter().enumerate().map(|(i, l)| (l.get("id").as_str().unwrap_or(""), i)).collect();
    layer_objs.sort_by_key(|(id, _)| order.get(id.as_str()).map_or(-1, |&i| i as i64));
    let mut out = Vec::with_capacity(layer_objs.len());
    for (id, list) in layer_objs {
        let objects: Vec<Value> = list.into_iter().map(|k| obj_value(&mut model.objs[k])).collect();
        out.push(Obj::new().set("id", id.as_str()).set("objects", Value::Arr(objects)).into());
    }
    let mut result = Obj::new().set("layers", Value::Arr(out));
    if !model.made.is_empty() {
        let mut syms = Vec::with_capacity(model.made.len());
        for (name, list) in std::mem::take(&mut model.made) {
            let objects: Vec<Value> = list.into_iter().map(|k| obj_value(&mut model.objs[k])).collect();
            syms.push(Obj::new().set("name", name.as_str()).set("objects", Value::Arr(objects)).into());
        }
        result = result.set("symbols", Value::Arr(syms));
    }
    Ok(result.into())
}

/// The class index of record `i` (its class in the drawing's name table: the u32 at 0x20).
fn class_index_of(doc: &Doc, i: usize) -> u32 {
    let d = doc.tree.data[i];
    u32::from_le_bytes([d[CLASS_AT], d[CLASS_AT + 1], d[CLASS_AT + 2], d[CLASS_AT + 3]])
}

fn report(doc: &Doc, units: &str, options: &Value, meshes: Vec<Mesh>, symbols: BTreeMap<u32, Vec<Mesh>>) -> R<Value> {
    let version = options.get("version").as_str().ok_or_else(|| handed("the version is not a string"))?;
    let t = &doc.tree;

    let layers = match model_gather::layers(doc, &Value::Map(Vec::new()))? {
        Value::Arr(a) => a,
        _ => return Err(handed("the layers are not a list")),
    };
    let classes = match model_gather::classes(doc, &Value::Map(Vec::new()))? {
        Value::Arr(a) => a,
        _ => return Err(handed("the classes are not a list")),
    };
    let resource_list: Vec<Value> = resources_for_dxf(doc)?.iter().map(|r| r.to_value()).collect();
    let picked = picked_layers(&layers, options.get("layerIds"))?;

    // the object index of every layer, by the layer's record order (index_of), and each picked layer's list from it
    let index = index_of(doc, Some(units));
    let mut lists: Vec<(String, &Vec<Value>)> = Vec::with_capacity(picked.len());
    let mut visit = Visit::default();
    for layer in &picked {
        let id = layer.get("id").as_str().unwrap_or("").to_string();
        let k = (0..doc.layer_recs.len()).find(|&k| t.guid(doc.layer_recs[k]) == id).ok_or_else(|| handed("a picked layer the index doesn't have"))?;
        let list: &Vec<Value> = match &index[k] {
            Ok(objs) => objs,
            Err(e) => return Err(list_error(e, "a layer's object list")),
        };
        no_markers(list, "a layer's object list")?;
        visit.list(list, None);
        lists.push((id, list));
    }
    // the symbol definitions the picked objects place, and those they place (dxfGather.ts's queue, breadth first): each is
    // indexed as a layer of its own, and its drawables counted (symbolObjects, symbolShapes); an index the drawing doesn't have is
    // not a definition and is skipped, as the gather skips it
    let mut symbol_lists: Vec<(f64, usize, Vec<Value>)> = Vec::new();
    let mut head = 0;
    while head < visit.queue.len() {
        let index_no = visit.queue[head];
        head += 1;
        let key = index_no as u32;
        let Some(&rec) = (if f64::from(key) == index_no { doc.symbol_of.get(&key) } else { None }) else { continue };
        let list = symbol_objects_of(doc, rec, Some(units)).map_err(|e| list_error(&e, "a symbol's object list"))?;
        no_markers(&list, "a symbol's object list")?;
        let shapes = symbol_shape_count(doc, rec)?;
        visit.list(&list, Some(index_no));
        symbol_lists.push((index_no, shapes, list));
    }

    let mut colours: Vec<f64> = (0..COLOUR_RANGE).map(f64::from).collect();
    colours.append(&mut visit.colours);
    // the classes' and the hatches' colours, as dxfGather.ts collects them
    for c in &classes {
        colours_of(c.get("attrs"), &mut colours);
    }
    for r in &resource_list {
        let hatch = r.get("hatch");
        if let Some(bg) = hatch.get("background").as_f64() {
            colours.push(bg);
        }
        for line in hatch.get("lines").as_arr().unwrap_or(&[]) {
            if let Some(c) = line.get("color").as_f64() {
                colours.push(c);
            }
        }
    }
    colours.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    colours.dedup_by(|a, b| a == b);
    // the colour table goes straight into the parsed gather (no Value per colour): the same keys and text gather_of reads
    let colour_css: Vec<(f64, &str)> = colours.iter().map(|&i| (i, doc.color_ref(i))).collect();

    // the dimensions' facts (dimensionOf): a dimension's record and its children, or null when there is none
    let mut dim_records: HashMap<GuidKey, usize> = HashMap::default();
    for i in 0..t.data.len() {
        if t.ty(i) == DIMENSION {
            dim_records.entry(t.guid_bytes(i)).or_insert(i);
        }
    }
    let mut dimensions: Vec<Value> = Vec::with_capacity(visit.dimension_ids.len());
    for id in &visit.dimension_ids {
        let facts = match guid_key(id).and_then(|k| dim_records.get(&k)) {
            Some(&i) => {
                let children: Vec<DimensionChild> = object_children(t, i).iter().map(|&c| DimensionChild { kind: f64::from(t.ty(c)), data: t.data[c] }).collect();
                dimension_facts_of(t.data[i], &children).unwrap_or(Value::Null)
            }
            None => Value::Null,
        };
        dimensions.push(Obj::new().set("id", id.as_str()).set("facts", facts).into());
    }

    // the placements (instancePlacement) of every instance the lists name: a top-level instance by its record in the
    // drawing's layers (the last one under its id), one in a definition by the record in that definition
    let mut top_recs: Option<HashMap<GuidKey, usize>> = None;
    let mut def_recs: HashMap<u64, HashMap<GuidKey, usize>> = HashMap::default();
    let mut placed: Vec<(String, String, Option<Affine>)> = Vec::with_capacity(visit.placements.len());
    for (symbol, id) in &visit.placements {
        let rec = match symbol {
            None => {
                if top_recs.is_none() {
                    let mut m = HashMap::default();
                    for w in walks_of(doc)?.iter() {
                        recs_by_id(doc, w, &mut m);
                    }
                    top_recs = Some(m);
                }
                guid_key(id).and_then(|k| top_recs.as_ref().and_then(|m| m.get(&k).copied()))
            }
            Some(s) => {
                let key = num_key(*s);
                if !def_recs.contains_key(&key) {
                    let Some(&rec) = doc.symbol_of.get(&(*s as u32)) else { continue };
                    let mut m = HashMap::default();
                    recs_by_id(doc, &walk_of_layer(doc, rec)?, &mut m);
                    def_recs.insert(key, m);
                }
                guid_key(id).and_then(|k| def_recs.get(&key).and_then(|m| m.get(&k).copied()))
            }
        };
        let at = placement_of(doc, rec)?;
        let symbol_key = match symbol {
            Some(s) => js::num_to_string(*s),
            None => String::new(),
        };
        placed.push((symbol_key, id.clone(), at));
    }

    // each reached definition's record in the parts (symbolDefs: every definition the drawing has, with its name)
    let mut symbol_defs: Vec<Value> = Vec::with_capacity(doc.symbol_order.len());
    for &(index, _) in &doc.symbol_order {
        let name = match doc.name_of.get(&index) {
            Some(n) => n.clone(),
            None => format!("Symbol {index}"),
        };
        symbol_defs.push(Obj::new().set("index", f64::from(index)).set("name", name).into());
    }

    // the viewports of each picked sheet layer, and each one's info (viewports, viewportIds, viewport)
    let mut viewports: Vec<Value> = Vec::new();
    let mut viewport_info: Vec<Value> = Vec::new();
    let mut views_of_sheets: Option<Views> = None;
    for layer in &picked {
        if layer.get("kind").as_str() != Some(SHEET) {
            continue;
        }
        let id = layer.get("id").as_str().unwrap_or("").to_string();
        if views_of_sheets.is_none() {
            views_of_sheets = Some(Views::new(doc)?);
        }
        let Some(views) = views_of_sheets.as_mut() else { return Err(handed("the sheet views were not made")) };
        let found = views.viewports(&id, &Boxes::Index(units.to_string()))?;
        let found_values: Vec<Value> = found.iter().map(view_value).collect();
        // each view's id is the one its value carries (ViewportView.id)
        let view_ids: Vec<String> = found_values.iter().map(|v| v.get("id").as_str().unwrap_or("").to_string()).collect();
        viewports.push(Obj::new().set("layer", id.as_str()).set("ids", viewport_ids(doc, &id)).set("views", Value::Arr(found_values)).into());
        for vid in &view_ids {
            let info = viewport(doc, lookup(doc), vid)?;
            viewport_info.push(Obj::new().set("id", vid.as_str()).set("info", info).into());
        }
    }

    let mut options_out = Obj::new();
    options_out = options_out.set("version", version);
    options_out = options_out.set("layerIds", if matches!(options.get("layerIds"), Value::Arr(_)) { options.get("layerIds").clone() } else { Value::Null });
    options_out = options_out.set("layersFrom", options.get("layersFrom").as_str().unwrap_or("layers"));
    options_out = options_out.set("symbols", options.get("symbols").as_str().unwrap_or("blocks"));

    let block_mode = options.get("symbols").as_str().unwrap_or("blocks") == "blocks";
    let model = model_of(doc, &layers, &picked, block_mode, meshes, symbols)?;
    // the objects stay out of the Value: they are parsed from the index's lists below, with no copy
    let g: Value = Obj::new()
        .set("options", options_out)
        .set("layers", Value::Arr(layers))
        .set("classes", Value::Arr(classes))
        .set("lineTypes", model_gather::line_types(doc)?)
        .set("resources", Value::Arr(resource_list))
        .set("symbolDefs", Value::Arr(symbol_defs))
        .set("colors", Value::Arr(Vec::new()))
        .set("objects", Value::Arr(Vec::new()))
        .set("symbols", Value::Arr(Vec::new()))
        .set("placements", Value::Arr(Vec::new()))
        .set("dimensionsKnown", true)
        .set("dimensions", Value::Arr(dimensions))
        .set("lights", Value::Arr(Vec::new()))
        .set("viewports", Value::Arr(viewports))
        .set("viewportInfo", Value::Arr(viewport_info))
        .set("model", model)
        .into();
    let mut parsed = gather_of(&g)?;
    for (id, list) in lists {
        parsed.objects.insert(id, objs_of_list(list)?);
    }
    for (index_no, shapes, list) in &symbol_lists {
        parsed.symbols.insert(num_key(*index_no), (objs_of_list(list)?, *shapes as f64));
    }
    for (symbol, id, at) in placed {
        parsed.placements.insert((symbol, id), at);
    }
    for (index, css) in colour_css {
        parsed.colors.insert(index, css);
    }
    report_of(&parsed)
}

/// The parts (and the report) of exportDxfParts for the held drawing (see the module comment).
pub fn export_op(input: &Value) -> R<Value> {
    let id = input.at(0).as_f64().ok_or_else(|| handed("the held id is not a number"))?;
    let Some(units) = input.at(1).as_str().map(str::to_string) else { return Err(handed("the drawing's units were not given")) };
    let options = input.at(2).clone();
    let warm_only = matches!(input.at(3), Value::Bool(true));
    with_collation_ranks(&options, || {
        with_doc(id, |doc| {
            if warm_only && !index_is_cheap(doc, &units) {
                return Err(handed("the module's object index of the drawing is neither built nor patchable"));
            }
            gate(doc, &options)
        })?;
        // the 3D model (doc.model3d()): built with the editor's turn steps, triangle limit and Parasolid answers, outside the
        // drawing's cache (the walk takes it). A body still queued for its answer is the editor's to decode, so it is handed over.
        let steps = options.get("turnSteps").as_f64().ok_or_else(|| handed("the turn steps were not given"))?;
        let max = options.get("csgLimit").as_f64().ok_or_else(|| handed("the triangle limit was not given"))?;
        let (meshes, queued) = crate::model3d_build::model3d_walk::held_meshes(id, max, steps, options.get("xt"))?;
        if !queued.is_empty() {
            return Err(handed("a Parasolid body the editor has not answered yet"));
        }
        // block mode: the definitions the layers' meshes place, and those they place in turn (symbolOf's order is made in
        // model_of, from these meshes), each walked once as buildSymbolModel3d walks it. Outside the drawing's cache.
        let mut symbols: BTreeMap<u32, Vec<Mesh>> = BTreeMap::new();
        if options.get("symbols").as_str().unwrap_or("blocks") == "blocks" {
            let mut todo: Vec<u32> = meshes.iter().filter_map(|m| m.instance.as_ref().map(|i| i.symbol as u32)).collect();
            while let Some(k) = todo.pop() {
                if symbols.contains_key(&k) {
                    continue;
                }
                let (ms, queued) = crate::model3d_build::model3d_walk::held_symbol_meshes(id, k, max, steps, options.get("xt"))?.unwrap_or_default();
                if !queued.is_empty() {
                    return Err(handed("a Parasolid body in a 3D symbol the editor has not answered yet"));
                }
                todo.extend(ms.iter().filter_map(|m| m.instance.as_ref().map(|i| i.symbol as u32)));
                symbols.insert(k, ms);
            }
        }
        with_doc(id, |doc| report(doc, &units, &options, meshes, symbols))
    })
}
