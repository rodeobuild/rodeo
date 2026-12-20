//! rvtFamilySolids.ts in Rust: the bounding box of each extrusion record in one inflated family partition (the 2020 framing:
//! a 12-byte head of ElementId, body size and the word 0x4f8, then the body's two corners in feet); the family's extrusions
//! from rvt-rs's saved parameters (rvtFamilyExtrusions' post-processing of the JSON text); and the boxes of a whole family
//! (familyExtrusionBoxes, the partitions read with codecs' cfb).

use crate::bytes::{f64le, u32le};
use crate::form_elem::MM_PER_FOOT;
use crate::grids;
use crate::ids::Ids;
use rodeo_format::{js, json::J, Obj, Value};
use std::collections::HashSet;

/// J's field `key` of an object (its last value), None when there is none or the value is not an object.
fn field<'a>(j: &'a J, key: &str) -> Option<&'a J> {
    match j {
        J::Obj(entries) => entries.iter().find(|(k, _)| k.len() == key.len() && k.iter().zip(key.bytes()).all(|(&u, b)| u == b as u16)).map(|(_, v)| v),
        _ => None,
    }
}

const HEAD_BYTES: usize = 12;
const HEAD_WORD: u32 = 0x4f8;
const BOX_LOWER_AT: usize = 48;
const BOX_UPPER_AT: usize = 72;
const MAX_BOX_FEET: f64 = 100_000.0;
const MIN_BOX_FEET: f64 = 1e-9;

/// One extrusion's bounding box, in feet.
pub struct ExtrusionBox {
    pub id: u32,
    pub min: [f64; 3],
    pub max: [f64; 3],
}

impl ExtrusionBox {
    pub fn to_value(&self) -> Value {
        Obj::new().set("id", self.id as f64).set("min", Value::Nums(self.min.to_vec())).set("max", Value::Nums(self.max.to_vec())).into()
    }
}

/// Three doubles at `o`, snapped to zero below 1e-9, or None when one is not finite or is 100,000 ft or more.
fn triple_at(b: &[u8], o: usize) -> Option<[f64; 3]> {
    if o + 24 > b.len() {
        return None;
    }
    let v = [f64le(b, o as i64), f64le(b, o as i64 + 8), f64le(b, o as i64 + 16)];
    if !v.iter().all(|c| c.is_finite() && c.abs() < MAX_BOX_FEET) {
        return None;
    }
    Some(v.map(|c| if c.abs() < MIN_BOX_FEET { 0.0 } else { c }))
}

/// extrusionBoxesOf: the boxes of the extrusions among `ids` in one partition, the first record of each id, by id.
pub fn extrusion_boxes_of(part: &[u8], ids: &Ids) -> Vec<ExtrusionBox> {
    let mut seen: HashSet<u32> = HashSet::new();
    let mut out = Vec::new();
    if part.len() < HEAD_BYTES {
        return out;
    }
    for p in 0..=part.len() - HEAD_BYTES {
        let id = u32le(part, p as i64);
        if !ids.set.contains(&id) || seen.contains(&id) {
            continue;
        }
        if u32le(part, p as i64 + 8) != HEAD_WORD {
            continue;
        }
        let size = u32le(part, p as i64 + 4) as usize;
        if size < BOX_UPPER_AT + 24 {
            continue;
        }
        let body = p + HEAD_BYTES;
        let (Some(min), Some(max)) = (triple_at(part, body + BOX_LOWER_AT), triple_at(part, body + BOX_UPPER_AT)) else {
            continue;
        };
        if !(0..3).all(|i| min[i] <= max[i]) {
            continue;
        }
        seen.insert(id);
        out.push(ExtrusionBox { id, min, max });
    }
    out.sort_by_key(|b| b.id);
    out
}

const EXTRUSION_CLASS: &str = "ExtrusionElem";
const START_PARAMETER: f64 = -1001800.0;
const END_PARAMETER: f64 = -1001801.0;

fn handed() -> String {
    rodeo_format::wasm::to_typescript("the element records have a shape the TypeScript reads")
}

fn num_field(j: &J, key: &str) -> Option<f64> {
    match field(j, key) {
        Some(J::Num(n)) => Some(*n),
        _ => None,
    }
}

fn str_field(j: &J, key: &str) -> Option<String> {
    match field(j, key) {
        Some(J::Str(s)) => Some(String::from_utf16_lossy(s)),
        _ => None,
    }
}

/// doubleOf: the double a saved parameter holds, the first with this id whose storage is Double, or None when it is no
/// finite double. An element that is null stops the TypeScript's find with an error, so it is handed over.
fn double_of(params: &[J], parameter_id: f64) -> Result<Option<f64>, String> {
    for q in params {
        if matches!(q, J::Null) {
            return Err(handed());
        }
        let hit = matches!(q, J::Obj(_)) && num_field(q, "parameter_id") == Some(parameter_id) && str_field(q, "storage_type").as_deref() == Some("Double");
        if hit {
            return Ok(match field(q, "value") {
                Some(J::Num(v)) if v.is_finite() => Some(*v),
                _ => None,
            });
        }
    }
    Ok(None)
}

/// rvtFamilyExtrusions after rvt-rs's savedParameters: `json` is the text it returned (the census's JSON, as units).
/// Its elements are read in the order JSON.parse gives them; a shape the TypeScript reads by accident is handed to it.
pub fn family_extrusions(json: &[u16]) -> Result<Value, String> {
    let out = rodeo_format::json::parse(json).ok_or_else(handed)?;
    if matches!(out, J::Null) {
        return Err(handed());
    }
    let elements = field(&out, "elements").cloned();
    let mut extrusions: Vec<(f64, f64, f64)> = Vec::new();
    let (mut classed, mut missing, mut out_of_order, mut loops) = (0.0f64, 0.0f64, 0.0f64, 0.0f64);
    match &elements {
        None | Some(J::Null) => {}
        Some(J::Arr(_)) => return Err(handed()),
        Some(J::Obj(entries)) => {
            for (key, params) in entries {
                let items = match params {
                    J::Arr(items) => items,
                    J::Null => return Err(handed()),
                    _ => continue,
                };
                let Some(first) = items.first() else {
                    continue;
                };
                if matches!(first, J::Null) {
                    return Err(handed());
                }
                if str_field(first, "source_class").as_deref() != Some(EXTRUSION_CLASS) {
                    continue;
                }
                classed += 1.0;
                let id = match field(first, "source_element_id") {
                    None | Some(J::Null) => js::to_number(&String::from_utf16_lossy(key)),
                    Some(J::Num(n)) => *n,
                    Some(_) => return Err(handed()),
                };
                let start = double_of(items, START_PARAMETER)?;
                let end = double_of(items, END_PARAMETER)?;
                let (Some(start), Some(end)) = (start, end) else {
                    missing += 1.0;
                    continue;
                };
                if end < start {
                    out_of_order += 1.0;
                    continue;
                }
                extrusions.push((id, start * MM_PER_FOOT, end * MM_PER_FOOT));
                loops += 1.0;
            }
        }
        Some(_) => {}
    }
    js::sort_by(&mut extrusions, |a, b| a.0 - b.0);
    let list: Vec<Value> = extrusions.iter().map(|&(id, s, e)| Obj::new().set("id", id).set("startMm", s).set("endMm", e).into()).collect();
    Ok(Obj::new()
        .set("extrusions", Value::Arr(list))
        .set("classed", classed)
        .set("missingOffset", missing)
        .set("outOfOrder", out_of_order)
        .set("loopsNotRead", loops)
        .into())
}

/// familyExtrusionBoxes: the first box of each id among `ids` over the family's partitions in their order, as a Map of
/// id to box. The streams are read with codecs' cfb, as the TypeScript's readCompoundFile reads them.
pub fn family_extrusion_boxes(bytes: &[u8], ids: &Ids) -> Result<Value, String> {
    let c = rodeo_codecs::cfb::read_compound_file(bytes).map_err(|_| rodeo_format::wasm::to_typescript("not a compound file"))?;
    let prefix: Vec<u16> = "Partitions/".encode_utf16().collect();
    let mut seen: HashSet<u32> = HashSet::new();
    let mut out: Vec<(Value, Value)> = Vec::new();
    for i in 0..c.len() {
        let units = c.name_units(i);
        if units.len() < prefix.len() || units[..prefix.len()] != prefix[..] {
            continue;
        }
        let raw = c.read_at(i).map_err(|_| rodeo_format::wasm::to_typescript("a partition is unreadable"))?;
        let part = grids::inflate_partition(&raw).bytes;
        for b in extrusion_boxes_of(&part, ids) {
            if seen.insert(b.id) {
                out.push((Value::Num(b.id as f64), b.to_value()));
            }
        }
    }
    Ok(Value::Map(out))
}
