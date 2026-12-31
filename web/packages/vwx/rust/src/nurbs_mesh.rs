//! nurbsMesh.ts, step for step: a NURBS surface (type 113) that has no body beside it, drawn from its own points and
//! knots: its faces and sides for the 3D view, and its sides for plan.

use crate::dview::{f64 as rf64, u32 as ru32};
use crate::nurbs_surface::NURBS_SURFACE;

pub const BODY: u32 = 114;
pub const TRIM: u32 = 111;
const COUNTS: usize = 0x98;
const POINTS: usize = 0xb0;
/// steps to a span of knots across a curved way, and with more cells than MAX_CELLS
const STEPS: usize = 8;
const FEW_STEPS: usize = 2;
const MAX_CELLS: usize = 65_536;
const MAX_DEGREE: u64 = 64;
/// a side this close to another is a seam, and one this short is a point, mm
const SAME: f64 = 1e-3;

type R<T> = Result<T, String>;

/// isBareSurface: whether a record is a surface to draw from its points, with no body and nothing it is trimmed by.
pub fn is_bare_surface(ty: u32, mut parts: impl Iterator<Item = u32>) -> bool {
    ty == NURBS_SURFACE && !parts.any(|c| c == BODY || c == TRIM)
}

/// One way across a surface: its degree, its count of points and its knots.
struct Way {
    degree: usize,
    n: usize,
    knots: Vec<f64>,
}

/// The parameters along a way: each knot between its ends, with `steps` to a span when it curves.
fn stops(w: &Way, steps: usize) -> Vec<f64> {
    let mut out = vec![w.knots[w.degree]];
    for i in w.degree..w.n {
        let (a, b) = (w.knots[i], w.knots[i + 1]);
        // (the knots are numbers: grid_of refused the rest)
        if b <= a {
            continue;
        }
        let k = if w.degree > 1 { steps } else { 1 };
        for s in 1..k {
            out.push(a + ((b - a) * s as f64) / k as f64);
        }
        out.push(b);
    }
    out
}

/// The first of the points that bear on a parameter, and how much each of them (degree + 1) does.
struct Bearing {
    from: usize,
    by: Vec<f64>,
}

fn bearing(w: &Way, t: f64) -> Bearing {
    let (p, n, knots) = (w.degree, w.n, &w.knots);
    let mut j = p;
    while j < n - 1 && knots[j + 1] <= t {
        j += 1;
    }
    let mut by = vec![1.0];
    for k in 1..=p {
        let mut carried = 0.0;
        for q in 0..k {
            let right = knots[j + q + 1] - t;
            let left = t - knots[j + 1 + q - k];
            let share = if right + left == 0.0 { 0.0 } else { by[q] / (right + left) };
            by[q] = carried + right * share;
            carried = left * share;
        }
        by.push(carried);
    }
    Bearing { from: j - p, by }
}

/// A surface's points where its stops across u and v meet, x, y, z each, those along v together.
struct Grid {
    nu: usize,
    nv: usize,
    at: Vec<f64>,
}

impl Grid {
    fn point(&self, a: usize) -> [f64; 3] {
        [self.at[3 * a], self.at[3 * a + 1], self.at[3 * a + 2]]
    }
}

/// The grid a surface is drawn by, or None when its record doesn't read.
fn grid_of(d: &[u8]) -> R<Option<Grid>> {
    if d.len() < POINTS {
        return Ok(None);
    }
    let mut c = [0u64; 6];
    for (k, v) in c.iter_mut().enumerate() {
        *v = u64::from(ru32(d, COUNTS + 4 * k)?);
    }
    let [nu, nv, ku, kv, du, dv] = c;
    let n = u128::from(nu) * u128::from(nv);
    if du < 1
        || dv < 1
        || du > MAX_DEGREE
        || dv > MAX_DEGREE
        || du >= nu
        || dv >= nv
        || ku != nu + du + 1
        || kv != nv + dv + 1
        || POINTS as u128 + 32 * n + 8 * u128::from(ku + kv) > d.len() as u128
    {
        return Ok(None);
    }
    let (n, nu, nv, ku, kv, du, dv) = (n as usize, nu as usize, nv as usize, ku as usize, kv as usize, du as usize, dv as usize);
    let list = |at: usize, count: usize| -> R<Vec<f64>> { (0..count).map(|i| rf64(d, at + 8 * i)).collect() };
    let values = list(POINTS, 4 * n)?;
    let u = Way { degree: du, n: nu, knots: list(POINTS + 32 * n, ku)? };
    let v = Way { degree: dv, n: nv, knots: list(POINTS + 32 * n + 8 * ku, kv)? };
    if !values.iter().all(|x| x.is_finite()) || !values.iter().skip(3).step_by(4).all(|w| *w > 0.0) {
        return Ok(None);
    }
    for w in [&u, &v] {
        if !w.knots.iter().all(|k| k.is_finite()) || w.knots.windows(2).any(|k| k[1] < k[0]) || w.knots[w.n] <= w.knots[w.degree] {
            return Ok(None);
        }
    }
    let (mut us, mut vs) = (stops(&u, STEPS), stops(&v, STEPS));
    if (us.len() - 1) * (vs.len() - 1) > MAX_CELLS {
        (us, vs) = (stops(&u, FEW_STEPS), stops(&v, FEW_STEPS));
    }
    if (us.len() - 1) * (vs.len() - 1) > MAX_CELLS {
        (us, vs) = (stops(&u, 1), stops(&v, 1));
    }
    let across: Vec<Bearing> = us.iter().map(|t| bearing(&u, *t)).collect();
    let along: Vec<Bearing> = vs.iter().map(|t| bearing(&v, *t)).collect();
    let mut at = Vec::with_capacity(3 * us.len() * vs.len());
    for a in &across {
        for b in &along {
            let mut h = [0.0f64; 4];
            for i in 0..=du {
                for j in 0..=dv {
                    let by = a.by[i] * b.by[j];
                    let q = 4 * ((a.from + i) * nv + b.from + j);
                    for k in 0..4 {
                        h[k] += by * values[q + k];
                    }
                }
            }
            for k in 0..3 {
                at.push(h[k] / h[3]);
            }
        }
    }
    Ok(Some(Grid { nu: us.len(), nv: vs.len(), at }))
}

/// A grid's sides as runs of its points: u at its start and end, then v. Without those that are a seam or a point.
fn sides_of(g: &Grid) -> Vec<Vec<usize>> {
    let row = |i: usize| -> Vec<usize> { (0..g.nv).map(|j| i * g.nv + j).collect() };
    let column = |j: usize| -> Vec<usize> { (0..g.nu).map(|i| i * g.nv + j).collect() };
    let near = |a: usize, b: usize| (0..3).all(|k| (g.at[3 * a + k] - g.at[3 * b + k]).abs() <= SAME);
    let mut out = Vec::new();
    for (first, last) in [(row(0), row(g.nu - 1)), (column(0), column(g.nv - 1))] {
        if first.iter().zip(&last).all(|(a, b)| near(*a, *b)) {
            continue;
        }
        for side in [first, last] {
            if !side.iter().all(|a| near(*a, side[0])) {
                out.push(side);
            }
        }
    }
    out
}

/// surfaceFaces: a surface's faces, nine numbers a triangle, and its sides as lines of six; None when it doesn't read.
pub fn surface_faces(d: &[u8]) -> R<Option<(Vec<f64>, Vec<f64>)>> {
    let Some(g) = grid_of(d)? else { return Ok(None) };
    let mut triangles = Vec::new();
    let mut face = |a: usize, b: usize, c: usize| {
        let (pa, pb, pc) = (g.point(a), g.point(b), g.point(c));
        // (none where a side of the grid is a point)
        if pa == pb || pb == pc || pc == pa {
            return;
        }
        for p in [pa, pb, pc] {
            triangles.extend_from_slice(&p);
        }
    };
    for i in 0..g.nu - 1 {
        for j in 0..g.nv - 1 {
            let a = i * g.nv + j;
            face(a, a + g.nv, a + g.nv + 1);
            face(a, a + g.nv + 1, a + 1);
        }
    }
    let mut edges = Vec::new();
    for side in sides_of(&g) {
        for pair in side.windows(2) {
            for p in pair {
                edges.extend_from_slice(&g.point(*p));
            }
        }
    }
    Ok(Some((triangles, edges)))
}

/// surfaceWire: a surface's sides, the points of each; None when it doesn't read.
pub fn surface_wire(d: &[u8]) -> R<Option<Vec<Vec<[f64; 3]>>>> {
    let Some(g) = grid_of(d)? else { return Ok(None) };
    Ok(Some(sides_of(&g).iter().map(|side| side.iter().map(|p| g.point(*p)).collect()).collect()))
}
