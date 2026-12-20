//! sitePathShapes.ts's sums behind the Pathway and Boundary paths, step for step (the same float operations in the same
//! order as the TypeScript, so the same values to the bit): op 401 pathwaySections (a section at each corner of a centre
//! line), 402 boundarySections (the sections across a boundary ring), 403 stationed (the sections at the corners, these
//! stations and evenly between), 404 sectionAt, 405 pathOutline, 406 profileHeight, 407 riseAcross, 408 pathGrid (the
//! points a path gives a site model), 409 gridFaces (the grid's quads, raised), 410 realigned, 411 profileBreaks, 412
//! stationOf, 413 lineLength, 414 sectionSpacing. A section crosses as seven numbers (at, centre x and y, left x and y,
//! right x and y); a profile as at and z pairs; a transverse profile as one list: its station, then off and rise pairs.
//! fittedProfile stays in TypeScript (it asks a height callback at each station). Where the TypeScript would throw or
//! never end (an empty ring, a station spacing that does not divide), the input is handed back to the TypeScript.

use crate::points2;
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;
use rodeo_geom::geom::P;

/// The most a mitred corner stretches the width (MITRE_LIMIT).
const MITRE_LIMIT: f64 = 3.0;

#[derive(Clone, Copy)]
pub struct Sec {
    pub at: f64,
    pub c: P,
    pub left: P,
    pub right: P,
}

#[derive(Clone)]
pub struct Cross {
    pub at: f64,
    pub points: Vec<[f64; 2]>,
}

/// Math.hypot of the difference, as the TypeScript's dist(a, b).
fn dist(a: P, b: P) -> f64 {
    js::hypot(&[b.x - a.x, b.y - a.y])
}

/// `x || 1`: a zero or NaN becomes 1.
fn or1(x: f64) -> f64 {
    if x == 0.0 || x.is_nan() {
        1.0
    } else {
        x
    }
}

/// mix(a, b, t) in sitePathShapes.ts.
fn mix(a: P, b: P, t: f64) -> P {
    P { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
}

pub(crate) fn hand_off<T>(what: &str) -> Result<T, String> {
    Err(to_typescript(what))
}

fn pts(v: &Value) -> Result<Vec<P>, String> {
    Ok(points2(v)?.into_iter().map(|q| P { x: q[0], y: q[1] }).collect())
}

fn num(v: &Value) -> Result<f64, String> {
    match v.as_f64() {
        Some(x) if x.is_finite() => Ok(x),
        _ => hand_off("a number is not finite"),
    }
}

pub(crate) fn nums_of(v: &Value) -> Result<Vec<f64>, String> {
    v.nums().ok_or_else(|| to_typescript("expected a list of numbers"))
}

fn finite_all(xs: &[f64]) -> Result<(), String> {
    if xs.iter().all(|x| x.is_finite()) {
        Ok(())
    } else {
        hand_off("a number is not finite")
    }
}

pub(crate) fn sections_in(v: &Value) -> Result<Vec<Sec>, String> {
    let n = nums_of(v)?;
    if n.len() % 7 != 0 {
        return hand_off("the sections come in sevens");
    }
    finite_all(&n)?;
    Ok(n.chunks_exact(7)
        .map(|c| Sec { at: c[0], c: P { x: c[1], y: c[2] }, left: P { x: c[3], y: c[4] }, right: P { x: c[5], y: c[6] } })
        .collect())
}

pub(crate) fn pairs_in(v: &Value) -> Result<Vec<[f64; 2]>, String> {
    let n = nums_of(v)?;
    if n.len() % 2 != 0 {
        return hand_off("the pairs come in twos");
    }
    finite_all(&n)?;
    Ok(n.chunks_exact(2).map(|c| [c[0], c[1]]).collect())
}

fn crosses_in(v: &Value) -> Result<Vec<Cross>, String> {
    let list = match v {
        Value::Arr(l) => l,
        _ => return hand_off("the transverse profiles are a list"),
    };
    let mut out = Vec::with_capacity(list.len());
    for c in list {
        let n = nums_of(c)?;
        if n.len() % 2 != 1 {
            return hand_off("a transverse profile is its station and off and rise pairs");
        }
        finite_all(&n)?;
        out.push(Cross { at: n[0], points: n[1..].chunks_exact(2).map(|q| [q[0], q[1]]).collect() });
    }
    Ok(out)
}

fn sections_value(s: &[Sec]) -> Value {
    let mut f = Vec::with_capacity(s.len() * 7);
    for x in s {
        f.extend_from_slice(&[x.at, x.c.x, x.c.y, x.left.x, x.left.y, x.right.x, x.right.y]);
    }
    Value::F64s(f)
}

fn pairs_value(p: &[[f64; 2]]) -> Value {
    Value::F64s(p.iter().flat_map(|q| [q[0], q[1]]).collect())
}

fn points_value(p: &[P]) -> Value {
    Value::F64s(p.iter().flat_map(|q| [q.x, q.y]).collect())
}

/// Sorted ascending with equal values once (a JavaScript Set, sorted); the first of equal values is kept.
fn sorted_unique(v: &mut Vec<f64>) {
    v.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    v.dedup_by(|a, b| a == b);
}

/// The length of a line through its points, summed in the order the TypeScript sums it.
pub fn length(line: &[P]) -> f64 {
    let mut sum = 0.0;
    for i in 0..line.len().saturating_sub(1) {
        sum += dist(line[i], line[i + 1]);
    }
    sum
}

/// The place this far along a line; past its ends, its ends.
fn point_along(line: &[P], at: f64) -> Result<P, String> {
    let mut run = 0.0;
    for i in 0..line.len().saturating_sub(1) {
        let len = dist(line[i], line[i + 1]);
        if at <= run + len {
            let t = if len > 0.0 { js::max(0.0, at - run) / len } else { 0.0 };
            return Ok(mix(line[i], line[i + 1], t));
        }
        run += len;
    }
    match line.last() {
        Some(p) => Ok(*p),
        None => hand_off("an empty line"),
    }
}

/// pathwaySections: a section at each corner of a centre line, its sides `width` apart and mitred at the corners.
pub fn pathway_sections(line: &[P], width: f64) -> Vec<Sec> {
    let n = line.len();
    let mut out = Vec::with_capacity(n);
    let mut at = 0.0;
    for i in 0..n {
        let p = line[i];
        let before = line[i.saturating_sub(1)];
        let after = line[(i + 1).min(n - 1)];
        let in_len = or1(dist(before, p));
        let out_len = or1(dist(p, after));
        let (ax, ay) = if i > 0 {
            ((p.x - before.x) / in_len, (p.y - before.y) / in_len)
        } else {
            ((after.x - p.x) / out_len, (after.y - p.y) / out_len)
        };
        let (bx, by) = if i + 1 < n { ((after.x - p.x) / out_len, (after.y - p.y) / out_len) } else { (ax, ay) };
        let (nx, ny) = (-(ay + by), ax + bx);
        let norm = or1(js::hypot(&[nx, ny]));
        let stretch = js::min(MITRE_LIMIT, 1.0 / js::max(1e-6, ((nx / norm) * -ay + (ny / norm) * ax).abs()));
        let half = (width / 2.0) * stretch;
        if i > 0 {
            at += in_len;
        }
        out.push(Sec {
            at,
            c: p,
            left: P { x: p.x + (nx / norm) * half, y: p.y + (ny / norm) * half },
            right: P { x: p.x - (nx / norm) * half, y: p.y - (ny / norm) * half },
        });
    }
    out
}

/// boundarySides: the two sides of a boundary, from the end edge farthest from the other end edge round to it.
fn boundary_sides(ring: &[P]) -> Result<(Vec<P>, Vec<P>), String> {
    let n = ring.len();
    if n == 0 {
        return hand_off("an empty ring");
    }
    let mid = |i: usize| mix(ring[i], ring[(i + 1) % n], 0.5);
    let (mut from, mut to, mut far) = (0usize, if n >= 2 { 1 } else { 0 }, -1.0f64);
    for i in 0..n {
        for j in (i + 1)..n {
            if n > 3 && (j == i + 1 || (i == 0 && j == n - 1)) {
                continue;
            }
            let d = dist(mid(i), mid(j));
            if d > far {
                from = i;
                to = j;
                far = d;
            }
        }
    }
    let walk = |start: usize, stop: usize| -> Vec<P> {
        let mut out = Vec::new();
        let mut k = start;
        loop {
            out.push(ring[k]);
            if k == stop {
                return out;
            }
            k = (k + 1) % n;
        }
    };
    let one = walk((from + 1) % n, to);
    let mut other = walk((to + 1) % n, from);
    other.reverse();
    let a = mix(one[0], other[0], 0.5);
    let b = mix(one[one.len() - 1], other[other.len() - 1], 0.5);
    let cross = (b.x - a.x) * (other[0].y - a.y) - (b.y - a.y) * (other[0].x - a.x);
    Ok(if cross >= 0.0 { (other, one) } else { (one, other) })
}

/// boundarySections: sections across a boundary, its two sides taken at the same share of their lengths.
pub fn boundary_sections(ring: &[P]) -> Result<Vec<Sec>, String> {
    let (left, right) = boundary_sides(ring)?;
    let (len_left, len_right) = (length(&left), length(&right));
    let mut shares: Vec<f64> = vec![0.0, 1.0];
    for (side, whole) in [(&left, len_left), (&right, len_right)] {
        let mut run = 0.0;
        for i in 0..side.len().saturating_sub(1) {
            run += dist(side[i], side[i + 1]);
            if whole > 0.0 {
                shares.push(js::min(1.0, run / whole));
            }
        }
    }
    sorted_unique(&mut shares);
    let mut out: Vec<Sec> = Vec::new();
    let mut at = 0.0;
    let mut last: Option<P> = None;
    for share in shares {
        let l = point_along(&left, share * len_left)?;
        let r = point_along(&right, share * len_right)?;
        let c = mix(l, r, 0.5);
        if let Some(prev) = last {
            let step = dist(prev, c);
            if step < 1e-6 {
                continue;
            }
            at += step;
        }
        out.push(Sec { at, c, left: l, right: r });
        last = Some(c);
    }
    Ok(out)
}

/// sectionsLength: the station of the last section (0 with none).
pub fn sections_length(sections: &[Sec]) -> f64 {
    sections.last().map(|s| s.at).unwrap_or(0.0)
}

/// sectionAt: the section this far along; past the last, the last.
pub fn section_at(sections: &[Sec], at: f64) -> Result<Sec, String> {
    for i in 0..sections.len().saturating_sub(1) {
        let (a, b) = (sections[i], sections[i + 1]);
        if at <= b.at {
            let t = if b.at > a.at { js::max(0.0, (at - a.at) / (b.at - a.at)) } else { 0.0 };
            return Ok(Sec { at, c: mix(a.c, b.c, t), left: mix(a.left, b.left, t), right: mix(a.right, b.right, t) });
        }
    }
    match sections.last() {
        Some(s) => Ok(*s),
        None => hand_off("no sections"),
    }
}

/// stationed: the sections at the corners and these stations, and evenly along it at no more than `spacing`.
pub fn stationed(sections: &[Sec], stations: &[f64], spacing: f64) -> Result<Vec<Sec>, String> {
    let length = sections_length(sections);
    let mut ats: Vec<f64> = sections.iter().map(|s| s.at).collect();
    ats.extend(stations.iter().copied().filter(|&a| a > 0.0 && a < length));
    sorted_unique(&mut ats);
    let every = js::max(spacing, length / 400.0);
    let sorted = ats.clone();
    for i in 0..sorted.len().saturating_sub(1) {
        let span = sorted[i + 1] - sorted[i];
        let parts = (span / every).ceil();
        if !parts.is_finite() {
            return hand_off("a station spacing that does not end");
        }
        let mut k = 1.0;
        while k < parts {
            ats.push(sorted[i] + (span * k) / parts);
            k += 1.0;
        }
    }
    sorted_unique(&mut ats);
    ats.iter().map(|&a| section_at(sections, a)).collect()
}

/// pathOutline: the path's outline, up its left side and back down its right.
pub fn path_outline(sections: &[Sec]) -> Vec<P> {
    let mut seq: Vec<P> = sections.iter().map(|s| s.left).collect();
    seq.extend(sections.iter().rev().map(|s| s.right));
    let mut out: Vec<P> = Vec::new();
    for p in seq {
        let keep = match out.last() {
            None => true,
            Some(&last) => dist(last, p) > 1e-6,
        };
        if keep {
            out.push(p);
        }
    }
    if out.len() > 1 && dist(out[0], out[out.len() - 1]) <= 1e-6 {
        out.pop();
    }
    out
}

/// profileHeight: how high the profile is at this station, going straight between its points.
pub fn profile_height(profile: &[[f64; 2]], at: f64) -> f64 {
    if profile.is_empty() {
        return 0.0;
    }
    if at <= profile[0][0] {
        return profile[0][1];
    }
    for i in 0..profile.len() - 1 {
        let (a, b) = (profile[i], profile[i + 1]);
        if at <= b[0] {
            return if b[0] > a[0] { a[1] + ((b[1] - a[1]) * (at - a[0])) / (b[0] - a[0]) } else { b[1] };
        }
    }
    profile[profile.len() - 1][1]
}

/// crossRise: a transverse profile's rise this far off the centre line; past its ends, its ends.
fn cross_rise(points: &[[f64; 2]], off: f64) -> f64 {
    let mut sorted: Vec<[f64; 2]> = points.to_vec();
    sorted.sort_by(|a, b| a[0].partial_cmp(&b[0]).unwrap_or(std::cmp::Ordering::Equal));
    if sorted.is_empty() {
        return 0.0;
    }
    if off <= sorted[0][0] {
        return sorted[0][1];
    }
    for i in 0..sorted.len() - 1 {
        let (a, b) = (sorted[i], sorted[i + 1]);
        if off <= b[0] {
            return if b[0] > a[0] { a[1] + ((b[1] - a[1]) * (off - a[0])) / (b[0] - a[0]) } else { b[1] };
        }
    }
    sorted[sorted.len() - 1][1]
}

/// riseAcross: the rise across the path at a station, `u` of the way from the centre line to a side.
pub fn rise_across(sections: &[Sec], crosses: &[Cross], at: f64, u: f64) -> Result<f64, String> {
    if crosses.is_empty() {
        return Ok(0.0);
    }
    let mut sorted: Vec<&Cross> = crosses.iter().collect();
    sorted.sort_by(|a, b| a.at.partial_cmp(&b.at).unwrap_or(std::cmp::Ordering::Equal));
    let rise = |c: &Cross| -> Result<f64, String> {
        let s = section_at(sections, c.at)?;
        let off = if u >= 0.0 { u * dist(s.c, s.left) } else { u * dist(s.c, s.right) };
        Ok(cross_rise(&c.points, off))
    };
    if at <= sorted[0].at {
        return rise(sorted[0]);
    }
    for i in 0..sorted.len() - 1 {
        let (a, b) = (sorted[i], sorted[i + 1]);
        if at <= b.at {
            let (ra, rb) = (rise(a)?, rise(b)?);
            let t = if b.at > a.at { (at - a.at) / (b.at - a.at) } else { 0.0 };
            return Ok(ra + ((rb - ra) * t));
        }
    }
    rise(sorted[sorted.len() - 1])
}

/// acrossShares: the shares of the way across the path that show every transverse profile's breaks.
fn across_shares(sections: &[Sec], crosses: &[Cross]) -> Result<Vec<f64>, String> {
    let mut out: Vec<f64> = vec![-1.0, -0.5, 0.0, 0.5, 1.0];
    for c in crosses {
        let s = section_at(sections, c.at)?;
        let (l, r) = (dist(s.c, s.left), dist(s.c, s.right));
        for p in &c.points {
            let off = p[0];
            let u = if off >= 0.0 {
                if l > 0.0 {
                    off / l
                } else {
                    0.0
                }
            } else if r > 0.0 {
                off / r
            } else {
                0.0
            };
            if u.abs() < 1.0 {
                out.push(js::round(u * 1000.0) / 1000.0);
            }
        }
    }
    sorted_unique(&mut out);
    Ok(out)
}

/// sectionSpacing: how far apart the sections are, for a path this wide (half its widest).
pub fn section_spacing(sections: &[Sec]) -> f64 {
    let widest = sections.iter().fold(1.0, |acc, s| js::max(acc, dist(s.left, s.right)));
    widest / 2.0
}

/// pathGrid: the points a path gives a site model, row by row across each section.
pub fn path_grid(sections: &[Sec], profile: &[[f64; 2]], crosses: &[Cross]) -> Result<Vec<Vec<f64>>, String> {
    let mut stations: Vec<f64> = profile.iter().map(|p| p[0]).collect();
    stations.extend(crosses.iter().map(|c| c.at));
    let shares = across_shares(sections, crosses)?;
    let stationed_sections = stationed(sections, &stations, section_spacing(sections))?;
    let mut rows = Vec::with_capacity(stationed_sections.len());
    for s in stationed_sections {
        let mut row = Vec::with_capacity(shares.len() * 3);
        for &u in &shares {
            let p = mix(s.c, if u >= 0.0 { s.left } else { s.right }, u.abs());
            let z = profile_height(profile, s.at) + rise_across(sections, crosses, s.at, u)?;
            row.extend_from_slice(&[p.x, p.y, z]);
        }
        rows.push(row);
    }
    Ok(rows)
}

/// gridFaces: a grid's points (rows of x, y, z triples) as flat quads of four points, raised by `lift`.
pub fn grid_faces(grid: &[Vec<f64>], lift: f64) -> Result<Vec<f64>, String> {
    let mut rows: Vec<Vec<[f64; 3]>> = Vec::with_capacity(grid.len());
    for r in grid {
        if r.len() % 3 != 0 {
            return hand_off("the grid's points come in threes");
        }
        rows.push(r.chunks_exact(3).map(|c| [c[0], c[1], c[2]]).collect());
    }
    if rows.windows(2).any(|w| w[0].len() != w[1].len()) {
        return hand_off("the grid's rows differ in length");
    }
    let flat = |p: [f64; 3]| [p[0], p[1], p[2] + lift];
    let mut out = Vec::new();
    for i in 0..rows.len().saturating_sub(1) {
        for j in 0..rows[i].len().saturating_sub(1) {
            for p in [rows[i][j], rows[i][j + 1], rows[i + 1][j + 1], rows[i + 1][j]] {
                out.extend_from_slice(&flat(p));
            }
        }
    }
    Ok(out)
}

/// realigned: a profile running straight from its first height to its last, keeping its stations.
pub fn realigned(profile: &[[f64; 2]]) -> Vec<[f64; 2]> {
    if profile.is_empty() {
        return Vec::new();
    }
    let ends = [profile[0], profile[profile.len() - 1]];
    profile.iter().map(|p| [p[0], profile_height(&ends, p[0])]).collect()
}

/// profileBreaks: the points of a profile worth a label, where its slope changes, at least `gap` apart, and its ends.
pub fn profile_breaks(profile: &[[f64; 2]], gap: f64) -> Vec<[f64; 2]> {
    if profile.len() <= 2 {
        return profile.to_vec();
    }
    let slope = |a: [f64; 2], b: [f64; 2]| (b[1] - a[1]) / or1(b[0] - a[0]);
    let last = profile[profile.len() - 1];
    let mut out = vec![profile[0]];
    for i in 1..profile.len() - 1 {
        let p = profile[i];
        if (slope(profile[i - 1], p) - slope(p, profile[i + 1])).abs() < 0.001 {
            continue;
        }
        let kept = out[out.len() - 1];
        if p[0] - kept[0] >= gap && last[0] - p[0] >= gap {
            out.push(p);
        }
    }
    out.push(last);
    out
}

/// stationOf: how far along the path a place falls, the nearest place on its centre line.
pub fn station_of(sections: &[Sec], p: P) -> f64 {
    let (mut best_at, mut best_off) = (0.0, f64::INFINITY);
    for i in 0..sections.len().saturating_sub(1) {
        let (a, b) = (sections[i], sections[i + 1]);
        let (dx, dy) = (b.c.x - a.c.x, b.c.y - a.c.y);
        let t = js::min(1.0, js::max(0.0, ((p.x - a.c.x) * dx + (p.y - a.c.y) * dy) / or1(dx * dx + dy * dy)));
        let off = js::hypot(&[p.x - a.c.x - dx * t, p.y - a.c.y - dy * t]);
        if off < best_off {
            best_off = off;
            best_at = a.at + (b.at - a.at) * t;
        }
    }
    best_at
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => {
            let line = pts(input.at(0))?;
            let width = num(input.at(1))?;
            Ok(sections_value(&pathway_sections(&line, width)))
        }
        2 => Ok(sections_value(&boundary_sections(&pts(input.at(0))?)?)),
        3 => {
            let sections = sections_in(input.at(0))?;
            let stations = nums_of(input.at(1))?;
            finite_all(&stations)?;
            let spacing = num(input.at(2))?;
            Ok(sections_value(&stationed(&sections, &stations, spacing)?))
        }
        4 => {
            let sections = sections_in(input.at(0))?;
            let at = num(input.at(1))?;
            Ok(sections_value(&[section_at(&sections, at)?]))
        }
        5 => Ok(points_value(&path_outline(&sections_in(input.at(0))?))),
        6 => {
            let profile = pairs_in(input.at(0))?;
            Ok(Value::Num(profile_height(&profile, num(input.at(1))?)))
        }
        7 => {
            let sections = sections_in(input.at(0))?;
            let crosses = crosses_in(input.at(1))?;
            let (at, u) = (num(input.at(2))?, num(input.at(3))?);
            Ok(Value::Num(rise_across(&sections, &crosses, at, u)?))
        }
        8 => {
            let sections = sections_in(input.at(0))?;
            let profile = pairs_in(input.at(1))?;
            let crosses = crosses_in(input.at(2))?;
            Ok(Value::Arr(path_grid(&sections, &profile, &crosses)?.into_iter().map(Value::F64s).collect()))
        }
        9 => {
            let grid: Vec<Vec<f64>> = match input.at(0) {
                Value::Arr(rows) => rows.iter().map(nums_of).collect::<Result<_, _>>()?,
                _ => return hand_off("the grid is a list of rows"),
            };
            let lift = num(input.at(1))?;
            Ok(Value::F64s(grid_faces(&grid, lift)?))
        }
        10 => Ok(pairs_value(&realigned(&pairs_in(input.at(0))?))),
        11 => {
            let profile = pairs_in(input.at(0))?;
            Ok(pairs_value(&profile_breaks(&profile, num(input.at(1))?)))
        }
        12 => {
            let sections = sections_in(input.at(0))?;
            let xy = nums_of(input.at(1))?;
            if xy.len() != 2 {
                return hand_off("a place is two numbers");
            }
            finite_all(&xy)?;
            Ok(Value::Num(station_of(&sections, P { x: xy[0], y: xy[1] })))
        }
        13 => Ok(Value::Num(length(&pts(input.at(0))?))),
        14 => Ok(Value::Num(section_spacing(&sections_in(input.at(0))?))),
        15 => crate::path_plan::redraw(input),
        _ => Err(format!("no site path operation {own}")),
    }
}
