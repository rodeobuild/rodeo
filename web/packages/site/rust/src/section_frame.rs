//! The ground section's frame (packages/site/src/studies/groundSection.ts's sectionFrameTs), module 38, op 3801: the water
//! table's line and its mark, the tree beside the building, the building's outline, its foundation blocks and the toe, the
//! horizontal scale bar, and the depth scale's ticks. The surface is surfaceAt (the same sines and hash as the TypeScript).
//! The strata's boundaries come from module 27 (ground_study) in TypeScript; the labels, colours and words stay in TypeScript.
//!
//! Input: one Float64Array of 19 numbers: k, width, relief, seed, water table, text size, small size, foundation kind (0
//! none, 1 footings, 2 basement, 3 piles), foundation depth, tree wanted (1 or 0), base, the surface's first y (s0), the bar
//! length, the depth step, the layers' total thickness, and four spare zeros.
//! Output: the water line's count (60 or 0) and its points; the mark's three points and its label point; the tree (flag, then
//! the trunk x0 y0 x1 y1, the crown's centre x y and radius, the four roots' segments); the building (flag, then the outline
//! x0 y0 x1 y1, the toe x y, the block count, then each block: tag (1 concrete, 2 the basement's ground) and x0 y0 x1 y1); the
//! scale bar (yb, tick length, the bar's four numbers, the three ticks' four numbers each); the depth scale (count, the axis's
//! four numbers, then each tick: y, its segment's four numbers, its label x y).

use crate::ground_study::unit;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{js, Value};

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => frame(input),
        _ => Err(format!("no operation {own} in section_frame")),
    }
}

const TWO_PI: f64 = 2.0 * std::f64::consts::PI;

/// surfaceAt: the ground surface in metres above the base reference, at x metres from the left edge.
fn surface_at(seed: f64, width: f64, relief: f64, x: f64) -> f64 {
    let u = x / width;
    let p1 = unit(seed, 11.0);
    let p2 = unit(seed, 12.0);
    let f = 0.6 * js::sin(TWO_PI * (u + p1)) + 0.4 * js::sin(TWO_PI * (2.2 * u + p2));
    relief * (0.5 + 0.5 * f)
}

fn frame(input: &Value) -> Result<Value, String> {
    let f = match input.at(0) {
        Value::F64s(f) => f,
        _ => return Err(to_typescript("the section input must be a Float64Array")),
    };
    if f.len() != 19 {
        return Err(to_typescript("the section input is the wrong length"));
    }
    let (k, wm, relief, seed) = (f[0], f[1], f[2], f[3]);
    let (wt, text, small) = (f[4], f[5], f[6]);
    let (kind, fd, tree_wanted) = (f[7], f[8], f[9] != 0.0);
    let (base, s0, bar_len, step) = (f[10], f[11], f[12], f[13]);
    let surf = |x: f64| surface_at(seed, wm, relief, x);
    let water_at = |x: f64| relief / 2.0 + 0.3 * (surf(x) - relief / 2.0) - wt;
    let mut out: Vec<f64> = Vec::with_capacity(400);

    // the water table's line (60 points) and its mark
    let water = wt > 0.0 && wt < f[14];
    if water {
        out.push(60.0);
        for i in 0..60 {
            let x = (wm * i as f64) / 59.0;
            out.push(x * k);
            out.push(water_at(x) * k);
        }
    } else {
        out.push(0.0);
    }
    let tx = wm / 3.0;
    let cx = tx * k;
    let yw = water_at(tx) * k;
    let r = js::max(1.2, text * 0.7);
    out.extend_from_slice(&[cx - r, yw, cx + r, yw, cx, yw - r * 1.4, cx, yw + r + small * 0.4]);

    // the tree, well clear of the building
    let xc = wm / 2.0;
    let gl = surf(xc);
    let bw = js::min(9.0, 0.3 * wm);
    let bx0 = xc - bw / 2.0;
    let bx1 = xc + bw / 2.0;
    let tx_tree = 0.2 * wm;
    let has_building = kind != 0.0;
    let tree_on = tree_wanted && wm >= 8.0 && wm <= 150.0 && (!has_building || tx_tree + 2.7 < bx0);
    out.push(if tree_on { 1.0 } else { 0.0 });
    if tree_on {
        let gt = surf(tx_tree);
        out.extend_from_slice(&[(tx_tree - 0.175) * k, gt * k, (tx_tree + 0.175) * k, (gt + 3.0) * k]);
        out.extend_from_slice(&[tx_tree * k, (gt + 3.0 + 2.2) * k, 2.2 * k]);
        for dx in [-1.0, -0.5, 0.5, 1.0] {
            out.extend_from_slice(&[tx_tree * k, gt * k, (tx_tree + dx) * k, (gt - 1.2) * k]);
        }
    }

    // the building: its outline, the toe of its foundation, and the foundation's blocks (tag 1 concrete, 2 the basement's ground)
    out.push(if has_building { 1.0 } else { 0.0 });
    if has_building {
        out.extend_from_slice(&[bx0 * k, gl * k, bx1 * k, (gl + 7.0) * k]);
        let xt = if kind == 3.0 { bx0 + (bw * 7.0) / 8.0 } else { bx1 };
        out.extend_from_slice(&[xt * k, (gl - fd) * k]);
        let mut blocks: Vec<[f64; 5]> = Vec::new();
        if kind == 1.0 {
            for x in [bx0, bx1] {
                blocks.push([1.0, (x - 0.6) * k, (gl - fd) * k, (x + 0.6) * k, gl * k]);
            }
        } else if kind == 2.0 {
            blocks.push([1.0, bx0 * k, (gl - fd) * k, bx1 * k, gl * k]);
            blocks.push([2.0, (bx0 + 0.4) * k, (gl - fd + 0.4) * k, (bx1 - 0.4) * k, (gl - 0.4) * k]);
        } else if kind == 3.0 {
            blocks.push([1.0, bx0 * k, (gl - 0.6) * k, bx1 * k, gl * k]);
            for i in 0..4 {
                let xp = bx0 + (bw * (i as f64 + 0.5)) / 4.0;
                blocks.push([1.0, (xp - 0.3) * k, (gl - fd) * k, (xp + 0.3) * k, (gl - 0.6) * k]);
            }
        }
        out.push(blocks.len() as f64);
        for b in &blocks {
            out.extend_from_slice(b);
        }
    }

    // the scale bar under the section, its ticks at the ends and the middle
    let yb = base - text * 2.2;
    let tk = text * 0.5;
    out.extend_from_slice(&[yb, tk, 0.0, yb, bar_len * k, yb]);
    for d in [0.0, bar_len / 2.0, bar_len] {
        out.extend_from_slice(&[d * k, yb, d * k, yb - tk]);
    }

    // the depth scale at the left edge: its ticks every `step` metres down from the surface
    let axis_x = -text * 1.2;
    let tick = text * 0.5;
    let deep = (s0 - base) / k;
    let mut ticks: Vec<f64> = Vec::new();
    let mut j = 0usize;
    while (j as f64) * step <= deep + 1e-9 {
        let d = (j as f64) * step;
        let y = s0 - d * k;
        ticks.extend_from_slice(&[y, axis_x, y, axis_x - tick, y, axis_x - tick - small * 0.6, y]);
        j += 1;
        if j > 100_000 {
            return Err(to_typescript("the depth scale has too many ticks"));
        }
    }
    out.push(j as f64);
    out.extend_from_slice(&[axis_x, s0, axis_x, base]);
    out.extend_from_slice(&ticks);
    Ok(Value::F64s(out))
}
