//! mcd.ts in Rust: the MiniCAD 7 reader (1997 .mcd files, the program Vectorworks grew from), to the bit. The records'
//! chain, every object type mcd.ts reads (lines, rectangles, rounded rectangles, ovals, arcs, polygons, polylines, texts,
//! layers with their 80-bit scales, symbol definitions and instances), and mcdShapes (each object in millimetres at its
//! layer's scale, a definition's objects carried to each instance by the similarity of the two boxes). mcdSession stays
//! the TypeScript's (it builds through the editor's Session). The layout is in mcd.ts's header and docs/formats/vwx.md.
//!
//! Operations (the input is an array, its items the operation's arguments in order):
//!   1150 readMcd [bytes]                       -> McdRead (key for key, in the TypeScript's order)
//!   1151 mcdShapes [bytes]                     -> {shapes, unplaced}: mcdShapes(readMcd(bytes))
//!   1152 mcdOpen [bytes]                       -> {read, shapes, unplaced}: what mcdSession takes, in one call
//!   1153 isMcd [bytes]                         -> boolean
//!   1154 looksLikeMcd [head]                   -> boolean
//!   1155 mcdRecords [bytes]                    -> [{at, size, type}]
//!   1156 similarity [d0, d1, q0, q1, points]   -> the points carried
//! A file whose records don't chain (mcdRecords throws), and a read the TypeScript's DataView would throw for (a
//! polygon's count read past the file's end), are handed to the TypeScript; so is a layer record at the very end of the
//! file too short to hold its name's length byte (the TypeScript reads undefined there and names the layer "").
//! Math's sin, cos, atan2, hypot and pow are the engine's (rodeo_format::js).

use crate::legacy::mac_roman;
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};
use std::f64::consts::PI;

type R<T> = Result<T, String>;

const FIRST_RECORD: usize = 0x822;
const MARK: u32 = 0x05792ca4;
const TYPE_AT: usize = 0x0d;
const GEOM_AT: usize = 0x1a;
const LINE_SIZE: usize = 46;
const RECT_SIZE: usize = 42;
const OVAL_SIZE: usize = 42;
const ROUND_SIZE: usize = 50;
const ROUND_DIAM_AT: usize = 0x2a;
const DEF_NAME_AT: usize = 0x0e;
const INSTANCE_NAME_AT: usize = 0x2c;
const INSTANCE_SIZE: usize = 108;
const ARC_SIZE: usize = 80;
const ARC_START_AT: usize = 0x48;
const ARC_SWEEP_AT: usize = 0x4c;
const POLY_FLAGS_AT: usize = 0x2a;
const POLY_N_AT: usize = 0x2c;
const POLY_VERTICES_AT: usize = 0x2e;
const POLYLINE_VERTEX_SIZE: usize = 18;
const VERTEX_EDGE_AT: usize = 0x08;
const VERTEX_KIND_AT: usize = 0x09;
const VERTEX_RADIUS_AT: usize = 0x0a;
const TEXT_AT: usize = 0x4a;
const LAYER_NAME_AT: usize = 0x4e;
const LAYER_SCALE_AT: usize = 0x80;
const LAYER: u8 = 31;
const TEXT: u8 = 10;
const POLYGON: u8 = 5;
const RECTANGLE: u8 = 3;
const LINE: u8 = 2;
const OVAL: u8 = 4;
const ARC: u8 = 6;
const ROUNDED: u8 = 13;
const POLYLINE: u8 = 21;
const GROUP: u8 = 11;
const INSTANCE: u8 = 15;
const DEFINITION: u8 = 16;
const OPENERS: [u8; 6] = [GROUP, DEFINITION, LAYER, 33, 54, 80];
const STRUCTURAL: [u8; 14] = [0, 30, 31, 33, 35, 54, 55, 57, 74, 79, 80, GROUP, DEFINITION, INSTANCE];
const TEXT_PAPER_MM: f64 = 3.175;
const MM_PER_INCH: f64 = 25.4;
const UNITS_PER_INCH: f64 = 1_000_000.0;

#[derive(Clone, Copy)]
pub struct Pt {
    pub x: f64,
    pub y: f64,
}

#[derive(Clone, Copy)]
pub struct Item {
    /// the layer's index, -1 before the first layer record
    pub layer: i64,
    pub def: Option<u32>,
}

#[derive(Clone, Copy)]
pub struct Rect {
    pub x0: f64,
    pub y0: f64,
    pub x1: f64,
    pub y1: f64,
}

pub struct Arc {
    pub center: Pt,
    pub rx: f64,
    pub ry: f64,
    pub start: f64,
    pub sweep: f64,
}

pub struct Polyline {
    pub points: Vec<Pt>,
    pub closed: bool,
    pub kinds: Vec<&'static str>,
    pub radii: Vec<f64>,
    pub hidden: Vec<usize>,
}

pub struct McdBox {
    pub name: u32,
    pub p0: Pt,
    pub p1: Pt,
    pub layer: i64,
}

/// McdRead.
#[derive(Default)]
pub struct Read {
    pub records: usize,
    pub layers: Vec<Vec<u16>>,
    pub scales: Vec<f64>,
    pub lines: Vec<(Item, Pt, Pt)>,
    pub rects: Vec<(Item, Rect)>,
    pub round_rects: Vec<(Item, Rect, f64, f64)>,
    pub ovals: Vec<(Item, Rect)>,
    pub arcs: Vec<(Item, Arc)>,
    pub polygons: Vec<(Item, Vec<Pt>, bool)>,
    pub polylines: Vec<(Item, Polyline)>,
    pub texts: Vec<(Item, Pt, Vec<u16>)>,
    pub definitions: Vec<McdBox>,
    pub instances: Vec<McdBox>,
    /// by reason, in the order first counted
    pub skipped: Vec<(String, u32)>,
}

// ---- bytes (DataView's default: big-endian) ----------------------------------------------------------------

fn be16(b: &[u8], at: usize) -> R<u32> {
    b.get(at..at + 2).map(|s| u16::from_be_bytes([s[0], s[1]]) as u32).ok_or_else(|| to_typescript("a read past the file's end"))
}

fn be32(b: &[u8], at: usize) -> R<u32> {
    b.get(at..at + 4).map(|s| u32::from_be_bytes([s[0], s[1], s[2], s[3]])).ok_or_else(|| to_typescript("a read past the file's end"))
}

fn bei32(b: &[u8], at: usize) -> R<i32> {
    be32(b, at).map(|v| v as i32)
}

/// The (y, x) pair at `at`, in inches: its first word is y.
fn point_at(b: &[u8], at: usize) -> R<Pt> {
    Ok(Pt { x: bei32(b, at + 4)? as f64 / UNITS_PER_INCH, y: bei32(b, at)? as f64 / UNITS_PER_INCH })
}

fn reads_as_text(c: u8) -> bool {
    c >= 0x20 || c == 0x09 || c == 0x0d
}

/// textAt: the string from `at` to `end` (trailing zeros dropped), or None.
fn text_at(b: &[u8], at: usize, end: usize) -> Option<Vec<u16>> {
    let mut stop = end;
    while stop > at && b[stop - 1] == 0 {
        stop -= 1;
    }
    let start = if reads_as_text(b[at]) { at } else { at + 2 };
    if start >= stop {
        return None;
    }
    if b[start..stop].iter().any(|&c| !reads_as_text(c)) {
        return None;
    }
    Some(mac_roman(&b[start..stop]))
}

/// layerNameAt: the Pascal string at +0x4e, or None.
fn layer_name_at(b: &[u8], at: usize, size: usize) -> R<Option<Vec<u16>>> {
    let Some(&n) = b.get(at + LAYER_NAME_AT) else { return Err(to_typescript("a layer's name length past the file's end")) };
    let n = n as usize;
    if n == 0 || LAYER_NAME_AT + 1 + n > size {
        return Ok(None);
    }
    let from = at + LAYER_NAME_AT + 1;
    Ok(text_at(b, from, from + n))
}

/// extendedAt: an 80-bit extended real, or 1 when it isn't a usable scale.
fn extended_at(b: &[u8], at: usize) -> R<f64> {
    let se = be16(b, at)?;
    let e = se & 0x7fff;
    let m = u64::from_be_bytes(b.get(at + 2..at + 10).ok_or_else(|| to_typescript("a read past the file's end"))?.try_into().unwrap());
    if e == 0 && m == 0 {
        return Ok(1.0);
    }
    let sign = if se & 0x8000 != 0 { -1.0 } else { 1.0 };
    let v = sign * (m as f64) * js::pow(2.0, e as f64 - 16383.0 - 63.0);
    Ok(if v.is_finite() && v > 0.0 { v } else { 1.0 })
}

fn fixed_at(b: &[u8], at: usize) -> R<f64> {
    Ok(bei32(b, at)? as f64 / 65536.0)
}

pub fn is_mcd(b: &[u8]) -> bool {
    b.len() >= FIRST_RECORD + 20 && looks_like_mcd(b)
}

pub fn looks_like_mcd(head: &[u8]) -> bool {
    head.len() >= 8 && be32(head, 0) == Ok(0x822) && be32(head, 4) == Ok(0)
}

/// mcdRecords: (at, size, type) for each record; a file that doesn't chain is the TypeScript's to throw for.
pub fn records(b: &[u8]) -> R<Vec<(usize, usize, u8)>> {
    if !is_mcd(b) {
        return Err(to_typescript("not a MiniCAD 7 drawing: the TypeScript's to say"));
    }
    let mut out = Vec::new();
    let mut p = FIRST_RECORD;
    while p < b.len() {
        if b.len() - p < 20 {
            return Err(to_typescript("records that end short: the TypeScript's to say"));
        }
        let size = be32(b, p)? as usize;
        let mark = be32(b, p + 4)?;
        if size < 20 || p + size > b.len() || (mark != MARK && mark != 0) {
            return Err(to_typescript("records that do not chain: the TypeScript's to say"));
        }
        out.push((p, size, b[p + TYPE_AT]));
        p += size;
    }
    Ok(out)
}

fn skip(skipped: &mut Vec<(String, u32)>, why: String) {
    match skipped.iter_mut().find(|(w, _)| *w == why) {
        Some((_, n)) => *n += 1,
        None => skipped.push((why, 1)),
    }
}

fn two_points(b: &[u8], p: usize) -> R<Rect> {
    let a = point_at(b, p + GEOM_AT)?;
    let c = point_at(b, p + GEOM_AT + 8)?;
    Ok(Rect { x0: a.x, y0: a.y, x1: c.x, y1: c.y })
}

/// readMcd.
pub fn read_mcd(b: &[u8]) -> R<Read> {
    let recs = records(b)?;
    let mut out = Read { records: recs.len(), ..Default::default() };
    let s = &mut out.skipped;
    let mut open: Vec<(u8, i64)> = Vec::new();
    let mut layer: i64 = -1;
    for &(p, size, t) in &recs {
        if t == 0 {
            if open.pop().is_none() {
                skip(s, "stray type 0 record (no list open)".into());
            }
            continue;
        }
        let def = open.iter().rev().find(|(ty, _)| *ty == DEFINITION).map(|(_, n)| *n as u32);
        let item = Item { layer, def };
        match t {
            LAYER => {
                let name = layer_name_at(b, p, size)?;
                let n = out.layers.len();
                match name {
                    Some(nm) => out.layers.push(nm),
                    None => {
                        out.layers.push(format!("Layer {}", n + 1).encode_utf16().collect());
                        skip(s, "layer name not a Pascal string at +0x4e".into());
                    }
                }
                out.scales.push(if size >= LAYER_SCALE_AT + 10 { extended_at(b, p + LAYER_SCALE_AT)? } else { 1.0 });
                layer = out.layers.len() as i64 - 1;
            }
            DEFINITION => {
                if size >= GEOM_AT + 16 {
                    out.definitions.push(McdBox { name: be16(b, p + DEF_NAME_AT)?, p0: point_at(b, p + GEOM_AT)?, p1: point_at(b, p + GEOM_AT + 8)?, layer });
                }
            }
            INSTANCE => {
                if def.is_some() {
                    skip(s, "symbol instance inside a symbol definition".into());
                } else if size == INSTANCE_SIZE {
                    out.instances.push(McdBox { name: be16(b, p + INSTANCE_NAME_AT)?, p0: point_at(b, p + GEOM_AT)?, p1: point_at(b, p + GEOM_AT + 8)?, layer });
                } else {
                    skip(s, "symbol instance of another size".into());
                }
            }
            LINE => {
                if size == LINE_SIZE {
                    out.lines.push((item, point_at(b, p + GEOM_AT)?, point_at(b, p + GEOM_AT + 8)?));
                } else {
                    skip(s, "line of another size".into());
                }
            }
            RECTANGLE => {
                if size == RECT_SIZE {
                    out.rects.push((item, two_points(b, p)?));
                } else {
                    skip(s, "rectangle of another size".into());
                }
            }
            ROUNDED => {
                if size == ROUND_SIZE {
                    let r = two_points(b, p)?;
                    let dy = js::max(0.0, bei32(b, p + ROUND_DIAM_AT)? as f64) / UNITS_PER_INCH;
                    let dx = js::max(0.0, bei32(b, p + ROUND_DIAM_AT + 4)? as f64) / UNITS_PER_INCH;
                    out.round_rects.push((item, r, dx / 2.0, dy / 2.0));
                } else {
                    skip(s, "rounded rectangle of another size".into());
                }
            }
            OVAL => {
                if size == OVAL_SIZE {
                    out.ovals.push((item, two_points(b, p)?));
                } else {
                    skip(s, "oval of another size".into());
                }
            }
            ARC => {
                if size == ARC_SIZE {
                    let y0 = bei32(b, p + GEOM_AT)? as f64 / UNITS_PER_INCH;
                    let x0 = bei32(b, p + GEOM_AT + 4)? as f64 / UNITS_PER_INCH;
                    let y1 = bei32(b, p + GEOM_AT + 8)? as f64 / UNITS_PER_INCH;
                    let x1 = bei32(b, p + GEOM_AT + 12)? as f64 / UNITS_PER_INCH;
                    let start = fixed_at(b, p + ARC_START_AT)?;
                    let sweep = fixed_at(b, p + ARC_SWEEP_AT)?;
                    if sweep == 0.0 {
                        skip(s, "arc with no sweep".into());
                    } else {
                        let center = Pt { x: (x0 + x1) / 2.0, y: (y0 + y1) / 2.0 };
                        out.arcs.push((item, Arc { center, rx: (x1 - x0).abs() / 2.0, ry: (y1 - y0).abs() / 2.0, start, sweep }));
                    }
                } else {
                    skip(s, "arc of another size".into());
                }
            }
            POLYGON => {
                let n = be16(b, p + POLY_N_AT)? as usize;
                if n >= 2 && size == POLY_VERTICES_AT + 8 * n {
                    let points = (0..n).map(|i| point_at(b, p + POLY_VERTICES_AT + 8 * i)).collect::<R<Vec<_>>>()?;
                    let closed = be16(b, p + POLY_FLAGS_AT)? & 1 == 1;
                    out.polygons.push((item, points, closed));
                } else {
                    skip(s, "polygon not 46 + 8n bytes".into());
                }
            }
            POLYLINE => {
                let n = be16(b, p + POLY_N_AT)? as usize;
                if n >= 2 && size == POLY_VERTICES_AT + POLYLINE_VERTEX_SIZE * n {
                    let mut pl = Polyline { points: Vec::with_capacity(n), closed: be16(b, p + POLY_FLAGS_AT)? & 1 == 1, kinds: Vec::with_capacity(n), radii: Vec::with_capacity(n), hidden: Vec::new() };
                    for i in 0..n {
                        let at = p + POLY_VERTICES_AT + POLYLINE_VERTEX_SIZE * i;
                        pl.points.push(point_at(b, at)?);
                        let kind = match b[at + VERTEX_KIND_AT] {
                            1 => "bezier",
                            2 => "cubic",
                            3 => "arc",
                            4 => "through",
                            _ => "corner",
                        };
                        pl.kinds.push(kind);
                        pl.radii.push(if kind == "arc" { js::max(0.0, bei32(b, at + VERTEX_RADIUS_AT)? as f64) / UNITS_PER_INCH } else { 0.0 });
                        if b[at + VERTEX_EDGE_AT] & 0x80 == 0 {
                            pl.hidden.push(i);
                        }
                    }
                    out.polylines.push((item, pl));
                } else {
                    skip(s, "polyline not 46 + 18n bytes".into());
                }
            }
            TEXT => {
                let text = if size > TEXT_AT { text_at(b, p + TEXT_AT, p + size) } else { None };
                match text {
                    Some(text) => out.texts.push((item, point_at(b, p + GEOM_AT)?, text)),
                    None => skip(s, "text with no string, or a control character after its string starts".into()),
                }
            }
            GROUP => {}
            _ => {
                if !STRUCTURAL.contains(&t) {
                    skip(s, format!("type {t}"));
                }
            }
        }
        if OPENERS.contains(&t) {
            open.push((t, if t == DEFINITION { be16(b, p + DEF_NAME_AT)? as i64 } else { -1 }));
        }
    }
    Ok(out)
}

// ---- mcdShapes ---------------------------------------------------------------------------------------------

/// similarity: the turn, scale and offset that carry d0 to q0 and d1 to q1 (an offset only for a degenerate box).
pub struct Similarity {
    d0: Pt,
    q0: Pt,
    turn: Option<(f64, f64)>,
}

impl Similarity {
    pub fn new(d0: Pt, d1: Pt, q0: Pt, q1: Pt) -> Similarity {
        let vx = d1.x - d0.x;
        let vy = d1.y - d0.y;
        let wx = q1.x - q0.x;
        let wy = q1.y - q0.y;
        let vl = js::hypot2(vx, vy);
        let wl = js::hypot2(wx, wy);
        if vl < 1e-9 || wl < 1e-9 {
            return Similarity { d0, q0, turn: None };
        }
        let s = wl / vl;
        let turn = js::atan2(wy, wx) - js::atan2(vy, vx);
        Similarity { d0, q0, turn: Some((js::cos(turn) * s, js::sin(turn) * s)) }
    }

    pub fn at(&self, p: Pt) -> Pt {
        match self.turn {
            None => Pt { x: p.x - self.d0.x + self.q0.x, y: p.y - self.d0.y + self.q0.y },
            Some((c, k)) => {
                let dx = p.x - self.d0.x;
                let dy = p.y - self.d0.y;
                Pt { x: self.q0.x + c * dx - k * dy, y: self.q0.y + k * dx + c * dy }
            }
        }
    }
}

fn pt(p: Pt) -> Value {
    Obj::new().set("x", p.x).set("y", p.y).into()
}

fn pts(ps: &[Pt]) -> Value {
    Value::Arr(ps.iter().map(|&p| pt(p)).collect())
}

fn text_value(t: &[u16]) -> Value {
    js::string_from_utf16(t)
}

/// boxCorners: the four corners through f, and whether they still stand square to the axes.
fn box_corners(r: &Rect, f: &dyn Fn(Pt) -> Pt) -> ([Pt; 4], bool) {
    let corners = [f(Pt { x: r.x0, y: r.y0 }), f(Pt { x: r.x1, y: r.y0 }), f(Pt { x: r.x1, y: r.y1 }), f(Pt { x: r.x0, y: r.y1 })];
    let (a, b, d) = (corners[0], corners[1], corners[3]);
    let tol = 1e-6 * (1.0 + a.x.abs() + a.y.abs());
    let level = (a.y - b.y).abs() < tol && (a.x - d.x).abs() < tol;
    let upright = (a.x - b.x).abs() < tol && (a.y - d.y).abs() < tol;
    (corners, level || upright)
}

fn polygon(points: &[Pt], closed: bool) -> Value {
    Obj::new().set("kind", "polygon").set("points", pts(points)).set("closed", closed).into()
}

fn rect_shape(r: &Rect, f: &dyn Fn(Pt) -> Pt) -> Value {
    let (c, square) = box_corners(r, f);
    if !square {
        return polygon(&c, true);
    }
    Obj::new().set("kind", "rect").set("x0", c[0].x).set("y0", c[0].y).set("x1", c[2].x).set("y1", c[2].y).into()
}

fn oval_shape(o: &Rect, f: &dyn Fn(Pt) -> Pt) -> Value {
    let (c, square) = box_corners(o, f);
    let (a, cc) = (c[0], c[2]);
    if square {
        return Obj::new()
            .set("kind", "arc")
            .set("center", pt(Pt { x: (a.x + cc.x) / 2.0, y: (a.y + cc.y) / 2.0 }))
            .set("radius", (cc.x - a.x).abs() / 2.0)
            .set("radiusY", (cc.y - a.y).abs() / 2.0)
            .set("startAngle", 0.0)
            .set("sweepAngle", 360.0)
            .into();
    }
    let cx = (o.x0 + o.x1) / 2.0;
    let cy = (o.y0 + o.y1) / 2.0;
    let rx = (o.x1 - o.x0).abs() / 2.0;
    let ry = (o.y1 - o.y0).abs() / 2.0;
    let points: Vec<Pt> = (0..96)
        .map(|i| {
            let t = (2.0 * PI * i as f64) / 96.0;
            f(Pt { x: cx + rx * js::cos(t), y: cy + ry * js::sin(t) })
        })
        .collect();
    polygon(&points, true)
}

fn is_turned(deg: f64) -> bool {
    let m = deg.abs() % 360.0;
    js::min(m, 360.0 - m) > 1e-9
}

fn arc_shape(a: &Arc, f: &dyn Fn(Pt) -> Pt, k: f64, turn_deg: f64) -> Value {
    let full = a.sweep.abs() >= 360.0;
    let circle = (a.rx - a.ry).abs() <= 1e-9 * js::max(1.0, a.rx);
    let turned = is_turned(turn_deg);
    if circle || !turned {
        let center = f(a.center);
        let start_angle = 90.0 - a.start + turn_deg;
        let o = Obj::new().set("kind", "arc").set("center", pt(center)).set("radius", a.rx * k);
        let o = if circle { o } else { o.set("radiusY", a.ry * k) };
        return o.set("startAngle", start_angle).set("sweepAngle", -a.sweep).into();
    }
    let steps = js::min(360.0, js::max(12.0, (a.sweep.abs() / 2.5).ceil())) as usize;
    let mut points: Vec<Pt> = (0..=steps)
        .map(|i| {
            let t = ((a.start + (a.sweep * i as f64) / steps as f64) * PI) / 180.0;
            f(Pt { x: a.center.x + a.rx * js::sin(t), y: a.center.y + a.ry * js::cos(t) })
        })
        .collect();
    if full {
        points.pop();
    }
    polygon(&points, full)
}

fn polyline_shape(p: &Polyline, f: &dyn Fn(Pt) -> Pt, k: f64) -> Value {
    let mapped: Vec<Pt> = p.points.iter().map(|&q| f(q)).collect();
    let o = Obj::new()
        .set("kind", "polyline")
        .set("points", pts(&mapped))
        .set("closed", p.closed)
        .set("vertices", Value::Arr(p.kinds.iter().map(|&s| Value::from(s)).collect()))
        .set("radii", Value::Arr(p.radii.iter().map(|&r| Value::Num(r * k)).collect()));
    if p.hidden.is_empty() {
        o.into()
    } else {
        o.set("hidden", Value::Arr(p.hidden.iter().map(|&i| Value::Num(i as f64)).collect())).into()
    }
}

fn round_shape(r: &Rect, rrx: f64, rry: f64, f: &dyn Fn(Pt) -> Pt, k: f64, turn_deg: f64) -> Value {
    let (c, square) = box_corners(r, f);
    let turned = is_turned(turn_deg);
    let w = (r.x1 - r.x0).abs();
    let h = (r.y1 - r.y0).abs();
    let rx = js::min(rrx, w / 2.0);
    let ry = js::min(rry, h / 2.0);
    if square && !turned {
        let (a, cc) = (c[0], c[2]);
        let rx_mm = rx * k;
        let ry_mm = ry * k;
        return Obj::new()
            .set("kind", "roundrect")
            .set("x0", a.x)
            .set("y0", a.y)
            .set("x1", cc.x)
            .set("y1", cc.y)
            .set("rx", js::min(rx_mm, (cc.x - a.x).abs() / 2.0))
            .set("ry", js::min(ry_mm, (cc.y - a.y).abs() / 2.0))
            .into();
    }
    let xl = js::min(r.x0, r.x1);
    let xh = js::max(r.x0, r.x1);
    let yl = js::min(r.y0, r.y1);
    let yh = js::max(r.y0, r.y1);
    let steps = 8.0;
    let mut points: Vec<Pt> = Vec::with_capacity(36);
    let mut quarter = |cx: f64, cy: f64, from: f64| {
        for i in 0..=8 {
            let t = from + (PI / 2.0) * (i as f64 / steps);
            points.push(f(Pt { x: cx + rx * js::cos(t), y: cy + ry * js::sin(t) }));
        }
    };
    quarter(xh - rx, yl + ry, -PI / 2.0);
    quarter(xh - rx, yh - ry, 0.0);
    quarter(xl + rx, yh - ry, PI / 2.0);
    quarter(xl + rx, yl + ry, PI);
    polygon(&points, true)
}

fn line_value(a: Pt, b: Pt) -> Value {
    Obj::new().set("kind", "line").set("a", pt(a)).set("b", pt(b)).into()
}

fn text_shape(at: Pt, text: &[u16], height: f64) -> Value {
    Obj::new().set("kind", "text").set("at", pt(at)).set("text", text_value(text)).set("height", height).into()
}

/// mcdShapes: [(layer, shape)] and the instances whose definition is not in the file.
pub fn shapes(read: &Read) -> (Vec<(i64, Value)>, usize) {
    let mut out: Vec<(i64, Value)> = Vec::new();
    let scale_of = |n: i64| -> f64 { if n >= 0 && (n as usize) < read.scales.len() { read.scales[n as usize] } else { 1.0 } };
    let mm_of = |n: i64, q: Pt| -> Pt {
        let s = scale_of(n) * MM_PER_INCH;
        Pt { x: q.x * s, y: q.y * s }
    };
    for (it, a, b) in &read.lines {
        if it.def.is_none() {
            out.push((it.layer, line_value(mm_of(it.layer, *a), mm_of(it.layer, *b))));
        }
    }
    for (it, r) in &read.rects {
        if it.def.is_none() {
            out.push((it.layer, rect_shape(r, &|q| mm_of(it.layer, q))));
        }
    }
    for (it, r, rx, ry) in &read.round_rects {
        if it.def.is_none() {
            out.push((it.layer, round_shape(r, *rx, *ry, &|q| mm_of(it.layer, q), scale_of(it.layer) * MM_PER_INCH, 0.0)));
        }
    }
    for (it, o) in &read.ovals {
        if it.def.is_none() {
            out.push((it.layer, oval_shape(o, &|q| mm_of(it.layer, q))));
        }
    }
    for (it, a) in &read.arcs {
        if it.def.is_none() {
            out.push((it.layer, arc_shape(a, &|q| mm_of(it.layer, q), scale_of(it.layer) * MM_PER_INCH, 0.0)));
        }
    }
    for (it, points, closed) in &read.polygons {
        if it.def.is_none() {
            let m: Vec<Pt> = points.iter().map(|&q| mm_of(it.layer, q)).collect();
            out.push((it.layer, polygon(&m, *closed)));
        }
    }
    for (it, pl) in &read.polylines {
        if it.def.is_none() {
            out.push((it.layer, polyline_shape(pl, &|q| mm_of(it.layer, q), scale_of(it.layer) * MM_PER_INCH)));
        }
    }
    for (it, at, text) in &read.texts {
        if it.def.is_none() {
            out.push((it.layer, text_shape(mm_of(it.layer, *at), text, TEXT_PAPER_MM * scale_of(it.layer))));
        }
    }
    let mut unplaced = 0;
    for inst in &read.instances {
        let Some(def) = read.definitions.iter().find(|d| d.name == inst.name) else {
            unplaced += 1;
            continue;
        };
        let to = Similarity::new(def.p0, def.p1, inst.p0, inst.p1);
        let n = inst.layer;
        let mm = |q: Pt| mm_of(n, to.at(q));
        let origin = to.at(Pt { x: 0.0, y: 0.0 });
        let ex = to.at(Pt { x: 1.0, y: 0.0 });
        let turn_deg = (js::atan2(ex.y - origin.y, ex.x - origin.x) * 180.0) / PI;
        let k = js::hypot2(ex.x - origin.x, ex.y - origin.y) * scale_of(n) * MM_PER_INCH;
        let mine = |d: Option<u32>| d == Some(inst.name);
        for (it, a, b) in &read.lines {
            if mine(it.def) {
                out.push((n, line_value(mm(*a), mm(*b))));
            }
        }
        for (it, r) in &read.rects {
            if mine(it.def) {
                out.push((n, rect_shape(r, &mm)));
            }
        }
        for (it, r, rx, ry) in &read.round_rects {
            if mine(it.def) {
                out.push((n, round_shape(r, *rx, *ry, &mm, k, turn_deg)));
            }
        }
        for (it, o) in &read.ovals {
            if mine(it.def) {
                out.push((n, oval_shape(o, &mm)));
            }
        }
        for (it, a) in &read.arcs {
            if mine(it.def) {
                out.push((n, arc_shape(a, &mm, k, turn_deg)));
            }
        }
        for (it, points, closed) in &read.polygons {
            if mine(it.def) {
                let m: Vec<Pt> = points.iter().map(|&q| mm(q)).collect();
                out.push((n, polygon(&m, *closed)));
            }
        }
        for (it, pl) in &read.polylines {
            if mine(it.def) {
                out.push((n, polyline_shape(pl, &mm, k)));
            }
        }
        for (it, at, text) in &read.texts {
            if mine(it.def) {
                out.push((n, text_shape(mm(*at), text, TEXT_PAPER_MM * scale_of(n))));
            }
        }
    }
    (out, unplaced)
}

// ---- values ------------------------------------------------------------------------------------------------

fn item(o: Obj, it: &Item) -> Obj {
    o.set("layer", it.layer as f64).set("def", it.def.map(|d| Value::Num(d as f64)).unwrap_or(Value::Null))
}

fn rect_fields(o: Obj, r: &Rect) -> Obj {
    o.set("x0", r.x0).set("y0", r.y0).set("x1", r.x1).set("y1", r.y1)
}

fn box_value(b: &McdBox) -> Value {
    Obj::new().set("name", b.name as f64).set("p0", pt(b.p0)).set("p1", pt(b.p1)).set("layer", b.layer as f64).into()
}

pub fn read_value(r: &Read) -> Value {
    let arr = |v: Vec<Value>| Value::Arr(v);
    Obj::new()
        .set("records", r.records as f64)
        .set("layers", arr(r.layers.iter().map(|l| text_value(l)).collect()))
        .set("scales", arr(r.scales.iter().map(|&s| Value::Num(s)).collect()))
        .set("lines", arr(r.lines.iter().map(|(it, a, b)| item(Obj::new(), it).set("a", pt(*a)).set("b", pt(*b)).into()).collect()))
        .set("rects", arr(r.rects.iter().map(|(it, x)| rect_fields(item(Obj::new(), it), x).into()).collect()))
        .set("roundRects", arr(r.round_rects.iter().map(|(it, x, rx, ry)| rect_fields(item(Obj::new(), it), x).set("rx", *rx).set("ry", *ry).into()).collect()))
        .set("ovals", arr(r.ovals.iter().map(|(it, x)| rect_fields(item(Obj::new(), it), x).into()).collect()))
        .set(
            "arcs",
            arr(r.arcs.iter().map(|(it, a)| item(Obj::new(), it).set("center", pt(a.center)).set("rx", a.rx).set("ry", a.ry).set("start", a.start).set("sweep", a.sweep).into()).collect()),
        )
        .set("polygons", arr(r.polygons.iter().map(|(it, p, c)| item(Obj::new(), it).set("points", pts(p)).set("closed", *c).into()).collect()))
        .set(
            "polylines",
            arr(r
                .polylines
                .iter()
                .map(|(it, p)| {
                    item(Obj::new(), it)
                        .set("points", pts(&p.points))
                        .set("closed", p.closed)
                        .set("kinds", Value::Arr(p.kinds.iter().map(|&k| Value::from(k)).collect()))
                        .set("radii", Value::Arr(p.radii.iter().map(|&x| Value::Num(x)).collect()))
                        .set("hidden", Value::Arr(p.hidden.iter().map(|&i| Value::Num(i as f64)).collect()))
                        .into()
                })
                .collect()),
        )
        .set("texts", arr(r.texts.iter().map(|(it, at, t)| item(Obj::new(), it).set("at", pt(*at)).set("text", text_value(t)).into()).collect()))
        .set("definitions", arr(r.definitions.iter().map(box_value).collect()))
        .set("instances", arr(r.instances.iter().map(box_value).collect()))
        .set("skipped", r.skipped.iter().fold(Obj::new(), |o, (w, n)| o.set(w.clone(), *n as f64)))
        .into()
}

fn shapes_value(shapes: Vec<(i64, Value)>) -> Value {
    Value::Arr(shapes.into_iter().map(|(layer, shape)| Obj::new().set("layer", layer as f64).set("shape", shape).into()).collect())
}

fn bytes_of(v: &Value) -> R<&[u8]> {
    v.as_bytes().ok_or_else(|| to_typescript("an input that is not bytes"))
}

fn pt_of(v: &Value) -> R<Pt> {
    let n = |k: &str| v.get(k).as_f64().ok_or_else(|| to_typescript("a point that is not {x, y}"));
    Ok(Pt { x: n("x")?, y: n("y")? })
}

pub fn call(op: u32, input: &Value) -> R<Value> {
    match op {
        1150 => Ok(read_value(&read_mcd(bytes_of(input.at(0))?)?)),
        1151 => {
            let read = read_mcd(bytes_of(input.at(0))?)?;
            let (s, unplaced) = shapes(&read);
            Ok(Obj::new().set("shapes", shapes_value(s)).set("unplaced", unplaced as f64).into())
        }
        1152 => {
            let read = read_mcd(bytes_of(input.at(0))?)?;
            let (s, unplaced) = shapes(&read);
            Ok(Obj::new().set("read", read_value(&read)).set("shapes", shapes_value(s)).set("unplaced", unplaced as f64).into())
        }
        1153 => Ok(Value::Bool(is_mcd(bytes_of(input.at(0))?))),
        1154 => Ok(Value::Bool(looks_like_mcd(bytes_of(input.at(0))?))),
        1155 => Ok(Value::Arr(
            records(bytes_of(input.at(0))?)?
                .into_iter()
                .map(|(at, size, ty)| Obj::new().set("at", at as f64).set("size", size as f64).set("type", ty as f64).into())
                .collect(),
        )),
        1156 => {
            let sim = Similarity::new(pt_of(input.at(0))?, pt_of(input.at(1))?, pt_of(input.at(2))?, pt_of(input.at(3))?);
            let list = input.at(4).as_arr().ok_or_else(|| to_typescript("points that are not a list"))?;
            Ok(Value::Arr(list.iter().map(|p| pt_of(p).map(|q| pt(sim.at(q)))).collect::<R<Vec<_>>>()?))
        }
        _ => Err(format!("no operation {op}")),
    }
}
