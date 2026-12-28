//! read.ts's class Painter, slice 2e, in Rust: the struct with every field the TypeScript keeps, the graphics state
//! a page starts with, and the small state methods (shown, seeThrough, seeThroughPictures, layerNow, ocState, skip,
//! skipType3). The later slices port the shadings, patterns, Type 3 glyphs, pictures, annotations and draw().
//!
//! Values that are JavaScript strings are kept as UTF-16 units (Vec<u16>), so a name is the same text the TypeScript
//! holds. Counters the TypeScript keeps as numbers are f64 where the file can set them, usize where they only count.
//! A colour space is shared the way a JavaScript object is (Rc<RefCell<..>>): its tint cache is one cache for every
//! state that holds it.

use std::cell::RefCell;
use std::collections::{HashMap, HashSet};
use std::rc::Rc;

use crate::colour::{self, ColorSpace};
use crate::file::{name_of, Dict, Obj, Reader};
use crate::font_load::Font;
use crate::geometry::{Clip, Pt, M6};
use crate::page_parts::{text_of, OptionalContent};

/// An RGB colour (read.ts's PdfColor), each component 0 to 1.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct PdfColor {
    pub r: f64,
    pub g: f64,
    pub b: f64,
}

/// read.ts's gray(v): the same level in each component.
pub fn gray(v: f64) -> PdfColor {
    PdfColor { r: v, g: v, b: v }
}

#[derive(Clone, Debug, PartialEq)]
pub struct PdfSubpath {
    pub points: Vec<Pt>,
    pub closed: bool,
}

/// A gradient fill (read.ts's PdfGradient): `shape` 1 for linear, 2 for radial; each stop is a place and a colour.
#[derive(Clone, Debug, PartialEq)]
pub struct PdfGradient {
    pub shape: u8,
    pub origin: Pt,
    pub u: Pt,
    pub v: Pt,
    pub stops: Vec<(f64, PdfColor)>,
}

/// A path on the page (read.ts's PdfPath). The optional fields are absent when the TypeScript leaves them out.
#[derive(Clone, Debug, PartialEq)]
pub struct PdfPath {
    pub subpaths: Vec<PdfSubpath>,
    pub stroke: Option<PdfColor>,
    pub fill: Option<PdfColor>,
    pub width: f64,
    pub dashes: Vec<f64>,
    pub cap: f64,
    pub join: f64,
    pub miter: f64,
    pub layer: Option<Vec<u16>>,
    pub fill_opacity: Option<f64>,
    pub stroke_opacity: Option<f64>,
    pub gradient: Option<PdfGradient>,
}

/// A text on the page (read.ts's PdfText).
#[derive(Clone, Debug, PartialEq)]
pub struct PdfText {
    pub at: Pt,
    pub angle: f64,
    pub size: f64,
    /// how far the text runs along its baseline
    pub width: f64,
    pub text: Vec<u16>,
    pub color: PdfColor,
    pub opacity: Option<f64>,
    pub layer: Option<Vec<u16>>,
    pub face: Option<Vec<u16>>,
    pub bold: Option<bool>,
    pub italic: Option<bool>,
}

/// A picture's pixels with the mask a JPEG brings (read.ts's PdfPicture.alpha).
#[derive(Clone, Debug, PartialEq)]
pub struct PictureAlpha {
    pub width: f64,
    pub height: f64,
    pub bytes: Vec<u8>,
}

/// A picture on the page (read.ts's PdfPicture): its box in page points, its pixels, and what it is drawn with.
#[derive(Clone, Debug)]
pub struct PdfPicture {
    pub x0: f64,
    pub y0: f64,
    pub x1: f64,
    pub y1: f64,
    /// "image/png" or "image/jpeg"
    pub mime: &'static str,
    pub bytes: Vec<u8>,
    pub width: f64,
    pub height: f64,
    pub alpha: Option<PictureAlpha>,
    pub over: usize,
    pub layer: Option<Vec<u16>>,
    pub opacity: Option<f64>,
    pub cut: Option<crate::geometry::PictureCut>,
    pub corners: Option<Vec<Pt>>,
    pub clip_outline: Option<Vec<Pt>>,
}

/// An interactive form's text field on the page (read.ts's PdfField).
#[derive(Clone, Debug, PartialEq)]
pub struct PdfField {
    pub name: Vec<u16>,
    pub value: Option<Vec<u16>>,
    pub bbox: crate::geometry::BBox,
    pub drawn: bool,
}

/// A shading's fitted stops and middle colour (read.ts's stopCache entries).
#[derive(Clone, Debug, PartialEq)]
pub struct StopFit {
    pub stops: Vec<(f64, PdfColor)>,
    pub mid: PdfColor,
}

/// The graphics state (read.ts's GState). Colour spaces are shared, as the TypeScript shares them.
pub struct GState {
    pub ctm: M6,
    pub stroke_space: Rc<RefCell<ColorSpace>>,
    pub fill_space: Rc<RefCell<ColorSpace>>,
    pub stroke: Option<PdfColor>,
    pub fill: Option<PdfColor>,
    /// /CA for stroking, /ca for everything else
    pub stroke_alpha: f64,
    pub fill_alpha: f64,
    pub line_width: f64,
    /// the dash array in user units, empty when solid
    pub dash: Vec<f64>,
    pub cap: f64,
    pub join: f64,
    pub miter: f64,
    pub clip: Clip,
    /// the shading a Pattern fill paints with (type 2): the shading and its matrix to the page
    pub fill_shading: Option<(Obj, M6)>,
    pub base: M6,
    pub font: Option<Rc<Font>>,
    pub size: f64,
    pub char_space: f64,
    pub word_space: f64,
    pub h_scale: f64,
    pub leading: f64,
    pub rise: f64,
    pub render: f64,
    /// inside a Type 3 glyph that starts with d1: its colour operators are ignored
    pub uncoloured: bool,
}

impl GState {
    /// A copy of the state (read.ts's `{ ...st }`): the colour spaces are shared, the rest is copied.
    pub fn copy(&self) -> GState {
        GState {
            ctm: self.ctm,
            stroke_space: Rc::clone(&self.stroke_space),
            fill_space: Rc::clone(&self.fill_space),
            stroke: self.stroke,
            fill: self.fill,
            stroke_alpha: self.stroke_alpha,
            fill_alpha: self.fill_alpha,
            line_width: self.line_width,
            dash: self.dash.clone(),
            cap: self.cap,
            join: self.join,
            miter: self.miter,
            clip: self.clip.clone(),
            fill_shading: self.fill_shading.clone(),
            base: self.base,
            font: self.font.clone(),
            size: self.size,
            char_space: self.char_space,
            word_space: self.word_space,
            h_scale: self.h_scale,
            leading: self.leading,
            rise: self.rise,
            render: self.render,
            uncoloured: self.uncoloured,
        }
    }
}

/// read.ts's startState: the graphics state a page or an annotation starts with, under `ctm`: black, solid, unclipped.
pub fn start_state(ctm: M6) -> GState {
    GState {
        ctm,
        stroke_space: Rc::new(RefCell::new(colour::device_gray())),
        fill_space: Rc::new(RefCell::new(colour::device_gray())),
        stroke: Some(gray(0.0)),
        fill: Some(gray(0.0)),
        stroke_alpha: 1.0,
        fill_alpha: 1.0,
        line_width: 1.0,
        dash: Vec::new(),
        cap: 0.0,
        join: 0.0,
        miter: 10.0,
        clip: Clip { rect: None, shaped: false, shape: None },
        fill_shading: None,
        base: ctm,
        font: None,
        size: 0.0,
        char_space: 0.0,
        word_space: 0.0,
        h_scale: 100.0,
        leading: 0.0,
        rise: 0.0,
        render: 0.0,
        uncoloured: false,
    }
}

/// A marked-content entry that is open (BMC, BDC, or an XObject with /OC): a hidden one hides what is inside.
#[derive(Clone, Debug, PartialEq)]
pub struct Mark {
    pub hidden: bool,
    pub name: Option<Vec<u16>>,
    /// its property list has an /ActualText (read.ts's `actual`)
    pub actual: bool,
}

/// The text run being joined: the last text and where its baseline ended.
pub struct Run {
    pub text: PdfText,
    pub end: Pt,
    /// where the run's text sits in the Painter's texts (read.ts keeps one object for both)
    pub index: usize,
    /// spaces followed it, not written yet
    pub spaced: bool,
}

/// read.ts's MAX_FORM_DEPTH: the deepest Form XObject, Type 3 glyph or tiling pattern cell nesting that is followed.
pub const MAX_FORM_DEPTH: usize = 12;

/// read.ts's draw(data, res, gs, depth) as the Painter's callers give it (the later slices' hook): the content stream,
/// its resources, its state and the depth of the forms it is inside. Painter::draw is the one the module uses.
pub type DrawFn = for<'b, 'c> fn(&'b mut Painter<'c>, &[u8], Option<&Dict>, &GState, usize) -> Result<(), String>;

/// What a page's Type 3 glyphs share (read.ts's Type3State): glyph count, fonts running now, decoded bodies (by the
/// stream's identity), what the glyph runs left out, and whether a soft mask was seen inside a glyph.
pub struct Type3State {
    pub glyphs: usize,
    pub active: HashSet<usize>,
    pub bodies: HashMap<usize, Rc<Vec<u8>>>,
    pub skipped: Vec<(String, f64)>,
    pub masked: bool,
}

/// The file's optional content as ocState reads it: the answer for one object (read.ts's ocState).
#[derive(Clone, Debug, PartialEq)]
pub struct OcState {
    pub on: bool,
    pub name: Option<Vec<u16>>,
}

/// Adds `n` to the count of `kind` in an insertion-ordered record (read.ts's `this.skipped[kind] = (... ?? 0) + n`).
pub fn add_count(list: &mut Vec<(String, f64)>, kind: &str, n: f64) {
    match list.iter_mut().find(|(k, _)| k == kind) {
        Some(entry) => entry.1 += n,
        None => list.push((kind.to_string(), n)),
    }
}

/// The Painter. Holds the Reader (shared with the caller, as the TypeScript shares it) and the file's optional content.
pub struct Painter<'a> {
    pub r: &'a mut Reader,
    pub oc: OptionalContent,
    /// whether an axial or concentric radial shading that fits comes in as one gradient fill (else as bands)
    pub as_gradients: bool,
    pub paths: Vec<PdfPath>,
    pub texts: Vec<PdfText>,
    pub pictures: Vec<PdfPicture>,
    /// the text fields with a widget on the page, in the order the annotations list them
    pub fields: Vec<PdfField>,
    /// what was left out, by kind, in the order the TypeScript's record keeps
    pub skipped: Vec<(String, f64)>,
    /// the fonts by their dictionary's identity (read.ts's fonts cache)
    pub fonts: HashMap<usize, Rc<Font>>,
    pub run: Option<Run>,
    /// the marked-content entries open now
    pub marks: Vec<Mark>,
    /// set when a painted thing was under a clip that is not a rectangle, which is not applied
    pub shaped_clip: bool,
    /// how many gradients were painted as their middle colour
    pub flat_gradients: usize,
    /// how many gradients were painted as bands of solid colour
    pub banded_gradients: usize,
    /// how many gradients came in as one shape with a gradient fill (PdfPath.gradient)
    pub gradients_filled: usize,
    /// the Type 3 state this page shares with the patterns it reads
    pub t3: Type3State,
    /// the fitted stops and middle colour of each shading (None when it has none that fit), by its dictionary
    pub stop_cache: HashMap<usize, Option<StopFit>>,
    /// the predefined CMap files (name, text) the fonts read (read.ts's predefined CMaps, carried for font calls)
    pub cmap_texts: Rc<Vec<(String, Option<String>)>>,
}

impl<'a> Painter<'a> {
    /// read.ts's `new Painter(r, oc, asGradients)`.
    pub fn new(r: &'a mut Reader, oc: OptionalContent, as_gradients: bool) -> Painter<'a> {
        Painter {
            r,
            oc,
            as_gradients,
            paths: Vec::new(),
            texts: Vec::new(),
            pictures: Vec::new(),
            fields: Vec::new(),
            skipped: Vec::new(),
            fonts: HashMap::new(),
            run: None,
            marks: Vec::new(),
            shaped_clip: false,
            flat_gradients: 0,
            banded_gradients: 0,
            gradients_filled: 0,
            t3: Type3State { glyphs: 0, active: HashSet::new(), bodies: HashMap::new(), skipped: Vec::new(), masked: false },
            stop_cache: HashMap::new(),
            cmap_texts: Rc::new(Vec::new()),
        }
    }

    /// Whether what is drawn now is shown: no open entry hides it.
    pub fn shown(&self) -> bool {
        !self.marks.iter().any(|m| m.hidden)
    }

    /// The name of the innermost open entry that has one: the PDF layer what is drawn now belongs to.
    pub fn layer_now(&self) -> Option<Vec<u16>> {
        self.marks.iter().rev().find_map(|m| m.name.clone())
    }

    /// Gives the paths painted from `from` on the graphics state's constant alphas: /ca on fills, /CA on strokes.
    pub fn see_through(&mut self, from: usize, st: &GState) {
        if st.fill_alpha >= 1.0 && st.stroke_alpha >= 1.0 {
            return;
        }
        for p in self.paths.iter_mut().skip(from) {
            if p.fill.is_some() && st.fill_alpha < 1.0 {
                p.fill_opacity = Some(st.fill_alpha);
            }
            if p.stroke.is_some() && st.stroke_alpha < 1.0 {
                p.stroke_opacity = Some(st.stroke_alpha);
            }
        }
    }

    /// Gives the pictures drawn from `from` on the graphics state's /ca, which a picture is painted with.
    pub fn see_through_pictures(&mut self, from: usize, st: &GState) {
        if st.fill_alpha < 1.0 {
            for p in self.pictures.iter_mut().skip(from) {
                p.opacity = Some(st.fill_alpha);
            }
        }
    }

    /// Whether an optional content group or membership dictionary `o` is on, and the name of the group it shows.
    pub fn oc_state(&mut self, o: &Obj, depth: u32) -> Result<OcState, String> {
        let d = match self.r.get(o)? {
            Obj::Dict(d) => d,
            _ => return Ok(OcState { on: true, name: None }),
        };
        let ty = self.r.field(&d, "Type")?;
        if name_of(Some(&ty)) == Some("OCMD") && depth < 8 {
            let raw = d.get("OCGs").cloned();
            let v = match &raw {
                Some(x) => self.r.get(x)?,
                None => Obj::Null,
            };
            let list: Vec<Obj> = match (&v, &raw) {
                (Obj::Arr(items), _) => items.iter().cloned().collect(),
                (_, None) => Vec::new(),
                (_, Some(x)) => vec![x.clone()],
            };
            let mut states = Vec::with_capacity(list.len());
            for m in &list {
                states.push(self.oc_state(m, depth + 1)?);
            }
            let pol = self.r.field(&d, "P")?;
            let policy = name_of(Some(&pol)).unwrap_or("AnyOn");
            let on = if states.is_empty() {
                true
            } else {
                match policy {
                    "AllOn" => states.iter().all(|s| s.on),
                    "AnyOff" => states.iter().any(|s| !s.on),
                    "AllOff" => states.iter().all(|s| !s.on),
                    _ => states.iter().any(|s| s.on),
                }
            };
            return Ok(OcState { on, name: states.first().and_then(|s| s.name.clone()) });
        }
        let (n, name) = match o {
            Obj::Ref(rf) => {
                let n = rf.num;
                (Some(n), self.oc.names.iter().find(|(k, _)| *k == n).map(|(_, v)| v.clone()))
            }
            _ => {
                let nm = self.r.field(&d, "Name")?;
                (None, text_of(&nm))
            }
        };
        let on = match n {
            None => true,
            Some(n) => !self.oc.off.contains(&n),
        };
        Ok(OcState { on, name })
    }

    /// Counts one thing left out of the page (read.ts's skip).
    pub fn skip(&mut self, kind: &str, n: f64) {
        add_count(&mut self.skipped, kind, n);
    }

    /// Counts one thing a Type 3 glyph run left out (read.ts's skipType3).
    pub fn skip_type3(&mut self, kind: &str) {
        add_count(&mut self.t3.skipped, kind, 1.0);
    }
}
