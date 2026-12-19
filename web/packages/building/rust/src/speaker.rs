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
