//! roofShapes.ts's maths, step for step (the same float operations in the same order as the TypeScript's bodies):
//! op 1 roofOutline (the outline anticlockwise, without repeated or collinear points), 2 sweepEdges (the straight
//! skeleton of an outline: its sweeps and ridges, or null), 3 joinedLines (the lines of a roof, each once and those
//! running on from each other as one), 4 grown (the outline moved out, or null), 5 eaveHeightFor, 6 bearingHeightFor,
//! 7 overhangFor and 8 pitchFor (the levels, and the pitch that makes them: scalar helpers routed for parity, pitchFor
//! bisecting bearingHeightFor), 9 roofProblem (what is wrong with a spec, or null).
//! buildRoof's solid (prism, sweep and the gable walls) stays in TypeScript, between these steps.
//!
//! Points come as a Float64Array of pairs (x, y), lines as quadruples, a section as [eave, vertical, thickness,
//! bearingInset]. A value that is not finite is handed back to the TypeScript (to_typescript).

use std::cmp::Ordering;
use std::f64::consts::PI;

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

#[derive(Clone, Copy, Debug, PartialEq)]
struct Pt {
    x: f64,
    y: f64,
}

#[derive(Clone, Copy)]
struct Corner {
    p: Pt,
    into: usize,
    out: usize,
}

#[derive(Clone, Copy)]
struct Sweep {
    edge: usize,
    a0: Pt,
    b0: Pt,
    a1: Pt,
    b1: Pt,
    t0: f64,
    t1: f64,
    before: usize,
    after: usize,
}

#[derive(Clone, Copy, PartialEq)]
enum Eave {
    Vertical,
    Square,
    Horizontal,
    Double,
}

#[derive(Clone, Copy)]
struct Section {
    eave: Eave,
    vertical: f64,
    thickness: f64,
    bearing_inset: f64,
}

fn sub(a: Pt, b: Pt) -> Pt {
    Pt { x: a.x - b.x, y: a.y - b.y }
}

fn dot(a: Pt, b: Pt) -> f64 {
    a.x * b.x + a.y * b.y
}

fn cross(a: Pt, b: Pt) -> f64 {
    a.x * b.y - a.y * b.x
}

fn along(p: Pt, v: Pt, t: f64) -> Pt {
    Pt { x: p.x + v.x * t, y: p.y + v.y * t }
}

fn signed_area(pts: &[Pt]) -> f64 {
    let mut a = 0.0;
    for (i, p) in pts.iter().enumerate() {
        a += cross(*p, pts[(i + 1) % pts.len()]);
    }
    a / 2.0
}

/// roofOutline: anticlockwise, without repeated or collinear points.
fn outline_clean(outline: &[Pt]) -> Vec<Pt> {
    let pts: Vec<Pt> = if signed_area(outline) < 0.0 { outline.iter().rev().copied().collect() } else { outline.to_vec() };
    let n = pts.len();
    let mut out = Vec::new();
    for i in 0..n {
        let p = pts[i];
        let before = pts[(i + n - 1) % n];
        let after = pts[(i + 1) % n];
        let a = sub(p, before);
        let b = sub(after, p);
        let la = js::hypot2(a.x, a.y);
        let lb = js::hypot2(b.x, b.y);
        if la > 1e-6 && lb > 1e-6 && (cross(a, b).abs() / (la * lb) > 1e-6 || dot(a, b) < 0.0) {
            out.push(p);
        }
    }
    out
}

/// edgeFrames: each edge's unit direction and its inward normal.
fn edge_frames(outline: &[Pt]) -> (Vec<Pt>, Vec<Pt>) {
    let n = outline.len();
    let mut dir = Vec::with_capacity(n);
    for i in 0..n {
        let d = sub(outline[(i + 1) % n], outline[i]);
        let l = js::hypot2(d.x, d.y);
        dir.push(Pt { x: d.x / l, y: d.y / l });
    }
    let inward = dir.iter().map(|d| Pt { x: -d.y, y: d.x }).collect();
    (dir, inward)
}

/// cornerSpeed: how fast the corner between two edges moves, each edge moving inward at its speed.
fn corner_speed(inward: &[Pt], speed: &[f64], into: usize, out: usize) -> Pt {
    let a = inward[into];
    let b = inward[out];
    let det = cross(a, b);
    if det.abs() < 1e-9 {
        return if dot(a, b) > 0.0 { Pt { x: a.x * speed[into], y: a.y * speed[into] } } else { Pt { x: 0.0, y: 0.0 } };
    }
    Pt { x: (speed[into] * b.y - speed[out] * a.y) / det, y: (a.x * speed[out] - b.x * speed[into]) / det }
}

/// grown: the outline's edges moved out by a distance; None where that turns an edge back on itself.
fn grown(outline: &[Pt], by: f64) -> Option<Vec<Pt>> {
    if by <= 0.0 {
        return Some(outline.to_vec());
    }
    let n = outline.len();
    let (dir, inward) = edge_frames(outline);
    let speed = vec![1.0; n];
    let out: Vec<Pt> = (0..n).map(|i| along(outline[i], corner_speed(&inward, &speed, (i + n - 1) % n, i), -by)).collect();
    if (0..n).all(|i| dot(sub(out[(i + 1) % n], out[i]), dir[i]) > 0.0) {
        Some(out)
    } else {
        None
    }
}

/// sweepEdges: the straight skeleton. The edges move inward, each at its speed, from event to event; an edge
/// shrinking to nothing joins its neighbours, and a corner turning inward that reaches an edge across the outline
/// splits the outline in two. An outline with no area left is finished. The stops are times the bands are cut at too.
fn sweep_edges(outline: &[Pt], speed: &[f64], stops: &[f64]) -> Option<(Vec<Sweep>, Vec<(Pt, Pt)>)> {
    let (dir, inward) = edge_frames(outline);
    let xs: Vec<f64> = outline.iter().map(|p| p.x).collect();
    let ys: Vec<f64> = outline.iter().map(|p| p.y).collect();
    let size = js::hypot2(js::max_of(&xs) - js::min_of(&xs), js::max_of(&ys) - js::min_of(&ys));
    let eps = size * 1e-7;
    let n = outline.len();
    let mut loops: Vec<Vec<Corner>> = vec![(0..n).map(|i| Corner { p: outline[i], into: (i + n - 1) % n, out: i }).collect()];
    let mut sweeps: Vec<Sweep> = Vec::new();
    let mut ridges: Vec<(Pt, Pt)> = Vec::new();
    let mut left: Vec<f64> = stops.iter().copied().filter(|t| *t > 0.0).collect();
    left.sort_by(|a, b| a.partial_cmp(b).unwrap_or(Ordering::Equal));
    let mut now = 0.0;
    let limit = 40 * n + 200;
    let mut guard = 0usize;
    while !loops.is_empty() {
        if guard > limit {
            return None;
        }
        guard += 1;
        let mut soonest = f64::INFINITY;
        let mut split: Option<(usize, usize, usize)> = None;
        for (l, lp) in loops.iter().enumerate() {
            let m = lp.len();
            let v: Vec<Pt> = lp.iter().map(|c| corner_speed(&inward, speed, c.into, c.out)).collect();
            for i in 0..m {
                let j = (i + 1) % m;
                let e = lp[i].out;
                let closing = dot(sub(v[j], v[i]), dir[e]);
                if closing < -1e-12 {
                    soonest = js::min(soonest, js::max(0.0, -dot(sub(lp[j].p, lp[i].p), dir[e]) / closing));
                }
            }
            for r in 0..m {
                let c = lp[r];
                if cross(dir[c.into], dir[c.out]) > -1e-9 {
                    continue;
                }
                for i in 0..m {
                    let j = (i + 1) % m;
                    if i == r || j == r {
                        continue;
                    }
                    let e = lp[i].out;
                    let rate = dot(v[r], inward[e]) - speed[e];
                    if rate > -1e-12 {
                        continue;
                    }
                    let gap = dot(sub(c.p, lp[i].p), inward[e]);
                    let dt = -gap / rate;
                    if dt < -eps / rate.abs() || dt >= soonest {
                        continue;
                    }
                    let t = js::max(0.0, dt);
                    let hit = along(c.p, v[r], t);
                    let from = dot(sub(hit, along(lp[i].p, v[i], t)), dir[e]);
                    let to = dot(sub(along(lp[j].p, v[j], t), hit), dir[e]);
                    if from < -eps || to < -eps {
                        continue;
                    }
                    soonest = t;
                    split = Some((l, r, i));
                }
            }
        }
        if !soonest.is_finite() {
            return None;
        }
        // a stop before the event comes first, and cuts the bands there with nothing else happening
        let stop = left.first().copied();
        let stopped = matches!(stop, Some(s) if now + soonest >= s);
        let dt = if stopped { stop.unwrap_or(0.0) - now } else { soonest };
        if stopped {
            left.remove(0);
        }
        let mut moved_loops: Vec<Vec<Corner>> = Vec::with_capacity(loops.len());
        for lp in &loops {
            let m = lp.len();
            let moved: Vec<Corner> = lp.iter().map(|c| Corner { p: along(c.p, corner_speed(&inward, speed, c.into, c.out), dt), into: c.into, out: c.out }).collect();
            if dt > 0.0 {
                for i in 0..m {
                    let j = (i + 1) % m;
                    let e = lp[i].out;
                    if speed[e] > 0.0 {
                        sweeps.push(Sweep { edge: e, a0: lp[i].p, b0: lp[j].p, a1: moved[i].p, b1: moved[j].p, t0: now, t1: now + dt, before: lp[i].into, after: lp[j].out });
                    }
                }
            }
            moved_loops.push(moved);
        }
        loops = moved_loops;
        now += dt;
        let event = if stopped { None } else { split };
        if let Some((li, ci, ei)) = event {
            let lp = loops[li].clone();
            let m = lp.len();
            let r = lp[ci];
            let e = lp[ei].out;
            let run = |from: usize, to: usize| -> Vec<Corner> {
                let mut out = Vec::new();
                let mut i = from;
                while i != to {
                    out.push(lp[i]);
                    i = (i + 1) % m;
                }
                out
            };
            let next = (ei + 1) % m;
            let after = (ci + 1) % m;
            let mut next_loops: Vec<Vec<Corner>> = Vec::with_capacity(loops.len() + 1);
            for (k, l) in loops.iter().enumerate() {
                if k != li {
                    next_loops.push(l.clone());
                }
            }
            let mut a = vec![Corner { p: r.p, into: r.into, out: e }];
            a.extend(run(next, ci));
            let mut b = vec![Corner { p: r.p, into: e, out: r.out }];
            b.extend(run(after, next));
            next_loops.push(a);
            next_loops.push(b);
            loops = next_loops;
        }
        // corners that have met are one, keeping the edges either side of them
        let mut next_loops: Vec<Vec<Corner>> = Vec::new();
        for lp in &loops {
            let mut kept: Vec<Corner> = Vec::new();
            for c in lp {
                let merge = match kept.last() {
                    Some(last) => js::hypot2(last.p.x - c.p.x, last.p.y - c.p.y) < eps,
                    None => false,
                };
                if merge {
                    let k = kept.len() - 1;
                    kept[k].out = c.out;
                } else {
                    kept.push(*c);
                }
            }
            if kept.len() > 1 {
                let first = kept[0];
                let last = kept[kept.len() - 1];
                if js::hypot2(last.p.x - first.p.x, last.p.y - first.p.y) < eps {
                    kept[0].into = last.into;
                    kept.pop();
                }
            }
            let pts: Vec<Pt> = kept.iter().map(|c| c.p).collect();
            if kept.len() >= 3 && signed_area(&pts).abs() > size * size * 1e-9 {
                next_loops.push(kept);
                continue;
            }
            let m = kept.len();
            for i in 0..m {
                let c = kept[i];
                let d = kept[(i + 1) % m];
                if kept.len() > 1 && js::hypot2(c.p.x - d.p.x, c.p.y - d.p.y) > eps {
                    ridges.push((c.p, d.p));
                }
            }
        }
        loops = next_loops;
    }
    Some((sweeps, ridges))
}

/// joinedLines: each line once, and those running on from each other, or overlapping, as one.
fn joined_lines(raw: &[(Pt, Pt)], tiny: f64) -> Vec<(Pt, Pt)> {
    let same = |a: Pt, b: Pt| js::hypot2(a.x - b.x, a.y - b.y) < tiny;
    let mut lines: Vec<(Pt, Pt)> = Vec::new();
    for &(a, b) in raw {
        if same(a, b) {
            continue;
        }
        if !lines.iter().any(|&(p, q)| (same(p, a) && same(q, b)) || (same(p, b) && same(q, a))) {
            lines.push((a, b));
        }
    }
    let mut joined = true;
    while joined {
        joined = false;
        'outer: for i in 0..lines.len() {
            for j in (i + 1)..lines.len() {
                let (a, b) = lines[i];
                let (c, d) = lines[j];
                let u = sub(b, a);
                let lu = js::hypot2(u.x, u.y);
                let off = |p: Pt| cross(u, sub(p, a)).abs() / lu;
                if off(c) > tiny || off(d) > tiny {
                    continue;
                }
                let pos = |p: Pt| dot(sub(p, a), u) / lu;
                // in line, they must also touch
                if js::max(pos(c), pos(d)) < -tiny || js::min(pos(c), pos(d)) > lu + tiny {
                    continue;
                }
                let mut ends = [(a, 0.0), (b, lu), (c, pos(c)), (d, pos(d))];
                ends.sort_by(|x, y| {
                    let diff = x.1 - y.1;
                    if diff < 0.0 {
                        Ordering::Less
                    } else if diff > 0.0 {
                        Ordering::Greater
                    } else {
                        Ordering::Equal
                    }
                });
                lines[i] = (ends[0].0, ends[3].0);
                lines.remove(j);
                joined = true;
                break 'outer;
            }
        }
    }
    lines
}

/// eaveRise: how high the top of the roof is at the eave edge, above the Eave Height.
fn eave_rise(s: &Section, pitch: f64) -> f64 {
    let plumb = s.thickness / js::cos(pitch);
    match s.eave {
        Eave::Vertical => plumb,
        Eave::Square => s.thickness * js::cos(pitch),
        Eave::Horizontal => 0.0,
        Eave::Double => js::min(s.vertical, plumb),
    }
}

/// undersideDrop: the underside's height at a distance in from the eave edge, above the top of the eave edge.
fn underside_drop(s: &Section, pitch: f64, t: f64) -> f64 {
    t * js::tan(pitch) - s.thickness / js::cos(pitch)
}

fn eave_height_for(s: &Section, pitch: f64, bearing: f64, overhang: f64) -> f64 {
    bearing - underside_drop(s, pitch, overhang + s.bearing_inset) - eave_rise(s, pitch)
}

fn bearing_height_for(s: &Section, pitch: f64, eave: f64, overhang: f64) -> f64 {
    eave + eave_rise(s, pitch) + underside_drop(s, pitch, overhang + s.bearing_inset)
}

/// overhangFor: None where no overhang makes those levels, or one less than none.
fn overhang_for(s: &Section, pitch: f64, eave: f64, bearing: f64) -> Option<f64> {
    let o = (bearing - eave - eave_rise(s, pitch) + s.thickness / js::cos(pitch)) / js::tan(pitch) - s.bearing_inset;
    if o >= 0.0 {
        Some(o)
    } else {
        None
    }
}

/// pitchFor: the pitch, radians, that makes those levels by bisection; None where none does.
fn pitch_for(s: &Section, eave: f64, bearing: f64, overhang: f64) -> Option<f64> {
    let miss = |p: f64| bearing_height_for(s, p, eave, overhang) - bearing;
    let mut lo = (0.5 * PI) / 180.0;
    let mut hi = (85.0 * PI) / 180.0;
    if miss(lo) > 0.0 || miss(hi) < 0.0 {
        return None;
    }
    for _ in 0..60 {
        let mid = (lo + hi) / 2.0;
        if miss(mid) > 0.0 {
            hi = mid;
        } else {
            lo = mid;
        }
    }
    Some((lo + hi) / 2.0)
}

/// roofProblem: the message for a spec that can't make a roof, or None. The outline and gables come as their counts.
fn roof_problem(pitch: f64, thickness: f64, overhang: f64, bearing_inset: f64, eave: &str, vertical: f64, outline_len: usize, gables: usize) -> Option<&'static str> {
    if !(pitch > 0.0) || pitch >= PI / 2.0 {
        return Some("The pitch must be more than 0° and less than 90°.");
    }
    if !(thickness > 0.0) {
        return Some("The roof needs a thickness.");
    }
    if overhang < 0.0 || bearing_inset < 0.0 {
        return Some("The overhang and bearing inset can't be less than 0.");
    }
    if eave == "double" && vertical < 0.0 {
        return Some("A double cut's vertical can't be less than 0.");
    }
    if outline_len < 3 {
        return Some("A roof needs an outline of three sides or more.");
    }
    if gables >= outline_len {
        return Some("A roof needs at least one edge that isn't a gable.");
    }
    None
}

fn num(v: &Value) -> Result<f64, String> {
    let x = v.as_f64().ok_or_else(|| "a number is expected".to_string())?;
    if !x.is_finite() {
        return Err(to_typescript("a roof number is not finite"));
    }
    Ok(x)
}

fn nums(v: &Value) -> Result<Vec<f64>, String> {
    let f = v.nums().ok_or("the numbers must be a list of numbers")?;
    if !f.iter().all(|x| x.is_finite()) {
        return Err(to_typescript("a roof number is not finite"));
    }
    Ok(f)
}

fn points(v: &Value) -> Result<Vec<Pt>, String> {
    let f = nums(v)?;
    if f.len() % 2 != 0 {
        return Err("the points come in pairs".into());
    }
    Ok(f.chunks_exact(2).map(|c| Pt { x: c[0], y: c[1] }).collect())
}

fn section_of(v: &Value) -> Result<Section, String> {
    let eave = match v.at(0).as_str().ok_or("the eave cut is a word")? {
        "vertical" => Eave::Vertical,
        "square" => Eave::Square,
        "horizontal" => Eave::Horizontal,
        "double" => Eave::Double,
        _ => return Err(to_typescript("an eave cut is not one of the cuts")),
    };
    Ok(Section { eave, vertical: num(v.at(1))?, thickness: num(v.at(2))?, bearing_inset: num(v.at(3))? })
}

fn pt_value(p: &Pt) -> Value {
    Value::from(Obj::new().set("x", p.x).set("y", p.y))
}

fn pt_list(pts: &[Pt]) -> Value {
    Value::Arr(pts.iter().map(pt_value).collect())
}

fn line_value(l: &(Pt, Pt)) -> Value {
    Value::Arr(vec![pt_value(&l.0), pt_value(&l.1)])
}

fn sweep_value(s: &Sweep) -> Value {
    Value::from(
        Obj::new()
            .set("edge", s.edge as f64)
            .set("a0", pt_value(&s.a0))
            .set("b0", pt_value(&s.b0))
            .set("a1", pt_value(&s.a1))
            .set("b1", pt_value(&s.b1))
            .set("t0", s.t0)
            .set("t1", s.t1)
            .set("before", s.before as f64)
            .set("after", s.after as f64),
    )
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // roofOutline(points)
        1 => Ok(pt_list(&outline_clean(&points(input.at(0))?))),
        // sweepEdges(outline, speed, stops): { sweeps, ridges }, or null
        2 => {
            let outline = points(input.at(0))?;
            let speed = nums(input.at(1))?;
            let stops = nums(input.at(2))?;
            if speed.len() != outline.len() {
                return Err("each edge has a speed".into());
            }
            Ok(match sweep_edges(&outline, &speed, &stops) {
                Some((sweeps, ridges)) => Value::from(
                    Obj::new()
                        .set("sweeps", Value::Arr(sweeps.iter().map(sweep_value).collect()))
                        .set("ridges", Value::Arr(ridges.iter().map(line_value).collect())),
                ),
                None => Value::Null,
            })
        }
        // joinedLines(lines as quadruples, tiny)
        3 => {
            let f = nums(input.at(0))?;
            if f.len() % 4 != 0 {
                return Err("the lines come in fours".into());
            }
            let lines: Vec<(Pt, Pt)> = f.chunks_exact(4).map(|c| (Pt { x: c[0], y: c[1] }, Pt { x: c[2], y: c[3] })).collect();
            let tiny = num(input.at(1))?;
            Ok(Value::Arr(joined_lines(&lines, tiny).iter().map(line_value).collect()))
        }
        // grown(outline, by): the points, or null
        4 => {
            let outline = points(input.at(0))?;
            let by = num(input.at(1))?;
            Ok(match grown(&outline, by) {
                Some(out) => pt_list(&out),
                None => Value::Null,
            })
        }
        // eaveHeightFor(section, pitch, bearing, overhang)
        5 => Ok(Value::Num(eave_height_for(&section_of(input.at(0))?, num(input.at(1))?, num(input.at(2))?, num(input.at(3))?))),
        // bearingHeightFor(section, pitch, eave, overhang)
        6 => Ok(Value::Num(bearing_height_for(&section_of(input.at(0))?, num(input.at(1))?, num(input.at(2))?, num(input.at(3))?))),
        // overhangFor(section, pitch, eave, bearing): the overhang, or null
        7 => Ok(match overhang_for(&section_of(input.at(0))?, num(input.at(1))?, num(input.at(2))?, num(input.at(3))?) {
            Some(o) => Value::Num(o),
            None => Value::Null,
        }),
        // pitchFor(section, eave, bearing, overhang): the pitch, or null
        8 => Ok(match pitch_for(&section_of(input.at(0))?, num(input.at(1))?, num(input.at(2))?, num(input.at(3))?) {
            Some(p) => Value::Num(p),
            None => Value::Null,
        }),
        // roofProblem(pitch, thickness, overhang, bearingInset, eave, vertical, outlineLength, gablesCount): the message, or null
        9 => {
            let eave = input.at(4).as_str().ok_or("the eave cut is a word")?;
            let outline_len = num(input.at(6))?;
            let gables = num(input.at(7))?;
            Ok(match roof_problem(num(input.at(0))?, num(input.at(1))?, num(input.at(2))?, num(input.at(3))?, eave, num(input.at(5))?, outline_len as usize, gables as usize) {
                Some(msg) => Value::from(msg),
                None => Value::Null,
            })
        }
        _ => Err(format!("no roof shape operation {own}")),
    }
}
