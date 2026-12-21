//! edit.ts's pure geometry helpers, step for step (the same products and sums, in the same order): unitVec, pointGap,
//! readableAngle, exactSinCos, stretchOnto, dimensionLines, mitreCuts, and the 3D box helpers growBox3, unionBox3,
//! placeBox3. Probe operations 840 to 850 (src/vwxEditWasm.check.ts compares each with edit.ts to the bit).

use crate::types::{field, number_list, num, Affine, Pt};
use rodeo_format::js;
use rodeo_format::{Obj, Value};

/// A list item read as a number: undefined (past the end) is NaN.
fn nth(list: &[f64], i: usize) -> f64 {
    list.get(i).copied().unwrap_or(f64::NAN)
}

fn opt_list(v: &Value) -> Option<Vec<f64>> {
    match v {
        Value::Undefined | Value::Null => None,
        v => Some(number_list(v)),
    }
}

fn point(v: &Value) -> Pt {
    Pt::from_value(v)
}

fn arg(input: &Value, i: usize) -> &Value {
    input.at(i)
}

/// unitVec(a, b): the unit vector from a to b (NaN for a zero-length pair, as the division gives).
pub fn unit_vec(a: Pt, b: Pt) -> Pt {
    let l = js::hypot2(b.x - a.x, b.y - a.y);
    Pt { x: (b.x - a.x) / l, y: (b.y - a.y) / l }
}

/// pointGap(a, b): the distance between two points.
pub fn point_gap(a: Pt, b: Pt) -> f64 {
    js::hypot2(a.x - b.x, a.y - b.y)
}

/// readableAngle(u): the angle text along u reads at, degrees in (-90, 90].
pub fn readable_angle(u: Pt) -> f64 {
    let deg = (js::atan2(u.y, u.x) * 180.0) / std::f64::consts::PI;
    if deg > 90.0 {
        deg - 180.0
    } else if deg <= -90.0 {
        deg + 180.0
    } else {
        deg
    }
}

/// exactSinCos(deg): sine and cosine, exact at the quarter turns.
pub fn exact_sin_cos(deg: f64) -> (f64, f64) {
    let r = js::rem(js::rem(deg, 360.0) + 360.0, 360.0);
    if r == 0.0 {
        return (0.0, 1.0);
    }
    if r == 90.0 {
        return (1.0, 0.0);
    }
    if r == 180.0 {
        return (0.0, -1.0);
    }
    if r == 270.0 {
        return (-1.0, 0.0);
    }
    let pi = std::f64::consts::PI;
    (js::sin((deg * pi) / 180.0), js::cos((deg * pi) / 180.0))
}

/// stretchOnto(s0, e0, s, e): the map that lays s0-e0 onto s-e, stretched along it and kept across it.
pub fn stretch_onto(s0: Pt, e0: Pt, s: Pt, e: Pt) -> Affine {
    let l0 = js::hypot2(e0.x - s0.x, e0.y - s0.y);
    let l = js::hypot2(e.x - s.x, e.y - s.y);
    let u0 = Pt { x: (e0.x - s0.x) / l0, y: (e0.y - s0.y) / l0 };
    let u = Pt { x: (e.x - s.x) / l, y: (e.y - s.y) / l };
    let k = l / l0;
    let a = k * u.x * u0.x + u.y * u0.y;
    let c = k * u.x * u0.y - u.y * u0.x;
    let b = k * u.y * u0.x - u.x * u0.y;
    let d = k * u.y * u0.y + u.x * u0.x;
    Affine { a, b, c, d, e: s.x - (a * s0.x + c * s0.y), f: s.y - (b * s0.x + d * s0.y) }
}

/// dimensionLines(a, b, u, offset, gap, over, ext): the five lines a linear dimension has, in Vectorworks' order.
pub fn dimension_lines(a: Pt, b: Pt, u: Pt, offset: f64, gap: f64, over: f64, ext: f64) -> Vec<[Pt; 2]> {
    let n = Pt { x: -u.y, y: u.x };
    let along = |p: Pt, d: Pt, k: f64| Pt { x: p.x + d.x * k, y: p.y + d.y * k };
    let foot = |p: Pt| {
        let k = (p.x - a.x) * u.x + (p.y - a.y) * u.y;
        along(a, u, k)
    };
    let fa = along(foot(a), n, offset);
    let fb = along(foot(b), n, offset);
    let extension = |p: Pt, f: Pt| -> [Pt; 2] {
        let side = if (f.x - p.x) * n.x + (f.y - p.y) * n.y > 0.0 { 1.0 } else { -1.0 };
        [along(p, n, side * gap), along(f, n, side * over)]
    };
    vec![extension(a, fa), extension(b, fb), [along(fa, u, -ext), fa], [fb, along(fb, u, ext)], [fa, fb]]
}

/// mitreCuts: the two cuts (each (k, m)) that mitre a corner, or square cuts (zeros) where it does not.
/// `ea_end` / `eb_end` say the wall's end is "end" (not "start"); a and b are its (lo, hi); la and lb its (start, end).
pub fn mitre_cuts(a: (f64, f64), la: (Pt, Pt), ea_end: bool, b: (f64, f64), lb: (Pt, Pt), eb_end: bool) -> [(f64, f64); 2] {
    let max_mitre_turn: f64 = (150.0 * std::f64::consts::PI) / 180.0;
    let square = [(0.0, 0.0), (0.0, 0.0)];
    let unit = |l: (Pt, Pt)| {
        let (p, q) = l;
        let lg = js::hypot2(q.x - p.x, q.y - p.y);
        Pt { x: (q.x - p.x) / lg, y: (q.y - p.y) / lg }
    };
    let ua = unit(la);
    let ub = unit(lb);
    let ta = if ea_end { ua } else { Pt { x: -ua.x, y: -ua.y } };
    let tb = if !eb_end { ub } else { Pt { x: -ub.x, y: -ub.y } };
    let turn = js::atan2(ta.x * tb.y - ta.y * tb.x, ta.x * tb.x + ta.y * tb.y);
    if turn.abs() > max_mitre_turn || js::sin(turn).abs() < 1e-9 {
        return square;
    }
    // a face: the line so far across a wall's line (left of it positive)
    let face = |l: (Pt, Pt), u: Pt, c: f64| (Pt { x: l.0.x - u.y * c, y: l.0.y + u.x * c }, u);
    let meet = |f: (Pt, Pt), g: (Pt, Pt)| -> Pt {
        let t = ((g.0.x - f.0.x) * g.1.y - (g.0.y - f.0.y) * g.1.x) / (f.1.x * g.1.y - f.1.y * g.1.x);
        Pt { x: f.0.x + f.1.x * t, y: f.0.y + f.1.y * t }
    };
    let (a_left, a_right) = if ea_end { (a.1, a.0) } else { (a.0, a.1) };
    let (b_left, b_right) = if !eb_end { (b.1, b.0) } else { (b.0, b.1) };
    let p = meet(face(la, ua, a_left), face(lb, ub, b_left));
    let q = meet(face(la, ua, a_right), face(lb, ub, b_right));
    let cut_of = |l: (Pt, Pt), u: Pt, end_is_start: bool| -> Option<(f64, f64)> {
        let start = l.0;
        let along = |pt: Pt| (pt.x - start.x) * u.x + (pt.y - start.y) * u.y;
        let across = |pt: Pt| (pt.y - start.y) * u.x - (pt.x - start.x) * u.y;
        let length = point_gap(l.0, l.1);
        let dc = across(q) - across(p);
        if !(dc.abs() > 1e-9) {
            return None;
        }
        let k = (along(q) - along(p)) / dc;
        let m = along(p) - (if end_is_start { 0.0 } else { length }) - k * across(p);
        let within = [across(p), across(q)].iter().all(|&c| (k * c + m).abs() < length / 2.0);
        if within {
            Some((k, m))
        } else {
            None
        }
    };
    let ca = cut_of(la, ua, !ea_end);
    let cb = cut_of(lb, ub, !eb_end);
    match (ca, cb) {
        (Some(x), Some(y)) => [x, y],
        _ => square,
    }
}

fn cut_obj((k, m): (f64, f64)) -> Value {
    Obj::new().set("k", k).set("m", m).into()
}

/// The fast lane (op 846, mitreCuts): the arguments flat, 14 numbers: a's lo and hi, la's start x and y and end x and
/// y, 1 when la's end is the end cut (else 0), then b's the same. Answers the two cuts' k and m (four numbers). The
/// same mitre_cuts as the general call, so the answers match it to the bit.
pub fn fast_mitre(input: &[f64], out: &mut Vec<f64>) -> bool {
    if input.len() != 14 {
        return false;
    }
    let seg = |i: usize| (Pt { x: input[i], y: input[i + 1] }, Pt { x: input[i + 2], y: input[i + 3] });
    let cuts = mitre_cuts((input[0], input[1]), seg(2), input[6] != 0.0, (input[7], input[8]), seg(9), input[13] != 0.0);
    for (k, m) in cuts {
        out.push(k);
        out.push(m);
    }
    true
}

/// growBox3(box, xyz): the box (x0, y0, z0, x1, y1, z1) grown to hold the points xyz (a flat list of triples).
pub fn grow_box3(bx: Option<Vec<f64>>, xyz: &[f64]) -> Option<Vec<f64>> {
    if xyz.len() < 3 {
        return bx;
    }
    let mut b: Vec<f64> = match bx {
        Some(v) => v,
        None => vec![f64::INFINITY, f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY],
    };
    // a box shorter than six numbers takes the missing ones as undefined, which the arithmetic reads as NaN
    if b.len() < 6 {
        b.resize(6, f64::NAN);
    }
    let mut i = 0;
    while i + 2 < xyz.len() {
        for k in 0..3 {
            b[k] = js::min(nth(&b, k), xyz[i + k]);
            b[k + 3] = js::max(nth(&b, k + 3), xyz[i + k]);
        }
        i += 3;
    }
    Some(b)
}

/// unionBox3(a, b): the box holding both; a missing box gives the other.
pub fn union_box3(a: Option<Vec<f64>>, b: Option<Vec<f64>>) -> Option<Vec<f64>> {
    match (a, b) {
        (Some(a), Some(b)) => Some((0..6).map(|k| if k < 3 { js::min(nth(&a, k), nth(&b, k)) } else { js::max(nth(&a, k), nth(&b, k)) }).collect()),
        (a, b) => a.or(b),
    }
}

/// placeBox3(box, m): the box round box's corners carried by m (rows: the x, y and z axes' images, then the offset).
pub fn place_box3(bx: Option<Vec<f64>>, m: &[f64]) -> Option<Vec<f64>> {
    let b = bx?;
    let mut corners: Vec<f64> = Vec::new();
    for x in [nth(&b, 0), nth(&b, 3)] {
        for y in [nth(&b, 1), nth(&b, 4)] {
            for z in [nth(&b, 2), nth(&b, 5)] {
                for k in 0..3 {
                    corners.push(x * nth(m, k) + y * nth(m, 3 + k) + z * nth(m, 6 + k) + nth(m, 9 + k));
                }
            }
        }
    }
    grow_box3(None, &corners)
}

fn box_value(b: Option<Vec<f64>>) -> Value {
    match b {
        Some(v) => Value::Nums(v),
        None => Value::Null,
    }
}

/// The probe operations 840 to 850, one input array whose items are the helper's arguments in order.
pub fn call(op: u32, input: &Value) -> Result<Value, String> {
    let out = match op {
        840 => unit_vec(point(arg(input, 0)), point(arg(input, 1))).to_value(),
        841 => Value::Num(point_gap(point(arg(input, 0)), point(arg(input, 1)))),
        842 => Value::Num(readable_angle(point(arg(input, 0)))),
        843 => stretch_onto(point(arg(input, 0)), point(arg(input, 1)), point(arg(input, 2)), point(arg(input, 3))).to_value(),
        844 => {
            let lines = dimension_lines(
                point(arg(input, 0)),
                point(arg(input, 1)),
                point(arg(input, 2)),
                num(arg(input, 3)),
                num(arg(input, 4)),
                num(arg(input, 5)),
                num(arg(input, 6)),
            );
            Value::Arr(lines.iter().map(|[p, q]| Value::Arr(vec![p.to_value(), q.to_value()])).collect())
        }
        846 => {
            let range = |v: &Value| (num(field(v, "lo")), num(field(v, "hi")));
            let seg = |v: &Value| (point(field(v, "start")), point(field(v, "end")));
            let is_end = |v: &Value| matches!(v, Value::Str(s) if s == "end");
            let [x, y] = mitre_cuts(
                range(arg(input, 0)),
                seg(arg(input, 1)),
                is_end(arg(input, 2)),
                range(arg(input, 3)),
                seg(arg(input, 4)),
                is_end(arg(input, 5)),
            );
            Value::Arr(vec![cut_obj(x), cut_obj(y)])
        }
        847 => {
            let (s, c) = exact_sin_cos(num(arg(input, 0)));
            Obj::new().set("s", s).set("c", c).into()
        }
        848 => box_value(grow_box3(opt_list(arg(input, 0)), &number_list(arg(input, 1)))),
        849 => box_value(union_box3(opt_list(arg(input, 0)), opt_list(arg(input, 1)))),
        850 => box_value(place_box3(opt_list(arg(input, 0)), &number_list(arg(input, 1)))),
        _ => return Err(format!("no operation {op}")),
    };
    Ok(out)
}
