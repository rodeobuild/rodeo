//! edit.ts's record builders and readers that take their records as data, step for step (slice 12d): standExtrude and
//! standSweep (a new extrude's or sweep's settings, frame and box over its made records), meshRecords (a mesh and its
//! faces as records, with the bodies of its UV map and texture settings, which the caller wraps in aux records),
//! readClipboard (the clipboard's JSON decoded and checked) and readTexture (a texture's records and formats as trees).
//! Operations 920 to 924; src/vwxEditWasm.check.ts compares each with edit.ts to the bit.
//!
//! meshRecords hands back the bodies of its two aux records, not the records: edit.ts wraps each body with the document's
//! aux header and a new guid (newAux), which the module does not have. The check composes the records the same way.

use std::borrow::Cow;
use std::collections::HashMap;

use crate::dview::{set_f64, set_u16, set_u32, set_u64, u16, u32};
use crate::edit_records::{set_next, NEXT_MARK};
use crate::edit_solids::{face_normal, from_base64, read_tree, type_label};
use crate::edit_section::kept_part;
use crate::edit_sweep::mesh_pieces;
use crate::encode::{children_move_with, movable, turnable, write_bbox};
use crate::faces3d::faces_of;
use crate::texmap::{is_texture_dict, new_uv_map_dict, new_uv_texture_dict, read_texture_parts, write_texture_part, Change};
use crate::types::{num, BBox};
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

const BY_CLASS: usize = 0x24;
const ATTR_END: usize = 0x68;
const FRAME_ROWS: usize = 0xcc;
const FRAME_OFFSET: usize = 0x114;
const BOX_3D: usize = 0x9c;
const EXTRUDE_MATERIAL: usize = 0x88;
/// the texture part with no texture (edit.ts's TEXTURE_NONE)
const TEXTURE_NONE: f64 = 0.0;

/// record types edit.ts names: a record, a record format, a texture, and the types the clipboard's sets hold
const RECORD: u32 = 48;
const RECORD_FORMAT: u32 = 47;
const TEXTURE: u32 = 97;
const LIGHT: u32 = 81;
const VIEWPORT: u32 = 122;
const DIMENSION: u32 = 63;
const GENERIC_SOLID: u32 = 113;
const MESH_FACE: u32 = 41;

const FACE_COUNT: usize = 0xcc;
const FACE_CORNERS: usize = 0xce;
const FACE_UNBOXED: usize = 0x8d;
const MESH_COUNT: usize = 0xd0;
const MESH_VERTS: usize = 0xd4;
const MESH_VERT_SIZE: usize = 28;
const MESH_VERT_FLAGS: [u8; 4] = [0, 1, 0, 0];
/// plainMeshRecords's NO_BOUNDS (encode.ts): a 3D box this far out is left as it is
const NO_BOUNDS: f64 = 1e300;
/// an aux record's bytes before its body, which edit.ts's auxHeaderInto writes
const AUX_HEAD: usize = 0x50;
/// meshPlace.ts's MAX_FACE_CORNERS: a convex face is fans of this many corners
const MAX_FACE_CORNERS: usize = 10;

const CLIPBOARD_FORMAT: &str = "openvwx-objects-1";
const MAX_CLIPBOARD_BYTES: usize = 64 << 20;
const COLOR_SLOTS: usize = 4;

const DAMAGED: &str = "texture data is damaged";
const CLIPBOARD_DAMAGED: &str = "clipboard data is damaged";

/// the value's bytes, or the TypeScript's to say so (an argument of another type is the TypeScript's to read)
fn bytes_of(v: &Value) -> Result<&[u8], String> {
    v.as_bytes().ok_or_else(|| to_typescript("an argument that is not bytes"))
}

/// The items of a JavaScript array as the module reads it: an array of values, or a plain number[] (packed). None when
/// the value is not an array.
fn list_of(v: &Value) -> Option<Cow<'_, [Value]>> {
    match v {
        Value::Arr(a) => Some(Cow::Borrowed(a.as_slice())),
        Value::Nums(n) => Some(Cow::Owned(n.iter().map(|x| Value::Num(*x)).collect())),
        _ => None,
    }
}

/// typeof v === "string": a string, or one with an unpaired surrogate
fn is_string(v: &Value) -> bool {
    matches!(v, Value::Str(_) | Value::Str16(_))
}

fn box_of(v: &Value) -> BBox {
    BBox { x0: num(v.get("x0")), y0: num(v.get("y0")), x1: num(v.get("x1")), y1: num(v.get("y1")) }
}

/// d.set(src, at): a copy that must fit (a TypedArray's RangeError past the end is the TypeScript's to throw)
fn copy_into(d: &mut [u8], at: usize, src: &[u8]) -> Result<(), String> {
    if at + src.len() > d.len() {
        return Err(to_typescript("the copy goes past the record"));
    }
    d[at..at + src.len()].copy_from_slice(src);
    Ok(())
}

/// The change writeTexturePart takes to set a part's texture to none.
fn texture_none() -> Value {
    Value::Obj(vec![("texture".into(), Value::Num(TEXTURE_NONE))])
}

// ---- standExtrude and standSweep ------------------------------------------------------------------------------------

/// standExtrude(made, r, box, height, low): sets up the made records `made` (header first, term last) to stand from
/// `low` to `height` over `box`, with `r`'s class, attributes and material, and none of the template's textures.
pub fn stand_extrude(made: &mut [Vec<u8>], class_index: f64, r: &[u8], bx: BBox, height: f64, low: f64) -> Result<(), String> {
    let (first, rest) = match made.split_first_mut() {
        Some(split) => split,
        None => return Err(to_typescript("no record to stand")),
    };
    set_u16(first, 0x1a, 0)?;
    set_u32(first, 0x20, js::to_uint32(class_index))?;
    set_u16(first, BY_CLASS, u16(r, BY_CLASS)?)?;
    let from = r.len().min(0x50);
    let to = r.len().min(ATTR_END).max(from);
    copy_into(first, 0x50, &r[from..to])?;
    let material = if r.len() >= EXTRUDE_MATERIAL + 4 { u32(r, EXTRUDE_MATERIAL)? } else { 0 };
    set_u32(first, EXTRUDE_MATERIAL, material)?;
    // its own frame is the layer's at 0: the profile keeps its coordinates and stands on the ground
    for (i, v) in [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0].into_iter().enumerate() {
        set_f64(first, FRAME_ROWS + 8 * i, v)?;
    }
    for (i, v) in [0.0, 0.0, 0.0].into_iter().enumerate() {
        set_f64(first, FRAME_OFFSET + 8 * i, v)?;
    }
    for (i, v) in [bx.x1, bx.y1, height, bx.x0, bx.y0, low].into_iter().enumerate() {
        set_f64(first, BOX_3D + 8 * i, v)?;
    }
    write_bbox(first, bx, 0x68)?;
    // made.slice(1, -1): the aux records, all but the term; their texture parts go to no texture
    let owner = first[0x19] as u32;
    let aux_count = rest.len().saturating_sub(1);
    for aux in rest[..aux_count].iter_mut() {
        // recOfData reads the owner's two halves at 0x26 and 0x2a
        if aux.len() < 0x2e {
            return Err(to_typescript("a record too short to read its owner"));
        }
        if is_texture_dict(aux[0x19] as u32, aux) {
            for part in read_texture_parts(aux, owner)? {
                let p = part.get("part").and_then(|v| v.as_f64()).unwrap_or(f64::NAN);
                write_texture_part(aux, p, &Change { obj: &texture_none() })?;
            }
        }
    }
    Ok(())
}

/// standSweep(made, r, box, arc): a new sweep's settings from its profile `r`, and its frame: the profile stands up in
/// the plane through the middle of its plan box, its bottom on the layer, so it turns about the upright through its left
/// edge. The 3D box and plan box fit what `arc` degrees of turning sweeps out.
pub fn stand_sweep(made: &mut [Vec<u8>], class_index: f64, r: &[u8], bx: BBox, arc: f64) -> Result<(), String> {
    stand_extrude(made, class_index, r, bx, 0.0, 0.0)?;
    let d = &mut made[0];
    let cy = (bx.y0 + bx.y1) / 2.0;
    // own x stays x, own y goes up, own z goes towards -y
    for (i, v) in [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, -1.0, 0.0].into_iter().enumerate() {
        set_f64(d, FRAME_ROWS + 8 * i, v)?;
    }
    for (i, v) in [0.0, cy, -bx.y0].into_iter().enumerate() {
        set_f64(d, FRAME_OFFSET + 8 * i, v)?;
    }
    // the turn's reach: x0 + dx sin and dx cos for dx from 0 to the profile's width
    let reach = bx.x1 - bx.x0;
    // [0, arc, ...[90, 180, 270] below arc], each as (a * Math.PI) / 180
    let mut degs = vec![0.0, arc];
    degs.extend([90.0, 180.0, 270.0].into_iter().filter(|a| *a < arc));
    let angles: Vec<f64> = degs.iter().map(|a| (a * std::f64::consts::PI) / 180.0).collect();
    let sin: Vec<f64> = angles.iter().map(|a| js::sin(*a)).collect();
    let cos: Vec<f64> = angles.iter().map(|a| js::cos(*a)).collect();
    // Math.min(0, ...list) and Math.max(0, ...list)
    let with_zero = |list: &[f64]| -> Vec<f64> {
        let mut v = vec![0.0];
        v.extend_from_slice(list);
        v
    };
    let x0 = bx.x0 + reach * js::min_of(&with_zero(&sin));
    let x1 = bx.x0 + reach * js::max_of(&with_zero(&sin));
    let z0 = reach * js::min_of(&with_zero(&cos));
    let z1 = reach * js::max_of(&with_zero(&cos));
    for (i, v) in [x1, bx.y1, z1, x0, bx.y0, z0].into_iter().enumerate() {
        set_f64(d, BOX_3D + 8 * i, v)?;
    }
    // in plan: own x is x, own z is cy - z
    write_bbox(d, BBox { x0, y0: cy - z1, x1, y1: cy - z0 }, 0x68)
}

// ---- meshRecords ----------------------------------------------------------------------------------------------------

/// A face as meshRecords takes it: its record's bytes, its corners (x, y, z triples) and (u, v) pairs when mapped.
pub struct FaceIn {
    pub like: Vec<u8>,
    pub corners: Vec<f64>,
    pub uvs: Option<Vec<f64>>,
}

/// What meshRecords makes before its aux records are wrapped: the mesh, the faces, and the bodies of the UV map and the
/// texture settings when mapped (the caller wraps each as edit.ts's newAux does).
pub struct MeshOut {
    pub mesh: Vec<u8>,
    pub faces: Vec<Vec<u8>>,
    pub bodies: Option<(Vec<u8>, Vec<u8>)>,
}

/// A number's identity as JavaScript's String(n) gives it: -0 is 0, and every NaN is one key.
fn canon(x: f64) -> u64 {
    if x.is_nan() {
        f64::NAN.to_bits()
    } else if x == 0.0 {
        0
    } else {
        x.to_bits()
    }
}

/// look(d, from): the record's length, its class, and the attributes of `from`.
fn look(d: &mut [u8], cls: f64, from: &[u8]) -> Result<(), String> {
    let len = d.len() as u64;
    set_u64(d, 0, len)?;
    set_u64(d, 0x10, 0)?;
    set_u16(d, 0x1a, 0)?;
    set_u32(d, 0x20, js::to_uint32(cls))?;
    if from.len() >= ATTR_END {
        set_u16(d, BY_CLASS, u16(from, BY_CLASS)?)?;
        copy_into(d, 0x50, &from[0x50..ATTR_END])?;
    }
    Ok(())
}

/// meshRecords(shell, cls, like, faces, map): the mesh in class `cls` drawn with `like`'s attributes, and its faces. With
/// a texture, each face's (u, v) at its corners, a vertex for each distinct corner (point, (u, v) and face normal), and the
/// bodies of the UV map and texture settings. Each face is its own `like`, in the mesh's class.
pub fn mesh_records(head: &[u8], face_shell: &[u8], cls: f64, like: &[u8], faces: &[FaceIn], texture: Option<f64>) -> Result<MeshOut, String> {
    let mapped = texture.is_some();
    // a corner's key: its point, its (u, v) and the number of its face's normal (0 when unmapped)
    let mut numbered: HashMap<([u64; 5], u32), u32> = HashMap::new();
    let mut normal_ids: HashMap<String, u32> = HashMap::new();
    let mut points: Vec<f64> = Vec::new();
    let mut normals: Vec<f64> = Vec::new();
    let mut uvs: Vec<f64> = Vec::new();
    let mut recs: Vec<Vec<u8>> = Vec::with_capacity(faces.len());
    for face in faces {
        if face.corners.len() % 3 != 0 {
            return Err(to_typescript("corners that are not whole triples"));
        }
        let n = face.corners.len() / 3;
        let normal = if mapped { Some(face_normal(&face.corners).ok_or_else(|| to_typescript("corners that are not whole triples"))?) } else { None };
        let normal_id = match normal {
            Some(nv) => {
                // the normal's text, as the TypeScript keys it (toFixed(6) of each component)
                let key = format!("{},{},{}", js::to_fixed(nv[0], 6), js::to_fixed(nv[1], 6), js::to_fixed(nv[2], 6));
                let next = normal_ids.len() as u32 + 1;
                *normal_ids.entry(key).or_insert(next)
            }
            None => 0,
        };
        let mut d = vec![0u8; FACE_CORNERS + 4 * n];
        copy_into(&mut d, 0, face_shell)?;
        look(&mut d, cls, &face.like)?;
        let mut d = set_next(&d, true)?;
        d[FACE_UNBOXED] = 1;
        for (i, v) in [-f64::MAX, f64::MAX, f64::MAX, -f64::MAX].into_iter().enumerate() {
            set_f64(&mut d, 0x68 + 8 * i, v)?;
        }
        for (i, v) in [-1.0, -1.0, -1.0, 1.0, 1.0, 1.0].into_iter().enumerate() {
            set_f64(&mut d, 0x9c + 8 * i, v * f64::MAX)?;
        }
        set_u16(&mut d, FACE_COUNT, (n & 0xffff) as u16)?;
        for i in 0..n {
            let p = [face.corners[3 * i], face.corners[3 * i + 1], face.corners[3 * i + 2]];
            let (uv0, uv1) = if mapped {
                // at?.[2 * i] ?? 0: a missing (u, v) is 0
                let at = |k: usize| face.uvs.as_ref().and_then(|u| u.get(k).copied()).unwrap_or(0.0);
                (at(2 * i), at(2 * i + 1))
            } else {
                (0.0, 0.0)
            };
            let key = ([canon(p[0]), canon(p[1]), canon(p[2]), canon(uv0), canon(uv1)], normal_id);
            let v = match numbered.get(&key) {
                Some(v) => *v,
                None => {
                    let v = (points.len() / 3 + 1) as u32;
                    numbered.insert(key, v);
                    points.extend_from_slice(&p);
                    if let Some(nv) = normal {
                        normals.extend_from_slice(&nv);
                        uvs.push(uv0);
                        uvs.push(uv1);
                    }
                    v
                }
            };
            set_u32(&mut d, FACE_CORNERS + 4 * i, v)?;
        }
        recs.push(d);
    }
    let n = points.len() / 3;
    let mut m = vec![0u8; MESH_VERTS + MESH_VERT_SIZE * n];
    copy_into(&mut m, 0, head)?;
    look(&mut m, cls, like)?;
    set_u32(&mut m, MESH_COUNT, n as u32)?;
    let mut lo = [f64::INFINITY; 3];
    let mut hi = [f64::NEG_INFINITY; 3];
    for i in 0..n {
        for k in 0..3 {
            let v = points[3 * i + k];
            set_f64(&mut m, MESH_VERTS + MESH_VERT_SIZE * i + 8 * k, v)?;
            lo[k] = js::min(lo[k], v);
            hi[k] = js::max(hi[k], v);
        }
        copy_into(&mut m, MESH_VERTS + MESH_VERT_SIZE * i + 24, &MESH_VERT_FLAGS)?;
    }
    write_bbox(&mut m, BBox { x0: lo[0], y0: lo[1], x1: hi[0], y1: hi[1] }, 0x68)?;
    for (i, v) in [hi[0], hi[1], hi[2], lo[0], lo[1], lo[2]].into_iter().enumerate() {
        set_f64(&mut m, BOX_3D + 8 * i, v)?;
    }
    let bodies = match texture {
        Some(t) => {
            let map = new_uv_map_dict(&normals, &uvs, recs.len() as f64)?;
            let tex = new_uv_texture_dict(t)?;
            // the mesh then has aux records ahead of its faces (edit.ts sets its next marker)
            set_u64(&mut m, 0x10, 1)?;
            Some((map, tex))
        }
        None => None,
    };
    Ok(MeshOut { mesh: m, faces: recs, bodies })
}

// ---- plainMeshRecords over a whole call (925) -----------------------------------------------------------------------

/// The vertices of one part's mesh, numbered from 1 in the order first met (meshPlace.ts's Vertices): two corners are one
/// vertex when their numbers are equal (0 and -0 alike, every NaN alike), and the vertex keeps its first corner's numbers.
#[derive(Default)]
struct PartVerts {
    /// each vertex's key (canon of its numbers), in the order numbered
    keys: Vec<[u64; 3]>,
    /// each vertex's numbers, as first met
    pts: Vec<f64>,
    /// open addressing: 0 empty, else the vertex's number; a part has at most one vertex per corner, so it never fills
    table: Vec<u32>,
    mask: usize,
}

impl PartVerts {
    /// Empties the table for a part of `corners` corners at most.
    fn clear(&mut self, corners: usize) {
        self.keys.clear();
        self.pts.clear();
        let size = (2 * corners.max(8)).next_power_of_two();
        self.table.clear();
        self.table.resize(size, 0);
        self.mask = size - 1;
    }

    fn number(&mut self, x: f64, y: f64, z: f64) -> u32 {
        let key = [canon(x), canon(y), canon(z)];
        let mut h = (key[0].wrapping_mul(0x9e37_79b9_7f4a_7c15) ^ key[1].rotate_left(21).wrapping_mul(0xc2b2_ae3d_27d4_eb4f) ^ key[2].rotate_left(42).wrapping_mul(0x1656_67b1_9e37_79f9)) as usize;
        h ^= h >> 29;
        let mut i = h & self.mask;
        loop {
            let v = self.table[i];
            if v == 0 {
                self.keys.push(key);
                self.pts.extend_from_slice(&[x, y, z]);
                let n = self.keys.len() as u32;
                self.table[i] = n;
                return n;
            }
            if self.keys[v as usize - 1] == key {
                return v;
            }
            i = (i + 1) & self.mask;
        }
    }
}

/// Math.hypot(x, y, z) as V8 computes it: meshPlace.ts's hypot3, operation for operation.
fn hypot3(x: f64, y: f64, z: f64) -> f64 {
    let (ax, ay, az) = (x.abs(), y.abs(), z.abs());
    if ax == f64::INFINITY || ay == f64::INFINITY || az == f64::INFINITY {
        return f64::INFINITY;
    }
    let mut max = ax;
    if ay > max {
        max = ay;
    }
    if az > max {
        max = az;
    }
    if max == 0.0 && ay == 0.0 && az == 0.0 {
        return max;
    }
    let mut sum = 0.0f64;
    let mut comp = 0.0f64;
    for a in [ax, ay, az] {
        let n = a / max;
        let s = n * n - comp;
        let p = sum + s;
        comp = p - sum - s;
        sum = p;
    }
    sum.sqrt() * max
}

/// meshPlace.ts's sixPlaces: a whole number for toFixed(6) of a part of a unit normal, alike for two exactly when their
/// texts are. toFixed rounds the exact number, a tie away from 0: past the product's own rounding, which mul_add gives.
fn six_places(x: f64) -> i32 {
    if x.is_nan() {
        return i32::MAX;
    }
    let a = x.abs();
    let m = a * 1e6;
    let mut n = m.floor();
    let rest = m - n - 0.5;
    if rest > 1e-6 || (rest > -1e-6 && rest + a.mul_add(1e6, -m) >= 0.0) {
        n += 1.0;
    }
    if x < 0.0 {
        -(n as i32) - 1
    } else {
        n as i32
    }
}

/// The vertices of a part with a texture (meshPlace.ts's MappedVertices): two corners are one when their numbers, their
/// (u, v) and their faces' normals to six places are alike; the vertex keeps the first's.
#[derive(Default)]
struct MappedVerts {
    keys: Vec<([u64; 5], [i32; 3])>,
    pts: Vec<f64>,
    uvs: Vec<f64>,
    normals: Vec<f64>,
    table: Vec<u32>,
    mask: usize,
    /// the normal of the face being read, and to six places
    normal: [f64; 3],
    places: [i32; 3],
}

impl MappedVerts {
    fn clear(&mut self, corners: usize) {
        self.keys.clear();
        self.pts.clear();
        self.uvs.clear();
        self.normals.clear();
        let size = (2 * corners.max(8)).next_power_of_two();
        self.table.clear();
        self.table.resize(size, 0);
        self.mask = size - 1;
    }

    /// The face to come has this normal (Newell's sums), of length 1 from here on; [0, 0, 1] for one with no area.
    fn face(&mut self, n: [f64; 3]) {
        let len = hypot3(n[0], n[1], n[2]);
        self.normal = if len > 0.0 { [n[0] / len, n[1] / len, n[2] / len] } else { [0.0, 0.0, 1.0] };
        self.places = [six_places(self.normal[0]), six_places(self.normal[1]), six_places(self.normal[2])];
    }

    fn number(&mut self, p: [f64; 3], uv: [f64; 2]) -> u32 {
        let key = ([canon(p[0]), canon(p[1]), canon(p[2]), canon(uv[0]), canon(uv[1])], self.places);
        let mut h = 0u64;
        for k in key.0 {
            h = (h.rotate_left(23) ^ k).wrapping_mul(0x9e37_79b9_7f4a_7c15);
        }
        for k in key.1 {
            h = (h.rotate_left(23) ^ k as u32 as u64).wrapping_mul(0xc2b2_ae3d_27d4_eb4f);
        }
        h ^= h >> 32;
        let mut i = h as usize & self.mask;
        loop {
            let v = self.table[i];
            if v == 0 {
                self.keys.push(key);
                self.pts.extend_from_slice(&p);
                self.uvs.extend_from_slice(&uv);
                self.normals.extend_from_slice(&self.normal);
                let n = self.keys.len() as u32;
                self.table[i] = n;
                return n;
            }
            if self.keys[v as usize - 1] == key {
                return v;
            }
            i = (i + 1) & self.mask;
        }
    }
}

/// The face a piece is of, for a part with a texture: its corners, and its (u, v) at each when it gives them all.
#[derive(Clone, Copy)]
struct OfFace<'a> {
    corners: &'a [f64],
    uvs: Option<&'a [f64]>,
}

impl OfFace<'_> {
    /// cornerUvs: the (u, v) of the face's first corner at `p`, 0, 0 when it gives none.
    fn at(&self, p: [f64; 3]) -> [f64; 2] {
        if let Some(uvs) = self.uvs {
            for (k, c) in self.corners.chunks_exact(3).enumerate() {
                if c[0] == p[0] && c[1] == p[1] && c[2] == p[2] {
                    return [uvs[2 * k], uvs[2 * k + 1]];
                }
            }
        }
        [0.0, 0.0]
    }
}

/// One whole call's plain parts, built into one buffer: each part's records (its mesh, its faces, its term) in order.
#[derive(Default)]
struct PlainOut {
    bytes: Vec<u8>,
    /// the end of each record in `bytes`, in order
    ends: Vec<u32>,
    /// the records each part made (0 when it made none, as plainMeshRecords gives null)
    counts: Vec<u32>,
}

/// The face records of the part being built: the face's head (its record up to its corners) and the faces' bytes.
struct FaceSink {
    head: Vec<u8>,
    verts: PartVerts,
    /// the vertices of a part with a texture (`mapped`), instead of `verts`
    mapped_verts: MappedVerts,
    mapped: bool,
    bytes: Vec<u8>,
    ends: Vec<usize>,
}

impl FaceSink {
    /// plainMeshRecords's face(src, n, first, from): a face record of `n` corners, the first from `src`'s corner `first`,
    /// then `src`'s corners from `from` on (a fan's, or a piece's).
    fn face(&mut self, src: &[f64], n: usize, first: usize, from: usize, of: OfFace) -> Result<(), String> {
        let start = self.bytes.len();
        self.bytes.extend_from_slice(&self.head);
        self.bytes.resize(start + FACE_CORNERS + 4 * n, 0);
        let d = &mut self.bytes[start..];
        set_u64(d, 0, (FACE_CORNERS + 4 * n) as u64)?;
        set_u16(d, FACE_COUNT, n as u16)?;
        if self.mapped {
            let corner = |i: usize| -> Result<[f64; 3], String> {
                let o = 3 * if i == 0 { first } else { from + i - 1 };
                Ok([sample(src, o)?, sample(src, o + 1)?, sample(src, o + 2)?])
            };
            // the piece's own normal (faceNormal)
            let mut nrm = [0.0f64; 3];
            for i in 0..n {
                let a = corner(i)?;
                let b = corner((i + 1) % n)?;
                nrm[0] += (a[1] - b[1]) * (a[2] + b[2]);
                nrm[1] += (a[2] - b[2]) * (a[0] + b[0]);
                nrm[2] += (a[0] - b[0]) * (a[1] + b[1]);
            }
            self.mapped_verts.face(nrm);
            for i in 0..n {
                let p = corner(i)?;
                let v = self.mapped_verts.number(p, of.at(p));
                set_u32(d, FACE_CORNERS + 4 * i, v)?;
            }
            self.ends.push(self.bytes.len());
            return Ok(());
        }
        let o = 3 * first;
        let v = self.verts.number(sample(src, o)?, sample(src, o + 1)?, sample(src, o + 2)?);
        set_u32(d, FACE_CORNERS, v)?;
        for i in 1..n {
            let o = 3 * (from + i - 1);
            let v = self.verts.number(sample(src, o)?, sample(src, o + 1)?, sample(src, o + 2)?);
            set_u32(d, FACE_CORNERS + 4 * i, v)?;
        }
        self.ends.push(self.bytes.len());
        Ok(())
    }

    /// Every face's record up to its corners, as meshRecords starts each (its length aside), for faces drawn as `like`.
    fn start(&mut self, face_shell: &[u8], cls: f64, like: &[u8]) -> Result<(), String> {
        self.head.copy_from_slice(face_shell);
        look(&mut self.head, cls, like)?;
        set_u64(&mut self.head, 0x08, NEXT_MARK)?;
        self.head[FACE_UNBOXED] = 1;
        for (i, v) in [-f64::MAX, f64::MAX, f64::MAX, -f64::MAX].into_iter().enumerate() {
            set_f64(&mut self.head, 0x68 + 8 * i, v)?;
        }
        for (i, v) in [-1.0, -1.0, -1.0, 1.0, 1.0, 1.0].into_iter().enumerate() {
            set_f64(&mut self.head, 0x9c + 8 * i, v * f64::MAX)?;
        }
        Ok(())
    }

    /// The records of one face of whole corners, every number finite: meshPieces of it, each a face record.
    /// `uvs` its (u, v) at each corner, for a part with a texture.
    fn add(&mut self, f: &[f64], uvs: Option<&[f64]>, edge_len: &mut Vec<f64>) -> Result<(), String> {
        let of = OfFace { corners: f, uvs };
        let n = f.len() / 3;
        if n < 3 {
            return Ok(());
        }
        // the face's normal (Newell's method)
        let (mut n0, mut n1, mut n2) = (0.0f64, 0.0f64, 0.0f64);
        for i in 0..n {
            let a = 3 * i;
            let b = 3 * ((i + 1) % n);
            n0 += (f[a + 1] - f[b + 1]) * (f[a + 2] + f[b + 2]);
            n1 += (f[a + 2] - f[b + 2]) * (f[a] + f[b]);
            n2 += (f[a] - f[b]) * (f[a + 1] + f[b + 1]);
        }
        // the convexity test: decided without Math.hypot where the ratio is clear of its line (convex_fast), else by the
        // engine's Math.hypot (convex_by_hypot), as meshPieces' test reads it
        let convex = match convex_fast(f, n, [n0, n1, n2]) {
            Some(c) => c,
            None => convex_by_hypot(f, n, [n0, n1, n2], edge_len),
        };
        if !convex {
            // no area, or not convex: meshPieces's own cutting
            for piece in mesh_pieces(f)? {
                if piece.len() < 9 {
                    return Err(to_typescript("a piece with fewer than three corners"));
                }
                self.face(&piece, piece.len() / 3, 0, 1, of)?;
            }
            return Ok(());
        }
        // itself, or fans from its first corner
        let mut s = 1;
        while s < n - 1 {
            let e = (s + MAX_FACE_CORNERS - 2).min(n - 1);
            self.face(f, e - s + 2, 0, s, of)?;
            s = e;
        }
        Ok(())
    }
}

/// The mesh's own record as meshRecords writes it, added to `bytes`: its vertices and boxes, each point raised by `dz`
/// (liftRecord's) when given.
fn put_mesh(bytes: &mut Vec<u8>, head: &[u8], cls: f64, like: &[u8], pts: &[f64], dz: Option<f64>) -> Result<(), String> {
    let nv = pts.len() / 3;
    let start = bytes.len();
    bytes.extend_from_slice(head);
    bytes.resize(start + MESH_VERTS + MESH_VERT_SIZE * nv, 0);
    let m = &mut bytes[start..];
    look(m, cls, like)?;
    set_u32(m, MESH_COUNT, nv as u32)?;
    // (without dz a -0 stays as it is: adding 0 would lose its sign)
    let raised = |z: f64| dz.map_or(z, |dz| z + dz);
    let mut lo = [f64::INFINITY; 3];
    let mut hi = [f64::NEG_INFINITY; 3];
    for i in 0..nv {
        let o = MESH_VERTS + MESH_VERT_SIZE * i;
        for k in 0..3 {
            let v = pts[3 * i + k];
            set_f64(m, o + 8 * k, if k == 2 { raised(v) } else { v })?;
            lo[k] = js::min(lo[k], v);
            hi[k] = js::max(hi[k], v);
        }
        m[o + 24..o + 28].copy_from_slice(&MESH_VERT_FLAGS);
    }
    write_bbox(m, BBox { x0: lo[0], y0: lo[1], x1: hi[0], y1: hi[1] }, 0x68)?;
    // liftRecord's 3D box, raised unless it is no box
    let lift = |z: f64| if hi[2].abs() >= NO_BOUNDS { z } else { raised(z) };
    for (i, v) in [hi[0], hi[1], lift(hi[2]), lo[0], lo[1], lift(lo[2])].into_iter().enumerate() {
        set_f64(m, 0x9c + 8 * i, v)?;
    }
    Ok(())
}

/// The parts of one object that meshOfTriangles makes a mesh of: each owner's triangles, one after another.
pub struct TriangleParts<'a> {
    pub tris: &'a [f64],
    /// each owner's first number in tris, then the end
    pub starts: &'a [u32],
    /// each owner's first `like_len` bytes (its attributes, read where has[k] is 1)
    pub likes: &'a [u8],
    pub like_len: usize,
    pub has: &'a [u8],
}

/// The plane a 3D section cuts at (edit.ts's SectionFrame).
pub struct Plane {
    pub a: (f64, f64),
    pub ux: f64,
    pub uy: f64,
    pub side: f64,
}

/// meshRecords(shell, cls, like, faces) of an object's faces, without its term: the faces of each owner's triangles
/// (facesOf), cut at `plane` first when given (keptPart), as the pieces a mesh holds (meshPieces), drawn as their owner.
/// {bytes, ends}: the mesh, then its faces; both empty when there is no face.
pub fn mesh_of_triangles(head: &[u8], face_shell: &[u8], cls: f64, like: &[u8], parts: &TriangleParts, plane: Option<&Plane>) -> Result<Value, String> {
    let owners = parts.has.len();
    if face_shell.len() != FACE_CORNERS || head.len() != MESH_VERTS || parts.starts.len() != owners + 1 || parts.likes.len() != parts.like_len * owners || parts.like_len < ATTR_END {
        return Err(to_typescript("a shell or parts of another shape"));
    }
    // earcut and the welding read finite numbers only
    if !parts.tris.iter().all(|x| x.is_finite()) {
        return Err(to_typescript("a coordinate that is not finite"));
    }
    let mut sink = FaceSink { head: vec![0u8; FACE_CORNERS], verts: PartVerts::default(), mapped_verts: MappedVerts::default(), mapped: false, bytes: Vec::new(), ends: Vec::new() };
    let mut edge_len: Vec<f64> = Vec::new();
    let mut faces: Vec<(usize, Vec<Vec<f64>>)> = Vec::with_capacity(owners);
    let mut corners = 0;
    for k in 0..owners {
        let tris = parts.tris.get(parts.starts[k] as usize..parts.starts[k + 1] as usize).ok_or_else(|| to_typescript("starts past the triangles"))?;
        let of = match plane {
            Some(p) => faces_of(&kept_part(tris, p.a, p.ux, p.uy, p.side))?,
            None => faces_of(tris)?,
        };
        corners += of.iter().map(|f| f.len()).sum::<usize>();
        faces.push((k, of));
    }
    // a vertex for each distinct corner at most, whatever the pieces
    sink.verts.clear(corners / 3 + 1);
    for (k, of) in &faces {
        let from: &[u8] = if parts.has[*k] == 1 { &parts.likes[k * parts.like_len..(k + 1) * parts.like_len] } else { &[] };
        sink.start(face_shell, cls, from)?;
        for f in of {
            sink.add(f, None, &mut edge_len)?;
        }
    }
    let mut bytes: Vec<u8> = Vec::new();
    let mut ends: Vec<u32> = Vec::with_capacity(sink.ends.len() + 1);
    if !sink.ends.is_empty() {
        bytes.reserve_exact(MESH_VERTS + MESH_VERT_SIZE * (sink.verts.pts.len() / 3) + sink.bytes.len());
        put_mesh(&mut bytes, head, cls, like, &sink.verts.pts, None)?;
        let base = bytes.len();
        ends.push(base as u32);
        bytes.extend_from_slice(&sink.bytes);
        ends.extend(sink.ends.iter().map(|e| (base + e) as u32));
    }
    Ok(Obj::new().set("bytes", Value::Bytes(bytes)).set("ends", Value::U32s(ends)).into())
}

/// plainMeshRecords' convexity test by Math.hypot (the engine's): the normal's length and each edge's, each length once.
/// The TypeScript takes each edge's length twice (as the last corner's and the next one's); the same values come of it.
fn convex_by_hypot(f: &[f64], n: usize, nrm: [f64; 3], edge_len: &mut Vec<f64>) -> bool {
    let normal_len = js::hypot3(nrm[0], nrm[1], nrm[2]);
    if !(normal_len > 0.0) {
        return false;
    }
    edge_len.clear();
    for i in 0..n {
        let a = 3 * i;
        let b = 3 * ((i + 1) % n);
        edge_len.push(js::hypot3(f[b] - f[a], f[b + 1] - f[a + 1], f[b + 2] - f[a + 2]));
    }
    for i in 0..n {
        let a = 3 * (i % n);
        let b = 3 * ((i + 1) % n);
        let cc = 3 * ((i + 2) % n);
        let (u0, u1, u2) = (f[b] - f[a], f[b + 1] - f[a + 1], f[b + 2] - f[a + 2]);
        let (v0, v1, v2) = (f[cc] - f[b], f[cc + 1] - f[b + 1], f[cc + 2] - f[b + 2]);
        let t = (u1 * v2 - u2 * v1) * nrm[0] + (u2 * v0 - u0 * v2) * nrm[1] + (u0 * v1 - u1 * v0) * nrm[2];
        if !(t / (normal_len * js::max(edge_len[i] * edge_len[(i + 1) % n], 1e-300)) >= -1e-9) {
            return false;
        }
    }
    true
}

/// The same test without Math.hypot, where it is clear: each length is the square root of its squares, which is within a
/// few ulps of the engine's hypot (the engines' hypot is within a few ulps of the true length too), so a ratio more than
/// 1e-12 (relative) from the line -1e-9 comes out the same either way. None when a ratio is that near the line, a value
/// is too big or too small for the squares to keep their bits, or a ratio is NaN: the caller then asks the engine.
fn convex_fast(f: &[f64], n: usize, nrm: [f64; 3]) -> Option<bool> {
    fn fine(x: f64) -> bool {
        x == 0.0 || (1e-100..=1e100).contains(&x.abs())
    }
    fn length(v: [f64; 3]) -> f64 {
        (v[0] * v[0] + v[1] * v[1] + v[2] * v[2]).sqrt()
    }
    if !nrm.iter().all(|&x| fine(x)) {
        return None;
    }
    let normal_len = length(nrm);
    if normal_len == 0.0 {
        return Some(false);
    }
    // the edge from corner i to corner i+1, as the exact test reads it (each edge read once: it is the next face's u)
    let edge = |i: usize| -> Option<([f64; 3], f64)> {
        let a = 3 * (i % n);
        let b = 3 * ((i + 1) % n);
        let v = [f[b] - f[a], f[b + 1] - f[a + 1], f[b + 2] - f[a + 2]];
        if v.iter().all(|&x| fine(x)) {
            Some((v, length(v)))
        } else {
            None
        }
    };
    let (mut u, mut lu) = edge(0)?;
    for i in 0..n {
        let (v, lv) = edge(i + 1)?;
        let t = (u[1] * v[2] - u[2] * v[1]) * nrm[0] + (u[2] * v[0] - u[0] * v[2]) * nrm[1] + (u[0] * v[1] - u[1] * v[0]) * nrm[2];
        let r = t / (normal_len * (lu * lv).max(1e-300));
        let q = -1e-9;
        if r.is_nan() || (r - q).abs() <= 1e-12 * (r.abs() + q.abs()) {
            return None;
        }
        if r < q {
            return Some(false);
        }
        u = v;
        lu = lv;
    }
    Some(true)
}

/// src[i], or the TypeScript's to say so (a corner that runs past the face is undefined there, which the module can't give)
fn sample(src: &[f64], i: usize) -> Result<f64, String> {
    src.get(i).copied().ok_or_else(|| to_typescript("a corner past the face"))
}

/// A list of numbers the module reads in place when it is one (F64s, Nums); any other kind is made into numbers.
fn f64s_of(v: &Value) -> Option<Cow<'_, [f64]>> {
    match v {
        Value::F64s(n) | Value::Nums(n) => Some(Cow::Borrowed(n.as_slice())),
        _ => v.nums().map(Cow::Owned),
    }
}

/// A list of whole numbers read in place when it is a U32s (a Uint32Array); any other kind is made into them.
fn u32s_of(v: &Value) -> Option<Cow<'_, [u32]>> {
    match v {
        Value::U32s(n) => Some(Cow::Borrowed(n.as_slice())),
        _ => v.nums().map(|n| Cow::Owned(n.iter().map(|x| *x as u32).collect())),
    }
}

/// plainMeshRecords(shell, cls, like, faces, meshPieces, dz) for every part of one call (meshPlace.ts), in one pass.
/// Inputs: the shell's head, face and term bytes; `likes`, each part's `like` (the shell's head length each); `cls`, each
/// part's class; `dz`, the layer's elevation; `counts`, each part's faces; `starts`, each part's faces' places in its
/// corners (counts + 1 numbers a part, from its first corner, one after another: the flat faces of a MeshPart); `corners`,
/// each part's corners' numbers, one part after another. Gives {bytes, ends, counts}: the records in `bytes` (each part's mesh, faces, term),
/// `ends` their ends, `counts` the records of each part (0 for none). Faces that don't read as whole, or are not
/// convex, are as plainMeshRecords cuts them (mesh_pieces for the latter).
/// For parts with a texture, three more: `textures`, each part's texture (0 for none); `uvs`, those parts' (u, v), one part
/// after another; `uvStarts`, their faces' places in their part's `uvs` (counts + 1 numbers a part). Such a part has two
/// aux records after its mesh, the UV map and the texture settings, whose first AUX_HEAD bytes are left 0 for the caller.
pub fn plain_mesh_records(input: &Value) -> Result<Value, String> {
    let arg = |i: usize| input.at(i);
    let head = bytes_of(arg(0))?;
    let face_shell = bytes_of(arg(1))?;
    let term = bytes_of(arg(2))?;
    let likes = bytes_of(arg(3))?;
    // the big lists are read in place (a Float64Array is F64s, which nums() would copy whole)
    let cls = f64s_of(arg(4)).ok_or_else(|| to_typescript("classes that are not numbers"))?;
    let dz = num(arg(5));
    let counts = f64s_of(arg(6)).ok_or_else(|| to_typescript("counts that are not numbers"))?;
    let starts = u32s_of(arg(7)).ok_or_else(|| to_typescript("starts that are not whole numbers"))?;
    let corners = f64s_of(arg(8)).ok_or_else(|| to_typescript("corners that are not numbers"))?;
    let textures = match arg(9) {
        Value::Undefined | Value::Null => Cow::Borrowed(&[][..]),
        v => f64s_of(v).ok_or_else(|| to_typescript("textures that are not numbers"))?,
    };
    let (uvs, uv_starts) = if textures.is_empty() {
        (Cow::Borrowed(&[][..]), Cow::Borrowed(&[][..]))
    } else {
        (
            f64s_of(arg(10)).ok_or_else(|| to_typescript("uvs that are not numbers"))?,
            u32s_of(arg(11)).ok_or_else(|| to_typescript("uv starts that are not whole numbers"))?,
        )
    };
    let mut uv_start_at = 0usize;
    let mut uv_at = 0usize;
    if face_shell.len() != FACE_CORNERS || head.len() != MESH_VERTS || likes.len() != head.len() * cls.len() || counts.len() != cls.len() {
        return Err(to_typescript("a shell or parts of another shape"));
    }
    let mut out = PlainOut::default();
    let mut sink = FaceSink { head: vec![0u8; FACE_CORNERS], verts: PartVerts::default(), mapped_verts: MappedVerts::default(), mapped: false, bytes: Vec::new(), ends: Vec::new() };
    let mut start_at = 0usize;
    let mut corner_at = 0usize;
    let mut edge_len: Vec<f64> = Vec::new();
    for (p, &c) in cls.iter().enumerate() {
        let like = &likes[p * MESH_VERTS..(p + 1) * MESH_VERTS];
        sink.start(face_shell, c, like)?;
        // this part's faces' places in its corners, and its corners
        let faces = counts[p] as usize;
        let st = starts.get(start_at..start_at + faces + 1).ok_or_else(|| to_typescript("starts past the list"))?;
        start_at += faces + 1;
        let first = st[0];
        let part_numbers = (st[faces] - first) as usize;
        let part = corners.get(corner_at..corner_at + part_numbers).ok_or_else(|| to_typescript("corners past the list"))?;
        corner_at += part_numbers;
        // a part with a texture: its (u, v) and its faces' places in them
        let texture = textures.get(p).copied().unwrap_or(0.0);
        sink.mapped = texture != 0.0;
        let (part_uvs, part_uv_starts): (&[f64], &[u32]) = if sink.mapped {
            let st = uv_starts.get(uv_start_at..uv_start_at + faces + 1).ok_or_else(|| to_typescript("uv starts past the list"))?;
            uv_start_at += faces + 1;
            let own = uvs.get(uv_at..uv_at + st[faces] as usize).ok_or_else(|| to_typescript("uvs past the list"))?;
            uv_at += st[faces] as usize;
            (own, st)
        } else {
            (&[], &[])
        };
        // a part's vertices are at most its corners: the table is sized from its faces' numbers
        if sink.mapped {
            sink.mapped_verts.clear(part_numbers / 3 + 1);
        } else {
            sink.verts.clear(part_numbers / 3 + 1);
        }
        sink.bytes.clear();
        sink.ends.clear();
        for i in 0..faces {
            let (s, e) = ((st[i] - first) as usize, (st[i + 1] - first) as usize);
            let f = part.get(s..e).ok_or_else(|| to_typescript("a face's places out of order"))?;
            let len = e - s;
            // a face that isn't whole (a length not a multiple of 3, or a number not finite) makes nothing
            if len % 3 != 0 || !f.iter().all(|x| x.is_finite()) {
                continue;
            }
            let face_uvs = if sink.mapped {
                part_uvs.get(part_uv_starts[i] as usize..part_uv_starts[i + 1] as usize).filter(|t| 3 * t.len() == 2 * len && t.iter().all(|x| x.is_finite()))
            } else {
                None
            };
            sink.add(f, face_uvs, &mut edge_len)?;
        }
        if sink.ends.is_empty() {
            out.counts.push(0);
            continue;
        }
        // the mesh first
        let mesh_at = out.bytes.len();
        put_mesh(&mut out.bytes, head, c, like, if sink.mapped { &sink.mapped_verts.pts } else { &sink.verts.pts }, Some(dz))?;
        out.ends.push(out.bytes.len() as u32);
        if sink.mapped {
            set_u64(&mut out.bytes[mesh_at..], 0x10, 1)?;
            for body in [new_uv_map_dict(&sink.mapped_verts.normals, &sink.mapped_verts.uvs, sink.ends.len() as f64)?, new_uv_texture_dict(texture)?] {
                out.bytes.resize(out.bytes.len() + AUX_HEAD, 0);
                out.bytes.extend_from_slice(&body);
                out.ends.push(out.bytes.len() as u32);
            }
        }
        // the faces, then the term (a copy of the shell's)
        let base = out.bytes.len();
        out.bytes.extend_from_slice(&sink.bytes);
        for e in sink.ends.iter() {
            out.ends.push((base + e) as u32);
        }
        out.bytes.extend_from_slice(term);
        out.ends.push(out.bytes.len() as u32);
        out.counts.push((sink.ends.len() + if sink.mapped { 4 } else { 2 }) as u32);
    }
    Ok(Obj::new()
        .set("bytes", Value::Bytes(out.bytes))
        .set("ends", Value::U32s(out.ends))
        .set("counts", Value::U32s(out.counts))
        .into())
}

// ---- readClipboard --------------------------------------------------------------------------------------------------

/// edit.ts's COPIED: MOVABLE, TURNABLE, LIGHT, VIEWPORT and dimensions.
fn copied_set() -> Vec<u32> {
    let mut v = movable();
    v.extend(turnable());
    v.extend([LIGHT, VIEWPORT, DIMENSION]);
    v
}

/// edit.ts's TRANSFERRED: MOVABLE and VIEWPORT.
fn transferred_set() -> Vec<u32> {
    let mut v = movable();
    v.push(VIEWPORT);
    v
}

/// edit.ts's CARRIED: MOVABLE, GENERIC_SOLID and MESH_FACE.
fn carried_set() -> Vec<u32> {
    let mut v = movable();
    v.extend([GENERIC_SOLID, MESH_FACE]);
    v
}

/// JavaScript's === on two JSON values. An object is the TypeScript's to compare, so it is handed over.
fn strict_eq(a: &Value, b: &Value) -> Result<bool, String> {
    let is_obj = |v: &Value| matches!(v, Value::Obj(_) | Value::Arr(_) | Value::Map(_) | Value::Bytes(_) | Value::Nums(_));
    if is_obj(a) || is_obj(b) {
        return Err(to_typescript("a comparison of objects"));
    }
    Ok(match (a, b) {
        (Value::Undefined, Value::Undefined) | (Value::Null, Value::Null) => true,
        (Value::Bool(x), Value::Bool(y)) => x == y,
        (Value::Num(x), Value::Num(y)) => x == y,
        (Value::Str(x), Value::Str(y)) => x == y,
        (Value::Str16(x), Value::Str16(y)) => x == y,
        _ => false,
    })
}

/// /^#[0-9a-f]{6}$/i on a string value
fn is_colour(v: &Value) -> bool {
    match v {
        Value::Str(s) => s.len() == 7 && s.starts_with('#') && s.as_bytes()[1..].iter().all(|b| b.is_ascii_hexdigit()),
        _ => false,
    }
}

/// An item already read, as the records after it need it: its type, whether it is an object, and whether it is held.
struct Read {
    ty: u32,
    object: bool,
    held: bool,
}

/// readClipboard(data, drawing): the copied records (the clipboard's JSON), decoded and checked before any of it reaches
/// the document. Each item is an object with edit.ts's keys in its order, undefined where the TypeScript leaves them so.
pub fn read_clipboard(data: &Value, drawing: &Value) -> Result<Value, String> {
    let format_ok = matches!(data.get("format"), Value::Str(s) if s == CLIPBOARD_FORMAT);
    let records = match (format_ok, list_of(data.get("records"))) {
        (true, Some(list)) => list,
        _ => return Err("clipboard holds no Rodeo objects".into()),
    };
    // copied from the drawing it goes into, which numbers everything in it the same way
    let here = strict_eq(data.get("drawing"), drawing)?;
    let copied = copied_set();
    let transferred = transferred_set();
    let carried = carried_set();
    let movable_set = movable();
    let mut out: Vec<Value> = Vec::with_capacity(records.len());
    let mut reads: Vec<Read> = Vec::with_capacity(records.len());
    let mut stack: Vec<usize> = Vec::new();
    let mut total: usize = 0;
    for (i, r) in records.iter().enumerate() {
        let text = match r.get("data") {
            Value::Str(s) => s,
            _ => return Err(CLIPBOARD_DAMAGED.into()),
        };
        let class_name = r.get("className");
        if !is_string(class_name) {
            return Err(CLIPBOARD_DAMAGED.into());
        }
        let parent = match r.get("parent") {
            Value::Num(p) if p.is_finite() && p.fract() == 0.0 => *p,
            _ => return Err(CLIPBOARD_DAMAGED.into()),
        };
        let d = from_base64(text.as_bytes())?;
        total += d.len();
        if total > MAX_CLIPBOARD_BYTES {
            return Err("clipboard data is too large".into());
        }
        if d.len() < 0x50 || crate::dview::u64(&d, 0)? != d.len() as u64 {
            return Err(CLIPBOARD_DAMAGED.into());
        }
        while let Some(&top) = stack.last() {
            if top as f64 == parent {
                break;
            }
            stack.pop();
        }
        if parent != -1.0 && stack.is_empty() {
            return Err(CLIPBOARD_DAMAGED.into());
        }
        stack.push(i);
        let object = !matches!(class_name, Value::Str(s) if s.is_empty());
        let ty = d[0x19] as u32;
        // up = items[r.parent]; held = !!up && (up.held || (up.object && !childrenMoveWith(up.data[0x19])))
        let held = if parent == -1.0 {
            false
        } else {
            let up = &reads[parent as usize];
            up.held || (up.object && !children_move_with(up.ty))
        };
        if object {
            if !(held || copied.contains(&ty)) || d.len() < ATTR_END {
                return Err(CLIPBOARD_DAMAGED.into());
            }
        } else if !here && movable_set.contains(&ty) {
            return Err(CLIPBOARD_DAMAGED.into());
        }
        if parent == -1.0 && !object {
            return Err(CLIPBOARD_DAMAGED.into());
        }
        if object && !here {
            let set = if held { &carried } else { &transferred };
            if !set.contains(&ty) {
                return Err(format!("{} objects can't be pasted into another drawing yet", type_label(ty as f64)));
            }
        }
        let texts = |key: &str| -> Value {
            let v = r.get(key);
            if is_string(v) {
                v.clone()
            } else {
                Value::Undefined
            }
        };
        let colors = match r.get("colors") {
            Value::Arr(a) if a.len() == COLOR_SLOTS && a.iter().all(is_colour) => r.get("colors").clone(),
            _ => Value::Undefined,
        };
        let names = |key: &str| -> Value {
            let v = r.get(key);
            match v {
                Value::Arr(a) if a.iter().all(is_string) => v.clone(),
                Value::Nums(n) if n.is_empty() => v.clone(),
                _ => Value::Undefined,
            }
        };
        let textures = {
            let v = r.get("textures");
            let all_strings = match v {
                Value::Arr(a) => a.iter().all(is_string),
                Value::Nums(n) => n.is_empty(),
                _ => false,
            };
            if all_strings && is_texture_dict(ty, &d) {
                v.clone()
            } else {
                Value::Undefined
            }
        };
        out.push(
            Obj::new()
                .set("data", Value::Bytes(d))
                .set("parent", Value::Num(parent))
                .set("object", object)
                .set("held", held)
                .set("className", class_name.clone())
                .set("lineType", r.get("lineType").clone())
                .set("symbol", r.get("symbol").clone())
                .set("fill", texts("fill"))
                .set("font", texts("font"))
                .set("textStyle", texts("textStyle"))
                .set("material", texts("material"))
                .set("colors", colors)
                .set("format", texts("format"))
                .set("textures", textures)
                .set("listedLayers", names("listedLayers"))
                .set("listedClasses", names("listedClasses"))
                .set("visualisations", names("visualisations"))
                .into(),
        );
        reads.push(Read { ty, object, held });
    }
    Ok(Value::Arr(out))
}

// ---- readTexture ----------------------------------------------------------------------------------------------------

/// readTree's list of {data, parent} records, read as (bytes, parent): a null item is the TypeScript's TypeError, bytes
/// that are not bytes are the texture's damage.
fn tree_list(list: &[Value]) -> Result<Vec<(Vec<u8>, f64)>, String> {
    let mut out = Vec::with_capacity(list.len());
    for e in list {
        if matches!(e, Value::Null | Value::Undefined) {
            return Err(to_typescript("a record that is null"));
        }
        let d = match e.get("data") {
            Value::Bytes(b) => b.clone(),
            _ => return Err(DAMAGED.into()),
        };
        out.push((d, num(e.get("parent"))));
    }
    Ok(out)
}

/// A Template as an object: its records' bytes and their parents.
fn template_value(recs: Vec<Vec<u8>>, parents: Vec<f64>) -> Value {
    Obj::new().set("recs", Value::Arr(recs.into_iter().map(Value::Bytes).collect())).set("parent", Value::Nums(parents)).into()
}

/// readTexture(data): the texture's records as a tree, their record formats as trees, and each record's format checked
/// against them.
pub fn read_texture(data: &Value) -> Result<Value, String> {
    let records = list_of(data.get("records")).ok_or_else(|| to_typescript("records that are not a list"))?;
    let (recs, parents) = read_tree(&tree_list(&records)?, TEXTURE as f64)?;
    let formats_in = list_of(data.get("formats")).ok_or_else(|| to_typescript("formats that are not a list"))?;
    let mut formats: Vec<Value> = Vec::with_capacity(formats_in.len());
    let mut names: Vec<Value> = Vec::with_capacity(formats_in.len());
    for f in formats_in.iter() {
        if matches!(f, Value::Null | Value::Undefined) {
            return Err(to_typescript("a format that is null"));
        }
        let frecords = list_of(f.get("records")).ok_or_else(|| to_typescript("format records that are not a list"))?;
        let (frecs, fparents) = read_tree(&tree_list(&frecords)?, RECORD_FORMAT as f64)?;
        let name = f.get("name").clone();
        names.push(name.clone());
        formats.push(Obj::new().set("name", name).set("list", f.get("list").clone()).set("recs", template_value(frecs, fparents)).into());
    }
    let format_of: Vec<Value> = records.iter().map(|r| r.get("format").clone()).collect();
    for (i, f) in format_of.iter().enumerate() {
        if matches!(f, Value::Undefined) {
            continue;
        }
        if recs[i][0x19] as u32 != RECORD {
            return Err(DAMAGED.into());
        }
        let mut known = false;
        for name in &names {
            if strict_eq(name, f)? {
                known = true;
                break;
            }
        }
        if !known {
            return Err(DAMAGED.into());
        }
    }
    Ok(Obj::new().set("recs", template_value(recs, parents)).set("formatOf", Value::Arr(format_of)).set("formats", Value::Arr(formats)).into())
}

// ---- the operations -------------------------------------------------------------------------------------------------

fn bytes_list(v: &Value) -> Result<Vec<Vec<u8>>, String> {
    let list = list_of(v).ok_or_else(|| to_typescript("records that are not a list"))?;
    list.iter().map(|x| Ok(bytes_of(x)?.to_vec())).collect()
}

pub fn call(op: u32, input: &Value) -> Result<Value, String> {
    let arg = |i: usize| input.at(i);
    match op {
        // standExtrude(made, r, box, height, low): r as {classIndex, data}; the made records come back
        920 => {
            let mut made = bytes_list(arg(0))?;
            let r = arg(1);
            stand_extrude(&mut made, num(r.get("classIndex")), bytes_of(r.get("data"))?, box_of(arg(2)), num(arg(3)), num(arg(4)))?;
            Ok(Value::Arr(made.into_iter().map(Value::Bytes).collect()))
        }
        // standSweep(made, r, box, arc)
        921 => {
            let mut made = bytes_list(arg(0))?;
            let r = arg(1);
            stand_sweep(&mut made, num(r.get("classIndex")), bytes_of(r.get("data"))?, box_of(arg(2)), num(arg(3)))?;
            Ok(Value::Arr(made.into_iter().map(Value::Bytes).collect()))
        }
        // meshRecords(shell, cls, like, faces, map): shell as {head, face, term}; faces as {like, corners, uvs?}; map as
        // {texture} or null. Gives the mesh, its faces, the term passed on, and the aux bodies (null when unmapped).
        922 => {
            let shell = arg(0);
            let faces_in = list_of(arg(3)).ok_or_else(|| to_typescript("faces that are not a list"))?;
            let mut faces = Vec::with_capacity(faces_in.len());
            for f in faces_in.iter() {
                let corners = f.get("corners").nums().ok_or_else(|| to_typescript("corners that are not numbers"))?;
                let uvs = match f.get("uvs") {
                    Value::Undefined => None,
                    v => Some(v.nums().ok_or_else(|| to_typescript("uvs that are not numbers"))?),
                };
                faces.push(FaceIn { like: bytes_of(f.get("like"))?.to_vec(), corners, uvs });
            }
            let texture = match arg(4) {
                Value::Null | Value::Undefined => None,
                m => Some(num(m.get("texture"))),
            };
            let out = mesh_records(bytes_of(shell.get("head"))?, bytes_of(shell.get("face"))?, num(arg(1)), bytes_of(arg(2))?, &faces, texture)?;
            let bodies = match out.bodies {
                Some((m, t)) => Value::Arr(vec![Value::Bytes(m), Value::Bytes(t)]),
                None => Value::Null,
            };
            Ok(Obj::new()
                .set("mesh", Value::Bytes(out.mesh))
                .set("faces", Value::Arr(out.faces.into_iter().map(Value::Bytes).collect()))
                .set("term", Value::Bytes(bytes_of(shell.get("term"))?.to_vec()))
                .set("bodies", bodies)
                .into())
        }
        925 => plain_mesh_records(input),
        923 => read_clipboard(arg(0), arg(1)),
        924 => read_texture(arg(0)),
        _ => Err(format!("no operation {op}")),
    }
}
