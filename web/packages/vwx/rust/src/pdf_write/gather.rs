//! Export PDF from a drawing the module holds (held_doc.rs), in one call: write.ts's drawPdf and exportPdf step for
//! step — gatherPages, collect, planItems, gatherDrawData, the drawing (write_draw.rs, the Han choice redone as drawPdf
//! does) and the file (write.rs) — reading the drawing from the module's own copy of its records (the object index of
//! model_index.rs, model_gather.rs's layers, classes and line types, model_viewports.rs's viewports and styles, the
//! resources of model_resources_list.rs), so nothing gathered crosses in and only the file's bytes come out.
//!
//! Operation (vwx.wasm, see lib.rs):
//!   1113 exportPdf [heldId, units, opts] -> { bytes, scaled, unwritten, leftOut }
//!        opts: { version, layerIds?, views?, includeHiddenClasses?, pageSize?, title? } as exportPdf takes them (the
//!        version already checked by the TypeScript). `scaled`, `unwritten` and `leftOut` (the kinds of the pictures left
//!        out, one per picture) are what drawPdf's notes are made from; the TypeScript words them.
//!
//! What the module does not answer as the TypeScript would is handed to it whole (to_typescript): a layer whose object
//! list the module hands over (a plug-in walk it leaves to the TypeScript), a picture the module holds unread, a font name
//! that is not text. A layer id the drawing doesn't have is answered with findLayer's error ("unknown layer id: <id>"),
//! as drawPdf throws it: pickLayers runs before any object is read, here as there.
//!
//! Identity. drawPagesTs tells two drop shadows apart by object, not by value: a container's shadow is the one object
//! its parts carry (model.ts's hold), so its parts' shadows are drawn once, together. Here an item's shadow is numbered
//! by the outermost of its holders (by parentId, within its layer's list) that has a shadow, else by the object itself,
//! which is the object hold leaves it with. Each picture is numbered by the object that draws it.

use std::cell::{OnceCell, RefCell};
use crate::fast_map::{FxHashMap, FxHashSet};
use std::rc::Rc;

use rodeo_format::wasm::to_typescript;
use rodeo_format::{js, Obj, Value};

use super::pdf_index::{PdfIndex, PdfObj, Strings};
use super::write::{self, write_parts};
use super::write_draw::{self, blank_page, bbox, pts, Attrs, Clip, Data, DropShadowRef, Geom, Group, Input, Item, Marker, Page, PageSpec, Stop, Style};
use crate::affine::{apply_affine, compose_affine};
use crate::bounds::{reached_bounds, union_bounds};
use crate::dview;
use crate::geometry::{hidden_edges, shape_curves};
use crate::markers::{marker_paths, MarkerPath};
use crate::held_doc::with_room_doc;
use crate::model_doc::{with_doc, Doc};
use crate::model_gather;
use crate::model_plan::{map_shape_typed, with_containers};
use crate::model_pictures::picture_colour_of;
use crate::model_resources_list::hatch_value;
use crate::model_viewports::{view_value, Boxes, Views};
use crate::plan_lines::placed_plan_lines;
use crate::text_fill::{text_fill_corners, text_is_filled};
use crate::text_lines::text_baselines;
use crate::types::{truthy, Affine, BBox, FillMapping, LineMarkers, Pt, Shape};

type R<T> = Result<T, String>;

const MM_PER_INCH: f64 = 25.4;
const MAX_PAGE_PT: f64 = 14400.0;
const TEXT_SIZE: f64 = 0.8;
/// fonts.ts: FONT_LIST (the root record of the font list) and its layout
const FONT_LIST: u32 = 74;
const FONT_COUNT: usize = 0x50;
const FONT_FIRST: usize = 0x52;
const FONT_ENTRY: usize = 518;
const FONT_NAME: usize = 4;
const FONT_NAME_BYTES: usize = 510;

pub(crate) fn handed(why: &str) -> String {
    to_typescript(why)
}

pub(crate) fn num(v: &Value) -> f64 {
    v.as_f64().unwrap_or(f64::NAN)
}

pub(crate) fn is_nullish(v: &Value) -> bool {
    matches!(v, Value::Undefined | Value::Null)
}

pub(crate) fn str_of(v: &Value) -> Option<&str> {
    match v {
        Value::Str(s) => Some(s.as_str()),
        _ => None,
    }
}

fn is_finite_box(b: &BBox) -> bool {
    b.x0.is_finite() && b.y0.is_finite() && b.x1.is_finite() && b.y1.is_finite()
}

/// A Map value's entries (a Map, or an array of [key, value] pairs).
pub(crate) fn entries(v: &Value) -> Vec<(Value, Value)> {
    match v {
        Value::Map(kv) => kv.clone(),
        Value::Arr(a) => a
            .iter()
            .filter_map(|p| match p {
                Value::Arr(kv) if kv.len() == 2 => Some((kv[0].clone(), kv[1].clone())),
                Value::Nums(kv) if kv.len() == 2 => Some((Value::Num(kv[0]), Value::Num(kv[1]))),
                _ => None,
            })
            .collect(),
        _ => Vec::new(),
    }
}

/// A Map of class index to visibility (a viewport's classes), looked up as Map.get: None when it has no such key.
pub(crate) struct ClassVis(Vec<(f64, String)>);

impl ClassVis {
    pub(crate) fn of(v: &Value) -> ClassVis {
        ClassVis(entries(v).into_iter().filter_map(|(k, x)| Some((k.as_f64()?, str_of(&x)?.to_string()))).collect())
    }
    pub(crate) fn get(&self, k: f64) -> Option<&str> {
        // a Map keeps a key once; the last set value is the one it gives
        self.0.iter().rev().find(|(i, _)| *i == k || (i.is_nan() && k.is_nan())).map(|(_, v)| v.as_str())
    }
}

// ---- the drawing's objects ---------------------------------------------------------------------------------------

/// One object of the drawing as the export reads it: its typed record (PdfObj, from the PDF index, which the identity,
/// class, layer and parent reads come from) and the Value the module's object index holds for the same object (the
/// fields not yet typed, and the shape placed by a viewport).
#[derive(Clone, Copy)]
pub(crate) struct Rec<'v> {
    pub(crate) p: &'v PdfObj,
    strs: &'v Strings,
    /// the object's place: its layer's list (k) and its place in that list (j)
    pub(crate) k: usize,
    pub(crate) j: usize,
}

impl<'v> Rec<'v> {
    pub(crate) fn id(&self) -> &'v str {
        self.strs.get(self.p.id)
    }
    pub(crate) fn kind(&self) -> &'v str {
        self.strs.get(self.p.kind)
    }
    pub(crate) fn parent_id(&self) -> Option<&'v str> {
        self.p.parent.map(|k| self.strs.get(k))
    }
    pub(crate) fn class_name(&self) -> &'v str {
        self.strs.get(self.p.class_name)
    }
}

/// One layer's object list (the PDF index's, with the Value index's objects beside it), each object's place by id and its
/// children by parent id, both made the first time an object asks (most objects sit on their layer with no parent, and
/// never ask).
pub(crate) struct Listed<'v> {
    pub(crate) objects: &'v [PdfObj],
    /// the Value index's objects of this list, for the SVG export's fields (the PDF export does not read them)
    raw: Option<&'v [Value]>,
    strs: &'v Strings,
    /// the list's place in the index (its layer's)
    k: usize,
    by_id: OnceCell<FxHashMap<u32, usize>>,
    /// children by parent id, in list order (holes.ts childrenByParent)
    kids: OnceCell<FxHashMap<u32, Vec<usize>>>,
}

impl<'v> Listed<'v> {
    pub(crate) fn of(k: usize, objects: &'v [PdfObj], strs: &'v Strings) -> R<Listed<'v>> {
        Listed::build(k, objects, None, strs)
    }

    /// The same list with the Value index's object of each place beside it (the SVG export reads its fields from them).
    pub(crate) fn with_raw(k: usize, objects: &'v [PdfObj], raw: &'v [Value], strs: &'v Strings) -> R<Listed<'v>> {
        Listed::build(k, objects, Some(raw), strs)
    }

    fn build(k: usize, objects: &'v [PdfObj], raw: Option<&'v [Value]>, strs: &'v Strings) -> R<Listed<'v>> {
        // a hand-over marker is the object the module leaves to the TypeScript, in its place (pdf_build's marker)
        if objects.iter().any(|o| o.hand_over) {
            return Err(handed("a layer holds an object the module hands to the TypeScript"));
        }
        Ok(Listed { objects, raw, strs, k, by_id: OnceCell::new(), kids: OnceCell::new() })
    }

    /// The Value index's object at `o`'s place (the list must have been made with with_raw).
    pub(crate) fn value(&self, o: Rec) -> R<&'v Value> {
        self.raw.and_then(|r| r.get(o.j)).ok_or_else(|| handed("an object the module holds no Value for"))
    }

    pub(crate) fn rec(&self, j: usize) -> Rec<'v> {
        Rec { p: &self.objects[j], strs: self.strs, k: self.k, j }
    }

    pub(crate) fn iter(&self) -> impl Iterator<Item = Rec<'v>> + '_ {
        (0..self.objects.len()).map(move |j| self.rec(j))
    }

    fn by_id(&self) -> &FxHashMap<u32, usize> {
        self.by_id.get_or_init(|| {
            let mut out = FxHashMap::with_capacity_and_hasher(self.objects.len(), Default::default());
            for (k, o) in self.objects.iter().enumerate() {
                // Model.object keeps the last object listed under an id
                out.insert(o.id, k);
            }
            out
        })
    }

    pub(crate) fn kids(&self, id: &str) -> Option<&Vec<usize>> {
        let key = self.strs.lookup(id)?;
        self.kids
            .get_or_init(|| {
                let mut out: FxHashMap<u32, Vec<usize>> = FxHashMap::default();
                for (k, o) in self.objects.iter().enumerate() {
                    if let Some(p) = o.parent {
                        out.entry(p).or_default().push(k);
                    }
                }
                out
            })
            .get(&key)
    }

    pub(crate) fn parent(&self, o: Rec) -> Option<Rec<'v>> {
        let p = o.p.parent?;
        self.by_id().get(&p).map(|&k| self.rec(k))
    }
}

/// Every object's place in the PDF index by id (its layer's place, then its own in the layer's list): the last object
/// listed under an id, in layer order, as Model.object finds it. Kept in the Doc with the index it was made from
/// (DocMemo.object_ids), so each export of a drawing whose index is kept doesn't hash every object's id again.
pub struct ObjectIds {
    /// the index the ids were made from, kept with them (None for a warm-up sample's own lists, which are not kept)
    index: Option<Rc<PdfIndex>>,
    at: FxHashMap<u32, (u32, u32)>,
    /// each layer's children by parent id, in list order (holes.ts childrenByParent), made the first time one is asked
    kids: Vec<OnceCell<FxHashMap<u32, Vec<u32>>>>,
}

impl ObjectIds {
    /// The places of the objects of `layers` (each layer's list, in layer order); `layers` counts every layer, an empty one included.
    fn of<'a>(layers: impl Iterator<Item = &'a [PdfObj]>, index: Option<Rc<PdfIndex>>) -> ObjectIds {
        let mut at = FxHashMap::default();
        let mut n = 0usize;
        for (k, objects) in layers.enumerate() {
            for (j, o) in objects.iter().enumerate() {
                at.insert(o.id, (k as u32, j as u32));
            }
            n = k + 1;
        }
        ObjectIds { index, at, kids: (0..n).map(|_| OnceCell::new()).collect() }
    }
}

/// The objects of every layer, by layer id, from the module's index (each of its lists, in its order); the Model's own
/// object(id) looks across them all.
pub(crate) struct Drawing<'v> {
    pub(crate) layers: Vec<(String, Listed<'v>)>,
    /// the index the lists are of, whose ids are kept in the Doc (None for a warm-up sample: see sampled)
    index: Option<&'v Rc<PdfIndex>>,
    strs: &'v Strings,
    kept: &'v RefCell<Option<Rc<ObjectIds>>>,
    /// object(id)'s lookup: the one kept with this index, else made on first use and kept
    by_id: OnceCell<Rc<ObjectIds>>,
    /// the ids the export hides (hiddenObjects.ts's withoutHidden, sent with the opts): see is_hidden
    hidden: FxHashSet<u32>,
}

impl<'v> Drawing<'v> {
    /// `layers` are the index's lists in its order, every one of them (a list that failed is handed over before).
    pub(crate) fn new(layers: Vec<(String, Listed<'v>)>, index: &'v Rc<PdfIndex>, doc: &'v Doc) -> Drawing<'v> {
        Drawing { layers, index: Some(index), strs: &index.strs, kept: &doc.memo.object_ids, by_id: OnceCell::new(), hidden: FxHashSet::default() }
    }
    /// A drawing of a sample of the index's objects (warm_sample): its lookups by id are made from its own lists and not kept,
    /// so the Doc's kept ids stay those of the whole index.
    pub(crate) fn sampled(layers: Vec<(String, Listed<'v>)>, index: &'v PdfIndex, doc: &'v Doc) -> Drawing<'v> {
        Drawing { layers, index: None, strs: &index.strs, kept: &doc.memo.object_ids, by_id: OnceCell::new(), hidden: FxHashSet::default() }
    }
    /// The drawing as the export sees it with `ids` hidden: an object hidden by its own id or by a parent's is left out of
    /// what is drawn, what a hole is made of and what a viewport shows (withoutHidden's objects()); the lookups by id keep
    /// the hidden objects too, as the TypeScript's doc.object does.
    pub(crate) fn hiding(mut self, ids: &[String]) -> Drawing<'v> {
        let strs = self.strs;
        // an id no object has can hide nothing
        self.hidden = ids.iter().filter_map(|s| strs.lookup(s)).collect();
        self
    }
    /// withoutHidden's isHidden: the object's own id is hidden, or its parent is (the parent looked up by id, as doc.object
    /// does). A parent id that the drawing doesn't hold is handed to the TypeScript, which throws on it as before; a chain
    /// past 4096 parents likewise.
    pub(crate) fn is_hidden(&self, o: Rec) -> R<bool> {
        if self.hidden.is_empty() {
            return Ok(false);
        }
        let mut at = o;
        for _ in 0..4096 {
            if self.hidden.contains(&at.p.id) {
                return Ok(true);
            }
            match at.p.parent {
                None => return Ok(false),
                Some(p) => match self.object_of(p) {
                    Some(parent) => at = parent,
                    None => return Err(handed("a parent the drawing does not hold")),
                },
            }
        }
        Err(handed("a parent chain too long for the module"))
    }
    pub(crate) fn listed(&self, layer_id: &str) -> Option<&Listed<'v>> {
        self.layers.iter().find(|(id, _)| id == layer_id).map(|(_, l)| l)
    }
    /// The object under the id `id` (Model.object's answer), as the index has it.
    pub(crate) fn object(&self, id: &str) -> Option<Rec<'v>> {
        self.object_of(self.strs.lookup(id)?)
    }
    fn object_of(&self, id: u32) -> Option<Rec<'v>> {
        let &(k, j) = self.ids().at.get(&id)?;
        let listed = &self.layers.get(k as usize)?.1;
        ((j as usize) < listed.objects.len()).then(|| listed.rec(j as usize))
    }

    /// The children of `id` in `listed`, by their places in its list (Listed::kids's answer, kept with the index).
    pub(crate) fn kids(&self, listed: &Listed, id: &str) -> Option<Vec<usize>> {
        let key = self.strs.lookup(id)?;
        let ids = self.ids();
        let map = ids.kids.get(listed.k)?.get_or_init(|| {
            let mut out: FxHashMap<u32, Vec<u32>> = FxHashMap::default();
            for (k, o) in listed.objects.iter().enumerate() {
                if let Some(p) = o.parent {
                    out.entry(p).or_default().push(k as u32);
                }
            }
            out
        });
        map.get(&key).map(|v| v.iter().map(|&k| k as usize).collect())
    }

    fn ids(&self) -> &Rc<ObjectIds> {
        self.by_id.get_or_init(|| {
            let Some(index) = self.index else {
                return Rc::new(ObjectIds::of(self.layers.iter().map(|(_, l)| l.objects), None));
            };
            let mut kept = self.kept.borrow_mut();
            if let Some(k) = kept.as_ref() {
                if k.index.as_ref().is_some_and(|ki| Rc::ptr_eq(ki, index)) {
                    return k.clone();
                }
            }
            let made = Rc::new(ObjectIds::of(index.layers.iter().map(|l| l.as_ref().map_or(&[][..], |v| v.as_slice())), Some(index.clone())));
            *kept = Some(made.clone());
            made
        })
    }
}

// ---- write.ts's helpers -------------------------------------------------------------------------------------------

/// geometryOf(s): a decoded shape reduced to what the drawing draws, or None. A path takes the shape's points (the
/// shape is not read again).
fn geometry_of(s: &mut Shape) -> R<Option<Geom>> {
    match s.kind.as_str() {
        "line" | "rect" | "polygon" | "polyline" => {
            if s.points.as_ref().map_or(0, |p| p.len()) < 2 {
                return Ok(None);
            }
            let curves = shape_curves(s).map(Box::new);
            let hidden = hidden_edges(s);
            let points = s.points.take().unwrap_or_default();
            let rect = s.kind == "rect";
            let fills = rect || s.closed || (s.kind != "line" && points.len() > 2);
            Ok(Some(Geom::Path { pts: points, closed: rect || s.closed, fills, curves, hidden }))
        }
        "arc" => {
            let sweep = js::max(-360.0, js::min(360.0, s.sweep_angle.unwrap_or(0.0)));
            let (Some(c), Some(rx), Some(ry)) = (s.center, s.rx, s.ry) else { return Ok(None) };
            if !(rx.abs() > 0.0 && ry.abs() > 0.0 && sweep.abs() > 0.0) {
                return Ok(None);
            }
            Ok(Some(Geom::Arc { c, rx: rx.abs(), ry: ry.abs(), a0: s.start_angle.unwrap_or(0.0), sweep, closed: sweep.abs() >= 360.0 }))
        }
        "image" => {
            let Some(b) = s.bbox else { return Ok(None) };
            match &s.image {
                Some(bytes) => {
                    if is_finite_box(&b) && b.x1 > b.x0 && b.y1 > b.y0 {
                        // the picture's number is set by the caller (one for each object that draws it)
                        Ok(Some(Geom::Image { b, bytes: bytes.clone(), r: 0 }))
                    } else {
                        Ok(None)
                    }
                }
                None if s.held_image.is_some() => Err(handed("a picture the module holds unread")),
                None => Ok(None),
            }
        }
        "text" => {
            if let Some(laid) = text_baselines(&*s) {
                let lines: Vec<(f64, f64, String)> = laid.lines.iter().filter(|l| !l.text.is_empty()).map(|l| (l.at.x, l.at.y, l.text.clone())).collect();
                if lines.is_empty() {
                    return Ok(None);
                }
                return Ok(Some(Geom::Text {
                    lines,
                    size: laid.size,
                    angle: laid.angle,
                    h_align: laid.h_align,
                    font_index: s.font_index,
                    bold: s.bold.unwrap_or(false),
                    italic: s.italic.unwrap_or(false),
                    underline: s.underline.unwrap_or(false),
                }));
            }
            let (Some(b), Some(text)) = (s.bbox, s.text.as_ref()) else { return Ok(None) };
            if text.is_empty() {
                return Ok(None);
            }
            // text.split(/\r\n|\r|\n/)
            let mut lines: Vec<String> = Vec::new();
            let mut cur = String::new();
            let mut it = text.chars().peekable();
            while let Some(ch) = it.next() {
                match ch {
                    '\r' => {
                        if it.peek() == Some(&'\n') {
                            it.next();
                        }
                        lines.push(std::mem::take(&mut cur));
                    }
                    '\n' => lines.push(std::mem::take(&mut cur)),
                    c => cur.push(c),
                }
            }
            lines.push(cur);
            let h = b.y1 - b.y0;
            // ((b.y1 - b.y0) || 1): 0 and NaN read as 1
            let h = if h == 0.0 || h.is_nan() { 1.0 } else { h };
            let size = (h / js::max(1.0, lines.len() as f64)) * TEXT_SIZE;
            let out: Vec<(f64, f64, String)> = lines.into_iter().enumerate().filter(|(_, t)| !t.is_empty()).map(|(i, t)| (b.x0, b.y1 - size * (i as f64 + 1.0), t)).collect();
            if out.is_empty() {
                return Ok(None);
            }
            Ok(Some(Geom::Text { lines: out, size, angle: 0.0, h_align: 1.0, font_index: None, bold: false, italic: false, underline: false }))
        }
        _ => Ok(None),
    }
}

/// paperScale(layer): its own scale for a design layer, 1 for sheets and bad values.
fn paper_scale(layer: &Value) -> f64 {
    let s = num(layer.get("scale"));
    if str_of(layer.get("kind")) == Some("design") && s > 0.0 && s.is_finite() {
        s
    } else {
        1.0
    }
}

/// drawnAttrs(obj, style): a data visualisation's fill and pen, and no fill for part of a 3D solid.
fn drawn_attrs(attrs: Option<Attrs>, wireframe: bool, style: Option<&Value>) -> Option<Attrs> {
    let mut a = attrs?;
    if style.is_none() && !wireframe {
        return Some(a);
    }
    let pick = |k: &str| -> Option<f64> { style.and_then(|s| if is_nullish(s.get(k)) { None } else { s.get(k).as_f64() }) };
    a.fill_pattern = if wireframe { 0.0 } else { pick("fillPattern").unwrap_or(a.fill_pattern) };
    a.line_style = pick("lineStyle").unwrap_or(a.line_style);
    Some(a)
}

/// A style override as the drawing reads it (its three colours).
fn style_of(v: &Value) -> Style {
    Style { pen: write_draw::opt_s(v.get("pen")), fill_fore: write_draw::opt_s(v.get("fillFore")), fill_back: write_draw::opt_s(v.get("fillBack")) }
}

pub(crate) fn clip_of(v: &Value) -> R<Option<Clip>> {
    if is_nullish(v) {
        return Ok(None);
    }
    let outline = match v.get("outline") {
        Value::Undefined | Value::Null => None,
        o => Some(pts(o)?),
    };
    Ok(Some(Clip { b: bbox(v), outline }))
}

fn marker_of(m: MarkerPath) -> Marker {
    match m {
        MarkerPath::Polygon { points } => Marker::Polygon(points),
        MarkerPath::Circle { center, r } => Marker::Circle { center, r },
        MarkerPath::Segment { a, b } => Marker::Segment { a, b },
    }
}

/// markersOf(obj, shape, perInch)
fn markers_of(markers: Option<&LineMarkers>, shape: &Shape, per_inch: f64) -> Option<Vec<Marker>> {
    let markers = markers?;
    let paths = marker_paths(shape, markers, per_inch);
    if paths.is_empty() {
        None
    } else {
        Some(paths.into_iter().map(marker_of).collect())
    }
}

/// textFillOf(obj, shape, attrs)
fn text_fill_of(obj: Rec, shape: &Shape, attrs: Option<&Attrs>) -> Option<Vec<Pt>> {
    let a = attrs?;
    let opacity = a.fill_opacity.unwrap_or(f64::NAN);
    if shape.kind != "text" || !(opacity > 0.0) || !text_is_filled(a.fill_pattern, obj.p.parent.is_some()) {
        return None;
    }
    text_fill_corners(shape).map(|c| c.to_vec())
}

pub(crate) fn is_hole_shape(shape: &Value) -> bool {
    truthy(shape) && matches!(shape.get("kind"), Value::Str(k) if k == "polyline" || k == "polygon") && shape.get("points").as_arr().map_or(0, |a| a.len()) >= 3
}

/// is_hole_shape on a decoded shape: a polyline or polygon of three points or more.
pub(crate) fn is_hole_typed(shape: Option<&Shape>) -> bool {
    shape.is_some_and(|s| (s.kind == "polyline" || s.kind == "polygon") && s.points.as_ref().map_or(0, |p| p.len()) >= 3)
}

/// mapFill(f, m): a fill mapping's origin and axis points carried by a viewport's placement.
pub(crate) fn map_fill(f: &FillMapping, m: &Affine) -> FillMapping {
    let mut out = f.clone();
    out.origin = apply_affine(m, f.origin);
    out.u = apply_affine(m, f.u);
    out.v = apply_affine(m, f.v);
    out
}

/// The shadow an item is drawn with and its number: the outermost of its holders with a shadow (hold gives them the
/// container's), else its own.
pub(crate) fn shadow_of(obj: Rec, listed: &Listed, numbers: &mut Numbers) -> Option<DropShadowRef> {
    let Some(own) = obj.p.shadow.clone() else { return None };
    let mut source = obj;
    let mut at = obj;
    let mut steps = 0;
    while let Some(p) = listed.parent(at) {
        if p.p.shadow.is_some() {
            source = p;
        }
        at = p;
        steps += 1;
        if steps > 4096 {
            break;
        }
    }
    let r = numbers.of(source);
    Some(DropShadowRef { r, s: own })
}

/// Numbers standing for objects (by their place in the drawing's lists, which live for the whole call).
#[derive(Default)]
pub(crate) struct Numbers(FxHashMap<u64, u64>);

impl Numbers {
    pub(crate) fn of(&mut self, o: Rec) -> u64 {
        let k = ((o.k as u64) << 32) | o.j as u64;
        let n = self.0.len() as u64 + 1;
        *self.0.entry(k).or_insert(n)
    }
}

/// holeParts(doc, obj, kids, shapeOf): whether obj is a hole of its parent, and its own holes as drawn.
fn hole_parts(drawing: &Drawing, obj: Rec, listed: &Listed, m: Option<&Affine>) -> R<(bool, Option<Vec<Geom>>)> {
    let mut hole = false;
    // the parent is looked up only for a shape that could be its hole (isHoleOf's two tests are pure, so their order is free)
    if is_hole_typed(obj.p.shape.as_deref()) {
        if let Some(parent) = obj.parent_id().and_then(|p| drawing.object(p)) {
            hole = parent.kind() == "polyline";
        }
    }
    let mut holes = Vec::new();
    if obj.kind() == "polyline" {
        if let Some(list) = listed.kids(obj.id()) {
            for &k in list {
                let h = listed.rec(k);
                if drawing.is_hidden(h)? {
                    continue;
                }
                    if !is_hole_typed(h.p.shape.as_deref()) {
                        continue;
                    }
                    let Some(own) = h.p.shape.as_deref() else { return Err(handed("a hole the index gives no shape")) };
                    let mut placed = match m {
                        Some(m) => map_shape_typed(own, m)?,
                        None => own.clone(),
                    };
                if let Some(g @ Geom::Path { .. }) = geometry_of(&mut placed)? {
                    holes.push(g);
                }
            }
        }
    }
    Ok((hole, if holes.is_empty() { None } else { Some(holes) }))
}

/// fillPartsOf(obj, m, page)
fn fill_parts_of(fill_map: Option<&FillMapping>, pattern_scale: Option<f64>, m: Option<&Affine>, page: f64) -> (Option<FillMapping>, (f64, f64)) {
    let map = fill_map.map(|f| match m {
        Some(m) => map_fill(f, m),
        None => f.clone(),
    });
    let pattern = pattern_scale.unwrap_or(1.0);
    (map, (page, pattern))
}

/// planItems(obj, m, crop, grayed, layer, items, boxes): a mesh's plan lines as open, unfilled paths.
fn plan_items(obj: Rec, m: Option<&Affine>, crop: &Option<Clip>, grayed: bool, layer: &str, items: &mut Vec<Item>, boxes: &mut Vec<BBox>) {
    let lines = obj.p.plan_lines.clone();
    let place = obj.p.plan_place.as_deref().copied();
    let Some(lines) = placed_plan_lines(lines.as_deref(), place.as_ref()) else { return };
    let at = |x: f64, y: f64| -> Pt {
        match m {
            Some(m) => apply_affine(m, Pt { x, y }),
            None => Pt { x, y },
        }
    };
    let attrs = drawn_attrs(obj.p.attrs.clone(), obj.p.wireframe, None);
    let flush = |pts: &mut Vec<Pt>, items: &mut Vec<Item>, boxes: &mut Vec<BBox>| {
        if pts.len() < 2 {
            return;
        }
        let mut b = BBox { x0: f64::INFINITY, y0: f64::INFINITY, x1: f64::NEG_INFINITY, y1: f64::NEG_INFINITY };
        for p in pts.iter() {
            b.x0 = js::min(b.x0, p.x);
            b.y0 = js::min(b.y0, p.y);
            b.x1 = js::max(b.x1, p.x);
            b.y1 = js::max(b.y1, p.y);
        }
        let bx = match crop {
            Some(c) => BBox { x0: js::max(b.x0, c.b.x0), y0: js::max(b.y0, c.b.y0), x1: js::min(b.x1, c.b.x1), y1: js::min(b.y1, c.b.y1) },
            None => b,
        };
        if !is_finite_box(&bx) || bx.x0 > bx.x1 || bx.y0 > bx.y1 {
            return;
        }
        items.push(Item {
            geom: Geom::Path { pts: std::mem::take(pts), closed: false, fills: false, curves: None, hidden: None },
            attrs,
            grayed,
            layer: layer.to_string(),
            clip: crop.clone(),
            style: None,
            markers: None,
            shadow: None,
            hole: false,
            holes: None,
            text_fill: None,
            fill_map: None,
            scales: None,
        });
        boxes.push(bx);
    };
    let mut pts: Vec<Pt> = Vec::new();
    let mut i = 0;
    while i + 3 < lines.len() {
        let a = at(lines[i], lines[i + 1]);
        let b = at(lines[i + 2], lines[i + 3]);
        match pts.last() {
            Some(last) if last.x == a.x && last.y == a.y => pts.push(b),
            _ => {
                flush(&mut pts, items, boxes);
                pts = vec![a, b];
            }
        }
        i += 4;
    }
    flush(&mut pts, items, boxes);
}

/// The visibility of a class index in the drawing's classes (ClassInfo.visibility), None when there is no such class.
pub(crate) fn class_vis<'c>(classes: &'c FxHashMap<u64, String>, k: f64) -> Option<&'c str> {
    classes.get(&js::map_key(k)).map(|s| s.as_str())
}

/// An object's inClasses as in_classes reads it, from the field's value.
pub(crate) fn class_list(v: &Value) -> Option<Vec<f64>> {
    match v {
        Value::Undefined | Value::Null => None,
        v => Some(v.nums().unwrap_or_else(|| v.as_arr().unwrap_or(&[]).iter().map(num).collect())),
    }
}

/// One object as an item (collect's push), or None when it draws nothing.
#[allow(clippy::too_many_arguments)]
fn item_of(
    drawing: &Drawing,
    listed: &Listed,
    obj: Rec,
    m: Option<&Affine>,
    crop: &Option<Clip>,
    page_box: Option<BBox>,
    grayed: bool,
    layer: &str,
    style: Option<&Value>,
    per_inch: f64,
    page: f64,
    numbers: &mut Numbers,
) -> R<Option<(Item, BBox)>> {
    let Some(base) = obj.p.shape.as_deref() else { return Err(handed("a drawn object the index gives no shape")) };
    let mut shape = match m {
        Some(m) => map_shape_typed(base, m)?,
        None => base.clone(),
    };
    // write.ts skips an object with no geometry or no bounds: the bounds first, while the shape is whole
    let clip_box = crop.as_ref().map(|c| c.b).or(page_box);
    let attrs = drawn_attrs(obj.p.attrs.clone(), obj.p.wireframe, style);
    // a pen reaches past the outline, so an object just outside the box shows when its pen is inside (write.ts's reachedBounds)
    let reach = if clip_box.is_some() { write_draw::pen_reach(attrs) } else { 0.0 };
    let Some(bx) = reached_bounds(&shape, reach, clip_box) else { return Ok(None) };
    if !is_finite_box(&bx) {
        return Ok(None);
    }
    let markers = markers_of(obj.p.markers.as_deref(), &shape, per_inch);
    let text_fill = text_fill_of(obj, &shape, attrs.as_ref());
    let Some(mut geom) = geometry_of(&mut shape)? else { return Ok(None) };
    if let Geom::Image { r, .. } = &mut geom {
        *r = numbers.of(obj) + (1 << 40);
    }
    let (hole, holes) = hole_parts(drawing, obj, listed, m)?;
    let (fill_map, scales) = fill_parts_of(obj.p.fill_map.as_deref(), obj.p.pattern_scale, m, page);
    let item = Item {
        geom,
        attrs,
        grayed,
        layer: layer.to_string(),
        clip: crop.clone(),
        style: style.map(|s| Box::new(style_of(s))),
        shadow: shadow_of(obj, listed, numbers).map(Box::new),
        markers: markers.map(Box::new),
        hole,
        holes,
        text_fill,
        fill_map: fill_map.map(Box::new),
        scales: Some(scales),
    };
    Ok(Some((item, bx)))
}

/// collect(doc, layer, classes, includeHidden, ownPage): a layer's items, design-layer viewports' drawings first, and the
/// union of their bounds.
fn collect(drawing: &Drawing, views: &mut Views, units: &str, layer: &Value, classes: &FxHashMap<u64, String>, include_hidden: bool, own_page: bool, numbers: &mut Numbers) -> R<(Vec<Item>, Option<BBox>)> {
    // a sheet drawn on its own page leaves out what lies more than half a page past the paper's edges (collect in write.ts)
    let page_box = match layer.get("page") {
        Value::Undefined | Value::Null => None,
        p if own_page && str_of(layer.get("kind")) == Some("sheet") => {
            let (w, h) = (num(p.get("width")), num(p.get("height")));
            Some(BBox { x0: -w, y0: -h, x1: w, y1: h })
        }
        _ => None,
    };
    let per_inch = MM_PER_INCH * paper_scale(layer);
    let layer_id = str_of(layer.get("id")).unwrap_or("").to_string();
    // reserved for the layer's own objects, one item at most each (a viewport's items past them grow the list): the list is not
    // doubled as it grows, and each doubling is new memory the first export touches
    let own = drawing.listed(&layer_id).map_or(0, |l| l.objects.len());
    let mut items: Vec<Item> = Vec::with_capacity(own);
    let mut boxes: Vec<BBox> = Vec::with_capacity(own);
    let vis_of = |k: f64| class_vis(classes, k).map(|s| s.to_string());

    for vp in views.viewports(&layer_id, &Boxes::Index(units.to_string()))?.iter().map(view_value) {
        let uncropped = truthy(vp.get("uncropped"));
        let host = if uncropped { str_of(vp.get("id")).and_then(|id| drawing.object(id)) } else { None };
        let host_vis = match host {
            Some(h) => {
                let own = class_vis(classes, h.p.class_index).unwrap_or("visible");
                with_containers(Some(own), h.class_name(), h.p.in_classes.as_deref(), vis_of).unwrap_or_else(|| "visible".to_string())
            }
            None => "visible".to_string(),
        };
        if host_vis == "hidden" && !include_hidden {
            continue;
        }
        let crop = if uncropped { None } else { clip_of(vp.get("clip"))? };
        let vp_classes = ClassVis::of(vp.get("classes"));
        let vp_m = Affine::from_value(vp.get("m"));
        let styles = entries(vp.get("styles"));
        for shown in vp.get("layers").as_arr().unwrap_or(&[]) {
            let shown_vis = str_of(shown.get("visibility")).unwrap_or("");
            if shown_vis == "hidden" {
                continue;
            }
            let via = shown.get("via");
            let via_classes = if is_nullish(via) { None } else { Some(ClassVis::of(via.get("classes"))) };
            let cv = via_classes.as_ref().unwrap_or(&vp_classes);
            let m = if is_nullish(via) { vp_m } else { compose_affine(&vp_m, &Affine::from_value(via.get("m"))) };
            let shown_id = str_of(shown.get("id")).unwrap_or("");
            let Some(listed) = drawing.listed(shown_id) else { continue };
            for obj in listed.iter() {
                if drawing.is_hidden(obj)? {
                    continue;
                }
                let has_shape = obj.p.shape.is_some();
                if !has_shape && obj.p.plan_lines.is_none() {
                    continue;
                }
                let ci = obj.p.class_index;
                let own = cv.get(ci).or_else(|| class_vis(classes, ci)).unwrap_or("visible");
                let visibility = with_containers(Some(own), obj.class_name(), obj.p.in_classes.as_deref(), |i| cv.get(i).or_else(|| class_vis(classes, i)).map(|s| s.to_string()))
                    .unwrap_or_else(|| own.to_string());
                if visibility == "hidden" && !include_hidden {
                    continue;
                }
                let grayed = visibility == "grayed" || shown_vis == "grayed" || host_vis == "grayed";
                if !has_shape {
                    plan_items(obj, Some(&m), &crop, grayed, shown_id, &mut items, &mut boxes);
                    continue;
                }
                let style = if styles.is_empty() { None } else { styles.iter().rev().find(|(k, _)| str_of(k) == Some(obj.id())).map(|(_, s)| s) };
                let page = if uncropped { paper_scale(layer) } else { 1.0 };
                if let Some((item, bx)) = item_of(drawing, listed, obj, Some(&m), &crop, None, grayed, shown_id, style, per_inch, page, numbers)? {
                    items.push(item);
                    boxes.push(bx);
                }
            }
        }
    }

    // sections and details draw from their caches, which their data visualisations can restyle
    let styles = if str_of(layer.get("kind")) == Some("sheet") { entries(&views.viewport_styles(&layer_id)?) } else { Vec::new() };
    if let Some(listed) = drawing.listed(&layer_id) {
        for obj in listed.iter() {
            if drawing.is_hidden(obj)? {
                continue;
            }
            let has_shape = obj.p.shape.is_some();
            if !has_shape && obj.p.plan_lines.is_none() {
                continue;
            }
            let own = class_vis(classes, obj.p.class_index).unwrap_or("visible");
            // withContainers gives `own` back for an object in no container's class
            let joined;
            let visibility: &str = match obj.p.in_classes.clone() {
                None => own,
                Some(ic) => {
                    joined = with_containers(Some(own), obj.class_name(), Some(&ic), vis_of).unwrap_or_else(|| own.to_string());
                    &joined
                }
            };
            if visibility == "hidden" && !include_hidden {
                continue;
            }
            let clip = obj.p.clip.clone();
            if !has_shape {
                plan_items(obj, None, &clip, visibility == "grayed", &layer_id, &mut items, &mut boxes);
                continue;
            }
            let style = if styles.is_empty() { None } else { styles.iter().rev().find(|(k, _)| str_of(k) == Some(obj.id())).map(|(_, s)| s) };
            if let Some((item, bx)) = item_of(drawing, listed, obj, None, &clip, page_box, visibility == "grayed", &layer_id, style, per_inch, paper_scale(layer), numbers)? {
                items.push(item);
                boxes.push(bx);
            }
        }
    }
    let b = union_bounds(&boxes);
    Ok((items, b))
}

/// pickLayers(layers, ids): the asked layers in order, a repeat dropped (its first place kept, its last value), or every
/// layer that is not hidden.
fn pick_layers<'l>(layers: &'l [Value], ids: Option<&[String]>) -> R<Vec<&'l Value>> {
    let Some(ids) = ids else {
        return Ok(layers.iter().filter(|l| str_of(l.get("visibility")) != Some("hidden")).collect());
    };
    let mut out: Vec<(&str, &Value)> = Vec::new();
    for id in ids {
        let Some(l) = layers.iter().find(|l| str_of(l.get("id")) == Some(id.as_str())) else {
            // findLayer's error (vwx bounds.ts), which drawPdf throws in these words
            return Err(format!("unknown layer id: {id}"));
        };
        match out.iter_mut().find(|(k, _)| *k == id.as_str()) {
            Some(e) => e.1 = l,
            None => out.push((id.as_str(), l)),
        }
    }
    Ok(out.into_iter().map(|(_, l)| l).collect())
}

/// readFontList (fonts.ts): the font list's names.
pub(crate) fn font_list(doc: &Doc) -> R<Vec<String>> {
    let t = &doc.tree;
    let Some(&r) = doc.roots.iter().find(|&&i| t.ty(i) == FONT_LIST) else { return Ok(Vec::new()) };
    let d = t.data[r];
    let n = if d.len() >= FONT_FIRST { dview::u16(d, FONT_COUNT)? as usize } else { 0 };
    if FONT_FIRST + FONT_ENTRY * n > d.len() {
        return Ok(Vec::new());
    }
    let mut names = Vec::with_capacity(n);
    for i in 0..n {
        let at = FONT_FIRST + FONT_ENTRY * i + FONT_NAME;
        let mut units: Vec<u16> = Vec::new();
        let mut k = 0;
        while k < FONT_NAME_BYTES {
            let c = dview::u16(d, at + k)?;
            if c == 0 {
                break;
            }
            units.push(c);
            k += 2;
        }
        names.push(String::from_utf16(&units).map_err(|_| handed("a font name that is not text"))?);
    }
    Ok(names)
}

/// What exportPdf takes, as plain data.
struct Opts {
    version: String,
    layer_ids: Option<Vec<String>>,
    views: Vec<Value>,
    include_hidden: bool,
    paper: Option<(f64, f64)>,
    title: String,
    /// the ids hidden in the drawing (the TypeScript's withoutHidden), each hiding the object and its children
    hidden: Vec<String>,
    /// a warm-up (warmSample): the export of a sample of the drawing's objects, made and dropped (warm_sample)
    warm_sample: bool,
}

/// The hidden ids of an opts or op input: a list of text, none when absent.
fn hidden_of(v: &Value) -> R<Vec<String>> {
    match v {
        Value::Undefined | Value::Null => Ok(Vec::new()),
        Value::Arr(a) => a.iter().map(|x| str_of(x).map(|s| s.to_string()).ok_or_else(|| handed("a hidden id that is not text"))).collect(),
        _ => Err(handed("hidden ids that are not a list")),
    }
}

fn opts_of(v: &Value) -> R<Opts> {
    let layer_ids = match v.get("layerIds") {
        Value::Undefined => None,
        Value::Arr(a) => Some(a.iter().map(|x| str_of(x).map(|s| s.to_string()).ok_or_else(|| handed("a layer id that is not a string"))).collect::<R<Vec<_>>>()?),
        _ => return Err(handed("layerIds that are not a list")),
    };
    let views = match v.get("views") {
        Value::Undefined | Value::Null => Vec::new(),
        Value::Arr(a) => a.clone(),
        _ => return Err(handed("views that are not a list")),
    };
    let paper = match v.get("pageSize") {
        Value::Undefined | Value::Null => None,
        p => Some((num(p.get("width")), num(p.get("height")))),
    };
    let title = match v.get("title") {
        Value::Undefined | Value::Null => String::new(),
        Value::Str(s) => s.clone(),
        _ => return Err(handed("a title that is not a string")),
    };
    Ok(Opts {
        version: str_of(v.get("version")).unwrap_or("1.7").to_string(),
        layer_ids,
        views,
        include_hidden: matches!(v.get("includeHiddenClasses"), Value::Bool(true)),
        paper,
        title,
        hidden: hidden_of(v.get("hidden"))?,
        warm_sample: matches!(v.get("warmSample"), Value::Bool(true)),
    })
}

/// viewSpec(doc, view, classes, includeHidden): a saved view's layers as its classes show them, a ghosted layer grayed.
fn view_spec(drawing: &Drawing, views: &mut Views, units: &str, layers: &[Value], view: &Value, classes: &FxHashMap<u64, String>, include_hidden: bool, numbers: &mut Numbers) -> R<PageSpec> {
    let b = bbox(view.get("box"));
    let scale = num(view.get("scale"));
    if !is_finite_box(&b) || !(b.x1 > b.x0 && b.y1 > b.y0) {
        return Ok(PageSpec::View { box_: b, scale, items: Vec::new() });
    }
    let mut shown = classes.clone();
    for (k, v) in entries(view.get("classes")) {
        let key = js::map_key(num(&k));
        if let (Some(_), Some(vis)) = (shown.get(&key), str_of(&v)) {
            shown.insert(key, vis.to_string());
        }
    }
    let mut items = Vec::new();
    for l in view.get("layers").as_arr().unwrap_or(&[]) {
        let id = str_of(l.get("id")).unwrap_or("");
        let Some(layer) = layers.iter().find(|x| str_of(x.get("id")) == Some(id)) else { continue };
        let ghosted = truthy(l.get("ghosted"));
        for mut item in collect(drawing, views, units, layer, &shown, include_hidden, false, numbers)?.0 {
            if ghosted {
                item.grayed = true;
            }
            items.push(item);
        }
    }
    Ok(PageSpec::View { box_: b, scale, items })
}

/// The drawing's pages of the opts (gatherPages) and what they draw with (gatherDrawData).
fn gather(doc: &Doc, units: &str, opts: &Opts) -> R<Input> {
    let pidx = pdf_index_of(doc, Some(units))?;
    let lists = layer_lists(doc)?;
    let classes = visibility_classes(doc)?;
    let sample = if opts.warm_sample { Some(warm_sample(&pidx)?) } else { None };
    let drawing = match &sample {
        Some(objects) => drawing_sampled(doc, &pidx, objects)?,
        None => drawing_of(doc, &pidx)?,
    };
    gather_with(doc, drawing, &lists.0, &classes, units, opts)
}

/// The warm-up's sample of the held drawing (warm_sample): for each layer, the objects that are the first of their kind, shape
/// kind and features (a fill, a pen, markers, a shadow, a clip, a parent, plan lines, a name...) in the drawing, in layer order.
/// An export of the sample reaches the code an export of the whole drawing reaches, the lazy compile of the module's code
/// included, at the cost of a few objects instead of every one: the first export after the warm-up is then as fast as a warm
/// one. Each layer keeps its place (an empty list where it has no sampled object), so the sample's ids are the layers' own.
fn warm_sample(pidx: &PdfIndex) -> R<Vec<Vec<PdfObj>>> {
    let mut seen: FxHashSet<(u32, u32, Option<&str>)> = FxHashSet::default();
    let mut out: Vec<Vec<PdfObj>> = Vec::with_capacity(pidx.layers.len());
    for list in &pidx.layers {
        let objects = list.as_ref().map_err(|e| if e.contains("to_typescript") { e.clone() } else { handed("a layer's object list failed in the module") })?;
        let mut picked: Vec<PdfObj> = Vec::new();
        for o in objects {
            let flags = (o.shape.is_some() as u32)
                | (o.attrs.is_some() as u32) << 1
                | (o.markers.is_some() as u32) << 2
                | (o.shadow.is_some() as u32) << 3
                | (o.fill_map.is_some() as u32) << 4
                | (o.pattern_scale.is_some() as u32) << 5
                | (o.plan_lines.is_some() as u32) << 6
                | (o.plan_place.is_some() as u32) << 7
                | (o.clip.is_some() as u32) << 8
                | (o.in_classes.is_some() as u32) << 9
                | (o.wireframe as u32) << 10
                | (o.parent.is_some() as u32) << 11
                | (o.name.is_some() as u32) << 12;
            let shape_kind = o.shape.as_ref().map(|s| s.kind.as_str());
            if seen.insert((o.kind, flags, shape_kind)) {
                picked.push(o.clone());
            }
        }
        out.push(picked);
    }
    Ok(out)
}

/// drawing_of for a warm-up sample (warm_sample): the sample's lists, in the index's layer order.
fn drawing_sampled<'v>(doc: &'v Doc, pidx: &'v Rc<PdfIndex>, sample: &'v [Vec<PdfObj>]) -> R<Drawing<'v>> {
    let t = &doc.tree;
    let mut lists: Vec<(String, Listed)> = Vec::with_capacity(sample.len());
    for (k, objects) in sample.iter().enumerate() {
        lists.push((t.guid(doc.layer_recs[k]), Listed::of(k, objects, &pidx.strs)?));
    }
    Ok(Drawing::sampled(lists, pidx, doc))
}

/// The layers and classes as the writers' gathers read them (model_gather.rs's lists, made once for the Doc).
fn layer_lists(doc: &Doc) -> R<Rc<(Vec<Value>, Vec<Value>)>> {
    model_gather::lists(doc).map_err(|e| if e.contains("to_typescript") { e } else { handed("the layers or classes are not a list") })
}

/// The visibility of each class, by index (a class without one is not listed, as the drawing's looks read it).
fn visibility_classes(doc: &Doc) -> R<FxHashMap<u64, String>> {
    let lists = layer_lists(doc)?;
    let mut classes: FxHashMap<u64, String> = FxHashMap::default();
    for c in &lists.1 {
        if let Some(v) = str_of(c.get("visibility")) {
            classes.insert(js::map_key(num(c.get("index"))), v.to_string());
        }
    }
    Ok(classes)
}

/// The PDF export's typed index of the held drawing for `units` (pdf_build.rs's pdf_built), kept in the Doc (DocMemo.pdf_index)
/// until its records change: after an edit, the one kept from before is patched where the edit allows (pdf_build.rs's
/// patch_pdf), else built whole. A drawing with a deferred object is handed to the TypeScript.
pub(crate) fn pdf_index_of(doc: &Doc, units: Option<&str>) -> R<Rc<PdfIndex>> {
    if let Some(b) = doc.memo.pdf_index.borrow().as_ref() {
        if b.units.as_deref() == units {
            return Ok(b.index.clone());
        }
    }
    let kept = doc.memo.prior.borrow_mut().as_mut().and_then(|p| p.pdf.take());
    let built = match kept.and_then(|k| super::pdf_build::patch_pdf(doc, k, units)) {
        Some(b) => b,
        None => {
            let (b, def) = super::pdf_build::pdf_built(doc, units);
            if !def.exact.is_empty() || !def.prefix.is_empty() {
                return Err(handed("an object the typed index defers"));
            }
            b
        }
    };
    let index = built.index.clone();
    *doc.memo.pdf_index.borrow_mut() = Some(built);
    Ok(index)
}

/// Operation 1095 pdfIndexCounts [held, units]: builds and keeps the PDF export's typed index of every layer (pdf_index_of: patched
/// after an edit where it can be), answering its counts. The warm-up of exportPdf and layersPage (model.ts's warmHeldExport)
/// builds this, not the Value index (op 1092): it is what their warm gate reads.
pub fn pdf_index_counts_op(input: &Value) -> R<Value> {
    let id = input.at(0).as_f64().ok_or_else(|| handed("the held id is not a number"))?;
    let units = str_of(input.at(1)).map(|s| s.to_string());
    with_doc(id, |doc| {
        let idx = pdf_index_of(doc, units.as_deref())?;
        let (mut objects, mut bad) = (0usize, 0usize);
        for l in &idx.layers {
            match l {
                Ok(v) => objects += v.len(),
                Err(_) => bad += 1,
            }
        }
        Ok(Obj::new().set("layers", idx.layers.len() as f64).set("objects", objects as f64).set("errLayers", bad as f64).into())
    })
}

/// Whether the PDF index for `units` is built and kept in the Doc (the warm check of exportPdf and layersPage, warmOnly).
pub(crate) fn pdf_index_is_built(doc: &Doc, units: &str) -> bool {
    doc.memo.pdf_index.borrow().as_ref().is_some_and(|b| b.units.as_deref() == Some(units))
}

/// Whether the PDF index for `units` can be had without building it whole: built and kept, or kept from before an edit and
/// patched now (then kept). The warm check of exportPdf and layersPage: a drawing the patch can't follow goes to the TypeScript.
pub(crate) fn pdf_index_is_cheap(doc: &Doc, units: &str) -> bool {
    if pdf_index_is_built(doc, units) {
        return true;
    }
    let kept = doc.memo.prior.borrow_mut().as_mut().and_then(|p| p.pdf.take());
    match kept.and_then(|k| super::pdf_build::patch_pdf(doc, k, Some(units))) {
        Some(b) => {
            *doc.memo.pdf_index.borrow_mut() = Some(b);
            true
        }
        None => false,
    }
}

/// The held drawing's object lists by layer id (the index is in layer record order, as layers() lists them): the PDF
/// index's lists.
fn drawing_of<'v>(doc: &'v Doc, pidx: &'v Rc<PdfIndex>) -> R<Drawing<'v>> {
    let t = &doc.tree;
    let mut lists: Vec<(String, Listed)> = Vec::with_capacity(pidx.layers.len());
    for (k, list) in pidx.layers.iter().enumerate() {
        let id = t.guid(doc.layer_recs[k]);
        match list {
            Ok(objects) => lists.push((id, Listed::of(k, objects, &pidx.strs)?)),
            Err(e) => return Err(if e.contains("to_typescript") { e.clone() } else { handed("a layer's object list failed in the module") }),
        }
    }
    Ok(Drawing::new(lists, pidx, doc))
}

/// gatherDrawData(doc, specs): the colours, fonts, line types, hatches, gradients and layer groups the specs draw with.
fn draw_data(doc: &Doc, specs: &[PageSpec], layers: &[Value]) -> R<Data> {
    let tables = model_gather::tables(doc)?;
    let hatches: Vec<(f64, Value)> = tables.hatches.iter().map(|(i, h)| (*i as f64, hatch_value(h))).collect();
    let gradients: Vec<(f64, Vec<Stop>)> = tables
        .gradients
        .iter()
        .map(|(i, stops)| (*i as f64, stops.iter().map(|s| Stop { at: s.at, color: s.color.clone(), midpoint: s.midpoint }).collect()))
        .collect();
    let mut colors: Vec<(f64, String)> = Vec::new();
    let mut seen: FxHashMap<u64, ()> = FxHashMap::default();
    let mut used = |i: f64, colors: &mut Vec<(f64, String)>| {
        if seen.insert(js::map_key(i), ()).is_none() {
            colors.push((i, doc.color(i)));
        }
    };
    for (_, h) in &hatches {
        used(num(h.get("background")), &mut colors);
        for l in h.get("lines").as_arr().unwrap_or(&[]) {
            used(num(l.get("color")), &mut colors);
        }
    }
    // each picture fill's colour, once by its index (gatherDrawData's pictures)
    let mut pictures: Vec<(f64, Option<String>)> = Vec::new();
    let mut picture_seen: FxHashMap<u64, ()> = FxHashMap::default();
    for spec in specs {
        let items = match spec {
            PageSpec::Layer { items, .. } | PageSpec::View { items, .. } => items,
        };
        for item in items {
            if let Some(a) = &item.attrs {
                used(a.pen_fore, &mut colors);
                used(a.fill_fore, &mut colors);
                used(a.fill_back, &mut colors);
                if a.fill_pattern < 0.0 && picture_seen.insert((-a.fill_pattern).to_bits(), ()).is_none() {
                    pictures.push((-a.fill_pattern, picture_colour_of(doc, -a.fill_pattern)?));
                }
            }
            if let Some(s) = &item.shadow {
                used(s.s.color, &mut colors);
            }
        }
    }
    let line_types = tables.line_types.clone();
    let groups = layers
        .iter()
        .enumerate()
        .map(|(order, l)| {
            let name = [l.get("name"), l.get("title")].iter().find_map(|v| str_of(v).filter(|s| !s.is_empty())).unwrap_or("Layer").to_string();
            Group { id: str_of(l.get("id")).unwrap_or("").to_string(), key: format!("L{}", order + 1), name, order: order as f64 }
        })
        .collect();
    Ok(Data {
        colors,
        fonts: tables.fonts.clone(),
        line_types,
        hatch_grounds: hatches.iter().map(|(i, h)| (*i, num(h.get("background")))).collect(),
        pictures,
        hatches,
        gradients,
        groups,
    })
}

fn gather_with(doc: &Doc, drawing: Drawing<'_>, layers: &[Value], classes: &FxHashMap<u64, String>, units: &str, opts: &Opts) -> R<Input> {
    // pickLayers first, as gatherPages runs it before any object is read: an unknown id throws whatever the layers hold
    let picked = pick_layers(layers, opts.layer_ids.as_deref())?;
    let drawing = drawing.hiding(&opts.hidden);
    let mut views = Views::new(doc)?;
    let mut numbers = Numbers::default();

    let explicit = opts.layer_ids.is_some();
    let mut specs: Vec<PageSpec> = Vec::new();
    for layer in picked {
        let (items, box_) = collect(&drawing, &mut views, units, layer, classes, opts.include_hidden, opts.paper.is_none(), &mut numbers)?;
        if items.is_empty() && !explicit {
            continue;
        }
        let page = match layer.get("page") {
            Value::Undefined | Value::Null => None,
            p => Some((num(p.get("width")), num(p.get("height")))),
        };
        specs.push(PageSpec::Layer {
            kind_design: str_of(layer.get("kind")) == Some("design"),
            kind_sheet: str_of(layer.get("kind")) == Some("sheet"),
            scale: num(layer.get("scale")),
            page,
            items,
            box_,
        });
    }
    for view in &opts.views {
        specs.push(view_spec(&drawing, &mut views, units, layers, view, classes, opts.include_hidden, &mut numbers)?);
    }

    let data = draw_data(doc, &specs, layers)?;
    Ok(Input { data, specs, paper: opts.paper, shadows: true, shadings_ok: true, optional_content: opts.version != "1.4", han_cn: false })
}

/// exportPdf from a held drawing: the file and what its notes are made of.
fn export(doc: &Doc, units: &str, opts: &Opts) -> R<Value> {
    let mut input = gather(doc, units, opts)?;
    let mut drawn = write_draw::draw_pages(&input)?;
    if drawn.wants_cn {
        input.han_cn = true;
        drawn = write_draw::draw_pages(&input)?;
    }
    let mut pages: Vec<Page> = std::mem::take(&mut drawn.pages);
    if pages.is_empty() {
        pages.push(blank_page(opts.paper));
    }
    let has_user_unit = opts.version == "1.6" || opts.version == "1.7";
    let scaled = if has_user_unit { 0 } else { pages.iter().filter(|p| js::max(p.width, p.height) > MAX_PAGE_PT).count() };
    // the layers the pages draw, in the drawing's layer order (a sort by order, stable as Array.prototype.sort is)
    let mut used: Vec<&Group> = drawn.used_groups.iter().filter_map(|id| input.data.groups.iter().find(|g| &g.id == id)).collect();
    used.sort_by(|a, b| a.order.partial_cmp(&b.order).unwrap_or(std::cmp::Ordering::Equal));
    let groups: Vec<write::Group> = if opts.version != "1.4" {
        used.iter().map(|g| write::Group { id: g.id.clone(), key: g.key.clone(), name: g.name.clone() }).collect()
    } else {
        Vec::new()
    };
    let wpages: Vec<write::Page> = pages
        .into_iter()
        .map(|p| write::Page { width: p.width, height: p.height, content: p.content, states: p.states, shadings: p.shadings, images: p.images, fonts: p.fonts, groups: p.groups })
        .collect();
    let images: Vec<write::Image> = std::mem::take(&mut drawn.images).into_iter().map(|im| write::Image { dict: im.dict, data: im.data, smask: im.smask }).collect();
    let fonts = &drawn.text_fonts;
    let roots: Vec<(String, f64)> = fonts.roots.iter().map(|(k, i)| (k.clone(), *i as f64)).collect();
    let objects: Vec<write::Obj> = fonts
        .objects
        .iter()
        .map(|o| match o {
            super::pdf_text::FontObject::Text(s) => write::Obj::Text(s.clone()),
            super::pdf_text::FontObject::Data(s) => write::Obj::Data(s.clone().into_bytes()),
        })
        .collect();
    let bytes = write_parts(wpages, images, &opts.title, &opts.version, &roots, objects, &groups)?;
    Ok(Obj::new()
        .set("bytes", Value::Bytes(bytes))
        .set("scaled", scaled as f64)
        .set("unwritten", drawn.unwritten as f64)
        .set("leftOut", Value::Arr(drawn.left_out.iter().map(|k| Value::Str(k.clone())).collect()))
        .into())
}

/// layersPage(doc, layerIds, scale) from the held drawing (write.ts's layersPage): the given layers drawn together on one
/// page at 1:`scale`, the area their drawings cover plus the margin. Each layer is gathered once: its items are the ones
/// viewSpec gathers for the page (no class overrides, a ghosted layer's grayed), and the box is the union of the boxes
/// of the layers that draw. Drawn with no shadows, no shading and no optional content, in Han JP unless the text wants
/// CN. Null when nothing is drawn; the page's pictures and extra fonts come back as the TypeScript's do.
fn layers_page(doc: &Doc, units: &str, layer_ids: &[String], scale: f64, hidden: &[String], warm: bool) -> R<Value> {
    let pidx = pdf_index_of(doc, Some(units))?;
    let lists = layer_lists(doc)?;
    let layers = &lists.0;
    let classes = visibility_classes(doc)?;
    // a warm-up draws a sample of the drawing (warm_sample), which reaches the same code at a few objects
    let sample = if warm { Some(warm_sample(&pidx)?) } else { None };
    let drawing = match &sample {
        Some(objects) => drawing_sampled(doc, &pidx, objects)?,
        None => drawing_of(doc, &pidx)?,
    }
    .hiding(hidden);
    let mut views = Views::new(doc)?;
    let mut numbers = Numbers::default();

    let mut boxes: Vec<BBox> = Vec::new();
    let mut items: Vec<Item> = Vec::new();
    for id in layer_ids {
        // layers.find: the first layer under the id; one that isn't there is left out
        let Some(layer) = layers.iter().find(|l| str_of(l.get("id")) == Some(id.as_str())) else { continue };
        let (mut own, box_) = collect(&drawing, &mut views, units, layer, &classes, false, false, &mut numbers)?;
        if let Some(b) = box_ {
            if !own.is_empty() {
                boxes.push(b);
            }
        }
        if str_of(layer.get("visibility")) == Some("grayed") {
            for item in own.iter_mut() {
                item.grayed = true;
            }
        }
        items.extend(own);
    }
    let Some(box_) = union_bounds(&boxes) else { return Ok(Value::Null) };
    // a view with no area gathers no items (viewSpec), so its page is blank
    let items = if is_finite_box(&box_) && box_.x1 > box_.x0 && box_.y1 > box_.y0 { items } else { Vec::new() };
    let specs = vec![PageSpec::View { box_, scale, items }];
    let data = draw_data(doc, &specs, &layers)?;
    let mut input = Input { data, specs, paper: None, shadows: false, shadings_ok: false, optional_content: false, han_cn: false };
    let mut drawn = write_draw::draw_pages(&input)?;
    if drawn.wants_cn {
        input.han_cn = true;
        drawn = write_draw::draw_pages(&input)?;
    }
    let unwritten = drawn.unwritten;
    let pictures = drawn.pictures;
    let fonts = drawn.last_fonts;
    let page = drawn.pages.into_iter().next().ok_or_else(|| handed("the drawing made no page"))?;
    // picturesOf: the pictures the page draws, in the order they were made
    let drawn_names: std::collections::HashSet<&str> = page.images.iter().map(|n| n.as_str()).collect();
    let pictures: Vec<(Value, Value)> = pictures.into_iter().filter(|(n, _)| drawn_names.contains(n.as_str())).map(|(n, b)| (Value::Str(n), Value::Bytes(b))).collect();
    Ok(Obj::new()
        .set("width", page.width)
        .set("height", page.height)
        .set("content", page.content)
        .set("states", Value::Map(page.states.into_iter().map(|(k, v)| (Value::Str(k), Value::Str(v))).collect()))
        .set("images", page.images.len() as f64)
        .set("fonts", Value::Map(fonts.into_iter().map(|(n, v)| (Value::Str(n), v)).collect()))
        .set("unwritten", unwritten as f64)
        .set("pictures", Value::Map(pictures))
        .into())
}

/// Operation 1116: layersPage [heldId, units, layerIds, scale, warmOnly, hidden, warmSample] -> the DrawnPage, or null when
/// nothing is drawn. With warmOnly, a drawing whose object index is neither built nor patchable is handed to the TypeScript.
/// With warmSample (the warm-up of the Export EPSF dialog), the page is drawn from a sample of the drawing (warm_sample).
pub fn layers_page_op(input: &Value) -> R<Value> {
    let id = input.at(0).as_f64().ok_or_else(|| handed("the held id is not a number"))?;
    let Some(units) = str_of(input.at(1)).map(|s| s.to_string()) else { return Err(handed("the drawing's units were not given")) };
    let mut layer_ids: Vec<String> = Vec::new();
    for v in input.at(2).as_arr().ok_or_else(|| handed("the layer ids are not a list"))? {
        match v {
            Value::Str(s) => layer_ids.push(s.clone()),
            _ => return Err(handed("a layer id that is not a string")),
        }
    }
    let scale = input.at(3).as_f64().ok_or_else(|| handed("the scale is not a number"))?;
    let warm_only = matches!(input.at(4), Value::Bool(true));
    let hidden = hidden_of(input.at(5))?;
    let warm = matches!(input.at(6), Value::Bool(true));
    with_doc(id, |doc| {
        if warm_only && !pdf_index_is_cheap(doc, &units) {
            return Err(handed("the module's object index of the drawing is neither built nor patchable"));
        }
        layers_page(doc, &units, &layer_ids, scale, &hidden, warm)
    })
}

/// Operation 1096 exportPdfOnce [units, lengths, at, size, plan, opts]: exportPdf made from the drawing's records in the
/// module's room (held_doc.rs's room_held inputs), for one call: a Doc is built for it, the typed index of the export
/// with it, and both are dropped when the call returns (with_room_doc), so the module keeps no copy. The same answer as
/// operation 1113 for the same drawing.
pub fn export_once_op(input: &Value) -> R<Value> {
    let Some(units) = str_of(input.at(0)).map(|s| s.to_string()) else { return Err(handed("the drawing's units were not given")) };
    let opts = opts_of(input.at(5))?;
    with_room_doc(input.at(1), input.at(2), input.at(3), input.at(4), |doc| export(doc, &units, &opts))
}

/// Operation 1097 layersPageOnce [units, lengths, at, size, plan, layerIds, scale, hidden]: operation 1116 (cold, not
/// warm) for the drawing's records in the module's room, as export_once_op does for 1113.
pub fn layers_page_once_op(input: &Value) -> R<Value> {
    let Some(units) = str_of(input.at(0)).map(|s| s.to_string()) else { return Err(handed("the drawing's units were not given")) };
    let mut layer_ids: Vec<String> = Vec::new();
    for v in input.at(5).as_arr().ok_or_else(|| handed("the layer ids are not a list"))? {
        match v {
            Value::Str(s) => layer_ids.push(s.clone()),
            _ => return Err(handed("a layer id that is not a string")),
        }
    }
    let scale = input.at(6).as_f64().ok_or_else(|| handed("the scale is not a number"))?;
    let hidden = hidden_of(input.at(7))?;
    with_room_doc(input.at(1), input.at(2), input.at(3), input.at(4), |doc| layers_page(doc, &units, &layer_ids, scale, &hidden, false))
}

/// Operation 1113.
pub fn export_op(input: &Value) -> R<Value> {
    let id = input.at(0).as_f64().ok_or_else(|| handed("the held id is not a number"))?;
    let Some(units) = str_of(input.at(1)).map(|s| s.to_string()) else { return Err(handed("the drawing's units were not given")) };
    let opts = opts_of(input.at(2))?;
    let warm_only = matches!(input.at(2).get("warmOnly"), Value::Bool(true));
    with_doc(id, |doc| {
        if warm_only && !pdf_index_is_cheap(doc, &units) {
            return Err(handed("the module's object index of the drawing is neither built nor patchable"));
        }
        export(doc, &units, &opts)
    })
}
