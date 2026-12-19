//! gearShapes.ts in Rust, step for step: the same float operations in the same order as the TypeScript bodies (the
//! `*Ts` functions there, which run without machine.wasm). Module 1, ops 101 to 105: spurGearFront 101, spurGearSide 102,
//! spurRack 103, wheelFront 104, wheelSide 105. The validators (gearProblem, wheelProblem, rackProblem) and gearSizes stay
//! in TypeScript.
//!
//! Crossing: a wheel (its faceWidth, recess, hub, bore and holes) is one array, [faceWidth, recess, hub, bore, holes], each
//! part null when absent: recess [web, diameter]; hub [diameter, left, right]; bore [diameter, keyed (0 or 1), keyWidth,
//! keyDepth]; holes [count, centreDistance, diameter]. An outline or an edge crosses as its points flat, [x0, y0, x1, y1,
//! ...]. A number that is not finite is handed to the TypeScript, as in machine_shapes.rs.

use std::f64::consts::PI;

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

use crate::machine_shapes::{drawing_value, keyway, num, opt_num, p, word, Drawing, P};

/// a rack's root fillet radius, in modules
const RACK_FILLET: f64 = 0.38;
/// points along each tooth flank, a tip, a root, and a fillet
const FLANK_STEPS: usize = 8;
const TIP_STEPS: usize = 3;
const ROOT_STEPS: usize = 4;
const FILLET_STEPS: usize = 4;
/// points round a plain circle drawn as an outline
const CIRCLE_STEPS: usize = 128;

/// polar(r, a) in gearShapes.ts
fn polar(r: f64, a: f64) -> P {
    p(r * js::cos(a), r * js::sin(a))
}

/// gearSizes' outside, root and base diameters
struct Sizes {
    outside: f64,
    root: f64,
    base: f64,
}

fn gear_sizes(pitch: f64, teeth: f64, pressure_angle: f64) -> Sizes {
    let module = pitch / teeth;
    Sizes {
        outside: pitch + 2.0 * module,
        root: pitch - 2.5 * module,
        base: pitch * js::cos((pressure_angle * PI) / 180.0),
    }
}

/// The involute's roll from the base circle (radius `rb`) out to radius `r`: tan a - a, a the pressure angle there.
fn involute_angle(rb: f64, r: f64) -> f64 {
    let a = js::acos(js::min(1.0, rb / r));
    js::tan(a) - a
}

/// A number argument as a wheel's part reads it; a missing or non-finite one is handed to the TypeScript.
/// (A part of plain numbers crosses packed, as Nums, so it is read through nums(), not at().)
pub(crate) fn finite(v: &Value, i: usize) -> Result<f64, String> {
    let x = v.nums().and_then(|xs| xs.get(i).copied()).unwrap_or(f64::NAN);
    if x.is_finite() {
        Ok(x)
    } else {
        Err(to_typescript("a number that is not finite"))
    }
}

/// A wheel's parts (gearShapes' Wheel): the face, recess (web, diameter), hub (diameter, left, right), bore (diameter,
/// keyway (width, depth)) and holes (count, centre distance, diameter).
pub(crate) struct WheelArg {
    pub(crate) face_width: f64,
    pub(crate) recess: Option<(f64, f64)>,
    pub(crate) hub: Option<(f64, f64, f64)>,
    pub(crate) bore: Option<(f64, Option<(f64, f64)>)>,
    pub(crate) holes: Option<(f64, f64, f64)>,
}

impl WheelArg {
    pub(crate) fn face_width(&self) -> f64 {
        self.face_width
    }

    /// the hub's diameter, when there is a hub
    pub(crate) fn hub_diameter(&self) -> Option<f64> {
        self.hub.map(|h| h.0)
    }

    /// the recess's diameter, when there is a recess
    pub(crate) fn recess_diameter(&self) -> Option<f64> {
        self.recess.map(|r| r.1)
    }
}

pub(crate) fn wheel_arg(input: &Value, i: usize) -> Result<WheelArg, String> {
    let w = input.at(i);
    let recess = match w.at(1) {
        Value::Null => None,
        r => Some((finite(r, 0)?, finite(r, 1)?)),
    };
    let hub = match w.at(2) {
        Value::Null => None,
        h => Some((finite(h, 0)?, finite(h, 1)?, finite(h, 2)?)),
    };
    let bore = match w.at(3) {
        Value::Null => None,
        b => {
            let key = if finite(b, 1)? != 0.0 { Some((finite(b, 2)?, finite(b, 3)?)) } else { None };
            Some((finite(b, 0)?, key))
        }
    };
    let holes = match w.at(4) {
        Value::Null => None,
        h => Some((finite(h, 0)?, finite(h, 1)?, finite(h, 2)?)),
    };
    Ok(WheelArg { face_width: finite(w, 0)?, recess, hub, bore, holes })
}

/// A spur gear: its pitch diameter, teeth, pressure angle, which profile (involute or simplified) and its wheel.
struct SpurGear {
    pitch: f64,
    teeth: f64,
    pressure_angle: f64,
    involute: bool,
    simplified: bool,
    wheel: WheelArg,
}

/// spurGearFront for a wheel built by the caller (a worm gear's front view): involute teeth when `involute`, else the
/// simplified circle, as spurGearFrontTs takes them.
pub(crate) fn spur_front_of(pitch: f64, teeth: f64, pressure_angle: f64, involute: bool, wheel: WheelArg, beyond: Option<f64>) -> Drawing {
    spur_gear_front(&SpurGear { pitch, teeth, pressure_angle, involute, simplified: !involute, wheel }, beyond)
}

/// The gear arguments: [pitchDiameter, teeth, pressureAngle, profile, wheel] (beyond follows at 5, read by the caller).
fn spur_gear(input: &Value) -> Result<SpurGear, String> {
    let profile = word(input, 3);
    Ok(SpurGear {
        pitch: num(input, 0)?,
        teeth: num(input, 1)?,
        pressure_angle: num(input, 2)?,
        involute: profile == "involute",
        simplified: profile == "simplified",
        wheel: wheel_arg(input, 4)?,
    })
}

struct Flank {
    r: f64,
    off: f64,
}

/// A spur gear's outline with involute teeth, the first tooth pointing up.
fn involute_outline(g: &SpurGear) -> Vec<P> {
    let n = g.teeth;
    let s = gear_sizes(g.pitch, n, g.pressure_angle);
    let ro = s.outside / 2.0;
    let rr = s.root / 2.0;
    let rb = s.base / 2.0;
    let phi = (g.pressure_angle * PI) / 180.0;
    // a tooth spans half the circular pitch at the pitch circle; its flanks leave the base circle this far either side of its middle
    let beta = PI / (2.0 * n) + js::tan(phi) - phi;
    let from = js::max(rb, rr);
    let flank = |k: usize| -> Vec<Flank> {
        (0..=k)
            .map(|i| {
                let r = from + ((ro - from) * i as f64) / k as f64;
                Flank { r, off: js::max(0.0, beta - involute_angle(rb, r)) }
            })
            .collect()
    };
    let up = flank(FLANK_STEPS);
    let tip_off = up[up.len() - 1].off;
    let root_off = up[0].off;
    let mut pts: Vec<P> = Vec::new();
    let mut t = 0.0_f64;
    while t < n {
        let c = PI / 2.0 + (2.0 * PI * t) / n;
        // the flank on the clockwise side, from the root out
        if rr < rb {
            pts.push(polar(rr, c - beta));
        }
        for f in &up {
            pts.push(polar(f.r, c - f.off));
        }
        for i in 1..TIP_STEPS {
            pts.push(polar(ro, c - tip_off + (2.0 * tip_off * i as f64) / TIP_STEPS as f64));
        }
        for f in up.iter().rev() {
            pts.push(polar(f.r, c + f.off));
        }
        if rr < rb {
            pts.push(polar(rr, c + beta));
        }
        // the root, round to the next tooth
        let a0 = c + (if rr < rb { beta } else { root_off });
        let a1 = c + (2.0 * PI) / n - (if rr < rb { beta } else { root_off });
        for i in 1..ROOT_STEPS {
            pts.push(polar(rr, a0 + ((a1 - a0) * i as f64) / ROOT_STEPS as f64));
        }
        t += 1.0;
    }
    pts
}

/// circlePoints: a plain circle's points, centred on the origin.
pub(crate) fn circle_points(r: f64) -> Vec<P> {
    (0..CIRCLE_STEPS).map(|i| polar(r, (2.0 * PI * i as f64) / CIRCLE_STEPS as f64)).collect()
}

/// wheelFront: a wheel seen down its axis. `outline` is its teeth (or circle); the bore with its keyway at the top as an
/// outline over it, the hub, recess and web holes as circles; the pitch circle when `pitch` or with `beyond`; with `beyond`
/// the centre lines reaching that far past the `outside` diameter.
pub(crate) fn wheel_front(g: &WheelArg, outline: Vec<P>, pitch_diameter: Option<f64>, outside: f64, beyond: Option<f64>, pitch: bool) -> Drawing {
    let mut d = Drawing::default();
    d.outlines.push(outline);
    if let Some((bore_d, key)) = g.bore {
        match key.and_then(|(w, depth)| keyway(bore_d, w, depth, true, None)) {
            Some(k) => d.outlines.extend(k.outlines),
            None => d.circles.push((p(0.0, 0.0), bore_d / 2.0)),
        }
    }
    if let Some((hub_d, _, _)) = g.hub {
        d.circles.push((p(0.0, 0.0), hub_d / 2.0));
    }
    if let Some((_, recess_d)) = g.recess {
        d.circles.push((p(0.0, 0.0), recess_d / 2.0));
    }
    if let Some((count, centre_distance, hole_d)) = g.holes {
        let mut i = 0.0_f64;
        while i < count {
            d.circles.push((polar(centre_distance / 2.0, PI / 2.0 + (2.0 * PI * i) / count), hole_d / 2.0));
            i += 1.0;
        }
    }
    if let Some(pd) = pitch_diameter {
        if beyond.is_some() || pitch {
            d.circles.push((p(0.0, 0.0), pd / 2.0));
        }
    }
    if let Some(b) = beyond {
        let reach = outside / 2.0 + b;
        d.lines.push(vec![p(-reach, 0.0), p(reach, 0.0)]);
        d.lines.push(vec![p(0.0, -reach), p(0.0, reach)]);
    }
    d
}

/// A radial band of a section: from radius r0 to r1, reaching from left to right along the axis.
#[derive(Clone, Copy)]
struct Band {
    r0: f64,
    r1: f64,
    left: f64,
    right: f64,
}

/// halfSection: the outline of the half of a section above the axis made of `bands`, inside out; `sign` -1 turns it below.
fn half_section(bands: &[Band], sign: f64, edge: &[P]) -> Vec<P> {
    let mut pts: Vec<P> = Vec::new();
    let add = |pts: &mut Vec<P>, x: f64, y: f64| {
        let keep = match pts.last() {
            None => true,
            Some(last) => (last.x - x).abs() > 1e-9 || (last.y - y * sign).abs() > 1e-9,
        };
        if keep {
            pts.push(p(x, y * sign));
        }
    };
    add(&mut pts, bands[0].left, bands[0].r0);
    add(&mut pts, bands[0].right, bands[0].r0);
    for (i, b) in bands.iter().enumerate() {
        add(&mut pts, b.right, b.r1);
        if i + 1 < bands.len() {
            add(&mut pts, bands[i + 1].right, b.r1);
        }
    }
    for q in edge {
        add(&mut pts, q.x, q.y);
    }
    for i in (0..bands.len()).rev() {
        let b = bands[i];
        add(&mut pts, b.left, b.r1);
        add(&mut pts, b.left, b.r0);
        if i > 0 {
            add(&mut pts, bands[i - 1].left, b.r0);
        }
    }
    pts
}

/// wheelSide: a wheel cut through its axis, which runs left to right: above and below the axis, the hub, the web and the rim
/// out to `rim`, its outer edge through `edge` (points above the axis, right to left); the bore between them; with `beyond`,
/// the axis and the pitch lines (if it has a pitch circle) reaching that far past it.
pub(crate) fn wheel_side(g: &WheelArg, rim: f64, pitch_diameter: Option<f64>, beyond: Option<f64>, edge: &[P]) -> Drawing {
    let mut d = Drawing::default();
    let bore = g.bore.map_or(0.0, |(bd, _)| bd / 2.0);
    let half = g.face_width / 2.0;
    for sign in [1.0_f64, -1.0] {
        let mut bands: Vec<Band> = Vec::new();
        let key_depth = match g.bore {
            Some((_, Some((_, depth)))) => Some(depth),
            _ => None,
        };
        let mut r = match key_depth {
            Some(depth) if sign > 0.0 => bore + depth,
            _ => bore,
        };
        if let Some((hub_d, hub_left, hub_right)) = g.hub {
            bands.push(Band { r0: r, r1: hub_d / 2.0, left: -half - hub_left, right: half + hub_right });
            r = hub_d / 2.0;
        }
        if let Some((web, recess_d)) = g.recess {
            bands.push(Band { r0: r, r1: recess_d / 2.0, left: -web / 2.0, right: web / 2.0 });
            r = recess_d / 2.0;
        }
        bands.push(Band { r0: r, r1: rim / 2.0, left: -half, right: half });
        d.outlines.push(half_section(&bands, sign, edge));
    }
    if let Some(b) = beyond {
        let hub_left = g.hub.map_or(0.0, |(_, l, _)| l);
        let hub_right = g.hub.map_or(0.0, |(_, _, rt)| rt);
        let left = -half - hub_left - b;
        let right = half + hub_right + b;
        d.lines.push(vec![p(left, 0.0), p(right, 0.0)]);
        if let Some(pd) = pitch_diameter {
            for sign in [1.0_f64, -1.0] {
                d.lines.push(vec![p(-half - b, (sign * pd) / 2.0), p(half + b, (sign * pd) / 2.0)]);
            }
        }
    }
    d
}

/// spurGearFront: a spur gear seen down its axis, its outline the involute teeth (or the outside circle when simplified).
fn spur_gear_front(g: &SpurGear, beyond: Option<f64>) -> Drawing {
    let s = gear_sizes(g.pitch, g.teeth, g.pressure_angle);
    let outline = if g.involute { involute_outline(g) } else { circle_points(s.outside / 2.0) };
    wheel_front(&g.wheel, outline, Some(g.pitch), s.outside, beyond, g.simplified)
}

/// spurGearSide: a spur gear cut through its axis, with its root lines across the rim.
fn spur_gear_side(g: &SpurGear, beyond: Option<f64>) -> Drawing {
    let s = gear_sizes(g.pitch, g.teeth, g.pressure_angle);
    let half = g.wheel.face_width / 2.0;
    let mut d = wheel_side(&g.wheel, s.outside, Some(g.pitch), beyond, &[]);
    for sign in [1.0_f64, -1.0] {
        d.lines.push(vec![p(-half, (sign * s.root) / 2.0), p(half, (sign * s.root) / 2.0)]);
    }
    d
}

/// A spur rack's sizes: module (mm), pressure angle and teeth (degrees and a count), its body's thickness and face width,
/// and its flags (every tooth, the fillet, the pitch line).
struct Rack {
    module: f64,
    pressure_angle: f64,
    teeth: f64,
    thickness: f64,
    face_width: f64,
    all_teeth: bool,
    fillet: bool,
    pitch_line: bool,
}

/// filleted: points rounding the corner at b (from a, on to c) with `radius`; the corner itself when it can't.
fn filleted(a: P, b: P, c: P, radius: f64) -> Vec<P> {
    let u = p(a.x - b.x, a.y - b.y);
    let v = p(c.x - b.x, c.y - b.y);
    let lu = js::hypot(&[u.x, u.y]);
    let lv = js::hypot(&[v.x, v.y]);
    let turn = js::acos(js::max(-1.0, js::min(1.0, (u.x * v.x + u.y * v.y) / (lu * lv))));
    let reach = radius / js::tan(turn / 2.0);
    if !(reach > 0.0) || reach > lu / 2.0 || reach > lv / 2.0 {
        return vec![b];
    }
    let pp = p(b.x + (u.x / lu) * reach, b.y + (u.y / lu) * reach);
    let q = p(b.x + (v.x / lv) * reach, b.y + (v.y / lv) * reach);
    // the arc's centre lies along the corner's bisector
    let bis = p(u.x / lu + v.x / lv, u.y / lu + v.y / lv);
    let lb = js::hypot(&[bis.x, bis.y]);
    let centre_at = radius / js::sin(turn / 2.0);
    let o = p(b.x + (bis.x / lb) * centre_at, b.y + (bis.y / lb) * centre_at);
    let a0 = js::atan2(pp.y - o.y, pp.x - o.x);
    let mut sweep = js::atan2(q.y - o.y, q.x - o.x) - a0;
    if sweep > PI {
        sweep -= 2.0 * PI;
    }
    if sweep < -PI {
        sweep += 2.0 * PI;
    }
    (0..=FILLET_STEPS)
        .map(|i| {
            let pt = polar(radius, a0 + (sweep * i as f64) / FILLET_STEPS as f64);
            p(pt.x + o.x, pt.y + o.y)
        })
        .collect()
}

/// rackTeeth: the tops of a rack's teeth from the left end to the right, the pitch line at y = 0.
fn rack_teeth(r: &Rack) -> Vec<P> {
    let m = r.module;
    let pitch_len = PI * m;
    let tan = js::tan((r.pressure_angle * PI) / 180.0);
    let tip = m;
    let root = -1.25 * m;
    let at_tip = pitch_len / 4.0 - tip * tan;
    let at_root = pitch_len / 4.0 - root * tan;
    let mut pts: Vec<P> = Vec::new();
    let mut i = 0.0_f64;
    while i < r.teeth {
        let c = (i + 0.5) * pitch_len;
        pts.push(p(c - at_root, root));
        pts.push(p(c - at_tip, tip));
        pts.push(p(c + at_tip, tip));
        pts.push(p(c + at_root, root));
        i += 1.0;
    }
    pts
}

/// spurRack: a rack with its pitch line's left end at the origin and its teeth up; from the front, from the top, or from the side.
fn spur_rack(r: &Rack, view: &str, beyond: f64) -> Drawing {
    let mut d = Drawing::default();
    let m = r.module;
    let length = r.teeth * PI * m;
    let top = m;
    let bottom = -1.25 * m - r.thickness;
    let teeth = rack_teeth(r);
    if view == "front" {
        let some = !r.all_teeth && r.teeth > 3.0;
        // two teeth at each end: the first whole, the second's near flank up to the tips' line
        let mut profile: Vec<P> = if some {
            teeth[..6].iter().chain(teeth[teeth.len() - 6..].iter()).copied().collect()
        } else {
            teeth.clone()
        };
        if r.fillet {
            let mut body = vec![p(0.0, -1.25 * m)];
            body.extend(profile.iter().copied());
            body.push(p(length, -1.25 * m));
            let mut out: Vec<P> = Vec::new();
            for i in 0..body.len() - 2 {
                let pt = body[i + 1];
                if pt.y < 0.0 {
                    out.extend(filleted(body[i], pt, body[i + 2], RACK_FILLET * m));
                } else {
                    out.push(pt);
                }
            }
            profile = out;
        }
        let mut outline = vec![p(0.0, bottom), p(length, bottom), p(length, -1.25 * m)];
        outline.extend(profile.iter().rev().copied());
        outline.push(p(0.0, -1.25 * m));
        d.outlines.push(outline);
        // under the tips' line, the roots' line where teeth are left out
        if some {
            d.lines.push(vec![p(teeth[4].x, -1.25 * m), p(teeth[teeth.len() - 5].x, -1.25 * m)]);
        }
        if r.pitch_line {
            d.lines.push(vec![p(-beyond, 0.0), p(length + beyond, 0.0)]);
        }
        return d;
    }
    if view == "top" {
        let w = r.face_width;
        d.outlines.push(vec![p(0.0, 0.0), p(length, 0.0), p(length, w), p(0.0, w)]);
        for q in &teeth {
            if q.x > 1e-9 && q.x < length - 1e-9 {
                d.lines.push(vec![p(q.x, 0.0), p(q.x, w)]);
            }
        }
        return d;
    }
    let w = r.face_width;
    d.outlines.push(vec![p(0.0, bottom), p(w, bottom), p(w, top), p(0.0, top)]);
    d.lines.push(vec![p(0.0, -1.25 * m), p(w, -1.25 * m)]);
    if r.pitch_line {
        d.lines.push(vec![p(-beyond, 0.0), p(w + beyond, 0.0)]);
    }
    d
}

/// Points as a flat [x0, y0, ...] list; a list that is not whole pairs is handed to the TypeScript.
fn flat_points(v: &Value) -> Result<Vec<P>, String> {
    let xs = v.nums().ok_or_else(|| to_typescript("a list of points"))?;
    if xs.len() % 2 != 0 {
        return Err(to_typescript("a list of points"));
    }
    Ok(xs.chunks(2).map(|c| p(c[0], c[1])).collect())
}

/// The module's operations of this file (ops 101 to 105, own 1 to 5).
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // spurGearFront(g, beyond): [pitchDiameter, teeth, pressureAngle, profile, wheel, beyond]
        1 => {
            let g = spur_gear(input)?;
            Ok(drawing_value(&spur_gear_front(&g, opt_num(input, 5)?)))
        }
        // spurGearSide(g, beyond): the same arguments
        2 => {
            let g = spur_gear(input)?;
            Ok(drawing_value(&spur_gear_side(&g, opt_num(input, 5)?)))
        }
        // spurRack(r, view, beyond): [module, pressureAngle, teeth, thickness, faceWidth, allTeeth, fillet, pitchLine, view, beyond]
        3 => {
            let r = Rack {
                module: num(input, 0)?,
                pressure_angle: num(input, 1)?,
                teeth: num(input, 2)?,
                thickness: num(input, 3)?,
                face_width: num(input, 4)?,
                all_teeth: num(input, 5)? != 0.0,
                fillet: num(input, 6)? != 0.0,
                pitch_line: num(input, 7)? != 0.0,
            };
            Ok(drawing_value(&spur_rack(&r, word(input, 8), num(input, 9)?)))
        }
        // wheelFront(wheel, outline, pitchDiameter, outside, beyond, pitch): the outline as flat points
        4 => {
            let g = wheel_arg(input, 0)?;
            let outline = flat_points(input.at(1))?;
            let d = wheel_front(&g, outline, opt_num(input, 2)?, num(input, 3)?, opt_num(input, 4)?, num(input, 5)? != 0.0);
            Ok(drawing_value(&d))
        }
        // wheelSide(wheel, rim, pitchDiameter, beyond, edge): the edge as flat points
        5 => {
            let g = wheel_arg(input, 0)?;
            let rim = num(input, 1)?;
            let edge = flat_points(input.at(4))?;
            Ok(drawing_value(&wheel_side(&g, rim, opt_num(input, 2)?, opt_num(input, 3)?, &edge)))
        }
        _ => Err(format!("no operation {own} in gear_shapes")),
    }
}
