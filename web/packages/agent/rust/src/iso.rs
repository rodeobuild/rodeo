//! iso.ts in Rust, operations 201 to 399 (the module's operation less 200 is this module's own number): readDrawn (1,
//! module 201), findAxes (2, module 202) and readDrawn for a list of lines (3, module 203), with projection, which
//! findAxes needs. unprojectIso (4, module 204) is in unproject.rs.
//! Each expression keeps the TypeScript's grouping and order, so the values are the same to the bit.

use crate::readplan::{fail, list, pt_of_num, Pt};
use rodeo_format::js;
use rodeo_format::{Obj, Value};

pub(crate) type V3 = [f64; 3];

/// lines within this angle of an axis's direction run along it (degrees)
pub(crate) const AXIS_DEGREES: f64 = 0.75;
/// peaks of the angle histogram at least this far apart are different axes
const PEAK_SEPARATION: f64 = 12.0;
const AXIS_NAMES: [&str; 3] = ["x", "y", "z"];
const PLANES: [(usize, usize); 3] = [(0, 1), (0, 2), (1, 2)];

pub(crate) fn dot2(a: Pt, b: Pt) -> f64 {
    a.0 * b.0 + a.1 * b.1
}

pub(crate) fn cross2(a: Pt, b: Pt) -> f64 {
    a.0 * b.1 - a.1 * b.0
}

pub(crate) fn sub2(a: Pt, b: Pt) -> Pt {
    (a.0 - b.0, a.1 - b.1)
}

pub(crate) fn len2(a: Pt) -> f64 {
    js::hypot2(a.0, a.1)
}

pub(crate) fn dot3(a: V3, b: V3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

pub(crate) fn cross3(a: V3, b: V3) -> V3 {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

pub(crate) fn norm3(a: V3) -> f64 {
    js::hypot3(a[0], a[1], a[2])
}

/// iso.ts's unit3: the vector over its length, a zero length counted as one (`|| 1`).
pub(crate) fn unit3(a: V3) -> V3 {
    let n = norm3(a);
    let d = if n == 0.0 || n.is_nan() { 1.0 } else { n };
    let k = 1.0 / d;
    [a[0] * k, a[1] * k, a[2] * k]
}

/// iso.ts's round: to a ten-thousandth.
pub(crate) fn round(n: f64) -> f64 {
    js::round(n * 1e4) / 1e4
}

fn apart(a: f64, b: f64) -> f64 {
    f64::min((a - b).abs(), 180.0 - (a - b).abs())
}

/// projection's result: the axes' directions and drawn vectors, the view direction, and (M Mᵀ)⁻¹ as lift needs it.
pub(crate) struct Projection {
    pub(crate) dirs: [Pt; 3],
    pub(crate) m: [Pt; 3],
    /// the direction drawn as a point, toward the eye (unit)
    pub(crate) view: V3,
    /// (M Mᵀ)⁻¹ as lift needs it: a, b, c
    pub(crate) inv: [f64; 3],
}

fn det3(m: &[[f64; 3]; 3]) -> f64 {
    m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0])
}

/// iso.ts's projection: the three directions of the lines (the histogram's peaks), and the scale each axis is drawn at.
pub(crate) fn projection(segs: &[(Pt, Pt)], scale: Option<f64>, notes: &mut Vec<String>) -> Option<Projection> {
    const BINS: usize = 1800;
    let mut hist = vec![0.0f64; BINS];
    let mut total = 0.0;
    let angles: Vec<(f64, f64)> = segs
        .iter()
        .map(|&(a0, b0)| {
            let d = sub2(b0, a0);
            let l = len2(d);
            let a = ((((js::atan2(d.1, d.0) * 180.0) / std::f64::consts::PI) % 180.0) + 180.0) % 180.0;
            let bin = f64::min((BINS - 1) as f64, ((a / 180.0) * BINS as f64).floor()) as usize;
            hist[bin] += l;
            total += l;
            (a, l)
        })
        .collect();
    // smoothed over half a degree either way
    let mut smooth = vec![0.0f64; BINS];
    for i in 0..BINS {
        for k in -5i64..=5 {
            let j = ((i as i64 + k + BINS as i64) % BINS as i64) as usize;
            smooth[i] += hist[j];
        }
    }
    let angle_of = |i: usize| ((i as f64 + 0.5) / BINS as f64) * 180.0;
    let mut peaks: Vec<f64> = Vec::new();
    for _ in 0..3 {
        let mut best: i64 = -1;
        for i in 0..BINS {
            if peaks.iter().any(|&p| apart(angle_of(i), p) < PEAK_SEPARATION) {
                continue;
            }
            if best < 0 || smooth[i] > smooth[best as usize] {
                best = i as i64;
            }
        }
        if best < 0 || smooth[best as usize] < total * 0.03 {
            notes.push("The lines don't run along three main directions, so this doesn't look like an axonometric drawing.".to_string());
            return None;
        }
        let centre = angle_of(best as usize);
        // refined: the length-weighted mean of the angles near the peak (doubled, as angles wrap at 180)
        let mut sx = 0.0;
        let mut sy = 0.0;
        for &(a, l) in &angles {
            if apart(a, centre) > 0.75 {
                continue;
            }
            sx += l * js::cos((a * std::f64::consts::PI) / 90.0);
            sy += l * js::sin((a * std::f64::consts::PI) / 90.0);
        }
        peaks.push(((((js::atan2(sy, sx) * 90.0) / std::f64::consts::PI) % 180.0) + 180.0) % 180.0);
    }
    // z is the one nearest upright, drawn upwards; x points right, y turns anticlockwise from x so the view is from above
    let mut zi = 0usize;
    for i in 0..peaks.len() {
        if apart(peaks[i], 90.0) < apart(peaks[zi], 90.0) {
            zi = i;
        }
    }
    let rest: Vec<f64> = peaks.iter().enumerate().filter(|(i, _)| *i != zi).map(|(_, &p)| p).collect();
    let dir = |deg: f64| -> Pt { (js::cos(deg * std::f64::consts::PI / 180.0), js::sin(deg * std::f64::consts::PI / 180.0)) };
    let rightward = |deg: f64| -> Pt {
        let d = dir(deg);
        if d.0 < 0.0 || (d.0 == 0.0 && d.1 < 0.0) {
            (-d.0, -d.1)
        } else {
            d
        }
    };
    let signed = |d: Pt| -> f64 { js::atan2(d.1, d.0) };
    let mut ux = rightward(rest[0]);
    let mut uy = rightward(rest[1]);
    if signed(uy) > signed(ux) {
        std::mem::swap(&mut ux, &mut uy);
    }
    if cross2(ux, uy) < 0.0 {
        uy = (-uy.0, -uy.1);
    }
    let mut uz = dir(peaks[zi]);
    if uz.1 < 0.0 {
        uz = (-uz.0, -uz.1);
    }
    let dirs: [Pt; 3] = [ux, uy, uz];

    // an orthographic view draws the axes so that Σ s²·u·uᵀ is the identity: solve for each s²
    let s2: Option<[f64; 3]> = match scale {
        Some(sc) if sc > 0.0 => Some([sc * sc, sc * sc, sc * sc]),
        _ => {
            let a: Vec<[f64; 3]> = dirs.iter().map(|u| [u.0 * u.0, u.0 * u.1, u.1 * u.1]).collect();
            // columns are the axes, rows the three equations
            let mm: [[f64; 3]; 3] = [0, 1, 2].map(|r| [0, 1, 2].map(|c| a[c][r]));
            let rhs = [1.0, 0.0, 1.0];
            let dd = det3(&mm);
            let mut solved: Option<[f64; 3]> = None;
            if dd.abs() > 1e-9 {
                let mut cols = [0.0f64; 3];
                for c in 0..3 {
                    let replaced: [[f64; 3]; 3] = [0, 1, 2].map(|r| [0, 1, 2].map(|k| if k == c { rhs[r] } else { mm[r][k] }));
                    cols[c] = det3(&replaced) / dd;
                }
                if cols.iter().all(|&v| v > 0.05 && v <= 1.0001) {
                    solved = Some(cols);
                }
            }
            if solved.is_none() {
                notes.push("The axis directions don't fit a true parallel projection, so each axis is taken as drawn at the isometric scale.".to_string());
                solved = Some([2.0 / 3.0, 2.0 / 3.0, 2.0 / 3.0]);
            }
            solved
        }
    };
    let s2 = s2.unwrap_or([2.0 / 3.0; 3]);
    let s = [s2[0].sqrt(), s2[1].sqrt(), s2[2].sqrt()];
    let m: [Pt; 3] = [(dirs[0].0 * s[0], dirs[0].1 * s[0]), (dirs[1].0 * s[1], dirs[1].1 * s[1]), (dirs[2].0 * s[2], dirs[2].1 * s[2])];
    let r1: V3 = [m[0].0, m[1].0, m[2].0];
    let r2: V3 = [m[0].1, m[1].1, m[2].1];
    let view = unit3(cross3(r1, r2));
    let a = dot3(r1, r1);
    let b = dot3(r1, r2);
    let c = dot3(r2, r2);
    let det = a * c - b * b;
    let deg = |u: Pt| -> String { format!("{}°", js::to_fixed(((((js::atan2(u.1, u.0) * 180.0) / std::f64::consts::PI) + 360.0) % 360.0), 1)) };
    notes.insert(
        0,
        format!(
            "Axes drawn at x {}, y {}, z {}, one world unit drawn as {}.",
            deg(ux),
            deg(uy),
            deg(uz),
            s.iter().map(|&v| js::to_fixed(v, 3)).collect::<Vec<_>>().join(", ")
        ),
    );
    Some(Projection { dirs, m, view, inv: [c / det, -b / det, a / det] })
}

/// findAxes: the axes of an axonometric drawing from its segments, with the direction it is seen from (from above).
fn find_axes(segs_in: &[(Pt, Pt)], scale: Option<f64>) -> Option<Value> {
    let segs: Vec<(Pt, Pt)> = segs_in.iter().copied().filter(|&(a, b)| len2(sub2(b, a)) > 0.0).collect();
    let mut notes: Vec<String> = Vec::new();
    let p = if segs.len() >= 3 { projection(&segs, scale, &mut notes) } else { None };
    let p = p?;
    // the world direction drawn as a point is across both rows of the projection
    let v = unit3(cross3([p.m[0].0, p.m[1].0, p.m[2].0], [p.m[0].1, p.m[1].1, p.m[2].1]));
    let from: V3 = if v[2] < 0.0 { [-v[0], -v[1], -v[2]] } else { v };
    Some(
        Obj::new()
            .set("dirs", Value::Arr(p.dirs.iter().map(|&d| pt_value(d)).collect()))
            .set("m", Value::Arr(p.m.iter().map(|&d| pt_value(d)).collect()))
            .set("from", Value::Arr(from.iter().map(|&v| Value::Num(v)).collect()))
            .set("notes", Value::Arr(notes.into_iter().map(Value::Str).collect()))
            .into(),
    )
}

pub(crate) fn pt_value(p: Pt) -> Value {
    Obj::new().set("x", p.0).set("y", p.1).into()
}

/// readDrawn: what a drawn line from a to b measures in the world, along the axes m (the drawing's three axes).
pub(crate) fn read_drawn(m: &[Pt; 3], a: Pt, b: Pt) -> Value {
    let d = sub2(b, a);
    let drawn = len2(d);
    let mut axis: Option<usize> = None;
    let mut length: Option<f64> = None;
    for k in 0..3 {
        let mk = m[k];
        let ml = len2(mk);
        if ml > 0.0 && cross2(d, mk).abs() <= drawn * js::tan((AXIS_DEGREES * std::f64::consts::PI) / 180.0) {
            let keep = match axis {
                None => true,
                Some(ax) => cross2(d, mk).abs() / ml < cross2(d, m[ax]).abs() / len2(m[ax]),
            };
            if keep {
                axis = Some(k);
                length = Some(round(dot2(d, mk) / (ml * ml)));
            }
        }
    }
    let mut planes: Vec<Value> = Vec::new();
    for (i, j) in PLANES {
        // d = u m_i + v m_j
        let det = cross2(m[i], m[j]);
        if det.abs() < 1e-12 {
            continue;
        }
        let u = cross2(d, m[j]) / det;
        let v = cross2(m[i], d) / det;
        let mut run: V3 = [0.0, 0.0, 0.0];
        run[i] = round(u);
        run[j] = round(v);
        let level = js::hypot2(run[0], run[1]);
        planes.push(
            Obj::new()
                .set("plane", Value::Str(format!("{}{}", AXIS_NAMES[i], AXIS_NAMES[j])))
                .set("run", Value::Arr(run.iter().map(|&v| Value::Num(v)).collect()))
                .set("length", round(js::hypot3(run[0], run[1], run[2])))
                .set("slope", round((js::atan2(run[2].abs(), level) * 180.0) / std::f64::consts::PI))
                .into(),
        );
    }
    Obj::new()
        .set("drawn", round(drawn))
        .set("axis", match axis {
            Some(k) => Value::Str(AXIS_NAMES[k].to_string()),
            None => Value::Null,
        })
        .set("length", match length {
            Some(l) => Value::Num(l),
            None => Value::Null,
        })
        .set("planes", Value::Arr(planes))
        .into()
}

/// The scale an option gives: undefined or null as none, a number as it is, anything else not read here.
fn scale_of(v: &Value) -> Result<Option<f64>, String> {
    match v {
        Value::Undefined | Value::Null => Ok(None),
        _ => v.as_f64().map(Some).ok_or_else(|| fail("a scale is not a number")),
    }
}

/// The operations of this module, numbered from 1 (the module's 201 is 1).
pub fn call(op: u32, input: &Value) -> Result<Value, String> {
    match op {
        1 => {
            let m_v = input.at(0).get("m");
            let ms = list(m_v)?;
            if ms.len() != 3 {
                return Err(fail("the axes are three directions"));
            }
            let m: [Pt; 3] = [pt_of_num(&ms[0])?, pt_of_num(&ms[1])?, pt_of_num(&ms[2])?];
            let a = pt_of_num(input.at(1))?;
            let b = pt_of_num(input.at(2))?;
            Ok(read_drawn(&m, a, b))
        }
        2 => {
            let segs_v = list(input.at(0))?;
            let mut segs: Vec<(Pt, Pt)> = Vec::new();
            for s in segs_v {
                let finite = |v: &Value| -> Option<f64> { v.as_f64().filter(|x| x.is_finite()) };
                let (a, b) = (s.get("a"), s.get("b"));
                let (Some(ax), Some(ay), Some(bx), Some(by)) = (finite(a.get("x")), finite(a.get("y")), finite(b.get("x")), finite(b.get("y"))) else {
                    continue;
                };
                segs.push(((ax, ay), (bx, by)));
            }
            let scale = scale_of(input.at(1).get("scale"))?;
            Ok(match find_axes(&segs, scale) {
                Some(v) => v,
                None => Value::Null,
            })
        }
        3 => {
            // readDrawn for a list of lines at once: the axes once, then each line's reading in order.
            let ms = list(input.at(0).get("m"))?;
            if ms.len() != 3 {
                return Err(fail("the axes are three directions"));
            }
            let m: [Pt; 3] = [pt_of_num(&ms[0])?, pt_of_num(&ms[1])?, pt_of_num(&ms[2])?];
            let mut out: Vec<Value> = Vec::new();
            for line in list(input.at(1))? {
                let a = pt_of_num(line.get("a"))?;
                let b = pt_of_num(line.get("b"))?;
                out.push(read_drawn(&m, a, b));
            }
            Ok(Value::Arr(out))
        }
        4 => {
            // unprojectIso: the segments, then the options (tolerance and scale, each optional)
            let segs_v = list(input.at(0))?;
            let mut segs: Vec<(Pt, Pt)> = Vec::new();
            for s in segs_v {
                let finite = |v: &Value| -> Option<f64> { v.as_f64().filter(|x| x.is_finite()) };
                let (a, b) = (s.get("a"), s.get("b"));
                let (Some(ax), Some(ay), Some(bx), Some(by)) = (finite(a.get("x")), finite(a.get("y")), finite(b.get("x")), finite(b.get("y"))) else {
                    continue;
                };
                if len2(sub2((bx, by), (ax, ay))) > 0.0 {
                    segs.push(((ax, ay), (bx, by)));
                }
            }
            let tolerance = input.at(1).get("tolerance").as_f64();
            let scale = scale_of(input.at(1).get("scale"))?;
            Ok(crate::unproject::call(&segs, tolerance, scale))
        }
        _ => Err(format!("no operation {op}")),
    }
}
