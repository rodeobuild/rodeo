//! detailShapes.ts's shapes, step for step (the same float operations in the same order as the TypeScript's bodies, which
//! run without stage.wasm as breakLineTs and so on): module 0, ops 1 to 99. Op 1 breakLine, 2 battLoops, 3 rigidInsulation,
//! 6 placed, 7 unitCourses, 11 plantRow.
//!
//! A point is [x, y]. An insulation side is 0 for left, 1 for centre and 2 for right. A number that is not finite, or a run
//! too long to build (battLoops past 1e7 points, unitCourses past its cap is a plain null as the TypeScript gives), is handed
//! to the TypeScript (to_typescript).

use std::f64::consts::PI;

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

/// Battery loops per unit thickness: how far each one runs along the band.
const BATT_PITCH: f64 = 0.5;
/// Points along each loop.
const LOOP_STEPS: f64 = 24.0;
/// Most points one batt run may take before it is handed to the TypeScript.
const MAX_BATT_POINTS: f64 = 1e7;
/// Most units one line lays (MAX_UNITS in detailShapes.ts).
const MAX_UNITS: f64 = 2000.0;
/// Most plants one row lays (MAX_PLANTS in detailShapes.ts).
const MAX_PLANTS: f64 = 500.0;
/// Most stripes a rigid insulation band can take before it is handed to the TypeScript.
const MAX_STRIPES: f64 = 1e6;

#[derive(Clone, Copy)]
pub struct P {
    pub x: f64,
    pub y: f64,
}

pub fn pt_value(p: P) -> Value {
    Value::from(Obj::new().set("x", p.x).set("y", p.y))
}

pub fn pts_value(ps: &[P]) -> Value {
    Value::Arr(ps.iter().map(|&p| pt_value(p)).collect())
}

/// The point from its [x, y] (both finite, or handed to the TypeScript).
pub fn pt_arg(v: &Value) -> Result<P, String> {
    let n = v.nums().ok_or("a point is two numbers")?;
    if n.len() != 2 {
        return Err("a point is two numbers".into());
    }
    finite(&n)?;
    Ok(P { x: n[0], y: n[1] })
}

/// A list of points, each an [x, y].
pub fn pts_arg(v: &Value) -> Result<Vec<P>, String> {
    match v {
        Value::Arr(items) => items.iter().map(pt_arg).collect(),
        _ => Err("the points are a list".into()),
    }
}

pub fn num_arg(v: &Value, what: &str) -> Result<f64, String> {
    let x = v.as_f64().ok_or_else(|| format!("{what} is a number"))?;
    finite(&[x])?;
    Ok(x)
}

/// Hands a number that is not finite to the TypeScript.
pub fn finite(xs: &[f64]) -> Result<(), String> {
    if xs.iter().all(|x| x.is_finite()) {
        Ok(())
    } else {
        Err(to_typescript("a number that is not finite"))
    }
}

/// Math.hypot(a.x - b.x, a.y - b.y): the engine's own hypot.
pub fn dist(a: P, b: P) -> f64 {
    js::hypot2(a.x - b.x, a.y - b.y)
}

struct Band {
    len: f64,
    u: P,
    n: P,
    off: f64,
}

/// band: a band `thickness` thick beside the line from a to b, on its side (0 left, 1 centre, 2 right).
fn band(a: P, b: P, thickness: f64, side: u32) -> Option<Band> {
    let len = dist(a, b);
    if !(thickness > 0.0) || len < thickness / 4.0 {
        return None;
    }
    let u = P { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
    let off = if side == 0 {
        thickness / 2.0
    } else if side == 2 {
        -thickness / 2.0
    } else {
        0.0
    };
    Some(Band { len, u, n: P { x: -u.y, y: u.x }, off })
}

/// frame: a line's length and a point at (s along, t across) it, from a (its direction is (1, 0) when it has no length).
struct Frame {
    len: f64,
    u: P,
    a: P,
}

impl Frame {
    fn at(&self, s: f64, t: f64) -> P {
        P { x: self.a.x + self.u.x * s - self.u.y * t, y: self.a.y + self.u.y * s + self.u.x * t }
    }
}

fn frame(a: P, b: P) -> Frame {
    let len = dist(a, b);
    let u = if len > 0.0 { P { x: (b.x - a.x) / len, y: (b.y - a.y) / len } } else { P { x: 1.0, y: 0.0 } };
    Frame { len, u, a }
}

/// op 1: breakLine. The line from a to b with a zigzag break `size` high at its middle; null when too short for one.
pub fn break_line(a: P, b: P, size: f64) -> Option<Vec<P>> {
    let len = dist(a, b);
    if !(size > 0.0) || len < size {
        return None;
    }
    let u = P { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
    let n = P { x: -u.y, y: u.x };
    let m = P { x: (a.x + b.x) / 2.0, y: (a.y + b.y) / 2.0 };
    // the zigzag is as wide as it is high, kept small on a short line
    let h = js::min(size, len / 6.0);
    let at = |s: f64, t: f64| P { x: m.x + u.x * s + n.x * t, y: m.y + u.y * s + n.y * t };
    Some(vec![a, at(-h / 2.0, 0.0), at(-h / 6.0, h), at(h / 6.0, -h), at(h / 2.0, 0.0), b])
}

/// op 2: battLoops. A batt's loops along the line from a to b: a prolate cycloid touching both faces of a band `thickness`
/// thick, a whole number of loops long. Null when the band is too thin or short, or no curve spans the line.
pub fn batt_loops(a: P, b: P, thickness: f64, side: u32) -> Result<Option<Vec<P>>, String> {
    let f = match band(a, b, thickness, side) {
        Some(f) => f,
        None => return Ok(None),
    };
    let r = thickness / 2.0;
    let loops = js::max(1.0, js::round(f.len / (thickness * BATT_PITCH)));
    if loops * LOOP_STEPS > MAX_BATT_POINTS {
        return Err(to_typescript("a batt run past the module's points"));
    }
    // k, the advance per radian, so that the curve spans the line
    let mut k = f.len / (2.0 * PI * loops);
    let mut i = 0;
    while i < 8 && k < r {
        let th = js::acos(k / r);
        k = js::max(0.0, (f.len - 2.0 * r * js::sin(th)) / (2.0 * PI * loops - 2.0 * th));
        i += 1;
    }
    if !(k > 0.0) || k >= r {
        return Ok(None);
    }
    let th0 = js::acos(k / r);
    let s0 = k * th0 - r * js::sin(th0);
    let end = 2.0 * PI * loops - th0;
    let n = loops * LOOP_STEPS;
    let count = n as usize;
    let mut pts = Vec::with_capacity(count + 1);
    for i in 0..=count {
        let th = th0 + ((end - th0) * (i as f64)) / n;
        let s = k * th - r * js::sin(th) - s0;
        let t = f.off - r * js::cos(th);
        pts.push(P { x: a.x + f.u.x * s + f.n.x * t, y: a.y + f.u.y * s + f.n.y * t });
    }
    Ok(Some(pts))
}

/// op 3: rigidInsulation. The band's outline, and two zigzags between its faces that cross into a row of Xs; null when the
/// band is too thin or short.
pub fn rigid_insulation(a: P, b: P, thickness: f64, side: u32) -> Result<Option<(Vec<P>, Vec<Vec<P>>)>, String> {
    let f = match band(a, b, thickness, side) {
        Some(f) => f,
        None => return Ok(None),
    };
    let at = |s: f64, t: f64| P { x: a.x + f.u.x * s + f.n.x * (f.off + t), y: a.y + f.u.y * s + f.n.y * (f.off + t) };
    let r = thickness / 2.0;
    let outline = vec![at(0.0, -r), at(f.len, -r), at(f.len, r), at(0.0, r)];
    let steps = js::max(1.0, js::round(f.len / thickness));
    if steps > MAX_STRIPES {
        return Err(to_typescript("a rigid insulation run past the module's stripes"));
    }
    let pitch = f.len / steps;
    let zig = |phase: usize| -> Vec<P> {
        (0..=(steps as usize))
            .map(|k| at((k as f64) * pitch, if (k + phase) % 2 == 0 { -r } else { r }))
            .collect()
    };
    Ok(Some((outline, vec![zig(0), zig(1)])))
}

/// op 6: placed. Points turned by `angle` (radians) about the origin and moved to `at`.
pub fn placed(pts: &[P], at: P, angle: f64) -> Vec<P> {
    let c = js::cos(angle);
    let s = js::sin(angle);
    pts.iter().map(|p| P { x: at.x + p.x * c - p.y * s, y: at.y + p.x * s + p.y * c }).collect()
}

/// op 7: unitCourses. Units laid in courses along the line from a to b (stretcher bond, cut at the ends); null when the
/// line is shorter than a joint, the sizes are not positive, or the run would take more than MAX_UNITS.
pub fn unit_courses(a: P, b: P, length: f64, height: f64, joint: f64, courses_in: f64) -> Option<Vec<Vec<P>>> {
    let len = dist(a, b);
    if !(length > 0.0 && height > 0.0 && joint >= 0.0 && courses_in >= 1.0) || len <= joint {
        return None;
    }
    let pitch = length + joint;
    let courses = courses_in.floor();
    if (len / pitch + 1.0).ceil() * courses > MAX_UNITS {
        return None;
    }
    let u = P { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
    let n = P { x: -u.y, y: u.x };
    let at = |s: f64, t: f64| P { x: a.x + u.x * s + n.x * t, y: a.y + u.y * s + n.y * t };
    let mut units: Vec<Vec<P>> = Vec::new();
    let mut k = 0.0;
    while k < courses {
        let t0 = k * (height + joint);
        let t1 = t0 + height;
        let odd = (k as u64) % 2 == 1;
        let mut s = if odd { -pitch / 2.0 } else { 0.0 };
        while s < len {
            let s0 = js::max(0.0, s);
            let s1 = js::min(len, s + length);
            // a sliver under a joint's width isn't laid
            if !(s1 - s0 < js::max(joint, 1e-6)) {
                units.push(vec![at(s0, t0), at(s1, t0), at(s1, t1), at(s0, t1)]);
            }
            s += pitch;
        }
        k += 1.0;
    }
    if units.is_empty() {
        None
    } else {
        Some(units)
    }
}

/// op 11: plantRow. Plants along the line from a to b, `spacing` apart; null when the spacing is not positive or there
/// would be more than MAX_PLANTS.
pub fn plant_row(a: P, b: P, spacing: f64) -> Option<Vec<P>> {
    let f = frame(a, b);
    if !(spacing > 0.0) {
        return None;
    }
    let n = (f.len / spacing + 1e-9).floor() + 1.0;
    if n > MAX_PLANTS {
        return None;
    }
    Some((0..(n as usize)).map(|k| f.at((k as f64) * spacing, 0.0)).collect())
}

/// Each detail op takes and gives the values the TypeScript wrappers pass: points as [x, y], numbers, and a side as 0 to 2.
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // breakLine(a, b, size)
        1 => {
            let a = pt_arg(input.at(0))?;
            let b = pt_arg(input.at(1))?;
            let size = num_arg(input.at(2), "the size")?;
            Ok(match break_line(a, b, size) {
                Some(pts) => pts_value(&pts),
                None => Value::Null,
            })
        }
        // battLoops(a, b, thickness, side)
        2 => {
            let a = pt_arg(input.at(0))?;
            let b = pt_arg(input.at(1))?;
            let thickness = num_arg(input.at(2), "the thickness")?;
            let side = num_arg(input.at(3), "the side")? as u32;
            Ok(match batt_loops(a, b, thickness, side)? {
                Some(pts) => pts_value(&pts),
                None => Value::Null,
            })
        }
        // rigidInsulation(a, b, thickness, side)
        3 => {
            let a = pt_arg(input.at(0))?;
            let b = pt_arg(input.at(1))?;
            let thickness = num_arg(input.at(2), "the thickness")?;
            let side = num_arg(input.at(3), "the side")? as u32;
            Ok(match rigid_insulation(a, b, thickness, side)? {
                Some((outline, crosses)) => Value::from(
                    Obj::new()
                        .set("outline", pts_value(&outline))
                        .set("crosses", Value::Arr(crosses.iter().map(|c| pts_value(c)).collect())),
                ),
                None => Value::Null,
            })
        }
        // placed(flat, at, angle): the points cross as one flat [x0, y0, x1, y1, ...] list (a Float64Array) and come
        // back the same way, so a call costs two bulk copies rather than an object per point.
        6 => {
            let flat = input.at(0).nums().ok_or("the points are a flat list of numbers")?;
            if flat.len() % 2 != 0 {
                return Err("the points are a flat list of x, y pairs".into());
            }
            finite(&flat)?;
            let pts: Vec<P> = flat.chunks_exact(2).map(|c| P { x: c[0], y: c[1] }).collect();
            let at = pt_arg(input.at(1))?;
            let angle = num_arg(input.at(2), "the angle")?;
            let out = placed(&pts, at, angle);
            let mut back = Vec::with_capacity(out.len() * 2);
            for p in out {
                back.push(p.x);
                back.push(p.y);
            }
            Ok(Value::F64s(back))
        }
        // unitCourses(a, b, length, height, joint, courses)
        7 => {
            let a = pt_arg(input.at(0))?;
            let b = pt_arg(input.at(1))?;
            let length = num_arg(input.at(2), "the length")?;
            let height = num_arg(input.at(3), "the height")?;
            let joint = num_arg(input.at(4), "the joint")?;
            let courses = num_arg(input.at(5), "the courses")?;
            // the units come back as one flat list, eight numbers (four corners) a unit, so a wall costs one bulk copy
            // rather than an object per corner
            Ok(match unit_courses(a, b, length, height, joint, courses) {
                Some(units) => {
                    let mut flat = Vec::with_capacity(units.len() * 8);
                    for u in &units {
                        for p in u {
                            flat.push(p.x);
                            flat.push(p.y);
                        }
                    }
                    Value::F64s(flat)
                }
                None => Value::Null,
            })
        }
        // plantRow(a, b, spacing)
        11 => {
            let a = pt_arg(input.at(0))?;
            let b = pt_arg(input.at(1))?;
            let spacing = num_arg(input.at(2), "the spacing")?;
            Ok(match plant_row(a, b, spacing) {
                Some(pts) => pts_value(&pts),
                None => Value::Null,
            })
        }
        _ => Err(format!("no operation {own}")),
    }
}
