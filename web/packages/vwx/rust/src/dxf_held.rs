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
//!        version settled, and the editor's lightPlugins, turnSteps, csgLimit, xt and collation. With warmOnly, a drawing
//!        whose object index is neither built nor patchable is handed over.
//!   1117 exportDxfPartsQueued [heldId, units, options, warmOnly, stop?] -> [string[], [string, number][], queued[]]
//!        1115's answer and the bodies the 3D walk met that the editor's decoder has not answered (model3d_walk.rs's
//!        queued_value), which the editor queues (queueXt) as gatherDxf's model3d() would. 1115 hands such a drawing over;
//!        1117 writes it with those bodies' faces from their edges, as the TypeScript does until the decoder answers.
//!        `stop` (the export dialog's warm-up, in steps, each no longer than the warm-up was when 1115 handed the drawing
//!        over at its walk): 1 ends the call before the 3D walk when a body may wait for the decoder (may_queue), 2 at the
//!        first walk that queues one (the layers' meshes kept); either answers [null, null, queued]. The warm-up then
//!        builds the object index (op 1092) and walks (stop 2) in later idle moments, and the export makes the rest. With
//!        either, a drawing with a lighting device is handed over at the gate, as before the gate looked under the device.
//!
//! Scope. The module answers the gather for any drawing but one with a lighting device or a light plug-in the editor
//! registers (the gate below): the layers' and symbols' objects (model_index.rs's index and symbol_objects_of, a definition
//! indexed as its own layer), their drawable counts, each instance's matrix, with the colours, dimensions and definitions
//! they reach (dxfGather.ts's visit, breadth first), the 3D model (model3d_walk.rs's meshes, site models included, and
//! the 3D symbols placed as blocks) and the plain lights (held_lights.rs).
//!
//! A layer id the drawing doesn't have is findLayer's error (`unknown layer id: <id>`, as gatherDxf throws it), looked at
//! before the 3D model is built. What the module does not answer as the TypeScript would is handed over: a version the
//! writer doesn't write, a layer or symbol whose object list the index hands over, and (op 1115 only) a Parasolid body the
//! editor has not answered yet.
//!
//! Kept with the drawing (DxfCache, in the Doc's memo, so it goes whenever the records change): what an export reads
//! that its options don't change. The objects of each layer's list parsed once per object index (write_gather's
//! CachedObj), and of each symbol definition; the line types, resources (by the collation sent), symbol definitions,
//! the dimensions' and instances' records by id; the 3D meshes (by turn steps, triangle limit and Parasolid answers) and
//! the lights; the gate's answer (by the light plug-ins sent). The TypeScript keeps the same between exports (the Model's
//! index, model3d and lights3d caches), so a warm export there reads them too.

use rodeo_format::Value;
use std::cell::{OnceCell, RefCell};
use std::collections::BTreeMap;
use std::rc::Rc;
use crate::fast_map::{FxHashMap as HashMap, FxHashSet as HashSet};

use crate::dxf_write::write_file::report_of;
use crate::dxf_write::write_text::lower_key_check;
use crate::dxf_write::write_gather::{gather_of_lists, num_key, CachedObj, Colours, GatherLists, Model, ModelObj, Piece};
use crate::encode::read_instance_placement;
use crate::model3d_build::model3d_walk::{queued_value, Mesh, Queued};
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
use rodeo_format::{js, Obj};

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
/// PLUGIN (86): a plug-in object. A lighting device (lightingDevice.ts) that holds a light object builds its light from its
/// parameters (deviceLights), and a light the TypeScript registers (its name comes in the options as lightPlugins) builds a
/// light; these are gated. A lighting device with no light object under it gives no light (buildLights3d passes a plug-in
/// its `lit` finds nothing in), so it routes: held_lights.rs passes it the same way. A site model (DTM6)
/// builds its terrain in the 3D walk (model3d_walk.rs's SITE_MODEL branch), so it routes. Any other plug-in holds its lights
/// as the walk finds them (held_lights.rs), and a LIGHT (81) record is held_lights.rs's own.
const PLUGIN_TYPE: u32 = 86;
/// The lighting devices' plug-in names, lower case (lightingDevice.ts's DEVICE_PLUGINS).
const DEVICE_PLUGINS: [&str; 3] = ["lighting device", "light instrument", "lighting instrument"];

/// Why plugin `i` is gated, as the hand-over's reason, or None when it is not.
pub(crate) fn plugin_reason_of(doc: &Doc, i: usize, light_plugins: &[String]) -> R<Option<String>> {
    let name = doc.plugin_name(i)?;
    let Some(name) = name.as_deref() else { return Ok(None) };
    if light_plugins.iter().any(|p| p == name) {
        return Ok(Some("plug-in light".to_string()));
    }
    if DEVICE_PLUGINS.contains(&name.to_lowercase().as_str()) && holds_light(doc, i, &mut HashSet::default())? {
        return Ok(Some("lighting device".to_string()));
    }
    Ok(None)
}

/// The LIGHT record type (81).
const LIGHT_TYPE: u32 = 81;
/// A symbol instance's definition index, u16 at 0x8e (model3d.ts's SYMBOL_INDEX_AT).
const SYMBOL_INDEX_AT: usize = 0x8e;

/// Whether a LIGHT record is anywhere under record `r`: in what it holds, at any depth, and in the definitions its symbol
/// instances place (each looked in once: `seen`). More than buildLights3d's `lit` finds (that skips some kinds of holder
/// and stops at a depth), so a device it says no for gives no light in the TypeScript either.
fn holds_light(doc: &Doc, r: usize, seen: &mut HashSet<usize>) -> R<bool> {
    let t = &doc.tree;
    for &c in t.children(r) {
        let ty = t.ty(c);
        if ty == LIGHT_TYPE {
            return Ok(true);
        }
        if ty == SYMBOL {
            let index = u32::from(crate::dview::u16(t.data[c], SYMBOL_INDEX_AT)?);
            if let Some(&def) = doc.symbol_of.get(&index) {
                if seen.insert(def) && holds_light(doc, def, seen)? {
                    return Ok(true);
                }
            }
        }
        if !t.children(c).is_empty() && holds_light(doc, c, seen)? {
            return Ok(true);
        }
    }
    Ok(false)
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

/// A 3D locus's and a 3D polygon's types, which keep heights of their own in plan (dxfGather.ts's raisedOf).
const LOCUS3D_TYPE: f64 = 9.0;
const POLY3D_TYPE: f64 = 25.0;

/// pointHeightsOf: the heights of a 3D locus's or 3D polygon's points in the model, or None for a record that doesn't hold its
/// points and for one all at 0.
fn heights_of(doc: &Doc, rec: usize) -> R<Option<Vec<f64>>> {
    let d = doc.tree.data[rec];
    let Some(p) = crate::encode::points3d(d, doc.tree.ty(rec))? else { return Ok(None) };
    let z = (0..p.n).map(|i| crate::dview::f64(d, p.at + p.size * i + 16)).collect::<R<Vec<f64>>>()?;
    Ok(if z.iter().all(|v| v.is_finite()) && z.iter().any(|&v| v != 0.0) { Some(z) } else { None })
}

/// A record's guid as a map key (Tree::guid_bytes): no String per record.
type GuidKey = [u8; 36];

/// The key of an id that is a guid (36 bytes); None for anything else, which no record has.
fn guid_key(id: &str) -> Option<GuidKey> {
    id.as_bytes().try_into().ok()
}

/// An object list (a layer's or a symbol definition's) parsed once, with what dxfGather.ts's visit reads of it: the
/// colours its objects name (a set: the colour table is a map), its dimensions and its symbol instances, in list order.
struct ListObjs {
    objs: Vec<CachedObj>,
    colours: Vec<f64>,
    /// the objects that are dimensions (by place in `objs`)
    dims: Vec<usize>,
    /// the symbol instances: each one's place in `objs` and the definition index it places
    insts: Vec<(usize, f64)>,
    /// the 3D loci and 3D polygons held by nothing but groups (raisedOf's), by place in `objs`
    loose3d: Vec<usize>,
}

impl ListObjs {
    /// The list's objects as the writer reads them (the index hands a list with a marker over, as no_markers did).
    fn of(list: &[Value], what: &str) -> R<ListObjs> {
        if let Some(o) = list.iter().find(|o| matches!(o.get("handOver"), Value::Bool(true))) {
            return Err(handed(&format!("{what} hands over an object of type {}", o.get("type").as_f64().unwrap_or(-1.0))));
        }
        let mut colours = Vec::new();
        let mut dims = Vec::new();
        let mut insts = Vec::new();
        for (k, o) in list.iter().enumerate() {
            colours_of(o.get("attrs"), &mut colours);
            if o.get("type").as_f64() == Some(f64::from(DIMENSION)) {
                dims.push(k);
            }
            if o.get("kind").as_str() == Some("symbol") {
                if let Some(index) = o.get("symbol").as_f64() {
                    insts.push((k, index));
                }
            }
        }
        // the colour table is a map: each colour once is the same table
        colours.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
        colours.dedup_by(|a, b| num_key(*a) == num_key(*b));
        let mut by_id: HashMap<&str, &Value> = HashMap::default();
        let mut loose3d = Vec::new();
        for (k, o) in list.iter().enumerate() {
            if !matches!(o.get("type").as_f64(), Some(LOCUS3D_TYPE | POLY3D_TYPE)) {
                continue;
            }
            let mut up = o.get("parentId").as_str();
            while let Some(id) = up {
                if by_id.is_empty() {
                    by_id.extend(list.iter().map(|x| (x.get("id").as_str().unwrap_or(""), x)));
                }
                match by_id.get(id) {
                    Some(p) if p.get("type").as_f64() == Some(f64::from(GROUP_TYPE)) => up = p.get("parentId").as_str(),
                    _ => break,
                }
            }
            if up.is_none() {
                loose3d.push(k);
            }
        }
        let objs = list.iter().map(CachedObj::of).collect::<R<Vec<_>>>()?;
        Ok(ListObjs { objs, colours, dims, insts, loose3d })
    }
}

/// The 3D model's meshes for one set of the editor's inputs (turn steps, triangle limit, Parasolid answers): the layers'
/// meshes, and in block mode the meshes of each definition they place (None until block mode asks for them).
struct Held3d {
    steps: f64,
    max: f64,
    xt: Value,
    meshes: Vec<Mesh>,
    symbols: Option<BTreeMap<u32, Vec<Mesh>>>,
}

/// What exports of the held drawing keep between them (see the module comment). In the Doc's memo, so it lives as long as
/// the records it was read from.
#[derive(Default)]
pub struct DxfCache {
    /// the light plug-ins the gate was asked with, and its answer
    gate: RefCell<Option<(Vec<String>, Option<String>)>>,
    line_types: OnceCell<R<Vec<Value>>>,
    symbol_defs: OnceCell<Vec<Value>>,
    /// the collation the resources were sorted by, and the resources
    resources: RefCell<Option<(Value, Rc<Vec<Value>>)>>,
    /// the object index the lists were parsed from, and each layer's list, parsed when first asked
    #[allow(clippy::type_complexity)]
    index: RefCell<Option<(Rc<Vec<R<Vec<Value>>>>, Vec<Option<R<Rc<ListObjs>>>>)>>,
    /// each symbol definition's list (by its record), with the units it was indexed in, and its drawable count
    #[allow(clippy::type_complexity)]
    symbols: RefCell<HashMap<usize, (String, R<Rc<(ListObjs, usize)>>)>>,
    /// each dimension's record by id (the first under it)
    dim_records: OnceCell<HashMap<GuidKey, usize>>,
    /// the record of each walked object by id (the last under it), as the index's recs keep them
    top_recs: OnceCell<R<Rc<HashMap<GuidKey, usize>>>>,
    /// the same within each symbol definition (by its record)
    def_recs: RefCell<HashMap<usize, R<Rc<HashMap<GuidKey, usize>>>>>,
    three: RefCell<Option<Rc<Held3d>>>,
    lights: RefCell<Option<Rc<Vec<Value>>>>,
}

/// The held drawing's DxfCache (made on first use).
fn cache_of(doc: &Doc) -> Rc<DxfCache> {
    doc.memo.dxf.get_or_init(|| Rc::new(DxfCache::default())).clone()
}

impl DxfCache {
    fn line_types(&self, doc: &Doc) -> R<&[Value]> {
        let v = self.line_types.get_or_init(|| match model_gather::line_types(doc)? {
            Value::Arr(a) => Ok(a),
            _ => Err(handed("the line types are not a list")),
        });
        match v {
            Ok(a) => Ok(a),
            Err(e) => Err(e.clone()),
        }
    }

    /// symbolDefs: every definition the drawing has, with its name.
    fn symbol_defs(&self, doc: &Doc) -> &[Value] {
        self.symbol_defs.get_or_init(|| {
            let mut out: Vec<Value> = Vec::with_capacity(doc.symbol_order.len());
            for &(index, _) in &doc.symbol_order {
                let name = match doc.name_of.get(&index) {
                    Some(n) => n.clone(),
                    None => format!("Symbol {index}"),
                };
                out.push(Obj::new().set("index", f64::from(index)).set("name", name).into());
            }
            out
        })
    }

    /// The resources as the DXF gather lists them, in the order the editor's collation gives (sent in `options`).
    fn resources(&self, doc: &Doc, options: &Value) -> R<Rc<Vec<Value>>> {
        let collation = options.get("collation");
        if let Some((key, list)) = self.resources.borrow().as_ref() {
            if key == collation {
                return Ok(list.clone());
            }
        }
        let list: Rc<Vec<Value>> = Rc::new(resources_for_dxf(doc)?.iter().map(|r| r.to_value()).collect());
        *self.resources.borrow_mut() = Some((collation.clone(), list.clone()));
        Ok(list)
    }

    /// Layer `k`'s list of the object index `index`, parsed (kept while the index is the same one).
    fn layer_list(&self, index: &Rc<Vec<R<Vec<Value>>>>, k: usize) -> R<Rc<ListObjs>> {
        let mut slot = self.index.borrow_mut();
        let fresh = !matches!(slot.as_ref(), Some((built, _)) if Rc::ptr_eq(built, index));
        if fresh {
            *slot = Some((index.clone(), vec![None; 0]));
            if let Some((_, lists)) = slot.as_mut() {
                lists.resize_with(index.len(), || None);
            }
        }
        let Some((_, lists)) = slot.as_mut() else { return Err(handed("the parsed lists were not made")) };
        if lists[k].is_none() {
            lists[k] = Some(match &index[k] {
                Ok(objs) => ListObjs::of(objs, "a layer's object list").map(Rc::new),
                Err(e) => Err(list_error(e, "a layer's object list")),
            });
        }
        match &lists[k] {
            Some(Ok(l)) => Ok(l.clone()),
            Some(Err(e)) => Err(e.clone()),
            None => Err(handed("a layer's list was not parsed")),
        }
    }

    /// Symbol definition `rec`'s list (indexed as a layer of its own) and its drawables' count (symbolObjects, symbolShapes).
    fn symbol_list(&self, doc: &Doc, rec: usize, units: &str) -> R<Rc<(ListObjs, usize)>> {
        if let Some((u, got)) = self.symbols.borrow().get(&rec) {
            if u == units {
                return got.clone();
            }
        }
        let made = (|| {
            let list = symbol_objects_of(doc, rec, Some(units)).map_err(|e| list_error(&e, "a symbol's object list"))?;
            let parsed = ListObjs::of(&list, "a symbol's object list")?;
            let shapes = symbol_shape_count(doc, rec)?;
            Ok(Rc::new((parsed, shapes)))
        })();
        self.symbols.borrow_mut().insert(rec, (units.to_string(), made.clone()));
        made
    }

    fn dim_records(&self, t: &Tree) -> &HashMap<GuidKey, usize> {
        self.dim_records.get_or_init(|| {
            let mut out: HashMap<GuidKey, usize> = HashMap::default();
            for i in 0..t.data.len() {
                if t.ty(i) == DIMENSION {
                    out.entry(t.guid_bytes(i)).or_insert(i);
                }
            }
            out
        })
    }

    fn top_recs(&self, doc: &Doc) -> R<Rc<HashMap<GuidKey, usize>>> {
        self.top_recs
            .get_or_init(|| {
                let mut m = HashMap::default();
                for w in walks_of(doc)?.iter() {
                    recs_by_id(doc, w, &mut m);
                }
                Ok(Rc::new(m))
            })
            .clone()
    }

    fn def_recs(&self, doc: &Doc, rec: usize) -> R<Rc<HashMap<GuidKey, usize>>> {
        if let Some(got) = self.def_recs.borrow().get(&rec) {
            return got.clone();
        }
        let made = walk_of_layer(doc, rec).map(|w| {
            let mut m = HashMap::default();
            recs_by_id(doc, &w, &mut m);
            Rc::new(m)
        });
        self.def_recs.borrow_mut().insert(rec, made.clone());
        made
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

/// What dxfGather.ts's visit collects from the object lists: their dimensions (each once, in order), each symbol instance's
/// placement (the list's symbol, or None at the top level, and the instance's id) and each definition those instances place,
/// reached once, in the order they were reached (`queue`). The colours go straight into the table.
#[derive(Default)]
struct Visit {
    dimension_ids: Vec<String>,
    dimension_seen: HashSet<String>,
    placements: Vec<(Option<f64>, String)>,
    reached: HashSet<u64>,
    queue: Vec<f64>,
}

impl Visit {
    fn list(&mut self, list: &ListObjs, symbol: Option<f64>) {
        for &k in &list.dims {
            let oid = list.objs[k].id.as_str();
            if !self.dimension_seen.contains(oid) {
                self.dimension_seen.insert(oid.to_string());
                self.dimension_ids.push(oid.to_string());
            }
        }
        for &(k, index) in &list.insts {
            self.placements.push((symbol, list.objs[k].id.clone()));
            if self.reached.insert(num_key(index)) {
                self.queue.push(index);
            }
        }
    }
}

/// The layers an export takes, as pickLayers does: the layers of layerIds in the order given (findLayer), each once; or all.
fn picked_layers<'v>(all: &'v [Value], layer_ids: &Value) -> R<Vec<&'v Value>> {
    let picked: Vec<&Value> = match layer_ids {
        Value::Arr(ids) => {
            let mut out = Vec::with_capacity(ids.len());
            for id in ids {
                let id = id.as_str().ok_or_else(|| handed("a layer id that is not a string"))?;
                let layer = all.iter().find(|l| l.get("id").as_str() == Some(id)).ok_or_else(|| format!("unknown layer id: {id}"))?;
                out.push(layer);
            }
            out
        }
        _ => all.iter().collect(),
    };
    // new Map(picked.map(l => [l.id, l])) keeps each id once, where it first came
    let mut seen: Vec<&str> = Vec::with_capacity(picked.len());
    let mut once = Vec::with_capacity(picked.len());
    for l in picked {
        let id = l.get("id").as_str().unwrap_or("");
        if !seen.contains(&id) {
            seen.push(id);
            once.push(l);
        }
    }
    Ok(once)
}

/// The record of each walked object under an id: the last one under it, as the index's recs keep them.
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

/// Whether the drawing has a lighting device, lit or not (the gate's test before it looked under the device). The warm-up
/// (op 1117's stop) hands such a drawing over where it did then, at the gate: building its index or making its export in the
/// warm-up would block the dialog longer than handing over did (a made-up drawing of 20,000 objects: 14 ms then, the index
/// alone 24). Its export then goes to the TypeScript unless the index is built by then (the warm gate).
fn has_device(doc: &Doc) -> R<bool> {
    let t = &doc.tree;
    for i in 0..t.data.len() {
        if t.ty(i) == PLUGIN_TYPE {
            if let Some(name) = doc.plugin_name(i)?.as_deref() {
                if DEVICE_PLUGINS.contains(&name.to_lowercase().as_str()) {
                    return Ok(true);
                }
            }
        }
    }
    Ok(false)
}

/// The gate: what the module leaves to the TypeScript whatever the layers (a version it doesn't write, and a lighting device
/// or a light plug-in the editor registers). The plug-ins' answer is kept for the light plug-ins it was asked with.
fn gate(doc: &Doc, cache: &DxfCache, options: &Value) -> R<()> {
    let version = options.get("version").as_str().ok_or_else(|| handed("the version is not a string"))?;
    if !VERSIONS.contains(&version) {
        return Err(handed("a DXF version the writer doesn't write"));
    }
    let light_plugins: Vec<String> = match options.get("lightPlugins") {
        Value::Arr(names) => names.iter().map(|n| n.as_str().unwrap_or("").to_string()).collect(),
        _ => Vec::new(),
    };
    if let Some((asked, reason)) = cache.gate.borrow().as_ref() {
        if *asked == light_plugins {
            return match reason {
                Some(r) => Err(handed(r)),
                None => Ok(()),
            };
        }
    }
    let t = &doc.tree;
    let mut reason = None;
    for i in 0..t.data.len() {
        if t.ty(i) == PLUGIN_TYPE {
            if let Some(r) = plugin_reason_of(doc, i, &light_plugins)? {
                reason = Some(r);
                break;
            }
        }
    }
    *cache.gate.borrow_mut() = Some((light_plugins, reason.clone()));
    match reason {
        Some(r) => Err(handed(&r)),
        None => Ok(()),
    }
}

/// An object the model holds (scene3d.ts's ModelObject): its class and pieces, or the placement of a symbol definition.
struct ObjOut<'m> {
    class: String,
    /// colour and triangles (9 floats each), in walk order
    pieces: Vec<Piece<'m>>,
    /// the made index of the placed definition, and its placement (12 numbers)
    instance: Option<(usize, [f64; 12])>,
}

/// The model being built: the objects, the definitions made (symbolOf's cache: a definition is made the first time it is
/// placed, its own placements first), and the meshes of each definition.
struct ModelBuild<'m> {
    block_mode: bool,
    symbols: Option<&'m BTreeMap<u32, Vec<Mesh>>>,
    objs: Vec<ObjOut<'m>>,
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
fn gather<'m>(model: &mut ModelBuild<'m>, doc: &Doc, meshes: &'m [Mesh], in_scope: &dyn Fn(&str) -> bool, class_of: &dyn Fn(&str) -> R<String>) -> R<Vec<(&'m str, usize)>> {
    let mut by_id: HashMap<&'m str, usize> = HashMap::default();
    let mut made = Vec::new();
    for m in meshes {
        if m.triangles.len() < 9 {
            continue;
        }
        let id: &'m str = m.part_id.as_deref().unwrap_or(&m.object_id);
        let k = match by_id.get(id) {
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
                model.objs.push(ObjOut { class: class_of(id)?, pieces: Vec::new(), instance });
                let k = model.objs.len() - 1;
                by_id.insert(id, k);
                made.push((m.layer_id.as_str(), k));
                k
            }
        };
        if model.objs[k].instance.is_none() {
            model.objs[k].pieces.push(Piece { color: m.color.clone(), opacity: m.opacity, triangles: &m.triangles });
        }
    }
    Ok(made)
}

/// symbolOf (scene3d.ts): the made index of the definition `index`, made the first time it is placed, or None for one with
/// no 3D (or none in the drawing).
fn symbol_of(model: &mut ModelBuild<'_>, doc: &Doc, index: u32) -> R<Option<usize>> {
    if let Some(&at) = model.at.get(&index) {
        return Ok(at);
    }
    model.at.insert(index, None);
    let Some(&def) = doc.symbol_of.get(&index) else { return Ok(None) };
    let meshes: &[Mesh] = match model.symbols.and_then(|s| s.get(&index)) {
        Some(v) => v,
        None => &[],
    };
    let mut members: HashMap<String, usize> = HashMap::default();
    def_members(&doc.tree, def, &mut members);
    let class_of = |id: &str| Ok(members.get(id).map_or_else(|| "None".to_string(), |&c| class_name_of(doc, c)));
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

/// An object for the writer: its class and pieces, or its instance (the made index of its definition and the placement),
/// with no pieces.
fn model_obj<'m>(o: &mut ObjOut<'m>) -> ModelObj<'m> {
    ModelObj {
        class_name: std::mem::take(&mut o.class),
        pieces: std::mem::take(&mut o.pieces),
        instance: o.instance.map(|(symbol, matrix)| (symbol as f64, matrix.to_vec())),
    }
}

/// The model the writer reads (scene3d.ts's modelOf): the layers' objects in the drawing's order and, in block mode, the
/// symbol definitions the objects place (made in the order modelOf makes them). `three` holds the layers' meshes and the
/// meshes of each definition they place, and of those the definitions place (held_symbol_meshes), so nothing is walked here.
fn model_of<'m>(doc: &Doc, cache: &DxfCache, layers: &[Value], picked: &[&Value], block_mode: bool, three: &'m Held3d) -> R<Model<'m>> {
    let mut model = ModelBuild { block_mode, symbols: three.symbols.as_ref(), objs: Vec::new(), made: Vec::new(), at: HashMap::default() };
    if three.meshes.is_empty() {
        return Ok(Model { layers: Vec::new(), symbols: Vec::new() });
    }
    let layer_ids: HashSet<&str> = picked.iter().map(|l| l.get("id").as_str().unwrap_or("")).collect();
    // the classes of the layers' objects: the object records of the drawing's walks, by id
    let recs = cache.top_recs(doc)?;
    let class_of = |id: &str| Ok(guid_key(id).and_then(|k| recs.get(&k)).map_or_else(|| "None".to_string(), |&c| class_name_of(doc, c)));
    let made = gather(&mut model, doc, &three.meshes, &|l| layer_ids.contains(l), &class_of)?;

    let mut layer_objs: Vec<(&str, Vec<usize>)> = Vec::new();
    let mut layer_pos: HashMap<&str, usize> = HashMap::default();
    for (lid, k) in made {
        let li = match layer_pos.get(lid) {
            Some(&li) => li,
            None => {
                layer_objs.push((lid, Vec::new()));
                layer_pos.insert(lid, layer_objs.len() - 1);
                layer_objs.len() - 1
            }
        };
        layer_objs[li].1.push(k);
    }
    let order: HashMap<&str, usize> = layers.iter().enumerate().map(|(i, l)| (l.get("id").as_str().unwrap_or(""), i)).collect();
    layer_objs.sort_by_key(|(id, _)| order.get(id).map_or(-1, |&i| i as i64));
    let mut out = Vec::with_capacity(layer_objs.len());
    for (id, list) in layer_objs {
        let objects: Vec<ModelObj> = list.into_iter().map(|k| model_obj(&mut model.objs[k])).collect();
        out.push((id.to_string(), objects));
    }
    let mut syms = Vec::with_capacity(model.made.len());
    for (name, list) in std::mem::take(&mut model.made) {
        let objects: Vec<ModelObj> = list.into_iter().map(|k| model_obj(&mut model.objs[k])).collect();
        syms.push((name, objects));
    }
    Ok(Model { layers: out, symbols: syms })
}

/// The class index of record `i` (its class in the drawing's name table: the u32 at 0x20).
fn class_index_of(doc: &Doc, i: usize) -> u32 {
    let d = doc.tree.data[i];
    u32::from_le_bytes([d[CLASS_AT], d[CLASS_AT + 1], d[CLASS_AT + 2], d[CLASS_AT + 3]])
}

/// The gather (dxfGather.ts's DxfGather) of the held drawing, as the writer reads it, and the file's parts and report from it.
/// The lists the drawing keeps (layers, classes, line types, resources, definitions) are borrowed from the cache, each object
/// list is parsed once per object index (DxfCache), and the 3D model and lights come in kept (export_op).
fn report(doc: &Doc, cache: &DxfCache, units: &str, options: &Value, three: &Held3d, lights: &[Value]) -> R<Value> {
    let version = options.get("version").as_str().ok_or_else(|| handed("the version is not a string"))?;
    let t = &doc.tree;

    let lists = model_gather::lists(doc).map_err(|e| list_error(&e, "the layers and classes"))?;
    let (layers, classes) = (&lists.0, &lists.1);
    let resource_list = cache.resources(doc, options)?;
    let picked = picked_layers(layers, options.get("layerIds"))?;

    // the object index of every layer, by the layer's record order (index_of), and each picked layer's list from it
    let index = index_of(doc, Some(units));
    let mut layer_lists: Vec<(&str, Rc<ListObjs>)> = Vec::with_capacity(picked.len());
    let mut visit = Visit::default();
    let mut colours = Colours::default();
    colours.reserve_dense(COLOUR_RANGE as usize);
    for i in 0..COLOUR_RANGE {
        let i = f64::from(i);
        colours.insert(i, doc.color_ref(i));
    }
    for layer in &picked {
        let id = layer.get("id").as_str().unwrap_or("");
        let key = guid_key(id);
        let k = (0..doc.layer_recs.len()).find(|&k| key.is_some_and(|g| t.guid_bytes(doc.layer_recs[k]) == g)).ok_or_else(|| handed("a picked layer the index doesn't have"))?;
        let list = cache.layer_list(&index, k)?;
        visit.list(&list, None);
        for &c in &list.colours {
            colours.insert(c, doc.color_ref(c));
        }
        layer_lists.push((id, list));
    }
    // the symbol definitions the picked objects place, and those they place (dxfGather.ts's queue, breadth first): each is
    // indexed as a layer of its own, and its drawables counted (symbolObjects, symbolShapes); an index the drawing doesn't have is
    // not a definition and is skipped, as the gather skips it
    let mut symbol_lists: Vec<(f64, Rc<(ListObjs, usize)>)> = Vec::new();
    let mut head = 0;
    while head < visit.queue.len() {
        let index_no = visit.queue[head];
        head += 1;
        let key = index_no as u32;
        let Some(&rec) = (if f64::from(key) == index_no { doc.symbol_of.get(&key) } else { None }) else { continue };
        let got = cache.symbol_list(doc, rec, units)?;
        visit.list(&got.0, Some(index_no));
        for &c in &got.0.colours {
            colours.insert(c, doc.color_ref(c));
        }
        symbol_lists.push((index_no, got));
    }

    // the classes' and the hatches' colours, as dxfGather.ts collects them
    let mut more: Vec<f64> = Vec::new();
    for c in classes.iter() {
        colours_of(c.get("attrs"), &mut more);
    }
    for r in resource_list.iter() {
        let hatch = r.get("hatch");
        if let Some(bg) = hatch.get("background").as_f64() {
            more.push(bg);
        }
        for line in hatch.get("lines").as_arr().unwrap_or(&[]) {
            if let Some(c) = line.get("color").as_f64() {
                more.push(c);
            }
        }
    }
    for c in more {
        colours.insert(c, doc.color_ref(c));
    }

    // the dimensions' facts (dimensionOf): a dimension's record and its children, or null when there is none
    let mut dimensions: Vec<Value> = Vec::with_capacity(visit.dimension_ids.len());
    if !visit.dimension_ids.is_empty() {
        let dim_records = cache.dim_records(t);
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
    }

    // the placements (instancePlacement) of every instance the lists name: a top-level instance by its record in the
    // drawing's layers (the last one under its id), one in a definition by the record in that definition
    let mut placed: Vec<(String, String, Option<Affine>)> = Vec::with_capacity(visit.placements.len());
    for (symbol, id) in &visit.placements {
        let rec = match symbol {
            None => {
                let m = cache.top_recs(doc)?;
                guid_key(id).and_then(|k| m.get(&k).copied())
            }
            Some(s) => {
                let Some(&def) = doc.symbol_of.get(&(*s as u32)) else { continue };
                let m = cache.def_recs(doc, def)?;
                guid_key(id).and_then(|k| m.get(&k).copied())
            }
        };
        let at = placement_of(doc, rec)?;
        let symbol_key = match symbol {
            Some(s) => js::num_to_string(*s),
            None => String::new(),
        };
        placed.push((symbol_key, id.clone(), at));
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

    let options_out: Value = Obj::new()
        .set("version", version)
        .set("layerIds", if matches!(options.get("layerIds"), Value::Arr(_)) { options.get("layerIds").clone() } else { Value::Null })
        .set("layersFrom", options.get("layersFrom").as_str().unwrap_or("layers"))
        .set("symbols", options.get("symbols").as_str().unwrap_or("blocks"))
        .into();

    let block_mode = options.get("symbols").as_str().unwrap_or("blocks") == "blocks";
    let model = model_of(doc, cache, layers, &picked, block_mode, three)?;
    let mut parsed = gather_of_lists(GatherLists {
        options: &options_out,
        layers,
        classes,
        line_types: cache.line_types(doc)?,
        resources: &resource_list,
        symbol_defs: cache.symbol_defs(doc),
        dimensions_known: true,
        dimensions: &dimensions,
        viewports: &viewports,
        viewport_info: &viewport_info,
    })?;
    // the layers a viewport on any sheet shows, picked or not (dxfGather.ts's shownInViewportOf), in the order first met
    for layer in layers.iter() {
        if layer.get("kind").as_str() != Some(SHEET) {
            continue;
        }
        let id = layer.get("id").as_str().unwrap_or("").to_string();
        if views_of_sheets.is_none() {
            views_of_sheets = Some(Views::new(doc)?);
        }
        let Some(views) = views_of_sheets.as_mut() else { return Err(handed("the sheet views were not made")) };
        for v in views.viewports(&id, &Boxes::Index(units.to_string()))? {
            let value = view_value(&v);
            for l in value.get("layers").as_arr().unwrap_or(&[]) {
                let lid = l.get("id").as_str().unwrap_or("");
                if l.get("visibility").as_str() != Some("hidden") && !parsed.shown_in_viewport.iter().any(|x| x == lid) {
                    parsed.shown_in_viewport.push(lid.to_string());
                }
            }
        }
    }
    // the heights of what stands off the ground on the design layers picked (raisedOf)
    for (layer, (_, list)) in picked.iter().zip(&layer_lists) {
        if layer.get("kind").as_str() != Some("design") || list.loose3d.is_empty() {
            continue;
        }
        let recs = cache.top_recs(doc)?;
        for &k in &list.loose3d {
            let id = &list.objs[k].id;
            if let Some(&rec) = guid_key(id).and_then(|key| recs.get(&key)) {
                if let Some(z) = heights_of(doc, rec)? {
                    parsed.raised.insert(id.clone(), z);
                }
            }
        }
    }
    for (id, list) in &layer_lists {
        parsed.objects.insert(id.to_string(), list.objs.iter().map(CachedObj::obj).collect());
    }
    for (index_no, got) in &symbol_lists {
        parsed.symbols.insert(num_key(*index_no), (got.0.objs.iter().map(CachedObj::obj).collect(), got.1 as f64));
    }
    for (symbol, id, at) in placed {
        parsed.placements.insert((symbol, id), at);
    }
    parsed.colors = colours;
    parsed.lights = lights.iter().collect();
    parsed.model = model;
    report_of(&parsed)
}

/// The 3D model's meshes for the editor's inputs in `options`, kept with the drawing for the same inputs (Held3d): the
/// layers' meshes (doc.model3d()) and, in block mode, the definitions they place and those those place, each walked once as
/// buildSymbolModel3d walks it. Outside the drawing's Doc (the walk takes it). A body still queued for its answer is the
/// editor's to decode, so it is handed over (and nothing is kept).
///
/// With `queued` (op 1117), a body still queued is not handed over: it is pushed there for the editor to queue (queueXt, as
/// gatherDxf's model3d() would queue it), and the export goes on with the body's faces from its edges, as the TypeScript's
/// does until the decoder answers it. With `stop` too (the export dialog's warm-up), the walk stops at the first walk that
/// queues a body (the layers', or a placed definition's), as op 1115 stops there to hand the drawing over: the layers'
/// meshes are kept (without the definitions'), and None is answered, so the warm-up costs no more than it did when it
/// handed over, and the export walks the rest.
fn three_of(id: f64, cache: &DxfCache, options: &Value, block_mode: bool, mut queued: Option<&mut Vec<Queued>>, stop: bool) -> R<Option<Rc<Held3d>>> {
    let steps = options.get("turnSteps").as_f64().ok_or_else(|| handed("the turn steps were not given"))?;
    let max = options.get("csgLimit").as_f64().ok_or_else(|| handed("the triangle limit was not given"))?;
    let xt = options.get("xt");
    // taken out while it is looked at, so a model kept without its symbols can take them without a copy
    let kept = cache.three.borrow_mut().take();
    let base = match kept {
        Some(t) if t.steps.to_bits() == steps.to_bits() && t.max.to_bits() == max.to_bits() && t.xt == *xt => {
            if !block_mode || t.symbols.is_some() {
                *cache.three.borrow_mut() = Some(t.clone());
                return Ok(Some(t));
            }
            t
        }
        _ => {
            let (meshes, waiting) = crate::model3d_build::model3d_walk::held_meshes(id, max, steps, xt)?;
            let some = !waiting.is_empty();
            if some {
                match queued.as_deref_mut() {
                    Some(q) => q.extend(waiting),
                    None => return Err(handed("a Parasolid body the editor has not answered yet")),
                }
            }
            let base = Rc::new(Held3d { steps, max, xt: xt.clone(), meshes, symbols: None });
            if some && stop {
                *cache.three.borrow_mut() = Some(base);
                return Ok(None);
            }
            base
        }
    };
    let built = if block_mode && base.symbols.is_none() {
        let mut symbols: BTreeMap<u32, Vec<Mesh>> = BTreeMap::new();
        let mut todo: Vec<u32> = base.meshes.iter().filter_map(|m| m.instance.as_ref().map(|i| i.symbol as u32)).collect();
        while let Some(k) = todo.pop() {
            if symbols.contains_key(&k) {
                continue;
            }
            let (ms, waiting) = crate::model3d_build::model3d_walk::held_symbol_meshes(id, k, max, steps, xt)?.unwrap_or_default();
            if !waiting.is_empty() {
                match queued.as_deref_mut() {
                    Some(q) => q.extend(waiting),
                    None => return Err(handed("a Parasolid body in a 3D symbol the editor has not answered yet")),
                }
                if stop {
                    // the layers' meshes kept; the definitions are walked again by the export (their bodies' faces kept
                    // in the walk's memo)
                    *cache.three.borrow_mut() = Some(base);
                    return Ok(None);
                }
            }
            todo.extend(ms.iter().filter_map(|m| m.instance.as_ref().map(|i| i.symbol as u32)));
            symbols.insert(k, ms);
        }
        // the only holder now (the cache's was taken above, an earlier export's has gone), so this moves the meshes
        let base = Rc::try_unwrap(base).map_err(|_| handed("the kept 3D model is still held"))?;
        Rc::new(Held3d { symbols: Some(symbols), ..base })
    } else {
        base
    };
    *cache.three.borrow_mut() = Some(built.clone());
    Ok(Some(built))
}

/// The drawing's lights (lights3d): the plain ones, through the design layers (held_lights.rs), kept with the drawing.
fn lights_of(id: f64, cache: &DxfCache) -> R<Rc<Vec<Value>>> {
    if let Some(l) = cache.lights.borrow().as_ref() {
        return Ok(l.clone());
    }
    let lights = Rc::new(crate::model3d_build::model3d_walk::held_lights(id)?);
    *cache.lights.borrow_mut() = Some(lights.clone());
    Ok(lights)
}

/// The parts (and the report) of exportDxfParts for the held drawing (see the module comment): op 1115.
pub fn export_op(input: &Value) -> R<Value> {
    export_with(input, None, Stop::Never)
}

/// Where op 1117's warm-up modes end the call early (its fifth input): the export dialog's warm-up runs in steps, each no
/// longer than the warm-up was when op 1115 handed such a drawing over at its 3D walk.
#[derive(Clone, Copy, PartialEq)]
enum Stop {
    /// the export, whole
    Never,
    /// 1: before the 3D walk, when a body may wait for the editor's decoder (may_queue); nothing walked or written
    BeforeWalk,
    /// 2: at the first walk that queues a body (three_of's `stop`); the layers' meshes kept
    AtQueue,
}

/// Whether the 3D walk may queue a body for the editor's decoder: a body (114) with a Parasolid section that the
/// editor's answers (options.xt) don't name. More than the walk queues (a body whose edges cover its faces, or a round
/// one, needs no answer), never less, and no walk: a scan of the records' types and the sections of the bodies.
fn may_queue(doc: &Doc, options: &Value) -> bool {
    let answered: HashSet<u64> = options.get("xt").as_arr().unwrap_or(&[]).iter().filter_map(|a| a.get("i").as_f64()).map(num_key).collect();
    let t = &doc.tree;
    (0..t.data.len()).any(|i| {
        t.ty(i) == BODY_TYPE && !answered.contains(&num_key(i as f64)) && matches!(crate::model3d_body::section_range(t.data[i], crate::model3d_body::SEC_XT), Ok(Some(_)))
    })
}

/// A 3D body record (BODY in model3d.ts).
const BODY_TYPE: u32 = 114;

/// Op 1117: op 1115's answer with a third entry, the bodies the 3D walk met undecoded (model3d_walk.rs's queued_value, in the
/// order met: the layers', then each placed definition's), which the editor queues for its decoder as model3dInModule does,
/// rather than the export being handed over for them.
pub fn export_queued_op(input: &Value) -> R<Value> {
    let mut queued = Vec::new();
    let stop = match input.at(4).as_f64() {
        Some(m) if m == 1.0 => Stop::BeforeWalk,
        Some(m) if m == 2.0 => Stop::AtQueue,
        _ => Stop::Never,
    };
    let out = export_with(input, Some(&mut queued), stop)?;
    let Value::Arr(mut pair) = out else { return Err(handed("the export's answer is not a pair")) };
    pair.push(Value::Arr(queued.into_iter().map(queued_value).collect()));
    Ok(Value::Arr(pair))
}

/// `stop`: op 1117's warm-up modes (Stop): a drawing stopped early answers [null, null] (and the bodies queued so far).
fn export_with(input: &Value, queued: Option<&mut Vec<Queued>>, stop: Stop) -> R<Value> {
    let id = input.at(0).as_f64().ok_or_else(|| handed("the held id is not a number"))?;
    let Some(units) = input.at(1).as_str().map(str::to_string) else { return Err(handed("the drawing's units were not given")) };
    let options = input.at(2);
    let warm_only = matches!(input.at(3), Value::Bool(true));
    with_collation_ranks(options, || {
        let cache = with_doc(id, |doc| {
            if warm_only && !index_is_cheap(doc, &units) {
                return Err(handed("the module's object index of the drawing is neither built nor patchable"));
            }
            let cache = cache_of(doc);
            if stop != Stop::Never && has_device(doc)? {
                return Err(handed("the warm-up of a drawing with a lighting device"));
            }
            gate(doc, &cache, options)?;
            // a layer id the drawing doesn't have: findLayer's error now, before the 3D model is built
            if matches!(options.get("layerIds"), Value::Arr(_)) {
                let lists = model_gather::lists(doc).map_err(|e| list_error(&e, "the layers and classes"))?;
                picked_layers(&lists.0, options.get("layerIds"))?;
            }
            // a name whose lower case the module can't give as the engine does (write_text's lower_key, the taken set of a file
            // after R12): refused here, before the file is built, as the writer would refuse it part way through
            if options.get("version").as_str() != Some("r12") {
                let lists = model_gather::lists(doc).map_err(|e| list_error(&e, "the layers and classes"))?;
                for v in lists.0.iter().chain(lists.1.iter()) {
                    if let Some(n) = v.get("name").as_str() {
                        lower_key_check(n)?;
                    }
                }
                for &(index, _) in &doc.symbol_order {
                    if let Some(n) = doc.name_of.get(&index) {
                        lower_key_check(n)?;
                    }
                }
            }
            // a body the editor has not answered (op 1115 can't queue it): refused here, before the 3D walk builds its meshes
            if queued.is_none() && may_queue(doc, options) {
                return Err(handed("a Parasolid body the editor has not answered yet"));
            }
            Ok(if stop == Stop::BeforeWalk && may_queue(doc, options) { None } else { Some(cache) })
        })?;
        let Some(cache) = cache else { return Ok(Value::Arr(vec![Value::Null, Value::Null])) };
        let block_mode = options.get("symbols").as_str().unwrap_or("blocks") == "blocks";
        let Some(three) = three_of(id, &cache, options, block_mode, queued, stop != Stop::Never)? else {
            return Ok(Value::Arr(vec![Value::Null, Value::Null]));
        };
        let lights = lights_of(id, &cache)?;
        with_doc(id, |doc| {
            // the same Doc the cache was read from (nothing between the calls changes the records)
            if !Rc::ptr_eq(&cache_of(doc), &cache) {
                return Err(handed("the drawing changed during the export"));
            }
            report(doc, &cache, &units, options, &three, &lights)
        })
    })
}
