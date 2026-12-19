//! mepShapes.ts's speaker, step for step (the same float operations in the same order as the TypeScript), module 13: op
//! 1305 speaker(s). One call returns the whole plan: the problem as a string (the TypeScript returns it rather than
//! throws), or the drawing as counts with one flat list of points each (outlines, lines, filled, hidden, zone), the circles
//! as flat (x, y, radius) triples and the texts as objects. The TypeScript rebuilds the points with its own keys in order.
//! A field the TypeScript reads as a number or a flag that is not one of those types is handed to the TypeScript, which
//! decides as it always did.

use crate::mep::{arc, at, Text, DISC_STEPS, P};
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};
use std::f64::consts::PI;

/** rad(deg): degrees to radians, as the TypeScript's rad() */
fn rad(deg: f64) -> f64 {
    (deg * PI) / 180.0
}

/** the sides of a plan: the rings and circles speaker() draws */
#[derive(Default)]
struct Plan {
    outlines: Vec<Vec<P>>,
    lines: Vec<Vec<P>>,
    circles: Vec<(P, f64)>,
    filled: Vec<Vec<P>>,
    texts: Vec<Text>,
    hidden: Vec<Vec<P>>,
    zone: Vec<Vec<P>>,
}

struct Speaker {
    ceiling: bool,
    front_width: f64,
    front_height: f64,
    back_width: f64,
    back_height: f64,
    depth: f64,
    grill: f64,
    cutout: f64,
    flip: bool,
    asymmetric: bool,
    horiz_full: f64,
    horiz_left: f64,
    horiz_right: f64,
    vertical: f64,
    throw_distance: f64,
    elevation: f64,
    listening: f64,
    tilt: f64,
    dispersion: bool,
}

fn num(o: &Value, key: &str) -> Result<f64, String> {
    o.get(key).as_f64().ok_or_else(|| to_typescript(&format!("the speaker's {key} is not a number")))
}

fn flag(o: &Value, key: &str) -> Result<bool, String> {
    o.get(key).as_bool().ok_or_else(|| to_typescript(&format!("the speaker's {key} is not a boolean")))
}

fn speaker_of(o: &Value) -> Result<Speaker, String> {
    Ok(Speaker {
        ceiling: flag(o, "ceiling")?,
        front_width: num(o, "frontWidth")?,
        front_height: num(o, "frontHeight")?,
        back_width: num(o, "backWidth")?,
        back_height: num(o, "backHeight")?,
        depth: num(o, "depth")?,
        grill: num(o, "grill")?,
        cutout: num(o, "cutout")?,
        flip: flag(o, "flip")?,
        asymmetric: flag(o, "asymmetric")?,
        horiz_full: num(o, "horizFull")?,
        horiz_left: num(o, "horizLeft")?,
        horiz_right: num(o, "horizRight")?,
        vertical: num(o, "vertical")?,
        throw_distance: num(o, "throwDistance")?,
        elevation: num(o, "elevation")?,
        listening: num(o, "listening")?,
        tilt: num(o, "tilt")?,
        dispersion: flag(o, "dispersion")?,
    })
}

/** speakerProblem(s): why the speaker can't be drawn, or None. */
fn speaker_problem(s: &Speaker) -> Option<&'static str> {
    if s.ceiling {
        if !(s.grill > 0.0) {
            return Some("Set a Grill Diameter over 0.");
        }
    } else {
        if !(s.front_width > 0.0 && s.front_height > 0.0 && s.depth > 0.0) {
            return Some("Set the front's width and height and the depth over 0.");
        }
        if s.back_width > s.front_width || s.back_height > s.front_height {
            return Some("The back face can't be larger than the front face.");
        }
    }
    if !s.dispersion {
        return None;
    }
    let bad_angle = if s.asymmetric {
        !(s.horiz_left > 0.0 && s.horiz_left <= 90.0) || !(s.horiz_right > 0.0 && s.horiz_right <= 90.0)
    } else {
        !(s.horiz_full / 2.0 > 0.0 && s.horiz_full / 2.0 <= 90.0)
    };
    if bad_angle || !(s.vertical > 0.0 && s.vertical <= 180.0) {
        return Some("Set the dispersion angles over 0°: up to 180° in all, 90° a side.");
    }
    if !(s.throw_distance > 0.0) {
        return Some("Set a Throw Distance over 0.");
    }
    if !(s.listening < s.elevation) {
        return Some("The Listening Height must be below the speaker's Elevation.");
    }
    if !(s.tilt.abs() <= 90.0) {
        return Some("Set a tilt from -90° to 90°.");
    }
    None
}

/** A ring from the arc without its last point (the TypeScript's arc(...).slice(0, -1)). */
fn full_ring(c: P, r: f64) -> Vec<P> {
    let mut v = arc(c, r, 0.0, 360.0);
    v.pop();
    v
}

/** speaker(s)'s plan once its problem is None: a box with its dispersion lines and coverage, or a ceiling speaker's grill. */
fn speaker_plan(s: &Speaker) -> Plan {
    let mut d = Plan::default();
    let drop = s.elevation - s.listening;
    // the furthest the throw reaches across the listening plane
    let reach = if drop < s.throw_distance { (s.throw_distance * s.throw_distance - drop * drop).sqrt() } else { 0.0 };
    if s.ceiling {
        d.circles.push((at(0.0, 0.0), s.grill / 2.0));
        if s.cutout > 0.0 && s.cutout != s.grill {
            d.hidden.push(full_ring(at(0.0, 0.0), s.cutout / 2.0));
        }
        if s.dispersion {
            let half = js::min(if s.asymmetric { (s.horiz_left + s.horiz_right) / 2.0 } else { s.horiz_full / 2.0 }, 89.0);
            let r = js::min(drop * js::tan(rad(half)), reach);
            if r > 0.0 {
                d.zone.push(full_ring(at(0.0, 0.0), r));
            }
        }
        return d;
    }
    let front = if s.flip { s.front_height } else { s.front_width };
    let back_raw = if s.flip { s.back_height } else { s.back_width };
    // `(flip ? backHeight : backWidth) || front`: 0, -0 and NaN count as absent
    let back = if back_raw == 0.0 || back_raw.is_nan() { front } else { back_raw };
    let y0 = -s.depth / 2.0;
    d.outlines.push(vec![at(-front / 2.0, y0), at(front / 2.0, y0), at(back / 2.0, -y0), at(-back / 2.0, -y0)]);
    if !s.dispersion {
        return d;
    }
    let left = if s.asymmetric { s.horiz_left } else { s.horiz_full / 2.0 };
    let right = if s.asymmetric { s.horiz_right } else { s.horiz_full / 2.0 };
    let f = at(0.0, y0);
    // facing -y the speaker's left is +x; `a` degrees off the axis toward its left
    let ray = |a: f64, len: f64| at(f.x + len * js::sin(rad(a)), f.y - len * js::cos(rad(a)));
    let len = s.throw_distance * js::cos(rad(s.tilt));
    if len > 0.0 {
        for a in [left, 0.0, -right] {
            d.lines.push(vec![f, ray(a, len)]);
        }
    }
    // the cone's lower and upper edges, degrees below level, meet the plane `drop` below
    let lower = s.tilt + s.vertical / 2.0;
    let upper = s.tilt - s.vertical / 2.0;
    if lower <= 0.0 {
        return d;
    }
    let near = if lower >= 90.0 { 0.0 } else { drop / js::tan(rad(lower)) };
    let far = js::min(if upper > 0.0 { drop / js::tan(rad(upper)) } else { f64::INFINITY }, reach);
    if !(far > near) {
        return d;
    }
    let steps = js::max(2.0, ((left + right) / 360.0 * DISC_STEPS * 2.0).ceil());
    let n = steps as usize;
    let sweep = |r: f64| -> Vec<P> { (0..=n).map(|i| ray(-right + ((left + right) * (i as f64)) / steps, r)).collect() };
    let ring = if near > 0.0 {
        let mut v = sweep(far);
        let mut w = sweep(near);
        w.reverse();
        v.append(&mut w);
        v
    } else {
        let mut v = sweep(far);
        v.push(f);
        v
    };
    d.zone.push(ring);
    d
}

fn rings(rs: &[Vec<P>]) -> (Vec<f64>, Vec<f64>) {
    let mut counts: Vec<f64> = Vec::with_capacity(rs.len());
    let mut flat: Vec<f64> = Vec::new();
    for r in rs {
        counts.push(r.len() as f64);
        for q in r {
            flat.push(q.x);
            flat.push(q.y);
        }
    }
    (counts, flat)
}

fn text_value(t: &Text) -> Value {
    Value::from(
        Obj::new()
            .set("at", Value::from(Obj::new().set("x", t.at.x).set("y", t.at.y)))
            .set("text", t.text.as_str())
            .set("height", t.height)
            .set("justify", t.justify),
    )
}

/** The plan as the TypeScript rebuilds it: counts and one flat list of points per kind of ring, circles as triples. */
fn encode(d: &Plan) -> Value {
    let (oc, op) = rings(&d.outlines);
    let (lc, lp) = rings(&d.lines);
    let (fc, fp) = rings(&d.filled);
    let (hc, hp) = rings(&d.hidden);
    let (zc, zp) = rings(&d.zone);
    let mut circles: Vec<f64> = Vec::with_capacity(3 * d.circles.len());
    for (c, r) in &d.circles {
        circles.push(c.x);
        circles.push(c.y);
        circles.push(*r);
    }
    let texts: Vec<Value> = d.texts.iter().map(text_value).collect();
    Value::from(
        Obj::new()
            .set("outlines", Value::Nums(oc))
            .set("outlinePts", Value::Nums(op))
            .set("lines", Value::Nums(lc))
            .set("linePts", Value::Nums(lp))
            .set("circles", Value::Nums(circles))
            .set("filled", Value::Nums(fc))
            .set("filledPts", Value::Nums(fp))
            .set("texts", Value::Arr(texts))
            .set("hidden", Value::Nums(hc))
            .set("hiddenPts", Value::Nums(hp))
            .set("zone", Value::Nums(zc))
            .set("zonePts", Value::Nums(zp)),
    )
}

/** op 1305 speaker(s): the problem as a string, or the plan. */
pub fn speaker(o: &Value) -> Result<Value, String> {
    let s = speaker_of(o)?;
    if let Some(problem) = speaker_problem(&s) {
        return Ok(Value::Str(problem.to_string()));
    }
    Ok(encode(&speaker_plan(&s)))
}

/** One kind of box in a speaker array (ArraySpeaker). */
struct Kind {
    count: f64,
    width: f64,
    height: f64,
    depth: f64,
    horizontal: f64,
    vertical: f64,
    splay: f64,
}

struct Array {
    column_id: String,
    bumper_width: f64,
    bumper_depth: f64,
    bumper_height: f64,
    trim: f64,
    bumper_tilt: f64,
    kinds: Vec<Kind>,
    listening: f64,
    throw_distance: f64,
    array_angles: bool,
    dispersion: bool,
    hoists_two: bool,
    guides: bool,
    text_height: f64,
}

/** the most boxes an array hangs (MAX_ARRAY_BOXES) */
const MAX_ARRAY_BOXES: f64 = 48.0;

fn kind_of(v: &Value) -> Result<Kind, String> {
    Ok(Kind {
        count: num(v, "count")?,
        width: num(v, "width")?,
        height: num(v, "height")?,
        depth: num(v, "depth")?,
        horizontal: num(v, "horizontal")?,
        vertical: num(v, "vertical")?,
        splay: num(v, "splay")?,
    })
}

fn array_of(o: &Value) -> Result<Array, String> {
    let column_id = match o.get("columnId") {
        Value::Str(s) => s.clone(),
        _ => return Err(to_typescript("the column ID is not a string")),
    };
    let items = o.get("kinds").as_arr().ok_or_else(|| to_typescript("the speaker kinds are not a list"))?;
    let kinds = items.iter().map(kind_of).collect::<Result<Vec<Kind>, String>>()?;
    // `hoists === 2`: anything that is not the number 2 hangs from one hoist, as the TypeScript reads it; handed to be exact
    let hoists_two = match o.get("hoists") {
        Value::Num(n) => *n == 2.0,
        _ => return Err(to_typescript("the hoists are not a number")),
    };
    Ok(Array {
        column_id,
        bumper_width: num(o, "bumperWidth")?,
        bumper_depth: num(o, "bumperDepth")?,
        bumper_height: num(o, "bumperHeight")?,
        trim: num(o, "trim")?,
        bumper_tilt: num(o, "bumperTilt")?,
        kinds,
        listening: num(o, "listening")?,
        throw_distance: num(o, "throwDistance")?,
        array_angles: flag(o, "arrayAngles")?,
        dispersion: flag(o, "dispersion")?,
        hoists_two,
        guides: flag(o, "guides")?,
        text_height: num(o, "textHeight")?,
    })
}

/** a == b as the TypeScript's string keys compare them (NaN with NaN, -0 with 0) */
fn same_num(a: f64, b: f64) -> bool {
    a == b || (a.is_nan() && b.is_nan())
}

/** speakerArrayProblem(a): why the array can't be drawn, or None. The order of the checks is the TypeScript's. */
fn array_problem(a: &Array) -> Option<&'static str> {
    if !(a.bumper_width > 0.0 && a.bumper_depth > 0.0 && a.bumper_height >= 0.0) {
        return Some("Set the bumper's width and depth over 0.");
    }
    let kinds: Vec<&Kind> = a.kinds.iter().filter(|k| k.count > 0.0).collect();
    if kinds.is_empty() {
        return Some("Hang at least one speaker: set a count over 0.");
    }
    if a.kinds.iter().any(|k| !(k.count.is_finite() && k.count.fract() == 0.0) || k.count < 0.0) {
        return Some("Set each count to a whole number, 0 or more.");
    }
    let total = kinds.iter().fold(0.0, |n, k| n + k.count);
    if total > MAX_ARRAY_BOXES {
        return Some("Hang 48 speakers at most.");
    }
    if kinds.iter().any(|k| !(k.width > 0.0 && k.height > 0.0 && k.depth > 0.0)) {
        return Some("Set each speaker's width, height and depth over 0.");
    }
    if !a.dispersion {
        return None;
    }
    if kinds.iter().any(|k| !(k.horizontal > 0.0 && k.horizontal <= 180.0 && k.vertical > 0.0 && k.vertical <= 180.0)) {
        return Some("Set the dispersion angles over 0°, up to 180°.");
    }
    if !(a.throw_distance > 0.0) {
        return Some("Set a Throw Distance over 0.");
    }
    let bottom = a.trim - kinds.iter().fold(0.0, |h, k| h + k.count * k.height);
    if !(a.listening < bottom) {
        return Some("The Listening Height must be below the bottom speaker.");
    }
    None
}

/** One box from the top: the middle of its front's height, its tilt below level and its spreads. */
struct Hung {
    z: f64,
    tilt: f64,
    vertical: f64,
    horizontal: f64,
}

/** speakerArray(a)'s plan once its problem is None. */
fn array_plan(a: &Array) -> Plan {
    let mut d = Plan::default();
    let y0 = -a.bumper_depth / 2.0;
    let rect = |w: f64, dep: f64| -> Vec<P> { vec![at(-w / 2.0, y0), at(w / 2.0, y0), at(w / 2.0, y0 + dep), at(-w / 2.0, y0 + dep)] };
    d.outlines.push(rect(a.bumper_width, a.bumper_depth));
    let kinds: Vec<&Kind> = a.kinds.iter().filter(|k| k.count > 0.0).collect();
    let mut seen: Vec<(f64, f64)> = vec![(a.bumper_width, a.bumper_depth)];
    for k in &kinds {
        if seen.iter().any(|&(w, dp)| same_num(w, k.width) && same_num(dp, k.depth)) {
            continue;
        }
        seen.push((k.width, k.depth));
        // under the bumper: hidden where the bumper covers it
        let b = rect(k.width, k.depth);
        if k.width <= a.bumper_width && k.depth <= a.bumper_depth {
            d.hidden.push(b);
        } else {
            d.outlines.push(b);
        }
    }
    if a.guides {
        let mark = js::min(a.bumper_width, a.bumper_depth) * 0.15;
        let xs = if a.hoists_two { vec![-a.bumper_width / 4.0, a.bumper_width / 4.0] } else { vec![0.0] };
        for x in xs {
            d.lines.push(vec![at(x - mark, -mark), at(x + mark, mark)]);
            d.lines.push(vec![at(x - mark, mark), at(x + mark, -mark)]);
        }
    }
    let id = js::trim(&a.column_id);
    if !id.is_empty() {
        d.texts.push(Text { at: at(0.0, -y0 + a.text_height * 0.6), text: id.to_string(), height: a.text_height, justify: "centre" });
    }
    if !a.dispersion {
        return d;
    }
    let mut boxes: Vec<Hung> = Vec::new();
    let mut top = a.trim;
    let mut tilt = a.bumper_tilt;
    for k in &kinds {
        for _ in 0..(k.count as usize) {
            tilt += k.splay;
            let vertical = if a.array_angles && k.splay > 0.0 { k.splay } else { k.vertical };
            boxes.push(Hung { z: top - k.height / 2.0, tilt, vertical, horizontal: k.horizontal });
            top -= k.height;
        }
    }
    let f = at(0.0, y0);
    let ray = |deg: f64, len: f64| at(f.x + len * js::sin(rad(deg)), f.y - len * js::cos(rad(deg)));
    let horizontals: Vec<f64> = boxes.iter().map(|b| b.horizontal).collect();
    let half = js::min(90.0, js::max_of(&horizontals) / 2.0);
    let abs_tilts: Vec<f64> = boxes.iter().map(|b| b.tilt.abs()).collect();
    let len = a.throw_distance * js::cos(rad(js::min(90.0, js::min_of(&abs_tilts))));
    if len > 0.0 {
        for deg in [half, 0.0, -half] {
            d.lines.push(vec![f, ray(deg, len)]);
        }
    }
    let mut near = f64::INFINITY;
    let mut far = f64::NEG_INFINITY;
    let tick = a.bumper_width * 0.15;
    for b in &boxes {
        let drop = b.z - a.listening;
        let reach = if drop < a.throw_distance { (a.throw_distance * a.throw_distance - drop * drop).sqrt() } else { 0.0 };
        if b.tilt > 0.0 && b.tilt < 90.0 {
            let aim = drop / js::tan(rad(b.tilt));
            if aim <= reach {
                d.lines.push(vec![at(f.x - tick, f.y - aim), at(f.x + tick, f.y - aim)]);
            }
        }
        let lower = b.tilt + b.vertical / 2.0;
        let upper = b.tilt - b.vertical / 2.0;
        if lower <= 0.0 {
            continue;
        }
        let n = if lower >= 90.0 { 0.0 } else { drop / js::tan(rad(lower)) };
        let x = js::min(if upper > 0.0 { drop / js::tan(rad(upper)) } else { f64::INFINITY }, reach);
        if !(x > n) {
            continue;
        }
        near = js::min(near, n);
        far = js::max(far, x);
    }
    if !(far > near) {
        return d;
    }
    let steps = js::max(2.0, ((half / 180.0) * DISC_STEPS * 2.0).ceil());
    let n_steps = steps as usize;
    let sweep = |r: f64| -> Vec<P> { (0..=n_steps).map(|i| ray(-half + (2.0 * half * (i as f64)) / steps, r)).collect() };
    let ring = if near > 0.0 {
        let mut v = sweep(far);
        let mut w = sweep(near);
        w.reverse();
        v.append(&mut w);
        v
    } else {
        let mut v = sweep(far);
        v.push(f);
        v
    };
    d.zone.push(ring);
    d
}

/** op 1306 speakerArray(a): the problem as a string, or the plan. */
pub fn speaker_array(o: &Value) -> Result<Value, String> {
    let a = array_of(o)?;
    if let Some(problem) = array_problem(&a) {
        return Ok(Value::Str(problem.to_string()));
    }
    Ok(encode(&array_plan(&a)))
}
