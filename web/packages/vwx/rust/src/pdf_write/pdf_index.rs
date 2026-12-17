//! The PDF export's own object index: the fields gather.rs reads from each object of the drawing, typed, instead of the
//! Value index of model_index.rs (one Value per object, about 1.5 KB each, which made the export's warm-up cost more than
//! TypeScript's whole first export at 200,000 objects). The Value index stays as it is for its other callers (op 1090,
//! layersPage, the formula engine and the edit patch); this one is built beside it, with the same walk and the same rules
//! (model_index.rs's visit_one and info_of), and holds only what the export reads.
//!
//! Field map (gather.rs's reads of an object, and where each comes from in info_of / visit_one):
//!   id            info_of "id" (the record's guid)            -> string table
//!   kind          info_of "kind" (kindOf: shape kind, else "group" / "symbol" / "other") -> string table
//!   parentId      info_of "parentId" (null for a top-level object) -> Option<string table>
//!   classIndex    info_of "classIndex" (class number, as f64)
//!   className     info_of "className" (the class's name, or "")  -> string table
//!   name          info_of "name" (only when the name is not empty) -> Option<string table>
//!   shape         info_of "shape" (shape Value, placed by visit_one's matrix) -> Option<Shape>
//!   attrs         info_of "attrs" (the pen record, doc.attrs_of)  -> Option<Attrs> (write_draw::attrs: None when nullish)
//!   wireframe     info_of "wireframe" (in a solid, or a 3D poly / locus)
//!   markers       info_of "markers" (markers_from, mirrored when the placement flips) -> Option<LineMarkers>
//!   shadow        info_of "shadow" (drop_shadow_from)           -> Option<DropShadow>
//!   fillMap       info_of "fillMap" (fill mapping placed by the matrix) -> Option<FillMapping>
//!   patternScale  visit_one "patternScale" (the matrix's scale, when it is not 1); also rewritten by expand_symbol's
//!                 post-pass (model_index.rs ~732-737) -> Option<f64>
//!   planLines     visit_one "planLines" (a mesh's plan lines, when it shows in plan), and the mesh's plan path
//!                 (model_index.rs ~444-448) -> Option<Vec<f64>>
//!   planPlace     set with planLines in the mesh's plan path (model_index.rs ~447) -> Option<Affine>
//!   clip          visit_one "clip" (the crop it is drawn with); rewritten by the expansion post-pass (~732-733) -> Option<Clip>
//!   inClasses     visit_one "inClasses" (the classes it is in, from the enclosing frames); also set by the dimension and
//!                 expansion paths (model_index.rs ~429, ~455, ~740-743) -> Option<Vec<f64>>
//!   handOver      a marker object the module hands to the TypeScript ({ id, type, handOver: true }, model_index.rs ~573)
//!
//! Not read by gather (left out): type, typeName, layerId, byClass, symbol, insertion, turned, bounds, and the worksheet
//! and dimension fields, which only expansions and the Value index's other callers read.
//!
//! Strings are interned once per index (Strings), so an object holds u32 numbers where the Value held a String.

use rodeo_format::Value;

use crate::attrs::Pen;
use crate::types::{Affine, BBox, DropShadow, FillMapping, LineMarkers, Shape};

use super::gather::{clip_of, class_list, num, str_of};
use super::write_draw::{self, Attrs, Clip};

type R<T> = Result<T, String>;

fn truthy_v(v: &Value) -> bool {
    crate::types::truthy(v)
}

fn nullish(v: &Value) -> bool {
    matches!(v, Value::Undefined | Value::Null)
}

/// A builder's Pen (doc.attrs_of) as the drawing reads it: every key is there, so both opacities are given.
pub(crate) fn pen_attrs(p: &Pen) -> Attrs {
    Attrs {
        pen_fore: p.pen_fore,
        fill_fore: p.fill_fore,
        fill_back: p.fill_back,
        fill_pattern: p.fill_pattern,
        line_style: p.line_style,
        line_weight: p.line_weight,
        pen_opacity: Some(p.pen_opacity),
        fill_opacity: Some(p.fill_opacity),
    }
}

/// One index's strings, each kept once: an object refers to a string by its number here. The strings' bytes are kept in one
/// buffer and found through an open-addressing table of their numbers, so an intern allocates nothing but the buffer's growth
/// (the index interns each object's id, kind, class and parent: two heap strings each before).
#[derive(Default, Debug, Clone)]
pub struct Strings {
    /// every string's bytes, one after another
    text: String,
    /// each string's (start, end) in `text`, by its number
    spans: Vec<(u32, u32)>,
    /// the table: a string's number plus one (0 is an empty slot); its length is a power of two, 0 until the first intern
    slots: Vec<u32>,
}

/// The hash of a string's bytes for the table (eight bytes at a time, multiply-rotate).
fn hash_bytes(s: &[u8]) -> u64 {
    const K: u64 = 0x517c_c1b7_2722_0a95;
    let mut h: u64 = s.len() as u64;
    let mut chunks = s.chunks_exact(8);
    for c in &mut chunks {
        let w = u64::from_le_bytes([c[0], c[1], c[2], c[3], c[4], c[5], c[6], c[7]]);
        h = (h.rotate_left(5) ^ w).wrapping_mul(K);
    }
    for &b in chunks.remainder() {
        h = (h.rotate_left(5) ^ b as u64).wrapping_mul(K);
    }
    h ^ (h >> 29)
}

impl Strings {
    fn span(&self, k: u32) -> &str {
        let (a, b) = self.spans[k as usize];
        &self.text[a as usize..b as usize]
    }

    /// The number of `s` if it is in the table (a string no object refers to is not).
    pub fn lookup(&self, s: &str) -> Option<u32> {
        if self.slots.is_empty() {
            return None;
        }
        let mask = self.slots.len() - 1;
        let mut i = hash_bytes(s.as_bytes()) as usize & mask;
        loop {
            match self.slots[i] {
                0 => return None,
                v if self.span(v - 1) == s => return Some(v - 1),
                _ => i = (i + 1) & mask,
            }
        }
    }

    /// The number of `s`, adding it on first sight.
    pub fn intern(&mut self, s: &str) -> u32 {
        if let Some(k) = self.lookup(s) {
            return k;
        }
        let k = self.spans.len() as u32;
        let start = self.text.len() as u32;
        self.text.push_str(s);
        self.spans.push((start, self.text.len() as u32));
        if self.spans.len() * 2 > self.slots.len() {
            self.grow();
        } else {
            self.place(k);
        }
        k
    }

    /// The table again, four times the strings long, with every string in it.
    fn grow(&mut self) {
        let len = (self.spans.len() * 4).next_power_of_two().max(16);
        self.slots = vec![0; len];
        for k in 0..self.spans.len() as u32 {
            self.place(k);
        }
    }

    /// Puts string `k` in its first free slot from its hash.
    fn place(&mut self, k: u32) {
        let mask = self.slots.len() - 1;
        let mut i = hash_bytes(self.span(k).as_bytes()) as usize & mask;
        while self.slots[i] != 0 {
            i = (i + 1) & mask;
        }
        self.slots[i] = k + 1;
    }

    /// The string a number stands for (panics on a number this table never gave: a bug in the index's builder).
    pub fn get(&self, k: u32) -> &str {
        self.span(k)
    }
}

/// An object's `bounds` key as the Value index has it: unset when the key is absent or null, a box when it is an object,
/// and Other for any other value (which the layer box skips).
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub enum Bounds {
    #[default]
    Unset,
    Known(BBox),
    Other,
}

impl Bounds {
    pub fn of(v: &Value) -> Bounds {
        match v {
            Value::Undefined | Value::Null => Bounds::Unset,
            Value::Obj(_) => Bounds::Known(BBox::from_value(v)),
            _ => Bounds::Other,
        }
    }
}

/// One object of the drawing as the PDF export reads it (see the field map above).
#[derive(Debug, Clone)]
pub struct PdfObj {
    pub id: u32,
    pub kind: u32,
    pub parent: Option<u32>,
    pub class_index: f64,
    pub class_name: u32,
    pub name: Option<u32>,
    pub shape: Option<Box<Shape>>,
    pub attrs: Option<Attrs>,
    pub wireframe: bool,
    pub markers: Option<Box<LineMarkers>>,
    pub shadow: Option<DropShadow>,
    pub fill_map: Option<Box<FillMapping>>,
    pub pattern_scale: Option<f64>,
    pub plan_lines: Option<Vec<f64>>,
    pub plan_place: Option<Box<Affine>>,
    pub clip: Option<Clip>,
    pub in_classes: Option<Vec<f64>>,
    pub hand_over: bool,
    pub bounds: Bounds,
}

/// The drawing's objects for the PDF export: one list per layer, in the Value index's order (a layer whose list failed
/// is kept as its error, as the Value index keeps it), with the strings they refer to.
#[derive(Debug, Default, Clone)]
pub struct PdfIndex {
    pub strs: Strings,
    pub layers: Vec<Result<Vec<PdfObj>, String>>,
}

impl PdfObj {
    /// The fields of one object of the Value index, read as gather.rs reads them (the same tests: a field that is nullish
    /// is absent, a shape or markers that are not truthy are absent). A hand-over marker is read too, with its flag set.
    pub fn from_value(v: &Value, strs: &mut Strings) -> R<PdfObj> {
        let id = strs.intern(str_of(v.get("id")).unwrap_or(""));
        let kind = strs.intern(str_of(v.get("kind")).unwrap_or(""));
        let parent = str_of(v.get("parentId")).map(|p| strs.intern(p));
        let class_name = strs.intern(str_of(v.get("className")).unwrap_or(""));
        let name = str_of(v.get("name")).filter(|s| !s.is_empty()).map(|s| strs.intern(s));
        let shape = if truthy_v(v.get("shape")) { Some(Box::new(Shape::from_value(v.get("shape")))) } else { None };
        let attrs = write_draw::attrs(v.get("attrs"));
        let markers = if truthy_v(v.get("markers")) { Some(Box::new(LineMarkers::from_value(v.get("markers")))) } else { None };
        let shadow = if nullish(v.get("shadow")) { None } else { Some(DropShadow::from_value(v.get("shadow"))) };
        let fill_map = if truthy_v(v.get("fillMap")) { Some(Box::new(FillMapping::from_value(v.get("fillMap")))) } else { None };
        let pattern_scale = if nullish(v.get("patternScale")) { None } else { Some(num(v.get("patternScale"))) };
        let plan_lines = v.get("planLines").nums();
        let plan_place = if nullish(v.get("planPlace")) { None } else { Some(Box::new(Affine::from_value(v.get("planPlace")))) };
        let clip = clip_of(v.get("clip"))?;
        Ok(PdfObj {
            id,
            kind,
            parent,
            class_index: num(v.get("classIndex")),
            class_name,
            name,
            shape,
            attrs,
            wireframe: truthy_v(v.get("wireframe")),
            markers,
            shadow,
            fill_map,
            pattern_scale,
            plan_lines,
            plan_place,
            clip,
            in_classes: class_list(v.get("inClasses")),
            hand_over: truthy_v(v.get("handOver")),
            bounds: Bounds::of(v.get("bounds")),
        })
    }
}

