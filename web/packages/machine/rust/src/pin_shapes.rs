//! pinShapes.ts in Rust, step for step: the same float operations in the same order as the TypeScript bodies (the
//! `*Ts` functions there, which run without machine.wasm). Module 11: clevisPin 1, cotterPin 2, dowelPin 3,
//! parallelPin 4, taperPin 5, clevisStep 6 (the check and drawing placed in one call).
//!
//! A drawing crosses as one object of flat lists (outlines and lines as their points in one list each, with the number
//! of points in each run; circles as (x, y, radius) triples). A number that is not finite, or a word the TypeScript
//! would not read, is handed to the TypeScript (to_typescript) where that matters.

use std::f64::consts::PI;

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

use crate::machine_shapes::P;

const ARC_STEPS: usize = 16;

fn p(x: f64, y: f64) -> P {
    P { x, y }
}

/// A pin's drawing, as pinShapes.ts's Drawing (its keys in the TypeScript's order, arcs never used).
#[derive(Default)]
pub(crate) struct D {
    pub(crate) outlines: Vec<Vec<P>>,
    pub(crate) lines: Vec<Vec<P>>,
    pub(crate) circles: Vec<(P, f64)>,
}

/// A number argument; a missing or non-finite one is handed to the TypeScript.
fn num(input: &Value, i: usize) -> Result<f64, String> {
    let x = input.at(i).as_f64().unwrap_or(f64::NAN);
    if x.is_finite() {
        Ok(x)
    } else {
        Err(to_typescript("a number that is not finite"))
    }
}

/// A number argument that may be null: None for null.
fn opt_num(input: &Value, i: usize) -> Result<Option<f64>, String> {
    match input.at(i) {
        Value::Null => Ok(None),
        _ => num(input, i).map(Some),
    }
}

/// A word argument; a missing one reads as "", which no comparison in the TypeScript matches.
fn word(input: &Value, i: usize) -> &str {
    input.at(i).as_str().unwrap_or("")
}

fn rad(deg: f64) -> f64 {
    (deg * PI) / 180.0
}

/// JS `slice(1, -1)`: everything but the first and last point (none for fewer than two).
fn inner<T>(v: &[T]) -> &[T] {
    if v.len() < 2 {
        &v[0..0]
    } else {
        &v[1..v.len() - 1]
    }
}

/// Points round the arc about `c` of radius `r` from angle `a0` to `a1`, both ends included.
fn arc(c: P, r: f64, a0: f64, a1: f64, steps: usize) -> Vec<P> {
    let mut out = Vec::with_capacity(steps + 1);
    for i in 0..=steps {
        let a = a0 + ((a1 - a0) * i as f64) / steps as f64;
        out.push(p(c.x + r * js::cos(a), c.y + r * js::sin(a)));
    }
    out
}

/// A closed outline from the upper half of a pin's profile, from the axis to the axis.
fn mirrored(top: &[P]) -> Vec<P> {
    let mut out = top.to_vec();
    out.extend(inner(top).iter().rev().map(|q| p(q.x, -q.y)));
    out
}

/// A line straight across the pin at `x`, `r` each side of the axis.
fn across(x: f64, r: f64) -> Vec<P> {
    vec![p(x, -r), p(x, r)]
}

/// Centre lines: along the axis `beyond` past both ends, for a side view `length` long.
fn axis(d: &mut D, length: f64, beyond: Option<f64>) {
    if let Some(b) = beyond {
        d.lines.push(vec![p(-b, 0.0), p(length + b, 0.0)]);
    }
}

/// Centre lines crossing at `at`, `beyond` past a circle of radius `r`.
fn cross(d: &mut D, r: f64, beyond: Option<f64>, at: P) {
    if let Some(b) = beyond {
        d.lines.push(vec![p(at.x - r - b, at.y), p(at.x + r + b, at.y)]);
        d.lines.push(vec![p(at.x, at.y - r - b), p(at.x, at.y + r + b)]);
    }
}

/// A domed end's points on the profile's upper half: the sphere `s` across meeting a cylinder of radius `r` whose end is
/// at `x`, bulging left (`left`) or right; and how far it bulges.
pub(crate) fn dome(x: f64, r: f64, s: f64, left: bool) -> (Vec<P>, f64) {
    let rise = s - js::max(0.0, s * s - r * r).sqrt();
    let theta = js::asin(js::min(1.0, r / s));
    let dir = if left { -1.0 } else { 1.0 };
    let c = p(x + dir * (rise - s), 0.0);
    // left: from the axis tip up to the cylinder; right: from the cylinder down to the axis tip
    let pts = if left { arc(c, s, PI, PI - theta, ARC_STEPS) } else { arc(c, s, theta, 0.0, ARC_STEPS) };
    (pts, rise)
}

/// The drawing as machine.wasm returns it: outlines and lines as flat points with their run lengths, the circles flat.
fn drawing_value(d: &D) -> Value {
    let (outlines, outline_lens) = runs(&d.outlines);
    let (lines, line_lens) = runs(&d.lines);
    let mut circles = Vec::with_capacity(d.circles.len() * 3);
    for (c, r) in &d.circles {
        circles.extend_from_slice(&[c.x, c.y, *r]);
    }
    Value::from(
        Obj::new()
            .set("outlines", Value::F64s(outlines))
            .set("outlineLens", Value::Nums(outline_lens))
            .set("lines", Value::F64s(lines))
            .set("lineLens", Value::Nums(line_lens))
            .set("circles", Value::F64s(circles)),
    )
}

fn runs(rs: &[Vec<P>]) -> (Vec<f64>, Vec<f64>) {
    let mut flat = Vec::new();
    let mut lens = Vec::with_capacity(rs.len());
    for r in rs {
        lens.push(r.len() as f64);
        for q in r {
            flat.push(q.x);
            flat.push(q.y);
        }
    }
    (flat, lens)
}

/// clevisPin(p, view, beyond): the clevis pin's head at the left, or from the top (with its split pin holes) or the side,
/// or end on at its head or body.
struct Clevis {
    diameter: f64,
    head: f64,
    head_height: f64,
    head_chamfer: f64,
    hole: f64,
    hole_from_end: f64,
    point_length: f64,
    point_depth: f64,
    length: f64,
    kind: String,
    holes: bool,
}

fn clevis_pin(c: &Clevis, view: &str, beyond: Option<f64>) -> D {
    let mut d = D::default();
    let r = c.diameter / 2.0;
    let headless = c.kind == "headless";
    let big_r = if headless { r } else { c.head / 2.0 };
    // how far in from the head's rim its chamfer or rounding reaches
    let rim = if c.kind == "chamfered" { c.head_chamfer } else { js::min(c.head_height, big_r - r) };
    let o = p(0.0, 0.0);
    if view == "head" || view == "body" {
        d.circles.push((o, big_r));
        if headless {
            d.circles.push((o, r - c.point_depth));
        } else if view == "head" {
            d.circles.push((o, big_r - rim));
        } else {
            d.circles.push((o, r));
            d.circles.push((o, r - c.point_depth));
        }
        cross(&mut d, big_r, beyond, o);
        return d;
    }
    let k = if headless { 0.0 } else { c.head_height };
    let end = k + c.length;
    let mut top: Vec<P> = vec![p(0.0, 0.0)];
    if headless {
        top.push(p(0.0, r - c.point_depth));
        top.push(p(c.point_length, r));
    } else if c.kind == "chamfered" {
        top.push(p(0.0, big_r - rim));
        top.push(p(rim, big_r));
        top.push(p(k, big_r));
        top.push(p(k, r));
    } else {
        top.extend(arc(p(rim, big_r - rim), rim, PI, PI / 2.0, ARC_STEPS));
        top.push(p(k, big_r));
        top.push(p(k, r));
    }
    top.push(p(end - c.point_length, r));
    top.push(p(end, r - c.point_depth));
    top.push(p(end, 0.0));
    d.outlines.push(mirrored(&top));
    if headless {
        d.lines.push(across(c.point_length, r));
    } else if c.kind == "chamfered" {
        d.lines.push(across(rim, big_r));
    }
    d.lines.push(across(end - c.point_length, r));
    if c.holes && view == "top" {
        let mut at = vec![end - c.hole_from_end];
        if headless {
            at.push(c.hole_from_end);
        }
        for x in at {
            d.circles.push((p(x, 0.0), c.hole / 2.0));
            if let Some(b) = beyond {
                d.lines.push(vec![p(x, -r - b), p(x, r + b)]);
            }
        }
    }
    axis(&mut d, end, beyond);
    d
}

/// cotterPin(p, view): from the front (the eye's face, the legs one above the other, bent at the grip length), from
/// either end, or from above or below. The extended prong is the lower leg of a square cut pin and the upper of a
/// hammer lock, whose end is turned down.
#[allow(clippy::too_many_arguments)]
pub(crate) fn cotter_pin(hammer: bool, shank: f64, width: f64, eye: f64, prong: f64, length: f64, grip: f64, bend_top: f64, bend_bottom: f64, view: &str) -> D {
    let mut d = D::default();
    let t = shank / 2.0;
    let xe = 2.0 * eye;
    let upper = length + if hammer { js::max(prong, 2.0 * t) } else { 0.0 };
    let lower = length + if hammer { 0.0 } else { prong };
    if view == "left" {
        // the eye's bend end on: the wire's width across, the eye's height up
        let h = eye / 2.0;
        let w = width / 2.0;
        let mut o = arc(p(0.0, h - w), w, 0.0, PI, ARC_STEPS);
        o.extend(arc(p(0.0, -h + w), w, PI, 2.0 * PI, ARC_STEPS));
        d.outlines.push(o);
        for y in [h - t, -h + t] {
            d.lines.push(vec![p(-w, y), p(w, y)]);
        }
        return d;
    }
    if view == "right" {
        // the two half-round legs end on
        let mut o = arc(p(0.0, 0.0), width / 2.0, 0.0, 2.0 * PI, 2 * ARC_STEPS);
        o.pop();
        d.outlines.push(o);
        d.lines.push(vec![p(-width / 2.0, 0.0), p(width / 2.0, 0.0)]);
        return d;
    }
    if view == "top" || view == "bottom" {
        // seen from above, the upper leg hides the lower until it ends; the eye's end is round
        let w = width / 2.0;
        let reach = |len: f64, bend: f64| -> f64 {
            if grip < len && bend > 0.0 {
                xe + grip + (len - grip) * js::cos(rad(bend))
            } else {
                xe + len
            }
        };
        let (near, far) = if view == "top" {
            (reach(upper, bend_top), reach(lower, bend_bottom))
        } else {
            (reach(lower, bend_bottom), reach(upper, bend_top))
        };
        let right = js::max(near, far);
        let mut o = arc(p(w, 0.0), w, PI / 2.0, (3.0 * PI) / 2.0, ARC_STEPS);
        o.push(p(right, -w));
        o.push(p(right, w));
        d.outlines.push(o);
        if far > near + 1e-9 {
            d.lines.push(across(near, w));
        }
        return d;
    }
    // the front: the eye's outline, tangent from each leg's outer edge to its round end
    let ro = eye / 2.0;
    let o = p(ro, 0.0);
    let from = p(xe, t);
    let dist = js::hypot(&[o.x - from.x, o.y - from.y]);
    let u = js::atan2(o.y - from.y, o.x - from.x) - js::asin(js::min(1.0, ro / dist));
    let reach_t = js::max(0.0, dist * dist - ro * ro).sqrt();
    let tu = p(from.x + reach_t * js::cos(u), from.y + reach_t * js::sin(u));
    let au = js::atan2(tu.y, tu.x - o.x);
    // the eye's hole: the same outline moved in by the wire's thickness, closing on the legs' joint
    let ri = ro - t;
    let ti = p(o.x + (ri * (tu.x - o.x)) / ro, (ri * tu.y) / ro);
    let q = p(ti.x - (ti.y / js::sin(u)) * js::cos(u), 0.0);
    let mut hole = vec![q, ti];
    hole.extend_from_slice(inner(&arc(o, ri, au, 2.0 * PI - au, ARC_STEPS)));
    hole.push(p(ti.x, -ti.y));
    d.outlines.push(hole);
    // the legs, each bent at the grip about its inner corner (a straight pin "bends" where the shorter ends)
    let bent = bend_top > 0.0 || bend_bottom > 0.0;
    let g = if bent { grip } else { js::min(upper, lower) };
    struct Leg {
        outer: Vec<P>,
        inner: Vec<P>,
        end: Vec<P>,
    }
    let leg = |sign: f64, len: f64, bend: f64| -> Leg {
        let a = sign * rad(bend);
        let pivot = p(xe + g, sign * t);
        let at = |along: f64, off: f64| -> P { p(pivot.x + along * js::cos(a) - off * js::sin(a), pivot.y + along * js::sin(a) + off * js::cos(a)) };
        let rest = len - g;
        // the outer edge's corner turns round the pivot; the inner edge's sweeps a quarter of the wire round it;
        // `end` runs round the prong's end from its outer corner to its inner one
        let mut inner_pts = if bend > 0.0 { arc(pivot, t, -sign * (PI / 2.0), -sign * (PI / 2.0) + a, 8) } else { vec![p(pivot.x, 0.0)] };
        let mut end = vec![at(rest, 0.0), at(rest, -sign * t)];
        if hammer && sign == 1.0 {
            // the hammer lock's prong turns down across the joint
            let c = at(rest, -t);
            end = arc(c, t, a + PI / 2.0, a, 6);
            end.push(at(rest + t, -2.0 * t));
            end.push(at(rest, -2.0 * t));
            end.push(at(rest, -t));
        }
        inner_pts.push(at(rest, -sign * t));
        Leg { outer: vec![pivot, at(rest, 0.0)], inner: inner_pts, end }
    };
    let up = leg(1.0, upper, bend_top);
    let down = leg(-1.0, lower, bend_bottom);
    let mut outline: Vec<P> = Vec::new();
    outline.extend_from_slice(&up.end[..1]);
    outline.extend(up.outer.iter().rev().copied());
    outline.push(from);
    outline.push(tu);
    outline.extend_from_slice(inner(&arc(o, ro, au, 2.0 * PI - au, ARC_STEPS)));
    outline.push(p(tu.x, -tu.y));
    outline.push(p(xe, -t));
    outline.extend(down.outer.iter().copied());
    outline.extend_from_slice(&down.end[1..]);
    outline.extend(down.inner.iter().rev().copied());
    outline.extend(up.inner.iter().copied());
    // round the upper prong's end from its inner corner back to the outer one the outline began at
    outline.extend(inner(&up.end).iter().rev().copied());
    d.outlines.push(outline);
    d.lines.push(vec![q, p(xe + g, 0.0)]);
    d
}

/// The dowel pin's ends: the left's crown (machine pins) or corner, the right's chamfer, along the axis and in from the surface.
pub(crate) struct DowelEnds {
    pub(crate) crown: f64,
    pub(crate) corner: f64,
    pub(crate) chamfer_length: f64,
    pub(crate) chamfer_depth: f64,
}

pub(crate) fn dowel_ends(kind: &str, diameter: f64, point: f64, crown_height: f64) -> DowelEnds {
    let r = diameter / 2.0;
    if kind == "machine" {
        let depth = r - point / 2.0;
        return DowelEnds { crown: crown_height, corner: 0.0, chamfer_length: 2.0 * depth, chamfer_depth: depth };
    }
    // Rodeo's proportions: production pins' corners rounded, unhardened pins' chamfered, a tenth of the diameter
    if kind == "production" {
        DowelEnds { crown: 0.0, corner: r / 5.0, chamfer_length: 0.0, chamfer_depth: 0.0 }
    } else {
        DowelEnds { crown: 0.0, corner: 0.0, chamfer_length: r / 5.0, chamfer_depth: r / 5.0 }
    }
}

/// dowelPin(p, view, beyond): from the side (a machine pin's crowned end at the left, its pointed end at the right), or
/// end on at either end.
pub(crate) fn dowel_pin(kind: &str, diameter: f64, point: f64, crown_height: f64, length: f64, view: &str, beyond: Option<f64>) -> D {
    let mut d = D::default();
    let r = diameter / 2.0;
    let e = dowel_ends(kind, diameter, point, crown_height);
    let o = p(0.0, 0.0);
    if view != "side" {
        d.circles.push((o, r));
        let inner_r = if kind == "machine" {
            if view == "right" {
                r - e.chamfer_depth
            } else {
                0.0
            }
        } else if kind == "unhardened" {
            r - e.chamfer_depth
        } else {
            r - e.corner
        };
        if inner_r > 0.0 {
            d.circles.push((o, inner_r));
        }
        cross(&mut d, r, beyond, o);
        return d;
    }
    let l = length;
    let mut top: Vec<P> = Vec::new();
    if kind == "machine" {
        // the crown: a sphere through the tip meeting the pin's surface the crown's height in
        let s = (e.crown * e.crown + r * r) / (2.0 * e.crown);
        top.extend(dome(e.crown, r, s, true).0);
        top.push(p(l - e.chamfer_length, r));
        top.push(p(l, r - e.chamfer_depth));
        top.push(p(l, 0.0));
        d.lines.push(across(l - e.chamfer_length, r));
    } else if kind == "production" {
        top.push(p(0.0, 0.0));
        top.extend(arc(p(e.corner, r - e.corner), e.corner, PI, PI / 2.0, 6));
        top.extend(arc(p(l - e.corner, r - e.corner), e.corner, PI / 2.0, 0.0, 6));
        top.push(p(l, 0.0));
    } else {
        top.push(p(0.0, 0.0));
        top.push(p(0.0, r - e.chamfer_depth));
        top.push(p(e.chamfer_length, r));
        top.push(p(l - e.chamfer_length, r));
        top.push(p(l, r - e.chamfer_depth));
        top.push(p(l, 0.0));
        d.lines.push(across(e.chamfer_length, r));
        d.lines.push(across(l - e.chamfer_length, r));
    }
    d.outlines.push(mirrored(&top));
    axis(&mut d, l, beyond);
    d
}

/// parallelPin(p, view, beyond): from the side (form A domed at the left, both chamfered on form B) or end on.
pub(crate) fn parallel_pin(diameter: f64, chamfer: f64, form_a: bool, length: f64, view: &str, beyond: Option<f64>) -> D {
    let mut d = D::default();
    let r = diameter / 2.0;
    let depth = chamfer * js::tan(rad(15.0));
    if view == "end" {
        d.circles.push((p(0.0, 0.0), r));
        d.circles.push((p(0.0, 0.0), r - depth));
        cross(&mut d, r, beyond, p(0.0, 0.0));
        return d;
    }
    // DIN 7 form A's domed end: a sphere as wide as the pin is across
    let parallel_dome = dome(0.0, diameter / 2.0, diameter, true).1;
    let mut top: Vec<P> = if form_a {
        dome(parallel_dome, r, diameter, true).0
    } else {
        vec![p(0.0, 0.0), p(0.0, r - depth), p(chamfer, r)]
    };
    top.push(p(length - chamfer, r));
    top.push(p(length, r - depth));
    top.push(p(length, 0.0));
    d.outlines.push(mirrored(&top));
    if !form_a {
        d.lines.push(across(chamfer, r));
    }
    d.lines.push(across(length - chamfer, r));
    axis(&mut d, length, beyond);
    d
}

/// taperPin(p, view, beyond): from the side, its large end at the left, or end on: the large end alone, or the small end
/// within the large.
pub(crate) fn taper_pin(large: f64, small: f64, length: f64, dome0: f64, dome1: f64, view: &str, beyond: Option<f64>) -> D {
    let mut d = D::default();
    let big_r = large / 2.0;
    let r = small / 2.0;
    if view != "side" {
        d.circles.push((p(0.0, 0.0), big_r));
        if view == "right" {
            d.circles.push((p(0.0, 0.0), r));
        }
        cross(&mut d, big_r, beyond, p(0.0, 0.0));
        return d;
    }
    let (left_pts, left_rise) = dome(0.0, big_r, dome0, true);
    let (right_pts, right_rise) = dome(0.0, r, dome1, false);
    // the domes sit inside the length: the left from 0, the right ending at the length
    let mut top: Vec<P> = left_pts.iter().map(|q| p(q.x + left_rise, q.y)).collect();
    top.extend(right_pts.iter().map(|q| p(q.x + length - right_rise, q.y)));
    d.outlines.push(mirrored(&top));
    axis(&mut d, length, beyond);
    d
}

/// The clevis pin from the inputs clevisPin and clevisStep share (indexes 0 to 10).
fn clevis_of(input: &Value) -> Result<Clevis, String> {
    Ok(Clevis {
        diameter: num(input, 0)?,
        head: num(input, 1)?,
        head_height: num(input, 2)?,
        head_chamfer: num(input, 3)?,
        hole: num(input, 4)?,
        hole_from_end: num(input, 5)?,
        point_length: num(input, 6)?,
        point_depth: num(input, 7)?,
        length: num(input, 8)?,
        kind: word(input, 9).to_string(),
        holes: num(input, 10)? != 0.0,
    })
}

/// clevisCheck(p): the code (0 when it can be drawn; 1 length not above 0; 2 or 3 length not above its chamfer or
/// chamfers; 4 or 5 not above its split pin hole or holes) and the value its message needs (mm).
fn clevis_check(c: &Clevis) -> (u32, f64) {
    if !(c.length > 0.0) {
        return (1, 0.0);
    }
    let headless = c.kind == "headless";
    let ends = if headless { 2.0 } else { 1.0 };
    if !(c.length > ends * c.point_length) {
        return (if headless { 3 } else { 2 }, ends * c.point_length);
    }
    if c.holes {
        let need = if headless { 2.0 * c.hole_from_end + c.hole } else { c.hole_from_end + c.hole / 2.0 };
        if !(c.length > need) {
            return (if headless { 5 } else { 4 }, need);
        }
    }
    (0, 0.0)
}

/// clevisStep(p, view, beyond, at, angle) in one answer: status 0 with the placed runs (outlines, lines, then circles as
/// centre x, y and radius), or status 1 with clevisCheck's code and value.
fn clevis_step(input: &Value) -> Result<Value, String> {
    let c = clevis_of(input)?;
    let (code, value) = clevis_check(&c);
    if code != 0 {
        return Ok(clevis_step_status(1, code, value));
    }
    let drawn = clevis_pin(&c, word(input, 11), opt_num(input, 12)?);
    let at = p(num(input, 13)?, num(input, 14)?);
    let angle = num(input, 15)?;
    let (cs, sn) = (js::cos(angle), js::sin(angle));
    let place = |q: &P| p(at.x + q.x * cs - q.y * sn, at.y + q.x * sn + q.y * cs);
    let outlines: Vec<Vec<P>> = drawn.outlines.iter().map(|r| r.iter().map(place).collect()).collect();
    let lines: Vec<Vec<P>> = drawn.lines.iter().map(|r| r.iter().map(place).collect()).collect();
    let mut circles = Vec::with_capacity(drawn.circles.len() * 3);
    for (q, radius) in &drawn.circles {
        let o = place(q);
        circles.extend_from_slice(&[o.x, o.y, *radius]);
    }
    let (flat_outlines, outline_lens) = runs(&outlines);
    let (flat_lines, line_lens) = runs(&lines);
    Ok(Value::from(
        Obj::new()
            .set("status", Value::from(0.0))
            .set("code", Value::from(0.0))
            .set("value", Value::from(0.0))
            .set("outlines", Value::F64s(flat_outlines))
            .set("outlineLens", Value::Nums(outline_lens))
            .set("lines", Value::F64s(flat_lines))
            .set("lineLens", Value::Nums(line_lens))
            .set("circles", Value::F64s(circles)),
    ))
}

/// A clevis step's answer that draws nothing: its status, a check code and value.
fn clevis_step_status(status: u32, code: u32, value: f64) -> Value {
    Value::from(
        Obj::new()
            .set("status", Value::from(status as f64))
            .set("code", Value::from(code as f64))
            .set("value", Value::from(value))
            .set("outlines", Value::F64s(Vec::new()))
            .set("outlineLens", Value::Nums(Vec::new()))
            .set("lines", Value::F64s(Vec::new()))
            .set("lineLens", Value::Nums(Vec::new()))
            .set("circles", Value::F64s(Vec::new())),
    )
}

/// The module's operations: op 1 clevisPin, 2 cotterPin, 3 dowelPin, 4 parallelPin, 5 taperPin (op / 100 is the module).
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // clevisPin: [diameter, head, headHeight, headChamfer, hole, holeFromEnd, pointLength, pointDepth, length, head
        // kind, holes, view, beyond]
        1 => {
            let c = clevis_of(input)?;
            let d = clevis_pin(&c, word(input, 11), opt_num(input, 12)?);
            Ok(drawing_value(&d))
        }
        // cotterPin: [type, shank, width, eye, prong, length, grip, bendTop, bendBottom, view]
        2 => {
            let d = cotter_pin(
                word(input, 0) == "hammer",
                num(input, 1)?,
                num(input, 2)?,
                num(input, 3)?,
                num(input, 4)?,
                num(input, 5)?,
                num(input, 6)?,
                num(input, 7)?,
                num(input, 8)?,
                word(input, 9),
            );
            Ok(drawing_value(&d))
        }
        // dowelPin: [type, diameter, point, crownHeight, length, view, beyond]
        3 => {
            let d = dowel_pin(word(input, 0), num(input, 1)?, num(input, 2)?, num(input, 3)?, num(input, 4)?, word(input, 5), opt_num(input, 6)?);
            Ok(drawing_value(&d))
        }
        // parallelPin: [diameter, chamfer, form, length, view, beyond]
        4 => {
            let d = parallel_pin(num(input, 0)?, num(input, 1)?, word(input, 2) == "a", num(input, 3)?, word(input, 4), opt_num(input, 5)?);
            Ok(drawing_value(&d))
        }
        // taperPin: [large, small, length, dome0, dome1, view, beyond]
        5 => {
            let d = taper_pin(num(input, 0)?, num(input, 1)?, num(input, 2)?, num(input, 3)?, num(input, 4)?, word(input, 5), opt_num(input, 6)?);
            Ok(drawing_value(&d))
        }
        // clevisStep(p, view, beyond, at, angle): the clevis's inputs (as clevisPin's) then at x, at y and angle
        6 => clevis_step(input),
        _ => Err(format!("no pinShapes operation {own}")),
    }
}
