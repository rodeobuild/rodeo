//! memberShapes.ts's linearMember and columnSection, step for step (the same float operations in the same order as the
//! TypeScript), module 16. linearMember (op 1601) is one call: the member's left and right edges, its caps and its centre
//! marks, or the message the TypeScript gives; the body (left then right back) is rebuilt in TypeScript. columnSection (op
//! 1602) draws a round or rectangular column's section; a steel section stays in TypeScript (stage's steelOutline). geom's
//! offset is railing.rs's copy, shared here. A field that is not a number (or a flag) is handed to the TypeScript.

use crate::railing::{dist, offset_polyline, P};
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};
use std::f64::consts::PI;

/** MAX_MEMBER_MITER: the steepest miter Vectorworks allows, degrees either way from a square cut */
const MAX_MEMBER_MITER: f64 = 70.0;
/** CIRCLE_STEPS: points round a circular column */
const CIRCLE_STEPS: usize = 64;

fn at(x: f64, y: f64) -> P {
    P { x, y }
}

/** memberShapes' unit: the unit direction from a to b (the path has no repeated point by now, so the distance is not 0). */
fn unit(a: P, b: P) -> P {
    let d = dist(a, b);
    at((b.x - a.x) / d, (b.y - a.y) / d)
}

/** how far `b` lies past `a` along `u` */
fn dot(a: P, b: P, u: P) -> f64 {
    (b.x - a.x) * u.x + (b.y - a.y) * u.y
}

/** A linear member's fields, as memberShapes' LinearMember reads them; `middle` is the TypeScript's body middle (align and offset). */
struct Linear {
    middle: f64,
    start_offset: f64,
    end_offset: f64,
    start_miter: f64,
    end_miter: f64,
    start_cap: bool,
    end_cap: bool,
    /** the centre mark's length and gap, when the member has one */
    mark: Option<(f64, f64)>,
}

/**
 * linearMember(path, breadth, m): the left edge, the right edge, the caps (four numbers each: the left and right points)
 * and the centre marks (four numbers each: the two ends), as flat lists; or the message the TypeScript gives.
 */
fn linear_member(path: &[P], breadth: f64, m: &Linear) -> Value {
    let mut pts: Vec<P> = Vec::with_capacity(path.len());
    for &p in path {
        let keep = match pts.last() {
            None => true,
            Some(&last) => dist(last, p) > 1e-6,
        };
        if keep {
            pts.push(p);
        }
    }
    if pts.len() < 2 {
        return Value::from("Click two points apart for the member.");
    }
    if !(breadth > 0.0) {
        return Value::from("Set the member's Breadth over 0.");
    }
    if m.start_miter.abs() > MAX_MEMBER_MITER || m.end_miter.abs() > MAX_MEMBER_MITER {
        return Value::from(format!("Keep the miters within {}° of square.", js::num_to_string(MAX_MEMBER_MITER)));
    }
    let n = pts.len();
    let u0 = unit(pts[0], pts[1]);
    let u1 = unit(pts[n - 2], pts[n - 1]);
    // the path run on (or cut back) at its ends
    pts[0] = at(pts[0].x - u0.x * m.start_offset, pts[0].y - u0.y * m.start_offset);
    pts[n - 1] = at(pts[n - 1].x + u1.x * m.end_offset, pts[n - 1].y + u1.y * m.end_offset);
    // its first and last stretches still run the way they were clicked
    let forward = |q: &[P]| dot(q[0], q[1], u0) > 0.0 && dot(q[n - 2], q[n - 1], u1) > 0.0;
    if !forward(&pts) {
        return Value::from("The end offsets leave nothing of the member.");
    }
    let half = breadth / 2.0;
    let (Some(left), Some(right), Some(centre)) = (
        offset_polyline(&pts, false, m.middle + half),
        offset_polyline(&pts, false, m.middle - half),
        offset_polyline(&pts, false, m.middle),
    ) else {
        return Value::from("The member's path turns back on itself too tightly for its breadth.");
    };
    if left.len() != n || right.len() != n || centre.len() != n {
        return Value::from("The member's path turns back on itself too tightly for its breadth.");
    }
    let ts = js::tan((m.start_miter * PI) / 180.0);
    let te = js::tan((m.end_miter * PI) / 180.0);
    // each edge's ends slide along the path by how far it lies left of the middle times the miter's tangent
    let cut = |edge: &[P], across: f64| -> Option<Vec<P>> {
        let mut out = edge.to_vec();
        out[0] = at(edge[0].x - u0.x * across * ts, edge[0].y - u0.y * across * ts);
        out[n - 1] = at(edge[n - 1].x + u1.x * across * te, edge[n - 1].y + u1.y * across * te);
        if forward(&out) {
            Some(out)
        } else {
            None
        }
    };
    let (Some(l), Some(r)) = (cut(&left, half), cut(&right, -half)) else {
        return Value::from("The miters cross: make the member longer or its miters smaller.");
    };
    let mut caps: Vec<f64> = Vec::new();
    if m.start_cap {
        caps.extend([l[0].x, l[0].y, r[0].x, r[0].y]);
    }
    if m.end_cap {
        caps.extend([l[n - 1].x, l[n - 1].y, r[n - 1].x, r[n - 1].y]);
    }
    let mut marks: Vec<f64> = Vec::new();
    if let Some((length, gap)) = m.mark {
        if length > 0.0 {
            let s = centre[0];
            let e = centre[n - 1];
            marks.extend([s.x - u0.x * gap, s.y - u0.y * gap, s.x - u0.x * (gap + length), s.y - u0.y * (gap + length)]);
            marks.extend([e.x + u1.x * gap, e.y + u1.y * gap, e.x + u1.x * (gap + length), e.y + u1.y * (gap + length)]);
        }
    }
    let flat = |ps: &[P]| -> Vec<f64> { ps.iter().flat_map(|q| [q.x, q.y]).collect() };
    Value::from(
        Obj::new()
            .set("left", Value::Nums(flat(&l)))
            .set("right", Value::Nums(flat(&r)))
            .set("caps", Value::Nums(caps))
            .set("marks", Value::Nums(marks)),
    )
}

/**
 * columnSection for a round or rectangular column (the steel case is the TypeScript's): the outline as a flat list, or
 * the message the TypeScript gives.
 */
fn column_section(round: bool, depth: f64, width: f64) -> Value {
    if round {
        if !(width > 0.0) {
            return Value::from("Set a Breadth over 0 for the column's diameter.");
        }
        let mut flat: Vec<f64> = Vec::with_capacity(CIRCLE_STEPS * 2);
        for i in 0..CIRCLE_STEPS {
            let a = (2.0 * PI * i as f64) / CIRCLE_STEPS as f64;
            flat.push((width / 2.0) * js::cos(a));
            flat.push((width / 2.0) * js::sin(a));
        }
        return Value::Nums(flat);
    }
    if !(depth > 0.0 && width > 0.0) {
        return Value::from("Set a Depth and Breadth over 0.");
    }
    Value::Nums(vec![-width / 2.0, -depth / 2.0, width / 2.0, -depth / 2.0, width / 2.0, depth / 2.0, -width / 2.0, depth / 2.0])
}

/** A number field; anything else is handed to the TypeScript. */
fn num(v: &Value) -> Result<f64, String> {
    match v {
        Value::Num(n) => Ok(*n),
        _ => Err(to_typescript("a member's number is not a number")),
    }
}

/** A flag field; anything else is handed to the TypeScript. */
fn flag(v: &Value) -> Result<bool, String> {
    match v {
        Value::Bool(b) => Ok(*b),
        _ => Err(to_typescript("a member's cap is not a flag")),
    }
}

/** Points from a flat list of x, y pairs. */
fn points(flat: &[f64]) -> Result<Vec<P>, String> {
    if flat.len() % 2 != 0 {
        return Err(to_typescript("the points come in pairs"));
    }
    Ok(flat.chunks_exact(2).map(|c| at(c[0], c[1])).collect())
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // linearMember(path, breadth, m)
        1 => {
            let path = points(&input.at(0).nums().ok_or_else(|| to_typescript("the path is a list of numbers"))?)?;
            let breadth = num(input.at(1))?;
            let m = input.at(2);
            let breadth_half = breadth / 2.0;
            // (align === "left" ? -breadth / 2 : align === "right" ? breadth / 2 : 0) + offset, as the TypeScript
            let side = match m.get("align").as_str() {
                Some("left") => -breadth / 2.0,
                Some("right") => breadth_half,
                _ => 0.0,
            };
            let middle = side + num(m.get("offset"))?;
            let mark = match m.get("mark") {
                Value::Null | Value::Undefined => None,
                mk => Some((num(mk.get("length"))?, num(mk.get("gap"))?)),
            };
            let lin = Linear {
                middle,
                start_offset: num(m.get("startOffset"))?,
                end_offset: num(m.get("endOffset"))?,
                start_miter: num(m.get("startMiter"))?,
                end_miter: num(m.get("endMiter"))?,
                start_cap: flag(m.get("startCap"))?,
                end_cap: flag(m.get("endCap"))?,
                mark,
            };
            Ok(linear_member(&path, breadth, &lin))
        }
        // columnSection(kind, depth, width): kind "circle" is round, anything else a rectangle (steel stays in TypeScript)
        2 => {
            let round = input.at(0).as_str() == Some("circle");
            let depth = num(input.at(1))?;
            let width = num(input.at(2))?;
            Ok(column_section(round, depth, width))
        }
        _ => Err(format!("no operation {own}")),
    }
}
