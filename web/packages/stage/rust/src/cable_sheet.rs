//! cableSheetShapes.ts's cablingMarks, step for step (the same float operations in the same order as the TypeScript's body,
//! which still runs without stage.wasm as cablingMarksTs): module 14, op 1401. pathTag (op 1402) takes ccad_shapes' along
//! and pathLength. endPairs and cableNote (they sort with localeCompare) stay in TypeScript.
//!
//! The pairs cross as seven numbers each: span, shown at the first end, shown at the second, then the two places. The marks
//! answer flat, one record a mark: kind (0 arc, 1 home run), the pair's index, the end (home runs; 0 for an arc), the number
//! of line numbers and the line's points, the number of head numbers and the head's points, then the note's x, y, horizontal
//! and vertical alignment. The TypeScript builds the objects and the writing.

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;
use std::collections::HashSet;

const EPS: f64 = 1e-6;
/// where a home run starts, for its arm
const START: f64 = 0.4;
/// how high an arc bows, for its chord
const BOW: f64 = 0.2;
const ARC_POINTS: usize = 17;

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // cablingMarks: (the pairs flat, seven numbers each; arcs, percent; arm)
        1 => marks(input),
        // pathTag: (the points flat, x and y; the leader's rise)
        2 => path_tag(input),
        _ => Err(format!("no operation {own} in cable_sheet")),
    }
}

/// pathTag: the leader's three points (from the middle of the plan, up at 45 degrees, then level) and the writing's place and
/// alignment. The points are the plan with each repeated point (within EPS of the one before) dropped; the TypeScript body
/// (pathTagTs) builds the objects and the writing.
fn path_tag(input: &Value) -> Result<Value, String> {
    let flat = input.at(0).nums().ok_or_else(|| hand("the points are numbers"))?;
    let size = num(input.at(1))?;
    if flat.len() % 2 != 0 || flat.iter().any(|x| !x.is_finite()) {
        return Err(hand("points of two finite numbers"));
    }
    let points: Vec<P> = flat.chunks_exact(2).map(|c| (c[0], c[1])).collect();
    let mut plan: Vec<P> = Vec::with_capacity(points.len());
    for (i, &p) in points.iter().enumerate() {
        if i == 0 || js::hypot2(p.0 - points[i - 1].0, p.1 - points[i - 1].1) > EPS {
            plan.push(p);
        }
    }
    let (mid, dir) = crate::ccad_shapes::along_at(&plan, crate::ccad_shapes::path_length_of(&plan) / 2.0);
    // up and right, unless the path runs that way too
    let side = if (dir.0 + dir.1).abs() > (dir.1 - dir.0).abs() { -1.0 } else { 1.0 };
    let knee = (mid.0 + side * size, mid.1 + size);
    let end = (knee.0 + (side * size) / 2.0, knee.1);
    let (nx, ny, h, v) = note_out(end, (side, 0.0), size / 4.0);
    Ok(Value::F64s(vec![mid.0, mid.1, knee.0, knee.1, end.0, end.1, nx, ny, h, v]))
}

fn hand(why: &str) -> String {
    to_typescript(why)
}

fn num(v: &Value) -> Result<f64, String> {
    v.as_f64().filter(|x| x.is_finite()).ok_or_else(|| hand("a number that is finite"))
}

type P = (f64, f64);

/// cableSheetShapes.ts's at: the point p moved k along d.
fn at(p: P, d: P, k: f64) -> P {
    (p.0 + d.0 * k, p.1 + d.1 * k)
}

/// noteOut's alignment and place: the writing `gap` out from p along d (horizontal, vertical, then its x and y).
fn note_out(p: P, d: P, gap: f64) -> (f64, f64, f64, f64) {
    let q = at(p, d, gap);
    let h = if d.0 > 0.3 {
        1.0
    } else if d.0 < -0.3 {
        3.0
    } else {
        2.0
    };
    let v = if d.1 > 0.3 {
        5.0
    } else if d.1 < -0.3 {
        1.0
    } else {
        3.0
    };
    (q.0, q.1, h, v)
}

struct Pair {
    span: f64,
    shown: [bool; 2],
    at: [P; 2],
}

fn marks(input: &Value) -> Result<Value, String> {
    let flat = input.at(0).nums().ok_or_else(|| hand("the pairs are numbers"))?;
    let arcs = num(input.at(1))?;
    let arm = num(input.at(2))?;
    if flat.len() % 7 != 0 || flat.iter().any(|x| !x.is_finite()) {
        return Err(hand("pairs of seven finite numbers"));
    }
    let pairs: Vec<Pair> = flat
        .chunks_exact(7)
        .map(|c| Pair { span: c[0], shown: [c[1] != 0.0, c[2] != 0.0], at: [(c[3], c[4]), (c[5], c[6])] })
        .collect();

    // the arced pairs: the first `round(both × arcs%)` of those with both places shown and a span
    let both: Vec<usize> = (0..pairs.len()).filter(|&i| pairs[i].span > EPS && pairs[i].shown[0] && pairs[i].shown[1]).collect();
    let pct = js::min(100.0, js::max(0.0, arcs));
    let take = (js::round((both.len() as f64 * pct) / 100.0) as usize).min(both.len());
    let arced: HashSet<usize> = both[..take].iter().copied().collect();

    let mut out: Vec<f64> = Vec::new();
    for (idx, pr) in pairs.iter().enumerate() {
        if pr.span <= EPS {
            continue;
        }
        let span = pr.span;
        if arced.contains(&idx) {
            // a bow to the left of the way from the place further left (or lower) to the other
            let (a, b) = (pr.at[0], pr.at[1]);
            let (p, q) = if a.0 < b.0 - EPS || ((a.0 - b.0).abs() <= EPS && a.1 < b.1) { (a, b) } else { (b, a) };
            let d = ((q.0 - p.0) / span, (q.1 - p.1) / span);
            let n = (-d.1, d.0);
            let c = at(((p.0 + q.0) / 2.0, (p.1 + q.1) / 2.0), n, 2.0 * BOW * span);
            let mut line: Vec<P> = Vec::with_capacity(ARC_POINTS);
            for i in 0..ARC_POINTS {
                let t = i as f64 / (ARC_POINTS - 1) as f64;
                let u = 1.0 - t;
                line.push((u * u * p.0 + 2.0 * u * t * c.0 + t * t * q.0, u * u * p.1 + 2.0 * u * t * c.1 + t * t * q.1));
            }
            let (nx, ny, h, v) = note_out(line[(ARC_POINTS - 1) / 2], n, arm / 4.0);
            out.extend_from_slice(&[0.0, idx as f64, 0.0, (2 * line.len()) as f64]);
            for p in &line {
                out.extend_from_slice(&[p.0, p.1]);
            }
            out.push(0.0);
            out.extend_from_slice(&[nx, ny, h, v]);
            continue;
        }
        for k in 0..2usize {
            if !pr.shown[k] {
                continue;
            }
            let from = pr.at[k];
            let to = pr.at[1 - k];
            let d = ((to.0 - from.0) / span, (to.1 - from.1) / span);
            let n = (-d.1, d.0);
            let tip = at(from, d, arm);
            let head = arm / 4.0;
            let back = at(tip, d, -head);
            let line = [at(from, d, START * arm), tip];
            let heads = [tip, at(back, n, head / 2.5), at(back, n, -head / 2.5)];
            let (nx, ny, h, v) = note_out(tip, d, arm / 8.0);
            out.extend_from_slice(&[1.0, idx as f64, k as f64, 4.0]);
            for p in line {
                out.extend_from_slice(&[p.0, p.1]);
            }
            out.push(6.0);
            for p in heads {
                out.extend_from_slice(&[p.0, p.1]);
            }
            out.extend_from_slice(&[nx, ny, h, v]);
        }
    }
    Ok(Value::F64s(out))
}
