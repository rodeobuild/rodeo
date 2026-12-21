//! The numbers behind draw.ts and kit.ts (the TypeScript bodies arcPointsTs, sectorTs, textCornersTs, moonLimbTs and
//! sunRaysTs answer to the bit), module 30, ops 3001 to 3006. The items themselves (objects with their pens and fills)
//! stay in TypeScript; these give the points, so a study's frame asks for its circles' and arcs' points in one call.
//!
//! Every op takes a Float64Array or plain numbers and answers a Float64Array of x, y pairs (or the box's numbers).
//! Angles are degrees counter-clockwise from +x, as in draw.ts's polar: t = (deg × π) / 180, cos and sin through js::.

use rodeo_format::wasm::to_typescript;
use rodeo_format::{js, Value};

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => arc_points(input),
        2 => sector(input),
        3 => point_box(input),
        4 => text_corners(input),
        5 => moon_limb(input),
        6 => sun_rays(input),
        _ => Err(format!("no operation {own} in draw_kit")),
    }
}

fn number(input: &Value, i: usize, what: &str) -> Result<f64, String> {
    input.at(i).as_f64().ok_or_else(|| format!("{what} is not a number"))
}

/// draw.ts polar: the point `r` from `(cx, cy)` at `deg` degrees counter-clockwise from +x.
pub(crate) fn polar(cx: f64, cy: f64, r: f64, deg: f64) -> (f64, f64) {
    let t = (deg * std::f64::consts::PI) / 180.0;
    (cx + r * js::cos(t), cy + r * js::sin(t))
}

/// draw.ts arcPoints: about one point every `step` degrees, at least two. A count that is not a number (NaN sweep or
/// step) is no points, as Array.from's length is in TypeScript; a count that cannot be made is handed back.
pub(crate) fn arc_points_into(out: &mut Vec<f64>, cx: f64, cy: f64, radius: f64, start: f64, sweep: f64, step: f64) -> Result<(), String> {
    let n = js::max(2.0, (sweep.abs() / step).ceil() + 1.0);
    if n.is_nan() {
        return Ok(());
    }
    if !(n <= 1.0e7) {
        return Err(to_typescript("the arc has too many points"));
    }
    let n = n as usize;
    for i in 0..n {
        let deg = start + (sweep * i as f64) / (n - 1) as f64;
        let (x, y) = polar(cx, cy, radius, deg);
        out.push(x);
        out.push(y);
    }
    Ok(())
}

/// op 3001: [cx, cy, radius, start, sweep, step] → the arc's points, x and y.
fn arc_points(input: &Value) -> Result<Value, String> {
    let mut out = Vec::new();
    arc_points_into(
        &mut out,
        number(input, 0, "the centre x")?,
        number(input, 1, "the centre y")?,
        number(input, 2, "the radius")?,
        number(input, 3, "the start")?,
        number(input, 4, "the sweep")?,
        number(input, 5, "the step")?,
    )?;
    Ok(Value::F64s(out))
}

/// op 3002: [cx, cy, r0, r1, start, sweep] → kit.ts sector: the outer arc (step 3) then the inner arc back (step 3).
fn sector(input: &Value) -> Result<Value, String> {
    let (cx, cy) = (number(input, 0, "the centre x")?, number(input, 1, "the centre y")?);
    let (r0, r1) = (number(input, 2, "the inner radius")?, number(input, 3, "the outer radius")?);
    let (start, sweep) = (number(input, 4, "the start")?, number(input, 5, "the sweep")?);
    let mut out = Vec::new();
    sector_into(&mut out, cx, cy, r0, r1, start, sweep)?;
    Ok(Value::F64s(out))
}

/// kit.ts sector as points: the outer arc (step 3) then the inner arc back (step 3), into `out`.
pub(crate) fn sector_into(out: &mut Vec<f64>, cx: f64, cy: f64, r0: f64, r1: f64, start: f64, sweep: f64) -> Result<(), String> {
    arc_points_into(out, cx, cy, r1, start, sweep, 3.0)?;
    arc_points_into(out, cx, cy, r0, start + sweep, -sweep, 3.0)
}

/// Math.min of two finite numbers (or of ±Infinity), as js::min gives them: the lesser, and -0 below +0. Written as a select
/// so the loop has no branch on the data.
#[inline]
fn min_finite(a: f64, b: f64) -> f64 {
    let m = if a < b { a } else { b };
    if m == 0.0 && (a.is_sign_negative() || b.is_sign_negative()) {
        -0.0
    } else {
        m
    }
}

/// Math.max of two finite numbers (or of ±Infinity), as js::max gives them: the greater, and +0 above -0.
#[inline]
fn max_finite(a: f64, b: f64) -> f64 {
    let m = if a > b { a } else { b };
    if m == 0.0 && (a.is_sign_positive() || b.is_sign_positive()) {
        0.0
    } else {
        m
    }
}

/// The fast lane of op 3003 (lib.rs `fast`): the same box as point_box, written into `out` from the input's numbers.
pub fn point_box_fast(f: &[f64], out: &mut Vec<f64>) -> bool {
    if f.len() % 2 != 0 {
        return false;
    }
    // The box starts past every finite point (Infinity and -Infinity), so the min and max of the finite points are the
    // box, -0 included (min_finite and max_finite keep the sign rule). A point that is not finite is replaced by the
    // neutral value (Infinity for a min, -Infinity for a max), which changes no box, so there is no branch per point.
    // Two sets of accumulators, one for the even points and one for the odd, halve the dependency chain of the select;
    // the two sets are merged at the end with the same rule (min and max are order-free, -0 included).
    const INF: f64 = f64::INFINITY;
    const NINF: f64 = f64::NEG_INFINITY;
    let mut a = [INF, INF, NINF, NINF];
    let mut c2 = [INF, INF, NINF, NINF];
    let mut found = 0u32;
    let mut pairs = f.chunks_exact(4);
    for p in &mut pairs {
        let ok0 = p[0].is_finite() && p[1].is_finite();
        let ok1 = p[2].is_finite() && p[3].is_finite();
        let (x0, y0) = (if ok0 { p[0] } else { INF }, if ok0 { p[1] } else { INF });
        let (x0m, y0m) = (if ok0 { p[0] } else { NINF }, if ok0 { p[1] } else { NINF });
        let (x1, y1) = (if ok1 { p[2] } else { INF }, if ok1 { p[3] } else { INF });
        let (x1m, y1m) = (if ok1 { p[2] } else { NINF }, if ok1 { p[3] } else { NINF });
        a = [min_finite(a[0], x0), min_finite(a[1], y0), max_finite(a[2], x0m), max_finite(a[3], y0m)];
        c2 = [min_finite(c2[0], x1), min_finite(c2[1], y1), max_finite(c2[2], x1m), max_finite(c2[3], y1m)];
        found += (ok0 as u32) + (ok1 as u32);
    }
    for c in pairs.remainder().chunks_exact(2) {
        let ok = c[0].is_finite() && c[1].is_finite();
        let (x, y) = (if ok { c[0] } else { INF }, if ok { c[1] } else { INF });
        let (xm, ym) = (if ok { c[0] } else { NINF }, if ok { c[1] } else { NINF });
        a = [min_finite(a[0], x), min_finite(a[1], y), max_finite(a[2], xm), max_finite(a[3], ym)];
        found += ok as u32;
    }
    let b = [min_finite(a[0], c2[0]), min_finite(a[1], c2[1]), max_finite(a[2], c2[2]), max_finite(a[3], c2[3])];
    if found > 0 {
        out.extend_from_slice(&[1.0, b[0], b[1], b[2], b[3]]);
    } else {
        out.extend_from_slice(&[0.0, 0.0, 0.0, 0.0, 0.0]);
    }
    true
}

/// op 3003: a flat list of x, y pairs → [found (1 or 0), x0, y0, x1, y1], the box round the finite points (bounds' add).
fn point_box(input: &Value) -> Result<Value, String> {
    let f = match input.at(0) {
        Value::F64s(f) => f,
        _ => return Err("the points must be a Float64Array".into()),
    };
    if f.len() % 2 != 0 {
        return Err("the points come in pairs".into());
    }
    let mut b: Option<[f64; 4]> = None;
    for c in f.chunks_exact(2) {
        let (x, y) = (c[0], c[1]);
        if !x.is_finite() || !y.is_finite() {
            continue;
        }
        b = Some(match b {
            None => [x, y, x, y],
            Some([x0, y0, x1, y1]) => [js::min(x0, x), js::min(y0, y), js::max(x1, x), js::max(y1, y)],
        });
    }
    Ok(match b {
        None => Value::F64s(vec![0.0, 0.0, 0.0, 0.0, 0.0]),
        Some([x0, y0, x1, y1]) => Value::F64s(vec![1.0, x0, y0, x1, y1]),
    })
}

/// op 3004: [at x, at y, width, height, align (0 left, 1 centre, 2 right), valign (0 bottom, 1 top, 2 middle), angle] →
/// the four corners of a text's box, x and y each, as bounds' text case places them (the width and height come from TypeScript).
fn text_corners(input: &Value) -> Result<Value, String> {
    let (ax, ay) = (number(input, 0, "the x")?, number(input, 1, "the y")?);
    let (w, hgt) = (number(input, 2, "the width")?, number(input, 3, "the height")?);
    let align = number(input, 4, "the align")?;
    let valign = number(input, 5, "the valign")?;
    let angle = number(input, 6, "the angle")?;
    let dx = if align == 1.0 { -w / 2.0 } else if align == 2.0 { -w } else { 0.0 };
    let dy = if valign == 1.0 { -hgt } else if valign == 2.0 { -hgt / 2.0 } else { 0.0 };
    let t = (angle * std::f64::consts::PI) / 180.0;
    let (c, s) = (js::cos(t), js::sin(t));
    let corners = [(dx, dy), (dx + w, dy), (dx + w, dy + hgt), (dx, dy + hgt)];
    let mut out = Vec::with_capacity(8);
    for (x, y) in corners {
        out.push(ax + x * c - y * s);
        out.push(ay + x * s + y * c);
    }
    Ok(Value::F64s(out))
}

/// op 3005: [cx, cy, r, k, side, n] → the moon's outline at a phase (moonDisc): the limb's n + 1 points, then the
/// terminator's n - 1 points, x and y each. `side` is 1 or -1; k is the terminator's width (cos of the phase angle).
fn moon_limb(input: &Value) -> Result<Value, String> {
    let (cx, cy) = (number(input, 0, "the centre x")?, number(input, 1, "the centre y")?);
    let (r, k) = (number(input, 2, "the radius")?, number(input, 3, "the terminator")?);
    let side = number(input, 4, "the side")?;
    let n = number(input, 5, "the steps")?;
    if !(n >= 2.0 && n.fract() == 0.0 && n <= 1.0e6) {
        return Err("the steps are not a whole number".into());
    }
    let n = n as usize;
    let pi = std::f64::consts::PI;
    let mut out = Vec::with_capacity(2 * (2 * n));
    for i in 0..=n {
        let t = -pi / 2.0 + (pi * i as f64) / n as f64;
        out.push(cx + side * r * js::cos(t));
        out.push(cy + r * js::sin(t));
    }
    for i in 0..n - 1 {
        let t = pi / 2.0 - (pi * (i + 1) as f64) / n as f64;
        out.push(cx + side * k * r * js::cos(t));
        out.push(cy + r * js::sin(t));
    }
    Ok(Value::F64s(out))
}

/// op 3006: [cx, cy, r] → the sun's twelve rays (sunDisc): from r × 1.3 to r × 1.75 at every 30 degrees, a pair of
/// points each (inner, outer), 24 points.
fn sun_rays(input: &Value) -> Result<Value, String> {
    let (cx, cy) = (number(input, 0, "the centre x")?, number(input, 1, "the centre y")?);
    let r = number(input, 2, "the radius")?;
    let mut out = Vec::with_capacity(48);
    for i in 0..12u32 {
        let deg = (i * 30) as f64;
        let (x, y) = polar(cx, cy, r * 1.3, deg);
        out.push(x);
        out.push(y);
        let (x, y) = polar(cx, cy, r * 1.75, deg);
        out.push(x);
        out.push(y);
    }
    Ok(Value::F64s(out))
}
