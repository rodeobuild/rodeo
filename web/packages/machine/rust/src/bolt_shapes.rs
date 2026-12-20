//! boltShapes.ts in Rust, step for step: the same float operations in the same order as the TypeScript bodies (the
//! `*Ts` functions there, which run without machine.wasm). Module 13: bolt drawings, op / 100 = 13 (lib.rs).
//!
//! Each shank is drawn by the Rust shaft (shaft_shapes::shank_runs, the same numbers as shaftDrawing) and placed the way
//! boltShapes' hanging and rising place it. Each drawing crosses back as runs of points (outlines, lines, hidden),
//! the circles flat as (x, y, radius), and the locus as [x, y]. Anything the TypeScript would throw on, and any number
//! that is not finite, is handed to the TypeScript (to_typescript), and so is a thread whose pitch the shaft's detailed
//! and schematic displays would loop on (a pitch of zero or less).
//!
//! Operations (op % 100, module 13): 1 eyeBolt (1301), 2 swingBolt (1302), 3 swingEyeBolt (1303), 4 tBolt (1304), 5 uBolt (1305).

use std::f64::consts::PI;

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

use crate::machine_shapes::{num, opt_num, runs, P};
use crate::nut_shapes::{self, hex_top};
use crate::rivet_shapes::arc;
use crate::shaft_shapes::{bolt_shaft_runs, end_chamfer, shank_runs, BoltSeg};

/// boltShapes.ts's ARC_STEPS and CLIP_STEPS.
const ARC_STEPS: usize = 24;
const CLIP_STEPS: usize = 24;

fn p(x: f64, y: f64) -> P {
    P { x, y }
}

/// A drawing's runs: outlines, lines and hidden lines, and the circles as (centre, radius).
#[derive(Default)]
struct D {
    outlines: Vec<Vec<P>>,
    lines: Vec<Vec<P>>,
    circles: Vec<(P, f64)>,
    hidden: Vec<Vec<P>>,
}

/// A threaded shank: its thread's outside diameter and pitch, its length, its threaded length, and its shaft display
/// (0 asme, 1 iso, 2 schematic, 3 detailed).
#[derive(Clone, Copy)]
struct Shank {
    outside: f64,
    pitch: f64,
    length: f64,
    thread_length: f64,
    display: u8,
}

/// A code argument: a whole number from 0 to `n - 1`, or a hand-off.
fn code(input: &Value, i: usize, n: f64) -> Result<u8, String> {
    let x = num(input, i)?;
    if x.fract() == 0.0 && x >= 0.0 && x < n {
        Ok(x as u8)
    } else {
        Err(to_typescript("a code that is not one of the options"))
    }
}

/// The shank at argument `i`: outside, pitch, length, thread length, display. A display that loops on a pitch of zero
/// or less (detailed, schematic) is handed to the TypeScript, which loops the same way.
fn shank_at(input: &Value, i: usize) -> Result<Shank, String> {
    let s = Shank { outside: num(input, i)?, pitch: num(input, i + 1)?, length: num(input, i + 2)?, thread_length: num(input, i + 3)?, display: code(input, i + 4, 4.0)? };
    if s.display >= 2 && !(s.pitch > 0.0) {
        return Err(to_typescript("a thread pitch of zero or less loops the shaft's detailed display"));
    }
    Ok(s)
}

/// boltShapes' hanging(top): a shank hanging from y = top, its edge starting at the top on the right.
fn hanging(top: f64, q: P) -> P {
    p(q.y, top - q.x)
}

/// The shank as boltShapes' shank gives it, placed by `place`: its edge (the first outline), lines and hidden lines.
fn shank_placed(sh: &Shank, place: &dyn Fn(P) -> P) -> Result<(Vec<P>, Vec<Vec<P>>, Vec<Vec<P>>), String> {
    let (outlines, lines, hidden) = shank_runs(sh.length - sh.thread_length, sh.outside, sh.pitch, sh.thread_length, sh.display)?;
    let edge = outlines[0].iter().map(|q| place(*q)).collect();
    let lines = lines.iter().map(|l| l.iter().map(|q| place(*q)).collect()).collect();
    let hidden = hidden.iter().map(|l| l.iter().map(|q| place(*q)).collect()).collect();
    Ok((edge, lines, hidden))
}

/// boltShapes' inCircle(c, r): inside the circle, with the 1e-6 slack.
pub(crate) fn in_circle(c: P, r: f64) -> impl Fn(P) -> bool {
    move |q| js::hypot(&[q.x - c.x, q.y - c.y]) < r + 1e-6
}

/// The runs of `line` that `covered` doesn't hide, cut where it crosses the hiding region's edge (boltShapes' outside).
pub(crate) fn outside(line: &[P], covered: &dyn Fn(P) -> bool) -> Vec<Vec<P>> {
    let mut out: Vec<Vec<P>> = Vec::new();
    let mut run: Vec<P> = Vec::new();
    let mut prev = line[0];
    let mut hidden = covered(prev);
    if !hidden {
        run.push(prev);
    }
    for i in 1..line.len() {
        for k in 1..=CLIP_STEPS {
            let q = lerp(line[i - 1], line[i], k as f64 / CLIP_STEPS as f64);
            let now = covered(q);
            if now != hidden {
                let (mut lo, mut hi) = (prev, q);
                for _ in 0..40 {
                    let m = lerp(lo, hi, 0.5);
                    if covered(m) == hidden {
                        lo = m;
                    } else {
                        hi = m;
                    }
                }
                let cut = lerp(lo, hi, 0.5);
                if hidden {
                    run = vec![cut];
                } else {
                    run.push(cut);
                    if run.len() > 1 {
                        out.push(std::mem::take(&mut run));
                    } else {
                        run.clear();
                    }
                }
            }
            if !now && k == CLIP_STEPS {
                run.push(q);
            }
            prev = q;
            hidden = now;
        }
    }
    if run.len() > 1 {
        out.push(run);
    }
    out
}

fn lerp(a: P, b: P, t: f64) -> P {
    p(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t)
}

/// `outline` closed, or the runs of it `covered` leaves showing (boltShapes' visible).
fn visible(d: &mut D, outline: &[P], covered: Option<&dyn Fn(P) -> bool>) {
    let runs = covered.map(|c| {
        let mut closed = outline.to_vec();
        closed.push(outline[0]);
        outside(&closed, c)
    });
    match runs {
        Some(rs) if !(rs.len() == 1 && rs[0].len() == outline.len() + 1) => d.lines.extend(rs),
        _ => d.outlines.push(outline.to_vec()),
    }
}

/// A stadium round `c`, reaching `half` each way along x and `r` each way across, its ends round (boltShapes' stadium).
fn stadium(c: P, half: f64, r: f64) -> Vec<P> {
    let k = js::max(0.0, half - r);
    let mut out = arc(p(c.x + k, c.y), r, -PI / 2.0, PI / 2.0, ARC_STEPS / 2);
    out.extend(arc(p(c.x - k, c.y), r, PI / 2.0, 1.5 * PI, ARC_STEPS / 2));
    out
}

/// A circle `big_r` round `c` from where x = -w meets it below, over the top, to where x = w does (boltShapes' overTop).
fn over_top(c: P, big_r: f64, w: f64) -> Vec<P> {
    let a = js::asin(js::min(1.0, w / big_r));
    arc(c, big_r, -PI / 2.0 - a, -PI / 2.0 + a - 2.0 * PI, ARC_STEPS * 2)
}

/// A vertical line at x from y0 to y1, and a horizontal one at y from x0 to x1.
fn vertical(x: f64, y0: f64, y1: f64) -> Vec<P> {
    vec![p(x, y0), p(x, y1)]
}

fn horizontal(y: f64, x0: f64, x1: f64) -> Vec<P> {
    vec![p(x0, y), p(x1, y)]
}

/// The threaded end seen end on, at `at`: its crest and the chamfer's inner edge (boltShapes' threadEnd).
fn thread_end(d: &mut D, outside_d: f64, pitch: f64, at: P) {
    d.circles.push((at, outside_d / 2.0));
    d.circles.push((at, outside_d / 2.0 - end_chamfer(outside_d, pitch)));
}

/// A bent eye's rod along its middle: an S-bend from the shank's top up and left to the loop's side, then round over the
/// top, ending short of the shank (boltShapes' bentPath).
fn bent_path(c: P, rc: f64) -> Vec<P> {
    let (p0, p1, p2, p3) = (p(0.0, 0.0), p(0.0, c.y / 2.0), p(-rc, c.y / 2.0), p(-rc, c.y));
    let mut s: Vec<P> = Vec::with_capacity(ARC_STEPS + 1);
    for i in 0..=ARC_STEPS {
        let t = i as f64 / ARC_STEPS as f64;
        let u = 1.0 - t;
        s.push(p(
            js::pow(u, 3.0) * p0.x + 3.0 * u * u * t * p1.x + 3.0 * u * t * t * p2.x + js::pow(t, 3.0) * p3.x,
            js::pow(u, 3.0) * p0.y + 3.0 * u * u * t * p1.y + 3.0 * u * t * t * p2.y + js::pow(t, 3.0) * p3.y,
        ));
    }
    s.extend(arc(c, rc, PI, (-7.0 * PI) / 18.0, ARC_STEPS * 2).into_iter().skip(1));
    s
}

/// `path` offset `r` to its left (or right, with r < 0) (boltShapes' offset).
fn offset(path: &[P], r: f64) -> Vec<P> {
    let last = path.len() - 1;
    path.iter()
        .enumerate()
        .map(|(i, q)| {
            let a = path[i.saturating_sub(1)];
            let b = path[(i + 1).min(last)];
            let len = js::hypot(&[b.x - a.x, b.y - a.y]);
            p(q.x - ((b.y - a.y) / len) * r, q.y + ((b.x - a.x) / len) * r)
        })
        .collect()
}

/// The drawing as the module answers it: the outlines, lines and hidden lines as runs, the circles flat, the locus flat.
fn drawing_value(d: &D, locus: P) -> Value {
    let (outlines, outline_lens) = runs(&d.outlines);
    let (lines, line_lens) = runs(&d.lines);
    let (hidden, hidden_lens) = runs(&d.hidden);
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
            .set("circles", Value::F64s(circles))
            .set("hidden", Value::F64s(hidden))
            .set("hiddenLens", Value::Nums(hidden_lens))
            .set("locus", Value::F64s(vec![locus.x, locus.y])),
    )
}

/// An eye bolt: kind 0 plain, 1 shoulder, 2 bent. View 0 front, 1 side, 2 top, 3 bottom (boltShapes' eyeBolt).
struct Eye {
    kind: u8,
    shank: Shank,
    inside: f64,
    section: f64,
    shoulder: f64,
    shoulder_height: f64,
}

fn eye_bolt(e: &Eye, view: u8, beyond: Option<f64>) -> Result<(D, P), String> {
    let mut d = D::default();
    let t_outside = e.shank.outside;
    let r = t_outside / 2.0;
    let bent = e.kind == 2;
    let shoulder = e.kind == 1;
    let section = if bent { t_outside } else { e.section };
    let half = section / 2.0;
    let ri = e.inside / 2.0;
    let ro = ri + section;
    let k = e.shoulder / 2.0;
    let l = e.shoulder_height;
    let chamfer = js::min(l / 3.0, (k - r) / 2.0);
    // the eye's centre: on the bearing face, a shoulder, or a bent eye's S-bend rising three rod radii past the loop's inside
    let cy = if bent { ri + 3.0 * r } else { (if shoulder { l } else { 0.0 }) + ro };
    let c = p(0.0, cy);
    let top = cy + ro;
    let o = p(0.0, 0.0);
    if view == 2 || view == 3 {
        let eye = stadium(o, ro, half);
        if view == 2 {
            d.outlines.push(eye);
            if shoulder {
                let a = js::asin(js::min(1.0, half / k));
                d.lines.push(arc(o, k, a, PI - a, ARC_STEPS));
                d.lines.push(arc(o, k, PI + a, 2.0 * PI - a, ARC_STEPS));
            }
        } else {
            let covered = in_circle(o, if shoulder { k } else { r });
            visible(&mut d, &eye, Some(&covered));
            if shoulder {
                d.circles.push((o, k));
            }
            thread_end(&mut d, t_outside, e.shank.pitch, o);
        }
        if let Some(b) = beyond {
            let h = js::max(js::max(half, r), if shoulder { k } else { 0.0 }) + b;
            d.lines.push(horizontal(0.0, -ro - b, ro + b));
            d.lines.push(vertical(0.0, -h, h));
        }
        return Ok((d, o));
    }
    let (edge, lines, hidden) = shank_placed(&e.shank, &|q| hanging(0.0, q))?;
    d.lines.extend(lines);
    d.hidden.extend(hidden);
    let len = e.shank.length;
    let shoulder_left = [p(-k, 0.0), p(-k, l - chamfer), p(-k + chamfer, l)];
    let shoulder_right = [p(k - chamfer, l), p(k, l - chamfer), p(k, 0.0)];
    if shoulder {
        d.lines.push(horizontal(l - chamfer, -k, k));
    }
    if view == 0 {
        if bent {
            let path = bent_path(c, ri + r);
            let mut back = offset(&path, -r);
            back.reverse();
            back.pop();
            let mut outline = edge;
            outline.extend(offset(&path, r));
            outline.extend(back);
            d.outlines.push(outline);
        } else {
            let eye = over_top(c, ro, r);
            let mut outline = edge;
            if shoulder {
                outline.extend(shoulder_left);
                outline.push(p(-r, l));
                outline.extend(eye);
                outline.push(p(r, l));
                outline.extend(shoulder_right);
            } else {
                outline.extend(eye);
            }
            d.outlines.push(outline);
        }
        if !bent {
            d.circles.push((c, ri));
        }
        if let Some(b) = beyond {
            d.lines.push(vertical(0.0, top + b, -len - b));
            d.lines.push(horizontal(cy, -ro - b, ro + b));
        }
        return Ok((d, c));
    }
    // the side: the eye edge on, round at the top, its bottom's curve where it meets the stem or shoulder
    let cap = arc(p(0.0, top - half), half, PI, 0.0, ARC_STEPS);
    if bent {
        let mut outline = edge;
        outline.push(p(-r, top - r));
        outline.extend_from_slice(&cap[1..cap.len() - 1]);
        outline.push(p(r, top - r));
        d.outlines.push(outline);
    } else {
        let low = if shoulder { l } else { cy - ro + half };
        let stem = if shoulder { shoulder_left.to_vec() } else { vec![p(-r, low)] };
        let back = if shoulder { shoulder_right.to_vec() } else { vec![p(r, low)] };
        let mut outline = edge;
        outline.extend(stem);
        outline.push(p(-half, low));
        outline.extend(cap);
        outline.push(p(half, low));
        outline.extend(back);
        d.outlines.push(outline);
        d.lines.push(arc(p(0.0, cy - ro + half), half, PI, 2.0 * PI, ARC_STEPS));
    }
    if let Some(b) = beyond {
        d.lines.push(vertical(0.0, top + b, -len - b));
        d.lines.push(horizontal(cy, -half - b, half + b));
    }
    Ok((d, c))
}

/// The rectangle x0..x1, y0..y1 as its four corners (boltShapes' box).
fn boxed(x0: f64, y0: f64, x1: f64, y1: f64) -> Vec<P> {
    vec![p(x0, y0), p(x1, y0), p(x1, y1), p(x0, y1)]
}

/// The points of `v` without its first and last (JS slice(1, -1)).
fn inner_of(v: &[P]) -> &[P] {
    &v[1..v.len() - 1]
}

/// boltShapes' endView: the head seen from the top (`top_view`) or the bottom, with the threaded end's circles from the
/// bottom, and the centre lines when `beyond` is given.
fn end_view(d: &mut D, top_view: bool, head: &[P], shank: &Shank, half: P, beyond: Option<f64>) {
    let r = shank.outside / 2.0;
    if top_view {
        d.outlines.push(head.to_vec());
    } else {
        let covered = in_circle(p(0.0, 0.0), r);
        visible(d, head, Some(&covered));
        thread_end(d, shank.outside, shank.pitch, p(0.0, 0.0));
    }
    if let Some(b) = beyond {
        let h = js::max(half.y, r);
        d.lines.push(horizontal(0.0, -half.x - b, half.x + b));
        d.lines.push(vertical(0.0, -h - b, h + b));
    }
}

/// A swing bolt: a flat head `width` across and `thickness` thick, round over its pin hole `shoulder` above the face.
struct SwingBolt {
    shank: Shank,
    width: f64,
    shoulder: f64,
    thickness: f64,
}

/// A swing bolt from the front (through its pin hole), side, top or bottom (boltShapes' swingBolt).
fn swing_bolt(s: &SwingBolt, view: u8, beyond: Option<f64>) -> Result<(D, P), String> {
    let mut d = D::default();
    let w = s.width / 2.0;
    let t = s.thickness / 2.0;
    let hole = p(0.0, s.shoulder);
    if view >= 2 {
        end_view(&mut d, view == 2, &boxed(-w, -t, w, t), &s.shank, p(w, t), beyond);
        return Ok((d, p(0.0, 0.0)));
    }
    let (edge, lines, hidden) = shank_placed(&s.shank, &|q| hanging(0.0, q))?;
    d.lines.extend(lines);
    d.hidden.extend(hidden);
    let top = s.shoulder + w;
    let mut outline = edge;
    if view == 0 {
        outline.push(p(-w, 0.0));
        outline.extend(arc(hole, w, PI, 0.0, ARC_STEPS * 2));
        outline.push(p(w, 0.0));
        d.circles.push((hole, w / 2.0));
    } else {
        outline.extend([p(-t, 0.0), p(-t, top), p(t, top), p(t, 0.0)]);
    }
    d.outlines.push(outline);
    if let Some(b) = beyond {
        let h = (if view == 0 { w } else { t }) + b;
        d.lines.push(vertical(0.0, top + b, -s.shank.length - b));
        d.lines.push(horizontal(s.shoulder, -h, h));
    }
    Ok((d, hole))
}

/// A swing eye bolt: a flat round eye `outside` across and `thickness` thick, its hole `inside`, on the shank.
struct SwingEye {
    shank: Shank,
    inside: f64,
    outside: f64,
    thickness: f64,
}

/// A swing eye bolt from the front (through its eye), side, top or bottom (boltShapes' swingEyeBolt).
fn swing_eye(s: &SwingEye, view: u8, beyond: Option<f64>) -> Result<(D, P), String> {
    let mut d = D::default();
    let r = s.shank.outside / 2.0;
    let ro = s.outside / 2.0;
    let t = s.thickness / 2.0;
    let c = p(0.0, ro);
    if view >= 2 {
        end_view(&mut d, view == 2, &boxed(-ro, -t, ro, t), &s.shank, p(ro, t), beyond);
        return Ok((d, p(0.0, 0.0)));
    }
    let (edge, lines, hidden) = shank_placed(&s.shank, &|q| hanging(0.0, q))?;
    d.lines.extend(lines);
    d.hidden.extend(hidden);
    if view == 0 {
        let mut outline = edge;
        outline.extend(over_top(c, ro, r));
        d.outlines.push(outline);
        d.circles.push((c, s.inside / 2.0));
    } else {
        // edge on, its top corners rounded; the curve where the stem runs into the eye's rim
        let k = js::min(t, ro) / 2.0;
        let mut outline = edge;
        outline.push(p(-t, 0.0));
        outline.extend(arc(p(-t + k, 2.0 * ro - k), k, PI, PI / 2.0, 6));
        outline.extend(arc(p(t - k, 2.0 * ro - k), k, PI / 2.0, 0.0, 6));
        outline.push(p(t, 0.0));
        d.outlines.push(outline);
        let w = js::min(r, t);
        let rim: Vec<P> = (0..=ARC_STEPS)
            .map(|i| {
                let z = -w + (2.0 * w * i as f64) / ARC_STEPS as f64;
                p(z, ro - (ro * ro - r * r + z * z).sqrt())
            })
            .collect();
        d.lines.push(rim);
    }
    if let Some(b) = beyond {
        let h = (if view == 0 { ro } else { t }) + b;
        d.lines.push(vertical(0.0, 2.0 * ro + b, -s.shank.length - b));
        d.lines.push(horizontal(ro, -h, h));
    }
    Ok((d, c))
}

/// A T-bolt: a square head `head` across and `thickness` high.
struct TBolt {
    shank: Shank,
    head: f64,
    thickness: f64,
}

/// A T-bolt from the front (or side, the same), top or bottom (boltShapes' tBolt).
fn t_bolt(b: &TBolt, view: u8, beyond: Option<f64>) -> Result<(D, P), String> {
    let mut d = D::default();
    let h = b.head / 2.0;
    if view >= 2 {
        end_view(&mut d, view == 2, &boxed(-h, -h, h, h), &b.shank, p(h, h), beyond);
    } else {
        let (edge, lines, hidden) = shank_placed(&b.shank, &|q| hanging(0.0, q))?;
        d.lines.extend(lines);
        d.hidden.extend(hidden);
        let mut outline = edge;
        outline.extend([p(-h, 0.0), p(-h, b.thickness), p(h, b.thickness), p(h, 0.0)]);
        d.outlines.push(outline);
        if let Some(bb) = beyond {
            d.lines.push(vertical(0.0, b.thickness + bb, -b.shank.length - bb));
        }
    }
    Ok((d, p(0.0, 0.0)))
}

/// A U-bolt: two legs `inside` apart, `u.length` from the inside of the bend to their ends, the threaded part `u`'s.
/// Each leg is `length - inside / 2` below the bend's centre (boltShapes' uLeg).
fn u_bolt(u: &Shank, inside: f64, view: u8, beyond: Option<f64>) -> Result<(D, P), String> {
    let mut d = D::default();
    let o = p(0.0, 0.0);
    let r = u.outside / 2.0;
    let c = inside / 2.0 + r;
    let leg = Shank { length: u.length - inside / 2.0, ..*u };
    if view >= 2 {
        let bend = stadium(o, c + r, r);
        if view == 2 {
            d.outlines.push(bend);
        } else {
            let left = in_circle(p(-c, 0.0), r);
            let right = in_circle(p(c, 0.0), r);
            let either = |q: P| left(q) || right(q);
            visible(&mut d, &bend, Some(&either));
            thread_end(&mut d, u.outside, u.pitch, p(-c, 0.0));
            thread_end(&mut d, u.outside, u.pitch, p(c, 0.0));
        }
        if let Some(b) = beyond {
            d.lines.push(horizontal(0.0, -c - r - b, c + r + b));
            d.lines.push(vertical(-c, -r - b, r + b));
            d.lines.push(vertical(c, -r - b, r + b));
        }
        return Ok((d, o));
    }
    if view == 0 {
        let (xl, xr) = (-c, c);
        let (le, ll, lh) = shank_placed(&leg, &|q| p(xl + q.y, -q.x))?;
        let (re, rl, rh) = shank_placed(&leg, &|q| p(xr + q.y, -q.x))?;
        d.lines.extend(ll);
        d.hidden.extend(lh);
        d.lines.extend(rl);
        d.hidden.extend(rh);
        let mut outline = le;
        outline.extend_from_slice(inner_of(&arc(o, c + r, PI, 0.0, ARC_STEPS * 2)));
        outline.extend(re);
        outline.extend_from_slice(inner_of(&arc(o, c - r, 0.0, PI, ARC_STEPS * 2)));
        d.outlines.push(outline);
        if let Some(b) = beyond {
            d.lines.push(vertical(-c, -leg.length - b, 0.0));
            d.lines.push(arc(o, c, PI, 0.0, ARC_STEPS * 2));
            d.lines.push(vertical(c, 0.0, -leg.length - b));
        }
        return Ok((d, o));
    }
    // the side: one leg, its length reaching down past the bend's centre
    let long = Shank { length: leg.length + c, ..leg };
    let (edge, lines, hidden) = shank_placed(&long, &|q| hanging(c, q))?;
    d.lines.extend(lines);
    d.hidden.extend(hidden);
    let mut outline = edge;
    outline.extend_from_slice(inner_of(&arc(p(0.0, c), r, PI, 0.0, ARC_STEPS)));
    d.outlines.push(outline);
    if let Some(b) = beyond {
        d.lines.push(vertical(0.0, c + r + b, -leg.length - b));
    }
    Ok((d, o))
}

/// The points of `v` from index `head` on, without its last `tail` (JS slice(head, -tail)).
fn cut(v: Vec<P>, head: usize, tail: usize) -> Vec<P> {
    v[head..v.len() - tail].to_vec()
}

/// JS `a || b` for a number: `b` when `a` is zero or NaN.
fn js_or(a: f64, b: f64) -> f64 {
    if a != 0.0 && !a.is_nan() {
        a
    } else {
        b
    }
}

/// boltShapes' inBox: strictly inside x0..x1, y0..y1.
pub(crate) fn in_box(b: &(f64, f64, f64, f64), q: P) -> bool {
    q.x > b.0 && q.x < b.2 && q.y > b.1 && q.y < b.3
}

/// boltShapes' inPolygon: the even-odd rule over the polygon's edges.
pub(crate) fn in_polygon(pts: &[P], q: P) -> bool {
    let mut inside = false;
    let mut j = pts.len().wrapping_sub(1);
    for i in 0..pts.len() {
        let (a, b) = (pts[i], pts[j]);
        if (a.y > q.y) != (b.y > q.y) && q.x < ((b.x - a.x) * (q.y - a.y)) / (b.y - a.y) + a.x {
            inside = !inside;
        }
        j = i;
    }
    inside
}

/// What a nut or washer hides from above or below: a circle, or a polygon.
enum Cover {
    Circle(P, f64),
    Poly(Vec<P>),
}

impl Cover {
    fn covers(&self, q: P) -> bool {
        match self {
            Cover::Circle(c, r) => js::hypot(&[q.x - c.x, q.y - c.y]) < r + 1e-6,
            Cover::Poly(pts) => in_polygon(pts, q),
        }
    }
}

/// visibleCircle: the circle, or the arcs of it `covered` leaves showing.
fn visible_circle(d: &mut D, center: P, radius: f64, covered: &dyn Fn(P) -> bool) {
    let ring = arc(center, radius, 0.0, 2.0 * PI, ARC_STEPS * 4);
    let runs = outside(&ring, covered);
    if runs.len() == 1 && runs[0].len() == ring.len() {
        d.circles.push((center, radius));
    } else {
        d.lines.extend(runs);
    }
}

/// A J-bolt's nut or washer: kind 0 washer, 1 hex nut, 2 square nut; its bottom, height and across.
#[derive(Clone, Copy)]
struct Part {
    kind: u8,
    bottom: f64,
    height: f64,
    across: f64,
}

/// The washer, lock washer and nut from the bearing face up (boltShapes' jStack). Nut 0 none, 1 hex, 2 square; washer
/// 0 none, 1 narrow, 2 regular, 3 wide.
fn j_stack(dia: f64, bearing: f64, nut: u8, lock: bool, washer: u8) -> Vec<Part> {
    let mut parts = Vec::with_capacity(3);
    let mut y = -bearing;
    if washer != 0 {
        let across = [0.0, 2.0, 2.5, 3.0][washer as usize] * dia;
        parts.push(Part { kind: 0, bottom: y, height: 0.2 * dia, across });
        y += 0.2 * dia;
    }
    if lock {
        parts.push(Part { kind: 0, bottom: y, height: 0.25 * dia, across: 1.75 * dia });
        y += 0.25 * dia;
    }
    if nut != 0 {
        let flats = if nut == 1 { 1.5 } else { 1.625 };
        parts.push(Part { kind: nut, bottom: y, height: 0.875 * dia, across: flats * dia });
    }
    parts
}

/// A J-bolt: the shank's length from the threaded end to the bottom of the bend, the bend's inside radius, the anchor,
/// which side the bend faces, the nut and washers and where they sit (boltShapes' JBolt).
struct JBolt {
    shank: Shank,
    bend: f64,
    anchor: f64,
    right: bool,
    nut: u8,
    lock: bool,
    washer: u8,
    bearing: f64,
}

/// A J-bolt from the front (the anchor across), side (the anchor end on), top or bottom (boltShapes' jBolt).
fn j_bolt(j: &JBolt, view: u8, beyond: Option<f64>) -> Result<(D, P), String> {
    let mut d = D::default();
    let r = j.shank.outside / 2.0;
    let rc = j.bend + r;
    let xe = r - j.anchor;
    let o = p(0.0, 0.0);
    let parts = j_stack(j.shank.outside, j.bearing, j.nut, j.lock, j.washer);
    let len = j.shank.length;
    let straight_len = len - j.shank.outside - j.bend;
    if view <= 1 {
        let yc = -len + r + if view == 0 { rc } else { 0.0 };
        let sh = if view == 0 { Shank { length: straight_len, ..j.shank } } else { Shank { length: len - r, ..j.shank } };
        let (edge, lines, hidden) = shank_placed(&sh, &|q| p(-q.y, yc + q.x))?;
        // each nut or washer seen from the front or side, on the axis
        let mut drawn: Vec<(Vec<P>, Vec<Vec<P>>, f64)> = Vec::with_capacity(parts.len());
        for q in &parts {
            if q.kind != 1 {
                let half = q.across / 2.0;
                drawn.push((boxed(-half, q.bottom, half, q.bottom + q.height), Vec::new(), half));
            } else {
                let (outline, hlines, half) = nut_shapes::hex_side(q.across, q.height, view == 0);
                let shift = |v: &[P]| -> Vec<P> { v.iter().map(|z| p(z.x, z.y + q.bottom)).collect() };
                drawn.push((shift(&outline), hlines.iter().map(|l| shift(l)).collect(), half));
            }
        }
        let boxes: Vec<(f64, f64, f64, f64)> = parts.iter().zip(&drawn).map(|(q, dr)| (-dr.2, q.bottom, dr.2, q.bottom + q.height)).collect();
        let covered = |q: P| boxes.iter().any(|b| in_box(b, q));
        let covered: Option<&dyn Fn(P) -> bool> = if parts.is_empty() { None } else { Some(&covered) };
        let bc = p(-rc, yc);
        let outline: Vec<P> = if view == 0 {
            let mut v = edge;
            v.extend(cut(arc(bc, rc + r, 0.0, -PI / 2.0, ARC_STEPS), 1, 0));
            v.push(p(xe, -len));
            v.push(p(xe, -len + 2.0 * r));
            v.extend(cut(arc(bc, rc - r, -PI / 2.0, 0.0, ARC_STEPS), 0, 1));
            v
        } else {
            let mut v = edge;
            v.extend(cut(arc(p(0.0, yc), r, 0.0, -PI, ARC_STEPS), 1, 1));
            v
        };
        visible(&mut d, &outline, covered);
        for l in lines {
            match covered {
                Some(c) => d.lines.extend(outside(&l, c)),
                None => d.lines.push(l),
            }
        }
        for l in hidden {
            match covered {
                Some(c) => d.hidden.extend(outside(&l, c)),
                None => d.hidden.push(l),
            }
        }
        for (outline, hlines, _) in drawn {
            d.outlines.push(outline);
            d.lines.extend(hlines);
        }
        if let Some(b) = beyond {
            if view == 0 {
                d.lines.push(vertical(0.0, b, yc));
                d.lines.push(arc(bc, rc, 0.0, -PI / 2.0, ARC_STEPS));
                d.lines.push(horizontal(-len + r, -rc, xe - b));
            } else {
                d.lines.push(vertical(0.0, b, -len - b));
                d.lines.push(horizontal(yc, -r - b, r + b));
            }
        }
    } else {
        // the ends of the nut and washers, nearest the viewer first: from the top the bolt's end, then the nut, the washers
        // and the anchor; from below the anchor and up
        let mut ends: Vec<(Option<Vec<P>>, f64, Cover)> = Vec::with_capacity(parts.len());
        for q in &parts {
            if q.kind == 0 {
                let half = q.across / 2.0;
                ends.push((None, half, Cover::Circle(o, half)));
            } else {
                let outline = if q.kind == 1 { hex_top(q.across) } else { let h = q.across / 2.0; boxed(-h, -h, h, h) };
                let cover = Cover::Poly(outline.clone());
                ends.push((Some(outline), 0.0, cover));
            }
        }
        let mut reach = r;
        for (i, q) in parts.iter().enumerate() {
            let fallback = if q.kind == 1 { q.across / 3.0f64.sqrt() } else { (q.across / 2.0) * std::f64::consts::SQRT_2 };
            reach = js::max(reach, js_or(ends[i].1, fallback));
        }
        let mut order: Vec<usize> = (0..ends.len()).collect();
        if view == 2 {
            order.reverse();
        }
        let mut shapes: Vec<Cover> = Vec::new();
        if view == 2 {
            thread_end(&mut d, j.shank.outside, j.shank.pitch, o);
            shapes.push(Cover::Circle(o, r));
        } else {
            let mut bar = vec![p(xe, -r), p(0.0, -r)];
            bar.extend(cut(arc(o, r, -PI / 2.0, PI / 2.0, ARC_STEPS / 2), 1, 1));
            bar.push(p(0.0, r));
            bar.push(p(xe, r));
            d.outlines.push(bar.clone());
            shapes.push(Cover::Poly(bar));
        }
        for i in order {
            {
                let covered = |q: P| shapes.iter().any(|c| c.covers(q));
                match &ends[i].0 {
                    Some(outline) => visible(&mut d, outline, Some(&covered)),
                    None => visible_circle(&mut d, o, ends[i].1, &covered),
                }
            }
            shapes.push(std::mem::replace(&mut ends[i].2, Cover::Circle(o, 0.0)));
        }
        if view == 2 {
            let loop_pts = [p(0.0, r), p(xe, r), p(xe, -r), p(0.0, -r)];
            let covered = |q: P| shapes.iter().any(|c| c.covers(q));
            d.lines.extend(outside(&loop_pts, &covered));
        }
        if let Some(b) = beyond {
            d.lines.push(horizontal(0.0, xe - b, reach + b));
            d.lines.push(vertical(0.0, -reach - b, reach + b));
        }
    }
    if j.right {
        for l in d.outlines.iter_mut().chain(d.lines.iter_mut()).chain(d.hidden.iter_mut()) {
            for q in l.iter_mut() {
                q.x = -q.x;
            }
        }
        for c in d.circles.iter_mut() {
            c.0.x = -c.0.x;
        }
    }
    Ok((d, o))
}

/// boltShapes' CUP, DOG, DOG_LONG and OVAL: a cup's, dog's and oval's sizes in proportion to the thread's diameter.
const CUP: f64 = 0.54;
const DOG: f64 = 0.62;
const DOG_LONG: f64 = 0.5;
const OVAL: f64 = 0.75;

/// A point's type: 0 plain, 1 cup, 2 dog, 3 oval, 4 cone.
const PLAIN: u8 = 0;
const CUP_POINT: u8 = 1;
const DOG_POINT: u8 = 2;
const OVAL_POINT: u8 = 3;

/// pointLength with its default sizes: how far the point reaches past where the thread's full diameter ends.
/// A point's sizes from the standard's table, where it gives them (pointedShank's `size`): None where the TypeScript's is undefined.
#[derive(Clone, Copy, Default)]
pub(crate) struct PointSize {
    pub(crate) diameter: Option<f64>,
    pub(crate) length: Option<f64>,
    pub(crate) tip: Option<f64>,
    pub(crate) angle: Option<f64>,
    pub(crate) radius: Option<f64>,
}

pub(crate) fn point_length(d: f64, point: u8, size: &PointSize) -> f64 {
    match point {
        DOG_POINT => size.length.unwrap_or(DOG_LONG * d),
        4 => (d - size.tip.unwrap_or(0.0)) / 2.0 / js::tan((size.angle.unwrap_or(90.0) * PI) / 360.0),
        OVAL_POINT => {
            let r = js::max(size.radius.unwrap_or(OVAL * d), d / 2.0);
            r - (r * r - js::pow(d / 2.0, 2.0)).sqrt()
        }
        _ => 0.0,
    }
}

/// pointChamfer with its default sizes: the chamfer the thread ends in.
pub(crate) fn point_chamfer(outside: f64, pitch: f64, point: u8, size: &PointSize) -> f64 {
    let d = outside;
    match point {
        PLAIN => match size.diameter {
            None => end_chamfer(outside, pitch),
            Some(x) => (d - x) / 2.0,
        },
        CUP_POINT => (d - size.diameter.unwrap_or(CUP * d)) / 2.0,
        DOG_POINT => end_chamfer(outside, pitch),
        _ => 0.0,
    }
}

/// pointedShank with no plain part, no top and default point sizes: a screw's shank hanging from y = 0, `length` long, its
/// thread ending in `point`. The edge is the first outline; an oval's or cone's end and a cup's recess are added.
pub(crate) fn pointed_shank(outside: f64, pitch: f64, length: f64, point: u8, display: u8, plain: f64, top: f64, size: &PointSize, plain_dia: f64) -> Result<(Vec<P>, Vec<Vec<P>>, Vec<Vec<P>>), String> {
    let d = outside;
    let tip = point_length(d, point, size);
    let body = length - tip - plain;
    // a thread's chamfer stops at its root: what a flat or cup point's takes past that is a plain cone
    let chamfer = point_chamfer(outside, pitch, point, size);
    let depth = end_chamfer(outside, pitch);
    let cone = if chamfer > depth + 1e-9 { chamfer - depth } else { 0.0 };
    // a detailed or schematic thread with no pitch, or with more than 2000 turns, would step for ever: refused as the TypeScript refuses it
    if display >= 2 && !(pitch > 0.0 && (body - cone) / pitch <= 2000.0) {
        return Err(to_typescript("a detailed or schematic thread with no pitch or too many turns"));
    }
    let mut segs = Vec::new();
    if plain > 1e-9 {
        segs.push(BoltSeg::Straight { length: plain, diameter: plain_dia, chamfer: 0.0 });
    }
    segs.push(BoltSeg::Threaded { outside, pitch, length: body - cone, chamfer: js::min(chamfer, depth) });
    if cone > 0.0 {
        segs.push(BoltSeg::Tapered { length: cone, from: d - 2.0 * depth, to: d - 2.0 * chamfer });
    }
    if point == DOG_POINT {
        segs.push(BoltSeg::Straight { length: tip, diameter: size.diameter.unwrap_or(DOG * d), chamfer: 0.06 * d });
    }
    let (outlines, lines, hidden) = bolt_shaft_runs(&segs, display)?;
    let place = |q: &P| hanging(top, *q);
    let mut edge: Vec<P> = outlines[0].iter().map(place).collect();
    let mut out_lines: Vec<Vec<P>> = lines.iter().map(|l| l.iter().map(place).collect()).collect();
    let out_hidden: Vec<Vec<P>> = hidden.iter().map(|l| l.iter().map(place).collect()).collect();
    if point == OVAL_POINT || point == 4 {
        // the end across where the point starts gives way to its arc or cone
        let y = top - plain - body;
        let at = edge.iter().enumerate().position(|(k, q)| k > 0 && (q.y - y).abs() < 1e-6 && (edge[k - 1].y - y).abs() < 1e-6 && edge[k - 1].x > q.x);
        let r = js::max(size.radius.unwrap_or(OVAL * d), d / 2.0);
        let a = js::asin(d / 2.0 / r);
        let w = size.tip.unwrap_or(0.0) / 2.0;
        let cap = if point == OVAL_POINT {
            let arc_pts = arc(p(0.0, top - length + r), r, -PI / 2.0 + a, -PI / 2.0 - a, ARC_STEPS);
            arc_pts[1..arc_pts.len() - 1].to_vec()
        } else if w > 1e-9 {
            vec![p(w, top - length), p(-w, top - length)]
        } else {
            vec![p(0.0, top - length)]
        };
        if let Some(i) = at {
            edge.splice(i..i, cap);
        }
        out_lines.push(horizontal(y, -d / 2.0, d / 2.0));
    }
    let mut out_hidden = out_hidden;
    if point == CUP_POINT {
        // the cup's 118 degree recess, from three quarters of its end across
        let r = 0.75 * (d / 2.0 - point_chamfer(outside, pitch, point, size));
        out_hidden.push(vec![p(-r, top - length), p(0.0, top - length + r * js::tan((31.0 * PI) / 180.0)), p(r, top - length)]);
    }
    Ok((edge, out_lines, out_hidden))
}

/// quadratic (boltShapes' quad): ten points along a curve from control c to b, a excluded.
fn quad(a: P, c: P, b: P, steps: usize) -> Vec<P> {
    (0..steps)
        .map(|i| {
            let t = (i + 1) as f64 / steps as f64;
            let u = 1.0 - t;
            p(u * u * a.x + 2.0 * u * t * c.x + t * t * b.x, u * u * a.y + 2.0 * u * t * c.y + t * t * b.y)
        })
        .collect()
}

/// points round an ellipse ax by ay about c, from angle t0 to t1 (boltShapes' ellipse).
fn ellipse(c: P, ax: f64, ay: f64, t0: f64, t1: f64, steps: usize) -> Vec<P> {
    (0..=steps)
        .map(|i| {
            let t = t0 + ((t1 - t0) * i as f64) / steps as f64;
            p(c.x + ax * js::cos(t), c.y + ay * js::sin(t))
        })
        .collect()
}

/// An oval head (boltShapes' ovalHead): its top and the ellipse's points from the neck's foot over the top.
fn oval_head(h_across: f64, k: f64, w: f64, y0: f64) -> (Vec<P>, P) {
    let q = (1.0 - js::min(0.81, js::pow(w / h_across, 2.0))).sqrt();
    let ay = (k - y0) / (1.0 + q);
    let a = js::asin(q);
    let over = ellipse(p(0.0, k - ay), h_across, ay, -a, PI + a, ARC_STEPS * 2);
    let foot = over[0];
    (over, foot)
}

/// A thumb screw's sizes and choices, as thumbScrew reads them; the shoulder and middle are already resolved.
struct Thumb {
    ty: u8,
    outside: f64,
    pitch: f64,
    head: f64,
    height: f64,
    thickness: f64,
    middle: f64,
    shoulder: f64,
    length: f64,
    point: u8,
    display: u8,
}

/// A thumb screw from the front, side or top (boltShapes' thumbScrew). Type 0 aRegular, 1 aHeavy, 2 bRegular, 3 bHeavy.
/// View 0 front, 1 side, 2 top.
fn thumb_screw(t: &Thumb, view: u8, beyond: Option<f64>) -> Result<D, String> {
    let mut d = D::default();
    let o = p(0.0, 0.0);
    let r = t.outside / 2.0;
    let k = t.height;
    let hh = t.head / 2.0;
    let h = t.thickness / 2.0;
    let s = t.shoulder / 2.0;
    if view == 2 {
        let under = js::max(s, r);
        d.outlines.push(stadium(o, hh, h));
        if under > h {
            let a = js::asin(h / under);
            d.lines.push(arc(o, under, a, PI - a, ARC_STEPS));
            d.lines.push(arc(o, under, PI + a, 2.0 * PI - a, ARC_STEPS));
        }
        if let Some(b) = beyond {
            d.lines.push(horizontal(0.0, -hh - b, hh + b));
            let m = js::max(under, h);
            d.lines.push(vertical(0.0, -m - b, m + b));
        }
        return Ok(d);
    }
    let (edge, lines, hidden) = pointed_shank(t.outside, t.pitch, t.length, t.point, t.display, 0.0, 0.0, &PointSize::default(), t.outside)?;
    d.lines.extend(lines);
    d.hidden.extend(hidden);
    let m = t.middle / 2.0;
    // edge on, a dished head from its foot `w` across at y0 in to its mid-section and out to its rim
    let dished = |w: f64, y0: f64| -> Vec<P> { quad(p(w, y0), p(2.0 * m - (w + h) / 2.0, (y0 + k) / 2.0), p(h, k), 10) };
    // up: the head's right side from its foot; over: its top, right to left
    let mut up: Vec<P>;
    let mut over: Vec<P> = Vec::new();
    if t.ty == 0 {
        let lip = 0.03 * k;
        let waist = 0.2 * k;
        if view == 0 {
            let c = p(0.0, k - hh);
            let cut = js::min(0.3 * k, c.y - 0.3 * hh);
            let jp = p((hh * hh - js::pow(c.y - cut, 2.0)).sqrt(), cut);
            let neck = js::min(0.75 * r, 0.6 * jp.x);
            let a = js::atan2(jp.y - c.y, jp.x);
            up = vec![p(s, 0.0), p(s, lip), p(neck, waist)];
            let mut curve = quad(p(neck, waist), p(neck, jp.y), jp, 10);
            curve.pop();
            up.extend(curve);
            over = arc(c, hh, a, PI - a, ARC_STEPS * 2);
        } else {
            up = vec![p(s, 0.0), p(s, lip), p(h, waist)];
            over = arc(p(0.0, k - h), h, 0.0, PI, ARC_STEPS / 2);
        }
        lines_push_horizontal(&mut d, lip, -s, s);
    } else {
        // a heavy Type A's collar, or a Type B's neck as wide as its thread
        let foot = if t.ty == 1 { 0.2 * k } else { 0.125 * k };
        let w = if t.ty == 1 { s } else { r };
        if view == 0 {
            let across = if t.ty == 1 { js::min(1.1 * s, 0.9 * hh) } else { r };
            let (head_over, head_foot) = oval_head(hh, k, across, foot);
            let extra = head_foot.x > w + 1e-9;
            up = vec![p(w, 0.0), p(w, foot)];
            if extra {
                up.push(p(head_foot.x, foot));
            }
            let skip = if extra { 1 } else { 0 };
            over = head_over[skip..].to_vec();
        } else {
            up = vec![p(w, 0.0), p(w, foot)];
            up.extend(dished(w, foot));
        }
        lines_push_horizontal(&mut d, if t.ty == 1 { foot } else { 0.0 }, -w, w);
    }
    let mirror = |pts: &[P]| -> Vec<P> { pts.iter().map(|q| p(-q.x, q.y)).collect() };
    let mut outline = edge;
    outline.extend(mirror(&up));
    outline.extend(over.iter().rev().copied());
    outline.extend(up.iter().rev().copied());
    d.outlines.push(outline);
    if let Some(b) = beyond {
        d.lines.push(vertical(0.0, k + b, -t.length - b));
    }
    Ok(d)
}

/// A horizontal line into a drawing's lines, from x0 to x1 at y.
fn lines_push_horizontal(d: &mut D, y: f64, x0: f64, x1: f64) {
    d.lines.push(horizontal(y, x0, x1));
}

/// The operations of module 13: op % 100 (1 is eyeBolt, op 1301).
/// The drawing of a bolt operation (the operations below), with the locus; `call` answers it as flat runs.
fn drawing(own: u32, input: &Value) -> Result<(D, P), String> {
    match own {
        // eyeBolt: [type (0 plain, 1 shoulder, 2 bent), thread diameter, pitch, length, thread length, display, inside,
        // section, shoulder, shoulder height, view (0 front, 1 side, 2 top, 3 bottom), beyond or null]
        1 => {
            let shank = shank_at(input, 1)?;
            let e = Eye {
                kind: code(input, 0, 3.0)?,
                shank,
                inside: num(input, 6)?,
                section: num(input, 7)?,
                shoulder: num(input, 8)?,
                shoulder_height: num(input, 9)?,
            };
            let view = code(input, 10, 4.0)?;
            let beyond = opt_num(input, 11)?;
            let (d, locus) = eye_bolt(&e, view, beyond)?;
            Ok((d, locus))
        }
        // swingBolt: [shank (outside, pitch, length, thread length, display), width, shoulder, thickness, view, beyond]
        2 => {
            let s = SwingBolt { shank: shank_at(input, 0)?, width: num(input, 5)?, shoulder: num(input, 6)?, thickness: num(input, 7)? };
            let (d, locus) = swing_bolt(&s, code(input, 8, 4.0)?, opt_num(input, 9)?)?;
            Ok((d, locus))
        }
        // swingEyeBolt: [shank, inside, outside, thickness, view, beyond]
        3 => {
            let s = SwingEye { shank: shank_at(input, 0)?, inside: num(input, 5)?, outside: num(input, 6)?, thickness: num(input, 7)? };
            let (d, locus) = swing_eye(&s, code(input, 8, 4.0)?, opt_num(input, 9)?)?;
            Ok((d, locus))
        }
        // tBolt: [shank, head, thickness, view, beyond]
        4 => {
            let b = TBolt { shank: shank_at(input, 0)?, head: num(input, 5)?, thickness: num(input, 6)? };
            let (d, locus) = t_bolt(&b, code(input, 7, 4.0)?, opt_num(input, 8)?)?;
            Ok((d, locus))
        }
        // uBolt: [thread outside, pitch, length, thread length, display, inside, view, beyond]
        5 => {
            let u = shank_at(input, 0)?;
            let (d, locus) = u_bolt(&u, num(input, 5)?, code(input, 6, 4.0)?, opt_num(input, 7)?)?;
            Ok((d, locus))
        }
        // jBolt: [thread outside, pitch, length, thread length, display, bend, anchor, right (0 or 1), nut (0 none, 1 hex,
        // 2 square), lock washer (0 or 1), washer (0 none, 1 narrow, 2 regular, 3 wide), bearing, view, beyond]
        6 => {
            let j = JBolt {
                shank: shank_at(input, 0)?,
                bend: num(input, 5)?,
                anchor: num(input, 6)?,
                right: code(input, 7, 2.0)? == 1,
                nut: code(input, 8, 3.0)?,
                lock: code(input, 9, 2.0)? == 1,
                washer: code(input, 10, 4.0)?,
                bearing: num(input, 11)?,
            };
            let (d, locus) = j_bolt(&j, code(input, 12, 4.0)?, opt_num(input, 13)?)?;
            Ok((d, locus))
        }
        // thumbScrew: [type (0 aRegular, 1 aHeavy, 2 bRegular, 3 bHeavy), view (0 front, 1 side, 2 top), thread diameter,
        // pitch, head, height, thickness, middle, shoulder, length, point (0 plain, 1 cup, 2 dog, 3 oval, 4 cone), display,
        // beyond or null]
        7 => {
            let pitch = num(input, 3)?;
            let display = code(input, 11, 4.0)?;
            // a detailed or schematic shaft loops on a pitch of zero or less: the TypeScript loops the same way
            if display >= 2 && !(pitch > 0.0) {
                return Err(to_typescript("a thread pitch of zero or less loops the shaft's detailed display"));
            }
            let t = Thumb {
                ty: code(input, 0, 4.0)?,
                outside: num(input, 2)?,
                pitch,
                head: num(input, 4)?,
                height: num(input, 5)?,
                thickness: num(input, 6)?,
                middle: num(input, 7)?,
                shoulder: num(input, 8)?,
                length: num(input, 9)?,
                point: code(input, 10, 5.0)?,
                display,
            };
            let d = thumb_screw(&t, code(input, 1, 3.0)?, opt_num(input, 12)?)?;
            Ok((d, p(0.0, 0.0)))
        }
        _ => Err(format!("no boltShapes operation {own}")),
    }
}

/// The bolt operations as flat runs (ops 1301 to 1307).
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    drawing(own, input).map(|(d, locus)| drawing_value(&d, locus))
}

/// The drawing placed at `at` turned by `angle`, as the TypeScript's placedBolt places it: the outlines, lines, circles
/// and locus placed (the same operations in the same order as the nut steps'), the hidden lines left in the drawing's
/// own frame, for the TypeScript to dash and place.
fn placed_value(d: &D, locus: P, at: P, angle: f64) -> Value {
    let (c, s) = (js::cos(angle), js::sin(angle));
    let place = |q: &P| p(at.x + q.x * c - q.y * s, at.y + q.x * s + q.y * c);
    let placed = D {
        outlines: d.outlines.iter().map(|r| r.iter().map(place).collect()).collect(),
        lines: d.lines.iter().map(|r| r.iter().map(place).collect()).collect(),
        circles: d.circles.iter().map(|(q, r)| (place(q), *r)).collect(),
        hidden: d.hidden.clone(),
    };
    drawing_value(&placed, place(&locus))
}

/// The bolt steps (module 23, ops 2301 to 2307: each bolt operation 1301 to 1307, eyeBolt to thumbScrew, placed; op 2308 is the screw step): each
/// takes the bolt operation's own input followed by at x, at y and angle, and answers the drawing placed in one call.
/// The beyond option sits at the index each operation reads it from, so the placement follows it.
pub fn call_step(own: u32, input: &Value) -> Result<Value, String> {
    if own == 8 || own == 9 {
        // the screw and combination steps (ops 2308 and 2309) draw in screw_shapes.rs
        return crate::screw_shapes::call_step(own, input);
    }
    let beyond_at = match own {
        1 => 11,
        2 | 3 => 9,
        4 => 8,
        5 => 7,
        6 => 13,
        7 => 12,
        _ => return Err(format!("no bolt step operation {own}")),
    };
    let (d, locus) = drawing(own, input)?;
    let at = p(num(input, beyond_at + 1)?, num(input, beyond_at + 2)?);
    let angle = num(input, beyond_at + 3)?;
    Ok(placed_value(&d, locus, at, angle))
}
