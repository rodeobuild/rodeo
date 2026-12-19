//! videoCameraShapes.ts's cameraPlan, step for step (the same float operations in the same order as the TypeScript body):
//! module 30, op 3001, the plan in one call. The stand (a tripod's three legs or a pedestal's circle), the body and lens as
//! the head turns them, seen from above, and the field of view. cameraSolids stays in TypeScript (it builds solids with
//! geom's solids3d). The circle is the same points as geom's circleOutline (36 sides).
//!
//! cameraPlan(pan, tilt, roll, height, stand, across, reach): the aim's four numbers, the stand (0 Tripod, 1 Pedestal,
//! 2 None), the field's angle across (°) and its reach. Output: the stand's outline count (0 or 1), then each outline's
//! point count and its points (x, y); the stand's line count (0 or 3), then each line's two points; the body's four
//! points; the lens's four points; the field's flag (1 or 0), then its three points (zeros when there is none).

use std::f64::consts::PI;

use rodeo_format::js;
use rodeo_format::Value;

use crate::cable_shapes::code_in;
use crate::detail::{num_arg, P};

/** videoCameraShapes' DEG, PAN_LIMIT, TILT_LIMIT, ROLL_LIMIT and the body's and lens's sizes (mm) */
const DEG: f64 = PI / 180.0;
const PAN_LIMIT: f64 = 90.0;
const TILT_LIMIT: f64 = 90.0;
const ROLL_LIMIT: f64 = 20.0;
const BODY_BACK: f64 = 260.0;
const BODY_FRONT: f64 = 90.0;
const BODY_WIDTH: f64 = 160.0;
const BODY_HEIGHT: f64 = 220.0;
const LENS_LENGTH: f64 = 220.0;
const LENS_RADIUS: f64 = 55.0;
const TRIPOD_REACH: f64 = 650.0;
const PEDESTAL_RADIUS: f64 = 420.0;
/** the circle's sides in the pedestal's outline (circleOutline(..., 36)) */
const CIRCLE_SIDES: usize = 36;

fn at(x: f64, y: f64) -> P {
    P { x, y }
}

fn clamp(v: f64, lo: f64, hi: f64) -> f64 {
    js::min(hi, js::max(lo, v))
}

/** The aim: pan, tilt and roll (°) and the lens's height over the object. */
#[derive(Clone, Copy)]
struct Aim {
    pan: f64,
    tilt: f64,
    roll: f64,
    height: f64,
}

/** lookOf(a): the way it looks, in its own frame. */
fn look_of(a: Aim) -> [f64; 3] {
    let p = clamp(a.pan, -PAN_LIMIT, PAN_LIMIT) * DEG;
    let t = clamp(a.tilt, -TILT_LIMIT, TILT_LIMIT) * DEG;
    [js::cos(t) * js::cos(p), js::cos(t) * js::sin(p), js::sin(t)]
}

/** lensFront(a): where the front of the lens is, in the object's frame. */
fn lens_front(a: Aim) -> [f64; 3] {
    let d = look_of(a);
    let k = BODY_FRONT + LENS_LENGTH;
    [d[0] * k, d[1] * k, a.height + d[2] * k]
}

/** headPoint(a, [x, y, z]): a point of the camera head turned by roll, tilt and pan and set on the pivot. */
fn head_point(a: Aim, x: f64, y: f64, z: f64) -> [f64; 3] {
    let r = clamp(a.roll, -ROLL_LIMIT, ROLL_LIMIT) * DEG;
    let t = clamp(a.tilt, -TILT_LIMIT, TILT_LIMIT) * DEG;
    let p = clamp(a.pan, -PAN_LIMIT, PAN_LIMIT) * DEG;
    // roll about x, then tilt (x toward z), then pan about z
    let y1 = y * js::cos(r) - z * js::sin(r);
    let z1 = y * js::sin(r) + z * js::cos(r);
    let x2 = x * js::cos(t) - z1 * js::sin(t);
    let z2 = x * js::sin(t) + z1 * js::cos(t);
    [x2 * js::cos(p) - y1 * js::sin(p), x2 * js::sin(p) + y1 * js::cos(p), a.height + z2]
}

/** outline(x0, x1, w, h) in cameraPlan: the box's four top corners from above, with the head turned level in roll. */
fn outline(a: Aim, x0: f64, x1: f64, w: f64, h: f64) -> [P; 4] {
    let level = Aim { roll: 0.0, ..a };
    let corners = [
        (x0, -w / 2.0, h / 2.0),
        (x1, -w / 2.0, h / 2.0),
        (x1, w / 2.0, h / 2.0),
        (x0, w / 2.0, h / 2.0),
    ];
    let mut out = [at(0.0, 0.0); 4];
    for (k, (x, y, z)) in corners.iter().enumerate() {
        let p = head_point(level, *x, *y, *z);
        out[k] = at(p[0], p[1]);
    }
    out
}

/** circleOutline(center, radius, sides) with the centre at the origin: the points of the pedestal's ring. */
fn circle(radius: f64) -> Vec<P> {
    (0..CIRCLE_SIDES)
        .map(|i| {
            let t = ((i as f64) * 2.0 * PI) / CIRCLE_SIDES as f64;
            at(0.0 + radius * js::cos(t), 0.0 + radius * js::sin(t))
        })
        .collect()
}

/** cameraPlan(a, stand, across, reach): the plan's parts, as the output describes. */
fn camera_plan(a: Aim, stand: u8, across: f64, reach: f64) -> (Vec<Vec<P>>, Vec<[P; 2]>, [P; 4], [P; 4], Option<[P; 3]>) {
    let mut stand_outlines: Vec<Vec<P>> = Vec::new();
    let mut stand_lines: Vec<[P; 2]> = Vec::new();
    if stand == 0 {
        for deg in [60.0, 180.0, 300.0] {
            stand_lines.push([
                at(0.0, 0.0),
                at(TRIPOD_REACH * js::cos(deg * DEG), TRIPOD_REACH * js::sin(deg * DEG)),
            ]);
        }
    } else if stand == 1 {
        stand_outlines.push(circle(PEDESTAL_RADIUS));
    }
    let front = lens_front(a);
    let look = look_of(a);
    let along = js::atan2(look[1], look[0]);
    let half = (clamp(across, 0.1, 179.0) * DEG) / 2.0;
    let tip = at(front[0], front[1]);
    let ray = |turn: f64| -> P {
        at(
            tip.x + (reach / js::cos(half)) * js::cos(along + turn),
            tip.y + (reach / js::cos(half)) * js::sin(along + turn),
        )
    };
    let body = outline(a, -BODY_BACK, BODY_FRONT, BODY_WIDTH, BODY_HEIGHT);
    let lens = outline(a, BODY_FRONT, BODY_FRONT + LENS_LENGTH, 2.0 * LENS_RADIUS, 2.0 * LENS_RADIUS);
    let field = if reach > 0.0 { Some([tip, ray(-half), ray(half)]) } else { None };
    (stand_outlines, stand_lines, body, lens, field)
}

/** cameraPlan(pan, tilt, roll, height, stand, across, reach): module 30, op 3001. */
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => {
            let a = Aim {
                pan: num_arg(input.at(0), "the pan")?,
                tilt: num_arg(input.at(1), "the tilt")?,
                roll: num_arg(input.at(2), "the roll")?,
                height: num_arg(input.at(3), "the height")?,
            };
            let stand = code_in(input.at(4), "the stand", 2.0)?;
            let across = num_arg(input.at(5), "the field's angle")?;
            let reach = num_arg(input.at(6), "the field's reach")?;
            let (stand_outlines, stand_lines, body, lens, field) = camera_plan(a, stand, across, reach);
            let mut out: Vec<f64> = vec![stand_outlines.len() as f64];
            for o in &stand_outlines {
                out.push(o.len() as f64);
                for p in o {
                    out.extend([p.x, p.y]);
                }
            }
            out.push(stand_lines.len() as f64);
            for l in &stand_lines {
                for p in l {
                    out.extend([p.x, p.y]);
                }
            }
            for p in body.iter().chain(lens.iter()) {
                out.extend([p.x, p.y]);
            }
            match field {
                Some(f) => {
                    out.push(1.0);
                    for p in f {
                        out.extend([p.x, p.y]);
                    }
                }
                None => {
                    out.push(0.0);
                    out.extend([0.0; 6]);
                }
            }
            Ok(Value::from(out))
        }
        _ => Err(format!("no operation {own} in video_camera")),
    }
}
