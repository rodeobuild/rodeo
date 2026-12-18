//! ground3d.ts's pure parts and shapes.ts's offsetLine, step for step (the same float operations in the same order, the
//! trigonometry through the engine's own Math functions, so the same values to the bit): op 501 earcut (the triangles of
//! a polygon with holes: earcut.rs, a copy of format's port, ISC), 502 offsetLine (the mitred offset of a line), 503
//! treeSpots (where the trees stand along a polyline), 504 treeParts (a tree's trunk and crown, as faces). dedupe (shapes.ts)
//! is here as a helper. The drape of triangles over the ground takes the ground as a callback, so it stays in TypeScript,
//! with groundFaces, areaFaces and stripFaces, which call it.

use crate::earcut::earcut;
use crate::points2;
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;
use rodeo_geom::geom::P;
use std::f64::consts::PI;

/// shapes.ts's EPS: the tolerance of samePoint, and the smallest cosine a mitre is cut at.
const EPS: f64 = 1e-9;

/// ground3d.ts's TREE_SPACING_MM: trees along a row, mm apart.
const TREE_SPACING_MM: f64 = 8000.0;

fn hand_off<T>(what: &str) -> Result<T, String> {
    Err(to_typescript(what))
}

fn same_point(a: P, b: P) -> bool {
    (a.x - b.x).abs() <= EPS && (a.y - b.y).abs() <= EPS
}

/// dedupe: the points with each run of repeats of the same point reduced to one.
pub fn dedupe(points: &[P]) -> Vec<P> {
    let mut out: Vec<P> = Vec::with_capacity(points.len());
    for &p in points {
        if out.is_empty() || !same_point(out[out.len() - 1], p) {
            out.push(p);
        }
    }
    out
}

/// offsetLine: the line moved `d` to its left (negative: right), with mitred corners (stretched along the bisector,
/// cut at `miter_limit` times `d`). Empty when fewer than two distinct points remain.
pub fn offset_line(points: &[P], d: f64, miter_limit: f64) -> Vec<P> {
    let pts = dedupe(points);
    let n = pts.len();
    if n < 2 {
        return Vec::new();
    }
    // unit left normal of each segment
    let mut normals: Vec<P> = Vec::with_capacity(n - 1);
    for i in 0..n - 1 {
        let dx = pts[i + 1].x - pts[i].x;
        let dy = pts[i + 1].y - pts[i].y;
        let len = js::hypot(&[dx, dy]);
        normals.push(P { x: -dy / len, y: dx / len });
    }
    let mut out = Vec::with_capacity(n);
    for i in 0..n {
        let p = pts[i];
        if i == 0 {
            out.push(P { x: p.x + normals[0].x * d, y: p.y + normals[0].y * d });
        } else if i == n - 1 {
            out.push(P { x: p.x + normals[n - 2].x * d, y: p.y + normals[n - 2].y * d });
        } else {
            let a = normals[i - 1];
            let b = normals[i];
            let mut mx = a.x + b.x;
            let mut my = a.y + b.y;
            let ml = js::hypot(&[mx, my]);
            if ml < EPS {
                // a full reversal: the previous segment's normal
                out.push(P { x: p.x + a.x * d, y: p.y + a.y * d });
                continue;
            }
            mx /= ml;
            my /= ml;
            // cosine of half the turn: the miter's stretch is 1 / cos
            let cos = mx * a.x + my * a.y;
            let k = js::min(miter_limit, 1.0 / js::max(cos, EPS));
            out.push(P { x: p.x + mx * d * k, y: p.y + my * d * k });
        }
    }
    out
}

/// treeSpots: where trees stand along a polyline: its first point, then every TREE_SPACING_MM along it, and its last
/// point too when it is more than half a spacing past the last tree.
pub fn tree_spots(points: &[P]) -> Vec<P> {
    let pts = dedupe(points);
    if pts.is_empty() {
        return Vec::new();
    }
    let mut out = vec![pts[0]];
    let mut carried = 0.0;
    for i in 0..pts.len() - 1 {
        let (a, b) = (pts[i], pts[i + 1]);
        let l = js::hypot(&[b.x - a.x, b.y - a.y]);
        let mut s = TREE_SPACING_MM - carried;
        while s <= l {
            out.push(P { x: a.x + ((b.x - a.x) * s) / l, y: a.y + ((b.y - a.y) * s) / l });
            s += TREE_SPACING_MM;
        }
        carried = l - (s - TREE_SPACING_MM);
    }
    let end = pts[pts.len() - 1];
    let last = out[out.len() - 1];
    if js::hypot(&[end.x - last.x, end.y - last.y]) > TREE_SPACING_MM / 2.0 {
        out.push(end);
    }
    out
}

/// treeParts: a six-sided trunk (its five side faces and its top) and a round crown `radius` across, each face as flat
/// x, y, z triples; the trunk's foot at the origin.
pub fn tree_parts(radius: f64) -> (Vec<Vec<f64>>, Vec<Vec<f64>>) {
    let trunk_r = 180.0;
    let trunk_top = 2800.0;
    let ring: Vec<[f64; 2]> = (0..6)
        .map(|k| {
            let t = (2.0 * PI * k as f64) / 6.0;
            [trunk_r * js::cos(t), trunk_r * js::sin(t)]
        })
        .collect();
    let mut trunk: Vec<Vec<f64>> = Vec::new();
    for k in 0..6 {
        let [x0, y0] = ring[k];
        let [x1, y1] = ring[(k + 1) % 6];
        trunk.push(vec![x0, y0, 0.0, x1, y1, 0.0, x1, y1, trunk_top, x0, y0, trunk_top]);
    }
    trunk.push(ring.iter().flat_map(|&[x, y]| [x, y, trunk_top]).collect());

    // the crown: a sphere of 10 slices and 6 bands, its middle 0.8 of its radius over the trunk's top
    let cz = trunk_top + radius * 0.8;
    let slices = 10usize;
    let bands = 6usize;
    let at = |band: usize, slice: usize| -> [f64; 3] {
        let phi = (PI * band as f64) / bands as f64;
        let theta = (2.0 * PI * slice as f64) / slices as f64;
        [radius * js::sin(phi) * js::cos(theta), radius * js::sin(phi) * js::sin(theta), cz + radius * js::cos(phi)]
    };
    let mut crown: Vec<Vec<f64>> = Vec::new();
    for b in 0..bands {
        for s in 0..slices {
            let p00 = at(b, s);
            let p01 = at(b, s + 1);
            let p10 = at(b + 1, s);
            let p11 = at(b + 1, s + 1);
            // from the top down, anticlockwise seen from outside
            let corners: Vec<[f64; 3]> = if b == 0 {
                vec![p00, p10, p11]
            } else if b == bands - 1 {
                vec![p00, p10, p01]
            } else {
                vec![p00, p10, p11, p01]
            };
            crown.push(corners.iter().flat_map(|p| p.iter().copied()).collect());
        }
    }
    (trunk, crown)
}

fn num(v: &Value) -> Result<f64, String> {
    match v.as_f64() {
        Some(x) if x.is_finite() => Ok(x),
        _ => hand_off("a number is not finite"),
    }
}

fn nums_of(v: &Value) -> Result<Vec<f64>, String> {
    let n = v.nums().ok_or_else(|| to_typescript("expected a list of numbers"))?;
    if n.iter().all(|x| x.is_finite()) {
        Ok(n)
    } else {
        hand_off("a number is not finite")
    }
}

fn pts_value(p: &[P]) -> Value {
    Value::F64s(p.iter().flat_map(|q| [q.x, q.y]).collect())
}

fn clamp(v: f64, lo: f64, hi: f64) -> f64 {
    if v < lo {
        lo
    } else if v > hi {
        hi
    } else {
        v
    }
}

/// gridRange (terrain.ts): the lowest and highest finite values of a grid, skipping the rest; (0, 0) when none.
pub fn grid_range(grid: &[f64]) -> (f64, f64) {
    let mut min = f64::INFINITY;
    let mut max = f64::NEG_INFINITY;
    for &v in grid {
        if !v.is_finite() {
            continue;
        }
        if v < min {
            min = v;
        }
        if v > max {
            max = v;
        }
    }
    if min.is_finite() {
        (min, max)
    } else {
        (0.0, 0.0)
    }
}

/// gridHeightAt (terrain.ts): the height at a point in grid coordinates (cells), bilinear within the grid. A grid of
/// fewer than two cells a side, or a point that is not finite, is handed back to the TypeScript.
pub fn grid_height_at(grid: &[f64], nx: f64, ny: f64, x: f64, y: f64) -> Result<f64, String> {
    if nx < 2.0 || ny < 2.0 || nx.fract() != 0.0 || ny.fract() != 0.0 || !x.is_finite() || !y.is_finite() {
        return hand_off("a grid point or size the TypeScript takes");
    }
    let i = clamp(x.floor(), 0.0, nx - 2.0);
    let j = clamp(y.floor(), 0.0, ny - 2.0);
    let fx = clamp(x - i, 0.0, 1.0);
    let fy = clamp(y - j, 0.0, 1.0);
    let base = j * nx + i;
    let cell = |k: f64| -> Result<f64, String> {
        match grid.get(k as usize) {
            Some(&v) => Ok(v),
            None => hand_off("a grid cell past the grid"),
        }
    };
    let a = cell(base)?;
    let b = cell(base + 1.0)?;
    let c = cell(base + nx)?;
    let d = cell(base + nx + 1.0)?;
    let top = a + (b - a) * fx;
    let bottom = c + (d - c) * fx;
    Ok(top + (bottom - top) * fy)
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => {
            // earcut(data, holeIndices, dim): holes are the starts of the rings after the first
            let data = nums_of(input.at(0))?;
            let dim = num(input.at(2))?;
            if dim != 2.0 && dim != 3.0 {
                return hand_off("the dimension is 2 or 3");
            }
            let points = data.len() / dim as usize;
            let holes: Vec<usize> = nums_of(input.at(1))?
                .into_iter()
                .map(|h| if h >= 0.0 && h.fract() == 0.0 && (h as usize) <= points { Ok(h as usize) } else { hand_off("a hole index is not a point") })
                .collect::<Result<_, _>>()?;
            let tri = earcut(&data, &holes, dim as usize);
            Ok(Value::F64s(tri.into_iter().map(|i| i as f64).collect()))
        }
        2 => {
            let points: Vec<P> = points2(input.at(0))?.into_iter().map(|q| P { x: q[0], y: q[1] }).collect();
            let d = num(input.at(1))?;
            let miter = num(input.at(2))?;
            Ok(pts_value(&offset_line(&points, d, miter)))
        }
        3 => {
            let points: Vec<P> = points2(input.at(0))?.into_iter().map(|q| P { x: q[0], y: q[1] }).collect();
            Ok(pts_value(&tree_spots(&points)))
        }
        4 => {
            let (trunk, crown) = tree_parts(num(input.at(0))?);
            let faces = |list: Vec<Vec<f64>>| Value::Arr(list.into_iter().map(Value::F64s).collect());
            Ok(Value::Arr(vec![faces(trunk), faces(crown)]))
        }
        51 => {
            let (min, max) = grid_range(&input.at(0).nums().ok_or_else(|| to_typescript("the grid is a list of numbers"))?);
            Ok(Value::F64s(vec![min, max]))
        }
        52 => {
            let grid = input.at(0).nums().ok_or_else(|| to_typescript("the grid is a list of numbers"))?;
            Ok(Value::Num(grid_height_at(&grid, num(input.at(1))?, num(input.at(2))?, num(input.at(3))?, num(input.at(4))?)?))
        }
        _ => Err(format!("no ground operation {own}")),
    }
}
