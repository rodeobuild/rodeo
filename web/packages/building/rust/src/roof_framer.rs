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
        _ => Err(format!("no roof framer operation {own}")),
    }
}
