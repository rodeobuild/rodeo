//! building.ts's hatch and symbol fills (slice G3): hatchStrokes (a vectorial fill's hatch lines over contours) and
//! symbolStrokes (a symbol fill's motif repeated over contours, cut to the outline), step for step. Each uses the dxf
//! crate's patternStrokes (rodeo_dxf::hatch), format's polyclip and JavaScript's Math through rodeo_format::js.
//! Probe operations 476 and 477 (building_geom.rs routes them here).

use crate::bodies::P;
use crate::building_draft::draft_rings;
use crate::building_geom::{field, fnum, nat, nums_of, pt_value, pts_value, truthy, M};
use rodeo_dxf::geom::Pt as DPt;
use rodeo_dxf::hatch::{pattern_strokes, PatternLine};
use rodeo_format::{js, polyclip, Obj, Value};
use std::collections::HashMap;

/// A point as the dxf crate's Pt.
fn dpt(p: P) -> DPt {
    DPt { x: p.x, y: p.y }
}

/// A plan point of a Value `{x, y}` (NaN where it is not a number), as the pattern placement reads it.
fn pt_of_value(v: &Value) -> P {
    P { x: field(v, "x"), y: field(v, "y") }
}

/// A fill's matrix as its four numbers `[m00, m10, m01, m11]`, read with NaN past its end.
fn matrix_of(placed: &Value) -> [f64; 4] {
    let m = nums_of(placed.get("matrix"));
    [nat(&m, 0.0), nat(&m, 1.0), nat(&m, 2.0), nat(&m, 3.0)]
}

/// building.ts's hatchStrokes: a vectorial fill's hatch lines over contours (millimetres, even-odd), each family placed as
/// the drawn fill places it. None when there are no families or the pattern costs too much.
pub fn hatch_strokes(rings: &[Vec<P>], def: &Value, placed: &Value, unit: f64) -> Option<Vec<(P, P)>> {
    let [m00, m10, m01, m11] = matrix_of(placed);
    let (c, s) = (js::cos(fnum(def.get("angle"))), js::sin(fnum(def.get("angle"))));
    let spacing = def.get("spacing");
    let (sx, sy) = (field(spacing, "x"), field(spacing, "y"));
    let map = |x: f64, y: f64| -> P {
        let px = x * sx * unit;
        let py = y * sy * unit;
        let rx = px * c - py * s;
        let ry = px * s + py * c;
        P { x: m00 * rx + m01 * ry, y: m10 * rx + m11 * ry }
    };
    let origin = placed.get("origin");
    let (ox, oy) = (field(origin, "x"), field(origin, "y"));
    let mut families: Vec<PatternLine> = Vec::new();
    for l in def.get("lines").as_arr().unwrap_or(&[]) {
        let la = fnum(l.get("angle"));
        let u = P { x: js::cos(la), y: js::sin(la) };
        let along = map(u.x, u.y);
        let len = js::hypot2(along.x, along.y);
        let spacing_l = fnum(l.get("spacing"));
        if !(len > 0.0) || !(spacing_l > 0.0) {
            continue;
        }
        let lo = l.get("origin");
        let from = map(field(lo, "x"), field(lo, "y"));
        let offset_l = fnum(l.get("offset"));
        let offset = map(-u.y * spacing_l + u.x * offset_l, u.x * spacing_l + u.y * offset_l);
        // dash, gap, dash… as dashes positive (a 0 a dot) and gaps negative
        let mut dashes: Vec<f64> = Vec::new();
        for (i, d) in nums_of(l.get("dashes")).into_iter().enumerate() {
            if i % 2 == 0 {
                dashes.push(d * len);
            } else if d > 0.0 {
                dashes.push(-d * len);
            }
        }
        families.push(PatternLine {
            angle: (js::atan2(along.y, along.x) * 180.0) / std::f64::consts::PI,
            base: DPt { x: ox * M + from.x, y: oy * M + from.y },
            offset: DPt { x: offset.x, y: offset.y },
            dashes,
        });
    }
    if families.is_empty() {
        return None;
    }
    let dring: Vec<Vec<DPt>> = rings.iter().map(|r| r.iter().map(|&p| dpt(p)).collect()).collect();
    let strokes = pattern_strokes(&dring, &families)?;
    // a dash cut to nothing where a line meets the outline (rounding) isn't drawn
    Some(
        strokes
            .into_iter()
            .filter(|[a, b]| js::hypot2(b.x - a.x, b.y - a.y) > 1e-3)
            .map(|[a, b]| (P { x: a.x, y: a.y }, P { x: b.x, y: b.y }))
            .collect(),
    )
}

/// A symbol fill's motif repeated over contours, as symbolStrokes gives it: strokes, and the filled shapes.
pub struct Symbol {
    pub strokes: Vec<(P, P)>,
    pub filled: Vec<Vec<Vec<P>>>,
}

/// Reads a symbol fill's shapes: each a draftRings polygon's contours (rings of 3 or more points, in pattern units).
fn shapes_of(sym: &Value) -> Vec<Vec<Vec<P>>> {
    sym.get("shapes")
        .as_arr()
        .unwrap_or(&[])
        .iter()
        .map(|sh| draft_rings(sh, false).into_iter().filter(|r| r.len() >= 3).map(|r| r.into_iter().map(|p| P { x: p.x / M, y: p.y / M }).collect()).collect::<Vec<Vec<P>>>())
        .filter(|sh| !sh.is_empty())
        .collect()
}

/// building.ts's symbolStrokes: a symbol fill's motif repeated over contours (millimetres, even-odd): the motif and its
/// two cell axes placed like a hatch's pattern, its arcs made points and its dots short dashes `dot` long, each segment
/// cut to the outline; and its filled shapes, cut to the outline. None when the motif has nothing to draw.
pub fn symbol_strokes(rings: &[Vec<P>], def: &Value, placed: &Value, unit: f64, dot: f64) -> Option<Symbol> {
    let sym = def.get("symbol");
    if !truthy(sym) {
        return None;
    }
    let [m00, m10, m01, m11] = matrix_of(placed);
    let (c, s) = (js::cos(fnum(def.get("angle"))), js::sin(fnum(def.get("angle"))));
    let spacing = def.get("spacing");
    // pattern space → millimetres: x' = A·(x, y) + o
    let sx = field(spacing, "x") * unit;
    let sy = field(spacing, "y") * unit;
    let a = (m00 * c + m01 * s) * sx;
    let b = (-m00 * s + m01 * c) * sy;
    let cc = (m10 * c + m11 * s) * sx;
    let d = (-m10 * s + m11 * c) * sy;
    // the motif as pattern-space segments, arcs as runs of points no further than a twentieth of a millimetre on paper
    // (`dot` / 5) off their curve, from 4 to 32 to a circle
    let mut motif: Vec<[f64; 4]> = Vec::new();
    for pair in sym.get("lines").as_arr().unwrap_or(&[]) {
        let l = pair.as_arr().unwrap_or(&[]);
        let (p, q) = (pt_of_value(l.first().unwrap_or(&Value::Undefined)), pt_of_value(l.get(1).unwrap_or(&Value::Undefined)));
        motif.push([p.x, p.y, q.x, q.y]);
    }
    for arc in sym.get("arcs").as_arr().unwrap_or(&[]) {
        let from = pt_of_value(arc.get("from"));
        let centre = pt_of_value(arc.get("centre"));
        let angle = fnum(arc.get("angle"));
        let r = js::hypot2(from.x - centre.x, from.y - centre.y);
        // an arc of no turn (or none a number) draws nothing; one past MAX_ARC_STEPS (see building.ts) is no arc
        if !(r > 0.0) || !truthy_num(angle) || !((angle.abs() / (std::f64::consts::PI / 16.0)).ceil() <= MAX_ARC_STEPS) {
            continue;
        }
        let a0 = js::atan2(from.y - centre.y, from.x - centre.x);
        let rw = r * (a * d - b * cc).abs().sqrt();
        let step = if dot / 5.0 < rw { 2.0 * js::acos(1.0 - dot / 5.0 / rw) } else { std::f64::consts::PI / 2.0 };
        let turn = angle.abs();
        let n = js::min(
            (turn / (std::f64::consts::PI / 16.0)).ceil(),
            js::max(js::max(2.0, (turn / (std::f64::consts::PI / 2.0)).ceil()), (turn / step).ceil()),
        );
        let (mut px, mut py) = (from.x, from.y);
        let mut i = 1.0;
        while i <= n {
            let t = a0 + (angle * i) / n;
            let qx = centre.x + r * js::cos(t);
            let qy = centre.y + r * js::sin(t);
            motif.push([px, py, qx, qy]);
            px = qx;
            py = qy;
            i += 1.0;
        }
    }
    let det = a * d - b * cc;
    let lat = field(sym.get("x"), "x") * field(sym.get("y"), "y") - field(sym.get("y"), "x") * field(sym.get("x"), "y");
    // the filled shapes' contours, in pattern space
    let shapes = shapes_of(sym);
    let dots = sym.get("dots").as_arr().unwrap_or(&[]);
    if !(det.abs() > 1e-12) || !(lat.abs() > 1e-12) || (motif.is_empty() && dots.is_empty() && shapes.is_empty()) {
        return None;
    }
    let ox = field(placed.get("origin"), "x") * M;
    let oy = field(placed.get("origin"), "y") * M;
    let to_world = |x: f64, y: f64| -> P { P { x: a * x + b * y + ox, y: cc * x + d * y + oy } };
    // the dots: a short dash along the pattern's x axis
    let dot_len = js::hypot2(a, cc);
    let dx = if dot_len > 0.0 { dot / dot_len } else { 0.0 };
    for p in dots {
        let q = pt_of_value(p);
        motif.push([q.x, q.y, q.x + dx, q.y]);
    }
    let (mut mx0, mut my0, mut mx1, mut my1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    for m in &motif {
        mx0 = js::min(mx0, js::min(m[0], m[2]));
        my0 = js::min(my0, js::min(m[1], m[3]));
        mx1 = js::max(mx1, js::max(m[0], m[2]));
        my1 = js::max(my1, js::max(m[1], m[3]));
    }
    for sh in &shapes {
        for r in sh {
            for p in r {
                mx0 = js::min(mx0, p.x);
                my0 = js::min(my0, p.y);
                mx1 = js::max(mx1, p.x);
                my1 = js::max(my1, p.y);
            }
        }
    }
    // the outline's box, in pattern space, then in cell steps (widened by the motif's own reach)
    let mut edges: Vec<(P, P)> = Vec::new();
    let (mut wx0, mut wy0, mut wx1, mut wy1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    for r in rings {
        for i in 0..r.len() {
            let p = r[i];
            edges.push((p, r[(i + 1) % r.len()]));
            wx0 = js::min(wx0, p.x);
            wy0 = js::min(wy0, p.y);
            wx1 = js::max(wx1, p.x);
            wy1 = js::max(wy1, p.y);
        }
    }
    let (mut i0, mut i1, mut j0, mut j1) = (f64::INFINITY, f64::NEG_INFINITY, f64::INFINITY, f64::NEG_INFINITY);
    for (wx, wy) in [(wx0, wy0), (wx1, wy0), (wx0, wy1), (wx1, wy1)] {
        let x = (d * (wx - ox) - b * (wy - oy)) / det;
        let y = (-cc * (wx - ox) + a * (wy - oy)) / det;
        for (px, py) in [(x - mx0, y - my0), (x - mx1, y - my0), (x - mx0, y - my1), (x - mx1, y - my1)] {
            let i = (field(sym.get("y"), "y") * px - field(sym.get("y"), "x") * py) / lat;
            let j = (-field(sym.get("x"), "y") * px + field(sym.get("x"), "x") * py) / lat;
            i0 = js::min(i0, i);
            i1 = js::max(i1, i);
            j0 = js::min(j0, j);
            j1 = js::max(j1, j);
        }
    }
    // a fill of more cells than MAX_SYMBOL_CELLS (see building.ts) is not drawn
    // the cell indices must stay where a step of 1 still moves them (see building.ts)
    if !(i0.abs() <= MAX_CELL_INDEX && i1.abs() <= MAX_CELL_INDEX && j0.abs() <= MAX_CELL_INDEX && j1.abs() <= MAX_CELL_INDEX) {
        return None;
    }
    let cells = (i1.ceil() - i0.floor() + 1.0) * (j1.ceil() - j0.floor() + 1.0);
    if !(cells <= MAX_SYMBOL_CELLS) {
        return None;
    }
    // and no more work than MAX_SYMBOL_WORK (see building.ts)
    if !(cells * (motif.len() as f64 + edges.len() as f64) <= MAX_SYMBOL_WORK) {
        return None;
    }
    let inside = |p: P| -> bool {
        let mut odd = false;
        for (e0, e1) in &edges {
            if (e0.y > p.y) != (e1.y > p.y) && p.x < e0.x + ((p.y - e0.y) * (e1.x - e0.x)) / (e1.y - e0.y) {
                odd = !odd;
            }
        }
        odd
    };
    // the motif's box in millimetres, for the cell at the pattern's origin (a cell's is it moved by its step)
    let corners = [to_world(mx0, my0), to_world(mx1, my0), to_world(mx0, my1), to_world(mx1, my1)];
    let bx0 = corners.iter().fold(f64::INFINITY, |m, p| js::min(m, p.x)) - ox;
    let bx1 = corners.iter().fold(f64::NEG_INFINITY, |m, p| js::max(m, p.x)) - ox;
    let by0 = corners.iter().fold(f64::INFINITY, |m, p| js::min(m, p.y)) - oy;
    let by1 = corners.iter().fold(f64::NEG_INFINITY, |m, p| js::max(m, p.y)) - oy;
    // the outline's edges in a grid of squares about a cell's size, to find those near a cell quickly
    // (no square smaller than a 256th of the outline's box: see building.ts)
    let size = js::max(js::max(js::max(bx1 - bx0, by1 - by0), 1e-6), js::max((wx1 - wx0) / 256.0, (wy1 - wy0) / 256.0));
    let cell = |v: f64| -> f64 { (v / size).floor() };
    let key = |gx: f64, gy: f64| -> (u64, u64) { (norm_bits(gx), norm_bits(gy)) };
    let mut grid: HashMap<(u64, u64), Vec<usize>> = HashMap::new();
    for (k, (e0, e1)) in edges.iter().enumerate() {
        let mut gx = cell(js::min(e0.x, e1.x));
        while gx <= cell(js::max(e0.x, e1.x)) {
            let mut gy = cell(js::min(e0.y, e1.y));
            while gy <= cell(js::max(e0.y, e1.y)) {
                grid.entry(key(gx, gy)).or_default().push(k);
                gy += 1.0;
            }
            gx += 1.0;
        }
    }
    let mut stamp: Vec<i64> = vec![-1; edges.len()];
    let mut query: i64 = 0;
    let near_box = |stamp: &mut Vec<i64>, query: &mut i64, bx0: f64, by0: f64, bx1: f64, by1: f64| -> Vec<(P, P)> {
        *query += 1;
        let mut found: Vec<(P, P)> = Vec::new();
        let mut gx = (bx0 / size).floor();
        while gx <= (bx1 / size).floor() {
            let mut gy = (by0 / size).floor();
            while gy <= (by1 / size).floor() {
                if let Some(list) = grid.get(&key(gx, gy)) {
                    for &k in list {
                        if stamp[k] == *query {
                            continue;
                        }
                        stamp[k] = *query;
                        let (e0, e1) = edges[k];
                        if js::max(e0.x, e1.x) >= bx0 && js::min(e0.x, e1.x) <= bx1 && js::max(e0.y, e1.y) >= by0 && js::min(e0.y, e1.y) <= by1 {
                            found.push((e0, e1));
                        }
                    }
                }
                gy += 1.0;
            }
            gx += 1.0;
        }
        found
    };
    // whether the segment from p to q crosses the edge from e0 to e1 (end points count on one side)
    let crosses = |p: P, q: P, e0: P, e1: P| -> bool {
        let s0 = (e1.x - e0.x) * (p.y - e0.y) - (e1.y - e0.y) * (p.x - e0.x);
        let s1 = (e1.x - e0.x) * (q.y - e0.y) - (e1.y - e0.y) * (q.x - e0.x);
        if (s0 > 0.0) == (s1 > 0.0) {
            return false;
        }
        let t0 = (q.x - p.x) * (e0.y - p.y) - (q.y - p.y) * (e0.x - p.x);
        let t1 = (q.x - p.x) * (e1.y - p.y) - (q.y - p.y) * (e1.x - p.x);
        (t0 > 0.0) != (t1 > 0.0)
    };
    let mut out: Vec<(P, P)> = Vec::new();
    let mut filled: Vec<Vec<Vec<P>>> = Vec::new();
    let mut outline: Option<polyclip::Poly> = None;
    let mut i = i0.floor();
    while i <= i1.ceil() {
        let mut j = j0.floor();
        while j <= j1.ceil() {
            let tx = i * field(sym.get("x"), "x") + j * field(sym.get("y"), "x");
            let ty = i * field(sym.get("x"), "y") + j * field(sym.get("y"), "y");
            // the cell's box in millimetres: skip it off the outline's box, keep it whole when no edge reaches it
            let sx = a * tx + b * ty + ox;
            let sy = cc * tx + d * ty + oy;
            let (cx0, cx1, cy0, cy1) = (bx0 + sx, bx1 + sx, by0 + sy, by1 + sy);
            if cx1 < wx0 || cx0 > wx1 || cy1 < wy0 || cy0 > wy1 {
                j += 1.0;
                continue;
            }
            let near = near_box(&mut stamp, &mut query, cx0, cy0, cx1, cy1);
            // inside the outline: the parity of a point in the cell's box (off its corners and grid lines, where
            // outlines run), then the near edges crossed on the way from it: the way stays in the box
            let corner = P { x: cx0 + (cx1 - cx0) * 0.3183099, y: cy0 + (cy1 - cy0) * 0.2718281 };
            let corner_in = inside(corner);
            if near.is_empty() && !corner_in {
                j += 1.0;
                continue;
            }
            let within = |p: P| -> bool {
                let mut odd = corner_in;
                for &(e0, e1) in &near {
                    if crosses(corner, p, e0, e1) {
                        odd = !odd;
                    }
                }
                odd
            };
            for sh in &shapes {
                let placed_shape: Vec<Vec<P>> = sh.iter().map(|r| r.iter().map(|p| to_world(p.x + tx, p.y + ty)).collect()).collect();
                if near.is_empty() {
                    filled.push(placed_shape);
                    continue;
                }
                // a shape off every edge is whole or gone; one across an edge is cut to the outline
                let xs: Vec<f64> = placed_shape[0].iter().map(|p| p.x).collect();
                let ys: Vec<f64> = placed_shape[0].iter().map(|p| p.y).collect();
                let (sx0, sx1) = (js::min_of(&xs), js::max_of(&xs));
                let (sy0, sy1) = (js::min_of(&ys), js::max_of(&ys));
                if sx1 < wx0 || sx0 > wx1 || sy1 < wy0 || sy0 > wy1 {
                    continue;
                }
                if !near.iter().any(|(e0, e1)| js::max(e0.x, e1.x) >= sx0 && js::min(e0.x, e1.x) <= sx1 && js::max(e0.y, e1.y) >= sy0 && js::min(e0.y, e1.y) <= sy1) {
                    if within(placed_shape[0][0]) {
                        filled.push(placed_shape);
                    }
                    continue;
                }
                let outline_poly = outline.get_or_insert_with(|| rings.iter().map(|r| r.iter().map(|p| [p.x, p.y]).collect()).collect()).clone();
                let subject: polyclip::Poly = placed_shape.iter().map(|r| r.iter().map(|p| [p.x, p.y]).collect()).collect();
                match polyclip::intersection(&vec![subject], &[vec![outline_poly]]) {
                    Ok(pieces) => {
                        for piece in pieces {
                            // r.slice(0, -1): the closing point goes (none of an empty ring)
                            filled.push(piece.iter().map(|r| r[..r.len().saturating_sub(1)].iter().map(|p| P { x: p[0], y: p[1] }).collect::<Vec<P>>()).filter(|r| r.len() >= 3).collect());
                        }
                    }
                    Err(_) => {
                        if inside(placed_shape[0][0]) {
                            filled.push(placed_shape);
                        }
                    }
                }
            }
            for m in &motif {
                let p = to_world(m[0] + tx, m[1] + ty);
                let q = to_world(m[2] + tx, m[3] + ty);
                if near.is_empty() {
                    out.push((p, q));
                    continue;
                }
                // where the segment crosses the outline, then the pieces whose middles are inside
                let mut ts: Vec<f64> = vec![0.0, 1.0];
                let (ux, uy) = (q.x - p.x, q.y - p.y);
                for &(e0, e1) in &near {
                    let (vx, vy) = (e1.x - e0.x, e1.y - e0.y);
                    let den = ux * vy - uy * vx;
                    if den == 0.0 {
                        continue;
                    }
                    let t = ((e0.x - p.x) * vy - (e0.y - p.y) * vx) / den;
                    let w = ((e0.x - p.x) * uy - (e0.y - p.y) * ux) / den;
                    if t > 0.0 && t < 1.0 && w >= 0.0 && w <= 1.0 {
                        ts.push(t);
                    }
                }
                ts.sort_by(|m, n| m.partial_cmp(n).unwrap_or(std::cmp::Ordering::Equal));
                for k in 0..ts.len().saturating_sub(1) {
                    let (t0, t1) = (ts[k], ts[k + 1]);
                    if !(t1 - t0 > 1e-9) {
                        continue;
                    }
                    let tm = (t0 + t1) / 2.0;
                    if within(P { x: p.x + ux * tm, y: p.y + uy * tm }) {
                        out.push((P { x: p.x + ux * t0, y: p.y + uy * t0 }, P { x: p.x + ux * t1, y: p.y + uy * t1 }));
                    }
                }
            }
            j += 1.0;
        }
        i += 1.0;
    }
    let strokes: Vec<(P, P)> = out.into_iter().filter(|(p, q)| js::hypot2(q.x - p.x, q.y - p.y) > 1e-3).collect();
    let filled: Vec<Vec<Vec<P>>> = filled.into_iter().filter(|sh| !sh.is_empty()).collect();
    Some(Symbol { strokes, filled })
}

/// JavaScript's truthiness of a number: not 0 and not NaN.
fn truthy_num(x: f64) -> bool {
    x != 0.0 && !x.is_nan()
}

/// The most steps one arc may take (bodies.ts's MAX_ARC_SEGMENTS).
const MAX_ARC_STEPS: f64 = 65536.0;

/// The most cells a symbol fill may take over an outline (building.ts's MAX_SYMBOL_CELLS).
const MAX_SYMBOL_CELLS: f64 = 1e6;

/// The most work a symbol fill may take: its cells times the motif's strokes and the outline's edges (building.ts's MAX_SYMBOL_WORK).
const MAX_SYMBOL_WORK: f64 = 1e8;

/// The furthest a symbol fill cell index may lie from zero (building.ts's MAX_CELL_INDEX).
const MAX_CELL_INDEX: f64 = 1e9;

/// The bits of a grid index, with -0 as 0 (so the cells of equal indices key alike, as `${gx},${gy}` does).
fn norm_bits(v: f64) -> u64 {
    if v == 0.0 {
        0
    } else {
        v.to_bits()
    }
}

/// The operations of this file: 476 hatchStrokes([rings, fill, placed, unit]); 477 symbolStrokes([rings, fill, placed, unit,
/// dot]) (gives { strokes, filled }, or null).
pub fn call(op: u32, input: &Value) -> Result<Value, String> {
    let at = |i: usize| input.at(i);
    let rings_of = |v: &Value| -> Vec<Vec<P>> { v.as_arr().unwrap_or(&[]).iter().map(crate::building_geom::points_of).collect() };
    let segment = |p: P, q: P| Value::Arr(vec![pt_value(p), pt_value(q)]);
    Ok(match op {
        476 => match hatch_strokes(&rings_of(at(0)), at(1), at(2), fnum(at(3))) {
            Some(strokes) => Value::Arr(strokes.into_iter().map(|(p, q)| segment(p, q)).collect()),
            None => Value::Null,
        },
        477 => match symbol_strokes(&rings_of(at(0)), at(1), at(2), fnum(at(3)), fnum(at(4))) {
            Some(sym) => Value::from(
                Obj::new()
                    .set("strokes", Value::Arr(sym.strokes.into_iter().map(|(p, q)| segment(p, q)).collect()))
                    .set("filled", Value::Arr(sym.filled.into_iter().map(|sh| Value::Arr(sh.into_iter().map(pts_value).collect())).collect())),
            ),
            None => Value::Null,
        },
        _ => return Err(format!("no operation {op}")),
    })
}
