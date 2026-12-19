//! curbShapes.ts's curb, step for step (the same float operations in the same order, the trigonometry and Math.hypot through
//! js::, Math.max and Math.min as the engine's (NaN stays NaN), so the same values to the bit): op 801 curb. The path crosses
//! as a flat list of x, y pairs; the options as one flat list of numbers in the order curbShapes.ts's curbOpts writes them
//! (enums as small integers, booleans as 0 or 1). The offsets are geom's offsetPolyline (polyline.rs).
//!
//! The result is `[1, message]` when the curb can't be drawn as set, or `[0, lines, outlines, back, dashed]` otherwise, each
//! a list of polylines as `[flat, lengths]` (a flat list of x, y pairs and the number of points in each).

use crate::polyline::{add, dist, offset_polyline, P};
use rodeo_format::Value;

/// curbShapes.ts's EPS
const EPS: f64 = 1e-6;
/// most joints one curb draws
const MAX_CURB_JOINTS: f64 = 5000.0;

/// Math.max and Math.min: NaN wins, as in the engine
fn js_max(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else if b > a {
        b
    } else {
        a
    }
}

fn js_min(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else if b < a {
        b
    } else {
        a
    }
}

/// A list of polylines, kept as one flat list of x, y pairs and the number of points in each.
#[derive(Default)]
struct Lines {
    flat: Vec<f64>,
    counts: Vec<f64>,
}

impl Lines {
    fn push(&mut self, pts: &[P]) {
        for p in pts {
            self.flat.push(p.x);
            self.flat.push(p.y);
        }
        self.counts.push(pts.len() as f64);
    }

    fn value(&self) -> Value {
        Value::Arr(vec![Value::F64s(self.flat.clone()), Value::Nums(self.counts.clone())])
    }
}

/// A curb's options, read from the flat list.
struct Opts {
    draw: u32,
    side_left: bool,
    width: f64,
    unit_length: f64,
    joint: f64,
    foundation: bool,
    front_overhang: f64,
    back_overhang: f64,
}

fn opts_of(n: &[f64]) -> Result<Opts, String> {
    if n.len() != 8 {
        return Err("the curb's options come as 8 numbers".into());
    }
    Ok(Opts {
        draw: n[0] as u32,
        side_left: n[1] == 0.0,
        width: n[2],
        unit_length: n[3],
        joint: n[4],
        foundation: n[5] != 0.0,
        front_overhang: n[6],
        back_overhang: n[7],
    })
}

fn error(msg: &str) -> Value {
    Value::Arr(vec![Value::Num(1.0), Value::Str(msg.to_string())])
}

/// the closed ring's first point again at the end, or the polyline as it is
fn ring(pts: &[P], closed: bool) -> Vec<P> {
    if closed {
        let mut v = pts.to_vec();
        v.push(pts[0]);
        v
    } else {
        pts.to_vec()
    }
}

/// curb(path, closed, c): the plan, or the message the TypeScript returns instead (the option checks are done there).
pub fn curb(path: &[P], closed: bool, c: &Opts) -> Value {
    let front = match offset_polyline(path, closed, 0.0) {
        Some(f) if f.len() >= 2 => f,
        _ => return error("Draw a curb longer than 0."),
    };
    let mut lines = Lines::default();
    let mut outlines = Lines::default();
    let mut back_out = Lines::default();
    let mut dashed = Lines::default();
    let plan = |lines: &Lines, outlines: &Lines, back: &Lines, dashed: &Lines| {
        Value::Arr(vec![Value::Num(0.0), lines.value(), outlines.value(), back.value(), dashed.value()])
    };
    if c.draw == 0 {
        lines.push(&ring(&front, closed));
        return plan(&lines, &outlines, &back_out, &dashed);
    }
    // offsetPolyline's positive side is the left
    let toward = if c.side_left { 1.0 } else { -1.0 };
    let back = match offset_polyline(&front, closed, toward * c.width) {
        Some(b) if b.len() == front.len() => b,
        _ => return error("The curb is too wide for the path's corners: set a narrower curb or draw longer segments."),
    };
    if c.draw == 1 {
        lines.push(&ring(&front, closed));
        back_out.push(&ring(&back, closed));
        return plan(&lines, &outlines, &back_out, &dashed);
    }

    if closed {
        lines.push(&ring(&front, closed));
        lines.push(&ring(&back, closed));
    } else {
        let mut o = front.clone();
        o.extend(back.iter().rev().copied());
        outlines.push(&o);
    }
    let n = front.len();
    // the mitres where pieces meet
    for i in (if closed { 0 } else { 1 })..(if closed { n } else { n - 1 }) {
        lines.push(&[front[i], back[i]]);
    }
    // joints across each piece
    let mut joints = 0.0_f64;
    if c.unit_length > 0.0 {
        for i in 0..(if closed { n } else { n - 1 }) {
            let a = front[i];
            let b = front[(i + 1) % n];
            let len = dist(a, b);
            if !(len > EPS) {
                continue;
            }
            let u = P { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
            let across = P { x: -u.y * toward, y: u.x * toward };
            // where the back edge's ends fall along the piece: joints before or after them would cross a mitre
            let start = js_max(0.0, (back[i].x - a.x) * u.x + (back[i].y - a.y) * u.y);
            let end = js_min(len, (back[(i + 1) % n].x - a.x) * u.x + (back[(i + 1) % n].y - a.y) * u.y);
            let pitch = c.unit_length + c.joint;
            let mut s = c.unit_length + c.joint / 2.0;
            while s < len - EPS {
                if s - c.joint / 2.0 < start + EPS || s + c.joint / 2.0 > end - EPS {
                    s += pitch;
                    continue;
                }
                joints += 1.0;
                if joints > MAX_CURB_JOINTS {
                    return error("A curb draws at most 5000 joints: set longer units or draw a shorter curb.");
                }
                let ats = if c.joint > 0.0 { [s - c.joint / 2.0, s + c.joint / 2.0].to_vec() } else { [s].to_vec() };
                for at in ats {
                    let p = add(a, u, at);
                    lines.push(&[p, add(p, across, c.width)]);
                }
                s += pitch;
            }
        }
    }
    if c.foundation && c.front_overhang + c.back_overhang > 0.0 {
        let near = offset_polyline(&front, closed, (-toward) * c.front_overhang);
        let far = offset_polyline(&front, closed, toward * (c.width + c.back_overhang));
        let (near, far) = match (near, far) {
            (Some(n), Some(f)) => (n, f),
            _ => return error("The foundation is too wide for the path's corners: set smaller overhangs."),
        };
        if closed {
            dashed.push(&ring(&near, closed));
            dashed.push(&ring(&far, closed));
        } else {
            let mut d = near.clone();
            d.extend(far.iter().rev().copied());
            d.push(near[0]);
            dashed.push(&d);
        }
    }
    plan(&lines, &outlines, &back_out, &dashed)
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => {
            let path = match input.at(0) {
                Value::F64s(f) => f,
                _ => return Err("the path must be a Float64Array".into()),
            };
            if path.len() % 2 != 0 {
                return Err("the path comes in pairs".into());
            }
            if path.iter().any(|v| !v.is_finite()) {
                return Err("a curb point is not finite".into());
            }
            let pts: Vec<P> = path.chunks_exact(2).map(|c| P { x: c[0], y: c[1] }).collect();
            let closed = input.at(1).as_f64().ok_or("closed is a number")? != 0.0;
            let nums = input.at(2).nums().ok_or("the options are a number list")?;
            if !nums.iter().all(|v| v.is_finite()) {
                return Err("a curb option is not finite".into());
            }
            Ok(curb(&pts, closed, &opts_of(&nums)?))
        }
        _ => Err(format!("no curb operation {own}")),
    }
}
