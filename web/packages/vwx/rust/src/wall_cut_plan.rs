//! wallCutPlan.ts in Rust, step for step: cutting an opening through a wall's plan parts and closing one again (see that
//! file). Probe operations 130 (cutPlanOpening) and 131 (closePlanOpening) in geom.rs. The polygon work goes through
//! format's polyclip (polygon-clipping 0.15.7, step for step). Where the TypeScript keys a Set by a string, this keeps the
//! same string (the group and the numbers as JavaScript prints them), so the same parts are dropped and kept.

use crate::types::{field, items, num};
use rodeo_format::polyclip::{self, MultiPoly, Pair, Poly, Ring};
use rodeo_format::{js, Obj, Value};
use std::collections::HashSet;

/** Points this close (mm) are one point, and edges this close are one edge. */
const SAME: f64 = 0.01;
/** Pieces this thin along x (mm) are dropped. */
const MIN_PIECE: f64 = 0.5;
/** How far the two pieces of a polygon may disagree in y at the zone to pair (mm). */
const POLY_Y_AGREE: f64 = 1.0;
/** How far two lines may be apart in y to join along the wall (mm). */
const LINE_Y_AGREE: f64 = 0.5;
/** Past any wall (mm): where the outer bands of a stepped opening end. */
const FAR: f64 = 1e9;

#[derive(Clone, Copy, Debug)]
pub struct P {
    pub x: f64,
    pub y: f64,
}

/// A PlanPart: `line` is kind === "line" (else a polygon).
#[derive(Clone, Debug)]
pub struct PlanPart {
    pub id: String,
    pub line: bool,
    pub group: String,
    pub points: Vec<P>,
}

/// A PlanChange: set (id, points), remove (id), or add (a copy of `like` as a `line` or polygon, with these points).
#[derive(Clone, Debug)]
pub enum Change {
    Set { id: String, points: Vec<P> },
    Remove { id: String },
    Add { like: String, line: bool, points: Vec<P> },
}

/// A PlanBand: what a hole is across one component, from y0 to y1 across the wall, a0 to a1 along it.
#[derive(Clone, Copy, Debug)]
pub struct Band {
    pub y0: f64,
    pub y1: f64,
    pub a0: f64,
    pub a1: f64,
}

/// A band's place across the wall, the outer two reaching on for ever and two apart meeting halfway.
fn strips(bands: &[Band]) -> Vec<Band> {
    let mut sorted = bands.to_vec();
    js::sort_by(&mut sorted, |p, q| p.y0 - q.y0);
    let n = sorted.len();
    (0..n)
        .map(|i| {
            let b = sorted[i];
            Band {
                a0: js::min(b.a0, b.a1),
                a1: js::max(b.a0, b.a1),
                y0: if i == 0 { -FAR } else { (sorted[i - 1].y1 + b.y0) / 2.0 },
                y1: if i == n - 1 { FAR } else { (b.y1 + sorted[i + 1].y0) / 2.0 },
            }
        })
        .collect()
}

fn num_of(v: &Value) -> f64 {
    num(v)
}

impl PlanPart {
    pub fn from_value(v: &Value) -> PlanPart {
        PlanPart {
            id: field(v, "id").as_str().unwrap_or("").to_string(),
            line: field(v, "kind").as_str() == Some("line"),
            group: field(v, "group").as_str().unwrap_or("").to_string(),
            points: items(field(v, "points")).iter().map(|q| P { x: num_of(field(q, "x")), y: num_of(field(q, "y")) }).collect(),
        }
    }
}

/// The value of a change list, each change with its keys in the order the TypeScript writes them.
pub fn changes_value(changes: &[Change]) -> Value {
    Value::Arr(
        changes
            .iter()
            .map(|c| match c {
                Change::Set { id, points } => Value::from(Obj::new().set("op", "set").set("id", id.as_str()).set("points", points_value(points))),
                Change::Remove { id } => Value::from(Obj::new().set("op", "remove").set("id", id.as_str())),
                Change::Add { like, line, points } => Value::from(
                    Obj::new()
                        .set("op", "add")
                        .set("like", like.as_str())
                        .set("kind", if *line { "line" } else { "polygon" })
                        .set("points", points_value(points)),
                ),
            })
            .collect(),
    )
}

fn points_value(points: &[P]) -> Value {
    Value::Arr(points.iter().map(|p| Value::from(Obj::new().set("x", p.x).set("y", p.y))).collect())
}

/// cutPlanOpening(parts, a0, a1): the changes that cut the strip lo..hi through the parts.
pub fn cut_plan_opening(parts: &[PlanPart], a0: f64, a1: f64, bands: &[Band]) -> Result<Vec<Change>, String> {
    let whole = [Band { y0: 0.0, y1: 0.0, a0, a1 }];
    let across = strips(if bands.is_empty() { &whole } else { bands });
    // the sides of the openings, and the steps across the boundary between two bands whose sides differ
    let mut xs: Vec<f64> = Vec::new();
    for x in across.iter().filter(|b| b.a1 - b.a0 > SAME).flat_map(|b| [b.a0, b.a1]) {
        if !xs.contains(&x) {
            xs.push(x);
        }
    }
    let mut steps: Vec<(f64, f64, f64)> = Vec::new();
    for i in 1..across.len() {
        let (a, b) = (across[i - 1], across[i]);
        // a band the plan shows whole steps to the whole width of the other
        let (wa, wb) = (a.a1 - a.a0 > SAME, b.a1 - b.a0 > SAME);
        if wa != wb {
            let w = if wa { a } else { b };
            steps.push((b.y0, w.a0, w.a1));
            continue;
        }
        if !wa {
            continue;
        }
        for (p, q) in [(a.a0, b.a0), (a.a1, b.a1)] {
            if (p - q).abs() > SAME {
                steps.push((across[i].y0, js::min(p, q), js::max(p, q)));
            }
        }
    }
    let lines: Vec<&PlanPart> = parts.iter().filter(|p| p.line).collect();
    let mut sets: Vec<Change> = Vec::new();
    let mut jambs: Vec<Change> = Vec::new();
    let mut removes: Vec<Change> = Vec::new();
    let mut jamb_keys: HashSet<String> = HashSet::new();

    for part in parts {
        if !part.line {
            let ring = &part.points;
            let Some(pieces) = cut_ring(ring, &across)? else { continue };
            if pieces.is_empty() {
                removes.push(Change::Remove { id: part.id.clone() });
                continue;
            }
            sets.push(Change::Set { id: part.id.clone(), points: pieces[0].clone() });
            for piece in &pieces[1..] {
                sets.push(Change::Add { like: part.id.clone(), line: false, points: piece.clone() });
            }
            // jamb lines: edges the pieces gained on the strip's two sides
            let Some(like) = line_for(&lines, &part.group) else { continue };
            for piece in &pieces {
                for &x in &xs {
                    for (ya, yb) in gained_edges(piece, ring, x) {
                        let key = format!(
                            "{}|{}|{}|{}",
                            like.group,
                            js::num_to_string(x),
                            js::num_to_string(js::round(ya * 100.0)),
                            js::num_to_string(js::round(yb * 100.0))
                        );
                        if !jamb_keys.insert(key) {
                            continue;
                        }
                        jambs.push(Change::Add { like: like.id.clone(), line: true, points: vec![P { x, y: ya }, P { x, y: yb }] });
                    }
                }
                for &step in &steps {
                    for (xa, xb) in gained_steps(piece, ring, step) {
                        let y = step.0;
                        let key = format!(
                            "{}|y{}|{}|{}",
                            like.group,
                            js::num_to_string(y),
                            js::num_to_string(js::round(xa * 100.0)),
                            js::num_to_string(js::round(xb * 100.0))
                        );
                        if !jamb_keys.insert(key) {
                            continue;
                        }
                        jambs.push(Change::Add { like: like.id.clone(), line: true, points: vec![P { x: xa, y }, P { x: xb, y }] });
                    }
                }
            }
        } else {
            let Some((lo, hi)) = segment_strip(&part.points, &across)? else { continue };
            let Some((left, right)) = cut_segment(&part.points, lo, hi)? else { continue };
            match (left, right) {
                (Some(l), Some(r)) => {
                    sets.push(Change::Set { id: part.id.clone(), points: l });
                    sets.push(Change::Add { like: part.id.clone(), line: true, points: r });
                }
                (Some(p), None) | (None, Some(p)) => sets.push(Change::Set { id: part.id.clone(), points: p }),
                (None, None) => removes.push(Change::Remove { id: part.id.clone() }),
            }
        }
    }
    // removes last, so jamb copies can still be drawn like a line that is cut away
    sets.extend(jambs);
    sets.extend(removes);
    Ok(sets)
}

/// A polygon side of the closing: its part (by index), its ring, the y range inside the zone, and the x range inside.
#[derive(Clone)]
struct Side {
    idx: usize,
    ring: Vec<P>,
    y0: f64,
    y1: f64,
    min_in: f64,
    max_in: f64,
}

struct Half {
    idx: usize,
    far: P,
    inner: P,
    y: f64,
}

/// closePlanOpening(parts, a0, a1, trim): the changes that close the opening about a0..a1.
pub fn close_plan_opening(parts: &[PlanPart], a0: f64, a1: f64, trim: f64, bands: &[Band]) -> Result<Vec<Change>, String> {
    let across = if bands.is_empty() { Vec::new() } else { strips(bands) };
    let z0 = js::min(a0, a1) - trim;
    let z1 = js::max(a0, a1) + trim;
    let mid = (z0 + z1) / 2.0;
    let in_zone = |x: f64| x >= z0 - SAME && x <= z1 + SAME;
    let mut sets: Vec<Change> = Vec::new();
    let mut removes: Vec<Change> = Vec::new();
    let mut gone: HashSet<String> = HashSet::new();

    // lines with both ends inside the zone: jambs and returns
    for p in parts {
        if p.line && p.points.iter().all(|q| in_zone(q.x)) {
            removes.push(Change::Remove { id: p.id.clone() });
            gone.insert(p.id.clone());
        }
    }

    // polygons: a left piece (bulk left of the zone) and a right piece (bulk right of it) of one group
    let mut lefts: Vec<Side> = Vec::new();
    let mut rights: Vec<Side> = Vec::new();
    for (idx, part) in parts.iter().enumerate() {
        if part.line {
            continue;
        }
        let inside: Vec<P> = part.points.iter().copied().filter(|q| in_zone(q.x)).collect();
        if inside.is_empty() {
            continue;
        }
        let xs: Vec<f64> = part.points.iter().map(|q| q.x).collect();
        let ys: Vec<f64> = inside.iter().map(|q| q.y).collect();
        let ins_x: Vec<f64> = inside.iter().map(|q| q.x).collect();
        let side = Side {
            idx,
            ring: part.points.clone(),
            y0: js::min_of(&ys),
            y1: js::max_of(&ys),
            min_in: js::min_of(&ins_x),
            max_in: js::max_of(&ins_x),
        };
        if js::min_of(&xs) < z0 {
            lefts.push(side.clone());
        }
        if js::max_of(&xs) > z1 {
            rights.push(side);
        }
    }
    // a Side is one part, so the used set is by part
    let mut used_right: HashSet<usize> = HashSet::new();
    for l in &lefts {
        let mut best: Option<&Side> = None;
        let mut best_d = f64::INFINITY;
        for r in &rights {
            if used_right.contains(&r.idx) || r.idx == l.idx || parts[r.idx].group != parts[l.idx].group {
                continue;
            }
            let dy0 = (l.y0 - r.y0).abs();
            let dy1 = (l.y1 - r.y1).abs();
            if dy0 > POLY_Y_AGREE || dy1 > POLY_Y_AGREE {
                continue;
            }
            if dy0 + dy1 < best_d {
                best_d = dy0 + dy1;
                best = Some(r);
            }
        }
        let Some(best) = best else { continue };
        let xa = l.max_in - SAME;
        let xb = best.min_in + SAME;
        if !(xb > xa) {
            continue;
        }
        let ya = js::min(l.y0, best.y0);
        let yb = js::max(l.y1, best.y1);
        let rect: MultiPoly = vec![vec![vec![[xa, ya], [xb, ya], [xb, yb], [xa, yb], [xa, ya]]]];
        // stepped openings leave notches the straight rectangle misses: each band's own is filled with it
        let mut others: Vec<MultiPoly> = vec![rect];
        for b in &across {
            let (c0, c1) = (js::max(ya, b.y0), js::min(yb, b.y1));
            if c1 > c0 && b.a1 - b.a0 > SAME {
                let (x0, x1) = (b.a0 - SAME, b.a1 + SAME);
                others.push(vec![vec![vec![[x0, c0], [x1, c0], [x1, c1], [x0, c1], [x0, c0]]]]);
            }
        }
        others.push(to_polygon(&best.ring)?);
        let merged = polyclip::union(&to_polygon(&l.ring)?, &others)?;
        if merged.len() != 1 || merged[0].len() != 1 {
            continue;
        }
        let ring = from_ring(&merged[0][0]);
        let ring = drop_collinear(ring);
        let ring = orient_like(ring, signed_area(&l.ring));
        used_right.insert(best.idx);
        sets.push(Change::Set { id: parts[l.idx].id.clone(), points: ring });
        removes.push(Change::Remove { id: parts[best.idx].id.clone() });
    }

    // lines along the wall: one end in the zone's left half with the rest left of it, and the same group's line at the
    // same y with one end in the right half and the rest right of it
    let mut left_half: Vec<Half> = Vec::new();
    let mut right_half: Vec<Half> = Vec::new();
    for (idx, p) in parts.iter().enumerate() {
        if !p.line || gone.contains(&p.id) || p.points.len() != 2 {
            continue;
        }
        let (a, b) = (p.points[0], p.points[1]);
        if (a.y - b.y).abs() >= 0.01 * (a.x - b.x).abs() {
            continue;
        }
        let y = (a.y + b.y) / 2.0;
        for (e, f) in [(a, b), (b, a)] {
            if e.x >= z0 - SAME && e.x <= mid && f.x < e.x - SAME {
                left_half.push(Half { idx, far: f, inner: e, y });
            }
            if e.x >= mid && e.x <= z1 + SAME && f.x > e.x + SAME {
                right_half.push(Half { idx, far: f, inner: e, y });
            }
        }
    }
    let mut pairs: Vec<(usize, usize, f64)> = Vec::new();
    for (li, l) in left_half.iter().enumerate() {
        for (ri, r) in right_half.iter().enumerate() {
            if l.idx != r.idx && parts[l.idx].group == parts[r.idx].group && (l.y - r.y).abs() <= LINE_Y_AGREE {
                pairs.push((li, ri, (l.inner.x - r.inner.x).abs()));
            }
        }
    }
    js::sort_by(&mut pairs, |p, q| p.2 - q.2);
    let mut joined_l: HashSet<String> = HashSet::new();
    let mut joined_r: HashSet<String> = HashSet::new();
    for (li, ri, _) in pairs {
        let (l, r) = (&left_half[li], &right_half[ri]);
        let (lid, rid) = (parts[l.idx].id.clone(), parts[r.idx].id.clone());
        if joined_l.contains(&lid) || joined_r.contains(&rid) {
            continue;
        }
        joined_l.insert(lid.clone());
        joined_r.insert(rid.clone());
        sets.push(Change::Set { id: lid, points: vec![l.far, r.far] });
        removes.push(Change::Remove { id: rid });
    }
    sets.extend(removes);
    Ok(sets)
}

/// The rings of `ring` less each band's strip, or None when none reaches it.
fn cut_ring(ring: &[P], across: &[Band]) -> Result<Option<Vec<Vec<P>>>, String> {
    let xs: Vec<f64> = ring.iter().map(|p| p.x).collect();
    let ys: Vec<f64> = ring.iter().map(|p| p.y).collect();
    let (min_x, max_x, min_y, max_y) = (js::min_of(&xs), js::max_of(&xs), js::min_of(&ys), js::max_of(&ys));
    let mut holes: Vec<MultiPoly> = Vec::new();
    for b in across {
        if !(b.a1 - b.a0 > SAME && min_x < b.a1 - SAME && max_x > b.a0 + SAME && min_y < b.y1 - SAME && max_y > b.y0 + SAME) {
            continue;
        }
        let bottom = js::max(b.y0, min_y - 1.0);
        let top = js::min(b.y1, max_y + 1.0);
        holes.push(vec![vec![vec![[b.a0, bottom], [b.a1, bottom], [b.a1, top], [b.a0, top], [b.a0, bottom]]]]);
    }
    if holes.is_empty() {
        return Ok(None);
    }
    let out = polyclip::difference(&to_polygon(ring)?, &holes)?;
    let mut pieces: Vec<(Vec<P>, f64, f64)> = rings(&out)
        .into_iter()
        .map(|r| {
            let rx: Vec<f64> = r.iter().map(|p| p.x).collect();
            let (l, h) = (js::min_of(&rx), js::max_of(&rx));
            (r, l, h)
        })
        .filter(|(_, l, h)| h - l >= MIN_PIECE)
        .collect();
    js::sort_by(&mut pieces, |p, q| p.1 - q.1);
    Ok(Some(pieces.into_iter().map(|(r, _, _)| r).collect()))
}

/// What a line loses along the wall: the widest of the openings of the bands it runs through (one along a boundary, both).
fn segment_strip(points: &[P], across: &[Band]) -> Result<Option<(f64, f64)>, String> {
    if points.len() < 2 {
        return Err("Cannot read properties of undefined (reading 'y')".to_string());
    }
    let (y0, y1) = (js::min(points[0].y, points[1].y), js::max(points[0].y, points[1].y));
    let reached: Vec<&Band> = across.iter().filter(|b| b.a1 - b.a0 > SAME && y1 >= b.y0 - SAME && y0 <= b.y1 + SAME).collect();
    if reached.is_empty() {
        return Ok(None);
    }
    let a0: Vec<f64> = reached.iter().map(|b| b.a0).collect();
    let a1: Vec<f64> = reached.iter().map(|b| b.a1).collect();
    Ok(Some((js::min_of(&a0), js::max_of(&a1))))
}

/// A line less the strip lo..hi: (left piece, right piece), each None when there is none; or None (untouched) when the
/// line doesn't reach into the strip (a line lying on its edge stays).
fn cut_segment(points: &[P], lo: f64, hi: f64) -> Result<Option<(Option<Vec<P>>, Option<Vec<P>>)>, String> {
    if points.len() < 2 {
        return Err("Cannot read properties of undefined (reading 'x')".to_string());
    }
    let (p0, p1) = (points[0], points[1]);
    let dx = p1.x - p0.x;
    if js::max(p0.x, p1.x) <= lo + SAME || js::min(p0.x, p1.x) >= hi - SAME {
        return Ok(None);
    }
    // the parameter ranges of the line (0 at p0, 1 at p1) left of lo and right of hi
    let left = half_range(p0.x - lo, dx);
    let right = half_range(hi - p0.x, -dx);
    let piece = |r: Option<(f64, f64)>| -> Option<Vec<P>> {
        match r {
            Some((r0, r1)) if !((dx.abs() * (r1 - r0)) < MIN_PIECE) => Some(vec![at(p0, p1, r0), at(p0, p1, r1)]),
            _ => None,
        }
    };
    Ok(Some((piece(left), piece(right))))
}

/// The part of [0, 1] where A + B t <= 0, or None when there is none.
fn half_range(a: f64, b: f64) -> Option<(f64, f64)> {
    if b.abs() < 1e-12 {
        return if a <= 0.0 { Some((0.0, 1.0)) } else { None };
    }
    if b > 0.0 {
        let t = -a / b;
        if t < 0.0 {
            None
        } else {
            Some((0.0, js::min(1.0, t)))
        }
    } else {
        let t = -a / b;
        if t > 1.0 {
            None
        } else {
            Some((js::max(0.0, t), 1.0))
        }
    }
}

fn at(p0: P, p1: P, t: f64) -> P {
    P { x: p0.x + (p1.x - p0.x) * t, y: p0.y + (p1.y - p0.y) * t }
}

/// The line of the wall to draw a jamb like: one of its group, else any line of the wall.
fn line_for<'a>(lines: &[&'a PlanPart], group: &str) -> Option<&'a PlanPart> {
    lines.iter().find(|l| l.group == group).copied().or_else(|| lines.first().copied())
}

/// The y ranges of the piece's edges lying on x, that the original ring had no edge covering.
fn gained_edges(piece: &[P], original: &[P], x: f64) -> Vec<(f64, f64)> {
    let have = edges_on(original, x);
    edges_on(piece, x)
        .into_iter()
        .filter(|(ya, yb)| !have.iter().any(|(oa, ob)| *oa <= ya + SAME && *ob >= yb - SAME))
        .collect()
}

/// The x ranges of the piece's edges along the step (y, x0, x1), that the original ring had no edge covering.
fn gained_steps(piece: &[P], original: &[P], step: (f64, f64, f64)) -> Vec<(f64, f64)> {
    let turned = |ring: &[P]| -> Vec<P> { ring.iter().map(|p| P { x: p.y, y: p.x }).collect() };
    let (y, x0, x1) = step;
    gained_edges(&turned(piece), &turned(original), y)
        .into_iter()
        .map(|(a, b)| (js::max(a, x0), js::min(b, x1)))
        .filter(|(a, b)| b - a > SAME)
        .collect()
}

fn edges_on(ring: &[P], x: f64) -> Vec<(f64, f64)> {
    let mut out = Vec::new();
    for i in 0..ring.len() {
        let a = ring[i];
        let b = ring[(i + 1) % ring.len()];
        if (a.x - x).abs() <= SAME && (b.x - x).abs() <= SAME && (a.y - b.y).abs() > SAME {
            out.push((js::min(a.y, b.y), js::max(a.y, b.y)));
        }
    }
    out
}

/// A polygon-clipping output polygon's outer rings, each without its repeated first point.
fn rings(m: &MultiPoly) -> Vec<Vec<P>> {
    m.iter().filter_map(|poly| poly.first().map(|outer| from_ring(outer))).filter(|r| r.len() >= 3).collect()
}

fn from_ring(ring: &[Pair]) -> Vec<P> {
    let mut out: Vec<P> = Vec::new();
    for &[x, y] in ring {
        let keep = match out.last() {
            None => true,
            Some(last) => (last.x - x).abs() > SAME || (last.y - y).abs() > SAME,
        };
        if keep {
            out.push(P { x, y });
        }
    }
    while out.len() > 1 {
        let (first, last) = (out[0], out[out.len() - 1]);
        if (first.x - last.x).abs() <= SAME && (first.y - last.y).abs() <= SAME {
            out.pop();
        } else {
            break;
        }
    }
    out
}

/// The ring as a clipping input: its points and then its first point again.
fn to_polygon(ring: &[P]) -> Result<MultiPoly, String> {
    let first = ring.first().ok_or_else(|| "Cannot read properties of undefined (reading 'x')".to_string())?;
    let mut r: Ring = ring.iter().map(|p| [p.x, p.y]).collect();
    r.push([first.x, first.y]);
    let poly: Poly = vec![r];
    Ok(vec![poly])
}

fn signed_area(ring: &[P]) -> f64 {
    let mut sum = 0.0;
    for i in 0..ring.len() {
        let a = ring[i];
        let b = ring[(i + 1) % ring.len()];
        sum += a.x * b.y - b.x * a.y;
    }
    sum / 2.0
}

/// The ring, turned if need be to wind the way `reference` does.
fn orient_like(ring: Vec<P>, reference: f64) -> Vec<P> {
    if signed_area(&ring) * reference < 0.0 {
        ring.into_iter().rev().collect()
    } else {
        ring
    }
}

/// Drops points lying on the straight line between their neighbours (real corners stay).
fn drop_collinear(ring: Vec<P>) -> Vec<P> {
    let mut out = ring;
    let mut changed = true;
    while changed && out.len() > 3 {
        changed = false;
        let mut i = 0;
        while i < out.len() && out.len() > 3 {
            let n = out.len();
            let a = out[(i + n - 1) % n];
            let p = out[i];
            let b = out[(i + 1) % n];
            if on_segment(p, a, b) {
                out.remove(i);
                changed = true;
                break;
            }
            i += 1;
        }
    }
    out
}

/// Whether p lies within SAME of the segment ab.
fn on_segment(p: P, a: P, b: P) -> bool {
    let dx = b.x - a.x;
    let dy = b.y - a.y;
    let len2 = dx * dx + dy * dy;
    if len2 == 0.0 {
        return false;
    }
    let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2;
    if t < 0.0 || t > 1.0 {
        return false;
    }
    let cx = a.x + dx * t - p.x;
    let cy = a.y + dy * t - p.y;
    js::hypot2(cx, cy) <= SAME
}
