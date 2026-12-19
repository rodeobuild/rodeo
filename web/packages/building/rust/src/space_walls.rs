//! spaceWalls.ts's sums, step for step (the same float operations in the same order as the TypeScript's bodies): op 1
//! spaceWalls (the walls between spaces and round the outside, in loops), 2 controlOffset (how far an exterior wall's
//! control line lies out from its edge) and 3 meetLine (a wall's end carried on along its line to another's control
//! line, for a tee).
//!
//! The inputs are numbers only: the outlines as one Float64Array of x, y pairs ring after ring with their point counts
//! in a number list, the faces as two numbers, the alignment as its name, and the combine flag as a boolean. Points are
//! fed to the TypeScript (to_typescript) when a value is not finite, as wall_framer.rs does.

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};
use std::cmp::Ordering;

/// points this close are the same point, and edges this close the same edge
const TOL: f64 = 1.0;

#[derive(Clone, Copy, Debug)]
struct P {
    x: f64,
    y: f64,
}

#[derive(Clone, Copy, Debug)]
struct Line {
    a: P,
    b: P,
}

/// spaceWalls' Piece: an edge cut where other outlines' edges start and stop along it.
#[derive(Clone, Copy)]
struct Piece {
    line: Line,
    /// the outline it's from
    owner: usize,
    /// for a shared piece, the lowest outline on its other side
    other: Option<usize>,
}

/// spaceWalls' `near`: the same point.
fn near(a: P, b: P) -> bool {
    js::hypot2(a.x - b.x, a.y - b.y) <= TOL
}

/// spaceWalls' `len`: the line's length.
fn len(s: Line) -> f64 {
    js::hypot2(s.b.x - s.a.x, s.b.y - s.a.y)
}

fn unit(s: Line) -> P {
    let l = len(s);
    P { x: (s.b.x - s.a.x) / l, y: (s.b.y - s.a.y) / l }
}

fn along(s: Line, t: f64) -> P {
    let u = unit(s);
    P { x: s.a.x + u.x * t, y: s.a.y + u.y * t }
}

/// onLine: `q`'s way along the line, or None when it's off the line.
fn on_line(s: Line, q: P) -> Option<f64> {
    let u = unit(s);
    let dx = q.x - s.a.x;
    let dy = q.y - s.a.y;
    if (dx * u.y - dy * u.x).abs() <= TOL {
        Some(dx * u.x + dy * u.y)
    } else {
        None
    }
}

/// controlOffset: the control line's way out from the edge, for how the wall's aligned to it.
fn control_offset(faces: [f64; 2], align: &str) -> f64 {
    match align {
        "outer" => faces[0],
        "inner" => faces[1],
        "centre" => (faces[0] + faces[1]) / 2.0,
        _ => 0.0,
    }
}

/// shifted: the line moved `d` to its outside (right of a counter-clockwise edge).
fn shifted(s: Line, d: f64) -> Line {
    let u = unit(s);
    let n = P { x: u.y, y: -u.x };
    Line {
        a: P { x: s.a.x + n.x * d, y: s.a.y + n.y * d },
        b: P { x: s.b.x + n.x * d, y: s.b.y + n.y * d },
    }
}

/// crossing: where two lines cross; None when they run together.
fn crossing(p: Line, q: Line) -> Option<P> {
    let u = unit(p);
    let v = unit(q);
    let den = u.x * v.y - u.y * v.x;
    if den.abs() < 1e-6 {
        return None;
    }
    let t = ((q.a.x - p.a.x) * v.y - (q.a.y - p.a.y) * v.x) / den;
    Some(P { x: p.a.x + u.x * t, y: p.a.y + u.y * t })
}

/// signedArea: the shoelace sum over a ring, halved (geom's signedAreaTs).
fn signed_area(pts: &[P]) -> f64 {
    let mut sum = 0.0;
    let n = pts.len();
    let mut j = n.wrapping_sub(1);
    for i in 0..n {
        sum += pts[j].x * pts[i].y - pts[i].x * pts[j].y;
        j = i;
    }
    sum / 2.0
}

/// piecesOf: an edge cut where other outlines' opposite edges start and stop along it.
fn pieces_of(edge: Line, owner: usize, outlines: &[Vec<P>]) -> Vec<Piece> {
    // (from, to, by) for each stretch another outline's edge covers, in the order the TypeScript finds them
    let mut covers: Vec<(f64, f64, usize)> = Vec::new();
    let length = len(edge);
    let u = unit(edge);
    for (by, outline) in outlines.iter().enumerate() {
        if by == owner {
            continue;
        }
        let n = outline.len();
        for i in 0..n {
            let c = outline[i];
            let d = outline[(i + 1) % n];
            let (Some(tc), Some(td)) = (on_line(edge, c), on_line(edge, d)) else {
                continue;
            };
            // the other space's edge runs the other way, with that space on the far side
            if (d.x - c.x) * u.x + (d.y - c.y) * u.y >= 0.0 {
                continue;
            }
            let from = js::max(0.0, js::min(tc, td));
            let to = js::min(length, js::max(tc, td));
            if to - from > TOL {
                covers.push((from, to, by));
            }
        }
    }
    // [0, length, ...every cover's from and to], as a Set in that order, then sorted ascending
    let mut cuts: Vec<f64> = Vec::new();
    for v in [0.0, length].into_iter().chain(covers.iter().flat_map(|c| [c.0, c.1])) {
        if !cuts.iter().any(|&x| x == v) {
            cuts.push(v);
        }
    }
    cuts.sort_by(|a, b| a.partial_cmp(b).unwrap_or(Ordering::Equal));
    let mut out = Vec::new();
    for w in cuts.windows(2) {
        let (from, to) = (w[0], w[1]);
        if to - from <= TOL {
            continue;
        }
        let mid = (from + to) / 2.0;
        let over: Vec<f64> = covers.iter().filter(|c| c.0 <= mid && mid <= c.1).map(|c| c.2 as f64).collect();
        let other = if over.is_empty() { None } else { Some(js::min_of(&over) as usize) };
        out.push(Piece { line: Line { a: along(edge, from), b: along(edge, to) }, owner, other });
    }
    out
}

/// combined: interior walls running straight on from each other as one.
fn combined(lines: &[Line]) -> Vec<Line> {
    let mut out: Vec<Line> = lines.to_vec();
    let mut i = 0;
    while i < out.len() {
        let mut j = out.len() as isize - 1;
        while j > i as isize {
            let p = out[i];
            let q = out[j as usize];
            if let (Some(ta), Some(tb)) = (on_line(p, q.a), on_line(p, q.b)) {
                let from = js::min(ta, tb);
                let to = js::max(ta, tb);
                let length = len(p);
                if !(from > length + TOL || to < -TOL) {
                    out[i] = Line { a: along(p, js::min(0.0, from)), b: along(p, js::max(length, to)) };
                    out.remove(j as usize);
                    // the TypeScript sets j to the new length, then steps it down
                    j = out.len() as isize;
                }
            }
            j -= 1;
        }
        i += 1;
    }
    out
}

/// The output's JavaScript shape: a point as { x, y }, a line as { a, b }.
fn pt_value(p: P) -> Value {
    Value::from(Obj::new().set("x", p.x).set("y", p.y))
}

fn line_value(l: Line) -> Value {
    Value::from(Obj::new().set("a", pt_value(l.a)).set("b", pt_value(l.b)))
}

/// spaceWalls: the walls for these outlines, exterior ones placed for `align`, interior ones centred on their edges.
fn space_walls(rings_flat: &[f64], counts: &[f64], exterior: [f64; 2], interior: [f64; 2], align: &str, combine: bool) -> Value {
    let mut rings: Vec<Vec<P>> = Vec::with_capacity(counts.len());
    let mut at = 0;
    for &c in counts {
        let c = c as usize;
        let ring: Vec<P> = (0..c).map(|k| P { x: rings_flat[at + 2 * k], y: rings_flat[at + 2 * k + 1] }).collect();
        at += 2 * c;
        rings.push(ring);
    }
    // the outlines, counter-clockwise
    let rings: Vec<Vec<P>> = rings
        .into_iter()
        .map(|o| if signed_area(&o) > 0.0 { o } else { o.into_iter().rev().collect() })
        .collect();
    let mut pieces: Vec<Piece> = Vec::new();
    for (owner, ring) in rings.iter().enumerate() {
        let n = ring.len();
        for i in 0..n {
            let edge = Line { a: ring[i], b: ring[(i + 1) % n] };
            if len(edge) > TOL {
                pieces.extend(pieces_of(edge, owner, &rings));
            }
        }
    }
    let shared: Vec<Line> = pieces.iter().filter(|p| p.other.is_some_and(|o| p.owner < o)).map(|p| p.line).collect();
    let free: Vec<usize> = (0..pieces.len()).filter(|&k| pieces[k].other.is_none()).collect();
    // follow the outside round, across spaces, into loops
    let mut used = vec![false; pieces.len()];
    let mut loops: Vec<(Vec<Line>, bool)> = Vec::new();
    for &start in &free {
        if used[start] {
            continue;
        }
        let mut lines: Vec<Line> = Vec::new();
        let mut at = Some(start);
        let mut closed = false;
        while let Some(cur) = at {
            if used[cur] {
                break;
            }
            used[cur] = true;
            let pl = pieces[cur].line;
            // straight on is the same wall
            let straight = lines.last().copied().filter(|last| on_line(*last, pl.b).is_some());
            match straight {
                Some(last) => {
                    let n = lines.len();
                    lines[n - 1] = Line { a: last.a, b: pl.b };
                }
                None => lines.push(Line { a: pl.a, b: pl.b }),
            }
            let end = pl.b;
            let next = free.iter().copied().find(|&q| near(pieces[q].line.a, end) && !used[q]);
            if next.is_none() {
                closed = near(end, pieces[start].line.a);
            }
            at = next;
        }
        if closed && lines.len() > 1 {
            let last = lines[lines.len() - 1];
            if on_line(lines[0], last.a).is_some() {
                lines[0] = Line { a: last.a, b: lines[0].b };
                lines.pop();
            }
        }
        loops.push((lines, closed));
    }
    let offset = control_offset(exterior, align);
    let placed: Vec<Value> = loops
        .iter()
        .map(|(lines, closed)| {
            let out: Vec<Line> = lines.iter().map(|l| shifted(*l, offset)).collect();
            let n = out.len();
            let walls: Vec<Value> = (0..n)
                .map(|i| {
                    let w = out[i];
                    let before = if i > 0 || *closed { Some(out[(i + n - 1) % n]) } else { None };
                    let after = if i < n - 1 || *closed { Some(out[(i + 1) % n]) } else { None };
                    let a = before.and_then(|b| crossing(b, w)).unwrap_or(w.a);
                    let b = after.and_then(|af| crossing(w, af)).unwrap_or(w.b);
                    line_value(Line { a, b })
                })
                .collect();
            Value::from(Obj::new().set("walls", Value::Arr(walls)).set("closed", *closed))
        })
        .collect();
    let offset_inner = control_offset(interior, "centre");
    let mut inner: Vec<Line> = (if combine { combined(&shared) } else { shared.clone() })
        .iter()
        .map(|l| shifted(*l, offset_inner))
        .collect();
    // a stable sort, longest first, as the TypeScript's sort is
    inner.sort_by(|p, q| {
        let d = len(*q) - len(*p);
        if d < 0.0 {
            Ordering::Less
        } else if d > 0.0 {
            Ordering::Greater
        } else {
            Ordering::Equal
        }
    });
    Value::from(
        Obj::new()
            .set("exterior", Value::Arr(placed))
            .set("interior", Value::Arr(inner.into_iter().map(line_value).collect())),
    )
}

/// meetLine: a wall's end carried on along its line to `other`'s control line, for a tee; None when they don't meet.
fn meet_line(wall: Line, end_is_a: bool, other: Line, reach: f64) -> Option<P> {
    let p = crossing(wall, other)?;
    let was = if end_is_a { wall.a } else { wall.b };
    if js::hypot2(p.x - was.x, p.y - was.y) > reach {
        return None;
    }
    let t = on_line(other, p)?;
    if t >= -TOL && t <= len(other) + TOL {
        Some(p)
    } else {
        None
    }
}

fn num(v: &Value) -> Result<f64, String> {
    v.as_f64().ok_or_else(|| "a number is expected".to_string())
}

fn finite(xs: &[f64]) -> Result<(), String> {
    if xs.iter().all(|x| x.is_finite()) {
        Ok(())
    } else {
        Err(to_typescript("a wall's number is not finite"))
    }
}

fn pair(v: &Value) -> Result<[f64; 2], String> {
    let n = v.nums().ok_or("a face pair is two numbers")?;
    if n.len() != 2 {
        return Err("a face pair is two numbers".into());
    }
    finite(&n)?;
    Ok([n[0], n[1]])
}

/// Four numbers as a segment (a.x, a.y, b.x, b.y).
fn seg(v: &Value) -> Result<Line, String> {
    let n = v.nums().ok_or("a segment is four numbers")?;
    if n.len() != 4 {
        return Err("a segment is four numbers".into());
    }
    finite(&n)?;
    Ok(Line { a: P { x: n[0], y: n[1] }, b: P { x: n[2], y: n[3] } })
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // spaceWalls(flatRings, counts, exterior, interior, align, combine)
        1 => {
            let rings = input.at(0).nums().ok_or("the outlines are a list of numbers")?;
            if rings.len() % 2 != 0 {
                return Err("the outlines are x, y pairs".into());
            }
            finite(&rings)?;
            let counts = input.at(1).nums().ok_or("the counts are a list of numbers")?;
            finite(&counts)?;
            let total: usize = counts.iter().map(|&c| c as usize).sum();
            if total * 2 != rings.len() || counts.iter().any(|&c| c < 0.0 || c.fract() != 0.0) {
                return Err(to_typescript("the outlines' counts do not match their points"));
            }
            let exterior = pair(input.at(2))?;
            let interior = pair(input.at(3))?;
            let align = input.at(4).as_str().ok_or("the alignment is a name")?;
            let combine = input.at(5).as_bool().ok_or("the combine flag is a boolean")?;
            Ok(space_walls(&rings, &counts, exterior, interior, align, combine))
        }
        // controlOffset(faces0, faces1, align)
        2 => {
            let faces = [num(input.at(0))?, num(input.at(1))?];
            finite(&faces)?;
            let align = input.at(2).as_str().ok_or("the alignment is a name")?;
            Ok(Value::Num(control_offset(faces, align)))
        }
        // meetLine(wall, end, other, reach)
        3 => {
            let wall = seg(input.at(0))?;
            let end_is_a = match input.at(1).as_str().ok_or("the end is a or b")? {
                "a" => true,
                "b" => false,
                _ => return Err("the end is a or b".into()),
            };
            let other = seg(input.at(2))?;
            let reach = num(input.at(3))?;
            finite(&[reach])?;
            Ok(match meet_line(wall, end_is_a, other, reach) {
                Some(p) => pt_value(p),
                None => Value::Null,
            })
        }
        _ => Err(format!("no operation {own}")),
    }
}
