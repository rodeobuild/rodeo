//! radiusVertices (radiusPolyline.ts) in Rust, op 1464: a polyline's fillet (arc) vertices made radius vertices, step for
//! step as the TypeScript does it (its fillets come from geometry.rs's fillet_arcs, the same maths as filletArcs).
//!
//!   1464 radiusVertices(vertices, closed) -> {kind, points, closed, vertices, radii} | null
//!
//! Each vertex is {p, kind, radius?}. A vertex whose kind is not a string is handed to the TypeScript (what JavaScript does
//! with an undefined kind is not reproduced here). Math.sign, Math.max and Math.min keep their NaN and -0 results (js::).

use crate::geometry::{fillet_arcs, vertex_code, FilletArc};
use crate::types::{field, num, Pt};
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

type R<T> = Result<T, String>;

const TAU: f64 = 2.0 * std::f64::consts::PI;

/// One vertex of the radius polyline: its point, kind name, radius and, for an arc vertex, the arc it is on.
#[derive(Clone)]
struct Item {
    p: Pt,
    kind: String,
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
fn radius_vertices(vertices: &[(Pt, String, f64)], closed: bool) -> Option<(Vec<Pt>, Vec<String>, Vec<f64>)> {
    let codes: Vec<(Pt, i32, f64)> = vertices.iter().map(|(p, k, r)| (*p, vertex_code(&Value::Str(k.clone())), *r)).collect();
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
                let arc_kind = kind == "arc";
                let it = Item {
                    p: *p,
                    kind: if arc_kind { "corner".to_string() } else { kind.clone() },
                    radius: if arc_kind { 0.0 } else { *radius },
                    arc: None,
                };
                push(&mut items, it, tol);
            }
            Some(f) => {
                let mid = js::atan2(f.from.y - f.centre.y, f.from.x - f.centre.x) + f.sweep / 2.0;
                push(&mut items, Item { p: f.from, kind: "corner".to_string(), radius: 0.0, arc: None }, tol);
                let through = Pt { x: f.centre.x + f.r * js::cos(mid), y: f.centre.y + f.r * js::sin(mid) };
                push(&mut items, Item { p: through, kind: "through".to_string(), radius: f.r, arc: Some(*f) }, tol);
                push(&mut items, Item { p: f.to, kind: "corner".to_string(), radius: 0.0, arc: None }, tol);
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
                let merged = Item { p: items[k].p, kind: "through".to_string(), radius: a.r, arc: Some(arc) };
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
fn vertex_of(v: &Value) -> R<(Pt, String, f64)> {
    let kind = match field(v, "kind") {
        Value::Str(s) => s.clone(),
        _ => return Err(to_typescript("a vertex kind that is not a string")),
    };
    let radius = match field(v, "radius") {
        Value::Undefined | Value::Null => 0.0,
        r => num(r),
    };
    Ok((Pt::from_value(field(v, "p")), kind, radius))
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
            let vertices: Vec<(Pt, String, f64)> = vs.iter().map(vertex_of).collect::<R<Vec<_>>>()?;
            Ok(match radius_vertices(&vertices, closed) {
                Some((points, kinds, radii)) => Obj::new()
                    .set("kind", "polyline")
                    .set("points", Value::Arr(points.into_iter().map(|p| p.to_value()).collect()))
                    .set("closed", closed)
                    .set("vertices", Value::Arr(kinds.into_iter().map(Value::Str).collect()))
                    .set("radii", Value::Nums(radii))
                    .into(),
                None => Value::Null,
            })
        }
        _ => Err(format!("no operation {op}")),
    }
}
