//! read.ts's shapes in Rust, step for step: the geometry of a shape element (Reader::geometry), its fill and outline
//! (Reader::shape), and the text runs of a text element with their text (Reader::runs, Reader::text). The entities go
//! to Reader::entities in the order read.ts's out.entities takes them. An entity is kept as a struct (the clip code
//! reads its shape back); ent_value gives read.ts's object.

use crate::css::{first_of, local_of, Counts};
use crate::geom::{apply_m, box_of, lin_scale, mul, parse_transform, ViewBox, DEG, ID, M, P};
use crate::path::{circle_arc, flatten, parse_path, Op, Sub};
use crate::reader::{initial_style, read_root, set_up, CStyle, PaintGeo, Reader, DEFAULT_FONT};
use crate::units::{len, length_px, CAP_HEIGHT};
use rodeo_codecs::xml::{attr, XmlNode};
use rodeo_emf::clip::{path_region, split_at_crossings};
use rodeo_emf::types::P as EP;
use rodeo_format::{js, Obj, Value};
use std::f64::consts::PI;

const TWO_PI: f64 = 2.0 * PI;

/// A text run's position as read.ts's walk keeps it: x, y and the rotation in degrees.
#[derive(Clone, Copy)]
pub struct Pos {
    pub x: f64,
    pub y: f64,
    pub rot: f64,
}

/// A text run: its text, where it starts, its rotation and the style it is drawn in (read.ts's Run).
pub struct Run {
    pub text: String,
    pub x: f64,
    pub y: f64,
    pub rotate: f64,
    pub style: CStyle,
}

/// An entity's shape (read.ts's DxfShape kinds the reader makes).
#[derive(Clone, Debug)]
pub enum Shape {
    Fill { rings: Vec<Vec<P>> },
    Polyline { points: Vec<P>, closed: bool },
    Arc { center: P, radius: f64, start: f64, sweep: f64 },
    Text { at: P, text: String, height: f64, rotation: f64, h_align: i32, v_align: i32 },
    Picture { corners: Vec<P>, clip: Option<Vec<P>>, file: String, bytes: Vec<u8> },
}

/// An entity's style: colour, line weight, line type (a dash object or null), the opacity a see-through paint has,
/// and the gradient a fill is laid as.
#[derive(Clone, Debug)]
pub struct Style {
    pub color: f64,
    pub weight: Option<f64>,
    pub line_type: Value,
    pub opacity: Option<f64>,
    pub gradient: Option<Value>,
}

/// One entity of the drawing: its type, layer, shape and style.
#[derive(Clone, Debug)]
pub struct Ent {
    pub ty: String,
    pub layer: String,
    pub shape: Shape,
    pub style: Style,
}

impl Ent {
    pub fn is_fill(&self) -> bool {
        matches!(self.shape, Shape::Fill { .. })
    }
}

fn pt(p: P) -> Value {
    Value::from(Obj::new().set("x", p.x).set("y", p.y))
}

fn points_value(points: &[P]) -> Value {
    Value::from(points.iter().map(|p| pt(*p)).collect::<Vec<Value>>())
}

/// read.ts's seeThrough: the opacity a paint of this alpha has, when it is under 0.999.
pub fn see_through(alpha: f64) -> Option<f64> {
    if alpha < 0.999 {
        Some(js::max(0.0, alpha))
    } else {
        None
    }
}

/// An entity as read.ts's object: type, layer, shape and style, keys in the order the reader sets them.
pub fn ent_value(e: &Ent) -> Value {
    let shape = match &e.shape {
        Shape::Fill { rings } => Obj::new().set("kind", "fill").set("rings", rings.iter().map(|r| points_value(r)).collect::<Vec<Value>>()),
        Shape::Polyline { points, closed } => Obj::new().set("kind", "polyline").set("points", points_value(points)).set("closed", *closed),
        Shape::Arc { center, radius, start, sweep } => Obj::new()
            .set("kind", "arc")
            .set("center", pt(*center))
            .set("radius", *radius)
            .set("startAngle", *start)
            .set("sweepAngle", *sweep),
        Shape::Text { at, text, height, rotation, h_align, v_align } => Obj::new()
            .set("kind", "text")
            .set("at", pt(*at))
            .set("text", text.as_str())
            .set("height", *height)
            .set("rotation", *rotation)
            .set("hAlign", *h_align)
            .set("vAlign", *v_align),
        Shape::Picture { corners, clip, file, bytes } => Obj::new()
            .set("kind", "picture")
            .set("corners", points_value(corners))
            .set("clip", match clip { Some(c) => points_value(c), None => Value::Null })
            .set("file", file.as_str())
            .set("bytes", Value::Bytes(bytes.clone())),
    };
    let weight = match e.style.weight { Some(w) => Value::from(w), None => Value::Null };
    let mut style = Obj::new().set("color", e.style.color).set("weight", weight).set("lineType", e.style.line_type.clone());
    if let Some(a) = e.style.opacity {
        style = style.set("opacity", a);
    }
    if let Some(g) = &e.style.gradient {
        style = style.set("gradient", g.clone());
    }
    Value::from(
        Obj::new()
            .set("type", e.ty.as_str())
            .set("layer", e.layer.as_str())
            .set("shape", Value::from(shape))
            .set("style", Value::from(style)),
    )
}

/// The numbers a points list reads as: each match of /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g, as Number reads it.
fn number_tokens(s: &str) -> Vec<f64> {
    let b = s.as_bytes();
    let n = b.len();
    let digit = |i: usize| i < n && b[i].is_ascii_digit();
    let mut out = Vec::new();
    let mut i = 0;
    while i < n {
        let start = i;
        let mut j = i;
        if j < n && (b[j] == b'+' || b[j] == b'-') {
            j += 1;
        }
        let mantissa_end = if digit(j) {
            let mut k = j;
            while digit(k) {
                k += 1;
            }
            if k < n && b[k] == b'.' {
                k += 1;
                while digit(k) {
                    k += 1;
                }
            }
            Some(k)
        } else if j < n && b[j] == b'.' && digit(j + 1) {
            let mut k = j + 1;
            while digit(k) {
                k += 1;
            }
            Some(k)
        } else {
            None
        };
        let Some(mut end) = mantissa_end else {
            i += 1;
            continue;
        };
        if end < n && (b[end] == b'e' || b[end] == b'E') {
            let mut k = end + 1;
            if k < n && (b[k] == b'+' || b[k] == b'-') {
                k += 1;
            }
            if digit(k) {
                while digit(k) {
                    k += 1;
                }
                end = k;
            }
        }
        out.push(s[start..end].parse::<f64>().unwrap_or(f64::NAN));
        i = end;
    }
    out
}

/// read.ts's stroke-first test for paint-order: a stroke listed ahead of a fill, or a stroke alone.
fn stroke_first(order: &str) -> bool {
    let words = js::split_ws(order);
    let at = |w: &str| words.iter().position(|x| *x == w);
    match at("stroke") {
        None => false,
        Some(s) => match at("fill") {
            None => true,
            Some(f) => s < f,
        },
    }
}

/// read.ts's whitespace step on text: each run of white space as one space, then trimmed.
fn collapse_ws(s: &str) -> String {
    let mut out = String::new();
    let mut ws = false;
    for c in s.chars() {
        if js::is_space(c) {
            if !ws {
                out.push(' ');
                ws = true;
            }
        } else {
            out.push(c);
            ws = false;
        }
    }
    js::trim(&out).to_string()
}

/// read.ts's rotateOf: the first number of a rotate list, 0 when there is none or it is not a number.
fn rotate_of(raw: Option<&str>) -> f64 {
    match first_of(raw) {
        None => 0.0,
        Some(v) => {
            let n = js::to_number(v);
            if n == 0.0 || n.is_nan() {
                0.0
            } else {
                n
            }
        }
    }
}

/// read.ts's evenOddRings: a self-crossing ring's even-odd region as rings (each loop XOR'd in by pathRegion), or the
/// ring itself when it does not cross itself or its region is empty.
fn even_odd_rings(ring: &[P]) -> Vec<Vec<P>> {
    let ep: Vec<EP> = ring.iter().map(|p| EP { x: p.x, y: p.y }).collect();
    let Some(loops) = split_at_crossings(&ep) else {
        return vec![ring.to_vec()];
    };
    let region = path_region(&loops);
    if region.is_empty() {
        return vec![ring.to_vec()];
    }
    region
        .iter()
        .flat_map(|poly| poly.iter().map(|r| r[..r.len().saturating_sub(1)].iter().map(|q| P { x: q[0], y: q[1] }).collect::<Vec<P>>()))
        .collect()
}

impl<'a> Reader<'a> {
    /// Adds an entity to the drawing (out.entities.push).
    pub fn push_ent(&mut self, ty: &str, layer: &str, shape: Shape, style: Style) {
        self.entities.push(Ent { ty: ty.to_string(), layer: layer.to_string(), shape, style });
    }

    /// read.ts's geometry: the subpaths an element is made of, in its own units (before its transform).
    pub fn geometry(&self, name: &str, el: &XmlNode) -> Vec<Sub> {
        let vw = self.vb.w;
        let vh = self.vb.h;
        let em = self.em;
        let a = |k: &str| attr(el, k);
        if name == "path" {
            return parse_path(a("d").unwrap_or(""));
        }
        if name == "rect" {
            let x = len(a("x"), vw, em, 0.0);
            let y = len(a("y"), vh, em, 0.0);
            let w = len(a("width"), vw, em, 0.0);
            let h = len(a("height"), vh, em, 0.0);
            if !(w > 0.0 && h > 0.0) {
                return Vec::new();
            }
            let mut rx = length_px(a("rx"), vw, em);
            let mut ry = length_px(a("ry"), vh, em);
            match (rx, ry) {
                (None, None) => {
                    rx = Some(0.0);
                    ry = Some(0.0);
                }
                (None, Some(_)) => rx = ry,
                (Some(_), None) => ry = rx,
                _ => {}
            }
            let cr = js::min(js::max(rx.unwrap_or(0.0), 0.0), w / 2.0);
            let cs = js::min(js::max(ry.unwrap_or(0.0), 0.0), h / 2.0);
            if cr <= 0.0 || cs <= 0.0 {
                let p = [P { x, y }, P { x: x + w, y }, P { x: x + w, y: y + h }, P { x, y: y + h }];
                return vec![Sub {
                    start: p[0],
                    ops: vec![Op::L { p: p[1] }, Op::L { p: p[2] }, Op::L { p: p[3] }, Op::L { p: p[0] }],
                    closed: true,
                }];
            }
            let arc = |cx: f64, cy: f64, t1: f64, p: P| Op::A { cx, cy, rx: cr, ry: cs, phi: 0.0, t1, dt: PI / 2.0, p };
            return vec![Sub {
                start: P { x: x + cr, y },
                ops: vec![
                    Op::L { p: P { x: x + w - cr, y } },
                    arc(x + w - cr, y + cs, -PI / 2.0, P { x: x + w, y: y + cs }),
                    Op::L { p: P { x: x + w, y: y + h - cs } },
                    arc(x + w - cr, y + h - cs, 0.0, P { x: x + w - cr, y: y + h }),
                    Op::L { p: P { x: x + cr, y: y + h } },
                    arc(x + cr, y + h - cs, PI / 2.0, P { x, y: y + h - cs }),
                    Op::L { p: P { x, y: y + cs } },
                    arc(x + cr, y + cs, PI, P { x: x + cr, y }),
                ],
                closed: true,
            }];
        }
        if name == "circle" || name == "ellipse" {
            let (rx, ry) = if name == "circle" {
                let r = len(a("r"), self.diag, em, 0.0);
                (r, r)
            } else {
                let ex = length_px(a("rx"), vw, em);
                let ey = length_px(a("ry"), vh, em);
                (ex.or(ey).unwrap_or(0.0), ey.or(ex).unwrap_or(0.0))
            };
            if !(rx > 0.0 && ry > 0.0) {
                return Vec::new();
            }
            let cx = len(a("cx"), vw, em, 0.0);
            let cy = len(a("cy"), vh, em, 0.0);
            let start = P { x: cx + rx, y: cy };
            return vec![Sub {
                start,
                ops: vec![Op::A { cx, cy, rx, ry, phi: 0.0, t1: 0.0, dt: TWO_PI, p: start }],
                closed: true,
            }];
        }
        if name == "line" {
            let p = P { x: len(a("x1"), vw, em, 0.0), y: len(a("y1"), vh, em, 0.0) };
            let q = P { x: len(a("x2"), vw, em, 0.0), y: len(a("y2"), vh, em, 0.0) };
            return vec![Sub { start: p, ops: vec![Op::L { p: q }], closed: false }];
        }
        if name == "polyline" || name == "polygon" {
            let nums = number_tokens(a("points").unwrap_or(""));
            let mut pts: Vec<P> = Vec::new();
            let mut i = 0;
            while i + 1 < nums.len() {
                pts.push(P { x: nums[i], y: nums[i + 1] });
                i += 2;
            }
            if pts.len() < 2 {
                return Vec::new();
            }
            let start = pts[0];
            return vec![Sub { start, ops: pts[1..].iter().map(|&p| Op::L { p }).collect(), closed: name == "polygon" }];
        }
        Vec::new()
    }

    /// read.ts's shape: a shape element's fill, then its outline, as entities (the fill is moved after the outline
    /// when paint-order puts the stroke first).
    pub fn shape(&mut self, name: &str, el: &XmlNode, m: M, style: &CStyle, layer: &str) {
        if !style.visible {
            return;
        }
        let subs = self.geometry(name, el);
        if subs.is_empty() {
            return;
        }
        let ty = name.to_uppercase();
        let lin = lin_scale(m);
        let fill_start = self.entities.len();
        if name != "line" {
            let user_rings: Vec<Vec<P>> = subs.iter().map(|s| flatten(s)).collect();
            let refs: Vec<&[P]> = user_rings.iter().map(|r| r.as_slice()).collect();
            let bx = box_of(&refs);
            let fill = self.paint_of(&style.fill, &style.color, Some(&PaintGeo { m, bx }));
            if let Some(fill) = fill {
                let mut rings: Vec<Vec<P>> = user_rings
                    .iter()
                    .map(|r| r.iter().map(|p| apply_m(m, p.x, p.y)).collect::<Vec<P>>())
                    .filter(|r| r.len() >= 3)
                    .collect();
                if style.fill_rule == "evenodd" && rings.len() == 1 {
                    rings = even_odd_rings(&rings[0]);
                }
                if !rings.is_empty() {
                    if rings.len() > 1 && style.fill_rule == "nonzero" {
                        self.notes.add("nonzero fill drawn as even-odd");
                    }
                    let alpha = if fill.gradient.is_some() { 1.0 } else { fill.alpha };
                    let st = Style {
                        color: fill.rgb as f64,
                        weight: None,
                        line_type: Value::Null,
                        opacity: see_through(alpha * style.fill_opacity * style.opacity),
                        gradient: fill.gradient,
                    };
                    self.push_ent(&ty, layer, Shape::Fill { rings }, st);
                }
            }
        }

        let stroke = self.paint_of(&style.stroke, &style.color, None);
        let width = length_px(Some(&style.stroke_width), self.diag, self.em).unwrap_or(1.0);
        if let Some(stroke) = stroke {
            if width > 0.0 {
                let weight = width * lin * self.mm;
                let line_type = self.dash_of(&style.stroke_dash, lin).unwrap_or(Value::Null);
                let sty = Style {
                    color: stroke.rgb as f64,
                    weight: Some(weight),
                    line_type,
                    opacity: see_through(stroke.alpha * style.stroke_opacity * style.opacity),
                    gradient: None,
                };
                for sub in &subs {
                    if let Some(arc) = circle_arc(sub, m) {
                        self.push_ent(&ty, layer, Shape::Arc { center: arc.center, radius: arc.radius, start: arc.start, sweep: arc.sweep }, sty.clone());
                        continue;
                    }
                    let pts: Vec<P> = flatten(sub).iter().map(|p| apply_m(m, p.x, p.y)).collect();
                    if pts.len() >= 2 {
                        self.push_ent(&ty, layer, Shape::Polyline { points: pts, closed: sub.closed }, sty.clone());
                    }
                }
            }
        }

        // paint-order with the stroke first: the fill's entities move to after the stroke's, as the SVG paints them
        if stroke_first(&style.paint_order) && self.entities.len() > fill_start {
            let drawn = self.entities.split_off(fill_start);
            let (fills, rest): (Vec<Ent>, Vec<Ent>) = drawn.into_iter().partition(|e| e.is_fill());
            if !fills.is_empty() && !rest.is_empty() {
                self.notes.add("paint-order: stroke first");
            }
            self.entities.extend(rest);
            self.entities.extend(fills);
        }
    }

    /// read.ts's runs: the text runs of the element at `i`, each with its position and style (its own text, then each
    /// tspan, textPath or a child in order).
    pub fn runs(&mut self, i: usize, style: &CStyle) -> Vec<Run> {
        let el = self.doc.nodes[i];
        let vw = self.vb.w;
        let vh = self.vb.h;
        let em = self.em;
        let start = Pos {
            x: len(first_of(attr(el, "x")), vw, em, 0.0),
            y: len(first_of(attr(el, "y")), vh, em, 0.0),
            rot: rotate_of(attr(el, "rotate")),
        };
        let cur = Pos {
            x: start.x + len(first_of(attr(el, "dx")), vw, em, 0.0),
            y: start.y + len(first_of(attr(el, "dy")), vh, em, 0.0),
            rot: start.rot,
        };
        let mut out = Vec::new();
        self.walk_runs(i, style, cur, &mut out);
        out
    }

    fn walk_runs(&mut self, i: usize, st: &CStyle, pos: Pos, out: &mut Vec<Run>) {
        let node = self.doc.nodes[i];
        let own = collapse_ws(&node.text);
        if !own.is_empty() {
            out.push(Run { text: own, x: pos.x, y: pos.y, rotate: pos.rot, style: st.clone() });
        }
        let kids = self.doc.children[i].clone();
        for c in kids {
            let cnode = self.doc.nodes[c];
            let cn = local_of(&cnode.name);
            if cn != "tspan" && cn != "textPath" && cn != "a" {
                continue;
            }
            let decl = self.decl_of(c);
            let cs = self.style_of(st, &decl);
            if cn == "textPath" {
                self.notes.add("textPath (drawn flat, at its start)");
            }
            let mut p = pos;
            if attr(cnode, "x").is_some() {
                p.x = len(first_of(attr(cnode, "x")), self.vb.w, self.em, 0.0);
            }
            if attr(cnode, "y").is_some() {
                p.y = len(first_of(attr(cnode, "y")), self.vb.h, self.em, 0.0);
            }
            if attr(cnode, "rotate").is_some() {
                p.rot = rotate_of(attr(cnode, "rotate"));
            }
            p.x += len(first_of(attr(cnode, "dx")), self.vb.w, self.em, 0.0);
            p.y += len(first_of(attr(cnode, "dy")), self.vb.h, self.em, 0.0);
            if attr(cnode, "x").is_none() && attr(cnode, "y").is_none() {
                self.notes.add("text run placed without measuring its advance");
            }
            self.walk_runs(c, &cs, p, out);
        }
    }

    /// read.ts's text: one text entity per run that has a fill, in the drawing's units. `i` is the text element.
    pub fn text(&mut self, i: usize, m: M, style: &CStyle, layer: &str) {
        if !style.visible {
            return;
        }
        let lin = lin_scale(m);
        for run in self.runs(i, style) {
            if !run.style.visible {
                continue;
            }
            let Some(fill) = self.paint_of(&run.style.fill, &run.style.color, None) else {
                continue;
            };
            let at = apply_m(m, run.x, run.y);
            let r = run.rotate * PI / 180.0;
            let dir = apply_m(m, js::cos(r), js::sin(r));
            let dir_origin = apply_m(m, 0.0, 0.0);
            let turned = js::atan2(dir.y - dir_origin.y, dir.x - dir_origin.x) / DEG;
            let rotation = js::rem(js::rem(turned, 360.0) + 360.0, 360.0);
            let size = length_px(Some(&run.style.font_size), self.diag, self.em).unwrap_or(DEFAULT_FONT);
            let h_align: i32 = match run.style.anchor.as_str() {
                "middle" => 2,
                "end" => 3,
                _ => 1,
            };
            let height = size * lin * CAP_HEIGHT;
            let st = Style {
                color: fill.rgb as f64,
                weight: None,
                line_type: Value::Null,
                opacity: see_through(fill.alpha * run.style.fill_opacity * run.style.opacity),
                gradient: None,
            };
            self.push_ent("TEXT", layer, Shape::Text { at, text: run.text, height, rotation, h_align, v_align: 2 }, st);
        }
    }
}

/// The shapes of a document as read.ts's shapesTable gives them: every element in document order (a text element's
/// runs and not its children), each drawn with the style it cascades to, in a viewport of 300 by 150. Returns the
/// entities in the order they were pushed, and the notes.
pub fn shapes_table(text: &str) -> Result<(Vec<Value>, Counts), String> {
    let mut notes = Counts::default();
    let root = read_root(text, &mut notes)?;
    let mut r = set_up(&root, notes);
    r.vb = ViewBox { x: 0.0, y: 0.0, w: 300.0, h: 150.0 };
    r.diag = js::hypot(&[300.0, 150.0]) / std::f64::consts::SQRT_2;
    walk_shapes(&mut r, 0, ID, &initial_style());
    let entities = r.entities.iter().map(ent_value).collect();
    Ok((entities, r.notes))
}

fn walk_shapes(r: &mut Reader, i: usize, parent_m: M, parent: &CStyle) {
    let node = r.doc.nodes[i];
    let decl = r.decl_of(i);
    let style = r.style_of(parent, &decl);
    let m = mul(parent_m, parse_transform(attr(node, "transform")));
    let name = local_of(&node.name).to_string();
    if name == "text" {
        r.text(i, m, &style, "0");
        return;
    }
    r.shape(&name, node, m, &style, "0");
    let kids = r.doc.children[i].clone();
    for c in kids {
        walk_shapes(r, c, m, &style);
    }
}
