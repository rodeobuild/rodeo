//! stage/src/transitions.ts's scene geometry, step for step (the same float operations in the same order as the TypeScript
//! bodies, which still run without stage.wasm as posesAtTs and so on): module 53, ops 5301 to 5308. posesAt, footprint,
//! overlap, clashesAt (one scrub step), sweep (the whole change, 24 samples in one call), moveMatrix, spikes and rectangleOf.
//!
//! The pieces go across as one table, 15 numbers a piece: w, h, x0, y0, deg0 (the base pose), then the piece's pose in scene
//! a (present 1 or 0, x, y, deg, out 1 or 0), then in scene b the same. A scene's pose that is not there falls back to the
//! base pose, as poseIn does. posesAt (5301) takes a table too, one entry per id (the ids both scenes have, in TypeScript's
//! order), and gives x, y, deg and out (1 or 0) for each. A clash is its two pieces' indexes in the table's order; sweep gives
//! [k, i, j] for each pair at its first sample k (the TypeScript then keys them by id, as before).

use rodeo_format::js;
use rodeo_format::Value;
use std::collections::HashSet;
use std::f64::consts::PI;

/** separating-axis slack, mm: edges that only touch are not overlapping */
const EPS: f64 = 1e-6;
/** numbers a piece takes in the table */
const STRIDE: usize = 15;

/** A pose: its reference point, turn and whether it is flown out. */
#[derive(Clone, Copy)]
struct Pose {
    x: f64,
    y: f64,
    deg: f64,
    out: bool,
}

fn norm_deg(deg: f64) -> f64 {
    ((deg % 360.0) + 360.0) % 360.0
}

/** the turn from angle a to b the short way round, degrees in [-180, 180) */
fn turn_between(a: f64, b: f64) -> f64 {
    ((((b - a) % 360.0) + 540.0) % 360.0) - 180.0
}

/** sine and cosine of an angle in degrees, exact at the quarter turns: (s, c) */
fn trig(deg: f64) -> (f64, f64) {
    let r = norm_deg(deg);
    if r == 0.0 {
        return (0.0, 1.0);
    }
    if r == 90.0 {
        return (1.0, 0.0);
    }
    if r == 180.0 {
        return (0.0, -1.0);
    }
    if r == 270.0 {
        return (-1.0, 0.0);
    }
    let t = (r * PI) / 180.0;
    (js::sin(t), js::cos(t))
}

/** flownAt: a piece is flown out at fraction t of a change, changing at the middle */
fn flown_at(oa: bool, ob: bool, t: f64) -> bool {
    if oa == ob {
        return oa;
    }
    if t < 0.5 {
        oa
    } else {
        ob
    }
}

/** A table row's fields. */
fn base(row: &[f64]) -> Pose {
    Pose { x: row[2], y: row[3], deg: row[4], out: false }
}

/** The piece's pose in scene a, or its base pose (poseIn). */
fn pose_a(row: &[f64]) -> Pose {
    if row[5] != 0.0 {
        Pose { x: row[6], y: row[7], deg: row[8], out: row[9] != 0.0 }
    } else {
        base(row)
    }
}

/** The piece's pose in scene b, or its base pose (poseIn). */
fn pose_b(row: &[f64]) -> Pose {
    if row[10] != 0.0 {
        Pose { x: row[11], y: row[12], deg: row[13], out: row[14] != 0.0 }
    } else {
        base(row)
    }
}

/** A piece's pose at fraction t of a change, as posesAt gives it (both scenes: interpolated; one: that pose; neither: base). */
fn pose_at(row: &[f64], t: f64) -> Pose {
    match (row[5] != 0.0, row[10] != 0.0) {
        (true, true) => {
            let (ax, ay, adeg) = (row[6], row[7], row[8]);
            let (bx, by, bdeg) = (row[11], row[12], row[13]);
            Pose {
                x: ax + (bx - ax) * t,
                y: ay + (by - ay) * t,
                deg: norm_deg(adeg + turn_between(adeg, bdeg) * t),
                out: flown_at(row[9] != 0.0, row[14] != 0.0, t),
            }
        }
        (true, false) => pose_a(row),
        (false, true) => pose_b(row),
        (false, false) => base(row),
    }
}

/** footprint: a piece's rectangle at a pose, counter-clockwise from its bottom-left */
fn footprint(w: f64, h: f64, pose: Pose) -> [[f64; 2]; 4] {
    let (s, c) = trig(pose.deg);
    let hw = w / 2.0;
    let hh = h / 2.0;
    [(-hw, -hh), (hw, -hh), (hw, hh), (-hw, hh)].map(|(x, y)| [pose.x + c * x - s * y, pose.y + s * x + c * y])
}

/** span: the range of a polygon's corners on a unit axis */
fn span(poly: &[[f64; 2]], nx: f64, ny: f64) -> (f64, f64) {
    let mut lo = f64::INFINITY;
    let mut hi = f64::NEG_INFINITY;
    for p in poly {
        let d = p[0] * nx + p[1] * ny;
        if d < lo {
            lo = d;
        }
        if d > hi {
            hi = d;
        }
    }
    (lo, hi)
}

/** overlap: whether two convex polygons overlap (no edge normal separates them); touching edges don't count */
pub fn overlap(a: &[[f64; 2]], b: &[[f64; 2]]) -> bool {
    for poly in [a, b] {
        let n = poly.len();
        for i in 0..n {
            let p = poly[i];
            let q = poly[(i + 1) % n];
            let mut nx = -(q[1] - p[1]);
            let mut ny = q[0] - p[0];
            let len = js::hypot(&[nx, ny]);
            if len < 1e-12 {
                continue;
            }
            nx /= len;
            ny /= len;
            let (a0, a1) = span(a, nx, ny);
            let (b0, b1) = span(b, nx, ny);
            if a1 <= b0 + EPS || b1 <= a0 + EPS {
                return false;
            }
        }
    }
    true
}

/** The pieces' table: row i, fields as STRIDE says. */
fn rows(table: &[f64]) -> Vec<&[f64]> {
    table.chunks_exact(STRIDE).collect()
}

/** stacked: two pieces on stage at both ends and already overlapping in both (fp_a / fp_b are their footprints there) */
fn stacked(ri: &[f64], rj: &[f64]) -> bool {
    let ends = [(pose_a(ri), pose_a(rj)), (pose_b(ri), pose_b(rj))];
    if ends.iter().any(|(x, y)| x.out || y.out) {
        return false;
    }
    ends.iter().all(|(x, y)| overlap(&footprint(ri[0], ri[1], *x), &footprint(rj[0], rj[1], *y)))
}

/** clashesAt: the pairs (i, j) that overlap at fraction t, in the table's order */
fn clashes_at(table: &[f64], t: f64) -> Vec<(usize, usize)> {
    let rs = rows(table);
    let poses: Vec<Pose> = rs.iter().map(|r| pose_at(r, t)).collect();
    let fps: Vec<[[f64; 2]; 4]> = rs.iter().zip(&poses).map(|(r, p)| footprint(r[0], r[1], *p)).collect();
    let mut out = Vec::new();
    for i in 0..rs.len() {
        for j in (i + 1)..rs.len() {
            if poses[i].out || poses[j].out {
                continue;
            }
            if !overlap(&fps[i], &fps[j]) {
                continue;
            }
            if stacked(rs[i], rs[j]) {
                continue;
            }
            out.push((i, j));
        }
    }
    out
}

/** sweep: each pair once, at the first of the samples k = 0 .. steps where they overlap: [k, i, j] flat */
fn sweep(table: &[f64], steps: f64) -> Vec<f64> {
    let mut seen: HashSet<(usize, usize)> = HashSet::new();
    let mut out = Vec::new();
    let mut k = 0.0;
    while k <= steps {
        let t = k / steps;
        for (i, j) in clashes_at(table, t) {
            if seen.insert((i, j)) {
                out.extend([k, i as f64, j as f64]);
            }
        }
        k += 1.0;
    }
    out
}

/** toStage: a drawing point as (across, up) in the stage frame (x, y, upDeg) */
fn to_stage(frame: &[f64], x: f64, y: f64) -> (f64, f64) {
    let t = (frame[2] * PI) / 180.0;
    let ux = js::cos(t);
    let uy = js::sin(t);
    let dx = x - frame[0];
    let dy = y - frame[1];
    (dx * uy - dy * ux, dx * ux + dy * uy)
}

/** moveMatrix: the affine that turns a point of a piece about p by the turn q - p, then moves p to q: [a, b, c, d, e, f] */
fn move_matrix(p: &[f64], q: &[f64]) -> [f64; 6] {
    let turn = q[2] - p[2];
    let (s, c) = trig(turn);
    [c, s, -s, c, q[0] - (c * p[0] - s * p[1]), q[1] - (s * p[0] + c * p[1])]
}

/** rectangleOf: [x, y, deg, w, h] of the four corners in `pts` (flat), or None unless they are a rectangle */
fn rectangle_of(pts: &[f64], want: Option<f64>) -> Option<[f64; 5]> {
    let n = pts.len() / 2;
    if n != 4 {
        return None;
    }
    let p = |i: usize| [pts[2 * (i % 4)], pts[2 * (i % 4) + 1]];
    let edges: Vec<[f64; 2]> = (0..4).map(|i| [p(i + 1)[0] - p(i)[0], p(i + 1)[1] - p(i)[1]]).collect();
    let len: Vec<f64> = edges.iter().map(|e| js::hypot(&[e[0], e[1]])).collect();
    if len.iter().any(|&l| l < 1e-6) {
        return None;
    }
    let cos = (edges[0][0] * edges[1][0] + edges[0][1] * edges[1][1]) / (len[0] * len[1]);
    // opposite sides equal and the corners square, to a half millimetre and a thousandth of a radian
    if cos.abs() > 1e-3 || (len[0] - len[2]).abs() > 0.5 || (len[1] - len[3]).abs() > 0.5 {
        return None;
    }
    let k = match want {
        Some(w) if (len[1] - w).abs() < (len[0] - w).abs() => 1,
        _ => 0,
    };
    let e = edges[k];
    Some([
        (p(0)[0] + p(1)[0] + p(2)[0] + p(3)[0]) / 4.0,
        (p(0)[1] + p(1)[1] + p(2)[1] + p(3)[1]) / 4.0,
        norm_deg((js::atan2(e[1], e[0]) * 180.0) / PI),
        len[k],
        len[(k + 1) % 2],
    ])
}

fn nums(input: &Value, i: usize, what: &str) -> Result<Vec<f64>, String> {
    input.at(i).nums().ok_or_else(|| format!("the {what} are numbers"))
}

/** posesAt's numbers (op 5301, and its fast form): x, y, deg and out (1 or 0) for each row of the table, at fraction t. */
pub fn poses_into(table: &[f64], t: f64, out: &mut Vec<f64>) {
    for r in rows(table) {
        let p = pose_at(r, t);
        out.extend([p.x, p.y, p.deg, if p.out { 1.0 } else { 0.0 }]);
    }
}

/** The module's operations for transitions.ts (module 53). */
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // posesAt: the table (one entry per id), then t; x, y, deg, out (1 or 0) for each entry
        1 => {
            let table = nums(input, 0, "pose table")?;
            let t = nums(input, 1, "fractions")?.first().copied().unwrap_or(f64::NAN);
            let mut out = Vec::new();
            poses_into(&table, t, &mut out);
            Ok(Value::F64s(out))
        }
        // footprint: [w, h] and [x, y, deg]; the four corners flat
        2 => {
            let wh = nums(input, 0, "footprint sizes")?;
            let p = nums(input, 1, "footprint poses")?;
            let pose = Pose { x: p[0], y: p[1], deg: p[2], out: false };
            let f = footprint(wh[0], wh[1], pose);
            Ok(Value::F64s(f.iter().flat_map(|c| [c[0], c[1]]).collect()))
        }
        // overlap: two polygons flat, [x0, y0, x1, y1, ...]; whether they overlap
        3 => {
            let flat = |v: Vec<f64>| -> Vec<[f64; 2]> { v.chunks_exact(2).map(|c| [c[0], c[1]]).collect() };
            let a = flat(nums(input, 0, "polygons")?);
            let b = flat(nums(input, 1, "polygons")?);
            Ok(Value::Bool(overlap(&a, &b)))
        }
        // clashesAt: the table, then [t]; the clashing pairs flat, [i, j, ...]
        4 => {
            let table = nums(input, 0, "pose table")?;
            let t = nums(input, 1, "fractions")?.first().copied().unwrap_or(f64::NAN);
            Ok(Value::F64s(clashes_at(&table, t).into_iter().flat_map(|(i, j)| [i as f64, j as f64]).collect()))
        }
        // sweep: the table, then [steps]; [k, i, j] flat for each pair at its first sample
        5 => {
            let table = nums(input, 0, "pose table")?;
            let steps = nums(input, 1, "steps")?.first().copied().unwrap_or(f64::NAN);
            Ok(Value::F64s(sweep(&table, steps)))
        }
        // moveMatrix: p (x, y, deg) and q (x, y, deg); the six numbers a, b, c, d, e, f
        6 => {
            let pq = nums(input, 0, "poses")?;
            Ok(Value::F64s(move_matrix(&pq[0..3], &pq[3..6]).to_vec()))
        }
        // spikes: the table (scene a is read), then the frame [x, y, upDeg]; per piece nine numbers: on stage (1 or 0),
        // then each corner's across and up
        7 => {
            let table = nums(input, 0, "pose table")?;
            let frame = nums(input, 1, "frame")?;
            let mut out = Vec::new();
            for r in rows(&table) {
                let pose = pose_a(r);
                if pose.out {
                    out.extend([0.0; 9]);
                    continue;
                }
                out.push(1.0);
                for c in footprint(r[0], r[1], pose) {
                    let (across, up) = to_stage(&frame, c[0], c[1]);
                    out.extend([across, up]);
                }
            }
            Ok(Value::F64s(out))
        }
        // rectangleOf: the corners flat, then [present (1 or 0), wantW]; null, or [x, y, deg, w, h]
        8 => {
            let pts = nums(input, 0, "corners")?;
            let want = nums(input, 1, "width")?;
            let want = if want.first().copied() == Some(1.0) { want.get(1).copied() } else { None };
            Ok(match rectangle_of(&pts, want) {
                Some(r) => Value::F64s(r.to_vec()),
                None => Value::Null,
            })
        }
        _ => Err(format!("no operation {own} in transitions")),
    }
}
