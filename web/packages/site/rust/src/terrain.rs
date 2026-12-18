//! terrain.ts's whole-tile and whole-grid work, step for step (the same float operations in the same order as the
//! TypeScript): op 201 decodeTerrarium (a whole RGBA tile to metres), 202 sampleGrid (the mosaic's bilinear samples at
//! many pixel positions), 203 contours (marching squares over a grid, every interval), and 204 simplifyContour (dedupe
//! and the Douglas-Peucker simplification of shapes.ts, closed loops in two halves). Float32Array stores round with
//! `as f32`; a read past an array's end is NaN, as JavaScript's undefined is in arithmetic.

use crate::{points2};
use rodeo_format::js;
use rodeo_format::{Obj, Value};
use rodeo_geom::geom::P;
use std::collections::{HashMap, VecDeque};

const EPS: f64 = 1e-9;

fn same_point(a: P, b: P, eps: f64) -> bool {
    (a.x - b.x).abs() <= eps && (a.y - b.y).abs() <= eps
}

/// shapes.ts's dedupe: each run of repeats of the same point reduced to one.
pub fn dedupe(points: &[P]) -> Vec<P> {
    let mut out: Vec<P> = Vec::new();
    for &p in points {
        let keep = match out.last() {
            None => true,
            Some(&last) => !same_point(last, p, EPS),
        };
        if keep {
            out.push(P { x: p.x, y: p.y });
        }
    }
    out
}

/// shapes.ts's simplify: Douglas-Peucker to `tol`, the ends kept.
pub fn simplify(points: &[P], tol: f64) -> Vec<P> {
    if points.len() < 3 {
        return points.iter().map(|p| P { x: p.x, y: p.y }).collect();
    }
    let n = points.len();
    let mut keep = vec![false; n];
    keep[0] = true;
    keep[n - 1] = true;
    let mut stack: Vec<(usize, usize)> = vec![(0, n - 1)];
    while let Some((a, b)) = stack.pop() {
        let pa = points[a];
        let pb = points[b];
        let dx = pb.x - pa.x;
        let dy = pb.y - pa.y;
        let len = js::hypot(&[dx, dy]);
        let mut worst: Option<usize> = None;
        let mut worst_d = tol;
        for i in (a + 1)..b {
            let p = points[i];
            let d = if len < EPS {
                js::hypot(&[p.x - pa.x, p.y - pa.y])
            } else {
                ((p.x - pa.x) * dy - (p.y - pa.y) * dx).abs() / len
            };
            if d > worst_d {
                worst_d = d;
                worst = Some(i);
            }
        }
        if let Some(w) = worst {
            keep[w] = true;
            stack.push((a, w));
            stack.push((w, b));
        }
    }
    (0..n).filter(|&i| keep[i]).map(|i| P { x: points[i].x, y: points[i].y }).collect()
}

/// terrain.ts's simplifyContour: a contour with its redundant vertices removed, a loop as two open halves.
pub fn simplify_contour(points: &[P], closed: bool, tol: f64) -> Vec<P> {
    let clean = dedupe(points);
    if !closed {
        return simplify(&clean, tol);
    }
    if clean.len() < 4 {
        return clean;
    }
    let half = clean.len() / 2;
    let a = simplify(&clean[..half + 1], tol);
    let mut second: Vec<P> = clean[half..].to_vec();
    second.push(clean[0]);
    let b = simplify(&second, tol);
    let mut out: Vec<P> = a[..a.len() - 1].to_vec();
    out.extend_from_slice(&b[..b.len() - 1]);
    out
}

/// A Float32Array read at an index: NaN where JavaScript's undefined would be (past the end, or not a whole index).
fn read_f32(data: &[f32], idx: f64) -> f64 {
    if idx.is_finite() && idx >= 0.0 && idx.fract() == 0.0 && (idx as usize) < data.len() {
        data[idx as usize] as f64
    } else {
        f64::NAN
    }
}

/// Mosaic.sample: the bilinear height at a global pixel position of a mosaic whose top left pixel is (ox, oy).
fn sample(data: &[f32], width: f64, height: f64, ox: f64, oy: f64, px: f64, py: f64) -> f64 {
    let lx = clamp(px - ox, 0.0, width - 1.0);
    let ly = clamp(py - oy, 0.0, height - 1.0);
    let x0 = lx.floor();
    let y0 = ly.floor();
    let x1 = js::min(x0 + 1.0, width - 1.0);
    let y1 = js::min(y0 + 1.0, height - 1.0);
    let fx = lx - x0;
    let fy = ly - y0;
    let a = read_f32(data, y0 * width + x0);
    let b = read_f32(data, y0 * width + x1);
    let c = read_f32(data, y1 * width + x0);
    let d = read_f32(data, y1 * width + x1);
    let top = a + (b - a) * fx;
    let bottom = c + (d - c) * fx;
    top + (bottom - top) * fy
}

fn clamp(v: f64, lo: f64, hi: f64) -> f64 {
    if v < lo {
        lo
    } else if v > hi {
        hi
    } else {
        v
    }
}

/// The lowest and highest finite values of a grid (0 and 0 when there are none), as terrain.ts's gridRange.
fn grid_range(grid: &[f64]) -> (f64, f64) {
    let mut min = f64::INFINITY;
    let mut max = f64::NEG_INFINITY;
    for &v in grid {
        if !v.is_finite() {
            continue;
        }
        if v < min {
            min = v;
        }
        if v > max {
            max = v;
        }
    }
    if min.is_finite() {
        (min, max)
    } else {
        (0.0, 0.0)
    }
}

/// A contour line: its points in grid coordinates, and whether it is a loop.
pub struct Line {
    pub points: Vec<P>,
    pub closed: bool,
}

/// The contour lines at one height, as marching squares finds them (contourAt).
fn contour_at(grid: &[f32], nx: usize, ny: usize, level: f64) -> Vec<Line> {
    let g = |i: usize| -> f64 {
        if i < grid.len() {
            grid[i] as f64
        } else {
            f64::NAN
        }
    };
    // an edge is named by the lower-left sample it starts at: horizontal edges (2k) and vertical (2k+1)
    let edge_key = |i: usize, j: usize, vertical: bool| -> u64 { ((j * nx + i) * 2 + if vertical { 1 } else { 0 }) as u64 };
    let mut at: HashMap<u64, P> = HashMap::new();
    let mut adj: HashMap<u64, Vec<usize>> = HashMap::new();
    let mut segs: Vec<(u64, u64)> = Vec::new();
    // the crossing on an edge from sample a (value va) to b (vb), at (xa, ya) and (xb, yb)
    let cross = |at: &mut HashMap<u64, P>, key: u64, va: f64, vb: f64, xa: f64, ya: f64, xb: f64, yb: f64| -> u64 {
        if !at.contains_key(&key) {
            let t = (level - va) / (vb - va);
            at.insert(key, P { x: xa + (xb - xa) * t, y: ya + (yb - ya) * t });
        }
        key
    };
    if nx >= 2 && ny >= 2 {
        for j in 0..ny - 1 {
            for i in 0..nx - 1 {
                let a = g(j * nx + i);
                let b = g(j * nx + i + 1);
                let c = g((j + 1) * nx + i + 1);
                let d = g((j + 1) * nx + i);
                if !(a.is_finite() && b.is_finite() && c.is_finite() && d.is_finite()) {
                    continue;
                }
                let idx = (if a >= level { 1 } else { 0 })
                    | (if b >= level { 2 } else { 0 })
                    | (if c >= level { 4 } else { 0 })
                    | (if d >= level { 8 } else { 0 });
                if idx == 0 || idx == 15 {
                    continue;
                }
                let bottom = |at: &mut HashMap<u64, P>| cross(at, edge_key(i, j, false), a, b, i as f64, j as f64, (i + 1) as f64, j as f64);
                let right = |at: &mut HashMap<u64, P>| cross(at, edge_key(i + 1, j, true), b, c, (i + 1) as f64, j as f64, (i + 1) as f64, (j + 1) as f64);
                let top = |at: &mut HashMap<u64, P>| cross(at, edge_key(i, j + 1, false), d, c, i as f64, (j + 1) as f64, (i + 1) as f64, (j + 1) as f64);
                let left = |at: &mut HashMap<u64, P>| cross(at, edge_key(i, j, true), a, d, i as f64, j as f64, i as f64, (j + 1) as f64);
                let pairs: Vec<(u64, u64)> = match idx {
                    1 | 14 => {
                        let l = left(&mut at);
                        vec![(l, bottom(&mut at))]
                    }
                    2 | 13 => {
                        let bo = bottom(&mut at);
                        vec![(bo, right(&mut at))]
                    }
                    3 | 12 => {
                        let l = left(&mut at);
                        vec![(l, right(&mut at))]
                    }
                    4 | 11 => {
                        let r = right(&mut at);
                        vec![(r, top(&mut at))]
                    }
                    6 | 9 => {
                        let bo = bottom(&mut at);
                        vec![(bo, top(&mut at))]
                    }
                    7 | 8 => {
                        let l = left(&mut at);
                        vec![(l, top(&mut at))]
                    }
                    5 | 10 => {
                        // a saddle: the centre decides which corners the line keeps apart
                        let centre = (a + b + c + d) / 4.0;
                        let join_high = centre >= level;
                        let bo = bottom(&mut at);
                        let r = right(&mut at);
                        let l = left(&mut at);
                        let t = top(&mut at);
                        let p_br = (bo, r);
                        let p_tl = (l, t);
                        let p_lb = (l, bo);
                        let p_rt = (r, t);
                        // case 5 has the high corners at BL and TR; case 10 has them at BR and TL
                        let cut_around_5 = if join_high { [p_br, p_tl] } else { [p_lb, p_rt] };
                        let cut_around_10 = if join_high { [p_lb, p_rt] } else { [p_br, p_tl] };
                        if idx == 5 {
                            cut_around_5.to_vec()
                        } else {
                            cut_around_10.to_vec()
                        }
                    }
                    _ => Vec::new(),
                };
                for (p, q) in pairs {
                    let s = segs.len();
                    segs.push((p, q));
                    for k in [p, q] {
                        adj.entry(k).or_default().push(s);
                    }
                }
            }
        }
    }
    let mut used = vec![false; segs.len()];
    let mut next_unused = |used: &mut Vec<bool>, key: u64| -> Option<usize> {
        let list = adj.get(&key)?;
        for &s in list {
            if !used[s] {
                used[s] = true;
                return Some(s);
            }
        }
        None
    };
    let mut out: Vec<Line> = Vec::new();
    for s0 in 0..segs.len() {
        if used[s0] {
            continue;
        }
        used[s0] = true;
        let mut chain: VecDeque<u64> = VecDeque::new();
        chain.push_back(segs[s0].0);
        chain.push_back(segs[s0].1);
        let mut closed = false;
        // forward from the last key
        loop {
            let last = *chain.back().expect("a chain has two keys");
            let Some(s) = next_unused(&mut used, last) else { break };
            let (p, q) = segs[s];
            let other = if p == last { q } else { p };
            chain.push_back(other);
            if other == chain[0] {
                closed = true;
                break;
            }
        }
        if closed {
            chain.pop_back();
        } else {
            // backward from the first key
            loop {
                let first = chain[0];
                let Some(s) = next_unused(&mut used, first) else { break };
                let (p, q) = segs[s];
                chain.push_front(if p == first { q } else { p });
            }
        }
        let points: Vec<P> = chain.iter().map(|k| at[k]).collect();
        out.push(Line { points, closed });
    }
    out
}

/// terrain.ts's contours: the contour lines at every multiple of `interval` between the grid's lowest and highest heights.
pub struct Contour {
    pub level: f64,
    pub major: bool,
    pub points: Vec<P>,
    pub closed: bool,
}

pub fn contours(grid: &[f32], nx: usize, ny: usize, interval: f64) -> Vec<Contour> {
    let as_f64: Vec<f64> = grid.iter().map(|&v| v as f64).collect();
    let (min, max) = grid_range(&as_f64);
    if !(max > min) || !(interval > 0.0) {
        return Vec::new();
    }
    let mut out: Vec<Contour> = Vec::new();
    let mut k = (min / interval).ceil();
    while k * interval <= max {
        let level = k * interval;
        for line in contour_at(grid, nx, ny, level) {
            out.push(Contour { level, major: k % 5.0 == 0.0, points: line.points, closed: line.closed });
        }
        k += 1.0;
    }
    out
}

fn point_list(pts: &[P]) -> Value {
    Value::Arr(pts.iter().map(|p| Value::from(Obj::new().set("x", p.x).set("y", p.y))).collect())
}

fn f64s_of(v: &Value) -> Result<Vec<f64>, String> {
    match v {
        Value::F64s(f) => Ok(f.clone()),
        _ => Err("a Float64Array is expected".into()),
    }
}

fn f32s_of(v: &Value) -> Result<Vec<f32>, String> {
    match v {
        Value::F32s(f) => Ok(f.clone()),
        _ => Err("a Float32Array is expected".into()),
    }
}

fn whole(v: &Value) -> Result<usize, String> {
    let n = v.as_f64().ok_or("a count is a number")?;
    if !(n >= 0.0 && n.fract() == 0.0 && n < 4.0e9) {
        return Err("a count is a whole number".into());
    }
    Ok(n as usize)
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => {
            let bytes = match input.at(0) {
                Value::Bytes(b) => b,
                _ => return Err(rodeo_format::wasm::to_typescript("the tile is not a Uint8Array")),
            };
            let n = bytes.len() / 4;
            let mut out: Vec<f32> = Vec::with_capacity(n);
            for i in 0..n {
                let r = bytes[4 * i] as f64;
                let g = bytes[4 * i + 1] as f64;
                let b = bytes[4 * i + 2] as f64;
                out.push((r * 256.0 + g + b / 256.0 - 32768.0) as f32);
            }
            Ok(Value::F32s(out))
        }
        2 => {
            let data = f32s_of(input.at(0))?;
            let width = input.at(1).as_f64().ok_or("the width is a number")?;
            let height = input.at(2).as_f64().ok_or("the height is a number")?;
            let ox = input.at(3).as_f64().ok_or("the origin is a number")?;
            let oy = input.at(4).as_f64().ok_or("the origin is a number")?;
            let px = f64s_of(input.at(5))?;
            let py = f64s_of(input.at(6))?;
            if px.len() != py.len() {
                return Err("the positions come in pairs".into());
            }
            let out: Vec<f32> = px.iter().zip(py.iter()).map(|(&x, &y)| sample(&data, width, height, ox, oy, x, y) as f32).collect();
            Ok(Value::F32s(out))
        }
        3 => {
            let grid = f32s_of(input.at(0))?;
            let nx = whole(input.at(1))?;
            let ny = whole(input.at(2))?;
            let interval = input.at(3).as_f64().ok_or("the interval is a number")?;
            let found = contours(&grid, nx, ny, interval);
            Ok(Value::Arr(
                found
                    .into_iter()
                    .map(|c| {
                        Value::from(
                            Obj::new()
                                .set("level", c.level)
                                .set("major", c.major)
                                .set("points", point_list(&c.points))
                                .set("closed", c.closed),
                        )
                    })
                    .collect(),
            ))
        }
        4 => {
            let pts = points2(input.at(0))?;
            let pts: Vec<P> = pts.iter().map(|p| P { x: p[0], y: p[1] }).collect();
            let closed = matches!(input.at(1), Value::Bool(true));
            let tol = input.at(2).as_f64().ok_or("the tolerance is a number")?;
            Ok(point_list(&simplify_contour(&pts, closed, tol)))
        }
        _ => Err(format!("no terrain operation {own}")),
    }
}
