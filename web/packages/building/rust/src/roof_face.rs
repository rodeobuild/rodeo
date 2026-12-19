//! roofFaceShapes.ts's maths, step for step (the same float operations in the same order as the TypeScript's bodies):
//! op 101 cleanRing (a ring without repeated points or a last that repeats the first), 102 splitHoles (a ring taken
//! apart at the bridges that join its holes), 103 buildRoofFace (one sloping slab over its outline: its faces, area and
//! plan area), 104 roofFaceProblem (what is wrong with a spec, or null), 105 pitchThrough and 106 sideOf (the pitch and
//! side a click gives, small scalar helpers routed for parity).
//!
//! Points come as a Float64Array of pairs (x, y); a spec's eave and hole cuts as their words; the holes as a list of
//! such arrays. A value that is not finite is handed back to the TypeScript (to_typescript), which then does the work.

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

#[derive(Clone, Copy, Debug, PartialEq)]
struct Pt {
    x: f64,
    y: f64,
}

#[derive(Clone, Copy, PartialEq)]
enum Eave {
    Vertical,
    Horizontal,
    Double,
    Square,
}

#[derive(Clone, Copy, PartialEq)]
enum Hole {
    Vertical,
    Splayed,
    Square,
}

#[derive(Clone, Copy, PartialEq)]
enum Cut {
    Vertical,
    Horizontal,
    Square,
}

struct Spec {
    outline: Vec<Pt>,
    holes: Vec<Vec<Pt>>,
    axis: [Pt; 2],
    side: f64,
    pitch: f64,
    axis_z: f64,
    thickness: f64,
    eave: Eave,
    vertical: f64,
    hole: Hole,
}

/// Math.cos(Math.PI / 4): an eave is within this of square to the slope.
fn eave_cos() -> f64 {
    js::cos(std::f64::consts::PI / 4.0)
}

fn cross(a: Pt, b: Pt) -> f64 {
    a.x * b.y - a.y * b.x
}

fn sub(a: Pt, b: Pt) -> Pt {
    Pt { x: a.x - b.x, y: a.y - b.y }
}

fn hyp(a: Pt) -> f64 {
    js::hypot2(a.x, a.y)
}

fn signed_area(pts: &[Pt]) -> f64 {
    let mut a = 0.0;
    for (i, p) in pts.iter().enumerate() {
        a += cross(*p, pts[(i + 1) % pts.len()]);
    }
    a / 2.0
}

/// cleanRing: without repeated points or a last that repeats the first.
fn clean_ring(pts: &[Pt], tolerance: f64) -> Vec<Pt> {
    let mut out: Vec<Pt> = Vec::new();
    for p in pts {
        let keep = match out.last() {
            None => true,
            Some(last) => js::hypot2(p.x - last.x, p.y - last.y) > tolerance,
        };
        if keep {
            out.push(Pt { x: p.x, y: p.y });
        }
    }
    while out.len() > 1 {
        let (first, last) = (out[0], out[out.len() - 1]);
        if js::hypot2(first.x - last.x, first.y - last.y) <= tolerance {
            out.pop();
        } else {
            break;
        }
    }
    out
}

/// splitHoles: a polygon with its holes joined in taken apart again, wherever an edge runs back along an earlier one.
fn split_holes(ring: &[Pt], tolerance: f64) -> (Vec<Pt>, Vec<Vec<Pt>>) {
    let same = |a: Pt, b: Pt| js::hypot2(a.x - b.x, a.y - b.y) <= tolerance;
    let mut outer = clean_ring(ring, tolerance);
    let mut holes: Vec<Vec<Pt>> = Vec::new();
    for _guard in 0..1000 {
        let n = outer.len();
        let mut found: Option<(usize, usize)> = None;
        let mut i = 0;
        while i < n && found.is_none() {
            let p = outer[i];
            let q = outer[(i + 1) % n];
            for j in (i + 1)..n {
                if same(outer[j], q) && same(outer[(j + 1) % n], p) {
                    found = Some((i, j));
                    break;
                }
            }
            i += 1;
        }
        let Some((i, j)) = found else { break };
        // the ring runs P (i), M (i+1), round the hole, M (j), P (j+1): the hole is from i+1 to before j
        let loop_pts = clean_ring(&outer[i + 1..j], tolerance);
        if loop_pts.len() >= 3 {
            holes.push(loop_pts);
        }
        let mut next: Vec<Pt> = outer[..i + 1].to_vec();
        next.extend(outer.iter().skip(j + 2).copied());
        outer = clean_ring(&next, tolerance);
    }
    (outer, holes)
}

const PROBLEM_ANGLE: &str = "The roof's angle must be more than 0° and less than 90°.";

/// roofFaceProblem: what is wrong with a spec, or None.
fn face_problem(s: &Spec) -> Option<&'static str> {
    if !(s.pitch > 0.0) || s.pitch >= std::f64::consts::PI / 2.0 {
        return Some(PROBLEM_ANGLE);
    }
    if !(s.thickness > 0.0) {
        return Some("The roof needs a thickness.");
    }
    if s.eave == Eave::Double && !(s.vertical >= 0.0) {
        return Some("A double cut's vertical can't be less than 0.");
    }
    if clean_ring(&s.outline, 1e-6).len() < 3 {
        return Some("A roof face needs an outline of three sides or more.");
    }
    if hyp(sub(s.axis[1], s.axis[0])) < 1e-6 {
        return Some("The roof's axis needs two different points.");
    }
    None
}

/// Where two lines meet, each a point and a direction; None if they're parallel.
fn meet(p: Pt, u: Pt, q: Pt, v: Pt) -> Option<Pt> {
    let det = cross(u, v);
    if det.abs() < 1e-12 {
        return None;
    }
    let t = cross(sub(q, p), v) / det;
    Some(Pt { x: p.x + u.x * t, y: p.y + u.y * t })
}

/// Whether segments pq and rs cross at a point inside both (touching at an end doesn't count).
fn crosses(p: Pt, q: Pt, r: Pt, s: Pt) -> bool {
    let d1 = cross(sub(q, p), sub(r, p));
    let d2 = cross(sub(q, p), sub(s, p));
    let d3 = cross(sub(s, r), sub(p, r));
    let d4 = cross(sub(s, r), sub(q, r));
    let e = 1e-9;
    ((d1 > e && d2 < -e) || (d1 < -e && d2 > e)) && ((d3 > e && d4 < -e) || (d3 < -e && d4 > e))
}

/// joinedRing: holes joined into the ring by a bridge from each one's first point to the ring's nearest corner it can see.
fn joined_ring(outer: &[Pt], holes: &[Vec<Pt>]) -> Vec<Pt> {
    let mut ring: Vec<Pt> = outer.to_vec();
    for hole in holes {
        // hole.reduce((best, p, i) => (p.x < hole[best].x ? i : best), 0)
        let mut m = 0usize;
        for (i, p) in hole.iter().enumerate() {
            if p.x < hole[m].x {
                m = i;
            }
        }
        let from = hole[m];
        let mut at = 0usize;
        let mut best = f64::INFINITY;
        for (i, p) in ring.iter().enumerate() {
            let d = js::hypot2(p.x - from.x, p.y - from.y);
            if d >= best {
                continue;
            }
            // the bridge mustn't cross the ring or another hole
            let blocked = std::iter::once(&ring).chain(holes.iter()).any(|other| {
                (0..other.len()).any(|k| {
                    let r = other[(k + 1) % other.len()];
                    crosses(from, *p, other[k], r)
                })
            });
            if !blocked {
                best = d;
                at = i;
            }
        }
        let mut loop_pts: Vec<Pt> = hole[m..].to_vec();
        loop_pts.extend(hole[..m].iter().copied());
        loop_pts.push(hole[m]);
        let mut next: Vec<Pt> = ring[..at + 1].to_vec();
        next.extend(loop_pts);
        next.push(ring[at]);
        next.extend(ring[at + 1..].iter().copied());
        ring = next;
    }
    ring
}

/// Pitch and side a click gives through `axis` (pitchThrough): None where it can't.
fn pitch_through(axis: [Pt; 2], at: Pt, rise: f64) -> Option<(f64, f64)> {
    let d = sub(axis[1], axis[0]);
    let length = js::hypot2(d.x, d.y);
    if length < 1e-9 {
        return None;
    }
    let across = cross(d, sub(at, axis[0])) / length;
    if across.abs() < 1e-6 || rise.abs() < 1e-6 {
        return None;
    }
    let pitch = js::atan(rise.abs() / across.abs());
    // a click below the axis' height is on the low side
    let left = if across > 0.0 { 1.0 } else { -1.0 };
    let side = if rise > 0.0 {
        left
    } else if left == 1.0 {
        -1.0
    } else {
        1.0
    };
    Some((pitch, side))
}

/// sideOf: which side of the axis a point is on, as RoofFaceSpec.side has it; 1 on the line.
fn side_of(axis: [Pt; 2], at: Pt) -> f64 {
    let d = sub(axis[1], axis[0]);
    if cross(d, sub(at, axis[0])) < 0.0 {
        -1.0
    } else {
        1.0
    }
}

/// buildRoofFace: the roof face, or None where it's too small for its thickness and cuts, or the spec has a problem.
fn build_roof_face(s: &Spec) -> Option<Value> {
    if face_problem(s).is_some() {
        return None;
    }
    let [a, b] = s.axis;
    let length = js::hypot2(b.x - a.x, b.y - a.y);
    let along = Pt { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
    let up = if s.side == 1.0 { Pt { x: -along.y, y: along.x } } else { Pt { x: along.y, y: -along.x } };
    let cos = js::cos(s.pitch);
    let sin = js::sin(s.pitch);
    let top0 = s.axis_z + s.thickness / cos;
    let to_plate = |p: Pt| -> Pt {
        let r = sub(p, a);
        Pt { x: r.x * along.x + r.y * along.y, y: (r.x * up.x + r.y * up.y) / cos }
    };
    let to_world = |p: Pt, depth: f64| -> [f64; 3] {
        let across = p.y * cos + depth * sin;
        [a.x + along.x * p.x + up.x * across, a.y + along.y * p.x + up.y * across, top0 + p.y * sin - depth * cos]
    };
    // the material on each edge's left: the outline anticlockwise in the plate, holes clockwise
    let orient = |ring: &[Pt], ccw: bool| -> Vec<Pt> {
        let mut pts: Vec<Pt> = clean_ring(ring, 1e-6).iter().map(|p| to_plate(*p)).collect();
        if (signed_area(&pts) > 0.0) == ccw {
            pts
        } else {
            pts.reverse();
            pts
        }
    };
    let outer = orient(&s.outline, true);
    let holes: Vec<Vec<Pt>> = s.holes.iter().map(|h| orient(h, false)).filter(|h| h.len() >= 3).collect();
    let mut rings: Vec<Vec<Pt>> = vec![outer.clone()];
    rings.extend(holes.iter().cloned());
    let fascia = js::min(s.thickness, js::max(0.0, s.vertical) * cos);
    let doubled = s.eave == Eave::Double && fascia > 1e-9 && fascia < s.thickness - 1e-9;
    let depths: Vec<f64> = if doubled { vec![0.0, fascia, s.thickness] } else { vec![0.0, s.thickness] };

    // how far an edge's side has moved out at each depth: a world direction into the slab, per unit of depth
    let rate = |dir: [f64; 3], normal: Pt| -> f64 {
        let (wx, wy, wz) = (dir[0], dir[1], dir[2]);
        let across = wx * up.x + wy * up.y;
        let in_plate = Pt { x: wx * along.x + wy * along.y, y: across * cos + wz * sin };
        let deeper = across * sin - wz * cos;
        (in_plate.x * normal.x + in_plate.y * normal.y) / deeper
    };
    let eave_threshold = eave_cos();
    let mut offsets: Vec<Vec<Vec<f64>>> = Vec::with_capacity(rings.len());
    for (r, ring) in rings.iter().enumerate() {
        let n = ring.len();
        let mut per_ring = Vec::with_capacity(n);
        for i in 0..n {
            let p = ring[i];
            let q = ring[(i + 1) % n];
            let d = sub(q, p);
            let plate_length = js::hypot2(d.x, d.y);
            let normal = Pt { x: d.y / plate_length, y: -d.x / plate_length };
            // the edge's outside in plan, and how much it faces down the slope
            let plan_d = Pt { x: d.x, y: d.y * cos };
            let plan_length = js::hypot2(plan_d.x, plan_d.y);
            let downhill = plan_d.x / plan_length;
            let out = Pt { x: (along.x * plan_d.y - up.x * plan_d.x) / plan_length, y: (along.y * plan_d.y - up.y * plan_d.x) / plan_length };
            let eave = downhill >= eave_threshold;
            let cut = |soffit: bool| -> Cut {
                if r == 0 {
                    if !eave || s.eave == Eave::Vertical {
                        return Cut::Vertical;
                    }
                    if s.eave != Eave::Double {
                        return match s.eave {
                            Eave::Horizontal => Cut::Horizontal,
                            Eave::Square => Cut::Square,
                            _ => Cut::Vertical,
                        };
                    }
                    // no fascia is a horizontal cut, one past the underside a vertical one
                    if fascia <= 1e-9 {
                        return Cut::Horizontal;
                    }
                    return if doubled && soffit { Cut::Horizontal } else { Cut::Vertical };
                }
                if s.hole == Hole::Square {
                    return Cut::Square;
                }
                if s.hole == Hole::Splayed && eave {
                    Cut::Horizontal
                } else {
                    Cut::Vertical
                }
            };
            let per = |c: Cut| -> f64 {
                match c {
                    Cut::Square => 0.0,
                    Cut::Vertical => rate([0.0, 0.0, -1.0], normal),
                    Cut::Horizontal => rate([-out.x, -out.y, 0.0], normal),
                }
            };
            let row: Vec<f64> = depths
                .iter()
                .map(|&depth| {
                    if !doubled || depth <= fascia {
                        depth * per(cut(false))
                    } else {
                        fascia * per(cut(false)) + (depth - fascia) * per(cut(true))
                    }
                })
                .collect();
            per_ring.push(row);
        }
        offsets.push(per_ring);
    }
    // each ring at each depth
    let mut levels: Vec<Vec<Vec<Pt>>> = Vec::with_capacity(depths.len());
    for k in 0..depths.len() {
        let mut level: Vec<Vec<Pt>> = Vec::with_capacity(rings.len());
        for (r, ring) in rings.iter().enumerate() {
            let n = ring.len();
            let line_of = |e: usize| -> (Pt, Pt) {
                let p0 = ring[e];
                let p1 = ring[(e + 1) % n];
                let d = sub(p1, p0);
                let l = js::hypot2(d.x, d.y);
                let o = offsets[r][e][k];
                (Pt { x: p0.x + (d.y / l) * o, y: p0.y - (d.x / l) * o }, d)
            };
            let mut moved_ring = Vec::with_capacity(n);
            for i in 0..n {
                let p = ring[i];
                let (before_at, before_dir) = line_of((i + n - 1) % n);
                let (after_at, after_dir) = line_of(i);
                let pt = match meet(before_at, before_dir, after_at, after_dir) {
                    Some(met) => met,
                    None => {
                        // in line: the corner moves out with them
                        let l = js::hypot2(after_dir.x, after_dir.y);
                        let o = (offsets[r][(i + n - 1) % n][k] + offsets[r][i][k]) / 2.0;
                        Pt { x: p.x + (after_dir.y / l) * o, y: p.y - (after_dir.x / l) * o }
                    }
                };
                moved_ring.push(pt);
            }
            level.push(moved_ring);
        }
        levels.push(level);
    }
    // a ring whose edges turn round, or whose corners went far past them, is too small for its cuts
    let mut reach_values: Vec<f64> = Vec::with_capacity(outer.len());
    for p in &outer {
        reach_values.push(js::hypot2(p.x - outer[0].x, p.y - outer[0].y));
    }
    let reach = js::max_of(&reach_values) + 1.0;
    for level in levels.iter().skip(1) {
        for (r, ring) in rings.iter().enumerate() {
            let moved = &level[r];
            for i in 0..ring.len() {
                let j = (i + 1) % ring.len();
                let d0 = sub(ring[j], ring[i]);
                let d1 = sub(moved[j], moved[i]);
                if d0.x * d1.x + d0.y * d1.y <= 0.0 {
                    return None;
                }
                if js::hypot2(moved[i].x - ring[i].x, moved[i].y - ring[i].y) > 4.0 * reach {
                    return None;
                }
            }
            if js::sign(signed_area(moved)) != js::sign(signed_area(ring)) {
                return None;
            }
        }
    }
    let mut faces: Vec<Vec<f64>> = Vec::new();
    // a face, turned so its outside is the side `outward` points to
    let mut add = |pts: Vec<[f64; 3]>, outward: [f64; 3]| {
        if pts.len() < 3 {
            return;
        }
        let (mut nx, mut ny, mut nz) = (0.0, 0.0, 0.0);
        for (i, p) in pts.iter().enumerate() {
            let q = pts[(i + 1) % pts.len()];
            nx += (p[1] - q[1]) * (p[2] + q[2]);
            ny += (p[2] - q[2]) * (p[0] + q[0]);
            nz += (p[0] - q[0]) * (p[1] + q[1]);
        }
        let ordered: Vec<[f64; 3]> = if nx * outward[0] + ny * outward[1] + nz * outward[2] < 0.0 {
            pts.iter().rev().copied().collect()
        } else {
            pts
        };
        faces.push(ordered.iter().flat_map(|p| p.iter().copied()).collect());
    };
    let normal = [-up.x * sin, -up.y * sin, cos];
    let with_holes = |level: &[Vec<Pt>], depth: f64| -> Vec<[f64; 3]> {
        let holes_of: Vec<Vec<Pt>> = level[1..].to_vec();
        joined_ring(&level[0], &holes_of).into_iter().map(|p| to_world(p, depth)).collect()
    };
    add(with_holes(&levels[0], 0.0), normal);
    add(with_holes(&levels[levels.len() - 1], s.thickness), [-normal[0], -normal[1], -normal[2]]);
    for (r, ring) in rings.iter().enumerate() {
        let n = ring.len();
        for i in 0..n {
            let j = (i + 1) % n;
            let d = sub(ring[j], ring[i]);
            let l = js::hypot2(d.x, d.y);
            let plate_out = Pt { x: d.y / l, y: -d.x / l };
            let out = [along.x * plate_out.x + up.x * plate_out.y * cos, along.y * plate_out.x + up.y * plate_out.y * cos, -0.5];
            for k in 0..depths.len().saturating_sub(1) {
                let raw = [
                    to_world(levels[k][r][i], depths[k]),
                    to_world(levels[k][r][j], depths[k]),
                    to_world(levels[k + 1][r][j], depths[k + 1]),
                    to_world(levels[k + 1][r][i], depths[k + 1]),
                ];
                // each point dropped when it sits on the one before it in the raw list
                let kept: Vec<[f64; 3]> = raw
                    .iter()
                    .enumerate()
                    .filter(|(nidx, p)| {
                        *nidx == 0 || js::hypot3(p[0] - raw[nidx - 1][0], p[1] - raw[nidx - 1][1], p[2] - raw[nidx - 1][2]) > 1e-6
                    })
                    .map(|(_, p)| *p)
                    .collect();
                add(kept, out);
            }
        }
    }
    let mut holes_abs = 0.0;
    for h in &holes {
        holes_abs = holes_abs + signed_area(h).abs();
    }
    let plate_area = signed_area(&outer).abs() - holes_abs;
    let face_values: Vec<Value> = faces.into_iter().map(Value::Nums).collect();
    Some(Value::from(Obj::new().set("faces", Value::Arr(face_values)).set("area", plate_area).set("planArea", plate_area * cos)))
}

fn points(v: &Value) -> Result<Vec<Pt>, String> {
    let f = v.nums().ok_or("the points must be a list of numbers")?;
    if f.len() % 2 != 0 {
        return Err("the points come in pairs".into());
    }
    if !f.iter().all(|x| x.is_finite()) {
        return Err(to_typescript("a roof point is not finite"));
    }
    Ok(f.chunks_exact(2).map(|c| Pt { x: c[0], y: c[1] }).collect())
}

fn num(v: &Value) -> Result<f64, String> {
    let x = v.as_f64().ok_or_else(|| "a number is expected".to_string())?;
    if !x.is_finite() {
        return Err(to_typescript("a roof number is not finite"));
    }
    Ok(x)
}

fn eave_of(v: &Value) -> Result<Eave, String> {
    Ok(match v.as_str().ok_or("the eave cut is a word")? {
        "vertical" => Eave::Vertical,
        "horizontal" => Eave::Horizontal,
        "double" => Eave::Double,
        "square" => Eave::Square,
        _ => return Err(to_typescript("an eave cut is not one of the cuts")),
    })
}

fn hole_of(v: &Value) -> Result<Hole, String> {
    Ok(match v.as_str().ok_or("the hole cut is a word")? {
        "vertical" => Hole::Vertical,
        "splayed" => Hole::Splayed,
        "square" => Hole::Square,
        _ => return Err(to_typescript("a hole cut is not one of the cuts")),
    })
}

fn axis_of(v: &Value) -> Result<[Pt; 2], String> {
    let p = points(v)?;
    if p.len() != 2 {
        return Err("the axis is two points".into());
    }
    Ok([p[0], p[1]])
}

fn spec_of(input: &Value) -> Result<Spec, String> {
    let holes = match input.at(1).as_arr() {
        Some(list) => list.iter().map(points).collect::<Result<Vec<_>, _>>()?,
        None => return Err("the holes are a list".into()),
    };
    let side = num(input.at(3))?;
    Ok(Spec {
        outline: points(input.at(0))?,
        holes,
        axis: axis_of(input.at(2))?,
        side,
        pitch: num(input.at(4))?,
        axis_z: num(input.at(5))?,
        thickness: num(input.at(6))?,
        eave: eave_of(input.at(7))?,
        vertical: num(input.at(8))?,
        hole: hole_of(input.at(9))?,
    })
}

fn pt_value(p: &Pt) -> Value {
    Value::from(Obj::new().set("x", p.x).set("y", p.y))
}

fn pt_list(pts: &[Pt]) -> Value {
    Value::Arr(pts.iter().map(pt_value).collect())
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // cleanRing(pts, tolerance)
        1 => {
            let pts = points(input.at(0))?;
            let tolerance = num(input.at(1))?;
            Ok(pt_list(&clean_ring(&pts, tolerance)))
        }
        // splitHoles(ring, tolerance): { outer, holes }
        2 => {
            let pts = points(input.at(0))?;
            let tolerance = num(input.at(1))?;
            let (outer, holes) = split_holes(&pts, tolerance);
            Ok(Value::from(Obj::new().set("outer", pt_list(&outer)).set("holes", Value::Arr(holes.iter().map(|h| pt_list(h)).collect()))))
        }
        // buildRoofFace(s): the face, or null
        3 => {
            let s = spec_of(input)?;
            Ok(build_roof_face(&s).unwrap_or(Value::Null))
        }
        // roofFaceProblem(s): the message, or null
        4 => {
            let s = spec_of(input)?;
            Ok(match face_problem(&s) {
                Some(msg) => Value::from(msg),
                None => Value::Null,
            })
        }
        // pitchThrough(axis, at, rise): { pitch, side }, or null
        5 => {
            let axis = axis_of(input.at(0))?;
            let at = points(input.at(1))?;
            if at.len() != 1 {
                return Err("the point is one point".into());
            }
            let rise = num(input.at(2))?;
            Ok(match pitch_through(axis, at[0], rise) {
                Some((pitch, side)) => Value::from(Obj::new().set("pitch", pitch).set("side", side)),
                None => Value::Null,
            })
        }
        // sideOf(axis, at): 1 or -1
        6 => {
            let axis = axis_of(input.at(0))?;
            let at = points(input.at(1))?;
            if at.len() != 1 {
                return Err("the point is one point".into());
            }
            Ok(Value::Num(side_of(axis, at[0])))
        }
        _ => Err(format!("no roof face operation {own}")),
    }
}
