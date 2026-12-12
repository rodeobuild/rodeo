//! model.ts's object index, the plain part (slice 13g, step 2; operations 1090 and 1091, dispatched here from lib.rs).
//!
//!   1091 info_ [heldId, rec, id, layerId, parentId|null, shape|null, m]  -> the ObjectInfo model.ts's info_ gives
//!        (its keys in the same order); the record is the held drawing's record index.
//!   1090 objects [heldId, layer]  -> the list Model.objects(layerId) gives for the layer at that index in the held
//!        drawing's layer records (layerRecs), in the TypeScript's order. An object of a kind this slice leaves out
//!        (a symbol instance (15), a worksheet image (56), a plug-in (86)) is answered as a hand-over marker
//!        {id, type, handOver: true} in its place, and nothing under it is listed: its expansions and a plug-in's
//!        children belong to the next slices (13g: symbol instances and worksheet images; 13h: plug-ins).
//!
//! The plain visitor follows model.ts's indexSource's visit for those objects. Three of its inputs are always the same
//! here: `upright` and `plan` are set only inside a plug-in (left out), and `unlisted` only by a plug-in's path, so
//! notInPlan reduces to the roof's lines (ROOF and LINE), isPlanPart is never asked, and hidden is always false.
//! Every object the list holds is shown (no unlisted object), so Model.objects(layer) is the list itself.

use rodeo_format::{js, Obj, Value};

use crate::affine::{apply_affine, compose_affine};
use crate::attrs::BY_CLASS;
use crate::bounds::bbox_of_points;
use crate::dview;
use crate::encode::{is_identity, plan_frame, read_fill_mapping};
use crate::geometry::{cached_text_placement, on_viewport_sheet, viewport_draw_order, viewport_group_drawn, Rec as GRec};
use crate::index_helpers::{by_class_groups, drop_shadow_from, markers_from, mirror_markers, TYPE_NAMES};
use crate::model_doc::{with_doc, Doc};
use crate::model_plan as P;
use crate::model_sheet as S;
use crate::model_tree as T;
use crate::model_tree::{Tree, R};
use crate::types::{field, items, num, Affine, Pt};
use crate::vwx_dimension::dimension_ticks;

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
const ROOF: u32 = 83;
const VIEWPORT: u32 = 122;
const PLUGIN: u32 = T::PLUGIN;
const DLVP_LAYER: u32 = 29;
const FILL_MAPPING: u32 = 121;
/// the containers whose classes hide what they hold, as a group does (OPEN_CONTAINERS)
const OPEN_CONTAINERS: [u32; 2] = [11, 68];
/// the types whose drawing is in its own frame (OWN_FRAME)
const OWN_FRAME: [u32; 4] = [24, 34, 38, 84];
/// the types whose objects move with their own matrix (MOVABLE_3D)
const MOVABLE_3D: [u32; 7] = [24, 34, 38, 84, 25, 40, 9];
/// the types this slice leaves out: a symbol instance, a worksheet image, a plug-in
const LEFT_OUT: [u32; 3] = [SYMBOL, WORKSHEET_IMAGE, PLUGIN];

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

/// The record's class index (Rec.classIndex).
fn class_index(d: &[u8]) -> u32 {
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
fn crop_value(c: S::Crop) -> Value {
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
    let mut o = Obj::new()
        .set("id", id.to_string())
        .set("type", ty as f64)
        .set("typeName", type_name_of(ty))
        .set("kind", T::kind_of(ty, kind_of_shape(&shape)))
        .set("layerId", layer_id.to_string())
        .set("parentId", parent_id.map(|s| Value::Str(s.to_string())).unwrap_or(Value::Null))
        .set("classIndex", class as f64)
        .set("className", doc.name_of.get(&class).cloned().unwrap_or_default());
    if name_idx != 0 {
        if let Some(n) = doc.name_of.get(&name_idx) {
            if !n.is_empty() {
                o.put("name", n.clone());
            }
        }
    }
    o.put("shape", shape);
    o.put("attrs", match doc.attrs_of(c)? {
        Some(p) => p.to_value(),
        None => Value::Null,
    });
    if d.len() >= ATTR_END {
        o.put("byClass", by_class_groups(dview::u16(d, BY_CLASS)? as f64));
    }
    if ty == SYMBOL {
        o.put("symbol", dview::u16(d, SYMBOL_AT)? as f64);
    }
    if ty == SYMBOL || ty == PLUGIN {
        o.put("insertion", T::insertion_of(d, m)?.to_value());
    }
    if ty == SYMBOL || ty == PLUGIN {
        o.put("turned", T::turn_of(d)?);
    }
    if ty == WORKSHEET_IMAGE {
        for (k, v) in S::worksheet_of(d)?.0 {
            o.put(k, v);
        }
    }
    if P::in_solid(t, c) || ty == POLY3D || ty == LOCUS3D {
        o.put("wireframe", true);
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
        o.put("markers", v);
    }
    let shadow = drop_shadow_from(t.children(c).iter().map(|&k| (t.ty(k) as f64, t.data[k], t.has_next(k))))?;
    if !matches!(shadow, Value::Null) {
        o.put("shadow", shadow);
    }
    Ok(o)
}

/// The children the visitor walks in `parent`: its object children, in the order the viewport gives them when it is a
/// viewport (viewportDrawOrder).
fn kids_of(t: &Tree, parent: usize) -> Vec<usize> {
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
    let child_types: Vec<f64> = T::object_children(t, c).iter().map(|&k| t.ty(k) as f64).collect();
    let ticks = dimension_ticks(t.data[c], &child_types).unwrap_or_default();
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

/// The plain visitor's visit (model.ts's indexSource): the objects directly in `parent`, each listed, then what it holds.
/// `in_view` places them, `crop` clips them, `sheet` (a viewport's children only) takes its sheet's matrix and clip,
/// `outer` lists the classes of the containers on the way down that hide what they hold, and `held` is what they give.
#[allow(clippy::too_many_arguments)]
fn visit(
    doc: &Doc<'_, '_>,
    out: &mut Vec<Value>,
    layer_id: &str,
    parent: usize,
    parent_id: Option<&str>,
    in_view: Affine,
    crop: Option<Value>,
    sheet: Option<(Affine, Value)>,
    outer: &[f64],
    held: &Held,
) -> R<()> {
    let t = &doc.tree;
    let parent_ty = t.ty(parent);
    for c in kids_of(t, parent) {
        let ty = t.ty(c);
        // a design-layer viewport's layer entries are data, and a mesh's faces are its data too
        if ty == DLVP_LAYER || (ty == MESH_FACE && parent_ty == MESH) {
            continue;
        }
        // a roof's own lines (notInPlan: the edges the roof was made from)
        if parent_ty == ROOF && ty == LINE {
            continue;
        }
        let id = t.guid(c);
        if LEFT_OUT.contains(&ty) {
            out.push(Obj::new().set("id", id).set("type", ty as f64).set("handOver", true).into());
            continue;
        }
        let on_sheet = match &sheet {
            Some(_) => on_viewport_sheet(&t.geo(c, 1, 0)),
            None => false,
        };
        // a text's placement comes from its cached box (cachedTextPlacement reads nothing else of a record)
        let cached = if ty == TEXT { cached_text_placement(&t.geo(c, 1, 2))? } else { None };
        let (m, clip) = match (&sheet, on_sheet) {
            (Some((sm, sclip)), true) => (*sm, Some(sclip.clone())),
            _ => (
                match cached {
                    Some(cm) => compose_affine(&in_view, &cm),
                    None => in_view,
                },
                crop.clone(),
            ),
        };
        let k = js::hypot(&[m.a, m.b]);
        let shape = if is_identity(&m) {
            match P::shape_of(t, c)? {
                Some(s) => s.to_value(),
                None => Value::Null,
            }
        } else {
            P::placed_shape(t, c, &m, false)?.unwrap_or(Value::Null)
        };
        let mut info = info_of(doc, c, &id, layer_id, parent_id, shape, &m)?;
        if ty == MESH && is_identity(&m) && P::mesh_shows_in_plan(t, c)? {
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
        if !outer.is_empty() {
            info.put("inClasses", Value::Nums(outer.to_vec()));
        }
        P::hold(&mut info, &held_value(held));
        let gives = Held { shadow: info.get("shadow").cloned(), fill: held.fill, pen: held.pen };
        let class = class_index(t.data[c]);
        let names_none = doc.name_of.get(&class).is_some_and(|n| n == "None");
        let follows = OPEN_CONTAINERS.contains(&ty) || (!outer.is_empty() && names_none);
        let inner: Vec<f64> = if follows {
            outer.to_vec()
        } else {
            let mut v = outer.to_vec();
            v.push(class as f64);
            v
        };
        let parts = if ty == DIMENSION { tick_parts(doc, c, &id, &info, &m)? } else { Vec::new() };
        out.push(info.into());
        out.extend(parts);
        if ty == VIEWPORT {
            match S::viewport_placement(t.data[c])? {
                Some(vp) => {
                    let onit = compose_affine(&m, &vp.sheet);
                    let crop_here = crop_value(S::viewport_crop(t, c, &onit, &vp.clip)?);
                    let inner_view = compose_affine(&m, &vp.m);
                    visit(doc, out, layer_id, c, Some(&id), inner_view, Some(crop_here), Some((onit, vp.clip.to_value())), &inner, held)?;
                }
                None => visit(doc, out, layer_id, c, Some(&id), m, clip, None, &inner, held)?,
            }
        } else if OWN_FRAME.contains(&ty) {
            // an extrude's profile and a solid's operands are in its own frame
            let view = match plan_frame(t.data[c], ty)? {
                Some(f) => compose_affine(&m, &f),
                None => m,
            };
            visit(doc, out, layer_id, c, Some(&id), view, clip, None, &inner, &gives)?;
        } else if parent_ty != VIEWPORT || viewport_group_drawn(&t.geo(c, 1, 0)) {
            visit(doc, out, layer_id, c, Some(&id), m, clip, None, &inner, &gives)?;
        }
    }
    Ok(())
}

/// Model.objects(layerId) for the layer record `layer`, as the plain visitor gives it, with the markers of what is left out.
fn objects_of_layer(doc: &Doc<'_, '_>, layer: usize) -> R<Vec<Value>> {
    let layer_id = doc.tree.guid(layer);
    let mut out = Vec::new();
    let identity = Affine { a: 1.0, b: 0.0, c: 0.0, d: 1.0, e: 0.0, f: 0.0 };
    visit(doc, &mut out, &layer_id, layer, None, identity, None, None, &[], &held_none())?;
    Ok(out)
}

/// The module's operations 1090 and 1091 (see the doc comment).
pub fn call(op: u32, input: &Value) -> R<Value> {
    let id = input.at(0).as_f64().ok_or("the held id is not a number")?;
    match op {
        1090 => {
            let layer = num(input.at(1)) as usize;
            with_doc(id, |doc| match doc.layer_recs.get(layer) {
                Some(&l) => Ok(Value::Arr(objects_of_layer(doc, l)?)),
                None => Ok(Value::Arr(Vec::new())),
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
