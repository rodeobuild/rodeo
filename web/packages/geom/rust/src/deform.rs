//! deformShapes.ts in Rust (module 13, ops 1301 and 1302): the Deform tool's sums. A solid is its triangles: each is cut
//! small enough to take the curve, with its neighbours cut to match so no crack opens, and then every point is moved.
//! Each port runs the TypeScript's operations in the same order with the same float operations, so its values are the
//! same to the bit (Math.hypot is rodeo_format's js::hypot3, Math.cos and Math.sin its trigonometry, Math.min and
//! Math.max its JavaScript semantics). The cut's Map keyed by a side's two corners becomes a HashMap of the same
//! lookups; its points keep the order they were pushed in.
//!
//! Ops: 1301 deformed(flat triangles, params, longest): stitched, cut, mapped, flat triangles out.
//! 1314 mappedLines(flat lines, params, longest): the Deform preview's lines cut and mapped. 1315 protractor(centre,
//! normal, size): the protractor's ring of 48 arcs and its normal line (the Deform tool's protractor).
//! 1302 deformedAround(flat points, flat triangles, changing flags, params, longest): the cut of a face's neighbours,
//! the points next to them mapped, the rest kept.
//! The params are 26 numbers: 0 kind (0 twist, 1 twistFace, 2 taper, 3 bulge, 4 bend), 1 to 9 the frame's centre,
//! axis and across, 10 far, 11 amount, 12 symmetric (taper, bulge); 13 to 21 a bend's start, along and toward, 22
//! length, 23 degrees, 24 its symmetric, 25 its finite.

use crate::solid::stitched;
use rodeo_format::js;
use rodeo_format::Value;
use std::collections::HashMap;

type V3 = [f64; 3];
const PI: f64 = std::f64::consts::PI;
/// Most triangles a deformed solid is cut into (MOST_TRIANGLES)
const MOST_TRIANGLES: usize = 16000;

fn sub(a: V3, b: V3) -> V3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
fn add(a: V3, b: V3) -> V3 {
    [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}
fn scale(a: V3, k: f64) -> V3 {
    [a[0] * k, a[1] * k, a[2] * k]
}
fn dot(a: V3, b: V3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
fn cross(a: V3, b: V3) -> V3 {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}
fn length(a: V3) -> f64 {
    js::hypot3(a[0], a[1], a[2])
}

/// A deformation read from its params (see the header)
struct Spec {
    kind: u32,
    center: V3,
    axis: V3,
    across: V3,
    far: f64,
    amount: f64,
    symmetric: bool,
    start: V3,
    along: V3,
    toward: V3,
    length: f64,
    degrees: f64,
    bend_symmetric: bool,
    finite: bool,
}

fn v3(p: &[f64], at: usize) -> V3 {
    [p[at], p[at + 1], p[at + 2]]
}

fn spec_of(p: &[f64]) -> Result<Spec, String> {
    if p.len() != 26 {
        return Err("the deformation's params are 26 numbers".into());
    }
    let kind = p[0];
    if !(kind == 0.0 || kind == 1.0 || kind == 2.0 || kind == 3.0 || kind == 4.0) {
        return Err("no such deformation".into());
    }
    Ok(Spec {
        kind: kind as u32,
        center: v3(p, 1),
        axis: v3(p, 4),
        across: v3(p, 7),
        far: p[10],
        amount: p[11],
        symmetric: p[12] != 0.0,
        start: v3(p, 13),
        along: v3(p, 16),
        toward: v3(p, 19),
        length: p[22],
        degrees: p[23],
        bend_symmetric: p[24] != 0.0,
        finite: p[25] != 0.0,
    })
}

/// the point turned about an axis by an angle (turned)
fn turned(v: V3, axis: V3, angle: f64) -> V3 {
    let (c, s) = (js::cos(angle), js::sin(angle));
    add(add(scale(v, c), scale(cross(axis, v), s)), scale(axis, dot(axis, v) * (1.0 - c)))
}

/// a point scaled out from the axis through the centre (scaledAcross)
fn scaled_across(sp: &Spec, q: V3, k: f64) -> V3 {
    let up = scale(sp.axis, dot(q, sp.axis));
    let flat = sub(q, up);
    if sp.symmetric {
        return add(sp.center, add(up, scale(flat, k)));
    }
    let way = scale(sp.across, dot(flat, sp.across));
    add(sp.center, add(up, add(sub(flat, way), scale(way, k))))
}

/// where a bend moves a point (bendMap; identity when the bend turns by nothing)
fn bend_point(sp: &Spec, p: V3) -> V3 {
    let whole = (sp.degrees * PI) / 180.0;
    if whole.abs() < 1e-9 {
        return p;
    }
    let radius = sp.length / whole;
    let q = sub(p, sp.start);
    let s = dot(q, sp.along);
    if s <= 0.0 && !sp.bend_symmetric {
        return p;
    }
    let way = if s < 0.0 { scale(sp.along, -1.0) } else { sp.along };
    let run = s.abs();
    let w = dot(q, sp.toward);
    let rest = sub(sub(q, scale(sp.along, s)), scale(sp.toward, w));
    let angle = (if sp.finite { js::min(run, sp.length) } else { run }) / radius;
    let beyond = if sp.finite { js::max(0.0, run - sp.length) } else { 0.0 };
    let out = sub(scale(way, js::sin(angle)), scale(sp.toward, js::cos(angle)));
    let ahead = add(scale(way, js::cos(angle)), scale(sp.toward, js::sin(angle)));
    let at = add(scale(sp.toward, radius), scale(out, radius - w));
    add(sp.start, add(add(at, scale(ahead, beyond)), rest))
}

/// the point moved by the deformation (mapOf's maps, one point)
fn map_point(sp: &Spec, p: V3) -> V3 {
    match sp.kind {
        4 => bend_point(sp, p),
        _ => {
            let q = sub(p, sp.center);
            let whole = (sp.amount * PI) / 180.0;
            match sp.kind {
                0 => {
                    // twist
                    let turn = (whole * dot(q, sp.axis)) / sp.far;
                    add(sp.center, turned(q, sp.axis, turn))
                }
                1 => {
                    // twistFace
                    let share = 1.0 - js::min(1.0, js::max(0.0, dot(q, sp.axis) / sp.far));
                    add(sp.center, turned(q, sp.axis, whole * share))
                }
                2 => {
                    // taper
                    let share = dot(q, sp.axis) / sp.far;
                    scaled_across(sp, q, js::max(0.01, 1.0 + (sp.amount - 1.0) * share))
                }
                _ => {
                    // bulge
                    let share = dot(q, sp.axis) / sp.far;
                    scaled_across(sp, q, js::max(0.01, 1.0 + (sp.amount - 1.0) * (1.0 - share * share)))
                }
            }
        }
    }
}

/// A mesh being cut: its points, its triangles, and which triangles are changed
#[derive(Clone)]
struct Pieces {
    points: Vec<V3>,
    tris: Vec<[usize; 3]>,
    changing: Vec<bool>,
}

fn edge_key(p: usize, q: usize) -> (usize, usize) {
    if p < q {
        (p, q)
    } else {
        (q, p)
    }
}

fn push_all(next: &mut Vec<[usize; 3]>, flags: &mut Vec<bool>, flag: bool, list: &[[usize; 3]]) {
    for t in list {
        next.push(*t);
        flags.push(flag);
    }
}

/// the mesh with its long sides cut, each triangle's neighbours cut to match (cutSmall); stops growing past `most`
fn cut_small(mut mesh: Pieces, longest: f64, most: usize) -> Pieces {
    for _pass in 0..12 {
        let mut cuts: HashMap<(usize, usize), usize> = HashMap::new();
        for (i, t) in mesh.tris.iter().enumerate() {
            if !mesh.changing[i] {
                continue;
            }
            for k in 0..3 {
                let (p, q) = (t[k], t[(k + 1) % 3]);
                if length(sub(mesh.points[p], mesh.points[q])) <= longest {
                    continue;
                }
                let key = edge_key(p, q);
                if !cuts.contains_key(&key) {
                    cuts.insert(key, mesh.points.len());
                    let mid = scale(add(mesh.points[p], mesh.points[q]), 0.5);
                    mesh.points.push(mid);
                }
            }
        }
        if cuts.is_empty() || mesh.tris.len() > most {
            break;
        }
        let mut next: Vec<[usize; 3]> = Vec::new();
        let mut flags: Vec<bool> = Vec::new();
        for (i, t) in mesh.tris.iter().enumerate() {
            let flag = mesh.changing[i];
            let mids: [Option<usize>; 3] = [0, 1, 2].map(|k| cuts.get(&edge_key(t[k], t[(k + 1) % 3])).copied());
            let count = mids.iter().filter(|m| m.is_some()).count();
            match count {
                0 => push_all(&mut next, &mut flags, flag, &[*t]),
                3 => {
                    let (ab, bc, ca) = (mids[0].unwrap(), mids[1].unwrap(), mids[2].unwrap());
                    push_all(
                        &mut next,
                        &mut flags,
                        flag,
                        &[[t[0], ab, ca], [ab, t[1], bc], [ca, bc, t[2]], [ab, bc, ca]],
                    );
                }
                1 => {
                    let k = mids.iter().position(|m| m.is_some()).unwrap();
                    let (a, b, c) = (t[k], t[(k + 1) % 3], t[(k + 2) % 3]);
                    let m = mids[k].unwrap();
                    push_all(&mut next, &mut flags, flag, &[[a, m, c], [m, b, c]]);
                }
                _ => {
                    // the side not cut comes last
                    let free = mids.iter().position(|m| m.is_none()).unwrap();
                    let k = (free + 1) % 3;
                    let (a, b, c) = (t[k], t[(k + 1) % 3], t[(k + 2) % 3]);
                    let (m, n) = (mids[k].unwrap(), mids[(k + 1) % 3].unwrap());
                    push_all(&mut next, &mut flags, flag, &[[m, b, n], [a, m, n], [a, n, c]]);
                }
            }
        }
        mesh.tris = next;
        mesh.changing = flags;
    }
    mesh
}

/// the triangles' corners as flat x, y, z (flatOf)
fn flat_of(points: &[V3], tris: &[[usize; 3]]) -> Vec<f64> {
    let mut out = Vec::with_capacity(tris.len() * 9);
    for t in tris {
        for &v in t {
            out.extend_from_slice(&points[v]);
        }
    }
    out
}

fn floats(v: &Value) -> Result<Vec<f64>, String> {
    v.nums().ok_or_else(|| "expected a list of numbers".to_string())
}

fn num(v: &Value) -> Result<f64, String> {
    v.as_f64().ok_or_else(|| "expected a number".to_string())
}

fn to_v3s(flat: &[f64]) -> Result<Vec<V3>, String> {
    if flat.len() % 3 != 0 {
        return Err("the points come in triples".into());
    }
    Ok(flat.chunks_exact(3).map(|c| [c[0], c[1], c[2]]).collect())
}

fn to_tris(flat: &[f64]) -> Result<Vec<[usize; 3]>, String> {
    if flat.len() % 3 != 0 {
        return Err("the triangles come in threes".into());
    }
    let mut out = Vec::with_capacity(flat.len() / 3);
    for c in flat.chunks_exact(3) {
        let mut t = [0usize; 3];
        for k in 0..3 {
            if !(c[k].is_finite() && c[k] >= 0.0 && c[k].fract() == 0.0) {
                return Err("a corner index is not a whole number".into());
            }
            t[k] = c[k] as usize;
        }
        out.push(t);
    }
    Ok(out)
}

/// farHeight: the height off the plane of whatever is farthest from it, with its sign; 1 when everything is on the plane
/// (and when the height is NaN or zero, as `far || 1`).
fn far_height(points: &[V3], center: V3, axis: V3) -> f64 {
    far_height_iter(points.iter().copied(), center, axis)
}

/// farHeight over points given as a stream (the fast lane reads them straight from the numbers, no list made).
fn far_height_iter(points: impl Iterator<Item = V3>, center: V3, axis: V3) -> f64 {
    let mut far: f64 = 0.0;
    for p in points {
        let h = dot(sub(p, center), axis);
        // with the plane halfway, the positive end counts as the far one
        if h.abs() > far.abs() + 1e-9 || (h > 0.0 && far < 0.0 && (h + far).abs() <= 1e-9) {
            far = h;
        }
    }
    if far == 0.0 || far.is_nan() {
        1.0
    } else {
        far
    }
}

/// sizeOfPoints: the corner to corner diagonal of the points' box, 1 when that is zero or NaN.
fn size_of_points(points: &[V3]) -> f64 {
    size_of_points_iter(points.iter().copied())
}

/// sizeOfPoints over points given as a stream (the fast lane).
fn size_of_points_iter(points: impl Iterator<Item = V3>) -> f64 {
    // The box as Math.min and Math.max make it, as selects (js::min and js::max branch, and their branches cost about half
    // the loop, 2026-12-21). A NaN sticks to its axis (v != v takes it, and a NaN low or high keeps itself), as Math.min
    // and Math.max give NaN. The sign of a zero bound is left as it falls: a difference of zeros is a zero whatever its
    // sign, and hypot squares its parts, so the diagonal is the same to the bit.
    #[inline(always)]
    fn lo_of(lo: f64, v: f64) -> f64 {
        if v < lo || v != v {
            v
        } else {
            lo
        }
    }
    #[inline(always)]
    fn hi_of(hi: f64, v: f64) -> f64 {
        if v > hi || v != v {
            v
        } else {
            hi
        }
    }
    // two points at a time: the pair's own low and high (off the chain) meet the running bounds once, which is the same
    // as meeting each point in turn (a NaN sticks either way, and the sign of a zero bound does not reach the diagonal)
    let (mut x0, mut y0, mut z0) = (f64::INFINITY, f64::INFINITY, f64::INFINITY);
    let (mut x1, mut y1, mut z1) = (f64::NEG_INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    let mut pts = points;
    while let Some(a) = pts.next() {
        match pts.next() {
            Some(b) => {
                x0 = lo_of(x0, lo_of(a[0], b[0]));
                y0 = lo_of(y0, lo_of(a[1], b[1]));
                z0 = lo_of(z0, lo_of(a[2], b[2]));
                x1 = hi_of(x1, hi_of(a[0], b[0]));
                y1 = hi_of(y1, hi_of(a[1], b[1]));
                z1 = hi_of(z1, hi_of(a[2], b[2]));
            }
            None => {
                x0 = lo_of(x0, a[0]);
                y0 = lo_of(y0, a[1]);
                z0 = lo_of(z0, a[2]);
                x1 = hi_of(x1, a[0]);
                y1 = hi_of(y1, a[1]);
                z1 = hi_of(z1, a[2]);
            }
        }
    }
    let low = [x0, y0, z0];
    let high = [x1, y1, z1];
    let d = js::hypot3(high[0] - low[0], high[1] - low[1], high[2] - low[2]);
    if d == 0.0 || d.is_nan() {
        1.0
    } else {
        d
    }
}

/// twistFaceLow: the lowest height (at most 0) of the points of the flagged triangles, against the plane through `center`
/// with `normal` (the Twist Face tool's far end, before its `|| -1`).
fn twist_face_low(points: &[V3], tris: &[[usize; 3]], flags: &[bool], center: V3, normal: V3) -> f64 {
    let mut low = 0.0;
    for (t, &on) in tris.iter().zip(flags) {
        if !on {
            continue;
        }
        for &v in t {
            low = js::min(low, dot(sub(points[v], center), normal));
        }
    }
    low
}

fn v3_of(v: &[f64]) -> V3 {
    [v[0], v[1], v[2]]
}

/// deformShapes.ts's unit: the vector scaled to length one, or zeros when its length is zero or not a number.
fn unit_or_zero(a: V3) -> V3 {
    let l = length(a);
    if l != 0.0 && !l.is_nan() {
        scale(a, 1.0 / l)
    } else {
        [0.0, 0.0, 0.0]
    }
}

/// The module's operations of this file (see the header).
/// The fast lane (lib.rs `fast`, 2026-12-21): farHeight (op 1311: the flat points, then the centre and the axis) on the
/// numbers as they are; the same maths as `call`, read in the same order. (sizeOfPoints moved to a room: op 1316.)
pub fn fast(own: u32, input: &[f64], out: &mut Vec<f64>) -> bool {
    match own {
        11 if input.len() >= 6 && (input.len() - 6) % 3 == 0 => {
            let n = input.len() - 6;
            let points = input[..n].chunks_exact(3).map(|c| [c[0], c[1], c[2]]);
            let center = [input[n], input[n + 1], input[n + 2]];
            let axis = [input[n + 3], input[n + 4], input[n + 5]];
            out.push(far_height_iter(points, center, axis));
            true
        }
        _ => false,
    }
}

pub fn call(own: u32, input: Value) -> Result<Value, String> {
    match own {
        1 => {
            // 1301 deformed(flat triangles, params, longest): every point mapped, the triangles cut to no longer than longest
            let flat = floats(input.at(0))?;
            let sp = spec_of(&floats(input.at(1))?)?;
            let longest = num(input.at(2))?;
            let (_tol, points, tris) = stitched(&flat)?;
            let n = tris.len();
            let cut = cut_small(Pieces { points, tris, changing: vec![true; n] }, longest, MOST_TRIANGLES);
            let mapped: Vec<V3> = cut.points.iter().map(|&p| map_point(&sp, p)).collect();
            Ok(Value::Nums(flat_of(&mapped, &cut.tris)))
        }
        2 => {
            // 1302 deformedAround(flat points, flat triangles, changing flags, params, longest)
            let points = to_v3s(&floats(input.at(0))?)?;
            let tris = to_tris(&floats(input.at(1))?)?;
            let flags = floats(input.at(2))?;
            if flags.len() != tris.len() {
                return Err("one changing flag for each triangle".into());
            }
            let sp = spec_of(&floats(input.at(3))?)?;
            let longest = num(input.at(4))?;
            let changing: Vec<bool> = flags.iter().map(|&f| f != 0.0).collect();
            let cut = cut_small(Pieces { points, tris, changing }, longest, MOST_TRIANGLES);
            let mut moving = vec![false; cut.points.len()];
            for (i, t) in cut.tris.iter().enumerate() {
                if cut.changing[i] {
                    for &v in t {
                        moving[v] = true;
                    }
                }
            }
            let mapped: Vec<V3> = cut
                .points
                .iter()
                .enumerate()
                .map(|(v, &p)| if moving[v] { map_point(&sp, p) } else { p })
                .collect();
            Ok(Value::Nums(flat_of(&mapped, &cut.tris)))
        }
        // farHeight(flat points, [centre, axis] 6 numbers): the far height off the plane
        11 => {
            let flat = floats(input.at(0))?;
            let frame = floats(input.at(1))?;
            if flat.len() % 3 != 0 || frame.len() < 6 {
                return Err("the points come in triples, the frame as a centre and an axis".into());
            }
            let points = to_v3s(&flat)?;
            Ok(Value::from(far_height(&points, v3_of(&frame[0..3]), v3_of(&frame[3..6]))))
        }
        // sizeOfPoints(flat points): the diagonal of their box
        12 => {
            let points = to_v3s(&floats(input.at(0))?)?;
            Ok(Value::from(size_of_points(&points)))
        }
        // twistFaceLow(flat points, flat triangles, changing flags 1|0 per triangle, centre, normal): the low height or 0
        13 => {
            let points = to_v3s(&floats(input.at(0))?)?;
            let tris = to_tris(&floats(input.at(1))?)?;
            let flags: Vec<bool> = floats(input.at(2))?.iter().map(|&f| f != 0.0).collect();
            let centre = floats(input.at(3))?;
            let normal = floats(input.at(4))?;
            if flags.len() != tris.len() || centre.len() < 3 || normal.len() < 3 {
                return Err("one changing flag for each triangle, a centre and a normal".into());
            }
            Ok(Value::from(twist_face_low(&points, &tris, &flags, v3_of(&centre), v3_of(&normal))))
        }
        14 => {
            // 1314 mappedLines(flat lines, params, longest): each line (a, b: six numbers) cut into at most 32 pieces no longer
            // than longest, its piece ends mapped by the params (none: as they are). Output: six numbers per piece.
            let lines = floats(input.at(0))?;
            let params = floats(input.at(1))?;
            let longest = num(input.at(2))?;
            let sp = if params.is_empty() { None } else { Some(spec_of(&params)?) };
            let mut out: Vec<f64> = Vec::new();
            for c in lines.chunks_exact(6) {
                let (a, b) = (v3_of(&c[0..3]), v3_of(&c[3..6]));
                let pieces = js::min_of(&[32.0, js::max_of(&[1.0, (length(sub(b, a)) / longest).ceil()])]);
                let map = |p: V3| -> V3 {
                    match &sp {
                        Some(s) => map_point(s, p),
                        None => p,
                    }
                };
                let mut was = map(a);
                let mut i = 1.0f64;
                while i <= pieces {
                    let now = map(add(a, scale(sub(b, a), i / pieces)));
                    out.extend_from_slice(&was);
                    out.extend_from_slice(&now);
                    was = now;
                    i += 1.0;
                }
            }
            Ok(Value::Nums(out))
        }
        15 => {
            // 1315 protractor(centre, normal, size): the ring as 48 arcs (each arc's two ends, x y z), then the normal's
            // line through the centre, flat. The protractor's reference and pointer lines are added by the caller.
            let c = floats(input.at(0))?;
            let n = floats(input.at(1))?;
            let size = num(input.at(2))?;
            if c.len() < 3 || n.len() < 3 {
                return Err("a centre and a normal".into());
            }
            let (centre, normal) = (v3_of(&c), v3_of(&n));
            let across = unit_or_zero(cross(if normal[2].abs() < 0.9 { [0.0, 0.0, 1.0] } else { [1.0, 0.0, 0.0] }, normal));
            let other = cross(normal, across);
            let at = |a: f64| -> V3 {
                [
                    centre[0] + (across[0] * js::cos(a) + other[0] * js::sin(a)) * size,
                    centre[1] + (across[1] * js::cos(a) + other[1] * js::sin(a)) * size,
                    centre[2] + (across[2] * js::cos(a) + other[2] * js::sin(a)) * size,
                ]
            };
            let mut out: Vec<f64> = Vec::with_capacity(294);
            for i in 0..48 {
                let (a, b) = (((i as f64) * std::f64::consts::PI) / 24.0, (((i + 1) as f64) * std::f64::consts::PI) / 24.0);
                out.extend_from_slice(&at(a));
                out.extend_from_slice(&at(b));
            }
            out.extend_from_slice(&[centre[0] - normal[0] * size, centre[1] - normal[1] * size, centre[2] - normal[2] * size]);
            out.extend_from_slice(&[centre[0] + normal[0] * size, centre[1] + normal[1] * size, centre[2] + normal[2] * size]);
            Ok(Value::Nums(out))
        }
        17 => hold_size_points(&input),
        18 => size_of_held_points(&input),
        19 => drop_size_points(&input),
        _ => Err(format!("no operation 13{:02}", own)),
    }
}

// sizeOfPoints' held points (ops 1317 to 1319, 2026-12-21): the flat points of an object the caller replaces when they
// change (deform.ts keeps the chosen solids' points while what's chosen stays), kept under a key. A query by a key the
// module does not hold answers -1, and the TypeScript holds it again and asks once more.
thread_local! {
    static SIZE_HELD: std::cell::RefCell<HashMap<u64, Vec<f64>>> = std::cell::RefCell::new(HashMap::new());
}

fn key_of(v: &Value) -> Result<u64, String> {
    match v.as_f64() {
        Some(k) if k >= 0.0 && k.fract() == 0.0 => Ok(k as u64),
        _ => Err("the key is a whole number".into()),
    }
}

/// 1317 holdSizePoints (input [key, flat points]): keeps the points under key, replacing what was there. Answer 1.
fn hold_size_points(input: &Value) -> Result<Value, String> {
    let key = key_of(input.at(0))?;
    let pts = match input.at(1) {
        Value::F64s(f) if f.len() % 3 == 0 => f.clone(),
        _ => return Err(rodeo_format::wasm::to_typescript("the points as x y z")),
    };
    let fresh = SIZE_HELD.with(|h| h.borrow_mut().insert(key, pts).is_none());
    if fresh {
        rodeo_format::wasm::hold(1);
    }
    Ok(Value::Num(1.0))
}

/// 1318 sizeOfHeldPoints (input [key]): sizeOfPoints (1312) of the points held under key, or -1 when key is not held.
fn size_of_held_points(input: &Value) -> Result<Value, String> {
    let key = key_of(input.at(0))?;
    Ok(Value::Num(SIZE_HELD.with(|h| match h.borrow().get(&key) {
        Some(pts) => size_of_points_iter(pts.chunks_exact(3).map(|c| [c[0], c[1], c[2]])),
        None => -1.0,
    })))
}

/// 1319 dropSizePoints (input [key]): lets the points under key go. Answer 1 when they were kept, else 0.
fn drop_size_points(input: &Value) -> Result<Value, String> {
    let key = key_of(input.at(0))?;
    let was = SIZE_HELD.with(|h| h.borrow_mut().remove(&key).is_some());
    if was {
        rodeo_format::wasm::release(1);
    }
    Ok(Value::Num(if was { 1.0 } else { 0.0 }))
}
