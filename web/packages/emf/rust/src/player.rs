//! read.ts's Player in Rust, step for step: the device context (its pens, brushes, fonts, mapping, world transform and
//! clip), the path brackets, the figures, and what each record draws into the page's paths, texts and pictures.

use crate::clip::{self, ClipOp, Region, RegionBox};
use crate::picture::{self, Rgba};
use crate::types::{skip_into, Alpha, Col, EmfPage, PdfPath, Picture, Sub, Text, P};
use rodeo_codecs::dib::{self, Rgb, SrcRect};
use rodeo_format::js;
use std::collections::HashMap;

pub const PT_PER_MM: f64 = 72.0 / 25.4;
/// straight pieces a Bézier curve becomes
const BEZIER_STEPS: usize = 12;
/// straight pieces a whole ellipse becomes
const ELLIPSE_STEPS: f64 = 64.0;
/// the most straight pieces an AngleArc record's sweep may become: 2^22 (65,536 turns); read.ts's MAX_ARC_STEPS
const MAX_ARC_STEPS: f64 = 4_194_304.0;
/// an em as a share of a font's cell height (a positive LOGFONT height)
const EM_PER_CELL: f64 = 1.0 / 1.15;
pub const ASCENT: f64 = 0.905;
pub const DESCENT: f64 = 0.212;

// mapping modes
const MM_TEXT: u32 = 1;
const MM_ISOTROPIC: u32 = 7;
const MM_ANISOTROPIC: u32 = 8;

// pens
const PS_NULL: u32 = 5;
const PS_USERSTYLE: u32 = 7;
const PS_STYLE_MASK: u32 = 0xf;
const PS_ENDCAP_MASK: u32 = 0xf00;
const PS_ENDCAP_SQUARE: u32 = 0x100;
const PS_ENDCAP_FLAT: u32 = 0x200;
const PS_JOIN_MASK: u32 = 0xf000;
const PS_JOIN_BEVEL: u32 = 0x1000;
const PS_JOIN_MITER: u32 = 0x2000;
const PS_GEOMETRIC: u32 = 0x10000;
const PS_TYPE_MASK: u32 = 0xf0000;

pub const BS_SOLID: u32 = 0;
pub const BS_NULL: u32 = 1;
pub const BS_HATCHED: u32 = 2;
pub const OPAQUE: u32 = 2;
pub const GRADIENT_RECT_V: u32 = 1;
pub const GRADIENT_TRIANGLE: u32 = 2;

const HS_HORIZONTAL: u32 = 0;
const HS_VERTICAL: u32 = 1;
const HS_FDIAGONAL: u32 = 2;
const HS_BDIAGONAL: u32 = 3;
const HS_CROSS: u32 = 4;
const HS_DIAGCROSS: u32 = 5;
/// the most lines one hatch family may have on a shape; a denser one is left out and counted
const MAX_HATCH_LINES: f64 = 4000.0;
/// the straight pieces a gradient's band is drawn in, at most
const MAX_GRADIENT_BANDS: f64 = 64.0;

// text
const TA_UPDATECP: u32 = 1;
const TA_HMASK: u32 = 6;
const TA_RIGHT: u32 = 2;
const TA_CENTER: u32 = 6;
const TA_VMASK: u32 = 24;
const TA_BOTTOM: u32 = 8;
const TA_BASELINE: u32 = 24;
const AD_CLOCKWISE: u32 = 2;
pub const STOCK: u64 = 0x8000_0000;

// raster operations and clip modes
pub const SRCCOPY: u32 = 0xcc0020;
const SRCAND: u32 = 0x8800c6;
const SRCPAINT: u32 = 0xee0086;
pub const PATCOPY: u32 = 0xf00021;
pub const BLACKNESS: u32 = 0x000042;
pub const WHITENESS: u32 = 0xff0062;
pub const DSTNOP: u32 = 0x00aa0029;
pub const RGN_AND: u32 = 1;
pub const RGN_OR: u32 = 2;
pub const RGN_XOR: u32 = 3;
pub const RGN_DIFF: u32 = 4;
pub const RGN_COPY: u32 = 5;

/// A logical rectangle: its left, top, right and bottom (the record's order as the TypeScript names them).
#[derive(Clone, Copy, Debug)]
pub struct Lrtb {
    pub l: f64,
    pub t: f64,
    pub r: f64,
    pub btm: f64,
}

/// A rectangle in a bitmap's or the page's units: x, y, w and h (SrcRect and the destinations).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

/// A bitmap a record names: its header and bits in the file, and how big they are (read.ts's Dib).
#[derive(Clone, Copy, Debug)]
pub struct Dib {
    pub bmi: f64,
    pub bmi_size: f64,
    pub bits: f64,
    pub bits_size: f64,
}

/// eM11, eM12, eM21, eM22, eDx, eDy
pub type Xform = [f64; 6];
pub const IDENTITY: Xform = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0];

#[derive(Clone, Debug)]
pub struct Pen {
    pub color: Option<Col>,
    pub width: Option<f64>,
    pub dashes: Vec<f64>,
    pub cap: f64,
    pub join: f64,
}

#[derive(Clone, Debug)]
pub struct Brush {
    pub color: Option<Col>,
    pub hatch: Option<f64>,
}

#[derive(Clone, Debug)]
pub struct Font {
    pub height: f64,
    pub escapement: f64,
    pub face: Vec<u16>,
    pub bold: bool,
    pub italic: bool,
}

#[derive(Clone, Debug)]
pub enum Gdi {
    Pen(Pen),
    Brush(Brush),
    Font(Font),
    Other,
}

#[derive(Clone)]
struct Dc {
    pen: Pen,
    brush: Brush,
    font: Font,
    text_color: Col,
    text_align: u32,
    map_mode: u32,
    window_org: P,
    window_ext: P,
    viewport_org: P,
    viewport_ext: P,
    world: Xform,
    clockwise: bool,
    at: P,
    clip: Option<Region>,
    miter: f64,
    background: Col,
    bk_opaque: bool,
}

/// A gradient's vertex: a logical point and its colour.
#[derive(Clone, Copy, Debug)]
pub struct GradVertex {
    pub x: f64,
    pub y: f64,
    pub c: Col,
}

pub const BLACK: Col = Col { r: 0.0, g: 0.0, b: 0.0 };
pub const WHITE: Col = Col { r: 1.0, g: 1.0, b: 1.0 };

/// Makes a colour from 0 to 255 channels (read.ts's rgb).
pub fn rgb(r: f64, g: f64, b: f64) -> Col {
    Col { r: r / 255.0, g: g / 255.0, b: b / 255.0 }
}

fn stock_font(face: &str) -> Font {
    Font { height: -12.0, escapement: 0.0, face: face.encode_utf16().collect(), bold: false, italic: false }
}

fn plain_pen(color: Option<Col>, width: Option<f64>) -> Pen {
    Pen { color, width, dashes: Vec::new(), cap: 1.0, join: 1.0 }
}

/// The stock object GetStockObject gives for an index (0 to 19 where one is set).
fn stock_object(index: u64) -> Option<Gdi> {
    Some(match index {
        0 => Gdi::Brush(Brush { color: Some(rgb(255.0, 255.0, 255.0)), hatch: None }),
        1 => Gdi::Brush(Brush { color: Some(rgb(192.0, 192.0, 192.0)), hatch: None }),
        2 => Gdi::Brush(Brush { color: Some(rgb(128.0, 128.0, 128.0)), hatch: None }),
        3 => Gdi::Brush(Brush { color: Some(rgb(64.0, 64.0, 64.0)), hatch: None }),
        4 => Gdi::Brush(Brush { color: Some(BLACK), hatch: None }),
        5 => Gdi::Brush(Brush { color: None, hatch: None }),
        6 => Gdi::Pen(plain_pen(Some(rgb(255.0, 255.0, 255.0)), None)),
        7 => Gdi::Pen(plain_pen(Some(BLACK), None)),
        8 => Gdi::Pen(plain_pen(None, None)),
        10 | 11 | 16 => Gdi::Font(stock_font("Courier New")),
        12 | 13 | 14 | 17 => Gdi::Font(stock_font("Arial")),
        18 => Gdi::Brush(Brush { color: Some(rgb(255.0, 255.0, 255.0)), hatch: None }),
        19 => Gdi::Pen(plain_pen(Some(BLACK), None)),
        _ => return None,
    })
}

/// The COLORREF's colour (read.ts's colorRef).
pub fn color_ref(v: u32) -> Col {
    rgb((v & 0xff) as f64, ((v >> 8) & 0xff) as f64, ((v >> 16) & 0xff) as f64)
}

/// The dash lists of the predefined pen styles (on and off lengths, in logical units), by style.
fn predefined_dashes(style: u32) -> Option<Vec<f64>> {
    Some(match style {
        1 => vec![18.0, 6.0],
        2 => vec![3.0, 3.0],
        3 => vec![9.0, 3.0, 3.0, 3.0],
        4 => vec![9.0, 3.0, 3.0, 3.0, 3.0, 3.0],
        8 => vec![0.0, 1.0],
        _ => return None,
    })
}

/// A pen made by CreatePen or CreatePenIndirect.
pub fn pen_of(style: u32, width: f64, colour: u32) -> Gdi {
    let s = style & PS_STYLE_MASK;
    let dashes = if s == PS_NULL { Vec::new() } else { predefined_dashes(s).unwrap_or_default() };
    Gdi::Pen(Pen { color: if s == PS_NULL { None } else { Some(color_ref(colour)) }, width: if width > 0.0 { Some(width) } else { None }, dashes, cap: 1.0, join: 1.0 })
}

/// A brush made by CreateBrushIndirect: solid, hatched or null.
pub fn brush_of(style: u32, colour: u32, hatch: f64) -> Gdi {
    if style == BS_SOLID {
        return Gdi::Brush(Brush { color: Some(color_ref(colour)), hatch: None });
    }
    if style == BS_HATCHED {
        return Gdi::Brush(Brush { color: Some(color_ref(colour)), hatch: Some(hatch) });
    }
    Gdi::Brush(Brush { color: None, hatch: None })
}

/// A font made by CreateFontIndirect or ExtCreateFontIndirect.
pub fn font_of(height: f64, escapement: f64, weight: f64, italic: bool, face: Vec<u16>) -> Gdi {
    // `height || -12`: a zero (or NaN) height is -12
    let h = if height == 0.0 || height.is_nan() { -12.0 } else { height };
    Gdi::Font(Font { height: h, escapement, face, bold: weight >= 600.0, italic })
}

fn cap_of(style: u32) -> f64 {
    let c = style & PS_ENDCAP_MASK;
    if c == PS_ENDCAP_FLAT {
        0.0
    } else if c == PS_ENDCAP_SQUARE {
        2.0
    } else {
        1.0
    }
}

fn join_of(style: u32) -> f64 {
    let j = style & PS_JOIN_MASK;
    if j == PS_JOIN_MITER {
        0.0
    } else if j == PS_JOIN_BEVEL {
        2.0
    } else {
        1.0
    }
}

/// A dash list in PdfPath's form: a dash positive, a gap negative, a dot 0. An odd list repeats.
fn pdf_dashes(list: &[f64]) -> Vec<f64> {
    let arr: Vec<f64> = if list.len() % 2 == 1 { list.iter().chain(list.iter()).copied().collect() } else { list.to_vec() };
    if !arr.iter().any(|&v| v > 0.0) {
        return Vec::new();
    }
    arr.iter()
        .enumerate()
        .map(|(i, &v)| {
            let p = v.abs();
            if i % 2 == 0 {
                p
            } else if p > 0.0 {
                -p
            } else {
                -1e-6
            }
        })
        .collect()
}

pub fn compose(a: Xform, b: Xform) -> Xform {
    [
        a[0] * b[0] + a[1] * b[2],
        a[0] * b[1] + a[1] * b[3],
        a[2] * b[0] + a[3] * b[2],
        a[2] * b[1] + a[3] * b[3],
        a[4] * b[0] + a[5] * b[2] + b[4],
        a[4] * b[1] + a[5] * b[3] + b[5],
    ]
}

/// The clip operation a GDI combine mode names.
fn op_of(mode: u32) -> ClipOp {
    match mode {
        RGN_AND => ClipOp::And,
        RGN_OR => ClipOp::Or,
        RGN_XOR => ClipOp::Xor,
        RGN_DIFF => ClipOp::Diff,
        _ => ClipOp::Copy,
    }
}

/// Subpaths being built, in page points: the figures done and the open one.
#[derive(Clone, Debug, Default)]
pub struct Figures {
    done: Vec<Sub>,
    open: Option<Vec<P>>,
}

impl Figures {
    pub fn new() -> Figures {
        Figures::default()
    }

    pub fn mv(&mut self, p: P) {
        self.end();
        self.open = Some(vec![p]);
    }

    pub fn line(&mut self, p: P, from: P) {
        match self.open.as_mut() {
            Some(o) => o.push(p),
            None => self.open = Some(vec![from, p]),
        }
    }

    pub fn close(&mut self) {
        if let Some(o) = self.open.take() {
            if o.len() > 1 {
                self.done.push(Sub { points: o, closed: true });
            }
        }
    }

    pub fn end(&mut self) {
        if let Some(o) = self.open.take() {
            if o.len() > 1 {
                self.done.push(Sub { points: o, closed: false });
            }
        }
    }

    pub fn take(&mut self) -> Vec<Sub> {
        self.end();
        std::mem::take(&mut self.done)
    }
}

/// The bounds of a box of points (read.ts's bboxOf), by JavaScript's Math.min and Math.max.
#[derive(Clone, Copy, Debug)]
pub struct BBox {
    pub x0: f64,
    pub y0: f64,
    pub x1: f64,
    pub y1: f64,
}

fn bbox_of(points: &[P]) -> BBox {
    let xs: Vec<f64> = points.iter().map(|p| p.x).collect();
    let ys: Vec<f64> = points.iter().map(|p| p.y).collect();
    BBox { x0: js::min_of(&xs), y0: js::min_of(&ys), x1: js::max_of(&xs), y1: js::max_of(&ys) }
}

fn overlaps(a: BBox, b: BBox) -> bool {
    a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1
}

fn region_bbox(r: &RegionBox) -> BBox {
    BBox { x0: r.x0, y0: r.y0, x1: r.x1, y1: r.y1 }
}

/// Whether a region is one axis-aligned rectangle (clip::is_rectangle).
fn is_rect(r: &Region) -> bool {
    clip::is_rectangle(r)
}

/// A pixel is dark (opaque in a mask): its channels' sum is under 384.
pub fn dark(r: u8, g: u8, b: u8) -> bool {
    (r as u32 + g as u32 + b as u32) < 384
}

/// A colour part way from `a` to `b`.
fn mix(a: Col, b: Col, t: f64) -> Col {
    Col { r: a.r + (b.r - a.r) * t, g: a.g + (b.g - a.g) * t, b: a.b + (b.b - a.b) * t }
}

/// A DIB's pixels as RGBA (opaque, or see-through where `alpha` says).
fn rgba_of(px: &Rgb, alpha: Option<&[u8]>) -> Vec<u8> {
    let n = px.width * px.height;
    let mut out = vec![0u8; n * 4];
    for i in 0..n {
        out[4 * i] = px.rgb[3 * i];
        out[4 * i + 1] = px.rgb[3 * i + 1];
        out[4 * i + 2] = px.rgb[3 * i + 2];
        out[4 * i + 3] = match alpha {
            Some(a) => a[i],
            None => 255,
        };
    }
    out
}

/// The codecs' source rectangle for one of ours (whole numbers from the file).
fn src_rect(r: Rect) -> SrcRect {
    SrcRect { x: r.x as i64, y: r.y as i64, w: r.w as i64, h: r.h as i64 }
}

fn rects_same(a: Rect, b: Rect) -> bool {
    a.x == b.x && a.y == b.y && a.w == b.w && a.h == b.h
}

/// A bitmap's read result: the pixels, or the message read.ts counts as "bitmaps not read".
pub type Bitmap = Result<Rgb, String>;

/// The metafile player: what a file's records draw.
pub struct Player {
    pub paths: Vec<PdfPath>,
    pub texts: Vec<Text>,
    pub pictures: Vec<Picture>,
    pub skipped: Vec<(String, f64)>,
    pub notes: Vec<String>,
    objects: HashMap<u64, Gdi>,
    saved: Vec<Dc>,
    dc: Dc,
    path: Option<Figures>,
    in_bracket: bool,
    /// EMF+ comments seen
    pub plus: f64,
    /// a SRCAND bitmap waiting for the SRCPAINT that completes a masked picture
    pending_mask: Option<(Rect, Rgb)>,
    mm_per_px: P,
    frame: P,
    height_mm: f64,
}

impl Player {
    /// A player for a device whose pixel is `mm_per_px` millimetres, with its frame's top-left at `frame` (millimetres) and
    /// a page `height_mm` high.
    pub fn new(mm_per_px: P, frame: P, height_mm: f64) -> Player {
        let dc = Dc {
            pen: plain_pen(Some(BLACK), None),
            brush: Brush { color: Some(rgb(255.0, 255.0, 255.0)), hatch: None },
            font: stock_font("Arial"),
            text_color: BLACK,
            text_align: 0,
            map_mode: MM_TEXT,
            window_org: P { x: 0.0, y: 0.0 },
            window_ext: P { x: 1.0, y: 1.0 },
            viewport_org: P { x: 0.0, y: 0.0 },
            viewport_ext: P { x: 1.0, y: 1.0 },
            world: IDENTITY,
            clockwise: false,
            at: P { x: 0.0, y: 0.0 },
            clip: None,
            miter: 10.0,
            background: WHITE,
            bk_opaque: true,
        };
        Player {
            paths: Vec::new(),
            texts: Vec::new(),
            pictures: Vec::new(),
            skipped: Vec::new(),
            notes: Vec::new(),
            objects: HashMap::new(),
            saved: Vec::new(),
            dc,
            path: None,
            in_bracket: false,
            plus: 0.0,
            pending_mask: None,
            mm_per_px,
            frame,
            height_mm,
        }
    }

    pub fn skip(&mut self, kind: &str) {
        self.skip_n(kind, 1.0);
    }

    pub fn skip_n(&mut self, kind: &str, n: f64) {
        skip_into(&mut self.skipped, kind, n);
    }

    /// A sentence about the file that the reader reads but does not apply, once.
    pub fn note(&mut self, text: &str) {
        if !self.notes.iter().any(|n| n == text) {
            self.notes.push(text.to_string());
        }
    }

    // ---- mapping ---------------------------------------------------------------------------

    /// Device pixels per page-space unit along x and y, as the mapping mode has them.
    fn scales(&self) -> P {
        let dc = &self.dc;
        if let Some(fixed) = fixed_mm(dc.map_mode) {
            return P { x: fixed / self.mm_per_px.x, y: -fixed / self.mm_per_px.y };
        }
        if dc.map_mode != MM_ISOTROPIC && dc.map_mode != MM_ANISOTROPIC {
            return P { x: 1.0, y: 1.0 };
        }
        let sx = if dc.window_ext.x != 0.0 && !dc.window_ext.x.is_nan() { dc.viewport_ext.x / dc.window_ext.x } else { 1.0 };
        let sy = if dc.window_ext.y != 0.0 && !dc.window_ext.y.is_nan() { dc.viewport_ext.y / dc.window_ext.y } else { 1.0 };
        if dc.map_mode == MM_ANISOTROPIC {
            return P { x: sx, y: sy };
        }
        let s = js::min(sx.abs(), sy.abs());
        P { x: js::sign(truthy_or(sx, 1.0)) * s, y: js::sign(truthy_or(sy, 1.0)) * s }
    }

    /// The whole logical-to-page-millimetre transform (y down).
    fn to_mm(&self) -> Xform {
        let dc = &self.dc;
        let s = self.scales();
        let sx = s.x * self.mm_per_px.x;
        let sy = s.y * self.mm_per_px.y;
        let page: Xform = [
            sx,
            0.0,
            0.0,
            sy,
            (dc.viewport_org.x - dc.window_org.x * s.x) * self.mm_per_px.x - self.frame.x,
            (dc.viewport_org.y - dc.window_org.y * s.y) * self.mm_per_px.y - self.frame.y,
        ];
        compose(dc.world, page)
    }

    /// A logical point in page points (y up from the frame's bottom).
    pub fn pt(&self, x: f64, y: f64) -> P {
        let m = self.to_mm();
        let mx = x * m[0] + y * m[2] + m[4];
        let my = x * m[1] + y * m[3] + m[5];
        P { x: mx * PT_PER_MM, y: (self.height_mm - my) * PT_PER_MM }
    }

    /// A logical length in points (the transform's mean scale).
    pub fn len(&self, n: f64) -> f64 {
        let m = self.to_mm();
        n.abs() * (m[0] * m[3] - m[1] * m[2]).abs().sqrt() * PT_PER_MM
    }

    /// Whether the logical y axis runs up the page.
    fn y_up(&self) -> bool {
        let m = self.to_mm();
        m[0] * m[3] - m[1] * m[2] < 0.0
    }

    /// Whether the transform keeps the axes square to the page.
    fn axis_aligned(&self) -> bool {
        let m = self.to_mm();
        m[1].abs() < 1e-9 && m[2].abs() < 1e-9
    }

    /// The corners of a logical rectangle, in page points.
    pub fn rect_points(&self, l: f64, t: f64, r: f64, b: f64) -> Vec<P> {
        vec![self.pt(l, t), self.pt(r, t), self.pt(r, b), self.pt(l, b)]
    }

    // ---- state -----------------------------------------------------------------------------

    pub fn set_map_mode(&mut self, mode: u32) {
        self.dc.map_mode = mode;
    }

    pub fn set_window_org(&mut self, p: P) {
        self.dc.window_org = p;
    }

    pub fn set_window_ext(&mut self, p: P) {
        if self.dc.map_mode == MM_ISOTROPIC || self.dc.map_mode == MM_ANISOTROPIC {
            self.dc.window_ext = p;
        }
    }

    pub fn set_viewport_org(&mut self, p: P) {
        self.dc.viewport_org = p;
    }

    pub fn set_viewport_ext(&mut self, p: P) {
        if self.dc.map_mode == MM_ISOTROPIC || self.dc.map_mode == MM_ANISOTROPIC {
            self.dc.viewport_ext = p;
        }
    }

    /// SetViewportExtEx and SetWindowExtEx's scalings (`xn/xd`, `yn/yd`); a zero denominator does nothing.
    pub fn scale_ext(&mut self, viewport: bool, xn: f64, xd: f64, yn: f64, yd: f64) {
        if xd == 0.0 || yd == 0.0 || xd.is_nan() || yd.is_nan() {
            return;
        }
        let e = if viewport { self.dc.viewport_ext } else { self.dc.window_ext };
        let next = P { x: (e.x * xn) / xd, y: (e.y * yn) / yd };
        if viewport {
            self.set_viewport_ext(next);
        } else {
            self.set_window_ext(next);
        }
    }

    pub fn set_world(&mut self, x: Xform, mode: Option<u32>) {
        match mode {
            None | Some(4) => self.dc.world = x,
            Some(1) => self.dc.world = IDENTITY,
            Some(2) => self.dc.world = compose(x, self.dc.world),
            Some(3) => self.dc.world = compose(self.dc.world, x),
            _ => {}
        }
    }

    pub fn set_text_color(&mut self, c: Col) {
        self.dc.text_color = c;
    }

    pub fn set_text_align(&mut self, a: u32) {
        self.dc.text_align = a;
    }

    pub fn set_arc_direction(&mut self, d: u32) {
        self.dc.clockwise = d == AD_CLOCKWISE;
    }

    pub fn set_miter(&mut self, limit: f64) {
        self.dc.miter = limit;
    }

    pub fn set_background(&mut self, c: Col) {
        self.dc.background = c;
    }

    pub fn set_bk_mode(&mut self, opaque: bool) {
        self.dc.bk_opaque = opaque;
    }

    pub fn save(&mut self) {
        self.saved.push(self.dc.clone());
    }

    pub fn restore(&mut self, n: i64) {
        // a negative count goes back that many saves; a positive one to that save
        let keep = if n < 0 { self.saved.len() as i64 + n } else { n - 1 };
        if keep < 0 || keep >= self.saved.len() as i64 {
            return;
        }
        let k = keep as usize;
        self.dc = self.saved[k].clone();
        self.saved.truncate(k);
    }

    pub fn create(&mut self, index: u64, o: Gdi) {
        self.objects.insert(index, o);
    }

    pub fn delete(&mut self, index: u64) {
        self.objects.remove(&index);
    }

    pub fn select(&mut self, index: u64) {
        let o = if index >= STOCK { stock_object(index - STOCK) } else { self.objects.get(&index).cloned() };
        match o {
            Some(Gdi::Pen(p)) => self.dc.pen = p,
            Some(Gdi::Brush(b)) => self.dc.brush = b,
            Some(Gdi::Font(f)) => self.dc.font = f,
            _ => {}
        }
    }

    /// The clip in force, in page points (None when nothing clips).
    pub fn get_clip(&self) -> Option<Region> {
        self.dc.clip.clone()
    }

    /// Sets the clip in force.
    pub fn set_clip(&mut self, r: Option<Region>) {
        self.dc.clip = r;
    }

    /// Whether the clip's box shows and whether the record passed on the box.
    pub fn text_font(&self) -> Font {
        self.dc.font.clone()
    }

    // ---- clipping --------------------------------------------------------------------------

    /// Combines the clip with a region in page points, by GDI's mode for it.
    pub fn clip_with(&mut self, shape: Region, mode: u32) {
        self.dc.clip = clip::combine(self.dc.clip.as_ref(), op_of(mode), &shape);
    }

    /// IntersectClipRect and ExcludeClipRect.
    pub fn clip_rect(&mut self, l: f64, t: f64, r: f64, b: f64, mode: u32) {
        let shape = clip::rect_region(&self.rect_points(l, t, r, b));
        self.clip_with(shape, mode);
    }

    /// ExtSelectClipRgn with the rectangles of a region.
    pub fn clip_rects(&mut self, rects: &[Vec<P>], mode: u32) {
        if rects.is_empty() {
            if mode == RGN_COPY {
                self.dc.clip = None;
            }
            return;
        }
        let shape = clip::rects_region(rects);
        self.clip_with(shape, mode);
    }

    /// OffsetClipRgn: the clip moved by a logical offset.
    pub fn offset_clip(&mut self, dx: f64, dy: f64) {
        if self.dc.clip.is_none() {
            return;
        }
        let o = self.pt(0.0, 0.0);
        let d = self.pt(dx, dy);
        if let Some(c) = self.dc.clip.as_ref() {
            self.dc.clip = Some(clip::move_region(c, d.x - o.x, d.y - o.y));
        }
    }

    /// SelectClipPath: the bracket's figures, combined with the clip by the mode.
    pub fn clip_path(&mut self, mode: u32) {
        let f = self.path.take();
        self.in_bracket = false;
        let mut f = match f {
            Some(f) => f,
            None => return,
        };
        let figs: Vec<Vec<P>> = f.take().into_iter().map(|s| s.points).collect();
        self.clip_with(clip::path_region(&figs), mode);
    }

    /// Whether a text's box can show through the clip (and any rectangle it is clipped to).
    fn text_shows(&mut self, bx: &[P], clip_to: Option<&[P]>) -> bool {
        let b = bbox_of(bx);
        if let Some(c) = clip_to {
            let cb = bbox_of(c);
            if !overlaps(b, cb) {
                return false;
            }
        }
        if let Some(clipr) = self.dc.clip.as_ref() {
            let cb = clip::region_box(clipr);
            match cb {
                None => return false,
                Some(cbox) => {
                    if !overlaps(b, region_bbox(&cbox)) {
                        return false;
                    }
                    if b.x0 < cbox.x0 || b.y0 < cbox.y0 || b.x1 > cbox.x1 || b.y1 > cbox.y1 {
                        self.note("Text that a clip crosses is drawn whole.");
                    }
                }
            }
        }
        true
    }

    // ---- drawing ---------------------------------------------------------------------------

    /// Figures to add to: the path bracket's, or ones drawn at once.
    fn figures(&mut self) -> Figures {
        if self.in_bracket {
            if let Some(f) = self.path.take() {
                return f;
            }
        }
        Figures::new()
    }

    /// Puts figures back: a bracket's own figures, or else draws them at once (filled, and outlined).
    fn draw(&mut self, f: Figures, filled: bool) {
        if self.in_bracket {
            self.path = Some(f);
            return;
        }
        let mut f = f;
        self.paint(f.take(), filled, true);
    }

    /// Paints figures with the pen and brush in force, cut to the clip.
    fn paint(&mut self, subpaths: Vec<Sub>, fill: bool, stroke: bool) {
        if subpaths.is_empty() {
            return;
        }
        let pen = if stroke { Some(self.dc.pen.clone()) } else { None };
        let brush = self.dc.brush.clone();
        let hatch = if fill { brush.hatch } else { None };
        if let (Some(h), Some(color)) = (hatch, brush.color) {
            self.hatch_fill(&subpaths, h, color);
        }
        let fill_color = if fill && hatch.is_none() { brush.color } else { None };
        let stroke_color = pen.as_ref().and_then(|p| p.color);
        if fill_color.is_none() && stroke_color.is_none() {
            return;
        }
        let width = match &pen {
            Some(p) if p.width.is_some() => self.len(p.width.unwrap_or(0.0)),
            _ => 0.0,
        };
        let dashes = match &pen {
            Some(p) => {
                let scaled: Vec<f64> = p.dashes.iter().map(|&v| self.len(v)).collect();
                pdf_dashes(&scaled)
            }
            None => Vec::new(),
        };
        let cap = pen.as_ref().map_or(0.0, |p| p.cap);
        let join = pen.as_ref().map_or(0.0, |p| p.join);
        let miter = self.dc.miter;
        let clip = self.dc.clip.clone();
        match clip {
            None => {
                let subs = if fill { subpaths.iter().map(|s| Sub { points: s.points.clone(), closed: true }).collect() } else { subpaths };
                self.paths.push(PdfPath { subpaths: subs, stroke: stroke_color, fill: fill_color, width, dashes, cap, join, miter });
            }
            Some(c) => {
                if let Some(fc) = fill_color {
                    let mut rings: Vec<Sub> = Vec::new();
                    for s in &subpaths {
                        rings.extend(clip::clip_fill(&s.points, &c));
                    }
                    if !rings.is_empty() {
                        self.paths.push(PdfPath { subpaths: rings, stroke: None, fill: Some(fc), width: 0.0, dashes: Vec::new(), cap: 0.0, join: 0.0, miter: 10.0 });
                    }
                }
                if let Some(sc) = stroke_color {
                    let mut lines: Vec<Sub> = Vec::new();
                    for s in &subpaths {
                        let closed = if fill { true } else { s.closed };
                        lines.extend(clip::clip_stroke(&s.points, closed, &c));
                    }
                    if !lines.is_empty() {
                        self.paths.push(PdfPath { subpaths: lines, stroke: Some(sc), fill: None, width, dashes, cap, join, miter });
                    }
                }
            }
        }
    }

    /// A hatched brush's fill: the background behind it when opaque, then the brush's lines cut to the shape and clip.
    fn hatch_fill(&mut self, subpaths: &[Sub], style: f64, colour: Col) {
        let shape = clip::path_region(&subpaths.iter().map(|s| s.points.clone()).collect::<Vec<_>>());
        let area = match clip::combine(self.dc.clip.as_ref(), ClipOp::And, &shape) {
            Some(a) => a,
            None => return,
        };
        let bx = match clip::region_box(&area) {
            Some(b) => b,
            None => return,
        };
        let families: Option<&[&str]> = hatch_families(style);
        let families = match families {
            Some(f) => f,
            None => {
                self.skip("hatched or patterned fills");
                return;
            }
        };
        if self.dc.bk_opaque {
            let bg = self.dc.background;
            self.push_region(&area, bg);
        }
        // one device pixel in points, and the spacing of the lines: eight pixels across
        let px = ((self.mm_per_px.x + self.mm_per_px.y) / 2.0) * PT_PER_MM;
        let gap = 8.0 * px;
        let span = BBox { x0: bx.x0 - 1.0, x1: bx.x1 + 1.0, y0: bx.y0 - 1.0, y1: bx.y1 + 1.0 };
        for family in families {
            // the lines are y = c (h), x = c (v), y = x + c (/) and y = c - x (\)
            let diagonal = *family != "h" && *family != "v";
            let step = if diagonal { gap * std::f64::consts::SQRT_2 } else { gap };
            let (lo, hi) = match *family {
                "h" => (span.y0, span.y1),
                "v" => (span.x0, span.x1),
                "/" => (span.y0 - span.x1, span.y1 - span.x0),
                _ => (span.y0 + span.x0, span.y1 + span.x1),
            };
            if (hi - lo) / step > MAX_HATCH_LINES {
                self.skip("hatch lines too dense");
                continue;
            }
            let mut lines: Vec<Sub> = Vec::new();
            let mut c = (lo / step).floor() * step;
            while c <= hi {
                let seg: [P; 2] = match *family {
                    "h" => [P { x: span.x0, y: c }, P { x: span.x1, y: c }],
                    "v" => [P { x: c, y: span.y0 }, P { x: c, y: span.y1 }],
                    "/" => [P { x: span.x0, y: span.x0 + c }, P { x: span.x1, y: span.x1 + c }],
                    _ => [P { x: span.x0, y: c - span.x0 }, P { x: span.x1, y: c - span.x1 }],
                };
                lines.extend(clip::clip_stroke(&seg, false, &area));
                c += step;
            }
            if !lines.is_empty() {
                self.paths.push(PdfPath { subpaths: lines, stroke: Some(colour), fill: None, width: px, dashes: Vec::new(), cap: 0.0, join: 0.0, miter: 10.0 });
            }
        }
    }

    /// A region filled with a colour, as one path with no outline.
    fn push_region(&mut self, r: &Region, colour: Col) {
        let mut subs: Vec<Sub> = Vec::new();
        for poly in r {
            for ring in poly {
                let pts: Vec<P> = ring[..ring.len().saturating_sub(1)].iter().map(|&[x, y]| P { x, y }).collect();
                subs.push(Sub { points: pts, closed: true });
            }
        }
        if !subs.is_empty() {
            self.paths.push(PdfPath { subpaths: subs, stroke: None, fill: Some(colour), width: 0.0, dashes: Vec::new(), cap: 0.0, join: 0.0, miter: 10.0 });
        }
    }

    /// GradientFill of a rectangle: striped in bands from one vertex's colour to the other's.
    pub fn gradient_rect(&mut self, a: GradVertex, b: GradVertex, vertical: bool) {
        let extent = if vertical {
            (self.pt(a.x, a.y).y - self.pt(a.x, b.y).y).abs()
        } else {
            (self.pt(a.x, a.y).x - self.pt(b.x, a.y).x).abs()
        };
        let bands = js::max(1.0, js::min(MAX_GRADIENT_BANDS, js::round(extent / 2.0)));
        let mut k = 0.0;
        while k < bands {
            let t0 = k / bands;
            let t1 = (k + 1.0) / bands;
            let colour = mix(a.c, b.c, (t0 + t1) / 2.0);
            let rect_pts = if vertical {
                self.rect_points(a.x, a.y + (b.y - a.y) * t0, b.x, a.y + (b.y - a.y) * t1)
            } else {
                self.rect_points(a.x + (b.x - a.x) * t0, a.y, a.x + (b.x - a.x) * t1, b.y)
            };
            self.fill_with(rect_pts, colour);
            k += 1.0;
        }
    }

    /// GradientFill of a triangle: one flat fill in its vertices' average colour.
    pub fn gradient_triangle(&mut self, vs: &[GradVertex]) {
        let avg = mix(mix(vs[0].c, vs[1].c, 0.5), vs[2].c, 1.0 / 3.0);
        let pts: Vec<P> = vs.iter().map(|v| self.pt(v.x, v.y)).collect();
        self.fill_with(pts, avg);
    }

    /// A closed polygon filled with a colour, cut to the clip.
    fn fill_with(&mut self, points: Vec<P>, colour: Col) {
        let subs = match self.dc.clip.as_ref() {
            Some(c) => clip::clip_fill(&points, c),
            None => vec![Sub { points, closed: true }],
        };
        if !subs.is_empty() {
            self.paths.push(PdfPath { subpaths: subs, stroke: None, fill: Some(colour), width: 0.0, dashes: Vec::new(), cap: 0.0, join: 0.0, miter: 10.0 });
        }
    }

    /// A rectangle filled as a raster operation with no bitmap does.
    pub fn fill_rop(&mut self, d: Rect, rop: u32) {
        let points = self.rect_points(d.x, d.y, d.x + d.w, d.y + d.h);
        if rop == PATCOPY {
            self.paint(vec![Sub { points, closed: true }], true, false);
        } else {
            self.fill_with(points, if rop == BLACKNESS { BLACK } else { WHITE });
        }
    }

    /// A filled rectangle of the background colour (opaque text), cut to the clip.
    pub fn fill_box(&mut self, l: f64, t: f64, r: f64, b: f64) {
        let points = self.rect_points(l, t, r, b);
        let subs = match self.dc.clip.as_ref() {
            Some(c) => clip::clip_fill(&points, c),
            None => vec![Sub { points, closed: true }],
        };
        if !subs.is_empty() {
            let bg = self.dc.background;
            self.paths.push(PdfPath { subpaths: subs, stroke: None, fill: Some(bg), width: 0.0, dashes: Vec::new(), cap: 0.0, join: 0.0, miter: 10.0 });
        }
    }

    /// Paints figures with the given brush and pen (an EMF+ object's), cut to the clip.
    pub fn draw_with(&mut self, subpaths: Vec<Sub>, brush: Option<Brush>, pen: Option<Pen>) {
        let before_pen = self.dc.pen.clone();
        let before_brush = self.dc.brush.clone();
        let fill = matches!(&brush, Some(b) if b.color.is_some());
        let stroke = matches!(&pen, Some(p) if p.color.is_some());
        self.dc.pen = pen.unwrap_or_else(|| plain_pen(None, None));
        self.dc.brush = brush.unwrap_or(Brush { color: None, hatch: None });
        self.paint(subpaths, fill, stroke);
        self.dc.pen = before_pen;
        self.dc.brush = before_brush;
    }

    /// Text in the given colour and font (an EMF+ string), at `reference`, placed as `align` places it.
    pub fn text_with(&mut self, reference: P, text: &[u16], colour: Col, font: Font, align: u32) {
        let before_font = self.dc.font.clone();
        let before_colour = self.dc.text_color;
        let before_align = self.dc.text_align;
        self.dc.font = font;
        self.dc.text_color = colour;
        self.dc.text_align = align;
        self.text(reference, text, None, None);
        self.dc.font = before_font;
        self.dc.text_color = before_colour;
        self.dc.text_align = before_align;
    }

    pub fn move_to(&mut self, p: P) {
        self.dc.at = p;
        if self.in_bracket {
            let pp = self.pt(p.x, p.y);
            if let Some(f) = self.path.as_mut() {
                f.mv(pp);
            }
        }
    }

    pub fn line_to(&mut self, p: P) {
        let mut f = self.figures();
        let to = self.pt(p.x, p.y);
        let from = self.pt(self.dc.at.x, self.dc.at.y);
        f.line(to, from);
        self.dc.at = p;
        self.draw(f, false);
    }

    /// Polygon, Polyline, PolyBezier and their -To forms: `closed` ones fill, `to` ones start from the current position.
    pub fn poly(&mut self, pts: &[P], closed: bool, bezier: bool, to: bool) {
        if pts.is_empty() {
            return;
        }
        let mut f = self.figures();
        let start = if to { self.dc.at } else { pts[0] };
        let rest: &[P] = if to { pts } else { &pts[1..] };
        if to {
            if !self.in_bracket {
                f.mv(self.pt(start.x, start.y));
            }
        } else {
            f.mv(self.pt(start.x, start.y));
        }
        let from = self.pt(start.x, start.y);
        if bezier {
            let mut p0 = start;
            let mut i = 0;
            while i + 2 < rest.len() {
                let (c1, c2, p3) = (rest[i], rest[i + 1], rest[i + 2]);
                for k in 1..=BEZIER_STEPS {
                    let t = k as f64 / BEZIER_STEPS as f64;
                    let u = 1.0 - t;
                    let x = u * u * u * p0.x + 3.0 * u * u * t * c1.x + 3.0 * u * t * t * c2.x + t * t * t * p3.x;
                    let y = u * u * u * p0.y + 3.0 * u * u * t * c1.y + 3.0 * u * t * t * c2.y + t * t * t * p3.y;
                    let q = self.pt(x, y);
                    f.line(q, from);
                }
                p0 = p3;
                i += 3;
            }
        } else {
            for p in rest {
                let q = self.pt(p.x, p.y);
                f.line(q, from);
            }
        }
        if to || self.in_bracket {
            if let Some(last) = rest.last() {
                self.dc.at = *last;
            }
        }
        if closed {
            f.close();
        }
        self.draw(f, closed);
    }

    /// PolyPolygon and PolyPolyline: each run of points its own figure, one shape.
    pub fn poly_poly(&mut self, runs: &[Vec<P>], closed: bool) {
        let mut f = self.figures();
        for run in runs {
            if run.len() < 2 {
                continue;
            }
            f.mv(self.pt(run[0].x, run[0].y));
            let from = self.pt(run[0].x, run[0].y);
            for p in &run[1..] {
                let q = self.pt(p.x, p.y);
                f.line(q, from);
            }
            if closed {
                f.close();
            } else {
                f.end();
            }
        }
        self.draw(f, closed);
    }

    /// Points round the ellipse in box `b` from angle t0 through `sweep` (radians).
    fn ellipse_pts(&self, b: Lrtb, t0: f64, sweep: f64) -> Vec<P> {
        let cx = (b.l + b.r) / 2.0;
        let cy = (b.t + b.btm) / 2.0;
        let rx = (b.r - b.l).abs() / 2.0;
        let ry = (b.btm - b.t).abs() / 2.0;
        let n = js::max(2.0, ((sweep.abs() / (2.0 * std::f64::consts::PI)) * ELLIPSE_STEPS).ceil());
        let mut out = Vec::new();
        let mut i = 0.0;
        while i <= n {
            let t = t0 + (sweep * i) / n;
            out.push(P { x: cx + rx * js::cos(t), y: cy + ry * js::sin(t) });
            i += 1.0;
        }
        out
    }

    pub fn ellipse(&mut self, b: Lrtb) {
        let mut pts = self.ellipse_pts(b, 0.0, 2.0 * std::f64::consts::PI);
        pts.pop();
        self.poly(&pts, true, false, false);
    }

    pub fn rectangle(&mut self, b: Lrtb) {
        let pts = [P { x: b.l, y: b.t }, P { x: b.r, y: b.t }, P { x: b.r, y: b.btm }, P { x: b.l, y: b.btm }];
        self.poly(&pts, true, false, false);
    }

    pub fn round_rect(&mut self, b: Lrtb, cw: f64, ch: f64) {
        let (l, r) = (js::min(b.l, b.r), js::max(b.l, b.r));
        let (t, btm) = (js::min(b.t, b.btm), js::max(b.t, b.btm));
        let rx = js::min((cw.abs()) / 2.0, (r - l) / 2.0);
        let ry = js::min((ch.abs()) / 2.0, (btm - t) / 2.0);
        let pi = std::f64::consts::PI;
        let corner = |cx: f64, cy: f64, from: f64| self.ellipse_pts(Lrtb { l: cx - rx, t: cy - ry, r: cx + rx, btm: cy + ry }, from, pi / 2.0);
        let mut pts = corner(r - rx, t + ry, -pi / 2.0);
        pts.extend(corner(r - rx, btm - ry, 0.0));
        pts.extend(corner(l + rx, btm - ry, pi / 2.0));
        pts.extend(corner(l + rx, t + ry, pi));
        self.poly(&pts, true, false, false);
    }

    /// Arc, ArcTo, Chord and Pie: the ellipse in box `b` from the ray through `start` to the ray through `end`.
    pub fn arc(&mut self, b: Lrtb, start: P, end: P, kind: ArcKind) {
        let cx = (b.l + b.r) / 2.0;
        let cy = (b.t + b.btm) / 2.0;
        let rx = truthy_or((b.r - b.l).abs() / 2.0, 1.0);
        let ry = truthy_or((b.btm - b.t).abs() / 2.0, 1.0);
        let a0 = js::atan2((start.y - cy) / ry, (start.x - cx) / rx);
        let mut a1 = js::atan2((end.y - cy) / ry, (end.x - cx) / rx);
        // anticlockwise as shown runs against the logical angle where y runs down the page
        let decreasing = self.dc.clockwise == self.y_up();
        let two_pi = 2.0 * std::f64::consts::PI;
        if decreasing {
            while a1 >= a0 {
                a1 -= two_pi;
            }
        } else {
            while a1 <= a0 {
                a1 += two_pi;
            }
        }
        let mut pts = self.ellipse_pts(b, a0, a1 - a0);
        if kind == ArcKind::Pie {
            pts.push(P { x: cx, y: cy });
        }
        if kind == ArcKind::ArcTo {
            self.poly(&pts, false, false, true);
            return;
        }
        self.poly(&pts, kind != ArcKind::Arc, false, false);
    }

    pub fn angle_arc(&mut self, c: P, radius: f64, start_deg: f64, sweep_deg: f64) {
        let n = js::min(MAX_ARC_STEPS, js::max(2.0, ((sweep_deg.abs() / 360.0) * ELLIPSE_STEPS).ceil()));
        // its angles run anticlockwise as the picture shows them
        let sign = if self.y_up() { 1.0 } else { -1.0 };
        let mut pts = Vec::new();
        let mut i = 0.0;
        while i <= n {
            let a = ((start_deg + (sweep_deg * i) / n) * std::f64::consts::PI) / 180.0;
            pts.push(P { x: c.x + radius * js::cos(a), y: c.y + sign * radius * js::sin(a) });
            i += 1.0;
        }
        self.poly(&pts, false, false, true);
    }

    /// PolyDraw: each point a move, a line, a Bézier's or a figure's close.
    pub fn poly_draw(&mut self, pts: &[P], types: &[u8]) {
        let mut f = self.figures();
        let mut at = self.dc.at;
        let mut i = 0;
        while i < pts.len() {
            let kind = types[i] & 6;
            if kind == 6 {
                let q = self.pt(pts[i].x, pts[i].y);
                f.mv(q);
                at = pts[i];
            } else if kind == 4 && i + 2 < pts.len() {
                let (c1, c2, p3) = (pts[i], pts[i + 1], pts[i + 2]);
                for k in 1..=BEZIER_STEPS {
                    let t = k as f64 / BEZIER_STEPS as f64;
                    let u = 1.0 - t;
                    let x = u * u * u * at.x + 3.0 * u * u * t * c1.x + 3.0 * u * t * t * c2.x + t * t * t * p3.x;
                    let y = u * u * u * at.y + 3.0 * u * u * t * c1.y + 3.0 * u * t * t * c2.y + t * t * t * p3.y;
                    let q = self.pt(x, y);
                    let from = self.pt(at.x, at.y);
                    f.line(q, from);
                }
                at = p3;
                if types[i + 2] & 1 != 0 {
                    f.close();
                }
                i += 2;
            } else {
                let q = self.pt(pts[i].x, pts[i].y);
                let from = self.pt(at.x, at.y);
                f.line(q, from);
                at = pts[i];
                if types[i] & 1 != 0 {
                    f.close();
                }
            }
            i += 1;
        }
        self.dc.at = at;
        self.draw(f, false);
    }

    pub fn begin_path(&mut self) {
        self.path = Some(Figures::new());
        self.in_bracket = true;
    }

    pub fn end_path(&mut self) {
        self.in_bracket = false;
    }

    pub fn abort_path(&mut self) {
        self.path = None;
        self.in_bracket = false;
    }

    pub fn close_figure(&mut self) {
        if self.in_bracket {
            if let Some(f) = self.path.as_mut() {
                f.close();
            }
        }
    }

    /// FillPath, StrokePath, StrokeAndFillPath: the bracket's figures drawn, then gone.
    pub fn use_path(&mut self, fill: bool, stroke: bool) {
        let f = self.path.take();
        self.in_bracket = false;
        if let Some(mut f) = f {
            self.paint(f.take(), fill, stroke);
        }
    }

    // ---- pens and fonts -------------------------------------------------------------------

    /// An EXTCREATEPEN's pen: its style, width, brush style, colour and (for a user style) its dash entries.
    pub fn ext_pen(&mut self, style: u32, width: f64, brush_style: u32, colour: Col, entries: &[f64]) -> Gdi {
        let none = (style & PS_STYLE_MASK) == PS_NULL || brush_style == BS_NULL;
        if !none && brush_style != BS_SOLID {
            self.skip("patterned lines");
        }
        let geometric = (style & PS_TYPE_MASK) == PS_GEOMETRIC;
        let dashes = if none {
            Vec::new()
        } else if (style & PS_STYLE_MASK) == PS_USERSTYLE {
            entries.to_vec()
        } else {
            predefined_dashes(style & PS_STYLE_MASK).unwrap_or_default()
        };
        Gdi::Pen(Pen {
            color: if none { None } else { Some(colour) },
            width: if geometric && width > 0.0 { Some(width) } else { None },
            dashes,
            cap: cap_of(style),
            join: join_of(style),
        })
    }

    // ---- text and bitmaps -------------------------------------------------------------------

    /// ExtTextOut: `text` at `reference` (or the current position), as the text alignment places it.
    pub fn text(&mut self, reference: P, text: &[u16], advance: Option<f64>, clip_to: Option<Vec<P>>) {
        if text.is_empty() {
            return;
        }
        let dc = self.dc.clone();
        let at = if dc.text_align & TA_UPDATECP != 0 { dc.at } else { reference };
        let h = dc.font.height;
        let em0 = self.len(if h < 0.0 { -h } else { h * EM_PER_CELL });
        let em = if em0 == 0.0 || em0.is_nan() { 12.0 } else { em0 };
        // the baseline's way across the page, from the escapement, the logical y and the world transform
        let e = (dc.font.escapement / 10.0) * (std::f64::consts::PI / 180.0);
        let up = self.y_up();
        let a = self.pt(at.x, at.y);
        let sign = if up { 1.0 } else { -1.0 };
        let b = self.pt(at.x + js::cos(e) * 100.0, at.y + sign * js::sin(e) * 100.0);
        let d0 = js::hypot2(b.x - a.x, b.y - a.y);
        let d = if d0 == 0.0 || d0.is_nan() { 1.0 } else { d0 };
        let u = P { x: (b.x - a.x) / d, y: (b.y - a.y) / d };
        let n = P { x: -u.y, y: u.x };
        let width = match advance {
            Some(adv) => self.len(adv),
            None => picture::helvetica_width(text, dc.font.bold) * em,
        };
        let h0 = dc.text_align & TA_HMASK;
        let along = if h0 == TA_CENTER {
            -width / 2.0
        } else if h0 == TA_RIGHT {
            -width
        } else {
            0.0
        };
        let v0 = dc.text_align & TA_VMASK;
        let across = if v0 == TA_BASELINE {
            0.0
        } else if v0 == TA_BOTTOM {
            DESCENT * em
        } else {
            -ASCENT * em
        };
        let start = P { x: a.x + u.x * along + n.x * across, y: a.y + u.y * along + n.y * across };
        if dc.text_align & TA_UPDATECP != 0 {
            if let Some(adv) = advance {
                self.dc.at = P { x: dc.at.x + adv, y: dc.at.y };
            }
        }
        // the text's box: along the baseline and one em across
        let end = P { x: start.x + u.x * width, y: start.y + u.y * width };
        let bx = [start, end, P { x: end.x + n.x * em, y: end.y + n.y * em }, P { x: start.x + n.x * em, y: start.y + n.y * em }];
        if !self.text_shows(&bx, clip_to.as_deref()) {
            return;
        }
        let angle = (js::atan2(u.y, u.x) * 180.0) / std::f64::consts::PI;
        self.texts.push(Text { at: start, angle, size: em, text: text.to_vec(), color: dc.text_color, face: dc.font.face.clone(), bold: dc.font.bold, italic: dc.font.italic });
    }

    /// A picture the file holds already encoded (a PNG or a JPEG), drawn into the logical rectangle from (l, t) to (r, b).
    pub fn place_encoded(&mut self, l: f64, t: f64, r: f64, b: f64, mime: &'static str, bytes: &[u8], width: f64, height: f64) {
        if !self.axis_aligned() {
            self.skip("rotated pictures");
            return;
        }
        if r < l || b < t {
            self.skip("mirrored pictures");
            return;
        }
        let a = self.pt(l, t);
        let z = self.pt(r, b);
        let bx = BBox { x0: js::min(a.x, z.x), y0: js::min(a.y, z.y), x1: js::max(a.x, z.x), y1: js::max(a.y, z.y) };
        if !(bx.x1 > bx.x0 && bx.y1 > bx.y0) {
            return;
        }
        if let Some(c) = self.dc.clip.as_ref() {
            let cb = clip::region_box(c);
            let cut = match cb {
                None => true,
                Some(cb) => cb.x0 > bx.x0 || cb.y0 > bx.y0 || cb.x1 < bx.x1 || cb.y1 < bx.y1,
            };
            if cut {
                self.skip("pictures cut by a clip");
                return;
            }
        }
        let over = self.paths.len() as f64;
        self.pictures.push(Picture { x0: bx.x0, y0: bx.y0, x1: bx.x1, y1: bx.y1, mime, bytes: bytes.to_vec(), width, height, over, alpha: None });
    }

    /// A bitmap record that copies its DIB into `dest` from `src`. SRCAND holds its bitmap as a mask for the SRCPAINT.
    pub fn bitmap(&mut self, bytes: &[u8], dest: Rect, src: Rect, dib: Option<Dib>, rop: u32, usage: u32) {
        let dib = match dib {
            Some(d) => d,
            None => {
                self.skip("pictures");
                return;
            }
        };
        let px = read_dib_of(bytes, dib, src, usage);
        let px = match px {
            Ok(p) => p,
            Err(msg) => {
                self.pending_mask = None;
                self.skip(&format!("bitmaps not read: {msg}"));
                return;
            }
        };
        let mask = self.pending_mask.take();
        if rop == SRCAND {
            self.pending_mask = Some((dest, px));
            return;
        }
        if rop == SRCPAINT {
            match mask {
                Some((mdest, mpx)) if rects_same(mdest, dest) => {
                    let alpha = dib::mask_alpha(&mpx, px.width, px.height, dark);
                    self.place_picture(dest, &px, Some(&alpha));
                }
                _ => self.skip("bitmap raster operations"),
            }
            return;
        }
        if rop == SRCCOPY {
            self.place_picture(dest, &px, None);
        } else {
            self.skip("bitmap raster operations");
        }
    }

    /// MaskBlt: the colour bitmap drawn into `dest` where the monochrome mask (read from `mask_src`) is dark.
    pub fn masked_bitmap(&mut self, bytes: &[u8], dest: Rect, src: Rect, colour: Option<Dib>, mask_src: Rect, mask: Option<Dib>, usage: u32) {
        let colour = match colour {
            Some(c) => c,
            None => {
                self.skip("pictures");
                return;
            }
        };
        let px = match read_dib_of(bytes, colour, src, usage) {
            Ok(p) => p,
            Err(msg) => {
                self.skip(&format!("bitmaps not read: {msg}"));
                return;
            }
        };
        // a MaskBlt with no mask copies its colour bitmap, as BitBlt does
        let mask = match mask {
            None => {
                self.place_picture(dest, &px, None);
                return;
            }
            Some(m) => m,
        };
        let m = match read_dib_of(bytes, mask, mask_src, 0) {
            Ok(m) => m,
            Err(msg) => {
                self.skip(&format!("bitmaps not read: {msg}"));
                return;
            }
        };
        let alpha = dib::mask_alpha(&m, px.width, px.height, dark);
        self.place_picture(dest, &px, Some(&alpha));
    }

    /// TransparentBlt: the picture drawn into `dest`, with the pixels of the colour `key` (a COLORREF) see-through.
    pub fn keyed_bitmap(&mut self, bytes: &[u8], dest: Rect, src: Rect, dib: Option<Dib>, usage: u32, key: u32) {
        let dib = match dib {
            Some(d) => d,
            None => {
                self.skip("pictures");
                return;
            }
        };
        let px = match read_dib_of(bytes, dib, src, usage) {
            Ok(p) => p,
            Err(msg) => {
                self.skip(&format!("bitmaps not read: {msg}"));
                return;
            }
        };
        let (kr, kg, kb) = ((key & 0xff) as u8, ((key >> 8) & 0xff) as u8, ((key >> 16) & 0xff) as u8);
        let alpha = dib::mask_alpha(&px, px.width, px.height, |r, g, b| r != kr || g != kg || b != kb);
        self.place_picture(dest, &px, Some(&alpha));
    }

    /// OffsetWindowOrg and OffsetViewportOrg.
    pub fn offset_org(&mut self, viewport: bool, dx: f64, dy: f64) {
        if viewport {
            let o = self.dc.viewport_org;
            self.dc.viewport_org = P { x: o.x + dx, y: o.y + dy };
        } else {
            let o = self.dc.window_org;
            self.dc.window_org = P { x: o.x + dx, y: o.y + dy };
        }
    }

    /// A bitmap drawn into the logical rectangle `dest`, from the source rectangle `src`, placed in page points.
    pub fn place_picture(&mut self, dest: Rect, px: &Rgb, alpha: Option<&[u8]>) {
        if !self.axis_aligned() {
            // under a turned world transform the box is a parallelogram on the page: redrawn at its angle
            let a = P { x: dest.x, y: dest.y };
            let b = P { x: dest.x + dest.w, y: dest.y };
            let c = P { x: dest.x, y: dest.y + dest.h };
            self.place_turned(a, b, c, px, alpha);
            return;
        }
        // the first row and column of the picture start at the corner `a`
        let a = self.pt(dest.x, dest.y);
        let b = self.pt(dest.x + dest.w, dest.y + dest.h);
        let bx = BBox { x0: js::min(a.x, b.x), y0: js::min(a.y, b.y), x1: js::max(a.x, b.x), y1: js::max(a.y, b.y) };
        if !(bx.x1 > bx.x0 && bx.y1 > bx.y0) {
            return;
        }
        let mut vis = bx;
        if let Some(c) = self.dc.clip.as_ref() {
            let cb = match clip::region_box(c) {
                Some(cb) => cb,
                None => return,
            };
            vis = BBox { x0: js::max(bx.x0, cb.x0), y0: js::max(bx.y0, cb.y0), x1: js::min(bx.x1, cb.x1), y1: js::min(bx.y1, cb.y1) };
            if !(vis.x1 > vis.x0 && vis.y1 > vis.y0) {
                return;
            }
            if !is_rect(c) {
                self.note("A picture under a clip that isn't a rectangle is cut to the clip's box.");
            }
        }
        // the picture's first column is at the left unless `a` is on the right, and its first row at the top unless `a` is below
        let flip_x = a.x > b.x;
        let flip_y = a.y < b.y;
        let wdt = bx.x1 - bx.x0;
        let hgt = bx.y1 - bx.y0;
        let pw = px.width as f64;
        let ph = px.height as f64;
        let c0 = js::max(0.0, (((vis.x0 - bx.x0) / wdt) * pw + 1e-6).floor());
        let c1 = js::min(pw, (((vis.x1 - bx.x0) / wdt) * pw - 1e-6).ceil());
        let r0 = js::max(0.0, (((bx.y1 - vis.y1) / hgt) * ph + 1e-6).floor());
        let r1 = js::min(ph, (((bx.y1 - vis.y0) / hgt) * ph - 1e-6).ceil());
        let w = c1 - c0;
        let h = r1 - r0;
        if w <= 0.0 || h <= 0.0 {
            return;
        }
        let (w, h) = (w as usize, h as usize);
        let (c0, r0) = (c0 as usize, r0 as usize);
        let pwu = px.width;
        let pht = px.height;
        let mut out = vec![0u8; w * h * 3];
        let mut cut = alpha.map(|_| vec![0u8; w * h]);
        for r in 0..h {
            let sr = if flip_y { pht - 1 - (r0 + r) } else { r0 + r };
            for c in 0..w {
                let sc = if flip_x { pwu - 1 - (c0 + c) } else { c0 + c };
                let pixel = sr * pwu + sc;
                let to = (r * w + c) * 3;
                out[to] = px.rgb[pixel * 3];
                out[to + 1] = px.rgb[pixel * 3 + 1];
                out[to + 2] = px.rgb[pixel * 3 + 2];
                if let (Some(cv), Some(al)) = (cut.as_mut(), alpha) {
                    cv[r * w + c] = al[pixel];
                }
            }
        }
        let over = self.paths.len() as f64;
        let png = dib::png_rgb(w, h, &out).unwrap_or_default();
        let alpha_out = cut.map(|bytes| Alpha { width: w as f64, height: h as f64, bytes });
        self.pictures.push(Picture {
            x0: vis.x0,
            y0: vis.y0,
            x1: vis.x1,
            y1: vis.y1,
            mime: "image/png",
            bytes: png,
            width: w as f64,
            height: h as f64,
            over,
            alpha: alpha_out,
        });
    }

    /// PlgBlt into a turned parallelogram: the source rectangle `src` of the DIB, its corners mapped to `a`, `b` and `c`.
    pub fn turned_bitmap(&mut self, bytes: &[u8], a: P, b: P, c: P, src: Rect, dib: Option<Dib>, usage: u32) {
        let dib = match dib {
            Some(d) => d,
            None => {
                self.skip("pictures");
                return;
            }
        };
        match read_dib_of(bytes, dib, src, usage) {
            Ok(px) => self.place_turned(a, b, c, &px, None),
            Err(msg) => self.skip(&format!("bitmaps not read: {msg}")),
        }
    }

    /// Pixels whose first row runs from the logical point `a` to `b` and whose first column runs from `a` to `c`, on a
    /// parallelogram of the page: redrawn as a PNG on the axis box of its corners, cut to the clip's box.
    pub fn place_turned(&mut self, a: P, b: P, c: P, px: &Rgb, alpha: Option<&[u8]>) {
        let pa = self.pt(a.x, a.y);
        let pb = self.pt(b.x, b.y);
        let pc = self.pt(c.x, c.y);
        // the corners in the order pictureFit.ts takes them
        let corners = [pc, P { x: pb.x + pc.x - pa.x, y: pb.y + pc.y - pa.y }, pb, pa];
        let mut clip_pts: Option<Vec<P>> = None;
        if let Some(cl) = self.dc.clip.as_ref() {
            let cb = match clip::region_box(cl) {
                Some(cb) => cb,
                None => return,
            };
            let rect = is_rect(cl);
            if !rect {
                self.note("A picture under a clip that isn't a rectangle is cut to the clip's box.");
            }
            clip_pts = Some(vec![P { x: cb.x0, y: cb.y0 }, P { x: cb.x1, y: cb.y0 }, P { x: cb.x1, y: cb.y1 }, P { x: cb.x0, y: cb.y1 }]);
        }
        let shown = match picture::picture_show(&corners, clip_pts.as_deref()) {
            Some(s) => s,
            None => return,
        };
        let rgba = rgba_of(px, alpha);
        let decoded = Rgba { width: px.width, height: px.height, rgba: &rgba };
        let drawn = match picture::draw_picture(&decoded, &corners, clip_pts.as_deref()) {
            Some(d) => d,
            None => return,
        };
        let over = self.paths.len() as f64;
        self.pictures.push(Picture {
            x0: shown.x0,
            y0: shown.y0,
            x1: shown.x1,
            y1: shown.y1,
            mime: "image/png",
            bytes: drawn.bytes,
            width: drawn.width as f64,
            height: drawn.height as f64,
            over,
            alpha: None,
        });
    }

    /// An embedded EMF (an EMF+ image's metafile) drawn into the parallelogram from `tl` to `tr` and `bl`.
    pub fn place_metafile(&mut self, sub: &crate::types::EmfPage, tl: P, tr: P, bl: P) {
        let a = self.pt(tl.x, tl.y);
        let b = self.pt(tr.x, tr.y);
        let c = self.pt(bl.x, bl.y);
        let w = sub.width;
        let h = sub.height;
        if !(w > 0.0 && h > 0.0) {
            return;
        }
        // a metafile that draws nothing is counted as embedded
        if sub.paths.len() + sub.texts.len() + sub.pictures.len() == 0 {
            self.skip("embedded metafiles");
            return;
        }
        let ax = (b.x - a.x) / w;
        let ay = (b.y - a.y) / w;
        let bx = (c.x - a.x) / h;
        let by = (c.y - a.y) / h;
        let map = |q: P| P { x: a.x + q.x * ax + (h - q.y) * bx, y: a.y + q.x * ay + (h - q.y) * by };
        let scale = (ax * by - ay * bx).abs().sqrt();
        for path in &sub.paths {
            let subpaths = path
                .subpaths
                .iter()
                .map(|sp| Sub { points: sp.points.iter().map(|&q| map(q)).collect(), closed: sp.closed })
                .collect();
            self.paths.push(PdfPath {
                subpaths,
                stroke: path.stroke,
                fill: path.fill,
                width: path.width * scale,
                dashes: path.dashes.iter().map(|d| d * scale).collect(),
                cap: path.cap,
                join: path.join,
                miter: path.miter,
            });
        }
        for t in &sub.texts {
            let mut nt = t.clone();
            nt.at = map(t.at);
            nt.size = t.size * scale;
            self.texts.push(nt);
        }
        let upright = ay.abs() < 1e-9 && bx.abs() < 1e-9 && ax > 0.0 && by < 0.0;
        for pic in &sub.pictures {
            if !upright {
                self.skip("rotated pictures");
                continue;
            }
            let p0 = map(P { x: pic.x0, y: pic.y0 });
            let p1 = map(P { x: pic.x1, y: pic.y1 });
            let mut np = pic.clone();
            np.x0 = js::min(p0.x, p1.x);
            np.y0 = js::min(p0.y, p1.y);
            np.x1 = js::max(p0.x, p1.x);
            np.y1 = js::max(p0.y, p1.y);
            np.over = self.paths.len() as f64;
            self.pictures.push(np);
        }
        for (kind, n) in &sub.skipped {
            self.skip_n(kind, *n);
        }
        for note in &sub.notes {
            self.note(note);
        }
    }

    /// Moves everything the player drew by (dx, dy) page points (wmfRead.ts's moveBy).
    pub fn move_by(&mut self, dx: f64, dy: f64) {
        for path in &mut self.paths {
            for sub in &mut path.subpaths {
                for q in &mut sub.points {
                    q.x += dx;
                    q.y += dy;
                }
            }
        }
        for t in &mut self.texts {
            t.at = P { x: t.at.x + dx, y: t.at.y + dy };
        }
        for pic in &mut self.pictures {
            pic.x0 += dx;
            pic.x1 += dx;
            pic.y0 += dy;
            pic.y1 += dy;
        }
    }

    /// The page the player drew, `width_mm` by `height_mm` millimetres (read.ts's emfPage).
    pub fn into_page(self, width_mm: f64, height_mm: f64) -> EmfPage {
        EmfPage {
            width: width_mm * PT_PER_MM,
            height: height_mm * PT_PER_MM,
            paths: self.paths,
            texts: self.texts,
            pictures: self.pictures,
            skipped: self.skipped,
            notes: self.notes,
        }
    }
}

/// Which kind of arc a record draws.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum ArcKind {
    Arc,
    ArcTo,
    Chord,
    Pie,
}

/// The hatch families of a hatch style: the lines it draws (h, v, / and \), or None for a style that is not one.
fn hatch_families(style: f64) -> Option<&'static [&'static str]> {
    if style == HS_HORIZONTAL as f64 {
        Some(&["h"])
    } else if style == HS_VERTICAL as f64 {
        Some(&["v"])
    } else if style == HS_FDIAGONAL as f64 {
        Some(&["/"])
    } else if style == HS_BDIAGONAL as f64 {
        Some(&["\\"])
    } else if style == HS_CROSS as f64 {
        Some(&["h", "v"])
    } else if style == HS_DIAGCROSS as f64 {
        Some(&["/", "\\"])
    } else {
        None
    }
}

/// The MM_ mapping modes with a fixed logical unit in millimetres (their y runs up), by mode.
fn fixed_mm(mode: u32) -> Option<f64> {
    match mode {
        2 => Some(0.1),
        3 => Some(0.01),
        4 => Some(0.254),
        5 => Some(0.0254),
        6 => Some(25.4 / 1440.0),
        _ => None,
    }
}

/// JavaScript's `x || fallback` for a number: 0 and NaN are falsy.
fn truthy_or(x: f64, fallback: f64) -> f64 {
    if x == 0.0 || x.is_nan() {
        fallback
    } else {
        x
    }
}

/// readDib of a DIB record's parts, by the codecs' port.
pub fn read_dib_of(bytes: &[u8], dib: Dib, src: Rect, usage: u32) -> Bitmap {
    dib::read_dib(bytes, dib.bmi as i64, dib.bmi_size as i64, dib.bits as i64, dib.bits_size as i64, src_rect(src), usage as i64)
}
