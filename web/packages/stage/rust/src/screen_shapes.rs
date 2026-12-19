//! screenShapes.ts's ledScreen, videoScreen and blendedScreen, step for step (the same float operations in the same order
//! as the TypeScript bodies). Module 24: op 2401 the whole LED array in one call (the TypeScript checks the row, ledRow,
//! and the cap depth first, then sends the row's count, spacing and length); op 2402 the video screen (its checks stay
//! TypeScript); op 2403 the blended screen: the video screen with its projectors in one call (the TypeScript checks the
//! screen, blendAreas and the projector settings first, then sends the areas' count, width and spacing).
//!
//! Input: shape (0 tile flat, 1 tile cap, 2 disk flat, 3 disk cap, 4 tube, 5 dome), width, cap depth, tube vertical
//! (1 or 0), tube length, base (0 blocks, 1 frame, 2 curtain, 3 web, 4 vertical strips, 5 horizontal strips, 6 none),
//! count, spacing, length. Output: [outlines, lines, circles], the point counts of the outlines and lines, their points,
//! then the circles (x, y, radius). The TypeScript rebuilds the plan.

use std::f64::consts::PI;

use rodeo_format::js;
use rodeo_format::Value;

use crate::detail::{num_arg, P};

/** a tile's depth and a disk's depth, mm (screenShapes' TILE_DEPTH and DISK_DEPTH) */
const TILE_DEPTH: f64 = 80.0;
const DISK_DEPTH: f64 = 40.0;

fn at(x: f64, y: f64) -> P {
    P { x, y }
}

/** box(x0, y0, x1, y1): the rectangle's corners, in the order the TypeScript lists them. */
pub(crate) fn boxed(x0: f64, y0: f64, x1: f64, y1: f64) -> Vec<P> {
    vec![at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)]
}

/** arc(c, r, a0, a1, steps): the points round `c` at radius `r` from `a0` to `a1` radians. */
pub(crate) fn arc(c: P, r: f64, a0: f64, a1: f64, steps: usize) -> Vec<P> {
    (0..=steps)
        .map(|k| {
            let t = a0 + ((a1 - a0) * k as f64) / steps as f64;
            at(c.x + r * js::cos(t), c.y + r * js::sin(t))
        })
        .collect()
}

#[derive(Default)]
pub(crate) struct Drawn {
    pub(crate) outlines: Vec<Vec<P>>,
    pub(crate) lines: Vec<Vec<P>>,
    pub(crate) circles: Vec<(P, f64)>,
}

/** ledScreen(l) after its checks: the modules in one row and their base. */
fn led(shape: u32, width: f64, cap_depth: f64, tube_vertical: bool, tube_length: f64, base: u32, count: usize, spacing: f64, length: f64) -> Drawn {
    let capped = shape == 1 || shape == 3;
    let along = if shape == 4 && !tube_vertical { tube_length } else { width };
    let depth = match shape {
        0 | 1 => TILE_DEPTH,
        2 | 3 => DISK_DEPTH,
        _ => width,
    };
    let mut plan = Drawn::default();
    let start = -length / 2.0;
    for k in 0..count {
        let x0 = start + k as f64 * (along + spacing);
        let x1 = x0 + along;
        let cx = (x0 + x1) / 2.0;
        if shape == 4 && tube_vertical {
            plan.circles.push((at(cx, width / 2.0), width / 2.0));
        } else if shape == 5 {
            plan.outlines.push(arc(at(cx, 0.0), width / 2.0, PI, 2.0 * PI, 24));
        } else {
            plan.outlines.push(boxed(x0, 0.0, x1, depth));
        }
        if capped {
            plan.outlines.push(boxed(x0, -cap_depth, x1, 0.0));
        }
    }
    let back = if shape == 5 { 0.0 } else { depth };
    let x0 = start;
    let x1 = -start;
    match base {
        0 => {
            for k in 0..count {
                let bx0 = start + k as f64 * (along + spacing);
                plan.outlines.push(boxed(bx0, back, bx0 + along, back + 100.0));
            }
        }
        1 => plan.outlines.push(boxed(x0, back, x1, back + 60.0)),
        5 => plan.outlines.push(boxed(x0, back, x1, back + 40.0)),
        4 => {
            for k in 0..count {
                let cx = start + k as f64 * (along + spacing) + along / 2.0;
                let half = js::min(50.0, along / 4.0);
                plan.outlines.push(boxed(cx - half, back, cx + half, back + 40.0));
            }
        }
        2 => plan.lines.push(vec![at(x0, back + 50.0), at(x1, back + 50.0)]),
        3 => {
            let n = js::max(2.0, count as f64 * 2.0) as usize;
            let pts: Vec<P> = (0..=n)
                .map(|k| at(x0 + ((x1 - x0) * k as f64) / n as f64, back + if k % 2 == 1 { 100.0 } else { 20.0 }))
                .collect();
            plan.lines.push(pts);
        }
        _ => {}
    }
    plan
}

/** Video screen constants (screenShapes' LEG, FOOT_SHARE, FOOT_MIN, MOTOR, PROJECTOR_WIDTH and PROJECTOR_DEPTH). */
const LEG: f64 = 50.0;
const FOOT_SHARE: f64 = 0.35;
const FOOT_MIN: f64 = 600.0;
const MOTOR: f64 = 200.0;
const PROJECTOR_WIDTH: f64 = 500.0;
const PROJECTOR_DEPTH: f64 = 400.0;
const ARC_STEPS: usize = 48;

/** A video screen's settings the geometry reads, as the TypeScript checks them and passes them. */
struct VideoIn {
    kind: u32,
    width: f64,
    height: f64,
    bordered: bool,
    border_left: f64,
    border_right: f64,
    thick: f64,
    support: u32,
    feet: u32,
    case_depth: f64,
    motor: u32,
    centreline: bool,
    projector: bool,
    cone: bool,
    throw_ratio: f64,
    show: bool,
    reference: u32,
    max_angle: f64,
    near: f64,
    far: f64,
}

/** videoScreen(s) after its checks: the screen, its support, centre line, projector and cone, and its coverage zone. */
fn video(v: &VideoIn) -> (Drawn, Vec<P>) {
    let bl = if v.bordered { js::max(0.0, v.border_left) } else { 0.0 };
    let br = if v.bordered { js::max(0.0, v.border_right) } else { 0.0 };
    let thick = v.thick;
    let x0 = -v.width / 2.0 - bl;
    let x1 = v.width / 2.0 + br;
    let mut d = Drawn::default();
    d.outlines.push(boxed(x0, 0.0, x1, thick));
    match v.support {
        // goalpost
        1 => {
            let foot = js::max(FOOT_MIN, FOOT_SHARE * v.height);
            for x in [x0 - LEG / 2.0, x1 + LEG / 2.0] {
                d.outlines.push(boxed(x - LEG / 2.0, thick / 2.0 - LEG / 2.0, x + LEG / 2.0, thick / 2.0 + LEG / 2.0));
                if v.feet == 0 || v.feet == 1 {
                    d.lines.push(vec![at(x, thick / 2.0 - LEG / 2.0), at(x, thick / 2.0 - foot)]);
                }
                if v.feet == 0 || v.feet == 2 {
                    d.lines.push(vec![at(x, thick / 2.0 + LEG / 2.0), at(x, thick / 2.0 + foot)]);
                }
            }
        }
        // tripod
        2 => {
            let hub = at(0.0, thick + LEG);
            let reach = js::max(FOOT_MIN, FOOT_SHARE * v.height);
            d.circles.push((hub, LEG / 2.0));
            for a in [PI / 2.0, PI / 2.0 + (2.0 * PI) / 3.0, PI / 2.0 - (2.0 * PI) / 3.0] {
                d.lines.push(vec![hub, at(hub.x + reach * js::cos(a), hub.y + reach * js::sin(a))]);
            }
        }
        // roll down or up: a case behind, reaching the motor's side
        3 | 4 => {
            let c0 = x0 - if v.motor == 1 { MOTOR } else { 0.0 };
            let c1 = x1 + if v.motor == 2 { MOTOR } else { 0.0 };
            d.outlines.push(boxed(c0, thick / 2.0 - v.case_depth / 2.0, c1, thick / 2.0 + v.case_depth / 2.0));
        }
        _ => {}
    }
    if v.centreline {
        d.lines.push(vec![at(0.0, -v.width / 4.0), at(0.0, thick + v.width / 4.0)]);
    }
    // the projector's lens, body and cone (not on an LED screen)
    if v.kind != 2 && (v.projector || v.cone) {
        let dist_ = v.throw_ratio * v.width;
        let rear = v.kind == 1;
        let lens = at(0.0, if rear { thick + dist_ } else { -dist_ });
        if v.projector {
            d.outlines.push(if rear {
                boxed(-PROJECTOR_WIDTH / 2.0, lens.y, PROJECTOR_WIDTH / 2.0, lens.y + PROJECTOR_DEPTH)
            } else {
                boxed(-PROJECTOR_WIDTH / 2.0, lens.y - PROJECTOR_DEPTH, PROJECTOR_WIDTH / 2.0, lens.y)
            });
        }
        if v.cone {
            let y = if rear { thick } else { 0.0 };
            d.lines.push(vec![at(-v.width / 2.0, y), lens, at(v.width / 2.0, y)]);
        }
    }
    // the coverage zone: the far arc, then the near one (or the face's middle)
    let mut zone = Vec::new();
    if v.show {
        let reference = match v.reference {
            0 => v.width,
            1 => v.height,
            _ => js::hypot(&[v.width, v.height]),
        };
        let a = (v.max_angle * PI) / 180.0;
        let ahead = -PI / 2.0;
        let c = at(0.0, 0.0);
        zone = arc(c, v.far * reference, ahead - a, ahead + a, ARC_STEPS);
        if v.near > 0.0 {
            zone.extend(arc(c, v.near * reference, ahead + a, ahead - a, ARC_STEPS));
        } else {
            zone.push(c);
        }
    }
    (d, zone)
}

/** Encodes a plan's outlines, lines and circles. */
pub(crate) fn encode(d: &Drawn) -> Vec<f64> {
    let mut out = vec![d.outlines.len() as f64, d.lines.len() as f64, d.circles.len() as f64];
    for l in d.outlines.iter().chain(d.lines.iter()) {
        out.push(l.len() as f64);
    }
    for l in d.outlines.iter().chain(d.lines.iter()) {
        for p in l {
            out.push(p.x);
            out.push(p.y);
        }
    }
    for &(c, r) in &d.circles {
        out.extend_from_slice(&[c.x, c.y, r]);
    }
    out
}

/** The module's operations of this file: called by lib.rs for the ops 2401 and up. */
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // ledScreen(shape, width, capDepth, tubeVertical, tubeLength, base, count, spacing, length)
        1 => {
            let shape = num_arg(input.at(0), "the shape")? as u32;
            let width = num_arg(input.at(1), "the width")?;
            let cap_depth = num_arg(input.at(2), "the cap depth")?;
            let tube_vertical = num_arg(input.at(3), "the tube vertical flag")? != 0.0;
            let tube_length = num_arg(input.at(4), "the tube length")?;
            let base = num_arg(input.at(5), "the base")? as u32;
            let count = num_arg(input.at(6), "the count")?;
            let spacing = num_arg(input.at(7), "the spacing")?;
            let length = num_arg(input.at(8), "the length")?;
            let drawn = led(shape, width, cap_depth, tube_vertical, tube_length, base, count as usize, spacing, length);
            Ok(Value::from(encode(&drawn)))
        }
        // videoScreen(...): the encoding above, then the coverage zone's point count and its points (0 when none)
        2 => {
            let v = video_in(input)?;
            let (drawn, zone) = video(&v);
            Ok(Value::from(with_zone(&drawn, &zone)))
        }
        // blendedScreen(...): the video screen's inputs 0 to 19 (its projector and cone off), then the blend's 20 to 28
        3 => {
            let v = video_in(input)?;
            let b = blend_in(input)?;
            let (mut drawn, zone) = video(&v);
            blended(&v, &b, &mut drawn);
            Ok(Value::from(with_zone(&drawn, &zone)))
        }
        _ => Err(format!("no operation {own} in screenShapes")),
    }
}

/** The video screen's inputs 0 to 19 (see op 2402). */
fn video_in(input: &Value) -> Result<VideoIn, String> {
    let flag = |i: usize, what: &str| -> Result<bool, String> { Ok(num_arg(input.at(i), what)? != 0.0) };
    Ok(VideoIn {
                kind: num_arg(input.at(0), "the type")? as u32,
                width: num_arg(input.at(1), "the width")?,
                height: num_arg(input.at(2), "the height")?,
                bordered: flag(3, "bordered")?,
                border_left: num_arg(input.at(4), "the left border")?,
                border_right: num_arg(input.at(5), "the right border")?,
                thick: num_arg(input.at(6), "the thickness")?,
                support: num_arg(input.at(7), "the support")? as u32,
                feet: num_arg(input.at(8), "the feet")? as u32,
                case_depth: num_arg(input.at(9), "the case depth")?,
                motor: num_arg(input.at(10), "the motor")? as u32,
                centreline: flag(11, "the centre line")?,
                projector: flag(12, "the projector")?,
                cone: flag(13, "the cone")?,
                throw_ratio: num_arg(input.at(14), "the throw ratio")?,
                show: flag(15, "the coverage")?,
                reference: num_arg(input.at(16), "the reference")? as u32,
                max_angle: num_arg(input.at(17), "the max angle")?,
                near: num_arg(input.at(18), "the near")?,
                far: num_arg(input.at(19), "the far")?,
        })
}

/** A blended screen's projector settings after its checks: blendAreas' count, area width and spacing, and the projectors. */
struct BlendIn {
    count: usize,
    area_width: f64,
    spacing: f64,
    throw_ratio: f64,
    projectors: bool,
    side_by_side: bool,
    horiz_space: f64,
    cones: bool,
    centrelines: bool,
}

/** The blended screen's inputs 20 to 28 (see op 2403). */
fn blend_in(input: &Value) -> Result<BlendIn, String> {
    let flag = |i: usize, what: &str| -> Result<bool, String> { Ok(num_arg(input.at(i), what)? != 0.0) };
    Ok(BlendIn {
        count: num_arg(input.at(20), "the areas")? as usize,
        area_width: num_arg(input.at(21), "the area width")?,
        spacing: num_arg(input.at(22), "the spacing")?,
        throw_ratio: num_arg(input.at(23), "the throw ratio")?,
        projectors: flag(24, "the projectors")?,
        side_by_side: flag(25, "the side-by-side flag")?,
        horiz_space: num_arg(input.at(26), "the horiz space")?,
        cones: flag(27, "the cones")?,
        centrelines: flag(28, "the centrelines")?,
    })
}

/** A projector's body: its box centred on x, in front of the screen (behind it for rear projection). */
fn projector_body(x: f64, lens_y: f64, rear: bool) -> Vec<P> {
    if rear {
        boxed(x - PROJECTOR_WIDTH / 2.0, lens_y, x + PROJECTOR_WIDTH / 2.0, lens_y + PROJECTOR_DEPTH)
    } else {
        boxed(x - PROJECTOR_WIDTH / 2.0, lens_y - PROJECTOR_DEPTH, x + PROJECTOR_WIDTH / 2.0, lens_y)
    }
}

/** blendedScreen's projectors, added to the video screen's drawing: the TypeScript's loop over the areas, step for step. */
fn blended(v: &VideoIn, b: &BlendIn, d: &mut Drawn) {
    if !b.projectors {
        return;
    }
    let rear = v.kind == 1;
    let thick = v.thick;
    let dist_ = b.throw_ratio * b.area_width;
    let face = if rear { thick } else { 0.0 };
    let lens_y = if rear { thick + dist_ } else { -dist_ };
    let pair = (PROJECTOR_WIDTH + b.horiz_space) / 2.0;
    for i in 0..b.count {
        let x = if b.count == 1 { 0.0 } else { -v.width / 2.0 + b.area_width / 2.0 + i as f64 * b.spacing };
        let lens = at(x, lens_y);
        if b.side_by_side {
            d.outlines.push(projector_body(x - pair, lens_y, rear));
            d.outlines.push(projector_body(x + pair, lens_y, rear));
        } else {
            d.outlines.push(projector_body(x, lens_y, rear));
        }
        if b.cones {
            d.lines.push(vec![at(x - b.area_width / 2.0, face), lens, at(x + b.area_width / 2.0, face)]);
        }
        if b.centrelines {
            d.lines.push(vec![lens, at(x, face)]);
        }
    }
}

/** A plan's encoding, then its coverage zone: the zone's point count and its points (0 when none). */
pub(crate) fn with_zone(d: &Drawn, zone: &[P]) -> Vec<f64> {
    let mut out = encode(d);
    out.push(zone.len() as f64);
    for p in zone {
        out.push(p.x);
        out.push(p.y);
    }
    out
}
