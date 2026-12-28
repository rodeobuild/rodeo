//! read.ts's Painter.draw, slice 2f part 1, in Rust: the content stream's operators as they run on a Painter. This file
//! has the walk (its state and the path operators), the paint operator, the graphics state operators, the marked
//! content, the shadings, the XObjects and forms and the inline pictures; painter_draw_text.rs has the text operators.
//! Each operator is a step of read.ts's switch, in its order; errors that are the reader's own filter names are
//! counted as "unreadable streams", as read.ts's catch counts them, and a hand-off to the TypeScript passes on.

use std::cell::RefCell;
use std::rc::Rc;

use rodeo_format::js;

use crate::colour::{self, ColorSpace, Kind};
use crate::file::{is_hand, name_of, Dict, Got, Lexer, Obj, Raw, Stream};
use crate::geometry::{self, box_meet, clip_rings, clip_subpaths, cut_polygon, line_dashes, rect_of, BBox, Clip, Pt, Sub, M6};
use crate::painter::{gray, GState, Mark, PdfColor, PdfPath, PdfSubpath, Painter, MAX_FORM_DEPTH};
use crate::painter_annotations::Type3Glyph;
use crate::painter_draw_text::{says_complex_script, COLOUR_OPS, READ_IN_TS};

/// read.ts's `{ x: m[0]*x + m[2]*y + m[4], y: ... }`.
pub fn apply(m: &M6, x: f64, y: f64) -> Pt {
    Pt { x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] }
}

/// The reader's own name for a filter it does not undo (read.ts's UnsupportedFilter): letters and digits only.
pub fn is_filter_name(e: &str) -> bool {
    !e.is_empty() && e.bytes().all(|c| c.is_ascii_alphanumeric())
}

pub fn to_subs(v: &[PdfSubpath]) -> Vec<Sub> {
    v.iter().map(|s| Sub { points: s.points.clone(), closed: s.closed }).collect()
}

pub fn to_pdf(v: Vec<Sub>) -> Vec<PdfSubpath> {
    v.into_iter().map(|s| PdfSubpath { points: s.points, closed: s.closed }).collect()
}

/// A number an operand gives, as read.ts's num(o): its finite number, else 0.
pub fn num_of_obj(o: Option<&Obj>) -> f64 {
    match o {
        Some(v) => crate::file::num_of(v, 0.0),
        None => 0.0,
    }
}

/// The resolved value of `key` in `res`'s subdictionary `sub` (read.ts's r.get(res.get(sub))), Null when there is none.
pub fn res_entry(p: &mut Painter, res: Option<&Dict>, sub: &str) -> Result<Obj, String> {
    match res {
        Some(rd) => p.r.field(rd, sub),
        None => Ok(Obj::Null),
    }
}

/// The colour of a colour space's components, as ColorSpace.rgb gives it (null where the space paints nothing).
pub fn space_rgb(p: &mut Painter, cs: &Rc<RefCell<ColorSpace>>, comps: &[f64]) -> Result<Option<PdfColor>, String> {
    let rgb = cs.borrow_mut().rgb(&mut *p.r, comps)?;
    Ok(rgb.map(|c| PdfColor { r: c[0], g: c[1], b: c[2] }))
}

/// read.ts's draw as a DrawFn (the hook the 2e modules take, and what the module's own calls pass).
pub fn draw_hook(p: &mut Painter<'_>, data: &[u8], res: Option<&Dict>, gs: &GState, depth: usize) -> Result<(), String> {
    p.draw(data, res, gs, depth)
}

/// The state the walk keeps between operators: read.ts's locals of draw (the graphics state and its stack, the operands,
/// the path being built, the text matrices and the pending clip and Type 3 glyphs).
pub struct Walk {
    pub stack: Vec<GState>,
    pub st: GState,
    pub ops: Vec<Obj>,
    /// the path being built: page-space subpaths
    pub subpaths: Vec<PdfSubpath>,
    /// whether the last subpath is open for points (read.ts's `cur` is not null)
    pub cur: bool,
    pub last_user: Pt,
    pub start_user: Pt,
    pub tm: M6,
    pub tlm: M6,
    /// a W or W* is pending: the next painting operator sets the clip from its path
    pub pending_clip: bool,
    /// the Type 3 characters shown since the text operator began, painted when it has been read
    pub pending_glyphs: Vec<Type3Glyph>,
}

impl Walk {
    pub fn new(gs: &GState) -> Walk {
        Walk {
            stack: Vec::new(),
            st: gs.copy(),
            ops: Vec::new(),
            subpaths: Vec::new(),
            cur: false,
            last_user: Pt { x: 0.0, y: 0.0 },
            start_user: Pt { x: 0.0, y: 0.0 },
            tm: crate::geometry::IDENTITY,
            tlm: crate::geometry::IDENTITY,
            pending_clip: false,
            pending_glyphs: Vec::new(),
        }
    }

    /// The operand at `i` as a number (read.ts's at).
    pub fn at(&self, i: usize) -> f64 {
        num_of_obj(self.ops.get(i))
    }

    pub fn begin(&mut self, x: f64, y: f64) {
        self.subpaths.push(PdfSubpath { points: vec![apply(&self.st.ctm, x, y)], closed: false });
        self.cur = true;
        self.last_user = Pt { x, y };
        self.start_user = Pt { x, y };
    }

    pub fn line_to(&mut self, x: f64, y: f64) {
        if !self.cur {
            self.begin(x, y);
        } else {
            let q = apply(&self.st.ctm, x, y);
            if let Some(s) = self.subpaths.last_mut() {
                s.points.push(q);
            }
        }
        self.last_user = Pt { x, y };
    }

    pub fn curve_to(&mut self, x1: f64, y1: f64, x2: f64, y2: f64, x3: f64, y3: f64) {
        if !self.cur {
            self.begin(self.last_user.x, self.last_user.y);
        }
        let ctm = self.st.ctm;
        let p0 = apply(&ctm, self.last_user.x, self.last_user.y);
        let p1 = apply(&ctm, x1, y1);
        let p2 = apply(&ctm, x2, y2);
        let p3 = apply(&ctm, x3, y3);
        let len = js::hypot(&[p1.x - p0.x, p1.y - p0.y]) + js::hypot(&[p2.x - p1.x, p2.y - p1.y]) + js::hypot(&[p3.x - p2.x, p3.y - p2.y]);
        let n = js::min(32.0, js::max(2.0, (len / 0.5).sqrt().ceil()));
        let mut i = 1.0;
        while i <= n {
            let t = i / n;
            let u = 1.0 - t;
            let a = u * u * u;
            let b = 3.0 * u * u * t;
            let c = 3.0 * u * t * t;
            let d = t * t * t;
            let q = Pt { x: a * p0.x + b * p1.x + c * p2.x + d * p3.x, y: a * p0.y + b * p1.y + c * p2.y + d * p3.y };
            if let Some(s) = self.subpaths.last_mut() {
                s.points.push(q);
            }
            i += 1.0;
        }
        self.last_user = Pt { x: x3, y: y3 };
    }

    pub fn close(&mut self) {
        if self.cur {
            if let Some(s) = self.subpaths.last_mut() {
                s.closed = true;
            }
        }
        self.cur = false;
        self.last_user = self.start_user;
    }

    /// read.ts's paint: fills and strokes the path, sets the clip the pending W named, and starts a new path.
    pub fn paint(&mut self, p: &mut Painter, res: Option<&Dict>, stroke: bool, fill: bool, close_first: bool) -> Result<(), String> {
        if close_first {
            self.close();
        }
        let kept: Vec<PdfSubpath> = self.subpaths.iter().filter(|s| s.points.len() >= 2).cloned().collect();
        let from = p.paths.len();
        if !kept.is_empty() && (stroke || fill) && p.shown() {
            let ctm = self.st.ctm;
            let k = (ctm[0] * ctm[3] - ctm[1] * ctm[2]).abs().sqrt();
            if self.st.clip.shaped {
                p.shaped_clip = true;
            }
            let inside: Vec<PdfSubpath> = match self.st.clip.rect {
                Some(r) => to_pdf(clip_subpaths(&to_subs(&kept), &r, fill)),
                None => kept.clone(),
            };
            // a fill with a shading pattern is painted in bands over the path, cut to the clip rectangle
            let shaded = match (fill, self.st.fill_shading.clone()) {
                (true, Some((sh, sctm))) => {
                    let rings: Vec<Vec<Pt>> = kept
                        .iter()
                        .map(|s| match self.st.clip.rect {
                            Some(r) => cut_polygon(&s.points, &r),
                            None => s.points.clone(),
                        })
                        .collect();
                    p.shading_paths(&sh, res, sctm, &rings)?
                }
                _ => None,
            };
            let width = self.st.line_width * k;
            match shaded {
                Some(list) => {
                    p.paths.extend(list);
                    if stroke && !inside.is_empty() {
                        p.paths.push(plain_path(inside, self.st.stroke, None, width, line_dashes(&self.st.dash, k), self, p));
                    }
                }
                None => {
                    if !inside.is_empty() {
                        let s_col = if stroke { self.st.stroke } else { None };
                        let f_col = if fill { self.st.fill } else { None };
                        let dashes = if stroke { line_dashes(&self.st.dash, k) } else { Vec::new() };
                        p.paths.push(plain_path(inside, s_col, f_col, width, dashes, self, p));
                    }
                }
            }
            p.see_through(from, &self.st);
        }
        // a W or W* before this painting operator sets the clip from the path just painted
        if self.pending_clip {
            self.pending_clip = false;
            match rect_of(&to_subs(&kept)) {
                Some(rect) => {
                    let r = match self.st.clip.rect {
                        Some(c) => box_meet(&c, &rect),
                        None => rect,
                    };
                    self.st.clip = Clip { rect: Some(r), shaped: self.st.clip.shaped, shape: self.st.clip.shape.clone() };
                }
                // a second clip that isn't a rectangle leaves no single outline to paint through
                None => {
                    let shape = if self.st.clip.shaped { None } else { Some(to_subs(&kept)) };
                    self.st.clip = Clip { rect: self.st.clip.rect, shaped: true, shape };
                }
            }
        }
        self.subpaths.clear();
        self.cur = false;
        Ok(())
    }
}

/// A path with the walk's line style and the layer that is drawn now (read.ts's paths.push object literal).
fn plain_path(subpaths: Vec<PdfSubpath>, stroke: Option<PdfColor>, fill: Option<PdfColor>, width: f64, dashes: Vec<f64>, w: &Walk, p: &Painter) -> PdfPath {
    PdfPath {
        subpaths,
        stroke,
        fill,
        width,
        dashes,
        cap: w.st.cap,
        join: w.st.join,
        miter: w.st.miter,
        layer: p.layer_now(),
        fill_opacity: None,
        stroke_opacity: None,
        gradient: None,
    }
}

/// A d or dash-free colour space's device value: the device spaces, made fresh (their identity is not kept).
fn device(kind: &str) -> ColorSpace {
    match kind {
        "gray" => colour::device_gray(),
        "rgb" => colour::device_rgb(),
        _ => colour::device_cmyk(),
    }
}

/// A ColorSpace shared as the TypeScript shares it.
fn shared(cs: ColorSpace) -> Rc<RefCell<ColorSpace>> {
    Rc::new(RefCell::new(cs))
}

impl<'a> Painter<'a> {
    /// read.ts's draw(data, res, gs, depth): runs a content stream's operators from `gs`. A form or a glyph is drawn by
    /// calling it again at `depth + 1`; the forms nest up to MAX_FORM_DEPTH.
    pub fn draw(&mut self, data: &[u8], res: Option<&Dict>, gs: &GState, depth: usize) -> Result<(), String> {
        let mut w = Walk::new(gs);
        let mut lex = Lexer::new(data, 0);
        loop {
            let op = match lex.object() {
                Got::End => break,
                Got::Obj(o) => {
                    w.ops.push(o);
                    continue;
                }
                Got::Op(op) => op,
            };
            // a d1 glyph is painted in the text's colour: its colour operators are left out
            if w.st.uncoloured && COLOUR_OPS.contains(&op.as_str()) {
                w.ops.clear();
                continue;
            }
            match w.operator(self, &mut lex, res, depth, &op) {
                Ok(()) => {}
                Err(e) if is_hand(&e) => return Err(e),
                Err(e) if is_filter_name(&e) => self.skip("unreadable streams", 1.0),
                Err(e) => return Err(e),
            }
            w.ops.clear();
        }
        Ok(())
    }
}

impl Walk {
    /// One operator (the body of read.ts's switch).
    pub fn operator(&mut self, p: &mut Painter, lex: &mut Lexer, res: Option<&Dict>, depth: usize, op: &str) -> Result<(), String> {
        match op {
            "q" => {
                let c = self.st.copy();
                self.stack.push(c);
            }
            "d0" => {}
            "d1" => {
                // a d1 glyph's colour is the text's: its stroke is its fill, and later colour operators are ignored
                self.st.uncoloured = true;
                self.st.stroke_space = Rc::clone(&self.st.fill_space);
                self.st.stroke = self.st.fill;
            }
            "Q" => {
                if let Some(s) = self.stack.pop() {
                    self.st = s;
                }
            }
            "cm" => {
                let m = [self.at(0), self.at(1), self.at(2), self.at(3), self.at(4), self.at(5)];
                self.st.ctm = geometry::mul(&m, &self.st.ctm);
            }
            "w" => self.st.line_width = self.at(0).abs(),
            "gs" => self.ext_gstate(p, res)?,
            "W" | "W*" => self.pending_clip = true,
            "d" => {
                let pattern: Vec<Obj> = match self.ops.first() {
                    Some(Obj::Arr(a)) => a.as_ref().clone(),
                    _ => Vec::new(),
                };
                let mut dash = Vec::with_capacity(pattern.len());
                for v in &pattern {
                    dash.push(crate::file::num_of(&p.r.get(v)?, 0.0));
                }
                self.st.dash = dash;
            }
            "J" => self.st.cap = self.at(0),
            "j" => self.st.join = self.at(0),
            "M" => self.st.miter = self.at(0),
            "BMC" => p.marks.push(Mark { hidden: false, name: None, actual: false }),
            "BDC" => self.begin_marked(p, res)?,
            "EMC" => {
                p.marks.pop();
            }
            "m" => self.begin(self.at(0), self.at(1)),
            "l" => self.line_to(self.at(0), self.at(1)),
            "c" => self.curve_to(self.at(0), self.at(1), self.at(2), self.at(3), self.at(4), self.at(5)),
            "v" => {
                let (x, y) = (self.last_user.x, self.last_user.y);
                self.curve_to(x, y, self.at(0), self.at(1), self.at(2), self.at(3));
            }
            "y" => self.curve_to(self.at(0), self.at(1), self.at(2), self.at(3), self.at(2), self.at(3)),
            "h" => self.close(),
            "re" => {
                let (x, y, w, h) = (self.at(0), self.at(1), self.at(2), self.at(3));
                self.begin(x, y);
                self.line_to(x + w, y);
                self.line_to(x + w, y + h);
                self.line_to(x, y + h);
                self.close();
                self.last_user = Pt { x, y };
            }
            "S" => self.paint(p, res, true, false, false)?,
            "s" => self.paint(p, res, true, false, true)?,
            "f" | "F" | "f*" => self.paint(p, res, false, true, false)?,
            "B" | "B*" => self.paint(p, res, true, true, false)?,
            "b" | "b*" => self.paint(p, res, true, true, true)?,
            "n" => self.paint(p, res, false, false, false)?,
            "CS" => {
                let cs = p.color_space(self.ops.first(), res)?;
                let init = cs.initial.clone();
                self.st.stroke_space = shared(cs);
                self.st.stroke = space_rgb(p, &self.st.stroke_space, &init)?;
            }
            "cs" => {
                let cs = p.color_space(self.ops.first(), res)?;
                let init = cs.initial.clone();
                self.st.fill_space = shared(cs);
                self.st.fill = space_rgb(p, &self.st.fill_space, &init)?;
                self.st.fill_shading = None;
            }
            "SC" | "SCN" => {
                let name = self.first_name();
                let is_pattern = is_pattern_space(&self.st.stroke_space);
                let res_colour = p.pattern_for(is_pattern, name.as_deref(), res, depth, draw_hook)?;
                let comps = self.numbers();
                self.st.stroke = match res_colour {
                    Some(c) => Some(c),
                    None => space_rgb(p, &self.st.stroke_space, &comps)?,
                };
            }
            "sc" | "scn" => {
                let name = self.first_name();
                let is_pattern = is_pattern_space(&self.st.fill_space);
                let res_colour = p.pattern_for(is_pattern, name.as_deref(), res, depth, draw_hook)?;
                let comps = self.numbers();
                self.st.fill = match res_colour {
                    Some(c) => Some(c),
                    None => space_rgb(p, &self.st.fill_space, &comps)?,
                };
                let base = self.st.base;
                self.st.fill_shading = p.shading_pattern_for(is_pattern, name.as_deref(), res, base)?;
            }
            "G" => {
                self.st.stroke_space = shared(device("gray"));
                self.st.stroke = space_rgb(p, &self.st.stroke_space, &[self.at(0)])?;
            }
            "g" => {
                self.st.fill_space = shared(device("gray"));
                self.st.fill = space_rgb(p, &self.st.fill_space, &[self.at(0)])?;
                self.st.fill_shading = None;
            }
            "RG" => {
                self.st.stroke_space = shared(device("rgb"));
                let c = [self.at(0), self.at(1), self.at(2)];
                self.st.stroke = space_rgb(p, &self.st.stroke_space, &c)?;
            }
            "rg" => {
                self.st.fill_space = shared(device("rgb"));
                let c = [self.at(0), self.at(1), self.at(2)];
                self.st.fill = space_rgb(p, &self.st.fill_space, &c)?;
                self.st.fill_shading = None;
            }
            "K" => {
                self.st.stroke_space = shared(device("cmyk"));
                let c = [self.at(0), self.at(1), self.at(2), self.at(3)];
                self.st.stroke = space_rgb(p, &self.st.stroke_space, &c)?;
            }
            "k" => {
                self.st.fill_space = shared(device("cmyk"));
                let c = [self.at(0), self.at(1), self.at(2), self.at(3)];
                self.st.fill = space_rgb(p, &self.st.fill_space, &c)?;
                self.st.fill_shading = None;
            }
            "sh" => self.shade(p, res)?,
            "Do" => self.xobject(p, res, depth)?,
            "BI" => self.inline_picture(p, lex, res)?,
            // marked content, compatibility sections, clipping, line caps, joins and dashes draw nothing here
            _ => {
                self.text_operator(p, res, depth, op)?;
            }
        }
        Ok(())
    }

    /// The first name operand (read.ts's ops.find(o instanceof Name)).
    pub fn first_name(&self) -> Option<String> {
        self.ops.iter().find_map(|o| match o {
            Obj::Name(n) => Some(n.clone()),
            _ => None,
        })
    }

    /// The number operands in order (read.ts's ops.filter(typeof number)).
    pub fn numbers(&self) -> Vec<f64> {
        self.ops
            .iter()
            .filter_map(|o| match o {
                Obj::Num(n) => Some(*n),
                _ => None,
            })
            .collect()
    }

    /// `gs`: the ExtGState named by the first operand (read.ts's ExtGState handling).
    fn ext_gstate(&mut self, p: &mut Painter, res: Option<&Dict>) -> Result<(), String> {
        let egs = res_entry(p, res, "ExtGState")?;
        let key = self.first_name().unwrap_or_default();
        let g = match &egs {
            Obj::Dict(d) => match d.get(&key) {
                Some(o) => p.r.get(o)?,
                None => Obj::Null,
            },
            _ => Obj::Null,
        };
        let gd = match &g {
            Obj::Dict(d) => Rc::clone(d),
            _ => return Ok(()),
        };
        // a soft mask is not read, so a glyph painted under one is left out (see paintType3)
        let smask = p.r.field(&gd, "SMask")?;
        if !matches!(smask, Obj::Null) && name_of(Some(&smask)) != Some("None") && !p.t3.active.is_empty() {
            p.t3.masked = true;
        }
        let lw = p.r.field(&gd, "LW")?;
        if let Obj::Num(_) = lw {
            self.st.line_width = crate::file::num_of(&lw, 0.0).abs();
        }
        let lc = p.r.field(&gd, "LC")?;
        let lj = p.r.field(&gd, "LJ")?;
        let ml = p.r.field(&gd, "ML")?;
        if let Obj::Num(n) = lc {
            self.st.cap = n;
        }
        if let Obj::Num(n) = lj {
            self.st.join = n;
        }
        if let Obj::Num(n) = ml {
            self.st.miter = n;
        }
        let dash = p.r.field(&gd, "D")?;
        if let Obj::Arr(items) = &dash {
            let first = items.first().cloned().unwrap_or(Obj::Null);
            if let Obj::Arr(pattern) = p.r.get(&first)? {
                let mut out = Vec::with_capacity(pattern.len());
                for v in pattern.iter() {
                    out.push(crate::file::num_of(&p.r.get(v)?, 0.0));
                }
                self.st.dash = out;
            }
        }
        let ca = p.r.field(&gd, "ca")?;
        let big_ca = p.r.field(&gd, "CA")?;
        if let Obj::Num(n) = ca {
            self.st.fill_alpha = js::max(0.0, js::min(1.0, n));
        }
        if let Obj::Num(n) = big_ca {
            self.st.stroke_alpha = js::max(0.0, js::min(1.0, n));
        }
        Ok(())
    }

    /// `BDC`: an optional content group or membership dictionary named by /OC opens a mark that may hide what is inside.
    fn begin_marked(&mut self, p: &mut Painter, res: Option<&Dict>) -> Result<(), String> {
        let tag = name_of(self.ops.first());
        let props = self.ops.get(1).cloned();
        // what the glyphs inside say, when the writer put it down. A complex script's is read by read.ts, which has the rules for it
        let listed = match &props {
            Some(Obj::Dict(d)) => Some(d.clone()),
            Some(Obj::Name(n)) => {
                let found = match &res_entry(p, res, "Properties")? {
                    Obj::Dict(d) => d.get(n).cloned(),
                    _ => None,
                };
                match found.map(|o| p.r.get(&o)).transpose()? {
                    Some(Obj::Dict(d)) => Some(d),
                    _ => None,
                }
            }
            _ => None,
        };
        let said = listed.and_then(|d| d.get("ActualText").cloned()).map(|o| p.r.get(&o)).transpose()?;
        let actual = match &said {
            Some(Obj::Str(b)) => {
                if says_complex_script(b) {
                    READ_IN_TS.with(|c| c.set(true));
                }
                true
            }
            _ => false,
        };
        let target: Option<Obj> = if tag == Some("OC") && matches!(props, Some(Obj::Name(_))) {
            let pd = res_entry(p, res, "Properties")?;
            match (&pd, &props) {
                (Obj::Dict(d), Some(Obj::Name(n))) => d.get(n).cloned(),
                _ => None,
            }
        } else if tag == Some("OC") {
            props
        } else {
            None
        };
        match target {
            Some(t) if !matches!(t, Obj::Null) => {
                let s = p.oc_state(&t, 0)?;
                p.marks.push(Mark { hidden: !s.on, name: s.name, actual });
            }
            _ => p.marks.push(Mark { hidden: false, name: None, actual }),
        }
        Ok(())
    }

    /// `sh`: a shading of types 1 to 3 is painted in bands of solid colour over the clip; any other (a mesh) as its
    /// middle colour over the clip (read.ts's shade block).
    fn shade(&mut self, p: &mut Painter, res: Option<&Dict>) -> Result<(), String> {
        let from = p.paths.len();
        let shs = res_entry(p, res, "Shading")?;
        let key = self.first_name().unwrap_or_default();
        let sh = match &shs {
            Obj::Dict(d) => match d.get(&key) {
                Some(o) => p.r.get(o)?,
                None => Obj::Null,
            },
            _ => Obj::Null,
        };
        if p.shown() {
            let region = clip_rings(&self.st.clip);
            let banded = match (&sh, &region) {
                (Obj::Null, _) | (_, None) => None,
                (_, Some(rings)) => p.shading_paths(&sh, res, self.st.ctm, rings)?,
            };
            match banded {
                Some(list) => p.paths.extend(list),
                None => {
                    let mid = match sh {
                        Obj::Null => None,
                        _ => p.shading_colour(&sh, res)?,
                    };
                    match mid {
                        Some(m) if self.st.clip.rect.is_some() || self.st.clip.shape.is_some() => {
                            self.flat_shade(p, m);
                        }
                        _ => p.skip("shadings", 1.0),
                    }
                }
            }
        }
        p.see_through(from, &self.st);
        Ok(())
    }

    /// The middle colour painted over the clip: over the outline of a clip that is not a rectangle, else over the
    /// rectangle clip (read.ts's shade block, after the banded case).
    fn flat_shade(&mut self, p: &mut Painter, mid: PdfColor) {
        if self.st.clip.shaped && self.st.clip.shape.is_some() {
            let outline: Vec<Sub> = self.st.clip.shape.clone().unwrap_or_default().into_iter().map(|q| Sub { points: q.points, closed: true }).collect();
            let inside = match self.st.clip.rect {
                Some(r) => clip_subpaths(&outline, &r, true),
                None => outline,
            };
            if !inside.is_empty() {
                p.paths.push(PdfPath {
                    subpaths: to_pdf(inside),
                    stroke: None,
                    fill: Some(mid),
                    width: 0.0,
                    dashes: Vec::new(),
                    cap: 0.0,
                    join: 0.0,
                    miter: 10.0,
                    layer: p.layer_now(),
                    fill_opacity: None,
                    stroke_opacity: None,
                    gradient: None,
                });
                p.flat_gradients += 1;
            }
            return;
        }
        if self.st.clip.shaped || self.st.clip.rect.is_none() {
            p.skip("shadings", 1.0);
            return;
        }
        let c: BBox = self.st.clip.rect.unwrap_or(BBox { x0: 0.0, y0: 0.0, x1: 0.0, y1: 0.0 });
        p.paths.push(PdfPath {
            subpaths: vec![PdfSubpath { points: vec![Pt { x: c.x0, y: c.y0 }, Pt { x: c.x1, y: c.y0 }, Pt { x: c.x1, y: c.y1 }, Pt { x: c.x0, y: c.y1 }], closed: true }],
            stroke: None,
            fill: Some(mid),
            width: 0.0,
            dashes: Vec::new(),
            cap: 0.0,
            join: 0.0,
            miter: 10.0,
            layer: p.layer_now(),
            fill_opacity: None,
            stroke_opacity: None,
            gradient: None,
        });
        p.flat_gradients += 1;
    }

    /// `Do`: an image XObject is a picture; a form is drawn again inside its own resources and matrix, up to the depth cap.
    fn xobject(&mut self, p: &mut Painter, res: Option<&Dict>, depth: usize) -> Result<(), String> {
        let xo = res_entry(p, res, "XObject")?;
        let key = self.first_name().unwrap_or_default();
        let x = match &xo {
            Obj::Dict(d) => match d.get(&key) {
                Some(o) => p.r.get(o)?,
                None => Obj::Null,
            },
            _ => Obj::Null,
        };
        let s = match x {
            Obj::Stream(s) => s,
            _ => return Ok(()),
        };
        // an XObject's own /OC, and the marked content around the call, decide whether it is shown
        let own = match s.dict.get("OC") {
            Some(o) => Some(p.oc_state(o, 0)?),
            None => None,
        };
        if !p.shown() || matches!(&own, Some(o) if !o.on) {
            return Ok(());
        }
        let mark = p.marks.len();
        if let Some(name) = own.as_ref().and_then(|o| o.name.clone()) {
            p.marks.push(Mark { hidden: false, name: Some(name), actual: false });
        }
        let sub_obj = p.r.field(&s.dict, "Subtype")?;
        let sub = name_of(Some(&sub_obj)).map(|x| x.to_string());
        if sub.as_deref() == Some("Image") {
            let from = p.pictures.len();
            let clip = self.st.clip.clone();
            let fill = self.st.fill.unwrap_or_else(|| gray(0.0));
            let ctm = self.st.ctm;
            let r = p.picture(&s, ctm, res, &clip, fill);
            catch_skip(p, r)?;
            p.see_through_pictures(from, &self.st);
            p.marks.truncate(mark);
            return Ok(());
        }
        if sub.as_deref() != Some("Form") || depth >= MAX_FORM_DEPTH {
            p.marks.truncate(mark);
            return Ok(());
        }
        let fm = p.r.field(&s.dict, "Matrix")?;
        let m: M6 = match &fm {
            Obj::Arr(items) if items.len() == 6 => {
                let mut out = [0.0; 6];
                for (i, v) in items.iter().enumerate() {
                    out[i] = crate::file::num_of(&p.r.get(v)?, 0.0);
                }
                out
            }
            _ => crate::geometry::IDENTITY,
        };
        let fr = p.r.field(&s.dict, "Resources")?;
        let body = match p.r.decode(&s) {
            Ok(b) => b,
            Err(e) if is_hand(&e) => return Err(e),
            Err(_) => {
                p.skip("unreadable streams", 1.0);
                return Ok(());
            }
        };
        p.run = None;
        let inner_res: Option<Dict> = match &fr {
            Obj::Dict(d) => Some((**d).clone()),
            _ => None,
        };
        let res_for: Option<&Dict> = match &inner_res {
            Some(d) => Some(d),
            None => res,
        };
        let ctm = geometry::mul(&m, &self.st.ctm);
        let mut gs = self.st.copy();
        gs.ctm = ctm;
        gs.base = ctm;
        p.draw(body.as_slice(), res_for, &gs, depth + 1)?;
        p.marks.truncate(mark);
        p.run = None;
        Ok(())
    }

    /// `BI`: an inline picture, its dictionary then its data from ID to EI, drawn like a picture XObject. One that can't
    /// be read is stepped over, its data running from ID to EI.
    fn inline_picture(&mut self, p: &mut Painter, lex: &mut Lexer, res: Option<&Dict>) -> Result<(), String> {
        let img = crate::image::inline_image(lex.b, lex.pos)?;
        match img {
            None => {
                let b = lex.b;
                let mut i = lex.pos as isize;
                let at = |k: isize| -> Option<u8> {
                    if k < 0 {
                        None
                    } else {
                        b.get(k as usize).copied()
                    }
                };
                let space = |k: isize| -> bool { at(k).map_or(false, crate::filters::is_space) };
                let len = b.len() as isize;
                while i < len - 1 && !(at(i) == Some(73) && at(i + 1) == Some(68) && space(i - 1) && space(i + 2)) {
                    i += 1;
                }
                i += 3;
                while i < len - 1 && !(at(i) == Some(69) && at(i + 1) == Some(73) && space(i - 1) && (i + 2 >= len || space(i + 2))) {
                    i += 1;
                }
                lex.pos = (i + 2).max(0) as usize;
                p.skip("inline pictures", 1.0);
                Ok(())
            }
            Some((dict, data, end)) => {
                lex.pos = end;
                let stream = Rc::new(Stream { dict, raw: Raw::Owned(data) });
                let from = p.pictures.len();
                let clip = self.st.clip.clone();
                let fill = self.st.fill.unwrap_or_else(|| gray(0.0));
                let ctm = self.st.ctm;
                let r = p.picture(&stream, ctm, res, &clip, fill);
                catch_skip(p, r)?;
                p.see_through_pictures(from, &self.st);
                Ok(())
            }
        }
    }
}

/// read.ts's `.catch(() => this.skip("unreadable streams"))`: any error but a hand-off to the TypeScript is counted.
pub fn catch_skip(p: &mut Painter, r: Result<(), String>) -> Result<(), String> {
    match r {
        Ok(()) => Ok(()),
        Err(e) if is_hand(&e) => Err(e),
        Err(_) => {
            p.skip("unreadable streams", 1.0);
            Ok(())
        }
    }
}

/// Whether a colour space is the Pattern space (read.ts's `space === PATTERN`).
pub fn is_pattern_space(cs: &Rc<RefCell<ColorSpace>>) -> bool {
    matches!(cs.borrow().kind, Kind::Pattern)
}
