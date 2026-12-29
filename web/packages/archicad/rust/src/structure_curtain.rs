//! structure.ts's curtain walls (../../src/structure.ts, readCurtainWall and its helpers: readCWSegment, readCWSegment21,
//! frameBox, acrossAndAlong, sectionAbout, nearestSegment, framePlane, frameAxes, toSegment, listedGuids, meet, joinCollinear, panelPolygon),
//! step for step, on structure.rs's framework. A curtain wall's axis the TypeScript would leave undefined (a frame with no
//! axis candidates) is handed to the TypeScript (`to_typescript`), so the module never guesses a value there.

use crate::construction;
use std::collections::{HashMap, HashSet};
use crate::objects::{byte, f64 as f64_at, guid_text, hex_of, u16, u32, Guid, Objects};
use crate::structure::{
    by_guid, element_start, finite, floor_of, frame_of_curtain, header_at, linked, linked_first, links_of, p3_value, pt3, text_or_null, ByGuid,
    Problems, P3, CLASS_CURTAIN_WALL, CLASS_CW_FRAME, CLASS_CW_PANEL, CLASS_CW_SEGMENT, LINK_CW_FRAMES, LINK_CW_PANELS, LINK_CW_SEGMENTS,
    LINK_FRAME_TEMPLATE, LINK_PANEL_TEMPLATE,
};
use crate::text_value;
use rodeo_format::{js, wasm::to_typescript, Obj, Value};

pub type R<T> = Result<T, String>;

/// A line of two points (structure.ts's Line3).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Line3 {
    pub begin: P3,
    pub end: P3,
}

/// A box of two corners (structure.ts's Box3).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Box3 {
    pub min: P3,
    pub max: P3,
}

/// A CWSegment: its reference line, 3D.
#[derive(Clone, Debug, PartialEq)]
pub struct CwSegment {
    pub guid: Guid,
    pub begin: P3,
    pub end: P3,
}

/// A frame's section: width across the face and the depth range from its axis (in a FrameBox as stored, its front to the left).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct FrameSection {
    pub width: f64,
    pub depth_from: f64,
    pub depth_to: f64,
}

/// structure.ts's FrameBox.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct FrameBox {
    pub bounds: Box3,
    pub body: bool,
    pub section: Option<FrameSection>,
    pub curtain21: bool,
}

/// A segment's frame plane (structure.ts's Plane).
#[derive(Clone, Copy, Debug, PartialEq)]
struct Plane {
    u: P3,
    v: P3,
    n: P3,
    at: f64,
}

// ---- vector helpers (structure.ts's sub, dot, cross, along3, unit, centre) --------------------------------------

fn sub(a: P3, b: P3) -> P3 {
    P3 { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z }
}

fn dot(a: P3, b: P3) -> f64 {
    a.x * b.x + a.y * b.y + a.z * b.z
}

fn cross(a: P3, b: P3) -> P3 {
    P3 { x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x }
}

fn along3(p: P3, e: P3, t: f64) -> P3 {
    P3 { x: p.x + e.x * t, y: p.y + e.y * t, z: p.z + e.z * t }
}

fn unit(a: P3) -> Option<P3> {
    let l = js::hypot3(a.x, a.y, a.z);
    if l > 1e-9 {
        Some(P3 { x: a.x / l, y: a.y / l, z: a.z / l })
    } else {
        None
    }
}

fn centre(b: &Box3) -> P3 {
    P3 { x: (b.min.x + b.max.x) / 2.0, y: (b.min.y + b.max.y) / 2.0, z: (b.min.z + b.max.z) / 2.0 }
}

/// toSegment: the distance from a point to a line segment.
fn to_segment(p: P3, l: &Line3) -> f64 {
    let d = sub(l.end, l.begin);
    let dd = dot(d, d);
    let t = if dd > 0.0 { js::max(0.0, js::min(1.0, dot(sub(p, l.begin), d) / dd)) } else { 0.0 };
    let q = along3(l.begin, d, t);
    js::hypot3(p.x - q.x, p.y - q.y, p.z - q.z)
}

// ---- the frame's box and section -----------------------------------------------------------------------------------

/// frameBox: the tail of a frame's first section (see structure.ts's header comment).
pub fn frame_box(d: &[u8]) -> R<Option<FrameBox>> {
    let Some(f) = frame_of_curtain(d) else { return Ok(None) };
    if f.end - 103 < f.at {
        return Ok(None);
    }
    let mut b = [0.0f64; 6];
    for (i, slot) in b.iter_mut().enumerate() {
        *slot = f64_at(d, f.end - 49 + 8 * i as i64)?;
    }
    if !finite(&b) || b[0] > b[2] || b[1] > b[3] || b[4] > b[5] {
        return Ok(None);
    }
    let mut s = [0.0f64; 4];
    for (i, slot) in s.iter_mut().enumerate() {
        *slot = f64_at(d, f.end - 103 + 8 * i as i64)?;
    }
    let ok = s.iter().all(|x| x.is_finite() && x.abs() <= 5.0) && s[0] + s[1] > 0.0;
    let curtain21 = f.version == 21;
    let body = if curtain21 { u32(d, f.end - 59) != 0 } else { u32(d, f.end - 59) == 3 };
    let section = if ok {
        Some(FrameSection { width: s[0] + s[1], depth_from: -s[2], depth_to: s[3] })
    } else {
        None
    };
    Ok(Some(FrameBox {
        bounds: Box3 { min: P3 { x: b[0], y: b[1], z: b[4] }, max: P3 { x: b[2], y: b[3], z: b[5] } },
        body,
        section,
        curtain21,
    }))
}

/// acrossAndAlong: a body box's depth across an upright segment and its run along it, (nx, ny) the segment's normal.
fn across_and_along(b: &FrameBox, n_x: f64, n_y: f64) -> (f64, f64) {
    let x = b.bounds.max.x - b.bounds.min.x;
    let y = b.bounds.max.y - b.bounds.min.y;
    let nx = n_x.abs();
    let ny = n_y.abs();
    let turn = nx * nx - ny * ny;
    if turn.abs() >= 0.1 {
        return ((x * nx - y * ny) / turn, (y * nx - x * ny) / turn);
    }
    let depth = b.section.map_or(0.0, |s| s.depth_to - s.depth_from);
    (depth, js::max(0.0, x - nx * depth) * ny + js::max(0.0, y - ny * depth) * nx)
}

/// sectionAbout: a frame's section where its body stands, along the normal to its segment's left.
fn section_about(b: &FrameBox, p: &Plane, axis: &Line3, seg: Option<&CwSegment>, flipped: bool) -> Option<FrameSection> {
    let section = b.section?;
    if b.curtain21 && seg.is_none() {
        return None;
    }
    if !b.body || seg.is_none() || p.n.z != 0.0 {
        return Some(if flipped { FrameSection { width: section.width, depth_from: -section.depth_to, depth_to: -section.depth_from } } else { section });
    }
    // the plane's normal is to the segment's right
    let (nx, ny) = (-p.n.x, -p.n.y);
    let (depth, _) = across_and_along(b, nx, ny);
    let c = centre(&b.bounds);
    let middle = nx * (c.x - axis.begin.x) + ny * (c.y - axis.begin.y);
    Some(FrameSection { width: section.width, depth_from: middle - depth / 2.0, depth_to: middle + depth / 2.0 })
}

/// nearestSegment: the segment whose plan line is nearest to a point in plan (the first one of the least distance).
fn nearest_segment(segments: &[CwSegment], c: (f64, f64)) -> Option<usize> {
    let mut best: Option<usize> = None;
    let mut best_d = f64::INFINITY;
    for (i, s) in segments.iter().enumerate() {
        let len = js::hypot2(s.end.x - s.begin.x, s.end.y - s.begin.y);
        let dir = if len > 1e-9 { ((s.end.x - s.begin.x) / len, (s.end.y - s.begin.y) / len) } else { (1.0, 0.0) };
        let t = (c.0 - s.begin.x) * dir.0 + (c.1 - s.begin.y) * dir.1;
        let off = (-(c.0 - s.begin.x) * dir.1 + (c.1 - s.begin.y) * dir.0).abs();
        let outside = if t < 0.0 {
            -t
        } else if t > len {
            t - len
        } else {
            0.0
        };
        let dist = js::hypot2(off, outside);
        if dist < best_d {
            best_d = dist;
            best = Some(i);
        }
    }
    best
}

/// framePlane: the plane a segment's frames lie in (u along the segment, v across it, n the normal, at the frames' mean depth).
fn frame_plane(seg: Option<&CwSegment>, frames: &[FrameBox]) -> Plane {
    let u = seg.and_then(|s| unit(sub(s.end, s.begin))).unwrap_or(P3 { x: 1.0, y: 0.0, z: 0.0 });
    let e1 = unit(P3 { x: -u.x * u.z, y: -u.y * u.z, z: 1.0 - u.z * u.z }).unwrap_or(P3 { x: 0.0, y: 1.0, z: 0.0 });
    let e2 = cross(u, e1);
    let pts: Vec<P3> = frames.iter().map(|f| centre(&f.bounds)).collect();
    let mut v = e1;
    if pts.len() > 1 {
        let a: Vec<f64> = pts.iter().map(|p| dot(*p, e1)).collect();
        let b: Vec<f64> = pts.iter().map(|p| dot(*p, e2)).collect();
        let ma = a.iter().fold(0.0, |s, x| s + x) / a.len() as f64;
        let mb = b.iter().fold(0.0, |s, x| s + x) / b.len() as f64;
        let mut saa = 0.0;
        let mut sbb = 0.0;
        let mut sab = 0.0;
        for i in 0..a.len() {
            saa += js::pow(a[i] - ma, 2.0);
            sbb += js::pow(b[i] - mb, 2.0);
            sab += (a[i] - ma) * (b[i] - mb);
        }
        if saa + sbb > 1e-6 * pts.len() as f64 {
            let t = js::atan2(2.0 * sab, saa - sbb) / 2.0;
            if t.abs() > (2.0 * std::f64::consts::PI) / 180.0 {
                let (c, s) = (js::cos(t), js::sin(t));
                v = P3 { x: e1.x * c + e2.x * s, y: e1.y * c + e2.y * s, z: e1.z * c + e2.z * s };
            }
        }
    }
    let n = cross(u, v);
    let lines: Vec<P3> = frames.iter().filter(|f| !f.body).map(|f| centre(&f.bounds)).collect();
    // an upright segment whose frames are all bodies: its plane is on its reference line
    if let (true, Some(s)) = (lines.is_empty() && n.z == 0.0, seg) {
        return Plane { u, v, n, at: dot(s.begin, n) };
    }
    let depth: &[P3] = if !lines.is_empty() { &lines } else { &pts };
    let at = if depth.is_empty() { 0.0 } else { depth.iter().fold(0.0, |s, p| s + dot(*p, n)) / depth.len() as f64 };
    Plane { u, v, n, at }
}

/// frameAxes: a frame's axis (one line, or two candidate diagonals for a frame sloped in its plane) in the plane.
fn frame_axes(b: &FrameBox, p: &Plane) -> Vec<Line3> {
    let e = sub(b.bounds.max, b.bounds.min);
    let c = centre(&b.bounds);
    let on_plane = |q: P3| -> P3 { along3(q, p.n, p.at - dot(q, p.n)) };
    let fit = |dir: P3| -> (P3, f64, f64) {
        let a = P3 { x: dir.x.abs(), y: dir.y.abs(), z: dir.z.abs() };
        let length = dot(e, a);
        (dir, length, js::hypot3(e.x - a.x * length, e.y - a.y * length, e.z - a.z * length))
    };
    let fu = fit(p.u);
    let fv = fit(p.v);
    let best = if fu.2 <= fv.2 { fu } else { fv };
    let slack = (b.section.map_or(0.0, |s| s.width + (s.depth_to - s.depth_from).abs())) * 1.5 + 0.02;
    let line = |dir: P3, length: f64| -> Line3 {
        Line3 { begin: on_plane(along3(c, dir, -length / 2.0)), end: on_plane(along3(c, dir, length / 2.0)) }
    };
    match (b.section, b.body && p.n.z == 0.0 && p.u.z == 0.0) {
        (Some(s), true) => {
            // a body on an upright segment: its box's height is its own width when it is level, its run along the segment when
            // it is upright; its depth, which can be many times the width, has no say in either
            let (_, run) = across_and_along(b, p.n.x, p.n.y);
            let level = (e.z - s.width).abs();
            let upright = (run - s.width).abs();
            if js::min(level, upright) <= s.width / 2.0 + 0.02 {
                return vec![if level <= upright { line(p.u, run) } else { line(P3 { x: 0.0, y: 0.0, z: 1.0 }, e.z) }];
            }
        }
        _ => {
            if best.2 <= slack {
                return vec![line(best.0, best.1)];
            }
        }
    }
    // a body box is the axis's box grown by the section across it (in the plane) and through the depth
    let width = b.section.map_or(0.0, |s| s.width);
    let depth = b.section.map_or(0.0, |s| (s.depth_to - s.depth_from).abs());
    let mut diagonals: Vec<(P3, f64)> = Vec::new();
    for sx in [1.0f64, -1.0] {
        for sy in [1.0f64, -1.0] {
            let Some(d0) = unit(P3 { x: sx * e.x, y: sy * e.y, z: e.z }) else { continue };
            let across = cross(p.n, d0);
            let across = unit(across).unwrap_or(P3 { x: 0.0, y: 0.0, z: 0.0 });
            let shrink = |k: usize| -> f64 {
                let (ek, ak, nk) = match k {
                    0 => (e.x, across.x, p.n.x),
                    1 => (e.y, across.y, p.n.y),
                    _ => (e.z, across.z, p.n.z),
                };
                js::max(0.0, ek - width * ak.abs() - depth * nk.abs())
            };
            let d = P3 { x: sx * shrink(0), y: sy * shrink(1), z: shrink(2) };
            let Some(ud) = unit(d) else { continue };
            let dup = diagonals.iter().any(|(q, _)| (dot(unit(*q).unwrap(), ud).abs() - 1.0).abs() < 1e-9);
            if !dup {
                diagonals.push((d, dot(ud, p.n).abs()));
            }
        }
    }
    js::sort_by(&mut diagonals, |q, r| q.1 - r.1);
    let first_off = diagonals.first().map(|q| q.1);
    let keep: Vec<(P3, f64)> = match first_off {
        Some(f0) => diagonals.iter().filter(|q| q.1 <= f0 + 0.05).take(2).copied().collect(),
        None => Vec::new(),
    };
    keep.iter().map(|(dd, _)| Line3 { begin: on_plane(along3(c, *dd, -0.5)), end: on_plane(along3(c, *dd, 0.5)) }).collect()
}

/// meet: where two frame axes meet (see structure.ts's header comment): the midpoint of their closest points within tol.
fn meet(a: &Line3, b: &Line3, tol: f64) -> Option<P3> {
    let u = sub(a.end, a.begin);
    let v = sub(b.end, b.begin);
    let w = sub(a.begin, b.begin);
    let uu = dot(u, u);
    let uv = dot(u, v);
    let vv = dot(v, v);
    let uw = dot(u, w);
    let vw = dot(v, w);
    let den = uu * vv - uv * uv;
    if uu < 1e-12 || vv < 1e-12 {
        return None;
    }
    if den < 0.0025 * uu * vv {
        // (nearly) parallel: a corner only where one continues the other, end to end
        let mut best: Option<(P3, P3, P3, P3)> = None;
        let mut best_gap = f64::INFINITY;
        for (pa, qa) in [(a.end, a.begin), (a.begin, a.end)] {
            for (pb, qb) in [(b.begin, b.end), (b.end, b.begin)] {
                let gap = js::hypot3(pa.x - pb.x, pa.y - pb.y, pa.z - pb.z);
                if gap < best_gap {
                    best_gap = gap;
                    best = Some((pa, qa, pb, qb));
                }
            }
        }
        let Some((b0, b1, b2, b3)) = best else { return None };
        if best_gap > tol || dot(sub(b0, b1), sub(b3, b2)) <= 0.0 {
            return None;
        }
        return Some(P3 { x: (b0.x + b2.x) / 2.0, y: (b0.y + b2.y) / 2.0, z: (b0.z + b2.z) / 2.0 });
    }
    let s = (uv * vw - vv * uw) / den;
    let t = (uu * vw - uv * uw) / den;
    let lu = uu.sqrt();
    let lv = vv.sqrt();
    if s * lu < -tol || (s - 1.0) * lu > tol || t * lv < -tol || (t - 1.0) * lv > tol {
        return None;
    }
    let p = P3 { x: a.begin.x + s * u.x, y: a.begin.y + s * u.y, z: a.begin.z + s * u.z };
    let q = P3 { x: b.begin.x + t * v.x, y: b.begin.y + t * v.y, z: b.begin.z + t * v.z };
    if js::hypot3(p.x - q.x, p.y - q.y, p.z - q.z) > tol {
        return None;
    }
    Some(P3 { x: (p.x + q.x) / 2.0, y: (p.y + q.y) / 2.0, z: (p.z + q.z) / 2.0 })
}

/// joinCollinear: frames that continue one another on one line, joined into one.
fn join_collinear(lines: &[Line3], tol: f64) -> Vec<Line3> {
    let mut out: Vec<Line3> = lines.to_vec();
    let mut joined = true;
    while joined {
        joined = false;
        let mut i = 0;
        while i < out.len() && !joined {
            let mut j = i + 1;
            while j < out.len() && !joined {
                let a = out[i];
                let b = out[j];
                let u = sub(a.end, a.begin);
                let lu = dot(u, u).sqrt();
                if lu < 1e-9 {
                    j += 1;
                    continue;
                }
                let e = P3 { x: u.x / lu, y: u.y / lu, z: u.z / lu };
                let off = |p: P3| -> f64 {
                    let w = sub(p, a.begin);
                    let t = dot(w, e);
                    js::hypot3(w.x - e.x * t, w.y - e.y * t, w.z - e.z * t)
                };
                if off(b.begin) > 1e-3 || off(b.end) > 1e-3 {
                    j += 1;
                    continue;
                }
                let tb0 = dot(sub(b.begin, a.begin), e);
                let tb1 = dot(sub(b.end, a.begin), e);
                if js::min(tb0, tb1) > lu + tol || js::max(tb0, tb1) < -tol {
                    j += 1;
                    continue;
                }
                let t0 = js::min(js::min(0.0, tb0), tb1);
                let t1 = js::max(js::max(lu, tb0), tb1);
                let at = |t: f64| -> P3 { P3 { x: a.begin.x + e.x * t, y: a.begin.y + e.y * t, z: a.begin.z + e.z * t } };
                out[i] = Line3 { begin: at(t0), end: at(t1) };
                out.remove(j);
                joined = true;
            }
            i += 1;
        }
    }
    out
}

/// panelPolygon: a panel's outline from the axes of the frames around it (null when they don't close one loop).
fn panel_polygon(frame_axes: &[Line3], tol: f64) -> Option<Vec<P3>> {
    let axes = join_collinear(frame_axes, tol);
    let mut corners: Vec<P3> = Vec::new();
    let mut on: Vec<Vec<usize>> = axes.iter().map(|_| Vec::new()).collect();
    let near = |a: P3, b: P3| -> bool { js::hypot3(a.x - b.x, a.y - b.y, a.z - b.z) < 1e-3 };
    for i in 0..axes.len() {
        for j in i + 1..axes.len() {
            let Some(m) = meet(&axes[i], &axes[j], tol) else { continue };
            let k = match corners.iter().position(|c| near(*c, m)) {
                Some(k) => k,
                None => {
                    corners.push(m);
                    corners.len() - 1
                }
            };
            if !on[i].contains(&k) {
                on[i].push(k);
            }
            if !on[j].contains(&k) {
                on[j].push(k);
            }
        }
    }
    // each frame is an edge between its two extreme corners
    let mut edges: Vec<(usize, usize)> = Vec::new();
    for i in 0..axes.len() {
        if on[i].len() < 2 {
            continue;
        }
        let a = axes[i];
        let u = sub(a.end, a.begin);
        let t = |k: usize| -> f64 { (corners[k].x - a.begin.x) * u.x + (corners[k].y - a.begin.y) * u.y + (corners[k].z - a.begin.z) * u.z };
        let mut sorted = on[i].clone();
        js::sort_by(&mut sorted, |p, q| t(*p) - t(*q));
        edges.push((sorted[0], sorted[sorted.len() - 1]));
    }
    if edges.len() < 3 {
        return None;
    }
    let mut lp: Vec<usize> = vec![edges[0].0];
    let mut used = vec![false; edges.len()];
    used[0] = true;
    let mut at = edges[0].1;
    while at != lp[0] {
        lp.push(at);
        let next = edges.iter().enumerate().position(|(i, e)| !used[i] && (e.0 == at || e.1 == at));
        let Some(next) = next else { return None };
        if lp.len() > edges.len() {
            return None;
        }
        used[next] = true;
        at = if edges[next].0 == at { edges[next].1 } else { edges[next].0 };
    }
    if lp.len() >= 3 {
        Some(lp.iter().map(|k| corners[*k]).collect())
    } else {
        None
    }
}

/// listedGuids: the GUIDs an object's first section lists (06 00 + GUID).
fn listed_guids(d: &[u8]) -> Vec<Guid> {
    let Some(f) = frame_of_curtain(d) else { return Vec::new() };
    let mut out = Vec::new();
    let mut p = f.at;
    while p + 18 <= f.end {
        if byte(d, p) == 6 && byte(d, p + 1) == 0 {
            out.push(crate::objects::guid_at(d, p + 2));
        }
        p += 1;
    }
    out
}

/// readCWSegment21: an Archicad 21 curtain wall segment's reference line at bytes 90 and 114 (no header, no z).
fn read_cw_segment_21(guid: Guid, d: &[u8]) -> R<Option<CwSegment>> {
    if d.len() < 130 {
        return Ok(None);
    }
    let begin = P3 { x: f64_at(d, 90)?, y: f64_at(d, 98)?, z: 0.0 };
    let end = P3 { x: f64_at(d, 114)?, y: f64_at(d, 122)?, z: 0.0 };
    if !finite(&[begin.x, begin.y, end.x, end.y]) {
        return Ok(None);
    }
    if begin.x == end.x && begin.y == end.y {
        return Ok(None);
    }
    Ok(Some(CwSegment { guid, begin, end }))
}

/// readCWSegment: a curtain wall segment's reference line (3D, story-relative z), or None.
pub fn read_cw_segment(guid: Guid, d: &[u8]) -> R<Option<CwSegment>> {
    let f = frame_of_curtain(d);
    if f.is_some_and(|f| f.version == 21) {
        return read_cw_segment_21(guid, d);
    }
    let Some(f) = f else { return Ok(None) };
    let Some((start, _)) = element_start(d, &f, false) else { return Ok(None) };
    let Some(h) = header_at(d, start, f.end, f.version, 0) else { return Ok(None) };
    if h.end + 14 + 48 > f.end {
        return Ok(None);
    }
    // a byte, its ID (01 00, a u32 length and UTF-16; empty in most), 7 bytes, then the reference line's two 3D points
    let id = if u16(d, h.end + 1) == 1 { 2 * u32(d, h.end + 3) as i64 } else { 0 };
    let line = h.end + 14 + id;
    if line + 48 > f.end {
        return Ok(None);
    }
    let begin = pt3(d, line)?;
    let end = pt3(d, line + 24)?;
    if !finite(&[begin.x, begin.y, begin.z, end.x, end.y, end.z]) {
        return Ok(None);
    }
    Ok(Some(CwSegment { guid, begin, end }))
}

fn box3_value(b: &Box3) -> Value {
    Obj::new().set("min", p3_value(b.min)).set("max", p3_value(b.max)).into()
}

fn cw_segment_value(s: &CwSegment) -> Value {
    Obj::new().set("guid", guid_text(&s.guid)).set("begin", p3_value(s.begin)).set("end", p3_value(s.end)).into()
}

fn axis_value(l: &Line3) -> Value {
    Obj::new().set("begin", p3_value(l.begin)).set("end", p3_value(l.end)).into()
}

/// readCurtainWall (structure.ts): a curtain wall as the TypeScript's object, or None where it doesn't read. Problems
/// are counted as the TypeScript counts them (CWSegment, CWFrame, CWPanel).
pub fn read_curtain_wall(guid: Guid, d: &[u8], by: &ByGuid, problems: &mut Problems) -> R<Option<Value>> {
    let Some(f) = frame_of_curtain(d) else { return Ok(None) };
    // Archicad 21's header is read where its chain ends (curtainHeader21); the others' follows an element block
    let (layer, story, id, flipped) = if f.version == 21 {
        let h = construction::curtain_header_21(d, f.at)?;
        (h.layer, h.story, h.id, false)
    } else {
        let Some((start, _)) = element_start(d, &f, false) else { return Ok(None) };
        let Some(h) = header_at(d, start, f.end, f.version, 1) else { return Ok(None) };
        // after the ID: a u32, an f64 and which side of its reference line its front is on
        let flipped = h.end + 12 < f.end && byte(d, h.end + 12) == 1;
        (h.layer, h.story, h.id, flipped)
    };
    let links = links_of(d);
    let mut segments: Vec<CwSegment> = Vec::new();
    for g in linked(&links, &LINK_CW_SEGMENTS, false) {
        let s = match by.get(&g) {
            Some(so) => read_cw_segment(g, so)?,
            None => None,
        };
        match s {
            Some(s) => segments.push(s),
            None => problems.bump(&hex_of(&CLASS_CW_SEGMENT)),
        }
    }
    // segment_of is the last segment with the GUID; the maps below keep the searches linear in the frames
    let mut seg_index: HashMap<Guid, usize> = HashMap::new();
    for (i, s) in segments.iter().enumerate() {
        seg_index.insert(s.guid, i);
    }
    let segment_of = |g: &Guid| -> Option<&CwSegment> { seg_index.get(g).map(|&i| &segments[i]) };
    let segment_guids: HashSet<Guid> = segments.iter().map(|s| s.guid).collect();
    // frames: their boxes in order (a repeated GUID keeps its first place and the later read)
    let mut boxes: Vec<(Guid, FrameBox)> = Vec::new();
    for g in linked(&links, &LINK_CW_FRAMES, false) {
        let fb = match by.get(&g) {
            Some(fo) => frame_box(fo)?,
            None => None,
        };
        match fb {
            Some(b) => match boxes.iter_mut().find(|(k, _)| *k == g) {
                Some(e) => e.1 = b,
                None => boxes.push((g, b)),
            },
            None => problems.bump(&hex_of(&CLASS_CW_FRAME)),
        }
    }
    // panels: their listed frames and segments
    let mut panel_lists: Vec<(Guid, Vec<Guid>, &[u8])> = Vec::new();
    for g in linked(&links, &LINK_CW_PANELS, false) {
        match by.get(&g) {
            Some(po) => panel_lists.push((g, listed_guids(po), *po)),
            None => problems.bump(&hex_of(&CLASS_CW_PANEL)),
        }
    }
    // a frame's segment: the one segment of a panel it bounds, else the nearest in plan
    let box_guids: HashSet<Guid> = boxes.iter().map(|(k, _)| *k).collect();
    let mut frame_segment: HashMap<Guid, Guid> = HashMap::new();
    for (_, listed, _) in &panel_lists {
        let segs: Vec<Guid> = listed.iter().filter(|x| segment_guids.contains(*x)).copied().collect();
        if segs.len() != 1 {
            continue;
        }
        for x in listed {
            if box_guids.contains(x) && !frame_segment.contains_key(x) {
                frame_segment.insert(*x, segs[0]);
            }
        }
    }
    for (g, b) in &boxes {
        if frame_segment.contains_key(g) {
            continue;
        }
        let c = (
            (b.bounds.min.x + b.bounds.max.x) / 2.0,
            (b.bounds.min.y + b.bounds.max.y) / 2.0,
        );
        if let Some(i) = nearest_segment(&segments, c) {
            frame_segment.insert(*g, segments[i].guid);
        }
    }
    let seg_guid_of = |g: &Guid| -> Option<Guid> { frame_segment.get(g).copied() };
    // each segment's plane, the frames' axes in it: the boxes of a segment are gathered once (in the boxes' order), and its
    // plane made from them once (frame_plane is a pure function of them)
    let mut own_by_seg: HashMap<Option<Guid>, Vec<FrameBox>> = HashMap::new();
    for (g, b) in &boxes {
        own_by_seg.entry(seg_guid_of(g)).or_default().push(*b);
    }
    let plane_by_seg: HashMap<Option<Guid>, Plane> = own_by_seg
        .iter()
        .map(|(key, own)| (*key, frame_plane(key.and_then(|k| segment_of(&k)), own)))
        .collect();
    // every key is the segment of a box (the candidates below ask for those only)
    let plane_of = |key: Option<Guid>| -> Plane { plane_by_seg[&key] };
    let mut size = 0.0f64;
    for (_, b) in &boxes {
        if let Some(s) = b.section {
            size = js::max(js::max(size, s.width), (s.depth_to - s.depth_from).abs());
        }
    }
    let tol = js::max(0.02, size);
    let mut candidates: Vec<(Guid, Vec<Line3>)> = Vec::new();
    for (g, b) in &boxes {
        candidates.push((*g, frame_axes(b, &plane_of(seg_guid_of(g)))));
    }
    let straight: Vec<(Guid, Line3)> = candidates.iter().filter(|(_, c)| c.len() == 1).map(|(g, c)| (*g, c[0])).collect();
    let mut straight_by_seg: HashMap<Option<Guid>, Vec<(Guid, Line3)>> = HashMap::new();
    for (k, l) in &straight {
        straight_by_seg.entry(seg_guid_of(k)).or_default().push((*k, *l));
    }
    let mut axes: Vec<(Guid, Line3)> = Vec::new();
    for (g, c) in &candidates {
        if c.len() == 1 {
            axes.push((*g, c[0]));
            continue;
        }
        if c.is_empty() {
            // the TypeScript leaves this frame's axis undefined: the TypeScript reads the wall
            return Err(to_typescript("a curtain wall frame with no axis"));
        }
        let seg = seg_guid_of(g);
        let near: &[(Guid, Line3)] = straight_by_seg.get(&seg).map(Vec::as_slice).unwrap_or(&[]);
        let gap = |q: P3, r: P3| -> f64 { js::hypot3(q.x - r.x, q.y - r.y, q.z - r.z) };
        let score = |l: &Line3, ends: bool| -> f64 {
            let mut a = f64::INFINITY;
            let mut b = f64::INFINITY;
            for (_, x) in near {
                if ends {
                    a = js::min(a, js::min(gap(l.begin, x.begin), gap(l.begin, x.end)));
                    b = js::min(b, js::min(gap(l.end, x.begin), gap(l.end, x.end)));
                } else {
                    a = js::min(a, to_segment(l.begin, x));
                    b = js::min(b, to_segment(l.end, x));
                }
            }
            a + b
        };
        let e0 = score(&c[0], true);
        let e1 = score(&c[1], true);
        let pick = if (e0 - e1).abs() > tol / 2.0 { e0 < e1 } else { score(&c[0], false) <= score(&c[1], false) };
        axes.push((*g, if pick { c[0] } else { c[1] }));
    }
    // axis_of is the first axis of the GUID
    let mut axis_index: HashMap<Guid, Line3> = HashMap::new();
    for (k, l) in &axes {
        axis_index.entry(*k).or_insert(*l);
    }
    let axis_of = |g: &Guid| -> Option<Line3> { axis_index.get(g).copied() };
    let mut frames_out: Vec<Value> = Vec::new();
    for (g, b) in &boxes {
        let fo = by.get(g).copied().unwrap_or(&[]);
        let template = linked_first(&links_of(fo), &LINK_FRAME_TEMPLATE, true);
        let seg = seg_guid_of(g).and_then(|s| segment_of(&s));
        let Some(axis) = axis_of(g) else { return Err(to_typescript("a curtain wall frame with no axis")) };
        let section = match section_about(b, &plane_of(seg_guid_of(g)), &axis, seg, flipped) {
            Some(s) => Obj::new().set("width", s.width).set("depthFrom", s.depth_from).set("depthTo", s.depth_to).into(),
            None => Value::Null,
        };
        frames_out.push(
            Obj::new()
                .set("guid", guid_text(g))
                .set("template", text_or_null(template.map(|t| guid_text(&t))))
                .set("segment", text_or_null(seg_guid_of(g).map(|s| guid_text(&s))))
                .set("bounds", box3_value(&b.bounds))
                .set("boundsOfBody", b.body)
                .set("axis", axis_value(&axis))
                .set("section", section)
                .into(),
        );
    }
    let mut panels_out: Vec<Value> = Vec::new();
    for (g, listed, po) in &panel_lists {
        let around: Vec<Guid> = listed.iter().filter(|x| axis_of(x).is_some()).copied().collect();
        let around_axes: Vec<Line3> = around.iter().map(|x| axis_of(x).unwrap()).collect();
        let polygon = match panel_polygon(&around_axes, tol) {
            Some(p) => Value::Arr(p.into_iter().map(p3_value).collect()),
            None => Value::Null,
        };
        let template = linked_first(&links_of(po), &LINK_PANEL_TEMPLATE, true);
        panels_out.push(
            Obj::new()
                .set("guid", guid_text(g))
                .set("template", text_or_null(template.map(|t| guid_text(&t))))
                .set("frames", Value::Arr(around.iter().map(|x| Value::Str(guid_text(x))).collect()))
                .set("segments", Value::Arr(listed.iter().filter(|x| segment_guids.contains(*x)).map(|x| Value::Str(guid_text(x))).collect()))
                .set("polygon", polygon)
                .into(),
        );
    }
    Ok(Some(
        Obj::new()
            .set("guid", guid_text(&guid))
            .set("story", story as f64)
            .set("layer", layer as f64)
            .set("id", text_value(&id))
            .set("floor", text_or_null(floor_of(&links)))
            .set("flipped", flipped)
            .set("segments", Value::Arr(segments.iter().map(cw_segment_value).collect()))
            .set("frames", Value::Arr(frames_out))
            .set("panels", Value::Arr(panels_out))
            .into(),
    ))
}

/// The curtain walls of a file (structure.ts's readStructure, the curtainWalls part): `{ curtainWalls, problems }`.
pub fn read_curtain_walls(objects: &Objects) -> R<Value> {
    let by = by_guid(objects);
    let mut problems = Problems::default();
    let mut out = Vec::new();
    for o in objects.get(&hex_of(&CLASS_CURTAIN_WALL)) {
        match read_curtain_wall(o.guid, o.data, &by, &mut problems) {
            Ok(Some(v)) => out.push(v),
            _ => problems.bump(&hex_of(&CLASS_CURTAIN_WALL)),
        }
    }
    Ok(Obj::new().set("curtainWalls", Value::Arr(out)).set("problems", problems.into_value()).into())
}

/// For the probe in lib.rs: the curtain walls read from a Map of objects.
pub fn probe(op: u32, input: &Value) -> R<Value> {
    let objects = Objects::from_value(input)?;
    match op {
        181 => read_curtain_walls(&objects),
        _ => Err(format!("no curtain wall operation {op}")),
    }
}
