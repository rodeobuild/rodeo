//! roadShapes.ts's four builders, step for step (the same float operations in the same order, the trigonometry through js::,
//! Math.max and Math.sign as the engine's, so the same values to the bit): op 901 straightRoad, 902 curvedRoad, 903 teeRoad,
//! 904 polyRoad. Points cross as a flat list of x, y pairs; a poly road's offsets are polyline.rs's offset_polyline.
//!
//! The result is null (Value::Null) where the TypeScript returns null, or otherwise six lists of polylines, in the order
//! paving, curbs, bands, edges, joints, loci, each a `[flat, counts]` pair (a flat list of x, y pairs and the number of
//! points in each polyline). The paving and the loci are one polyline each (loci may be empty).

use crate::polyline::{offset_polyline, P};
use rodeo_format::{js, Value};

/// roadShapes.ts's ARC_STEP_DEG: degrees an arc's points step at most
const ARC_STEP_DEG: f64 = 3.0;

fn rad(deg: f64) -> f64 {
    (deg * std::f64::consts::PI) / 180.0
}

/// Points round `c` at radius `r` from angle `a0` to `a1` (degrees), both ends included.
fn arc(c: P, r: f64, a0: f64, a1: f64) -> Vec<P> {
    let n = js::max(2.0, ((a1 - a0).abs() / ARC_STEP_DEG).ceil()) as usize;
    let nf = n as f64;
    (0..=n)
        .map(|k| {
            let a = rad(a0 + ((a1 - a0) * k as f64) / nf);
            P { x: c.x + r * js::cos(a), y: c.y + r * js::sin(a) }
        })
        .collect()
}

/// The band between radii `r0` and `r1` round `c` from `a0` to `a1` degrees, as an outline.
fn sector(c: P, r0: f64, r1: f64, a0: f64, a1: f64) -> Vec<P> {
    let mut v = arc(c, r1, a0, a1);
    v.extend(arc(c, r0, a1, a0));
    v
}

fn box_of(x0: f64, y0: f64, x1: f64, y1: f64) -> Vec<P> {
    vec![P { x: x0, y: y0 }, P { x: x1, y: y0 }, P { x: x1, y: y1 }, P { x: x0, y: y1 }]
}

fn seg(x0: f64, y0: f64, x1: f64, y1: f64) -> Vec<P> {
    vec![P { x: x0, y: y0 }, P { x: x1, y: y1 }]
}

/// A list of polylines, kept as one flat list of x, y pairs and the number of points in each.
#[derive(Default)]
struct Lines {
    flat: Vec<f64>,
    counts: Vec<f64>,
}

impl Lines {
    fn push(&mut self, pts: &[P]) {
        for p in pts {
            self.flat.push(p.x);
            self.flat.push(p.y);
        }
        self.counts.push(pts.len() as f64);
    }

    fn value(&self) -> Value {
        Value::Arr(vec![Value::F64s(self.flat.clone()), Value::Nums(self.counts.clone())])
    }
}

/// A road plan: the six lists, in roadShapes.ts's RoadPlan order.
#[derive(Default)]
pub(crate) struct Plan {
    paving: Lines,
    curbs: Lines,
    bands: Lines,
    edges: Lines,
    joints: Lines,
    loci: Lines,
}

impl Plan {
    fn value(&self) -> Value {
        Value::Arr(vec![self.paving.value(), self.curbs.value(), self.bands.value(), self.edges.value(), self.joints.value(), self.loci.value()])
    }
}

/// straightRoad(length, paving, curb, joints)
pub(crate) fn straight_road(length: f64, paving: f64, curb: f64, joints: bool) -> Option<Plan> {
    if !(length > 0.0 && paving > 0.0 && curb >= 0.0) {
        return None;
    }
    let h = paving / 2.0;
    let mut p = Plan::default();
    p.paving.push(&box_of(0.0, -h, length, h));
    if curb > 0.0 {
        p.curbs.push(&box_of(0.0, h, length, h + curb));
        p.curbs.push(&box_of(0.0, -h - curb, length, -h));
    } else {
        p.edges.push(&seg(0.0, h, length, h));
        p.edges.push(&seg(0.0, -h, length, -h));
    }
    if joints {
        p.joints.push(&seg(0.0, -h, 0.0, h));
        p.joints.push(&seg(length, -h, length, h));
    }
    Some(p)
}

/// curvedRoad(radius, width, curb, sweep, joints)
pub(crate) fn curved_road(radius: f64, width: f64, curb: f64, sweep: f64, joints: bool) -> Option<Plan> {
    let turn = sweep.abs();
    if !(width > 0.0 && curb >= 0.0 && turn > 0.0 && turn < 360.0 && radius - width / 2.0 - curb > 0.0) {
        return None;
    }
    let s = js::sign(sweep);
    let c = P { x: 0.0, y: s * radius };
    // angles round the centre: the start lies straight across from it
    let a0 = -s * 90.0;
    let a1 = a0 + sweep;
    let ri = radius - width / 2.0;
    let ro = radius + width / 2.0;
    let mut p = Plan::default();
    p.paving.push(&sector(c, ri, ro, a0, a1));
    if curb > 0.0 {
        p.curbs.push(&sector(c, ro, ro + curb, a0, a1));
        p.curbs.push(&sector(c, ri - curb, ri, a0, a1));
    } else {
        p.edges.push(&arc(c, ro, a0, a1));
        p.edges.push(&arc(c, ri, a0, a1));
    }
    if joints {
        for a in [a0, a1] {
            p.joints.push(&[arc(c, ri, a, a)[0], arc(c, ro, a, a)[0]]);
        }
    }
    p.loci.push(&[c]);
    Some(p)
}

/// teeRoad(radius, throat, gutter, curb, gutterCurb, joints)
pub(crate) fn tee_road(radius: f64, throat: f64, gutter: f64, curb: f64, gutter_curb: bool, joints: bool) -> Option<Plan> {
    if !(radius > 0.0 && throat > 0.0 && gutter > 0.0 && curb >= 0.0 && curb < radius) {
        return None;
    }
    let h = throat / 2.0;
    let left = P { x: 0.0, y: h + radius };
    let right = P { x: 0.0, y: -h - radius };
    let far = radius + gutter;
    let mut p = Plan::default();
    let mut paving = vec![P { x: 0.0, y: -h }];
    paving.extend(arc(left, radius, -90.0, 0.0));
    paving.push(P { x: far, y: h + radius });
    paving.push(P { x: far, y: -h - radius });
    paving.extend(arc(right, radius, 0.0, 90.0));
    p.paving.push(&paving);
    if curb > 0.0 {
        p.curbs.push(&sector(left, radius - curb, radius, -90.0, 0.0));
        p.curbs.push(&sector(right, radius - curb, radius, 0.0, 90.0));
    } else {
        p.edges.push(&arc(left, radius, -90.0, 0.0));
        p.edges.push(&arc(right, radius, 0.0, 90.0));
    }
    if gutter_curb && curb > 0.0 {
        p.curbs.push(&box_of(far, -h - radius, far + curb, h + radius));
    } else {
        p.edges.push(&seg(far, -h - radius, far, h + radius));
    }
    if joints {
        p.joints.push(&seg(0.0, -h, 0.0, h));
        p.joints.push(&seg(radius, h + radius, far, h + radius));
        p.joints.push(&seg(radius, -h - radius, far, -h - radius));
    }
    p.loci.push(&[left, right]);
    Some(p)
}

/// The band between two rings that run the same way round, as one outline: round `a`, across to `b` and back round it the other way.
fn keyhole(a: &[P], b: &[P]) -> Vec<P> {
    let mut v: Vec<P> = a.to_vec();
    v.push(a[0]);
    v.push(b[0]);
    v.extend(b[1..].iter().rev().copied());
    v.push(b[0]);
    v
}

/// a ring: the polyline with its first point again at the end
fn ring(l: &[P]) -> Vec<P> {
    let mut v = l.to_vec();
    v.push(l[0]);
    v
}

/// polyRoad(path, closed, paving, curb, joints)
pub(crate) fn poly_road(path: &[P], closed: bool, paving: f64, curb: f64, joints: bool) -> Option<Plan> {
    if !(paving > 0.0 && curb >= 0.0) || path.len() < (if closed { 3 } else { 2 }) {
        return None;
    }
    let h = paving / 2.0;
    let left = offset_polyline(path, closed, h);
    let right = offset_polyline(path, closed, -h);
    let left_curb = if curb > 0.0 { offset_polyline(path, closed, h + curb) } else { left.clone() };
    let right_curb = if curb > 0.0 { offset_polyline(path, closed, -h - curb) } else { right.clone() };
    let (left, right, left_curb, right_curb) = match (left, right, left_curb, right_curb) {
        (Some(a), Some(b), Some(c), Some(d)) => (a, b, c, d),
        _ => return None,
    };
    let mut p = Plan::default();
    if closed {
        p.paving.push(&keyhole(&left, &right));
        if curb > 0.0 {
            p.bands.push(&keyhole(&left_curb, &left));
            p.bands.push(&keyhole(&right, &right_curb));
            p.edges.push(&ring(&left));
            p.edges.push(&ring(&left_curb));
            p.edges.push(&ring(&right));
            p.edges.push(&ring(&right_curb));
        } else {
            p.edges.push(&ring(&left));
            p.edges.push(&ring(&right));
        }
        return Some(p);
    }
    // an open road: the band from one side to the other, back the way it came
    let band = |a: &[P], b: &[P]| -> Vec<P> {
        let mut v = a.to_vec();
        v.extend(b.iter().rev().copied());
        v
    };
    p.paving.push(&band(&left, &right));
    if curb > 0.0 {
        p.curbs.push(&band(&left_curb, &left));
        p.curbs.push(&band(&right, &right_curb));
    } else {
        p.edges.push(&left);
        p.edges.push(&right);
    }
    if joints {
        p.joints.push(&[left[0], right[0]]);
        p.joints.push(&[left[left.len() - 1], right[right.len() - 1]]);
    }
    Some(p)
}

fn num(input: &Value, i: usize) -> Result<f64, String> {
    input.at(i).as_f64().ok_or_else(|| format!("road argument {i} is a number"))
}

fn flag(input: &Value, i: usize) -> Result<bool, String> {
    Ok(num(input, i)? != 0.0)
}

fn plan_value(p: Option<Plan>) -> Value {
    match p {
        Some(p) => p.value(),
        None => Value::Null,
    }
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => Ok(plan_value(straight_road(num(input, 0)?, num(input, 1)?, num(input, 2)?, flag(input, 3)?))),
        2 => Ok(plan_value(curved_road(num(input, 0)?, num(input, 1)?, num(input, 2)?, num(input, 3)?, flag(input, 4)?))),
        3 => Ok(plan_value(tee_road(num(input, 0)?, num(input, 1)?, num(input, 2)?, num(input, 3)?, flag(input, 4)?, flag(input, 5)?))),
        4 => {
            let path = match input.at(0) {
                Value::F64s(f) => f,
                _ => return Err("the path must be a Float64Array".into()),
            };
            if path.len() % 2 != 0 {
                return Err("the path comes in pairs".into());
            }
            if path.iter().any(|v| !v.is_finite()) {
                return Err("a road point is not finite".into());
            }
            let pts: Vec<P> = path.chunks_exact(2).map(|c| P { x: c[0], y: c[1] }).collect();
            Ok(plan_value(poly_road(&pts, flag(input, 1)?, num(input, 2)?, num(input, 3)?, flag(input, 4)?)))
        }
        _ => Err(format!("no road operation {own}")),
    }
}
