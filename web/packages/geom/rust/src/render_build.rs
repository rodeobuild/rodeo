//! ../../src/renderBuild.ts in Rust (geom module 86): the render scene build's per-vertex and per-triangle loops, step for step.
//!   8601 compact(pos, uv, has_uv, index, has_index, count) -> [positions F32s, uvs F32s, normals F32s]
//!        the face's first `count` corners through the index (when has_index), with THREE's flat normals. uvs is
//!        empty when has_uv is 0. A corner past an array's end reads as NaN, as undefined does in the TypeScript.
//!   8602 library(pos, drawn, own_uvs) -> [uvs F32s, tangents F32s]: libraryAttributesTs (drawn is empty when unused).
//!   8603 sloping(meta, pos, index, matrices, box, n, rule) -> Bool: isSlopingTs. meta is eight numbers a part:
//!        pos offset, pos length, has pos, index offset, index length, has index, matrix offset, has matrix.
//!        box is min x, min y, max x, max y; rule is cover, level, tolerance, toleranceMm.
//!   8604 runs(index, has_index, count, starts, ends) -> I32s: trianglesRunTs (-1 for no run).
//!   8605 firstRuns(run) -> I32s [n, the n distinct runs in first-appearance order, one slot per triangle]: the scene
//!        builder's owner numbering (firstRunsTs in renderBuild.ts).
//! Each op keeps the TypeScript's arithmetic and order. A value written to a Float32Array is rounded as the typed array
//! does (`as f32`). Math.sign, Math.min/max, Math.hypot and Math.floor go through rodeo_format::js.

use std::borrow::Cow;

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

type Res<T> = Result<T, String>;

fn f32s_of(v: &Value) -> Res<Cow<'_, [f32]>> {
    match v {
        Value::F32s(a) => Ok(Cow::Borrowed(a.as_slice())),
        Value::Nums(a) => Ok(Cow::Owned(a.iter().map(|x| *x as f32).collect())),
        _ => Err(to_typescript("a Float32Array the module does not take")),
    }
}

fn u32s_of(v: &Value) -> Res<Cow<'_, [u32]>> {
    match v {
        Value::U32s(a) => Ok(Cow::Borrowed(a.as_slice())),
        Value::U16s(a) => Ok(Cow::Owned(a.iter().map(|x| *x as u32).collect())),
        Value::Nums(a) => Ok(Cow::Owned(a.iter().map(|x| *x as u32).collect())),
        _ => Err(to_typescript("an index the module does not take")),
    }
}

fn f64s_of(v: &Value) -> Res<Cow<'_, [f64]>> {
    match v {
        Value::F64s(a) => Ok(Cow::Borrowed(a.as_slice())),
        Value::Nums(a) => Ok(Cow::Borrowed(a.as_slice())),
        _ => Err(to_typescript("a list of numbers the module does not take")),
    }
}

fn num(v: &Value) -> Res<f64> {
    match v.as_f64() {
        Some(x) => Ok(x),
        None => Err(to_typescript("an argument that is not a number")),
    }
}

/// A typed array's value at `i` as a JavaScript read gives it: NaN past the end.
#[inline]
fn at(a: &[f32], i: usize) -> f64 {
    match a.get(i) {
        Some(v) => *v as f64,
        None => f64::NAN,
    }
}

/// THREE's normalize: the length, or 1 when it is zero or NaN (`length() || 1`), then multiplied by 1 over it.
#[inline]
fn normalized(x: f64, y: f64, z: f64) -> (f64, f64, f64) {
    let len = (x * x + y * y + z * z).sqrt();
    let s = if len == 0.0 || len.is_nan() { 1.0 } else { len };
    let m = 1.0 / s;
    (x * m, y * m, z * m)
}

/// compactCopyTs: the copy's positions and UVs, then the flat normals (vertexNormalsTs).
fn compact(pos: &[f32], uv: Option<&[f32]>, index: Option<&[u32]>, count: usize) -> (Vec<f32>, Option<Vec<f32>>, Vec<f32>) {
    let mut positions = vec![0f32; count * 3];
    let mut uvs = uv.map(|_| vec![0f32; count * 2]);
    for k in 0..count {
        let v: Option<usize> = match index {
            Some(ix) => ix.get(k).map(|x| *x as usize),
            None => Some(k),
        };
        let (px, py, pz, ux, uy) = match v {
            Some(v) => (
                at(pos, 3 * v) as f32,
                at(pos, 3 * v + 1) as f32,
                at(pos, 3 * v + 2) as f32,
                uv.map(|u| at(u, 2 * v) as f32),
                uv.map(|u| at(u, 2 * v + 1) as f32),
            ),
            None => (
                f32::NAN,
                f32::NAN,
                f32::NAN,
                uv.map(|_| f32::NAN),
                uv.map(|_| f32::NAN),
            ),
        };
        positions[3 * k] = px;
        positions[3 * k + 1] = py;
        positions[3 * k + 2] = pz;
        if let (Some(out), Some(ux), Some(uy)) = (uvs.as_mut(), ux, uy) {
            out[2 * k] = ux;
            out[2 * k + 1] = uy;
        }
    }
    let normals = vertex_normals(&positions);
    (positions, uvs, normals)
}

/// vertexNormalsTs: THREE's computeVertexNormals on an unindexed geometry, then normalizeNormals.
fn vertex_normals(positions: &[f32]) -> Vec<f32> {
    let n = positions.len() / 3;
    let mut normal = vec![0f32; positions.len()];
    let mut i = 0usize;
    while i < n {
        let pa = (at(positions, 3 * i), at(positions, 3 * i + 1), at(positions, 3 * i + 2));
        let pb = (at(positions, 3 * (i + 1)), at(positions, 3 * (i + 1) + 1), at(positions, 3 * (i + 1) + 2));
        let pc = (at(positions, 3 * (i + 2)), at(positions, 3 * (i + 2) + 1), at(positions, 3 * (i + 2) + 2));
        // cb = pC - pB, ab = pA - pB, then cb.cross(ab)
        let (cbx, cby, cbz) = (pc.0 - pb.0, pc.1 - pb.1, pc.2 - pb.2);
        let (abx, aby, abz) = (pa.0 - pb.0, pa.1 - pb.1, pa.2 - pb.2);
        let nx = cby * abz - cbz * aby;
        let ny = cbz * abx - cbx * abz;
        let nz = cbx * aby - cby * abx;
        for k in 0..3 {
            if i + k < n {
                normal[3 * (i + k)] = nx as f32;
                normal[3 * (i + k) + 1] = ny as f32;
                normal[3 * (i + k) + 2] = nz as f32;
            }
        }
        i += 3;
    }
    for i in 0..n {
        let (x, y, z) = normalized(normal[3 * i] as f64, normal[3 * i + 1] as f64, normal[3 * i + 2] as f64);
        normal[3 * i] = x as f32;
        normal[3 * i + 1] = y as f32;
        normal[3 * i + 2] = z as f32;
    }
    normal
}

/// libraryAttributesTs.
fn library(pos: &[f32], drawn: &[f32], own_uvs: bool) -> (Vec<f32>, Vec<f32>) {
    let n = pos.len() / 3;
    let mut uvs = vec![0f32; n * 2];
    let mut tangents = vec![0f32; n * 4];
    if own_uvs {
        for i in 0..n {
            uvs[2 * i] = at(drawn, 2 * i) as f32;
            uvs[2 * i + 1] = at(drawn, 2 * i + 1) as f32;
        }
    }
    let mut t = 0usize;
    while t + 2 < n {
        let px = [at(pos, 3 * t), at(pos, 3 * (t + 1)), at(pos, 3 * (t + 2))];
        let py = [at(pos, 3 * t + 1), at(pos, 3 * (t + 1) + 1), at(pos, 3 * (t + 2) + 1)];
        let pz = [at(pos, 3 * t + 2), at(pos, 3 * (t + 1) + 2), at(pos, 3 * (t + 2) + 2)];
        // e1 = p1 - p0, e2 = p2 - p0, normal = e1 x e2
        let (e1x, e1y, e1z) = (px[1] - px[0], py[1] - py[0], pz[1] - pz[0]);
        let (e2x, e2y, e2z) = (px[2] - px[0], py[2] - py[0], pz[2] - pz[0]);
        let (mut nx, mut ny, mut nz) = (e1y * e2z - e1z * e2y, e1z * e2x - e1x * e2z, e1x * e2y - e1y * e2x);
        // a degenerate triangle has no normal: it is taken to face up
        if nx * nx + ny * ny + nz * nz > 0.0 {
            (nx, ny, nz) = normalized(nx, ny, nz);
        } else {
            (nx, ny, nz) = (0.0, 0.0, 1.0);
        }

        if !own_uvs {
            let ax = nx.abs();
            let ay = ny.abs();
            let az = nz.abs();
            for k in 0..3 {
                let (x, y, z) = (px[k], py[k], pz[k]);
                let (u, v);
                if az >= ax && az >= ay {
                    u = x;
                    v = y;
                } else if ax >= ay {
                    u = y * js::sign(nx);
                    v = z;
                } else {
                    u = -x * js::sign(ny);
                    v = z;
                }
                uvs[2 * (t + k)] = (u / 1000.0) as f32;
                uvs[2 * (t + k) + 1] = (v / 1000.0) as f32;
            }
        }

        // the derivatives of position along u and v, read back from the Float32 UVs
        let du1 = uvs[2 * (t + 1)] as f64 - uvs[2 * t] as f64;
        let dv1 = uvs[2 * (t + 1) + 1] as f64 - uvs[2 * t + 1] as f64;
        let du2 = uvs[2 * (t + 2)] as f64 - uvs[2 * t] as f64;
        let dv2 = uvs[2 * (t + 2) + 1] as f64 - uvs[2 * t + 1] as f64;
        let det = du1 * dv2 - du2 * dv1;
        let (mut tx, mut ty, mut tz) = (0.0f64, 0.0f64, 0.0f64);
        let (mut bx, mut by, mut bz) = (0.0f64, 0.0f64, 0.0f64);
        if det.abs() > 1e-12 {
            let inv = 1.0 / det;
            tx = (e1x * dv2 - e2x * dv1) * inv;
            ty = (e1y * dv2 - e2y * dv1) * inv;
            tz = (e1z * dv2 - e2z * dv1) * inv;
            bx = (e2x * du1 - e1x * du2) * inv;
            by = (e2y * du1 - e1y * du2) * inv;
            bz = (e2z * du1 - e1z * du2) * inv;
        }
        // across the normal, then to unit length; the bitangent is cross(normal, tangent) times w
        let along = tx * tx + ty * ty + tz * tz;
        let d = -(tx * nx + ty * ny + tz * nz);
        tx += nx * d;
        ty += ny * d;
        tz += nz * d;
        let mut w = 1.0f64;
        if along > 0.0 && tx * tx + ty * ty + tz * tz > 1e-12 * along {
            (tx, ty, tz) = normalized(tx, ty, tz);
            let cx = ny * tz - nz * ty;
            let cy = nz * tx - nx * tz;
            let cz = nx * ty - ny * tx;
            w = if cx * bx + cy * by + cz * bz < 0.0 { -1.0 } else { 1.0 };
        } else {
            let small = nx.abs() < 0.9;
            let ax = if small { 1.0 } else { 0.0 };
            let ay = if small { 0.0 } else { 1.0 };
            (tx, ty, tz) = normalized(ay * nz - 0.0 * ny, 0.0 * nx - ax * nz, ax * ny - ay * nx);
        }
        for k in 0..3 {
            tangents[4 * (t + k)] = tx as f32;
            tangents[4 * (t + k) + 1] = ty as f32;
            tangents[4 * (t + k) + 2] = tz as f32;
            tangents[4 * (t + k) + 3] = w as f32;
        }
        t += 3;
    }
    (uvs, tangents)
}

/// The grid's lowest points, cell by cell (isSlopingTs's `low`): `paint` lowers every cell of a rectangle to `z` where `z`
/// is lower, and `finish` gives the cells in order (row `iy`, then column `ix`). The minimum is order-free, so the
/// result is the TypeScript's to the bit whichever way it is reached.
///
/// For a grid up to MAX_BLOCK_SIDE cells a side, `Blocks` keeps each rectangle as four overlapping power-of-two blocks
/// (a sparse table over both axes: a rectangle of w by h cells is the union of its four blocks of 2^kx by 2^ky, the
/// kx and ky the largest that fit). A block is lowered once, and `finish` pushes each block's value down to its halves
/// (x first, then y) so a cell takes the least of every block that holds it. That is the least of every rectangle over
/// the cell, which is what painting each cell in turn gives; the work per triangle is four updates, not one per cell.
/// A larger grid takes `Cells`, the cell-by-cell loop.
enum Lows {
    Blocks { side: usize, levels: usize, tab: Vec<f64> },
    Cells { side: usize, low: Vec<f64> },
}

const MAX_BLOCK_SIDE: usize = 64;

impl Lows {
    fn new(side: usize) -> Lows {
        if side <= MAX_BLOCK_SIDE {
            let levels = (usize::BITS - 1 - side.leading_zeros()) as usize + 1;
            Lows::Blocks { side, levels, tab: vec![f64::INFINITY; levels * levels * side * side] }
        } else {
            Lows::Cells { side, low: vec![f64::INFINITY; side * side] }
        }
    }

    /// The rectangle of cells from (x0, y0) to (x1, y1) inclusive, each a cell index as the TypeScript's `cell` gives it
    /// (an integer from 0 to side - 1, or NaN). Nothing is painted unless x0 <= x1 and y0 <= y1, which is when the
    /// TypeScript's loops run at all (a box with its maxX below its minX makes cw negative, and NaN fails every test).
    fn paint(&mut self, x0: f64, x1: f64, y0: f64, y1: f64, z: f64) {
        if !(x0 <= x1 && y0 <= y1) {
            return;
        }
        match self {
            Lows::Blocks { side, levels, tab } => {
                let (x0, x1, y0, y1) = (x0 as usize, x1 as usize, y0 as usize, y1 as usize);
                let kx = (usize::BITS - 1 - (x1 - x0 + 1).leading_zeros()) as usize;
                let ky = (usize::BITS - 1 - (y1 - y0 + 1).leading_zeros()) as usize;
                let xs = [x0, x1 + 1 - (1 << kx)];
                let ys = [y0, y1 + 1 - (1 << ky)];
                for &x in &xs {
                    for &y in &ys {
                        let i = ((kx * *levels + ky) * *side + x) * *side + y;
                        if z < tab[i] {
                            tab[i] = z;
                        }
                    }
                }
            }
            Lows::Cells { side, low } => {
                let (x0, x1, y0, y1) = (x0 as usize, x1 as usize, y0 as usize, y1 as usize);
                for iy in y0..=y1 {
                    for ix in x0..=x1 {
                        let c = iy * *side + ix;
                        if z < low[c] {
                            low[c] = z;
                        }
                    }
                }
            }
        }
    }

    /// The cells' lowest points, row by row (index iy * side + ix). Infinity where no triangle lies over the cell.
    fn finish(mut self) -> Vec<f64> {
        match &mut self {
            Lows::Blocks { side, levels, tab } => {
                let (side, levels) = (*side, *levels);
                let at = |kx: usize, ky: usize, x: usize, y: usize| ((kx * levels + ky) * side + x) * side + y;
                // x first: a block of 2^kx columns passes its value to the two halves of 2^(kx - 1) at x and x + half
                for kx in (1..levels).rev() {
                    let half = 1usize << (kx - 1);
                    for ky in 0..levels {
                        for x in 0..=(side - (1 << kx)) {
                            for y in 0..=(side - (1 << ky)) {
                                let v = tab[at(kx, ky, x, y)];
                                for xs in [x, x + half] {
                                    let j = at(kx - 1, ky, xs, y);
                                    if v < tab[j] {
                                        tab[j] = v;
                                    }
                                }
                            }
                        }
                    }
                }
                // then y, over every x block (which by now holds its x-ancestors' values)
                for ky in (1..levels).rev() {
                    let half = 1usize << (ky - 1);
                    for kx in 0..levels {
                        for x in 0..=(side - (1 << kx)) {
                            for y in 0..=(side - (1 << ky)) {
                                let v = tab[at(kx, ky, x, y)];
                                for ys in [y, y + half] {
                                    let j = at(kx, ky - 1, x, ys);
                                    if v < tab[j] {
                                        tab[j] = v;
                                    }
                                }
                            }
                        }
                    }
                }
                let mut low = vec![f64::INFINITY; side * side];
                for iy in 0..side {
                    for ix in 0..side {
                        low[iy * side + ix] = tab[at(0, 0, ix, iy)];
                    }
                }
                low
            }
            Lows::Cells { low, .. } => std::mem::take(low),
        }
    }
}

/// Math.min over three numbers, as a fold from Infinity (js::min_of's order), inlined: the sloping test takes one per
/// triangle, and the slice fold is not inlined into it.
#[inline]
fn min3(v: [f64; 3]) -> f64 {
    js::min(js::min(js::min(f64::INFINITY, v[0]), v[1]), v[2])
}

/// Math.max over three numbers, as a fold from -Infinity (js::max_of's order), inlined.
#[inline]
fn max3(v: [f64; 3]) -> f64 {
    js::max(js::max(js::max(f64::NEG_INFINITY, v[0]), v[1]), v[2])
}

/// isSlopingTs over the flattened parts.
fn sloping(meta: &[f64], pos: &[f32], index: &[u32], mats: &[f64], bx: [f64; 4], n: f64, rule: [f64; 4]) -> bool {
    let (x0, y0, x1, y1) = (bx[0], bx[1], bx[2], bx[3]);
    let cw = {
        let v = (x1 - x0) / n;
        if v == 0.0 || v.is_nan() { 1.0 } else { v }
    };
    let ch = {
        let v = (y1 - y0) / n;
        if v == 0.0 || v.is_nan() { 1.0 } else { v }
    };
    let side = n as usize;
    let mut grid = Lows::new(side);
    let cell = |c: f64| js::min(n - 1.0, js::max(0.0, c.floor()));
    for p in meta.chunks_exact(8) {
        let (pos_off, pos_len, has_pos) = (p[0] as usize, p[1] as usize, p[2] != 0.0);
        let (idx_off, idx_len, has_idx) = (p[3] as usize, p[4] as usize, p[5] != 0.0);
        let (mat_off, has_mat) = (p[6] as usize, p[7] != 0.0);
        if !has_pos {
            continue;
        }
        let pp = &pos[pos_off..pos_off + pos_len];
        let ix = if has_idx { &index[idx_off..idx_off + idx_len] } else { &[][..] };
        let count = if has_idx { idx_len as f64 } else { pos_len as f64 / 3.0 };
        let m: &[f64] = if has_mat { &mats[mat_off..mat_off + 16] } else { &[][..] };
        let mut t = 0.0f64;
        while t + 2.0 < count {
            let mut vx = [0.0f64; 3];
            let mut vy = [0.0f64; 3];
            let mut vz = [0.0f64; 3];
            for k in 0..3 {
                let i = if has_idx { ix.get((t as usize) + k).map(|x| *x as usize) } else { Some(t as usize + k) };
                let (mut x, mut y, mut z) = match i {
                    Some(i) => (at(pp, 3 * i), at(pp, 3 * i + 1), at(pp, 3 * i + 2)),
                    None => (f64::NAN, f64::NAN, f64::NAN),
                };
                if has_mat {
                    let e = m;
                    let w = 1.0 / (e[3] * x + e[7] * y + e[11] * z + e[15]);
                    let nx = (e[0] * x + e[4] * y + e[8] * z + e[12]) * w;
                    let ny = (e[1] * x + e[5] * y + e[9] * z + e[13]) * w;
                    let nz = (e[2] * x + e[6] * y + e[10] * z + e[14]) * w;
                    x = nx;
                    y = ny;
                    z = nz;
                }
                vx[k] = x;
                vy[k] = y;
                vz[k] = z;
            }
            let z = min3(vz);
            let ix0 = cell((min3(vx) - x0) / cw);
            let ix1 = cell((max3(vx) - x0) / cw);
            let iy0 = cell((min3(vy) - y0) / ch);
            let iy1 = cell((max3(vy) - y0) / ch);
            grid.paint(ix0, ix1, iy0, iy1, z);
            t += 3.0;
        }
    }
    let mut lows: Vec<f64> = grid.finish().into_iter().filter(|v| v.is_finite()).collect();
    lows.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    if (lows.len() as f64) < rule[0] * n * n {
        return false;
    }
    let band = 2.0 * js::max(rule[3], rule[2] * js::hypot(&[x1 - x0, y1 - y0]));
    let mut most = 0usize;
    let mut j = 0usize;
    for i in 0..lows.len() {
        while lows[i] - lows[j] > band {
            j += 1;
        }
        most = most.max(i - j + 1);
    }
    (most as f64) < rule[1] * lows.len() as f64
}

/// trianglesRunTs: the run of each triangle, by binary search with the last run tried first.
fn runs(index: Option<&[u32]>, count: usize, starts: &[f64], ends: &[f64]) -> Vec<i32> {
    let out_len = count / 3;
    let mut out = vec![-1i32; out_len];
    let mut last: isize = -1;
    for t in 0..out_len {
        let raw = match index {
            Some(ix) => match ix.get(3 * t) {
                Some(v) => *v as f64,
                None => f64::NAN,
            },
            None => (3 * t) as f64,
        };
        let item = (raw / 3.0).floor();
        if last < 0 || item < starts[last as usize] || item >= ends[last as usize] {
            last = find_run(starts, ends, item);
        }
        out[t] = last as i32;
    }
    out
}

fn find_run(starts: &[f64], ends: &[f64], item: f64) -> isize {
    let mut lo: isize = 0;
    let mut hi: isize = starts.len() as isize - 1;
    while lo <= hi {
        let mid = (lo + hi) >> 1;
        let m = mid as usize;
        if item < starts[m] {
            hi = mid - 1;
        } else if item >= ends[m] {
            lo = mid + 1;
        } else {
            return mid;
        }
    }
    -1
}

pub fn call(own: u32, input: Value) -> Res<Value> {
    match own {
        1 => {
            let pos = f32s_of(input.at(0))?;
            let uv_has = num(input.at(2))? != 0.0;
            let uv = f32s_of(input.at(1))?;
            let ix_has = num(input.at(4))? != 0.0;
            let ix = u32s_of(input.at(3))?;
            let count_f = num(input.at(5))?;
            if !(count_f >= 0.0 && count_f.fract() == 0.0 && count_f.is_finite()) {
                return Err(to_typescript("a count the TypeScript sizes itself"));
            }
            let count = count_f as usize;
            let (p, u, nrm) = compact(&pos, if uv_has { Some(&uv) } else { None }, if ix_has { Some(&ix) } else { None }, count);
            let uvs_value = match u {
                Some(u) => Value::F32s(u),
                None => Value::F32s(Vec::new()),
            };
            Ok(Value::Arr(vec![Value::F32s(p), uvs_value, Value::F32s(nrm)]))
        }
        2 => {
            let pos = f32s_of(input.at(0))?;
            let drawn = f32s_of(input.at(1))?;
            let own_uvs = num(input.at(2))? != 0.0;
            if pos.len() % 3 != 0 {
                return Err(to_typescript("corners that are not whole triangles of three"));
            }
            let (uvs, tangents) = library(&pos, &drawn, own_uvs);
            Ok(Value::Arr(vec![Value::F32s(uvs), Value::F32s(tangents)]))
        }
        3 => {
            let meta = f64s_of(input.at(0))?;
            let pos = f32s_of(input.at(1))?;
            let index = u32s_of(input.at(2))?;
            let mats = f64s_of(input.at(3))?;
            let b = f64s_of(input.at(4))?;
            let n = num(input.at(5))?;
            let r = f64s_of(input.at(6))?;
            if meta.len() % 8 != 0 || b.len() != 4 || r.len() != 4 || !(n >= 1.0 && n.fract() == 0.0) {
                return Err(to_typescript("a footprint the TypeScript sizes itself"));
            }
            let bx = [b[0], b[1], b[2], b[3]];
            let rule = [r[0], r[1], r[2], r[3]];
            Ok(Value::Bool(sloping(&meta, &pos, &index, &mats, bx, n, rule)))
        }
        4 => {
            let ix_has = num(input.at(1))? != 0.0;
            let ix = u32s_of(input.at(0))?;
            let count_f = num(input.at(2))?;
            if !(count_f >= 0.0 && count_f.fract() == 0.0 && count_f.is_finite()) {
                return Err(to_typescript("a count the TypeScript sizes itself"));
            }
            let starts = f64s_of(input.at(3))?;
            let ends = f64s_of(input.at(4))?;
            if starts.len() != ends.len() {
                return Err(to_typescript("runs whose starts and ends differ"));
            }
            let out = runs(if ix_has { Some(&ix) } else { None }, count_f as usize, &starts, &ends);
            Ok(Value::I32s(out))
        }
        5 => match input.at(0) {
            Value::I32s(run) => Ok(Value::I32s(first_runs(run))),
            _ => Err(to_typescript("the triangles' runs as an Int32Array")),
        },
        _ => Err(format!("no operation {own}")),
    }
}

/// firstRuns (op 8605): the distinct runs in order of their first triangle (any run below zero is -1, no run), then each
/// triangle's slot in that list. Output: [n, the n distinct runs, one slot per triangle]. The TypeScript numbers each
/// run's object at its first slot, so the numbers come out as the per-triangle loop gives them.
fn first_runs(run: &[i32]) -> Vec<i32> {
    let norm = |r: i32| if r < 0 { -1 } else { r };
    let top = run.iter().map(|&r| norm(r)).max().unwrap_or(-1);
    // slot_of[r + 1] is r's slot, or -1 for none yet
    let mut slot_of = vec![-1i32; (top + 2) as usize];
    let mut uniq: Vec<i32> = Vec::new();
    let mut slots: Vec<i32> = Vec::with_capacity(run.len());
    for &raw in run {
        let r = norm(raw);
        let k = (r + 1) as usize;
        if slot_of[k] < 0 {
            slot_of[k] = uniq.len() as i32;
            uniq.push(r);
        }
        slots.push(slot_of[k]);
    }
    let mut out = Vec::with_capacity(1 + uniq.len() + slots.len());
    out.push(uniq.len() as i32);
    out.extend(uniq);
    out.extend(slots);
    out
}
