//! prims2d.ts in Rust (slice F3a of the GDL port): the 2D commands a part's 2D script draws with: lines, arcs, rectangles,
//! polygons (the POLY2 family, WALLBLOCK2), splines, texts and text blocks, and the 2D attributes (LINE_TYPE, FILL, STYLE).
//! Points go through the plan's coordinate stack, and what is drawn goes to rt.plan.out. PROJECT2 and DRAWING3 (which read
//! the part's 3D bodies, which this run doesn't have) are not here: the interpreter hands them to the TypeScript.

use super::ast::Expr;
use super::polygon::{contours, PolyPoint};
use super::runtime::{arc_segments, fit_count, AttrKind, Command, Fill, PlanItem, Rt, Runtime, Units};
use crate::jsx;
use rodeo_format::js;
use std::collections::HashMap;

// ---- the text state a plan keeps (styles, paragraphs, text blocks) ---------------------------------

/// A text style a part defined (DEFINE STYLE): its font, its size (mm) and its anchor (1–9).
#[derive(Clone)]
pub struct Style {
    pub font: Units,
    pub size: f64,
    pub anchor: f64,
}

/// A paragraph: its text, the pen and style it starts in.
#[derive(Clone)]
pub struct Paragraph {
    pub text: Units,
    pub pen: f64,
    pub style: Units,
}

/// A text block (TEXTBLOCK): its lines, its angle (degrees) and its anchor.
#[derive(Clone)]
pub struct Block {
    pub lines: Vec<Paragraph>,
    pub angle: f64,
    pub anchor: f64,
}

/// The paragraph being written (PARAGRAPH … ENDPARAGRAPH): its name, the text so far, its pen and style, and whether text has
/// started (a PEN or STYLE after that doesn't change it).
#[derive(Clone)]
pub struct Open {
    pub name: Units,
    pub text: Units,
    pub pen: f64,
    pub style: Units,
    pub started: bool,
}

/// What a plan keeps for its texts: the styles, the paragraphs and text blocks by upper-case name, and the open paragraph.
#[derive(Default)]
pub struct TextState {
    pub styles: HashMap<Units, Style>,
    pub paragraphs: HashMap<Units, Paragraph>,
    pub blocks: HashMap<Units, Block>,
    pub open: Option<Open>,
}

const CR: u16 = 13;
const LF: u16 = 10;
const BACKSLASH: u16 = 92;
const LETTER_N: u16 = 110;

fn upper(u: &[u16]) -> Units {
    jsx::to_upper(u)
}

/// The font, size and anchor a style name was defined with (name upper-cased, as textStyle does).
fn text_style(text: &TextState, name: &[u16]) -> Option<Style> {
    text.styles.get(&upper(name)).cloned()
}

/// GDL writes a line break in a string as \n: each becomes a carriage return (breaks in polygon.ts's text model).
fn breaks(u: &[u16]) -> Units {
    let mut out = Vec::with_capacity(u.len());
    let mut i = 0;
    while i < u.len() {
        if u[i] == BACKSLASH && i + 1 < u.len() && u[i + 1] == LETTER_N {
            out.push(CR);
            i += 2;
        } else if u[i] == LF {
            out.push(CR);
            i += 1;
        } else {
            out.push(u[i]);
            i += 1;
        }
    }
    out
}

/// text.split("\r"): always at least one piece (an empty text gives one empty piece).
fn split_cr(u: &[u16]) -> Vec<&[u16]> {
    u.split(|&c| c == CR).collect()
}

fn join_cr(lines: &[Units]) -> Units {
    let mut out = Vec::new();
    for (i, l) in lines.iter().enumerate() {
        if i > 0 {
            out.push(CR);
        }
        out.extend_from_slice(l);
    }
    out
}

/// What a message says to the interpreter's warnings.
fn say(rt: &mut dyn Rt, what: &str) {
    rt.warn(&jsx::ascii(what));
}

/// A point given in the part's coordinates, in the plan's (through the coordinate stack).
fn plan_at(rt: &mut dyn Rt, x: f64, y: f64) -> [f64; 2] {
    let r = rt.rt();
    r.plan.at(&r.space, x, y)
}

/// How much the current transformation turns, in degrees (plan.turn().angle).
fn turn_angle(rt: &mut dyn Rt) -> f64 {
    let r = rt.rt();
    r.plan.turn(&r.space).0
}

/// The argument at `i` as a number, or `dflt` when the call has no such argument (numArg).
fn num_arg(rt: &mut dyn Rt, args: &[Expr], i: usize, dflt: f64) -> f64 {
    if i < args.len() {
        rt.number(&args[i])
    } else {
        dflt
    }
}

/// An attribute argument: a number, or a name the host turns into an index (FILL GS_FILL_TYPE).
fn attribute(rt: &mut dyn Rt, e: &Expr, kind: AttrKind) -> f64 {
    let v = rt.value(e);
    let number = match &v {
        super::runtime::Value::Num(x) => *x,
        super::runtime::Value::Str(s) => {
            if !jsx::trim(s).is_empty() && js::to_number(&String::from_utf16_lossy(s)).is_nan() {
                return rt.attribute_index(kind, s);
            }
            js::to_number(&String::from_utf16_lossy(s))
        }
        _ => f64::NAN,
    };
    if number.is_finite() {
        js::round(number)
    } else {
        0.0
    }
}

/// The fill a shape drawn with the current FILL gets: none for fill 0 (GDL's empty fill).
fn current_fill(r: &Runtime) -> Option<Fill> {
    if r.state.fill != 0.0 {
        Some(Fill { pattern: r.state.fill, pen: r.state.pen, background: 0.0 })
    } else {
        None
    }
}

fn near(a: f64, b: f64) -> bool {
    (a - b).abs() < 1e-9
}

/// The points of an arc from angle a0 anticlockwise over `sweep` degrees, divided the way RESOL, TOLER or RADIUS say.
/// The points are made in the part's coordinates and then mapped, so a mirrored or turned arc stays a true arc.
fn arc_ring(rt: &mut dyn Rt, cx: f64, cy: f64, r: f64, a0: f64, sweep: f64) -> Vec<[f64; 2]> {
    let room = rt.room();
    let n = fit_count(room, arc_segments(&rt.rt().state, r, sweep), 1.0);
    rt.spend(n);
    let mut ring = Vec::new();
    let mut k = 0.0;
    while k <= n {
        let a = ((a0 + (sweep * k) / n) * std::f64::consts::PI) / 180.0;
        ring.push(plan_at(rt, cx + r * js::cos(a), cy + r * js::sin(a)));
        k += 1.0;
    }
    ring
}

fn push_poly(rt: &mut dyn Rt, contours: Vec<Vec<[f64; 2]>>, edges: Vec<Vec<bool>>, pen: Option<f64>, fill: Option<Fill>) {
    let r = rt.rt();
    let pen = pen.unwrap_or(r.state.pen);
    let line_type = r.state.line_type;
    r.plan.out.push(PlanItem::Poly { contours, edges, pen, line_type, fill });
}

// ---- lines, arcs, rectangles, texts ---------------------------------------------------------------

fn line2(rt: &mut dyn Rt, args: &[Expr]) {
    let n = rt.numbers(args, 0);
    if n.len() < 4 {
        return say(rt, "LINE2 needs four numbers");
    }
    let a = plan_at(rt, n[0], n[1]);
    let b = plan_at(rt, n[2], n[3]);
    let r = rt.rt();
    let item = PlanItem::Line { a, b, pen: r.state.pen, line_type: r.state.line_type };
    r.plan.out.push(item);
}

fn rect2(rt: &mut dyn Rt, args: &[Expr]) {
    let n = rt.numbers(args, 0);
    if n.len() < 4 {
        return say(rt, "RECT2 needs four numbers");
    }
    let (x1, y1, x2, y2) = (n[0], n[1], n[2], n[3]);
    let ring = vec![plan_at(rt, x1, y1), plan_at(rt, x2, y1), plan_at(rt, x2, y2), plan_at(rt, x1, y2)];
    let fill = current_fill(rt.rt());
    push_poly(rt, vec![ring], vec![vec![true, true, true, true]], None, fill);
}

fn arc2(rt: &mut dyn Rt, args: &[Expr]) {
    let n = rt.numbers(args, 0);
    if n.len() < 5 {
        return say(rt, "ARC2 needs five numbers");
    }
    let (cx, cy, r, alpha, beta) = (n[0], n[1], n[2], n[3], n[4]);
    if !(r > 0.0) {
        return;
    }
    // The arc runs anticlockwise from alpha to beta; beta below alpha goes round through 360.
    let mut sweep = (((beta - alpha) % 360.0) + 360.0) % 360.0;
    if sweep == 0.0 && !near(alpha, beta) {
        sweep = 360.0;
    }
    if sweep == 0.0 {
        return;
    }
    let ring = arc_ring(rt, cx, cy, r, alpha, sweep);
    let len = ring.len();
    let edges = vec![(0..len).map(|i| i + 1 < len).collect()];
    push_poly(rt, vec![ring], edges, None, None);
}

fn circle2(rt: &mut dyn Rt, args: &[Expr]) {
    let n = rt.numbers(args, 0);
    if n.len() < 3 {
        return say(rt, "CIRCLE2 needs three numbers");
    }
    let (cx, cy, r) = (n[0], n[1], n[2]);
    if !(r > 0.0) {
        return;
    }
    let mut ring = arc_ring(rt, cx, cy, r, 0.0, 360.0);
    ring.pop(); // the last point is the first again: a closed ring has no repeated point
    let len = ring.len();
    let fill = current_fill(rt.rt());
    push_poly(rt, vec![ring], vec![vec![true; len]], None, fill);
}

fn text2(rt: &mut dyn Rt, args: &[Expr]) {
    if args.len() < 2 {
        return say(rt, "TEXT2 needs a place");
    }
    let x = num_arg(rt, args, 0, 0.0);
    let y = num_arg(rt, args, 1, 0.0);
    let text = if args.len() > 2 { rt.string(&args[2]) } else { Vec::new() };
    let at = plan_at(rt, x, y);
    let angle = turn_angle(rt);
    let current = rt.rt().state.style.clone();
    let style = text_style(&rt.rt().plan.text, &current);
    let r = rt.rt();
    let item = PlanItem::Text {
        at,
        text,
        angle,
        style: r.state.style.clone(),
        pen: r.state.pen,
        anchor: style.as_ref().map(|s| s.anchor),
        size: style.as_ref().map(|s| s.size),
    };
    r.plan.out.push(item);
}

// ---- polygons --------------------------------------------------------------------------------------

/// How a polygon command lays out its arguments: `header` values before the points (the count, the method and whatever the
/// version adds), then `stride` values a point (x, y and, for the status forms, a status). The pens sit at the given positions.
struct Layout {
    name: &'static str,
    header: usize,
    stride: usize,
    pen_at: Option<usize>,
    fill_pen_at: Option<usize>,
    bg_pen_at: Option<usize>,
}

/// POLY2_ family: frame_fill (method) is the sum of 1 (draw the contour), 2 (fill) and 4 (close an open polygon). A status
/// of each point says how its edge is drawn (polygon.rs reads the codes); an edge is drawn when its status has bit 1 set.
/// The outline is the first contour, every later one a hole.
fn polygon(rt: &mut dyn Rt, args: &[Expr], lay: &Layout) {
    let n = rt.numbers(args, 0);
    let count = n.first().copied().unwrap_or(0.0);
    let method = js::round(n.get(1).copied().unwrap_or(1.0));
    let rows = ((n.len() as f64 - lay.header as f64) / lay.stride as f64).floor();
    let used = if count > 0.0 { js::min(js::round(count), rows) } else { rows };
    if used < 1.0 {
        return;
    }
    let used = used as usize;
    let mut points = Vec::with_capacity(used);
    for k in 0..used {
        let i = lay.header + k * lay.stride;
        let status = if lay.stride == 3 { js::round(n[i + 2]) } else { 1.0 };
        points.push(PolyPoint { x: n[i], y: n[i + 1], status, tag: 0.0 });
    }
    let mut warns: Vec<String> = Vec::new();
    let room0 = rt.room();
    let spent = std::cell::Cell::new(0.0);
    let state = rt.rt().state.clone();
    let cs = contours(
        &points,
        &state,
        &mut |w| warns.push(w),
        &mut |n| {
            if n.is_finite() {
                spent.set(spent.get() + n);
            }
        },
        &mut || room0 - spent.get(),
    );
    for w in warns {
        say(rt, &format!("{}: status not drawn as such ({})", lay.name, w));
    }
    rt.spend(spent.get());
    if cs.is_empty() {
        return;
    }
    let m = js::to_int32(method);
    let drawn = (m & 1) != 0;
    let closed = (m & 4) != 0;
    let edges: Vec<Vec<bool>> = cs
        .iter()
        .enumerate()
        .map(|(ci, c)| {
            let len = c.pts.len();
            (0..len)
                .map(|i| drawn && (js::to_int32(c.edge_status[i]) & 1) != 0 && (ci > 0 || closed || i + 1 < len))
                .collect()
        })
        .collect();
    let at_arg = |i: Option<usize>, dflt: f64| -> f64 {
        match i {
            Some(i) => js::round(n.get(i).copied().unwrap_or(f64::NAN)),
            None => dflt,
        }
    };
    let fill = if (m & 2) != 0 && rt.rt().state.fill != 0.0 {
        let pattern = rt.rt().state.fill;
        let pen = at_arg(lay.fill_pen_at, rt.rt().state.pen);
        let background = at_arg(lay.bg_pen_at, 0.0);
        Some(Fill { pattern, pen, background })
    } else {
        None
    };
    if !drawn && fill.is_none() {
        return;
    }
    let mut contour_pts: Vec<Vec<[f64; 2]>> = Vec::with_capacity(cs.len());
    for c in &cs {
        let mut ring = Vec::with_capacity(c.pts.len());
        for p in &c.pts {
            ring.push(plan_at(rt, p[0], p[1]));
        }
        contour_pts.push(ring);
    }
    let pen = at_arg(lay.pen_at, rt.rt().state.pen);
    push_poly(rt, contour_pts, edges, Some(pen), fill);
}

/// SPLINE2 and SPLINE2A: the points joined by straight segments, since a curve is not fitted here.
fn spline(rt: &mut dyn Rt, args: &[Expr], stride: usize) {
    let n = rt.numbers(args, 0);
    let count = n.first().copied().unwrap_or(0.0);
    let rows = ((n.len() as f64 - 2.0) / stride as f64).floor();
    let used = if count > 0.0 { js::min(js::round(count), rows) } else { rows };
    if used < 2.0 {
        return;
    }
    let used = used as usize;
    let mut pts = Vec::with_capacity(used);
    for k in 0..used {
        pts.push(plan_at(rt, n[2 + k * stride], n[3 + k * stride]));
    }
    let len = pts.len();
    let edges = vec![(0..len).map(|i| i + 1 < len).collect()];
    push_poly(rt, vec![pts], edges, None, None);
}

// ---- text blocks -----------------------------------------------------------------------------------

/// PARAGRAPH name, alignment, indents, spacing…: opens a paragraph in the part's pen and style.
fn paragraph(rt: &mut dyn Rt, args: &[Expr]) {
    if args.is_empty() {
        return say(rt, "PARAGRAPH needs a name");
    }
    let name = upper(&rt.string(&args[0]));
    let r = rt.rt();
    let open = Open { name, text: Vec::new(), pen: r.state.pen, style: r.state.style.clone(), started: false };
    r.plan.text.open = Some(open);
}

/// A paragraph's PEN or STYLE: the pen and style of the text after it (the paragraph keeps the first).
fn paragraph_pen(rt: &mut dyn Rt, args: &[Expr]) {
    let Some(open) = rt.rt().plan.text.open.as_ref() else { return };
    if args.is_empty() || open.started {
        return;
    }
    let pen = rt.number(&args[0]);
    if let Some(o) = rt.rt().plan.text.open.as_mut() {
        o.pen = pen;
    }
}

fn paragraph_style(rt: &mut dyn Rt, args: &[Expr]) {
    let Some(open) = rt.rt().plan.text.open.as_ref() else { return };
    if args.is_empty() || open.started {
        return;
    }
    let style = rt.string(&args[0]);
    if let Some(o) = rt.rt().plan.text.open.as_mut() {
        o.style = style;
    }
}

fn paragraph_text(rt: &mut dyn Rt, args: &[Expr]) {
    if rt.rt().plan.text.open.is_none() {
        return;
    }
    for e in args {
        let s = rt.string(e);
        let piece = breaks(&s);
        if let Some(o) = rt.rt().plan.text.open.as_mut() {
            o.text.extend_from_slice(&piece);
        }
    }
    if let Some(o) = rt.rt().plan.text.open.as_mut() {
        o.started = true;
    }
}

fn end_paragraph(rt: &mut dyn Rt, _args: &[Expr]) {
    let text = &mut rt.rt().plan.text;
    if let Some(o) = text.open.take() {
        text.paragraphs.insert(o.name, Paragraph { text: o.text, pen: o.pen, style: o.style });
    }
}

/// TEXTBLOCK name, width, anchor, angle, width factor, spacing factor, fixed height, then its paragraphs: each a paragraph's
/// name, or text of its own. The block's size (TEXTBLOCK_INFO) is a line of the first paragraph's style size each, each
/// character 0.6 of that wide, times the width factor.
fn text_block(rt: &mut dyn Rt, args: &[Expr]) {
    if args.len() < 8 {
        return say(rt, "TEXTBLOCK needs a name, its layout and a paragraph");
    }
    let mut lines: Vec<Paragraph> = Vec::with_capacity(args.len() - 7);
    for e in &args[7..] {
        let v = rt.string(e);
        let key = upper(&v);
        let found = rt.rt().plan.text.paragraphs.get(&key).cloned();
        let para = match found {
            Some(p) => p,
            None => {
                let r = rt.rt();
                Paragraph { text: breaks(&v), pen: r.state.pen, style: r.state.style.clone() }
            }
        };
        lines.push(para);
    }
    let name = upper(&rt.string(&args[0]));
    let anchor = js::round(rt.number(&args[2]));
    let angle = rt.number(&args[3]);
    let anchor = if anchor >= 1.0 && anchor <= 9.0 { anchor } else { 1.0 };
    let first_style = lines.first().map(|l| l.style.clone()).unwrap_or_default();
    let size = match text_style(&rt.rt().plan.text, &first_style) {
        Some(s) => s.size,
        None => 2.0,
    };
    let rows: Vec<&[u16]> = lines.iter().flat_map(|l| split_cr(&l.text)).collect();
    let longest = rows.iter().fold(0.0, |n, r| js::max(n, r.len() as f64));
    let factor = rt.number(&args[4]);
    let factor = if factor == 0.0 || factor.is_nan() { 1.0 } else { factor };
    let width = longest * 0.6 * size * factor;
    let height = rows.len() as f64 * size;
    let text = &mut rt.rt().plan.text;
    text.blocks.insert(name.clone(), Block { lines, angle, anchor });
    rt.rt().plan.text_blocks.insert(name, super::runtime::TextSize { width, height });
}

/// RICHTEXT2 x, y, block: the text block's paragraphs, a line each; a block it never defined writes nothing.
fn rich_text2(rt: &mut dyn Rt, args: &[Expr]) {
    if args.len() < 3 {
        return say(rt, "RICHTEXT2 needs a place and a text block");
    }
    let key = upper(&rt.string(&args[2]));
    let Some(block) = rt.rt().plan.text.blocks.get(&key).cloned() else {
        return say(rt, "RICHTEXT2 of a text block never defined");
    };
    let texts: Vec<Units> = block.lines.iter().map(|l| l.text.clone()).collect();
    let text = join_cr(&texts);
    if jsx::trim(&text).is_empty() {
        return;
    }
    let x = num_arg(rt, args, 0, 0.0);
    let y = num_arg(rt, args, 1, 0.0);
    let at = plan_at(rt, x, y);
    let style = match block.lines.first() {
        Some(l) => l.style.clone(),
        None => rt.rt().state.style.clone(),
    };
    let size = text_style(&rt.rt().plan.text, &style).map(|s| s.size);
    let angle = turn_angle(rt) + block.angle;
    let r = rt.rt();
    let pen = match block.lines.first() {
        Some(l) => l.pen,
        None => r.state.pen,
    };
    // the size is written only when it is a number that is not zero, as the TypeScript's truthy test has it
    let size = size.filter(|s| *s != 0.0 && !s.is_nan());
    r.plan.out.push(PlanItem::Text { at, text, angle, style, pen, anchor: Some(block.anchor), size });
}

// ---- attributes and definitions --------------------------------------------------------------------

/// DEFINE STYLE name, font, size, anchor: the styles a part defines, by name, for TEXT2 to look up.
fn define_style(rt: &mut dyn Rt, args: &[Expr]) {
    if args.len() < 3 {
        return say(rt, "DEFINE STYLE needs a name, a font and a size");
    }
    let name = upper(&rt.string(&args[0]));
    let anchor = if args.len() > 3 { js::round(rt.number(&args[3])) } else { 1.0 };
    let font = rt.string(&args[1]);
    let size = rt.number(&args[2]);
    let anchor = if anchor >= 1.0 && anchor <= 9.0 { anchor } else { 1.0 };
    rt.rt().plan.text.styles.insert(name, Style { font, size, anchor });
}

fn noop(_rt: &mut dyn Rt, _args: &[Expr]) {}

fn line_type(rt: &mut dyn Rt, args: &[Expr]) {
    if let Some(e) = args.first() {
        let v = attribute(rt, e, AttrKind::LineType);
        rt.rt().state.line_type = v;
    }
}

fn fill(rt: &mut dyn Rt, args: &[Expr]) {
    if let Some(e) = args.first() {
        let v = attribute(rt, e, AttrKind::Fill);
        rt.rt().state.fill = v;
    }
}

fn style(rt: &mut dyn Rt, args: &[Expr]) {
    if let Some(e) = args.first() {
        let v = upper(&rt.string(e));
        rt.rt().state.style = v;
    }
}

// ---- the commands, by name ---------------------------------------------------------------------------

const POLY2: Layout = Layout { name: "POLY2", header: 2, stride: 2, pen_at: None, fill_pen_at: None, bg_pen_at: None };
const POLY2_: Layout = Layout { name: "POLY2_", header: 2, stride: 3, pen_at: None, fill_pen_at: None, bg_pen_at: None };
const POLY2_A: Layout = Layout { name: "POLY2_A", header: 3, stride: 3, pen_at: Some(2), fill_pen_at: None, bg_pen_at: None };
const POLY2_B: Layout = Layout { name: "POLY2_B", header: 4, stride: 3, pen_at: None, fill_pen_at: Some(2), bg_pen_at: Some(3) };
const POLY2_B2: Layout = Layout { name: "POLY2_B{2}", header: 4, stride: 3, pen_at: None, fill_pen_at: Some(2), bg_pen_at: Some(3) };
const POLY2_B3: Layout = Layout { name: "POLY2_B{3}", header: 10, stride: 3, pen_at: None, fill_pen_at: Some(2), bg_pen_at: Some(3) };
const POLY2_B5: Layout = Layout { name: "POLY2_B{5}", header: 13, stride: 3, pen_at: None, fill_pen_at: Some(4), bg_pen_at: Some(5) };
const POLY2_B6: Layout = Layout { name: "POLY2_B{6}", header: 12, stride: 3, pen_at: None, fill_pen_at: Some(4), bg_pen_at: Some(5) };
const WALLBLOCK2: Layout = Layout { name: "WALLBLOCK2", header: 4, stride: 3, pen_at: None, fill_pen_at: Some(2), bg_pen_at: Some(3) };
const WALLBLOCK2_2: Layout = Layout { name: "WALLBLOCK2{2}", header: 4, stride: 3, pen_at: None, fill_pen_at: Some(2), bg_pen_at: Some(3) };

fn poly2(rt: &mut dyn Rt, args: &[Expr]) {
    polygon(rt, args, &POLY2)
}
fn poly2_(rt: &mut dyn Rt, args: &[Expr]) {
    polygon(rt, args, &POLY2_)
}
fn poly2_a(rt: &mut dyn Rt, args: &[Expr]) {
    polygon(rt, args, &POLY2_A)
}
fn poly2_b(rt: &mut dyn Rt, args: &[Expr]) {
    polygon(rt, args, &POLY2_B)
}
fn poly2_b2(rt: &mut dyn Rt, args: &[Expr]) {
    polygon(rt, args, &POLY2_B2)
}
fn poly2_b3(rt: &mut dyn Rt, args: &[Expr]) {
    polygon(rt, args, &POLY2_B3)
}
fn poly2_b5(rt: &mut dyn Rt, args: &[Expr]) {
    polygon(rt, args, &POLY2_B5)
}
fn poly2_b6(rt: &mut dyn Rt, args: &[Expr]) {
    polygon(rt, args, &POLY2_B6)
}
fn wallblock2(rt: &mut dyn Rt, args: &[Expr]) {
    polygon(rt, args, &WALLBLOCK2)
}
fn wallblock2_2(rt: &mut dyn Rt, args: &[Expr]) {
    polygon(rt, args, &WALLBLOCK2_2)
}
fn spline2(rt: &mut dyn Rt, args: &[Expr]) {
    spline(rt, args, 3)
}
fn spline2a(rt: &mut dyn Rt, args: &[Expr]) {
    spline(rt, args, 5)
}
fn paragraph_material(rt: &mut dyn Rt, args: &[Expr]) {
    noop(rt, args)
}
fn define_style_2(rt: &mut dyn Rt, args: &[Expr]) {
    define_style(rt, args)
}
fn set_line_type(rt: &mut dyn Rt, args: &[Expr]) {
    line_type(rt, args)
}
fn set_fill(rt: &mut dyn Rt, args: &[Expr]) {
    fill(rt, args)
}
fn set_style(rt: &mut dyn Rt, args: &[Expr]) {
    style(rt, args)
}

/// The 2D command of an upper-case name (its {n} suffix included, as the TypeScript's table has it), or None when this slice
/// doesn't have it. PROJECT2 and DRAWING3 are not here.
pub fn command_of(name: &str) -> Option<Command> {
    Some(match name {
        "LINE2" | "WALLLINE2" => line2 as Command,
        "RECT2" => rect2,
        "ARC2" | "WALLARC2" => arc2,
        "CIRCLE2" => circle2,
        "TEXT2" => text2,
        "RICHTEXT2" => rich_text2,
        "POLY2" => poly2,
        "POLY2_" => poly2_,
        "POLY2_A" => poly2_a,
        "POLY2_B" => poly2_b,
        "POLY2_B{2}" => poly2_b2,
        "POLY2_B{3}" => poly2_b3,
        "POLY2_B{5}" => poly2_b5,
        "POLY2_B{6}" => poly2_b6,
        "WALLBLOCK2" => wallblock2,
        "WALLBLOCK2{2}" => wallblock2_2,
        "SPLINE2" => spline2,
        "SPLINE2A" => spline2a,
        "WALLHOLE2" | "FRAGMENT2" | "DRAWINDEX" | "LINE_PROPERTY" | "HOTSPOT2" | "HOTLINE2" | "HOTARC2" => noop,
        "TEXTBLOCK" => text_block,
        "PARAGRAPH" => paragraph,
        "PARAGRAPH PEN" => paragraph_pen,
        "PARAGRAPH STYLE" => paragraph_style,
        "PARAGRAPH MATERIAL" => paragraph_material,
        "PARAGRAPH TEXT" => paragraph_text,
        "ENDPARAGRAPH" => end_paragraph,
        "PICTURE2" | "PICTURE2{2}" => noop,
        "LINE_TYPE" | "SET LINE_TYPE" => set_line_type,
        "FILL" => fill,
        "SET FILL" => set_fill,
        "STYLE" => style,
        "SET STYLE" => set_style,
        "DEFINE STYLE" | "DEFINE STYLE{2}" => define_style_2,
        _ => return None,
    })
}
