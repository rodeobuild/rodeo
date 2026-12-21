//! ../../src/animationPath.ts in Rust, step for step (module 23: ops 2301 to 2313). The same numbers to the bit: the same
//! operations in the same order, Math's functions through js:: (the engine's own), and the same keyframe and path readings.
//!
//!  2301 along(points)                                        -> F64s (distances to each vertex)
//!  2302 pointAt(points, s, d)                                -> F64s [x, y, z]
//!  2303 locate(path, t)                                      -> F64s [d, k, w]
//!  2304 spanTime(l, a, b)                                    -> Num
//!  2305 spanDistance(l, a, b, t)                             -> Num
//!  2306 cameraAt(path, t)                                    -> F64s [eye xyz, target xyz, angle]
//!  2307 cameraAtMany(path, times)                            -> F64s, seven numbers a time as cameraAt
//!  2308 keyAt(path, t)                                       -> Num (the keyframe's index, or -1 for none)
//!  2309 arcDegrees(sweep, keyStep)                           -> Obj { deg: F64s, keys: Nums }
//!  2310 orbitPath(centre, start, degrees, angle, type)       -> path
//!  2311 walkPath(points, corners, walk, angle, hasModel, box) -> path
//!  2312 routeTooClose(points, box, angle)                    -> F64s [] (none) or [near, need]
//!  2313 runsThrough(points, box)                             -> Num (1 or 0)
//!  2317 spinPath(centre, distance, from, rise, angle)        -> F64s, the path flat (fast lane)
//!  2315 fitDistance(radius, angle)                           -> Num (fast lane)
//!  2316 spinSetup(min, max, position, fov, aspect, margin)   -> F64s (fast lane)
//!  2320 hold(key, path flat)                                 -> Num 1: the path kept under key (HELD_PATHS, prepared once)
//!  2321 cameraAtHeld(key, t)                                 -> F64s [eye xyz, target xyz, angle] (fast lane), or -1 when not held
//!  2322 drop(key)                                            -> Num (1 when it was kept, else 0)
//!
//! A path is its type (0 fly, 1 walk, 2 orbit), its points (F64s, x y z a vertex) and its keys (F64s, seven numbers a key:
//! at, whether it has a target (1 or 0), the target's x y z (0 when none), angle, speed). A path's output is an Obj of
//! { type, points, keys } in the same encoding. Keys' `at` must be whole numbers within the points (the TypeScript checks
//! that before it calls), else the operation is handed to the TypeScript. A value that is not a number where a number
//! is read is handed to the TypeScript too.

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

type R<T> = Result<T, String>;

const RAD_PI: f64 = std::f64::consts::PI;
const MIN_ANGLE: f64 = 12.0;
const MAX_ANGLE: f64 = 130.0;
const MIN_SPEED: f64 = -99.0;
const MAX_SPEED: f64 = 100.0;
const KEY_STEP_DEG: f64 = 45.0;
const ARC_STEP_DEG: f64 = 5.0;
const LOOK_AHEAD: f64 = 2000.0;

#[derive(Clone, Copy, Debug)]
struct V3 {
    x: f64,
    y: f64,
    z: f64,
}

fn v(x: f64, y: f64, z: f64) -> V3 {
    V3 { x, y, z }
}
fn sub(a: V3, b: V3) -> V3 {
    v(a.x - b.x, a.y - b.y, a.z - b.z)
}
fn add(a: V3, b: V3) -> V3 {
    v(a.x + b.x, a.y + b.y, a.z + b.z)
}
fn scale(a: V3, k: f64) -> V3 {
    v(a.x * k, a.y * k, a.z * k)
}
fn len(a: V3) -> f64 {
    js::hypot3(a.x, a.y, a.z)
}
fn lerp(a: V3, b: V3, t: f64) -> V3 {
    add(a, scale(sub(b, a), t))
}
fn clamp(x: f64, lo: f64, hi: f64) -> f64 {
    js::min(hi, js::max(lo, x))
}
fn rad(deg: f64) -> f64 {
    (deg * RAD_PI) / 180.0
}
fn pace(speed: f64) -> f64 {
    1.0 + clamp(speed, MIN_SPEED, MAX_SPEED) / 100.0
}

#[derive(Clone, Copy)]
struct Key {
    at: usize,
    target: Option<V3>,
    angle: f64,
    speed: f64,
}

struct Path {
    kind: u32,
    points: Vec<V3>,
    keys: Vec<Key>,
}

fn num(input: &Value, i: usize) -> R<f64> {
    match input.at(i) {
        Value::Num(n) => Ok(*n),
        Value::Undefined => Ok(f64::NAN),
        _ => Err(to_typescript("a value that is not a number")),
    }
}

fn list(input: &Value, i: usize) -> R<Vec<f64>> {
    input.at(i).nums().ok_or_else(|| to_typescript("a value that is not a list of numbers"))
}

fn points_of(flat: &[f64]) -> R<Vec<V3>> {
    if flat.len() % 3 != 0 {
        return Err(to_typescript("points that are not triples"));
    }
    Ok(flat.chunks_exact(3).map(|c| v(c[0], c[1], c[2])).collect())
}

fn keys_of(flat: &[f64]) -> R<Vec<Key>> {
    if flat.len() % 7 != 0 {
        return Err(to_typescript("keys that are not sevens"));
    }
    flat.chunks_exact(7)
        .map(|c| {
            if !(c[0] >= 0.0 && c[0].fract() == 0.0) {
                return Err(to_typescript("a key not at a whole vertex"));
            }
            Ok(Key { at: c[0] as usize, target: if c[1] != 0.0 { Some(v(c[2], c[3], c[4])) } else { None }, angle: c[5], speed: c[6] })
        })
        .collect()
}

/// The path at input[i], input[i + 1], input[i + 2]: type, points, keys.
fn path_at(input: &Value, i: usize) -> R<Path> {
    let kind = num(input, i)? as u32;
    let points = points_of(&list(input, i + 1)?)?;
    let keys = keys_of(&list(input, i + 2)?)?;
    if keys.iter().any(|k| k.at >= points.len()) {
        return Err(to_typescript("a key past the path"));
    }
    Ok(Path { kind, points, keys })
}

fn along(points: &[V3]) -> Vec<f64> {
    let mut s = vec![0.0];
    for i in 1..points.len() {
        s.push(s[i - 1] + len(sub(points[i], points[i - 1])));
    }
    s
}

/// pointAt: the point `d` along the polyline whose vertex distances are `s`, carried on past either end along it.
fn point_at(points: &[V3], s: &[f64], d: f64) -> R<V3> {
    let n = points.len();
    if n == 1 {
        return Ok(points[0]);
    }
    if n == 0 || s.len() < 2 {
        return Err(to_typescript("a path with no points"));
    }
    let mut i = 0usize;
    while i + 2 < n && s[i + 1] < d {
        i += 1;
    }
    let seg = s[i + 1] - s[i];
    Ok(lerp(points[i], points[i + 1], if seg > 0.0 { (d - s[i]) / seg } else { 0.0 }))
}

fn span_time(l: f64, a: f64, b: f64) -> f64 {
    if l <= 0.0 {
        return 0.0;
    }
    if (b - a).abs() < 1e-9 {
        l / a
    } else {
        (l * js::log(b / a)) / (b - a)
    }
}

fn span_distance(l: f64, a: f64, b: f64, t: f64) -> f64 {
    if l <= 0.0 {
        return 0.0;
    }
    let k = (b - a) / l;
    if k.abs() < 1e-12 {
        a * t
    } else {
        (a * (js::exp(k * t) - 1.0)) / k
    }
}

struct Located {
    d: f64,
    k: usize,
    w: f64,
}

/// locate: where along the path, and between which keyframes, the camera is at `t` of the way through in time.
/// A span between two keyframes: its length, and the pace at each end.
type Span = (f64, f64, f64);

/// The spans between the keyframes, their times, and the whole time: what locate reads from a path alone (a held path keeps them).
fn timing(keys: &[Key], s: &[f64]) -> (Vec<Span>, Vec<f64>, f64) {
    let spans: Vec<Span> = (0..keys.len() - 1).map(|i| (s[keys[i + 1].at] - s[keys[i].at], pace(keys[i].speed), pace(keys[i + 1].speed))).collect();
    let times: Vec<f64> = spans.iter().map(|&(l, a, b)| span_time(l, a, b)).collect();
    let total = times.iter().fold(0.0, |acc, &x| acc + x);
    (spans, times, total)
}

/// locate, from a path's timing (see `timing`) and its vertex distances `s`.
fn locate_timed(keys: &[Key], s: &[f64], spans: &[Span], times: &[f64], total: f64, t: f64) -> Located {
    let mut left = clamp(t, 0.0, 1.0) * total;
    for k in 0..spans.len() {
        if left <= times[k] || k == spans.len() - 1 {
            let (l, a, b) = spans[k];
            let u = clamp(span_distance(l, a, b, js::min(left, times[k])), 0.0, l);
            return Located { d: s[keys[k].at] + u, k, w: if l > 0.0 { u / l } else { 0.0 } };
        }
        left -= times[k];
    }
    Located { d: 0.0, k: 0, w: 0.0 }
}

fn locate(p: &Path, t: f64, s: &[f64]) -> R<Located> {
    if p.keys.len() < 2 {
        return Err(to_typescript("a path with fewer than two keys"));
    }
    let (spans, times, total) = timing(&p.keys, s);
    Ok(locate_timed(&p.keys, s, &spans, &times, total, t))
}

fn look_ahead(total: f64) -> f64 {
    js::min(LOOK_AHEAD, total / 3.0)
}

struct Camera {
    eye: V3,
    target: V3,
    angle: f64,
}

/// A path with what every camera reads from it alone, computed once: its vertex distances and the keyframes' timing. A held
/// path (ops 2320 to 2322) keeps one of these; the general and fast forms build one per call.
struct Prepared {
    path: Path,
    s: Vec<f64>,
    spans: Vec<Span>,
    times: Vec<f64>,
    total: f64,
}

fn prepare(path: Path) -> R<Prepared> {
    if path.keys.len() < 2 {
        return Err(to_typescript("a path with fewer than two keys"));
    }
    let s = along(&path.points);
    let (spans, times, total) = timing(&path.keys, &s);
    Ok(Prepared { path, s, spans, times, total })
}

/// cameraAt, from a prepared path (with at least two keys).
fn camera_at(pr: &Prepared, t: f64) -> R<Camera> {
    let p = &pr.path;
    let s = &pr.s[..];
    let loc = locate_timed(&p.keys, s, &pr.spans, &pr.times, pr.total, t);
    let keys = &p.keys;
    let a = keys[loc.k];
    let b = keys[loc.k + 1];
    let eye = point_at(&p.points, &s, loc.d)?;
    let angle = a.angle + (b.angle - a.angle) * loc.w;
    if let (Some(ta), Some(tb)) = (a.target, b.target) {
        return Ok(Camera { eye, target: lerp(ta, tb, loc.w), angle });
    }
    let total = s[s.len() - 1];
    let mut ahead = point_at(&p.points, &s, loc.d + look_ahead(total))?;
    let n = p.points.len();
    // at the very end, along the last stretch
    if len(sub(ahead, eye)) < 1e-6 {
        ahead = add(eye, sub(p.points[n - 1], p.points[js::max(0.0, n as f64 - 2.0) as usize]));
    }
    // a walk looks level
    let target = if p.kind == 1 { v(ahead.x, ahead.y, eye.z) } else { ahead };
    Ok(Camera { eye, target, angle })
}

fn key_time(p: &Path, k: usize) -> f64 {
    let s = along(&p.points);
    let keys = &p.keys;
    let mut before = 0.0;
    let mut total = 0.0;
    for i in 1..keys.len() {
        let tm = span_time(s[keys[i].at] - s[keys[i - 1].at], pace(keys[i - 1].speed), pace(keys[i].speed));
        if i <= k {
            before += tm;
        }
        total += tm;
    }
    if total > 0.0 {
        before / total
    } else {
        0.0
    }
}

/// arc: the degrees of an arc's points (0 to sweep, in steps that land on every keyStep) and the indices that are keyframes.
pub fn arc_degrees(sweep: f64, key_step: f64) -> (Vec<f64>, Vec<usize>) {
    let spans = js::max(1.0, js::round(sweep.abs() / key_step));
    let per = js::max(1.0, (sweep.abs() / spans / ARC_STEP_DEG).ceil());
    let mut deg = Vec::new();
    let mut key_idx = Vec::new();
    let steps = (spans * per) as usize;
    for i in 0..=steps {
        if i % (per as usize) == 0 {
            key_idx.push(deg.len());
        }
        deg.push((sweep * i as f64) / (spans * per));
    }
    (deg, key_idx)
}

/// A path laid out flat, as the fast lane's paths are (see `path_flat`): its type, its points' count and numbers, its keys' count and
/// seven numbers a key.
fn push_path_flat(kind: u32, points: &[V3], keys: &[Key], out: &mut Vec<f64>) {
    out.push(kind as f64);
    out.push((points.len() * 3) as f64);
    for p in points {
        out.extend_from_slice(&[p.x, p.y, p.z]);
    }
    out.push((keys.len() * 7) as f64);
    for k in keys {
        let t = k.target.unwrap_or(v(0.0, 0.0, 0.0));
        out.extend_from_slice(&[k.at as f64, if k.target.is_some() { 1.0 } else { 0.0 }, t.x, t.y, t.z, k.angle, k.speed]);
    }
}

fn path_out(kind: u32, points: &[V3], keys: &[Key]) -> Value {
    let mut pf = Vec::with_capacity(points.len() * 3);
    for p in points {
        pf.extend_from_slice(&[p.x, p.y, p.z]);
    }
    let mut kf = Vec::with_capacity(keys.len() * 7);
    for k in keys {
        let t = k.target.unwrap_or(v(0.0, 0.0, 0.0));
        kf.extend_from_slice(&[k.at as f64, if k.target.is_some() { 1.0 } else { 0.0 }, t.x, t.y, t.z, k.angle, k.speed]);
    }
    Value::obj().set("type", kind as f64).set("points", Value::F64s(pf)).set("keys", Value::F64s(kf)).into()
}

fn box_of(input: &Value, i: usize) -> R<(V3, V3)> {
    Ok((v(num(input, i)?, num(input, i + 1)?, num(input, i + 2)?), v(num(input, i + 3)?, num(input, i + 4)?, num(input, i + 5)?)))
}

/// The pieces a segment of length `l` is cut into to test it (pieces in animationPath.ts): none for NaN, one for infinity.
fn pieces(l: f64) -> usize {
    let n = js::max(1.0, (l / 100.0).ceil());
    if n.is_nan() {
        0
    } else if n.is_infinite() {
        1
    } else {
        n as usize
    }
}

fn inside(p: V3, mn: V3, mx: V3) -> bool {
    p.x >= mn.x && p.x <= mx.x && p.y >= mn.y && p.y <= mx.y
}

/// runsThrough: whether the polyline passes through the plan of the box (its height ignored).
fn runs_through(points: &[V3], mn: V3, mx: V3) -> bool {
    for i in 0..points.len() {
        if inside(points[i], mn, mx) {
            return true;
        }
        if i == 0 {
            continue;
        }
        let n = pieces(len(sub(points[i], points[i - 1])));
        for k in 1..n {
            if inside(lerp(points[i - 1], points[i], k as f64 / n as f64), mn, mx) {
                return true;
            }
        }
    }
    false
}

/// Operations of module 23 (ops 2301 to 2399; `own` is op % 100).
pub fn call(own: u32, input: &Value) -> R<Value> {
    Ok(match own {
        1 => {
            let points = points_of(&list(input, 0)?)?;
            Value::F64s(along(&points))
        }
        2 => {
            let points = points_of(&list(input, 0)?)?;
            let s = list(input, 1)?;
            let p = point_at(&points, &s, num(input, 2)?)?;
            Value::F64s(vec![p.x, p.y, p.z])
        }
        3 => {
            let p = path_at(input, 0)?;
            let s = along(&p.points);
            let loc = locate(&p, num(input, 3)?, &s)?;
            Value::F64s(vec![loc.d, loc.k as f64, loc.w])
        }
        4 => Value::Num(span_time(num(input, 0)?, num(input, 1)?, num(input, 2)?)),
        5 => Value::Num(span_distance(num(input, 0)?, num(input, 1)?, num(input, 2)?, num(input, 3)?)),
        6 => {
            let p = path_at(input, 0)?;
            let c = camera_at(&prepare(p)?, num(input, 3)?)?;
            Value::F64s(vec![c.eye.x, c.eye.y, c.eye.z, c.target.x, c.target.y, c.target.z, c.angle])
        }
        7 => {
            let p = path_at(input, 0)?;
            let times = list(input, 3)?;
            let mut out = Vec::with_capacity(times.len() * 7);
            let pr = if times.is_empty() { None } else { Some(prepare(p)?) };
            for t in times {
                let c = camera_at(pr.as_ref().expect("prepared for the times"), t)?;
                out.extend_from_slice(&[c.eye.x, c.eye.y, c.eye.z, c.target.x, c.target.y, c.target.z, c.angle]);
            }
            Value::F64s(out)
        }
        8 => {
            let p = path_at(input, 0)?;
            let t = num(input, 3)?;
            let mut found = -1.0;
            for k in 0..p.keys.len() {
                if (key_time(&p, k) - t).abs() < 1e-6 {
                    found = k as f64;
                    break;
                }
            }
            Value::Num(found)
        }
        9 => {
            let (deg, keys) = arc_degrees(num(input, 0)?, num(input, 1)?);
            Value::obj().set("deg", Value::F64s(deg)).set("keys", Value::Nums(keys.iter().map(|&k| k as f64).collect())).into()
        }
        10 => {
            let centre = list(input, 0)?;
            let start = list(input, 1)?;
            if centre.len() != 3 || start.len() != 3 {
                return Err(to_typescript("a centre or start that is not three numbers"));
            }
            let (c, st) = (v(centre[0], centre[1], centre[2]), v(start[0], start[1], start[2]));
            let degrees = num(input, 2)?;
            let angle = num(input, 3)?;
            let kind = num(input, 4)? as u32;
            let r = js::hypot2(st.x - c.x, st.y - c.y);
            let from = js::atan2(st.y - c.y, st.x - c.x);
            let (deg, key_idx) = arc_degrees(degrees, KEY_STEP_DEG);
            let points: Vec<V3> = deg
                .iter()
                .map(|&d| v(c.x + r * js::cos(from + rad(d)), c.y + r * js::sin(from + rad(d)), st.z))
                .collect();
            let keys: Vec<Key> = key_idx.iter().map(|&at| Key { at, target: Some(c), angle, speed: 0.0 }).collect();
            path_out(kind, &points, &keys)
        }
        11 => {
            let points = points_of(&list(input, 0)?)?;
            let corners = list(input, 1)?;
            let kind = num(input, 2)? as u32;
            let angle = num(input, 3)?;
            let has_model = num(input, 4)? != 0.0;
            let n = points.len();
            if n == 0 {
                return Err(to_typescript("a walk with no points"));
            }
            // [0, ...corners, last], kept when it is a vertex, sorted (the TypeScript's Set, filter and sort)
            let mut at: Vec<f64> = vec![0.0];
            at.extend(corners.iter().copied());
            at.push((n - 1) as f64);
            let mut uniq: Vec<f64> = Vec::new();
            for x in at {
                if !uniq.contains(&x) {
                    uniq.push(x);
                }
            }
            let mut at: Vec<f64> = uniq.into_iter().filter(|&i| i >= 0.0 && i < n as f64).collect();
            at.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
            let look = if has_model {
                let (mn, mx) = box_of(input, 5)?;
                if runs_through(&points, mn, mx) {
                    None
                } else {
                    Some(v((mn.x + mx.x) / 2.0, (mn.y + mx.y) / 2.0, if kind == 1 { points[0].z } else { (mn.z + mx.z) / 2.0 }))
                }
            } else {
                None
            };
            let keys: Vec<Key> = at.iter().map(|&i| Key { at: i as usize, target: look, angle, speed: 0.0 }).collect();
            path_out(kind, &points, &keys)
        }
        12 => {
            let points = points_of(&list(input, 0)?)?;
            let (mn, mx) = box_of(input, 1)?;
            let angle = num(input, 7)?;
            if runs_through(&points, mn, mx) {
                return Ok(Value::F64s(Vec::new()));
            }
            let span = js::max(mx.x - mn.x, mx.y - mn.y);
            let need = span / 2.0 / js::tan(rad(clamp(angle, MIN_ANGLE, MAX_ANGLE)) / 2.0);
            let mut samples: Vec<V3> = vec![points[0]];
            for i in 1..points.len() {
                let n = pieces(len(sub(points[i], points[i - 1])));
                for k in 1..=n {
                    samples.push(lerp(points[i - 1], points[i], k as f64 / n as f64));
                }
            }
            let mut near = f64::INFINITY;
            for q in &samples {
                let dx = js::max_of(&[mn.x - q.x, 0.0, q.x - mx.x]);
                let dy = js::max_of(&[mn.y - q.y, 0.0, q.y - mx.y]);
                near = js::min(near, js::hypot2(dx, dy));
            }
            if near < need {
                Value::F64s(vec![near, need])
            } else {
                Value::F64s(Vec::new())
            }
        }
        13 => {
            let points = points_of(&list(input, 0)?)?;
            let (mn, mx) = box_of(input, 1)?;
            Value::Num(if runs_through(&points, mn, mx) { 1.0 } else { 0.0 })
        }
        15 => {
            // 2315 fitDistance(radius, angle) -> Num: how far a camera of view angle `angle` stands from a ball of `radius`
            let radius = num(input, 0)?;
            let angle = num(input, 1)?;
            Value::Num((radius / js::sin(rad(clamp(angle, MIN_ANGLE, MAX_ANGLE)) / 2.0)) * 1.1)
        }
        16 => {
            // 2316 spinSetup(box min (3), box max (3), camera position (3), fov, aspect, margin) -> [centre x y z,
            // distance, from (degrees), rise (degrees)]: where a spin's camera stands, the way round and the height
            // (the set-up of Spin in movie.ts, spinOf).
            let (mn, mx, pos) = (list(input, 0)?, list(input, 1)?, list(input, 2)?);
            let (fov, aspect, margin) = (num(input, 3)?, num(input, 4)?, num(input, 5)?);
            if mn.len() < 3 || mx.len() < 3 || pos.len() < 3 {
                return Err("a box's corners and a position, 3 numbers each".into());
            }
            Value::Nums(spin_setup(&mn, &mx, &pos, fov, aspect, margin).to_vec())
        }
        20 => hold_path(input)?,
        22 => drop_path(input)?,
        _ => return Err(format!("no animation path operation {own}")),
    })
}

thread_local! {
    /// cos(rad(d)) for each degree d of spin_path's turn (the same values every spin asks for, so they are worked out once).
    static SPIN_COS: std::cell::RefCell<Option<Vec<f64>>> = const { std::cell::RefCell::new(None) };
}

/// spinPath's points and keyframes: the camera once round `c` at `distance`, from `from` degrees round and `rise` degrees above
/// and below, a point each 5 degrees (keys every 45). The same operations in the same order as the TypeScript (spinPathTs).
fn spin_path(c: V3, distance: f64, from: f64, rise: f64, angle: f64) -> (Vec<V3>, Vec<Key>) {
    let (deg, key_idx) = arc_degrees(360.0, KEY_STEP_DEG);
    let points: Vec<V3> = SPIN_COS.with(|t| {
        let mut t = t.borrow_mut();
        let cos_deg = t.get_or_insert_with(|| deg.iter().map(|&d| js::cos(rad(d))).collect());
        deg.iter()
            .zip(cos_deg.iter())
            .map(|(&d, &cd)| {
                let up = rad(rise * cd);
                let (cu, su) = (js::cos(up), js::sin(up));
                let a = rad(from + d);
                v(c.x + distance * cu * js::cos(a), c.y + distance * cu * js::sin(a), c.z + distance * su)
            })
            .collect()
    });
    let keys: Vec<Key> = key_idx.iter().map(|&at| Key { at, target: Some(c), angle, speed: 0.0 }).collect();
    (points, keys)
}

thread_local! {
    /// The held paths (ops 2320 to 2322), by the key the TypeScript gave each path object.
    static HELD_PATHS: std::cell::RefCell<std::collections::HashMap<u64, Prepared>> = std::cell::RefCell::new(std::collections::HashMap::new());
}

/// A held path's key: a whole number from the TypeScript, never reused there.
fn key_of(x: f64) -> Option<u64> {
    if x >= 0.0 && x.fract() == 0.0 {
        Some(x as u64)
    } else {
        None
    }
}

/// 2320 hold(key, path): keeps the path (its fast-lane layout without t, see `path_flat`) under key, replacing what is kept there,
/// with its distances and keyframe timing worked out once. Answer 1; a path not well formed is the TypeScript's.
fn hold_path(input: &Value) -> R<Value> {
    let key = key_of(num(input, 0)?).ok_or_else(|| to_typescript("a key that is not a whole number"))?;
    let flat = list(input, 1)?;
    let (path, end) = path_flat(&flat).ok_or_else(|| to_typescript("a path not well formed"))?;
    if end != flat.len() {
        return Err(to_typescript("a path with numbers past its keys"));
    }
    let prepared = prepare(path)?;
    let fresh = HELD_PATHS.with(|h| h.borrow_mut().insert(key, prepared).is_none());
    if fresh {
        rodeo_format::wasm::hold(1);
    }
    Ok(Value::Num(1.0))
}

/// 2322 drop(key): lets the path under key go. Answer 1 when it was kept, else 0.
fn drop_path(input: &Value) -> R<Value> {
    let gone = match key_of(num(input, 0)?) {
        Some(key) => HELD_PATHS.with(|h| h.borrow_mut().remove(&key).is_some()),
        None => false,
    };
    if gone {
        rodeo_format::wasm::release(1);
    }
    Ok(Value::Num(if gone { 1.0 } else { 0.0 }))
}

/// spinSetup's maths (op 2316 and its fast form): the centre, distance, from and rise (degrees) of a spin's camera.
fn spin_setup(mn: &[f64], mx: &[f64], pos: &[f64], fov: f64, aspect: f64, margin: f64) -> [f64; 6] {
    let centre = [(mn[0] + mx[0]) / 2.0, (mn[1] + mx[1]) / 2.0, (mn[2] + mx[2]) / 2.0];
    let radius = js::max(js::hypot3(mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]) / 2.0, 1.0);
    let half_v = rad(fov / 2.0);
    let half_h = js::atan(js::tan(half_v) * aspect);
    let distance = (radius / js::sin(js::min(half_v, half_h))) * margin;
    let off = [pos[0] - centre[0], pos[1] - centre[1], pos[2] - centre[2]];
    let flat = js::hypot(&[off[0], off[1]]);
    let from = if flat > 1e-6 { js::atan2(off[1], off[0]) } else { -std::f64::consts::PI / 2.0 };
    let rise = js::min(rad(60.0), js::max(rad(15.0), js::atan2(off[2], flat)));
    let deg = |r: f64| (r * 180.0) / std::f64::consts::PI;
    [centre[0], centre[1], centre[2], distance, deg(from), deg(rise)]
}

/// The fast lane's form of this module's number-only operations (lib.rs `fast`): op 15 fitDistance(radius, angle), op 6
/// cameraAt(path, t) with the path flat: [type, points' count of numbers, the numbers, keys' count, the seven-number keys, t].
/// The same answers as the general op 2306, without the message.
pub fn fast(own: u32, input: &[f64], out: &mut Vec<f64>) -> bool {
    match own {
        15 if input.len() == 2 => {
            let (radius, angle) = (input[0], input[1]);
            out.push((radius / js::sin(rad(clamp(angle, MIN_ANGLE, MAX_ANGLE)) / 2.0)) * 1.1);
            true
        }
        16 if input.len() == 12 => {
            out.extend_from_slice(&spin_setup(&input[0..3], &input[3..6], &input[6..9], input[9], input[10], input[11]));
            true
        }
        17 if input.len() == 7 => {
            // 2317 spinPath(centre x y z, distance, from, rise, angle): the path flat, as cameraAt's input lays a path out
            let (points, keys) = spin_path(v(input[0], input[1], input[2]), input[3], input[4], input[5], input[6]);
            push_path_flat(0, &points, &keys, out);
            true
        }
        21 if input.len() == 2 => {
            // 2321 cameraAtHeld(key, t): the camera on a held path (a seven-number answer), or the single number -1 when the
            // key is not held (the TypeScript holds the path again and asks once more)
            let Some(key) = key_of(input[0]) else { return false };
            let t = input[1];
            match HELD_PATHS.with(|h| h.borrow().get(&key).map(|pr| camera_at(pr, t))) {
                None => {
                    out.push(-1.0);
                    true
                }
                Some(Ok(c)) => {
                    out.extend_from_slice(&[c.eye.x, c.eye.y, c.eye.z, c.target.x, c.target.y, c.target.z, c.angle]);
                    true
                }
                Some(Err(_)) => false,
            }
        }
        6 => {
            let Some((p, end)) = path_flat(input) else { return false };
            if input.len() != end + 1 {
                return false;
            }
            let Ok(pr) = prepare(p) else { return false };
            match camera_at(&pr, input[end]) {
                Ok(c) => {
                    out.extend_from_slice(&[c.eye.x, c.eye.y, c.eye.z, c.target.x, c.target.y, c.target.z, c.angle]);
                    true
                }
                Err(_) => false,
            }
        }
        _ => false,
    }
}

/// A path read flat (the fast lane's layout, see `fast`), and the index after it; None when it is not well formed
/// (the TypeScript then runs its own body).
fn path_flat(input: &[f64]) -> Option<(Path, usize)> {
    let kind = *input.first()? as u32;
    let np = *input.get(1)? as usize;
    if np % 3 != 0 || input.len() < 2 + np + 1 {
        return None;
    }
    let pts = &input[2..2 + np];
    let nk = input[2 + np] as usize;
    let kstart = 3 + np;
    if nk % 7 != 0 || input.len() < kstart + nk {
        return None;
    }
    let points = points_of(pts).ok()?;
    let keys = keys_of(&input[kstart..kstart + nk]).ok()?;
    if keys.iter().any(|k| k.at >= points.len()) {
        return None;
    }
    Some((Path { kind, points, keys }, kstart + nk))
}
