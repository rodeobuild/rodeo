//! stage/src/magicSheet.ts's layout numbers, step for step (the same float operations in the same order as the TypeScript
//! bodies, which still run without stage.wasm as dotsOfTs and so on): module 55, ops 5501 to 5504.
//!
//! The strings stay in TypeScript: the channels' labels, the systems' names and the colour words. The grouping and the
//! sorts stay too (naturalCompare is localeCompare with ICU options). The constants below are magicSheet.ts's, by name.
//!
//! - dotsOf (5501): the members' points as [x, y, channel code] each (the focus, or the hanging point), then the frame
//!   [x, y, upDeg]. Gives each channel's mean stage point [across, up], in the codes' order (first seen first).
//! - clearSpot (5502): the points flat [x, y, ...], the index, and the separation. Gives the point [x, y].
//! - boxCore (5503): the dots flat [across, up, ...], then [bubbleMm, longest label length]. Gives [diameter, r, spanA,
//!   spanU, X(0), Y(0), shift x, shift y, innerW, innerH, w, h] and then each bubble's centre [x, y] in the box.
//! - packRows (5504): the boxes flat [w, h, ...], then [pageMm, legend lines, legend line height, GAP_X, GAP_Y, title band].
//!   Gives each box's [x, y] offset, then [right, bottom].

use rodeo_format::js;
use rodeo_format::Value;
use std::f64::consts::PI;

const PAD: f64 = 4.0;
const HEAD: f64 = 7.0;
const MAP_W: f64 = 80.0;
const MAP_H: f64 = 60.0;
const MIN_MAP_H: f64 = 30.0;
const CHAR_MM: f64 = 2.6;
const CLEAR: f64 = 0.6;
const PASSES: usize = 40;
const GOLDEN: f64 = 2.399963;

/** toStage: a drawing point as (across, up) in the stage frame [x, y, upDeg] (stageFrame.ts's toStage) */
fn to_stage(frame: &[f64], x: f64, y: f64) -> (f64, f64) {
    let t = (frame[2] * PI) / 180.0;
    let ux = js::cos(t);
    let uy = js::sin(t);
    let dx = x - frame[0];
    let dy = y - frame[1];
    (dx * uy - dy * ux, dx * ux + dy * uy)
}

/** dotsOf: each channel's mean point, in the codes' order */
fn dots_of(members: &[f64], frame: &[f64]) -> Vec<f64> {
    let mut sums: Vec<(f64, f64, f64)> = Vec::new();
    for m in 0..members.len() / 3 {
        let code = members[3 * m + 2] as usize;
        let (across, up) = to_stage(frame, members[3 * m], members[3 * m + 1]);
        if code >= sums.len() {
            sums.resize(code + 1, (0.0, 0.0, 0.0));
        }
        let e = sums[code];
        sums[code] = (e.0 + across, e.1 + up, e.2 + 1.0);
    }
    sums.iter().flat_map(|e| [e.0 / e.2, e.1 / e.2]).collect()
}

/** the points as (x, y) pairs */
fn pairs(flat: &[f64]) -> Vec<(f64, f64)> {
    flat.chunks_exact(2).map(|c| (c[0], c[1])).collect()
}

/** clash: whether a point at p is nearer than sep to any point other than pos[i] */
fn clash(pos: &[(f64, f64)], i: usize, p: (f64, f64), sep: f64) -> bool {
    pos.iter().enumerate().any(|(j, q)| j != i && js::hypot(&[p.0 - q.0, p.1 - q.1]) < sep - 1e-9)
}

/** clearSpot: the first clear point round pos[i], spiralling out past the map if need be; pos[i] when none is found */
fn clear_spot(pos: &[(f64, f64)], i: usize, sep: f64) -> (f64, f64) {
    let start = pos[i];
    let step = sep / 2.0;
    for ring in 1..10000 {
        let r = ring as f64 * step;
        let steps = js::max(8.0, ((2.0 * PI * r) / step).ceil());
        let mut t = 0.0;
        while t < steps {
            let angle = (2.0 * PI * t) / steps + ring as f64 * GOLDEN;
            let p = (start.0 + r * js::cos(angle), start.1 + r * js::sin(angle));
            if !clash(pos, i, p, sep) {
                return p;
            }
            t += 1.0;
        }
    }
    start
}

fn clamp(p: &mut (f64, f64), map_w: f64, map_h: f64, r: f64) {
    p.0 = js::min(map_w - r, js::max(r, p.0));
    p.1 = js::min(map_h - r, js::max(r, p.1));
}

/** Math.min(...values) and Math.max(...values), with Infinity and -Infinity for none */
fn min_of(values: &[f64]) -> f64 {
    values.iter().fold(f64::INFINITY, |m, &x| js::min(m, x))
}

fn max_of(values: &[f64]) -> f64 {
    values.iter().fold(f64::NEG_INFINITY, |m, &x| js::max(m, x))
}

/** boxOf's numbers: the bubbles placed in the map, pushed apart, the clear spots for those left touching, and the box's size */
fn box_core(au: &[f64], bubble: f64, longest: f64) -> Vec<f64> {
    let dots = pairs(au);
    let n = dots.len();
    let a: Vec<f64> = dots.iter().map(|d| d.0).collect();
    let u: Vec<f64> = dots.iter().map(|d| d.1).collect();
    let diameter = js::max(bubble, longest * CHAR_MM);
    let r = diameter / 2.0;
    let sep = 2.0 * r + CLEAR;
    let min_a = min_of(&a);
    let min_u = min_of(&u);
    let span_a = max_of(&a) - min_a;
    let span_u = max_of(&u) - min_u;
    // the scale that fits the spread into the map; a spread under 1 mm on an axis is centred on it
    let mut k = f64::INFINITY;
    if span_a > 1.0 {
        k = js::min(k, (MAP_W - diameter) / span_a);
    }
    if span_u > 1.0 {
        k = js::min(k, (MAP_H - diameter) / span_u);
    }
    if !k.is_finite() {
        k = 1.0;
    }
    let map_w = MAP_W;
    let map_h = if span_u > 1.0 { js::max(MIN_MAP_H, span_u * k + diameter) } else { MIN_MAP_H };
    let x_of = |v: f64| if span_a > 1.0 { r + (v - min_a) * k } else { map_w / 2.0 };
    let y_of = |v: f64| if span_u > 1.0 { r + (v - min_u) * k } else { map_h / 2.0 };
    let mut pos: Vec<(f64, f64)> = (0..n).map(|i| (x_of(a[i]), y_of(u[i]))).collect();
    for p in pos.iter_mut() {
        clamp(p, map_w, map_h, r);
    }
    for _ in 0..PASSES {
        let mut touching = false;
        for i in 0..n {
            for j in (i + 1)..n {
                let dx = pos[j].0 - pos[i].0;
                let dy = pos[j].1 - pos[i].1;
                let d = js::hypot(&[dx, dy]);
                if d >= sep {
                    continue;
                }
                touching = true;
                let ux = if d < 1e-9 { js::cos(i as f64 * GOLDEN) } else { dx / d };
                let uy = if d < 1e-9 { js::sin(i as f64 * GOLDEN) } else { dy / d };
                let push = (sep - (if d < 1e-9 { 0.0 } else { d })) / 2.0;
                pos[i].0 -= ux * push;
                pos[i].1 -= uy * push;
                pos[j].0 += ux * push;
                pos[j].1 += uy * push;
            }
        }
        for p in pos.iter_mut() {
            clamp(p, map_w, map_h, r);
        }
        if !touching {
            break;
        }
    }
    // what the passes couldn't clear goes to the nearest clear spot, which may lie past the map's edge
    for i in 0..n {
        let clear = (0..n).all(|j| j == i || js::hypot(&[pos[i].0 - pos[j].0, pos[i].1 - pos[j].1]) >= sep - 1e-9);
        if !clear {
            pos[i] = clear_spot(&pos, i, sep);
        }
    }
    // the box grows to hold any bubble past the map, its origin at the bottom left of what it holds
    let low_x = min_of(&std::iter::once(0.0).chain(pos.iter().map(|p| p.0 - r)).collect::<Vec<f64>>());
    let low_y = min_of(&std::iter::once(0.0).chain(pos.iter().map(|p| p.1 - r)).collect::<Vec<f64>>());
    let shift = (-low_x, -low_y);
    let inner_w = pos.iter().fold(map_w, |m, p| js::max(m, p.0 + r + shift.0));
    let inner_h = pos.iter().fold(map_h, |m, p| js::max(m, p.1 + r + shift.1));
    let w = inner_w + 2.0 * PAD;
    let h = inner_h + HEAD + 2.0 * PAD;
    let mut out = vec![diameter, r, span_a, span_u, x_of(0.0), y_of(0.0), shift.0, shift.1, inner_w, inner_h, w, h];
    for p in &pos {
        out.push(p.0 + shift.0 + PAD);
        out.push(p.1 + shift.1 + PAD);
    }
    out
}

/** packRows: each box's offset along the rows, the rows' right and bottom edges */
fn pack_rows(boxes: &[f64], params: &[f64]) -> Vec<f64> {
    let page = params[0];
    let legend_lines = params[1];
    let legend_line = params[2];
    let gap_x = params[3];
    let gap_y = params[4];
    let title_band = params[5];
    let mut row_top = -legend_lines * legend_line - gap_y / 2.0;
    let mut cursor = 0.0;
    let mut row_h = 0.0;
    let mut right = 0.0;
    let mut bottom = row_top;
    let mut out = Vec::with_capacity(boxes.len() + 2);
    for b in boxes.chunks_exact(2) {
        let (w, h) = (b[0], b[1]);
        if cursor > 0.0 && cursor + w > page {
            row_top -= row_h + gap_y;
            cursor = 0.0;
            row_h = 0.0;
        }
        let y0 = row_top - title_band - h;
        out.extend([cursor, y0]);
        cursor += w + gap_x;
        right = js::max(right, cursor - gap_x);
        row_h = js::max(row_h, title_band + h);
        bottom = js::min(bottom, y0);
    }
    out.extend([right, bottom]);
    out
}

/** The module's operations for magicSheet.ts (module 55). */
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    let nums = |i: usize, what: &str| input.at(i).nums().ok_or_else(|| format!("the {what} are numbers"));
    match own {
        1 => {
            let members = nums(0, "members")?;
            let frame = nums(1, "frame")?;
            Ok(Value::F64s(dots_of(&members, &frame)))
        }
        2 => {
            let flat = nums(0, "points")?;
            let i = nums(1, "index")?.first().copied().unwrap_or(f64::NAN);
            let sep = nums(1, "separation")?.get(1).copied().unwrap_or(f64::NAN);
            let pos = pairs(&flat);
            let p = clear_spot(&pos, i as usize, sep);
            Ok(Value::F64s(vec![p.0, p.1]))
        }
        3 => {
            let au = nums(0, "dots")?;
            let params = nums(1, "box sizes")?;
            Ok(Value::F64s(box_core(&au, params[0], params[1])))
        }
        4 => {
            let boxes = nums(0, "boxes")?;
            let params = nums(1, "row sizes")?;
            Ok(Value::F64s(pack_rows(&boxes, &params)))
        }
        _ => Err(format!("no operation {own} in magicSheet")),
    }
}
