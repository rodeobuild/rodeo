//! The sun section's beams (packages/site/src/studies/sunSection.ts's sunFrameTs), module 39, op 3901: for each day's profile
//! angle, the sunlit patch through the window (beamOf), the share the overhang shades (shadeOf) and, where no direct sun gets
//! in, the point where the blocked ray stops (blockedStop). The room's section is the sanitised one (sectionOf, in TypeScript).
//!
//! Input: one Float64Array [depth, height, sill, head, overhang, n, then for each day: present (1 or 0), profile angle].
//! Output: for each day: beam (1 or 0), then when a beam: the patch's point count and its points (x y), the limit x y, the
//! landing x y, the floor flag and its two ends, the wall flag and its two heights, the penetration, the shaded share; then the
//! stop flag and, when set, its x y. A day not present gives 0 and 0.
//! js::tan, js::cos, js::sin, js::min and js::max keep the values equal to the TypeScript's to the bit.

use rodeo_format::wasm::to_typescript;
use rodeo_format::{js, Value};

const WALL: f64 = 0.3;
const SHADE_THICK: f64 = 0.15;

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => frame(input),
        _ => Err(format!("no operation {own} in sun_section")),
    }
}

#[derive(Clone, Copy)]
struct Section {
    depth: f64,
    height: f64,
    sill: f64,
    head: f64,
    overhang: f64,
}

#[derive(Clone, Copy)]
struct Pt {
    x: f64,
    y: f64,
}

fn rad() -> f64 {
    std::f64::consts::PI / 180.0
}

/// shadeOf: the share of the window the overhang shades at profile angle p, 0 to 1.
fn shade_of(s: &Section, p: f64) -> f64 {
    if !(s.overhang > 0.0) || !(s.head > s.sill) {
        return 0.0;
    }
    let shaded = js::min(s.head - s.sill, s.overhang * js::tan(p * rad()));
    js::max(0.0, shaded) / (s.head - s.sill)
}

pub struct Beam {
    pub polygon: Vec<Pt>,
    pub limit: Pt,
    pub landing: Pt,
    pub floor: Option<[f64; 2]>,
    pub wall: Option<[f64; 2]>,
    pub penetration: f64,
    pub shaded: f64,
}

/// beamOf: the beam through the window at profile angle p, or None when no direct sun gets in.
fn beam_of(s: &Section, p: f64) -> Option<Beam> {
    let t = js::tan(p * rad());
    if !(t > 1e-9) || !t.is_finite() {
        return None;
    }
    let xb = WALL + s.depth;
    let upper = |x: f64| s.head - (x + s.overhang) * t;
    let lower = |x: f64| s.sill - (x - WALL) * t;
    if upper(WALL) <= s.sill {
        return None;
    }
    let x_u = -s.overhang + s.head / t;
    let x_l = WALL + s.sill / t;
    let e_u = if x_u <= xb { Pt { x: x_u, y: 0.0 } } else { Pt { x: xb, y: upper(xb) } };
    let e_l = if x_l <= xb { Pt { x: x_l, y: 0.0 } } else { Pt { x: xb, y: lower(xb) } };
    let mut polygon = vec![Pt { x: WALL, y: upper(WALL) }, e_u];
    if e_u.x == xb && e_l.x < xb {
        polygon.push(Pt { x: xb, y: 0.0 });
    }
    polygon.push(e_l);
    polygon.push(Pt { x: WALL, y: s.sill });
    Some(Beam {
        polygon,
        limit: Pt { x: -s.overhang, y: s.head },
        landing: e_u,
        floor: if x_l < xb { Some([x_l, js::min(x_u, xb)]) } else { None },
        wall: if x_u > xb { Some([js::max(0.0, lower(xb)), upper(xb)]) } else { None },
        penetration: js::min(s.depth, x_u - WALL),
        shaded: shade_of(s, p),
    })
}

fn cross(a: Pt, b: Pt) -> f64 {
    a.x * b.y - a.y * b.x
}

/// blockedStop: where a blocked ray stops (None when direct sun gets in, or nothing is blocked).
fn blocked_stop(s: &Section, p: f64) -> Option<Pt> {
    if beam_of(s, p).is_some() {
        return None;
    }
    let r = Pt { x: -js::cos(p * rad()), y: js::sin(p * rad()) };
    let o = Pt { x: WALL, y: s.sill };
    let h = s.head;
    let t = SHADE_THICK;
    let mut segments: Vec<(Pt, Pt)> = vec![
        (Pt { x: 0.0, y: h }, Pt { x: 0.0, y: s.height }),
        (Pt { x: 0.0, y: h }, Pt { x: WALL, y: h }),
    ];
    if s.overhang > 0.0 {
        let ov = -s.overhang;
        segments.push((Pt { x: ov, y: h }, Pt { x: 0.0, y: h }));
        segments.push((Pt { x: ov, y: h }, Pt { x: ov, y: h + t }));
        segments.push((Pt { x: ov, y: h + t }, Pt { x: 0.0, y: h + t }));
    }
    let mut best: Option<Pt> = None;
    let mut best_k = f64::INFINITY;
    for (a, b) in segments {
        let q = Pt { x: b.x - a.x, y: b.y - a.y };
        let w = Pt { x: a.x - o.x, y: a.y - o.y };
        let den = cross(r, q);
        if den.abs() < 1e-12 {
            continue;
        }
        let k = cross(w, q) / den;
        let u = cross(w, r) / den;
        if k > 1e-9 && u >= -1e-9 && u <= 1.0 + 1e-9 && k < best_k {
            best_k = k;
            best = Some(Pt { x: o.x + k * r.x, y: o.y + k * r.y });
        }
    }
    best
}

fn frame(input: &Value) -> Result<Value, String> {
    let f = match input.at(0) {
        Value::F64s(f) => f,
        _ => return Err(to_typescript("the sun section input must be a Float64Array")),
    };
    if f.len() < 6 {
        return Err(to_typescript("the sun section input is too short"));
    }
    let s = Section { depth: f[0], height: f[1], sill: f[2], head: f[3], overhang: f[4] };
    let n = f[5] as usize;
    if f.len() != 6 + 2 * n {
        return Err(to_typescript("the sun section input is the wrong length"));
    }
    let mut out: Vec<f64> = Vec::new();
    for i in 0..n {
        let present = f[6 + 2 * i] != 0.0;
        let p = f[7 + 2 * i];
        if !present {
            out.push(0.0);
            out.push(0.0);
            continue;
        }
        match beam_of(&s, p) {
            Some(b) => {
                out.push(1.0);
                out.push(b.polygon.len() as f64);
                for q in &b.polygon {
                    out.push(q.x);
                    out.push(q.y);
                }
                out.extend_from_slice(&[b.limit.x, b.limit.y, b.landing.x, b.landing.y]);
                match b.floor {
                    Some(fl) => out.extend_from_slice(&[1.0, fl[0], fl[1]]),
                    None => out.extend_from_slice(&[0.0, 0.0, 0.0]),
                }
                match b.wall {
                    Some(wl) => out.extend_from_slice(&[1.0, wl[0], wl[1]]),
                    None => out.extend_from_slice(&[0.0, 0.0, 0.0]),
                }
                out.push(b.penetration);
                out.push(b.shaded);
                out.push(0.0);
            }
            None => {
                out.push(0.0);
                match blocked_stop(&s, p) {
                    Some(q) => {
                        out.push(1.0);
                        out.push(q.x);
                        out.push(q.y);
                    }
                    None => out.push(0.0),
                }
            }
        }
    }
    Ok(Value::F64s(out))
}
