//! The DXF writer's geometry pieces, step for step as write.ts, dxf3d.ts, dxfHatch.ts and dxfModern.ts have them: aciOf,
//! weightOf, ellipseFrame, rgbOf, xyBoundsOf, polyMeshOf, solidFill, roundRectLoop, fillLoops (with ringsOf),
//! smoothSpline (with cubicControls' solver), patternLineOf and dxfGradientOf. Each takes what the TypeScript reads
//! from the document as plain values (a colour as its CSS text), so none of them asks the document anything.

use crate::dxf_write::tables::aci_color;
use rodeo_format::js;
use rodeo_format::Value;
use crate::attrs::{fill_pattern_bits, mix_by_bits};
use crate::bounds::arc_point;
use crate::geometry::{shape_curves, Along};
use crate::hatch_lines::{mapping_fits, HatchFamily};
use crate::types::{field, num, BBox, FillMapping, Pt, Shape};
use std::collections::{HashMap, HashSet};

/// A DXF loop (dxfHatch.ts's Loop): its vertices, the bulge of each edge, and whether it is the outermost.
#[derive(Clone, Debug, PartialEq)]
pub struct Loop {
    pub points: Vec<Pt>,
    pub bulges: Vec<f64>,
    pub outer: bool,
}

impl Loop {
    pub fn to_value(&self) -> Value {
        Value::Obj(vec![
            ("points".into(), Value::Arr(self.points.iter().map(|p| p.to_value()).collect())),
            ("bulges".into(), Value::Nums(self.bulges.clone())),
            ("outer".into(), Value::Bool(self.outer)),
        ])
    }
}

const TWO_PI: f64 = 2.0 * std::f64::consts::PI;
const QUARTER_TURN_ANGLE: f64 = std::f64::consts::PI / 8.0;
/// A smooth bend is written as this many arcs, end to end.
const BEND_ARCS: usize = 8;
const ELLIPSE_STEPS: usize = 64;

thread_local! {
    /// aciOf's answers by colour (write.ts's aciCache): the search below runs once a colour, as the TypeScript's does.
    static ACI_CACHE: std::cell::RefCell<HashMap<i32, f64>> = std::cell::RefCell::new(HashMap::new());
}

/// The AutoCAD index colour nearest a colour (aciOf): 7 for black and white, else the first of 1..255 (not 7) at the
/// least distance in the colour's red, green and blue. Kept by colour: the answer depends on its int32 alone.
pub fn aci_of(rgb: f64) -> f64 {
    if rgb == 0.0 || rgb == 16777215.0 {
        return 7.0;
    }
    let key = js::to_int32(rgb);
    if let Some(hit) = ACI_CACHE.with(|c| c.borrow().get(&key).copied()) {
        return hit;
    }
    let best = aci_search(rgb);
    ACI_CACHE.with(|c| c.borrow_mut().insert(key, best));
    best
}

fn aci_search(rgb: f64) -> f64 {
    let r = (js::to_int32(rgb) >> 16) & 0xff;
    let g = (js::to_int32(rgb) >> 8) & 0xff;
    let b = js::to_int32(rgb) & 0xff;
    let mut best = 1.0;
    let mut best_distance = f64::INFINITY;
    for i in 1..=255 {
        if i == 7 {
            continue;
        }
        let c = js::to_int32(aci_color(i as f64));
        let dr = (((c >> 16) & 0xff) - r) as f64;
        let dg = (((c >> 8) & 0xff) - g) as f64;
        let db = ((c & 0xff) - b) as f64;
        let d = dr * dr + dg * dg + db * db;
        if d < best_distance {
            best = i as f64;
            best_distance = d;
        }
    }
    best
}

const LINE_WEIGHTS: [f64; 24] = [0.0, 5.0, 9.0, 13.0, 15.0, 18.0, 20.0, 25.0, 30.0, 35.0, 40.0, 50.0, 53.0, 60.0, 70.0, 80.0, 90.0, 100.0, 106.0, 120.0, 140.0, 158.0, 200.0, 211.0];

/// A line weight in mils as DXF's weight: the nearest weight DXF has (weightOf). Its reduce starts at the first weight,
/// and a tie keeps the earlier one.
pub fn weight_of(mils: f64) -> f64 {
    let want = mils * 2.54;
    let mut best = LINE_WEIGHTS[0];
    for &w in &LINE_WEIGHTS[1..] {
        if (w - want).abs() < (best - want).abs() {
            best = w;
        }
    }
    best
}

fn norm_rad(a: f64) -> f64 {
    js::rem(js::rem(a, TWO_PI) + TWO_PI, TWO_PI)
}

/// ellipseFrame's result: the major axis (from the centre), the minor to major ratio and the start and end parameters.
pub struct EllipseFrame {
    pub major: Pt,
    pub ratio: f64,
    pub start: f64,
    pub end: f64,
}

/// ellipseFrame: the major axis (from the centre), the minor to major ratio and the start and end parameters.
pub fn ellipse_frame_of(rx: f64, ry: f64, a0: f64, sweep: f64, full: bool) -> EllipseFrame {
    let wide = rx >= ry;
    let major = if wide { Pt { x: rx, y: 0.0 } } else { Pt { x: 0.0, y: ry } };
    let ratio = if wide { ry / rx } else { rx / ry };
    let turn = if wide { 0.0 } else { -std::f64::consts::PI / 2.0 };
    let (start, end) = if full {
        (0.0, TWO_PI)
    } else {
        let lo = (if sweep > 0.0 { a0 } else { a0 + sweep }) * std::f64::consts::PI / 180.0;
        let span = sweep.abs() * std::f64::consts::PI / 180.0;
        (norm_rad(lo + turn), norm_rad(lo + span + turn))
    };
    EllipseFrame { major, ratio, start, end }
}

/// ellipseFrame as the TypeScript object it is (major, ratio, start, end).
pub fn ellipse_frame(rx: f64, ry: f64, a0: f64, sweep: f64, full: bool) -> Value {
    let f = ellipse_frame_of(rx, ry, a0, sweep, full);
    Value::Obj(vec![("major".into(), f.major.to_value()), ("ratio".into(), Value::Num(f.ratio)), ("start".into(), Value::Num(f.start)), ("end".into(), Value::Num(f.end))])
}

/// rgbOf: a CSS hex colour as 0xRRGGBB (its first six digits, a regex without an end), or 0 when it is not hex.
pub fn rgb_of(css: &str) -> f64 {
    let b = css.as_bytes();
    if b.len() >= 7 && b[0] == b'#' && b[1..7].iter().all(|c| c.is_ascii_hexdigit()) {
        u32::from_str_radix(&css[1..7], 16).map(f64::from).unwrap_or(0.0)
    } else {
        0.0
    }
}

/// xyBoundsOf: the bounds of a piece's corners in x and y (the x and y of each 3-float corner), or null.
pub fn xy_bounds_of(t: &[f32]) -> Value {
    if t.len() < 3 {
        return Value::Null;
    }
    let (mut x0, mut y0, mut x1, mut y1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    let mut i = 0;
    while i + 2 < t.len() {
        let (x, y) = (f64::from(t[i]), f64::from(t[i + 1]));
        x0 = js::min(x0, x);
        x1 = js::max(x1, x);
        y0 = js::min(y0, y);
        y1 = js::max(y1, y);
        i += 3;
    }
    if x0.is_finite() {
        Value::Obj(vec![("x0".into(), Value::Num(x0)), ("y0".into(), Value::Num(y0)), ("x1".into(), Value::Num(x1)), ("y1".into(), Value::Num(y1))])
    } else {
        Value::Null
    }
}

/// A coordinate's key as a string key (`${x}`): equal exactly when the numbers are equal, with -0 and 0 alike and NaN alike.
fn key_bits(x: f64) -> u64 {
    if x == 0.0 {
        0
    } else if x.is_nan() {
        u64::MAX
    } else {
        x.to_bits()
    }
}

/// A piece's distinct corners (x, y, z flat, the first sighting's values) and its triangles over them (polyMeshOf).
pub struct PolyMesh {
    pub xyz: Vec<f64>,
    pub faces: Vec<[f64; 3]>,
}

/// polyMeshOf: a piece's distinct corners (x, y, z flat, the first sighting's values) and its triangles over them.
pub fn poly_mesh(t: &[f32]) -> PolyMesh {
    let mut xyz: Vec<f64> = Vec::new();
    let mut index: HashMap<(u64, u64, u64), f64> = HashMap::new();
    let mut faces: Vec<[f64; 3]> = Vec::new();
    let mut corner = |i: usize, xyz: &mut Vec<f64>| -> f64 {
        let (x, y, z) = (f64::from(t[i]), f64::from(t[i + 1]), f64::from(t[i + 2]));
        let key = (key_bits(x), key_bits(y), key_bits(z));
        if let Some(at) = index.get(&key) {
            return *at;
        }
        let at = (xyz.len() / 3) as f64;
        index.insert(key, at);
        xyz.push(x);
        xyz.push(y);
        xyz.push(z);
        at
    };
    let mut i = 0;
    while i + 8 < t.len() {
        let a = corner(i, &mut xyz);
        let b = corner(i + 3, &mut xyz);
        let c = corner(i + 6, &mut xyz);
        faces.push([a, b, c]);
        i += 9;
    }
    PolyMesh { xyz, faces }
}

/// polyMeshOf as the TypeScript object it is (xyz, faces).
pub fn poly_mesh_of(t: &[f32]) -> Value {
    let m = poly_mesh(t);
    Value::Obj(vec![("xyz".into(), Value::Nums(m.xyz)), ("faces".into(), Value::Arr(m.faces.iter().map(|f| Value::Nums(f.to_vec())).collect()))])
}

/// solidFill: the solid colour a fill is drawn in (back for fill 1, the pattern's mix of fore and back for a raw pattern),
/// given the two colours as CSS. `pattern` says a mix was made. Null for no fill, a named hatch or gradient.
pub fn solid_fill(attrs: &Value, back: &str, fore: &str) -> Result<Value, String> {
    solid_fill_of(num(field(attrs, "fillPattern")), num(field(attrs, "fillOpacity")), back, fore)
}

/// solidFill from the pattern and opacity numbers an object's attributes give (see solid_fill).
pub fn solid_fill_of(pattern: f64, opacity: f64, back: &str, fore: &str) -> Result<Value, String> {
    if pattern == 0.0 || !(opacity > 0.0) {
        return Ok(Value::Null);
    }
    if pattern == 1.0 {
        return Ok(Value::Obj(vec![("css".into(), Value::Str(back.into())), ("pattern".into(), Value::Bool(false))]));
    }
    if pattern < 0.0 {
        return Ok(Value::Null);
    }
    let css = match fill_pattern_bits(pattern) {
        Some(bits) => mix_by_bits(fore, back, &bits)?,
        None => back.to_string(),
    };
    Ok(Value::Obj(vec![("css".into(), Value::Str(css)), ("pattern".into(), Value::Bool(true))]))
}

/// The point a distance d along the line from c to `to` (dxfHatch.ts's along).
fn along(c: Pt, to: Pt, d: f64) -> Pt {
    let len0 = js::hypot2(to.x - c.x, to.y - c.y);
    let len = if len0 == 0.0 || len0.is_nan() { 1.0 } else { len0 };
    Pt { x: c.x + ((to.x - c.x) / len) * d, y: c.y + ((to.y - c.y) / len) * d }
}

/// A rounded rectangle's outline (roundRectLoop), or None for elliptical corners, a radius not set or not four corners.
pub fn round_rect_loop(corners: &[Pt], rx: f64, ry: f64) -> Option<Loop> {
    if corners.len() != 4 || !(rx > 0.0) || (rx - ry).abs() > 1e-9 * js::max(rx, ry) {
        return None;
    }
    let quarter = js::tan(QUARTER_TURN_ANGLE);
    let mut points = Vec::new();
    let mut bulges = Vec::new();
    for k in 0..4 {
        let c = corners[k];
        points.push(along(c, corners[(k + 3) % 4], rx));
        points.push(along(c, corners[(k + 1) % 4], rx));
        bulges.push(quarter);
        bulges.push(0.0);
    }
    Some(Loop { points, bulges, outer: true })
}

/// The signed area of a polygon's points (shoelace), halved.
fn area_of(pts: &[Pt]) -> f64 {
    let mut a = 0.0;
    for i in 0..pts.len() {
        let p = pts[i];
        let q = pts[(i + 1) % pts.len()];
        a += p.x * q.y - q.x * p.y;
    }
    a / 2.0
}

/// ringsOf: a closed outline's rings, the cuts (an edge whose reverse is also an edge) taken out and the rings they
/// join, each ring of three or more points. Points match by their exact coordinates.
pub fn rings_of(points: &[Pt]) -> Vec<Vec<Pt>> {
    let n = points.len();
    let key = |i: usize| -> (u64, u64) {
        let p = points[i % n];
        (key_bits(p.x), key_bits(p.y))
    };
    let mut runs: HashSet<((u64, u64), (u64, u64))> = HashSet::new();
    for i in 0..n {
        runs.insert((key(i), key(i + 1)));
    }
    let kept: Vec<bool> = (0..n).map(|i| key(i) != key(i + 1) && !runs.contains(&(key(i + 1), key(i)))).collect();
    if kept.iter().all(|&k| k) || n < 4 {
        return vec![points.to_vec()];
    }
    let mut from: HashMap<(u64, u64), Vec<usize>> = HashMap::new();
    for i in 0..n {
        if kept[i] {
            from.entry(key(i)).or_default().push(i);
        }
    }
    let mut used = vec![false; n];
    let mut rings: Vec<Vec<Pt>> = Vec::new();
    for i in 0..n {
        if !kept[i] || used[i] {
            continue;
        }
        let mut ring: Vec<Pt> = Vec::new();
        let mut j: i64 = i as i64;
        while j >= 0 && !used[j as usize] {
            let ju = j as usize;
            used[ju] = true;
            ring.push(points[ju]);
            if key(ju + 1) == key(i) {
                break;
            }
            let next: Vec<usize> = from.get(&key(ju + 1)).map(|v| v.iter().copied().filter(|&e| !used[e]).collect()).unwrap_or_default();
            j = if next.contains(&((ju + 1) % n)) {
                ((ju + 1) % n) as i64
            } else {
                next.first().map(|&e| e as i64).unwrap_or(-1)
            };
        }
        if ring.len() >= 3 {
            rings.push(ring);
        }
    }
    rings
}

/// fillLoops: the boundary loops of a closed shape for a solid fill (dxfHatch.ts's fillLoops). Its outline with holes
/// is split into rings, and the outermost ring is the one with the largest area. Err when the shape has no points
/// where the TypeScript reads them (it throws, and the TypeScript says so).
pub fn fill_loops(s: &Shape) -> Result<Option<Vec<Loop>>, String> {
    if s.kind == "arc" {
        let c = match s.center {
            Some(c) => c,
            None => return Ok(None),
        };
        let (rx, ry) = match (s.rx, s.ry) {
            (Some(rx), Some(ry)) => (rx, ry),
            _ => return Ok(None),
        };
        if s.sweep_angle.unwrap_or(0.0).abs() < 360.0 {
            return Ok(None);
        }
        if (rx - ry).abs() <= 1e-6 * js::max(rx, 1.0) {
            let r = rx.abs();
            return Ok(Some(vec![Loop { points: vec![Pt { x: c.x + r, y: c.y }, Pt { x: c.x - r, y: c.y }], bulges: vec![1.0, 1.0], outer: true }]));
        }
        let pts: Vec<Pt> = (0..ELLIPSE_STEPS).map(|i| arc_point(c, rx.abs(), ry.abs(), 360.0 * i as f64 / ELLIPSE_STEPS as f64)).collect();
        let bulges = vec![0.0; pts.len()];
        return Ok(Some(vec![Loop { points: pts, bulges, outer: true }]));
    }
    if !s.closed {
        return Ok(None);
    }
    let points = match &s.points {
        Some(p) => p,
        None => return Err(rodeo_format::wasm::to_typescript("a shape without points")),
    };
    if points.len() < 3 {
        return Ok(None);
    }
    if (s.kind == "polygon" || s.kind == "polyline" || s.kind == "rect") && s.round_rect.is_some() {
        let rr = s.round_rect.as_ref().expect("checked");
        if let Some(l) = round_rect_loop(&rr.corners, rr.rx, rr.ry) {
            return Ok(Some(vec![l]));
        }
    }
    if s.kind != "rect" && s.kind != "polygon" && s.kind != "polyline" {
        return Ok(None);
    }
    let rings = rings_of(points);
    if rings.len() == 1 {
        if let Some(l) = bent_loop(s) {
            return Ok(Some(vec![l]));
        }
    }
    let areas: Vec<f64> = rings.iter().map(|r| area_of(r).abs()).collect();
    let max = js::max_of(&areas);
    let largest = areas.iter().position(|&a| a == max);
    Ok(Some(
        rings
            .into_iter()
            .enumerate()
            .map(|(i, r)| {
                let bulges = vec![0.0; r.len()];
                Loop { points: r, bulges, outer: Some(i) == largest }
            })
            .collect(),
    ))
}

/// bentLoop: a polyline that bends as vertices and bulges (shape_curves): an arc or a rounded corner is one bulge, and a
/// smooth bend is eight arcs, each turning as far as the bend turns over its part. None for one of straight edges only.
pub fn bent_loop(s: &Shape) -> Option<Loop> {
    let curves = shape_curves(s)?;
    let mut points = Vec::new();
    let mut bulges = Vec::new();
    let mut at = curves.from;
    for (to, along) in &curves.pieces {
        match along {
            Along::Quad(q) => {
                let a = at;
                // the way the bend goes at t
                let way = |t: f64| Pt { x: (1.0 - t) * (q.x - a.x) + t * (to.x - q.x), y: (1.0 - t) * (q.y - a.y) + t * (to.y - q.y) };
                for i in 0..BEND_ARCS {
                    let t = i as f64 / BEND_ARCS as f64;
                    let (u, v) = (way(t), way((i + 1) as f64 / BEND_ARCS as f64));
                    let turn = js::atan2(u.x * v.y - u.y * v.x, u.x * v.x + u.y * v.y);
                    points.push(if i == 0 {
                        a
                    } else {
                        Pt {
                            x: (1.0 - t) * (1.0 - t) * a.x + 2.0 * t * (1.0 - t) * q.x + t * t * to.x,
                            y: (1.0 - t) * (1.0 - t) * a.y + 2.0 * t * (1.0 - t) * q.y + t * t * to.y,
                        }
                    });
                    bulges.push(js::tan(turn / 4.0));
                }
            }
            Along::Arc(arc) => {
                points.push(at);
                bulges.push(js::tan(arc.sweep / 4.0));
            }
            Along::Line => {
                points.push(at);
                bulges.push(0.0);
            }
        }
        at = *to;
    }
    if !s.closed || at.x != curves.from.x || at.y != curves.from.y {
        points.push(at);
        bulges.push(0.0);
    }
    Some(Loop { points, bulges, outer: true })
}

/// A smooth open polyline's control points and knots (dxfHatch.ts's smoothSpline), or None when it is not one.
pub fn smooth_spline(s: &Shape) -> Option<(Vec<Pt>, Vec<f64>)> {
    let v = s.vertices.as_ref()?;
    if s.kind != "polyline" || s.closed || v.len() < 3 {
        return None;
    }
    let n = v.len();
    let smooth_kind = |k: &str| k == "bezier" || k == "cubic";
    if smooth_kind(&v[0].kind) || smooth_kind(&v[n - 1].kind) {
        return None;
    }
    for vertex in &v[1..n - 1] {
        if !smooth_kind(&vertex.kind) {
            return None;
        }
    }
    let pts: Vec<Pt> = v.iter().map(|x| x.p).collect();
    let codes: Vec<u8> = v.iter().map(|x| code_of(&x.kind)).collect();
    let worked = solve_cubic(&pts, &codes);
    let control: Vec<Pt> = pts
        .iter()
        .enumerate()
        .map(|(i, &p)| if i > 0 && i < n - 1 && v[i].kind == "cubic" { worked[i].unwrap_or(p) } else { p })
        .collect();
    let mut knots = vec![0.0, 0.0, 0.0];
    for k in 1..=(n - 3) {
        knots.push(k as f64);
    }
    knots.extend([(n - 2) as f64, (n - 2) as f64, (n - 2) as f64]);
    Some((control, knots))
}

/// VERTEX_CODE: corner 0, bezier 1, cubic 2, arc 3, through 4 (a kind it does not know reads as a corner here).
fn code_of(kind: &str) -> u8 {
    match kind {
        "bezier" => 1,
        "cubic" => 2,
        "arc" => 3,
        "through" => 4,
        _ => 0,
    }
}

/// solveCubic (geometry.ts) with the curve open: the control points of the cubic vertices, five rounds of relaxation,
/// each round reading the last round's points.
fn solve_cubic(pts: &[Pt], codes: &[u8]) -> Vec<Option<Pt>> {
    let n = pts.len();
    let end = |i: usize| i == 0 || i == n - 1;
    let smooth = |code: u8| code == 1 || code == 2;
    let mut c: Vec<Option<Pt>> = (0..n).map(|i| if codes[i] == 2 && !end(i) { Some(pts[i]) } else { None }).collect();
    let k = 4.0 / 3.0;
    for _ in 0..5 {
        let old = c.clone();
        let at = |i: usize| old[i].unwrap_or(pts[i]);
        c = (0..n)
            .map(|i| {
                let ci = old[i]?;
                let ip = (i + n - 1) % n;
                let inx = (i + 1) % n;
                let m0 = if smooth(codes[ip]) { midpoint(at(ip), ci) } else { pts[ip] };
                let m1 = if smooth(codes[inx]) { midpoint(at(inx), ci) } else { pts[inx] };
                let v = pts[i];
                Some(Pt { x: ci.x + k * (v.x - (m0.x + 2.0 * ci.x + m1.x) / 4.0), y: ci.y + k * (v.y - (m0.y + 2.0 * ci.y + m1.y) / 4.0) })
            })
            .collect();
    }
    c
}

fn midpoint(a: Pt, b: Pt) -> Pt {
    Pt { x: (a.x + b.x) / 2.0, y: (a.y + b.y) / 2.0 }
}

/// patternLineOf: a hatch family as the DXF pattern line that draws it (its angle in degrees, base, offset and dashes).
pub fn pattern_line_of(f: &HatchFamily) -> Value {
    let angle0 = (js::atan2(f.dir.y, f.dir.x) * 180.0) / std::f64::consts::PI;
    let angle = if angle0 < 0.0 { angle0 + 360.0 } else { angle0 };
    let dashes = if f.on >= f.period { Vec::new() } else { vec![f.on, -(f.period - f.on)] };
    Value::Obj(vec![("angle".into(), Value::Num(angle)), ("base".into(), f.base.to_value()), ("offset".into(), f.offset.to_value()), ("dashes".into(), Value::Nums(dashes))])
}

/// dxfGradientOf: a gradient as DXF's (name, angle, its two colours and how many stops it leaves out). The stops are
/// the TypeScript's own objects, given back as they are (`colour1` and `colour2` are stops). None with no stops.
pub fn dxf_gradient_of(stops: &[Value], map: Option<&FillMapping>, b: &BBox) -> Option<Value> {
    let mut sorted: Vec<Value> = stops.to_vec();
    js::sort_by(&mut sorted, |x, y| num(field(x, "at")) - num(field(y, "at")));
    let first = sorted.first()?.clone();
    let last = sorted.last()?.clone();
    let dropped = js::max(0.0, sorted.len() as f64 - 2.0);
    let fits = map.filter(|m| mapping_fits(m, b));
    let (name, angle, colour1, colour2) = match fits {
        Some(m) if m.shape == 2.0 => ("SPHERICAL", 0.0, last, first),
        Some(m) => ("LINEAR", js::atan2(m.u.y - m.origin.y, m.u.x - m.origin.x), first, last),
        None => ("LINEAR", 0.0, first, last),
    };
    Some(Value::Obj(vec![
        ("name".into(), Value::Str(name.into())),
        ("angle".into(), Value::Num(angle)),
        ("colour1".into(), colour1),
        ("colour2".into(), colour2),
        ("dropped".into(), Value::Num(dropped)),
    ]))
}
