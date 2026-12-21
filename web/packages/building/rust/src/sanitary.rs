//! sanitaryShapes.ts's partsTs (with its sanitarySizes resolved by the TypeScript), step for step: the same float operations
//! in the same order, so the faces and the plan come out to the bit. Op 3601 sanitary(numbers): the numbers are one flat
//! Float64Array in the order sanitaryNumbers writes them: the Type's index (-1 for a Type it does not build), the width,
//! depth and height (already resolved to the usual sizes), and 1 for left-handed, 0 for right. The fixture comes back in
//! one call: its parts (role, material code, face count; the roles are SANITARY_ROLES, the materials 0 body, 1 fittings,
//! 2 glass, 3 painted timber) and its plan (polygons and circles; the mark's words are set by the TypeScript).
//!
//! The solids are kit.ts's (kit_ops::prism, kit::round_bar, kit::circle_ring), copied; the fixture's maths is
//! sanitaryShapes.ts's.

use crate::kit::{circle_ring, rect_ring, round_bar, Face, P, P3};
use crate::kit_ops::prism;
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};
use std::f64::consts::PI;

const BODY: u8 = 0;
const FIT: u8 = 1;
const GLASS: u8 = 2;
const FIXED: u8 = 3;

// the roles, in SANITARY_ROLES' order
const R_PAN: u8 = 0;
const R_RIM: u8 = 1;
const R_SEAT: u8 = 2;
const R_LEDGE: u8 = 3;
const R_CISTERN: u8 = 4;
const R_FLUSH_BUTTON: u8 = 5;
const R_FLUSH_PLATE: u8 = 6;
const R_BOWL: u8 = 7;
const R_BRACKET: u8 = 8;
const R_PEDESTAL: u8 = 9;
const R_TAP: u8 = 10;
const R_PLINTH: u8 = 11;
const R_CARCASS: u8 = 12;
const R_DOOR: u8 = 13;
const R_TOP: u8 = 14;
const R_BASIN_RIM: u8 = 15;
const R_FLOOR: u8 = 16;
const R_WALL: u8 = 17;
const R_TRAY: u8 = 18;
const R_WASTE: u8 = 19;
const R_GLASS: u8 = 20;
const R_RISER_RAIL: u8 = 21;
const R_SHOWER_ARM: u8 = 22;
const R_SHOWER_HEAD: u8 = 23;
const R_BACK_PLATE: u8 = 24;
const R_FLUSH_PIPE: u8 = 25;

const ENCLOSURE_TRAY: f64 = 40.0;
const WC_CISTERN_DEPTH: f64 = 180.0;
const URINAL_HUNG: f64 = 600.0;

/** A part: its role, its material code and its faces. */
pub struct Part {
    pub role: u8,
    pub mat: u8,
    pub faces: Vec<Face>,
}

/** A plan item before its words: a polygon (open or closed) or a circle. */
pub enum PlanOp {
    Poly { pts: Vec<P>, closed: bool, weight: f64 },
    Circle { center: P, radius: f64, weight: f64 },
}

fn pt(x: f64, y: f64) -> P {
    P { x, y }
}

/** sanitaryShapes.ts's ellipse: a polygon of n points, counter-clockwise, centred at (cx, cy). */
fn ellipse(cx: f64, cy: f64, rx: f64, ry: f64, n: usize) -> Vec<P> {
    (0..n)
        .map(|i| {
            let a = (2.0 * PI * (i as f64)) / (n as f64);
            pt(cx + rx * js::cos(a), cy + ry * js::sin(a))
        })
        .collect()
}

/** sanitaryShapes.ts's halfEllipse: the front half, n + 1 points, from a flat back on the line y = backY. */
fn half_ellipse(cx: f64, back_y: f64, rx: f64, ry: f64, n: usize) -> Vec<P> {
    (0..=n)
        .map(|i| {
            let a = PI + (PI * (i as f64)) / (n as f64);
            pt(cx + rx * js::cos(a), back_y + ry * js::sin(a))
        })
        .collect()
}

/** sanitaryShapes.ts's loft: the solid between two rings of the same number of corners, one at each height. */
fn loft(a: &[P], b: &[P], z0: f64, z1: f64) -> Vec<Face> {
    let n = a.len();
    let mut faces: Vec<Face> = Vec::with_capacity(n + 2);
    for k in 0..n {
        let m = (k + 1) % n;
        faces.push(vec![a[k].x, a[k].y, z0, a[m].x, a[m].y, z0, b[m].x, b[m].y, z1, b[k].x, b[k].y, z1]);
    }
    faces.push(b.iter().flat_map(|p| [p.x, p.y, z1]).collect());
    faces.push(a.iter().rev().flat_map(|p| [p.x, p.y, z0]).collect());
    faces
}

/** sanitaryShapes.ts's lofted: lofts through rings given as (z, ring) pairs. */
fn lofted(stages: &[(f64, Vec<P>)]) -> Vec<Face> {
    let mut out: Vec<Face> = Vec::new();
    for i in 0..stages.len().saturating_sub(1) {
        let (z0, a) = (&stages[i].0, &stages[i].1);
        let (z1, b) = (&stages[i + 1].0, &stages[i + 1].1);
        out.extend(loft(a, b, *z0, *z1));
    }
    out
}

/** One stage of a bowl: an oval of half-sizes rx and ry, centred at cy, at height z. */
#[derive(Clone, Copy)]
struct Stage {
    z: f64,
    rx: f64,
    ry: f64,
    cy: f64,
}

/** sanitaryShapes.ts's stacked (centred on x = 0): stacked ovals, each stage a loft into the next. */
fn stacked(stages: &[Stage]) -> Vec<Face> {
    let mut out: Vec<Face> = Vec::new();
    for i in 0..stages.len().saturating_sub(1) {
        let (a, b) = (stages[i], stages[i + 1]);
        out.extend(loft(&ellipse(0.0, a.cy, a.rx, a.ry, 40), &ellipse(0.0, b.cy, b.rx, b.ry, 40), a.z, b.z));
    }
    out
}

/** kit.ts's box: a box between two opposite corners. */
fn boxed(x0: f64, y0: f64, z0: f64, x1: f64, y1: f64, z1: f64) -> Vec<Face> {
    prism(&rect_ring(x0, y0, x1, y1), z0, z1, &[])
}

/** kit.ts's cylinder: an upright cylinder of `sides` sides. */
fn cylinder(center: P, radius: f64, z0: f64, z1: f64, sides: usize) -> Vec<Face> {
    prism(&circle_ring(center, radius, sides as f64), z0, z1, &[])
}

/** kit.ts's roundBar: a round bar of 12 sides swept along the path. */
fn rbar(path: &[P3], radius: f64) -> Vec<Face> {
    round_bar(path, radius, 12)
}

/** The parts and plan operations of the fixture of type `t` (sanitaryShapes.ts's partsTs; -1 is a Type it does not build). */
pub fn build(t: i32, w: f64, d: f64, h: f64, left: bool) -> (Vec<Part>, Vec<PlanOp>) {
    let mut parts: Vec<Part> = Vec::new();
    let mut plan: Vec<PlanOp> = Vec::new();
    let sx = |x: f64| if left { x } else { -x };
    // a box given by its x range in the left frame, mirrored for right-handed
    let bx = |x0: f64, y0: f64, z0: f64, x1: f64, y1: f64, z1: f64| boxed(js::min(sx(x0), sx(x1)), y0, z0, js::max(sx(x0), sx(x1)), y1, z1);
    let add = |parts: &mut Vec<Part>, role: u8, mat: u8, faces: Vec<Face>| {
        if !faces.is_empty() {
            parts.push(Part { role, mat, faces });
        }
    };
    let outline = |plan: &mut Vec<PlanOp>, points: Vec<P>, weight: f64| plan.push(PlanOp::Poly { pts: points, closed: true, weight });
    let poly = |plan: &mut Vec<PlanOp>, points: Vec<P>, closed: bool, weight: f64| plan.push(PlanOp::Poly { pts: points, closed, weight });
    let circle = |plan: &mut Vec<PlanOp>, center: P, radius: f64, weight: f64| plan.push(PlanOp::Circle { center, radius, weight });
    let tap_plan = |plan: &mut Vec<PlanOp>, p: P, r: f64| circle(plan, p, r, 0.18);

    match t {
        // WC
        0 => {
            let bowl_ry = (d - WC_CISTERN_DEPTH - 20.0) / 2.0;
            let bowl_rx = w / 2.0 - 10.0;
            let cy = -d + bowl_ry;
            let outer = ellipse(0.0, cy, bowl_rx, bowl_ry, 40);
            let inner = ellipse(0.0, cy, bowl_rx - 45.0, bowl_ry - 45.0, 40);
            let floor = h - 120.0;
            add(&mut parts, R_PAN, BODY, lofted(&[(0.0, ellipse(0.0, cy, 110.0, 150.0, 40)), (120.0, ellipse(0.0, cy, 125.0, 170.0, 40)), (floor * 0.7, ellipse(0.0, cy, 160.0, 215.0, 40)), (floor, outer.clone())]));
            add(&mut parts, R_RIM, BODY, prism(&outer, floor, h, &[inner.clone()]));
            add(&mut parts, R_SEAT, BODY, prism(&outer, h, h + 20.0, &[inner.clone()]));
            add(&mut parts, R_LEDGE, BODY, boxed(-w / 2.0, -WC_CISTERN_DEPTH, 0.0, w / 2.0, 0.0, h));
            add(&mut parts, R_CISTERN, BODY, boxed(-w / 2.0, -WC_CISTERN_DEPTH, h, w / 2.0, 0.0, h + 380.0));
            add(&mut parts, R_FLUSH_BUTTON, FIT, cylinder(pt(0.0, -WC_CISTERN_DEPTH / 2.0), 25.0, h + 380.0, h + 390.0, 24));
            outline(&mut plan, outer, 0.18);
            poly(&mut plan, inner, true, 0.13);
            outline(&mut plan, vec![pt(-w / 2.0, -WC_CISTERN_DEPTH), pt(w / 2.0, -WC_CISTERN_DEPTH), pt(w / 2.0, 0.0), pt(-w / 2.0, 0.0)], 0.18);
        }
        // Wall-Hung WC
        1 => {
            let ry_t = d / 2.0;
            let rx_t = w / 2.0;
            let cy = -ry_t;
            let floor = h - 120.0;
            let outer = ellipse(0.0, cy, rx_t, ry_t, 40);
            let inner = ellipse(0.0, cy, rx_t - 45.0, ry_t - 45.0, 40);
            add(&mut parts, R_PAN, BODY, lofted(&[(120.0, ellipse(0.0, -110.0, 80.0, 110.0, 40)), (200.0, ellipse(0.0, -180.0, 150.0, 180.0, 40)), (floor, outer.clone())]));
            add(&mut parts, R_RIM, BODY, prism(&outer, floor, h, &[inner.clone()]));
            add(&mut parts, R_SEAT, BODY, prism(&outer, h, h + 20.0, &[inner.clone()]));
            add(&mut parts, R_FLUSH_PLATE, FIT, boxed(-125.0, -15.0, 920.0, 125.0, 0.0, 1080.0));
            outline(&mut plan, outer, 0.18);
            poly(&mut plan, inner, true, 0.13);
        }
        // Basin, Pedestal Basin
        2 | 3 => {
            let cy = -d / 2.0;
            let rx_r = w / 2.0;
            let ry_r = d / 2.0;
            let hole_rx = w / 2.0 - 40.0;
            let hole_ry = d / 2.0 - 35.0;
            let cup_floor = h - 100.0;
            add(&mut parts, R_BOWL, BODY, stacked(&[Stage { z: cup_floor - 50.0, rx: 170.0, ry: 130.0, cy }, Stage { z: cup_floor - 30.0, rx: 240.0, ry: 190.0, cy }, Stage { z: cup_floor, rx: rx_r, ry: ry_r, cy }]));
            add(&mut parts, R_RIM, BODY, prism(&ellipse(0.0, cy, rx_r, ry_r, 40), cup_floor, h, &[ellipse(0.0, cy, hole_rx, hole_ry, 40)]));
            if t == 2 {
                let mut br = boxed(-120.0, -150.0, cup_floor - 110.0, -40.0, 0.0, cup_floor - 50.0);
                br.extend(boxed(40.0, -150.0, cup_floor - 110.0, 120.0, 0.0, cup_floor - 50.0));
                add(&mut parts, R_BRACKET, FIT, br);
            } else {
                add(&mut parts, R_PEDESTAL, BODY, stacked(&[Stage { z: 0.0, rx: 110.0, ry: 95.0, cy }, Stage { z: cup_floor - 50.0, rx: 110.0, ry: 95.0, cy }]));
            }
            let mut tap = rbar(&[[0.0, -15.0, h], [0.0, -15.0, h + 150.0]], 14.0);
            tap.extend(rbar(&[[0.0, -15.0, h + 150.0], [0.0, -110.0, h + 150.0]], 10.0));
            add(&mut parts, R_TAP, FIT, tap);
            outline(&mut plan, ellipse(0.0, cy, rx_r, ry_r, 40), 0.18);
            poly(&mut plan, ellipse(0.0, cy, hole_rx, hole_ry, 40), true, 0.13);
            tap_plan(&mut plan, pt(0.0, -15.0), 14.0);
        }
        // Vanity Unit
        4 => {
            let cy = -d * 0.42;
            let outer_rx = w * 0.275;
            let outer_ry = d * 0.354;
            add(&mut parts, R_PLINTH, FIXED, boxed(-w / 2.0 + 20.0, -d + 60.0, 0.0, w / 2.0 - 20.0, -40.0, 100.0));
            add(&mut parts, R_CARCASS, FIXED, boxed(-w / 2.0 + 10.0, -d + 36.0, 100.0, w / 2.0 - 10.0, 0.0, 790.0));
            let mut door = boxed(-w / 2.0 + 11.5, -d + 18.0, 102.0, -1.5, -d + 36.0, 788.0);
            door.extend(boxed(1.5, -d + 18.0, 102.0, w / 2.0 - 11.5, -d + 36.0, 788.0));
            add(&mut parts, R_DOOR, FIXED, door);
            add(&mut parts, R_TOP, BODY, boxed(-w / 2.0, -d, 790.0, w / 2.0, 0.0, 830.0));
            add(&mut parts, R_BASIN_RIM, BODY, prism(&ellipse(0.0, cy, outer_rx, outer_ry, 40), 830.0, 850.0, &[ellipse(0.0, cy, w * 0.225, d * 0.27, 40)]));
            let mut tap = rbar(&[[0.0, -15.0, 830.0], [0.0, -15.0, 980.0]], 12.0);
            tap.extend(rbar(&[[0.0, -15.0, 980.0], [0.0, -110.0, 980.0]], 9.0));
            add(&mut parts, R_TAP, FIT, tap);
            outline(&mut plan, vec![pt(-w / 2.0, -d), pt(w / 2.0, -d), pt(w / 2.0, 0.0), pt(-w / 2.0, 0.0)], 0.18);
            poly(&mut plan, ellipse(0.0, cy, outer_rx, outer_ry, 40), true, 0.13);
            tap_plan(&mut plan, pt(0.0, -15.0), 12.0);
        }
        // Bath
        5 => {
            let tx = sx(-w / 2.0 + 120.0);
            add(&mut parts, R_FLOOR, BODY, boxed(-w / 2.0, -d, 0.0, w / 2.0, 0.0, 120.0));
            let mut wall = boxed(-w / 2.0, -d, 120.0, -w / 2.0 + 20.0, 0.0, h);
            wall.extend(boxed(w / 2.0 - 20.0, -d, 120.0, w / 2.0, 0.0, h));
            wall.extend(boxed(-w / 2.0 + 20.0, -20.0, 120.0, w / 2.0 - 20.0, 0.0, h));
            wall.extend(boxed(-w / 2.0 + 20.0, -d, 120.0, w / 2.0 - 20.0, -d + 20.0, h));
            add(&mut parts, R_WALL, BODY, wall);
            let mut tap = rbar(&[[tx, -14.0, h], [tx, -14.0, h + 160.0]], 14.0);
            tap.extend(rbar(&[[tx, -14.0, h + 160.0], [tx, -110.0, h + 160.0]], 10.0));
            add(&mut parts, R_TAP, FIT, tap);
            outline(&mut plan, vec![pt(-w / 2.0, -d), pt(w / 2.0, -d), pt(w / 2.0, 0.0), pt(-w / 2.0, 0.0)], 0.18);
            outline(&mut plan, vec![pt(-w / 2.0 + 20.0, -d + 20.0), pt(w / 2.0 - 20.0, -d + 20.0), pt(w / 2.0 - 20.0, -20.0), pt(-w / 2.0 + 20.0, -20.0)], 0.13);
            tap_plan(&mut plan, pt(tx, -14.0), 14.0);
        }
        // Freestanding Bath
        6 => {
            let cy = -d / 2.0;
            let outer = ellipse(0.0, cy, w / 2.0, d / 2.0, 48);
            let inner = ellipse(0.0, cy, w / 2.0 - 20.0, d / 2.0 - 20.0, 48);
            let tx = sx(-(w / 2.0 - 10.0));
            add(&mut parts, R_PLINTH, BODY, prism(&ellipse(0.0, cy, w / 2.0 - 30.0, d / 2.0 - 30.0, 48), 0.0, 60.0, &[]));
            add(&mut parts, R_FLOOR, BODY, prism(&outer, 60.0, 180.0, &[]));
            add(&mut parts, R_WALL, BODY, prism(&outer, 180.0, h, &[inner.clone()]));
            let spout_x = tx - js::sign(tx) * 170.0;
            let mut tap = rbar(&[[tx, cy, h], [tx, cy, h + 150.0]], 9.0);
            tap.extend(rbar(&[[tx, cy, h + 150.0], [spout_x, cy, h + 150.0]], 9.0));
            add(&mut parts, R_TAP, FIT, tap);
            outline(&mut plan, outer, 0.18);
            poly(&mut plan, inner, true, 0.13);
            circle_op(&mut plan, pt(tx, cy), 9.0, 0.18);
        }
        // Shower Tray
        7 => {
            let tray = h;
            add(&mut parts, R_TRAY, BODY, boxed(-w / 2.0, -d, 0.0, w / 2.0, 0.0, tray));
            add(&mut parts, R_WASTE, FIT, cylinder(pt(0.0, -d / 2.0), 35.0, tray, tray + 3.0, 24));
            outline(&mut plan, vec![pt(-w / 2.0, -d), pt(w / 2.0, -d), pt(w / 2.0, 0.0), pt(-w / 2.0, 0.0)], 0.18);
            outline(&mut plan, vec![pt(-w / 2.0 + 40.0, -d + 40.0), pt(w / 2.0 - 40.0, -d + 40.0), pt(w / 2.0 - 40.0, -40.0), pt(-w / 2.0 + 40.0, -40.0)], 0.13);
            circle_op(&mut plan, pt(0.0, -d / 2.0), 35.0, 0.18);
        }
        // Shower Enclosure
        8 => {
            let top = ENCLOSURE_TRAY + h;
            add(&mut parts, R_TRAY, BODY, boxed(-w / 2.0, -d, 0.0, w / 2.0, 0.0, ENCLOSURE_TRAY));
            let mut glass = bx(w / 2.0 - 10.0, -d, ENCLOSURE_TRAY, w / 2.0, 0.0, top);
            glass.extend(bx(-w / 2.0, -d, ENCLOSURE_TRAY, -w / 2.0 + 200.0, -d + 10.0, top));
            add(&mut parts, R_GLASS, GLASS, glass);
            let xr = sx(-w / 2.0 + 30.0);
            let hx = sx(-w / 2.0 + 170.0);
            add(&mut parts, R_RISER_RAIL, FIT, rbar(&[[xr, -30.0, ENCLOSURE_TRAY], [xr, -30.0, 1100.0]], 12.0));
            add(&mut parts, R_SHOWER_ARM, FIT, rbar(&[[xr, -30.0, 1100.0], [hx, -140.0, 1100.0]], 10.0));
            add(&mut parts, R_SHOWER_HEAD, FIT, cylinder(pt(hx, -140.0), 70.0, 1080.0, 1090.0, 24));
            outline(&mut plan, vec![pt(-w / 2.0, -d), pt(w / 2.0, -d), pt(w / 2.0, 0.0), pt(-w / 2.0, 0.0)], 0.18);
            poly(&mut plan, vec![pt(sx(w / 2.0 - 5.0), -d), pt(sx(w / 2.0 - 5.0), 0.0)], false, 0.18);
            poly(&mut plan, vec![pt(js::min(sx(-w / 2.0), sx(-w / 2.0 + 200.0)), -d + 5.0), pt(js::max(sx(-w / 2.0), sx(-w / 2.0 + 200.0)), -d + 5.0)], false, 0.18);
            poly(&mut plan, vec![pt(sx(-w / 2.0 + 200.0), -d + 5.0), pt(sx(w / 2.0 - 10.0), -d + 5.0)], false, 0.13);
            tap_plan(&mut plan, pt(xr, -30.0), 12.0);
            circle_op(&mut plan, pt(hx, -140.0), 70.0, 0.13);
        }
        // Bidet
        9 => {
            let ry = d / 2.0;
            let rx = w / 2.0;
            let cy = -ry;
            let floor = h - 80.0;
            let outer = ellipse(0.0, cy, rx, ry, 40);
            add(&mut parts, R_BOWL, BODY, lofted(&[(0.0, ellipse(0.0, cy, 110.0, 150.0, 40)), (120.0, ellipse(0.0, cy, 125.0, 170.0, 40)), (200.0, ellipse(0.0, cy, 160.0, 215.0, 40)), (floor, outer.clone())]));
            add(&mut parts, R_RIM, BODY, prism(&outer, floor, h, &[ellipse(0.0, cy, rx - 60.0, ry - 60.0, 40)]));
            let mut tap = rbar(&[[0.0, -20.0, h], [0.0, -20.0, h + 80.0]], 12.0);
            tap.extend(rbar(&[[0.0, -20.0, h + 80.0], [0.0, -110.0, h + 80.0]], 9.0));
            add(&mut parts, R_TAP, FIT, tap);
            outline(&mut plan, outer, 0.18);
            poly(&mut plan, ellipse(0.0, cy, rx - 60.0, ry - 60.0, 40), true, 0.13);
            tap_plan(&mut plan, pt(0.0, -20.0), 12.0);
        }
        // Urinal
        10 => {
            let top = URINAL_HUNG + h;
            let depth = d - 30.0;
            let outer = half_ellipse(0.0, -30.0, w / 2.0, depth, 24);
            let inner = half_ellipse(0.0, -70.0, w / 2.0 - 40.0, depth - 80.0, 24);
            add(&mut parts, R_BACK_PLATE, BODY, boxed(-w / 2.0, -30.0, URINAL_HUNG, w / 2.0, 0.0, top));
            add(&mut parts, R_BOWL, BODY, lofted(&[(URINAL_HUNG, half_ellipse(0.0, -30.0, 100.0, 150.0, 24)), (URINAL_HUNG + 160.0, outer.clone()), (top - 120.0, outer.clone())]));
            add(&mut parts, R_RIM, BODY, prism(&outer, top - 120.0, top, &[inner.clone()]));
            add(&mut parts, R_FLUSH_PIPE, FIT, rbar(&[[0.0, -15.0, top], [0.0, -15.0, top + 150.0]], 10.0));
            outline(&mut plan, vec![pt(-w / 2.0, -30.0), pt(w / 2.0, -30.0), pt(w / 2.0, 0.0), pt(-w / 2.0, 0.0)], 0.18);
            outline(&mut plan, outer, 0.18);
            poly(&mut plan, inner, true, 0.13);
        }
        _ => {}
    }
    (parts, plan)
}

/** A circle of the plan at 0 to 360 degrees (planArc with the default start and sweep). */
fn circle_op(plan: &mut Vec<PlanOp>, center: P, radius: f64, weight: f64) {
    plan.push(PlanOp::Circle { center, radius, weight });
}

/** The numbers of the module's input, checked: the Type's index, the three sizes and handedness, all finite. */
fn read_in(input: &Value) -> Result<Vec<f64>, String> {
    let a = input.at(0).nums().ok_or_else(|| to_typescript("the fixture's numbers are a list of numbers"))?.to_vec();
    if a.len() != 5 || a.iter().any(|x| !x.is_finite()) {
        return Err(to_typescript("the fixture's numbers are not all finite"));
    }
    Ok(a)
}

fn plan_value(o: &PlanOp) -> Value {
    match o {
        PlanOp::Poly { pts, closed, weight } => {
            let flat: Vec<f64> = pts.iter().flat_map(|p| [p.x, p.y]).collect();
            Value::from(Obj::new().set("op", 0.0).set("pts", Value::Nums(flat)).set("closed", Value::Bool(*closed)).set("weight", *weight))
        }
        PlanOp::Circle { center, radius, weight } => Value::from(Obj::new().set("op", 2.0).set("pts", Value::Nums(vec![center.x, center.y])).set("radius", *radius).set("weight", *weight)),
    }
}

/** sanitary(numbers): the fixture's parts and plan, in one call. */
fn sanitary(a: &[f64]) -> Result<Value, String> {
    let t = a[0];
    if t.fract() != 0.0 || !(-1.0..=10.0).contains(&t) {
        return Err(to_typescript("a sanitary Type is not one it builds"));
    }
    let (parts, plan) = build(t as i32, a[1], a[2], a[3], a[4] != 0.0);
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
    let plan_v: Vec<Value> = plan.iter().map(plan_value).collect();
    Ok(Value::from(
        Obj::new()
            .set("parts", Value::Nums(parts_nums))
            .set("faceLens", Value::Nums(face_lens))
            .set("coords", Value::F64s(coords))
            .set("plan", Value::Arr(plan_v)),
    ))
}

/** The module's operations: op 1 is sanitary(numbers). */
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => sanitary(&read_in(input)?),
        _ => Err(format!("no operation {own}")),
    }
}
