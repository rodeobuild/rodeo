//! joistShapes.ts's joistFraming, step for step (the same float operations in the same order as the TypeScript): op 1001
//! joistFraming(outline, openings, openingCounts, ab, spec). Each point list is one flat Float64Array of (x, y) pairs; the
//! openings are one flat list with the count of points each one has; ab is the joists' two points (ax, ay, bx, by); the
//! spec is the object the TypeScript takes. The members come back as two flat lists: per member nine numbers (its kind as
//! 0 joist, 1 perimeter, 2 header, its width, height, top and length, then its centre's two points), and its outline's
//! four points as eight numbers. A refusal (or "Nothing to frame.") comes back as the TypeScript's message string. Input the
//! TypeScript would read differently (a size that is not a number) is handed to the TypeScript.
//!
//! geom's signedArea, intersectLines and the Math.hypot length are copied from geom's Rust (the same functions in the
//! same order).

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};
use std::cmp::Ordering;

const EPS: f64 = 1e-6;
/** most joist lines one framing draws: the joist loop runs once per line, so a spacing that small is refused (both bodies) */
const MAX_JOIST_LINES: f64 = 5000.0;

#[derive(Clone, Copy, Debug, PartialEq)]
struct P {
    x: f64,
    y: f64,
}

fn at(x: f64, y: f64) -> P {
    P { x, y }
}

fn plus(p: P, d: P, k: f64) -> P {
    at(p.x + d.x * k, p.y + d.y * k)
}

fn mid(a: P, b: P) -> P {
    at((a.x + b.x) / 2.0, (a.y + b.y) / 2.0)
}

/// joistShapes' len: Math.hypot of b - a.
fn len(a: P, b: P) -> f64 {
    js::hypot(&[b.x - a.x, b.y - a.y])
}

fn dir_of(a: P, b: P) -> P {
    let l = len(a, b);
    at((b.x - a.x) / l, (b.y - a.y) / l)
}

fn left_of(d: P) -> P {
    at(-d.y, d.x)
}

/// A JavaScript comparator's sign: NaN counts as equal.
fn cmp_num(d: f64) -> Ordering {
    if d < 0.0 {
        Ordering::Less
    } else if d > 0.0 {
        Ordering::Greater
    } else {
        Ordering::Equal
    }
}

/// geom's signedAreaTs (the shoelace sum, halved).
fn signed_area(pts: &[P]) -> f64 {
    let n = pts.len();
    let mut sum = 0.0;
    let mut j = n.wrapping_sub(1);
    for i in 0..n {
        sum += pts[j].x * pts[i].y - pts[i].x * pts[j].y;
        j = i;
    }
    sum / 2.0
}

/// geom's intersectLines: the crossing of two lines, None when they are (nearly) parallel.
fn intersect_lines(p: P, pd: P, q: P, qd: P) -> Option<P> {
    let den = cross(pd, qd);
    let scale = js::hypot(&[pd.x, pd.y]) * js::hypot(&[qd.x, qd.y]);
    if !(den.abs() > 1e-12 * scale) {
        return None;
    }
    let s = cross(at(q.x - p.x, q.y - p.y), qd) / den;
    Some(at(p.x + pd.x * s, p.y + pd.y * s))
}

fn cross(a: P, b: P) -> f64 {
    a.x * b.y - a.y * b.x
}

/// The ring without repeats, the way round asked for.
fn wound(ring: &[P], ccw: bool) -> Vec<P> {
    let mut out: Vec<P> = Vec::with_capacity(ring.len());
    for &p in ring {
        if out.is_empty() || len(out[out.len() - 1], p) > EPS {
            out.push(p);
        }
    }
    while out.len() > 1 && len(out[0], out[out.len() - 1]) <= EPS {
        out.pop();
    }
    if (signed_area(&out) > 0.0) == ccw {
        out
    } else {
        out.reverse();
        out
    }
}

/// Each corner moved `d` to the left of the edges either side (insetRing).
fn inset_ring(ring: &[P], d: f64) -> Vec<P> {
    let n = ring.len();
    (0..n)
        .map(|i| {
            let p = ring[i];
            let prev = ring[(i + n - 1) % n];
            let next = ring[(i + 1) % n];
            let du = dir_of(prev, p);
            let dv = dir_of(p, next);
            let meet = intersect_lines(plus(prev, left_of(du), d), du, plus(p, left_of(dv), d), dv);
            meet.unwrap_or_else(|| plus(p, left_of(dv), d))
        })
        .collect()
}

#[derive(Clone, Copy, PartialEq)]
enum Kind {
    Joist = 0,
    Perimeter = 1,
    Header = 2,
}

#[derive(Clone, Copy)]
struct Size {
    width: f64,
    height: f64,
    top: f64,
}

#[derive(Clone, Copy)]
struct Member {
    kind: Kind,
    outline: [P; 4],
    centre: [P; 2],
    width: f64,
    height: f64,
    top: f64,
    length: f64,
}

/// Members `size.width` deep to the left of each edge of `ring`: mitred, or lapped with the edge `through` picks.
fn band_members(ring: &[P], kind: Kind, size: Size, lapped: bool, through: &dyn Fn(usize, usize) -> usize) -> Vec<Member> {
    let n = ring.len();
    let inner = inset_ring(ring, size.width);
    let dirs: Vec<P> = (0..n).map(|i| dir_of(ring[i], ring[(i + 1) % n])).collect();
    let outer_line = |i: usize| (ring[(i + n) % n], dirs[(i + n) % n]);
    let inner_line = |i: usize| (inner[(i + n) % n], dirs[(i + n) % n]);
    let meet = |a: (P, P), b: (P, P), fallback: P| intersect_lines(a.0, a.1, b.0, b.1).unwrap_or(fallback);
    // at a corner the member running through reaches the farther of the other's faces, and the other stops at the nearer of its
    let reach = |p: P, q: P, d: P, far: bool| -> P {
        if ((q.x - p.x) * d.x + (q.y - p.y) * d.y > 0.0) == far {
            q
        } else {
            p
        }
    };
    let mut out: Vec<Member> = Vec::new();
    for i in 0..n {
        let h = (i + n - 1) % n;
        let j = (i + 1) % n;
        let mut so = ring[i];
        let mut si = inner[i];
        let mut eo = ring[j];
        let mut ei = inner[j];
        if lapped {
            let back = at(-dirs[i].x, -dirs[i].y);
            let on = dirs[i];
            let first = through(h, i) == i;
            let last = through(i, j) == i;
            so = reach(ring[i], meet(outer_line(i), inner_line(h), so), back, first);
            si = reach(meet(inner_line(i), outer_line(h), si), inner[i], back, first);
            eo = reach(ring[j], meet(outer_line(i), inner_line(j), eo), on, last);
            ei = reach(meet(inner_line(i), outer_line(j), ei), inner[j], on, last);
        }
        let outline = [so, eo, ei, si];
        if signed_area(&outline).abs() <= EPS {
            continue;
        }
        out.push(Member {
            kind,
            outline,
            centre: [mid(so, si), mid(eo, ei)],
            width: size.width,
            height: size.height,
            top: size.top,
            length: js::max(len(so, eo), len(si, ei)),
        });
    }
    out
}

/// A stretch of a line inside an area, and the edges it crosses at its ends.
#[derive(Clone, Copy)]
struct Stretch {
    s0: f64,
    s1: f64,
    e0: (P, P),
    e1: (P, P),
}

/// Where the line o + s·u is inside the rings (the first round the outside, the rest round holes), as stretches of s.
fn spans(o: P, u: P, rings: &[Vec<P>]) -> Vec<Stretch> {
    let side = |p: P| u.x * (p.y - o.y) - u.y * (p.x - o.x) >= 0.0;
    let mut hits: Vec<(f64, (P, P))> = Vec::new();
    for ring in rings {
        let m = ring.len();
        for i in 0..m {
            let p = ring[i];
            let q = ring[(i + 1) % m];
            if side(p) == side(q) {
                continue;
            }
            let dx = q.x - p.x;
            let dy = q.y - p.y;
            let den = u.x * dy - u.y * dx;
            if den.abs() < 1e-12 {
                continue;
            }
            hits.push((((p.x - o.x) * dy - (p.y - o.y) * dx) / den, (p, q)));
        }
    }
    hits.sort_by(|x, y| cmp_num(x.0 - y.0));
    let mut out: Vec<Stretch> = Vec::new();
    let mut i = 0;
    while i + 1 < hits.len() {
        out.push(Stretch { s0: hits[i].0, s1: hits[i + 1].0, e0: hits[i].1, e1: hits[i + 1].1 });
        i += 2;
    }
    out
}

/// The stretches where two sets of spans overlap, as [s0, s1] pairs longer than EPS.
fn overlaps(a: &[Stretch], b: &[Stretch]) -> Vec<(f64, f64)> {
    let mut out: Vec<(f64, f64)> = Vec::new();
    for x in a {
        for y in b {
            let s0 = js::max(x.s0, y.s0);
            let s1 = js::min(x.s1, y.s1);
            if s1 - s0 > EPS {
                out.push((s0, s1));
            }
        }
    }
    out
}

/// Where the line o + s·u meets an edge's line.
fn cut_at(o: P, u: P, edge: (P, P)) -> Option<P> {
    intersect_lines(o, u, edge.0, dir_of(edge.0, edge.1))
}

/// Which of two edges meeting at a corner runs through it (joistShapes' picker, `across` against the joists' direction).
fn pick_edge(r: &[P], run_across: bool, u: Option<P>, i: usize, j: usize) -> usize {
    let n = r.len();
    let d = |k: usize| dir_of(r[k], r[(k + 1) % n]);
    let l = |k: usize| len(r[k], r[(k + 1) % n]);
    let across = |e: P| -> bool {
        match u {
            Some(u) => (e.x * u.y - e.y * u.x).abs() >= (e.x * u.x + e.y * u.y).abs(),
            None => false,
        }
    };
    let ai = across(d(i)) == run_across;
    let aj = across(d(j)) == run_across;
    if u.is_some() && ai != aj {
        return if ai { i } else { j };
    }
    if l(i) > l(j) + EPS {
        i
    } else {
        j
    }
}

#[derive(Clone, Copy, PartialEq)]
enum End {
    Inside,
    Centre,
    Outside,
}

struct Joists {
    size: Size,
    spacing: f64,
}

struct Spec {
    joists: Option<Joists>,
    perimeter: Option<Size>,
    end: End,
    lapped: bool,
}

/// joistFraming(outline, openings, a, b, spec): the members, or the TypeScript's message.
fn joist_framing(outline: &[P], openings: &[Vec<P>], a: P, b: P, spec: &Spec) -> Result<Vec<Member>, String> {
    let ring = wound(outline, true);
    if ring.len() < 3 || signed_area(&ring).abs() <= EPS {
        return Err("Select a closed shape to frame.".into());
    }
    if spec.joists.is_none() && spec.perimeter.is_none() {
        return Err("Choose Draw Joists, Draw Perimeter Framing Members or both.".into());
    }
    let holes: Vec<Vec<P>> = openings.iter().map(|h| wound(h, false)).filter(|h| h.len() >= 3).collect();
    let u: Option<P> = if len(a, b) > EPS { Some(dir_of(a, b)) } else { None };
    if spec.joists.is_some() && u.is_none() {
        return Err("Click two points apart for the joists' direction.".into());
    }
    let lapped = spec.lapped;
    let mut members: Vec<Member> = Vec::new();
    if let Some(per) = spec.perimeter {
        members.extend(band_members(&ring, Kind::Perimeter, per, lapped, &|i, j| pick_edge(&ring, true, u, i, j)));
    }
    if let Some(jo) = spec.joists.as_ref() {
        if !(jo.size.width > 0.0) || !(jo.size.height > 0.0) {
            return Err("Give the joists a Width and Height over 0.".into());
        }
        if !(jo.spacing > jo.size.width) {
            return Err("Set a Center-to-Center Spacing wider than a joist.".into());
        }
        for h in &holes {
            members.extend(band_members(h, Kind::Header, jo.size, lapped, &|i, j| pick_edge(h, false, u, i, j)));
        }
    }
    let (jo, u) = match (spec.joists.as_ref(), u) {
        (Some(jo), Some(u)) => (jo, u),
        _ => {
            return if members.is_empty() { Err("Nothing to frame.".into()) } else { Ok(members) };
        }
    };
    let pw = spec.perimeter.map(|p| p.width).unwrap_or(0.0);
    let truthy = |x: f64| x != 0.0 && !x.is_nan();
    let end_by = |w: f64| -> f64 {
        match spec.end {
            End::Inside => w,
            End::Centre => w / 2.0,
            End::Outside => 0.0,
        }
    };
    let mut fit: Vec<Vec<P>> = vec![if truthy(pw) { inset_ring(&ring, pw) } else { ring.clone() }];
    let mut end: Vec<Vec<P>> = vec![if truthy(pw) { inset_ring(&ring, end_by(pw)) } else { ring.clone() }];
    for h in &holes {
        fit.push(inset_ring(h, jo.size.width));
        end.push(inset_ring(h, end_by(jo.size.width)));
    }
    let n = left_of(u);
    let across0: Vec<f64> = ring.iter().map(|p| (p.x - a.x) * n.x + (p.y - a.y) * n.y).collect();
    let t0 = js::min_of(&across0);
    let t1 = js::max_of(&across0);
    let half = jo.size.width / 2.0;
    let tiny = js::min(half / 100.0, 0.01);
    if (t1 - t0) / jo.spacing > MAX_JOIST_LINES {
        return Err(format!("The joists' spacing gives more than {MAX_JOIST_LINES} joist lines: set a wider spacing."));
    }
    let mut k = (t0 / jo.spacing).ceil();
    while k * jo.spacing <= t1 {
        let t = k * jo.spacing;
        let line = plus(a, n, t);
        let room = overlaps(&spans(plus(line, n, -half + tiny), u, &fit), &spans(plus(line, n, half - tiny), u, &fit));
        if !room.is_empty() {
            let runs = spans(line, u, &end);
            let right = plus(line, n, -half);
            let left = plus(line, n, half);
            let mut used = vec![false; runs.len()];
            for (r0, r1) in room {
                let m = (r0 + r1) / 2.0;
                let idx = match runs.iter().position(|r| r.s0 <= m && m <= r.s1) {
                    Some(idx) => idx,
                    None => continue,
                };
                if used[idx] {
                    continue;
                }
                used[idx] = true;
                let run = runs[idx];
                // each end cut along the edge its middle reaches
                let corners = [cut_at(right, u, run.e0), cut_at(right, u, run.e1), cut_at(left, u, run.e1), cut_at(left, u, run.e0)];
                if corners.iter().any(|c| c.is_none()) {
                    continue;
                }
                let outline: [P; 4] = [corners[0].unwrap(), corners[1].unwrap(), corners[2].unwrap(), corners[3].unwrap()];
                let length = js::max(len(outline[0], outline[1]), len(outline[3], outline[2]));
                members.push(Member {
                    kind: Kind::Joist,
                    outline,
                    centre: [plus(line, u, run.s0), plus(line, u, run.s1)],
                    width: jo.size.width,
                    height: jo.size.height,
                    top: jo.size.top,
                    length,
                });
            }
        }
        k += 1.0;
    }
    if members.is_empty() {
        Err("The joists don't fit: make the spacing smaller or the floor bigger.".into())
    } else {
        Ok(members)
    }
}

// ---- the wire

/** A number field; anything else is handed to the TypeScript. */
fn num(v: &Value) -> Result<f64, String> {
    match v {
        Value::Num(n) => Ok(*n),
        _ => Err(to_typescript("a joist size is not a number")),
    }
}

/** Present: not undefined and not null (the TypeScript's `!spec.joists` reads both as absent). */
fn present(v: &Value) -> bool {
    !matches!(v, Value::Undefined | Value::Null)
}

fn points(flat: &[f64]) -> Result<Vec<P>, String> {
    if flat.len() % 2 != 0 {
        return Err(to_typescript("the points come in pairs"));
    }
    Ok(flat.chunks_exact(2).map(|c| at(c[0], c[1])).collect())
}

fn read_size(v: &Value) -> Result<Size, String> {
    Ok(Size { width: num(v.get("width"))?, height: num(v.get("height"))?, top: num(v.get("top"))? })
}

fn read_spec(v: &Value) -> Result<Spec, String> {
    let joists = if present(v.get("joists")) {
        let j = v.get("joists");
        Some(Joists { size: read_size(j)?, spacing: num(j.get("spacing"))? })
    } else {
        None
    };
    let perimeter = if present(v.get("perimeter")) { Some(read_size(v.get("perimeter"))?) } else { None };
    // any other end than "inside" or "centre" stands at the outside, as the TypeScript's endBy does
    let end = match v.get("end").as_str() {
        Some("inside") => End::Inside,
        Some("centre") => End::Centre,
        _ => End::Outside,
    };
    let lapped = v.get("corner").as_str() == Some("lapped");
    Ok(Spec { joists, perimeter, end, lapped })
}

/** Members in the flat form: nine numbers each (kind, width, height, top, length, the centre's two points), then the outline's eight. */
fn members_value(members: &[Member]) -> Value {
    let mut rows: Vec<f64> = Vec::with_capacity(members.len() * 9);
    let mut pts: Vec<f64> = Vec::with_capacity(members.len() * 8);
    for m in members {
        rows.push(m.kind as u8 as f64);
        rows.push(m.width);
        rows.push(m.height);
        rows.push(m.top);
        rows.push(m.length);
        for c in m.centre {
            rows.push(c.x);
            rows.push(c.y);
        }
        for p in m.outline {
            pts.push(p.x);
            pts.push(p.y);
        }
    }
    Value::from(Obj::new().set("rows", Value::Nums(rows)).set("pts", Value::Nums(pts)))
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // joistFraming(outline, openings, openingCounts, ab, spec)
        1 => {
            let outline = points(&input.at(0).nums().ok_or_else(|| to_typescript("the outline is a list of numbers"))?)?;
            let flat_openings = points(&input.at(1).nums().ok_or_else(|| to_typescript("the openings are a list of numbers"))?)?;
            let counts = input.at(2).nums().ok_or_else(|| to_typescript("the opening counts are a list of numbers"))?;
            let mut openings: Vec<Vec<P>> = Vec::with_capacity(counts.len());
            let mut at_pt = 0usize;
            for c in &counts {
                let n = *c as usize;
                if *c < 0.0 || n as f64 != *c || at_pt + n > flat_openings.len() {
                    return Err(to_typescript("the opening counts do not match the openings"));
                }
                openings.push(flat_openings[at_pt..at_pt + n].to_vec());
                at_pt += n;
            }
            if at_pt != flat_openings.len() {
                return Err(to_typescript("the opening counts do not match the openings"));
            }
            let ab = input.at(3).nums().ok_or_else(|| to_typescript("ab is a list of numbers"))?;
            if ab.len() != 4 {
                return Err(to_typescript("ab is two points"));
            }
            let spec = read_spec(input.at(4))?;
            match joist_framing(&outline, &openings, at(ab[0], ab[1]), at(ab[2], ab[3]), &spec) {
                Err(message) => Ok(Value::Str(message)),
                Ok(members) => Ok(members_value(&members)),
            }
        }
        _ => Err(format!("no operation {own}")),
    }
}
