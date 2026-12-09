//! emfPlus.ts's objects in Rust: the object records (brushes, pens, paths, fonts, string formats, images, regions), the
//! figures of a path, custom line caps, region trees, cardinal curves and ellipses. Reads are checked the way a DataView's
//! are: one past the end of the bytes hands the file to the TypeScript, which throws the same RangeError.

use crate::types::{Col, P};
use rodeo_format::{js, wasm};
use std::rc::Rc;

pub type R<T> = Result<T, String>;

/// The hand-off for a read a DataView would throw on (the TypeScript then throws the same RangeError).
pub fn outside() -> String {
    wasm::to_typescript("EMF+ records")
}

pub fn u32_at(b: &[u8], o: f64) -> R<u32> {
    js::dataview_u32(b, o).map_err(|_| outside())
}

pub fn i32_at(b: &[u8], o: f64) -> R<i32> {
    js::dataview_u32(b, o).map(|v| v as i32).map_err(|_| outside())
}

pub fn u16_at(b: &[u8], o: f64) -> R<u16> {
    js::dataview_u16(b, o).map_err(|_| outside())
}

pub fn i16_at(b: &[u8], o: f64) -> R<i16> {
    js::dataview_u16(b, o).map(|v| v as i16).map_err(|_| outside())
}

pub fn f32_at(b: &[u8], o: f64) -> R<f64> {
    js::dataview_u32(b, o).map(|v| f32::from_bits(v) as f64).map_err(|_| outside())
}

/// `new Uint8Array(buffer)`-style little-endian word at `at`, undefined bytes reading as 0 (u32le in emfPlus.ts).
pub fn u32le(b: &[u8], at: usize) -> u32 {
    let g = |i: usize| b.get(i).copied().unwrap_or(0) as u32;
    g(at) | (g(at + 1) << 8) | (g(at + 2) << 16) | (g(at + 3) << 24)
}

/// A figure: its points, and whether it closes (PlusPlayer's Figure).
#[derive(Clone, Debug)]
pub struct Figure {
    pub points: Vec<P>,
    pub closed: bool,
}

/// A pen object: its colour (None for no line), width and unit, its dash list in widths, its caps and its joins.
#[derive(Clone, Debug)]
pub struct PenSpec {
    pub colour: Option<Col>,
    pub width: f64,
    pub unit: u32,
    pub dashes: Vec<f64>,
    pub cap: f64,
    pub join: f64,
    pub start_cap: Option<Rc<CapSpec>>,
    pub end_cap: Option<Rc<CapSpec>>,
}

/// A font object: its em in its own unit, its unit, its face (UTF-16 units) and its style.
#[derive(Clone, Debug)]
pub struct FontSpec {
    pub em_size: f64,
    pub unit: u32,
    pub face: Vec<u16>,
    pub bold: bool,
    pub italic: bool,
}

/// A string format's alignment: 0 near, 1 centre, 2 far.
#[derive(Clone, Copy, Debug)]
pub struct FormatSpec {
    pub h: u32,
    pub v: u32,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum ImageKind {
    Encoded,
    Raw,
    Metafile,
}

/// An image object (ImageSpec): its kind, size, stride, pixel format, metafile type (0 for a bitmap), MIME type and bytes.
#[derive(Clone, Debug)]
pub struct ImageSpec {
    pub kind: ImageKind,
    pub width: f64,
    pub height: f64,
    pub stride: f64,
    pub format: u32,
    pub metafile_type: u32,
    pub mime: Option<&'static str>,
    pub bytes: Vec<u8>,
}

/// A custom line cap's shape: its fill and outline figures (None when absent) and the scale the pen width multiplies them by.
#[derive(Clone, Debug)]
pub struct CapSpec {
    pub fill: Option<Vec<Figure>>,
    pub line: Option<Vec<Figure>>,
    pub scale: f64,
}

/// A region as a tree: an operator (1 and, 2 or, 3 xor, 4 exclude, 5 complement) on two children, a rectangle, a path,
/// the empty region, or the whole plane.
#[derive(Clone, Debug)]
pub enum RegionNode {
    Op { op: u32, left: Box<RegionNode>, right: Box<RegionNode> },
    Rect { x: f64, y: f64, w: f64, h: f64 },
    Path(Rc<Vec<Figure>>),
    Empty,
    Infinite,
}

/// A gradient brush: a path gradient runs from its centre out to its boundary, a linear one across its rectangle.
#[derive(Clone, Debug)]
pub enum Gradient {
    Path { centre: P, inner: Col, outer: Col, boundary: Rc<Vec<Figure>>, wrap: f64 },
    Linear { from: P, to: P, a: Col, b: Col },
}

/// A brush object as a fill takes it: its colour (the mean of a gradient's colours, or None) and the gradient, if any.
#[derive(Clone, Debug)]
pub struct PBrush {
    pub color: Option<Col>,
    pub grad: Option<Gradient>,
}

/// An object in the table, by its id (the low byte of its record's flags).
#[derive(Clone, Debug)]
pub enum Obj {
    Brush(PBrush),
    Region(Rc<RegionNode>),
    Pen(Rc<PenSpec>),
    Path(Rc<Vec<Figure>>),
    Font(Rc<FontSpec>),
    Format(FormatSpec),
    Image(Rc<ImageSpec>),
    Other,
}

/// The mean colour of a list of colours (their channels averaged, in order).
pub fn mix_of(cs: &[Col]) -> Col {
    let n = cs.len() as f64;
    Col { r: cs.iter().fold(0.0, |s, c| s + c.r) / n, g: cs.iter().fold(0.0, |s, c| s + c.g) / n, b: cs.iter().fold(0.0, |s, c| s + c.b) / n }
}

/// The colour a fraction t of the way from `a` (at 0) to `b` (at 1).
pub fn lerp_colour(a: Col, b: Col, t: f64) -> Col {
    Col { r: a.r + (b.r - a.r) * t, g: a.g + (b.g - a.g) * t, b: a.b + (b.b - a.b) * t }
}

/// An ARGB colour: None when its alpha is 0.
pub fn argb(v: u32) -> Option<Col> {
    if v >> 24 == 0 {
        return None;
    }
    Some(Col { r: ((v >> 16) & 0xff) as f64 / 255.0, g: ((v >> 8) & 0xff) as f64 / 255.0, b: (v & 0xff) as f64 / 255.0 })
}

/// The points of an EMF+ list at `o`: floats, or 16-bit integers when `compressed`. Points past the bytes are left out.
pub fn points_at(b: &[u8], o: f64, n: f64, compressed: bool) -> Vec<P> {
    let each = if compressed { 4.0 } else { 8.0 };
    let len = b.len() as f64;
    let mut out = Vec::new();
    let mut k = 0.0;
    while k < n && o + (k + 1.0) * each <= len {
        let q = o + k * each;
        let at = |x: f64| x as usize;
        let p = if compressed {
            P { x: i16::from_le_bytes([b[at(q)], b[at(q) + 1]]) as f64, y: i16::from_le_bytes([b[at(q + 2.0)], b[at(q + 2.0) + 1]]) as f64 }
        } else {
            P { x: f32::from_bits(u32::from_le_bytes([b[at(q)], b[at(q) + 1], b[at(q) + 2], b[at(q) + 3]])) as f64, y: f32::from_bits(u32::from_le_bytes([b[at(q + 4.0)], b[at(q + 4.0) + 1], b[at(q + 4.0) + 2], b[at(q + 4.0) + 3]])) as f64 }
        };
        out.push(p);
        k += 1.0;
    }
    out
}

/// The figures of an EMF+ path object at `o` (version, point count, point flags, the points, then one type a point), read
/// within `end`.
pub fn path_figures(b: &[u8], o: f64, end: f64) -> R<Vec<Figure>> {
    if o + 12.0 > end {
        return Ok(Vec::new());
    }
    let pflags = u32_at(b, o + 8.0)?;
    let compressed = pflags & 0x4000 != 0;
    let each = if compressed { 4.0 } else { 8.0 };
    let n = js::min(u32_at(b, o + 4.0)? as f64, ((end - o - 12.0) / (each + 1.0)).floor().max(0.0));
    let pts = points_at(b, o + 12.0, n, compressed);
    let base = (o + 12.0 + n * each) as usize;
    let types_start = base.min(b.len());
    let types_end = (base + n as usize).min(b.len());
    let types = &b[types_start..types_end.max(types_start)];
    Ok(figures_of(&pts, types))
}

/// The figures of a path object's points: a start (type 0) opens one, a line (1) runs on, a Bézier (3) takes its two controls
/// and end, and the close flag (0x80) ends one.
pub fn figures_of(pts: &[P], types: &[u8]) -> Vec<Figure> {
    let mut out: Vec<Figure> = Vec::new();
    let mut cur: Vec<P> = Vec::new();
    let mut closed = false;
    fn flush(out: &mut Vec<Figure>, cur: &mut Vec<P>, closed: &mut bool) {
        if cur.len() > 1 {
            out.push(Figure { points: std::mem::take(cur), closed: *closed });
        } else {
            cur.clear();
        }
        *closed = false;
    }
    let mut k = 0usize;
    while k < pts.len() {
        let t = types.get(k).copied().unwrap_or(0);
        let kind = t & 0x7;
        if kind == 0 {
            flush(&mut out, &mut cur, &mut closed);
            cur = vec![pts[k]];
        } else if kind == 1 {
            if cur.is_empty() {
                cur = vec![pts[k]];
            } else {
                cur.push(pts[k]);
            }
        } else if kind == 3 && k + 2 < pts.len() {
            if cur.is_empty() {
                cur = vec![pts[k]];
            }
            let p0 = cur[cur.len() - 1];
            let (c1, c2, e) = (pts[k], pts[k + 1], pts[k + 2]);
            for s in 1..=12 {
                let tt = s as f64 / 12.0;
                let u = 1.0 - tt;
                cur.push(P {
                    x: u * u * u * p0.x + 3.0 * u * u * tt * c1.x + 3.0 * u * tt * tt * c2.x + tt * tt * tt * e.x,
                    y: u * u * u * p0.y + 3.0 * u * u * tt * c1.y + 3.0 * u * tt * tt * c2.y + tt * tt * tt * e.y,
                });
            }
            k += 2;
        }
        if t & 0x80 != 0 {
            closed = true;
            flush(&mut out, &mut cur, &mut closed);
        }
        k += 1;
    }
    flush(&mut out, &mut cur, &mut closed);
    out
}

/// A custom line cap object at `o` (a version, a type, then its data), read within `end` (parseCap).
pub fn parse_cap(b: &[u8], o: f64, end: f64) -> R<Option<CapSpec>> {
    if o + 8.0 > end {
        return Ok(None);
    }
    let ty = i32_at(b, o + 4.0)?;
    if ty == 0 {
        // CustomLineCapData: flags (at 8), base cap, base inset, stroke start and end caps, join, miter limit, width scale (36)
        if o + 56.0 > end {
            return Ok(None);
        }
        let flags = u32_at(b, o + 8.0)?;
        let scale = f32_at(b, o + 36.0)?;
        let mut p = o + 56.0;
        let mut fill = None;
        let mut line = None;
        if flags & 0x1 != 0 {
            if p + 4.0 > end {
                return Ok(None);
            }
            let len = u32_at(b, p)? as f64;
            fill = Some(path_figures(b, p + 4.0, js::min(end, p + 4.0 + len))?);
            p += 4.0 + len;
        }
        if flags & 0x2 != 0 {
            if p + 4.0 > end {
                return Ok(None);
            }
            let len = u32_at(b, p)? as f64;
            line = Some(path_figures(b, p + 4.0, js::min(end, p + 4.0 + len))?);
        }
        return Ok(Some(CapSpec { fill, line, scale }));
    }
    if ty == 1 && o + 60.0 <= end {
        // CustomLineCapArrowData: width (at 8), height (12), middle inset (16), fill state (20), then the rest
        let w = f32_at(b, o + 8.0)?;
        let h = f32_at(b, o + 12.0)?;
        // its tip on the line's end and its base back along the line (y outward, as a custom cap's path is drawn)
        let tri = vec![P { x: 0.0, y: 0.0 }, P { x: w / 2.0, y: -h }, P { x: -w / 2.0, y: -h }];
        let figs = vec![Figure { points: tri, closed: true }];
        let fill = if u32_at(b, o + 20.0)? != 0 { Some(figs.clone()) } else { None };
        return Ok(Some(CapSpec { fill, line: Some(figs), scale: 1.0 }));
    }
    Ok(None)
}

/// The shapes of a custom line cap at an open end (capAt): `at` is the line's end and `next` the point before it on the line.
/// The cap's y axis points out from the line's end, and its x axis across it, both scaled by the width times the cap's scale.
pub fn cap_at(cap: &CapSpec, width: f64, at: P, next: P, fills: &mut Vec<Vec<P>>, lines: &mut Vec<(Vec<P>, bool)>) {
    let dx = next.x - at.x;
    let dy = next.y - at.y;
    let len = js::hypot2(dx, dy);
    if len == 0.0 || len.is_nan() {
        return;
    }
    // y runs out of the line, from `next` through `at`
    let yx = -dx / len;
    let yy = -dy / len;
    let xx = -yy;
    let xy = yx;
    let k = width * cap.scale;
    let map = |q: P| P { x: at.x + k * (q.x * xx + q.y * yx), y: at.y + k * (q.x * xy + q.y * yy) };
    for f in cap.fill.iter().flatten() {
        fills.push(f.points.iter().map(|&q| map(q)).collect());
    }
    for f in cap.line.iter().flatten() {
        lines.push((f.points.iter().map(|&q| map(q)).collect(), f.closed));
    }
}

/// A region node at `o` and the node after it (parseRegionNode). None for a type it does not know, or a node that runs past `end`.
pub fn parse_region_node(b: &[u8], o: f64, end: f64, depth: u32) -> R<Option<(RegionNode, f64)>> {
    if depth > 32 || o + 4.0 > end {
        return Ok(None);
    }
    let ty = u32_at(b, o)?;
    if (1..=5).contains(&ty) {
        let left = match parse_region_node(b, o + 4.0, end, depth + 1)? {
            Some(l) => l,
            None => return Ok(None),
        };
        let right = match parse_region_node(b, left.1, end, depth + 1)? {
            Some(r) => r,
            None => return Ok(None),
        };
        return Ok(Some((RegionNode::Op { op: ty, left: Box::new(left.0), right: Box::new(right.0) }, right.1)));
    }
    if ty == 0x1000_0000 {
        if o + 20.0 > end {
            return Ok(None);
        }
        let node = RegionNode::Rect { x: f32_at(b, o + 4.0)?, y: f32_at(b, o + 8.0)?, w: f32_at(b, o + 12.0)?, h: f32_at(b, o + 16.0)? };
        return Ok(Some((node, o + 20.0)));
    }
    if ty == 0x1000_0001 {
        if o + 8.0 > end {
            return Ok(None);
        }
        let len = i32_at(b, o + 4.0)? as f64;
        if len < 0.0 || o + 8.0 + len > end {
            return Ok(None);
        }
        let figs = path_figures(b, o + 8.0, o + 8.0 + len)?;
        return Ok(Some((RegionNode::Path(Rc::new(figs)), o + 8.0 + len)));
    }
    if ty == 0x1000_0002 {
        return Ok(Some((RegionNode::Empty, o + 4.0)));
    }
    if ty == 0x1000_0003 {
        return Ok(Some((RegionNode::Infinite, o + 4.0)));
    }
    Ok(None)
}

/// The cardinal spline through `pts` as GDI+ draws it, flattened: for each segment from point i to i + 1 the Bézier controls
/// sit a third of the tangent along, and a tangent is `tension` times the step from the point before to the one after.
/// An open curve meets its ends with the end point repeated; a closed one wraps round. Draws `segments` segments from `from`.
pub fn cardinal(pts: &[P], tension: f64, closed: bool, from: usize, segments: usize) -> Vec<P> {
    let n = pts.len() as isize;
    let at = |i: isize| -> P {
        if closed {
            pts[(((i % n) + n) % n) as usize]
        } else {
            pts[i.clamp(0, n - 1) as usize]
        }
    };
    let tangent = |i: isize| -> P {
        let a = at(i + 1);
        let b = at(i - 1);
        P { x: (tension * (a.x - b.x)) / 3.0, y: (tension * (a.y - b.y)) / 3.0 }
    };
    let mut out = vec![at(from as isize)];
    for s in 0..segments {
        let i = (from + s) as isize;
        let p0 = at(i);
        let p1 = at(i + 1);
        let a = tangent(i);
        let b = tangent(i + 1);
        let c1 = P { x: p0.x + a.x, y: p0.y + a.y };
        let c2 = P { x: p1.x - b.x, y: p1.y - b.y };
        for k in 1..=12 {
            let t = k as f64 / 12.0;
            let u = 1.0 - t;
            out.push(P {
                x: u * u * u * p0.x + 3.0 * u * u * t * c1.x + 3.0 * u * t * t * c2.x + t * t * t * p1.x,
                y: u * u * u * p0.y + 3.0 * u * u * t * c1.y + 3.0 * u * t * t * c2.y + t * t * t * p1.y,
            });
        }
    }
    out
}

/// A closed ellipse of 64 straight pieces, centred at (cx, cy).
pub fn ellipse(cx: f64, cy: f64, rx: f64, ry: f64) -> Vec<P> {
    (0..64)
        .map(|k| {
            let k = k as f64;
            P { x: cx + rx * js::cos((k * 2.0 * std::f64::consts::PI) / 64.0), y: cy + ry * js::sin((k * 2.0 * std::f64::consts::PI) / 64.0) }
        })
        .collect()
}

