//! The Alembic reader (../../src/read.ts) step for step: the Ogawa container, the property and object headers, the
//! transforms, the meshes, and the walk of the object tree. Its errors are the TypeScript's messages, and each
//! try/catch of read.ts is one `match` here, so a failure is caught where read.ts catches it and nowhere else.
//! JavaScript's numbers are f64 throughout (positions and counts past 2^32 are exact to 2^53, as in read.ts), and
//! its text is decoded as TextDecoder does (rodeo_format::js::decode_utf8).

use crate::flat::Faces;
use rodeo_subdiv::{sharp_runs, smooth_levels, subdivide, Mesh, SMOOTH_MAX_FACES};
use rodeo_format::js::{self, decode_utf8};
use rodeo_format::{Obj, Value};
use std::collections::HashMap;

type Mat = [f64; 16];

const IDENTITY: Mat = [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0];

/// read.ts's REVERSE_FACES
const REVERSE_FACES: bool = true;

const RUNS_PAST_END: &str = "Alembic data runs past the end of the file";
const BLOCK_PAST_END: &str = "Alembic data block runs past the end of the file";
const HEADER_PAST_BLOCK: &str = "Alembic header runs past its block";

const HDF5_MESSAGE: &str = "This Alembic file is in the HDF5 layout (Alembic 1.0 to 1.1). Rodeo reads only the Ogawa layout (Alembic 1.5 and later). \
Re-export it as Ogawa from the program that made it (any Alembic 1.5 or later exporter writes Ogawa; Blender's and Maya's do), \
then import that file.";

fn u16le(b: &[u8], p: usize) -> u16 {
    u16::from_le_bytes([b[p], b[p + 1]])
}

fn u32le(b: &[u8], p: usize) -> u32 {
    u32::from_le_bytes([b[p], b[p + 1], b[p + 2], b[p + 3]])
}

fn u64le_f64(b: &[u8], p: usize) -> f64 {
    u32le(b, p + 4) as f64 * 4294967296.0 + u32le(b, p) as f64
}

/// `new TextDecoder().decode(b)` (the byte order mark dropped).
fn text(b: &[u8]) -> String {
    decode_utf8(b)
}

/// `need` in read.ts: the block has `n` more bytes from `pos`, or the header runs past it.
fn need(len: usize, pos: usize, n: u64) -> Result<(), String> {
    if pos as u64 + n > len as u64 {
        Err(HEADER_PAST_BLOCK.into())
    } else {
        Ok(())
    }
}

// ---- the Ogawa container -----------------------------------------------------------------------

/// A file's bytes, read as read.ts's Ogawa class does: positions are f64 (exact integers, possibly past 2^32).
#[derive(Clone, Copy)]
struct Ogawa<'a> {
    bytes: &'a [u8],
}

impl<'a> Ogawa<'a> {
    fn size(&self) -> f64 {
        self.bytes.len() as f64
    }

    fn u32(&self, pos: f64) -> Result<u32, String> {
        if pos < 0.0 || pos + 4.0 > self.size() {
            return Err(RUNS_PAST_END.into());
        }
        Ok(u32le(self.bytes, pos as usize))
    }

    /// An unsigned 64-bit value: `u32(pos + 4) * 2^32 + u32(pos)`, as read.ts computes it.
    fn u64(&self, pos: f64) -> Result<f64, String> {
        let hi = self.u32(pos + 4.0)?;
        Ok(hi as f64 * 4294967296.0 + self.u32(pos)? as f64)
    }

    /// The number of children of the group at `pos`; 0 for the empty group or a count the file cannot hold.
    fn count(&self, pos: f64) -> Result<f64, String> {
        if pos == 0.0 {
            return Ok(0.0);
        }
        let n = self.u64(pos)?;
        if n == 0.0 || n > (self.size() - pos - 8.0) / 8.0 {
            return Ok(0.0);
        }
        Ok(n)
    }

    /// The group child `i` of `group` names (0 for the empty group), or None for a data block or a missing child.
    fn group_of(&self, group: f64, i: f64) -> Result<Option<f64>, String> {
        if i < 0.0 || i >= self.count(group)? {
            return Ok(None);
        }
        let hi = self.u32(group + 8.0 + 8.0 * i + 4.0)?;
        if hi & 0x8000_0000 != 0 {
            return Ok(None);
        }
        Ok(Some(hi as f64 * 4294967296.0 + self.u32(group + 8.0 + 8.0 * i)? as f64))
    }

    /// The bytes of the data block child `i` of `group` (empty for the empty data), or None for a group or a missing child.
    fn data_of(&self, group: f64, i: f64) -> Result<Option<&'a [u8]>, String> {
        if i < 0.0 || i >= self.count(group)? {
            return Ok(None);
        }
        let hi = self.u32(group + 8.0 + 8.0 * i + 4.0)?;
        if hi & 0x8000_0000 == 0 {
            return Ok(None);
        }
        let pos = (hi & 0x7fff_ffff) as f64 * 4294967296.0 + self.u32(group + 8.0 + 8.0 * i)? as f64;
        if pos == 0.0 {
            return Ok(Some(&[][..]));
        }
        let n = self.u64(pos)?;
        if pos + 8.0 + n > self.size() {
            return Err(BLOCK_PAST_END.into());
        }
        let start = (pos + 8.0) as usize;
        let end = start + n as usize;
        Ok(Some(&self.bytes[start..end]))
    }
}

/// `a[i]` of a typed array read.ts indexes with a number: the element for a whole index in range, else None
/// (JavaScript's undefined, which is NaN in arithmetic and fails every comparison here).
fn at_index(v: &[f64], i: f64) -> Option<f64> {
    if i >= 0.0 && i.fract() == 0.0 && i < v.len() as f64 {
        Some(v[i as usize])
    } else {
        None
    }
}

// ---- POD types and property headers --------------------------------------------------------------

const POD_BOOL: u32 = 0;
const POD_STRING: u32 = 12;
const POD_WSTRING: u32 = 13;

fn pod_size(pod: u32) -> usize {
    match pod {
        0 | 1 | 2 => 1,
        3 | 4 | 9 => 2,
        5 | 6 | 10 => 4,
        7 | 8 | 11 => 8,
        _ => 0,
    }
}

/// read.ts's halfToNumber: an IEEE half float, with Math.pow for the powers of two.
fn half_to_number(h: u16) -> f64 {
    let sign = if h & 0x8000 != 0 { -1.0 } else { 1.0 };
    let e = ((h >> 10) & 0x1f) as i32;
    let f = (h & 0x3ff) as f64;
    if e == 0 {
        return sign * js::pow(2.0, -14.0) * (f / 1024.0);
    }
    if e == 31 {
        return if f != 0.0 { f64::NAN } else { sign * f64::INFINITY };
    }
    sign * js::pow(2.0, (e - 15) as f64) * (1.0 + f / 1024.0)
}

/// read.ts's readNumbers: `count` numbers of POD type `pod` from the start of `b` (little-endian).
fn read_numbers(b: &[u8], pod: u32, count: f64) -> Vec<f64> {
    let size = pod_size(pod);
    let n = if size > 0 { js::min(count, (b.len() / size) as f64) } else { 0.0 };
    let n = n as usize;
    let mut out = Vec::with_capacity(n);
    for i in 0..n {
        let o = i * size;
        out.push(match pod {
            POD_BOOL => {
                if b[o] != 0 {
                    1.0
                } else {
                    0.0
                }
            }
            1 => b[o] as f64,
            2 => b[o] as i8 as f64,
            3 => u16le(b, o) as f64,
            4 => u16le(b, o) as i16 as f64,
            5 => u32le(b, o) as f64,
            6 => u32le(b, o) as i32 as f64,
            7 => u32le(b, o + 4) as f64 * 4294967296.0 + u32le(b, o) as f64,
            8 => u32le(b, o + 4) as i32 as f64 * 4294967296.0 + u32le(b, o) as f64,
            9 => half_to_number(u16le(b, o)),
            10 => f32::from_le_bytes([b[o], b[o + 1], b[o + 2], b[o + 3]]) as f64,
            11 => f64::from_le_bytes([b[o], b[o + 1], b[o + 2], b[o + 3], b[o + 4], b[o + 5], b[o + 6], b[o + 7]]),
            _ => 0.0,
        });
    }
    out
}

struct PropHeader {
    name: String,
    /// 0 compound, 1 scalar, 2 array
    ptype: u8,
    pod: u32,
    extent: u32,
    /// how many samples the property has
    next: u32,
    meta: String,
}

/// A compound property's group and its headers; the header at index i is child i of the group.
struct Compound {
    group: f64,
    headers: Vec<PropHeader>,
}

/// One property of a compound: its header and the group that holds its samples.
struct Prop<'c> {
    h: &'c PropHeader,
    group: f64,
}

/// The indexed metadata is a Vec with index 0 the empty string; a Map of `key=value` pairs is read for "schema" only.
struct Walk<'a> {
    o: Ogawa<'a>,
    meta: Vec<String>,
    parts: Vec<Value>,
    skipped: Counts,
    warnings: Vec<String>,
    objects: f64,
    schemas: Counts,
    animated: Vec<String>,
    /// the faces the file's smoothed SubDs may still have
    room: f64,
}

/// `hinted` in read.ts: an unsigned value of the hint's size (0 a byte, 1 a short, 2 a long).
fn hinted(b: &[u8], at: &mut usize, hint: u32) -> Result<u32, String> {
    let p = *at;
    match hint {
        0 => {
            need(b.len(), p, 1)?;
            *at += 1;
            Ok(b[p] as u32)
        }
        1 => {
            need(b.len(), p, 2)?;
            *at += 2;
            Ok(u16le(b, p) as u32)
        }
        2 => {
            need(b.len(), p, 4)?;
            *at += 4;
            Ok(u32le(b, p))
        }
        _ => Err("Alembic property header has a bad size hint".into()),
    }
}

/// The property headers of a compound group: its last child, read as ReadPropertyHeaders does.
fn prop_headers(w: &Walk, group: f64) -> Result<Vec<PropHeader>, String> {
    let n = w.o.count(group)?;
    if n == 0.0 {
        return Ok(Vec::new());
    }
    let data = match w.o.data_of(group, n - 1.0)? {
        Some(d) if !d.is_empty() => d,
        _ => return Ok(Vec::new()),
    };
    let mut out = Vec::new();
    let mut at = 0usize;
    while at < data.len() {
        need(data.len(), at, 4)?;
        let info = u32le(data, at);
        at += 4;
        let ptype_bits = info & 3;
        let hint = (info >> 2) & 3;
        if hint == 3 {
            return Err("Alembic property header has a bad size hint".into());
        }
        let mut h = PropHeader {
            name: String::new(),
            ptype: if ptype_bits == 0 {
                0
            } else if ptype_bits == 1 {
                1
            } else {
                2
            },
            pod: 0,
            extent: 0,
            next: 0,
            meta: String::new(),
        };
        if h.ptype != 0 {
            h.pod = (info & 0xf0) >> 4;
            if h.pod > 11 && h.pod != POD_STRING && h.pod != POD_WSTRING {
                return Err(format!("Alembic property has a bad POD type {}", h.pod));
            }
            h.extent = (info & 0xff000) >> 12;
            h.next = hinted(data, &mut at, hint)?;
            if info & 0x200 != 0 {
                hinted(data, &mut at, hint)?;
                hinted(data, &mut at, hint)?;
            }
            if info & 0x100 != 0 {
                hinted(data, &mut at, hint)?;
            }
        }
        let name_size = hinted(data, &mut at, hint)?;
        if name_size == 0 {
            return Err("Alembic property has no name".into());
        }
        need(data.len(), at, name_size as u64)?;
        let ns = name_size as usize;
        h.name = text(&data[at..at + ns]);
        at += ns;
        let meta_index = ((info >> 20) & 0xff) as usize;
        if meta_index == 0xff {
            let size = hinted(data, &mut at, hint)?;
            need(data.len(), at, size as u64)?;
            let sz = size as usize;
            h.meta = text(&data[at..at + sz]);
            at += sz;
        } else {
            h.meta = w.meta.get(meta_index).cloned().unwrap_or_default();
        }
        out.push(h);
    }
    Ok(out)
}

fn compound(w: &Walk, group: f64) -> Result<Compound, String> {
    Ok(Compound { group, headers: prop_headers(w, group)? })
}

/// The named property of a compound, with its group; None when missing.
fn prop<'c>(w: &Walk, c: &'c Compound, name: &str) -> Result<Option<Prop<'c>>, String> {
    let Some(i) = c.headers.iter().position(|h| h.name == name) else {
        return Ok(None);
    };
    match w.o.group_of(c.group, i as f64)? {
        None => Ok(None),
        Some(group) => Ok(Some(Prop { h: &c.headers[i], group })),
    }
}

/// A scalar property's first sample: its bytes, past the 16-byte key digest every sample starts with (SprImpl.cpp).
fn scalar_bytes<'a>(w: &Walk<'a>, p: &Prop) -> Result<Option<&'a [u8]>, String> {
    match w.o.data_of(p.group, 0.0)? {
        Some(data) if data.len() >= 16 => Ok(Some(&data[16..])),
        _ => Ok(None),
    }
}

/// An array property's first sample as numbers (`extent` to each point), or None for a text or unknown POD type.
/// Its dims (u64 per rank) give the number of points when they fit the payload, else the payload's size does.
fn array_values(w: &Walk, p: &Prop) -> Result<Option<Vec<f64>>, String> {
    if p.h.pod == POD_STRING || p.h.pod == POD_WSTRING {
        return Ok(None);
    }
    let data = match w.o.data_of(p.group, 0.0)? {
        Some(d) if d.len() >= 16 => d,
        _ => return Ok(Some(Vec::new())),
    };
    let payload = &data[16..];
    let ext = p.h.extent.max(1) as f64;
    let per = pod_size(p.h.pod) * p.h.extent.max(1) as usize;
    if per == 0 {
        return Ok(None);
    }
    let mut points = (payload.len() / per) as f64;
    if let Some(dims) = w.o.data_of(p.group, 1.0)? {
        if dims.len() >= 8 && dims.len() % 8 == 0 {
            let mut product = 1.0f64;
            for r in 0..dims.len() / 8 {
                product *= u64le_f64(dims, r * 8);
            }
            if product * per as f64 == payload.len() as f64 {
                points = product;
            }
        }
    }
    Ok(Some(read_numbers(payload, p.h.pod, points * ext)))
}

struct ObjHeader {
    name: String,
    meta: String,
}

/// The header names of an object group's children: its last child, less the 32-byte hashes.
fn object_headers(w: &Walk, group: f64) -> Result<Vec<ObjHeader>, String> {
    let n = w.o.count(group)?;
    if n == 0.0 {
        return Ok(Vec::new());
    }
    let data = match w.o.data_of(group, n - 1.0)? {
        Some(d) if d.len() > 32 => d,
        _ => return Ok(Vec::new()),
    };
    let body = &data[..data.len() - 32];
    let mut out = Vec::new();
    let mut pos = 0usize;
    while pos < body.len() {
        need(body.len(), pos, 4)?;
        let name_size = u32le(body, pos);
        pos += 4;
        need(body.len(), pos, name_size as u64 + 1)?;
        if name_size == 0 {
            return Err("Alembic object has no name".into());
        }
        let ns = name_size as usize;
        let name = text(&body[pos..pos + ns]);
        pos += ns;
        let index = body[pos];
        pos += 1;
        let meta = if index == 0xff {
            need(body.len(), pos, 4)?;
            let size = u32le(body, pos);
            pos += 4;
            need(body.len(), pos, size as u64)?;
            let sz = size as usize;
            let m = text(&body[pos..pos + sz]);
            pos += sz;
            m
        } else {
            if index as usize >= w.meta.len() {
                return Err("Alembic object names a metadata entry the file does not hold".into());
            }
            w.meta[index as usize].clone()
        };
        out.push(ObjHeader { name, meta });
    }
    Ok(out)
}

// ---- transforms --------------------------------------------------------------------------------

/// The channel count of each XformOperationType (XformOp.cpp).
fn channels_of(ty: u8) -> usize {
    match ty {
        0 | 1 => 3,
        2 => 4,
        3 => 16,
        4..=6 => 1,
        _ => 0,
    }
}

/// a * b, row-vector convention: p * a * b. Sums start from 0 as read.ts's do.
fn mul(a: &Mat, b: &Mat) -> Mat {
    let mut out = [0.0f64; 16];
    for i in 0..4 {
        for j in 0..4 {
            let mut s = 0.0f64;
            for k in 0..4 {
                s += a[i * 4 + k] * b[k * 4 + j];
            }
            out[i * 4 + j] = s;
        }
    }
    out
}

/// One operation's matrix from its channels, in Imath's row-vector convention (XformSample.cpp).
fn op_matrix(ty: u8, c: &[f64]) -> Mat {
    match ty {
        0 => [c[0], 0.0, 0.0, 0.0, 0.0, c[1], 0.0, 0.0, 0.0, 0.0, c[2], 0.0, 0.0, 0.0, 0.0, 1.0],
        1 => [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, c[0], c[1], c[2], 1.0],
        3 => {
            let mut m = [0.0f64; 16];
            m.copy_from_slice(&c[..16]);
            m
        }
        _ => {
            let (mut ax, mut ay, mut az, deg);
            if ty == 2 {
                ax = c[0];
                ay = c[1];
                az = c[2];
                deg = c[3];
                let len = js::hypot3(ax, ay, az);
                if len > 0.0 {
                    ax /= len;
                    ay /= len;
                    az /= len;
                }
            } else {
                ax = if ty == 4 { 1.0 } else { 0.0 };
                ay = if ty == 5 { 1.0 } else { 0.0 };
                az = if ty == 6 { 1.0 } else { 0.0 };
                deg = c[0];
            }
            let r = (deg * std::f64::consts::PI) / 180.0;
            let co = js::cos(r);
            let si = js::sin(r);
            let t = 1.0 - co;
            [
                t * ax * ax + co,
                t * ax * ay + si * az,
                t * ax * az - si * ay,
                0.0,
                t * ax * ay - si * az,
                t * ay * ay + co,
                t * ay * az + si * ax,
                0.0,
                t * ax * az + si * ay,
                t * ay * az - si * ax,
                t * az * az + co,
                0.0,
                0.0,
                0.0,
                0.0,
                1.0,
            ]
        }
    }
}

/// The transform an Xform object's ops and vals make: the ops in order, each consuming its channels.
fn local_matrix(w: &mut Walk, ops: &[u8], vals: &[f64], name: &str) -> Mat {
    let mut m = IDENTITY;
    let mut k = 0usize;
    for &code in ops {
        let ty = code >> 4;
        let n = channels_of(ty);
        if n == 0 || k + n > vals.len() {
            w.warnings.push(format!(
                "{name}: a transform operation is not one Rodeo reads (type {ty}), so the rest is left out"
            ));
            break;
        }
        m = mul(&op_matrix(ty, &vals[k..k + n]), &m);
        k += n;
    }
    m
}

/// A placed point: p * M.
fn place(m: &Mat, x: f64, y: f64, z: f64) -> [f64; 3] {
    [
        x * m[0] + y * m[4] + z * m[8] + m[12],
        x * m[1] + y * m[5] + z * m[9] + m[13],
        x * m[2] + y * m[6] + z * m[10] + m[14],
    ]
}

fn det3(m: &Mat) -> f64 {
    m[0] * (m[5] * m[10] - m[6] * m[9]) - m[1] * (m[4] * m[10] - m[6] * m[8]) + m[2] * (m[4] * m[9] - m[5] * m[8])
}

// ---- objects -----------------------------------------------------------------------------------

#[derive(Clone, Copy, PartialEq)]
enum Kind {
    Xform,
    PolyMesh,
    SubD,
    Skip,
    Null,
}

/// `^AbcGeom_<name>_v\d+$`
fn versioned(schema: &str, name: &str) -> bool {
    let prefix = format!("AbcGeom_{name}_v");
    match schema.strip_prefix(prefix.as_str()) {
        Some(rest) => !rest.is_empty() && rest.bytes().all(|b| b.is_ascii_digit()),
        None => false,
    }
}

fn kind_of(schema: &str) -> Kind {
    if schema.is_empty() {
        return Kind::Null;
    }
    if versioned(schema, "Xform") {
        Kind::Xform
    } else if versioned(schema, "PolyMesh") {
        Kind::PolyMesh
    } else if versioned(schema, "SubD") {
        Kind::SubD
    } else {
        Kind::Skip
    }
}

/// The singular kind a skipped schema is counted under.
fn skip_label(schema: &str) -> String {
    let label = if schema.contains("Points") {
        "point"
    } else if schema.contains("Curve_") || schema.contains("Curves_") {
        "curve"
    } else if schema.contains("NuPatch") {
        "NuPatch"
    } else if schema.contains("Camera") {
        "camera"
    } else if schema.contains("Light") {
        "light"
    } else if schema.contains("FaceSet") {
        "face set"
    } else if schema.contains("Material") {
        "material"
    } else {
        return schema.to_string();
    };
    label.to_string()
}

/// read.ts's parseMeta(s).get("schema"): the value of the last `schema=` pair ("" when there is none).
fn schema_of(meta: &str) -> &str {
    let mut found = "";
    for part in meta.split(';') {
        if let Some(eq) = part.find('=') {
            if eq > 0 && &part[..eq] == "schema" {
                found = &part[eq + 1..];
            }
        }
    }
    found
}

/// The transform an Xform object makes, from its sample 0: (its matrix, whether it inherits its parent's).
fn xform_of(w: &mut Walk, props: Option<&Compound>, name: &str) -> Result<(Mat, bool), String> {
    let x = match props {
        Some(p) => prop(w, p, ".xform")?,
        None => None,
    };
    let x = match x {
        Some(x) if x.h.ptype == 0 => x,
        _ => return Ok((IDENTITY, true)),
    };
    let xc = compound(w, x.group)?;
    let ops = prop(w, &xc, ".ops")?;
    let vals = prop(w, &xc, ".vals")?;
    let inh = prop(w, &xc, ".inherits")?;
    if let Some(o) = &ops {
        if o.h.next > 1 {
            w.animated.push(name.to_string());
        }
    }
    if let Some(v) = &vals {
        if v.h.next > 1 {
            w.animated.push(name.to_string());
        }
    }
    let op_bytes = match &ops {
        Some(o) if o.h.ptype == 1 => scalar_bytes(w, o)?,
        _ => None,
    };
    let op_bytes = match op_bytes {
        Some(b) if !b.is_empty() => b,
        _ => return Ok((IDENTITY, true)),
    };
    let mut val_nums: Vec<f64> = Vec::new();
    if let Some(v) = &vals {
        if v.h.ptype == 2 {
            if let Some(a) = array_values(w, v)? {
                val_nums = a;
            }
        } else if v.h.ptype == 1 {
            if let Some(raw) = scalar_bytes(w, v)? {
                let size = pod_size(v.h.pod).max(1) as f64;
                val_nums = read_numbers(raw, v.h.pod, raw.len() as f64 / size);
            }
        }
    }
    let ib = match &inh {
        Some(i) if i.h.ptype == 1 => scalar_bytes(w, i)?,
        _ => None,
    };
    let inherits = match ib {
        Some(b) if !b.is_empty() => b[0] != 0,
        _ => true,
    };
    Ok((local_matrix(w, op_bytes, &val_nums, name), inherits))
}

/// read.ts's smoothed: a SubD's cage subdivided, as new points, face indices and face counts, with the cage's faces
/// that were left out; None when the cage is to be drawn.
#[allow(clippy::type_complexity)]
fn smoothed(w: &mut Walk, geom: &Compound, placed: &[f64], np: usize, idx: &[f64], cnt: &[f64]) -> Result<Option<(Vec<f64>, usize, Vec<f64>, Vec<f64>, u64)>, String> {
    let list = |w: &Walk, name: &str| -> Result<Vec<f64>, String> {
        Ok(match prop(w, geom, name)? {
            Some(p) if p.h.ptype == 2 => array_values(w, &p)?.unwrap_or_default(),
            _ => Vec::new(),
        })
    };
    let mut faces: Vec<Vec<usize>> = Vec::new();
    let mut bad = 0u64;
    let mut o = 0.0f64;
    for &c in cnt {
        if c < 0.0 || o + c > idx.len() as f64 {
            bad += 1;
            break;
        }
        let mut ring: Vec<usize> = Vec::new();
        let mut k = 0.0f64;
        while k < c {
            if let Some(v) = at_index(idx, o + k).filter(|v| v.fract() == 0.0 && *v >= 0.0 && *v < np as f64) {
                ring.push(v as usize);
            }
            k += 1.0;
        }
        if c >= 3.0 && ring.len() as f64 == c {
            faces.push(ring);
        } else {
            bad += 1;
        }
        o += c;
    }
    let catmull = match prop(w, geom, ".scheme")? {
        Some(p) if p.h.ptype == 1 => scalar_bytes(w, &p)?.is_none_or(|b| b == b"catmull-clark" || b == b"catmull-clark\0"),
        _ => true,
    };
    let sides: usize = faces.iter().map(|f| f.len()).sum();
    let levels = if catmull { smooth_levels(sides as f64, 2.0, w.room) } else { 0.0 };
    if levels == 0.0 {
        if sides > 0 {
            w.skipped.inc("smooth mesh kept as its cage");
        }
        return Ok(None);
    }
    w.room -= sides as f64 * 4f64.powf(levels - 1.0);
    let boundary = match prop(w, geom, ".interpolateBoundary")? {
        Some(p) if p.h.ptype == 1 => scalar_bytes(w, &p)?.and_then(|b| b.first().copied()),
        _ => None,
    };
    let (creases, corners) = sharp_runs(
        &list(w, ".creaseIndices")?,
        &list(w, ".creaseLengths")?,
        &list(w, ".creaseSharpnesses")?,
        &list(w, ".cornerIndices")?,
        &list(w, ".cornerSharpnesses")?,
    );
    let mesh = Mesh {
        points: (0..np).map(|i| [placed[3 * i], placed[3 * i + 1], placed[3 * i + 2]]).collect(),
        faces,
        creases,
        corners,
        keep_corners: boundary != Some(2),
        uvs: None,
        from: Vec::new(),
    };
    let fine = subdivide(&mesh, levels);
    let out: Vec<f64> = fine.points.iter().flatten().copied().collect();
    let new_idx = fine.faces.iter().flatten().map(|&v| v as f64).collect();
    let new_cnt = fine.faces.iter().map(|f| f.len() as f64).collect();
    Ok(Some((out, fine.points.len(), new_idx, new_cnt, bad)))
}

/// A PolyMesh or SubD object, placed by `world` and fan-triangulated, as parts.
fn mesh_of(
    w: &mut Walk,
    props: Option<&Compound>,
    name: &str,
    world: Mat,
    top_name: &str,
    reverse: bool,
    subd: bool,
) -> Result<(), String> {
    let g = match props {
        Some(p) => prop(w, p, ".geom")?,
        None => None,
    };
    let g = match g {
        Some(g) if g.h.ptype == 0 => g,
        _ => {
            w.warnings.push(format!("{name}: no geometry (.geom) to read"));
            return Ok(());
        }
    };
    let geom = compound(w, g.group)?;
    let p_prop = prop(w, &geom, "P")?;
    let fi = prop(w, &geom, ".faceIndices")?;
    let fc = prop(w, &geom, ".faceCounts")?;
    let (p_prop, fi, fc) = match (p_prop, fi, fc) {
        (Some(p), Some(i), Some(c)) if p.h.ptype == 2 && p.h.extent == 3 => (p, i, c),
        _ => {
            w.warnings.push(format!("{name}: its points, face indices or face counts are missing"));
            return Ok(());
        }
    };
    if p_prop.h.next > 1 {
        w.animated.push(name.to_string());
    }
    let pts = array_values(w, &p_prop)?;
    let idx = array_values(w, &fi)?;
    let cnt = array_values(w, &fc)?;
    let (pts, mut idx, mut cnt) = match (pts, idx, cnt) {
        (Some(p), Some(i), Some(c)) => (p, i, c),
        _ => {
            w.warnings.push(format!("{name}: its geometry arrays are not readable"));
            return Ok(());
        }
    };
    let mut np = pts.len() / 3;
    let mut placed = vec![0.0f64; np * 3];
    for i in 0..np {
        let [x, y, z] = place(&world, pts[3 * i], pts[3 * i + 1], pts[3 * i + 2]);
        placed[3 * i] = x;
        placed[3 * i + 1] = y;
        placed[3 * i + 2] = z;
    }
    // A mirrored placement turns the faces inside out, so its order is flipped back.
    let flip = reverse != (det3(&world) < 0.0);
    let mut faces = Faces::new();
    let mut o = 0.0f64;
    let mut bad = 0u64;
    if subd {
        if let Some(fine) = smoothed(w, &geom, &placed, np, &idx, &cnt)? {
            (placed, np, idx, cnt, bad) = fine;
        }
    }
    let np_f = np as f64;
    for f in 0..cnt.len() {
        let c = cnt[f];
        if c < 0.0 || o + c > idx.len() as f64 {
            bad += 1;
            break;
        }
        if c < 3.0 {
            o += c;
            bad += 1;
            continue;
        }
        let mut ok = true;
        let mut k = 0.0f64;
        while k < c {
            match at_index(&idx, o + k) {
                Some(v) if v >= 0.0 && v < np_f => {}
                _ => {
                    ok = false;
                    break;
                }
            }
            k += 1.0;
        }
        if !ok {
            bad += 1;
            o += c;
            continue;
        }
        let a = at_index(&idx, o).map(|v| v * 3.0);
        let mut k = 1.0f64;
        while k + 1.0 < c {
            let b = at_index(&idx, o + k).map(|v| v * 3.0);
            let d = at_index(&idx, o + k + 1.0).map(|v| v * 3.0);
            let corners = if flip { [a, d, b] } else { [a, b, d] };
            push_face(&mut faces, &placed, corners);
            k += 1.0;
        }
        o += c;
    }
    if bad > 0 {
        w.warnings.push(format!(
            "{name}: {bad} face{} left out (too few corners or a bad index)",
            if bad == 1 { "" } else { "s" }
        ));
    }
    if faces.len() == 0 {
        w.warnings.push(format!("{name}: no faces at its first frame"));
        return Ok(());
    }
    let part = Obj::new()
        .set("name", name)
        .set("xyz", Value::F64s(faces.xyz))
        .set("starts", Value::U32s(faces.starts))
        .set("group", top_name);
    w.parts.push(Value::from(part));
    Ok(())
}

/// One triangle's nine values, `[placed[p], placed[p + 1], placed[p + 2]]` for each corner p, added to the part's flat faces.
/// Where p is not a whole index into `placed`, JavaScript has undefined there, which the flat form holds as NaN (flatFaces
/// gives the same number).
fn push_face(out: &mut Faces, placed: &[f64], corners: [Option<f64>; 3]) {
    let mut nums = [f64::NAN; 9];
    for (ci, p) in corners.into_iter().enumerate() {
        for j in 0..3 {
            if let Some(n) = p.and_then(|v| at_index(placed, v + j as f64)) {
                nums[ci * 3 + j] = n;
            }
        }
    }
    out.push(&nums);
}

/// The visibility an object's `visible` property gives at its first sample: 0 hidden, 1 shown, -1 (or none)
/// inherited from its parent (Visibility.cpp).
fn visible_at(w: &Walk, props: Option<&Compound>, inherited: bool) -> Result<bool, String> {
    let vis = match props {
        Some(p) => prop(w, p, "visible")?,
        None => None,
    };
    let vis = match vis {
        Some(v) if v.h.ptype == 1 => v,
        _ => return Ok(inherited),
    };
    let b = match scalar_bytes(w, &vis)? {
        Some(b) if !b.is_empty() => b,
        _ => return Ok(inherited),
    };
    let v = b[0] as i8;
    Ok(if v == 0 {
        false
    } else if v == 1 {
        true
    } else {
        inherited
    })
}

/// read.ts's `props` for an object's group: its compound of properties (child 0), or none.
fn props_of(w: &Walk, child: f64) -> Result<Option<Compound>, String> {
    match w.o.group_of(child, 0.0)? {
        None => Ok(None),
        Some(pg) => Ok(Some(compound(w, pg)?)),
    }
}

/// The part of `visit` read.ts guards with its try/catch: a warning names the object when it fails, and the walk goes on.
#[allow(clippy::too_many_arguments)]
fn act(
    w: &mut Walk,
    kind: Kind,
    props: Option<&Compound>,
    schema: &str,
    h: &ObjHeader,
    path: &str,
    parent_world: Mat,
    top_name: &str,
    reverse: bool,
    visible_now: bool,
    world: &mut Mat,
) -> Result<(), String> {
    match kind {
        Kind::Xform => {
            let (local, inherits) = xform_of(w, props, path)?;
            *world = if inherits { mul(&local, &parent_world) } else { local };
        }
        Kind::PolyMesh | Kind::SubD => {
            if !visible_now {
                w.skipped.inc("hidden mesh");
            } else {
                mesh_of(w, props, &h.name, parent_world, top_name, reverse, kind == Kind::SubD)?;
            }
        }
        Kind::Skip => {
            let label = skip_label(schema);
            w.skipped.inc(&label);
        }
        Kind::Null => {}
    }
    Ok(())
}

/// Walks the object tree below the object group `group`; each child i is group child i + 1 (OrData.cpp).
#[allow(clippy::too_many_arguments)]
fn visit(
    w: &mut Walk,
    group: f64,
    parent_path: &str,
    parent_world: Mat,
    top: Option<&str>,
    depth: u32,
    reverse: bool,
    shown: bool,
) -> Result<(), String> {
    if depth > 128 {
        w.warnings.push("the object tree is deeper than Rodeo reads, so the rest is left out".into());
        return Ok(());
    }
    let headers = object_headers(w, group)?;
    for (i, h) in headers.iter().enumerate() {
        let path = format!("{parent_path}/{}", h.name);
        let schema = schema_of(&h.meta);
        let kind = kind_of(schema);
        w.objects += 1.0;
        if !schema.is_empty() {
            w.schemas.inc(schema);
        }
        let Some(child) = w.o.group_of(group, i as f64 + 1.0)? else {
            w.warnings.push(format!("{path} is data, not an object, so it is left out"));
            continue;
        };
        let top_name = top.map(|t| t.to_string()).unwrap_or_else(|| h.name.clone());
        let props = match props_of(w, child) {
            Ok(p) => p,
            Err(e) => {
                w.warnings.push(format!("{path}: {e}"));
                None
            }
        };
        let mut world = parent_world;
        let visible_now = visible_at(w, props.as_ref(), shown)?;
        if let Err(e) = act(
            w,
            kind,
            props.as_ref(),
            schema,
            h,
            &path,
            parent_world,
            &top_name,
            reverse,
            visible_now,
            &mut world,
        ) {
            w.warnings.push(format!("{path}: {e}"));
        }
        visit(w, child, &path, world, Some(&top_name), depth + 1, reverse, visible_now)?;
    }
    Ok(())
}

// ---- counts: read.ts keeps them in records made with Object.create(null), so any key counts from 0 ----

/// A record of counts, in insertion order (an object's keys, as JavaScript keeps them).
#[derive(Default)]
struct Counts {
    items: Vec<(String, f64)>,
    index: HashMap<String, usize>,
}

impl Counts {
    /// `o[key] = (o[key] ?? 0) + 1`
    fn inc(&mut self, key: &str) {
        match self.index.get(key) {
            Some(&i) => self.items[i].1 += 1.0,
            None => {
                self.index.insert(key.to_string(), self.items.len());
                self.items.push((key.to_string(), 1.0));
            }
        }
    }

    fn to_value(&self) -> Value {
        Value::Obj(self.items.iter().map(|(k, n)| (k.clone().into(), Value::Num(*n))).collect())
    }
}

// ---- the archive -------------------------------------------------------------------------------

/// read.ts's readArchive: the file's parts and its facts, as `{ file, info }`.
fn read_archive(bytes: &[u8]) -> Result<(Value, Value), String> {
    if bytes.len() >= 8 && bytes[0] == 0x89 && bytes[1] == 0x48 && bytes[2] == 0x44 && bytes[3] == 0x46 {
        return Err(HDF5_MESSAGE.into());
    }
    if bytes.len() < 16 || &bytes[..5] != b"Ogawa" {
        return Err("Not an Alembic file: it has neither the Ogawa header nor the HDF5 one.".into());
    }
    if bytes[5] != 0xff {
        return Err("This Alembic file was not closed cleanly (its header is not frozen), so it is incomplete. Re-export it.".into());
    }
    let ogawa_version = ((bytes[6] as u32) << 8) | bytes[7] as u32;
    if ogawa_version != 1 {
        return Err(format!("This Ogawa file is version {ogawa_version}; Rodeo reads version 1."));
    }

    let o = Ogawa { bytes };
    let root = o.u64(8.0)?;
    let not_archive = "Not a valid Alembic archive: its root does not hold the six entries every Alembic file has.";
    if o.count(root)? < 6.0 {
        return Err(not_archive.into());
    }
    let file_version = int_at(&o, root, 0.0)?;
    let library_version = int_at(&o, root, 1.0)?;
    if o.data_of(root, 0.0)?.is_none()
        || o.data_of(root, 1.0)?.is_none()
        || o.group_of(root, 2.0)?.is_none()
        || o.data_of(root, 3.0)?.is_none()
        || o.data_of(root, 4.0)?.is_none()
        || o.data_of(root, 5.0)?.is_none()
    {
        return Err(not_archive.into());
    }
    if file_version != 0 {
        return Err(format!("Alembic file-format version {file_version} is not one Rodeo reads (0)."));
    }
    if library_version < 9999 {
        return Err(format!("Alembic library version {library_version} is not one Rodeo reads."));
    }

    // The indexed metadata: index 0 the empty string, then each entry (a byte of length, then its text).
    let idx_bytes = o.data_of(root, 5.0)?.unwrap_or(&[]);
    let mut meta: Vec<String> = vec![String::new()];
    let mut p = 0usize;
    while p < idx_bytes.len() {
        let n = idx_bytes[p] as usize;
        p += 1;
        if p + n > idx_bytes.len() {
            return Err("Alembic indexed metadata runs past its block".into());
        }
        meta.push(text(&idx_bytes[p..p + n]));
        p += n;
    }

    let archive_meta = text(o.data_of(root, 3.0)?.unwrap_or(&[]));
    let ts_bytes = o.data_of(root, 4.0)?.unwrap_or(&[]);
    let mut time_samplings = 0u64;
    let mut p = 0u64;
    while p + 16 <= ts_bytes.len() as u64 {
        let num = u32le(ts_bytes, p as usize + 12) as u64;
        p += 16 + 8 * num;
        time_samplings += 1;
    }

    let mut w = Walk {
        o,
        meta,
        parts: Vec::new(),
        skipped: Counts::default(),
        warnings: Vec::new(),
        objects: 0.0,
        schemas: Counts::default(),
        animated: Vec::new(),
        room: SMOOTH_MAX_FACES,
    };
    if let Some(top) = o.group_of(root, 2.0)? {
        visit(&mut w, top, "", IDENTITY, None, 0, REVERSE_FACES, true)?;
    }

    if !w.animated.is_empty() {
        let mut seen: std::collections::HashSet<&str> = std::collections::HashSet::new();
        let mut names: Vec<&str> = Vec::new();
        for n in &w.animated {
            if seen.insert(n.as_str()) {
                names.push(n.as_str());
            }
        }
        let shown = names.iter().take(8).copied().collect::<Vec<_>>().join(", ");
        let msg = format!(
            "{} animated object{} read at their first frame: {}{}",
            names.len(),
            if names.len() == 1 { "" } else { "s" },
            shown,
            if names.len() > 8 { ", ..." } else { "" }
        );
        w.warnings.push(msg);
    }
    let Walk { parts, skipped, warnings, objects, schemas, .. } = w;
    let mut file = Obj::new().set("parts", Value::Arr(parts)).set("skipped", skipped.to_value());
    if !warnings.is_empty() {
        file = file.set("warnings", warnings);
    }
    let info = Obj::new()
        .set("ogawaVersion", ogawa_version)
        .set("fileVersion", file_version)
        .set("libraryVersion", library_version)
        .set("archiveMeta", archive_meta)
        .set("timeSamplings", time_samplings as f64)
        .set("objects", objects)
        .set("schemas", schemas.to_value());
    Ok((Value::from(file), Value::from(info)))
}

/// read.ts's intAt: the int32 of a root entry of 4 bytes, else -1.
fn int_at(o: &Ogawa, root: f64, i: f64) -> Result<i32, String> {
    match o.data_of(root, i)? {
        Some(d) if d.len() == 4 => Ok(u32le(d, 0) as i32),
        _ => Ok(-1),
    }
}

/// Reads an Alembic archive into parts (`readAbc`): the MeshModel. Errors are read.ts's messages.
pub fn read_abc(bytes: &[u8], _name: &str) -> Result<Value, String> {
    Ok(read_archive(bytes)?.0)
}

/// The parts and the archive's own facts (`readAbcInfo`): `{ file, info }`.
pub fn read_abc_info(bytes: &[u8]) -> Result<Value, String> {
    let (file, info) = read_archive(bytes)?;
    Ok(Value::from(Obj::new().set("file", file).set("info", info)))
}
