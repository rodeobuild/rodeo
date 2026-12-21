//! meshSimplify.ts in Rust: the mesh record's numbers for Simplify Mesh. The records glue (building the mesh's Rec
//! records, their guids, the face records and the directory of the UV map) stays in TypeScript.
//!
//!   1300 meshTriangleCount(children) -> number
//!   1301 readMesh(mesh, faces, tdmd) -> { status, points, starts, corners, entries, carried }
//!   1302 meshHead(points) -> { vertices, bounds }
//!   1303 mapValues(carried, vertices, from, old, perFaceAt) -> { normals, uvs, perFace }
//!
//! 1300: the TypeScript passes the mesh's children as { type, data } in their order. A child whose data is shorter than the
//! face corner count field is skipped, as the TypeScript does.
//!
//! 1301: `mesh` is the mesh record's data, `faces` the data of each face child in order, `tdmd` the TDMDeMeT dictionary's data
//! (or null). status 0 is a whole read: `points` the x, y, z of each vertex; the corners of face i are
//! corners[starts[i] .. starts[i + 1]] (0-based vertex numbers); `entries` four numbers per dictionary entry (key, type,
//! count, the offset of its first value in `tdmd`); `carried` the (u, v, normal x, y, z) of each vertex when there is a map.
//! status 1 is a mesh that can't be read whole, 2 a UV map that isn't as the simplifier knows it.
//!
//! 1302: `points` the x, y, z triples of a simplified mesh. `vertices` its 28-byte vertex records (the point, then the four
//! flag bytes) and `bounds` the lower corner's x, y, z then the upper's (Math.min and Math.max, as the TypeScript).
//!
//! 1303: `carried` (5 numbers per vertex, as 1301 gives), `vertices` its count, `from` the face each new triangle is cut from,
//! `old` the UV map's dictionary data and `perFaceAt` the offset of its per-face values (or -1). `normals` the unit normal of
//! each vertex (its length by Math.hypot, 1 when 0 or NaN), `uvs` each vertex's (u, v), `perFace` the two values of each new
//! face, those of its `from` face.

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

type R<T> = Result<T, String>;

const MESH_FACE: f64 = 41.0;
const FACE_COUNT: usize = 0xcc;
const FACE_CORNERS: usize = 0xce;
const MESH_COUNT: usize = 0xd0;
const MESH_VERTS: usize = 0xd4;
const MESH_VERT_SIZE: usize = 28;
const MESH_VERT_FLAGS: [u8; 4] = [0, 1, 0, 0];
const TDMD_COUNT: usize = 0x5a;
const TDMD_BASE: usize = 0x60;
const TD_I32: u32 = 8;
const TD_F64: u32 = 6;
const K_NORMAL: u32 = 1;
const K_UV: u32 = 2;
const K_FACE: u32 = 3;
const K_COUNTS: u32 = 6;

fn u16_at(b: &[u8], o: usize) -> Option<u16> {
    b.get(o..o + 2).map(|s| u16::from_le_bytes([s[0], s[1]]))
}

fn u32_at(b: &[u8], o: usize) -> Option<u32> {
    b.get(o..o + 4).map(|s| u32::from_le_bytes([s[0], s[1], s[2], s[3]]))
}

fn i32_at(b: &[u8], o: usize) -> Option<i32> {
    b.get(o..o + 4).map(|s| i32::from_le_bytes([s[0], s[1], s[2], s[3]]))
}

fn f64_at(b: &[u8], o: usize) -> Option<f64> {
    b.get(o..o + 8).map(|s| f64::from_le_bytes([s[0], s[1], s[2], s[3], s[4], s[5], s[6], s[7]]))
}

/// One value block of a TDMD dictionary: its key, type, count and the offset of its first value.
#[derive(Clone, Copy)]
struct Entry {
    key: u32,
    ty: u32,
    count: u32,
    at: u64,
}

/// The dictionary's entries, or None when they can't be read whole (as the TypeScript's entriesOf).
fn entries_of(d: &[u8]) -> Option<Vec<Entry>> {
    if d.len() < TDMD_BASE {
        return None;
    }
    let n = u16_at(d, TDMD_COUNT)? as usize;
    let mut out = Vec::with_capacity(n);
    for i in 0..n {
        let slot = TDMD_BASE + 6 * i;
        if slot + 6 > d.len() {
            return None;
        }
        let at = TDMD_BASE as u64 + u32_at(d, slot + 2)? as u64;
        if at + 6 > d.len() as u64 {
            return None;
        }
        let a = at as usize;
        let ty = u16_at(d, a)? as u32;
        let count = u32_at(d, a + 2)?;
        let size: u64 = match ty {
            TD_I32 => 4,
            TD_F64 => 8,
            1 => 1,
            _ => return None,
        };
        if at + 6 + size * count as u64 > d.len() as u64 {
            return None;
        }
        out.push(Entry { key: u16_at(d, slot)? as u32, ty, count, at: at + 6 });
    }
    Some(out)
}

/// The first entry with `key`.
fn get(entries: &[Entry], key: u32) -> Option<Entry> {
    entries.iter().copied().find(|e| e.key == key)
}

fn status(s: f64) -> Value {
    Value::obj().set("status", Value::Num(s)).into()
}

/// readMesh (1301): see the module's header.
fn read_mesh(d: &[u8], faces: &[&[u8]], tdmd: Option<&[u8]>) -> Value {
    if d.len() < MESH_VERTS {
        return status(1.0);
    }
    let n = match u32_at(d, MESH_COUNT) {
        Some(n) => n as u64,
        None => return status(1.0),
    };
    if MESH_VERTS as u64 + MESH_VERT_SIZE as u64 * n != d.len() as u64 {
        return status(1.0);
    }
    let n = n as usize;
    let mut points = Vec::with_capacity(3 * n);
    for v in 0..n {
        for k in 0..3 {
            points.push(f64_at(d, MESH_VERTS + MESH_VERT_SIZE * v + 8 * k).unwrap_or(0.0));
        }
    }
    let mut starts: Vec<u32> = Vec::with_capacity(faces.len() + 1);
    let mut corners: Vec<u32> = Vec::new();
    starts.push(0);
    for f in faces {
        let k = if f.len() >= FACE_CORNERS { u16_at(f, FACE_COUNT).unwrap_or(0) as usize } else { 0 };
        if FACE_CORNERS + 4 * k > f.len() {
            return status(1.0);
        }
        for i in 0..k {
            let v = u32_at(f, FACE_CORNERS + 4 * i).unwrap_or(0);
            // a vertex number of 0 is -1 in the TypeScript, which reads as unread
            if v == 0 || v as usize - 1 >= n {
                return status(1.0);
            }
            corners.push(v - 1);
        }
        starts.push(corners.len() as u32);
    }
    let mut entries: Vec<u32> = Vec::new();
    let mut carried: Vec<f64> = Vec::new();
    if let Some(t) = tdmd {
        let list = match entries_of(t) {
            Some(list) => list,
            None => return status(2.0),
        };
        let (normals, uvs, per_face, counts) = (get(&list, K_NORMAL), get(&list, K_UV), get(&list, K_FACE), get(&list, K_COUNTS));
        let (nr, uv) = match (normals, uvs) {
            (Some(nr), Some(uv))
                if nr.ty == TD_F64
                    && nr.count as u64 == 3 * n as u64
                    && uv.ty == TD_F64
                    && uv.count as u64 == 2 * n as u64
                    && per_face.map_or(true, |p| p.ty == TD_I32 && p.count as u64 == 2 * faces.len() as u64)
                    && counts.map_or(true, |c| c.ty == TD_F64 && c.count >= 1 && f64_at(t, c.at as usize) == Some(n as f64)) =>
            {
                (nr, uv)
            }
            _ => return status(2.0),
        };
        for v in 0..n {
            carried.push(f64_at(t, uv.at as usize + 16 * v).unwrap_or(0.0));
            carried.push(f64_at(t, uv.at as usize + 16 * v + 8).unwrap_or(0.0));
            for k in 0..3 {
                carried.push(f64_at(t, nr.at as usize + 24 * v + 8 * k).unwrap_or(0.0));
            }
        }
        for e in &list {
            entries.extend_from_slice(&[e.key, e.ty, e.count, e.at as u32]);
        }
    }
    Value::obj()
        .set("status", Value::Num(0.0))
        .set("points", Value::F64s(points))
        .set("starts", Value::U32s(starts))
        .set("corners", Value::U32s(corners))
        .set("entries", Value::U32s(entries))
        .set("carried", Value::F64s(carried))
        .into()
}

/// meshHead (1302): the vertex records of a point list and their bounds.
fn mesh_head(points: &[f64]) -> Value {
    let m = points.len() / 3;
    let mut vertices = vec![0u8; MESH_VERT_SIZE * m];
    let mut lo = [f64::INFINITY; 3];
    let mut hi = [f64::NEG_INFINITY; 3];
    for v in 0..m {
        let at = MESH_VERT_SIZE * v;
        for k in 0..3 {
            let x = points[3 * v + k];
            vertices[at + 8 * k..at + 8 * k + 8].copy_from_slice(&x.to_le_bytes());
            lo[k] = js::min(lo[k], x);
            hi[k] = js::max(hi[k], x);
        }
        vertices[at + 24..at + 28].copy_from_slice(&MESH_VERT_FLAGS);
    }
    Value::obj()
        .set("vertices", Value::Bytes(vertices))
        .set("bounds", Value::F64s(vec![lo[0], lo[1], lo[2], hi[0], hi[1], hi[2]]))
        .into()
}

/// mapValues (1303): the normals, (u, v) and per-face values of a rewritten UV map.
fn map_values(carried: &[f64], vertices: usize, from: &[f64], old: &[u8], per_face_at: Option<usize>) -> Value {
    let mut normals = Vec::with_capacity(3 * vertices);
    let mut uvs = Vec::with_capacity(2 * vertices);
    for v in 0..vertices {
        let (x, y, z) = (carried[5 * v + 2], carried[5 * v + 3], carried[5 * v + 4]);
        let len = js::hypot3(x, y, z);
        let len = if len == 0.0 || len.is_nan() { 1.0 } else { len };
        normals.push(x / len);
        normals.push(y / len);
        normals.push(z / len);
        uvs.push(carried[5 * v]);
        uvs.push(carried[5 * v + 1]);
    }
    let mut per_face: Vec<i32> = Vec::new();
    if let Some(at) = per_face_at {
        for &f in from {
            let f = f as usize;
            per_face.push(i32_at(old, at + 8 * f).unwrap_or(0));
            per_face.push(i32_at(old, at + 8 * f + 4).unwrap_or(0));
        }
    }
    Value::obj()
        .set("normals", Value::F64s(normals))
        .set("uvs", Value::F64s(uvs))
        .set("perFace", Value::I32s(per_face))
        .into()
}

/// meshTriangleCount(r): the sum over the mesh's face children of max(0, face count - 2).
fn triangle_count(children: &[Value]) -> R<f64> {
    let mut n = 0.0f64;
    for c in children {
        let ty = match c.get("type") {
            Value::Num(t) => *t,
            _ => return Err(to_typescript("a child type that is not a number")),
        };
        let data = match c.get("data") {
            Value::Bytes(b) => b.as_slice(),
            _ => return Err(to_typescript("a child data that is not bytes")),
        };
        if ty == MESH_FACE && data.len() >= FACE_CORNERS {
            let count = data[FACE_COUNT] as f64 + (data[FACE_COUNT + 1] as f64) * 256.0;
            n += (count - 2.0).max(0.0);
        }
    }
    Ok(n)
}

pub fn call(op: u32, input: &Value) -> R<Value> {
    match op {
        1300 => {
            let children = match input.at(0) {
                Value::Arr(items) => items.as_slice(),
                _ => return Err(to_typescript("children that are not a list")),
            };
            Ok(Value::Num(triangle_count(children)?))
        }
        1301 => {
            let d = match input.at(0).as_bytes() {
                Some(b) => b,
                None => return Err(to_typescript("a mesh that is not bytes")),
            };
            // the faces' records end to end (input 1), where each begins and ends in the bytes (input 2: n + 1 offsets)
            let all = match input.at(1).as_bytes() {
                Some(b) => b,
                None => return Err(to_typescript("faces that are not bytes")),
            };
            let offsets = input.at(2).nums().ok_or_else(|| to_typescript("face offsets that are not numbers"))?;
            let mut faces: Vec<&[u8]> = Vec::with_capacity(offsets.len().saturating_sub(1));
            for w in offsets.windows(2) {
                let (a, b) = (w[0] as usize, w[1] as usize);
                if a > b || b > all.len() {
                    return Err(to_typescript("face offsets past the bytes given"));
                }
                faces.push(&all[a..b]);
            }
            let tdmd = match input.at(3) {
                Value::Null => None,
                v => match v.as_bytes() {
                    Some(b) => Some(b),
                    None => return Err(to_typescript("a dictionary that is not bytes")),
                },
            };
            Ok(read_mesh(d, &faces, tdmd))
        }
        1302 => {
            let points = match input.at(0).nums() {
                Some(p) if p.len() % 3 == 0 => p,
                _ => return Err(to_typescript("points that are not whole x, y, z triples")),
            };
            Ok(mesh_head(&points))
        }
        1303 => {
            let carried = match input.at(0).nums() {
                Some(c) => c,
                None => return Err(to_typescript("carried values that are not numbers")),
            };
            let vertices = match input.at(1) {
                Value::Num(v) if *v >= 0.0 => *v as usize,
                _ => return Err(to_typescript("a vertex count that is not a number")),
            };
            let from = match input.at(2).nums() {
                Some(f) => f,
                None => return Err(to_typescript("faces that are not numbers")),
            };
            let old = match input.at(3).as_bytes() {
                Some(b) => b,
                None => return Err(to_typescript("a dictionary that is not bytes")),
            };
            let per_face_at = match input.at(4) {
                Value::Num(p) if *p >= 0.0 => Some(*p as usize),
                _ => None,
            };
            if carried.len() < 5 * vertices {
                return Err(to_typescript("carried values short of the vertices"));
            }
            Ok(map_values(&carried, vertices, &from, old, per_face_at))
        }
        _ => Err(format!("no operation {op}")),
    }
}
