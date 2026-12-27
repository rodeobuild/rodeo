//! model.ts's plan predicates (slice 13h): what Top/Plan leaves out of a symbol definition or a plug-in, as the object
//! index's symbol expansion asks them. notInPlan, unlistedPath, isPlanPart and hasPlanGeometry, with their caches
//! (planParts, planBesides) kept in the held drawing's Doc (DocMemo), as the Model keeps them until its records change.
//!
//! hasPlanGeometry counts a definition as 3D while it is being looked at, so a definition that holds itself (directly
//! or through others) gets an answer that depends on which was asked first; the module hands that drawing's question
//! to the TypeScript instead of guessing the order. A Landmark plant's path shows when its parametric record's Poly
//! Display says so (recordsOf, read here from the plug-in's records and the drawing's record formats).

use rodeo_format::wasm::to_typescript;

use crate::dview;
use crate::geometry::{model_group_plan, stands_up};
use crate::model3d_solids::{aux_tag, aux_tag_is};
use crate::model_doc::Doc;
use crate::model_plan::shape_of;
use crate::model_tree::{object_children, Tree, R, SOLIDS};
use crate::params::{read_values, record_format, RecVal};

const LINE: u32 = 2;
const GROUP: u32 = 11;
const SYMBOL: u32 = 15;
const AUX: u32 = 76;
const LIGHT: u32 = 81;
const ROOF: u32 = 83;
const PLUGIN: u32 = 86;
/// a record attached to an object (RECORD in model.ts)
const RECORD: u32 = 48;
/// the aux tags of a plug-in's profile, selection and path groups (model3d.ts)
const PROFILE_GROUP: &str = "gorp";
const SELECTION_GROUP: &str = "gles";
const PATH_GROUP: &str = "gtap";
/// the tag of a placed PDF's crop group, and where a TDMD record's kind is (placedPdf.ts)
const CROP_GROUP: &str = "rcll";
const TDMD_KIND: usize = 0x56;
/// LANDMARK_PLANT, SPACE_PLUGIN and SPACE_DATA (model.ts)
const LANDMARK_PLANT: &str = "Plant";
const SPACE_PLUGIN: &str = "Space";
const SPACE_DATA: [&str; 3] = ["Gbps", "Nbps", "ghps"];
/// a symbol instance's definition index (u16 at 0x8e)
const SYMBOL_AT: usize = 0x8e;

/// hasAuxTag: whether record `i` carries an aux record tagged `tag`.
fn has_aux_tag(t: &Tree, i: usize, tag: &str) -> bool {
    match <&[u8; 4]>::try_from(tag.as_bytes()) {
        Ok(b) if tag.is_ascii() => t.children(i).iter().any(|&k| t.ty(k) == AUX && aux_tag_is(t.data[k], b)),
        _ => t.children(i).iter().any(|&k| t.ty(k) == AUX && aux_tag(t.data[k]) == tag),
    }
}

/// A group tagged `tag` (isProfileGroup, isSelectionGroup, isPathGroup).
fn group_tagged(t: &Tree, i: usize, tag: &str) -> bool {
    t.ty(i) == GROUP && has_aux_tag(t, i, tag)
}

/// isPlacedPdf (placedPdf.ts): whether `i`, a plug-in, is a placed PDF page (it holds a TDMD record of kind "_fdp"). Its page
/// is a picture the application draws, so the module hands its object, and a symbol that has one, to the TypeScript.
pub fn is_placed_pdf(t: &Tree, i: usize) -> bool {
    t.children(i).iter().any(|&k| t.ty(k) == AUX && aux_tag_is(t.data[k], b"TDMD") && t.data[k].get(TDMD_KIND..TDMD_KIND + 4) == Some(&b"_fdp"[..]))
}

/// `this.symbols.get(u16(inst.data, 0x8e))`: the definition a symbol instance places, if the drawing has it.
pub fn def_of(doc: &Doc<'_, '_>, inst: usize) -> R<Option<usize>> {
    let k = dview::u16(doc.tree.data[inst], SYMBOL_AT)? as u32;
    Ok(doc.symbol_of.get(&k).copied())
}

/// Whether the record's class is named None (NONE_CLASS): a nested instance in it follows its container's classes.
pub fn in_none_class(doc: &Doc<'_, '_>, i: usize) -> bool {
    let d = doc.tree.data[i];
    let class = u32::from_le_bytes([d[0x20], d[0x21], d[0x22], d[0x23]]);
    doc.name_of.get(&class).is_some_and(|n| n == "None")
}

/// Whether `c` counts as 2D drawing for hasPlanGeometry and the selection group's `besides`: a symbol instance, or
/// something with a shape, or something that holds 2D drawing.
fn draws_2d(doc: &Doc<'_, '_>, c: usize) -> R<bool> {
    let t = &doc.tree;
    Ok(t.ty(c) == SYMBOL || shape_of(t, c)?.is_some() || has_plan_geometry(doc, c)?)
}

/// hasPlanGeometry: whether a plug-in or symbol definition (or anything holding drawing) has 2D geometry besides its 3D
/// parts. A plug-in's profile group isn't drawn, so 2D in it doesn't count.
pub fn has_plan_geometry(doc: &Doc<'_, '_>, r: usize) -> R<bool> {
    if let Some(&v) = doc.memo.plan_parts.borrow().get(&r) {
        return Ok(v);
    }
    if !doc.memo.plan_looking.borrow_mut().insert(r) {
        return Err(to_typescript("a definition that holds itself (its plan geometry depends on which was asked first)"));
    }
    let found: R<bool> = (|| {
        let t = &doc.tree;
        let plugin = t.ty(r) == PLUGIN;
        for c in object_children(t, r) {
            if plugin && group_tagged(t, c, PROFILE_GROUP) {
                continue;
            }
            if is_plan_part(doc, c)? && draws_2d(doc, c)? {
                return Ok(true);
            }
        }
        Ok(false)
    })();
    doc.memo.plan_looking.borrow_mut().remove(&r);
    let has = found?;
    doc.memo.plan_parts.borrow_mut().insert(r, has);
    Ok(has)
}

/// isPlanPart: false for a 3D part of a plug-in or symbol: a solid, a light object, an instance of a symbol that is all
/// 3D, or a 2D object of its 3D model on a vertical plane (standsUp).
pub fn is_plan_part(doc: &Doc<'_, '_>, c: usize) -> R<bool> {
    let t = &doc.tree;
    let ty = t.ty(c);
    if SOLIDS.contains(&ty) || ty == LIGHT {
        return Ok(false);
    }
    if ty != SYMBOL && ty != PLUGIN {
        if let Some(p) = t.parent_of(c) {
            if let Some(model) = model_group_plan(t.data[p])? {
                if let Some(s) = shape_of(t, c)? {
                    if stands_up(&s, model)? {
                        return Ok(false);
                    }
                }
            }
        }
    }
    if ty == SYMBOL {
        if let Some(def) = def_of(doc, c)? {
            return has_plan_geometry(doc, def);
        }
    }
    Ok(true)
}

/// notInPlan: whether `c`, a child of `parent`, is something plan leaves out: a roof's own lines, or a plug-in's
/// profile group, its selection group when it draws something else in plan, or a Landmark plant's hidden path (handed
/// over: its Poly Display is read from the plug-in's record).
pub fn not_in_plan(doc: &Doc<'_, '_>, parent: usize, c: usize) -> R<bool> {
    let t = &doc.tree;
    if t.ty(parent) == ROOF && t.ty(c) == LINE {
        return Ok(true);
    }
    if t.ty(parent) != PLUGIN {
        return Ok(false);
    }
    if group_tagged(t, c, PROFILE_GROUP) {
        return Ok(true);
    }
    if group_tagged(t, c, PATH_GROUP) && doc.plugin_name(parent)?.as_deref() == Some(LANDMARK_PLANT) {
        return poly_display_hidden(doc, parent);
    }
    if !group_tagged(t, c, SELECTION_GROUP) {
        return Ok(false);
    }
    if let Some(&v) = doc.memo.plan_besides.borrow().get(&parent) {
        return Ok(v);
    }
    let mut besides = false;
    for k in object_children(t, parent) {
        if group_tagged(t, k, PROFILE_GROUP) || group_tagged(t, k, SELECTION_GROUP) {
            continue;
        }
        if is_plan_part(doc, k)? && draws_2d(doc, k)? {
            besides = true;
            break;
        }
    }
    doc.memo.plan_besides.borrow_mut().insert(parent, besides);
    Ok(besides)
}

/// Whether a Landmark plant's path is hidden: `recordsOf(parent).find((r) => r.parametric)?.fields.find((f) => f.name ===
/// "poly display")?.value` is undefined or "None". Every record is read first, as recordsOf reads them all.
fn poly_display_hidden(doc: &Doc<'_, '_>, plugin: usize) -> R<bool> {
    let t = &doc.tree;
    let formats = doc.formats.as_ref().map_err(|e| e.clone())?;
    let mut first: Option<Option<RecVal>> = None;
    for &c in t.children(plugin) {
        if t.ty(c) != RECORD {
            continue;
        }
        let format = record_format(t.data[c])? as u32;
        let Some(fmt) = formats.get(&format) else {
            continue;
        };
        let Some(fields) = read_values(t.data[c], fmt)? else {
            continue;
        };
        if fmt.parametric && first.is_none() {
            first = Some(fields.into_iter().find(|f| f.name == "poly display").map(|f| f.value));
        }
    }
    Ok(match first.flatten() {
        None => true,
        Some(RecVal::Str(s)) => s == "None",
        Some(_) => false,
    })
}

/// unlistedPath: whether `c`, a child of `parent`, is a plug-in's data indexed unlisted (a path group, a Space's kept
/// boundaries and its ghps group, a placed PDF's crop). Outside a plug-in, never.
pub fn unlisted_path(doc: &Doc<'_, '_>, parent: usize, c: usize) -> R<bool> {
    let t = &doc.tree;
    if t.ty(parent) != PLUGIN {
        return Ok(false);
    }
    if group_tagged(t, c, PATH_GROUP) {
        return Ok(doc.plugin_name(parent)?.as_deref() != Some(LANDMARK_PLANT));
    }
    if group_tagged(t, c, CROP_GROUP) {
        return Ok(is_placed_pdf(t, parent));
    }
    Ok(SPACE_DATA.iter().any(|tag| has_aux_tag(t, c, tag)) && doc.plugin_name(parent)?.as_deref() == Some(SPACE_PLUGIN))
}
