//! siteShapes.ts's plan builders, step for step (module 18, ops 1801 to 1804): a row of parking stalls (parkingRow), a
//! column in plan (columnPlan), a pilaster in plan (pilasterPlan) and a straight stair in plan (straightStair). The float
//! operations are the TypeScript's and in the same order (Math.hypot through js::, Math.sin, Math.cos, Math.round as
//! js::round, Math.min and Math.max as js::min and js::max), so the same values to the bit.
//!
//! Each builder is one call. Its output is polylines (polyline.rs's Lines) and the plain numbers the TypeScript needs to
//! rebuild its object in the same key order. A null result is the TypeScript's null.
//!
//! pilasterPlan's steel structural part is built from stage's steelOutline in TypeScript (stage.wasm), so a steel part
//! hands the whole pilaster back (to_typescript): the TypeScript then runs pilasterPlanTs, to the same values.
//! straightStair's treads are bounded (MAX_TREADS) in both bodies: a going tiny enough to make an endless run of treads
//! is refused.

use crate::polyline::{add, dist, Lines, P};
use rodeo_format::{js, wasm::to_typescript, Value};

/// siteShapes.ts's MAX_STALLS: most stalls one parking row draws
const MAX_STALLS: f64 = 200.0;
/// siteShapes.ts's HALF_OVAL_STEPS and CORNER_STEPS
const HALF_OVAL_STEPS: usize = 32;
const CORNER_STEPS: usize = 8;
/// straightStair's most treads: a going that makes more is refused, in both bodies
const MAX_TREADS: f64 = 5000.0;

fn p(x: f64, y: f64) -> P {
    P { x, y }
}

/// siteShapes.ts's box: the rectangle from (x0, y0) to (x1, y1), anticlockwise
fn bx(x0: f64, y0: f64, x1: f64, y1: f64) -> Vec<P> {
    vec![p(x0, y0), p(x1, y0), p(x1, y1), p(x0, y1)]
}

/// siteShapes.ts's parkingRow (op 1801): a, b, width, depth, degrees. Output: the stalls' dividers (stalls + 1 of them),
/// then the head line; so the stall count is the number of lines less two.
fn parking_row(a: P, b: P, width: f64, depth: f64, degrees: f64) -> Value {
    let len = dist(a, b);
    if !(len > 0.0) || !(width > 0.0) || !(depth > 0.0) {
        return Value::Null;
    }
    let theta = (degrees * std::f64::consts::PI) / 180.0;
    let u = p((b.x - a.x) / len, (b.y - a.y) / len);
    let n = p(-u.y, u.x);
    let pitch = width / js::sin(theta);
    let along = add(p(u.x * js::cos(theta), u.y * js::cos(theta)), n, js::sin(theta));
    let reach = depth / js::sin(theta);
    let stalls = (len / pitch + 1e-9).floor();
    if !(stalls >= 1.0) || stalls > MAX_STALLS {
        return Value::Null;
    }
    let stalls_n = stalls as usize;
    let mut lines = Lines::default();
    let mut dividers: Vec<[P; 2]> = Vec::with_capacity(stalls_n + 1);
    for k in 0..=stalls_n {
        let foot = add(a, u, k as f64 * pitch);
        dividers.push([foot, add(foot, along, reach)]);
    }
    for d in &dividers {
        lines.push(d);
    }
    lines.push(&[dividers[0][1], dividers[stalls_n][1]]);
    lines.value()
}

/// siteShapes.ts's columnPlan (op 1802): round (0 or 1), width, depth. Output: the outlines, the circles (centre x, y and
/// radius, three each), then the lines.
fn column_plan(round: bool, width: f64, depth: f64) -> Value {
    if !(width > 0.0) || (!round && !(depth > 0.0)) {
        return Value::Null;
    }
    let mut outlines = Lines::default();
    let mut lines = Lines::default();
    let mut circles: Vec<f64> = Vec::new();
    if round {
        let r = width / 2.0;
        let k = r * std::f64::consts::FRAC_1_SQRT_2;
        circles.extend([0.0, 0.0, r]);
        lines.push(&[p(-k, -k), p(k, k)]);
        lines.push(&[p(-k, k), p(k, -k)]);
    } else {
        let w = width / 2.0;
        let d = depth / 2.0;
        outlines.push(&bx(-w, -d, w, d));
        lines.push(&[p(-w, -d), p(w, d)]);
        lines.push(&[p(-w, d), p(w, -d)]);
    }
    Value::Arr(vec![outlines.value(), Value::F64s(circles), lines.value()])
}

/// siteShapes.ts's pilasterFront: a shaft, base or capital `width` wide standing `depth` out, from the face round to the face
fn pilaster_front(oval: bool, width: f64, depth: f64, radius: f64) -> Vec<P> {
    let w = width / 2.0;
    if oval {
        return (0..=HALF_OVAL_STEPS)
            .map(|k| {
                let t = std::f64::consts::PI + (std::f64::consts::PI * k as f64) / HALF_OVAL_STEPS as f64;
                p(w * js::cos(t), depth * js::sin(t))
            })
            .collect();
    }
    let r = js::max(0.0, js::min(js::min(radius, w), depth));
    if !(r > 0.0) {
        return vec![p(-w, 0.0), p(-w, -depth), p(w, -depth), p(w, 0.0)];
    }
    let arc = |cx: f64, cy: f64, from: f64, out: &mut Vec<P>| {
        for k in 0..=CORNER_STEPS {
            let t = from + (std::f64::consts::PI / 2.0) * (k as f64 / CORNER_STEPS as f64);
            out.push(p(cx + r * js::cos(t), cy + r * js::sin(t)));
        }
    };
    let mut out = vec![p(-w, 0.0)];
    arc(-w + r, -depth + r, std::f64::consts::PI, &mut out);
    arc(w - r, -depth + r, 1.5 * std::f64::consts::PI, &mut out);
    out.push(p(w, 0.0));
    out
}

/// The pilaster's fields as the TypeScript's Pilaster has them (the call below reads its twenty numbers into these).
struct Pilaster {
    arch: bool,
    struct_part: bool,
    shaft_oval: bool,
    shaft_width: f64,
    shaft_depth: f64,
    shaft_radius: f64,
    base: Option<(f64, f64)>,
    capital: Option<(f64, f64)>,
    steel: bool,
    struct_oval: bool,
    struct_width: f64,
    struct_depth: f64,
    offset: P,
    rotation: f64,
    clearance: f64,
    center_mark: f64,
}

/// siteShapes.ts's pilasterStruct for a non-steel part, about the origin, grown by `grow`
fn pilaster_struct(s: &Pilaster, grow: f64) -> Vec<P> {
    let w = s.struct_width / 2.0 + grow;
    let d = s.struct_depth / 2.0 + grow;
    if s.struct_oval {
        return (0..HALF_OVAL_STEPS * 2)
            .map(|k| {
                let t = (std::f64::consts::PI * k as f64) / HALF_OVAL_STEPS as f64;
                p(w * js::cos(t), d * js::sin(t))
            })
            .collect();
    }
    bx(-w, -d, w, d)
}

/// siteShapes.ts's pilasterPlan (op 1803). Output: the outlines and the lines (each a Lines), in the TypeScript's order.
fn pilaster_plan(s: &Pilaster) -> Result<Value, String> {
    if s.arch && !(s.shaft_width > 0.0 && s.shaft_depth > 0.0) {
        return Ok(Value::Null);
    }
    let mut outlines = Lines::default();
    let mut lines = Lines::default();
    let c = js::cos(s.rotation);
    let sn = js::sin(s.rotation);
    // +y out from the wall is -y in the plan's frame
    let at = |pts: &[P]| -> Vec<P> { pts.iter().map(|q| p(s.offset.x + q.x * c - q.y * sn, -s.offset.y + q.x * sn + q.y * c)).collect() };
    if s.arch {
        for part in [s.base, s.capital].into_iter().flatten() {
            if part.0 > 0.0 && part.1 > 0.0 {
                lines.push(&pilaster_front(s.shaft_oval, part.0, part.1, 0.0));
            }
        }
        outlines.push(&pilaster_front(s.shaft_oval, s.shaft_width, s.shaft_depth, s.shaft_radius));
    }
    if s.struct_part {
        if !(s.struct_width > 0.0 && s.struct_depth > 0.0) {
            return Ok(Value::Null);
        }
        // a steel part is stage's steelOutline, built in TypeScript
        if s.steel {
            return Err(to_typescript("a steel structural part is built in TypeScript (stage's steelOutline)"));
        }
        if s.arch && s.clearance > 0.0 {
            outlines.push(&at(&pilaster_struct(s, s.clearance)));
        }
        outlines.push(&at(&pilaster_struct(s, 0.0)));
    }
    if s.center_mark > 0.0 {
        let k = s.center_mark / 2.0;
        lines.push(&at(&[p(-k, 0.0), p(k, 0.0)]));
        lines.push(&at(&[p(0.0, -k), p(0.0, k)]));
    }
    Ok(Value::Arr(vec![outlines.value(), lines.value()]))
}

/// siteShapes.ts's straightStair (op 1804): a, b, width, going, textHeight. Output: the lines (a Lines), the outline (a
/// Lines of one closed polyline), then the treads and the UP label's point and height as numbers [treads, x, y].
fn straight_stair(a: P, b: P, width: f64, going: f64, text_height: f64) -> Value {
    let len = dist(a, b);
    if !(len > 0.0) || !(width > 0.0) || !(going > 0.0) {
        return Value::Null;
    }
    let treads = js::round(len / going);
    if !(treads >= 2.0) {
        return Value::Null;
    }
    if treads > MAX_TREADS {
        return Value::Null;
    }
    let g = len / treads;
    let u = p((b.x - a.x) / len, (b.y - a.y) / len);
    let n = p(-u.y, u.x);
    let at = |s: f64, t: f64| add(add(a, u, s), n, t);
    let half = width / 2.0;
    let mut lines = Lines::default();
    let mut k = 1.0;
    while k < treads {
        lines.push(&[at(k * g, -half), at(k * g, half)]);
        k += 1.0;
    }
    // the walk line, from the first tread's middle to just short of the head, and its arrow
    let tip = at(len - g / 2.0, 0.0);
    let head = js::min(g, width / 4.0);
    lines.push(&[at(g / 2.0, 0.0), tip]);
    lines.push(&[at(len - g / 2.0 - head, head * 0.5), tip, at(len - g / 2.0 - head, -head * 0.5)]);
    // the break line: a diagonal across the run with a kink at its middle
    let mid = len / 2.0;
    let diag = |f: f64| at(mid + (f - 0.5) * 0.6 * width, (0.5 - f) * width);
    let kick = 0.1 * width;
    lines.push(&[diag(0.0), diag(0.44), add(diag(0.47), u, kick), add(diag(0.53), u, -kick), diag(0.56), diag(1.0)]);
    let mut outline = Lines::default();
    outline.push(&[at(0.0, -half), at(len, -half), at(len, half), at(0.0, half)]);
    let label = at(-text_height * 1.2, 0.0);
    Value::Arr(vec![lines.value(), outline.value(), Value::F64s(vec![treads, label.x, label.y])])
}

fn num(input: &Value, i: usize) -> Result<f64, String> {
    input.at(i).as_f64().ok_or_else(|| format!("argument {i} is a number"))
}


/// Operations 1801 to 1804, each with its numbers in the order of the TypeScript's parameters (a point is its x then y; a
/// boolean is 0 or 1). parkingRow: a.x, a.y, b.x, b.y, width, depth, degrees. columnPlan: round, width, depth.
/// pilasterPlan: use (0 arch, 1 struct, 2 both), shaftOval, shaftWidth, shaftDepth, shaftRadius, hasBase, base width,
/// base depth, hasCapital, capital width, capital depth, structType (0 concrete, 1 wood, 2 steel), structOval,
/// structWidth, structDepth, structOffset x, structOffset y, structRotation, clearance, centerMark. straightStair: a.x,
/// a.y, b.x, b.y, width, going, textHeight.
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    let n = |i: usize| num(input, i);
    let flag = |i: usize| -> Result<bool, String> { Ok(n(i)? != 0.0) };
    Ok(match own {
        1 => parking_row(p(n(0)?, n(1)?), p(n(2)?, n(3)?), n(4)?, n(5)?, n(6)?),
        2 => column_plan(flag(0)?, n(1)?, n(2)?),
        3 => {
            let use_code = n(0)?;
            let s = Pilaster {
                arch: use_code != 1.0,
                struct_part: use_code != 0.0,
                shaft_oval: flag(1)?,
                shaft_width: n(2)?,
                shaft_depth: n(3)?,
                shaft_radius: n(4)?,
                base: if flag(5)? { Some((n(6)?, n(7)?)) } else { None },
                capital: if flag(8)? { Some((n(9)?, n(10)?)) } else { None },
                steel: n(11)? == 2.0,
                struct_oval: flag(12)?,
                struct_width: n(13)?,
                struct_depth: n(14)?,
                offset: p(n(15)?, n(16)?),
                rotation: n(17)?,
                clearance: n(18)?,
                center_mark: n(19)?,
            };
            pilaster_plan(&s)?
        }
        4 => straight_stair(p(n(0)?, n(1)?), p(n(2)?, n(3)?), n(4)?, n(5)?, n(6)?),
        _ => return Err(format!("no site plan operation {own}")),
    })
}
