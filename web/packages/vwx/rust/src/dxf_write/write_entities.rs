//! The DXF writer's entities (write.ts), step for step: the Writer (its pairs as UTF-8 bytes, written once; a text cut in
//! the middle of a surrogate pair keeps its half as WTF-8, so it is written as the TypeScript writes it), start, sub, the ink pairs, and each entity writer that takes
//! a shape or a gathered piece: emit (every shape kind), polyline, spline, arc, text, mtext and textEntity, the hatches
//! (solid, pattern, gradient), the MESH and polyface mesh, the INSERTs and the VIEWPORT. dimension_entity and the lights
//! are in write_dims.rs. Nothing here reads a document: a caller passes the gathered shape and the writer's state.
//!
//! An unpaired surrogate in an input string can't be held in a Rust string: such an input is handed back to the TypeScript
//! (`to_typescript`), as are the shapes whose TypeScript would throw (a missing points list).

use crate::geometry::{edge_runs, hidden_edges};
use crate::dxf_write::write_geom::{aci_of, bent_loop, ellipse_frame_of, poly_mesh, round_rect_loop, smooth_spline, weight_of, Loop, PolyMesh};
use crate::dxf_write::write_text::{dxf_string_units, fit_text, mtext_text, norm_deg, Handles};
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;
use crate::bounds::arc_point;
use crate::text_lines::{text_baselines, TextBaselines};
use crate::types::{BBox, Pt, Shape};

/// The writer's result or the TypeScript's hand-off.
pub type R<T> = Result<T, String>;

/// An ellipse's outline in R12 is this many segments (write.ts's ELLIPSE_SEGMENTS).
const ELLIPSE_SEGMENTS: usize = 64;
/// MTEXT's text goes in pieces of this many UTF-16 units (write.ts's mtext).
const MTEXT_PIECE: usize = 250;

/// A pen as DXF writes it: its colour (0xRRGGBB), its weight in mils, when it has one, and its opacity in percent (NaN when
/// it has none, which is opaque) (write.ts's Ink).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Ink {
    pub rgb: f64,
    pub mils: Option<f64>,
    pub opacity: f64,
}

/// What a file after R12 needs as well (write.ts's Ctx): the version's name, the handle counter and the owner handle.
#[derive(Clone, Debug)]
pub struct Ctx {
    pub version: String,
    pub handles: Handles,
    pub owner: String,
    /// a layer of the file may be see-through, so an opaque object says that it is (see transparency_pair)
    pub clear_layers: bool,
}

/// The DXF writer (write.ts's Writer): the pairs written so far, as UTF-8 bytes (each pair is its code, a newline, its
/// value and a newline, which is what parts() joins), the pen of the object being written, whether it is paper space,
/// and the state of a file after R12 (None for R12).
///
/// The bytes are UTF-8 unless `lone`: a value given as UTF-16 units (pair_units) holding half of a surrogate pair (MTEXT's
/// pieces are cut by units) writes that half as WTF-8 (the three bytes UTF-8 would give its code point), so the pieces
/// read back as the TypeScript's lines, unit for unit. They were UTF-16 units until 2026-12-18 (opt-wire-raw): every
/// character was pushed as a unit, the lines copied into parts and then turned into UTF-8 for the wire, about a quarter
/// of operation 151's time in Chromium (a private sample's 2D drawing: push_text 11%, pair_scratch 6%, parts_into 6.5%).
#[derive(Clone, Debug)]
pub struct Writer {
    pub buf: Vec<u8>,
    /// where each line ends in `buf` (after its newline), so the pieces are cut as joinParts cuts the TypeScript's lines
    pub ends: Vec<usize>,
    /// whether `buf` holds a lone surrogate (as WTF-8), so is not UTF-8
    lone: bool,
    pub pen: Option<Ink>,
    pub paper: bool,
    pub ctx: Option<Ctx>,
    /// an R12 file (no ctx): its text is escaped as the file stores it (dxfModern.ts's escapesText, the Writer's r12)
    pub r12: bool,
    /// the text of the number being written, reused from pair to pair
    scratch: String,
}

impl Default for Writer {
    fn default() -> Writer {
        Writer::new(None, false)
    }
}

/// `if (x)` for a number: not 0, not NaN.
pub fn truthy_num(x: f64) -> bool {
    x != 0.0 && !x.is_nan()
}

/// `String(n)` for a number.
pub fn ns(n: f64) -> String {
    js::num_to_string(n)
}

impl Writer {
    pub fn new(ctx: Option<Ctx>, paper: bool) -> Writer {
        Writer { buf: Vec::new(), ends: Vec::new(), lone: false, pen: None, paper, ctx, r12: false, scratch: String::new() }
    }

    /// The same writer, for an R12 file's text (`str` escapes it as R12 stores it).
    pub fn with_r12(mut self, r12: bool) -> Writer {
        self.r12 = r12;
        self
    }

    /// `pair(code, value)`: the code and the value, each on a line.
    pub fn pair(&mut self, code: &str, value: &str) {
        self.push_text(code);
        self.end_line();
        self.push_text(value);
        self.end_line();
    }

    /// A text onto the pairs, as its bytes.
    #[inline]
    fn push_text(&mut self, text: &str) {
        self.buf.extend_from_slice(text.as_bytes());
    }

    /// UTF-16 units onto the pairs as UTF-8, a lone surrogate as WTF-8 (setting `lone`).
    fn push_units(&mut self, units: &[u16]) {
        let mut i = 0;
        while i < units.len() {
            let u = units[i];
            if u < 0x80 {
                self.buf.push(u as u8);
                i += 1;
            } else if u < 0x800 {
                self.buf.extend_from_slice(&[0xC0 | (u >> 6) as u8, 0x80 | (u & 0x3F) as u8]);
                i += 1;
            } else if (0xD800..0xDC00).contains(&u) && units.get(i + 1).is_some_and(|&lo| (0xDC00..0xE000).contains(&lo)) {
                let cp = 0x10000 + ((u32::from(u) - 0xD800) << 10) + (u32::from(units[i + 1]) - 0xDC00);
                self.buf.extend_from_slice(&[0xF0 | (cp >> 18) as u8, 0x80 | ((cp >> 12) & 0x3F) as u8, 0x80 | ((cp >> 6) & 0x3F) as u8, 0x80 | (cp & 0x3F) as u8]);
                i += 2;
            } else {
                if (0xD800..0xE000).contains(&u) {
                    self.lone = true;
                }
                self.buf.extend_from_slice(&[0xE0 | (u >> 12) as u8, 0x80 | ((u >> 6) & 0x3F) as u8, 0x80 | (u & 0x3F) as u8]);
                i += 1;
            }
        }
    }

    /// `pair(code, num(v))`, with the number's text written straight into the pairs.
    pub fn pair_num(&mut self, code: &str, v: f64) {
        self.scratch.clear();
        crate::dxf_write::write_text::push_num(&mut self.scratch, v);
        self.pair_scratch(code);
    }

    /// `pair(code, ns(v))` (String(v)), with the text written straight into the pairs.
    pub fn pair_ns(&mut self, code: &str, v: f64) {
        self.scratch.clear();
        js::push_num(&mut self.scratch, v);
        self.pair_scratch(code);
    }

    /// `pair(code, format!("{:X}", n))`: a handle, written with no string of its own.
    pub fn pair_hex(&mut self, code: &str, n: u64) {
        use std::fmt::Write as _;
        self.scratch.clear();
        let _ = write!(self.scratch, "{:X}", n);
        self.pair_scratch(code);
    }

    /// `pair(code, precise_num(v))`, with the text written straight into the pairs.
    pub fn pair_precise(&mut self, code: &str, v: f64) {
        self.scratch.clear();
        crate::dxf_write::write_text::push_precise(&mut self.scratch, v);
        self.pair_scratch(code);
    }

    /// the code, and the number text in `scratch` (ASCII), each on a line
    fn pair_scratch(&mut self, code: &str) {
        self.push_text(code);
        self.end_line();
        self.buf.extend_from_slice(self.scratch.as_bytes());
        self.end_line();
    }

    /// `pair(code, value)` for a value in UTF-16 units (a text that may hold a half surrogate pair).
    pub fn pair_units(&mut self, code: &str, value: &[u16]) {
        self.push_text(code);
        self.end_line();
        self.push_units(value);
        self.end_line();
    }

    #[inline]
    fn end_line(&mut self) {
        self.buf.push(10);
        self.ends.push(self.buf.len());
    }

    /// `append(other)`: another writer's lines after these, as they are.
    pub fn append(&mut self, other: &Writer) {
        let base = self.buf.len();
        self.buf.extend_from_slice(&other.buf);
        self.ends.extend(other.ends.iter().map(|e| e + base));
        self.lone |= other.lone;
    }

    /// `parts()`: the lines as pieces, each about 16M UTF-16 units at most (joinParts with a newline after each line), each
    /// a string (or UTF-16 units where it holds a lone surrogate). A piece of the TypeScript's lines is the same run of
    /// this buffer.
    pub fn parts(&self) -> Vec<Value> {
        self.part_ranges().into_iter().map(|r| self.piece(r)).collect()
    }

    /// The text of a run of the pairs, as the TypeScript's string of it.
    pub fn piece(&self, r: std::ops::Range<usize>) -> Value {
        let bytes = &self.buf[r];
        if !self.lone {
            // SAFETY: without a lone surrogate the buffer is UTF-8 (push_text, pair_scratch and push_units write only
            // that), and every run cut here starts and ends at a line's end, between characters
            return Value::Str(unsafe { String::from_utf8_unchecked(bytes.to_vec()) });
        }
        js::string_from_utf16(&units_of_wtf8(bytes))
    }

    /// Where each of `parts()`'s pieces lies in `buf`: lines up to about 16M UTF-16 units a piece. A piece's units are
    /// never more than its bytes, so pairs of fewer bytes than that are one piece, with no line counted.
    pub fn part_ranges(&self) -> Vec<std::ops::Range<usize>> {
        const PART_CHARS: usize = 16 * 1024 * 1024;
        let n = self.ends.len();
        if n == 0 {
            return Vec::new();
        }
        if self.buf.len() < PART_CHARS {
            return vec![0..self.buf.len()];
        }
        let mut out = Vec::new();
        let mut from = 0usize;
        let mut chars = 0usize;
        for i in 0..n {
            let start = if i == 0 { 0 } else { self.ends[i - 1] };
            chars += units_in_wtf8(&self.buf[start..self.ends[i]]);
            if chars >= PART_CHARS || i == n - 1 {
                let from_start = if from == 0 { 0 } else { self.ends[from - 1] };
                out.push(from_start..self.ends[i]);
                from = i + 1;
                chars = 0;
            }
        }
        out
    }

    /// `str(s)`: group 1 text as this file stores it (fitText after R12, else dxfString), in UTF-16 units.
    pub fn str(&self, s: &str) -> Vec<u16> {
        match &self.ctx {
            Some(c) => fit_text(s, &c.version).encode_utf16().collect(),
            None if self.r12 => fit_text(s, "r12").encode_utf16().collect(),
            None => {
                let units: Vec<u16> = s.encode_utf16().collect();
                dxf_string_units(&units)
            }
        }
    }

    /// The pairs as the text the TypeScript's parts() joins to: a string, or UTF-16 units where it holds a lone surrogate.
    pub fn text(&self) -> Value {
        self.piece(0..self.buf.len())
    }
}

/// How many UTF-16 units WTF-8 bytes hold: one a character, two for one of four bytes.
fn units_in_wtf8(bytes: &[u8]) -> usize {
    bytes.iter().map(|&b| usize::from(b & 0xC0 != 0x80) + usize::from(b >= 0xF0)).sum()
}

/// WTF-8 bytes (push_units's) back as UTF-16 units.
fn units_of_wtf8(bytes: &[u8]) -> Vec<u16> {
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let b = bytes[i];
        if b < 0x80 {
            out.push(u16::from(b));
            i += 1;
        } else if b < 0xE0 {
            out.push((u16::from(b & 0x1F) << 6) | u16::from(bytes[i + 1] & 0x3F));
            i += 2;
        } else if b < 0xF0 {
            out.push((u16::from(b & 0x0F) << 12) | (u16::from(bytes[i + 1] & 0x3F) << 6) | u16::from(bytes[i + 2] & 0x3F));
            i += 3;
        } else {
            let cp = (u32::from(b & 0x07) << 18) | (u32::from(bytes[i + 1] & 0x3F) << 12) | (u32::from(bytes[i + 2] & 0x3F) << 6) | u32::from(bytes[i + 3] & 0x3F);
            let c = cp - 0x10000;
            out.push(0xD800 + (c >> 10) as u16);
            out.push(0xDC00 + (c & 0x3FF) as u16);
            i += 4;
        }
    }
    out
}

/// inkPairs: the colour (62, the nearest index colour) and, from 2000 on, the exact colour (420) and the weight (370).
pub fn ink_pairs(w: &mut Writer, ink: Ink) {
    w.pair_ns("62", aci_of(ink.rgb));
    if w.ctx.is_some() {
        w.pair_ns("420", ink.rgb);
        if let Some(mils) = ink.mils {
            w.pair_ns("370", weight_of(mils));
        }
    }
}

/// The least alpha a transparency is written with: AutoCAD's most is 90%.
const LEAST_ALPHA: f64 = 25.0;

/// transparencyPair: an entity's transparency (440, from 2004 on: 0x02000000 with the alpha in its low byte), when it is
/// not opaque. In a file with a see-through layer an opaque one is written too (255), or it would take its layer's. A
/// layer's is extended data, so layer_ink leaves its pen's out.
fn transparency_pair(w: &mut Writer, opacity: f64) {
    let Some(ctx) = w.ctx.as_ref() else { return };
    if js::to_number(&ctx.version) < 2004.0 {
        return;
    }
    let clear_layers = ctx.clear_layers;
    if opacity < 100.0 {
        w.pair_ns("440", 33554432.0 + f64::max(LEAST_ALPHA, (255.0 * opacity / 100.0).floor()));
    } else if clear_layers {
        w.pair("440", "33554687");
    }
}

/// layerTransparency (write.ts): a see-through layer's AcCmTransparency extended data from 2004 on, 1071 with the alpha the
/// way an object's 440 has it. A missing opacity (NaN) is opaque, as is one of 100 or more, and gets none.
pub fn layer_transparency(w: &mut Writer, ink: Option<Ink>) {
    let modern = w.ctx.as_ref().is_some_and(|c| js::to_number(&c.version) >= 2004.0);
    let Some(opacity) = ink.map(|i| i.opacity) else { return };
    if opacity < 100.0 && modern {
        w.pair("1001", "AcCmTransparency");
        w.pair_ns("1071", 33554432.0 + f64::max(LEAST_ALPHA, (255.0 * opacity / 100.0).floor()));
    }
}

/// layerInk: an entity's ink when it has one, else the layer's colour 7.
pub fn layer_ink(w: &mut Writer, ink: Option<Ink>) {
    match ink {
        Some(i) => ink_pairs(w, i),
        None => w.pair("62", "7"),
    }
}

/// A subclass marker (group 100), which only a file after R12 has.
pub fn sub(w: &mut Writer, name: &str) {
    if w.ctx.is_some() {
        w.pair("100", name);
    }
}

/// start: an entity's type, its handle and owner (after R12), its layer, its line type, its pen and its subclass.
pub fn start(w: &mut Writer, typ: &str, layer: &str, ltype: Option<&str>, subclass: Option<&str>) {
    w.pair("0", typ);
    if w.ctx.is_some() {
        // the handle is written in hex with no string of its own, and the owner is taken out of the context for the
        // pairs and put back (the same text, with no clone per entity)
        let handle = w.ctx.as_mut().map(|c| c.handles.next_num()).unwrap_or(0);
        let owner = w.ctx.as_mut().map(|c| std::mem::take(&mut c.owner)).unwrap_or_default();
        w.pair_hex("5", handle);
        w.pair("330", &owner);
        w.pair("100", "AcDbEntity");
        if w.paper {
            w.pair("67", "1");
        }
        if let Some(c) = w.ctx.as_mut() {
            c.owner = owner;
        }
    }
    w.pair("8", layer);
    if let Some(lt) = ltype {
        w.pair("6", lt);
    }
    if let Some(ink) = w.pen {
        ink_pairs(w, ink);
        transparency_pair(w, ink.opacity);
    }
    if let Some(name) = subclass {
        sub(w, name);
    }
}

/// The points a shape has; a shape without them is the TypeScript's TypeError, so it is handed over.
fn points_of(s: &Shape) -> R<&[Pt]> {
    s.points.as_deref().ok_or_else(|| to_typescript("a shape without points"))
}

/// An optional pen-less writer step: the entity writers that return whether they wrote anything.
/// emit: writes one entity for a shape (every kind it takes). Returns false when nothing was written.
pub fn emit(w: &mut Writer, s: &Shape, layer: &str, ltype: Option<&str>) -> R<bool> {
    match s.kind.as_str() {
        "locus" => {
            let p = match points_of(s)?.first() {
                Some(p) => *p,
                None => return Ok(false),
            };
            start(w, "POINT", layer, None, Some("AcDbPoint"));
            w.pair_num("10", p.x);
            w.pair_num("20", p.y);
            w.pair("30", "0");
            Ok(true)
        }
        "line" => {
            let pts = points_of(s)?;
            if pts.len() < 2 {
                return Ok(false);
            }
            line(w, pts[0], pts[1], layer, ltype);
            Ok(true)
        }
        "rect" => outline(w, s, layer, ltype),
        "polygon" => {
            // a rounded rectangle is its outline with a quarter-turn bulge at each corner, where its corners are round
            let rr = match &s.round_rect {
                Some(r) => round_rect_loop(&r.corners, r.rx, r.ry),
                None => None,
            };
            if let Some(l) = rr {
                return polyline(w, &l.points, true, layer, ltype, Some(&l.bulges));
            }
            outline(w, s, layer, ltype)
        }
        "polyline" => {
            // a smooth open polyline is one spline from 2000 on; R12 and the curves a spline can't say are bulges
            if w.ctx.is_some() && s.hidden.is_none() {
                if let Some((control, knots)) = smooth_spline(s) {
                    spline(w, &control, 2.0, &knots, layer, ltype);
                    return Ok(true);
                }
            }
            outline(w, s, layer, ltype)
        }
        "arc" => arc(w, s, layer, ltype),
        "text" => text(w, s, layer),
        _ => Ok(false),
    }
}

fn line(w: &mut Writer, a: Pt, b: Pt, layer: &str, ltype: Option<&str>) {
    start(w, "LINE", layer, ltype, Some("AcDbLine"));
    w.pair_num("10", a.x);
    w.pair_num("20", a.y);
    w.pair("30", "0");
    w.pair_num("11", b.x);
    w.pair_num("21", b.y);
    w.pair("31", "0");
}

/// outline: an outline as the pen draws it, its bends as bulges. Where some edges are not drawn (the joins between a hatch's
/// strokes, the edge that joins a hole to its outline), each run between them is an entity of its own; with none drawn there
/// is nothing to write, which leaves nothing out.
fn outline(w: &mut Writer, s: &Shape, layer: &str, ltype: Option<&str>) -> R<bool> {
    let pts = points_of(s)?;
    if let Some(hidden) = hidden_edges(s) {
        for (run, ring) in edge_runs(pts, &hidden, s.closed) {
            if run.len() == 2 {
                line(w, run[0], run[1], layer, ltype);
            } else {
                polyline(w, &run, ring, layer, ltype, None)?;
            }
        }
        return Ok(true);
    }
    match if s.kind == "polyline" { bent_loop(s) } else { None } {
        Some(l) => polyline(w, &l.points, s.closed, layer, ltype, Some(&l.bulges)),
        None => polyline(w, pts, s.closed, layer, ltype, None),
    }
}

/// A polyline. `bulges`, when given, is the arc on each edge leaving a vertex (0 for a straight edge): LWPOLYLINE's
/// 42, or a VERTEX's 42 in R12.
pub fn polyline(w: &mut Writer, pts: &[Pt], closed: bool, layer: &str, ltype: Option<&str>, bulges: Option<&[f64]>) -> R<bool> {
    if pts.len() < 2 {
        return Ok(false);
    }
    let bulge = |i: usize| -> Option<f64> { bulges.and_then(|b| b.get(i).copied()).filter(|&x| truthy_num(x)) };
    if w.ctx.is_some() {
        // a file after R12 has LWPOLYLINE: its vertex count, its flags, then one 10/20 pair per vertex (and its bulge)
        start(w, "LWPOLYLINE", layer, ltype, Some("AcDbPolyline"));
        w.pair_ns("90", pts.len() as f64);
        w.pair("70", if closed { "1" } else { "0" });
        for (i, p) in pts.iter().enumerate() {
            w.pair_num("10", p.x);
            w.pair_num("20", p.y);
            if let Some(b) = bulge(i) {
                w.pair_num("42", b);
            }
        }
        return Ok(true);
    }
    start(w, "POLYLINE", layer, ltype, None);
    w.pair("66", "1");
    w.pair("10", "0");
    w.pair("20", "0");
    w.pair("30", "0");
    w.pair("70", if closed { "1" } else { "0" });
    for (i, p) in pts.iter().enumerate() {
        w.pair("0", "VERTEX");
        w.pair("8", layer);
        w.pair_num("10", p.x);
        w.pair_num("20", p.y);
        w.pair("30", "0");
        if let Some(b) = bulge(i) {
            w.pair_num("42", b);
        }
    }
    w.pair("0", "SEQEND");
    w.pair("8", layer);
    Ok(true)
}

/// raisedEntity: a 3D locus or 3D polygon at its points' heights: a POINT, or a 3D POLYLINE (flag 8) with a VERTEX (flag 32)
/// for each point. A line that ends where it starts is a closed one (a contour, which is no face), without its last point.
pub fn raised_entity(w: &mut Writer, s: &Shape, z: &[f64], layer: &str, ltype: Option<&str>) -> R<bool> {
    let pts = points_of(s)?;
    if s.kind == "locus" {
        start(w, "POINT", layer, None, Some("AcDbPoint"));
        w.pair_num("10", pts[0].x);
        w.pair_num("20", pts[0].y);
        w.pair_num("30", z[0]);
        return Ok(true);
    }
    if pts.len() < 2 {
        return Ok(false);
    }
    let last = pts.len() - 1;
    let ring = !s.closed && last > 2 && pts[0].x == pts[last].x && pts[0].y == pts[last].y && z[0] == z[last];
    start(w, "POLYLINE", layer, ltype, Some("AcDb3dPolyline"));
    w.pair("66", "1");
    w.pair("10", "0");
    w.pair("20", "0");
    w.pair("30", "0");
    w.pair("70", if s.closed || ring { "9" } else { "8" });
    for (p, &h) in pts.iter().zip(z).take(if ring { last } else { pts.len() }) {
        start(w, "VERTEX", layer, None, Some("AcDbVertex"));
        sub(w, "AcDb3dPolylineVertex");
        w.pair_num("10", p.x);
        w.pair_num("20", p.y);
        w.pair_num("30", h);
        w.pair("70", "32");
    }
    start(w, "SEQEND", layer, None, None);
    Ok(true)
}

/// A HATCH's boundary loops (91 and each loop), shared by the solid, pattern and gradient HATCHes.
pub fn boundary(w: &mut Writer, loops: &[Loop]) {
    w.pair_ns("91", loops.len() as f64);
    for l in loops {
        // a polyline path (92 bit 2) that is external (bit 1), outermost (bit 16) for the outline; 72 says it has bulges
        w.pair("92", if l.outer { "19" } else { "3" });
        w.pair("72", "1");
        w.pair("73", "1");
        w.pair_ns("93", l.points.len() as f64);
        for (i, p) in l.points.iter().enumerate() {
            w.pair_num("10", p.x);
            w.pair_num("20", p.y);
            w.pair_num("42", l.bulges.get(i).copied().unwrap_or(0.0));
        }
    }
}

/// The HATCH's first groups after its subclass: the extrusion's origin and normal.
fn hatch_head(w: &mut Writer) {
    w.pair("10", "0");
    w.pair("20", "0");
    w.pair("30", "0");
    w.pair("210", "0");
    w.pair("220", "0");
    w.pair("230", "1");
}

/// A solid-filled HATCH (from 2000 on): its boundary loops as polyline paths with their bulges (the outermost is the outline).
pub fn hatch(w: &mut Writer, loops: &[Loop], layer: &str) {
    start(w, "HATCH", layer, None, Some("AcDbHatch"));
    hatch_head(w);
    w.pair("2", "SOLID");
    w.pair("70", "1");
    w.pair("71", "0");
    boundary(w, loops);
    // no pattern (75 normal style), a predefined pattern (76 1, which SOLID is), and no seed points
    w.pair("75", "0");
    w.pair("76", "1");
    w.pair("98", "0");
}

/// A HATCH drawn with one line family of a named hatch (from 2000 on): a user-defined pattern (76 0).
pub fn pattern_hatch(w: &mut Writer, loops: &[Loop], layer: &str, name: &str, line: &PatternLine) {
    start(w, "HATCH", layer, None, Some("AcDbHatch"));
    hatch_head(w);
    w.pair("2", name);
    w.pair("70", "0");
    w.pair("71", "0");
    boundary(w, loops);
    w.pair("75", "0");
    w.pair("76", "0");
    w.pair("52", "0");
    w.pair("41", "1");
    w.pair("77", "0");
    w.pair("78", "1");
    w.pair_precise("53", line.angle);
    w.pair_precise("43", line.base.x);
    w.pair_precise("44", line.base.y);
    w.pair_precise("45", line.offset.x);
    w.pair_precise("46", line.offset.y);
    w.pair_ns("79", line.dashes.len() as f64);
    for d in &line.dashes {
        w.pair_precise("49", *d);
    }
    w.pair("98", "0");
}

/// A pattern line of a hatch (dxfHatch.ts's PatternLineDxf): its angle in degrees, base, offset and dashes.
#[derive(Clone, Debug, PartialEq)]
pub struct PatternLine {
    pub angle: f64,
    pub base: Pt,
    pub offset: Pt,
    pub dashes: Vec<f64>,
}

/// A gradient HATCH's fields (dxfHatch.ts's DxfGradient): its name, its angle and the two colours as 0xRRGGBB.
#[derive(Clone, Debug, PartialEq)]
pub struct Gradient {
    pub name: String,
    pub angle: f64,
    pub rgb1: f64,
    pub rgb2: f64,
}

/// A HATCH with a gradient (from 2004 on): 450 1 for a gradient, 452 0 for its two colours (453 2), each colour at 463 0
/// or 1 with its index (63) and its exact colour (421), its angle in radians (460), and its name (470).
pub fn gradient_hatch(w: &mut Writer, loops: &[Loop], layer: &str, g: &Gradient) {
    start(w, "HATCH", layer, None, Some("AcDbHatch"));
    hatch_head(w);
    w.pair("2", "SOLID");
    w.pair("70", "1");
    w.pair("71", "0");
    boundary(w, loops);
    w.pair("75", "0");
    w.pair("76", "1");
    w.pair("98", "0");
    // the gradient's groups come last in the entity, after the seed points, as AutoCAD writes them
    w.pair("450", "1");
    w.pair("451", "0");
    w.pair_precise("460", g.angle);
    w.pair("461", "0");
    w.pair("452", "0");
    w.pair("453", "2");
    w.pair("463", "0");
    w.pair_ns("63", aci_of(g.rgb1));
    w.pair_ns("421", g.rgb1);
    w.pair("463", "1");
    w.pair_ns("63", aci_of(g.rgb2));
    w.pair_ns("421", g.rgb2);
    w.pair("470", &g.name);
}

/// A 3D piece as a MESH (from 2010: its shared corners and faces, in a subdivision cage of level 0), or before that
/// as a polyface mesh: a POLYLINE with flag 64, a VERTEX per corner (flags 192) and a face record per triangle.
pub fn mesh_entity(w: &mut Writer, m: &PolyMesh, layer: &str) {
    let count = m.xyz.len() / 3;
    if let Some(c) = &w.ctx {
        if js::to_number(&c.version) >= 2010.0 {
            start(w, "MESH", layer, None, Some("AcDbSubDMesh"));
            w.pair("71", "2");
            w.pair("72", "0");
            w.pair("91", "0");
            w.pair_ns("92", count as f64);
            for i in (0..m.xyz.len()).step_by(3) {
                w.pair_num("10", m.xyz[i]);
                w.pair_num("20", m.xyz[i + 1]);
                w.pair_num("30", m.xyz[i + 2]);
            }
            // the face list: each face as its size (3) and its corners, the whole list's length first
            w.pair_ns("93", 4.0 * m.faces.len() as f64);
            for f in &m.faces {
                w.pair("90", "3");
                w.pair_ns("90", f[0]);
                w.pair_ns("90", f[1]);
                w.pair_ns("90", f[2]);
            }
            // no edges and no creases are listed: their counts (94, 95) are 0
            w.pair("94", "0");
            w.pair("95", "0");
            return;
        }
    }
    let poly_sub = if w.ctx.is_some() { Some("AcDbPolyFaceMesh") } else { None };
    start(w, "POLYLINE", layer, None, poly_sub);
    w.pair("66", "1");
    w.pair("10", "0");
    w.pair("20", "0");
    w.pair("30", "0");
    w.pair("70", "64");
    w.pair_ns("71", count as f64);
    w.pair_ns("72", m.faces.len() as f64);
    for i in (0..m.xyz.len()).step_by(3) {
        start(w, "VERTEX", layer, None, Some("AcDbVertex"));
        sub(w, "AcDbPolyFaceMeshVertex");
        w.pair_num("10", m.xyz[i]);
        w.pair_num("20", m.xyz[i + 1]);
        w.pair_num("30", m.xyz[i + 2]);
        w.pair("70", "192");
    }
    for f in &m.faces {
        start(w, "VERTEX", layer, None, Some("AcDbFaceRecord"));
        w.pair("10", "0");
        w.pair("20", "0");
        w.pair("30", "0");
        w.pair("70", "128");
        w.pair_ns("71", f[0] + 1.0);
        w.pair_ns("72", f[1] + 1.0);
        w.pair_ns("73", f[2] + 1.0);
    }
    start(w, "SEQEND", layer, None, None);
}

/// A smooth open polyline as a SPLINE (from 2000 on): its degree, its knots and its control points (smoothSpline). A
/// planar spline (70 bit 3 is 8) with no weights.
pub fn spline(w: &mut Writer, control: &[Pt], degree: f64, knots: &[f64], layer: &str, ltype: Option<&str>) {
    start(w, "SPLINE", layer, ltype, Some("AcDbSpline"));
    w.pair("210", "0");
    w.pair("220", "0");
    w.pair("230", "1");
    w.pair("70", "8");
    w.pair_ns("71", degree);
    w.pair_ns("72", knots.len() as f64);
    w.pair_ns("73", control.len() as f64);
    w.pair("74", "0");
    for k in knots {
        w.pair_num("40", *k);
    }
    for p in control {
        w.pair_num("10", p.x);
        w.pair_num("20", p.y);
        w.pair("30", "0");
    }
}

/// An arc, circle, ellipse or elliptical arc, as each version writes it (R12 approximates an elliptical arc by a polyline).
pub fn arc(w: &mut Writer, s: &Shape, layer: &str, ltype: Option<&str>) -> R<bool> {
    let c = match s.center {
        Some(c) => c,
        None => return Ok(false),
    };
    let (rx0, ry0) = match (s.rx, s.ry) {
        (Some(a), Some(b)) => (a, b),
        _ => return Ok(false),
    };
    let rx = rx0.abs();
    let ry = ry0.abs();
    let a0 = s.start_angle.unwrap_or(0.0);
    let sweep = s.sweep_angle.unwrap_or(0.0);
    if sweep == 0.0 {
        return Ok(false);
    }
    let full = sweep.abs() >= 360.0;
    let circular = (rx - ry).abs() <= 1e-6 * js::max(js::max(rx, ry), 1.0);

    if circular && full {
        start(w, "CIRCLE", layer, ltype, Some("AcDbCircle"));
        w.pair_num("10", c.x);
        w.pair_num("20", c.y);
        w.pair("30", "0");
        w.pair_num("40", rx);
        return Ok(true);
    }
    if circular {
        // DXF ARCs run counter-clockwise from start to end, so a negative sweep is written reversed.
        let lo = if sweep > 0.0 { a0 } else { a0 + sweep };
        let hi = lo + sweep.abs();
        start(w, "ARC", layer, ltype, Some("AcDbCircle"));
        w.pair_num("10", c.x);
        w.pair_num("20", c.y);
        w.pair("30", "0");
        w.pair_num("40", rx);
        sub(w, "AcDbArc");
        w.pair_num("50", norm_deg(lo));
        w.pair_num("51", norm_deg(hi));
        return Ok(true);
    }
    if w.ctx.is_some() && js::min(rx, ry) > 0.0 {
        // a file after R12 has ELLIPSE, which takes the major axis, the ratio and the parameters in radians
        let f = ellipse_frame_of(rx, ry, a0, sweep, full);
        start(w, "ELLIPSE", layer, ltype, Some("AcDbEllipse"));
        w.pair_num("10", c.x);
        w.pair_num("20", c.y);
        w.pair("30", "0");
        w.pair_num("11", f.major.x);
        w.pair_num("21", f.major.y);
        w.pair("31", "0");
        w.pair_num("40", f.ratio);
        w.pair_num("41", f.start);
        w.pair_num("42", f.end);
        return Ok(true);
    }
    // R12 has no elliptical arc: approximate it with a polyline (closed when the ellipse is complete).
    let total = if full { js::sign(sweep) * 360.0 } else { sweep };
    let count = if full { ELLIPSE_SEGMENTS } else { ELLIPSE_SEGMENTS + 1 };
    let mut pts: Vec<Pt> = Vec::with_capacity(count);
    for i in 0..count {
        pts.push(arc_point(c, rx, ry, a0 + (total * i as f64) / ELLIPSE_SEGMENTS as f64));
    }
    polyline(w, &pts, full, layer, ltype, None)
}

/// A text shape: one TEXT per line (or one MTEXT from 2000 on for several lines with an anchor), or the TEXT of its box.
pub fn text(w: &mut Writer, s: &Shape, layer: &str) -> R<bool> {
    if let Some(laid) = text_baselines(s) {
        // a text with several lines is one MTEXT from 2000 on
        if w.ctx.is_some() && laid.lines.len() > 1 && s.anchor.is_some() {
            return mtext(w, s, &laid, layer);
        }
        // R12 TEXT: height is the cap height (about 0.72 of the em); a justified line is placed by its alignment point
        // (11/21) with 72 = 1 centre, 2 right.
        let just = if laid.h_align == 2.0 {
            1
        } else if laid.h_align == 3.0 {
            2
        } else {
            0
        };
        let mut emitted = false;
        for line in &laid.lines {
            let value = w.str(&line.text);
            if value.is_empty() {
                continue;
            }
            text_entity(w, layer, line.at, laid.size * 0.72, &value, laid.angle, just);
            emitted = true;
        }
        return Ok(emitted);
    }
    let b: &BBox = match &s.bbox {
        Some(b) => b,
        None => return Ok(false),
    };
    let text = match &s.text {
        Some(t) if !t.is_empty() => t,
        _ => return Ok(false),
    };
    let h0 = b.y1 - b.y0;
    let h = if h0 == 0.0 || h0.is_nan() { 1.0 } else { h0 };
    let lines = js::split_lines(text);
    let size = (h / js::max(1.0, lines.len() as f64)) * 0.8;
    let mut emitted = false;
    // First line sits at the top of the box, as in svg.py; later lines step down by one size.
    for (i, raw) in lines.iter().enumerate() {
        let value = w.str(raw);
        if value.is_empty() {
            continue;
        }
        let at = Pt { x: b.x0, y: b.y1 - size * (i as f64 + 1.0) };
        text_entity(w, layer, at, size, &value, 0.0, 0);
        emitted = true;
    }
    Ok(emitted)
}

/// A several-line text as one MTEXT (from 2000 on), its lines joined by \P, its attachment point at the anchor.
pub fn mtext(w: &mut Writer, s: &Shape, laid: &TextBaselines, layer: &str) -> R<bool> {
    let at = match s.anchor {
        Some(a) if laid.lines.iter().any(|l| !l.text.is_empty()) => a,
        _ => return Ok(false),
    };
    let version = w.ctx.as_ref().map(|c| c.version.clone()).unwrap_or_default();
    // a top, middle or bottom row (1 to 3) by the vertical alignment; Rodeo's 1 and 2 are the top
    let v_align = s.v_align.unwrap_or(1.0);
    let row = if v_align == 3.0 {
        2.0
    } else if v_align >= 4.0 {
        3.0
    } else {
        1.0
    };
    let column = if laid.h_align == 2.0 {
        2.0
    } else if laid.h_align == 3.0 {
        3.0
    } else {
        1.0
    };
    let body: String = laid.lines.iter().map(|l| mtext_text(&l.text, &version)).collect::<Vec<String>>().join("\\P");
    let units: Vec<u16> = body.encode_utf16().collect();
    let pieces: Vec<&[u16]> = units.chunks(MTEXT_PIECE).collect();
    start(w, "MTEXT", layer, None, Some("AcDbMText"));
    w.pair_num("10", at.x);
    w.pair_num("20", at.y);
    w.pair("30", "0");
    w.pair_num("40", laid.size * 0.72);
    w.pair("41", "0");
    w.pair_ns("71", (row - 1.0) * 3.0 + column);
    w.pair("72", "1");
    let last = pieces.len().saturating_sub(1);
    for (i, p) in pieces.iter().enumerate() {
        if i < last {
            w.pair_units("3", p);
        } else {
            w.pair_units("1", p);
        }
    }
    let rad = (laid.angle * std::f64::consts::PI) / 180.0;
    w.pair_num("11", js::cos(rad));
    w.pair_num("21", js::sin(rad));
    w.pair("31", "0");
    Ok(true)
}

/// One TEXT entity. A file after R12 always gives the alignment point and repeats the subclass marker after it.
pub fn text_entity(w: &mut Writer, layer: &str, at: Pt, size: f64, value: &[u16], angle: f64, just: u32) {
    start(w, "TEXT", layer, None, Some("AcDbText"));
    w.pair_num("10", at.x);
    w.pair_num("20", at.y);
    w.pair("30", "0");
    w.pair_num("40", size);
    w.pair_units("1", value);
    if truthy_num(angle) {
        w.pair_num("50", angle);
    }
    if just != 0 {
        w.pair_ns("72", just as f64);
    }
    if just != 0 || w.ctx.is_some() {
        w.pair_num("11", at.x);
        w.pair_num("21", at.y);
        w.pair("31", "0");
    }
    sub(w, "AcDbText");
}

/// A MESH of a 3D piece: its triangles as a polyface mesh, in its colour and opacity, 0 to 1 (write.ts's mesh3d).
pub fn mesh3d(w: &mut Writer, rgb: f64, opacity: f64, triangles: &[f32], layer: &str) {
    w.pen = Some(Ink { rgb, mils: None, opacity: opacity * 100.0 });
    mesh_entity(w, &poly_mesh(triangles), layer);
    w.pen = None;
}

/// An INSERT of a block on a layer: the layer's name, the block's name and where it sits.
pub fn insert(w: &mut Writer, name: &str, layer: &str, at: &InsertAt) {
    start(w, "INSERT", layer, None, Some("AcDbBlockReference"));
    w.pair("2", name);
    w.pair_precise("10", at.x);
    w.pair_precise("20", at.y);
    w.pair("30", "0");
    w.pair_precise("41", at.sx);
    w.pair_precise("42", at.sy);
    w.pair("43", "1");
    w.pair_precise("50", at.rot);
}

/// A 3D INSERT of a block: its insertion point in its object coordinate system, its three scales, its turn and its extrusion.
pub fn insert3(w: &mut Writer, name: &str, layer: &str, at: &Insert3D) {
    w.pen = None;
    start(w, "INSERT", layer, None, Some("AcDbBlockReference"));
    w.pair("2", name);
    w.pair_precise("10", at.at.x);
    w.pair_precise("20", at.at.y);
    w.pair_precise("30", at.at.z);
    w.pair_precise("41", at.sx);
    w.pair_precise("42", at.sy);
    w.pair_precise("43", at.sz);
    w.pair_precise("50", at.rot);
    w.pair_precise("210", at.ext.x);
    w.pair_precise("220", at.ext.y);
    w.pair_precise("230", at.ext.z);
}

/// An INSERT's placement in 2D (dxfBlocks.ts's InsertAt).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct InsertAt {
    pub x: f64,
    pub y: f64,
    pub sx: f64,
    pub sy: f64,
    pub rot: f64,
}

/// An INSERT's placement in 3D (dxfBlocks.ts's Insert3D).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Insert3D {
    pub at: Pt3,
    pub ext: Pt3,
    pub sx: f64,
    pub sy: f64,
    pub sz: f64,
    pub rot: f64,
}

/// A point in 3D.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Pt3 {
    pub x: f64,
    pub y: f64,
    pub z: f64,
}

/// The fields a VIEWPORT entity on a layout's paper is written from (write.ts's ViewportSpec).
#[derive(Clone, Debug, PartialEq)]
pub struct ViewportSpec {
    pub id: f64,
    pub centre: Pt,
    pub width: f64,
    pub height: f64,
    pub at: Pt,
    pub twist: f64,
    pub view_height: f64,
    pub frozen: Vec<String>,
    /// the handle of its clip outline on the paper (340), when cropped to a shape
    pub clip: Option<String>,
}

/// A VIEWPORT entity on a layout's paper. It looks from above, turned by its twist, so a plan viewport is a plan.
pub fn viewport_entity(w: &mut Writer, v: &ViewportSpec) {
    w.pen = None; // a viewport has no pen of its own
    start(w, "VIEWPORT", "0", None, Some("AcDbViewport"));
    w.pair_num("10", v.centre.x);
    w.pair_num("20", v.centre.y);
    w.pair("30", "0");
    w.pair_num("40", v.width);
    w.pair_num("41", v.height);
    w.pair("68", "1");
    w.pair_ns("69", v.id);
    w.pair_num("12", v.at.x);
    w.pair_num("22", v.at.y);
    w.pair("16", "0");
    w.pair("26", "0");
    w.pair("36", "1");
    w.pair("17", "0");
    w.pair("27", "0");
    w.pair("37", "0");
    w.pair("42", "0");
    w.pair("43", "0");
    w.pair("44", "0");
    w.pair_num("45", v.view_height);
    w.pair("50", "0");
    w.pair_num("51", v.twist);
    for h in &v.frozen {
        w.pair("331", h);
    }
    // a clipped viewport: its outline is the entity 340 names, and 90 has the non-rectangular clip flag (0x10000)
    if let Some(clip) = &v.clip {
        w.pair("90", "65536");
        w.pair("340", clip);
    }
}

/// The entities of a list of gathered shapes, one after another (the timing probe): each with its own layer and line type.
pub fn entities(w: &mut Writer, list: &[(Shape, String, Option<String>)]) -> R<()> {
    for (s, layer, ltype) in list {
        emit(w, s, layer, ltype.as_deref())?;
    }
    Ok(())
}

