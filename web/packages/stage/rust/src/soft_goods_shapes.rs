//! softGoodsShapes.ts's softGoods, step for step (the same float operations in the same order as the TypeScript body):
//! module 27, op 2701, the whole plan in one call. The TypeScript sends the path and the settings as numbers and codes (no
//! strings cross). The module answers the plan (outlines, lines, circles, filled shapes, hidden lines, drapes and uprights),
//! or a refusal code: 1 and 2 (too few points, a settings problem) are worded by the TypeScript's own body; 3 (pleats too
//! many), 4 (uprights too many) and 5 (drapes too many) are worded by the TypeScript from the code.
//!
//! Input: the path as (count, x y pairs), closed (1 or 0), then the settings in the TypeScript's order (see settings_in).
//! Output: 0 (or a refusal code alone); then the outlines (count, each point count, the points as x y), the lines (the same),
//! the circles (count, then centre x, y and radius), the filled shapes (the same as the outlines), the hidden lines (the
//! same), the drapes and the uprights.

use std::f64::consts::PI;

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

use crate::detail::{dist, num_arg, P};

/** softGoodsShapes' EPS */
const EPS: f64 = 1e-9;
/** a pipe's diameter, mm */
const PIPE_DIAMETER: f64 = 48.0;
/** the upright's diameter, mm */
const UPRIGHT_DIAMETER: f64 = 50.0;
/** the most pleat points in one run */
const MAX_POINTS: f64 = 40000.0;
/** the most uprights one run stands on */
const MAX_UPRIGHTS: f64 = 2000.0;
/** the most drapes one hung stretch needs (the TypeScript refuses the same) */
const MAX_DRAPES: f64 = 100000.0;
const PLEAT_STEPS: f64 = 8.0;
const ROUND_STEPS: usize = 24;

/** refusal codes */
const TOO_FEW_POINTS: u8 = 1;
const PROBLEM: u8 = 2;
const TOO_MANY_PLEATS: u8 = 3;
const TOO_MANY_UPRIGHTS: u8 = 4;
const TOO_MANY_DRAPES: u8 = 5;

fn at(x: f64, y: f64) -> P {
    P { x, y }
}

/** a + b * k */
fn add(a: P, b: P, k: f64) -> P {
    at(a.x + b.x * k, a.y + b.y * k)
}

fn unit(a: P, b: P) -> P {
    let l = dist(a, b);
    if l > 0.0 {
        at((b.x - a.x) / l, (b.y - a.y) / l)
    } else {
        at(1.0, 0.0)
    }
}

fn left(u: P) -> P {
    at(-u.y, u.x)
}

/** A path to walk along: its corners, and how far along it each one is. */
struct Run {
    pts: Vec<P>,
    cum: Vec<f64>,
    length: f64,
}

fn run(path: &[P], closed: bool) -> Run {
    let mut pts = path.to_vec();
    if closed {
        pts.push(path[0]);
    }
    let mut cum = vec![0.0];
    for i in 1..pts.len() {
        let c = cum[i - 1] + dist(pts[i - 1], pts[i]);
        cum.push(c);
    }
    let length = *cum.last().unwrap_or(&0.0);
    Run { pts, cum, length }
}

/** The point s along the run, and the way it runs there. */
fn point_at(r: &Run, s: f64) -> (P, P) {
    let mut i = 0;
    while i + 2 < r.pts.len() && r.cum[i + 1] < s {
        i += 1;
    }
    let u = unit(r.pts[i], r.pts[i + 1]);
    (add(r.pts[i], u, s - r.cum[i]), u)
}

/** How far along the run its corners between s0 and s1 are. */
fn corners_between(r: &Run, s0: f64, s1: f64) -> Vec<f64> {
    r.cum.iter().copied().filter(|c| *c > s0 + EPS && *c < s1 - EPS).collect()
}

/** The run from s0 to s1, its corners included, moved `off` to its left. */
fn stretch(r: &Run, s0: f64, s1: f64, off: f64) -> Vec<P> {
    let mut ss = vec![s0];
    ss.extend(corners_between(r, s0, s1));
    ss.push(s1);
    ss.iter()
        .map(|&s| {
            let (p, u) = point_at(r, s);
            add(p, left(u), off)
        })
        .collect()
}

/** A band `width` wide centred on the run from s0 to s1, as one outline. */
fn band(r: &Run, s0: f64, s1: f64, width: f64) -> Vec<P> {
    let mut out = stretch(r, s0, s1, width / 2.0);
    let mut back = stretch(r, s0, s1, -width / 2.0);
    back.reverse();
    out.extend(back);
    out
}

/** A line square to the run at s, `half` either side of it (moved `off` to its left). */
fn tick(r: &Run, s: f64, half: f64, off: f64) -> Vec<P> {
    let (p, u) = point_at(r, s);
    let n = left(u);
    vec![add(p, n, off - half), add(p, n, off + half)]
}

/** A round outline of radius rad round c. */
fn round(c: P, rad: f64) -> Vec<P> {
    (0..ROUND_STEPS)
        .map(|k| {
            let a = (2.0 * PI * k as f64) / ROUND_STEPS as f64;
            at(c.x + rad * js::cos(a), c.y + rad * js::sin(a))
        })
        .collect()
}

/** A square size across round c, its sides along u. */
fn square(c: P, u: P, size: f64) -> Vec<P> {
    let n = left(u);
    let h = size / 2.0;
    vec![
        add(add(c, u, -h), n, -h),
        add(add(c, u, h), n, -h),
        add(add(c, u, h), n, h),
        add(add(c, u, -h), n, h),
    ]
}

/** The settings the TypeScript sends, as numbers and codes. */
struct Settings {
    /** 0 curtain, 1 border, 2 pipe drape */
    kind: u8,
    centreline: bool,
    /** EndMarks: 0 none, 1 start, 2 end, 3 both */
    markers: u8,
    pipe: bool,
    track: bool,
    track_width: f64,
    /** CurtainOpening: 0 none, 1 left, 2 right, 3 centre */
    opening: u8,
    opening_width: f64,
    centre_overlap: f64,
    ghost: bool,
    reverse: bool,
    adjust_start: f64,
    adjust_end: f64,
    stock_width: f64,
    min_overlap: f64,
    fullness: f64,
    breaks: bool,
    overlaps: bool,
    simple: bool,
    pleat_width: f64,
    pleat_depth: f64,
    flip: bool,
    double_wall: bool,
    sliders: bool,
    slider_length: f64,
    base_size: f64,
    base_round: bool,
    /** EndMarks: 0 none, 1 start, 2 end, 3 both */
    end_hardware: u8,
}

fn num_at(input: &Value, i: usize, what: &str) -> Result<f64, String> {
    num_arg(input.at(i), what)
}

fn flag_at(input: &Value, i: usize, what: &str) -> Result<bool, String> {
    Ok(num_arg(input.at(i), what)? != 0.0)
}

fn code_at(input: &Value, i: usize, what: &str, max: f64) -> Result<u8, String> {
    let x = num_arg(input.at(i), what)?;
    if x.fract() == 0.0 && x >= 0.0 && x <= max {
        Ok(x as u8)
    } else {
        Err(to_typescript("a code that is not one of its options"))
    }
}

/** The settings from input i, in the TypeScript's order. */
fn settings_in(input: &Value, i: usize) -> Result<Settings, String> {
    Ok(Settings {
        kind: code_at(input, i, "the function", 2.0)?,
        centreline: flag_at(input, i + 1, "the centreline")?,
        markers: code_at(input, i + 2, "the markers", 3.0)?,
        pipe: flag_at(input, i + 3, "the pipe")?,
        track: flag_at(input, i + 4, "the track")?,
        track_width: num_at(input, i + 5, "the track width")?,
        opening: code_at(input, i + 6, "the opening", 3.0)?,
        opening_width: num_at(input, i + 7, "the opening width")?,
        centre_overlap: num_at(input, i + 8, "the centre overlap")?,
        ghost: flag_at(input, i + 9, "the ghost")?,
        reverse: flag_at(input, i + 10, "reverse")?,
        adjust_start: num_at(input, i + 11, "the adjust start")?,
        adjust_end: num_at(input, i + 12, "the adjust end")?,
        stock_width: num_at(input, i + 13, "the stock width")?,
        min_overlap: num_at(input, i + 14, "the minimum overlap")?,
        fullness: num_at(input, i + 15, "the fullness")?,
        breaks: flag_at(input, i + 16, "the breaks")?,
        overlaps: flag_at(input, i + 17, "the overlaps")?,
        simple: flag_at(input, i + 18, "simple")?,
        pleat_width: num_at(input, i + 19, "the pleat width")?,
        pleat_depth: num_at(input, i + 20, "the pleat depth")?,
        flip: flag_at(input, i + 21, "flip")?,
        double_wall: flag_at(input, i + 22, "the double wall")?,
        sliders: flag_at(input, i + 23, "the sliders")?,
        slider_length: num_at(input, i + 24, "the slider length")?,
        base_size: num_at(input, i + 25, "the base size")?,
        base_round: flag_at(input, i + 26, "the base round")?,
        end_hardware: code_at(input, i + 27, "the end hardware", 3.0)?,
    })
}

/** softGoodsProblem: whether the settings can't draw. */
fn problem(g: &Settings) -> bool {
    (!g.simple && !(g.pleat_width > 0.0 && g.pleat_depth > 0.0))
        || !(g.stock_width > 0.0 && g.fullness >= 0.0 && g.min_overlap >= 0.0)
        || g.stock_width / (1.0 + g.fullness / 100.0) <= g.min_overlap
        || (g.kind == 2 && !(g.slider_length > 0.0 && g.base_size > 0.0))
        || (g.track && !(g.track_width > 0.0))
}

/** The pleats from s0 to s1: a wave about the line off to its left (side 0), or wholly to its left (1) or right (-1). */
fn pleats(r: &Run, s0: f64, s1: f64, g: &Settings, off: f64, side: f64) -> Vec<P> {
    let step = g.pleat_width / PLEAT_STEPS;
    let mut ss = vec![s0];
    ss.extend(corners_between(r, s0, s1));
    ss.push(s1);
    let mut s = s0 + step;
    while s < s1 - EPS {
        ss.push(s);
        s += step;
    }
    ss.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let sign = if g.flip { -1.0 } else { 1.0 };
    ss.iter()
        .map(|&s| {
            let phase = (2.0 * PI * (s - s0)) / g.pleat_width;
            let wave = if side == 0.0 {
                (sign * g.pleat_depth * js::sin(phase)) / 2.0
            } else {
                (side * g.pleat_depth * (1.0 - sign * js::cos(phase))) / 2.0
            };
            let (p, u) = point_at(r, s);
            add(p, left(u), off + wave)
        })
        .collect()
}

/** How many stock drapes hang along length, each starting where: None when there would be too many. */
fn drapes_along(length: f64, cover: f64, overlap: f64) -> Option<Vec<f64>> {
    if length <= cover {
        return Some(vec![0.0]);
    }
    let n = ((length - overlap) / (cover - overlap) - EPS).ceil();
    if n > MAX_DRAPES {
        return None;
    }
    let n = n.max(0.0) as usize;
    Some((0..n).map(|k| (k as f64 * (length - cover)) / (n as f64 - 1.0)).collect())
}

/** The plan's parts, as softGoods builds them. */
#[derive(Default)]
struct Plan {
    outlines: Vec<Vec<P>>,
    lines: Vec<Vec<P>>,
    circles: Vec<(P, f64)>,
    filled: Vec<Vec<P>>,
    hidden: Vec<Vec<P>>,
    drapes: usize,
    uprights: usize,
}

/** The drawing state softGoods keeps while it draws one run. */
struct Drawing<'a> {
    r: &'a Run,
    g: &'a Settings,
    cover: f64,
    plan: Plan,
    drapes: usize,
    too_many: bool,
}

impl Drawing<'_> {
    /** drawPleats: a stretch's line (the pleats when not simple). */
    fn draw_pleats(&mut self, s0: f64, s1: f64, off: f64, side: f64) {
        if s1 - s0 <= EPS {
            return;
        }
        let line = if self.g.simple { stretch(self.r, s0, s1, off) } else { pleats(self.r, s0, s1, self.g, off, side) };
        self.plan.lines.push(line);
    }

    /** hang: stock drapes from s0 to s1, with their breaks and overlaps marked. */
    fn hang(&mut self, s0: f64, s1: f64, off: f64) {
        if s1 - s0 <= EPS {
            return;
        }
        let starts = match drapes_along(s1 - s0, self.cover, self.g.min_overlap) {
            Some(v) => v,
            None => {
                self.too_many = true;
                return;
            }
        };
        let starts: Vec<f64> = starts.iter().map(|s| s0 + s).collect();
        self.drapes += starts.len();
        let half = js::max(self.g.pleat_depth, PIPE_DIAMETER);
        for k in 0..starts.len().saturating_sub(1) {
            let from = starts[k + 1];
            let to = js::min(starts[k] + self.cover, s1);
            if self.g.breaks {
                let t = tick(self.r, (from + to) / 2.0, half, off);
                self.plan.lines.push(t);
            }
            if self.g.overlaps {
                let a = tick(self.r, from, half / 2.0, off);
                let b = tick(self.r, to, half / 2.0, off);
                self.plan.lines.push(a);
                self.plan.lines.push(b);
            }
        }
    }
}

/** The stop on the run: where an upright stands, and the way the run goes there. */
struct Stop {
    s: f64,
    u: P,
}

/** softGoods(path, closed, g): the plan, or a refusal code. */
fn soft_goods(path: &[P], closed: bool, g: &Settings) -> Result<Plan, u8> {
    let mut pts: Vec<P> = Vec::new();
    for (i, q) in path.iter().enumerate() {
        if i == 0 || dist(*q, path[i - 1]) > EPS {
            pts.push(*q);
        }
    }
    if closed && pts.len() > 2 && dist(pts[0], pts[pts.len() - 1]) <= EPS {
        pts.pop();
    }
    if pts.len() < 2 {
        return Err(TOO_FEW_POINTS);
    }
    if problem(g) {
        return Err(PROBLEM);
    }
    let r = run(&pts, closed && pts.len() > 2);
    let l = r.length;
    if !g.simple && l / (g.pleat_width / PLEAT_STEPS) > MAX_POINTS {
        return Err(TOO_MANY_PLEATS);
    }
    let cover = g.stock_width / (1.0 + g.fullness / 100.0);
    let mut d = Drawing { r: &r, g, cover, plan: Plan::default(), drapes: 0, too_many: false };

    if g.kind == 2 {
        // the pipe drape: its pleats and drapes (once, or twice for a double wall), then uprights and sliders
        let off = if g.double_wall { g.pleat_depth / 2.0 + UPRIGHT_DIAMETER / 2.0 } else { 0.0 };
        let offs = if g.double_wall { vec![off, -off] } else { vec![0.0] };
        for o in offs {
            d.draw_pleats(0.0, l, o, 0.0);
            d.hang(0.0, l, o);
        }
        // uprights at each corner and evenly between, slider lengths apart
        let mut stops: Vec<Stop> = Vec::new();
        for i in 0..r.pts.len().saturating_sub(1) {
            let seg = r.cum[i + 1] - r.cum[i];
            let k = js::max(1.0, js::round(seg / g.slider_length));
            if stops.len() as f64 + k > MAX_UPRIGHTS {
                return Err(TOO_MANY_UPRIGHTS);
            }
            let u = unit(r.pts[i], r.pts[i + 1]);
            for m in 0..(k as usize) {
                stops.push(Stop { s: r.cum[i] + (seg * m as f64) / k, u });
            }
        }
        if !closed {
            let n = r.pts.len();
            stops.push(Stop { s: l, u: unit(r.pts[n - 2], r.pts[n - 1]) });
        }
        let n_stops = stops.len();
        let shown: Vec<&Stop> = stops
            .iter()
            .enumerate()
            .filter(|(i, _)| {
                closed
                    || !((*i == 0 && (g.end_hardware == 2 || g.end_hardware == 0))
                        || (i + 1 == n_stops && (g.end_hardware == 1 || g.end_hardware == 0)))
            })
            .map(|(_, s)| s)
            .collect();
        for s in &shown {
            let p = point_at(&r, s.s).0;
            let outline = if g.base_round { round(p, g.base_size / 2.0) } else { square(p, s.u, g.base_size).to_vec() };
            d.plan.outlines.push(outline);
            d.plan.circles.push((p, UPRIGHT_DIAMETER / 2.0));
        }
        if g.sliders {
            let mut ends: Vec<f64> = stops.iter().map(|s| s.s).collect();
            if closed {
                ends.push(l);
            }
            for i in 0..ends.len().saturating_sub(1) {
                let line = stretch(&r, ends[i], ends[i + 1], 0.0);
                d.plan.lines.push(line);
            }
        }
        if g.centreline {
            let line = stretch(&r, 0.0, l, 0.0);
            d.plan.hidden.push(line);
        }
        if d.too_many {
            return Err(TOO_MANY_DRAPES);
        }
        d.plan.drapes = d.drapes;
        d.plan.uprights = shown.len();
        return Ok(d.plan);
    }

    // the curtain or border itself: where it hangs, and the stretch left open
    let mut hung: Vec<(f64, f64)> = Vec::new();
    let mut open: Vec<(f64, f64)> = Vec::new();
    if g.kind == 1 {
        hung.push((js::max(0.0, g.adjust_start), l - js::max(0.0, g.adjust_end)));
    } else {
        let w = js::min(l, js::max(0.0, g.opening_width));
        if g.opening == 0 || w <= EPS {
            hung.push((0.0, l));
        } else if g.opening == 1 {
            hung.push((w, l));
            open.push((0.0, w));
        } else if g.opening == 2 {
            hung.push((0.0, l - w));
            open.push((l - w, l));
        } else {
            let ov = js::min(w, js::max(0.0, g.centre_overlap)) / 2.0;
            hung.push((0.0, (l - w) / 2.0 + ov));
            hung.push(((l + w) / 2.0 - ov, l));
            open.push(((l - w) / 2.0, (l + w) / 2.0));
        }
    }
    let side = if g.kind == 1 {
        if g.reverse {
            -1.0
        } else {
            1.0
        }
    } else {
        0.0
    };
    for (s0, s1) in hung {
        d.draw_pleats(s0, s1, 0.0, side);
        d.hang(s0, s1, side * (g.pleat_depth / 2.0));
    }
    if g.ghost {
        for (s0, s1) in open {
            let line = if g.simple { stretch(&r, s0, s1, 0.0) } else { pleats(&r, s0, s1, g, 0.0, side) };
            d.plan.hidden.push(line);
        }
    }
    if g.pipe {
        let b = band(&r, 0.0, l, PIPE_DIAMETER);
        d.plan.outlines.push(b);
    }
    if g.track {
        let b = band(&r, 0.0, l, g.track_width);
        d.plan.outlines.push(b);
    }
    if g.centreline {
        let line = stretch(&r, 0.0, l, 0.0);
        d.plan.hidden.push(line);
    }
    if !closed {
        let rad = js::max(g.pleat_depth / 2.0, PIPE_DIAMETER);
        let n = r.pts.len();
        if g.markers == 1 || g.markers == 3 {
            let c = round(r.pts[0], rad);
            d.plan.filled.push(c);
        }
        if g.markers == 2 || g.markers == 3 {
            let c = round(r.pts[n - 1], rad);
            d.plan.filled.push(c);
        }
    }
    if d.too_many {
        return Err(TOO_MANY_DRAPES);
    }
    d.plan.drapes = d.drapes;
    d.plan.uprights = 0;
    Ok(d.plan)
}

/** The points of `(count, x y pairs)` at input i, and the index after them. */
fn points_in(input: &Value, i: usize) -> Result<(Vec<P>, usize), String> {
    let n = num_arg(input.at(i), "the point count")? as usize;
    let mut pts = Vec::with_capacity(n);
    for k in 0..n {
        pts.push(at(num_arg(input.at(i + 1 + 2 * k), "a point x")?, num_arg(input.at(i + 2 + 2 * k), "a point y")?));
    }
    Ok((pts, i + 1 + 2 * n))
}

/** shapes as (count, each point count, the points as x y). */
fn shapes_out(out: &mut Vec<f64>, shapes: &[Vec<P>]) {
    out.push(shapes.len() as f64);
    for s in shapes {
        out.push(s.len() as f64);
    }
    for s in shapes {
        for p in s {
            out.push(p.x);
            out.push(p.y);
        }
    }
}

fn plan_flat(p: &Plan) -> Vec<f64> {
    let mut out = vec![0.0];
    shapes_out(&mut out, &p.outlines);
    shapes_out(&mut out, &p.lines);
    out.push(p.circles.len() as f64);
    for (c, r) in &p.circles {
        out.extend_from_slice(&[c.x, c.y, *r]);
    }
    shapes_out(&mut out, &p.filled);
    shapes_out(&mut out, &p.hidden);
    out.push(p.drapes as f64);
    out.push(p.uprights as f64);
    out
}

/** The module's operations of this file: called by lib.rs for the ops 2701 and up. */
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // softGoods(path, closed, settings)
        1 => {
            let (path, i) = points_in(input, 0)?;
            let closed = flag_at(input, i, "closed")?;
            let g = settings_in(input, i + 1)?;
            match soft_goods(&path, closed, &g) {
                Ok(plan) => Ok(Value::from(plan_flat(&plan))),
                Err(code) => Ok(Value::from(vec![code as f64])),
            }
        }
        _ => Err(format!("no operation {own} in softGoodsShapes")),
    }
}
