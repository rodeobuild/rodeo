//! stageShapes.ts's geometry, step for step (the same float operations in the same order as the TypeScript's bodies,
//! which still run without stage.wasm as stageDeckTs and so on): module 1, ops 101 to 106. Op 101 stageDeck, 102
//! stagePlug, 103 stageSteps, 104 rampFloorLength, 105 stageRamp, 106 ropeAndStanchion.
//!
//! The geom helpers the geometry calls are copied here from web/packages/geom/src/geom.ts with the same operations in the
//! same order: offsetPolyline (offsetPolylineTs with unitVector, intersectLines, normalized), pointInPolygon
//! (pointInPolygonTs), distToPolyline (distToPolylineTs with distToSegment). geom's dist is detail.rs's dist.
//!
//! A plan comes back as eight values, in the StagePlan's key order: outlines, lines, filled and hidden, each a pair
//! [flat x, y coordinates, points per polyline] (two Float64Arrays); circles as flat [cx, cy, radius] triples; texts as
//! flat [x, y, height, 0 for UP or 1 for DN] quadruples; loci as a flat point list; count. The TypeScript builds the
//! StagePlan from them. A message (the TypeScript's returned string) comes back as a string.
//!
//! Codes: a rail none 0, straight 1, toe 2, straightToe 3; a structure simple 0, border 1, deckOnly 2, legsBasic 3,
//! legsBraced 4; a profile round 0, square 1, octagon 2; a step structure simple 0, solid 1, open 2, frame 3,
//! selfAdjusting 4; an arrow none 0, up 1, down 2; a ramp basis rampLength 0, floorLength 1, angle 2, ratio 3, percent 4;
//! a barrier's stringer belt 0, rope 1, chain 2; its base round 0, square 1; its ends both 0, start 1, end 2, none 3.

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;
use std::f64::consts::PI;

use crate::detail::{dist, P};

/// geom's and stageShapes' EPS
const EPS: f64 = 1e-9;
const RAIL_WIDTH: f64 = 40.0;
const TOE_THICKNESS: f64 = 25.0;
const MAX_LEGS: f64 = 2000.0;
const MAX_STANCHIONS: f64 = 2000.0;
const MAX_LINKS: f64 = 5000.0;
/// points round a round leg
const ROUND_STEPS: usize = 24;
/// points round a whole circle's arc
const ARC_STEPS: f64 = 96.0;
/// a deck's outline turning more than this (radians) at a vertex has a corner there
const CORNER_TURN: f64 = (20.0 * PI) / 180.0;

/// A barrier's or a deck's plan: the StagePlan's parts before the TypeScript builds it.
#[derive(Default)]
struct Plan {
    outlines: Vec<Vec<P>>,
    lines: Vec<Vec<P>>,
    circles: Vec<(P, f64)>,
    filled: Vec<Vec<P>>,
    /// at, height, and whether it reads DN (UP when false)
    texts: Vec<(P, f64, bool)>,
    hidden: Vec<Vec<P>>,
    loci: Vec<P>,
    count: f64,
}

/// The legs a deck, plug or ramp stands on (a ramp's structure is its own).
#[derive(Clone, Copy)]
struct Legs {
    structure: u32,
    diameter: f64,
    profile: u32,
    spacing: f64,
    hide: bool,
}

/// The rails of a deck, step or ramp: the left and right strips, and the extra rails between them.
#[derive(Clone, Copy)]
struct Rails {
    left: bool,
    right: bool,
    extra: f64,
}

#[derive(Clone, Copy)]
struct Stop {
    p: P,
    u: P,
    post: bool,
}

struct LegPoints {
    edge: Vec<P>,
    inside: Vec<P>,
    too_many: bool,
}

// ---- small helpers, as the TypeScript writes them ----------------------------------------------------------------

fn p(x: f64, y: f64) -> P {
    P { x, y }
}

/// stageShapes' add(a, b, k): a plus b times k.
fn add(a: P, b: P, k: f64) -> P {
    p(a.x + b.x * k, a.y + b.y * k)
}

fn sub(a: P, b: P) -> P {
    p(a.x - b.x, a.y - b.y)
}

/// stageShapes' unit: the unit vector from a to b, (1, 0) when they are the same point.
fn unit(a: P, b: P) -> P {
    let l = dist(a, b);
    if l > 0.0 {
        p((b.x - a.x) / l, (b.y - a.y) / l)
    } else {
        p(1.0, 0.0)
    }
}

fn left(u: P) -> P {
    p(-u.y, u.x)
}

fn boxed(x0: f64, y0: f64, x1: f64, y1: f64) -> Vec<P> {
    vec![p(x0, y0), p(x1, y0), p(x1, y1), p(x0, y1)]
}

/// Twice the ring's signed area, positive counter-clockwise (stageShapes' area2).
fn area2(pts: &[P]) -> f64 {
    let n = pts.len();
    let mut s = 0.0;
    for i in 0..n {
        let a = pts[i];
        let b = pts[(i + 1) % n];
        s = s + (a.x * b.y - a.y * b.x);
    }
    s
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

// ---- geom's helpers (copied from web/packages/geom/src/geom.ts) ---------------------------------------------------

/// geom's distToSegment.
fn dist_to_segment(q: P, a: P, b: P) -> f64 {
    let vx = b.x - a.x;
    let vy = b.y - a.y;
    let len2 = vx * vx + vy * vy;
    let t = if len2 > 0.0 { clamp(((q.x - a.x) * vx + (q.y - a.y) * vy) / len2, 0.0, 1.0) } else { 0.0 };
    js::hypot2(a.x + vx * t - q.x, a.y + vy * t - q.y)
}

/// geom's distToPolylineTs: the distance from q to a polyline, closed adds the segment back to the first point.
fn dist_to_polyline(q: P, pts: &[P], closed: bool) -> f64 {
    if pts.is_empty() {
        return f64::INFINITY;
    }
    if pts.len() == 1 {
        return dist(q, pts[0]);
    }
    let mut best = f64::INFINITY;
    let last = pts.len() - 1;
    for i in 0..last {
        best = js::min(best, dist_to_segment(q, pts[i], pts[i + 1]));
    }
    if closed {
        best = js::min(best, dist_to_segment(q, pts[last], pts[0]));
    }
    best
}

/// geom's pointInPolygonTs.
fn point_in_polygon(q: P, pts: &[P]) -> bool {
    let n = pts.len();
    let mut inside = false;
    let mut j = if n > 0 { n - 1 } else { 0 };
    for i in 0..n {
        let a = pts[i];
        let b = pts[j];
        if (a.y > q.y) != (b.y > q.y) && q.x < ((b.x - a.x) * (q.y - a.y)) / (b.y - a.y) + a.x {
            inside = !inside;
        }
        j = i;
    }
    inside
}

/// geom's unitVector: the unit vector from a towards b, the zero vector when they are (nearly) the same point.
fn unit_vector(a: P, b: P) -> P {
    let v = sub(b, a);
    let len = js::hypot2(v.x, v.y);
    if len > EPS {
        p(v.x * (1.0 / len), v.y * (1.0 / len))
    } else {
        p(0.0, 0.0)
    }
}

/// geom's intersectLines: the crossing of two infinite lines, or None when they are parallel.
fn intersect_lines(a: P, ad: P, b: P, bd: P) -> Option<P> {
    let den = ad.x * bd.y - ad.y * bd.x;
    let scale = js::hypot2(ad.x, ad.y) * js::hypot2(bd.x, bd.y);
    if !(den.abs() > 1e-12 * scale) {
        return None;
    }
    let w = sub(b, a);
    let s = (w.x * bd.y - w.y * bd.x) / den;
    Some(add(a, ad, s))
}

/// geom's offsetPolylineTs: an open or closed polyline offset by d along each edge's left normal; None when the offset
/// collapses an edge.
pub(crate) fn offset_polyline(pts: &[P], closed: bool, d: f64) -> Option<Vec<P>> {
    if !d.is_finite() {
        return None;
    }
    let mut src: Vec<P> = Vec::with_capacity(pts.len());
    for q in pts {
        let keep = match src.last() {
            None => true,
            Some(last) => dist(*last, *q) > EPS,
        };
        if keep {
            src.push(*q);
        }
    }
    if closed && src.len() > 1 && dist(src[0], src[src.len() - 1]) <= EPS {
        src.pop();
    }
    let n = src.len();
    let min = if closed { 3 } else { 2 };
    if n < min {
        return None;
    }
    let edges = if closed { n } else { n - 1 };
    let mut dirs: Vec<P> = Vec::with_capacity(edges);
    let mut normals: Vec<P> = Vec::with_capacity(edges);
    for e in 0..edges {
        let u = unit_vector(src[e], src[(e + 1) % n]);
        dirs.push(u);
        normals.push(p(-u.y, u.x));
    }
    // where edge e starts on its offset line
    let start = |e: usize| add(src[e], normals[e], d);
    let mut out: Vec<P> = Vec::with_capacity(n);
    for i in 0..n {
        let in_edge: Option<usize> = if closed {
            Some((i + n - 1) % n)
        } else if i == 0 {
            None
        } else {
            Some(i - 1)
        };
        let out_edge: Option<usize> = if i < edges { Some(i) } else { None };
        match (in_edge, out_edge) {
            (None, Some(oe)) => out.push(start(oe)),
            (Some(ie), None) => out.push(add(src[i], normals[ie], d)),
            (Some(ie), Some(oe)) => out.push(intersect_lines(start(ie), dirs[ie], start(oe), dirs[oe]).unwrap_or_else(|| start(oe))),
            (None, None) => {}
        }
    }
    for e in 0..edges {
        let a = out[e];
        let b = out[(e + 1) % n];
        if dist(a, b) <= EPS || (sub(b, a).x * dirs[e].x + sub(b, a).y * dirs[e].y) <= 0.0 {
            return None;
        }
    }
    Some(out)
}

// ---- stageShapes.ts ------------------------------------------------------------------------------------------------

/// The leg outline at p, its flats square to u: a round leg (profile 0) is a 24-sided ring of diameter d, a square or
/// an octagon (1, 2) is across its flats.
fn leg_outline(profile: u32, d: f64, at: P, u: P) -> Vec<P> {
    let sides: usize = match profile {
        1 => 4,
        2 => 8,
        _ => ROUND_STEPS,
    };
    let sides_f = sides as f64;
    let r = if profile == 0 { d / 2.0 } else { d / 2.0 / js::cos(PI / sides_f) };
    let turn = js::atan2(u.y, u.x) + if profile == 0 { 0.0 } else { PI / sides_f };
    (0..sides)
        .map(|k| {
            let t = turn + (2.0 * PI * k as f64) / sides_f;
            p(at.x + r * js::cos(t), at.y + r * js::sin(t))
        })
        .collect()
}

/// The point s along a polyline.
fn along(pts: &[P], s: f64) -> P {
    let mut s = s;
    for i in 1..pts.len() {
        let l = dist(pts[i - 1], pts[i]);
        if s <= l || i == pts.len() - 1 {
            return add(pts[i - 1], unit(pts[i - 1], pts[i]), js::min(s, l));
        }
        s -= l;
    }
    pts[0]
}

/// Where legs stand under an outline (counter-clockwise), diameter / 2 in from its edge: at its corners and evenly
/// along each side between them; then on a grid spacing apart inside. None when the outline's offset collapses.
fn leg_points(outline: &[P], diameter: f64, spacing: f64) -> Option<LegPoints> {
    let ring = offset_polyline(outline, true, diameter / 2.0)?;
    if ring.len() < 3 || area2(&ring) <= EPS {
        return None;
    }
    let n = ring.len();
    let turn_at = |i: usize| -> f64 {
        let d0 = sub(ring[i], ring[(i + n - 1) % n]);
        let d1 = sub(ring[(i + 1) % n], ring[i]);
        js::atan2(d0.x * d1.y - d0.y * d1.x, d0.x * d1.x + d0.y * d1.y).abs()
    };
    let corners: Vec<usize> = (0..n).filter(|&i| turn_at(i) > CORNER_TURN).collect();
    // a whole circle has no corner: walk it from its first point
    let stops: Vec<usize> = if corners.is_empty() { vec![0] } else { corners };
    let mut edge: Vec<P> = Vec::new();
    for c in 0..stops.len() {
        let from = stops[c];
        let to = stops[(c + 1) % stops.len()];
        let mut run: Vec<P> = vec![ring[from]];
        let mut i = (from + 1) % n;
        loop {
            run.push(ring[i]);
            if i == to {
                break;
            }
            i = (i + 1) % n;
        }
        let mut len = 0.0;
        for w in 1..run.len() {
            len += dist(run[w - 1], run[w]);
        }
        let k = js::max(1.0, (len / spacing - EPS).ceil());
        if edge.len() as f64 + k > MAX_LEGS {
            return Some(LegPoints { edge, inside: Vec::new(), too_many: true });
        }
        let mut m = 0.0;
        while m < k {
            edge.push(along(&run, (len * m) / k));
            m += 1.0;
        }
    }
    let u = unit(ring[0], ring[1]);
    let v = left(u);
    let mut svals: Vec<f64> = Vec::with_capacity(n);
    let mut tvals: Vec<f64> = Vec::with_capacity(n);
    for q in &ring {
        svals.push((q.x - ring[0].x) * u.x + (q.y - ring[0].y) * u.y);
        tvals.push((q.x - ring[0].x) * v.x + (q.y - ring[0].y) * v.y);
    }
    let (s0, s1) = (js::min_of(&svals), js::max_of(&svals));
    let (t0, t1) = (js::min_of(&tvals), js::max_of(&tvals));
    let mut inside: Vec<P> = Vec::new();
    // a grid far finer than the outline would take too long to walk, and hold too many legs anyway
    if ((s1 - s0) / spacing) * ((t1 - t0) / spacing) > 1e6 {
        return Some(LegPoints { edge, inside, too_many: true });
    }
    let half = spacing / 2.0 - EPS;
    let mut i = (s0 / spacing).ceil();
    while i * spacing <= s1 {
        let mut j = (t0 / spacing).ceil();
        while j * spacing <= t1 {
            let q = add(add(ring[0], u, i * spacing), v, j * spacing);
            if point_in_polygon(q, &ring) && !(dist_to_polyline(q, &ring, true) < half) {
                inside.push(q);
                if (edge.len() + inside.len()) as f64 > MAX_LEGS {
                    return Some(LegPoints { edge, inside, too_many: true });
                }
            }
            j += 1.0;
        }
        i += 1.0;
    }
    Some(LegPoints { edge, inside, too_many: false })
}

/// A strip `width` wide inside the side from a to b (the outline's inside on its left).
fn strip(a: P, b: P, width: f64) -> Vec<P> {
    let n = left(unit(a, b));
    vec![a, b, add(b, n, width), add(a, n, width)]
}

/// How wide a rail looks from above: a top rail hides a toe board under it.
fn rail_width(code: u32) -> f64 {
    match code {
        2 => TOE_THICKNESS,
        0 => 0.0,
        _ => RAIL_WIDTH,
    }
}

/// Arc points from a0 to a1 radians at radius r round the origin.
fn arc(r: f64, a0: f64, a1: f64) -> Vec<P> {
    let steps = js::max(2.0, ((a1 - a0).abs() / (2.0 * PI) * ARC_STEPS).ceil());
    (0..=(steps as usize))
        .map(|k| {
            let t = a0 + ((a1 - a0) * k as f64) / steps;
            p(r * js::cos(t), r * js::sin(t))
        })
        .collect()
}

fn legs_problem(l: &Legs) -> Result<(), String> {
    let legged = l.structure != 0 && l.structure != 1;
    if legged && !(l.diameter > 0.0 && l.spacing > 0.0) {
        return Err("Set the legs' Diameter and Reference Spacing over 0.".into());
    }
    Ok(())
}

/// A deck's top `outline` (counter-clockwise), its rails (`strips`, drawn on it) and its legs as its structure shows them.
fn deck_plan(outline: Vec<P>, strips: Vec<Vec<P>>, l: &Legs) -> Result<Plan, String> {
    let mut plan = Plan::default();
    let hide = l.hide && l.structure == 4;
    if !hide {
        plan.outlines.push(outline.clone());
        plan.outlines.extend(strips);
    }
    // simple and border: no legs
    if l.structure == 0 || l.structure == 1 {
        return Ok(plan);
    }
    let legs = leg_points(&outline, l.diameter, l.spacing)
        .ok_or_else(|| "The deck is too small for its legs: make it larger, or set a smaller leg Diameter.".to_string())?;
    let all: Vec<P> = legs.edge.iter().chain(legs.inside.iter()).copied().collect();
    if legs.too_many {
        return Err("This deck would stand on more than 2000 legs: set a longer Reference Spacing.".into());
    }
    if l.structure == 2 {
        plan.loci.extend(all.iter().copied());
    } else {
        let u = unit(outline[0], outline[1]);
        let shown: Vec<Vec<P>> = all.iter().map(|q| leg_outline(l.profile, l.diameter, *q, u)).collect();
        if hide {
            plan.outlines.extend(shown);
        } else {
            plan.hidden.extend(shown);
        }
        // braces run between neighbouring edge legs, seen edge on from above
        if l.structure == 4 {
            let e = &legs.edge;
            let braces: Vec<Vec<P>> = e
                .iter()
                .enumerate()
                .map(|(i, q)| vec![*q, e[(i + 1) % e.len()]])
                .filter(|b| dist(b[0], b[1]) > l.diameter)
                .collect();
            if hide {
                plan.lines.extend(braces);
            } else {
                plan.hidden.extend(braces);
            }
        }
    }
    plan.count = all.len() as f64;
    Ok(plan)
}

/// stageDeck: shape 0 rectangular, 1 round; the rails are the front, right, back and left of a rectangle, and the start,
/// arc and end of a round deck.
fn stage_deck(shape: u32, width: f64, depth: f64, radius: f64, sweep: f64, rails: [u32; 4], legs: Legs) -> Result<Plan, String> {
    legs_problem(&legs)?;
    if shape == 0 {
        if !(width > 0.0 && depth > 0.0) {
            return Err("Set the deck's Width and Depth over 0.".into());
        }
        let outline = boxed(-width / 2.0, -depth / 2.0, width / 2.0, depth / 2.0);
        let mut strips: Vec<Vec<P>> = Vec::new();
        for i in 0..4 {
            let w = rail_width(rails[i]);
            if w > 0.0 {
                strips.push(strip(outline[i], outline[(i + 1) % 4], js::min(js::min(w, width / 2.0), depth / 2.0)));
            }
        }
        return deck_plan(outline, strips, &legs);
    }
    if !(radius > 0.0 && sweep > 0.0 && sweep <= 360.0) {
        return Err("Set the deck's Radius over 0 and its Sweep Angle over 0° and up to 360°.".into());
    }
    let sweep_r = (sweep * PI) / 180.0;
    let whole = sweep >= 360.0;
    let a0 = -PI / 2.0 - sweep_r / 2.0;
    let a1 = a0 + sweep_r;
    let rim = arc(radius, a0, a1);
    let origin = p(0.0, 0.0);
    let outline: Vec<P> = if whole {
        rim[..rim.len() - 1].to_vec()
    } else {
        let mut o = vec![origin];
        o.extend(rim.iter().copied());
        o
    };
    let mut strips: Vec<Vec<P>> = Vec::new();
    let w_arc = js::min(rail_width(rails[1]), radius / 2.0);
    // a whole circle's rail shows as its inside edge, a circle within the deck's
    if w_arc > 0.0 {
        if whole {
            let mut inner = arc(radius - w_arc, a0, a1);
            inner.pop();
            strips.push(inner);
        } else {
            let mut band = rim.clone();
            band.extend(arc(radius - w_arc, a1, a0));
            strips.push(band);
        }
    }
    if !whole {
        let ws = rail_width(rails[0]);
        let we = rail_width(rails[2]);
        if ws > 0.0 {
            strips.push(strip(origin, rim[0], ws));
        }
        if we > 0.0 {
            strips.push(strip(rim[rim.len() - 1], origin, we));
        }
    }
    deck_plan(outline, strips, &legs)
}

/// stagePlug: a deck filling the outline clicked.
fn stage_plug(outline: &[P], l: Legs) -> Result<Plan, String> {
    let mut pts: Vec<P> = Vec::new();
    for (i, q) in outline.iter().enumerate() {
        if i == 0 || dist(*q, outline[i - 1]) > EPS {
            pts.push(*q);
        }
    }
    if pts.len() > 1 && dist(pts[0], pts[pts.len() - 1]) <= EPS {
        pts.pop();
    }
    if pts.len() < 3 || area2(&pts).abs() <= EPS {
        return Err("Click three corners or more for the stage plug's outline.".into());
    }
    legs_problem(&l)?;
    if area2(&pts) < 0.0 {
        pts.reverse();
    }
    deck_plan(pts, Vec::new(), &l)
}

/// railStrips: rail strips along x from 0 to length, their outer faces `outer` from the middle; left is −y.
fn rail_strips(r: &Rails, length: f64, width: f64, outer: f64) -> Vec<Vec<P>> {
    let mut out: Vec<Vec<P>> = Vec::new();
    if r.left {
        out.push(boxed(0.0, -outer, length, -outer + RAIL_WIDTH));
    }
    if r.right {
        out.push(boxed(0.0, outer - RAIL_WIDTH, length, outer));
    }
    if r.left && r.right {
        let n = js::min(50.0, js::max(0.0, js::round(r.extra)));
        let mut k = 1.0;
        while k <= n {
            let y = -width / 2.0 + (width * k) / (n + 1.0);
            out.push(boxed(0.0, y - RAIL_WIDTH / 2.0, length, y + RAIL_WIDTH / 2.0));
            k += 1.0;
        }
    }
    out
}

/// travelArrow: the arrow along the middle of a run, its head toward the stage (up) or the floor (down), with UP or DN.
fn travel_arrow(plan: &mut Plan, arrow: u32, length: f64, inset: f64, size: f64, h: f64) {
    if arrow == 0 || !(size > 0.0) {
        return;
    }
    let (tail, head) = if arrow == 1 { (length - inset, inset) } else { (inset, length - inset) };
    let way = js::sign(head - tail);
    if way == 0.0 {
        return;
    }
    plan.lines.push(vec![p(tail, 0.0), p(head - way * size, 0.0)]);
    plan.filled.push(vec![p(head, 0.0), p(head - way * size, size / 3.0), p(head - way * size, -size / 3.0)]);
    // centred, so it stays past the tail when the text is turned to read the right way up
    plan.texts.push((p(tail - way * 1.1 * h, 0.0), h, arrow != 1));
}

/// The inputs of stageSteps, its codes and numbers as the TypeScript sends them.
struct StepsIn {
    structure: u32,
    stage_height: f64,
    width: f64,
    steps: f64,
    top_step: bool,
    depth: f64,
    stringer_length: f64,
    stringer_width: f64,
    stringer_outside: bool,
    extra_stringers: f64,
    indent: f64,
    arrow: u32,
    arrow_size: f64,
    text_height: f64,
    rails: Rails,
}

/// stageSteps: steps coming down from the stage's edge (x = 0) along +x, centred on y = 0.
fn stage_steps(s: &StepsIn) -> Result<Plan, String> {
    let n = js::round(s.steps);
    if !(s.width > 0.0 && n >= 1.0 && n <= 200.0) {
        return Err("Set Step Unit Width over 0 and Number of Steps from 1 to 200.".into());
    }
    let mut depth = s.depth;
    if s.structure == 4 {
        if !(s.stage_height > 0.0 && s.stringer_length > s.stage_height) {
            return Err("Self-adjusting steps need a Stringer Length longer than the Stage Height, both over 0.".into());
        }
        depth = (js::pow(s.stringer_length, 2.0) - js::pow(s.stage_height, 2.0)).sqrt() / n;
    } else if !(depth > 0.0) {
        return Err("Set Single Step Depth over 0.".into());
    }
    let treads = n + if s.top_step { 1.0 } else { 0.0 };
    let length = treads * depth;
    let mut plan = Plan::default();
    plan.outlines.push(boxed(0.0, -s.width / 2.0, length, s.width / 2.0));
    let mut k = 1.0;
    while k < treads {
        plan.lines.push(vec![p(k * depth, -s.width / 2.0), p(k * depth, s.width / 2.0)]);
        k += 1.0;
    }
    let sw = s.stringer_width;
    let stringers = s.structure == 4 || s.structure == 2;
    let outside = stringers && (s.structure == 4 || s.stringer_outside);
    if stringers && !(sw > 0.0) {
        return Err("Set Stringer Width over 0.".into());
    }
    if outside {
        plan.outlines.push(boxed(0.0, -s.width / 2.0 - sw, length, -s.width / 2.0));
        plan.outlines.push(boxed(0.0, s.width / 2.0, length, s.width / 2.0 + sw));
    } else if stringers {
        // inside stringers stand under the treads, the outer two moved in by the indent
        let edge = s.width / 2.0 - js::max(0.0, s.indent);
        if edge - sw < -edge {
            return Err("The stringers don't fit under the steps: set a narrower Stringer Width or a smaller Side Stringer Indent.".into());
        }
        let extra = js::min(50.0, js::max(0.0, js::round(s.extra_stringers)));
        let mut k = 0.0;
        while k <= extra + 1.0 {
            let y = -edge + sw / 2.0 + ((2.0 * edge - sw) * k) / (extra + 1.0);
            plan.hidden.push(boxed(0.0, y - sw / 2.0, length, y + sw / 2.0));
            k += 1.0;
        }
    }
    let outer = s.width / 2.0 + if outside { sw / 2.0 + RAIL_WIDTH / 2.0 } else { 0.0 };
    plan.outlines.extend(rail_strips(&s.rails, length, s.width, js::max(outer, RAIL_WIDTH)));
    travel_arrow(&mut plan, s.arrow, length, depth / 2.0, s.arrow_size, s.text_height);
    Ok(plan)
}

/// rampFloorLength: a ramp's length on the floor from its rise and basis.
fn ramp_floor_length(top: f64, bottom: f64, basis: u32, v: f64) -> Result<f64, String> {
    let rise = top - bottom;
    if !(rise > 0.0) {
        return Err("Set a Top Height above the Bottom Height.".into());
    }
    match basis {
        0 => {
            if v > rise {
                Ok((v * v - rise * rise).sqrt())
            } else {
                Err("Set a Ramp Length longer than its rise (Top Height less Bottom Height).".into())
            }
        }
        1 => {
            if v > 0.0 {
                Ok(v)
            } else {
                Err("Set Floor Length over 0.".into())
            }
        }
        2 => {
            if v > 0.0 && v < 90.0 {
                Ok(rise / js::tan((v * PI) / 180.0))
            } else {
                Err("Set a pitch Angle over 0° and under 90°.".into())
            }
        }
        3 => {
            if v > 0.0 {
                Ok(rise * v)
            } else {
                Err("Set the pitch Ratio's run over 0.".into())
            }
        }
        _ => {
            if v > 0.0 {
                Ok((rise * 100.0) / v)
            } else {
                Err("Set the pitch Percent over 0.".into())
            }
        }
    }
}

/// The inputs of stageRamp.
struct RampIn {
    top: f64,
    bottom: f64,
    width: f64,
    basis: u32,
    value: f64,
    arrow: u32,
    arrow_size: f64,
    text_height: f64,
    rails: Rails,
    /// the ramp's structure (simple 0 or legsBasic 3) and its legs
    legs: Legs,
}

/// stageRamp: a ramp coming down from the stage's edge (x = 0) along +x, centred on y = 0.
fn stage_ramp(r: &RampIn) -> Result<Plan, String> {
    if !(r.width > 0.0) {
        return Err("Set the ramp's Width over 0.".into());
    }
    let length = ramp_floor_length(r.top, r.bottom, r.basis, r.value)?;
    let outline = boxed(0.0, -r.width / 2.0, length, r.width / 2.0);
    let mut deck = deck_plan(outline, rail_strips(&r.rails, length, r.width, r.width / 2.0), &r.legs)?;
    travel_arrow(&mut deck, r.arrow, length, js::min(length / 4.0, r.arrow_size), r.arrow_size, r.text_height);
    Ok(deck)
}

/// flatLink: a chain link lying flat, a slot `length` long and 0.4 of that wide, centred at c along u.
fn flat_link(c: P, u: P, length: f64) -> Vec<P> {
    let r = length * 0.2;
    let half = length / 2.0 - r;
    let mut out: Vec<P> = Vec::new();
    for end in [1.0, -1.0] {
        let o = add(c, u, end * half);
        let base = js::atan2(u.y, u.x) + if end == 1.0 { -PI / 2.0 } else { PI / 2.0 };
        for k in 0..=8 {
            let t = base + (PI * k as f64) / 8.0;
            out.push(p(o.x + r * js::cos(t), o.y + r * js::sin(t)));
        }
    }
    out
}

/// The inputs of ropeAndStanchion.
struct RopeIn {
    closed: bool,
    post_diameter: f64,
    base: u32,
    base_width: f64,
    stringer: u32,
    stringer_length: f64,
    rope_diameter: f64,
    link_length: f64,
    ideal_spacing: f64,
    ends: u32,
}

/// ropeAndStanchion: stanchions along a path, and the belts, ropes or chains between them.
fn rope_and_stanchion(path: &[P], r: &RopeIn) -> Result<Plan, String> {
    let mut pts: Vec<P> = Vec::new();
    for (i, q) in path.iter().enumerate() {
        if i == 0 || dist(*q, path[i - 1]) > EPS {
            pts.push(*q);
        }
    }
    if r.closed && pts.len() > 2 && dist(pts[0], pts[pts.len() - 1]) <= EPS {
        pts.pop();
    }
    if pts.len() < 2 {
        return Err("Click two points or more for the barrier's path.".into());
    }
    if !(r.post_diameter > 0.0 && r.base_width > 0.0 && r.stringer_length > 0.0 && r.ideal_spacing > 0.0) {
        return Err("Set Post Diameter, Base Width, the stringer's length and Ideal Spacing over 0.".into());
    }
    if r.stringer == 1 && !(r.rope_diameter > 0.0) {
        return Err("Set Rope Diameter over 0.".into());
    }
    if r.stringer == 2 && !(r.link_length > 0.0) {
        return Err("Set Single Link Length over 0.".into());
    }
    let spacing = js::min(r.ideal_spacing, r.stringer_length);
    let runs = if r.closed { pts.len() } else { pts.len() - 1 };
    let mut stops: Vec<Stop> = Vec::new();
    for i in 0..runs {
        let a = pts[i];
        let b = pts[(i + 1) % pts.len()];
        let u = unit(a, b);
        let k = js::max(1.0, (dist(a, b) / spacing - EPS).ceil());
        if stops.len() as f64 + k > MAX_STANCHIONS {
            return Err("This barrier would have more than 2000 stanchions: set a longer Ideal Spacing.".into());
        }
        let mut m = 0.0;
        while m < k {
            stops.push(Stop { p: add(a, u, (dist(a, b) * m) / k), u, post: true });
            m += 1.0;
        }
    }
    if r.closed {
        let first = stops[0];
        stops.push(first);
    } else {
        let last = pts[pts.len() - 1];
        let prev = pts[pts.len() - 2];
        stops.push(Stop { p: last, u: unit(prev, last), post: true });
        let count = stops.len();
        if r.ends == 2 || r.ends == 3 {
            stops[0].post = false;
        }
        if r.ends == 1 || r.ends == 3 {
            stops[count - 1].post = false;
        }
    }
    let posts: Vec<Stop> = if r.closed { stops[..stops.len() - 1].to_vec() } else { stops.clone() };
    let mut plan = Plan::default();
    for s in posts.iter().filter(|s| s.post) {
        plan.outlines.push(leg_outline(r.base, r.base_width, s.p, s.u));
        plan.circles.push((s.p, r.post_diameter / 2.0));
    }
    let mut links = 0.0;
    for i in 0..stops.len() - 1 {
        let (s, e) = (stops[i], stops[i + 1]);
        let u = unit(s.p, e.p);
        let a = add(s.p, u, if s.post { r.post_diameter / 2.0 } else { 0.0 });
        let b = add(e.p, u, if e.post { -r.post_diameter / 2.0 } else { 0.0 });
        let span = dist(s.p, e.p) - (if s.post { r.post_diameter / 2.0 } else { 0.0 }) - (if e.post { r.post_diameter / 2.0 } else { 0.0 });
        if span <= EPS {
            continue;
        }
        if r.stringer == 0 {
            plan.lines.push(vec![a, b]);
        } else if r.stringer == 1 {
            let off = -r.rope_diameter / 2.0;
            plan.outlines.push(strip(add(a, left(u), off), add(b, left(u), off), r.rope_diameter));
        } else {
            // links overlap by a fifth of their length each end, flat and on edge by turns
            let pitch = r.link_length * 0.6;
            let n = js::max(1.0, js::round((span - r.link_length * 0.4) / pitch));
            links += n;
            if links > MAX_LINKS {
                return Err("This barrier would draw more than 5000 chain links: set a longer Single Link Length.".into());
            }
            let step = (span - r.link_length * 0.4) / n;
            let mut m = 0.0;
            while m < n {
                let c = add(a, u, r.link_length * 0.2 + step * (m + 0.5));
                let half = js::min(r.link_length, step + r.link_length * 0.4) / 2.0;
                if m % 2.0 == 0.0 {
                    plan.outlines.push(flat_link(c, u, half * 2.0));
                } else {
                    plan.lines.push(vec![add(c, u, -half), add(c, u, half)]);
                }
                m += 1.0;
            }
        }
    }
    plan.count = posts.iter().filter(|s| s.post).count() as f64;
    Ok(plan)
}

// ---- the wire -------------------------------------------------------------------------------------------------------

/// A number argument; a missing or non-finite one goes to the TypeScript (the hand-off), which runs the same maths.
fn arg(v: &Value) -> Result<f64, String> {
    match v.as_f64() {
        Some(x) if x.is_finite() => Ok(x),
        _ => Err(to_typescript("a number that is not finite")),
    }
}

/// A code argument (a whole number from 0).
fn code(v: &Value) -> Result<u32, String> {
    Ok(arg(v)? as u32)
}

/// A flag argument: the TypeScript sends 1 for true and 0 for false.
fn flag(v: &Value) -> Result<bool, String> {
    Ok(arg(v)? != 0.0)
}

/// A flat list of x, y pairs.
fn flat_pts(v: &Value) -> Result<Vec<P>, String> {
    let f = v.nums().ok_or_else(|| to_typescript("the points are a flat list of numbers"))?;
    if f.len() % 2 != 0 || f.iter().any(|x| !x.is_finite()) {
        return Err(to_typescript("the points are a flat list of finite x, y pairs"));
    }
    Ok(f.chunks_exact(2).map(|c| p(c[0], c[1])).collect())
}

/// The legs at input[i]: structure, diameter, profile, spacing, hide.
fn legs_at(input: &Value, i: usize) -> Result<Legs, String> {
    Ok(Legs {
        structure: code(input.at(i))?,
        diameter: arg(input.at(i + 1))?,
        profile: code(input.at(i + 2))?,
        spacing: arg(input.at(i + 3))?,
        hide: flag(input.at(i + 4))?,
    })
}

/// A polyline list as [flat coordinates, points per polyline].
fn polys_value(ps: &[Vec<P>]) -> Value {
    let mut flat: Vec<f64> = Vec::new();
    let mut lens: Vec<f64> = Vec::with_capacity(ps.len());
    for poly in ps {
        lens.push(poly.len() as f64);
        for q in poly {
            flat.push(q.x);
            flat.push(q.y);
        }
    }
    Value::Arr(vec![Value::F64s(flat), Value::F64s(lens)])
}

/// The plan's eight parts, in the StagePlan's key order.
fn plan_value(plan: &Plan) -> Value {
    Value::Arr(vec![
        polys_value(&plan.outlines),
        polys_value(&plan.lines),
        Value::F64s(plan.circles.iter().flat_map(|(c, r)| [c.x, c.y, *r]).collect()),
        polys_value(&plan.filled),
        Value::F64s(plan.texts.iter().flat_map(|(at, h, dn)| [at.x, at.y, *h, if *dn { 1.0 } else { 0.0 }]).collect()),
        polys_value(&plan.hidden),
        Value::F64s(plan.loci.iter().flat_map(|q| [q.x, q.y]).collect()),
        Value::Num(plan.count),
    ])
}

/// A plan, or a message (the TypeScript returns the message as a string).
fn outcome(r: Result<Plan, String>) -> Value {
    match r {
        Ok(plan) => plan_value(&plan),
        Err(message) => Value::Str(message),
    }
}

/// Each stageShapes op takes and gives the values the TypeScript wrappers pass (see the module's comment for the codes).
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // stageDeck(shape, width, depth, radius, sweep, rails x4, legs)
        1 => {
            let rails = [code(input.at(5))?, code(input.at(6))?, code(input.at(7))?, code(input.at(8))?];
            let legs = legs_at(input, 9)?;
            Ok(outcome(stage_deck(
                code(input.at(0))?,
                arg(input.at(1))?,
                arg(input.at(2))?,
                arg(input.at(3))?,
                arg(input.at(4))?,
                rails,
                legs,
            )))
        }
        // stagePlug(points, legs)
        2 => {
            let pts = flat_pts(input.at(0))?;
            Ok(outcome(stage_plug(&pts, legs_at(input, 1)?)))
        }
        // stageSteps(structure, stageHeight, width, steps, topStep, depth, stringerLength, stringerWidth, outside,
        //            extraStringers, indent, arrow, arrowSize, textHeight, left, right, extraRails)
        3 => {
            let s = StepsIn {
                structure: code(input.at(0))?,
                stage_height: arg(input.at(1))?,
                width: arg(input.at(2))?,
                steps: arg(input.at(3))?,
                top_step: flag(input.at(4))?,
                depth: arg(input.at(5))?,
                stringer_length: arg(input.at(6))?,
                stringer_width: arg(input.at(7))?,
                stringer_outside: flag(input.at(8))?,
                extra_stringers: arg(input.at(9))?,
                indent: arg(input.at(10))?,
                arrow: code(input.at(11))?,
                arrow_size: arg(input.at(12))?,
                text_height: arg(input.at(13))?,
                rails: Rails { left: flag(input.at(14))?, right: flag(input.at(15))?, extra: arg(input.at(16))? },
            };
            Ok(outcome(stage_steps(&s)))
        }
        // rampFloorLength(top, bottom, basis, value): a number, or a message
        4 => {
            let (top, bottom, basis, value) = (arg(input.at(0))?, arg(input.at(1))?, code(input.at(2))?, arg(input.at(3))?);
            Ok(match ramp_floor_length(top, bottom, basis, value) {
                Ok(length) => Value::Num(length),
                Err(message) => Value::Str(message),
            })
        }
        // stageRamp(structure, top, bottom, width, basis, value, arrow, arrowSize, textHeight, left, right, extraRails,
        //           legs)
        5 => {
            let r = RampIn {
                top: arg(input.at(1))?,
                bottom: arg(input.at(2))?,
                width: arg(input.at(3))?,
                basis: code(input.at(4))?,
                value: arg(input.at(5))?,
                arrow: code(input.at(6))?,
                arrow_size: arg(input.at(7))?,
                text_height: arg(input.at(8))?,
                rails: Rails { left: flag(input.at(9))?, right: flag(input.at(10))?, extra: arg(input.at(11))? },
                legs: Legs { structure: code(input.at(0))?, ..legs_at(input, 12)? },
            };
            Ok(outcome(stage_ramp(&r)))
        }
        // ropeAndStanchion(points, closed, postDiameter, base, baseWidth, stringer, stringerLength, ropeDiameter,
        //                  linkLength, idealSpacing, ends)
        6 => {
            let path = flat_pts(input.at(0))?;
            let r = RopeIn {
                closed: flag(input.at(1))?,
                post_diameter: arg(input.at(2))?,
                base: code(input.at(3))?,
                base_width: arg(input.at(4))?,
                stringer: code(input.at(5))?,
                stringer_length: arg(input.at(6))?,
                rope_diameter: arg(input.at(7))?,
                link_length: arg(input.at(8))?,
                ideal_spacing: arg(input.at(9))?,
                ends: code(input.at(10))?,
            };
            Ok(outcome(rope_and_stanchion(&path, &r)))
        }
        _ => Err(format!("no stage shape operation {own}")),
    }
}
