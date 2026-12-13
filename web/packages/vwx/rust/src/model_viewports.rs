//! model.ts's Model.viewports and Model.viewportStyles (for the writers' gather) on a drawing held in the module,
//! step for step: a sheet's plan viewports (sheetViews), a design layer's design-layer viewports (designViews) with the
//! layers each draws (viewportLayers, through design-layer viewports inside them to MAX_DLVP_DEPTH), and the styles the
//! data visualisations of a sheet's sections and details give (viewportStyles). Values, and the order of every key, are
//! the TypeScript's; an error the TypeScript throws (a record too short for a read) is the same message here.
//!
//! Two reads go through the drawing's object index (Model.index: each object's bounds and its ObjectInfo):
//!   - a design-layer viewport's clip is the box round what it draws (drawnBox): the union of the bounds of each shown
//!     layer's objects, as drawnBox takes them (`o.bounds ?? o.shape.bbox`, finite ones, in the index's order). Read
//!     from the module's own index (model_index.rs's layer_box) when the caller gives the drawing's units, else taken
//!     from the caller per layer id (`boxes`); with neither, a layer holding a design-layer viewport is handed over.
//!   - a viewport whose data visualisations the drawing has (vizStyles on a sheet's plan viewport, viewportStyles on its
//!     sections and details) styles objects through their ObjectInfo: handed over. One whose visualisations the drawing
//!     doesn't hold is read here (its styles are absent, as the TypeScript's).
//!
//! Operations (the input is an array, its items the arguments in order; lib.rs sends 1100 to 1139 here):
//!  1100 viewports(id, layerIds, boxes?, units?)  -> ViewportView[][]: Model.viewports(layerId) for each id in order (a
//!                                          layer the drawing doesn't have gives []). `boxes`: a Map of layer id to its
//!                                          objects' box (or null when none is finite), or null/undefined when not
//!                                          given; `units` (DocumentInfo.units): the boxes read from the module's index
//!  1101 viewportStyles(id, layerIds)     -> (Map<object id, StyleOverride> | null)[]: Model.viewportStyles(layerId) for
//!                                          each id in order
//! 1102 to 1109 are model_gather.rs's; 1110 to 1139 are free.

use std::collections::HashMap;

use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

use crate::affine::{apply_affine, compose_affine};
use crate::bounds::bbox_of_points;
use crate::dataviz::{read_dataviz, viewport_dataviz, DataViz, RecRef};
use crate::dview;
use crate::encode::read_plugin_matrix;
use crate::geometry::{viewport_draws_cache, viewport_is_plan, viewport_lists, viewport_scale};
use crate::model_doc::{with_doc, Doc, LAYER};
use crate::model_layers::{layer_kind_at, visibility};
use crate::model_sheet::{both_show, union_box, viewport_crop, viewport_placement, viewport_rotation, Crop};
use crate::model_tree::{object_walk, Tree, R};
use crate::types::{Affine, BBox, Pt};

/// Where drawnBox takes each layer's box: the caller's Map, or the module's object index (with the drawing's units).
pub(crate) enum Boxes<'v> {
    Given(&'v Value),
    Index(String),
    None,
}

impl<'v> Boxes<'v> {
    fn of(boxes: &'v Value, units: &Value) -> Boxes<'v> {
        match (boxes, units) {
            (Value::Map(_), _) => Boxes::Given(boxes),
            (_, Value::Str(u)) => Boxes::Index(u.clone()),
            _ => Boxes::None,
        }
    }
}

/// geometry.ts's VIEWPORT (122), model.ts's GROUP (11) and SHEET_KIND (2)
const VIEWPORT: u32 = 122;
const GROUP: u32 = 11;
const SHEET_KIND: u8 = 2;
/// model.ts's LAYER_SCALE (f64) and CLASS_VIS (i16)
const LAYER_SCALE: usize = 0xf8;
const CLASS_VIS: usize = 0xb6;
/// design-layer viewports showing layers that hold more of them, at most
const MAX_DLVP_DEPTH: usize = 4;
/// Rec.classIndex: u32 at +0x20; Rec.nameIndex: u16 at +0x1a
const CLASS_INDEX_AT: usize = 0x20;
const NAME_INDEX_AT: usize = 0x1a;

/// A Map of class index to visibility, in Map order (a key set again keeps its place and takes the new value).
type Classes = Vec<(u32, &'static str)>;

fn map_set(m: &mut Classes, k: u32, v: &'static str) {
    match m.iter_mut().find(|(n, _)| *n == k) {
        Some(slot) => slot.1 = v,
        None => m.push((k, v)),
    }
}

fn map_get(m: &Classes, k: u32) -> Option<&'static str> {
    m.iter().find(|(n, _)| *n == k).map(|(_, v)| *v)
}

/// ViewportLayer.via: the matrix and class visibility of the design-layer viewport a layer is shown through.
#[derive(Clone)]
struct Via {
    m: Affine,
    classes: Classes,
}

/// A ViewportLayer (viewportLayers' entry; its rec is only read by vizStyles, which this slice hands over).
struct Shown {
    id: String,
    visibility: &'static str,
    via: Option<std::rc::Rc<Via>>,
}

/// A ViewportView.
pub(crate) struct View {
    id: String,
    m: Affine,
    clip: ClipOut,
    uncropped: bool,
    scale: f64,
    layers: Vec<Shown>,
    classes: Classes,
}

enum ClipOut {
    Crop(Crop),
    Box(BBox),
}

/// The Model's reads these share: the Doc, design-layer viewports by the layer that holds them, the visualisations.
pub(crate) struct Views<'d, 'a, 'l> {
    doc: &'d Doc<'a, 'l>,
    /// Map(layerRecs.map((r, i) => [r.nameIndex, i])): the last layer under a name index wins
    order: HashMap<u32, usize>,
}

impl<'d, 'a, 'l> Views<'d, 'a, 'l> {
    pub(crate) fn new(doc: &'d Doc<'a, 'l>) -> R<Self> {
        let mut order = HashMap::new();
        for (k, &l) in doc.layer_recs.iter().enumerate() {
            order.insert(dview::u16(doc.tree.data[l], NAME_INDEX_AT)? as u32, k);
        }
        Ok(Views { doc, order })
    }

    fn t(&self) -> &Tree<'a, 'l> {
        &self.doc.tree
    }

    /// layerRec(id): the first layer record whose GUID is `id`.
    fn layer_rec(&self, id: &str) -> Option<usize> {
        self.doc.layer_recs.iter().copied().find(|&l| self.t().guid(l) == id)
    }

    /// dlvpsOn(layer): the design-layer viewports on a layer, at its top level or in its groups, in stacking order
    /// (the map of them all is kept with the Doc, as the Model keeps this.dlvps).
    fn dlvps_on(&mut self, layer: usize) -> Vec<usize> {
        let t = &self.doc.tree;
        let all = self.doc.memo.dlvps.get_or_init(|| {
            let mut map: HashMap<usize, Vec<usize>> = HashMap::new();
            for r in 0..t.data.len() {
                if !crate::model_sheet::is_design_layer_viewport(t, r) {
                    continue;
                }
                let mut p = t.parent_of(r);
                while let Some(q) = p {
                    if t.ty(q) != GROUP {
                        break;
                    }
                    p = t.parent_of(q);
                }
                match p {
                    Some(q) if t.ty(q) == LAYER => map.entry(q).or_default().push(r),
                    _ => {}
                }
            }
            map
        });
        all.get(&layer).cloned().unwrap_or_default()
    }

    /// classVisibility(index): a class's own visibility (visible when the drawing has no such class).
    fn class_visibility(&self, index: u32) -> R<&'static str> {
        match self.doc.class_of.get(&index) {
            Some(&c) => Ok(visibility(dview::u16(self.doc.tree.data[c], CLASS_VIS)? as i16 as f64)),
            None => Ok("visible"),
        }
    }

    /// viewportLayers: how a viewport whose class visibility is `classes` draws `layer`.
    fn viewport_layers(&mut self, layer: usize, shown: &'static str, classes: &Classes, via: Option<std::rc::Rc<Via>>, path: &[usize]) -> R<Vec<Shown>> {
        let mut out = Vec::new();
        let on = if path.len() < MAX_DLVP_DEPTH { self.dlvps_on(layer) } else { Vec::new() };
        for r in on {
            let class_index = dview::u32(self.t().data[r], CLASS_INDEX_AT)?;
            let own = match map_get(classes, class_index) {
                Some(v) => v,
                None => self.class_visibility(class_index)?,
            };
            if path.contains(&r) || own == "hidden" {
                continue;
            }
            let (layers, shows_classes) = self.doc.dlvp_shows(r)?.expect("dlvpsOn gives design-layer viewports");
            let m = read_plugin_matrix(self.t().data[r])?;
            let mut inner_classes = classes.clone();
            for &(k, v) in &shows_classes {
                map_set(&mut inner_classes, k, v);
            }
            let inner = std::rc::Rc::new(Via { m: match &via { Some(v) => compose_affine(&v.m, &m), None => m }, classes: inner_classes });
            let mut deeper = path.to_vec();
            deeper.push(r);
            for (l, vis) in layers {
                let got = self.viewport_layers(l, both_show(both_show(shown, own), vis), &inner.classes.clone(), Some(inner.clone()), &deeper)?;
                out.extend(got);
            }
        }
        out.push(Shown { id: self.t().guid(layer), visibility: shown, via });
        Ok(out)
    }

    /// Whether any of a viewport's visualisation GUIDs names one the drawing holds (vizStyles' `vizs.length > 0`).
    fn has_viz(&mut self, viewport: usize) -> R<bool> {
        let t = &self.doc.tree;
        let kids: Vec<RecRef> = t.children(viewport).iter().map(|&c| RecRef { kind: t.ty(c) as f64, data: t.data[c] }).collect();
        let guids = viewport_dataviz(&kids)?;
        if guids.is_empty() {
            // vizStyles reads the visualisations before it maps the GUIDs: an empty list still reads them
            self.read_vizs()?;
            return Ok(false);
        }
        let vizs = self.read_vizs()?;
        Ok(guids.iter().any(|g| vizs.iter().any(|v| v.guid.iter().copied().eq(g.encode_utf16()))))
    }

    /// this.vizs ??= readDataViz(this.recs), kept with the Doc (an error is kept too: the TypeScript's read throws it
    /// again at each call, as nothing was set)
    fn read_vizs(&mut self) -> R<&'d Vec<DataViz>> {
        let t = &self.doc.tree;
        let got = self.doc.memo.vizs.get_or_init(|| {
            let recs: Vec<RecRef> = (0..t.data.len()).map(|i| RecRef { kind: t.ty(i) as f64, data: t.data[i] }).collect();
            read_dataviz(&recs)
        });
        got.as_ref().map_err(|e| e.clone())
    }

    /// sheetViews: a sheet's plan viewports.
    fn sheet_views(&mut self, sheet: usize) -> R<Vec<View>> {
        let mut out = Vec::new();
        for r in object_walk(self.t(), sheet) {
            let d = self.t().data[r];
            if self.t().ty(r) != VIEWPORT || !viewport_is_plan(d)? {
                continue;
            }
            if viewport_draws_cache(&self.t().geo(r, 2, 0)) {
                continue;
            }
            let place = viewport_placement(d)?;
            let lists = viewport_lists(d)?;
            let scale = viewport_scale(d)?;
            let (Some(place), Some((list_layers, list_classes)), Some(scale)) = (place, lists, scale) else { continue };
            let mut shown: Vec<(f64, f64)> = list_layers.into_iter().filter(|(n, _)| self.order.contains_key(&(*n as u32))).collect();
            if shown.is_empty() {
                continue;
            }
            shown.sort_by_key(|(n, _)| self.order[&(*n as u32)]);
            let mut classes: Classes = Vec::new();
            for (n, v) in list_classes {
                map_set(&mut classes, n as u32, visibility(v));
            }
            let mut layers = Vec::new();
            for (n, v) in shown {
                let rec = self.doc.layer_recs[self.order[&(n as u32)]];
                layers.extend(self.viewport_layers(rec, visibility(v), &classes, None, &[])?);
            }
            if self.has_viz(r)? {
                return Err(to_typescript("a plan viewport with data visualisations: its styles read the object index, not in Rust yet"));
            }
            let m = compose_affine(&place.m, &viewport_rotation(d)?);
            let clip = viewport_crop(self.t(), r, &place.sheet, &place.clip)?;
            out.push(View { id: self.t().guid(r), m, clip: ClipOut::Crop(clip), uncropped: false, scale, layers, classes });
        }
        Ok(out)
    }

    /// designViews: the design-layer viewports on a design layer; `boxes` is each layer's objects' box (drawnBox's b).
    fn design_views(&mut self, layer: usize, boxes: &Boxes) -> R<Vec<View>> {
        let mut out = Vec::new();
        for r in self.dlvps_on(layer) {
            let (shows_layers, shows_classes) = self.doc.dlvp_shows(r)?.expect("dlvpsOn gives design-layer viewports");
            let mut layers = Vec::new();
            for (l, vis) in shows_layers {
                layers.extend(self.viewport_layers(l, vis, &shows_classes, None, &[r])?);
            }
            let m = read_plugin_matrix(self.t().data[r])?;
            let clip = drawn_box(self.doc, &m, &layers, boxes)?.unwrap_or(BBox { x0: m.e, y0: m.f, x1: m.e, y1: m.f });
            let scale = dview::f64(self.t().data[layer], LAYER_SCALE)?;
            out.push(View { id: self.t().guid(r), m, clip: ClipOut::Box(clip), uncropped: true, scale, layers, classes: shows_classes.clone() });
        }
        Ok(out)
    }

    /// viewports(layerId)
    pub(crate) fn viewports(&mut self, id: &str, boxes: &Boxes) -> R<Vec<View>> {
        let Some(layer) = self.layer_rec(id) else { return Ok(Vec::new()) };
        let d = self.t().data[layer];
        if d.get(layer_kind_at(d)).copied() == Some(SHEET_KIND) {
            self.sheet_views(layer)
        } else {
            self.design_views(layer, boxes)
        }
    }

    /// viewportStyles(layerId): null when no section or detail on the sheet has a visualisation the drawing holds;
    /// handed to the TypeScript otherwise (the styles read the object index).
    pub(crate) fn viewport_styles(&mut self, id: &str) -> R<Value> {
        self.read_vizs()?;
        let Some(sheet) = self.layer_rec(id) else { return Ok(Value::Null) };
        for r in object_walk(self.t(), sheet) {
            if self.t().ty(r) != VIEWPORT || viewport_is_plan(self.t().data[r])? {
                continue;
            }
            if self.has_viz(r)? {
                return Err(to_typescript("a section or detail with data visualisations: its styles read the object index, not in Rust yet"));
            }
        }
        Ok(Value::Null)
    }
}

/// drawnBox: the box round what a viewport placed by m draws of its layers, or None when they hold nothing. Each
/// layer's own box comes from `boxes`: the caller's Map of layer id to box or null, or the module's object index;
/// with neither, the read is handed over.
fn drawn_box(doc: &Doc, m: &Affine, layers: &[Shown], boxes: &Boxes) -> R<Option<BBox>> {
    if matches!(boxes, Boxes::None) {
        return Err(to_typescript("a design-layer viewport's box reads the object index (neither boxes nor units given)"));
    }
    let mut out: Option<BBox> = None;
    for s in layers {
        let b = match boxes {
            Boxes::Given(map) => match map.entries().into_iter().find(|(k, _)| k.as_str() == Some(s.id.as_str())).map(|(_, v)| v) {
                Some(v @ Value::Obj(_)) => BBox::from_value(v),
                _ => continue,
            },
            Boxes::Index(units) => match crate::model_index::layer_box(doc, &s.id, Some(units))? {
                Some(b) => b,
                None => continue,
            },
            Boxes::None => continue,
        };
        let placed = match &s.via {
            Some(v) => compose_affine(m, &v.m),
            None => *m,
        };
        let corners = [Pt { x: b.x0, y: b.y0 }, Pt { x: b.x1, y: b.y0 }, Pt { x: b.x1, y: b.y1 }, Pt { x: b.x0, y: b.y1 }].map(|p| apply_affine(&placed, p));
        if let Some(c) = bbox_of_points(&corners) {
            out = Some(match out {
                Some(o) => union_box(&o, &c),
                None => c,
            });
        }
    }
    Ok(out)
}

fn classes_value(c: &Classes) -> Value {
    Value::Map(c.iter().map(|&(k, v)| (Value::Num(k as f64), Value::Str(v.to_string()))).collect())
}

pub(crate) fn view_value(v: &View) -> Value {
    let clip = match &v.clip {
        ClipOut::Box(b) | ClipOut::Crop(Crop::Box(b)) => b.to_value(),
        ClipOut::Crop(Crop::Outline { x0, y0, x1, y1, outline }) => Value::from(
            Obj::new()
                .set("x0", *x0)
                .set("y0", *y0)
                .set("x1", *x1)
                .set("y1", *y1)
                .set("outline", Value::Arr(outline.iter().map(|p| p.to_value()).collect())),
        ),
    };
    let layers = v
        .layers
        .iter()
        .map(|s| {
            let mut o = Obj::new().set("id", s.id.as_str()).set("visibility", s.visibility);
            if let Some(via) = &s.via {
                o = o.set("via", Value::from(Obj::new().set("m", via.m.to_value()).set("classes", classes_value(&via.classes))));
            }
            Value::from(o)
        })
        .collect();
    let mut o = Obj::new().set("id", v.id.as_str()).set("m", v.m.to_value()).set("clip", clip);
    if v.uncropped {
        o = o.set("uncropped", true);
    }
    Value::from(o.set("scale", v.scale).set("layers", Value::Arr(layers)).set("classes", classes_value(&v.classes)))
}

fn with_views<T>(id: f64, f: impl FnOnce(&mut Views) -> R<T>) -> R<T> {
    with_doc(id, |doc| {
        let mut views = Views::new(doc)?;
        f(&mut views)
    })
}

fn ids_of(v: &Value) -> Vec<String> {
    v.as_arr().unwrap_or(&[]).iter().map(|x| x.as_str().unwrap_or("").to_string()).collect()
}

fn id_of(v: &Value) -> R<f64> {
    match v {
        Value::Num(n) => Ok(*n),
        _ => Err(to_typescript("the id of a held drawing is not a number")),
    }
}

/// The module's operations 1100 to 1139.
pub fn call(op: u32, input: &Value) -> R<Value> {
    let id = id_of(input.at(0))?;
    let ids = ids_of(input.at(1));
    match op {
        1100 => with_views(id, |v| {
            let boxes = Boxes::of(input.at(2), input.at(3));
            let mut out = Vec::with_capacity(ids.len());
            for l in &ids {
                out.push(Value::Arr(v.viewports(l, &boxes)?.iter().map(view_value).collect()));
            }
            Ok(Value::Arr(out))
        }),
        1101 => with_views(id, |v| {
            let mut out = Vec::with_capacity(ids.len());
            for l in &ids {
                out.push(v.viewport_styles(l)?);
            }
            Ok(Value::Arr(out))
        }),
        _ => Err(format!("no operation {op}")),
    }
}
