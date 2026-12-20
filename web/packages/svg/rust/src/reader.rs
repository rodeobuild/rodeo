//! The reader's document and style code of read.ts (setUp, class Reader: declOf, styleOf, paintOf, paintServer,
//! gradientAttr, gradientOf, stopsFor, stopsOf, dashOf), step for step. The document is an arena in document order:
//! each element is an index, with its parent, its children and its id (the first element with an id keeps it, as
//! read.ts's `ids` does). `em` is the element's font size in px that read.ts keeps in a module variable.

use crate::colour::{parse_color, Colour, Rgba};
use crate::css::{self, Counts, Rule};
use crate::geom::{apply_m, mul, parse_transform, Bx, ViewBox, ID, M, P};
use crate::units::{fraction, len, length_px};
use rodeo_codecs::xml::{attr, parse_xml, XmlNode};
use rodeo_format::{js, Obj, Value};
use std::collections::HashMap;

pub const MM_PER_PX: f64 = 25.4 / 96.0;
pub const DEFAULT_FONT: f64 = 16.0;
pub const MAX_HREF: usize = 8;
pub const MAX_DEPTH: usize = 200;

/// The presentation attributes, read below the sheet and the style attribute (PRESENTATION in read.ts).
pub const PRESENTATION: &[&str] = &[
    "fill", "fill-rule", "fill-opacity", "stroke", "stroke-width", "stroke-opacity", "stroke-dasharray", "stroke-dashoffset",
    "opacity", "visibility", "display", "color", "font-size", "text-anchor", "font-family", "clip-path", "mask", "filter",
    "marker-start", "marker-mid", "marker-end", "stop-color", "stop-opacity", "paint-order", "clip-rule",
];

/// A computed style (read.ts's CStyle).
#[derive(Clone, Debug, PartialEq)]
pub struct CStyle {
    pub fill: String,
    pub fill_rule: String,
    pub fill_opacity: f64,
    pub stroke: String,
    pub stroke_width: String,
    pub stroke_opacity: f64,
    pub stroke_dash: String,
    pub color: String,
    pub visible: bool,
    pub font_size: String,
    pub anchor: String,
    pub opacity: f64,
    pub paint_order: String,
}

/// read.ts's INITIAL style.
pub fn initial_style() -> CStyle {
    CStyle {
        fill: "black".into(),
        fill_rule: "nonzero".into(),
        fill_opacity: 1.0,
        stroke: "none".into(),
        stroke_width: "1".into(),
        stroke_opacity: 1.0,
        stroke_dash: "none".into(),
        color: "black".into(),
        visible: true,
        font_size: "16".into(),
        anchor: "start".into(),
        opacity: 1.0,
        paint_order: "normal".into(),
    }
}

/// The declarations of an element, in a Map's order: a name set again keeps its place.
pub type Decls = Vec<(String, String)>;

fn decl_set(m: &mut Decls, k: &str, v: &str) {
    match m.iter_mut().find(|(n, _)| n == k) {
        Some(e) => e.1 = v.to_string(),
        None => m.push((k.to_string(), v.to_string())),
    }
}

pub fn decl_get<'d>(m: &'d Decls, k: &str) -> Option<&'d str> {
    m.iter().find(|(n, _)| n == k).map(|(_, v)| v.as_str())
}

/// A colour of a gradient stop: its colour and alpha, with the stop's opacity over it.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct GStop {
    pub offset: f64,
    pub rgb: u32,
    pub alpha: f64,
}

/// A paint: its colour and alpha, whether it is an approximation, and the gradient it is laid as, if any.
#[derive(Clone, Debug, PartialEq)]
pub struct Paint {
    pub rgb: u32,
    pub alpha: f64,
    pub approx: bool,
    pub gradient: Option<Value>,
}

/// The shape a fill is painted on: the matrix to the drawing and its box in its own space.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct PaintGeo {
    pub m: M,
    pub bx: Option<Bx>,
}

/// What gradientOf gives: a laid gradient, "none" (draws nothing), "last" (the last stop's colour) or null (keep the middle).
pub enum GradRes {
    Laid(Value),
    None,
    Last,
    Null,
}

/// The document: each element as an index in document order, with its parent, children and id.
pub struct Doc<'a> {
    pub nodes: Vec<&'a XmlNode>,
    pub parent: Vec<Option<usize>>,
    pub children: Vec<Vec<usize>>,
    pub ids: HashMap<&'a str, usize>,
}

impl<'a> Doc<'a> {
    /// The arena of a document, in the order read.ts's setUp walks it (depth first, a node before its children).
    pub fn new(root: &'a XmlNode) -> Doc<'a> {
        let mut doc = Doc { nodes: Vec::new(), parent: Vec::new(), children: Vec::new(), ids: HashMap::new() };
        let mut stack: Vec<(&'a XmlNode, Option<usize>)> = vec![(root, None)];
        while let Some((n, p)) = stack.pop() {
            let i = doc.nodes.len();
            doc.nodes.push(n);
            doc.parent.push(p);
            doc.children.push(Vec::new());
            if let Some(pi) = p {
                doc.children[pi].push(i);
            }
            if let Some(id) = attr(n, "id") {
                doc.ids.entry(id).or_insert(i);
            }
            for c in n.children.iter().rev() {
                stack.push((c, Some(i)));
            }
        }
        doc
    }

    /// The ancestors of element i, the root first (what selectors match against).
    pub fn ancestors(&self, i: usize) -> Vec<&'a XmlNode> {
        let mut out = Vec::new();
        let mut p = self.parent[i];
        while let Some(pi) = p {
            out.push(self.nodes[pi]);
            p = self.parent[pi];
        }
        out.reverse();
        out
    }
}

/// The reader's state (class Reader in read.ts).
pub struct Reader<'a> {
    pub doc: Doc<'a>,
    pub rules: Vec<Rule>,
    pub notes: Counts,
    pub skipped: Counts,
    pub missing: Vec<String>,
    pub vb: ViewBox,
    pub diag: f64,
    pub mm: f64,
    pub em: f64,
    /// out.entities: the drawing's entities, in the order they are pushed
    pub entities: Vec<crate::shapes::Ent>,
    /// the pictures given beside the SVG, by upper-case base name
    pub images: std::collections::HashMap<String, Vec<u8>>,
}

/// The reader's setup (setUp in read.ts) on a parsed root: the entities are expanded in the text, which the caller
/// does with css::expand_entities before parsing; this reads the sheets and the document's ids and parents.
pub fn set_up<'a>(root: &'a XmlNode, mut notes: Counts) -> Reader<'a> {
    let doc = Doc::new(root);
    let mut sheet = String::new();
    let mut sheets: Vec<&str> = Vec::new();
    collect_style(root, &mut sheets);
    for (k, s) in sheets.iter().enumerate() {
        if k > 0 {
            sheet.push('\n');
        }
        sheet.push_str(s);
    }
    let rules = css::parse_sheet(&sheet, &mut notes);
    Reader {
        doc,
        rules,
        notes,
        skipped: Counts::default(),
        missing: Vec::new(),
        vb: ViewBox { x: 0.0, y: 0.0, w: 300.0, h: 150.0 },
        diag: 0.0,
        mm: MM_PER_PX,
        em: DEFAULT_FONT,
        entities: Vec::new(),
        images: std::collections::HashMap::new(),
    }
}

/// The root of an SVG text, as setUp reads it: the byte order mark is dropped, the DOCTYPE's entities are expanded
/// (their notes go to `notes`), and the text is parsed. Errors with read.ts's messages when it is not XML or the root
/// is not svg.
pub fn read_root(text: &str, notes: &mut Counts) -> Result<XmlNode, String> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let src = css::expand_entities(text, notes)?;
    let root = parse_xml(&src).map_err(|_| "not an SVG file: it does not read as XML".to_string())?;
    let root_name = css::local_of(&root.name);
    if root_name != "svg" || (root.name.contains(':') && root.name.split(':').next() != Some("svg")) {
        return Err(format!("not an SVG file: the root element is <{}>, not <svg>", root.name));
    }
    Ok(root)
}

/// The text of every <style> element in the document, in document order (findAll(root, "style")).
fn collect_style<'a>(n: &'a XmlNode, out: &mut Vec<&'a str>) {
    if n.name == "style" {
        out.push(&n.text);
    }
    for c in &n.children {
        collect_style(c, out);
    }
}

impl<'a> Reader<'a> {
    fn node(&self, i: usize) -> &'a XmlNode {
        self.doc.nodes[i]
    }

    fn note(&mut self, what: &str) {
        self.notes.add(what);
    }

    /// The element's declarations: presentation attributes, then sheet rules in order, then its style attribute.
    pub fn decl_of(&self, i: usize) -> Decls {
        let el = self.node(i);
        let mut m: Decls = Vec::new();
        for &p in PRESENTATION {
            if let Some(v) = attr(el, p) {
                decl_set(&mut m, p, js::trim(v));
            }
        }
        let anc = self.doc.ancestors(i);
        for r in &self.rules {
            if !css::matches_complex(&r.selector, el, &anc) {
                continue;
            }
            for (k, v) in &r.decls {
                decl_set(&mut m, k, v);
            }
        }
        if let Some(s) = attr(el, "style") {
            if !s.is_empty() {
                for (k, v) in css::parse_decls(s) {
                    decl_set(&mut m, &k, &v);
                }
            }
        }
        m.retain(|e| e.1 != "inherit");
        m
    }

    /// The computed style of an element: its declarations over its parent's inherited values.
    pub fn style_of(&self, parent: &CStyle, decl: &Decls) -> CStyle {
        let diag = self.diag;
        let em = self.em;
        let pick_str = |name: &str, ok: &dyn Fn(&str) -> Option<String>, def: &str| -> String {
            match decl_get(decl, name) {
                None => def.to_string(),
                Some(v) => ok(v).unwrap_or_else(|| def.to_string()),
            }
        };
        let pick_num = |name: &str, def: f64| -> f64 { decl_get(decl, name).and_then(|v| fraction(Some(v))).unwrap_or(def) };
        let paint_ok = |v: &str| -> Option<String> { (v == "none" || v.starts_with("url(") || parse_color(v).is_some()).then(|| v.to_string()) };
        let color_ok = |v: &str| -> Option<String> { parse_color(v).map(|_| v.to_string()) };
        let length_ok = |v: &str| -> Option<String> { length_px(Some(v), diag, em).map(|_| v.to_string()) };
        let visibility = decl_get(decl, "visibility");
        let visible = match visibility {
            None => parent.visible,
            Some("visible") => true,
            Some("hidden") | Some("collapse") => false,
            Some(_) => parent.visible,
        };
        CStyle {
            fill: pick_str("fill", &paint_ok, &parent.fill),
            fill_rule: pick_str("fill-rule", &|v: &str| (v == "evenodd" || v == "nonzero").then(|| v.to_string()), &parent.fill_rule),
            fill_opacity: pick_num("fill-opacity", parent.fill_opacity),
            stroke: pick_str("stroke", &paint_ok, &parent.stroke),
            stroke_width: pick_str("stroke-width", &length_ok, &parent.stroke_width),
            stroke_opacity: pick_num("stroke-opacity", parent.stroke_opacity),
            stroke_dash: pick_str("stroke-dasharray", &|v: &str| Some(v.to_string()), &parent.stroke_dash),
            color: pick_str("color", &color_ok, &parent.color),
            visible,
            font_size: pick_str("font-size", &length_ok, &parent.font_size),
            anchor: pick_str("text-anchor", &|v: &str| (v == "start" || v == "middle" || v == "end").then(|| v.to_string()), &parent.anchor),
            paint_order: pick_str("paint-order", &|v: &str| paint_order_ok(v), &parent.paint_order),
            // a group's opacity is carried down onto what it holds
            opacity: pick_num("opacity", 1.0) * parent.opacity,
        }
    }

    /// A paint as colour and alpha, or None for none or for a paint that draws nothing here.
    pub fn paint_of(&mut self, raw: &str, color_raw: &str, geo: Option<&PaintGeo>) -> Option<Paint> {
        let v = js::trim(raw);
        if v == "none" {
            return None;
        }
        if let Some((name, rest)) = url_paint(v) {
            if let Some(got) = self.paint_server(name, geo) {
                return Some(got);
            }
            return if rest.is_empty() { None } else { self.paint_of(rest, color_raw, geo) };
        }
        match parse_color(v) {
            Some(Colour::Current) => self.paint_of(color_raw, "black", geo),
            Some(Colour::Rgba(c)) => Some(Paint { rgb: c.rgb, alpha: c.alpha, approx: false, gradient: None }),
            None => None,
        }
    }

    /// A paint server as a paint (see read.ts paintServer).
    pub fn paint_server(&mut self, id: &str, geo: Option<&PaintGeo>) -> Option<Paint> {
        let Some(&gi) = self.doc.ids.get(id) else {
            self.note("paint server not found (not drawn)");
            return None;
        };
        let g = self.node(gi);
        let name = crate::css::local_of(&g.name);
        if name == "pattern" {
            self.note("pattern fill (not drawn)");
            return None;
        }
        if name != "linearGradient" && name != "radialGradient" {
            self.note("paint server not found (not drawn)");
            return None;
        }
        let stops = self.stops_of(gi, 0);
        if stops.is_empty() {
            return None;
        }
        if stops.len() == 1 {
            return Some(Paint { rgb: stops[0].rgb, alpha: stops[0].alpha, approx: false, gradient: None });
        }
        let mut best = stops[0];
        for s in &stops {
            if (s.offset - 0.5).abs() < (best.offset - 0.5).abs() {
                best = *s;
            }
        }
        let middle = Paint { rgb: best.rgb, alpha: best.alpha, approx: true, gradient: None };
        let Some(geo) = geo else {
            self.note("gradient on a stroke or text (middle stop)");
            return Some(middle);
        };
        let laid = self.gradient_of(gi, name, &stops, geo);
        match laid {
            GradRes::None => None,
            GradRes::Last => {
                let last = stops[stops.len() - 1];
                Some(Paint { rgb: last.rgb, alpha: last.alpha, approx: false, gradient: None })
            }
            GradRes::Laid(v) => {
                self.note("gradient fill (laid as a gradient)");
                Some(Paint { rgb: best.rgb, alpha: 1.0, approx: false, gradient: Some(v) })
            }
            GradRes::Null => {
                self.note("gradient fill (middle stop)");
                Some(middle)
            }
        }
    }

    /// An attribute of a gradient, followed through its href chain (geometry only through gradients of the same kind).
    pub fn gradient_attr(&self, g: usize, key: &str, kind: Option<&str>, depth: usize) -> Option<&'a str> {
        let el = self.node(g);
        if let Some(v) = attr(el, key) {
            return Some(v);
        }
        let href = attr(el, "href").or_else(|| attr(el, "xlink:href"))?;
        let next = self.doc.ids.get(href.strip_prefix('#')?)?;
        if depth >= MAX_HREF {
            return None;
        }
        let next_name = css::local_of(&self.node(*next).name);
        if next_name != "linearGradient" && next_name != "radialGradient" {
            return None;
        }
        if let Some(k) = kind {
            if next_name != k {
                return None;
            }
        }
        self.gradient_attr(*next, key, kind, depth + 1)
    }

    /// A gradient fill laid as a Rodeo gradient (see read.ts gradientOf).
    pub fn gradient_of(&mut self, g: usize, name: &str, stops: &[GStop], geo: &PaintGeo) -> GradRes {
        let bbox = self.gradient_attr(g, "gradientUnits", None, 0) != Some("userSpaceOnUse");
        let spread = self.gradient_attr(g, "spreadMethod", None, 0).unwrap_or("pad");
        if spread != "pad" {
            self.note("gradient spreadMethod reflect or repeat (padded)");
        }
        let bx = geo.bx;
        if bbox {
            match bx {
                None => return GradRes::None,
                Some(b) if !(b.x1 > b.x0) || !(b.y1 > b.y0) => return GradRes::None,
                _ => {}
            }
        }
        let gt = parse_transform(self.gradient_attr(g, "gradientTransform", None, 0));
        let box_m: M = match (bbox, bx) {
            (true, Some(b)) => [b.x1 - b.x0, 0.0, 0.0, b.y1 - b.y0, b.x0, b.y0],
            _ => ID,
        };
        let to_drawing = mul(geo.m, mul(box_m, gt));
        let at = |x: f64, y: f64| apply_m(to_drawing, x, y);
        let (vw, vh, diag, em) = (self.vb.w, self.vb.h, self.diag, self.em);
        let coord = |raw: Option<&str>, axis: char, def: &str| -> f64 {
            let r = raw.unwrap_or(def);
            if bbox {
                fraction(Some(r)).unwrap_or_else(|| fraction(Some(def)).unwrap_or(0.0))
            } else {
                len(Some(r), if axis == 'x' { vw } else if axis == 'y' { vh } else { diag }, em, 0.0)
            }
        };
        let stops_v = self.stops_for(stops);
        if name == "linearGradient" {
            let x1 = coord(self.gradient_attr(g, "x1", Some("linearGradient"), 0), 'x', "0%");
            let y1 = coord(self.gradient_attr(g, "y1", Some("linearGradient"), 0), 'y', "0%");
            let x2 = coord(self.gradient_attr(g, "x2", Some("linearGradient"), 0), 'x', "100%");
            let y2 = coord(self.gradient_attr(g, "y2", Some("linearGradient"), 0), 'y', "0%");
            let p1 = at(x1, y1);
            let p2 = at(x2, y2);
            let l = js::hypot2(p2.x - p1.x, p2.y - p1.y);
            if !(l > 0.0) {
                return GradRes::Last;
            }
            let v = P { x: p1.x - (p2.y - p1.y), y: p1.y + (p2.x - p1.x) };
            return GradRes::Laid(gradient_value("Linear gradient", stops_v, p1, p2, v, 1));
        }
        let cx = coord(self.gradient_attr(g, "cx", Some("radialGradient"), 0), 'x', "50%");
        let cy = coord(self.gradient_attr(g, "cy", Some("radialGradient"), 0), 'y', "50%");
        let r = coord(self.gradient_attr(g, "r", Some("radialGradient"), 0), 'd', "50%");
        let fx = self.gradient_attr(g, "fx", Some("radialGradient"), 0);
        let fy = self.gradient_attr(g, "fy", Some("radialGradient"), 0);
        if r < 0.0 {
            return GradRes::None;
        }
        if !(r > 0.0) {
            return GradRes::Last;
        }
        if (fx.is_some() && coord(fx, 'x', "50%") != cx) || (fy.is_some() && coord(fy, 'y', "50%") != cy) {
            self.note("radial gradient focal point (not drawn: its centre is used)");
        }
        let c = at(cx, cy);
        let ex = at(cx + r, cy);
        let ey = at(cx, cy + r);
        let rx = js::hypot2(ex.x - c.x, ex.y - c.y);
        let ry = js::hypot2(ey.x - c.x, ey.y - c.y);
        if (rx - ry).abs() > 1e-9 * js::max(rx, ry) {
            self.note("elliptical radial gradient (drawn as a circle of its x radius)");
        }
        GradRes::Laid(gradient_value("Radial gradient", stops_v, c, ex, ey, 2))
    }

    /// The stops as a Rodeo gradient's: offsets in order, colour as #rrggbb, opacity as the stop's alpha.
    pub fn stops_for(&self, stops: &[GStop]) -> Vec<Value> {
        let mut prev = 0.0f64;
        stops
            .iter()
            .map(|st| {
                prev = js::max(prev, st.offset);
                Value::from(
                    Obj::new()
                        .set("at", prev)
                        .set("color", format!("#{:06x}", st.rgb))
                        .set("opacity", st.alpha)
                        .set("midpoint", 0.5),
                )
            })
            .collect()
    }

    /// The stops of a gradient, following its href to a gradient that holds them.
    pub fn stops_of(&mut self, g: usize, depth: usize) -> Vec<GStop> {
        let own: Vec<usize> = self.doc.children[g]
            .iter()
            .copied()
            .filter(|&c| css::local_of(&self.node(c).name) == "stop")
            .collect();
        if own.is_empty() && depth < MAX_HREF {
            let el = self.node(g);
            if let Some(href) = attr(el, "href").or_else(|| attr(el, "xlink:href")) {
                if let Some(next) = href.strip_prefix('#').and_then(|h| self.doc.ids.get(h).copied()) {
                    return self.stops_of(next, depth + 1);
                }
            }
        }
        let mut out = Vec::with_capacity(own.len());
        for s in own {
            let d = self.decl_of(s);
            let rgba = match decl_get(&d, "stop-color").map_or(parse_color("black"), parse_color) {
                Some(Colour::Rgba(c)) => c,
                _ => Rgba { rgb: 0, alpha: 1.0 },
            };
            let offset = fraction(attr(self.node(s), "offset")).unwrap_or(0.0);
            let alpha = rgba.alpha * fraction(decl_get(&d, "stop-opacity")).unwrap_or(1.0);
            out.push(GStop { offset, rgb: rgba.rgb, alpha });
        }
        out
    }

    /// The line type for a stroke's dash list, in the drawing's units; None when solid.
    pub fn dash_of(&self, raw: &str, lin: f64) -> Option<Value> {
        if raw == "none" || raw.is_empty() {
            return None;
        }
        let mut nums = Vec::new();
        for p in raw.split(|c: char| c == ',' || js::is_space(c)).filter(|p| !p.is_empty()) {
            let v = length_px(Some(p), self.diag, self.em)?;
            if v < 0.0 {
                return None;
            }
            nums.push(v);
        }
        if nums.iter().fold(0.0, |a, b| a + b) <= 0.0 {
            return None;
        }
        let all: Vec<f64> = if nums.len() % 2 == 1 { nums.iter().chain(nums.iter()).copied().collect() } else { nums };
        let mut dashes = Vec::new();
        let mut i = 0;
        while i < all.len() {
            dashes.push(all[i] * lin);
            dashes.push(-all.get(i + 1).copied().unwrap_or(f64::NAN) * lin);
            i += 2;
        }
        Some(Value::from(Obj::new().set("name", "SVG dash").set("dashes", dashes)))
    }
}

/// paintOrderOk: "normal", or fill, stroke and markers each once, in any order.
pub fn paint_order_ok(v: &str) -> Option<String> {
    if v == "normal" {
        return Some(v.to_string());
    }
    let words = js::split_ws(v);
    let valid = words.iter().all(|w| *w == "fill" || *w == "stroke" || *w == "markers");
    let mut uniq = words.clone();
    uniq.sort();
    uniq.dedup();
    (valid && uniq.len() == words.len()).then(|| v.to_string())
}

/// The url(#id) form of a paint: its id and what follows the `)` (the regex `^url\(\s*['"]?#([^'")\s]+)['"]?\s*\)\s*(.*)$`,
/// /i on `url`). None for any other text, or a rest with a line break in it.
pub fn url_paint(v: &str) -> Option<(&str, &str)> {
    v.get(..4).filter(|p| p.eq_ignore_ascii_case("url("))?;
    let b = v.as_bytes();
    let mut i = skip_space(b, 4);
    if i < b.len() && (b[i] == b'\'' || b[i] == b'"') {
        i += 1;
    }
    if i >= b.len() || b[i] != b'#' {
        return None;
    }
    i += 1;
    let name_from = i;
    while i < b.len() && !matches!(b[i], b'\'' | b'"' | b')') && js::space_at(b, i) == 0 {
        i += 1;
    }
    if i == name_from {
        return None;
    }
    let name = &v[name_from..i];
    if i < b.len() && (b[i] == b'\'' || b[i] == b'"') {
        i += 1;
    }
    i = skip_space(b, i);
    if i >= b.len() || b[i] != b')' {
        return None;
    }
    i += 1;
    i = skip_space(b, i);
    let tail = &v[i..];
    if tail.chars().any(|c| matches!(c, '\n' | '\r' | '\u{2028}' | '\u{2029}')) {
        return None;
    }
    Some((name, tail))
}

fn skip_space(b: &[u8], mut i: usize) -> usize {
    while i < b.len() {
        let n = js::space_at(b, i);
        if n == 0 {
            break;
        }
        i += n;
    }
    i
}

fn gradient_value(name: &str, stops: Vec<Value>, origin: P, u: P, v: P, shape: i32) -> Value {
    Value::from(
        Obj::new()
            .set("name", name)
            .set("stops", stops)
            .set(
                "map",
                Obj::new()
                    .set("origin", pt(origin))
                    .set("u", pt(u))
                    .set("v", pt(v))
                    .set("shape", shape),
            ),
    )
}

fn pt(p: P) -> Value {
    Value::from(Obj::new().set("x", p.x).set("y", p.y))
}

/// A computed style as read.ts's object, keys in the order styleOf sets them.
pub fn style_value(c: &CStyle) -> Value {
    Value::from(
        Obj::new()
            .set("fill", c.fill.as_str())
            .set("fillRule", c.fill_rule.as_str())
            .set("fillOpacity", c.fill_opacity)
            .set("stroke", c.stroke.as_str())
            .set("strokeWidth", c.stroke_width.as_str())
            .set("strokeOpacity", c.stroke_opacity)
            .set("strokeDash", c.stroke_dash.as_str())
            .set("color", c.color.as_str())
            .set("visible", c.visible)
            .set("fontSize", c.font_size.as_str())
            .set("anchor", c.anchor.as_str())
            .set("paintOrder", c.paint_order.as_str())
            .set("opacity", c.opacity),
    )
}

/// A paint as read.ts's object (rgb, alpha, approx, and the gradient it is laid as, when it is one), or null.
pub fn paint_value(p: Option<Paint>) -> Value {
    match p {
        None => Value::Null,
        Some(p) => {
            let o = Obj::new().set("rgb", p.rgb as f64).set("alpha", p.alpha).set("approx", p.approx);
            match p.gradient {
                Some(g) => Value::from(o.set("gradient", g)),
                None => Value::from(o),
            }
        }
    }
}
