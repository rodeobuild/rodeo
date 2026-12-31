//! model3d.ts's walk and build of the 3D model from a held drawing (slice 9f of the vwx port), step for step: walk,
//! walkChildren, walkLayer's path without `kept` (buildModel3d walks each layer with walk), emit, fillColour, mappingBox,
//! objectTriangles, subtractionGeometry, operandTriangles, hasComponentSolids and selectionHidden3d. The TypeScript
//! context's fields are the walk's own (`St`), the texture context is textures' Ctx (model3d_textures.rs), and the
//! records are the held drawing's Tree, read through a forest of SRec nodes built once per call (each record is one
//! node, its children the records it holds; the ancestors of a record are its holders' nodes, by the tree).
//!
//! Not ported: the tree branches (buildModelTree's pieces, symbols kept as placements), the kept path (walkLayer with
//! `kept`) and the `ctx.outside`/`ctx.placed` bookkeeping only the kept path reads. A body whose Parasolid section (XT)
//! the edges do not cover is handed to the TypeScript (its decode is a background job, parasolid.ts).
//!
//! Operations (lib.rs sends 940 to 999 to model3d_build, which sends them here):
//!   940  buildModel3d(id, csgMax, steps)      -> Mesh3D[] (keys in the TypeScript's order; typed arrays for the numbers)
//!   941  buildKept(id, csgMax, steps, answers) -> {index: u32[], outside: u8[], meshCount: u32[], placedCount: u32[]
//!        (0xffffffff: none), placed: f64[] (def, count pairs of the children in order), meshes: Mesh3D[] (all, in build
//!        order), placements, queued}: the build as walkLayer walks it, child by child (the children it skips are left out);
//!        its bytes written by AnswerWriter and sent as they are (format's `wasm::encoded`), decoded by JavaScript in place
//!   942  the walk of 941 alone, its answer left out: [objects, meshes, queued] (numbers; the timings split 941 with it)
//!   943  the held Doc and placements alone (no walk): the record count (slice 9l4's memory probe)
//!   944  the walk as 942, and the bytes it holds (slice 9l5's live-bytes probe; live_probe)
//!   945  the walk as 941, the answer encoded, and the bytes it holds (slice 9l5's probe)
//!   962  fillColour(id)                       -> string[]: fillColour(attrsOf(r)) for every record, in record order
//!   963  mappingBox(id, r)                    -> {min, max} | null
//!   964  objectTriangles(id, r)               -> {owner, triangles}[]
//!   965  walkObject(id, layer, r)             -> Mesh3D[]: the walk of one object of a layer, as buildModel3d walks it
//!   966  emitOne(id, owner, geo, matrix)      -> Mesh3D[]: emit of one geometry, with `owner` as the record it belongs to
//! csgMax is the triangle limit of the booleans (csgLimit()) and steps the turn steps (currentTurnSteps()): the module
//! has no state of its own for either, so the caller passes the values the TypeScript would read.

use std::cell::OnceCell;
use std::collections::HashMap;
use std::rc::Rc;

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

use crate::attrs::Pen;
use crate::dview;
use crate::held_doc::with_records;
use crate::model3d_body::{self as body, Child, FaceTexture, MeshFace};
use crate::model3d_build::{for_repeat, opacity_of, placements_of, Geo, REPEAT_BUDGET, REPEAT_FLOOR};
use crate::model3d_solids::{self as solids, Forest, SRec};
use crate::model3d_textures::{self as tex, BoxOf, Ctx as TCtx, Res};
use crate::model_doc::Doc;
use crate::model_layers::layer_kind_at;
use crate::model_resources::{walk_resources, Fill, Shade, Texture, WalkRes};
use crate::model_tree::{object_children, Links, Tree};
use crate::nurbs_mesh::{is_bare_surface, surface_faces};

type R<T> = Result<T, String>;
type Xf = [f64; 12];

const IDENTITY: Xf = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0];
const DEFAULT_COLOR: &str = "#d8d4cc";
const SITE_MODEL: &str = "DTM6";
/// the plug-in of two crossing pictures of a plant or person
const IMAGE_PROP: &str = "Image Prop";
const MAX_SYMBOL_DEPTH: f64 = 12.0;
/// how deep the walk nests before the TypeScript takes the drawing (its own recursion is far deeper)
const NEST_LIMIT: usize = 256;
/// The placedCount of a child that places nothing (op 941's answer: null in the TypeScript's object)
const NO_PLACED: u32 = u32::MAX;

// record types (model3d.ts)
const BODY: f64 = 114.0;
const SLAB: f64 = 71.0;
const SYMBOL_INSTANCE: f64 = 15.0;
const SYMBOL_DEFINITION: f64 = 16.0;
const POLY3D: f64 = 25.0;
const LOCUS3D: f64 = 9.0;
const MESH: f64 = 40.0;
const MESH_FACE: f64 = 41.0;
const GROUP: f64 = 11.0;
const PLUGIN: f64 = 86.0;
const WALL: f64 = 68.0;
const SOLID_ADDITION: f64 = 84.0;
const AUX: f64 = 76.0;
const EXTRUDE: f64 = 24.0;
const SWEEP: f64 = 34.0;
const MULTI_EXTRUDE: f64 = 38.0;
const SOLID_KIND: usize = 0x17d;
const SOLID_SUBTRACT: u8 = 3;
const OWNER_MATRIX: usize = 0xcc;
const OWNER_OFFSET: usize = 0x114;
const CLASS_INDEX_AT: usize = 0x20;
/// Rec.nameIndex
const NAME_INDEX_AT: usize = 0x1a;
const SYMBOL_INDEX_AT: usize = 0x8e;
pub(crate) const NOT_GEOMETRY: [f64; 10] = [0.0, 48.0, 76.0, 91.0, 93.0, 101.0, 119.0, 121.0, 124.0, 125.0];
pub(crate) const PLAN_ONLY: [f64; 2] = [63.0, 122.0];
const MATRIX_OWNERS: [f64; 4] = [24.0, 34.0, 38.0, 84.0];
const BODY_IN_PARENT: [f64; 3] = [38.0, 84.0, 71.0];
const SHOWS_3D: [f64; 9] = [24.0, 25.0, 34.0, 38.0, 40.0, 83.0, 84.0, 114.0, 15.0];

/// The crease angle's cosine the booleans take (csg.ts: Math.cos of 20 degrees in radians).
fn crease_cos() -> f64 {
    js::cos((20.0 * std::f64::consts::PI) / 180.0)
}

/// A map key for a number (an integral name index or texture), None where no resource can have it.
fn key_of(t: f64) -> Option<u32> {
    if t.fract() == 0.0 && (0.0..=u32::MAX as f64).contains(&t) {
        Some(t as u32)
    } else {
        None
    }
}

/// A symbol instance as Mesh3D.instance gives it.
#[derive(Clone)]
pub struct Inst {
    pub(crate) id: String,
    pub(crate) symbol: f64,
    pub(crate) matrix: Xf,
}

/// A Mesh3D as buildModel3d gives it.
pub struct Mesh {
    pub(crate) object_id: String,
    pub(crate) layer_id: String,
    class_index: f64,
    pub(crate) triangles: Vec<f32>,
    edges: Vec<f32>,
    pub(crate) color: String,
    pub(crate) opacity: f64,
    texture: f64,
    texture_part: Option<f64>,
    pub(crate) part_id: Option<String>,
    insert_id: Option<String>,
    pub(crate) instance: Option<Inst>,
    uvs: Option<Vec<f32>>,
    clamp: Option<Value>,
    recessed: bool,
}

impl Mesh {
    /// The object in the TypeScript's key order (objectId, layerId, classIndex, triangles, edges, color, opacity, texture,
    /// then the optional keys emit spreads in the same order).
    fn into_value(self) -> Value {
        let mut o = Obj::new()
            .set("objectId", Value::Str(self.object_id))
            .set("layerId", Value::Str(self.layer_id))
            .set("classIndex", self.class_index)
            .set("triangles", Value::F32s(self.triangles))
            .set("edges", Value::F32s(self.edges))
            .set("color", Value::Str(self.color))
            .set("opacity", self.opacity)
            .set("texture", self.texture);
        o = o.set_opt("texturePart", self.texture_part);
        o = o.set_opt("partId", self.part_id.map(Value::Str));
        o = o.set_opt("insertId", self.insert_id.map(Value::Str));
        o = o.set_opt("instance", self.instance.map(inst_value));
        o = o.set_opt("uvs", self.uvs.map(Value::F32s));
        o = o.set_opt("textureClamp", self.clamp);
        if self.recessed {
            o = o.set("recessed", true);
        }
        o.into()
    }
}

impl Mesh {
    /// Slice 9l5's probe: the heap bytes the mesh holds (its f32 lists and strings, by capacity).
    fn live_bytes(&self) -> usize {
        self.triangles.capacity() * 4
            + self.edges.capacity() * 4
            + self.uvs.as_ref().map_or(0, |u| u.capacity() * 4)
            + self.object_id.capacity()
            + self.layer_id.capacity()
            + self.color.capacity()
            + self.part_id.as_ref().map_or(0, |s| s.capacity())
            + self.insert_id.as_ref().map_or(0, |s| s.capacity())
    }

    /// Slice 9l5's probe: the f32 payload the answer carries for the mesh (its triangles, edges and uvs, by length).
    fn payload_bytes(&self) -> usize {
        (self.triangles.len() + self.edges.len() + self.uvs.as_ref().map_or(0, |u| u.len())) * 4
    }
}

/// Slice 9l5's probe: the heap bytes the walk's kept objects hold (their meshes, placed lists and the list itself).
fn objects_live_bytes(objects: &[KeptObj]) -> usize {
    objects.len() * std::mem::size_of::<KeptObj>()
        + objects
            .iter()
            .map(|o| {
                o.meshes.capacity() * std::mem::size_of::<Mesh>()
                    + o.meshes.iter().map(Mesh::live_bytes).sum::<usize>()
                    + o.placed.as_ref().map_or(0, |p| p.capacity() * std::mem::size_of::<(usize, f64)>())
            })
            .sum::<usize>()
}

/// Slice 9l5's probe: the heap bytes of a walk Geo (its f64 lists and uvs, by capacity).
fn build_geo_bytes(g: &Geo) -> usize {
    g.triangles.capacity() * 8 + g.edges.capacity() * 8 + g.uvs.as_ref().map_or(0, |u| u.capacity() * 8)
}

impl WalkMemo {
    /// Slice 9l5's probe: the bytes the walk's memos hold after a build (the solids' four caches, bodies, repeats, shows).
    pub fn live_bytes(&self) -> usize {
        self.solids.live_bytes()
            + crate::model3d_solids::map_bytes(&self.bodies, |b| b.g.as_ref().map_or(0, build_geo_bytes))
            + crate::model3d_solids::map_bytes(&self.repeats, |inner| {
                crate::model3d_solids::map_bytes(inner, |v| {
                    v.capacity() * std::mem::size_of::<(Geo, Geo)>() + v.iter().map(|(a, b)| build_geo_bytes(a) + build_geo_bytes(b)).sum::<usize>()
                })
            })
            + crate::model3d_solids::map_bytes(&self.shows, |_| 0)
    }
}

fn inst_value(i: Inst) -> Value {
    Obj::new().set("id", Value::Str(i.id)).set("symbol", i.symbol).set("matrix", Value::Nums(i.matrix.to_vec())).into()
}

fn clamp_obj(c: (bool, bool)) -> Value {
    Obj::new().set("u", c.0).set("v", c.1).into()
}

/// fillColour(ctx, a): the colour untextured faces show (model3d.ts, Colours above).
fn fill_colour(doc: &Doc, fills: &HashMap<u32, Fill>, a: Option<&Pen>) -> String {
    let Some(a) = a else { return DEFAULT_COLOR.to_string() };
    if a.fill_pattern == 0.0 {
        return DEFAULT_COLOR.to_string();
    }
    if a.fill_pattern > 0.0 {
        return doc.color(a.fill_back);
    }
    match key_of(-a.fill_pattern).and_then(|k| fills.get(&k)) {
        Some(Fill::Hatch(bg)) => return doc.color(*bg as f64),
        Some(Fill::Gradient(stops)) if !stops.is_empty() => return stops[stops.len() / 2].clone(),
        _ => {}
    }
    doc.color(a.fill_back)
}

/// A body geometry from a solid, a tin or a locus: its triangles and edges, nothing else.
fn geo_of_solid(g: solids::Geo) -> Geo {
    Geo { triangles: g.triangles, edges: g.edges, texture: None, texture_part: None, texture_clamp: None, uvs: None }
}

fn nums_field(v: &Value, key: &str) -> R<Vec<f64>> {
    v.get(key).nums().ok_or_else(|| format!("{key} is not numbers"))
}

/// A geometry object as the textures' functions give it (keys triangles, edges, texture, texturePart, textureClamp, uvs).
fn geo_of_value(v: &Value) -> R<Geo> {
    let opt_num = |k: &str| -> R<Option<f64>> {
        match v.get(k) {
            Value::Undefined => Ok(None),
            t => t.as_f64().map(Some).ok_or_else(|| format!("{k} is not a number")),
        }
    };
    let texture_clamp = match v.get("textureClamp") {
        Value::Undefined => None,
        c => Some(c.clone()),
    };
    let uvs = match v.get("uvs") {
        Value::Undefined => None,
        _ => Some(nums_field(v, "uvs")?),
    };
    Ok(Geo {
        triangles: nums_field(v, "triangles")?,
        edges: nums_field(v, "edges")?,
        texture: opt_num("texture")?,
        texture_part: opt_num("texturePart")?,
        texture_clamp,
        uvs,
    })
}

/// hasComponentSolids: a wall whose components have solids of their own (a body or a mesh in a solid addition).
fn has_component_solids(r: &SRec) -> bool {
    r.ty == WALL && r.children.iter().any(|c| c.ty == SOLID_ADDITION && c.children.iter().any(|k| k.ty == BODY || k.ty == MESH))
}

/// The walk's resources, as walkResources gives them: the fills, the textures with an image (with their sizes and masks)
/// and the shades, each by name index. The objects walked in a sub-walk (objectTriangles, mappingBox) get none.
#[derive(Default)]
pub struct Resources {
    fills: HashMap<u32, Fill>,
    tex_map: HashMap<u32, Texture>,
    shades: HashMap<u32, Shade>,
}

impl Resources {
    /// The resources and the textures' list (ctx.textures) of a drawing's walkResources.
    fn of(w: WalkRes) -> (Resources, Vec<Res>) {
        let mut textures = Vec::with_capacity(w.textures.len());
        let mut tex_map = HashMap::new();
        for (k, t) in w.textures {
            textures.push(tex::walk_res(k as f64, t.image_size, t.pixels.map(|(a, b)| (a as f64, b as f64))));
            tex_map.insert(k, t);
        }
        (Resources { fills: w.fills.into_iter().collect(), tex_map, shades: w.shades.into_iter().collect() }, textures)
    }
}

/// The state the walk keeps per context (the TypeScript's ctx fields other than the texture's): the output, the raw
/// collection, depth, recessed, the object's part, insert, chain, instance and repeat, the layer and the look's record.
struct St {
    out: Vec<Mesh>,
    raw: Option<Vec<(usize, Vec<f64>)>>,
    depth: f64,
    recessed: bool,
    /// the object's part: its record (its guid made only for a mesh, part_id: most parts make none)
    part: Option<usize>,
    insert: Option<String>,
    chain: Option<usize>,
    instance: Option<Inst>,
    repeat: f64,
    look_idx: Option<usize>,
    layer_id: String,
    /// while an object of a layer is walked to keep its meshes (op 941, walkLayer's `ctx.placed`): the definitions it
    /// places so far, in the order a Map keeps them, each with how often the drawing places it; None when not tracked
    placed: Option<Vec<(usize, f64)>>,
    /// set when the object shows other layers (a design-layer viewport): it is walked every time, not kept (`ctx.outside`)
    outside: bool,
}

fn fresh_st(raw: bool) -> St {
    St {
        out: Vec::new(),
        raw: if raw { Some(Vec::new()) } else { None },
        depth: 0.0,
        recessed: false,
        part: None,
        insert: None,
        chain: None,
        instance: None,
        repeat: 1.0,
        look_idx: None,
        layer_id: String::new(),
        placed: None,
        outside: false,
    }
}

/// One child of a design layer as walkLayer walks it (op 941): its record, whether walkLayer keeps it (`outside` ones are
/// walked every time), the meshes it makes and the definitions it places (None when it places none).
pub struct KeptObj {
    pub index: usize,
    pub outside: bool,
    pub meshes: Vec<Mesh>,
    pub placed: Option<Vec<(usize, f64)>>,
}

/// A context set aside while a sub-walk runs (objectTriangles and mappingBox, which start from a context of their own).
struct Saved<'a> {
    st: St,
    placements: Option<Rc<HashMap<usize, f64>>>,
    res: Rc<Resources>,
    textures: Vec<Res>,
    texture: f64,
    look: Option<SRec<'a>>,
    bx: Option<BoxOf>,
    box_rec: Option<usize>,
}

/// What the walk keeps for one held drawing across its operations: the TypeScript's caches by record (bodyCache, the
/// solids' caches, simplerCache and shows3d). Each is a pure memo keyed by the record's bytes (solids::Ptr), kept with the
/// drawing in held_doc.rs and so dropped with it. Parasolid faces are not here: they come in from the TypeScript (step 2).
#[derive(Default)]
pub struct WalkMemo {
    pub solids: solids::Memo,
    bodies: HashMap<solids::Ptr, BodyMemo>,
    repeats: HashMap<solids::Ptr, HashMap<RepeatKey, Vec<(Geo, Geo)>>>,
    shows: HashMap<solids::Ptr, bool>,
}

/// A body's cached geometry, and whether it waited for its Parasolid faces when it was made.
struct BodyMemo {
    g: Option<Geo>,
    pending: bool,
    /// the body as it was queued for decoding when it was made (a pending body with a box), for a walk that queues again
    queued: Option<Queued>,
}

/// A body's Parasolid answer as the TypeScript's xtFaces gives it: not decoded (undefined), refused (null), or its faces.
#[derive(Clone)]
pub enum XtAns {
    Undefined,
    Null,
    Faces(Vec<f64>),
}

/// The answer for the body at a record: the record's index (for the queue) and its answer.
pub struct XtRef {
    pub index: usize,
    pub ans: XtAns,
}

/// A body the TypeScript must queue for decoding (queueXt): its record, the bytes of its Parasolid section, its box, area.
#[derive(Clone)]
pub struct Queued {
    index: usize,
    start: usize,
    end: usize,
    min: [f64; 3],
    max: [f64; 3],
    area: f64,
}

/// facesArea (parasolid.ts): the area of triangles given as 9 numbers each.
fn faces_area(t: &[f64]) -> f64 {
    let mut a = 0.0;
    let mut i = 0usize;
    while i + 8 < t.len() {
        let ux = t[i + 3] - t[i];
        let uy = t[i + 4] - t[i + 1];
        let uz = t[i + 5] - t[i + 2];
        let vx = t[i + 6] - t[i];
        let vy = t[i + 7] - t[i + 1];
        let vz = t[i + 8] - t[i + 2];
        a += js::hypot3(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2.0;
        i += 9;
    }
    a
}

/// A forRepeat entry's key: the corner count, the first corner, the budget's keep, the texture and its part (as bits).
type RepeatKey = (usize, u64, u64, u64, u64, Option<u64>, Option<u64>);

/// sameSource (model3d.ts): the same corners, uvs, texture, texture part, edge count and clamp.
fn same_source(a: &Geo, b: &Geo) -> bool {
    let uvs_same = match (&a.uvs, &b.uvs) {
        (None, None) => true,
        (Some(x), Some(y)) => x.len() == y.len() && x.iter().zip(y).all(|(p, q)| p.to_bits() == q.to_bits()),
        _ => false,
    };
    a.triangles.len() == b.triangles.len()
        && a.triangles.iter().zip(&b.triangles).all(|(p, q)| p.to_bits() == q.to_bits())
        && a.texture.map(f64::to_bits) == b.texture.map(f64::to_bits)
        && a.texture_part.map(f64::to_bits) == b.texture_part.map(f64::to_bits)
        && a.edges.len() == b.edges.len()
        && uvs_same
        && a.texture_clamp == b.texture_clamp
}

/// The walk over one held drawing.
pub struct Walk<'w, 'a, 'l> {
    doc: &'w Doc<'a, 'l>,
    /// each record's node, built as the walk reaches it
    forest: &'w Forest<'a>,
    /// shared with the Doc's memo (resources_in) for the probes that walk a held drawing: a Walk never copies them
    res: Rc<Resources>,
    tc: TCtx<'a>,
    placements: Option<Rc<HashMap<usize, f64>>>,
    st: St,
    memo: WalkMemo,
    /// the caller's Parasolid answers by body (None for a probe, which hands an uncovered body over)
    xt: Option<HashMap<solids::Ptr, XtRef>>,
    /// the bodies to queue for decoding, in the order the walk met them
    queued: Vec<Queued>,
    /// model_reads.rs's walks: a body the memo holds as waiting for its Parasolid faces is queued again (its BodyMemo's
    /// entry), so the caller learns of every such body under the object and can give its answer if it has one
    requeue: bool,
    /// each record's index by its pointer, made the first time a body without an answer needs its index (record_index)
    ptr_index: Option<crate::fast_map::FxHashMap<solids::Ptr, usize>>,
    /// the record whose mapping box is being measured (mappingBox), when there is one
    box_rec: Option<usize>,
    max: f64,
    cos: f64,
    steps: f64,
    nest: usize,
    /// set by held_tree (buildModelTree's ctx.tree): symbols kept as placements, pieces in place of meshes
    tree: Option<Box<TreeBuild>>,
}

/// One ModelTreeNode of buildModelTree as the walk fills it: an object's (head id and layerId), a group's (id, name and
/// classIndex) or a symbol's content (no head); its groups are nodes of the same arena.
#[derive(Default)]
struct TreeNode {
    head: Vec<(&'static str, Value)>,
    pieces: Vec<Value>,
    instances: Vec<Value>,
    groups: Vec<usize>,
}

/// buildModelTree's TreeCtx: the nodes, the node the walk fills now (`cur`, the TypeScript's tree.node: None at a layer's
/// top, where each top-level object has its own, by its id in `by_id`), the symbols made by name index and inherited
/// texture (`made`, -1 for one that shows nothing) and the definitions being walked (`making`).
#[derive(Default)]
struct TreeBuild {
    nodes: Vec<TreeNode>,
    cur: Option<usize>,
    by_id: HashMap<String, usize>,
    objects: Vec<usize>,
    symbols: Vec<(String, usize)>,
    made: HashMap<(u32, u64), f64>,
    making: Vec<usize>,
    /// the faces of the mesh look being emitted (meshGeometry's with keepFaces), taken by tree_piece
    faces: Option<Vec<MeshFace>>,
}

/// A ModelTreeNode as the TypeScript gives it: its head, then pieces, instances and groups.
fn tree_node_value(nodes: &mut Vec<TreeNode>, i: usize) -> Value {
    let head = std::mem::take(&mut nodes[i].head);
    let pieces = std::mem::take(&mut nodes[i].pieces);
    let instances = std::mem::take(&mut nodes[i].instances);
    let groups = std::mem::take(&mut nodes[i].groups);
    let mut o = Obj::new();
    for (k, v) in head {
        o = o.set(k, v);
    }
    let groups: Vec<Value> = groups.into_iter().map(|g| tree_node_value(nodes, g)).collect();
    o.set("pieces", Value::Arr(pieces)).set("instances", Value::Arr(instances)).set("groups", Value::Arr(groups)).into()
}

/// treePiece's back(v, n): v's runs of n in the other order (from the last whole run down to the first).
fn back_runs(v: &[f64], n: usize) -> Vec<f64> {
    let mut out = Vec::with_capacity(v.len());
    let mut i = v.len() as isize - n as isize;
    while i >= 0 {
        out.extend_from_slice(&v[i as usize..i as usize + n]);
        i -= n as isize;
    }
    out
}

/// The walk's nodes of a Doc, kept in its memo (the records do not change under a Doc) and built as walks reach them: the
/// probes (ops 963 to 966) run once per object, and each build of the drawing shares what the last one built.
fn forest_in<'d, 'a, 'l>(doc: &'d Doc<'a, 'l>) -> &'d Forest<'a> {
    doc.memo.walk_forest.get_or_init(|| Forest::new(doc.tree.data.len()))
}

/// placementsOf over a held drawing's records, kept in its Doc's memo (the records do not change under a Doc).
fn placements_in(doc: &Doc) -> R<Vec<(usize, f64)>> {
    placements_memo(doc).clone()
}

/// The memoised placements, as they are (or the error they gave), without a copy.
fn placements_memo<'d>(doc: &'d Doc<'_, '_>) -> &'d R<Vec<(usize, f64)>> {
    doc.memo.placements.get_or_init(|| {
        let parents: Vec<i32> = doc.tree.links.parent.clone();
        placements_of(&doc.tree.data, &parents)
    })
}

/// The placements as a map by record, built once per Doc from placements_memo (or the error it gave): a probe that takes
/// them shares this map rather than building one per call.
fn placements_map(doc: &Doc) -> R<Rc<HashMap<usize, f64>>> {
    let p = placements_memo(doc).as_ref().map_err(|e| e.clone())?;
    Ok(doc.memo.walk_placements.get_or_init(|| Rc::new(p.iter().copied().collect())).clone())
}

/// walk_resources of the Doc with Resources::of's textures, built once per Doc: a build or probe takes them shared, with
/// the textures' list copied (a few entries per drawing), so no record is read again per call (op 941 read all of the
/// Ladybug sample's 147,423 each build, 0.36 ms, until 2026-12-18).
fn resources_in(doc: &Doc) -> R<(Rc<Resources>, Vec<Res>)> {
    let memo = doc.memo.walk_res.get_or_init(|| walk_resources(doc).map(|w| {
        let (res, textures) = Resources::of(w);
        (Rc::new(res), textures)
    }));
    match memo {
        Ok((res, textures)) => Ok((res.clone(), textures.clone())),
        Err(e) => Err(e.clone()),
    }
}

/// Runs `f` on the held drawing's Doc (kept with the drawing, held_doc.rs's with_cached_doc) and its placements. A Doc
/// that cannot be built (its records or holders are corrupt) hands over to the records read afresh, in the order the
/// walk always read them (placements, then the Links, Tree and Doc), so the error is the one that order gives.
fn with_walk_doc<T>(id: f64, f: impl FnOnce(&Doc, Vec<(usize, f64)>) -> R<T>) -> R<T> {
    let mut f = Some(f);
    let mut out: Option<R<T>> = None;
    let cached = crate::held_doc::with_cached_doc(id, |doc| {
        let g = f.take().ok_or_else(|| "the walk ran twice".to_string())?;
        out = Some(placements_in(doc).and_then(|p| g(doc, p)));
        Ok(())
    });
    match (cached, out) {
        (Ok(()), Some(done)) => done,
        _ => with_records(id, |recs, parents| {
            let placements = placements_of(recs, parents)?;
            let links = Links::new(parents)?;
            let tree = Tree::new(recs.to_vec(), &links)?;
            let doc = Doc::new(tree)?;
            let g = f.take().ok_or_else(|| "the walk ran twice".to_string())?;
            g(&doc, placements)
        }),
    }
}

/// Runs `f` on the held drawing's Doc alone, for the probes that take no placements: the same Doc and the same error order
/// as with_walk_doc (the placements' error still comes first, as it does there), but no copy of the placements per call.
fn with_doc<T>(id: f64, f: impl FnOnce(&Doc) -> R<T>) -> R<T> {
    let mut f = Some(f);
    let mut out: Option<R<T>> = None;
    let cached = crate::held_doc::with_cached_doc(id, |doc| {
        let g = f.take().ok_or_else(|| "the walk ran twice".to_string())?;
        out = Some(placements_memo(doc).as_ref().map(|_| ()).map_err(|e| e.clone()).and_then(|()| g(doc)));
        Ok(())
    });
    match (cached, out) {
        (Ok(()), Some(done)) => done,
        _ => with_records(id, |recs, parents| {
            placements_of(recs, parents)?;
            let links = Links::new(parents)?;
            let tree = Tree::new(recs.to_vec(), &links)?;
            let doc = Doc::new(tree)?;
            let g = f.take().ok_or_else(|| "the walk ran twice".to_string())?;
            g(&doc)
        }),
    }
}

/// The records of a drawing held in the module, with their placements (placementsOf) and the Model's top level.
fn with_all<T>(id: f64, f: impl FnOnce(&Doc, Rc<HashMap<usize, f64>>) -> R<T>) -> R<T> {
    let mut f = Some(f);
    let mut out: Option<R<T>> = None;
    let cached = crate::held_doc::with_cached_doc(id, |doc| {
        let g = f.take().ok_or_else(|| "the walk ran twice".to_string())?;
        out = Some(placements_map(doc).and_then(|p| g(doc, p)));
        Ok(())
    });
    match (cached, out) {
        (Ok(()), Some(done)) => done,
        _ => with_records(id, |recs, parents| {
            let placements = placements_of(recs, parents)?;
            let links = Links::new(parents)?;
            let tree = Tree::new(recs.to_vec(), &links)?;
            let doc = Doc::new(tree)?;
            let g = f.take().ok_or_else(|| "the walk ran twice".to_string())?;
            g(&doc, Rc::new(placements.into_iter().collect()))
        }),
    }
}

/// The Parasolid answers of op 940 and 941 by the pointer of each record they are for (the caller's answers, or None).
fn xt_map(data: &[&[u8]], answers: &Option<Vec<(usize, XtAns)>>) -> R<Option<HashMap<solids::Ptr, XtRef>>> {
    let Some(list) = answers else { return Ok(None) };
    let mut by_ptr = HashMap::with_capacity(list.len());
    for (index, ans) in list {
        let Some(r) = data.get(*index) else {
            return Err(to_typescript("an answer for a record the drawing does not have"));
        };
        by_ptr.insert(solids::ptr_of(r), XtRef { index: *index, ans: ans.clone() });
    }
    Ok(Some(by_ptr))
}

impl<'w, 'a, 'l> Walk<'w, 'a, 'l> {
    fn new(doc: &'w Doc<'a, 'l>, forest: &'w Forest<'a>, res: impl Into<Rc<Resources>>, textures: Vec<Res>, placements: Option<Rc<HashMap<usize, f64>>>, max: f64, steps: f64) -> Self {
        let class_pairs: Vec<(f64, &'a [u8])> = doc.class_order.iter().map(|&(k, idx)| (k as f64, doc.tree.data[idx])).collect();
        Walk {
            doc,
            forest,
            res: res.into(),
            tc: TCtx::new_walk(tex::walk_doc(class_pairs), textures),
            placements,
            st: fresh_st(false),
            memo: WalkMemo::default(),
            xt: None,
            queued: Vec::new(),
            requeue: false,
            ptr_index: None,
            box_rec: None,
            max,
            cos: crease_cos(),
            steps,
            nest: 0,
            tree: None,
        }
    }

    /// The record's node.
    fn rec(&self, i: usize) -> R<&'w SRec<'a>> {
        self.forest.node(&self.doc.tree, i).ok_or_else(|| to_typescript("a record the walk has no node for"))
    }

    fn guid(&self, i: usize) -> String {
        self.doc.tree.guid(i)
    }

    /// The records above a record, nearest first (its holders' nodes).
    fn anc(&self, i: usize) -> R<Vec<&'w SRec<'a>>> {
        let mut out = Vec::new();
        let mut p = self.doc.tree.parent_of(i);
        while let Some(q) = p {
            out.push(self.rec(q)?);
            p = self.doc.tree.parent_of(q);
        }
        Ok(out)
    }

    /// ctx.look ?? owner
    fn look_or<'s>(&'s self, owner: &'s SRec<'a>) -> &'s SRec<'a> {
        self.tc.look_ref().unwrap_or(owner)
    }

    /// The look's record index: ctx.look's, or the owner's.
    fn look_idx_or(&self, owner_idx: usize) -> usize {
        self.st.look_idx.unwrap_or(owner_idx)
    }

    /// glazingTexture: a window's or door's part with a texture record holding none shows its class's.
    fn glazing_texture(&self, i: usize, r: &SRec) -> R<Option<f64>> {
        if r.ty != EXTRUDE || tex::walk_own_texture(r).is_some() {
            return Ok(None);
        }
        let mut p = self.doc.tree.parent_of(i);
        while let Some(q) = p {
            let rec = self.rec(q)?;
            if rec.ty != PLUGIN {
                p = self.doc.tree.parent_of(q);
                continue;
            }
            let name = self.doc.plugin_name(q)?;
            if tex::walk_own_texture(rec).unwrap_or(0.0) > 0.0 || !matches!(name.as_deref(), Some("Window" | "Door")) {
                return Ok(None);
            }
            let t = tex::walk_class_texture_of(self.tc.doc_ref(), r)?;
            return Ok((t > 0.0).then_some(t));
        }
        Ok(None)
    }

    /// Sets the textures' box flag for the record about to be measured (ctx.boxOf.rec === c).
    fn set_own(&mut self, cidx: usize) {
        let own = self.box_rec == Some(cidx);
        self.tc.set_box_own(own);
    }

    fn textured_pieces(&mut self, cidx: usize, c: &SRec<'a>, g: &Geo) -> R<Vec<Geo>> {
        self.set_own(cidx);
        // most records hold no whole-object part: the geometry alone, not sent through a Value and back
        if tex::walk_whole_alone(&mut self.tc, c, &g.triangles)? {
            return Ok(vec![g.clone()]);
        }
        // the record holds the whole object's part: its uvs and clamp are set here, unless it holds parts that split it
        match tex::walk_textured_uvs(&mut self.tc, c, &g.triangles, g.uvs.as_deref())? {
            tex::Textured::Kept => return Ok(vec![g.clone()]),
            tex::Textured::Uvs(uvs, clamp) => {
                let mut piece = g.clone();
                piece.uvs = Some(uvs);
                if clamp.is_some() {
                    piece.texture_clamp = clamp;
                }
                return Ok(vec![piece]);
            }
            tex::Textured::Values => {}
        }
        let v = g.to_value();
        let pieces = tex::walk_textured_pieces(&mut self.tc, c, &v)?;
        pieces.iter().map(geo_of_value).collect()
    }

    fn overall_uvs(&mut self, cidx: usize, c: &SRec<'a>, g: Geo) -> R<Geo> {
        self.set_own(cidx);
        // on the geometry itself, not copied out to a Value and back (walk_overall_uvs_geo)
        tex::walk_overall_uvs_geo(&mut self.tc, c, g)
    }

    /// bodyGeometry(r, owner): the body's faces and edges; a body whose Parasolid section its edges do not cover goes to
    /// the TypeScript (its faces wait on a background decode), and one that cannot be read gives nothing.
    /// bodyGeometry(r, owner), cached by the body's bytes (bodyCache). A body whose edges do not make all its faces takes
    /// them from its Parasolid answer (xtFaces), or is queued for decoding; an answer that arrives since (Faces) makes the
    /// body's cache, and the subtractions and simpler parts, go, as onXtFaces does. Probes (no answers) hand that body over.
    fn body_geometry(&mut self, b: &SRec<'a>, owner: bool) -> R<Option<Geo>> {
        let key = solids::ptr_of(b.data);
        if let Some(e) = self.memo.bodies.get(&key) {
            let arrived = e.pending && matches!(self.answer_of(key), Some(XtAns::Faces(_)));
            if !arrived {
                // model_reads.rs's walks queue a waiting body each time they meet it (the caller answers or queues it), as
                // the walk did when it made it; one refused since (null) stays as it is, with nothing to queue
                if self.requeue && e.pending && !matches!(self.answer_of(key), Some(XtAns::Null)) {
                    if let Some(q) = e.queued.clone() {
                        self.queued.push(q);
                    }
                }
                return Ok(e.g.clone());
            }
            self.memo.bodies.remove(&key);
            self.memo.solids.clear_subs();
            self.memo.repeats.clear();
        }
        let before = self.queued.len();
        let (g, pending) = self.body_geometry_uncached(b, owner, key)?;
        let queued = if self.queued.len() > before { self.queued.last().cloned() } else { None };
        self.memo.bodies.insert(key, BodyMemo { g: g.clone(), pending, queued });
        Ok(g)
    }

    /// The index of the record at `key` (a body's, to queue it), from every record's pointer, mapped once.
    fn record_index(&mut self, key: solids::Ptr) -> R<usize> {
        let doc = self.doc;
        let map = self.ptr_index.get_or_insert_with(|| doc.tree.data.iter().enumerate().map(|(i, r)| (solids::ptr_of(r), i)).collect());
        map.get(&key).copied().ok_or_else(|| to_typescript("a body that is not one of the drawing's records"))
    }

    /// The Parasolid answer the caller gave for the body at `key`, when it gave any.
    fn answer_of(&self, key: solids::Ptr) -> Option<XtAns> {
        self.xt.as_ref().map(|m| m.get(&key).map(|r| r.ans.clone()).unwrap_or(XtAns::Undefined))
    }

    /// bodyGeometry without its cache: (the body's geometry, whether it waits for its Parasolid faces).
    fn body_geometry_uncached(&mut self, b: &SRec<'a>, owner: bool, key: solids::Ptr) -> R<(Option<Geo>, bool)> {
        let Some(body) = body::body_geometry(b.data, owner) else { return Ok((None, false)) };
        let mut triangles = body.triangles;
        let mut pending = false;
        if owner && !body.round {
            match body::section_of(b.data, body::SEC_XT) {
                Err(_) => return Ok((None, false)),
                Ok(None) => {}
                Ok(Some(_)) if body.covered == Some(false) => {
                    let Some(answers) = self.xt.as_ref() else {
                        return Err(to_typescript("a body with a Parasolid section its edges do not cover"));
                    };
                    // the caller answers the bodies the decoder has answered (xtAnswersOf): one it doesn't is not decoded yet
                    let (index, ans) = match answers.get(&key) {
                        Some(r) => (r.index, r.ans.clone()),
                        None => (self.record_index(key)?, XtAns::Undefined),
                    };
                    match ans {
                        XtAns::Faces(f) => triangles = f,
                        XtAns::Null => {}
                        XtAns::Undefined => {
                            // queueXt(data, xt, box, facesArea(tris), owner) when pointsBox gives a box
                            if let Some((min, max)) = body::points_box(b.data)? {
                                if let Some((start, end)) = body::section_range(b.data, body::SEC_XT)? {
                                    let area = faces_area(&body.raw);
                                    self.queued.push(Queued { index, start, end, min, max, area });
                                }
                            }
                            pending = true;
                        }
                    }
                }
                Ok(Some(_)) => {}
            }
        }
        Ok((Some(Geo { triangles, edges: body.edges, texture: None, texture_part: None, texture_clamp: None, uvs: None }), pending))
    }

    /// selectionHidden3d(plugin): whether the plug-in shows 3D outside its source and selection groups.
    fn selection_hidden(&mut self, parent: &SRec<'a>) -> R<bool> {
        let key = solids::ptr_of(parent.data);
        if let Some(&v) = self.memo.shows.get(&key) {
            return Ok(v);
        }
        let has = any_shown(parent, 0)?;
        self.memo.shows.insert(key, has);
        Ok(has)
    }

    /// isMark(ctx, locus): whether a 3D locus is a mark in a symbol or plug-in object that shows faces, left out of its meshes.
    fn is_mark(&mut self, locus: usize) -> R<bool> {
        if self.tree.is_some() {
            return Ok(false);
        }
        let mut p = self.doc.tree.parent_of(locus);
        while let Some(q) = p {
            let r = self.rec(q)?;
            if r.ty == PLUGIN || r.ty == SYMBOL_DEFINITION {
                return Ok((r.ty == PLUGIN || self.st.depth > 0.0) && self.selection_hidden(r)?);
            }
            p = self.doc.tree.parent_of(q);
        }
        Ok(false)
    }

    /// forRepeat(ctx, g, owner) for a part drawn where it is placed more than the budget allows (not raw): the simpler part
    /// is kept by the record it belongs to and the geometry it was made from (simplerCache, sameSource).
    fn repeat_of(&mut self, g: Geo, owner: &SRec<'a>) -> R<Geo> {
        if g.triangles.len() % 9 != 0 || g.triangles.len() < 9 {
            return for_repeat(&g, self.st.repeat, false);
        }
        let n = g.triangles.len() / 9;
        let keep = js::max(REPEAT_FLOOR, (REPEAT_BUDGET / self.st.repeat).floor());
        let key: RepeatKey = (
            n,
            g.triangles[0].to_bits(),
            g.triangles[1].to_bits(),
            g.triangles[2].to_bits(),
            keep.to_bits(),
            g.texture.map(f64::to_bits),
            g.texture_part.map(f64::to_bits),
        );
        let owner_key = solids::ptr_of(owner.data);
        if let Some(hit) = self.memo.repeats.get(&owner_key).and_then(|m| m.get(&key)).and_then(|v| v.iter().find(|(from, _)| same_source(from, &g))) {
            return Ok(hit.1.clone());
        }
        let simpler = for_repeat(&g, self.st.repeat, false)?;
        self.memo.repeats.entry(owner_key).or_default().entry(key).or_default().push((g, simpler.clone()));
        Ok(simpler)
    }

    /// emit(ctx, given, m, owner, topId): the geometry as Mesh3D objects (or raw triangles, or the forRepeat simplified one).
    fn emit(&mut self, given: Geo, m: &Xf, owner_idx: usize, owner: &SRec<'a>, top: &str) -> R<()> {
        if given.triangles.is_empty() && given.edges.is_empty() {
            return Ok(());
        }
        let raw = self.st.raw.is_some();
        let g = {
            let n = (given.triangles.len() / 9) as f64;
            let simpler = !(raw || self.st.repeat <= 1.0 || n <= REPEAT_FLOOR || n * self.st.repeat <= REPEAT_BUDGET);
            if simpler { self.repeat_of(given, owner)? } else { given }
        };
        // a mirroring placement (a flipped symbol) turns faces inside out unless their corners run the other way
        let mirrored = body::det3(m) < 0.0;
        if self.tree.is_some() {
            if let Some(piece) = self.tree_piece(&g, m, owner_idx, owner, mirrored)? {
                let n = self.tree_node(top);
                if let Some(t) = self.tree.as_mut() {
                    t.nodes[n].pieces.push(piece);
                }
            }
            return Ok(());
        }
        if let Some(raw_out) = self.st.raw.as_mut() {
            let mut tris = body::apply(m, &g.triangles);
            if mirrored {
                body::rewind(&mut tris, 3);
            }
            if !tris.is_empty() {
                raw_out.push((owner_idx, tris));
            }
            return Ok(());
        }
        let look_idx = self.look_idx_or(owner_idx);
        let (class_index, texture, cutout, color, opacity) = {
            let look = self.look_or(owner);
            let a: Option<Pen> = self.doc.attrs_of(look_idx)?;
            let texture = match g.texture {
                Some(t) => t,
                None => {
                    let inherited = self.glazing_texture(look_idx, look)?.unwrap_or_else(|| self.tc.texture());
                    tex::walk_texture_of(self.tc.doc_ref(), look, inherited)?
                }
            };
            let key = key_of(texture);
            let shade = key.and_then(|k| self.res.shades.get(&k));
            let cutout = key.and_then(|k| self.res.tex_map.get(&k)).is_some_and(|t| t.mask);
            let color = match shade.and_then(|s| s.color.clone()) {
                Some(c) => c,
                None => fill_colour(self.doc, &self.res.fills, a.as_ref()),
            };
            let opacity = opacity_of(a.as_ref().map(|p| p.fill_opacity), shade.and_then(|s| s.opacity));
            let class_index = dview::u32(look.data, CLASS_INDEX_AT)? as f64;
            (class_index, texture, cutout, color, opacity)
        };
        let mut triangles: Vec<f32> = body::apply(m, &g.triangles).into_iter().map(|x| x as f32).collect();
        if mirrored {
            body::rewind(&mut triangles, 3);
        }
        let edges: Vec<f32> = if cutout { Vec::new() } else { body::apply(m, &g.edges).into_iter().map(|x| x as f32).collect() };
        let uvs: Option<Vec<f32>> = match &g.uvs {
            Some(u) if u.len() * 3 == g.triangles.len() * 2 => {
                let mut v: Vec<f32> = u.iter().map(|&x| x as f32).collect();
                if mirrored {
                    body::rewind(&mut v, 2);
                }
                Some(v)
            }
            _ => None,
        };
        let mesh = Mesh {
            object_id: top.to_string(),
            layer_id: self.st.layer_id.clone(),
            class_index,
            triangles,
            edges,
            color,
            opacity,
            texture,
            texture_part: g.texture_part,
            part_id: self.st.part.map(|p| self.guid(p)),
            insert_id: self.st.insert.clone(),
            instance: self.st.instance.clone(),
            uvs,
            clamp: g.texture_clamp.clone(),
            recessed: self.st.recessed,
        };
        self.st.out.push(mesh);
        Ok(())
    }

    /// subtractionGeometry(doc, r): a subtraction saved without its body, its first operand with the others taken away.
    fn subtraction(&mut self, cidx: usize) -> R<Option<solids::Geo>> {
        // subtractionCache: by the record's bytes, with the bytes of everything it holds
        let r = self.rec(cidx)?;
        let key = solids::ptr_of(r.data);
        let parts: Vec<solids::Ptr> = solids::held_data(r).into_iter().map(solids::ptr_of).collect();
        if let Some(h) = self.memo.solids.subs.get(&key) {
            if h.parts == parts {
                return Ok(h.g.clone());
            }
        }
        let ops = object_children(&self.doc.tree, cidx);
        let mut operands: Vec<Vec<f64>> = Vec::with_capacity(ops.len());
        for op in ops {
            // operandTriangles: the operand's runs, joined into its volume
            let runs: Vec<Vec<f64>> = self.object_triangles(op)?.into_iter().map(|(_, t)| t).collect();
            let opr = self.rec(op)?;
            operands.push(solids::operand_of(opr, &runs, self.cos, self.max));
        }
        let g = solids::subtraction_of(&operands, self.cos, self.max);
        if self.memo.solids.room(solids::hit_bytes(&g, parts.len())) {
            if let Some(old) = self.memo.solids.subs.insert(key, solids::SubHit { parts, g: g.clone() }) {
                self.memo.solids.unhold(solids::hit_bytes(&old.g, old.parts.len()));
            }
        }
        Ok(g)
    }

    /// objectTriangles(doc, r): the object's faces as triangles (full precision) with the record each run takes its
    /// attributes from. Its walk starts from a context of its own: no resources, no placements, raw.
    fn object_triangles(&mut self, op: usize) -> R<Vec<(usize, Vec<f64>)>> {
        let saved = self.enter_fresh(true);
        let fake = fake_parent();
        self.walk_children(&fake, None, &IDENTITY, Some(""), Some(op))?;
        let raw = self.st.raw.take().unwrap_or_default();
        self.leave(saved);
        Ok(raw)
    }

    /// Sets the walk's context aside for a sub-walk that starts from a context of its own (no resources, no textures,
    /// no placements, texture -1, no look, no box), and gives it back with `leave`.
    fn enter_fresh(&mut self, raw: bool) -> Saved<'a> {
        let st = std::mem::replace(&mut self.st, fresh_st(raw));
        let placements = self.placements.take();
        let res = std::mem::take(&mut self.res);
        let textures = self.tc.swap_textures(Vec::new());
        let texture = self.tc.texture();
        self.tc.set_texture(-1.0);
        let look = self.tc.take_look();
        let bx = self.tc.take_box();
        let box_rec = self.box_rec.take();
        Saved { st, placements, res, textures, texture, look, bx, box_rec }
    }

    fn leave(&mut self, s: Saved<'a>) {
        self.st = s.st;
        self.placements = s.placements;
        self.res = s.res;
        self.tc.swap_textures(s.textures);
        self.tc.set_texture(s.texture);
        self.tc.set_look(s.look);
        self.tc.set_box(s.bx);
        self.box_rec = s.box_rec;
    }

    /// walk(ctx, parent, m, topId): the record's own texture and recessed flag last as long as its children.
    fn walk(&mut self, idx: usize, rec: &SRec<'a>, m: &Xf, top: Option<&str>) -> R<()> {
        self.nest += 1;
        if self.nest > NEST_LIMIT {
            return Err(to_typescript("a record nested deeper than the module follows"));
        }
        let outer = self.tc.texture();
        let outer_recessed = self.st.recessed;
        let t = tex::walk_texture_of(self.tc.doc_ref(), rec, outer)?;
        self.tc.set_texture(t);
        self.walk_children(rec, Some(idx), m, top, None)?;
        self.tc.set_texture(outer);
        self.st.recessed = outer_recessed;
        self.nest -= 1;
        Ok(())
    }

    /// walkChildren(ctx, parent, m, topId, only): the children of `parent` (its record index `parent_idx`, None for a
    /// holder that is not a record), or the one child `only`.
    fn walk_children(&mut self, parent: &SRec<'a>, parent_idx: Option<usize>, m: &Xf, top: Option<&str>, only: Option<usize>) -> R<()> {
        let components = has_component_solids(parent);
        let wall = parent.ty == WALL;
        let outer_part = self.st.part;
        let outer_chain = self.st.chain;
        let outer_insert = self.st.insert.clone();
        let members = parent.ty == GROUP && parent_idx.is_some() && self.st.chain == parent_idx;
        let count = if only.is_some() { 1 } else { parent.children.len() };
        for k in 0..count {
            let (cidx, c): (usize, &SRec<'a>) = match only {
                Some(o) => (o, self.rec(o)?),
                None => {
                    let p = parent_idx.ok_or_else(|| to_typescript("a holder with children that is not a record"))?;
                    (self.doc.tree.children(p)[k], &parent.children[k])
                }
            };
            let ty = c.ty;
            if NOT_GEOMETRY.contains(&ty) || PLAN_ONLY.contains(&ty) {
                continue;
            }
            // topId ?? guidOf(c), made when first used (most children of a layer make no mesh and walk nothing: 2026-12-18)
            let top_cell: OnceCell<String> = OnceCell::new();
            macro_rules! top_s {
                () => {
                    match top {
                        Some(t) => t,
                        None => top_cell.get_or_init(|| self.doc.tree.guid(cidx)).as_str(),
                    }
                };
            }
            if top.is_none() || members {
                self.st.chain = if ty == GROUP { Some(cidx) } else { None };
                self.st.part = if ty == GROUP || top.is_none() { None } else { Some(cidx) };
            }
            // the doors and windows in a wall are its children too; only its own faces sit back
            if wall {
                self.st.recessed = ty == GROUP || ty == SOLID_ADDITION;
                self.st.insert = if ty == PLUGIN { Some(self.guid(cidx)) } else { outer_insert.clone() };
            }
            if ty == BODY {
                continue;
            }
            if solids::is_wall_hole_group(c) {
                continue;
            }
            if parent.ty == PLUGIN && (solids::is_source_group(c) || (solids::is_selection_group(c) && self.selection_hidden(parent)?)) {
                continue;
            }
            if components && ty == GROUP {
                self.walk(cidx, c, m, Some(top_s!()))?;
                continue;
            }
            // a plug-in object's parts are in its own coordinates, placed by its matrix
            let at = if ty == PLUGIN { compose(m, &body::plugin_xf(c.data)?) } else { *m };
            // a design-layer viewport shows layers, placed by its matrix as a plug-in's parts are
            if ty == PLUGIN {
                if let Some((layers, _classes)) = self.doc.dlvp_shows(cidx)? {
                    self.st.outside = true;
                    if self.st.depth < MAX_SYMBOL_DEPTH {
                        self.st.depth += 1.0;
                        for (l, _visibility) in layers {
                            let lr = self.rec(l)?;
                            self.walk(l, lr, &at, Some(top_s!()))?;
                        }
                        self.st.depth -= 1.0;
                    }
                    continue;
                }
            }
            if ty == PLUGIN && self.doc.plugin_name(cidx)?.as_deref() == Some(SITE_MODEL) {
                if let Some(tin) = solids::tin_geometry(c) {
                    self.emit(geo_of_solid(tin), &at, cidx, c, top_s!())?;
                    continue;
                }
            }
            // a sweep is turned from its profile, bodied or not: its body's curved faces don't rebuild
            if ty == SWEEP {
                let anc = self.anc(cidx)?;
                if let Some(lathe) = solids::sweep_geometry(c, &anc, self.steps, &mut self.memo.solids)? {
                    let own = body::read_xf(c.data, OWNER_MATRIX, OWNER_OFFSET)?;
                    let g = geo_of_solid(lathe);
                    let pieces = self.textured_pieces(cidx, c, &g)?;
                    let pm = match own {
                        Some(o) => compose(&at, &o),
                        None => at,
                    };
                    for piece in pieces {
                        self.emit(piece, &pm, cidx, c, top_s!())?;
                    }
                    continue;
                }
            }
            let bodies: Vec<&SRec<'a>> = c.children.iter().filter(|k| k.ty == BODY).collect();
            if !bodies.is_empty() {
                // extrudes and sweeps cache their body in their own frame, multiple extrudes and solid additions in their
                // parent's (FORMAT.md 3D)
                let own = if MATRIX_OWNERS.contains(&ty) && !BODY_IN_PARENT.contains(&ty) { body::read_xf(c.data, OWNER_MATRIX, OWNER_OFFSET)? } else { None };
                let mm = match own {
                    Some(o) => compose(&at, &o),
                    None => at,
                };
                for b in bodies {
                    let Some(g) = self.body_geometry(b, ty != SWEEP)? else { continue };
                    // a roof face's body shows the texture of its component slab with the same index, unless the face has its own
                    let outer = self.tc.texture();
                    let layer = if ty == SLAB { tex::walk_component_texture(self.tc.doc_ref(), c, b, self.tc.textures_ref())? } else { -1.0 };
                    if layer > 0.0 {
                        self.tc.set_texture(layer);
                    } else if wall && ty == GROUP {
                        // a layered plain wall's layer (a group of its own in the wall) shows the texture it holds
                        let t = tex::walk_texture_of(self.tc.doc_ref(), c, outer)?;
                        self.tc.set_texture(t);
                    }
                    let pieces: Vec<Geo> = if ty == EXTRUDE || ty == MULTI_EXTRUDE { self.textured_pieces(cidx, c, &g)? } else { vec![self.overall_uvs(cidx, c, g)?] };
                    for piece in pieces {
                        self.emit(piece, &mm, cidx, c, top_s!())?;
                    }
                    self.tc.set_texture(outer);
                }
                // a body is the owner's whole result; only groups also hold further objects
                if ty == GROUP {
                    self.walk(cidx, c, m, Some(top_s!()))?;
                }
                continue;
            }
            if is_bare_surface(ty as u32, c.children.iter().map(|k| k.ty as u32)) {
                if let Some((triangles, edges)) = surface_faces(c.data)? {
                    let g = Geo { triangles, edges, texture: None, texture_part: None, texture_clamp: None, uvs: None };
                    let g = self.overall_uvs(cidx, c, g)?;
                    self.emit(g, m, cidx, c, top_s!())?;
                }
                continue;
            }
            if ty == SOLID_ADDITION {
                // a solid saved without its body (only those openvwx makes): its operands, in its own frame
                let own = body::read_xf(c.data, OWNER_MATRIX, OWNER_OFFSET)?;
                let mm = match own {
                    Some(o) => compose(&at, &o),
                    None => at,
                };
                let ops = object_children(&self.doc.tree, cidx);
                // its operands are drawn in its look, as its body would be (the outermost solid's)
                let outer_look = self.st.look_idx;
                let set_look = self.tc.look_ref().is_none();
                if set_look {
                    let copy = deep_copy(c, 0)?;
                    self.tc.set_look(Some(copy));
                    self.st.look_idx = Some(cidx);
                }
                if c.data.get(SOLID_KIND) != Some(&SOLID_SUBTRACT) {
                    self.walk(cidx, c, &mm, Some(top_s!()))?;
                } else {
                    match self.subtraction(cidx)? {
                        Some(g) => self.emit(geo_of_solid(g), &mm, cidx, c, top_s!())?,
                        // too detailed to cut: the first operand uncut
                        None => {
                            if let Some(&op0) = ops.first() {
                                let fake = fake_parent();
                                self.walk_children(&fake, None, &mm, Some(top_s!()), Some(op0))?;
                            }
                        }
                    }
                }
                if set_look {
                    self.tc.set_look(None);
                    self.st.look_idx = outer_look;
                }
                continue;
            }
            if ty == EXTRUDE || ty == MULTI_EXTRUDE {
                let anc = self.anc(cidx)?;
                let g = if ty == EXTRUDE { solids::extrude_geometry(c, &anc, self.steps, &mut self.memo.solids)? } else { solids::multi_extrude_geometry(c, &anc, self.steps, &mut self.memo.solids)? };
                let own = body::read_xf(c.data, OWNER_MATRIX, OWNER_OFFSET)?;
                if let Some(g) = g {
                    let g = geo_of_solid(g);
                    for piece in self.textured_pieces(cidx, c, &g)? {
                        let pm = match own {
                            Some(o) => compose(m, &o),
                            None => *m,
                        };
                        self.emit(piece, &pm, cidx, c, top_s!())?;
                    }
                }
                continue;
            }
            if ty == LOCUS3D {
                if self.is_mark(cidx)? {
                    continue;
                }
                if let Some((triangles, edges)) = body::locus3d_geometry(c.data)? {
                    let g = Geo { triangles, edges, texture: None, texture_part: None, texture_clamp: None, uvs: None };
                    self.emit(g, m, cidx, c, top_s!())?;
                }
                continue;
            }
            if ty == POLY3D {
                if let Some((triangles, edges)) = body::poly3d_geometry(c.data)? {
                    // a plane mapping leaves polyPartUvs uncalled, so the box is taken here too
                    self.set_own(cidx);
                    tex::walk_note_box(&mut self.tc, &triangles);
                    // a plane mapping and a part's own uvs follow the record's repeat flags; a fitted one spreads the image once
                    let plane = tex::walk_plane_uvs(&self.tc, c, &triangles)?;
                    // an image prop's panels hold no texture of their own: each shows the prop's picture once
                    let prop = plane.is_none()
                        && parent.ty == PLUGIN
                        && match parent_idx {
                            Some(p) => self.doc.plugin_name(p)?.as_deref() == Some(IMAGE_PROP),
                            None => false,
                        };
                    let fitted = if plane.is_none() && (tex::walk_fits_parent(self.tc.doc_ref(), parent, c)? || (prop && tex::walk_shows_parent(self.tc.doc_ref(), parent, c)?)) {
                        tex::walk_fit_uvs(c, &triangles)?
                    } else {
                        None
                    };
                    let part = if plane.is_none() && fitted.is_none() {
                        self.set_own(cidx);
                        tex::walk_poly_part_uvs(&mut self.tc, c, &triangles)?
                    } else {
                        None
                    };
                    let clamp = if plane.is_some() {
                        tex::walk_overall_clamp(c)?
                    } else if part.is_some() {
                        tex::walk_overall_clamp(self.look_or(c))?
                    } else {
                        None
                    };
                    let uvs = plane.or(fitted).or(part);
                    let mut g = Geo { triangles, edges, texture: None, texture_part: None, texture_clamp: None, uvs: None };
                    if let Some(u) = uvs {
                        g.uvs = Some(u);
                        if let Some(cl) = clamp {
                            g.texture_clamp = Some(clamp_obj(cl));
                        }
                    }
                    self.emit(g, m, cidx, c, top_s!())?;
                }
                continue;
            }
            if ty == MESH {
                let outer = self.tc.texture();
                let map = tex::walk_mesh_uv_map(c)?;
                let new_texture = match &map {
                    Some(mp) => mp.0,
                    None => tex::walk_texture_of(self.tc.doc_ref(), c, outer)?,
                };
                self.tc.set_texture(new_texture);
                let face_textures: Option<Vec<Option<FaceTexture>>> = match &map {
                    Some((_, _, Some(parts), _)) => {
                        let overall = tex::walk_texture_of(self.tc.doc_ref(), c, outer)?;
                        tex::walk_mesh_face_textures(&self.tc, c, parts, overall)?
                            .map(|v| v.into_iter().map(|(t, p)| Some(FaceTexture { texture: t, part: p })).collect())
                    }
                    _ => None,
                };
                let mut kids: Vec<Child> = Vec::with_capacity(c.children.len());
                for f in &c.children {
                    if f.ty != MESH_FACE {
                        kids.push(Child { ty: f.ty, data: f.data, children: Vec::new(), class_data: None });
                        continue;
                    }
                    let class_data = self.class_data_of(f.data)?;
                    kids.push(Child { ty: f.ty, data: f.data, children: f.children.iter().map(|k| (k.ty, k.data)).collect(), class_data });
                }
                let (uvs, clamp) = match &map {
                    Some((_, u, _, cl)) => (Some(u.as_slice()), *cl),
                    None => (None, None),
                };
                let looks = body::mesh_geometry(c.data, &kids, new_texture, uvs, self.tree.is_some(), face_textures.as_deref(), clamp)?;
                for look in looks {
                    if let Some(t) = self.tree.as_mut() {
                        t.faces = look.faces;
                    }
                    let owner_idx = self.doc.tree.children(cidx)[look.owner];
                    let owner = &c.children[look.owner];
                    let g = Geo {
                        triangles: look.triangles,
                        edges: Vec::new(),
                        texture: look.texture,
                        texture_part: look.texture_part,
                        texture_clamp: look.clamp.map(clamp_obj),
                        uvs: look.uvs,
                    };
                    self.emit(g, m, owner_idx, owner, top_s!())?;
                    if let Some(t) = self.tree.as_mut() {
                        t.faces = None;
                    }
                }
                self.tc.set_texture(outer);
                continue;
            }
            if ty == SYMBOL_INSTANCE {
                let index = dview::u16(c.data, SYMBOL_INDEX_AT)? as u32;
                let def = self.doc.symbol_of.get(&index).copied();
                let inst = body::instance_xf(c.data)?;
                if let (Some(def), Some(inst)) = (def, inst) {
                    if self.tree.is_some() {
                        let symbol = self.tree_symbol(def, index)?;
                        if symbol >= 0.0 {
                            let mut o = Obj::new().set("symbol", symbol).set("matrix", Value::Nums(compose(m, &inst).to_vec())).set("id", self.guid(cidx));
                            if let Some(name) = self.name_of_rec(c.data)? {
                                o = o.set("name", name);
                            }
                            o = o.set("classIndex", dview::u32(c.data, CLASS_INDEX_AT)? as f64);
                            let n = self.tree_node(top_s!());
                            if let Some(t) = self.tree.as_mut() {
                                t.nodes[n].instances.push(o.into());
                            }
                        }
                    } else if self.st.depth < MAX_SYMBOL_DEPTH {
                        let repeat = self.st.repeat;
                        let times = self.placements.as_ref().and_then(|p| p.get(&def)).copied().unwrap_or(1.0);
                        if let Some(p) = self.st.placed.as_mut() {
                            if !p.iter().any(|(d, _)| *d == def) {
                                p.push((def, times));
                            }
                        }
                        self.st.repeat = js::max(repeat, times);
                        let placed = compose(m, &inst);
                        let outer_instance = self.st.instance.clone();
                        // one that is an object of its own (on the layer, or a part) places its definition whole
                        if self.st.instance.is_none() {
                            let id = self.guid(cidx);
                            // (the part's guid against this one's: two records may share a guid)
                            let t = &self.doc.tree;
                            if top_s!() == id || self.st.part.is_some_and(|p| p == cidx || t.guid_bytes(p) == t.guid_bytes(cidx)) {
                                self.st.instance = Some(Inst { id, symbol: index as f64, matrix: placed });
                            }
                        }
                        self.st.depth += 1.0;
                        let dr = self.rec(def)?;
                        self.walk(def, dr, &placed, Some(top_s!()))?;
                        self.st.depth -= 1.0;
                        self.st.repeat = repeat;
                        self.st.instance = outer_instance;
                    }
                }
                continue;
            }
            // for buildModelTree, a group in a group or a symbol is a group of its own
            if self.tree.is_some() && ty == GROUP && (parent.ty == GROUP || parent.ty == SYMBOL_DEFINITION) {
                let mut head: Vec<(&'static str, Value)> = vec![("id", self.guid(cidx).into())];
                if let Some(name) = self.name_of_rec(c.data)? {
                    head.push(("name", name.into()));
                }
                head.push(("classIndex", (dview::u32(c.data, CLASS_INDEX_AT)? as f64).into()));
                let top_str = top_s!();
                let n = self.tree_node(top_str);
                let outer_node = match self.tree.as_mut() {
                    Some(t) => {
                        let g = t.nodes.len();
                        t.nodes.push(TreeNode { head, ..Default::default() });
                        t.nodes[n].groups.push(g);
                        t.cur.replace(g)
                    }
                    None => None,
                };
                let done = self.walk(cidx, c, &at, Some(top_str));
                if let Some(t) = self.tree.as_mut() {
                    t.cur = outer_node;
                }
                done?;
                continue;
            }
            if !c.children.is_empty() {
                self.walk(cidx, c, &at, Some(top_s!()))?;
            }
        }
        self.st.part = outer_part;
        self.st.chain = outer_chain;
        self.st.insert = outer_insert;
        Ok(())
    }

    /// The class record's data of a face (classRecs.get(f.classIndex)), None where the drawing has no such class.
    fn class_data_of(&self, data: &[u8]) -> R<Option<&'a [u8]>> {
        let k = dview::u32(data, CLASS_INDEX_AT)?;
        Ok(self.doc.class_of.get(&k).map(|&c| self.doc.tree.data[c]))
    }

    /// The build's layers one child at a time, as walkLayer walks them (op 941): each child walkLayer does not skip, with
    /// the meshes it makes, the definitions it places and whether it shows other layers. Their meshes, in order, are the
    /// whole build's (build_layers).
    fn build_objects(&mut self) -> R<Vec<KeptObj>> {
        let doc = self.doc;
        let mut objects = Vec::new();
        for &layer in &doc.layer_recs {
            let ld = doc.tree.data[layer];
            if ld.get(layer_kind_at(ld)) != Some(&1) {
                continue;
            }
            self.st = fresh_st(false);
            self.st.layer_id = self.guid(layer);
            self.tc.set_texture(-1.0);
            let lr = self.rec(layer)?;
            let t = tex::walk_texture_of(self.tc.doc_ref(), lr, -1.0)?;
            self.tc.set_texture(t);
            let kids = doc.tree.children(layer);
            for (k, &c) in kids.iter().enumerate() {
                let ty = lr.children[k].ty;
                if NOT_GEOMETRY.contains(&ty) || PLAN_ONLY.contains(&ty) {
                    continue;
                }
                let first = self.st.out.len();
                self.st.placed = Some(Vec::new());
                self.st.outside = false;
                self.walk_children(lr, Some(layer), &IDENTITY, None, Some(c))?;
                let meshes = self.st.out.split_off(first);
                let placed = self.st.placed.take().filter(|p| !p.is_empty());
                objects.push(KeptObj { index: c, outside: self.st.outside, meshes, placed });
            }
            self.tc.set_texture(-1.0);
        }
        Ok(objects)
    }

    /// The build's layers: each design layer walked from a context of its own, sharing the output (buildModel3d).
    /// tree.node(topId): the node the walk fills now, an object's made at a layer's top when its id is first met.
    fn tree_node(&mut self, top: &str) -> usize {
        let layer_id = &self.st.layer_id;
        let Some(t) = self.tree.as_mut() else { return 0 };
        if let Some(c) = t.cur {
            return c;
        }
        if let Some(&n) = t.by_id.get(top) {
            return n;
        }
        let n = t.nodes.len();
        t.nodes.push(TreeNode { head: vec![("id", top.into()), ("layerId", layer_id.as_str().into())], ..Default::default() });
        t.by_id.insert(top.to_string(), n);
        t.objects.push(n);
        n
    }

    /// `rec.nameIndex ? names.get(rec.nameIndex) : undefined`, an empty name as none (the TypeScript's `name ? { name }`).
    fn name_of_rec(&self, data: &[u8]) -> R<Option<String>> {
        let ni = dview::u16(data, NAME_INDEX_AT)? as u32;
        if ni == 0 {
            return Ok(None);
        }
        Ok(self.doc.name_of.get(&ni).filter(|s| !s.is_empty()).cloned())
    }

    /// treePiece: what emit gives buildModelTree, the faces placed by m at full precision, an open 3D polygon's points or a
    /// locus's place; None for edges alone.
    fn tree_piece(&mut self, g: &Geo, m: &Xf, owner_idx: usize, owner: &SRec<'a>, mirrored: bool) -> R<Option<Value>> {
        let faces = self.tree.as_mut().and_then(|t| t.faces.take());
        let look_idx = self.look_idx_or(owner_idx);
        let look = self.look_or(owner);
        let a: Option<Pen> = self.doc.attrs_of(look_idx)?;
        let texture = match g.texture {
            Some(t) => t,
            None => {
                let inherited = self.glazing_texture(look_idx, look)?.unwrap_or_else(|| self.tc.texture());
                tex::walk_texture_of(self.tc.doc_ref(), look, inherited)?
            }
        };
        let shade = key_of(texture).and_then(|k| self.res.shades.get(&k));
        let color = match shade.and_then(|s| s.color.clone()) {
            Some(c) => c,
            None => fill_colour(self.doc, &self.res.fills, a.as_ref()),
        };
        let opacity = opacity_of(a.as_ref().map(|p| p.fill_opacity), shade.and_then(|s| s.opacity));
        let class_index = dview::u32(look.data, CLASS_INDEX_AT)? as f64;
        let mut piece = Obj::new().set("classIndex", class_index).set("color", color).set("opacity", opacity).set("texture", texture);
        if let Some(p) = g.texture_part {
            piece = piece.set("texturePart", p);
        }
        if g.triangles.is_empty() {
            let e = &g.edges;
            let at = |i: usize| e.get(i).copied().unwrap_or(f64::NAN);
            if owner.ty == POLY3D && e.len() >= 6 {
                // its edges run end to end
                let mut points = vec![e[0], e[1], e[2]];
                let mut i = 3;
                while i < e.len() {
                    points.extend([at(i), at(i + 1), at(i + 2)]);
                    i += 6;
                }
                return Ok(Some(piece.set("triangles", Value::F64s(Vec::new())).set("line", Value::Nums(body::apply(m, &points))).into()));
            }
            // the middle of its cross
            if owner.ty == LOCUS3D && e.len() >= 6 {
                let point = [(e[0] + e[3]) / 2.0, (e[1] + e[4]) / 2.0, (e[2] + e[5]) / 2.0];
                return Ok(Some(piece.set("triangles", Value::F64s(Vec::new())).set("point", Value::Nums(body::apply(m, &point))).into()));
            }
            return Ok(None);
        }
        let mut triangles = body::apply(m, &g.triangles);
        if mirrored {
            body::rewind(&mut triangles, 3);
        }
        piece = piece.set("triangles", Value::F64s(triangles));
        if let Some(u) = &g.uvs {
            if u.len() * 3 == g.triangles.len() * 2 {
                let mut uvs = u.clone();
                if mirrored {
                    body::rewind(&mut uvs, 2);
                }
                piece = piece.set("uvs", Value::F64s(uvs));
            }
        }
        if let Some(c) = &g.texture_clamp {
            piece = piece.set("textureClamp", c.clone());
        }
        if let Some(faces) = faces {
            // a mirroring placement runs each face's corners the other way, so it still looks out
            let list: Vec<Value> = faces
                .into_iter()
                .map(|f| {
                    let corners = body::apply(m, &f.corners);
                    let (corners, uvs) = if mirrored { (back_runs(&corners, 3), f.uvs.map(|u| back_runs(&u, 2))) } else { (corners, f.uvs) };
                    let o = Obj::new().set("corners", Value::Nums(corners));
                    match uvs {
                        Some(u) => o.set("uvs", Value::Nums(u)).into(),
                        None => o.into(),
                    }
                })
                .collect();
            piece = piece.set("faces", Value::Arr(list));
        }
        Ok(Some(piece.into()))
    }

    /// treeSymbol: the symbol `def` (name index `index`) as buildModelTree keeps it, walked once in its own frame for each
    /// texture it inherits, the symbols it places first; its index in the tree, or -1 when it shows nothing.
    fn tree_symbol(&mut self, def: usize, index: u32) -> R<f64> {
        let texture = self.tc.texture();
        // the TypeScript's key `${index}/${ctx.texture}`: 0 and -0 alike, every NaN alike
        let key = (index, if texture == 0.0 { 0 } else if texture.is_nan() { u64::MAX } else { texture.to_bits() });
        let depth = self.st.depth;
        let content = {
            let Some(t) = self.tree.as_mut() else { return Ok(-1.0) };
            if let Some(&k) = t.made.get(&key) {
                return Ok(k);
            }
            if t.making.contains(&def) || depth >= MAX_SYMBOL_DEPTH {
                return Ok(-1.0);
            }
            t.making.push(def);
            let n = t.nodes.len();
            t.nodes.push(TreeNode::default());
            (n, t.cur.replace(n))
        };
        self.st.depth += 1.0;
        let done = self.rec(def).and_then(|dr| self.walk(def, dr, &IDENTITY, Some("")));
        self.st.depth -= 1.0;
        let name = self.doc.name_of.get(&index).cloned().unwrap_or_else(|| format!("Symbol {index}"));
        // the same symbol inside an object with a texture (a group's, a plug-in's) shows it where it has none of its own
        let texture_name = if texture > 0.0 && texture.fract() == 0.0 && texture <= u32::MAX as f64 {
            self.doc.name_of.get(&(texture as u32)).filter(|s| !s.is_empty()).cloned()
        } else {
            None
        };
        let Some(t) = self.tree.as_mut() else { return Ok(-1.0) };
        t.cur = content.1;
        if let Some(at) = t.making.iter().rposition(|&d| d == def) {
            t.making.remove(at);
        }
        done?;
        let node = &t.nodes[content.0];
        let k = if !node.pieces.is_empty() || !node.instances.is_empty() || !node.groups.is_empty() {
            let shown = match texture_name {
                Some(tn) => format!("{name} ({tn})"),
                None => name,
            };
            t.symbols.push((shown, content.0));
            (t.symbols.len() - 1) as f64
        } else {
            -1.0
        };
        t.made.insert(key, k);
        Ok(k)
    }

    /// buildModelTree's walk of the design layers, each top-level object's node made when it first shows something.
    fn tree_layers(&mut self) -> R<()> {
        let doc = self.doc;
        for &layer in &doc.layer_recs {
            let ld = doc.tree.data[layer];
            if ld.get(layer_kind_at(ld)) != Some(&1) {
                continue;
            }
            self.st = fresh_st(false);
            self.st.layer_id = self.guid(layer);
            if let Some(t) = self.tree.as_mut() {
                t.by_id.clear();
                t.cur = None;
            }
            self.tc.set_texture(-1.0);
            let lr = self.rec(layer)?;
            self.walk(layer, lr, &IDENTITY, None)?;
        }
        Ok(())
    }

    fn build_layers(&mut self) -> R<()> {
        let doc = self.doc;
        for &layer in &doc.layer_recs {
            let ld = doc.tree.data[layer];
            if ld.get(layer_kind_at(ld)) != Some(&1) {
                continue;
            }
            let out = std::mem::take(&mut self.st.out);
            self.st = fresh_st(false);
            self.st.out = out;
            self.st.layer_id = self.guid(layer);
            self.tc.set_texture(-1.0);
            let lr = self.rec(layer)?;
            self.walk(layer, lr, &IDENTITY, None)?;
        }
        Ok(())
    }
}

/// A holder that is not a record (the TypeScript's { type: -1, children: [...] }): its children are given by `only`.
fn fake_parent() -> SRec<'static> {
    SRec { ty: -1.0, data: &[], has_next: false, children: Vec::new(), parent: None }
}

/// The `anyShown` of selectionHidden3d: whether a record holds faces in 3D outside its source and selection groups.
fn any_shown(r: &SRec, depth: usize) -> R<bool> {
    if depth > NEST_LIMIT {
        return Err(to_typescript("a record nested deeper than the module follows"));
    }
    for c in &r.children {
        if c.ty != AUX
            && !solids::is_source_group(c)
            && !solids::is_selection_group(c)
            && !solids::is_wall_hole_group(c)
            && (SHOWS_3D.contains(&c.ty) || is_bare_surface(c.ty as u32, c.children.iter().map(|k| k.ty as u32)) || any_shown(c, depth + 1)?)
        {
            return Ok(true);
        }
    }
    Ok(false)
}

/// A copy of a record and everything it holds (a solid's look, which the textures' functions read as a record).
fn deep_copy<'a>(r: &SRec<'a>, depth: usize) -> R<SRec<'a>> {
    if depth > NEST_LIMIT {
        return Err(to_typescript("a record nested deeper than the module follows"));
    }
    Ok(SRec { ty: r.ty, data: r.data, has_next: r.has_next, children: r.children.iter().map(|c| deep_copy(c, depth + 1)).collect::<R<Vec<_>>>()?, parent: None })
}

/// model3d.ts's `compose` and `det3` are the body module's; the matrix of an object placed by another is its own frame.
fn compose(a: &Xf, b: &Xf) -> Xf {
    body::compose(a, b)
}

/// buildModel3d over one walk: the layers of `doc`, with the placements and resources given.
fn build_all(
    doc: &Doc,
    placements: Option<HashMap<usize, f64>>,
    (res, textures): (impl Into<Rc<Resources>>, Vec<Res>),
    max: f64,
    steps: f64,
    memo: &mut WalkMemo,
    xt: Option<HashMap<solids::Ptr, XtRef>>,
) -> R<(Vec<Mesh>, Vec<Queued>)> {
    memo.solids.for_settings(steps, max);
    let mut w = Walk::new(doc, forest_in(doc), res, textures, placements.map(Rc::new), max, steps);
    w.memo = std::mem::take(memo);
    w.xt = xt;
    let done = w.build_layers();
    *memo = std::mem::take(&mut w.memo);
    done?;
    Ok((std::mem::take(&mut w.st.out), std::mem::take(&mut w.queued)))
}

/// build_all for op 941: the same build, its layers' children kept apart (build_objects) in place of the meshes.
fn build_all_objects(
    doc: &Doc,
    placements: Option<HashMap<usize, f64>>,
    (res, textures): (impl Into<Rc<Resources>>, Vec<Res>),
    max: f64,
    steps: f64,
    memo: &mut WalkMemo,
    xt: Option<HashMap<solids::Ptr, XtRef>>,
) -> R<(Vec<KeptObj>, Vec<Queued>)> {
    memo.solids.for_settings(steps, max);
    let mut w = Walk::new(doc, forest_in(doc), res, textures, placements.map(Rc::new), max, steps);
    w.memo = std::mem::take(memo);
    w.xt = xt;
    let done = w.build_objects();
    *memo = std::mem::take(&mut w.memo);
    let objects = done?;
    Ok((objects, std::mem::take(&mut w.queued)))
}

/// The caller's Parasolid answers (op 940's fourth input): [{i: record index, f: faces | null | undefined}] for the bodies
/// the decoder has answered (a body with none is not decoded yet: queued), or None (undefined input) for a call that hands
/// uncovered bodies over.
fn xt_answers(v: &Value) -> R<Option<Vec<(usize, XtAns)>>> {
    let Some(items) = v.as_arr() else { return Ok(None) };
    let mut out = Vec::with_capacity(items.len());
    for it in items {
        let index = match it.get("i").as_f64() {
            Some(x) if x.fract() == 0.0 && x >= 0.0 => x as usize,
            _ => return Err("an answer's record is not a record index".into()),
        };
        let ans = match it.get("f") {
            Value::Undefined => XtAns::Undefined,
            Value::Null => XtAns::Null,
            f => XtAns::Faces(f.nums().ok_or_else(|| "a Parasolid answer that is not numbers".to_string())?),
        };
        out.push((index, ans));
    }
    Ok(Some(out))
}

/// A body the walk met undecoded, as the editor queues it (queueXt's arguments): op 940's `queued` and dxf_held.rs's op 1117.
pub(crate) fn queued_value(q: Queued) -> Value {
    Obj::new()
        .set("index", q.index as f64)
        .set("start", q.start as f64)
        .set("end", q.end as f64)
        .set("box", Obj::new().set("min", Value::Nums(q.min.to_vec())).set("max", Value::Nums(q.max.to_vec())))
        .set("area", q.area)
        .into()
}

/// op 941's answer: the children flat (a child with nothing in it costs a few numbers, not an object): index, outside,
/// meshCount, and placedCount (NO_PLACED for null) with their pairs in `placed`; every mesh in build order.
fn kept_answer(objects: Vec<KeptObj>, placements: Vec<(usize, f64)>, queued: Vec<Queued>) -> Value {
    let n = objects.len();
    let mut index = Vec::with_capacity(n);
    let mut outside = Vec::with_capacity(n);
    let mut mesh_count = Vec::with_capacity(n);
    let mut placed_count = Vec::with_capacity(n);
    let mut placed: Vec<f64> = Vec::new();
    let mut meshes: Vec<Value> = Vec::new();
    for o in objects {
        index.push(o.index as u32);
        outside.push(o.outside as u8);
        mesh_count.push(o.meshes.len() as u32);
        match o.placed {
            Some(p) => {
                placed_count.push(p.len() as u32);
                for (d, c) in p {
                    placed.push(d as f64);
                    placed.push(c);
                }
            }
            None => placed_count.push(NO_PLACED),
        }
        meshes.extend(o.meshes.into_iter().map(Mesh::into_value));
    }
    Obj::new()
        .set("index", Value::U32s(index))
        .set("outside", Value::Bytes(outside))
        .set("meshCount", Value::U32s(mesh_count))
        .set("placedCount", Value::U32s(placed_count))
        .set("placed", Value::F64s(placed))
        .set("meshes", Value::Arr(meshes))
        .set("placements", Value::Arr(placements.into_iter().map(|(d, n)| Value::Nums(vec![d as f64, n])).collect()))
        .set("queued", Value::Arr(queued.into_iter().map(queued_value).collect()))
        .into()
}

/// Slice 9l5's probe: what the walk holds, as numbers. 944 (the walk as 942): [the kept objects' bytes at the walk's end,
/// the caches the walk leaves held, meshes, the answer's f32 payload in bytes, queued]. 945 (the walk as 941, then the
/// whole answer encoded by format's to_bytes): the same four, then the encoded length and the allocation the encoder
/// took. Bytes are capacities times element sizes (estimates for the maps), not the wasm memory's doublings.
fn live_probe(op: u32, objects: Vec<KeptObj>, placements: &[(usize, f64)], queued: &[Queued], memo: &WalkMemo) -> R<Value> {
    let meshes: usize = objects.iter().map(|o| o.meshes.len()).sum();
    let payload: usize = objects.iter().flat_map(|o| o.meshes.iter()).map(Mesh::payload_bytes).sum();
    let objects_bytes = objects_live_bytes(&objects);
    let caches = memo.live_bytes();
    if op == 944 {
        return Ok(Value::Nums(vec![objects_bytes as f64, caches as f64, meshes as f64, payload as f64, queued.len() as f64, memo.solids.held_bytes() as f64, (memo.solids.sweeps.len() + memo.solids.extrudes.len()) as f64]));
    }
    let mut objects = objects;
    let out = kept_bytes(std::mem::take(&mut objects), placements, queued)?;
    Ok(Value::Nums(vec![objects_bytes as f64, caches as f64, meshes as f64, payload as f64, out.len() as f64, out.capacity() as f64]))
}

/// Where the answer's bytes go (slice 9l5): a count pass gives their exact size, then the write pass writes them into a
/// Vec of that size.
trait Sink {
    fn put(&mut self, b: &[u8]);
    /// Each number's 4 little-endian bytes, in order.
    fn put_f32s(&mut self, n: &[f32]);
}

struct Count(usize);

impl Sink for Count {
    fn put(&mut self, b: &[u8]) {
        self.0 += b.len();
    }

    fn put_f32s(&mut self, n: &[f32]) {
        self.0 += 4 * n.len();
    }
}

impl Sink for Vec<u8> {
    fn put(&mut self, b: &[u8]) {
        self.extend_from_slice(b);
    }

    fn put_f32s(&mut self, n: &[f32]) {
        // the room at once, then each number into its 4 bytes (a loop the compiler makes a copy of, not 4-byte appends)
        let at = self.len();
        self.resize(at + 4 * n.len(), 0);
        for (b, x) in self[at..].chunks_exact_mut(4).zip(n) {
            b.copy_from_slice(&x.to_le_bytes());
        }
    }
}

/// format's byte writer (value.rs's write_in), for the answer Value kept_answer builds: the same tags, the same keys
/// and shapes numbered as write_in numbers them (a key's text the first time, its number after; an object's key list
/// as 18 and its keys the first time, then its shape's number as 19), so the same bytes as to_bytes gives. The mesh's
/// Value is never built.
struct AnswerWriter<'s, S: Sink> {
    out: &'s mut S,
    keys: HashMap<&'static str, u32>,
    shapes: HashMap<Vec<&'static str>, u32>,
    /// a mesh's shape number by which of its optional keys it has (mesh's bits), once header has numbered it
    mesh_shapes: [Option<u32>; 128],
    /// the strings the answer keeps (tags 21 and 22), decided as write_in decides them
    strs: rodeo_format::value::KeptStrs<String>,
}

impl<'s, S: Sink> AnswerWriter<'s, S> {
    fn new(out: &'s mut S) -> Self {
        AnswerWriter { out, keys: HashMap::new(), shapes: HashMap::new(), mesh_shapes: [None; 128], strs: Default::default() }
    }

    fn tag(&mut self, t: u8) {
        self.out.put(&[t]);
    }

    fn u32(&mut self, n: usize) {
        self.out.put(&(n as u32).to_le_bytes());
    }

    fn text(&mut self, s: &str) {
        self.u32(s.len());
        self.out.put(s.as_bytes());
    }

    /// An object's header: its key list, as text the first time and as its shape's number after.
    fn header(&mut self, list: &[&'static str]) {
        if let Some(&shape) = self.shapes.get(list) {
            self.tag(19);
            self.u32(shape as usize);
            return;
        }
        self.tag(18);
        self.u32(list.len());
        for &k in list {
            match self.keys.get(k) {
                Some(&id) => self.out.put(&(0x8000_0000 | id).to_le_bytes()),
                None => {
                    let id = self.keys.len() as u32;
                    self.keys.insert(k, id);
                    self.text(k);
                }
            }
        }
        let shape = self.shapes.len() as u32;
        self.shapes.insert(list.to_vec(), shape);
    }

    fn num(&mut self, n: f64) {
        if n.fract() == 0.0 && (-2147483648.0..=2147483647.0).contains(&n) && !(n == 0.0 && n.is_sign_negative()) {
            self.tag(17);
            self.out.put(&(n as i32).to_le_bytes());
        } else {
            self.tag(4);
            self.out.put(&n.to_le_bytes());
        }
    }

    fn bool(&mut self, b: bool) {
        self.tag(if b { 3 } else { 2 });
    }

    /// A string as write_in writes it: by number when kept (22), kept the second time (21), else in full (5).
    fn str(&mut self, s: &str) {
        use rodeo_format::value::StrWire;
        match self.strs.decide(s, |k| {
            k.clear();
            k.push_str(s);
        }) {
            StrWire::Full => {
                self.tag(5);
                self.text(s);
            }
            StrWire::Keep => {
                self.tag(21);
                self.text(s);
            }
            StrWire::Again(n) => {
                self.tag(22);
                self.u32(n as usize);
            }
        }
    }

    fn nums(&mut self, n: &[f64]) {
        self.tag(9);
        self.u32(n.len());
        for x in n {
            self.out.put(&x.to_le_bytes());
        }
    }

    fn f32s(&mut self, n: &[f32]) {
        self.tag(10);
        self.u32(n.len());
        self.out.put_f32s(n);
    }

    /// A texture clamp: clamp_value's object, { u, v } of two flags (any other Value is handed to the TypeScript).
    fn clamp(&mut self, v: &Value) -> R<()> {
        match v {
            Value::Obj(kv) if kv.len() == 2 && kv[0].0 == "u" && kv[1].0 == "v" => match (&kv[0].1, &kv[1].1) {
                (Value::Bool(u), Value::Bool(w)) => {
                    self.header(&["u", "v"]);
                    self.bool(*u);
                    self.bool(*w);
                    Ok(())
                }
                _ => Err(to_typescript("a texture clamp that is not two flags")),
            },
            _ => Err(to_typescript("a texture clamp that is not u and v")),
        }
    }

    /// One mesh as into_value gives it: its keys in that order, the optional ones when they are set.
    fn mesh(&mut self, m: &Mesh) -> R<()> {
        let mut list = ["objectId", "layerId", "classIndex", "triangles", "edges", "color", "opacity", "texture", "", "", "", "", "", "", ""];
        let mut n = 8;
        let mut bits = 0usize;
        for (bit, (on, key)) in [
            (m.texture_part.is_some(), "texturePart"),
            (m.part_id.is_some(), "partId"),
            (m.insert_id.is_some(), "insertId"),
            (m.instance.is_some(), "instance"),
            (m.uvs.is_some(), "uvs"),
            (m.clamp.is_some(), "textureClamp"),
            (m.recessed, "recessed"),
        ]
        .into_iter()
        .enumerate()
        {
            if on {
                list[n] = key;
                n += 1;
                bits |= 1 << bit;
            }
        }
        // the key list's shape number, kept by its bits once numbered: header's lookup hashes every key each time
        match self.mesh_shapes[bits] {
            Some(shape) => {
                self.tag(19);
                self.u32(shape as usize);
            }
            None => {
                self.header(&list[..n]);
                self.mesh_shapes[bits] = self.shapes.get(&list[..n]).copied();
            }
        }
        self.str(&m.object_id);
        self.str(&m.layer_id);
        self.num(m.class_index);
        self.f32s(&m.triangles);
        self.f32s(&m.edges);
        self.str(&m.color);
        self.num(m.opacity);
        self.num(m.texture);
        if let Some(t) = m.texture_part {
            self.num(t);
        }
        if let Some(s) = &m.part_id {
            self.str(s);
        }
        if let Some(s) = &m.insert_id {
            self.str(s);
        }
        if let Some(i) = &m.instance {
            self.header(&["id", "symbol", "matrix"]);
            self.str(&i.id);
            self.num(i.symbol);
            self.nums(&i.matrix);
        }
        if let Some(u) = &m.uvs {
            self.f32s(u);
        }
        if let Some(c) = &m.clamp {
            self.clamp(c)?;
        }
        if m.recessed {
            self.bool(true);
        }
        Ok(())
    }
}

/// The answer kept_answer builds, written by AnswerWriter: the same bytes as to_bytes of it. The write pass takes each
/// object's meshes off it and frees each as it is written, so the walk's arrays leave as the answer fills.
fn answer_body<S: Sink>(w: &mut AnswerWriter<S>, objects: &mut [KeptObj], placements: &[(usize, f64)], queued: &[Queued], drain: bool) -> R<()> {
    w.header(&["index", "outside", "meshCount", "placedCount", "placed", "meshes", "placements", "queued"]);
    let n = objects.len();
    w.tag(13);
    w.u32(n);
    for o in objects.iter() {
        w.out.put(&(o.index as u32).to_le_bytes());
    }
    w.tag(8);
    w.u32(n);
    for o in objects.iter() {
        w.out.put(&[o.outside as u8]);
    }
    w.tag(13);
    w.u32(n);
    for o in objects.iter() {
        w.u32(o.meshes.len());
    }
    w.tag(13);
    w.u32(n);
    for o in objects.iter() {
        w.u32(match &o.placed {
            Some(p) => p.len(),
            None => NO_PLACED as usize,
        });
    }
    let pairs: usize = objects.iter().map(|o| o.placed.as_ref().map_or(0, |p| 2 * p.len())).sum();
    w.tag(11);
    w.u32(pairs);
    for o in objects.iter() {
        for (d, c) in o.placed.iter().flatten() {
            w.out.put(&(*d as f64).to_le_bytes());
            w.out.put(&c.to_le_bytes());
        }
    }
    let total: usize = objects.iter().map(|o| o.meshes.len()).sum();
    w.tag(6);
    w.u32(total);
    for o in objects.iter_mut() {
        if drain {
            for m in std::mem::take(&mut o.meshes) {
                w.mesh(&m)?;
            }
        } else {
            for m in &o.meshes {
                w.mesh(m)?;
            }
        }
    }
    w.tag(6);
    w.u32(placements.len());
    for &(d, c) in placements {
        w.nums(&[d as f64, c]);
    }
    w.tag(6);
    w.u32(queued.len());
    for q in queued {
        w.header(&["index", "start", "end", "box", "area"]);
        w.num(q.index as f64);
        w.num(q.start as f64);
        w.num(q.end as f64);
        w.header(&["min", "max"]);
        w.nums(&q.min);
        w.nums(&q.max);
        w.num(q.area);
    }
    Ok(())
}

/// The answer's bytes (slice 9l5): exactly to_bytes of kept_answer, in an exact-sized Vec, the meshes freed as written.
fn kept_bytes(mut objects: Vec<KeptObj>, placements: &[(usize, f64)], queued: &[Queued]) -> R<Vec<u8>> {
    let mut count = Count(0);
    answer_body(&mut AnswerWriter::new(&mut count), &mut objects, placements, queued, false)?;
    let mut out: Vec<u8> = Vec::with_capacity(count.0);
    answer_body(&mut AnswerWriter::new(&mut out), &mut objects, placements, queued, true)?;
    debug_assert_eq!(out.len(), count.0);
    Ok(out)
}

fn mesh_list(v: Vec<Mesh>) -> Value {
    Value::Arr(v.into_iter().map(Mesh::into_value).collect())
}

/// objectTriangles(doc, r) of each record in `recs` on the held drawing `id` (op 964's walk, its own fresh context per
/// record), handed to `f` record by record: the runs' triangles (9 numbers each), without their owners. Used by
/// model_reads.rs (heightsOf, symbolPlan). `answers` are the caller's Parasolid answers for bodies it knows of (op 940's
/// input), and what it gives back is every body the walks met without one (queued_value's), for the caller to answer
/// or queue. The held drawing's walk memo is shared with op 940's: its caches are pure, keyed by the records' bytes.
pub(crate) fn object_runs_of(id: f64, recs: &dyn Fn(&Doc) -> Vec<usize>, answers: &Value, max: f64, steps: f64, f: &mut dyn FnMut(Vec<f64>)) -> R<Vec<Value>> {
    let answers = match answers {
        Value::Undefined | Value::Null => Some(Vec::new()),
        v => xt_answers(v)?,
    };
    let mut memo = crate::held_doc::take_memo(id)?;
    memo.solids.for_settings(steps, max);
    let done = with_doc(id, |doc| {
        let mut w = Walk::new(doc, forest_in(doc), Resources::default(), Vec::new(), None, max, steps);
        w.memo = std::mem::take(&mut memo);
        w.xt = xt_map(&doc.tree.data, &answers)?;
        w.requeue = true;
        let mut walked = || -> R<()> {
            for r in recs(doc) {
                for (_, t) in w.object_triangles(r)? {
                    f(t);
                }
            }
            Ok(())
        };
        let out = walked();
        memo = std::mem::take(&mut w.memo);
        out?;
        Ok(std::mem::take(&mut w.queued).into_iter().map(queued_value).collect())
    });
    crate::held_doc::put_memo(id, memo);
    done
}

/// buildModelTree of the held drawing `id` (model3dTree: { symbols, objects }), with the caller's Parasolid answers,
/// triangle limit `max` and turn steps `steps`, and the bodies it queued (as object_runs_of gives them: the caller answers
/// those it knows in a second call and queues the rest). The walk's memo is the one the 3D build and model_reads.rs share.
pub(crate) fn held_tree(id: f64, answers: &Value, max: f64, steps: f64) -> R<(Value, Vec<Value>)> {
    let answers = match answers {
        Value::Undefined | Value::Null => Some(Vec::new()),
        v => xt_answers(v)?,
    };
    let mut memo = crate::held_doc::take_memo(id)?;
    memo.solids.for_settings(steps, max);
    let done = with_doc(id, |doc| {
        let (res, textures) = resources_in(doc)?;
        let mut w = Walk::new(doc, forest_in(doc), res, textures, None, max, steps);
        w.memo = std::mem::take(&mut memo);
        w.xt = xt_map(&doc.tree.data, &answers)?;
        w.requeue = true;
        w.tree = Some(Box::default());
        let out = w.tree_layers();
        memo = std::mem::take(&mut w.memo);
        out?;
        let queued: Vec<Value> = std::mem::take(&mut w.queued).into_iter().map(queued_value).collect();
        let Some(mut t) = w.tree.take() else { return Err("the tree is gone".into()) };
        let symbols: Vec<(String, usize)> = std::mem::take(&mut t.symbols);
        let objects: Vec<usize> = std::mem::take(&mut t.objects);
        let symbols: Vec<Value> = symbols.into_iter().map(|(name, n)| Obj::new().set("name", name).set("content", tree_node_value(&mut t.nodes, n)).into()).collect();
        let objects: Vec<Value> = objects.into_iter().map(|n| tree_node_value(&mut t.nodes, n)).collect();
        Ok((Obj::new().set("symbols", Value::Arr(symbols)).set("objects", Value::Arr(objects)).into(), queued))
    });
    crate::held_doc::put_memo(id, memo);
    done
}

fn num_arg(input: &Value, i: usize, what: &str) -> R<f64> {
    input.at(i).as_f64().ok_or_else(|| format!("{what} is not a number"))
}

fn index_arg(input: &Value, i: usize, what: &str) -> R<usize> {
    let x = num_arg(input, i, what)?;
    if x.fract() != 0.0 || x < 0.0 {
        return Err(format!("{what} is not a record index"));
    }
    Ok(x as usize)
}

/// The module's operations 940, 941 and 962 to 966 (see the list above).
/// The layers' meshes of the held drawing `id`, as the editor's doc.model3d() gives them (operation 940's build, with the
/// caller's turn steps `steps`, triangle limit `max` and Parasolid answers `answers`), and the bodies it queued: those the
/// caller must answer first (empty when it has every body's answer). dxf_held.rs's 3D model reads them.
pub(crate) fn held_meshes(id: f64, max: f64, steps: f64, answers: &Value) -> R<(Vec<Mesh>, Vec<Queued>)> {
    let answers = xt_answers(answers)?;
    let mut memo = crate::held_doc::take_memo(id)?;
    let built = with_walk_doc(id, |doc, placements| {
        let placements: HashMap<usize, f64> = placements.into_iter().collect();
        let xt = xt_map(&doc.tree.data, &answers)?;
        build_all(doc, Some(placements), resources_in(doc)?, max, steps, &mut memo, xt)
    });
    crate::held_doc::put_memo(id, memo);
    built
}

/// buildSymbolModel3d for one definition (the record `def`): the walk of its children with no layer and no placements, as
/// build_layers walks a layer's children, in the definition's own frame.
fn build_symbol(
    doc: &Doc,
    def: usize,
    (res, textures): (impl Into<Rc<Resources>>, Vec<Res>),
    max: f64,
    steps: f64,
    memo: &mut WalkMemo,
    xt: Option<HashMap<solids::Ptr, XtRef>>,
) -> R<(Vec<Mesh>, Vec<Queued>)> {
    memo.solids.for_settings(steps, max);
    let mut w = Walk::new(doc, forest_in(doc), res, textures, None, max, steps);
    w.memo = std::mem::take(memo);
    w.xt = xt;
    w.tc.set_texture(-1.0);
    w.st = fresh_st(false);
    let done = w.rec(def).and_then(|r| w.walk(def, r, &IDENTITY, None));
    *memo = std::mem::take(&mut w.memo);
    done?;
    Ok((std::mem::take(&mut w.st.out), std::mem::take(&mut w.queued)))
}

/// The meshes of the symbol definition `index` of the held drawing `id` (buildSymbolModel3d, with the editor's turn steps,
/// triangle limit and Parasolid answers as held_meshes takes them), or None when the drawing has no such definition.
pub(crate) fn held_symbol_meshes(id: f64, index: u32, max: f64, steps: f64, answers: &Value) -> R<Option<(Vec<Mesh>, Vec<Queued>)>> {
    let answers = xt_answers(answers)?;
    let mut memo = crate::held_doc::take_memo(id)?;
    let built = with_walk_doc(id, |doc, _| {
        let Some(&def) = doc.symbol_of.get(&index) else { return Ok(None) };
        let xt = xt_map(&doc.tree.data, &answers)?;
        build_symbol(doc, def, resources_in(doc)?, max, steps, &mut memo, xt).map(Some)
    });
    crate::held_doc::put_memo(id, memo);
    built
}

/// The lights of the held drawing `id` (lights3d's list, as held_lights.rs reads it), in design-layer order.
pub(crate) fn held_lights(id: f64) -> R<Vec<Value>> {
    with_walk_doc(id, |doc, _| crate::held_lights::lights_of(doc))
}

pub fn call(op: u32, input: &Value) -> R<Value> {
    let id = num_arg(input, 0, "the held id")?;
    match op {
        940 => {
            let max = num_arg(input, 1, "the triangle limit")?;
            let steps = num_arg(input, 2, "the turn steps")?;
            // input[3]: the Parasolid answers (see xt_answers); the held drawing's caches come in and go back out
            let answers = xt_answers(input.at(3))?;
            let mut memo = crate::held_doc::take_memo(id)?;
            let built = with_walk_doc(id, |doc, placements| {
                let placements: HashMap<usize, f64> = placements.into_iter().collect();
                let xt = xt_map(&doc.tree.data, &answers)?;
                let (meshes, queued) = build_all(doc, Some(placements), resources_in(doc)?, max, steps, &mut memo, xt)?;
                Ok(Obj::new().set("meshes", mesh_list(meshes)).set("queued", Value::Arr(queued.into_iter().map(queued_value).collect())).into())
            });
            crate::held_doc::put_memo(id, memo);
            built
        }
        943 => {
            // the held Doc alone (slice 9l4's memory probe: the mirror and Doc's peak, no walk): the record count out
            with_walk_doc(id, |doc, _| Ok(Value::Num(doc.tree.data.len() as f64)))
        }
        941 | 942 => {
            let max = num_arg(input, 1, "the triangle limit")?;
            let steps = num_arg(input, 2, "the turn steps")?;
            let answers = xt_answers(input.at(3))?;
            let mut memo = crate::held_doc::take_memo(id)?;
            let built = with_walk_doc(id, |doc, placements| {
                let map: HashMap<usize, f64> = placements.iter().copied().collect();
                let xt = xt_map(&doc.tree.data, &answers)?;
                let (objects, queued) = build_all_objects(doc, Some(map), resources_in(doc)?, max, steps, &mut memo, xt)?;
                if op == 942 {
                    // the walk alone (vwxModel3dBuildWasm.check.ts's timings split op 941): its counts out in place of the answer
                    let meshes: usize = objects.iter().map(|o| o.meshes.len()).sum();
                    return Ok(Value::Nums(vec![objects.len() as f64, meshes as f64, queued.len() as f64]));
                }
                // the answer's bytes go out as they are: JavaScript decodes them from the module's memory
                Ok(rodeo_format::wasm::encoded(kept_bytes(objects, &placements, &queued)?))
            });
            crate::held_doc::put_memo(id, memo);
            built
        }
        944..=946 => {
            // slice 9l5's probes, not routes: the walk's (944) and the whole answer's (945) live bytes, and the answer's
            // bytes by the old encoder (946: format's to_bytes of kept_answer, the comparison's side); see live_probe
            let max = num_arg(input, 1, "the triangle limit")?;
            let steps = num_arg(input, 2, "the turn steps")?;
            let answers = xt_answers(input.at(3))?;
            let mut memo = crate::held_doc::take_memo(id)?;
            let built = with_walk_doc(id, |doc, placements| {
                let map: HashMap<usize, f64> = placements.iter().copied().collect();
                let xt = xt_map(&doc.tree.data, &answers)?;
                let (objects, queued) = build_all_objects(doc, Some(map), Resources::of(walk_resources(doc)?), max, steps, &mut memo, xt)?;
                if op == 946 {
                    return Ok(Value::Bytes(rodeo_format::value::to_bytes(&kept_answer(objects, placements, queued))));
                }
                live_probe(op, objects, &placements, &queued, &memo)
            });
            crate::held_doc::put_memo(id, memo);
            built
        }
        962 => with_doc(id, |doc| {
            let fills: HashMap<u32, Fill> = walk_resources(doc)?.fills.into_iter().collect();
            let mut out = Vec::with_capacity(doc.tree.data.len());
            for i in 0..doc.tree.data.len() {
                let a = doc.attrs_of(i)?;
                out.push(Value::Str(fill_colour(doc, &fills, a.as_ref())));
            }
            Ok(Value::Arr(out))
        }),
        963 => {
            let r = index_arg(input, 1, "the record")?;
            let max = num_arg(input, 2, "the triangle limit")?;
            let steps = num_arg(input, 3, "the turn steps")?;
            with_doc(id, |doc| mapping_box_value(doc, r, max, steps))
        }
        964 => {
            let r = index_arg(input, 1, "the record")?;
            let max = num_arg(input, 2, "the triangle limit")?;
            let steps = num_arg(input, 3, "the turn steps")?;
            with_doc(id, |doc| {
                let mut w = Walk::new(doc, forest_in(doc), Resources::default(), Vec::new(), None, max, steps);
                let runs = w.object_triangles(r)?;
                Ok(Value::Arr(
                    runs.into_iter().map(|(owner, t)| Obj::new().set("owner", owner as f64).set("triangles", Value::F64s(t)).into()).collect(),
                ))
            })
        }
        965 => {
            let layer = index_arg(input, 1, "the layer")?;
            let obj = index_arg(input, 2, "the object")?;
            let max = num_arg(input, 3, "the triangle limit")?;
            let steps = num_arg(input, 4, "the turn steps")?;
            with_all(id, |doc, placements| {
                let (res, textures) = resources_in(doc)?;
                let mut w = Walk::new(doc, forest_in(doc), res, textures, Some(placements), max, steps);
                let lr = w.rec(layer)?;
                w.st.layer_id = w.guid(layer);
                let t = tex::walk_texture_of(w.tc.doc_ref(), lr, -1.0)?;
                w.tc.set_texture(t);
                w.walk_children(lr, Some(layer), &IDENTITY, None, Some(obj))?;
                Ok(mesh_list(std::mem::take(&mut w.st.out)))
            })
        }
        966 => {
            let owner = index_arg(input, 1, "the owner")?;
            let g = geo_of_value(input.at(2))?;
            let mv = input.at(3).nums().ok_or_else(|| "the matrix is not numbers".to_string())?;
            if mv.len() != 12 {
                return Err("the matrix is 12 numbers".into());
            }
            let m: Xf = [mv[0], mv[1], mv[2], mv[3], mv[4], mv[5], mv[6], mv[7], mv[8], mv[9], mv[10], mv[11]];
            with_doc(id, |doc| {
                let (res, textures) = resources_in(doc)?;
                let mut w = Walk::new(doc, forest_in(doc), res, textures, None, f64::INFINITY, 1.0);
                let on = w.rec(owner)?;
                w.emit(g, &m, owner, on, "probe")?;
                Ok(mesh_list(std::mem::take(&mut w.st.out)))
            })
        }
        _ => Err(format!("no walk operation {op}")),
    }
}

/// mappingBox(doc, r): the box of the object's faces in the frame its mapping is measured in (null when it has none).
fn mapping_box_value(doc: &Doc, r: usize, max: f64, steps: f64) -> R<Value> {
    let mut w = Walk::new(doc, forest_in(doc), Resources::default(), Vec::new(), None, max, steps);
    let bx = tex::walk_box(true, [f64::INFINITY; 3], [f64::NEG_INFINITY; 3]);
    w.tc.set_box(Some(bx));
    w.box_rec = Some(r);
    w.st.raw = Some(Vec::new());
    let fake = fake_parent();
    w.walk_children(&fake, None, &IDENTITY, Some(""), Some(r))?;
    let (lo, hi) = w.tc.take_box().map(|b| b.bounds()).unwrap_or(([f64::NAN; 3], [f64::NAN; 3]));
    if !lo.iter().all(|x| x.is_finite()) || !hi.iter().all(|x| x.is_finite()) {
        return Ok(Value::Null);
    }
    Ok(Obj::new().set("min", Value::Nums(lo.to_vec())).set("max", Value::Nums(hi.to_vec())).into())
}
