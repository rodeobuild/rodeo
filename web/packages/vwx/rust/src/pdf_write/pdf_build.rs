//! The PDF export's typed index built straight from the held records (stage 2b): pdf_index.rs's PdfObj lists, one per layer,
//! in the order the Value index (model_index.rs's objects_of_layer) gives its objects, without a Value per object.
//!
//! The walk mirrors model_index.rs's visit_kid / visit_one / info_of with the same tests and the same errors. Fields that
//! are Values in the Value index (markers, shadows, fill mappings, a worksheet cell's attributes) are built as Values
//! here and read with the same from_value, which keeps them exact; the rest is typed. Frames keep their clips as Clip
//! (read once per viewport).
//!
//! Expansions: a symbol instance lists its drawables and the meshes it shows in plan after itself, and a worksheet image
//! lists its cells; a dimension lists its two ticks after itself; a mesh with plan lines carries them (the mesh plan path).
//! Each expansion gets the same post-pass as the Value index (clip, patternScale, inClasses and the held shadow and
//! opacity, model_index.rs's visit_one).
//!
//! Deferred: an object of the Value index the typed index leaves out or has not finished, recorded in Deferred (an exact
//! id, or a prefix `<id>/`); the parity check counts them and checks nothing else against them. Nothing is deferred now.

use rodeo_format::wasm::{is_to_typescript, to_typescript};
use rodeo_format::{js, Obj, Value};

use crate::affine::{apply_affine, compose_affine};
use crate::attrs::{Pen, BY_CLASS};
use crate::bounds::bbox_of_points;
use crate::dview;
use crate::encode::{is_identity, plan_frame, read_fill_mapping, read_instance_placement, read_plugin_matrix};
use crate::geometry::{cached_text_placement, on_viewport_sheet, viewport_group_drawn};
use crate::index_helpers::{drop_shadow_from, markers_from, mirror_markers, plan_lines_box, worksheet_attributes};
use crate::model_doc::Doc;
use crate::model_index::{class_index, crop_value, kids_of, last_of, marker, mesh_shows_in_plan, rec_in, symbol_drawables, symbol_meshes, walking, worksheet_of_name, Kept, LayerRuns, SYMBOL_DEF};
use crate::worksheet::WORKSHEET;
use crate::model_index_plan::{def_of, has_plan_geometry, is_placed_pdf, is_plan_part, not_in_plan, unlisted_path};
use crate::model_plan as P;
use crate::model_sheet as S;
use crate::model_tree as T;
use crate::model_tree::R;
use crate::types::{field, items, num, truthy, Affine, BBox, DropShadow, FillMapping, LineMarkers, Pt, Shape};
use crate::vwx_dimension::{dimension_ticks, DimensionChild};
use crate::worksheet::{read_worksheet, read_worksheet_image, ws_grid_value};

use super::gather::clip_of;
use super::pdf_index::{pen_attrs, Bounds, PdfIndex, PdfObj, Strings};
use std::rc::Rc;
use super::write_draw::{self, Clip};

/// Record types (model_index.rs's constants).
const TEXT: u32 = 10;
const LINE: u32 = 2;
const SYMBOL: u32 = 15;
const POLY3D: u32 = 25;
const LOCUS3D: u32 = 9;
const MESH: u32 = 40;
const MESH_FACE: u32 = 41;
const DIMENSION: u32 = 63;
const WORKSHEET_IMAGE: u32 = 56;
const VIEWPORT: u32 = 122;
const PLUGIN: u32 = T::PLUGIN;
const DLVP_LAYER: u32 = 29;
const FILL_MAPPING: u32 = 121;
const LIGHT: u32 = 81;
const OPEN_CONTAINERS: [u32; 2] = [11, 68];
const OWN_FRAME: [u32; 4] = [24, 34, 38, 84];
const MOVABLE_3D: [u32; 7] = [24, 34, 38, 84, 25, 40, 9];
const ATTR_END: usize = 0x68;
const NAME_AT: usize = 0x1a;
const SYMBOL_AT: usize = 0x8e;
/// MM_PER_POINT (worksheet.ts)
const MM_PER_POINT: f64 = 25.4 / 72.0;

type Clipped = Result<Option<Clip>, String>;

/// What a visit's frame gives its objects (model_index.rs's Held): a drop shadow and the fill and pen opacity shares.
#[derive(Clone)]
struct THeld {
    shadow: Option<Value>,
    fill: f64,
    pen: f64,
}

/// Where a visit is (model_index.rs's Frame), with the clips typed.
#[derive(Clone)]
struct TFrame {
    in_view: Affine,
    crop: Clipped,
    sheet: Option<(Affine, Clipped)>,
    outer: Vec<f64>,
    upright: bool,
    plan: bool,
    held: THeld,
    unlisted: bool,
    run: Option<Pt>,
    /// inside a solid subtraction: what is left of it in plan (frame_trim)
    trim: Option<P::Trim>,
}

/// The objects the typed index leaves out or has not finished, for the parity check: exact ids, and prefixes (each ends in
/// `/`) of the ids an expansion lists under an object.
#[derive(Default, Debug)]
pub struct Deferred {
    pub exact: Vec<String>,
    pub prefix: Vec<String>,
}

/// The build's state: the strings the objects refer to, the deferred objects, and the drawing's units.
struct St {
    strs: Strings,
    deferred: Deferred,
    units: Option<String>,
}

/// One object under construction: its fields, and its shadow as the Value it holds (hold may change it).
#[derive(Clone)]
struct Info {
    p: PdfObj,
    shadow: Option<Value>,
}

fn top_frame() -> TFrame {
    TFrame {
        in_view: Affine { a: 1.0, b: 0.0, c: 0.0, d: 1.0, e: 0.0, f: 0.0 },
        crop: Ok(None),
        sheet: None,
        outer: Vec::new(),
        upright: false,
        plan: false,
        held: THeld { shadow: None, fill: 1.0, pen: 1.0 },
        unlisted: false,
        run: None,
        trim: None,
    }
}

/// The PDF export's typed index as the Doc keeps it (gather.rs's pdf_index_of): the index, each layer's records (what a patch
/// after an edit reads: model_index's LayerRuns), the units it was made in, and whether it was patched rather than built.
pub struct PdfBuilt {
    pub(crate) units: Option<String>,
    pub(crate) index: Rc<PdfIndex>,
    pub(crate) layers: Vec<LayerRuns>,
}

/// The drawing's typed index built whole, with each layer's records and the deferred objects it left (none when it can be
/// kept: pdf_index_of refuses a drawing with any).
pub fn pdf_built(doc: &Doc<'_, '_>, units: Option<&str>) -> (PdfBuilt, Deferred) {
    let mut st = St { strs: Strings::default(), deferred: Deferred::default(), units: units.map(str::to_string) };
    let mut lists = Vec::with_capacity(doc.layer_recs.len());
    let mut layers = Vec::with_capacity(doc.layer_recs.len());
    for &l in doc.layer_recs.iter() {
        let (list, info) = layer_objs(doc, &mut st, l);
        lists.push(list);
        layers.push(info);
    }
    let index = PdfIndex { strs: st.strs, layers: lists };
    (PdfBuilt { units: units.map(str::to_string), index: Rc::new(index), layers }, st.deferred)
}

/// objects_of_layer's list for the layer record `layer`, with its runs (model_index's LayerRuns: where each object starts
/// in the list, and its records).
fn layer_objs(doc: &Doc<'_, '_>, st: &mut St, layer: usize) -> (R<Vec<PdfObj>>, LayerRuns) {
    let t = &doc.tree;
    let layer_id = t.guid(layer);
    // at most one object for each record of the layer (an object is one or more records): reserved, so the list is not
    // doubled as it grows (each doubling is new memory)
    let mut out = Vec::with_capacity(last_of(t, layer) - layer + 1);
    let mut runs = Vec::new();
    let top = top_frame();
    let mut res = Ok(());
    walking(|| {
        for c in kids_of(t, layer) {
            runs.push((c - layer, last_of(t, c) - layer, out.len()));
            res = visit_kid(doc, st, &mut out, &layer_id, layer, None, c, &top);
            if res.is_err() {
                break;
            }
        }
    });
    let info = LayerRuns { id: layer_id, start: layer, end: last_of(t, layer), runs: if res.is_ok() { runs } else { Vec::new() } };
    (res.map(|()| out), info)
}

/// model_index.rs's patch for the PDF index: the kept index after an edit, the one layer that held and holds every changed
/// record rebuilt where it changed, each other layer kept (moved along when after the change). None when it must be built
/// whole, in exactly the cases patch refuses (the layers changed, the edit reaches outside one layer's objects or into a
/// symbol definition or worksheet), and when a rebuilt object defers.
pub(crate) fn patch_pdf(doc: &Doc<'_, '_>, kept: Kept<PdfBuilt>, units: Option<&str>) -> Option<PdfBuilt> {
    let Kept { index: built, s, eb, ea, dirty } = kept;
    if dirty || built.units.as_deref() != units || built.layers.len() != doc.layer_recs.len() {
        return None;
    }
    let t = &doc.tree;
    let delta = ea as isize - eb as isize;
    let changed = eb > s || ea > s;
    let mut at: Option<usize> = None;
    if changed {
        let last_before = (eb.max(1) - 1).max(s);
        at = built.layers.iter().position(|p| p.start < s && last_before <= p.end);
        let k = at?;
        if built.layers.iter().enumerate().any(|(j, p)| j != k && p.start <= last_before && p.end >= s) {
            return None;
        }
        for i in s..ea.min(t.data.len()) {
            let mut r = Some(i);
            while let Some(x) = r {
                if matches!(t.ty(x), SYMBOL_DEF | WORKSHEET) {
                    return None;
                }
                r = t.parent_of(x);
            }
        }
    }
    let PdfBuilt { index, layers, .. } = built;
    let PdfIndex { strs, layers: mut lists } = match Rc::try_unwrap(index) {
        Ok(v) => v,
        Err(rc) => (*rc).clone(),
    };
    let mut st = St { strs, deferred: Deferred::default(), units: units.map(str::to_string) };
    let mut out_layers = Vec::with_capacity(layers.len());
    for (k, (p, &l)) in layers.into_iter().zip(doc.layer_recs.iter()).enumerate() {
        if t.guid(l) != p.id {
            return None;
        }
        let start = l;
        let end = last_of(t, l);
        if Some(k) == at {
            if start != p.start || end as isize != p.end as isize + delta || (ea.max(1) - 1).max(s) > end {
                return None;
            }
            let list = std::mem::replace(&mut lists[k], Ok(Vec::new()));
            let (list, runs) = patch_layer_pdf(doc, &mut st, p, l, list, s, ea, delta)?;
            lists[k] = list;
            out_layers.push(runs);
        } else {
            let shift = if p.start >= eb && changed { delta } else { 0 };
            if start as isize != p.start as isize + shift || end as isize != p.end as isize + shift {
                return None;
            }
            out_layers.push(LayerRuns { start, end, ..p });
        }
    }
    if !st.deferred.exact.is_empty() || !st.deferred.prefix.is_empty() {
        return None;
    }
    Some(PdfBuilt { units: units.map(str::to_string), index: Rc::new(PdfIndex { strs: st.strs, layers: lists }), layers: out_layers })
}

/// model_index.rs's patch_layer for the PDF index: layer `p` (record `l`) after an edit to the records [s, ea) inside it,
/// which moved what follows by `delta`: the objects directly in it on either side keep their objects, those between are
/// visited again (with the Strings table the index kept).
#[allow(clippy::too_many_arguments)]
fn patch_layer_pdf(doc: &Doc<'_, '_>, st: &mut St, p: LayerRuns, l: usize, list: R<Vec<PdfObj>>, s: usize, ea: usize, delta: isize) -> Option<(R<Vec<PdfObj>>, LayerRuns)> {
    let t = &doc.tree;
    // a layer whose list was an error is built whole
    let Ok(mut list) = list else { return Some(layer_objs(doc, st, l)) };
    let start = p.start;
    let kids = kids_of(t, l);
    let runs = &p.runs;
    let m = runs.len();
    let rel = |i: usize| i - start;
    let shifted = |x: usize| x as isize + delta;
    // the objects before the change, as they were
    let mut a = 0;
    while a < kids.len() && a < m {
        let c = kids[a];
        let e = last_of(t, c);
        if e >= s || runs[a].0 != rel(c) || runs[a].1 != rel(e) {
            break;
        }
        a += 1;
    }
    // and after it, moved along
    let mut b = 0;
    while b < kids.len() - a && b < m - a {
        let c = kids[kids.len() - 1 - b];
        let r = runs[m - 1 - b];
        if c < ea || shifted(r.0) != rel(c) as isize || shifted(r.1) != rel(last_of(t, c)) as isize {
            break;
        }
        b += 1;
    }
    // every changed record is, and was, in the objects between: not the layer's own (its aux data)
    let eb = (ea as isize - delta) as usize;
    if ea > s && (a >= kids.len() - b || s < kids[a] || ea - 1 > last_of(t, kids[kids.len() - b - 1])) {
        return None;
    }
    if eb > s && (a >= m - b || s < runs[a].0 + start || eb - 1 > runs[m - b - 1].1 + start) {
        return None;
    }
    let from = if a < m { runs[a].2 } else { list.len() };
    let to = if b > 0 { runs[m - b].2 } else { list.len() };
    let layer_id = p.id.clone();
    let top = top_frame();
    let mut mid: Vec<PdfObj> = Vec::new();
    let mut out_runs: Vec<(usize, usize, usize)> = Vec::with_capacity(kids.len());
    out_runs.extend_from_slice(&runs[..a]);
    let failed = walking(|| {
        for &c in &kids[a..kids.len() - b] {
            out_runs.push((rel(c), rel(last_of(t, c)), from + mid.len()));
            if let Err(e) = visit_kid(doc, st, &mut mid, &layer_id, l, None, c, &top) {
                return Some(e);
            }
        }
        None
    });
    if let Some(e) = failed {
        // as building it whole would: the layer's list is the error
        return Some((Err(e), LayerRuns { runs: Vec::new(), end: last_of(t, l), ..p }));
    }
    let moved = (from + mid.len()) as isize - to as isize;
    for r in &runs[m - b..] {
        out_runs.push(((r.0 as isize + delta) as usize, (r.1 as isize + delta) as usize, (r.2 as isize + moved) as usize));
    }
    list.splice(from..to, mid);
    let end = last_of(t, l);
    Some((Ok(list), LayerRuns { runs: out_runs, end, ..p }))
}

/// The visitor's visit: the objects directly in `parent`, each listed (unless unlisted), then what it holds.
fn visit(doc: &Doc<'_, '_>, st: &mut St, out: &mut Vec<PdfObj>, layer_id: &str, parent: usize, parent_id: Option<&str>, f: &TFrame) -> R<()> {
    for c in kids_of(&doc.tree, parent) {
        visit_kid(doc, st, out, layer_id, parent, parent_id, c, f)?;
    }
    Ok(())
}

/// visit's step for one object `c` directly in `parent`: a plug-in the module can't follow is a hand-over marker in its place.
#[allow(clippy::too_many_arguments)]
fn visit_kid(doc: &Doc<'_, '_>, st: &mut St, out: &mut Vec<PdfObj>, layer_id: &str, parent: usize, parent_id: Option<&str>, c: usize, f: &TFrame) -> R<()> {
    let t = &doc.tree;
    let ty = t.ty(c);
    if ty == DLVP_LAYER || (ty == MESH_FACE && t.ty(parent) == MESH) {
        return Ok(());
    }
    if not_in_plan(doc, parent, c)? {
        return Ok(());
    }
    if f.plan && !is_plan_part(doc, c)? {
        return Ok(());
    }
    let hidden = f.unlisted || unlisted_path(doc, parent, c)?;
    if ty == PLUGIN {
        let mut own = Vec::new();
        match visit_one(doc, st, &mut own, layer_id, parent, parent_id, c, f, hidden) {
            Ok(()) => out.extend(own),
            Err(e) if is_to_typescript(&e) => {
                if !hidden {
                    let v = marker(t.guid(c), ty);
                    out.push(PdfObj::from_value(&v, &mut st.strs)?);
                }
            }
            Err(e) => return Err(e),
        }
        Ok(())
    } else {
        visit_one(doc, st, out, layer_id, parent, parent_id, c, f, hidden)
    }
}

/// One object of a visit, `c` in `parent`: listed (unless `hidden`), then its expansion or what it holds.
#[allow(clippy::too_many_arguments)]
fn visit_one(doc: &Doc<'_, '_>, st: &mut St, out: &mut Vec<PdfObj>, layer_id: &str, parent: usize, parent_id: Option<&str>, c: usize, f: &TFrame, hidden: bool) -> R<()> {
    let t = &doc.tree;
    let parent_ty = t.ty(parent);
    let ty = t.ty(c);
    if ty == PLUGIN && is_placed_pdf(t, c) {
        return Err(to_typescript("a placed PDF page"));
    }
    let id_bytes = t.guid_bytes(c);
    let id: &str = std::str::from_utf8(&id_bytes).unwrap_or("");
    let on_sheet = match &f.sheet {
        Some(_) => on_viewport_sheet(&t.geo(c, 1, 0)),
        None => false,
    };
    // a text's placement comes from its cached box (cachedTextPlacement reads nothing else of a record)
    let cached = if ty == TEXT && t.parent_of(c).map(|p| t.ty(p)) == Some(5) { cached_text_placement(&t.geo(c, 1, 2))? } else { None };
    let (m, clip): (Affine, Clipped) = match (&f.sheet, on_sheet) {
        (Some((sm, sclip)), true) => (*sm, sclip.clone()),
        _ => (
            match cached {
                Some(cm) => compose_affine(&f.in_view, &cm),
                None => f.in_view,
            },
            f.crop.clone(),
        ),
    };
    let k = js::hypot(&[m.a, m.b]);
    // a plug-in's light objects are its 3D part (a Heliodon's sun): only its own drawing shows in plan
    let shape: Option<Shape> = if f.upright && ty == LIGHT {
        None
    } else if is_identity(&m) {
        match (P::shape_of(t, c)?, &f.trim) {
            (Some(s), Some(trim)) => P::trimmed_shape(Some(s.to_value()), Some(trim))?.map(|v| Shape::from_value(&v)),
            (s, _) => s.map(canon_shape),
        }
    } else {
        let swept = P::swept_shape(t, c, &m, f.run)?;
        let placed = match swept { Some(s) => Some(s), None => P::placed_shape(t, c, &m, f.upright)? };
        match P::trimmed_shape(placed, f.trim.as_ref())? {
            Some(v) if truthy(&v) => Some(Shape::from_value(&v)),
            _ => None,
        }
    };
    let mut info = info_of_t(doc, st, c, id, parent_id, shape, &m)?;
    if is_identity(&m) && if ty == MESH { mesh_shows_in_plan(t, c)? } else { P::edges_show_on_layer(t, c)? } {
        if let Some(lines) = P::mesh_plan(t, c)? {
            if !lines.is_empty() {
                info.p.plan_lines = Some(lines);
            }
        }
    }
    info.p.clip = clip.clone()?;
    if k != 1.0 {
        info.p.pattern_scale = Some(k);
    }
    if !f.outer.is_empty() {
        info.p.in_classes = Some(f.outer.clone());
    }
    hold_t(&mut info, &f.held);
    // a plug-in's opacity fades its whole drawing, which casts its shadow; a group's shadow is cast by its parts
    let (fill, pen) = match info.p.attrs {
        Some(a) if ty == PLUGIN => (a.fill_opacity.unwrap_or(f64::NAN) / 100.0, a.pen_opacity.unwrap_or(f64::NAN) / 100.0),
        _ => (f.held.fill, f.held.pen),
    };
    let gives = THeld { shadow: info.shadow.clone(), fill, pen };
    // the classes what it holds is in: only an object that holds something (or lists an expansion) needs them
    let inner: Vec<f64> = if t.children(c).is_empty() && ty != SYMBOL && ty != WORKSHEET_IMAGE {
        Vec::new()
    } else {
        let class = class_index(t.data[c]);
        let names_none = doc.name_of.get(&class).is_some_and(|n| n == "None");
        let follows = OPEN_CONTAINERS.contains(&ty) || (!f.outer.is_empty() && names_none);
        let mut v = f.outer.clone();
        if !follows {
            v.push(class as f64);
        }
        v
    };
    let parts = if ty == DIMENSION { tick_parts_t(doc, st, c, id, &info, &m)? } else { Vec::new() };
    // a symbol instance's drawing and a worksheet image's cells are listed after it, read-only; one the module hands over
    // is a marker in its place
    let expanded: Option<R<Vec<Info>>> = match ty {
        SYMBOL => Some(expand_symbol_t(doc, st, c, id, &m)),
        WORKSHEET_IMAGE => Some(match st.units.clone() {
            Some(u) => expand_worksheet_t(doc, st, c, id, &m, &u),
            None => Err(to_typescript("a worksheet image without the drawing's units")),
        }),
        _ => None,
    };
    let list = match expanded {
        None => None,
        Some(Ok(list)) => Some(list),
        Some(Err(e)) if is_to_typescript(&e) => {
            if !hidden {
                out.push(PdfObj::from_value(&marker(id.to_string(), ty), &mut st.strs)?);
            }
            return Ok(());
        }
        Some(Err(e)) => return Err(e),
    };
    // the object's clip, which the expansions' post-pass gives the ones with none (taken before the object is moved)
    let obj_clip = if list.is_some() { info.p.clip.clone() } else { None };
    if !hidden {
        out.push(finish(info));
        out.extend(parts);
    }
    if let Some(list) = list {
        // the expansions' post-pass (model_index.rs's visit_one): the object's clip where the expansion has none, its
        // pattern scale, its classes (the object's, then the expansion's own), and what its containers hold
        for mut s in list {
            if let Some(cl) = &obj_clip {
                if s.p.clip.is_none() {
                    s.p.clip = Some(cl.clone());
                }
            }
            if k != 1.0 {
                s.p.pattern_scale = Some(k);
            }
            let mut classes = inner.clone();
            classes.extend(s.p.in_classes.take().unwrap_or_default());
            s.p.in_classes = Some(classes);
            hold_t(&mut s, &gives);
            if !hidden {
                out.push(finish(s));
            }
        }
        return Ok(());
    }
    let here = |in_view: Affine, crop: Clipped, sheet: Option<(Affine, Clipped)>, upright: bool, plan: bool, held: &THeld| TFrame {
        in_view,
        crop,
        sheet,
        outer: inner.clone(),
        upright,
        plan,
        held: held.clone(),
        unlisted: hidden,
        run: None,
        trim: None,
    };
    if ty == VIEWPORT {
        match S::viewport_placement(t.data[c])? {
            Some(vp) => {
                let onit = compose_affine(&m, &vp.sheet);
                let crop_here = clip_of(&crop_value(S::viewport_crop(t, c, &onit, &vp.clip)?));
                let inner_view = compose_affine(&m, &vp.m);
                let fr = here(inner_view, crop_here, Some((onit, clip_of(&vp.clip.to_value()))), f.upright, f.plan, &f.held);
                visit(doc, st, out, layer_id, c, Some(id), &fr)?;
            }
            None => visit(doc, st, out, layer_id, c, Some(id), &here(m, clip, None, f.upright, f.plan, &f.held))?,
        }
    } else if ty == PLUGIN {
        // a plug-in object's drawing is in its own coordinates, placed by its matrix
        let view = compose_affine(&m, &read_plugin_matrix(t.data[c])?);
        let plan = f.plan || has_plan_geometry(doc, c)?;
        visit(doc, st, out, layer_id, c, Some(id), &here(view, clip, None, true, plan, &gives))?;
    } else if OWN_FRAME.contains(&ty) {
        // an extrude's profile and a solid's operands are in its own frame
        let view = match plan_frame(t.data[c], ty)? {
            Some(fr) => compose_affine(&m, &fr),
            None => m,
        };
        let inside = TFrame { run: P::frame_run(t, c, &m)?, trim: P::frame_trim(t, c, &m, f.trim.as_ref())?, ..here(view, clip, None, f.upright, f.plan, &gives) };
        visit(doc, st, out, layer_id, c, Some(id), &inside)?;
    } else if parent_ty != VIEWPORT || viewport_group_drawn(&t.geo(c, 1, 0)) {
        let inside = TFrame { trim: f.trim.clone(), ..here(m, clip, None, f.upright, f.plan, &gives) };
        visit(doc, st, out, layer_id, c, Some(id), &inside)?;
    }
    Ok(())
}

/// The object's PdfObj, its shadow read as the Value index's from_value reads it.
fn finish(info: Info) -> PdfObj {
    let mut p = info.p;
    p.shadow = info.shadow.as_ref().map(DropShadow::from_value);
    p
}

/// A decoded shape as Shape::from_value(to_value(s)) reads it: from_value never sets lines_undefined (the key it writes with
/// undefined reads back as no lines), so a decoded shape keeps the flag only inside the module.
fn canon_shape(mut s: Shape) -> Shape {
    s.lines_undefined = false;
    s
}

/// hold (model_index.rs's hold_by, with P::hold's attrs change): the shadow the containers give, and the fill and pen
/// opacity shares a plug-in's containers leave (the object's attrs are scaled by them when either is below 1).
fn hold_t(info: &mut Info, held: &THeld) {
    if held.fill < 1.0 || held.pen < 1.0 {
        if let Some(s) = &held.shadow {
            if truthy(s) {
                info.shadow = Some(s.clone());
            }
        }
        if let Some(a) = info.p.attrs.as_mut() {
            a.fill_opacity = Some(a.fill_opacity.unwrap_or(f64::NAN) * held.fill);
            a.pen_opacity = Some(a.pen_opacity.unwrap_or(f64::NAN) * held.pen);
        }
    } else if let Some(s) = &held.shadow {
        if truthy(s) {
            info.shadow = Some(s.clone());
        }
    }
}

/// info_ (model_index.rs's info_of) for record `c`, typed: the fields the export reads, with the same errors. Expansion
/// fields (symbol, insertion, turn, bounds) are not in PdfObj; their reads are kept for the errors they raise.
#[allow(clippy::too_many_arguments)]
fn info_of_t(doc: &Doc<'_, '_>, st: &mut St, c: usize, id: &str, parent_id: Option<&str>, shape: Option<Shape>, m: &Affine) -> R<Info> {
    let t = &doc.tree;
    let d = t.data[c];
    let ty = t.ty(c);
    let class = class_index(d);
    let name_idx = u16::from_le_bytes([d[NAME_AT], d[NAME_AT + 1]]) as u32;
    let kind = kind_str(ty, shape.as_ref().map(|s| s.kind.as_str()));
    let id_k = st.strs.intern(id);
    let kind_k = st.strs.intern(kind);
    let parent_k = parent_id.map(|p| st.strs.intern(p));
    let class_name = st.strs.intern(doc.name_of.get(&class).map(String::as_str).unwrap_or(""));
    let name = if name_idx != 0 { doc.name_of.get(&name_idx).filter(|n| !n.is_empty()).map(|n| st.strs.intern(n)) } else { None };
    let attrs: Option<Pen> = doc.attrs_of(c)?;
    if d.len() >= ATTR_END {
        dview::u16(d, BY_CLASS)?;
    }
    if ty == SYMBOL {
        dview::u16(d, SYMBOL_AT)?;
    }
    if ty == SYMBOL || ty == PLUGIN {
        T::insertion_of(d, m)?;
        T::turn_of(d)?;
    }
    if ty == WORKSHEET_IMAGE {
        S::worksheet_of(d)?;
    }
    let mut bounds = Bounds::Unset;
    if MOVABLE_3D.contains(&ty) {
        let placed: Value = P::placed_bounds(d, ty, m)?.into();
        bounds = Bounds::of(placed.get("bounds"));
    }
    if ty == VIEWPORT {
        if let Some(b) = S::viewport_box(d)? {
            bounds = Bounds::Known(b);
        }
    }
    let wireframe = P::in_solid(t, c) || ty == POLY3D || ty == LOCUS3D;
    let mut fill_map: Option<FillMapping> = None;
    if let Some(mk) = t.children(c).iter().copied().find(|&k| t.ty(k) == FILL_MAPPING) {
        if let Some((pts, sh)) = read_fill_mapping(t.data[mk])? {
            let v: Value = Obj::new()
                .set("origin", apply_affine(m, pts[0]).to_value())
                .set("u", apply_affine(m, pts[1]).to_value())
                .set("v", apply_affine(m, pts[2]).to_value())
                .set("shape", sh as f64)
                .into();
            fill_map = Some(FillMapping::from_value(&v));
        }
    }
    let marks = markers_from(ty as f64, t.children(c).iter().map(|&k| (t.ty(k) as f64, t.data[k], t.has_next(k))))?;
    let mut markers: Option<LineMarkers> = None;
    if !matches!(marks, Value::Null) {
        // a mirroring placement (a flipped symbol) turns slashes the other way
        let v = if m.a * m.d - m.b * m.c < 0.0 { mirror_markers(&marks) } else { marks };
        if truthy(&v) {
            markers = Some(LineMarkers::from_value(&v));
        }
    }
    let shadow_v = drop_shadow_from(t.children(c).iter().map(|&k| (t.ty(k) as f64, t.data[k], t.has_next(k))))?;
    let shadow = if matches!(shadow_v, Value::Null) { None } else { Some(shadow_v) };
    let p = PdfObj {
        id: id_k,
        kind: kind_k,
        parent: parent_k,
        class_index: class as f64,
        class_name,
        name,
        shape: shape.map(Box::new),
        attrs: attrs.map(|p| pen_attrs(&p)),
        wireframe,
        markers: markers.map(Box::new),
        shadow: None,
        fill_map: fill_map.map(Box::new),
        pattern_scale: None,
        plan_lines: None,
        plan_place: None,
        clip: None,
        in_classes: None,
        hand_over: false,
        bounds,
    };
    Ok(Info { p, shadow })
}

/// tick_parts (model_index.rs): a dimension's two ticks, each the dimension's object with the tick's id, kind, parent and
/// shape, listed after it (so they carry what the dimension carries at this point: its clip, classes and shadow).
fn tick_parts_t(doc: &Doc<'_, '_>, st: &mut St, c: usize, id: &str, info: &Info, m: &Affine) -> R<Vec<PdfObj>> {
    let t = &doc.tree;
    let children: Vec<DimensionChild> = T::object_children(t, c).iter().map(|&k| DimensionChild { kind: t.ty(k) as f64, data: t.data[k] }).collect();
    let ticks = dimension_ticks(t.data[c], &children).unwrap_or_default();
    let mut parts = Vec::new();
    for (n, tick) in ticks.into_iter().enumerate() {
        let Value::Obj(kv) = tick else {
            return Err("a dimension tick is not an object".to_string());
        };
        let mut points = Vec::new();
        for p in items(field(&Value::Obj(kv.clone()), "points")) {
            points.push(apply_affine(m, Pt::from_value(p)));
        }
        // {...t, points, bbox}: the tick's keys in its own order, points and bbox set in place
        let mut tk = Obj(kv);
        let bbox = bbox_of_points(&points);
        tk.put("points", Value::Arr(points.iter().map(|p| p.to_value()).collect()));
        tk.put("bbox", bbox.map(|b| b.to_value()).unwrap_or(Value::Null));
        let kind = T::kind_of(LINE, kind_of_value(&Value::Obj(tk.0.clone())));
        let shape = Shape::from_value(&Value::Obj(tk.0));
        let mut p = info.p.clone();
        p.id = st.strs.intern(&format!("{id}/tick{n}"));
        p.kind = st.strs.intern(&kind);
        p.parent = Some(st.strs.intern(id));
        p.shape = Some(Box::new(shape));
        // the part's name is removed (a tick has none)
        p.name = None;
        p.shadow = info.shadow.as_ref().map(DropShadow::from_value);
        parts.push(p);
    }
    Ok(parts)
}

/// The "kind" string of a shape object, when it has one.
/// model_tree::kind_of, without the allocation: the shape's kind, or "group", "symbol" or "other" (a 3D polygon's plan outline and
/// a NURBS curve, 111, are not a 2D shape's kind: see model_tree::kind_of).
fn kind_str(ty: u32, shape_kind: Option<&str>) -> &str {
    if let Some(k) = shape_kind {
        if !T::is_solid(ty) && ty != 111 {
            return k;
        }
    }
    match ty {
        11 => "group",
        15 => "symbol",
        _ => "other",
    }
}

fn kind_of_value(v: &Value) -> Option<&str> {
    match v {
        Value::Obj(_) => match field(v, "kind") {
            Value::Str(s) => Some(s.as_str()),
            _ => None,
        },
        _ => None,
    }
}

/// expandSymbol (model_index.rs): the drawables of the definition a symbol instance places, placed by the instance's matrix
/// (after `outer`), with ids `<instance id>/<n>`; then the meshes of a definition with no 2D drawing, seen from above.
fn expand_symbol_t(doc: &Doc<'_, '_>, st: &mut St, inst: usize, inst_id: &str, outer: &Affine) -> R<Vec<Info>> {
    let t = &doc.tree;
    let Some(sym) = def_of(doc, inst)? else {
        return Ok(Vec::new());
    };
    let mut out: Vec<Info> = Vec::new();
    let placed = compose_affine(outer, &read_instance_placement(t.data[inst])?);
    for (n, d) in symbol_drawables(doc, sym, placed, 0)?.into_iter().enumerate() {
        let shape = if truthy(&d.shape) { Some(Shape::from_value(&d.shape)) } else { None };
        let mut info = info_of_t(doc, st, d.rec, &format!("{inst_id}/{n}"), Some(inst_id), shape, &d.m)?;
        if !d.within.is_empty() {
            info.p.in_classes = Some(d.within);
        }
        out.push(info);
    }
    for (rec, place, within) in symbol_meshes(doc, sym, P::instance_placement3(t.data[inst])?, 0)? {
        let Some((lines, upright)) = P::placed_mesh_plan(t, rec, &place)? else {
            continue;
        };
        if lines.is_empty() {
            continue;
        }
        let m = compose_affine(outer, &Affine { a: place[0], b: place[1], c: place[3], d: place[4], e: place[9], f: place[10] });
        let mut info = info_of_t(doc, st, rec, &format!("{inst_id}/{}", out.len()), Some(inst_id), None, &m)?;
        // upright, the mesh's own lines with the placement to the layer; tilted, its lines seen from above, then outer
        let place_to = if upright { m } else { *outer };
        // the mesh's box for the layer (model_index's expansion): its plan lines, placed when they are
        let mut boxed = Obj::new().set("planLines", Value::F64s(lines.clone()));
        info.p.plan_lines = Some(lines);
        if !is_identity(&place_to) {
            info.p.plan_place = Some(Box::new(place_to));
            boxed.put("planPlace", place_to.to_value());
        }
        let b = plan_lines_box(&boxed.into())?;
        if truthy(&b) {
            info.p.bounds = Bounds::of(&b);
        }
        if !within.is_empty() {
            info.p.in_classes = Some(within);
        }
        out.push(info);
    }
    Ok(out)
}

/// One worksheet cell's object (expandWorksheet's add): the cell's shape, with the image's own fields (its markers, shadow,
/// class and name, as info_of gives them) and the cell's attributes and clip.
#[allow(clippy::too_many_arguments)]
fn add_cell(doc: &Doc<'_, '_>, st: &mut St, img: usize, img_id: &str, m: &Affine, clip: Option<BBox>, shape: Shape, a: Value, out: &mut Vec<Info>) -> R<()> {
    let kind = shape.kind.clone();
    let mut info = info_of_t(doc, st, img, &format!("{img_id}/{}", out.len()), Some(img_id), Some(canon_shape(shape)), m)?;
    info.p.kind = st.strs.intern(&kind);
    info.p.attrs = write_draw::attrs(&a);
    if let Some(c) = clip {
        info.p.clip = Some(Clip { b: c, outline: None });
    }
    out.push(info);
    Ok(())
}

/// expandWorksheet (model_index.rs): a worksheet image as the cells it shows: a filled rectangle per filled cell and a text
/// per cell with a value, cropped to the image's bounds, with ids `<image id>/<n>`.
fn expand_worksheet_t(doc: &Doc<'_, '_>, st: &mut St, img: usize, img_id: &str, m: &Affine, units: &str) -> R<Vec<Info>> {
    let t = &doc.tree;
    let Some(placed) = read_worksheet_image(t.data[img])? else {
        return Ok(Vec::new());
    };
    let Some(sheet) = worksheet_of_name(doc, num(field(&placed, "worksheet")) as u32)? else {
        return Ok(Vec::new());
    };
    let names = doc.memo.names_map.get_or_init(|| Value::Map(doc.name_order_map()));
    let Some(grid) = read_worksheet(&rec_in(t, sheet), names, units)? else {
        return Ok(Vec::new());
    };
    let grid = ws_grid_value(&grid);
    let k = MM_PER_POINT * num(field(&placed, "scale"));
    let bx = BBox::from_value(field(&placed, "box"));
    let widths: Vec<f64> = field(&grid, "colWidths").nums().unwrap_or_default();
    let heights: Vec<f64> = field(&grid, "rowHeights").nums().unwrap_or_default();
    let mut xs = vec![bx.x0];
    for w in &widths {
        xs.push(xs[xs.len() - 1] + w * k);
    }
    let mut ys = vec![bx.y1];
    for h in &heights {
        ys.push(ys[ys.len() - 1] - h * k);
    }
    let clip = S::map_box(m, &BBox::from_value(field(&placed, "bounds")));
    let attrs = worksheet_attributes();
    let mut out: Vec<Info> = Vec::new();
    let at = |v: &[f64], i: f64| -> R<f64> {
        if i >= 0.0 && (i as usize) < v.len() && i.fract() == 0.0 {
            Ok(v[i as usize])
        } else {
            Err(to_typescript("a worksheet cell outside its grid"))
        }
    };
    for cell in items(field(&grid, "cells")) {
        let (row, col) = (num(field(cell, "row")), num(field(cell, "col")));
        let (rs, cs) = (num(field(cell, "rowSpan")), num(field(cell, "colSpan")));
        let x0 = at(&xs, col)?;
        let x1 = at(&xs, js::min(col + cs, widths.len() as f64))?;
        let y1 = at(&ys, row)?;
        let y0 = at(&ys, js::min(row + rs, heights.len() as f64))?;
        let fill = field(cell, "fill");
        if !matches!(fill, Value::Null | Value::Undefined) {
            let mut a = match field(&attrs, "fill") {
                Value::Obj(kv) => Obj(kv.clone()),
                _ => Obj::new(),
            };
            a.put("fillFore", fill.clone());
            a.put("fillBack", fill.clone());
            add_cell(doc, st, img, img_id, m, clip, S::rect_shape(x0, y0, x1, y1, m), a.into(), &mut out)?;
        }
        if truthy(field(cell, "text")) {
            add_cell(doc, st, img, img_id, m, clip, S::worksheet_text(cell, x0, y0, x1, y1, k, m), field(&attrs, "text").clone(), &mut out)?;
        }
    }
    Ok(out)
}
