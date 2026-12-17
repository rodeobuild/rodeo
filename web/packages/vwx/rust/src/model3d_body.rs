//! model3d.ts's 3D bodies in Rust, step for step (slice 9a): the 3D affine transforms (readXf, instanceXf, compose,
//! pluginXf, det3, rewind, apply), a body record's wire (readWire, pointsBox, sectionOf, edgesCovered), bodyGeometry's
//! core (the faces from the edges, the round bodies from their meridians, outward), meshGeometry, locus3dGeometry and
//! poly3dGeometry. The faces themselves are in model3d_faces.rs. bodyGeometry's owner tail (the Parasolid faces and their
//! queue, parasolid.ts) stays in the TypeScript: this module gives it the raw triangles and whether the edges are covered.
//!
//! Probe operations (the input is an array, its items the arguments in order; see call):
//!   600 instanceXf(d)            601 pluginXf(d)           602 compose(a, b)          603 det3(m)
//!   604 rewind(a, n)             605 apply(m, src, f32)    606 readXf(d, rows, offset)
//!   607 readWire(d)              608 bodyGeometry(d, owner) 609 pointsBox(d)           610 sectionOf(d, id)
//!   611 edgesCovered(w, tris)    612 planarFaces(w)        613 ruledFaces(w)          614 meridianFaces(w)
//!   615 facesInPlane(w, n, list) 616 interiorPoint(xy)     617 pointInRing(pt, xy)    618 translated(pts, a, b)
//!   619 meshGeometry(mesh, inherited, uvs, keepFaces, faceTextures, clamp)
//!   620 locus3dGeometry(d)       621 poly3dGeometry(d)
//!   622 bodyList(datas)          623 planarList(datas)     (timing: one call over every body)

// Fx-hashed: these maps are only looked up, never walked, so the hasher changes no answer (std's SipHash was a sixth of
// a first 3D build's time in read_wire and edges_covered)
use crate::fast_map::{FxHashMap as HashMap, FxHashSet as HashSet};

use rodeo_format::earcut::earcut;
use rodeo_format::js;
use rodeo_format::{Obj, Value};

use crate::dview::{f64 as rf64, i32 as ri32, u16 as ru16, u32 as ru32};
use crate::encode::{body_sections, instance_scale};
use crate::model3d_faces::{cell_hash, interior_point, meridian_faces, planar_faces, ruled_faces, side_key};

type R<T> = Result<T, String>;

/// Each body's (and the mesh's) vertex merge grid, mm.
pub const MERGE: f64 = 0.01;
/// BODY_WELD: the weld of outward().
pub const BODY_WELD: f64 = 0.01;
pub const SEC_POINTS: u16 = 0;
pub const SEC_CURVES: u16 = 13;
pub const SEC_LINES: u16 = 14;
pub const SEC_XT: u16 = 19;
pub const AUX: f64 = 76.0;
pub const MESH: f64 = 40.0;
pub const MESH_FACE: f64 = 41.0;
pub const LOCUS3D_REACH: f64 = 100.0;
const AUX_TAG: usize = 0x50;
const TDMD_KIND: usize = 0x56;
const TDMD_DIR: usize = 0x5a;
const TDMD_BASE: usize = 0x60;
const TD_I32: u16 = 8;
const TEXTURE_KEY: u16 = 3;
const OVERALL: f64 = 3.0;
const TEXTURE_BY_CLASS: f64 = -1.0;
const CLASS_TEXTURE: usize = 0x9e;
const INSTANCE_MATRIX: usize = 0x96;
const PLUGIN_MATRIX: usize = 0xf0;
const POLY3D_CLOSED: usize = 0x8d;
const POLY3D_COUNT: usize = 0xd0;
const POLY3D_VERTS: usize = 0xd2;
const MESH_COUNT: usize = 0xd0;
const MESH_VERTS: usize = 0xd4;
const MESH_VERT_SIZE: usize = 28;
const FACE_COUNT: usize = 0xcc;
const FACE_CORNERS: usize = 0xce;
const LOCUS3D_AT: usize = 0x66;
const LOCUS3D_LEN: usize = 0x7e;
const ATTR_FILL_BACK: usize = 0x58;
const ATTR_FILL_OPACITY: usize = 0x5e;
const ATTR_FILL_PATTERN: usize = 0x64;
const ATTR_END: usize = 0x68;

pub const IDENTITY: [f64; 12] = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0];

/// A body's wire: merged points (xyz), vertex index pairs, the curves and the straight edges' runs (3 points or more).
#[derive(Clone, Debug, Default)]
pub struct Wire {
    pub pts: Vec<f64>,
    pub edges: Vec<u32>,
    pub curves: Vec<Vec<u32>>,
    pub lines: Vec<Vec<u32>>,
}

/// bodyGeometry's core: the triangles and edge segments in the body's own frame, and the raw faces before outward().
pub struct Body {
    pub triangles: Vec<f64>,
    pub edges: Vec<f64>,
    pub round: bool,
    pub raw: Vec<f64>,
    /// whether every edge is a side of some raw triangle (only computed for an owner, and only for flat bodies)
    pub covered: Option<bool>,
}

fn section(secs: &[(u16, u64, u64)], id: u16) -> Option<(u64, u64)> {
    secs.iter().find(|s| s.0 == id).map(|s| (s.1, s.2))
}

/// readXf: the matrix rows at `rows` (9 f64) and the offset at `offset` (3 f64), or None when it is short or not finite.
pub fn read_xf(d: &[u8], rows: usize, offset: usize) -> R<Option<[f64; 12]>> {
    if offset as u64 + 24 > d.len() as u64 {
        return Ok(None);
    }
    let mut m = [0.0f64; 12];
    for (i, slot) in m.iter_mut().enumerate().take(9) {
        *slot = rf64(d, rows + 8 * i)?;
    }
    for i in 0..3 {
        m[9 + i] = rf64(d, offset + 8 * i)?;
    }
    Ok(if m.iter().all(|v| v.is_finite()) { Some(m) } else { None })
}

/// instanceXf: a symbol instance's matrix, its rows scaled by instanceScale.
pub fn instance_xf(d: &[u8]) -> R<Option<[f64; 12]>> {
    let Some(mut m) = read_xf(d, INSTANCE_MATRIX, INSTANCE_MATRIX + 72)? else {
        return Ok(None);
    };
    let k = instance_scale(d)?;
    for (row, &s) in k.iter().enumerate() {
        for i in 0..3 {
            m[3 * row + i] *= s;
        }
    }
    Ok(Some(m))
}

/// compose: a after b, p -> a(b(p)).
pub fn compose(a: &[f64; 12], b: &[f64; 12]) -> [f64; 12] {
    let mut m = [0.0f64; 12];
    for r in 0..4 {
        let x = b[3 * r];
        let y = b[3 * r + 1];
        let z = b[3 * r + 2];
        for k in 0..3 {
            m[3 * r + k] = x * a[k] + y * a[3 + k] + z * a[6 + k] + if r == 3 { a[9 + k] } else { 0.0 };
        }
    }
    m
}

/// det3: the determinant of m's 3 x 3 part.
pub fn det3(m: &[f64; 12]) -> f64 {
    m[0] * (m[4] * m[8] - m[5] * m[7]) - m[1] * (m[3] * m[8] - m[5] * m[6]) + m[2] * (m[3] * m[7] - m[4] * m[6])
}

/// pluginXf: a plug-in object's matrix (+0xf0), or the identity when it is flat or unreadable.
pub fn plugin_xf(d: &[u8]) -> R<[f64; 12]> {
    let Some(m) = read_xf(d, PLUGIN_MATRIX, PLUGIN_MATRIX + 72)? else {
        return Ok(IDENTITY);
    };
    if det3(&m).abs() > 1e-9 {
        Ok(m)
    } else {
        Ok(IDENTITY)
    }
}

/// rewind: each triangle's last two corners swapped (`n` numbers a corner). With n of 0 the TypeScript loops forever;
/// here nothing changes.
pub fn rewind<T: Copy>(a: &mut [T], n: usize) {
    if n == 0 {
        return;
    }
    let len = a.len();
    let mut t = 0usize;
    while t + 3 * n <= len {
        for k in 0..n {
            let v = a[t + n + k];
            a[t + n + k] = a[t + 2 * n + k];
            a[t + 2 * n + k] = v;
        }
        t += 3 * n;
    }
}

/// apply(m, src, out): src's points (x, y, z) carried through m into `out` (f64 or, as a Float32Array, f32). Out has
/// src's length here.
pub fn apply(m: &[f64; 12], src: &[f64]) -> Vec<f64> {
    let mut out = vec![0.0f64; src.len()];
    let mut i = 0usize;
    while i + 2 < src.len() {
        let (x, y, z) = (src[i], src[i + 1], src[i + 2]);
        out[i] = x * m[0] + y * m[3] + z * m[6] + m[9];
        out[i + 1] = x * m[1] + y * m[4] + z * m[7] + m[10];
        out[i + 2] = x * m[2] + y * m[5] + z * m[8] + m[11];
        i += 3;
    }
    out
}

/// readWire: a body's points merged on a MERGE grid, its edge pairs, and its curve and line runs. None when it has no
/// section of points, fewer than two points, or no edges.
pub fn read_wire(d: &[u8]) -> R<Option<Wire>> {
    let Some(secs) = body_sections(d)? else {
        return Ok(None);
    };
    let Some((p0, p1)) = section(&secs, SEC_POINTS) else {
        return Ok(None);
    };
    let span = p1 as i64 - p0 as i64;
    let n = span.div_euclid(24);
    if n < 2 {
        return Ok(None);
    }
    let n = n as usize;
    // merge coincident points: a point joins one already seen within half a grid step on every axis, looked for in its
    // cell and the cells beside the nearer side on each axis
    let mut cells: HashMap<i32, Vec<usize>> = HashMap::default();
    let mut pts: Vec<f64> = Vec::new();
    let mut remap: Vec<usize> = vec![0; n];
    let near = MERGE / 2.0;
    for (i, slot) in remap.iter_mut().enumerate() {
        let at = p0 as usize + 24 * i;
        let x = rf64(d, at)?;
        let y = rf64(d, at + 8)?;
        let z = rf64(d, at + 16)?;
        let (fx, fy, fz) = (x / MERGE, y / MERGE, z / MERGE);
        let (cx, cy, cz) = (fx.floor(), fy.floor(), fz.floor());
        let sx = if fx - cx < 0.5 { -1.0 } else { 1.0 };
        let sy = if fy - cy < 0.5 { -1.0 } else { 1.0 };
        let sz = if fz - cz < 0.5 { -1.0 } else { 1.0 };
        let mut k: Option<usize> = None;
        for c in 0..8 {
            if k.is_some() {
                break;
            }
            let key = cell_hash(
                cx + if c & 1 != 0 { sx } else { 0.0 },
                cy + if c & 2 != 0 { sy } else { 0.0 },
                cz + if c & 4 != 0 { sz } else { 0.0 },
            );
            if let Some(list) = cells.get(&key) {
                for &j in list {
                    if (pts[3 * j] - x).abs() <= near && (pts[3 * j + 1] - y).abs() <= near && (pts[3 * j + 2] - z).abs() <= near {
                        k = Some(j);
                        break;
                    }
                }
            }
        }
        let k = match k {
            Some(k) => k,
            None => {
                let k = pts.len() / 3;
                pts.extend_from_slice(&[x, y, z]);
                cells.entry(cell_hash(cx, cy, cz)).or_default().push(k);
                k
            }
        };
        *slot = k;
    }
    let mut seen: HashSet<(u32, u32)> = HashSet::default();
    let mut edges: Vec<u32> = Vec::new();
    let mut curves: Vec<Vec<u32>> = Vec::new();
    let mut lines: Vec<Vec<u32>> = Vec::new();
    for id in [SEC_CURVES, SEC_LINES] {
        let Some((start, end)) = section(&secs, id) else {
            continue;
        };
        let mut at = start;
        while at + 6 <= end {
            let count = ru16(d, at as usize)? as u64;
            let first = ru32(d, at as usize + 2)? as u64;
            at += 6;
            if count < 2 || first + count > n as u64 {
                continue;
            }
            let (count, first) = (count as usize, first as usize);
            let run: Vec<u32> = (0..count).map(|i| remap[first + i] as u32).collect();
            for i in 1..count {
                let (a, b) = (run[i - 1], run[i]);
                if a == b {
                    continue;
                }
                if seen.insert(side_key(a, b)) {
                    edges.push(a);
                    edges.push(b);
                }
            }
            if id == SEC_CURVES && count >= 3 {
                curves.push(run.clone());
            }
            if id == SEC_LINES && count >= 3 {
                lines.push(run);
            }
        }
    }
    if edges.is_empty() {
        return Ok(None);
    }
    Ok(Some(Wire { pts, edges, curves, lines }))
}

/// bodyGeometry's core, for a body record's bytes: its faces from its edges (or its meridians), turned outward, and its
/// edge segments. `owner` asks for the coverage the owner tail needs. None where the TypeScript gives null: where it
/// has no wire, and where it throws (its try block catches any read past the bytes).
pub fn body_geometry(d: &[u8], owner: bool) -> Option<Body> {
    body_core(d, owner).ok().flatten()
}

fn body_core(d: &[u8], owner: bool) -> R<Option<Body>> {
    let Some(w) = read_wire(d)? else {
        return Ok(None);
    };
    let mut tris: Vec<f64> = Vec::new();
    let round = meridian_faces(&w, &mut tris);
    if !round {
        planar_faces(&w, &mut tris);
        ruled_faces(&w, &mut tris);
    }
    let mut edges: Vec<f64> = Vec::with_capacity(w.edges.len() * 3);
    for &v in &w.edges {
        let v = v as usize;
        edges.push(w.pts[3 * v]);
        edges.push(w.pts[3 * v + 1]);
        edges.push(w.pts[3 * v + 2]);
    }
    // faces found from the edges carry no side, so they are turned to face outward
    let triangles = if round { tris.clone() } else { rodeo_csg::outward(&tris, BODY_WELD) };
    let covered = if owner && !round { Some(edges_covered(&w, &tris)) } else { None };
    Ok(Some(Body { triangles, edges, round, raw: tris, covered }))
}

/// sectionOf: the bytes of a body's section `id`, or None when it has none (or it is empty).
pub fn section_of(d: &[u8], id: u16) -> R<Option<Vec<u8>>> {
    let Some(secs) = body_sections(d)? else {
        return Ok(None);
    };
    match section(&secs, id) {
        // d.subarray(start, end): clamped to the bytes, so a section past the end is empty
        Some((s, e)) if e > s => Ok(Some(js::subarray(d, s as f64, e as f64).to_vec())),
        _ => Ok(None),
    }
}

/// The byte range of a body's section `id` within its record: where section_of's subarray sits (None when it has none).
pub fn section_range(d: &[u8], id: u16) -> R<Option<(usize, usize)>> {
    let Some(secs) = body_sections(d)? else {
        return Ok(None);
    };
    match section(&secs, id) {
        Some((s, e)) if e > s => {
            let sub = js::subarray(d, s as f64, e as f64);
            let start = sub.as_ptr() as usize - d.as_ptr() as usize;
            Ok(Some((start, start + sub.len())))
        }
        _ => Ok(None),
    }
}

/// pointsBox: the box of a body's section-0 points in its own frame, or None without any.
pub fn points_box(d: &[u8]) -> R<Option<([f64; 3], [f64; 3])>> {
    let Some(secs) = body_sections(d)? else {
        return Ok(None);
    };
    let Some((start, end)) = section(&secs, SEC_POINTS) else {
        return Ok(None);
    };
    let mut min = [f64::INFINITY; 3];
    let mut max = [f64::NEG_INFINITY; 3];
    let mut o = start;
    while o + 24 <= end {
        for k in 0..3 {
            let v = rf64(d, o as usize + 8 * k)?;
            min[k] = js::min(min[k], v);
            max[k] = js::max(max[k], v);
        }
        o += 24;
    }
    Ok(if min[0] <= max[0] { Some((min, max)) } else { None })
}

/// edgesCovered: whether every edge of the wire is a side of some triangle built from it (planarFaces and ruledFaces take
/// their corners from the wire's own points, so the corners key back to them).
pub fn edges_covered(w: &Wire, tris: &[f64]) -> bool {
    if tris.is_empty() {
        return false;
    }
    let pts = &w.pts;
    let nv = pts.len() / 3;
    // the TypeScript keeps the wire's points by their x (a Map keyed by number: NaN one key, -0 as 0) and takes the first
    // of them whose y and z are == the corner's. One map on all three does the same: x by its Map key, y and z by a key
    // under which == values are equal (-0 as 0); a point whose y or z is NaN is == to nothing, so it is left out, and a
    // corner whose y or z is NaN finds nothing. The first point with a key is kept, as the first found was.
    let eq_key = |y: f64| -> Option<u64> {
        if y.is_nan() {
            None
        } else if y == 0.0 {
            Some(0)
        } else {
            Some(y.to_bits())
        }
    };
    let key_of = |p: &[f64]| -> Option<(u64, u64, u64)> { Some((js::map_key(p[0]), eq_key(p[1])?, eq_key(p[2])?)) };
    let mut at: crate::fast_map::FmHashMap<(u64, u64, u64), usize> = Default::default();
    at.reserve(nv);
    for v in 0..nv {
        if let Some(k) = key_of(&pts[3 * v..3 * v + 3]) {
            at.entry(k).or_insert(v);
        }
    }
    let vertex_at = |i: usize| -> Option<usize> { at.get(&key_of(&tris[i..i + 3])?).copied() };
    let mut sides: HashSet<(u32, u32)> = HashSet::default();
    let mut i = 0usize;
    while i + 8 < tris.len() {
        let a = vertex_at(i);
        let b = vertex_at(i + 3);
        let c = vertex_at(i + 6);
        if let (Some(a), Some(b)) = (a, b) {
            sides.insert(side_key(a as u32, b as u32));
        }
        if let (Some(b), Some(c)) = (b, c) {
            sides.insert(side_key(b as u32, c as u32));
        }
        if let (Some(c), Some(a)) = (c, a) {
            sides.insert(side_key(c as u32, a as u32));
        }
        i += 9;
    }
    let mut e = 0usize;
    while e + 1 < w.edges.len() {
        if !sides.contains(&side_key(w.edges[e], w.edges[e + 1])) {
            return false;
        }
        e += 2;
    }
    true
}

/// tdmdInt(owner, kind, key): the i32 value of a TDMD aux record of `kind` (a 4CC) under `key`, among the owner's
/// children; None when there is none (or its value isn't an i32 with a value).
pub fn tdmd_int(children: &[(f64, &[u8])], kind: &[u8; 4], key: u16) -> R<Option<f64>> {
    for (ty, d) in children {
        if *ty != AUX || d.len() < AUX_TAG + 4 || &d[AUX_TAG..AUX_TAG + 4] != b"TDMD" || d.len() < TDMD_BASE {
            continue;
        }
        if &d[TDMD_KIND..TDMD_KIND + 4] != kind {
            continue;
        }
        let n = ru16(d, TDMD_DIR)? as usize;
        let mut i = 0usize;
        while i < n && TDMD_BASE + 6 * i + 6 <= d.len() {
            if ru16(d, TDMD_BASE + 6 * i)? == key {
                let at = TDMD_BASE + ru32(d, TDMD_BASE + 6 * i + 2)? as usize;
                if at + 10 > d.len() || ru16(d, at)? != TD_I32 || ru32(d, at + 2)? < 1 {
                    return Ok(None);
                }
                return Ok(Some(ri32(d, at + 6)? as f64));
            }
            i += 1;
        }
    }
    Ok(None)
}

/// A face (or mesh) child as meshGeometry reads it: its type, its bytes, its own children, and the bytes of its class
/// record (None where the document has no such class).
pub struct Child<'a> {
    pub ty: f64,
    pub data: &'a [u8],
    pub children: Vec<(f64, &'a [u8])>,
    pub class_data: Option<&'a [u8]>,
}

/// A mesh face's texture and the part it is textured as.
#[derive(Clone, Copy, Debug)]
pub struct FaceTexture {
    pub texture: f64,
    pub part: f64,
}

#[derive(Clone, Debug)]
pub struct MeshFace {
    pub corners: Vec<f64>,
    pub uvs: Option<Vec<f64>>,
}

/// One run of a mesh's faces drawn alike.
#[derive(Clone, Debug)]
pub struct MeshLook {
    /// the index among the mesh's children of the first face of this look
    pub owner: usize,
    pub triangles: Vec<f64>,
    pub uvs: Option<Vec<f64>>,
    pub clamp: Option<(bool, bool)>,
    pub faces: Option<Vec<MeshFace>>,
    pub texture: Option<f64>,
    pub texture_part: Option<f64>,
}

struct LookBuild {
    owner: usize,
    texture: f64,
    part: Option<f64>,
    tris: Vec<f64>,
    uvs: Vec<f64>,
    faces: Vec<MeshFace>,
}

/// The attributes meshGeometry keys a face's look by: readAttrs' fill pattern, back and opacity (0, 0 and 100 when the
/// face has no attributes).
fn attr_key(d: &[u8]) -> (f64, f64, f64) {
    if d.len() < ATTR_END {
        return (0.0, 0.0, 100.0);
    }
    let pattern = i16::from_le_bytes([d[ATTR_FILL_PATTERN], d[ATTR_FILL_PATTERN + 1]]) as f64;
    let back = u16::from_le_bytes([d[ATTR_FILL_BACK], d[ATTR_FILL_BACK + 1]]) as f64;
    (pattern, back, d[ATTR_FILL_OPACITY] as f64)
}

/// textureOf: the texture a face shows: its own, its class's when set "by class", else `inherited`.
fn texture_of(own: Option<f64>, class_data: Option<&[u8]>, inherited: f64) -> R<f64> {
    if let Some(o) = own {
        if o > 0.0 {
            return Ok(o);
        }
    }
    if own == Some(TEXTURE_BY_CLASS) {
        let t = match class_data {
            Some(cd) if cd.len() >= CLASS_TEXTURE + 4 => ri32(cd, CLASS_TEXTURE)? as f64,
            _ => 0.0,
        };
        if t > 0.0 {
            return Ok(t);
        }
    }
    Ok(inherited)
}

/// meshGeometry: a mesh's faces as triangles, one geometry per run of faces drawn alike (keyed by the first face of each
/// look); with `uvs` (u, v per vertex), each corner's texture coordinates too; with `keep_faces`, the faces themselves.
/// `face_textures` gives each face (by its position among all the mesh's faces) its texture part.
pub fn mesh_geometry(
    d: &[u8],
    children: &[Child],
    inherited: f64,
    uvs: Option<&[f64]>,
    keep_faces: bool,
    face_textures: Option<&[Option<FaceTexture>]>,
    clamp: Option<(bool, bool)>,
) -> R<Vec<MeshLook>> {
    if d.len() < MESH_VERTS {
        return Ok(Vec::new());
    }
    let n = ru32(d, MESH_COUNT)? as u64;
    if MESH_VERTS as u64 + MESH_VERT_SIZE as u64 * n > d.len() as u64 {
        return Ok(Vec::new());
    }
    let mapped = uvs.is_some_and(|u| u.len() as u64 == 2 * n);
    let mut looks: Vec<LookBuild> = Vec::new();
    let mut look_of: HashMap<(u64, u64, u64, u64, Option<u64>), usize> = HashMap::default();
    let mut face_no: i64 = -1;
    for (ci, f) in children.iter().enumerate() {
        if f.ty != MESH_FACE {
            continue;
        }
        face_no += 1;
        if f.data.len() < FACE_CORNERS {
            continue;
        }
        let k = ru16(f.data, FACE_COUNT)? as u64;
        if k < 3 || FACE_CORNERS as u64 + 4 * k > f.data.len() as u64 {
            continue;
        }
        let (fill_pattern, fill_back, fill_opacity) = attr_key(f.data);
        // a face with a texture of its own shows it; one without takes its texture part's
        let own = tdmd_int(&f.children, b"ttwr", TEXTURE_KEY)?;
        let given: Option<FaceTexture> = if own.is_none() || own == Some(0.0) {
            face_textures.and_then(|t| t.get(face_no as usize).copied().flatten())
        } else {
            None
        };
        let texture = match given {
            Some(g) => g.texture,
            None => texture_of(own, f.class_data, inherited)?,
        };
        let part = match given {
            Some(g) if g.part != OVERALL => Some(g.part),
            _ => None,
        };
        let key = (
            js::map_key(fill_pattern),
            js::map_key(fill_back),
            js::map_key(fill_opacity),
            js::map_key(texture),
            part.map(js::map_key),
        );
        let li = match look_of.get(&key) {
            Some(&li) => li,
            None => {
                let li = looks.len();
                look_of.insert(key, li);
                looks.push(LookBuild { owner: ci, texture, part, tris: Vec::new(), uvs: Vec::new(), faces: Vec::new() });
                li
            }
        };
        let corner = |i: u64| -> R<i64> {
            let v = ru32(f.data, FACE_CORNERS + 4 * i as usize)? as i64 - 1;
            Ok(if v >= 0 && (v as u64) < n { v } else { -1 })
        };
        let first = corner(0)?;
        if first < 0 {
            continue;
        }
        let uvs_all = uvs.unwrap_or(&[]);
        if keep_faces {
            let mut face = MeshFace { corners: Vec::new(), uvs: if mapped { Some(Vec::new()) } else { None } };
            for i in 0..k {
                let v = corner(i)?;
                if v < 0 {
                    continue;
                }
                let at = MESH_VERTS + MESH_VERT_SIZE * v as usize;
                face.corners.push(rf64(d, at)?);
                face.corners.push(rf64(d, at + 8)?);
                face.corners.push(rf64(d, at + 16)?);
                if let Some(fu) = face.uvs.as_mut() {
                    fu.push(uvs_all[2 * v as usize]);
                    fu.push(uvs_all[2 * v as usize + 1]);
                }
            }
            if face.corners.len() >= 9 {
                looks[li].faces.push(face);
            }
        }
        // faces are convex: a fan from the first corner
        let mut i = 1u64;
        while i + 1 < k {
            let b = corner(i)?;
            let c = corner(i + 1)?;
            i += 1;
            if b < 0 || c < 0 {
                continue;
            }
            for v in [first, b, c] {
                let at = MESH_VERTS + MESH_VERT_SIZE * v as usize;
                looks[li].tris.push(rf64(d, at)?);
                looks[li].tris.push(rf64(d, at + 8)?);
                looks[li].tris.push(rf64(d, at + 16)?);
                if mapped {
                    looks[li].uvs.push(uvs_all[2 * v as usize]);
                    looks[li].uvs.push(uvs_all[2 * v as usize + 1]);
                }
            }
        }
    }
    let mut out: Vec<MeshLook> = Vec::new();
    for l in looks {
        if l.tris.is_empty() {
            continue;
        }
        out.push(MeshLook {
            owner: l.owner,
            triangles: l.tris,
            uvs: if mapped { Some(l.uvs) } else { None },
            clamp: if mapped { clamp } else { None },
            faces: if keep_faces { Some(l.faces) } else { None },
            texture: if face_textures.is_some() { Some(l.texture) } else { None },
            texture_part: l.part,
        });
    }
    Ok(out)
}

/// locus3dGeometry: a 3D locus shows as a small cross, with no faces. None when it is short or not finite.
pub fn locus3d_geometry(d: &[u8]) -> R<Option<(Vec<f64>, Vec<f64>)>> {
    if d.len() < LOCUS3D_LEN {
        return Ok(None);
    }
    let (x, y, z) = (rf64(d, LOCUS3D_AT)?, rf64(d, LOCUS3D_AT + 8)?, rf64(d, LOCUS3D_AT + 16)?);
    if ![x, y, z].iter().all(|v| v.is_finite()) {
        return Ok(None);
    }
    let a = LOCUS3D_REACH;
    Ok(Some((
        Vec::new(),
        vec![x - a, y, z, x + a, y, z, x, y - a, z, x, y + a, z, x, y, z - a, x, y, z + a],
    )))
}

/// poly3dGeometry: a 3D polygon's edges, and for a closed one its triangles in the plane of its dominant axes.
pub fn poly3d_geometry(d: &[u8]) -> R<Option<(Vec<f64>, Vec<f64>)>> {
    if d.len() < POLY3D_VERTS {
        return Ok(None);
    }
    let n = ru16(d, POLY3D_COUNT)? as usize;
    if n < 2 || POLY3D_VERTS + 24 * n > d.len() {
        return Ok(None);
    }
    let mut v: Vec<f64> = Vec::with_capacity(3 * n);
    for i in 0..n {
        let at = POLY3D_VERTS + 24 * i;
        v.push(rf64(d, at)?);
        v.push(rf64(d, at + 8)?);
        v.push(rf64(d, at + 16)?);
    }
    let closed = d[POLY3D_CLOSED] != 0 && n >= 3;
    let mut edges: Vec<f64> = Vec::new();
    let count = if closed { n } else { n - 1 };
    for i in 0..count {
        let j = (i + 1) % n;
        edges.extend_from_slice(&[v[3 * i], v[3 * i + 1], v[3 * i + 2], v[3 * j], v[3 * j + 1], v[3 * j + 2]]);
    }
    let mut tris: Vec<f64> = Vec::new();
    if closed {
        // triangulate in the plane of the polygon's dominant axes
        let (mut nx, mut ny, mut nz) = (0.0f64, 0.0f64, 0.0f64);
        for i in 0..n {
            let j = (i + 1) % n;
            nx += (v[3 * i + 1] - v[3 * j + 1]) * (v[3 * i + 2] + v[3 * j + 2]);
            ny += (v[3 * i + 2] - v[3 * j + 2]) * (v[3 * i] + v[3 * j]);
            nz += (v[3 * i] - v[3 * j]) * (v[3 * i + 1] + v[3 * j + 1]);
        }
        let drop = if nx.abs() >= ny.abs() && nx.abs() >= nz.abs() {
            0
        } else if ny.abs() >= nz.abs() {
            1
        } else {
            2
        };
        let mut flat: Vec<f64> = Vec::with_capacity(2 * n);
        for i in 0..n {
            for k in 0..3 {
                if k != drop {
                    flat.push(v[3 * i + k]);
                }
            }
        }
        for k in earcut(&flat, &[], 2) {
            tris.extend_from_slice(&[v[3 * k], v[3 * k + 1], v[3 * k + 2]]);
        }
    }
    Ok(Some((tris, edges)))
}

// ---- probe operations ------------------------------------------------------------------------------------------------

fn bytes_arg(v: &Value) -> R<&[u8]> {
    v.as_bytes().ok_or_else(|| "argument is not bytes".to_string())
}

fn nums_arg(v: &Value) -> R<Vec<f64>> {
    v.nums().ok_or_else(|| "argument is not numbers".to_string())
}

fn u32s_arg(v: &Value) -> R<Vec<u32>> {
    match v {
        Value::U32s(a) => Ok(a.clone()),
        other => Ok(other.nums().ok_or_else(|| "not a list of indices".to_string())?.iter().map(|&x| x as u32).collect()),
    }
}

/// A single number argument (a number, a boolean or a one-number list, as JavaScript reads it).
fn num1(v: &Value) -> R<f64> {
    match v {
        Value::Num(n) => Ok(*n),
        other => Ok(nums_arg(other)?.first().copied().unwrap_or(f64::NAN)),
    }
}

fn m12(v: &Value) -> R<[f64; 12]> {
    let n = nums_arg(v)?;
    if n.len() != 12 {
        return Err("a matrix is 12 numbers".into());
    }
    let mut m = [0.0f64; 12];
    m.copy_from_slice(&n);
    Ok(m)
}

fn wire_in(v: &Value) -> R<Wire> {
    let pts = nums_arg(v.get("pts"))?;
    let edges = u32s_arg(v.get("edges"))?;
    let runs = |key: &str| -> R<Vec<Vec<u32>>> {
        match v.get(key) {
            Value::Arr(a) => a.iter().map(u32s_arg).collect(),
            _ => Err(format!("{key} is not a list")),
        }
    };
    Ok(Wire { pts, edges, curves: runs("curves")?, lines: runs("lines")? })
}

fn wire_out(w: &Wire) -> Value {
    Obj::new()
        .set("pts", Value::F64s(w.pts.clone()))
        .set("edges", Value::U32s(w.edges.clone()))
        .set("curves", Value::Arr(w.curves.iter().map(|r| Value::U32s(r.clone())).collect()))
        .set("lines", Value::Arr(w.lines.iter().map(|r| Value::U32s(r.clone())).collect()))
        .into()
}

fn opt_f64s(v: Option<Vec<f64>>) -> Value {
    match v {
        Some(x) => Value::F64s(x),
        None => Value::Null,
    }
}

fn body_out(b: &Body) -> Value {
    let mut o = Obj::new()
        .set("triangles", Value::F64s(b.triangles.clone()))
        .set("edges", Value::F64s(b.edges.clone()))
        .set("round", b.round)
        .set("raw", Value::F64s(b.raw.clone()));
    if let Some(c) = b.covered {
        o = o.set("covered", c);
    }
    o.into()
}

fn face_texture_in(v: &Value) -> R<Option<FaceTexture>> {
    match v {
        Value::Undefined | Value::Null => Ok(None),
        t => Ok(Some(FaceTexture { texture: num1(t.get("texture"))?, part: num1(t.get("part"))? })),
    }
}

/// The module's probe operations (600 to 623), for the crate's dispatcher.
pub fn call(op: u32, input: &Value) -> R<Value> {
    let a = |i: usize| input.at(i);
    Ok(match op {
        600 => opt_f64s(instance_xf(bytes_arg(a(0))?)?.map(|m| m.to_vec())),
        601 => Value::F64s(plugin_xf(bytes_arg(a(0))?)?.to_vec()),
        602 => Value::F64s(compose(&m12(a(0))?, &m12(a(1))?).to_vec()),
        603 => Value::Num(det3(&m12(a(0))?)),
        604 => {
            let n = num1(a(1))? as usize;
            match a(0) {
                Value::F32s(v) => {
                    let mut v = v.clone();
                    rewind(&mut v, n);
                    Value::F32s(v)
                }
                other => {
                    let mut v = nums_arg(other)?;
                    rewind(&mut v, n);
                    Value::F64s(v)
                }
            }
        }
        605 => {
            let out = apply(&m12(a(0))?, &nums_arg(a(1))?);
            if matches!(a(2), Value::Bool(true)) {
                Value::F32s(out.iter().map(|&x| x as f32).collect())
            } else {
                Value::F64s(out)
            }
        }
        606 => opt_f64s(read_xf(bytes_arg(a(0))?, num1(a(1))? as usize, num1(a(2))? as usize)?.map(|m| m.to_vec())),
        607 => match read_wire(bytes_arg(a(0))?)? {
            Some(w) => wire_out(&w),
            None => Value::Null,
        },
        608 => {
            let owner = matches!(a(1), Value::Bool(true));
            match body_geometry(bytes_arg(a(0))?, owner) {
                Some(b) => body_out(&b),
                None => Value::Null,
            }
        }
        609 => match points_box(bytes_arg(a(0))?)? {
            Some((mn, mx)) => Obj::new().set("min", Value::Nums(mn.to_vec())).set("max", Value::Nums(mx.to_vec())).into(),
            None => Value::Null,
        },
        610 => match section_of(bytes_arg(a(0))?, num1(a(1))? as u16)? {
            Some(b) => Value::Bytes(b),
            None => Value::Null,
        },
        611 => {
            let w = wire_in(a(0))?;
            Value::Bool(edges_covered(&w, &nums_arg(a(1))?))
        }
        612 => {
            let w = wire_in(a(0))?;
            let mut out = Vec::new();
            planar_faces(&w, &mut out);
            Value::F64s(out)
        }
        613 => {
            let w = wire_in(a(0))?;
            let mut out = Vec::new();
            ruled_faces(&w, &mut out);
            Value::F64s(out)
        }
        614 => {
            let w = wire_in(a(0))?;
            let mut out = Vec::new();
            let ok = meridian_faces(&w, &mut out);
            Obj::new().set("ok", ok).set("out", Value::F64s(out)).into()
        }
        615 => {
            let w = wire_in(a(0))?;
            let n = nums_arg(a(1))?;
            let list: Vec<usize> = nums_arg(a(2))?.iter().map(|&x| x as usize).collect();
            let mut out = Vec::new();
            crate::model3d_faces::faces_in_plane(&w, [n[0], n[1], n[2]], &list, &mut out);
            Value::F64s(out)
        }
        616 => {
            let (x, y) = interior_point(&nums_arg(a(0))?);
            Value::Nums(vec![x, y])
        }
        617 => {
            let p = nums_arg(a(0))?;
            Value::Bool(crate::model3d_faces::point_in_ring((p[0], p[1]), &nums_arg(a(1))?))
        }
        618 => {
            let pts = nums_arg(a(0))?;
            Value::Bool(crate::model3d_faces::translated(&pts, &u32s_arg(a(1))?, &u32s_arg(a(2))?))
        }
        619 => {
            let mesh = a(0);
            let d = bytes_arg(mesh.get("data"))?;
            let mut kids: Vec<Child> = Vec::new();
            if let Value::Arr(cs) = mesh.get("children") {
                for c in cs {
                    let grand: Vec<(f64, &[u8])> = match c.get("children") {
                        Value::Arr(gs) => gs.iter().map(|g| Ok((num1(g.get("type"))?, bytes_arg(g.get("data"))?))).collect::<R<Vec<_>>>()?,
                        _ => Vec::new(),
                    };
                    kids.push(Child {
                        ty: num1(c.get("type"))?,
                        data: bytes_arg(c.get("data"))?,
                        children: grand,
                        class_data: c.get("classData").as_bytes(),
                    });
                }
            }
            let inherited = num1(a(1))?;
            let uvs = match a(2) {
                Value::Undefined | Value::Null => None,
                v => Some(nums_arg(v)?),
            };
            let keep = matches!(a(3), Value::Bool(true));
            let textures: Option<Vec<Option<FaceTexture>>> = match a(4) {
                Value::Arr(ts) => Some(ts.iter().map(face_texture_in).collect::<R<Vec<_>>>()?),
                _ => None,
            };
            let clamp = match a(5) {
                Value::Obj(_) => Some((matches!(a(5).get("u"), Value::Bool(true)), matches!(a(5).get("v"), Value::Bool(true)))),
                _ => None,
            };
            let looks = mesh_geometry(d, &kids, inherited, uvs.as_deref(), keep, textures.as_deref(), clamp)?;
            Value::Arr(
                looks
                    .iter()
                    .map(|l| {
                        let mut o = Obj::new().set("owner", l.owner as f64).set("triangles", Value::F64s(l.triangles.clone()));
                        if let Some(u) = &l.uvs {
                            o = o.set("uvs", Value::F64s(u.clone()));
                        }
                        if let Some((cu, cv)) = l.clamp {
                            o = o.set("textureClamp", Obj::new().set("u", cu).set("v", cv));
                        }
                        if let Some(fs) = &l.faces {
                            o = o.set(
                                "faces",
                                Value::Arr(
                                    fs.iter()
                                        .map(|f| {
                                            let mut fo = Obj::new().set("corners", Value::F64s(f.corners.clone()));
                                            if let Some(u) = &f.uvs {
                                                fo = fo.set("uvs", Value::F64s(u.clone()));
                                            }
                                            fo.into()
                                        })
                                        .collect(),
                                ),
                            );
                        }
                        if let Some(t) = l.texture {
                            o = o.set("texture", t);
                        }
                        if let Some(p) = l.texture_part {
                            o = o.set("texturePart", p);
                        }
                        o.into()
                    })
                    .collect(),
            )
        }
        620 => match locus3d_geometry(bytes_arg(a(0))?)? {
            Some((t, e)) => Obj::new().set("triangles", Value::F64s(t)).set("edges", Value::F64s(e)).into(),
            None => Value::Null,
        },
        621 => match poly3d_geometry(bytes_arg(a(0))?)? {
            Some((t, e)) => Obj::new().set("triangles", Value::F64s(t)).set("edges", Value::F64s(e)).into(),
            None => Value::Null,
        },
        622 => {
            let datas = match a(0) {
                Value::Arr(v) => v,
                _ => return Err("bodyList: not a list".into()),
            };
            let mut out = Vec::with_capacity(datas.len());
            for d in datas {
                out.push(match body_geometry(bytes_arg(d)?, false) {
                    Some(b) => body_out(&b),
                    None => Value::Null,
                });
            }
            Value::Arr(out)
        }
        623 => {
            let datas = match a(0) {
                Value::Arr(v) => v,
                _ => return Err("planarList: not a list".into()),
            };
            let mut out = Vec::with_capacity(datas.len());
            for d in datas {
                let bytes = bytes_arg(d)?;
                out.push(match read_wire(bytes)? {
                    Some(w) => {
                        let mut faces = Vec::new();
                        planar_faces(&w, &mut faces);
                        Value::F64s(faces)
                    }
                    None => Value::Null,
                });
            }
            Value::Arr(out)
        }
        _ => return Err(format!("no operation {op} in model3d_body")),
    })
}
