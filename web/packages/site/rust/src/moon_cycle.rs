//! The Moon Cycle's own geometry (packages/site/src/studies/moonCycle.ts's cycleFrameTs), module 48, op 4801: the eight places
//! round the orbit (each place's orbit point, its face, the line from the moon to its face, and the anchor its name is set at),
//! the orbit arrow, and the chosen date's place on the orbit (its moon, the line from the Earth and the caption's anchor).
//! Positions are polar about the origin (draw.ts's polar: c.x + r cos t, c.y + r sin t with t = deg PI / 180). The phase of the
//! date is astro's (moonPhase, given by its angle); the words, the discs and the pens stay in the kind.
//!
//! Input: one Float64Array [size, text, small, hasDate (1 or 0), date phase angle, ...]. The sizes of the discs and the orbit are
//! the kind's fractions of Size, kept here too (ORBIT 0.27, FACES 0.42, FACE 0.05, MOON 0.028, EARTH 0.07).
//! Output: for each of the eight places (every 45 degrees from 0): angle, orbit x y, face x y, line from x y to x y, label x y
//! (11 numbers each); then the orbit arrow's two ends (x y, x y); then the date: moon x y, line from x y to x y (zeros when
//! hasDate is 0); then the caption's anchor x y.

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

const ORBIT: f64 = 0.27;
const FACES: f64 = 0.42;
const FACE: f64 = 0.05;
const MOON: f64 = 0.028;
const EARTH: f64 = 0.07;

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => frame(input),
        _ => Err(format!("no operation {own} in moon_cycle")),
    }
}

thread_local! {
    /// the last sixteen angles' sines and cosines, by the angle's bits (the spokes and the arrow come round every call)
    static TRIG: std::cell::RefCell<[(u64, f64, f64); 16]> = const { std::cell::RefCell::new([(u64::MAX, 0.0, 0.0); 16]) };
}

/// (cos, sin) of t, as js::cos and js::sin give them.
fn cos_sin(t: f64) -> (f64, f64) {
    let key = t.to_bits();
    let slot = ((key ^ (key >> 29)) as usize) & 15;
    let hit = TRIG.with(|c| {
        let e = c.borrow()[slot];
        (e.0 == key).then_some((e.1, e.2))
    });
    if let Some(v) = hit {
        return v;
    }
    let v = (js::cos(t), js::sin(t));
    TRIG.with(|c| c.borrow_mut()[slot] = (key, v.0, v.1));
    v
}

/// draw.ts's polar about the origin: a point r away at `deg` degrees counter-clockwise from the right.
fn polar(r: f64, deg: f64) -> (f64, f64) {
    let t = (deg * std::f64::consts::PI) / 180.0;
    let (c, s) = cos_sin(t);
    (0.0 + r * c, 0.0 + r * s)
}

fn frame(input: &Value) -> Result<Value, String> {
    let f = match input.at(0) {
        Value::F64s(f) => f,
        _ => return Err(to_typescript("the moon cycle input must be a Float64Array")),
    };
    let mut out: Vec<f64> = Vec::with_capacity(8 * 11 + 4 + 7);
    frame_into(f, &mut out)?;
    Ok(Value::F64s(out))
}

/// The cycle's numbers (the layout in the module's header), written onto `out` (the fast lane's answer buffer).
pub fn frame_into(f: &[f64], out: &mut Vec<f64>) -> Result<(), String> {
    if f.len() < 5 {
        return Err(to_typescript("the moon cycle input is too short"));
    }
    let size = f[0];
    let text = f[1];
    let small = f[2];
    let has_date = f[3] != 0.0;
    let date_angle = f[4];

    let r_label = (FACES + FACE) * size + text * 0.8;
    for i in 0..8 {
        let a = (i * 45) as f64;
        let orbit = polar(ORBIT * size, a);
        let face = polar(FACES * size, a);
        let line_a = polar(ORBIT * size + MOON * size * 1.6, a);
        let line_b = polar(FACES * size - FACE * size * 1.1, a);
        let label = polar(r_label, a);
        out.extend_from_slice(&[a, orbit.0, orbit.1, face.0, face.1, line_a.0, line_a.1, line_b.0, line_b.1, label.0, label.1]);
    }
    // the orbit's arrow, counter-clockwise from 16 to 29 degrees
    let arrow_a = polar(ORBIT * size, 16.0);
    let arrow_b = polar(ORBIT * size, 29.0);
    out.extend_from_slice(&[arrow_a.0, arrow_a.1, arrow_b.0, arrow_b.1]);
    // the chosen date's place on the orbit, its line from the Earth, and the caption's anchor
    if has_date {
        let m = polar(ORBIT * size, date_angle);
        let line_a = polar(EARTH * size, date_angle);
        let line_b = polar(ORBIT * size - MOON * size * 1.8, date_angle);
        out.extend_from_slice(&[m.0, m.1, line_a.0, line_a.1, line_b.0, line_b.1]);
    } else {
        out.extend_from_slice(&[0.0; 6]);
    }
    out.extend_from_slice(&[0.0, -(r_label + small * 4.6)]);
    Ok(())
}
