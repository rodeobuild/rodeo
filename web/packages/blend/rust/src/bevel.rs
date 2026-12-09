//! blendBevel.ts in Rust: the solid a legacy Blender curve makes from its own bevel or extrusion, the flat-curve fill, the
//! profile bevel's samples. Step for step, the same arithmetic in the same order, JavaScript's Math and fround where
//! the TypeScript uses them (rodeo_format::js), so the points and faces are the TypeScript's to the bit.

use rodeo_format::earcut::earcut;
use rodeo_format::js::{self, hypot3};

type V = [f64; 3];

fn add(a: V, b: V) -> V {
    [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}
fn sub(a: V, b: V) -> V {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
fn mul(a: V, s: f64) -> V {
    [a[0] * s, a[1] * s, a[2] * s]
}
fn dot(a: V, b: V) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
fn cross(a: V, b: V) -> V {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}
fn len(a: V) -> f64 {
    hypot3(a[0], a[1], a[2])
}
const EPS: f64 = 1e-12;

/// A unit vector, or None when the vector has no length.
fn unit(a: V) -> Option<V> {
    let l = len(a);
    if l < EPS {
        None
    } else {
        Some(mul(a, 1.0 / l))
    }
}

/// The vector turned by the least rotation that takes a onto b (both unit).
fn turn_to(v: V, a: V, b: V) -> V {
    let k = cross(a, b);
    let s = len(k);
    let c = dot(a, b);
    if s < EPS {
        return v;
    }
    let ax = mul(k, 1.0 / s);
    let th = js::atan2(s, c);
    add(add(mul(v, js::cos(th)), mul(cross(ax, v), js::sin(th))), mul(ax, dot(ax, v) * (1.0 - js::cos(th))))
}

/// Blender's bevel fill (curve_bevel.cc's CurveBevelFillType).
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum BevelFill {
    Full,
    Back,
    Front,
    Half,
}

/// A round bevel's quarter at unit size: resolution + 1 points (curve_bevel.cc's bevel_quarter_fill).
fn round_quarter(resolution: i64) -> Vec<(f64, f64)> {
    let dangle = (std::f64::consts::PI / 2.0) / ((resolution + 1) as f64);
    let mut quarter = Vec::new();
    let mut i = 0;
    while i <= resolution {
        let a = i as f64 * dangle;
        quarter.push((js::cos(a), js::sin(a)));
        i += 1;
    }
    quarter
}

/// A profile: its points (horizontal, vertical) and whether it is a loop.
#[derive(Clone, Debug, PartialEq)]
pub struct Profile {
    pub pts: Vec<(f64, f64)>,
    pub closed: bool,
}

/// The solid's spec (blendBevel.ts's SolidSpec).
#[derive(Clone, Debug)]
pub struct SolidSpec<'a> {
    pub closed: bool,
    pub is3d: bool,
    pub radius: f64,
    pub resolution: i64,
    pub caps: bool,
    pub extrude: f64,
    pub fill: Option<BevelFill>,
    pub tangents: Option<&'a [f64]>,
    pub profile: Option<&'a [(f64, f64)]>,
    pub section: Option<&'a Profile>,
}

/// The faces of one spline's solid, and the bevel's first and last ring of points.
#[derive(Clone, Debug, PartialEq)]
pub struct SolidSweep {
    pub faces: Vec<Vec<f64>>,
    pub first: Vec<f64>,
    pub last: Vec<f64>,
}

/// The bevel's profile as curve_bevel.cc builds it, as (horizontal, vertical) pairs (blendBevel.ts's bevelProfile).
pub fn bevel_profile(radius: f64, extrude: f64, resolution: i64, fill: BevelFill, profile: Option<&[(f64, f64)]>) -> Profile {
    if radius <= 0.0 {
        return Profile { pts: vec![(0.0, -extrude), (0.0, extrude)], closed: false };
    }
    // a profile bevel never takes the round's full circle
    if profile.is_none() && extrude <= 0.0 && fill == BevelFill::Full {
        let nr = 4 + 2 * resolution;
        let d = (2.0 * std::f64::consts::PI) / (nr as f64);
        let mut angle = -((nr - 1) as f64) * d;
        let mut pts = Vec::new();
        for _ in 0..nr.max(0) {
            pts.push((js::cos(angle) * radius, js::sin(angle) * radius));
            angle += d;
        }
        return Profile { pts, closed: true };
    }
    // the quarter: the round's arc at resolution + 1 steps, or a profile's sampled points (unit size, scaled here)
    let quarter: Vec<(f64, f64)> = match profile {
        Some(p) => p.iter().map(|&(x, y)| (x * radius, y * radius)).collect(),
        None => round_quarter(resolution).iter().map(|&(x, y)| (x * radius, y * radius)).collect(),
    };
    let mut pts: Vec<(f64, f64)> = Vec::new();
    let back = matches!(fill, BevelFill::Back | BevelFill::Half | BevelFill::Full);
    let front = matches!(fill, BevelFill::Front | BevelFill::Half | BevelFill::Full);
    // the back section, from the bottom point up to the back's last quarter point
    if back {
        pts.push((0.0, -extrude - radius));
        let mut i = resolution;
        while i >= 0 {
            let q = quarter[i as usize];
            pts.push((q.0, -q.1 - extrude));
            i -= 1;
        }
    }
    // a lone back or front quarter is closed off by the extrusion's straight side
    if extrude > 0.0 && (fill == BevelFill::Front || fill == BevelFill::Back) {
        pts.push((radius, if fill == BevelFill::Front { -extrude } else { extrude }));
    }
    // the front section, from the front's first quarter point up to the top point
    if front {
        let start = if extrude == 0.0 && fill != BevelFill::Front { 1 } else { 0 };
        let mut i = start;
        while i <= resolution {
            let q = quarter[i as usize];
            pts.push((q.0, q.1 + extrude));
            i += 1;
        }
        pts.push((0.0, extrude + radius));
    }
    // the other half of a full loop, back round to the bottom point
    if fill == BevelFill::Full {
        let mut i = resolution;
        while i > 0 {
            let q = quarter[i as usize];
            pts.push((-q.0, q.1 + extrude));
            i -= 1;
        }
        if extrude > 0.0 {
            pts.push((-radius, extrude));
        }
        let mut i = 0;
        while i <= resolution {
            let q = quarter[i as usize];
            pts.push((-q.0, -q.1 - extrude));
            i += 1;
        }
    }
    Profile { pts, closed: fill == BevelFill::Full }
}

/// The faces of a spline's solid (blendBevel.ts's solidSweep). pts is the spline's points, x, y, z each. None where
/// Blender's frame is undefined or the spec is one this does not make.
pub fn solid_sweep(pts: &[f64], spec: &SolidSpec) -> Option<SolidSweep> {
    let m = pts.len() / 3;
    if m < 2 {
        return None;
    }
    let fill = spec.fill.unwrap_or(BevelFill::Full);
    let own;
    let prof: &Profile = match spec.section {
        Some(s) => s,
        None => {
            own = bevel_profile(spec.radius, spec.extrude, spec.resolution, fill, spec.profile);
            &own
        }
    };
    let n = prof.pts.len();
    let p_at = |i: usize| -> V { [pts[3 * i], pts[3 * i + 1], pts[3 * i + 2]] };
    let segs = if spec.closed { m } else { m - 1 };
    let flat = |v: V| -> V {
        if spec.is3d {
            v
        } else {
            [v[0], v[1], 0.0]
        }
    };
    // each segment's unit direction
    let mut dirs: Vec<V> = Vec::with_capacity(segs);
    for i in 0..segs {
        let d = unit(flat(sub(p_at((i + 1) % m), p_at(i))))?;
        dirs.push(d);
    }
    // each point's tangent
    let mut t_list: Vec<V> = Vec::with_capacity(m);
    let mut stretch: Vec<f64> = Vec::with_capacity(m);
    for i in 0..m {
        let a: Option<V> = if spec.closed {
            Some(dirs[(i + segs - 1) % segs])
        } else if i > 0 {
            Some(dirs[i - 1])
        } else {
            None
        };
        let b: Option<V> = if spec.closed {
            Some(dirs[i % segs])
        } else if i < segs {
            Some(dirs[i])
        } else {
            None
        };
        // a given tangent: undefined past the array's end reads as NaN, as the TypeScript's arithmetic does
        let given = match spec.tangents {
            Some(t) if !(i * 3 < t.len() && t[3 * i].is_nan()) => {
                let g = |k: usize| -> f64 { t.get(k).copied().unwrap_or(f64::NAN) };
                unit(flat([g(3 * i), g(3 * i + 1), g(3 * i + 2)]))
            }
            _ => None,
        };
        if let Some(g) = given {
            t_list.push(g);
            stretch.push(1.0);
        } else if let (Some(a), Some(b)) = (a, b) {
            let t = unit(add(a, b))?;
            t_list.push(t);
            // a 2D curve's miter: the side of its profile stretches by 1 / cos(half the turn between its segments)
            let half = js::acos(js::max(-1.0, js::min(1.0, dot(a, b)))) / 2.0;
            let c = js::cos(half);
            if c < 1e-9 {
                return None;
            }
            stretch.push(if spec.is3d { 1.0 } else { 1.0 / c });
        } else {
            // a point with a segment on one side only (an open end); never both missing
            t_list.push(a.or(b)?);
            stretch.push(1.0);
        }
    }
    // the first frame's up vector
    let z: V = [0.0, 0.0, 1.0];
    let u0 = if spec.is3d { unit(sub(z, mul(t_list[0], dot(z, t_list[0]))))? } else { z };
    // each point's up vector, propagated with the least twist
    let mut us: Vec<V> = Vec::with_capacity(m);
    us.push(u0);
    let mut u = u0;
    for i in 1..m {
        let prev = t_list[i - 1];
        let tu = turn_to(u, prev, t_list[i]);
        let next = unit(sub(tu, mul(t_list[i], dot(turn_to(u, prev, t_list[i]), t_list[i]))))?;
        u = next;
        us.push(u);
    }
    // a profile point (h, v) sits at the spline point + v up + h across
    let mut rings: Vec<Vec<V>> = Vec::with_capacity(m);
    for i in 0..m {
        let ui = us[i];
        let across = cross(t_list[i], ui);
        let p = p_at(i);
        let ring: Vec<V> = prof.pts.iter().map(|&(h, v)| add(add(p, mul(ui, v)), mul(across, -h * stretch[i]))).collect();
        rings.push(ring);
    }
    let mut faces: Vec<Vec<f64>> = Vec::new();
    let push_face = |faces: &mut Vec<Vec<f64>>, corners: &[V]| {
        let mut f = Vec::with_capacity(corners.len() * 3);
        for c in corners {
            f.push(c[0]);
            f.push(c[1]);
            f.push(c[2]);
        }
        faces.push(f);
    };
    // the sides: a quad between each pair of rings
    let quads: i64 = if prof.closed { n as i64 } else { n as i64 - 1 };
    for i in 0..segs {
        let a = &rings[i];
        let b = &rings[(i + 1) % m];
        let mut k: i64 = 0;
        while k < quads {
            let ku = k as usize;
            push_face(&mut faces, &[a[ku], a[(ku + 1) % n], b[(ku + 1) % n], b[ku]]);
            k += 1;
        }
    }
    // the caps of an open bevel: its profile at each end, fanned from its first point
    if spec.caps && !spec.closed {
        for ring in [&rings[0], &rings[m - 1]] {
            let mut k = 1;
            while k + 1 < n {
                push_face(&mut faces, &[ring[0], ring[k], ring[k + 1]]);
                k += 1;
            }
        }
    }
    let mut first: Vec<f64> = Vec::with_capacity(m * 3);
    let mut last: Vec<f64> = Vec::with_capacity(m * 3);
    for ring in &rings {
        first.extend_from_slice(&ring[0]);
        last.extend_from_slice(&ring[n - 1]);
    }
    Some(SolidSweep { faces, first, last })
}

/// The area of a flat ring of x, y pairs (shoelace), always positive.
fn ring_area(xy: &[f64]) -> f64 {
    let mut a = 0.0;
    let mut i = 0;
    while i < xy.len() {
        let j = (i + 2) % xy.len();
        a += xy[i] * xy[j + 1] - xy[j] * xy[i + 1];
        i += 2;
    }
    a.abs() / 2.0
}

/// Whether the point (x, y) lies inside the flat ring of x, y pairs (even-odd ray casting).
fn ring_holds(x: f64, y: f64, xy: &[f64]) -> bool {
    let mut inside = false;
    let len = xy.len();
    let mut i = 0;
    let mut j = len.wrapping_sub(2);
    while i < len {
        let (xi, yi, xj, yj) = (xy[i], xy[i + 1], xy[j], xy[j + 1]);
        if (yi > y) != (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi {
            inside = !inside;
        }
        j = i;
        i += 2;
    }
    inside
}

/// Whether Blender reverses each closed flat spline's bevel list (blendBevel.ts's bevelReversed). rings are the closed
/// splines' points (flat x, y, z); the result is one flag per ring.
pub fn bevel_reversed(rings: &[Vec<f64>]) -> Vec<bool> {
    rings
        .iter()
        .enumerate()
        .map(|(i, r)| {
            let n = r.len() / 3;
            if n < 3 {
                return false;
            }
            let mut left = 0;
            for k in 1..n {
                if r[3 * left] > r[3 * k] {
                    left = k;
                }
            }
            let prev = (left + n - 1) % n;
            let next = (left + 1) % n;
            let (x1, y1) = (r[3 * left], r[3 * left + 1]);
            let (x0, y0) = (r[3 * prev], r[3 * prev + 1]);
            let (x2, y2) = (r[3 * next], r[3 * next + 1]);
            let inp = (x1 - x0) * (y0 - y2) + (y0 - y1) * (x0 - x2);
            let dir = if inp > 0.0 { 1 } else { 0 };
            let mut depth = 0usize;
            for (j, other) in rings.iter().enumerate() {
                if j == i || other.len() < 9 {
                    continue;
                }
                let mut xy: Vec<f64> = Vec::with_capacity(other.len() / 3 * 2);
                let mut k = 0;
                while k < other.len() {
                    xy.push(other[k]);
                    xy.push(other.get(k + 1).copied().unwrap_or(f64::NAN));
                    k += 3;
                }
                if ring_holds(r[0], r[1], &xy) {
                    depth += 1;
                }
            }
            depth % 2 == dir
        })
        .collect()
}

/// The faces of a flat curve's fill (blendBevel.ts's fillFaces). None where a ring has no area.
pub fn fill_faces(rings: &[Vec<f64>]) -> Option<Vec<Vec<f64>>> {
    let mut xy: Vec<Vec<f64>> = Vec::with_capacity(rings.len());
    let mut zs: Vec<Vec<f64>> = Vec::with_capacity(rings.len());
    for r in rings {
        let mut q: Vec<f64> = Vec::new();
        let mut qz: Vec<f64> = Vec::new();
        let mut i = 0;
        while i < r.len() {
            let x = r[i];
            let y = r.get(i + 1).copied().unwrap_or(f64::NAN);
            let n = q.len();
            if !(n >= 2 && (q[n - 2] - x).abs() < 1e-12 && (q[n - 1] - y).abs() < 1e-12) {
                q.push(x);
                q.push(y);
                qz.push(r.get(i + 2).copied().unwrap_or(f64::NAN));
            }
            i += 3;
        }
        while q.len() >= 4 && (q[q.len() - 2] - q[0]).abs() < 1e-12 && (q[q.len() - 1] - q[1]).abs() < 1e-12 {
            q.truncate(q.len() - 2);
            let l = qz.len();
            qz.truncate(l - 1);
        }
        xy.push(q);
        zs.push(qz);
    }
    let area: Vec<f64> = xy.iter().map(|r| ring_area(r)).collect();
    if area.iter().any(|a| !(*a > 1e-12)) {
        return None;
    }
    let mut depth: Vec<usize> = Vec::with_capacity(xy.len());
    let mut container: Vec<i64> = Vec::with_capacity(xy.len());
    for i in 0..xy.len() {
        let mut d = 0usize;
        let mut best: i64 = -1;
        for j in 0..xy.len() {
            if j != i && ring_holds(xy[i][0], xy[i][1], &xy[j]) {
                d += 1;
                if best < 0 || area[j] < area[best as usize] {
                    best = j as i64;
                }
            }
        }
        depth.push(d);
        container.push(best);
    }
    let mut faces: Vec<Vec<f64>> = Vec::new();
    for o in 0..xy.len() {
        if depth[o] % 2 != 0 {
            continue;
        }
        let mut data: Vec<f64> = xy[o].clone();
        let mut z: Vec<f64> = zs[o].clone();
        let mut holes: Vec<usize> = Vec::new();
        for h in 0..xy.len() {
            if depth[h] % 2 == 1 && container[h] == o as i64 {
                holes.push(data.len() / 2);
                data.extend_from_slice(&xy[h]);
                z.extend_from_slice(&zs[h]);
            }
        }
        let idx = earcut(&data, &holes, 2);
        let mut t = 0;
        while t < idx.len() {
            let mut f: Vec<f64> = Vec::with_capacity(9);
            for k in 0..3 {
                let v = idx[t + k];
                f.push(data[2 * v]);
                f.push(data[2 * v + 1]);
                f.push(z[v]);
            }
            faces.push(f);
            t += 3;
        }
    }
    Some(faces)
}

// ---- the profile bevel (curveprofile.cc) --------------------------------------------------------------------------

/// The handle types a profile point takes (DNA_curve_types.h's eBezTriple_Handle): free, auto, vector, align
const HD_FREE: f64 = 0.0;
const HD_AUTO: f64 = 1.0;
const HD_VECT: f64 = 2.0;

/// Curve profile flags (DNA_curveprofile_types.h)
pub const PROF_SAMPLE_STRAIGHT_EDGES: i64 = 1 << 2;
pub const PROF_SAMPLE_EVEN_LENGTHS: i64 = 1 << 3;

/// Blender caps a profile's table at this many points (curveprofile.cc's PROF_TABLE_MAX)
const PROF_TABLE_MAX: i64 = 512;

/// One control point of a profile as the file keeps it.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ProfilePoint {
    pub x: f64,
    pub y: f64,
    pub h1: f64,
    pub h2: f64,
    pub h1_loc: [f64; 2],
    pub h2_loc: [f64; 2],
}

/// A profile as the bevel reads it.
#[derive(Clone, Debug)]
pub struct ProfileSpec {
    pub points: Vec<ProfilePoint>,
    pub straight_edges: bool,
    pub even_lengths: bool,
    pub segments: i64,
}

/// Blender's BSD qsort (blendBevel.ts's bsdQsort) on a whole slice (its base is always 0 here).
pub fn bsd_qsort<T>(a: &mut [T], cmp: &mut dyn FnMut(&T, &T) -> f64) {
    let n = a.len() as isize;
    if n < 7 {
        let mut pm: isize = 1;
        while pm < n {
            let mut pl = pm;
            while pl > 0 && cmp(&a[(pl - 1) as usize], &a[pl as usize]) > 0.0 {
                a.swap(pl as usize, (pl - 1) as usize);
                pl -= 1;
            }
            pm += 1;
        }
        return;
    }
    let mut pm: isize = n >> 1;
    if n > 7 {
        let mut pl: isize = 0;
        let mut pn: isize = n - 1;
        if n > 40 {
            let d = n >> 3;
            pl = med3(a, cmp, pl, pl + d, pl + 2 * d);
            pm = med3(a, cmp, pm - d, pm, pm + d);
            pn = med3(a, cmp, pn - 2 * d, pn - d, pn);
        }
        pm = med3(a, cmp, pl, pm, pn);
    }
    a.swap(0, pm as usize);
    let mut pa: isize = 1;
    let mut pb: isize = 1;
    let mut pc: isize = n - 1;
    let mut pd: isize = n - 1;
    loop {
        let mut r: f64;
        while pb <= pc {
            r = cmp(&a[pb as usize], &a[0]);
            if !(r <= 0.0) {
                break;
            }
            if r == 0.0 {
                a.swap(pa as usize, pb as usize);
                pa += 1;
            }
            pb += 1;
        }
        while pb <= pc {
            r = cmp(&a[pc as usize], &a[0]);
            if !(r >= 0.0) {
                break;
            }
            if r == 0.0 {
                a.swap(pc as usize, pd as usize);
                pd -= 1;
            }
            pc -= 1;
        }
        if pb > pc {
            break;
        }
        a.swap(pb as usize, pc as usize);
        pb += 1;
        pc -= 1;
    }
    let pn = n;
    let mut d1 = (pa).min(pb - pa);
    vecswap(a, 0, pb - d1, d1);
    d1 = (pd - pc).min(pn - pd - 1);
    vecswap(a, pb, pn - d1, d1);
    d1 = pb - pa;
    if d1 > 1 {
        bsd_qsort(&mut a[..d1 as usize], cmp);
    }
    d1 = pd - pc;
    if d1 > 1 {
        bsd_qsort(&mut a[(n - d1) as usize..], cmp);
    }
}

fn vecswap<T>(a: &mut [T], i: isize, j: isize, count: isize) {
    for k in 0..count {
        a.swap((i + k) as usize, (j + k) as usize);
    }
}

fn med3<T>(a: &[T], cmp: &mut dyn FnMut(&T, &T) -> f64, x: isize, y: isize, z: isize) -> isize {
    if cmp(&a[x as usize], &a[y as usize]) < 0.0 {
        return if cmp(&a[y as usize], &a[z as usize]) < 0.0 {
            y
        } else if cmp(&a[x as usize], &a[z as usize]) < 0.0 {
            z
        } else {
            x
        };
    }
    if cmp(&a[y as usize], &a[z as usize]) > 0.0 {
        y
    } else if cmp(&a[x as usize], &a[z as usize]) < 0.0 {
        x
    } else {
        z
    }
}

/// A Blender handle-type calculation for one profile point (curveprofile.cc's point_calculate_handle).
fn calc_point_handle(p: &mut ProfilePoint, prev: Option<ProfilePoint>, next: Option<ProfilePoint>) {
    if p.h1 == HD_FREE && p.h2 == HD_FREE {
        return;
    }
    let f = |x: f64| x as f32 as f64;
    // the neighbours' places, a mirrored one standing in for a missing neighbour (both are never missing)
    let prev_loc = match prev {
        Some(pr) => (pr.x, pr.y),
        None => {
            let n2 = next.expect("a profile point has a neighbour");
            (f(f(2.0 * p.x) - n2.x), f(f(2.0 * p.y) - n2.y))
        }
    };
    let next_loc = match next {
        Some(nx) => (nx.x, nx.y),
        None => {
            let p2 = prev.expect("a profile point has a neighbour");
            (f(f(2.0 * p.x) - p2.x), f(f(2.0 * p.y) - p2.y))
        }
    };
    let da = (f(p.x - prev_loc.0), f(p.y - prev_loc.1));
    let db = (f(next_loc.0 - p.x), f(next_loc.1 - p.y));
    let mut len_a = f(f64::sqrt(f(f(da.0 * da.0) + f(da.1 * da.1))));
    let mut len_b = f(f64::sqrt(f(f(db.0 * db.0) + f(db.1 * db.1))));
    if len_a == 0.0 {
        len_a = 1.0;
    }
    if len_b == 0.0 {
        len_b = 1.0;
    }
    if p.h1 == HD_AUTO || p.h2 == HD_AUTO {
        let tx = f(f(db.0 / len_b) + f(da.0 / len_a));
        let ty = f(f(db.1 / len_b) + f(da.1 / len_a));
        let len = f(f(f64::sqrt(f(f(tx * tx) + f(ty * ty)))) * f(2.5614));
        if len != 0.0 {
            if p.h1 == HD_AUTO {
                let la = f(len_a / len);
                p.h1_loc = [f(p.x + f(tx * f(-la))), f(p.y + f(ty * f(-la)))];
            }
            if p.h2 == HD_AUTO {
                let lb = f(len_b / len);
                p.h2_loc = [f(p.x + f(tx * lb)), f(p.y + f(ty * lb))];
            }
        }
    }
    let third = f(-1.0 / 3.0);
    if p.h1 == HD_VECT {
        p.h1_loc = [f(p.x + f(da.0 * third)), f(p.y + f(da.1 * third))];
    }
    if p.h2 == HD_VECT {
        p.h2_loc = [f(p.x + f(db.0 * f(-third))), f(p.y + f(db.1 * f(-third)))];
    }
}

/// Every point's handles, from its neighbours (curveprofile.cc's calculate_path_handles).
fn calc_path_handles(path: &mut [ProfilePoint]) {
    let n = path.len();
    let p1 = path[1];
    calc_point_handle(&mut path[0], None, Some(p1));
    for i in 1..n - 1 {
        let (pr, nx) = (path[i - 1], path[i + 1]);
        calc_point_handle(&mut path[i], Some(pr), Some(nx));
    }
    let pn2 = path[n - 2];
    calc_point_handle(&mut path[n - 1], Some(pn2), None);
}

/// Whether an edge is curved (curveprofile.cc's is_curved_edge).
fn is_curved_edge(path: &[ProfilePoint], i: usize) -> bool {
    path[i].h2 != HD_VECT || path[i + 1].h1 != HD_VECT
}

/// The angle between an edge's two inner handle directions (curveprofile.cc's bezt_edge_handle_angle).
fn edge_curvature(path: &[ProfilePoint], i: usize) -> f64 {
    let f = |x: f64| x as f32 as f64;
    let a = [f(path[i].h2_loc[0] - path[i].x), f(path[i].h2_loc[1] - path[i].y)];
    let b = [f(path[i + 1].x - path[i + 1].h1_loc[0]), f(path[i + 1].y - path[i + 1].h1_loc[1])];
    let la = f(f64::sqrt(f(a[0] * a[0] + a[1] * a[1])));
    let lb = f(f64::sqrt(f(b[0] * b[0] + b[1] * b[1])));
    let na = if la > 0.0 { [f(a[0] / la), f(a[1] / la)] } else { [0.0, 0.0] };
    let nb = if lb > 0.0 { [f(b[0] / lb), f(b[1] / lb)] } else { [0.0, 0.0] };
    let dot = f(na[0] * nb[0] + na[1] * nb[1]);
    let len = |x: f64, y: f64| f(f64::sqrt(f(x * x + y * y)));
    let asin = |v: f64| js::asin(js::max(-1.0, js::min(1.0, v)));
    if dot >= 0.0 {
        return f(2.0 * asin(f(len(f(na[0] - nb[0]), f(na[1] - nb[1])) / 2.0)));
    }
    f(std::f64::consts::PI - 2.0 * asin(f(len(f(na[0] + nb[0]), f(na[1] + nb[1])) / 2.0)))
}

#[derive(Clone, Copy, Debug)]
pub struct P2 {
    pub x: f64,
    pub y: f64,
}

/// The samples of a profile's path (curveprofile.cc's create_samples).
fn create_samples(path: &mut [ProfilePoint], n: usize, straight: bool) -> Vec<P2> {
    calc_path_handles(path);
    let totedges = path.len() - 1;
    let mut sorted: Vec<(usize, f64)> = (0..totedges).map(|i| (i, edge_curvature(path, i))).collect();
    bsd_qsort(&mut sorted, &mut |x: &(usize, f64), y: &(usize, f64)| if x.1 > y.1 { 0.0 } else { 1.0 });
    let mut share: Vec<usize> = vec![0; totedges];
    let mut left: usize;
    if n >= totedges {
        if straight {
            let common = n / totedges;
            left = n % totedges;
            if common > 0 {
                for s in share.iter_mut() {
                    *s = common;
                }
            }
        } else {
            let mut curved = (0..totedges).filter(|&i| is_curved_edge(path, i)).count();
            // with no curved edge at all, every edge counts as curved
            if curved == 0 {
                curved = totedges;
            }
            left = n - (totedges - curved);
            let common = left / curved;
            if common > 0 {
                for i in 0..totedges {
                    if is_curved_edge(path, i) || curved == totedges {
                        share[i] += common;
                    } else {
                        share[i] = 1;
                    }
                }
            }
            left -= common * curved;
        }
    } else {
        left = n;
    }
    for item in sorted.iter().take(left) {
        share[item.0] += 1;
    }
    let mut out: Vec<P2> = vec![P2 { x: 0.0, y: 0.0 }; n];
    let mut at = 0usize;
    for i in 0..totedges {
        let k = share[i];
        if k > 0 {
            let a = path[i];
            let b = path[i + 1];
            for j in 0..k {
                let t = j as f64 / k as f64;
                let u = 1.0 - t;
                let bez = |p0: f64, c1: f64, c2: f64, p3: f64| u * u * u * p0 + 3.0 * u * u * t * c1 + 3.0 * u * t * t * c2 + t * t * t * p3;
                // an entry past n is the next edge's first sample, which that edge overwrites, so it is dropped
                if at + j < n {
                    out[at + j] = P2 { x: bez(a.x, a.h2_loc[0], b.h1_loc[0], b.x), y: bez(a.y, a.h2_loc[1], b.h1_loc[1], b.y) };
                }
            }
        }
        at += k;
    }
    out
}

/// The samples spaced evenly along the table's length (curveprofile.cc's create_samples_even_spacing).
fn create_samples_even(table: &[P2], n: usize) -> Vec<P2> {
    let size = table.len();
    let dist = |i: usize| -> f64 { js::hypot2(table[i + 1].x - table[i].x, table[i + 1].y - table[i].y) };
    let mut total = 0.0;
    for i in 0..size - 1 {
        total += dist(i);
    }
    let seg_len = total / n as f64;
    let mut out: Vec<P2> = vec![P2 { x: table[0].x, y: table[0].y }];
    let mut to_next = dist(0);
    let mut to_prev = 0.0;
    let mut it = 0usize;
    let mut left = seg_len;
    for _ in 1..n {
        while to_next < left && it + 2 < size {
            left -= to_next;
            it += 1;
            to_next = dist(it);
            to_prev = 0.0;
        }
        let f = if to_prev + to_next > 0.0 { (to_prev + left) / (to_prev + to_next) } else { 0.0 };
        let a = table[it];
        let b = table[it + 1];
        out.push(P2 { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f });
        to_next -= left;
        to_prev += left;
        left = seg_len;
    }
    out
}

/// The sampled points of a curve profile (blendBevel.ts's curveProfileSegments). None where the profile has fewer than
/// two points.
pub fn curve_profile_segments(spec: &ProfileSpec) -> Option<Vec<P2>> {
    if spec.points.len() < 2 || spec.segments < 1 {
        return None;
    }
    let mut path: Vec<ProfilePoint> = spec.points.clone();
    let size = ((path.len() as i64 - 1) * 16 + 1).max(1).min(PROF_TABLE_MAX) as usize;
    let mut table = create_samples(&mut path, size - 1, false);
    table.push(P2 { x: 0.0, y: 1.0 });
    if spec.even_lengths {
        return Some(create_samples_even(&table, spec.segments as usize));
    }
    Some(create_samples(&mut path, spec.segments as usize, spec.straight_edges))
}
