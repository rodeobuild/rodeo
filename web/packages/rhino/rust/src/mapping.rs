//! rhinoMapping.ts in Rust: the texture mapping table (readMappings) and the pure helpers the TypeScript calls per vertex
//! (isIdentity, isEvaluatedMapping, mappingCoords, placeMapping, faceNormal, sphereUv), as `pub` functions. The helpers
//! are not routed through the module (read.ts calls them per vertex); the check calls them through the probe operations.
//!
//! Index reads of a Float64 list past its end give NaN, as JavaScript's undefined arithmetic does (`at_or_nan`).

use crate::walk::{at_or_nan as g, guarded, nums, Chunk, Rd, Walk, R};
use rodeo_format::{js, Obj, Value};
use std::collections::HashMap;
use std::f64::consts::PI;

pub const MAPPING_SPHERE: f64 = 4.0;
pub const MAPPING_CYLINDER: f64 = 3.0;
pub const MAPPING_BOX: f64 = 5.0;
pub const MAPPING_PLANE: f64 = 2.0;
pub const MAPPING_OCS: f64 = 9.0;

const CLOSEST_POINT: f64 = 1.0;
const TEXTURE_MAPPING_TABLE: u32 = 0x10000025;
const TEXTURE_MAPPING_RECORD: u32 = 0x2000807a;
const OBJECT_TABLE: u32 = 0x10000013;
const OBJECT_RECORD: u32 = 0x20008070;
const OBJECT_ATTRIBUTES: u32 = 0x02008072;
const OPENNURBS_CLASS: u32 = 0x00027ffa;
const CLASS_UUID: u32 = 0x0002fffb;
const CLASS_DATA: u32 = 0x0002fffc;
/// ON_TextureMapping's class id, as the public records carry it
const TEXTURE_MAPPING_CLASS: &str = "32ec997a-c3bf-4ae5-ab19-fd572b8ad554";
const NIL_UUID: &str = "00000000-0000-0000-0000-000000000000";
/// ON_EPSILON and ON_SQRT_EPSILON (opennurbs_defines.h)
const ON_EPSILON: f64 = 2.220446049250313e-16;
const ON_SQRT_EPSILON: f64 = 1.490116119385e-8;
/// TEXTURE_SPACE::divided in the file (single is 0, and the default when the record has none)
const DIVIDED: f64 = 1.0;

/// The fields of a texture mapping record the evaluations read (a TextureMappingRecord's).
pub struct Rec {
    pub ty: f64,
    pub projection: f64,
    pub pxyz: Vec<f64>,
    pub uvw: Vec<f64>,
    /// textureSpace === DIVIDED
    pub divided: bool,
    /// capped === true
    pub capped: bool,
}

/// A mapping's (u, v, w) point and whether its u wraps round a closed loop.
#[derive(Clone, Copy)]
pub struct Coords {
    pub u: f64,
    pub v: f64,
    pub w: f64,
    pub wraps: bool,
}

/// A JavaScript value's record, as the TypeScript's TextureMappingRecord reads its fields.
pub fn rec_of(v: &Value) -> Rec {
    let num = |x: &Value| x.as_f64().unwrap_or(f64::NAN);
    Rec {
        ty: num(v.get("type")),
        projection: num(v.get("projection")),
        pxyz: nums(v.get("pxyz")),
        uvw: nums(v.get("uvw")),
        divided: matches!(v.get("textureSpace"), Value::Num(x) if *x == DIVIDED),
        capped: matches!(v.get("capped"), Value::Bool(true)),
    }
}

/// Map.set with a key: a key already there keeps its place and takes the new value.
fn map_set(entries: &mut Vec<(Value, Value)>, index: &mut HashMap<String, usize>, key: String, value: Value) {
    match index.get(&key) {
        Some(&i) => entries[i].1 = value,
        None => {
            index.insert(key.clone(), entries.len());
            entries.push((Value::Str(key), value));
        }
    }
}

/// The file's texture mappings (its table's records by id) and the mapping channels of its objects, as the TypeScript's
/// RhinoMappings, or null when the file isn't a Rhino file or its chunks don't read as expected.
pub fn read_mappings(b: &[u8]) -> Value {
    read(b).ok().flatten().unwrap_or(Value::Null)
}

fn read(b: &[u8]) -> R<Option<Value>> {
    if b.len() < 40 || &b[..24] != b"3D Geometry File Format " {
        return Ok(None);
    }
    let version = js::parse_int(js::trim(&js::latin1(&b[24..32])), 10);
    if !version.is_finite() {
        return Ok(None);
    }
    let w = Walk::new(b, version >= 50.0);
    let mut records: Vec<(Value, Value)> = Vec::new();
    let mut record_index: HashMap<String, usize> = HashMap::new();
    let mut channels: Vec<(Value, Value)> = Vec::new();
    let mut channel_index: HashMap<String, usize> = HashMap::new();
    for table in w.kids(32.0, w.len(), false) {
        let table = table?;
        if table.code == TEXTURE_MAPPING_TABLE {
            for rec in w.kids(table.start, table.body, false) {
                let rec = rec?;
                if rec.code != TEXTURE_MAPPING_RECORD {
                    continue;
                }
                if let Some((class, id, value)) = guarded(mapping_record(&w, rec)) {
                    if class == TEXTURE_MAPPING_CLASS {
                        map_set(&mut records, &mut record_index, id, value);
                    }
                }
            }
        } else if table.code == OBJECT_TABLE {
            for rec in w.kids(table.start, table.body, false) {
                let rec = rec?;
                if rec.code != OBJECT_RECORD {
                    continue;
                }
                let attrs = collect(w.kids(rec.start, rec.body, false))?.into_iter().find(|c| c.code == OBJECT_ATTRIBUTES);
                let Some(attrs) = attrs else {
                    continue;
                };
                if let Some((id, chans)) = guarded(object_channels(&w, attrs)) {
                    if !id.is_empty() && !chans.is_empty() {
                        map_set(&mut channels, &mut channel_index, id, Value::Arr(chans));
                    }
                }
            }
        }
    }
    Ok(Some(
        Obj::new()
            .set("records", Value::Map(records))
            .set("channels", Value::Map(channels))
            .into(),
    ))
}

fn collect(it: impl Iterator<Item = R<Chunk>>) -> R<Vec<Chunk>> {
    it.collect()
}

/// A chunk that moves the walk on: its end, which must be past the chunk's start (a negative length runs back, and a
/// count of such chunks would loop for minutes).
fn skip_chunk(w: &Walk, at: f64) -> R<f64> {
    let c = w.chunk(at, false)?;
    if c.end <= at {
        return Err("a chunk that does not advance".into());
    }
    Ok(c.end)
}

/// The ON_TextureMapping in a table record: its class (the record's first chunk), then its class data. Returns the
/// class id, the mapping's id and its record as a TextureMappingRecord.
fn mapping_record(w: &Walk, rec: Chunk) -> R<Option<(String, String, Value)>> {
    let cls = collect(w.kids(rec.start, rec.body, false))?.into_iter().find(|c| c.code == OPENNURBS_CLASS);
    let Some(cls) = cls else {
        return Ok(None);
    };
    let class_id = class_uuid(w, cls)?;
    let data = collect(w.kids(cls.start, cls.body, false))?.into_iter().find(|c| c.code == CLASS_DATA);
    let Some(data) = data else {
        return Ok(None);
    };
    // the class data is an anonymous chunk whose body starts with two ints (its major and minor version)
    let inner = w.chunk(data.start, false)?;
    let mut r = w.reader(inner.start, inner.body);
    let major = r.i32()?;
    let minor = r.i32()?;
    if major != 1 {
        return Ok(None);
    }
    let id = r.uuid()?;
    let ty = r.i32()?;
    let projection = r.i32()?;
    let pxyz = matrix(&mut r)?;
    let uvw = matrix(&mut r)?;
    let name = r.wide_text()?;
    // the mapping primitive: a nil class for planar, closest-point and wcs mappings, else the primitive's class
    let prim = w.chunk(r.at, false)?;
    let prim_class = class_uuid(w, prim)?;
    r.at = prim.end;
    let (texture_space, capped) = if minor >= 1 {
        let t = r.i32()?;
        let c = r.bool()?;
        (Value::Num(t as f64), Value::Bool(c))
    } else {
        (Value::Null, Value::Null)
    };
    let primitive = if prim_class == NIL_UUID {
        Value::Null
    } else {
        Value::Str(prim_class)
    };
    let record = Obj::new()
        .set("id", id.clone())
        .set("name", name)
        .set("type", ty)
        .set("projection", projection)
        .set("pxyz", Value::Nums(pxyz))
        .set("uvw", Value::Nums(uvw))
        .set("primitive", primitive)
        .set("textureSpace", texture_space)
        .set("capped", capped);
    Ok(Some((class_id, id, record.into())))
}

/// A TCODE_OPENNURBS_CLASS chunk's class id, read from its UUID child (the nil id for a null object).
fn class_uuid(w: &Walk, cls: Chunk) -> R<String> {
    let u = collect(w.kids(cls.start, cls.body, false))?.into_iter().find(|c| c.code == CLASS_UUID);
    match u {
        Some(u) => w.reader(u.start, u.body).uuid(),
        None => Ok(NIL_UUID.to_string()),
    }
}

/// A 4 × 4 transform: 16 doubles, row by row.
fn matrix(r: &mut Rd) -> R<Vec<f64>> {
    let mut out = Vec::with_capacity(16);
    for _ in 0..16 {
        out.push(r.f64()?);
    }
    Ok(out)
}

/// An object's id and its mapping channels, from its attributes: the version 2 layout (Rhino 5 and later) and its
/// version 1 layout (archives 2 to 4). None for a layout it does not read.
fn object_channels(w: &Walk, attrs: Chunk) -> R<Option<(String, Vec<Value>)>> {
    let mut r = w.reader(attrs.start, attrs.body);
    let version = r.u8()? as u32;
    let major = version >> 4;
    let minor = version & 15;
    let mut rendering: Option<f64> = None;
    let id = r.uuid()?;
    if major == 2 {
        r.i32()?; // layer index
        loop {
            let item = r.u8()?;
            if item == 0 {
                break;
            }
            if item == 1 || item == 2 {
                r.wide_text()?; // name, url
            } else if item == 3 || item == 4 {
                r.i32()?; // linetype and material indices
            } else if item == 5 {
                rendering = Some(r.at);
                break;
            } else {
                break;
            }
        }
    } else if major == 1 && minor >= 7 {
        // version 1 (archives 2 to 4): each minor version adds fields, and the rendering attributes come at minor 7
        r.i32()?; // layer index
        r.i32()?; // render material index
        r.i32()?; // colour
        r.at += 20.0; // an old line style (two shorts) and two doubles
        r.i32()?; // wire density
        r.at += 4.0; // mode, and the colour, linetype and material sources (one byte each)
        r.wide_text()?; // name
        r.wide_text()?; // url
        counted(&mut r, 4.0)?; // group indices (minor 1)
        r.at += 1.0; // visible (minor 2)
        counted(&mut r, 32.0)?; // display material refs (minor 3)
        r.at += 18.0; // decoration, plot colour source, plot colour, plot weight source and plot weight (minor 4)
        r.i32()?; // linetype index (minor 5)
        r.at += 1.0; // space (minor 6)
        counted(&mut r, 32.0)?; // display material refs (minor 6)
        rendering = Some(r.at);
    } else {
        return Ok(None);
    }
    match rendering {
        None => Ok(Some((id, Vec::new()))),
        Some(at) => Ok(Some((id, rendering_channels(w, at)?))),
    }
}

/// Skips a count-prefixed array of `size`-byte records.
fn counted(r: &mut Rd, size: f64) -> R<()> {
    let n = r.i32()?;
    r.at += size * n as f64;
    Ok(())
}

/// An ON_ObjectRenderingAttributes chunk's mapping channels, each ON_MappingRef's in order.
fn rendering_channels(w: &Walk, at: f64) -> R<Vec<Value>> {
    let c = w.chunk(at, false)?;
    let mut r = w.reader(c.start, c.body);
    let major = r.i32()?;
    let minor = r.i32()?;
    if major != 1 || minor < 1 {
        return Ok(Vec::new());
    }
    let mut out: Vec<Value> = Vec::new();
    let materials = r.i32()?;
    for _ in 0..materials {
        r.at = skip_chunk(w, r.at)?;
    }
    let mappings = r.i32()?;
    for _ in 0..mappings {
        let ref_at = r.at;
        let reference = w.chunk(ref_at, false)?;
        let mut q = w.reader(reference.start, reference.body);
        q.i32()?;
        q.i32()?; // the reference's version
        q.uuid()?; // its plug-in
        let count = q.i32()?;
        for _ in 0..count {
            let ch_at = q.at;
            let ch = w.chunk(ch_at, false)?;
            let mut cq = w.reader(ch.start, ch.body);
            let cmaj = cq.i32()?;
            let cmin = cq.i32()?;
            if cmaj != 1 {
                return Err("mapping channel version".into());
            }
            let channel = cq.i32()?;
            let mapping = cq.uuid()?;
            let xform = if cmin >= 1 { Value::Nums(matrix(&mut cq)?) } else { Value::Null };
            out.push(Obj::new().set("channel", channel).set("mapping", mapping).set("xform", xform).into());
            if ch.end <= ch_at {
                return Err("a chunk that does not advance".into());
            }
            q.at = ch.end;
        }
        if reference.end <= ref_at {
            return Err("a chunk that does not advance".into());
        }
        r.at = reference.end;
    }
    Ok(out)
}

/// Whether a mapping channel's transform is the identity (null counts as one), the case in every public file that has a mapping.
pub fn is_identity(xf: Option<&[f64]>) -> bool {
    let Some(xf) = xf else {
        return true;
    };
    for i in 0..16 {
        let target = if i % 5 == 0 { 1.0 } else { 0.0 };
        if (g(xf, i) - target).abs() > 1e-12 {
            return false;
        }
    }
    true
}

/// Whether this reader evaluates a mapping: a sphere, cylinder, box or planar mapping under the closest-point projection.
pub fn is_evaluated_mapping(rec: &Rec) -> bool {
    if rec.projection != CLOSEST_POINT {
        return false;
    }
    let t = rec.ty;
    t == MAPPING_SPHERE || t == MAPPING_CYLINDER || t == MAPPING_BOX || t == MAPPING_PLANE || t == MAPPING_OCS
}

/// ON_TextureMapping::Evaluate for the evaluated mappings: a point and its normal to the mapping's (u, v, w).
pub fn mapping_coords(rec: &Rec, p: &[f64], n: &[f64]) -> Option<Coords> {
    if !is_evaluated_mapping(rec) {
        return None;
    }
    Some(match rec.ty {
        t if t == MAPPING_SPHERE => sphere_coords(rec, p),
        t if t == MAPPING_CYLINDER => cylinder_coords(rec, p, n),
        t if t == MAPPING_BOX => box_coords(rec, p, n),
        _ => plane_coords(rec, p),
    })
}

/// A mapping's coordinates placed by its own uvw: the (u, v) of the texture.
pub fn place_mapping(rec: &Rec, c: Coords) -> [f64; 2] {
    let w = &rec.uvw;
    [
        g(w, 0) * c.u + g(w, 1) * c.v + g(w, 2) * c.w + g(w, 3),
        g(w, 4) * c.u + g(w, 5) * c.v + g(w, 6) * c.w + g(w, 7),
    ]
}

/// The normal of a face's corners, in the order they are stored (Newell's method). Not unit; zero for a face with no area.
pub fn face_normal(corners: &[Vec<f64>]) -> [f64; 3] {
    let mut nx = 0.0;
    let mut ny = 0.0;
    let mut nz = 0.0;
    let len = corners.len();
    for i in 0..len {
        let a = &corners[i];
        let b = &corners[(i + 1) % len];
        nx += (g(a, 1) - g(b, 1)) * (g(a, 2) + g(b, 2));
        ny += (g(a, 2) - g(b, 2)) * (g(a, 0) + g(b, 0));
        nz += (g(a, 0) - g(b, 0)) * (g(a, 1) + g(b, 1));
    }
    [nx, ny, nz]
}

/// m_Pxyz applied to a point: the point in the mapping's own frame.
fn to_frame(m: &[f64], p: &[f64]) -> [f64; 3] {
    [
        g(m, 0) * g(p, 0) + g(m, 1) * g(p, 1) + g(m, 2) * g(p, 2) + g(m, 3),
        g(m, 4) * g(p, 0) + g(m, 5) * g(p, 1) + g(m, 6) * g(p, 2) + g(m, 7),
        g(m, 8) * g(p, 0) + g(m, 9) * g(p, 1) + g(m, 10) * g(p, 2) + g(m, 11),
    ]
}

/// m_Nxyz applied to a vector, unitized: the inverse transpose of the frame's upper 3 × 3, over its determinant; where
/// that has no inverse, the frame's own matrix.
fn to_normal(m: &[f64], n: &[f64]) -> [f64; 3] {
    let a0 = g(m, 0);
    let a1 = g(m, 1);
    let a2 = g(m, 2);
    let a3 = g(m, 4);
    let a4 = g(m, 5);
    let a5 = g(m, 6);
    let a6 = g(m, 8);
    let a7 = g(m, 9);
    let a8 = g(m, 10);
    let det = a0 * (a4 * a8 - a5 * a7) + a1 * -(a3 * a8 - a5 * a6) + a2 * (a3 * a7 - a4 * a6);
    let dtol = ON_SQRT_EPSILON * ON_SQRT_EPSILON * ON_SQRT_EPSILON;
    let ok = det.abs() > dtol;
    // the cofactors, row by row (the inverse transpose is these over det)
    let c = [
        a4 * a8 - a5 * a7,
        -(a3 * a8 - a5 * a6),
        a3 * a7 - a4 * a6,
        -(a1 * a8 - a2 * a7),
        a0 * a8 - a2 * a6,
        -(a0 * a7 - a1 * a6),
        a1 * a5 - a2 * a4,
        -(a0 * a5 - a2 * a3),
        a0 * a4 - a1 * a3,
    ];
    let k: [f64; 9] = if ok {
        let mut out = [0.0; 9];
        for (i, x) in c.iter().enumerate() {
            out[i] = x / det;
        }
        out
    } else {
        [a0, a1, a2, a3, a4, a5, a6, a7, a8]
    };
    let n0 = g(n, 0);
    let n1 = g(n, 1);
    let n2 = g(n, 2);
    let x = k[0] * n0 + k[1] * n1 + k[2] * n2;
    let y = k[3] * n0 + k[4] * n1 + k[5] * n2;
    let z = k[6] * n0 + k[7] * n1 + k[8] * n2;
    let len = js::hypot3(x, y, z);
    if len > 0.0 {
        [x / len, y / len, z / len]
    } else {
        [0.0, 0.0, 0.0]
    }
}

/// Clamps to [0, 1] as the openNURBS evaluations do.
fn clamp01(x: f64) -> f64 {
    if x < 0.0 {
        0.0
    } else if x > 1.0 {
        1.0
    } else {
        x
    }
}

/// ON_TextureMapping::EvaluateSphereMapping: the point's longitude and latitude on the sphere and its radius as w.
fn sphere_coords(rec: &Rec, p: &[f64]) -> Coords {
    let [x, y, z] = to_frame(&rec.pxyz, p);
    let radius = js::hypot3(x, y, z);
    let longitude = if y != 0.0 || x != 0.0 { js::atan2(y, x) } else { 0.0 };
    let mut latitude = if z != 0.0 { js::atan2(z, js::hypot2(x, y)) } else { 0.0 };
    if latitude > PI {
        latitude -= 2.0 * PI;
    }
    let mut u = (0.5 * longitude) / PI;
    if u < -1e-12 {
        u += 1.0;
    } else if u < 0.0 {
        u = 0.0;
    } else if u > 1.0 {
        u = 1.0;
    }
    let v = js::min(1.0, js::max(0.0, latitude / PI + 0.5));
    Coords { u, v, w: radius, wraps: true }
}

/// ON_TextureMapping::EvaluatePlaneMapping: the frame's (x, y) on [-1, 1] mapped to [0, 1], and z kept as w.
fn plane_coords(rec: &Rec, p: &[f64]) -> Coords {
    let [x, y, z] = to_frame(&rec.pxyz, p);
    Coords { u: 0.5 * x + 0.5, v: 0.5 * y + 0.5, w: z, wraps: false }
}

/// ON_TextureMapping::EvaluateCylinderMapping, closest-point branch.
fn cylinder_coords(rec: &Rec, p: &[f64], n: &[f64]) -> Coords {
    let [x0, y0, z] = to_frame(&rec.pxyz, p);
    let r = js::hypot2(x0, y0);
    let capped = rec.capped;
    let divided = rec.divided;
    // the normal in the frame, for the one case that needs it
    let nt = to_normal(&rec.pxyz, n);
    let mut side = 0; // 2 bottom cap, 3 top cap, 1 the side
    if capped {
        if z.abs() > 1.0 + ON_SQRT_EPSILON {
            if z.abs() > r {
                side = if z < 0.0 { 2 } else { 3 };
            }
        } else if r <= 1.001 && nt[2].abs() > nt[0].abs() && nt[2].abs() > nt[1].abs() {
            side = if nt[2] < 0.0 { 2 } else { 3 };
        }
    }
    if side == 2 || side == 3 {
        // the bottom mirrors x, so the same picture shows on both caps (openNURBS' convention, as for a box)
        let mut x = if side == 2 { -x0 } else { x0 };
        let mut y = y0;
        if divided {
            if r >= 1.0 - ON_SQRT_EPSILON {
                x /= r + ON_SQRT_EPSILON;
                y /= r + ON_SQRT_EPSILON;
            }
        } else if r > 1.0 {
            x /= r;
            y /= r;
        }
        let mut u = clamp01(0.5 * x + 0.5);
        let v = clamp01(0.5 * y + 0.5);
        if divided {
            u = (2.0 + side as f64 + u) / 6.0;
        }
        return Coords { u, v, w: r, wraps: false };
    }
    // the side: the longitude, which wraps, and the height, clamped only when capped
    let t = if y0 != 0.0 || x0 != 0.0 { js::atan2(y0, x0) } else { 0.0 };
    let mut u = (0.5 * t) / PI;
    if u < -ON_EPSILON {
        u += 1.0;
    } else if u < 0.0 {
        u = 0.0;
    } else if u > 1.0 {
        u = 1.0;
    }
    if divided {
        u = (u * 2.0) / 3.0;
    }
    let mut v = 0.5 * z + 0.5;
    if capped {
        v = clamp01(v);
    }
    Coords { u, v, w: r, wraps: true }
}

/// ON_TextureMapping::EvaluateBoxMapping, closest-point branch.
fn box_coords(rec: &Rec, p: &[f64], n: &[f64]) -> Coords {
    let [x, y, z] = to_frame(&rec.pxyz, p);
    let capped = rec.capped;
    let divided = rec.divided;
    let pos = [x, y, z];
    // side flag as openNURBS numbers it: 1 left (x = -1), 2 right (x = +1), 3 back (y = -1), 4 front (y = +1), 5 bottom, 6 top
    let mut axis = if x.abs() >= y.abs() { 0 } else { 1 };
    if capped && z.abs() > pos[axis].abs() {
        axis = 2;
    }
    let mut side = if pos[axis] < 0.0 { 2 * axis + 1 } else { 2 * axis + 2 };
    let nt = to_normal(&rec.pxyz, n);
    axis = if nt[0].abs() >= nt[1].abs() { 0 } else { 1 };
    if capped && nt[2].abs() > nt[axis].abs() {
        axis = 2;
    }
    if nt[axis] != 0.0 {
        side = if nt[axis] < 0.0 { 2 * axis + 1 } else { 2 * axis + 2 };
    }
    let (a, b, shift) = match side {
        1 => (-y, z, 3.0),
        2 => (y, z, 1.0),
        3 => (x, z, 0.0),
        4 => (-x, z, 2.0),
        5 => (-x, y, 4.0),
        _ => (x, y, 5.0),
    };
    let mut u = 0.5 * a + 0.5;
    let v = 0.5 * b + 0.5;
    if divided {
        u = (shift + u) / if capped { 6.0 } else { 4.0 };
    }
    Coords { u, v, w: 0.0, wraps: false }
}

/// ON_TextureMapping::EvaluateSphereMapping for a closest-point sphere mapping: a point's (u, v) on the sphere, then the
/// mapping's own placement applied to (u, v, radius). None for any other mapping.
/// The batch of mapped faces' (u, v) (read.ts's mappedUvs), operation 70: each job is [rec, uvw, corners, mirror], the
/// corners as the file gives them, before a mirror turns them over. The face's normal is taken from those corners (as
/// faceNormal does) and then the corners are turned over if `mirror`. The answer is each face's flat (u, v) list, in
/// the jobs' order.
pub fn mapped_uvs_value(jobs: &Value) -> Value {
    Value::Arr(
        jobs.as_arr()
            .unwrap_or(&[])
            .iter()
            .map(|job| {
                let rec = rec_of(job.at(0));
                let uvw = nums(job.at(1));
                let before: Vec<Vec<f64>> = job.at(2).as_arr().unwrap_or(&[]).iter().map(nums).collect();
                let normal = face_normal(&before);
                let mut corners = before;
                if job.at(3).as_bool().unwrap_or(false) {
                    corners.reverse();
                }
                Value::Nums(mapped_uvs(&rec, &uvw, &corners, &normal))
            })
            .collect(),
    )
}

/// The batch of projected faces' (u, v) (read.ts's projectedUvs), operation 71: each job is [corners, box, uvw], and the
/// answer is each face's flat (u, v) list, in the jobs' order.
pub fn projected_uvs_value(jobs: &Value) -> Value {
    Value::Arr(
        jobs.as_arr()
            .unwrap_or(&[])
            .iter()
            .map(|job| {
                let corners: Vec<Vec<f64>> = job.at(0).as_arr().unwrap_or(&[]).iter().map(nums).collect();
                Value::Nums(projected_uvs(&corners, job.at(1).as_bool().unwrap_or(false), &nums(job.at(2))))
            })
            .collect(),
    )
}

/// One face's (u, v) as Rhino's WCS projections lay an image (read.ts's projectedUvs), step for step: the side of a
/// box the face faces (by its Newell normal) when `boxed`, else the model's own x and y.
pub fn projected_uvs(corners: &[Vec<f64>], boxed: bool, uvw: &[f64]) -> Vec<f64> {
    let n = face_normal(corners);
    let [nx, ny, nz] = n;
    let (ax, ay, az) = (nx.abs(), ny.abs(), nz.abs());
    // (across, up, depth) on the side faced, read from outside the box
    let side = |q: &[f64]| -> [f64; 3] {
        if !boxed {
            [g(q, 0), g(q, 1), g(q, 2)]
        } else if ax >= ay && ax >= az {
            [if nx > 0.0 { g(q, 1) } else { -g(q, 1) }, g(q, 2), g(q, 0)]
        } else if ay >= az {
            [if ny > 0.0 { -g(q, 0) } else { g(q, 0) }, g(q, 2), g(q, 1)]
        } else {
            [if nz > 0.0 { g(q, 0) } else { -g(q, 0) }, g(q, 1), g(q, 2)]
        }
    };
    let uv: Vec<[f64; 2]> = corners
        .iter()
        .map(|q| {
            let [a, b, c] = side(q);
            [g(uvw, 0) * a + g(uvw, 1) * b + g(uvw, 2) * c + g(uvw, 3), g(uvw, 4) * a + g(uvw, 5) * b + g(uvw, 6) * c + g(uvw, 7)]
        })
        .collect();
    let du = js_min(uv.iter().map(|x| x[0])).floor();
    let dv = js_min(uv.iter().map(|x| x[1])).floor();
    uv.iter().flat_map(|&[u, v]| [u - du, v - dv]).collect()
}

/// JavaScript's Math.min over a list: NaN if any is, -0 below +0.
fn js_min(xs: impl Iterator<Item = f64>) -> f64 {
    xs.fold(f64::INFINITY, |m, x| {
        if m.is_nan() || x.is_nan() {
            f64::NAN
        } else if m == 0.0 && x == 0.0 {
            if m.is_sign_negative() || x.is_sign_negative() {
                -0.0
            } else {
                0.0
            }
        } else if x < m {
            x
        } else {
            m
        }
    })
}

/// One face's (u, v) at its corners by a mapping, step for step as read.ts's mappedUvs.
fn mapped_uvs(rec: &Rec, uvw: &[f64], corners: &[Vec<f64>], normal: &[f64]) -> Vec<f64> {
    let mut uv: Vec<[f64; 2]> = Vec::with_capacity(corners.len());
    let mut prev: Option<f64> = None;
    for q in corners {
        let c = mapping_coords(rec, q, normal).unwrap_or(Coords { u: 0.0, v: 0.0, w: 0.0, wraps: false });
        let mut u = c.u;
        if c.wraps {
            if let Some(pv) = prev {
                while u - pv > 0.5 {
                    u -= 1.0;
                }
                while u - pv < -0.5 {
                    u += 1.0;
                }
            }
            prev = Some(u);
        }
        uv.push(place_mapping(rec, Coords { u, ..c }));
    }
    let placed: Vec<[f64; 2]> = uv.iter().map(|&[u, v]| [uvw[0] * u + uvw[1] * v + uvw[3], uvw[4] * u + uvw[5] * v + uvw[7]]).collect();
    let du = js_min(placed.iter().map(|x| x[0])).floor();
    let dv = js_min(placed.iter().map(|x| x[1])).floor();
    placed.iter().flat_map(|&[u, v]| [u - du, v - dv]).collect()
}

pub fn sphere_uv(rec: &Rec, p: &[f64]) -> Option<[f64; 2]> {
    if rec.ty != MAPPING_SPHERE || rec.projection != CLOSEST_POINT {
        return None;
    }
    Some(place_mapping(rec, sphere_coords(rec, p)))
}
