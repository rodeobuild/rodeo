//! sightlineCoverage.ts's coverageGrid, step for step (the same float operations in the same order as the TypeScript body,
//! which still runs without stage.wasm as coverageGridTs): module 41, op 4101, the whole grid in one call. The TypeScript
//! samples the seats (sampleSeats), bounds the grid's columns and rows, and builds the Coverage from the answer; the module
//! holds the loops: each counted seat against each cell's centre and every occluder (segmentsMeet, seesPoint), and the count
//! of seats that see each cell.
//!
//! Input: one Float64Array: columns, rows (already bounded in TypeScript; NaN gives no cells), across0, across1, up0, up1
//! (the rectangle), the occluder count, each occluder's a across, a up, b across, b up, the seat count, then each seat's
//! across and up.
//!
//! Output: one Float64Array: the seat count, the cell count, each counted seat's count of cells it sees, then each cell's
//! count of counted seats that see it. The TypeScript divides them into seatScores and percent as it always has.
//!
//! A columns or rows that is not finite is treated as NaN (no cells), as the TypeScript does: an infinite count would never
//! end the grid loops.

use rodeo_format::js;
use rodeo_format::Value;

/** The turn tolerance (EPS in the TypeScript). */
const EPS: f64 = 1e-6;

#[derive(Clone, Copy)]
struct S {
    across: f64,
    up: f64,
}

/** The turn of the path p to r through q: positive when r is anticlockwise of the direction p to q. */
fn turn(p: S, q: S, r: S) -> f64 {
    (q.across - p.across) * (r.up - p.up) - (q.up - p.up) * (r.across - p.across)
}

fn sign(v: f64) -> f64 {
    if v > EPS {
        1.0
    } else if v < -EPS {
        -1.0
    } else {
        0.0
    }
}

/** Whether r lies within the box of the segment pq (used once it is known to be on its line). */
fn within(p: S, q: S, r: S) -> bool {
    js::min(p.across, q.across) - EPS <= r.across
        && r.across <= js::max(p.across, q.across) + EPS
        && js::min(p.up, q.up) - EPS <= r.up
        && r.up <= js::max(p.up, q.up) + EPS
}

/** segmentsMeet(a, b, c, d): whether the segments ab and cd meet, touching at an end or lying along one another included. */
fn segments_meet(a: S, b: S, c: S, d: S) -> bool {
    let d1 = sign(turn(c, d, a));
    let d2 = sign(turn(c, d, b));
    let d3 = sign(turn(a, b, c));
    let d4 = sign(turn(a, b, d));
    if d1 * d2 < 0.0 && d3 * d4 < 0.0 {
        return true;
    }
    (d1 == 0.0 && within(c, d, a))
        || (d2 == 0.0 && within(c, d, b))
        || (d3 == 0.0 && within(a, b, c))
        || (d4 == 0.0 && within(a, b, d))
}

/** coverageGrid(seats, rect, cols, rows, occluders): the counts per seat and per cell. */
fn coverage_grid(input: &Value) -> Result<Value, String> {
    let f = input
        .at(0)
        .nums()
        .ok_or_else(|| "the grid is numbers".to_string())?;
    let g = |i: usize| f.get(i).copied().unwrap_or(f64::NAN);
    // an infinite count would never end the loops: it has no cells, as NaN has none
    let cols = if g(0).is_finite() { g(0) } else { f64::NAN };
    let rows = if g(1).is_finite() { g(1) } else { f64::NAN };
    let (a0, a1, u0, u1) = (g(2), g(3), g(4), g(5));

    let n_walls = g(6) as usize;
    let mut walls: Vec<(S, S)> = Vec::with_capacity(n_walls);
    for k in 0..n_walls {
        let at = 7 + 4 * k;
        walls.push((
            S { across: g(at), up: g(at + 1) },
            S { across: g(at + 2), up: g(at + 3) },
        ));
    }

    // cellCentres(rect, cols, rows): row by row from the upstage row
    let d_a = (a1 - a0) / cols;
    let d_u = (u1 - u0) / rows;
    let mut cells: Vec<S> = Vec::new();
    let mut r = 0.0f64;
    while r < rows {
        let mut c = 0.0f64;
        while c < cols {
            cells.push(S {
                across: a0 + (c + 0.5) * d_a,
                up: u1 - (r + 0.5) * d_u,
            });
            c += 1.0;
        }
        r += 1.0;
    }
    let n_cells = cells.len();

    let s0 = 7 + 4 * n_walls;
    let n_seats = g(s0) as usize;
    let mut seen = vec![0.0f64; n_cells];
    let mut out: Vec<f64> = Vec::with_capacity(2 + n_seats + n_cells);
    out.push(n_seats as f64);
    out.push(n_cells as f64);
    for i in 0..n_seats {
        let at = s0 + 1 + 2 * i;
        let from = S { across: g(at), up: g(at + 1) };
        let mut n = 0.0f64;
        for (k, point) in cells.iter().enumerate() {
            // seesPoint: no occluder meets the straight line between the seat and the cell's centre
            if !walls.iter().any(|(wa, wb)| segments_meet(from, *point, *wa, *wb)) {
                n += 1.0;
                seen[k] += 1.0;
            }
        }
        out.push(n);
    }
    out.extend_from_slice(&seen);
    Ok(Value::F64s(out))
}

/** The module's operations of this file: called by lib.rs for the ops 4101 and up. */
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => coverage_grid(input),
        2 => coverage_stats(input),
        3 => sample_seats(input),
        4 => walls_of(input),
        _ => Err(format!("no operation {own} in sightlineCoverage")),
    }
}

/// The most steps an arc's walls may take: more would never finish (the TypeScript refuses it too).
const MAX_ARC_STEPS: f64 = 100000.0;

/// coverageStats(cov): the average and worst seat score, and the shares of the stage every seat sees and under half
/// of them see. Input: the seat count, the cell count, each seat score, then each cell's percent. Output: average,
/// worst, everyone, underHalf (the TypeScript's CoverageStats, in its order).
fn coverage_stats(input: &Value) -> Result<Value, String> {
    let f = input
        .at(0)
        .nums()
        .ok_or_else(|| "the coverage's numbers are numbers".to_string())?;
    let g = |i: usize| f.get(i).copied().unwrap_or(f64::NAN);
    let n = g(0) as usize;
    let cells = g(1) as usize;
    let seat: &[f64] = f.get(2..2 + n).unwrap_or(&[]);
    let percent: &[f64] = f.get(2 + n..2 + n + cells).unwrap_or(&[]);
    let mut sum = 0.0;
    let mut worst = f64::INFINITY;
    for &v in seat {
        sum += v;
        worst = js::min(worst, v);
    }
    let mut all = 0.0;
    let mut under = 0.0;
    for &v in percent {
        if v >= 100.0 - EPS {
            all += 1.0;
        }
        if v < 50.0 {
            under += 1.0;
        }
    }
    let nf = n as f64;
    let cf = cells as f64;
    Ok(Value::F64s(vec![
        if n > 0 { sum / nf } else { 0.0 },
        if n > 0 { worst } else { 0.0 },
        if cells > 0 { (100.0 * all) / cf } else { 0.0 },
        if cells > 0 { (100.0 * under) / cf } else { 0.0 },
    ]))
}

/// sampleSeats(seats, max) for more seats than max: the index of each sampled seat, floor(i * (seats / max)) for i below
/// max (as Array.from's length, whole and not negative). Input: the seat count, max, then nothing else. Output: the indexes.
fn sample_seats(input: &Value) -> Result<Value, String> {
    let f = input
        .at(0)
        .nums()
        .ok_or_else(|| "the seats' numbers are numbers".to_string())?;
    let g = |i: usize| f.get(i).copied().unwrap_or(f64::NAN);
    let len = g(0);
    let max = g(1);
    let step = len / max;
    // Array.from({ length: max }): none for NaN or less, else the whole part
    let n = if max.is_nan() || max < 0.0 { 0.0 } else { max.floor() };
    let mut out: Vec<f64> = Vec::new();
    let mut i = 0.0;
    while i < n {
        out.push((i * step).floor());
        i += 1.0;
    }
    Ok(Value::F64s(out))
}

/// wallsOf(shape, frame): the walls of a chain of points, or of an arc sampled as short chords. Input: the mode (0 chain,
/// 1 arc), the frame's x, y and upDeg, then for a chain: closed (1 or 0), the point count and each point's x, y; for an
/// arc: the centre's x, y, rx, ry, the start angle and the sweep, in degrees. Output: the wall count, then each wall's
/// a across, a up, b across, b up (stage terms).
fn walls_of(input: &Value) -> Result<Value, String> {
    let f = input
        .at(0)
        .nums()
        .ok_or_else(|| "the shape's numbers are numbers".to_string())?;
    let g = |i: usize| f.get(i).copied().unwrap_or(f64::NAN);
    let mode = g(0) as u32;
    let (fx, fy, up_deg) = (g(1), g(2), g(3));
    let to_stage = |x: f64, y: f64| -> (f64, f64) {
        let t = (up_deg * std::f64::consts::PI) / 180.0;
        let ux = js::cos(t);
        let uy = js::sin(t);
        let dx = x - fx;
        let dy = y - fy;
        (dx * uy - dy * ux, dx * ux + dy * uy)
    };
    // the points of the chain (an arc's sampled first), and whether it is closed
    let (pts, closed): (Vec<(f64, f64)>, bool) = if mode == 0 {
        let closed = g(4) != 0.0;
        let n = g(5) as usize;
        ((0..n).map(|k| (g(6 + 2 * k), g(7 + 2 * k))).collect(), closed)
    } else {
        let (cx, cy, rx, ry) = (g(4), g(5), g(6), g(7));
        let start = g(8);
        let sweep = g(9);
        let full = sweep.abs() >= 360.0;
        let steps = js::max(8.0, (sweep.abs() / 6.0).ceil());
        if steps > MAX_ARC_STEPS {
            return Err(format!("an arc takes at most {MAX_ARC_STEPS} steps"));
        }
        let limit = if full { steps } else { steps + 1.0 };
        let mut pts: Vec<(f64, f64)> = Vec::new();
        let mut k = 0.0;
        while k < limit {
            let t = (start + (sweep * k) / steps) * (std::f64::consts::PI / 180.0);
            pts.push((cx + rx * js::cos(t), cy + ry * js::sin(t)));
            k += 1.0;
        }
        (pts, full)
    };
    let s: Vec<(f64, f64)> = pts.iter().map(|&(x, y)| to_stage(x, y)).collect();
    let mut walls: Vec<[f64; 4]> = Vec::new();
    for i in 0..s.len().saturating_sub(1) {
        walls.push([s[i].0, s[i].1, s[i + 1].0, s[i + 1].1]);
    }
    if closed && s.len() > 2 {
        let (a, b) = (s[s.len() - 1], s[0]);
        walls.push([a.0, a.1, b.0, b.1]);
    }
    let mut result = vec![walls.len() as f64];
    for w in &walls {
        result.extend_from_slice(w);
    }
    Ok(Value::F64s(result))
}
