//! A drawing's entities as flat arrays, the wire form of operation 7 (parseDxf's flat answer): not an object per entity,
//! style and point, but one typed array per field, with every point in one Float64Array (x, y, x, y, ...). The TypeScript
//! side (src/dxfFlat.ts) makes the same DxfEntity objects from them, in the same key order, as walk.rs's entity_value
//! and shape_value do, so the entities are read.ts's to the bit.
//!
//! An entity the flat form cannot give exactly (a shape with z, a picture, a stroke set, an ellipse, a text with a font,
//! a style with a line type, a gradient or a material, XDATA, an attribute) is sent whole, as entity_value makes it, in
//! `extras`, and the TypeScript takes it there by position (its shape is EXTRA). That keeps every kind of entity exact;
//! the common ones (points, lines, polylines, arcs, texts, fills in plain colours) are the flat ones.

use crate::text::Placed;
use crate::walk::entity_value;
use crate::xclip::DxfShape;
use rodeo_format::{Key, Obj, Value};
use std::collections::HashMap;

/// The `shapes` code of an entity sent whole in `extras`.
pub const EXTRA: u8 = 255;

/// Per entity `flags` (u8): bit 0 style.index present, bit 1 style.opacity present, bit 2 a handle present (in `handles`),
/// bit 3 a polyline closed, bit 4 style.weight a number (else null).
const F_INDEX: u8 = 1;
const F_OPACITY: u8 = 2;
const F_HANDLE: u8 = 4;
const F_CLOSED: u8 = 8;
const F_WEIGHT: u8 = 16;
/// A text with a font (in `fonts`), a width factor (a number after its six in `nums`), an oblique (likewise).
const F_FONT: u8 = 32;
const F_WIDTH: u8 = 64;
const F_OBLIQUE: u8 = 128;

/// A style the flat form takes: color, weight (or null), lineType null, then index and opacity when they are set, in
/// walk.rs's order and no other key.
struct PlainStyle {
    color: f64,
    weight: Option<f64>,
    index: Option<f64>,
    opacity: Option<f64>,
    /// A hatch's gradient (walk.rs's `gradient` key, last), sent in `gradients` at its entity's index.
    gradient: Option<Value>,
}

fn plain_style(style: &Value) -> Option<PlainStyle> {
    let Value::Obj(kv) = style else { return None };
    let mut it = kv.iter();
    let (k, color) = it.next()?;
    if k.as_str() != "color" {
        return None;
    }
    let Value::Num(color) = color else { return None };
    let (k, weight) = it.next()?;
    if k.as_str() != "weight" {
        return None;
    }
    let weight = match weight {
        Value::Num(w) => Some(*w),
        Value::Null => None,
        _ => return None,
    };
    let (k, line_type) = it.next()?;
    if k.as_str() != "lineType" || !matches!(line_type, Value::Null) {
        return None;
    }
    let mut index = None;
    let mut opacity = None;
    let mut rest = it.next();
    if let Some((k, Value::Num(n))) = rest {
        if k.as_str() == "index" {
            index = Some(*n);
            rest = it.next();
        }
    }
    if let Some((k, Value::Num(n))) = rest {
        if k.as_str() == "opacity" {
            opacity = Some(*n);
            rest = it.next();
        }
    }
    let mut gradient = None;
    if let Some((k, v)) = rest {
        if k.as_str() == "gradient" {
            gradient = Some(v.clone());
            rest = it.next();
        }
    }
    if rest.is_some() {
        return None;
    }
    Some(PlainStyle { color: *color, weight, index, opacity, gradient })
}

/// The flat code of a shape (0 point, 1 line, 2 polyline, 3 arc, 4 text, 5 fill), or None for a shape the flat form
/// does not give (z, radiusY, a picture or strokes, a font or width or oblique).
fn shape_code(s: &DxfShape) -> Option<u8> {
    match s {
        DxfShape::Point { z: None, .. } => Some(0),
        DxfShape::Line { z: None, .. } => Some(1),
        DxfShape::Polyline { z: None, .. } => Some(2),
        DxfShape::Arc { radius_y: None, .. } => Some(3),
        DxfShape::Text { .. } => Some(4),
        DxfShape::Fill { .. } => Some(5),
        DxfShape::Strokes { .. } => Some(6),
        _ => None,
    }
}

/// A hasher for the short type and layer names (FxHash's mix): SipHash costs more than the lookups it serves.
#[derive(Default)]
pub(crate) struct NameHasher(u64);

impl std::hash::Hasher for NameHasher {
    fn write(&mut self, bytes: &[u8]) {
        for &b in bytes {
            self.0 = (self.0.rotate_left(5) ^ b as u64).wrapping_mul(0x51_7c_c1_b7_27_22_0a_95);
        }
    }
    fn finish(&self) -> u64 {
        self.0
    }
}

/// The distinct names of one field, each given the position it was first seen at (its index in `list`). `last` is the
/// position of the name most recently asked for: entities of one type or layer come in runs, so most asks are a compare.
#[derive(Default)]
struct Names {
    list: Vec<String>,
    at: HashMap<String, u32, std::hash::BuildHasherDefault<NameHasher>>,
    last: usize,
}

impl Names {
    fn index(&mut self, name: &str) -> u32 {
        if let Some(s) = self.list.get(self.last) {
            if s == name {
                return self.last as u32;
            }
        }
        let i = match self.at.get(name) {
            Some(&i) => i,
            None => {
                let i = self.list.len() as u32;
                self.list.push(name.to_string());
                self.at.insert(name.to_string(), i);
                i
            }
        };
        self.last = i as usize;
        i
    }
}

/// The entities as flat arrays (see the module note), with every entity the flat form does not give sent whole:
/// - count: the number of entities;
/// - types: each distinct DxfEntity type in the order first seen; typeIdx: an index into it per entity (u32);
/// - shapes: per entity its shape's code (u8, see shape_code; EXTRA for one sent whole in extras);
/// - layers: each distinct layer name in the order first seen; layerIdx: an index into it per entity (u32);
/// - flags: per entity the F_* bits above (u8);
/// - color, index, weight, opacity: per entity (f64; 0 where absent, see flags);
/// - counts: per entity, a polyline's point count or a fill's ring count (u32; 0 for the other shapes);
/// - ringSizes: each fill ring's point count, in order (u32);
/// - xy: every polyline and fill point's x, y, in order (f64);
/// - nums: a point's at x, y; a line's a x, a y, b x, b y; an arc's centre x, y, radius, startAngle, sweepAngle; a text's
///   at x, y, height, rotation, hAlign, vAlign; in order (f64);
/// - texts: each text's string, in order; handles: each entity's handle that has one (F_HANDLE), in order;
/// - extras: each entity sent whole (entity_value), in order.
pub fn entities_flat(ents: Vec<Placed<Value>>) -> Value {
    let n = ents.len();
    let mut types = Names::default();
    let mut layers = Names::default();
    let mut type_idx: Vec<u32> = Vec::with_capacity(n);
    let mut shape_codes: Vec<u8> = Vec::with_capacity(n);
    let mut layer_idx: Vec<u32> = Vec::with_capacity(n);
    let mut flags: Vec<u8> = Vec::with_capacity(n);
    let mut color: Vec<f64> = Vec::with_capacity(n);
    let mut index: Vec<f64> = Vec::with_capacity(n);
    let mut weight: Vec<f64> = Vec::with_capacity(n);
    let mut opacity: Vec<f64> = Vec::with_capacity(n);
    let mut counts: Vec<u32> = Vec::with_capacity(n);
    let mut ring_sizes: Vec<u32> = Vec::new();
    let mut xy: Vec<f64> = Vec::new();
    let mut nums: Vec<f64> = Vec::new();
    let mut texts: Vec<Value> = Vec::new();
    let mut fonts: Vec<Value> = Vec::new();
    let mut handles: Vec<Value> = Vec::new();
    let mut extras: Vec<Value> = Vec::new();
    let mut gradient_at: Vec<u32> = Vec::new();
    let mut gradients: Vec<Value> = Vec::new();

    for (i, p) in ents.into_iter().enumerate() {
        let style = plain_style(&p.style);
        let code = shape_code(&p.shape);
        let plain = match (&style, code) {
            (Some(_), Some(_)) => p.attribute.is_none() && p.ids.xdata.is_none(),
            _ => false,
        };
        if !plain {
            // sent whole: zero in every per-entity array, so each stays as long as the entities
            shape_codes.push(EXTRA);
            type_idx.push(0);
            layer_idx.push(0);
            flags.push(0);
            color.push(0.0);
            index.push(0.0);
            weight.push(0.0);
            opacity.push(0.0);
            counts.push(0);
            extras.push(entity_value(p));
            continue;
        }
        let style = style.expect("plain style");
        if let Some(g) = &style.gradient {
            gradient_at.push(i as u32);
            gradients.push(g.clone());
        }
        let code = code.expect("flat shape");

        type_idx.push(types.index(&p.kind));
        layer_idx.push(layers.index(&p.layer));

        // the plain entity's own handle and shape are moved out, not cloned
        let Placed { shape, mut ids, .. } = p;
        let mut f = 0u8;
        if style.index.is_some() {
            f |= F_INDEX;
        }
        if style.opacity.is_some() {
            f |= F_OPACITY;
        }
        if style.weight.is_some() {
            f |= F_WEIGHT;
        }
        color.push(style.color);
        index.push(style.index.unwrap_or(0.0));
        weight.push(style.weight.unwrap_or(0.0));
        opacity.push(style.opacity.unwrap_or(0.0));
        if let Some(h) = ids.handle.take() {
            f |= F_HANDLE;
            handles.push(Value::Str(h));
        }

        let mut shape = shape;
        if let DxfShape::Text { text, .. } = &mut shape {
            texts.push(Value::Str(std::mem::take(text)));
        }
        shape_codes.push(code);
        match &shape {
            DxfShape::Point { at, .. } => {
                counts.push(0);
                nums.extend_from_slice(&[at.x, at.y]);
            }
            DxfShape::Line { a, b, .. } => {
                counts.push(0);
                nums.extend_from_slice(&[a.x, a.y, b.x, b.y]);
            }
            DxfShape::Polyline { points, closed, .. } => {
                if *closed {
                    f |= F_CLOSED;
                }
                counts.push(points.len() as u32);
                for q in points {
                    xy.push(q.x);
                    xy.push(q.y);
                }
            }
            DxfShape::Arc { center, radius, start_angle, sweep_angle, .. } => {
                counts.push(0);
                nums.extend_from_slice(&[center.x, center.y, *radius, *start_angle, *sweep_angle]);
            }
            DxfShape::Text { at, height, rotation, h_align, v_align, font, width_factor, oblique, .. } => {
                counts.push(0);
                nums.extend_from_slice(&[at.x, at.y, *height, *rotation, *h_align, *v_align]);
                if let Some(font) = font {
                    f |= F_FONT;
                    fonts.push(Value::Str(font.clone()));
                }
                if let Some(w) = width_factor {
                    f |= F_WIDTH;
                    nums.push(*w);
                }
                if let Some(o) = oblique {
                    f |= F_OBLIQUE;
                    nums.push(*o);
                }
            }
            DxfShape::Strokes { segments } => {
                counts.push(segments.len() as u32);
                for s in segments {
                    xy.extend_from_slice(&[s[0].x, s[0].y, s[1].x, s[1].y]);
                }
            }
            DxfShape::Fill { rings } => {
                counts.push(rings.len() as u32);
                for r in rings {
                    ring_sizes.push(r.len() as u32);
                    for q in r {
                        xy.push(q.x);
                        xy.push(q.y);
                    }
                }
            }
            _ => unreachable!("shape_code gives a code only for the flat shapes"),
        }
        flags.push(f);
    }

    // The keys are distinct and in this order, so the object is built as its pairs (no key search per put).
    Obj(vec![
        (Key::Static("count"), n.into()),
        (Key::Static("types"), Value::Arr(types.list.into_iter().map(Value::Str).collect())),
        (Key::Static("typeIdx"), Value::U32s(type_idx)),
        (Key::Static("shapes"), Value::Bytes(shape_codes)),
        (Key::Static("layers"), Value::Arr(layers.list.into_iter().map(Value::Str).collect())),
        (Key::Static("layerIdx"), Value::U32s(layer_idx)),
        (Key::Static("flags"), Value::Bytes(flags)),
        (Key::Static("color"), Value::F64s(color)),
        (Key::Static("index"), Value::F64s(index)),
        (Key::Static("weight"), Value::F64s(weight)),
        (Key::Static("opacity"), Value::F64s(opacity)),
        (Key::Static("counts"), Value::U32s(counts)),
        (Key::Static("ringSizes"), Value::U32s(ring_sizes)),
        (Key::Static("xy"), Value::F64s(xy)),
        (Key::Static("nums"), Value::F64s(nums)),
        (Key::Static("texts"), Value::Arr(texts)),
        (Key::Static("fonts"), Value::Arr(fonts)),
        (Key::Static("handles"), Value::Arr(handles)),
        (Key::Static("extras"), Value::Arr(extras)),
        (Key::Static("gradientAt"), Value::U32s(gradient_at)),
        (Key::Static("gradients"), Value::Arr(gradients)),
    ])
    .into()
}
