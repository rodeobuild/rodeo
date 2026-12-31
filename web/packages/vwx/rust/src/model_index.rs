//! model.ts's object index (slices 13g, 13h and 13i; operations 1090 to 1092, dispatched here from lib.rs).
//!
//!   1091 info_ [heldId, rec, id, layerId, parentId|null, shape|null, m]  -> the ObjectInfo model.ts's info_ gives
//!        (its keys in the same order); the record is the held drawing's record index.
//!   1090 objects [heldId, layer, units?]  -> the list Model.objects(layerId) gives for the layer at that index in the
//!        held drawing's layer records (layerRecs), in the TypeScript's order: plug-ins with what they hold, symbol
//!        instances with their expansions (ids `<instance id>/<n>`) and worksheet images with their cells. `units` is
//!        the drawing's unit name (DocumentInfo.units, from the header, which the module doesn't hold); without it
//!        worksheet images are handed over. A plug-in, symbol instance or worksheet image whose walk the module hands to
//!        the TypeScript (a definition that holds itself, a cell outside its grid) is answered as a hand-over marker
//!        {id, type, handOver: true} in its place, and nothing under it is listed.
//!   1092 indexCounts [heldId, units?]  -> {layers, objects, handOver, patched}: builds the index of every layer and keeps it,
//!        answering only its counts (nothing crosses but three numbers). 1090 reads the kept index too.
//!
//! The index of every layer is built once per held drawing and units and kept in its Doc (DocMemo.index), which the
//! drawing keeps until its records change, so a later operation in the module can read it without crossing.
//!
//! The visitor follows model.ts's indexSource's visit, with its plan predicates (model_index_plan.rs). An object a
//! plug-in keeps unlisted (its path, a Space's kept data, and all they hold) is walked but not listed, as
//! Model.objects() leaves it out of the layer's shown list. The Model's open symbol
//! definition and open viewport annotations (editing states) are not the module's: their extra index layers aren't
//! built, and a viewport's open annotations aren't left out of their sheet.
//!   1471 layerObjects [heldId, units?]  -> per layer: the walk's entries with their records, unlisted flags and parts, flat
//!        (layer_objects; objectIndex.ts's whole build fills its structures from these)

use crate::obj_build::Add as _;
use rodeo_format::{js, Obj, Value};
use std::cell::RefCell;

thread_local! {
    /// draws_plan's answers for the walk under way, one byte a record (model_plan.rs's mesh_shows_in_plan_drawn), made
    /// at the walk's first mesh, with the tree they are of: Some while `walking` walks, None otherwise (nothing kept)
    static DRAWN: RefCell<Option<(usize, Vec<u8>)>> = const { RefCell::new(None) };
}

/// `f`, a walk of layers' objects, with draws_plan's answers kept for it. Inside a walk already (every layer of one
/// index build), it keeps that walk's answers: they are a record's, whichever layer asks; mesh_shows_in_plan starts
/// them afresh for another tree.
pub(crate) fn walking<T>(f: impl FnOnce() -> T) -> T {
    if DRAWN.with(|d| d.borrow().is_some()) {
        return f();
    }
    DRAWN.with(|d| *d.borrow_mut() = Some((0, Vec::new())));
    let out = f();
    DRAWN.with(|d| *d.borrow_mut() = None);
    out
}

/// mesh_shows_in_plan for mesh `c`, with draws_plan's answers kept for the walk under way, if any.
pub(crate) fn mesh_shows_in_plan(t: &Tree, c: usize) -> R<bool> {
    DRAWN.with(|d| match &mut *d.borrow_mut() {
        Some((of, drawn)) => {
            let this = t as *const Tree as usize;
            if drawn.is_empty() || *of != this || drawn.len() != t.data.len() {
                drawn.clear();
                drawn.resize(t.data.len(), 0);
                *of = this;
            }
            P::mesh_shows_in_plan_drawn(t, c, drawn)
        }
        None => P::mesh_shows_in_plan(t, c),
    })
}

use crate::affine::{apply_affine, compose_affine};
use crate::attrs::BY_CLASS;
use crate::bounds::bbox_of_points;
use crate::dview;
use crate::encode::{is_identity, plan_frame, read_fill_mapping, read_instance_placement, read_plugin_matrix, IDENTITY};
use crate::geometry::{cached_text_placement, on_viewport_sheet, viewport_draw_order, viewport_group_drawn, Rec as GRec};
use crate::index_helpers::{by_class_groups, drop_shadow_from, markers_from, mirror_markers, plan_lines_box, worksheet_attributes, TYPE_NAMES};
use crate::model_index_plan::{def_of, has_plan_geometry, in_none_class, is_placed_pdf, is_plan_part, not_in_plan, unlisted_path};
use crate::model_doc::{with_doc, Doc};
use crate::model_plan as P;
use crate::model_sheet as S;
use crate::model_tree as T;
use crate::model_tree::{Tree, R};
use crate::types::{field, items, num, truthy, Affine, Pt};
use crate::worksheet::{read_worksheet, read_worksheet_image, ws_grid_value, RecIn, WORKSHEET};
use rodeo_format::wasm::{is_to_typescript, to_typescript};
use std::rc::Rc;
use crate::vwx_dimension::{dimension_ticks, DimensionChild};

/// Record types (Rec.type).
const LINE: u32 = 2;
const TEXT: u32 = 10;
const SYMBOL: u32 = 15;
const POLY3D: u32 = 25;
const LOCUS3D: u32 = 9;
const MESH: u32 = 40;
const MESH_FACE: u32 = 41;
const DIMENSION: u32 = 63;
const WORKSHEET_IMAGE: u32 = 56;
/// a symbol definition record (model.ts SYMBOL_DEF)
pub(crate) const SYMBOL_DEF: u32 = 16;
const VIEWPORT: u32 = 122;
const PLUGIN: u32 = T::PLUGIN;
const DLVP_LAYER: u32 = 29;
const FILL_MAPPING: u32 = 121;
/// the containers whose classes hide what they hold, as a group does (OPEN_CONTAINERS)
const OPEN_CONTAINERS: [u32; 2] = [11, 68];
/// the types whose drawing is in its own frame (OWN_FRAME)
const OWN_FRAME: [u32; 4] = [24, 34, 38, 84];
/// the types whose objects move with their own matrix (MOVABLE_3D)
const MOVABLE_3D: [u32; 8] = [24, 34, 38, 84, 25, 40, 9, 113];
const MESH_TYPE: u32 = MESH;
const GROUP: u32 = 11;
const LIGHT: u32 = 81;
/// MM_PER_POINT (worksheet.ts)
const MM_PER_POINT: f64 = 25.4 / 72.0;
/// symbolDrawables and symbolMeshes follow nested definitions this deep
const MAX_SYMBOL_DEPTH: usize = 8;

/// ATTR_END: the record length at which an object carries its BY_CLASS flags (attrs.ts).
const ATTR_END: usize = 0x68;
/// the record's class index (Rec.classIndex, u32 at 0x20) and name index (Rec.nameIndex, u16 at 0x1a)
const CLASS_AT: usize = 0x20;
const NAME_AT: usize = 0x1a;
/// a symbol instance's definition index (u16 at 0x8e)
const SYMBOL_AT: usize = 0x8e;

/// model.ts's Held: what the containers on the way down give their drawing (a drop shadow, and the share of fill and pen
/// opacity a plug-in's own opacity leaves). Plain objects only see the shadow change; fill and pen stay 1.
#[derive(Clone)]
struct Held {
    shadow: Option<Value>,
    fill: f64,
    pen: f64,
}

/// HELD_NONE
fn held_none() -> Held {
    Held { shadow: None, fill: 1.0, pen: 1.0 }
}

/// A Held as hold (model_plan.rs) reads it: { shadow?, fill, pen }.
fn held_value(h: &Held) -> Value {
    let mut o = Obj::new();
    if let Some(s) = &h.shadow {
        o.put("shadow", s.clone());
    }
    o.put("fill", h.fill);
    o.put("pen", h.pen);
    o.into()
}

/// hold (model_plan.rs) for a Held as it is here: the shadow it gives, and the fill and pen opacity shares (read only
/// when one is below 1, as they are only inside a plug-in).
fn hold_by(info: &mut Obj, held: &Held) {
    if held.fill < 1.0 || held.pen < 1.0 {
        P::hold(info, &held_value(held));
    } else if let Some(s) = &held.shadow {
        if truthy(s) {
            info.put("shadow", s.clone());
        }
    }
}

/// The record's class index (Rec.classIndex).
pub(crate) fn class_index(d: &[u8]) -> u32 {
    u32::from_le_bytes([d[CLASS_AT], d[CLASS_AT + 1], d[CLASS_AT + 2], d[CLASS_AT + 3]])
}

/// The TYPE_NAMES entry of a type, or Rec.typeName's `type-N` when there is none.
fn type_name_of(ty: u32) -> String {
    match TYPE_NAMES.iter().find(|(k, _)| *k == ty) {
        Some((_, s)) => s.to_string(),
        None => format!("type-{ty}"),
    }
}

/// The shape's kind, when the shape is an object (kindOf: `shape && ...`).
fn kind_of_shape(shape: &Value) -> Option<&str> {
    match shape {
        Value::Obj(_) => match field(shape, "kind") {
            Value::Str(s) => Some(s.as_str()),
            _ => None,
        },
        _ => None,
    }
}

/// A clip as the crop gives it: the box, or the outline's box and its outline.
pub(crate) fn crop_value(c: S::Crop) -> Value {
    match c {
        S::Crop::Box(b) => b.to_value(),
        S::Crop::Outline { x0, y0, x1, y1, outline } => Obj::new()
            .set("x0", x0)
            .set("y0", y0)
            .set("x1", x1)
            .set("y1", y1)
            .set("outline", Value::Arr(outline.iter().map(|p| p.to_value()).collect()))
            .into(),
    }
}

/// model.ts's info_: the ObjectInfo of record `c` (its id, layer and parent given), with `shape` as the caller found it.
/// Keys in the TypeScript's order: the fixed ones, then name, shape and attrs, then the type-specific ones, then the
/// markers and the drop shadow.
pub fn info_of(doc: &Doc<'_, '_>, c: usize, id: &str, layer_id: &str, parent_id: Option<&str>, shape: Value, m: &Affine) -> R<Obj> {
    let t = &doc.tree;
    let d = t.data[c];
    let ty = t.ty(c);
    let class = class_index(d);
    let name_idx = u16::from_le_bytes([d[NAME_AT], d[NAME_AT + 1]]) as u32;
    let mut o = crate::obj_build::obj(16)
        .add("id", id.to_string())
        .add("type", ty as f64)
        .add("typeName", type_name_of(ty))
        .add("kind", T::kind_of(ty, kind_of_shape(&shape)))
        .add("layerId", layer_id.to_string())
        .add("parentId", parent_id.map(|s| Value::Str(s.to_string())).unwrap_or(Value::Null))
        .add("classIndex", class as f64)
        .add("className", doc.name_of.get(&class).cloned().unwrap_or_default());
    if name_idx != 0 {
        if let Some(n) = doc.name_of.get(&name_idx) {
            if !n.is_empty() {
                o = o.add("name", n.clone());
            }
        }
    }
    o = o.add("shape", shape);
    o = o.add("attrs", match doc.attrs_of(c)? {
        Some(p) => p.to_value(),
        None => Value::Null,
    });
    if d.len() >= ATTR_END {
        o = o.add("byClass", by_class_groups(dview::u16(d, BY_CLASS)? as f64));
    }
    if ty == SYMBOL {
        o = o.add("symbol", dview::u16(d, SYMBOL_AT)? as f64);
    }
    if ty == SYMBOL || ty == PLUGIN {
        o = o.add("insertion", T::insertion_of(d, m)?.to_value());
    }
    if ty == SYMBOL || ty == PLUGIN {
        o = o.add("turned", T::turn_of(d)?);
    }
    if ty == WORKSHEET_IMAGE {
        for (k, v) in S::worksheet_of(d)?.0 {
            o.put(k, v);
        }
    }
    if P::in_solid(t, c) || ty == POLY3D || ty == LOCUS3D {
        o = o.add("wireframe", true);
    }
    if MOVABLE_3D.contains(&ty) {
        for (k, v) in P::placed_bounds(d, ty, m)?.0 {
            o.put(k, v);
        }
    }
    if ty == VIEWPORT {
        if let Some(b) = S::viewport_box(d)? {
            o.put("bounds", b.to_value());
        }
    }
    if let Some(mk) = t.children(c).iter().copied().find(|&k| t.ty(k) == FILL_MAPPING) {
        if let Some((pts, shape)) = read_fill_mapping(t.data[mk])? {
            o.put(
                "fillMap",
                Obj::new()
                    .set("origin", apply_affine(m, pts[0]).to_value())
                    .set("u", apply_affine(m, pts[1]).to_value())
                    .set("v", apply_affine(m, pts[2]).to_value())
                    .set("shape", shape as f64),
            );
        }
    }
    let marks = markers_from(ty as f64, t.children(c).iter().map(|&k| (t.ty(k) as f64, t.data[k], t.has_next(k))))?;
    if !matches!(marks, Value::Null) {
        // a mirroring placement (a flipped symbol) turns slashes the other way
        let v = if m.a * m.d - m.b * m.c < 0.0 { mirror_markers(&marks) } else { marks };
        o = o.add("markers", v);
    }
    let shadow = drop_shadow_from(t.children(c).iter().map(|&k| (t.ty(k) as f64, t.data[k], t.has_next(k))))?;
    if !matches!(shadow, Value::Null) {
        o = o.add("shadow", shadow);
    }
    Ok(o)
}

/// The children the visitor walks in `parent`: its object children, in the order the viewport gives them when it is a
/// viewport (viewportDrawOrder).
pub(crate) fn kids_of(t: &Tree, parent: usize) -> Vec<usize> {
    let kids = T::object_children(t, parent);
    if t.ty(parent) != VIEWPORT {
        return kids;
    }
    let groups: Vec<GRec> = kids.iter().map(|&c| t.geo(c, 1, 0)).collect();
    viewport_draw_order(&groups).into_iter().map(|k| kids[k]).collect()
}

/// The ObjectInfo of a dimension's two ticks: each is the dimension's info with the tick's own id, type, kind and shape,
/// listed after it, read-only (model.ts's indexSource, DIMENSION).
fn tick_parts(doc: &Doc<'_, '_>, c: usize, id: &str, info: &Obj, m: &Affine) -> R<Vec<Value>> {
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
        let kind = T::kind_of(LINE, kind_of_shape(&Value::Obj(tk.0.clone())));
        let mut part = Obj(info.0.clone());
        part.put("id", format!("{id}/tick{n}"));
        part.put("type", LINE as f64);
        part.put("typeName", type_name_of(LINE));
        part.put("kind", kind);
        part.put("parentId", id.to_string());
        part.put("shape", Value::Obj(tk.0));
        part.0.retain(|(k, _)| k.as_str() != "name");
        parts.push(part.into());
    }
    Ok(parts)
}

/// What a definition gives symbolDrawables: the record, its shape placed, the matrix and the classes of the nested
/// instances it is placed through (outermost first).
pub(crate) struct Drawable {
    pub(crate) rec: usize,
    pub(crate) shape: Value,
    pub(crate) m: Affine,
    pub(crate) within: Vec<f64>,
}

/// symbolDrawables: the drawables of definition `sym` under `m`, nested instances expanded.
pub(crate) fn symbol_drawables(doc: &Doc<'_, '_>, sym: usize, m: Affine, depth: usize) -> R<Vec<Drawable>> {
    let mut found = Vec::new();
    if depth > MAX_SYMBOL_DEPTH {
        return Ok(found);
    }
    let plan = has_plan_geometry(doc, sym)?;
    collect_drawables(doc, sym, m, plan, depth, None, None, &mut found)?;
    Ok(found)
}

fn collect_drawables(doc: &Doc<'_, '_>, parent: usize, m: Affine, plan: bool, depth: usize, run: Option<Pt>, trim: Option<&P::Trim>, found: &mut Vec<Drawable>) -> R<()> {
    let t = &doc.tree;
    for c in T::object_children(t, parent) {
        if not_in_plan(doc, parent, c)? || unlisted_path(doc, parent, c)? {
            continue;
        }
        if plan && !is_plan_part(doc, c)? {
            continue;
        }
        let ty = t.ty(c);
        // a symbol's light objects are part of its 3D model
        if ty == LIGHT {
            continue;
        }
        if ty == SYMBOL {
            if let Some(inner) = def_of(doc, c)? {
                let own: Vec<f64> = if in_none_class(doc, c) { Vec::new() } else { vec![class_index(t.data[c]) as f64] };
                let placed = compose_affine(&m, &read_instance_placement(t.data[c])?);
                for s in symbol_drawables(doc, inner, placed, depth + 1)? {
                    let mut within = own.clone();
                    within.extend(s.within);
                    found.push(Drawable { rec: s.rec, shape: s.shape, m: s.m, within });
                }
            }
            continue;
        }
        let placed = match P::swept_shape(t, c, &m, run)? {
            Some(s) => Some(s),
            None => P::placed_shape(t, c, &m, false)?,
        };
        if let Some(s) = P::trimmed_shape(placed, trim)? {
            found.push(Drawable { rec: c, shape: s, m, within: Vec::new() });
        }
        if ty == PLUGIN {
            if is_placed_pdf(t, c) {
                return Err(to_typescript("a placed PDF page"));
            }
            let inner = compose_affine(&m, &read_plugin_matrix(t.data[c])?);
            let plan_here = plan || has_plan_geometry(doc, c)?;
            collect_drawables(doc, c, inner, plan_here, depth, None, None, found)?;
        } else if OWN_FRAME.contains(&ty) {
            let f = plan_frame(t.data[c], ty)?.unwrap_or(IDENTITY);
            let inside = P::frame_trim(t, c, &m, trim)?;
            collect_drawables(doc, c, compose_affine(&m, &f), plan, depth, P::frame_run(t, c, &m)?, inside.as_ref(), found)?;
        } else {
            collect_drawables(doc, c, m, plan, depth, None, trim, found)?;
        }
    }
    Ok(())
}

/// symbolMeshes: the meshes a definition with no 2D drawing shows in Top/Plan, each with its 3D placement and `within`.
pub(crate) fn symbol_meshes(doc: &Doc<'_, '_>, sym: usize, place: P::Placement3, depth: usize) -> R<Vec<(usize, P::Placement3, Vec<f64>)>> {
    let mut found = Vec::new();
    if depth > MAX_SYMBOL_DEPTH || has_plan_geometry(doc, sym)? {
        return Ok(found);
    }
    collect_meshes(doc, sym, &place, depth, &mut found)?;
    Ok(found)
}

fn collect_meshes(doc: &Doc<'_, '_>, parent: usize, place: &P::Placement3, depth: usize, found: &mut Vec<(usize, P::Placement3, Vec<f64>)>) -> R<()> {
    let t = &doc.tree;
    for c in T::object_children(t, parent) {
        if not_in_plan(doc, parent, c)? || unlisted_path(doc, parent, c)? {
            continue;
        }
        let ty = t.ty(c);
        if ty == MESH_TYPE || P::shows_edges(t, c)? {
            found.push((c, *place, Vec::new()));
        } else if ty == GROUP {
            collect_meshes(doc, c, place, depth, found)?;
        } else if ty == SYMBOL {
            let Some(inner) = def_of(doc, c)? else {
                continue;
            };
            let own: Vec<f64> = if in_none_class(doc, c) { Vec::new() } else { vec![class_index(t.data[c]) as f64] };
            let placed = P::compose_placement3(place, &P::instance_placement3(t.data[c])?);
            for (rec, p, w) in symbol_meshes(doc, inner, placed, depth + 1)? {
                let mut within = own.clone();
                within.extend(w);
                found.push((rec, p, within));
            }
        }
    }
    Ok(())
}

/// expandSymbol: the drawables of the definition a symbol instance places, placed by the instance's matrix (after
/// `outer`), with ids `<instance id>/<n>`; then the meshes of a definition with no 2D drawing, seen from above.
fn expand_symbol(doc: &Doc<'_, '_>, inst: usize, inst_id: &str, layer_id: &str, outer: &Affine) -> R<Vec<Obj>> {
    let t = &doc.tree;
    let Some(sym) = def_of(doc, inst)? else {
        return Ok(Vec::new());
    };
    let mut out: Vec<Obj> = Vec::new();
    let placed = compose_affine(outer, &read_instance_placement(t.data[inst])?);
    for (n, d) in symbol_drawables(doc, sym, placed, 0)?.into_iter().enumerate() {
        let mut info = info_of(doc, d.rec, &format!("{inst_id}/{n}"), layer_id, Some(inst_id), d.shape, &d.m)?;
        if !d.within.is_empty() {
            info.put("inClasses", Value::Nums(d.within));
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
        let mut info = info_of(doc, rec, &format!("{inst_id}/{}", out.len()), layer_id, Some(inst_id), Value::Null, &m)?;
        // upright, the mesh's own lines with the placement to the layer; tilted, its lines seen from above, then outer
        let place_to = if upright { m } else { *outer };
        let mut boxed = Obj::new().set("planLines", Value::F64s(lines.clone()));
        info.put("planLines", Value::F64s(lines));
        if !is_identity(&place_to) {
            info.put("planPlace", place_to.to_value());
            boxed.put("planPlace", place_to.to_value());
        }
        let b = plan_lines_box(&boxed.into())?;
        if truthy(&b) {
            info.put("bounds", b);
        }
        if !within.is_empty() {
            info.put("inClasses", Value::Nums(within));
        }
        out.push(info);
    }
    Ok(out)
}

/// The held drawing's worksheets by name index (the last record set under a name wins), every record looked at.
pub(crate) fn worksheet_of_name(doc: &Doc<'_, '_>, name: u32) -> R<Option<usize>> {
    let t = &doc.tree;
    if doc.memo.worksheets.get().is_none() {
        let mut by = std::collections::HashMap::new();
        for i in 0..t.data.len() {
            if t.ty(i) == WORKSHEET {
                by.insert(dview::u16(t.data[i], NAME_AT)? as u32, i);
            }
        }
        let _ = doc.memo.worksheets.set(by);
    }
    Ok(doc.memo.worksheets.get().and_then(|m| m.get(&name).copied()))
}

/// A record and everything under it, as the worksheet reader takes it.
pub(crate) fn rec_in<'a>(t: &Tree<'a, '_>, i: usize) -> RecIn<'a> {
    RecIn { ty: t.ty(i), data: t.data[i], children: t.children(i).iter().map(|&k| rec_in(t, k)).collect() }
}

/// A record's type and data without its children (an empty list, which allocates nothing): for the readers that never
/// read the records it holds (worksheet contents), so the held tree's subtree is not copied for them.
pub(crate) fn rec_shallow<'a>(t: &Tree<'a, '_>, i: usize) -> RecIn<'a> {
    RecIn { ty: t.ty(i), data: t.data[i], children: Vec::new() }
}

/// expandWorksheet: a worksheet image as the cells it shows: a filled rectangle per filled cell and a text per cell
/// with a value, cropped to the image's bounds, with ids `<image id>/<n>`.
fn expand_worksheet(doc: &Doc<'_, '_>, img: usize, img_id: &str, layer_id: &str, m: &Affine, units: &str) -> R<Vec<Obj>> {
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
    let bx = crate::types::BBox::from_value(field(&placed, "box"));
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
    let clip = S::map_box(m, &crate::types::BBox::from_value(field(&placed, "bounds")));
    let attrs = worksheet_attributes();
    let mut out: Vec<Obj> = Vec::new();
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
        let add = |shape: crate::types::Shape, a: Value, out: &mut Vec<Obj>| -> R<()> {
            let kind = shape.kind.clone();
            let mut info = info_of(doc, img, &format!("{img_id}/{}", out.len()), layer_id, Some(img_id), shape.to_value(), m)?;
            info.put("kind", kind);
            info.put("attrs", a);
            if let Some(c) = clip {
                info.put("clip", c.to_value());
            }
            out.push(info);
            Ok(())
        };
        let fill = field(cell, "fill");
        if !matches!(fill, Value::Null | Value::Undefined) {
            let mut a = match field(&attrs, "fill") {
                Value::Obj(kv) => Obj(kv.clone()),
                _ => Obj::new(),
            };
            a.put("fillFore", fill.clone());
            a.put("fillBack", fill.clone());
            add(S::rect_shape(x0, y0, x1, y1, m), a.into(), &mut out)?;
        }
        if truthy(field(cell, "text")) {
            add(S::worksheet_text(cell, x0, y0, x1, y1, k, m), field(&attrs, "text").clone(), &mut out)?;
        }
    }
    Ok(out)
}

/// Where a visit is: what places its objects (`in_view`), crops them (`crop`), a viewport's sheet matrix and clip
/// (`sheet`, its children only), the classes of the containers on the way down that hide what they hold (`outer`),
/// `upright` (inside a plug-in: its text reads the right way up), `plan` (inside a plug-in that has a 2D part, which
/// leaves out its 3D parts), `held` (what the containers give) and `unlisted` (a plug-in's path and all it holds: found
/// by id, not listed).
#[derive(Clone)]
struct Frame {
    in_view: Affine,
    crop: Option<Value>,
    sheet: Option<(Affine, Value)>,
    outer: Vec<f64>,
    upright: bool,
    plan: bool,
    held: Held,
    unlisted: bool,
    /// inside an extrude on its side: how far it runs in plan (frame_run)
    run: Option<Pt>,
    /// inside a solid subtraction: what is left of it in plan (frame_trim)
    trim: Option<P::Trim>,
}

/// A hand-over marker: the object the module leaves to the TypeScript, in its place.
pub(crate) fn marker(id: String, ty: u32) -> Value {
    Obj::new().set("id", id).set("type", ty as f64).set("handOver", true).into()
}

/// The visitor's visit (model.ts's indexSource): the objects directly in `parent`, each listed (unless unlisted),
/// then what it holds. A plug-in the module can't follow (anything in it handed to the TypeScript) is a marker in its
/// place, with nothing under it listed.
fn visit(doc: &Doc<'_, '_>, out: &mut Sink, layer_id: &str, parent: usize, parent_id: Option<&str>, f: &Frame, units: Option<&str>) -> R<()> {
    for c in kids_of(&doc.tree, parent) {
        visit_kid(doc, out, layer_id, parent, parent_id, c, f, units)?;
    }
    Ok(())
}

/// visit's step for one object `c` directly in `parent`.
#[allow(clippy::too_many_arguments)]
fn visit_kid(doc: &Doc<'_, '_>, out: &mut Sink, layer_id: &str, parent: usize, parent_id: Option<&str>, c: usize, f: &Frame, units: Option<&str>) -> R<()> {
    let t = &doc.tree;
    let ty = t.ty(c);
    // a design-layer viewport's layer entries are data, and a mesh's faces are its data too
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
        let mut own = Sink::new(out.all);
        match visit_one(doc, &mut own, layer_id, parent, parent_id, c, f, hidden, units) {
            Ok(()) => out.append(own),
            Err(e) if is_to_typescript(&e) => out.push(marker(t.guid(c), ty), Some(c), hidden, Vec::new()),
            Err(e) => return Err(e),
        }
        Ok(())
    } else {
        visit_one(doc, out, layer_id, parent, parent_id, c, f, hidden, units)
    }
}

/// One object of a visit, `c` in `parent`: listed (unless `hidden`), then its expansion or what it holds.
#[allow(clippy::too_many_arguments)]
fn visit_one(doc: &Doc<'_, '_>, out: &mut Sink, layer_id: &str, parent: usize, parent_id: Option<&str>, c: usize, f: &Frame, hidden: bool, units: Option<&str>) -> R<()> {
    let t = &doc.tree;
    let parent_ty = t.ty(parent);
    let ty = t.ty(c);
    if ty == PLUGIN && is_placed_pdf(t, c) {
        return Err(to_typescript("a placed PDF page"));
    }
    let id = t.guid(c);
    let on_sheet = match &f.sheet {
        Some(_) => on_viewport_sheet(&t.geo(c, 1, 0)),
        None => false,
    };
    // a text's placement comes from its cached box (cachedTextPlacement reads nothing else of a record)
    // cachedTextPlacement answers nothing unless the text's holder is a text box (type 5): looked at first, so a text on a
    // layer doesn't copy the layer's every child into its Rec (t.geo's holders carry their children), which made the
    // index quadratic in a layer's texts
    let cached = if ty == TEXT && t.parent_of(c).map(|p| t.ty(p)) == Some(5) { cached_text_placement(&t.geo(c, 1, 2))? } else { None };
    let (m, clip) = match (&f.sheet, on_sheet) {
        (Some((sm, sclip)), true) => (*sm, Some(sclip.clone())),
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
    let shape = if f.upright && ty == LIGHT {
        Value::Null
    } else if is_identity(&m) {
        match P::shape_of(t, c)? {
            Some(s) => s.to_value(),
            None => Value::Null,
        }
    } else if let Some(swept) = P::swept_shape(t, c, &m, f.run)? {
        swept
    } else {
        P::placed_shape(t, c, &m, f.upright)?.unwrap_or(Value::Null)
    };
    let shape = P::trimmed_shape(Some(shape), f.trim.as_ref())?.unwrap_or(Value::Null);
    let mut info = info_of(doc, c, &id, layer_id, parent_id, shape, &m)?;
    if is_identity(&m) && if ty == MESH { mesh_shows_in_plan(t, c)? } else { P::edges_show_on_layer(t, c)? } {
        if let Some(lines) = P::mesh_plan(t, c)? {
            if !lines.is_empty() {
                info.put("planLines", Value::F64s(lines));
            }
        }
    }
    if let Some(cl) = &clip {
        info.put("clip", cl.clone());
    }
    if k != 1.0 {
        info.put("patternScale", k);
    }
    if !f.outer.is_empty() {
        info.put("inClasses", Value::Nums(f.outer.clone()));
    }
    hold_by(&mut info, &f.held);
    // a plug-in's opacity fades its whole drawing, which casts its shadow; a group's shadow is cast by its parts
    let (fill, pen) = match info.get("attrs") {
        Some(a) if ty == PLUGIN && truthy(a) => (num(field(a, "fillOpacity")) / 100.0, num(field(a, "penOpacity")) / 100.0),
        _ => (f.held.fill, f.held.pen),
    };
    let gives = Held { shadow: info.get("shadow").cloned(), fill, pen };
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
    let parts = if ty == DIMENSION { tick_parts(doc, c, &id, &info, &m)? } else { Vec::new() };
    // a symbol instance's drawing and a worksheet image's cells are listed after it, read-only; one the module hands
    // over is a marker in its place
    let expanded = match ty {
        SYMBOL => Some(expand_symbol(doc, c, &id, layer_id, &m)),
        WORKSHEET_IMAGE => Some(match units {
            Some(u) => expand_worksheet(doc, c, &id, layer_id, &m, u),
            None => Err(to_typescript("a worksheet image without the drawing's units")),
        }),
        _ => None,
    };
    let expanded = match expanded {
        Some(Err(e)) if is_to_typescript(&e) => {
            out.push(marker(id, ty), Some(c), hidden, Vec::new());
            return Ok(());
        }
        Some(r) => Some(r?),
        None => None,
    };
    // a mesh's faces are the parts it is counted with (objectIndex.ts's add): their records
    let faces: Vec<usize> = if out.all && ty == MESH { kids_of(t, c).into_iter().filter(|&k| t.ty(k) == MESH_FACE).collect() } else { Vec::new() };
    out.push(info.into(), Some(c), hidden, faces);
    for p in parts {
        out.push(p, None, hidden, Vec::new());
    }
    let here = |in_view: Affine, crop: Option<Value>, sheet: Option<(Affine, Value)>, upright: bool, plan: bool, held: &Held| Frame {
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
    if let Some(list) = expanded {
        for mut s in list {
            if let Some(cl) = &clip {
                if !s.get("clip").is_some_and(truthy) {
                    s.put("clip", cl.clone());
                }
            }
            if k != 1.0 {
                s.put("patternScale", k);
            }
            // a part of a nested symbol is also in the classes of the instances it is placed through
            let within: Vec<f64> = s.get("inClasses").and_then(|v| v.nums()).unwrap_or_default();
            let mut classes = inner.clone();
            classes.extend(within);
            s.put("inClasses", Value::Nums(classes));
            hold_by(&mut s, &gives);
            out.push(s.into(), None, hidden, Vec::new());
        }
    } else if ty == VIEWPORT {
        match S::viewport_placement(t.data[c])? {
            Some(vp) => {
                let onit = compose_affine(&m, &vp.sheet);
                let crop_here = crop_value(S::viewport_crop(t, c, &onit, &vp.clip)?);
                let inner_view = compose_affine(&m, &vp.m);
                let fr = here(inner_view, Some(crop_here), Some((onit, vp.clip.to_value())), f.upright, f.plan, &f.held);
                visit(doc, out, layer_id, c, Some(&id), &fr, units)?;
            }
            None => visit(doc, out, layer_id, c, Some(&id), &here(m, clip, None, f.upright, f.plan, &f.held), units)?,
        }
    } else if ty == PLUGIN {
        // a plug-in object's drawing is in its own coordinates, placed by its matrix
        let view = compose_affine(&m, &read_plugin_matrix(t.data[c])?);
        let plan = f.plan || has_plan_geometry(doc, c)?;
        visit(doc, out, layer_id, c, Some(&id), &here(view, clip, None, true, plan, &gives), units)?;
    } else if OWN_FRAME.contains(&ty) {
        // an extrude's profile and a solid's operands are in its own frame
        let view = match plan_frame(t.data[c], ty)? {
            Some(fr) => compose_affine(&m, &fr),
            None => m,
        };
        let inside = Frame { run: P::frame_run(t, c, &m)?, trim: P::frame_trim(t, c, &m, f.trim.as_ref())?, ..here(view, clip, None, f.upright, f.plan, &gives) };
        visit(doc, out, layer_id, c, Some(&id), &inside, units)?;
    } else if parent_ty != VIEWPORT || viewport_group_drawn(&t.geo(c, 1, 0)) {
        let inside = Frame { trim: f.trim.clone(), ..here(m, clip, None, f.upright, f.plan, &gives) };
        visit(doc, out, layer_id, c, Some(&id), &inside, units)?;
    }
    Ok(())
}

// ---- the walk alone -------------------------------------------------------------------------------------------------

/// The objects a layer's walk adds, in order, each with whether it is listed (shown in Model.objects) and its record:
/// the visitor's walk without what it reads to list them (shapes, attributes, symbol and worksheet image expansions,
/// which add no record). What the formula engine's index reads of the Model (database.ts's objectIndex).
pub(crate) fn walk_of_layer(doc: &Doc<'_, '_>, layer: usize) -> R<Vec<(bool, u32)>> {
    let mut out = Vec::new();
    walk(doc, &mut out, layer, false, false)?;
    Ok(out)
}

/// visit, walked: the same objects skipped and kept unlisted, the same ones walked into.
fn walk(doc: &Doc<'_, '_>, out: &mut Vec<(bool, u32)>, parent: usize, plan: bool, unlisted: bool) -> R<()> {
    let t = &doc.tree;
    let parent_ty = t.ty(parent);
    for c in kids_of(t, parent) {
        let ty = t.ty(c);
        if ty == DLVP_LAYER || (ty == MESH_FACE && parent_ty == MESH) {
            continue;
        }
        if not_in_plan(doc, parent, c)? {
            continue;
        }
        if plan && !is_plan_part(doc, c)? {
            continue;
        }
        let hidden = unlisted || unlisted_path(doc, parent, c)?;
        out.push((!hidden, c as u32));
        match ty {
            // an expansion is listed in place of what the record holds, and has no records
            SYMBOL | WORKSHEET_IMAGE => {}
            VIEWPORT => {
                S::viewport_placement(t.data[c])?;
                walk(doc, out, c, plan, hidden)?;
            }
            PLUGIN => {
                read_plugin_matrix(t.data[c])?;
                let plan = plan || has_plan_geometry(doc, c)?;
                walk(doc, out, c, plan, hidden)?;
            }
            _ if OWN_FRAME.contains(&ty) => {
                plan_frame(t.data[c], ty)?;
                walk(doc, out, c, plan, hidden)?;
            }
            _ => {
                if parent_ty != VIEWPORT || viewport_group_drawn(&t.geo(c, 1, 0)) {
                    walk(doc, out, c, plan, hidden)?;
                }
            }
        }
    }
    Ok(())
}

/// Every layer's walk, kept in the Doc.
pub(crate) fn walks_of(doc: &Doc<'_, '_>) -> R<Rc<Vec<Vec<(bool, u32)>>>> {
    if let Some(w) = doc.memo.walks.borrow().as_ref() {
        return w.clone();
    }
    let built: R<Rc<Vec<Vec<(bool, u32)>>>> = doc.layer_recs.iter().map(|&l| walk_of_layer(doc, l)).collect::<R<Vec<_>>>().map(Rc::new);
    *doc.memo.walks.borrow_mut() = Some(built.clone());
    built
}

/// drawnBox's box of one layer: the union of its listed objects' bounds (`o.bounds ?? o.shape.bbox`, the finite ones,
/// in the index's order), the layer found by id as Model.index's byLayer finds it (the last layer under an id). None
/// when the drawing has no such layer or nothing in it has a finite box; handed over when the layer's list hands
/// anything over (its marker has no bounds).
pub(crate) fn layer_box(doc: &Doc<'_, '_>, layer_id: &str, units: Option<&str>) -> R<Option<crate::types::BBox>> {
    let Some(k) = doc.layer_recs.iter().rposition(|&l| doc.tree.guid(l) == layer_id) else { return Ok(None) };
    // the PDF index's objects (the Value index is not built for a layer's box): each object's own bounds, else its shape's box
    let pidx = crate::pdf_write::gather::pdf_index_of(doc, units)?;
    let list = pidx.layers[k].as_ref().map_err(|e| e.clone())?;
    let mut b: Option<crate::types::BBox> = None;
    for o in list {
        if o.hand_over {
            return Err(to_typescript("a layer whose object list hands an object over"));
        }
        let ob = match o.bounds {
            crate::pdf_write::pdf_index::Bounds::Known(bx) => bx,
            crate::pdf_write::pdf_index::Bounds::Other => continue,
            crate::pdf_write::pdf_index::Bounds::Unset => match o.shape.as_ref().and_then(|s| s.bbox) {
                Some(bx) => bx,
                None => continue,
            },
        };
        let ob = ob;
        if ![ob.x0, ob.y0, ob.x1, ob.y1].iter().all(|v| v.is_finite()) {
            continue;
        }
        b = Some(match b {
            Some(x) => S::union_box(&x, &ob),
            None => ob,
        });
    }
    Ok(b)
}

/// The last record under `i` (itself when it holds none): the records are in tree order, so `i` to it are its subtree.
pub(crate) fn last_of(t: &Tree, i: usize) -> usize {
    let mut i = i;
    while let Some(&l) = t.children(i).last() {
        i = l;
    }
    i
}

fn top_frame() -> Frame {
    Frame { in_view: IDENTITY, crop: None, sheet: None, outer: Vec::new(), upright: false, plan: false, held: held_none(), unlisted: false, run: None, trim: None }
}

/// What the index keeps of one layer to patch it after an edit (objectIndex.ts's Layer): its id, its records (the layer
/// record and the last under it), and for each object directly in it, in visit order, its records (from the layer's)
/// and where its objects start in the list. No runs when the list is an error.
pub struct LayerRuns {
    pub(crate) id: String,
    pub(crate) start: usize,
    pub(crate) end: usize,
    pub(crate) runs: Vec<(usize, usize, usize)>,
}

/// The object index of every layer for some units, with what patching it needs.
pub struct Built {
    units: Option<String>,
    lists: Rc<Vec<R<Vec<Value>>>>,
    layers: Vec<LayerRuns>,
    /// whether it was patched from the index before an edit rather than built whole (operation 1092 says)
    patched: bool,
}

/// An index kept across an edit: the index as it was built (or patched), and the records that changed since: [s, eb) as
/// they were and [s, ea) as they are, and whether a record taken out was one the index reads from outside its layer (a
/// symbol definition or a worksheet), which means building it whole.
pub(crate) struct Kept<T> {
    pub(crate) index: T,
    pub(crate) s: usize,
    pub(crate) eb: usize,
    pub(crate) ea: usize,
    pub(crate) dirty: bool,
}

impl<T> Kept<T> {
    /// The index as built now, with the records one edit (`splices` as apply_splices takes them: [start, del, add], each
    /// start where the records were before any applied) changed; `dirty` when it took out a symbol definition or a worksheet.
    pub(crate) fn of(index: T, splices: &[(usize, usize, usize)], dirty: bool) -> Kept<T> {
        let (s, eb, ea) = splice_range(splices);
        Kept { index, s, eb, ea, dirty }
    }

    /// This one after a further edit.
    pub(crate) fn after(self, splices: &[(usize, usize, usize)], dirty: bool) -> Kept<T> {
        let (s2, eb2, ea2) = splice_range(splices);
        let unchanged = |s: usize, eb: usize, ea: usize| eb == s && ea == s;
        let (s, eb, ea) = if unchanged(s2, eb2, ea2) {
            (self.s, self.eb, self.ea)
        } else if unchanged(self.s, self.eb, self.ea) {
            (s2, eb2, ea2)
        } else {
            // the union of both edits' records as they were after the first, carried back before it and on after the second
            let u = self.ea.max(eb2);
            let s = self.s.min(s2);
            let eb = (u + self.eb).checked_sub(self.ea);
            let ea = (u + ea2).checked_sub(eb2);
            match (eb, ea) {
                (Some(eb), Some(ea)) if eb >= s && ea >= s => (s, eb, ea),
                _ => return Kept { dirty: true, ..self },
            }
        };
        Kept { index: self.index, s, eb, ea, dirty: self.dirty || dirty }
    }
}

/// What the Doc keeps of its indexes for the next Doc (held_doc.rs carries it across an edit): the Value index and the PDF
/// export's index, each optional, each with the records that changed since it was built.
#[derive(Default)]
pub struct Prior {
    pub(crate) value: Option<Kept<Built>>,
    pub(crate) pdf: Option<Kept<crate::pdf_write::pdf_build::PdfBuilt>>,
}

/// The indexes the next Doc keeps after an edit with `splices` (dirty: one that took out a symbol definition or a
/// worksheet). `old` is the Doc the edit takes the records out of (None when it had none); each index it built is kept as
/// built, one kept from before is moved along (after), and what was kept before the Doc was built is moved along too.
pub fn carry(old: Option<&Doc<'_, '_>>, before: Option<Prior>, splices: &[(usize, usize, usize)], dirty: bool) -> Option<Prior> {
    let mut before = before.unwrap_or_default();
    let (mut value, mut pdf) = (None, None);
    if let Some(doc) = old {
        let mut kept = doc.memo.prior.borrow_mut().take().unwrap_or_default();
        value = match doc.memo.index.borrow_mut().take() {
            Some(b) => Some(Kept::of(b, splices, dirty)),
            None => kept.value.take().map(|k| k.after(splices, dirty)),
        };
        pdf = match doc.memo.pdf_index.borrow_mut().take() {
            Some(b) => Some(Kept::of(b, splices, dirty)),
            None => kept.pdf.take().map(|k| k.after(splices, dirty)),
        };
    }
    let value = value.or_else(|| before.value.take().map(|k| k.after(splices, dirty)));
    let pdf = pdf.or_else(|| before.pdf.take().map(|k| k.after(splices, dirty)));
    if value.is_none() && pdf.is_none() {
        return None;
    }
    Some(Prior { value, pdf })
}

/// What a visit lists, in order: each entry's value and, with `all` (layer_objects, which needs every entry), its record
/// (None for one drawn from a symbol, a worksheet or a dimension's tick), whether it is unlisted (walked, not shown) and
/// the records of its parts. Without `all`, unlisted entries are not kept.
pub(crate) struct Sink {
    pub(crate) vals: Vec<Value>,
    pub(crate) all: bool,
    pub(crate) recs: Vec<Option<usize>>,
    pub(crate) hidden: Vec<bool>,
    pub(crate) parts: Vec<Vec<usize>>,
}

impl Sink {
    fn new(all: bool) -> Sink {
        Sink { vals: Vec::new(), all, recs: Vec::new(), hidden: Vec::new(), parts: Vec::new() }
    }

    fn push(&mut self, v: Value, rec: Option<usize>, hidden: bool, parts: Vec<usize>) {
        if hidden && !self.all {
            return;
        }
        self.vals.push(v);
        if self.all {
            self.recs.push(rec);
            self.hidden.push(hidden);
            self.parts.push(parts);
        }
    }

    fn append(&mut self, mut o: Sink) {
        self.vals.append(&mut o.vals);
        self.recs.append(&mut o.recs);
        self.hidden.append(&mut o.hidden);
        self.parts.append(&mut o.parts);
    }
}

/// The records one apply_splices changes: [s, eb) before, [s, ea) after (empty when it changes none).
fn splice_range(splices: &[(usize, usize, usize)]) -> (usize, usize, usize) {
    let (Some(first), Some(last)) = (splices.first(), splices.last()) else { return (0, 0, 0) };
    let del: usize = splices.iter().map(|r| r.1).sum();
    let add: usize = splices.iter().map(|r| r.2).sum();
    let s = first.0;
    let eb = last.0 + last.1;
    let ea = eb + add - del;
    if eb == s && ea == s {
        return (0, 0, 0);
    }
    (s, eb, ea)
}

/// Model.objects(layerId) for the layer record `layer`, as the visitor gives it, with the markers of what is left out,
/// and the runs of its objects (LayerRuns).
fn objects_of_layer(doc: &Doc<'_, '_>, layer: usize, units: Option<&str>) -> (R<Vec<Value>>, LayerRuns) {
    let (out, info, res) = walk_layer(doc, layer, units, false);
    (res.map(|()| out.vals), info)
}

/// The walk of layer `layer`: what it lists (every entry, unlisted ones too, with `all`), its runs, and the walk's result.
fn walk_layer(doc: &Doc<'_, '_>, layer: usize, units: Option<&str>, all: bool) -> (Sink, LayerRuns, R<()>) {
    let t = &doc.tree;
    let layer_id = t.guid(layer);
    let mut out = Sink::new(all);
    let mut runs = Vec::new();
    let top = top_frame();
    let mut res = Ok(());
    walking(|| {
        for c in kids_of(t, layer) {
            runs.push((c - layer, last_of(t, c) - layer, out.vals.len()));
            res = visit_kid(doc, &mut out, &layer_id, layer, None, c, &top, units);
            if res.is_err() {
                break;
            }
        }
    });
    let info = LayerRuns { id: layer_id, start: layer, end: last_of(t, layer), runs: if res.is_ok() { runs } else { Vec::new() } };
    (out, info, res)
}

/// Op 1471 layerObjects [heldId, units?]: every layer's walk for objectIndex.ts's whole build, flat. Per layer: `id`, `start`
/// and `end` (its records), `objects` (every entry of the walk in order, unlisted ones included, as the visitor adds them),
/// `recs` (each one's record, -1 when none), `hidden` (1 when unlisted), `partCounts` and `parts` (its parts' records, mesh
/// faces), `runs` (3 numbers per object directly on the layer, as LayerRuns). `handOver` when the walk met a marker or an
/// error: the TypeScript builds that layer's index itself.
fn layer_objects(doc: &Doc<'_, '_>, units: Option<&str>) -> Value {
    let mut layers = Vec::new();
    for &l in &doc.layer_recs {
        let (sink, info, res) = walk_layer(doc, l, units, true);
        let hand = res.is_err() || sink.vals.iter().any(|v| matches!(field(v, "handOver"), Value::Bool(true)));
        let recs: Vec<f64> = sink.recs.iter().map(|r| r.map_or(-1.0, |i| i as f64)).collect();
        let hidden: Vec<f64> = sink.hidden.iter().map(|&h| if h { 1.0 } else { 0.0 }).collect();
        let counts: Vec<f64> = sink.parts.iter().map(|p| p.len() as f64).collect();
        let parts: Vec<f64> = sink.parts.iter().flatten().map(|&i| i as f64).collect();
        let runs: Vec<f64> = info.runs.iter().flat_map(|&(a, b, c)| [a as f64, b as f64, c as f64]).collect();
        layers.push(
            Obj::new()
                .set("id", info.id)
                .set("start", info.start as f64)
                .set("end", info.end as f64)
                .set("handOver", hand)
                .set("objects", Value::Arr(if hand { Vec::new() } else { sink.vals }))
                .set("recs", Value::F64s(if hand { Vec::new() } else { recs }))
                .set("hidden", Value::F64s(if hand { Vec::new() } else { hidden }))
                .set("partCounts", Value::F64s(if hand { Vec::new() } else { counts }))
                .set("parts", Value::F64s(if hand { Vec::new() } else { parts }))
                .set("runs", Value::F64s(if hand { Vec::new() } else { runs })),
        );
    }
    Value::Arr(layers.into_iter().map(Value::from).collect())
}

/// symbolObjects(index) (model.ts's definitionIndex): the objects of symbol definition `sym` (its record), indexed as a
/// layer on its own, in the visitor's order. `units` as the layers' index is read with.
pub(crate) fn symbol_objects_of(doc: &Doc<'_, '_>, sym: usize, units: Option<&str>) -> R<Vec<Value>> {
    objects_of_layer(doc, sym, units).0
}

/// symbolShapes(index).length: the drawables of symbol definition `sym` (its record), nested instances expanded.
pub(crate) fn symbol_shape_count(doc: &Doc<'_, '_>, sym: usize) -> R<usize> {
    Ok(symbol_drawables(doc, sym, IDENTITY, 0)?.len())
}

/// objectIndex.ts's patch: the kept index after an edit, the one layer that held and holds every changed record
/// revisited where it changed, each other layer kept (moved along when after the change). None when it must be built
/// whole: the layers changed, the edit reaches outside one layer's objects or into a symbol definition or worksheet.
fn patch(doc: &Doc<'_, '_>, kept: Kept<Built>, units: Option<&str>) -> Option<Built> {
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
    let mut lists: Vec<R<Vec<Value>>> = match Rc::try_unwrap(built.lists) {
        Ok(v) => v,
        Err(rc) => (*rc).clone(),
    };
    let mut layers = Vec::with_capacity(built.layers.len());
    for (k, (p, &l)) in built.layers.into_iter().zip(doc.layer_recs.iter()).enumerate() {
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
            let (list, runs) = patch_layer(doc, p, l, list, s, ea, delta, units)?;
            lists[k] = list;
            layers.push(runs);
        } else {
            let shift = if p.start >= eb && changed { delta } else { 0 };
            if start as isize != p.start as isize + shift || end as isize != p.end as isize + shift {
                return None;
            }
            layers.push(LayerRuns { start, end, ..p });
        }
    }
    Some(Built { units: built.units, lists: Rc::new(lists), layers, patched: true })
}

/// objectIndex.ts's patchLayer: layer `p` (record `l`) after an edit to the records [s, ea) inside it, which moved what
/// follows by `delta`: the objects directly in it on either side keep their objects, those between are visited again.
#[allow(clippy::too_many_arguments)]
fn patch_layer(doc: &Doc<'_, '_>, p: LayerRuns, l: usize, list: R<Vec<Value>>, s: usize, ea: usize, delta: isize, units: Option<&str>) -> Option<(R<Vec<Value>>, LayerRuns)> {
    let t = &doc.tree;
    // a layer whose list was an error is built whole
    let Ok(mut list) = list else { return Some(objects_of_layer(doc, l, units)) };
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
    let mut mid = Sink::new(false);
    let mut out_runs: Vec<(usize, usize, usize)> = Vec::with_capacity(kids.len());
    out_runs.extend_from_slice(&runs[..a]);
    let failed = walking(|| {
        for &c in &kids[a..kids.len() - b] {
            out_runs.push((rel(c), rel(last_of(t, c)), from + mid.vals.len()));
            if let Err(e) = visit_kid(doc, &mut mid, &layer_id, l, None, c, &top, units) {
                return Some(e);
            }
        }
        None
    });
    if let Some(e) = failed {
        // as building it whole would: the layer's list is the error
        return Some((Err(e), LayerRuns { runs: Vec::new(), end: last_of(t, l), ..p }));
    }
    let moved = (from + mid.vals.len()) as isize - to as isize;
    for r in &runs[m - b..] {
        out_runs.push(((r.0 as isize + delta) as usize, (r.1 as isize + delta) as usize, (r.2 as isize + moved) as usize));
    }
    list.splice(from..to, mid.vals);
    let end = last_of(t, l);
    Some((Ok(list), LayerRuns { runs: out_runs, end, ..p }))
}

/// Whether the drawing's object index for `units` is built and kept (index_of answers without building it).
pub(crate) fn index_is_built(doc: &Doc<'_, '_>, units: &str) -> bool {
    matches!(doc.memo.index.borrow().as_ref(), Some(b) if b.units.as_deref() == Some(units))
}

/// Whether the index for `units` can be had without building it whole: built and kept, or kept from before an edit
/// and patched now (then kept). A patch the edit doesn't allow leaves it unbuilt.
pub(crate) fn index_is_cheap(doc: &Doc<'_, '_>, units: &str) -> bool {
    if index_is_built(doc, units) {
        return true;
    }
    let Some(kept) = doc.memo.prior.borrow_mut().as_mut().and_then(|p| p.value.take()) else { return false };
    match patch(doc, kept, Some(units)) {
        Some(b) => {
            *doc.memo.index.borrow_mut() = Some(b);
            true
        }
        None => false,
    }
}

/// The index of every layer for `units`, built once and kept in the Doc until the drawing's records change or it is
/// asked for in other units; after an edit, the one kept from before it patched where possible (patch).
pub(crate) fn index_of(doc: &Doc<'_, '_>, units: Option<&str>) -> Rc<Vec<R<Vec<Value>>>> {
    if let Some(b) = doc.memo.index.borrow().as_ref() {
        if b.units.as_deref() == units {
            return b.lists.clone();
        }
    }
    // the index kept from before an edit, patched where the edit was; else built whole
    let patched = doc.memo.prior.borrow_mut().as_mut().and_then(|p| p.value.take()).and_then(|k| patch(doc, k, units));
    let built = match patched {
        Some(b) => b,
        None => {
            let (lists, layers): (Vec<_>, Vec<_>) = walking(|| doc.layer_recs.iter().map(|&l| objects_of_layer(doc, l, units)).unzip());
            Built { units: units.map(str::to_string), lists: Rc::new(lists), layers, patched: false }
        }
    };
    let lists = built.lists.clone();
    *doc.memo.index.borrow_mut() = Some(built);
    lists
}

/// The units argument: the drawing's unit name, or None when it isn't given.
fn units_arg(v: &Value) -> Option<String> {
    match v {
        Value::Str(s) => Some(s.clone()),
        _ => None,
    }
}

/// The module's operations 1090 and 1091 (see the doc comment).
pub fn call(op: u32, input: &Value) -> R<Value> {
    let id = input.at(0).as_f64().ok_or("the held id is not a number")?;
    match op {
        1471 => {
            let units = units_arg(input.at(1));
            with_doc(id, |doc| Ok(layer_objects(doc, units.as_deref())))
        }
        1090 => {
            let layer = num(input.at(1)) as usize;
            let units = units_arg(input.at(2));
            with_doc(id, |doc| {
                if layer >= doc.layer_recs.len() {
                    return Ok(Value::Arr(Vec::new()));
                }
                match &index_of(doc, units.as_deref())[layer] {
                    Ok(list) => Ok(Value::Arr(list.clone())),
                    Err(e) => Err(e.clone()),
                }
            })
        }
        1092 => {
            let units = units_arg(input.at(1));
            with_doc(id, |doc| {
                let idx = index_of(doc, units.as_deref());
                let (mut objects, mut handed) = (0usize, 0usize);
                for list in idx.iter() {
                    let list = list.as_ref().map_err(|e| e.clone())?;
                    objects += list.len();
                    handed += list.iter().filter(|o| matches!(field(o, "handOver"), Value::Bool(true))).count();
                }
                let patched = doc.memo.index.borrow().as_ref().is_some_and(|b| b.patched);
                Ok(Obj::new().set("layers", idx.len() as f64).set("objects", objects as f64).set("handOver", handed as f64).set("patched", patched).into())
            })
        }
        1091 => {
            let rec = num(input.at(1)) as usize;
            let obj_id = match input.at(2) {
                Value::Str(s) => s.clone(),
                _ => return Err("the id is not a string".to_string()),
            };
            let layer_id = match input.at(3) {
                Value::Str(s) => s.clone(),
                _ => return Err("the layer id is not a string".to_string()),
            };
            let parent_id = match input.at(4) {
                Value::Str(s) => Some(s.clone()),
                _ => None,
            };
            let shape = input.at(5).clone();
            let m = Affine::from_value(input.at(6));
            with_doc(id, |doc| {
                if rec >= doc.tree.data.len() {
                    return Err("the record index is outside the drawing".to_string());
                }
                Ok(info_of(doc, rec, &obj_id, &layer_id, parent_id.as_deref(), shape, &m)?.into())
            })
        }
        _ => Err(format!("no object index operation {op}")),
    }
}
