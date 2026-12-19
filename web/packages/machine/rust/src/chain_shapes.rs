//! chainShapes.ts in Rust, step for step: the same float operations in the same order as the TypeScript bodies (the `*Ts`
//! functions there, which run without machine.wasm). Module 4, ops 401 to 406: sprocketFront 401, sprocketSide 402,
//! linearChain 403, circularChain 404, offsetLinkSide 405, offsetLinkTop 406. The chain sizes, the tables, chainLinks,
//! linearPins, circularPins, sprocketTipDiameter, standardToothWidth, sprocketWidth, sprocketProblem and plateThickness stay
//! in TypeScript (the drawings' helpers are here: the tooth form, the sprocket's outline, a link plate, a chain's pins).
//!
//! Crossing: a chain size is [pitch, roller, width, plate, transverse]; a sprocket is [chain, teeth, rows, toothWidth,
//! spacing, wheel] (the wheel as gear_shapes.rs crosses it), then beyond (or null); a straight chain is [chain, links,
//! startPin]; a circular chain is [chain, teeth, links, startAngle, clockwise, startPin]; an offset link is [chain, beyond].
//! A number that is not finite is handed to the TypeScript, as in machine_shapes.rs.

use std::f64::consts::PI;

use rodeo_format::js;
use rodeo_format::Value;

use crate::gear_shapes::{finite, wheel_arg, wheel_front, wheel_side, WheelArg};
use crate::machine_shapes::{drawing_value, num, opt_num, p, Drawing, P};

/// points along a seating curve, a flank and a tip
const SEAT_STEPS: usize = 8;
const FLANK_STEPS: usize = 6;
const TIP_STEPS: usize = 3;
/// points round each end of a link plate
const PLATE_STEPS: usize = 10;
/// a pin's diameter, as a share of the roller's
const PIN_SHARE: f64 = 0.5;
/// a plate's height at its waist, as a share of its height
const WAIST: f64 = 0.86;

/// A chain size's sizes, mm: its pitch, roller, inner width, plate height and the distance between strands.
struct ChainSize {
    pitch: f64,
    roller: f64,
    width: f64,
    plate: f64,
    transverse: f64,
}

fn chain_arg(input: &Value, i: usize) -> Result<ChainSize, String> {
    let c = input.at(i);
    Ok(ChainSize {
        pitch: finite(c, 0)?,
        roller: finite(c, 1)?,
        width: finite(c, 2)?,
        plate: finite(c, 3)?,
        transverse: finite(c, 4)?,
    })
}

/// sprocketPitchDiameter: the circle the rollers' centres sit on.
fn sprocket_pitch_diameter(chain: &ChainSize, teeth: f64) -> f64 {
    chain.pitch / js::sin(PI / teeth)
}

/// toothForm's sizes: the tip and root diameters, the seating and flank radii, and the seating angle.
struct ToothForm {
    tip: f64,
    root: f64,
    seat: f64,
    flank: f64,
    seat_angle: f64,
}

/// ISO 606's tooth sizes for `teeth` teeth, each midway between its least and most.
fn tooth_form(chain: &ChainSize, teeth: f64) -> ToothForm {
    let d = sprocket_pitch_diameter(chain, teeth);
    let d1 = chain.roller;
    let pitch = chain.pitch;
    ToothForm {
        tip: d - d1 + pitch * (1.125 - 0.8 / teeth),
        root: d - d1,
        seat: 0.505 * d1 + 0.0345 * js::cbrt(d1),
        flank: (0.12 * d1 * (teeth + 2.0) + 0.008 * d1 * (teeth * teeth + 180.0)) / 2.0,
        seat_angle: ((130.0 - 90.0 / teeth) * PI) / 180.0,
    }
}

/// meetOrigin: where the circle about `c` of radius `r` meets the circle about the origin of radius `big_r`, the meeting nearer `near`; None when they don't meet.
fn meet_origin(c: P, r: f64, big_r: f64, near: P) -> Option<P> {
    let dd = js::hypot(&[c.x, c.y]);
    if !(dd > 0.0) || dd > big_r + r || dd < (big_r - r).abs() {
        return None;
    }
    let a = (big_r * big_r - r * r + dd * dd) / (2.0 * dd);
    let h = js::max(0.0, big_r * big_r - a * a).sqrt();
    let ux = c.x / dd;
    let uy = c.y / dd;
    let m = p(ux * a, uy * a);
    let p1 = p(m.x - uy * h, m.y + ux * h);
    let p2 = p(m.x + uy * h, m.y - ux * h);
    Some(if js::hypot(&[p1.x - near.x, p1.y - near.y]) <= js::hypot(&[p2.x - near.x, p2.y - near.y]) { p1 } else { p2 })
}

/// arcBetween: points along the arc about `c` from `from` to `to`, the shorter way round, ends included.
fn arc_between(c: P, from: P, to: P, steps: usize) -> Vec<P> {
    let r = js::hypot(&[from.x - c.x, from.y - c.y]);
    let a0 = js::atan2(from.y - c.y, from.x - c.x);
    let mut sweep = js::atan2(to.y - c.y, to.x - c.x) - a0;
    if sweep > PI {
        sweep -= 2.0 * PI;
    }
    if sweep < -PI {
        sweep += 2.0 * PI;
    }
    (0..=steps)
        .map(|i| {
            let t = a0 + (sweep * i as f64) / steps as f64;
            p(c.x + r * js::cos(t), c.y + r * js::sin(t))
        })
        .collect()
}

/// sprocketOutline: a sprocket's outline in the ISO 606 tooth form, a gap to the right.
fn sprocket_outline(chain: &ChainSize, teeth: f64) -> Vec<P> {
    let f = tooth_form(chain, teeth);
    let rp = sprocket_pitch_diameter(chain, teeth) / 2.0;
    let ra = f.tip / 2.0;
    let mut pts: Vec<P> = Vec::new();
    let mut last_tip: Option<f64> = None;
    let mut k = 0.0_f64;
    while k < teeth {
        let at = (2.0 * PI * k) / teeth;
        let c = p(rp * js::cos(at), rp * js::sin(at));
        let inward = at + PI;
        let seat_end = |side: f64| -> P {
            p(
                c.x + f.seat * js::cos(inward + (side * f.seat_angle) / 2.0),
                c.y + f.seat * js::sin(inward + (side * f.seat_angle) / 2.0),
            )
        };
        // the seat's clockwise end is turned anticlockwise about the roller, being on the gap's far side from it
        let cw = seat_end(1.0);
        let ccw = seat_end(-1.0);
        // each flank bends about a centre on the far side of the roller, so it meets the seat smoothly
        let flank_centre = |j: P| -> P {
            p(c.x + ((j.x - c.x) / f.seat) * (f.seat - f.flank), c.y + ((j.y - c.y) / f.seat) * (f.seat - f.flank))
        };
        let cw_centre = flank_centre(cw);
        let ccw_centre = flank_centre(ccw);
        let cw_top = meet_origin(cw_centre, f.flank, ra, cw).unwrap_or_else(|| {
            let h = js::hypot(&[cw.x, cw.y]);
            p((cw.x / h) * ra, (cw.y / h) * ra)
        });
        let ccw_top = meet_origin(ccw_centre, f.flank, ra, ccw).unwrap_or_else(|| {
            let h = js::hypot(&[ccw.x, ccw.y]);
            p((ccw.x / h) * ra, (ccw.y / h) * ra)
        });
        let top_angle = js::atan2(cw_top.y, cw_top.x);
        if let Some(lt) = last_tip {
            let mut span = top_angle - lt;
            while span < 0.0 {
                span += 2.0 * PI;
            }
            while span > 2.0 * PI {
                span -= 2.0 * PI;
            }
            // past a half turn the flanks crossed: the tooth comes to a point
            if span < PI {
                for i in 1..TIP_STEPS {
                    pts.push(p(ra * js::cos(lt + (span * i as f64) / TIP_STEPS as f64), ra * js::sin(lt + (span * i as f64) / TIP_STEPS as f64)));
                }
            }
        }
        pts.extend(arc_between(cw_centre, cw_top, cw, FLANK_STEPS));
        // the seat, under a half turn, runs round the roller's inner side
        let seat = arc_between(c, cw, ccw, SEAT_STEPS);
        pts.extend(seat[1..seat.len() - 1].iter().copied());
        pts.extend(arc_between(ccw_centre, ccw, ccw_top, FLANK_STEPS));
        last_tip = Some(js::atan2(ccw_top.y, ccw_top.x));
        k += 1.0;
    }
    // the tip from the last gap round to the first
    if let (Some(lt), Some(first)) = (last_tip, pts.first().copied()) {
        let mut span = js::atan2(first.y, first.x) - lt;
        while span < 0.0 {
            span += 2.0 * PI;
        }
        if span < PI {
            for i in 1..TIP_STEPS {
                pts.push(p(ra * js::cos(lt + (span * i as f64) / TIP_STEPS as f64), ra * js::sin(lt + (span * i as f64) / TIP_STEPS as f64)));
            }
        }
    }
    pts
}

/// A sprocket: its chain, teeth, rows, each row's tooth width and the spacing between rows, and its wheel.
struct Sprocket {
    chain: ChainSize,
    teeth: f64,
    rows: f64,
    tooth_width: f64,
    spacing: f64,
    wheel: WheelArg,
}

fn sprocket_arg(input: &Value) -> Result<Sprocket, String> {
    Ok(Sprocket {
        chain: chain_arg(input, 0)?,
        teeth: num(input, 1)?,
        rows: num(input, 2)?,
        tooth_width: num(input, 3)?,
        spacing: num(input, 4)?,
        wheel: wheel_arg(input, 5)?,
    })
}

/// sprocketFront: a sprocket's teeth seen down its axis, and its wheel's parts as a gear's.
fn sprocket_front(s: &Sprocket, beyond: Option<f64>) -> Drawing {
    let f = tooth_form(&s.chain, s.teeth);
    wheel_front(&s.wheel, sprocket_outline(&s.chain, s.teeth), Some(sprocket_pitch_diameter(&s.chain, s.teeth)), f.tip, beyond, false)
}

/// sprocketSide: the body to its root circle as a gear's, and each row of teeth on it out to the tips.
fn sprocket_side(s: &Sprocket, beyond: Option<f64>) -> Drawing {
    let f = tooth_form(&s.chain, s.teeth);
    let mut d = wheel_side(&s.wheel, f.root, Some(sprocket_pitch_diameter(&s.chain, s.teeth)), beyond, &[]);
    let first = -s.wheel.face_width() / 2.0 + s.tooth_width / 2.0;
    let mut i = 0.0_f64;
    while i < s.rows {
        let x = first + i * s.spacing;
        for sign in [1.0_f64, -1.0] {
            let r0 = (sign * f.root) / 2.0;
            let r1 = (sign * f.tip) / 2.0;
            d.lines.push(vec![
                p(x - s.tooth_width / 2.0, r0),
                p(x - s.tooth_width / 2.0, r1),
                p(x + s.tooth_width / 2.0, r1),
                p(x + s.tooth_width / 2.0, r0),
            ]);
        }
        i += 1.0;
    }
    d
}

/// plate: a link plate between pins `a` and `b`, `height` tall, its ends round about the pins and its waist drawn in.
fn plate(a: P, b: P, height: f64) -> Vec<P> {
    let len = js::hypot(&[b.x - a.x, b.y - a.y]);
    let u = p((b.x - a.x) / len, (b.y - a.y) / len);
    let v = p(-u.y, u.x);
    let r = height / 2.0;
    // each end runs a little past a half circle, so the sides dip to the waist
    let lean = (15.0 * PI) / 180.0;
    let at = |o: P, t: f64| -> P { p(o.x + r * (js::cos(t) * u.x + js::sin(t) * v.x), o.y + r * (js::cos(t) * u.y + js::sin(t) * v.y)) };
    let mut pts: Vec<P> = Vec::new();
    for i in 0..=PLATE_STEPS {
        pts.push(at(b, -PI / 2.0 - lean + ((PI + 2.0 * lean) * i as f64) / PLATE_STEPS as f64));
    }
    let mid = p((a.x + b.x) / 2.0, (a.y + b.y) / 2.0);
    pts.push(p(mid.x + v.x * r * WAIST, mid.y + v.y * r * WAIST));
    for i in 0..=PLATE_STEPS {
        pts.push(at(a, PI / 2.0 - lean + ((PI + 2.0 * lean) * i as f64) / PLATE_STEPS as f64));
    }
    pts.push(p(mid.x - v.x * r * WAIST, mid.y - v.y * r * WAIST));
    pts
}

/// The number of items `Array.from({ length })` makes for a length: the whole part of it, none below zero.
fn length_of(n: f64) -> usize {
    js::trunc(n).max(0.0) as usize
}

/// chainThrough: a chain seen from the side through `pins`: the roller links' inner plates, then the pin links' outer plates
/// over them, and a pin at every joint.
fn chain_through(chain: &ChainSize, pins: &[P], start_pin: bool) -> Drawing {
    let mut d = Drawing::default();
    let links = chain_links(chain, pins, start_pin);
    for (pl, is_pin) in &links {
        if !*is_pin {
            d.outlines.push(pl.clone());
        }
    }
    for (pl, is_pin) in &links {
        if *is_pin {
            d.outlines.push(pl.clone());
        }
    }
    for pin in pins {
        d.circles.push((*pin, (chain.roller * PIN_SHARE) / 2.0));
    }
    d
}

/// chainLinks: each link from one pin to the next, its plate and whether it is a pin link (outer plates) or a roller link.
fn chain_links(chain: &ChainSize, pins: &[P], start_pin: bool) -> Vec<(Vec<P>, bool)> {
    (1..pins.len())
        .map(|i| {
            let plate_pts = plate(pins[i - 1], pins[i], chain.plate);
            let pin = ((i - 1) % 2 == 0) == start_pin;
            (plate_pts, pin)
        })
        .collect()
}

/// linearPins: a straight chain's pins, `links` links long, from the origin to the right.
fn linear_pins(chain: &ChainSize, links: f64) -> Vec<P> {
    (0..length_of(links + 1.0)).map(|i| p(i as f64 * chain.pitch, 0.0)).collect()
}

/// circularPins: a chain's pins round a sprocket of `teeth` teeth, on its pitch circle.
fn circular_pins(chain: &ChainSize, teeth: f64, links: f64, start_angle: f64, clockwise: bool) -> Vec<P> {
    let r = sprocket_pitch_diameter(chain, teeth) / 2.0;
    let step = ((if clockwise { -2.0 } else { 2.0 }) * PI) / teeth;
    let n = js::min(links, teeth);
    (0..length_of(n + 1.0))
        .map(|i| {
            let t = start_angle + i as f64 * step;
            p(r * js::cos(t), r * js::sin(t))
        })
        .collect()
}

/// offsetLinkSide: an offset link from the side, its cranked plate, the bushing's end, and the pin with its cotter across it.
fn offset_link_side(chain: &ChainSize, beyond: Option<f64>) -> Drawing {
    let mut d = Drawing::default();
    let pitch = chain.pitch;
    let pin = chain.roller * PIN_SHARE;
    d.outlines.push(plate(p(0.0, 0.0), p(pitch, 0.0), chain.plate));
    d.circles.push((p(0.0, 0.0), (chain.roller * (1.0 + PIN_SHARE)) / 4.0));
    d.circles.push((p(pitch, 0.0), pin / 2.0));
    d.outlines.push(vec![
        p(pitch - 0.65 * pin, -0.15 * pin),
        p(pitch + 0.65 * pin, -0.15 * pin),
        p(pitch + 0.65 * pin, 0.15 * pin),
        p(pitch - 0.65 * pin, 0.15 * pin),
    ]);
    if let Some(b) = beyond {
        let r = chain.plate / 2.0;
        d.lines.push(vec![p(-r - b, 0.0), p(pitch + r + b, 0.0)]);
        d.lines.push(vec![p(0.0, -r - b), p(0.0, r + b)]);
        d.lines.push(vec![p(pitch, -r - b), p(pitch, r + b)]);
    }
    d
}

/// offsetLinkTop: an offset link from above, the same way along: its two plates cranked, the roller between them, and the
/// pin through the wide end, its head below and its cotter above.
fn offset_link_top(chain: &ChainSize, beyond: Option<f64>) -> Drawing {
    let mut d = Drawing::default();
    let pitch = chain.pitch;
    let t = (chain.transverse - chain.width) / 4.0;
    let w = chain.width / 2.0;
    let e = chain.plate / 2.0;
    let pin = chain.roller * PIN_SHARE;
    for s in [1.0_f64, -1.0] {
        let outline = [
            p(-e, w),
            p(0.4 * pitch, w),
            p(0.6 * pitch, w + t),
            p(pitch + e, w + t),
            p(pitch + e, w + 2.0 * t),
            p(0.6 * pitch, w + 2.0 * t),
            p(0.4 * pitch, w + t),
            p(-e, w + t),
        ];
        d.outlines.push(outline.iter().map(|q| p(q.x, s * q.y)).collect());
    }
    let r = chain.roller / 2.0;
    d.outlines.push(vec![p(-r, -w), p(r, -w), p(r, w), p(-r, w)]);
    let head = w + 2.6 * t;
    let tail = w + 3.8 * t;
    d.outlines.push(vec![p(pitch - pin / 2.0, -head), p(pitch + pin / 2.0, -head), p(pitch + pin / 2.0, tail), p(pitch - pin / 2.0, tail)]);
    let cotter = w + 3.0 * t;
    d.outlines.push(vec![
        p(pitch - 0.75 * pin, cotter - 0.25 * t),
        p(pitch + 0.75 * pin, cotter - 0.25 * t),
        p(pitch + 0.75 * pin, cotter + 0.25 * t),
        p(pitch - 0.75 * pin, cotter + 0.25 * t),
    ]);
    if let Some(b) = beyond {
        d.lines.push(vec![p(-e - b, 0.0), p(pitch + e + b, 0.0)]);
        d.lines.push(vec![p(0.0, -head - b), p(0.0, tail + b)]);
        d.lines.push(vec![p(pitch, -head - b), p(pitch, tail + b)]);
    }
    d
}

/// The module's operations of this file (ops 401 to 406, own 1 to 6).
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // sprocketFront(s, beyond): [chain, teeth, rows, toothWidth, spacing, wheel, beyond]
        1 => {
            let s = sprocket_arg(input)?;
            Ok(drawing_value(&sprocket_front(&s, opt_num(input, 6)?)))
        }
        // sprocketSide(s, beyond): the same arguments
        2 => {
            let s = sprocket_arg(input)?;
            Ok(drawing_value(&sprocket_side(&s, opt_num(input, 6)?)))
        }
        // linearChain(chain, links, startPin)
        3 => {
            let chain = chain_arg(input, 0)?;
            let pins = linear_pins(&chain, num(input, 1)?);
            Ok(drawing_value(&chain_through(&chain, &pins, num(input, 2)? != 0.0)))
        }
        // circularChain(chain, teeth, links, startAngle, clockwise, startPin)
        4 => {
            let chain = chain_arg(input, 0)?;
            let pins = circular_pins(&chain, num(input, 1)?, num(input, 2)?, num(input, 3)?, num(input, 4)? != 0.0);
            Ok(drawing_value(&chain_through(&chain, &pins, num(input, 5)? != 0.0)))
        }
        // offsetLinkSide(chain, beyond)
        5 => {
            let chain = chain_arg(input, 0)?;
            Ok(drawing_value(&offset_link_side(&chain, opt_num(input, 1)?)))
        }
        // offsetLinkTop(chain, beyond)
        6 => {
            let chain = chain_arg(input, 0)?;
            Ok(drawing_value(&offset_link_top(&chain, opt_num(input, 1)?)))
        }
        _ => Err(format!("no operation {own} in chain_shapes")),
    }
}
