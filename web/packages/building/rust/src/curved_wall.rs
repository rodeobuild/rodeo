//! curvedWallShapes.ts's curvedWallGeometryTs, step for step (the same float operations in the same order as the TypeScript):
//! op 2801 curvedWall(numbers). The numbers are one flat Float64Array in the order curvedWallNumbers writes them: the arc's centre
//! x and y, its radius, start angle and sweep, the centre line's length, the wall's thickness, height, foot (bottom), the side
//! (+1 or -1), the scale, then the layer count and each layer's thickness, top offset and bottom offset; then the opening count
//! and each opening's at, width, height and sill; then the interval count and each interval's sa, sb and cut (the index of its
//! opening, or -1). The whole wall is built in one call: each layer's faces (its pieces between the openings), the plan (the
//! layers' bands in their paler fills, the openings' sides and glass, in the TypeScript's order) and the mark's anchor (the
//! mark's text stays in the TypeScript).
//!
//! The solids are kit.ts's prism (crate::kit). Plan fill codes: -1 no fill, else the layer's index (TypeScript supplies its colour).

use crate::kit::{prism, Face, P};
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

/** One layer: its thickness and its top and bottom offsets. */
#[derive(Clone, Copy)]
struct Layer {
    thickness: f64,
    top: f64,
    bottom: f64,
}

/** One opening: its middle along the centre line, its width and height, its sill. */
#[derive(Clone, Copy)]
struct Opening {
    at: f64,
    width: f64,
    height: f64,
    sill: f64,
}

/** One interval: its marks along the centre line, and the index of its opening (None for a plain piece). */
#[derive(Clone, Copy)]
struct Interval {
    sa: f64,
    sb: f64,
    cut: Option<usize>,
}

/** One plan item, in the order the TypeScript pushes them. */
enum Op {
    Poly { pts: Vec<P>, closed: bool, weight: f64, fill: i64 },
    Line { a: P, b: P, weight: f64 },
}

/** The settings, read from the numbers. */
struct In {
    c: P,
    r: f64,
    a0: f64,
    sweep: f64,
    len: f64,
    thickness: f64,
    height: f64,
    bottom: f64,
    side: f64,
    scale: f64,
    layers: Vec<Layer>,
    openings: Vec<Opening>,
    intervals: Vec<Interval>,
}

fn read_in(input: &Value) -> Result<In, String> {
    let a = input.at(0).nums().ok_or_else(|| to_typescript("the curved wall's numbers are a list of numbers"))?.to_vec();
    let bad = || to_typescript("the curved wall's numbers are not all finite, or do not match their counts");
    if a.len() < 13 || a.iter().any(|x| !x.is_finite()) {
        return Err(bad());
    }
    let nl = a[11];
    if nl.fract() != 0.0 || nl < 0.0 || 12.0 + 3.0 * nl + 1.0 > a.len() as f64 {
        return Err(bad());
    }
    let nl = nl as usize;
    let layers: Vec<Layer> = (0..nl).map(|k| Layer { thickness: a[12 + 3 * k], top: a[13 + 3 * k], bottom: a[14 + 3 * k] }).collect();
    let at_o = 12 + 3 * nl;
    let no = a[at_o];
    if no.fract() != 0.0 || no < 0.0 || (at_o as f64) + 1.0 + 4.0 * no + 1.0 > a.len() as f64 {
        return Err(bad());
    }
    let no = no as usize;
    let openings: Vec<Opening> = (0..no)
        .map(|k| {
            let q = at_o + 1 + 4 * k;
            Opening { at: a[q], width: a[q + 1], height: a[q + 2], sill: a[q + 3] }
        })
        .collect();
    let at_i = at_o + 1 + 4 * no;
    let ni = a[at_i];
    if ni.fract() != 0.0 || ni < 0.0 || at_i as f64 + 1.0 + 3.0 * ni != a.len() as f64 {
        return Err(bad());
    }
    let ni = ni as usize;
    let mut intervals = Vec::with_capacity(ni);
    for k in 0..ni {
        let q = at_i + 1 + 3 * k;
        let cut = a[q + 2];
        if cut.fract() != 0.0 || cut < -1.0 || cut >= no as f64 {
            return Err(bad());
        }
        intervals.push(Interval { sa: a[q], sb: a[q + 1], cut: if cut < 0.0 { None } else { Some(cut as usize) } });
    }
    Ok(In {
        c: P { x: a[0], y: a[1] },
        r: a[2],
        a0: a[3],
        sweep: a[4],
        len: a[5],
        thickness: a[6],
        height: a[7],
        bottom: a[8],
        side: a[9],
        scale: a[10],
        layers,
        openings,
        intervals,
    })
}

/** curvedWallShapes' radiusAt: the radius `u` mm across the wall from the first layer's face. */
fn radius_at(w: &In, u: f64) -> f64 {
    w.r + w.side * (w.thickness / 2.0 - u)
}

/** curvedWallShapes' pointAt: the point at radius `r` on the arc `s` mm along the centre line from the start. */
fn point_at(w: &In, r: f64, s: f64) -> P {
    let a = w.a0 + (w.sweep * s) / w.len;
    P { x: w.c.x + r * js::cos(a), y: w.c.y + r * js::sin(a) }
}

/** curvedWallShapes' bandOf: a layer's band between its two radii, from the outside (ro) to the inside (ri). */
fn band_of(w: &In, li: usize) -> (f64, f64) {
    let mut u = 0.0;
    for layer in &w.layers[..li] {
        u += layer.thickness;
    }
    let a = radius_at(w, u);
    let b = radius_at(w, u + w.layers[li].thickness);
    (js::max(a, b), js::min(a, b))
}

fn plan_flat(pts: &[P]) -> Value {
    Value::Nums(pts.iter().flat_map(|p| [p.x, p.y]).collect())
}

fn plan_value(op: &Op) -> Value {
    match op {
        Op::Poly { pts, closed, weight, fill } => Value::from(
            Obj::new()
                .set("op", 0.0)
                .set("pts", plan_flat(pts))
                .set("closed", Value::Bool(*closed))
                .set("weight", *weight)
                .set("fill", *fill as f64),
        ),
        Op::Line { a, b, weight } => Value::from(Obj::new().set("op", 1.0).set("pts", plan_flat(&[*a, *b])).set("weight", *weight)),
    }
}

/** curvedWallGeometryTs, in the module. */
fn build(w: &In) -> Value {
    let mut solids: Vec<Vec<Face>> = Vec::with_capacity(w.layers.len());
    for (li, layer) in w.layers.iter().enumerate() {
        let zb = w.bottom + layer.bottom;
        let zt = w.bottom + w.height - layer.top;
        let (ro, ri) = band_of(w, li);
        let mut faces: Vec<Face> = Vec::new();
        for iv in &w.intervals {
            let ring = [point_at(w, ro, iv.sa), point_at(w, ro, iv.sb), point_at(w, ri, iv.sb), point_at(w, ri, iv.sa)];
            let Some(ci) = iv.cut else {
                faces.extend(prism(&ring, zb, zt));
                continue;
            };
            // the layer is left out from the sill to the head of the opening: what is below and above it stays
            let cut = w.openings[ci];
            let sill = w.bottom + cut.sill;
            let head = sill + cut.height;
            let low_top = js::min(zt, sill);
            if low_top > zb {
                faces.extend(prism(&ring, zb, low_top));
            }
            let high_bottom = js::max(zb, head);
            if zt > high_bottom {
                faces.extend(prism(&ring, high_bottom, zt));
            }
        }
        solids.push(faces);
    }

    let mut plan: Vec<Op> = Vec::new();
    for (li, _) in w.layers.iter().enumerate() {
        let (ro, ri) = band_of(w, li);
        let mut runs: Vec<Vec<f64>> = Vec::new();
        let mut run: Option<Vec<f64>> = None;
        for iv in &w.intervals {
            if let Some(ci) = iv.cut {
                if w.openings[ci].sill == 0.0 {
                    if let Some(r) = run.take() {
                        runs.push(r);
                    }
                    continue;
                }
            }
            match run.as_mut() {
                None => run = Some(vec![iv.sa, iv.sb]),
                Some(r) => r.push(iv.sb),
            }
        }
        if let Some(r) = run.take() {
            runs.push(r);
        }
        for marks in runs {
            let mut pts: Vec<P> = marks.iter().map(|s| point_at(w, ro, *s)).collect();
            pts.extend(marks.iter().rev().map(|s| point_at(w, ri, *s)));
            plan.push(Op::Poly { pts, closed: true, weight: 0.25, fill: li as i64 });
        }
    }
    let wall_outer = js::max(radius_at(w, 0.0), radius_at(w, w.thickness));
    let wall_inner = js::min(radius_at(w, 0.0), radius_at(w, w.thickness));
    for o in &w.openings {
        if o.sill == 0.0 {
            continue;
        }
        let (s1, s2) = (o.at - o.width / 2.0, o.at + o.width / 2.0);
        plan.push(Op::Line { a: point_at(w, wall_inner, s1), b: point_at(w, wall_outer, s1), weight: 0.13 });
        plan.push(Op::Line { a: point_at(w, wall_inner, s2), b: point_at(w, wall_outer, s2), weight: 0.13 });
        // the glass: the distinct marks inside the opening, in order along the centre line
        let mut seen: Vec<f64> = Vec::new();
        for iv in &w.intervals {
            for s in [iv.sa, iv.sb] {
                if !seen.iter().any(|x| *x == s) {
                    seen.push(s);
                }
            }
        }
        let mut glass: Vec<f64> = seen.into_iter().filter(|s| *s >= s1 - 1e-6 && *s <= s2 + 1e-6).collect();
        glass.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
        let pts: Vec<P> = glass.iter().map(|s| point_at(w, w.r, *s)).collect();
        plan.push(Op::Poly { pts, closed: false, weight: 0.13, fill: -1 });
    }
    let mark_at = point_at(w, wall_outer + 5.0 * w.scale, w.len / 2.0);

    let counts: Vec<f64> = solids.iter().map(|f| f.len() as f64).collect();
    let mut face_lens: Vec<f64> = Vec::new();
    let mut coords: Vec<f64> = Vec::new();
    for faces in &solids {
        for f in faces {
            face_lens.push(f.len() as f64);
            coords.extend_from_slice(f);
        }
    }
    let plan_v: Vec<Value> = plan.iter().map(plan_value).collect();
    Value::from(
        Obj::new()
            .set("counts", Value::Nums(counts))
            .set("faceLens", Value::Nums(face_lens))
            .set("coords", Value::F64s(coords))
            .set("plan", Value::Arr(plan_v))
            .set("markAt", Value::Nums(vec![mark_at.x, mark_at.y])),
    )
}

/** The module's operations: op 1 is curvedWall(numbers). */
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // curvedWall(numbers)
        1 => Ok(build(&read_in(input)?)),
        _ => Err(format!("no operation {own}")),
    }
}
