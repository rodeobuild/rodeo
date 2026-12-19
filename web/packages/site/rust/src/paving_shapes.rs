//! siteShapes.ts's paving, step for step (module 15): op 1501 gridLines (a grid of joints clipped to a polygon) and op 1502
//! hardscape (an outline anticlockwise, its border inside it, and the paving joints inside that). The float operations are
//! the TypeScript's and in the same order (Math.cos and Math.sin through js::, Math.floor and Math.ceil, and Math.min and
//! Math.max over the outline as the engine's, NaN included), so the same values to the bit. The offsets are geom's
//! offsetPolyline (polyline.rs).
//!
//! The outline crosses as a flat list of x, y pairs. gridLines returns null where the TypeScript does (more than MAX_JOINTS
//! lines) or else the lines as a flat list of x, y pairs, four numbers to each line. hardscape returns null, or else
//! `[outline, inner, joints, area]`: the outline and the inner outline as flat pairs (inner null without a border), the joints
//! as flat lines of four numbers, and the area. Every list is one flat Float64Array, so the TypeScript rebuilds the objects.

use crate::polyline::{add, dot, offset_polyline, signed_area, P};
use rodeo_format::{js, Value};

/// siteShapes.ts's MAX_JOINTS
const MAX_JOINTS: f64 = 4000.0;

/// siteShapes.ts's anticlockwise: the points anticlockwise, or None without area
fn anticlockwise(pts: &[P]) -> Option<Vec<P>> {
    let area = signed_area(pts);
    if !(area.abs() > 1e-9) {
        return None;
    }
    Some(if area > 0.0 { pts.to_vec() } else { pts.iter().rev().copied().collect() })
}

/// siteShapes.ts's clipLine: the pieces of the line through `p` along the unit `d` inside `poly`, in order along `d`
fn clip_line(p: P, d: P, poly: &[P]) -> Vec<(P, P)> {
    let cross = |a: P, b: P| a.x * b.y - a.y * b.x;
    let mut ts: Vec<f64> = Vec::new();
    let n = poly.len();
    for i in 0..n {
        let a = poly[i];
        let b = poly[(i + 1) % n];
        let sa = cross(d, P { x: a.x - p.x, y: a.y - p.y });
        let sb = cross(d, P { x: b.x - p.x, y: b.y - p.y });
        if (sa > 0.0) == (sb > 0.0) {
            continue;
        }
        let s = sa / (sa - sb);
        let at = P { x: a.x + (b.x - a.x) * s, y: a.y + (b.y - a.y) * s };
        ts.push(dot(P { x: at.x - p.x, y: at.y - p.y }, d));
    }
    ts.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let mut out = Vec::new();
    let mut i = 0;
    while i + 1 < ts.len() {
        if ts[i + 1] - ts[i] > 1e-9 {
            out.push((add(p, d, ts[i]), add(p, d, ts[i + 1])));
        }
        i += 2;
    }
    out
}


/// siteShapes.ts's gridLines: None where it would draw more than MAX_JOINTS lines
pub(crate) fn grid_lines(poly: &[P], width: f64, length: f64, angle: f64, origin: P) -> Option<Vec<(P, P)>> {
    if !(width > 0.0) || !(length > 0.0) || poly.len() < 3 {
        return Some(Vec::new());
    }
    let u = P { x: js::cos(angle), y: js::sin(angle) };
    let v = P { x: -u.y, y: u.x };
    let mut out: Vec<(P, P)> = Vec::new();
    // lines along `along`, at multiples of `spacing` across it from the origin
    for (along, across, spacing) in [(u, v, length), (v, u, width)] {
        let o = dot(origin, across);
        // strictly between the outline's extremes: a joint on an edge square to it would only double it
        let offs: Vec<f64> = poly.iter().map(|q| dot(*q, across) - o).collect();
        let lo = (js::min_of(&offs) / spacing + 1e-9).floor() + 1.0;
        let hi = (js::max_of(&offs) / spacing - 1e-9).ceil() - 1.0;
        if hi - lo + 1.0 > MAX_JOINTS {
            return None;
        }
        let mut k = lo;
        while k <= hi {
            let at = o + k * spacing;
            out.extend(clip_line(P { x: across.x * at, y: across.y * at }, along, poly));
            if out.len() as f64 > MAX_JOINTS {
                return None;
            }
            k += 1.0;
        }
    }
    Some(out)
}

fn flat_lines(lines: &[(P, P)]) -> Value {
    Value::F64s(lines.iter().flat_map(|(a, b)| [a.x, a.y, b.x, b.y]).collect())
}

fn flat(pts: &[P]) -> Value {
    Value::F64s(pts.iter().flat_map(|p| [p.x, p.y]).collect())
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    let poly = crate::points2(input.at(0))?;
    let poly: Vec<P> = poly.into_iter().map(|[x, y]| P { x, y }).collect();
    let n = |i: usize| input.at(i).as_f64().ok_or_else(|| format!("argument {i} is a number"));
    match own {
        1 => {
            let (width, length, angle) = (n(1)?, n(2)?, n(3)?);
            let origin = P { x: n(4)?, y: n(5)? };
            Ok(match grid_lines(&poly, width, length, angle, origin) {
                Some(lines) => flat_lines(&lines),
                None => Value::Null,
            })
        }
        2 => {
            let (border, spacing, angle) = (n(1)?, n(2)?, n(3)?);
            let Some(outline) = anticlockwise(&poly) else {
                return Ok(Value::Null);
            };
            // the left of an anticlockwise outline's edges is inside it
            let inner = if border > 0.0 { offset_polyline(&outline, true, border) } else { None };
            if border > 0.0 {
                match &inner {
                    Some(pts) if !(signed_area(pts) <= 0.0) => {}
                    _ => return Ok(Value::Null),
                }
            }
            let base: &[P] = match &inner {
                Some(pts) => pts,
                None => &outline,
            };
            let Some(joints) = grid_lines(base, spacing, spacing, angle, P { x: 0.0, y: 0.0 }) else {
                return Ok(Value::Null);
            };
            let area = signed_area(&outline).abs();
            Ok(Value::Arr(vec![
                flat(&outline),
                match &inner {
                    Some(pts) => flat(pts),
                    None => Value::Null,
                },
                flat_lines(&joints),
                Value::Num(area),
            ]))
        }
        _ => Err(format!("no paving operation {own}")),
    }
}
