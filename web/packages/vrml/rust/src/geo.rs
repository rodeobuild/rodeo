//! The geometries of ../src/read.ts: a mesh's polygons, the primitives (box, sphere, cylinder, cone), an Extrusion and an
//! ElevationGrid. Points are flat x, y, z lists and a polygon's corners are indices into them, held as numbers as
//! read.ts holds them: an index that is not a whole number in range reads as NaN, as a JavaScript array does.

use std::f64::consts::PI;

use rodeo_format::js;

use crate::build::Build;
use crate::matrix::{at, rot_m, turn_y};
use crate::scene::VNode;
use crate::{EXTRUSION_LIMIT, RINGS, SEGMENTS};

pub type Rgb = [f64; 3];

/// One polygon: its corners (indices into its geometry's points), its (u, v) per corner when textured, and a colour of its own.
#[derive(Clone)]
pub struct Poly {
    pub v: Vec<f64>,
    pub uv: Option<Vec<f64>>,
    pub rgb: Option<Rgb>,
}

/// A geometry: its points (x, y, z flat, in the node's own units) and its polygons.
pub struct Geo {
    pub pts: Vec<f64>,
    pub polys: Vec<Poly>,
}

/// `a[i]` for a JavaScript index: NaN where the index is not a whole number in range (JavaScript gives undefined there).
pub fn pget(a: &[f64], i: f64) -> f64 {
    if i.fract() == 0.0 && i >= 0.0 && (i as usize) < a.len() {
        a[i as usize]
    } else {
        f64::NAN
    }
}

/// `Number.isInteger(x)`.
pub fn is_int(x: f64) -> bool {
    x.fract() == 0.0
}

/// Splits a flat index list at its negative separators into polygons, the indices as they are.
pub fn split_at(flat: &[f64]) -> Vec<Vec<f64>> {
    let mut out = Vec::new();
    let mut cur: Vec<f64> = Vec::new();
    for &v in flat {
        if v < 0.0 {
            if !cur.is_empty() {
                out.push(std::mem::take(&mut cur));
            }
        } else {
            cur.push(v);
        }
    }
    if !cur.is_empty() {
        out.push(cur);
    }
    out
}

/// The flat list cut into runs of n (a trailing run shorter than n is dropped).
pub fn chunk(flat: &[f64], n: usize) -> Vec<Vec<f64>> {
    let mut out = Vec::new();
    let mut i = 0;
    while i + n <= flat.len() {
        out.push(flat[i..i + n].to_vec());
        i += n;
    }
    out
}

/// A triangle strip's triangles, alternating so that they keep one winding.
pub fn strip_tris(s: &[f64]) -> Vec<Vec<f64>> {
    let mut out = Vec::new();
    for k in 2..s.len() {
        out.push(if k % 2 == 0 { vec![s[k - 2], s[k - 1], s[k]] } else { vec![s[k - 1], s[k - 2], s[k]] });
    }
    out
}

/// A triangle fan's triangles, from its first corner.
pub fn fan_tris(s: &[f64]) -> Vec<Vec<f64>> {
    let mut out = Vec::new();
    for k in 2..s.len() {
        out.push(vec![s[0], s[k - 1], s[k]]);
    }
    out
}

/// The average of the colours at the given indices (stride 3 or 4 channels), or None when there is none.
pub fn average_rgb(colours: &[f64], stride: usize, idx: &[f64]) -> Option<Rgb> {
    let (mut r, mut g, mut b) = (0.0, 0.0, 0.0);
    let mut n = 0usize;
    for &i in idx {
        let a = i * stride as f64;
        if i < 0.0 || a + 2.0 >= colours.len() as f64 {
            continue;
        }
        r += pget(colours, a);
        g += pget(colours, a + 1.0);
        b += pget(colours, a + 2.0);
        n += 1;
    }
    if n > 0 {
        let k = n as f64;
        Some([r / k, g / k, b / k])
    } else {
        None
    }
}

/// The (u, v) pairs of a polygon in reverse corner order.
pub fn reverse_pairs(a: &[f64]) -> Vec<f64> {
    let mut out = Vec::new();
    let mut i = a.len() as isize - 2;
    while i >= 0 {
        out.push(a[i as usize]);
        out.push(a[i as usize + 1]);
        i -= 2;
    }
    out
}

/// The mesh geometries of the indexed and triangle and quad node kinds (read.ts's meshGeometry).
pub fn mesh_geometry(b: &mut Build, node: &VNode) -> Geo {
    let coord = node.node("coord");
    let pts: Vec<f64> = coord.as_ref().map(|c| c.nums("point").to_vec()).unwrap_or_default();
    let count = pts.len() as f64 / 3.0;
    let kind = node.kind.as_str();
    let mut polys_raw: Vec<Vec<f64>>;
    let mut colour_idx: Option<Vec<Vec<f64>>> = None;
    let mut tex_idx: Option<Vec<Vec<f64>>> = None;
    match kind {
        "IndexedFaceSet" => {
            polys_raw = split_at(node.nums("coordIndex"));
            let ci = node.nums("colorIndex");
            if !ci.is_empty() {
                colour_idx = Some(split_at(ci));
            }
            let ti = node.nums("texCoordIndex");
            if !ti.is_empty() {
                tex_idx = Some(split_at(ti));
            }
        }
        "IndexedTriangleSet" => polys_raw = chunk(node.nums("index"), 3),
        "IndexedQuadSet" => polys_raw = chunk(node.nums("index"), 4),
        "IndexedTriangleStripSet" => polys_raw = split_at(node.nums("index")).iter().flat_map(|s| strip_tris(s)).collect(),
        "IndexedTriangleFanSet" => polys_raw = split_at(node.nums("index")).iter().flat_map(|s| fan_tris(s)).collect(),
        "TriangleSet" | "QuadSet" => {
            let seq: Vec<f64> = (0..pts.len() / 3).map(|i| i as f64).collect();
            polys_raw = chunk(&seq, if kind == "TriangleSet" { 3 } else { 4 });
        }
        _ => {
            // the points run in order, cut into strips or fans by the count each one takes
            let strip = kind == "TriangleStripSet";
            let counts = node.nums(if strip { "stripCount" } else { "fanCount" });
            let mut at = 0.0f64;
            polys_raw = Vec::new();
            for &c in counts {
                // a run takes c points (a whole number, else none); one that starts off the points, or runs past them, is
                // counted as bad faces (a triangle each) and not built, so a count can't make the reader run out of memory
                let n = if is_int(c) && c > 0.0 { c } else { 0.0 };
                if n >= 3.0 && !(is_int(at) && at >= 0.0 && at + n - 1.0 < count) {
                    b.skip("bad face", n - 2.0);
                } else {
                    let run: Vec<f64> = (0..n as usize).map(|i| at + i as f64).collect();
                    let tris = if strip { strip_tris(&run) } else { fan_tris(&run) };
                    polys_raw.extend(tris);
                }
                at += c;
            }
        }
    }

    // the colours: per vertex (the corner's point, or the colour index beside it) or per face
    let col_node = node.node("color");
    let colours: &[f64] = col_node.as_ref().map(|c| c.nums("color")).unwrap_or(&[]);
    let stride = if col_node.as_ref().is_some_and(|c| c.kind == "ColorRGBA") { 4 } else { 3 };
    let per_vertex = node.flag("colorPerVertex", true);
    let tex_node = node.node("texCoord");
    let uvs: &[f64] = tex_node.as_ref().map(|t| t.nums("point")).unwrap_or(&[]);
    let ccw = node.flag("ccw", true);
    let face_idx: &[f64] = if kind == "IndexedFaceSet" { node.nums("colorIndex") } else { &[] };

    let mut skipped = 0.0f64;
    let mut out: Vec<Poly> = Vec::new();
    for (p, corners) in polys_raw.iter().enumerate() {
        if corners.len() < 3 || corners.iter().any(|&v| !(v >= 0.0 && v < count)) {
            skipped += 1.0;
            continue;
        }
        let v = if ccw { corners.clone() } else { corners.iter().rev().copied().collect() };
        let mut poly = Poly { v, uv: None, rgb: None };
        if !colours.is_empty() {
            if per_vertex {
                let idx: &[f64] = match &colour_idx {
                    Some(ci) => ci.get(p).map(|x| x.as_slice()).unwrap_or(corners),
                    None => corners,
                };
                if let Some(rgb) = average_rgb(colours, stride, idx) {
                    poly.rgb = Some(rgb);
                }
            } else {
                let f = if !face_idx.is_empty() { face_idx.get(p).copied().unwrap_or(0.0) } else { p as f64 };
                if let Some(rgb) = average_rgb(colours, stride, &[f]) {
                    poly.rgb = Some(rgb);
                }
            }
        }
        if !uvs.is_empty() {
            let ti: &[f64] = match &tex_idx {
                Some(ti) => ti.get(p).map(|x| x.as_slice()).unwrap_or(corners),
                None => corners,
            };
            let mut pairs: Vec<f64> = Vec::new();
            for &i in ti {
                let a = if is_int(i) && i >= 0.0 && 2.0 * i + 1.0 < uvs.len() as f64 { 2.0 * i } else { -1.0 };
                pairs.push(if a >= 0.0 { pget(uvs, a) } else { 0.0 });
                pairs.push(if a >= 0.0 { pget(uvs, a + 1.0) } else { 0.0 });
            }
            poly.uv = Some(if ccw { pairs } else { reverse_pairs(&pairs) });
        }
        out.push(poly);
    }
    if skipped > 0.0 {
        b.skip("bad face", skipped);
    }
    Geo { pts, polys: out }
}

/// The points and triangles of a closed solid, built up by the caller.
#[derive(Default)]
struct Solid {
    pts: Vec<f64>,
    polys: Vec<Poly>,
}

impl Solid {
    fn point(&mut self, x: f64, y: f64, z: f64) -> f64 {
        self.pts.extend_from_slice(&[x, y, z]);
        (self.pts.len() / 3 - 1) as f64
    }

    /// a quad, its corners in order, as triangles (a corner repeated, as at a pole, drops out)
    fn quad(&mut self, a: f64, b: f64, c: f64, d: f64, uv: Option<&[f64]>) {
        let mut corners: Vec<(f64, Vec<f64>)> = Vec::new();
        for (k, &i) in [a, b, c, d].iter().enumerate() {
            if let Some(last) = corners.last() {
                if last.0 == i {
                    continue;
                }
            }
            corners.push((i, match uv {
                Some(u) => vec![u[2 * k], u[2 * k + 1]],
                None => Vec::new(),
            }));
        }
        while corners.len() > 1 && corners[corners.len() - 1].0 == corners[0].0 {
            corners.pop();
        }
        for k in 1..corners.len().saturating_sub(1) {
            let tri = [0usize, k, k + 1];
            let v: Vec<f64> = tri.iter().map(|&t| corners[t].0).collect();
            let uvv = uv.map(|_| tri.iter().flat_map(|&t| corners[t].1.clone()).collect::<Vec<f64>>());
            self.polys.push(Poly { v, uv: uvv, rgb: None });
        }
    }

    /// a triangle, with its (u, v) per corner when it is textured
    fn tri(&mut self, a: f64, b: f64, c: f64, uv: Option<Vec<f64>>) {
        if a != b && b != c && a != c {
            self.polys.push(Poly { v: vec![a, b, c], uv, rgb: None });
        }
    }

    /// The solid with each triangle turned outward, from its centre at the origin (every primitive is convex about it).
    fn outward(mut self) -> Geo {
        let p = &self.pts;
        let mut flips: Vec<usize> = Vec::new();
        for (idx, poly) in self.polys.iter().enumerate() {
            let (a, b, c) = (poly.v[0], poly.v[1], poly.v[2]);
            let q = |i: f64, k: f64| pget(p, 3.0 * i + k);
            let ux = q(b, 0.0) - q(a, 0.0);
            let uy = q(b, 1.0) - q(a, 1.0);
            let uz = q(b, 2.0) - q(a, 2.0);
            let vx = q(c, 0.0) - q(a, 0.0);
            let vy = q(c, 1.0) - q(a, 1.0);
            let vz = q(c, 2.0) - q(a, 2.0);
            let nx = uy * vz - uz * vy;
            let ny = uz * vx - ux * vz;
            let nz = ux * vy - uy * vx;
            let gx = q(a, 0.0) + q(b, 0.0) + q(c, 0.0);
            let gy = q(a, 1.0) + q(b, 1.0) + q(c, 1.0);
            let gz = q(a, 2.0) + q(b, 2.0) + q(c, 2.0);
            if nx * gx + ny * gy + nz * gz < 0.0 {
                flips.push(idx);
            }
        }
        for idx in flips {
            let poly = &mut self.polys[idx];
            poly.v.reverse();
            if let Some(uv) = poly.uv.as_ref() {
                poly.uv = Some(reverse_pairs(uv));
            }
        }
        Geo { pts: self.pts, polys: self.polys }
    }
}

/// A box of sizes sx, sy, sz, centred at the origin, as twelve triangles; each face carries its own (u, v).
pub fn box_geo(sx: f64, sy: f64, sz: f64) -> Geo {
    let mut s = Solid::default();
    let hx = sx / 2.0;
    let hy = sy / 2.0;
    let hz = sz / 2.0;
    let corners = [
        [-hx, -hy, -hz],
        [hx, -hy, -hz],
        [hx, hy, -hz],
        [-hx, hy, -hz],
        [-hx, -hy, hz],
        [hx, -hy, hz],
        [hx, hy, hz],
        [-hx, hy, hz],
    ];
    let p: Vec<f64> = corners.iter().map(|c| s.point(c[0], c[1], c[2])).collect();
    let uv = [0.0, 0.0, 1.0, 0.0, 1.0, 1.0, 0.0, 1.0];
    s.quad(p[4], p[5], p[6], p[7], Some(&uv));
    s.quad(p[1], p[0], p[3], p[2], Some(&uv));
    s.quad(p[0], p[4], p[7], p[3], Some(&uv));
    s.quad(p[5], p[1], p[2], p[6], Some(&uv));
    s.quad(p[7], p[6], p[2], p[3], Some(&uv));
    s.quad(p[0], p[1], p[5], p[4], Some(&uv));
    s.outward()
}

/// A sphere of radius r, centred at the origin, tessellated in rings of SEGMENTS.
pub fn sphere_geo(r: f64) -> Geo {
    let mut s = Solid::default();
    let top = s.point(0.0, r, 0.0);
    let bottom = s.point(0.0, -r, 0.0);
    // the rings' points follow the two poles
    for i in 1..RINGS {
        let phi = (PI * i as f64) / RINGS as f64;
        for j in 0..SEGMENTS {
            let th = (2.0 * PI * j as f64) / SEGMENTS as f64;
            s.point(r * js::sin(phi) * js::cos(th), r * js::cos(phi), r * js::sin(phi) * js::sin(th));
        }
    }
    let idx = |i: usize, j: usize| -> f64 {
        if i == 0 {
            top
        } else if i == RINGS {
            bottom
        } else {
            (2 + (i - 1) * SEGMENTS + (j % SEGMENTS)) as f64
        }
    };
    // (u, v): u round from the +x seam, v from 1 at the top to 0 at the bottom
    let u_of = |j: usize| j as f64 / SEGMENTS as f64;
    let v_of = |i: usize| 1.0 - i as f64 / RINGS as f64;
    for i in 0..RINGS {
        for j in 0..SEGMENTS {
            let uv = [u_of(j), v_of(i), u_of(j + 1), v_of(i), u_of(j + 1), v_of(i + 1), u_of(j), v_of(i + 1)];
            s.quad(idx(i, j), idx(i, j + 1), idx(i + 1, j + 1), idx(i + 1, j), Some(&uv));
        }
    }
    s.outward()
}

/// A cylinder of radius r and height h on the y axis, with its side, top and bottom as asked.
pub fn cylinder_geo(r: f64, h: f64, side: bool, top: bool, bottom: bool) -> Geo {
    let mut s = Solid::default();
    let mut low: Vec<f64> = Vec::new();
    let mut high: Vec<f64> = Vec::new();
    for j in 0..SEGMENTS {
        let a = (2.0 * PI * j as f64) / SEGMENTS as f64;
        low.push(s.point(r * js::cos(a), -h / 2.0, r * js::sin(a)));
    }
    for j in 0..SEGMENTS {
        let a = (2.0 * PI * j as f64) / SEGMENTS as f64;
        high.push(s.point(r * js::cos(a), h / 2.0, r * js::sin(a)));
    }
    let top_centre = s.point(0.0, h / 2.0, 0.0);
    let bottom_centre = s.point(0.0, -h / 2.0, 0.0);
    for j in 0..SEGMENTS {
        let k = (j + 1) % SEGMENTS;
        let jf = j as f64 / SEGMENTS as f64;
        let kf = (j + 1) as f64 / SEGMENTS as f64;
        // the side's (u, v): u round the segments (unwrapped, so the last one ends at 1), v from the bottom to the top
        if side {
            let uv = [jf, 0.0, kf, 0.0, kf, 1.0, jf, 1.0];
            s.quad(low[j], low[k], high[k], high[j], Some(&uv));
        }
        if top {
            s.tri(top_centre, high[j], high[k], None);
        }
        if bottom {
            s.tri(bottom_centre, low[k], low[j], None);
        }
    }
    s.outward()
}

/// A cone of bottom radius r and height h on the y axis, apex up, with its side and bottom as asked.
pub fn cone_geo(r: f64, h: f64, side: bool, bottom: bool) -> Geo {
    let mut s = Solid::default();
    let apex = s.point(0.0, h / 2.0, 0.0);
    let mut base: Vec<f64> = Vec::new();
    for j in 0..SEGMENTS {
        let a = (2.0 * PI * j as f64) / SEGMENTS as f64;
        base.push(s.point(r * js::cos(a), -h / 2.0, r * js::sin(a)));
    }
    let centre = s.point(0.0, -h / 2.0, 0.0);
    for j in 0..SEGMENTS {
        let k = (j + 1) % SEGMENTS;
        // the side's (u, v): the apex at the middle of its segment's u, the base's ring at v 0
        if side {
            let uv = vec![(j as f64 + 0.5) / SEGMENTS as f64, 1.0, j as f64 / SEGMENTS as f64, 0.0, (j + 1) as f64 / SEGMENTS as f64, 0.0];
            s.tri(apex, base[j], base[k], Some(uv));
        }
        if bottom {
            s.tri(centre, base[k], base[j], None);
        }
    }
    s.outward()
}

/// A vector scaled to unit length (zero stays zero).
fn unit_vec(v: &[f64]) -> Vec<f64> {
    let l = js::hypot3(v[0], v[1], v[2]);
    if l > 1e-12 {
        vec![v[0] / l, v[1] / l, v[2] / l]
    } else {
        vec![0.0, 0.0, 0.0]
    }
}

fn same2(a: &[f64], b: &[f64]) -> bool {
    (a[0] - b[0]).abs() < 1e-9 && (a[1] - b[1]).abs() < 1e-9
}

fn same3(a: &[f64], b: &[f64]) -> bool {
    same2(a, b) && (a[2] - b[2]).abs() < 1e-9
}

/// JavaScript truthiness of a number: not zero and not NaN.
fn truthy(x: f64) -> bool {
    x != 0.0 && !x.is_nan()
}

/// An Extrusion: the cross-section swept along the spine, each section scaled and oriented as the file gives, with caps
/// at open ends. The winding is worked out from the sides (the file's `ccw` is not used), and each cap faces away from
/// the spine. Convexity and creaseAngle are not used.
pub fn extrusion_geo(b: &mut Build, node: &VNode) -> Option<Geo> {
    let mut cross: Vec<Vec<f64>> = chunk(node.nums("crossSection"), 2);
    // the default section is a closed square, its first point repeated at the end
    if cross.len() < 3 {
        cross = vec![vec![1.0, 1.0], vec![1.0, -1.0], vec![-1.0, -1.0], vec![-1.0, 1.0], vec![1.0, 1.0]];
    }
    let closed_cross = cross.len() > 3 && same2(&cross[0], &cross[cross.len() - 1]);
    if closed_cross {
        cross.pop();
    }
    let mut spine: Vec<Vec<f64>> = chunk(node.nums("spine"), 3);
    if spine.len() < 2 {
        spine = vec![vec![0.0, 0.0, 0.0], vec![0.0, 1.0, 0.0]];
    }
    let closed_spine = spine.len() > 2 && same3(&spine[0], &spine[spine.len() - 1]);
    if closed_spine {
        spine.pop();
    }
    let scales = chunk(node.nums("scale"), 2);
    let orients = chunk(node.nums("orientation"), 4);
    let begin_cap = node.flag("beginCap", true) && !closed_spine;
    let end_cap = node.flag("endCap", true) && !closed_spine;
    let n = spine.len();
    let nc = cross.len();
    if n * nc > EXTRUSION_LIMIT {
        b.warn(format!("an Extrusion of {n} spine points by {nc} section points is left out (more than {EXTRUSION_LIMIT} grid points)"));
        b.skip("Extrusion", 1.0);
        return None;
    }

    // each spine point's direction: the average of the segments meeting it (an end takes its one segment)
    let dirs: Vec<Vec<f64>> = (0..n)
        .map(|k| {
            let p = &spine[k];
            let prev = if closed_spine {
                Some(&spine[(k + n - 1) % n])
            } else if k > 0 {
                Some(&spine[k - 1])
            } else {
                None
            };
            let next = if closed_spine {
                Some(&spine[(k + 1) % n])
            } else if k < n - 1 {
                Some(&spine[k + 1])
            } else {
                None
            };
            let din = prev.map(|q| unit_vec(&[p[0] - q[0], p[1] - q[1], p[2] - q[2]]));
            let dout = next.map(|q| unit_vec(&[q[0] - p[0], q[1] - p[1], q[2] - p[2]]));
            match (&din, &dout) {
                (Some(di), Some(dou)) => {
                    let sum = unit_vec(&[di[0] + dou[0], di[1] + dou[1], di[2] + dou[2]]);
                    if truthy(sum[0]) || truthy(sum[1]) || truthy(sum[2]) {
                        sum
                    } else {
                        dou.clone()
                    }
                }
                _ => dout.or(din).unwrap_or_else(|| vec![0.0, 1.0, 0.0]),
            }
        })
        .collect();

    // the grid: each section point scaled and oriented in its own plane, then turned onto the spine
    let mut pts: Vec<f64> = Vec::new();
    for k in 0..n {
        let d = &dirs[k];
        let turn = turn_y(&[d[0], d[1], d[2]]);
        let sc: Vec<f64> = if scales.is_empty() { vec![1.0, 1.0] } else { scales[k.min(scales.len() - 1)].clone() };
        let o: Vec<f64> = if orients.is_empty() { vec![0.0, 0.0, 1.0, 0.0] } else { orients[k.min(orients.len() - 1)].clone() };
        let orient = rot_m(o[0], o[1], o[2], o[3]);
        for i in 0..nc {
            let cx = cross[i][0];
            let cy = cross[i][1];
            let local = at(&orient, cx * sc[0], 0.0, cy * sc[1]);
            let p = at(&turn, local[0], local[1], local[2]);
            pts.push(p[0] + spine[k][0]);
            pts.push(p[1] + spine[k][1]);
            pts.push(p[2] + spine[k][2]);
        }
    }
    let grid = |k: usize, i: usize| (k * nc + i) as f64;

    let side_count = if closed_spine { n } else { n - 1 };
    let cols = if closed_cross { nc } else { nc - 1 };
    let mut sides: Vec<[f64; 3]> = Vec::new();
    // the sides' normals against the radius from the spine: their sum says which way the surface faces
    let mut outward = 0.0f64;
    for k in 0..side_count {
        let k2 = (k + 1) % n;
        for i in 0..cols {
            let i2 = (i + 1) % nc;
            let a = grid(k, i);
            let bb = grid(k, i2);
            let c = grid(k2, i2);
            let d = grid(k2, i);
            for tri in [[a, bb, c], [a, c, d]] {
                let q: Vec<[f64; 3]> = tri.iter().map(|&v| [pget(&pts, 3.0 * v), pget(&pts, 3.0 * v + 1.0), pget(&pts, 3.0 * v + 2.0)]).collect();
                let u = [q[1][0] - q[0][0], q[1][1] - q[0][1], q[1][2] - q[0][2]];
                let w = [q[2][0] - q[0][0], q[2][1] - q[0][1], q[2][2] - q[0][2]];
                let nrm = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
                let rx = (q[0][0] + q[1][0] + q[2][0]) / 3.0 - spine[k][0];
                let ry = (q[0][1] + q[1][1] + q[2][1]) / 3.0 - spine[k][1];
                let rz = (q[0][2] + q[1][2] + q[2][2]) / 3.0 - spine[k][2];
                outward += nrm[0] * rx + nrm[1] * ry + nrm[2] * rz;
                sides.push(tri);
            }
        }
    }
    let mut polys: Vec<Poly> = sides
        .iter()
        .map(|v| Poly {
            v: if outward < 0.0 { vec![v[0], v[2], v[1]] } else { v.to_vec() },
            uv: None,
            rgb: None,
        })
        .collect();

    // a cap: a fan over one end's section, turned to face along `dir`, away from the spine
    let cap = |k: usize, dir: [f64; 3], polys: &mut Vec<Poly>| {
        let fan: Vec<f64> = (0..nc).map(|i| grid(k, i)).collect();
        let count = nc.saturating_sub(2);
        if count == 0 {
            return;
        }
        let tris: Vec<[f64; 3]> = (0..count).map(|j| [fan[0], fan[j + 1], fan[j + 2]]).collect();
        let pt = |v: f64, c: f64| pget(&pts, 3.0 * v + c);
        let a = [pt(tris[0][0], 0.0), pt(tris[0][0], 1.0), pt(tris[0][0], 2.0)];
        let bq = [pt(tris[0][1], 0.0), pt(tris[0][1], 1.0), pt(tris[0][1], 2.0)];
        let cq = [pt(tris[0][2], 0.0), pt(tris[0][2], 1.0), pt(tris[0][2], 2.0)];
        let nrm = [
            (bq[1] - a[1]) * (cq[2] - a[2]) - (bq[2] - a[2]) * (cq[1] - a[1]),
            (bq[2] - a[2]) * (cq[0] - a[0]) - (bq[0] - a[0]) * (cq[2] - a[2]),
            (bq[0] - a[0]) * (cq[1] - a[1]) - (bq[1] - a[1]) * (cq[0] - a[0]),
        ];
        let faces = nrm[0] * dir[0] + nrm[1] * dir[1] + nrm[2] * dir[2] > 0.0;
        for t in &tris {
            polys.push(Poly { v: if faces { t.to_vec() } else { vec![t[0], t[2], t[1]] }, uv: None, rgb: None });
        }
    };
    if begin_cap {
        let d = &dirs[0];
        cap(0, [-d[0], -d[1], -d[2]], &mut polys);
    }
    if end_cap {
        let d = &dirs[n - 1];
        cap(n - 1, [d[0], d[1], d[2]], &mut polys);
    }
    Some(Geo { pts, polys })
}

/// An ElevationGrid: a height field of cells, each cell two triangles facing up (+y), coloured per vertex or per cell.
pub fn elevation_geo(b: &mut Build, node: &VNode) -> Option<Geo> {
    let xd = node.num1("xDimension", 0.0).floor();
    let zd = node.num1("zDimension", 0.0).floor();
    let xs = node.num1("xSpacing", 1.0);
    let zs = node.num1("zSpacing", 1.0);
    let height = node.nums("height");
    if xd.is_nan() || zd.is_nan() {
        // NaN dimensions take no loop round (JavaScript's comparisons with NaN are false): the grid is empty
        return Some(Geo { pts: Vec::new(), polys: Vec::new() });
    }
    if xd < 2.0 || zd < 2.0 || (height.len() as f64) < xd * zd {
        b.warn("an ElevationGrid with fewer than 2 by 2 heights is left out".to_string());
        return None;
    }
    let (xn, zn) = (xd as usize, zd as usize);
    let mut pts: Vec<f64> = Vec::new();
    for j in 0..zn {
        for i in 0..xn {
            pts.push(i as f64 * xs);
            pts.push(height[j * xn + i]);
            pts.push(j as f64 * zs);
        }
    }
    let col_node = node.node("color");
    let colours: &[f64] = col_node.as_ref().map(|c| c.nums("color")).unwrap_or(&[]);
    let stride = if col_node.as_ref().is_some_and(|c| c.kind == "ColorRGBA") { 4 } else { 3 };
    let per_vertex = node.flag("colorPerVertex", true);
    let ccw = node.flag("ccw", true);
    let mut polys: Vec<Poly> = Vec::new();
    for j in 0..zn - 1 {
        for i in 0..xn - 1 {
            let a = j * xn + i;
            let d = a + xn;
            let cell = j * (xn - 1) + i;
            for tri in [[a, d, d + 1], [a, d + 1, a + 1]] {
                let tf: Vec<f64> = tri.iter().map(|&t| t as f64).collect();
                let v = if ccw { tf.clone() } else { vec![tf[0], tf[2], tf[1]] };
                let mut poly = Poly { v, uv: None, rgb: None };
                if !colours.is_empty() {
                    let rgb = if per_vertex { average_rgb(colours, stride, &tf) } else { average_rgb(colours, stride, &[cell as f64]) };
                    if let Some(c) = rgb {
                        poly.rgb = Some(c);
                    }
                }
                polys.push(poly);
            }
        }
    }
    Some(Geo { pts, polys })
}
