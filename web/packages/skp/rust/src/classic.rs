//! The SketchUp 2017 (classic) writer in Rust: openskp's SkpBuilder and ArchiveWriter, step for step, so the file's bytes
//! are the bytes openskp writes. The TypeScript (../../src/classicRecord.ts) records the builder calls write.ts makes into
//! one flat stream (ops, floats, names) with the blank template's bytes and fields; `write` replays the stream on
//! openskp's state machine and returns the file. Anything it cannot give (an error openskp would throw, a stream it does
//! not know) is an Err, and the TypeScript writes the drawing with openskp as it did before. Each function names the
//! openskp function it mirrors. Only the records a drawing of layers, colour materials, definitions, groups, instances,
//! faces, polylines and arcs needs are here; the rest is the TypeScript's to write through openskp.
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

use rodeo_format::{
    wasm::{encoded, to_typescript},
    Value,
};
use crate::fast::{take_parts, FxMap, FxSet, Parts};

type V3 = [f64; 3];
type VKey = [u64; 3];

/** value.rs's Bytes as an answer: its tag, then the length in four bytes */
pub(crate) const ANSWER_BYTES: u8 = 8;
pub(crate) const ANSWER_HEAD: usize = 5;
/** make_room's: from this many bytes, and how much stays free ahead */
const ROOM_FROM: usize = 64 << 20;
const ROOM_AHEAD: usize = 1 << 20;

const MATERIAL_SCHEMA: u16 = 12;
const DEFINITION_SCHEMA: u16 = 11;
const INSTANCE_SCHEMA: u16 = 6;
const GROUP_SCHEMA: u16 = 1;
const LAYER_SCHEMA: u16 = 3;
const THUMBNAIL_SCHEMA: u16 = 1;
const ARCCURVE_SCHEMA: u16 = 3;
const CCURVE_SCHEMA: u16 = 4;
const EDGE_SCHEMA: u16 = 2;
const VERTEX_SCHEMA: u16 = 0;
const LOOP_SCHEMA: u16 = 1;
const EDGEUSE_SCHEMA: u16 = 1;
const FACE_SCHEMA: u16 = 3;
const DIB_SCHEMA: u16 = 3;
const FTC_SCHEMA: u16 = 4;
const CONSTRUCTIONPOINT_SCHEMA: u16 = 0;
/** openskp's IDENTITY_UV_MATRIX (the back side's, which a face with only a front texture writes) */
const IDENTITY_UV: [f64; 9] = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0];
/** openskp's DEFINITION_BASE_BLOCK */
const DEFINITION_BASE_BLOCK: [u8; 22] = [0, 0, 0, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];

fn err(why: &str) -> String {
    to_typescript(why)
}

/** openskp's `Math.max(...values)`, NaN winning as Math.max gives it */
fn max_of(values: impl Iterator<Item = f64>) -> f64 {
    let mut m = f64::NEG_INFINITY;
    for v in values {
        m = rodeo_format::js::max(m, v);
    }
    m
}

/** openskp's `Math.min(...values)` */
fn min_of(values: impl Iterator<Item = f64>) -> f64 {
    let mut m = f64::INFINITY;
    for v in values {
        m = rodeo_format::js::min(m, v);
    }
    m
}

/** The key a corner has in openskp's vertex map (`${p[0]}|${p[1]}|${p[2]}`): numbers that print alike share it, so
 *  -0 and 0 are one, and every NaN is one. */
fn vkey(p: V3) -> VKey {
    let bits = |v: f64| {
        if v == 0.0 {
            0
        } else if v.is_nan() {
            f64::NAN.to_bits()
        } else {
            v.to_bits()
        }
    };
    [bits(p[0]), bits(p[1]), bits(p[2])]
}

/** openskp's edgeKey(a, b): the same for either order */
fn edge_key(a: i64, b: i64) -> (i64, i64) {
    if a < b {
        (a, b)
    } else {
        (b, a)
    }
}

/** A name as openskp's writeStr writes it: UTF-16 code units */
fn units(s: &str) -> Vec<u16> {
    s.encode_utf16().collect()
}

/** openskp's span: the largest extent of the points along any axis */
fn span_of(points: &[V3]) -> f64 {
    // each axis's largest and smallest, folded in the points' order as max_of and min_of fold them (one pass)
    let mut hi = [f64::NEG_INFINITY; 3];
    let mut lo = [f64::INFINITY; 3];
    for p in points {
        for i in 0..3 {
            hi[i] = rodeo_format::js::max(hi[i], p[i]);
            lo[i] = rodeo_format::js::min(lo[i], p[i]);
        }
    }
    max_of((0..3).map(|i| hi[i] - lo[i]))
}

/** openskp's planeFromPolygon: the unit normal and d of a face's points, or an error where openskp throws (degenerate,
 *  or not planar by its own tolerance). */
pub fn plane_from_polygon(points: &[V3]) -> Result<[f64; 4], String> {
    let n = points.len();
    let (mut nx, mut ny, mut nz) = (0.0f64, 0.0f64, 0.0f64);
    for i in 0..n {
        let [x0, y0, z0] = points[i];
        let [x1, y1, z1] = points[(i + 1) % n];
        nx += (y0 - y1) * (z0 + z1);
        ny += (z0 - z1) * (x0 + x1);
        nz += (x0 - x1) * (y0 + y1);
    }
    let length = (nx * nx + ny * ny + nz * nz).sqrt();
    if length < 1e-9 {
        return Err(err("face points are collinear or degenerate"));
    }
    nx /= length;
    ny /= length;
    nz /= length;
    let (mut sx, mut sy, mut sz) = (0.0f64, 0.0f64, 0.0f64);
    for p in points {
        sx += p[0];
        sy += p[1];
        sz += p[2];
    }
    let cx = sx / n as f64;
    let cy = sy / n as f64;
    let cz = sz / n as f64;
    let d = nx * cx + ny * cy + nz * cz;
    let tol = rodeo_format::js::max(span_of(points), 1.0) * 1e-6;
    for p in points {
        let dist = nx * p[0] + ny * p[1] + nz * p[2] - d;
        if dist.abs() > tol {
            return Err(err("face points are not coplanar"));
        }
    }
    Ok([nx, ny, nz, d])
}

/** openskp's det3 (the same products and sums, in the same order) */
fn det3(m: &[[f64; 3]; 3]) -> f64 {
    m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0])
}

/** openskp's solve3x3: the three unknowns of a 3x3 system by Cramer's rule, or an error where openskp throws */
fn solve3x3(a: &[[f64; 3]; 3], b: [f64; 3]) -> Result<[f64; 3], String> {
    let d = det3(a);
    if d.abs() < 1e-9 {
        return Err(err("the 3 texture-positioning points map to collinear (u, v) coordinates - cannot determine a texture mapping from them"));
    }
    let mut cols = [0.0f64; 3];
    for (col, out) in cols.iter_mut().enumerate() {
        let mut ai = *a;
        for (r, row) in ai.iter_mut().enumerate() {
            row[col] = b[r];
        }
        *out = det3(&ai) / d;
    }
    Ok(cols)
}

/** openskp's faceUvBasis: the texture's two axes on a face of this unit normal */
fn face_uv_basis(n: V3) -> (V3, V3) {
    let [nx, ny, nz] = n;
    let cx = -ny;
    let cy = nx;
    let clen = (cx * cx + cy * cy).sqrt();
    if clen < 1e-3 {
        let xr = if nz >= 0.0 { [1.0, 0.0, 0.0] } else { [-1.0, 0.0, 0.0] };
        (xr, [0.0, 1.0, 0.0])
    } else {
        let xr = [cx / clen, cy / clen, 0.0];
        let yr = [ny * xr[2] - nz * xr[1], nz * xr[0] - nx * xr[2], nx * xr[1] - ny * xr[0]];
        (xr, yr)
    }
}

/** openskp's uvMatrixForFace(pairs, normal): the 3x3 matrix that maps a face's points to its (u, v) pins */
fn uv_matrix_for_face(pins: &[(V3, [f64; 2])], normal: V3) -> Result<[f64; 9], String> {
    let (u_axis, w_axis) = face_uv_basis(normal);
    let a: [[f64; 3]; 3] = [
        [pins[0].1[0], pins[0].1[1], 1.0],
        [pins[1].1[0], pins[1].1[1], 1.0],
        [pins[2].1[0], pins[2].1[1], 1.0],
    ];
    let along = |axis: V3| -> [f64; 3] {
        let mut out = [0.0f64; 3];
        for (i, (pt, _)) in pins.iter().enumerate() {
            out[i] = pt[0] * axis[0] + pt[1] * axis[1] + pt[2] * axis[2];
        }
        out
    };
    let [a0, c0, e0] = solve3x3(&a, along(u_axis))?;
    let [b0, d0, f0] = solve3x3(&a, along(w_axis))?;
    Ok([a0, b0, 0.0, c0, d0, 0.0, e0, f0, 1.0])
}

/** openskp's writeFace hole check, after its plane: each hole at least 3 points, each on the outer boundary's plane */
fn check_holes(points: &[V3], holes: &[Vec<V3>], plane: [f64; 4]) -> Result<(), String> {
    let [nx, ny, nz, d] = plane;
    let tol = rodeo_format::js::max(span_of(points), 1.0) * 1e-6;
    for hole in holes {
        if hole.len() < 3 {
            return Err(err("a hole needs at least 3 points"));
        }
        for p in hole {
            let dist = nx * p[0] + ny * p[1] + nz * p[2] - d;
            if dist.abs() > tol {
                return Err(err("a hole must lie on the same plane as the outer boundary"));
            }
        }
    }
    Ok(())
}

/** openskp's curveParams: the arc a curve's segments lie on */
#[derive(Clone, Copy)]
pub struct ArcParams {
    pub center: V3,
    pub normal: V3,
    pub xaxis: V3,
    pub start: f64,
    pub end: f64,
    pub radius: f64,
    pub segments: i64,
}

/** One definition's (or the root's) vertexSlots and edgeRegistry */
#[derive(Default)]
pub struct Maps {
    vertex: FxMap<VKey, i64>,
    edges: FxMap<(i64, i64), (i64, i64)>,
}

/** The soft and smooth flags a face's new edges take, in the order they are declared (openskp's edgeFlags hook) */
pub struct Flags {
    pub q: Vec<bool>,
    pub at: usize,
}

/** A curve's segment: an arc's run of the arc's segments, or a polyline's run of edges */
enum Spec {
    Arc { params: ArcParams, run: usize },
    Poly { num: i64, run: usize },
}

impl Spec {
    fn run(&self) -> usize {
        match self {
            Spec::Arc { run, .. } | Spec::Poly { run, .. } => *run,
        }
    }
}

/** One ArchiveWriter: its bytes, next slot, class slots and next persistent id. The attribute container and camera
 *  slots are the blank template's (openskp's ATTR_CONTAINER_SLOT, CCAMERA_SLOT). */
pub struct Arch {
    pub bytes: Vec<u8>,
    pub next_slot: i64,
    pub classes: FxMap<String, i64>,
    pub next_pid: u64,
    attr_slot: i64,
    ccam_slot: i64,
}

impl Arch {
    /** openskp's `new ArchiveWriter(nextSlot, classSlot, nextPid)` */
    fn new(next_slot: i64, classes: FxMap<String, i64>, next_pid: u64, attr_slot: i64, ccam_slot: i64) -> Arch {
        Arch { bytes: Vec::new(), next_slot, classes, next_pid, attr_slot, ccam_slot }
    }

    /** openskp's alloc */
    fn alloc(&mut self) -> i64 {
        let s = self.next_slot;
        self.next_slot += 1;
        s
    }

    /** openskp's allocPid */
    fn alloc_pid(&mut self) -> u64 {
        let p = self.next_pid;
        self.next_pid += 1;
        p
    }

    fn u8(&mut self, v: u8) {
        self.bytes.push(v);
    }

    /** openskp's pushU16: the low 16 bits */
    fn u16(&mut self, v: i64) {
        let v = v as u64;
        self.bytes.push((v & 255) as u8);
        self.bytes.push(((v >> 8) & 255) as u8);
    }

    /** openskp's pushU32: the low 32 bits */
    fn u32(&mut self, v: i64) {
        self.bytes.extend_from_slice(&(v as u32).to_le_bytes());
    }

    fn f64(&mut self, v: f64) {
        self.bytes.extend_from_slice(&v.to_le_bytes());
    }

    fn zeros(&mut self, n: usize) {
        self.bytes.resize(self.bytes.len() + n, 0);
    }

    /** openskp's newOfKnownClass(className, schema): declares the class the first time, else back-references it */
    fn new_of_known(&mut self, name: &str, schema: u16) -> i64 {
        match self.classes.get(name).copied() {
            None => {
                self.u16(65535);
                self.u16(schema as i64);
                self.u16(name.len() as i64);
                for b in name.bytes() {
                    self.bytes.push(b);
                }
                let class = self.alloc();
                self.classes.insert(name.to_string(), class);
                self.alloc()
            }
            Some(slot) => {
                if slot < 32767 {
                    self.u16(32768 | slot);
                } else {
                    self.u16(32767);
                    self.u32(2147483648 | slot);
                }
                self.alloc()
            }
        }
    }

    /** openskp's writeNull */
    fn null(&mut self) {
        self.u16(0);
    }

    /** openskp's writeBackref */
    fn backref(&mut self, slot: i64) {
        if slot < 32767 {
            self.u16(slot);
        } else {
            self.u16(32767);
            self.u32(slot);
        }
    }

    /** openskp's encodePid: a mask of the bytes that are not zero, then those bytes (written in place) */
    fn push_pid(&mut self, pid: u64) {
        let mut mask = 0u8;
        let mut digits = [0u8; 8];
        let mut n = 0;
        let mut p = pid;
        for bit in 0..8 {
            let byte = (p % 256) as u8;
            p /= 256;
            if byte != 0 {
                mask |= 1 << bit;
                digits[n] = byte;
                n += 1;
            }
        }
        self.bytes.push(mask);
        self.bytes.extend_from_slice(&digits[..n]);
    }

    /** openskp's preamble(pid, realAttrs): the attribute container (or null), then the persistent id (allocated when not
     *  given) */
    fn preamble(&mut self, pid: Option<u64>, real_attrs: bool) {
        if real_attrs {
            let attr = self.attr_slot;
            self.u16(32768 | attr);
            self.alloc();
            self.zeros(3);
            self.u16(0);
        } else {
            self.null();
        }
        let real = match pid {
            Some(p) => p,
            None => self.alloc_pid(),
        };
        self.push_pid(real);
    }

    /** openskp's writeStr: a length (one byte under 255; else 255 and a u16; else 255, 65535 and a u32), then the UTF-16
     *  code units */
    fn write_str(&mut self, s: &[u16]) {
        let n = s.len();
        self.bytes.extend_from_slice(&[255, 254, 255]);
        if n < 255 {
            self.bytes.push(n as u8);
        } else if n < 65534 {
            self.bytes.push(255);
            self.u16(n as i64);
        } else {
            self.bytes.push(255);
            self.u16(65535);
            self.u32(n as i64);
        }
        for &c in s {
            self.bytes.push((c & 255) as u8);
            self.bytes.push((c >> 8) as u8);
        }
    }

    /** openskp's drawbase(mat, layer, hidden, soft, smooth) */
    fn drawbase(&mut self, mat: i64, layer: i64, hidden: bool, soft: bool, smooth: bool) {
        let b = [
            (mat & 255) as u8,
            ((mat >> 8) & 255) as u8,
            hidden as u8,
            1,
            1,
            soft as u8,
            smooth as u8,
            0,
            (layer & 255) as u8,
            ((layer >> 8) & 255) as u8,
        ];
        self.bytes.extend_from_slice(&b);
    }

    /** openskp's writeVertex */
    fn vertex(&mut self, p: V3) -> i64 {
        let slot = self.new_of_known("CVertex", VERTEX_SCHEMA);
        self.preamble(None, false);
        for v in p {
            self.f64(v);
        }
        slot
    }

    /** openskp's writeArcCurve */
    fn arc_curve(&mut self, p: &ArcParams) -> Result<i64, String> {
        if !(p.segments >= 0 && p.segments <= 255) {
            return Err(err("num_segments must be between 0 and 255"));
        }
        let slot = self.new_of_known("CArcCurve", ARCCURVE_SCHEMA);
        self.preamble(None, false);
        self.bytes.extend_from_slice(&[0, p.segments as u8, 0, 0, 0]);
        let values = [
            p.center[0], p.center[1], p.center[2], p.normal[0], p.normal[1], p.normal[2], p.xaxis[0], p.xaxis[1], p.xaxis[2],
            p.start, p.end, 0.0, p.radius, 0.0,
        ];
        for v in values {
            self.f64(v);
        }
        Ok(slot)
    }

    /** openskp's writeCurve */
    fn curve(&mut self, num_edges: i64) -> i64 {
        let slot = self.new_of_known("CCurve", CCURVE_SCHEMA);
        self.preamble(None, false);
        self.u8(1);
        self.u32(num_edges);
        slot
    }

    /** openskp's writeTexturedMaterial: the image's bytes as they are in a CDib, its average colour (from openskp's decoder,
     *  given by the TypeScript), the applied size and the opacity */
    #[allow(clippy::too_many_arguments)]
    fn texture(&mut self, name: &[u16], subtype: i64, image: &[u8], avg: [u8; 4], path: &[u16], width: f64, height: f64, opacity: Option<f64>) -> i64 {
        let slot = self.new_of_known("CMaterial", MATERIAL_SCHEMA);
        self.preamble(None, false);
        self.write_str(name);
        self.u16(1);
        self.zeros(2);
        self.new_of_known("CDib", DIB_SCHEMA);
        self.u32(subtype);
        self.u32(image.len() as i64);
        self.bytes.extend_from_slice(image);
        if subtype == 1 {
            self.u32(90);
        }
        self.f64(width);
        self.f64(height);
        self.write_str(path);
        let [r, g, b, a] = avg;
        self.bytes.extend_from_slice(&[r, g, b, a, 0, r, g, b, 255]);
        self.write_str(&[]);
        self.u32(1);
        self.u32(0);
        self.f64(match opacity {
            None => 1.0,
            Some(o) => 1.0 - o,
        });
        self.u8(if opacity.is_none() { 0 } else { 1 });
        slot
    }

    /** openskp's writeConstructionPoint: the point, and the always-zero block and byte openskp writes after it */
    fn construction_point(&mut self, p: V3, layer: i64, hidden: bool) {
        self.new_of_known("CConstructionPoint", CONSTRUCTIONPOINT_SCHEMA);
        self.preamble(None, false);
        self.drawbase(0, layer, hidden, false, false);
        for v in [p[0], p[1], p[2], 0.0, 0.0, 0.0] {
            self.f64(v);
        }
        self.zeros(1);
    }

    /** openskp's preambleWithRealAttrs(frontMatrix, undefined, []): the attribute container, the front texture's
     *  CFaceTextureCoords, a null, then the persistent id */
    fn preamble_with_uv(&mut self, front: [f64; 9]) {
        let attr = self.attr_slot;
        self.u16(32768 | attr);
        self.alloc();
        self.zeros(3);
        // openskp's writeFaceTextureCoords(front, undefined): front's nine, three zeros, the back's identity, three zeros,
        // then a u32 of zero, zero, the front's flag and the back's (none)
        self.new_of_known("CFaceTextureCoords", FTC_SCHEMA);
        self.preamble(Some(0), false);
        self.u32(0);
        for v in front {
            self.f64(v);
        }
        for _ in 0..3 {
            self.f64(0.0);
        }
        for v in IDENTITY_UV {
            self.f64(v);
        }
        for _ in 0..3 {
            self.f64(0.0);
        }
        self.u32(0);
        self.u32(0);
        self.u32(1);
        self.u32(0);
        self.null();
        let pid = self.alloc_pid();
        self.push_pid(pid);
    }

    /** openskp's writeMaterial, colour only (no attributes) */
    fn material(&mut self, name: &[u16], rgba: [u8; 4], opacity: Option<f64>) -> i64 {
        let slot = self.new_of_known("CMaterial", MATERIAL_SCHEMA);
        self.preamble(None, false);
        self.write_str(name);
        self.u16(0);
        self.bytes.extend_from_slice(&rgba);
        self.write_str(&[]);
        self.zeros(8);
        self.f64(match opacity {
            None => 1.0,
            Some(o) => 1.0 - o,
        });
        self.u8(if opacity.is_none() { 0 } else { 1 });
        slot
    }

    /** openskp's writeLayer(name, withPids, hidden, rgba) with no attributes */
    fn layer(&mut self, name: &[u16], with_pids: bool, hidden: bool) -> i64 {
        let slot = self.new_of_known("CLayer", LAYER_SCHEMA);
        self.preamble(if with_pids { None } else { Some(0) }, false);
        self.write_str(name);
        let pid2 = if with_pids { self.alloc_pid() } else { 0 };
        self.bytes.extend_from_slice(&[hidden as u8, 0, 0]);
        self.push_pid(pid2);
        let mut tag: Vec<u16> = units("Layer_");
        tag.extend_from_slice(name);
        self.write_str(&tag);
        self.u16(256);
        self.bytes.extend_from_slice(&[0, 0, 0, 0]);
        self.write_str(&[]);
        self.zeros(8);
        self.f64(0.5);
        self.zeros(5);
        slot
    }

    /** openskp's writeThumbnail, with its default camera */
    fn thumbnail(&mut self) {
        self.new_of_known("CThumbnail", THUMBNAIL_SCHEMA);
        self.preamble(Some(0), false);
        let ccam = self.ccam_slot;
        self.u16(32768 | ccam);
        self.alloc();
        self.bytes.extend_from_slice(&thumbnail_camera_body());
        self.null();
    }

    /** openskp's writeDefinitionHeader with no attributes: the slot, and where the entity count is patched */
    fn definition_header(&mut self) -> (i64, usize) {
        let slot = self.new_of_known("CComponentDefinition", DEFINITION_SCHEMA);
        self.preamble(None, true);
        self.bytes.extend_from_slice(&DEFINITION_BASE_BLOCK);
        self.u32(1);
        let embedded = self.layer(&units("Layer0"), false, false);
        self.backref(embedded);
        self.u32(0);
        let count_patch = self.bytes.len();
        self.u32(0);
        (slot, count_patch)
    }

    /** openskp's writeDefinitionTail; returns where the group flag is written */
    fn definition_tail(&mut self, name: &[u16], is_group: bool, guid: &[u8; 16], stamp: i64, behaviour: u8) -> usize {
        self.u32(0);
        self.u16(0);
        self.bytes.extend_from_slice(guid);
        self.write_str(name);
        self.write_str(&[]);
        self.write_str(&[]);
        self.u32(stamp);
        let group_flag = self.bytes.len() + 39;
        self.zeros(34);
        self.u8(behaviour);
        self.zeros(4);
        self.u32(is_group as i64);
        self.thumbnail();
        group_flag
    }

    /** openskp's writeInstanceLike (writeInstance with real attributes, writeGroup without): `def` placed as `name` */
    fn instance_like(&mut self, group: bool, def: i64, name: &[u16], pl: &Placement, guid: &[u8; 16]) {
        let (class, schema, real_attrs) = if group { ("CGroup", GROUP_SCHEMA, false) } else { ("CComponentInstance", INSTANCE_SCHEMA, true) };
        self.new_of_known(class, schema);
        self.preamble(None, real_attrs);
        self.drawbase(pl.material, pl.layer, pl.hidden, false, false);
        self.backref(def);
        for v in pl.matrix {
            self.f64(v);
        }
        for v in pl.translation {
            self.f64(v);
        }
        self.f64(1.0);
        self.write_str(name);
        self.bytes.extend_from_slice(guid);
    }

    /** openskp's writeEdgeChain: a chain's straight edges, shared through `m`. `flags`, when given (a face's), sets the
     *  soft and smooth flags of each new edge in order. Returns (edge slots, senses, new entities). */
    #[allow(clippy::too_many_arguments)]
    fn edge_chain(
        &mut self,
        m: &mut Maps,
        pts: &[V3],
        closed: bool,
        hidden: bool,
        soft: bool,
        smooth: bool,
        curve: Option<&ArcParams>,
        poly_edges: Option<i64>,
        edge_layer: i64,
        mut flags: Option<&mut Flags>,
    ) -> Result<(Vec<i64>, Vec<u8>, i64), String> {
        let n = pts.len();
        if n < 2 {
            return Err(err("a chain needs 2 points"));
        }
        let pair_count = if closed { n } else { n - 1 };
        // the per-segment curve runs: made only for a curve or a polyline (a face's loops have none)
        let curved = curve.is_some() || poly_edges.is_some();
        let mut spec: Vec<Option<Spec>> = if curved { (0..pair_count).map(|_| None).collect() } else { Vec::new() };
        if curved {
            // openskp's simulation of which segments are new, as runs, each run one curve
            let mut temp: FxMap<VKey, i64> = FxMap::default();
            let mut next_temp: i64 = -1;
            let mut added: FxSet<(i64, i64)> = FxSet::default();
            let mut seg_new = vec![false; pair_count];
            for i in 0..pair_count {
                let k1 = vkey(pts[i]);
                let k2 = vkey(pts[(i + 1) % n]);
                if k1 == k2 {
                    continue;
                }
                let s1 = match m.vertex.get(&k1) {
                    Some(&s) => s,
                    None => match temp.get(&k1) {
                        Some(&t) => t,
                        None => {
                            let t = next_temp;
                            next_temp -= 1;
                            temp.insert(k1, t);
                            t
                        }
                    },
                };
                let s2 = match m.vertex.get(&k2) {
                    Some(&s) => s,
                    None => match temp.get(&k2) {
                        Some(&t) => t,
                        None => {
                            let t = next_temp;
                            next_temp -= 1;
                            temp.insert(k2, t);
                            t
                        }
                    },
                };
                let ek = edge_key(s1, s2);
                if !(m.edges.contains_key(&ek) || added.contains(&ek)) {
                    seg_new[i] = true;
                    added.insert(ek);
                }
            }
            let mut runs: Vec<Vec<usize>> = Vec::new();
            let mut cur: Vec<usize> = Vec::new();
            for (i, &is_new) in seg_new.iter().enumerate() {
                if is_new {
                    cur.push(i);
                } else if !cur.is_empty() {
                    runs.push(std::mem::take(&mut cur));
                }
            }
            if !cur.is_empty() {
                runs.push(cur);
            }
            if closed && runs.len() >= 2 && runs[0][0] == 0 && *runs[runs.len() - 1].last().unwrap() == pair_count - 1 {
                let last = runs.pop().unwrap();
                let first = runs.remove(0);
                let mut merged = last;
                merged.extend(first);
                runs.insert(0, merged);
            }
            for (run_id, run) in runs.iter().enumerate() {
                let run_len = run.len() as i64;
                if run_len < 2 {
                    continue;
                }
                if let Some(c) = curve {
                    let mut sub = *c;
                    if run_len != c.segments {
                        let s0 = run[0] as i64;
                        let sweep = c.end - c.start;
                        let mut a0 = c.start + sweep * (s0 as f64 / c.segments as f64);
                        let mut a1 = c.start + sweep * (((s0 + run_len) as f64) / c.segments as f64);
                        if closed && s0 + run_len > c.segments {
                            a0 -= 2.0 * std::f64::consts::PI;
                            a1 -= 2.0 * std::f64::consts::PI;
                        }
                        sub.start = a0;
                        sub.end = a1;
                        sub.segments = run_len;
                    }
                    for &seg in run {
                        spec[seg] = Some(Spec::Arc { params: sub, run: run_id });
                    }
                } else {
                    for &seg in run {
                        spec[seg] = Some(Spec::Poly { num: run_len, run: run_id });
                    }
                }
            }
        }
        let mut edge_slots = Vec::with_capacity(pair_count);
        let mut senses = Vec::with_capacity(pair_count);
        let mut new_entities = 0i64;
        let mut run_curve: FxMap<usize, i64> = FxMap::default();
        // each corner is looked up once: an edge's end is the next one's start, and the last one's end the first one's start
        // (its slot known once its own edge is written). A corner written below takes its slot from there (k1 != k2)
        let k0 = vkey(pts[0]);
        let mut k2 = k0;
        let mut v2 = m.vertex.get(&k0).copied();
        let mut v0 = v2;
        for i in 0..pair_count {
            let p1 = pts[i];
            let p2 = pts[(i + 1) % n];
            let k1 = k2;
            let v1 = v2;
            k2 = vkey(p2);
            if k1 == k2 {
                continue;
            }
            v2 = if k2 == k0 && v0.is_some() { v0 } else { m.vertex.get(&k2).copied() };
            if let (Some(a), Some(b)) = (v1, v2) {
                if let Some(&(eslot, fwd)) = m.edges.get(&edge_key(a, b)) {
                    edge_slots.push(eslot);
                    senses.push(if Some(fwd) == v1 { 0 } else { 1 });
                    continue;
                }
            }
            let edge = self.new_of_known("CEdge", EDGE_SCHEMA);
            self.preamble(None, false);
            // a face's new edge takes the next flag (openskp's hook on the definition writer); else the explicit ones
            let (s_f, m_f) = match flags.as_deref_mut() {
                Some(f) if f.at < f.q.len() => {
                    let v = f.q[f.at];
                    f.at += 1;
                    (v, v)
                }
                _ => (soft, smooth),
            };
            self.drawbase(0, edge_layer, hidden, s_f, m_f);
            let s1 = match v1 {
                None => {
                    let s = self.vertex(p1);
                    m.vertex.insert(k1, s);
                    s
                }
                Some(known) => {
                    self.backref(known);
                    known
                }
            };
            let s2 = match v2 {
                None => {
                    let s = self.vertex(p2);
                    m.vertex.insert(k2, s);
                    s
                }
                Some(known) => {
                    self.backref(known);
                    known
                }
            };
            match spec.get(i).and_then(Option::as_ref) {
                None => self.null(),
                Some(sp) => {
                    let run = sp.run();
                    if let Some(&existing) = run_curve.get(&run) {
                        self.backref(existing);
                    } else {
                        let cs = match sp {
                            Spec::Arc { params, .. } => self.arc_curve(params)?,
                            Spec::Poly { num, .. } => self.curve(*num),
                        };
                        // openskp writes a new run's curve inline (writeCurve / writeArcCurve) and no backref after it
                        run_curve.insert(run, cs);
                    }
                }
            }
            if k1 == k0 {
                v0 = Some(s1);
            }
            v2 = Some(s2);
            edge_slots.push(edge);
            senses.push(0);
            new_entities += 1;
            m.edges.insert(edge_key(s1, s2), (edge, s1));
        }
        Ok((edge_slots, senses, new_entities))
    }

    /** openskp's writePolyline (no soft or smooth flags; the layer as given) */
    fn polyline(&mut self, m: &mut Maps, pts: &[V3], closed: bool, layer: i64) -> Result<i64, String> {
        let pair_count = if closed { pts.len() } else { pts.len().saturating_sub(1) } as i64;
        let (_, _, new) = self.edge_chain(m, pts, closed, false, false, false, None, Some(pair_count), layer, None)?;
        Ok(new)
    }

    /** openskp's writeArc */
    fn arc(&mut self, m: &mut Maps, pts: &[V3], params: &ArcParams) -> Result<i64, String> {
        let (_, _, new) = self.edge_chain(m, pts, false, false, false, false, Some(params), None, 0, None)?;
        Ok(new)
    }

    /** openskp's writeFace (no uv, no attributes): its outer loop and holes, the new edges' flags from `flags` */
    #[allow(clippy::too_many_arguments)]
    fn face(&mut self, m: &mut Maps, outer: &[V3], holes: &[Vec<V3>], material: i64, layer: i64, back: i64, hidden: bool, flags: &mut Flags, uv: Option<&[(V3, [f64; 2])]>) -> Result<i64, String> {
        let plane = plane_from_polygon(outer)?;
        // openskp's writeFace: the front texture's matrix from the pins (scaled already), before anything is written
        let front = match uv {
            Some(pins) => Some(uv_matrix_for_face(pins, [plane[0], plane[1], plane[2]])?),
            None => None,
        };
        check_holes(outer, holes, plane)?;
        let [nx, ny, nz, d] = plane;
        let (outer_edges, outer_senses, outer_new) = self.edge_chain(m, outer, true, false, false, false, None, None, 0, Some(&mut *flags))?;
        let mut new_entities = outer_new;
        let mut hole_loops = Vec::new();
        for hole in holes {
            let (es, ss, hn) = self.edge_chain(m, hole, true, false, false, false, None, None, 0, Some(&mut *flags))?;
            hole_loops.push((es, ss));
            new_entities += hn;
        }
        self.new_of_known("CFace", FACE_SCHEMA);
        match front {
            Some(f) => self.preamble_with_uv(f),
            None => self.preamble(None, false),
        }
        self.drawbase(material, layer, hidden, false, false);
        self.f64(nx);
        self.f64(ny);
        self.f64(nz);
        self.f64(-d);
        self.u32((1 + holes.len()) as i64);
        let loop_slot = self.new_of_known("CLoop", LOOP_SCHEMA);
        self.preamble(Some(0), false);
        self.bytes.extend_from_slice(&[1, 1]);
        for (i, &e) in outer_edges.iter().enumerate() {
            self.new_of_known("CEdgeUse", EDGEUSE_SCHEMA);
            self.preamble(Some(0), false);
            self.backref(e);
            self.u8(outer_senses[i]);
            self.backref(loop_slot);
        }
        self.null();
        for (es, ss) in &hole_loops {
            let hloop = self.new_of_known("CLoop", LOOP_SCHEMA);
            self.preamble(Some(0), false);
            self.bytes.extend_from_slice(&[0, 1]);
            for (i, &e) in es.iter().enumerate() {
                self.new_of_known("CEdgeUse", EDGEUSE_SCHEMA);
                self.preamble(Some(0), false);
                self.backref(e);
                self.u8(ss[i]);
                self.backref(hloop);
            }
            self.null();
        }
        self.u16(back);
        Ok(new_entities + 1)
    }
}

/** openskp's packCameraBody for the thumbnail's default camera (eye 0,0,1; target 0; up 0,1,0; no clip planes; fov 35;
 *  ortho height 1; no description), 172 bytes */
/** openskp's packCameraBody for THUMBNAIL_CAMERA_BODY (eye 0,0,1; target 0; up 0,1,0; perspective, fov 35, ortho 1, empty description): 176 bytes */
fn thumbnail_camera_body() -> [u8; 176] {
    let mut out: Vec<u8> = Vec::with_capacity(176);
    let f = |out: &mut Vec<u8>, v: f64| out.extend_from_slice(&v.to_le_bytes());
    for v in [0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0] {
        f(&mut out, v);
    }
    f(&mut out, 0.0);
    f(&mut out, 0.0);
    out.push(1);
    f(&mut out, 35.0);
    f(&mut out, 1.0);
    for _ in 0..3 {
        f(&mut out, 0.0);
    }
    f(&mut out, 0.0);
    // fovIsHeight, cameraFlag, then the description: openskp's encodeUtf16Str("") is the 3-byte marker and a zero length
    out.push(1);
    out.push(0);
    out.extend_from_slice(&[255, 254, 255, 0]);
    f(&mut out, 0.0);
    out.push(0);
    f(&mut out, 1.0);
    f(&mut out, 0.0);
    f(&mut out, 0.0);
    let mut arr = [0u8; 176];
    arr.copy_from_slice(&out);
    arr
}

/** Where an instance or group goes and what it is on (openskp's placement: translation, matrix, material, layer, hidden) */
#[derive(Clone)]
pub struct Placement {
    pub translation: V3,
    pub matrix: [f64; 9],
    pub material: i64,
    pub layer: i64,
    pub hidden: bool,
}

/** A definition begun: its record, where its count and group flag are patched, its name */
struct DefRec {
    slot: i64,
    count_patch: usize,
    group_flag: Option<usize>,
    name: Vec<u16>,
}

/** The definition open now (openskp's ComponentDefinitionBuilder) */
struct OpenDef {
    idx: usize,
    is_group: bool,
    behaviour: u8,
    guid: [u8; 16],
    maps: Maps,
    new_entities: i64,
    pending: Option<Placement>,
}

fn write_u32_at(buf: &mut [u8], pos: usize, v: u32) -> Result<(), String> {
    if pos + 4 > buf.len() {
        return Err(err("a patch past its record"));
    }
    buf[pos..pos + 4].copy_from_slice(&v.to_le_bytes());
    Ok(())
}

/** openskp's shiftRef: a reference at `pos` moved by `shift` slots; returns how many bytes it grew by */
fn shift_ref(buf: &mut Vec<u8>, pos: usize, shift: i64) -> Result<usize, String> {
    if pos + 2 > buf.len() {
        return Err(err("a reference past its record"));
    }
    let u = (buf[pos] as u32) | ((buf[pos + 1] as u32) << 8);
    let tag = u & 32768;
    let slot = (u & 32767) as i64;
    let new_slot = slot + shift;
    if new_slot < 32767 {
        let v = (tag as i64 | new_slot) as u16;
        buf[pos..pos + 2].copy_from_slice(&v.to_le_bytes());
        return Ok(0);
    }
    let val: u32 = if tag != 0 { 2147483648 | new_slot as u32 } else { new_slot as u32 };
    let mut repl = vec![255u8, 127];
    repl.extend_from_slice(&val.to_le_bytes());
    buf.splice(pos..pos + 2, repl);
    Ok(4)
}

/** The blank template's fields the writer needs (the positions and counts of openskp's BLANK_DOC) */
struct Head {
    material_insert_pos: usize,
    base: i64,
    layer_count_pos: usize,
    orig_layer_count: i64,
    layer_insert_pos: usize,
    def_count_pos: usize,
    orig_def_count: i64,
    root_count_pos: usize,
    orig_root_count: i64,
    tail_pos: usize,
    scaffold_next_slot: i64,
    layer_writer_base: i64,
    model_guid_offset: usize,
    pid_counter_offset: usize,
    material_count_pos: usize,
    active_layer_ref_pos: usize,
    attr_slot: i64,
    ccam_slot: i64,
    pid_start: u64,
}

/** The whole file's state: openskp's SkpBuilder */
pub struct Builder {
    tpl: Vec<u8>,
    h: Head,
    tail_refs: Vec<usize>,
    scaffold: FxMap<String, i64>,
    model_guid: Option<[u8; 16]>,
    material_writer: Arch,
    material_count: i64,
    materials: Vec<i64>,
    layer_writer: Option<Arch>,
    layer_writer_start: i64,
    layer_count: i64,
    layers: Vec<i64>,
    def_writer: Option<Arch>,
    def_writer_start: i64,
    def_count: i64,
    defs: Vec<DefRec>,
    open: Option<OpenDef>,
    pending: Vec<(usize, Placement)>,
    geometry: Option<Arch>,
    root: Maps,
    root_new: i64,
    face_count: i64,
}

impl Builder {
    /** openskp's SkpBuilder constructor, on the blank template */
    fn new(tpl: Vec<u8>, h: Head, tail_refs: Vec<usize>, scaffold: FxMap<String, i64>, model_guid: Option<[u8; 16]>) -> Builder {
        let material_writer = Arch::new(h.base, FxMap::default(), h.pid_start, h.attr_slot, h.ccam_slot);
        Builder {
            tpl,
            h,
            tail_refs,
            scaffold,
            model_guid,
            material_writer,
            material_count: 0,
            materials: Vec::new(),
            layer_writer: None,
            layer_writer_start: 0,
            layer_count: 0,
            layers: Vec::new(),
            def_writer: None,
            def_writer_start: 0,
            def_count: 0,
            defs: Vec::new(),
            open: None,
            pending: Vec::new(),
            geometry: None,
            root: Maps::default(),
            root_new: 0,
            face_count: 0,
        }
    }

    /** openskp's materialShift */
    fn material_shift(&self) -> i64 {
        self.material_writer.next_slot - self.h.base
    }

    /** openskp's layerShift */
    fn layer_shift(&self) -> i64 {
        match &self.layer_writer {
            Some(w) => w.next_slot - self.layer_writer_start,
            None => 0,
        }
    }

    /** openskp's definitionShift */
    fn def_shift(&self) -> i64 {
        match &self.def_writer {
            Some(w) => w.next_slot - self.def_writer_start,
            None => 0,
        }
    }

    /** openskp's materialShiftedClassSlot */
    fn material_shifted_classes(&self) -> FxMap<String, i64> {
        let shift = self.material_shift();
        self.scaffold.iter().map(|(k, v)| (k.clone(), v + shift)).collect()
    }

    /** openskp's postLayerClassSlot */
    fn post_layer_classes(&self) -> FxMap<String, i64> {
        match &self.layer_writer {
            Some(w) => w.classes.clone(),
            None => self.material_shifted_classes(),
        }
    }

    /** openskp's postDefinitionClassSlot */
    fn post_def_classes(&self) -> FxMap<String, i64> {
        match &self.def_writer {
            Some(w) => w.classes.clone(),
            None => self.post_layer_classes(),
        }
    }

    /** openskp's nextPid: the next persistent id of the writer the last section is in */
    fn next_pid(&self) -> u64 {
        if let Some(g) = &self.geometry {
            g.next_pid
        } else if let Some(d) = &self.def_writer {
            d.next_pid
        } else if let Some(l) = &self.layer_writer {
            l.next_pid
        } else {
            self.material_writer.next_pid
        }
    }

    /** openskp's addMaterial (colour only; the caller has deduplicated names) */
    fn add_material(&mut self, name: &str, rgba: [u8; 4], opacity: Option<f64>) -> Result<(), String> {
        if self.geometry.is_some() || self.layer_writer.is_some() || self.def_writer.is_some() {
            return Err(err("addMaterial must come before the layers, definitions and geometry"));
        }
        let slot = self.material_writer.material(&units(name), rgba, opacity);
        self.materials.push(slot);
        self.material_count += 1;
        Ok(())
    }

    /** openskp's addTextureMaterial (the caller has deduplicated names): before any layer, definition or geometry */
    #[allow(clippy::too_many_arguments)]
    fn add_texture(&mut self, name: &[u16], subtype: i64, image: &[u8], avg: [u8; 4], path: &[u16], width: f64, height: f64, opacity: Option<f64>) -> Result<(), String> {
        if self.geometry.is_some() || self.layer_writer.is_some() || self.def_writer.is_some() {
            return Err(err("addTextureMaterial must come before the layers, definitions and geometry"));
        }
        let slot = self.material_writer.texture(name, subtype, image, avg, path, width, height, opacity);
        self.materials.push(slot);
        self.material_count += 1;
        Ok(())
    }

    /** openskp's SkpBuilder.addConstructionPoint at the root: into the root geometry, which is begun by the caller */
    fn root_point(&mut self, p: V3, layer: i64, hidden: bool) -> Result<(), String> {
        let g = match &mut self.geometry {
            Some(g) => g,
            None => return Err(err("the root geometry is not begun")),
        };
        g.construction_point(p, layer, hidden);
        self.root_new += 1;
        self.face_count += 1;
        Ok(())
    }

    /** openskp's addLayer */
    fn add_layer(&mut self, name: &str, hidden: bool) -> Result<(), String> {
        if self.geometry.is_some() || self.def_writer.is_some() {
            return Err(err("addLayer must come before the definitions and geometry"));
        }
        if self.layer_writer.is_none() {
            let ms = self.material_shift();
            self.layer_writer_start = self.h.layer_writer_base + ms;
            let classes = self.material_shifted_classes();
            let w = Arch::new(self.layer_writer_start, classes, self.material_writer.next_pid, self.h.attr_slot, self.h.ccam_slot);
            self.layer_writer = Some(w);
        }
        let slot = match &mut self.layer_writer {
            Some(w) => w.layer(&units(name), true, hidden),
            None => return Err(err("no layer section")),
        };
        self.layers.push(slot);
        self.layer_count += 1;
        Ok(())
    }

    /** openskp's startDefinition with the definition's own guid; `pending` is a group's placement */
    fn start_definition(&mut self, name: Vec<u16>, is_group_flag: bool, pending: Option<Placement>, guid: [u8; 16], behaviour: u8) -> Result<(), String> {
        if self.geometry.is_some() {
            return Err(err("a definition must come before the geometry"));
        }
        if self.open.is_some() {
            return Err(err("a definition is still open"));
        }
        if self.def_writer.is_none() {
            let start = self.h.scaffold_next_slot + self.material_shift() + self.layer_shift();
            self.def_writer_start = start;
            let classes = self.post_layer_classes();
            let np = self.next_pid();
            self.def_writer = Some(Arch::new(start, classes, np, self.h.attr_slot, self.h.ccam_slot));
        }
        let (slot, count_patch) = match &mut self.def_writer {
            Some(w) => w.definition_header(),
            None => return Err(err("no definition section")),
        };
        self.def_count += 1;
        let idx = self.defs.len();
        self.defs.push(DefRec { slot, count_patch, group_flag: None, name });
        let is_group = is_group_flag || pending.is_some();
        self.open = Some(OpenDef { idx, is_group, behaviour, guid, maps: Maps::default(), new_entities: 0, pending });
        Ok(())
    }

    /** openskp's ComponentDefinitionBuilder._close */
    fn end_definition(&mut self, stamp: i64) -> Result<(), String> {
        let open = match self.open.take() {
            Some(o) => o,
            None => return Err(err("no definition is open")),
        };
        if open.new_entities == 0 {
            return Err(err("a component definition has no geometry"));
        }
        let rec = &self.defs[open.idx];
        let (count_patch, name) = (rec.count_patch, rec.name.clone());
        let w = match &mut self.def_writer {
            Some(w) => w,
            None => return Err(err("no definition section")),
        };
        write_u32_at(&mut w.bytes, count_patch, open.new_entities as u32)?;
        let gf = w.definition_tail(&name, open.is_group, &open.guid, stamp, open.behaviour);
        self.defs[open.idx].group_flag = Some(gf);
        if let Some(pl) = open.pending {
            self.pending.push((open.idx, pl));
        }
        Ok(())
    }

    /** openskp's ensureGeometryWriter: the root geometry's writer, and the pending groups written into it (their guids
     *  are the stream's) */
    fn ensure_geometry(&mut self, pending_guids: &[[u8; 16]]) -> Result<(), String> {
        if self.geometry.is_some() {
            return Err(err("the root geometry is already begun"));
        }
        if self.open.is_some() {
            return Err(err("a definition is still open at the root geometry"));
        }
        if pending_guids.len() != self.pending.len() {
            return Err(err("pending groups and their guids differ"));
        }
        let start = self.h.scaffold_next_slot + self.material_shift() + self.layer_shift() + self.def_shift();
        let classes = self.post_def_classes();
        let np = self.next_pid();
        let mut g = Arch::new(start, classes, np, self.h.attr_slot, self.h.ccam_slot);
        let pend = std::mem::take(&mut self.pending);
        for ((idx, pl), guid) in pend.iter().zip(pending_guids.iter()) {
            let name = self.defs[*idx].name.clone();
            let slot = self.defs[*idx].slot;
            g.instance_like(true, slot, &name, pl, guid);
            self.root_new += 1;
            self.face_count += 1;
        }
        self.geometry = Some(g);
        Ok(())
    }

    /** The slot of a material or layer handle (0 is none; the handles are the order they were added, from 1) */
    fn material_slot(&self, h: i64) -> Result<i64, String> {
        if h == 0 {
            return Ok(0);
        }
        self.materials.get((h - 1) as usize).copied().ok_or_else(|| err("no such material handle"))
    }

    fn layer_slot(&self, h: i64) -> Result<i64, String> {
        if h == 0 {
            return Ok(0);
        }
        self.layers.get((h - 1) as usize).copied().ok_or_else(|| err("no such layer handle"))
    }

    /** Keeps room ahead in a big section, a quarter of it at a time: a Vec's own doubling holds up to three times its bytes
     *  while it moves, which past 1 GB the module's memory can't give */
    fn make_room(&mut self) {
        let w = if self.open.is_some() { self.def_writer.as_mut() } else { self.geometry.as_mut() };
        if let Some(w) = w {
            let len = w.bytes.len();
            if len > ROOM_FROM && w.bytes.capacity() - len < ROOM_AHEAD {
                w.bytes.reserve_exact((len / 4).max(ROOM_AHEAD));
            }
        }
    }

    /** openskp's SkpBuilder toBytes (and ComponentDefinitionBuilder's counts): the template with each section written in, as
     *  the module's answer (value.rs's Bytes: its tag, its length, the bytes), so the file is not copied into one after */
    fn to_bytes(&mut self) -> Result<Vec<u8>, String> {
        if !self.pending.is_empty() {
            return Err(err("pending groups were not written into the root"));
        }
        if self.face_count == 0 {
            return Err(err("no geometry added"));
        }
        let geometry = match &self.geometry {
            Some(g) => g,
            None => return Err(err("no root geometry")),
        };
        let ms = self.material_shift();
        let ls = self.layer_shift();
        let ds = self.def_shift();
        let geo_initial = self.h.scaffold_next_slot + ms + ls + ds;
        let geo_shift = geometry.next_slot - geo_initial;
        let new_root = self.h.orig_root_count + self.root_new;
        let tpl = &self.tpl;
        let h = &self.h;
        let mut out: Vec<u8> = Vec::new();
        let sections = self.material_writer.bytes.len() + self.layer_writer.as_ref().map_or(0, |l| l.bytes.len()) + self.def_writer.as_ref().map_or(0, |d| d.bytes.len()) + geometry.bytes.len();
        // (each shifted reference may grow by a few bytes)
        out.reserve_exact(ANSWER_HEAD + tpl.len() + sections + 16 * (self.tail_refs.len() + 1));
        out.extend_from_slice(&[ANSWER_BYTES, 0, 0, 0, 0]);
        let mut prefix = tpl[..h.material_count_pos].to_vec();
        if let Some(g) = &self.model_guid {
            prefix[h.model_guid_offset..h.model_guid_offset + 16].copy_from_slice(g);
        }
        let pid_now = self.next_pid();
        // openskp's writeU64At: the low and the high 32 bits
        prefix[h.pid_counter_offset..h.pid_counter_offset + 4].copy_from_slice(&((pid_now & 0xffff_ffff) as u32).to_le_bytes());
        prefix[h.pid_counter_offset + 4..h.pid_counter_offset + 8].copy_from_slice(&((pid_now >> 32) as u32).to_le_bytes());
        out.extend_from_slice(&prefix);
        out.extend_from_slice(&(self.material_count as u32).to_le_bytes());
        out.extend_from_slice(&self.material_writer.bytes);
        let mut middle1 = tpl[h.material_insert_pos..h.layer_insert_pos].to_vec();
        write_u32_at(&mut middle1, h.layer_count_pos - h.material_insert_pos, (h.orig_layer_count + self.layer_count) as u32)?;
        out.extend_from_slice(&middle1);
        if let Some(l) = &self.layer_writer {
            out.extend_from_slice(&l.bytes);
        }
        let mut middle2 = tpl[h.layer_insert_pos..h.def_count_pos].to_vec();
        if ms != 0 {
            shift_ref(&mut middle2, h.active_layer_ref_pos - h.layer_insert_pos, ms)?;
        }
        out.extend_from_slice(&middle2);
        out.extend_from_slice(&((h.orig_def_count + self.def_count) as u32).to_le_bytes());
        if let Some(d) = &self.def_writer {
            out.extend_from_slice(&d.bytes);
        }
        out.extend_from_slice(&tpl[h.def_count_pos + 4..h.root_count_pos]);
        out.extend_from_slice(&(new_root as u32).to_le_bytes());
        out.extend_from_slice(&tpl[h.root_count_pos + 4..h.tail_pos]);
        out.extend_from_slice(&geometry.bytes);
        let mut tail = tpl[h.tail_pos..].to_vec();
        let total = ms + ls + ds + geo_shift;
        let mut refs = self.tail_refs.clone();
        refs.sort_unstable();
        let mut growth = 0usize;
        for pos in refs {
            growth += shift_ref(&mut tail, pos + growth, total)?;
        }
        out.extend_from_slice(&tail);
        let len = u32::try_from(out.len() - ANSWER_HEAD).map_err(|_| err("the file is past 4 GB"))?;
        out[1..ANSWER_HEAD].copy_from_slice(&len.to_le_bytes());
        Ok(out)
    }
}

/** A stream's reader: ints from `ops`, floats from `fl` (each a list of little-endian doubles as the bytes the
 *  TypeScript recorder hands over), names by index */
struct Cursor {
    ops: Parts,
    fl: Parts,
    o: usize,
    f: usize,
}

impl Cursor {
    fn int(&mut self) -> Result<i64, String> {
        let v = self.ops.at(self.o).ok_or_else(|| err("the stream ends in an op"))?;
        self.o += 1;
        if v.fract() != 0.0 || !v.is_finite() {
            return Err(err("a stream int is not whole"));
        }
        Ok(v as i64)
    }

    fn float(&mut self) -> Result<f64, String> {
        let v = self.fl.at(self.f).ok_or_else(|| err("the stream ends in a float"))?;
        self.f += 1;
        Ok(v)
    }

    fn v3(&mut self) -> Result<V3, String> {
        Ok([self.float()?, self.float()?, self.float()?])
    }

    fn guid(&mut self) -> Result<[u8; 16], String> {
        let mut g = [0u8; 16];
        for b in g.iter_mut() {
            let v = self.int()?;
            if !(0..=255).contains(&v) {
                return Err(err("a guid byte is out of range"));
            }
            *b = v as u8;
        }
        Ok(g)
    }

    fn placement(&mut self, material: i64, layer: i64, hidden: bool) -> Result<Placement, String> {
        let translation = self.v3()?;
        let mut matrix = [0.0f64; 9];
        for m in matrix.iter_mut() {
            *m = self.float()?;
        }
        Ok(Placement { translation, matrix, material, layer, hidden })
    }
}

/** Reads the stream and writes the file. Input: `tpl` (the blank template's bytes), `head` (Nums: the template's fields,
 *  see Head), `tailRefs` (Nums), `scNames` and `scSlots` (the scaffold's class slots), `guid` (the document's 16
 *  bytes), `ops` (Nums), `fl` (Float64s), `names` (strings). Returns the file's bytes as Bytes. */
pub fn write(mut input: Value) -> Result<Value, String> {
    // the stream is most of the input: taken out, not copied (hundreds of MB on a big drawing)
    let ops = take_parts(&mut input, "ops").ok_or_else(|| err("no ops"))?;
    let fl = take_parts(&mut input, "fl").unwrap_or_else(Parts::empty);
    let input = &input;
    let tpl = input.get("tpl").as_bytes().ok_or_else(|| err("no template"))?.to_vec();
    let head = input.get("head").nums().ok_or_else(|| err("no template fields"))?;
    let hv = |i: usize| -> Result<i64, String> { head.get(i).map(|v| *v as i64).ok_or_else(|| err("short template fields")) };
    let h = Head {
        material_insert_pos: hv(0)? as usize,
        base: hv(1)?,
        layer_count_pos: hv(2)? as usize,
        orig_layer_count: hv(3)?,
        layer_insert_pos: hv(4)? as usize,
        def_count_pos: hv(5)? as usize,
        orig_def_count: hv(6)?,
        root_count_pos: hv(7)? as usize,
        orig_root_count: hv(8)?,
        tail_pos: hv(9)? as usize,
        scaffold_next_slot: hv(10)?,
        layer_writer_base: hv(11)?,
        model_guid_offset: hv(12)? as usize,
        pid_counter_offset: hv(13)? as usize,
        material_count_pos: hv(14)? as usize,
        active_layer_ref_pos: hv(15)? as usize,
        attr_slot: hv(16)?,
        ccam_slot: hv(17)?,
        pid_start: hv(18)? as u64,
    };
    let tail_refs: Vec<usize> = input.get("tailRefs").nums().unwrap_or_default().iter().map(|v| *v as usize).collect();
    let sc_names: Vec<String> = input
        .get("scNames")
        .as_arr()
        .unwrap_or(&[])
        .iter()
        .map(|v| v.as_str().unwrap_or("").to_string())
        .collect();
    let sc_slots = input.get("scSlots").nums().unwrap_or_default();
    if sc_names.len() != sc_slots.len() {
        return Err(err("scaffold names and slots differ"));
    }
    let scaffold: FxMap<String, i64> = sc_names.into_iter().zip(sc_slots.iter().map(|v| *v as i64)).collect();
    // no guid (an empty list): the drawing keeps its own document guid bytes, as openskp's modelGuid = null does
    let model_guid: Option<[u8; 16]> = match input.get("guid").nums() {
        Some(v) if v.len() == 16 => {
            let mut g = [0u8; 16];
            for (i, x) in v.iter().enumerate() {
                g[i] = *x as u8;
            }
            Some(g)
        }
        _ => None,
    };
    let names_v = input.get("names").as_arr().unwrap_or(&[]);
    let names: Vec<Vec<u16>> = names_v.iter().map(|v| units(v.as_str().unwrap_or(""))).collect();
    // the texture images, back to back (the TEXTURE ops give each one's offset and length)
    let images = input.get("img").as_bytes().unwrap_or(&[]);
    let mut c = Cursor { ops, fl, o: 0, f: 0 };
    let mut b = Builder::new(tpl, h, tail_refs, scaffold, model_guid);
    let name_at = |i: i64| -> Result<Vec<u16>, String> { names.get(i as usize).cloned().ok_or_else(|| err("no such name")) };
    while c.o < c.ops.doubles() {
        b.make_room();
        let code = c.int()?;
        match code {
            // MATERIAL: name, r, g, b, a, hasOpacity (then the opacity as a float)
            1 => {
                let name = c.int()?;
                let rgba = [c.int()?, c.int()?, c.int()?, c.int()?];
                if rgba.iter().any(|v| !(0..=255).contains(v)) {
                    return Err(err("a colour is out of range"));
                }
                let has = c.int()?;
                let opacity = if has == 1 { Some(c.float()?) } else { None };
                let n = String::from_utf16_lossy(&name_at(name)?);
                b.add_material(&n, [rgba[0] as u8, rgba[1] as u8, rgba[2] as u8, rgba[3] as u8], opacity)?;
            }
            // LAYER: name, hidden
            2 => {
                let name = c.int()?;
                let hidden = c.int()? != 0;
                let n = String::from_utf16_lossy(&name_at(name)?);
                b.add_layer(&n, hidden)?;
            }
            // DEFINITION: name, isGroupFlag, pending, material, layer, hidden, guid (16), then the placement's floats
            3 => {
                let name = c.int()?;
                let is_group = c.int()? != 0;
                let pending = c.int()? != 0;
                let mat = c.int()?;
                let layer = c.int()?;
                let hidden = c.int()? != 0;
                let guid = c.guid()?;
                let behaviour = c.int()? as u8;
                let pl = c.placement(0, 0, false)?;
                let placement = if pending {
                    Some(Placement { material: b.material_slot(mat)?, layer: b.layer_slot(layer)?, hidden, ..pl })
                } else {
                    None
                };
                let nm = name_at(name)?;
                b.start_definition(nm, is_group, placement, guid, behaviour)?;
            }
            // DEFINITION END: the stamp
            4 => {
                let stamp = c.int()?;
                b.end_definition(stamp)?;
            }
            // FACE (the target open, or the root): material, back, layer, hidden, flags, loops
            5 => {
                let mat = b.material_slot(c.int()?)?;
                let back = b.material_slot(c.int()?)?;
                let layer = b.layer_slot(c.int()?)?;
                let hidden = c.int()? != 0;
                let nflags = c.int()? as usize;
                let mut q = Vec::with_capacity(nflags);
                for _ in 0..nflags {
                    q.push(c.int()? != 0);
                }
                let nloops = c.int()? as usize;
                let mut counts = Vec::with_capacity(nloops);
                for _ in 0..nloops {
                    counts.push(c.int()? as usize);
                }
                let has_uv = c.int()? != 0;
                let mut loops: Vec<Vec<V3>> = Vec::with_capacity(nloops);
                for k in counts {
                    let mut l = Vec::with_capacity(k);
                    for _ in 0..k {
                        l.push(c.v3()?);
                    }
                    loops.push(l);
                }
                if loops.is_empty() {
                    return Err(err("a face has no loop"));
                }
                // the front texture's three pins: a point, then its (u, v), already scaled by the material's applied size
                let mut pins: Vec<(V3, [f64; 2])> = Vec::with_capacity(3);
                if has_uv {
                    for _ in 0..3 {
                        let p = c.v3()?;
                        pins.push((p, [c.float()?, c.float()?]));
                    }
                }
                let uv = if has_uv { Some(pins.as_slice()) } else { None };
                let outer = loops.remove(0);
                let mut flags = Flags { q, at: 0 };
                match b.open.as_mut() {
                    Some(open) => {
                        let w = match &mut b.def_writer {
                            Some(w) => w,
                            None => return Err(err("no definition section")),
                        };
                        let n = w.face(&mut open.maps, &outer, &loops, mat, layer, back, hidden, &mut flags, uv)?;
                        open.new_entities += n;
                    }
                    None => {
                        if b.geometry.is_none() {
                            return Err(err("the root geometry is not begun"));
                        }
                        let g = b.geometry.as_mut().unwrap();
                        let n = g.face(&mut b.root, &outer, &loops, mat, layer, back, hidden, &mut flags, uv)?;
                        b.root_new += n;
                        b.face_count += 1;
                    }
                }
            }
            // POLYLINE: closed, count (then the points)
            6 => {
                let closed = c.int()? != 0;
                let k = c.int()? as usize;
                let mut pts = Vec::with_capacity(k);
                for _ in 0..k {
                    pts.push(c.v3()?);
                }
                if k < 2 {
                    return Err(err("a polyline needs at least 2 points"));
                }
                match b.open.as_mut() {
                    Some(open) => {
                        let w = match &mut b.def_writer {
                            Some(w) => w,
                            None => return Err(err("no definition section")),
                        };
                        let n = w.polyline(&mut open.maps, &pts, closed, 0)?;
                        open.new_entities += n;
                    }
                    None => {
                        let g = match &mut b.geometry {
                            Some(g) => g,
                            None => return Err(err("the root geometry is not begun")),
                        };
                        let n = g.polyline(&mut b.root, &pts, closed, 0)?;
                        b.root_new += n;
                        b.face_count += 1;
                    }
                }
            }
            // ARC: segments, count (then the points, then centre, normal, xaxis, start, end, radius)
            7 => {
                let segments = c.int()?;
                let k = c.int()? as usize;
                let mut pts = Vec::with_capacity(k);
                for _ in 0..k {
                    pts.push(c.v3()?);
                }
                let center = c.v3()?;
                let normal = c.v3()?;
                let xaxis = c.v3()?;
                let start = c.float()?;
                let end = c.float()?;
                let radius = c.float()?;
                let params = ArcParams { center, normal, xaxis, start, end, radius, segments };
                match b.open.as_mut() {
                    Some(open) => {
                        let w = match &mut b.def_writer {
                            Some(w) => w,
                            None => return Err(err("no definition section")),
                        };
                        let n = w.arc(&mut open.maps, &pts, &params)?;
                        open.new_entities += n;
                    }
                    None => {
                        let g = match &mut b.geometry {
                            Some(g) => g,
                            None => return Err(err("the root geometry is not begun")),
                        };
                        let n = g.arc(&mut b.root, &pts, &params)?;
                        b.root_new += n;
                        b.face_count += 1;
                    }
                }
            }
            // INSTANCE / GROUP INSTANCE: definition, name, material, layer, hidden, guid (16), then the placement's floats
            8 | 9 => {
                let def = c.int()?;
                let name = c.int()?;
                let mat = b.material_slot(c.int()?)?;
                let layer = b.layer_slot(c.int()?)?;
                let hidden = c.int()? != 0;
                let guid = c.guid()?;
                let pl = c.placement(mat, layer, hidden)?;
                let group = code == 9;
                let rec_slot = match b.defs.get(def as usize) {
                    Some(d) => d.slot,
                    None => return Err(err("no such definition")),
                };
                let nm = name_at(name)?;
                let group_flag = b.defs[def as usize].group_flag;
                match b.open.as_mut() {
                    Some(open) => {
                        let w = match &mut b.def_writer {
                            Some(w) => w,
                            None => return Err(err("no definition section")),
                        };
                        w.instance_like(group, rec_slot, &nm, &pl, &guid);
                        if group {
                            if let Some(gf) = group_flag {
                                write_u32_at(&mut w.bytes, gf, 1)?;
                            }
                        }
                        open.new_entities += 1;
                    }
                    None => {
                        if b.geometry.is_none() {
                            return Err(err("the root geometry is not begun"));
                        }
                        if group {
                            if let Some(gf) = group_flag {
                                if let Some(w) = &mut b.def_writer {
                                    write_u32_at(&mut w.bytes, gf, 1)?;
                                }
                            }
                        }
                        let g = b.geometry.as_mut().unwrap();
                        g.instance_like(group, rec_slot, &nm, &pl, &guid);
                        b.root_new += 1;
                        b.face_count += 1;
                    }
                }
            }
            // ENSURE: the root geometry is begun, and the pending groups written into it: count, then each one's guid
            10 => {
                let n = c.int()? as usize;
                let mut guids = Vec::with_capacity(n);
                for _ in 0..n {
                    guids.push(c.guid()?);
                }
                b.ensure_geometry(&guids)?;
            }
            // TEXTURE: name, path, subtype (4 PNG, 1 JPEG), image's offset and length in `img`, its average colour (4), has
            // opacity (then the applied width, height and the opacity as floats)
            11 => {
                let name = c.int()?;
                let path = c.int()?;
                let subtype = c.int()?;
                let (off, len) = (c.int()? as usize, c.int()? as usize);
                let avg = [c.int()?, c.int()?, c.int()?, c.int()?];
                if avg.iter().any(|v| !(0..=255).contains(v)) {
                    return Err(err("a texture colour is out of range"));
                }
                let has = c.int()? != 0;
                let (width, height) = (c.float()?, c.float()?);
                let opacity = if has { Some(c.float()?) } else { None };
                if subtype != 4 && subtype != 1 {
                    return Err(err("a texture image that is not PNG or JPEG"));
                }
                let image = images.get(off..off + len).ok_or_else(|| err("a texture past the images"))?;
                let nm = name_at(name)?;
                let pth = name_at(path)?;
                b.add_texture(&nm, subtype, image, [avg[0] as u8, avg[1] as u8, avg[2] as u8, avg[3] as u8], &pth, width, height, opacity)?;
            }
            // POINT: layer, hidden, then the point's three floats (a guide point at the root)
            12 => {
                let layer = b.layer_slot(c.int()?)?;
                let hidden = c.int()? != 0;
                let p = c.v3()?;
                b.root_point(p, layer, hidden)?;
            }
            _ => return Err(err("an unknown stream op")),
        }
    }
    drop(c);
    // the root's vertex and edge maps are done with (the answer is made from the sections): freed before the file is written
    b.root = Maps::default();
    Ok(encoded(b.to_bytes()?))
}
