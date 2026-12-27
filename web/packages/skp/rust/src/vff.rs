//! The SketchUp 2025 (VFF) record codec in Rust: openskp's TLV records (parseRecords, encodeRecords, record and the number,
//! varint and f64s writers), step for step, so the bytes are openskp's. Each function names the openskp function it mirrors.
//! A record is a 16-bit tag, a 32-bit length and the body; a tag in the container set whose body parses as records is a
//! container (its children), anything else keeps its bytes. The TypeScript (openskp, MIT) is the reference.
//!
//! openskp's licence (MIT), which this file ports from:
//!
//! MIT License
//!
//! Copyright (c) 2024-2026 Ahsan Mehmood
//!
//! Permission is hereby granted, free of charge, to any person obtaining a copy
//! of this software and associated documentation files (the "Software"), to deal
//! in the Software without restriction, including without limitation the rights
//! to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
//! copies of the Software, and to permit persons to whom the Software is
//! furnished to do so, subject to the following conditions:
//!
//! The above copyright notice and this permission notice shall be included in all
//! copies or substantial portions of the Software.
//!
//! THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
//! IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
//! FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
//! AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
//! LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
//! OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
//! SOFTWARE.

use crate::classic::{ANSWER_BYTES, ANSWER_HEAD};
use crate::fast::{take_parts, Parts};
use rodeo_format::{
    wasm::{encoded, to_typescript},
    Value,
};
use std::collections::{HashMap, HashSet};
use std::hash::{BuildHasherDefault, Hasher};

/// The maps and sets the replay keys by ids, numbers and names: std's SipHash cost about a third of the replay, and nothing here
/// depends on a map's order (the output is the same whichever hash finds an entry).
#[derive(Default, Clone, Copy)]
pub struct Fx(u64);

impl Hasher for Fx {
    fn write(&mut self, bytes: &[u8]) {
        let mut chunks = bytes.chunks_exact(8);
        for c in &mut chunks {
            self.write_u64(u64::from_le_bytes([c[0], c[1], c[2], c[3], c[4], c[5], c[6], c[7]]));
        }
        for &b in chunks.remainder() {
            self.0 = (self.0.rotate_left(5) ^ b as u64).wrapping_mul(0x517c_c1b7_2722_0a95);
        }
    }
    fn write_u64(&mut self, i: u64) {
        self.0 = (self.0.rotate_left(5) ^ i).wrapping_mul(0x517c_c1b7_2722_0a95);
    }
    fn write_u16(&mut self, i: u16) {
        self.write_u64(i as u64);
    }
    fn write_usize(&mut self, i: usize) {
        self.write_u64(i as u64);
    }
    fn finish(&self) -> u64 {
        self.0
    }
}

type Map<K, V> = HashMap<K, V, BuildHasherDefault<Fx>>;
type Set<T> = HashSet<T, BuildHasherDefault<Fx>>;

/// openskp's tryParse gives up on nesting past this depth (the container is then kept as its bytes)
const MAX_DEPTH: usize = 64;

/// One record: `children` is Some for a container (its payload is then empty), None for a leaf.
#[derive(Clone, Debug, PartialEq)]
pub struct Rec {
    pub tag: u16,
    pub payload: Vec<u8>,
    pub children: Option<Vec<Rec>>,
}

/// openskp's `record(tag, payload)`: a leaf record.
pub fn record(tag: u16, payload: Vec<u8>) -> Rec {
    Rec { tag, payload, children: None }
}

/// openskp's `VffRecord` with children: a container record.
pub fn container(tag: u16, children: Vec<Rec>) -> Rec {
    Rec { tag, payload: Vec::new(), children: Some(children) }
}

/// openskp's `tryParse`: the records of `data[start..end]`, or None where the bytes do not split into records.
/// A tag in `containers` whose body is non-empty and parses is a container; otherwise the body is kept as the payload.
fn try_parse(data: &[u8], start: usize, end: usize, containers: &Set<u16>, depth: usize) -> Option<Vec<Rec>> {
    if depth > MAX_DEPTH {
        return None;
    }
    let mut records = Vec::new();
    let mut pos = start;
    while pos < end {
        if end - pos < 6 {
            return None;
        }
        let tag = u16::from_le_bytes([data[pos], data[pos + 1]]);
        let size = u32::from_le_bytes([data[pos + 2], data[pos + 3], data[pos + 4], data[pos + 5]]) as usize;
        let body_start = pos + 6;
        let body_end = body_start + size;
        if body_end > end {
            return None;
        }
        let children = if size > 0 && containers.contains(&tag) { try_parse(data, body_start, body_end, containers, depth + 1) } else { None };
        records.push(match children {
            Some(kids) => container(tag, kids),
            None => record(tag, data[body_start..body_end].to_vec()),
        });
        pos = body_end;
    }
    Some(records)
}

/// openskp's `parseRecords(data, containers)`: the records of all of `data`, or None where it does not decode as records
/// (openskp throws there in strict mode; the caller decides).
pub fn parse_records(data: &[u8], containers: &Set<u16>) -> Option<Vec<Rec>> {
    try_parse(data, 0, data.len(), containers, 0)
}

/// openskp's `encodeRecords`: the bytes of `records`, each container's length set from its children.
pub fn encode_records(records: &[Rec]) -> Vec<u8> {
    let mut out = Vec::new();
    for r in records {
        write_into(r, &mut out);
    }
    out
}

/// How many bytes `write_into` writes for a record
fn size_of(r: &Rec) -> usize {
    6 + match &r.children {
        None => r.payload.len(),
        Some(kids) => kids.iter().map(size_of).sum(),
    }
}

/// openskp's `VffRecord.writeInto`: one record's bytes appended to `out` (a container's length is patched after its children).
fn write_into(r: &Rec, out: &mut Vec<u8>) {
    out.extend_from_slice(&r.tag.to_le_bytes());
    match &r.children {
        None => {
            out.extend_from_slice(&(r.payload.len() as u32).to_le_bytes());
            out.extend_from_slice(&r.payload);
        }
        Some(kids) => {
            let len_at = out.len();
            out.extend_from_slice(&[0u8; 4]);
            for k in kids {
                write_into(k, out);
            }
            let body = (out.len() - len_at - 4) as u32;
            out[len_at..len_at + 4].copy_from_slice(&body.to_le_bytes());
        }
    }
}

/// openskp's `u8(value)`: `value & 255`.
pub fn u8s(value: f64) -> Vec<u8> {
    vec![to_u32(value) as u8]
}

/// openskp's `u16(value)`: `value & 65535`, little-endian.
pub fn u16s(value: f64) -> Vec<u8> {
    (to_u32(value) as u16).to_le_bytes().to_vec()
}

/// openskp's `u32(value)`: `value >>> 0`, little-endian.
pub fn u32s(value: f64) -> Vec<u8> {
    to_u32(value).to_le_bytes().to_vec()
}

/// openskp's `i32(value)`: `value | 0`, little-endian.
pub fn i32s(value: f64) -> Vec<u8> {
    to_i32(value).to_le_bytes().to_vec()
}

/// openskp's `f32(value)`: DataView setFloat32, little-endian.
pub fn f32s(value: f64) -> Vec<u8> {
    (value as f32).to_le_bytes().to_vec()
}

/// openskp's `f64s(values)`: each as DataView setFloat64, little-endian, one after another.
pub fn f64s(values: &[f64]) -> Vec<u8> {
    let mut out = Vec::with_capacity(values.len() * 8);
    for v in values {
        out.extend_from_slice(&v.to_le_bytes());
    }
    out
}

/// openskp's `varint(value)`: the minimal little-endian bytes of an unsigned integer (0 is one zero byte). Errs where
/// openskp throws (a value that is not a non-negative integer).
pub fn varint(value: f64) -> Result<Vec<u8>, String> {
    if !value.is_finite() || value.trunc() != value || value < 0.0 {
        return Err("ids are unsigned".to_string());
    }
    if value == 0.0 {
        return Ok(vec![0]);
    }
    let mut bytes = Vec::new();
    let mut rem = value;
    while rem > 0.0 {
        let low = rem % 256.0;
        bytes.push(low as u8);
        rem = (rem - low) / 256.0;
    }
    Ok(bytes)
}

/// `value >>> 0` for a JavaScript number (ToUint32: wraps modulo 2^32; NaN and the infinities are 0).
fn to_u32(value: f64) -> u32 {
    if !value.is_finite() {
        return 0;
    }
    value.trunc().rem_euclid(4294967296.0) as u32
}

/// `value | 0` for a JavaScript number (ToInt32).
fn to_i32(value: f64) -> i32 {
    to_u32(value) as i32
}

/// The round trip the checks make (op 7): `bytes` parsed with the `containers` tags and encoded again. Errs where
/// openskp's parseRecords would throw.
pub fn round_trip(input: &Value) -> Result<Value, String> {
    let data = input.get("bytes").as_bytes().ok_or_else(|| "no bytes".to_string())?;
    let containers: Set<u16> = input
        .get("containers")
        .nums()
        .unwrap_or_default()
        .iter()
        .filter(|t| t.fract() == 0.0 && **t >= 0.0 && **t <= 65535.0)
        .map(|t| *t as u16)
        .collect();
    let records = parse_records(data, &containers).ok_or_else(|| "data does not decode as VFF records".to_string())?;
    Ok(Value::Bytes(encode_records(&records)))
}

// ---- the blank drawing's model.dat (openskp's Template.build and EntityEditor.finalize, for a drawing with no objects) ----

/// openskp's MODEL_CONTAINERS: the tags whose bodies the model reader parses as records
const MODEL_CONTAINERS: &[u16] = &[
    500, 501, 1000, 502, 503, 12500, 12501, 13000, 1500, 504, 15000, 15001, 15500, 505, 6000, 6001, 5000, 506, 13500, 519, 28000, 28001, 29000,
    28500, 5001, 5002, 5003, 5004, 5005, 5014, 5015, 5016, 5017, 5011, 5009, 5010, 5019,
];
/** openskp's POOL_TAGS, in the order finalize writes them */
const POOL_TAGS: [u16; 12] = [5001, 5014, 5015, 5002, 5003, 5004, 5005, 5009, 5010, 5011, 5016, 5017];
const T_NEXT_ID: u16 = 501;
const T_NEXT_ID_WRAP: u16 = 1000;
const T_NEXT_ID_VAL: u16 = 1001;
const T_ENTITIES: u16 = 502;
const T_DEFINITION_CONTAINER: u16 = 5000;
const T_DRAWING: u16 = 2000;
const T_ORDER: u16 = 5006;
const T_ACTIVE_SECTION: u16 = 5012;
const T_RELATIONSHIPS: u16 = 5019;
const T_FLAGS_CONTAINER: u16 = 5023;
const T_BOUNDS: u16 = 5024;

fn is_pool_tag(tag: u16) -> bool {
    POOL_TAGS.contains(&tag)
}

/// openskp's `readVarint`: the payload's bytes little-endian as one number (Number(BigInt), rounded to nearest-even)
fn read_varint(payload: &[u8]) -> f64 {
    let mut acc: u64 = 0;
    for (i, b) in payload.iter().enumerate() {
        acc |= (*b as u64) << (8 * i);
    }
    acc as f64
}

/// openskp's `decodeIdList` (the entity order list): each id is a width byte (1 to 8) and its bytes; Err where it throws.
fn decode_id_list(payload: &[u8]) -> Result<Vec<f64>, ()> {
    let mut ids = Vec::new();
    let mut pos = 0;
    while pos < payload.len() {
        let width = payload[pos] as usize;
        if !(1..=8).contains(&width) || pos + 1 + width > payload.len() {
            return Err(());
        }
        ids.push(read_varint(&payload[pos + 1..pos + 1 + width]));
        pos += 1 + width;
    }
    Ok(ids)
}

/// openskp's `idList(ids)`: each id as a width byte and its varint bytes.
fn id_list(ids: &[f64]) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    for id in ids {
        let enc = varint(*id)?;
        out.push(enc.len() as u8);
        out.extend_from_slice(&enc);
    }
    Ok(out)
}

/// openskp's `EntityEditor.readOrder`: the entity order list of a container, [] where it is missing or does not decode.
fn read_order(container_children: &[Rec]) -> Vec<f64> {
    match container_children.iter().find(|c| c.tag == T_ORDER) {
        Some(order) if order.children.is_none() => decode_id_list(&order.payload).unwrap_or_default(),
        _ => Vec::new(),
    }
}
// ---- the VffBuilder replay (operation 8): openskp's Template and the root EntityEditor for the calls vffRecord.ts records ----

/// the stream's op codes: openskp's VffBuilder.addMaterial (a colour material), addLayer, and addFace (through the root
/// editor: its vertices, edges and loops, as EntityEditor.addFace makes them)
const CALL_MATERIAL: f64 = 1.0;
const CALL_LAYER: f64 = 2.0;
const CALL_FACE: f64 = 3.0;
/** a definition opened (VffBuilder.addComponentDefinition / addGroup): name, then [container id, kind, always, shadows, has guid, guid] */
const CALL_BEGIN: f64 = 4.0;
/** a definition closed (VffComponentDefinitionBuilder.close): [timestamp, has own guid, guid, placed, placement] */
const CALL_END: f64 = 5.0;
/** an instance of a closed definition (addInstance), by name: [definition, material, layer, hidden, matrix, guid] */
const CALL_INSTANCE: f64 = 6.0;
/** a group instance of a closed definition (addGroupInstance / a placed group): the same numbers as an instance */
const CALL_GROUP_INSTANCE: f64 = 7.0;
/** a texture material (VffBuilder.addTextureMaterial): its name, then [applied width, applied height] (its colour is not in the record) */
const CALL_TEXTURE: f64 = 10.0;
/** a face whose front is positioned by three (point, uv) pins: the face's numbers, then 15 numbers (x, y, z, u, v per pin) */
const CALL_FACE_UV: f64 = 11.0;
/** a construction point on the root (openskp's addConstructionPoint, through addGuidePoint): [layer (0 none), hidden, x, y, z]; no name */
const CALL_GUIDE: f64 = 12.0;

const T_GUIDE_POINTS: u16 = 5010;
const T_ANNOTATION_BASE: u16 = 17000;
const T_GUIDE_POINT: u16 = 17004;
const T_GUIDE_POSITION: u16 = 17005;
const T_GUIDE_ANCHOR: u16 = 17006;
const T_GUIDE_TAIL: u16 = 17007;

const T_ATTR_CONTAINER: u16 = 1501;
const T_ATTR_LIST: u16 = 14001;
const T_ATTR_SET: u16 = 14002;
const T_UV_COORDS: u16 = 10000;
const T_UV_EMPTY: u16 = 14000;
const T_UV_FRONT: u16 = 10001;
const T_UV_BACK: u16 = 10002;
const T_UV_SIDE: u16 = 10003;
const T_UV_FLAGS: u16 = 10004;
const T_UV_MATRIX: u16 = 10005;
const T_UV_OFFSET: u16 = 10006;
const T_UV_PINS: u16 = 10007;

const T_DEFINITIONS: u16 = 505;
const T_DEFINITION_SECTION: u16 = 6000;
const T_DEFINITION_LIST: u16 = 6001;
const T_DEFINITION: u16 = 5500;
const T_DEFINITION_GUID: u16 = 5501;
const T_DEFINITION_NAME: u16 = 5502;
const T_DEFINITION_DESCRIPTION: u16 = 5503;
const T_DEFINITION_SOURCE: u16 = 5504;
const T_DEFINITION_TIMESTAMP: u16 = 5505;
const T_DEFINITION_FLAG: u16 = 5506;
const T_DEFINITION_KIND: u16 = 5507;
const T_DEFINITION_THUMBNAIL: u16 = 5509;
const T_DEFINITION_BEHAVIOUR: u16 = 7000;
const T_DEFINITION_ALWAYS_FACE_CAMERA: u16 = 7005;
const T_DEFINITION_SHADOWS_FACE_SUN: u16 = 7006;
const T_EMPTY: u16 = 5022;
const T_RELATIONSHIP_GROUP: u16 = 25503;
const T_RELATIONSHIP_LIST: u16 = 25504;
const T_COMPONENTS: u16 = 5004;
const T_GROUPS: u16 = 5005;
const T_GROUP: u16 = 7500;
const T_INSTANCE: u16 = 6500;
const T_INSTANCE_NAME: u16 = 6501;
const T_INSTANCE_TRANSFORM: u16 = 6502;
const T_INSTANCE_DEFINITION: u16 = 6503;
const T_INSTANCE_GUID: u16 = 6504;
const T_CAMERA: u16 = 13500;
const T_CAMERA_EYE: u16 = 13501;
const T_CAMERA_TARGET: u16 = 13502;
const T_CAMERA_UP: u16 = 13503;
const T_CAMERA_CLIP_NEAR: u16 = 13504;
const T_CAMERA_CLIP_FAR: u16 = 13505;
const T_CAMERA_PERSPECTIVE: u16 = 13506;
const T_CAMERA_HEIGHT: u16 = 13507;
const T_CAMERA_FOV: u16 = 13508;
const T_CAMERA_ASPECT_RATIO: u16 = 13509;
const T_CAMERA_FOV_IS_HEIGHT: u16 = 13510;
const T_CAMERA_WINDOW_FLAG: u16 = 13511;
const T_CAMERA_DESCRIPTION: u16 = 13512;
const T_CAMERA_IMAGE_WIDTH: u16 = 13513;
const T_CAMERA_IS_2D: u16 = 13514;
const T_CAMERA_SCALE_2D: u16 = 13515;
const T_CAMERA_CENTER_2D_X: u16 = 13516;
const T_CAMERA_CENTER_2D_Y: u16 = 13517;
const T_CAMERA_TAIL_FLAG: u16 = 13518;
const T_THUMBNAIL: u16 = 9500;
const T_THUMBNAIL_CAMERA: u16 = 9501;
/** a polyline (addPolyline): [closed, count, the points' numbers] */
const CALL_POLYLINE: f64 = 8.0;
/** an arc (addArc): [segments, start angle, end angle, centre, normal, radius] */
const CALL_ARC: f64 = 9.0;
const CALL_CIRCLE: f64 = 13.0;
const T_CURVES: u16 = 5014;
const T_ARC_CURVES: u16 = 5015;
const T_EDGE_CURVE: u16 = 3003;
const T_CURVE: u16 = 19000;
const T_CURVE_COUNT: u16 = 19001;
const T_CURVE_FLAG: u16 = 19002;
const T_CURVE_FIRST: u16 = 19003;
const T_CURVE_LAST: u16 = 19004;
const T_ARC_CURVE: u16 = 19500;
const T_ARC_FRAME: u16 = 19501;

const T_MATERIALS: u16 = 503;
const T_LAYERS: u16 = 504;
const T_MATERIAL_SECTION: u16 = 12500;
const T_MATERIAL_LIST: u16 = 12501;
const T_MATERIAL: u16 = 13000;
const T_MATERIAL_OWNER: u16 = 13002;
const T_MATERIAL_EMPTY: u16 = 13003;
const T_MATERIAL_NAME: u16 = 13004;
const T_LAYER_SECTION: u16 = 15000;
const T_LAYER_LIST: u16 = 15001;
const T_LAYER: u16 = 15500;
const T_LAYER_NAME: u16 = 15501;
const T_LAYER_HIDDEN: u16 = 15502;
const T_LAYER_MATERIAL: u16 = 15503;
const T_LAYER_TAIL: u16 = 15504;
const T_ENTITY_BASE: u16 = 1500;
const T_ENTITY_ID: u16 = 1502;
const T_FRONT_MATERIAL: u16 = 2001;
const T_LAYER_REF: u16 = 2002;
const T_FLAGS: u16 = 2003;
const T_VERTEX: u16 = 2500;
const T_POINT: u16 = 2501;
const T_EDGE: u16 = 3000;
const T_EDGE_START: u16 = 3001;
const T_EDGE_END: u16 = 3002;
const T_FACE: u16 = 3500;
const T_PLANE: u16 = 3501;
const T_LOOPS: u16 = 3502;
const T_BACK_MATERIAL: u16 = 3503;
const T_LOOP: u16 = 4500;
const T_LOOP_EDGES: u16 = 4501;
const T_EDGE_USE: u16 = 4000;
const T_EDGE_USE_ID: u16 = 4001;
const T_EDGE_USE_FORWARD: u16 = 4002;
const T_VERTICES: u16 = 5001;
const T_EDGES: u16 = 5002;
const T_FACES: u16 = 5003;

/// openskp's EntityEditor for the root container: the pools (each pool's children: the last pool of its tag in the container,
/// then the entities added), kept as the bytes they are written as: a face's records are a tree of about 2.7 KB in memory and
/// 400 bytes in the file, and a drawing of 1.9 million faces has to fit the module's 4 GB. Then the vertices and edges by key, the order list the entities add to, and the bounds grown
#[derive(Default)]
struct Editor {
    pools: Map<u16, Vec<u8>>,
    vertices: Map<[u64; 3], u64>,
    edges: Map<(u64, u64), (u64, u64)>,
    order: Vec<u64>,
    bounds: Option<[f64; 6]>,
}

impl Editor {
    /// An entity added to the pool of `tag`, encoded as it goes in (nothing reads it again)
    fn keep(&mut self, tag: u16, item: Rec) {
        write_into(&item, self.pools.entry(tag).or_default());
    }
}

/// openskp's Template state for the calls: the model.dat tree, the next id, the name tables (layers and colour materials by
/// name and lowercase, the material folders taken), and the root container as it came in (its order list and flags, kept
/// where nothing added them). Seeded from the blank template's fields.
struct Template {
    document: Rec,
    next_id: u64,
    layers: Map<String, u64>,
    layer_names: Map<String, String>,
    materials: Map<String, u64>,
    material_names: Map<String, String>,
    folder_keys: Set<String>,
    /** the editor calls add to: the root's, or the open definition's (its root editor is parked in `open.saved`) */
    editor: Editor,
    root: Vec<Rec>,
    existing_order: Vec<f64>,
    /** the definition being written, if one is open (openskp takes one at a time here: write.ts never nests them) */
    open: Option<OpenDef>,
    /** each closed definition's container id and its bounds (openskp's definition.bounds, read by each instance placed) */
    def_bounds: Map<u64, Option<[f64; 6]>>,
    /** each texture material's applied width and height (openskp's textureSizes), by material id */
    texture_sizes: Map<u64, (f64, f64)>,
}

/** A definition between its begin and its close: its id, name, kind (1 a group), flags, its guid if drawn at the start, and the root editor parked */
struct OpenDef {
    id: u64,
    name: String,
    kind: u8,
    always_faces_camera: bool,
    shadows_face_sun: bool,
    guid: Option<[u8; 16]>,
    saved: Editor,
}

/// openskp's lowercasing of a name (String.prototype.toLowerCase, the key of its name maps): Rust's str::to_lowercase gives the
/// same string for every code point and every final-sigma context (checked against V8's table in the port's sweep)
fn lower(s: &str) -> String {
    s.to_lowercase()
}

/// openskp's name check for the characters XML cannot hold (validateXmlName): no control character but tab, newline and carriage
/// return, and no U+FFFE or U+FFFF. A Rust string has no unpaired surrogate (the TypeScript hands those over).
fn check_name(name: &str) -> Result<(), String> {
    for c in name.chars() {
        let bad = (c < ' ' && c != '\t' && c != '\n' && c != '\r') || c == '\u{FFFE}' || c == '\u{FFFF}';
        if bad {
            return Err(to_typescript("a name the replay does not take"));
        }
    }
    Ok(())
}

/// openskp's `varint` for an id (the minimal little-endian bytes; 0 is one zero byte)
fn varint_id(v: u64) -> Vec<u8> {
    if v == 0 {
        return vec![0];
    }
    let mut out = Vec::new();
    let mut rest = v;
    while rest > 0 {
        out.push((rest & 255) as u8);
        rest >>= 8;
    }
    out
}

/// openskp's entityBase(id, null)
fn entity_base(id: u64) -> Rec {
    container(T_ENTITY_BASE, vec![record(T_ENTITY_ID, varint_id(id))])
}

/// openskp's entityBase(id, attributes): the id, then the attribute container when there is one
fn entity_base_attr(id: u64, attributes: Option<Rec>) -> Rec {
    let mut kids = vec![record(T_ENTITY_ID, varint_id(id))];
    kids.extend(attributes);
    container(T_ENTITY_BASE, kids)
}

/// openskp's drawingRecord(id, material, layer, flags, null): a 0 material or layer is none, a 0 flags byte is not written
fn drawing_record(id: u64, material: u64, layer: u64, flags: u8) -> Rec {
    drawing_record_attr(id, material, layer, flags, None)
}

/// openskp's drawingRecord(id, material, layer, flags, attributes)
fn drawing_record_attr(id: u64, material: u64, layer: u64, flags: u8, attributes: Option<Rec>) -> Rec {
    let mut kids = vec![entity_base_attr(id, attributes)];
    if material != 0 {
        kids.push(record(T_FRONT_MATERIAL, varint_id(material)));
    }
    if layer != 0 {
        kids.push(record(T_LAYER_REF, varint_id(layer)));
    }
    if flags != 0 {
        kids.push(record(T_FLAGS, vec![flags]));
    }
    container(T_DRAWING, kids)
}

/// openskp's materialRecord(id, folder, owner, null)
fn material_record(id: u64, folder: &str, owner: u8) -> Rec {
    container(
        T_MATERIAL,
        vec![entity_base(id), record(T_MATERIAL_NAME, folder.as_bytes().to_vec()), record(T_MATERIAL_OWNER, vec![owner]), record(T_MATERIAL_EMPTY, Vec::new())],
    )
}

/// openskp's sanitizeFolder: the unsafe characters become underscores, an empty name is "_"
fn sanitize_folder(name: &str) -> String {
    let mapped: String = name.chars().map(|c| if "*<>:|?/\\\"\t\n\r".contains(c) { '_' } else { c }).collect();
    if mapped.is_empty() {
        "_".to_string()
    } else {
        mapped
    }
}

/// openskp's truncateFolder: cut to 80 characters by thirds, as it does
fn truncate_folder(folder: &str) -> String {
    const FOLDER_MAX_LENGTH: usize = 80;
    let mut chars: Vec<char> = folder.chars().collect();
    while chars.len() > FOLDER_MAX_LENGTH {
        let keep = 2 * chars.len() / 3;
        chars.truncate(keep);
        if chars.len() == FOLDER_MAX_LENGTH {
            let keep = 2 * chars.len() / 3;
            chars.truncate(keep);
        }
    }
    if chars.is_empty() {
        "_".to_string()
    } else {
        chars.into_iter().collect()
    }
}

/// openskp's materialFolderFor: the sanitized name, or with a drive letter removed and a counter when it is taken
fn folder_for(name: &str, taken: &Set<String>) -> String {
    let base = truncate_folder(&sanitize_folder(name));
    if !taken.contains(&lower(&base)) {
        return base;
    }
    let b = name.as_bytes();
    let stripped = if b.len() >= 2 && b[0].is_ascii_alphabetic() && b[1] == b':' { &name[2..] } else { name };
    let fallback = truncate_folder(&sanitize_folder(stripped));
    let mut counter = 1u64;
    while taken.contains(&lower(&format!("{fallback}_{counter}"))) {
        counter += 1;
    }
    format!("{fallback}_{counter}")
}

/// openskp's sum3: a compensated sum of three numbers, in openskp's order of additions
fn sum3(a: f64, b: f64, c: f64) -> f64 {
    if !a.is_finite() || !b.is_finite() || !c.is_finite() {
        return a + b + c;
    }
    let mut s = a;
    let mut cs = 0.0;
    for x in [b, c] {
        let t = s + x;
        cs += if s.abs() >= x.abs() { s - t + x } else { x - t + s };
        s = t;
    }
    s + cs
}

/// openskp's newellNormal: the (unnormalized) Newell normal of a ring
fn newell(points: &[[f64; 3]]) -> [f64; 3] {
    let (mut nx, mut ny, mut nz) = (0.0, 0.0, 0.0);
    let count = points.len();
    for i in 0..count {
        let [x1, y1, z1] = points[i];
        let [x2, y2, z2] = points[(i + 1) % count];
        nx += (y1 - y2) * (z1 + z2);
        ny += (z1 - z2) * (x1 + x2);
        nz += (x1 - x2) * (y1 + y2);
    }
    [nx, ny, nz]
}

/// openskp's unitNormal: the normal scaled to length 1 (Err where openskp throws: a zero-area normal)
fn unit_normal(n: [f64; 3]) -> Result<[f64; 3], String> {
    let length = sum3(rodeo_format::js::pow(n[0], 2.0), rodeo_format::js::pow(n[1], 2.0), rodeo_format::js::pow(n[2], 2.0)).sqrt();
    if length == 0.0 {
        return Err(to_typescript("degenerate polygon: zero-area normal"));
    }
    Ok([n[0] / length, n[1] / length, n[2] / length])
}

/// openskp's extendBounds: the bounds grown to take `p` (the first point sets them)
fn extend_bounds(bounds: &mut Option<[f64; 6]>, p: [f64; 3]) {
    match bounds {
        None => *bounds = Some([p[0], p[1], p[2], p[0], p[1], p[2]]),
        Some(b) => {
            for i in 0..3 {
                if p[i] < b[i] {
                    b[i] = p[i];
                }
                if p[i] > b[i + 3] {
                    b[i + 3] = p[i];
                }
            }
        }
    }
}

/// The child list of a template section (openskp's materialList, layerList): the list under the section's wrapper, made
/// when it is missing. Errs where openskp throws (a section or wrapper that is not a container).
fn list_of(doc: &mut Rec, section: u16, wrapper: u16, list: u16) -> Result<&mut Vec<Rec>, String> {
    let kids = doc.children.as_mut().ok_or_else(|| to_typescript("model.dat is not a container"))?;
    let at = kids.iter().position(|c| c.tag == section).ok_or_else(|| to_typescript("template section missing"))?;
    let sec = kids[at].children.as_mut().ok_or_else(|| to_typescript("template section is malformed"))?;
    let wat = sec.iter().position(|c| c.tag == wrapper).ok_or_else(|| to_typescript("template section is malformed"))?;
    let wrap = sec[wat].children.as_mut().ok_or_else(|| to_typescript("template section is malformed"))?;
    let lat = match wrap.iter().position(|c| c.tag == list) {
        Some(p) => p,
        None => {
            wrap.push(container(list, Vec::new()));
            wrap.len() - 1
        }
    };
    Ok(wrap[lat].children.get_or_insert_with(Vec::new))
}

impl Template {
    fn alloc(&mut self) -> u64 {
        let v = self.next_id;
        self.next_id += 1;
        v
    }

    /// openskp's uniqueMaterialName
    fn unique_material_name(&self, name: &str) -> String {
        if self.materials.contains_key(name) {
            return name.to_string();
        }
        if self.material_names.contains_key(&lower(name)) {
            let mut counter = 1u64;
            while self.material_names.contains_key(&lower(&format!("{name}{counter}"))) {
                counter += 1;
            }
            return format!("{name}{counter}");
        }
        name.to_string()
    }

    /// openskp's Template.addMaterial for a colour material (its material.xml is the TypeScript's, in the zip)
    fn add_material(&mut self, name: &str) -> Result<u64, String> {
        if let Some(id) = self.materials.get(name) {
            return Ok(*id);
        }
        let unique = self.unique_material_name(name);
        let folder = folder_for(&unique, &self.folder_keys);
        let id = self.alloc();
        list_of(&mut self.document, T_MATERIALS, T_MATERIAL_SECTION, T_MATERIAL_LIST)?.push(material_record(id, &folder, 0));
        self.materials.insert(unique.clone(), id);
        self.material_names.insert(lower(&unique), unique);
        self.folder_keys.insert(lower(&folder));
        Ok(id)
    }

    /// openskp's Template.addTextureMaterial: the material's record is a colour material's; its applied size is kept for the UVs
    fn add_texture(&mut self, name: &str, width: f64, height: f64) -> Result<u64, String> {
        if let Some(id) = self.materials.get(name) {
            return Ok(*id);
        }
        if !(width > 0.0 && height > 0.0) || !width.is_finite() || !height.is_finite() {
            return Err(to_typescript("a texture's applied size must be positive"));
        }
        let id = self.add_material(name)?;
        self.texture_sizes.insert(id, (width, height));
        Ok(id)
    }

    /// openskp's EntityEditor.addGuidePoint (the root's editor): the point's record in the guide points pool, its id in the order
    /// list, and the editor's bounds grown by the point
    fn add_guide_point(&mut self, p: [f64; 3], layer: u64, hidden: bool) -> u64 {
        let id = self.alloc();
        let item = container(
            T_GUIDE_POINT,
            vec![
                container(T_ANNOTATION_BASE, vec![drawing_record(id, 0, layer, 6 | (hidden as u8))]),
                record(T_GUIDE_POSITION, f64s(&p)),
                record(T_GUIDE_ANCHOR, f64s(&[0.0, 0.0, 0.0])),
                record(T_GUIDE_TAIL, vec![0]),
            ],
        );
        self.editor.keep(T_GUIDE_POINTS, item);
        self.editor.order.push(id);
        extend_bounds(&mut self.editor.bounds, p);
        id
    }

    /// openskp's Template.addLayer (no attributes; its material.xml is the TypeScript's, in the zip)
    fn add_layer(&mut self, name: &str, hidden: bool) -> Result<u64, String> {
        if let Some(id) = self.layers.get(name) {
            return Ok(*id);
        }
        if let Some(canon) = self.layer_names.get(&lower(name)).cloned() {
            return self.layers.get(&canon).copied().ok_or_else(|| to_typescript("layer name without an id"));
        }
        let id = self.alloc();
        let mat = self.alloc();
        let folder = folder_for(&format!("Layer_{name}"), &self.folder_keys);
        self.folder_keys.insert(lower(&folder));
        let layer = container(
            T_LAYER,
            vec![
                entity_base(id),
                record(T_LAYER_NAME, name.as_bytes().to_vec()),
                record(T_LAYER_HIDDEN, vec![hidden as u8]),
                container(T_LAYER_MATERIAL, vec![material_record(mat, &folder, 1)]),
                record(T_LAYER_TAIL, vec![0, 0, 0, 0]),
            ],
        );
        list_of(&mut self.document, T_LAYERS, T_LAYER_SECTION, T_LAYER_LIST)?.push(layer);
        self.layers.insert(name.to_string(), id);
        self.layer_names.insert(lower(name), name.to_string());
        Ok(id)
    }

    /// openskp's EntityEditor.addVertex: the id of the vertex at `p` (a new one unless the point is already there)
    fn add_vertex(&mut self, p: [f64; 3]) -> u64 {
        // openskp keys a vertex by its numbers' text, where -0 reads as 0: the same key as the bits of the sum with +0
        let key = [(p[0] + 0.0).to_bits(), (p[1] + 0.0).to_bits(), (p[2] + 0.0).to_bits()];
        if let Some(id) = self.editor.vertices.get(&key) {
            return *id;
        }
        let id = self.alloc();
        let vertex = container(T_VERTEX, vec![entity_base(id), record(T_POINT, f64s(&p))]);
        self.editor.keep(T_VERTICES, vertex);
        self.editor.vertices.insert(key, id);
        extend_bounds(&mut self.editor.bounds, p);
        id
    }

    /// openskp's EntityEditor.addEdge: (the edge's id, whether it runs start to end as the edge stored it)
    fn add_edge(&mut self, start: u64, end: u64, layer: u64, flags: u8, curve: Option<u64>) -> (u64, bool) {
        let key = if start <= end { (start, end) } else { (end, start) };
        if let Some((id, stored_start)) = self.editor.edges.get(&key) {
            return (*id, *stored_start == start);
        }
        let id = self.alloc();
        let mut kids = vec![drawing_record(id, 0, layer, flags), record(T_EDGE_START, varint_id(start)), record(T_EDGE_END, varint_id(end))];
        if let Some(c) = curve {
            kids.push(record(T_EDGE_CURVE, varint_id(c)));
        }
        let edge = container(T_EDGE, kids);
        self.editor.keep(T_EDGES, edge);
        self.editor.edges.insert(key, (id, start));
        self.editor.order.push(id);
        (id, true)
    }

    /// openskp's EntityEditor.addFace with no attributes and no UV: `rings[0]` is the outer boundary, the rest holes. Errs
    /// where openskp's editor throws (a ring under three points, a repeated point, a zero-area normal).
    fn add_face(&mut self, rings_in: &[Vec<[f64; 3]>], material: u64, back: u64, layer: u64, hidden: bool, edge_flags: &[u8], pins: Option<&[[f64; 5]]>) -> Result<u64, String> {
        let outer = &rings_in[0];
        if outer.len() < 3 {
            return Err(to_typescript("a face needs three points"));
        }
        let normal = unit_normal(newell(outer))?;
        let plane_d = -(normal[0] * outer[0][0] + normal[1] * outer[0][1] + normal[2] * outer[0][2]);
        // openskp's faceAttributeBlock: the front side's UV placement from its pins, at the material's applied size (1 by 1 when none)
        let attributes = match pins {
            None => None,
            Some(p) => {
                let size = self.texture_sizes.get(&material).copied().unwrap_or((1.0, 1.0));
                Some(uv_attribute(uv_matrix(p, normal, size)?))
            }
        };
        let mut rings = vec![outer.clone()];
        for hole in &rings_in[1..] {
            if hole.len() < 3 {
                return Err(to_typescript("a hole needs three points"));
            }
            let mut ring = hole.clone();
            for i in 0..ring.len() {
                if ring[i] == ring[(i + 1) % ring.len()] {
                    return Err(to_typescript("a face ring has a repeated adjacent point"));
                }
            }
            let hn = newell(&ring);
            if hn[0] * normal[0] + hn[1] * normal[1] + hn[2] * normal[2] > 0.0 {
                ring.reverse();
            }
            rings.push(ring);
        }
        for i in 0..outer.len() {
            if outer[i] == outer[(i + 1) % outer.len()] {
                return Err(to_typescript("a face ring has a repeated adjacent point"));
            }
        }
        // one flag per edge of the rings, in the order they run (the flags an edge that is new is drawn with)
        if edge_flags.len() != rings.iter().map(|r| r.len()).sum::<usize>() {
            return Err(to_typescript("a face's edge flags do not match its edges"));
        }
        let mut loops = Vec::with_capacity(rings.len());
        let mut k = 0usize;
        for ring in &rings {
            let mut uses = Vec::with_capacity(ring.len());
            for i in 0..ring.len() {
                let start = self.add_vertex(ring[i]);
                let end = self.add_vertex(ring[(i + 1) % ring.len()]);
                let (edge_id, forward) = self.add_edge(start, end, layer, edge_flags[k], None);
                k += 1;
                uses.push(container(T_EDGE_USE, vec![record(T_EDGE_USE_ID, varint_id(edge_id)), record(T_EDGE_USE_FORWARD, vec![if forward { 0 } else { 1 }])]));
            }
            loops.push(container(T_LOOP, vec![container(T_LOOP_EDGES, uses)]));
        }
        let id = self.alloc();
        let flags = 6 | (hidden as u8);
        let mut children = vec![
            drawing_record_attr(id, material, layer, flags, attributes),
            record(T_PLANE, f64s(&[normal[0], normal[1], normal[2], plane_d])),
            container(T_LOOPS, loops),
        ];
        if back != 0 {
            children.push(record(T_BACK_MATERIAL, varint_id(back)));
        }
        self.editor.keep(T_FACES, container(T_FACE, children));
        self.editor.order.push(id);
        Ok(id)
    }
}

/// openskp's emptyRelationships
fn empty_relationships() -> Rec {
    container(T_RELATIONSHIPS, vec![container(T_RELATIONSHIP_GROUP, vec![record(T_RELATIONSHIP_LIST, Vec::new())])])
}

/// openskp's blank definition container, as finalize writes it for a container made fresh (fresh true): its drawing, its pools,
/// the empty record, the order list (the ids added), the relationships, the flags (1) and the bounds (zeros where none)
fn fresh_children(editor: &mut Editor, id: u64) -> Result<Vec<Rec>, String> {
    let mut children = vec![drawing_record(id, 0, 0, 6)];
    for tag in POOL_TAGS {
        // moved, not copied: the editor is finished with once its children are made
        if let Some(items) = editor.pools.remove(&tag) {
            children.push(record(tag, items));
        }
    }
    children.push(container(T_EMPTY, Vec::new()));
    if !editor.order.is_empty() {
        let ids: Vec<f64> = editor.order.iter().map(|v| *v as f64).collect();
        children.push(record(T_ORDER, id_list(&ids)?));
    }
    children.push(empty_relationships());
    children.push(record(T_FLAGS_CONTAINER, vec![1]));
    children.push(record(T_BOUNDS, f64s(&editor.bounds.unwrap_or([0.0; 6]))));
    Ok(children)
}

/// openskp's definitionThumbnail: the default camera of the definition's thumbnail
fn definition_thumbnail() -> Rec {
    let camera = container(
        T_CAMERA,
        vec![
            record(T_CAMERA_EYE, f64s(&[9.0, -12.0, 8.0])),
            record(T_CAMERA_TARGET, f64s(&[0.0, 0.0, 0.0])),
            record(T_CAMERA_UP, f64s(&[-24.0 / 85.0, 32.0 / 85.0, 15.0 / 17.0])),
            record(T_CAMERA_CLIP_NEAR, f64s(&[0.0])),
            record(T_CAMERA_CLIP_FAR, f64s(&[0.0])),
            record(T_CAMERA_PERSPECTIVE, vec![1]),
            record(T_CAMERA_FOV, f64s(&[35.0])),
            record(T_CAMERA_HEIGHT, f64s(&[15.0])),
            record(T_CAMERA_ASPECT_RATIO, f64s(&[0.0])),
            record(T_CAMERA_FOV_IS_HEIGHT, vec![1]),
            record(T_CAMERA_WINDOW_FLAG, vec![0]),
            record(T_CAMERA_DESCRIPTION, Vec::new()),
            record(T_CAMERA_IMAGE_WIDTH, f64s(&[0.0])),
            record(T_CAMERA_IS_2D, vec![0]),
            record(T_CAMERA_SCALE_2D, f64s(&[1.0])),
            record(T_CAMERA_CENTER_2D_X, f64s(&[0.0])),
            record(T_CAMERA_CENTER_2D_Y, f64s(&[0.0])),
            record(T_CAMERA_TAIL_FLAG, vec![0]),
        ],
    );
    container(T_DEFINITION_THUMBNAIL, vec![container(T_THUMBNAIL, vec![container(T_THUMBNAIL_CAMERA, vec![camera])])])
}

/// openskp's definitionRecord: the definition's container, guid, name, kind, timestamp, behaviour and thumbnail
fn definition_record(body: Rec, name: &str, guid: [u8; 16], timestamp: u32, kind: u8, always_faces_camera: bool, shadows_face_sun: bool) -> Rec {
    let behaviour = container(
        T_DEFINITION_BEHAVIOUR,
        vec![
            record(7001, u32s(0.0)),
            record(7002, u32s(0.0)),
            record(7003, vec![0]),
            record(7004, vec![0]),
            record(T_DEFINITION_ALWAYS_FACE_CAMERA, vec![always_faces_camera as u8]),
            record(T_DEFINITION_SHADOWS_FACE_SUN, vec![shadows_face_sun as u8]),
        ],
    );
    container(
        T_DEFINITION,
        vec![
            body,
            record(T_DEFINITION_GUID, guid.to_vec()),
            record(T_DEFINITION_NAME, name.as_bytes().to_vec()),
            record(T_DEFINITION_DESCRIPTION, Vec::new()),
            record(T_DEFINITION_SOURCE, Vec::new()),
            record(T_DEFINITION_FLAG, vec![0]),
            record(T_DEFINITION_KIND, u32s(kind as f64)),
            record(T_DEFINITION_TIMESTAMP, u32s(timestamp as f64)),
            behaviour,
            definition_thumbnail(),
        ],
    )
}

/// openskp's boxCorners: the eight corners of [minX, minY, minZ, maxX, maxY, maxZ], x outermost
fn box_corners(b: [f64; 6]) -> [[f64; 3]; 8] {
    let mut out = [[0.0; 3]; 8];
    let mut i = 0;
    for x in [b[0], b[3]] {
        for y in [b[1], b[4]] {
            for z in [b[2], b[5]] {
                out[i] = [x, y, z];
                i += 1;
            }
        }
    }
    out
}

/// openskp's transformPoint13: a point through a 13-number matrix (the 3x3 by rows, the translation, then 1)
fn transform_point13(p: [f64; 3], m: &[f64; 13]) -> [f64; 3] {
    let [x, y, z] = p;
    [m[0] * x + m[1] * y + m[2] * z + m[9], m[3] * x + m[4] * y + m[5] * z + m[10], m[6] * x + m[7] * y + m[8] * z + m[11]]
}

/// A 16-byte guid from the stream's numbers (each a whole byte)
fn guid_of(s: &[f64]) -> Result<[u8; 16], String> {
    let mut out = [0u8; 16];
    for (i, v) in s.iter().take(16).enumerate() {
        let b = whole(*v)?;
        if b > 255 {
            return Err(to_typescript("a guid byte out of range"));
        }
        out[i] = b as u8;
    }
    Ok(out)
}

/// The 13 numbers of a placement's matrix from the stream
fn matrix_of(s: &[f64]) -> [f64; 13] {
    let mut out = [0.0; 13];
    out.copy_from_slice(&s[..13]);
    out
}

/// A flag in the stream: 0 or 1 (Err for anything else)
fn flag(v: f64) -> Result<bool, String> {
    if v == 0.0 {
        Ok(false)
    } else if v == 1.0 {
        Ok(true)
    } else {
        Err(to_typescript("a flag that is not 0 or 1"))
    }
}

/// The next `n` numbers of the stream from `*at` (Err where it runs out)
fn take(nums: &Parts, at: &mut usize, n: usize) -> Result<Vec<f64>, String> {
    let short = || to_typescript("a definition call cut short");
    // a count the stream could not hold is refused before room is made for it
    if n > nums.doubles().saturating_sub(*at) {
        return Err(short());
    }
    let mut out = Vec::with_capacity(n);
    for k in 0..n {
        out.push(nums.at(*at + k).ok_or_else(short)?);
    }
    *at += n;
    Ok(out)
}

impl Template {
    /// openskp's VffBuilder.addComponentDefinition / addGroup begin: the container's id (allocated as openskp's constructor does),
    /// and the root editor parked while the definition's own editor takes its calls. One definition at a time.
    fn begin_definition(&mut self, id: u64, name: &str, kind: u8, always_faces_camera: bool, shadows_face_sun: bool, guid: Option<[u8; 16]>) -> Result<(), String> {
        if self.open.is_some() {
            return Err(to_typescript("a definition opened inside another"));
        }
        if self.alloc() != id {
            return Err(to_typescript("a definition id the replay does not give"));
        }
        let saved = std::mem::take(&mut self.editor);
        self.open = Some(OpenDef { id, name: name.to_string(), kind, always_faces_camera, shadows_face_sun, guid, saved });
        Ok(())
    }

    /// openskp's close: the definition finalized and added to the definitions (its guid as drawn), then a group placed in the
    /// editor around it (`placement`: material, layer, hidden, matrix, and the placement's guid)
    fn end_definition(&mut self, timestamp: u32, own_guid: Option<[u8; 16]>, placement: Option<(u64, u64, bool, [f64; 13], [u8; 16])>) -> Result<(), String> {
        let open = self.open.take().ok_or_else(|| to_typescript("a definition that is not open"))?;
        let guid = match (open.guid, own_guid) {
            (Some(g), None) => g,
            (None, Some(g)) => g,
            _ => return Err(to_typescript("a definition's guid is not as openskp draws it")),
        };
        let mut editor = std::mem::replace(&mut self.editor, open.saved);
        let children = fresh_children(&mut editor, open.id)?;
        self.def_bounds.insert(open.id, editor.bounds);
        let def = definition_record(container(T_DEFINITION_CONTAINER, children), &open.name, guid, timestamp, open.kind, open.always_faces_camera, open.shadows_face_sun);
        list_of(&mut self.document, T_DEFINITIONS, T_DEFINITION_SECTION, T_DEFINITION_LIST)?.push(def);
        if let Some((material, layer, hidden, matrix, g)) = placement {
            self.place(true, open.id, &open.name, material, layer, hidden, matrix, g)?;
        }
        Ok(())
    }

    /// openskp's EntityEditor.addInstance (group false) or addGroup (group true) of the closed definition `def`, into the
    /// current editor: the id, the instance (in a group's container when grouped), the order, and the bounds grown by the
    /// definition's box at this placement
    fn place(&mut self, group: bool, def: u64, name: &str, material: u64, layer: u64, hidden: bool, matrix: [f64; 13], guid: [u8; 16]) -> Result<(), String> {
        let bounds = *self.def_bounds.get(&def).ok_or_else(|| to_typescript("an instance of a definition that is not closed"))?;
        let id = self.alloc();
        let flags = 6 | (hidden as u8);
        let instance = container(
            T_INSTANCE,
            vec![
                drawing_record(id, material, layer, flags),
                record(T_INSTANCE_NAME, name.as_bytes().to_vec()),
                record(T_INSTANCE_TRANSFORM, f64s(&matrix)),
                record(T_INSTANCE_DEFINITION, varint_id(def)),
                record(T_INSTANCE_GUID, guid.to_vec()),
            ],
        );
        if group {
            self.editor.keep(T_GROUPS, container(T_GROUP, vec![instance]));
        } else {
            self.editor.keep(T_COMPONENTS, instance);
        }
        self.editor.order.push(id);
        if let Some(b) = bounds {
            for corner in box_corners(b) {
                extend_bounds(&mut self.editor.bounds, transform_point13(corner, &matrix));
            }
        }
        Ok(())
    }
}

/// openskp's normalizedCurveVector: the unit vector of `v` (Err where it is zero or not finite)
fn unit_vector(v: [f64; 3]) -> Result<[f64; 3], String> {
    let length = sum3(v[0] * v[0], v[1] * v[1], v[2] * v[2]).sqrt();
    if !length.is_finite() || length < 1e-12 {
        return Err(to_typescript("a curve normal must not be the zero vector"));
    }
    Ok([v[0] / length, v[1] / length, v[2] / length])
}

/// openskp's circleBasis2: two unit vectors u and w spanning the plane of a unit normal `n`
fn circle_basis(n: [f64; 3]) -> Result<([f64; 3], [f64; 3]), String> {
    let seed = if n[2].abs() < 0.9 { [0.0, 0.0, 1.0] } else { [1.0, 0.0, 0.0] };
    let dot = sum3(seed[0] * n[0], seed[1] * n[1], seed[2] * n[2]);
    let u_raw = [seed[0] - dot * n[0], seed[1] - dot * n[1], seed[2] - dot * n[2]];
    let u_len = sum3(u_raw[0] * u_raw[0], u_raw[1] * u_raw[1], u_raw[2] * u_raw[2]).sqrt();
    let u = [u_raw[0] / u_len, u_raw[1] / u_len, u_raw[2] / u_len];
    // cross32(normal, u)
    let w_raw = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
    let w_len = sum3(w_raw[0] * w_raw[0], w_raw[1] * w_raw[1], w_raw[2] * w_raw[2]).sqrt();
    Ok((u, [w_raw[0] / w_len, w_raw[1] / w_len, w_raw[2] / w_len]))
}

/// openskp's _addArcTo: the arc's points (computeCurvePoints, `segments` + 1 of them, from 3 to 255 segments) and its frame
/// (buildArcFrame: centre, unit normal, offset, the radius times u and w, the radius, the two angles). Err where openskp throws.
fn arc_points(center: [f64; 3], normal: [f64; 3], radius: f64, segments: u64, start: f64, end: f64) -> Result<(Vec<[f64; 3]>, [f64; 16]), String> {
    if !(3..=255).contains(&segments) {
        return Err(to_typescript("num_segments out of range"));
    }
    if start == end {
        return Err(to_typescript("start_angle and end_angle must differ"));
    }
    if !center.iter().all(|v| v.is_finite()) || !radius.is_finite() || !start.is_finite() || !end.is_finite() {
        return Err(to_typescript("a curve value that is not finite"));
    }
    let un = unit_vector(normal)?;
    let (u, w) = circle_basis(un)?;
    let n = segments as usize;
    let mut points = Vec::with_capacity(n + 1);
    for i in 0..=n {
        let angle = start + (end - start) * (i as f64) / (n as f64);
        let c = rodeo_format::js::cos(angle);
        let s = rodeo_format::js::sin(angle);
        let mut p = [0.0; 3];
        for k in 0..3 {
            p[k] = center[k] + radius * (c * u[k] + s * w[k]);
        }
        if !p.iter().all(|v| v.is_finite()) {
            return Err(to_typescript("curve points overflowed"));
        }
        points.push(p);
    }
    let offset = -(un[0] * center[0] + un[1] * center[1] + un[2] * center[2]);
    let frame = [
        center[0], center[1], center[2], un[0], un[1], un[2], offset, radius * u[0], radius * u[1], radius * u[2], radius * w[0], radius * w[1], radius * w[2], radius, start, end,
    ];
    Ok((points, frame))
}

/// openskp's _addCircleTo curve (_writeCircleCurve): the circle's points (computeCurvePoints' buildCirclePoints: `segments` of
/// them, the first at angle 0, no repeat of the first) and its frame (buildArcFrame over a whole turn). Err where openskp throws.
fn circle_points(center: [f64; 3], normal: [f64; 3], radius: f64, segments: u64) -> Result<(Vec<[f64; 3]>, [f64; 16]), String> {
    if !(3..=255).contains(&segments) {
        return Err(to_typescript("num_segments out of range"));
    }
    if !center.iter().all(|v| v.is_finite()) || !radius.is_finite() {
        return Err(to_typescript("a curve value that is not finite"));
    }
    let un = unit_vector(normal)?;
    let (u, w) = circle_basis(un)?;
    let n = segments as usize;
    let turn = 2.0 * std::f64::consts::PI;
    let mut points = Vec::with_capacity(n);
    for i in 0..n {
        let angle = turn * (i as f64) / (n as f64);
        let c = rodeo_format::js::cos(angle);
        let s = rodeo_format::js::sin(angle);
        let mut p = [0.0; 3];
        for k in 0..3 {
            p[k] = center[k] + radius * (c * u[k] + s * w[k]);
        }
        if !p.iter().all(|v| v.is_finite()) {
            return Err(to_typescript("curve points overflowed"));
        }
        points.push(p);
    }
    let offset = -(un[0] * center[0] + un[1] * center[1] + un[2] * center[2]);
    let frame = [
        center[0], center[1], center[2], un[0], un[1], un[2], offset, radius * u[0], radius * u[1], radius * u[2], radius * w[0], radius * w[1], radius * w[2], radius, 0.0, turn,
    ];
    Ok((points, frame))
}

/// A vertex's id in openskp's curve simulation: the vertex's own id, or a new negative one for a point not yet there
fn sim_vertex(vertices: &Map<[u64; 3], u64>, temp: &mut Map<[u64; 3], i64>, next: &mut i64, p: [f64; 3]) -> i64 {
    let key = [(p[0] + 0.0).to_bits(), (p[1] + 0.0).to_bits(), (p[2] + 0.0).to_bits()];
    if let Some(id) = vertices.get(&key) {
        return *id as i64;
    }
    *temp.entry(key).or_insert_with(|| {
        let t = *next;
        *next -= 1;
        t
    })
}

/// One run of a curve's new segments and the curve it makes (its frame when it is an arc's)
struct RunCurve {
    id: u64,
    frame: Option<[f64; 16]>,
}

impl Template {
    /// openskp's EntityEditor.addCurveEdges (no layer): the points' segments as edges (a closed curve's last back to its first),
    /// the runs of new segments each made a curve (a run of one segment is no curve; a closed curve's first and last run join),
    /// the curve records in the curves pool (an arc's, with its frame, in the arc pool), and each new edge drawn with `flags`
    fn add_curve_edges(&mut self, pts: &[[f64; 3]], closed: bool, arc: Option<[f64; 16]>, flags: u8) -> Result<(), String> {
        if pts.len() < 2 {
            return Err(to_typescript("a curve needs at least two points"));
        }
        let n = pts.len();
        let count = if closed { n } else { n - 1 };
        // the segments that add an edge: each checked against the edges there are, with the new vertices' ids simulated
        let mut temp: Map<[u64; 3], i64> = Map::default();
        let mut next_temp: i64 = -1;
        // the edges this curve adds so far: the editor's own are looked up where they are (a copy of them per curve was quadratic)
        let mut added: Set<(i64, i64)> = Set::default();
        let mut seg_new = Vec::with_capacity(count);
        for i in 0..count {
            let (start, end) = (pts[i % n], pts[(i + 1) % n]);
            if start == end {
                return Err(to_typescript("a curve has a repeated adjacent point"));
            }
            let a = sim_vertex(&self.editor.vertices, &mut temp, &mut next_temp, start);
            let b = sim_vertex(&self.editor.vertices, &mut temp, &mut next_temp, end);
            let pair = if a <= b { (a, b) } else { (b, a) };
            // the editor's edges are between real vertices only (ids at or above 0): a temporary id is never one of them
            let known = pair.0 >= 0 && self.editor.edges.contains_key(&(pair.0 as u64, pair.1 as u64));
            seg_new.push(!known && added.insert(pair));
        }

        // the runs of new segments, and a closed curve's last run joined to its first
        let mut runs: Vec<Vec<usize>> = Vec::new();
        let mut current: Vec<usize> = Vec::new();
        for (i, new) in seg_new.iter().enumerate() {
            if *new {
                current.push(i);
            } else if !current.is_empty() {
                runs.push(std::mem::take(&mut current));
            }
        }
        if !current.is_empty() {
            runs.push(current);
        }
        if closed && runs.len() >= 2 && runs[0][0] == 0 && *runs[runs.len() - 1].last().unwrap_or(&0) == count - 1 {
            let last = runs.pop().unwrap_or_default();
            let first = runs.remove(0);
            let mut merged = last;
            merged.extend(first);
            runs.insert(0, merged);
        }
        runs.retain(|r| r.len() >= 2);

        // each run's curve id (allocated in run order), and an arc's frame cut to the run's own angles
        let mut run_curves: Vec<RunCurve> = Vec::new();
        let mut curve_for_seg: Map<usize, u64> = Map::default();
        for run in runs {
            let id = self.alloc();
            let frame = match arc {
                None => None,
                Some(f) if run.len() == count && run[0] == 0 => Some(f),
                Some(f) => {
                    let sweep = f[15] - f[14];
                    let first = run[0];
                    let mut a0 = f[14] + sweep * (first as f64 / count as f64);
                    let mut a1 = f[14] + sweep * ((first + run.len()) as f64 / count as f64);
                    if closed && first + run.len() > count {
                        a0 -= 2.0 * std::f64::consts::PI;
                        a1 -= 2.0 * std::f64::consts::PI;
                    }
                    let mut g = [0.0; 16];
                    g[..14].copy_from_slice(&f[..14]);
                    g[14] = a0;
                    g[15] = a1;
                    Some(g)
                }
            };
            for &i in &run {
                curve_for_seg.insert(i, id);
            }
            run_curves.push(RunCurve { id, frame });
        }

        // each segment's vertices and edge, the edge on its run's curve
        let mut run_edges: Map<u64, Vec<u64>> = run_curves.iter().map(|c| (c.id, Vec::new())).collect();
        for i in 0..count {
            let start = self.add_vertex(pts[i % n]);
            let end = self.add_vertex(pts[(i + 1) % n]);
            let curve = curve_for_seg.get(&i).copied();
            let (edge, _) = self.add_edge(start, end, 0, flags, curve);
            if let Some(c) = curve {
                run_edges.entry(c).or_default().push(edge);
            }
        }

        // the curve records: an arc's with its frame in the arc pool, the others in the curves pool
        for rc in &run_curves {
            let edges = run_edges.get(&rc.id).cloned().unwrap_or_default();
            let (Some(first), Some(last)) = (edges.first(), edges.last()) else {
                return Err(to_typescript("a curve with no edges"));
            };
            let curve = container(
                T_CURVE,
                vec![entity_base(rc.id), record(T_CURVE_COUNT, u32s(edges.len() as f64)), record(T_CURVE_FLAG, vec![0]), record(T_CURVE_FIRST, varint_id(*first)), record(T_CURVE_LAST, varint_id(*last))],
            );
            match rc.frame {
                Some(f) => self.editor.keep(T_ARC_CURVES, container(T_ARC_CURVE, vec![curve, record(T_ARC_FRAME, f64s(&f))])),
                None => self.editor.keep(T_CURVES, curve),
            }
        }
        Ok(())
    }
}

/// The root container of a model.dat: its entities section's first 5000 record, which must hold children, and its children
fn root_children_of(document: &Rec) -> Result<Vec<Rec>, String> {
    let kids = document.children.as_ref().ok_or_else(|| to_typescript("blank document is not a container"))?;
    let ent = kids.iter().position(|c| c.tag == T_ENTITIES).ok_or_else(|| to_typescript("no entities section"))?;
    let entities = kids[ent].children.as_ref().ok_or_else(|| to_typescript("entities section is malformed"))?;
    let root_at = entities.iter().position(|r| r.tag == T_DEFINITION_CONTAINER).ok_or_else(|| to_typescript("no root container"))?;
    entities[root_at].children.clone().ok_or_else(|| to_typescript("root container holds no children"))
}

/// openskp's EntityEditor.finalize on the root container (fresh false): the drawing, the pools in POOL_TAGS order, the other
/// children, the order list (the one read, then the ids added), the active section, the trailing relationships, the flags and
/// the bounds (the old record's six numbers grown by the points added), written over the root in the document, and the next id
fn finish_document(mut t: Template) -> Result<Value, String> {
    let existing = t.root.clone();
    let drawing = existing.iter().find(|c| c.tag == T_DRAWING).cloned().ok_or_else(|| to_typescript("blank container has no drawing record"))?;
    let mut children = vec![drawing];
    for tag in POOL_TAGS {
        if let Some(items) = t.editor.pools.remove(&tag) {
            children.push(record(tag, items));
        }
    }
    let mut ahead = Vec::new();
    let mut trailing = Vec::new();
    let mut existing_active: Option<Rec> = None;
    for c in &existing {
        if is_pool_tag(c.tag) || c.tag == T_DRAWING || c.tag == T_ORDER || c.tag == T_FLAGS_CONTAINER || c.tag == T_BOUNDS || c.tag == T_ACTIVE_SECTION {
            if c.tag == T_ACTIVE_SECTION {
                existing_active = Some(c.clone());
            }
            continue;
        }
        if c.tag == T_RELATIONSHIPS {
            trailing.push(c.clone());
        } else {
            ahead.push(c.clone());
        }
    }
    children.extend(ahead);

    // the order list: the one read from the container, then the ids added that it does not have
    let read: Set<u64> = t.existing_order.iter().map(|v| v.to_bits()).collect();
    let mut order = t.existing_order.clone();
    for id in &t.editor.order {
        if !read.contains(&(*id as f64).to_bits()) {
            order.push(*id as f64);
        }
    }
    if !order.is_empty() {
        children.push(record(T_ORDER, id_list(&order)?));
    }
    if let Some(a) = existing_active {
        children.push(a);
    }
    children.extend(trailing);
    if let Some(f) = existing.iter().find(|c| c.tag == T_FLAGS_CONTAINER) {
        children.push(f.clone());
    }
    // the bounds: written only where the container had them; the old six numbers (when it holds 48 bytes) grown by the points
    if let Some(old) = existing.iter().find(|c| c.tag == T_BOUNDS) {
        let mut bounds = t.editor.bounds;
        if old.payload.len() == 48 {
            let mut values = [0.0f64; 6];
            for (i, v) in values.iter_mut().enumerate() {
                let mut eight = [0u8; 8];
                eight.copy_from_slice(&old.payload[i * 8..i * 8 + 8]);
                *v = f64::from_le_bytes(eight);
            }
            bounds = Some(match bounds {
                None => values,
                Some(b) => [
                    rodeo_format::js::min(values[0], b[0]),
                    rodeo_format::js::min(values[1], b[1]),
                    rodeo_format::js::min(values[2], b[2]),
                    rodeo_format::js::max(values[3], b[3]),
                    rodeo_format::js::max(values[4], b[4]),
                    rodeo_format::js::max(values[5], b[5]),
                ],
            });
        }
        children.push(record(T_BOUNDS, f64s(&bounds.unwrap_or([0.0; 6]))));
    }

    // the root container goes back in the document, and Template.build writes the next id
    let kids = t.document.children.as_mut().ok_or_else(|| to_typescript("blank document is not a container"))?;
    let ent = kids.iter().position(|c| c.tag == T_ENTITIES).ok_or_else(|| to_typescript("no entities section"))?;
    let entities = kids[ent].children.as_mut().ok_or_else(|| to_typescript("entities section is malformed"))?;
    let root_at = entities.iter().position(|r| r.tag == T_DEFINITION_CONTAINER).ok_or_else(|| to_typescript("no root container"))?;
    entities[root_at].children = Some(children);
    let next_at = kids.iter().position(|c| c.tag == T_NEXT_ID).ok_or_else(|| to_typescript("no next-id section"))?;
    kids[next_at].children = Some(vec![container(T_NEXT_ID_WRAP, vec![record(T_NEXT_ID_VAL, varint_id(t.next_id))])]);

    // the answer's own head (a byte array: its kind and length, as value.rs writes one), then the document, so the module holds
    // the file once and not a copy of it as well
    let size = size_of(&t.document);
    let len = u32::try_from(size).map_err(|_| to_typescript("the model is past 4 GB"))?;
    let mut out = Vec::new();
    out.reserve_exact(ANSWER_HEAD + size);
    out.push(ANSWER_BYTES);
    out.extend_from_slice(&len.to_le_bytes());
    write_into(&t.document, &mut out);
    Ok(encoded(out))
}

/// A whole number from the stream's numbers (a count or an id), or Err
fn whole(v: f64) -> Result<u64, String> {
    if v.fract() != 0.0 || !(0.0..9007199254740992.0).contains(&v) {
        return Err(to_typescript("the stream holds a number that is not a whole number"));
    }
    Ok(v as u64)
}

/// openskp's faceUvBasis2: the two unit axes of a face's texture plane from its normal
fn face_uv_basis(n: [f64; 3]) -> ([f64; 3], [f64; 3]) {
    let (nx, ny, nz) = (n[0], n[1], n[2]);
    let (cx, cy) = (-ny, nx);
    let length = (cx * cx + cy * cy).sqrt();
    if length < 1e-3 {
        let x = if nz >= 0.0 { 1.0 } else { -1.0 };
        return ([x, 0.0, 0.0], [0.0, 1.0, 0.0]);
    }
    let xr = [cx / length, cy / length, 0.0];
    let yr = [ny * xr[2] - nz * xr[1], nz * xr[0] - nx * xr[2], nx * xr[1] - ny * xr[0]];
    (xr, yr)
}

/// openskp's solveAffine: the (a, b, c) of value = a x + b y + c through three points (Err where the pins are collinear)
fn solve_affine(pts: &[[f64; 2]; 3], values: [f64; 3]) -> Result<[f64; 3], String> {
    let [[x0, y0], [x1, y1], [x2, y2]] = *pts;
    let det = x0 * (y1 - y2) - y0 * (x1 - x2) + (x1 * y2 - x2 * y1);
    if det.abs() < 1e-15 {
        return Err(to_typescript("texture pins must not be collinear"));
    }
    let [v0, v1, v2] = values;
    let a = (v0 * (y1 - y2) - y0 * (v1 - v2) + (v1 * y2 - v2 * y1)) / det;
    let b = (x0 * (v1 - v2) - v0 * (x1 - x2) + (x1 * v2 - x2 * v1)) / det;
    let c = (x0 * (y1 * v2 - y2 * v1) - y0 * (x1 * v2 - x2 * v1) + v0 * (x1 * y2 - x2 * y1)) / det;
    Ok([a + 0.0, b + 0.0, c + 0.0])
}

/// openskp's invert3 (row-major, as uvMatrixFromPins returns it; Err where the matrix is singular)
fn invert3(m: [f64; 9]) -> Result<[f64; 9], String> {
    let [a, b, c, d, e, f, g, h, i] = m;
    let det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
    if det.abs() < 1e-15 {
        return Err(to_typescript("texture placement is degenerate (singular matrix)"));
    }
    Ok([
        (e * i - f * h) / det + 0.0,
        (c * h - b * i) / det + 0.0,
        (b * f - c * e) / det + 0.0,
        (f * g - d * i) / det + 0.0,
        (a * i - c * g) / det + 0.0,
        (c * d - a * f) / det + 0.0,
        (d * h - e * g) / det + 0.0,
        (b * g - a * h) / det + 0.0,
        (a * e - b * d) / det + 0.0,
    ])
}

/// openskp's uvMatrixFromPins for three pins (x, y, z, u, v) on a face with `normal`, at the texture's applied size
fn uv_matrix(pins: &[[f64; 5]], normal: [f64; 3], size: (f64, f64)) -> Result<[f64; 9], String> {
    let (tw, th) = size;
    if !tw.is_finite() || !th.is_finite() {
        return Err(to_typescript("a textured material needs a finite applied size"));
    }
    if tw.abs() < 1e-12 || th.abs() < 1e-12 {
        return Err(to_typescript("a textured material needs a non-zero applied size"));
    }
    if pins.len() != 3 {
        return Err(to_typescript("texture positioning needs exactly 3 (point, uv) pairs"));
    }
    let (xr, yr) = face_uv_basis(normal);
    let mut plane = [[0.0f64; 2]; 3];
    for (k, p) in pins.iter().enumerate() {
        let x = sum3(p[0] * xr[0], p[1] * xr[1], p[2] * xr[2]);
        let y = sum3(p[0] * yr[0], p[1] * yr[1], p[2] * yr[2]);
        plane[k] = [x, y];
    }
    let qx = [pins[0][3] * tw, pins[1][3] * tw, pins[2][3] * tw];
    let qy = [pins[0][4] * th, pins[1][4] * th, pins[2][4] * th];
    let [a, b, e] = solve_affine(&plane, qx)?;
    let [c, d, f] = solve_affine(&plane, qy)?;
    invert3([a, c, 0.0, b, d, 0.0, e, f, 1.0])
}

/// openskp's sideRecord: a UV side's flags (positioned or not), its matrix, the zero offset, and empty pins
fn uv_side(matrix: [f64; 9], positioned: bool) -> Rec {
    container(
        T_UV_SIDE,
        vec![record(T_UV_FLAGS, u32s(if positioned { 1.0 } else { 0.0 })), record(T_UV_MATRIX, f64s(&matrix)), record(T_UV_OFFSET, f64s(&[0.0, 0.0, 0.0])), record(T_UV_PINS, Vec::new())],
    )
}

/// openskp's uvAttribute(front, null) inside attributeContainerRecord: the front side positioned, the back identity and not
fn uv_attribute(front: [f64; 9]) -> Rec {
    const IDENTITY: [f64; 9] = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0];
    let coords = container(
        T_UV_COORDS,
        vec![record(T_UV_EMPTY, Vec::new()), container(T_UV_FRONT, vec![uv_side(front, true)]), container(T_UV_BACK, vec![uv_side(IDENTITY, false)])],
    );
    container(T_ATTR_CONTAINER, vec![container(T_ATTR_LIST, vec![container(T_ATTR_SET, vec![coords])])])
}

/// A face's call: its numbers are material, back material, layer (0 for none), hidden, edge flags, the ring count, then each
/// ring as its point count and its points' numbers.
struct FaceCall {
    rings: Vec<Vec<[f64; 3]>>,
    material: u64,
    back: u64,
    layer: u64,
    hidden: bool,
}

/// The next face's call in the stream (see FaceCall)
fn face_call(nums: &Parts, at: &mut usize) -> Result<FaceCall, String> {
    let h = take(nums, at, 6)?;
    let (material, back, layer) = (whole(h[0])?, whole(h[1])?, whole(h[2])?);
    // the edge flags all alike are checked, not used: the list after the rings has each edge's own
    whole(h[4])?;
    let ring_count = whole(h[5])? as usize;
    if ring_count == 0 {
        return Err(to_typescript("a face with no rings"));
    }
    let mut rings = Vec::new();
    for _ in 0..ring_count {
        let n = whole(take(nums, at, 1)?[0])? as usize;
        let numbers = take(nums, at, n.checked_mul(3).ok_or_else(|| to_typescript("a face point cut short"))?)?;
        rings.push(numbers.chunks_exact(3).map(|p| [p[0], p[1], p[2]]).collect());
    }
    Ok(FaceCall { rings, material, back, layer, hidden: h[3] != 0.0 })
}

/// openskp's VffBuilder.toBytes over the blank template (`modelDat`, openskp's buildBlankVff) with the calls replayed, as the
/// TypeScript recorded them (vffRecord.ts): `ops` (1 colour material, 2 layer, 3 face), `names`, `nums` (a layer's hidden flag,
/// a face's numbers), and the blank template's default layer as [name, id, folder]. With no calls this is the blank drawing's
/// model.dat. Errs where openskp would throw or the stream is one the replay does not take (the TypeScript then writes the
/// drawing with openskp).
pub fn finish_blank(mut input: Value) -> Result<Value, String> {
    // the numbers come as byte views of 1 MB each, read where they lie and given back as the replay passes them
    let mut nums = take_parts(&mut input, "nums").unwrap_or_else(Parts::empty);
    let input = &input;
    let model = input.get("modelDat").as_bytes().ok_or_else(|| to_typescript("no blank model.dat"))?;
    let next_id = input.get("nextId").as_f64().ok_or_else(|| to_typescript("no next id"))?;
    if next_id.fract() != 0.0 || !(0.0..9007199254740992.0).contains(&next_id) {
        return Err(to_typescript("next id is not a whole number"));
    }
    let containers: Set<u16> = MODEL_CONTAINERS.iter().copied().collect();
    let document = parse_records(model, &containers).and_then(|t| t.into_iter().next()).ok_or_else(|| to_typescript("blank model.dat does not decode"))?;
    let root = root_children_of(&document)?;
    let mut editor = Editor::default();
    for c in &root {
        if is_pool_tag(c.tag) {
            if let Some(kids) = &c.children {
                editor.pools.insert(c.tag, encode_records(kids));
            }
        }
    }
    let existing_order = read_order(&root);
    let mut t = Template {
        document,
        next_id: next_id as u64,
        layers: Map::default(),
        layer_names: Map::default(),
        materials: Map::default(),
        material_names: Map::default(),
        folder_keys: Set::default(),
        editor,
        root,
        existing_order,
        open: None,
        def_bounds: Map::default(),
        texture_sizes: Map::default(),
    };

    // initFromBlankDocument: the default layer (its name, id and material folder) is taken as the template's
    let default_layer = input.get("defaultLayer");
    if let (Some(name), Some(id), Some(folder)) = (default_layer.at(0).as_str(), default_layer.at(1).as_f64(), default_layer.at(2).as_str()) {
        check_name(name)?;
        check_name(folder)?;
        t.layers.insert(name.to_string(), id as u64);
        t.layer_names.insert(lower(name), name.to_string());
        t.folder_keys.insert(lower(folder));
    }

    // the recorded calls, in order
    let ops = input.get("ops").nums().unwrap_or_default();
    if !ops.is_empty() {
        if default_layer.is_undefined() {
            return Err(to_typescript("calls without the default layer"));
        }
        let names = input.get("names").as_arr().ok_or_else(|| to_typescript("no names"))?;
        let (mut ni, mut mi) = (0usize, 0usize);
        for op in ops {
            nums.read_to(mi);
            if op == CALL_FACE || op == CALL_FACE_UV {
                let FaceCall { rings, material, back, layer, hidden } = face_call(&nums, &mut mi)?;
                // then each edge's flags, in the order the rings run (openskp's flag for an edge that is new)
                let count = whole(take(&nums, &mut mi, 1)?[0])? as usize;
                let mut list: Vec<u8> = Vec::with_capacity(count);
                for v in take(&nums, &mut mi, count)? {
                    let b = whole(v)?;
                    if b > 255 {
                        return Err(to_typescript("an edge flag out of range"));
                    }
                    list.push(b as u8);
                }
                if op == CALL_FACE_UV {
                    // the pins: (x, y, z, u, v) for each of the three
                    let raw = take(&nums, &mut mi, 15)?;
                    let pins: Vec<[f64; 5]> = raw.chunks(5).map(|c| [c[0], c[1], c[2], c[3], c[4]]).collect();
                    t.add_face(&rings, material, back, layer, hidden, &list, Some(&pins))?;
                } else {
                    t.add_face(&rings, material, back, layer, hidden, &list, None)?;
                }
                continue;
            }
            if op == CALL_GUIDE {
                // [layer, hidden, x, y, z]: openskp's addGuidePoint on the root editor
                let h = take(&nums, &mut mi, 5)?;
                let (layer, hidden) = (whole(h[0])?, flag(h[1])?);
                t.add_guide_point([h[2], h[3], h[4]], layer, hidden);
                continue;
            }
            if op == CALL_POLYLINE {
                // [closed, point count, the points' numbers]
                let h = take(&nums, &mut mi, 2)?;
                let closed = flag(h[0])?;
                let count = whole(h[1])? as usize;
                let pts: Vec<[f64; 3]> = take(&nums, &mut mi, 3 * count)?.chunks(3).map(|c| [c[0], c[1], c[2]]).collect();
                t.add_curve_edges(&pts, closed, None, 6)?;
                continue;
            }
            if op == CALL_CIRCLE {
                // [segments, centre (3), normal (3), radius]: openskp's closed curve of the circle (its face is a FACE call after it)
                let h = take(&nums, &mut mi, 8)?;
                let segments = whole(h[0])?;
                let (pts, frame) = circle_points([h[1], h[2], h[3]], [h[4], h[5], h[6]], h[7], segments)?;
                t.add_curve_edges(&pts, true, Some(frame), 6)?;
                continue;
            }
            if op == CALL_ARC {
                // [segments, start angle, end angle, centre (3), normal (3), radius]
                let h = take(&nums, &mut mi, 10)?;
                let segments = whole(h[0])?;
                let (pts, frame) = arc_points([h[3], h[4], h[5]], [h[6], h[7], h[8]], h[9], segments, h[1], h[2])?;
                t.add_curve_edges(&pts, false, Some(frame), 6)?;
                continue;
            }
            if op == CALL_END {
                // [timestamp, has own guid, (its guid), placed, (material, layer, hidden, matrix, the placement's guid)]
                let head = take(&nums, &mut mi, 2)?;
                let timestamp = u32::try_from(whole(head[0])?).map_err(|_| to_typescript("a timestamp past 32 bits"))?;
                let own_guid = if flag(head[1])? { Some(guid_of(&take(&nums, &mut mi, 16)?)?) } else { None };
                let placement = if flag(take(&nums, &mut mi, 1)?[0])? {
                    let p = take(&nums, &mut mi, 3)?;
                    let (material, layer, hidden) = (whole(p[0])?, whole(p[1])?, flag(p[2])?);
                    let m = matrix_of(&take(&nums, &mut mi, 13)?);
                    let g = guid_of(&take(&nums, &mut mi, 16)?)?;
                    Some((material, layer, hidden, m, g))
                } else {
                    None
                };
                t.end_definition(timestamp, own_guid, placement)?;
                continue;
            }
            let name = names.get(ni).and_then(|v| v.as_str()).ok_or_else(|| to_typescript("call without a name"))?;
            ni += 1;
            check_name(name)?;
            if op == CALL_MATERIAL {
                t.add_material(name)?;
            } else if op == CALL_TEXTURE {
                let h = take(&nums, &mut mi, 2)?;
                t.add_texture(name, h[0], h[1])?;
            } else if op == CALL_LAYER {
                let hidden = take(&nums, &mut mi, 1)?[0];
                t.add_layer(name, hidden != 0.0)?;
            } else if op == CALL_BEGIN {
                // [container id, kind (1 a group), always faces camera, shadows face sun, has guid, (guid)]
                let h = take(&nums, &mut mi, 5)?;
                let (id, kind) = (whole(h[0])?, whole(h[1])?);
                if kind > 1 {
                    return Err(to_typescript("a definition kind that is not 0 or 1"));
                }
                let (always, shadows) = (flag(h[2])?, flag(h[3])?);
                let guid = if flag(h[4])? { Some(guid_of(&take(&nums, &mut mi, 16)?)?) } else { None };
                t.begin_definition(id, name, kind as u8, always, shadows, guid)?;
            } else if op == CALL_INSTANCE || op == CALL_GROUP_INSTANCE {
                let h = take(&nums, &mut mi, 4)?;
                let (def, material, layer, hidden) = (whole(h[0])?, whole(h[1])?, whole(h[2])?, flag(h[3])?);
                let m = matrix_of(&take(&nums, &mut mi, 13)?);
                let g = guid_of(&take(&nums, &mut mi, 16)?)?;
                t.place(op == CALL_GROUP_INSTANCE, def, name, material, layer, hidden, m, g)?;
            } else {
                return Err(to_typescript("an op the replay does not take"));
            }
        }
        if ni != names.len() || mi != nums.doubles() {
            return Err(to_typescript("the call stream does not match its names and numbers"));
        }
        if t.open.is_some() {
            return Err(to_typescript("a definition left open"));
        }
    }
    finish_document(t)
}
