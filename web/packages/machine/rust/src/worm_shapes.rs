//! wormShapes.ts in Rust, step for step: the same float operations in the same order as the TypeScript bodies (the `*Ts`
//! functions there, which run without machine.wasm). Module 8: wormDrawing 801, a worm in one of its five views. The worm
//! gear (wormGearDrawing) follows in this file.
//!
//! Crossing, a worm: [pitchDiameter, axialPitch, pressureAngle, starts, faceWidth, profile, hubOn, hubDiameter, hubLeft,
//! hubRight, boreOn, boreDiameter, keyOn, keyWidth, keyDepth] (the profile is a word; the flags are 0 or 1; the numbers of an
//! absent hub or bore or key are 0), then the view (a word) and beyond (or null).
//!
//! A detailed worm's front views step the thread by its axial pitch. A pitch that is not above 0, or a face more than 2000
//! turns long, would step for ever (or for a very long time) in the TypeScript, so both bodies refuse it: the TypeScript
//! throws, and the module hands the call over to it. A non-finite number is handed over too, as in machine_shapes.rs.

use std::f64::consts::PI;

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

use crate::machine_shapes::{drawing_value, keyway, num, opt_num, p, word, Drawing, P};
use crate::shaft_shapes::clip_x;

/// points along a thread's helix seen from the front
const HELIX_STEPS: usize = 16;

/// the most turns a detailed worm's front view steps through (its face over its axial pitch)
pub(crate) const MAX_TURNS: f64 = 2000.0;

/// A worm's bore: its diameter, and its keyway's (width, depth) when keyed.
#[derive(Clone, Copy)]
pub(crate) struct Bore {
    pub diameter: f64,
    pub key: Option<(f64, f64)>,
}

/// A worm's or worm gear's hub: its diameter, and how far it stands out of the left and right faces.
#[derive(Clone, Copy)]
pub(crate) struct Hub {
    pub diameter: f64,
    pub left: f64,
    pub right: f64,
}

/// A worm's sizes, as wormDrawing takes them.
pub(crate) struct Worm {
    pub pitch_diameter: f64,
    pub axial_pitch: f64,
    pub pressure_angle: f64,
    pub starts: f64,
    pub face_width: f64,
    /// the profile is schematic (anything else is drawn in detail, as the TypeScript does)
    pub schematic: bool,
    /// the profile is detailed (the thread's edge steps by the pitch)
    pub detailed: bool,
    pub hub: Option<Hub>,
    pub bore: Option<Bore>,
}

/// wormSizes: a worm's module, lead, outside and root diameters.
pub(crate) struct Sizes {
    pub module: f64,
    pub lead: f64,
    pub outside: f64,
    pub root: f64,
}

pub(crate) fn worm_sizes(w: &Worm) -> Sizes {
    let module = w.axial_pitch / PI;
    let lead = w.starts * w.axial_pitch;
    Sizes {
        module,
        lead,
        outside: w.pitch_diameter + 2.0 * module,
        root: w.pitch_diameter - 2.5 * module,
    }
}

fn worm_arg(input: &Value) -> Result<(Worm, Option<f64>, String), String> {
    let hub = if num(input, 6)? != 0.0 {
        Some(Hub { diameter: num(input, 7)?, left: num(input, 8)?, right: num(input, 9)? })
    } else {
        None
    };
    let bore = if num(input, 10)? != 0.0 {
        let key = if num(input, 12)? != 0.0 { Some((num(input, 13)?, num(input, 14)?)) } else { None };
        Some(Bore { diameter: num(input, 11)?, key })
    } else {
        None
    };
    let profile = word(input, 5);
    let w = Worm {
        pitch_diameter: num(input, 0)?,
        axial_pitch: num(input, 1)?,
        pressure_angle: num(input, 2)?,
        starts: num(input, 3)?,
        face_width: num(input, 4)?,
        schematic: profile == "schematic",
        detailed: profile == "detailed",
        hub,
        bore,
    };
    Ok((w, opt_num(input, 16)?, word(input, 15).to_string()))
}

/// threadHeight: the thread's height above the axis at `x`, its teeth centred on `offset` and every axial pitch from it.
fn thread_height(w: &Worm, offset: f64, x: f64) -> f64 {
    let s = worm_sizes(w);
    if w.schematic {
        return s.outside / 2.0;
    }
    let tan = js::tan((w.pressure_angle * PI) / 180.0);
    let tip = w.axial_pitch / 4.0 - s.module * tan;
    let foot = w.axial_pitch / 4.0 + 1.25 * s.module * tan;
    let u = (js::rem(js::rem(x - offset, w.axial_pitch) + 1.5 * w.axial_pitch, w.axial_pitch) - w.axial_pitch / 2.0).abs();
    if u <= tip {
        s.outside / 2.0
    } else if u >= foot {
        s.root / 2.0
    } else {
        s.outside / 2.0 - ((u - tip) / (foot - tip)) * (s.outside / 2.0 - s.root / 2.0)
    }
}

/// threadEdge: the thread's edge above the axis from the left face to the right, through every corner of its profile.
fn thread_edge(w: &Worm, offset: f64) -> Vec<P> {
    let half = w.face_width / 2.0;
    let s = worm_sizes(w);
    let mut xs: Vec<f64> = vec![-half, half];
    if w.detailed {
        let tan = js::tan((w.pressure_angle * PI) / 180.0);
        let corners = [w.axial_pitch / 4.0 - s.module * tan, w.axial_pitch / 4.0 + 1.25 * s.module * tan];
        let mut k = ((-half - offset) / w.axial_pitch).floor() - 1.0;
        while offset + k * w.axial_pitch < half + w.axial_pitch {
            let c = offset + k * w.axial_pitch;
            for d in corners {
                for x in [c - d, c + d] {
                    if x > -half && x < half {
                        xs.push(x);
                    }
                }
            }
            k += 1.0;
        }
    }
    xs.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    xs.into_iter().map(|x| p(x, thread_height(w, offset, x))).collect()
}

/// helix: a helix of the thread seen from the front, from the top at `x0` round the near side to the bottom half a lead on, at radius `r`, cut to the face.
fn helix(w: &Worm, x0: f64, r: f64) -> Vec<Vec<P>> {
    let s = worm_sizes(w);
    let half = w.face_width / 2.0;
    let pts: Vec<P> = (0..=HELIX_STEPS)
        .map(|i| {
            let t = (PI * i as f64) / HELIX_STEPS as f64;
            p(x0 + (s.lead * t) / (2.0 * PI), r * js::cos(t))
        })
        .collect();
    clip_x(&pts, -half, half)
}

/// hubsBeyond: the hubs standing out of the faces, as three sides each.
fn hubs_beyond(d: &mut Drawing, face_width: f64, hub: Option<Hub>) {
    let Some(h) = hub else { return };
    let half = face_width / 2.0;
    let r = h.diameter / 2.0;
    for (sgn, reach) in [(-1.0_f64, h.left), (1.0, h.right)] {
        if reach > 0.0 {
            d.lines.push(vec![p(sgn * half, r), p(sgn * (half + reach), r), p(sgn * (half + reach), -r), p(sgn * half, -r)]);
        }
    }
}

/// wormFront: the worm seen from the front, its axis left to right: the threads' outline and helices (schematic: the outside with root lines).
fn worm_front(w: &Worm) -> Drawing {
    let mut d = Drawing::default();
    let half = w.face_width / 2.0;
    let s = worm_sizes(w);
    let top = thread_edge(w, 0.0);
    let mut bottom: Vec<P> = thread_edge(w, s.lead / 2.0).into_iter().map(|q| p(q.x, -q.y)).collect();
    bottom.reverse();
    let mut outline = top;
    outline.extend(bottom);
    d.outlines.push(outline);
    if w.schematic {
        for sgn in [1.0_f64, -1.0] {
            d.lines.push(vec![p(-half, (sgn * s.root) / 2.0), p(half, (sgn * s.root) / 2.0)]);
        }
    } else {
        let tan = js::tan((w.pressure_angle * PI) / 180.0);
        let tip = w.axial_pitch / 4.0 - s.module * tan;
        let foot = w.axial_pitch / 4.0 + 1.25 * s.module * tan;
        // each thread's crest edges, and the edges of the root between threads, wind round the near side
        let mut c = -((half + s.lead) / w.axial_pitch).ceil() * w.axial_pitch;
        while c < half + w.axial_pitch {
            for x in [c - tip, c + tip] {
                d.lines.extend(helix(w, x, s.outside / 2.0));
            }
            for x in [c + foot, c + w.axial_pitch - foot] {
                d.lines.extend(helix(w, x, s.root / 2.0));
            }
            c += w.axial_pitch;
        }
    }
    hubs_beyond(&mut d, w.face_width, w.hub);
    d
}

/// boreRadii: the bore's radius above (through its keyway) and below the axis.
fn bore_radii(bore: Option<Bore>) -> (f64, f64) {
    match bore {
        None => (0.0, 0.0),
        Some(b) => (b.diameter / 2.0 + b.key.map(|k| k.1).unwrap_or(0.0), b.diameter / 2.0),
    }
}

/// wormHalf: one half of a section along a worm's axis (`sign` 1 above, -1 below), its outer edge `edge` (above the axis).
fn worm_half(w: &Worm, sign: f64, edge: &[P]) -> Vec<P> {
    let half = w.face_width / 2.0;
    let (above, below) = bore_radii(w.bore);
    let b = if sign > 0.0 { above } else { below };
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
    if let Some(h) = w.hub {
        let left = -half - h.left;
        let right = half + h.right;
        let r = h.diameter / 2.0;
        add(&mut pts, left, b);
        add(&mut pts, right, b);
        add(&mut pts, right, r);
        add(&mut pts, half, r);
        for q in edge.iter().rev() {
            add(&mut pts, q.x, q.y);
        }
        add(&mut pts, -half, r);
        add(&mut pts, left, r);
    } else {
        add(&mut pts, -half, b);
        add(&mut pts, half, b);
        for q in edge.iter().rev() {
            add(&mut pts, q.x, q.y);
        }
    }
    pts
}

/// wormFrontSection: the worm cut along its axis: above and below, the thread's teeth (schematic: the outside with root lines), the hubs and the bore.
fn worm_front_section(w: &Worm) -> Drawing {
    let mut d = Drawing::default();
    let s = worm_sizes(w);
    let upper = worm_half(w, 1.0, &thread_edge(w, 0.0));
    let lower = worm_half(w, -1.0, &thread_edge(w, s.lead / 2.0));
    d.outlines.push(upper);
    d.outlines.push(lower);
    if w.schematic {
        let half = w.face_width / 2.0;
        for sgn in [1.0_f64, -1.0] {
            d.lines.push(vec![p(-half, (sgn * s.root) / 2.0), p(half, (sgn * s.root) / 2.0)]);
        }
    }
    d
}

/// boreFront: the bore with its keyway at the top, or a plain bore, as an outline or a circle.
fn bore_front(d: &mut Drawing, bore: Option<Bore>) {
    let Some(b) = bore else { return };
    let k = match b.key {
        Some((width, depth)) => keyway(b.diameter, width, depth, true, None),
        None => None,
    };
    match k {
        Some(kw) => d.outlines.extend(kw.outlines),
        None => d.circles.push((p(0.0, 0.0), b.diameter / 2.0)),
    }
}

/// hubEnds: where a worm's hub ends on the left and right.
fn hub_ends(w: &Worm) -> (f64, f64) {
    let half = w.face_width / 2.0;
    let left_reach = w.hub.map(|h| h.left).unwrap_or(0.0);
    let right_reach = w.hub.map(|h| h.right).unwrap_or(0.0);
    (-half - js::max(0.0, left_reach), half + js::max(0.0, right_reach))
}

/// wormDrawing: a worm in `view` (see worm_shapes.rs's header and wormShapes.ts).
fn worm_drawing(w: &Worm, view: &str, beyond: Option<f64>) -> Drawing {
    let s = worm_sizes(w);
    let o = p(0.0, 0.0);
    if view == "front" || view == "frontSection" {
        let mut d = if view == "front" { worm_front(w) } else { worm_front_section(w) };
        if let Some(b) = beyond {
            let (left, right) = hub_ends(w);
            let half = w.face_width / 2.0;
            d.lines.push(vec![p(left - b, 0.0), p(right + b, 0.0)]);
            for sgn in [1.0_f64, -1.0] {
                d.lines.push(vec![p(-half - b, (sgn * w.pitch_diameter) / 2.0), p(half + b, (sgn * w.pitch_diameter) / 2.0)]);
            }
        }
        return d;
    }
    let mut d = Drawing::default();
    d.circles.push((o, s.outside / 2.0));
    if view == "sideSection" {
        d.circles.push((o, s.root / 2.0));
    } else if let Some(h) = w.hub {
        let reach = if view == "right" { h.right } else { h.left };
        if reach != 0.0 {
            d.circles.push((o, h.diameter / 2.0));
        }
    }
    bore_front(&mut d, w.bore);
    if let Some(b) = beyond {
        d.circles.push((o, w.pitch_diameter / 2.0));
        let reach = s.outside / 2.0 + b;
        d.lines.push(vec![p(-reach, 0.0), p(reach, 0.0)]);
        d.lines.push(vec![p(0.0, -reach), p(0.0, reach)]);
    }
    d
}

/// The module's operations of this file so far (op 801, own 1).
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // wormDrawing(worm, view, beyond)
        1 => {
            let (w, beyond, view) = worm_arg(input)?;
            // a detailed worm's front views step through every turn of the face: refused past MAX_TURNS, as wormDrawingTs does
            if (view == "front" || view == "frontSection") && !w.schematic {
                if !(w.axial_pitch > 0.0 && w.face_width / w.axial_pitch <= MAX_TURNS) {
                    return Err(to_typescript("a worm's thread is drawn turn by turn: its pitch above 0 and at most 2000 turns"));
                }
            }
            Ok(drawing_value(&worm_drawing(&w, &view, beyond)))
        }
        _ => Err(format!("no operation {own} in worm_shapes")),
    }
}
