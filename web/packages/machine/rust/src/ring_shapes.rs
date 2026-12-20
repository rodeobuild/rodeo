//! ringShapes.ts in Rust, step for step: the same float operations in the same order as the TypeScript bodies (the
//! `*Ts` functions there, which run without machine.wasm). Module 16: retainingRing 1 (a retaining ring from the front,
//! its section, or solid: a circlip with its lugs, an E-ring or retaining washer, or a C-ring).
//!
//! The drawing crosses as flat lists: outlines and lines as runs of points, circles as (x, y, radius) triples. A number
//! that is not finite is handed to the TypeScript.

use std::f64::consts::PI;

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

use crate::machine_shapes::P;
use crate::rivet_shapes::arc;

fn p(x: f64, y: f64) -> P {
    P { x, y }
}

/// A ring's drawing: outlines, lines and circles, as FastenerDrawing's keys in their order (arcs and hidden are empty).
#[derive(Default)]
pub(crate) struct D {
    pub(crate) outlines: Vec<Vec<P>>,
    pub(crate) lines: Vec<Vec<P>>,
    pub(crate) circles: Vec<(P, f64)>,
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

/// A word argument; a missing one reads as "", which no comparison in the TypeScript matches.
fn word(input: &Value, i: usize) -> &str {
    input.at(i).as_str().unwrap_or("")
}

/// The point `r` from the centre, `t` radians round from straight down towards +x (ringShapes' polar).
fn polar(r: f64, t: f64) -> P {
    p(r * js::sin(t), -r * js::cos(t))
}

/// The angles from `a` to `b`, `n` steps apart (ringShapes' span).
fn span(a: f64, b: f64, n: usize) -> Vec<f64> {
    (0..=n).map(|i| a + ((b - a) * i as f64) / n as f64).collect()
}

/// JS `slice(1, -1)`: everything but the first and last point.
fn inner<T: Copy>(v: &[T]) -> &[T] {
    if v.len() < 2 {
        &v[0..0]
    } else {
        &v[1..v.len() - 1]
    }
}

fn mirror(pts: &[P]) -> Vec<P> {
    pts.iter().map(|q| p(-q.x, q.y)).collect()
}

/// An E-ring's top prong reaches across this much of the prongs' radius either side.
const TOP_PRONG: f64 = 0.3;

/// A circlip: pliers' lugs either side of its gap, its section tapering from the top down to them.
pub(crate) struct Circlip {
    internal: bool,
    free: f64,
    thickness: f64,
    widest: f64,
    narrowest: f64,
    lug: f64,
    hole: f64,
}

/// An E-ring or retaining washer.
pub(crate) struct ERing {
    inside: f64,
    outside: f64,
    thickness: f64,
    band: f64,
    opening: f64,
    reinforced: bool,
}

/// A C-ring (crescent).
pub(crate) struct CRing {
    inside: f64,
    outside: f64,
    thickness: f64,
}

pub(crate) enum Ring {
    Circlip(Circlip),
    E(ERing),
    C(CRing),
}

fn thickness_of(r: &Ring) -> f64 {
    match r {
        Ring::Circlip(c) => c.thickness,
        Ring::E(e) => e.thickness,
        Ring::C(c) => c.thickness,
    }
}

/// circlipFront: the outline (the fixed face round, the lugs' moving edge back) and the two pliers' holes.
fn circlip_front(c: &Circlip) -> (Vec<P>, Vec<P>) {
    let free = c.free / 2.0;
    let mid = if c.internal { free - c.lug / 2.0 } else { free + c.lug / 2.0 };
    let tip = if c.internal { free - c.lug } else { free + c.lug };
    // a bore ring's gap must close as it's squeezed in; a shaft ring's opens
    let gap_half = if c.internal { 0.13 * c.free } else { js::max(0.3 * c.lug, 0.1) };
    let mut gap = gap_half / mid;
    let mut lugs = js::max(c.lug, c.hole * 1.8) / mid;
    let mut fall = (0.9 * c.lug) / mid;
    // a small ring's lugs keep to its lower half
    let k = js::min(1.0, (PI * 0.55) / (gap + lugs + fall));
    gap *= k;
    lugs *= k;
    fall *= k;
    let root = gap + lugs + fall;
    let corner = js::min(0.35 * c.lug, 0.45 * lugs * tip);
    // the band's width, lugs included, `t` round from the bottom
    let width = |t: f64| -> f64 {
        let u = js::min(t, 2.0 * PI - t);
        if u >= root {
            return c.narrowest + ((c.widest - c.narrowest) * (js::cos(root) - js::cos(u))) / (js::cos(root) + 1.0);
        }
        if u >= gap + lugs {
            return c.narrowest + ((c.lug - c.narrowest) * (1.0 + js::cos((PI * (u - gap - lugs)) / fall))) / 2.0;
        }
        // the lug's corner at the gap, rounded
        let along = (u - gap) * tip;
        if along >= corner {
            c.lug
        } else {
            c.lug - corner + js::max(0.0, corner * corner - js::pow(corner - along, 2.0)).sqrt()
        }
    };
    let mut ts = span(gap, root, 40);
    ts.extend_from_slice(&span(root, 2.0 * PI - root, 120)[1..]);
    ts.extend_from_slice(&span(2.0 * PI - root, 2.0 * PI - gap, 40)[1..]);
    let fixed: Vec<P> = ts.iter().map(|&t| polar(free, t)).collect();
    let mut moving: Vec<P> = ts.iter().map(|&t| polar(if c.internal { free - width(t) } else { free + width(t) }, t)).collect();
    let hole = gap + lugs / 2.0;
    let mut outline = fixed;
    moving.reverse();
    outline.extend(moving);
    (outline, vec![polar(mid, hole), polar(mid, 2.0 * PI - hole)])
}

/// eArms: where an E-ring's lower prongs touch the groove (right one), and its arms' inner edge at the bottom.
fn e_arms(e: &ERing) -> (f64, f64, f64) {
    let r = e.inside / 2.0;
    let x = if e.reinforced { r } else { js::min(e.opening / 2.0, r * 0.95) };
    let y = -js::max(0.0, r * r - x * x).sqrt();
    let flare = if e.reinforced { 0.0 } else { 0.25 * e.band };
    (x, y, flare)
}

/// eFront: an E-ring or retaining washer from the front.
fn e_front(e: &ERing) -> Vec<P> {
    let big_r = e.outside / 2.0;
    let r = e.inside / 2.0;
    let (px, py, flare) = e_arms(e);
    let prong = p(px, py);
    let t_p = js::atan2(prong.x, -prong.y);
    let t_top = js::atan(TOP_PRONG);
    let shoulder = 0.2;
    // the arms end where they're 1.2 bands wide, below the prongs
    let x_a = prong.x + flare;
    let x_o = x_a + 1.2 * e.band;
    let y_end = js::min(-js::max(0.0, big_r * big_r - x_o * x_o).sqrt(), prong.y - e.band);
    let outer_end = p(js::max(0.0, big_r * big_r - y_end * y_end).sqrt(), y_end);
    let in_end = p(x_a, y_end);
    // the right half's inside, from its arm's end up to the top prong's middle
    let face = js::min(0.12, (0.6 * e.band) / r);
    let mut right: Vec<P> = vec![in_end, prong];
    if e.reinforced {
        // round the groove from the side up to small notches beside the top prong
        let cut = r + 0.45 * (big_r - r);
        let notch = PI - t_top - shoulder;
        right.extend(span(t_p, notch - 0.5 - shoulder, 12)[1..].iter().map(|&t| polar(r, t)));
        right.extend(span(notch - 0.5, notch, 6).iter().map(|&t| polar(cut, t)));
    } else {
        let cut = big_r - e.band;
        right.push(polar(r, t_p + face));
        right.extend(span(t_p + face + shoulder, PI - t_top - shoulder, 24).iter().map(|&t| polar(cut, t)));
    }
    right.push(p(TOP_PRONG * r, r));
    right.push(p(0.0, r));
    let left = mirror(&right);
    let cap = |from: P, to: P| -> Vec<P> { arc(p((from.x + to.x) / 2.0, from.y), (to.x - from.x).abs() / 2.0, PI, 2.0 * PI, 8) };
    let a0 = js::atan2(outer_end.y, outer_end.x);
    let outer: Vec<P> = span(a0, PI - a0, 96).iter().map(|&a| p(big_r * js::cos(a), big_r * js::sin(a))).collect();
    let left_outer = p(-outer_end.x, y_end);
    let left_in = p(-in_end.x, y_end);
    let mut out = outer;
    out.extend_from_slice(inner(&cap(left_outer, left_in)));
    out.extend(left);
    out.extend(right[..right.len() - 1].iter().rev().copied());
    out.extend_from_slice(inner(&cap(in_end, outer_end)));
    out
}

/// cFront: a C-ring from the front: the band's ends 58° either side of the bottom, tapered over 22°.
fn c_front(c: &CRing) -> Vec<P> {
    let big_r = c.outside / 2.0;
    let r = c.inside / 2.0;
    let end = (58.0 * PI) / 180.0;
    let taper = (22.0 * PI) / 180.0;
    let inside = |t: f64| -> f64 {
        let u = js::min(t, 2.0 * PI - t);
        if u < end + taper {
            r + (big_r - r) * 0.6 * (1.0 - (u - end) / taper)
        } else {
            r
        }
    };
    let mut ts = span(end, end + taper, 12);
    ts.extend_from_slice(&span(end + taper, 2.0 * PI - end - taper, 96)[1..]);
    ts.extend_from_slice(&span(2.0 * PI - end - taper, 2.0 * PI - end, 12)[1..]);
    let mut out: Vec<P> = ts.iter().map(|&t| polar(big_r, t)).collect();
    out.extend(ts.iter().rev().map(|&t| polar(inside(t), t)));
    out
}

/// centreCuts: where the line x = 0 crosses the outline.
fn centre_cuts(outline: &[P]) -> Vec<f64> {
    let n = outline.len();
    let mut out = Vec::new();
    for i in 0..n {
        let a = outline[i];
        let b = outline[(i + 1) % n];
        if (a.x <= 0.0 && b.x > 0.0) || (b.x <= 0.0 && a.x > 0.0) {
            out.push(a.y + ((b.y - a.y) * -a.x) / (b.x - a.x));
        }
    }
    out
}

/// retainingRing(r, view): a retaining ring or washer in `front`, `section` or `solid` (the side views).
pub(crate) fn retaining_ring(r: &Ring, view: &str) -> D {
    let mut d = D::default();
    let (outline, holes): (Vec<P>, Vec<P>) = match r {
        Ring::Circlip(c) => circlip_front(c),
        Ring::E(e) => (e_front(e), Vec::new()),
        Ring::C(c) => (c_front(c), Vec::new()),
    };
    if view == "front" {
        d.outlines.push(outline.clone());
        if let Ring::Circlip(c) = r {
            for h in &holes {
                d.circles.push((*h, c.hole / 2.0));
            }
        }
        return d;
    }
    let ys: Vec<f64> = outline.iter().map(|q| q.y).collect();
    let low = js::min_of(&ys);
    let high = js::max_of(&ys);
    let t = thickness_of(r) / 2.0;
    d.outlines.push(vec![p(-t, low), p(t, low), p(t, high), p(-t, high)]);
    if view == "section" {
        let near = (high - low) * 1e-6;
        for y in centre_cuts(&outline) {
            if y - low > near && high - y > near {
                d.lines.push(vec![p(-t, y), p(t, y)]);
            }
        }
    }
    d
}

fn drawing_value(d: &D) -> Value {
    let (outlines, outline_lens) = runs(&d.outlines);
    let (lines, line_lens) = runs(&d.lines);
    let mut circles = Vec::with_capacity(d.circles.len() * 3);
    for (c, r) in &d.circles {
        circles.extend_from_slice(&[c.x, c.y, *r]);
    }
    Value::from(
        Obj::new()
            .set("outlines", Value::F64s(outlines))
            .set("outlineLens", Value::Nums(outline_lens))
            .set("lines", Value::F64s(lines))
            .set("lineLens", Value::Nums(line_lens))
            .set("circles", Value::F64s(circles)),
    )
}

pub(crate) fn runs(rs: &[Vec<P>]) -> (Vec<f64>, Vec<f64>) {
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

/// The module's operations: op 1 retainingRing (op / 100 is the module, see lib.rs). Its arguments:
/// [form, flag, a, b, c, d, e, f, view], where for a circlip flag is internal and a..f are free, thickness, widest,
/// narrowest, lug, hole; for an E-ring flag is reinforced and a..e are inside, outside, thickness, band, opening; for a
/// C-ring a..c are inside, outside, thickness.
/// A ring from machine.wasm's arguments (see `call`): the form's words and figures, the view is word 8.
pub(crate) fn ring_of(input: &Value) -> Result<Ring, String> {
    Ok(match word(input, 0) {
        "circlip" => Ring::Circlip(Circlip {
            internal: num(input, 1)? != 0.0,
            free: num(input, 2)?,
            thickness: num(input, 3)?,
            widest: num(input, 4)?,
            narrowest: num(input, 5)?,
            lug: num(input, 6)?,
            hole: num(input, 7)?,
        }),
        "e" => Ring::E(ERing {
            reinforced: num(input, 1)? != 0.0,
            inside: num(input, 2)?,
            outside: num(input, 3)?,
            thickness: num(input, 4)?,
            band: num(input, 5)?,
            opening: num(input, 6)?,
        }),
        _ => Ring::C(CRing {
            inside: num(input, 2)?,
            outside: num(input, 3)?,
            thickness: num(input, 4)?,
        }),
    })
}

/// ringProblem's code, the same checks in the same order (0 when the ring can be drawn): 1 its lugs must stand out of its
/// band, 2 its lug holes must fit in its lugs, 3 its lugs must fit inside it, 4 its outside must be wider than its inside,
/// 5 its arms don't fit outside its prongs.
pub(crate) fn ring_problem_code(r: &Ring) -> u32 {
    match r {
        Ring::Circlip(c) => {
            if !(c.lug > c.widest * 0.5 && c.widest >= c.narrowest) {
                return 1;
            }
            if !(c.hole < c.lug) {
                return 2;
            }
            if c.internal && !(c.lug < c.free / 2.0) {
                return 3;
            }
            0
        }
        Ring::E(e) => {
            if !(e.outside > e.inside) {
                return 4;
            }
            let (x, _, flare) = e_arms(e);
            if !(x + flare + e.band * 1.2 < e.outside / 2.0) {
                return 5;
            }
            0
        }
        Ring::C(c) => {
            if !(c.outside > c.inside) {
                return 4;
            }
            0
        }
    }
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => {
            let ring = ring_of(input)?;
            let d = retaining_ring(&ring, word(input, 8));
            Ok(drawing_value(&d))
        }
        _ => Err(format!("no ringShapes operation {own}")),
    }
}
