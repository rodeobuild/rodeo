//! emfPlus.ts's PlusPlayer in Rust, step for step: the EMF+ records of a file's comments (objects, state and transforms,
//! clips, fills and lines, paths, curves, text by its font, images), played into the player the GDI records draw into.
//! Coordinates are the EMF's device pixels; the player's mapping does the rest. Each call takes the player it draws into.

use crate::clip::{self, ClipOp, Region};
use crate::image::{encoded_image, raw_rgb};
use crate::player::{Brush, Font, Pen, Player, Rect, Xform, ASCENT, DESCENT, IDENTITY, RGN_AND, RGN_DIFF, RGN_OR, RGN_XOR};
use crate::plus_obj::*;
use crate::types::{Col, Sub, P};
use rodeo_codecs::dib::Rgb;
use rodeo_format::js;
use std::rc::Rc;

/// The records an embedded dual metafile's EMF+ records play when only its images are drawn (IMAGES_ONLY).
const IMAGES_ONLY: [u32; 15] = [0x4008, 0x4025, 0x4026, 0x4027, 0x4028, 0x4029, 0x402a, 0x402b, 0x402c, 0x402d, 0x402e, 0x402f, 0x4030, 0x401a, 0x401b];
const REC_DRAWIMAGE: u32 = 0x401a;

/// The most tiles of a tiling path gradient drawn over one fill.
const MAX_GRADIENT_TILES: f64 = 64.0;
/// The region of the whole plane, as a box far larger than any page (in page points).
const WHOLE_PLANE_PT: f64 = 1e7;
/// The largest multipart object gathered.
const MAX_OBJECT: f64 = 64.0 * 1024.0 * 1024.0;
/// How deep embedded metafiles may nest (MAX_EMBED_DEPTH in read.ts).
const MAX_EMBED_DEPTH: u32 = 4;

const UNIT_WORLD: u32 = 0;

/// JavaScript's truthiness for a number.
fn truthy(x: f64) -> bool {
    x != 0.0 && !x.is_nan()
}

/// The millimetres one unit of an EMF+ unit type is, or None for world and display units (unitMm).
fn unit_mm(unit: u32) -> Option<f64> {
    match unit {
        2 => None,
        3 => Some(25.4 / 72.0),
        4 => Some(25.4),
        5 => Some(25.4 / 300.0),
        6 => Some(1.0),
        _ => None,
    }
}

/// The matrix a then b: a point goes through a first (then).
fn then(a: Xform, b: Xform) -> Xform {
    [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3], a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5]]
}

fn apply(m: Xform, x: f64, y: f64) -> P {
    P { x: x * m[0] + y * m[2] + m[4], y: x * m[1] + y * m[3] + m[5] }
}

/// A state a Save or a container keeps: the world and page transforms and the clip in force.
#[derive(Clone)]
struct Saved {
    world: Xform,
    page: f64,
    clip: Option<Region>,
}

/// A rectangle as the records read it: x, y, width and height.
#[derive(Clone, Copy)]
struct Rc4 {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
}

/// A multipart object being gathered: its first record's flags, its total size and its bytes so far.
struct Pending {
    flags: u32,
    total: f64,
    buf: Vec<u8>,
}

pub struct PlusPlayer {
    world: Xform,
    /// device pixels per unit of the page transform (1 for pixels, the world's own units)
    page: f64,
    /// the object table, by id (the low byte of an object record's flags)
    objects: Vec<Option<Obj>>,
    saved: std::collections::HashMap<u32, Saved>,
    containers: std::collections::HashMap<u32, Saved>,
    /// set for an embedded dual metafile: only its state and image records play
    pub images_only: bool,
    pending: Option<Pending>,
    mm_per_px: f64,
    /// how many embedded metafiles this file is nested in (0 for the file itself)
    depth: u32,
}

impl PlusPlayer {
    /// A player for a file at `depth` whose device pixel is `mm_per_px` millimetres (new PlusPlayer).
    pub fn new(mm_per_px: f64, depth: u32) -> PlusPlayer {
        PlusPlayer {
            world: IDENTITY,
            page: 1.0,
            objects: vec![None; 256],
            saved: Default::default(),
            containers: Default::default(),
            images_only: false,
            pending: None,
            mm_per_px,
            depth,
        }
    }

    /// The object a key names: keys past the table (never set) are undefined.
    fn obj(&self, key: u32) -> Option<&Obj> {
        self.objects.get(key as usize).and_then(|o| o.as_ref())
    }

    fn set_obj(&mut self, id: u32, o: Obj) {
        self.objects[id as usize] = Some(o);
    }

    /// Plays the records of one EMF+ comment: bytes from `start` (after the identifier) to `end` (play).
    pub fn play(&mut self, p: &mut Player, bytes: &[u8], start: f64, end: f64) -> Result<(), String> {
        let mut at = start;
        while at + 12.0 <= end {
            let ty = u16_at(bytes, at)? as u32;
            let flags = u16_at(bytes, at + 2.0)? as u32;
            let size = u32_at(bytes, at + 4.0)? as f64;
            let data_size = u32_at(bytes, at + 8.0)? as f64;
            if size < 12.0 || at + size > end || data_size > size - 12.0 {
                break;
            }
            self.record(p, bytes, ty, flags, at + 12.0, data_size)?;
            at += size;
        }
        Ok(())
    }

    /// The unit's device pixels: a unit of millimetres over the pixel's, or the pixel itself.
    fn unit_px(&self, unit: u32) -> f64 {
        match unit_mm(unit) {
            None => 1.0,
            Some(mm) => mm / self.mm_per_px,
        }
    }

    /// The device pixels a world unit is: the world transform's scale times the page transform's.
    fn world_scale(&self) -> f64 {
        (self.world[0] * self.world[3] - self.world[1] * self.world[2]).abs().sqrt() * self.page
    }

    /// A device point for an EMF+ point, through the world transform and the page transform.
    fn dev(&self, x: f64, y: f64) -> P {
        let q = apply(self.world, x, y);
        P { x: q.x * self.page, y: q.y * self.page }
    }

    /// Page points (the player's) of a figure in EMF+ coordinates.
    fn figure(&self, p: &Player, points: &[P], closed: bool) -> Sub {
        Sub { points: points.iter().map(|q| { let d = self.dev(q.x, q.y); p.pt(d.x, d.y) }).collect(), closed }
    }

    /// A rectangle of four floats (or four 16-bit integers) at `o`.
    fn rect(&self, b: &[u8], o: f64, compressed: bool) -> Result<Rc4, String> {
        if compressed {
            Ok(Rc4 { x: i16_at(b, o)? as f64, y: i16_at(b, o + 2.0)? as f64, w: i16_at(b, o + 4.0)? as f64, h: i16_at(b, o + 6.0)? as f64 })
        } else {
            Ok(Rc4 { x: f32_at(b, o)?, y: f32_at(b, o + 4.0)?, w: f32_at(b, o + 8.0)?, h: f32_at(b, o + 12.0)? })
        }
    }

    /// The brush a fill record names: a colour (flag 0x8000) or a brush object.
    fn brush_of(&self, flags: u32, b: &[u8], o: f64) -> Result<Option<PBrush>, String> {
        if flags & 0x8000 != 0 {
            return Ok(Some(PBrush { color: argb(u32_at(b, o)?), grad: None }));
        }
        let key = u32_at(b, o)? & 0xff;
        Ok(match self.obj(key) {
            Some(Obj::Brush(br)) => Some(br.clone()),
            _ => None,
        })
    }

    /// The pen a draw record names by its index, as a player pen (widths and dashes in device pixels), or None.
    fn pen_of(&self, index: u32) -> Option<Pen> {
        let spec = match self.obj(index) {
            Some(Obj::Pen(s)) => s.clone(),
            _ => return None,
        };
        let colour = spec.colour?;
        // a width in world units follows the world transform's scale; other units are their own pixels
        let scale = if spec.unit == UNIT_WORLD { (self.world[0] * self.world[3] - self.world[1] * self.world[2]).abs().sqrt() * self.page } else { self.unit_px(spec.unit) };
        let width = spec.width * scale;
        Some(Pen {
            color: Some(colour),
            width: if width > 0.0 { Some(width) } else { None },
            dashes: spec.dashes.iter().map(|d| d * width).collect(),
            cap: spec.cap,
            join: spec.join,
        })
    }

    fn fill(&self, p: &mut Player, figs: &[Figure], brush: Option<PBrush>) {
        let brush = match brush {
            Some(b) if !figs.is_empty() => b,
            _ => return,
        };
        match &brush.grad {
            Some(Gradient::Path { .. }) => {
                if let Some(Gradient::Path { centre, inner, outer, boundary, wrap }) = brush.grad.clone() {
                    self.fill_path_gradient(p, figs, centre, inner, outer, &boundary, wrap);
                }
                return;
            }
            Some(Gradient::Linear { .. }) => {
                if let Some(Gradient::Linear { from, to, a, b }) = brush.grad.clone() {
                    self.fill_linear_gradient(p, figs, from, to, a, b);
                }
                return;
            }
            None => {}
        }
        let colour = match brush.color {
            Some(c) => c,
            None => return,
        };
        let subs: Vec<Sub> = figs.iter().map(|f| self.figure(p, &f.points, true)).collect();
        p.draw_with(subs, Some(Brush { color: Some(colour), hatch: None }), None);
    }

    /// A path gradient (fillPathGradient): the boundary again and again, each copy shrunk toward the centre point, from the
    /// boundary inward, in the colour its distance from the centre gives, cut to the figures filled; tiled by its wrap mode.
    fn fill_path_gradient(&self, p: &mut Player, figs: &[Figure], centre: P, inner: Col, outer: Col, boundary: &[Figure], wrap: f64) {
        let layers = 12;
        let outline: &[Figure] = if boundary.is_empty() { figs } else { boundary };
        let base = p.get_clip();
        if !boundary.is_empty() {
            let pts: Vec<Vec<P>> = figs.iter().map(|f| self.figure(p, &f.points, true).points).collect();
            p.clip_with(clip::path_region(&pts), RGN_AND);
        }
        // the tiles of the boundary's box that the figures' box meets (one, the box itself, when the brush does not tile)
        let bx = |fs: &[Figure]| -> (f64, f64, f64, f64) {
            let xs: Vec<f64> = fs.iter().flat_map(|f| f.points.iter().map(|q| q.x)).collect();
            let ys: Vec<f64> = fs.iter().flat_map(|f| f.points.iter().map(|q| q.y)).collect();
            (js::min_of(&xs), js::min_of(&ys), js::max_of(&xs), js::max_of(&ys))
        };
        let tile = bx(outline);
        let (tx0, ty0, tx1, ty1) = tile;
        let w = tx1 - tx0;
        let h = ty1 - ty0;
        let mut tiles: Vec<(f64, f64)> = Vec::new();
        if !boundary.is_empty() && wrap <= 3.0 && w > 0.0 && h > 0.0 {
            let (fx0, fy0, fx1, fy1) = bx(figs);
            let i0 = ((fx0 - tx0) / w).floor();
            let i1 = ((fx1 - tx0) / w).floor();
            let j0 = ((fy0 - ty0) / h).floor();
            let j1 = ((fy1 - ty0) / h).floor();
            if (i1 - i0 + 1.0) * (j1 - j0 + 1.0) <= MAX_GRADIENT_TILES {
                let mut i = i0;
                while i <= i1 {
                    let mut j = j0;
                    while j <= j1 {
                        tiles.push((i, j));
                        j += 1.0;
                    }
                    i += 1.0;
                }
            }
        }
        if tiles.is_empty() {
            tiles.push((0.0, 0.0));
        }
        let flip_x = wrap == 1.0 || wrap == 3.0;
        let flip_y = wrap == 2.0 || wrap == 3.0;
        for &(i, j) in &tiles {
            let at = |q: P| -> P {
                P {
                    x: (if flip_x && i % 2.0 != 0.0 { tx0 + tx1 - q.x } else { q.x }) + i * w,
                    y: (if flip_y && j % 2.0 != 0.0 { ty0 + ty1 - q.y } else { q.y }) + j * h,
                }
            };
            let c = at(centre);
            for k in 0..layers {
                let t = 1.0 - k as f64 / layers as f64;
                let shrunk: Vec<Sub> = outline
                    .iter()
                    .map(|f| {
                        let pts: Vec<P> = f.points.iter().map(|&q0| {
                            let q = at(q0);
                            P { x: c.x + (q.x - c.x) * t, y: c.y + (q.y - c.y) * t }
                        }).collect();
                        self.figure(p, &pts, true)
                    })
                    .collect();
                p.draw_with(shrunk, Some(Brush { color: Some(lerp_colour(inner, outer, t)), hatch: None }), None);
            }
        }
        p.set_clip(base);
        p.note(if tiles.len() > 1 {
            "A path gradient brush is drawn in nested layers from its surround colour toward its centre colour, tiled as its wrap mode says."
        } else {
            "A path gradient brush is drawn in nested layers from its surround colour toward its centre colour."
        });
    }

    /// A linear gradient (fillLinearGradient): bands across its rectangle, each cut to the figures and the clip.
    fn fill_linear_gradient(&self, p: &mut Player, figs: &[Figure], from: P, to: P, a: Col, b: Col) {
        let xs: Vec<f64> = figs.iter().flat_map(|f| f.points.iter().map(|q| q.x)).collect();
        let ys: Vec<f64> = figs.iter().flat_map(|f| f.points.iter().map(|q| q.y)).collect();
        if xs.is_empty() {
            return;
        }
        let pts: Vec<Vec<P>> = figs.iter().map(|f| self.figure(p, &f.points, true).points).collect();
        let shape = clip::path_region(&pts);
        let x0 = js::min_of(&xs);
        let x1 = js::max_of(&xs);
        let y0 = js::min_of(&ys);
        let y1 = js::max_of(&ys);
        let span = to.x - from.x;
        let bands: usize = if span == 0.0 { 1 } else { 32 };
        let base = p.get_clip();
        for k in 0..bands {
            let kf = k as f64;
            let xa = x0 + ((x1 - x0) * kf) / bands as f64;
            let xb = x0 + ((x1 - x0) * (kf + 1.0)) / bands as f64;
            let t = if span == 0.0 { 0.5 } else { js::min(1.0, js::max(0.0, ((xa + xb) / 2.0 - from.x) / span)) };
            let corners: Vec<P> = [P { x: xa, y: y0 }, P { x: xb, y: y0 }, P { x: xb, y: y1 }, P { x: xa, y: y1 }]
                .iter()
                .map(|q| {
                    let d = self.dev(q.x, q.y);
                    p.pt(d.x, d.y)
                })
                .collect();
            p.set_clip(base.clone());
            p.clip_with(shape.clone(), RGN_AND);
            p.clip_with(clip::path_region(&[corners.clone()]), RGN_AND);
            p.draw_with(vec![Sub { points: corners, closed: true }], Some(Brush { color: Some(lerp_colour(a, b, t)), hatch: None }), None);
        }
        p.set_clip(base);
        p.note("A linear gradient brush is drawn in bands across its rectangle, in its two colours.");
    }

    /// Draws figures with a pen (by its object index), then its custom line caps at each open end.
    fn stroke(&self, p: &mut Player, figs: &[Figure], index: u32) {
        self.draw(p, figs, self.pen_of(index));
        let spec = match self.obj(index) {
            Some(Obj::Pen(s)) => s.clone(),
            _ => return,
        };
        let colour = match spec.colour {
            Some(c) => c,
            None => return,
        };
        let pen = match self.pen_of(index) {
            Some(pn) => pn,
            None => return,
        };
        if spec.start_cap.is_none() && spec.end_cap.is_none() {
            return;
        }
        for f in figs {
            let n = f.points.len();
            if f.closed || n < 2 {
                continue;
            }
            let mut fills: Vec<Vec<P>> = Vec::new();
            let mut lines: Vec<(Vec<P>, bool)> = Vec::new();
            if let Some(cap) = &spec.start_cap {
                cap_at(cap, spec.width, f.points[0], f.points[1], &mut fills, &mut lines);
            }
            if let Some(cap) = &spec.end_cap {
                cap_at(cap, spec.width, f.points[n - 1], f.points[n - 2], &mut fills, &mut lines);
            }
            if !fills.is_empty() {
                let subs: Vec<Sub> = fills.iter().map(|pts| self.figure(p, pts, true)).collect();
                p.draw_with(subs, Some(Brush { color: Some(colour), hatch: None }), None);
            }
            if !lines.is_empty() {
                let subs: Vec<Sub> = lines.iter().map(|(pts, closed)| self.figure(p, pts, *closed)).collect();
                p.draw_with(subs, None, Some(pen.clone()));
            }
        }
    }

    fn draw(&self, p: &mut Player, figs: &[Figure], pen: Option<Pen>) {
        let pen = match pen {
            Some(pn) if !figs.is_empty() => pn,
            _ => return,
        };
        let subs: Vec<Sub> = figs.iter().map(|f| self.figure(p, &f.points, f.closed)).collect();
        p.draw_with(subs, None, Some(pen));
    }

    /// One EMF+ record (record): its type, flags, and the data at `d` of `data_size` bytes.
    fn record(&mut self, p: &mut Player, b: &[u8], ty: u32, flags: u32, d: f64, data_size: f64) -> Result<(), String> {
        let compressed = flags & 0x4000 != 0;
        if self.images_only && !IMAGES_ONLY.contains(&ty) {
            return Ok(());
        }
        match ty {
            0x4008 => self.object_record(p, b, flags, d, data_size),
            0x4025 => {
                let key = u32_at(b, d)?;
                let s = self.snapshot(p);
                self.saved.insert(key, s);
                Ok(())
            }
            0x4026 => {
                let key = u32_at(b, d)?;
                if let Some(s) = self.saved.get(&key).cloned() {
                    self.restore(p, &s);
                    self.saved.remove(&key);
                }
                Ok(())
            }
            0x4027 => {
                // destination rectangle, source rectangle and a stack index: the container maps the source onto the destination
                let dst = self.rect(b, d, false)?;
                let src = self.rect(b, d + 16.0, false)?;
                let key = u32_at(b, d + 32.0)?;
                let s = self.snapshot(p);
                self.containers.insert(key, s);
                if truthy(src.w) && truthy(src.h) {
                    let sx = dst.w / src.w;
                    let sy = dst.h / src.h;
                    self.world = then(self.world, [sx, 0.0, 0.0, sy, dst.x - src.x * sx, dst.y - src.y * sy]);
                }
                Ok(())
            }
            0x4028 => {
                let key = u32_at(b, d)?;
                let s = self.snapshot(p);
                self.containers.insert(key, s);
                Ok(())
            }
            0x4029 => {
                let key = u32_at(b, d)?;
                if let Some(c) = self.containers.get(&key).cloned() {
                    self.restore(p, &c);
                    self.containers.remove(&key);
                }
                Ok(())
            }
            0x4031 => {
                p.set_clip(None);
                Ok(())
            }
            0x4032 => {
                // a combine mode in the flags (0 replace, 1 intersect, 2 union, 3 xor, 4 exclude), then the rectangle
                let (x, y, w, h) = (f32_at(b, d)?, f32_at(b, d + 4.0)?, f32_at(b, d + 8.0)?, f32_at(b, d + 12.0)?);
                let corners = [P { x, y }, P { x: x + w, y }, P { x: x + w, y: y + h }, P { x, y: y + h }];
                let dev: Vec<P> = corners.iter().map(|q| self.dev(q.x, q.y)).collect();
                self.clip_to(p, vec![dev], (flags >> 8) & 0xf)
            }
            0x4033 => {
                let key = flags & 0xff;
                let figs = match self.obj(key) {
                    Some(Obj::Path(f)) => f.clone(),
                    _ => {
                        p.skip("clips");
                        return Ok(());
                    }
                };
                let dev: Vec<Vec<P>> = figs.iter().map(|f| f.points.iter().map(|q| self.dev(q.x, q.y)).collect()).collect();
                self.clip_to(p, dev, (flags >> 8) & 0xf)
            }
            0x4035 => {
                // the offset is in world units: its device move is the world and page transforms' linear part on it
                let dx = f32_at(b, d)?;
                let dy = f32_at(b, d + 4.0)?;
                p.offset_clip(self.page * (self.world[0] * dx + self.world[2] * dy), self.page * (self.world[1] * dx + self.world[3] * dy));
                Ok(())
            }
            0x402a => {
                self.world = read_xform(b, d)?;
                Ok(())
            }
            0x402b => {
                self.world = IDENTITY;
                Ok(())
            }
            0x402c => {
                let m = read_xform(b, d)?;
                self.multiply(m, flags);
                Ok(())
            }
            0x402d => {
                let m = [1.0, 0.0, 0.0, 1.0, f32_at(b, d)?, f32_at(b, d + 4.0)?];
                self.multiply(m, flags);
                Ok(())
            }
            0x402e => {
                let m = [f32_at(b, d)?, 0.0, 0.0, f32_at(b, d + 4.0)?, 0.0, 0.0];
                self.multiply(m, flags);
                Ok(())
            }
            0x402f => {
                let a = (f32_at(b, d)? * std::f64::consts::PI) / 180.0;
                let (c, s) = (js::cos(a), js::sin(a));
                self.multiply([c, s, -s, c, 0.0, 0.0], flags);
                Ok(())
            }
            0x4030 => {
                self.page = f32_at(b, d)? * self.unit_px(flags & 0xff);
                Ok(())
            }
            0x400a | 0x400b => {
                // a fill has its brush first; then a count and the rectangles (their pen is the draw's)
                let fill = ty == 0x400a;
                let brush = if fill { self.brush_of(flags, b, d)? } else { None };
                let o = d + if fill { 8.0 } else { 4.0 };
                let size = if compressed { 8.0 } else { 16.0 };
                let count = u32_at(b, d + if fill { 4.0 } else { 0.0 })? as f64;
                let n = js::max(0.0, js::min(count, ((data_size - (o - d)) / size).floor()));
                let mut k = 0.0;
                while k < n {
                    let r = self.rect(b, o + k * size, compressed)?;
                    let figs = vec![Figure { points: vec![P { x: r.x, y: r.y }, P { x: r.x + r.w, y: r.y }, P { x: r.x + r.w, y: r.y + r.h }, P { x: r.x, y: r.y + r.h }], closed: true }];
                    if fill {
                        self.fill(p, &figs, brush.clone());
                    } else {
                        let pen = self.pen_of(flags & 0xff);
                        self.draw(p, &figs, pen);
                    }
                    k += 1.0;
                }
                Ok(())
            }
            0x400c => {
                let brush = self.brush_of(flags, b, d)?;
                let n = u32_at(b, d + 4.0)? as f64;
                let pts = points_at(b, d + 8.0, n, compressed);
                self.fill(p, &[Figure { points: pts, closed: true }], brush);
                Ok(())
            }
            0x400d => {
                let n = u32_at(b, d)? as f64;
                let pts = points_at(b, d + 4.0, n, compressed);
                self.stroke(p, &[Figure { points: pts, closed: flags & 0x2000 != 0 }], flags & 0xff);
                Ok(())
            }
            0x400e | 0x400f => {
                let fill = ty == 0x400e;
                let brush = if fill { self.brush_of(flags, b, d)? } else { None };
                let r = self.rect(b, d + if fill { 4.0 } else { 0.0 }, compressed)?;
                let figs = vec![Figure { points: ellipse(r.x + r.w / 2.0, r.y + r.h / 2.0, r.w / 2.0, r.h / 2.0), closed: true }];
                if fill {
                    self.fill(p, &figs, brush);
                } else {
                    let pen = self.pen_of(flags & 0xff);
                    self.draw(p, &figs, pen);
                }
                Ok(())
            }
            0x4014 => {
                let brush = self.brush_of(flags, b, d)?;
                if let Some(Obj::Path(figs)) = self.obj(flags & 0xff).cloned() {
                    self.fill(p, &figs, brush);
                }
                Ok(())
            }
            0x4015 => {
                if let Some(Obj::Path(figs)) = self.obj(flags & 0xff).cloned() {
                    let key = u32_at(b, d)?;
                    self.stroke(p, &figs, key);
                }
                Ok(())
            }
            0x4019 => {
                // a count, then a start and groups of three (two controls and an end)
                let n = u32_at(b, d)? as f64;
                let pts = points_at(b, d + 4.0, n, compressed);
                let mut curve: Vec<P> = pts.iter().take(1).copied().collect();
                let mut k = 1usize;
                while k + 2 < pts.len() {
                    let p0 = curve[curve.len() - 1];
                    for s in 1..=12 {
                        let t = s as f64 / 12.0;
                        let u = 1.0 - t;
                        curve.push(P {
                            x: u * u * u * p0.x + 3.0 * u * u * t * pts[k].x + 3.0 * u * t * t * pts[k + 1].x + t * t * t * pts[k + 2].x,
                            y: u * u * u * p0.y + 3.0 * u * u * t * pts[k].y + 3.0 * u * t * t * pts[k + 1].y + t * t * t * pts[k + 2].y,
                        });
                    }
                    k += 3;
                }
                self.stroke(p, &[Figure { points: curve, closed: false }], flags & 0xff);
                Ok(())
            }
            0x401c => self.draw_string(p, b, flags, d, data_size),
            0x4002 | 0x4003 | 0x4004 => Ok(()),
            0x401b => self.draw_image_points(p, b, flags, d, data_size, compressed),
            0x4018 => {
                // a tension (float), the offset of the first point, the number of segments drawn and the count, then the points
                let tension = f32_at(b, d)?;
                let from = i32_at(b, d + 4.0)? as f64;
                let segments = i32_at(b, d + 8.0)? as f64;
                let n = u32_at(b, d + 12.0)? as f64;
                let pts = points_at(b, d + 16.0, n, compressed);
                if pts.len() < 2 {
                    return Ok(());
                }
                let len = pts.len() as f64;
                let from0 = js::min(js::max(from, 0.0), len - 1.0);
                let segs = js::max(0.0, js::min(segments, len - 1.0 - from0));
                let curve = cardinal(&pts, tension, false, from0 as usize, segs as usize);
                self.stroke(p, &[Figure { points: curve, closed: false }], flags & 0xff);
                Ok(())
            }
            0x4017 => {
                // a tension (float), the count, then the points; the curve closes through them all
                let tension = f32_at(b, d)?;
                let n = u32_at(b, d + 4.0)? as f64;
                let pts = points_at(b, d + 8.0, n, compressed);
                if pts.len() < 2 {
                    return Ok(());
                }
                let len = pts.len();
                let curve = cardinal(&pts, tension, true, 0, len);
                let pen = self.pen_of(flags & 0xff);
                self.draw(p, &[Figure { points: curve, closed: true }], pen);
                Ok(())
            }
            0x4016 => {
                // a brush (a colour when flag 0x8000 is set), a tension (float), the count, then the points
                let brush = self.brush_of(flags, b, d)?;
                let tension = f32_at(b, d + 4.0)?;
                let n = u32_at(b, d + 8.0)? as f64;
                let pts = points_at(b, d + 12.0, n, compressed);
                if pts.len() < 2 {
                    return Ok(());
                }
                let len = pts.len();
                let curve = cardinal(&pts, tension, true, 0, len);
                self.fill(p, &[Figure { points: curve, closed: true }], brush);
                Ok(())
            }
            0x4034 => {
                // a region object (the flags' low byte is its id, bits 8 to 11 its combine mode), built in the current transforms
                match self.obj(flags & 0xff).cloned() {
                    Some(Obj::Region(node)) => {
                        let shape = self.region_of(p, &node);
                        self.apply_clip(p, shape, (flags >> 8) & 0xf)
                    }
                    _ => {
                        p.skip("clips");
                        Ok(())
                    }
                }
            }
            REC_DRAWIMAGE => {
                // a DrawImage record is not read here (no sample in the public set has one), so it is counted
                p.skip("EMF+ images");
                Ok(())
            }
            _ => Ok(()),
        }
    }

    /// A DrawString record: a brush (an ARGB colour when flag 0x8000 is set, else a brush object), a string format, the
    /// string's length, the layout rectangle, then the UTF-16 characters; the font is the flags' low byte.
    fn draw_string(&mut self, p: &mut Player, b: &[u8], flags: u32, d: f64, data_size: f64) -> Result<(), String> {
        let spec = match self.obj(flags & 0xff) {
            Some(Obj::Font(f)) if data_size >= 28.0 => f.clone(),
            _ => {
                p.skip("EMF+ text");
                return Ok(());
            }
        };
        let colour: Option<Col> = if flags & 0x8000 != 0 {
            argb(u32_at(b, d)?)
        } else {
            match self.obj(u32_at(b, d)?) {
                Some(Obj::Brush(br)) => br.color,
                _ => {
                    p.skip("EMF+ text");
                    return Ok(());
                }
            }
        };
        // a string format sets the alignment; without one the text is near (left and top)
        let fmt_key = u32_at(b, d + 4.0)?;
        let fmt = match self.obj(fmt_key) {
            Some(Obj::Format(f)) => *f,
            _ => FormatSpec { h: 0, v: 0 },
        };
        let n = js::min(u32_at(b, d + 8.0)? as f64, ((data_size - 28.0) / 2.0).floor());
        let layout = self.rect(b, d + 12.0, false)?;
        let mut units: Vec<u16> = Vec::new();
        let mut k = 0.0;
        while k < n {
            units.push(u16_at(b, d + 28.0 + k * 2.0)?);
            k += 1.0;
        }
        let colour = match colour {
            Some(c) if !units.is_empty() => c,
            _ => return Ok(()),
        };
        // the em in device pixels; a font's size in world or pixel units follows the world and page transforms
        let s = self.world_scale();
        let em = if unit_mm(spec.unit).is_none() { spec.em_size * s } else { spec.em_size * self.unit_px(spec.unit) };
        // the line's height in world units, to centre or end the block in the layout rectangle
        let line_world = ((ASCENT + DESCENT) * em) / (if truthy(s) { s } else { 1.0 });
        // the anchor is a point on the layout's top edge (or its bottom, for a far vertical alignment)
        let x = if fmt.h == 1 {
            layout.x + layout.w / 2.0
        } else if fmt.h == 2 {
            layout.x + layout.w
        } else {
            layout.x
        };
        let mut y = layout.y;
        let mut v_align = 0u32;
        if fmt.v == 1 {
            y = layout.y + (layout.h - line_world) / 2.0;
        } else if fmt.v == 2 {
            y = layout.y + layout.h;
            v_align = 8;
        }
        let h_align = if fmt.h == 1 {
            6
        } else if fmt.h == 2 {
            2
        } else {
            0
        };
        // the baseline's angle from the world transform, as the text's escapement (tenths of a degree, anticlockwise)
        let escapement = -js::round((js::atan2(self.world[1], self.world[0]) * 1800.0) / std::f64::consts::PI);
        let reference = self.dev(x, y);
        let font = Font { height: -em, escapement, face: spec.face.clone(), bold: spec.bold, italic: spec.italic };
        p.text_with(reference, &units, colour, font, h_align | v_align);
        Ok(())
    }

    /// A DrawImagePoints record: an image attributes id, the source unit, the source rectangle, a count and the destination's
    /// points: top left, top right and bottom left of a box, or a parallelogram that is turned.
    fn draw_image_points(&mut self, p: &mut Player, b: &[u8], flags: u32, d: f64, data_size: f64, compressed: bool) -> Result<(), String> {
        let image = match self.obj(flags & 0xff) {
            Some(Obj::Image(im)) if data_size >= 28.0 => im.clone(),
            _ => {
                p.skip("EMF+ images");
                return Ok(());
            }
        };
        let src = self.rect(b, d + 8.0, false)?;
        let n = js::min(u32_at(b, d + 24.0)? as f64, 3.0);
        let pts = points_at(b, d + 28.0, n, compressed);
        if pts.len() < 3 {
            p.skip("EMF+ images");
            return Ok(());
        }
        if image.kind == ImageKind::Metafile {
            // a metafile is drawn into the parallelogram its three corners give, whatever its shape
            let c0 = self.dev(pts[0].x, pts[0].y);
            let c1 = self.dev(pts[1].x, pts[1].y);
            let c2 = self.dev(pts[2].x, pts[2].y);
            if image.metafile_type < 3 || image.metafile_type > 5 {
                p.skip("embedded metafiles");
            } else {
                self.embed(p, &image.bytes, c0, c1, c2);
            }
            return Ok(());
        }
        // a box has its top right point level with the top left, and its bottom left point under the top left
        if (pts[0].y - pts[1].y).abs() > 1e-6 || (pts[0].x - pts[2].x).abs() > 1e-6 {
            // a turned or slanted parallelogram: the picture's pixels are redrawn at its angle
            let corners = [self.dev(pts[0].x, pts[0].y), self.dev(pts[1].x, pts[1].y), self.dev(pts[2].x, pts[2].y)];
            self.draw_turned_image(p, &image, src, corners);
            return Ok(());
        }
        let tl = self.dev(pts[0].x, pts[0].y);
        let br = self.dev(pts[1].x, pts[2].y);
        self.draw_image(p, &image, src, tl, br);
        Ok(())
    }

    /// An embedded EMF (an EMF+ image's metafile) drawn into the parallelogram from its three corners (the embed closure).
    fn embed(&self, p: &mut Player, bytes: &[u8], tl: P, tr: P, bl: P) {
        if self.depth >= MAX_EMBED_DEPTH {
            p.skip("embedded metafiles");
            return;
        }
        match crate::emf::read_file(bytes, self.depth + 1) {
            Ok(sub) => p.place_metafile(&sub, tl, tr, bl),
            Err(_) => p.skip("embedded metafiles"),
        }
    }

    /// An image drawn into a turned or slanted parallelogram, its corners (device pixels) top left, top right and bottom left.
    fn draw_turned_image(&self, p: &mut Player, image: &ImageSpec, src: Rc4, corners: [P; 3]) {
        if image.kind == ImageKind::Metafile {
            p.skip("embedded metafiles");
            return;
        }
        if !(src.w > 0.0 && src.h > 0.0) {
            p.skip("EMF+ images");
            return;
        }
        if src.x > 0.0 || src.y > 0.0 || src.x + src.w < image.width || src.y + src.h < image.height {
            p.skip("pictures cut by a source rectangle");
            return;
        }
        let (px, alpha): (Rgb, Option<Vec<u8>>) = if image.kind == ImageKind::Encoded {
            let decoded = match decode_picture(&image.bytes) {
                Ok(dp) => dp,
                Err(_) => {
                    p.skip("EMF+ images");
                    return;
                }
            };
            let n = decoded.width * decoded.height;
            let mut rgb = vec![0u8; n * 3];
            let mut a = vec![0u8; n];
            let mut opaque = true;
            for i in 0..n {
                rgb[3 * i] = decoded.rgba[4 * i];
                rgb[3 * i + 1] = decoded.rgba[4 * i + 1];
                rgb[3 * i + 2] = decoded.rgba[4 * i + 2];
                a[i] = decoded.rgba[4 * i + 3];
                if a[i] != 255 {
                    opaque = false;
                }
            }
            (Rgb { width: decoded.width, height: decoded.height, rgb }, if opaque { None } else { Some(a) })
        } else {
            match raw_rgb(&image.bytes, image.width, image.height, image.stride, image.format as f64) {
                Ok(raw) => (raw, None),
                Err(msg) => {
                    p.skip(&msg);
                    return;
                }
            }
        };
        p.place_turned(corners[0], corners[1], corners[2], &px, alpha.as_deref());
    }

    /// An image drawn into the device box from `tl` (the source rectangle's top left) to `br`.
    fn draw_image(&self, p: &mut Player, image: &ImageSpec, src: Rc4, tl: P, br: P) {
        if image.kind == ImageKind::Metafile || !(src.w > 0.0 && src.h > 0.0) {
            p.skip(if image.kind == ImageKind::Metafile { "embedded metafiles" } else { "EMF+ images" });
            return;
        }
        if src.x > 0.0 || src.y > 0.0 || src.x + src.w < image.width || src.y + src.h < image.height {
            p.skip("pictures cut by a source rectangle");
            return;
        }
        // the source rectangle maps onto the box; the image sits in the part of it that its own pixels cover
        let sx = (br.x - tl.x) / src.w;
        let sy = (br.y - tl.y) / src.h;
        let l = tl.x - src.x * sx;
        let t = tl.y - src.y * sy;
        let r = l + image.width * sx;
        let bb = t + image.height * sy;
        if image.kind == ImageKind::Encoded {
            if let Some(mime) = image.mime {
                p.place_encoded(l, t, r, bb, mime, &image.bytes, image.width, image.height);
                return;
            }
        }
        match raw_rgb(&image.bytes, image.width, image.height, image.stride, image.format as f64) {
            Ok(px) => p.place_picture(Rect { x: l, y: t, w: r - l, h: bb - t }, &px, None),
            Err(msg) => p.skip(&msg),
        }
    }

    /// The state a Save or a container keeps.
    fn snapshot(&self, p: &Player) -> Saved {
        Saved { world: self.world, page: self.page, clip: p.get_clip() }
    }

    /// Puts back a state kept by a Save or a container: the transforms and the clip.
    fn restore(&mut self, p: &mut Player, s: &Saved) {
        self.world = s.world;
        self.page = s.page;
        p.set_clip(s.clip.clone());
    }

    /// Combines the clip with figures in device pixels, by an EMF+ combine mode.
    fn clip_to(&self, p: &mut Player, figures: Vec<Vec<P>>, mode: u32) -> Result<(), String> {
        let page_figs: Vec<Vec<P>> = figures.iter().map(|f| f.iter().map(|q| p.pt(q.x, q.y)).collect()).collect();
        self.apply_clip(p, clip::path_region(&page_figs), mode)
    }

    /// Combines the clip with a shape in page points, by an EMF+ combine mode (replace 0, intersect 1, union 2, xor 3,
    /// exclude 4, complement 5: the shape with the clip taken away from it, which is nothing where there was no clip).
    fn apply_clip(&self, p: &mut Player, shape: Region, mode: u32) -> Result<(), String> {
        if mode == 0 {
            p.set_clip(Some(shape));
            return Ok(());
        }
        if mode == 5 {
            let old = p.get_clip();
            p.set_clip(Some(shape));
            match old {
                Some(o) => p.clip_with(o, RGN_DIFF),
                None => p.set_clip(Some(Vec::new())),
            }
            return Ok(());
        }
        let op = match mode {
            1 => RGN_AND,
            2 => RGN_OR,
            3 => RGN_XOR,
            4 => RGN_DIFF,
            _ => {
                p.skip("clips");
                return Ok(());
            }
        };
        p.clip_with(shape, op);
        Ok(())
    }

    /// The shape a region tree gives, in page points (regionOf).
    fn region_of(&self, p: &Player, n: &RegionNode) -> Region {
        let page_pts = |pts: &[P]| -> Vec<P> {
            pts.iter().map(|q| {
                let d = self.dev(q.x, q.y);
                p.pt(d.x, d.y)
            }).collect()
        };
        match n {
            RegionNode::Rect { x, y, w, h } => clip::path_region(&[page_pts(&[P { x: *x, y: *y }, P { x: x + w, y: *y }, P { x: x + w, y: y + h }, P { x: *x, y: y + h }])]),
            RegionNode::Path(figs) => {
                let pts: Vec<Vec<P>> = figs.iter().map(|f| page_pts(&f.points)).collect();
                clip::path_region(&pts)
            }
            RegionNode::Empty => Vec::new(),
            RegionNode::Infinite => {
                let b = WHOLE_PLANE_PT;
                clip::path_region(&[vec![P { x: -b, y: -b }, P { x: b, y: -b }, P { x: b, y: b }, P { x: -b, y: b }]])
            }
            RegionNode::Op { op, left, right } => {
                let a = self.region_of(p, left);
                let b = self.region_of(p, right);
                if *op == 5 {
                    return clip::combine(Some(&b), ClipOp::Diff, &a).unwrap_or_default();
                }
                let cop = match *op {
                    1 => ClipOp::And,
                    2 => ClipOp::Or,
                    3 => ClipOp::Xor,
                    _ => ClipOp::Diff,
                };
                clip::combine(Some(&a), cop, &b).unwrap_or_default()
            }
        }
    }

    /// A transform record: prepend (the default) puts the matrix after the world, append (flag 0x2000) before it.
    fn multiply(&mut self, m: Xform, flags: u32) {
        self.world = if flags & 0x2000 != 0 { then(m, self.world) } else { then(self.world, m) };
    }

    /// An object record, or one chunk of a multipart object (objectRecord). A record with the continuation flag (0x8000) begins
    /// with the object's TotalObjectSize; the chunks are gathered until they hold it, or until a record without the flag.
    fn object_record(&mut self, p: &mut Player, b: &[u8], flags: u32, d: f64, data_size: f64) -> Result<(), String> {
        if self.pending.is_none() {
            if flags & 0x8000 == 0 {
                return self.object(p, b, flags, d, data_size);
            }
            if data_size < 4.0 {
                return Ok(());
            }
            let total = u32le(b, d as usize) as f64;
            self.pending = Some(Pending { flags, total, buf: Vec::new() });
            let chunk = js::subarray(b, d + 4.0, d + data_size);
            self.add_chunk(chunk);
        } else {
            let start = if flags & 0x8000 != 0 && data_size >= 4.0 { d + 4.0 } else { d };
            let chunk = js::subarray(b, start, d + data_size);
            self.add_chunk(chunk);
        }
        let (size, total, pflags) = match &self.pending {
            Some(pe) => (pe.buf.len() as f64, pe.total, pe.flags),
            None => return Ok(()),
        };
        if size > MAX_OBJECT {
            p.skip("EMF+ multipart objects");
            self.pending = None;
            return Ok(());
        }
        // the object is whole once its chunks hold TotalObjectSize bytes; a record without the bit ends it too, however short
        if size < total && flags & 0x8000 != 0 {
            return Ok(());
        }
        let pe = self.pending.take().unwrap_or(Pending { flags: pflags, total, buf: Vec::new() });
        let whole = pe.buf;
        let n = whole.len() as f64;
        self.object(p, &whole, pe.flags, 0.0, n)
    }

    fn add_chunk(&mut self, chunk: &[u8]) {
        if let Some(pe) = self.pending.as_mut() {
            pe.buf.extend_from_slice(chunk);
        }
    }

    /// An object record: a brush, a pen, a path, a font, a format, an image or a region, kept under its id (the low byte of
    /// the flags). Leaves the table alone where the record is too short to read (as the TypeScript does).
    fn object(&mut self, p: &mut Player, b: &[u8], flags: u32, d: f64, data_size: f64) -> Result<(), String> {
        let id = flags & 0xff;
        let kind = (flags >> 8) & 0x7f;
        let end = d + data_size;
        match kind {
            1 => {
                // version, type: solid (0) takes a colour; a linear gradient (4) is drawn as the mean of its two colours
                let ty = u32_at(b, d + 4.0)?;
                if ty == 0 {
                    let color = argb(u32_at(b, d + 8.0)?);
                    self.set_obj(id, Obj::Brush(PBrush { color, grad: None }));
                    return Ok(());
                }
                if ty == 4 && data_size >= 40.0 {
                    let a = argb(u32_at(b, d + 32.0)?);
                    let bb = argb(u32_at(b, d + 36.0)?);
                    let mean = match (a, bb) {
                        (Some(x), Some(y)) => Some(mix_of(&[x, y])),
                        _ => a.or(bb),
                    };
                    let x = f32_at(b, d + 16.0)?;
                    let y = f32_at(b, d + 20.0)?;
                    let grad = match (a, bb) {
                        (Some(ca), Some(cb)) => Some(Gradient::Linear { from: P { x, y }, to: P { x: x + f32_at(b, d + 24.0)?, y }, a: ca, b: cb }),
                        _ => None,
                    };
                    self.set_obj(id, Obj::Brush(PBrush { color: mean, grad }));
                    return Ok(());
                }
                if ty == 3 && data_size >= 32.0 {
                    // a path gradient: the centre colour at 16, the centre point at 20, the count of surround colours at 28
                    let centre = argb(u32_at(b, d + 16.0)?);
                    let count = js::min(u32_at(b, d + 28.0)? as f64, ((data_size - 32.0) / 4.0).floor());
                    let mut surround: Vec<Col> = Vec::new();
                    let mut k = 0.0;
                    while k < count {
                        if let Some(c) = argb(u32_at(b, d + 32.0 + k * 4.0)?) {
                            surround.push(c);
                        }
                        k += 1.0;
                    }
                    let outer = if surround.is_empty() { None } else { Some(mix_of(&surround)) };
                    let mean = match (centre, outer) {
                        (Some(c), Some(o)) => Some(mix_of(&[c, o])),
                        _ => centre.or(outer),
                    };
                    // then the boundary the gradient runs out to: a path when the brush's flags say so (0x1), else points
                    let bflags = u32_at(b, d + 8.0)?;
                    let after = d + 32.0 + (u32_at(b, d + 28.0)? as f64) * 4.0;
                    let mut boundary: Vec<Figure> = Vec::new();
                    if after + 4.0 <= end {
                        if bflags & 0x1 != 0 {
                            let len = u32_at(b, after)? as f64;
                            boundary = path_figures(b, after + 4.0, js::min(end, after + 4.0 + len))?;
                        } else {
                            let n = js::min(u32_at(b, after)? as f64, ((end - after - 4.0) / 8.0).floor());
                            let pts = points_at(b, after + 4.0, n, false);
                            if pts.len() >= 3 {
                                boundary = vec![Figure { points: pts, closed: true }];
                            }
                        }
                    }
                    let grad = match (centre, outer) {
                        (Some(c), Some(o)) => {
                            let cx = f32_at(b, d + 20.0)?;
                            let cy = f32_at(b, d + 24.0)?;
                            let wrap = u32_at(b, d + 12.0)? as f64;
                            Some(Gradient::Path { centre: P { x: cx, y: cy }, inner: c, outer: o, boundary: Rc::new(boundary), wrap })
                        }
                        _ => None,
                    };
                    self.set_obj(id, Obj::Brush(PBrush { color: mean, grad }));
                    return Ok(());
                }
                p.skip("hatched or patterned fills");
                self.set_obj(id, Obj::Other);
                Ok(())
            }
            2 => {
                // version, pen type, data flags, unit, width (float), then the flagged fields, then the brush that colours the pen
                let dflags = u32_at(b, d + 8.0)?;
                let unit = u32_at(b, d + 12.0)?;
                let width = f32_at(b, d + 16.0)?;
                let mut o = d + 20.0;
                if dflags & 0x1 != 0 {
                    o += 24.0;
                }
                // the start cap (flag 0x2) names the line's ends; the end cap (0x4) is read and not used
                let mut cap = 0u32;
                if dflags & 0x2 != 0 {
                    cap = u32_at(b, o)?;
                    o += 4.0;
                }
                if dflags & 0x4 != 0 {
                    o += 4.0;
                }
                let mut join = 0u32;
                if dflags & 0x8 != 0 {
                    join = u32_at(b, o)?;
                    o += 4.0;
                }
                if dflags & 0x10 != 0 {
                    o += 4.0;
                }
                let mut style = 0u32;
                if dflags & 0x20 != 0 {
                    style = u32_at(b, o)?;
                    o += 4.0;
                }
                if dflags & 0x40 != 0 {
                    o += 4.0;
                }
                if dflags & 0x80 != 0 {
                    o += 4.0;
                }
                let mut dashes: Vec<f64> = Vec::new();
                if dflags & 0x100 != 0 {
                    let n = u32_at(b, o)? as f64;
                    o += 4.0;
                    let count = js::max(0.0, js::min(n, ((end - o) / 4.0).floor()));
                    let mut k = 0.0;
                    while k < count {
                        dashes.push(f32_at(b, o + k * 4.0)?);
                        k += 1.0;
                    }
                    o += dashes.len() as f64 * 4.0;
                } else if style != 0 {
                    // the predefined line styles: dash, dot, dash-dot and dash-dot-dot in pen widths
                    let table: [&[f64]; 4] = [&[3.0, 1.0], &[1.0, 1.0], &[3.0, 1.0, 1.0, 1.0], &[3.0, 1.0, 1.0, 1.0, 1.0, 1.0]];
                    dashes = table.get((style - 1) as usize).map(|t| t.to_vec()).unwrap_or_default();
                }
                if dflags & 0x200 != 0 {
                    o += 4.0;
                }
                // a compound line (0x400) is read past and not drawn
                if dflags & 0x400 != 0 {
                    let n = u32_at(b, o)? as f64;
                    o += 4.0 + n * 4.0;
                }
                // custom line caps: a size, then the cap object of that size, at the start (0x800) and then the end (0x1000)
                let mut start_cap = None;
                let mut end_cap = None;
                if dflags & 0x800 != 0 {
                    let size = u32_at(b, o)? as f64;
                    start_cap = parse_cap(b, o + 4.0, js::min(end, o + 4.0 + size))?.map(Rc::new);
                    o += 4.0 + size;
                }
                if dflags & 0x1000 != 0 {
                    let size = u32_at(b, o)? as f64;
                    end_cap = parse_cap(b, o + 4.0, js::min(end, o + 4.0 + size))?.map(Rc::new);
                    o += 4.0 + size;
                }
                let cap_map = match cap {
                    0 => 0.0,
                    1 => 2.0,
                    2 => 1.0,
                    3 => 2.0,
                    _ => 0.0,
                };
                let join_map = match join {
                    0 => 0.0,
                    1 => 2.0,
                    2 => 1.0,
                    _ => 0.0,
                };
                // the colour: the brush after the pen's data, read like an object's brush
                let colour = if o + 8.0 <= end && u32_at(b, o + 4.0)? == 0 { argb(u32_at(b, o + 8.0)?) } else { None };
                self.set_obj(
                    id,
                    Obj::Pen(Rc::new(PenSpec { colour, width: width, unit, dashes, cap: cap_map, join: join_map, start_cap, end_cap })),
                );
                Ok(())
            }
            3 => {
                // version, point count, point flags, the points, then one type per point
                let figs = path_figures(b, d, end)?;
                self.set_obj(id, Obj::Path(Rc::new(figs)));
                Ok(())
            }
            6 => {
                // version, em size (float), size unit, style flags (bold 1, italic 2), reserved, name length, then the name
                let em = f32_at(b, d + 4.0)?;
                let unit = u32_at(b, d + 8.0)?;
                let style = u32_at(b, d + 12.0)?;
                let len = js::max(0.0, js::min(u32_at(b, d + 20.0)? as f64, ((end - d - 24.0) / 2.0).floor()));
                let mut face: Vec<u16> = Vec::new();
                let mut k = 0.0;
                while k < len {
                    let c = u16_at(b, d + 24.0 + k * 2.0)?;
                    if c == 0 {
                        break;
                    }
                    face.push(c);
                    k += 1.0;
                }
                let em_size = if em == 0.0 || em.is_nan() { 12.0 } else { em };
                self.set_obj(id, Obj::Font(Rc::new(FontSpec { em_size, unit, face, bold: style & 1 != 0, italic: style & 2 != 0 })));
                Ok(())
            }
            7 => {
                // version, format flags, language, then the horizontal and the vertical alignment
                if data_size < 20.0 {
                    return Ok(());
                }
                let h = u32_at(b, d + 12.0)?;
                let v = u32_at(b, d + 16.0)?;
                self.set_obj(id, Obj::Format(FormatSpec { h, v }));
                Ok(())
            }
            5 => {
                // version, type: a bitmap (1) with its size, stride, pixel format and data type, or a metafile (2)
                let ty = u32_at(b, d + 4.0)?;
                if ty == 1 && data_size >= 28.0 {
                    let width = u32_at(b, d + 8.0)? as f64;
                    let height = u32_at(b, d + 12.0)? as f64;
                    let stride = u32_at(b, d + 16.0)? as f64;
                    let format = u32_at(b, d + 20.0)?;
                    let data = js::slice(b, d + 28.0, end);
                    if u32_at(b, d + 24.0)? == 1 {
                        match encoded_image(&data) {
                            Some(enc) => self.set_obj(
                                id,
                                Obj::Image(Rc::new(ImageSpec { kind: ImageKind::Encoded, width: enc.width, height: enc.height, stride: 0.0, format: 0, metafile_type: 0, mime: Some(enc.mime), bytes: data })),
                            ),
                            None => self.set_obj(id, Obj::Other),
                        }
                    } else {
                        self.set_obj(id, Obj::Image(Rc::new(ImageSpec { kind: ImageKind::Raw, width, height, stride, format, metafile_type: 0, mime: None, bytes: data })));
                    }
                    return Ok(());
                }
                if ty == 2 && data_size >= 16.0 {
                    // a metafile: its MetafileType and size, then the file's bytes
                    let metafile_type = u32_at(b, d + 8.0)?;
                    let size = u32_at(b, d + 12.0)? as f64;
                    let data = js::slice(b, d + 16.0, js::min(end, d + 16.0 + size));
                    self.set_obj(id, Obj::Image(Rc::new(ImageSpec { kind: ImageKind::Metafile, width: 0.0, height: 0.0, stride: 0.0, format: 0, metafile_type, mime: None, bytes: data })));
                    return Ok(());
                }
                self.set_obj(id, Obj::Other);
                Ok(())
            }
            4 => {
                // version, a node count, then the root node and its children in order
                match parse_region_node(b, d + 8.0, end, 0)? {
                    Some((node, _)) => self.set_obj(id, Obj::Region(Rc::new(node))),
                    None => self.set_obj(id, Obj::Other),
                }
                Ok(())
            }
            _ => {
                self.set_obj(id, Obj::Other);
                Ok(())
            }
        }
    }
}

/// A 6-float transform at `d`.
fn read_xform(b: &[u8], d: f64) -> Result<Xform, String> {
    Ok([f32_at(b, d)?, f32_at(b, d + 4.0)?, f32_at(b, d + 8.0)?, f32_at(b, d + 12.0)?, f32_at(b, d + 16.0)?, f32_at(b, d + 20.0)?])
}

/// A PNG or JPEG decoded to RGBA (decodePicture): Err holds the reason for the picture left out.
pub struct Decoded {
    pub width: usize,
    pub height: usize,
    pub rgba: Vec<u8>,
}

pub fn decode_picture(bytes: &[u8]) -> Result<Decoded, &'static str> {
    let is_png = bytes.len() >= 4 && bytes[0] == 0x89 && bytes[1] == 0x50 && bytes[2] == 0x4e && bytes[3] == 0x47;
    let is_jpeg = bytes.len() >= 2 && bytes[0] == 0xff && bytes[1] == 0xd8;
    if !is_png && !is_jpeg {
        return Err("not PNG or JPEG");
    }
    if is_png {
        return match rodeo_codecs::png::decode_png(bytes) {
            Ok(png) => Ok(Decoded { width: png.width as usize, height: png.height as usize, rgba: png.rgba }),
            Err(_) => Err("not decoded"),
        };
    }
    match rodeo_codecs::jpeg::decode_jpeg(bytes) {
        Ok(jpeg) => {
            let n = jpeg.width * jpeg.height;
            let mut rgba = vec![255u8; n * 4];
            for i in 0..n {
                rgba[4 * i] = jpeg.rgb[3 * i];
                rgba[4 * i + 1] = jpeg.rgb[3 * i + 1];
                rgba[4 * i + 2] = jpeg.rgb[3 * i + 2];
            }
            Ok(Decoded { width: jpeg.width, height: jpeg.height, rgba })
        }
        Err(_) => Err("not decoded"),
    }
}
