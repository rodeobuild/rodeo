//! gangingShapes.ts's twoFer, step for step (the same float operations in the same order as the TypeScript body): module 29,
//! op 2901, the whole two-fer in one call. The TypeScript checks the messages first and sends the values' lengths (UTF-16,
//! as `.length`); it words the label's text and builds the drawing's objects.
//!
//! twoFer(devices, label x, label y, corner, container, value lengths, text height, corner size): devices as x, y pairs in
//! one list, the label's point, corner (0 square, 1 arc, 2 bezier), container (1 or 0), the lengths of the values written
//! on the label (none when the label is off), the text height and the corner size. Output: the line count, each line's
//! point count, the lines' points (x, y), the circle count, each circle's centre and radius (x, y, r), then the label
//! count and each label's point (x, y). Where the TypeScript would throw (a stack of devices in one column with no label),
//! the module hands it to the TypeScript.

use std::f64::consts::PI;

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

use crate::cable_shapes::{code_in, flag, flat_points};
use crate::detail::{finite, num_arg, P};

/** markerShapes' CHAR_WIDTH */
const CHAR_WIDTH: f64 = 0.6;
/** points along a rounded or curved corner */
const CORNER_STEPS: usize = 8;
/** a container's radius against its text's height, at least */
const CONTAINER_SHARE: f64 = 0.9;
const EPS: f64 = 1e-9;

fn at(x: f64, y: f64) -> P {
    P { x, y }
}

/** The gang's settings the drawing needs. */
struct Gang {
    corner: u8,
    container: bool,
    text_height: f64,
    corner_size: f64,
}

/** labelReach(text, g): how far the label reaches either side of its point, for a text `len` UTF-16 units long. */
fn label_reach(len: f64, g: &Gang) -> f64 {
    let half = (len * CHAR_WIDTH * g.text_height) / 2.0;
    if g.container {
        js::max(g.text_height * CONTAINER_SHARE, half + g.text_height * 0.4)
    } else {
        half + g.text_height * 0.4
    }
}

/** corner(d, inward): a device's line into the joining line at height y, turning `inward` (+1 right, -1 left) along it. */
fn corner(d: P, inward: f64, y: f64, room: f64, g: &Gang) -> Vec<P> {
    let dy = y - d.y;
    let down = if dy > 0.0 {
        1.0
    } else if dy < 0.0 {
        -1.0
    } else {
        0.0
    };
    let c = at(d.x, y);
    let r = js::min(js::min(g.corner_size, dy.abs()), room);
    if g.corner == 0 || r <= EPS || down == 0.0 {
        return if dy.abs() > EPS { vec![d, c] } else { vec![c] };
    }
    let from = at(d.x, y - down * r);
    let to = at(d.x + inward * r, y);
    let mut pts = vec![d];
    for i in 0..=CORNER_STEPS {
        let t = i as f64 / CORNER_STEPS as f64;
        if g.corner == 1 {
            // a quarter circle about (to.x, from.y)
            let a = (t * PI) / 2.0;
            pts.push(at(d.x + inward * r * (1.0 - js::cos(a)), from.y + down * r * js::sin(a)));
        } else {
            // a quadratic curve with the corner as its control point
            let u = 1.0 - t;
            pts.push(at(
                u * u * from.x + 2.0 * u * t * c.x + t * t * to.x,
                u * u * from.y + 2.0 * u * t * c.y + t * t * to.y,
            ));
        }
    }
    pts
}

/** The part of `v` from index `start` to `end` (JS slice on a list of at most two points). */
fn slice(v: &[P], start: usize, end: usize) -> &[P] {
    let s = start.min(v.len());
    let e = end.min(v.len());
    if s < e {
        &v[s..e]
    } else {
        &[]
    }
}

/** The drawing's lines, circles (centre and radius) and the label points. */
struct Drawing {
    lines: Vec<Vec<P>>,
    circles: Vec<(P, f64)>,
    labels: Vec<P>,
}

/** twoFer(devices, label, g): the drawing, or a hand-off where the TypeScript would throw. */
fn two_fer(devices: &[P], label: P, values: &[f64], g: &Gang) -> Result<Drawing, String> {
    let y = label.y;
    let reach = if values.is_empty() { 0.0 } else { label_reach(values[0], g) };
    // the stretch of the joining line the label takes
    let gap = if values.is_empty() { None } else { Some((label.x - reach, label.x + reach)) };

    let xs: Vec<f64> = devices.iter().map(|d| d.x).collect();
    let mn = xs.iter().copied().fold(f64::INFINITY, js::min);
    let mx = xs.iter().copied().fold(f64::NEG_INFINITY, js::max);
    let li = xs.iter().position(|&x| x == mn).unwrap_or(0);
    let ri = xs.iter().position(|&x| x == mx).unwrap_or(0);
    let left = devices[li];
    let right = devices[ri];
    // an outer device turns a corner into the joining line, unless the line runs on past it to the label
    let turns_left = !(gap.is_some_and(|(_, x1)| x1 < left.x));
    let turns_right = !(gap.is_some_and(|(x0, _)| x0 > right.x)) && ri != li;
    let room = (right.x - left.x) / 2.0;

    let into = if turns_left { Some(corner(left, 1.0, y, room, g)) } else { None };
    let outof = if turns_right {
        let mut v = corner(right, -1.0, y, room, g);
        v.reverse();
        Some(v)
    } else {
        None
    };
    // the joining line from where it starts to where it ends, less the label's stretch
    let a = match &into {
        Some(v) => v[v.len() - 1].x,
        None => gap.ok_or_else(|| to_typescript("a stack of devices with no label"))?.1,
    };
    let b = match &outof {
        Some(v) => v[0].x,
        None => gap.ok_or_else(|| to_typescript("a stack of devices with no label"))?.0,
    };
    let pieces: Vec<(f64, f64)> = match gap {
        Some((x0, x1)) if x0 < b && x1 > a => vec![(a, x0), (x1, b)],
        _ => vec![(a, b)],
    };
    let level = |p: f64, q: f64| -> Vec<P> {
        if q - p > EPS {
            vec![at(p, y), at(q, y)]
        } else {
            Vec::new()
        }
    };
    let mut lines: Vec<Vec<P>> = Vec::new();
    let first = pieces[0];
    let last = pieces[pieces.len() - 1];
    if pieces.len() == 2 {
        // the device's run joins the piece it starts or ends
        let lf = level(first.0, first.1);
        let ll = level(last.0, last.1);
        match &into {
            Some(v) => {
                let mut l = v.clone();
                l.extend_from_slice(slice(&lf, 1, lf.len()));
                lines.push(l);
            }
            None => lines.push(lf.clone()),
        }
        match &outof {
            Some(v) => {
                let mut l = slice(&ll, 0, ll.len().saturating_sub(1)).to_vec();
                l.extend_from_slice(v);
                lines.push(l);
            }
            None => lines.push(ll.clone()),
        }
    } else {
        let lf = level(first.0, first.1);
        let mut l: Vec<P> = into.clone().unwrap_or_default();
        let start = if into.is_some() { 1 } else { 0 };
        let end = if outof.is_some() { lf.len().saturating_sub(1) } else { lf.len() };
        l.extend_from_slice(slice(&lf, start, end));
        if let Some(v) = &outof {
            l.extend_from_slice(v);
        }
        lines.push(l);
    }
    lines.retain(|l| l.len() >= 2);

    // the other devices: straight to the joining line, stopping at the label
    for (idx, d) in devices.iter().enumerate() {
        if (idx == li && turns_left) || (idx == ri && turns_right) {
            continue;
        }
        let mut end = y;
        if let Some((x0, x1)) = gap {
            if d.x > x0 && d.x < x1 {
                let dx = d.x - label.x;
                let rise = if g.container {
                    js::max(0.0, reach * reach - dx * dx).sqrt()
                } else {
                    g.text_height * 0.7
                };
                end = if d.y > y { y + rise } else { y - rise };
            }
        }
        if (end - d.y).abs() > EPS {
            lines.push(vec![*d, at(d.x, end)]);
        }
    }

    // the label, a second value below the first
    let mut circles = Vec::new();
    let mut labels = Vec::new();
    for (i, &len) in values.iter().enumerate() {
        let r = label_reach(len, g);
        let c = at(label.x, y - (i as f64 * 2.4) * js::max(reach, r));
        if g.container {
            circles.push((c, r));
        }
        labels.push(c);
    }
    Ok(Drawing { lines, circles, labels })
}

/** twoFer(devices, label, corner, container, value lengths, text height, corner size): module 29, op 2901. */
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => {
            let flat = input.at(0).nums().ok_or_else(|| to_typescript("the devices are not a list of numbers"))?;
            finite(&flat)?;
            let devices: Vec<P> = flat.chunks_exact(2).map(|c| at(c[0], c[1])).collect();
            let label = at(num_arg(input.at(1), "the label's x")?, num_arg(input.at(2), "the label's y")?);
            let g = Gang {
                corner: code_in(input.at(3), "the corner", 2.0)?,
                container: flag(input.at(4), "the container")?,
                text_height: num_arg(input.at(6), "the text height")?,
                corner_size: num_arg(input.at(7), "the corner size")?,
            };
            let values = input.at(5).nums().ok_or_else(|| to_typescript("the value lengths are not a list of numbers"))?;
            finite(&values)?;
            if devices.len() < 2 {
                return Err(to_typescript("fewer than two devices"));
            }
            let d = two_fer(&devices, label, &values, &g)?;
            let mut out: Vec<f64> = vec![d.lines.len() as f64];
            out.extend(d.lines.iter().map(|l| l.len() as f64));
            out.extend(flat_points(&d.lines.concat()));
            out.push(d.circles.len() as f64);
            for (c, r) in &d.circles {
                out.extend([c.x, c.y, *r]);
            }
            out.push(d.labels.len() as f64);
            out.extend(flat_points(&d.labels));
            Ok(Value::from(out))
        }
        _ => Err(format!("no operation {own} in gang_shapes")),
    }
}
