//! model3d.ts's textures section in Rust, step for step (slice 9c of the vwx port): the TDMD texture records, the UV maps of
//! meshes and 3D polygons, the box, plane and fit mappings, and the texture a body shows. The TypeScript section is
//! "textures" in ../../src/model3d.ts (tdmdInt through componentTexture).
//!
//! Probe operations (the input is an array, its items the function's arguments in order, one dispatch arm in lib.rs):
//!  720  tdmdInt(owner, kind, key)                 -> number | null
//!  721  tdmdRec(owner, kind)                      -> Uint8Array | null
//!  722  tdmdValues(d, key)                        -> {type, count, at} | null
//!  723  tdmdInts(d, key)                          -> number[]
//!  724  tdmdF64s(d, key)                          -> number[]
//!  725  unit(a)                                   -> number[] | null
//!  726  meshUvMap(r)                              -> {texture, uvs, faceParts, clamp} | null
//!  727  planeUvs(ctx, r, tris)                    -> Float64Array | null
//!  728  fitsParent(doc, parent, r)                -> boolean
//!  729  fitUvs(r, tris)                           -> Float64Array | null
//!  730  boxMappedUvs(tris, place, imageSize, aspect) -> Float64Array
//!  731  lowerCornerOf(tris)                       -> number[]
//!  732  upperCornerOf(tris)                       -> number[]
//!  733  clampOf(part)                             -> {u, v} | undefined
//!  734  clampFields(part | undefined)             -> {} | {textureClamp}
//!  735  overallPart(r)                            -> TexturePart | undefined
//!  736  noteBox(ctx, c, tris)                     -> {min, max} | null   (ctx.boxOf after the call)
//!  737  partUvs(ctx, part, texture, tris, boxMin, boxMax, outline) -> Float64Array | null
//!  738  resolvePart(ctx, owner, part, overall)    -> number
//!  739  meshFaceTextures(ctx, c, ids, overall)    -> {texture, part}[] | undefined
//!  740  partOfCap(tris, t, zlo, zhi)              -> number
//!  741  texturedPieces(ctx, c, g)                 -> {pieces, box}
//!  742  overallUvs(ctx, c, g)                     -> {result, box}
//!  743  polyPartUvs(ctx, c, tris)                 -> {result, box}
//!  744  polyFrame(r)                              -> {o, x, y, z} | null
//!  745  ownTexture(r)                             -> number | null
//!  746  classTextureOf(doc, r)                    -> number
//!  747  textureOf(doc, r, inherited)              -> number
//!  748  componentTexture(doc, slab, body, textures) -> number
//!  749  texturedPiecesList(items)                 -> per item: the pieces (timing: one call over a list)
//!  750  fitUvsList(items)                         -> per item: the fitUvs result (timing)
//!
//! Inputs. A record is a plain object {type, data, hasNext, children, parent} (hasNext, children and parent may be left
//! out), read as model3d_solids' SRec. The document is {classes: [{index, data}]}: the class records by name index
//! (classRecs; a later entry with the same index wins, as Map.set does). The resources (ctx.textures) are a list of
//! {key, imageSize, imagePixels}, with imageSize and imagePixels left out when the resource has none. ctx is
//! {doc, textures, look, texture, boxOf}: look is a record or left out (ctx.look), texture the inherited texture
//! number, boxOf {own, min, max} or left out, where own says that the box's record is the record being measured.
//! A body geometry g is {triangles, edges, uvs?, ...} as the TypeScript's BodyGeometry; the pieces and results that
//! change it are built with the keys in the TypeScript's order (a spread keeps a key's place, as Obj::put does).
//! Where the TypeScript holds a Map (classRecs, ctx.textures, a part list by id) the lookups take the last entry set,
//! and `has` and `get` find an entry by SameValueZero.

use crate::dview;
use crate::model3d_solids::{aux_tag_is, tdmd_rec, SRec};
use crate::texcoords::{cap_of, map_uvs, MapSpec};
use crate::texmap::{dict_for_walk, holds_part, is_texture_dict, read_texture_parts};
use crate::types::{field, items, num, truthy};
use rodeo_format::{js, Obj, Value};

const AUX: f64 = 76.0;
const TDMD_BASE: usize = 0x60;
const TDMD_KIND: usize = 0x56;
const TDMD_DIR: usize = 0x5a;
const TD_I32: u16 = 8;
const TD_F64: u16 = 6;
const TEXTURE_KEY: f64 = 3.0;
const MAPPING_KEY: f64 = 5.0;
const PLACE_KEY: f64 = 6.0;
const AXES_KEY: f64 = 7.0;
const PLANE_MAPPING: f64 = 0.0;
const UV_MAPPING: f64 = 5.0;
const FIT_MAPPING: f64 = 6.0;
const UV_KEY: f64 = 2.0;
const FACE_PART_KEY: f64 = 3.0;
const MESH: f64 = 40.0;
const MESH_FACE: f64 = 41.0;
const SLAB: f64 = 71.0;
const EXTRUDE: f64 = 24.0;
const MULTI_EXTRUDE: f64 = 38.0;
const OVERALL: f64 = 3.0;
const TEXTURE_NONE: f64 = 0.0;
const TEXTURE_BY_CLASS: f64 = -1.0;
const POLY3D_COUNT: usize = 0xd0;
const POLY3D_VERTS: usize = 0xd2;
const CLASS_TEXTURE: usize = 0x9e;
const CLASS_INDEX: usize = 0x20;
const DCEP_KEY: f64 = 0.0;

// ---- small readers (the TypeScript's bytes.ts; a read past the end throws its RangeError) ----------------------------

/// A 4-character tag at `at`, as the TypeScript's String.fromCharCode gives it (the bytes as characters).
fn four_cc_is(d: &[u8], at: usize, kind: &str) -> bool {
    kind.len() == 4 && d[at..at + 4] == *kind.as_bytes()
}

/// u16 at a position already known to lie in the data.
fn u16_in(d: &[u8], at: usize) -> u16 {
    u16::from_le_bytes([d[at], d[at + 1]])
}

fn u32_in(d: &[u8], at: usize) -> u32 {
    u32::from_le_bytes([d[at], d[at + 1], d[at + 2], d[at + 3]])
}

fn i32_in(d: &[u8], at: usize) -> i32 {
    i32::from_le_bytes([d[at], d[at + 1], d[at + 2], d[at + 3]])
}

fn f64_in(d: &[u8], at: usize) -> f64 {
    let mut b = [0u8; 8];
    b.copy_from_slice(&d[at..at + 8]);
    f64::from_le_bytes(b)
}

/// JavaScript's `key` test for a Map or a `===` on a record key: the number as a 16-bit key, never NaN.
fn key_matches(stored: u16, key: f64) -> bool {
    stored as f64 == key
}

// ---- the TDMD records ---------------------------------------------------------------------------------------------

/// tdmdInt: the first i32 under `key` in the object's TDMD record of the given kind, or None (a value that is not one
/// i32, or no record or key).
fn tdmd_int(owner: &SRec, kind: &str, key: f64) -> Option<f64> {
    for c in &owner.children {
        let d = c.data;
        if c.ty != AUX || !aux_tag_is(d, b"TDMD") || d.len() < TDMD_BASE {
            continue;
        }
        if !four_cc_is(d, TDMD_KIND, kind) {
            continue;
        }
        let n = u16_in(d, TDMD_DIR) as usize;
        for i in 0..n {
            let e = TDMD_BASE + 6 * i;
            if e + 6 > d.len() {
                break;
            }
            if !key_matches(u16_in(d, e), key) {
                continue;
            }
            let at = TDMD_BASE as u64 + u32_in(d, e + 2) as u64;
            if at + 10 > d.len() as u64 {
                return None;
            }
            let at = at as usize;
            if u16_in(d, at) != TD_I32 || u32_in(d, at + 2) < 1 {
                return None;
            }
            return Some(i32_in(d, at + 6) as f64);
        }
    }
    None
}

/// tdmdValues' result: the value's type, its count and where its first byte lies.
struct Vals {
    ty: u16,
    count: usize,
    at: usize,
}

/// tdmdValues: the values under `key` in a TDMD record (their type, count and where the first starts); None when it has none.
fn tdmd_values(d: &[u8], key: f64) -> Result<Option<Vals>, String> {
    let n = dview::u16(d, TDMD_DIR)? as usize;
    for i in 0..n {
        let e = TDMD_BASE + 6 * i;
        if e + 6 > d.len() {
            break;
        }
        if !key_matches(u16_in(d, e), key) {
            continue;
        }
        let at = TDMD_BASE as u64 + u32_in(d, e + 2) as u64;
        if at + 6 > d.len() as u64 {
            return Ok(None);
        }
        let at = at as usize;
        let ty = u16_in(d, at);
        let count = u32_in(d, at + 2) as u64;
        let size: u64 = if ty == TD_I32 {
            4
        } else if ty == TD_F64 {
            8
        } else {
            1
        };
        return Ok(if at as u64 + 6 + size * count <= d.len() as u64 { Some(Vals { ty, count: count as usize, at: at + 6 }) } else { None });
    }
    Ok(None)
}

/// tdmdInts: the i32s under `key` in a TDMD record (one per texture part), or none.
fn tdmd_ints(d: &[u8], key: f64) -> Result<Vec<f64>, String> {
    Ok(match tdmd_values(d, key)? {
        Some(v) if v.ty == TD_I32 => (0..v.count).map(|i| i32_in(d, v.at + 4 * i) as f64).collect(),
        _ => Vec::new(),
    })
}

/// tdmdF64s: the f64s under `key` in a TDMD record, or none.
fn tdmd_f64s(d: &[u8], key: f64) -> Result<Vec<f64>, String> {
    Ok(match tdmd_values(d, key)? {
        Some(v) if v.ty == TD_F64 => (0..v.count).map(|i| f64_in(d, v.at + 8 * i)).collect(),
        _ => Vec::new(),
    })
}

// ---- vectors ------------------------------------------------------------------------------------------------------

type V3 = [f64; 3];

fn sub(a: V3, b: V3) -> V3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

fn dot(a: V3, b: V3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

fn cross(a: V3, b: V3) -> V3 {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

/// unit: `a` scaled to length 1, or None when it has (almost) none.
fn unit(a: V3) -> Option<V3> {
    let len = js::hypot3(a[0], a[1], a[2]);
    if len > 1e-9 {
        Some([a[0] / len, a[1] / len, a[2] / len])
    } else {
        None
    }
}

/// A Float64Array's length for a count of items: `new Float64Array(x)` truncates a fraction.
fn f64_len(x: f64) -> usize {
    x.trunc() as usize
}

/// `tris` read as numbers (a Float64Array crosses as F64s, a plain list as Nums).
fn nums_of(v: &Value, what: &str) -> Result<Vec<f64>, String> {
    v.nums().ok_or_else(|| format!("{what} is not a list of numbers"))
}

fn corner_lo(tris: &[f64]) -> V3 {
    let mut lo = [f64::INFINITY; 3];
    let mut i = 0;
    while i + 2 < tris.len() {
        lo[0] = js::min(lo[0], tris[i]);
        lo[1] = js::min(lo[1], tris[i + 1]);
        lo[2] = js::min(lo[2], tris[i + 2]);
        i += 3;
    }
    lo
}

fn corner_hi(tris: &[f64]) -> V3 {
    let mut hi = [f64::NEG_INFINITY; 3];
    let mut i = 0;
    while i + 2 < tris.len() {
        hi[0] = js::max(hi[0], tris[i]);
        hi[1] = js::max(hi[1], tris[i + 1]);
        hi[2] = js::max(hi[2], tris[i + 2]);
        i += 3;
    }
    hi
}

/// (corner_lo, corner_hi) in one pass: each axis takes the same values in the same order, so the same corners.
fn corners(tris: &[f64]) -> (V3, V3) {
    let mut lo = [f64::INFINITY; 3];
    let mut hi = [f64::NEG_INFINITY; 3];
    let mut i = 0;
    while i + 2 < tris.len() {
        for k in 0..3 {
            lo[k] = js::min(lo[k], tris[i + k]);
            hi[k] = js::max(hi[k], tris[i + k]);
        }
        i += 3;
    }
    (lo, hi)
}

/// Math.min over an index read past a list's end (undefined: NaN).
fn at_or_nan(v: &[f64], i: usize) -> f64 {
    v.get(i).copied().unwrap_or(f64::NAN)
}

/// A subarray of `v` from `s` to `e`, each bound clamped to the list.
fn sub_slice(v: &[f64], s: usize, e: usize) -> &[f64] {
    let s = s.min(v.len());
    let e = e.min(v.len()).max(s);
    &v[s..e]
}

// ---- parts, records and the document -------------------------------------------------------------------------------

/// The owner type `readTextureParts` compares: an integer type, or a value no comparison matches.
fn owner_u32(ty: f64) -> u32 {
    if ty.fract() == 0.0 && (0.0..=4294967295.0).contains(&ty) {
        ty as u32
    } else {
        u32::MAX
    }
}

fn getv<'a>(o: &'a Obj, k: &str) -> &'a Value {
    o.get(k).unwrap_or(&Value::Undefined)
}

/// A TexturePart (texmap.ts): read by readTextureParts, which the crate shares; `raw` is the object as it was read,
/// the value overallPart gives back.
#[derive(Clone)]
pub struct Part {
    /// the object readTextureParts gave (op 735 answers it); None for a Part made from the table's row (from_row)
    raw: Option<Obj>,
    mapping: f64,
    flip: bool,
    longest_edge: bool,
    part: f64,
    texture: f64,
    map_type: String,
    offset_u: f64,
    offset_v: f64,
    scale: f64,
    rotation: f64,
    radius: f64,
    repeat_h: bool,
    repeat_v: bool,
    world_origin: bool,
    initialized: bool,
    axes: Vec<f64>,
    origin: Vec<f64>,
}

impl Part {
    /// A Part from the walk's table row (texmap::dict_for_walk), field for field what from_obj reads of the object
    /// part_row makes of the same row: numbers as they are, booleans, the map type and the axes and origin lists.
    fn from_row(r: crate::texmap::PartRow) -> Part {
        Part {
            raw: None,
            mapping: r.mapping,
            flip: r.flip,
            longest_edge: r.longest_edge,
            part: r.part,
            texture: r.texture,
            map_type: r.map_type,
            offset_u: r.offset_u,
            offset_v: r.offset_v,
            scale: r.scale,
            rotation: r.rotation,
            radius: r.radius,
            repeat_h: r.repeat_h,
            repeat_v: r.repeat_v,
            world_origin: r.world_origin,
            initialized: r.initialized,
            axes: r.axes,
            origin: r.origin,
        }
    }

    fn from_obj(o: Obj) -> Part {
        Part {
            mapping: num(getv(&o, "mapping")),
            flip: truthy(getv(&o, "flip")),
            longest_edge: truthy(getv(&o, "longestEdge")),
            part: num(getv(&o, "part")),
            texture: num(getv(&o, "texture")),
            map_type: getv(&o, "mapType").as_str().unwrap_or("").to_string(),
            offset_u: num(getv(&o, "offsetU")),
            offset_v: num(getv(&o, "offsetV")),
            scale: num(getv(&o, "scale")),
            rotation: num(getv(&o, "rotation")),
            radius: num(getv(&o, "radius")),
            repeat_h: truthy(getv(&o, "repeatH")),
            repeat_v: truthy(getv(&o, "repeatV")),
            world_origin: truthy(getv(&o, "worldOrigin")),
            initialized: truthy(getv(&o, "initialized")),
            axes: getv(&o, "axes").nums().unwrap_or_default(),
            origin: getv(&o, "origin").nums().unwrap_or_default(),
            raw: Some(o),
        }
    }
}

/// readTextureParts(d, owner) as Parts.
fn parts_of(d: &[u8], owner: f64) -> Result<Vec<Part>, String> {
    Ok(read_texture_parts(d, owner_u32(owner))?.into_iter().map(Part::from_obj).collect())
}

/// textureDict: the record's first child that is its TDMD texture record ("ttwr"), or None.
fn texture_dict<'s, 'a>(r: &'s SRec<'a>) -> Option<&'s SRec<'a>> {
    r.children.iter().find(|c| c.ty == AUX && is_texture_dict(AUX as u32, c.data))
}

/// The record's class index (`r.classIndex`, a u32 at +0x20; a RangeError when the data is too short).
fn class_index_of(r: &SRec) -> Result<f64, String> {
    Ok(dview::u32(r.data, CLASS_INDEX)? as f64)
}

/// A resource of the context (ctx.textures): its key, its image size (NaN when none) and its pixel size (None when none).
#[derive(Clone)]
pub struct Res {
    key: f64,
    image_size: f64,
    pixels: Option<(f64, f64)>,
}

/// Map keys are equal when SameValueZero says so.
fn same_key(a: f64, b: f64) -> bool {
    a == b || (a.is_nan() && b.is_nan())
}

/// A truthy number: neither 0 nor NaN.
fn truthy_num(x: f64) -> bool {
    x != 0.0 && !x.is_nan()
}

pub struct Doc<'a> {
    classes: Vec<(f64, &'a [u8])>,
}

pub struct BoxOf {
    own: bool,
    min: V3,
    max: V3,
}

pub struct Ctx<'a> {
    doc: Doc<'a>,
    textures: Vec<Res>,
    look: Option<SRec<'a>>,
    texture: f64,
    box_of: Option<BoxOf>,
}

/// `doc.classRecs.get(r.classIndex)`'s data: the last class set under the index.
fn class_data<'d>(doc: &'d Doc, idx: f64) -> Option<&'d [u8]> {
    doc.classes.iter().rev().find(|(k, _)| same_key(*k, idx)).map(|(_, d)| *d)
}

/// classTextureOf: the texture of the class an object is in (0 when it has none).
fn class_texture_of(doc: &Doc, r: &SRec) -> Result<f64, String> {
    let idx = class_index_of(r)?;
    match class_data(doc, idx) {
        Some(d) if d.len() >= CLASS_TEXTURE + 4 => Ok(i32_in(d, CLASS_TEXTURE) as f64),
        _ => Ok(0.0),
    }
}

/// ownTexture: the object's own texture (a name index, TEXTURE_BY_CLASS, TEXTURE_NONE), or None without a texture record.
fn own_texture(r: &SRec) -> Option<f64> {
    tdmd_int(r, "ttwr", TEXTURE_KEY)
}

/// textureOf: the texture an object shows: its own, its class's when set "by class", else `inherited`.
fn texture_of(doc: &Doc, r: &SRec, inherited: f64) -> Result<f64, String> {
    let own = own_texture(r);
    if let Some(o) = own {
        if o > TEXTURE_NONE {
            return Ok(o);
        }
    }
    if own == Some(TEXTURE_BY_CLASS) {
        let t = class_texture_of(doc, r)?;
        if t > 0.0 {
            return Ok(t);
        }
    }
    Ok(inherited)
}

/// The resource a texture name shows (Map.get: the last entry set under the key).
fn tex_res<'c>(ctx: &'c Ctx, key: f64) -> Option<&'c Res> {
    ctx.textures.iter().rev().find(|r| same_key(r.key, key))
}

/// The context's look (ctx.look ?? c).
fn look_of<'c, 'a>(ctx: &'c Ctx<'a>, c: &'c SRec<'a>) -> &'c SRec<'a> {
    match &ctx.look {
        Some(l) => l,
        None => c,
    }
}

// ---- the body geometry, as objects ---------------------------------------------------------------------------------

/// A spread of `g` with `updates` set on it: each key keeps its place when `g` has it, else goes last (Obj::put).
fn spread(g: &Value, updates: Vec<(&'static str, Value)>) -> Value {
    let mut o = match g {
        Value::Obj(entries) => Obj(entries.clone()),
        _ => Obj::new(),
    };
    for (k, v) in updates {
        o.put(k, v);
    }
    o.into()
}

/// Clamp flags as the object {u, v} the TypeScript gives (Mesh3D.textureClamp).
fn clamp_value(c: (bool, bool)) -> Value {
    Obj::new().set("u", c.0).set("v", c.1).into()
}

/// clampOf: the clamp a part's repeat flags give its faces, None when it repeats both ways.
fn clamp_of(part: &Part) -> Option<(bool, bool)> {
    if part.repeat_h && part.repeat_v {
        None
    } else {
        Some((!part.repeat_h, !part.repeat_v))
    }
}

/// clampFields: `textureClamp` for a part, or nothing where it repeats both ways (or there is no part).
fn clamp_fields(part: Option<&Part>) -> Option<(bool, bool)> {
    part.and_then(clamp_of)
}

// ---- the UV map of a mesh, and the 3D polygon's own frame ----------------------------------------------------------

struct UvMap {
    texture: f64,
    uvs: Vec<f64>,
    face_parts: Option<Vec<f64>>,
    clamp: Option<(bool, bool)>,
}

/// meshUvMap: a mesh's UV map: the texture it maps by UV (its part with mapping 5) and u, v per vertex; None when it has none.
fn mesh_uv_map(r: &SRec) -> Result<Option<UvMap>, String> {
    let (Some(ttwr), Some(teme)) = (tdmd_rec(r, "ttwr"), tdmd_rec(r, "eMeT")) else {
        return Ok(None);
    };
    let textures = tdmd_ints(ttwr, TEXTURE_KEY)?;
    let mappings = tdmd_ints(ttwr, MAPPING_KEY)?;
    let part = mappings.iter().enumerate().position(|(i, &m)| m == UV_MAPPING && textures.get(i).is_some_and(|&t| t > 0.0));
    let v = match tdmd_values(teme, UV_KEY)? {
        Some(v) if part.is_some() && v.ty == TD_F64 && v.count % 2 == 0 => v,
        _ => return Ok(None),
    };
    let uvs: Vec<f64> = (0..v.count).map(|i| f64_in(teme, v.at + 8 * i)).collect();
    let faces = r.children.iter().filter(|c| c.ty == MESH_FACE).count();
    let ids = tdmd_ints(teme, FACE_PART_KEY)?;
    let face_parts = if ids.len() == 2 * faces && faces > 0 { Some((0..faces).map(|i| ids[2 * i]).collect()) } else { None };
    // the UV map's own part gives the repeat flags for the mesh's uvs
    let own = match texture_dict(r) {
        Some(d) => parts_of(d.data, r.ty)?.into_iter().find(|p| p.mapping_is_uv() && p.texture > 0.0),
        None => None,
    };
    let part = part.unwrap_or(0);
    Ok(Some(UvMap { texture: textures[part], uvs, face_parts, clamp: own.as_ref().and_then(clamp_of) }))
}

impl Part {
    /// The part's mapping kind is UV (mapping 5).
    fn mapping_is_uv(&self) -> bool {
        self.raw_mapping() == UV_MAPPING
    }

    fn raw_mapping(&self) -> f64 {
        self.mapping
    }
}

/// The f64 at each index of a 3-vector read from a list, NaN where the list ends.
fn v3_of(v: &[f64]) -> V3 {
    [at_or_nan(v, 0), at_or_nan(v, 1), at_or_nan(v, 2)]
}

/// polyFrame's frame: the polygon's first vertex, x along its first edge, y against its normal, z up its face.
struct Frame {
    o: V3,
    x: V3,
    y: V3,
    z: V3,
}

/// The 3D polygon's vertex i (its 24-byte coordinates from +0xd2), each read as a DataView read past the end throws.
fn poly_vertex(d: &[u8], i: usize) -> Result<V3, String> {
    let base = POLY3D_VERTS + 24 * i;
    Ok([dview::f64(d, base)?, dview::f64(d, base + 8)?, dview::f64(d, base + 16)?])
}

/// polyFrame: a 3D polygon's own frame; None when it has none. The reads past the data throw as the TypeScript's do.
fn poly_frame(r: &SRec) -> Result<Option<Frame>, String> {
    let d = r.data;
    let n = dview::u16(d, POLY3D_COUNT)? as usize;
    let o = poly_vertex(d, 0)?;
    let mut e: Option<V3> = None;
    let mut i = 1;
    while i < n && e.is_none() {
        e = unit(sub(poly_vertex(d, i)?, o));
        i += 1;
    }
    let (mut nx, mut ny, mut nz) = (0.0, 0.0, 0.0);
    for i in 0..n {
        let a = poly_vertex(d, i)?;
        let b = poly_vertex(d, (i + 1) % n)?;
        nx += (a[1] - b[1]) * (a[2] + b[2]);
        ny += (a[2] - b[2]) * (a[0] + b[0]);
        nz += (a[0] - b[0]) * (a[1] + b[1]);
    }
    let nn = unit([nx, ny, nz]);
    match (e, nn) {
        (Some(e), Some(nn)) => Ok(Some(Frame { o, x: e, y: [-nn[0], -nn[1], -nn[2]], z: cross(nn, e) })),
        _ => Ok(None),
    }
}

/// inPolyFrame: a point in the frame a 3D polygon's texture mapping is measured in: along its first edge, up its face,
/// along its normal.
fn in_poly_frame(f: &Frame, p: V3) -> V3 {
    let q = sub(p, f.o);
    [dot(q, f.x), dot(q, f.z), -dot(q, f.y)]
}

/// A frame's values, as the probe gives them: o, x, y, z.
fn frame_value(f: &Option<Frame>) -> Value {
    match f {
        Some(f) => Obj::new().set("o", f.o.to_vec()).set("x", f.x.to_vec()).set("y", f.y.to_vec()).set("z", f.z.to_vec()).into(),
        None => Value::Null,
    }
}

/// planeUvs: texture coordinates for a 3D polygon's triangles when its own texture is mapped by plane and has an image of
/// known size; None otherwise.
fn plane_uvs(ctx: &Ctx, r: &SRec, tris: &[f64]) -> Result<Option<Vec<f64>>, String> {
    let Some(ttwr) = tdmd_rec(r, "ttwr") else { return Ok(None) };
    if tris.is_empty() || tdmd_ints(ttwr, MAPPING_KEY)?.first().copied() != Some(PLANE_MAPPING) {
        return Ok(None);
    }
    let texture = texture_of(&ctx.doc, r, -1.0)?;
    let res = tex_res(ctx, texture);
    let place = tdmd_f64s(ttwr, PLACE_KEY)?;
    let axes = tdmd_f64s(ttwr, AXES_KEY)?;
    let (image_size, pixels) = match res {
        Some(res) if truthy_num(res.image_size) => match res.pixels {
            Some(p) => (res.image_size, p),
            None => return Ok(None),
        },
        _ => return Ok(None),
    };
    if place.len() < 6 || axes.len() < 12 {
        return Ok(None);
    }
    let (offset_u, offset_v, scale_u, scale_v, rotation) = (place[0], place[1], place[2], place[3], place[4]);
    let width = image_size * scale_u;
    let height = image_size * scale_v * (pixels.1 / pixels.0);
    if !(width > 0.0) || !(height > 0.0) {
        return Ok(None);
    }
    let f = match poly_frame(r)? {
        Some(f) => f,
        None => return Ok(None),
    };
    let cos = js::cos(rotation);
    let sin = js::sin(rotation);
    let mut out = vec![0.0; f64_len(tris.len() as f64 / 3.0 * 2.0)];
    let (mut i, mut j) = (0, 0);
    while i + 2 < tris.len() {
        let q = in_poly_frame(&f, [tris[i], tris[i + 1], tris[i + 2]]);
        let su = axes[0] * q[0] + axes[3] * q[1] + axes[6] * q[2] + axes[9] - offset_u;
        let sv = axes[2] * q[0] + axes[5] * q[1] + axes[8] * q[2] + axes[11] - offset_v;
        out[j] = (su * cos + sv * sin) / width;
        out[j + 1] = (sv * cos - su * sin) / height;
        i += 3;
        j += 2;
    }
    Ok(Some(out))
}

/// fitsParent: true when a 3D polygon shows its parent's texture mapped to fit (an image prop's panel without a mapping of its own).
fn fits_parent(doc: &Doc, parent: &SRec, r: &SRec) -> Result<bool, String> {
    let Some(ttwr) = tdmd_rec(parent, "ttwr") else { return Ok(false) };
    if tdmd_ints(ttwr, MAPPING_KEY)?.first().copied() != Some(FIT_MAPPING) {
        return Ok(false);
    }
    shows_parent(doc, parent, r)
}

/// showsParent: true when `parent` has a texture and `r` none of its own.
fn shows_parent(doc: &Doc, parent: &SRec, r: &SRec) -> Result<bool, String> {
    Ok(texture_of(doc, parent, -1.0)? > 0.0 && texture_of(doc, r, -1.0)? < 0.0)
}

/// fitUvs: texture coordinates spreading the image once over a 3D polygon's triangles, across and up its own frame; None when it has none.
fn fit_uvs(r: &SRec, tris: &[f64]) -> Result<Option<Vec<f64>>, String> {
    let f = match poly_frame(r)? {
        Some(f) => f,
        None => return Ok(None),
    };
    if tris.is_empty() {
        return Ok(None);
    }
    let mut out = vec![0.0; f64_len(tris.len() as f64 / 3.0 * 2.0)];
    let (mut i, mut j) = (0, 0);
    while i + 2 < tris.len() {
        let q = sub([tris[i], tris[i + 1], tris[i + 2]], f.o);
        out[j] = dot(q, f.x);
        out[j + 1] = dot(q, f.z);
        i += 3;
        j += 2;
    }
    for k in 0..2 {
        let mut lo = f64::INFINITY;
        let mut hi = f64::NEG_INFINITY;
        let mut j = k;
        while j < out.len() {
            lo = js::min(lo, out[j]);
            hi = js::max(hi, out[j]);
            j += 2;
        }
        if !(hi > lo) {
            return Ok(None);
        }
        let mut j = k;
        while j < out.len() {
            out[j] = (out[j] - lo) / (hi - lo);
            j += 2;
        }
    }
    Ok(Some(out))
}

/// boxMappedUvs: texture coordinates for triangles box-mapped on their own frame (see the TypeScript's comment).
fn box_mapped_uvs(tris: &[f64], place: [f64; 5], image_size: f64, aspect: f64) -> Vec<f64> {
    let [offset_u, offset_v, scale_u, scale_v, rotation] = place;
    let width = image_size * scale_u;
    let height = image_size * scale_v * aspect;
    let mut lo = [f64::INFINITY; 3];
    for (i, &v) in tris.iter().enumerate() {
        lo[i % 3] = js::min(lo[i % 3], v);
    }
    let cos = js::cos(rotation);
    let sin = js::sin(rotation);
    let mut out = vec![0.0; f64_len(tris.len() as f64 / 3.0 * 2.0)];
    let (mut t, mut j) = (0, 0);
    while t + 8 < tris.len() {
        let ux = tris[t + 3] - tris[t];
        let uy = tris[t + 4] - tris[t + 1];
        let uz = tris[t + 5] - tris[t + 2];
        let vx = tris[t + 6] - tris[t];
        let vy = tris[t + 7] - tris[t + 1];
        let vz = tris[t + 8] - tris[t + 2];
        let nx = (uy * vz - uz * vy).abs();
        let ny = (uz * vx - ux * vz).abs();
        let nz = (ux * vy - uy * vx).abs();
        let (iu, iv) = if nx >= ny && nx >= nz {
            (1, 2)
        } else if ny >= nz {
            (0, 2)
        } else {
            (0, 1)
        };
        for k in 0..3 {
            let a = tris[t + 3 * k + iu] - lo[iu] - offset_u;
            let b = tris[t + 3 * k + iv] - lo[iv] - offset_v;
            out[j] = (a * cos + b * sin) / width;
            out[j + 1] = (b * cos - a * sin) / height;
            j += 2;
        }
        t += 9;
    }
    out
}

// ---- parts and their textures -----------------------------------------------------------------------------------

/// overallPart: a record's whole-object texture part, or None when it has none.
fn overall_part(r: &SRec) -> Result<Option<Part>, String> {
    match texture_dict(r) {
        Some(d) => Ok(parts_of(d.data, r.ty)?.into_iter().find(|p| p.part == OVERALL)),
        None => Ok(None),
    }
}

/// noteBox: extends the mapping box of the record being measured (ctx.boxOf) with the corners of `tris`.
fn note_box(ctx: &mut Ctx, tris: &[f64]) {
    let Some(b) = ctx.box_of.as_mut() else { return };
    if !b.own {
        return;
    }
    let mut i = 0;
    while i + 2 < tris.len() {
        for k in 0..3 {
            b.min[k] = js::min(b.min[k], tris[i + k]);
            b.max[k] = js::max(b.max[k], tris[i + k]);
        }
        i += 3;
    }
}

/// partUvs: the texture coordinates a texture part gives its triangles, with the image of `texture`; None when the
/// consumer's default applies (no image of known size, the file's own UV map, the default or a shader, the part was
/// never set unless surface UV, or an auto-align plane placed in the world).
fn part_uvs(ctx: &Ctx, part: &Part, texture: f64, tris: &[f64], box_min: V3, box_max: V3, outline: bool) -> Option<Vec<f64>> {
    if tris.is_empty() {
        return None;
    }
    let res = tex_res(ctx, texture)?;
    if !truthy_num(res.image_size) {
        return None;
    }
    let (pw, ph) = res.pixels?;
    let m = part.map_type.as_str();
    if m == "imported" || m == "default" || m == "shader" {
        return None;
    }
    if !part.initialized && m != "surfaceUV" {
        return None;
    }
    if m == "autoPlane" && part.world_origin {
        return None;
    }
    let spec = MapSpec {
        map_type: part.map_type.clone(),
        offset_u: part.offset_u,
        offset_v: part.offset_v,
        scale: part.scale,
        rotation: (part.rotation * std::f64::consts::PI) / 180.0,
        radius: part.radius,
        flip: part.flip,
        longest_edge: part.longest_edge,
        axes: part.axes.clone(),
        origin: part.origin.clone(),
        image_size: res.image_size,
        aspect: ph / pw,
        box_min: Some(box_min.to_vec()),
        box_max: Some(box_max.to_vec()),
        outline,
    };
    Some(map_uvs(tris, &spec))
}

/// resolvePart: the texture a part other than the whole object's shows: its own when it has one; the owner's class's when
/// it is "by class" and the class has one; else the whole object's (`overall`).
fn resolve_part(ctx: &Ctx, owner: &SRec, part: &Part, overall: f64) -> Result<f64, String> {
    if part.texture > TEXTURE_NONE {
        return Ok(part.texture);
    }
    if part.texture == TEXTURE_BY_CLASS {
        let t = class_texture_of(&ctx.doc, owner)?;
        if t > 0.0 {
            return Ok(t);
        }
    }
    Ok(overall)
}

/// meshFaceTextures: each of a mesh's faces' texture and part, from its UV map's front part id per face; None when the
/// mesh's texture record doesn't hold one of those parts.
fn mesh_face_textures(ctx: &Ctx, c: &SRec, ids: &[f64], overall: f64) -> Result<Option<Vec<(f64, f64)>>, String> {
    let Some(dict) = texture_dict(c) else { return Ok(None) };
    let parts = parts_of(dict.data, MESH)?;
    let by_id = |id: f64| parts.iter().rev().find(|p| same_key(p.part, id));
    if !ids.iter().all(|&id| by_id(id).is_some()) {
        return Ok(None);
    }
    let mut out = Vec::with_capacity(ids.len());
    for &id in ids {
        let p = by_id(id).expect("checked above");
        out.push((resolve_part(ctx, c, p, overall)?, id));
    }
    Ok(Some(out))
}

/// partOfCap: the texture part (4 top, 5 bottom, 6 sides) a triangle of an object whose z runs from zlo to zhi is textured
/// as. A level triangle at the top or the bottom is that cap, whichever way its corners run; a level face at another
/// height takes capOf's sign.
fn part_of_cap(tris: &[f64], t: f64, zlo: f64, zhi: f64) -> f64 {
    let cap = cap_of(tris, t);
    if cap == 0 {
        return 6.0;
    }
    let eps = 1e-6 * js::max(1.0, zhi - zlo);
    let base = 9.0 * t;
    let z = [at_or_nan(tris, base as usize + 2), at_or_nan(tris, base as usize + 5), at_or_nan(tris, base as usize + 8)];
    if z.iter().all(|v| (v - zhi).abs() <= eps) {
        return 4.0;
    }
    if z.iter().all(|v| (v - zlo).abs() <= eps) {
        return 5.0;
    }
    if cap == 1 {
        4.0
    } else {
        5.0
    }
}

/// A body geometry as the TypeScript's: its triangles and edges, and whatever uvs, texture and clamp it already has.
struct Geo {
    triangles: Vec<f64>,
    uvs: Option<Vec<f64>>,
}

fn geo_of(g: &Value) -> Result<Geo, String> {
    let triangles = nums_of(field(g, "triangles"), "the triangles")?;
    let uvs = match field(g, "uvs") {
        Value::Undefined | Value::Null => None,
        v => Some(nums_of(v, "the uvs")?),
    };
    Ok(Geo { triangles, uvs })
}

/// A body's split into its pieces: its top, bottom and sides where its record holds those parts, and the rest with the
/// whole object's part (texturedPieces). Each piece carries its texture, its part id, its uvs and its clamp; the edges
/// go with the first piece. Returns the geometry alone when the record holds no whole-object part.
fn textured_pieces(ctx: &mut Ctx, c: &SRec, g: &Value) -> Result<Vec<Value>, String> {
    let geo = geo_of(g)?;
    let tris = geo.triangles.as_slice();
    note_box(ctx, tris);
    let parts = match texture_dict(c) {
        Some(d) => parts_of(d.data, c.ty)?,
        None => Vec::new(),
    };
    let overall = match parts.iter().find(|p| p.part == OVERALL) {
        Some(o) => o.clone(),
        None => return Ok(vec![g.clone()]),
    };
    let look = look_of(ctx, c);
    let overall_texture = texture_of(&ctx.doc, look, ctx.texture)?;
    let (lo, hi) = corners(tris);
    let held: Vec<Part> = parts.iter().filter(|p| p.part == 4.0 || p.part == 5.0 || p.part == 6.0).cloned().collect();
    let held_get = |id: f64| held.iter().rev().find(|p| same_key(p.part, id)).cloned();
    let outline = c.ty == EXTRUDE || c.ty == MULTI_EXTRUDE;
    if held.is_empty() {
        let from_part = if geo.uvs.is_some() {
            None
        } else {
            part_uvs(ctx, &overall, overall_texture, tris, lo, hi, outline)
        };
        let uvs = geo.uvs.clone().or(from_part.clone());
        return Ok(vec![match uvs {
            Some(u) => {
                let mut updates: Vec<(&'static str, Value)> = vec![("uvs", Value::F64s(u))];
                if from_part.is_some() {
                    if let Some(c) = clamp_fields(Some(&overall)) {
                        updates.push(("textureClamp", clamp_value(c)));
                    }
                }
                spread(g, updates)
            }
            None => g.clone(),
        }]);
    }
    // a face is a top, a bottom or a side, and takes its part when the record holds it
    let n = tris.len() as f64 / 9.0;
    let mut zlo = f64::INFINITY;
    let mut zhi = f64::NEG_INFINITY;
    let mut i = 2;
    while i < tris.len() {
        zlo = js::min(zlo, tris[i]);
        zhi = js::max(zhi, tris[i]);
        i += 3;
    }
    // groups by id 3 (the whole object's), 4, 5, 6
    let mut groups: [Vec<usize>; 4] = [Vec::new(), Vec::new(), Vec::new(), Vec::new()];
    let mut t = 0usize;
    while (t as f64) < n {
        let want = part_of_cap(tris, t as f64, zlo, zhi);
        let id = if held.iter().any(|p| same_key(p.part, want)) { want } else { OVERALL };
        groups[(id - OVERALL) as usize].push(t);
        t += 1;
    }
    let uvs_all_len_ok = geo.uvs.as_ref().is_some_and(|u| u.len() as f64 == n * 6.0);
    let mut pieces: Vec<Value> = Vec::new();
    for id in [OVERALL, 4.0, 5.0, 6.0] {
        let list = &groups[(id - OVERALL) as usize];
        if list.is_empty() {
            continue;
        }
        let mut triangles = vec![0.0; list.len() * 9];
        let mut uvs_in: Option<Vec<f64>> = if uvs_all_len_ok { Some(vec![0.0; list.len() * 6]) } else { None };
        for (k, &t) in list.iter().enumerate() {
            let src = sub_slice(tris, 9 * t, 9 * t + 9);
            triangles[9 * k..9 * k + src.len()].copy_from_slice(src);
            if let (Some(out), Some(u)) = (uvs_in.as_mut(), geo.uvs.as_ref()) {
                let usrc = sub_slice(u, 6 * t, 6 * t + 6);
                out[6 * k..6 * k + usrc.len()].copy_from_slice(usrc);
            }
        }
        let part = if id == OVERALL { Some(overall.clone()) } else { held_get(id) };
        let Some(part) = part else { continue };
        let texture = if id == OVERALL { None } else { Some(resolve_part(ctx, look, &part, overall_texture)?) };
        let uvs = match uvs_in {
            Some(u) => Some(u),
            None => part_uvs(ctx, &part, texture.unwrap_or(overall_texture), &triangles, lo, hi, outline),
        };
        let uvs_from_part = uvs.is_some() && !uvs_all_len_ok;
        let mut piece = Obj::new().set("triangles", Value::F64s(triangles)).set("edges", Value::F64s(Vec::new()));
        if let Some(tx) = texture {
            piece = piece.set("texture", tx).set("texturePart", id);
        }
        if let Some(u) = uvs {
            piece = piece.set("uvs", Value::F64s(u));
        }
        if uvs_from_part {
            if let Some(cl) = clamp_fields(Some(&part)) {
                piece = piece.set("textureClamp", clamp_value(cl));
            }
        }
        pieces.push(piece.into());
    }
    if let Some(first) = pieces.first_mut() {
        if let Value::Obj(entries) = first {
            if let Some(slot) = entries.iter_mut().find(|(k, _)| k.as_str() == "edges") {
                slot.1 = field(g, "edges").clone();
            }
        }
    }
    Ok(pieces)
}

/// overallUvs: a body of another object: its whole object's texture part from the record it is drawn with, with that
/// part's texture coordinates; the body unchanged where the part gives none.
fn overall_uvs(ctx: &mut Ctx, c: &SRec, g: &Value) -> Result<Value, String> {
    let tris = nums_of(field(g, "triangles"), "the triangles")?;
    note_box(ctx, &tris);
    let look = look_of(ctx, c);
    let dict = match texture_dict(look) {
        Some(d) => d,
        None => return Ok(g.clone()),
    };
    let overall = match parts_of(dict.data, look.ty)?.into_iter().find(|p| p.part == OVERALL) {
        Some(o) => o,
        None => return Ok(g.clone()),
    };
    let texture = texture_of(&ctx.doc, look, ctx.texture)?;
    let uvs = part_uvs(ctx, &overall, texture, &tris, corner_lo(&tris), corner_hi(&tris), false);
    Ok(match uvs {
        Some(u) => {
            let mut updates: Vec<(&'static str, Value)> = vec![("uvs", Value::F64s(u))];
            if let Some(cl) = clamp_fields(Some(&overall)) {
                updates.push(("textureClamp", clamp_value(cl)));
            }
            spread(g, updates)
        }
        None => g.clone(),
    })
}

/// polyPartUvs: a 3D polygon's texture coordinates from its own texture record's whole-object part, when that part is not
/// mapped by plane (planeUvs and fitUvs place those); None otherwise.
fn poly_part_uvs(ctx: &mut Ctx, c: &SRec, tris: &[f64]) -> Result<Option<Vec<f64>>, String> {
    note_box(ctx, tris);
    let look = look_of(ctx, c);
    let dict = match texture_dict(look) {
        Some(d) => d,
        None => return Ok(None),
    };
    let overall = match dict_for_walk(dict.data, OVERALL)?.1.map(Part::from_row) {
        Some(o) => o,
        None => return Ok(None),
    };
    if overall.map_type == "plane" {
        return Ok(None);
    }
    let texture = texture_of(&ctx.doc, look, ctx.texture)?;
    // a sphere or cylinder is measured in the polygon's own frame, as a plane is
    let f = if std::ptr::eq(look, c) && (overall.map_type == "sphere" || overall.map_type == "cylinder") { poly_frame(c)? } else { None };
    let Some(f) = f else {
        let (lo, hi) = corners(tris);
        return Ok(part_uvs(ctx, &overall, texture, tris, lo, hi, false));
    };
    let mut own = vec![0.0; tris.len()];
    for (i, p) in tris.chunks_exact(3).enumerate() {
        own[3 * i..3 * i + 3].copy_from_slice(&in_poly_frame(&f, [p[0], p[1], p[2]]));
    }
    let (lo, hi) = corners(&own);
    Ok(part_uvs(ctx, &overall, texture, &own, lo, hi, false))
}

/// componentTexture: the texture of the component slab inside `slab` whose index is the body's, when it has an image; -1 when none.
fn component_texture(doc: &Doc, slab: &SRec, body: &SRec, textures: &[Res]) -> Result<f64, String> {
    let Some(index) = tdmd_int(body, "dcep", DCEP_KEY) else { return Ok(-1.0) };
    for k in &slab.children {
        if k.ty != SLAB || tdmd_int(k, "dcep", DCEP_KEY) != Some(index) {
            continue;
        }
        let t = texture_of(doc, k, -1.0)?;
        if t > 0.0 && textures.iter().any(|r| same_key(r.key, t)) {
            return Ok(t);
        }
    }
    Ok(-1.0)
}

// ---- the probe's inputs -----------------------------------------------------------------------------------------------

fn opt_num(v: Option<f64>) -> Value {
    match v {
        Some(n) => Value::Num(n),
        None => Value::Null,
    }
}

fn is_missing(v: &Value) -> bool {
    matches!(v, Value::Undefined | Value::Null)
}

fn doc_of(v: &Value) -> Result<Doc<'_>, String> {
    let classes = match field(v, "classes") {
        Value::Arr(cs) => cs.iter().map(|c| Ok((num(field(c, "index")), field(c, "data").as_bytes().ok_or("a class's data is not bytes")?))).collect::<Result<Vec<_>, String>>()?,
        _ => Vec::new(),
    };
    Ok(Doc { classes })
}

fn ctx_of(v: &Value) -> Result<Ctx<'_>, String> {
    let textures = items(field(v, "textures"))
        .iter()
        .map(|t| {
            let image_size = if is_missing(field(t, "imageSize")) { f64::NAN } else { num(field(t, "imageSize")) };
            let pixels = match field(t, "imagePixels") {
                p if is_missing(p) => None,
                p => Some((num(field(p, "width")), num(field(p, "height")))),
            };
            Res { key: num(field(t, "key")), image_size, pixels }
        })
        .collect();
    let look = match field(v, "look") {
        p if is_missing(p) => None,
        p => Some(SRec::from_value(p)?),
    };
    let box_of = match field(v, "boxOf") {
        p if is_missing(p) => None,
        p => Some(BoxOf { own: truthy(field(p, "own")), min: v3_of(&nums_of(field(p, "min"), "boxOf.min")?), max: v3_of(&nums_of(field(p, "max"), "boxOf.max")?) }),
    };
    Ok(Ctx { doc: doc_of(field(v, "doc"))?, textures, look, texture: num(field(v, "texture")), box_of })
}

fn texres_of(v: &Value) -> Vec<Res> {
    items(v)
        .iter()
        .map(|t| {
            let image_size = if is_missing(field(t, "imageSize")) { f64::NAN } else { num(field(t, "imageSize")) };
            let pixels = match field(t, "imagePixels") {
                p if is_missing(p) => None,
                p => Some((num(field(p, "width")), num(field(p, "height")))),
            };
            Res { key: num(field(t, "key")), image_size, pixels }
        })
        .collect()
}

fn part_of(v: &Value) -> Option<Part> {
    match v {
        Value::Obj(entries) => Some(Part::from_obj(Obj(entries.clone()))),
        _ => None,
    }
}

fn box_value(b: &Option<BoxOf>) -> Value {
    match b {
        Some(b) => Obj::new().set("min", b.min.to_vec()).set("max", b.max.to_vec()).into(),
        None => Value::Null,
    }
}

/// A record and its parent chain, for a function that reads the record's data and children.
fn rec_of(v: &Value) -> Result<SRec<'_>, String> {
    SRec::from_value(v)
}

/// The module's operations, for vwx's wasm.ts: see the list above.
pub fn call(op: u32, input: &Value) -> Result<Value, String> {
    let arg = |i: usize| input.at(i);
    let out: Value = match op {
        720 => opt_num(tdmd_int(&rec_of(arg(0))?, &string_arg(arg(1))?, num(arg(2)))),
        721 => match tdmd_rec(&rec_of(arg(0))?, &string_arg(arg(1))?) {
            Some(d) => Value::Bytes(d.to_vec()),
            None => Value::Null,
        },
        722 => match tdmd_values(bytes_arg(arg(0))?, num(arg(1)))? {
            Some(v) => Obj::new().set("type", v.ty as f64).set("count", v.count as f64).set("at", v.at as f64).into(),
            None => Value::Null,
        },
        723 => Value::Nums(tdmd_ints(bytes_arg(arg(0))?, num(arg(1)))?),
        724 => Value::Nums(tdmd_f64s(bytes_arg(arg(0))?, num(arg(1)))?),
        725 => match unit(v3_of(&nums_of(arg(0), "a")?)) {
            Some(u) => Value::Nums(u.to_vec()),
            None => Value::Null,
        },
        726 => match mesh_uv_map(&rec_of(arg(0))?)? {
            Some(m) => Obj::new()
                .set("texture", m.texture)
                .set("uvs", Value::F64s(m.uvs))
                .set("faceParts", match m.face_parts {
                    Some(f) => Value::Nums(f),
                    None => Value::Null,
                })
                .set("clamp", m.clamp.map(clamp_value).unwrap_or(Value::Undefined))
                .into(),
            None => Value::Null,
        },
        727 => {
            let ctx = ctx_of(arg(0))?;
            let tris = nums_of(arg(2), "the triangles")?;
            match plane_uvs(&ctx, &rec_of(arg(1))?, &tris)? {
                Some(u) => Value::F64s(u),
                None => Value::Null,
            }
        }
        728 => {
            let doc = doc_of(arg(0))?;
            Value::Bool(fits_parent(&doc, &rec_of(arg(1))?, &rec_of(arg(2))?)?)
        }
        729 => {
            let tris = nums_of(arg(1), "the triangles")?;
            match fit_uvs(&rec_of(arg(0))?, &tris)? {
                Some(u) => Value::F64s(u),
                None => Value::Null,
            }
        }
        730 => {
            let place = nums_of(arg(1), "the placement")?;
            let place = [at_or_nan(&place, 0), at_or_nan(&place, 1), at_or_nan(&place, 2), at_or_nan(&place, 3), at_or_nan(&place, 4)];
            Value::F64s(box_mapped_uvs(&nums_of(arg(0), "the triangles")?, place, num(arg(2)), num(arg(3))))
        }
        731 => Value::Nums(corner_lo(&nums_of(arg(0), "the triangles")?).to_vec()),
        732 => Value::Nums(corner_hi(&nums_of(arg(0), "the triangles")?).to_vec()),
        733 => match part_of(arg(0)).as_ref().and_then(clamp_of) {
            _ if is_missing(arg(0)) => return Err("Cannot read properties of undefined (reading 'repeatH')".to_string()),
            Some(c) => clamp_value(c),
            None => Value::Undefined,
        },
        734 => {
            let mut o = Obj::new();
            let part = part_of(arg(0));
            if let Some(c) = clamp_fields(part.as_ref()) {
                o.put("textureClamp", clamp_value(c));
            }
            o.into()
        }
        735 => match overall_part(&rec_of(arg(0))?)? {
            Some(Part { raw: Some(o), .. }) => o.into(),
            _ => Value::Undefined,
        },
        736 => {
            let mut ctx = ctx_of(arg(0))?;
            note_box(&mut ctx, &nums_of(arg(2), "the triangles")?);
            box_value(&ctx.box_of)
        }
        737 => {
            let ctx = ctx_of(arg(0))?;
            let part = part_of(arg(1)).ok_or("the part is not an object")?;
            let texture = num(arg(2));
            let tris = nums_of(arg(3), "the triangles")?;
            let lo = v3_of(&nums_of(arg(4), "boxMin")?);
            let hi = v3_of(&nums_of(arg(5), "boxMax")?);
            let outline = truthy(arg(6));
            match part_uvs(&ctx, &part, texture, &tris, lo, hi, outline) {
                Some(u) => Value::F64s(u),
                None => Value::Null,
            }
        }
        738 => {
            let ctx = ctx_of(arg(0))?;
            let owner = rec_of(arg(1))?;
            let part = part_of(arg(2)).ok_or("the part is not an object")?;
            Value::Num(resolve_part(&ctx, &owner, &part, num(arg(3)))?)
        }
        739 => {
            let ctx = ctx_of(arg(0))?;
            let c = rec_of(arg(1))?;
            let ids = nums_of(arg(2), "the ids")?;
            match mesh_face_textures(&ctx, &c, &ids, num(arg(3)))? {
                Some(v) => Value::Arr(v.into_iter().map(|(t, p)| Obj::new().set("texture", t).set("part", p).into()).collect()),
                None => Value::Undefined,
            }
        }
        740 => Value::Num(part_of_cap(&nums_of(arg(0), "the triangles")?, num(arg(1)), num(arg(2)), num(arg(3)))),
        741 => {
            let mut ctx = ctx_of(arg(0))?;
            let pieces = textured_pieces(&mut ctx, &rec_of(arg(1))?, arg(2))?;
            Obj::new().set("pieces", Value::Arr(pieces)).set("box", box_value(&ctx.box_of)).into()
        }
        742 => {
            let mut ctx = ctx_of(arg(0))?;
            let result = overall_uvs(&mut ctx, &rec_of(arg(1))?, arg(2))?;
            Obj::new().set("result", result).set("box", box_value(&ctx.box_of)).into()
        }
        743 => {
            let mut ctx = ctx_of(arg(0))?;
            let tris = nums_of(arg(2), "the triangles")?;
            let result = poly_part_uvs(&mut ctx, &rec_of(arg(1))?, &tris)?;
            Obj::new().set("result", opt_f64s(result)).set("box", box_value(&ctx.box_of)).into()
        }
        744 => frame_value(&poly_frame(&rec_of(arg(0))?)?),
        745 => opt_num(own_texture(&rec_of(arg(0))?)),
        746 => Value::Num(class_texture_of(&doc_of(arg(0))?, &rec_of(arg(1))?)?),
        747 => Value::Num(texture_of(&doc_of(arg(0))?, &rec_of(arg(1))?, num(arg(2)))?),
        748 => {
            let doc = doc_of(arg(0))?;
            let textures = texres_of(arg(3));
            Value::Num(component_texture(&doc, &rec_of(arg(1))?, &rec_of(arg(2))?, &textures)?)
        }
        749 => {
            let mut out = Vec::new();
            for item in items(arg(0)) {
                let mut ctx = ctx_of(field(item, "ctx"))?;
                let pieces = textured_pieces(&mut ctx, &rec_of(field(item, "c"))?, field(item, "g"))?;
                out.push(Value::Arr(pieces));
            }
            Value::Arr(out)
        }
        750 => {
            let mut out = Vec::new();
            for item in items(arg(0)) {
                let tris = nums_of(field(item, "tris"), "the triangles")?;
                out.push(opt_f64s(fit_uvs(&rec_of(field(item, "r"))?, &tris)?));
            }
            Value::Arr(out)
        }
        _ => return Err(format!("no operation {op}")),
    };
    Ok(out)
}

fn opt_f64s(v: Option<Vec<f64>>) -> Value {
    match v {
        Some(u) => Value::F64s(u),
        None => Value::Null,
    }
}

fn string_arg(v: &Value) -> Result<String, String> {
    v.as_str().map(|s| s.to_string()).ok_or_else(|| "a kind is not text".to_string())
}

fn bytes_arg(v: &Value) -> Result<&[u8], String> {
    v.as_bytes().ok_or_else(|| "the data is not bytes".to_string())
}

// ---- accessors for the 3D walk (model3d_walk.rs, slice 9f): the walk's context and the functions above with its inputs ----

/// The class records a walk reads (classRecs), as (name index, data) pairs.
pub fn walk_doc(classes: Vec<(f64, &[u8])>) -> Doc<'_> {
    Doc { classes }
}

/// A resource of the walk's context (ctx.textures): its key, its image size (NaN when none) and its pixel size.
pub fn walk_res(key: f64, image_size: f64, pixels: Option<(f64, f64)>) -> Res {
    Res { key, image_size, pixels }
}

/// The mapping box (ctx.boxOf): whether it is the record being measured, its lower and upper corners.
pub fn walk_box(own: bool, min: [f64; 3], max: [f64; 3]) -> BoxOf {
    BoxOf { own, min, max }
}

impl BoxOf {
    /// The box's lower and upper corners.
    pub fn bounds(&self) -> ([f64; 3], [f64; 3]) {
        (self.min, self.max)
    }
}

impl<'a> Ctx<'a> {
    /// A fresh context: no look, texture -1, no box (what the walk starts a context with).
    pub fn new_walk(doc: Doc<'a>, textures: Vec<Res>) -> Ctx<'a> {
        Ctx { doc, textures, look: None, texture: -1.0, box_of: None }
    }
    pub fn texture(&self) -> f64 {
        self.texture
    }
    pub fn set_texture(&mut self, t: f64) {
        self.texture = t;
    }
    /// ctx.look (the record a solid's operands are drawn in), when set.
    pub fn look_ref(&self) -> Option<&SRec<'a>> {
        self.look.as_ref()
    }
    pub fn set_look(&mut self, look: Option<SRec<'a>>) {
        self.look = look;
    }
    pub fn take_look(&mut self) -> Option<SRec<'a>> {
        self.look.take()
    }
    pub fn doc_ref(&self) -> &Doc<'a> {
        &self.doc
    }
    pub fn textures_ref(&self) -> &[Res] {
        &self.textures
    }
    pub fn box_ref(&self) -> Option<&BoxOf> {
        self.box_of.as_ref()
    }
    pub fn take_box(&mut self) -> Option<BoxOf> {
        self.box_of.take()
    }
    pub fn set_box(&mut self, b: Option<BoxOf>) {
        self.box_of = b;
    }
    /// Whether the box is the record about to be measured (ctx.boxOf.rec === c), when there is a box.
    pub fn set_box_own(&mut self, own: bool) {
        if let Some(b) = self.box_of.as_mut() {
            b.own = own;
        }
    }
    /// Puts `v` in place of the textures list, giving back the one it held.
    pub fn swap_textures(&mut self, v: Vec<Res>) -> Vec<Res> {
        std::mem::replace(&mut self.textures, v)
    }
}

/// noteBox(ctx, c, tris) for the record set with set_box_own: extends the box with the corners of `tris`.
pub fn walk_note_box(ctx: &mut Ctx, tris: &[f64]) {
    note_box(ctx, tris)
}

/// ownTexture(r).
pub fn walk_own_texture(r: &SRec) -> Option<f64> {
    own_texture(r)
}

/// classTextureOf(doc, r).
pub fn walk_class_texture_of(doc: &Doc, r: &SRec) -> Result<f64, String> {
    class_texture_of(doc, r)
}

/// textureOf(doc, r, inherited).
pub fn walk_texture_of(doc: &Doc, r: &SRec, inherited: f64) -> Result<f64, String> {
    texture_of(doc, r, inherited)
}

/// fitsParent(doc, parent, r).
pub fn walk_fits_parent(doc: &Doc, parent: &SRec, r: &SRec) -> Result<bool, String> {
    fits_parent(doc, parent, r)
}

/// showsParent(doc, parent, r).
pub fn walk_shows_parent(doc: &Doc, parent: &SRec, r: &SRec) -> Result<bool, String> {
    shows_parent(doc, parent, r)
}

/// planeUvs(ctx, r, tris).
pub fn walk_plane_uvs(ctx: &Ctx, r: &SRec, tris: &[f64]) -> Result<Option<Vec<f64>>, String> {
    plane_uvs(ctx, r, tris)
}

/// fitUvs(r, tris).
pub fn walk_fit_uvs(r: &SRec, tris: &[f64]) -> Result<Option<Vec<f64>>, String> {
    fit_uvs(r, tris)
}

/// clampFields(overallPart(r)) as the (u, v) clamp, None when the record has no whole-object part with a clamp.
pub fn walk_overall_clamp(r: &SRec) -> Result<Option<(bool, bool)>, String> {
    Ok(clamp_fields(overall_part(r)?.as_ref()))
}

/// texturedPieces(ctx, c, g): the pieces of a body, each a geometry object as the TypeScript gives it.
pub fn walk_textured_pieces(ctx: &mut Ctx, c: &SRec, g: &Value) -> Result<Vec<Value>, String> {
    textured_pieces(ctx, c, g)
}

/// textured_pieces of a geometry whose record holds no whole-object part, without building it as a Value: true when that
/// is so (its box noted, as textured_pieces notes it, and its pieces are the geometry alone), false when the record holds
/// that part (textured_pieces splits it).
pub fn walk_whole_alone(ctx: &mut Ctx, c: &SRec, tris: &[f64]) -> Result<bool, String> {
    if let Some(d) = texture_dict(c) {
        if holds_part(d.data, OVERALL)? {
            return Ok(false);
        }
    }
    note_box(ctx, tris);
    Ok(true)
}

/// What the walk does with a geometry whose record holds the whole object's part (walk_textured_uvs).
pub enum Textured {
    /// textured_pieces' Value branch takes it (the record holds parts it splits): the walk goes through Values
    Values,
    /// the geometry goes as it is
    Kept,
    /// the geometry with these uvs, and when Some, this texture clamp (else its own)
    Uvs(Vec<f64>, Option<Value>),
}

/// textured_pieces for a geometry whose record holds the whole object's part and no part held alone (the branch of
/// textured_pieces with `held` empty), without making its geometry a Value and back: the same uvs, clamp and box as that
/// branch gives (walk_whole_alone has noted the box already, and textured_pieces notes it again, as it did).
pub fn walk_textured_uvs(ctx: &mut Ctx, c: &SRec, tris: &[f64], uvs: Option<&[f64]>) -> Result<Textured, String> {
    note_box(ctx, tris);
    // the dict's part numbers decide the branch; only the whole object's part is read as an object (the same one
    // parts_of finds first)
    let Some(d) = texture_dict(c) else { return Ok(Textured::Kept) };
    let (held, overall) = dict_for_walk(d.data, OVERALL)?;
    if held {
        return Ok(Textured::Values);
    }
    let overall = match overall {
        Some(r) => Part::from_row(r),
        None => return Ok(Textured::Kept),
    };
    let look = look_of(ctx, c);
    let overall_texture = texture_of(&ctx.doc, look, ctx.texture)?;
    let outline = c.ty == EXTRUDE || c.ty == MULTI_EXTRUDE;
    let from_part = match uvs {
        Some(_) => None,
        None => {
            let (lo, hi) = corners(tris);
            part_uvs(ctx, &overall, overall_texture, tris, lo, hi, outline)
        }
    };
    let Some(u) = uvs.map(|u| u.to_vec()).or(from_part.clone()) else { return Ok(Textured::Kept) };
    let clamp = match (from_part.is_some(), clamp_fields(Some(&overall))) {
        (true, Some(c)) => Some(clamp_value(c)),
        _ => None,
    };
    Ok(Textured::Uvs(u, clamp))
}

/// overallUvs(ctx, c, g).
/// overall_uvs on the walk's own geometry, step for step, with no Value made of it: the box noted, and where the record's
/// look has a whole-object texture part, its uvs (and its clamp, where the part has one) set on the geometry, as spread
/// sets them; else the geometry as it was. The walk's every textured object passes here, and copying its triangles out
/// to a Value, cloning that object to spread the uvs in and reading it back was a sixth of a first 3D build.
pub fn walk_overall_uvs_geo(ctx: &mut Ctx, c: &SRec, mut g: crate::model3d_build::Geo) -> Result<crate::model3d_build::Geo, String> {
    let tris = &g.triangles;
    note_box(ctx, tris);
    let look = look_of(ctx, c);
    let Some(dict) = texture_dict(look) else { return Ok(g) };
    // the first part numbered OVERALL, as parts_of(..).find gives it, read from its table row
    let Some(overall) = dict_for_walk(dict.data, OVERALL)?.1.map(Part::from_row) else { return Ok(g) };
    let texture = texture_of(&ctx.doc, look, ctx.texture)?;
    let (lo, hi) = corners(tris);
    let uvs = part_uvs(ctx, &overall, texture, tris, lo, hi, false);
    if let Some(u) = uvs {
        g.uvs = Some(u);
        if let Some(cl) = clamp_fields(Some(&overall)) {
            g.texture_clamp = Some(clamp_value(cl));
        }
    }
    Ok(g)
}


/// polyPartUvs(ctx, c, tris).
pub fn walk_poly_part_uvs(ctx: &mut Ctx, c: &SRec, tris: &[f64]) -> Result<Option<Vec<f64>>, String> {
    poly_part_uvs(ctx, c, tris)
}

/// componentTexture(doc, slab, body, textures).
pub fn walk_component_texture(doc: &Doc, slab: &SRec, body: &SRec, textures: &[Res]) -> Result<f64, String> {
    component_texture(doc, slab, body, textures)
}

/// meshUvMap(r) as (texture, uvs, face parts, clamp).
pub fn walk_mesh_uv_map(r: &SRec) -> Result<Option<(f64, Vec<f64>, Option<Vec<f64>>, Option<(bool, bool)>)>, String> {
    Ok(mesh_uv_map(r)?.map(|m| (m.texture, m.uvs, m.face_parts, m.clamp)))
}

/// meshFaceTextures(ctx, c, ids, overall): each face's (texture, part); None when the record holds none.
pub fn walk_mesh_face_textures(ctx: &Ctx, c: &SRec, ids: &[f64], overall: f64) -> Result<Option<Vec<(f64, f64)>>, String> {
    mesh_face_textures(ctx, c, ids, overall)
}
