//! kitchenShapes.ts's kitchenGeometryTs, step for step (the same float operations in the same order as the TypeScript): op
//! 2501 kitchen(numbers). The numbers are one flat Float64Array in the order kitchenNumbers writes them: the run's sizes, the
//! choices as indexes into KITCHEN_LAYOUTS, KITCHEN_HANDLES, KITCHEN_DOORS, KITCHEN_SINKS and KITCHEN_HOBS, the worktop flag and
//! the worktop's numbers. The whole run is built in one call: its parts (in the TypeScript's order, one per role), its plan
//! (the mark's text stays in the TypeScript), its unit count, its worktop area and the y of its mark. A non-finite number, a
//! choice that is not one of the lists, or a run that would have no units is handed to the TypeScript.
//!
//! The solids (box, prism, cylinder, roundBar) are kit.ts's, copied in kit.rs. Materials: 0 the carcass, 1 the front, 2 the
//! worktop, 3 the handle, 4 Stainless Steel, 5 Aluminium Black, 6 Steel.

use crate::kit::{boxed, cylinder, prism, rect_ring, round_bar, Face, P, P3};
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

const FRONT: f64 = 18.0;
const INSET: f64 = 1.5;
const SHADOW: f64 = 20.0;
const STANDOFF: f64 = 30.0;
const HANDLE: f64 = 160.0;
const HANDLE_R: f64 = 6.0;
const POST_R: f64 = 5.0;
const KNOB_R: f64 = 15.0;
const KNOB_LEN: f64 = 22.0;
const UPSTAND_T: f64 = 20.0;
const PLINTH_SET_BACK: f64 = 50.0;
const TALL_HEIGHT: f64 = 2100.0;
const TAP_H: f64 = 300.0;
const HOB_W: f64 = 580.0;
const HOB_D: f64 = 510.0;
const HOB_PLATE: f64 = 5.0;
const HOB_RING_R: f64 = 70.0;
const HOB_CENTRE_R: f64 = 55.0;

const MAT_CARCASS: u8 = 0;
const MAT_FRONT: u8 = 1;
const MAT_WORKTOP: u8 = 2;
const MAT_HANDLE: u8 = 3;
const MAT_STAINLESS: u8 = 4;
const MAT_ALUMINIUM: u8 = 5;
const MAT_STEEL: u8 = 6;

const R_CARCASS: u8 = 0;
const R_PLINTH: u8 = 1;
const R_DOOR: u8 = 2;
const R_DRAWER_FRONT: u8 = 3;
const R_WORKTOP: u8 = 4;
const R_UPSTAND: u8 = 5;
const R_SINK: u8 = 6;
const R_SINK_BOWL: u8 = 7;
const R_TAP: u8 = 8;
const R_HOB: u8 = 9;
const R_HOB_RING: u8 = 10;
const R_HANDLE: u8 = 11;

/** A plan op: a polygon (fill 0 for the worktop's colour, -1 for none), a line, a dashed run or a circle. */
enum Op {
    Poly { pts: Vec<P>, closed: bool, weight: f64, fill: i32, opacity: f64 },
    Line { a: P, b: P, weight: f64 },
    Dashes { pts: Vec<P>, hidden: Vec<f64>, weight: f64 },
    Arc { center: P, radius: f64, weight: f64 },
}

/** kit.ts's Drawing for a run: the parts by role (each role one part), and the plan. */
struct Run {
    carcass: Vec<Face>,
    plinth: Vec<Face>,
    doors: Vec<Face>,
    drawers: Vec<Face>,
    worktop: Vec<Face>,
    upstand: Vec<Face>,
    sink_rim: Vec<Face>,
    sink_bowls: Vec<Face>,
    tap: Vec<Face>,
    hob: Vec<Face>,
    rings: Vec<Face>,
    handles: Vec<Face>,
    plan: Vec<Op>,
}

#[derive(Clone, Copy)]
struct Sink {
    w: f64,
    d: f64,
    bowls: &'static [[f64; 4]],
}

const SINKS: [Option<Sink>; 4] = [
    None,
    Some(Sink { w: 500.0, d: 400.0, bowls: &[[-230.0, -180.0, 230.0, 180.0]] }),
    Some(Sink { w: 760.0, d: 440.0, bowls: &[[-360.0, -200.0, 110.0, 200.0], [130.0, -200.0, 360.0, 200.0]] }),
    Some(Sink { w: 800.0, d: 440.0, bowls: &[[-370.0, -200.0, -10.0, 200.0], [10.0, -200.0, 370.0, 200.0]] }),
];

/** The run's settings (read from the numbers). */
struct In {
    l: f64,
    d: f64,
    p: f64,
    h: f64,
    layout: u8,
    handles: u8,
    doors: u8,
    worktop: bool,
    wt: f64,
    ov: f64,
    upstand: f64,
    sink: u8,
    sink_at: f64,
    hob: u8,
    hob_at: f64,
    wh: f64,
    wd: f64,
    wb: f64,
    uw: f64,
    scale: f64,
}

fn read_in(input: &Value) -> Result<In, String> {
    let a = input.at(0).nums().ok_or_else(|| to_typescript("the kitchen's numbers are a list of numbers"))?.to_vec();
    if a.len() != 20 || a.iter().any(|x| !x.is_finite()) {
        return Err(to_typescript("the kitchen's numbers are not all finite"));
    }
    // a unit must have a width (the TypeScript refuses such a run with the same message)
    if !(a[18] > 0.0) {
        return Err(to_typescript("A unit is at least 1 mm wide."));
    }
    // a run past 10000 units is refused (the TypeScript says it: KITCHEN_UNITS_REFUSAL)
    if !(js::max(1.0, ((a[0] / a[18]) - 1e-9).ceil()) <= 10000.0) {
        return Err(to_typescript("A run has at most 10000 units."));
    }
    let code = |x: f64, max: f64| -> Result<u8, String> {
        if x.fract() != 0.0 || x < 0.0 || x > max {
            return Err(to_typescript("a kitchen's choice is not one it builds"));
        }
        Ok(x as u8)
    };
    Ok(In {
        l: a[0],
        d: a[1],
        p: a[2],
        h: a[3],
        layout: code(a[4], 3.0)?,
        handles: code(a[5], 2.0)?,
        doors: code(a[6], 2.0)?,
        worktop: a[7] != 0.0,
        wt: a[8],
        ov: a[9],
        upstand: a[10],
        sink: code(a[11], 3.0)?,
        sink_at: a[12],
        hob: code(a[13], 2.0)?,
        hob_at: a[14],
        wh: a[15],
        wd: a[16],
        wb: a[17],
        uw: a[18],
        scale: a[19],
    })
}

fn lerp(a: P, b: P, t: f64) -> P {
    P { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
}

fn dist(a: P, b: P) -> f64 {
    js::hypot(&[b.x - a.x, b.y - a.y])
}

/** kit.ts's planDashes arithmetic: the dashed points and the indexes of the gaps' hidden edges. */
fn dashes(points: &[P], on: f64, off: f64) -> (Vec<P>, Vec<f64>) {
    let mut out: Vec<P> = Vec::new();
    let mut hidden: Vec<f64> = Vec::new();
    let step = js::max(1e-6, on + off);
    for i in 0..points.len().saturating_sub(1) {
        let (a, b) = (points[i], points[i + 1]);
        let len = dist(a, b);
        let mut d = 0.0;
        while d < len {
            if !out.is_empty() {
                hidden.push((out.len() - 1) as f64);
            }
            out.push(lerp(a, b, d / len));
            out.push(lerp(a, b, js::min(len, d + on) / len));
            d += step;
        }
    }
    (out, hidden)
}

/** kit.ts's sinkFrame: the outline's frame with the bowls left open, as boxes from z0 to z1. */
fn sink_frame(outer: &[P], bowls: &[[f64; 4]], z0: f64, z1: f64) -> Vec<Face> {
    let (ox0, oy0) = (outer[0].x, outer[0].y);
    let (ox1, oy1) = (outer[2].x, outer[2].y);
    let (by0, by1) = (bowls[0][1], bowls[0][3]);
    let mut out: Vec<Face> = Vec::new();
    out.extend(boxed(ox0, oy0, z0, ox1, by0, z1));
    out.extend(boxed(ox0, by1, z0, ox1, oy1, z1));
    let mut x = ox0;
    // the bowls sorted by their left edge (a stable sort, as Array.prototype.sort is)
    let mut sorted: Vec<[f64; 4]> = bowls.to_vec();
    sorted.sort_by(|p, q| (p[0] - q[0]).partial_cmp(&0.0).unwrap_or(std::cmp::Ordering::Equal));
    for b in &sorted {
        out.extend(boxed(x, by0, z0, b[0], by1, z1));
        x = b[2];
    }
    out.extend(boxed(x, by0, z0, ox1, by1, z1));
    out
}

/** kit.ts's hardware: a bar, a knob or nothing, standing off a front whose outer face is at `yf`, centred at (x, z). */
fn hardware(out: &mut Vec<Face>, style: u8, upright: bool, x: f64, z: f64, yf: f64) {
    if style == 1 {
        out.extend(round_bar(&[[x, yf, z], [x, yf - KNOB_LEN, z]], KNOB_R, 16));
        return;
    }
    if style != 0 {
        return;
    }
    let h = HANDLE / 2.0;
    let ybar = yf - STANDOFF;
    let ends: Vec<P3> = if upright {
        vec![[x, ybar, z - h], [x, ybar, z + h]]
    } else {
        vec![[x - h, ybar, z], [x + h, ybar, z]]
    };
    out.extend(round_bar(&ends, HANDLE_R, 12));
    for e in &ends {
        out.extend(round_bar(&[[e[0], yf, e[2]], *e], POST_R, 8));
    }
}

fn front(out: &mut Vec<Face>, xa: f64, xb: f64, za: f64, zb: f64, yo: f64) {
    out.extend(boxed(xa, yo, za, xb, yo + FRONT, zb));
}

/** kit.ts's kitchen builder: a whole run. */
fn kitchen(i: &In) -> Result<Value, String> {
    let l = i.l;
    let d = i.d;
    let island = i.layout == 3;
    let tall = i.layout == 2;
    let wall = i.layout == 1;
    let has_base = !tall;
    let worktop_on = has_base && i.worktop;
    let upstand_on = worktop_on && !island && i.upstand > 0.0;
    let sink = if worktop_on { SINKS[i.sink as usize] } else { None };
    let hob_on = worktop_on && (i.hob == 1 || i.hob == 2);
    let handleless = i.handles == 2;
    let p = js::max(0.0, i.p);
    let h = i.h;
    let yf = if island { -d / 2.0 } else { -d };
    let yb = if island { d / 2.0 } else { 0.0 };
    let n = js::max(1.0, ((l / i.uw) - 1e-9).ceil());
    let uw = l / n;
    let wb = i.wb;
    let wh = i.wh;
    let ywf = -i.wd;
    let style = i.handles;

    let mut r = Run {
        carcass: Vec::new(),
        plinth: Vec::new(),
        doors: Vec::new(),
        drawers: Vec::new(),
        worktop: Vec::new(),
        upstand: Vec::new(),
        sink_rim: Vec::new(),
        sink_bowls: Vec::new(),
        tap: Vec::new(),
        hob: Vec::new(),
        rings: Vec::new(),
        handles: Vec::new(),
        plan: Vec::new(),
    };

    // doorsAcross: one door, or two side by side (when pair), each with its bar or knob near its opening edge
    let doors_across = |r: &mut Run, x0: f64, x1: f64, z0: f64, z1: f64, yo: f64, pair: bool| {
        let zh = z1 - 120.0;
        if pair {
            let xm = (x0 + x1) / 2.0;
            front(&mut r.doors, x0 + INSET, xm - INSET, z0, z1, yo);
            front(&mut r.doors, xm + INSET, x1 - INSET, z0, z1, yo);
            hardware(&mut r.handles, style, true, xm - INSET - 40.0, zh, yo);
            hardware(&mut r.handles, style, true, xm + INSET + 40.0, zh, yo);
        } else {
            front(&mut r.doors, x0 + INSET, x1 - INSET, z0, z1, yo);
            hardware(&mut r.handles, style, true, x1 - INSET - 40.0, zh, yo);
        }
    };

    // the plinth: recessed 50 mm behind the fronts, under the base carcasses
    if p > 0.0 {
        r.plinth.extend(boxed(0.0, yf + PLINTH_SET_BACK, 0.0, l, yb - PLINTH_SET_BACK, p));
    }

    if has_base {
        let z0 = p + INSET;
        let z1 = h - if handleless { SHADOW } else { INSET };
        for k in 0..(n as usize) {
            let x0 = k as f64 * uw;
            let x1 = (k as f64 + 1.0) * uw;
            let xm = (x0 + x1) / 2.0;
            r.carcass.extend(boxed(x0, yf + FRONT, p, x1, yb, h));
            let is_drawer_unit = i.doors == 1 || (i.doors == 2 && k % 3 == 2);
            if is_drawer_unit {
                // three drawers, equal, 3 mm apart
                let hd = (z1 - z0 - 6.0) / 3.0;
                for j in 0..3 {
                    let za = z0 + j as f64 * (hd + 3.0);
                    let zb = za + hd;
                    front(&mut r.drawers, x0 + INSET, x1 - INSET, za, zb, yf);
                    hardware(&mut r.handles, style, false, xm, zb - 45.0, yf);
                }
            } else {
                doors_across(&mut r, x0, x1, z0, z1, yf, uw > 450.0);
            }
        }
    }

    if wall {
        for k in 0..(n as usize) {
            let x0 = k as f64 * uw;
            let x1 = (k as f64 + 1.0) * uw;
            r.carcass.extend(boxed(x0, ywf + FRONT, wb, x1, 0.0, wb + wh));
            let z1 = wb + wh - if handleless { SHADOW } else { INSET };
            doors_across(&mut r, x0, x1, wb + INSET, z1, ywf, uw > 450.0);
        }
    }

    if tall {
        let zm = (p + TALL_HEIGHT) / 2.0;
        for k in 0..(n as usize) {
            let x0 = k as f64 * uw;
            let x1 = (k as f64 + 1.0) * uw;
            r.carcass.extend(boxed(x0, yf + FRONT, p, x1, yb, TALL_HEIGHT));
            // two doors, one above the other
            doors_across(&mut r, x0, x1, p + INSET, zm - INSET, yf, false);
            doors_across(&mut r, x0, x1, zm + INSET, TALL_HEIGHT - if handleless { SHADOW } else { INSET }, yf, false);
        }
    }

    // the worktop, its upstand, and the sink and hob set in it
    let (wx0, wy0, wx1, wy1) = (-i.ov, (if island { -d / 2.0 } else { -d }) - i.ov, l + i.ov, (if island { d / 2.0 } else { 0.0 }) + if island { i.ov } else { 0.0 });
    let top = h + i.wt;
    let outline = if worktop_on { rect_ring(wx0, wy0, wx1, wy1) } else { rect_ring(0.0, yf, l, yb) };
    let y_mid = (outline[0].y + outline[2].y) / 2.0;

    if worktop_on {
        r.worktop.extend(prism(&rect_ring(wx0, wy0, wx1, wy1), h, top));
        if upstand_on {
            r.upstand.extend(boxed(wx0, -UPSTAND_T, top, wx1, 0.0, top + i.upstand));
        }
    }

    if let Some(s) = sink {
        let sx = i.sink_at;
        let sy = (wy0 + wy1) / 2.0;
        let outer = rect_ring(sx - s.w / 2.0, sy - s.d / 2.0, sx + s.w / 2.0, sy + s.d / 2.0);
        let bowls: Vec<[f64; 4]> = s.bowls.iter().map(|b| [sx + b[0], sy + b[1], sx + b[2], sy + b[3]]).collect();
        r.sink_rim.extend(sink_frame(&outer, &bowls, top, top + 2.0));
        for b in &bowls {
            r.sink_bowls.extend(boxed(b[0] + 1.0, b[1] + 1.0, top, b[2] - 1.0, b[3] - 1.0, top + 1.0));
        }
        let tap_y = sy + s.d / 2.0 + 40.0;
        r.tap.extend(round_bar(&[[sx, tap_y, top], [sx, tap_y, top + TAP_H]], 12.0, 12));
        r.tap.extend(round_bar(&[[sx, tap_y, top + TAP_H], [sx, tap_y - 110.0, top + TAP_H]], 9.0, 12));
        r.plan.push(Op::Poly { pts: outer.clone(), closed: true, weight: 0.18, fill: -1, opacity: 0.0 });
        for b in &bowls {
            r.plan.push(Op::Poly { pts: rect_ring(b[0], b[1], b[2], b[3]), closed: true, weight: 0.13, fill: -1, opacity: 0.0 });
        }
        r.plan.push(Op::Arc { center: P { x: sx, y: tap_y }, radius: 12.0, weight: 0.18 });
    }

    if hob_on {
        let hx = i.hob_at;
        let hy = (wy0 + wy1) / 2.0;
        r.hob.extend(prism(&rect_ring(hx - HOB_W / 2.0, hy - HOB_D / 2.0, hx + HOB_W / 2.0, hy + HOB_D / 2.0), top, top + HOB_PLATE));
        let mut centres: Vec<(f64, f64, f64)> = vec![(-140.0, -95.0, HOB_RING_R), (140.0, -95.0, HOB_RING_R), (-140.0, 95.0, HOB_RING_R), (140.0, 95.0, HOB_RING_R)];
        if i.hob == 2 {
            centres.push((0.0, 0.0, HOB_CENTRE_R));
        }
        for (cx, cy, cr) in centres {
            let centre = P { x: hx + cx, y: hy + cy };
            r.rings.extend(cylinder(centre, cr, top + HOB_PLATE, top + HOB_PLATE + 1.0, 24.0));
            r.plan.push(Op::Arc { center: centre, radius: cr, weight: 0.13 });
        }
        r.plan.push(Op::Poly {
            pts: rect_ring(hx - HOB_W / 2.0, hy - HOB_D / 2.0, hx + HOB_W / 2.0, hy + HOB_D / 2.0),
            closed: true,
            weight: 0.18,
            fill: -1,
            opacity: 0.0,
        });
    }

    // the plan: the outline, unit divisions, and the wall units above the cut as dashes
    if worktop_on {
        r.plan.push(Op::Poly { pts: outline.clone(), closed: true, weight: 0.25, fill: 0, opacity: 0.12 });
    } else {
        r.plan.push(Op::Poly { pts: outline.clone(), closed: true, weight: 0.25, fill: -1, opacity: 0.0 });
    }
    for k in 1..(n as usize) {
        let x = k as f64 * uw;
        r.plan.push(Op::Line { a: P { x, y: outline[0].y }, b: P { x, y: outline[2].y }, weight: 0.13 });
        if wall {
            let (pts, hidden) = dashes(&[P { x, y: ywf }, P { x, y: 0.0 }], 3.0 * i.scale, 1.5 * i.scale);
            r.plan.push(Op::Dashes { pts, hidden, weight: 0.13 });
        }
    }
    if wall {
        let (pts, hidden) = dashes(&[P { x: 0.0, y: ywf }, P { x: l, y: ywf }], 3.0 * i.scale, 1.5 * i.scale);
        r.plan.push(Op::Dashes { pts, hidden, weight: 0.18 });
    }
    if upstand_on {
        r.plan.push(Op::Line { a: P { x: wx0, y: -UPSTAND_T }, b: P { x: wx1, y: -UPSTAND_T }, weight: 0.13 });
    }

    // the parts, one per role, in the order the TypeScript adds them (an empty role is left out)
    let roles: [(u8, u8, &Vec<Face>); 12] = [
        (R_CARCASS, MAT_CARCASS, &r.carcass),
        (R_PLINTH, MAT_CARCASS, &r.plinth),
        (R_DOOR, MAT_FRONT, &r.doors),
        (R_DRAWER_FRONT, MAT_FRONT, &r.drawers),
        (R_WORKTOP, MAT_WORKTOP, &r.worktop),
        (R_UPSTAND, MAT_WORKTOP, &r.upstand),
        (R_SINK, MAT_STAINLESS, &r.sink_rim),
        (R_SINK_BOWL, MAT_ALUMINIUM, &r.sink_bowls),
        (R_TAP, MAT_HANDLE, &r.tap),
        (R_HOB, MAT_ALUMINIUM, &r.hob),
        (R_HOB_RING, MAT_STEEL, &r.rings),
        (R_HANDLE, MAT_HANDLE, &r.handles),
    ];
    let mut parts_nums: Vec<f64> = Vec::new();
    let mut face_lens: Vec<f64> = Vec::new();
    let mut coords: Vec<f64> = Vec::new();
    for (role, mat, faces) in roles {
        if faces.is_empty() {
            continue;
        }
        parts_nums.extend([role as f64, mat as f64, faces.len() as f64]);
        for f in faces {
            face_lens.push(f.len() as f64);
            coords.extend_from_slice(f);
        }
    }

    let area = if worktop_on { (wx1 - wx0) * (wy1 - wy0) } else { 0.0 };
    let plan_v: Vec<Value> = r.plan.iter().map(plan_value).collect();
    Ok(Value::from(
        Obj::new()
            .set("parts", Value::Nums(parts_nums))
            .set("faceLens", Value::Nums(face_lens))
            .set("coords", Value::F64s(coords))
            .set("plan", Value::Arr(plan_v))
            .set("units", n)
            .set("worktopArea", area)
            .set("markY", y_mid),
    ))
}

fn plan_value(op: &Op) -> Value {
    let flat = |pts: &[P]| -> Value { Value::Nums(pts.iter().flat_map(|p| [p.x, p.y]).collect()) };
    match op {
        Op::Poly { pts, closed, weight, fill, opacity } => Value::from(
            Obj::new()
                .set("op", 0.0)
                .set("pts", flat(pts))
                .set("closed", Value::Bool(*closed))
                .set("weight", *weight)
                .set("fill", *fill as f64)
                .set("opacity", *opacity),
        ),
        Op::Line { a, b, weight } => Value::from(Obj::new().set("op", 1.0).set("pts", flat(&[*a, *b])).set("weight", *weight)),
        Op::Dashes { pts, hidden, weight } => Value::from(
            Obj::new().set("op", 2.0).set("pts", flat(pts)).set("hidden", Value::Nums(hidden.clone())).set("weight", *weight),
        ),
        Op::Arc { center, radius, weight } => Value::from(
            Obj::new().set("op", 3.0).set("pts", Value::Nums(vec![center.x, center.y])).set("radius", *radius).set("weight", *weight),
        ),
    }
}

/** The module's operations: op 1 is kitchen(numbers). */
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // kitchen(numbers)
        1 => kitchen(&read_in(input)?),
        _ => Err(format!("no operation {own}")),
    }
}
