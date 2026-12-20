//! spiralStairShapes.ts's spiralStairGeometryTs, step for step (the same float operations in the same order as the TypeScript):
//! op 2901 spiralStair(numbers). The numbers are one flat Float64Array in the order spiralStairNumbers writes them: the outer
//! radius, the column's radius, the height, the number of risers, the riser height, the tread angle, the rail height, the spindles'
//! radius, the start angle of the top step, the turn's end, the walking line's radius, the landing flag, the clockwise flag, the
//! open risers flag, the tread thickness, the spindles per tread, the spindle size, the rail size, the cut height, the arrow flag
//! and the scale. The whole stair is built in one call: its parts (the column, each wedge tread, the landing, the riser plates, the
//! handrail, and the spindles or the brackets, in the TypeScript's order, each a list of faces), its plan, and where the "UP" text
//! sits. A stair of more than 1000 risers is handed to the TypeScript, which refuses it with the same message.
//!
//! The solids are kit.ts's (crate::kit). Part codes: 0 column, 1 tread, 2 landing, 3 riser, 4 handrail, 5 spindle, 6 bracket. Plan
//! ops: 0 polygon (fill -1 none, 0 the column's grey, 1 black with a black pen), 1 line, 2 dashed polyline.

use crate::kit::{arc_points, circle_ring, cylinder, prism, rect_ring, round_bar, Face, P, P3};
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};
use std::f64::consts::PI;

const OVERLAP: f64 = 3.0;
const MAX_RISERS: f64 = 1000.0;

/** The settings, read from the numbers. */
struct In {
    r: f64,
    col_r: f64,
    h: f64,
    n: usize,
    rh: f64,
    ta: f64,
    rr: f64,
    rs: f64,
    a_n: f64,
    turn_end: f64,
    rw: f64,
    landing: bool,
    cw: bool,
    open_risers: bool,
    tread_thk: f64,
    spindles: usize,
    spindle_size: f64,
    rail_size: f64,
    cut: f64,
    show_arrow: bool,
    scale: f64,
}

fn read_in(input: &Value) -> Result<In, String> {
    let a = input.at(0).nums().ok_or_else(|| to_typescript("the spiral stair's numbers are a list of numbers"))?.to_vec();
    let bad = || to_typescript("the spiral stair's numbers are not all finite, or a choice is not one it builds");
    if a.len() != 21 || a.iter().any(|x| !x.is_finite()) {
        return Err(bad());
    }
    let whole = |x: f64| x.fract() == 0.0 && x >= 0.0;
    let flag = |x: f64| x == 0.0 || x == 1.0;
    if !whole(a[3]) || !whole(a[15]) || !(flag(a[11]) && flag(a[12]) && flag(a[13]) && flag(a[19])) {
        return Err(bad());
    }
    if a[3] > MAX_RISERS {
        return Err(to_typescript("A spiral stair has at most 1000 risers."));
    }
    Ok(In {
        r: a[0],
        col_r: a[1],
        h: a[2],
        n: a[3] as usize,
        rh: a[4],
        ta: a[5],
        rr: a[6],
        rs: a[7],
        a_n: a[8],
        turn_end: a[9],
        rw: a[10],
        landing: a[11] == 1.0,
        cw: a[12] == 1.0,
        open_risers: a[13] == 1.0,
        tread_thk: a[14],
        spindles: a[15] as usize,
        spindle_size: a[16],
        rail_size: a[17],
        cut: a[18],
        show_arrow: a[19] == 1.0,
        scale: a[20],
    })
}

/** a point `r` from the centre at `deg` degrees counter-clockwise (the TypeScript's at) */
fn at(r: f64, deg: f64) -> P {
    let t = (deg * PI) / 180.0;
    P { x: r * js::cos(t), y: r * js::sin(t) }
}

/** the top of the stair's handrail at `deg`, level once past the top step (the TypeScript's railZ) */
fn rail_z(i: &In, deg: f64) -> f64 {
    if deg >= i.a_n {
        i.h + i.rr
    } else {
        i.rh * (deg / i.ta + 1.0) + i.rr
    }
}

/** a wedge from the column out to the outer diameter, a0 to a1 degrees (the TypeScript's sector) */
fn sector(i: &In, a0: f64, a1: f64) -> Vec<P> {
    let mut out = arc_points(P { x: 0.0, y: 0.0 }, i.r, a0, a1, js::max(4.0, ((a1 - a0) / 5.0).ceil()));
    out.push(at(i.col_r, a1));
    out.push(at(i.col_r, a0));
    out
}

/** a radial plate at `deg`, `thick` across, from radius r0 to r1, between z0 and z1 (the TypeScript's radialBar) */
fn radial_bar(deg: f64, r0: f64, r1: f64, thick: f64, z0: f64, z1: f64) -> Vec<Face> {
    let u = at(1.0, deg);
    let s = P { x: -u.y, y: u.x };
    let h = thick / 2.0;
    let p = |r: f64, o: f64| P { x: u.x * r + s.x * o, y: u.y * r + s.y * o };
    prism(&[p(r0, h), p(r1, h), p(r1, -h), p(r0, -h)], z0, z1)
}

/** A face with its corners mirrored in y and turned round (kit.ts's mirroredY, for one face). */
fn mirror(f: &Face) -> Face {
    let n = f.len() / 3;
    (0..n).rev().flat_map(|c| [f[3 * c], -f[3 * c + 1], f[3 * c + 2]]).collect()
}

/** One plan item, in the order the TypeScript pushes them. */
enum Op {
    Poly { pts: Vec<P>, closed: bool, weight: f64, fill: i64 },
    Line { a: P, b: P, weight: f64 },
    Dashes { pts: Vec<P>, weight: f64 },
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
        Op::Dashes { pts, weight } => Value::from(Obj::new().set("op", 2.0).set("pts", plan_flat(pts)).set("weight", *weight)),
    }
}

/** spiralStairGeometryTs, in the module. */
fn build(i: &In) -> Value {
    let top_of = |k: f64| k * i.rh;
    let wedge_count = if i.landing { i.n.saturating_sub(1) } else { i.n };
    let rail_r = i.rail_size / 2.0;

    // ---- solids, counter-clockwise; mirrored at the end for Clockwise ----
    let mut parts: Vec<(u8, Vec<Face>)> = Vec::new();
    parts.push((0, cylinder(P { x: 0.0, y: 0.0 }, i.col_r, 0.0, i.h + i.rr, 24.0)));
    for k in 1..=wedge_count {
        let kf = k as f64;
        let a0 = (kf - 1.0) * i.ta;
        parts.push((1, prism(&sector(i, a0, a0 + i.ta + OVERLAP), top_of(kf) - i.tread_thk, top_of(kf))));
    }
    if i.landing {
        parts.push((2, prism(&sector(i, i.a_n, i.a_n + 90.0), i.h - i.tread_thk, i.h)));
    }
    if !i.open_risers {
        let mut faces: Vec<Face> = Vec::new();
        for k in 1..=i.n {
            let kf = k as f64;
            let z0 = (kf - 1.0) * i.rh;
            let z1 = top_of(kf) - i.tread_thk;
            if z1 > z0 {
                faces.extend(radial_bar((kf - 1.0) * i.ta, i.col_r, i.r, 6.0, z0, z1));
            }
        }
        if !faces.is_empty() {
            parts.push((3, faces));
        }
    }
    // the handrail: a helix on the outer edge, sampled every 5 degrees and at the level top
    let steps = js::max(2.0, (i.turn_end / 5.0).ceil());
    let path: Vec<P3> = (0..=(steps as usize))
        .map(|k| {
            let deg = (k as f64 / steps) * i.turn_end;
            let p = at(i.rs, deg);
            [p.x, p.y, rail_z(i, deg)]
        })
        .collect();
    parts.push((4, round_bar(&path, i.rail_size / 2.0, 10)));
    if i.spindles > 0 {
        let sp = i.spindles as f64;
        let mut faces: Vec<Face> = Vec::new();
        for k in 1..=wedge_count {
            let kf = k as f64;
            for j in 0..i.spindles {
                let jf = j as f64;
                let deg = (kf - 1.0) * i.ta + (i.ta * (jf + 1.0)) / (sp + 1.0);
                let p = at(i.rs, deg);
                let z0 = top_of(kf);
                let z1 = rail_z(i, deg);
                if z1 > z0 {
                    let ss = i.spindle_size;
                    faces.extend(prism(&rect_ring(p.x - ss / 2.0, p.y - ss / 2.0, p.x + ss / 2.0, p.y + ss / 2.0), z0, z1));
                }
            }
        }
        if !faces.is_empty() {
            parts.push((5, faces));
        }
    } else {
        // with no spindles the handrail is carried on brackets out from the column, one per tread
        let mut faces: Vec<Face> = Vec::new();
        for k in 1..=wedge_count {
            let kf = k as f64;
            let deg = (kf - 1.0) * i.ta + i.ta / 2.0;
            let zr = rail_z(i, deg);
            faces.extend(radial_bar(deg, i.col_r, i.rs, 30.0, zr - rail_r, zr - rail_r + 30.0));
        }
        if !faces.is_empty() {
            parts.push((6, faces));
        }
    }
    if i.cw {
        for part in parts.iter_mut() {
            part.1 = part.1.iter().map(mirror).collect();
        }
    }

    // ---- plan, in the same counter-clockwise frame, mirrored for Clockwise ----
    let mp = |p: P| if i.cw { P { x: p.x, y: -p.y } } else { p };
    let mut plan: Vec<Op> = Vec::new();
    plan.push(Op::Poly {
        pts: circle_ring(P { x: 0.0, y: 0.0 }, i.col_r, 24.0).into_iter().map(mp).collect(),
        closed: true,
        weight: 0.35,
        fill: 0,
    });
    // each step's front edge as a radial line, and its outer edge as an arc, dashed above the cut
    for k in 1..=i.n {
        let kf = k as f64;
        let deg = (kf - 1.0) * i.ta;
        let above = top_of(kf) > i.cut;
        let pts = [mp(at(i.col_r, deg)), mp(at(i.r, deg))];
        if above {
            plan.push(Op::Dashes { pts: pts.to_vec(), weight: 0.18 });
        } else {
            plan.push(Op::Line { a: pts[0], b: pts[1], weight: 0.18 });
        }
        let is_landing = k == i.n && i.landing;
        let a1 = if is_landing { i.a_n + 90.0 } else { deg + i.ta };
        let edge: Vec<P> = arc_points(P { x: 0.0, y: 0.0 }, i.r, deg, a1, js::max(4.0, ((a1 - deg) / 3.0).ceil())).into_iter().map(mp).collect();
        if above {
            plan.push(Op::Dashes { pts: edge, weight: 0.18 });
        } else {
            plan.push(Op::Poly { pts: edge, closed: false, weight: 0.18, fill: -1 });
        }
    }
    let end_edge = [mp(at(i.col_r, i.turn_end)), mp(at(i.r, i.turn_end))];
    if i.h > i.cut {
        plan.push(Op::Dashes { pts: end_edge.to_vec(), weight: 0.18 });
    } else {
        plan.push(Op::Line { a: end_edge[0], b: end_edge[1], weight: 0.18 });
    }
    // the arrow up the walking line, with UP at its foot
    let mut up_at: Vec<f64> = Vec::new();
    if i.show_arrow {
        let s0 = 0.5 * i.ta;
        let s1 = s0 + 2.0 * i.ta;
        let head_len = 3.0 * i.scale;
        let head_half = 1.2 * i.scale;
        let head_deg = (head_len / i.rw) * (180.0 / PI);
        let shaft: Vec<P> = arc_points(P { x: 0.0, y: 0.0 }, i.rw, s0, s1 - head_deg, 16.0).into_iter().map(mp).collect();
        let tip = mp(at(i.rw, s1));
        let base = at(i.rw, s1 - head_deg);
        let radial = at(1.0, s1 - head_deg);
        plan.push(Op::Poly { pts: shaft, closed: false, weight: 0.25, fill: -1 });
        let left = mp(P { x: base.x + radial.x * head_half, y: base.y + radial.y * head_half });
        let right = mp(P { x: base.x - radial.x * head_half, y: base.y - radial.y * head_half });
        plan.push(Op::Poly { pts: vec![tip, left, right], closed: true, weight: 0.18, fill: 1 });
        let up = mp(at(i.rw + 0.25 * i.r, s0));
        up_at = vec![up.x, up.y];
    }

    let counts: Vec<f64> = parts.iter().map(|(_, f)| f.len() as f64).collect();
    let codes: Vec<f64> = parts.iter().map(|(c, _)| *c as f64).collect();
    let mut face_lens: Vec<f64> = Vec::new();
    let mut coords: Vec<f64> = Vec::new();
    for (_, faces) in &parts {
        for f in faces {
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
            .set("plan", Value::Arr(plan_v))
            .set("upAt", Value::Nums(up_at)),
    )
}

/** The module's operations: op 1 is spiralStair(numbers). */
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // spiralStair(numbers)
        1 => Ok(build(&read_in(input)?)),
        _ => Err(format!("no operation {own}")),
    }
}
