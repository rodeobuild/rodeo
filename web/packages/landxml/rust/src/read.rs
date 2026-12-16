//! The LandXML reader: ../src/read.ts step for step (its header says what it reads), with the same numbers to the bit,
//! the same keys in the same order and the same warnings. Every Math call goes through rodeo_format's js helpers, and
//! the numbers in the warnings are written as toLocaleString("en") writes them (jsx.rs).

use crate::jsx::to_locale_en;
use rodeo_codecs::xml::{self, XmlNode};
use rodeo_format::{js, Obj, Value};
use std::collections::HashMap;
use std::f64::consts::PI;

const SUPPORTED: [&str; 4] = ["1.0", "1.1", "1.2", "2.0"];
/// How far, in the file's units, two pieces of a chain count as meeting (the file's numbers are rounded).
const MEET: f64 = 0.01;
/// How far a computed clothoid's end may miss the file's End before the spiral is drawn as chords.
const SPIRAL_MEET: f64 = 0.05;
/// The spacing, in the file's units, of the points a spiral or an alignment's path is sampled at.
const STEP: f64 = 0.5;
/// The most points one clothoid or arc is sampled at (the TypeScript's MAX_SAMPLES): a longer one is not drawn finer.
const MAX_SAMPLES: f64 = 10_000_000.0;

/// A point in the file's units: x east, y north, z up.
#[derive(Clone, Copy, Debug)]
struct Pt3 {
    x: f64,
    y: f64,
    z: f64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum SegKind {
    Line,
    Curve,
    Spiral,
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum SpiralKind {
    Clothoid,
    Chord,
}

/// One alignment, parcel or plan feature segment: its geometry as the file gives it, resolved where it can be.
#[derive(Clone, Debug)]
struct Seg {
    kind: SegKind,
    start: Option<Pt3>,
    end: Option<Pt3>,
    center: Option<Pt3>,
    cw: bool,
    /// the file's staStart and length for the piece, when it gives them (a chain's stations test its joins)
    sta: Option<f64>,
    len: Option<f64>,
    /// a spiral's points: its clothoid when that meets the file's End, else its Start, PI and End as chords
    spiral: Option<SpiralKind>,
    path: Option<Vec<Pt3>>,
    /// how far its Start lies from the end of the piece before it (0 when they meet, or there is none)
    gap: f64,
}

/// An arc in the file's units: its centre, radius, start angle and sweep in degrees (counter-clockwise, positive).
#[derive(Clone, Copy, Debug)]
struct Arc {
    cx: f64,
    cy: f64,
    radius: f64,
    start_angle: f64,
    sweep_angle: f64,
}

/// A profile vertex: a PVI (len 0) or a vertical curve's PVI with its length, station and elevation in the file's units.
#[derive(Clone, Copy, Debug)]
struct Vertex {
    sta: f64,
    elev: f64,
    len: f64,
}

/// A line of the tree (a breakline, boundary, profile, or pipe): flat x, y, z triples.
#[derive(Clone, Debug)]
struct RLine {
    points: Vec<f64>,
    closed: bool,
    tag: &'static str,
}

struct RPart {
    name: String,
    /// the faces' corners, x, y, z triples one face after another, and where each face starts (one more at the end)
    xyz: Vec<f64>,
    starts: Vec<u32>,
}

struct RPoint {
    at: [f64; 3],
    tag: String,
}

/// A 2D object in millimetres: a line, an arc, or a polyline (a parcel's outline or a spiral's points).
enum Shape {
    Line { a: (f64, f64), b: (f64, f64) },
    Arc { center: (f64, f64), radius: f64, start_angle: f64, sweep_angle: f64 },
    Poly { points: Vec<(f64, f64)>, closed: bool },
}

struct Item {
    shape: Shape,
    group: String,
    tag: String,
}

struct Group {
    name: String,
    shapes: Vec<Item>,
    lines: Option<Vec<RLine>>,
}

/// The reader's state: what it has drawn so far, the warnings and the skipped counts (in the order they were first counted).
struct St {
    k: f64,
    warnings: Vec<String>,
    skipped: Vec<(String, f64)>,
    parts: Vec<RPart>,
    lines: Vec<RLine>,
    points: Vec<RPoint>,
    shapes: Vec<Item>,
    profile_lines: Vec<(String, Vec<RLine>)>,
    profile_index: HashMap<String, usize>,
    clothoids: f64,
    chord_spirals: f64,
    joins: f64,
    worst_join: f64,
    swapped_pis: f64,
    profiles: f64,
    circular: f64,
    ground_profiles: f64,
    profile_dropped: f64,
}

impl St {
    fn skip(&mut self, kind: &str, n: f64) {
        match self.skipped.iter_mut().find(|(k, _)| k == kind) {
            Some(slot) => slot.1 += n,
            None => self.skipped.push((kind.to_string(), n)),
        }
    }

    /// Adds profile lines to an alignment's group, in the order they are given (the TypeScript's onGroup).
    fn on_group(&mut self, name: &str, ls: Vec<RLine>) {
        if let Some(&i) = self.profile_index.get(name) {
            self.profile_lines[i].1.extend(ls);
            return;
        }
        self.profile_index.insert(name.to_string(), self.profile_lines.len());
        self.profile_lines.push((name.to_string(), ls));
    }
}

/// The local name of an element: its name without any namespace prefix ("gml:posList" is "posList").
fn local(name: &str) -> &str {
    match name.find(':') {
        Some(i) => &name[i + 1..],
        None => name,
    }
}

/// The child elements of `node` with this name, namespace prefix ignored.
fn kids<'a>(node: &'a XmlNode, name: &str) -> Vec<&'a XmlNode> {
    node.children.iter().filter(|c| local(&c.name) == name).collect()
}

fn kid<'a>(node: Option<&'a XmlNode>, name: &str) -> Option<&'a XmlNode> {
    node?.children.iter().find(|c| local(&c.name) == name)
}

/// Every element at or under `node` (document order, `node` included) with this name.
fn every<'a>(node: &'a XmlNode, name: &str) -> Vec<&'a XmlNode> {
    let mut out = Vec::new();
    let mut todo: Vec<&XmlNode> = vec![node];
    while let Some(next) = todo.pop() {
        if local(&next.name) == name {
            out.push(next);
        }
        for c in next.children.iter().rev() {
            todo.push(c);
        }
    }
    out
}

fn attr<'a>(node: &'a XmlNode, name: &str) -> Option<&'a str> {
    xml::attr(node, name)
}

/// The numbers in a text, in order; a token that is not a finite number is left out.
fn numbers_of(text: &str) -> Vec<f64> {
    let mut out = Vec::new();
    for s in js::split_ws_iter(text) {
        if s.is_empty() {
            continue;
        }
        let v = js::to_number(s);
        if v.is_finite() {
            out.push(v);
        }
    }
    out
}

/// A point's text, "northing easting elevation" as LandXML writes it (a missing elevation is 0).
fn point_of_text(text: &str) -> Option<Pt3> {
    let n = numbers_of(text);
    if n.len() < 2 {
        return None;
    }
    Some(Pt3 { x: n[1], y: n[0], z: n.get(2).copied().unwrap_or(0.0) })
}

/// A number attribute: INF (or INFINITY) is Infinity; None when it is absent or not a number.
fn number_attr(v: Option<&str>) -> Option<f64> {
    let v = v?;
    let t = js::trim(v);
    if t.is_empty() {
        return None;
    }
    let lower = t.to_ascii_lowercase();
    if lower == "inf" || lower == "+inf" || lower == "infinity" {
        return Some(f64::INFINITY);
    }
    let n = js::to_number(v);
    if n.is_finite() {
        Some(n)
    } else {
        None
    }
}

fn mod360(v: f64) -> f64 {
    ((v % 360.0) + 360.0) % 360.0
}

fn angle_of(p: Pt3, c: Pt3) -> f64 {
    (js::atan2(p.y - c.y, p.x - c.x) * 180.0) / PI
}

fn dist(a: Pt3, b: Pt3) -> f64 {
    js::hypot2(a.x - b.x, a.y - b.y)
}

/// The unit vector of an azimuth in degrees (clockwise from north, as LandXML's dir and dirStart attributes give it): x east, y north.
fn unit_of(az: f64) -> (f64, f64) {
    let r = (az * PI) / 180.0;
    (js::sin(r), js::cos(r))
}

fn is_true(v: Option<&str>) -> bool {
    matches!(v, Some("true") | Some("1"))
}

/// The version a file names: its LandXML namespace (LandXML-1.2 and so on), else its version attribute.
fn version_of(root: &XmlNode) -> String {
    let ns = attr(root, "xmlns").unwrap_or("");
    let mut from = 0;
    while let Some(p) = ns[from..].find("LandXML-") {
        let rest = &ns[from + p + "LandXML-".len()..];
        let bytes = rest.as_bytes();
        let d1 = bytes.iter().take_while(|b| b.is_ascii_digit()).count();
        if d1 > 0 && bytes.get(d1) == Some(&b'.') {
            let d2 = bytes[d1 + 1..].iter().take_while(|b| b.is_ascii_digit()).count();
            if d2 > 0 {
                return rest[..d1 + 1 + d2].to_string();
            }
        }
        from += p + 1;
    }
    attr(root, "version").unwrap_or("1.0").to_string()
}

/// The file's linear unit in millimetres, and its name; metres (with a warning) when the file names one Rodeo does not know.
fn units_of(root: &XmlNode, warnings: &mut Vec<String>) -> (f64, String) {
    let Some(units) = every(root, "Units").into_iter().next() else {
        warnings.push("the file has no Units: metres assumed".to_string());
        return (1000.0, "metre".to_string());
    };
    let metric = kid(Some(units), "Metric");
    let imperial = kid(Some(units), "Imperial");
    let el = metric.or(imperial);
    let default = if metric.is_some() { "meter" } else { "foot" };
    let label = el.and_then(|e| attr(e, "linearUnit")).unwrap_or(default).to_string();
    let mm = if metric.is_some() {
        match label.as_str() {
            "meter" => Some(1000.0),
            "millimeter" => Some(1.0),
            "centimeter" => Some(10.0),
            "kilometer" => Some(1_000_000.0),
            _ => None,
        }
    } else {
        match label.as_str() {
            "foot" | "international foot" => Some(304.8),
            "USSurveyFoot" => Some(1_200_000.0 / 3937.0),
            "inch" => Some(25.4),
            _ => None,
        }
    };
    match mm {
        Some(mm) => (mm, label),
        None => {
            warnings.push(format!("linear unit \"{label}\" is not one Rodeo knows: metres assumed"));
            (1000.0, "metre".to_string())
        }
    }
}

/// The coordinate system the file names, as a warning (LandXML 1.1 on names it; 1.0 may name none).
fn coordinate_system_warning(root: &XmlNode, warnings: &mut Vec<String>) {
    let Some(cs) = every(root, "CoordinateSystem").into_iter().next() else {
        warnings.push("the file names no coordinate system".to_string());
        return;
    };
    let epsg = match attr(cs, "epsgCode") {
        Some(c) if !c.is_empty() => format!(" (EPSG:{c})"),
        _ => String::new(),
    };
    let name = attr(cs, "name").unwrap_or("unnamed");
    warnings.push(format!("coordinate system {name}{epsg}, read as the file gives it"));
}

type Points = HashMap<String, Pt3>;

/// The first thing a segment's Start, End or Center element gives: its text's point, or the point it refers to by pntRef.
fn point_in(el: Option<&XmlNode>, by_id: &Points, by_name: &Points) -> Option<Pt3> {
    let el = el?;
    if let Some(at) = point_of_text(&el.text) {
        return Some(at);
    }
    let r = attr(el, "pntRef")?;
    by_id.get(r).or_else(|| by_name.get(r)).copied()
}

/// A PI's point: the schema's northing easting order, or with the first number as x (see the header of read.ts).
fn pi_in(el: Option<&XmlNode>, by_id: &Points, by_name: &Points, pi_first: bool) -> Option<Pt3> {
    if !pi_first {
        return point_in(el, by_id, by_name);
    }
    let el = el?;
    let n = numbers_of(&el.text);
    if n.len() < 2 {
        return point_in(Some(el), by_id, by_name);
    }
    Some(Pt3 { x: n[0], y: n[1], z: n.get(2).copied().unwrap_or(0.0) })
}

/// A tangent-form curve's start, end and centre, from its PI, radius and directions (or its length for the deflection).
/// None when it lacks them.
fn tangent_curve(
    pi: Pt3,
    radius: f64,
    cw: bool,
    dir_start: Option<f64>,
    dir_end: Option<f64>,
    length: Option<f64>,
) -> Option<(Pt3, Pt3, Pt3)> {
    // the deflection in degrees: from the arc length when the file gives one, else from the two directions
    let delta = if let Some(l) = length {
        Some((l / radius) * (180.0 / PI))
    } else if let (Some(ds), Some(de)) = (dir_start, dir_end) {
        Some(if cw { mod360(de - ds) } else { mod360(ds - de) })
    } else {
        None
    };
    let delta = delta?;
    if !(delta > 0.0 && delta < 180.0) {
        return None;
    }
    let mut ds = dir_start;
    let mut de = dir_end;
    if ds.is_none() {
        let d0 = de?;
        ds = Some(if cw { d0 - delta } else { d0 + delta });
    }
    let ds = ds?;
    if de.is_none() {
        de = Some(if cw { ds + delta } else { ds - delta });
    }
    let de = de?;
    let t = radius * js::tan((delta * PI) / 360.0);
    let us = unit_of(ds);
    let ue = unit_of(de);
    let start = Pt3 { x: pi.x - t * us.0, y: pi.y - t * us.1, z: pi.z };
    let end = Pt3 { x: pi.x + t * ue.0, y: pi.y + t * ue.1, z: pi.z };
    // the centre lies on the right of travel for a clockwise curve and on the left for a counter-clockwise one
    let n = if cw { (us.1, -us.0) } else { (-us.1, us.0) };
    let center = Pt3 { x: start.x + radius * n.0, y: start.y + radius * n.1, z: pi.z };
    Some((start, end, center))
}

/// A clothoid from `start` heading `head` (radians, counter-clockwise from east), `length` long, its curvature going
/// linearly from `ks` to `ke` (1 over the radius; negative for a clockwise curve), sampled every STEP.
fn clothoid_path(start: Pt3, head: f64, length: f64, ks: f64, ke: f64) -> Vec<Pt3> {
    let n = js::max(2.0, (length / STEP).ceil());
    let h = length / n;
    let mut out = vec![start];
    let mut x = start.x;
    let mut y = start.y;
    let mut i = 0.0;
    while i < n {
        let s = (i + 0.5) * h;
        let a = head + ks * s + ((ke - ks) * s * s) / (2.0 * length);
        x += h * js::cos(a);
        y += h * js::sin(a);
        out.push(Pt3 { x, y, z: start.z });
        i += 1.0;
    }
    out
}

/// A CoordGeom's segments in order, with the PI's order it was read in. A segment with no Start takes the previous
/// segment's End, as a chain of lines and curves does in the file; a tangent curve takes its Start and End from its PI.
fn segments_of(cg: &XmlNode, by_id: &Points, by_name: &Points, pi_first: bool) -> Vec<Seg> {
    let mut out = Vec::new();
    let mut prev: Option<Pt3> = None;
    for el in &cg.children {
        let kind = match local(&el.name) {
            "Line" => SegKind::Line,
            "Curve" => SegKind::Curve,
            "Spiral" => SegKind::Spiral,
            _ => continue,
        };
        let cw = attr(el, "rot") == Some("cw");
        let radius = number_attr(attr(el, "radius"));
        let length = number_attr(attr(el, "length"));
        let given_start = point_in(kid(Some(el), "Start"), by_id, by_name);
        let given_end = point_in(kid(Some(el), "End"), by_id, by_name);
        let given_center = point_in(kid(Some(el), "Center"), by_id, by_name);
        let pi = pi_in(kid(Some(el), "PI"), by_id, by_name, pi_first);
        let mut start = given_start.or(prev);
        let mut end = given_end;
        let mut center = given_center;
        let mut spiral = None;
        let mut path: Option<Vec<Pt3>> = None;
        match kind {
            SegKind::Line => {
                let dir = number_attr(attr(el, "dir"));
                if let (Some(s), None, Some(d), Some(l)) = (start, end, dir, length) {
                    let u = unit_of(d);
                    end = Some(Pt3 { x: s.x + l * u.0, y: s.y + l * u.1, z: s.z });
                }
            }
            SegKind::Curve => {
                if let (Some(p), Some(r)) = (pi, radius) {
                    if r > 0.0 && (given_start.is_none() || given_end.is_none() || given_center.is_none()) {
                        let tan = tangent_curve(p, r, cw, number_attr(attr(el, "dirStart")), number_attr(attr(el, "dirEnd")), length);
                        if let Some((ts, te, tc)) = tan {
                            if given_start.is_none() {
                                start = Some(ts);
                            }
                            if given_end.is_none() {
                                end = Some(te);
                            }
                            if given_center.is_none() {
                                center = Some(tc);
                            }
                        }
                    }
                }
            }
            SegKind::Spiral => {
                if let (Some(s), Some(p)) = (start, pi) {
                    // a spiral's heading at its Start is the direction of its PI (its tangent runs through the PI); its curvature
                    // runs from 1 over radiusStart to 1 over radiusEnd, clockwise curves negative
                    let rs = number_attr(attr(el, "radiusStart")).unwrap_or(f64::INFINITY);
                    let re = number_attr(attr(el, "radiusEnd")).unwrap_or(f64::INFINITY);
                    let sign = if cw { -1.0 } else { 1.0 };
                    let ks = if rs == f64::INFINITY { 0.0 } else { sign / rs };
                    let ke = if re == f64::INFINITY { 0.0 } else { sign / re };
                    let head = js::atan2(p.y - s.y, p.x - s.x);
                    if let Some(total) = length {
                        if total > 0.0 && (total / STEP).ceil() <= MAX_SAMPLES {
                            let pts = clothoid_path(s, head, total, ks, ke);
                            let last = pts[pts.len() - 1];
                            let meets = match given_end {
                                None => true,
                                Some(e) => dist(last, e) <= SPIRAL_MEET,
                            };
                            if meets {
                                path = Some(pts);
                                spiral = Some(SpiralKind::Clothoid);
                            }
                        }
                    }
                    if path.is_none() {
                        if let Some(e) = end {
                            path = Some(vec![s, p, e]);
                            spiral = Some(SpiralKind::Chord);
                        }
                    }
                }
            }
        }
        let gap = match (start, prev) {
            (Some(s), Some(p)) => dist(s, p),
            _ => 0.0,
        };
        out.push(Seg {
            kind,
            start,
            end,
            center,
            cw,
            sta: number_attr(attr(el, "staStart")),
            len: length,
            spiral,
            path,
            gap,
        });
        prev = end.or(prev);
    }
    out
}

/// The PI order (first number as x or not) under which a CoordGeom's pieces meet their stations best; the schema's order
/// unless the other one fits clearly better.
fn pi_order_of(cg: &XmlNode, by_id: &Points, by_name: &Points) -> bool {
    let score = |pi_first: bool| -> f64 {
        let segs = segments_of(cg, by_id, by_name, pi_first);
        let mut err = 0.0;
        for i in 1..segs.len() {
            let a = &segs[i - 1];
            let b = &segs[i];
            let (Some(ae), Some(bs), Some(asta), Some(alen), Some(bsta)) = (a.end, b.start, a.sta, a.len, b.sta) else {
                continue;
            };
            err += (dist(ae, bs) - (bsta - (asta + alen))).abs();
        }
        err
    };
    let schema = score(false);
    let swapped = score(true);
    schema > MEET * 10.0 && swapped + MEET < schema
}

/// Points along an arc, `n` of them including both ends (n is a JavaScript count: NaN gives none).
fn arc_points(arc: &Arc, n: f64) -> Vec<Pt3> {
    let mut out = Vec::new();
    let mut i = 0.0;
    while i < n {
        let a = ((arc.start_angle + (arc.sweep_angle * i) / (n - 1.0)) * PI) / 180.0;
        out.push(Pt3 { x: arc.cx + arc.radius * js::cos(a), y: arc.cy + arc.radius * js::sin(a), z: 0.0 });
        i += 1.0;
    }
    out
}

/// A segment list's path: its points in order (lines, arcs sampled finely, spirals' clothoids) and the distance along it to each point.
fn path_of(segs: &[Seg]) -> (Vec<Pt3>, Vec<f64>) {
    let mut pts: Vec<Pt3> = Vec::new();
    for seg in segs {
        let piece: Option<Vec<Pt3>> = match seg.kind {
            SegKind::Line => match (seg.start, seg.end) {
                (Some(s), Some(e)) => Some(vec![s, e]),
                _ => None,
            },
            SegKind::Spiral => seg.path.clone(),
            SegKind::Curve => arc_of(seg).map(|arc| {
                let raw = (arc.radius * arc.sweep_angle.abs() * PI) / 180.0 / STEP;
                arc_points(&arc, js::min(MAX_SAMPLES, js::max(2.0, raw.ceil() + 1.0)))
            }),
        };
        if let Some(piece) = piece {
            for p in piece {
                let keep = match pts.last() {
                    None => true,
                    Some(last) => dist(p, *last) > 0.0,
                };
                if keep {
                    pts.push(p);
                }
            }
        }
    }
    let mut cum = vec![0.0];
    for i in 1..pts.len() {
        let v = cum[i - 1] + dist(pts[i - 1], pts[i]);
        cum.push(v);
    }
    (pts, cum)
}

/// The point a distance along a path lies at (clamped to its ends). The path has points.
fn point_at(pts: &[Pt3], cum: &[f64], d: f64) -> Pt3 {
    let total = cum.last().copied().unwrap_or(f64::NAN);
    if d <= 0.0 {
        return pts[0];
    }
    if d >= total {
        return pts[pts.len() - 1];
    }
    let mut lo = 0;
    let mut hi = cum.len() - 1;
    while hi - lo > 1 {
        let mid = (lo + hi) / 2;
        if cum[mid] <= d {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    let span = cum[hi] - cum[lo];
    let f = if span > 0.0 { (d - cum[lo]) / span } else { 0.0 };
    Pt3 {
        x: pts[lo].x + f * (pts[hi].x - pts[lo].x),
        y: pts[lo].y + f * (pts[hi].y - pts[lo].y),
        z: pts[lo].z,
    }
}

/// The elevation at a station on a profile: the grade lines between its vertices, and inside a vertical curve (its
/// length centred on its PVI) the parabola through its two grades. A circular vertical curve is drawn as a parabola
/// of the same length. The grades `g` are one fewer than the vertices.
fn elev_at(v: &[Vertex], g: &[f64], sta: f64) -> f64 {
    let n = v.len();
    for i in 0..n {
        let l = v[i].len;
        if l <= 0.0 || sta < v[i].sta - l / 2.0 || sta > v[i].sta + l / 2.0 {
            continue;
        }
        let g1 = if i > 0 { g[i - 1] } else { g[i] };
        let g2 = if i < n - 1 { g[i] } else { g[i - 1] };
        let x = sta - v[i].sta;
        return v[i].elev + g1 * x + ((g2 - g1) * (x + l / 2.0) * (x + l / 2.0)) / (2.0 * l);
    }
    if n == 1 {
        return v[0].elev;
    }
    if sta <= v[0].sta {
        return v[0].elev + g[0] * (sta - v[0].sta);
    }
    if sta >= v[n - 1].sta {
        return v[n - 1].elev + g[n - 2] * (sta - v[n - 1].sta);
    }
    let mut j = 0;
    while j + 2 < n && v[j + 1].sta <= sta {
        j += 1;
    }
    v[j].elev + g[j] * (sta - v[j].sta)
}

/// A ProfAlign's vertices in station order (a vertex out of order is dropped and counted), with the count of circular curves.
fn vertices_of(pa: &XmlNode) -> (Vec<Vertex>, f64, f64) {
    let mut vertices: Vec<Vertex> = Vec::new();
    let mut dropped = 0.0;
    let mut circular = 0.0;
    for el in &pa.children {
        let kind = local(&el.name);
        if kind != "PVI" && kind != "ParaCurve" && kind != "CircCurve" {
            continue;
        }
        let n = numbers_of(&el.text);
        if n.len() < 2 {
            continue;
        }
        if kind == "CircCurve" {
            circular += 1.0;
        }
        let len = if kind == "PVI" { 0.0 } else { number_attr(attr(el, "length")).unwrap_or(0.0) };
        if let Some(last) = vertices.last() {
            if n[0] <= last.sta {
                dropped += 1.0;
                continue;
            }
        }
        vertices.push(Vertex { sta: n[0], elev: n[1], len });
    }
    (vertices, dropped, circular)
}

/// A LandXML line list (Breakline or Boundary): its PntList3D (north, east, elevation triples) or PntList2D, as flat x, y, z.
fn line_points_of(el: &XmlNode) -> Option<Vec<f64>> {
    let three = kid(Some(el), "PntList3D");
    let list = three.or_else(|| kid(Some(el), "PntList2D"))?;
    let n = numbers_of(&list.text);
    let step = if three.is_some() { 3 } else { 2 };
    let mut out = Vec::new();
    let mut i = 0;
    while i + step - 1 < n.len() {
        out.push(n[i + 1]);
        out.push(n[i]);
        out.push(if three.is_some() { n[i + 2] } else { 0.0 });
        i += step;
    }
    if out.len() >= 6 {
        Some(out)
    } else {
        None
    }
}

/// Whether a flat x, y, z line returns to its first point (a boundary's outline).
fn closed_line(pts: &[f64]) -> bool {
    let len = pts.len();
    if len < 12 {
        return false;
    }
    let last = len - 3;
    pts[0] == pts[last] && pts[1] == pts[last + 1] && pts[2] == pts[last + 2]
}

fn arc_of(seg: &Seg) -> Option<Arc> {
    let (start, end, center) = (seg.start?, seg.end?, seg.center?);
    let radius = js::hypot2(start.x - center.x, start.y - center.y);
    if !(radius > 0.0) {
        return None;
    }
    let a0 = angle_of(start, center);
    let a1 = angle_of(end, center);
    let mut sweep = if seg.cw { mod360(a0 - a1) } else { mod360(a1 - a0) };
    let start_angle = mod360(if seg.cw { a1 } else { a0 });
    if sweep == 0.0 {
        sweep = 360.0;
    }
    Some(Arc { cx: center.x, cy: center.y, radius, start_angle, sweep_angle: sweep })
}

/// The points a segment runs through, for a parcel's outline: its ends, or sampled along a curve (a spiral's points).
fn outline_of(seg: &Seg) -> Option<Vec<Pt3>> {
    match seg.kind {
        SegKind::Spiral => seg.path.clone(),
        SegKind::Line => match (seg.start, seg.end) {
            (Some(s), Some(e)) => Some(vec![s, e]),
            _ => None,
        },
        SegKind::Curve => {
            let arc = arc_of(seg)?;
            let n = js::max(2.0, (arc.sweep_angle.abs() / 5.0).ceil() + 1.0);
            Some(arc_points(&arc, n))
        }
    }
}

/// The millimetres of a point in the file's units.
fn to_mm(p: Pt3, k: f64) -> (f64, f64) {
    (p.x * k, p.y * k)
}

/// Draws a segment list as 2D objects in millimetres, counting what it skips and the spirals it draws.
fn draw_segments(st: &mut St, segs: &[Seg], group: &str, tag: &str) {
    let k = st.k;
    for seg in segs {
        match seg.kind {
            SegKind::Line => match (seg.start, seg.end) {
                (Some(s), Some(e)) => st.shapes.push(Item {
                    shape: Shape::Line { a: to_mm(s, k), b: to_mm(e, k) },
                    group: group.to_string(),
                    tag: tag.to_string(),
                }),
                _ => st.skip("line with no coordinates", 1.0),
            },
            SegKind::Curve => match arc_of(seg) {
                Some(arc) => st.shapes.push(Item {
                    shape: Shape::Arc {
                        center: to_mm(Pt3 { x: arc.cx, y: arc.cy, z: 0.0 }, k),
                        radius: arc.radius * k,
                        start_angle: arc.start_angle,
                        sweep_angle: arc.sweep_angle,
                    },
                    group: group.to_string(),
                    tag: tag.to_string(),
                }),
                None => st.skip("curve with no Start, Center or End", 1.0),
            },
            SegKind::Spiral => match outline_of(seg) {
                Some(pts) => {
                    let points = pts.iter().map(|p| to_mm(*p, k)).collect();
                    st.shapes.push(Item { shape: Shape::Poly { points, closed: false }, group: group.to_string(), tag: tag.to_string() });
                    if seg.spiral == Some(SpiralKind::Clothoid) {
                        st.clothoids += 1.0;
                    } else {
                        st.chord_spirals += 1.0;
                    }
                }
                None => st.skip("spiral with no Start, PI or End", 1.0),
            },
        }
    }
}

/// Reads a LandXML file (any version Rodeo reads) into the MeshFile's Value in the file's units: parts for the TIN and grid
/// surfaces, the tree's lines and points (breaklines, boundaries, profiles, pipes), and 2D shapes in millimetres for
/// alignments, parcels and plan features. Errors for a file whose root is not LandXML or whose version is not one of
/// 1.0, 1.1, 1.2 and 2.0 (the TypeScript's messages).
pub fn read_landxml(text: &str) -> Result<Value, String> {
    let root = xml::parse_xml(text)?;
    if local(&root.name) != "LandXML" {
        return Err("it isn't a LandXML file: its root element is not LandXML".to_string());
    }
    let version = version_of(&root);
    if !SUPPORTED.contains(&version.as_str()) {
        return Err(format!("LandXML version {version} is not one Rodeo reads (1.0, 1.1, 1.2 and 2.0)"));
    }

    let mut warnings = vec![format!("LandXML {version}")];
    let (k, label) = units_of(&root, &mut warnings);
    warnings.push(format!("linear unit {label} (1 unit = {} mm)", js::num_to_string(k)));
    coordinate_system_warning(&root, &mut warnings);

    let mut st = St {
        k,
        warnings,
        skipped: Vec::new(),
        parts: Vec::new(),
        lines: Vec::new(),
        points: Vec::new(),
        shapes: Vec::new(),
        profile_lines: Vec::new(),
        profile_index: HashMap::new(),
        clothoids: 0.0,
        chord_spirals: 0.0,
        joins: 0.0,
        worst_join: 0.0,
        swapped_pis: 0.0,
        profiles: 0.0,
        circular: 0.0,
        ground_profiles: 0.0,
        profile_dropped: 0.0,
    };

    // Points named anywhere in the file: P ids (in Pnts) and CgPoint oIDs by id, CgPoint names by name.
    let mut by_id: Points = HashMap::new();
    let mut by_name: Points = HashMap::new();
    for p in every(&root, "P") {
        if let (Some(pt), Some(id)) = (point_of_text(&p.text), attr(p, "id")) {
            by_id.entry(id.to_string()).or_insert(pt);
        }
    }

    // Survey points: each CgPoint is a tree point, tagged with its code (the class it comes in).
    for c in every(&root, "CgPoint") {
        let Some(pt) = point_of_text(&c.text) else {
            st.skip("survey point with no coordinates", 1.0);
            continue;
        };
        if let Some(oid) = attr(c, "oID") {
            by_id.entry(oid.to_string()).or_insert(pt);
        }
        if let Some(name) = attr(c, "name") {
            by_name.entry(name.to_string()).or_insert(pt);
        }
        st.points.push(RPoint { at: [pt.x, pt.y, pt.z], tag: attr(c, "code").unwrap_or("CgPoint").to_string() });
    }

    // TIN and grid surfaces: one part each, its Breaklines and Boundaries as lines.
    for (index, surf) in every(&root, "Surface").into_iter().enumerate() {
        let name = match attr(surf, "name") {
            Some(n) => n.to_string(),
            None => format!("Surface {}", index + 1),
        };
        // Breaklines and boundaries are read from the whole surface: some files hold them beside the Definition.
        for b in every(surf, "Breakline") {
            if let Some(points) = line_points_of(b) {
                st.lines.push(RLine { points, closed: false, tag: "Breakline" });
            }
        }
        for b in every(surf, "Boundary") {
            if let Some(points) = line_points_of(b) {
                let closed = closed_line(&points);
                st.lines.push(RLine { points, closed, tag: "Boundary" });
            }
        }
        let Some(def) = kid(Some(surf), "Definition") else {
            st.warnings.push(format!("surface {name} has no definition"));
            continue;
        };
        // a TIN's faces are three points, a grid's four (its quads, split into two triangles each)
        let raw = attr(def, "surfType").unwrap_or("TIN");
        let surf_type = raw.to_uppercase();
        if surf_type != "TIN" && surf_type != "GRID" {
            st.skip(&format!("{raw} surface"), 1.0);
            continue;
        }
        let corners = if surf_type == "GRID" { 4 } else { 3 };
        let mut own: Points = HashMap::new();
        for p in every(def, "P") {
            if let (Some(pt), Some(id)) = (point_of_text(&p.text), attr(p, "id")) {
                own.insert(id.to_string(), pt);
            }
        }
        let mut xyz: Vec<f64> = Vec::new();
        let mut starts: Vec<u32> = vec![0];
        for f in every(def, "F") {
            if is_true(attr(f, "i")) {
                st.skip("invisible face", 1.0);
                continue;
            }
            let t = js::trim(&f.text);
            let ids: Vec<&str> = if t.is_empty() { vec![""] } else { js::split_ws_iter(t).collect() };
            if ids.len() != corners {
                st.skip(if corners == 4 { "face that is not a quad" } else { "face that is not a triangle" }, 1.0);
                continue;
            }
            let pts: Vec<Option<Pt3>> = ids.iter().map(|id| own.get(*id).copied()).collect();
            if pts.iter().any(|c| c.is_none()) {
                st.skip("face with an unknown point", 1.0);
                continue;
            }
            // the corners straight into xyz: a triangle, or a quad as its two triangles (0 1 2, then 0 2 3)
            let mut put = |c: Option<Pt3>| {
                if let Some(c) = c {
                    xyz.extend_from_slice(&[c.x, c.y, c.z]);
                }
            };
            put(pts[0]);
            put(pts[1]);
            put(pts[2]);
            if corners != 3 {
                put(pts[0]);
                put(pts[2]);
                put(pts[3]);
            }
            starts.push(xyz.len() as u32);
        }
        if starts.len() > 1 {
            st.parts.push(RPart { name, xyz, starts });
        } else {
            st.warnings.push(format!("surface {name} has no faces"));
        }
    }

    // Alignments: lines and arcs as shapes, spirals as clothoids (or chords), and their design profile as 3D lines.
    for al in every(&root, "Alignment") {
        let name = attr(al, "name").unwrap_or("Alignment").to_string();
        let mut segs: Vec<Seg> = Vec::new();
        for cg in kids(al, "CoordGeom") {
            let pi_first = pi_order_of(cg, &by_id, &by_name);
            if pi_first {
                st.swapped_pis += 1.0;
            }
            let own = segments_of(cg, &by_id, &by_name, pi_first);
            for s in &own {
                if s.gap > MEET {
                    st.joins += 1.0;
                    st.worst_join = js::max(st.worst_join, s.gap);
                }
            }
            draw_segments(&mut st, &own, &name, "Alignment");
            segs.extend(own);
        }
        // the profiles, along this alignment's path from its staStart
        let sta0 = number_attr(attr(al, "staStart")).unwrap_or(0.0);
        let (path_pts, cum) = path_of(&segs);
        let total = cum.last().copied().unwrap_or(0.0);
        if path_pts.is_empty() || total <= 0.0 {
            continue;
        }
        for pr in every(al, "Profile") {
            for pa in kids(pr, "ProfAlign") {
                let (vertices, dropped, circ) = vertices_of(pa);
                st.profile_dropped += dropped;
                st.circular += circ;
                if vertices.len() < 2 {
                    continue;
                }
                let n = vertices.len();
                let g: Vec<f64> = (0..n - 1).map(|i| (vertices[i + 1].elev - vertices[i].elev) / (vertices[i + 1].sta - vertices[i].sta)).collect();
                let from = js::max(vertices[0].sta, sta0);
                let to = js::min(vertices[n - 1].sta, sta0 + total);
                if to <= from {
                    continue;
                }
                // a sample every metre (at least), with the ends of each vertical curve in it
                let step = js::max((to - from) / 3000.0, 1000.0 / k);
                let mut stations: Vec<f64> = Vec::new();
                let mut s = from;
                while s <= to {
                    stations.push(s);
                    let next = s + step;
                    if next == s {
                        break;
                    }
                    s = next;
                }
                for v in &vertices {
                    if v.len > 0.0 {
                        for s in [v.sta - v.len / 2.0, v.sta + v.len / 2.0] {
                            if s > from && s < to {
                                stations.push(s);
                            }
                        }
                    }
                }
                stations.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
                let mut flat: Vec<f64> = Vec::new();
                for s in stations {
                    let p = point_at(&path_pts, &cum, s - sta0);
                    flat.push(p.x);
                    flat.push(p.y);
                    flat.push(elev_at(&vertices, &g, s));
                }
                if flat.len() >= 6 {
                    st.on_group(&name, vec![RLine { points: flat, closed: false, tag: "Profile" }]);
                }
                st.profiles += 1.0;
            }
            for ps in kids(pr, "ProfSurf") {
                let n = numbers_of(kid(Some(ps), "PntList2D").map_or("", |e| e.text.as_str()));
                let mut flat: Vec<f64> = Vec::new();
                let mut i = 0;
                while i + 1 < n.len() {
                    let s = n[i];
                    if !(s < sta0 || s > sta0 + total) {
                        let p = point_at(&path_pts, &cum, s - sta0);
                        flat.push(p.x);
                        flat.push(p.y);
                        flat.push(n[i + 1]);
                    }
                    i += 2;
                }
                if flat.len() >= 6 {
                    st.on_group(&name, vec![RLine { points: flat, closed: false, tag: "ProfSurf" }]);
                    st.ground_profiles += 1.0;
                }
            }
        }
    }
    let k = st.k;
    if st.clothoids > 0.0 {
        st.warnings.push(format!("{} spiral(s) drawn as clothoids, integrated from their Start and PI and their radii", js::num_to_string(st.clothoids)));
    }
    if st.chord_spirals > 0.0 {
        st.warnings.push(format!(
            "{} spiral(s) whose computed end misses the file's End, drawn as straight lines through Start, PI and End",
            js::num_to_string(st.chord_spirals)
        ));
    }
    if st.swapped_pis > 0.0 {
        st.warnings.push(format!(
            "{} alignment(s) read with the PI's first number as x: their pieces meet their stations that way, not in the schema's northing easting order",
            js::num_to_string(st.swapped_pis)
        ));
    }
    if st.joins > 0.0 {
        let m = (st.worst_join * k) / 1000.0;
        st.warnings.push(format!(
            "{} join(s) where a piece's start does not meet the piece before (largest {} units, {} m): the file has no element between them, so nothing is drawn across the gap",
            js::num_to_string(st.joins),
            to_locale_en(st.worst_join, 3),
            to_locale_en(m, 1)
        ));
    }
    if st.profiles > 0.0 {
        st.warnings.push(format!(
            "{} vertical profile(s) drawn as 3D lines along their alignment ({} circular vertical curve(s) drawn as parabolas of the same length)",
            js::num_to_string(st.profiles),
            js::num_to_string(st.circular)
        ));
    }
    if st.ground_profiles > 0.0 {
        st.warnings.push(format!("{} ground profile(s) drawn as 3D lines along their alignment", js::num_to_string(st.ground_profiles)));
    }
    if st.profile_dropped > 0.0 {
        st.warnings.push(format!("{} profile vertex/vertices out of station order, left out", js::num_to_string(st.profile_dropped)));
    }

    // Plan features: their lines and arcs, tagged with the feature's code.
    for pf in every(&root, "PlanFeature") {
        let name = attr(pf, "name").unwrap_or("PlanFeature").to_string();
        let code = attr(pf, "code").unwrap_or("PlanFeature").to_string();
        for cg in kids(pf, "CoordGeom") {
            let segs = segments_of(cg, &by_id, &by_name, false);
            draw_segments(&mut st, &segs, &name, &code);
        }
    }

    // Parcels: each boundary as one closed polyline (its curves sampled).
    for pa in every(&root, "Parcel") {
        let name = attr(pa, "name").unwrap_or("Parcel").to_string();
        let mut outline: Vec<Pt3> = Vec::new();
        for cg in kids(pa, "CoordGeom") {
            for seg in segments_of(cg, &by_id, &by_name, false) {
                let Some(pts) = outline_of(&seg) else {
                    st.skip("parcel segment with no coordinates", 1.0);
                    continue;
                };
                for p in pts {
                    let keep = match outline.last() {
                        None => true,
                        Some(last) => last.x != p.x || last.y != p.y,
                    };
                    if keep {
                        outline.push(p);
                    }
                }
            }
        }
        if let (Some(first), Some(last)) = (outline.first().copied(), outline.last().copied()) {
            if outline.len() > 1 && first.x == last.x && first.y == last.y {
                outline.pop();
            }
        }
        if outline.len() >= 3 {
            let points = outline.iter().map(|p| to_mm(*p, k)).collect();
            st.shapes.push(Item { shape: Shape::Poly { points, closed: true }, group: name, tag: "Parcel".to_string() });
        } else {
            st.skip("parcel with no outline", 1.0);
        }
    }

    // Pipe networks: each structure a point at its centre (at its sump), each pipe a line between its two structures
    // at the inverts the structures give it. Diameters and names have no place in the tree's nodes yet (see the report).
    for pn in every(&root, "PipeNetwork") {
        let mut structs: HashMap<String, (Pt3, HashMap<String, f64>)> = HashMap::new();
        for stc in every(pn, "Struct") {
            let Some(c) = point_of_text(kid(Some(stc), "Center").map_or("", |e| e.text.as_str())) else {
                st.skip("structure with no centre", 1.0);
                continue;
            };
            let sump = number_attr(attr(stc, "elevSump")).or_else(|| number_attr(attr(stc, "elevRim"))).unwrap_or(0.0);
            let at = Pt3 { x: c.x, y: c.y, z: sump };
            let mut inverts: HashMap<String, f64> = HashMap::new();
            for inv in kids(stc, "Invert") {
                let e = number_attr(attr(inv, "elev"));
                if let (Some(rp), Some(ev)) = (attr(inv, "refPipe"), e) {
                    inverts.insert(rp.to_string(), ev);
                }
            }
            st.points.push(RPoint { at: [at.x, at.y, at.z], tag: "Structure".to_string() });
            if let Some(name) = attr(stc, "name") {
                structs.insert(name.to_string(), (at, inverts));
            }
        }
        for pipe in every(pn, "Pipe") {
            let a = structs.get(attr(pipe, "refStart").unwrap_or(""));
            let b = structs.get(attr(pipe, "refEnd").unwrap_or(""));
            let (Some(a), Some(b)) = (a, b) else {
                st.skip("pipe with no structure at an end", 1.0);
                continue;
            };
            let pname = attr(pipe, "name").unwrap_or("");
            let za = a.1.get(pname).copied().unwrap_or(a.0.z);
            let zb = b.1.get(pname).copied().unwrap_or(b.0.z);
            st.lines.push(RLine { points: vec![a.0.x, a.0.y, za, b.0.x, b.0.y, zb], closed: false, tag: "Pipe" });
        }
        st.warnings.push(format!(
            "pipe network {}: {} structure(s), {} pipe(s) drawn",
            attr(pn, "name").unwrap_or("unnamed"),
            every(pn, "Struct").len(),
            every(pn, "Pipe").len()
        ));
    }

    let sections = every(&root, "CrossSect").len();
    if sections > 0 {
        st.warnings.push(format!("{sections} cross-section(s): logged, not drawn"));
    }

    // Surveys, monuments, applications, projects and features: read as text into the warnings, not drawn.
    for a in kids(&root, "Application") {
        let text = format!("application {} {}", attr(a, "name").unwrap_or("unnamed"), attr(a, "version").unwrap_or(""));
        st.warnings.push(js::trim(&text).to_string());
    }
    for p in kids(&root, "Project") {
        st.warnings.push(format!("project {}", attr(p, "name").unwrap_or("unnamed")));
    }
    for f in kids(&root, "Feature") {
        let code = match attr(f, "code") {
            Some(c) => format!(" (code {c})"),
            None => String::new(),
        };
        st.warnings.push(format!("feature {}{}", attr(f, "name").unwrap_or("unnamed"), code));
    }
    let surveys = every(&root, "Survey");
    if !surveys.is_empty() {
        st.skip("survey", surveys.len() as f64);
        for sv in surveys {
            let hdr = kid(Some(sv), "SurveyHeader");
            let raw = every(sv, "RawObservation").len();
            let inst: Vec<&str> = every(sv, "Instrument").into_iter().map(|i| attr(i, "name").unwrap_or("unnamed")).collect();
            let head = match hdr.and_then(|h| attr(h, "name")) {
                Some(n) if !n.is_empty() => format!(" {n}"),
                _ => String::new(),
            };
            let shown = if inst.is_empty() { String::new() } else { format!(" ({})", inst[..inst.len().min(5)].join(", ")) };
            st.warnings.push(format!("survey{head}: {raw} raw observation(s), {} instrument(s){shown}, not drawn", inst.len()));
        }
    }
    let monuments = every(&root, "Monument");
    if !monuments.is_empty() {
        let names: Vec<&str> = monuments.iter().map(|m| attr(m, "name").unwrap_or("unnamed")).collect();
        let more = if names.len() > 8 { ", ..." } else { "" };
        st.warnings.push(format!("{} monument(s): {}{more}, not drawn", monuments.len(), names[..names.len().min(8)].join(", ")));
    }

    // Where the model lies: the lower-left corner over every part, line, point and shape, in metres.
    let mut min_x = f64::INFINITY;
    let mut min_y = f64::INFINITY;
    let mut max_x = f64::NEG_INFINITY;
    let mut max_y = f64::NEG_INFINITY;
    let mut see = |x: f64, y: f64| {
        min_x = js::min(min_x, x);
        min_y = js::min(min_y, y);
        max_x = js::max(max_x, x);
        max_y = js::max(max_y, y);
    };
    for p in &st.parts {
        for c in p.xyz.chunks_exact(3) {
            see(c[0], c[1]);
        }
    }
    for l in st.lines.iter().chain(st.profile_lines.iter().flat_map(|(_, ls)| ls.iter())) {
        for c in l.points.chunks_exact(3) {
            see(c[0], c[1]);
        }
    }
    for p in &st.points {
        see(p.at[0], p.at[1]);
    }
    for item in &st.shapes {
        for (x, y) in shape_ends(&item.shape) {
            see(x / k, y / k);
        }
    }
    if min_x != f64::INFINITY {
        let m = k / 1000.0;
        let low_e = min_x * m;
        let low_n = min_y * m;
        let extent = format!(
            "{} m east by {} m north",
            to_locale_en((max_x - min_x) * m, 1),
            to_locale_en((max_y - min_y) * m, 1)
        );
        st.warnings.push(format!(
            "extent {extent}; lower-left corner at E {} m, N {} m",
            to_locale_en(low_e, 3),
            to_locale_en(low_n, 3)
        ));
        if low_e.abs() >= 10000.0 || low_n.abs() >= 10000.0 {
            st.warnings.push(format!(
                "survey coordinates are large: the file's own origin is far from zero. The reader keeps them; the import moves the model's middle to the origin (nearOrigin in mesh.ts). The lower-left corner alone would shift by E {} m and N {} m",
                to_locale_en(-low_e, 3),
                to_locale_en(-low_n, 3)
            ));
        }
    }

    Ok(assemble(st, k))
}

/// Every point a shape holds, for the bounds (an arc's centre; a line's and polyline's points).
fn shape_ends(shape: &Shape) -> Vec<(f64, f64)> {
    match shape {
        Shape::Line { a, b } => vec![*a, *b],
        Shape::Poly { points, .. } => points.clone(),
        Shape::Arc { center, .. } => vec![*center],
    }
}

fn xy(p: (f64, f64)) -> Value {
    Obj::new().set("x", p.0).set("y", p.1).into()
}

fn shape_value(shape: &Shape) -> Value {
    match shape {
        Shape::Line { a, b } => Obj::new().set("kind", "line").set("a", xy(*a)).set("b", xy(*b)).into(),
        Shape::Arc { center, radius, start_angle, sweep_angle } => Obj::new()
            .set("kind", "arc")
            .set("center", xy(*center))
            .set("radius", *radius)
            .set("startAngle", *start_angle)
            .set("sweepAngle", *sweep_angle)
            .into(),
        Shape::Poly { points, closed } => Obj::new()
            .set("kind", "polyline")
            .set("points", Value::Arr(points.iter().map(|p| xy(*p)).collect()))
            .set("closed", *closed)
            .into(),
    }
}

fn item_value(item: &Item) -> Value {
    Obj::new()
        .set("shape", shape_value(&item.shape))
        .set("group", item.group.as_str())
        .set("tag", item.tag.as_str())
        .into()
}

fn line_value(l: &RLine) -> Value {
    Obj::new().set("points", l.points.clone()).set("closed", l.closed).set("tag", l.tag).into()
}

fn part_value(p: RPart) -> Value {
    Obj::new().set("name", p.name.as_str()).set("xyz", Value::F64s(p.xyz)).set("starts", Value::U32s(p.starts)).set("tag", "Surface").into()
}

fn point_value(p: &RPoint) -> Value {
    Obj::new().set("at", p.at.to_vec()).set("tag", p.tag.as_str()).into()
}

/// The MeshFile the TypeScript returns: parts and the rest in the same key order; the tree holds the lines, points and
/// alignments' groups when there are any, else the shapes sit at the top.
fn assemble(st: St, k: f64) -> Value {
    let skipped = st.skipped.iter().fold(Obj::new(), |o, (key, n)| o.set(key, *n));
    let frame = Obj::new().set("mm", k).set("yUp", false);
    let warnings: Vec<String> = st.warnings.clone();
    let parts_value = Value::Arr(st.parts.into_iter().map(part_value).collect());
    let mut out = Obj::new()
        .set("parts", Value::Arr(Vec::new()))
        .set("skipped", skipped)
        .set("frame", frame)
        .set("warnings", warnings);
    if !st.lines.is_empty() || !st.points.is_empty() || !st.profile_lines.is_empty() {
        // the import takes a tree's 2D objects from its nodes, not from the file: each alignment's, parcel's and
        // plan feature's in a group named after it, as the flat path groups them; a profile's lines sit in its alignment's group
        let mut groups: Vec<Group> = Vec::new();
        let mut index: HashMap<String, usize> = HashMap::new();
        let mut group_of = |groups: &mut Vec<Group>, name: &str| -> usize {
            if let Some(&i) = index.get(name) {
                return i;
            }
            index.insert(name.to_string(), groups.len());
            groups.push(Group { name: name.to_string(), shapes: Vec::new(), lines: None });
            groups.len() - 1
        };
        for item in st.shapes {
            let i = group_of(&mut groups, &item.group);
            groups[i].shapes.push(item);
        }
        for (name, ls) in st.profile_lines {
            let i = group_of(&mut groups, &name);
            groups[i].lines = Some(ls);
        }
        let group_values: Vec<Value> = groups
            .iter()
            .map(|g| {
                Obj::new()
                    .set("name", g.name.as_str())
                    .set("parts", Value::Arr(Vec::new()))
                    .set("groups", Value::Arr(Vec::new()))
                    .set("instances", Value::Arr(Vec::new()))
                    .set("shapes", Value::Arr(g.shapes.iter().map(item_value).collect()))
                    .set_opt("lines", g.lines.as_ref().map(|ls| Value::Arr(ls.iter().map(line_value).collect())))
                    .into()
            })
            .collect();
        let mut top = Obj::new()
            .set("parts", parts_value)
            .set("groups", Value::Arr(group_values))
            .set("instances", Value::Arr(Vec::new()));
        if !st.lines.is_empty() {
            top = top.set("lines", Value::Arr(st.lines.iter().map(line_value).collect()));
        }
        if !st.points.is_empty() {
            top = top.set("points", Value::Arr(st.points.iter().map(point_value).collect()));
        }
        let tree = Obj::new().set("symbols", Value::Arr(Vec::new())).set("top", top);
        out = out.set("tree", tree);
    } else {
        out = out.set("parts", parts_value);
        if !st.shapes.is_empty() {
            out = out.set("shapes", Value::Arr(st.shapes.iter().map(item_value).collect()));
        }
    }
    out.into()
}
