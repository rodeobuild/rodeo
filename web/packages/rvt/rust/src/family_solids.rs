//! rvtFamilySolids.ts in Rust: the bounding box of each extrusion record in one inflated family partition (the 2020 framing:
//! a 12-byte head of ElementId, body size and the word 0x4f8, then the body's two corners in feet). The census side of a
//! family (rvtFamilyExtrusions) reads rvt-rs's JSON and stays in TypeScript.

use crate::bytes::{f64le, u32le};
use crate::ids::Ids;
use rodeo_format::{Obj, Value};
use std::collections::HashSet;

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
