//! roofFramerShapes.ts's sums, step for step (the same float operations in the same order as the TypeScript's bodies):
//! op 201 roofFaces (a roof's slopes from its triangles, each with its plane, its underside, its downhill and along, and
//! the edges none of its other triangles share), 202 rafterPlaces (where members go between two ends), 203 roofLines
//! (where two slopes meet: ridges, hips and valleys, as the indices of the two faces they meet).
//! frameRoof's members are built with geom's sweep and stay in TypeScript, between these steps, as do clip, reach,
//! shortOf and roofTakeOff.
//!
//! Triangles come as a Float64Array of nine numbers each; a face as its object (plane {n, d}, tris, bottom, down, along,
//! edges, each edge {a, b, inside}). A value that is not finite, or a key past 1e15, is handed back to the TypeScript.

use std::cmp::Ordering;
use std::collections::HashMap;

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

type P3 = [f64; 3];

#[derive(Clone, Copy, Debug, PartialEq)]
struct Pt {
    x: f64,
    y: f64,
}

#[derive(Clone, Copy)]
struct Plane {
    n: P3,
    d: f64,
}

#[derive(Clone, Copy)]
struct Edge {
    a: P3,
    b: P3,
    inside: P3,
}

#[derive(Clone)]
struct Face {
    plane: Plane,
    tris: Vec<[P3; 3]>,
    bottom: Option<Plane>,
    down: Pt,
    along: Pt,
    edges: Vec<Edge>,
}

struct LineOut {
    kind: &'static str,
    a: P3,
    b: P3,
    i: usize,
    j: usize,
}

const EPS: f64 = 1e-9;
/// the up direction of a level member (geom's Z in roofFramerShapes.ts)
const Z3: P3 = [0.0, 0.0, 1.0];
/// how far a point may be off a plane or line and still be on it, mm
const ON: f64 = 1.0;
/// faces less steep than this (about 3 degrees) are flat, and steeper than about 85 degrees are walls
const MIN_SLOPE_NZ: f64 = 0.0872;
const MAX_SLOPE_NZ: f64 = 0.9986;
const SAME_NORMAL: f64 = 0.99995;
/// the most members a rafter run may list, so a degenerate spacing is handed to the TypeScript
const MAX_PLACES: f64 = 1e6;

fn sub(a: P3, b: P3) -> P3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

fn add(a: P3, b: P3) -> P3 {
    [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}

fn scale(a: P3, k: f64) -> P3 {
    [a[0] * k, a[1] * k, a[2] * k]
}

fn dot(a: P3, b: P3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

fn cross(a: P3, b: P3) -> P3 {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

fn norm(a: P3) -> f64 {
    js::hypot3(a[0], a[1], a[2])
}

/// unit: scale(a, 1 / (norm(a) || 1)), so a zero or NaN length is left as it is
fn unit(a: P3) -> P3 {
    let n = norm(a);
    let k = if n == 0.0 || n.is_nan() { 1.0 } else { n };
    scale(a, 1.0 / k)
}

fn plan(p: P3) -> Pt {
    Pt { x: p[0], y: p[1] }
}

fn dot2(a: Pt, b: Pt) -> f64 {
    a.x * b.x + a.y * b.y
}

fn cross2(a: Pt, b: Pt) -> f64 {
    a.x * b.y - a.y * b.x
}

/// roofFramerShapes' at2: the plan point o + v·t.
fn at2(o: Pt, v: Pt, t: f64) -> Pt {
    Pt { x: o.x + v.x * t, y: o.y + v.y * t }
}

fn cmp_diff(diff: f64) -> Ordering {
    if diff < 0.0 {
        Ordering::Less
    } else if diff > 0.0 {
        Ordering::Greater
    } else {
        Ordering::Equal
    }
}

/// Math.round(x * 10) as keyOf writes it: "0" for zero (Math.round gives -0 for small negatives).
fn key_num(x: f64) -> Result<String, String> {
    let r = js::round(x * 10.0);
    if !r.is_finite() || r.abs() >= 1e15 {
        return Err(to_typescript("a roof point is too far out for its key"));
    }
    if r == 0.0 {
        return Ok("0".into());
    }
    Ok(format!("{}", r as i64))
}

fn key_of(p: P3) -> Result<String, String> {
    Ok(format!("{},{},{}", key_num(p[0])?, key_num(p[1])?, key_num(p[2])?))
}

/// the two keys of an edge, sorted and joined by a space
fn edge_key(a: P3, b: P3) -> Result<String, String> {
    let (ka, kb) = (key_of(a)?, key_of(b)?);
    let (lo, hi) = if ka <= kb { (ka, kb) } else { (kb, ka) };
    Ok(format!("{} {}", lo, hi))
}

fn inside_triangle(p: Pt, tri: &[P3; 3]) -> bool {
    let a = plan(tri[0]);
    let b = plan(tri[1]);
    let c = plan(tri[2]);
    let s1 = cross2(Pt { x: b.x - a.x, y: b.y - a.y }, Pt { x: p.x - a.x, y: p.y - a.y });
    let s2 = cross2(Pt { x: c.x - b.x, y: c.y - b.y }, Pt { x: p.x - b.x, y: p.y - b.y });
    let s3 = cross2(Pt { x: a.x - c.x, y: a.y - c.y }, Pt { x: p.x - c.x, y: p.y - c.y });
    (s1 >= -EPS && s2 >= -EPS && s3 >= -EPS) || (s1 <= EPS && s2 <= EPS && s3 <= EPS)
}

/// roofFaces: the slopes looking up, grouped by plane, each with the nearest underside under it.
fn roof_faces(f: &[f64]) -> Result<Vec<Face>, String> {
    let mut tops: Vec<Face> = Vec::new();
    let mut unders: Vec<(Plane, Vec<Pt>)> = Vec::new();
    let mut i = 0;
    while i + 8 < f.len() {
        let a: P3 = [f[i], f[i + 1], f[i + 2]];
        let b: P3 = [f[i + 3], f[i + 4], f[i + 5]];
        let c: P3 = [f[i + 6], f[i + 7], f[i + 8]];
        i += 9;
        let raw = cross(sub(b, a), sub(c, a));
        if norm(raw) < 1e-3 {
            continue;
        }
        let n = unit(raw);
        let d = dot(n, a);
        if n[2] > MIN_SLOPE_NZ && n[2] < MAX_SLOPE_NZ {
            let found = tops.iter().position(|t| dot(t.plane.n, n) > SAME_NORMAL && (t.plane.d - d).abs() < ON);
            let k = match found {
                Some(k) => k,
                None => {
                    let down = unit([n[0], n[1], 0.0]);
                    tops.push(Face {
                        plane: Plane { n, d },
                        tris: Vec::new(),
                        bottom: None,
                        down: Pt { x: down[0], y: down[1] },
                        along: Pt { x: down[1], y: -down[0] },
                        edges: Vec::new(),
                    });
                    tops.len() - 1
                }
            };
            tops[k].tris.push([a, b, c]);
        } else if n[2] < -MIN_SLOPE_NZ {
            let centre = plan(scale(add(add(a, b), c), 1.0 / 3.0));
            match unders.iter().position(|u| dot(u.0.n, n) > SAME_NORMAL && (u.0.d - d).abs() < ON) {
                Some(k) => unders[k].1.push(centre),
                None => unders.push((Plane { n, d }, vec![centre])),
            }
        }
    }
    for t in tops.iter_mut() {
        // the nearest plane looking the other way under it, with something of it under this face
        let mut best: Option<(Plane, f64)> = None;
        for (u, centres) in &unders {
            if dot(u.n, t.plane.n) > -SAME_NORMAL {
                continue;
            }
            let sum = t.plane.d + u.d;
            if sum <= ON / 10.0 || matches!(best, Some((_, bt)) if sum >= bt) {
                continue;
            }
            if centres.iter().any(|c| t.tris.iter().any(|tri| inside_triangle(*c, tri))) {
                best = Some((*u, sum));
            }
        }
        t.bottom = best.map(|(p, _)| p);
        let mut count: HashMap<String, usize> = HashMap::new();
        let mut sides: Vec<(Edge, String)> = Vec::new();
        for tri in &t.tris {
            let inside = scale(add(add(tri[0], tri[1]), tri[2]), 1.0 / 3.0);
            for k in 0..3 {
                let e = Edge { a: tri[k], b: tri[(k + 1) % 3], inside };
                let key = edge_key(e.a, e.b)?;
                *count.entry(key.clone()).or_insert(0) += 1;
                sides.push((e, key));
            }
        }
        t.edges = sides.into_iter().filter(|(_, key)| count[key] == 1).map(|(e, _)| e).collect();
    }
    Ok(tops)
}

/// rafterPlaces: where members `width` wide go between `lo` and `hi`, as the TypeScript's rule has it.
fn rafter_places(lo: f64, hi: f64, width: f64, min: f64, max: f64) -> Result<Vec<f64>, String> {
    let first = lo + width / 2.0;
    let span = hi - lo - width;
    if span <= 0.0 {
        return Ok(vec![(lo + hi) / 2.0]);
    }
    let gaps = js::max(1.0, (span / max - 1e-9).ceil());
    if !gaps.is_finite() || gaps + 1.0 > MAX_PLACES {
        return Err(to_typescript("the rafter spacing gives too many places"));
    }
    let even = span / gaps;
    if even >= min - 1e-6 {
        return Ok((0..=(gaps as usize)).map(|i| first + (i as f64) * even).collect());
    }
    let mut out: Vec<f64> = Vec::new();
    let end = first + span - min * 0.01;
    let mut s = first;
    while s <= end {
        out.push(s);
        if out.len() as f64 > MAX_PLACES {
            return Err(to_typescript("the rafter spacing gives too many places"));
        }
        s += min;
    }
    out.push(first + span);
    Ok(out)
}

/// roofLines: where two slopes meet, a ridge (level), a hip (sloping, falling away) or a valley (rising away).
fn roof_lines(faces: &[Face]) -> Vec<LineOut> {
    let mut lines: Vec<LineOut> = Vec::new();
    for i in 0..faces.len() {
        for j in (i + 1)..faces.len() {
            let (fa, fb) = (&faces[i], &faces[j]);
            let dir = cross(fa.plane.n, fb.plane.n);
            if norm(dir) < 1e-6 {
                continue;
            }
            let u = unit(dir);
            let on_both = |f: &Face, other: &Face| -> Vec<Edge> {
                f.edges
                    .iter()
                    .filter(|e| (dot(other.plane.n, e.a) - other.plane.d).abs() < ON && (dot(other.plane.n, e.b) - other.plane.d).abs() < ON)
                    .copied()
                    .collect()
            };
            let ea = on_both(fa, fb);
            let eb = on_both(fb, fa);
            if ea.is_empty() || eb.is_empty() {
                continue;
            }
            let spans = |es: &[Edge]| -> Vec<(f64, f64)> {
                let mut list: Vec<(f64, f64)> = es.iter().map(|e| (dot(u, e.a), dot(u, e.b))).map(|(s, t)| (js::min(s, t), js::max(s, t))).collect();
                list.sort_by(|p, q| cmp_diff(p.0 - q.0));
                let mut out: Vec<(f64, f64)> = Vec::new();
                for (s, t) in list {
                    match out.last_mut() {
                        Some(last) if s <= last.1 + ON => last.1 = js::max(last.1, t),
                        _ => out.push((s, t)),
                    }
                }
                out
            };
            let ref_p = ea[0].a;
            let s0 = dot(u, ref_p);
            let point = |s: f64| add(ref_p, scale(u, s - s0));
            for (a0, a1) in spans(&ea) {
                for (b0, b1) in spans(&eb) {
                    let s = js::max(a0, b0);
                    let t = js::min(a1, b1);
                    if t - s < ON * 10.0 {
                        continue;
                    }
                    let a = point(s);
                    let b = point(t);
                    let mid = scale(add(a, b), 0.5);
                    let l = Pt { x: u[0], y: u[1] };
                    let ll = js::hypot2(l.x, l.y);
                    let ll = if ll == 0.0 || ll.is_nan() { 1.0 } else { ll };
                    let m = (s + t) / 2.0;
                    // which way each slope goes from the line: down for both is a ridge or hip, up for both a valley
                    let falls_a = falls_down(fa, &ea, u, m, mid, l, ll);
                    let falls_b = falls_down(fb, &eb, u, m, mid, l, ll);
                    if falls_a != falls_b {
                        continue;
                    }
                    let level = (b[2] - a[2]).abs() < ON;
                    let kind = if !falls_a {
                        "valley"
                    } else if level {
                        "ridge"
                    } else {
                        "hip"
                    };
                    let (lo, hi) = if a[2] <= b[2] { (a, b) } else { (b, a) };
                    lines.push(LineOut { kind, a: lo, b: hi, i, j });
                }
            }
        }
    }
    lines
}

/// Whether a slope goes down from a line at `m` along it: the edge over `m` says where the slope lies, and its
/// downhill is taken from the line.
#[allow(clippy::too_many_arguments)]
fn falls_down(f: &Face, es: &[Edge], u: P3, m: f64, mid: P3, l: Pt, ll: f64) -> bool {
    let over = |x: &Edge| js::min(dot(u, x.a), dot(u, x.b)) - ON <= m && m <= js::max(dot(u, x.a), dot(u, x.b)) + ON;
    let e = es.iter().find(|x| over(*x)).unwrap_or(&es[0]);
    let w = Pt { x: e.inside[0] - mid[0], y: e.inside[1] - mid[1] };
    let k = dot2(w, l) / (ll * ll);
    let into = Pt { x: w.x - k * l.x, y: w.y - k * l.y };
    dot2(into, f.down) > 0.0
}

fn num(v: &Value) -> Result<f64, String> {
    let x = v.as_f64().ok_or_else(|| "a number is expected".to_string())?;
    if !x.is_finite() {
        return Err(to_typescript("a roof number is not finite"));
    }
    Ok(x)
}

/// A list of numbers, from a Float64Array or a JavaScript array of numbers.
fn num_list(v: &Value) -> Result<Vec<f64>, String> {
    let f = match v.nums() {
        Some(f) => f,
        None => v
            .as_arr()
            .ok_or("a list of numbers is expected")?
            .iter()
            .map(|x| x.as_f64().ok_or_else(|| "a number is expected".to_string()))
            .collect::<Result<Vec<f64>, String>>()?,
    };
    if !f.iter().all(|x| x.is_finite()) {
        return Err(to_typescript("a roof number is not finite"));
    }
    Ok(f)
}

fn p3_of(v: &Value) -> Result<P3, String> {
    let f = num_list(v)?;
    if f.len() != 3 {
        return Err("a point in 3D is three numbers".into());
    }
    Ok([f[0], f[1], f[2]])
}

fn pt_of(v: &Value) -> Result<Pt, String> {
    Ok(Pt { x: num(v.get("x"))?, y: num(v.get("y"))? })
}

fn plane_of(v: &Value) -> Result<Plane, String> {
    Ok(Plane { n: p3_of(v.get("n"))?, d: num(v.get("d"))? })
}

fn face_of(v: &Value) -> Result<Face, String> {
    let plane = plane_of(v.get("plane"))?;
    let tris = v
        .get("tris")
        .as_arr()
        .ok_or("the tris are a list")?
        .iter()
        .map(|t| -> Result<[P3; 3], String> {
            let p = t.as_arr().ok_or("a triangle is a list of three points")?;
            if p.len() != 3 {
                return Err("a triangle is three points".to_string());
            }
            Ok([p3_of(&p[0])?, p3_of(&p[1])?, p3_of(&p[2])?])
        })
        .collect::<Result<Vec<[P3; 3]>, String>>()?;
    let bottom_value = v.get("bottom");
    let bottom = if bottom_value.is_undefined() || matches!(bottom_value, Value::Null) { None } else { Some(plane_of(bottom_value)?) };
    let edges = v
        .get("edges")
        .as_arr()
        .ok_or("the edges are a list")?
        .iter()
        .map(|e| -> Result<Edge, String> { Ok(Edge { a: p3_of(e.get("a"))?, b: p3_of(e.get("b"))?, inside: p3_of(e.get("inside"))? }) })
        .collect::<Result<Vec<Edge>, String>>()?;
    Ok(Face { plane, tris, bottom, down: pt_of(v.get("down"))?, along: pt_of(v.get("along"))?, edges })
}

fn p3_value(p: &P3) -> Value {
    Value::Arr(vec![Value::Num(p[0]), Value::Num(p[1]), Value::Num(p[2])])
}

fn pt_value(p: &Pt) -> Value {
    Value::from(Obj::new().set("x", p.x).set("y", p.y))
}

fn plane_value(p: &Plane) -> Value {
    Value::from(Obj::new().set("n", p3_value(&p.n)).set("d", p.d))
}

fn edge_value(e: &Edge) -> Value {
    Value::from(Obj::new().set("a", p3_value(&e.a)).set("b", p3_value(&e.b)).set("inside", p3_value(&e.inside)))
}

fn face_value(f: &Face) -> Value {
    Value::from(
        Obj::new()
            .set("plane", plane_value(&f.plane))
            .set("tris", Value::Arr(f.tris.iter().map(|t| Value::Arr(t.iter().map(p3_value).collect())).collect()))
            .set("bottom", match &f.bottom {
                Some(p) => plane_value(p),
                None => Value::Null,
            })
            .set("down", pt_value(&f.down))
            .set("along", pt_value(&f.along))
            .set("edges", Value::Arr(f.edges.iter().map(edge_value).collect())),
    )
}

fn line_value(l: &LineOut) -> Value {
    Value::from(Obj::new().set("kind", l.kind).set("a", p3_value(&l.a)).set("b", p3_value(&l.b)).set("i", l.i as f64).set("j", l.j as f64))
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // roofFaces(triangles)
        1 => {
            let t = num_list(input.at(0))?;
            let faces = roof_faces(&t)?;
            Ok(Value::Arr(faces.iter().map(face_value).collect()))
        }
        // rafterPlaces(lo, hi, width, min, max)
        2 => {
            let places = rafter_places(num(input.at(0))?, num(input.at(1))?, num(input.at(2))?, num(input.at(3))?, num(input.at(4))?)?;
            Ok(Value::Arr(places.into_iter().map(Value::Num).collect()))
        }
        // roofLines(faces): { kind, a, b, i, j } with the indices of the two faces
        3 => {
            let list = input.at(0).as_arr().ok_or("the faces are a list")?;
            let faces = list.iter().map(face_of).collect::<Result<Vec<Face>, String>>()?;
            Ok(Value::Arr(roof_lines(&faces).iter().map(line_value).collect()))
        }
        // frameRoof(triangles, spec): the members, or the TypeScript's message as a string
        4 => {
            let t = num_list(input.at(0))?;
            frame_roof(&t, input.at(1))
        }
        _ => Err(format!("no roof framer operation {own}")),
    }
}

// ---- frameRoof (op 204): roofFramerShapes.ts's frameRoofTs, step for step, with its members' solids -----------------

/// roofFramerShapes' clip: where the plan line o + t·v crosses `face`, as stretches of t, joined where they touch.
fn clip(face: &Face, o: Pt, v: Pt) -> Vec<(f64, f64)> {
    let mut spans: Vec<(f64, f64)> = Vec::new();
    for tri in &face.tris {
        let pts = [plan(tri[0]), plan(tri[1]), plan(tri[2])];
        let mut t0 = f64::NEG_INFINITY;
        let mut t1 = f64::INFINITY;
        let mut k = 0;
        while k < 3 && t0 <= t1 {
            let p = pts[k];
            let q = pts[(k + 1) % 3];
            let e = Pt { x: q.x - p.x, y: q.y - p.y };
            let c = cross2(e, Pt { x: o.x - p.x, y: o.y - p.y });
            let m = cross2(e, v);
            if m.abs() < EPS {
                if c < -EPS {
                    t0 = f64::INFINITY;
                }
            } else {
                let t = -c / m;
                if m > 0.0 {
                    t0 = js::max(t0, t);
                } else {
                    t1 = js::min(t1, t);
                }
            }
            k += 1;
        }
        if t1 - t0 > EPS {
            spans.push((t0, t1));
        }
    }
    js::sort_by(&mut spans, |p, q| p.0 - q.0);
    let mut out: Vec<(f64, f64)> = Vec::new();
    for s in spans {
        match out.last_mut() {
            Some(last) if s.0 <= last.1 + 0.5 => last.1 = js::max(last.1, s.1),
            _ => out.push(s),
        }
    }
    out
}

/// roofFramerShapes' reach: the face's extent along its eave, between its two farthest points that way.
fn reach(face: &Face) -> (f64, f64) {
    let mut lo = f64::INFINITY;
    let mut hi = f64::NEG_INFINITY;
    for tri in &face.tris {
        for p in tri {
            let s = dot2(face.along, plan(*p));
            lo = js::min(lo, s);
            hi = js::max(hi, s);
        }
    }
    (lo, hi)
}

/// plumbOf: how much higher a face's underside is measured plumb (0 with no underside).
fn plumb_of(face: &Face) -> f64 {
    match &face.bottom {
        Some(b) => (face.plane.d + b.d) / face.plane.n[2],
        None => 0.0,
    }
}

/// zOn: the height of `plane` over the plan point `p`.
fn z_on(plane: &Plane, p: Pt) -> f64 {
    (plane.d - plane.n[0] * p.x - plane.n[1] * p.y) / plane.n[2]
}

/// zAt: the height a member's reference face has over `p` on `face` (its bottom or its top surface).
fn z_at(face: &Face, bottom: bool, p: Pt) -> f64 {
    z_on(&face.plane, p) - if bottom { plumb_of(face) } else { 0.0 }
}

/// geom's unit (solids3d.ts): each part over Math.hypot, or over 1 when that is 0 or NaN.
fn geom_unit(a: P3) -> P3 {
    let n = js::hypot3(a[0], a[1], a[2]);
    let n = if n == 0.0 || n.is_nan() { 1.0 } else { n };
    [a[0] / n, a[1] / n, a[2] / n]
}

/// geom's sweep on a two-point path with `up` given (solids3d.ts sweepTs, not closed): the faces of a section swept
/// along a box member, each face twelve numbers (four corners), then the two ends.
fn sweep2(a: P3, b: P3, section: &[Pt], up: P3) -> Vec<Vec<f64>> {
    let d = geom_unit([b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
    let rings: Vec<Vec<P3>> = [a, b]
        .iter()
        .map(|p| {
            let side = geom_unit(cross(d, up));
            let across = cross(d, side);
            section
                .iter()
                .map(|q| [p[0] + q.x * side[0] + q.y * across[0], p[1] + q.x * side[1] + q.y * across[1], p[2] + q.x * side[2] + q.y * across[2]])
                .collect()
        })
        .collect();
    let (r0, r1) = (&rings[0], &rings[1]);
    let sides = section.len();
    let mut faces: Vec<Vec<f64>> = Vec::with_capacity(sides + 2);
    for j in 0..sides {
        let k = (j + 1) % sides;
        let mut f: Vec<f64> = Vec::with_capacity(12);
        for p in [r0[j], r0[k], r1[k], r1[j]] {
            f.extend_from_slice(&p);
        }
        faces.push(f);
    }
    faces.push(r0.iter().rev().flat_map(|p| p.iter().copied()).collect());
    faces.push(r1.iter().flat_map(|p| p.iter().copied()).collect());
    faces
}

/// roofFramerShapes' hull: the convex hull of the points, anticlockwise.
fn hull(pts: &[Pt]) -> Vec<Pt> {
    let mut s: Vec<Pt> = pts.to_vec();
    js::sort_by(&mut s, |p, q| {
        let d = p.x - q.x;
        if d != 0.0 && !d.is_nan() {
            d
        } else {
            p.y - q.y
        }
    });
    let turn = |o: Pt, a: Pt, b: Pt| cross2(Pt { x: a.x - o.x, y: a.y - o.y }, Pt { x: b.x - o.x, y: b.y - o.y });
    let half = |list: &[Pt]| -> Vec<Pt> {
        let mut out: Vec<Pt> = Vec::new();
        for &p in list {
            while out.len() >= 2 && turn(out[out.len() - 2], out[out.len() - 1], p) <= 1e-9 {
                out.pop();
            }
            out.push(p);
        }
        out.pop();
        out
    };
    let mut rev = s.clone();
    rev.reverse();
    let mut h = half(&s);
    h.extend(half(&rev));
    h
}

/// A frameRoof member, as its TypeScript object has it.
struct RoofMemberOut {
    kind: &'static str,
    a: P3,
    b: P3,
    up: P3,
    width: f64,
    height: f64,
    outline: Vec<Pt>,
    solid: Vec<Vec<f64>>,
    length: f64,
}

/// roofFramerShapes' member: a box member, its top's middle line from `a` to `b`, `up` from its bottom to its top.
fn member(kind: &'static str, a: P3, b: P3, up: P3, width: f64, height: f64) -> Option<RoofMemberOut> {
    let length = norm(sub(b, a));
    if length < 1.0 {
        return None;
    }
    let w = width / 2.0;
    let section = [Pt { x: -w, y: 0.0 }, Pt { x: w, y: 0.0 }, Pt { x: w, y: height }, Pt { x: -w, y: height }];
    let solid = sweep2(a, b, &section, up);
    let side = unit(cross(unit(sub(b, a)), up));
    let mut corners: Vec<P3> = Vec::with_capacity(8);
    for p in [a, b] {
        for q in [add(p, scale(side, w)), add(p, scale(side, -w))] {
            corners.push(q);
            corners.push(sub(q, scale(up, height)));
        }
    }
    let plan_pts: Vec<Pt> = corners.iter().map(|p| plan(*p)).collect();
    Some(RoofMemberOut { kind, a, b, up, width, height, outline: hull(&plan_pts), solid, length })
}

fn member_value(m: &RoofMemberOut) -> Value {
    Value::from(
        Obj::new()
            .set("kind", m.kind)
            .set("line", Value::Arr(vec![p3_value(&m.a), p3_value(&m.b)]))
            .set("up", p3_value(&m.up))
            .set("width", m.width)
            .set("height", m.height)
            .set("outline", Value::Arr(m.outline.iter().map(pt_value).collect()))
            .set("solid", Value::Arr(m.solid.iter().map(|f| Value::Arr(f.iter().map(|x| Value::Num(*x)).collect())).collect()))
            .set("length", m.length),
    )
}

/// JavaScript's ToLength for an Array.from length: NaN and negatives are 0; a count past a million goes to the TypeScript.
fn to_len(x: f64) -> Result<usize, String> {
    if !(x > 0.0) {
        return Ok(0);
    }
    if !(x <= 1e6) {
        return Err(to_typescript("too many purlin levels"));
    }
    Ok(x.floor() as usize)
}

/// A setting the TypeScript reads as a number: anything else (missing, not finite) is handed to the TypeScript.
fn setting(v: &Value) -> Result<f64, String> {
    v.as_f64().filter(|x| x.is_finite()).ok_or_else(|| to_typescript("a roof setting is not a finite number"))
}

/// A setting read with `?? 0`: missing or null is 0.
fn setting_or_zero(v: &Value) -> Result<f64, String> {
    if v.is_undefined() || matches!(v, Value::Null) {
        Ok(0.0)
    } else {
        setting(v)
    }
}

/// Whether a spec part is there (an object, not null or missing).
fn present(v: &Value) -> bool {
    !(v.is_undefined() || matches!(v, Value::Null))
}

/// JavaScript's truthiness of a spec flag.
fn truthy_value(v: &Value) -> bool {
    match v {
        Value::Undefined | Value::Null => false,
        Value::Bool(b) => *b,
        Value::Num(x) => *x != 0.0 && !x.is_nan(),
        Value::Str(s) => !s.is_empty(),
        _ => true,
    }
}

/// The axis a slope's eave runs on, as Match groups them: its along turned to point the same way, and toFixed(4).
fn axis_of(f: &Face) -> String {
    let a = if f.along.x > 1e-6 || (f.along.x.abs() <= 1e-6 && f.along.y > 0.0) { f.along } else { Pt { x: -f.along.x, y: -f.along.y } };
    format!("{},{}", js::to_fixed(a.x, 4), js::to_fixed(a.y, 4))
}

/// The TypeScript's shortOf: how far a member running along `dir` stops short of the framed lines it meets at `p`.
fn short_of(p: Pt, dir: Pt, lines: &[&LineOut], width_of: &dyn Fn(&LineOut) -> f64) -> f64 {
    let mut back = 0.0;
    for l in lines {
        let a = plan(l.a);
        let b = plan(l.b);
        let ab = Pt { x: b.x - a.x, y: b.y - a.y };
        let len = js::hypot2(ab.x, ab.y);
        if len < EPS {
            continue;
        }
        let ap = Pt { x: p.x - a.x, y: p.y - a.y };
        let off = cross2(ab, ap).abs() / len;
        let t = dot2(ab, ap) / (len * len);
        if off > ON * 2.0 || t < -0.01 || t > 1.01 {
            continue;
        }
        let sin = cross2(ab, dir).abs() / len;
        if sin > 0.05 {
            back = js::max(back, width_of(l) / 2.0 / sin);
        }
    }
    back
}

/// frameRoof: the roof's framing members from its triangles and spec (roofFramerShapes.ts frameRoofTs), or the
/// TypeScript's message as a string when there are none.
fn frame_roof(triangles: &[f64], spec: &Value) -> Result<Value, String> {
    let faces = roof_faces(triangles)?;
    if faces.is_empty() {
        return Ok(Value::Str("nothing selected has sloping faces in 3D".into()));
    }
    let mut out: Vec<RoofMemberOut> = Vec::new();
    let all_lines = roof_lines(&faces);
    let (rafters, ridges, hips, purlins, plates) = (spec.get("rafters"), spec.get("ridges"), spec.get("hips"), spec.get("purlins"), spec.get("plates"));
    let ridge_w = if present(ridges) { setting_or_zero(ridges.get("width"))? } else { 0.0 };
    let hip_w = if present(hips) { setting_or_zero(hips.get("width"))? } else { 0.0 };
    let width_of = |l: &LineOut| if l.kind == "ridge" { ridge_w } else { hip_w };
    let framed: Vec<&LineOut> = all_lines.iter().filter(|l| if l.kind == "ridge" { present(ridges) } else { present(hips) }).collect();
    let all_z: Vec<f64> = faces.iter().flat_map(|f| f.tris.iter().flat_map(|t| t.iter().map(|p| p[2]))).collect();
    let roof_top = js::max_of(&all_z);
    let r_bottom = present(rafters) && rafters.get("surface").as_str() == Some("bottom");
    let r_height = if present(rafters) { setting(rafters.get("height"))? } else { 0.0 };

    if present(rafters) {
        let r_width = setting(rafters.get("width"))?;
        let (min_sp, max_sp) = (setting(rafters.get("minSpacing"))?, setting(rafters.get("maxSpacing"))?);
        let r_match = truthy_value(rafters.get("match"));
        // with Match, slopes whose eaves run the same way share one set of places, so rafters meet across ridges
        let mut shared: HashMap<String, Vec<f64>> = HashMap::new();
        if r_match {
            let mut groups: Vec<(String, Vec<&Face>)> = Vec::new();
            let mut index: HashMap<String, usize> = HashMap::new();
            for f in &faces {
                let key = axis_of(f);
                match index.get(&key) {
                    Some(&k) => groups[k].1.push(f),
                    None => {
                        index.insert(key.clone(), groups.len());
                        groups.push((key, vec![f]));
                    }
                }
            }
            for (key, fs) in &groups {
                let parts: Vec<&str> = key.split(',').collect();
                let (ax, ay) = (js::to_number(parts[0]), js::to_number(parts[1]));
                let pts: Vec<f64> = fs.iter().flat_map(|f| f.tris.iter().flat_map(|t| t.iter().map(|p| p[0] * ax + p[1] * ay))).collect();
                shared.insert(key.clone(), rafter_places(js::min_of(&pts), js::max_of(&pts), r_width, min_sp, max_sp)?);
            }
        }
        for f in &faces {
            let (lo, hi) = reach(f);
            let key = axis_of(f);
            let flip = if f.along.x > 1e-6 || (f.along.x.abs() <= 1e-6 && f.along.y > 0.0) { 1.0 } else { -1.0 };
            let places: Vec<f64> = if r_match {
                shared.get(&key).map(|v| v.iter().map(|s| s * flip).filter(|s| *s >= lo - EPS && *s <= hi + EPS).collect()).unwrap_or_default()
            } else {
                rafter_places(lo, hi, r_width, min_sp, max_sp)?
            };
            for s in places {
                let o = Pt { x: f.along.x * s, y: f.along.y * s };
                for (t0, t1) in clip(f, o, f.down) {
                    // stop short of the ridges, hips and valleys framed where the rafter meets one
                    let p0 = at2(o, f.down, t0 + short_of(at2(o, f.down, t0), f.down, &framed, &width_of));
                    let p1 = at2(o, f.down, t1 - short_of(at2(o, f.down, t1), f.down, &framed, &width_of));
                    let a = [p0.x, p0.y, z_at(f, r_bottom, p0)];
                    let b = [p1.x, p1.y, z_at(f, r_bottom, p1)];
                    out.extend(member("rafter", a, b, f.plane.n, r_width, r_height));
                }
            }
        }
    }

    // the top of a rafter and the plumb depth of its cut, where it meets a line
    let rafter_top = |l: &LineOut, p: P3| p[2] - if r_bottom { (plumb_of(&faces[l.i]) + plumb_of(&faces[l.j])) / 2.0 } else { 0.0 };
    let rafter_plumb = |l: &LineOut| if present(rafters) { (r_height / faces[l.i].plane.n[2] + r_height / faces[l.j].plane.n[2]) / 2.0 } else { 0.0 };
    let hips_bottom = present(hips) && hips.get("surface").as_str() == Some("bottom");
    let hip_drop = |l: &LineOut| if hips_bottom { (plumb_of(&faces[l.i]) + plumb_of(&faces[l.j])) / 2.0 } else { 0.0 };

    if present(ridges) {
        let elevation = ridges.get("elevation").as_str().unwrap_or("").to_string();
        let g_w = setting(ridges.get("width"))?;
        let g_h = setting(ridges.get("height"))?;
        for l in all_lines.iter().filter(|x| x.kind == "ridge") {
            let top = match elevation.as_str() {
                "aff" => setting(ridges.get("aff"))? + g_h,
                "flushBottom" => rafter_top(l, l.a) - rafter_plumb(l) + g_h,
                "notched" => rafter_top(l, l.a) - rafter_plumb(l) + setting(ridges.get("notch"))?,
                "hipTop" => {
                    let hs: Vec<f64> = all_lines
                        .iter()
                        .filter(|x| x.kind == "hip" && [l.a, l.b].iter().any(|p| norm(sub(x.b, *p)) < ON * 10.0))
                        .map(|x| x.b[2] - hip_drop(x))
                        .collect();
                    if hs.is_empty() {
                        l.a[2]
                    } else {
                        js::max_of(&hs)
                    }
                }
                _ => rafter_top(l, l.a),
            };
            out.extend(member("ridge", [l.a[0], l.a[1], top], [l.b[0], l.b[1], top], Z3, g_w, g_h));
        }
    }

    if present(hips) {
        let hv_w = setting(hips.get("width"))?;
        let hv_h = setting(hips.get("height"))?;
        for l in all_lines.iter().filter(|x| x.kind != "ridge") {
            let drop = hip_drop(l);
            let dir = unit(sub(l.b, l.a));
            let up = unit(sub(Z3, scale(dir, dir[2])));
            out.extend(member(l.kind, [l.a[0], l.a[1], l.a[2] - drop], [l.b[0], l.b[1], l.b[2] - drop], up, hv_w, hv_h));
        }
    }

    if present(purlins) {
        let pu_w = setting(purlins.get("width"))?;
        let pu_h = setting(purlins.get("height"))?;
        let first = setting(purlins.get("first"))?;
        let last = setting(purlins.get("last"))?;
        let from_lower = truthy_value(purlins.get("fromLowerEnd"));
        let by_count = purlins.get("by").as_str() == Some("count");
        let count = setting(purlins.get("count"))?;
        let distance = setting(purlins.get("distance"))?;
        let position_bottom = purlins.get("position").as_str() == Some("bottom");
        let rotate = truthy_value(purlins.get("rotate"));
        let inset = setting(purlins.get("inset"))?;
        for f in &faces {
            let zs: Vec<f64> = f.tris.iter().flat_map(|t| t.iter().map(|p| p[2])).collect();
            let base = if from_lower { js::min_of(&zs) } else { 0.0 };
            let lowest = base + first;
            let highest = roof_top - last - pu_h;
            if highest < lowest - EPS {
                continue;
            }
            let levels: Vec<f64> = if by_count {
                let n = to_len(js::max(1.0, count))?;
                (0..n).map(|i| if count > 1.0 { lowest + (i as f64 * (highest - lowest)) / (count - 1.0) } else { lowest }).collect()
            } else {
                let n = to_len(((highest - lowest) / distance + 1e-9).floor() + 1.0)?;
                (0..n).map(|i| lowest + (i as f64) * distance).collect()
            };
            let slope = js::hypot2(f.plane.n[0], f.plane.n[1]) / f.plane.n[2];
            let origin = plan(f.tris[0][0]);
            for bottom in levels {
                // where the reference face is as high as the purlin's top, a level line across the slope
                let top = bottom + pu_h;
                let o = at2(origin, f.down, (z_at(f, position_bottom, origin) - top) / slope);
                let lift = if position_bottom && !rotate { inset } else { 0.0 };
                for (t0, t1) in clip(f, o, f.along) {
                    let a = at2(o, f.along, t0);
                    let b = at2(o, f.along, t1);
                    let up = if rotate { f.plane.n } else { Z3 };
                    out.extend(member("purlin", [a.x, a.y, top + lift], [b.x, b.y, top + lift], up, pu_w, pu_h));
                }
            }
        }
    }

    if present(plates) {
        let pl_w = setting(plates.get("width"))?;
        let pl_h = setting(plates.get("height"))?;
        let inset = setting(plates.get("inset"))?;
        let notched = truthy_value(plates.get("notched"));
        let notch = setting(plates.get("notch"))?;
        if notched && present(rafters) && notch > r_height / 3.0 + EPS {
            return Ok(Value::Str("the plates' notch can't be more than a third of the rafters' height".into()));
        }
        for f in &faces {
            // the eave: the face's lowest level edges, running along it
            let low = js::min_of(&f.edges.iter().flat_map(|e| [e.a[2], e.b[2]]).collect::<Vec<f64>>());
            let eave: Vec<&Edge> = f
                .edges
                .iter()
                .filter(|e| (e.a[2] - low).abs() < ON && (e.b[2] - low).abs() < ON && dot2(f.along, plan(unit(sub(e.b, e.a)))).abs() > 0.99)
                .collect();
            if eave.is_empty() {
                continue;
            }
            let u = js::max_of(&eave.iter().flat_map(|e| [dot2(f.down, plan(e.a)), dot2(f.down, plan(e.b))]).collect::<Vec<f64>>());
            let outer = u - inset;
            let o = Pt { x: f.down.x * (outer - pl_w / 2.0), y: f.down.y * (outer - pl_w / 2.0) };
            let face_pt = Pt { x: f.down.x * outer, y: f.down.y * outer };
            let under = if present(rafters) { z_at(f, r_bottom, face_pt) - r_height / f.plane.n[2] } else { z_at(f, true, face_pt) };
            let top = under + if notched { notch } else { 0.0 };
            let (lo, hi) = reach(f);
            for (t0, t1) in clip(f, o, f.along) {
                // run on to the corner where the plate ends at a hip rather than at the face's end
                let s0 = t0 - if t0 > lo + ON { pl_w / 2.0 } else { 0.0 };
                let s1 = t1 + if t1 < hi - ON { pl_w / 2.0 } else { 0.0 };
                let a = at2(o, f.along, s0);
                let b = at2(o, f.along, s1);
                out.extend(member("plate", [a.x, a.y, top], [b.x, b.y, top], Z3, pl_w, pl_h));
            }
        }
    }

    if out.is_empty() {
        return Ok(Value::Str("the settings frame nothing here".into()));
    }
    Ok(Value::Arr(out.iter().map(member_value).collect()))
}
