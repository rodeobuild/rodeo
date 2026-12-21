//! build.ts in Rust, step for step (the same float operations in the same order, the same messages), for the operations
//! of the build range (601 to 999; each operation here is its own number less 600). Operation 1 is partShape, the
//! triangles of one shape of a part (a box, or an outline, rect or circle with a plane, from and to), extruded square
//! to its plane and earcut as the TypeScript does it. The part's csg (union, subtract, clean, outward) stays in the
//! TypeScript, between the shapes and the mesh.
//!
//! A shape's input is its where (the element's name for errors), its list ("add" or "cut"), its index and its spec.
//! An error is returned as the message the TypeScript throws, so it reads the same.

use rodeo_format::earcut::earcut;
use rodeo_format::js;
use rodeo_format::Value;

const PLANES: [&str; 3] = ["xy", "xz", "yz"];

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct P {
    pub x: f64,
    pub y: f64,
}

fn p(x: f64, y: f64) -> P {
    P { x, y }
}

fn sub(a: P, b: P) -> P {
    p(a.x - b.x, a.y - b.y)
}

fn cross(a: P, b: P) -> f64 {
    a.x * b.y - a.y * b.x
}

fn dist(a: P, b: P) -> f64 {
    js::hypot(&[a.x - b.x, a.y - b.y])
}

fn rad(deg: f64) -> f64 {
    (deg * std::f64::consts::PI) / 180.0
}

/// build.ts's signedArea: half the shoelace sum, counter-clockwise positive.
pub fn signed_area(poly: &[P]) -> f64 {
    let n = poly.len();
    let mut s = 0.0;
    for i in 0..n {
        s += cross(poly[i], poly[(i + 1) % n]);
    }
    s / 2.0
}

/// ccwLoop: the loop wound counter-clockwise (a copy).
pub(crate) fn ccw_loop(poly: &[P]) -> Vec<P> {
    if signed_area(poly) < 0.0 {
        poly.iter().rev().copied().collect()
    } else {
        poly.to_vec()
    }
}

/// The corners of `poly` whose next corner (cyclically) is farther than `tol` away, in order (a loop: the iterator chain cost more).
fn spaced(poly: &[P], tol: f64) -> Vec<P> {
    let n = poly.len();
    let mut out = Vec::with_capacity(n);
    for i in 0..n {
        if dist(poly[i], poly[(i + 1) % n]) > tol {
            out.push(poly[i]);
        }
    }
    out
}

/// tidy: the loop without repeated corners (a closing repeat included) or corners within `tol` of a straight line.
pub fn tidy(poly: &[P], tol: f64) -> Vec<P> {
    let mut pts: Vec<P> = spaced(poly, tol);
    let mut changed = true;
    while changed && pts.len() > 3 {
        changed = false;
        let mut i = 0usize;
        while i < pts.len() && pts.len() > 3 {
            let m = pts.len();
            let a = pts[(i + m - 1) % m];
            let b = pts[i];
            let c = pts[(i + 1) % m];
            let ac = dist(a, c);
            let off = if ac > 0.0 { cross(sub(c, a), sub(b, a)).abs() / ac } else { dist(a, b) };
            if off <= tol || dist(a, c) < tol {
                pts.remove(i);
                changed = true;
            } else {
                i += 1;
            }
        }
    }
    if pts.len() >= 3 {
        spaced(&pts, tol)
    } else {
        pts
    }
}

fn segments_meet(a: P, b: P, c: P, d: P) -> bool {
    let eps = 1e-9 * js::max(1.0, dist(a, b) * dist(c, d));
    let d1 = cross(sub(b, a), sub(c, a));
    let d2 = cross(sub(b, a), sub(d, a));
    let d3 = cross(sub(d, c), sub(a, c));
    let d4 = cross(sub(d, c), sub(b, c));
    if ((d1 > eps && d2 < -eps) || (d1 < -eps && d2 > eps)) && ((d3 > eps && d4 < -eps) || (d3 < -eps && d4 > eps)) {
        return true;
    }
    let within = |p: P, q: P, r: P| -> bool {
        js::min(p.x, q.x) - 1e-9 <= r.x && r.x <= js::max(p.x, q.x) + 1e-9 && js::min(p.y, q.y) - 1e-9 <= r.y && r.y <= js::max(p.y, q.y) + 1e-9
    };
    (d1.abs() <= eps && within(a, b, c)) || (d2.abs() <= eps && within(a, b, d)) || (d3.abs() <= eps && within(c, d, a)) || (d4.abs() <= eps && within(c, d, b))
}

/// isSimple: whether no two edges of the loop cross or touch, other than neighbours at their shared corner.
pub fn is_simple(poly: &[P]) -> bool {
    let n = poly.len();
    if n < 3 {
        return false;
    }
    for i in 0..n {
        for j in (i + 2)..n {
            if i == 0 && j == n - 1 {
                continue;
            }
            if segments_meet(poly[i], poly[(i + 1) % n], poly[j], poly[(j + 1) % n]) {
                return false;
            }
        }
    }
    true
}

/// roundedRect: a rectangle with its corners rounded by `round` (8 steps a corner), counter-clockwise.
fn rounded_rect(u0: f64, v0: f64, u1: f64, v1: f64, round: f64) -> Vec<P> {
    let r = js::min(js::min(round, (u1 - u0) / 2.0), (v1 - v0) / 2.0);
    if !(r > 0.01) {
        return vec![p(u0, v0), p(u1, v0), p(u1, v1), p(u0, v1)];
    }
    let corners = [(u1 - r, v0 + r, -90.0), (u1 - r, v1 - r, 0.0), (u0 + r, v1 - r, 90.0), (u0 + r, v0 + r, 180.0)];
    let mut out = Vec::new();
    for (cu, cv, a0) in corners {
        for k in 0..=8 {
            let a = a0 + (90.0 * k as f64) / 8.0;
            out.push(p(cu + r * js::cos(rad(a)), cv + r * js::sin(rad(a))));
        }
    }
    tidy(&out, 0.001)
}

/// circle: a regular polygon round c, counter-clockwise.
pub(crate) fn circle(c: P, r: f64, n: usize) -> Vec<P> {
    (0..n)
        .map(|i| {
            let a = 0.0 + (2.0 * std::f64::consts::PI * i as f64) / n as f64;
            p(c.x + r * js::cos(a), c.y + r * js::sin(a))
        })
        .collect()
}

/// partPrism: a loop's triangles extruded from w0 to w1 along the plane's third axis, x y z each corner.
fn part_prism(loop_: &[P], plane: &str, w0: f64, w1: f64) -> Vec<f64> {
    let place = |u: f64, v: f64, w: f64| -> [f64; 3] {
        match plane {
            "xy" => [u, v, w],
            "xz" => [u, w, v],
            _ => [w, u, v],
        }
    };
    let mut out: Vec<f64> = Vec::new();
    let flat: Vec<f64> = loop_.iter().flat_map(|q| [q.x, q.y]).collect();
    let caps = earcut(&flat, &[], 2);
    let mut i = 0usize;
    while i + 2 < caps.len() {
        let (a, b, c) = (loop_[caps[i]], loop_[caps[i + 1]], loop_[caps[i + 2]]);
        for q in [place(a.x, a.y, w1), place(b.x, b.y, w1), place(c.x, c.y, w1)] {
            out.extend_from_slice(&q);
        }
        for q in [place(a.x, a.y, w0), place(c.x, c.y, w0), place(b.x, b.y, w0)] {
            out.extend_from_slice(&q);
        }
        i += 3;
    }
    let n = loop_.len();
    for i in 0..n {
        let (a, b) = (loop_[i], loop_[(i + 1) % n]);
        for q in [place(a.x, a.y, w0), place(b.x, b.y, w0), place(b.x, b.y, w1)] {
            out.extend_from_slice(&q);
        }
        for q in [place(a.x, a.y, w0), place(b.x, b.y, w1), place(a.x, a.y, w1)] {
            out.extend_from_slice(&q);
        }
    }
    out
}

/// isNum: a finite number.
pub(crate) fn is_num(v: &Value) -> Option<f64> {
    match v {
        Value::Num(x) if x.is_finite() => Some(*x),
        _ => None,
    }
}

/// n numbers, as an array (the TypeScript's Array.isArray and every isNum), or None.
pub(crate) fn nums_n(v: &Value, n: usize) -> Option<Vec<f64>> {
    match v {
        Value::Arr(items) if items.len() == n => items.iter().map(is_num).collect(),
        Value::Nums(ns) if ns.len() == n && ns.iter().all(|x| x.is_finite()) => Some(ns.clone()),
        _ => None,
    }
}

/// A point: [x, y] of two numbers, or {x, y} (the TypeScript's two forms in outline).
pub(crate) fn point_of(v: &Value) -> Option<P> {
    match v {
        Value::Arr(items) if items.len() == 2 => Some(p(is_num(&items[0])?, is_num(&items[1])?)),
        Value::Nums(ns) if ns.len() == 2 && ns.iter().all(|x| x.is_finite()) => Some(p(ns[0], ns[1])),
        Value::Obj(_) => Some(p(is_num(v.get("x"))?, is_num(v.get("y"))?)),
        _ => None,
    }
}

/// The plane's name ("xy", "xz" or "yz"), a string in the list, or the message the TypeScript gives.
fn plane_of(v: &Value) -> Result<&'static str, ()> {
    match v {
        Value::Str(s) => PLANES.iter().copied().find(|x| x == s).ok_or(()),
        _ => Err(()),
    }
}

/// One shape of a part as triangles (x y z a corner, 9 numbers a triangle): build.ts's partShape. The error is the
/// message the TypeScript throws, naming the element (where), the list and the shape's number.
pub fn part_shape(where_: &str, list: &str, i: usize, s: &Value) -> Result<Vec<f64>, String> {
    let fail = |m: &str| -> String { format!("{where_}: {list} {}: {m}", i + 1) };
    let entries = match s {
        Value::Obj(kv) => kv,
        _ => return Err(fail("must be an object")),
    };
    let extra: Vec<&str> = entries.iter().map(|(k, _)| k.as_str()).filter(|k| !["box", "plane", "from", "to", "outline", "rect", "round", "circle", "sides"].contains(k)).collect();
    if !extra.is_empty() {
        let word = if extra.len() == 1 { "" } else { "s" };
        return Err(fail(&format!("unknown field{word} {}", extra.join(", "))));
    }
    let present = |key: &str| !s.get(key).is_undefined();
    if present("box") {
        let Some(v) = nums_n(s.get("box"), 6) else {
            return Err(fail("box ([x0, y0, z0, x1, y1, z1]) must be 6 numbers"));
        };
        let (a, b, c, d, e, f) = (v[0], v[1], v[2], v[3], v[4], v[5]);
        let (x0, x1) = (js::min(a, d), js::max(a, d));
        let (y0, y1) = (js::min(b, e), js::max(b, e));
        let (z0, z1) = (js::min(c, f), js::max(c, f));
        if !(x1 - x0 > 0.01 && y1 - y0 > 0.01 && z1 - z0 > 0.01) {
            return Err(fail("box has no size"));
        }
        return Ok(part_prism(&[p(x0, y0), p(x1, y0), p(x1, y1), p(x0, y1)], "xy", z0, z1));
    }
    let plane_value = s.get("plane");
    let plane = match plane_value {
        Value::Undefined | Value::Null => "xy",
        other => plane_of(other).map_err(|_| fail("plane is one of xy, xz, yz"))?,
    };
    let (from, to) = (is_num(s.get("from")), is_num(s.get("to")));
    let (Some(from), Some(to)) = (from, to) else {
        let axis = if plane == "xy" {
            "z"
        } else if plane == "xz" {
            "y"
        } else {
            "x"
        };
        return Err(fail(&format!("from and to are needed: where it runs along {axis}")));
    };
    let (w0, w1) = (js::min(from, to), js::max(from, to));
    if !(w1 - w0 > 0.01) {
        return Err(fail("from and to must differ"));
    }
    let loop_: Vec<P> = if present("outline") {
        let pts: Vec<Option<P>> = match s.get("outline") {
            Value::Arr(items) => items.iter().map(point_of).collect(),
            Value::Nums(ns) => ns.iter().map(|_| None).collect(),
            _ => Vec::new(),
        };
        if pts.len() < 3 || pts.iter().any(|q| q.is_none()) {
            return Err(fail("outline must be at least 3 points [u, v]"));
        }
        let pts: Vec<P> = pts.into_iter().flatten().collect();
        let l = tidy(&pts, 0.001);
        if l.len() < 3 {
            return Err(fail("outline needs at least 3 distinct corners"));
        }
        if !is_simple(&l) {
            return Err(fail("outline crosses itself"));
        }
        l
    } else if present("rect") {
        let Some(v) = nums_n(s.get("rect"), 4) else {
            return Err(fail("rect ([u0, v0, u1, v1]) must be 4 numbers"));
        };
        let round = s.get("round");
        let round_value = if round.is_undefined() {
            0.0
        } else {
            match is_num(round) {
                Some(x) if x >= 0.0 => x,
                _ => return Err(fail("round must be a radius")),
            }
        };
        let (a, b, c, d) = (v[0], v[1], v[2], v[3]);
        rounded_rect(js::min(a, c), js::min(b, d), js::max(a, c), js::max(b, d), round_value)
    } else if present("circle") {
        let Some(v) = nums_n(s.get("circle"), 3) else {
            return Err(fail("circle ([u, v, radius]) must be 3 numbers"));
        };
        let (u, vv, radius) = (v[0], v[1], v[2]);
        if !(radius > 0.0) {
            return Err(fail("circle's radius must be more than 0"));
        }
        let sides_value = s.get("sides");
        let sides = if sides_value.is_undefined() {
            32
        } else {
            match is_num(sides_value) {
                Some(x) if x.fract() == 0.0 && (3.0..=128.0).contains(&x) => x as usize,
                _ => return Err(fail("sides must be a whole number from 3 to 128")),
            }
        };
        circle(p(u, vv), radius, sides)
    } else {
        return Err(fail("give a box, or an outline, rect or circle with a plane, from and to"));
    };
    if signed_area(&loop_).abs() < 0.01 {
        return Err(fail("it has no area"));
    }
    Ok(part_prism(&ccw_loop(&loop_), plane, w0, w1))
}

/// The operations of build.ts: 1 partShape(where, list, i, spec).
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        2 => crate::solids::call(own, input),
        3 => {
            let tris = input.at(0).nums().ok_or("the triangles are a list of numbers")?;
            Ok(match crate::solids::part_mesh(&tris) {
                Some(s) => crate::solids::shape_value(&s),
                None => Value::Null,
            })
        }
        1 => {
            let where_ = input.at(0).as_str().ok_or("the element's name is a string")?;
            let list = input.at(1).as_str().ok_or("the list is a string")?;
            let i = input.at(2).as_f64().ok_or("the index is a number")?;
            let tris = part_shape(where_, list, i as usize, input.at(3))?;
            Ok(Value::Arr(tris.into_iter().map(Value::Num).collect()))
        }
        4 => crate::walls::call(own, input),
        5..=13 => crate::elements::call(own, input),
        14 => crate::roofs::call(own, input),
        _ => Err(format!("no operation {}", own + 600)),
    }
}
