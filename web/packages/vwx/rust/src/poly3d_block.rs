//! vwx.wasm op 926: poly3dBlock, the 3D polygon records of one object's faces (edit.ts convertTo3DPolygons) in one call.
//!
//!   926 poly3dBlock(head, tris, starts, classes, likes, has) -> {bytes, ends, counts}
//!
//! head: the 3D polygon's head (0xd2 bytes, poly3dHead). tris: the triangles of every owner, 9 numbers a triangle, one
//! owner after another; starts: each owner's first number in tris, then the end (owners + 1 numbers); classes: each
//! owner's class index; likes: each owner's first 0x68 bytes (its attributes, read where has[k] is 1); has: 1 where the
//! owner's data is long enough for its attributes. Each owner's faces (faces3d's facesOf) become records as poly3dRecord
//! writes them, closed, in order: bytes is every record, ends the end of each record in it, counts the records each owner
//! gives. A coordinate that is not finite is handed over (facesOf does the same).
//!
//!   927 meshBlock(head, face, tris, starts, likes, has, cls, like, plane) -> {bytes, ends}
//!
//! The mesh records of one object's faces (edit.ts convertToMeshes and cut3DSection) in one call: head and face: the mesh
//! shell's; tris, starts, likes and has as in 926; cls and like: the mesh's class and the record it is drawn as; plane:
//! null, or [a.x, a.y, ux, uy, side], the section's plane the triangles are cut at. The mesh, then its faces (the caller
//! adds the term); edit_stand.rs mesh_of_triangles.

use std::borrow::Cow;

use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

use crate::dview::{set_f64, set_u16, set_u32, set_u64};
use crate::encode::write_bbox;
use crate::edit_stand::{mesh_of_triangles, Plane, TriangleParts};
use crate::faces3d::faces_of;
use crate::types::BBox;

type R<T> = Result<T, String>;

const POLY3D_CLOSED: usize = 0x8d;
const POLY3D_COUNT: usize = 0xd0;
const POLY3D_VERTS: usize = 0xd2;
const BY_CLASS: usize = 0x24;
const ATTR_END: usize = 0x68;

/// Math.min of two numbers: NaN wins, and of two zeros the negative one (the same sign rule as JavaScript).
fn js_min(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else if a == 0.0 && b == 0.0 {
        if a.is_sign_negative() { a } else { b }
    } else if b < a {
        b
    } else {
        a
    }
}

/// Math.max of two numbers, as js_min (of two zeros the positive one).
fn js_max(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else if a == 0.0 && b == 0.0 {
        if a.is_sign_negative() { b } else { a }
    } else if b > a {
        b
    } else {
        a
    }
}

fn bytes_of(v: &Value) -> R<&[u8]> {
    v.as_bytes().ok_or_else(|| to_typescript("an argument that is not bytes"))
}

fn f64s_of(v: &Value) -> R<Cow<'_, [f64]>> {
    match v {
        Value::F64s(n) => Ok(Cow::Borrowed(n.as_slice())),
        _ => v.nums().map(Cow::Owned).ok_or_else(|| to_typescript("numbers that are not numbers")),
    }
}

fn u32s_of(v: &Value) -> R<Cow<'_, [u32]>> {
    match v {
        Value::U32s(n) => Ok(Cow::Borrowed(n.as_slice())),
        _ => v
            .nums()
            .map(|n| Cow::Owned(n.iter().map(|x| *x as u32).collect()))
            .ok_or_else(|| to_typescript("starts that are not whole numbers")),
    }
}

/// poly3dRecord (edit.ts) for one face: `face` is its corners' x, y, z triples.
fn record(head: &[u8], face: &[f64], cls: u32, like: Option<&[u8]>) -> R<Vec<u8>> {
    let n = face.len() / 3;
    let len = POLY3D_VERTS + 24 * n;
    let mut d = vec![0u8; len];
    d[..POLY3D_VERTS].copy_from_slice(head);
    set_u64(&mut d, 0, len as u64)?;
    set_u64(&mut d, 0x10, 0)?;
    set_u16(&mut d, 0x1a, 0)?;
    set_u32(&mut d, 0x20, cls)?;
    if let Some(l) = like {
        d[BY_CLASS..BY_CLASS + 2].copy_from_slice(&l[BY_CLASS..BY_CLASS + 2]);
        d[0x50..ATTR_END].copy_from_slice(&l[0x50..ATTR_END]);
    }
    d[POLY3D_CLOSED] = 1;
    set_u16(&mut d, POLY3D_COUNT, n as u16)?;
    let mut lo = [f64::INFINITY; 3];
    let mut hi = [f64::NEG_INFINITY; 3];
    for i in 0..n {
        for k in 0..3 {
            let v = face[3 * i + k];
            set_f64(&mut d, POLY3D_VERTS + 24 * i + 8 * k, v)?;
            lo[k] = js_min(lo[k], v);
            hi[k] = js_max(hi[k], v);
        }
    }
    write_bbox(&mut d, BBox { x0: lo[0], y0: lo[1], x1: hi[0], y1: hi[1] }, 0x68)?;
    for (i, v) in [hi[0], hi[1], hi[2], lo[0], lo[1], lo[2]].into_iter().enumerate() {
        set_f64(&mut d, 0x9c + 8 * i, v)?;
    }
    Ok(d)
}

fn poly3d_block(input: &Value) -> R<Value> {
    let head = bytes_of(input.at(0))?;
    let tris = f64s_of(input.at(1))?;
    let starts = u32s_of(input.at(2))?;
    let classes = f64s_of(input.at(3))?;
    let likes = bytes_of(input.at(4))?;
    let has = bytes_of(input.at(5))?;
    let owners = classes.len();
    if head.len() != POLY3D_VERTS || starts.len() != owners + 1 || likes.len() != ATTR_END * owners || has.len() != owners {
        return Err(to_typescript("a block of another shape"));
    }
    let mut bytes: Vec<u8> = Vec::new();
    let mut ends: Vec<u32> = Vec::new();
    let mut counts: Vec<u32> = Vec::with_capacity(owners);
    for k in 0..owners {
        let (a, b) = (starts[k] as usize, starts[k + 1] as usize);
        if b < a || b > tris.len() {
            return Err(to_typescript("starts past the triangles"));
        }
        let faces = faces_of(&tris[a..b])?;
        let cls = classes[k];
        if !(cls >= 0.0 && cls <= u32::MAX as f64 && cls.fract() == 0.0) {
            return Err(to_typescript("a class index that is not a whole number"));
        }
        let like = if has[k] == 1 { Some(&likes[k * ATTR_END..(k + 1) * ATTR_END]) } else { None };
        for face in faces.iter() {
            bytes.extend_from_slice(&record(head, face, cls as u32, like)?);
            ends.push(bytes.len() as u32);
        }
        counts.push(faces.len() as u32);
    }
    Ok(Obj::new()
        .set("bytes", Value::Bytes(bytes))
        .set("ends", Value::U32s(ends))
        .set("counts", Value::U32s(counts))
        .into())
}

fn mesh_block(input: &Value) -> R<Value> {
    let tris = f64s_of(input.at(2))?;
    let starts = u32s_of(input.at(3))?;
    let parts = TriangleParts { tris: &tris, starts: &starts, likes: bytes_of(input.at(4))?, like_len: ATTR_END, has: bytes_of(input.at(5))? };
    let cls = input.at(6).as_f64().ok_or_else(|| to_typescript("a class that is not a number"))?;
    let plane = match input.at(8).nums() {
        Some(n) if n.len() == 5 => Some(Plane { a: (n[0], n[1]), ux: n[2], uy: n[3], side: n[4] }),
        _ => None,
    };
    mesh_of_triangles(bytes_of(input.at(0))?, bytes_of(input.at(1))?, cls, bytes_of(input.at(7))?, &parts, plane.as_ref())
}

pub fn call(op: u32, input: &Value) -> R<Value> {
    match op {
        926 => poly3d_block(input),
        927 => mesh_block(input),
        _ => Err(format!("no operation {op}")),
    }
}
