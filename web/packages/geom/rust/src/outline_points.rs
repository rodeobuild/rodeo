//! Outline and path point work in Rust (module 67), step for step with the TypeScript: dropRepeats (op 6701, outlines.ts:
//! a point that repeats the one before it, within 1e-7 on each axis, is dropped, and so is a last point that repeats the
//! first), placeAlongPath (op 6702, Text Along Path's placement of every glyph point) and chainRuns (op 6703, compose.ts's
//! chainSegments: open runs joined where their ends meet). Points cross as flat x, y pairs, so a call is one crossing.

use rodeo_format::js;
use rodeo_format::Value;

type P2 = [f64; 2];

/// chainRuns: Compose's chaining over the runs (see chainSegments in compose.ts). The runs come as their points'
/// x, y pairs (`pts`) and (count, closed) per run (`meta`). The answer is a header of one entry per chain
/// (closed as 1 or 0, the number of runs, the runs' indices in chain order, the number of points) and the chains'
/// points as x, y pairs, one chain after another.
pub fn chain_runs(f: &[f64], meta: &[f64], tol: f64) -> (Vec<f64>, Vec<f64>) {
    let mut runs: Vec<(Vec<P2>, bool)> = Vec::with_capacity(meta.len() / 2);
    let mut at = 0usize;
    for m in meta.chunks_exact(2) {
        let n = m[0] as usize;
        let pts: Vec<P2> = f[at * 2..(at + n) * 2].chunks_exact(2).map(|p| [p[0], p[1]]).collect();
        runs.push((pts, m[1] == 1.0));
        at += n;
    }
    let mut used = vec![false; runs.len()];
    let mut header: Vec<f64> = Vec::new();
    let mut points: Vec<f64> = Vec::new();
    for i in 0..runs.len() {
        if used[i] || !is_open(&runs[i]) {
            continue;
        }
        used[i] = true;
        let mut keys: Vec<usize> = vec![i];
        let mut pts: Vec<P2> = runs[i].0.clone();
        while !meets(&pts, tol) {
            let Some((j, joined, at_end)) = find_join(&runs, &used, &pts, tol) else { break };
            used[j] = true;
            pts = joined;
            if at_end {
                keys.push(j);
            } else {
                keys.insert(0, j);
            }
        }
        if keys.len() < 2 {
            continue;
        }
        let closed = meets(&pts, tol);
        if closed {
            pts.pop();
        }
        header.push(if closed { 1.0 } else { 0.0 });
        header.push(keys.len() as f64);
        header.extend(keys.iter().map(|&k| k as f64));
        header.push(pts.len() as f64);
        for p in &pts {
            points.push(p[0]);
            points.push(p[1]);
        }
    }
    (header, points)
}

fn near(a: P2, b: P2, tol: f64) -> bool {
    js::hypot(&[a[0] - b[0], a[1] - b[1]]) <= tol
}

fn is_open(run: &(Vec<P2>, bool)) -> bool {
    !run.1 && run.0.len() >= 2
}

/// True when the chain's ends meet and it has at least four points (three distinct ones).
fn meets(pts: &[P2], tol: f64) -> bool {
    pts.len() >= 4 && near(pts[0], pts[pts.len() - 1], tol)
}

/// joinPts: the chain with the run joined on at one end (the run reversed where they meet), or None.
fn join_pts(pts: &[P2], run: &[P2], tol: f64) -> Option<(Vec<P2>, bool)> {
    let head = pts[0];
    let tail = pts[pts.len() - 1];
    let first = run[0];
    let last = run[run.len() - 1];
    let cat = |a: &[P2], b: &[P2]| -> Vec<P2> { a.iter().chain(b.iter()).copied().collect() };
    let rev = |s: &[P2]| -> Vec<P2> { s.iter().rev().copied().collect() };
    if near(tail, first, tol) {
        return Some((cat(pts, &run[1..]), true));
    }
    if near(tail, last, tol) {
        return Some((cat(pts, &rev(&run[..run.len() - 1])), true));
    }
    if near(head, last, tol) {
        return Some((cat(&run[..run.len() - 1], pts), false));
    }
    if near(head, first, tol) {
        return Some((cat(&rev(&run[1..]), pts), false));
    }
    None
}

/// findJoin: the first unused open run that meets either end of the chain, with the chain joined on.
fn find_join(runs: &[(Vec<P2>, bool)], used: &[bool], pts: &[P2], tol: f64) -> Option<(usize, Vec<P2>, bool)> {
    for (j, run) in runs.iter().enumerate() {
        if used[j] || !is_open(run) {
            continue;
        }
        if let Some((joined, at_end)) = join_pts(pts, &run.0, tol) {
            return Some((j, joined, at_end));
        }
    }
    None
}

const EPS: f64 = 1e-7;

fn same(a: [f64; 2], b: [f64; 2]) -> bool {
    (a[0] - b[0]).abs() < EPS && (a[1] - b[1]).abs() < EPS
}

/// dropRepeats: no repeat in a row, and no last point that repeats the first.
/// The fast lane (lib.rs `fast`, 2026-12-21): dropRepeats (op 6701) on the flat x, y pairs, the kept points flat; the same
/// function as the general call.
pub fn fast(own: u32, input: &[f64], out: &mut Vec<f64>) -> bool {
    match own {
        1 if input.len() % 2 == 0 => {
            out.extend(drop_repeats(input));
            true
        }
        _ => false,
    }
}

pub fn drop_repeats(f: &[f64]) -> Vec<f64> {
    let mut out: Vec<[f64; 2]> = Vec::with_capacity(f.len() / 2);
    for p in f.chunks_exact(2) {
        let p = [p[0], p[1]];
        let keep = match out.last() {
            None => true,
            Some(&last) => !same(last, p),
        };
        if keep {
            out.push(p);
        }
    }
    while out.len() > 1 && same(out[0], out[out.len() - 1]) {
        out.pop();
    }
    out.iter().flat_map(|p| [p[0], p[1]]).collect()
}

/// Text Along Path's placement (textAlongPath.ts, the `place` of each traced point), for every glyph in one pass.
/// `params` is [sx, sy, drop]; `glyphs` is five numbers per drawn glyph: the spot's x and y, its cos and sin, and mid;
/// `runs` is a pair per traced polyline: its glyph's index and its point count; `pts` is the polylines' x, y pairs in
/// order. Each point goes u = (x - mid) * sx, v = y * sy + drop, then turns by the spot's angle and moves to the spot.
pub fn place_along_path(params: &[f64], glyphs: &[f64], runs: &[f64], pts: &[f64]) -> Result<Vec<f64>, String> {
    let (sx, sy, drop) = (params[0], params[1], params[2]);
    let mut out: Vec<f64> = Vec::with_capacity(pts.len());
    let mut at = 0usize;
    for run in runs.chunks_exact(2) {
        let g = run[0] as usize * 5;
        let n = run[1] as usize;
        let spot = glyphs.get(g..g + 5).ok_or("the glyph's spot is missing")?;
        let (px, py, cos, sin, mid) = (spot[0], spot[1], spot[2], spot[3], spot[4]);
        let part = pts.get(at * 2..(at + n) * 2).ok_or("the points run past the list")?;
        for q in part.chunks_exact(2) {
            let u = (q[0] - mid) * sx;
            let v = q[1] * sy + drop;
            out.push(px + u * cos - v * sin);
            out.push(py + u * sin + v * cos);
        }
        at += n;
    }
    Ok(out)
}

/// The module's operations of this file: 1 dropRepeats (flat x, y pairs in and out); 2 placeAlongPath; 3 chainRuns.
pub fn call(own: u32, input: Value) -> Result<Value, String> {
    match own {
        3 => {
            let f = |i: usize| match input.at(i) {
                Value::F64s(v) => Ok(v.clone()),
                _ => Err("the runs' lists must be Float64Arrays".to_string()),
            };
            let (pts, meta, tol) = (f(0)?, f(1)?, f(2)?);
            if meta.len() % 2 != 0 || tol.len() != 1 {
                return Err("the runs' meta must be (count, closed) pairs and the tolerance one number".into());
            }
            let total: usize = meta.chunks_exact(2).map(|m| m[0] as usize).sum();
            if total * 2 != pts.len() {
                return Err("the runs' points do not match their counts".into());
            }
            let (header, points) = chain_runs(&pts, &meta, tol[0]);
            Ok(Value::Arr(vec![Value::F64s(header), Value::F64s(points)]))
        }
        1 => match input.at(0) {
            Value::F64s(f) => Ok(Value::F64s(drop_repeats(f))),
            _ => Err("the points must be a Float64Array".into()),
        },
        2 => {
            let f = |i: usize| match input.at(i) {
                Value::F64s(v) => Ok(v.clone()),
                _ => Err("the placement's lists must be Float64Arrays".to_string()),
            };
            let (params, glyphs, runs, pts) = (f(0)?, f(1)?, f(2)?, f(3)?);
            if params.len() != 3 {
                return Err("the placement's parameters must be 3 numbers".into());
            }
            Ok(Value::F64s(place_along_path(&params, &glyphs, &runs, &pts)?))
        }
        _ => Err(format!("no operation {own} in outline points")),
    }
}
