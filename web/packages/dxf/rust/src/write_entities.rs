//! The DXF writer's entities (write.ts), step for step: the Writer (its pairs as UTF-16 units, so a text cut in the middle
//! of a surrogate pair is written as the TypeScript writes it), start, sub, the ink pairs, and each entity writer that takes
//! a shape or a gathered piece: emit (every shape kind), polyline, spline, arc, text, mtext and textEntity, the hatches
//! (solid, pattern, gradient), the MESH and polyface mesh, the INSERTs and the VIEWPORT. dimension_entity and the lights
//! are in write_dims.rs. Nothing here reads a document: a caller passes the gathered shape and the writer's state.
//!
//! An unpaired surrogate in an input string can't be held in a Rust string: such an input is handed back to the TypeScript
//! (`to_typescript`), as are the shapes whose TypeScript would throw (a missing points list).

use crate::write_geom::{aci_of, ellipse_frame_of, poly_mesh, round_rect_loop, smooth_spline, weight_of, Loop, PolyMesh};
use crate::write_text::{dxf_string_units, fit_text, mtext_text, norm_deg, num, precise_num, Handles};
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;
use rodeo_vwx::bounds::arc_point;
use rodeo_vwx::text_lines::{text_baselines, TextBaselines};
use rodeo_vwx::types::{BBox, Pt, Shape};

/// The writer's result or the TypeScript's hand-off.
pub type R<T> = Result<T, String>;

/// An ellipse's outline in R12 is this many segments (write.ts's ELLIPSE_SEGMENTS).
const ELLIPSE_SEGMENTS: usize = 64;
/// MTEXT's text goes in pieces of this many UTF-16 units (write.ts's mtext).
const MTEXT_PIECE: usize = 250;

/// A pen as DXF writes it: its colour (0xRRGGBB) and its weight in mils, when it has one (write.ts's Ink).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Ink {
    pub rgb: f64,
    pub mils: Option<f64>,
}

/// What a file after R12 needs as well (write.ts's Ctx): the version's name, the handle counter and the owner handle.
#[derive(Clone, Debug)]
pub struct Ctx {
    pub version: String,
    pub handles: Handles,
    pub owner: String,
}

/// The DXF writer (write.ts's Writer): the pairs written so far, as UTF-16 units (each pair is its code, a newline, its
/// value and a newline, which is what parts() joins), the pen of the object being written, whether it is paper space,
/// and the state of a file after R12 (None for R12).
#[derive(Clone, Debug)]
pub struct Writer {
    pub buf: Vec<u16>,
    /// where each line ends in `buf` (after its newline), so the pieces are cut as joinParts cuts the TypeScript's lines
    pub ends: Vec<usize>,
    pub pen: Option<Ink>,
    pub paper: bool,
    pub ctx: Option<Ctx>,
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
        Writer { buf: Vec::new(), ends: Vec::new(), pen: None, paper, ctx }
    }

    /// `pair(code, value)`: the code and the value, each on a line.
    pub fn pair(&mut self, code: &str, value: &str) {
        self.buf.extend(code.encode_utf16());
        self.end_line();
        self.buf.extend(value.encode_utf16());
        self.end_line();
    }

    /// `pair(code, value)` for a value in UTF-16 units (a text that may hold a half surrogate pair).
    pub fn pair_units(&mut self, code: &str, value: &[u16]) {
        self.buf.extend(code.encode_utf16());
        self.end_line();
        self.buf.extend_from_slice(value);
        self.end_line();
    }

    fn end_line(&mut self) {
        self.buf.push(10);
        self.ends.push(self.buf.len());
    }

    /// `append(other)`: another writer's lines after these, as they are.
    pub fn append(&mut self, other: &Writer) {
        let base = self.buf.len();
        self.buf.extend_from_slice(&other.buf);
        self.ends.extend(other.ends.iter().map(|e| e + base));
    }

    /// `parts()`: the lines as pieces, each about 16M UTF-16 units at most (joinParts with a newline after each line), as
    /// UTF-16 units. A piece of the TypeScript's lines is the same run of this buffer.
    pub fn parts(&self) -> Vec<Vec<u16>> {
        const PART_CHARS: usize = 16 * 1024 * 1024;
        let mut out = Vec::new();
        let n = self.ends.len();
        let mut from = 0usize;
        let mut chars = 0usize;
        for i in 0..n {
            let start = if i == 0 { 0 } else { self.ends[i - 1] };
            chars += self.ends[i] - start;
            if chars >= PART_CHARS || i == n - 1 {
                let from_start = if from == 0 { 0 } else { self.ends[from - 1] };
                out.push(self.buf[from_start..self.ends[i]].to_vec());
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
            None => {
                let units: Vec<u16> = s.encode_utf16().collect();
                dxf_string_units(&units)
            }
        }
    }

    /// The pairs as the text the TypeScript's parts() joins to: a string, or UTF-16 units where it holds a lone surrogate.
    pub fn text(&self) -> Value {
        js::string_from_utf16(&self.buf)
    }
}

/// inkPairs: the colour (62, the nearest index colour) and, from 2000 on, the exact colour (420) and the weight (370).
pub fn ink_pairs(w: &mut Writer, ink: Ink) {
    w.pair("62", &ns(aci_of(ink.rgb)));
    if w.ctx.is_some() {
        w.pair("420", &ns(ink.rgb));
        if let Some(mils) = ink.mils {
            w.pair("370", &ns(weight_of(mils)));
        }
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
    let head = w.ctx.as_mut().map(|c| (c.handles.next(), c.owner.clone()));
    if let Some((handle, owner)) = head {
        w.pair("5", &handle);
        w.pair("330", &owner);
        w.pair("100", "AcDbEntity");
        if w.paper {
            w.pair("67", "1");
        }
    }
    w.pair("8", layer);
    if let Some(lt) = ltype {
        w.pair("6", lt);
    }
    if let Some(ink) = w.pen {
        ink_pairs(w, ink);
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
            w.pair("10", &num(p.x));
            w.pair("20", &num(p.y));
            w.pair("30", "0");
            Ok(true)
        }
        "line" => {
            let pts = points_of(s)?;
            if pts.len() < 2 {
                return Ok(false);
            }
            let (a, b) = (pts[0], pts[1]);
            start(w, "LINE", layer, ltype, Some("AcDbLine"));
            w.pair("10", &num(a.x));
            w.pair("20", &num(a.y));
            w.pair("30", "0");
            w.pair("11", &num(b.x));
            w.pair("21", &num(b.y));
            w.pair("31", "0");
            Ok(true)
        }
        "rect" => polyline(w, points_of(s)?, s.closed, layer, ltype, None),
        "polygon" => {
            // a rounded rectangle is its outline with a quarter-turn bulge at each corner, where its corners are round
            let rr = match &s.round_rect {
                Some(r) => round_rect_loop(&r.corners, r.rx, r.ry),
                None => None,
            };
            if let Some(l) = rr {
                return polyline(w, &l.points, true, layer, ltype, Some(&l.bulges));
            }
            polyline(w, points_of(s)?, s.closed, layer, ltype, None)
        }
        "polyline" => {
            // a smooth open polyline is one spline from 2000 on; R12 and the curves a spline can't say stay their points
            if w.ctx.is_some() {
                if let Some((control, knots)) = smooth_spline(s) {
                    spline(w, &control, 2.0, &knots, layer, ltype);
                    return Ok(true);
                }
            }
            polyline(w, points_of(s)?, s.closed, layer, ltype, None)
        }
        "arc" => arc(w, s, layer, ltype),
        "text" => text(w, s, layer),
        _ => Ok(false),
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
        w.pair("90", &ns(pts.len() as f64));
        w.pair("70", if closed { "1" } else { "0" });
        for (i, p) in pts.iter().enumerate() {
            w.pair("10", &num(p.x));
            w.pair("20", &num(p.y));
            if let Some(b) = bulge(i) {
                w.pair("42", &num(b));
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
        w.pair("10", &num(p.x));
        w.pair("20", &num(p.y));
        w.pair("30", "0");
        if let Some(b) = bulge(i) {
            w.pair("42", &num(b));
        }
    }
    w.pair("0", "SEQEND");
    w.pair("8", layer);
    Ok(true)
}

/// A HATCH's boundary loops (91 and each loop), shared by the solid, pattern and gradient HATCHes.
pub fn boundary(w: &mut Writer, loops: &[Loop]) {
    w.pair("91", &ns(loops.len() as f64));
    for l in loops {
        // a polyline path (92 bit 2) that is external (bit 1), outermost (bit 16) for the outline; 72 says it has bulges
        w.pair("92", if l.outer { "19" } else { "3" });
        w.pair("72", "1");
        w.pair("73", "1");
        w.pair("93", &ns(l.points.len() as f64));
        for (i, p) in l.points.iter().enumerate() {
            w.pair("10", &num(p.x));
            w.pair("20", &num(p.y));
            w.pair("42", &num(l.bulges.get(i).copied().unwrap_or(0.0)));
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
    w.pair("53", &precise_num(line.angle));
    w.pair("43", &precise_num(line.base.x));
    w.pair("44", &precise_num(line.base.y));
    w.pair("45", &precise_num(line.offset.x));
    w.pair("46", &precise_num(line.offset.y));
    w.pair("79", &ns(line.dashes.len() as f64));
    for d in &line.dashes {
        w.pair("49", &precise_num(*d));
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
    w.pair("460", &precise_num(g.angle));
    w.pair("461", "0");
    w.pair("452", "0");
    w.pair("453", "2");
    w.pair("463", "0");
    w.pair("63", &ns(aci_of(g.rgb1)));
    w.pair("421", &ns(g.rgb1));
    w.pair("463", "1");
    w.pair("63", &ns(aci_of(g.rgb2)));
    w.pair("421", &ns(g.rgb2));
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
            w.pair("92", &ns(count as f64));
            for i in (0..m.xyz.len()).step_by(3) {
                w.pair("10", &num(m.xyz[i]));
                w.pair("20", &num(m.xyz[i + 1]));
                w.pair("30", &num(m.xyz[i + 2]));
            }
            // the face list: each face as its size (3) and its corners, the whole list's length first
            w.pair("93", &ns(4.0 * m.faces.len() as f64));
            for f in &m.faces {
                w.pair("90", "3");
                w.pair("90", &ns(f[0]));
                w.pair("90", &ns(f[1]));
                w.pair("90", &ns(f[2]));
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
    w.pair("71", &ns(count as f64));
    w.pair("72", &ns(m.faces.len() as f64));
    for i in (0..m.xyz.len()).step_by(3) {
        start(w, "VERTEX", layer, None, Some("AcDbVertex"));
        sub(w, "AcDbPolyFaceMeshVertex");
        w.pair("10", &num(m.xyz[i]));
        w.pair("20", &num(m.xyz[i + 1]));
        w.pair("30", &num(m.xyz[i + 2]));
        w.pair("70", "192");
    }
    for f in &m.faces {
        start(w, "VERTEX", layer, None, Some("AcDbFaceRecord"));
        w.pair("10", "0");
        w.pair("20", "0");
        w.pair("30", "0");
        w.pair("70", "128");
        w.pair("71", &ns(f[0] + 1.0));
        w.pair("72", &ns(f[1] + 1.0));
        w.pair("73", &ns(f[2] + 1.0));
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
    w.pair("71", &ns(degree));
    w.pair("72", &ns(knots.len() as f64));
    w.pair("73", &ns(control.len() as f64));
    w.pair("74", "0");
    for k in knots {
        w.pair("40", &num(*k));
    }
    for p in control {
        w.pair("10", &num(p.x));
        w.pair("20", &num(p.y));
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
        w.pair("10", &num(c.x));
        w.pair("20", &num(c.y));
        w.pair("30", "0");
        w.pair("40", &num(rx));
        return Ok(true);
    }
    if circular {
        // DXF ARCs run counter-clockwise from start to end, so a negative sweep is written reversed.
        let lo = if sweep > 0.0 { a0 } else { a0 + sweep };
        let hi = lo + sweep.abs();
        start(w, "ARC", layer, ltype, Some("AcDbCircle"));
        w.pair("10", &num(c.x));
        w.pair("20", &num(c.y));
        w.pair("30", "0");
        w.pair("40", &num(rx));
        sub(w, "AcDbArc");
        w.pair("50", &num(norm_deg(lo)));
        w.pair("51", &num(norm_deg(hi)));
        return Ok(true);
    }
    if w.ctx.is_some() && js::min(rx, ry) > 0.0 {
        // a file after R12 has ELLIPSE, which takes the major axis, the ratio and the parameters in radians
        let f = ellipse_frame_of(rx, ry, a0, sweep, full);
        start(w, "ELLIPSE", layer, ltype, Some("AcDbEllipse"));
        w.pair("10", &num(c.x));
        w.pair("20", &num(c.y));
        w.pair("30", "0");
        w.pair("11", &num(f.major.x));
        w.pair("21", &num(f.major.y));
        w.pair("31", "0");
        w.pair("40", &num(f.ratio));
        w.pair("41", &num(f.start));
        w.pair("42", &num(f.end));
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
    w.pair("10", &num(at.x));
    w.pair("20", &num(at.y));
    w.pair("30", "0");
    w.pair("40", &num(laid.size * 0.72));
    w.pair("41", "0");
    w.pair("71", &ns((row - 1.0) * 3.0 + column));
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
    w.pair("11", &num(js::cos(rad)));
    w.pair("21", &num(js::sin(rad)));
    w.pair("31", "0");
    Ok(true)
}

/// One TEXT entity. A file after R12 always gives the alignment point and repeats the subclass marker after it.
pub fn text_entity(w: &mut Writer, layer: &str, at: Pt, size: f64, value: &[u16], angle: f64, just: u32) {
    start(w, "TEXT", layer, None, Some("AcDbText"));
    w.pair("10", &num(at.x));
    w.pair("20", &num(at.y));
    w.pair("30", "0");
    w.pair("40", &num(size));
    w.pair_units("1", value);
    if truthy_num(angle) {
        w.pair("50", &num(angle));
    }
    if just != 0 {
        w.pair("72", &ns(just as f64));
    }
    if just != 0 || w.ctx.is_some() {
        w.pair("11", &num(at.x));
        w.pair("21", &num(at.y));
        w.pair("31", "0");
    }
    sub(w, "AcDbText");
}

/// A MESH of a 3D piece: its triangles as a polyface mesh, in its colour (write.ts's mesh3d).
pub fn mesh3d(w: &mut Writer, rgb: f64, triangles: &[f32], layer: &str) {
    w.pen = Some(Ink { rgb, mils: None });
    mesh_entity(w, &poly_mesh(triangles), layer);
    w.pen = None;
}

/// An INSERT of a block on a layer: the layer's name, the block's name and where it sits.
pub fn insert(w: &mut Writer, name: &str, layer: &str, at: &InsertAt) {
    start(w, "INSERT", layer, None, Some("AcDbBlockReference"));
    w.pair("2", name);
    w.pair("10", &precise_num(at.x));
    w.pair("20", &precise_num(at.y));
    w.pair("30", "0");
    w.pair("41", &precise_num(at.sx));
    w.pair("42", &precise_num(at.sy));
    w.pair("43", "1");
    w.pair("50", &precise_num(at.rot));
}

/// A 3D INSERT of a block: its insertion point in its object coordinate system, its three scales, its turn and its extrusion.
pub fn insert3(w: &mut Writer, name: &str, layer: &str, at: &Insert3D) {
    w.pen = None;
    start(w, "INSERT", layer, None, Some("AcDbBlockReference"));
    w.pair("2", name);
    w.pair("10", &precise_num(at.at.x));
    w.pair("20", &precise_num(at.at.y));
    w.pair("30", &precise_num(at.at.z));
    w.pair("41", &precise_num(at.sx));
    w.pair("42", &precise_num(at.sy));
    w.pair("43", &precise_num(at.sz));
    w.pair("50", &precise_num(at.rot));
    w.pair("210", &precise_num(at.ext.x));
    w.pair("220", &precise_num(at.ext.y));
    w.pair("230", &precise_num(at.ext.z));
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
    pub view_height: f64,
    pub frozen: Vec<String>,
}

/// A VIEWPORT entity on a layout's paper. It looks square-on from above, so a plan viewport is a plan.
pub fn viewport_entity(w: &mut Writer, v: &ViewportSpec) {
    w.pen = None; // a viewport has no pen of its own
    start(w, "VIEWPORT", "0", None, Some("AcDbViewport"));
    w.pair("10", &num(v.centre.x));
    w.pair("20", &num(v.centre.y));
    w.pair("30", "0");
    w.pair("40", &num(v.width));
    w.pair("41", &num(v.height));
    w.pair("68", "1");
    w.pair("69", &ns(v.id));
    w.pair("12", &num(v.at.x));
    w.pair("22", &num(v.at.y));
    w.pair("16", "0");
    w.pair("26", "0");
    w.pair("36", "1");
    w.pair("17", "0");
    w.pair("27", "0");
    w.pair("37", "0");
    w.pair("42", "0");
    w.pair("43", "0");
    w.pair("44", "0");
    w.pair("45", &num(v.view_height));
    w.pair("50", "0");
    w.pair("51", "0");
    for h in &v.frozen {
        w.pair("331", h);
    }
}

/// The entities of a list of gathered shapes, one after another (the timing probe): each with its own layer and line type.
pub fn entities(w: &mut Writer, list: &[(Shape, String, Option<String>)]) -> R<()> {
    for (s, layer, ltype) in list {
        emit(w, s, layer, ltype.as_deref())?;
    }
    Ok(())
}

