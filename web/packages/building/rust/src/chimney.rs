//! chimneyShapes.ts's partsTs, step for step (the same float operations in the same order as the TypeScript): op 3801
//! chimney(numbers). The numbers are one flat Float64Array in the order chimneyNumbers writes them: the width, depth, height
//! and bottom, the flues (from 1), the flue size, the cap (0 corbelled, 1 flat slab, 2 none), the pots (0 round, 1 square,
//! 2 none), the pot height, flashing (1 or 0), the roof's pitch and height, the fireplace (1 or 0), its opening's width and
//! height (0 without a fireplace) and the scale. The chimney comes back in one call: its parts (role code, material code and
//! face count; the roles are CHIMNEY_ROLES, the materials 0 the stack's, 1 the cap's, 2 terracotta, 3 zinc, 4 stone) and its
//! plan items (1 the outline, 2 a flue's hole, 3 a dashed run with its gaps); the TypeScript adds the mark's words.
//!
//! The solids are kit_ops' prism and sloped prism, the dashes are column.rs's copy of planDashes.

use crate::column::dash;
use crate::kit::{circle_ring, rect_ring, Face, P};
use crate::kit_ops::{prism, sloped_prism_h, HP};
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

const TOP_HOLLOW: f64 = 600.0;
const COURSE: f64 = 75.0;
const CORBEL_OUT: f64 = 40.0;
const SLAB_OUT: f64 = 50.0;
const POT_OUT_FOOT: f64 = 125.0;
const POT_OUT_TOP: f64 = 100.0;
const POT_WALL: f64 = 20.0;
const POT_SIDES: f64 = 16.0;
const RECESS: f64 = 350.0;
const HEARTH_W: f64 = 1100.0;
const HEARTH_D: f64 = 450.0;
const HEARTH_T: f64 = 100.0;
const LINTEL: f64 = 100.0;
const FLASH_HIGH: f64 = 150.0;
const FLASH_PROUD: f64 = 3.0;

/// A part: its role code, its material code and its faces.
pub struct Part {
    pub role: u8,
    pub mat: u8,
    pub faces: Vec<Face>,
}

/// A plan item before the TypeScript sets its ink: 1 the outline, 2 a flue's hole, 3 a dashed run.
pub enum PlanOp {
    Outline(Vec<P>),
    Hole(Vec<P>),
    Dash(Vec<P>, Vec<f64>),
}

fn pt(x: f64, y: f64) -> P {
    P { x, y }
}

/// chimneyShapes.ts's flueCentres: the flues side by side along x, each in its own bay of the stack's width.
fn flue_centres(w: f64, flues: usize) -> Vec<P> {
    let pitch = w / flues as f64;
    (0..flues).map(|i| pt(-w / 2.0 + pitch * (i as f64 + 0.5), 0.0)).collect()
}

/// chimneyShapes.ts's stackOutline: the outline in plan, with the fireplace's recess (of width `recess`) cut into its front.
fn stack_outline(w: f64, d: f64, recess: Option<f64>) -> Vec<P> {
    match recess {
        None => rect_ring(-w / 2.0, -d / 2.0, w / 2.0, d / 2.0),
        Some(ow) => {
            let hw = ow / 2.0;
            vec![pt(-w / 2.0, -d / 2.0), pt(-hw, -d / 2.0), pt(-hw, -d / 2.0 + RECESS), pt(hw, -d / 2.0 + RECESS), pt(hw, -d / 2.0), pt(w / 2.0, -d / 2.0), pt(w / 2.0, d / 2.0), pt(-w / 2.0, d / 2.0)]
        }
    }
}

/// A flue's square opening.
fn flue_ring(c: P, size: f64) -> Vec<P> {
    rect_ring(c.x - size / 2.0, c.y - size / 2.0, c.x + size / 2.0, c.y + size / 2.0)
}

/// A pot's ring at a level: round (16 sides) or square, `half` out from its centre.
fn pot_ring(c: P, round: bool, half: f64) -> Vec<P> {
    if round {
        circle_ring(c, half, POT_SIDES)
    } else {
        rect_ring(c.x - half, c.y - half, c.x + half, c.y + half)
    }
}

fn p3(p: P, z: f64) -> [f64; 3] {
    [p.x, p.y, z]
}

/// chimneyShapes.ts's potFaces: a hollow tapering tube from z0 up to z1, open at both ends, its walls and annular ends.
fn pot_faces(c: P, round: bool, z0: f64, z1: f64) -> Vec<Face> {
    let o0 = pot_ring(c, round, POT_OUT_FOOT);
    let o1 = pot_ring(c, round, POT_OUT_TOP);
    let i0 = pot_ring(c, round, POT_OUT_FOOT - POT_WALL);
    let i1 = pot_ring(c, round, POT_OUT_TOP - POT_WALL);
    let n = o0.len();
    let mut faces: Vec<Face> = Vec::with_capacity(4 * n);
    let cat = |parts: &[[f64; 3]]| -> Face { parts.iter().flat_map(|p| p.iter().copied()).collect() };
    for k in 0..n {
        let m = (k + 1) % n;
        faces.push(cat(&[p3(o0[k], z0), p3(o0[m], z0), p3(o1[m], z1), p3(o1[k], z1)])); // outside
        faces.push(cat(&[p3(i0[m], z0), p3(i0[k], z0), p3(i1[k], z1), p3(i1[m], z1)])); // bore, facing in
        faces.push(cat(&[p3(o1[k], z1), p3(o1[m], z1), p3(i1[m], z1), p3(i1[k], z1)])); // top end
        faces.push(cat(&[p3(o0[k], z0), p3(i0[k], z0), p3(i0[m], z0), p3(o0[m], z0)])); // foot end
    }
    faces
}

/// The chimney's parts and plan (chimneyShapes.ts's partsTs, without the mark's words).
#[allow(clippy::too_many_arguments)]
pub fn build(w: f64, d: f64, h: f64, b: f64, flues: usize, fs: f64, cap: u8, pots: u8, pot_height: f64, flashing: bool, roof_pitch: f64, roof_at: f64, fire: bool, ow_in: f64, oh_in: f64, scale: f64) -> (Vec<Part>, Vec<PlanOp>) {
    let mut parts: Vec<Part> = Vec::new();
    let part = |parts: &mut Vec<Part>, role: u8, mat: u8, faces: Vec<Face>| {
        if !faces.is_empty() {
            parts.push(Part { role, mat, faces });
        }
    };
    let (ow, oh) = if fire { (ow_in, oh_in) } else { (0.0, 0.0) };
    let round = pots == 0;
    let centres = flue_centres(w, flues);
    let holes: Vec<Vec<P>> = centres.iter().map(|&c| flue_ring(c, fs)).collect();
    let full = rect_ring(-w / 2.0, -d / 2.0, w / 2.0, d / 2.0);
    let outline = stack_outline(w, d, if fire { Some(ow) } else { None });
    let top_at = b + h;
    let hollow_at = top_at - TOP_HOLLOW;

    // the body: the front recess (if any) up to the opening's head, a lintel over it, then the full stack
    if fire {
        part(&mut parts, 0, 0, prism(&outline, b, b + oh, &[]));
        part(&mut parts, 1, 0, prism(&full, b + oh, b + oh + LINTEL, &[]));
        part(&mut parts, 0, 0, prism(&full, b + oh + LINTEL, hollow_at, &[]));
    } else {
        part(&mut parts, 0, 0, prism(&full, b, hollow_at, &[]));
    }
    // the top, hollow down each flue; under a flat slab it stops short of the slab
    let tube_top = if cap == 1 { top_at - COURSE } else { top_at };
    part(&mut parts, 0, 0, prism(&full, hollow_at, tube_top, &holes));

    // the cap
    if cap == 0 {
        let c1 = CORBEL_OUT;
        let c2 = 2.0 * CORBEL_OUT;
        let mut faces = prism(&rect_ring(-w / 2.0 - c1, -d / 2.0 - c1, w / 2.0 + c1, d / 2.0 + c1), top_at - 2.0 * COURSE, top_at - COURSE, std::slice::from_ref(&full));
        faces.extend(prism(&rect_ring(-w / 2.0 - c2, -d / 2.0 - c2, w / 2.0 + c2, d / 2.0 + c2), top_at - COURSE, top_at, std::slice::from_ref(&full)));
        part(&mut parts, 2, 1, faces);
    } else if cap == 1 {
        part(&mut parts, 3, 1, prism(&rect_ring(-w / 2.0 - SLAB_OUT, -d / 2.0 - SLAB_OUT, w / 2.0 + SLAB_OUT, d / 2.0 + SLAB_OUT), top_at - COURSE, top_at, &holes));
    }

    // the pots, one to each flue, standing on the cap
    if pots != 2 {
        for &c in &centres {
            part(&mut parts, 4, 2, pot_faces(c, round, top_at, top_at + pot_height));
        }
    }

    // lead flashing: four plates proud of the faces, following a roof that slopes along x and meets the stack
    if flashing {
        let slope = js::tan((roof_pitch * std::f64::consts::PI) / 180.0);
        let roof_at_x = |x: f64| b + roof_at + slope * x;
        let pr = FLASH_PROUD;
        let plates = [
            rect_ring(-w / 2.0 - pr, -d / 2.0 - pr, w / 2.0 + pr, -d / 2.0),
            rect_ring(-w / 2.0 - pr, d / 2.0, w / 2.0 + pr, d / 2.0 + pr),
            rect_ring(-w / 2.0 - pr, -d / 2.0, -w / 2.0, d / 2.0),
            rect_ring(w / 2.0, -d / 2.0, w / 2.0 + pr, d / 2.0),
        ];
        let mut faces: Vec<Face> = Vec::new();
        for r in &plates {
            let ring: Vec<HP> = r.iter().map(|&p| HP { p, b: roof_at_x(p.x), t: roof_at_x(p.x) + FLASH_HIGH }).collect();
            faces.extend(sloped_prism_h(&ring, &[]));
        }
        part(&mut parts, 5, 3, faces);
    }

    // the fireplace's hearth, a stone slab in front of the opening
    if fire {
        part(&mut parts, 6, 4, prism(&rect_ring(-HEARTH_W / 2.0, -d / 2.0 - HEARTH_D, HEARTH_W / 2.0, -d / 2.0), b, b + HEARTH_T, &[]));
    }

    // the plan: the stack's outline, each flue as an inner square, and the recess and hearth dashed
    let mut plan: Vec<PlanOp> = Vec::new();
    plan.push(PlanOp::Outline(outline.clone()));
    for h in &holes {
        plan.push(PlanOp::Hole(h.clone()));
    }
    if fire {
        let hw = ow / 2.0;
        let (pts, hidden) = dash(&[pt(-hw, -d / 2.0 + RECESS), pt(hw, -d / 2.0 + RECESS)], 3.0 * scale, 1.5 * scale);
        plan.push(PlanOp::Dash(pts, hidden));
        let hr = rect_ring(-HEARTH_W / 2.0, -d / 2.0 - HEARTH_D, HEARTH_W / 2.0, -d / 2.0);
        let mut closed = hr.clone();
        closed.push(hr[0]);
        let (pts, hidden) = dash(&closed, 3.0 * scale, 1.5 * scale);
        plan.push(PlanOp::Dash(pts, hidden));
    }
    (parts, plan)
}

fn read_in(input: &Value) -> Result<Vec<f64>, String> {
    let a = input.at(0).nums().ok_or_else(|| to_typescript("the chimney's numbers are a list of numbers"))?.to_vec();
    if a.len() != 16 || a.iter().any(|x| !x.is_finite()) {
        return Err(to_typescript("the chimney's numbers are not all finite"));
    }
    let flues = a[4];
    if flues.fract() != 0.0 || !(1.0..=64.0).contains(&flues) || !(0.0..=2.0).contains(&a[6]) || !(0.0..=2.0).contains(&a[7]) {
        return Err(to_typescript("the chimney's flues, cap or pots are not ones it builds"));
    }
    Ok(a)
}

fn pts_value(pts: &[P]) -> Value {
    Value::Nums(pts.iter().flat_map(|p| [p.x, p.y]).collect())
}

/// chimney(numbers): the chimney's parts and plan, in one call.
fn chimney(a: &[f64]) -> Result<Value, String> {
    let (parts, plan) = build(a[0], a[1], a[2], a[3], a[4] as usize, a[5], a[6] as u8, a[7] as u8, a[8], a[9] != 0.0, a[10], a[11], a[12] != 0.0, a[13], a[14], a[15]);
    let mut parts_nums: Vec<f64> = Vec::new();
    let mut face_lens: Vec<f64> = Vec::new();
    let mut coords: Vec<f64> = Vec::new();
    for p in &parts {
        parts_nums.extend([p.role as f64, p.mat as f64, p.faces.len() as f64]);
        for f in &p.faces {
            face_lens.push(f.len() as f64);
            coords.extend_from_slice(f);
        }
    }
    let plan_v: Vec<Value> = plan
        .iter()
        .map(|o| match o {
            PlanOp::Outline(pts) => Value::from(Obj::new().set("op", 1.0).set("pts", pts_value(pts))),
            PlanOp::Hole(pts) => Value::from(Obj::new().set("op", 2.0).set("pts", pts_value(pts))),
            PlanOp::Dash(pts, hidden) => Value::from(Obj::new().set("op", 3.0).set("pts", pts_value(pts)).set("hidden", Value::Nums(hidden.clone()))),
        })
        .collect();
    Ok(Value::from(
        Obj::new()
            .set("parts", Value::Nums(parts_nums))
            .set("faceLens", Value::Nums(face_lens))
            .set("coords", Value::F64s(coords))
            .set("plan", Value::Arr(plan_v)),
    ))
}

/// The module's operations: op 1 is chimney(numbers).
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => chimney(&read_in(input)?),
        _ => Err(format!("no operation {own}")),
    }
}
