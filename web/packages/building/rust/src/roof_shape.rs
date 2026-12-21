//! roofShapes.ts's maths, step for step (the same float operations in the same order as the TypeScript's bodies):
//! op 1 roofOutline (the outline anticlockwise, without repeated or collinear points), 2 sweepEdges (the straight
//! skeleton of an outline: its sweeps and ridges, or null), 3 joinedLines (the lines of a roof, each once and those
//! running on from each other as one), 4 grown (the outline moved out, or null), 5 eaveHeightFor, 6 bearingHeightFor,
//! 7 overhangFor and 8 pitchFor (the levels, and the pitch that makes them: scalar helpers routed for parity, pitchFor
//! bisecting bearingHeightFor), 9 roofProblem (what is wrong with a spec, or null).
//! 10 buildRoof (the whole roof in one call: its eave line, lines, solid, area, eave top and ridge height; null where
//! it can't be worked out). Its gable walls use geom's prism and pointInPolygon, copied here step for step.
//! 11 roofTopArea (the summed areas of the dormer roof faces, roof.ts's faceArea in order).
//!
//! Points come as a Float64Array of pairs (x, y), lines as quadruples, a section as [eave, vertical, thickness,
//! bearingInset]. A value that is not finite is handed back to the TypeScript (to_typescript).

use std::cmp::Ordering;
use std::f64::consts::PI;

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Pt {
    pub(crate) x: f64,
    pub(crate) y: f64,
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
pub(crate) enum Eave {
    Vertical,
    Square,
    Horizontal,
    Double,
}

#[derive(Clone, Copy)]
pub(crate) struct Section {
    pub(crate) eave: Eave,
    pub(crate) vertical: f64,
    pub(crate) thickness: f64,
    pub(crate) bearing_inset: f64,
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
pub(crate) fn outline_clean(outline: &[Pt]) -> Vec<Pt> {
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
pub(crate) fn roof_problem(pitch: f64, thickness: f64, overhang: f64, bearing_inset: f64, eave: &str, vertical: f64, outline_len: usize, gables: usize) -> Option<&'static str> {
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

pub(crate) fn nums(v: &Value) -> Result<Vec<f64>, String> {
    let f = v.nums().ok_or("the numbers must be a list of numbers")?;
    if !f.iter().all(|x| x.is_finite()) {
        return Err(to_typescript("a roof number is not finite"));
    }
    Ok(f)
}

pub(crate) fn points(v: &Value) -> Result<Vec<Pt>, String> {
    let f = nums(v)?;
    if f.len() % 2 != 0 {
        return Err("the points come in pairs".into());
    }
    Ok(f.chunks_exact(2).map(|c| Pt { x: c[0], y: c[1] }).collect())
}

pub(crate) fn section_of(v: &Value) -> Result<Section, String> {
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

/// roofShapes.ts's face: the points with repeats taken out (within 1e-6 across and up), as flat x, y, z; None under three.
fn face(points: &[(Pt, f64)]) -> Option<Vec<f64>> {
    let mut out: Vec<(Pt, f64)> = Vec::new();
    for &q in points {
        let keep = match out.last() {
            None => true,
            Some(last) => js::hypot2(last.0.x - q.0.x, last.0.y - q.0.y) > 1e-6 || (last.1 - q.1).abs() > 1e-6,
        };
        if keep {
            out.push(q);
        }
    }
    while out.len() > 1 {
        let (f, l) = (out[0], out[out.len() - 1]);
        if js::hypot2(f.0.x - l.0.x, f.0.y - l.0.y) < 1e-6 && (f.1 - l.1).abs() < 1e-6 {
            out.pop();
        } else {
            break;
        }
    }
    if out.len() >= 3 {
        Some(out.iter().flat_map(|(p, z)| [p.x, p.y, *z]).collect())
    } else {
        None
    }
}

/// geom's solids3d area2: twice the signed area of a ring, the shoelace sum from 0.
fn area2(pts: &[Pt]) -> f64 {
    let n = pts.len();
    pts.iter().enumerate().fold(0.0, |a, (i, p)| {
        let q = pts[(i + 1) % n];
        a + p.x * q.y - q.x * p.y
    })
}

/// geom's prismTs for one outline: its caps triangulated by earcut (anticlockwise, the top's triangles as earcut gives them),
/// then its sides as quads.
pub(crate) fn geom_prism(ring: &[Pt], z0: f64, z1: f64) -> Vec<Vec<f64>> {
    geom_prism_rings(&[ring.to_vec()], z0, z1)
}

/// geom's prismTs over outlines (the first the outer ring, the rest holes): each turned to its side, the caps
/// triangulated by earcut with the holes, then the sides as quads, ring by ring.
pub(crate) fn geom_prism_rings(outlines: &[Vec<Pt>], z0: f64, z1: f64) -> Vec<Vec<f64>> {
    // rings = outlines.map((o, i) => (area2(o) < 0 === (i === 0) ? reverse : copy))
    let rings: Vec<Vec<Pt>> = outlines
        .iter()
        .enumerate()
        .map(|(i, o)| if (area2(o) < 0.0) == (i == 0) { o.iter().rev().copied().collect() } else { o.clone() })
        .collect();
    let flat: Vec<Pt> = rings.iter().flatten().copied().collect();
    let mut holes: Vec<usize> = Vec::new();
    let mut count = 0usize;
    for (i, r) in rings.iter().enumerate() {
        if i > 0 {
            holes.push(count);
        }
        count += r.len();
    }
    let flat_xy: Vec<f64> = flat.iter().flat_map(|p| [p.x, p.y]).collect();
    let tris = rodeo_format::earcut::earcut(&flat_xy, &holes, 2);
    let mut faces: Vec<Vec<f64>> = Vec::new();
    for t in tris.chunks_exact(3) {
        let (a, mut b, mut c) = (flat[t[0]], flat[t[1]], flat[t[2]]);
        if area2(&[a, b, c]) < 0.0 {
            std::mem::swap(&mut b, &mut c);
        }
        faces.push(vec![a.x, a.y, z1, b.x, b.y, z1, c.x, c.y, z1]);
        faces.push(vec![a.x, a.y, z0, c.x, c.y, z0, b.x, b.y, z0]);
    }
    for r in &rings {
        for (i, a) in r.iter().enumerate() {
            let b = r[(i + 1) % r.len()];
            faces.push(vec![a.x, a.y, z0, b.x, b.y, z0, b.x, b.y, z1, a.x, a.y, z1]);
        }
    }
    faces
}

/// geom's pointInPolygon (the same ray test).
fn point_in_polygon(p: Pt, pts: &[Pt]) -> bool {
    let mut inside = false;
    let n = pts.len();
    let mut j = n.wrapping_sub(1);
    for i in 0..n {
        let (a, b) = (pts[i], pts[j]);
        if (a.y > p.y) != (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x {
            inside = !inside;
        }
        j = i;
    }
    inside
}

fn dist(a: Pt, b: Pt) -> f64 {
    js::hypot2(a.x - b.x, a.y - b.y)
}

/// roofShapes.ts's gableWall: the wall under gable edge `i`, from the underside's lowest point along the wall up to the
/// underside, its outer face on the outline, as faces (flat x, y, z).
#[allow(clippy::too_many_arguments)]
fn gable_wall(outline: &[Pt], gable: f64, sweeps: &[Sweep], eaves: &[Pt], i: usize, under: &dyn Fn(f64) -> f64, tan_ratio: &dyn Fn(usize) -> f64) -> Vec<Vec<f64>> {
    let n = outline.len();
    let a = outline[i];
    let b = outline[(i + 1) % n];
    let d = sub(b, a);
    let length = js::hypot2(d.x, d.y);
    let u = Pt { x: d.x / length, y: d.y / length };
    let (_, inward) = edge_frames(eaves);
    let at = |t: f64| along(a, u, t);
    let mut cuts = vec![0.0, length];
    for w in sweeps {
        let ring = [w.a0, w.b0, w.b1, w.a1];
        for k in 0..4 {
            let p = ring[k];
            let e = sub(ring[(k + 1) % 4], p);
            let det = cross(u, e);
            if det.abs() < 1e-9 {
                continue;
            }
            let o = sub(p, a);
            let t = cross(o, e) / det;
            let r = cross(o, u) / det;
            if t > 0.0 && t < length && r >= 0.0 && r <= 1.0 {
                cuts.push(t);
            }
        }
    }
    cuts.sort_by(|x, y| x.partial_cmp(y).unwrap_or(Ordering::Equal));
    let mut profile: Vec<Pt> = Vec::new();
    for k in 0..cuts.len().saturating_sub(1) {
        let (t0, t1) = (cuts[k], cuts[k + 1]);
        if t1 - t0 < 1e-3 {
            continue;
        }
        // just inside the wall's face, which with no overhang is on the roof's edge
        let mid = along(at((t0 + t1) / 2.0), Pt { x: -u.y, y: u.x }, 0.5);
        let over = match sweeps.iter().find(|w| point_in_polygon(mid, &[w.a0, w.b0, w.b1, w.a1])) {
            Some(w) => w,
            None => continue,
        };
        let height = |t: f64| under(js::max(0.0, dot(sub(at(t), eaves[over.edge]), inward[over.edge])) * tan_ratio(over.edge));
        profile.push(Pt { x: t0, y: height(t0) });
        profile.push(Pt { x: t1, y: height(t1) });
    }
    if profile.len() < 2 {
        return vec![];
    }
    let base = profile.iter().fold(f64::INFINITY, |m, p| m.min(p.y));
    let tops: Vec<Pt> = profile
        .iter()
        .enumerate()
        .filter(|(k, p)| *k == 0 || dist(**p, profile[k - 1]) > 1e-3)
        .map(|(_, p)| *p)
        .rev()
        .collect();
    let last = profile[profile.len() - 1];
    let all: Vec<Pt> = [Pt { x: profile[0].x, y: base }, Pt { x: last.x, y: base }].into_iter().chain(tops).collect();
    let ring: Vec<Pt> = all.iter().enumerate().filter(|(k, p)| dist(**p, all[(k + 1) % all.len()]) > 1e-3).map(|(_, p)| *p).collect();
    if ring.len() < 3 {
        return vec![];
    }
    // the profile's x along the wall, y up, and z outward: right-handed, so its faces stay facing out
    let out = Pt { x: u.y, y: -u.x };
    geom_prism(&ring, -gable, 0.0)
        .into_iter()
        .map(|f| {
            let mut q = Vec::with_capacity(f.len());
            for k in (0..f.len()).step_by(3) {
                let p = along(along(a, u, f[k]), out, f[k + 2]);
                q.push(p.x);
                q.push(p.y);
                q.push(f[k + 1]);
            }
            q
        })
        .collect()
}

/// roofShapes.ts's eaveTop: the highest corner of the faces at a corner of the eave line.
fn eave_top(faces: &[Vec<f64>], eaves: &[Pt]) -> f64 {
    let mut top = f64::NEG_INFINITY;
    for f in faces {
        let mut i = 0;
        while i + 2 < f.len() {
            if eaves.iter().any(|e| js::hypot2(e.x - f[i], e.y - f[i + 1]) < 1e-3) {
                top = js::max(top, f[i + 2]);
            }
            i += 3;
        }
    }
    top
}

/// roofShapes.ts's highest: the highest corner of the faces.
fn highest(faces: &[Vec<f64>]) -> f64 {
    let mut top = f64::NEG_INFINITY;
    for f in faces {
        let mut i = 2;
        while i < f.len() {
            top = js::max(top, f[i]);
            i += 3;
        }
    }
    top
}

/// roofShapes.ts's buildRoof, in full (roofProblem is checked by the caller): the eave line, the lines, the solid's
/// faces, the area, and the eave top and the ridge height, in one go.
pub(crate) struct BuiltRoof {
    pub(crate) eaves: Vec<Pt>,
    pub(crate) lines: Vec<(Pt, Pt)>,
    pub(crate) faces: Vec<Vec<f64>>,
    pub(crate) area: f64,
    pub(crate) eave_top: f64,
    pub(crate) highest: f64,
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn build_roof(section: &Section, pitch: f64, bearing: f64, overhang: f64, gable_wall_depth: f64, outline: &[Pt], gables: &[usize], slopes: &[(usize, f64)]) -> Option<BuiltRoof> {
    let eaves = grown(outline, overhang)?;
    let tan = js::tan(pitch);
    let plumb = section.thickness / js::cos(pitch);
    let eave_z = eave_height_for(section, pitch, bearing, overhang);
    let rise = eave_rise(section, pitch);
    let top0 = eave_z + rise;
    // where the underside starts, the eave's cut running to it from the eave edge
    let start = match section.eave {
        Eave::Square => section.thickness * js::sin(pitch),
        Eave::Horizontal => section.thickness / js::sin(pitch),
        Eave::Double => (plumb - rise) / tan,
        Eave::Vertical => 0.0,
    };
    let fascia = match section.eave {
        Eave::Square | Eave::Horizontal => 0.0,
        Eave::Vertical => plumb,
        Eave::Double => rise,
    };
    let cut_slope = if section.eave == Eave::Square { -js::cos(pitch) / js::sin(pitch) } else { 0.0 };
    let tan_of = |e: usize| -> f64 {
        match slopes.iter().find(|(k, _)| *k == e) {
            Some((_, rad)) => js::tan(*rad),
            None => tan,
        }
    };
    let is_gable = |e: usize| gables.contains(&e);
    let speed: Vec<f64> = (0..eaves.len()).map(|i| if is_gable(i) { 0.0 } else { tan / tan_of(i) }).collect();
    let stops = if start > 0.0 { vec![start] } else { vec![] };
    let (sweeps, ridges) = sweep_edges(&eaves, &speed, &stops)?;
    let top = |t: f64| top0 + t * tan;
    let under = |t: f64| if t < start - 1e-6 { top0 - fascia + cut_slope * t } else { top0 - plumb + t * tan };

    let mut solid: Vec<Vec<f64>> = Vec::new();
    let add = |solid: &mut Vec<Vec<f64>>, pts: &[(Pt, f64)]| {
        if let Some(f) = face(pts) {
            solid.push(f);
        }
    };
    // the plumb side of the roof going from p to q, the roof on its left
    let side = |solid: &mut Vec<Vec<f64>>, p: Pt, q: Pt, tp: f64, tq: f64| add(solid, &[(p, top(tp)), (p, under(tp)), (q, under(tq)), (q, top(tq))]);
    for b in &sweeps {
        add(&mut solid, &[(b.a0, top(b.t0)), (b.b0, top(b.t0)), (b.b1, top(b.t1)), (b.a1, top(b.t1))]);
        add(&mut solid, &[(b.a1, under(b.t1)), (b.b1, under(b.t1)), (b.b0, under(b.t0)), (b.a0, under(b.t0))]);
        if b.t0 == 0.0 && fascia > 0.0 {
            side(&mut solid, b.a0, b.b0, 0.0, 0.0);
        }
        if is_gable(b.before) {
            side(&mut solid, b.a1, b.a0, b.t1, b.t0);
        }
        if is_gable(b.after) {
            side(&mut solid, b.b0, b.b1, b.t0, b.t1);
        }
    }
    if gable_wall_depth > 0.0 {
        for &i in gables {
            solid.extend(gable_wall(outline, gable_wall_depth, &sweeps, &eaves, i, &under, &|e: usize| tan_of(e) / tan));
        }
    }
    let mut raw: Vec<(Pt, Pt)> = ridges;
    for b in &sweeps {
        if !is_gable(b.before) {
            raw.push((b.a0, b.a1));
        }
        if !is_gable(b.after) {
            raw.push((b.b0, b.b1));
        }
    }
    let mut area = 0.0;
    for b in &sweeps {
        let slope = slopes.iter().find(|(k, _)| *k == b.edge).map(|(_, r)| *r).unwrap_or(pitch);
        area += signed_area(&[b.a0, b.b0, b.b1, b.a1]).abs() / js::cos(slope);
    }
    let xs: Vec<f64> = eaves.iter().map(|p| p.x).collect();
    let max_x = xs.iter().fold(f64::NEG_INFINITY, |m, &x| js::max(m, x));
    let min_x = xs.iter().fold(f64::INFINITY, |m, &x| js::min(m, x));
    let tiny = (max_x - min_x) * 1e-5 + 1e-6;
    let lines = joined_lines(&raw, tiny);
    let eave_top_v = eave_top(&solid, &eaves);
    let highest_v = highest(&solid);
    Some(BuiltRoof { eaves, lines, faces: solid, area, eave_top: eave_top_v, highest: highest_v })
}

/// buildRoof's numbers: the pitch, the bearing height, the overhang and the gable wall's depth; the outline's corners
/// flat; the gables (their edge numbers, in order); and the slopes, each edge then its pitch in radians.
fn roof_of(input: &Value) -> Result<Value, String> {
    let section = section_of(input.at(0))?;
    let vals = nums(input.at(1))?;
    if vals.len() != 4 {
        return Err(to_typescript("the roof's pitch, bearing, overhang and gable wall come as four numbers"));
    }
    let outline = points(input.at(2))?;
    let gables: Vec<usize> = nums(input.at(3))?.iter().map(|&e| e as usize).collect();
    let slope_flat = nums(input.at(4))?;
    if slope_flat.len() % 2 != 0 {
        return Err(to_typescript("the slopes come as edge and pitch pairs"));
    }
    let slopes: Vec<(usize, f64)> = slope_flat.chunks_exact(2).map(|c| (c[0] as usize, c[1])).collect();
    let built = build_roof(&section, vals[0], vals[1], vals[2], vals[3], &outline, &gables, &slopes);
    Ok(match built {
        None => Value::Null,
        Some(r) => {
            let face_lens: Vec<f64> = r.faces.iter().map(|f| f.len() as f64).collect();
            let coords: Vec<f64> = r.faces.iter().flatten().copied().collect();
            let lines: Vec<f64> = r.lines.iter().flat_map(|(a, b)| [a.x, a.y, b.x, b.y]).collect();
            Value::from(
                Obj::new()
                    .set("eaves", Value::Nums(r.eaves.iter().flat_map(|p| [p.x, p.y]).collect()))
                    .set("lines", Value::Nums(lines))
                    .set("faceLens", Value::Nums(face_lens))
                    .set("coords", Value::F64s(coords))
                    .set("area", r.area)
                    .set("eaveTop", r.eave_top)
                    .set("highest", r.highest),
            )
        }
    })
}

/// roof.ts's faceArea: the area of a planar face (flat x, y, z points), from the sum of its edges' cross terms.
fn face_area(f: &[f64]) -> Result<f64, String> {
    if f.len() % 3 != 0 || f.iter().any(|x| !x.is_finite()) {
        return Err(to_typescript("a face is whole points with finite coordinates"));
    }
    let count = f.len() / 3;
    let p = |i: usize| [f[3 * i], f[3 * i + 1], f[3 * i + 2]];
    let mut n = [0.0f64; 3];
    for i in 0..count {
        let a = p(i);
        let b = p((i + 1) % count);
        n = [n[0] + (a[1] - b[1]) * (a[2] + b[2]), n[1] + (a[2] - b[2]) * (a[0] + b[0]), n[2] + (a[0] - b[0]) * (a[1] + b[1])];
    }
    Ok(js::hypot3(n[0], n[1], n[2]) / 2.0)
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // roofTopArea(faces): the faces' areas summed in order (roof.ts's dormerRoofArea over the dormers' roof faces)
        11 => {
            let list = match input.at(0) {
                Value::Arr(a) => a,
                _ => return Err(to_typescript("the faces are a list")),
            };
            let mut total = 0.0;
            for f in list {
                let v = f.nums().ok_or_else(|| to_typescript("a face is a list of numbers"))?;
                total += face_area(&v)?;
            }
            Ok(Value::Num(total))
        }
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
        // buildRoof(section, [pitch, bearing, overhang, gableWall], outline, gables, slopes): the roof, or null
        10 => roof_of(input),
        _ => Err(format!("no roof shape operation {own}")),
    }
}
