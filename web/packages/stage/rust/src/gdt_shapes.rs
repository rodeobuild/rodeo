//! gdtShapes.ts's featureControlFrame, step for step (the same float operations in the same order as the TypeScript
//! body): module 22, op 2201, one call for the whole frame. The TypeScript sends codes for the characteristic and the
//! material conditions, the number of characters in each text (the widths come from them, as the TypeScript measures
//! them), and the datums that have a letter. The texts' words stay in TypeScript: the module answers each text with its
//! place, height, centring and an index into the labels the TypeScript sends, in the order the TypeScript pushes them.
//!
//! Labels: 0 the tolerance, 1 the projected zone's height, 2 the condition, 3 "P", 4 "ST", then for each datum with a
//! letter its letter (5 + 2 * i) and its condition (6 + 2 * i).
//!
//! The answer is a flat list: the counts of lines, circles, filled shapes and texts; the point count of each line and
//! filled shape; the points as x, y pairs (lines, then filled); the circles as centre x, centre y, radius; and the texts
//! as x, y, height, centred (0 or 1), label. A number that is not finite is handed to the TypeScript.

use std::f64::consts::PI;

use rodeo_format::js;
use rodeo_format::Value;

use crate::detail::{num_arg, P};

const BOX: f64 = 2.0;
const PAD: f64 = 0.5;
const SPACE: f64 = 0.3;
const SYMBOL: f64 = 1.2;
const RING: f64 = 0.62;
const RING_TEXT: f64 = 0.8;
const PROFILE_STEPS: usize = 16;
/** markerShapes' CHAR_WIDTH */
const CHAR_WIDTH: f64 = 0.6;
const RING_WIDTH: f64 = 2.0 * RING;

const LABEL_TOLERANCE: usize = 0;
const LABEL_ZONE: usize = 1;
const LABEL_CONDITION: usize = 2;
const LABEL_P: usize = 3;
const LABEL_ST: usize = 4;

fn at(x: f64, y: f64) -> P {
    P { x, y }
}

/** A text: where, how high, whether it is centred (else left), and its label. */
struct Text {
    at: P,
    height: f64,
    centre: bool,
    label: usize,
}

/** A drawing being built in the frame's own terms: x along the frame, y up, its left end's middle at the origin. */
#[derive(Default)]
struct Sketch {
    lines: Vec<Vec<P>>,
    circles: Vec<(P, f64)>,
    filled: Vec<Vec<P>>,
    texts: Vec<Text>,
}

/** A text's rough width: its characters times CHAR_WIDTH, times its height. */
fn width(chars: f64, h: f64) -> f64 {
    chars * CHAR_WIDTH * h
}

/** Lines, circles and arrowheads of a characteristic's symbol (by its code), `s` across, centred on `c`. */
fn symbol(kind: u32, c: P, s: f64, out: &mut Sketch) {
    let p = |x: f64, y: f64| at(c.x + x * s, c.y + y * s);
    let half_circle = || -> Vec<P> {
        (0..=PROFILE_STEPS)
            .map(|i| {
                let t = (PI * i as f64) / PROFILE_STEPS as f64;
                p(0.45 * js::cos(t), -0.2 + 0.45 * js::sin(t))
            })
            .collect()
    };
    let arrow = |out: &mut Sketch, tail: P, tip: P| {
        let len = js::hypot(&[tip.x - tail.x, tip.y - tail.y]);
        let u = at((tip.x - tail.x) / len, (tip.y - tail.y) / len);
        let back = 0.3 * s;
        let side = 0.1 * s;
        let base = at(tip.x - u.x * back, tip.y - u.y * back);
        out.lines.push(vec![tail, base]);
        out.filled.push(vec![tip, at(base.x - u.y * side, base.y + u.x * side), at(base.x + u.y * side, base.y - u.x * side)]);
    };
    match kind {
        0 => {}
        // straightness
        1 => out.lines.push(vec![p(-0.5, 0.0), p(0.5, 0.0)]),
        // flatness
        2 => out.lines.push(vec![p(-0.5, -0.25), p(0.25, -0.25), p(0.5, 0.25), p(-0.25, 0.25), p(-0.5, -0.25)]),
        // circularity
        3 => out.circles.push((c, 0.4 * s)),
        // cylindricity
        4 => {
            out.circles.push((c, 0.3 * s));
            out.lines.push(vec![p(-0.5, -0.45), p(-0.2, 0.45)]);
            out.lines.push(vec![p(0.2, -0.45), p(0.5, 0.45)]);
        }
        // lineprofile
        5 => out.lines.push(half_circle()),
        // surfaceprofile
        6 => {
            let arc = half_circle();
            let mut closed = arc.clone();
            closed.push(arc[0]);
            out.lines.push(closed);
        }
        // angularity
        7 => out.lines.push(vec![p(0.45, 0.25), p(-0.5, -0.35), p(0.5, -0.35)]),
        // perpendicularity
        8 => {
            out.lines.push(vec![p(-0.45, -0.4), p(0.45, -0.4)]);
            out.lines.push(vec![p(0.0, -0.4), p(0.0, 0.5)]);
        }
        // parallelism
        9 => {
            out.lines.push(vec![p(-0.4, -0.45), p(-0.05, 0.45)]);
            out.lines.push(vec![p(0.05, -0.45), p(0.4, 0.45)]);
        }
        // position
        10 => {
            out.circles.push((c, 0.3 * s));
            out.lines.push(vec![p(-0.5, 0.0), p(0.5, 0.0)]);
            out.lines.push(vec![p(0.0, -0.5), p(0.0, 0.5)]);
        }
        // concentricity
        11 => {
            out.circles.push((c, 0.2 * s));
            out.circles.push((c, 0.42 * s));
        }
        // symmetry
        12 => {
            out.lines.push(vec![p(-0.5, 0.0), p(0.5, 0.0)]);
            out.lines.push(vec![p(-0.3, 0.25), p(0.3, 0.25)]);
            out.lines.push(vec![p(-0.3, -0.25), p(0.3, -0.25)]);
        }
        // circularrunout
        13 => arrow(out, p(-0.35, -0.4), p(0.4, 0.45)),
        // totalrunout
        14 => {
            out.lines.push(vec![p(-0.5, -0.45), p(0.05, -0.45)]);
            arrow(out, p(-0.5, -0.45), p(-0.05, 0.45));
            arrow(out, p(0.05, -0.45), p(0.5, 0.45));
        }
        _ => {}
    }
}

/** A circled letter (a material condition, or P) centred on `c`. */
fn ringed(label: usize, c: P, h: f64, out: &mut Sketch) {
    out.circles.push((c, RING * h));
    out.texts.push(Text { at: c, height: RING_TEXT * h, centre: true, label });
}

/** A projected tolerance zone: P in a circle, then the zone's height, from `x` along the line at height `y`; returns where it ends. */
fn projected_zone(zone_chars: f64, x: f64, y: f64, h: f64, out: &mut Sketch) -> f64 {
    ringed(LABEL_P, at(x + RING * h, y), h, out);
    let mut end = x + RING_WIDTH * h;
    if zone_chars > 0.0 {
        out.texts.push(Text { at: at(end + SPACE * h, y), height: h, centre: false, label: LABEL_ZONE });
        end += SPACE * h + width(zone_chars, h);
    }
    end
}

/** The next item's start along a line of boxes: from `pen`, which moves on past the item and a space. */
fn take(pen: &mut f64, w: f64, h: f64) -> f64 {
    let from = *pen;
    *pen += w + SPACE * h;
    from
}

/** A feature control frame's inputs, as the TypeScript sends them. */
pub struct Frame {
    characteristic: u32,
    composite: bool,
    tolerance_chars: f64,
    diameter: bool,
    condition: u32,
    statistical: bool,
    projected: bool,
    zone_chars: f64,
    projected_outside: bool,
    /** each datum with a letter: its letter's characters, and its condition's code (0 for none) */
    datums: Vec<(f64, u32)>,
}

/** featureControlFrame(f, at, angle, h): None when it would hold nothing (or h is not over 0). */
fn feature_control_frame(f: &Frame, anchor: P, angle: f64, h: f64) -> Option<Sketch> {
    if !(h > 0.0) {
        return None;
    }
    let mut out = Sketch::default();
    let box_ = BOX * h;
    let top = box_ / 2.0;
    let bottom = -box_ / 2.0;
    // where each box ends along the frame
    let mut walls: Vec<f64> = Vec::new();
    let mut x = 0.0;

    if f.characteristic != 0 {
        let low = if f.composite { bottom - box_ } else { bottom };
        symbol(f.characteristic, at(box_ / 2.0, (top + low) / 2.0), SYMBOL * h, &mut out);
        if f.composite {
            out.lines.push(vec![at(0.0, bottom), at(0.0, low), at(box_, low), at(box_, bottom)]);
        }
        x = box_;
        walls.push(x);
    }

    let inside = f.projected && !f.projected_outside;
    if f.tolerance_chars > 0.0 || f.diameter || f.condition != 0 || f.statistical || inside {
        let start = x;
        let mut pen = x + PAD * h;
        if f.diameter {
            let from = take(&mut pen, 1.1 * h, h);
            let c = at(from + 0.55 * h, 0.0);
            out.circles.push((c, 0.4 * h));
            out.lines.push(vec![at(c.x - 0.5 * h, -0.5 * h), at(c.x + 0.5 * h, 0.5 * h)]);
        }
        if f.tolerance_chars > 0.0 {
            let from = take(&mut pen, width(f.tolerance_chars, h), h);
            out.texts.push(Text { at: at(from, 0.0), height: h, centre: false, label: LABEL_TOLERANCE });
        }
        if f.condition != 0 {
            let from = take(&mut pen, RING_WIDTH * h, h);
            ringed(LABEL_CONDITION, at(from + RING * h, 0.0), h, &mut out);
        }
        if f.statistical {
            let c = at(take(&mut pen, 2.2 * h, h) + 1.1 * h, 0.0);
            let hex: Vec<P> = [(-1.1, 0.0), (-0.75, 0.65), (0.75, 0.65), (1.1, 0.0), (0.75, -0.65), (-0.75, -0.65), (-1.1, 0.0)]
                .iter()
                .map(|&(px, py)| at(c.x + px * h, c.y + py * h))
                .collect();
            out.lines.push(hex);
            out.texts.push(Text { at: c, height: RING_TEXT * h, centre: true, label: LABEL_ST });
        }
        if inside {
            pen = projected_zone(f.zone_chars, pen, 0.0, h, &mut out) + SPACE * h;
        }
        // the last item's trailing space gives way to the box's padding
        x = js::max(pen - SPACE * h + PAD * h, start + box_);
        walls.push(x);
        if f.projected && f.projected_outside {
            projected_zone(f.zone_chars, start + PAD * h, bottom - box_ / 2.0, h, &mut out);
        }
    }

    for (i, &(letter_chars, condition)) in f.datums.iter().enumerate() {
        let lettered = width(letter_chars, h);
        let content = lettered + if condition == 0 { 0.0 } else { SPACE * h + RING_WIDTH * h };
        let w = js::max(box_, content + 2.0 * PAD * h);
        let from = x + (w - content) / 2.0;
        out.texts.push(Text { at: at(from, 0.0), height: h, centre: false, label: 5 + 2 * i });
        if condition != 0 {
            ringed(6 + 2 * i, at(from + lettered + SPACE * h + RING * h, 0.0), h, &mut out);
        }
        x += w;
        walls.push(x);
    }

    if walls.is_empty() {
        return None;
    }
    out.lines.push(vec![at(0.0, bottom), at(x, bottom), at(x, top), at(0.0, top), at(0.0, bottom)]);
    for &w in &walls[..walls.len() - 1] {
        out.lines.push(vec![at(w, bottom), at(w, top)]);
    }

    // placed in the drawing: turned `angle`, its left end's middle at `anchor`
    let c = js::cos(angle);
    let s = js::sin(angle);
    let place = |p: P| at(anchor.x + p.x * c - p.y * s, anchor.y + p.x * s + p.y * c);
    Some(Sketch {
        lines: out.lines.iter().map(|l| l.iter().map(|&p| place(p)).collect()).collect(),
        circles: out.circles.iter().map(|&(center, r)| (place(center), r)).collect(),
        filled: out.filled.iter().map(|l| l.iter().map(|&p| place(p)).collect()).collect(),
        texts: out.texts.iter().map(|t| Text { at: place(t.at), height: t.height, centre: t.centre, label: t.label }).collect(),
    })
}

/** The flat answer (see the module's comment). */
fn encode(d: &Sketch) -> Vec<f64> {
    let mut out = vec![d.lines.len() as f64, d.circles.len() as f64, d.filled.len() as f64, d.texts.len() as f64];
    for l in d.lines.iter().chain(d.filled.iter()) {
        out.push(l.len() as f64);
    }
    for l in d.lines.iter().chain(d.filled.iter()) {
        for p in l {
            out.push(p.x);
            out.push(p.y);
        }
    }
    for &(c, r) in &d.circles {
        out.extend_from_slice(&[c.x, c.y, r]);
    }
    for t in &d.texts {
        out.extend_from_slice(&[t.at.x, t.at.y, t.height, if t.centre { 1.0 } else { 0.0 }, t.label as f64]);
    }
    out
}

/** The module's operations of this file: called by lib.rs for the ops 2201 and up. */
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // featureControlFrame(characteristic, composite, tolerance characters, diameter, condition, statistical,
        // projected, zone characters, projected outside, h, at x, at y, angle, datums)
        1 => {
            let characteristic = num_arg(input.at(0), "the characteristic")?;
            let composite = num_arg(input.at(1), "composite")? != 0.0;
            let tolerance_chars = num_arg(input.at(2), "the tolerance")?;
            let diameter = num_arg(input.at(3), "the diameter")? != 0.0;
            let condition = num_arg(input.at(4), "the condition")?;
            let statistical = num_arg(input.at(5), "statistical")? != 0.0;
            let projected = num_arg(input.at(6), "projected")? != 0.0;
            let zone_chars = num_arg(input.at(7), "the zone")?;
            let projected_outside = num_arg(input.at(8), "projected outside")? != 0.0;
            let h = num_arg(input.at(9), "the text height")?;
            let anchor = at(num_arg(input.at(10), "the x")?, num_arg(input.at(11), "the y")?);
            let angle = num_arg(input.at(12), "the angle")?;
            let flat = input.at(13).nums().unwrap_or_default();
            if flat.len() % 2 != 0 {
                return Err("the datums are pairs".into());
            }
            let datums: Vec<(f64, u32)> = flat.chunks(2).map(|c| (c[0], c[1] as u32)).collect();
            let f = Frame {
                characteristic: characteristic as u32,
                composite,
                tolerance_chars,
                diameter,
                condition: condition as u32,
                statistical,
                projected,
                zone_chars,
                projected_outside,
                datums,
            };
            Ok(match feature_control_frame(&f, anchor, angle, h) {
                Some(d) => Value::from(encode(&d)),
                None => Value::Null,
            })
        }
        // holeNote(...): see hole_note.rs
        2 => crate::hole_note::call(input),
        _ => Err(format!("no operation {own} in gdtShapes")),
    }
}
