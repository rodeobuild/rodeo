//! radiusVertices (radiusPolyline.ts) in Rust, op 1464: a polyline's fillet (arc) vertices made radius vertices, step for
//! step as the TypeScript does it (its fillets come from geometry.rs's fillet_arcs, the same maths as filletArcs).
//!
//!   1464 radiusVertices(vertices, closed) -> {kind, points, closed, vertices, radii} | null
//!
//! Each vertex is {p, kind, radius?}. A vertex whose kind is not a string is handed to the TypeScript (what JavaScript does
//! with an undefined kind is not reproduced here). Math.sign, Math.max and Math.min keep their NaN and -0 results (js::).

use crate::geometry::{fillet_arcs, FilletArc};
use std::borrow::Cow;
use crate::types::{field, num, Pt};
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

type R<T> = Result<T, String>;

const TAU: f64 = 2.0 * std::f64::consts::PI;

/// A vertex's kind name: a name of the five (borrowed, so no string is made per vertex) or another string from the input.
type Kind = Cow<'static, str>;

/// geometry.rs's vertex_code on a kind name: corner 0, bezier 1, cubic 2, arc 3, through 4, anything else -1 (NO_KIND).
fn code_of(k: &str) -> i32 {
    match k {
        "corner" => 0,
        "bezier" => 1,
        "cubic" => 2,
        "arc" => 3,
        "through" => 4,
        _ => -1,
    }
}

/// One vertex of the radius polyline: its point, kind name, radius and, for an arc vertex, the arc it is on.
#[derive(Clone)]
struct Item {
    p: Pt,
    kind: Kind,
    radius: f64,
    arc: Option<FilletArc>,
}

/// radiusPolyline.ts's near: the two points are within tol.
fn near(a: Pt, b: Pt, tol: f64) -> bool {
    js::hypot2(a.x - b.x, a.y - b.y) <= tol
}

/// sameCircle: two arcs on one circle, turning the same way.
fn same_circle(a: &FilletArc, b: &FilletArc) -> bool {
    let tol = 1e-7 * js::max(a.r, b.r);
    near(a.centre, b.centre, tol) && (a.r - b.r).abs() <= tol && js::sign(a.sweep) == js::sign(b.sweep)
}

/// push: a vertex where the last one is stands for both, as the one that isn't a corner.
fn push(items: &mut Vec<Item>, it: Item, tol: f64) {
    if let Some(last) = items.last() {
        if near(last.p, it.p, tol) {
            if it.kind != "corner" {
                let n = items.len();
                items[n - 1] = it;
            }
            return;
        }
    }
    items.push(it);
}

/// joint(k): a corner between two arcs on one circle (the list must hold k's neighbours).
fn joint(items: &[Item], k: usize) -> bool {
    let n = items.len();
    let a = &items[(k + n - 1) % n].arc;
    let b = &items[(k + 1) % n].arc;
    items[k].kind == "corner" && matches!((a, b), (Some(a), Some(b)) if same_circle(a, b))
}

/// The polyline these vertices make, as (points, kinds, radii), or None when none of its fillets is drawn.
fn radius_vertices(vertices: &[(Pt, Kind, f64)], closed: bool) -> Option<(Vec<Pt>, Vec<Kind>, Vec<f64>)> {
    let codes: Vec<(Pt, i32, f64)> = vertices.iter().map(|(p, k, r)| (*p, code_of(k), *r)).collect();
    let arcs = fillet_arcs(&codes, closed);
    if !arcs.iter().any(Option::is_some) {
        return None;
    }
    let xs: Vec<f64> = vertices.iter().map(|v| v.0.x).collect();
    let ys: Vec<f64> = vertices.iter().map(|v| v.0.y).collect();
    let span_x = js::max_of(&xs) - js::min_of(&xs);
    let span_y = js::max_of(&ys) - js::min_of(&ys);
    let tol = 1e-9 * js::max(js::max(span_x, span_y), 1.0);
    let mut items: Vec<Item> = Vec::new();
    for (i, (p, kind, radius)) in vertices.iter().enumerate() {
        match &arcs[i] {
            // an arc vertex that isn't drawn bent is a corner
            None => {
                let arc_kind = &**kind == "arc";
                let it = Item {
                    p: *p,
                    kind: if arc_kind { Cow::Borrowed("corner") } else { kind.clone() },
                    radius: if arc_kind { 0.0 } else { *radius },
                    arc: None,
                };
                push(&mut items, it, tol);
            }
            Some(f) => {
                let mid = js::atan2(f.from.y - f.centre.y, f.from.x - f.centre.x) + f.sweep / 2.0;
                push(&mut items, Item { p: f.from, kind: Cow::Borrowed("corner"), radius: 0.0, arc: None }, tol);
                let through = Pt { x: f.centre.x + f.r * js::cos(mid), y: f.centre.y + f.r * js::sin(mid) };
                push(&mut items, Item { p: through, kind: Cow::Borrowed("through"), radius: f.r, arc: Some(*f) }, tol);
                push(&mut items, Item { p: f.to, kind: Cow::Borrowed("corner"), radius: 0.0, arc: None }, tol);
            }
        }
    }
    if closed && items.len() > 1 && near(items[items.len() - 1].p, items[0].p, tol) {
        let last = items.pop().expect("a vertex to pop");
        if last.kind != "corner" {
            items[0] = last;
        }
    }
    // a closed polyline starts at a corner that isn't a joint, so each joint is inside the list
    if closed {
        let n = items.len();
        if let Some(start) = (0..n).find(|&k| items[k].kind == "corner" && !joint(&items, k)) {
            if start > 0 {
                items.rotate_left(start);
            }
        }
    }
    // where two arcs on one circle meet: what is left of a whole turn when they are joined
    let mut k = 1;
    while k + 1 < items.len() {
        let a = items[k - 1].arc;
        let b = items[k + 1].arc;
        match (a, b) {
            (Some(a), Some(b)) if joint(&items, k) && (a.sweep + b.sweep).abs() < TAU - 1e-6 => {
                let arc = FilletArc { from: a.from, to: b.to, centre: a.centre, r: a.r, sweep: a.sweep + b.sweep };
                let merged = Item { p: items[k].p, kind: Cow::Borrowed("through"), radius: a.r, arc: Some(arc) };
                items.splice(k - 1..k + 2, std::iter::once(merged));
            }
            _ => k += 1,
        }
    }
    let points = items.iter().map(|it| it.p).collect();
    let kinds = items.iter().map(|it| it.kind.clone()).collect();
    let radii = items.iter().map(|it| it.radius).collect();
    Some((points, kinds, radii))
}

/// Reads one vertex {p, kind, radius?}; a kind that is not a string goes to the TypeScript.
fn vertex_of(v: &Value) -> R<(Pt, Kind, f64)> {
    let kind = match field(v, "kind") {
        Value::Str(s) => Cow::Owned(s.clone()),
        _ => return Err(to_typescript("a vertex kind that is not a string")),
    };
    let radius = match field(v, "radius") {
        Value::Undefined | Value::Null => 0.0,
        r => num(r),
    };
    Ok((Pt::from_value(field(v, "p")), kind, radius))
}

/// The kind names by VERTEX_CODE (the TypeScript's codes: corner 0, bezier 1, cubic 2, arc 3, through 4).
const KIND_NAMES: [&str; 5] = ["corner", "bezier", "cubic", "arc", "through"];

/// The fast lane (op 1464, flat): input = [closed (1 or 0), n, then per vertex x, y, kind code, radius (0 when absent)];
/// the answer flat: the point count and per point x, y, kind code, radius, or -1 for null. The same maths as the general
/// call (radius_vertices). False where the input is not as written (the TypeScript then runs the general call).
pub fn fast_radius(input: &[f64], out: &mut Vec<f64>) -> bool {
    if input.len() < 2 || input[1] < 0.0 || input[1].fract() != 0.0 {
        return false;
    }
    let n = input[1] as usize;
    if input.len() != 2 + 4 * n {
        return false;
    }
    let mut vertices: Vec<(Pt, Kind, f64)> = Vec::with_capacity(n);
    for i in 0..n {
        let b = 2 + 4 * i;
        let code = input[b + 2];
        if !(code >= 0.0 && code < KIND_NAMES.len() as f64 && code.fract() == 0.0) {
            return false;
        }
        vertices.push((Pt { x: input[b], y: input[b + 1] }, Cow::Borrowed(KIND_NAMES[code as usize]), input[b + 3]));
    }
    match radius_vertices(&vertices, input[0] != 0.0) {
        Some((points, kinds, radii)) => {
            out.push(points.len() as f64);
            for ((p, k), r) in points.iter().zip(kinds.iter()).zip(radii.iter()) {
                let code = KIND_NAMES.iter().position(|name| *name == &**k).unwrap_or(0);
                out.extend_from_slice(&[p.x, p.y, code as f64, *r]);
            }
        }
        None => out.push(-1.0),
    }
    true
}


pub fn call(op: u32, input: &Value) -> R<Value> {
    match op {
        1464 => {
            let vs = match input.at(0) {
                Value::Arr(vs) => vs,
                _ => return Err(to_typescript("vertices that are not a list")),
            };
            let closed = match input.at(1) {
                Value::Bool(b) => *b,
                _ => return Err(to_typescript("closed that is not a boolean")),
            };
            let vertices: Vec<(Pt, Kind, f64)> = vs.iter().map(vertex_of).collect::<R<Vec<_>>>()?;
            Ok(match radius_vertices(&vertices, closed) {
                Some((points, kinds, radii)) => Obj::new()
                    .set("kind", "polyline")
                    .set("points", Value::Arr(points.into_iter().map(|p| p.to_value()).collect()))
                    .set("closed", closed)
                    .set("vertices", Value::Arr(kinds.into_iter().map(|k| Value::Str(k.into_owned())).collect()))
                    .set("radii", Value::Nums(radii))
                    .into(),
                None => Value::Null,
            })
        }
        _ => Err(format!("no operation {op}")),
    }
}
