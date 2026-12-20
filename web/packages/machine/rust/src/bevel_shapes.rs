//! bevelShapes.ts in Rust, step for step: the same float operations in the same order as the TypeScript bodies (the `*Ts`
//! functions there, which run without machine.wasm). Module 5, ops 501 to 503: bevelFront 501, bevelSide 502 and
//! bevelTurnings 503 (the profiles to turn, with each member's body direction). bevelCones, bevelProblem and the other
//! helpers' exports stay in TypeScript.
//!
//! Crossing: a pair is [module, shaftAngle, faceWidth, gear, pinion]; a member is [teeth, mounting, hubDiameter,
//! hubProjection, bore, key (null or [width, depth]), recess, fillet]. The member a builder draws is 0 for the gear and 1
//! for the pinion; a list of members is their 0s and 1s in order. bevelFront takes the member, then beyond (or null);
//! bevelSide takes the list, pinionLeft (0 or 1) and beyond; bevelTurnings takes the list and pinionLeft. A number that is
//! not finite is handed to the TypeScript, as in machine_shapes.rs.

use std::f64::consts::PI;

use rodeo_format::js;
use rodeo_format::{Obj, Value};

use crate::gear_shapes::finite;
use crate::machine_shapes::{drawing_value, keyway, opt_num, p, Drawing, P};

/// points round the fillet's quarter circle
const FILLET_STEPS: usize = 8;

/// A straight bevel member's sizes: its teeth, mounting, hub, bore, key, recess and fillet.
struct Member {
    teeth: f64,
    mounting: f64,
    hub_diameter: f64,
    hub_projection: f64,
    bore: f64,
    key: Option<(f64, f64)>,
    recess: f64,
    fillet: f64,
}

struct Pair {
    module: f64,
    shaft_angle: f64,
    face_width: f64,
    members: [Member; 2],
}

fn member_arg(input: &Value, i: usize) -> Result<Member, String> {
    let m = input.at(i);
    let key = match m.at(5) {
        Value::Null => None,
        k => Some((finite(k, 0)?, finite(k, 1)?)),
    };
    Ok(Member {
        teeth: finite(m, 0)?,
        mounting: finite(m, 1)?,
        hub_diameter: finite(m, 2)?,
        hub_projection: finite(m, 3)?,
        bore: finite(m, 4)?,
        key,
        recess: finite(m, 6)?,
        fillet: finite(m, 7)?,
    })
}

/// The pair from its first five arguments (module, shaft angle, face width, gear, pinion).
fn pair_arg(input: &Value) -> Result<Pair, String> {
    Ok(Pair {
        module: finite(input, 0)?,
        shaft_angle: finite(input, 1)?,
        face_width: finite(input, 2)?,
        members: [member_arg(input, 3)?, member_arg(input, 4)?],
    })
}

/// bevelCones: the gear's and pinion's pitch cone angles (gear, pinion) and the cone distance they share.
fn bevel_cones(pair: &Pair) -> (f64, f64, f64) {
    let z1 = pair.members[1].teeth;
    let z2 = pair.members[0].teeth;
    let d2 = pair.module * z2;
    let delta1 = js::atan2(js::sin(pair.shaft_angle), z2 / z1 + js::cos(pair.shaft_angle));
    let delta2 = pair.shaft_angle - delta1;
    let r = d2 / (2.0 * js::sin(delta2));
    (delta2, delta1, r)
}

/// A member's points in its own frame: the apex at the origin, its axis along x, its body toward -x.
struct Points {
    delta: f64,
    n: P,
    pitch_heel: P,
    tip_heel: P,
    tip_toe: P,
    root_heel: P,
    root_toe: P,
    rim_inside: f64,
}

fn member_points(pair: &Pair, which: usize) -> Points {
    let (delta_gear, delta_pinion, big_r) = bevel_cones(pair);
    let delta = if which == 0 { delta_gear } else { delta_pinion };
    let m = pair.module;
    let b = pair.face_width;
    let k = (big_r - b) / big_r;
    let u = p(-js::cos(delta), js::sin(delta));
    let n = p(js::sin(delta), js::cos(delta));
    let along = |s: f64, h: f64| -> P { p(s * u.x + h * n.x, s * u.y + h * n.y) };
    let ha = m;
    let hf = 1.25 * m;
    Points {
        delta,
        n,
        pitch_heel: along(big_r, 0.0),
        tip_heel: along(big_r, ha),
        tip_toe: along(big_r - b, k * ha),
        root_heel: along(big_r, -hf),
        root_toe: along(big_r - b, -k * hf),
        // the rim's inside under the recess, a toe's rim of two modules
        rim_inside: along(big_r - b, -k * hf).y - 2.0 * m * k,
    }
}

/// halfSection: a member's section, above its axis in its own frame (`keyed`: its bore cut by the keyway), as a closed
/// outline, and its root line.
fn half_section(pair: &Pair, which: usize, keyed: bool) -> (Vec<P>, [P; 2]) {
    let g = &pair.members[which];
    let pts = member_points(pair, which);
    let n = pts.n;
    let root_heel = pts.root_heel;
    let root_toe = pts.root_toe;
    let back = -g.mounting;
    let rim = back + g.hub_projection;
    let hub = g.hub_diameter / 2.0;
    let bore = g.bore / 2.0 + (match g.key {
        Some((_, depth)) if keyed => depth,
        _ => 0.0,
    });
    let mut out: Vec<P> = vec![p(back, bore), p(back, hub)];
    // the back cone runs from the heel's root down to the rim's back face, or to the hub
    let to_face = (root_heel.x - rim) / n.x;
    let at_face = p(rim, root_heel.y - to_face * n.y);
    if at_face.y > hub {
        let f = js::min(js::min(g.fillet, g.hub_projection), at_face.y - hub);
        if f > 0.0 {
            for i in 0..=FILLET_STEPS {
                let t = -PI / 2.0 + ((PI / 2.0) * i as f64) / FILLET_STEPS as f64;
                out.push(p(rim - f + f * js::cos(t), hub + f + f * js::sin(t)));
            }
        } else {
            out.push(p(rim, hub));
        }
        out.push(at_face);
    } else {
        let to_hub = (root_heel.y - hub) / n.y;
        out.push(p(root_heel.x - to_hub * n.x, hub));
    }
    out.push(root_heel);
    out.push(pts.tip_heel);
    out.push(pts.tip_toe);
    out.push(root_toe);
    let front = root_toe.x;
    if g.recess > 0.0 {
        out.push(p(front, pts.rim_inside));
        out.push(p(front - g.recess, pts.rim_inside));
        out.push(p(front - g.recess, hub));
        out.push(p(front, hub));
    }
    out.push(p(front, bore));
    (out, [root_heel, root_toe])
}

/// toWorld: points turned from a member's frame into the drawing's, its body toward `body` (a unit vector from the apex).
fn to_world(pts: &[P], body: P) -> Vec<P> {
    // the frame's +x runs to the apex, against `body`; +y a quarter turn anticlockwise from it
    let ax = p(-body.x, -body.y);
    let ay = p(-ax.y, ax.x);
    pts.iter().map(|q| p(q.x * ax.x + q.y * ay.x, q.x * ax.y + q.y * ay.y)).collect()
}

/// bodies: where each member's body lies from the apex: the gear's straight down (index 0), the pinion's turned the shaft
/// angle from it (index 1).
fn bodies(pair: &Pair, pinion_left: bool) -> [P; 2] {
    let t = if pinion_left { -pair.shaft_angle } else { pair.shaft_angle };
    [p(0.0, -1.0), p(js::sin(t), -js::cos(t))]
}

/// bevelFront: one member seen down its axis from the apex, centred on the origin.
fn bevel_front(pair: &Pair, which: usize, beyond: Option<f64>) -> Drawing {
    let mut d = Drawing::default();
    let g = &pair.members[which];
    let pts = member_points(pair, which);
    let c = p(0.0, 0.0);
    d.circles.push((c, pts.tip_heel.y));
    d.circles.push((c, pts.tip_toe.y));
    d.circles.push((c, pts.root_toe.y));
    if g.recess > 0.0 {
        d.circles.push((c, pts.rim_inside));
        d.circles.push((c, g.hub_diameter / 2.0));
    }
    let bore = g.key.and_then(|(w, depth)| keyway(g.bore, w, depth, true, None));
    match bore {
        Some(b) => d.outlines.extend(b.outlines),
        None => d.circles.push((c, g.bore / 2.0)),
    }
    if let Some(b) = beyond {
        d.circles.push((c, pts.pitch_heel.y));
        let reach = pts.tip_heel.y + b;
        d.lines.push(vec![p(-reach, 0.0), p(reach, 0.0)]);
        d.lines.push(vec![p(0.0, -reach), p(0.0, reach)]);
    }
    d
}

/// bevelSide: the members in `which` cut through their axes, the pitch apex at the origin.
fn bevel_side(pair: &Pair, which: &[usize], pinion_left: bool, beyond: Option<f64>) -> Drawing {
    let mut d = Drawing::default();
    let body = bodies(pair, pinion_left);
    for &w in which {
        let g = &pair.members[w];
        for sign in [1.0_f64, -1.0] {
            let (outline, root) = half_section(pair, w, sign > 0.0);
            let flip = |q: P| p(q.x, sign * q.y);
            let flipped: Vec<P> = outline.iter().map(|q| flip(*q)).collect();
            d.outlines.push(to_world(&flipped, body[w]));
            let root_flipped = [flip(root[0]), flip(root[1])];
            d.lines.push(to_world(&root_flipped, body[w]));
            if let Some(b) = beyond {
                let pts = member_points(pair, w);
                let reach = js::hypot(&[pts.pitch_heel.x, pts.pitch_heel.y]) + b;
                let far = flip(p(-reach * js::cos(pts.delta), reach * js::sin(pts.delta)));
                d.lines.push(to_world(&[p(0.0, 0.0), far], body[w]));
            }
        }
        if let Some(b) = beyond {
            d.lines.push(to_world(&[p(-g.mounting - b, 0.0), p(b, 0.0)], body[w]));
        }
    }
    d
}

/// bevelTurnings: the members in `which` as profiles to turn, without their keyways (x from the axis, y along it toward the
/// apex at 0), each with its body's direction; as a list of { profile, body } objects.
fn bevel_turnings(pair: &Pair, which: &[usize], pinion_left: bool) -> Value {
    let body = bodies(pair, pinion_left);
    let items: Vec<Value> = which
        .iter()
        .map(|&w| {
            let (outline, _) = half_section(pair, w, false);
            let flat: Vec<f64> = outline.iter().flat_map(|q| [q.y, q.x]).collect();
            Value::from(Obj::new().set("profile", Value::F64s(flat)).set("body", Value::F64s(vec![body[w].x, body[w].y])))
        })
        .collect();
    Value::Arr(items)
}

/// The members a list crosses as: 0 for the gear, 1 for the pinion, in order.
fn which_list(input: &Value, i: usize) -> Result<Vec<usize>, String> {
    let xs = input.at(i).nums().ok_or_else(|| rodeo_format::wasm::to_typescript("a list of members"))?;
    Ok(xs.iter().map(|&x| if x == 0.0 { 0 } else { 1 }).collect())
}

/// The module's operations of this file (ops 501 to 503, own 1 to 3).
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // bevelFront(pair, which, beyond): the pair, the member (0 gear, 1 pinion), beyond (or null)
        1 => {
            let pair = pair_arg(input)?;
            let which = finite(input, 5)?;
            let which = if which == 0.0 { 0 } else { 1 };
            Ok(drawing_value(&bevel_front(&pair, which, opt_num(input, 6)?)))
        }
        // bevelSide(pair, which, pinionLeft, beyond)
        2 => {
            let pair = pair_arg(input)?;
            let which = which_list(input, 5)?;
            let pinion_left = finite(input, 6)? != 0.0;
            Ok(drawing_value(&bevel_side(&pair, &which, pinion_left, opt_num(input, 7)?)))
        }
        // bevelTurnings(pair, which, pinionLeft)
        3 => {
            let pair = pair_arg(input)?;
            let which = which_list(input, 5)?;
            let pinion_left = finite(input, 6)? != 0.0;
            Ok(bevel_turnings(&pair, &which, pinion_left))
        }
        _ => Err(format!("no operation {own} in bevel_shapes")),
    }
}
