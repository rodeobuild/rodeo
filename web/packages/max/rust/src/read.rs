//! ../src/read.ts in Rust: readMax (the scene's nodes placed by their stored transforms, its meshes, primitives, shapes and
//! colours, as the MeshFile the TypeScript returns), scanMax (what a scan of the streams finds) and maxRelease, step for
//! step, with the same refusals and messages. The result is a Value (see rodeo_format's value.rs); the TypeScript builds
//! the same object from it.

use std::collections::{HashMap, HashSet};

use rodeo_codecs::cfb::{is_compound_file, read_compound_file, Compound};
use rodeo_format::wasm::{is_to_typescript, to_typescript};
use rodeo_format::{js, Obj, Value};

use crate::chunks::{
    chunks_of, dv_u16, dv_u32, first_chunk, f32_le, key_of, read_chunks, u32_at, u32_le, units_of, unwrap_stream,
    utf16_units, Chunk,
};
use crate::controllers::{identity_mat, key_zero_ref, mul, object_offset, Mat, Reader};
use crate::flat::Faces;
use crate::primitives::{
    extrude_curves, lift_of, primitive_mesh, primitive_name, primitive_parameters, Curve, Tri, MODIFIER_SUPER,
};

/// The combined class ids this reader acts on (values from BlenderMax's docs/scene-data.md).
pub const NODE_CLASS: u64 = 1;
pub const NODE_SUPER: u32 = 1;
/// GEOMOBJECT_CLASS_ID: the superclass of geometric objects, primitives among them.
const GEOM_SUPER: u32 = 0x10;
const EDITABLE_MESH: u64 = 0xe44f10b3;
const EDITABLE_POLY: u64 = 0x192f60981bf8338d;
const POLY_MESH_OBJECT: u64 = 0x5d21369a;
const DERIVED_TYPE: u16 = 0x2032;
const DERIVED_WORLD_TYPE: u16 = 0x2033;
const STANDARD_CLASS: u64 = 2;
const STANDARD_SUPER: u32 = 0xc00;
/// The Physical material (3ds Max 2017 on), BlenderMax's PHYS_MTL.
const PHYSICAL_CLASS: u64 = 0xdeadc0013d6b1cec;
const LEGACY_PARAMBLOCK: u64 = 8;
const MAX_DEPTH: usize = 64;
/// millimetres per unit: inches, 3ds Max's default (the Config stream is not read)
const FRAME_MM: f64 = 25.4;

const SPLINE_COUNT: u16 = 0x2900;
const SPLINE_KNOTS: u16 = 0x290a;
const SPLINE_CLOSED: u16 = 0x290d;
/// 3ds Max 3 splits the knot record: 0x2908 (knot type, line type, aux; 12 bytes) and 0x290C (point, in, out; 36 bytes).
const SPLINE_KNOT_TYPES: u16 = 0x2908;
const SPLINE_KNOT_POINTS: u16 = 0x290c;
const KNOT_BYTES: usize = 52;
/// Points per curved span when a spline's Bezier segments are flattened.
const CURVE_STEPS: usize = 12;

/// The streams that hold chunk-framed scene data (the rest are summary or record tables).
const CHUNK_STREAMS: [&str; 8] = ["Scene", "ClassDirectory3", "ClassDirectory2", "ClassDirectory", "DllDirectory", "Config", "ClassData", "VideoPostQueue"];

/// One entry of the class table: the 64-bit class id, its superclass, and its name as the file gives it.
pub struct MaxClass {
    pub id: u64,
    pub super_id: u32,
    pub name: Vec<u16>,
}

/// The tallies a reader keeps, in the order they were first set (a JavaScript object's keys, or a Map's).
#[derive(Default, Clone)]
pub struct Tally(pub Vec<(String, u64)>);

impl Tally {
    /// `t[key] = (t[key] ?? 0) + n`
    pub fn bump(&mut self, key: String, n: u64) {
        match self.0.iter_mut().find(|e| e.0 == key) {
            Some(e) => e.1 += n,
            None => self.0.push((key, n)),
        }
    }

    /// `t[key] = n`
    pub fn set(&mut self, key: String, n: u64) {
        match self.0.iter_mut().find(|e| e.0 == key) {
            Some(e) => e.1 = n,
            None => self.0.push((key, n)),
        }
    }

    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    /// The tally as an object, its keys in order.
    pub fn value(&self) -> Value {
        Value::Obj(self.0.iter().map(|(k, v)| (k.clone().into(), Value::Num(*v as f64))).collect())
    }
}

/// The scene's root children (its objects by scene index) and the class table.
#[derive(Clone, Copy)]
pub struct Scene<'a> {
    pub kids: &'a [Chunk<'a>],
    pub classes: &'a [MaxClass],
}

impl<'a> Scene<'a> {
    /// The object at a scene index, or None past the scene's end (or for a negative index).
    pub fn kid(&self, i: i64) -> Option<&'a Chunk<'a>> {
        if i < 0 {
            None
        } else {
            let kids: &'a [Chunk<'a>] = self.kids;
            kids.get(i as usize)
        }
    }

    /// classOf: the class of the object at a scene index, from its chunk type.
    pub fn class_of(&self, i: i64) -> Option<&'a MaxClass> {
        let k = self.kid(i)?;
        let classes: &'a [MaxClass] = self.classes;
        classes.get(k.kind as usize)
    }

    pub fn class_id(&self, i: i64) -> Option<u64> {
        self.class_of(i).map(|c| c.id)
    }

    /// className: the class's name, or "unknown class", or "class 0x…" for an unnamed one (as UTF-16 units).
    pub fn class_name(&self, i: i64) -> Vec<u16> {
        match self.class_of(i) {
            None => units_of("unknown class"),
            Some(c) if c.name.is_empty() => units_of(&format!("class 0x{:x}", c.id)),
            Some(c) => c.name.clone(),
        }
    }
}

/// The class name of a scene object as a key or a message.
fn cname(scene: &Scene, i: i64) -> Result<String, String> {
    key_of(&scene.class_name(i))
}

/// readClassTable: the class table from ClassDirectory3, ClassDirectory2 or ClassDirectory.
pub fn read_class_table(chunks: &[Chunk]) -> Result<Vec<MaxClass>, String> {
    let mut out = Vec::new();
    for c in chunks_of(chunks, 0x2040) {
        let ids = match first_chunk(&c.children, 0x2060) {
            Some(i) if i.data.len() >= 16 => i,
            _ => return Err("a class in the scene's class table has no id record".into()),
        };
        let name = first_chunk(&c.children, 0x2042).map(|n| utf16_units(n.data)).unwrap_or_default();
        let mut idb = [0u8; 8];
        idb.copy_from_slice(&ids.data[4..12]);
        out.push(MaxClass { id: u64::from_le_bytes(idb), super_id: u32_le(ids.data, 12), name });
    }
    Ok(out)
}

/// chunkCensus: how many chunks of each type a list of chunks holds, in order of first sight.
pub fn chunk_census(chunks: &[Chunk], into: &mut Vec<(u16, u64)>) {
    for c in chunks {
        match into.iter_mut().find(|e| e.0 == c.kind) {
            Some(e) => e.1 += 1,
            None => into.push((c.kind, 1)),
        }
        chunk_census(&c.children, into);
    }
}

/// positionalRefs: a positional 0x2034 list of scene indices.
pub fn positional_refs(c: &Chunk) -> Vec<i64> {
    let mut out = Vec::new();
    if let Some(r) = first_chunk(&c.children, 0x2034) {
        let mut at = 0;
        while at + 4 <= r.data.len() {
            out.push(u32_le(r.data, at) as i64);
            at += 4;
        }
    }
    out
}

/// keyedRefs: a 0x2035 header, then (key, scene index) pairs; later pairs with the same key replace earlier ones.
fn keyed_refs(c: &Chunk) -> HashMap<i64, i64> {
    let mut out = HashMap::new();
    if let Some(r) = first_chunk(&c.children, 0x2035) {
        let mut at = 4;
        while at + 8 <= r.data.len() {
            out.insert(u32_le(r.data, at) as i64, u32_le(r.data, at + 4) as i64);
            at += 8;
        }
    }
    out
}

// --- geometry -------------------------------------------------------------------------------------------------------

/// Triangles of an Editable Mesh (its 0x0914 positions and 0x0912 faces), in object space.
fn editable_mesh(container: &Chunk, skipped: &mut Tally) -> Result<Vec<Tri>, String> {
    let (verts, faces) = match (first_chunk(&container.children, 0x0914), first_chunk(&container.children, 0x0912)) {
        (Some(v), Some(f)) => (v, f),
        _ => return Ok(Vec::new()),
    };
    let vd = verts.data;
    let nv = (u32_at(vd, 0)? as usize).min((vd.len() - 4) / 12);
    let vert = |i: usize| -> [f64; 3] {
        [f32_le(vd, 4 + i * 12) as f64, f32_le(vd, 8 + i * 12) as f64, f32_le(vd, 12 + i * 12) as f64]
    };
    let fd = faces.data;
    let nf = (u32_at(fd, 0)? as usize).min((fd.len() - 4) / 20);
    let mut out = Vec::new();
    for f in 0..nf {
        let at = 4 + f * 20;
        let a = u32_le(fd, at) as usize;
        let b = u32_le(fd, at + 4) as usize;
        let c = u32_le(fd, at + 8) as usize;
        if a >= nv || b >= nv || c >= nv {
            skipped.bump("face with a bad vertex index".into(), 1);
            continue;
        }
        let (pa, pb, pc) = (vert(a), vert(b), vert(c));
        out.push([pa[0], pa[1], pa[2], pb[0], pb[1], pb[2], pc[0], pc[1], pc[2]]);
    }
    Ok(out)
}

/// polyRecords: an Editable Poly's 0x011A records, a count and that many point indices, then a flags word; the flags
/// add their extra fields (0x01 two uint16s, 0x08 a uint16 material, 0x10 a uint32, 0x20 2 * (count - 3) uint32s). The
/// reads past the end throw as the DataView's do.
fn poly_records(data: &[u8]) -> Result<Vec<Vec<u64>>, String> {
    let len = data.len() as u64;
    let polygons = dv_u32(data, 0)? as u64;
    let mut out = Vec::new();
    let mut at: u64 = 4;
    let mut p = 0u64;
    while p < polygons && at + 4 <= len {
        let n = u32_le(data, at as usize) as u64;
        at += 4;
        if n < 3 || at + n * 4 + 2 > len {
            break;
        }
        let mut points = Vec::with_capacity(n as usize);
        for i in 0..n {
            points.push(u32_le(data, (at + i * 4) as usize) as u64);
        }
        at += n * 4;
        let flags = dv_u16(data, at)?;
        at += 2;
        if flags & 0x01 != 0 {
            at += 4;
        }
        if flags & 0x08 != 0 {
            dv_u16(data, at)?;
            at += 2;
        }
        if flags & 0x10 != 0 {
            at += 4;
        }
        if flags & 0x20 != 0 {
            at += 8 * (n - 3);
        }
        if at > len {
            break;
        }
        out.push(points);
        p += 1;
    }
    Ok(out)
}

/// Triangles of an Editable Poly (or PolyMeshObject): its 0x0100 records give the points, its polygons come from the
/// 0x011A records or the older 0x0118 faces, and each polygon is fanned into triangles.
fn editable_poly(container: &Chunk, skipped: &mut Tally) -> Result<Vec<Tri>, String> {
    let mut pts: HashMap<u64, [f64; 3]> = HashMap::new();
    if let Some(p) = first_chunk(&container.children, 0x0100) {
        let d = p.data;
        let n = (u32_at(d, 0)? as usize).min((d.len() - 4) / 16);
        let mut fields: HashSet<u32> = HashSet::new();
        for i in 0..n {
            fields.insert(u32_le(d, 4 + i * 16));
        }
        let by_field = fields.len() == n;
        for i in 0..n {
            let at = 4 + i * 16;
            let key = if by_field { u32_le(d, at) as u64 } else { i as u64 };
            pts.insert(key, [f32_le(d, at + 4) as f64, f32_le(d, at + 8) as f64, f32_le(d, at + 12) as f64]);
        }
    }
    let mut polys: Vec<Vec<u64>> = Vec::new();
    if let Some(v) = first_chunk(&container.children, 0x011a) {
        polys.extend(poly_records(v.data)?);
    }
    for face in chunks_of(&container.children, 0x0118) {
        let list = match first_chunk(&face.children, 0x0110) {
            Some(l) => l,
            None => continue,
        };
        let d = list.data;
        let n = (u32_at(d, 0)? as usize).min((d.len() - 4) / 4);
        polys.push((0..n).map(|i| u32_le(d, 4 + i * 4) as u64).collect());
    }
    let mut out = Vec::new();
    for indices in polys {
        let mut corners: Vec<[f64; 3]> = Vec::new();
        let mut missing = false;
        for i in indices {
            match pts.get(&i) {
                Some(p) => corners.push(*p),
                None => {
                    missing = true;
                    break;
                }
            }
        }
        if missing || corners.len() < 3 {
            skipped.bump("polygon with a missing point".into(), 1);
            continue;
        }
        for i in 1..corners.len() - 1 {
            let (a, b, c) = (corners[0], corners[i], corners[i + 1]);
            out.push([a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]]);
        }
    }
    Ok(out)
}

// --- splines and text ---------------------------------------------------------------------------------------------

struct Knot {
    p: [f64; 3],
    in_v: [f64; 3],
    out_v: [f64; 3],
    straight: bool,
}

fn triple(d: &[u8], at: usize) -> [f64; 3] {
    [f32_le(d, at) as f64, f32_le(d, at + 4) as f64, f32_le(d, at + 8) as f64]
}

/// Whether a scene object holds a saved BezierShape: a 0x290A knot record (or the split 0x2908/0x290C pair) somewhere in it.
fn has_spline(chunks: &[Chunk], depth: usize) -> bool {
    if depth > MAX_DEPTH {
        return false;
    }
    if chunks.iter().any(|c| c.kind == SPLINE_KNOTS || c.kind == SPLINE_KNOT_POINTS) {
        return true;
    }
    chunks.iter().any(|c| c.container && has_spline(&c.children, depth + 1))
}

fn same(a: &[f64; 3], b: &[f64; 3]) -> bool {
    (0..3).all(|i| (a[i] - b[i]).abs() <= 1e-6 * js::max(1.0, a[i].abs()))
}

/// A spline's knots as points: each span from a knot to the next is a cubic Bezier through their out and in handles, or a line.
fn flatten_knots(knots: &[Knot], closed: bool) -> Vec<f64> {
    let mut out = Vec::new();
    let n = knots.len();
    if n == 0 {
        return out;
    }
    out.extend_from_slice(&knots[0].p);
    let spans = if closed { n } else { n - 1 };
    for i in 0..spans {
        let a = &knots[i];
        let b = &knots[(i + 1) % n];
        let line_span = a.straight || (same(&a.out_v, &a.p) && same(&b.in_v, &b.p));
        if !line_span {
            for s in 1..CURVE_STEPS {
                let t = s as f64 / CURVE_STEPS as f64;
                let u = 1.0 - t;
                let w0 = u * u * u;
                let w1 = 3.0 * u * u * t;
                let w2 = 3.0 * u * t * t;
                let w3 = t * t * t;
                for c in 0..3 {
                    out.push(w0 * a.p[c] + w1 * a.out_v[c] + w2 * b.in_v[c] + w3 * b.p[c]);
                }
            }
        }
        // a closed spline's last span ends at its first knot, which the closed outline already joins to
        if !(closed && i == n - 1) {
            out.extend_from_slice(&b.p);
        }
    }
    out
}

struct SplineAcc {
    curves: Vec<Curve>,
    disagree: u64,
}

/// readSplines' walk: one spline per container that holds knot records, its points offset by (dx, dy).
fn visit(acc: &mut SplineAcc, chunks: &[Chunk], depth: usize, dx: f64, dy: f64) {
    if depth > MAX_DEPTH {
        return;
    }
    let records = first_chunk(chunks, SPLINE_KNOTS);
    let types = first_chunk(chunks, SPLINE_KNOT_TYPES);
    let points_chunk = first_chunk(chunks, SPLINE_KNOT_POINTS);
    if records.is_none() && !(types.is_some() && points_chunk.is_some()) {
        for c in chunks {
            if c.container {
                visit(acc, &c.children, depth + 1, dx, dy);
            }
        }
        return;
    }
    let mut knots: Vec<Knot> = Vec::new();
    if let Some(r) = records {
        let d = r.data;
        let mut at = 0;
        while at + KNOT_BYTES <= d.len() {
            knots.push(Knot {
                p: triple(d, at + 12),
                in_v: triple(d, at + 24),
                out_v: triple(d, at + 36),
                straight: u32_le(d, at + 4) == 1,
            });
            at += KNOT_BYTES;
        }
    } else if let (Some(t), Some(p)) = (types, points_chunk) {
        let (t, d) = (t.data, p.data);
        let mut k = 0;
        while (k + 1) * 12 <= t.len() && (k + 1) * 36 <= d.len() {
            knots.push(Knot {
                p: triple(d, k * 36),
                in_v: triple(d, k * 36 + 12),
                out_v: triple(d, k * 36 + 24),
                straight: u32_le(t, k * 12 + 4) == 1,
            });
            k += 1;
        }
    }
    if knots.iter().any(|k| k.p.iter().chain(k.in_v.iter()).chain(k.out_v.iter()).any(|n| !n.is_finite())) {
        return;
    }
    if let Some(declared) = first_chunk(chunks, SPLINE_COUNT) {
        if declared.data.len() >= 4 && u32_le(declared.data, 0) as usize != knots.len() {
            acc.disagree += 1;
        }
    }
    let closed = match first_chunk(chunks, SPLINE_CLOSED) {
        Some(c) => c.data.len() >= 4 && u32_le(c.data, 0) != 0,
        None => false,
    };
    let mut points = flatten_knots(&knots, closed);
    let mut i = 0;
    while i < points.len() {
        points[i] += dx;
        points[i + 1] += dy;
        i += 3;
    }
    acc.curves.push(Curve { points, closed });
}

/// The splines of a saved BezierShape, flattened to points; a Text object lays its glyphs out along its string.
pub fn read_splines(root: &[Chunk]) -> Result<(Vec<Curve>, u64), String> {
    let mut acc = SplineAcc { curves: Vec::new(), disagree: 0 };
    match text_glyphs(root)? {
        None => visit(&mut acc, root, 0, 0.0, 0.0),
        Some(text) => {
            let (mut x, mut y) = (0.0f64, 0.0f64);
            for ch in text.string.chars() {
                if ch == '\n' || ch == '\r' {
                    x = 0.0;
                    y -= text.line_height;
                    continue;
                }
                match text.glyphs.iter().find(|(k, _)| *k == ch as u64) {
                    None => x += text.space,
                    Some((_, g)) => {
                        visit(&mut acc, g.chunks, 1, x, y);
                        x += g.advance;
                    }
                }
            }
        }
    }
    Ok((acc.curves, acc.disagree))
}

struct Glyph<'a> {
    chunks: &'a [Chunk<'a>],
    advance: f64,
}

struct TextInfo<'a> {
    string: String,
    glyphs: Vec<(u64, Glyph<'a>)>,
    space: f64,
    line_height: f64,
}

/// Every knot chunk under a list of chunks, through containers (to a depth limit).
fn find_knots<'c, 'a>(chunks: &'c [Chunk<'a>], depth: usize) -> Vec<&'c Chunk<'a>> {
    if depth > MAX_DEPTH {
        return Vec::new();
    }
    let mut out = Vec::new();
    for k in chunks {
        if k.kind == SPLINE_KNOTS {
            out.push(k);
        } else if k.container {
            out.extend(find_knots(&k.children, depth + 1));
        }
    }
    out
}

/// A Text object's glyphs and string (textGlyphs). A string that is not ASCII (GBK in a Chinese file) is decoded as
/// `TextDecoder("gbk", { fatal: true })` does, where every engine decodes it alike (gbk.rs); any other is handed to the
/// TypeScript, whose engine decodes it (or takes it as Latin-1 where it throws).
fn text_glyphs<'a>(root: &'a [Chunk<'a>]) -> Result<Option<TextInfo<'a>>, String> {
    let mut glyphs: Vec<(u64, Glyph<'a>)> = Vec::new();
    let mut tallest = 0.0f64;
    for c in root {
        if c.kind != 0x1030 || !c.container {
            continue;
        }
        let (code, adv) = match (first_chunk(&c.children, 0x1000), first_chunk(&c.children, 0x1010)) {
            (Some(code), Some(adv)) => (code, adv),
            _ => continue,
        };
        if code.data.len() != 4 || adv.data.len() != 4 {
            continue;
        }
        let advance = f32_le(adv.data, 0) as f64;
        if !advance.is_finite() {
            continue;
        }
        let key = u32_le(code.data, 0) as u64;
        let g = Glyph { chunks: c.children.as_slice(), advance };
        match glyphs.iter_mut().find(|(k, _)| *k == key) {
            Some(e) => e.1 = g,
            None => glyphs.push((key, g)),
        }
        for k in find_knots(&c.children, 0) {
            let d = k.data;
            let mut at = 0;
            while at + KNOT_BYTES <= d.len() {
                tallest = js::max(tallest, f32_le(d, at + 16) as f64);
                at += KNOT_BYTES;
            }
        }
    }
    let str_chunk = root.iter().find(|c| c.kind == 0x1010 && !c.container && c.data.len() >= 4);
    let str_chunk = match str_chunk {
        Some(s) if !glyphs.is_empty() => s,
        _ => return Ok(None),
    };
    let n = (u32_le(str_chunk.data, 0) as usize).min(str_chunk.data.len() - 4);
    let mut bytes: &[u8] = &str_chunk.data[4..4 + n];
    while bytes.last() == Some(&0) {
        bytes = &bytes[..bytes.len() - 1];
    }
    let mut string: String = if bytes.iter().all(|&b| b < 0x80) {
        bytes.iter().map(|&b| b as char).collect()
    } else {
        crate::gbk::decode_gbk(bytes).ok_or_else(|| to_typescript("a GBK text the engines decode differently, so TypeScript decodes it"))?
    };
    // a string none of whose characters has a glyph is laid out in glyph order instead
    if !string.chars().any(|ch| glyphs.iter().any(|(k, _)| *k == ch as u64)) {
        let mut s = String::new();
        for (k, _) in &glyphs {
            if *k > 0x10ffff || (0xd800..=0xdfff).contains(k) {
                return Err(to_typescript("a glyph code is not a character Rust can hold"));
            }
            s.push(char::from_u32(*k as u32).ok_or_else(|| to_typescript("a glyph code is not a character Rust can hold"))?);
        }
        string = s;
    }
    let advances: Vec<f64> = glyphs.iter().map(|(_, g)| g.advance).collect();
    let sum = advances.iter().fold(0.0f64, |a, b| a + b);
    let space = sum / advances.len() as f64 / 2.0;
    let tallest = if tallest.is_nan() || tallest == 0.0 { 1.0 } else { tallest };
    Ok(Some(TextInfo { string, glyphs, space, line_height: tallest * 1.25 }))
}

/// A spline object's chunks and the modifiers stacked on it (top first), behind any derived wrappers.
pub struct SplineAt<'a> {
    owner: &'a [Chunk<'a>],
    modifiers: Vec<i64>,
}

fn spline_at<'a>(scene: &Scene<'a>, index: i64, depth: usize) -> Option<SplineAt<'a>> {
    if depth > MAX_DEPTH {
        return None;
    }
    let obj = scene.kid(index)?;
    if obj.kind == DERIVED_TYPE || obj.kind == DERIVED_WORLD_TYPE {
        let refs = positional_refs(obj);
        let last = *refs.last()?;
        let inner = spline_at(scene, last, depth + 1)?;
        let mut modifiers = refs[..refs.len() - 1].to_vec();
        modifiers.extend(inner.modifiers);
        return Some(SplineAt { owner: inner.owner, modifiers });
    }
    let cls = scene.class_of(index)?;
    if cls.id == EDITABLE_MESH || cls.id == EDITABLE_POLY || cls.id == POLY_MESH_OBJECT {
        return None;
    }
    if has_spline(&obj.children, 0) {
        Some(SplineAt { owner: obj.children.as_slice(), modifiers: Vec::new() })
    } else {
        None
    }
}

// --- meshes and materials -------------------------------------------------------------------------------------------

/// What a reader keeps for one walk of the scene: the scene, the reader's name for messages, the tallies.
pub struct Ctx<'a> {
    pub scene: Scene<'a>,
    pub name: &'a str,
    pub skipped: Tally,
    pub built: Tally,
}

/// The mesh of a scene object, in object space; a derived wrapper's base object is its last reference.
fn mesh_of(ctx: &mut Ctx, index: i64, depth: usize) -> Result<Option<Vec<Tri>>, String> {
    if depth > MAX_DEPTH {
        return Err(format!("{}'s objects are nested too deeply", ctx.name));
    }
    let scene = ctx.scene;
    let obj = match scene.kid(index) {
        Some(o) => o,
        None => return Ok(None),
    };
    // An object-space or world-space derived wrapper has a fixed chunk type, not a class index: its positional references
    // are the modifiers from the top of the stack down, then the base object.
    if obj.kind == DERIVED_TYPE || obj.kind == DERIVED_WORLD_TYPE {
        let refs = positional_refs(obj);
        let last = match refs.last() {
            Some(&l) => l,
            None => return Ok(None),
        };
        for &m in &refs[..refs.len() - 1] {
            ctx.skipped.bump(format!("modifier {}", cname(&scene, m)?), 1);
        }
        return mesh_of(ctx, last, depth + 1);
    }
    let cls = match scene.class_of(index) {
        Some(c) => c,
        None => {
            // a chunk type past the class table: the file names a class this reader does not have, so it is counted
            ctx.skipped.bump(format!("unmapped class 0x{:x}", obj.kind), 1);
            return Ok(None);
        }
    };
    if cls.super_id == GEOM_SUPER {
        if let Some(prim) = primitive_name(cls.id) {
            // a standard primitive keeps only its parameters: its mesh is built from them (maxPrimitives.ts)
            let refs = positional_refs(obj);
            let block = refs.first().and_then(|&r| scene.kid(r));
            if let Some(tris) = primitive_mesh(cls.id, &primitive_parameters(block)) {
                ctx.built.bump(prim.to_string(), 1);
                return Ok(Some(tris));
            }
        }
    }
    if cls.id != EDITABLE_MESH && cls.id != EDITABLE_POLY && cls.id != POLY_MESH_OBJECT {
        ctx.skipped.bump(cname(&scene, index)?, 1);
        return Ok(None);
    }
    let container = match first_chunk(&obj.children, 0x08fe) {
        Some(c) => c,
        None => {
            ctx.skipped.bump(format!("{} without a mesh", cname(&scene, index)?), 1);
            return Ok(None);
        }
    };
    let tris = if cls.id == EDITABLE_MESH {
        editable_mesh(container, &mut ctx.skipped)?
    } else {
        editable_poly(container, &mut ctx.skipped)?
    };
    Ok(Some(tris))
}

/// A node's world matrix: its parent's times its own, with a guard against cycles.
fn world_of(nodes: &[Node], index: &HashMap<i64, usize>, name: &str, i: i64, seen: &mut Vec<i64>) -> Result<Mat, String> {
    let pos = match index.get(&i) {
        Some(&p) => p,
        None => return Ok(identity_mat()),
    };
    if seen.contains(&i) {
        return Err(format!("{name}'s nodes have a parent cycle"));
    }
    seen.push(i);
    let n = &nodes[pos];
    match n.parent {
        None => Ok(n.local),
        Some(p) => {
            let w = world_of(nodes, index, name, p, seen)?;
            Ok(mul(&w, &n.local))
        }
    }
}

/// A node: its name, its parent, its placement and pivot, and the object and material it refers to.
pub struct Node {
    pub index: i64,
    pub name: Vec<u16>,
    pub parent: Option<i64>,
    pub local: Mat,
    pub pivot: Mat,
    pub object: Option<i64>,
    pub material: Option<i64>,
}

/// A material's colour as read: a Standard or Physical diffuse, or the pre-ParamBlock2 layout ("legacy").
enum Diffuse {
    Colour([f64; 3]),
    Legacy,
}

/// blockColour: the three floats `from_end` bytes before a block's end, of the record whose property is `property`.
fn block_colour(block: Option<&Chunk>, property: u16, from_end: usize) -> Option<[f64; 3]> {
    let block = block?;
    for c in &block.children {
        if c.container || c.data.len() < from_end + 2 {
            continue;
        }
        if u16::from_le_bytes([c.data[0], c.data[1]]) != property {
            continue;
        }
        let at = c.data.len() - from_end;
        let rgb = [f32_le(c.data, at) as f64, f32_le(c.data, at + 4) as f64, f32_le(c.data, at + 8) as f64];
        if rgb.iter().any(|&x| !x.is_finite() || x < 0.0 || x > 1.0) {
            return None;
        }
        return Some(rgb);
    }
    None
}

/// standardDiffuse: a Physical's base colour (property 0x02) or a Standard's diffuse (0x01), as BlenderMax reads them.
fn standard_diffuse(scene: &Scene, index: i64) -> Option<Diffuse> {
    let obj = scene.kid(index);
    let cls = scene.class_of(index);
    if let (Some(obj), Some(cls)) = (obj, cls) {
        if cls.id == PHYSICAL_CLASS && cls.super_id == STANDARD_SUPER {
            let refs = positional_refs(obj);
            return match refs.first() {
                None => None,
                Some(&r) => block_colour(scene.kid(r), 0x02, 16).map(Diffuse::Colour),
            };
        }
    }
    let obj = match (obj, cls) {
        (Some(o), Some(c)) if c.id == STANDARD_CLASS && c.super_id == STANDARD_SUPER => o,
        _ => return None,
    };
    let refs = positional_refs(obj);
    if refs.len() < 3 {
        return None;
    }
    if let Some(first) = scene.class_of(refs[0]) {
        if first.id == LEGACY_PARAMBLOCK {
            return Some(Diffuse::Legacy);
        }
    }
    let colours = scene.kid(refs[2])?;
    let colour_refs = positional_refs(colours);
    let block = colour_refs.first().and_then(|&r| scene.kid(r));
    block_colour(block, 0x01, 12).map(Diffuse::Colour)
}

fn color_value(c: [f64; 3]) -> Value {
    Obj::new().set("r", c[0]).set("g", c[1]).set("b", c[2]).into()
}

/// A part or shape's name: its node's name, or "Node <index>" when it has none.
fn node_name(n: &Node) -> Value {
    if n.name.is_empty() {
        Value::Str(format!("Node {}", n.index))
    } else {
        js::string_from_utf16(&n.name)
    }
}

/// A point placed by a world matrix: the TypeScript's `w[0]*x + w[1]*y + w[2]*z + w[3]` and so on, in its order.
fn place(w: &Mat, p: [f64; 3]) -> [f64; 3] {
    let (x, y, z) = (p[0], p[1], p[2]);
    [
        w[0] * x + w[1] * y + w[2] * z + w[3],
        w[4] * x + w[5] * y + w[6] * z + w[7],
        w[8] * x + w[9] * y + w[10] * z + w[11],
    ]
}

/// One triangle's nine numbers, its corners placed by `w`, added to a part's flat faces.
fn push_face(out: &mut Faces, w: &Mat, t: &Tri) {
    let a = place(w, [t[0], t[1], t[2]]);
    let b = place(w, [t[3], t[4], t[5]]);
    let c = place(w, [t[6], t[7], t[8]]);
    out.push(&[a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]]);
}

/// A MeshFile's part: its name, its faces (flat: xyz and starts) and its colour when it has one.
fn part_value(name: Value, faces: Faces, color: Option<[f64; 3]>) -> Value {
    Obj::new()
        .set("name", name)
        .set("xyz", Value::F64s(faces.xyz))
        .set("starts", Value::U32s(faces.starts))
        .set_opt("color", color.map(color_value))
        .into()
}

fn find_stream(cf: &Compound, name: &str) -> Option<usize> {
    let want = units_of(name);
    (0..cf.len()).find(|&i| cf.name_units(i) == want.as_slice())
}

/// Reads a scene's `.max` bytes into the MeshFile the TypeScript's readMax returns.
pub fn read_max(bytes: &[u8], name: &str) -> Result<Value, String> {
    if !is_compound_file(bytes) {
        return Err(format!("{name} isn't a 3ds Max scene: it has no compound-file header"));
    }
    let cf = read_compound_file(bytes)?;
    let scene_raw = match find_stream(&cf, "Scene") {
        Some(i) => cf.read_at(i)?,
        None => return Err(format!("{name} has no Scene stream: it isn't a 3ds Max scene")),
    };
    let mut class_dir: Option<Vec<u8>> = None;
    for n in ["ClassDirectory3", "ClassDirectory2", "ClassDirectory"] {
        if let Some(i) = find_stream(&cf, n) {
            class_dir = Some(cf.read_at(i)?);
            break;
        }
    }
    let class_dir = class_dir.ok_or_else(|| format!("{name} has no class directory stream, so its objects can't be named"))?;
    let cd_owned = unwrap_stream(&class_dir)?;
    let classes = read_class_table(&read_chunks(cd_owned.as_deref().unwrap_or(class_dir.as_slice()))?)?;

    let scene_owned = unwrap_stream(&scene_raw)?;
    let scene_top = read_chunks(scene_owned.as_deref().unwrap_or(scene_raw.as_slice()))?;
    let root = match scene_top.iter().find(|c| c.container) {
        Some(r) => r,
        None => return Err(format!("{name}'s Scene stream holds no scene")),
    };
    let scene = Scene { kids: root.children.as_slice(), classes: &classes };
    let mut ctx = Ctx { scene, name, skipped: Tally::default(), built: Tally::default() };
    let mut warnings: Vec<String> = Vec::new();

    // The nodes: each node's parent (0x0960, a scene index), its name (0x0962), its object (slot 1 of its keyed
    // references), its material (slot 3), its placement (its key-0 controller at time 0, parent not included) and its
    // object offset (the pivot), which BlenderMax applies to the object's geometry.
    let mut reader = Reader::new(scene);
    let mut nodes: Vec<Node> = Vec::new();
    let mut bad_controllers = 0u64;
    for (index, node) in scene.kids.iter().enumerate() {
        let index = index as i64;
        match scene.class_of(index) {
            Some(c) if c.id == NODE_CLASS && c.super_id == NODE_SUPER => {}
            _ => continue,
        }
        let p = first_chunk(&node.children, 0x0960);
        let parent_index: u64 = match p {
            Some(p) => u32_at(p.data, 0)? as u64,
            None => 0xffff_ffff,
        };
        let nm = first_chunk(&node.children, 0x0962);
        let refs = keyed_refs(node);
        let local = match reader.controller_matrix(key_zero_ref(node)) {
            Ok(m) => m,
            Err(e) if is_to_typescript(&e) => return Err(e),
            // a controller whose key records don't fit their layout: place the node at its parent, say so, and read on
            Err(e) => {
                bad_controllers += 1;
                if bad_controllers == 1 {
                    warnings.push(format!("a node's controller could not be read ({e}): it is placed at its parent's origin"));
                }
                identity_mat()
            }
        };
        nodes.push(Node {
            index,
            name: nm.map(|c| utf16_units(c.data)).unwrap_or_default(),
            parent: if parent_index < scene.kids.len() as u64 && parent_index != index as u64 { Some(parent_index as i64) } else { None },
            local,
            pivot: object_offset(node),
            object: refs.get(&1).copied(),
            material: refs.get(&3).copied(),
        });
    }
    if bad_controllers > 1 {
        warnings.push(format!("{bad_controllers} nodes' controllers could not be read and were placed at their parents' origins"));
    }
    for (controller, count) in &reader.unevaluated.0 {
        ctx.skipped.set(format!("controller {controller}"), *count);
    }
    if !reader.unevaluated.is_empty() {
        let total: u64 = reader.unevaluated.0.iter().map(|e| e.1).sum();
        let keys: Vec<&str> = reader.unevaluated.0.iter().map(|e| e.0.as_str()).collect();
        warnings.push(format!(
            "{total} controller(s) not evaluated ({}): those parts of the placement are left as identity",
            keys.join(", ")
        ));
    }
    if reader.keyed > 0 {
        warnings.push(format!(
            "{} keyed controller value(s) taken at their earliest key (time 0 is not the key's time; no animation is read)",
            reader.keyed
        ));
    }
    warnings.push("node hidden flags are not read: every node is shown".into());
    warnings.push("units are not read from Config: inches assumed (3ds Max's default); z up".into());

    let index_of: HashMap<i64, usize> = nodes.iter().enumerate().map(|(p, n)| (n.index, p)).collect();

    let mut parts: Vec<Value> = Vec::new();
    let mut shapes: Vec<Value> = Vec::new();
    let mut splines = 0u64;
    let mut knot_disagree = 0u64;
    let mut colours = 0u64;
    let mut legacy_colours = 0u64;
    let mut outlined_bevels = 0u64;
    let mut lifted = Tally::default();
    for n in &nodes {
        let object = match n.object {
            Some(o) => o,
            None => continue,
        };
        // a spline (a Line) is read as a 2D polyline through its knots, in plan, placed by its node's world matrix
        if let Some(spline) = spline_at(&scene, object, 0) {
            let (curves, disagree) = read_splines(spline.owner)?;
            knot_disagree += disagree;
            let w = world_of(&nodes, &index_of, name, n.index, &mut Vec::new())?;
            // the Extrude or Bevel nearest the shape in its stack (the stack lists the top first) makes it a solid
            let mut lift = None;
            let mut lifter: i64 = -1;
            for &m in spline.modifiers.iter().rev() {
                if lift.is_some() {
                    break;
                }
                let cls = match scene.class_of(m) {
                    Some(c) => c,
                    None => continue,
                };
                if cls.super_id != MODIFIER_SUPER {
                    continue;
                }
                let refs = scene.kid(m).map(positional_refs).unwrap_or_default();
                let block = refs.first().and_then(|&r| scene.kid(r));
                lift = lift_of(cls.id, &primitive_parameters(block));
                if lift.is_some() {
                    lifter = m;
                }
            }
            for &m in &spline.modifiers {
                if m != lifter {
                    ctx.skipped.bump(format!("modifier {}", cname(&scene, m)?), 1);
                }
            }
            if let Some(l) = lift {
                let solid: Vec<Curve> = curves.iter().filter(|c| c.points.len() >= 6).cloned().collect();
                let tris = extrude_curves(&solid, l.height, l.cap_start, l.cap_end);
                if !tris.is_empty() {
                    let mut faces = Faces::new();
                    for t in &tris {
                        push_face(&mut faces, &w, t);
                    }
                    let diffuse = n.material.and_then(|m| standard_diffuse(&scene, m));
                    let color = match diffuse {
                        Some(Diffuse::Colour(c)) => Some(c),
                        _ => None,
                    };
                    parts.push(part_value(node_name(n), faces, color));
                    lifted.bump(cname(&scene, lifter)?, 1);
                    if l.outlined {
                        outlined_bevels += 1;
                    }
                    continue;
                }
            }
            for curve in &curves {
                if curve.points.len() < 6 {
                    continue;
                }
                let mut pts: Vec<Value> = Vec::new();
                let mut k = 0;
                while k < curve.points.len() {
                    let (x, y, z) = (curve.points[k], curve.points[k + 1], curve.points[k + 2]);
                    pts.push(
                        Obj::new()
                            .set("x", (w[0] * x + w[1] * y + w[2] * z + w[3]) * FRAME_MM)
                            .set("y", (w[4] * x + w[5] * y + w[6] * z + w[7]) * FRAME_MM)
                            .into(),
                    );
                    k += 3;
                }
                shapes.push(
                    Obj::new()
                        .set(
                            "shape",
                            Obj::new().set("kind", "polyline").set("points", Value::Arr(pts)).set("closed", curve.closed),
                        )
                        .set("source", node_name(n))
                        .into(),
                );
                splines += 1;
            }
            continue;
        }
        let tris = match mesh_of(&mut ctx, object, 0)? {
            Some(t) if !t.is_empty() => t,
            _ => continue,
        };
        // BlenderMax: the object's vertices go through its object offset, then the node's world matrix
        let w = mul(&world_of(&nodes, &index_of, name, n.index, &mut Vec::new())?, &n.pivot);
        let mut faces = Faces::new();
        for t in &tris {
            push_face(&mut faces, &w, t);
        }
        let diffuse = n.material.and_then(|m| standard_diffuse(&scene, m));
        let color = match diffuse {
            Some(Diffuse::Legacy) => {
                legacy_colours += 1;
                None
            }
            Some(Diffuse::Colour(c)) => {
                colours += 1;
                Some(c)
            }
            None => None,
        };
        parts.push(part_value(node_name(n), faces, color));
    }

    if colours > 0 {
        warnings.push(format!(
            "{colours} part(s) take their node's Standard diffuse or Physical base colour (a Multi/Sub-Object material's sub-materials are not read)"
        ));
    }
    if legacy_colours > 0 {
        warnings.push(format!("{legacy_colours} part(s) with a Standard material in the pre-ParamBlock2 layout: their colour is not read"));
    }
    if !lifted.is_empty() {
        let list: Vec<String> = lifted.0.iter().map(|(k, n)| format!("{n} shape(s) under {k}")).collect();
        let outlined = if outlined_bevels > 0 {
            format!("; {outlined_bevels} bevel outline(s) not applied, so those sides are straight")
        } else {
            String::new()
        };
        warnings.push(format!("{} built as solids from their height{outlined}", list.join(", ")));
    }
    if splines > 0 {
        warnings.push(format!("{splines} spline(s) read as 2D polylines, their curves flattened to {CURVE_STEPS} steps a span"));
    }
    if !ctx.built.is_empty() {
        let list: Vec<String> = ctx.built.0.iter().map(|(k, n)| format!("{n} {k}")).collect();
        warnings.push(format!(
            "{} built from their parameters (sliced, hemisphere and smoothing settings are not applied)",
            list.join(", ")
        ));
    }
    if knot_disagree > 0 {
        warnings.push(format!("{knot_disagree} spline(s) whose declared knot count disagrees with their knot records"));
    }

    let mut out = Obj::new().set("parts", Value::Arr(parts));
    if !shapes.is_empty() {
        out = out.set("shapes", Value::Arr(shapes));
    }
    let out = out
        .set("skipped", ctx.skipped.value())
        .set("frame", Obj::new().set("mm", FRAME_MM).set("yUp", false))
        .set("warnings", Value::Arr(warnings.into_iter().map(Value::Str).collect()));
    Ok(out.into())
}

// --- scanMax and maxRelease ---------------------------------------------------------------------------------------

/// A run of printable characters of at least three, from a stream: where it starts and its text.
struct Run {
    at: usize,
    text: String,
}

/// asciiRuns: the runs of printable ASCII bytes.
fn ascii_runs(data: &[u8]) -> Vec<Run> {
    let mut out = Vec::new();
    let mut text = String::new();
    let mut at = 0;
    for (i, &c) in data.iter().enumerate() {
        if (0x20..0x7f).contains(&c) {
            if text.is_empty() {
                at = i;
            }
            text.push(c as char);
        } else {
            if text.len() >= 3 {
                out.push(Run { at, text: std::mem::take(&mut text) });
            }
            text.clear();
        }
    }
    if text.len() >= 3 {
        out.push(Run { at, text });
    }
    out
}

/// utf16Runs: the runs of printable UTF-16 units.
fn utf16_runs(data: &[u8]) -> Vec<Run> {
    let mut out = Vec::new();
    let mut text = String::new();
    let mut at = 0;
    let mut i = 0;
    while i + 1 < data.len() {
        let c = data[i] as u32 | ((data[i + 1] as u32) << 8);
        if (0x20..0x7f).contains(&c) {
            if text.is_empty() {
                at = i;
            }
            text.push(char::from_u32(c).unwrap_or(' '));
        } else {
            if text.len() >= 3 {
                out.push(Run { at, text: std::mem::take(&mut text) });
            }
            text.clear();
        }
        i += 2;
    }
    if text.len() >= 3 {
        out.push(Run { at, text });
    }
    out
}

/// /^3ds\s?max/i
fn is_3ds_max(text: &str) -> bool {
    let b = text.as_bytes();
    if b.len() < 3 || !b[..3].eq_ignore_ascii_case(b"3ds") {
        return false;
    }
    let mut i = 3;
    if b.get(i) == Some(&b' ') {
        i += 1;
    }
    b.len() >= i + 3 && b[i..i + 3].eq_ignore_ascii_case(b"max")
}

/// /(\d+)\.(\d+)/ on a run: its first match's two digit groups.
fn version_of(text: &str) -> Option<(String, String)> {
    let b = text.as_bytes();
    let digits = |from: usize| -> usize {
        let mut k = from;
        while k < b.len() && b[k].is_ascii_digit() {
            k += 1;
        }
        k
    };
    for i in 0..b.len() {
        if !b[i].is_ascii_digit() {
            continue;
        }
        let j = digits(i);
        if j < b.len() && b[j] == b'.' {
            let k = digits(j + 1);
            if k > j + 1 {
                return Some((text[i..j].to_string(), text[j + 1..k].to_string()));
            }
        }
    }
    None
}

/// maxRelease: the release the summary text names ("3ds max Version: 9.0" or "3ds Max Version: 24.00"), or null.
pub fn max_release(summary: &[u8]) -> Value {
    let mut runs = utf16_runs(summary);
    runs.extend(ascii_runs(summary));
    runs.sort_by_key(|r| r.at);
    for j in 0..runs.len() {
        if !is_3ds_max(&runs[j].text) {
            continue;
        }
        for k in j..(j + 3).min(runs.len()) {
            if let Some((major, minor)) = version_of(&runs[k].text) {
                let n: f64 = major.parse().unwrap_or(f64::INFINITY);
                let year = if n > 10.0 { Value::Num(n + 1998.0) } else { Value::Null };
                return Obj::new().set("version", format!("{major}.{minor}")).set("year", year).into();
            }
        }
    }
    Value::Null
}

/// scanMax: what a scan of a `.max` file's streams finds, for the ledger's census (not for drawing).
pub fn scan_max(bytes: &[u8]) -> Result<Value, String> {
    if !is_compound_file(bytes) {
        return Err("not a compound file, so not a 3ds Max scene".into());
    }
    let cf = read_compound_file(bytes)?;
    let names: Vec<String> = cf.names();
    let summary = match find_stream(&cf, "\u{5}DocumentSummaryInformation") {
        Some(i) => Some(cf.read_at(i)?),
        None => None,
    };
    let release = match &summary {
        Some(s) => max_release(s),
        None => Value::Null,
    };
    let mut census: Vec<(u16, u64)> = Vec::new();
    let mut unchunked: Vec<String> = Vec::new();
    let mut chunked = 0u64;
    let mut classes = 0u64;
    let mut nodes = 0u64;
    for i in 0..cf.len() {
        let name = &names[i];
        if !CHUNK_STREAMS.contains(&name.as_str()) {
            continue;
        }
        let raw = match cf.read_at(i) {
            Ok(b) => b,
            Err(_) => {
                unchunked.push(name.clone());
                continue;
            }
        };
        let owned = match unwrap_stream(&raw) {
            Ok(o) => o,
            Err(_) => {
                unchunked.push(name.clone());
                continue;
            }
        };
        let chunks = match read_chunks(owned.as_deref().unwrap_or(raw.as_slice())) {
            Ok(c) => c,
            Err(_) => {
                unchunked.push(name.clone());
                continue;
            }
        };
        chunked += 1;
        chunk_census(&chunks, &mut census);
        if name.starts_with("ClassDirectory") {
            classes = read_class_table(&chunks)?.len() as u64;
        }
        if name == "Scene" {
            let dir = match find_stream(&cf, "ClassDirectory3")
                .or_else(|| find_stream(&cf, "ClassDirectory2"))
                .or_else(|| find_stream(&cf, "ClassDirectory"))
            {
                Some(d) => d,
                None => return Err("streams.get(...) is not a function".into()),
            };
            let dir_raw = cf.read_at(dir)?;
            let dir_owned = unwrap_stream(&dir_raw)?;
            let table = read_class_table(&read_chunks(dir_owned.as_deref().unwrap_or(dir_raw.as_slice()))?)?;
            let root = chunks.iter().find(|c| c.container);
            let kids: &[Chunk] = match root {
                Some(r) => r.children.as_slice(),
                None => &[],
            };
            nodes = kids
                .iter()
                .filter(|k| {
                    (k.kind as usize) < table.len()
                        && table[k.kind as usize].id == NODE_CLASS
                        && table[k.kind as usize].super_id == NODE_SUPER
                })
                .count() as u64;
        }
    }
    let streams: Vec<Value> = (0..cf.len()).map(|i| js::string_from_utf16(cf.name_units(i))).collect();
    let census_map: Vec<(Value, Value)> =
        census.iter().map(|(k, v)| (Value::Num(*k as f64), Value::Num(*v as f64))).collect();
    Ok(Obj::new()
        .set("release", release)
        .set("streams", Value::Arr(streams))
        .set("classes", classes as f64)
        .set("nodes", nodes as f64)
        .set("chunkedStreams", chunked as f64)
        .set("unchunkedStreams", Value::Arr(unchunked.into_iter().map(Value::Str).collect()))
        .set("census", Value::Map(census_map))
        .into())
}
