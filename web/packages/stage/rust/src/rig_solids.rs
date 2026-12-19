//! rigSolids.ts in Rust, step for step: the members of a whole truss (its chords, ladder bars and lacing for every section),
//! a tower's members, a junction's members and a pipe's clicked points. The tubes, prisms and plates (geom's solids3d) stay
//! in TypeScript. Module 35: straightMembers 1 (op 3501), curvedMembers 2 (3502), towerMembers 3 (3503), junctionMembers 4
//! (3504), pipePoints 5 (3505).
//!
//! Members cross as a dia list, a count of points per member, and the points flat (x, y, z each). A truss or tower that
//! would have more than MAX_MEMBERS members, a run of more than MAX_SECTIONS sections, a section with more than
//! MAX_STATIONS stations, or more than MAX_STEPS steps in an arc is refused: the answer is null, and the TypeScript answers
//! null for the same. A number that is not finite, or a junction kind the TypeScript doesn't know, is handed to the TypeScript.

use std::f64::consts::PI;

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

/** most members a truss or tower is drawn with (rigSolids.ts's MAX_MEMBERS) */
const MAX_MEMBERS: f64 = 4000.0;
/** the most sections a run may take: each section is at least two members, so past this the run is refused */
const MAX_SECTIONS: f64 = 2000.0;
/** the most stations a section's bays may take (bayStations), and the most steps an arc's section is sampled in */
const MAX_STATIONS: f64 = 1_000_000.0;
const MAX_STEPS: f64 = 1_000_000.0;
/** degrees a curved truss's section is sampled in (rigSolids.ts's ARC_STEP) */
const ARC_STEP: f64 = 2.0;

/** A member: a diameter and its points. */
pub struct Mem {
    pub dia: f64,
    pub pts: Vec<[f64; 3]>,
}

/** A section's profile (0 box, 1 triangle, 2 ladder) and its sizes. */
struct Sec {
    profile: u8,
    width: f64,
    chord: f64,
    ladder_bar: f64,
    lacing: f64,
}

fn num(input: &Value, i: usize) -> Result<f64, String> {
    let x = input.at(i).as_f64().unwrap_or(f64::NAN);
    if x.is_finite() {
        Ok(x)
    } else {
        Err(to_typescript("a number that is not finite"))
    }
}

fn rad(deg: f64) -> f64 {
    (deg * PI) / 180.0
}

fn sec_at(input: &Value) -> Result<Sec, String> {
    let profile = num(input, 0)?;
    Ok(Sec { profile: profile as u8, width: num(input, 1)?, chord: num(input, 2)?, ladder_bar: num(input, 3)?, lacing: num(input, 4)? })
}

/** bayStations(length, chord, spacing) would make too many stations (or not finite ones): the run is refused. */
fn stations_fit(length: f64, chord: f64, spacing: f64) -> bool {
    !(js::max(1.0, js::round((length - chord) / spacing)) + 1.0 > MAX_STATIONS)
}

/** bayStations(length, chord, spacing): the stations a section's bars and lacing meet at (none for a NaN count). */
fn stations(length: f64, chord: f64, spacing: f64) -> Vec<f64> {
    let bays = js::max(1.0, js::round((length - chord) / spacing));
    if bays.is_nan() {
        return Vec::new();
    }
    (0..=(bays as usize)).map(|i| chord / 2.0 + ((length - chord) * i as f64) / bays).collect()
}

/** a section's along(y, z): the frame's points at steps + 1 places (none for a NaN count of steps). */
fn along(frame: &dyn Fn(f64, f64, f64) -> [f64; 3], length: f64, steps: f64, y: f64, z: f64) -> Vec<[f64; 3]> {
    if steps.is_nan() {
        return Vec::new();
    }
    (0..=(steps as usize)).map(|i| frame((length * i as f64) / steps, y, z)).collect()
}

/** sectionMembers(t, length, spacing, frame, steps): the chords, ladder bars and lacing across one section. */
fn section(out: &mut Vec<Mem>, s: &Sec, length: f64, spacing: f64, frame: &dyn Fn(f64, f64, f64) -> [f64; 3], steps: f64) {
    let c = s.chord;
    let yc = s.width / 2.0 - c / 2.0;
    let zb = c / 2.0;
    let zt = s.width - c / 2.0;
    let xs = stations(length, c, spacing);
    let bays = xs.len() as isize - 1;
    let chord = |out: &mut Vec<Mem>, y: f64, z: f64| out.push(Mem { dia: c, pts: along(frame, length, steps, y, z) });
    let bar = |out: &mut Vec<Mem>, x: f64, z: f64| {
        if s.ladder_bar > 0.0 {
            out.push(Mem { dia: s.ladder_bar, pts: vec![frame(x, -yc, z), frame(x, yc, z)] });
        }
    };
    let lace = |out: &mut Vec<Mem>, a: [f64; 3], b: [f64; 3]| {
        if s.lacing > 0.0 {
            out.push(Mem { dia: s.lacing, pts: vec![a, b] });
        }
    };
    if s.profile == 0 {
        chord(out, -yc, zb);
        chord(out, yc, zb);
        chord(out, -yc, zt);
        chord(out, yc, zt);
        for &x in &xs {
            bar(out, x, zb);
            bar(out, x, zt);
        }
        for i in 0..bays.max(0) as usize {
            let up = i % 2 == 0;
            let (za, zz) = if up { (zb, zt) } else { (zt, zb) };
            for side in [-yc, yc] {
                lace(out, frame(xs[i], side, za), frame(xs[i + 1], side, zz));
            }
        }
    } else if s.profile == 1 {
        chord(out, -yc, zb);
        chord(out, yc, zb);
        chord(out, 0.0, zt);
        for &x in &xs {
            bar(out, x, zb);
        }
        for i in 0..bays.max(0) as usize {
            if i % 2 == 0 {
                lace(out, frame(xs[i], -yc, zb), frame(xs[i + 1], 0.0, zt));
                lace(out, frame(xs[i], yc, zb), frame(xs[i + 1], 0.0, zt));
            } else {
                lace(out, frame(xs[i], 0.0, zt), frame(xs[i + 1], -yc, zb));
                lace(out, frame(xs[i], 0.0, zt), frame(xs[i + 1], yc, zb));
            }
        }
    } else {
        chord(out, -yc, zt);
        chord(out, yc, zt);
        for &x in &xs {
            bar(out, x, zt);
        }
        for i in 0..bays.max(0) as usize {
            let sg = if i % 2 == 0 { 1.0 } else { -1.0 };
            lace(out, frame(xs[i], sg * yc, zt), frame(xs[i + 1], -sg * yc, zt));
        }
    }
}

/** A straight truss's members: `interval` sections along x from the origin, and the rest, its underside at `height`. */
fn straight(input: &Value) -> Result<Option<Vec<Mem>>, String> {
    let s = sec_at(input)?;
    let interval = num(input, 5)?;
    let spacing = num(input, 6)?;
    let length = num(input, 7)?;
    let height = num(input, 8)?;
    let full = ((length + 0.5) / interval).floor();
    if full > MAX_SECTIONS {
        return Ok(None);
    }
    let rest = length - full * interval;
    let mut out = Vec::new();
    let n = if full > 0.0 { full as usize } else { 0 };
    for i in 0..n {
        if !stations_fit(interval, s.chord, spacing) {
            return Ok(None);
        }
        let x0 = i as f64 * interval;
        section(&mut out, &s, interval, spacing, &|sv, y, z| [x0 + sv, y, height + z], 1.0);
    }
    if rest > s.chord {
        if !stations_fit(rest, s.chord, spacing) {
            return Ok(None);
        }
        let x0 = full * interval;
        section(&mut out, &s, rest, spacing, &|sv, y, z| [x0 + sv, y, height + z], 1.0);
    }
    Ok(if out.len() as f64 > MAX_MEMBERS { None } else { Some(out) })
}

/** A curved truss's members round the origin: `totalArc` in sections of `segmentArc` degrees, its underside at `height`. */
fn curved(input: &Value) -> Result<Option<Vec<Mem>>, String> {
    let s = sec_at(input)?;
    let diameter = num(input, 5)?;
    let total_arc = num(input, 6)?;
    let segment_arc = num(input, 7)?;
    let ladder_arc = num(input, 8)?;
    let height = num(input, 9)?;
    let mid = diameter / 2.0 - s.width / 2.0;
    let per_deg = rad(mid);
    let start = 90.0 - total_arc / 2.0;
    let full = (total_arc / segment_arc + 1e-9).floor();
    if full > MAX_SECTIONS {
        return Ok(None);
    }
    let rest = total_arc - full * segment_arc;
    let mut out = Vec::new();
    let n = if full > 0.0 { full as usize } else { 0 };
    let section_at = |out: &mut Vec<Mem>, from: f64, sweep: f64| -> bool {
        let steps = js::max(2.0, (sweep / ARC_STEP).ceil());
        let len = sweep * per_deg;
        let spacing = ladder_arc * per_deg;
        if steps > MAX_STEPS || !stations_fit(len, s.chord, spacing) {
            return false;
        }
        let frame = |sv: f64, y: f64, z: f64| -> [f64; 3] {
            let a = rad(from + sv / per_deg);
            let r = mid + y;
            [r * js::cos(a), r * js::sin(a), height + z]
        };
        section(out, &s, len, spacing, &frame, steps);
        true
    };
    for i in 0..n {
        if !section_at(&mut out, start + i as f64 * segment_arc, segment_arc) {
            return Ok(None);
        }
    }
    if rest * per_deg > s.chord && !section_at(&mut out, start + full * segment_arc, rest) {
        return Ok(None);
    }
    Ok(if out.len() as f64 > MAX_MEMBERS { None } else { Some(out) })
}

/** A tower's members: four vertical chords, a square of bars at each bay and lacing down each face, its base at `base`. */
fn tower(input: &Value) -> Result<Option<Vec<Mem>>, String> {
    let width = num(input, 0)?;
    let chord = num(input, 1)?;
    let ladder_bar = num(input, 2)?;
    let lacing = num(input, 3)?;
    let height = num(input, 4)?;
    let spacing = num(input, 5)?;
    let base = num(input, 6)?;
    if !stations_fit(height, chord, spacing) {
        return Ok(None);
    }
    let yc = width / 2.0 - chord / 2.0;
    let top = base + height;
    let zs: Vec<f64> = stations(height, chord, spacing).into_iter().map(|z| base + z).collect();
    if 4.0 + zs.len() as f64 * 4.0 + zs.len() as f64 * 4.0 > MAX_MEMBERS {
        return Ok(None);
    }
    let corners = [(-yc, -yc), (yc, -yc), (yc, yc), (-yc, yc)];
    let mut out: Vec<Mem> = corners.iter().map(|&(x, y)| Mem { dia: chord, pts: vec![[x, y, base], [x, y, top]] }).collect();
    if ladder_bar > 0.0 {
        for &z in &zs {
            for k in 0..4 {
                let (a, b) = corners[k];
                let (c, d) = corners[(k + 1) % 4];
                out.push(Mem { dia: ladder_bar, pts: vec![[a, b, z], [c, d, z]] });
            }
        }
    }
    if lacing > 0.0 {
        for i in 0..zs.len().saturating_sub(1) {
            for k in 0..4 {
                let (a, b) = corners[k];
                let (c, d) = corners[(k + 1) % 4];
                let up = i % 2 == 0;
                let pts = if up { vec![[a, b, zs[i]], [c, d, zs[i + 1]]] } else { vec![[c, d, zs[i]], [a, b, zs[i + 1]]] };
                out.push(Mem { dia: lacing, pts });
            }
        }
    }
    Ok(Some(out))
}

/** A junction's members: for each arm, the four chords at its block's corners, each `width` long. The arms come flat. */
fn junction(input: &Value) -> Result<Vec<Mem>, String> {
    let width = num(input, 0)?;
    let chord = num(input, 1)?;
    let height = num(input, 2)?;
    let arms = input.at(3).nums().ok_or_else(|| to_typescript("a list of arms"))?;
    let h = width / 2.0;
    let yc = h - chord / 2.0;
    let mut out = Vec::new();
    for arm in arms.chunks(3) {
        let (a0, a1, a2) = (arm[0], arm[1], arm[2]);
        let (u, v) = if a0 != 0.0 {
            ([0.0, 1.0, 0.0], [0.0, 0.0, 1.0])
        } else if a1 != 0.0 {
            ([1.0, 0.0, 0.0], [0.0, 0.0, 1.0])
        } else {
            ([1.0, 0.0, 0.0], [0.0, 1.0, 0.0])
        };
        for a in [-yc, yc] {
            for b in [-yc, yc] {
                let at = |k: f64| -> [f64; 3] {
                    [u[0] * a + v[0] * b + a0 * k, u[1] * a + v[1] * b + a1 * k, height + h + u[2] * a + v[2] * b + a2 * k]
                };
                out.push(Mem { dia: chord, pts: vec![at(0.0), at(width)] });
            }
        }
    }
    Ok(out)
}

/** A member list as the flat answer: dia, the count of points in each member, the points flat (x, y, z). */
fn members_value(out: &[Mem]) -> Value {
    let dia: Vec<f64> = out.iter().map(|m| m.dia).collect();
    let lens: Vec<f64> = out.iter().map(|m| m.pts.len() as f64).collect();
    let pts: Vec<f64> = out.iter().flat_map(|m| m.pts.iter().flat_map(|p| p.iter().copied())).collect();
    Value::from(Obj::new().set("dia", Value::F64s(dia)).set("lens", Value::Nums(lens)).set("pts", Value::F64s(pts)))
}

/** A refused truss is null, as the TypeScript returns it. */
fn refused_or(out: Option<Vec<Mem>>) -> Value {
    match out {
        Some(m) => members_value(&m),
        None => Value::Null,
    }
}

/** pipePoints(path, closed): the clicked points with repeats dropped, and the last point dropped where a closed path
 * comes back to its first (rigSolids.ts's pipeSolid loop). The path comes flat (x, y pairs). */
fn pipe_points(input: &Value) -> Result<Vec<f64>, String> {
    let path = input.at(0).nums().ok_or_else(|| to_typescript("a path of points"))?;
    if path.iter().any(|x| !x.is_finite()) {
        return Err(to_typescript("a number that is not finite"));
    }
    let closed = num(input, 1)? != 0.0;
    let mut pts: Vec<(f64, f64)> = Vec::new();
    for p in path.chunks(2) {
        let q = (p[0], p[1]);
        let keep = match pts.last() {
            None => true,
            Some(last) => js::hypot2(q.0 - last.0, q.1 - last.1) > 1e-6,
        };
        if keep {
            pts.push(q);
        }
    }
    if closed && pts.len() > 2 {
        let (first, last) = (pts[0], pts[pts.len() - 1]);
        if js::hypot2(first.0 - last.0, first.1 - last.1) < 1e-6 {
            pts.pop();
        }
    }
    Ok(pts.iter().flat_map(|&(x, y)| [x, y]).collect())
}

/** The module's operations (see lib.rs): op % 100 is the operation. Module 35 (rigSolids.ts's member loops). */
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // straightMembers: profile (0 box, 1 triangle, 2 ladder), width, chord, ladderBar, lacing, interval, ladderSpacing,
        // length, height
        1 => Ok(refused_or(straight(input)?)),
        // curvedMembers: profile, width, chord, ladderBar, lacing, diameter, totalArc, segmentArc, ladderArc, height
        2 => Ok(refused_or(curved(input)?)),
        // towerMembers: width, chord, ladderBar, lacing, height, spacing, base
        3 => Ok(refused_or(tower(input)?)),
        // junctionMembers: width, chord, height, the arms' unit directions flat (x, y, z each)
        4 => Ok(members_value(&junction(input)?)),
        // pipePoints: the path's points flat (x, y pairs), closed (1 or 0)
        5 => Ok(Value::F64s(pipe_points(input)?)),
        _ => Err(format!("no operation {own} in rig solids")),
    }
}
