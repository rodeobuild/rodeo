//! write.ts's pure drawing step, step for step: drawPagesTs (the gathered pages and items → the pages' content streams,
//! the images, the layers used, the text fonts) and the helpers it calls (layerPage, sheetPage, viewPage, drawItems,
//! drawItem, textOps, shadowOps, markerOps, clipOps, imageName, hatchOps, gradientOps, shadeStops, stitched, blendCss,
//! pathOps, arcOps, dashPattern, opacity, stateName, rgb, rgbOperands, layout, blankPage, num, px, py).
//!
//! The TypeScript gathers what the drawing reads from the document (write.ts's gatherDrawData, gatherPages) as plain
//! data, and the operations in 210 to 229 take that data. Two objects the TypeScript compares by identity are sent as
//! plain numbers: an image's bytes (`ref`, one per distinct Uint8Array: the pictures left out are counted by it) and a
//! drop shadow (`ref`, one per distinct shadow object: consecutive items with the same one share a shadow). The
//! TypeScript's own pure step numbers them the same way, so the two agree.
//!
//! A palette index or a font the drawing did not gather is a gap in the gathering: the operation gives the message
//! write.ts throws. Anything the module would give differently from the TypeScript (a group the file lacks, a read the
//! TypeScript does by accident) is handed to the TypeScript with to_typescript.

use super::pdf_text::{glyph_width, spec_value, FontObject, PdfText, Piece, TextFonts};
use super::write_image::{picture_kind_of, pdf_image, Image};
use super::util;
use rodeo_format::{js, Obj, Value};
use crate::attrs::{draws_pen, fill_pattern_bits, mix_by_bits};
use crate::bounds::arc_point;
use crate::fonts::is_narrow_font;
use crate::geometry::{edge_runs, piece_cubics, Along, CircleArc, OutlineCurves};
use crate::hatch_lines::{hatch_strokes, MAX_HATCH_SEGMENTS};
use crate::shadow::shadow_offset;
use crate::types::{truthy, Attributes, BBox, DropShadow, FillMapping, HatchFill, Pt};
use std::collections::HashMap;
use std::fmt::Write as _;

type Res<T> = Result<T, String>;

/// write.ts's constants.
const MM_PER_INCH: f64 = 25.4;
const PT_PER_INCH: f64 = 72.0;
const PT_PER_MIL: f64 = 0.072;
const MIN_LINE_PT: f64 = 0.1;
const MIN_FONT_PT: f64 = 0.001;
const NARROW_SCALE: f64 = 82.0;
const UNDERLINE_AT: f64 = 0.1;
const UNDERLINE_WEIGHT: f64 = 0.05;
const MARGIN_MM: f64 = 10.0;
const GRAYED_ALPHA: f64 = 0.3;
const ARC_MAX_DEG: f64 = 90.0;
const TEXT_SIZE: f64 = 0.8;
const BLACK: &str = "0 0 0";
const SHADOW_LAYERS: f64 = 6.0;
const PT_PER_MM: f64 = 72.0 / MM_PER_INCH;

/// How far an object's pen reaches past its outline on the paper, in mm: half the width it is drawn at (penReach in write.ts).
pub fn pen_reach(a: Option<Attrs>) -> f64 {
    match a {
        Some(a) if draws_pen(Some(&attributes_of(&a))) => js::max(MIN_LINE_PT, a.line_weight * PT_PER_MIL) / 2.0 / PT_PER_MM,
        _ => 0.0,
    }
}

/// Math.PI as write.ts writes it.
const PI: f64 = std::f64::consts::PI;

// ---- the gathered data ------------------------------------------------------------------------------------------

/// An attribute record as the drawing reads it (write.ts's Attributes): numbers, with the two opacities optional.
#[derive(Clone, Copy, Debug)]
pub struct Attrs {
    pub pen_fore: f64,
    pub fill_fore: f64,
    pub fill_back: f64,
    pub fill_pattern: f64,
    pub line_style: f64,
    pub line_weight: f64,
    pub pen_opacity: Option<f64>,
    pub fill_opacity: Option<f64>,
}

/// StyleOverride's colours as the drawing reads them: the strings it takes (nullish when absent).
#[derive(Clone, Debug, Default)]
pub struct Style {
    pub pen: Option<String>,
    pub fill_fore: Option<String>,
    pub fill_back: Option<String>,
}

/// A clip: a box in world mm, with its crop outline when it has one.
#[derive(Clone, Debug)]
pub struct Clip {
    pub b: BBox,
    pub outline: Option<Vec<Pt>>,
}

/// A reduced shape (write.ts's Geom).
#[derive(Clone, Debug)]
pub enum Geom {
    /// `curves`: a polyline's bends as curves, drawn in place of its points; `hidden`: the points whose edge to the next one
    /// the pen leaves out
    Path { pts: Vec<Pt>, closed: bool, fills: bool, curves: Option<Box<OutlineCurves>>, hidden: Option<Vec<f64>> },
    Arc { c: Pt, rx: f64, ry: f64, a0: f64, sweep: f64, closed: bool },
    Text { lines: Vec<(f64, f64, String)>, size: f64, angle: f64, h_align: f64, font_index: Option<f64>, bold: bool, italic: bool, underline: bool },
    Image { b: BBox, bytes: Vec<u8>, r: u64 },
}

/// A marker at a line end, in world mm (write.ts's MarkerPath).
#[derive(Clone, Debug)]
pub enum Marker {
    Polygon(Vec<Pt>),
    Circle { center: Pt, r: f64 },
    Segment { a: Pt, b: Pt },
}

/// A drawn item (write.ts's Item).
#[derive(Clone, Debug)]
pub struct Item {
    pub geom: Geom,
    pub attrs: Option<Attrs>,
    pub grayed: bool,
    pub layer: String,
    pub clip: Option<Clip>,
    // boxed: most items have none of these, and an Item is moved and kept for every object of a drawing (2026-12-17: about
    // 540 bytes an item inline, 360 with these four boxed; the 200,000-object export's first call grew the memory by 110 MB)
    pub style: Option<Box<Style>>,
    pub markers: Option<Box<Vec<Marker>>>,
    pub shadow: Option<Box<DropShadowRef>>,
    pub hole: bool,
    pub holes: Option<Vec<Geom>>,
    pub text_fill: Option<Vec<Pt>>,
    pub fill_map: Option<Box<FillMapping>>,
    pub scales: Option<(f64, f64)>,
}

/// A drop shadow with the number that stands for its object (see the module's note on identity).
#[derive(Clone, Copy, Debug)]
pub struct DropShadowRef {
    pub r: u64,
    pub s: DropShadow,
}

/// A page to draw (write.ts's PageSpec).
#[derive(Clone, Debug)]
pub enum PageSpec {
    Layer { kind_design: bool, kind_sheet: bool, scale: f64, page: Option<(f64, f64)>, items: Vec<Item>, box_: Option<BBox> },
    View { box_: BBox, scale: f64, items: Vec<Item> },
}

/// A gradient stop (types.ts GradientStop, as the drawing reads it).
#[derive(Clone, Debug)]
pub struct Stop {
    pub at: f64,
    pub color: String,
    pub midpoint: f64,
}

/// A layer's optional content group (write.ts's OcGroup).
#[derive(Clone, Debug)]
pub struct Group {
    pub id: String,
    pub key: String,
    pub name: String,
    pub order: f64,
}

/// DrawData (write.ts), as the TypeScript gathered it.
#[derive(Clone, Debug, Default)]
pub struct Data {
    pub colors: Vec<(f64, String)>,
    pub fonts: Vec<String>,
    pub line_types: Vec<(f64, Vec<f64>)>,
    pub hatch_grounds: Vec<(f64, f64)>,
    /// each picture fill's average colour (None when the picture has none), by its index (DrawData.pictures)
    pub pictures: Vec<(f64, Option<String>)>,
    pub hatches: Vec<(f64, Value)>,
    pub gradients: Vec<(f64, Vec<Stop>)>,
    pub groups: Vec<Group>,
}

/// What drawPagesTs takes: the data, the pages, the paper, and the flags.
#[derive(Clone, Debug)]
pub struct Input {
    pub data: Data,
    pub specs: Vec<PageSpec>,
    pub paper: Option<(f64, f64)>,
    pub shadows: bool,
    pub shadings_ok: bool,
    pub optional_content: bool,
    pub han_cn: bool,
}

// ---- the drawing's state (write.ts's Ctx) --------------------------------------------------------------------

/// A Map keyed by a number, with JavaScript's key rules (map_key), in insertion order where it matters.
pub(crate) fn key(x: f64) -> u64 {
    js::map_key(x)
}

/// A Set or Map's insertion order with a key: `set` keeps a key's first place and replaces its value.
fn set_in<V>(list: &mut Vec<(String, V)>, name: String, v: V) {
    if let Some(e) = list.iter_mut().find(|(n, _)| *n == name) {
        e.1 = v;
    } else {
        list.push((name, v));
    }
}

fn push_unique(list: &mut Vec<String>, name: &str) {
    if !list.iter().any(|n| n == name) {
        list.push(name.to_string());
    }
}

pub struct Hatch {
    pub page: bool,
    pub fill: HatchFill,
}

pub struct Ctx {
    colors: HashMap<u64, String>,
    fonts: Vec<String>,
    line_types: HashMap<u64, Vec<f64>>,
    hatch_grounds: HashMap<u64, f64>,
    pictures: HashMap<u64, Option<String>>,
    hatches: HashMap<u64, Hatch>,
    gradients: HashMap<u64, Vec<Stop>>,
    shadings_ok: bool,
    shadings: Vec<(String, String)>,
    rgbs: HashMap<u64, String>,
    state_index: HashMap<String, usize>,
    states: Vec<(String, String)>,
    image_names: HashMap<u64, Option<String>>,
    image_contents: HashMap<String, Vec<(Vec<u8>, Option<String>)>>,
    pub images: Vec<Image>,
    /// every picture made so far, by XObject name, in the order made, with its bytes (the layers page's pictures)
    picture_list: Vec<(String, Vec<u8>)>,
    page_images: Vec<String>,
    /// picturesLeftOut: by picture reference, with what each is
    left_out: Vec<(u64, String)>,
    shadows: bool,
    pub text: PdfText,
    groups: HashMap<String, Group>,
    optional_content: bool,
    page_groups: Vec<String>,
    used_groups: Vec<String>,
}

/// One page, as drawPagesTs makes it (write.ts's Page; the sets are kept in insertion order).
#[derive(Clone, Debug, Default)]
pub struct Page {
    pub width: f64,
    pub height: f64,
    pub content: String,
    pub states: Vec<(String, String)>,
    pub shadings: Vec<(String, String)>,
    pub images: Vec<String>,
    pub fonts: Vec<String>,
    pub groups: Vec<String>,
}

fn color_of(ctx: &Ctx, index: f64) -> Res<String> {
    match ctx.colors.get(&key(index)) {
        Some(c) => Ok(c.clone()),
        None => Err(format!("colour {} was not gathered for the drawing", js::num_to_string(index))),
    }
}

// ---- numbers and frames --------------------------------------------------------------------------------------

/// num(v): up to 3 decimals, trailing zeros stripped; "0" for a non-finite value and for -0.
pub fn num(v: f64) -> String {
    let mut s = String::with_capacity(12);
    push_num(&mut s, v);
    s
}

/// `num` appended to `out`: the same characters, with no string of its own.
pub fn push_num(out: &mut String, v: f64) {
    if !v.is_finite() {
        out.push('0');
        return;
    }
    // toFixed(3) picks the integer n nearest v * 1000 exactly (the larger on a tie). Below 2^40 the product as a double
    // is within 2^-14 of the exact one, so where its fraction is more than 2^-12 from a half, rounding the double picks
    // the same n; near a half (and past 2^40) js::push_fixed decides from the exact value. (The svg crate's
    // push_num_text does the same.)
    let m = v * 1000.0;
    if m.abs() < 1_099_511_627_776.0 {
        let floor = m.floor();
        let frac = m - floor;
        if (frac - 0.5).abs() > 1.0 / 4096.0 {
            let n = (if frac > 0.5 { floor + 1.0 } else { floor }) as i64;
            push_thousandths(out, n);
            return;
        }
    }
    let start = out.len();
    js::push_fixed(out, v, 3);
    if out[start..].contains('.') {
        while out.ends_with('0') {
            out.pop();
        }
        if out.ends_with('.') {
            out.pop();
        }
    }
    if &out[start..] == "-0" {
        out.truncate(start);
        out.push('0');
    }
}

/// n thousandths as push_num writes them: the digits with the fraction's trailing zeros (and a bare point) taken off,
/// and 0 for any n that is 0 (toFixed's "-0.000" is written 0).
fn push_thousandths(out: &mut String, n: i64) {
    if n == 0 {
        out.push('0');
        return;
    }
    if n < 0 {
        out.push('-');
    }
    let a = n.unsigned_abs();
    let (whole, mut frac) = (a / 1000, a % 1000);
    let mut buf = [0u8; 20];
    let mut i = buf.len();
    let mut w = whole;
    loop {
        i -= 1;
        buf[i] = b'0' + (w % 10) as u8;
        w /= 10;
        if w == 0 {
            break;
        }
    }
    out.push_str(std::str::from_utf8(&buf[i..]).unwrap_or("0"));
    if frac != 0 {
        out.push('.');
        let mut digits = 3;
        while frac % 10 == 0 {
            frac /= 10;
            digits -= 1;
        }
        let d = [(frac / 100 % 10) as u8, (frac / 10 % 10) as u8, (frac % 10) as u8];
        for &x in &d[3 - digits..] {
            out.push((b'0' + x) as char);
        }
    }
}

/// Map world coordinates to page points: x_pt = x * k + ox, y_pt = y * k + oy.
#[derive(Clone, Copy, Debug)]
pub struct Frame {
    pub k: f64,
    pub ox: f64,
    pub oy: f64,
}

fn px(f: &Frame, x: f64) -> String {
    num(x * f.k + f.ox)
}

fn py(f: &Frame, y: f64) -> String {
    num(y * f.k + f.oy)
}

/// Operators joined by "\n" as they are written: the characters `Vec<String>::join("\n")` gives for the same items
/// (an empty item still takes its separator), with one buffer in place of a string for each operator.
pub(crate) struct Lines {
    pub s: String,
    n: usize,
}

impl Lines {
    pub fn new() -> Lines {
        Lines { s: String::new(), n: 0 }
    }
    /// Starts the next item: its separator, when it is not the first. What follows is written into `s`.
    #[inline]
    pub fn start(&mut self) -> &mut String {
        if self.n > 0 {
            self.s.push('\n');
        }
        self.n += 1;
        &mut self.s
    }
    /// Whether no item has been written.
    pub fn is_empty(&self) -> bool {
        self.n == 0
    }
    /// One item.
    #[inline]
    pub fn push(&mut self, item: &str) {
        self.start().push_str(item);
    }
    /// Every item of `other`, in turn.
    pub fn append(&mut self, other: &Lines) {
        if other.n == 0 {
            return;
        }
        if self.n > 0 {
            self.s.push('\n');
        }
        self.s.push_str(&other.s);
        self.n += other.n;
    }
}

/// px(f, x) and py(f, y), a space between, written into `s`.
#[inline]
fn push_xy(s: &mut String, f: &Frame, x: f64, y: f64) {
    push_num(s, x * f.k + f.ox);
    s.push(' ');
    push_num(s, y * f.k + f.oy);
}

/// arc_ops, written into `l`.
fn arc_into(l: &mut Lines, c: Pt, rx: f64, ry: f64, a0: f64, sweep: f64, closed: bool, f: &Frame) {
    let n = js::max(1.0, (sweep.abs() / ARC_MAX_DEG).ceil());
    let step = sweep / n;
    let k = (4.0 / 3.0) * js::tan((step * PI) / 720.0);
    let start = arc_point(c, rx, ry, a0);
    let s = l.start();
    push_xy(s, f, start.x, start.y);
    s.push_str(" m");
    let mut i = 0.0;
    while i < n {
        let a = ((a0 + step * i) * PI) / 180.0;
        let b = ((a0 + step * (i + 1.0)) * PI) / 180.0;
        let ca = js::cos(a);
        let sa = js::sin(a);
        let cb = js::cos(b);
        let sb = js::sin(b);
        let x1 = c.x + rx * ca - k * rx * sa;
        let y1 = c.y + ry * sa + k * ry * ca;
        let x2 = c.x + rx * cb + k * rx * sb;
        let y2 = c.y + ry * sb - k * ry * cb;
        let x3 = c.x + rx * cb;
        let y3 = c.y + ry * sb;
        let s = l.start();
        push_xy(s, f, x1, y1);
        s.push(' ');
        push_xy(s, f, x2, y2);
        s.push(' ');
        push_xy(s, f, x3, y3);
        s.push_str(" c");
        i += 1.0;
    }
    if closed {
        l.push("h");
    }
}

/// path_ops, written into `l`.
fn path_into(l: &mut Lines, g: &Geom, f: &Frame) {
    match g {
        Geom::Arc { c, rx, ry, a0, sweep, closed } => arc_into(l, *c, *rx, *ry, *a0, *sweep, *closed, f),
        Geom::Path { curves: Some(c), closed, .. } => {
            let mut at = c.from;
            let s = l.start();
            push_xy(s, f, at.x, at.y);
            s.push_str(" m");
            for (to, along) in &c.pieces {
                if matches!(along, Along::Line) {
                    let s = l.start();
                    push_xy(s, f, to.x, to.y);
                    s.push_str(" l");
                }
                for [a, b, e] in piece_cubics(at, *to, along) {
                    let s = l.start();
                    push_xy(s, f, a.x, a.y);
                    s.push(' ');
                    push_xy(s, f, b.x, b.y);
                    s.push(' ');
                    push_xy(s, f, e.x, e.y);
                    s.push_str(" c");
                }
                at = *to;
            }
            if *closed {
                l.push("h");
            }
        }
        Geom::Path { pts, closed, .. } => {
            for (i, p) in pts.iter().enumerate() {
                let s = l.start();
                push_xy(s, f, p.x, p.y);
                s.push_str(if i == 0 { " m" } else { " l" });
            }
            if *closed {
                l.push("h");
            }
        }
        _ => {}
    }
}

/// edgeOps: the edges of an outline that are not hidden, each run of them a path of its own.
fn edges_into(l: &mut Lines, pts: &[Pt], hidden: &[f64], closed: bool, f: &Frame) {
    for (run, ring) in edge_runs(pts, hidden, closed) {
        for (i, p) in run.iter().enumerate() {
            let s = l.start();
            push_xy(s, f, p.x, p.y);
            s.push_str(if i == 0 { " m" } else { " l" });
        }
        if ring {
            l.push("h");
        }
    }
}

/// An outline as the pen draws it: path_into, less its hidden edges.
fn stroke_into(l: &mut Lines, g: &Geom, f: &Frame) {
    match g {
        Geom::Path { pts, closed, hidden: Some(h), .. } => edges_into(l, pts, h, *closed, f),
        _ => path_into(l, g, f),
    }
}

/// clip_ops, written into `l`.
fn clip_into(l: &mut Lines, clip: &Option<Clip>, f: &Frame) {
    let Some(c) = clip else {
        return;
    };
    let s = l.start();
    push_xy(s, f, c.b.x0, c.b.y0);
    s.push(' ');
    push_num(s, (c.b.x1 - c.b.x0) * f.k);
    s.push(' ');
    push_num(s, (c.b.y1 - c.b.y0) * f.k);
    s.push_str(" re");
    l.push("W n");
    if let Some(pts) = &c.outline {
        if pts.len() >= 3 {
            for (i, p) in pts.iter().enumerate() {
                let s = l.start();
                push_xy(s, f, p.x, p.y);
                s.push_str(if i == 0 { " m" } else { " l" });
            }
            l.push("h");
            l.push("W n");
        }
    }
}

fn mm(v: f64) -> f64 {
    v * PT_PER_MM
}

fn is_finite_box(b: &BBox) -> bool {
    [b.x0, b.y0, b.x1, b.y1].iter().all(|v| v.is_finite())
}

/// layout(box, scale, paper): the page's size and the frame the drawing is placed in.
fn layout(b: &BBox, scale: f64, paper: Option<(f64, f64)>) -> (f64, f64, Frame) {
    let k0 = PT_PER_MM / scale;
    let margin = mm(MARGIN_MM);
    let draw_w = (b.x1 - b.x0) * k0;
    let draw_h = (b.y1 - b.y0) * k0;
    let Some((pw, ph)) = paper else {
        return (
            draw_w + 2.0 * margin,
            draw_h + 2.0 * margin,
            Frame { k: k0, ox: margin - b.x0 * k0, oy: margin - b.y0 * k0 },
        );
    };
    let landscape = b.x1 - b.x0 >= b.y1 - b.y0;
    let long = mm(js::max(pw, ph));
    let short = mm(js::min(pw, ph));
    let width = if landscape { long } else { short };
    let height = if landscape { short } else { long };
    let fit = js::min(
        if draw_w > 0.0 { (width - 2.0 * margin) / draw_w } else { f64::INFINITY },
        if draw_h > 0.0 { (height - 2.0 * margin) / draw_h } else { f64::INFINITY },
    );
    let s = if fit.is_finite() { js::max(fit, 0.0) } else { 1.0 };
    let k = k0 * s;
    (
        width,
        height,
        Frame {
            k,
            ox: (width - (b.x1 - b.x0) * k) / 2.0 - b.x0 * k,
            oy: (height - (b.y1 - b.y0) * k) / 2.0 - b.y0 * k,
        },
    )
}

pub(crate) fn blank_page(paper: Option<(f64, f64)>) -> Page {
    let (w, h) = match paper {
        Some((pw, ph)) => (js::min(pw, ph), js::max(pw, ph)),
        None => (210.0, 297.0),
    };
    Page { width: mm(w), height: mm(h), ..Page::default() }
}

// ---- colours and states -------------------------------------------------------------------------------------

/// `/^#[0-9a-f]{6}$/i`
fn is_hex_colour(s: &str) -> bool {
    s.len() == 7 && s.starts_with('#') && s.as_bytes()[1..].iter().all(|c| c.is_ascii_hexdigit())
}

/// rgbOperands: "r g b" in 0..1 for a "#rrggbb" colour; black when it is malformed.
pub fn rgb_operands(css: &str) -> String {
    if !is_hex_colour(css) {
        return BLACK.to_string();
    }
    let v = u32::from_str_radix(&css[1..], 16).unwrap_or(0);
    [(v >> 16) & 255, (v >> 8) & 255, v & 255].iter().map(|&c| num(c as f64 / 255.0)).collect::<Vec<_>>().join(" ")
}

/// rgb(ctx, index): the operands of a document colour, cached per palette index.
fn rgb(ctx: &mut Ctx, index: f64) -> Res<String> {
    if let Some(v) = ctx.rgbs.get(&key(index)) {
        return Ok(v.clone());
    }
    let value = rgb_operands(&color_of(ctx, index)?);
    ctx.rgbs.insert(key(index), value.clone());
    Ok(value)
}

/// stateName(ctx, stroke, fill): the ExtGState with these alphas, registered for the page being drawn.
fn state_name(ctx: &mut Ctx, stroke: f64, fill: f64) -> String {
    let k = format!("{} {}", num(stroke), num(fill));
    let index = match ctx.state_index.get(&k) {
        Some(i) => *i,
        None => {
            let i = ctx.state_index.len();
            ctx.state_index.insert(k, i);
            i
        }
    };
    let name = format!("GS{}", index + 1);
    let dict = format!("<< /Type /ExtGState /CA {} /ca {} >>", num(stroke), num(fill));
    set_in(&mut ctx.states, name.clone(), dict);
    name
}

/// opacity(percent): a Vectorworks percentage as 0..1 (1 for none, or one that is not finite).
fn opacity(percent: Option<f64>) -> f64 {
    match percent {
        Some(p) if p.is_finite() => js::min(1.0, js::max(0.0, p / 100.0)),
        _ => 1.0,
    }
}

/// dashPattern(lineStyle, lineTypes): the dash pattern in points, or None for a solid line.
fn dash_pattern(line_style: f64, line_types: &HashMap<u64, Vec<f64>>) -> Option<Vec<f64>> {
    if line_style >= 0.0 {
        return None;
    }
    let dashes = line_types.get(&key(line_style)).cloned().unwrap_or_default();
    let list: Vec<f64> = if dashes.len() % 2 == 1 { [dashes.clone(), dashes].concat() } else { dashes };
    let pattern: Vec<f64> = list.iter().map(|d| d * PT_PER_INCH).collect();
    if !pattern.iter().all(|d| d.is_finite() && *d >= 0.0) || !pattern.iter().any(|d| *d > 0.0) {
        return None;
    }
    Some(pattern)
}

// ---- paths --------------------------------------------------------------------------------------------------

/// Cubic Bezier approximation of an elliptical arc, at most ARC_MAX_DEG a segment (arcOps).
/// counterClockwise(g): the outline wound counter-clockwise, so filled with others it adds to them.
fn counter_clockwise(g: &Geom) -> Geom {
    match g {
        Geom::Arc { c, rx, ry, a0, sweep, closed } => {
            if *sweep < 0.0 {
                Geom::Arc { c: *c, rx: *rx, ry: *ry, a0: a0 + sweep, sweep: -sweep, closed: *closed }
            } else {
                g.clone()
            }
        }
        Geom::Path { pts, closed, fills, .. } => {
            let mut area = 0.0;
            for i in 0..pts.len() {
                let p = pts[i];
                let q = pts[(i + 1) % pts.len()];
                area += p.x * q.y - q.x * p.y;
            }
            if area < 0.0 {
                let mut r = pts.clone();
                r.reverse();
                Geom::Path { pts: r, closed: *closed, fills: *fills, curves: None, hidden: None }
            } else {
                g.clone()
            }
        }
        _ => g.clone(),
    }
}

/// boxOutline(b): a box as a closed outline, counter-clockwise.
fn box_outline(b: &BBox) -> Geom {
    Geom::Path {
        pts: vec![Pt { x: b.x0, y: b.y0 }, Pt { x: b.x1, y: b.y0 }, Pt { x: b.x1, y: b.y1 }, Pt { x: b.x0, y: b.y1 }],
        closed: true,
        fills: true,
        curves: None,
        hidden: None,
    }
}

/// The clip operators as one string (the crop of a page, which is written whole).
fn clip_text(clip: &Option<Clip>, f: &Frame) -> String {
    let mut l = Lines::new();
    clip_into(&mut l, clip, f);
    l.s
}

// ---- text ---------------------------------------------------------------------------------------------------

/// textMatrix: a text matrix for a line at (x, y) in points, running along (cos, sin).
fn text_matrix_into(out: &mut String, cos: f64, sin: f64, x: f64, y: f64) {
    push_num(out, cos);
    out.push(' ');
    push_num(out, sin);
    out.push(' ');
    push_num(out, -sin);
    out.push(' ');
    push_num(out, cos);
    out.push(' ');
    push_num(out, x);
    out.push(' ');
    push_num(out, y);
}

/// visibleRuns(text, x, y, cos, sin, size, wide, bold, clip, f): the runs of a plain ASCII line the clip lets show, each with
/// its text and the point it starts at, or None when the line isn't plain or all of it lies inside the clip. A character is
/// shown when its box (its advance along the baseline, from a quarter of its size below the line to four fifths above) meets
/// the clip's rectangle.
fn visible_runs(text: &str, x: f64, y: f64, cos: f64, sin: f64, size: f64, wide: f64, bold: bool, clip: &Clip, f: &Frame) -> Option<Vec<(String, f64, f64)>> {
    if text.is_empty() || !text.chars().all(|c| (' '..='~').contains(&c)) {
        return None;
    }
    let cx0 = clip.b.x0 * f.k + f.ox;
    let cx1 = clip.b.x1 * f.k + f.ox;
    let cy0 = clip.b.y0 * f.k + f.oy;
    let cy1 = clip.b.y1 * f.k + f.oy;
    let (x0, x1) = (cx0.min(cx1), cx0.max(cx1));
    let (y0, y1) = (cy0.min(cy1), cy0.max(cy1));
    let mut shown: Vec<bool> = Vec::with_capacity(text.len());
    let mut starts: Vec<f64> = Vec::with_capacity(text.len());
    let mut s = 0.0;
    for ch in text.chars() {
        let w = (glyph_width(ch as u32 as f64, bold) / 1000.0) * size * wide;
        let ox = x + s * cos;
        let oy = y + s * sin;
        let (mut min_x, mut max_x, mut min_y, mut max_y) = (f64::INFINITY, f64::NEG_INFINITY, f64::INFINITY, f64::NEG_INFINITY);
        for along in [0.0, w] {
            for across in [-0.25 * size, 0.8 * size] {
                let px_ = ox + along * cos - across * sin;
                let py_ = oy + along * sin + across * cos;
                min_x = min_x.min(px_);
                max_x = max_x.max(px_);
                min_y = min_y.min(py_);
                max_y = max_y.max(py_);
            }
        }
        shown.push(max_x >= x0 && min_x <= x1 && max_y >= y0 && min_y <= y1);
        starts.push(s);
        s += w;
    }
    if shown.iter().all(|&b| b) {
        return None;
    }
    let chars: Vec<char> = text.chars().collect();
    let mut runs: Vec<(String, f64, f64)> = Vec::new();
    let mut i = 0;
    while i < chars.len() {
        if !shown[i] {
            i += 1;
            continue;
        }
        let mut j = i;
        while j < chars.len() && shown[j] {
            j += 1;
        }
        let run: String = chars[i..j].iter().collect();
        runs.push((run, x + starts[i] * cos, y + starts[i] * sin));
        i = j;
    }
    Some(runs)
}

/// textOps(g, f, ctx, counted): a text object in the current colour, in Helvetica (bold or oblique as the text is), a
/// narrow font set NARROW_SCALE % as wide, each line underlined when the text is.
fn text_into(l: &mut Lines, g: &Geom, f: &Frame, ctx: &mut Ctx, counted: bool, clip: &Option<Clip>) -> Res<()> {
    let Geom::Text { lines, size, angle, h_align, font_index, bold, italic, underline } = g else {
        return Ok(());
    };
    let font_pt = js::max(MIN_FONT_PT, size * f.k);
    let face: &str = if *bold {
        if *italic {
            "F4"
        } else {
            "F2"
        }
    } else if *italic {
        "F3"
    } else {
        "F1"
    };
    let name = font_index.and_then(|i| js::index_of(i, ctx.fonts.len()).map(|k| ctx.fonts[k].clone()));
    let narrow = is_narrow_font(name.as_deref());
    let wide = if narrow { NARROW_SCALE / 100.0 } else { 1.0 };
    l.push("BT");
    {
        let o = l.start();
        o.push('/');
        o.push_str(face);
        o.push(' ');
        push_num(o, font_pt);
        o.push_str(" Tf");
    }
    if narrow {
        let _ = write!(l.start(), "{} Tz", NARROW_SCALE);
    }
    let mut current = face.to_string();
    let mut at = String::with_capacity(64);
    let mut bars = Lines::new();
    let rad = (angle * PI) / 180.0;
    let cos = js::cos(rad);
    let sin = js::sin(rad);
    let share = if *h_align == 2.0 {
        0.5
    } else if *h_align == 3.0 {
        1.0
    } else {
        0.0
    };
    for (lx, ly, text) in lines {
        let units: Vec<u16> = text.encode_utf16().collect();
        let pieces: Vec<Piece> = ctx.text.pieces(&units, face, counted);
        let mut sum = 0.0;
        for p in &pieces {
            sum += p.em;
        }
        let w = sum * font_pt * wide;
        let back = share * w;
        let x = lx * f.k + f.ox - back * cos;
        let y = ly * f.k + f.oy - back * sin;
        let mut line_at = String::with_capacity(64);
        text_matrix_into(&mut line_at, cos, sin, x, y);
        // a plain line a clip cuts is written a run at a time, the characters the clip leaves out dropped (textOps' edgeRuns)
        let runs = match clip {
            Some(c) => visible_runs(text, x, y, cos, sin, font_pt, wide, face == "F2" || face == "F4", c, f),
            None => None,
        };
        match runs {
            None => {
                at.clear();
                text_matrix_into(&mut at, cos, sin, x, y);
                {
                    let o = l.start();
                    o.push_str(&at);
                    o.push_str(" Tm");
                }
                for p in &pieces {
                    if p.font != current {
                        let o = l.start();
                        o.push('/');
                        o.push_str(&p.font);
                        o.push(' ');
                        push_num(o, font_pt);
                        o.push_str(" Tf");
                    }
                    current.clone_from(&p.font);
                    let o = l.start();
                    o.push_str(&p.bytes);
                    o.push_str(" Tj");
                }
            }
            Some(runs) => {
                for (run_text, rx, ry) in &runs {
                    at.clear();
                    text_matrix_into(&mut at, cos, sin, *rx, *ry);
                    {
                        let o = l.start();
                        o.push_str(&at);
                        o.push_str(" Tm");
                    }
                    let run_units: Vec<u16> = run_text.encode_utf16().collect();
                    for p in ctx.text.pieces(&run_units, face, false) {
                        if p.font != current {
                            let o = l.start();
                            o.push('/');
                            o.push_str(&p.font);
                            o.push(' ');
                            push_num(o, font_pt);
                            o.push_str(" Tf");
                        }
                        current.clone_from(&p.font);
                        let o = l.start();
                        o.push_str(&p.bytes);
                        o.push_str(" Tj");
                    }
                }
            }
        }
        if *underline {
            bars.push("q");
            {
                let o = bars.start();
                o.push_str(&line_at);
                o.push_str(" cm");
            }
            let o = bars.start();
            o.push_str("0 ");
            push_num(o, -UNDERLINE_AT * font_pt);
            o.push(' ');
            push_num(o, w);
            o.push(' ');
            push_num(o, -UNDERLINE_WEIGHT * font_pt);
            o.push_str(" re f");
            bars.push("Q");
        }
    }
    l.push("ET");
    l.append(&bars);
    Ok(())
}

// ---- shadows, markers, images, hatches, gradients ----------------------------------------------------------

/// shadowOps(items, i, perInch, f, ctx): the drop shadow the run of items from i that share its shadow casts, once.
fn shadow_ops(items: &[Item], i: usize, per_inch: f64, f: &Frame, ctx: &mut Ctx) -> Res<String> {
    let s = items[i].shadow.as_deref().copied().expect("a shadow item");
    let mut run: Vec<&Item> = Vec::new();
    let mut j = i;
    while j < items.len() && items[j].shadow.as_deref().map(|x| x.r) == Some(s.r) && items[j].layer == items[i].layer {
        run.push(&items[j]);
        j += 1;
    }
    let alpha = 1.0 - js::pow(1.0 - s.s.opacity / 100.0, 1.0 / SHADOW_LAYERS);
    if !(alpha > 0.0) {
        return Ok(String::new());
    }
    let v = shadow_offset(&s.s, per_inch);
    let reach = s.s.blur * per_inch * f.k;
    let colour = rgb_operands(&color_of(ctx, s.s.color)?);
    let mut pen = MIN_LINE_PT;
    for item in &run {
        let w = match item.attrs {
            Some(a) if draws_pen(Some(&attributes_of(&a))) => a.line_weight * PT_PER_MIL,
            _ => 0.0,
        };
        pen = js::max(pen, w);
    }
    let mut filled = Lines::new();
    let mut outlined = Lines::new();
    let mut texts = Lines::new();
    for item in &run {
        let g = &item.geom;
        match g {
            Geom::Text { .. } => text_into(&mut texts, g, f, ctx, false, &None)?,
            Geom::Image { b, .. } => path_into(&mut filled, &box_outline(b), f),
            _ => {
                let fill_here = match item.attrs {
                    Some(a) => a.fill_pattern != 0.0 && !item.hole && fills_of(g),
                    None => false,
                };
                if fill_here {
                    path_into(&mut filled, &counter_clockwise(g), f);
                } else if item.attrs.map_or(true, |a| draws_pen(Some(&attributes_of(&a)))) {
                    stroke_into(&mut outlined, g, f);
                }
            }
        }
    }
    let mut ops = Lines::new();
    ops.push("q");
    clip_into(&mut ops, &items[i].clip, f);
    let state = state_name(ctx, alpha, alpha);
    {
        let o = ops.start();
        o.push_str("1 0 0 1 ");
        push_num(o, v.x * f.k);
        o.push(' ');
        push_num(o, v.y * f.k);
        o.push_str(" cm");
    }
    {
        let o = ops.start();
        o.push('/');
        o.push_str(&state);
        o.push_str(" gs");
    }
    {
        let o = ops.start();
        o.push_str(&colour);
        o.push_str(" rg");
    }
    {
        let o = ops.start();
        o.push_str(&colour);
        o.push_str(" RG");
    }
    ops.push("1 j");
    ops.push("1 J");
    ops.push("2 Tr");
    for k in 1..=(SHADOW_LAYERS as usize) {
        let k = k as f64;
        let spread = (2.0 * reach * k) / SHADOW_LAYERS;
        if !filled.is_empty() {
            let o = ops.start();
            push_num(o, spread);
            o.push_str(" w");
            ops.append(&filled);
            ops.push("B");
        }
        if !outlined.is_empty() {
            let o = ops.start();
            push_num(o, spread + pen);
            o.push_str(" w");
            ops.append(&outlined);
            ops.push("S");
        }
        if !texts.is_empty() {
            let o = ops.start();
            push_num(o, spread);
            o.push_str(" w");
            ops.append(&texts);
        }
    }
    ops.push("Q");
    Ok(ops.s)
}

/// Whether an outline is filled as drawn (a path's fills, an arc's closed).
fn fills_of(g: &Geom) -> bool {
    match g {
        Geom::Path { fills, .. } => *fills,
        Geom::Arc { closed, .. } => *closed,
        _ => false,
    }
}

/// The vwx attribute record the pen test reads (drawsPen: the pen style and the weight).
fn attributes_of(a: &Attrs) -> Attributes {
    Attributes { line_style: a.line_style, line_weight: a.line_weight }
}

/// markerOps: line markers over an object in their own q/Q, in the pen colour at the pen's width and alpha.
fn marker_into(l: &mut Lines, markers: &[Marker], clip: &Option<Clip>, f: &Frame, ctx: &mut Ctx, colour: &str, width: f64, alpha: f64) -> Res<()> {
    l.push("q");
    clip_into(l, clip, f);
    if alpha < 1.0 {
        let s = state_name(ctx, alpha, alpha);
        let o = l.start();
        o.push('/');
        o.push_str(&s);
        o.push_str(" gs");
    }
    {
        let o = l.start();
        push_num(o, width);
        o.push_str(" w");
    }
    {
        let o = l.start();
        o.push_str(colour);
        o.push_str(" RG");
    }
    {
        let o = l.start();
        o.push_str(colour);
        o.push_str(" rg");
    }
    for m in markers {
        match m {
            Marker::Polygon(points) => {
                for (i, p) in points.iter().enumerate() {
                    let o = l.start();
                    push_xy(o, f, p.x, p.y);
                    o.push_str(if i == 0 { " m" } else { " l" });
                }
                l.push("h");
                l.push("f");
            }
            Marker::Circle { center, r } => {
                arc_into(l, *center, *r, *r, 0.0, 360.0, true, f);
                l.push("f");
            }
            Marker::Segment { a, b } => {
                let o = l.start();
                push_xy(o, f, a.x, a.y);
                o.push_str(" m");
                let o = l.start();
                push_xy(o, f, b.x, b.y);
                o.push_str(" l");
                l.push("S");
            }
        }
    }
    l.push("Q");
    Ok(())
}

/// fnv1a(bytes): the 32-bit FNV-1a hash of some bytes.
fn fnv1a(bytes: &[u8]) -> u32 {
    let mut h: u32 = 0x811c9dc5;
    for &b in bytes {
        h = (h ^ b as u32).wrapping_mul(0x01000193);
    }
    h
}

/// imageName(bytes, ctx): the XObject name of a picture, written the first time; None when it can't be written.
/// Records holding the same picture (a logo on every title block) share one image, by its bytes.
fn image_name(bytes: &[u8], r: u64, ctx: &mut Ctx) -> Res<Option<String>> {
    if let Some(n) = ctx.image_names.get(&r) {
        return Ok(n.clone());
    }
    let k = format!("{}:{}", bytes.len(), fnv1a(bytes));
    let same: Vec<(Vec<u8>, Option<String>)> = ctx.image_contents.get(&k).cloned().unwrap_or_default();
    let name = match same.iter().find(|(b, _)| b.as_slice() == bytes) {
        Some((_, n)) => n.clone(),
        None => {
            let name = match pdf_image(bytes)? {
                Some(image) => {
                    ctx.images.push(image);
                    let name = format!("Im{}", ctx.images.len());
                    ctx.picture_list.push((name.clone(), bytes.to_vec()));
                    Some(name)
                }
                None => None,
            };
            let mut list = same;
            list.push((bytes.to_vec(), name.clone()));
            ctx.image_contents.insert(k, list);
            name
        }
    };
    ctx.image_names.insert(r, name.clone());
    Ok(name)
}

/// hatchOps(item, g, ctx, f, alpha): a named hatch's lines over its ground, clipped to the object, each family in its
/// own colour and weight (paper units), at the fill's opacity.
fn hatch_ops(item: &Item, g: &Geom, ctx: &mut Ctx, f: &Frame, alpha: f64) -> Res<Lines> {
    let Some(a) = item.attrs else {
        return Ok(Lines::new());
    };
    let Some(hatch) = ctx.hatches.get(&key(-a.fill_pattern)) else {
        return Ok(Lines::new());
    };
    let Some((page_scale, pattern_scale)) = item.scales else {
        return Ok(Lines::new());
    };
    let k = if hatch.page { page_scale } else { pattern_scale };
    let rings: Vec<Vec<Pt>> = std::iter::once(ring_of(g)).chain(item.holes.iter().flatten().map(ring_of)).collect();
    let refs: Vec<&[Pt]> = rings.iter().map(|r| r.as_slice()).collect();
    let families = hatch_strokes(&hatch.fill, item.fill_map.as_deref(), &refs, k, MAX_HATCH_SEGMENTS);
    if families.is_empty() {
        return Ok(Lines::new());
    }
    let mut ops = Lines::new();
    ops.push("q");
    clip_into(&mut ops, &item.clip, f);
    if alpha < 1.0 {
        let s = state_name(ctx, alpha, alpha);
        let o = ops.start();
        o.push('/');
        o.push_str(&s);
        o.push_str(" gs");
    }
    ops.push("[] 0 d");
    for fs in &families {
        let c = rgb(ctx, fs.family.color)?;
        let o = ops.start();
        o.push_str(&c);
        o.push_str(" RG");
        let o = ops.start();
        push_num(o, js::max(MIN_LINE_PT, fs.family.weight * PT_PER_MIL));
        o.push_str(" w");
        for seg in &fs.segments {
            let (p, q) = (seg[0], seg[1]);
            let o = ops.start();
            push_xy(o, f, p.x, p.y);
            o.push_str(" m");
            let o = ops.start();
            push_xy(o, f, q.x, q.y);
            o.push_str(" l");
        }
        ops.push("S");
    }
    ops.push("Q");
    Ok(ops)
}

/// ringOf(g): an outline as a ring of points (a path's own; an arc sampled round in 64 steps).
fn ring_of(g: &Geom) -> Vec<Pt> {
    match g {
        Geom::Path { pts, .. } => pts.clone(),
        Geom::Arc { c, rx, ry, a0, sweep, .. } => (0..64)
            .map(|i| arc_point(*c, rx.abs(), ry.abs(), a0 + (sweep * i as f64) / 64.0))
            .collect(),
        _ => Vec::new(),
    }
}

/// blendCss(a, b): the colour half way between two colours; a colour that is not one is taken as the first.
fn blend_css(a: &str, b: &str) -> String {
    if !is_hex_colour(a) || !is_hex_colour(b) {
        return a.to_string();
    }
    let x = u32::from_str_radix(&a[1..], 16).unwrap_or(0);
    let y = u32::from_str_radix(&b[1..], 16).unwrap_or(0);
    let ch = |k: u32| js::round((((x >> k) & 255) as f64 + ((y >> k) & 255) as f64) / 2.0) as u32;
    format!("#{:06x}", (ch(16) << 16) | (ch(8) << 8) | ch(0))
}

/// shadeStops(stops): the stops in position order, with each uneven midpoint a stop of its own.
fn shade_stops(stops: &[Stop]) -> Vec<(f64, String)> {
    let mut sorted: Vec<Stop> = stops.to_vec();
    js::sort_by(&mut sorted, |a, b| a.at - b.at);
    let clamp_at = |v: f64| js::min(1.0, js::max(0.0, v));
    let mut out: Vec<(f64, String)> = Vec::new();
    for (i, st) in sorted.iter().enumerate() {
        out.push((clamp_at(st.at), st.color.clone()));
        let Some(next) = sorted.get(i + 1) else {
            continue;
        };
        if (st.midpoint - 0.5).abs() <= 0.01 || !(next.at > st.at) {
            continue;
        }
        let at = st.at + (next.at - st.at) * js::min(0.999, js::max(0.001, st.midpoint));
        out.push((clamp_at(at), blend_css(&st.color, &next.color)));
    }
    out
}

/// stitched(stops): a stitching function (type 3) over the stops on the shading's 0..1 range.
fn stitched(stops: &[(f64, String)]) -> Res<String> {
    let mut kept: Vec<(f64, String)> = Vec::new();
    for s in stops {
        if kept.is_empty() || s.0 > kept[kept.len() - 1].0 {
            kept.push(s.clone());
        }
    }
    let first = match kept.first() {
        Some(f) => f.clone(),
        None => return Err(util::handed()),
    };
    let mut pts: Vec<(f64, String)> = if kept.len() >= 2 { kept } else { vec![(0.0, first.1.clone()), (1.0, first.1.clone())] };
    if pts[0].0 > 0.0 {
        let head = (0.0, pts[0].1.clone());
        pts.insert(0, head);
    }
    let last = pts[pts.len() - 1].clone();
    if last.0 < 1.0 {
        pts.push((1.0, last.1.clone()));
    }
    let fns: Vec<String> = (1..pts.len())
        .map(|i| format!("<< /FunctionType 2 /Domain [0 1] /C0 [{}] /C1 [{}] /N 1 >>", rgb_operands(&pts[i - 1].1), rgb_operands(&pts[i].1)))
        .collect();
    let bounds: Vec<String> = pts[1..pts.len() - 1].iter().map(|s| num(s.0)).collect();
    let encode: Vec<&str> = fns.iter().map(|_| "0 1").collect();
    Ok(format!(
        "<< /FunctionType 3 /Domain [0 1] /Functions [{}] /Bounds [{}] /Encode [{}] >>",
        fns.join(" "),
        bounds.join(" "),
        encode.join(" ")
    ))
}

/// gradientOps(item, g, ctx, f, alpha, index): a gradient fill as a PDF shading painted through the outline. None when
/// the gradient has no stops or no length, and the flat colour is used.
fn gradient_ops(item: &Item, g: &Geom, ctx: &mut Ctx, f: &Frame, alpha: f64, index: f64) -> Res<Option<Lines>> {
    let stops = ctx.gradients.get(&key(index)).cloned();
    let map = item.fill_map.as_deref().copied();
    let (Some(stops), Some(map)) = (stops, map) else {
        return Ok(None);
    };
    if stops.is_empty() {
        return Ok(None);
    }
    let o = map.origin;
    let u = map.u;
    let linear = map.shape != 2.0;
    let length = js::hypot(&[u.x - o.x, u.y - o.y]);
    if !(length > 0.0) {
        return Ok(None);
    }
    let x0 = px(f, o.x);
    let y0 = py(f, o.y);
    let coords = if linear {
        format!("{} {} {} {}", x0, y0, px(f, u.x), py(f, u.y))
    } else {
        format!("{} {} 0 {} {} {}", x0, y0, x0, y0, num(length * f.k))
    };
    let dict = format!(
        "<< /ShadingType {} /ColorSpace /DeviceRGB /Coords [{}] /Function {} /Extend [true true] >>",
        if linear { 2 } else { 3 },
        coords,
        stitched(&shade_stops(&stops))?
    );
    let name = format!("Sh{}", ctx.shadings.len() + 1);
    set_in(&mut ctx.shadings, name.clone(), dict);
    let mut ops = Lines::new();
    ops.push("q");
    clip_into(&mut ops, &item.clip, f);
    if alpha < 1.0 {
        let s = state_name(ctx, alpha, alpha);
        let o = ops.start();
        o.push('/');
        o.push_str(&s);
        o.push_str(" gs");
    }
    path_into(&mut ops, g, f);
    let holes: &[Geom] = item.holes.as_deref().unwrap_or(&[]);
    for h in holes {
        path_into(&mut ops, h, f);
    }
    ops.push(if !holes.is_empty() { "W* n" } else { "W n" });
    let o = ops.start();
    o.push('/');
    o.push_str(&name);
    o.push_str(" sh");
    ops.push("Q");
    Ok(Some(ops))
}

// ---- items ------------------------------------------------------------------------------------------------

/// drawItem(item, f, ctx): the operators for one object, wrapped in q/Q so its colour, width, dash and alpha stay in it.
/// draw_item's operators, written into `l` (the items `out` joins).
fn draw_item_into(l: &mut Lines, item: &Item, f: &Frame, ctx: &mut Ctx) -> Res<()> {
    let g = &item.geom;
    let a = item.attrs;
    let shade = if item.grayed { GRAYED_ALPHA } else { 1.0 };
    let pen_alpha = opacity(a.and_then(|x| x.pen_opacity)) * shade;

    if let Geom::Image { b, bytes, r } = g {
        let name = image_name(bytes, *r, ctx)?;
        let Some(name) = name else {
            let kind = picture_kind_of(bytes).to_string();
            match ctx.left_out.iter_mut().find(|(x, _)| x == r) {
                Some(e) => e.1 = kind,
                None => ctx.left_out.push((*r, kind)),
            }
            // the TypeScript's "" is one empty item
            l.start();
            return Ok(());
        };
        push_unique(&mut ctx.page_images, &name);
        l.push("q");
        clip_into(l, &item.clip, f);
        if shade < 1.0 {
            let s = state_name(ctx, shade, shade);
            let o = l.start();
            o.push('/');
            o.push_str(&s);
            o.push_str(" gs");
        }
        let o = l.start();
        push_num(o, (b.x1 - b.x0) * f.k);
        o.push_str(" 0 0 ");
        push_num(o, (b.y1 - b.y0) * f.k);
        o.push(' ');
        push_xy(o, f, b.x0, b.y0);
        o.push_str(" cm");
        let o = l.start();
        o.push('/');
        o.push_str(&name);
        o.push_str(" Do");
        l.push("Q");
        return Ok(());
    }

    if let Geom::Text { .. } = g {
        l.push("q");
        clip_into(l, &item.clip, f);
        if let (Some(fill), Some(a)) = (&item.text_fill, a) {
            let fill_alpha = opacity(a.fill_opacity) * shade;
            let colour = match item.style.as_ref().and_then(|s| s.fill_back.clone()) {
                Some(c) if !c.is_empty() => rgb_operands(&c),
                _ => rgb(ctx, a.fill_back)?,
            };
            l.push("q");
            if fill_alpha < 1.0 {
                let s = state_name(ctx, 1.0, fill_alpha);
                let o = l.start();
                o.push('/');
                o.push_str(&s);
                o.push_str(" gs");
            }
            let o = l.start();
            o.push_str(&colour);
            o.push_str(" rg");
            let frame_geom = Geom::Path { pts: fill.clone(), closed: true, fills: true, curves: None, hidden: None };
            path_into(l, &frame_geom, f);
            l.push("f");
            l.push("Q");
        }
        if pen_alpha < 1.0 {
            let s = state_name(ctx, pen_alpha, pen_alpha);
            let o = l.start();
            o.push('/');
            o.push_str(&s);
            o.push_str(" gs");
        }
        let pen = match item.style.as_ref().and_then(|s| s.pen.clone()) {
            Some(c) if !c.is_empty() => rgb_operands(&c),
            _ => match a {
                Some(a) => rgb(ctx, a.pen_fore)?,
                None => BLACK.to_string(),
            },
        };
        let o = l.start();
        o.push_str(&pen);
        o.push_str(" rg");
        text_into(l, g, f, ctx, true, &item.clip)?;
        l.push("Q");
        return Ok(());
    }

    let pen = match a {
        Some(x) => draws_pen(Some(&attributes_of(&x))),
        None => true,
    };
    let mut paint = if pen { "S" } else { "n" };
    let mut fill_alpha = 1.0;
    let mut fill_colour: Option<String> = None;
    let mut under = Lines::new();
    let mut over = Lines::new();
    if let Some(a) = a {
        if a.fill_pattern != 0.0 && !item.hole && fills_of(g) {
            fill_alpha = opacity(a.fill_opacity) * shade;
            let gradient = if a.fill_pattern < 0.0 && !ctx.hatch_grounds.contains_key(&key(-a.fill_pattern)) && ctx.shadings_ok {
                gradient_ops(item, g, ctx, f, fill_alpha, -a.fill_pattern)?
            } else {
                None
            };
            match gradient {
                Some(gr) => {
                    under = gr;
                    paint = if pen { "S" } else { "n" };
                }
                None => {
                    paint = if pen { "B" } else { "f" };
                    let ground = ctx.hatch_grounds.get(&key(-a.fill_pattern)).copied();
                    let back: Option<String> = item.style.as_ref().and_then(|s| s.fill_back.clone());
                    let bits = if a.fill_pattern > 1.0 { fill_pattern_bits(a.fill_pattern) } else { None };
                    // a picture fill paints its picture's average colour, as the editor and the SVG path do
                    let picture = if a.fill_pattern < 0.0 && ground.is_none() { ctx.pictures.get(&key(-a.fill_pattern)).cloned().flatten() } else { None };
                    let colour = if let Some(gr) = ground {
                        rgb(ctx, gr)?
                    } else if let Some(p) = picture {
                        rgb_operands(&p)
                    } else if let Some(bits) = bits {
                        let fore = match item.style.as_ref().and_then(|s| s.fill_fore.clone()) {
                            Some(c) => c,
                            None => color_of(ctx, a.fill_fore)?,
                        };
                        let back_css = match &back {
                            Some(c) => c.clone(),
                            None => color_of(ctx, a.fill_back)?,
                        };
                        rgb_operands(&mix_by_bits(&fore, &back_css, &bits)?)
                    } else if let Some(b) = back.filter(|b| !b.is_empty()) {
                        rgb_operands(&b)
                    } else {
                        rgb(ctx, a.fill_back)?
                    };
                    fill_colour = Some(colour);
                    if a.fill_pattern < 0.0 {
                        over = hatch_ops(item, g, ctx, f, fill_alpha)?;
                    }
                }
            }
        }
    }
    let width = match a {
        Some(a) => js::max(MIN_LINE_PT, a.line_weight * PT_PER_MIL),
        None => MIN_LINE_PT,
    };
    let dash = match a {
        Some(a) => dash_pattern(a.line_style, &ctx.line_types),
        None => None,
    };
    let pen_colour = match item.style.as_ref().and_then(|s| s.pen.clone()) {
        Some(c) if !c.is_empty() => rgb_operands(&c),
        _ => match a {
            Some(a) => rgb(ctx, a.pen_fore)?,
            None => BLACK.to_string(),
        },
    };
    let dash_op = dash.as_ref().map(|d| {
        let mut s = String::from("[");
        for (i, x) in d.iter().enumerate() {
            if i > 0 {
                s.push(' ');
            }
            push_num(&mut s, *x);
        }
        s.push_str("] 0 d");
        s
    });
    let stroke_later = pen && !over.is_empty();
    // the state both the fill and a later stroke start with: its name taken once for each, as the TypeScript does
    let state = |l: &mut Lines, ctx: &mut Ctx| {
        if pen_alpha < 1.0 || fill_alpha < 1.0 {
            let s = state_name(ctx, pen_alpha, fill_alpha);
            let o = l.start();
            o.push('/');
            o.push_str(&s);
            o.push_str(" gs");
        }
    };
    let pen_ops = |l: &mut Lines| {
        let o = l.start();
        push_num(o, width);
        o.push_str(" w");
        let o = l.start();
        o.push_str(&pen_colour);
        o.push_str(" RG");
    };

    l.append(&under);
    l.push("q");
    clip_into(l, &item.clip, f);
    state(l, ctx);
    pen_ops(l);
    if let Some(fc) = &fill_colour {
        let o = l.start();
        o.push_str(fc);
        o.push_str(" rg");
    }
    if let Some(d) = &dash_op {
        l.push(d);
    }
    let mut outline = Lines::new();
    path_into(&mut outline, g, f);
    // an outline with hidden edges fills whole and is stroked without them
    let gaps = matches!(g, Geom::Path { hidden: Some(_), .. });
    let mut visible = Lines::new();
    if gaps {
        stroke_into(&mut visible, g, f);
    }
    let edges = if gaps { &visible } else { &outline };
    if fill_colour.is_some() && item.holes.is_some() {
        l.append(&outline);
        for h in item.holes.iter().flatten() {
            path_into(l, h, f);
        }
        l.push("f*");
        if pen && !stroke_later {
            l.append(edges);
            l.push("S");
        }
    } else if gaps {
        if fill_colour.is_some() {
            l.append(&outline);
            l.push("f");
        }
        if pen && !stroke_later {
            l.append(edges);
            l.push("S");
        }
    } else {
        l.append(&outline);
        l.push(if stroke_later { "f" } else { paint });
    }
    l.push("Q");
    l.append(&over);
    if stroke_later {
        l.push("q");
        clip_into(l, &item.clip, f);
        state(l, ctx);
        pen_ops(l);
        if let Some(d) = &dash_op {
            l.push(d);
        }
        l.append(edges);
        l.push("S");
        l.push("Q");
    }
    if let (Some(m), true) = (&item.markers, pen) {
        marker_into(l, m, &item.clip, f, ctx, &pen_colour, width, pen_alpha)?;
    }
    Ok(())
}

/// drawItems(items, perInch, frame, ctx): the content operators for items. Each run of items on one layer is marked as
/// that layer's optional content, when the file has layers.
fn draw_items(items: &[Item], per_inch: f64, f: &Frame, ctx: &mut Ctx) -> Res<String> {
    // every item's operators in one buffer, each item's range kept: the TypeScript's list of strings without a string
    // for each item
    // about 48 bytes of operators an item (2026-12-17: the drawing's content of 100,000 objects is 3 to 4 MB): reserved, so the
    // buffer is not doubled into new memory as it grows (the first export touches that memory; a reserve untouched costs nothing)
    let mut buf = Lines { s: String::with_capacity(items.len() * 48), n: 0 };
    let mut parts: Vec<(usize, usize)> = Vec::with_capacity(items.len());
    for (i, item) in items.iter().enumerate() {
        let at = buf.s.len();
        // an item is written as one string, its operators joined inside it: a fresh Lines over the shared buffer
        let mut l = Lines { s: std::mem::take(&mut buf.s), n: 0 };
        if ctx.shadows && item.shadow.is_some() {
            let prev = if i == 0 { None } else { Some(&items[i - 1]) };
            let shadow_new = match prev {
                None => true,
                Some(p) => p.shadow.as_deref().map(|x| x.r) != item.shadow.as_deref().map(|x| x.r) || p.layer != item.layer,
            };
            if shadow_new {
                l.s.push_str(&shadow_ops(items, i, per_inch, f, ctx)?);
                l.s.push('\n');
            }
        }
        draw_item_into(&mut l, item, f, ctx)?;
        buf.s = l.s;
        parts.push((at, buf.s.len()));
    }
    let s = &buf.s;
    let live: Vec<usize> = (0..parts.len()).filter(|&k| !js::trim(&s[parts[k].0..parts[k].1]).is_empty()).collect();
    for &k in &live {
        push_unique(&mut ctx.page_groups, &items[k].layer);
        push_unique(&mut ctx.used_groups, &items[k].layer);
    }
    let mut out = String::with_capacity(s.len() + parts.len() + 64);
    if !ctx.optional_content {
        for (k, &(a, b)) in parts.iter().enumerate() {
            if k > 0 {
                out.push('\n');
            }
            out.push_str(&s[a..b]);
        }
        return Ok(out);
    }
    // runs of live items on one layer, each marked as that layer's optional content
    let mut first = true;
    let mut k = 0;
    while k < live.len() {
        let layer = &items[live[k]].layer;
        let mut e = k;
        while e < live.len() && items[live[e]].layer == *layer {
            e += 1;
        }
        let g = ctx.groups.get(layer).ok_or_else(|| util::handed())?;
        if !first {
            out.push('\n');
        }
        first = false;
        out.push_str("/OC /");
        out.push_str(&g.key);
        out.push_str(" BDC\n");
        for (j, &idx) in live[k..e].iter().enumerate() {
            if j > 0 {
                out.push('\n');
            }
            let (a, b) = parts[idx];
            out.push_str(&s[a..b]);
        }
        out.push_str("\nEMC");
        k = e;
    }
    Ok(out)
}

// ---- pages ---------------------------------------------------------------------------------------------------

fn reset_page(ctx: &mut Ctx) {
    ctx.states = Vec::new();
    ctx.shadings = Vec::new();
    ctx.page_images = Vec::new();
    ctx.page_groups = Vec::new();
    ctx.text.begin();
}

fn finish_page(width: f64, height: f64, content: String, ctx: &Ctx) -> Page {
    Page {
        width,
        height,
        content,
        states: ctx.states.clone(),
        shadings: ctx.shadings.clone(),
        images: ctx.page_images.clone(),
        fonts: ctx.text.used().to_vec(),
        groups: ctx.page_groups.clone(),
    }
}

/// layerPage(layer, items, box, ctx, paper).
fn layer_page(spec: &PageSpec, ctx: &mut Ctx, paper: Option<(f64, f64)>) -> Res<Page> {
    let PageSpec::Layer { kind_design, kind_sheet, scale, page, items, box_ } = spec else {
        return Err(util::handed());
    };
    let paper_scale = if *kind_design && *scale > 0.0 && scale.is_finite() { *scale } else { 1.0 };
    if paper.is_none() && *kind_sheet {
        if let Some(p) = page {
            return sheet_page(*p, items, ctx);
        }
    }
    let Some(b) = box_ else {
        return Ok(blank_page(paper));
    };
    let (width, height, frame) = layout(b, paper_scale, paper);
    reset_page(ctx);
    let content = draw_items(items, MM_PER_INCH * paper_scale, &frame, ctx)?;
    Ok(finish_page(width, height, content, ctx))
}

/// sheetPage(page, items, ctx): a sheet layer on its own page (Page Setup), drawn 1:1 about the page's centre.
fn sheet_page(page: (f64, f64), items: &[Item], ctx: &mut Ctx) -> Res<Page> {
    let (pw, ph) = page;
    let width = mm(pw);
    let height = mm(ph);
    let frame = Frame { k: PT_PER_MM, ox: width / 2.0, oy: height / 2.0 };
    let crop_clip = Clip { b: BBox { x0: -pw / 2.0, y0: -ph / 2.0, x1: pw / 2.0, y1: ph / 2.0 }, outline: None };
    let crop = clip_text(&Some(crop_clip), &frame);
    reset_page(ctx);
    let body = draw_items(items, MM_PER_INCH, &frame, ctx)?;
    let content = format!("q\n{crop}\n{body}\nQ");
    Ok(finish_page(width, height, content, ctx))
}

/// viewPage(spec, ctx, paper): a saved view's items cropped to its area.
fn view_page(box_: &BBox, scale: f64, items: &[Item], ctx: &mut Ctx, paper: Option<(f64, f64)>) -> Res<Page> {
    if !is_finite_box(box_) || !(box_.x1 > box_.x0 && box_.y1 > box_.y0) {
        return Ok(blank_page(paper));
    }
    let scale = if scale > 0.0 && scale.is_finite() { scale } else { 1.0 };
    let (width, height, frame) = layout(box_, scale, paper);
    reset_page(ctx);
    let crop = clip_text(&Some(Clip { b: *box_, outline: None }), &frame);
    let body = draw_items(items, MM_PER_INCH * scale, &frame, ctx)?;
    let content = format!("q\n{crop}\n{body}\nQ");
    Ok(finish_page(width, height, content, ctx))
}

fn new_ctx(data: &Data, shadows: bool, shadings_ok: bool, optional_content: bool, han_cn: bool) -> Ctx {
    let mut hatch_grounds = HashMap::new();
    for (i, g) in &data.hatch_grounds {
        hatch_grounds.insert(key(*i), *g);
    }
    let mut pictures = HashMap::new();
    for (i, c) in &data.pictures {
        pictures.insert(key(*i), c.clone());
    }
    let mut hatches = HashMap::new();
    for (i, v) in &data.hatches {
        let page = truthy(v.get("page"));
        hatches.insert(key(*i), Hatch { page, fill: HatchFill::from_value(v) });
    }
    let mut gradients = HashMap::new();
    for (i, s) in &data.gradients {
        gradients.insert(key(*i), s.clone());
    }
    let mut line_types = HashMap::new();
    for (style, dashes) in &data.line_types {
        line_types.insert(key(*style), dashes.clone());
    }
    let mut colors = HashMap::new();
    for (i, c) in &data.colors {
        colors.insert(key(*i), c.clone());
    }
    let mut groups = HashMap::new();
    for g in &data.groups {
        groups.insert(g.id.clone(), g.clone());
    }
    Ctx {
        colors,
        fonts: data.fonts.clone(),
        line_types,
        hatch_grounds,
        pictures,
        hatches,
        gradients,
        shadings_ok,
        shadings: Vec::new(),
        rgbs: HashMap::new(),
        state_index: HashMap::new(),
        states: Vec::new(),
        image_names: HashMap::new(),
        image_contents: HashMap::new(),
        images: Vec::new(),
        picture_list: Vec::new(),
        page_images: Vec::new(),
        left_out: Vec::new(),
        shadows,
        text: PdfText::new(han_cn),
        groups,
        optional_content,
        page_groups: Vec::new(),
        used_groups: Vec::new(),
    }
}

/// The result of drawPagesTs: the pages and what the drawing left for the file.
pub struct Drawn {
    pub pages: Vec<Page>,
    pub images: Vec<Image>,
    /// the pictures made, by name, in the order made (moved out of the drawing: nothing is copied)
    pub pictures: Vec<(String, Vec<u8>)>,
    /// the last page's extra fonts (its specs as the TypeScript's specsOf gives them), in the page's order
    pub last_fonts: Vec<(String, Value)>,
    pub left_out: Vec<String>,
    pub used_groups: Vec<String>,
    pub unwritten: u64,
    pub wants_cn: bool,
    pub text_fonts: TextFonts,
}

/// drawPagesTs(data, specs, paper, options, han): the pages of the gathered specs, drawn in one Ctx in order.
pub fn draw_pages(input: &Input) -> Res<Drawn> {
    let mut ctx = new_ctx(&input.data, input.shadows, input.shadings_ok, input.optional_content, input.han_cn);
    let mut pages = Vec::with_capacity(input.specs.len());
    for spec in &input.specs {
        let page = match spec {
            PageSpec::Layer { .. } => layer_page(spec, &mut ctx, input.paper)?,
            PageSpec::View { box_, scale, items } => view_page(box_, *scale, items, &mut ctx, input.paper)?,
        };
        pages.push(page);
    }
    let text_fonts = ctx.text.finish();
    let last_fonts: Vec<(String, Value)> = match pages.last() {
        Some(p) => p.fonts.iter().filter(|n| ctx.text.spec(n).is_some()).map(|n| (n.clone(), spec_value(&ctx.text, n))).collect(),
        None => Vec::new(),
    };
    Ok(Drawn {
        pages,
        images: std::mem::take(&mut ctx.images),
        pictures: std::mem::take(&mut ctx.picture_list),
        last_fonts,
        left_out: ctx.left_out.iter().map(|(_, k)| k.clone()).collect(),
        used_groups: ctx.used_groups.clone(),
        unwritten: ctx.text.unwritten,
        wants_cn: ctx.text.wants_cn(),
        text_fonts,
    })
}

// ---- the operations' values ------------------------------------------------------------------------------------

fn strs(list: &[String]) -> Value {
    Value::Arr(list.iter().map(|s| Value::Str(s.clone())).collect())
}

fn pairs_value(list: &[(String, String)]) -> Value {
    Value::Map(list.iter().map(|(k, v)| (Value::Str(k.clone()), Value::Str(v.clone()))).collect())
}

/// A page as the TypeScript's Page reads: its sets as arrays, its maps as Maps.
pub fn page_value(p: &Page) -> Value {
    Obj::new()
        .set("width", p.width)
        .set("height", p.height)
        .set("content", p.content.clone())
        .set("states", pairs_value(&p.states))
        .set("shadings", pairs_value(&p.shadings))
        .set("images", strs(&p.images))
        .set("fonts", strs(&p.fonts))
        .set("groups", strs(&p.groups))
        .into()
}

/// The result of drawPagesTs as the operation gives it.
pub fn drawn_value(d: &Drawn) -> Value {
    let images = Value::Arr(d.images.iter().map(|im| Value::Obj(super::write_image::image_obj(im.clone()).0)).collect());
    let objects = Value::Arr(
        d.text_fonts
            .objects
            .iter()
            .map(|o| match o {
                FontObject::Text(s) => Value::Str(s.clone()),
                FontObject::Data(s) => Value::Obj(Obj::new().set("data", s.clone()).0),
            })
            .collect(),
    );
    let roots = Value::Map(d.text_fonts.roots.iter().map(|(n, i)| (Value::Str(n.clone()), Value::Num(*i as f64))).collect());
    Obj::new()
        .set("pages", Value::Arr(d.pages.iter().map(page_value).collect()))
        .set("images", images)
        .set("leftOut", strs(&d.left_out))
        .set("usedGroups", strs(&d.used_groups))
        .set("unwritten", d.unwritten as f64)
        .set("wantsCn", d.wants_cn)
        .set("textFonts", Obj::new().set("objects", objects).set("roots", roots))
        .into()
}

// ---- reading the input ------------------------------------------------------------------------------------

/// A JavaScript number field: its value, or NaN where it is missing (as the arithmetic reads it).
fn n(v: &Value) -> f64 {
    v.as_f64().unwrap_or(f64::NAN)
}

/// An optional number field: None when it is undefined or null.
fn opt_n(v: &Value) -> Option<f64> {
    match v {
        Value::Undefined | Value::Null => None,
        _ => v.as_f64(),
    }
}

/// An optional string field: None when undefined or null.
pub(crate) fn opt_s(v: &Value) -> Option<String> {
    match v {
        Value::Undefined | Value::Null => None,
        Value::Str(s) => Some(s.clone()),
        _ => None,
    }
}

pub(crate) fn pt(v: &Value) -> Pt {
    Pt { x: n(v.get("x")), y: n(v.get("y")) }
}

pub(crate) fn bbox(v: &Value) -> BBox {
    BBox { x0: n(v.get("x0")), y0: n(v.get("y0")), x1: n(v.get("x1")), y1: n(v.get("y1")) }
}

pub(crate) fn pts(v: &Value) -> Res<Vec<Pt>> {
    match v {
        Value::Arr(a) => Ok(a.iter().map(pt).collect()),
        _ => Err(util::handed()),
    }
}

/// An OutlineCurves as the TypeScript hands it: {from, pieces: [{to, quad?, arc?}]}.
fn curves(v: &Value) -> Res<Option<Box<OutlineCurves>>> {
    if !truthy(v) {
        return Ok(None);
    }
    let Value::Arr(list) = v.get("pieces") else { return Err(util::handed()) };
    let pieces = list
        .iter()
        .map(|p| {
            let (quad, arc) = (p.get("quad"), p.get("arc"));
            let along = if truthy(quad) {
                Along::Quad(pt(quad))
            } else if truthy(arc) {
                Along::Arc(CircleArc { centre: pt(arc.get("centre")), r: n(arc.get("r")), a0: n(arc.get("a0")), sweep: n(arc.get("sweep")) })
            } else {
                Along::Line
            };
            (pt(p.get("to")), along)
        })
        .collect();
    Ok(Some(Box::new(OutlineCurves { from: pt(v.get("from")), pieces })))
}

fn hidden(v: &Value) -> Res<Option<Vec<f64>>> {
    match v {
        Value::Nums(a) => Ok(Some(a.clone())),
        Value::Arr(a) => Ok(Some(a.iter().map(n).collect())),
        Value::Undefined | Value::Null => Ok(None),
        _ => Err(util::handed()),
    }
}

fn geom(v: &Value) -> Res<Geom> {
    match v.get("kind") {
        Value::Str(k) if k == "path" => Ok(Geom::Path { pts: pts(v.get("pts"))?, closed: truthy(v.get("closed")), fills: truthy(v.get("fills")), curves: curves(v.get("curves"))?, hidden: hidden(v.get("hidden"))? }),
        Value::Str(k) if k == "arc" => Ok(Geom::Arc {
            c: pt(v.get("c")),
            rx: n(v.get("rx")),
            ry: n(v.get("ry")),
            a0: n(v.get("a0")),
            sweep: n(v.get("sweep")),
            closed: truthy(v.get("closed")),
        }),
        Value::Str(k) if k == "text" => {
            let lines = match v.get("lines") {
                Value::Arr(a) => a
                    .iter()
                    .map(|l| match l.get("text") {
                        Value::Str(t) => Ok((n(l.get("x")), n(l.get("y")), t.clone())),
                        _ => Err(util::handed()),
                    })
                    .collect::<Res<Vec<_>>>()?,
                _ => return Err(util::handed()),
            };
            Ok(Geom::Text {
                lines,
                size: n(v.get("size")),
                angle: n(v.get("angle")),
                h_align: n(v.get("hAlign")),
                font_index: opt_n(v.get("fontIndex")),
                bold: truthy(v.get("bold")),
                italic: truthy(v.get("italic")),
                underline: truthy(v.get("underline")),
            })
        }
        Value::Str(k) if k == "image" => match v.get("bytes") {
            Value::Bytes(b) => Ok(Geom::Image { b: bbox(v.get("box")), bytes: b.clone(), r: key(n(v.get("ref"))) }),
            _ => Err(util::handed()),
        },
        _ => Err(util::handed()),
    }
}

pub(crate) fn attrs(v: &Value) -> Option<Attrs> {
    match v {
        Value::Undefined | Value::Null => None,
        _ => Some(Attrs {
            pen_fore: n(v.get("penFore")),
            fill_fore: n(v.get("fillFore")),
            fill_back: n(v.get("fillBack")),
            fill_pattern: n(v.get("fillPattern")),
            line_style: n(v.get("lineStyle")),
            line_weight: n(v.get("lineWeight")),
            pen_opacity: opt_n(v.get("penOpacity")),
            fill_opacity: opt_n(v.get("fillOpacity")),
        }),
    }
}

fn marker(v: &Value) -> Res<Marker> {
    match v.get("kind") {
        Value::Str(k) if k == "polygon" => Ok(Marker::Polygon(pts(v.get("points"))?)),
        Value::Str(k) if k == "circle" => Ok(Marker::Circle { center: pt(v.get("center")), r: n(v.get("r")) }),
        Value::Str(k) if k == "segment" => Ok(Marker::Segment { a: pt(v.get("a")), b: pt(v.get("b")) }),
        _ => Err(util::handed()),
    }
}

/// Whether a value is an object (or a Map): the only shapes rodeo-vwx's `from_value` readers take (they panic on
/// anything else, so a wrong shape is handed to the TypeScript before they are called).
fn is_obj(v: &Value) -> bool {
    matches!(v, Value::Obj(_) | Value::Map(_))
}

/// A hatch: an object whose `lines` is undefined or a list of line objects, each with its base, period and offset.
fn hatch_ok(h: &Value) -> bool {
    is_obj(h)
        && match h.get("lines") {
            Value::Undefined => true,
            Value::Arr(ls) => ls.iter().all(|l| is_obj(l) && ["base", "period", "offset"].iter().all(|k| is_obj(l.get(k)))),
            _ => false,
        }
}

/// A fill mapping: an object whose origin, u and v are objects.
fn fill_mapping_ok(m: &Value) -> bool {
    is_obj(m) && ["origin", "u", "v"].iter().all(|k| is_obj(m.get(k)))
}

fn item(v: &Value) -> Res<Item> {
    let shadow = match v.get("shadow") {
        Value::Undefined | Value::Null => None,
        s if is_obj(s) => Some(DropShadowRef { r: key(n(s.get("ref"))), s: DropShadow::from_value(s) }),
        _ => return Err(util::handed()),
    };
    let clip = match v.get("clip") {
        Value::Undefined | Value::Null => None,
        c => Some(Clip {
            b: bbox(c),
            outline: match c.get("outline") {
                Value::Undefined | Value::Null => None,
                o => Some(pts(o)?),
            },
        }),
    };
    let style = match v.get("style") {
        Value::Undefined | Value::Null => None,
        s => Some(Style { pen: opt_s(s.get("pen")), fill_fore: opt_s(s.get("fillFore")), fill_back: opt_s(s.get("fillBack")) }),
    };
    let markers = match v.get("markers") {
        Value::Arr(a) => Some(a.iter().map(marker).collect::<Res<Vec<_>>>()?),
        Value::Undefined | Value::Null => None,
        _ => return Err(util::handed()),
    };
    let holes = match v.get("holes") {
        Value::Arr(a) => Some(a.iter().map(geom).collect::<Res<Vec<_>>>()?),
        Value::Undefined | Value::Null => None,
        _ => return Err(util::handed()),
    };
    let text_fill = match v.get("textFill") {
        Value::Undefined | Value::Null => None,
        t => Some(pts(t)?),
    };
    let fill_map = match v.get("fillMap") {
        Value::Undefined | Value::Null => None,
        m if fill_mapping_ok(m) => Some(FillMapping::from_value(m)),
        _ => return Err(util::handed()),
    };
    let scales = match v.get("scales") {
        Value::Undefined | Value::Null => None,
        s => Some((n(s.get("page")), n(s.get("pattern")))),
    };
    Ok(Item {
        geom: geom(v.get("geom"))?,
        attrs: attrs(v.get("attrs")),
        grayed: truthy(v.get("grayed")),
        layer: match v.get("layer") {
            Value::Str(s) => s.clone(),
            _ => return Err(util::handed()),
        },
        clip,
        style: style.map(Box::new),
        markers: markers.map(Box::new),
        shadow: shadow.map(Box::new),
        hole: truthy(v.get("hole")),
        holes,
        text_fill,
        fill_map: fill_map.map(Box::new),
        scales,
    })
}

fn items_of(v: &Value) -> Res<Vec<Item>> {
    match v {
        Value::Arr(a) => a.iter().map(item).collect(),
        _ => Err(util::handed()),
    }
}

fn pair_of(v: &Value) -> Option<(f64, f64)> {
    match v {
        Value::Undefined | Value::Null => None,
        p => Some((n(p.get("width")), n(p.get("height")))),
    }
}

fn spec(v: &Value) -> Res<PageSpec> {
    match v.get("kind") {
        Value::Str(k) if k == "layer" => {
            let layer = v.get("layer");
            let box_ = match v.get("box") {
                Value::Undefined | Value::Null => None,
                b => Some(bbox(b)),
            };
            Ok(PageSpec::Layer {
                kind_design: matches!(layer.get("kind"), Value::Str(s) if s == "design"),
                kind_sheet: matches!(layer.get("kind"), Value::Str(s) if s == "sheet"),
                scale: n(layer.get("scale")),
                page: pair_of(layer.get("page")),
                items: items_of(v.get("items"))?,
                box_,
            })
        }
        Value::Str(k) if k == "view" => Ok(PageSpec::View { box_: bbox(v.get("box")), scale: n(v.get("scale")), items: items_of(v.get("items"))? }),
        _ => Err(util::handed()),
    }
}

fn data_of(v: &Value) -> Res<Data> {
    let pairs = |x: &Value| -> Res<Vec<(f64, Value)>> {
        match x {
            Value::Arr(a) => a
                .iter()
                .map(|p| match p {
                    Value::Arr(kv) if kv.len() == 2 => Ok((n(&kv[0]), kv[1].clone())),
                    // a pair of two numbers is a plain number[], which crosses packed (Nums)
                    Value::Nums(kv) if kv.len() == 2 => Ok((kv[0], Value::Num(kv[1]))),
                    _ => Err(util::handed()),
                })
                .collect(),
            _ => Err(util::handed()),
        }
    };
    let colors = match v.get("colors") {
        Value::Map(kv) => kv
            .iter()
            .map(|(k, c)| match (k, c) {
                (Value::Num(i), Value::Str(s)) => Ok((*i, s.clone())),
                _ => Err(util::handed()),
            })
            .collect::<Res<Vec<_>>>()?,
        _ => return Err(util::handed()),
    };
    let fonts = match v.get("fonts") {
        Value::Arr(a) => a.iter().map(|f| match f {
            Value::Str(s) => Ok(s.clone()),
            _ => Err(util::handed()),
        }).collect::<Res<Vec<_>>>()?,
        _ => return Err(util::handed()),
    };
    let line_types = match v.get("lineTypes") {
        Value::Arr(a) => a
            .iter()
            .map(|t| Ok((n(t.get("style")), t.get("dashes").nums().ok_or_else(|| util::handed())?)))
            .collect::<Res<Vec<_>>>()?,
        _ => return Err(util::handed()),
    };
    let hatch_grounds = pairs(v.get("hatchGrounds"))?.into_iter().map(|(i, g)| (i, n(&g))).collect();
    let pictures = match v.get("pictures") {
        Value::Undefined => Vec::new(),
        _ => pairs(v.get("pictures"))?
            .into_iter()
            .map(|(i, c)| match c {
                Value::Str(s) => Ok((i, Some(s))),
                Value::Null => Ok((i, None)),
                _ => Err(util::handed()),
            })
            .collect::<Res<Vec<_>>>()?,
    };
    let hatches = pairs(v.get("hatches"))?;
    if !hatches.iter().all(|(_, h)| hatch_ok(h)) {
        return Err(util::handed());
    }
    let gradients = pairs(v.get("gradients"))?
        .into_iter()
        .map(|(i, stops)| {
            let list = match &stops {
                Value::Arr(a) => a
                    .iter()
                    .map(|s| match s.get("color") {
                        Value::Str(c) => Ok(Stop { at: n(s.get("at")), color: c.clone(), midpoint: n(s.get("midpoint")) }),
                        _ => Err(util::handed()),
                    })
                    .collect::<Res<Vec<_>>>()?,
                _ => return Err(util::handed()),
            };
            Ok((i, list))
        })
        .collect::<Res<Vec<_>>>()?;
    let groups = match v.get("groups") {
        Value::Arr(a) => a
            .iter()
            .map(|g| match (g.get("id"), g.get("key"), g.get("name")) {
                (Value::Str(id), Value::Str(key), Value::Str(name)) => Ok(Group { id: id.clone(), key: key.clone(), name: name.clone(), order: n(g.get("order")) }),
                _ => Err(util::handed()),
            })
            .collect::<Res<Vec<_>>>()?,
        _ => return Err(util::handed()),
    };
    Ok(Data { colors, fonts, line_types, hatch_grounds, pictures, hatches, gradients, groups })
}

/// The input of operation 210: { data, specs, paper, options: { shadows, shadingsOk, optionalContent }, han }.
pub fn parse_input(v: &Value) -> Res<Input> {
    let specs = match v.get("specs") {
        Value::Arr(a) => a.iter().map(spec).collect::<Res<Vec<_>>>()?,
        _ => return Err(util::handed()),
    };
    let options = v.get("options");
    Ok(Input {
        data: data_of(v.get("data"))?,
        specs,
        paper: pair_of(v.get("paper")),
        shadows: truthy(options.get("shadows")),
        shadings_ok: truthy(options.get("shadingsOk")),
        optional_content: truthy(options.get("optionalContent")),
        han_cn: matches!(v.get("han"), Value::Str(s) if s == "CN"),
    })
}

/// Operations 210 to 219: drawPagesTs and the drawing's pieces (see write.rs). 210 takes the input above.
pub fn call(op: u32, input: &Value) -> Res<Value> {
    match op {
        210 => {
            let parsed = parse_input(input)?;
            Ok(drawn_value(&draw_pages(&parsed)?))
        }
        // probes for the timings: the input's reading alone (213), and the drawing without giving its pages back (214)
        213 => parse_input(input).map(|_| Value::Num(0.0)),
        214 => {
            let parsed = parse_input(input)?;
            draw_pages(&parsed)?;
            Ok(Value::Num(0.0))
        }
        211 => Ok(Value::Str(num(input.at(0).as_f64().ok_or_else(|| util::handed())?))),
        212 => match input {
            Value::Str(s) => Ok(Value::Str(rgb_operands(s))),
            _ => Err(util::handed()),
        },
        _ => Err(format!("no operation {op}")),
    }
}
