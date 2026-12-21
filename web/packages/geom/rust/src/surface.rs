//! surfaceArrayShapes.ts in Rust (module 9, ops 911 to 916): what an array lies on (baseSurface), the rectangles of
//! the array (arrayLayout), the lines that show them (cellLines, rimLines) and the items' box (itemBox). Each runs the
//! TypeScript's operations in the same order, so its values are the same to the bit. surfaceAt has its twin here (surface_at) for the lines and for placeFaces (916); the
//! csg trimmer stays in TypeScript. The base crosses the boundary as flat numbers (see baseWire in the TypeScript).

use crate::power::open_loops;
use crate::solid::{js_max, js_min, stitched};
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Key, Value};
use std::collections::HashMap;
use std::f64::consts::{FRAC_1_SQRT_2, PI};

type V3 = [f64; 3];
type F2 = [f64; 2];

/// the most items an array may make (MAX_CELLS in the TypeScript)
const MAX_CELLS: usize = 5000;
const TOO_MANY: &str = "That would be more than 5,000 items.";

fn add3(a: V3, b: V3) -> V3 {
    [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}

fn sub3(a: V3, b: V3) -> V3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

fn scale3(a: V3, k: f64) -> V3 {
    [a[0] * k, a[1] * k, a[2] * k]
}

fn dot3(a: V3, b: V3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

fn cross3(a: V3, b: V3) -> V3 {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

fn len3(a: V3) -> f64 {
    js::hypot3(a[0], a[1], a[2])
}

/// JavaScript's truth for a number: neither 0 nor NaN
fn truthy(n: f64) -> bool {
    n != 0.0 && !n.is_nan()
}

fn unit3(a: V3) -> V3 {
    let n = len3(a);
    if truthy(n) {
        scale3(a, 1.0 / n)
    } else {
        [0.0, 0.0, 0.0]
    }
}

/// a cell number as JavaScript writes it in a key: whole numbers only, and not so large that the text differs
fn key_of(x: f64) -> Result<String, String> {
    if x.is_nan() {
        return Ok("NaN".into());
    }
    if x.is_infinite() {
        return Ok(if x > 0.0 { "Infinity" } else { "-Infinity" }.into());
    }
    if x.abs() > 1e15 || x.fract() != 0.0 {
        return Err(to_typescript("a grid cell beyond the module's key range"));
    }
    Ok(format!("{}", x as i64))
}

/// the whole numbers from lo to hi, as a loop `for (x = lo; x <= hi; x++)` counts them
fn span(lo: f64, hi: f64) -> Result<Vec<i64>, String> {
    if lo.is_nan() || hi.is_nan() {
        return Ok(Vec::new());
    }
    if !lo.is_finite() || !hi.is_finite() || lo.abs() > 1e15 || hi.abs() > 1e15 {
        return Err(to_typescript("a grid span beyond the module's range"));
    }
    Ok((lo as i64..=hi as i64).collect())
}

/// ringArea: |the shoelace sum| / 2
fn ring_area(r: &[F2]) -> f64 {
    let mut sum = 0.0;
    for i in 0..r.len() {
        let (p, q) = (r[i], r[(i + 1) % r.len()]);
        sum += p[0] * q[1] - q[0] * p[1];
    }
    sum.abs() / 2.0
}

/// The base an array lies on (BaseSurface in the TypeScript).
pub struct Base {
    pub centre: V3,
    pub ex: V3,
    pub ey: V3,
    pub normal: V3,
    pub width: f64,
    pub height: f64,
    pub flat: bool,
    pub depth: f64,
    pub points: Vec<V3>,
    pub triangles: Vec<[usize; 3]>,
    pub uv: Vec<F2>,
    pub face_normals: Vec<V3>,
    pub point_normals: Vec<V3>,
    pub rims: Vec<Vec<F2>>,
    /// the grid's cells in the order the TypeScript's Map keeps them: key and the triangles in it
    pub grid: Vec<(String, Vec<usize>)>,
    pub cell: f64,
}

/// baseSurface(triangles): the base, or the reason it won't do (the outer Err hands the input to the TypeScript).
pub fn base_surface(flat: &[f64]) -> Result<Result<Base, String>, String> {
    let (_tol, points, tris) = stitched(flat)?;
    if tris.is_empty() {
        return Ok(Err("This object shows no faces.".into()));
    }
    let mut facing: V3 = [0.0; 3];
    let mut total = 0.0f64;
    for t in &tris {
        let n = cross3(sub3(points[t[1]], points[t[0]]), sub3(points[t[2]], points[t[0]]));
        facing = add3(facing, n);
        total += len3(n);
    }
    if len3(facing) < total * 0.05 {
        return Ok(Err("This surface faces every way alike, so there's no side to lay an array on.".into()));
    }
    // a level surface has its array on top, whichever way its faces run; Switch Z' Direction gets the other side
    let side = if facing[2] < -1e-6 * len3(facing) { -1.0 } else { 1.0 };
    let normal = scale3(unit3(facing), side);
    let loops = open_loops(&tris);
    if loops.is_empty() {
        return Ok(Err("A closed solid can't be a base: use a flat object or an open surface.".into()));
    }

    let in_plane = |way: V3| unit3(sub3(way, scale3(normal, dot3(way, normal))));
    let area_along = |x: V3| -> f64 {
        let y = cross3(normal, x);
        let (mut a0, mut a1, mut b0, mut b1) = (f64::INFINITY, f64::NEG_INFINITY, f64::INFINITY, f64::NEG_INFINITY);
        for p in &points {
            let (a, b) = (dot3(*p, x), dot3(*p, y));
            a0 = js_min(a0, a);
            a1 = js_max(a1, a);
            b0 = js_min(b0, b);
            b1 = js_max(b1, b);
        }
        (a1 - a0) * (b1 - b0)
    };
    let level = in_plane(if normal[0].abs() < 0.9 { [1.0, 0.0, 0.0] } else { [0.0, 1.0, 0.0] });
    let mut ex = level;
    let mut best = area_along(level) * 0.99;
    for lp in &loops {
        for i in 0..lp.len() {
            let way = in_plane(sub3(points[lp[(i + 1) % lp.len()]], points[lp[i]]));
            if !truthy(len3(way)) {
                continue;
            }
            let area = area_along(way);
            if area < best {
                best = area;
                ex = way;
            }
        }
    }
    // the long way of what it fits, as near level as it'll go
    if dot3(ex, level).abs() < FRAC_1_SQRT_2 {
        ex = cross3(normal, ex);
    }
    if dot3(ex, level) < 0.0 {
        ex = scale3(ex, -1.0);
    }
    let ey = cross3(normal, ex);

    let raw: Vec<F2> = points.iter().map(|p| [dot3(*p, ex), dot3(*p, ey)]).collect();
    let (mut u0, mut u1, mut v0, mut v1) = (f64::INFINITY, f64::NEG_INFINITY, f64::INFINITY, f64::NEG_INFINITY);
    for p in &raw {
        u0 = js_min(u0, p[0]);
        u1 = js_max(u1, p[0]);
        v0 = js_min(v0, p[1]);
        v1 = js_max(v1, p[1]);
    }
    let (mut h0, mut h1) = (f64::INFINITY, f64::NEG_INFINITY);
    for p in &points {
        let h = dot3(*p, normal);
        h0 = js_min(h0, h);
        h1 = js_max(h1, h);
    }
    let (mu, mv) = ((u0 + u1) / 2.0, (v0 + v1) / 2.0);
    let centre = add3(add3(scale3(ex, mu), scale3(ey, mv)), scale3(normal, (h0 + h1) / 2.0));
    let uv: Vec<F2> = raw.iter().map(|p| [p[0] - mu, p[1] - mv]).collect();
    let size = js_max(js_max(u1 - u0, v1 - v0), 1.0);

    let mut face_normals: Vec<V3> = Vec::with_capacity(tris.len());
    let mut summed: Vec<V3> = vec![[0.0; 3]; points.len()];
    for t in &tris {
        let n = cross3(sub3(points[t[1]], points[t[0]]), sub3(points[t[2]], points[t[0]]));
        face_normals.push(scale3(unit3(n), side));
        for &v in t {
            summed[v] = add3(summed[v], scale3(n, side));
        }
    }
    let point_normals: Vec<V3> = summed.iter().map(|&s| unit3(s)).collect();

    // which triangles are over which part of the plane
    let cell = size / js_max(1.0, (tris.len() as f64).sqrt().ceil());
    let mut grid: Vec<(String, Vec<usize>)> = Vec::new();
    let mut at_key: HashMap<String, usize> = HashMap::new();
    for (i, t) in tris.iter().enumerate() {
        let (a, b, c) = (uv[t[0]], uv[t[1]], uv[t[2]]);
        let xs = span((js_min(js_min(a[0], b[0]), c[0]) / cell).floor(), (js_max(js_max(a[0], b[0]), c[0]) / cell).floor())?;
        let ys = span((js_min(js_min(a[1], b[1]), c[1]) / cell).floor(), (js_max(js_max(a[1], b[1]), c[1]) / cell).floor())?;
        for &x in &xs {
            for &y in &ys {
                let key = format!("{},{}", x, y);
                match at_key.get(&key) {
                    Some(&k) => grid[k].1.push(i),
                    None => {
                        at_key.insert(key.clone(), grid.len());
                        grid.push((key, vec![i]));
                    }
                }
            }
        }
    }

    let areas: Vec<f64> = loops.iter().map(|l| ring_area(&l.iter().map(|&i| uv[i]).collect::<Vec<F2>>())).collect();
    if areas.iter().any(|a| a.is_nan()) {
        return Err(to_typescript("a rim with no area to order by"));
    }
    let mut order: Vec<usize> = (0..loops.len()).collect();
    // largest rim first; the sort is stable, as the TypeScript's is
    order.sort_by(|&x, &y| areas[y].partial_cmp(&areas[x]).unwrap_or(std::cmp::Ordering::Equal));
    let rims: Vec<Vec<F2>> = order.iter().map(|&k| loops[k].iter().map(|&i| uv[i]).collect()).collect();

    Ok(Ok(Base {
        centre,
        ex,
        ey,
        normal,
        width: u1 - u0,
        height: v1 - v0,
        flat: h1 - h0 <= size * 1e-6,
        depth: h1 - h0,
        points,
        triangles: tris,
        uv,
        face_normals,
        point_normals,
        rims,
        grid,
        cell,
    }))
}

/// Where a triangle's corners are, for a point on the plane: its weights there, None if the triangle stands edge on.
fn weights(b: &Base, t: [usize; 3], u: f64, v: f64) -> Option<[f64; 3]> {
    let (a, bb, c) = (b.uv[t[0]], b.uv[t[1]], b.uv[t[2]]);
    let det = (bb[1] - c[1]) * (a[0] - c[0]) + (c[0] - bb[0]) * (a[1] - c[1]);
    if det.abs() < 1e-9 {
        return None;
    }
    let w0 = ((bb[1] - c[1]) * (u - c[0]) + (c[0] - bb[0]) * (v - c[1])) / det;
    let w1 = ((c[1] - a[1]) * (u - c[0]) + (a[0] - c[0]) * (v - c[1])) / det;
    Some([w0, w1, 1.0 - w0 - w1])
}

/// surfaceAt's TypeScript twin in Rust: the surface over a point of the plane and which way it faces there.
fn surface_at(b: &Base, u: f64, v: f64, lookup: &HashMap<String, usize>) -> Result<(V3, V3), String> {
    if b.flat {
        return Ok((add3(add3(b.centre, scale3(b.ex, u)), scale3(b.ey, v)), b.normal));
    }
    let here = |i: usize, w: [f64; 3], smooth: bool| -> (V3, V3) {
        let t = b.triangles[i];
        let point = add3(add3(scale3(b.points[t[0]], w[0]), scale3(b.points[t[1]], w[1])), scale3(b.points[t[2]], w[2]));
        let n = if smooth {
            unit3(add3(add3(scale3(b.point_normals[t[0]], w[0]), scale3(b.point_normals[t[1]], w[1])), scale3(b.point_normals[t[2]], w[2])))
        } else {
            b.face_normals[i]
        };
        (point, if truthy(len3(n)) { n } else { b.normal })
    };
    let key = format!("{},{}", key_of((u / b.cell).floor())?, key_of((v / b.cell).floor())?);
    let mut found: Option<(usize, [f64; 3])> = None;
    let mut top = f64::NEG_INFINITY;
    let margin = 1e-9;
    if let Some(&k) = lookup.get(&key) {
        for &i in &b.grid[k].1 {
            let t = b.triangles[i];
            let Some(w) = weights(b, t, u, v) else { continue };
            if w[0] < -margin || w[1] < -margin || w[2] < -margin {
                continue;
            }
            let p = add3(add3(scale3(b.points[t[0]], w[0]), scale3(b.points[t[1]], w[1])), scale3(b.points[t[2]], w[2]));
            let height = dot3(p, b.normal);
            if height > top {
                found = Some((i, w));
                top = height;
            }
        }
    }
    if let Some((i, w)) = found {
        return Ok(here(i, w, true));
    }
    let mut nearest: Option<usize> = None;
    let mut best_d = f64::INFINITY;
    for (i, t) in b.triangles.iter().enumerate() {
        let m = [(b.uv[t[0]][0] + b.uv[t[1]][0] + b.uv[t[2]][0]) / 3.0, (b.uv[t[0]][1] + b.uv[t[1]][1] + b.uv[t[2]][1]) / 3.0];
        let d = js::hypot(&[m[0] - u, m[1] - v]);
        if d < best_d && weights(b, *t, u, v).is_some() {
            nearest = Some(i);
            best_d = d;
        }
    }
    match nearest {
        None => Ok((add3(add3(b.centre, scale3(b.ex, u)), scale3(b.ey, v)), b.normal)),
        Some(i) => Ok(here(i, weights(b, b.triangles[i], u, v).unwrap_or([1.0, 0.0, 0.0]), false)),
    }
}

/// The lookup from a grid key to its index in the grid.
fn lookup_of(grid: &[(String, Vec<usize>)]) -> HashMap<String, usize> {
    grid.iter().enumerate().map(|(k, (key, _))| (key.clone(), k)).collect()
}

/// One array cell: its anchor, its corners and whether the base's edge cuts it.
pub struct Cell {
    pub at: F2,
    pub corners: [F2; 4],
    pub on_edge: bool,
}

pub struct Layout {
    pub cells: Vec<Cell>,
    pub size_x: f64,
    pub size_y: f64,
}

/// The numbers of the array's options, in the order `layout_input` in the TypeScript sends them.
pub struct Opts {
    pub origin_x: f64,
    pub origin_y: f64,
    pub rotation: f64,
    pub mode_x_count: bool,
    pub mode_y_count: bool,
    pub count_x: f64,
    pub count_y: f64,
    pub distance_x: f64,
    pub distance_y: f64,
    pub offset_x: f64,
    pub offset_y: f64,
    pub shift_x: f64,
    pub shift_y: f64,
}

fn inside_ring(p: F2, ring: &[F2]) -> bool {
    let mut inside = false;
    let n = ring.len();
    let mut j = n.wrapping_sub(1);
    for i in 0..n {
        let (a, b) = (ring[i], ring[j]);
        if (a[1] > p[1]) != (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0] {
            inside = !inside;
        }
        j = i;
    }
    inside
}

fn segments_cross(a: F2, b: F2, c: F2, d: F2) -> bool {
    let side = |p: F2, q: F2, r: F2| (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
    side(a, b, c) * side(a, b, d) < 0.0 && side(c, d, a) * side(c, d, b) < 0.0
}

fn inside_base(p: F2, rims: &[Vec<F2>]) -> bool {
    if rims.is_empty() || !inside_ring(p, &rims[0]) {
        return false;
    }
    !rims[1..].iter().any(|r| inside_ring(p, r))
}

/// How a cell's rectangle sits on the base: quite inside it, cut by its edge, or off it.
fn relation(corners: &[F2; 4], rims: &[Vec<F2>]) -> u8 {
    const INSIDE: u8 = 0;
    const EDGE: u8 = 1;
    const OFF: u8 = 2;
    let in_corners: Vec<bool> = corners.iter().map(|&p| inside_base(p, rims)).collect();
    let crossing = rims.iter().any(|r| {
        (0..r.len()).any(|i| (0..4).any(|k| segments_cross(r[i], r[(i + 1) % r.len()], corners[k], corners[(k + 1) % 4])))
    });
    let ring_in = rims.iter().any(|r| r.iter().any(|&p| inside_ring(p, corners)));
    if in_corners.iter().all(|&b| b) && !crossing && !ring_in {
        return INSIDE;
    }
    if in_corners.iter().any(|&b| b) || crossing || ring_in {
        EDGE
    } else {
        OFF
    }
}

/// arrayLayout: the rectangles of the array on the base, or why there are none (the TypeScript's own reasons).
pub fn layout(width: f64, height: f64, rims: &[Vec<F2>], o: &Opts, omit: bool) -> Result<Result<Layout, String>, String> {
    let fit = |count_mode: bool, extent: f64, count: f64, offset: f64, distance: f64| -> f64 {
        if !count_mode {
            return distance;
        }
        let span = (count - 1.0) * offset + 1.0;
        extent / if span > 0.001 { span } else { count }
    };
    let size_x = fit(o.mode_x_count, width, o.count_x, o.offset_x, o.distance_x);
    let size_y = fit(o.mode_y_count, height, o.count_y, o.offset_y, o.distance_y);
    if !(size_x > 0.0) || !(size_y > 0.0) {
        return Ok(Err("The array items need a size more than 0.".into()));
    }
    let angle = (o.rotation * std::f64::consts::PI) / 180.0;
    let (c, s) = (js::cos(angle), js::sin(angle));
    let turn = |x: f64, y: f64| -> F2 { [x * c - y * s, x * s + y * c] };
    let a = turn(o.offset_x * size_x, o.shift_y * size_y);
    let b = turn(o.shift_x * size_x, o.offset_y * size_y);
    let det = a[0] * b[1] - a[1] * b[0];
    if det.abs() < size_x * size_y * 1e-6 {
        return Ok(Err("These offset and shift factors put every item in one line.".into()));
    }
    // an even number of repetitions has its middle between two
    let half_x = if o.mode_x_count && o.count_x % 2.0 == 0.0 { 0.5 } else { 0.0 };
    let half_y = if o.mode_y_count && o.count_y % 2.0 == 0.0 { 0.5 } else { 0.0 };
    let start = turn(o.origin_x * size_x, o.origin_y * size_y);
    let anchor: F2 = [start[0] + half_x * a[0] + half_y * b[0], start[1] + half_x * a[1] + half_y * b[1]];
    let reach = js::hypot(&[size_x, size_y]) / 2.0;
    let (w, h) = (width / 2.0 + reach, height / 2.0 + reach);
    let (mut i0, mut i1, mut j0, mut j1) = (f64::INFINITY, f64::NEG_INFINITY, f64::INFINITY, f64::NEG_INFINITY);
    for (x, y) in [(-w, -h), (w, -h), (w, h), (-w, h)] {
        let (dx, dy) = (x - anchor[0], y - anchor[1]);
        let (i, j) = ((dx * b[1] - dy * b[0]) / det, (a[0] * dy - a[1] * dx) / det);
        i0 = js_min(i0, i);
        i1 = js_max(i1, i);
        j0 = js_min(j0, j);
        j1 = js_max(j1, j);
    }
    let (i0, i1, j0, j1) = (i0.floor(), i1.ceil(), j0.floor(), j1.ceil());
    if (i1 - i0 + 1.0) * (j1 - j0 + 1.0) > (MAX_CELLS * 16) as f64 {
        return Ok(Err(TOO_MANY.into()));
    }
    // a hair small, so a rectangle that only touches the edge isn't taken for one that crosses it
    let shrink = 1.0 - 1e-4;
    let mut cells: Vec<Cell> = Vec::new();
    let bounded = [i0, i1, j0, j1].iter().all(|v| v.is_finite());
    let (xs_, ys_) = if bounded { (span(i0, i1)?, span(j0, j1)?) } else { (Vec::new(), Vec::new()) };
    for &i in &xs_ {
        for &j in &ys_ {
            let (fi, fj) = (i as f64, j as f64);
            let at: F2 = [anchor[0] + fi * a[0] + fj * b[0], anchor[1] + fi * a[1] + fj * b[1]];
            let corner = |x: f64, y: f64, k: f64| -> F2 {
                let t = turn((x * size_x * k) / 2.0, (y * size_y * k) / 2.0);
                [at[0] + t[0], at[1] + t[1]]
            };
            let rel = relation(&[corner(-1.0, -1.0, shrink), corner(1.0, -1.0, shrink), corner(1.0, 1.0, shrink), corner(-1.0, 1.0, shrink)], rims);
            // 0 inside, 1 edge, 2 off
            if rel == 2 || (rel == 1 && omit) {
                continue;
            }
            cells.push(Cell { at, corners: [corner(-1.0, -1.0, 1.0), corner(1.0, -1.0, 1.0), corner(1.0, 1.0, 1.0), corner(-1.0, 1.0, 1.0)], on_edge: rel == 1 });
            if cells.len() > MAX_CELLS {
                return Ok(Err(TOO_MANY.into()));
            }
        }
    }
    if cells.is_empty() {
        return Ok(Err("No items would land on the base surface.".into()));
    }
    Ok(Ok(Layout { cells, size_x, size_y }))
}

/// The base's rims' edges as they lie in the model, seen from above (rimLines): each rim's segments as points.
pub fn rim_lines(b: &Base) -> Result<Vec<f64>, String> {
    let lookup = lookup_of(&b.grid);
    let mut out: Vec<f64> = Vec::new();
    for rim in &b.rims {
        for i in 0..rim.len() {
            let (p, q) = (rim[i], rim[(i + 1) % rim.len()]);
            out.extend_from_slice(&surface_at(b, p[0], p[1], &lookup)?.0);
            out.extend_from_slice(&surface_at(b, q[0], q[1], &lookup)?.0);
        }
    }
    Ok(out)
}

/// The lines of the array's rectangles on the surface (cellLines): each edge in as many parts as the base wants.
pub fn cell_lines(b: &Base, cells: &[[F2; 4]]) -> Result<Vec<f64>, String> {
    let lookup = lookup_of(&b.grid);
    let parts = if b.flat { 1 } else { 4 };
    let mut out: Vec<f64> = Vec::new();
    for corners in cells {
        for k in 0..4 {
            let (p, q) = (corners[k], corners[(k + 1) % 4]);
            for m in 0..parts {
                let (fm, fp) = (m as f64, parts as f64);
                let from = surface_at(b, p[0] + ((q[0] - p[0]) * fm) / fp, p[1] + ((q[1] - p[1]) * fm) / fp, &lookup)?.0;
                let to = surface_at(b, p[0] + ((q[0] - p[0]) * (fm + 1.0)) / fp, p[1] + ((q[1] - p[1]) * (fm + 1.0)) / fp, &lookup)?.0;
                out.extend_from_slice(&from);
                out.extend_from_slice(&to);
            }
        }
    }
    Ok(out)
}

/// placeFaces for every cell of the layout at once (op 916, the TypeScript's itemMapper): each cell's copy of the item's
/// flat triangle list, the copies in cell order and each as long as the list. `ats` is each cell's anchor (u, v),
/// `boxed` the item box [x0, y0, z0, x1, y1], `opts` [sizeX, sizeY, scaleZ, rotation, flip] (flags as 1 or 0).
pub fn place_faces_all(b: &Base, tris: &[f64], ats: &[F2], boxed: &[f64], opts: &[f64]) -> Result<Vec<f64>, String> {
    let lookup = lookup_of(&b.grid);
    let (x0, y0, z0, x1, y1) = (boxed[0], boxed[1], boxed[2], boxed[3], boxed[4]);
    let (size_x, size_y) = (opts[0], opts[1]);
    let (scale_z, rotation, flip) = (opts[2] == 1.0, opts[3], opts[4] == 1.0);
    let (w, h) = (x1 - x0, y1 - y0);
    let kx = if w > 1e-9 { size_x / w } else if h > 1e-9 { size_y / h } else { 1.0 };
    let ky = if h > 1e-9 { size_y / h } else { kx };
    let kz = if scale_z { (kx + ky) / 2.0 } else { 1.0 };
    let (mx, my) = ((x0 + x1) / 2.0, (y0 + y1) / 2.0);
    let angle = (rotation * PI) / 180.0;
    let (c, s) = (js::cos(angle), js::sin(angle));
    let side = if flip { -1.0 } else { 1.0 };
    let n = tris.len() / 3 * 3;
    let mut out: Vec<f64> = Vec::with_capacity(n * ats.len());
    for at in ats {
        let start = out.len();
        for p in tris.chunks_exact(3) {
            let (x, y) = ((p[0] - mx) * kx, (p[1] - my) * ky);
            let (point, normal) = surface_at(b, at[0] + x * c - y * s, at[1] + x * s + y * c, &lookup)?;
            let q = add3(point, scale3(normal, (p[2] - z0) * kz * side));
            out.extend_from_slice(&q);
        }
        if flip {
            // the other side of the surface is the mirror of this: swap the second and third corner of each triangle
            let copy = &mut out[start..];
            let mut i = 0;
            while i + 8 < copy.len() {
                for k in 0..3 {
                    copy.swap(i + 3 + k, i + 6 + k);
                }
                i += 9;
            }
        }
    }
    Ok(out)
}

fn pairs(f: &[f64]) -> Vec<F2> {
    f.chunks_exact(2).map(|c| [c[0], c[1]]).collect()
}

fn triples(f: &[f64]) -> Vec<V3> {
    f.chunks_exact(3).map(|c| [c[0], c[1], c[2]]).collect()
}

fn read_f64s(v: &Value) -> Result<Vec<f64>, String> {
    match v {
        Value::F64s(f) => Ok(f.clone()),
        _ => Err("the surface's numbers must be a Float64Array".into()),
    }
}

fn read_num(v: &Value) -> Result<f64, String> {
    v.as_f64().ok_or_else(|| "a surface number must be a number".to_string())
}

fn v3_of(f: &[f64]) -> Result<V3, String> {
    if f.len() == 3 {
        Ok([f[0], f[1], f[2]])
    } else {
        Err("a point must have three numbers".into())
    }
}

fn read_rims(v: &Value) -> Result<Vec<Vec<F2>>, String> {
    match v {
        Value::Arr(items) => items.iter().map(|r| read_f64s(r).map(|f| pairs(&f))).collect(),
        _ => Err("the rims must be an array".into()),
    }
}

fn read_grid(v: &Value) -> Result<Vec<(String, Vec<usize>)>, String> {
    match v {
        Value::Arr(items) => items
            .iter()
            .map(|e| match e {
                Value::Arr(kv) if kv.len() == 2 => {
                    let key = kv[0].as_str().ok_or_else(|| "a grid key must be a string".to_string())?.to_string();
                    let list = read_f64s(&kv[1])?;
                    Ok((key, list.iter().map(|&x| x as usize).collect()))
                }
                _ => Err("a grid entry must be a key and its triangles".to_string()),
            })
            .collect(),
        _ => Err("the grid must be an array".into()),
    }
}

/// The base from its flat wire (baseWire in the TypeScript), slots 0 to 15.
fn read_base(input: &Value) -> Result<Base, String> {
    Ok(Base {
        centre: v3_of(&read_f64s(input.at(0))?)?,
        ex: v3_of(&read_f64s(input.at(1))?)?,
        ey: v3_of(&read_f64s(input.at(2))?)?,
        normal: v3_of(&read_f64s(input.at(3))?)?,
        width: read_num(input.at(4))?,
        height: read_num(input.at(5))?,
        flat: matches!(input.at(6), Value::Bool(true)),
        depth: read_num(input.at(7))?,
        points: triples(&read_f64s(input.at(8))?),
        triangles: triples(&read_f64s(input.at(9))?).iter().map(|t| [t[0] as usize, t[1] as usize, t[2] as usize]).collect(),
        uv: pairs(&read_f64s(input.at(10))?),
        face_normals: triples(&read_f64s(input.at(11))?),
        point_normals: triples(&read_f64s(input.at(12))?),
        rims: read_rims(input.at(13))?,
        grid: read_grid(input.at(14))?,
        cell: read_num(input.at(15))?,
    })
}

fn nums(v: &[f64]) -> Value {
    Value::Nums(v.to_vec())
}

fn base_value(b: &Base) -> Value {
    let tri = |t: &[usize; 3]| Value::Nums(vec![t[0] as f64, t[1] as f64, t[2] as f64]);
    Value::Obj(vec![
        (Key::from("centre"), nums(&b.centre)),
        (Key::from("ex"), nums(&b.ex)),
        (Key::from("ey"), nums(&b.ey)),
        (Key::from("normal"), nums(&b.normal)),
        (Key::from("width"), Value::Num(b.width)),
        (Key::from("height"), Value::Num(b.height)),
        (Key::from("flat"), Value::Bool(b.flat)),
        (Key::from("depth"), Value::Num(b.depth)),
        (Key::from("points"), Value::Arr(b.points.iter().map(|p| nums(p)).collect())),
        (Key::from("triangles"), Value::Arr(b.triangles.iter().map(tri).collect())),
        (Key::from("uv"), Value::Arr(b.uv.iter().map(|p| nums(p)).collect())),
        (Key::from("faceNormals"), Value::Arr(b.face_normals.iter().map(|p| nums(p)).collect())),
        (Key::from("pointNormals"), Value::Arr(b.point_normals.iter().map(|p| nums(p)).collect())),
        (Key::from("rims"), Value::Arr(b.rims.iter().map(|r| Value::Arr(r.iter().map(|p| nums(p)).collect())).collect())),
        (
            Key::from("grid"),
            Value::Arr(b.grid.iter().map(|(k, l)| Value::Arr(vec![Value::Str(k.clone()), Value::Nums(l.iter().map(|&i| i as f64).collect())])).collect()),
        ),
        (Key::from("cell"), Value::Num(b.cell)),
    ])
}

fn layout_value(l: &Layout) -> Value {
    Value::Obj(vec![
        (
            Key::from("cells"),
            Value::Arr(
                l.cells
                    .iter()
                    .map(|c| {
                        Value::Obj(vec![
                            (Key::from("at"), nums(&c.at)),
                            (Key::from("corners"), Value::Arr(c.corners.iter().map(|p| nums(p)).collect())),
                            (Key::from("onEdge"), Value::Bool(c.on_edge)),
                        ])
                    })
                    .collect(),
            ),
        ),
        (Key::from("sizeX"), Value::Num(l.size_x)),
        (Key::from("sizeY"), Value::Num(l.size_y)),
    ])
}

/// itemBox: the box all the items' points lie in, or None for no points (itemBox).
fn item_box(lists: &[Vec<f64>]) -> Option<[f64; 5]> {
    let (mut x0, mut y0, mut z0, mut x1, mut y1) = (f64::INFINITY, f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    for list in lists {
        let mut i = 0;
        while i + 2 < list.len() {
            x0 = js_min(x0, list[i]);
            x1 = js_max(x1, list[i]);
            y0 = js_min(y0, list[i + 1]);
            y1 = js_max(y1, list[i + 1]);
            z0 = js_min(z0, list[i + 2]);
            i += 3;
        }
    }
    if x0 == f64::INFINITY {
        None
    } else {
        Some([x0, y0, z0, x1, y1])
    }
}

/// The module's operations of this file: 11 baseSurface, 12 arrayLayout, 13 cellLines, 14 rimLines, 15 itemBox, 16 placeFaces for every cell.
pub fn call(own: u32, input: Value) -> Result<Value, String> {
    match own {
        11 => {
            let flat = read_f64s(input.at(0))?;
            Ok(match base_surface(&flat)? {
                Err(why) => Value::Str(why),
                Ok(b) => base_value(&b),
            })
        }
        12 => {
            // [width, height, rims, numbers (13), omit]
            let (width, height) = (read_num(input.at(0))?, read_num(input.at(1))?);
            let rims = read_rims(input.at(2))?;
            let n = read_f64s(input.at(3))?;
            if n.len() != 13 {
                return Err("the layout's numbers must be 13".into());
            }
            let o = Opts {
                origin_x: n[0],
                origin_y: n[1],
                rotation: n[2],
                mode_x_count: n[3] == 1.0,
                mode_y_count: n[4] == 1.0,
                count_x: n[5],
                count_y: n[6],
                distance_x: n[7],
                distance_y: n[8],
                offset_x: n[9],
                offset_y: n[10],
                shift_x: n[11],
                shift_y: n[12],
            };
            let omit = matches!(input.at(4), Value::Bool(true));
            Ok(match layout(width, height, &rims, &o, omit)? {
                Err(why) => Value::Str(why),
                Ok(l) => layout_value(&l),
            })
        }
        13 => {
            // [the base (slots 0 to 15), the cells' corners (8 numbers each)]
            let b = read_base(&input)?;
            let f = read_f64s(input.at(16))?;
            let cells: Vec<[F2; 4]> = f.chunks_exact(8).map(|c| [[c[0], c[1]], [c[2], c[3]], [c[4], c[5]], [c[6], c[7]]]).collect();
            Ok(Value::Nums(cell_lines(&b, &cells)?))
        }
        14 => {
            let b = read_base(&input)?;
            Ok(Value::Nums(rim_lines(&b)?))
        }
        15 => {
            let lists = match input.as_arr() {
                Some(items) => items.iter().map(read_f64s).collect::<Result<Vec<_>, _>>()?,
                None => return Err("the items' lists must be an array".into()),
            };
            Ok(match item_box(&lists) {
                None => Value::Null,
                Some([x0, y0, z0, x1, y1]) => Value::Obj(vec![
                    (Key::from("x0"), Value::Num(x0)),
                    (Key::from("y0"), Value::Num(y0)),
                    (Key::from("z0"), Value::Num(z0)),
                    (Key::from("x1"), Value::Num(x1)),
                    (Key::from("y1"), Value::Num(y1)),
                ]),
            })
        }
        16 => {
            // [the base (slots 0 to 15), the item's flat triangles, each cell's anchor (2 numbers), the item box (5), the options (5)]
            let b = read_base(&input)?;
            let tris = read_f64s(input.at(16))?;
            let ats = pairs(&read_f64s(input.at(17))?);
            let boxed = read_f64s(input.at(18))?;
            let opts = read_f64s(input.at(19))?;
            if boxed.len() != 5 || opts.len() != 5 {
                return Err("the item box and options must be 5 numbers each".into());
            }
            Ok(Value::Nums(place_faces_all(&b, &tris, &ats, &boxed, &opts)?))
        }
        _ => Err(format!("no operation {own} in surface")),
    }
}
