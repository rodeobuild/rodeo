//! gridLineShapes.ts's grid line, step for step (the same float operations in the same order as gridLineTs): op 801
//! gridLine(path, look). The path is one flat Float64Array of (x, y) pairs; the look is the object the TypeScript takes.
//! Its label must be a string (its length counted in UTF-16 units, as JavaScript counts it) and its numbers numbers, or the
//! input is handed to the TypeScript (to_typescript). Its bubbles are read as the TypeScript reads them: "both", "none" and
//! "start" by their names, anything else as the end (as `[look.bubbles]` gives the TypeScript one end to draw).

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

const LABEL_SHARE: f64 = 0.6;
const LABEL_FIT: f64 = 0.8;
/// stage's markerShapes CHAR_WIDTH, kept in step with it.
const CHAR_WIDTH: f64 = 0.6;

#[derive(Clone, Copy)]
struct P {
    x: f64,
    y: f64,
}

fn add(a: P, b: P, k: f64) -> P {
    P { x: a.x + b.x * k, y: a.y + b.y * k }
}

/// geom's dist: Math.hypot of the difference.
fn dist(a: P, b: P) -> f64 {
    js::hypot(&[a.x - b.x, a.y - b.y])
}

/// The unit direction from `a` to `b`, or None when they meet.
fn unit(a: P, b: P) -> Option<P> {
    let d = dist(a, b);
    if d > 0.0 {
        Some(P { x: (b.x - a.x) / d, y: (b.y - a.y) / d })
    } else {
        None
    }
}

/// The way out of the path past its start (`start`) or its end: from the nearest other point toward that end.
fn outward(path: &[P], start: bool) -> Option<P> {
    let rev: Vec<P> = if start { Vec::new() } else { path.iter().rev().copied().collect() };
    let pts: &[P] = if start { path } else { &rev };
    for i in 1..pts.len() {
        if let Some(u) = unit(pts[i], pts[0]) {
            return Some(u);
        }
    }
    None
}

fn pt_value(p: P) -> Value {
    Value::from(Obj::new().set("x", p.x).set("y", p.y))
}

fn ring_value(ring: &[P]) -> Value {
    Value::Arr(ring.iter().map(|p| pt_value(*p)).collect())
}

fn text_value(anchor: P, text: &str, height: f64) -> Value {
    Value::from(
        Obj::new()
            .set("at", pt_value(anchor))
            .set("text", text)
            .set("height", height)
            .set("justify", "centre"),
    )
}

fn num(v: &Value) -> Result<f64, String> {
    match v {
        Value::Num(n) => Ok(*n),
        _ => Err(to_typescript("a grid line's number is not a number")),
    }
}

/// gridLine(path, look): the drawing, or null when the path has no length or the bubble no size.
fn grid_line(path: &[P], label: &str, r: f64, shoulder_start: f64, shoulder_end: f64, both: bool, none: bool, start_only: bool) -> Result<Value, String> {
    if path.len() < 2 || !(r > 0.0) || outward(path, true).is_none() {
        return Ok(Value::Null);
    }
    // which ends get a bubble, in the TypeScript's order: start first when both
    let ends: Vec<bool> = if both {
        vec![true, false]
    } else if none {
        Vec::new()
    } else {
        vec![start_only]
    };
    let mut lines: Vec<Vec<P>> = vec![path.to_vec()];
    let mut circles: Vec<(P, f64)> = Vec::new();
    let mut texts: Vec<Value> = Vec::new();
    let len = label.encode_utf16().count() as f64;
    let height = js::min(LABEL_SHARE * r, (2.0 * LABEL_FIT * r) / (CHAR_WIDTH * js::max(1.0, len)));
    for start in ends {
        let at = if start { path[0] } else { path[path.len() - 1] };
        let u = match outward(path, start) {
            Some(u) => u,
            None => return Err(to_typescript("a grid line's way out is missing")),
        };
        let shoulder = js::max(0.0, if start { shoulder_start } else { shoulder_end });
        if shoulder > 0.0 {
            lines.push(vec![at, add(at, u, shoulder)]);
        }
        let c = add(at, u, shoulder + r);
        circles.push((c, r));
        if !label.is_empty() {
            texts.push(text_value(c, label, height));
        }
    }
    Ok(Value::from(
        Obj::new()
            .set("outlines", Value::Arr(Vec::new()))
            .set("lines", Value::Arr(lines.iter().map(|l| ring_value(l)).collect()))
            .set(
                "circles",
                Value::Arr(circles.iter().map(|(c, r)| Value::from(Obj::new().set("center", pt_value(*c)).set("radius", *r))).collect()),
            )
            .set("filled", Value::Arr(Vec::new()))
            .set("texts", Value::Arr(texts)),
    ))
}

fn read_pt(v: &Value) -> Result<P, String> {
    match v.nums() {
        Some(n) if n.len() == 2 => Ok(P { x: n[0], y: n[1] }),
        _ => Err(to_typescript("a point is a pair of numbers")),
    }
}

fn read_path(v: &Value) -> Result<Vec<P>, String> {
    let flat = v.nums().ok_or_else(|| to_typescript("the path is a list of numbers"))?;
    if flat.len() % 2 != 0 {
        return Err(to_typescript("the path comes in pairs"));
    }
    Ok(flat.chunks_exact(2).map(|c| P { x: c[0], y: c[1] }).collect())
}

/// the points as a list of {x, y} (a path's answer), or null when it has none
fn path_value(pts: Option<Vec<P>>) -> Value {
    match pts {
        Some(p) => ring_value(&p),
        None => Value::Null,
    }
}

/// offsetPath(path, by): `path` offset `by` to its left, each corner where its offset sides meet; null when fewer than two points remain.
fn offset_path(path: &[P], by: f64) -> Result<Option<Vec<P>>, String> {
    // path.filter((p, i) => i === 0 || dist(p, path[i - 1]) > 0)
    let mut pts: Vec<P> = Vec::new();
    for (i, &p) in path.iter().enumerate() {
        if i == 0 || dist(p, path[i - 1]) > 0.0 {
            pts.push(p);
        }
    }
    if pts.len() < 2 {
        return Ok(None);
    }
    // sides: each segment's offset ends and unit direction
    let mut sides: Vec<(P, P, P)> = Vec::with_capacity(pts.len() - 1);
    for i in 0..pts.len() - 1 {
        let b = pts[i + 1];
        let u = match unit(pts[i], b) {
            Some(u) => u,
            None => return Err(to_typescript("a path's segment has no length")),
        };
        let n = P { x: -u.y, y: u.x };
        sides.push((add(pts[i], n, by), add(b, n, by), u));
    }
    let mut out: Vec<P> = vec![sides[0].0];
    for i in 1..sides.len() {
        let (sa, _, su) = sides[i - 1];
        let (ta, _, tu) = sides[i];
        let cross = su.x * tu.y - su.y * tu.x;
        if cross.abs() < 1e-9 {
            out.push(ta);
            continue;
        }
        // where the offset sides' lines meet
        let k = ((ta.x - sa.x) * tu.y - (ta.y - sa.y) * tu.x) / cross;
        out.push(add(sa, su, k));
    }
    out.push(sides[sides.len() - 1].1);
    Ok(Some(out))
}

/// sideOf(path, p): how far p lies to the left of the path (negative: to its right), from the nearest of its sides.
fn side_of(path: &[P], p: P) -> f64 {
    let mut best = f64::INFINITY;
    let mut signed = 0.0;
    for i in 1..path.len() {
        let a = path[i - 1];
        let u = match unit(a, path[i]) {
            Some(u) => u,
            None => continue,
        };
        let len = dist(a, path[i]);
        let t = js::max(0.0, js::min(len, (p.x - a.x) * u.x + (p.y - a.y) * u.y));
        let q = add(a, u, t);
        let d = dist(p, q);
        if d < best {
            best = d;
            signed = u.x * (p.y - a.y) - u.y * (p.x - a.x);
        }
    }
    signed
}

/// turnedPath(path, centre, angle): `path` turned `angle` radians about `centre`.
fn turned_path(path: &[P], centre: P, angle: f64) -> Vec<P> {
    let c = js::cos(angle);
    let s = js::sin(angle);
    path.iter()
        .map(|p| P {
            x: centre.x + (p.x - centre.x) * c - (p.y - centre.y) * s,
            y: centre.y + (p.x - centre.x) * s + (p.y - centre.y) * c,
        })
        .collect()
}

/// along(a, b, p): the point on the line through a and b nearest p (a itself when they meet).
fn along(a: P, b: P, p: P) -> P {
    match unit(a, b) {
        None => a,
        Some(u) => {
            let t = (p.x - a.x) * u.x + (p.y - a.y) * u.y;
            add(a, u, t)
        }
    }
}

/// radialPath(centre, start, to): from start along the ray from the centre to where `to` falls; null when the start is on
/// the centre or the line has no length.
fn radial_path(centre: P, start: P, to: P) -> Option<Vec<P>> {
    unit(centre, start)?;
    let end = along(centre, start, to);
    if dist(start, end) > 0.0 {
        Some(vec![start, end])
    } else {
        None
    }
}

fn is_digit(c: u16) -> bool {
    (b'0' as u16..=b'9' as u16).contains(&c)
}

fn is_upper(c: u16) -> bool {
    (b'A' as u16..=b'Z' as u16).contains(&c)
}

fn is_lower(c: u16) -> bool {
    (b'a' as u16..=b'z' as u16).contains(&c)
}

/// nextNumber: a run of digits, any points between them kept in place, one more: 1.9 → 2.0, 3.09 → 3.10, 99 → 100.
fn next_number(block: &[u16]) -> Vec<u16> {
    let mut out = block.to_vec();
    for i in (0..out.len()).rev() {
        if out[i] == b'.' as u16 {
            continue;
        }
        if out[i] != b'9' as u16 {
            out[i] += 1;
            return out;
        }
        out[i] = b'0' as u16;
    }
    let mut v = vec![b'1' as u16];
    v.extend(out);
    v
}

/// nextLetters: a run of letters of one case, one more (Z → AA, ZZ → AAA; mixed letters step the last, carrying: AZ → BA).
fn next_letters(block: &[u16]) -> Vec<u16> {
    let upper = is_upper(block[0]);
    let first = if upper { b'A' as u16 } else { b'a' as u16 };
    let last = if upper { b'Z' as u16 } else { b'z' as u16 };
    if block.iter().all(|&c| c == block[0]) {
        return if block[0] == last { vec![first; block.len() + 1] } else { vec![block[0] + 1; block.len()] };
    }
    let mut out = block.to_vec();
    for i in (0..out.len()).rev() {
        if out[i] != last {
            out[i] += 1;
            return out;
        }
        out[i] = first;
    }
    let mut v = vec![first];
    v.extend(out);
    v
}

/// increment: the label after `label`, only its rightmost run of digits or of letters of one case stepping on.
fn increment(label: &[u16]) -> Vec<u16> {
    let mut end = label.len();
    while end > 0 && !is_digit(label[end - 1]) && !is_upper(label[end - 1]) && !is_lower(label[end - 1]) {
        end -= 1;
    }
    if end == 0 {
        let mut v = label.to_vec();
        v.push(b'1' as u16);
        return v;
    }
    let mut start = end - 1;
    let join = |head: &[u16], mid: Vec<u16>, tail: &[u16]| -> Vec<u16> {
        let mut v = head.to_vec();
        v.extend(mid);
        v.extend_from_slice(tail);
        v
    };
    if is_digit(label[start]) {
        // a point between digits belongs to the number (A1.9 → A2.0); after a letter it doesn't (01c.9 → 01c.10)
        while start > 0 && (is_digit(label[start - 1]) || (label[start - 1] == b'.' as u16 && start >= 2 && is_digit(label[start - 2]))) {
            start -= 1;
        }
        return join(&label[..start], next_number(&label[start..end]), &label[end..]);
    }
    let same: fn(u16) -> bool = if is_upper(label[start]) { is_upper } else { is_lower };
    while start > 0 && same(label[start - 1]) {
        start -= 1;
    }
    join(&label[..start], next_letters(&label[start..end]), &label[end..])
}

/// nextGridLabel(label, skip): the label after `label`, stepping past any label holding a character of `skip` (not digits,
/// not whitespace).
fn next_grid_label(label: &[u16], skip: &str) -> Vec<u16> {
    let avoid: Vec<char> = skip.chars().filter(|&c| avoids(c)).collect();
    next_grid_label_avoiding(label, &avoid)
}

/// Whether a character of a skip string is avoided: not a digit and not whitespace.
fn avoids(c: char) -> bool {
    let mut b = [0u8; 4];
    !('0'..='9').contains(&c) && !js::trim(c.encode_utf8(&mut b)).is_empty()
}

/// Whether `hay` holds the UTF-16 units of `c` in a row (JavaScript's `includes` for one character, no string made).
fn holds(hay: &[u16], c: char) -> bool {
    let mut b = [0u16; 2];
    let needle = c.encode_utf16(&mut b);
    hay.windows(needle.len()).any(|w| w == needle)
}

/// The label after `label`, stepping on while it holds a character of `avoid` the label itself doesn't (at most 1000 steps).
/// With nothing to avoid (the usual case) the label is just its increment.
fn next_grid_label_avoiding(label: &[u16], avoid: &[char]) -> Vec<u16> {
    let mut next = increment(label);
    if avoid.is_empty() {
        return next;
    }
    for _ in 0..1000 {
        let hit = avoid.iter().any(|&c| holds(&next, c) && !holds(label, c));
        if !hit {
            break;
        }
        next = increment(&next);
    }
    next
}

/// The module's operations: op 1 gridLine(path, look), 2 nextGridLabel(label, skip), 3 offsetPath(path, by), 4 radialPath
/// (centre, start, to), 5 sideOf(path, p), 6 turnedPath(path, centre, angle).
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        2 => {
            let label = match input.at(0) {
                Value::Str(s) => s.clone(),
                _ => return Err(to_typescript("a grid label is a string")),
            };
            let skip = match input.at(1) {
                Value::Str(s) => s.clone(),
                _ => return Err(to_typescript("a grid label's skip is a string")),
            };
            let label16: Vec<u16> = label.encode_utf16().collect();
            let next = next_grid_label(&label16, &skip);
            match String::from_utf16(&next) {
                Ok(text) => Ok(Value::Str(text)),
                Err(_) => Err(to_typescript("a grid label has a lone surrogate")),
            }
        }
        3 => {
            let path = read_path(input.at(0))?;
            let by = num(input.at(1))?;
            Ok(path_value(offset_path(&path, by)?))
        }
        4 => Ok(match radial_path(read_pt(input.at(0))?, read_pt(input.at(1))?, read_pt(input.at(2))?) {
            Some(p) => ring_value(&p),
            None => Value::Null,
        }),
        5 => Ok(Value::Num(side_of(&read_path(input.at(0))?, read_pt(input.at(1))?))),
        6 => Ok(ring_value(&turned_path(&read_path(input.at(0))?, read_pt(input.at(1))?, num(input.at(2))?))),
        // gridLine(path, look)
        1 => {
            let flat = input.at(0).nums().ok_or("the path is a list of numbers")?;
            if flat.len() % 2 != 0 {
                return Err("the path comes in pairs".into());
            }
            let path: Vec<P> = flat.chunks_exact(2).map(|c| P { x: c[0], y: c[1] }).collect();
            let look = input.at(1);
            let label = match look.get("label") {
                Value::Str(s) => s.as_str(),
                _ => return Err(to_typescript("a grid line's label is not a string")),
            };
            let r = num(look.get("r"))?;
            let shoulder_start = num(look.get("shoulderStart"))?;
            let shoulder_end = num(look.get("shoulderEnd"))?;
            let bubbles = look.get("bubbles").as_str();
            let both = bubbles == Some("both");
            let none = bubbles == Some("none");
            let start_only = bubbles == Some("start");
            grid_line(&path, label, r, shoulder_start, shoulder_end, both, none, start_only)
        }
        _ => Err(format!("no operation {own}")),
    }
}

/// The fast lane's form of this module's number-only operations (lib.rs `fast`): op 2 nextGridLabel (the label's UTF-16
/// units, then the skip's code points, the label's length first; the next label's UTF-16 units out), op 3 offsetPath
/// (the path's pairs, then `by`; the offset points' pairs out, none for no path), op 5 sideOf (the path's pairs, then the
/// point; one number). A shape the general call would refuse gives false, so the TypeScript body answers it.
pub fn fast(own: u32, input: &[f64], out: &mut Vec<f64>) -> bool {
    match own {
        2 => {
            let Some(&l) = input.first() else { return false };
            if !(l >= 0.0) || l.fract() != 0.0 || input.len() as f64 - 1.0 < l {
                return false;
            }
            let l = l as usize;
            let mut label16: Vec<u16> = Vec::with_capacity(l);
            for &u in &input[1..1 + l] {
                if !(u >= 0.0 && u <= 65535.0 && u.fract() == 0.0) {
                    return false;
                }
                label16.push(u as u16);
            }
            let mut avoid: Vec<char> = Vec::new();
            for &c in &input[1 + l..] {
                match (c >= 0.0 && c.fract() == 0.0).then(|| char::from_u32(c as u32)).flatten() {
                    Some(ch) => {
                        if avoids(ch) {
                            avoid.push(ch);
                        }
                    }
                    None => return false,
                }
            }
            let next = next_grid_label_avoiding(&label16, &avoid);
            if !char::decode_utf16(next.iter().copied()).all(|r| r.is_ok()) {
                return false;
            }
            out.extend(next.iter().map(|&u| u as f64));
            true
        }
        3 => {
            if input.is_empty() || (input.len() - 1) % 2 != 0 {
                return false;
            }
            let path: Vec<P> = input[..input.len() - 1].chunks_exact(2).map(|c| P { x: c[0], y: c[1] }).collect();
            match offset_path(&path, input[input.len() - 1]) {
                Ok(Some(pts)) => {
                    for p in pts {
                        out.extend_from_slice(&[p.x, p.y]);
                    }
                    true
                }
                Ok(None) => true,
                Err(_) => false,
            }
        }
        5 => {
            if input.len() < 2 || input.len() % 2 != 0 {
                return false;
            }
            let n = input.len() - 2;
            let path: Vec<P> = input[..n].chunks_exact(2).map(|c| P { x: c[0], y: c[1] }).collect();
            out.push(side_of(&path, P { x: input[n], y: input[n + 1] }));
            true
        }
        _ => false,
    }
}
