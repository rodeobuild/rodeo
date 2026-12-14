//! The drawing's lights for the held DXF export: model3d.ts's buildLights3d and readLight, as the writer reads them
//! (dxfGather's lights: every design layer's lights in layer order, each in the order the walk finds them).
//!
//! What is ported: a plain LIGHT (81) object, wherever the walk reaches it: on a design layer, in a group, in a symbol
//! definition (placed through its instances) or under a plug-in that is not a lighting device or a light the editor
//! registers (a site model included). A Heliodon's sun is skipped, as the TypeScript skips it. A lighting device that
//! holds a light, and a plug-in light, are not here: dxf_held.rs's gate hands those drawings to the TypeScript, which
//! reads them through lightingDevice.ts. A lighting device with no light under it is passed by, as the TypeScript passes it.

use crate::dview;
use crate::fast_map::FxHashMap as HashMap;
use crate::geometry::{light_aim, LIGHT_AT, LIGHT_END, LIGHT_KIND, LIGHT_KINDS, LIGHT_ON};
use crate::model3d_body::{compose, instance_xf, plugin_xf};
use crate::model_doc::Doc;
use crate::model_layers::{layer_elevation_of, layer_kind_at};
use rodeo_format::{Obj, Value};

type R<T> = Result<T, String>;
type Xf = [f64; 12];

/// The record types the walk tells apart (model3d.ts's NOT_GEOMETRY, PLAN_ONLY, BODY, PLUGIN and SYMBOL_INSTANCE).
const NOT_GEOMETRY: [u32; 10] = [0, 48, 76, 91, 93, 101, 119, 121, 124, 125];
const PLAN_ONLY: [u32; 2] = [63, 122];
/// A LIGHT record (geometry.rs's LIGHT, which is a float).
const LIGHT: u32 = 81;
const BODY: u32 = 114;
const PLUGIN: u32 = 86;
const SYMBOL_INSTANCE: u32 = 15;
/// The symbol definition's index, u16 at 0x8e of an instance (SYMBOL_INDEX_AT in model3d.ts).
const SYMBOL_INDEX_AT: usize = 0x8e;
/// The Heliodon's sun is the sun, not a light of the drawing (sun.ts's HELIODON).
const HELIODON: &str = "Heliodon";
/// The depth past which symbol instances aren't followed (model3d.ts's MAX_SYMBOL_DEPTH).
const MAX_SYMBOL_DEPTH: usize = 12;
/// The record's name index, u16 at 0x1a, and its class index, u32 at 0x20.
const NAME_AT: usize = 0x1a;
const CLASS_AT: usize = 0x20;
/// The light's fields the reader takes beyond geometry.rs's (model3d.ts's LIGHT_COLOR, LIGHT_BRIGHTNESS and LIGHT_SPREAD).
const LIGHT_COLOR: usize = 0xa6;
const LIGHT_BRIGHTNESS: usize = 0xbe;
const LIGHT_SPREAD: usize = 0x116;
const LIGHT_BEAM: usize = 0x11e;
const IDENTITY: Xf = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0];

/// What places a light: the drawing itself, a symbol, or a plug-in object (model3d.ts's placedBy).
#[derive(Clone, Copy, PartialEq)]
enum Placed {
    Drawing,
    Symbol,
    Plugin,
}

impl Placed {
    fn as_str(self) -> &'static str {
        match self {
            Placed::Drawing => "drawing",
            Placed::Symbol => "symbol",
            Placed::Plugin => "plugin",
        }
    }
}

/// The lights of the drawing, in design-layer order (buildLights3d, flattened as model.ts's lights3d does).
pub fn lights_of(doc: &Doc) -> R<Vec<Value>> {
    let mut w = Walk { doc, holds: HashMap::default(), out: Vec::new() };
    for &layer in &doc.layer_recs {
        let ld = doc.tree.data[layer];
        if ld.get(layer_kind_at(ld)) != Some(&1) {
            continue;
        }
        let ground = layer_elevation_of(&doc.tree, layer)?;
        let layer_id = doc.tree.guid(layer);
        w.visit(layer, &IDENTITY, None, &layer_id, 0, Placed::Drawing, ground)?;
    }
    Ok(w.out)
}

struct Walk<'d, 'a, 'l> {
    doc: &'d Doc<'a, 'l>,
    /// whether a record holds a light anywhere below it (lit in buildLights3d), so symbols placed many times are searched once
    holds: HashMap<usize, bool>,
    out: Vec<Value>,
}

impl<'d, 'a, 'l> Walk<'d, 'a, 'l> {
    /// visit(parent, m, topId, layerId, depth, by, ground): the lights under `parent`, placed by `m`.
    #[allow(clippy::too_many_arguments)]
    fn visit(&mut self, parent: usize, m: &Xf, top: Option<&str>, layer_id: &str, depth: usize, by: Placed, ground: f64) -> R<()> {
        let doc = self.doc;
        for &c in doc.tree.children(parent) {
            let ty = doc.tree.ty(c);
            if NOT_GEOMETRY.contains(&ty) || PLAN_ONLY.contains(&ty) || ty == BODY {
                continue;
            }
            // topId ?? guidOf(c), built only when the child needs it
            let owned: String;
            let top_s: &str = match top {
                Some(t) => t,
                None => {
                    owned = doc.tree.guid(c);
                    &owned
                }
            };
            if ty == LIGHT {
                if let Some(light) = read_light(doc, c, m, top_s, layer_id, by, ground)? {
                    self.out.push(light);
                }
            } else if ty == SYMBOL_INSTANCE {
                let d = doc.tree.data[c];
                let index = dview::u16(d, SYMBOL_INDEX_AT)? as u32;
                let inst = instance_xf(d)?;
                if let (Some(&def), Some(inst)) = (doc.symbol_of.get(&index), inst) {
                    if depth < MAX_SYMBOL_DEPTH && self.lit(def, depth + 1)? {
                        let placed = compose(m, &inst);
                        let by_here = if by == Placed::Plugin { Placed::Plugin } else { Placed::Symbol };
                        self.visit(def, &placed, Some(top_s), layer_id, depth + 1, by_here, ground)?;
                    }
                }
            } else if ty == PLUGIN {
                // a Heliodon's sun is not a light of the drawing; a plug-in with no light under it has none to find
                if doc.plugin_name(c)?.as_deref() == Some(HELIODON) || !self.lit(c, depth)? {
                    continue;
                }
                let frame = compose(m, &plugin_xf(doc.tree.data[c])?);
                self.visit(c, &frame, Some(top_s), layer_id, depth, Placed::Plugin, ground)?;
            } else if !doc.tree.children(c).is_empty() && self.lit(c, depth)? {
                self.visit(c, m, Some(top_s), layer_id, depth, by, ground)?;
            }
        }
        Ok(())
    }

    /// lit(r, depth): whether a light is anywhere under record `r` (through its groups, symbols and plug-ins).
    fn lit(&mut self, r: usize, depth: usize) -> R<bool> {
        if let Some(&v) = self.holds.get(&r) {
            return Ok(v);
        }
        // set false before the search, as the TypeScript does, so a cycle of symbols ends
        self.holds.insert(r, false);
        let doc = self.doc;
        let mut v = false;
        for &c in doc.tree.children(r) {
            let ty = doc.tree.ty(c);
            let hit = if ty == LIGHT {
                true
            } else if ty == SYMBOL_INSTANCE {
                let index = dview::u16(doc.tree.data[c], SYMBOL_INDEX_AT)? as u32;
                match doc.symbol_of.get(&index) {
                    Some(&def) => depth < MAX_SYMBOL_DEPTH && self.lit(def, depth + 1)?,
                    None => false,
                }
            } else {
                !NOT_GEOMETRY.contains(&ty) && !PLAN_ONLY.contains(&ty) && ty != BODY && !doc.tree.children(c).is_empty() && self.lit(c, depth)?
            };
            if hit {
                v = true;
                break;
            }
        }
        self.holds.insert(r, v);
        Ok(v)
    }
}

/// readLight(doc, r, m, objectId, layerId, placedBy, ground): one LIGHT as it is placed by `m`, or None when its fields
/// don't read (a kind it doesn't know, a record too short, or a field that isn't a finite number).
fn read_light(doc: &Doc, c: usize, m: &Xf, object_id: &str, layer_id: &str, by: Placed, ground: f64) -> R<Option<Value>> {
    let tree = &doc.tree;
    let d = tree.data[c];
    if d.len() < LIGHT_END {
        return Ok(None);
    }
    let kind_index = u16_at(d, LIGHT_KIND);
    let Some(kind) = LIGHT_KINDS.get(kind_index as usize) else { return Ok(None) };
    let aim_at = light_aim(d)?;
    let f = |at: usize| f64::from_le_bytes([d[at], d[at + 1], d[at + 2], d[at + 3], d[at + 4], d[at + 5], d[at + 6], d[at + 7]]);
    let triple = |at: usize| [f(at), f(at + 8), f(at + 16)];
    let local = triple(LIGHT_AT);
    let aim = triple(aim_at);
    let rgb = triple(LIGHT_COLOR);
    let brightness = f(LIGHT_BRIGHTNESS);
    let spread = f(LIGHT_SPREAD);
    let beam = f(LIGHT_BEAM);
    let finite = local.iter().chain(aim.iter()).chain(rgb.iter()).chain([brightness, spread, beam].iter()).all(|v| v.is_finite());
    if !finite {
        return Ok(None);
    }
    let position = apply_point(m, local);
    // the direction turns with the matrix but isn't moved by it
    let mut linear = *m;
    linear[9] = 0.0;
    linear[10] = 0.0;
    linear[11] = 0.0;
    let turned = apply_point(&linear, aim);
    let length = hypot3(turned);
    let own_length = hypot3(aim);
    let hex: String = rgb.iter().map(|c| format!("{:02x}", (c.max(0.0).min(1.0) * 255.0).round() as u32)).collect();
    let name = tree_name(doc, d);
    let direction = if length > 0.0 { [turned[0] / length, turned[1] / length, turned[2] / length] } else { [0.0, 0.0, -1.0] };
    let own_direction = if own_length > 0.0 { [aim[0] / own_length, aim[1] / own_length, aim[2] / own_length] } else { [0.0, 0.0, -1.0] };
    let own_z = local[2] - if by == Placed::Drawing { ground } else { 0.0 };
    let class_index = u32::from_le_bytes([d[CLASS_AT], d[CLASS_AT + 1], d[CLASS_AT + 2], d[CLASS_AT + 3]]);
    let mut out = Obj::new()
        .set("id", Value::Str(tree.guid(c)))
        .set("objectId", Value::Str(object_id.to_string()))
        .set("layerId", Value::Str(layer_id.to_string()))
        .set("classIndex", Value::Num(class_index as f64));
    if !name.is_empty() {
        out = out.set("name", Value::Str(name));
    }
    let own: Value = Obj::new()
        .set("position", Value::Nums(vec![local[0], local[1], own_z]))
        .set("direction", Value::Nums(own_direction.to_vec()))
        .into();
    out = out
        .set("kind", Value::Str(kind.to_string()))
        .set("on", Value::Bool(d[LIGHT_ON] != 0))
        .set("position", Value::Nums(position.to_vec()))
        .set("direction", Value::Nums(direction.to_vec()))
        .set("own", own)
        .set("color", Value::Str(format!("#{hex}")))
        .set("brightness", Value::Num(brightness.max(0.0)))
        .set("spread", Value::Num(spread.max(0.0)))
        .set("beam", Value::Num(beam.min(spread).max(0.0)))
        .set("placedBy", Value::Str(by.as_str().to_string()));
    Ok(Some(out.into()))
}

/// The record's name (doc.name_of at its name index), empty when it has none.
fn tree_name(doc: &Doc, d: &[u8]) -> String {
    let index = u16_at(d, NAME_AT) as u32;
    doc.name_of.get(&index).cloned().unwrap_or_default()
}

/// The u16 at `at`, little-endian (the caller has checked the record is long enough).
fn u16_at(d: &[u8], at: usize) -> u16 {
    u16::from_le_bytes([d[at], d[at + 1]])
}

/// The point `p` carried through `m` (model3d.ts's apply into a fresh vector).
fn apply_point(m: &Xf, p: [f64; 3]) -> [f64; 3] {
    [p[0] * m[0] + p[1] * m[3] + p[2] * m[6] + m[9], p[0] * m[1] + p[1] * m[4] + p[2] * m[7] + m[10], p[0] * m[2] + p[1] * m[5] + p[2] * m[8] + m[11]]
}

/// Math.hypot(...v), as model3d.ts's readLight measures (a plain square root of the sum differs in the last bit)
fn hypot3(v: [f64; 3]) -> f64 {
    rodeo_format::js::hypot3(v[0], v[1], v[2])
}

