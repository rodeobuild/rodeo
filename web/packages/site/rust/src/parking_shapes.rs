//! parkingShapes.ts's parkingAlongPath and parkingArea, step for step (the same float operations in the same order, trigonometry,
//! Math.hypot, Math.min, Math.max and Math.round through js::, so the same values to the bit): op 1201 parkingAlongPath and
//! 1202 parkingArea. The outline and path cross as flat x, y pairs. The stall numbers and their upright angles are the
//! TypeScript's (texts); the module returns each stall's place (and, along a path, its angle), in the order the TypeScript
//! numbers them. The point-in-outline and crossing helpers are geom's, copied.
//!
//! Two bounds, the same in both bodies: a run that would hold more than MAX_STALLS spaces is refused at once (the message
//! the TypeScript gives for too many spaces anyway), and an area whose candidate spaces would take more than
//! MAX_CANDIDATES tests is refused, so a tiny stall in a long area can't stall the page.

use crate::polyline::{add, sub, P};
use rodeo_format::{js, Value};

/// parkingShapes.ts's MAX_PARKING_STALLS
const MAX_STALLS: f64 = 2000.0;
/// candidate spaces tested in an area (each row's positions both ways, times the rows)
const MAX_CANDIDATES: f64 = 2_000_000.0;

const MSG_PATH_SIZE: &str = "Draw a path of two corners or more, with Space Width and Space Length over 0.";
const MSG_SIDES: &str = "Choose Spaces on Left of Poly or Spaces on Right of Poly in Preferences.";
const MSG_NO_SPACE_PATH: &str = "No space fits along this path: draw longer runs, or set a narrower Space Width.";
const MSG_MANY_PATH: &str = "This path would hold more than 2000 spaces: set a wider Space Width.";
const MSG_AREA_OUTLINE: &str = "Draw the parking area's outline with three corners or more.";
const MSG_AREA_SIZES: &str = "Set Space Width, Space Length and a Space Angle over 0 in Preferences.";
const MSG_NOT_DEEP: &str = "The area isn't deep enough for a double row of spaces and lanes either side: draw it deeper, or set a shorter Space Length or Lane Width.";
const MSG_TOO_MANY_CANDIDATES: &str = "This area is too large for spaces this narrow: set a wider Space Width.";
const MSG_MANY_AREA: &str = "This area would hold more than 2000 spaces: set a wider Space Width.";
const MSG_NO_SPACE_AREA: &str = "No space fits inside this outline: draw it larger, or set smaller spaces in Preferences.";

fn cross(a: P, b: P) -> f64 {
    a.x * b.y - a.y * b.x
}

/// parkingShapes.ts's turn: a point turned `angle` radians
fn turn(p: P, angle: f64) -> P {
    P { x: p.x * js::cos(angle) - p.y * js::sin(angle), y: p.x * js::sin(angle) + p.y * js::cos(angle) }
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

/// geom's pointInPolygon
fn point_in_polygon(p: P, pts: &[P]) -> bool {
    let mut inside = false;
    let n = pts.len();
    let mut j = n.wrapping_sub(1);
    for i in 0..n {
        let a = pts[i];
        let b = pts[j];
        if (a.y > p.y) != (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x {
            inside = !inside;
        }
        j = i;
    }
    inside
}

/// Whether the segment from `a` to `b` crosses an edge of the outline (crossesOutline).
fn crosses_outline(a: P, b: P, outline: &[P]) -> bool {
    let d = sub(b, a);
    for i in 0..outline.len() {
        let c = outline[i];
        let e = sub(outline[(i + 1) % outline.len()], c);
        let den = cross(d, e);
        if den.abs() < 1e-12 {
            continue;
        }
        let t = cross(sub(c, a), e) / den;
        let s = cross(sub(c, a), d) / den;
        if t > 1e-9 && t < 1.0 - 1e-9 && s > 1e-9 && s < 1.0 - 1e-9 {
            return true;
        }
    }
    false
}

/// Where the level line at height `y` crosses the outline's edges, left to right (crossings).
fn crossings(outline: &[P], y: f64) -> Vec<f64> {
    let mut xs: Vec<f64> = Vec::new();
    for i in 0..outline.len() {
        let a = outline[i];
        let b = outline[(i + 1) % outline.len()];
        if (a.y > y) == (b.y > y) {
            continue;
        }
        xs.push(a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x));
    }
    js::sort_by(&mut xs, |p, q| p - q);
    xs
}

/// The along-path options: width, length, left, right.
pub(crate) fn along_path(path: &[P], closed: bool, width: f64, length: f64, left: bool, right: bool) -> Result<(Vec<Vec<P>>, Vec<(P, f64)>), &'static str> {
    let mut pts: Vec<P> = Vec::new();
    for (i, q) in path.iter().enumerate() {
        if i == 0 || q.x != path[i - 1].x || q.y != path[i - 1].y {
            pts.push(*q);
        }
    }
    if closed && pts.len() > 1 && pts[0].x == pts[pts.len() - 1].x && pts[0].y == pts[pts.len() - 1].y {
        pts.pop();
    }
    if pts.len() < 2 || !(width > 0.0 && length > 0.0) {
        return Err(MSG_PATH_SIZE);
    }
    if !left && !right {
        return Err(MSG_SIDES);
    }
    let n = pts.len();
    let ni = n as i64;
    let runs = if closed { n } else { n - 1 };
    let at = |i: i64| -> P { pts[(((i % ni) + ni) % ni) as usize] };
    // how far the path turns left (positive) or right at corner i, radians; 0 at an open path's ends
    let bend = |i: i64| -> f64 {
        if !closed && (i == 0 || i == ni - 1) {
            return 0.0;
        }
        let d0 = sub(at(i), at(i - 1));
        let d1 = sub(at(i + 1), at(i));
        js::atan2(cross(d0, d1), d0.x * d1.x + d0.y * d1.y)
    };
    let mut lines: Vec<Vec<P>> = Vec::new();
    if closed {
        let mut ring = pts.clone();
        ring.push(pts[0]);
        lines.push(ring);
    } else {
        lines.push(pts.clone());
    }
    let mut centres: Vec<(P, f64)> = Vec::new();
    for side in [1.0f64, -1.0] {
        if (side == 1.0 && !left) || (side == -1.0 && !right) {
            continue;
        }
        for r in 0..runs {
            let ri = r as i64;
            let a = at(ri);
            let b = at(ri + 1);
            let len = js::hypot(&[b.x - a.x, b.y - a.y]);
            let u = P { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
            let out = P { x: -u.y * side, y: u.x * side };
            // a corner turning towards this side brings the neighbouring run's stalls over these
            let inset = |angle: f64| -> f64 {
                if angle * side > 0.0 {
                    length * js::tan(js::min(angle.abs(), std::f64::consts::PI * 0.499) / 2.0)
                } else {
                    0.0
                }
            };
            let from = inset(bend(ri));
            let room = len - from - inset(bend(ri + 1));
            let nf = (room / width + 1e-9).floor();
            if nf < 1.0 {
                continue;
            }
            // more spaces in one run than the total allows: the total is refused the same way
            if nf > MAX_STALLS {
                return Err(MSG_MANY_PATH);
            }
            let nn = nf as usize;
            let start = from + (room - nf * width) / 2.0;
            let foot = |k: usize| add(a, u, start + k as f64 * width);
            for k in 0..=nn {
                lines.push(vec![foot(k), add(foot(k), out, length)]);
            }
            lines.push(vec![add(foot(0), out, length), add(foot(nn), out, length)]);
            for k in 0..nn {
                centres.push((add(add(foot(k), u, width / 2.0), out, length / 2.0), js::atan2(u.y, u.x)));
            }
        }
    }
    if centres.is_empty() {
        return Err(MSG_NO_SPACE_PATH);
    }
    if centres.len() as f64 > MAX_STALLS {
        return Err(MSG_MANY_PATH);
    }
    Ok((lines, centres))
}

/// One stall of an area: its row, its x along the stripe, and its centre in the rows' own terms.
struct Stall {
    row: i64,
    x: f64,
    centre: P,
}

/// The area's options: row angle, lane, width, length, space angle, stripe, numbering.
pub(crate) fn area(outline: &[P], row_deg: f64, lane: f64, width: f64, length: f64, space_deg: f64, stripe: bool, numbering: bool) -> Result<(Vec<Vec<P>>, Vec<P>), &'static str> {
    if outline.len() < 3 {
        return Err(MSG_AREA_OUTLINE);
    }
    let a = (js::min(90.0, js::max(0.0, space_deg)) * std::f64::consts::PI) / 180.0;
    if !(width > 0.0 && length > 0.0 && lane >= 0.0 && a > 0.0) {
        return Err(MSG_AREA_SIZES);
    }
    let rot = (row_deg * std::f64::consts::PI) / 180.0;
    // in the rows' own terms: stripes level, origin at the outline's first corner
    let origin = outline[0];
    let local: Vec<P> = outline.iter().map(|q| turn(sub(*q, origin), -rot)).collect();
    let ys: Vec<f64> = local.iter().map(|q| q.y).collect();
    let xs: Vec<f64> = local.iter().map(|q| q.x).collect();
    let (min_y, max_y) = (js::min_of(&ys), js::max_of(&ys));
    let (min_x, max_x) = (js::min_of(&xs), js::max_of(&xs));
    let depth = length * js::sin(a);
    let lean = length * js::cos(a);
    let pitch = width / js::sin(a);
    let module = 2.0 * depth + lane;
    let rows = ((max_y - min_y - lane) / module + 1e-9).floor();
    if rows < 1.0 {
        return Err(MSG_NOT_DEEP);
    }
    if ((max_x - min_x + 2.0 * lean) / pitch + 3.0) * rows * 2.0 > MAX_CANDIDATES {
        return Err(MSG_TOO_MANY_CANDIDATES);
    }
    let first = min_y + (max_y - min_y - (rows * module + lane)) / 2.0 + lane + depth;
    let inside = |corners: &[P; 4]| -> bool {
        corners.iter().all(|c| point_in_polygon(*c, &local))
            && (0..4).all(|i| !crosses_outline(corners[i], corners[(i + 1) % 4], &local))
            && !local.iter().any(|v| point_in_polygon(*v, corners))
    };
    let back = |pt: P| -> P { add(origin, turn(pt, rot), 1.0) };

    let mut lines: Vec<Vec<P>> = Vec::new();
    let mut stalls: Vec<Stall> = Vec::new();
    let mut dividers: std::collections::HashSet<(i64, i64, i64)> = std::collections::HashSet::new();
    for j in 0..rows as usize {
        let y = first + (j as f64) * module;
        let mut kept = 0usize;
        // the upper row leans forward from the stripe, the lower one back, so each divider is one line through it
        for up in [1.0f64, -1.0] {
            let reach = P { x: up * lean, y: up * depth };
            let mut k = ((min_x - lean - min_x) / pitch).floor() as i64 - 1;
            while min_x + (k as f64) * pitch <= max_x + lean {
                let x0 = min_x + (k as f64) * pitch;
                let corners = [
                    P { x: x0, y },
                    P { x: x0 + pitch, y },
                    add(P { x: x0 + pitch, y }, reach, 1.0),
                    add(P { x: x0, y }, reach, 1.0),
                ];
                if !inside(&corners) {
                    k += 1;
                    continue;
                }
                kept += 1;
                stalls.push(Stall { row: 2 * j as i64 + if up == 1.0 { 1 } else { 0 }, x: x0, centre: add(P { x: x0 + pitch / 2.0, y }, reach, 0.5) });
                for xd in [x0, x0 + pitch] {
                    let key = (j as i64, up as i64, js::round(xd * 1000.0) as i64);
                    if !dividers.insert(key) {
                        continue;
                    }
                    lines.push(vec![back(P { x: xd, y }), back(add(P { x: xd, y }, reach, 1.0))]);
                }
                if stalls.len() as f64 > MAX_STALLS {
                    return Err(MSG_MANY_AREA);
                }
                k += 1;
            }
        }
        if stripe && kept > 0 {
            let cuts = crossings(&local, y);
            let mut i = 0;
            while i + 1 < cuts.len() {
                lines.push(vec![back(P { x: cuts[i], y }), back(P { x: cuts[i + 1], y })]);
                i += 2;
            }
        }
    }
    if stalls.is_empty() {
        return Err(MSG_NO_SPACE_AREA);
    }
    if numbering {
        // top row first, each left to right
        stalls.sort_by(|s, t| {
            let by_row = t.row.cmp(&s.row);
            if by_row != std::cmp::Ordering::Equal {
                return by_row;
            }
            let d = s.x - t.x;
            if d < 0.0 {
                std::cmp::Ordering::Less
            } else if d > 0.0 {
                std::cmp::Ordering::Greater
            } else {
                std::cmp::Ordering::Equal
            }
        });
    }
    Ok((lines, stalls.iter().map(|s| back(s.centre)).collect()))
}

fn error(msg: &str) -> Value {
    Value::Arr(vec![Value::Num(1.0), Value::Str(msg.to_string())])
}

fn num(input: &Value, i: usize) -> Result<f64, String> {
    input.at(i).as_f64().ok_or_else(|| format!("argument {i} is a number"))
}

fn pairs(v: &Value) -> Result<Vec<P>, String> {
    let f = match v {
        Value::F64s(f) => f,
        _ => return Err("the points must be a Float64Array".into()),
    };
    if f.len() % 2 != 0 {
        return Err("the points come in pairs".into());
    }
    if f.iter().any(|x| !x.is_finite()) {
        return Err("a parking point is not finite".into());
    }
    Ok(f.chunks_exact(2).map(|c| P { x: c[0], y: c[1] }).collect())
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => {
            let path = pairs(input.at(0))?;
            let closed = num(input, 1)? != 0.0;
            let (width, length) = (num(input, 2)?, num(input, 3)?);
            let (left, right) = (num(input, 4)? != 0.0, num(input, 5)? != 0.0);
            Ok(match along_path(&path, closed, width, length, left, right) {
                Ok((lines, centres)) => {
                    let mut l = Lines::default();
                    for ring in &lines {
                        l.push(ring);
                    }
                    let flat: Vec<f64> = centres.iter().flat_map(|(c, a)| [c.x, c.y, *a]).collect();
                    Value::Arr(vec![Value::Num(0.0), l.value(), Value::F64s(flat)])
                }
                Err(msg) => error(msg),
            })
        }
        2 => {
            let outline = pairs(input.at(0))?;
            let (row, lane, width, length, space) = (num(input, 1)?, num(input, 2)?, num(input, 3)?, num(input, 4)?, num(input, 5)?);
            let (stripe, numbering) = (num(input, 6)? != 0.0, num(input, 7)? != 0.0);
            Ok(match area(&outline, row, lane, width, length, space, stripe, numbering) {
                Ok((lines, centres)) => {
                    let mut l = Lines::default();
                    for ring in &lines {
                        l.push(ring);
                    }
                    let flat: Vec<f64> = centres.iter().flat_map(|c| [c.x, c.y]).collect();
                    Value::Arr(vec![Value::Num(0.0), l.value(), Value::F64s(flat)])
                }
                Err(msg) => error(msg),
            })
        }
        _ => Err(format!("no parking operation {own}")),
    }
}
