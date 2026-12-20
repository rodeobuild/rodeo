//! The model as read.ts holds it while reading (its ObjectDef, ModelPart, the resources and build items), in Rust.
//! Numbers the file gives stay f64 (NaN and fractions included, as JavaScript's Number gives them); counts are usize.

use crate::geom::ClipMode;
use std::collections::HashMap;

/// A triangle: its three vertex numbers, its resource (pid, when it names one) and its three indices into that
/// resource (p1, p2, p3).
#[derive(Clone, Debug)]
pub struct Tri {
    pub v: [f64; 3],
    pub pid: Option<String>,
    pub p: [f64; 3],
}

/// A component of an object: the object it places, its transform (a row-major 4 × 4) and the model part it is in.
#[derive(Clone, Debug)]
pub struct Component {
    pub object_id: String,
    pub matrix: [f64; 16],
    pub path: Option<String>,
}

/// An object's beam lattice, as read.ts records it: where its triangles start, the object it is represented by,
/// the clipping mode it is clipped by, or why it is drawn whole.
#[derive(Clone, Debug)]
pub struct LatticeInfo {
    pub from: usize,
    pub representation: Option<String>,
    pub clip_mode: Option<ClipMode>,
    pub unclipped: Option<String>,
}

/// An object as the model part states it.
#[derive(Clone, Debug, Default)]
pub struct ObjectDef {
    pub typ: String,
    pub name: Option<String>,
    pub pid: Option<String>,
    pub pindex: f64,
    pub xyz: Vec<f64>,
    pub tris: Vec<Tri>,
    pub components: Vec<Component>,
    pub beams: usize,
    pub balls: usize,
    pub caps: usize,
    pub has_lattice: bool,
    pub beams_cut: usize,
    pub beams_dropped: usize,
    pub balls_dropped: usize,
    pub beams_short: usize,
    pub lattice: Option<LatticeInfo>,
    pub sliced: bool,
}

/// A texture group: the texture2d it is on, and each tex2coord's u and v in order.
#[derive(Clone, Debug)]
pub struct TexGroup {
    pub texid: String,
    pub uvs: Vec<[f64; 2]>,
}

/// A multi-property group: the property resources it mixes and, for each multi element, the index it takes in each.
#[derive(Clone, Debug)]
pub struct MultiGroup {
    pub pids: Vec<String>,
    pub combos: Vec<Vec<f64>>,
}

/// A composite material: the base materials it mixes, and for each composite element the base index with the largest
/// share (`dominant`) and whether more than one share is used (`mixed`).
#[derive(Clone, Debug)]
pub struct Composite {
    pub matid: String,
    pub dominant: Vec<f64>,
    pub mixed: Vec<bool>,
}

/// A colour from a base material or colour group: 0..255 channels and alpha.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Rgba {
    pub r: f64,
    pub g: f64,
    pub b: f64,
    pub a: f64,
}

/// A model part: its objects and its colour and texture resources by id. Objects are kept in a Vec, with an index by
/// id (a Map's later set of an id replaces its value).
#[derive(Clone, Debug, Default)]
pub struct ModelPart {
    pub objects: Vec<ObjectDef>,
    pub object_index: HashMap<String, usize>,
    /// the ids in the Map's order (each once, at its first place)
    pub object_order: Vec<String>,
    pub colours: HashMap<String, Vec<Option<Rgba>>>,
    pub images: HashMap<String, String>,
    pub tex_groups: HashMap<String, TexGroup>,
    pub multi: HashMap<String, MultiGroup>,
    pub composite: HashMap<String, Composite>,
}

/// A build item: the object it places (in the model part named by `path`, else this one), its transform and its
/// label.
#[derive(Clone, Debug)]
pub struct BuildItem {
    pub object_id: String,
    pub matrix: [f64; 16],
    pub path: Option<String>,
    pub label: Option<String>,
}
