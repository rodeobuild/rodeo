//! ../../src/figure/geometry.ts's figureGeometry, whole and step for step. Module 17 (figure outlines), op 1701.
//!   1701 figureGeometry(view, pose, body, guides): view 0 front, 1 back, 2 side; pose 0 standing, 1 walking (the side
//!        view stands); body 0 woman, 1 man; guides 0 or 1. The answer is flat: the path count; then per path its closed
//!        (0 or 1), kind (0 line, 1 guide) and point count; then every path's x, y in order; then the landmarks' x, y in
//!        the order the TypeScript names them (21 for the front and back views, 27 for the side).
//! The curve and visible loops are module 15's (figure.rs). The builds, poses and profiles are geometry.ts's tables,
//! copied value for value. Math.sin, cos, atan2 and hypot are js:: (the engine's own).

use crate::figure::{curve, visible};
use rodeo_format::js;
use rodeo_format::Value;
use std::f64::consts::PI;

type P = [f64; 2];

/// the soles' height (SOLE in geometry.ts)
const SOLE: f64 = 7.5;
const ARM_ELBOW: usize = 2;
const ARM_WRIST: usize = 4;
const LEG_KNEE: usize = 4;
const LEG_ANKLE: usize = 8;

/// One build (BUILDS in geometry.ts), seen from the front, its right side (x > 0), standing.
struct Build {
    neck: f64,
    jaw_y: f64,
    trap: [P; 3],
    torso: [P; 6],
    bust_y: f64,
    waist: P,
    hip: P,
    crotch_y: f64,
    arm: [P; 8],
    arm_out: [f64; 8],
    arm_in: [f64; 8],
    leg: [P; 9],
    leg_out: [f64; 9],
    leg_in: [f64; 9],
    foot: f64,
    jaw: f64,
}

const WOMAN: Build = Build {
    neck: 0.19,
    jaw_y: 0.86,
    trap: [[0.19, 1.12], [0.42, 1.31], [0.76, 1.42]],
    torso: [[0.6, 1.88], [0.62, 2.08], [0.57, 2.45], [0.5, 2.75], [0.6, 3.15], [0.79, 3.6]],
    bust_y: 2.05,
    waist: [0.5, 2.75],
    hip: [0.79, 3.6],
    crotch_y: 3.78,
    arm: [[0.74, 1.6], [0.76, 2.2], [0.78, 2.78], [0.82, 3.1], [0.88, 3.68], [0.91, 3.95], [0.92, 4.25], [0.92, 4.42]],
    arm_out: [0.17, 0.165, 0.13, 0.155, 0.1, 0.13, 0.1, 0.07],
    arm_in: [0.17, 0.16, 0.13, 0.14, 0.1, 0.13, 0.1, 0.07],
    leg: [[0.4, 3.55], [0.39, 3.9], [0.35, 4.5], [0.3, 5.1], [0.28, 5.45], [0.27, 5.75], [0.26, 6.05], [0.24, 6.6], [0.22, 7.05]],
    leg_out: [0.39, 0.4, 0.36, 0.26, 0.21, 0.22, 0.25, 0.2, 0.11],
    leg_in: [0.4, 0.36, 0.29, 0.23, 0.2, 0.2, 0.21, 0.15, 0.09],
    foot: 1.0,
    jaw: 0.0,
};

const MAN: Build = Build {
    neck: 0.26,
    jaw_y: 0.88,
    trap: [[0.26, 1.15], [0.55, 1.32], [0.93, 1.42]],
    torso: [[0.74, 1.95], [0.75, 2.15], [0.68, 2.55], [0.6, 2.9], [0.64, 3.25], [0.72, 3.62]],
    bust_y: 2.0,
    waist: [0.6, 2.9],
    hip: [0.72, 3.62],
    crotch_y: 3.85,
    arm: [[0.9, 1.62], [0.92, 2.2], [0.92, 2.85], [0.95, 3.15], [0.98, 3.75], [1.0, 4.0], [1.01, 4.3], [1.01, 4.5]],
    arm_out: [0.21, 0.2, 0.15, 0.18, 0.12, 0.15, 0.12, 0.08],
    arm_in: [0.21, 0.19, 0.15, 0.16, 0.11, 0.15, 0.12, 0.08],
    leg: [[0.38, 3.6], [0.38, 3.95], [0.35, 4.55], [0.31, 5.15], [0.29, 5.45], [0.28, 5.75], [0.27, 6.05], [0.25, 6.6], [0.23, 7.05]],
    leg_out: [0.34, 0.38, 0.36, 0.28, 0.24, 0.25, 0.28, 0.22, 0.12],
    leg_in: [0.38, 0.36, 0.3, 0.25, 0.22, 0.22, 0.23, 0.17, 0.1],
    foot: 1.1,
    jaw: 0.03,
};

/// One profile (PROFILES in geometry.ts), the side view facing right.
struct Profile {
    back: [P; 17],
    foot: [P; 4],
    front: [P; 16],
    sh_b: P,
    sh_f: P,
    bu_b: P,
    bu_f: P,
    wa_b: P,
    wa_f: P,
    hi_b: P,
    hi_f: P,
    kn_b: P,
    kn_f: P,
    an_b: P,
    an_f: P,
    arm: [P; 8],
    arm_w: [f64; 8],
}

const PROFILE_WOMAN: Profile = Profile {
    back: [
        [-0.28, 0.86], [-0.2, 1.1], [-0.3, 1.42], [-0.46, 1.85], [-0.44, 2.3], [-0.38, 2.75], [-0.46, 3.1], [-0.6, 3.55], [-0.5, 3.95],
        [-0.4, 4.6], [-0.29, 5.2], [-0.21, 5.45], [-0.32, 5.95], [-0.24, 6.5], [-0.13, 7.0], [-0.2, 7.36], [-0.14, 7.5],
    ],
    foot: [[0.6, 7.5], [0.72, 7.47], [0.66, 7.38], [0.34, 7.2]],
    front: [
        [0.13, 7.0], [0.15, 6.4], [0.19, 5.9], [0.25, 5.45], [0.29, 5.1], [0.38, 4.5], [0.42, 4.0], [0.4, 3.6], [0.43, 3.2], [0.38, 2.75],
        [0.42, 2.35], [0.6, 2.05], [0.44, 1.72], [0.25, 1.42], [0.18, 1.2], [0.22, 0.98],
    ],
    sh_b: [-0.3, 1.45],
    sh_f: [0.26, 1.45],
    bu_b: [-0.46, 2.0],
    bu_f: [0.6, 2.05],
    wa_b: [-0.38, 2.75],
    wa_f: [0.38, 2.75],
    hi_b: [-0.6, 3.55],
    hi_f: [0.4, 3.6],
    kn_b: [-0.21, 5.45],
    kn_f: [0.25, 5.45],
    an_b: [-0.13, 7.0],
    an_f: [0.13, 7.0],
    arm: [[-0.04, 1.6], [-0.08, 2.2], [-0.08, 2.75], [-0.02, 3.2], [0.04, 3.68], [0.07, 3.95], [0.08, 4.25], [0.08, 4.42]],
    arm_w: [0.2, 0.16, 0.12, 0.13, 0.085, 0.11, 0.08, 0.06],
};

const PROFILE_MAN: Profile = Profile {
    back: [
        [-0.28, 0.88], [-0.22, 1.1], [-0.38, 1.48], [-0.5, 1.9], [-0.47, 2.4], [-0.42, 2.9], [-0.46, 3.3], [-0.54, 3.6], [-0.48, 3.95],
        [-0.42, 4.6], [-0.32, 5.2], [-0.23, 5.45], [-0.36, 5.95], [-0.27, 6.5], [-0.14, 7.0], [-0.22, 7.36], [-0.15, 7.5],
    ],
    foot: [[0.68, 7.5], [0.8, 7.47], [0.73, 7.37], [0.37, 7.18]],
    front: [
        [0.14, 7.0], [0.17, 6.4], [0.21, 5.9], [0.27, 5.45], [0.3, 5.1], [0.42, 4.5], [0.45, 4.0], [0.42, 3.6], [0.45, 3.2], [0.44, 2.9],
        [0.5, 2.4], [0.58, 2.0], [0.5, 1.7], [0.3, 1.42], [0.22, 1.2], [0.25, 0.98],
    ],
    sh_b: [-0.36, 1.45],
    sh_f: [0.3, 1.45],
    bu_b: [-0.5, 1.95],
    bu_f: [0.58, 2.0],
    wa_b: [-0.42, 2.9],
    wa_f: [0.44, 2.9],
    hi_b: [-0.54, 3.6],
    hi_f: [0.42, 3.6],
    kn_b: [-0.23, 5.45],
    kn_f: [0.27, 5.45],
    an_b: [-0.14, 7.0],
    an_f: [0.14, 7.0],
    arm: [[-0.05, 1.62], [-0.09, 2.2], [-0.09, 2.85], [-0.03, 3.25], [0.03, 3.75], [0.06, 4.0], [0.07, 4.3], [0.07, 4.5]],
    arm_w: [0.24, 0.19, 0.14, 0.15, 0.1, 0.13, 0.1, 0.07],
};

/// One line of the figure before it is flattened: its points, closed or not, and whether it is a guide.
struct Path {
    pts: Vec<P>,
    closed: bool,
    guide: bool,
}

/// FigurePath push in geometry.ts: a line of two or more points only.
fn add(paths: &mut Vec<Path>, pts: Vec<P>, closed: bool, guide: bool) {
    if pts.len() > 1 {
        paths.push(Path { pts, closed, guide });
    }
}

/// The guide's visible runs, drawn dashed (geometry.ts's `guide` inside the front and side views).
fn add_guide(paths: &mut Vec<Path>, pts: &[P], covers: &[&[P]]) {
    for run in visible(&curve(pts, false), covers) {
        add(paths, run, false, true);
    }
}

fn clamp01(t: f64) -> f64 {
    js::min(1.0, js::max(0.0, t))
}

/// the walking pose's shift down of a point at height y on side s (STANDING's dy is 0)
fn shift_dy(walking: bool, s: f64, y: f64) -> f64 {
    if !walking {
        return 0.0;
    }
    let shoulder = s * -0.06;
    let hip = s * 0.08;
    shoulder + (hip - shoulder) * clamp01((y - 1.6) / (3.4 - 1.6))
}

/// the walking pose's shift right at height y (STANDING's dx is 0)
fn shift_dx(walking: bool, y: f64) -> f64 {
    if !walking {
        return 0.0;
    }
    -0.1 * clamp01((y - 1.6) / (3.4 - 1.6))
}

/// side s's leg centre line in the pose (STANDING: the build's leg, mirrored; WALKING: geometry.ts's WALKING.leg)
fn leg_centre(walking: bool, s: f64, b: &Build) -> [P; 9] {
    let mut out = [[0.0f64; 2]; 9];
    if !walking {
        for i in 0..9 {
            out[i] = [s * b.leg[i][0], b.leg[i][1]];
        }
        return out;
    }
    let first = b.leg[0];
    let knee = b.leg[LEG_KNEE];
    let ankle = b.leg[LEG_ANKLE];
    let top = [s * first[0] - 0.1, first[1] + s * 0.08];
    if s < 0.0 {
        // the standing leg: nearly straight from the hip to an ankle under the neck
        let end = [-0.05, ankle[1]];
        for i in 0..9 {
            let p = b.leg[i];
            let t = (p[1] - first[1]) / (ankle[1] - first[1]);
            out[i] = [top[0] + (end[0] - top[0]) * t - 0.02 * js::sin(PI * t), top[1] + (end[1] - top[1]) * t];
        }
        return out;
    }
    // the stepping leg: its knee forward and in, its foot crossing to the centre line
    let knee_at = [0.13, knee[1] + 0.1];
    let end = [0.07, ankle[1] + 0.07];
    for i in 0..9 {
        let p = b.leg[i];
        if i <= LEG_KNEE {
            let t = (p[1] - first[1]) / (knee[1] - first[1]);
            out[i] = [top[0] + (knee_at[0] - top[0]) * t, top[1] + (knee_at[1] - top[1]) * t];
        } else {
            let t = (p[1] - knee[1]) / (ankle[1] - knee[1]);
            out[i] = [knee_at[0] + (end[0] - knee_at[0]) * t, knee_at[1] + (end[1] - knee_at[1]) * t];
        }
    }
    out
}

/// curve's sibling: Math.hypot-based cap (geometry.ts's cap): a half circle from a to b, turning clockwise on screen.
fn cap(a: P, b: P) -> Vec<P> {
    let cx = (a[0] + b[0]) / 2.0;
    let cy = (a[1] + b[1]) / 2.0;
    let r = js::hypot2(b[0] - a[0], b[1] - a[1]) / 2.0;
    let a0 = js::atan2(a[1] - cy, a[0] - cx);
    let mut out: Vec<P> = Vec::with_capacity(11);
    for i in 1..12 {
        let t = a0 + (PI * i as f64) / 12.0;
        out.push([cx + r * js::cos(t), cy + r * js::sin(t)]);
    }
    out
}

/// limbSides (geometry.ts): a limb's +x side (top to bottom), its rounded end, and its −x side (bottom to top).
fn limb_sides(c: &[P], wp: &[f64], wm: &[f64]) -> (Vec<P>, Vec<P>, Vec<P>) {
    let plus_in: Vec<P> = c.iter().enumerate().map(|(i, p)| [p[0] + wp[i], p[1]]).collect();
    let plus = curve(&plus_in, false);
    let minus_in: Vec<P> = c.iter().enumerate().map(|(i, p)| [p[0] - wm[i], p[1]]).collect();
    let mut minus = curve(&minus_in, false);
    minus.reverse();
    let end = cap(plus[plus.len() - 1], minus[0]);
    (plus, end, minus)
}

/// limb (geometry.ts): a limb as one closed outline.
fn limb(c: &[P], wp: &[f64], wm: &[f64]) -> Vec<P> {
    let (plus, end, minus) = limb_sides(c, wp, wm);
    let mut lp: Vec<P> = Vec::with_capacity(plus.len() + end.len() + minus.len() + 12);
    lp.extend_from_slice(&plus);
    lp.extend_from_slice(&end);
    lp.extend_from_slice(&minus);
    lp.extend(cap(minus[minus.len() - 1], plus[0]));
    let first = lp[0];
    lp.push(first);
    lp
}

/// footFront (geometry.ts): one foot from the front below its ankle centre a, toes a little out.
fn foot_front(s: f64, a: P, k: f64) -> Vec<P> {
    let sole = a[1] + 0.45;
    vec![
        [a[0] + s * 0.11 * k, a[1]],
        [a[0] + s * 0.12 * k, a[1] + 0.12],
        [a[0] + s * 0.17 * k, a[1] + 0.33],
        [a[0] + s * 0.17 * k, sole - 0.04],
        [a[0] + s * 0.12 * k, sole],
        [a[0] - s * 0.06 * k, sole],
        [a[0] - s * 0.12 * k, sole - 0.05],
        [a[0] - s * 0.12 * k, a[1] + 0.28],
        [a[0] - s * 0.1 * k, a[1] + 0.1],
        [a[0] - s * 0.09 * k, a[1]],
    ]
}

/// headFront (geometry.ts): the head from the front, closed.
fn head_front(b: &Build) -> Vec<P> {
    let j = b.jaw;
    let half: [P; 7] = [
        [0.2, 0.04],
        [0.31, 0.18],
        [0.35, 0.4],
        [0.34, 0.6],
        [0.3 + j, 0.75],
        [0.22 + j, 0.88],
        [0.12 + j * 0.6, 0.97],
    ];
    let mut out: Vec<P> = Vec::with_capacity(16);
    out.push([0.0, 0.0]);
    out.extend_from_slice(&half);
    out.push([0.0, 1.0]);
    for p in half.iter().rev() {
        out.push([-p[0], p[1]]);
    }
    out
}

/// headSide (geometry.ts): the side head, an egg tilted forward, closed.
fn head_side() -> Vec<P> {
    vec![
        [-0.05, 0.0],
        [0.18, 0.08],
        [0.3, 0.28],
        [0.35, 0.46],
        [0.41, 0.62],
        [0.34, 0.7],
        [0.32, 0.8],
        [0.28, 0.92],
        [0.22, 1.0],
        [0.06, 1.02],
        [-0.08, 0.96],
        [-0.3, 0.82],
        [-0.42, 0.55],
        [-0.4, 0.25],
        [-0.25, 0.05],
    ]
}

/// covers (frontFigure): the two arms, and the nearer leg's shape for the other leg when walking.
fn covers<'a>(arms: &'a [Vec<P>], leg_shape: &'a [Vec<P>], near: Option<f64>, s: f64, is_leg: bool) -> Vec<&'a [P]> {
    let mut out: Vec<&'a [P]> = vec![arms[0].as_slice(), arms[1].as_slice()];
    if is_leg {
        if let Some(n) = near {
            if s != n {
                out.push(leg_shape[side_index(n)].as_slice());
            }
        }
    }
    out
}

/// the index of a side in the sides table: 0 for s = 1 (the right), 1 for s = -1 (the left)
fn side_index(s: f64) -> usize {
    if s > 0.0 {
        0
    } else {
        1
    }
}

/// frontFigure (geometry.ts): the figure from the front or the back, standing or walking. Returns its lines and its
/// landmarks in the front's key order.
fn front_figure(back: bool, walking: bool, b: &Build, guides: bool) -> (Vec<Path>, Vec<P>) {
    let at = |s: f64, p: P| -> P { [s * p[0] + shift_dx(walking, p[1]), p[1] + shift_dy(walking, s, p[1])] };
    let sides = [1.0f64, -1.0];
    let mut paths: Vec<Path> = Vec::new();

    let head = curve(&head_front(b), true);
    add(&mut paths, head.clone(), true, false);

    // the arms hang from the shoulders, which tilt with the pose (index 0: s = 1, index 1: s = -1)
    let mut arm_c: Vec<Vec<P>> = Vec::with_capacity(2);
    let mut arms: Vec<Vec<P>> = Vec::with_capacity(2);
    for &s in &sides {
        let lift = shift_dy(walking, s, 1.5);
        let c: Vec<P> = b.arm.iter().map(|p| [s * p[0], p[1] + lift]).collect();
        let outline = if s > 0.0 { limb(&c, &b.arm_out, &b.arm_in) } else { limb(&c, &b.arm_in, &b.arm_out) };
        arm_c.push(c);
        arms.push(outline);
    }

    // the legs: each a closed shape too, so the nearer one can hide the other
    let crotch: P = [shift_dx(walking, b.crotch_y), b.crotch_y];
    let mut leg_c: Vec<Vec<P>> = Vec::with_capacity(2);
    let mut leg_outer: Vec<Vec<P>> = Vec::with_capacity(2);
    let mut leg_inner: Vec<Vec<P>> = Vec::with_capacity(2);
    let mut feet: Vec<Vec<P>> = Vec::with_capacity(2);
    let mut leg_shape: Vec<Vec<P>> = Vec::with_capacity(2);
    for &s in &sides {
        let c: Vec<P> = leg_centre(walking, s, b).to_vec();
        let outer: Vec<P> = c.iter().enumerate().map(|(i, p)| [p[0] + s * b.leg_out[i], p[1]]).collect();
        let mut inner: Vec<P> = Vec::with_capacity(9);
        inner.push(crotch);
        for j in 1..9 {
            inner.push([c[j][0] - s * b.leg_in[j], c[j][1]]);
        }
        let foot = foot_front(s, c[LEG_ANKLE], b.foot);
        let mut shape_in: Vec<P> = Vec::with_capacity(32);
        shape_in.extend_from_slice(&outer[1..]);
        shape_in.extend_from_slice(&foot[1..foot.len() - 1]);
        shape_in.extend(inner.iter().rev().copied());
        leg_shape.push(curve(&shape_in, true));
        leg_c.push(c);
        leg_outer.push(outer);
        leg_inner.push(inner);
        feet.push(foot);
    }
    // walking, the stepping leg is the nearer from the front, the standing one from behind
    let near: Option<f64> = if walking {
        Some(if back { -1.0 } else { 1.0 })
    } else {
        None
    };
    for (k, &s) in sides.iter().enumerate() {
        // the neck and its slope to the shoulder
        let c0 = arm_c[k][0];
        let deltoid = [c0[0] + s * b.arm_out[0], c0[1]];
        let tip = at(s, b.trap[2]);
        let mut neck: Vec<P> = Vec::with_capacity(6);
        neck.push([s * b.neck, b.jaw_y]);
        for p in b.trap.iter() {
            neck.push(at(s, *p));
        }
        neck.push([tip[0] + (deltoid[0] - tip[0]) * 0.75, tip[1] + (deltoid[1] - tip[1]) * 0.4]);
        neck.push(deltoid);
        for run in visible(&curve(&neck, false), &[head.as_slice()]) {
            add(&mut paths, run, false, false);
        }
        // the torso's side, on down the outside of the leg; the inside of the leg; the foot
        let mut side: Vec<P> = b.torso.iter().map(|p| at(s, *p)).collect();
        side.extend_from_slice(&leg_outer[k][1..]);
        let cov = covers(&arms, &leg_shape, near, s, true);
        for run in visible(&curve(&side, false), &cov) {
            add(&mut paths, run, false, false);
        }
        for run in visible(&curve(&leg_inner[k], false), &cov) {
            add(&mut paths, run, false, false);
        }
        for run in visible(&curve(&feet[k], false), &cov) {
            add(&mut paths, run, false, false);
        }
    }

    // the arms over all of it: the outside from the shoulder down, round the hand and up the inside to the armpit,
    // then the thumb's line on the inside of the hand
    for (k, &s) in sides.iter().enumerate() {
        let c = &arm_c[k];
        let (plus, end, minus) = if s > 0.0 { limb_sides(c, &b.arm_out, &b.arm_in) } else { limb_sides(c, &b.arm_in, &b.arm_out) };
        let rev = |v: &Vec<P>| -> Vec<P> { v.iter().rev().copied().collect() };
        let outside: Vec<P> = if s > 0.0 { plus.clone() } else { rev(&minus) };
        let inner: Vec<P> = if s > 0.0 { minus.clone() } else { rev(&plus) };
        let pit = b.torso[0][1] + shift_dy(walking, s, b.torso[0][1]);
        let out: Vec<P> = outside.iter().copied().filter(|p| p[1] >= c[0][1]).collect();
        let inn: Vec<P> = inner.iter().copied().filter(|p| p[1] >= pit).collect();
        let mut line: Vec<P> = Vec::with_capacity(out.len() + end.len() + inn.len());
        if s > 0.0 {
            line.extend_from_slice(&out);
            line.extend_from_slice(&end);
            line.extend_from_slice(&inn);
        } else {
            line.extend(rev(&inn));
            line.extend_from_slice(&end);
            line.extend(rev(&out));
        }
        add(&mut paths, line, false, false);
        let w = arm_c[k][ARM_WRIST];
        let kk = if s > 0.0 { -1.0 } else { 1.0 };
        let thumb = curve(
            &[[w[0] + kk * 0.06, w[1] + 0.12], [w[0] + kk * 0.04, w[1] + 0.3], [w[0] + kk * 0.01, w[1] + 0.42]],
            false,
        );
        add(&mut paths, thumb, false, false);
    }

    let torso = curve(&b.torso, false);
    // torsoAt: the torso's dense point nearest to height y (the first of equals, as reduce keeps it)
    let torso_at = |y: f64| -> P {
        let mut best = torso[0];
        for p in torso.iter().skip(1) {
            if (p[1] - y).abs() < (best[1] - y).abs() {
                best = *p;
            }
        }
        best
    };
    // the landmarks in the TypeScript's key order: the head and neck, then left (shoulder .. wrist), right, centre
    let mut lm: Vec<P> = Vec::with_capacity(21);
    lm.extend_from_slice(&[[0.0, 0.0], [0.0, 1.0], [0.0, 1.25], crotch]);
    let mut waist_pair = [[0.0f64; 2]; 2];
    for &s in &[-1.0f64, 1.0] {
        let k = side_index(s);
        let waist = at(s, b.waist);
        waist_pair[k] = waist;
        lm.push(at(s, b.trap[2]));
        lm.push(at(s, torso_at(b.bust_y)));
        lm.push(waist);
        lm.push(at(s, b.hip));
        lm.push(leg_c[k][LEG_KNEE]);
        lm.push(leg_c[k][LEG_ANKLE]);
        lm.push(arm_c[k][ARM_ELBOW]);
        lm.push(arm_c[k][ARM_WRIST]);
    }
    // waist_pair[1] is the left (s = -1), waist_pair[0] the right
    lm.push([(waist_pair[1][0] + waist_pair[0][0]) / 2.0, (waist_pair[1][1] + waist_pair[0][1]) / 2.0]);

    if guides {
        let arms_only: Vec<&[P]> = vec![arms[0].as_slice(), arms[1].as_slice()];
        let neck_base = lm[2];
        let crotch_p = lm[3];
        let center = lm[20];
        let (bust_l, bust_r) = (lm[5], lm[13]);
        let (waist_l, waist_r) = (lm[6], lm[14]);
        let (hip_l, hip_r) = (lm[7], lm[15]);
        add_guide(&mut paths, &[neck_base, center, crotch_p], &arms_only);
        if !back {
            add_guide(&mut paths, &[bust_l, bust_r], &arms_only);
        }
        add_guide(&mut paths, &[waist_l, waist_r], &arms_only);
        add_guide(&mut paths, &[hip_l, hip_r], &arms_only);
        if back {
            for &s in &sides {
                add_guide(&mut paths, &[at(s, [0.2, 1.72]), at(s, [0.4, 1.86]), at(s, [0.46, 2.25])], &arms_only);
            }
        }
    }
    (paths, lm)
}

/// sideFigure (geometry.ts): the figure in profile, facing right. Returns its lines and its landmarks in the side's
/// key order.
fn side_figure(b: &Build, f: &Profile, guides: bool) -> (Vec<Path>, Vec<P>) {
    let mut paths: Vec<Path> = Vec::new();
    let head = curve(&head_side(), true);
    add(&mut paths, head.clone(), true, false);
    // the near arm hangs in front of the body: the body's lines stop where it covers them
    let arm = limb(&f.arm, &f.arm_w, &f.arm_w);
    let heel = f.back[f.back.len() - 1];
    let mut outline: Vec<P> = Vec::with_capacity(40);
    outline.extend_from_slice(&f.back);
    outline.push([heel[0] + 0.14, SOLE]);
    outline.extend_from_slice(&f.foot);
    outline.extend_from_slice(&f.front);
    for run in visible(&curve(&outline, false), &[head.as_slice(), arm.as_slice()]) {
        add(&mut paths, run, false, false);
    }
    // drawn open: from the top of the shoulder down its back, round the hand, and up its front to the armpit
    let (plus, end, minus) = limb_sides(&f.arm, &f.arm_w, &f.arm_w);
    let top = cap(minus[minus.len() - 1], plus[0]);
    let half = (top.len() + 1) / 2;
    let pit = f.bu_b[1] - 0.1;
    let mut line: Vec<P> = Vec::with_capacity(60);
    line.extend(top[..half].iter().rev().copied());
    line.extend(minus.iter().rev().copied());
    line.extend(end.iter().rev().copied());
    line.extend(plus.iter().rev().copied().filter(|p| p[1] >= pit));
    add(&mut paths, line, false, false);
    if guides {
        let mid = |a: P, b: P| -> P { [(a[0] + b[0]) / 2.0, (a[1] + b[1]) / 2.0] };
        let arm_cover: Vec<&[P]> = vec![arm.as_slice()];
        add_guide(
            &mut paths,
            &[[-0.06, 1.95], mid(f.wa_b, f.wa_f), mid(f.hi_b, f.hi_f), mid(f.kn_b, f.kn_f), mid(f.an_b, f.an_f)],
            &arm_cover,
        );
        add_guide(&mut paths, &[f.bu_b, f.bu_f], &arm_cover);
        add_guide(&mut paths, &[f.wa_b, f.wa_f], &arm_cover);
        add_guide(&mut paths, &[f.hi_b, f.hi_f], &arm_cover);
    }
    let lm: Vec<P> = vec![
        [-0.05, 0.0],
        [0.22, 1.0],
        [0.0, 1.25],
        [0.0, b.crotch_y],
        mid_point(f.wa_b, f.wa_f),
        f.sh_b,
        f.sh_f,
        f.bu_b,
        f.bu_f,
        f.wa_b,
        f.wa_f,
        f.hi_b,
        f.hi_f,
        f.kn_b,
        f.kn_f,
        f.an_b,
        f.an_f,
        [f.arm[2][0] - f.arm_w[2], f.arm[2][1]],
        [f.arm[2][0] + f.arm_w[2], f.arm[2][1]],
        [f.arm[4][0] - f.arm_w[4], f.arm[4][1]],
        [f.arm[4][0] + f.arm_w[4], f.arm[4][1]],
        f.bu_f,
        f.bu_b,
        f.wa_f,
        f.wa_b,
        f.hi_f,
        f.hi_b,
    ];
    (paths, lm)
}

fn mid_point(a: P, b: P) -> P {
    [(a[0] + b[0]) / 2.0, (a[1] + b[1]) / 2.0]
}

/// figureGeometry's answer, flat (see the module's header).
fn encode(paths: &[Path], lm: &[P]) -> Vec<f64> {
    let total: usize = paths.iter().map(|p| p.pts.len()).sum();
    let mut out: Vec<f64> = Vec::with_capacity(1 + paths.len() * 3 + total * 2 + lm.len() * 2);
    out.push(paths.len() as f64);
    for p in paths {
        out.push(if p.closed { 1.0 } else { 0.0 });
        out.push(if p.guide { 1.0 } else { 0.0 });
        out.push(p.pts.len() as f64);
    }
    for p in paths {
        for q in &p.pts {
            out.push(q[0]);
            out.push(q[1]);
        }
    }
    for q in lm {
        out.push(q[0]);
        out.push(q[1]);
    }
    out
}

fn num(input: &Value, i: usize) -> Result<f64, String> {
    input.at(i).as_f64().ok_or_else(|| format!("argument {i} of figureGeometry was expected to be a number"))
}

pub fn call(own: u32, input: Value) -> Result<Value, String> {
    match own {
        1 => {
            let view = num(&input, 0)?;
            let pose = num(&input, 1)?;
            let body = num(&input, 2)?;
            let guides = num(&input, 3)? != 0.0;
            if !(view == 0.0 || view == 1.0 || view == 2.0) || !(pose == 0.0 || pose == 1.0) || !(body == 0.0 || body == 1.0) {
                return Err("figureGeometry codes: view 0-2, pose 0-1, body 0-1".into());
            }
            let walking = pose == 1.0;
            let (b, f) = if body == 0.0 { (&WOMAN, &PROFILE_WOMAN) } else { (&MAN, &PROFILE_MAN) };
            let (paths, lm) = if view == 2.0 {
                side_figure(b, f, guides)
            } else {
                front_figure(view == 1.0, walking, b, guides)
            };
            Ok(Value::F64s(encode(&paths, &lm)))
        }
        _ => Err(format!("no operation {own}")),
    }
}
