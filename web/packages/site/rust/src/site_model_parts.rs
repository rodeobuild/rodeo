//! siteModelParts.ts in Rust: the site model's redraw assembly as flat lists (module 50, ops 5001 to 5006). Each
//! function does what its TypeScript does step for step (the same loops and arithmetic, in the same order), so the
//! lists are the same to the bit. A case the module does not take (a surface with no grid to look in, a non-finite
//! value) goes back as to_typescript, and the TypeScript answers.
//!
//! 5001 contourPlan: one surface's contour lines at each level, gapped by their labels, with the labels' places.
//! 5002 planBands: the elevation bands, slope bands, cut and fill and triangle outlines of a plan, in order.
//! 5003 solidParts: the 3D faces of a model (mesh, grid, layer cake, skirt), the 3D contour lines and the mesh's raise.
//! 5004 stripeParts: the striped border's rings and stripes.
//! 5005 figureNumbers: the areas, volumes and cut and fill of the existing and proposed surfaces.
//! 5006 contourLevelLines: a surface's contour lines at a list of levels.

use crate::site_model::{contour_lines, surface_of, Ground};
use crate::terrain_chain::{edge_loops, nearest_on};
use crate::{indices, points2, points3};
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};
use rodeo_geom::geom::P;
use std::collections::HashMap;

type Pt3 = [f64; 3];

const ELEVATION_BANDS: usize = 8;
const SLOPE_CATEGORIES: [f64; 4] = [5.0, 10.0, 20.0, 33.0];
const CUT_FILL_TOLERANCE: f64 = 1.0;
const MAX_STRIPES: f64 = 600.0;
const MAX_GRID_CELLS: f64 = 40000.0;
const SLOT_ELEVATION: f64 = 100.0;
const SLOT_SLOPE: f64 = 200.0;
const SLOT_TERRAIN: f64 = 300.0;
const SLOT_SKIRT: f64 = 301.0;

/// A surface as the module holds it: its points (x, y, z) and triangles.
#[derive(Clone)]
struct Surf {
    points: Vec<Pt3>,
    triangles: Vec<usize>,
}

/// A contour line or a line of a plan: its points and whether it is closed.
#[derive(Clone)]
struct Line {
    pts: Vec<P>,
    closed: bool,
}

fn pt(x: f64, y: f64) -> P {
    P { x, y }
}

fn f64s_of(v: &Value) -> Result<Vec<f64>, String> {
    match v {
        Value::F64s(f) => Ok(f.to_vec()),
        _ => Err("the list must be a Float64Array".into()),
    }
}

/// The surface at inputs (at, at + 1): points in threes, and the triangles.
fn surf_at(input: &Value, at: usize) -> Result<Surf, String> {
    let points = points3(input.at(at))?;
    let triangles = indices(input.at(at + 1), points.len())?;
    Ok(Surf { points, triangles })
}

/// A border ring when there is one of at least three points (as surfaceOf takes it), else None.
fn border_of(input: &Value, at: usize, has: bool) -> Result<Option<Vec<P>>, String> {
    if !has {
        return Ok(None);
    }
    let ring: Vec<P> = points2(input.at(at))?.into_iter().map(|p| pt(p[0], p[1])).collect();
    Ok(if ring.len() >= 3 { Some(ring) } else { None })
}

fn ground_of(s: &Surf) -> Result<Ground, String> {
    Ground::new(s.points.clone(), s.triangles.clone()).ok_or_else(|| to_typescript("the surface has no grid to look in"))
}

/// heightRange over the triangles' corners (min, max; infinities when there are none).
fn height_range(s: &Surf) -> (f64, f64) {
    let mut min = f64::INFINITY;
    let mut max = f64::NEG_INFINITY;
    for &i in &s.triangles {
        let z = s.points[i][2];
        if z < min {
            min = z;
        }
        if z > max {
            max = z;
        }
    }
    (min, max)
}

/// boxOf: the bounds of all the points (x0, y0, x1, y1).
fn box_of(s: &Surf) -> (f64, f64, f64, f64) {
    let (mut x0, mut y0, mut x1, mut y1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    for p in &s.points {
        if p[0] < x0 {
            x0 = p[0];
        }
        if p[1] < y0 {
            y0 = p[1];
        }
        if p[0] > x1 {
            x1 = p[0];
        }
        if p[1] > y1 {
            y1 = p[1];
        }
    }
    (x0, y0, x1, y1)
}

/// contourLines as a Line list.
fn lines_at(s: &Surf, z: f64) -> Vec<Line> {
    contour_lines(&s.points, &s.triangles, z).into_iter().map(|(pts, closed)| Line { pts: pts.into_iter().map(|p| pt(p[0], p[1])).collect(), closed }).collect()
}

/// smoothed: each line's corners cut twice.
fn smoothed(line: &Line) -> Line {
    let mut points = line.pts.clone();
    for _pass in 0..2 {
        let mut out: Vec<P> = Vec::new();
        let count = points.len();
        if !line.closed {
            out.push(points[0]);
        }
        let steps = if line.closed { count } else { count - 1 };
        for i in 0..steps {
            let a = points[i];
            let b = points[(i + 1) % count];
            out.push(pt(a.x * 0.75 + b.x * 0.25, a.y * 0.75 + b.y * 0.25));
            out.push(pt(a.x * 0.25 + b.x * 0.75, a.y * 0.25 + b.y * 0.75));
        }
        if !line.closed {
            out.push(points[count - 1]);
        }
        points = out;
    }
    Line { pts: points, closed: line.closed }
}

/// lineLength: the sum of the runs along a line (closed: back to its start).
fn line_length(line: &Line) -> f64 {
    let mut sum = 0.0;
    let n = line.pts.len();
    let steps = if line.closed { n } else { n.saturating_sub(1) };
    for i in 0..steps {
        let (a, b) = (line.pts[i], line.pts[(i + 1) % n]);
        sum += js::hypot(&[b.x - a.x, b.y - a.y]);
    }
    sum
}

/// labelStations: `count` stations, evenly along a line.
fn label_stations(line: &Line, count: usize) -> Vec<f64> {
    let length = line_length(line);
    (0..count).map(|k| ((k as f64 + 0.5) * length) / count as f64).collect()
}

/// sliced: the piece of a line between two distances along it.
fn sliced(points: &[P], from: f64, to: f64) -> Vec<P> {
    let mut out: Vec<P> = Vec::new();
    let mut gone = 0.0;
    for i in 0..points.len().saturating_sub(1) {
        let (a, b) = (points[i], points[i + 1]);
        let run = js::hypot(&[b.x - a.x, b.y - a.y]);
        let at = |d: f64| -> P {
            if run > 0.0 {
                pt(a.x + ((b.x - a.x) * (d - gone)) / run, a.y + ((b.y - a.y) * (d - gone)) / run)
            } else {
                a
            }
        };
        if gone + run >= from && gone <= to {
            if out.is_empty() {
                out.push(at(js::max(from, gone)));
            }
            out.push(at(js::min(to, gone + run)));
        }
        gone += run;
    }
    out
}

/// gappedLine: a line in pieces, with a gap of `gap` at each station along it. Without stations it is the line itself.
fn gapped_line(line: &Line, stations: &[f64], gap: f64) -> Vec<Line> {
    if stations.is_empty() {
        return vec![line.clone()];
    }
    let points: Vec<P> = if line.closed {
        let mut v = line.pts.clone();
        v.push(line.pts[0]);
        v
    } else {
        line.pts.clone()
    };
    let length = line_length(line);
    let mut pieces: Vec<Vec<P>> = Vec::new();
    let mut from = 0.0;
    for &at in stations {
        if at - gap / 2.0 > from {
            pieces.push(sliced(&points, from, at - gap / 2.0));
        }
        from = at + gap / 2.0;
    }
    if from < length {
        pieces.push(sliced(&points, from, length));
    }
    // a loop's first and last pieces meet where it starts
    if line.closed && pieces.len() > 1 {
        let last = pieces.pop().unwrap_or_default();
        let mut first: Vec<P> = last;
        first.extend(pieces[0].iter().skip(1).copied());
        pieces[0] = first;
    }
    pieces.into_iter().filter(|p| p.len() >= 2).map(|pts| Line { pts, closed: false }).collect()
}

/// labelPlace: where a label at a distance along a line goes, and its angle in degrees.
fn label_place(line: &Line, distance: f64, ground: &Ground) -> (P, f64) {
    let n = line.pts.len();
    let last = if line.closed { n } else { n - 1 };
    let mut gone = 0.0;
    for i in 0..last {
        let (a, b) = (line.pts[i], line.pts[(i + 1) % n]);
        let run = js::hypot(&[b.x - a.x, b.y - a.y]);
        if gone + run < distance && i + 1 < last {
            gone += run;
            continue;
        }
        let t = if run > 0.0 { js::min(1.0, (distance - gone) / run) } else { 0.0 };
        let at = pt(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t);
        let mut angle = js::atan2(b.y - a.y, b.x - a.x);
        let d = js::max(run, 1.0);
        let up = ground.at(at.x - js::sin(angle) * d, at.y + js::cos(angle) * d);
        let down = ground.at(at.x + js::sin(angle) * d, at.y - js::cos(angle) * d);
        if let (Some(u), Some(dn)) = (up, down) {
            if u < dn {
                angle += std::f64::consts::PI;
            }
        }
        if js::cos(angle) < -1e-6 {
            angle += std::f64::consts::PI;
        }
        return (at, js::rem((angle * 180.0) / std::f64::consts::PI + 540.0, 360.0) - 180.0);
    }
    (line.pts[0], 0.0)
}

/// placedStations: for each line, the distances along it of the labels placed on it (each on the line nearest it).
fn placed_stations(lines: &[Line], labels: &[P]) -> Vec<Vec<f64>> {
    let mut out: Vec<Vec<f64>> = lines.iter().map(|_| Vec::new()).collect();
    for &label in labels {
        let mut best: Option<usize> = None;
        let mut least = f64::INFINITY;
        let mut run = 0.0;
        for (i, line) in lines.iter().enumerate() {
            let near = nearest_on(label, &line.pts, line.closed);
            if near.off < least {
                best = Some(i);
                least = near.off;
                run = near.run;
            }
        }
        if let Some(i) = best {
            out[i].push(run);
        }
    }
    for stations in out.iter_mut() {
        js::sort_by(stations, |a, b| a - b);
    }
    out
}

/// contourLevels: the levels in a range, counted from the offset, each `multiple`th a major one.
fn contour_levels(min: f64, max: f64, interval: f64, multiple: f64, offset: f64) -> Vec<(f64, bool)> {
    if !(interval > 0.0) || max < min {
        return Vec::new();
    }
    let first = ((min - offset) / interval).ceil();
    let last = ((max - offset) / interval).floor();
    let mut out = Vec::new();
    let mut k = first;
    while k <= last {
        let z = offset + k * interval;
        let major = multiple > 0.0 && js::rem(js::rem(k, multiple) + multiple, multiple) == 0.0;
        out.push((z, major));
        k += 1.0;
    }
    out
}

/// bandPieces' clippedAt: the ring kept above (or below) a level, with its cut edges along the level.
fn clipped_at(ring: &[Pt3], level: f64, above: bool) -> Vec<Pt3> {
    let mut out: Vec<Pt3> = Vec::new();
    for i in 0..ring.len() {
        let p = ring[i];
        let q = ring[(i + 1) % ring.len()];
        let p_in = if above { p[2] >= level } else { p[2] <= level };
        let q_in = if above { q[2] >= level } else { q[2] <= level };
        if p_in {
            out.push(p);
        }
        if p_in != q_in {
            let t = (level - p[2]) / (q[2] - p[2]);
            out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, level]);
        }
    }
    out
}

/// bandPieces: the surface cut along the rising levels into pieces, each in one band (0 below the first level).
fn band_pieces(s: &Surf, levels: &[f64]) -> Vec<(usize, Vec<Pt3>)> {
    let mut out: Vec<(usize, Vec<Pt3>)> = Vec::new();
    for tri in s.triangles.chunks_exact(3) {
        let mut rest: Vec<Pt3> = vec![s.points[tri[0]], s.points[tri[1]], s.points[tri[2]]];
        let low = js::min_of(&[rest[0][2], rest[1][2], rest[2][2]]);
        let high = js::max_of(&[rest[0][2], rest[1][2], rest[2][2]]);
        for band in 0..=levels.len() {
            let top = levels.get(band).copied();
            match top {
                None => {
                    out.push((band, rest));
                    break;
                }
                Some(t) if high <= t => {
                    out.push((band, rest));
                    break;
                }
                Some(t) => {
                    if low >= t {
                        continue;
                    }
                    let below = clipped_at(&rest, t, false);
                    if below.len() >= 3 {
                        out.push((band, below));
                    }
                    rest = clipped_at(&rest, t, true);
                    if rest.len() < 3 {
                        break;
                    }
                }
            }
        }
    }
    out
}

/// surfaceOf with a border already read as its ring (None when there is none).
fn surface_through(raw: &[Pt3], border: Option<&[P]>) -> Option<Surf> {
    surface_of(raw, border).map(|(points, triangles)| Surf { points, triangles })
}

/// differenceSurface: how far proposed stands above existing, over every point of either.
fn difference_surface(existing: &Surf, proposed: &Surf, ex: &Ground, pr: &Ground, border: Option<&[P]>) -> Option<Surf> {
    let mut points: Vec<Pt3> = Vec::new();
    for p in proposed.points.iter().chain(existing.points.iter()) {
        let was = ex.at(p[0], p[1]);
        let now = pr.at(p[0], p[1]);
        if let (Some(w), Some(n)) = (was, now) {
            points.push([p[0], p[1], n - w]);
        }
    }
    surface_through(&points, border)
}

/// slopePercent over a triangle's corners.
fn slope_percent(a: Pt3, b: Pt3, c: Pt3) -> f64 {
    let (ux, uy, uz) = (b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    let (vx, vy, vz) = (c[0] - a[0], c[1] - a[1], c[2] - a[2]);
    let nz = ux * vy - uy * vx;
    if nz == 0.0 {
        f64::INFINITY
    } else {
        (js::hypot(&[uy * vz - uz * vy, uz * vx - ux * vz]) / nz.abs()) * 100.0
    }
}

/// slopeBand: the band of a triangle's slope (one more than the last category when steeper than all).
fn slope_band(a: Pt3, b: Pt3, c: Pt3) -> usize {
    let percent = slope_percent(a, b, c);
    SLOPE_CATEGORIES.iter().position(|&top| percent <= top).unwrap_or(SLOPE_CATEGORIES.len())
}

/// elevationLevels: the seven levels between a range's ends.
fn elevation_levels(min: f64, max: f64) -> Vec<f64> {
    (0..ELEVATION_BANDS - 1).map(|i| min + ((max - min) * (i as f64 + 1.0)) / ELEVATION_BANDS as f64).collect()
}

/// The faces of a surface grouped by a band, the groups in the order each band first comes (a Map's order).
fn group_order<K: Copy + Eq + std::hash::Hash>(entries: Vec<(K, Vec<f64>)>) -> Vec<(K, Vec<Vec<f64>>)> {
    let mut index: HashMap<K, usize> = HashMap::new();
    let mut out: Vec<(K, Vec<Vec<f64>>)> = Vec::new();
    for (k, face) in entries {
        match index.get(&k) {
            Some(&i) => out[i].1.push(face),
            None => {
                index.insert(k, out.len());
                out.push((k, vec![face]));
            }
        }
    }
    out
}

/// faceOf: a triangle as a face of nine numbers, its heights lifted.
fn face_of(a: Pt3, b: Pt3, c: Pt3, lift: f64) -> Vec<f64> {
    vec![a[0], a[1], a[2] + lift, b[0], b[1], b[2] + lift, c[0], c[1], c[2] + lift]
}

/// The edge of a surface as loops of indices, as edgeLoops gives them.
fn loops_of(s: &Surf) -> Vec<Vec<usize>> {
    edge_loops(&s.triangles)
}

fn skirt_faces(s: &Surf, base: f64, lift: f64) -> Vec<Vec<f64>> {
    let mut faces: Vec<Vec<f64>> = Vec::new();
    for lp in loops_of(s) {
        for (k, &i) in lp.iter().enumerate() {
            let a = s.points[i];
            let b = s.points[lp[(k + 1) % lp.len()]];
            faces.push(vec![a[0], a[1], a[2] + lift, a[0], a[1], base + lift, b[0], b[1], base + lift, b[0], b[1], b[2] + lift]);
        }
    }
    for tri in s.triangles.chunks_exact(3) {
        let (a, b, c) = (s.points[tri[0]], s.points[tri[1]], s.points[tri[2]]);
        faces.push(vec![a[0], a[1], base + lift, c[0], c[1], base + lift, b[0], b[1], base + lift]);
    }
    faces
}

/// A grid cell: its four corners at the surface's height, counter-clockwise from above.
struct Cell {
    corners: [Pt3; 4],
}

fn cell_height(c: &Cell) -> f64 {
    (c.corners[0][2] + c.corners[1][2] + c.corners[2][2] + c.corners[3][2]) / 4.0
}

fn cell_face(c: &Cell, lift: f64) -> Vec<f64> {
    c.corners.iter().flat_map(|p| [p[0], p[1], p[2] + lift]).collect()
}

fn column_faces(c: &Cell, base: f64, lift: f64) -> Vec<Vec<f64>> {
    let top = cell_height(c) + lift;
    let low = base + lift;
    let mut faces = vec![c.corners.iter().flat_map(|p| [p[0], p[1], top]).collect::<Vec<f64>>()];
    for i in 0..4 {
        let (a, b) = (c.corners[i], c.corners[(i + 1) % 4]);
        faces.push(vec![a[0], a[1], low, b[0], b[1], low, b[0], b[1], top, a[0], a[1], top]);
    }
    faces
}

/// gridCells: the square cells of a grid whose corners are all on the surface.
fn grid_cells(ground: &Ground, box_: (f64, f64, f64, f64), spacing: f64) -> Result<Vec<Cell>, String> {
    let (x0, y0, x1, y1) = box_;
    let nxf = js::max(1.0, ((x1 - x0) / spacing).ceil());
    let nyf = js::max(1.0, ((y1 - y0) / spacing).ceil());
    if !nxf.is_finite() || !nyf.is_finite() {
        return Err(to_typescript("the grid has no finite size"));
    }
    let corner = |i: usize, j: usize| -> Option<Pt3> {
        let x = js::min(x1, x0 + i as f64 * spacing);
        let y = js::min(y1, y0 + j as f64 * spacing);
        ground.at(x, y).map(|z| [x, y, z])
    };
    let mut out = Vec::new();
    for i in 0..(nxf as usize) {
        for j in 0..(nyf as usize) {
            if let (Some(a), Some(b), Some(c), Some(d)) = (corner(i, j), corner(i + 1, j), corner(i + 1, j + 1), corner(i, j + 1)) {
                out.push(Cell { corners: [a, b, c, d] });
            }
        }
    }
    Ok(out)
}

/// terracedFaces: a layer cake of flat tops at each level, walls along the contours, and sides down to the base.
fn terraced_faces(s: &Surf, levels: &[f64], base: f64, lift: f64) -> Vec<(usize, Vec<f64>)> {
    let top_of = |band: usize| -> f64 { if band > 0 { levels[band - 1] } else { base } };
    let mut out: Vec<(usize, Vec<f64>)> = Vec::new();
    for (band, ring) in band_pieces(s, levels) {
        let top = top_of(band);
        out.push((band, ring.iter().flat_map(|p| [p[0], p[1], top + lift]).collect()));
    }
    for (i, &level) in levels.iter().enumerate() {
        for line in lines_at(s, level) {
            let n = line.pts.len();
            let steps = if line.closed { n } else { n - 1 };
            for k in 0..steps {
                let (a, b) = (line.pts[k], line.pts[(k + 1) % n]);
                out.push((i, vec![a.x, a.y, top_of(i) + lift, b.x, b.y, top_of(i) + lift, b.x, b.y, level + lift, a.x, a.y, level + lift]));
            }
        }
    }
    for lp in loops_of(s) {
        for (k, &index) in lp.iter().enumerate() {
            let a = s.points[index];
            let b = s.points[lp[(k + 1) % lp.len()]];
            let mut crossings: Vec<f64> = levels.iter().filter(|&&l| (a[2] - l) * (b[2] - l) < 0.0).map(|&l| (l - a[2]) / (b[2] - a[2])).collect();
            js::sort_by(&mut crossings, |x, y| x - y);
            let mut stops = vec![0.0];
            stops.extend(crossings);
            stops.push(1.0);
            for i in 0..stops.len() - 1 {
                let mid = a[2] + (b[2] - a[2]) * ((stops[i] + stops[i + 1]) / 2.0);
                let band = levels.iter().filter(|&&l| l <= mid).count();
                let top = top_of(band);
                if top <= base {
                    continue;
                }
                let (x0, y0) = (a[0] + (b[0] - a[0]) * stops[i], a[1] + (b[1] - a[1]) * stops[i]);
                let (x1, y1) = (a[0] + (b[0] - a[0]) * stops[i + 1], a[1] + (b[1] - a[1]) * stops[i + 1]);
                out.push((band, vec![x0, y0, base + lift, x1, y1, base + lift, x1, y1, top + lift, x0, y0, top + lift]));
            }
        }
    }
    out
}

/// The 3D parts' group list: a slot and a list of faces each.
#[derive(Default)]
struct Parts {
    groups: Vec<f64>,
    sizes: Vec<f64>,
    faces: Vec<f64>,
}

impl Parts {
    fn part(&mut self, list: &[Vec<f64>], slot: f64) {
        if list.is_empty() {
            return;
        }
        self.groups.push(slot);
        self.groups.push(list.len() as f64);
        for face in list {
            self.sizes.push(face.len() as f64);
            self.faces.extend_from_slice(face);
        }
    }

    /// byBand: faces grouped by band (in the order the bands come), each band's slot is `slot + band`.
    fn by_band(&mut self, entries: Vec<(usize, Vec<f64>)>, slot: f64) {
        for (band, list) in group_order(entries) {
            self.part(&list, slot + band as f64);
        }
    }
}

fn none_parts() -> Value {
    Obj::new()
        .set("none", 1.0)
        .set("raised", 0.0)
        .set("groups", Value::F64s(Vec::new().into()))
        .set("sizes", Value::F64s(Vec::new().into()))
        .set("faces", Value::F64s(Vec::new().into()))
        .set("lines", Value::F64s(Vec::new().into()))
        .set("linePts", Value::F64s(Vec::new().into()))
        .into()
}

fn op_contour_plan(input: &Value) -> Result<Value, String> {
    let s = surf_at(input, 0)?;
    let zs = f64s_of(input.at(2))?;
    let majors = f64s_of(input.at(3))?;
    let widths = f64s_of(input.at(4))?;
    let flags = f64s_of(input.at(5))?;
    let placed_flat = f64s_of(input.at(6))?;
    if zs.len() != majors.len() || zs.len() != widths.len() || flags.len() < 7 {
        return Err(to_typescript("the levels and flags do not match"));
    }
    let smooth = flags[0] == 1.0;
    let stations = flags[1];
    let auto = flags[2];
    let min_distance = flags[3];
    let max_labels = flags[4];
    let tolerance = flags[5];
    let faint = flags[6] == 1.0;
    let ground = ground_of(&s)?;
    let placed: Vec<P> = placed_flat.chunks_exact(3).map(|c| pt(c[0], c[1])).collect();
    let placed_z: Vec<f64> = placed_flat.chunks_exact(3).map(|c| c[2]).collect();
    let mut meta: Vec<f64> = Vec::new();
    let mut pts: Vec<f64> = Vec::new();
    for index in 0..zs.len() {
        let z = zs[index];
        let major = majors[index] == 1.0;
        let width = widths[index];
        let mut lines = lines_at(&s, z);
        if smooth {
            lines = lines.iter().map(smoothed).collect();
        }
        let by_hand = if stations == 1.0 {
            let here: Vec<P> = placed.iter().zip(placed_z.iter()).filter(|(_, &lz)| (lz - z).abs() < tolerance).map(|(p, _)| *p).collect();
            Some(placed_stations(&lines, &here))
        } else {
            None
        };
        for (i, line) in lines.iter().enumerate() {
            let stations_here: Vec<f64> = if let Some(by) = &by_hand {
                by[i].clone()
            } else if stations == 2.0 {
                Vec::new()
            } else {
                automatic_stations(line, major, width, auto, min_distance, max_labels)
            };
            for piece in gapped_line(line, &stations_here, width) {
                meta.extend_from_slice(&[0.0, (if faint { 2.0 } else { 0.0 }) + if major { 1.0 } else { 0.0 }, index as f64, piece.pts.len() as f64, if piece.closed { 1.0 } else { 0.0 }, 0.0]);
                for p in &piece.pts {
                    pts.push(p.x);
                    pts.push(p.y);
                }
            }
            for &at in &stations_here {
                let (p, angle) = label_place(line, at, &ground);
                meta.extend_from_slice(&[1.0, 0.0, index as f64, 1.0, 0.0, angle]);
                pts.push(p.x);
                pts.push(p.y);
            }
        }
    }
    Ok(Obj::new().set("meta", Value::F64s(meta.into())).set("pts", Value::F64s(pts.into())).into())
}

/// automaticStations: the stations of a line whose labels place themselves (auto: 0 none, 1 all, 2 majors only).
fn automatic_stations(line: &Line, major: bool, width: f64, auto: f64, min_distance: f64, max_labels: f64) -> Vec<f64> {
    if auto == 0.0 || (auto == 2.0 && !major) {
        return Vec::new();
    }
    let length = line_length(line);
    if length < width * 3.0 {
        return Vec::new();
    }
    let most = js::max(1.0, max_labels.floor());
    let count = js::max(1.0, js::min(most, if min_distance > 0.0 { (length / min_distance).floor() } else { most }));
    label_stations(line, count as usize)
}

fn op_plan_bands(input: &Value) -> Result<Value, String> {
    let existing = surf_at(input, 0)?;
    let proposed = surf_at(input, 2)?;
    let flags = f64s_of(input.at(4))?;
    if flags.len() < 8 {
        return Err(to_typescript("the flags do not match"));
    }
    let main_is_existing = flags[0] == 1.0;
    let (range_min, range_max) = (flags[1], flags[2]);
    let (elevation, slope, cut_fill, triangles, both) = (flags[3] == 1.0, flags[4] == 1.0, flags[5] == 1.0, flags[6] == 1.0, flags[7] == 1.0);
    let border = border_of(input, 5, input.at(6).as_f64().unwrap_or(0.0) == 1.0)?;
    let main = if main_is_existing { &existing } else { &proposed };
    let mut meta: Vec<f64> = Vec::new();
    let mut pts: Vec<f64> = Vec::new();
    let mut polygon = |kind: f64, band: f64, ring: &[(f64, f64)]| {
        meta.extend_from_slice(&[kind, band, ring.len() as f64]);
        for &(x, y) in ring {
            pts.push(x);
            pts.push(y);
        }
    };
    if elevation {
        let levels = elevation_levels(range_min, range_max);
        for (band, ring) in band_pieces(main, &levels) {
            let xy: Vec<(f64, f64)> = ring.iter().map(|p| (p[0], p[1])).collect();
            polygon(0.0, band as f64, &xy);
        }
    }
    if slope {
        let entries: Vec<(usize, Vec<f64>)> = main.triangles.chunks_exact(3).map(|t| {
            let (a, b, c) = (main.points[t[0]], main.points[t[1]], main.points[t[2]]);
            (slope_band(a, b, c), face_of(a, b, c, 0.0))
        }).collect();
        for (band, list) in group_order(entries) {
            for f in list {
                polygon(1.0, band as f64, &[(f[0], f[1]), (f[3], f[4]), (f[6], f[7])]);
            }
        }
    }
    if cut_fill {
        let ex_ground = ground_of(&existing)?;
        let pr_ground = ground_of(&proposed)?;
        if let Some(diff) = difference_surface(&existing, &proposed, &ex_ground, &pr_ground, border.as_deref()) {
            for (band, ring) in band_pieces(&diff, &[-CUT_FILL_TOLERANCE, CUT_FILL_TOLERANCE]) {
                if band != 1 {
                    let xy: Vec<(f64, f64)> = ring.iter().map(|p| (p[0], p[1])).collect();
                    polygon(2.0, band as f64, &xy);
                }
            }
        }
    }
    if triangles {
        let surfaces: Vec<(&Surf, f64)> = if both { vec![(&existing, 1.0), (&proposed, 0.0)] } else { vec![(main, 0.0)] };
        for (surface, faint) in surfaces {
            for t in surface.triangles.chunks_exact(3) {
                let (a, b, c) = (surface.points[t[0]], surface.points[t[1]], surface.points[t[2]]);
                polygon(3.0, faint, &[(a[0], a[1]), (b[0], b[1]), (c[0], c[1])]);
            }
        }
    }
    Ok(Obj::new().set("meta", Value::F64s(meta.into())).set("pts", Value::F64s(pts.into())).into())
}

fn op_solid_parts(input: &Value) -> Result<Value, String> {
    let existing = surf_at(input, 0)?;
    let proposed = surf_at(input, 2)?;
    let flags = f64s_of(input.at(4))?;
    if flags.len() < 11 {
        return Err(to_typescript("the flags do not match"));
    }
    let display = flags[0];
    let style = flags[1];
    let mesh = flags[2] == 1.0;
    let contours = flags[3] == 1.0;
    let skirt = flags[4] == 1.0;
    let (min, range_min, lift, interval, offset, grid_spacing) = (flags[5], flags[6], flags[7], flags[8], flags[9], flags[10]);
    let border = border_of(input, 5, input.at(6).as_f64().unwrap_or(0.0) == 1.0)?;
    let base = js::min(min, range_min);
    let surface: Surf = if display == 0.0 {
        existing.clone()
    } else if display == 1.0 {
        proposed.clone()
    } else {
        let ex_ground = ground_of(&existing)?;
        let pr_ground = ground_of(&proposed)?;
        match difference_surface(&existing, &proposed, &ex_ground, &pr_ground, border.as_deref()) {
            None => return Ok(none_parts()),
            Some(diff) => Surf { points: diff.points.iter().map(|p| [p[0], p[1], p[2] + base]).collect(), triangles: diff.triangles },
        }
    };
    let (h_min, h_max) = height_range(&surface);
    let levels = elevation_levels(h_min, h_max);
    let band_for = |z: f64| levels.iter().filter(|&&l| l <= z).count();
    let mut parts = Parts::default();
    match style as u32 {
        1 => {
            let all: Vec<Vec<f64>> = surface.triangles.chunks_exact(3).map(|t| face_of(surface.points[t[0]], surface.points[t[1]], surface.points[t[2]], lift)).collect();
            parts.part(&all, SLOT_TERRAIN);
        }
        2 => {
            let entries: Vec<(usize, Vec<f64>)> = band_pieces(&surface, &levels)
                .into_iter()
                .flat_map(|(band, ring)| {
                    let face: Vec<f64> = ring.iter().flat_map(|q| [q[0], q[1], q[2] + lift]).collect();
                    Some((band, face))
                })
                .collect();
            parts.by_band(entries, SLOT_ELEVATION);
        }
        3 => {
            let entries: Vec<(usize, Vec<f64>)> = surface.triangles.chunks_exact(3).map(|t| {
                let (a, b, c) = (surface.points[t[0]], surface.points[t[1]], surface.points[t[2]]);
                (slope_band(a, b, c), face_of(a, b, c, lift))
            }).collect();
            for (band, list) in group_order(entries) {
                parts.part(&list, SLOT_SLOPE + band as f64);
            }
        }
        4..=7 => {
            let box_ = box_of(&surface);
            let spacing = js::max(grid_spacing, ((box_.2 - box_.0) * (box_.3 - box_.1) / MAX_GRID_CELLS).sqrt());
            let ground = ground_of(&surface)?;
            let cells = grid_cells(&ground, box_, spacing)?;
            match style as u32 {
                4 => {
                    let list: Vec<Vec<f64>> = cells.iter().map(|c| cell_face(c, lift)).collect();
                    parts.part(&list, SLOT_TERRAIN);
                }
                5 => {
                    let entries: Vec<(usize, Vec<f64>)> = cells.iter().map(|c| (band_for(cell_height(c)), cell_face(c, lift))).collect();
                    parts.by_band(entries, SLOT_ELEVATION);
                }
                6 => {
                    let entries: Vec<(usize, Vec<f64>)> = cells.iter().map(|c| (slope_band(c.corners[0], c.corners[1], c.corners[2]), cell_face(c, lift))).collect();
                    parts.by_band(entries, SLOT_SLOPE);
                }
                _ => {
                    let list: Vec<Vec<f64>> = cells.iter().flat_map(|c| column_faces(c, base, lift)).collect();
                    parts.part(&list, SLOT_TERRAIN);
                }
            }
        }
        8 | 9 => {
            let cont: Vec<f64> = contour_levels(h_min, h_max, interval, 0.0, offset).into_iter().map(|(z, _)| z).collect();
            let terraced = terraced_faces(&surface, &cont, base, lift);
            if style as u32 == 9 {
                let n = cont.len() as f64 + 1.0;
                let entries: Vec<(usize, Vec<f64>)> = terraced
                    .into_iter()
                    .map(|(band, face)| (js::min(ELEVATION_BANDS as f64 - 1.0, ((band as f64 / n) * ELEVATION_BANDS as f64).floor()) as usize, face))
                    .collect();
                parts.by_band(entries, SLOT_ELEVATION);
            } else {
                let list: Vec<Vec<f64>> = terraced.into_iter().map(|(_, face)| face).collect();
                parts.part(&list, SLOT_TERRAIN);
            }
        }
        _ => {}
    }
    if mesh && display != 2.0 && skirt {
        let list = skirt_faces(&surface, base, lift);
        parts.part(&list, SLOT_SKIRT);
    }
    let raised = lift + js::max((h_max - h_min) / 300.0, 5.0);
    let mut lines: Vec<f64> = Vec::new();
    let mut line_pts: Vec<f64> = Vec::new();
    if contours {
        for (z, _) in contour_levels(h_min, h_max, interval, 0.0, offset) {
            for line in lines_at(&surface, z) {
                lines.push(if line.closed { 1.0 } else { 0.0 });
                lines.push(line.pts.len() as f64);
                for p in &line.pts {
                    line_pts.push(p.x);
                    line_pts.push(p.y);
                    line_pts.push(z + lift);
                }
            }
        }
    }
    Ok(Obj::new()
        .set("none", 0.0)
        .set("raised", raised)
        .set("groups", Value::F64s(parts.groups.into()))
        .set("sizes", Value::F64s(parts.sizes.into()))
        .set("faces", Value::F64s(parts.faces.into()))
        .set("lines", Value::F64s(lines.into()))
        .set("linePts", Value::F64s(line_pts.into()))
        .into())
}

fn op_stripe_parts(input: &Value) -> Result<Value, String> {
    let s = surf_at(input, 0)?;
    let stripe_mm = f64s_of(input.at(2))?.first().copied().unwrap_or(f64::NAN);
    let mut meta: Vec<f64> = Vec::new();
    let mut pts: Vec<f64> = Vec::new();
    for lp in border_rings(&s) {
        meta.extend_from_slice(&[0.0, lp.len() as f64]);
        for p in &lp {
            pts.push(p.x);
            pts.push(p.y);
        }
        let line = Line { pts: lp, closed: true };
        let length = line_length(&line);
        let stripe = js::max(stripe_mm, length / MAX_STRIPES);
        let count = js::max(2.0, (length / stripe / 2.0).floor());
        let stations = label_stations(&line, count as usize);
        for piece in gapped_line(&line, &stations, length / count / 2.0) {
            meta.extend_from_slice(&[1.0, piece.pts.len() as f64]);
            for p in &piece.pts {
                pts.push(p.x);
                pts.push(p.y);
            }
        }
    }
    Ok(Obj::new().set("meta", Value::F64s(meta.into())).set("pts", Value::F64s(pts.into())).into())
}

/// borderRings: each ring of the surface's edge, in plan.
fn border_rings(s: &Surf) -> Vec<Vec<P>> {
    loops_of(s).into_iter().filter(|lp| lp.len() >= 3).map(|lp| lp.into_iter().map(|i| pt(s.points[i][0], s.points[i][1])).collect()).collect()
}

fn op_figure_numbers(input: &Value) -> Result<Value, String> {
    let existing = surf_at(input, 0)?;
    let proposed = surf_at(input, 2)?;
    let flags = f64s_of(input.at(4))?;
    if flags.len() < 2 {
        return Err(to_typescript("the flags do not match"));
    }
    let modified = flags[0] == 1.0;
    let datum = flags[1];
    let (projected, area) = surface_figures(&existing);
    let (now_projected, now_area) = if modified { surface_figures(&proposed) } else { (projected, area) };
    let _ = now_projected;
    let before = volume_above(&existing, datum);
    let after = if modified { volume_above(&proposed, datum) } else { before };
    let (cut, fill) = if modified {
        let ex = ground_of(&existing)?;
        let pr = ground_of(&proposed)?;
        cut_and_fill(&ex, &pr, box_of(&existing))
    } else {
        (0.0, 0.0)
    };
    Ok(Value::F64s(vec![projected, area, now_area, before, after, cut, fill].into()))
}

/// surfaceFigures: the projected area and the area on the slope, mm².
fn surface_figures(s: &Surf) -> (f64, f64) {
    let (mut projected, mut area) = (0.0, 0.0);
    for t in s.triangles.chunks_exact(3) {
        let (a, b, c) = (s.points[t[0]], s.points[t[1]], s.points[t[2]]);
        let (ux, uy, uz) = (b[0] - a[0], b[1] - a[1], b[2] - a[2]);
        let (vx, vy, vz) = (c[0] - a[0], c[1] - a[1], c[2] - a[2]);
        let nx = uy * vz - uz * vy;
        let ny = uz * vx - ux * vz;
        let nz = ux * vy - uy * vx;
        projected += nz.abs() / 2.0;
        area += js::hypot3(nx, ny, nz) / 2.0;
    }
    (projected, area)
}

/// volumeAbove: how much lies under a surface and over a datum, mm³.
fn volume_above(s: &Surf, datum: f64) -> f64 {
    let mut sum = 0.0;
    for t in s.triangles.chunks_exact(3) {
        let (a, b, c) = (s.points[t[0]], s.points[t[1]], s.points[t[2]]);
        let plan = ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])).abs() / 2.0;
        sum += (plan * (js::max(0.0, a[2] - datum) + js::max(0.0, b[2] - datum) + js::max(0.0, c[2] - datum))) / 3.0;
    }
    sum
}

/// cutAndFill: what going from existing to proposed cuts away and fills in, mm³, by height differences on a grid.
fn cut_and_fill(ex: &Ground, pr: &Ground, box_: (f64, f64, f64, f64)) -> (f64, f64) {
    let across = 256;
    let (x0, y0, x1, y1) = box_;
    let w = (x1 - x0) / across as f64;
    let h = (y1 - y0) / across as f64;
    let (mut cut, mut fill) = (0.0, 0.0);
    for i in 0..across {
        for j in 0..across {
            let x = x0 + (i as f64 + 0.5) * w;
            let y = y0 + (j as f64 + 0.5) * h;
            let (was, now) = match (ex.at(x, y), pr.at(x, y)) {
                (Some(a), Some(b)) => (a, b),
                _ => continue,
            };
            if now > was {
                fill += (now - was) * w * h;
            } else {
                cut += (was - now) * w * h;
            }
        }
    }
    (cut, fill)
}

fn op_contour_level_lines(input: &Value) -> Result<Value, String> {
    let s = surf_at(input, 0)?;
    let zs = f64s_of(input.at(2))?;
    let mut meta: Vec<f64> = Vec::new();
    let mut pts: Vec<f64> = Vec::new();
    for (index, &z) in zs.iter().enumerate() {
        for line in lines_at(&s, z) {
            meta.extend_from_slice(&[if line.closed { 1.0 } else { 0.0 }, line.pts.len() as f64, index as f64]);
            for p in &line.pts {
                pts.push(p.x);
                pts.push(p.y);
            }
        }
    }
    Ok(Obj::new().set("meta", Value::F64s(meta.into())).set("pts", Value::F64s(pts.into())).into())
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => op_contour_plan(input),
        2 => op_plan_bands(input),
        3 => op_solid_parts(input),
        4 => op_stripe_parts(input),
        5 => op_figure_numbers(input),
        6 => op_contour_level_lines(input),
        _ => Err(format!("no site model parts operation {own}")),
    }
}
