//! MicroStation V7 B-spline surfaces, as dgnSurfaces.ts reads them (the header, its knots, boundaries and pole rows) and
//! meshes them (an untrimmed grid of quads; a trimmed surface cut by earcut and refined toward the grid's cells).

use crate::bspline::{basis_funs, find_span};
use crate::views::{u16, vax32, Element};
use rodeo_format::earcut::earcut;

const KNOT_SCALE: f64 = 2147483647.0;
const MAX_REFINE_LEVELS: usize = 6;
const MAX_TRIANGLES: usize = 60000;

pub type Uv = [f64; 2];
pub type Pt3 = [f64; 3];

/// A surface's trims (dgnSurfaces.ts SurfaceTrim).
pub struct Trim {
    pub loops: Vec<Vec<Uv>>,
    pub holes: bool,
}

/// A B-spline surface ready to sample (dgnSurfaces.ts BsplineSurface): poles as [row][column] = [x, y, z].
pub struct Surface {
    pub poles: Vec<Vec<Pt3>>,
    pub weights: Option<Vec<Vec<f64>>>,
    pub knots_u: Vec<f64>,
    pub knots_v: Vec<f64>,
    pub degree_u: usize,
    pub degree_v: usize,
    pub trim: Option<Trim>,
}

/// surfaceChainEnd: the byte just past a surface's chain (its descriptor counts from byte 40).
pub fn surface_chain_end(b: &[u8], header: &Element) -> usize {
    header.at + 40 + 2 * (vax32(b, header.at + 36) as u32 as usize)
}

/// readBsplineSurface: the surface, or the reason it is not read.
pub fn read_bspline_surface(b: &[u8], header: &Element, chain: &[Element], dimension: usize) -> Result<Surface, String> {
    let flags = u16(b, header.at + 40) as usize;
    let rational = flags & 0x40 != 0;
    let order_u = (flags & 0xf) + 2;
    let cols = u16(b, header.at + 42) as usize;
    let knots_u_count = u16(b, header.at + 44) as usize;
    let vword = u16(b, header.at + 48) as usize;
    let order_v = (vword & 0xf) + 2;
    let rows = u16(b, header.at + 50) as usize;
    let knots_v_count = u16(b, header.at + 52) as usize;
    let bounds = u16(b, header.at + 56) as usize;
    if flags & 0x80 != 0 || vword & 0x80 != 0 {
        return Err("closed surface (not read)".into());
    }
    if cols < order_u || rows < order_v {
        return Err("fewer poles than the order".into());
    }
    if knots_u_count > 0 && knots_u_count != cols - order_u {
        return Err("U knot count disagrees with the header".into());
    }
    if knots_v_count > 0 && knots_v_count != rows - order_v {
        return Err("V knot count disagrees with the header".into());
    }
    let mut k = 0usize;
    let stored_count = knots_u_count + knots_v_count;
    let mut knot_el: Option<&Element> = None;
    if stored_count > 0 {
        if k >= chain.len() || chain[k].ty != 26 {
            return Err("non-uniform surface without a knot element".into());
        }
        knot_el = Some(&chain[k]);
        k += 1;
        let kel = knot_el.unwrap();
        if kel.end - kel.at < 36 + 4 * stored_count {
            return Err("knot element short".into());
        }
    }
    let mut boundary_els: Vec<&Element> = Vec::new();
    while k < chain.len() && chain[k].ty == 25 {
        boundary_els.push(&chain[k]);
        k += 1;
    }
    let trim = read_trim(b, &boundary_els, bounds, header)?;
    let knot_value = |i: usize| -> f64 {
        match knot_el {
            Some(el) => vax32(b, el.at + 36 + 4 * i) as f64 / KNOT_SCALE,
            None => 0.0,
        }
    };
    let stored_u: Vec<f64> = (0..knots_u_count).map(knot_value).collect();
    let stored_v: Vec<f64> = (0..knots_v_count).map(|i| knot_value(knots_u_count + i)).collect();
    for kv in [&stored_u, &stored_v] {
        for i in 0..kv.len() {
            if !kv[i].is_finite() || kv[i] < 0.0 || kv[i] > 1.0 {
                return Err("knot outside 0 to 1".into());
            }
            if i > 0 && kv[i] < kv[i - 1] {
                return Err("knots out of order".into());
            }
        }
    }
    let mut poles: Vec<Vec<Pt3>> = Vec::with_capacity(rows.min(chain.len()));
    let mut weights: Option<Vec<Vec<f64>>> = if rational { Some(Vec::new()) } else { None };
    for _ in 0..rows {
        let row = match chain.get(k) {
            Some(r) if r.ty == 21 => r,
            _ => return Err("pole row missing".into()),
        };
        if u16(b, row.at + 36) as usize != cols {
            return Err("pole row count disagrees with the header".into());
        }
        if row.end - row.at < 38 + cols * dimension * 4 {
            return Err("pole row short".into());
        }
        let mut line: Vec<Pt3> = Vec::with_capacity(cols);
        for c in 0..cols {
            let o = row.at + 38 + c * dimension * 4;
            line.push(if dimension == 3 {
                [vax32(b, o) as f64, vax32(b, o + 4) as f64, vax32(b, o + 8) as f64]
            } else {
                [vax32(b, o) as f64, vax32(b, o + 4) as f64, 0.0]
            });
        }
        poles.push(line);
        k += 1;
        if rational {
            let w = match chain.get(k) {
                Some(w) if w.ty == 28 => w,
                _ => return Err("rational row without weights".into()),
            };
            if w.end - w.at < 36 + 4 * cols {
                return Err("weight row short".into());
            }
            let mut wr: Vec<f64> = Vec::with_capacity(cols);
            for c in 0..cols {
                let v = vax32(b, w.at + 36 + 4 * c) as f64 / KNOT_SCALE;
                if !(v > 0.0) || !v.is_finite() {
                    return Err("weight not positive".into());
                }
                wr.push(v);
            }
            weights.as_mut().unwrap().push(wr);
            k += 1;
        }
    }
    if k != chain.len() {
        return Err("elements after the last pole row".into());
    }
    Ok(Surface {
        poles,
        weights,
        knots_u: full_knots(&stored_u, cols, order_u),
        knots_v: full_knots(&stored_v, rows, order_v),
        degree_u: order_u - 1,
        degree_v: order_v - 1,
        trim,
    })
}

/// readTrim: the loops from the boundary elements, or None when the surface is not trimmed.
fn read_trim(b: &[u8], els: &[&Element], count: usize, header: &Element) -> Result<Option<Trim>, String> {
    if count == 0 && els.is_empty() {
        return Ok(None);
    }
    if count == 0 {
        return Err("boundary elements without a boundary count".into());
    }
    if els.is_empty() {
        return Err("boundary count without boundary elements".into());
    }
    let mut order: Vec<usize> = Vec::new();
    let mut groups: Vec<Vec<Uv>> = Vec::new();
    let mut index: std::collections::HashMap<usize, usize> = std::collections::HashMap::new();
    let mut numbers: Vec<usize> = Vec::new();
    for el in els {
        let n = u16(b, el.at + 38) as usize;
        if el.end - el.at < 40 + 8 * n {
            return Err("boundary element short".into());
        }
        let number = u16(b, el.at + 36) as usize;
        let g = match index.get(&number) {
            Some(&g) => g,
            None => {
                groups.push(Vec::new());
                numbers.push(number);
                index.insert(number, groups.len() - 1);
                order.push(number);
                groups.len() - 1
            }
        };
        for p in 0..n {
            let u = vax32(b, el.at + 40 + 8 * p) as f64 / KNOT_SCALE;
            let v = vax32(b, el.at + 44 + 8 * p) as f64 / KNOT_SCALE;
            if !(u >= 0.0 && u <= 1.0 && v >= 0.0 && v <= 1.0) {
                return Err("boundary point outside 0 to 1".into());
            }
            groups[g].push([u, v]);
        }
    }
    if groups.len() != count {
        return Err("boundary count disagrees with the header".into());
    }
    let mut loops: Vec<Vec<Uv>> = Vec::new();
    for number in &order {
        let g = index[number];
        match closed_loop(&groups[g]) {
            Some(l) => loops.push(l),
            None => return Err(format!("boundary {number} does not close on its first point")),
        }
    }
    Ok(Some(Trim { loops, holes: u16(b, header.at + 32) & 0x8000 != 0 }))
}

fn same_uv(a: Uv, b: Uv) -> bool {
    (a[0] - b[0]).abs() < 1e-12 && (a[1] - b[1]).abs() < 1e-12
}

/// closedLoop: the points with repeats dropped, closed on their first point; None when it does not close or is short.
fn closed_loop(pts: &[Uv]) -> Option<Vec<Uv>> {
    let mut out: Vec<Uv> = Vec::new();
    for &p in pts {
        if out.last().map_or(true, |&l| !same_uv(l, p)) {
            out.push(p);
        }
    }
    if out.len() < 2 || !same_uv(out[0], *out.last().unwrap()) {
        return None;
    }
    out.pop();
    if out.len() >= 3 {
        Some(out)
    } else {
        None
    }
}

/// fullKnots: the order repeated at each end around the stored interior knots, or evenly spaced ones when none are stored.
fn full_knots(stored: &[f64], pole_count: usize, order: usize) -> Vec<f64> {
    let mut out = vec![0.0; order];
    if !stored.is_empty() {
        out.extend_from_slice(stored);
    } else {
        let spans = (pole_count - order + 1) as f64;
        for i in 0..pole_count - order {
            out.push((i + 1) as f64 / spans);
        }
    }
    out.extend(std::iter::repeat(1.0).take(order));
    out
}

fn span_count(k: &[f64], n: usize, p: usize) -> usize {
    (p..n).filter(|&i| k[i] < k[i + 1]).count()
}

/// spanPoints: the parameter values of one direction, each knot span cut into `steps` pieces, both ends included.
fn span_points(k: &[f64], n: usize, p: usize, steps: usize) -> Vec<f64> {
    let lo = k[p];
    let hi = k[n];
    let spans = span_count(k, n, p);
    let count = (spans * steps).max(1);
    (0..=count)
        .map(|i| if i == count { hi } else { lo + ((hi - lo) * i as f64) / count as f64 })
        .collect()
}

/// pointAt: the surface's point at (u, v) in its parameter space, in UORs.
pub fn point_at(s: &Surface, u: f64, v: f64) -> Pt3 {
    let nu = s.poles[0].len();
    let nv = s.poles.len();
    let (pu, pv) = (s.degree_u, s.degree_v);
    let sv = find_span(&s.knots_v, pv, nv, v);
    let bv = basis_funs(&s.knots_v, sv, v, pv);
    let su = find_span(&s.knots_u, pu, nu, u);
    let bu = basis_funs(&s.knots_u, su, u, pu);
    let mut acc = [0.0f64; 3];
    let mut wsum = 0.0;
    for j in 0..=pv {
        let pr = sv + j - pv;
        for i in 0..=pu {
            let col = su + i - pu;
            let w = match &s.weights {
                Some(ws) => ws[pr][col],
                None => 1.0,
            };
            let f = bu[i] * bv[j] * w;
            wsum += f;
            let p = s.poles[pr][col];
            acc[0] += f * p[0];
            acc[1] += f * p[1];
            acc[2] += f * p[2];
        }
    }
    [acc[0] / wsum, acc[1] / wsum, acc[2] / wsum]
}

/// A surface's mesh (dgnSurfaces.ts SurfaceMesh): polygons of UOR corners and the same corners in parameter space.
pub struct Mesh {
    pub polygons: Vec<Vec<Pt3>>,
    pub uv: Vec<Vec<Uv>>,
}

/// meshSurface: an untrimmed surface's quads, or a trimmed surface's triangles; Err is the reason it cannot be cut.
pub fn mesh_surface(s: &Surface, steps: usize) -> Result<Mesh, String> {
    match &s.trim {
        None => {
            let us = span_points(&s.knots_u, s.poles[0].len(), s.degree_u, steps);
            let vs = span_points(&s.knots_v, s.poles.len(), s.degree_v, steps);
            let grid: Vec<Vec<Pt3>> = vs.iter().map(|&v| us.iter().map(|&u| point_at(s, u, v)).collect()).collect();
            let mut polygons: Vec<Vec<Pt3>> = Vec::new();
            let mut uv: Vec<Vec<Uv>> = Vec::new();
            for r in 0..grid.len().saturating_sub(1) {
                for c in 0..grid[r].len().saturating_sub(1) {
                    let idx = [(r, c), (r, c + 1), (r + 1, c + 1), (r + 1, c)];
                    polygons.push(idx.iter().map(|&(i, j)| grid[i][j]).collect());
                    uv.push(idx.iter().map(|&(i, j)| [us[j], vs[i]]).collect());
                }
            }
            Ok(Mesh { polygons, uv })
        }
        Some(trim) => trimmed_mesh(s, trim, steps),
    }
}

fn dist(a: Uv, b: Uv) -> f64 {
    rodeo_format::js::hypot2(a[0] - b[0], a[1] - b[1])
}

fn triangle_area(verts: &[Uv], t: [usize; 3]) -> f64 {
    let (a, b, c) = (verts[t[0]], verts[t[1]], verts[t[2]]);
    ((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])).abs() / 2.0
}

fn trimmed_mesh(s: &Surface, trim: &Trim, steps: usize) -> Result<Mesh, String> {
    let loops = &trim.loops;
    if loops_meet(loops) {
        return Err("boundaries cross or touch (not cut)".into());
    }
    for i in 0..loops.len() {
        for j in 0..loops.len() {
            if i != j && point_in_ring(loops[i][0], &loops[j]) {
                return Err("nested boundaries (not read)".into());
            }
        }
    }
    let mut verts: Vec<Uv> = Vec::new();
    let mut tris: Vec<[usize; 3]> = Vec::new();
    // the holes case: the square with every loop as a hole; else each loop's inside on its own
    let square: Vec<Uv> = vec![[0.0, 0.0], [1.0, 0.0], [1.0, 1.0], [0.0, 1.0]];
    let groups: Vec<Vec<Vec<Uv>>> = if trim.holes {
        let mut g = vec![square];
        g.extend(loops.iter().cloned());
        vec![g]
    } else {
        loops.iter().map(|l| vec![l.clone()]).collect()
    };
    for group in &groups {
        let start = verts.len();
        let mut data: Vec<f64> = Vec::new();
        let mut hole_index: Vec<usize> = Vec::new();
        for (r, ring) in group.iter().enumerate() {
            if r > 0 {
                hole_index.push(data.len() / 2);
            }
            for &p in ring {
                data.push(p[0]);
                data.push(p[1]);
                verts.push(p);
            }
        }
        let idx = earcut(&data, &hole_index, 2);
        let mut t = 0;
        while t + 2 < idx.len() {
            tris.push([start + idx[t], start + idx[t + 1], start + idx[t + 2]]);
            t += 3;
        }
    }
    tris.retain(|&t| triangle_area(&verts, t) > 0.0);
    let area: f64 = tris.iter().fold(0.0, |sum, &t| sum + triangle_area(&verts, t));
    if !(area > 1e-12) {
        return Err("the trim leaves no area".into());
    }
    let cells = steps * span_count(&s.knots_u, s.poles[0].len(), s.degree_u).max(span_count(&s.knots_v, s.poles.len(), s.degree_v)).max(1);
    let limit = 1.0 / cells as f64;
    for _level in 0..MAX_REFINE_LEVELS {
        if tris.len() * 4 > MAX_TRIANGLES {
            break;
        }
        let mut longest = 0.0f64;
        for t in &tris {
            for e in 0..3 {
                longest = rodeo_format::js::max(longest, dist(verts[t[e]], verts[t[(e + 1) % 3]]));
            }
        }
        if longest <= limit {
            break;
        }
        let mut mid: std::collections::HashMap<(usize, usize), usize> = std::collections::HashMap::new();
        let mut midpoint = |verts: &mut Vec<Uv>, a: usize, b: usize| -> usize {
            let key = if a < b { (a, b) } else { (b, a) };
            if let Some(&m) = mid.get(&key) {
                return m;
            }
            let (pa, pb) = (verts[a], verts[b]);
            let m = verts.len();
            verts.push([(pa[0] + pb[0]) / 2.0, (pa[1] + pb[1]) / 2.0]);
            mid.insert(key, m);
            m
        };
        let mut next: Vec<[usize; 3]> = Vec::with_capacity(tris.len() * 4);
        for &[a, b, c] in &tris {
            let ab = midpoint(&mut verts, a, b);
            let bc = midpoint(&mut verts, b, c);
            let ca = midpoint(&mut verts, c, a);
            next.push([a, ab, ca]);
            next.push([ab, b, bc]);
            next.push([ca, bc, c]);
            next.push([ab, bc, ca]);
        }
        tris = next;
    }
    let mut polygons: Vec<Vec<Pt3>> = Vec::with_capacity(tris.len());
    let mut uv: Vec<Vec<Uv>> = Vec::with_capacity(tris.len());
    for t in &tris {
        let corners: Vec<Uv> = t.iter().map(|&i| verts[i]).collect();
        polygons.push(corners.iter().map(|&[u, v]| point_at(s, u, v)).collect());
        uv.push(corners);
    }
    Ok(Mesh { polygons, uv })
}

/// loopsMeet: whether two segments of the loops cross or touch, other than neighbours in one loop.
fn loops_meet(loops: &[Vec<Uv>]) -> bool {
    struct Seg {
        loop_: usize,
        a: Uv,
        b: Uv,
        index: usize,
    }
    let mut segs: Vec<Seg> = Vec::new();
    for (li, l) in loops.iter().enumerate() {
        for (i, &p) in l.iter().enumerate() {
            segs.push(Seg { loop_: li, a: p, b: l[(i + 1) % l.len()], index: i });
        }
    }
    for i in 0..segs.len() {
        for j in i + 1..segs.len() {
            let (x, y) = (&segs[i], &segs[j]);
            if x.loop_ == y.loop_ {
                let n = loops[x.loop_].len();
                if (x.index + 1) % n == y.index || (y.index + 1) % n == x.index {
                    continue;
                }
            }
            if segments_meet(x.a, x.b, y.a, y.b) {
                return true;
            }
        }
    }
    false
}

fn segments_meet(p1: Uv, p2: Uv, p3: Uv, p4: Uv) -> bool {
    const EPS: f64 = 1e-12;
    let orient = |a: Uv, b: Uv, c: Uv| (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    let on_segment = |a: Uv, b: Uv, c: Uv| {
        a[0].min(b[0]) - EPS <= c[0] && c[0] <= a[0].max(b[0]) + EPS && a[1].min(b[1]) - EPS <= c[1] && c[1] <= a[1].max(b[1]) + EPS
    };
    let d1 = orient(p3, p4, p1);
    let d2 = orient(p3, p4, p2);
    let d3 = orient(p1, p2, p3);
    let d4 = orient(p1, p2, p4);
    if ((d1 > EPS && d2 < -EPS) || (d1 < -EPS && d2 > EPS)) && ((d3 > EPS && d4 < -EPS) || (d3 < -EPS && d4 > EPS)) {
        return true;
    }
    (d1.abs() <= EPS && on_segment(p3, p4, p1))
        || (d2.abs() <= EPS && on_segment(p3, p4, p2))
        || (d3.abs() <= EPS && on_segment(p1, p2, p3))
        || (d4.abs() <= EPS && on_segment(p1, p2, p4))
}

/// pointInRing: an even-odd ray cast, as the fills use.
pub fn point_in_ring(p: Uv, ring: &[Uv]) -> bool {
    let mut inside = false;
    let mut m = ring.len().wrapping_sub(1);
    for j in 0..ring.len() {
        let (xj, yj) = (ring[j][0], ring[j][1]);
        let (xm, ym) = (ring[m][0], ring[m][1]);
        if (yj > p[1]) != (ym > p[1]) && p[0] < ((xm - xj) * (p[1] - yj)) / (ym - yj) + xj {
            inside = !inside;
        }
        m = j;
    }
    inside
}

/// sampleSurface: the point grid of a surface, each knot span cut into `steps` pieces in both directions, as rows of
/// V (the TypeScript's `vs.map((v) => us.map((u) => pointAt(s, u, v)))`). Works on the surface's poles, weights and knots
/// whether or not it is trimmed.
pub fn sample_surface(s: &Surface, steps: usize) -> Vec<Vec<Pt3>> {
    let us = span_points(&s.knots_u, s.poles[0].len(), s.degree_u, steps);
    let vs = span_points(&s.knots_v, s.poles.len(), s.degree_v, steps);
    vs.iter().map(|&v| us.iter().map(|&u| point_at(s, u, v)).collect()).collect()
}
