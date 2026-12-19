//! linearMaterialShapes.ts's linearMaterial, step for step (the same float operations in the same order as the TypeScript
//! body): module 28, op 2801, the whole material in one call. The seeded generator, the level cache (heights to the
//! nearest thousandth, each its offset line) and the random calls in their order are kept as they are.
//!
//! linearMaterial(path, closed, m): the path as one list of x, y pairs, closed (1 or 0), the material's type (0 board, 1 gyp,
//! 2 stucco, 3 stucco detail, 4 plywood, 5 plywood detail, 6 roof, 7 deck, 8 deck with fill, 9 deck with fill detail),
//! offset, thickness, pitch, depth, closure (0 none, 1 start, 2 end, 3 both), density.
//! Output: a status first. 0 means the drawing follows: the fills, solid, stones and lines, each as its path count, each
//! path's point count, then all their points as x, y pairs; then the dots as their count and their x, y pairs. Any other
//! status is the message's code (the TypeScript words it): 1 to 9, see MESSAGES in linearMaterialShapes.ts.

use std::collections::HashMap;
use std::f64::consts::PI;

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

use crate::cable_shapes::{code_in, flag, flat_points, path_length, point_along};
use crate::detail::{finite, num_arg, P};
use crate::stage_shapes::offset_polyline;

/** linearMaterialShapes' MAX_DOTS */
const MAX_DOTS: usize = 4000;
/** the most stucco bumps one material makes */
const MAX_BUMPS: f64 = 1_000_000.0;
/** a corrugated deck's top flat, web and pan as shares of its pitch: flat, web, pan, web */
const DECK: [f64; 4] = [0.4, 0.1, 0.4, 0.1];
/** the plies a plywood board is drawn in */
const PLIES: f64 = 4.0;

/** Why there is no drawing: a message's code, or a hand-off to the TypeScript. */
enum Stop {
    Msg(u8),
    Hand(String),
}

impl From<String> for Stop {
    fn from(s: String) -> Stop {
        Stop::Hand(s)
    }
}

fn at(x: f64, y: f64) -> P {
    P { x, y }
}

/** A closed path's ring: its points, and its first point again. */
fn ring(pts: &[P], closed: bool) -> Vec<P> {
    let mut v = pts.to_vec();
    if closed {
        v.push(pts[0]);
    }
    v
}

/** mulberry32, seeded as seeded(path) in the TypeScript. */
struct Rng(u32);

impl Rng {
    fn next(&mut self) -> f64 {
        self.0 = self.0.wrapping_add(0x6d2b79f5);
        let mut t = self.0;
        t = (t ^ (t >> 15)).wrapping_mul(t | 1);
        t ^= t.wrapping_add((t ^ (t >> 7)).wrapping_mul(t | 61));
        ((t ^ (t >> 14)) as f64) / 4294967296.0
    }
}

#[derive(Default)]
struct Drawing {
    fills: Vec<Vec<P>>,
    solid: Vec<Vec<P>>,
    stones: Vec<Vec<P>>,
    lines: Vec<Vec<P>>,
    dots: Vec<P>,
}

struct Mat {
    ty: u8,
    offset: f64,
    thickness: f64,
    pitch: f64,
    depth: f64,
    closure: u8,
    density: f64,
}

/** The state the TypeScript's closures share: the path, its level lines, the baseline's corners and the generator. */
struct Ctx<'a> {
    path: &'a [P],
    closed: bool,
    offset: f64,
    density: f64,
    rng: Rng,
    /** each level line, ringed */
    lines: Vec<Vec<P>>,
    /** level keys (the height to the nearest thousandth, as a Map keys it) to their line, None where the offset fails */
    index: HashMap<u64, Option<usize>>,
    base: usize,
    corner: Vec<f64>,
    length: f64,
}

impl<'a> Ctx<'a> {
    /** level(h): the line at height h, as an index into lines (None where the offset has no line). */
    fn level(&mut self, h: f64) -> Result<Option<usize>, Stop> {
        let key = js::round(h * 1000.0) / 1000.0;
        if !key.is_finite() {
            return Err(Stop::Hand(to_typescript("a height that is not finite")));
        }
        let k = js::map_key(key);
        if let Some(&hit) = self.index.get(&k) {
            return Ok(hit);
        }
        let off = key + self.offset;
        let line = if off == 0.0 { Some(self.path.to_vec()) } else { offset_polyline(self.path, self.closed, off) };
        let hit = match line {
            Some(l) => {
                self.lines.push(ring(&l, self.closed));
                Some(self.lines.len() - 1)
            }
            None => None,
        };
        self.index.insert(k, hit);
        Ok(hit)
    }

    /** point(s, h): a point s along the baseline and h over it, as far through the same stretch of the line at that height. */
    fn point(&mut self, s: f64, h: f64) -> Result<Option<P>, Stop> {
        let Some(li) = self.level(h)? else { return Ok(None) };
        let l = &self.lines[li];
        let base = &self.lines[self.base];
        if l.len() != base.len() {
            let total = path_length(l);
            return Ok(Some(point_along(l, (s / self.length) * total).0));
        }
        let mut k = 0usize;
        while k + 2 < self.corner.len() && s > self.corner[k + 1] {
            k += 1;
        }
        let span = self.corner[k + 1] - self.corner[k];
        let f = if span > 0.0 { js::max(0.0, js::min(1.0, (s - self.corner[k]) / span)) } else { 0.0 };
        Ok(Some(at(l[k].x + (l[k + 1].x - l[k].x) * f, l[k].y + (l[k + 1].y - l[k].y) * f)))
    }

    /** samples(step, more): the distances along the baseline every `step`, its corners and `more`, sorted, without repeats. */
    fn samples(&self, step: f64, more: &[f64]) -> Vec<f64> {
        let n = js::max(1.0, (self.length / step).ceil());
        let mut all: Vec<f64> = (0..=(n as usize)).map(|i| (self.length * i as f64) / n).collect();
        all.extend(self.corner.iter().copied());
        all.extend(more.iter().copied().filter(|x| *x >= 0.0 && *x <= self.length));
        all.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
        let eps = self.length * 1e-9;
        let mut out = Vec::with_capacity(all.len());
        for (i, x) in all.iter().enumerate() {
            if i == 0 || *x - all[i - 1] > eps {
                out.push(*x);
            }
        }
        out
    }

    /** profile(h, where): a line along the material through the heights h gives at the distances `wh`. */
    fn profile(&mut self, h: &dyn Fn(f64) -> f64, wh: &[f64]) -> Result<Option<Vec<P>>, Stop> {
        let mut pts = Vec::with_capacity(wh.len());
        for &s in wh {
            match self.point(s, h(s))? {
                Some(q) => pts.push(q),
                None => return Ok(None),
            }
        }
        Ok(Some(pts))
    }

    /** stipple(lo, hi): dots between heights lo and hi, each stretch of the baseline a quad mapped from a rectangle. */
    fn stipple(&mut self, d: &mut Drawing, lo: f64, hi: f64) -> Result<(), Stop> {
        let count = js::round(self.length * (hi - lo) * self.density);
        if count > MAX_DOTS as f64 {
            return Err(Stop::Msg(5));
        }
        let n = if count > 0.0 { count as usize } else { 0 };
        for _ in 0..n {
            let s = self.rng.next() * self.length;
            let a = self.point(s, lo)?;
            let b = self.point(s, hi)?;
            let f = self.rng.next();
            if let (Some(a), Some(b)) = (a, b) {
                d.dots.push(at(a.x + (b.x - a.x) * f, a.y + (b.y - a.y) * f));
            }
        }
        Ok(())
    }
}

/** The band between a lower and an upper line, filled: the upper then the lower reversed when the path closes. */
fn fill_between(d: &mut Drawing, closed: bool, lower: &[P], upper: &[P]) {
    let mut q: Vec<P> = Vec::with_capacity(lower.len() + upper.len());
    if closed {
        q.extend_from_slice(upper);
        q.extend(lower.iter().rev().copied());
    } else {
        q.extend_from_slice(lower);
        q.extend(upper.iter().rev().copied());
    }
    d.fills.push(q);
}

/** ends(lower, upper): the closing lines across an open path's start and end, as the closure asks. */
fn ends(d: &mut Drawing, closed: bool, closure: u8, lower: &[P], upper: &[P]) {
    if closed {
        return;
    }
    if closure == 1 || closure == 3 {
        d.lines.push(vec![lower[0], upper[0]]);
    }
    if closure == 2 || closure == 3 {
        d.lines.push(vec![lower[lower.len() - 1], upper[upper.len() - 1]]);
    }
}

/** linearMaterial(path, closed, m): the drawing, or the code of the message it stops at. */
fn run(path: &[P], closed: bool, m: &Mat) -> Result<Drawing, Stop> {
    if path.len() < 2 || !(path_length(&ring(path, closed)) > 0.0) {
        return Err(Stop::Msg(1));
    }
    if !(m.thickness > 0.0) && m.ty != 7 {
        return Err(Stop::Msg(2));
    }
    let deck = m.ty >= 7;
    if deck && (!(m.pitch > 0.0) || !(m.depth > 0.0)) {
        return Err(Stop::Msg(3));
    }
    // the seed: the sum over the path's points (the input path, not its ring)
    let mut sum = 0.0;
    for (i, p) in path.iter().enumerate() {
        sum = sum + p.x * (7.0 + i as f64) + p.y * (13.0 + i as f64);
    }
    let mut c = Ctx {
        path,
        closed,
        offset: m.offset,
        density: m.density,
        rng: Rng(js::to_uint32(js::round(sum))),
        lines: Vec::new(),
        index: HashMap::new(),
        base: 0,
        corner: Vec::new(),
        length: 0.0,
    };
    let base = c.level(0.0)?;
    let top = if deck {
        c.level(m.depth + if m.ty == 7 { 0.0 } else { m.thickness })?
    } else {
        c.level(m.thickness)?
    };
    let depth_ok = if deck { c.level(m.depth)?.is_some() } else { true };
    let (Some(base), Some(top), true) = (base, top, depth_ok) else { return Err(Stop::Msg(4)) };
    c.base = base;
    let bl = c.lines[base].clone();
    let top_line = c.lines[top].clone();
    c.length = path_length(&bl);
    // how far along the baseline each of its corners is
    c.corner = vec![0.0];
    for i in 1..bl.len() {
        let prev = c.corner[i - 1];
        c.corner.push(prev + js::hypot2(bl[i].x - bl[i - 1].x, bl[i].y - bl[i - 1].y));
    }
    let t = m.thickness;
    let closed = c.closed;
    let mut d = Drawing::default();
    match m.ty {
        0 | 1 | 4 | 5 => {
            fill_between(&mut d, closed, &bl, &top_line);
            d.lines.push(bl.clone());
            d.lines.push(top_line.clone());
            ends(&mut d, closed, m.closure, &bl, &top_line);
            if m.ty == 1 {
                // the facing, near the board's face
                if let Some(fi) = c.level(t * 0.85)? {
                    d.lines.push(c.lines[fi].clone());
                }
                c.stipple(&mut d, 0.0, t)?;
            }
            if m.ty == 4 || m.ty == 5 {
                for k in 1..(PLIES as usize) {
                    if let Some(pi) = c.level((t * k as f64) / PLIES)? {
                        d.lines.push(c.lines[pi].clone());
                    }
                }
            }
            if m.ty == 5 {
                // slashes across the board in threes, a board's thickness apart
                let groups = (c.length / t).floor();
                if groups * 3.0 > MAX_DOTS as f64 {
                    return Err(Stop::Msg(6));
                }
                for g in 0..(groups.max(0.0) as usize) {
                    for k in 0..3 {
                        let s = (g as f64 + 0.2) * t + (k as f64) * 0.12 * t;
                        let a = c.point(s, 0.0)?;
                        let b = c.point(s + 0.5 * t, t)?;
                        if let (Some(a), Some(b)) = (a, b) {
                            d.lines.push(vec![a, b]);
                        }
                    }
                }
            }
            Ok(d)
        }
        2 | 3 => {
            // a rough face: small rises and dips every half thickness
            let half = t / 2.0;
            let count = (c.length / half).ceil() + 2.0;
            if count > MAX_BUMPS {
                return Err(Stop::Msg(9));
            }
            let mut bumps: Vec<f64> = Vec::with_capacity(count as usize);
            for _ in 0..(count as usize) {
                bumps.push(if c.rng.next() < 0.35 { (c.rng.next() - 0.5) * 0.16 } else { 0.0 });
            }
            let wh = c.samples(half, &[]);
            let face_h = |s: f64| t * (1.0 + bumps.get(js::round(s / half) as usize).copied().unwrap_or(f64::NAN));
            let face = match c.profile(&face_h, &wh)? {
                Some(f) => f,
                None => return Err(Stop::Msg(4)),
            };
            fill_between(&mut d, closed, &bl, &face);
            d.lines.push(bl.clone());
            d.lines.push(face.clone());
            ends(&mut d, closed, m.closure, &bl, &face);
            if m.ty == 3 {
                c.stipple(&mut d, 0.0, t * 0.92)?;
            }
            Ok(d)
        }
        6 => {
            // a solid band, coarse gravel over it
            let band = match c.level(t * 0.35)? {
                Some(bi) => c.lines[bi].clone(),
                None => return Err(Stop::Msg(4)),
            };
            d.solid.push(if closed {
                let mut q = band.clone();
                q.extend(bl.iter().rev().copied());
                q
            } else {
                let mut q = bl.clone();
                q.extend(band.iter().rev().copied());
                q
            });
            let stones = js::round((c.length / (t * 0.22)) * 1.6);
            if stones > MAX_DOTS as f64 {
                return Err(Stop::Msg(7));
            }
            let n = if stones > 0.0 { stones as usize } else { 0 };
            for _ in 0..n {
                let s = c.rng.next() * c.length;
                let h = t * (0.3 + c.rng.next() * 0.3);
                let centre = c.point(s, h)?;
                let along = c.point(js::min(c.length, s + 1.0), h)?;
                let (Some(cc), Some(al)) = (centre, along) else { continue };
                let turn = js::atan2(al.y - cc.y, al.x - cc.x) + (c.rng.next() - 0.5) * 1.2;
                let rx = t * (0.1 + c.rng.next() * 0.1);
                let ry = rx * (0.55 + c.rng.next() * 0.3);
                let stone: Vec<P> = (0..12)
                    .map(|k| {
                        let a = (k as f64 * PI) / 6.0;
                        let x = rx * js::cos(a);
                        let y = ry * js::sin(a);
                        at(cc.x + x * js::cos(turn) - y * js::sin(turn), cc.y + x * js::sin(turn) + y * js::cos(turn))
                    })
                    .collect();
                d.stones.push(stone);
            }
            Ok(d)
        }
        _ => {
            // the deck: pans dropping from its top flats (at the depth) to the baseline, a pitch apart
            let (pitch, depth) = (m.pitch, m.depth);
            let mut turns: Vec<f64> = Vec::new();
            let mut p = 0.0;
            while p <= c.length {
                let mut edge = p;
                for share in DECK {
                    turns.push(edge);
                    edge += share * pitch;
                }
                if turns.len() > MAX_DOTS {
                    return Err(Stop::Msg(8));
                }
                p += pitch;
            }
            let height = move |s: f64| -> f64 {
                let phase = (s % pitch) / pitch;
                if phase <= DECK[0] {
                    return depth;
                }
                if phase <= DECK[0] + DECK[1] {
                    return depth * (1.0 - (phase - DECK[0]) / DECK[1]);
                }
                if phase <= DECK[0] + DECK[1] + DECK[2] {
                    return 0.0;
                }
                (depth * (phase - DECK[0] - DECK[1] - DECK[2])) / DECK[3]
            };
            let wh = c.samples(c.length, &turns);
            let deck_line = match c.profile(&height, &wh)? {
                Some(l) => l,
                None => return Err(Stop::Msg(4)),
            };
            d.lines.push(deck_line.clone());
            if m.ty == 7 {
                return Ok(d);
            }
            fill_between(&mut d, closed, &deck_line, &top_line);
            d.lines.push(top_line.clone());
            ends(&mut d, closed, m.closure, &deck_line, &top_line);
            if m.ty == 9 {
                // stipple in the topping and down into the pans
                c.stipple(&mut d, depth, depth + t)?;
                let pans = js::round((DECK[2] + DECK[1]) * c.length * depth * m.density);
                if (d.dots.len() as f64) + pans > MAX_DOTS as f64 {
                    return Err(Stop::Msg(5));
                }
                let n = if pans > 0.0 { pans as usize } else { 0 };
                for _ in 0..n {
                    // a point in a pan: between its webs, narrowing toward the bottom
                    let pi = (c.rng.next() * (c.length / pitch).ceil()).floor() * pitch;
                    let h = c.rng.next() * depth;
                    let web = DECK[1] * pitch * (1.0 - h / depth);
                    let s = pi + DECK[0] * pitch + web + c.rng.next() * (DECK[2] * pitch + 2.0 * (DECK[1] * pitch - web));
                    if s > c.length {
                        continue;
                    }
                    let a = c.point(s, 0.0)?;
                    let b = c.point(s, depth)?;
                    if let (Some(a), Some(b)) = (a, b) {
                        d.dots.push(at(a.x + ((b.x - a.x) * h) / depth, a.y + ((b.y - a.y) * h) / depth));
                    }
                }
            }
            Ok(d)
        }
    }
}

/** The drawing as the flat numbers the TypeScript reads (status 0, then the groups, then the dots). */
fn encode(d: &Drawing) -> Vec<f64> {
    let mut out = vec![0.0];
    for group in [&d.fills, &d.solid, &d.stones, &d.lines] {
        out.push(group.len() as f64);
        for path in group.iter() {
            out.push(path.len() as f64);
        }
        for path in group.iter() {
            out.extend(flat_points(path));
        }
    }
    out.push(d.dots.len() as f64);
    out.extend(flat_points(&d.dots));
    out
}

/** linearMaterial(path, closed, type, offset, thickness, pitch, depth, closure, density): module 28, op 2801. */
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => {
            let flat = input.at(0).nums().ok_or_else(|| to_typescript("the path is not a list of numbers"))?;
            finite(&flat)?;
            let path: Vec<P> = flat.chunks_exact(2).map(|c| at(c[0], c[1])).collect();
            let closed = flag(input.at(1), "closed")?;
            let ty = code_in(input.at(2), "the material", 9.0)?;
            let offset = num_arg(input.at(3), "the offset")?;
            let thickness = num_arg(input.at(4), "the thickness")?;
            let pitch = num_arg(input.at(5), "the pitch")?;
            let depth = num_arg(input.at(6), "the depth")?;
            let closure = code_in(input.at(7), "the closure", 3.0)?;
            let density = num_arg(input.at(8), "the density")?;
            let m = Mat { ty, offset, thickness, pitch, depth, closure, density };
            match run(&path, closed, &m) {
                Ok(d) => Ok(Value::from(encode(&d))),
                Err(Stop::Msg(code)) => Ok(Value::from(vec![code as f64])),
                Err(Stop::Hand(s)) => Err(s),
            }
        }
        _ => Err(format!("no operation {own} in linear_material")),
    }
}
