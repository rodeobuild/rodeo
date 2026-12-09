//! read.ts's multiline and tolerance readers in Rust, step for step: mlineShapes (the parts of an MLINE and its style's
//! fill, joints and caps), mlinePartStyle, mlineColourStyle and mlineLineType (how each part draws), capArcPoints,
//! toleranceShapes (a TOLERANCE's box and text), tracePoints and bulgeTo (a polyline's points with its bulge arcs).
//!
//! The functions that draw take a `Drawing`: the walk read.ts's Walk is (its pushes, its block inserts, its text and the
//! line types it looks up). A caller implements it for its own walk; leader.rs's ProbeWalk is the probes'.

use crate::entry::{num_of, point_of, raw_of};
use crate::geom::{apply_pt, same, Affine, Pt, Vertex, DEG, STEP_DEG};
use crate::objects::{MlineColour, MlineStyle};
use crate::read::{parse_num, Entry};
use crate::tables::{aci_color, LineType};
use crate::text::{self, Colour};
use crate::xclip::DxfShape;
use rodeo_format::js;

/// The sampled steps per half-circle of a cap or an inner arc (read.ts's CAP_STEPS).
pub const CAP_STEPS: usize = 12;

/// A style an entity draws with, as the multiline and leader readers need it: its colour (Colour) and its line type.
pub trait EntityStyle: Colour {
    /// the line type the style gives (None when continuous)
    fn line_type(&self) -> Option<LineType>;
    /// the style with this line type, its other settings as they are
    fn with_line_type(&self, line_type: Option<LineType>) -> Self;
}

/// The walk a reader draws into: read.ts's Walk, as the functions here use it.
pub trait Drawing {
    type Style: EntityStyle;
    /// read.ts's Place: where the entities being read sit (only its byBlock style is read here)
    type Place;
    /// the byBlock style of a place (place.byBlock)
    fn by_block(place: &Self::Place) -> Self::Style;
    /// read.ts's push: a drawn entity of this type, or a skip when there is no shape
    fn push(&mut self, kind: &str, layer: &str, shape: Option<DxfShape>, style: &Self::Style);
    /// whether the drawing has a block by this upper-case name (w.blocks.has)
    fn has_block(&self, name: &str) -> bool;
    /// read.ts's lineTypeOf: the line type a name gives at this scale, None when it has none
    fn line_type_of(&self, name: &str, scale: f64) -> Option<LineType>;
    /// read.ts's addText for an MTEXT (or a TEXT) with no attribute
    fn add_text(&mut self, m: &Affine, e: &Entry, layer: &str, style: &Self::Style) -> Result<(), String>;
    /// read.ts's insert of one block (no attribute values)
    fn insert(&mut self, place: &Self::Place, m: &Affine, e: &Entry, layer: &str, style: &Self::Style) -> Result<(), String>;
}

/// The text module's affine (the same six numbers as read.ts's Affine).
pub fn text_affine(m: &Affine) -> text::Affine {
    text::Affine { a: m.a, b: m.b, c: m.c, d: m.d, e: m.e, f: m.f }
}

/// read.ts's MLINE_FILL and MLINE_OWN, and the element index: which part of a multiline a shape is.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Part {
    /// the fill (MLINE_FILL)
    Fill,
    /// a cap, a joint or an inner arc, drawn as the entity is (MLINE_OWN)
    Own,
    /// the element with this index in its style
    Element(usize),
}

/// One drawn part of a multiline (read.ts's MlinePart).
#[derive(Clone, Debug)]
pub struct MlinePart {
    pub shape: DxfShape,
    pub element: Part,
}

/// read.ts's polylineShape of the walk's affine.
fn polyline(m: &Affine, pts: &[Pt], closed: bool) -> Option<DxfShape> {
    text::polyline_shape(&text_affine(m), pts, closed)
}

/// read.ts's mlineShapes: the parts of a multiline. Each element is a line through its points at the vertices, and with
/// its style the fill, the joints and the caps. See read.ts for the full description.
pub fn mline_shapes(m: &Affine, e: &Entry, style: Option<&MlineStyle>) -> Vec<MlinePart> {
    struct MVertex {
        p: Pt,
        dir: Pt,
        miter: Pt,
        elements: Vec<Vec<f64>>,
    }
    let mut verts: Vec<MVertex> = Vec::new();
    let mut params_open = false;
    let mut left = 0.0_f64;
    for p in &e.pairs {
        let v = parse_num(&p.value);
        if p.code == 11.0 {
            verts.push(MVertex { p: Pt { x: v, y: 0.0 }, dir: Pt { x: 0.0, y: 0.0 }, miter: Pt { x: 0.0, y: 0.0 }, elements: Vec::new() });
            params_open = false;
            continue;
        }
        let Some(last) = verts.last_mut() else { continue };
        if p.code == 21.0 {
            last.p.y = v;
        } else if p.code == 12.0 {
            last.dir.x = v;
        } else if p.code == 22.0 {
            last.dir.y = v;
        } else if p.code == 13.0 {
            last.miter.x = v;
        } else if p.code == 23.0 {
            last.miter.y = v;
        } else if p.code == 74.0 {
            last.elements.push(Vec::new());
            params_open = true;
            left = js::max(0.0, js::round(v));
        } else if p.code == 75.0 {
            // fill parameters (42) are not drawn
            params_open = false;
            left = 0.0;
        } else if p.code == 41.0 && params_open && left > 0.0 {
            if let Some(el) = last.elements.last_mut() {
                el.push(v);
            }
            left -= 1.0;
        }
    }
    if verts.len() < 2 {
        return Vec::new();
    }
    let closed = (js::to_int32(num_of(e, 71.0, 0.0)) & 2) != 0;
    let count = verts.iter().map(|v| v.elements.len()).max().unwrap_or(0);
    // element j's point at vertex i: its offset along the miter and its start along the segment
    let at = |j: usize, i: usize| -> Pt {
        let vt = &verts[i];
        let el = vt.elements.get(j);
        let mo = el.and_then(|x| x.first()).copied().unwrap_or(0.0);
        let so = el.and_then(|x| x.get(1)).copied().unwrap_or(0.0);
        Pt { x: vt.p.x + vt.miter.x * mo + vt.dir.x * so, y: vt.p.y + vt.miter.y * mo + vt.dir.y * so }
    };
    let mut parts: Vec<MlinePart> = Vec::new();
    for j in 0..count {
        let pts: Vec<Pt> = (0..verts.len()).map(|i| at(j, i)).collect();
        if let Some(shape) = polyline(m, &pts, closed) {
            parts.push(MlinePart { shape, element: Part::Element(j) });
        }
    }
    let Some(style) = style else { return parts };
    if count < 2 {
        return parts;
    }
    // the elements from the outermost inwards by offset (read at the first vertex, where the offset is the same all along)
    let offsets: Vec<f64> = (0..count).map(|j| verts[0].elements.get(j).and_then(|x| x.first()).copied().unwrap_or(0.0)).collect();
    let mut order: Vec<usize> = (0..count).collect();
    js::sort_by(&mut order, |a, b| cmp_offset(offsets[*a], offsets[*b]));
    let lo = order[0];
    let hi = order[count - 1];
    let last = verts.len() - 1;
    let add = |parts: &mut Vec<MlinePart>, pts: &[Pt]| {
        if let Some(shape) = polyline(m, pts, false) {
            parts.push(MlinePart { shape, element: Part::Own });
        }
    };
    if style.fill {
        let loop_of = |j: usize| -> Vec<Pt> { (0..verts.len()).map(|i| at(j, i)).collect() };
        let rings: Vec<Vec<Pt>> = if closed {
            vec![loop_of(lo), loop_of(hi)]
        } else {
            let mut ring = loop_of(lo);
            let mut back = loop_of(hi);
            back.reverse();
            ring.extend(back);
            vec![ring]
        };
        let rings: Vec<Vec<Pt>> = rings.iter().map(|ring| ring.iter().map(|p| apply_pt(m, *p)).collect()).collect();
        parts.push(MlinePart { shape: DxfShape::Fill { rings }, element: Part::Fill });
    }
    if style.miters {
        // a joint is where two segments meet: every vertex of a closed multiline, the ones inside an open one
        for i in 0..verts.len() {
            if closed || (i > 0 && i < last) {
                add(&mut parts, &[at(lo, i), at(hi, i)]);
            }
        }
    }
    if !closed {
        // a cap at each end: the square line across the outermost elements, the round half-circle outside them, and the
        // inner arcs, nested, each joining a pair of inner elements from the outside in (none with fewer than four)
        let cap = |parts: &mut Vec<MlinePart>, i: usize, outward: Pt, square: bool, inner: bool, round: bool| {
            if square {
                add(parts, &[at(lo, i), at(hi, i)]);
            }
            if round {
                add(parts, &cap_arc_points(at(lo, i), at(hi, i), outward));
            }
            if inner {
                let mut k = 1;
                // read.ts: for (k = 1; k < count - 1 - k; k++)
                while 2 * k + 1 < count {
                    add(parts, &cap_arc_points(at(order[k], i), at(order[count - 1 - k], i), outward));
                    k += 1;
                }
            }
        };
        let d0 = verts[0].dir;
        let dn = verts[last].dir;
        cap(&mut parts, 0, Pt { x: -d0.x, y: -d0.y }, style.start_square, style.start_inner, style.start_round);
        cap(&mut parts, last, dn, style.end_square, style.end_inner, style.end_round);
    }
    parts
}

/// The order of two offsets, NaN last (read.ts's comparator: a NaN offset is a file's corrupt value, placed after the rest).
fn cmp_offset(x: f64, y: f64) -> f64 {
    if x.is_nan() {
        if y.is_nan() {
            0.0
        } else {
            1.0
        }
    } else if y.is_nan() {
        -1.0
    } else if x < y {
        -1.0
    } else if x > y {
        1.0
    } else {
        0.0
    }
}

/// read.ts's mlinePartStyle: how one part of a multiline draws. The fill takes its fill colour and no line type, an
/// element its own colour and line type, and a cap, joint or arc the entity's own style; without a style, every part is
/// the entity's.
pub fn mline_part_style<W: Drawing>(w: &W, e: &Entry, place: &W::Place, own: &W::Style, sty: Option<&MlineStyle>, part: Part) -> W::Style {
    let Some(sty) = sty else { return own.clone() };
    let by_block = W::by_block(place);
    match part {
        Part::Fill => mline_colour_style(&sty.fill_colour, &by_block, own).with_line_type(None),
        Part::Own => own.clone(),
        Part::Element(j) => match sty.elements.get(j) {
            None => own.clone(),
            Some(el) => {
                let s = mline_colour_style(&el.colour, &by_block, own);
                let lt = mline_line_type(w, &el.line_type, e, &by_block, own);
                s.with_line_type(lt)
            }
        },
    }
}

/// read.ts's mlineColourStyle: a true colour, the insert's (0, from its byBlock style), an index colour, or the entity's
/// own (256 and the others).
pub fn mline_colour_style<S: EntityStyle>(colour: &MlineColour, by_block: &S, own: &S) -> S {
    if let Some(rgb) = colour.rgb {
        return own.with_colour(rgb, None);
    }
    if colour.aci == 0.0 {
        let (c, i) = by_block.colour();
        return own.with_colour(c, i);
    }
    if colour.aci >= 1.0 && colour.aci <= 255.0 {
        return own.with_colour(aci_color(colour.aci), Some(colour.aci));
    }
    own.clone()
}

/// read.ts's mlineLineType: the line type an element names, as styleOf names an entity's: its own by layer, the insert's by
/// block, none for CONTINUOUS, and else the walk's line type of that name at the entity's scale (48).
pub fn mline_line_type<W: Drawing>(w: &W, name: &str, e: &Entry, by_block: &W::Style, own: &W::Style) -> Option<LineType> {
    let key = js::trim(name).to_uppercase();
    if key.is_empty() || key == "BYLAYER" {
        return own.line_type();
    }
    if key == "BYBLOCK" {
        return by_block.line_type();
    }
    if key == "CONTINUOUS" {
        return None;
    }
    w.line_type_of(name, num_of(e, 48.0, 1.0))
}

/// read.ts's capArcPoints: the half-circle from a to b on the side `outward` points to, as points from a to b (the round
/// cap of a multiline's end, or an inner arc). Its diameter is a to b; just a when a and b coincide.
pub fn cap_arc_points(a: Pt, b: Pt, outward: Pt) -> Vec<Pt> {
    let dx = b.x - a.x;
    let dy = b.y - a.y;
    let len = js::hypot(&[dx, dy]);
    if !(len > 0.0) {
        return vec![a];
    }
    let mut nx = -dy / len;
    let mut ny = dx / len;
    if nx * outward.x + ny * outward.y < 0.0 {
        nx = -nx;
        ny = -ny;
    }
    let cx = (a.x + b.x) / 2.0;
    let cy = (a.y + b.y) / 2.0;
    let r = len / 2.0;
    // the diameter's ends lie at a half turn either side of the normal: from one to the other through it
    let base = js::atan2(ny, nx) - std::f64::consts::PI / 2.0;
    (0..=CAP_STEPS)
        .map(|k| {
            let t = base + (std::f64::consts::PI * k as f64) / CAP_STEPS as f64;
            Pt { x: cx + r * js::cos(t), y: cy + r * js::sin(t) }
        })
        .collect()
}

/// read.ts's toleranceShapes: a TOLERANCE's box about its text, and the text (its codes dropped, its height 2.5 file units).
pub fn tolerance_shapes(m: &Affine, e: &Entry) -> Result<Vec<DxfShape>, String> {
    let Some((ax, ay)) = point_of(e, 10.0) else { return Ok(Vec::new()) };
    let at = Pt { x: ax, y: ay };
    let codes = text::text_codes(raw_of(e, 1.0).unwrap_or(""))?;
    let raw = js::trim(&newlines(&drop_braces(&strip_codes(&codes)))).to_string();
    let height = 2.5;
    let dx = num_of(e, 11.0, 1.0);
    let dy = num_of(e, 21.0, 0.0);
    let l = js::hypot(&[dx, dy]);
    let len = if l == 0.0 || l.is_nan() { 1.0 } else { l };
    let u = Pt { x: dx / len, y: dy / len };
    let v = Pt { x: -u.y, y: u.x };
    let pad = height * 0.25;
    let width = js::utf16_len(&raw) as f64 * height * 0.6 + 2.0 * pad;
    let corner = |i: f64, j: f64| Pt { x: at.x + u.x * i + v.x * j, y: at.y + u.y * i + v.y * j };
    let boxed = polyline(m, &[corner(0.0, 0.0), corner(width, 0.0), corner(width, height * 1.6), corner(0.0, height * 1.6)], true);
    let text_shape = if raw.is_empty() {
        None
    } else {
        text::text_shape(&text_affine(m), corner(pad, pad * 1.4), &raw, height, js::atan2(dy, dx) / DEG, 1.0, 2.0, None)
    };
    Ok([boxed, text_shape].into_iter().flatten().collect())
}

/// toleranceShapes' first replace: a format code (a backslash, a letter, then up to the next semicolon) goes.
fn strip_codes(s: &str) -> String {
    let c: Vec<char> = s.chars().collect();
    let mut out = String::new();
    let mut i = 0;
    while i < c.len() {
        if c[i] == '\\' && i + 1 < c.len() && c[i + 1].is_ascii_alphabetic() {
            if let Some(off) = c[i + 2..].iter().position(|&x| x == ';') {
                i = i + 2 + off + 1;
                continue;
            }
        }
        out.push(c[i]);
        i += 1;
    }
    out
}

/// The braces go (the second replace).
fn drop_braces(s: &str) -> String {
    s.chars().filter(|c| *c != '{' && *c != '}').collect()
}

/// A caret J or a line break (CR LF or LF) becomes a space (the third replace; a lone CR stays).
fn newlines(s: &str) -> String {
    let c: Vec<char> = s.chars().collect();
    let mut out = String::new();
    let mut i = 0;
    while i < c.len() {
        if c[i] == '^' && i + 1 < c.len() && c[i + 1] == 'J' {
            out.push(' ');
            i += 2;
        } else if c[i] == '\r' && i + 1 < c.len() && c[i + 1] == '\n' {
            out.push(' ');
            i += 2;
        } else if c[i] == '\n' {
            out.push(' ');
            i += 1;
        } else {
            out.push(c[i]);
            i += 1;
        }
    }
    out
}

/// read.ts's tracePoints: the points a polyline passes through, its bulge arcs sampled; the closing point is left out when
/// closed, and a point the same as the one before it is dropped.
pub fn trace_points(verts: &[Vertex], closed: bool) -> Vec<Pt> {
    if verts.is_empty() {
        return Vec::new();
    }
    let n = verts.len();
    let mut out: Vec<Pt> = vec![verts[0].p];
    let segments = if closed { n } else { n - 1 };
    for i in 0..segments {
        bulge_to(&mut out, verts[i].p, verts[(i + 1) % n].p, verts[i].bulge);
    }
    if closed && out.len() > 1 && same(out[0], out[out.len() - 1]) {
        out.pop();
    }
    let mut kept: Vec<Pt> = Vec::with_capacity(out.len());
    for (i, p) in out.iter().enumerate() {
        if i == 0 || !same(*p, out[i - 1]) {
            kept.push(*p);
        }
    }
    kept
}

/// read.ts's bulgeTo: adds the points of the arc from a to b with this bulge, ending with b.
pub fn bulge_to(out: &mut Vec<Pt>, a: Pt, b: Pt, bulge: f64) {
    let chord = js::hypot(&[b.x - a.x, b.y - a.y]);
    if bulge == 0.0 || chord == 0.0 {
        out.push(b);
        return;
    }
    let included = 4.0 * js::atan(bulge);
    let radius = (chord * (1.0 + bulge * bulge)) / (4.0 * bulge.abs());
    let ux = (b.x - a.x) / chord;
    let uy = (b.y - a.y) / chord;
    let offset = (chord * (1.0 - bulge * bulge)) / (4.0 * bulge);
    let cx = (a.x + b.x) / 2.0 - uy * offset;
    let cy = (a.y + b.y) / 2.0 + ux * offset;
    let from = js::atan2(a.y - cy, a.x - cx);
    let steps = js::max(1.0, (included.abs() / (STEP_DEG * DEG)).ceil());
    let mut k = 1.0;
    while k < steps {
        let t = from + (included * k) / steps;
        out.push(Pt { x: cx + radius * js::cos(t), y: cy + radius * js::sin(t) });
        k += 1.0;
    }
    out.push(b);
}
