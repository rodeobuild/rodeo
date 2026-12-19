//! boltShapes.ts in Rust, step for step: the same float operations in the same order as the TypeScript bodies (the
//! `*Ts` functions there, which run without machine.wasm). Module 13: bolt drawings, op / 100 = 13 (lib.rs).
//!
//! Each shank is drawn by the Rust shaft (shaft_shapes::shank_runs, the same numbers as shaftDrawing) and placed the way
//! boltShapes' hanging and rising place it. Each drawing crosses back as runs of points (outlines, lines, hidden),
//! the circles flat as (x, y, radius), and the locus as [x, y]. Anything the TypeScript would throw on, and any number
//! that is not finite, is handed to the TypeScript (to_typescript), and so is a thread whose pitch the shaft's detailed
//! and schematic displays would loop on (a pitch of zero or less).
//!
//! Operations: 1 eyeBolt (1301).

use std::f64::consts::PI;

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

use crate::machine_shapes::{num, opt_num, runs, P};
use crate::rivet_shapes::arc;
use crate::shaft_shapes::{end_chamfer, shank_runs};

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
fn in_circle(c: P, r: f64) -> impl Fn(P) -> bool {
    move |q| js::hypot(&[q.x - c.x, q.y - c.y]) < r + 1e-6
}

/// The runs of `line` that `covered` doesn't hide, cut where it crosses the hiding region's edge (boltShapes' outside).
fn outside(line: &[P], covered: &dyn Fn(P) -> bool) -> Vec<Vec<P>> {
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

/// The operations of module 13: op % 100 (1 is eyeBolt, op 1301).
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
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
            Ok(drawing_value(&d, locus))
        }
        _ => Err(format!("no boltShapes operation {own}")),
    }
}
