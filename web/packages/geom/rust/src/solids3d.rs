//! solids3d.ts in Rust (module 10, ops 1001 to 1043): the solids the 3D tools make from outlines, paths and sections.
//! The outline clips and the turned, swept, lofted and screwed solids, the prism (its caps by earcut, as the
//! TypeScript's), and the transforms of a solid's faces. Each port runs the TypeScript's operations in the same order with
//! the same float operations, so its values are the same to the bit. Math.min, Math.max, Math.hypot, Math's trigonometry
//! and `%` go through rodeo_format::js. mapSolid stays in TypeScript: it takes a callback.
//!
//! Ops: 1001 axisProfile, 1002 sectionProfile, 1003 clipOutline, 1004 lathe, 1005 bored, 1006 circleOutline, 1007
//! polygonBody, 1008 turnedSection, 1009 prism, 1010 sweep, 1011 loft, 1012 tube, 1013 helical; 1040 placedSolid,
//! 1041 lying, 1042 onEdge, 1043 onLayer.

use rodeo_format::earcut::earcut;
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

type P2 = [f64; 2];
type P3 = [f64; 3];
/// A solid: each face's corners' x, y and z in turn
type Solid = Vec<Vec<f64>>;

/// how many facets a full turn takes (solids3d's TURN)
const TURN: usize = 48;
const NEAR_AXIS: f64 = 1e-9;
const PI: f64 = std::f64::consts::PI;

/// twice a closed outline's area, positive when it runs anticlockwise (area2)
fn area2(pts: &[P2]) -> f64 {
    let n = pts.len();
    let mut a = 0.0;
    for i in 0..n {
        let (p, q) = (pts[i], pts[(i + 1) % n]);
        a = a + p[0] * q[1] - q[0] * p[1];
    }
    a
}

/// What of a closed outline has x at or past 0, closed along x = 0 (clipped)
fn clipped(pts: &[P2]) -> Vec<P2> {
    let n = pts.len();
    let mut out = Vec::new();
    for i in 0..n {
        let (p, q) = (pts[i], pts[(i + 1) % n]);
        if p[0] >= 0.0 {
            out.push(p);
        }
        if (p[0] > 0.0 && q[0] < 0.0) || (p[0] < 0.0 && q[0] > 0.0) {
            let t = p[0] / (p[0] - q[0]);
            out.push([0.0, p[1] + (q[1] - p[1]) * t]);
        }
    }
    out
}

/// What of a closed outline lies on one side of its axis (axisProfile): x its distance from the axis, y its place along it
fn axis_profile(outline: &[P2], x_axis: bool) -> Vec<P2> {
    if x_axis {
        let xs: Vec<f64> = outline.iter().map(|p| p[0]).collect();
        let top = js::max_of(&xs);
        let turned: Vec<P2> = outline.iter().map(|p| [p[1], top - p[0]]).collect();
        clipped(&turned)
    } else {
        clipped(outline)
    }
}

/// What of a closed outline in a section cut along x lies below that axis (sectionProfile)
fn section_profile(outline: &[P2]) -> Vec<P2> {
    let turned: Vec<P2> = outline.iter().map(|p| [-p[1], p[0]]).collect();
    clipped(&turned)
}

/// What of a closed outline keeps the side values (one per point, precomputed) at or above 0 (clipOutline)
fn clip_outline(outline: &[P2], side: &[f64]) -> Vec<P2> {
    let n = outline.len();
    let mut out = Vec::new();
    for i in 0..n {
        let (p, q) = (outline[i], outline[(i + 1) % n]);
        let (a, b) = (side[i], side[(i + 1) % n]);
        if a >= 0.0 {
            out.push(p);
        }
        if (a > 0.0 && b < 0.0) || (a < 0.0 && b > 0.0) {
            let t = a / (a - b);
            out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
        }
    }
    out
}

/// How far a ray at angle `t` from the origin runs inside a convex plan round the origin (reachOf)
fn reach_of(plan: &[P2], t: f64) -> f64 {
    let (c, s) = (js::cos(t), js::sin(t));
    let mut best = f64::INFINITY;
    let n = plan.len();
    for i in 0..n {
        let (a, b) = (plan[i], plan[(i + 1) % n]);
        let (ex, ey) = (b[0] - a[0], b[1] - a[1]);
        let det = c * ey - s * ex;
        if det.abs() < 1e-12 {
            continue;
        }
        let along = (a[0] * ey - a[1] * ex) / det;
        if along > 0.0 {
            best = js::min(best, along);
        }
    }
    best
}

/// A face's corners' coordinates in turn, as one flat list
fn flat3(corners: &[P3]) -> Vec<f64> {
    corners.iter().flat_map(|c| c.iter().copied()).collect()
}

/// A count the TypeScript takes as `Array.from({ length })` or a loop bound: a whole non-negative number, else a hand-off
fn count_of(n: f64) -> Result<usize, String> {
    if n.is_finite() && n >= 0.0 && n.fract() == 0.0 {
        Ok(n as usize)
    } else {
        Err(to_typescript("a count that is not a whole number"))
    }
}

/// A closed profile (x from the axis, y up it) turned once about z; with a convex plan round the origin, every point
/// keeps within it (lathe).
fn lathe(profile: &[P2], plan: Option<&[P2]>) -> Solid {
    let mut lp: Vec<P2> = profile.to_vec();
    if area2(profile) < 0.0 {
        lp.reverse();
    }
    let even: Vec<f64> = (0..TURN).map(|i| i as f64 * 2.0 * PI / TURN as f64).collect();
    let corners: Vec<f64> = match plan {
        Some(pl) => pl.iter().map(|p| js::rem(js::atan2(p[1], p[0]) + 2.0 * PI, 2.0 * PI)).collect(),
        None => Vec::new(),
    };
    let mut angles: Vec<f64> = even.into_iter().filter(|&t| !corners.iter().any(|&c| (c - t).abs() < 1e-9)).collect();
    angles.extend(corners.iter().copied());
    js::sort_by(&mut angles, |a, b| *a - *b);
    struct Ring {
        c: f64,
        s: f64,
        reach: f64,
    }
    let rings: Vec<Ring> = angles
        .iter()
        .map(|&t| Ring {
            c: js::cos(t),
            s: js::sin(t),
            reach: match plan {
                Some(pl) => reach_of(pl, t),
                None => f64::INFINITY,
            },
        })
        .collect();
    let at = |p: P2, r: &Ring| -> P3 {
        let d = js::min(p[0], r.reach);
        [d * r.c, d * r.s, p[1]]
    };
    let mut faces: Solid = Vec::new();
    let n = lp.len();
    for i in 0..n {
        let (a, b) = (lp[i], lp[(i + 1) % n]);
        if a[0] <= NEAR_AXIS && b[0] <= NEAR_AXIS {
            continue;
        }
        if a[0] == b[0] && a[1] == b[1] {
            continue;
        }
        for j in 0..rings.len() {
            let (r0, r1) = (&rings[j], &rings[(j + 1) % rings.len()]);
            if a[0] <= NEAR_AXIS {
                faces.push(flat3(&[at(a, r0), at(b, r1), at(b, r0)]));
            } else if b[0] <= NEAR_AXIS {
                faces.push(flat3(&[at(a, r0), at(a, r1), at(b, r0)]));
            } else {
                faces.push(flat3(&[at(a, r0), at(a, r1), at(b, r1), at(b, r0)]));
            }
        }
    }
    faces
}

/// A profile from a closed outline's half with a through hole of radius `bore` (bored)
fn bored(profile: &[P2], bore: f64) -> Vec<P2> {
    profile.iter().map(|p| [js::max(p[0], bore), p[1]]).collect()
}

/// A circle as a closed outline (circleOutline)
fn circle_outline(center: P2, radius: f64, sides: f64) -> Result<Vec<P2>, String> {
    let count = count_of(sides)?;
    Ok((0..count)
        .map(|i| {
            let t = i as f64 * 2.0 * PI / sides;
            [center[0] + radius * js::cos(t), center[1] + radius * js::sin(t)]
        })
        .collect())
}

/// A polygon's prism of `sides` sides `flats` across, axis up from y0 to y1, its end faces chamfered (polygonBody)
fn polygon_body(sides: f64, flats: f64, y0: f64, y1: f64, chamfer_low: bool, chamfer_high: bool) -> Result<Solid, String> {
    let count = count_of(sides)?;
    let g = flats / js::cos(PI / sides);
    let inner = (0.95 * flats) / 2.0;
    let c = js::min((g / 2.0 - inner) * js::tan(PI / 6.0), (y1 - y0) / 2.0);
    let turn = if sides == 4.0 { PI / 4.0 } else { 0.0 };
    let plan: Vec<P2> = (0..count)
        .map(|i| {
            let t = (i as f64 * 2.0 * PI) / sides + turn;
            [(g / 2.0) * js::cos(t), (g / 2.0) * js::sin(t)]
        })
        .collect();
    let low: Vec<P2> = if chamfer_low { vec![[inner, y0], [g / 2.0, y0 + c]] } else { vec![[g / 2.0, y0]] };
    let high: Vec<P2> = if chamfer_high { vec![[g / 2.0, y1 - c], [inner, y1]] } else { vec![[g / 2.0, y1]] };
    let mut profile: Vec<P2> = vec![[0.0, y0]];
    profile.extend(low);
    profile.extend(high);
    profile.push([0.0, y1]);
    Ok(lathe(&profile, Some(&plan)))
}

/// Each section outline that has area below the drawing's x axis, turned about that axis (turnedSection)
fn turned_section(outlines: &[Vec<P2>]) -> Solid {
    let mut faces: Solid = Vec::new();
    for o in outlines {
        let profile = section_profile(o);
        if area2(&profile).abs() > NEAR_AXIS {
            faces.extend(lathe(&profile, None));
        }
    }
    faces
}

/// An outline with holes, from z0 to z1; each outline is closed and the first is the outside (prism)
fn prism(outlines: &[Vec<P2>], z0: f64, z1: f64) -> Solid {
    let rings: Vec<Vec<P2>> = outlines
        .iter()
        .enumerate()
        .map(|(i, o)| {
            let mut r = o.clone();
            if (area2(o) < 0.0) == (i == 0) {
                r.reverse();
            }
            r
        })
        .collect();
    let mut flat: Vec<P2> = Vec::new();
    let mut holes: Vec<usize> = Vec::new();
    let mut count = 0usize;
    for (i, r) in rings.iter().enumerate() {
        if i > 0 {
            holes.push(count);
        }
        count += r.len();
        flat.extend_from_slice(r);
    }
    let coords: Vec<f64> = flat.iter().flat_map(|p| [p[0], p[1]]).collect();
    let tris = earcut(&coords, &holes, 2);
    let mut faces: Solid = Vec::new();
    let mut i = 0;
    while i + 2 < tris.len() {
        let (a, mut b, mut c) = (flat[tris[i]], flat[tris[i + 1]], flat[tris[i + 2]]);
        if area2(&[a, b, c]) < 0.0 {
            std::mem::swap(&mut b, &mut c);
        }
        faces.push(vec![a[0], a[1], z1, b[0], b[1], z1, c[0], c[1], z1]);
        faces.push(vec![a[0], a[1], z0, c[0], c[1], z0, b[0], b[1], z0]);
        i += 3;
    }
    for r in &rings {
        for k in 0..r.len() {
            let (a, b) = (r[k], r[(k + 1) % r.len()]);
            faces.push(vec![a[0], a[1], z0, b[0], b[1], z0, b[0], b[1], z1, a[0], a[1], z1]);
        }
    }
    faces
}

fn minus3(a: P3, b: P3) -> P3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

fn cross3(a: P3, b: P3) -> P3 {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

fn dot3(a: P3, b: P3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

/// solids3d's unit: divided by Math.hypot, or by 1 when that is 0 or NaN (`|| 1`), not scaled by a reciprocal
fn unit3(a: P3) -> P3 {
    let h = js::hypot3(a[0], a[1], a[2]);
    let n = if h == 0.0 || h.is_nan() { 1.0 } else { h };
    [a[0] / n, a[1] / n, a[2] / n]
}

/// A closed section (anticlockwise, x and y across the path) along a path of 3D points, its ends closed or, with
/// `closed`, joined; its x stays square to `up` where one is given, else its frame is carried along (sweep)
/// The direction of a sweep's section at path point i (sweepTs's pathDirAt): the chord between the neighbours, or where that
/// has no length, the nearest segment with a length before the point, else the first after it.
fn path_dir(path: &[P3], closed: bool, i: usize) -> P3 {
    let n = path.len();
    let chord = if closed {
        minus3(path[(i + 1) % n], path[(i + n - 1) % n])
    } else {
        minus3(path[(i + 1).min(n - 1)], path[i.saturating_sub(1)])
    };
    let len = |v: P3| (v[0] * v[0] + v[1] * v[1] + v[2] * v[2]).sqrt();
    if len(chord) >= 1e-6 {
        return unit3(chord);
    }
    // segment k runs from path[k] to path[k + 1]
    let seg = |k: usize| minus3(path[(k + 1) % n], path[k]);
    let back = if closed { n } else { i };
    for s in 1..=back {
        let v = seg(if closed { (i + n - s) % n } else { i - s });
        if len(v) >= 1e-6 {
            return unit3(v);
        }
    }
    let fwd = if closed { n } else { n - 1 - i };
    for s in 0..fwd {
        let v = seg(if closed { (i + s) % n } else { i + s });
        if len(v) >= 1e-6 {
            return unit3(v);
        }
    }
    unit3(chord)
}

fn sweep(path: &[P3], section: &[P2], closed: bool, up: Option<P3>) -> Result<Solid, String> {
    let n = path.len();
    if n == 0 {
        // the TypeScript reads path[0] of an empty path and throws
        return Err(to_typescript("a sweep along an empty path"));
    }
    let sides = section.len();
    let dir_at = |i: usize| -> P3 { path_dir(path, closed, i) };
    let first = dir_at(0);
    let mut side = unit3(cross3(first, if first[2].abs() < 0.9 { [0.0, 0.0, 1.0] } else { [1.0, 0.0, 0.0] }));
    let mut rings: Vec<Vec<P3>> = Vec::with_capacity(n);
    for i in 0..n {
        let d = dir_at(i);
        match up {
            Some(u) => side = unit3(cross3(d, u)),
            None => {
                let k = dot3(side, d);
                let carried = [side[0] - k * d[0], side[1] - k * d[1], side[2] - k * d[2]];
                // a turn that lines the section up with the new direction leaves nothing to carry: start it square to the direction again
                side = if (carried[0] * carried[0] + carried[1] * carried[1] + carried[2] * carried[2]).sqrt() >= 1e-6 {
                    unit3(carried)
                } else {
                    unit3(cross3(d, if d[2].abs() < 0.9 { [0.0, 0.0, 1.0] } else { [1.0, 0.0, 0.0] }))
                };
            }
        }
        let across = cross3(d, side);
        let p = path[i];
        rings.push(
            section
                .iter()
                .map(|q| {
                    [
                        p[0] + q[0] * side[0] + q[1] * across[0],
                        p[1] + q[0] * side[1] + q[1] * across[1],
                        p[2] + q[0] * side[2] + q[1] * across[2],
                    ]
                })
                .collect(),
        );
    }
    let mut faces: Solid = Vec::new();
    let last = if closed { n } else { n - 1 };
    for i in 0..last {
        let (r0, r1) = (&rings[i], &rings[(i + 1) % n]);
        for j in 0..sides {
            let k = (j + 1) % sides;
            faces.push(flat3(&[r0[j], r0[k], r1[k], r1[j]]));
        }
    }
    if !closed {
        let reversed: Vec<P3> = rings[0].iter().rev().copied().collect();
        faces.push(flat3(&reversed));
        faces.push(flat3(&rings[n - 1]));
    }
    Ok(faces)
}

/// Skins each ring to the next, closing both ends (loft). A point past the end of the next ring is undefined in the
/// TypeScript, which throws when it spreads it: that goes to the TypeScript, as does no ring at all.
fn loft(rings: &[Vec<P3>]) -> Result<Solid, String> {
    if rings.is_empty() {
        return Err(to_typescript("loft with no rings"));
    }
    let mut faces: Solid = Vec::new();
    for i in 0..rings.len() - 1 {
        let (r0, r1) = (&rings[i], &rings[i + 1]);
        for j in 0..r0.len() {
            let k = (j + 1) % r0.len();
            if j >= r1.len() || k >= r1.len() {
                return Err(to_typescript("a loft ring with fewer points than the one before"));
            }
            faces.push(flat3(&[r0[j], r0[k], r1[k], r1[j]]));
        }
    }
    let reversed: Vec<P3> = rings[0].iter().rev().copied().collect();
    faces.push(flat3(&reversed));
    faces.push(flat3(&rings[rings.len() - 1]));
    Ok(faces)
}

/// A closed section (x from the axis, y up it) screwed up the z axis, `lead` a turn for `turns` turns (helical)
fn helical(section: &[P2], lead: f64, turns: f64) -> Result<Solid, String> {
    if !turns.is_finite() {
        return Err(to_typescript("a helix with turns that are not a number"));
    }
    let mut lp: Vec<P2> = section.to_vec();
    if area2(section) < 0.0 {
        lp.reverse();
    }
    let steps = js::max(2.0, (turns * TURN as f64).ceil());
    let at = |p: P2, i: f64| -> P3 {
        let t = (i / steps) * turns * 2.0 * PI;
        [p[0] * js::cos(t), p[0] * js::sin(t), p[1] + (lead * t) / (2.0 * PI)]
    };
    let mut faces: Solid = Vec::new();
    let first: Vec<f64> = lp.iter().flat_map(|&p| at(p, 0.0)).collect();
    let end: Vec<f64> = lp.iter().rev().flat_map(|&p| at(p, steps)).collect();
    faces.push(first);
    faces.push(end);
    let n = lp.len();
    for i in 0..(steps as usize) {
        let fi = i as f64;
        for j in 0..n {
            let (a, b) = (lp[j], lp[(j + 1) % n]);
            let mut f = Vec::with_capacity(12);
            f.extend_from_slice(&at(a, fi));
            f.extend_from_slice(&at(a, fi + 1.0));
            f.extend_from_slice(&at(b, fi + 1.0));
            f.extend_from_slice(&at(b, fi));
            faces.push(f);
        }
    }
    Ok(faces)
}

/// A solid's faces from the flat corners and each face's length; a face whose length is not whole corners goes to the TypeScript
fn faces_of(flat: &[f64], lens: &[f64]) -> Result<Vec<Vec<f64>>, String> {
    let mut out = Vec::with_capacity(lens.len());
    let mut at = 0usize;
    for &l in lens {
        let len = count_of(l)?;
        if len % 3 != 0 || at + len > flat.len() {
            return Err(to_typescript("a face that is not whole corners"));
        }
        out.push(flat[at..at + len].to_vec());
        at += len;
    }
    if at != flat.len() {
        return Err(to_typescript("the faces do not fill the flat list"));
    }
    Ok(out)
}

/// mapSolid: each corner moved by `f`
fn map_corners(faces: &[Vec<f64>], f: impl Fn(P3) -> P3) -> Solid {
    faces
        .iter()
        .map(|face| {
            let mut out: Vec<f64> = Vec::with_capacity(face.len());
            for c in face.chunks_exact(3) {
                let q = f([c[0], c[1], c[2]]);
                out.extend_from_slice(&q);
            }
            out
        })
        .collect()
}

/// placedSolid: turned about z by `angle` with its origin moved to (at_x, at_y)
fn placed_solid(faces: &[Vec<f64>], at_x: f64, at_y: f64, angle: f64) -> Solid {
    let (c, s) = (js::cos(angle), js::sin(angle));
    map_corners(faces, |[x, y, z]| [at_x + c * x - s * y, at_y + s * x + c * y, z])
}

fn to_pts2(flat: &[f64]) -> Result<Vec<P2>, String> {
    if flat.len() % 2 != 0 {
        return Err("the points come in pairs".into());
    }
    Ok(flat.chunks_exact(2).map(|c| [c[0], c[1]]).collect())
}

fn to_pts3(flat: &[f64]) -> Result<Vec<P3>, String> {
    if flat.len() % 3 != 0 {
        return Err("the points come in triples".into());
    }
    Ok(flat.chunks_exact(3).map(|c| [c[0], c[1], c[2]]).collect())
}

/// rings from their counts: the flat points cut into rings of those lengths
fn rings_of<T: Copy>(counts: &[f64], flat: &[T]) -> Result<Vec<Vec<T>>, String> {
    let mut out = Vec::with_capacity(counts.len());
    let mut at = 0usize;
    for &c in counts {
        let len = count_of(c)?;
        if at + len > flat.len() {
            return Err("the rings are longer than their points".into());
        }
        out.push(flat[at..at + len].to_vec());
        at += len;
    }
    if at != flat.len() {
        return Err("the rings do not use all the points".into());
    }
    Ok(out)
}

fn floats(v: &Value) -> Result<Vec<f64>, String> {
    v.nums().ok_or_else(|| "expected a list of numbers".to_string())
}

fn num(v: &Value) -> Result<f64, String> {
    v.as_f64().ok_or_else(|| "expected a number".to_string())
}

fn solid_out(faces: Solid) -> Value {
    Value::Arr(faces.into_iter().map(Value::Nums).collect())
}

fn pts_out(pts: &[P2]) -> Value {
    Value::Nums(pts.iter().flat_map(|p| [p[0], p[1]]).collect())
}

/// The module's operations of this file (see the header). Each one's inputs are read by position.
pub fn call(own: u32, input: Value) -> Result<Value, String> {
    match own {
        1 => {
            // 1001 axisProfile(outline xy, x axis flag)
            let outline = to_pts2(&floats(input.at(0))?)?;
            Ok(pts_out(&axis_profile(&outline, num(input.at(1))? != 0.0)))
        }
        2 => {
            // 1002 sectionProfile(outline xy)
            let outline = to_pts2(&floats(input.at(0))?)?;
            Ok(pts_out(&section_profile(&outline)))
        }
        3 => {
            // 1003 clipOutline(outline xy, side value of each point)
            let outline = to_pts2(&floats(input.at(0))?)?;
            let side = floats(input.at(1))?;
            if side.len() != outline.len() {
                return Err("one side value for each point".into());
            }
            Ok(pts_out(&clip_outline(&outline, &side)))
        }
        4 => {
            // 1004 lathe(profile xy, plan xy, plan flag)
            let profile = to_pts2(&floats(input.at(0))?)?;
            let plan = to_pts2(&floats(input.at(1))?)?;
            let has_plan = num(input.at(2))? != 0.0;
            Ok(solid_out(lathe(&profile, if has_plan { Some(&plan) } else { None })))
        }
        5 => {
            // 1005 bored(profile xy, bore)
            let profile = to_pts2(&floats(input.at(0))?)?;
            Ok(pts_out(&bored(&profile, num(input.at(1))?)))
        }
        6 => {
            // 1006 circleOutline(centre x, centre y, radius, sides)
            let pts = circle_outline([num(input.at(0))?, num(input.at(1))?], num(input.at(2))?, num(input.at(3))?)?;
            Ok(pts_out(&pts))
        }
        7 => {
            // 1007 polygonBody(sides, flats, y0, y1, chamfer low flag, chamfer high flag)
            let faces = polygon_body(
                num(input.at(0))?,
                num(input.at(1))?,
                num(input.at(2))?,
                num(input.at(3))?,
                num(input.at(4))? != 0.0,
                num(input.at(5))? != 0.0,
            )?;
            Ok(solid_out(faces))
        }
        8 => {
            // 1008 turnedSection(counts of each outline, outlines' xy flat)
            let counts = floats(input.at(0))?;
            let rings = rings_of(&counts, &to_pts2(&floats(input.at(1))?)?)?;
            Ok(solid_out(turned_section(&rings)))
        }
        9 => {
            // 1009 prism(z0, z1, counts of each outline, outlines' xy flat)
            let (z0, z1) = (num(input.at(0))?, num(input.at(1))?);
            let counts = floats(input.at(2))?;
            let rings = rings_of(&counts, &to_pts2(&floats(input.at(3))?)?)?;
            Ok(solid_out(prism(&rings, z0, z1)))
        }
        10 => {
            // 1010 sweep(path xyz, section xy, closed flag, up flag, up xyz)
            let path = to_pts3(&floats(input.at(0))?)?;
            let section = to_pts2(&floats(input.at(1))?)?;
            let closed = num(input.at(2))? != 0.0;
            let up = if num(input.at(3))? != 0.0 {
                let u = to_pts3(&floats(input.at(4))?)?;
                if u.len() != 1 {
                    return Err(to_typescript("an up that is not a point"));
                }
                Some(u[0])
            } else {
                None
            };
            Ok(solid_out(sweep(&path, &section, closed, up)?))
        }
        11 => {
            // 1011 loft(counts of each ring, rings' xyz flat)
            let counts = floats(input.at(0))?;
            let rings = rings_of(&counts, &to_pts3(&floats(input.at(1))?)?)?;
            Ok(solid_out(loft(&rings)?))
        }
        12 => {
            // 1012 tube(path xyz, radius, closed flag, sides)
            let path = to_pts3(&floats(input.at(0))?)?;
            let radius = num(input.at(1))?;
            let closed = num(input.at(2))? != 0.0;
            let section = circle_outline([0.0, 0.0], radius, num(input.at(3))?)?;
            Ok(solid_out(sweep(&path, &section, closed, None)?))
        }
        13 => {
            // 1013 helical(section xy, lead, turns)
            let section = to_pts2(&floats(input.at(0))?)?;
            Ok(solid_out(helical(&section, num(input.at(1))?, num(input.at(2))?)?))
        }
        40 => {
            // 1040 placedSolid(faces flat, each face's length, at x, at y, angle)
            let faces = faces_of(&floats(input.at(0))?, &floats(input.at(1))?)?;
            Ok(solid_out(placed_solid(&faces, num(input.at(2))?, num(input.at(3))?, num(input.at(4))?)))
        }
        41 => {
            // 1041 lying(faces flat, each face's length): z along x, x along y, y up
            let faces = faces_of(&floats(input.at(0))?, &floats(input.at(1))?)?;
            Ok(solid_out(map_corners(&faces, |[x, y, z]| [z, x, y])))
        }
        42 => {
            // 1042 onEdge(faces flat, each face's length): y up, z toward -y
            let faces = faces_of(&floats(input.at(0))?, &floats(input.at(1))?)?;
            Ok(solid_out(map_corners(&faces, |[x, y, z]| [x, -z, y])))
        }
        43 => {
            // 1043 onLayer(faces flat, each face's length): lowest point on the layer
            let faces = faces_of(&floats(input.at(0))?, &floats(input.at(1))?)?;
            let mut low = f64::INFINITY;
            for face in &faces {
                for c in face.chunks_exact(3) {
                    low = js::min(low, c[2]);
                }
            }
            Ok(solid_out(map_corners(&faces, |[x, y, z]| [x, y, z - low])))
        }
        _ => Err(format!("no operation {own} in solids3d")),
    }
}
