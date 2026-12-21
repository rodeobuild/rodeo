//! ../src/customShapeMath.ts (paintOverTs, segmentsCrossTs, selfCrossesTs), step for step. Module 17 (custom shape maths).
//!   1700 paintOver(head, data, coverage, mask): the picture's pixels with the colour laid over them where the coverage
//!        says, as Bytes (the same length as the data). head = Float64Array [width, height, r, g, b, has mask];
//!        data = Bytes, four bytes a pixel (the raster's), coverage = Bytes, one a pixel, mask = Bytes, one a pixel (or
//!        empty when there is none). Each value written is Math.round then clamped to 0..255 (as Uint8ClampedArray does).
//!        Input shorter than the pixels' count is handed to the TypeScript (to_typescript).
//!   1701 selfCrosses(points): true when two edges of the closed outline that do not share an end cross. points is a
//!        Float64Array of x, y pairs.
//!   1702 segmentsCross(numbers): the eight numbers ax, ay, bx, by, cx, cy, dx, dy: whether the segments ab and cd cross
//!        strictly inside both.
//!   1703 boundsOf(points): the box round a set of points, as four numbers (boundsOf).
//!   1704 dragBox(start, end, shift, alt, aspect): the box a drag makes (dragBox).
//!   1705 fitPoints(points, box): the points fitted into the box (fitPoints).
//!   1706 placedBox(at, width, height, fromCentre): the box a placed shape takes (placedBox).
//!   1707 parsePath(d): the outlines a path string reads as, flat (parsePath); a string the TypeScript throws on is handed over.

use rodeo_format::js;
use rodeo_format::{wasm, Value};

fn bytes(v: &Value) -> Result<&[u8], String> {
    match v.as_bytes() {
        Some(b) => Ok(b),
        None => Err("a byte array".into()),
    }
}

fn flat(v: &Value) -> Result<&[f64], String> {
    match v {
        Value::F64s(f) => Ok(f),
        _ => Err("a Float64Array".into()),
    }
}

/// A Uint8ClampedArray store of a number: Math.round's value (already whole) clamped to 0..255, NaN as 0.
fn clamp8(x: f64) -> u8 {
    if x.is_nan() || x <= 0.0 {
        0
    } else if x >= 255.0 {
        255
    } else {
        x as u8
    }
}

/// segmentsCross: whether the segments ab and cd cross strictly inside both.
pub fn segments_cross(a: [f64; 2], b: [f64; 2], c: [f64; 2], d: [f64; 2]) -> bool {
    let side = |p: [f64; 2], q: [f64; 2], s: [f64; 2]| (q[0] - p[0]) * (s[1] - p[1]) - (q[1] - p[1]) * (s[0] - p[0]);
    let d1 = side(c, d, a);
    let d2 = side(c, d, b);
    let d3 = side(a, b, c);
    let d4 = side(a, b, d);
    d1 * d2 < 0.0 && d3 * d4 < 0.0
}

/// selfCrosses: any two edges of the closed outline that do not share an end cross.
pub fn self_crosses(points: &[[f64; 2]]) -> bool {
    let n = points.len();
    for i in 0..n {
        let a = points[i];
        let b = points[(i + 1) % n];
        for j in (i + 2)..n {
            if i == 0 && j == n - 1 {
                continue;
            }
            if segments_cross(a, b, points[j], points[(j + 1) % n]) {
                return true;
            }
        }
    }
    false
}

/// paintOver: the colour laid over the pixels where the coverage (and the mask) says, straight-alpha "over" compositing.
fn paint_over(width: usize, height: usize, colour: [f64; 3], data_in: &[u8], coverage: &[u8], mask: Option<&[u8]>) -> Vec<u8> {
    let mut data: Vec<u8> = data_in.to_vec();
    let [cr, cg, cb] = colour;
    for i in 0..width * height {
        let selected = match mask {
            Some(m) => m[i] as f64 / 255.0,
            None => 1.0,
        };
        let t = (coverage[i] as f64 / 255.0) * selected;
        if t <= 0.0 {
            continue;
        }
        let o = i * 4;
        let src_a = data[o + 3] as f64 / 255.0;
        let out_a = t + src_a * (1.0 - t);
        if out_a <= 0.0 {
            continue;
        }
        data[o] = clamp8(js::round((cr * t + data[o] as f64 * src_a * (1.0 - t)) / out_a));
        data[o + 1] = clamp8(js::round((cg * t + data[o + 1] as f64 * src_a * (1.0 - t)) / out_a));
        data[o + 2] = clamp8(js::round((cb * t + data[o + 2] as f64 * src_a * (1.0 - t)) / out_a));
        data[o + 3] = clamp8(js::round(out_a * 255.0));
    }
    data
}

/// boundsOf: the box [x0, y0, x1, y1] round the points (x, y pairs); no points give [0, 0, 0, 0].
fn bounds_of(pts: &[f64]) -> [f64; 4] {
    if pts.is_empty() {
        return [0.0; 4];
    }
    let (mut x0, mut y0, mut x1, mut y1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    for p in pts.chunks_exact(2) {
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
    [x0, y0, x1, y1]
}

/// dragBox: the box [x0, y0, x1, y1] for a drag from `start` to `end`, with Shift keeping `aspect` and Option (alt) drawing from
/// the centre (dragBox in customShapeMath.ts, step for step).
fn drag_box(start: [f64; 2], end: [f64; 2], shift: bool, alt: bool, aspect: f64) -> [f64; 4] {
    let dx = end[0] - start[0];
    let dy = end[1] - start[1];
    let mut w = dx.abs();
    let mut h = dy.abs();
    if shift && aspect > 0.0 {
        if w / aspect >= h {
            h = w / aspect;
        } else {
            w = h * aspect;
        }
    }
    if alt {
        return [start[0] - w, start[1] - h, start[0] + w, start[1] + h];
    }
    let sx = if dx < 0.0 { -1.0 } else { 1.0 };
    let sy = if dy < 0.0 { -1.0 } else { 1.0 };
    let ax = start[0] + sx * w;
    let ay = start[1] + sy * h;
    [js::min(start[0], ax), js::min(start[1], ay), js::max(start[0], ax), js::max(start[1], ay)]
}

/// fitPoints: the points (x, y pairs) fitted into the box [x0, y0, x1, y1]: the bounds stretched to the box, y flipped (the
/// shapes are written y down, a drawing's y runs up).
fn fit_points(pts: &[f64], to: [f64; 4]) -> Vec<f64> {
    let b = bounds_of(pts);
    let bw = b[2] - b[0];
    let bh = b[3] - b[1];
    let sx = if bw > 0.0 { (to[2] - to[0]) / bw } else { 0.0 };
    let sy = if bh > 0.0 { (to[3] - to[1]) / bh } else { 0.0 };
    let mut out = Vec::with_capacity(pts.len());
    for p in pts.chunks_exact(2) {
        out.push(to[0] + (p[0] - b[0]) * sx);
        out.push(to[3] - (p[1] - b[1]) * sy);
    }
    out
}

/// placedBox: the box [x0, y0, x1, y1] of a shape `w` by `h` placed with its top-left at `at`, or with its centre there.
fn placed_box(at: [f64; 2], w: f64, h: f64, from_centre: bool) -> [f64; 4] {
    let x0 = if from_centre { at[0] - w / 2.0 } else { at[0] };
    let y0 = if from_centre { at[1] - h / 2.0 } else { at[1] };
    [x0, y0, x0 + w, y0 + h]
}

/// The cubic and quadratic curve points parsePath adds, CURVE_STEPS to a curve (customShapeMath.ts).
const CURVE_STEPS: usize = 24;

fn cubic_at(a: [f64; 2], c1: [f64; 2], c2: [f64; 2], b: [f64; 2], u: f64) -> [f64; 2] {
    let v = 1.0 - u;
    let k0 = v * v * v;
    let k1 = 3.0 * v * v * u;
    let k2 = 3.0 * v * u * u;
    let k3 = u * u * u;
    [k0 * a[0] + k1 * c1[0] + k2 * c2[0] + k3 * b[0], k0 * a[1] + k1 * c1[1] + k2 * c2[1] + k3 * b[1]]
}

fn quad_at(a: [f64; 2], c: [f64; 2], b: [f64; 2], u: f64) -> [f64; 2] {
    let v = 1.0 - u;
    [
        v * v * a[0] + 2.0 * v * u * c[0] + u * u * b[0],
        v * v * a[1] + 2.0 * v * u * c[1] + u * u * b[1],
    ]
}

/// The end of the number that starts at `start` in a path string (the TOKEN pattern of customShapeMath.ts:
/// [-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?), or None when no number starts there.
fn number_end(b: &[u8], start: usize) -> Option<usize> {
    fn digits(b: &[u8], mut q: usize) -> (usize, bool) {
        let s = q;
        while q < b.len() && b[q].is_ascii_digit() {
            q += 1;
        }
        (q, q > s)
    }
    let mut p = start;
    if p < b.len() && (b[p] == b'-' || b[p] == b'+') {
        p += 1;
    }
    let (q, has) = digits(b, p);
    let mut end = if has {
        let after_dot = if q < b.len() && b[q] == b'.' { q + 1 } else { q };
        digits(b, after_dot).0
    } else if p < b.len() && b[p] == b'.' {
        let (q2, has2) = digits(b, p + 1);
        if !has2 {
            return None;
        }
        q2
    } else {
        return None;
    };
    if end < b.len() && (b[end] == b'e' || b[end] == b'E') {
        let mut q3 = end + 1;
        if q3 < b.len() && (b[q3] == b'-' || b[q3] == b'+') {
            q3 += 1;
        }
        let (q4, has_exp) = digits(b, q3);
        if has_exp {
            end = q4;
        }
    }
    Some(end)
}

/// The tokens of a path string, as customShapeMath.ts's match of TOKEN gives them: single ASCII letters, and numbers; any
/// other character is skipped.
fn path_tokens(d: &str) -> Vec<&str> {
    let b = d.as_bytes();
    let mut out = Vec::new();
    let mut p = 0;
    while p < b.len() {
        if b[p].is_ascii_alphabetic() {
            out.push(&d[p..p + 1]);
            p += 1;
        } else if let Some(end) = number_end(b, p) {
            out.push(&d[p..end]);
            p = end;
        } else {
            p += 1;
        }
    }
    out
}

/// One outline read from a path: its points, and whether a Z closed it.
struct Sub {
    pts: Vec<[f64; 2]>,
    closed: bool,
}

/// parsePath: the outlines of a path string (M, L, C, Q, Z, absolute), as parsePath in customShapeMath.ts reads them. None
/// where the TypeScript throws (the caller then hands over, so the TypeScript throws its own message).
fn parse_path(d: &str) -> Option<Vec<Sub>> {
    fn number(tokens: &[&str], i: &mut usize) -> Option<f64> {
        let t = *tokens.get(*i)?;
        *i += 1;
        let first = t.as_bytes()[0];
        if !(first == b'-' || first == b'+' || first == b'.' || first.is_ascii_digit()) {
            return None;
        }
        t.parse::<f64>().ok()
    }
    fn point(tokens: &[&str], i: &mut usize) -> Option<[f64; 2]> {
        let x = number(tokens, i)?;
        let y = number(tokens, i)?;
        Some([x, y])
    }
    let tokens = path_tokens(d);
    let mut subs: Vec<Sub> = Vec::new();
    let mut i = 0usize;
    let mut cmd: Option<u8> = None;
    let mut pen: Option<[f64; 2]> = None;
    let mut start: Option<[f64; 2]> = None;
    while i < tokens.len() {
        let t = tokens[i];
        if t.len() == 1 && t.as_bytes()[0].is_ascii_alphabetic() {
            i += 1;
            let c = t.as_bytes()[0];
            if !b"MLCQZ".contains(&c) {
                return None;
            }
            cmd = Some(c);
            if c == b'Z' {
                let sub = subs.last_mut()?;
                if sub.pts.len() > 1 {
                    let first = sub.pts[0];
                    let last = sub.pts[sub.pts.len() - 1];
                    if js::hypot(&[first[0] - last[0], first[1] - last[1]]) < 1e-9 {
                        sub.pts.pop();
                    }
                }
                sub.closed = true;
                pen = start;
                cmd = None;
                continue;
            }
            if c == b'M' {
                let p = point(&tokens, &mut i)?;
                subs.push(Sub { pts: vec![p], closed: false });
                pen = Some(p);
                start = Some(p);
                cmd = Some(b'L');
                continue;
            }
        }
        let c = cmd?;
        let pen_now = pen?;
        match c {
            b'L' => {
                let p = point(&tokens, &mut i)?;
                pen = Some(p);
                subs.last_mut()?.pts.push(p);
            }
            b'C' => {
                let c1 = point(&tokens, &mut i)?;
                let c2 = point(&tokens, &mut i)?;
                let end = point(&tokens, &mut i)?;
                for k in 1..=CURVE_STEPS {
                    subs.last_mut()?.pts.push(cubic_at(pen_now, c1, c2, end, k as f64 / CURVE_STEPS as f64));
                }
                pen = Some(end);
            }
            b'Q' => {
                let ctrl = point(&tokens, &mut i)?;
                let end = point(&tokens, &mut i)?;
                for k in 1..=CURVE_STEPS {
                    subs.last_mut()?.pts.push(quad_at(pen_now, ctrl, end, k as f64 / CURVE_STEPS as f64));
                }
                pen = Some(end);
            }
            _ => return None,
        }
    }
    Some(subs)
}

/// The fast lane (lib.rs `fast`, 2026-12-21): boundsOf (op 1703) on the numbers as they are, x and y pairs; the answer's four
/// numbers. Same maths as `bounds_of`; an odd count is handed back to the general call's error.
pub fn fast(own: u32, input: &[f64], out: &mut Vec<f64>) -> bool {
    match own {
        3 if input.len() % 2 == 0 => {
            out.extend_from_slice(&bounds_of(input));
            true
        }
        9 if input.len() == 1 => {
            // 1709 boundsHeld(key): boundsOf on the outline held under key (four numbers), or the one number -1 when it is not held
            let Some(key) = outline_key(input[0]) else { return false };
            match HELD_OUTLINES.with(|h| h.borrow().get(&key).map(|pts| bounds_of(pts))) {
                None => out.push(-1.0),
                Some(b) => out.extend_from_slice(&b),
            }
            true
        }
        _ => false,
    }
}

pub fn call(own: u32, input: Value) -> Result<Value, String> {
    match own {
        0 => {
            let head = flat(input.at(0))?;
            if head.len() < 6 {
                return Err("the paint head".into());
            }
            let (w, h) = (head[0] as usize, head[1] as usize);
            let colour = [head[2], head[3], head[4]];
            let data = bytes(input.at(1))?;
            let coverage = bytes(input.at(2))?;
            let mask_bytes = bytes(input.at(3))?;
            let mask = if head[5] == 1.0 { Some(mask_bytes) } else { None };
            let pixels = w * h;
            if data.len() < pixels * 4 || coverage.len() < pixels || mask.map_or(false, |m| m.len() < pixels) {
                return Err(wasm::to_typescript("a picture shorter than its size"));
            }
            Ok(Value::Bytes(paint_over(w, h, colour, &data[..pixels * 4], &coverage[..pixels], mask.map(|m| &m[..pixels]))))
        }
        1 => {
            let pts = flat(input.at(0))?;
            if pts.len() % 2 != 0 {
                return Err("the points as x, y pairs".into());
            }
            let points: Vec<[f64; 2]> = pts.chunks_exact(2).map(|p| [p[0], p[1]]).collect();
            Ok(Value::Bool(self_crosses(&points)))
        }
        2 => {
            let n = flat(input.at(0))?;
            if n.len() != 8 {
                return Err("eight numbers".into());
            }
            Ok(Value::Bool(segments_cross([n[0], n[1]], [n[2], n[3]], [n[4], n[5]], [n[6], n[7]])))
        }
        // boundsOf(points x, y pairs): [x0, y0, x1, y1]
        3 => {
            let pts = flat(input.at(0))?;
            Ok(Value::Nums(bounds_of(pts).to_vec()))
        }
        // dragBox(start x, start y, end x, end y, shift 1 or 0, alt 1 or 0, aspect): [x0, y0, x1, y1]
        4 => {
            let n = flat(input.at(0))?;
            if n.len() != 7 {
                return Err(wasm::to_typescript("a drag: start, end, shift, alt and aspect"));
            }
            let b = drag_box([n[0], n[1]], [n[2], n[3]], n[4] == 1.0, n[5] == 1.0, n[6]);
            Ok(Value::Nums(b.to_vec()))
        }
        // fitPoints(points x, y pairs, box [x0, y0, x1, y1]): the points, fitted
        5 => {
            let pts = flat(input.at(0))?;
            let to = flat(input.at(1))?;
            if to.len() != 4 {
                return Err(wasm::to_typescript("a box of four numbers"));
            }
            Ok(Value::Nums(fit_points(pts, [to[0], to[1], to[2], to[3]])))
        }
        // placedBox(at x, at y, width, height, fromCentre 1 or 0): [x0, y0, x1, y1]
        6 => {
            let n = flat(input.at(0))?;
            if n.len() != 5 {
                return Err(wasm::to_typescript("a placed box: at, width, height and fromCentre"));
            }
            Ok(Value::Nums(placed_box([n[0], n[1]], n[2], n[3], n[4] == 1.0).to_vec()))
        }
        // parsePath(d): the outlines as [count, then per outline: closed 1 or 0, point count, x, y pairs]
        7 => {
            let d = input.at(0).as_str().ok_or_else(|| wasm::to_typescript("a path string"))?;
            let Some(subs) = parse_path(d) else {
                return Err(wasm::to_typescript("a path the TypeScript reads"));
            };
            let mut out: Vec<f64> = vec![subs.len() as f64];
            for s in &subs {
                out.push(if s.closed { 1.0 } else { 0.0 });
                out.push(s.pts.len() as f64);
                for p in &s.pts {
                    out.push(p[0]);
                    out.push(p[1]);
                }
            }
            Ok(Value::Nums(out))
        }
        8 => {
            // 1708 holdBounds(key, x y pairs...): keeps the outline under key (replacing what is kept there). Answer 1.
            let v = input.nums().ok_or_else(|| wasm::to_typescript("the outline's numbers"))?;
            let key = match v.first().copied().and_then(outline_key) {
                Some(k) => k,
                None => return Err(wasm::to_typescript("a key that is not a whole number")),
            };
            if v.len() % 2 != 1 {
                return Err(wasm::to_typescript("an outline in pairs"));
            }
            let fresh = HELD_OUTLINES.with(|h| h.borrow_mut().insert(key, v[1..].to_vec()).is_none());
            if fresh {
                wasm::hold(1);
            }
            Ok(Value::Num(1.0))
        }
        10 => {
            // 1710 dropBounds(key): lets the outline under key go. Answer 1 when it was kept, else 0.
            let key = input.at(0).as_f64().and_then(outline_key);
            let gone = match key {
                Some(k) => HELD_OUTLINES.with(|h| h.borrow_mut().remove(&k).is_some()),
                None => false,
            };
            if gone {
                wasm::release(1);
            }
            Ok(Value::Num(if gone { 1.0 } else { 0.0 }))
        }
        _ => Err(format!("no operation {own}")),
    }
}

thread_local! {
    /// The outlines held between calls (ops 1708 to 1710), by the key the TypeScript gave each outline's array.
    static HELD_OUTLINES: std::cell::RefCell<std::collections::HashMap<u64, Vec<f64>>> = std::cell::RefCell::new(std::collections::HashMap::new());
}

/// A held outline's key: a whole number from the TypeScript, never reused there.
fn outline_key(x: f64) -> Option<u64> {
    if x >= 0.0 && x.fract() == 0.0 {
        Some(x as u64)
    } else {
        None
    }
}
