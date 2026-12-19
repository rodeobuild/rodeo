//! cableShapes.ts's between and cable, step for step (the same float operations in the same order as the TypeScript
//! bodies): module 26, ops 2601 and 2602, the whole stretch or the whole cable drawing in one call. The TypeScript
//! trims the label and sends its length (UTF-16, as `.length`); it writes the label's text and the cable's markers'
//! strings nowhere, the module answers the shapes only.
//!
//! between(points, closed, from, to): points as (count, then x y pairs), closed (1 or 0), from, to. Output: the stretch's
//! points as x, y pairs.
//!
//! cable(outline, parts, connector, start, end, size, text height, label length, label fill): outline as (count, x y
//! pairs), parts as (count, lengths), connector (0 none, 1 chevron, 2 tick, 3 dot), start and end markers (0 none,
//! 1 arrow, 2 dot), size, text height, the label's length (0 when blank), label fill (1 or 0). Output: the line count,
//! each line's point count, the lines' points (x, y), the filled count, each filled shape's point count, the filled
//! points (x, y), then the label (has it: 1 or 0, its x, y, its angle; zeros when none) and the box (has it: 1 or 0,
//! then its four corners x, y; zeros when none).

use std::f64::consts::PI;

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

use crate::detail::{dist, num_arg, P};

/** markerShapes' CHAR_WIDTH */
const CHAR_WIDTH: f64 = 0.6;

fn at(x: f64, y: f64) -> P {
    P { x, y }
}

/** `pts` as walked: a closed path ends back on its first point. */
fn walked(pts: &[P], closed: bool) -> Vec<P> {
    let mut w = pts.to_vec();
    if closed && pts.len() > 2 {
        w.push(pts[0]);
    }
    w
}

pub(crate) fn path_length(pts: &[P]) -> f64 {
    let mut total = 0.0;
    for i in 1..pts.len() {
        total += dist(pts[i - 1], pts[i]);
    }
    total
}

/** pointAlong(pts, d): the point d along pts (kept to its ends) and the direction it runs there. */
pub(crate) fn point_along(pts: &[P], d: f64) -> (P, P) {
    let mut left = js::max(0.0, d);
    for i in 1..pts.len() {
        let len = dist(pts[i - 1], pts[i]);
        if len == 0.0 {
            continue;
        }
        let dir = at((pts[i].x - pts[i - 1].x) / len, (pts[i].y - pts[i - 1].y) / len);
        if left <= len || i == pts.len() - 1 {
            let t = js::min(left, len);
            return (at(pts[i - 1].x + dir.x * t, pts[i - 1].y + dir.y * t), dir);
        }
        left -= len;
    }
    (pts.first().copied().unwrap_or(at(0.0, 0.0)), at(1.0, 0.0))
}

/** stretch(w, from, to): w's points from `from` along it up to `to` (from <= to), both ends included. */
fn stretch(w: &[P], from: f64, to: f64) -> Vec<P> {
    let mut out = vec![point_along(w, from).0];
    let mut run = 0.0;
    for i in 1..w.len() {
        run += dist(w[i - 1], w[i]);
        if run > from && run < to {
            out.push(w[i]);
        }
    }
    out.push(point_along(w, to).0);
    out
}

/** between(pts, closed, from, to): the stretch of pts from `from` along it to `to`; round a closed path, the shorter way. */
fn between(pts: &[P], closed: bool, from: f64, to: f64) -> Vec<P> {
    let w = walked(pts, closed);
    if !closed || w.len() < 3 {
        if from <= to {
            return stretch(&w, from, to);
        }
        let mut s = stretch(&w, to, from);
        s.reverse();
        return s;
    }
    let total = path_length(&w);
    let ahead = if to >= from { to - from } else { total - from + to };
    let forward = |s: f64, e: f64| -> Vec<P> {
        if e >= s {
            stretch(&w, s, e)
        } else {
            let mut v = stretch(&w, s, total);
            v.extend(stretch(&w, 0.0, e).into_iter().skip(1));
            v
        }
    };
    if ahead <= total - ahead {
        forward(from, to)
    } else {
        let mut v = forward(to, from);
        v.reverse();
        v
    }
}

/** A dot of radius r round c: 16 points. */
fn dot(c: P, r: f64) -> Vec<P> {
    (0..16)
        .map(|i| {
            let a = (i as f64 * PI) / 8.0;
            at(c.x + r * js::cos(a), c.y + r * js::sin(a))
        })
        .collect()
}

/** The cable's settings after the TypeScript's checks. */
struct Cable {
    connector: u8,
    start: u8,
    end: u8,
    size: f64,
    text_size: f64,
    text_len: f64,
    label_fill: bool,
}

/** The label: its anchor and angle, and the box behind it when it has one. */
struct Label {
    at: P,
    angle: f64,
    box_: Option<[P; 4]>,
}

/** cable(outline, parts, c, size, textSize): the drawing's lines and filled shapes, then the label when it has one. */
fn cable(outline: &[P], parts: &[f64], c: &Cable) -> (Vec<Vec<P>>, Vec<Vec<P>>, Option<Label>) {
    let mut lines: Vec<Vec<P>> = Vec::new();
    let mut filled: Vec<Vec<P>> = Vec::new();
    let total = path_length(outline);
    let mut joint = 0.0;
    let n_joints = if parts.is_empty() { 0 } else { parts.len() - 1 };
    for part in &parts[..n_joints] {
        joint += *part;
        if joint >= total || c.connector == 0 {
            continue;
        }
        let (p, dir) = point_along(outline, joint);
        let n = at(-dir.y, dir.x);
        let h = c.size / 2.0;
        match c.connector {
            1 => lines.push(vec![
                at(p.x - dir.x * h + n.x * h, p.y - dir.y * h + n.y * h),
                p,
                at(p.x - dir.x * h - n.x * h, p.y - dir.y * h - n.y * h),
            ]),
            2 => lines.push(vec![at(p.x + n.x * h, p.y + n.y * h), at(p.x - n.x * h, p.y - n.y * h)]),
            _ => filled.push(dot(p, c.size * 0.3)),
        }
    }
    let ends: [(u8, f64, f64); 2] = [(c.start, 0.0, -1.0), (c.end, total, 1.0)];
    for (marker, along, out) in ends {
        if marker == 0 {
            continue;
        }
        let (p, dir) = point_along(outline, along);
        if marker == 2 {
            filled.push(dot(p, c.size * 0.4));
        } else {
            // the arrow's tip on the end, pointing out of the cable
            let u = at(dir.x * out, dir.y * out);
            let n = at(-u.y, u.x);
            let base = at(p.x - u.x * c.size * 1.2, p.y - u.y * c.size * 1.2);
            filled.push(vec![
                p,
                at(base.x + n.x * c.size * 0.4, base.y + n.y * c.size * 0.4),
                at(base.x - n.x * c.size * 0.4, base.y - n.y * c.size * 0.4),
            ]);
        }
    }
    let mut label = None;
    if c.text_len > 0.0 && total > 0.0 {
        let (mid, dir) = point_along(outline, total / 2.0);
        // reading left to right, or upward
        let mut angle = (js::atan2(dir.y, dir.x) * 180.0) / PI;
        if angle > 90.0 {
            angle -= 180.0;
        } else if angle <= -90.0 {
            angle += 180.0;
        }
        let along = at(js::cos((angle * PI) / 180.0), js::sin((angle * PI) / 180.0));
        let up = at(-along.y, along.x);
        // on the cable over its box, else above it
        let c0 = if c.label_fill { mid } else { at(mid.x + up.x * c.text_size * 1.1, mid.y + up.y * c.text_size * 1.1) };
        let box_ = if c.label_fill {
            let w = (c.text_len * CHAR_WIDTH * c.text_size) / 2.0 + c.text_size * 0.4;
            let h = c.text_size * 0.8;
            Some([
                at(mid.x - along.x * w - up.x * h, mid.y - along.y * w - up.y * h),
                at(mid.x + along.x * w - up.x * h, mid.y + along.y * w - up.y * h),
                at(mid.x + along.x * w + up.x * h, mid.y + along.y * w + up.y * h),
                at(mid.x - along.x * w + up.x * h, mid.y - along.y * w + up.y * h),
            ])
        } else {
            None
        };
        label = Some(Label { at: c0, angle, box_ });
    }
    (lines, filled, label)
}

/** `[count, x, y, ...]` at input i: the points, and the index after them. */
pub(crate) fn points_in(input: &Value, i: usize) -> Result<(Vec<P>, usize), String> {
    let n = num_arg(input.at(i), "the point count")? as usize;
    let mut pts = Vec::with_capacity(n);
    for k in 0..n {
        pts.push(at(num_arg(input.at(i + 1 + 2 * k), "a point x")?, num_arg(input.at(i + 2 + 2 * k), "a point y")?));
    }
    Ok((pts, i + 1 + 2 * n))
}

/** `[count, v, ...]` at input i: the numbers, and the index after them. */
pub(crate) fn numbers_in(input: &Value, i: usize) -> Result<(Vec<f64>, usize), String> {
    let n = num_arg(input.at(i), "the count")? as usize;
    let mut out = Vec::with_capacity(n);
    for k in 0..n {
        out.push(num_arg(input.at(i + 1 + k), "a number")?);
    }
    Ok((out, i + 1 + n))
}

/** A marker code: a whole number from 0 to max; anything else goes to the TypeScript. */
pub(crate) fn code_in(v: &Value, what: &str, max: f64) -> Result<u8, String> {
    let x = num_arg(v, what)?;
    if x.fract() == 0.0 && x >= 0.0 && x <= max {
        Ok(x as u8)
    } else {
        Err(to_typescript("a marker code that is not one of its options"))
    }
}

pub(crate) fn flag(v: &Value, what: &str) -> Result<bool, String> {
    Ok(num_arg(v, what)? != 0.0)
}

/** The points as x, y pairs. */
pub(crate) fn flat_points(pts: &[P]) -> Vec<f64> {
    pts.iter().flat_map(|p| [p.x, p.y]).collect()
}

/** The module's operations of this file: called by lib.rs for the ops 2601 and up. */
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // between(pts, closed, from, to)
        1 => {
            let (pts, i) = points_in(input, 0)?;
            let closed = flag(input.at(i), "closed")?;
            let from = num_arg(input.at(i + 1), "from")?;
            let to = num_arg(input.at(i + 2), "to")?;
            Ok(Value::from(flat_points(&between(&pts, closed, from, to))))
        }
        // cable(outline, parts, connector, start, end, size, textSize, label length, label fill)
        2 => {
            let (outline, i) = points_in(input, 0)?;
            let (parts, i) = numbers_in(input, i)?;
            let c = Cable {
                connector: code_in(input.at(i), "the connector", 3.0)?,
                start: code_in(input.at(i + 1), "the start marker", 2.0)?,
                end: code_in(input.at(i + 2), "the end marker", 2.0)?,
                size: num_arg(input.at(i + 3), "the size")?,
                text_size: num_arg(input.at(i + 4), "the text height")?,
                text_len: num_arg(input.at(i + 5), "the label's length")?,
                label_fill: flag(input.at(i + 6), "the label fill")?,
            };
            let (lines, filled, label) = cable(&outline, &parts, &c);
            let mut out: Vec<f64> = vec![lines.len() as f64];
            out.extend(lines.iter().map(|l| l.len() as f64));
            out.extend(flat_points(&lines.concat()));
            out.push(filled.len() as f64);
            out.extend(filled.iter().map(|f| f.len() as f64));
            out.extend(flat_points(&filled.concat()));
            match label {
                Some(l) => {
                    out.extend([1.0, l.at.x, l.at.y, l.angle]);
                    match l.box_ {
                        Some(b) => {
                            out.push(1.0);
                            out.extend(flat_points(&b));
                        }
                        None => {
                            out.push(0.0);
                            out.extend([0.0; 8]);
                        }
                    }
                }
                None => {
                    out.extend([0.0, 0.0, 0.0, 0.0, 0.0]);
                    out.extend([0.0; 8]);
                }
            }
            Ok(Value::from(out))
        }
        _ => Err(format!("no operation {own} in cableShapes")),
    }
}
