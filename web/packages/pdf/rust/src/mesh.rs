//! pdfMesh.ts's geometry for mesh shadings (types 4 to 7), step for step: the decoded stream of a mesh read into
//! triangles or patches (readMeshTriangles, readMeshPatches), a triangle cut where its colour changes (meshTriangles),
//! and a patch evaluated as a grid of cells (meshPatches). Colours go out through an `rgbOf` callback, which the caller
//! builds from the colour space and the shading's function, so this module reads no PDF object.

use crate::geometry::Pt;
use crate::shading::{band_count, total_variation};
use crate::util::handed;
use rodeo_format::js;

/// Most pieces one mesh shading is cut into: past this, its cells are coarser.
pub const MESH_PIECE_CAP: f64 = 4096.0;
/// Most triangles or patches one mesh may have; past this the reader gives up.
pub const MESH_ELEMENT_CAP: usize = 16384;
/// The deepest a triangle is cut in two.
const MAX_TRIANGLE_DEPTH: u32 = 8;
/// Two of 255 a channel, the difference between neighbouring pieces a gradient is cut to.
const STEP: f64 = 2.0 / 255.0;

/// A mesh's data layout, from its dictionary.
#[derive(Clone, Debug)]
pub struct MeshLayout {
    pub bpcoord: usize,
    pub bpcomp: usize,
    pub bpflag: usize,
    pub decode: Vec<f64>,
    /// colour components a vertex carries: the colour space's, or 1 (the parameter) with a function
    pub comps: usize,
    /// type 5: the vertices in each row of the lattice
    pub vertices_per_row: f64,
}

/// A vertex: its position in the shading's space and its colour components.
#[derive(Clone, Debug)]
pub struct MeshVertex {
    pub x: f64,
    pub y: f64,
    pub c: Vec<f64>,
}

/// A Coons or tensor patch: its 16 points p[i][j] and its corner colours c00, c03, c33, c30.
#[derive(Clone, Debug)]
pub struct MeshPatch {
    pub p: [[Pt; 4]; 4],
    pub c: [Vec<f64>; 4],
}

/// A piece of solid colour: a convex outline in the shading's space and its colour as RGB (0 to 1).
#[derive(Clone, Debug, PartialEq)]
pub struct MeshPiece {
    pub pts: Vec<Pt>,
    pub rgb: [f64; 3],
}


/// The number at `i`, or NaN past the end (JavaScript's undefined in arithmetic).
fn at_or_nan(v: &[f64], i: usize) -> f64 {
    v.get(i).copied().unwrap_or(f64::NAN)
}

/// Reads a mesh's stream a bit at a time, most significant bit first.
struct BitReader<'a> {
    data: &'a [u8],
    pos: usize,
}

impl<'a> BitReader<'a> {
    fn new(data: &'a [u8]) -> Self {
        BitReader { data, pos: 0 }
    }

    /// the bits not read yet
    fn left(&self) -> i64 {
        self.data.len() as i64 * 8 - self.pos as i64
    }

    /// the next `bits` bits as an unsigned number, or None when the data ends first
    fn read(&mut self, bits: usize) -> Option<f64> {
        if self.pos + bits > self.data.len() * 8 {
            return None;
        }
        let mut v = 0.0;
        for i in 0..bits {
            let p = self.pos + i;
            v = v * 2.0 + ((self.data[p >> 3] >> (7 - (p & 7))) & 1) as f64;
        }
        self.pos += bits;
        Some(v)
    }

    /// moves on to the next byte
    fn align(&mut self) {
        self.pos = self.pos.div_ceil(8) * 8;
    }
}

/// A raw sample of `bits` bits mapped through its Decode range, `lo` to `hi`.
fn decode_sample(raw: f64, bits: usize, lo: f64, hi: f64) -> f64 {
    lo + (raw * (hi - lo)) / (js::pow(2.0, bits as f64) - 1.0)
}

/// The Decode entry at `i`, or the default when there is none.
fn dec(lay: &MeshLayout, i: usize, dflt: f64) -> f64 {
    lay.decode.get(i).copied().unwrap_or(dflt)
}

/// A vertex's position from its two coordinates (Decode entries 0 to 3).
fn read_point(br: &mut BitReader, lay: &MeshLayout) -> Option<Pt> {
    let xr = br.read(lay.bpcoord)?;
    let yr = br.read(lay.bpcoord)?;
    Some(Pt { x: decode_sample(xr, lay.bpcoord, dec(lay, 0, 0.0), dec(lay, 1, 1.0)), y: decode_sample(yr, lay.bpcoord, dec(lay, 2, 0.0), dec(lay, 3, 1.0)) })
}

/// A vertex's colour components (Decode entries from 4 on, two a component).
fn read_colour(br: &mut BitReader, lay: &MeshLayout) -> Option<Vec<f64>> {
    let mut out = Vec::with_capacity(lay.comps);
    for k in 0..lay.comps {
        let raw = br.read(lay.bpcomp)?;
        out.push(decode_sample(raw, lay.bpcomp, dec(lay, 4 + 2 * k, 0.0), dec(lay, 5 + 2 * k, 1.0)));
    }
    Some(out)
}

/// A vertex: its position, then its colour.
fn read_vertex(br: &mut BitReader, lay: &MeshLayout) -> Option<MeshVertex> {
    let p = read_point(br, lay)?;
    let c = read_colour(br, lay)?;
    Some(MeshVertex { x: p.x, y: p.y, c })
}

/// A flagged type 4 vertex, with the byte boundary after it that the spec puts at the end of each.
fn flagged(br: &mut BitReader, lay: &MeshLayout) -> Option<(f64, MeshVertex)> {
    let flag = br.read(lay.bpflag)?;
    let v = read_vertex(br, lay)?;
    br.align();
    Some((flag, v))
}

/// The triangles of a free-form (type 4) or lattice (type 5) mesh. A non-whole VerticesPerRow hands off to the
/// TypeScript (its lattice reads undefined vertices there and throws). None when the data holds no whole triangle
/// or too many.
pub fn read_mesh_triangles(data: &[u8], typ: u32, lay: &MeshLayout) -> Result<Option<Vec<[MeshVertex; 3]>>, String> {
    let mut br = BitReader::new(data);
    let mut out: Vec<[MeshVertex; 3]> = Vec::new();
    if typ == 4 {
        let mut cur: Option<[MeshVertex; 3]> = None;
        while br.left() > 0 {
            let (flag, first_v) = match flagged(&mut br, lay) {
                Some(f) => f,
                None => break,
            };
            let next = match cur.as_ref() {
                // a flag 1 or 2 vertex continues the last triangle: flag 1 from its last two, flag 2 from its first and last
                Some(c) if flag != 0.0 => {
                    if flag == 1.0 {
                        [c[1].clone(), c[2].clone(), first_v]
                    } else {
                        [c[0].clone(), c[2].clone(), first_v]
                    }
                }
                // otherwise a new triangle, its second and third vertices read as their own flagged vertices
                _ => {
                    let second = match flagged(&mut br, lay) {
                        Some(s) => s,
                        None => break,
                    };
                    let third = match flagged(&mut br, lay) {
                        Some(t) => t,
                        None => break,
                    };
                    [first_v, second.1, third.1]
                }
            };
            cur = Some(next.clone());
            out.push(next);
            if out.len() > MESH_ELEMENT_CAP {
                return Ok(None);
            }
        }
    } else {
        let per = lay.vertices_per_row;
        if !(per >= 2.0) {
            return Ok(None);
        }
        if per.fract() != 0.0 {
            return Err(handed());
        }
        let per = per as usize;
        let mut verts: Vec<MeshVertex> = Vec::new();
        while let Some(v) = read_vertex(&mut br, lay) {
            verts.push(v);
            if verts.len() > MESH_ELEMENT_CAP * 2 {
                return Ok(None);
            }
        }
        let rows = verts.len() / per;
        for row in 0..rows.saturating_sub(1) {
            for col in 0..per - 1 {
                let a = verts[row * per + col].clone();
                let b = verts[row * per + col + 1].clone();
                let c = verts[(row + 1) * per + col].clone();
                let d = verts[(row + 1) * per + col + 1].clone();
                out.push([a.clone(), b.clone(), c.clone()]);
                out.push([b, d, c]);
                if out.len() > MESH_ELEMENT_CAP {
                    return Ok(None);
                }
            }
        }
    }
    Ok(if out.is_empty() { None } else { Some(out) })
}

/// The points of a patch round its boundary, in the order the data gives them (p00, p01, p02, p03, p13, p23, p33, p32,
/// p31, p30, p20, p10); the four inner points of a tensor patch follow, in the order p11, p12, p22, p21.
const BOUNDARY: [(usize, usize); 12] = [(0, 0), (0, 1), (0, 2), (0, 3), (1, 3), (2, 3), (3, 3), (3, 2), (3, 1), (3, 0), (2, 0), (1, 0)];
const INNER: [(usize, usize); 4] = [(1, 1), (1, 2), (2, 2), (2, 1)];

/// The patches of a Coons (type 6) or tensor (type 7) mesh. A patch with flag 0 gives all its points and four corner
/// colours; flag 1, 2 or 3 takes the previous patch's edge and gives the other eight boundary points and two colours.
/// None when no patch is whole or there are more than MESH_PIECE_CAP.
pub fn read_mesh_patches(data: &[u8], typ: u32, lay: &MeshLayout) -> Option<Vec<MeshPatch>> {
    let mut br = BitReader::new(data);
    let mut out: Vec<MeshPatch> = Vec::new();
    let mut prev: Option<MeshPatch> = None;
    loop {
        let flag = match br.read(lay.bpflag) {
            Some(f) => f,
            None => break,
        };
        if flag != 0.0 && (flag > 3.0 || prev.is_none()) {
            return if out.is_empty() { None } else { Some(out) };
        }
        let mut boundary: [Option<Pt>; 12] = [None; 12];
        let mut colours: [Option<Vec<f64>>; 4] = [None, None, None, None];
        let mut first = 0;
        if let (true, Some(pv)) = (flag != 0.0, prev.as_ref()) {
            // the shared edge: the previous patch's points 3f to 3f+3 (round the boundary) become this patch's first four
            let before: Vec<Pt> = BOUNDARY.iter().map(|&(i, j)| pv.p[i][j]).collect();
            let f = flag as usize;
            for k in 0..4 {
                boundary[k] = Some(before[(3 * f + k) % 12]);
            }
            colours[0] = Some(pv.c[f % 4].clone());
            colours[1] = Some(pv.c[(f + 1) % 4].clone());
            first = 4;
        }
        let mut ok = true;
        for k in first..12 {
            if !ok {
                break;
            }
            match read_point(&mut br, lay) {
                Some(p) => boundary[k] = Some(p),
                None => ok = false,
            }
        }
        let mut inner: Vec<Pt> = Vec::new();
        if ok && typ == 7 {
            for _ in 0..4 {
                if !ok {
                    break;
                }
                match read_point(&mut br, lay) {
                    Some(p) => inner.push(p),
                    None => ok = false,
                }
            }
        }
        let start = if flag == 0.0 { 0 } else { 2 };
        for k in start..4 {
            if !ok {
                break;
            }
            match read_colour(&mut br, lay) {
                Some(c) => colours[k] = Some(c),
                None => ok = false,
            }
        }
        if !ok || boundary.iter().any(|p| p.is_none()) || colours.iter().any(|c| c.is_none()) {
            break;
        }
        let mut p = [[Pt { x: 0.0, y: 0.0 }; 4]; 4];
        for (k, &(i, j)) in BOUNDARY.iter().enumerate() {
            p[i][j] = boundary[k].unwrap_or(Pt { x: f64::NAN, y: f64::NAN });
        }
        if typ == 7 {
            for (k, &(i, j)) in INNER.iter().enumerate() {
                p[i][j] = inner[k];
            }
        } else {
            coons_inner(&mut p);
        }
        let c = [
            colours[0].clone().unwrap_or_default(),
            colours[1].clone().unwrap_or_default(),
            colours[2].clone().unwrap_or_default(),
            colours[3].clone().unwrap_or_default(),
        ];
        let patch = MeshPatch { p, c };
        out.push(patch.clone());
        // each patch is at least one piece, so a mesh with more patches than the cap is left to its mean colour
        if out.len() as f64 > MESH_PIECE_CAP {
            return None;
        }
        prev = Some(patch);
        br.align();
    }
    if out.is_empty() {
        None
    } else {
        Some(out)
    }
}

/// The four inner points of a Coons patch, from its twelve boundary points (the spec's tensor form of a Coons patch):
/// each is (-4 corner + 6 two neighbours - 2 two far corners + 3 two edge points - the opposite corner) / 9.
fn coons_inner(p: &mut [[Pt; 4]; 4]) {
    let comb = |terms: &[(f64, Pt)]| -> Pt {
        let mut x = 0.0;
        let mut y = 0.0;
        for (w, q) in terms {
            x += w * q.x;
            y += w * q.y;
        }
        Pt { x: x / 9.0, y: y / 9.0 }
    };
    let q = *p;
    p[1][1] = comb(&[(-4.0, q[0][0]), (6.0, q[0][1]), (6.0, q[1][0]), (-2.0, q[0][3]), (-2.0, q[3][0]), (3.0, q[3][1]), (3.0, q[1][3]), (-1.0, q[3][3])]);
    p[1][2] = comb(&[(-4.0, q[0][3]), (6.0, q[0][2]), (6.0, q[1][3]), (-2.0, q[0][0]), (-2.0, q[3][3]), (3.0, q[3][2]), (3.0, q[1][0]), (-1.0, q[3][0])]);
    p[2][1] = comb(&[(-4.0, q[3][0]), (6.0, q[3][1]), (6.0, q[2][0]), (-2.0, q[3][3]), (-2.0, q[0][0]), (3.0, q[0][1]), (3.0, q[2][3]), (-1.0, q[0][3])]);
    p[2][2] = comb(&[(-4.0, q[3][3]), (6.0, q[3][2]), (6.0, q[2][3]), (-2.0, q[3][0]), (-2.0, q[0][3]), (3.0, q[0][2]), (3.0, q[2][0]), (-1.0, q[0][0])]);
}

/// A point of a patch's surface at (u, v): the tensor product of its 16 points with the cubic Bernstein polynomials.
pub fn patch_point(p: &[[Pt; 4]; 4], u: f64, v: f64) -> Pt {
    let bu = bernstein(u);
    let bv = bernstein(v);
    let mut x = 0.0;
    let mut y = 0.0;
    for i in 0..4 {
        for j in 0..4 {
            let w = bu[i] * bv[j];
            x += w * p[i][j].x;
            y += w * p[i][j].y;
        }
    }
    Pt { x, y }
}

/// The four cubic Bernstein weights at t.
fn bernstein(t: f64) -> [f64; 4] {
    let s = 1.0 - t;
    [s * s * s, 3.0 * t * s * s, 3.0 * t * t * s, t * t * t]
}

/// A patch's colour components at (u, v): bilinear in its corners c00 (at 0, 0), c03, c33 and c30.
fn patch_colour(c: &[Vec<f64>; 4], u: f64, v: f64) -> Vec<f64> {
    let w = [(1.0 - u) * (1.0 - v), (1.0 - u) * v, u * v, u * (1.0 - v)];
    (0..c[0].len())
        .map(|k| w[0] * at_or_nan(&c[0], k) + w[1] * at_or_nan(&c[1], k) + w[2] * at_or_nan(&c[2], k) + w[3] * at_or_nan(&c[3], k))
        .collect()
}

/// Whether a polygon's corners turn one way all round (a quadrilateral that doesn't fold).
fn convex(pts: &[Pt]) -> bool {
    let mut sign = 0.0;
    let n = pts.len();
    for i in 0..n {
        let a = pts[i];
        let b = pts[(i + 1) % n];
        let c = pts[(i + 2) % n];
        let cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
        if cross.abs() < 1e-12 {
            continue;
        }
        if sign == 0.0 {
            sign = js::sign(cross);
        } else if js::sign(cross) != sign {
            return false;
        }
    }
    true
}

/// How far a point lies from the segment a to b.
fn off_segment(q: Pt, a: Pt, b: Pt) -> f64 {
    let dx = b.x - a.x;
    let dy = b.y - a.y;
    let len2 = dx * dx + dy * dy;
    let t = if len2 > 0.0 { js::max(0.0, js::min(1.0, ((q.x - a.x) * dx + (q.y - a.y) * dy) / len2)) } else { 0.0 };
    js::hypot(&[q.x - (a.x + t * dx), q.y - (a.y + t * dy)])
}

/// The cells along u and along v a patch needs for its curves to stay within 1/400 of its size.
fn curve_cells(p: &[[Pt; 4]; 4]) -> (f64, f64) {
    let all: Vec<Pt> = p.iter().flatten().copied().collect();
    let xs: Vec<f64> = all.iter().map(|q| q.x).collect();
    let ys: Vec<f64> = all.iter().map(|q| q.y).collect();
    let tol = js::hypot(&[js::max_of(&xs) - js::min_of(&xs), js::max_of(&ys) - js::min_of(&ys)]) / 400.0;
    if !(tol > 0.0) {
        return (1.0, 1.0);
    }
    let pieces = |d: f64| -> f64 {
        if d <= tol {
            1.0
        } else {
            js::min(16.0, ((0.75 * d) / tol).sqrt().ceil())
        }
    };
    let mut dv = 0.0;
    let mut du = 0.0;
    for k in 0..4 {
        dv = js::max(dv, off_segment(p[k][1], p[k][0], p[k][3]));
        dv = js::max(dv, off_segment(p[k][2], p[k][0], p[k][3]));
        du = js::max(du, off_segment(p[1][k], p[0][k], p[3][k]));
        du = js::max(du, off_segment(p[2][k], p[0][k], p[3][k]));
    }
    (pieces(du), pieces(dv))
}

/// The midpoint of two colours' components.
fn mid3(a: &[f64], b: &[f64]) -> Vec<f64> {
    a.iter().enumerate().map(|(k, &v)| (v + b.get(k).copied().unwrap_or(v)) / 2.0).collect()
}

/// A triangle's corner: its position, its components and its RGB.
#[derive(Clone, Debug)]
struct Corner {
    x: f64,
    y: f64,
    c: Vec<f64>,
    rgb: [f64; 3],
}

impl Corner {
    fn pt(&self) -> Pt {
        Pt { x: self.x, y: self.y }
    }
}

/// The pieces of a triangle mesh: each triangle cut in two at the middle of its longest side while its corners'
/// colours differ by more than STEP a channel (down to MAX_TRIANGLE_DEPTH, and no further than the piece budget a
/// triangle has), each piece its colour at its centre. Gouraud shading: the components are interpolated, then converted.
pub fn mesh_triangles(tris: &[[MeshVertex; 3]], rgb_of: &mut dyn FnMut(&[f64]) -> Option<[f64; 3]>) -> Vec<MeshPiece> {
    let budget = js::max(1.0, (MESH_PIECE_CAP / js::max(1.0, tris.len() as f64)).floor());
    let mut out: Vec<MeshPiece> = Vec::new();
    for t in tris {
        let a = to_corner(&t[0], rgb_of);
        let b = to_corner(&t[1], rgb_of);
        let c = to_corner(&t[2], rgb_of);
        if let (Some(a), Some(b), Some(c)) = (a, b, c) {
            cut(&a, &b, &c, budget, 0, rgb_of, &mut out);
        }
    }
    out
}

/// The corner of a vertex, or None when its colour has no RGB.
fn to_corner(v: &MeshVertex, rgb_of: &mut dyn FnMut(&[f64]) -> Option<[f64; 3]>) -> Option<Corner> {
    rgb_of(&v.c).map(|rgb| Corner { x: v.x, y: v.y, c: v.c.clone(), rgb })
}

/// The recursive cut of one triangle (read.ts's `cut` in pdfMesh.ts).
fn cut(a: &Corner, b: &Corner, c: &Corner, room: f64, depth: u32, rgb_of: &mut dyn FnMut(&[f64]) -> Option<[f64; 3]>, out: &mut Vec<MeshPiece>) {
    let variation = (0..3)
        .map(|k| js::max(js::max(a.rgb[k], b.rgb[k]), c.rgb[k]) - js::min(js::min(a.rgb[k], b.rgb[k]), c.rgb[k]))
        .fold(f64::NEG_INFINITY, js::max);
    if variation <= STEP || room < 2.0 || depth >= MAX_TRIANGLE_DEPTH {
        let comps: Vec<f64> = (0..a.c.len()).map(|k| (at_or_nan(&a.c, k) + at_or_nan(&b.c, k) + at_or_nan(&c.c, k)) / 3.0).collect();
        if let Some(rgb) = rgb_of(&comps) {
            out.push(MeshPiece { pts: vec![a.pt(), b.pt(), c.pt()], rgb });
        }
        return;
    }
    // split the longest side at its middle: the two halves each keep the opposite corner
    let sides = [(a, b, c), (b, c, a), (c, a, b)];
    let len = |p: &Corner, q: &Corner| js::hypot(&[p.x - q.x, p.y - q.y]);
    let mut best = sides[0];
    for s in sides.iter().skip(1) {
        if len(s.0, s.1) > len(best.0, best.1) {
            best = *s;
        }
    }
    let (p, q, r) = best;
    let mid = MeshVertex { x: (p.x + q.x) / 2.0, y: (p.y + q.y) / 2.0, c: mid3(&p.c, &q.c) };
    let m = match to_corner(&mid, rgb_of) {
        Some(m) => m,
        None => return,
    };
    let half = (room / 2.0).floor();
    cut(p, &m, r, half, depth + 1, rgb_of, out);
    cut(&m, q, r, half, depth + 1, rgb_of, out);
}

/// The pieces of a Coons or tensor mesh: each patch a grid of cells, as many along each direction as the colour run
/// along its middle line needs (at most 32), each cell its colour at its centre. The cells of all patches are capped at
/// MESH_PIECE_CAP: while there are more, every patch's grid is halved. A cell that isn't convex is cut into four
/// triangles about its centre.
pub fn mesh_patches(patches: &[MeshPatch], rgb_of: &mut dyn FnMut(&[f64]) -> Option<[f64; 3]>) -> Vec<MeshPiece> {
    const SAMPLES: usize = 16;
    let mut grid: Vec<(f64, f64)> = Vec::with_capacity(patches.len());
    for pt in patches {
        let mut at: Vec<Vec<Vec<f64>>> = Vec::with_capacity(SAMPLES + 1);
        for i in 0..=SAMPLES {
            let mut row = Vec::with_capacity(SAMPLES + 1);
            for j in 0..=SAMPLES {
                let col = patch_colour(&pt.c, i as f64 / SAMPLES as f64, j as f64 / SAMPLES as f64);
                row.push(rgb_of(&col).map(|r| r.to_vec()).unwrap_or_else(|| vec![0.0, 0.0, 0.0]));
            }
            at.push(row);
        }
        let mut along_u = 0.0;
        let mut along_v = 0.0;
        for j in 0..=SAMPLES {
            let column: Vec<Vec<f64>> = at.iter().map(|row| row[j].clone()).collect();
            along_u = js::max(along_u, total_variation(&column));
        }
        for i in 0..=SAMPLES {
            along_v = js::max(along_v, total_variation(&at[i]));
        }
        let curve = curve_cells(&pt.p);
        grid.push((js::min(32.0, js::max(band_count(along_u), curve.0)), js::min(32.0, js::max(band_count(along_v), curve.1))));
    }
    // halve every grid until the cells fit the cap
    let total_of = |g: &[(f64, f64)]| g.iter().fold(0.0, |s, (nx, ny)| s + nx * ny);
    let mut total = total_of(&grid);
    while total > MESH_PIECE_CAP && grid.iter().any(|(nx, ny)| *nx > 1.0 || *ny > 1.0) {
        for g in grid.iter_mut() {
            g.0 = (g.0 / 2.0).ceil();
            g.1 = (g.1 / 2.0).ceil();
        }
        total = total_of(&grid);
    }
    let mut out: Vec<MeshPiece> = Vec::new();
    for (n, pt) in patches.iter().enumerate() {
        let (nx, ny) = grid[n];
        let nx_n = if nx.is_nan() { 0 } else { nx as usize };
        let ny_n = if ny.is_nan() { 0 } else { ny as usize };
        // where a patch folds over itself, the spec paints the part with the larger v on top: the cells are painted v
        // outermost, each row of u in turn
        for j in 0..ny_n {
            for i in 0..nx_n {
                let u0 = i as f64 / nx;
                let u1 = (i + 1) as f64 / nx;
                let v0 = j as f64 / ny;
                let v1 = (j + 1) as f64 / ny;
                let rgb = match rgb_of(&patch_colour(&pt.c, (u0 + u1) / 2.0, (v0 + v1) / 2.0)) {
                    Some(r) => r,
                    None => continue,
                };
                let quad = [patch_point(&pt.p, u0, v0), patch_point(&pt.p, u1, v0), patch_point(&pt.p, u1, v1), patch_point(&pt.p, u0, v1)];
                if convex(&quad) {
                    out.push(MeshPiece { pts: quad.to_vec(), rgb });
                    continue;
                }
                let centre = Pt { x: (quad[0].x + quad[1].x + quad[2].x + quad[3].x) / 4.0, y: (quad[0].y + quad[1].y + quad[2].y + quad[3].y) / 4.0 };
                for k in 0..4 {
                    out.push(MeshPiece { pts: vec![quad[k], quad[(k + 1) % 4], centre], rgb });
                }
            }
        }
    }
    out
}
