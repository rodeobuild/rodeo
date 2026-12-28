//! dwfXps.ts in Rust: the affine helpers, the XPS mini-language (parsePathData, its arcs), colours and matrices, and the walk
//! over one FixedPage (readXpsPage). Step for step, so the same entities, counts and numbers.

use crate::model::{count, p_value, Affine, Ent, Shape, Skipped, Style, P};
use rodeo_codecs::xml::{attr, XmlNode};
use rodeo_format::wasm::{encoded, le_bytes};
use rodeo_format::{js, Obj, Value};

pub const IDENTITY: Affine = [1.0, 0.0, 0.0, 1.0, 0.0, 0.0];

/// The map that applies `b` first and then `a`.
pub fn mul_affine(a: Affine, b: Affine) -> Affine {
    [
        a[0] * b[0] + a[2] * b[1],
        a[1] * b[0] + a[3] * b[1],
        a[0] * b[2] + a[2] * b[3],
        a[1] * b[2] + a[3] * b[3],
        a[0] * b[4] + a[2] * b[5] + a[4],
        a[1] * b[4] + a[3] * b[5] + a[5],
    ]
}

pub fn apply_affine(m: Affine, p: P) -> P {
    P { x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] }
}

/// The mean stretch of a map: the square root of its determinant's size.
pub fn affine_scale(m: Affine) -> f64 {
    (m[0] * m[3] - m[1] * m[2]).abs().sqrt()
}

/// A sub-path read flat: its points' x, y in one list (xy), and per sub-path its point count and whether it was closed.
/// Sub-paths of fewer than two points are left out, as dwfXps.ts's parsePathData leaves them out.
pub struct FlatPath {
    pub counts: Vec<u32>,
    pub closed: Vec<u8>,
    pub xy: Vec<f64>,
    pub even_odd: bool,
    pub unknown: usize,
}

/// The XPS mini-language's sub-paths as objects (parse_path_data's callers: drawing and operation 2).
pub struct PathData {
    pub subpaths: Vec<SubPath>,
    pub even_odd: bool,
    pub unknown: usize,
}

/// A sub-path: its points and whether it was closed (Z).
#[derive(Clone, Debug)]
pub struct SubPath {
    pub pts: Vec<P>,
    pub closed: bool,
}

/// parsePathData: the sub-paths as objects, the same subpaths as dwfXps.ts's parsePathData (curves and arcs sampled).
pub fn parse_path_data(data: &str) -> PathData {
    let f = parse_path_flat(data);
    let mut subpaths = Vec::with_capacity(f.counts.len());
    let mut at = 0usize;
    for (n, closed) in f.counts.iter().zip(f.closed.iter()) {
        let n = *n as usize;
        let pts = (at..at + n).map(|i| P { x: f.xy[2 * i], y: f.xy[2 * i + 1] }).collect();
        subpaths.push(SubPath { pts, closed: *closed == 1 });
        at += n;
    }
    PathData { subpaths, even_odd: f.even_odd, unknown: f.unknown }
}

/// parsePathData read flat: the same sub-paths and points in the same order, with no object per sub-path or point.
pub fn parse_path_flat(data: &str) -> FlatPath {
    let mut p = PathParser::new(data);
    p.run();
    p.finish()
}

/// The powers of ten a fast decimal may multiply or divide by: each is exact as a double.
const P10: [f64; 23] = [
    1e0, 1e1, 1e2, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9, 1e10, 1e11, 1e12, 1e13, 1e14, 1e15, 1e16, 1e17, 1e18, 1e19, 1e20, 1e21, 1e22,
];

/// The end of the number at byte i, read as jsx.rs's number_end reads it from chars: its text is ASCII.
fn number_end_bytes(d: &[u8], i: usize) -> Option<usize> {
    let n = d.len();
    let digit = |j: usize| j < n && d[j].is_ascii_digit();
    let mut j = i;
    if j < n && (d[j] == b'+' || d[j] == b'-') {
        j += 1;
    }
    if digit(j) {
        while digit(j) {
            j += 1;
        }
        if j < n && d[j] == b'.' {
            j += 1;
            while digit(j) {
                j += 1;
            }
        }
    } else if j < n && d[j] == b'.' && digit(j + 1) {
        j += 1;
        while digit(j) {
            j += 1;
        }
    } else {
        return None;
    }
    if j < n && (d[j] == b'e' || d[j] == b'E') {
        let mut k = j + 1;
        if k < n && (d[k] == b'+' || d[k] == b'-') {
            k += 1;
        }
        if digit(k) {
            while digit(k) {
                k += 1;
            }
            j = k;
        }
    }
    Some(j)
}

/// Number(t) for a decimal literal t (as number_end_bytes reads it), to the bit. A literal of at most 15 significant
/// digits whose power of ten is within 22 is one exact multiplication or division by an exact power of ten: the one
/// correctly rounded result, which is what Number gives. Anything else goes to js::to_number.
fn decimal(t: &[u8]) -> f64 {
    match fast_decimal(t) {
        Some(v) => v,
        None => js::to_number(std::str::from_utf8(t).unwrap_or("")),
    }
}

fn fast_decimal(t: &[u8]) -> Option<f64> {
    let neg = t.first() == Some(&b'-');
    let mut i = usize::from(matches!(t.first(), Some(b'+') | Some(b'-')));
    let mut m: u64 = 0;
    let mut sig = 0u32;
    let mut frac = 0i32;
    let mut seen_dot = false;
    while i < t.len() {
        let b = t[i];
        if b.is_ascii_digit() {
            if seen_dot {
                frac += 1;
            }
            if m != 0 || b != b'0' {
                if sig >= 15 {
                    return None;
                }
                m = m * 10 + u64::from(b - b'0');
                sig += 1;
            }
        } else if b == b'.' && !seen_dot {
            seen_dot = true;
        } else if b == b'e' || b == b'E' {
            break;
        } else {
            return None;
        }
        i += 1;
    }
    let mut exp: i32 = 0;
    if i < t.len() {
        i += 1;
        let eneg = t.get(i) == Some(&b'-');
        if matches!(t.get(i), Some(b'+') | Some(b'-')) {
            i += 1;
        }
        let start = i;
        while i < t.len() {
            let b = t[i];
            if !b.is_ascii_digit() || exp > 100_000 {
                return None;
            }
            exp = exp * 10 + i32::from(b - b'0');
            i += 1;
        }
        if i == start {
            return None;
        }
        if eneg {
            exp = -exp;
        }
    }
    if m == 0 {
        return Some(if neg { -0.0 } else { 0.0 });
    }
    let e10 = exp - frac;
    if !(-22..=22).contains(&e10) {
        return None;
    }
    let v = if e10 >= 0 { m as f64 * P10[e10 as usize] } else { m as f64 / P10[(-e10) as usize] };
    Some(if neg { -v } else { v })
}

/// An SVG-style elliptical arc sampled after `from`, ending at `to` (ECMA-388 and SVG F.6).
fn arc_points(from: P, to: P, rx0: f64, ry0: f64, angle_deg: f64, large: bool, sweep: bool) -> Vec<P> {
    if rx0 == 0.0 || ry0 == 0.0 || (from.x == to.x && from.y == to.y) {
        return vec![to];
    }
    let phi = (angle_deg * std::f64::consts::PI) / 180.0;
    let cp = js::cos(phi);
    let sp = js::sin(phi);
    let dx = (from.x - to.x) / 2.0;
    let dy = (from.y - to.y) / 2.0;
    let x1 = cp * dx + sp * dy;
    let y1 = -sp * dx + cp * dy;
    let mut rx = rx0;
    let mut ry = ry0;
    let lam = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
    if lam > 1.0 {
        rx *= lam.sqrt();
        ry *= lam.sqrt();
    }
    let num = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1;
    let den = rx * rx * y1 * y1 + ry * ry * x1 * x1;
    let coef = (if large == sweep { -1.0 } else { 1.0 }) * js::max(0.0, num / den).sqrt();
    let cx1 = (coef * rx * y1) / ry;
    let cy1 = (coef * -ry * x1) / rx;
    let cx = cp * cx1 - sp * cy1 + (from.x + to.x) / 2.0;
    let cy = sp * cx1 + cp * cy1 + (from.y + to.y) / 2.0;
    let ang = |ux: f64, uy: f64, vx: f64, vy: f64| js::atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    let t1 = ang(1.0, 0.0, (x1 - cx1) / rx, (y1 - cy1) / ry);
    let mut dt = ang((x1 - cx1) / rx, (y1 - cy1) / ry, (-x1 - cx1) / rx, (-y1 - cy1) / ry);
    if !sweep && dt > 0.0 {
        dt -= 2.0 * std::f64::consts::PI;
    } else if sweep && dt < 0.0 {
        dt += 2.0 * std::f64::consts::PI;
    }
    let steps = js::min(1024.0, js::max(4.0, ((dt.abs() * js::min(js::max(rx, ry), 1e6)) / 2.0).ceil()));
    let mut pts = Vec::new();
    let mut k = 1.0;
    while k <= steps {
        let t = t1 + (dt * k) / steps;
        let x = rx * js::cos(t);
        let y = ry * js::sin(t);
        pts.push(P { x: cp * x - sp * y + cx, y: sp * x + cp * y + cy });
        k += 1.0;
    }
    if let Some(last) = pts.last_mut() {
        *last = to;
    }
    pts
}

/// The walk of one path's data. Points go straight into `xy`; a sub-path is the run of points from its first one, which
/// is the current sub-path while `open`, so no list of points is kept per sub-path.
struct PathParser<'a> {
    s: &'a str,
    d: &'a [u8],
    pos: usize,
    xy: Vec<f64>,
    /// each sub-path's first point (an index into xy's pairs), in order
    starts: Vec<usize>,
    /// each sub-path's closed flag (Z), as 1 or 0
    closed: Vec<u8>,
    /// whether the last sub-path is still being drawn (the current one)
    open: bool,
    last: P,
    start: P,
    last_ctrl: Option<P>,
    last_cmd: char,
    even_odd: bool,
    unknown: usize,
    /// (mt ** 3, t ** 3) for the 12 samples of a cubic curve, once per parse
    pow3: Option<[(f64, f64); 12]>,
}

impl<'a> PathParser<'a> {
    fn new(s: &'a str) -> PathParser<'a> {
        PathParser {
            s,
            d: s.as_bytes(),
            pos: 0,
            xy: Vec::with_capacity(s.len()),
            starts: Vec::new(),
            closed: Vec::new(),
            open: false,
            last: P { x: 0.0, y: 0.0 },
            start: P { x: 0.0, y: 0.0 },
            last_ctrl: None,
            last_cmd: '\0',
            even_odd: true,
            unknown: 0,
            pow3: None,
        }
    }

    /// Skips the spaces and commas (the characters JavaScript's /[\s,]/ takes). A non-ASCII char is skipped when it is a
    /// space; any other stops here, as the number or command after it then fails the same way it does in TypeScript.
    fn skip_ws(&mut self) {
        loop {
            let Some(&b) = self.d.get(self.pos) else { return };
            if b == b',' || b == b' ' || (0x09..=0x0d).contains(&b) {
                self.pos += 1;
            } else if b < 0x80 {
                return;
            } else {
                match self.s.get(self.pos..).and_then(|t| t.chars().next()) {
                    Some(c) if js::is_space(c) => self.pos += c.len_utf8(),
                    _ => return,
                }
            }
        }
    }

    fn num(&mut self) -> Option<f64> {
        self.skip_ws();
        let e = number_end_bytes(self.d, self.pos)?;
        let v = decimal(&self.d[self.pos..e]);
        self.pos = e;
        Some(v)
    }

    fn flag(&mut self) -> Option<f64> {
        self.skip_ws();
        let c = *self.d.get(self.pos)?;
        if c != b'0' && c != b'1' {
            return None;
        }
        self.pos += 1;
        Some(if c == b'1' { 1.0 } else { 0.0 })
    }

    fn push_pt(&mut self, p: P) {
        if self.open {
            self.xy.push(p.x);
            self.xy.push(p.y);
        }
    }

    fn open(&mut self, p: P) {
        self.starts.push(self.xy.len() / 2);
        self.closed.push(0);
        self.open = true;
        self.push_pt(p);
        self.start = p;
        self.last = p;
    }

    fn ensure(&mut self) {
        if !self.open {
            let l = self.last;
            self.open(l);
        }
    }

    fn add_to(&mut self, p: P) {
        self.ensure();
        self.push_pt(p);
        self.last = p;
    }

    fn run(&mut self) {
        let mut cmd = '\0';
        loop {
            self.skip_ws();
            if self.pos >= self.d.len() {
                break;
            }
            let c = self.d[self.pos];
            if c.is_ascii_alphabetic() {
                cmd = c as char;
                self.pos += 1;
                if cmd == 'F' {
                    match self.d.get(self.pos) {
                        Some(b'0') => {
                            self.even_odd = true;
                            self.pos += 1;
                        }
                        Some(b'1') => {
                            self.even_odd = false;
                            self.pos += 1;
                        }
                        _ => self.unknown += 1,
                    }
                    cmd = '\0';
                    continue;
                }
            } else if cmd == '\0' {
                self.unknown += 1;
                break;
            }
            let rel = cmd.is_ascii_lowercase();
            let up = cmd.to_ascii_uppercase();
            let (ox, oy) = if rel { (self.last.x, self.last.y) } else { (0.0, 0.0) };
            let at = |x: f64, y: f64| P { x: x + ox, y: y + oy };
            match up {
                'M' => {
                    let x = self.num();
                    let y = self.num();
                    let (Some(x), Some(y)) = (x, y) else {
                        self.unknown += 1;
                        break;
                    };
                    let q = at(x, y);
                    self.open(q);
                    // a moveto's further pairs are linetos
                    cmd = if rel { 'l' } else { 'L' };
                    self.last_ctrl = None;
                    self.last_cmd = 'M';
                }
                'L' => {
                    let x = self.num();
                    let y = self.num();
                    let (Some(x), Some(y)) = (x, y) else {
                        self.unknown += 1;
                        break;
                    };
                    self.add_to(at(x, y));
                    self.last_ctrl = None;
                    self.last_cmd = 'L';
                }
                'H' => {
                    let Some(x) = self.num() else {
                        self.unknown += 1;
                        break;
                    };
                    let ly = self.last.y;
                    self.add_to(P { x: x + ox, y: ly });
                    self.last_ctrl = None;
                    self.last_cmd = 'H';
                }
                'V' => {
                    let Some(y) = self.num() else {
                        self.unknown += 1;
                        break;
                    };
                    let lx = self.last.x;
                    self.add_to(P { x: lx, y: y + oy });
                    self.last_ctrl = None;
                    self.last_cmd = 'V';
                }
                'C' | 'Q' | 'S' | 'T' => {
                    let arity = if up == 'C' { 6 } else { 4 };
                    let mut v = [0.0f64; 6];
                    let mut got = 0;
                    for _ in 0..arity {
                        match self.num() {
                            Some(x) => {
                                v[got] = x;
                                got += 1;
                            }
                            None => break,
                        }
                    }
                    if got != arity {
                        self.unknown += 1;
                        break;
                    }
                    let p0 = self.last;
                    let c1;
                    let c2: Option<P>;
                    let end;
                    if up == 'C' {
                        c1 = at(v[0], v[1]);
                        c2 = Some(at(v[2], v[3]));
                        end = at(v[4], v[5]);
                    } else if up == 'S' {
                        c1 = if self.last_cmd == 'C' || self.last_cmd == 'S' {
                            let lc = self.last_ctrl.unwrap_or(p0);
                            P { x: 2.0 * p0.x - lc.x, y: 2.0 * p0.y - lc.y }
                        } else {
                            p0
                        };
                        c2 = Some(at(v[0], v[1]));
                        end = at(v[2], v[3]);
                    } else {
                        c1 = at(v[0], v[1]);
                        c2 = None;
                        end = at(v[2], v[3]);
                    }
                    self.ensure();
                    // mt ** 3 and t ** 3 depend only on k (the 12 samples are k / 12), so they are worked out once per
                    // parse, not for each of the 48 coordinates of a curve: a call into the engine's pow is most of a curve's time
                    if c2.is_some() && self.pow3.is_none() {
                        let mut table = [(0.0, 0.0); 12];
                        for (i, slot) in table.iter_mut().enumerate() {
                            let t = (i + 1) as f64 / 12.0;
                            let mt = 1.0 - t;
                            *slot = (js::pow(mt, 3.0), js::pow(t, 3.0));
                        }
                        self.pow3 = Some(table);
                    }
                    for k in 1..=12 {
                        let t = k as f64 / 12.0;
                        let mt = 1.0 - t;
                        let pt = match c2 {
                            Some(c2) => {
                                let (mt3, t3) = self.pow3.expect("set above")[k - 1];
                                P {
                                    x: mt3 * p0.x + 3.0 * mt * mt * t * c1.x + 3.0 * mt * t * t * c2.x + t3 * end.x,
                                    y: mt3 * p0.y + 3.0 * mt * mt * t * c1.y + 3.0 * mt * t * t * c2.y + t3 * end.y,
                                }
                            }
                            None => P {
                                x: mt * mt * p0.x + 2.0 * mt * t * c1.x + t * t * end.x,
                                y: mt * mt * p0.y + 2.0 * mt * t * c1.y + t * t * end.y,
                            },
                        };
                        self.push_pt(pt);
                    }
                    self.last = end;
                    self.last_ctrl = Some(c2.unwrap_or(c1));
                    self.last_cmd = up;
                }
                'A' => {
                    let rx0 = self.num();
                    let ry0 = self.num();
                    let rot = self.num();
                    let large = self.flag();
                    let sweep = self.flag();
                    let x = self.num();
                    let y = self.num();
                    let (Some(rx0), Some(ry0), Some(rot), Some(large), Some(sweep), Some(x), Some(y)) = (rx0, ry0, rot, large, sweep, x, y) else {
                        self.unknown += 1;
                        break;
                    };
                    let end = at(x, y);
                    self.ensure();
                    let last = self.last;
                    for p in arc_points(last, end, rx0.abs(), ry0.abs(), rot, large == 1.0, sweep == 1.0) {
                        self.push_pt(p);
                    }
                    self.last = end;
                    self.last_ctrl = None;
                    self.last_cmd = 'A';
                }
                'Z' => {
                    if self.open {
                        if let Some(c) = self.closed.last_mut() {
                            *c = 1;
                        }
                        self.open = false;
                        self.last = self.start;
                    }
                    cmd = '\0';
                    self.last_cmd = 'Z';
                }
                _ => {
                    self.unknown += 1;
                    break;
                }
            }
        }
    }

    /// The sub-paths of fewer than two points left out; the rest, with their points, in order.
    fn finish(self) -> FlatPath {
        let n = self.starts.len();
        let total = self.xy.len() / 2;
        let end = |i: usize| if i + 1 < n { self.starts[i + 1] } else { total };
        let kept = |i: usize| end(i) - self.starts[i] >= 2;
        let mut counts: Vec<u32> = Vec::with_capacity(n);
        let mut closed: Vec<u8> = Vec::with_capacity(n);
        if (0..n).all(kept) {
            for i in 0..n {
                counts.push((end(i) - self.starts[i]) as u32);
            }
            closed.extend_from_slice(&self.closed);
            return FlatPath { counts, closed, xy: self.xy, even_odd: self.even_odd, unknown: self.unknown };
        }
        let mut xy: Vec<f64> = Vec::with_capacity(self.xy.len());
        for i in (0..n).filter(|&i| kept(i)) {
            let (a, b) = (self.starts[i], end(i));
            counts.push((b - a) as u32);
            closed.push(self.closed[i]);
            xy.extend_from_slice(&self.xy[2 * a..2 * b]);
        }
        FlatPath { counts, closed, xy, even_odd: self.even_odd, unknown: self.unknown }
    }
}

/// An XPS colour (#RRGGBB or #AARRGGBB): its 0xRRGGBB and its opacity, or None when it is not a plain colour.
pub fn xps_color(value: Option<&str>) -> Option<(u32, f64)> {
    let v = value?;
    if v.is_empty() {
        return None;
    }
    let t = js::trim(v);
    let hex = t.strip_prefix('#')?;
    if !(hex.len() == 8 || hex.len() == 6) || !hex.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    let alpha = if hex.len() == 8 { u32::from_str_radix(&hex[0..2], 16).ok()? as f64 / 255.0 } else { 1.0 };
    let rgb = u32::from_str_radix(&hex[hex.len() - 6..], 16).ok()?;
    Some((rgb, alpha))
}

/// A RenderTransform or MatrixTransform value ("a,b,c,d,e,f"), or None when it does not parse.
pub fn parse_matrix(value: Option<&str>) -> Option<Affine> {
    let v = value?;
    if v.is_empty() {
        return None;
    }
    let parts: Vec<f64> = v.split(|c: char| c == ',' || rodeo_format::js::is_space(c)).filter(|s| !s.is_empty()).map(js::to_number).collect();
    if parts.len() != 6 || parts.iter().any(|n| !n.is_finite()) {
        return None;
    }
    Some([parts[0], parts[1], parts[2], parts[3], parts[4], parts[5]])
}

/// The property child of an element (Canvas.RenderTransform, Path.Fill and the like), by its local name.
fn property_child<'a>(node: &'a XmlNode, name: &str) -> Option<&'a XmlNode> {
    node.children.iter().find(|c| c.name == name || ends_with_dot(&c.name, name))
}

/// name.endsWith("." + name) for the element's name: the local name after a dot.
fn ends_with_dot(full: &str, name: &str) -> bool {
    full.len() > name.len() && full.ends_with(name) && full.as_bytes()[full.len() - name.len() - 1] == b'.'
}

/// The map of an element's own transform: its RenderTransform attribute, or a MatrixTransform property child.
fn render_transform(node: &XmlNode) -> Affine {
    if let Some(a) = parse_matrix(attr(node, "RenderTransform")) {
        return a;
    }
    let mt = property_child(node, "RenderTransform").and_then(|p| p.children.iter().find(|c| c.name.ends_with("MatrixTransform")));
    parse_matrix(mt.and_then(|m| attr(m, "Matrix"))).unwrap_or(IDENTITY)
}

/// A Canvas's Canvas.Left and Canvas.Top as a translation.
fn translate_of(node: &XmlNode) -> Affine {
    let x = attr(node, "Canvas.Left").map_or(0.0, js::to_number);
    let y = attr(node, "Canvas.Top").map_or(0.0, js::to_number);
    [1.0, 0.0, 0.0, 1.0, if x.is_finite() { x } else { 0.0 }, if y.is_finite() { y } else { 0.0 }]
}

/// What one page gives: its entities in the page's map, and what was left out.
pub struct XpsOut {
    pub entities: Vec<Ent>,
    pub skipped: Skipped,
}

/// How deeply Canvas and unknown elements may nest (dwfXps.ts's MAX_XPS_DEPTH). A subtree nested past it is skipped and
/// counted, the same as in TypeScript.
const MAX_DEPTH: usize = 64;

/// readXpsPage: walks one FixedPage. `base` maps its units to millimetres with the sheet's centre at 0, 0; each
/// element's own transform and its Canvas.Left and Canvas.Top are composed on top of it.
pub fn read_xps_page(page: &XmlNode, base: Affine, layer: &str) -> XpsOut {
    let mut out = XpsOut { entities: Vec::new(), skipped: Vec::new() };
    visit(page, base, layer, &mut out, 0);
    out
}

fn visit(node: &XmlNode, m: Affine, layer: &str, out: &mut XpsOut, depth: usize) {
    if depth > MAX_DEPTH {
        count(&mut out.skipped, "XPS element nested too deep", 1.0);
        return;
    }
    for child in &node.children {
        if child.name.contains('.') {
            continue;
        }
        let local = mul_affine(m, mul_affine(translate_of(child), render_transform(child)));
        match child.name.as_str() {
            "Canvas" => visit(child, local, layer, out, depth + 1),
            "Path" => draw_path(child, local, layer, out),
            "Glyphs" => draw_glyphs(child, local, layer, out),
            name => {
                count(&mut out.skipped, &format!("XPS {name} element"), 1.0);
                visit(child, local, layer, out, depth + 1);
            }
        }
    }
}

/// The text of a Path's own property child (Path.Data as an element), or None.
fn property_text(node: &XmlNode, name: &str) -> Option<String> {
    let prop = node.children.iter().find(|c| c.name == name)?;
    match attr(prop, "Data") {
        Some(d) => Some(d.to_string()),
        None => Some(js::trim(&prop.text).to_string()),
    }
}

/// A style with a colour, its opacity when it is not opaque, and a weight (None for the drawing's default).
pub fn style_of(color: u32, opacity: f64, weight: Option<f64>) -> Style {
    Style { color: color as f64, index: None, weight, opacity: if opacity < 1.0 { Some(opacity) } else { None } }
}

fn draw_path(node: &XmlNode, m: Affine, layer: &str, out: &mut XpsOut) {
    let data = match attr(node, "Data") {
        Some(d) => Some(d.to_string()),
        None => property_text(node, "Path.Data"),
    };
    let data = match data {
        Some(d) if !d.is_empty() => d,
        _ => {
            count(&mut out.skipped, "Path without Data", 1.0);
            return;
        }
    };
    let parsed = parse_path_data(&data);
    if parsed.unknown > 0 {
        count(&mut out.skipped, "Path data not read", parsed.unknown as f64);
    }
    let scale = affine_scale(m);
    let mapped: Vec<(Vec<P>, bool)> = parsed.subpaths.iter().map(|s| (s.pts.iter().map(|p| apply_affine(m, *p)).collect(), s.closed)).collect();
    let fill = xps_color(attr(node, "Fill"));
    let stroke = xps_color(attr(node, "Stroke"));
    if property_child(node, "Fill").is_some() && fill.is_none() {
        count(&mut out.skipped, "Path.Fill brush other than a solid colour", 1.0);
    }
    if let Some((fc, fo)) = fill {
        if fo > 0.0 && !mapped.is_empty() {
            let style = style_of(fc, fo, None);
            let rings = mapped.iter().map(|(p, _)| p.clone()).collect();
            out.entities.push(Ent { kind: "HATCH", layer: layer.to_string(), style, shape: Shape::Fill { rings } });
        }
    }
    if let Some((sc, so)) = stroke {
        if so > 0.0 {
            let thickness = attr(node, "StrokeThickness").map_or(1.0, js::to_number);
            let weight = (if thickness.is_finite() { thickness } else { 1.0 }) * scale;
            for (pts, closed) in &mapped {
                out.entities.push(Ent {
                    kind: "LWPOLYLINE",
                    layer: layer.to_string(),
                    style: style_of(sc, so, Some(weight)),
                    shape: Shape::Polyline { points: pts.clone(), closed: *closed },
                });
            }
        }
    }
    if fill.is_none() && stroke.is_none() {
        count(&mut out.skipped, "Path with no solid fill or stroke (not drawn)", 1.0);
    }
}

fn draw_glyphs(node: &XmlNode, m: Affine, layer: &str, out: &mut XpsOut) {
    let text = attr(node, "UnicodeString").unwrap_or("");
    if js::trim(text).is_empty() {
        return;
    }
    let ox = attr(node, "OriginX").map_or(0.0, js::to_number);
    let oy = attr(node, "OriginY").map_or(0.0, js::to_number);
    let em = attr(node, "FontRenderingEmSize").map_or(12.0, js::to_number);
    let scale = affine_scale(m);
    let at = apply_affine(m, P { x: if ox.is_finite() { ox } else { 0.0 }, y: if oy.is_finite() { oy } else { 0.0 } });
    let (fc, fo) = xps_color(attr(node, "Fill")).unwrap_or((0, 1.0));
    // the baseline's direction on the sheet: the angle of the map's x axis, counter-clockwise from +x
    let rotation = (js::atan2(m[1], m[0]) * 180.0) / std::f64::consts::PI;
    // a DXF text height is the cap height, about 0.72 of the em
    let height = (if em.is_finite() { em } else { 12.0 }) * scale * 0.72;
    let style = style_of(fc, fo, None);
    if attr(node, "Indices").is_some_and(|v| !v.is_empty()) {
        count(&mut out.skipped, "Glyphs Indices not used (text taken from UnicodeString)", 1.0);
    }
    if attr(node, "FontUri").is_some_and(|v| !v.is_empty()) {
        count(&mut out.skipped, "Glyphs font not used (drawn in the default font)", 1.0);
    }
    out.entities.push(Ent {
        kind: "TEXT",
        layer: layer.to_string(),
        style,
        shape: Shape::Text { at, text: text.to_string(), height, rotation, h_align: 1.0, v_align: 2.0 },
    });
}

/// dwfXps.ts's parsePathData as the operation 2 value: { subpaths: [{ pts, closed }], evenOdd, unknown }.
pub fn path_data_value(data: &str) -> Value {
    let r = parse_path_data(data);
    let subpaths = r
        .subpaths
        .iter()
        .map(|s| {
            Obj::new()
                .set("pts", Value::Arr(s.pts.iter().map(|p| p_value(*p)).collect()))
                .set("closed", s.closed)
                .into()
        })
        .collect();
    Obj::new().set("subpaths", Value::Arr(subpaths)).set("evenOdd", r.even_odd).set("unknown", r.unknown as f64).into()
}

/// parsePathData as the operation 3 value, sent flat (dwfXps.ts's pathDataOfFlat rebuilds the subpaths): the array
/// [counts: u32 per sub-path (its point count), closed: u8 per sub-path (1 closed), xy: every point's x, y (f64),
/// evenOdd, unknown]. On the module the array is written here as value.rs writes it (tag 6, then its items) and handed
/// out as those bytes (wasm.rs's `encoded`): no Value tree, no key table, and no object shape for JavaScript to build.
pub fn path_data_flat(data: &str) -> Value {
    let f = parse_path_flat(data);
    if cfg!(target_arch = "wasm32") {
        return encoded(flat_answer(&f));
    }
    Value::Arr(vec![
        Value::U32s(f.counts),
        Value::Bytes(f.closed),
        Value::F64s(f.xy),
        Value::Bool(f.even_odd),
        Value::Num(f.unknown as f64),
    ])
}

/// The array path_data_flat's answer is, as value.rs writes it: tag 6 and its five items: counts (tag 13), closed
/// (tag 8), xy (tag 11), evenOdd (2 or 3), unknown (tag 17 for a whole number in i32's range, as put_num writes it).
fn flat_answer(f: &FlatPath) -> Vec<u8> {
    let size = 5 + (5 + 4 * f.counts.len()) + (5 + f.closed.len()) + (5 + 8 * f.xy.len()) + 1 + 5;
    let mut out: Vec<u8> = Vec::with_capacity(size);
    out.push(6);
    out.extend_from_slice(&5u32.to_le_bytes());
    out.push(13);
    out.extend_from_slice(&(f.counts.len() as u32).to_le_bytes());
    match le_bytes(&f.counts) {
        Some(b) => out.extend_from_slice(b),
        None => f.counts.iter().for_each(|x| out.extend_from_slice(&x.to_le_bytes())),
    }
    out.push(8);
    out.extend_from_slice(&(f.closed.len() as u32).to_le_bytes());
    out.extend_from_slice(&f.closed);
    out.push(11);
    out.extend_from_slice(&(f.xy.len() as u32).to_le_bytes());
    match le_bytes(&f.xy) {
        Some(b) => out.extend_from_slice(b),
        None => f.xy.iter().for_each(|x| out.extend_from_slice(&x.to_le_bytes())),
    }
    out.push(if f.even_odd { 3 } else { 2 });
    if f.unknown <= i32::MAX as usize {
        out.push(17);
        out.extend_from_slice(&(f.unknown as i32).to_le_bytes());
    } else {
        out.push(4);
        out.extend_from_slice(&(f.unknown as f64).to_le_bytes());
    }
    out
}
