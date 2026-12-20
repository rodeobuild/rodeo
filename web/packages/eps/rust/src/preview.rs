//! epsPreview.ts in Rust, step for step: the screen preview of an EPS file (pagePreview) and its EPSI text (epsiPreview).
//! The grey samples are written through ToUint8 as the TypeScript's Uint8Array does, so a value the TypeScript rounds to
//! 0 or 1 (its shade of a colour in 0 to 1) is written as such.

use rodeo_format::js;
use rodeo_pdf::page_ops::{self, Token};

use crate::write::Page;

/// The longer side of a preview, in pixels.
const PREVIEW_SIDE: f64 = 200.0;
/// Hex digits on each preview line (64 samples).
const HEX_PER_LINE: usize = 128;

type M = [f64; 6];
type Pt = [f64; 2];

pub struct Preview {
    pub width: usize,
    pub height: usize,
    pub grey: Vec<u8>,
}

/// a x b: apply b first, then a (PDF's cm order).
fn mul(a: &M, b: &M) -> M {
    [
        a[0] * b[0] + a[1] * b[2],
        a[0] * b[1] + a[1] * b[3],
        a[2] * b[0] + a[3] * b[2],
        a[2] * b[1] + a[3] * b[3],
        a[4] * b[0] + a[5] * b[2] + b[4],
        a[4] * b[1] + a[5] * b[3] + b[5],
    ]
}

fn apply(m: &M, x: f64, y: f64) -> Pt {
    [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]
}

/// ToUint8 of a number, as a Uint8Array stores it (NaN and infinities are 0).
pub fn to_uint8(x: f64) -> u8 {
    if !x.is_finite() {
        return 0;
    }
    x.trunc().rem_euclid(256.0) as u8
}

/// The rows of an EPSI preview's samples in hex (lowercase, two digits a sample).
fn hex(grey: &[u8]) -> Vec<u8> {
    const DIGITS: &[u8; 16] = b"0123456789abcdef";
    let mut out = Vec::with_capacity(grey.len() * 2);
    for &g in grey {
        out.push(DIGITS[(g >> 4) as usize]);
        out.push(DIGITS[(g & 15) as usize]);
    }
    out
}

/// The EPSI preview's lines, as epsPreview.ts's epsiPreview gives them (ASCII).
pub fn epsi_preview(p: &Preview) -> Vec<String> {
    let digits = hex(&p.grey);
    let mut lines: Vec<String> = Vec::new();
    for chunk in digits.chunks(HEX_PER_LINE) {
        let mut line = String::with_capacity(2 + chunk.len());
        line.push_str("% ");
        // the digits are ASCII
        line.push_str(std::str::from_utf8(chunk).unwrap_or(""));
        lines.push(line);
    }
    let mut out = vec![format!("%%BeginPreview: {} {} 8 {}", p.width, p.height, lines.len())];
    out.extend(lines);
    out.push("%%EndPreview".to_string());
    out
}

/// The page's content drawn as a grey preview no larger than 200 pixels on its longer side (pagePreview).
pub fn page_preview(page: &Page) -> Preview {
    let pw = js::max(1.0, page.width);
    let ph = js::max(1.0, page.height);
    let scale = PREVIEW_SIDE / js::max(pw, ph);
    let width = js::max(1.0, js::round(pw * scale));
    let height = js::max(1.0, js::round(ph * scale));
    let (width, height) = (width as usize, height as usize);
    // PDF space (points, y up) to pixels (y down)
    let to_px: M = [scale, 0.0, 0.0, -scale, 0.0, ph * scale];

    let mut p = Painter {
        grey: vec![255u8; width * height],
        width,
        height,
        ctm: to_px,
        stack: Vec::new(),
        fill: vec![0.0, 0.0, 0.0],
        stroke: vec![0.0, 0.0, 0.0],
        fill_alpha: 1.0,
        stroke_alpha: 1.0,
        line_width: 1.0,
        size: 12.0,
        hscale: 100.0,
        tm: None,
        tx: 0.0,
        subpaths: Vec::new(),
    };
    let mut args: Vec<Token> = Vec::new();
    for t in page_ops::tokens(&page.content) {
        match t {
            Token::Op { v } => {
                p.op(&v, &args, page);
                args.clear();
            }
            other => args.push(other),
        }
    }
    Preview { width, height, grey: p.grey }
}

/// The numbers among the operands since the last operator (pageOps' nums()).
pub fn nums(args: &[Token]) -> Vec<f64> {
    args.iter()
        .filter_map(|t| match t {
            Token::Num { v, .. } => Some(*v),
            _ => None,
        })
        .collect()
}

struct Saved {
    ctm: M,
    fill: Vec<f64>,
    stroke: Vec<f64>,
    fill_alpha: f64,
    stroke_alpha: f64,
    line_width: f64,
    size: f64,
    hscale: f64,
    tm: Option<M>,
}

struct Painter {
    grey: Vec<u8>,
    width: usize,
    height: usize,
    ctm: M,
    stack: Vec<Saved>,
    fill: Vec<f64>,
    stroke: Vec<f64>,
    fill_alpha: f64,
    stroke_alpha: f64,
    line_width: f64,
    size: f64,
    hscale: f64,
    tm: Option<M>,
    tx: f64,
    /// the path's subpaths; the current one is the last (the TypeScript's `cur`, which is always that one)
    subpaths: Vec<Vec<Pt>>,
}

/// The shade of a colour (its channels mixed onto white by its opacity), as a 0 to 1 grey. A colour with no three channels is black.
fn shade(rgb: &[f64], alpha: f64) -> f64 {
    let base: Vec<f64> = if rgb.len() == 3 { rgb.to_vec() } else { vec![0.0, 0.0, 0.0] };
    let m = page_ops::on_white(&base, alpha);
    0.299 * m[0] + 0.587 * m[1] + 0.114 * m[2]
}

/// The bitmap's grey (0 to 255) of a colour: its shade scaled from 0 to 1.
fn grey_of(rgb: &[f64], alpha: f64) -> f64 {
    js::round(shade(rgb, alpha) * 255.0)
}

fn flatten(p0: Pt, p1: Pt, p2: Pt, p3: Pt) -> Vec<Pt> {
    let mut out = Vec::with_capacity(12);
    for i in 1..=12 {
        let t = i as f64 / 12.0;
        let u = 1.0 - t;
        out.push([
            u * u * u * p0[0] + 3.0 * u * u * t * p1[0] + 3.0 * u * t * t * p2[0] + t * t * t * p3[0],
            u * u * u * p0[1] + 3.0 * u * u * t * p1[1] + 3.0 * u * t * t * p2[1] + t * t * t * p3[1],
        ]);
    }
    out
}

/// Pixels covered by the polygons: nonzero winding, or even-odd when `even_odd` (fillPolys).
fn fill_polys(grey: &mut [u8], width: usize, height: usize, polys: &[Vec<Pt>], even_odd: bool, grey8: f64) {
    let mut min_y = f64::INFINITY;
    let mut max_y = f64::NEG_INFINITY;
    for poly in polys {
        for p in poly {
            if p[1] < min_y {
                min_y = p[1];
            }
            if p[1] > max_y {
                max_y = p[1];
            }
        }
    }
    if !min_y.is_finite() {
        return;
    }
    let y0 = js::max(0.0, min_y.floor());
    let y1 = js::min(height as f64 - 1.0, max_y.ceil());
    let value = to_uint8(grey8);
    let mut py = y0;
    while py <= y1 {
        let cy = py + 0.5;
        let mut xs: Vec<(f64, f64)> = Vec::new();
        for poly in polys {
            let n = poly.len();
            for i in 0..n {
                let a = poly[i];
                let b = poly[(i + 1) % n];
                if (a[1] <= cy && b[1] > cy) || (b[1] <= cy && a[1] > cy) {
                    let x = a[0] + ((cy - a[1]) / (b[1] - a[1])) * (b[0] - a[0]);
                    xs.push((x, if b[1] > a[1] { 1.0 } else { -1.0 }));
                }
            }
        }
        js::sort_by(&mut xs, |p, q| p.0 - q.0);
        let mut wind = 0.0;
        for k in 0..xs.len().saturating_sub(1) {
            wind += xs[k].1;
            let inside = if even_odd { k % 2 == 0 } else { wind != 0.0 };
            if !inside {
                continue;
            }
            let from = js::max(0.0, (xs[k].0 - 0.5).ceil());
            let to = js::min(width as f64 - 1.0, (xs[k + 1].0 - 0.5).floor());
            let mut px = from;
            while px <= to {
                grey[py as usize * width + px as usize] = value;
                px += 1.0;
            }
        }
        py += 1.0;
    }
}

impl Painter {
    fn transform(&self, polys: &[Vec<Pt>]) -> Vec<Vec<Pt>> {
        polys.iter().map(|poly| poly.iter().map(|p| apply(&self.ctm, p[0], p[1])).collect()).collect()
    }

    /// The stroke as a thin quad per segment, at least half a pixel wide.
    fn stroke_polys(&self, paths: &[Vec<Pt>]) -> Vec<Vec<Pt>> {
        let half = js::max(0.5, (self.line_width * self.ctm[0].abs()) / 2.0);
        let mut quads: Vec<Vec<Pt>> = Vec::new();
        for poly in paths {
            for i in 0..poly.len().saturating_sub(1) {
                let [ax, ay] = poly[i];
                let [bx, by] = poly[i + 1];
                let dx = bx - ax;
                let dy = by - ay;
                let len = js::hypot(&[dx, dy]);
                if len == 0.0 {
                    continue;
                }
                let nx = (-dy / len) * half;
                let ny = (dx / len) * half;
                quads.push(vec![[ax + nx, ay + ny], [bx + nx, by + ny], [bx - nx, by - ny], [ax - nx, ay - ny]]);
            }
        }
        quads
    }

    fn paint_fill(&mut self, even_odd: bool) {
        let polys = self.transform(&self.subpaths);
        let g = grey_of(&self.fill, self.fill_alpha);
        fill_polys(&mut self.grey, self.width, self.height, &polys, even_odd, g);
    }

    fn paint_stroke(&mut self) {
        let polys = self.stroke_polys(&self.transform(&self.subpaths));
        let g = grey_of(&self.stroke, self.stroke_alpha);
        fill_polys(&mut self.grey, self.width, self.height, &polys, false, g);
    }

    fn clear_path(&mut self) {
        self.subpaths.clear();
    }

    /// One content operator with its operands; `args` are all the operands since the last operator.
    fn op(&mut self, v: &[u16], args: &[Token], page: &Page) {
        let a = nums(args);
        let a = a.as_slice();
        let op = String::from_utf16_lossy(v);
        match op.as_str() {
            "q" => self.stack.push(Saved {
                ctm: self.ctm,
                fill: self.fill.clone(),
                stroke: self.stroke.clone(),
                fill_alpha: self.fill_alpha,
                stroke_alpha: self.stroke_alpha,
                line_width: self.line_width,
                size: self.size,
                hscale: self.hscale,
                tm: self.tm,
            }),
            "Q" => {
                if let Some(s) = self.stack.pop() {
                    self.ctm = s.ctm;
                    self.fill = s.fill;
                    self.stroke = s.stroke;
                    self.fill_alpha = s.fill_alpha;
                    self.stroke_alpha = s.stroke_alpha;
                    self.line_width = s.line_width;
                    self.size = s.size;
                    self.hscale = s.hscale;
                    self.tm = s.tm;
                }
            }
            "cm" => {
                if a.len() == 6 {
                    self.ctm = mul(&[a[0], a[1], a[2], a[3], a[4], a[5]], &self.ctm);
                }
            }
            "w" => self.line_width = a.first().copied().unwrap_or(1.0),
            "rg" => self.fill = a.iter().take(3).copied().collect(),
            "RG" => self.stroke = a.iter().take(3).copied().collect(),
            "gs" => {
                let al = match args.iter().find_map(|t| match t {
                    Token::Name { v } => Some(v),
                    _ => None,
                }) {
                    Some(name) => page_ops::state_alpha(page.states.get(name).map(|d| d.as_slice())),
                    None => page_ops::state_alpha(None),
                };
                self.fill_alpha = al.0;
                self.stroke_alpha = al.1;
            }
            "m" => {
                if a.len() >= 2 {
                    self.subpaths.push(vec![[a[0], a[1]]]);
                }
            }
            "l" => {
                if a.len() >= 2 {
                    if let Some(cur) = self.subpaths.last_mut() {
                        cur.push([a[0], a[1]]);
                    }
                }
            }
            "c" => {
                if a.len() >= 6 {
                    if let Some(cur) = self.subpaths.last_mut() {
                        let p0 = cur.last().copied().unwrap_or([0.0, 0.0]);
                        cur.extend(flatten(p0, [a[0], a[1]], [a[2], a[3]], [a[4], a[5]]));
                    }
                }
            }
            "h" => {
                if let Some(cur) = self.subpaths.last_mut() {
                    if !cur.is_empty() {
                        let first = cur[0];
                        cur.push(first);
                    }
                }
            }
            "re" => {
                if a.len() >= 4 {
                    let (x, y, w, h) = (a[0], a[1], a[2], a[3]);
                    self.subpaths.push(vec![[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]]);
                }
            }
            "n" => self.clear_path(),
            "S" => {
                self.paint_stroke();
                self.clear_path();
            }
            "f" | "F" => {
                self.paint_fill(false);
                self.clear_path();
            }
            "f*" => {
                self.paint_fill(true);
                self.clear_path();
            }
            "B" => {
                self.paint_fill(false);
                self.paint_stroke();
                self.clear_path();
            }
            "B*" => {
                self.paint_fill(true);
                self.paint_stroke();
                self.clear_path();
            }
            "BT" => {
                self.tm = None;
                self.tx = 0.0;
            }
            "Tf" => self.size = a.first().copied().unwrap_or(self.size),
            "Tz" => self.hscale = a.first().copied().unwrap_or(100.0),
            "Tm" => {
                if a.len() == 6 {
                    self.tm = Some([a[0], a[1], a[2], a[3], a[4], a[5]]);
                }
                self.tx = 0.0;
            }
            "Tj" => {
                let Some(s) = args.iter().find_map(|t| match t {
                    Token::Str { raw } => Some(raw.len()),
                    _ => None,
                }) else {
                    return;
                };
                // greeked: a bar a little under the text's size, as wide as its characters (about half an em each)
                let chars = s.saturating_sub(2) as f64;
                let m = mul(&self.tm.unwrap_or([1.0, 0.0, 0.0, 1.0, 0.0, 0.0]), &self.ctm);
                let w = chars * self.size * 0.5 * (self.hscale / 100.0);
                let h = self.size * 0.6;
                let (x0, y0) = {
                    let p = apply(&m, self.tx, 0.0);
                    (p[0], p[1])
                };
                let hx = js::hypot(&[m[0], m[1]]);
                let hy = js::hypot(&[m[2], m[3]]);
                let bx = [
                    [x0, y0],
                    [x0 + w * hx, y0],
                    [x0 + w * hx, y0 - h * hy],
                    [x0, y0 - h * hy],
                ];
                let g = grey_of(&self.fill, self.fill_alpha);
                fill_polys(&mut self.grey, self.width, self.height, &[bx.to_vec()], false, g);
                self.tx += w;
            }
            "Do" => {
                // a picture is a light grey box over its unit square
                let bx = vec![apply(&self.ctm, 0.0, 0.0), apply(&self.ctm, 1.0, 0.0), apply(&self.ctm, 1.0, 1.0), apply(&self.ctm, 0.0, 1.0)];
                fill_polys(&mut self.grey, self.width, self.height, &[bx], false, 220.0);
            }
            _ => {}
        }
    }
}
