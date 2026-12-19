//! rampShapes.ts's rampGeometryTs, step for step (the same float operations in the same order as the TypeScript): op 3001
//! ramp(numbers). The numbers are one flat Float64Array in the order rampNumbers writes them: the sloping length, the rise, the width,
//! the thickness, the solid flag, the bottom landing, the top landing, the kerb height, the kerb width, the left rail flag, the right
//! rail flag, the rail height, the rail size, the post spacing and the lower rail flag. The solids (the ramp, the landings, the kerbs,
//! the posts and the handrails, in the TypeScript's order, each part a list of faces) and the plan's outline, its landing lines and
//! its kerb lines are built in one call. The arrow and the text stay in TypeScript.
//!
//! Part codes: 0 ramp, 1 landing, 2 kerb, 3 post, 4 handrail. Plan ops: 0 polygon (always no fill), 1 line.

use crate::kit::{boxed, rect_ring, sloped_prism, swept, Face, P, P3};
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

const POST: f64 = 50.0;

/** The settings, read from the numbers. */
struct In {
    l: f64,
    rise: f64,
    w: f64,
    t: f64,
    solid: bool,
    lb: f64,
    lt: f64,
    kerb: f64,
    kw: f64,
    rail_left: bool,
    rail_right: bool,
    rail_h: f64,
    rail_size: f64,
    post_spacing: f64,
    low_rail: bool,
}

fn read_in(input: &Value) -> Result<In, String> {
    let a = input.at(0).nums().ok_or_else(|| to_typescript("the ramp's numbers are a list of numbers"))?.to_vec();
    let bad = || to_typescript("the ramp's numbers are not all finite, or a switch is not on or off");
    if a.len() != 15 || a.iter().any(|x| !x.is_finite()) {
        return Err(bad());
    }
    let flag = |x: f64| x == 0.0 || x == 1.0;
    if !(flag(a[4]) && flag(a[9]) && flag(a[10]) && flag(a[14])) {
        return Err(bad());
    }
    Ok(In {
        l: a[0],
        rise: a[1],
        w: a[2],
        t: a[3],
        solid: a[4] == 1.0,
        lb: a[5],
        lt: a[6],
        kerb: a[7],
        kw: a[8],
        rail_left: a[9] == 1.0,
        rail_right: a[10] == 1.0,
        rail_h: a[11],
        rail_size: a[12],
        post_spacing: a[13],
        low_rail: a[14] == 1.0,
    })
}

/** surfaceAt: the walking surface's height at `x` (the landings are level). */
fn surface_at(i: &In, x: f64) -> f64 {
    if x <= 0.0 {
        0.0
    } else if x >= i.l {
        i.rise
    } else {
        (i.rise * x) / i.l
    }
}

/** A part's faces with its role code (0 ramp, 1 landing, 2 kerb, 3 post, 4 handrail). */
struct Part {
    code: u8,
    faces: Vec<Face>,
}

/** One plan item, in the order the TypeScript pushes them. */
enum Op {
    Poly { pts: Vec<P>, closed: bool, weight: f64 },
    Line { a: P, b: P, weight: f64 },
}

/** rampGeometryTs' bar, in the module: a level bar of a rectangular section (the kit's bar), swept along the path. */
fn bar(path: &[P3], width: f64, depth: f64) -> Vec<Face> {
    swept(path, &[(-width / 2.0, -depth / 2.0), (width / 2.0, -depth / 2.0), (width / 2.0, depth / 2.0), (-width / 2.0, depth / 2.0)])
}

fn plan_flat(pts: &[P]) -> Value {
    Value::Nums(pts.iter().flat_map(|p| [p.x, p.y]).collect())
}

fn plan_value(op: &Op) -> Value {
    match op {
        Op::Poly { pts, closed, weight } => Value::from(
            Obj::new()
                .set("op", 0.0)
                .set("pts", plan_flat(pts))
                .set("closed", Value::Bool(*closed))
                .set("weight", *weight)
                .set("fill", -1.0),
        ),
        Op::Line { a, b, weight } => Value::from(Obj::new().set("op", 1.0).set("pts", plan_flat(&[*a, *b])).set("weight", *weight)),
    }
}

/** rampGeometryTs, in the module. */
fn build(i: &In) -> Value {
    let half = i.w / 2.0;
    let has_kerb = i.kerb > 0.0;
    let x0 = -i.lb;
    let x1 = i.l + i.lt;
    let surf = |x: f64| surface_at(i, x);

    // ---- solids ----
    let mut parts: Vec<Part> = Vec::new();
    let ring = rect_ring(0.0, -half, i.l, half);
    let slope = if i.solid {
        sloped_prism(&ring, &|_| 0.0, &|p| surf(p.x))
    } else {
        sloped_prism(&ring, &|p| surf(p.x) - i.t, &|p| surf(p.x))
    };
    if !slope.is_empty() {
        parts.push(Part { code: 0, faces: slope });
    }
    // landings: the bottom one sits on the ground, the top one is filled down to it when Solid
    if i.lb > 0.0 {
        parts.push(Part { code: 1, faces: boxed(-i.lb, -half, -i.t, 0.0, half, 0.0) });
    }
    if i.lt > 0.0 {
        let faces = if i.solid { boxed(i.l, -half, 0.0, i.l + i.lt, half, i.rise) } else { boxed(i.l, -half, i.rise - i.t, i.l + i.lt, half, i.rise) };
        parts.push(Part { code: 1, faces });
    }
    // kerbs: upstands along both sides of the walking surface
    if has_kerb {
        let inner = half - i.kw;
        for (a, b) in [(inner, half), (-half, -inner)] {
            let lo = js::min(a, b);
            let hi = js::max(a, b);
            let kerb_slope = sloped_prism(&rect_ring(0.0, lo, i.l, hi), &|p| surf(p.x), &|p| surf(p.x) + i.kerb);
            if !kerb_slope.is_empty() {
                parts.push(Part { code: 2, faces: kerb_slope });
            }
            if i.lb > 0.0 {
                parts.push(Part { code: 2, faces: boxed(-i.lb, lo, 0.0, 0.0, hi, i.kerb) });
            }
            if i.lt > 0.0 {
                parts.push(Part { code: 2, faces: boxed(i.l, lo, i.rise, i.l + i.lt, hi, i.rise + i.kerb) });
            }
        }
    }
    // handrails on posts, level over the landings and following the slope, at RailHeight above the surface
    let post_y = half - if has_kerb { i.kw / 2.0 } else { 50.0 };
    let base = |x: f64| surf(x) + if has_kerb { i.kerb } else { 0.0 };
    let n = js::max(1.0, ((x1 - x0) / js::max(100.0, i.post_spacing)).ceil()) as usize;
    let xs: Vec<f64> = (0..=n).map(|k| x0 + ((x1 - x0) * k as f64) / n as f64).collect();
    let rail_centre = |x: f64, h: f64| surf(x) + h - i.rail_size / 2.0;
    let mut sides: Vec<f64> = Vec::new();
    if i.rail_left {
        sides.push(1.0);
    }
    if i.rail_right {
        sides.push(-1.0);
    }
    // the rail's breaks: its ends, the two ends of the sloped part, each once (the first of equal values kept), in order
    let mut breaks: Vec<f64> = Vec::new();
    for x in [x0, 0.0, i.l, x1] {
        if !breaks.iter().any(|b| *b == x) {
            breaks.push(x);
        }
    }
    breaks.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let rail_path = |side: f64, h: f64| -> Vec<P3> { breaks.iter().map(|x| [*x, side * post_y, rail_centre(*x, h)]).collect() };
    let mut post_faces: Vec<Face> = Vec::new();
    let mut rail_faces: Vec<Face> = Vec::new();
    for side in &sides {
        rail_faces.extend(bar(&rail_path(*side, i.rail_h), i.rail_size, i.rail_size));
        if i.low_rail && i.rail_h > 600.0 + i.rail_size {
            rail_faces.extend(bar(&rail_path(*side, 600.0), i.rail_size, i.rail_size));
        }
        for x in &xs {
            let b = base(*x);
            let top = rail_centre(*x, i.rail_h) + i.rail_size / 2.0;
            if top > b {
                post_faces.extend(boxed(*x - POST / 2.0, side * post_y - POST / 2.0, b, *x + POST / 2.0, side * post_y + POST / 2.0, top));
            }
        }
    }
    if !post_faces.is_empty() {
        parts.push(Part { code: 3, faces: post_faces });
    }
    if !rail_faces.is_empty() {
        parts.push(Part { code: 4, faces: rail_faces });
    }

    // ---- plan ----
    let mut plan: Vec<Op> = Vec::new();
    plan.push(Op::Poly {
        pts: vec![P { x: x0, y: -half }, P { x: x1, y: -half }, P { x: x1, y: half }, P { x: x0, y: half }],
        closed: true,
        weight: 0.18,
    });
    if i.lb > 0.0 {
        plan.push(Op::Line { a: P { x: 0.0, y: -half }, b: P { x: 0.0, y: half }, weight: 0.13 });
    }
    if i.lt > 0.0 {
        plan.push(Op::Line { a: P { x: i.l, y: -half }, b: P { x: i.l, y: half }, weight: 0.13 });
    }
    if has_kerb {
        let inner = half - i.kw;
        plan.push(Op::Line { a: P { x: x0, y: inner }, b: P { x: x1, y: inner }, weight: 0.13 });
        plan.push(Op::Line { a: P { x: x0, y: -inner }, b: P { x: x1, y: -inner }, weight: 0.13 });
    }

    let counts: Vec<f64> = parts.iter().map(|p| p.faces.len() as f64).collect();
    let codes: Vec<f64> = parts.iter().map(|p| p.code as f64).collect();
    let mut face_lens: Vec<f64> = Vec::new();
    let mut coords: Vec<f64> = Vec::new();
    for p in &parts {
        for f in &p.faces {
            face_lens.push(f.len() as f64);
            coords.extend_from_slice(f);
        }
    }
    let plan_v: Vec<Value> = plan.iter().map(plan_value).collect();
    Value::from(
        Obj::new()
            .set("partCodes", Value::Nums(codes))
            .set("partCounts", Value::Nums(counts))
            .set("faceLens", Value::Nums(face_lens))
            .set("coords", Value::F64s(coords))
            .set("plan", Value::Arr(plan_v)),
    )
}

/** The module's operations: op 1 is ramp(numbers). */
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // ramp(numbers)
        1 => Ok(build(&read_in(input)?)),
        _ => Err(format!("no operation {own}")),
    }
}

