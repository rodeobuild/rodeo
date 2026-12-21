//! outlines.ts's dropRepeats in Rust (module 67, op 6701), step for step: a point that repeats the one before it (within
//! 1e-7 on each axis) is dropped, and so is a last point that repeats the first. The points cross as one flat list of
//! x, y pairs in and out, so a call is one crossing per outline.

use rodeo_format::Value;

const EPS: f64 = 1e-7;

fn same(a: [f64; 2], b: [f64; 2]) -> bool {
    (a[0] - b[0]).abs() < EPS && (a[1] - b[1]).abs() < EPS
}

/// dropRepeats: no repeat in a row, and no last point that repeats the first.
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

/// The module's operations of this file: 1 dropRepeats (flat x, y pairs in and out); 2 placeAlongPath.
pub fn call(own: u32, input: Value) -> Result<Value, String> {
    match own {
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
