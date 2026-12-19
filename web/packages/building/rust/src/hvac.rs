//! hvacShapes.ts's plan drawings, step for step (the same float operations in the same order as the TypeScript), module 14:
//! op 1401 straightDuct(length, s), 1402 elbow(e), 1403 verticalDuct(s, symbol), 1404 flexDuct(path, diameter, pitch),
//! 1405 transition(t), 1406 splitter(s), 1407 damper(s, length), 1408 diffuser(u), 1409 outlet(o). Each is one call returning
//! the whole drawing: the outlines and the lines as counts with one flat list of (x, y) pairs each, the circles as flat
//! (x, y, radius) triples. The solids (which call geom's solids3d) stay in TypeScript. Sizes and options that the TypeScript
//! would read differently (a value that is not a number, a path that is not a list of points, a flag that is not a boolean)
//! are handed to the TypeScript. An elbow whose angle does not give a finite number of points is handed over: the TypeScript
//! gives none for NaN and throws for Infinity.

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};
use std::f64::consts::PI;

#[derive(Clone, Copy, Debug, PartialEq)]
struct P {
    x: f64,
    y: f64,
}

fn at(x: f64, y: f64) -> P {
    P { x, y }
}

/** box(x0, y0, x1, y1): the rectangle anticlockwise from (x0, y0) */
fn bx(x0: f64, y0: f64, x1: f64, y1: f64) -> Vec<P> {
    vec![at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)]
}

/** ROUND_SIDES: facets round a round duct */
const ROUND_SIDES: usize = 24;
/** ELBOW_STEP: degrees to a facet of an elbow */
const ELBOW_STEP: f64 = 5.0;
/** FLEX_SAMPLES: samples between a flex duct's clicks */
const FLEX_SAMPLES: usize = 10;

#[derive(Default)]
struct Out {
    outlines: Vec<Vec<P>>,
    lines: Vec<Vec<P>>,
    circles: Vec<(P, f64)>,
}

#[derive(Clone, Copy)]
struct Section {
    round: bool,
    width: f64,
    height: f64,
}

fn section_of(v: &Value) -> Result<Section, String> {
    Ok(Section { round: v.get("shape").as_str() == Some("round"), width: num(v.get("width"))?, height: num(v.get("height"))? })
}

/** a number field; anything else is handed to the TypeScript */
fn num(v: &Value) -> Result<f64, String> {
    match v {
        Value::Num(n) => Ok(*n),
        _ => Err(to_typescript("an HVAC drawing's number is not a number")),
    }
}

/** straightDuct: the duct's plan, a box along +x as wide as the section */
fn straight_duct(length: f64, s: Section) -> Out {
    let mut d = Out::default();
    d.outlines.push(bx(0.0, -s.width / 2.0, length, s.width / 2.0));
    d
}

#[derive(Clone, Copy)]
struct Elbow {
    section: Section,
    inner: f64,
    angle: f64,
    right: bool,
}

/** elbowArc: points round the bend at `radius` from its centre, from where it starts to where it ends. None when the
 *  count is not finite (the TypeScript gives none for NaN and throws for Infinity; both are left to it). */
fn elbow_arc(e: &Elbow, radius: f64) -> Option<Vec<P>> {
    let r_in = e.inner + e.section.width / 2.0;
    let sign = if e.right { -1.0 } else { 1.0 };
    let turn = (e.angle * PI) / 180.0;
    let count = js::max(2.0, (e.angle / ELBOW_STEP).ceil());
    if !count.is_finite() {
        return None;
    }
    let n = count as usize;
    Some(
        (0..=n)
            .map(|i| {
                let a = (turn * (i as f64)) / count;
                at(radius * js::sin(a), sign * (r_in - radius * js::cos(a)))
            })
            .collect(),
    )
}

fn elbow(e: &Elbow) -> Option<Out> {
    let w = e.section.width;
    let outer = elbow_arc(e, e.inner + w)?;
    let mut inner = elbow_arc(e, e.inner)?;
    inner.reverse();
    let mut ring = outer;
    ring.extend(inner);
    let mut d = Out::default();
    d.outlines.push(ring);
    Some(d)
}

fn vertical_duct(s: Section, cross: bool) -> Out {
    let mut d = Out::default();
    if s.round {
        let r = s.width / 2.0;
        let k = r * std::f64::consts::FRAC_1_SQRT_2;
        d.circles.push((at(0.0, 0.0), r));
        d.lines.push(vec![at(-k, -k), at(k, k)]);
        if cross {
            d.lines.push(vec![at(-k, k), at(k, -k)]);
        }
        return d;
    }
    let (w, h) = (s.width / 2.0, s.height / 2.0);
    d.outlines.push(bx(-w, -h, w, h));
    d.lines.push(vec![at(-w, -h), at(w, h)]);
    if cross {
        d.lines.push(vec![at(-w, h), at(w, -h)]);
    }
    d
}

/** flexDuct(path, diameter, pitch): the flex's two sides and its hoops. The hoops are drawn only for a pitch more than 0 (a
 *  pitch of 0 or less never reaches the next hoop, so the TypeScript draws none, as it does now). */
fn flex_duct(path: &[P], diameter: f64, pitch: f64) -> Out {
    let r = diameter / 2.0;
    let normal = |i: usize| -> P {
        let a = path[i.saturating_sub(1)];
        let b = path[usize::min(path.len() - 1, i + 1)];
        let l = js::hypot(&[b.x - a.x, b.y - a.y]);
        let len = if l == 0.0 || l.is_nan() { 1.0 } else { l };
        at(-(b.y - a.y) / len, (b.x - a.x) / len)
    };
    let side = |k: f64| -> Vec<P> {
        (0..path.len())
            .map(|i| {
                let n = normal(i);
                at(path[i].x + k * r * n.x, path[i].y + k * r * n.y)
            })
            .collect()
    };
    let mut d = Out::default();
    let mut ring = side(1.0);
    let mut back = side(-1.0);
    back.reverse();
    ring.extend(back);
    d.outlines.push(ring);
    if !(pitch > 0.0) {
        return d;
    }
    let mut run = 0.0;
    let mut next = pitch;
    for i in 1..path.len() {
        let (a, b) = (path[i - 1], path[i]);
        let len = js::hypot(&[b.x - a.x, b.y - a.y]);
        while len > 0.0 && next <= run + len {
            let t = (next - run) / len;
            let q = at(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t);
            let n = at(-(b.y - a.y) / len, (b.x - a.x) / len);
            d.lines.push(vec![at(q.x + r * n.x, q.y + r * n.y), at(q.x - r * n.x, q.y - r * n.y)]);
            next += pitch;
        }
        run += len;
    }
    d
}

#[derive(Clone, Copy)]
struct Transition {
    from: Section,
    to: Section,
    length: f64,
    /** 1 left, -1 right, 0 centre (the TypeScript's align string) */
    align: i8,
}

fn transition(t: &Transition) -> Out {
    let flat = (t.from.width - t.to.width) / 2.0;
    let y = if t.align == 1 { flat } else if t.align == -1 { -flat } else { 0.0 };
    let (a, b) = (t.from.width / 2.0, t.to.width / 2.0);
    let mut d = Out::default();
    d.outlines.push(vec![at(0.0, -a), at(t.length, y - b), at(t.length, y + b), at(0.0, a)]);
    d
}

#[derive(Clone, Copy)]
struct Splitter {
    width: f64,
    lead: f64,
    left: f64,
    right: f64,
    branch: f64,
    angle: f64,
}

/** crotch(s): where the two branches' inner sides meet, or for a tee where the wall across it starts */
fn crotch(s: &Splitter) -> P {
    let a = (s.angle * PI) / 180.0;
    let (c, q) = (js::cos(a), js::sin(a));
    let w = s.width / 2.0;
    let left = at(s.lead + s.left * q, w - s.left * c);
    let right = at(s.lead + s.right * q, -w + s.right * c);
    if c.abs() < 1e-6 {
        return at(js::max(left.x, right.x), 0.0);
    }
    // left + t (c, q) meets right + u (c, -q)
    let u = (right.y - left.y) / (2.0 * q) - (right.x - left.x) / (2.0 * c);
    at(right.x + u * c, right.y - u * q)
}

fn splitter(s: &Splitter) -> Out {
    let a = (s.angle * PI) / 180.0;
    let (c, q) = (js::cos(a), js::sin(a));
    let w = s.width / 2.0;
    let outer_l = at(s.lead + s.branch * c, w + s.branch * q);
    let outer_r = at(s.lead + s.branch * c, -w - s.branch * q);
    let inner_l = at(outer_l.x + s.left * q, outer_l.y - s.left * c);
    let inner_r = at(outer_r.x + s.right * q, outer_r.y + s.right * c);
    let tee = c.abs() < 1e-6;
    // a tee's far wall steps where its branches differ
    let fork: Vec<P> = if tee { vec![at(inner_l.x, 0.0), at(inner_r.x, 0.0)] } else { vec![crotch(s)] };
    let mut fork_rev = fork;
    fork_rev.reverse();
    let mut ring = vec![at(0.0, -w), at(s.lead, -w), outer_r, inner_r];
    ring.extend(fork_rev);
    ring.push(inner_l);
    ring.push(outer_l);
    ring.push(at(s.lead, w));
    ring.push(at(0.0, w));
    let mut d = Out::default();
    d.outlines.push(ring);
    d
}

fn pivot(s: Section, length: f64) -> f64 {
    js::min(s.width, length) * 0.05
}

fn handle(s: Section, length: f64) -> f64 {
    js::min(s.width, length) * 0.3
}

fn damper(s: Section, length: f64) -> Out {
    let mut d = Out::default();
    let w = s.width / 2.0;
    let m = length / 2.0;
    let k = js::min(m, w) * 0.8;
    d.outlines.push(bx(0.0, -w, length, w));
    // its blade across the duct, on its pivot, and the pivot's handle outside
    d.lines.push(vec![at(m - k, -k), at(m + k, k)]);
    d.lines.push(vec![at(m, w), at(m, w + handle(s, length))]);
    d.circles.push((at(m, 0.0), pivot(s, length)));
    d.circles.push((at(m, w + handle(s, length)), pivot(s, length)));
    d
}

#[derive(Clone, Copy)]
struct Diffuser {
    round: bool,
    face: f64,
    neck: f64,
}

fn diffuser(u: &Diffuser) -> Out {
    let steps = [u.face / 2.0, (u.face + u.neck) / 4.0 + u.neck / 8.0, u.neck / 2.0];
    let mut d = Out::default();
    if u.round {
        for r in steps {
            d.circles.push((at(0.0, 0.0), r));
        }
        return d;
    }
    d.outlines.push(bx(-steps[0], -steps[0], steps[0], steps[0]));
    for r in &steps[1..] {
        let mut line = bx(-r, -r, *r, *r);
        line.push(at(-r, -r));
        d.lines.push(line);
    }
    let (big, small) = (steps[0], steps[2]);
    for (a, b) in [(1.0, 1.0), (-1.0, 1.0), (-1.0, -1.0), (1.0, -1.0)] {
        d.lines.push(vec![at(a * small, b * small), at(a * big, b * big)]);
    }
    d
}

#[derive(Clone, Copy)]
struct Outlet {
    width: f64,
    depth: f64,
}

fn outlet(o: &Outlet) -> Out {
    let w = o.width / 2.0;
    let reach = o.width * 0.4;
    let head = reach * 0.25;
    let mut d = Out::default();
    d.outlines.push(bx(-w, 0.0, w, o.depth));
    d.lines.push(vec![at(0.0, 0.0), at(0.0, -reach)]);
    d.lines.push(vec![at(-head, -reach + head), at(0.0, -reach), at(head, -reach + head)]);
    d
}

// ---- the wire

fn flag(v: &Value) -> Result<bool, String> {
    v.as_bool().ok_or_else(|| to_typescript("an HVAC drawing's flag is not a boolean"))
}

/** A list of points: [{x, y}, ...] (anything else is handed over). */
fn points_of(v: &Value) -> Result<Vec<P>, String> {
    match v {
        Value::Arr(items) => items.iter().map(|p| -> Result<P, String> { Ok(at(num(p.get("x"))?, num(p.get("y"))?)) }).collect(),
        _ => Err(to_typescript("a flex duct's path is not a list of points")),
    }
}

fn encode(d: &Out) -> Value {
    let rings = |rs: &[Vec<P>]| -> (Vec<f64>, Vec<f64>) {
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
    };
    let (oc, op) = rings(&d.outlines);
    let (lc, lp) = rings(&d.lines);
    let mut circles: Vec<f64> = Vec::with_capacity(3 * d.circles.len());
    for (c, r) in &d.circles {
        circles.push(c.x);
        circles.push(c.y);
        circles.push(*r);
    }
    Value::from(
        Obj::new()
            .set("outlines", Value::Nums(oc))
            .set("outlinePts", Value::Nums(op))
            .set("lines", Value::Nums(lc))
            .set("linePts", Value::Nums(lp))
            .set("circles", Value::Nums(circles)),
    )
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    let a0 = input.at(0);
    match own {
        // straightDuct(length, s)
        1 => {
            let length = num(input.at(0))?;
            let s = section_of(input.at(1))?;
            Ok(encode(&straight_duct(length, s)))
        }
        // elbow(e)
        2 => {
            let section = section_of(a0.get("section"))?;
            let e = Elbow { section, inner: num(a0.get("inner"))?, angle: num(a0.get("angle"))?, right: flag(a0.get("right"))? };
            match elbow(&e) {
                Some(d) => Ok(encode(&d)),
                None => Err(to_typescript("an elbow's angle gives no finite number of points")),
            }
        }
        // verticalDuct(s, symbol)
        3 => {
            let s = section_of(a0)?;
            Ok(encode(&vertical_duct(s, input.at(1).as_str() == Some("cross"))))
        }
        // flexDuct(path, diameter, pitch)
        4 => {
            let path = points_of(a0)?;
            let diameter = num(input.at(1))?;
            let pitch = num(input.at(2))?;
            if path.is_empty() {
                return Err(to_typescript("a flex duct with no path"));
            }
            Ok(encode(&flex_duct(&path, diameter, pitch)))
        }
        // transition(t)
        5 => {
            let t = Transition {
                from: section_of(a0.get("from"))?,
                to: section_of(a0.get("to"))?,
                length: num(a0.get("length"))?,
                align: match a0.get("align").as_str() {
                    Some("left") => 1,
                    Some("right") => -1,
                    _ => 0,
                },
            };
            Ok(encode(&transition(&t)))
        }
        // splitter(s)
        6 => {
            let s = Splitter {
                width: num(a0.get("width"))?,
                lead: num(a0.get("lead"))?,
                left: num(a0.get("left"))?,
                right: num(a0.get("right"))?,
                branch: num(a0.get("branch"))?,
                angle: num(a0.get("angle"))?,
            };
            Ok(encode(&splitter(&s)))
        }
        // damper(s, length)
        7 => {
            let s = section_of(a0)?;
            let length = num(input.at(1))?;
            Ok(encode(&damper(s, length)))
        }
        // diffuser(u)
        8 => {
            let u = Diffuser { round: a0.get("shape").as_str() == Some("round"), face: num(a0.get("face"))?, neck: num(a0.get("neck"))? };
            // the height is not read by the drawing, as the TypeScript's diffuser() does not read it
            Ok(encode(&diffuser(&u)))
        }
        // outlet(o)
        9 => {
            let o = Outlet { width: num(a0.get("width"))?, depth: num(a0.get("depth"))? };
            Ok(encode(&outlet(&o)))
        }
        _ => Err(format!("no operation {own}")),
    }
}
