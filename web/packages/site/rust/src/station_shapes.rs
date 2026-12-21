//! stationShapes.ts's truePath, step for step (the same float operations in the same order, the js:: maths, so the same
//! values to the bit): op 2301 is the whole line with its circular curves taken finely, in one call. The curves come from
//! the vwx original's circular arcs, copied here (not called across modules):
//!   - filletArcs and filletArc from web/packages/vwx/src/geometry.ts (the arc a fillet vertex is drawn with; a vertex
//!     of kind "arc" is a fillet, a bezier or cubic vertex makes its neighbours' edges halve their room);
//!   - throughArc from web/packages/site/src/stationShapes.ts (the arc through a "through" vertex and its neighbours).
//! circularArcs (its merging of arcs that run on from each other) and truePath follow stationShapes.ts. The TypeScript's
//! curvesOf, pathLength and stations stay TypeScript.
//!
//! Input: closed (0 or 1), the vertex count, then each vertex as four numbers (x, y, kind, radius), then the line's points
//! in pairs. Kind codes: 0 corner, 1 bezier, 2 cubic, 3 arc (a fillet), 4 through. Output: the path's points in pairs.
//! A non-finite number is handed back to the TypeScript.

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;
use rodeo_geom::geom::P;
use std::f64::consts::PI;

const BEZIER: u8 = 1;
const CUBIC: u8 = 2;
const FILLET: u8 = 3;
const THROUGH: u8 = 4;

/** TRUE_STEP in stationShapes.ts: a radian's share of a true curve's step (a quarter degree). */
const TRUE_STEP: f64 = (0.25 * PI) / 180.0;

#[derive(Clone, Copy)]
struct Vertex {
    p: P,
    kind: u8,
    radius: f64,
}

/** A FilletArc: the arc's ends, centre, radius and sweep (radians, counterclockwise positive). */
#[derive(Clone, Copy)]
struct Arc {
    from: P,
    to: P,
    centre: P,
    r: f64,
    sweep: f64,
}

fn hand_off<T>(what: &str) -> Result<T, String> {
    Err(to_typescript(what))
}

/** filletArc in vwx's geometry.ts: the fillet at v, or None when its edges run straight on or double back. */
fn fillet_arc(prev: Vertex, v: Vertex, next: Vertex, prev_bends: bool, next_bends: bool) -> Option<Arc> {
    let la = js::hypot(&[prev.p.x - v.p.x, prev.p.y - v.p.y]);
    let lb = js::hypot(&[next.p.x - v.p.x, next.p.y - v.p.y]);
    if !(la > 0.0 && lb > 0.0) {
        return None;
    }
    let ua = P { x: (prev.p.x - v.p.x) / la, y: (prev.p.y - v.p.y) / la };
    let ub = P { x: (next.p.x - v.p.x) / lb, y: (next.p.y - v.p.y) / lb };
    // half the angle between the edges at the corner
    let half = js::acos(js::max(-1.0, js::min(1.0, ua.x * ub.x + ua.y * ub.y))) / 2.0;
    if !(half > 1e-6 && half < PI / 2.0 - 1e-6) {
        return None;
    }
    let room = js::min(if prev_bends { la / 2.0 } else { la }, if next_bends { lb / 2.0 } else { lb });
    // how far back along each edge the arc meets it
    let t = js::min(room, if v.radius > 0.0 { v.radius / js::tan(half) } else { room });
    let r = t * js::tan(half);
    let bis = P { x: ua.x + ub.x, y: ua.y + ub.y };
    let lbis = js::hypot(&[bis.x, bis.y]);
    let d = r / js::sin(half);
    let centre = P { x: v.p.x + (bis.x / lbis) * d, y: v.p.y + (bis.y / lbis) * d };
    // the arc turns the short way, through the angle the corner cuts off
    let turn = if ua.x * ub.y - ua.y * ub.x > 0.0 { -1.0 } else { 1.0 };
    Some(Arc {
        from: P { x: v.p.x + ua.x * t, y: v.p.y + ua.y * t },
        to: P { x: v.p.x + ub.x * t, y: v.p.y + ub.y * t },
        centre,
        r,
        sweep: turn * (PI - 2.0 * half),
    })
}

/** filletArcs in vwx's geometry.ts: the arc each vertex's fillet is drawn with, None for the others. */
fn fillet_arcs(verts: &[Vertex], closed: bool) -> Vec<Option<Arc>> {
    let n = verts.len();
    let end = |i: usize| !closed && (i == 0 || i == n - 1);
    let bends = |i: usize| !end(i) && (verts[i].kind == BEZIER || verts[i].kind == CUBIC || verts[i].kind == FILLET);
    (0..n)
        .map(|i| {
            let v = verts[i];
            if v.kind == FILLET && !end(i) {
                fillet_arc(verts[(i + n - 1) % n], v, verts[(i + 1) % n], bends((i + n - 1) % n), bends((i + 1) % n))
            } else {
                None
            }
        })
        .collect()
}

/** throughArc in stationShapes.ts: the arc through a, b and c, or None when they are in line. */
fn through_arc(a: P, b: P, c: P) -> Option<Arc> {
    let cross = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    let span = js::max(js::hypot(&[b.x - a.x, b.y - a.y]), js::hypot(&[c.x - b.x, c.y - b.y]));
    if !(cross.abs() > 1e-9 * span * span) {
        return None;
    }
    let a2 = a.x * a.x + a.y * a.y;
    let b2 = b.x * b.x + b.y * b.y;
    let c2 = c.x * c.x + c.y * c.y;
    let centre = P {
        x: (a2 * (b.y - c.y) + b2 * (c.y - a.y) + c2 * (a.y - b.y)) / (2.0 * cross),
        y: (a2 * (c.x - b.x) + b2 * (a.x - c.x) + c2 * (b.x - a.x)) / (2.0 * cross),
    };
    let r = js::hypot(&[a.x - centre.x, a.y - centre.y]);
    let at = |p: P| js::atan2(p.y - centre.y, p.x - centre.x);
    let mut sweep = at(c) - at(a);
    if cross > 0.0 && sweep < 0.0 {
        sweep += 2.0 * PI;
    }
    if cross < 0.0 && sweep > 0.0 {
        sweep -= 2.0 * PI;
    }
    Some(Arc { from: a, to: c, centre, r, sweep })
}

fn near(a: P, b: P, tol: f64) -> bool {
    js::hypot(&[a.x - b.x, a.y - b.y]) <= tol
}

/** circularArcs in stationShapes.ts: a polyline's circular arcs in vertex order, runs on from each other joined. */
fn circular_arcs(verts: &[Vertex], closed: bool) -> Vec<Arc> {
    let fillets = fillet_arcs(verts, closed);
    let n = verts.len();
    let mut arcs: Vec<Arc> = Vec::new();
    for (i, v) in verts.iter().enumerate() {
        let end = !closed && (i == 0 || i == n - 1);
        let arc = match fillets[i] {
            Some(a) => Some(a),
            None if v.kind == THROUGH && !end => through_arc(verts[(i + n - 1) % n].p, v.p, verts[(i + 1) % n].p),
            None => None,
        };
        let Some(arc) = arc else { continue };
        let tol = js::max(1e-6, arc.r * 1e-6);
        let joined = match arcs.last() {
            Some(was) => {
                near(was.to, arc.from, tol)
                    && near(was.centre, arc.centre, tol)
                    && (was.r - arc.r).abs() <= tol
                    && ((was.sweep > 0.0) == (arc.sweep > 0.0))
            }
            None => false,
        };
        if joined {
            let last = arcs.len() - 1;
            let was = arcs[last];
            arcs[last] = Arc { to: arc.to, sweep: was.sweep + arc.sweep, ..was };
        } else {
            arcs.push(arc);
        }
    }
    arcs
}

/** truePath in stationShapes.ts: the line with its circular curves taken finely. */
fn true_path(verts: &[Vertex], closed: bool, pts: &[P]) -> Vec<P> {
    let arcs = circular_arcs(verts, closed);
    let mut out: Vec<P> = Vec::new();
    let mut i = 0;
    for arc in &arcs {
        let tol = js::max(1e-6, arc.r * 1e-6);
        while i < pts.len() && !near(pts[i], arc.from, tol) {
            out.push(pts[i]);
            i += 1;
        }
        let at = i;
        while i < pts.len() && !near(pts[i], arc.to, tol) {
            i += 1;
        }
        // through vertices sharing their arcs' ends don't come apart in order: the points as drawn stand
        if at == pts.len() || i == pts.len() {
            return pts.to_vec();
        }
        i += 1;
        let start = js::atan2(arc.from.y - arc.centre.y, arc.from.x - arc.centre.x);
        let steps = js::max(1.0, (arc.sweep.abs() / TRUE_STEP).ceil());
        let mut k = 0.0;
        while k <= steps {
            let a = start + (arc.sweep * k) / steps;
            out.push(P { x: arc.centre.x + arc.r * js::cos(a), y: arc.centre.y + arc.r * js::sin(a) });
            k += 1.0;
        }
    }
    while i < pts.len() {
        out.push(pts[i]);
        i += 1;
    }
    out
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => true_path_call(input),
        2 => path_length_call(input),
        3 => station_spots_call(input),
        4 => stations_call(input),
        5 => curves_call(input),
        _ => Err(format!("no station operation {own}")),
    }
}

fn true_path_call(input: &Value) -> Result<Value, String> {
    let n = input.at(0).nums().ok_or_else(|| to_typescript("the line is a list of numbers"))?;
    if !n.iter().all(|x| x.is_finite()) {
        return hand_off("a station number is not finite");
    }
    if n.len() < 2 {
        return hand_off("the line starts with its closed flag and its vertex count");
    }
    let closed = n[0] != 0.0;
    let count = n[1];
    if count < 0.0 || count.fract() != 0.0 {
        return hand_off("the vertex count is a whole number");
    }
    let count = count as usize;
    let verts_end = 2 + 4 * count;
    if n.len() < verts_end || (n.len() - verts_end) % 2 != 0 {
        return hand_off("the vertices come in fours and the points in pairs");
    }
    if n[2..verts_end].chunks_exact(4).any(|c| !(c[2] >= 0.0 && c[2] <= THROUGH as f64 && c[2].fract() == 0.0)) {
        return hand_off("a vertex kind is not one of the five");
    }
    let verts: Vec<Vertex> = n[2..verts_end]
        .chunks_exact(4)
        .map(|c| Vertex { p: P { x: c[0], y: c[1] }, kind: c[2] as u8, radius: c[3] })
        .collect();
    let pts: Vec<P> = n[verts_end..].chunks_exact(2).map(|c| P { x: c[0], y: c[1] }).collect();
    let path = true_path(&verts, closed, &pts);
    Ok(Value::F64s(path.iter().flat_map(|p| [p.x, p.y]).collect()))
}

/** SAME_MM in stationShapes.ts: closer than this along the line, two stations are one. */
const SAME_MM: f64 = 0.01;
/** STATION_MM in stationShapes.ts: a full station, 100 feet. */
const STATION_MM: f64 = 30480.0;
/** MAX_PI_ANGLE in stationShapes.ts: past this included angle the tangents meet too far off to draw. */
const MAX_PI_ANGLE: f64 = (170.0 * PI) / 180.0;
/** More stations than this (a partial station step too small for the line) goes to the TypeScript. */
const MAX_SPOTS: f64 = 1e6;

/** stationShapes.ts's run: the points, closed with their first point when closed and more than two. */
fn run_pts(points: &[P], closed: bool) -> Vec<P> {
    let mut out = points.to_vec();
    if closed && points.len() > 2 {
        out.push(points[0]);
    }
    out
}

/** pathLength: the length of the line through the points, closed or not. */
fn path_length(points: &[P], closed: bool) -> f64 {
    let pts = run_pts(points, closed);
    let mut total = 0.0;
    for i in 1..pts.len() {
        total += js::hypot(&[pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y]);
    }
    total
}

/** stationSpots: every full station and every partial one (0 for none) along a line `total` long, and its end. */
fn station_spots(total: f64, partial: f64) -> Result<Vec<f64>, String> {
    let full = (total + SAME_MM) / STATION_MM;
    let part = if partial > 0.0 { (total + SAME_MM) / partial } else { 0.0 };
    if !full.is_finite() || full > MAX_SPOTS || part > MAX_SPOTS {
        return hand_off("the stations are too many to count here");
    }
    let mut spots: Vec<f64> = Vec::new();
    let mut k = 0.0;
    while k * STATION_MM <= total + SAME_MM {
        spots.push(k * STATION_MM);
        k += 1.0;
    }
    if partial > 0.0 {
        let mut k = 1.0;
        while k * partial <= total + SAME_MM {
            spots.push(k * partial);
            k += 1.0;
        }
    }
    spots.push(total);
    js::sort_by(&mut spots, |a, b| a - b);
    let sorted = spots.clone();
    Ok(sorted
        .iter()
        .enumerate()
        .filter(|(i, d)| *i == 0 || **d - sorted[i - 1] > SAME_MM)
        .map(|(_, d)| *d)
        .collect())
}

fn path_length_call(input: &Value) -> Result<Value, String> {
    let pts = pts_flat(input.at(0))?;
    let closed = input.at(1).as_f64().unwrap_or(0.0) != 0.0;
    let total = path_length(&pts, closed);
    if !total.is_finite() {
        return hand_off("a station number is not finite");
    }
    Ok(Value::Num(total))
}

/** A finite number, or the TypeScript's turn (a non-finite number is handed back). */
fn num_of(v: &Value) -> Result<f64, String> {
    match v.as_f64() {
        Some(x) if x.is_finite() => Ok(x),
        _ => hand_off("a station number is not finite"),
    }
}

/** A list of points as flat x, y pairs (a Float64Array or a list of numbers). */
fn pts_flat(v: &Value) -> Result<Vec<P>, String> {
    let n = v.nums().ok_or_else(|| to_typescript("the points are a list of numbers"))?;
    if !n.iter().all(|x| x.is_finite()) {
        return hand_off("a station number is not finite");
    }
    if n.len() % 2 != 0 {
        return hand_off("the points come in pairs");
    }
    Ok(n.chunks_exact(2).map(|c| P { x: c[0], y: c[1] }).collect())
}

fn station_spots_call(input: &Value) -> Result<Value, String> {
    let total = num_of(input.at(0))?;
    let partial = num_of(input.at(1))?;
    Ok(Value::F64s(station_spots(total, partial)?))
}

/** the length of segment i of a run of points */
fn segment(pts: &[P], i: usize) -> f64 {
    js::hypot(&[pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y])
}

/** stationsAlong: each station's along, its point and whether it is on a whole 100 feet, four numbers a station. */
fn stations_call(input: &Value) -> Result<Value, String> {
    let points = pts_flat(input.at(0))?;
    let closed = num_of(input.at(1))? != 0.0;
    let partial = num_of(input.at(2))?;
    if points.is_empty() {
        return hand_off("a line needs a point");
    }
    let total = path_length(&points, closed);
    let spots = station_spots(total, partial)?;
    let pts = run_pts(&points, closed);
    let mut out: Vec<f64> = Vec::with_capacity(spots.len() * 4);
    let mut i = 1usize;
    let mut before = 0.0;
    for &along in &spots {
        let mut len = if i < pts.len() { segment(&pts, i) } else { 0.0 };
        while i + 1 < pts.len() && before + len < along {
            before += len;
            i += 1;
            len = segment(&pts, i);
        }
        let t = if len > 0.0 { js::min(1.0, js::max(0.0, (along - before) / len)) } else { 0.0 };
        let a = pts[i - 1];
        let b = pts[js::min(i as f64, (pts.len() - 1) as f64) as usize];
        let off = js::rem(along, STATION_MM);
        let full = off < SAME_MM || STATION_MM - off < SAME_MM;
        out.push(along);
        out.push(a.x + (b.x - a.x) * t);
        out.push(a.y + (b.y - a.y) * t);
        out.push(if full { 1.0 } else { 0.0 });
    }
    Ok(Value::F64s(out))
}

/** locate in stationShapes.ts: how far along the line the nearest point of it to `p` lies. */
fn locate(points: &[P], closed: bool, p: P) -> f64 {
    let pts = run_pts(points, closed);
    let mut best = f64::INFINITY;
    let mut along = 0.0;
    let mut before = 0.0;
    for i in 1..pts.len() {
        let a = pts[i - 1];
        let dx = pts[i].x - a.x;
        let dy = pts[i].y - a.y;
        let len2 = dx * dx + dy * dy;
        let t = if len2 > 0.0 { js::min(1.0, js::max(0.0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2)) } else { 0.0 };
        let d = js::hypot(&[a.x + dx * t - p.x, a.y + dy * t - p.y]);
        if d < best - 1e-9 {
            best = d;
            along = before + t * len2.sqrt();
        }
        before += len2.sqrt();
    }
    along
}

/** curvesOf: each circular curve of the shape, as seventeen numbers: from, to, centre (x and y each), r, sweep, fromAlong,
 *  toAlong, whether it has a PI (then its x and y, else 0 and 0), angle, tangent, length, chord. */
fn curves_call(input: &Value) -> Result<Value, String> {
    let n = input.at(0).nums().ok_or_else(|| to_typescript("the line is a list of numbers"))?;
    if !n.iter().all(|x| x.is_finite()) {
        return hand_off("a station number is not finite");
    }
    if n.len() < 2 {
        return hand_off("the line starts with its closed flag and its vertex count");
    }
    let closed = n[0] != 0.0;
    let count = n[1];
    if count < 0.0 || count.fract() != 0.0 {
        return hand_off("the vertex count is a whole number");
    }
    let verts_end = 2 + 4 * (count as usize);
    if n.len() < verts_end {
        return hand_off("the vertices come in fours");
    }
    if n[2..verts_end].chunks_exact(4).any(|c| !(c[2] >= 0.0 && c[2] <= THROUGH as f64 && c[2].fract() == 0.0)) {
        return hand_off("a vertex kind is not one of the five");
    }
    let verts: Vec<Vertex> = n[2..verts_end].chunks_exact(4).map(|c| Vertex { p: P { x: c[0], y: c[1] }, kind: c[2] as u8, radius: c[3] }).collect();
    let path = pts_flat(input.at(1))?;
    let mut out: Vec<f64> = Vec::new();
    for arc in circular_arcs(&verts, closed) {
        let angle = arc.sweep.abs();
        let start = js::atan2(arc.from.y - arc.centre.y, arc.from.x - arc.centre.x);
        let middle = start + arc.sweep / 2.0;
        let reach = arc.r / js::cos(angle / 2.0);
        let from_along = locate(&path, closed, arc.from);
        let to_along = locate(&path, closed, arc.to);
        let to_along = if to_along < from_along { path_length(&path, closed) } else { to_along };
        let pi = if angle < MAX_PI_ANGLE { Some(P { x: arc.centre.x + reach * js::cos(middle), y: arc.centre.y + reach * js::sin(middle) }) } else { None };
        let tangent = arc.r * js::tan(angle / 2.0);
        let length = arc.r * angle;
        let chord = 2.0 * arc.r * js::sin(angle / 2.0);
        out.extend_from_slice(&[arc.from.x, arc.from.y, arc.to.x, arc.to.y, arc.centre.x, arc.centre.y, arc.r, arc.sweep, from_along, to_along]);
        match pi {
            Some(p) => out.extend_from_slice(&[1.0, p.x, p.y]),
            None => out.extend_from_slice(&[0.0, 0.0, 0.0]),
        }
        out.extend_from_slice(&[angle, tangent, length, chord]);
    }
    Ok(Value::F64s(out))
}
