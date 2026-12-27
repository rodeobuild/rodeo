//! What a Vectorworks body's own wireframe gives back to its Parasolid data.
//!
//! A Vectorworks solid keeps the polylines it draws its edges with beside its transmit stream. cadmpeg
//! leaves some curves of a stream undecoded, and can't lay some faces out (a fillet whose blend it doesn't
//! evaluate, a surface it doesn't know), and refuses every face that needs one. The wireframe knows where
//! those edges run: `Wire::lend_curves` gives each undecoded edge its polyline, so that the faces beside it
//! mesh as they should, and `Wire::patch` fills a face still refused from its boundary alone, with the
//! triangles of least area between its edges. That is a fillet's strip as good as exactly, and a bowed face
//! as the skin stretched over its edges.

use std::collections::HashMap;

use cadmpeg_ir::eval::admission::EvaluationAdmission;
use cadmpeg_ir::eval::decode::curve_point;
use cadmpeg_ir::geometry::nurbs::{NurbsCurve, NurbsPoles3};
use cadmpeg_ir::geometry::{Curve, CurveGeometry, SolvedCurveGeometry, SolvedSurfaceGeometry};
use cadmpeg_ir::ids::CurveId;
use cadmpeg_ir::math::Point3;
use cadmpeg_ir::topology::{Edge, Face, LoopBoundary, ParameterInterval, Sense};
use cadmpeg_ir::CadIr;

type P = [f64; 3];

/// How far a polyline's end may be from the vertex it ends at, as a share of the model's diagonal.
const END_TOL: f64 = 1e-4;
/// The share of the model's vertices that must lie on polyline ends for the wireframe to be this model's.
const VERTICES_ON_WIRE: f64 = 0.5;
/// Samples taken along a curve to compare it with a polyline, or to stand for an edge with no polyline.
const CURVE_SAMPLES: usize = 48;
/// How far past the wireframe's box a face may reach, as a share of the box's diagonal, before it is held against
/// its own boundary: a face bows past the edges round it, and a mesh gone astray goes much further.
const BOW: f64 = 0.01;
/// How far past its boundary's box a face may reach, as a share of that box's diagonal (a half sphere on its rim: 0.35).
const FACE_BOW: f64 = 0.5;
/// The most boundary points a patch is triangulated from (the work grows with their cube).
const PATCH_POINTS: usize = 240;

fn sub(a: P, b: P) -> P {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

fn length(a: P) -> f64 {
    (a[0] * a[0] + a[1] * a[1] + a[2] * a[2]).sqrt()
}

fn gap(a: P, b: P) -> f64 {
    length(sub(a, b))
}

fn twice_area(a: P, b: P, c: P) -> f64 {
    let (u, v) = (sub(b, a), sub(c, a));
    length([u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]])
}

/// The distance from `p` to the segment `a` to `b`.
fn off_segment(p: P, a: P, b: P) -> f64 {
    let (ab, ap) = (sub(b, a), sub(p, a));
    let len2 = ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2];
    let t = if len2 > 0.0 { ((ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / len2).clamp(0.0, 1.0) } else { 0.0 };
    gap(p, [a[0] + ab[0] * t, a[1] + ab[1] * t, a[2] + ab[2] * t])
}

fn off_polyline(p: P, line: &[P]) -> f64 {
    line.windows(2).map(|w| off_segment(p, w[0], w[1])).fold(f64::INFINITY, f64::min)
}

fn bounds<'a>(points: impl Iterator<Item = &'a P>) -> (P, P) {
    let (mut low, mut high) = ([f64::INFINITY; 3], [f64::NEG_INFINITY; 3]);
    for p in points {
        for axis in 0..3 {
            low[axis] = low[axis].min(p[axis]);
            high[axis] = high[axis].max(p[axis]);
        }
    }
    (low, high)
}

fn diagonal<'a>(points: impl Iterator<Item = &'a P>) -> f64 {
    let (low, high) = bounds(points);
    if low[0] <= high[0] { gap(low, high) } else { 0.0 }
}

/// How far the box `inner` reaches out of the box `outer`, at most, along an axis.
fn beyond(inner: (P, P), outer: (P, P)) -> f64 {
    (0..3).map(|axis| (outer.0[axis] - inner.0[axis]).max(inner.1[axis] - outer.1[axis])).fold(0.0, f64::max)
}

/// A body's wireframe in its model's unit, and the polyline of each of the model's edges it draws.
pub struct Wire {
    runs: Vec<Vec<P>>,
    tol: f64,
    bounds: (P, P),
    /// edge index to its polyline, and whether that runs from the edge's end to its start
    of_edge: HashMap<usize, (usize, bool)>,
}

impl Wire {
    /// The wireframe `flat` (each polyline a count, then that many x, y, z), scaled to `ir` by the power of
    /// ten that brings their sizes together; none when it does not fit the model's vertices.
    pub fn fit(flat: &[f64], ir: &CadIr) -> Option<Self> {
        let mut runs: Vec<Vec<P>> = Vec::new();
        let mut at = 0;
        while at < flat.len() {
            // a count no polyline here can have is not one: the list isn't a wireframe
            if !(flat[at] >= 0.0 && flat[at] <= (flat.len() / 3) as f64) {
                return None;
            }
            let count = flat[at] as usize;
            let points = flat.get(at + 1..at + 1 + 3 * count)?;
            if count >= 2 {
                runs.push(points.chunks_exact(3).map(|p| [p[0], p[1], p[2]]).collect());
            }
            at += 1 + 3 * count;
        }
        let vertices: Vec<P> = vertex_points(ir).into_values().collect();
        let (model, drawn) = (diagonal(vertices.iter()), diagonal(runs.iter().flatten()));
        if !(model > 0.0 && drawn > 0.0) {
            return None;
        }
        let scale = 10f64.powi((model / drawn).log10().round() as i32);
        for p in runs.iter_mut().flatten() {
            *p = [p[0] * scale, p[1] * scale, p[2] * scale];
        }
        let tol = END_TOL * model;
        let on = vertices
            .iter()
            .filter(|v| runs.iter().any(|r| gap(**v, r[0]) <= tol || gap(**v, r[r.len() - 1]) <= tol))
            .count();
        if (on as f64) < VERTICES_ON_WIRE * vertices.len() as f64 {
            return None;
        }
        let bounds = bounds(runs.iter().flatten());
        let mut wire = Self { runs, tol, bounds, of_edge: HashMap::new() };
        wire.assign(ir);
        Some(wire)
    }

    /// Finds each edge's polyline: one that joins its vertices and, of several, the one its curve runs along.
    /// Edges with a curve choose first, so that an undecoded one is left what they don't take.
    fn assign(&mut self, ir: &CadIr) {
        let at = vertex_points(ir);
        let mut taken = vec![false; self.runs.len()];
        for known in [true, false] {
            for (index, edge) in ir.geometry.edges.iter().enumerate() {
                let line = curve_line(ir, edge, &at);
                if line.is_some() != known {
                    continue;
                }
                let Some(ends) = &edge.ends else { continue };
                let (Some(&start), Some(&end)) = (at.get(ends.start.as_str()), at.get(ends.end.as_str())) else { continue };
                let mut best: Option<(f64, usize, bool)> = None;
                for (r, run) in self.runs.iter().enumerate() {
                    let (first, last) = (run[0], run[run.len() - 1]);
                    let forward = gap(first, start) <= self.tol && gap(last, end) <= self.tol;
                    let backward = gap(first, end) <= self.tol && gap(last, start) <= self.tol;
                    if taken[r] || !(forward || backward) {
                        continue;
                    }
                    let off = match &line {
                        Some(line) => run.iter().map(|p| off_polyline(*p, line)).fold(0.0, f64::max),
                        None => 0.0,
                    };
                    if best.is_none_or(|(least, _, _)| off < least) {
                        best = Some((off, r, !forward));
                    }
                }
                // a curve sampled coarsely runs beside its own polyline, never this far from it
                if let Some((off, r, backward)) = best.filter(|(off, _, _)| *off <= 100.0 * self.tol) {
                    let _ = off;
                    taken[r] = true;
                    self.of_edge.insert(index, (r, backward));
                }
            }
        }
    }

    /// The polyline of edge `index` from its start to its end.
    fn line(&self, index: usize) -> Option<Vec<P>> {
        let &(run, backward) = self.of_edge.get(&index)?;
        let mut line = self.runs[run].clone();
        if backward {
            line.reverse();
        }
        Some(line)
    }

    /// Gives every edge whose curve cadmpeg left undecoded its polyline as a curve of degree 1, and says how many.
    pub fn lend_curves(&self, ir: &mut CadIr) -> usize {
        let mut lent = 0;
        for index in 0..ir.geometry.edges.len() {
            if solved(ir, &ir.geometry.edges[index]).is_some() {
                continue;
            }
            let Some(line) = self.line(index) else { continue };
            let Some((geometry, range)) = polyline_curve(&line) else { continue };
            let Ok(id) = serde_json::from_value::<CurveId>(serde_json::json!(format!("rodeo:wire:curve#{index}"))) else { continue };
            let edge = &mut ir.geometry.edges[index];
            edge.set_param_range(None);
            if edge.set_curve(Some(id.clone())).is_err() {
                continue;
            }
            edge.set_param_range(Some(range));
            ir.geometry.curves.push(Curve { id, geometry, parameter_range: None, source_object: None });
            lent += 1;
        }
        lent
    }

    /// The patch to take in place of `mesh`, a spline face's points, when they fly past the wireframe and past the
    /// face's own boundary: a surface laid out on the wrong stretch of its parameters. None when the mesh is good.
    pub fn instead(&self, ir: &CadIr, face: &Face, mesh: &[P], chord: f64) -> Option<Vec<[P; 3]>> {
        let reach = bounds(mesh.iter());
        if beyond(reach, self.bounds) <= BOW * gap(self.bounds.0, self.bounds.1) {
            return None;
        }
        let surface = ir.geometry.surfaces.iter().find(|s| s.id == face.surface)?;
        if !matches!(surface.geometry.solved(), Some(SolvedSurfaceGeometry::Nurbs(_))) {
            return None;
        }
        let patch = self.patch(ir, face, chord)?;
        let boundary = bounds(patch.iter().flatten());
        (beyond(reach, boundary) > FACE_BOW * gap(boundary.0, boundary.1)).then_some(patch)
    }

    /// The corners of triangles that fill `face` from its boundary, wound as its loops run; none when an edge's
    /// course isn't known or its loops don't close. `chord` is how far a boundary point left out may lie from
    /// the line that stands for it.
    pub fn patch(&self, ir: &CadIr, face: &Face, chord: f64) -> Option<Vec<[P; 3]>> {
        let at = vertex_points(ir);
        let edges: HashMap<&str, usize> = ir.geometry.edges.iter().enumerate().map(|(i, e)| (e.id.as_str(), i)).collect();
        let mut rings: Vec<Vec<P>> = Vec::new();
        for id in face.loops.stated() {
            let face_loop = ir.geometry.loops.iter().find(|l| l.id == *id)?;
            if matches!(face_loop.boundary, LoopBoundary::Vertex { .. }) {
                continue;
            }
            let mut ring: Vec<P> = Vec::new();
            for coedge in face_loop.coedges() {
                let coedge = ir.geometry.coedges.iter().find(|c| c.id == *coedge)?;
                let index = *edges.get(coedge.edge.as_str())?;
                let mut line = match self.line(index) {
                    Some(line) => line,
                    None => curve_line(ir, &ir.geometry.edges[index], &at)?,
                };
                if coedge.sense == Sense::Reversed {
                    line.reverse();
                }
                if ring.last().is_some_and(|last| gap(*last, line[0]) > 10.0 * self.tol) {
                    return None;
                }
                let line = simplified(&line, chord);
                ring.extend_from_slice(if ring.is_empty() { &line } else { &line[1..] });
            }
            if ring.len() < 3 || gap(ring[0], ring[ring.len() - 1]) > 10.0 * self.tol {
                return None;
            }
            ring.pop();
            rings.push(ring);
        }
        let mut chord = chord;
        while rings.iter().map(Vec::len).sum::<usize>() > PATCH_POINTS {
            chord *= 2.0;
            for ring in &mut rings {
                ring.push(ring[0]);
                *ring = simplified(ring, chord);
                ring.pop();
            }
        }
        rings.retain(|ring| ring.len() >= 2);
        if rings.is_empty() {
            return None;
        }
        Some(least_area(&joined(rings)))
    }
}

fn point(p: Point3) -> P {
    [p.x, p.y, p.z]
}

fn vertex_points(ir: &CadIr) -> HashMap<&str, P> {
    let points: HashMap<&str, P> = ir.geometry.points.iter().map(|p| (p.id.as_str(), point(p.position().get()))).collect();
    ir.geometry
        .vertices
        .iter()
        .filter_map(|v| points.get(v.point.as_str()).map(|p| (v.id.as_str(), *p)))
        .collect()
}

/// The solved shape of an edge's curve; none when cadmpeg left it undecoded.
fn solved<'a>(ir: &'a CadIr, edge: &Edge) -> Option<&'a CurveGeometry> {
    let id = edge.curve()?;
    let curve = ir.geometry.curves.iter().find(|c| c.id == *id)?;
    match curve.geometry.solved() {
        None | Some(SolvedCurveGeometry::Unknown { .. }) => None,
        Some(_) => Some(&curve.geometry),
    }
}

/// An edge's curve as points from its start to its end (or round, for a closed edge); none when it isn't known.
fn curve_line(ir: &CadIr, edge: &Edge, at: &HashMap<&str, P>) -> Option<Vec<P>> {
    let geometry = solved(ir, edge)?;
    let ends = edge.ends.as_ref().and_then(|e| Some((*at.get(e.start.as_str())?, *at.get(e.end.as_str())?)));
    if let (Some(SolvedCurveGeometry::Line(_)), Some((start, end))) = (geometry.solved(), ends) {
        return Some(vec![start, end]);
    }
    let range = match (edge.param_range(), geometry.solved()) {
        (Some(range), _) => range.get(),
        (None, Some(SolvedCurveGeometry::Circle(_) | SolvedCurveGeometry::Ellipse(_))) => [0.0, std::f64::consts::TAU],
        (None, Some(SolvedCurveGeometry::Nurbs(nurbs))) => {
            let (knots, degree) = (nurbs.knots(), nurbs.degree() as usize);
            [*knots.get(degree)?, *knots.get(knots.len().checked_sub(degree + 1)?)?]
        }
        _ => return None,
    };
    let sample = |k: usize| {
        let t = range[0] + (range[1] - range[0]) * k as f64 / CURVE_SAMPLES as f64;
        curve_point(EvaluationAdmission::Standard, geometry, t).ok().map(|p| point(p.get()))
    };
    let whole: Vec<P> = (0..=CURVE_SAMPLES).map(sample).collect::<Option<_>>()?;
    let Some((start, end)) = ends else { return Some(whole) };
    if edge.param_range().is_some() || gap(start, end) == 0.0 {
        return Some(whole);
    }
    // no range of its own: the part of the curve between its vertices, round a closed one the way it runs
    let nearest = |p: P| (0..=CURVE_SAMPLES).min_by(|a, b| gap(whole[*a], p).total_cmp(&gap(whole[*b], p)));
    let (from, to) = (nearest(start)?, nearest(end)?);
    let mut line = vec![start];
    if from < to {
        line.extend(whole.get(from + 1..to).unwrap_or(&[]));
    } else if gap(whole[0], whole[CURVE_SAMPLES]) < 1e-9 * gap(whole[0], whole[CURVE_SAMPLES / 2]).max(1.0) {
        line.extend(whole.get(from + 1..CURVE_SAMPLES).unwrap_or(&[]));
        line.extend(&whole[0..to]);
    } else {
        line.extend(whole.get(to + 1..from).unwrap_or(&[]).iter().rev());
    }
    line.push(end);
    Some(line)
}

/// `line` as a curve of degree 1, its parameter the length along it.
fn polyline_curve(line: &[P]) -> Option<(CurveGeometry, ParameterInterval)> {
    let mut points: Vec<P> = Vec::with_capacity(line.len());
    let mut knots: Vec<f64> = vec![0.0];
    for p in line {
        if let Some(last) = points.last() {
            let step = gap(*last, *p);
            if step == 0.0 {
                continue;
            }
            knots.push(knots[knots.len() - 1] + step);
        } else {
            knots.push(0.0);
        }
        points.push(*p);
    }
    if points.len() < 2 {
        return None;
    }
    let end = knots[knots.len() - 1];
    knots.push(end);
    let poles = NurbsPoles3::Polynomial { points: points.iter().map(|p| Point3 { x: p[0], y: p[1], z: p[2] }).collect() };
    let curve = NurbsCurve::new(1, knots, poles, false).ok()?;
    Some((CurveGeometry::Solved(SolvedCurveGeometry::Nurbs(curve)), ParameterInterval::new([0.0, end]).ok()?))
}

/// `line` without the points that lie within `chord` of the line their neighbours make (Douglas and Peucker).
fn simplified(line: &[P], chord: f64) -> Vec<P> {
    let mut keep = vec![false; line.len()];
    let mut todo = vec![(0, line.len() - 1)];
    keep[0] = true;
    keep[line.len() - 1] = true;
    while let Some((from, to)) = todo.pop() {
        let far = (from + 1..to)
            .map(|k| (off_segment(line[k], line[from], line[to]), k))
            .max_by(|a, b| a.0.total_cmp(&b.0));
        if let Some((off, k)) = far.filter(|(off, _)| *off > chord) {
            let _ = off;
            keep[k] = true;
            todo.push((from, k));
            todo.push((k, to));
        }
    }
    line.iter().zip(keep).filter_map(|(p, keep)| keep.then_some(*p)).collect()
}

/// Several rings as one: each joined to the first by a cut between the points where they are nearest.
fn joined(mut rings: Vec<Vec<P>>) -> Vec<P> {
    let mut whole = rings.remove(0);
    while !rings.is_empty() {
        let mut best = (f64::INFINITY, 0, 0, 0);
        for (r, ring) in rings.iter().enumerate() {
            for (i, a) in whole.iter().enumerate() {
                for (j, b) in ring.iter().enumerate() {
                    let d = gap(*a, *b);
                    if d < best.0 {
                        best = (d, r, i, j);
                    }
                }
            }
        }
        let (_, r, i, j) = best;
        let mut ring = rings.remove(r);
        ring.rotate_left(j);
        ring.push(ring[0]);
        ring.push(whole[i]);
        whole.splice(i + 1..i + 1, ring);
    }
    whole
}

/// The triangles over the closed polygon `ring` whose areas add up to the least; among equals, the ones with shorter sides.
fn least_area(ring: &[P]) -> Vec<[P; 3]> {
    let n = ring.len();
    if n < 3 {
        return Vec::new();
    }
    let mut cost = vec![0.0_f64; n * n];
    let mut split = vec![0_usize; n * n];
    for span in 2..n {
        for i in 0..n - span {
            let k = i + span;
            let side = gap(ring[i], ring[k]);
            let mut best = (f64::INFINITY, i + 1);
            for m in i + 1..k {
                let sides = side + gap(ring[i], ring[m]) + gap(ring[m], ring[k]);
                let c = cost[i * n + m] + cost[m * n + k] + twice_area(ring[i], ring[m], ring[k]) + 1e-3 * sides * sides;
                if c < best.0 {
                    best = (c, m);
                }
            }
            cost[i * n + k] = best.0;
            split[i * n + k] = best.1;
        }
    }
    let mut out = Vec::with_capacity(n - 2);
    let mut todo = vec![(0, n - 1)];
    while let Some((i, k)) = todo.pop() {
        if k < i + 2 {
            continue;
        }
        let m = split[i * n + k];
        if twice_area(ring[i], ring[m], ring[k]) > 0.0 {
            out.push([ring[i], ring[m], ring[k]]);
        }
        todo.push((i, m));
        todo.push((m, k));
    }
    out
}
