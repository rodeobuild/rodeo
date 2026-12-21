//! siteModelShapes' terrain chain, whole (op 2801): terrainOf's work on a site model's source points, its crop, its sculpt,
//! swale and vertex edits, and its pads, limits, lines, contours and spoils, step for step as the TypeScript does it
//! (siteModelShapes.ts: terrainChainTs is the reference, with the same float operations in the same order). Each
//! surface's heights come from one Ground (heightLookup's grid, built once per surface and used for the whole pass).
//!
//! Handed back to the TypeScript (lib.rs): a point, ring or height that is not finite, a ring that is empty, a modifier
//! field of a type the TypeScript would read some other way, and an outline that would take more than CHAIN_LIMIT
//! points (the TypeScript throws there too, so both bodies refuse it).

use crate::site_model::{along, surface_of, Ground};
use crate::{points2, points3};
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};
use rodeo_geom::geom::{offset_polyline, point_in_polygon, P};
use std::collections::{HashMap, HashSet};
use std::f64::consts::PI;

/// The most points one outline or one loop may take; checked before the loop runs, in both bodies.
pub const CHAIN_LIMIT: f64 = 2_000_000.0;
const TOO_LARGE: &str = "the terrain's outlines take too many points";

type Pt3 = [f64; 3];

#[derive(Clone)]
struct Surf {
    points: Vec<Pt3>,
    triangles: Vec<usize>,
}

/// surfaceOf: the surface through these points, cut to a border of three or more points.
fn surf_of(raw: &[Pt3], border: Option<&[P]>) -> Option<Surf> {
    let border = border.filter(|b| b.len() >= 3);
    surface_of(raw, border).map(|(points, triangles)| Surf { points, triangles })
}

/// heightLookup's grid for a surface: built once, read for every height the pass asks.
fn ground_of(s: &Surf) -> Result<Ground, String> {
    Ground::new(s.points.clone(), s.triangles.clone()).ok_or_else(|| to_typescript("the surface has no grid to look in"))
}

/// A loop's room: refuses it when `count` points already stand and `add` more would pass CHAIN_LIMIT.
fn room(count: f64, add: f64) -> Result<(), String> {
    if count + add > CHAIN_LIMIT {
        Err(to_typescript(TOO_LARGE))
    } else {
        Ok(())
    }
}

/// along, refused (as the TypeScript's alongChecked refuses it) when the outline would take more points than the limit.
fn along_checked(ring: &[P], step: f64) -> Result<Vec<P>, String> {
    let mut total = 0.0;
    for i in 0..ring.len() {
        let (a, b) = (ring[i], ring[(i + 1) % ring.len()]);
        total += js::max(1.0, (js::hypot(&[b.x - a.x, b.y - a.y]) / step).ceil());
    }
    if total > CHAIN_LIMIT {
        return Err(to_typescript(TOO_LARGE));
    }
    Ok(along(ring, step))
}

/// A field read the way JavaScript's arithmetic reads it: undefined is NaN, null is 0.
fn num_of(v: &Value) -> Result<f64, String> {
    match v {
        Value::Num(n) => Ok(*n),
        Value::Undefined => Ok(f64::NAN),
        Value::Null => Ok(0.0),
        _ => Err(to_typescript("a modifier's number is not a number")),
    }
}

/// A field read with `??`: undefined and null both give None.
fn nullish_of(v: &Value) -> Result<Option<f64>, String> {
    match v {
        Value::Undefined | Value::Null => Ok(None),
        _ => num_of(v).map(Some),
    }
}

/// JavaScript's truthiness for the values a modifier holds.
fn truthy(v: &Value) -> bool {
    match v {
        Value::Bool(b) => *b,
        Value::Num(n) => *n != 0.0 && !n.is_nan(),
        Value::Undefined | Value::Null => false,
        Value::Str(s) => !s.is_empty(),
        _ => true,
    }
}

/// A ring (a flat Float64Array of x, y pairs).
fn ring_of(v: &Value) -> Result<Vec<P>, String> {
    match v {
        Value::F64s(_) => Ok(points2(v)?.into_iter().map(|p| P { x: p[0], y: p[1] }).collect()),
        _ => Err(to_typescript("a ring is a list of points")),
    }
}

/// A flat Float64Array of x, y, z triples.
fn points_of(v: &Value) -> Result<Vec<Pt3>, String> {
    match v {
        Value::F64s(_) => points3(v),
        _ => Err(to_typescript("the samples are a list of points")),
    }
}

#[derive(Clone, Copy, PartialEq)]
enum Soft {
    Null,
    Num(f64),
}

struct Sculpt {
    centre: P,
    radius: f64,
    soft: Soft,
    elements: Option<Vec<P>>,
    /// 0 when the TypeScript's `if (spacing)` is false (undefined, null, 0, NaN)
    spacing: f64,
}

struct Swale {
    profile: String,
    width: f64,
    follow: bool,
}

/// A SiteModifier, as the TypeScript reads its fields.
pub(crate) struct Modf {
    pub(crate) kind: String,
    pub(crate) ring: Vec<P>,
    pub(crate) elevation: f64,
    pub(crate) slope: f64,
    pub(crate) slope_angle: f64,
    pub(crate) end: Option<f64>,
    pub(crate) existing: bool,
    pub(crate) level: Option<f64>,
    pub(crate) heights: Option<Vec<f64>>,
    pub(crate) sculpt: Option<Sculpt>,
    pub(crate) swale: Option<Swale>,
    pub(crate) old: Option<Vec<P>>,
    pub(crate) samples: Option<Vec<Pt3>>,
}

fn sculpt_of(v: &Value) -> Result<Sculpt, String> {
    let centre = match v.get("centre").nums() {
        Some(c) if c.len() == 2 => P { x: c[0], y: c[1] },
        _ => return Err(to_typescript("a sculpt's centre is a point")),
    };
    let soft = match v.get("soft") {
        Value::Null => Soft::Null,
        s => Soft::Num(num_of(s)?),
    };
    let spacing_v = v.get("spacing");
    let spacing = if truthy(spacing_v) { num_of(spacing_v)? } else { 0.0 };
    let elements = match v.get("elements") {
        Value::Undefined | Value::Null => None,
        e => Some(ring_of(e)?),
    };
    Ok(Sculpt { centre, radius: num_of(v.get("radius"))?, soft, elements, spacing })
}

pub(crate) fn modifier(v: &Value) -> Result<Modf, String> {
    let kind = match v.get("kind") {
        Value::Str(s) => s.clone(),
        _ => return Err(to_typescript("a modifier's kind is a name")),
    };
    let ring = ring_of(v.get("ring"))?;
    if ring.is_empty() {
        return Err(to_typescript("a modifier has no ring"));
    }
    let heights = match v.get("heights") {
        Value::Undefined | Value::Null => None,
        h => Some(h.nums().ok_or_else(|| to_typescript("heights are numbers"))?),
    };
    let sculpt = match v.get("sculpt") {
        Value::Undefined | Value::Null => None,
        s @ Value::Obj(_) => Some(sculpt_of(s)?),
        _ => return Err(to_typescript("a sculpt is an object")),
    };
    let swale = match v.get("swale") {
        Value::Undefined | Value::Null => None,
        s @ Value::Obj(_) => Some(Swale {
            profile: match s.get("profile") {
                Value::Str(p) => p.clone(),
                _ => String::new(),
            },
            width: num_of(s.get("width"))?,
            follow: truthy(s.get("follow")),
        }),
        _ => return Err(to_typescript("a swale is an object")),
    };
    let old = match v.get("old") {
        Value::Undefined | Value::Null => None,
        o => Some(ring_of(o)?),
    };
    let samples = match v.get("samples") {
        Value::Undefined | Value::Null => None,
        s => Some(points_of(s)?),
    };
    let end = match v.get("end") {
        Value::Undefined => None,
        e => Some(num_of(e)?),
    };
    Ok(Modf {
        kind,
        ring,
        elevation: num_of(v.get("elevation"))?,
        slope: num_of(v.get("slope"))?,
        slope_angle: num_of(v.get("slopeAngle"))?,
        end,
        existing: truthy(v.get("existing")),
        level: nullish_of(v.get("level"))?,
        heights,
        sculpt,
        swale,
        old,
        samples,
    })
}

fn is_edit(m: &Modf) -> bool {
    m.kind == "sculpt" || m.kind == "swale" || m.kind == "vertex"
}

fn is_pad(m: &Modf) -> bool {
    m.kind == "pad" || m.kind == "aligned" || m.kind == "path"
}

fn is_line(m: &Modf) -> bool {
    m.kind == "line" || m.kind == "contour"
}

/// ringCentre: the mean of the corners.
fn ring_centre(ring: &[P]) -> P {
    let (mut x, mut y) = (0.0, 0.0);
    for p in ring {
        x += p.x;
        y += p.y;
    }
    P { x: x / ring.len() as f64, y: y / ring.len() as f64 }
}

/// padHeight: the plane of a pad at a place.
pub(crate) fn pad_height(m: &Modf, p: P) -> f64 {
    let c = ring_centre(&m.ring);
    let a = (m.slope_angle * PI) / 180.0;
    m.elevation + m.slope * ((p.x - c.x) * js::cos(a) + (p.y - c.y) * js::sin(a))
}

/// lineHeightAt: a line's height this far along it.
pub(crate) fn line_height_at(m: &Modf, p: P, run: f64, whole: f64) -> f64 {
    match m.end {
        None => pad_height(m, p),
        Some(end) => m.elevation + (if whole > 0.0 { ((end - m.elevation) * run) / whole } else { 0.0 }),
    }
}

/// pathLength: the length of a line of points.
pub(crate) fn path_length(line: &[P]) -> f64 {
    let mut sum = 0.0;
    for i in 0..line.len().saturating_sub(1) {
        sum += js::hypot(&[line[i + 1].x - line[i].x, line[i + 1].y - line[i].y]);
    }
    sum
}

/// The position along a segment of the nearest point, clamped: `(p - a) . d / |d|^2`, with 1 for a zero segment.
fn proj_t(p: P, a: P, dx: f64, dy: f64) -> f64 {
    let den = dx * dx + dy * dy;
    let den = if den == 0.0 || den.is_nan() { 1.0 } else { den };
    js::min(1.0, js::max(0.0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / den))
}

pub(crate) struct Near {
    pub(crate) run: f64,
    pub(crate) off: f64,
    pub(crate) segment: usize,
    pub(crate) t: f64,
}

/// nearestOn: where a point falls nearest on a line of points.
pub(crate) fn nearest_on(p: P, line: &[P], closed: bool) -> Near {
    let mut best = Near { run: 0.0, off: f64::INFINITY, segment: 0, t: 0.0 };
    let mut run = 0.0;
    let count = if closed { line.len() } else { line.len().saturating_sub(1) };
    for i in 0..count {
        let (a, b) = (line[i], line[(i + 1) % line.len()]);
        let (dx, dy) = (b.x - a.x, b.y - a.y);
        let len = js::hypot(&[dx, dy]);
        let t = proj_t(p, a, dx, dy);
        let off = js::hypot(&[p.x - a.x - dx * t, p.y - a.y - dy * t]);
        if off < best.off {
            best = Near { run: run + len * t, off, segment: i, t };
        }
        run += len;
    }
    best
}

/// nearestSample: the height of the sample nearest a place (the first of equal ones).
pub(crate) fn nearest_sample(samples: &[Pt3], p: P) -> f64 {
    let (mut best, mut far) = (0.0, f64::INFINITY);
    for q in samples {
        let d = js::pow(q[0] - p.x, 2.0) + js::pow(q[1] - p.y, 2.0);
        if d < far {
            best = q[2];
            far = d;
        }
    }
    best
}

/// topHeight: how high the top of a pad or an aligned modifier is at a place.
fn top_height(m: &Modf, p: P) -> f64 {
    if let Some(s) = &m.samples {
        return nearest_sample(s, p);
    }
    let Some(h) = &m.heights else {
        return pad_height(m, p);
    };
    let near = nearest_on(p, &m.ring, true);
    let a = h.get(near.segment).copied().unwrap_or(f64::NAN);
    let b = h.get((near.segment + 1) % m.ring.len()).copied().unwrap_or(f64::NAN);
    a + (b - a) * near.t
}

/// againstRing: whether a place is within `reach` of a ring's sides.
pub(crate) fn against_ring(p: P, ring: &[P], reach: f64) -> bool {
    for i in 0..ring.len() {
        let (a, b) = (ring[i], ring[(i + 1) % ring.len()]);
        let (dx, dy) = (b.x - a.x, b.y - a.y);
        let t = proj_t(p, a, dx, dy);
        if js::hypot(&[p.x - a.x - dx * t, p.y - a.y - dy * t]) < reach {
            return true;
        }
    }
    false
}

/// againstLine: whether a place is within `reach` of a line's segments.
fn against_line(p: P, line: &[P], reach: f64) -> bool {
    for i in 0..line.len().saturating_sub(1) {
        let (a, b) = (line[i], line[i + 1]);
        let (dx, dy) = (b.x - a.x, b.y - a.y);
        let t = proj_t(p, a, dx, dy);
        if js::hypot(&[p.x - a.x - dx * t, p.y - a.y - dy * t]) < reach {
            return true;
        }
    }
    false
}

/// replacedBy: what an edited contour leaves behind, along its old line and between that and its new one.
fn replaced_by(m: &Modf, at: P, step: f64) -> bool {
    let Some(old) = &m.old else {
        return false;
    };
    if against_line(at, old, step) {
        return true;
    }
    let (first, last) = (m.ring[0], m.ring[m.ring.len() - 1]);
    let closed = js::hypot(&[first.x - last.x, first.y - last.y]) < 1.0;
    if closed {
        point_in_polygon(at, &m.ring) != point_in_polygon(at, old)
    } else {
        let mut both = old.clone();
        both.extend(m.ring.iter().rev());
        point_in_polygon(at, &both)
    }
}

/// lineHeights: points along a line modifier with their heights.
fn line_heights(m: &Modf, step: f64) -> Result<Vec<Pt3>, String> {
    let line = &m.ring;
    let whole = path_length(line);
    let mut out: Vec<Pt3> = Vec::new();
    let mut run = 0.0;
    for i in 0..line.len().saturating_sub(1) {
        let (a, b) = (line[i], line[i + 1]);
        let len = js::hypot(&[b.x - a.x, b.y - a.y]);
        let parts = js::max(1.0, (len / step).ceil());
        room(out.len() as f64, parts)?;
        let mut k = 0.0;
        while k < parts {
            let q = P { x: a.x + ((b.x - a.x) * k) / parts, y: a.y + ((b.y - a.y) * k) / parts };
            out.push([q.x, q.y, line_height_at(m, q, run + (len * k) / parts, whole)]);
            k += 1.0;
        }
        run += len;
    }
    let last = line[line.len() - 1];
    out.push([last.x, last.y, line_height_at(m, last, whole, whole)]);
    Ok(out)
}

/// swaleWeight: how much of a swale's height reaches `t` of the way out from its middle to its edge.
fn swale_weight(profile: &str, t: f64) -> f64 {
    if t >= 1.0 {
        return 0.0;
    }
    if profile == "Sharp" {
        return 1.0 - t;
    }
    if profile == "Flat" {
        return if t <= 0.5 { 1.0 } else { (1.0 - t) * 2.0 };
    }
    js::pow(js::cos((t * PI) / 2.0), 2.0)
}

/// editDelta: how much a sculpt or a swale moves the ground at a place; `g` is the ground there.
fn edit_delta(m: &Modf, ground: &Ground, p: P, g: f64) -> f64 {
    if let Some(sc) = &m.sculpt {
        if let Some(els) = &sc.elements {
            return if els.iter().any(|q| js::hypot(&[q.x - p.x, q.y - p.y]) <= 1.0) { m.elevation } else { 0.0 };
        }
        let r = js::hypot(&[p.x - sc.centre.x, p.y - sc.centre.y]);
        if r >= sc.radius {
            return 0.0;
        }
        let soft = match sc.soft {
            Soft::Null => return m.elevation,
            Soft::Num(s) => s,
        };
        let inner = sc.radius * (1.0 - soft);
        return if r <= inner {
            m.elevation
        } else {
            m.elevation * js::pow(js::cos((((r - inner) / (sc.radius - inner)) * PI) / 2.0), 2.0)
        };
    }
    if let Some(sw) = &m.swale {
        let near = nearest_on(p, &m.ring, false);
        let weight = swale_weight(&sw.profile, near.off / (sw.width / 2.0));
        if weight == 0.0 {
            return 0.0;
        }
        if sw.follow {
            return m.elevation * weight;
        }
        let (first, last) = (m.ring[0], m.ring[m.ring.len() - 1]);
        let a = ground.at(first.x, first.y).unwrap_or(g);
        let b = ground.at(last.x, last.y).unwrap_or(g);
        let whole = path_length(&m.ring);
        return (a + (if whole > 0.0 { ((b - a) * near.run) / whole } else { 0.0 }) + m.elevation - g) * weight;
    }
    0.0
}

/// editExtras: the new points a surface edit wants, so that the ground has the detail to take its shape.
fn edit_extras(m: &Modf) -> Result<Vec<P>, String> {
    if m.kind == "vertex" {
        return Ok(m.ring.clone());
    }
    if let Some(sc) = &m.sculpt {
        if let Some(els) = &sc.elements {
            return Ok(els.clone());
        }
        let mut out = vec![sc.centre];
        for i in 0..32 {
            let fi = i as f64;
            out.push(P {
                x: sc.centre.x + sc.radius * js::cos((fi * PI) / 16.0),
                y: sc.centre.y + sc.radius * js::sin((fi * PI) / 16.0),
            });
        }
        if sc.spacing != 0.0 {
            // in rows, every other one shifted by half
            let gap = js::max(sc.spacing, sc.radius / 40.0);
            let rows = (sc.radius / (gap * 0.866)).floor();
            let across = (sc.radius / gap).floor() + 1.0;
            if (2.0 * rows + 1.0) * (2.0 * across + 1.0) > CHAIN_LIMIT {
                return Err(to_typescript(TOO_LARGE));
            }
            let mut j = -rows;
            while j <= rows {
                let y = j * gap * 0.866;
                let mut i = -across;
                while i <= across {
                    let x = (i + if js::rem(j, 2.0) != 0.0 { 0.5 } else { 0.0 }) * gap;
                    if js::hypot(&[x, y]) < sc.radius {
                        out.push(P { x: sc.centre.x + x, y: sc.centre.y + y });
                    }
                    i += 1.0;
                }
                j += 1.0;
            }
        }
        return Ok(out);
    }
    let Some(sw) = &m.swale else {
        return Ok(Vec::new());
    };
    let mut out: Vec<P> = Vec::new();
    let half = sw.width / 2.0;
    let gap = half / 2.0;
    for i in 0..m.ring.len().saturating_sub(1) {
        let (a, b) = (m.ring[i], m.ring[i + 1]);
        let len = js::hypot(&[b.x - a.x, b.y - a.y]);
        if len <= 0.0 {
            continue;
        }
        let (ux, uy) = ((b.x - a.x) / len, (b.y - a.y) / len);
        let parts = js::max(1.0, (len / gap).ceil());
        room(out.len() as f64, (parts + 1.0) * 9.0)?;
        let mut k = 0.0;
        while k <= parts {
            let c = P { x: a.x + ux * ((len * k) / parts), y: a.y + uy * ((len * k) / parts) };
            for share in [-1.0, -0.75, -0.5, -0.25, 0.0, 0.25, 0.5, 0.75, 1.0] {
                out.push(P { x: c.x - uy * half * share, y: c.y + ux * half * share });
            }
            k += 1.0;
        }
    }
    Ok(out)
}

/// editedPoints: the surface's points with its sculpts, swales and new vertices in them.
fn edited_points(surface: &Surf, ground: &Ground, edits: &[&Modf]) -> Result<Vec<Pt3>, String> {
    let moved = |x: f64, y: f64, g: f64| -> Pt3 {
        let mut z = g;
        for m in edits {
            z = z + edit_delta(m, ground, P { x, y }, g);
        }
        [x, y, z]
    };
    let mut out: Vec<Pt3> = surface.points.iter().map(|p| moved(p[0], p[1], p[2])).collect();
    for m in edits {
        for q in edit_extras(m)? {
            if let Some(g) = ground.at(q.x, q.y) {
                out.push(moved(q.x, q.y, g));
            }
        }
    }
    Ok(out)
}

/// siteModelShapes' edgeLoops: each edge only one triangle has, as loops of point indices. The TypeScript's Set and Map
/// keep insertion order, so the same ordered structures are kept here: an ordered list with a lookup beside it.
pub(crate) fn edge_loops(triangles: &[usize]) -> Vec<Vec<usize>> {
    let mut seen: Vec<Option<(usize, usize)>> = Vec::new();
    let mut seen_at: HashMap<(usize, usize), usize> = HashMap::new();
    let mut t = 0;
    while t < triangles.len() {
        for e in 0..3 {
            let a = triangles[t + e];
            let b = triangles[t + (e + 1) % 3];
            if let Some(&i) = seen_at.get(&(b, a)) {
                seen_at.remove(&(b, a));
                seen[i] = None;
            } else if !seen_at.contains_key(&(a, b)) {
                seen.push(Some((a, b)));
                seen_at.insert((a, b), seen.len() - 1);
            }
        }
        t += 3;
    }
    // Map.set(a, b): a key keeps its first place, its value is the last set
    let mut next: Vec<(usize, usize)> = Vec::new();
    let mut next_at: HashMap<usize, usize> = HashMap::new();
    for (a, b) in seen.iter().flatten() {
        if let Some(&i) = next_at.get(a) {
            next[i].1 = *b;
        } else {
            next_at.insert(*a, next.len());
            next.push((*a, *b));
        }
    }
    let mut loops: Vec<Vec<usize>> = Vec::new();
    let mut used: HashSet<usize> = HashSet::new();
    for &(start, _) in &next {
        if used.contains(&start) {
            continue;
        }
        let mut lp: Vec<usize> = Vec::new();
        let mut at = Some(start);
        while let Some(cur) = at {
            if used.contains(&cur) {
                break;
            }
            used.insert(cur);
            lp.push(cur);
            at = next_at.get(&cur).map(|&i| next[i].1);
        }
        if lp.len() >= 3 {
            loops.push(lp);
        }
    }
    loops
}

/// boxOf over the points, and modifierStep from it: how far apart the points on an outline are.
fn modifier_step(s: &Surf) -> f64 {
    let (mut x0, mut y0, mut x1, mut y1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    for p in &s.points {
        if p[0] < x0 {
            x0 = p[0];
        }
        if p[0] > x1 {
            x1 = p[0];
        }
        if p[1] < y0 {
            y0 = p[1];
        }
        if p[1] > y1 {
            y1 = p[1];
        }
    }
    js::max(js::max(x1 - x0, y1 - y0) / 300.0, 1.0)
}

/// signedArea: half the shoelace sum, added in the TypeScript's order.
fn signed_area(ring: &[P]) -> f64 {
    let mut sum = 0.0;
    for i in 0..ring.len() {
        let (p, q) = (ring[i], ring[(i + 1) % ring.len()]);
        sum = sum + p.x * q.y - q.x * p.y;
    }
    sum / 2.0
}

/// proposedPoints: the points of the proposed surface (see siteModelShapes.ts for what each modifier does).
fn proposed_points(existing: &Surf, ground: &Ground, modifiers: &[&Modf]) -> Result<Vec<Pt3>, String> {
    let step = modifier_step(existing);
    let edge: HashSet<usize> = edge_loops(&existing.triangles).into_iter().flatten().collect();
    let limits: Vec<&Modf> = modifiers.iter().copied().filter(|m| m.kind == "limits").collect();
    let pads: Vec<&Modf> = modifiers.iter().copied().filter(|m| is_pad(m)).collect();
    let lines: Vec<&Modf> = modifiers.iter().copied().filter(|m| is_line(m)).collect();
    let spoils: Vec<&Modf> = modifiers.iter().copied().filter(|m| m.kind == "spoil").collect();
    let working: Vec<&Modf> = modifiers.iter().copied().filter(|m| m.kind != "bed").collect();
    let mut out: Vec<Pt3> = Vec::new();
    for (i, p) in existing.points.iter().enumerate() {
        let at = P { x: p[0], y: p[1] };
        // the last drawn on top
        let pad = pads.iter().rev().find(|m| point_in_polygon(at, &m.ring)).copied();
        let spoil = spoils.iter().find(|m| point_in_polygon(at, &m.ring)).copied();
        let raised: Pt3 = match spoil {
            Some(s) => [p[0], p[1], p[2] + s.elevation],
            None => *p,
        };
        if edge.contains(&i) {
            out.push(match pad {
                Some(m) => [p[0], p[1], top_height(m, at)],
                None => raised,
            });
            continue;
        }
        // what stands on or against an outline would pull that outline's height about
        let blocked = pad.is_some()
            || limits.iter().any(|m| point_in_polygon(at, &m.ring))
            || working.iter().any(|m| {
                if is_line(m) {
                    against_line(at, &m.ring, step) || replaced_by(m, at, step)
                } else {
                    against_ring(at, &m.ring, step)
                }
            });
        if !blocked {
            out.push(raised);
        }
    }
    let mut pending: Vec<Pt3> = Vec::new();
    for m in &pads {
        if let Some(s) = &m.samples {
            for q in s {
                if ground.at(q[0], q[1]).is_some() {
                    pending.push(*q);
                }
            }
        } else {
            for q in along_checked(&m.ring, step)? {
                if ground.at(q.x, q.y).is_some() {
                    pending.push([q.x, q.y, top_height(m, q)]);
                }
            }
        }
    }
    for m in &limits {
        for q in along_checked(&m.ring, step)? {
            // a pad reaching over the limit keeps its own height
            if let Some(z) = ground.at(q.x, q.y) {
                if !pads.iter().any(|pad| point_in_polygon(q, &pad.ring)) {
                    pending.push([q.x, q.y, m.level.unwrap_or(z)]);
                }
            }
        }
    }
    for m in &spoils {
        for q in along_checked(&m.ring, step)? {
            if let Some(z) = ground.at(q.x, q.y) {
                pending.push([q.x, q.y, z + m.elevation]);
            }
        }
        // the ground meets it again just outside
        let around = offset_polyline(&m.ring, true, if signed_area(&m.ring) > 0.0 { -step } else { step });
        if let Some(around) = around {
            for q in along_checked(&around, step)? {
                if let Some(z) = ground.at(q.x, q.y) {
                    if !point_in_polygon(q, &m.ring) {
                        pending.push([q.x, q.y, z]);
                    }
                }
            }
        }
    }
    // each line goes in front of the ones before it (the TypeScript's unshift), so the later lines come first
    let mut chunks: Vec<Vec<Pt3>> = Vec::new();
    for m in &lines {
        chunks.push(line_heights(m, step)?.into_iter().filter(|q| ground.at(q[0], q[1]).is_some()).collect());
    }
    let mut all: Vec<Pt3> = Vec::new();
    for chunk in chunks.iter().rev() {
        all.extend(chunk.iter().copied());
    }
    all.extend(pending);
    all.extend(out);
    Ok(all)
}

/// clippedSurface: a surface's part within an outline, with new points along the outline so that it ends there.
fn clipped_surface(s: &Surf, ground: &Ground, ring: &[P]) -> Result<Option<Surf>, String> {
    let step = modifier_step(s);
    let mut points: Vec<Pt3> = Vec::new();
    for q in along_checked(ring, step)? {
        if let Some(z) = ground.at(q.x, q.y) {
            points.push([q.x, q.y, z]);
        }
    }
    for p in &s.points {
        if point_in_polygon(P { x: p[0], y: p[1] }, ring) {
            points.push(*p);
        }
    }
    Ok(surf_of(&points, Some(ring)))
}

/// drapedFaces (site module 44, op 4404): a surface's part within an outline, as its triangles' corners raised by `lift`,
/// nine numbers a triangle (x, y, z + lift for each corner, in order). The ground is the grid of the same surface.
pub(crate) fn draped_faces(points: &[Pt3], triangles: &[usize], ring: &[P], lift: f64) -> Result<Vec<f64>, String> {
    let surf = Surf { points: points.to_vec(), triangles: triangles.to_vec() };
    let ground = crate::ground_cache::cached_ground(points.to_vec(), triangles.to_vec())?;
    let Some(bed) = clipped_surface(&surf, &ground, ring)? else {
        return Ok(Vec::new());
    };
    let mut out: Vec<f64> = Vec::with_capacity(bed.triangles.len() * 3);
    for &i in &bed.triangles {
        let p = bed.points[i];
        out.extend_from_slice(&[p[0], p[1], p[2] + lift]);
    }
    Ok(out)
}

fn is_edit_kind(m: &&Modf) -> bool {
    is_edit(m)
}

/// terrainOf's `shaped`: a surface with some modifiers' edits and then their outlines (null when they make no surface).
fn shaped(surface: &Surf, on: &[&Modf], bounds: Option<&[P]>) -> Result<Option<Surf>, String> {
    if on.is_empty() {
        return Ok(None);
    }
    let edits: Vec<&Modf> = on.iter().copied().filter(is_edit_kind).collect();
    let others: Vec<&Modf> = on.iter().copied().filter(|m| !is_edit(m)).collect();
    let edited = if edits.is_empty() {
        surface.clone()
    } else {
        let g = ground_of(surface)?;
        match surf_of(&edited_points(surface, &g, &edits)?, bounds) {
            Some(s) => s,
            None => surface.clone(),
        }
    };
    if others.is_empty() {
        return Ok(Some(edited));
    }
    let g = ground_of(&edited)?;
    Ok(surf_of(&proposed_points(&edited, &g, &others)?, bounds))
}

fn surface_value(s: &Surf) -> Value {
    Value::from(
        Obj::new()
            .set("points", Value::Arr(s.points.iter().map(|p| Value::Nums(p.to_vec())).collect()))
            .set("triangles", Value::Nums(s.triangles.iter().map(|&i| i as f64).collect())),
    )
}

/// Op 2801: input [source points (flat x,y,z), border (flat x,y, or undefined), modifiers (objects, rings flat)]. Output
/// { existing, proposed (null when the modifiers make no change), cropped } or null when the source makes no surface.
fn terrain(input: &Value) -> Result<Value, String> {
    let source = points3(input.at(0))?;
    let edge: Option<Vec<P>> = match input.at(1) {
        Value::F64s(_) => Some(points2(input.at(1))?.into_iter().map(|p| P { x: p[0], y: p[1] }).collect()),
        _ => None,
    };
    let edge = edge.filter(|e| e.len() >= 3);
    let applied: Vec<Modf> = match input.at(2) {
        Value::Arr(items) => items.iter().map(modifier).collect::<Result<Vec<Modf>, String>>()?,
        _ => return Err(to_typescript("the modifiers are a list")),
    };
    let Some(whole) = surf_of(&source, edge.as_deref()) else {
        return Ok(Value::Null);
    };
    // cropped by the last site border, which leaves the source as it was
    let crop = applied.iter().rev().find(|m| m.kind == "crop");
    let (base, cropped) = match crop {
        Some(c) => {
            let g = ground_of(&whole)?;
            match clipped_surface(&whole, &g, &c.ring)? {
                Some(s) => (s, true),
                None => (whole.clone(), false),
            }
        }
        None => (whole.clone(), false),
    };
    let bounds: Option<Vec<P>> = if cropped { crop.map(|c| c.ring.clone()) } else { edge.clone() };
    let working: Vec<&Modf> = applied.iter().filter(|m| m.kind != "bed" && m.kind != "crop").collect();
    let existing_on: Vec<&Modf> = working.iter().copied().filter(|m| m.existing).collect();
    let proposed_on: Vec<&Modf> = working.iter().copied().filter(|m| !m.existing).collect();
    let existing = shaped(&base, &existing_on, bounds.as_deref())?.unwrap_or(base);
    let proposed = shaped(&existing, &proposed_on, bounds.as_deref())?;
    Ok(Value::from(
        Obj::new()
            .set("existing", surface_value(&existing))
            .set("proposed", match &proposed {
                Some(p) => surface_value(p),
                None => Value::Null,
            })
            .set("cropped", Value::Bool(cropped)),
    ))
}

/// Operations of module 28 (op 2801): the whole terrain chain.
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => terrain(input),
        _ => Err(format!("no operation {}", 2800 + own)),
    }
}
