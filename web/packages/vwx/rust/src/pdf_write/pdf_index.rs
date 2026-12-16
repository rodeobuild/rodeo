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
//!   attrs         info_of "attrs" (the pen record, doc.attrs_of)  -> Option<Pen>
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

use crate::attrs::Pen;
use crate::fast_map::FxHashMap;
use crate::types::{Affine, DropShadow, FillMapping, LineMarkers, Shape};

use super::write_draw::Clip;

/// One index's strings, each kept once: an object refers to a string by its number here.
#[derive(Default, Debug)]
pub struct Strings {
    list: Vec<String>,
    at: FxHashMap<String, u32>,
}

impl Strings {
    /// The number of `s`, adding it on first sight.
    pub fn intern(&mut self, s: &str) -> u32 {
        if let Some(&k) = self.at.get(s) {
            return k;
        }
        let k = self.list.len() as u32;
        self.list.push(s.to_string());
        self.at.insert(s.to_string(), k);
        k
    }
    /// The string a number stands for (panics on a number this table never gave: a bug in the index's builder).
    pub fn get(&self, k: u32) -> &str {
        &self.list[k as usize]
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
    pub shape: Option<Shape>,
    pub attrs: Option<Pen>,
    pub wireframe: bool,
    pub markers: Option<LineMarkers>,
    pub shadow: Option<DropShadow>,
    pub fill_map: Option<FillMapping>,
    pub pattern_scale: Option<f64>,
    pub plan_lines: Option<Vec<f64>>,
    pub plan_place: Option<Affine>,
    pub clip: Option<Clip>,
    pub in_classes: Option<Vec<f64>>,
    pub hand_over: bool,
}

/// The drawing's objects for the PDF export: one list per layer, in the Value index's order (a layer whose list failed
/// is kept as its error, as the Value index keeps it), with the strings they refer to.
#[derive(Debug, Default)]
pub struct PdfIndex {
    pub strs: Strings,
    pub layers: Vec<Result<Vec<PdfObj>, String>>,
}
