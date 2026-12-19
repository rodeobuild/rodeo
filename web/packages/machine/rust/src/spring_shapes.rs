//! springShapes.ts in Rust, step for step: the same float operations in the same order as the TypeScript bodies (the
//! `*Ts` functions there, which run without machine.wasm). Module 18: springDrawing 1 (op 1801), extensionFront 2,
//! extensionEnd 3, bellevilleSide 4, bellevilleFront 5. torsion_shapes.rs calls spring_drawing directly.
//!
//! A drawing crosses as flat lists: lines, solid and cuts each as runs of points flat with the count of points in each
//! run. A number that is not finite, or a shape the TypeScript would throw on or might never finish, is handed to the
//! TypeScript.

use std::f64::consts::PI;

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

use crate::machine_shapes::P;

/// points round each rounded end of a round wire's band, and each quarter turn of its cut
const CAP_STEPS: usize = 8;
/// points along an extension loop's arc and each half of a Belleville circle
const LOOP_STEPS: usize = 48;
/// the most pieces an outline is cut into before the TypeScript does it (it can take a long time)
const MAX_PIECES: f64 = 5_000_000.0;
/// the most coils' halves a spring may draw, and the most Belleville springs in a stack
const MAX_HALVES: f64 = 10_000_000.0;
const MAX_DISCS: f64 = 1_000_000.0;

fn p(x: f64, y: f64) -> P {
    P { x, y }
}

/// A number argument; a missing or non-finite one is handed to the TypeScript.
fn num(input: &Value, i: usize) -> Result<f64, String> {
    let x = input.at(i).as_f64().unwrap_or(f64::NAN);
    if x.is_finite() {
        Ok(x)
    } else {
        Err(to_typescript("a number that is not finite"))
    }
}

/// A number argument that may be null: None for null.
fn opt_num(input: &Value, i: usize) -> Result<Option<f64>, String> {
    match input.at(i) {
        Value::Null => Ok(None),
        _ => num(input, i).map(Some),
    }
}

/// A 0 or 1 flag argument.
fn flag(input: &Value, i: usize) -> Result<bool, String> {
    Ok(num(input, i)? != 0.0)
}

/// A word argument; a missing one reads as "", which no comparison in the TypeScript matches.
fn word(input: &Value, i: usize) -> &str {
    input.at(i).as_str().unwrap_or("")
}

/// A list of numbers (flat points or pairs), each one finite.
fn list(input: &Value, i: usize) -> Result<Vec<f64>, String> {
    let v = input.at(i).nums().ok_or_else(|| to_typescript("a list of numbers"))?;
    if v.iter().all(|x| x.is_finite()) {
        Ok(v)
    } else {
        Err(to_typescript("a number that is not finite"))
    }
}

/// What a spring draws: lines, bands filled in the paper's colour, and wire cuts filled in the pen's.
#[derive(Default, Clone)]
pub struct SpringDrawing {
    pub lines: Vec<Vec<P>>,
    pub solid: Vec<Vec<P>>,
    pub cuts: Vec<Vec<P>>,
}

/// The wire: round, `width` across; or rectangular, `width` along the axis and `height` across it.
#[derive(Clone, Copy)]
pub enum Wire {
    Round(f64),
    Rect(f64, f64),
}

impl Wire {
    fn width(&self) -> f64 {
        match *self {
            Wire::Round(w) | Wire::Rect(w, _) => w,
        }
    }
}

/// The coils, as springShapes' Coils: the wire centre's `along` pairs (u, s), the radii, the working length.
#[derive(Clone)]
pub struct Coils {
    pub wire: Wire,
    pub total: f64,
    pub along: Vec<(f64, f64)>,
    pub r0: f64,
    pub r1: f64,
    pub length: f64,
    pub ground: bool,
    pub left_hand: bool,
    /// coils left out between these, as Coils' gap
    pub gap: Option<(f64, f64)>,
}

/// Which view a spring is drawn in. Any other word reads as Section, as the TypeScript's last branch does.
#[derive(Clone, Copy, PartialEq)]
pub enum Display {
    Simple,
    Front,
    Rear,
    Both,
    Section,
}

pub fn display_of(w: &str) -> Display {
    match w {
        "simple" => Display::Simple,
        "front" => Display::Front,
        "rear" => Display::Rear,
        "both" => Display::Both,
        _ => Display::Section,
    }
}

/// The wire centre's distance along the axis at `u` coils (springShapes' axial).
pub(crate) fn axial(c: &Coils, u: f64) -> f64 {
    let a = &c.along;
    for i in 1..a.len() {
        if u <= a[i].0 || i == a.len() - 1 {
            let t = (u - a[i - 1].0) / (a[i].0 - a[i - 1].0);
            return a[i - 1].1 + t * (a[i].1 - a[i - 1].1);
        }
    }
    a[0].1
}

/// The wire centre at `u` coils, the coil's top at whole coils, its bottom halfway; and the radius it's at.
fn node(c: &Coils, u: f64) -> (P, f64) {
    let r = c.r0 + ((c.r1 - c.r0) * u) / c.total;
    (p(axial(c, u), r * js::cos(2.0 * PI * u)), r)
}

/// A round wire's band from `a` to `b`, `half` wide each side, its ends rounded.
fn capsule(a: P, b: P, half: f64) -> Vec<P> {
    let t = js::atan2(b.y - a.y, b.x - a.x);
    let mut pts = Vec::with_capacity(2 * (CAP_STEPS + 1));
    for i in 0..=CAP_STEPS {
        let g = t - PI / 2.0 + (PI * i as f64) / CAP_STEPS as f64;
        pts.push(p(b.x + half * js::cos(g), b.y + half * js::sin(g)));
    }
    for i in 0..=CAP_STEPS {
        let g = t + PI / 2.0 + (PI * i as f64) / CAP_STEPS as f64;
        pts.push(p(a.x + half * js::cos(g), a.y + half * js::sin(g)));
    }
    pts
}

/// A rectangular wire's band from `a` to `b`: its axial width either side, its height outward from each end's side.
fn strip(a: P, b: P, w: f64, h: f64) -> Vec<P> {
    let out = |q: P| if q.y >= 0.0 { h / 2.0 } else { -h / 2.0 };
    vec![
        p(a.x - w / 2.0, a.y + out(a)),
        p(a.x + w / 2.0, a.y + out(a)),
        p(b.x + w / 2.0, b.y + out(b)),
        p(b.x - w / 2.0, b.y + out(b)),
    ]
}

/// The points of a convex `poly` cut at x = `at`, keeping those that `keep`.
fn cut_at(poly: &[P], keep: impl Fn(P) -> bool, at: f64) -> Vec<P> {
    let n = poly.len();
    let mut out = Vec::new();
    for i in 0..n {
        let a = poly[i];
        let b = poly[(i + 1) % n];
        if keep(a) {
            out.push(a);
        }
        if keep(a) != keep(b) {
            let t = (at - a.x) / (b.x - a.x);
            out.push(p(at, a.y + t * (b.y - a.y)));
        }
    }
    out
}

/// `pts` (convex) cut to `lo` <= x <= `hi`.
fn clip_x(pts: &[P], lo: f64, hi: f64) -> Vec<P> {
    let lower = cut_at(pts, |q| q.x >= lo, lo);
    cut_at(&lower, |q| q.x <= hi, hi)
}

/// Whether `q` is inside convex `poly` by more than `margin` (so an outline on its edge isn't hidden by it).
fn inside_convex(q: P, poly: &[P], margin: f64) -> bool {
    let n = poly.len();
    let mut area = 0.0;
    for i in 0..n {
        let a = poly[i];
        let b = poly[(i + 1) % n];
        area += a.x * b.y - b.x * a.y;
    }
    let sign = js::sign(area);
    for i in 0..n {
        let a = poly[i];
        let b = poly[(i + 1) % n];
        let len = js::hypot2(b.x - a.x, b.y - a.y);
        if len < 1e-12 {
            continue;
        }
        if (sign * ((b.x - a.x) * (q.y - a.y) - (b.y - a.y) * (q.x - a.x))) / len <= margin {
            return false;
        }
    }
    true
}

/// The parts of `poly`'s outline outside every (convex) one of `hiders`, as open lines, found `step` at a time.
fn visible_outline(poly: &[P], hiders: &[Vec<P>], step: f64) -> Result<Vec<Vec<P>>, String> {
    // a wire of no width has no outline to show (and a step of 0 would never get along it)
    if !(step > 0.0) {
        return Ok(Vec::new());
    }
    let n_pts = poly.len();
    let mut pieces: Vec<(P, P)> = Vec::new();
    for i in 0..n_pts {
        let a = poly[i];
        let b = poly[(i + 1) % n_pts];
        let n = js::max(1.0, (js::hypot2(b.x - a.x, b.y - a.y) / step).ceil());
        if n.is_infinite() || n > MAX_PIECES {
            return Err(to_typescript("an outline cut into too many pieces"));
        }
        let at = |t: f64| p(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t);
        let mut k = 0.0;
        while k < n {
            pieces.push((at(k / n), at((k + 1.0) / n)));
            k += 1.0;
        }
        if pieces.len() as f64 > MAX_PIECES {
            return Err(to_typescript("an outline cut into too many pieces"));
        }
    }
    let mut runs: Vec<Vec<P>> = Vec::new();
    let mut cur: Option<usize> = None;
    for (a, b) in pieces {
        let mid = p((a.x + b.x) / 2.0, (a.y + b.y) / 2.0);
        if hiders.iter().any(|h| inside_convex(mid, h, step / 2.0)) {
            cur = None;
            continue;
        }
        let idx = match cur {
            Some(i) => i,
            None => {
                runs.push(vec![a]);
                runs.len() - 1
            }
        };
        cur = Some(idx);
        runs[idx].push(b);
    }
    // a run that reaches round to where the outline started joins the first
    if runs.len() > 1 {
        let end = *runs[runs.len() - 1].last().unwrap_or(&p(0.0, 0.0));
        let first0 = runs[0][0];
        if js::hypot2(end.x - first0.x, end.y - first0.y) < 1e-9 {
            let last = runs.pop().unwrap_or_default();
            let first = std::mem::take(&mut runs[0]);
            let mut joined = last;
            joined.extend_from_slice(&first[1..]);
            runs[0] = joined;
        }
    }
    Ok(runs)
}

/// A spring from the side in `display`, its axis drawn reaching `beyond` past its ends (springDrawing).
pub fn spring_drawing(c: &Coils, display: Display, beyond: Option<f64>) -> Result<SpringDrawing, String> {
    // the TypeScript throws on fewer than no coils, and draws too many halves for memory
    if !(c.total >= 0.0) || c.total * 2.0 > MAX_HALVES || c.along.is_empty() {
        return Err(to_typescript("a spring the TypeScript may throw on"));
    }
    let mut d = SpringDrawing::default();
    let left_hand = c.left_hand;
    let flip = move |q: P| if left_hand { p(q.x, -q.y) } else { q };
    let halves = (c.total * 2.0 + 1e-9).floor();
    let mut us: Vec<f64> = (0..=(halves as usize)).map(|k| k as f64 / 2.0).collect();
    if c.total - us[us.len() - 1] > 1e-6 {
        us.push(c.total);
    }
    let nodes: Vec<(P, f64)> = us.iter().map(|&u| node(c, u)).collect();
    let gap = c.gap;
    // whether the half coil ending at node `i` is left out
    let skipped = |i: usize| match gap {
        Some((from, to)) => us[i - 1] >= from - 1e-9 && us[i] <= to + 1e-9,
        None => false,
    };
    let band = |a: P, b: P| -> Vec<P> {
        let shape = match c.wire {
            Wire::Round(w) => capsule(a, b, w / 2.0),
            Wire::Rect(w, h) => strip(a, b, w, h),
        };
        let shape = if c.ground { clip_x(&shape, 0.0, c.length) } else { shape };
        shape.into_iter().map(flip).collect()
    };
    if display == Display::Simple {
        let mut run = vec![flip(nodes[0].0)];
        for i in 1..nodes.len() {
            if skipped(i) {
                if run.len() > 1 {
                    d.lines.push(std::mem::take(&mut run));
                }
                run = vec![flip(nodes[i].0)];
            } else {
                run.push(flip(nodes[i].0));
            }
        }
        if run.len() > 1 {
            d.lines.push(run);
        }
    } else {
        let mut front: Vec<Vec<P>> = Vec::new();
        let mut rear: Vec<Vec<P>> = Vec::new();
        for i in 1..nodes.len() {
            if skipped(i) {
                continue;
            }
            // the half coil from a top to a bottom passes in front, from a bottom to a top behind
            let in_front = js::rem((us[i - 1] * 2.0 + 1e-9).floor(), 2.0) == 0.0;
            let shape = band(nodes[i - 1].0, nodes[i].0);
            if in_front {
                front.push(shape);
            } else {
                rear.push(shape);
            }
        }
        let step = c.wire.width() / 12.0;
        match display {
            Display::Front => d.solid.extend(front),
            Display::Rear => d.solid.extend(rear),
            Display::Both => {
                d.solid.extend(front.iter().cloned());
                for r in &rear {
                    let v = visible_outline(r, &front, step)?;
                    d.lines.extend(v);
                }
            }
            _ => {
                // the wire cut where it crosses the axis's plane: at each coil's top and bottom
                for k in 0..=(halves as usize) {
                    let uk = us[k];
                    if let Some((from, to)) = gap {
                        if uk > from + 1e-9 && uk < to - 1e-9 {
                            continue;
                        }
                    }
                    let (q, _) = nodes[k];
                    let (x, y) = (q.x, q.y);
                    let cut: Vec<P> = match c.wire {
                        Wire::Round(w) => (0..4 * CAP_STEPS)
                            .map(|i| {
                                let g = (PI * i as f64) / (2.0 * CAP_STEPS as f64);
                                p(x + (w / 2.0) * js::cos(g), y + (w / 2.0) * js::sin(g))
                            })
                            .collect(),
                        Wire::Rect(w, h) => vec![p(x - w / 2.0, y - h / 2.0), p(x + w / 2.0, y - h / 2.0), p(x + w / 2.0, y + h / 2.0), p(x - w / 2.0, y + h / 2.0)],
                    };
                    let kept = if c.ground { clip_x(&cut, 0.0, c.length) } else { cut };
                    if kept.len() >= 3 {
                        d.cuts.push(kept.into_iter().map(flip).collect());
                    }
                }
                for r in &rear {
                    let v = visible_outline(r, &d.cuts, step)?;
                    d.lines.extend(v);
                }
            }
        }
    }
    if let Some((from, to)) = gap {
        let (ap, ar) = node(c, from);
        let (bp, br) = node(c, to);
        for sign in [1.0, -1.0] {
            d.lines.push(vec![flip(p(ap.x, sign * ar)), flip(p(bp.x, sign * br))]);
        }
    }
    if let Some(bey) = beyond {
        d.lines.push(vec![p(-bey, 0.0), p(c.length + bey, 0.0)]);
    }
    Ok(d)
}

/// A ring of wire round `centre` at radius `r`, `wire` thick (only its centre line when 0), open across `gap` (radians) when a hook.
fn ring(centre: P, r: f64, wire: f64, gap: Option<(f64, f64)>) -> Vec<Vec<P>> {
    let arc = |radius: f64, from: f64, to: f64| -> Vec<P> {
        (0..=LOOP_STEPS)
            .map(|i| {
                let t = from + ((to - from) * i as f64) / LOOP_STEPS as f64;
                p(centre.x + radius * js::cos(t), centre.y + radius * js::sin(t))
            })
            .collect()
    };
    let outer = r + wire / 2.0;
    let inner = r - wire / 2.0;
    if wire == 0.0 {
        return vec![match gap {
            Some((a, b)) => arc(r, b, a + 2.0 * PI),
            None => arc(r, 0.0, 2.0 * PI),
        }];
    }
    match gap {
        None => vec![arc(outer, 0.0, 2.0 * PI), arc(inner, 0.0, 2.0 * PI)],
        Some((a, b)) => {
            let o = arc(outer, b, a + 2.0 * PI);
            let i = arc(inner, b, a + 2.0 * PI);
            // the wire's cut ends across the opening
            let (ol, il) = (o[o.len() - 1], i[i.len() - 1]);
            let (of, inf) = (o[0], i[0]);
            vec![o, i, vec![of, inf], vec![ol, il]]
        }
    }
}

/// An extension spring, as extensionFront takes it.
pub struct Extension {
    pub outside: f64,
    pub wire: f64,
    pub free: f64,
    pub length: f64,
    pub hook: f64,
    pub hook_style: bool,
    pub edgewise: bool,
    pub all_coils: bool,
    pub left_hand: bool,
}

/// An extension spring from the side (extensionFront).
pub fn extension_front(e: &Extension, display: Display, beyond: Option<f64>) -> Result<SpringDrawing, String> {
    let coils = (e.free - 2.0 * e.hook) / e.wire - 1.0;
    let s0 = e.hook + e.wire / 2.0;
    let s1 = e.length - e.hook - e.wire / 2.0;
    let r = (e.outside - e.wire) / 2.0;
    let c = Coils {
        wire: Wire::Round(e.wire),
        total: coils,
        along: vec![(0.0, s0), (coils, s1)],
        r0: r,
        r1: r,
        length: e.length,
        ground: false,
        left_hand: e.left_hand,
        gap: if !e.all_coils && coils > 8.0 { Some((3.0, coils.floor() - 3.0)) } else { None },
    };
    let mut d = spring_drawing(&c, display, beyond)?;
    let simple = display == Display::Simple;
    // the loop's wire centre: its radius, and how far its centre is from the spring's end
    let loop_r = (e.hook - e.wire) / 2.0;
    let from = e.hook / 2.0;
    for side in [-1.0f64, 1.0] {
        let centre = p(if side < 0.0 { from } else { e.length - from }, 0.0);
        if e.edgewise {
            let a = p(centre.x - loop_r, 0.0);
            let b = p(centre.x + loop_r, 0.0);
            if simple {
                d.lines.push(vec![a, b]);
            } else {
                d.solid.push(capsule(a, b, e.wire / 2.0));
            }
            continue;
        }
        // a hook opens on its outer side, above the axis
        let gap = if e.hook_style {
            Some(if side > 0.0 { (PI / 12.0, (5.0 * PI) / 12.0) } else { ((7.0 * PI) / 12.0, (11.0 * PI) / 12.0) })
        } else {
            None
        };
        d.lines.extend(ring(centre, loop_r, if simple { 0.0 } else { e.wire }, gap));
    }
    Ok(d)
}

/// An extension spring seen down its axis (extensionEnd).
pub fn extension_end(outside: f64, wire: f64, right_angles: bool, beyond: Option<f64>) -> SpringDrawing {
    let mut d = SpringDrawing::default();
    let ro = outside / 2.0;
    let ri = ro - wire;
    let w = wire / 2.0;
    let arc = |r: f64, from: f64, to: f64| -> Vec<P> {
        (0..=LOOP_STEPS)
            .map(|i| {
                let t = from + ((to - from) * i as f64) / LOOP_STEPS as f64;
                p(r * js::cos(t), r * js::sin(t))
            })
            .collect()
    };
    for r in [ro, ri] {
        let skip = js::asin(js::min(1.0, w / r));
        d.lines.push(arc(r, -PI / 2.0 + skip, PI / 2.0 - skip));
        d.lines.push(arc(r, PI / 2.0 + skip, (3.0 * PI) / 2.0 - skip));
    }
    d.solid.push(vec![p(-w, -ro), p(w, -ro), p(w, ro), p(-w, ro)]);
    if right_angles {
        let reach = (ri * ri - w * w).sqrt();
        for side in [-1.0, 1.0] {
            for y in [-w, w] {
                d.lines.push(vec![p(side * w, y), p(side * reach, y)]);
            }
        }
    }
    if let Some(bey) = beyond {
        d.lines.push(vec![p(-ro - bey, 0.0), p(ro + bey, 0.0)]);
        d.lines.push(vec![p(0.0, -ro - bey), p(0.0, ro + bey)]);
    }
    d
}

/// A Belleville spring stack, as bellevilleSide and bellevilleFront take it.
pub struct Belleville {
    pub inside: f64,
    pub outside: f64,
    pub thickness: f64,
    pub rise: f64,
    pub count: f64,
    /// stack "nested" (every disc one way); any other word alternates groups
    pub nested: bool,
    pub down: f64,
    pub up: f64,
    pub first_up: bool,
}

/// Each disc's start along the axis and whether it faces up, in order (bellevilleDiscs).
fn discs(b: &Belleville) -> Vec<(f64, bool)> {
    let mut out = Vec::new();
    let free = b.rise + b.thickness;
    let mut up = b.first_up;
    let mut start = 0.0;
    let mut in_group = 0.0;
    let mut i = 0.0;
    while i < b.count {
        let size = if b.nested {
            b.count
        } else if up {
            b.up
        } else {
            b.down
        };
        if in_group == size {
            // the next group faces the other way, touching this one's last disc edge to edge
            start += free + (in_group - 1.0) * b.thickness;
            up = !up;
            in_group = 0.0;
        }
        out.push((start + in_group * b.thickness, up));
        in_group += 1.0;
        i += 1.0;
    }
    out
}

/// A stack of Belleville springs cut through its axis (bellevilleSide).
pub fn belleville_side(b: &Belleville, beyond: Option<f64>) -> Result<SpringDrawing, String> {
    let mut d = SpringDrawing::default();
    let ri = b.inside / 2.0;
    let ro = b.outside / 2.0;
    let t = b.thickness;
    let discs = discs(b);
    for &(x, up) in &discs {
        let outer = if up { x } else { x + b.rise };
        let inner = if up { x + b.rise } else { x };
        for sign in [1.0, -1.0] {
            d.solid.push(vec![p(outer, sign * ro), p(outer + t, sign * ro), p(inner + t, sign * ri), p(inner, sign * ri)]);
        }
    }
    if let Some(bey) = beyond {
        let last = discs.last().ok_or_else(|| to_typescript("a stack with no discs"))?;
        let end = last.0 + b.rise + t;
        d.lines.push(vec![p(-bey, 0.0), p(end + bey, 0.0)]);
    }
    Ok(d)
}

/// A Belleville spring seen down its axis (bellevilleFront).
pub fn belleville_front(b: &Belleville, beyond: Option<f64>) -> SpringDrawing {
    let mut d = SpringDrawing::default();
    let circle = |r: f64| -> Vec<P> {
        (0..=2 * LOOP_STEPS)
            .map(|i| {
                let g = (PI * i as f64) / LOOP_STEPS as f64;
                p(r * js::cos(g), r * js::sin(g))
            })
            .collect()
    };
    d.lines.push(circle(b.outside / 2.0));
    d.lines.push(circle(b.inside / 2.0));
    if let Some(bey) = beyond {
        let reach = b.outside / 2.0 + bey;
        d.lines.push(vec![p(-reach, 0.0), p(reach, 0.0)]);
        d.lines.push(vec![p(0.0, -reach), p(0.0, reach)]);
    }
    d
}

/// Runs of points flat, with each run's count of points.
fn runs(rs: &[Vec<P>]) -> (Vec<f64>, Vec<f64>) {
    let mut flat = Vec::new();
    let mut lens = Vec::with_capacity(rs.len());
    for r in rs {
        lens.push(r.len() as f64);
        for q in r {
            flat.push(q.x);
            flat.push(q.y);
        }
    }
    (flat, lens)
}

/// A drawing as the module returns it: lines, solid and cuts, each as runs flat with their counts.
pub fn drawing_value(d: &SpringDrawing) -> Value {
    let (lines, line_lens) = runs(&d.lines);
    let (solid, solid_lens) = runs(&d.solid);
    let (cuts, cut_lens) = runs(&d.cuts);
    Value::from(
        Obj::new()
            .set("lines", Value::F64s(lines))
            .set("lineLens", Value::Nums(line_lens))
            .set("solid", Value::F64s(solid))
            .set("solidLens", Value::Nums(solid_lens))
            .set("cuts", Value::F64s(cuts))
            .set("cutLens", Value::Nums(cut_lens)),
    )
}

/// A Coils from arguments 0 to 11: the wire's kind, width and height, the total coils, the along pairs flat, r0, r1,
/// the length, ground, leftHand, and the gap's from and to (null for none).
pub(crate) fn coils_at(input: &Value) -> Result<Coils, String> {
    let width = num(input, 1)?;
    let wire = if word(input, 0) == "round" { Wire::Round(width) } else { Wire::Rect(width, num(input, 2)?) };
    let flat = list(input, 4)?;
    if flat.len() < 2 || flat.len() % 2 != 0 {
        return Err(to_typescript("a spring needs its along pairs"));
    }
    let along = flat.chunks(2).map(|c| (c[0], c[1])).collect();
    let gap = match input.at(10) {
        Value::Null => None,
        _ => Some((num(input, 10)?, num(input, 11)?)),
    };
    Ok(Coils {
        wire,
        total: num(input, 3)?,
        along,
        r0: num(input, 5)?,
        r1: num(input, 6)?,
        length: num(input, 7)?,
        ground: flag(input, 8)?,
        left_hand: flag(input, 9)?,
        gap,
    })
}

/// A Belleville stack from arguments 0 to 8: inside, outside, thickness, rise, count, stack, down, up, firstUp.
fn belleville_at(input: &Value) -> Result<Belleville, String> {
    let count = num(input, 4)?;
    if count > MAX_DISCS {
        return Err(to_typescript("a stack with too many discs"));
    }
    Ok(Belleville {
        inside: num(input, 0)?,
        outside: num(input, 1)?,
        thickness: num(input, 2)?,
        rise: num(input, 3)?,
        count,
        nested: word(input, 5) == "nested",
        down: num(input, 6)?,
        up: num(input, 7)?,
        first_up: flag(input, 8)?,
    })
}

/// The module's operations: op / 100 is the module, op % 100 its own operation (see lib.rs). The arguments of each are
/// in the function above it; a null beyond is no reach.
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // springDrawing: the coils (0 to 11), display (12), beyond (13)
        1 => {
            let c = coils_at(input)?;
            let d = spring_drawing(&c, display_of(word(input, 12)), opt_num(input, 13)?)?;
            Ok(drawing_value(&d))
        }
        // extensionFront: outside, wire, free, length, hook, style, view, allCoils, leftHand, display, beyond
        2 => {
            let e = Extension {
                outside: num(input, 0)?,
                wire: num(input, 1)?,
                free: num(input, 2)?,
                length: num(input, 3)?,
                hook: num(input, 4)?,
                hook_style: word(input, 5) == "hook",
                edgewise: word(input, 6) == "edgewise",
                all_coils: flag(input, 7)?,
                left_hand: flag(input, 8)?,
            };
            let d = extension_front(&e, display_of(word(input, 9)), opt_num(input, 10)?)?;
            Ok(drawing_value(&d))
        }
        // extensionEnd: outside, wire, rightAngles, beyond
        3 => {
            let d = extension_end(num(input, 0)?, num(input, 1)?, flag(input, 2)?, opt_num(input, 3)?);
            Ok(drawing_value(&d))
        }
        // bellevilleSide: the stack (0 to 8), beyond (9)
        4 => {
            let d = belleville_side(&belleville_at(input)?, opt_num(input, 9)?)?;
            Ok(drawing_value(&d))
        }
        // bellevilleFront: the stack (0 to 8), beyond (9)
        5 => {
            let d = belleville_front(&belleville_at(input)?, opt_num(input, 9)?);
            Ok(drawing_value(&d))
        }
        _ => Err(format!("no springShapes operation {own}")),
    }
}
