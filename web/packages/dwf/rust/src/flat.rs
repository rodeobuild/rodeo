//! A page's entities as flat arrays, the wire form that dwf's readers send: not an object per entity, style, shape and
//! point, but one typed array per field, with the points of every shape in one Float64Array (x, y, x, y, ...). The
//! TypeScript side (src/dwfFlat.ts) makes the same DxfEntity objects from them, in the same key order, as read.ts does.
//! Writing the answer this way costs Rust a few copies of numbers instead of a Value tree of a million small objects.

use crate::model::{Ent, Shape};
use rodeo_format::{Obj, Value};
use std::collections::HashMap;

/// The flat form of `ents`:
/// - count: the number of entities;
/// - types: each distinct DxfEntity type (its `type`), in the order first seen; typeIdx: an index into it per entity (u8);
/// - shapes: per entity its shape's kind (0 polyline, 1 fill, 2 arc, 3 text), u8;
/// - layers: each distinct layer name in the order first seen; layerIdx: an index into it per entity (u32);
/// - flags: per entity bit 0 style.index present, bit 1 style.weight present (else null), bit 2 style.opacity present,
///   bit 3 a polyline closed (u8);
/// - color, index, weight, opacity: per entity (f64; 0 where absent, see flags);
/// - counts: per entity, a polyline's point count or a fill's ring count (u32; 0 for the other shapes);
/// - ringSizes: each fill ring's point count, in order (u32);
/// - xy: every polyline and fill point's x, y, in order (f64);
/// - nums: an arc's centre x, y, radius, startAngle, sweepAngle, or a text's at x, y, height, rotation, hAlign, vAlign,
///   in order (f64);
/// - texts: each text's string, in order.
pub fn entities_flat(ents: &[Ent]) -> Value {
    let n = ents.len();
    let mut types: Vec<&str> = Vec::new();
    let mut type_pos: HashMap<&str, u8> = HashMap::new();
    let mut layers: Vec<&str> = Vec::new();
    let mut layer_pos: HashMap<&str, u32> = HashMap::new();
    let mut type_idx = Vec::with_capacity(n);
    let mut shape_kind = Vec::with_capacity(n);
    let mut layer_idx: Vec<u32> = Vec::with_capacity(n);
    let mut flags = Vec::with_capacity(n);
    let mut color = Vec::with_capacity(n);
    let mut index = Vec::with_capacity(n);
    let mut weight = Vec::with_capacity(n);
    let mut opacity = Vec::with_capacity(n);
    let mut counts: Vec<u32> = Vec::with_capacity(n);
    let mut ring_sizes: Vec<u32> = Vec::new();
    let mut xy: Vec<f64> = Vec::new();
    let mut nums: Vec<f64> = Vec::new();
    let mut texts: Vec<Value> = Vec::new();

    for e in ents {
        let t = match type_pos.get(e.kind) {
            Some(&t) => t,
            None => {
                let t = types.len() as u8;
                types.push(e.kind);
                type_pos.insert(e.kind, t);
                t
            }
        };
        type_idx.push(t);
        let l = match layer_pos.get(e.layer.as_str()) {
            Some(&l) => l,
            None => {
                let l = layers.len() as u32;
                layers.push(e.layer.as_str());
                layer_pos.insert(e.layer.as_str(), l);
                l
            }
        };
        layer_idx.push(l);
        let s = &e.style;
        let mut f = 0u8;
        if s.index.is_some() {
            f |= 1;
        }
        if s.weight.is_some() {
            f |= 2;
        }
        if s.opacity.is_some() {
            f |= 4;
        }
        color.push(s.color);
        index.push(s.index.unwrap_or(0.0));
        weight.push(s.weight.unwrap_or(0.0));
        opacity.push(s.opacity.unwrap_or(0.0));
        match &e.shape {
            Shape::Polyline { points, closed } => {
                if *closed {
                    f |= 8;
                }
                shape_kind.push(0u8);
                counts.push(points.len() as u32);
                for p in points {
                    xy.push(p.x);
                    xy.push(p.y);
                }
            }
            Shape::Fill { rings } => {
                shape_kind.push(1u8);
                counts.push(rings.len() as u32);
                for r in rings {
                    ring_sizes.push(r.len() as u32);
                    for p in r {
                        xy.push(p.x);
                        xy.push(p.y);
                    }
                }
            }
            Shape::Arc { center, radius, start_angle, sweep_angle } => {
                shape_kind.push(2u8);
                counts.push(0);
                nums.extend_from_slice(&[center.x, center.y, *radius, *start_angle, *sweep_angle]);
            }
            Shape::Text { at, text, height, rotation, h_align, v_align } => {
                shape_kind.push(3u8);
                counts.push(0);
                nums.extend_from_slice(&[at.x, at.y, *height, *rotation, *h_align, *v_align]);
                texts.push(Value::Str(text.clone()));
            }
        }
        flags.push(f);
    }

    Obj::new()
        .set("count", n)
        .set("types", Value::Arr(types.iter().map(|t| Value::Str((*t).to_string())).collect()))
        .set("typeIdx", Value::Bytes(type_idx))
        .set("shapes", Value::Bytes(shape_kind))
        .set("layers", Value::Arr(layers.iter().map(|l| Value::Str((*l).to_string())).collect()))
        .set("layerIdx", Value::U32s(layer_idx))
        .set("flags", Value::Bytes(flags))
        .set("color", Value::F64s(color))
        .set("index", Value::F64s(index))
        .set("weight", Value::F64s(weight))
        .set("opacity", Value::F64s(opacity))
        .set("counts", Value::U32s(counts))
        .set("ringSizes", Value::U32s(ring_sizes))
        .set("xy", Value::F64s(xy))
        .set("nums", Value::F64s(nums))
        .set("texts", Value::Arr(texts))
        .into()
}
