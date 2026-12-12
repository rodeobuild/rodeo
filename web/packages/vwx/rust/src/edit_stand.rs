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
use crate::edit_records::set_next;
use crate::edit_solids::{face_normal, from_base64, read_tree, type_label};
use crate::encode::{children_move_with, movable, turnable, write_bbox};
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
const GENERIC_SOLID: u32 = 113;
const MESH_FACE: u32 = 41;

const FACE_COUNT: usize = 0xcc;
const FACE_CORNERS: usize = 0xce;
const FACE_UNBOXED: usize = 0x8d;
const MESH_COUNT: usize = 0xd0;
const MESH_VERTS: usize = 0xd4;
const MESH_VERT_SIZE: usize = 28;
const MESH_VERT_FLAGS: [u8; 4] = [0, 1, 0, 0];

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

// ---- readClipboard --------------------------------------------------------------------------------------------------

/// edit.ts's COPIED: MOVABLE, TURNABLE, LIGHT and VIEWPORT.
fn copied_set() -> Vec<u32> {
    let mut v = movable();
    v.extend(turnable());
    v.extend([LIGHT, VIEWPORT]);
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
        923 => read_clipboard(arg(0), arg(1)),
        924 => read_texture(arg(0)),
        _ => Err(format!("no operation {op}")),
    }
}
