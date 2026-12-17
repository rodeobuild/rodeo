//! The PDF export's typed index built straight from the held records (stage 2b): pdf_index.rs's PdfObj lists, one per layer,
//! in the order the Value index (model_index.rs's objects_of_layer) gives its objects, without a Value per object.
//!
//! The walk mirrors model_index.rs's visit_kid / visit_one / info_of with the same tests and the same errors. Fields that
//! are Values in the Value index (markers, shadows, fill mappings) are built as Values here and read with the same
//! from_value, which keeps them exact; the rest is typed. Frames keep their clips as Clip (read once per viewport).
//!
//! Deferred objects: an object whose expansion or post-pass is not built yet is left out of the list and recorded in
//! Deferred (its exact id, or a prefix `<id>/` for the objects an expansion lists under it). The parity check counts
//! them and checks nothing else against them.

use rodeo_format::{js, Obj, Value};
use rodeo_format::wasm::is_to_typescript;

use crate::affine::{apply_affine, compose_affine};
use crate::attrs::{Pen, BY_CLASS};
use crate::dview;
use crate::encode::{is_identity, plan_frame, read_fill_mapping, read_plugin_matrix};
use crate::geometry::{cached_text_placement, on_viewport_sheet, viewport_group_drawn};
use crate::index_helpers::{drop_shadow_from, markers_from, mirror_markers};
use crate::model_doc::Doc;
use crate::model_index::{class_index, crop_value, kids_of, marker, mesh_shows_in_plan, walking};
use crate::model_index_plan::{has_plan_geometry, is_plan_part, not_in_plan, unlisted_path};
use crate::model_plan as P;
use crate::model_sheet as S;
use crate::model_tree as T;
use crate::model_tree::R;
use crate::types::{truthy, Affine, DropShadow, FillMapping, LineMarkers, Shape};

use super::gather::clip_of;
use super::pdf_index::{PdfIndex, PdfObj, Strings};
use super::write_draw::Clip;

/// Record types (model_index.rs's constants).
const TEXT: u32 = 10;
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
}

/// The objects the typed index leaves out, for the parity check: exact ids, and prefixes (each ends in `/`) of the ids
/// an expansion lists under an object.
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
    }
}

/// The drawing's typed index: one list per layer (an error where the Value index has one), with the strings they refer to.
pub fn pdf_index(doc: &Doc<'_, '_>, units: Option<&str>) -> (PdfIndex, Deferred) {
    let mut st = St { strs: Strings::default(), deferred: Deferred::default(), units: units.map(str::to_string) };
    let layers: Vec<Result<Vec<PdfObj>, String>> = doc.layer_recs.iter().map(|&l| layer_objs(doc, &mut st, l)).collect();
    (PdfIndex { strs: st.strs, layers }, st.deferred)
}

/// objects_of_layer's list for the layer record `layer`.
fn layer_objs(doc: &Doc<'_, '_>, st: &mut St, layer: usize) -> R<Vec<PdfObj>> {
    let t = &doc.tree;
    let layer_id = t.guid(layer);
    let mut out = Vec::new();
    let top = top_frame();
    let mut res = Ok(());
    walking(|| {
        for c in kids_of(t, layer) {
            res = visit_kid(doc, st, &mut out, &layer_id, layer, None, c, &top);
            if res.is_err() {
                break;
            }
        }
    });
    res.map(|()| out)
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
    let id = t.guid(c);
    // a symbol instance's and a worksheet image's expansions are not built yet (their children are not visited either)
    if ty == SYMBOL || ty == WORKSHEET_IMAGE {
        defer_with_children(st, &id);
        return Ok(());
    }
    let on_sheet = match &f.sheet {
        Some(_) => on_viewport_sheet(&t.geo(c, 1, 0)),
        None => false,
    };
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
    let shape: Option<Shape> = if f.upright && ty == LIGHT {
        None
    } else if is_identity(&m) {
        P::shape_of(t, c)?.map(canon_shape)
    } else {
        match P::placed_shape(t, c, &m, f.upright)? {
            Some(v) if truthy(&v) => Some(Shape::from_value(&v)),
            _ => None,
        }
    };
    let mut info = info_of_t(doc, st, c, &id, parent_id, shape, &m)?;
    // a mesh's plan lines (the mesh plan path, model_index.rs) are not built yet: the mesh is deferred, its children are not
    let mesh_plan_path = ty == MESH && is_identity(&m) && mesh_shows_in_plan(t, c)?;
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
        Some(a) if ty == PLUGIN => (a.fill_opacity / 100.0, a.pen_opacity / 100.0),
        _ => (f.held.fill, f.held.pen),
    };
    let gives = THeld { shadow: info.shadow.clone(), fill, pen };
    // the classes what it holds is in: only an object that holds something needs them
    let inner: Vec<f64> = if t.children(c).is_empty() {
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
    // a dimension's ticks are listed after it (not built yet)
    if ty == DIMENSION {
        st.deferred.prefix.push(format!("{id}/"));
    }
    if mesh_plan_path {
        st.deferred.exact.push(id.clone());
    } else if !hidden {
        out.push(finish(info));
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
    };
    if ty == VIEWPORT {
        match S::viewport_placement(t.data[c])? {
            Some(vp) => {
                let onit = compose_affine(&m, &vp.sheet);
                let crop_here = clip_of(&crop_value(S::viewport_crop(t, c, &onit, &vp.clip)?));
                let inner_view = compose_affine(&m, &vp.m);
                let fr = here(inner_view, crop_here, Some((onit, clip_of(&vp.clip.to_value()))), f.upright, f.plan, &f.held);
                visit(doc, st, out, layer_id, c, Some(&id), &fr)?;
            }
            None => visit(doc, st, out, layer_id, c, Some(&id), &here(m, clip, None, f.upright, f.plan, &f.held))?,
        }
    } else if ty == PLUGIN {
        // a plug-in object's drawing is in its own coordinates, placed by its matrix
        let view = compose_affine(&m, &read_plugin_matrix(t.data[c])?);
        let plan = f.plan || has_plan_geometry(doc, c)?;
        visit(doc, st, out, layer_id, c, Some(&id), &here(view, clip, None, true, plan, &gives))?;
    } else if OWN_FRAME.contains(&ty) {
        // an extrude's profile and a solid's operands are in its own frame
        let view = match plan_frame(t.data[c], ty)? {
            Some(fr) => compose_affine(&m, &fr),
            None => m,
        };
        visit(doc, st, out, layer_id, c, Some(&id), &here(view, clip, None, f.upright, f.plan, &gives))?;
    } else if parent_ty != VIEWPORT || viewport_group_drawn(&t.geo(c, 1, 0)) {
        visit(doc, st, out, layer_id, c, Some(&id), &here(m, clip, None, f.upright, f.plan, &gives))?;
    }
    Ok(())
}

/// A symbol instance or worksheet image: its own object and everything listed under it are deferred.
fn defer_with_children(st: &mut St, id: &str) {
    st.deferred.exact.push(id.to_string());
    st.deferred.prefix.push(format!("{id}/"));
}

/// A decoded shape as Shape::from_value(to_value(s)) reads it: from_value never sets lines_undefined (the key it writes with
/// undefined reads back as no lines), so a decoded shape keeps the flag only inside the module.
fn canon_shape(mut s: Shape) -> Shape {
    s.lines_undefined = false;
    s
}

/// The object's PdfObj, its shadow read as the Value index's from_value reads it.
fn finish(info: Info) -> PdfObj {
    let mut p = info.p;
    p.shadow = info.shadow.as_ref().map(DropShadow::from_value);
    p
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
            a.fill_opacity = a.fill_opacity * held.fill;
            a.pen_opacity = a.pen_opacity * held.pen;
        }
    } else if let Some(s) = &held.shadow {
        if truthy(s) {
            info.shadow = Some(s.clone());
        }
    }
}

/// info_ (model_index.rs's info_of) for record `c`, typed: the fields the export reads, with the same errors. Expansion
/// fields (symbol, worksheet, insertion, turn, bounds) are not in PdfObj; their reads are kept for the errors they raise.
#[allow(clippy::too_many_arguments)]
fn info_of_t(doc: &Doc<'_, '_>, st: &mut St, c: usize, id: &str, parent_id: Option<&str>, shape: Option<Shape>, m: &Affine) -> R<Info> {
    let t = &doc.tree;
    let d = t.data[c];
    let ty = t.ty(c);
    let class = class_index(d);
    let name_idx = u16::from_le_bytes([d[NAME_AT], d[NAME_AT + 1]]) as u32;
    let kind = T::kind_of(ty, shape.as_ref().map(|s| s.kind.as_str()));
    let id_k = st.strs.intern(id);
    let kind_k = st.strs.intern(&kind);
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
    if MOVABLE_3D.contains(&ty) {
        P::placed_bounds(d, ty, m)?;
    }
    if ty == VIEWPORT {
        S::viewport_box(d)?;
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
        shape,
        attrs,
        wireframe,
        markers,
        shadow: None,
        fill_map,
        pattern_scale: None,
        plan_lines: None,
        plan_place: None,
        clip: None,
        in_classes: None,
        hand_over: false,
    };
    Ok(Info { p, shadow })
}
