//! furnitureShapes.ts's furnitureGeometryTs, step for step (the same float operations in the same order as the
//! TypeScript): op 2401 furniture(numbers). The numbers are one flat Float64Array in the order furnitureNumbers writes them:
//! the Type's index, the width, depth and height (already resolved to the usual sizes by the TypeScript), and the seats. The
//! piece is built in one call: its parts (the solids of one role and material, in the order the TypeScript merges them) and
//! its plan (outlines, lines and the mark's text, which the TypeScript adds). The materials and roles are numbers the
//! TypeScript reads back (FURNITURE_ROLES; 0 frame, 1 fabric, 2 handle, 3 "Paint White", 4 "Painted Timber Black"). A
//! chair Type whose seats are not a whole number from 0 to 64 is handed to the TypeScript, as is any non-finite input.
//!
//! The solids are kit.ts's (crate::kit), copied; the piece's maths is furnitureShapes.ts's.

use crate::kit::{boxed, circle_ring, cylinder, moved, rect_ring, rot, round_bar, turned, Face, P};
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};
use std::f64::consts::PI;

const WALL: f64 = 18.0;
const FRONT_IN: f64 = 14.0;
const TUCK: f64 = 30.0;
const CHAIR_W: f64 = 450.0;
const CHAIR_D: f64 = 500.0;
const CHAIR_H: f64 = 850.0;

/** The materials: the frame, the fabric and the handle (the labels the TypeScript gives), then the two fixed ones. */
const M_FRAME: u8 = 0;
const M_FABRIC: u8 = 1;
const M_HANDLE: u8 = 2;
const M_WHITE: u8 = 3;
const M_BLACK: u8 = 4;

/** The roles, in FURNITURE_ROLES' order. */
const R_CHAIR_LEG: u8 = 0;
const R_CHAIR_SEAT: u8 = 1;
const R_CHAIR_BACK: u8 = 2;
const R_HEADBOARD: u8 = 3;
const R_BASE: u8 = 4;
const R_FOOT: u8 = 5;
const R_MATTRESS: u8 = 6;
const R_PILLOW: u8 = 7;
const R_DUVET: u8 = 8;
const R_POST: u8 = 9;
const R_BED_BASE: u8 = 10;
const R_GUARD_RAIL: u8 = 11;
const R_LADDER: u8 = 12;
const R_LEG: u8 = 13;
const R_ARM: u8 = 14;
const R_BACK: u8 = 15;
const R_SEAT_CUSHION: u8 = 16;
const R_BACK_CUSHION: u8 = 17;
const R_TABLE_TOP: u8 = 18;
const R_TABLE_LEG: u8 = 19;
const R_PEDESTAL: u8 = 20;
const R_DESK_TOP: u8 = 21;
const R_SIDE_PANEL: u8 = 22;
const R_MODESTY_PANEL: u8 = 23;
const R_DRAWER_UNIT: u8 = 24;
const R_DRAWER_FRONT: u8 = 25;
const R_KNOB: u8 = 26;
const R_HANDLE: u8 = 27;
const R_SIDE: u8 = 28;
const R_PLINTH: u8 = 29;
const R_BOTTOM: u8 = 30;
const R_TOP: u8 = 31;
const R_DOOR: u8 = 32;
const R_SHELF: u8 = 33;
const R_BASE_BOARD: u8 = 34;
const R_RUG: u8 = 35;
const R_TV_FOOT: u8 = 36;
const R_TV_SCREEN: u8 = 37;

/** A plan op: a polygon (closed or open, with its fill's code or -1 for none) or a line. */
#[derive(Clone)]
enum Op {
    Poly { pts: Vec<P>, closed: bool, weight: f64, fill: i32, opacity: f64 },
    Line { a: P, b: P, weight: f64 },
}

impl Op {
    /** furnitureShapes' mapShape: the points moved by `f`. */
    fn mapped(&self, f: &dyn Fn(P) -> P) -> Op {
        match self {
            Op::Poly { pts, closed, weight, fill, opacity } => Op::Poly { pts: pts.iter().map(|&p| f(p)).collect(), closed: *closed, weight: *weight, fill: *fill, opacity: *opacity },
            Op::Line { a, b, weight } => Op::Line { a: f(*a), b: f(*b), weight: *weight },
        }
    }
}

/** furnitureShapes' Drawing: the solids by role and material (in the order first given), and the plan. */
struct Drawing {
    parts: Vec<(u8, u8, Vec<Face>)>,
    plan: Vec<Op>,
}

impl Drawing {
    fn new() -> Drawing {
        Drawing { parts: Vec::new(), plan: Vec::new() }
    }

    /** Adds faces to the part of this role and material (made when first given). */
    fn part(&mut self, role: u8, mat: u8, faces: Vec<Face>) {
        if faces.is_empty() {
            return;
        }
        if let Some(p) = self.parts.iter_mut().find(|p| p.0 == role && p.1 == mat) {
            p.2.extend(faces);
        } else {
            self.parts.push((role, mat, faces));
        }
    }

    /** Another drawing turned `deg` counter-clockwise about the origin and moved to `at`. */
    fn place(&mut self, from: &Drawing, deg: f64, at: P) {
        for (role, mat, faces) in &from.parts {
            let f = moved(&turned(faces, deg), at.x, at.y, 0.0);
            self.part(*role, *mat, f);
        }
        for op in &from.plan {
            let moved_op = op.mapped(&|q: P| {
                let r = rot(q, deg);
                P { x: r.x + at.x, y: r.y + at.y }
            });
            self.plan.push(moved_op);
        }
    }

    /** A closed outline with no fill. */
    fn poly(&mut self, pts: Vec<P>, weight: f64) {
        self.plan.push(Op::Poly { pts, closed: true, weight, fill: -1, opacity: 0.0 });
    }

    /** A closed outline filled with the material `fill` (M_FRAME or M_FABRIC) at `opacity`. */
    fn filled(&mut self, pts: Vec<P>, weight: f64, fill: u8, opacity: f64) {
        self.plan.push(Op::Poly { pts, closed: true, weight, fill: fill as i32, opacity });
    }

    fn line(&mut self, a: P, b: P, weight: f64) {
        self.plan.push(Op::Line { a, b, weight });
    }
}

/** The materials a piece is built of (its frame, fabric and handle codes). */
#[derive(Clone, Copy)]
struct Mats {
    frame: u8,
    fabric: u8,
    handle: u8,
}

const MATS: Mats = Mats { frame: M_FRAME, fabric: M_FABRIC, handle: M_HANDLE };

fn pt(x: f64, y: f64) -> P {
    P { x, y }
}

fn scale(a: P, k: f64) -> P {
    P { x: a.x * k, y: a.y * k }
}

fn sub(a: P, b: P) -> P {
    P { x: a.x - b.x, y: a.y - b.y }
}

/** furnitureShapes' turnFor: the turn (degrees) that makes a piece's front face `f`. */
fn turn_for(f: P) -> f64 {
    (js::atan2(f.x, -f.y) * 180.0) / PI
}

/** A chair whose seat front is at `front` and which faces `f` (the way the table is from it). */
fn chair_at(dr: &mut Drawing, m: &Mats, front: P, f: P) {
    let c = chair_drawing(m, CHAIR_W, CHAIR_D, CHAIR_H);
    dr.place(&c, turn_for(f), sub(front, scale(f, CHAIR_D)));
}

/** A chair in its own frame: back at y 0, front at -d, seat at 450, back to h. */
fn chair_drawing(m: &Mats, w: f64, d: f64, h: f64) -> Drawing {
    let mut c = Drawing::new();
    let leg = 35.0;
    for sx in [-1.0, 1.0] {
        let x = sx * (w / 2.0 - leg / 2.0);
        c.part(R_CHAIR_LEG, m.frame, boxed(x - leg / 2.0, -leg, 0.0, x + leg / 2.0, 0.0, 410.0));
        c.part(R_CHAIR_LEG, m.frame, boxed(x - leg / 2.0, -d, 0.0, x + leg / 2.0, -d + leg, 410.0));
    }
    c.part(R_CHAIR_SEAT, m.fabric, boxed(-w / 2.0, -d, 410.0, w / 2.0, 0.0, 450.0));
    for sx in [-1.0, 1.0] {
        let x = sx * (w / 2.0 - leg / 2.0);
        c.part(R_CHAIR_BACK, m.frame, boxed(x - leg / 2.0, -leg, 450.0, x + leg / 2.0, 0.0, h - leg));
    }
    c.part(R_CHAIR_BACK, m.frame, boxed(-w / 2.0, -leg, h - leg, w / 2.0, 0.0, h));
    c.poly(rect_ring(-w / 2.0, -d, w / 2.0, -leg), 0.18);
    c.poly(rect_ring(-w / 2.0, -leg, w / 2.0, 0.0), 0.35);
    c
}

/** A knob standing out of a front (at y `face`) at height `z`, centred on `x`, reaching to the front. */
fn knob(dr: &mut Drawing, m: &Mats, x: f64, z: f64, face: f64) {
    dr.part(R_KNOB, m.handle, round_bar(&[[x, face - FRONT_IN, z], [x, face, z]], 8.0, 8));
}

/** A bar handle standing out of a door's front (at y `face`), from height z0 to z1, its bar reaching to the front. */
fn handle(dr: &mut Drawing, m: &Mats, x: f64, face: f64, z0: f64, z1: f64) {
    let yb = face - 7.0;
    dr.part(R_HANDLE, m.handle, round_bar(&[[x, yb, z0], [x, yb, z1]], 7.0, 8));
    for z in [z0, z1] {
        dr.part(R_HANDLE, m.handle, boxed(x - 6.0, yb, z - 6.0, x + 6.0, face, z + 6.0));
    }
}

/** Four legs standing under a carcass, set in 30 mm from its corners, up to `top`. */
fn carcass_legs(dr: &mut Drawing, m: &Mats, w: f64, d: f64, leg: f64, top: f64) {
    for sx in [-1.0, 1.0] {
        for y in [-30.0, -d + 30.0] {
            let x = sx * (w / 2.0 - 30.0);
            dr.part(R_LEG, m.frame, boxed(x - leg / 2.0, y - leg / 2.0, 0.0, x + leg / 2.0, y + leg / 2.0, top));
        }
    }
}

fn bed(dr: &mut Drawing, m: &Mats, w: f64, d: f64, h: f64, pillows: u32) {
    let hb = 60.0;
    let head_h = 1100.0;
    let matt_t = js::min(200.0, h * 0.45);
    let base_t = js::min(150.0, h * 0.3);
    let m_top = h;
    let m_bot = h - matt_t;
    let b_top = m_bot;
    let b_bot = b_top - base_t;
    let hm = w / 2.0 - 50.0;
    dr.part(R_HEADBOARD, m.frame, boxed(-w / 2.0, -hb, 0.0, w / 2.0, 0.0, head_h));
    dr.part(R_BASE, m.frame, boxed(-w / 2.0, -d, b_bot, w / 2.0, -hb, b_top));
    for x in [-w / 2.0 + 40.0, w / 2.0 - 40.0] {
        for y in [-d + 40.0, -hb - 40.0] {
            dr.part(R_FOOT, m.frame, boxed(x - 40.0, y - 40.0, 0.0, x + 40.0, y + 40.0, b_bot));
        }
    }
    dr.part(R_MATTRESS, M_WHITE, boxed(-hm, -(d - 10.0), m_bot, hm, -hb, m_top));
    let pw = if pillows == 2 { hm - 30.0 } else { js::min(600.0, 2.0 * hm - 60.0) };
    let xs: Vec<f64> = if pillows == 2 { vec![-(pw / 2.0 + 10.0), pw / 2.0 + 10.0] } else { vec![0.0] };
    for &x in &xs {
        dr.part(R_PILLOW, m.fabric, boxed(x - pw / 2.0, -500.0, m_top, x + pw / 2.0, -100.0, m_top + 130.0));
    }
    // a duvet over the lower two thirds of the mattress, its head folded back
    let fold = -hb - (d - 10.0 - hb) / 3.0;
    dr.part(R_DUVET, m.fabric, boxed(-hm - 5.0, -d, m_top, hm + 5.0, fold, m_top + 30.0));

    dr.filled(rect_ring(-w / 2.0, -d, w / 2.0, 0.0), 0.18, M_FRAME, 0.15);
    dr.line(pt(-w / 2.0, -hb), pt(w / 2.0, -hb), 0.18);
    for &x in &xs {
        dr.poly(rect_ring(x - pw / 2.0, -500.0, x + pw / 2.0, -100.0), 0.13);
    }
    dr.poly(rect_ring(-hm - 5.0, -d, hm + 5.0, fold), 0.13);
    dr.line(pt(-hm - 5.0, fold), pt(hm + 5.0, fold), 0.13);
    dr.line(pt(hm + 5.0, fold), pt(hm - 145.0, fold + 150.0), 0.13);
}

fn bunk(dr: &mut Drawing, m: &Mats, w: f64, d: f64, h: f64) {
    let px = w / 2.0 - 40.0;
    let y_head = [-80.0, 0.0];
    let y_foot = [-d + 60.0, -d + 140.0];
    // four posts, the bed's frame stands between them
    for sx in [-1.0, 1.0] {
        for yy in [y_head, y_foot] {
            dr.part(R_POST, m.frame, boxed(sx * px - 40.0, yy[0], 0.0, sx * px + 40.0, yy[1], h));
        }
    }
    let inx = w / 2.0 - 80.0;
    let y0 = y_foot[1];
    let y1 = y_head[0];
    let low_top = 250.0;
    let u_top = h - 450.0;
    let deck_top = u_top - 200.0;
    let mut base = boxed(-inx, y0, 100.0, inx, y1, low_top);
    base.extend(boxed(-inx, y0, deck_top - 80.0, inx, y1, deck_top));
    dr.part(R_BED_BASE, m.frame, base);
    let mx = w / 2.0 - 90.0;
    let mut mattress = boxed(-mx, y0 + 10.0, low_top, mx, y1 - 10.0, low_top + 200.0);
    mattress.extend(boxed(-mx, y0 + 10.0, deck_top, mx, y1 - 10.0, u_top));
    dr.part(R_MATTRESS, M_WHITE, mattress);
    // a guard rail along the open side of the top bunk, fixed to the posts
    dr.part(R_GUARD_RAIL, m.frame, boxed(w / 2.0 - 70.0, y0, u_top + 100.0, w / 2.0 - 50.0, y1, u_top + 140.0));
    // a ladder at the foot, standing free beside the bed
    for sx in [-1.0, 1.0] {
        dr.part(R_LADDER, m.frame, boxed(sx * 150.0 - 20.0, -d, 0.0, sx * 150.0 + 20.0, -d + 24.0, 1020.0));
    }
    for z in [250.0, 500.0, 750.0, 1000.0] {
        dr.part(R_LADDER, m.frame, boxed(-130.0, -d, z - 12.0, 130.0, -d + 24.0, z + 12.0));
    }

    dr.filled(rect_ring(-w / 2.0, -d + 60.0, w / 2.0, 0.0), 0.18, M_FRAME, 0.15);
    for sx in [-1.0, 1.0] {
        for yy in [y_head, y_foot] {
            dr.filled(rect_ring(sx * px - 40.0, yy[0], sx * px + 40.0, yy[1]), 0.35, M_FRAME, 0.6);
        }
    }
    dr.poly(rect_ring(-170.0, -d, 170.0, -d + 24.0), 0.18);
}

/** An upholstered sofa or armchair: `n` seat cushions and as many back cushions. */
fn sofa(dr: &mut Drawing, m: &Mats, w: f64, d: f64, h: f64, n: usize) {
    let arm = 180.0;
    let back = 200.0;
    let base0 = 100.0;
    let base1 = 330.0;
    let seat = 430.0;
    let arm_top = h - 180.0;
    let back_top = h - 70.0;
    for sx in [-1.0, 1.0] {
        for y in [-60.0, -d + 60.0] {
            let x = sx * (w / 2.0 - 60.0);
            dr.part(R_LEG, m.frame, boxed(x - 25.0, y - 25.0, 0.0, x + 25.0, y + 25.0, base0));
        }
    }
    dr.part(R_BASE, m.fabric, boxed(-w / 2.0, -d, base0, w / 2.0, 0.0, base1));
    let mut arms = boxed(-w / 2.0, -d, base1, -w / 2.0 + arm, 0.0, arm_top);
    arms.extend(boxed(w / 2.0 - arm, -d, base1, w / 2.0, 0.0, arm_top));
    dr.part(R_ARM, m.fabric, arms);
    dr.part(R_BACK, m.fabric, boxed(-w / 2.0 + arm, -back, base1, w / 2.0 - arm, 0.0, h));
    let gap = if n > 1 { 4.0 } else { 0.0 };
    let cw = (w - 2.0 * arm - gap * (n as f64 - 1.0)) / n as f64;
    let mut cushions: Vec<(f64, f64)> = Vec::new();
    for i in 0..n {
        let a = -w / 2.0 + arm + i as f64 * (cw + gap);
        cushions.push((a, a + cw));
    }
    let mut seats = Vec::new();
    for &(a, b) in &cushions {
        seats.extend(boxed(a, -d, base1, b, -back, seat));
    }
    dr.part(R_SEAT_CUSHION, m.fabric, seats);
    let mut backs = Vec::new();
    for &(a, b) in &cushions {
        backs.extend(boxed(a, -back - 150.0, seat, b, -back, back_top));
    }
    dr.part(R_BACK_CUSHION, m.fabric, backs);

    dr.filled(rect_ring(-w / 2.0, -d, w / 2.0, 0.0), 0.18, M_FABRIC, 0.15);
    for sx in [-1.0, 1.0] {
        dr.line(pt(sx * (w / 2.0 - arm), -d), pt(sx * (w / 2.0 - arm), 0.0), 0.13);
    }
    dr.line(pt(-(w / 2.0 - arm), -back), pt(w / 2.0 - arm, -back), 0.13);
    for &(a, _) in cushions.iter().skip(1) {
        dr.line(pt(a - gap / 2.0, -d), pt(a - gap / 2.0, -back), 0.13);
    }
}

/** An L of two runs and a corner: the main run along the back, its return coming forward on the right. */
fn corner_sofa(dr: &mut Drawing, m: &Mats, big_w: f64, big_d: f64, big_h: f64) {
    let mm = 900.0;
    let a = 200.0;
    let r = 180.0;
    let base0 = 100.0;
    let base1 = 330.0;
    let seat = 430.0;
    let arm = big_h - 180.0;
    let back_top = big_h - 70.0;
    let x_l = -big_w / 2.0;
    let x_r = big_w / 2.0;
    let x_i = big_w / 2.0 - mm;
    let x_e = x_r - a;
    let mid = (x_l + r + x_e) / 2.0;
    for (x, y) in [(x_l + 60.0, -60.0), (x_l + 60.0, -mm + 60.0), (x_r - 60.0, -60.0), (x_r - 60.0, -big_d + 60.0), (x_i + 60.0, -big_d + 60.0)] {
        dr.part(R_LEG, m.frame, boxed(x - 25.0, y - 25.0, 0.0, x + 25.0, y + 25.0, base0));
    }
    let mut base = boxed(x_l, -mm, base0, x_i, 0.0, base1);
    base.extend(boxed(x_i, -mm, base0, x_r, 0.0, base1));
    base.extend(boxed(x_i, -big_d, base0, x_r, -mm, base1));
    dr.part(R_BASE, m.fabric, base);
    let mut back = boxed(x_l + r, -a, base1, x_e, 0.0, big_h);
    back.extend(boxed(x_e, -big_d, base1, x_r, 0.0, big_h));
    dr.part(R_BACK, m.fabric, back);
    let mut arms = boxed(x_l, -mm, base1, x_l + r, 0.0, arm);
    arms.extend(boxed(x_i, -big_d + r, base1, x_i + r, -mm, arm));
    arms.extend(boxed(x_i, -big_d, base1, x_e, -big_d + r, arm));
    dr.part(R_ARM, m.fabric, arms);
    let runs = [(x_l + r, mid - 2.0), (mid + 2.0, x_e)];
    let mut seats = Vec::new();
    for &(p, q) in &runs {
        seats.extend(boxed(p, -mm, base1, q, -a, seat));
    }
    seats.extend(boxed(x_i + r, -big_d + r, base1, x_e, -mm, seat));
    dr.part(R_SEAT_CUSHION, m.fabric, seats);
    let mut backs = Vec::new();
    for &(p, q) in &runs {
        backs.extend(boxed(p, -a - 150.0, seat, q, -a, back_top));
    }
    backs.extend(boxed(x_e - 150.0, -big_d + r, seat, x_e, -a - 150.0, back_top));
    dr.part(R_BACK_CUSHION, m.fabric, backs);

    dr.filled(vec![pt(x_l, 0.0), pt(x_r, 0.0), pt(x_r, -big_d), pt(x_i, -big_d), pt(x_i, -mm), pt(x_l, -mm)], 0.18, M_FABRIC, 0.15);
    dr.line(pt(x_l + r, -mm), pt(x_l + r, 0.0), 0.13);
    dr.line(pt(x_l + r, -a), pt(x_e, -a), 0.13);
    dr.line(pt(x_e, 0.0), pt(x_e, -big_d), 0.13);
    dr.line(pt(x_i + r, -big_d + r), pt(x_i + r, -mm), 0.13);
    dr.line(pt(x_i + r, -big_d + r), pt(x_e, -big_d + r), 0.13);
    dr.line(pt(x_i + r, -mm), pt(x_e, -mm), 0.13);
    dr.line(pt(mid, -mm), pt(mid, -a), 0.13);
}

/** A table's top (30 thick, its top at h) on four legs set in 60 mm from its edges, centred on the origin. */
fn table(dr: &mut Drawing, m: &Mats, w: f64, d: f64, h: f64, leg: f64) {
    dr.part(R_TABLE_TOP, m.frame, boxed(-w / 2.0, -d / 2.0, h - 30.0, w / 2.0, d / 2.0, h));
    let cx = w / 2.0 - 60.0 - leg / 2.0;
    let cy = d / 2.0 - 60.0 - leg / 2.0;
    for sx in [-1.0, 1.0] {
        for sy in [-1.0, 1.0] {
            dr.part(R_TABLE_LEG, m.frame, boxed(sx * cx - leg / 2.0, sy * cy - leg / 2.0, 0.0, sx * cx + leg / 2.0, sy * cy + leg / 2.0, h - 30.0));
        }
    }
    dr.filled(rect_ring(-w / 2.0, -d / 2.0, w / 2.0, d / 2.0), 0.18, M_FRAME, 0.15);
}

/** seatCounts: the chairs along the long sides, and at the head and the tail. */
fn seat_counts(seats: f64) -> (f64, f64, f64) {
    let per_side = if seats >= 8.0 { ((seats - 2.0) / 2.0).floor() } else { (seats / 2.0).floor() };
    let ends = seats - 2.0 * per_side;
    (per_side, (ends / 2.0).ceil(), (ends / 2.0).floor())
}

/** The positions of `n` chairs spread evenly along a side of length `len` (none when n is not positive). */
fn spread(len: f64, n: f64) -> Vec<f64> {
    let mut out = Vec::new();
    let mut i = 0.0;
    while i < n {
        out.push(-len / 2.0 + (len * (i + 0.5)) / n);
        i += 1.0;
    }
    out
}

/** Chairs tucked round a rectangular table: an even number along the long sides, and the rest at the ends. */
fn dining_chairs(dr: &mut Drawing, m: &Mats, w: f64, d: f64, seats: f64) {
    let (per_side, head, tail) = seat_counts(seats);
    for x in spread(w, per_side) {
        chair_at(dr, m, pt(x, d / 2.0 - TUCK), pt(0.0, -1.0));
        chair_at(dr, m, pt(x, -d / 2.0 + TUCK), pt(0.0, 1.0));
    }
    for y in spread(d, head) {
        chair_at(dr, m, pt(-w / 2.0 + TUCK, y), pt(1.0, 0.0));
    }
    for y in spread(d, tail) {
        chair_at(dr, m, pt(w / 2.0 - TUCK, y), pt(-1.0, 0.0));
    }
}

/** A round table's chairs, evenly round it, each facing the centre. */
fn round_chairs(dr: &mut Drawing, m: &Mats, dia: f64, seats: f64) {
    let rf = dia / 2.0 - TUCK;
    let mut k = 0.0;
    while k < seats {
        let a = (2.0 * PI * k) / seats;
        let u = pt(js::cos(a), js::sin(a));
        chair_at(dr, m, scale(u, rf), scale(u, -1.0));
        k += 1.0;
    }
}

fn round_table(dr: &mut Drawing, m: &Mats, dia: f64, h: f64) {
    let r = dia / 2.0;
    dr.part(R_TABLE_TOP, m.frame, cylinder(pt(0.0, 0.0), r, h - 30.0, h, 48.0));
    dr.part(R_PEDESTAL, m.frame, cylinder(pt(0.0, 0.0), 60.0, 30.0, h - 30.0, 24.0));
    dr.part(R_FOOT, m.frame, cylinder(pt(0.0, 0.0), r / 2.0, 0.0, 30.0, 36.0));
    dr.filled(circle_ring(pt(0.0, 0.0), r, 48.0), 0.18, M_FRAME, 0.15);
}

fn desk(dr: &mut Drawing, m: &Mats, w: f64, d: f64, h: f64) {
    let t = WALL;
    dr.part(R_DESK_TOP, m.frame, boxed(-w / 2.0, -d, h - 30.0, w / 2.0, 0.0, h));
    let mut panels = boxed(-w / 2.0, -d, 0.0, -w / 2.0 + t, 0.0, h - 30.0);
    panels.extend(boxed(w / 2.0 - t, -d, 0.0, w / 2.0, 0.0, h - 30.0));
    dr.part(R_SIDE_PANEL, m.frame, panels);
    dr.part(R_MODESTY_PANEL, m.frame, boxed(-w / 2.0 + t, -60.0, 150.0, w / 2.0 - t, -42.0, h - 30.0));
    // a drawer unit under the right side, with three drawers
    let px0 = w / 2.0 - t - 400.0;
    let px1 = w / 2.0 - t;
    dr.part(R_DRAWER_UNIT, m.frame, boxed(px0, -d + 58.0, 0.0, px1, -60.0, h - 30.0));
    let f = (h - 42.0) / 3.0;
    for i in 0..3 {
        let z0 = 3.0 + i as f64 * (f + 3.0);
        dr.part(R_DRAWER_FRONT, m.frame, boxed(px0 + 2.0, -d + 40.0, z0, px1 - 2.0, -d + 58.0, z0 + f));
        knob(dr, m, (px0 + px1) / 2.0, z0 + f / 2.0, -d + 40.0);
    }
    dr.filled(rect_ring(-w / 2.0, -d, w / 2.0, 0.0), 0.18, M_FRAME, 0.15);
}

fn wardrobe(dr: &mut Drawing, m: &Mats, w: f64, d: f64, h: f64) {
    let t = WALL;
    let c = -d + 16.0; // the carcass's front
    let f = -d + FRONT_IN; // the doors' front
    let mut sides = boxed(-w / 2.0, c, 0.0, -w / 2.0 + t, 0.0, h);
    sides.extend(boxed(w / 2.0 - t, c, 0.0, w / 2.0, 0.0, h));
    dr.part(R_SIDE, m.frame, sides);
    dr.part(R_PLINTH, m.frame, boxed(-w / 2.0 + t, c + 50.0, 0.0, w / 2.0 - t, 0.0, 100.0));
    dr.part(R_BOTTOM, m.frame, boxed(-w / 2.0 + t, c, 100.0, w / 2.0 - t, -6.0, 118.0));
    dr.part(R_TOP, m.frame, boxed(-w / 2.0 + t, c, h - t, w / 2.0 - t, 0.0, h));
    dr.part(R_BACK, m.frame, boxed(-w / 2.0 + t, -6.0, 118.0, w / 2.0 - t, 0.0, h - t));
    // two doors, 2 mm proud of the carcass, 3 mm apart
    let z0 = 119.5;
    let z1 = h - t - 1.5;
    let mut doors = boxed(-w / 2.0 + t + 1.5, f, z0, -1.5, f + 18.0, z1);
    doors.extend(boxed(1.5, f, z0, w / 2.0 - t - 1.5, f + 18.0, z1));
    dr.part(R_DOOR, m.frame, doors);
    handle(dr, m, -45.0, f, h / 2.0 - 100.0, h / 2.0 + 100.0);
    handle(dr, m, 45.0, f, h / 2.0 - 100.0, h / 2.0 + 100.0);
    dr.filled(rect_ring(-w / 2.0, -d, w / 2.0, 0.0), 0.18, M_FRAME, 0.15);
    dr.line(pt(-w / 2.0, -d), pt(w / 2.0, 0.0), 0.13);
    dr.line(pt(-w / 2.0, 0.0), pt(w / 2.0, -d), 0.13);
}

fn chest(dr: &mut Drawing, m: &Mats, w: f64, d: f64, h: f64) {
    let t = WALL;
    let c = -d + 16.0;
    let f = -d + FRONT_IN;
    let mut sides = boxed(-w / 2.0, c, 0.0, -w / 2.0 + t, 0.0, h);
    sides.extend(boxed(w / 2.0 - t, c, 0.0, w / 2.0, 0.0, h));
    dr.part(R_SIDE, m.frame, sides);
    dr.part(R_TOP, m.frame, boxed(-w / 2.0 + t, c, h - t, w / 2.0 - t, 0.0, h));
    dr.part(R_BASE_BOARD, m.frame, boxed(-w / 2.0 + t, c, 0.0, w / 2.0 - t, 0.0, t));
    dr.part(R_BACK, m.frame, boxed(-w / 2.0 + t, -6.0, t, w / 2.0 - t, 0.0, h - t));
    let f4 = (h - 36.0 - 5.0 * 3.0) / 4.0;
    for i in 0..4 {
        let z0 = t + 3.0 + i as f64 * (f4 + 3.0);
        dr.part(R_DRAWER_FRONT, m.frame, boxed(-w / 2.0 + t + 1.5, f, z0, w / 2.0 - t - 1.5, f + 18.0, z0 + f4));
        knob(dr, m, 0.0, z0 + f4 / 2.0, f);
    }
    dr.filled(rect_ring(-w / 2.0, -d, w / 2.0, 0.0), 0.18, M_FRAME, 0.15);
}

fn bookcase(dr: &mut Drawing, m: &Mats, w: f64, d: f64, h: f64) {
    let t = WALL;
    let mut sides = boxed(-w / 2.0, -d, 0.0, -w / 2.0 + t, 0.0, h);
    sides.extend(boxed(w / 2.0 - t, -d, 0.0, w / 2.0, 0.0, h));
    dr.part(R_SIDE, m.frame, sides);
    dr.part(R_TOP, m.frame, boxed(-w / 2.0 + t, -d, h - t, w / 2.0 - t, 0.0, h));
    dr.part(R_BOTTOM, m.frame, boxed(-w / 2.0 + t, -d, 0.0, w / 2.0 - t, 0.0, t));
    dr.part(R_BACK, m.frame, boxed(-w / 2.0 + t, -6.0, t, w / 2.0 - t, 0.0, h - t));
    let inner = h - 2.0 * t;
    let mut shelves = Vec::new();
    for k in 0..4 {
        let z = t + ((k as f64 + 1.0) * inner) / 5.0;
        shelves.extend(boxed(-w / 2.0 + t, -d, z - 9.0, w / 2.0 - t, -6.0, z + 9.0));
    }
    dr.part(R_SHELF, m.frame, shelves);
    dr.filled(rect_ring(-w / 2.0, -d, w / 2.0, 0.0), 0.18, M_FRAME, 0.15);
    dr.line(pt(-w / 2.0, -d), pt(w / 2.0, 0.0), 0.13);
    dr.line(pt(-w / 2.0, 0.0), pt(w / 2.0, -d), 0.13);
}

/** The carcass of a low cabinet on four legs: sides, top, a base board and a back. */
fn low_carcass(dr: &mut Drawing, m: &Mats, w: f64, d: f64, h: f64) {
    let t = WALL;
    let c = -d + 16.0;
    carcass_legs(dr, m, w, d, 40.0, 60.0);
    let mut sides = boxed(-w / 2.0, c, 60.0, -w / 2.0 + t, 0.0, h - t);
    sides.extend(boxed(w / 2.0 - t, c, 60.0, w / 2.0, 0.0, h - t));
    dr.part(R_SIDE, m.frame, sides);
    dr.part(R_TOP, m.frame, boxed(-w / 2.0, c, h - t, w / 2.0, 0.0, h));
    dr.part(R_BASE_BOARD, m.frame, boxed(-w / 2.0 + t, c, 60.0, w / 2.0 - t, -6.0, 78.0));
    dr.part(R_BACK, m.frame, boxed(-w / 2.0 + t, -6.0, 78.0, w / 2.0 - t, 0.0, h - t));
}

fn bedside(dr: &mut Drawing, m: &Mats, w: f64, d: f64, h: f64) {
    low_carcass(dr, m, w, d, h);
    let z0 = 81.0;
    let z1 = h - WALL - 3.0;
    let f = -d + FRONT_IN;
    dr.part(R_DRAWER_FRONT, m.frame, boxed(-w / 2.0 + WALL + 1.5, f, z0, w / 2.0 - WALL - 1.5, f + 18.0, z1));
    knob(dr, m, 0.0, (z0 + z1) / 2.0, f);
    dr.filled(rect_ring(-w / 2.0, -d, w / 2.0, 0.0), 0.18, M_FRAME, 0.15);
}

fn tv_unit(dr: &mut Drawing, m: &Mats, w: f64, d: f64, h: f64) {
    let t = WALL;
    low_carcass(dr, m, w, d, h);
    let z0 = 81.0;
    let z1 = h - t - 3.0;
    let f = -d + FRONT_IN;
    let mut doors = boxed(-w / 2.0 + t + 1.5, f, z0, -1.5, f + 18.0, z1);
    doors.extend(boxed(1.5, f, z0, w / 2.0 - t - 1.5, f + 18.0, z1));
    dr.part(R_DOOR, m.frame, doors);
    knob(dr, m, -40.0, (z0 + z1) / 2.0, f);
    knob(dr, m, 40.0, (z0 + z1) / 2.0, f);
    // a thin TV on a small foot, black, near the middle of the unit
    let tv_w = js::min(1250.0, 0.8 * w);
    let yc = -d / 2.0;
    dr.part(R_TV_FOOT, M_BLACK, boxed(-150.0, yc - 60.0, h, 150.0, yc + 60.0, h + 20.0));
    dr.part(R_TV_SCREEN, M_BLACK, boxed(-tv_w / 2.0, yc - 15.0, h + 20.0, tv_w / 2.0, yc + 15.0, h + 740.0));
    dr.filled(rect_ring(-w / 2.0, -d, w / 2.0, 0.0), 0.18, M_FRAME, 0.15);
    dr.poly(rect_ring(-tv_w / 2.0, yc - 15.0, tv_w / 2.0, yc + 15.0), 0.18);
}

fn rug(dr: &mut Drawing, m: &Mats, w: f64, d: f64, h: f64) {
    dr.part(R_RUG, m.fabric, boxed(-w / 2.0, -d / 2.0, 0.0, w / 2.0, d / 2.0, h));
    dr.filled(rect_ring(-w / 2.0, -d / 2.0, w / 2.0, d / 2.0), 0.18, M_FABRIC, 0.15);
    dr.poly(rect_ring(-w / 2.0 + 100.0, -d / 2.0 + 100.0, w / 2.0 - 100.0, d / 2.0 - 100.0), 0.13);
}

/** The piece's drawing for a Type's index (furnitureShapes' switch; an unknown index is the default bed). */
fn build(t: usize, w: f64, d: f64, h: f64, seats: f64) -> Drawing {
    let m = MATS;
    let mut dr = Drawing::new();
    match t {
        0 => bed(&mut dr, &m, w, d, h, 2),
        1 => bed(&mut dr, &m, w, d, h, 1),
        2 => bunk(&mut dr, &m, w, d, h),
        3 => sofa(&mut dr, &m, w, d, h, 3),
        4 => corner_sofa(&mut dr, &m, w, d, h),
        5 => sofa(&mut dr, &m, w, d, h, 1),
        6 => table(&mut dr, &m, w, d, h, 60.0),
        7 => {
            table(&mut dr, &m, w, d, h, 60.0);
            dining_chairs(&mut dr, &m, w, d, seats);
        }
        8 => {
            round_table(&mut dr, &m, w, h);
            round_chairs(&mut dr, &m, w, seats);
        }
        9 => table(&mut dr, &m, w, d, h, 50.0),
        10 => desk(&mut dr, &m, w, d, h),
        11 => {
            desk(&mut dr, &m, w, d, h);
            chair_at(&mut dr, &m, pt(0.0, -d + 150.0), pt(0.0, 1.0));
        }
        12 => {
            let c = chair_drawing(&m, w, d, h);
            dr.place(&c, 0.0, pt(0.0, 0.0));
        }
        13 => wardrobe(&mut dr, &m, w, d, h),
        14 => chest(&mut dr, &m, w, d, h),
        15 => bookcase(&mut dr, &m, w, d, h),
        16 => bedside(&mut dr, &m, w, d, h),
        17 => tv_unit(&mut dr, &m, w, d, h),
        18 => rug(&mut dr, &m, w, d, h),
        _ => bed(&mut dr, &m, w, d, h, 2),
    }
    dr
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
    }
}

/** furniture(numbers): the piece's parts and plan, or the TypeScript's hand-off. */
fn furniture(a: &[f64]) -> Result<Value, String> {
    let t = a[0] as usize;
    let dr = build(t, a[1], a[2], a[3], a[4]);
    let mut parts_nums: Vec<f64> = Vec::new();
    let mut face_lens: Vec<f64> = Vec::new();
    let mut coords: Vec<f64> = Vec::new();
    for (role, mat, faces) in &dr.parts {
        parts_nums.extend([*role as f64, *mat as f64, faces.len() as f64]);
        for f in faces {
            face_lens.push(f.len() as f64);
            coords.extend_from_slice(f);
        }
    }
    let plan_v: Vec<Value> = dr.plan.iter().map(plan_value).collect();
    Ok(Value::from(
        Obj::new()
            .set("parts", Value::Nums(parts_nums))
            .set("faceLens", Value::Nums(face_lens))
            .set("coords", Value::F64s(coords))
            .set("plan", Value::Arr(plan_v)),
    ))
}

fn read_in(input: &Value) -> Result<Vec<f64>, String> {
    let a = input.at(0).nums().ok_or_else(|| to_typescript("the furniture's numbers are a list of numbers"))?.to_vec();
    if a.len() != 5 || a.iter().any(|x| !x.is_finite()) {
        return Err(to_typescript("the furniture's numbers are not all finite"));
    }
    let t = a[0];
    if t.fract() != 0.0 || !(0.0..=18.0).contains(&t) {
        return Err(to_typescript("a furniture Type is not one it builds"));
    }
    // a table's chairs: whole seat counts only, bounded (the kind's problem keeps them from 2 to 12)
    let chairs = t == 7.0 || t == 8.0;
    if chairs && (a[4].fract() != 0.0 || !(0.0..=64.0).contains(&a[4])) {
        return Err(to_typescript("the seats are not a whole number the module builds"));
    }
    Ok(a)
}

/** The module's operations: op 1 is furniture(numbers). */
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // furniture(numbers)
        1 => furniture(&read_in(input)?),
        _ => Err(format!("no operation {own}")),
    }
}
