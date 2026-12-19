//! screenShapes.ts's ledScreen, step for step (the same float operations in the same order as the TypeScript body):
//! module 24, op 2401, the whole LED array in one call. The TypeScript checks the row (ledRow, its messages) and the
//! cap depth first, then sends the row's count, spacing and length; the module draws the modules and their base.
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
fn boxed(x0: f64, y0: f64, x1: f64, y1: f64) -> Vec<P> {
    vec![at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)]
}

/** arc(c, r, a0, a1, steps): the points round `c` at radius `r` from `a0` to `a1` radians. */
fn arc(c: P, r: f64, a0: f64, a1: f64, steps: usize) -> Vec<P> {
    (0..=steps)
        .map(|k| {
            let t = a0 + ((a1 - a0) * k as f64) / steps as f64;
            at(c.x + r * js::cos(t), c.y + r * js::sin(t))
        })
        .collect()
}

#[derive(Default)]
struct Drawn {
    outlines: Vec<Vec<P>>,
    lines: Vec<Vec<P>>,
    circles: Vec<(P, f64)>,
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

/** Encodes a plan's outlines, lines and circles. */
fn encode(d: &Drawn) -> Vec<f64> {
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
        _ => Err(format!("no operation {own} in screenShapes")),
    }
}
