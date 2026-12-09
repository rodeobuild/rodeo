//! The cuts doors and windows make in walls, and the room floors and ceilings (read.ts's holeOf, cutWallFaces, carve,
//! footprintMeetsArc, roomTriangles and arcCentre), step for step.

use crate::outline::{prism_triangles, Pt};
use rodeo_format::{earcut::earcut, js, polyclip};

pub type V = [f64; 3];

/// Plan centimetres (y down) and elevation to the output: X = x, Y = -y, Z = elevation, all in millimetres.
pub fn mm(x: f64, y: f64, z: f64) -> V {
    [x * 10.0, -y * 10.0, z * 10.0]
}

/// A door or window as the home places it (read.ts's Opening).
#[derive(Clone, Debug)]
pub struct Opening {
    pub x: f64,
    pub y: f64,
    pub angle: f64,
    pub depth: f64,
    pub reach: f64,
    pub both: bool,
    pub lx0: f64,
    pub lx1: f64,
    pub z_lo: f64,
    pub z_hi: f64,
    pub outline: Option<Vec<Vec<Pt>>>,
    pub from_model: bool,
    pub unread: bool,
}

/// A straight wall in plan (cm).
#[derive(Clone, Copy, Debug)]
pub struct StraightWall {
    pub x0: f64,
    pub y0: f64,
    pub sx: f64,
    pub sy: f64,
    pub l: f64,
    pub t: f64,
    pub zb: f64,
    pub h0: f64,
    pub h1: f64,
}

/// A cut through a straight wall, in its own frame.
#[derive(Clone, Copy, Debug)]
pub struct Hole {
    pub s0: f64,
    pub s1: f64,
    pub n0: f64,
    pub n1: f64,
    pub z0: f64,
    pub z1: f64,
}

/// holeOf's answer: a cut, "skew" (near the wall but not parallel), or nothing.
pub enum HoleOf {
    Skew,
    Cut(Hole),
    Nothing,
}

/// The mesh boolean's limit and the crease cosine it is run with (csg.ts's subtractMeshes).
#[derive(Clone, Copy)]
pub struct Csg {
    pub max: f64,
    pub cos: f64,
}

pub fn half_of(o: &Opening, t: f64) -> f64 {
    if o.both {
        o.depth / 2.0 + 2.0 * t
    } else {
        o.depth / 2.0
    }
}

pub fn hole_of(o: &Opening, w: &StraightWall) -> HoleOf {
    let ux = js::cos(o.angle);
    let uy = js::sin(o.angle);
    let dx = o.x - w.x0;
    let dy = o.y - w.y0;
    let sc = dx * w.sx + dy * w.sy;
    let nc = -dx * w.sy + dy * w.sx;
    if (ux * w.sy - uy * w.sx).abs() > 0.01 {
        return if nc.abs() <= w.t / 2.0 + o.reach && sc >= -o.reach && sc <= w.l + o.reach { HoleOf::Skew } else { HoleOf::Nothing };
    }
    let half = half_of(o, w.t);
    let sigma = ux * w.sx + uy * w.sy;
    let a = sc + sigma * o.lx0;
    let b = sc + sigma * o.lx1;
    let s0 = js::max(0.0, js::min(a, b));
    let s1 = js::min(w.l, js::max(a, b));
    let n0 = js::max(-w.t / 2.0, nc - half);
    let n1 = js::min(w.t / 2.0, nc + half);
    let z_top = w.zb + js::max(w.h0, w.h1);
    let z0 = js::max(w.zb, o.z_lo);
    let z1 = js::min(z_top, o.z_hi);
    if s1 - s0 <= 1e-6 || n1 - n0 <= 1e-6 || z1 - z0 <= 1e-6 {
        return HoleOf::Nothing;
    }
    HoleOf::Cut(Hole { s0, s1, n0, n1, z0, z1 })
}

/// isRectangle: a polygon whose corners (closed or not) are four, with its sides along the axes.
pub fn is_rectangle(poly: &[Pt]) -> bool {
    let first = poly[0];
    let last = poly[poly.len() - 1];
    let p: &[Pt] = if poly.len() > 1 && first[0] == last[0] && first[1] == last[1] { &poly[..poly.len() - 1] } else { poly };
    if p.len() != 4 {
        return false;
    }
    (0..4).all(|k| {
        let a = p[k];
        let b = p[(k + 1) % 4];
        (a[0] - b[0]).abs() < 1e-9 || (a[1] - b[1]).abs() < 1e-9
    })
}

/// cutterMeshes: one solid per subpath of the opening's outline (or its box), nine numbers a triangle.
pub fn cutter_meshes(o: &Opening, t: f64) -> Vec<Vec<f64>> {
    let ux = js::cos(o.angle);
    let uy = js::sin(o.angle);
    let at = |a: f64, b: f64, z: f64| mm(o.x + ux * a - uy * b, o.y + uy * a + ux * b, z);
    let half = half_of(o, t);
    let boxed: Vec<Vec<Pt>>;
    let outline: &[Vec<Pt>] = match &o.outline {
        Some(s) => s,
        None => {
            boxed = vec![vec![[o.lx0, o.z_lo], [o.lx1, o.z_lo], [o.lx1, o.z_hi], [o.lx0, o.z_hi]]];
            &boxed
        }
    };
    outline
        .iter()
        .map(|poly| prism_triangles(poly, half, &at).iter().flat_map(|tri| tri.iter().copied()).collect())
        .collect()
}

/// carve: the mesh with each cut taken away, as nine-number triangles; None when csg refuses it (too many triangles).
pub fn carve(faces: &[Vec<f64>], cuts: &[Vec<f64>], csg: Csg) -> Option<Vec<Vec<f64>>> {
    let a: Vec<f64> = faces.iter().flat_map(|f| f.iter().copied()).collect();
    let refs: Vec<&[f64]> = cuts.iter().map(|c| c.as_slice()).collect();
    let res = rodeo_csg::csg::subtract(&a, &refs, csg.max, csg.cos)?;
    Some(res.triangles.chunks_exact(9).map(|c| c.to_vec()).collect())
}

/// footprintMeetsArc: whether an opening's footprint reaches a curved wall's band in the wall's height.
#[allow(clippy::too_many_arguments)]
pub fn footprint_meets_arc(o: &Opening, t: f64, cx: f64, cy: f64, r: f64, a0: f64, arc: f64, zb: f64, z_top: f64) -> bool {
    if o.z_hi <= zb || o.z_lo >= z_top {
        return false;
    }
    let half = half_of(o, t);
    let ux = js::cos(o.angle);
    let uy = js::sin(o.angle);
    let sense = js::sign(arc);
    let two_pi = 2.0 * std::f64::consts::PI;
    for i in 0..=12 {
        for j in 0..=4 {
            let a = o.lx0 + ((o.lx1 - o.lx0) * i as f64) / 12.0;
            let b = -half + (2.0 * half * j as f64) / 4.0;
            let px = o.x + ux * a - uy * b;
            let py = o.y + uy * a + ux * b;
            let rr = js::hypot(&[px - cx, py - cy]);
            if rr < r - t / 2.0 || rr > r + t / 2.0 {
                continue;
            }
            let raw = (js::atan2(py - cy, px - cx) - a0) * sense;
            let swept = js::rem(js::rem(raw, two_pi) + two_pi, two_pi);
            if swept <= arc.abs() + 1e-9 {
                return true;
            }
        }
    }
    false
}

/// grid(xs): the sorted values, each one a step (more than 1e-7) above the last.
fn grid(xs: &[f64]) -> Vec<f64> {
    let mut sorted: Vec<f64> = xs.to_vec();
    js::sort_by(&mut sorted, |p, q| p - q);
    (0..sorted.len()).filter(|&i| i == 0 || sorted[i] - sorted[i - 1] > 1e-7).map(|i| sorted[i]).collect()
}

/// cutWallFaces: the faces of a straight wall with cuts through it, in output millimetres.
pub fn cut_wall_faces(w: &StraightWall, holes: &[Hole]) -> Vec<Vec<f64>> {
    let StraightWall { x0, y0, sx, sy, l, t, zb, h0, h1 } = *w;
    let top = |s: f64| zb + h0 + ((h1 - h0) * s) / l;
    let z_top = zb + js::max(h0, h1);
    let at = |s: f64, n: f64, z: f64| mm(x0 + s * sx - n * sy, y0 + s * sy + n * sx, z);

    let mut zs: Vec<f64> = vec![zb, z_top];
    for h in holes {
        zs.push(h.z0);
        zs.push(h.z1);
    }
    let z_cuts = grid(&zs);
    let mut ss: Vec<f64> = vec![0.0, l];
    for h in holes {
        ss.push(h.s0);
        ss.push(h.s1);
    }
    if h1 != h0 {
        for &z in &z_cuts {
            let s = ((z - (zb + h0)) * l) / (h1 - h0);
            if s > 0.0 && s < l {
                ss.push(s);
            }
        }
    }
    let s_cuts = grid(&ss);
    let mut ns: Vec<f64> = vec![-t / 2.0, t / 2.0];
    for h in holes {
        ns.push(h.n0);
        ns.push(h.n1);
    }
    let n_cuts = grid(&ns);

    let solid = |i: isize, j: isize, k: isize| -> bool {
        if i < 0 || j < 0 || k < 0 || i + 1 >= s_cuts.len() as isize || j + 1 >= n_cuts.len() as isize || k + 1 >= z_cuts.len() as isize {
            return false;
        }
        let (iu, ju, ku) = (i as usize, j as usize, k as usize);
        let (sa, sb) = (s_cuts[iu], s_cuts[iu + 1]);
        let (na, nb) = (n_cuts[ju], n_cuts[ju + 1]);
        let (za, zc) = (z_cuts[ku], z_cuts[ku + 1]);
        if js::max(js::min(zc, top(sa)), js::min(zc, top(sb))) <= za + 1e-7 {
            return false;
        }
        !holes.iter().any(|h| sa >= h.s0 - 1e-7 && sb <= h.s1 + 1e-7 && na >= h.n0 - 1e-7 && nb <= h.n1 + 1e-7 && za >= h.z0 - 1e-7 && zc <= h.z1 + 1e-7)
    };

    let mut faces: Vec<Vec<f64>> = Vec::new();
    for i in 0..s_cuts.len().saturating_sub(1) {
        for j in 0..n_cuts.len().saturating_sub(1) {
            for k in 0..z_cuts.len().saturating_sub(1) {
                let (ii, jj, kk) = (i as isize, j as isize, k as isize);
                if !solid(ii, jj, kk) {
                    continue;
                }
                let sa = s_cuts[i];
                let sb = s_cuts[i + 1];
                let na = n_cuts[j];
                let nb = n_cuts[j + 1];
                let za = z_cuts[k];
                let zc = z_cuts[k + 1];
                let ta = js::min(zc, top(sa));
                let tb = js::min(zc, top(sb));
                let b = [at(sa, na, za), at(sb, na, za), at(sb, nb, za), at(sa, nb, za)];
                let tt = [at(sa, na, ta), at(sb, na, tb), at(sb, nb, tb), at(sa, nb, ta)];
                let quads: [([V; 4], bool); 6] = [
                    (b, solid(ii, jj, kk - 1)),
                    (tt, solid(ii, jj, kk + 1)),
                    ([b[0], b[1], tt[1], tt[0]], solid(ii, jj - 1, kk)),
                    ([b[3], b[2], tt[2], tt[3]], solid(ii, jj + 1, kk)),
                    ([b[0], b[3], tt[3], tt[0]], solid(ii - 1, jj, kk)),
                    ([b[1], b[2], tt[2], tt[1]], solid(ii + 1, jj, kk)),
                ];
                // the cell's centre: the mean of its eight corners, each taken eighth before it is added
                let mut cell = [0.0f64; 3];
                for p in b.iter().chain(tt.iter()) {
                    for c in 0..3 {
                        cell[c] += p[c] / 8.0;
                    }
                }
                let mut tri = |p: V, q: V, r: V| {
                    let e1 = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
                    let e2 = [r[0] - p[0], r[1] - p[1], r[2] - p[2]];
                    let n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
                    if n[0] * n[0] + n[1] * n[1] + n[2] * n[2] < 1e-12 {
                        return;
                    }
                    let mid = [(p[0] + q[0] + r[0]) / 3.0 - cell[0], (p[1] + q[1] + r[1]) / 3.0 - cell[1], (p[2] + q[2] + r[2]) / 3.0 - cell[2]];
                    let outward = n[0] * mid[0] + n[1] * mid[1] + n[2] * mid[2] >= 0.0;
                    faces.push(if outward { vec![p[0], p[1], p[2], q[0], q[1], q[2], r[0], r[1], r[2]] } else { vec![p[0], p[1], p[2], r[0], r[1], r[2], q[0], q[1], q[2]] });
                };
                for (q, by) in quads.iter() {
                    if *by {
                        continue;
                    }
                    tri(q[0], q[1], q[2]);
                    tri(q[0], q[2], q[3]);
                }
            }
        }
    }
    faces
}

/// roomTriangles' ring: closed, its first point repeated at its end.
fn closed_ring(ring: &[Pt]) -> Vec<Pt> {
    let first = ring[0];
    let last = ring[ring.len() - 1];
    if first[0] == last[0] && first[1] == last[1] {
        ring.to_vec()
    } else {
        let mut r = ring.to_vec();
        r.push(first);
        r
    }
}

/// roomTriangles: the triangles of a room's outline (plan centimetres) with the cut-outs taken out of it. Err is
/// polygon-clipping's error (the caller draws the room whole, as read.ts does).
pub fn room_triangles(pts: &[Pt], cuts: &[Vec<Pt>]) -> Result<Vec<[Pt; 3]>, String> {
    let mut out: Vec<[Pt; 3]> = Vec::new();
    if cuts.is_empty() {
        let flat: Vec<f64> = pts.iter().flat_map(|p| [p[0], p[1]]).collect();
        let tris = earcut(&flat, &[], 2);
        let mut t = 0;
        while t + 2 < tris.len() {
            out.push([pts[tris[t]], pts[tris[t + 1]], pts[tris[t + 2]]]);
            t += 3;
        }
        return Ok(out);
    }
    let subject: polyclip::MultiPoly = vec![vec![closed_ring(pts)]];
    let clips: Vec<polyclip::MultiPoly> = cuts.iter().map(|c| vec![vec![closed_ring(c)]]).collect();
    let region = polyclip::difference(&subject, &clips)?;
    for poly in &region {
        let mut flat: Vec<f64> = Vec::new();
        let mut holes: Vec<usize> = Vec::new();
        for (k, ring) in poly.iter().enumerate() {
            if k > 0 {
                holes.push(flat.len() / 2);
            }
            for &[x, y] in &ring[..ring.len().saturating_sub(1)] {
                flat.push(x);
                flat.push(y);
            }
        }
        let tris = earcut(&flat, &holes, 2);
        let at = |i: usize| -> Pt { [flat[2 * i], flat[2 * i + 1]] };
        let mut t = 0;
        while t + 2 < tris.len() {
            out.push([at(tris[t]), at(tris[t + 1]), at(tris[t + 2])]);
            t += 3;
        }
    }
    Ok(out)
}

/// arcCentre: the centre, radius and start angle of the circle an arc of `theta` runs on from (x0, y0) to (x1, y1), or None.
pub struct Curve {
    pub cx: f64,
    pub cy: f64,
    pub r: f64,
    pub a0: f64,
}

pub fn arc_centre(x0: f64, y0: f64, x1: f64, y1: f64, theta: f64) -> Option<Curve> {
    let dx = x1 - x0;
    let dy = y1 - y0;
    let c = js::hypot(&[dx, dy]);
    let half = theta / 2.0;
    if c == 0.0 || js::sin(half).abs() < 1e-9 {
        return None;
    }
    let r = c / (2.0 * js::sin(half).abs());
    let k = c / 2.0 / js::tan(half);
    let mx = (x0 + x1) / 2.0;
    let my = (y0 + y1) / 2.0;
    let nx = -dy / c;
    let ny = dx / c;
    for s in [1.0f64, -1.0] {
        let cx = mx + s * k * nx;
        let cy = my + s * k * ny;
        let a0 = js::atan2(y0 - cy, x0 - cx);
        let ex = cx + r * js::cos(a0 + theta);
        let ey = cy + r * js::sin(a0 + theta);
        if js::hypot(&[ex - x1, ey - y1]) < 1e-3 * js::max(1.0, c) {
            return Some(Curve { cx, cy, r, a0 });
        }
    }
    None
}

/// Two triangles for the quad a, b, c, d (in order around its edge), each a face of nine numbers.
pub fn quad(out: &mut Vec<Vec<f64>>, a: V, b: V, c: V, d: V) {
    out.push(vec![a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]]);
    out.push(vec![a[0], a[1], a[2], c[0], c[1], c[2], d[0], d[1], d[2]]);
}
