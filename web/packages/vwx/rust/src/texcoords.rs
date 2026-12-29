//! texcoords.ts in Rust, step for step: texture coordinates for a mesh's triangles under Vectorworks' mapping methods,
//! the arc lengths along an extrude's outline, and the cap test. Probe operations 110 to 112 (geom.rs).
//!
//! Where the TypeScript keeps a Map or Set of strings (the grid keys of the outline's nodes, the flat faces), this keeps
//! the same numbers as keys, in the order each was first set, so the same entries and the same first-found order come
//! out. A Math call goes through rodeo_format::js (the engine's own where it is not exact).

use crate::types::{field, num, truthy};
use rodeo_format::{js, Value};
use std::collections::HashMap;

/// LEVEL_NZ: |n.z| above this is a level face (facing up or down): a cap, for perimeter
const LEVEL_NZ: f64 = 0.999;
const TAU: f64 = 2.0 * std::f64::consts::PI;
/// node keys in perimeterDistances use this as the stride of a pair of node ids
const NODE_STRIDE: f64 = 67108864.0;

/// A MapSpec (texcoords.ts). `axes` and `origin` are kept as they came (their lengths and first values matter).
#[derive(Clone, Debug)]
pub struct MapSpec {
    pub map_type: String,
    pub offset_u: f64,
    pub offset_v: f64,
    pub scale: f64,
    pub rotation: f64,
    pub radius: f64,
    pub flip: bool,
    pub longest_edge: bool,
    pub axes: Vec<f64>,
    pub origin: Vec<f64>,
    pub image_size: f64,
    pub aspect: f64,
    pub box_min: Option<Vec<f64>>,
    pub box_max: Option<Vec<f64>>,
    pub outline: bool,
}

impl MapSpec {
    pub fn from_value(v: &Value) -> MapSpec {
        MapSpec {
            map_type: field(v, "mapType").as_str().unwrap_or("").to_string(),
            offset_u: num(field(v, "offsetU")),
            offset_v: num(field(v, "offsetV")),
            scale: num(field(v, "scale")),
            rotation: num(field(v, "rotation")),
            radius: num(field(v, "radius")),
            flip: truthy(field(v, "flip")),
            longest_edge: truthy(field(v, "longestEdge")),
            axes: field(v, "axes").nums().expect("axes is not a list of numbers"),
            origin: field(v, "origin").nums().expect("origin is not a list of numbers"),
            image_size: num(field(v, "imageSize")),
            aspect: num(field(v, "aspect")),
            box_min: list_or_none(field(v, "boxMin")),
            box_max: list_or_none(field(v, "boxMax")),
            outline: truthy(field(v, "outline")),
        }
    }
}

fn list_or_none(v: &Value) -> Option<Vec<f64>> {
    match v {
        Value::Undefined | Value::Null => None,
        x => Some(x.nums().expect("a corner is not a list of numbers")),
    }
}

#[derive(Clone, Copy)]
struct Placement {
    off_u: f64,
    off_v: f64,
    cos: f64,
    sin: f64,
    size: f64,
    height: f64,
    flip: bool,
}

#[derive(Clone)]
struct Frame {
    rows: [f64; 9],
    origin: [f64; 3],
}

/// `x || y` for numbers: y when x is 0, -0 or NaN.
fn or_else(a: f64, b: impl FnOnce() -> f64) -> f64 {
    if a != 0.0 && !a.is_nan() {
        a
    } else {
        b()
    }
}

/// Number.isFinite(v) ? v : m (with `undefined` given as None).
fn pick(given: Option<&[f64]>, i: usize, m: f64) -> f64 {
    match given.and_then(|g| g.get(i)) {
        Some(v) if v.is_finite() => *v,
        _ => m,
    }
}

/// (u, v) for each corner of `tris` (9 numbers per triangle): 6 numbers per triangle, in fractions of the image, v up.
/// Zeros when imageSize · scale or aspect is not above zero.
pub fn map_uvs(tris: &[f64], spec: &MapSpec) -> Vec<f64> {
    let n = tris.len() / 9;
    let mut out = vec![0.0; n * 6];
    let size = spec.image_size * spec.scale;
    if !(size > 0.0) || !(spec.aspect > 0.0) {
        return out;
    }
    let pl = Placement {
        off_u: spec.offset_u,
        off_v: spec.offset_v,
        cos: js::cos(spec.rotation),
        sin: js::sin(spec.rotation),
        size,
        height: size * spec.aspect,
        flip: spec.flip,
    };
    let src = finite_corners(tris, n * 9);
    let lo = lower_corner(&src, n, spec.box_min.as_deref());
    let hi = upper_corner(&src, n, spec.box_max.as_deref());
    match spec.map_type.as_str() {
        "plane" => plane_into(&src, n, &frame_of(spec), &pl, &mut out),
        "autoPlane" => auto_plane_into(&src, n, spec.longest_edge, lo, &pl, &mut out, None),
        "surfaceUV" => {
            if spec.outline {
                perimeter_into(&src, n, false, lo, lo[2], &pl, &mut out, Some(hi), true);
            } else {
                auto_plane_into(&src, n, false, lo, &pl, &mut out, Some(hi));
            }
        }
        "cylinder" => radial_into(&src, n, &frame_of(spec), spec.radius, false, &pl, &mut out),
        "sphere" => radial_into(&src, n, &frame_of(spec), spec.radius, true, &pl, &mut out),
        "perimeter" => perimeter_into(&src, n, spec.longest_edge, lo, hi[2], &pl, &mut out, None, false),
        _ => {}
    }
    for v in out.iter_mut() {
        if !v.is_finite() {
            *v = 0.0;
        }
    }
    out
}

/// The arc length along an extrude's outline for each corner of its side triangles (see texcoords.ts).
pub fn perimeter_distances(tris: &[f64], smooth_only: bool) -> Vec<f64> {
    let n = tris.len() / 9;
    let mut out = vec![f64::NAN; n * 3];
    if n == 0 {
        return out;
    }
    let src = finite_corners(tris, n * 9);
    let (mut x0, mut y0, mut z0) = (f64::INFINITY, f64::INFINITY, f64::INFINITY);
    let (mut x1, mut y1, mut z1) = (f64::NEG_INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    let mut i = 0;
    while i < n * 9 {
        x0 = js::min(x0, src[i]);
        y0 = js::min(y0, src[i + 1]);
        z0 = js::min(z0, src[i + 2]);
        x1 = js::max(x1, src[i]);
        y1 = js::max(y1, src[i + 1]);
        z1 = js::max(z1, src[i + 2]);
        i += 3;
    }
    // corners closer than this in xy are one point; the box's diagonal sets the scale
    let tol = 1e-6 * js::hypot3(x1 - x0, y1 - y0, z1 - z0);
    if !(tol > 0.0) {
        return out;
    }

    // xy points rounded to the tolerance grid, as nodes; segments as edges between nodes
    let mut node_ids: HashMap<(u64, u64), usize> = HashMap::new();
    let mut vx: Vec<f64> = Vec::new();
    let mut vy: Vec<f64> = Vec::new();
    let mut node_of = |x: f64, y: f64, vx: &mut Vec<f64>, vy: &mut Vec<f64>| -> usize {
        let key = (js::map_key(js::round(x / tol)), js::map_key(js::round(y / tol)));
        if let Some(&id) = node_ids.get(&key) {
            return id;
        }
        let id = vx.len();
        node_ids.insert(key, id);
        vx.push(x);
        vy.push(y);
        id
    };
    let mut edge_ids: HashMap<u64, usize> = HashMap::new();
    let mut ea: Vec<usize> = Vec::new();
    let mut eb: Vec<usize> = Vec::new();
    let mut tri_edge = vec![-1i32; n];

    for t in 0..n {
        let i = 9 * t;
        let (ax, ay, az) = (src[i], src[i + 1], src[i + 2]);
        let (bx, by, bz) = (src[i + 3], src[i + 4], src[i + 5]);
        let (cx, cy, cz) = (src[i + 6], src[i + 7], src[i + 8]);
        let (e1x, e1y, e1z) = (bx - ax, by - ay, bz - az);
        let (e2x, e2y, e2z) = (cx - ax, cy - ay, cz - az);
        let nx = e1y * e2z - e1z * e2y;
        let ny = e1z * e2x - e1x * e2z;
        let nz = e1x * e2y - e1y * e2x;
        let len = js::hypot3(nx, ny, nz);
        let big = js::max_of(&[
            e1x * e1x + e1y * e1y + e1z * e1z,
            e2x * e2x + e2y * e2y + e2z * e2z,
            js::pow(e2x - e1x, 2.0) + js::pow(e2y - e1y, 2.0) + js::pow(e2z - e1z, 2.0),
        ]);
        // caps, level faces and degenerate triangles are not sides
        if !(len > 1e-12 * big) || nz.abs() > LEVEL_NZ * len {
            continue;
        }
        // the two corners furthest apart in xy make the segment; the third corner must lie on it
        let d_ab = js::pow(bx - ax, 2.0) + js::pow(by - ay, 2.0);
        let d_bc = js::pow(cx - bx, 2.0) + js::pow(cy - by, 2.0);
        let d_ca = js::pow(ax - cx, 2.0) + js::pow(ay - cy, 2.0);
        let (px, py, qx, qy, rx, ry);
        if d_ab >= d_bc && d_ab >= d_ca {
            px = ax;
            py = ay;
            qx = bx;
            qy = by;
            rx = cx;
            ry = cy;
        } else if d_bc >= d_ca {
            px = bx;
            py = by;
            qx = cx;
            qy = cy;
            rx = ax;
            ry = ay;
        } else {
            px = cx;
            py = cy;
            qx = ax;
            qy = ay;
            rx = bx;
            ry = by;
        }
        let seg_len = js::hypot2(qx - px, qy - py);
        if !(seg_len > tol) {
            continue;
        }
        let off = ((qx - px) * (ry - py) - (qy - py) * (rx - px)).abs() / seg_len;
        // a corner off the line means a sloping face: the caller maps it as autoPlane
        if off > tol {
            continue;
        }

        let ia = node_of(px, py, &mut vx, &mut vy);
        let ib = node_of(qx, qy, &mut vx, &mut vy);
        if ia == ib {
            continue;
        }
        let lo = ia.min(ib);
        let hi = ia.max(ib);
        let key = js::map_key(lo as f64 * NODE_STRIDE + hi as f64);
        let e = match edge_ids.get(&key) {
            Some(&e) => e,
            None => {
                let e = ea.len();
                edge_ids.insert(key, e);
                ea.push(lo);
                eb.push(hi);
                e
            }
        };
        tri_edge[t] = e as i32;
    }

    let edge_count = ea.len();
    if edge_count == 0 {
        return out;
    }
    let node_count = vx.len();
    let mut deg = vec![0i32; node_count];
    for e in 0..edge_count {
        deg[ea[e]] += 1;
        deg[eb[e]] += 1;
    }
    let mut first = vec![0i32; node_count + 1];
    for v in 0..node_count {
        first[v + 1] = first[v] + deg[v];
    }
    let mut fill_at: Vec<usize> = first[..node_count].iter().map(|x| *x as usize).collect();
    let mut adj = vec![0usize; 2 * edge_count];
    for e in 0..edge_count {
        adj[fill_at[ea[e]]] = e;
        fill_at[ea[e]] += 1;
        adj[fill_at[eb[e]]] = e;
        fill_at[eb[e]] += 1;
    }

    // walk from open ends first, then from every other point, each in order of x then y
    let mut order: Vec<usize> = (0..node_count).collect();
    js::sort_by(&mut order, |p, q| {
        let dp = if deg[*p] == 1 { 0.0 } else { 1.0 };
        let dq = if deg[*q] == 1 { 0.0 } else { 1.0 };
        or_else(dp - dq, || or_else(vx[*p] - vx[*q], || vy[*p] - vy[*q]))
    });

    let mut used = vec![false; edge_count];
    let mut smooth = vec![0u8; edge_count];
    let mut d0 = vec![0.0f64; edge_count];
    let mut fx = vec![0.0f64; edge_count];
    let mut fy = vec![0.0f64; edge_count];
    let mut dir_x = vec![0.0f64; edge_count];
    let mut dir_y = vec![0.0f64; edge_count];
    let mut step_e: Vec<usize> = Vec::new();
    let mut step_from: Vec<usize> = Vec::new();
    let mut step_to: Vec<usize> = Vec::new();
    for &s in &order {
        let free = (first[s] as usize..first[s + 1] as usize).any(|k| !used[adj[k]]);
        if !free {
            continue;
        }
        step_e.clear();
        step_from.clear();
        step_to.clear();
        let mut cur = s;
        loop {
            let mut next: Option<usize> = None;
            for k in first[cur] as usize..first[cur + 1] as usize {
                if !used[adj[k]] {
                    next = Some(adj[k]);
                    break;
                }
            }
            let Some(next) = next else { break };
            used[next] = true;
            let to = if ea[next] == cur { eb[next] } else { ea[next] };
            step_e.push(next);
            step_from.push(cur);
            step_to.push(to);
            cur = to;
        }
        // a closed loop walks clockwise seen from +z (a smooth run counter-clockwise): reverse it when its signed area in xy says otherwise
        let closed = !step_e.is_empty() && step_to[step_to.len() - 1] == s;
        let mut area = 0.0;
        if closed {
            let l = step_e.len();
            for i in 0..l {
                let f = step_from[i];
                let g = step_from[(i + 1) % l];
                area += vx[f] * vy[g] - vx[g] * vy[f];
            }
        }
        if closed && (if smooth_only { area < 0.0 } else { area > 0.0 }) {
            step_e.reverse();
            step_from.reverse();
            step_to.reverse();
            for i in 0..step_e.len() {
                let f = step_from[i];
                step_from[i] = step_to[i];
                step_to[i] = f;
            }
        }
        if smooth_only {
            smooth_runs(&vx, &vy, &step_e, &step_from, &step_to, closed, &mut d0, &mut fx, &mut fy, &mut dir_x, &mut dir_y, &mut smooth);
            continue;
        }
        let mut d = 0.0;
        for i in 0..step_e.len() {
            let e = step_e[i];
            let f = step_from[i];
            let g = step_to[i];
            let ex = vx[g] - vx[f];
            let ey = vy[g] - vy[f];
            let sl = js::hypot2(ex, ey);
            d0[e] = d;
            fx[e] = vx[f];
            fy[e] = vy[f];
            dir_x[e] = ex / sl;
            dir_y[e] = ey / sl;
            d += sl;
        }
    }

    for t in 0..n {
        let e = tri_edge[t];
        if e < 0 || (smooth_only && smooth[e as usize] == 0) {
            continue;
        }
        let e = e as usize;
        for k in 0..3 {
            let x = src[9 * t + 3 * k];
            let y = src[9 * t + 3 * k + 1];
            out[3 * t + k] = d0[e] + (x - fx[e]) * dir_x[e] + (y - fy[e]) * dir_y[e];
        }
    }
    out
}

/// Copies the first `count` values with any non-finite one replaced by 0, so the maths stays finite.
fn finite_corners(tris: &[f64], count: usize) -> Vec<f64> {
    tris[..count].iter().map(|v| if v.is_finite() { *v } else { 0.0 }).collect()
}

/// Places a surface pair (su, sv) on the image, as planeUvs does, and writes (u, v) at index j.
fn put(out: &mut [f64], j: usize, su: f64, sv: f64, pl: &Placement) {
    let a = su - pl.off_u;
    let b = sv - pl.off_v;
    let mut u = (a * pl.cos + b * pl.sin) / pl.size;
    if pl.flip {
        u = -u;
    }
    out[j] = u;
    out[j + 1] = (b * pl.cos - a * pl.sin) / pl.height;
}

/// The texture-space rows and origin: missing values take the identity and zero.
fn frame_of(spec: &MapSpec) -> Frame {
    let mut rows = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0];
    for i in 0..9 {
        if i < spec.axes.len() {
            rows[i] = spec.axes[i];
        }
    }
    let mut origin = [0.0; 3];
    for i in 0..3 {
        if i < spec.origin.len() {
            origin[i] = spec.origin[i];
        }
    }
    Frame { rows, origin }
}

/// texture-space point of (x, y, z): x·r0 + y·r1 + z·r2 + origin.
fn tex_point(f: &Frame, x: f64, y: f64, z: f64) -> [f64; 3] {
    let r = &f.rows;
    let o = &f.origin;
    [
        r[0] * x + r[3] * y + r[6] * z + o[0],
        r[1] * x + r[4] * y + r[7] * z + o[1],
        r[2] * x + r[5] * y + r[8] * z + o[2],
    ]
}

/// Plane: every corner seen along the texture space's y: x across the image, z up it.
fn plane_into(src: &[f64], n: usize, f: &Frame, pl: &Placement, out: &mut [f64]) {
    for t in 0..n {
        for k in 0..3 {
            let i = 9 * t + 3 * k;
            let tp = tex_point(f, src[i], src[i + 1], src[i + 2]);
            put(out, 6 * t + 2 * k, tp[0], tp[2], pl);
        }
    }
}

/// Cylinder (sphere when `sphere`): the angle about the texture-space z axis, times the radius, across; z (sphere: the
/// latitude, times the radius) up. A corner on the axis takes the largest angle of the triangle's corners off the axis.
fn radial_into(src: &[f64], n: usize, f: &Frame, radius: f64, sphere: bool, pl: &Placement, out: &mut [f64]) {
    let mut r = radius;
    if !(r > 0.0) {
        let mut far = 0.0;
        let mut i = 0;
        while i < n * 9 {
            let tp = tex_point(f, src[i], src[i + 1], src[i + 2]);
            let d = if sphere { js::hypot3(tp[0], tp[1], tp[2]) } else { js::hypot2(tp[0], tp[1]) };
            if d > far {
                far = d;
            }
            i += 3;
        }
        r = far;
    }
    let axis_eps = 1e-9 * js::max(r, 1.0);
    let mut ang = [0.0f64; 3];
    let mut rho = [0.0f64; 3];
    let mut lat = [0.0f64; 3];
    for t in 0..n {
        for k in 0..3 {
            let i = 9 * t + 3 * k;
            let tp = tex_point(f, src[i], src[i + 1], src[i + 2]);
            ang[k] = js::atan2(tp[1], tp[0]);
            rho[k] = js::hypot2(tp[0], tp[1]);
            lat[k] = if sphere { js::atan2(tp[2], rho[k]) } else { tp[2] };
        }
        let mut reference = f64::NEG_INFINITY;
        let mut found = false;
        for k in 0..3 {
            if rho[k] > axis_eps && ang[k] > reference {
                reference = ang[k];
                found = true;
            }
        }
        for k in 0..3 {
            if rho[k] <= axis_eps {
                ang[k] = if found { reference } else { 0.0 };
            }
        }
        // a corner more than a half turn behind the largest angle moves on by a full turn
        let m = js::max_of(&ang);
        for k in 0..3 {
            if m - ang[k] > std::f64::consts::PI {
                ang[k] += TAU;
            }
        }
        for k in 0..3 {
            put(out, 6 * t + 2 * k, ang[k] * r, if sphere { lat[k] * r } else { lat[k] }, pl);
        }
    }
}

/// Each triangle on its own plane: u runs horizontally across the face, or along its flat face's longest boundary
/// edge (faceEdgeVectors); v runs up the face. Measured from `lo`. A level face takes x and y, or, with `hi`, runs
/// leftwards across it seen from outside.
fn auto_plane_into(src: &[f64], n: usize, longest: bool, lo: [f64; 3], pl: &Placement, out: &mut [f64], hi: Option<[f64; 3]>) {
    let (lx, ly, lz) = (lo[0], lo[1], lo[2]);
    let face = if longest { Some(face_edge_vectors(src, n)) } else { None };
    for t in 0..n {
        let i = 9 * t;
        let (e1x, e1y, e1z) = (src[i + 3] - src[i], src[i + 4] - src[i + 1], src[i + 5] - src[i + 2]);
        let (e2x, e2y, e2z) = (src[i + 6] - src[i], src[i + 7] - src[i + 1], src[i + 8] - src[i + 2]);
        let (e3x, e3y, e3z) = (e2x - e1x, e2y - e1y, e2z - e1z);
        let mut nx = e1y * e2z - e1z * e2y;
        let mut ny = e1z * e2x - e1x * e2z;
        let mut nz = e1x * e2y - e1y * e2x;
        let len = js::hypot3(nx, ny, nz);
        let l1 = e1x * e1x + e1y * e1y + e1z * e1z;
        let l2 = e2x * e2x + e2y * e2y + e2z * e2z;
        let l3 = e3x * e3x + e3y * e3y + e3z * e3z;
        if !(len > 1e-12 * js::max_of(&[l1, l2, l3])) || nz.abs() > LEVEL_NZ * len {
            // Vectorworks' surface UV runs across the top from the far side of the object's box, across the bottom from the near one
            let top = hi.filter(|h| !(src[i + 2] - lz < h[2] - src[i + 2]));
            for k in 0..3 {
                let su = match top {
                    Some(h) => h[0] - src[i + 3 * k],
                    None => src[i + 3 * k] - lx,
                };
                put(out, 6 * t + 2 * k, su, src[i + 3 * k + 1] - ly, pl);
            }
            continue;
        }
        nx /= len;
        ny /= len;
        nz /= len;
        let (ux, uy, uz);
        if longest {
            let (mut ex, mut ey, mut ez);
            let from_face = match &face {
                Some(f) if f[3 * t].is_finite() => Some((f[3 * t], f[3 * t + 1], f[3 * t + 2])),
                _ => None,
            };
            match from_face {
                Some((a, b, c)) => {
                    ex = a;
                    ey = b;
                    ez = c;
                }
                None => {
                    // no boundary edge in its face: the triangle's own longest edge
                    let mut best = signed_edge(e1x, e1y, e1z);
                    let c2 = signed_edge(e2x, e2y, e2z);
                    if longer_edge(c2, best) {
                        best = c2;
                    }
                    let c3 = signed_edge(e3x, e3y, e3z);
                    if longer_edge(c3, best) {
                        best = c3;
                    }
                    ex = best[0];
                    ey = best[1];
                    ez = best[2];
                }
            }
            // the edge's sign: its larger horizontal component positive, or z positive when it is vertical
            if js::max(ex.abs(), ey.abs()) <= 1e-9 {
                if ez < 0.0 {
                    ex = -ex;
                    ey = -ey;
                    ez = -ez;
                }
            } else if horizontal_sign(ex, ey) < 0.0 {
                ex = -ex;
                ey = -ey;
                ez = -ez;
            }
            let el = js::hypot3(ex, ey, ez);
            ux = ex / el;
            uy = ey / el;
            uz = ez / el;
        } else {
            // ẑ × n, turned to the sign the rule picks, so the winding does not matter
            let cl = js::hypot2(nx, ny);
            let hs = horizontal_sign(-ny, nx);
            ux = (hs * -ny) / cl;
            uy = (hs * nx) / cl;
            uz = 0.0;
        }
        // v runs up the face: n × u, turned so that it rises (or, for a vertical u, follows the horizontal rule)
        let mut vx = ny * uz - nz * uy;
        let mut vy = nz * ux - nx * uz;
        let mut vz = nx * uy - ny * ux;
        if vz.abs() > 1e-9 {
            if vz < 0.0 {
                vx = -vx;
                vy = -vy;
                vz = -vz;
            }
        } else {
            let vs = horizontal_sign(vx, vy);
            vx *= vs;
            vy *= vs;
        }
        for k in 0..3 {
            let dx = src[i + 3 * k] - lx;
            let dy = src[i + 3 * k + 1] - ly;
            let dz = src[i + 3 * k + 2] - lz;
            put(out, 6 * t + 2 * k, dx * ux + dy * uy + dz * uz, dx * vx + dy * vy + dz * vz, pl);
        }
    }
}

/// Perimeter: sides take their arc length along the outline across and z above `base` up (the object's top for perimeter,
/// its bottom for surface UV's sides); caps and any other triangle take autoPlane's coordinates.
#[allow(clippy::too_many_arguments)]
fn perimeter_into(src: &[f64], n: usize, longest: bool, lo: [f64; 3], base: f64, pl: &Placement, out: &mut [f64], hi: Option<[f64; 3]>, smooth_only: bool) {
    auto_plane_into(src, n, longest, lo, pl, out, hi);
    let dist = perimeter_distances(src, smooth_only);
    for t in 0..n {
        if !dist[3 * t].is_finite() || !dist[3 * t + 1].is_finite() || !dist[3 * t + 2].is_finite() {
            continue;
        }
        for k in 0..3 {
            put(out, 6 * t + 2 * k, dist[3 * t + k], src[9 * t + 3 * k + 2] - base, pl);
        }
    }
}

type V3 = [f64; 3];

/// An edge vector with its sign fixed by the rule: its larger horizontal component positive, or z when it is vertical.
fn signed_edge(x: f64, y: f64, z: f64) -> V3 {
    if js::max(x.abs(), y.abs()) <= 1e-9 {
        return if z < 0.0 { [-x, -y, -z] } else { [x, y, z] };
    }
    if horizontal_sign(x, y) < 0.0 {
        [-x, -y, -z]
    } else {
        [x, y, z]
    }
}

/// True when edge a is longer than edge b. Equal lengths (within 1e-9 relative) go to the one whose components are
/// larger first in x, then y, then z.
fn longer_edge(a: V3, b: V3) -> bool {
    let la = js::hypot3(a[0], a[1], a[2]);
    let lb = js::hypot3(b[0], b[1], b[2]);
    if (la - lb).abs() > 1e-9 * js::max(la, lb) {
        return la > lb;
    }
    let tol = 1e-9 * js::max(la, lb);
    for k in 0..3 {
        if (a[k] - b[k]).abs() > tol {
            return a[k] > b[k];
        }
    }
    false
}

/// +1 or −1: the sign that makes the larger-magnitude of (x, y) positive; equal magnitudes (within 1e-9): x positive.
fn horizontal_sign(x: f64, y: f64) -> f64 {
    if ((x.abs() - y.abs()).abs()) <= 1e-9 {
        return if x >= 0.0 { 1.0 } else { -1.0 };
    }
    if x.abs() > y.abs() {
        return if x > 0.0 { 1.0 } else { -1.0 };
    }
    if y > 0.0 {
        1.0
    } else {
        -1.0
    }
}

/// The upper corner the surface coordinates measure from: boxMax where given and finite, else the greatest corners.
fn upper_corner(src: &[f64], n: usize, given: Option<&[f64]>) -> [f64; 3] {
    let (mut hx, mut hy, mut hz) = (f64::NEG_INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    let mut i = 0;
    while i < n * 9 {
        if src[i] > hx {
            hx = src[i];
        }
        if src[i + 1] > hy {
            hy = src[i + 1];
        }
        if src[i + 2] > hz {
            hz = src[i + 2];
        }
        i += 3;
    }
    [pick(given, 0, hx), pick(given, 1, hy), pick(given, 2, hz)]
}

/// The lower corner the surface coordinates measure from: boxMin where given and finite, else the least corners.
fn lower_corner(src: &[f64], n: usize, given: Option<&[f64]>) -> [f64; 3] {
    let (mut lx, mut ly, mut lz) = (f64::INFINITY, f64::INFINITY, f64::INFINITY);
    let mut i = 0;
    while i < n * 9 {
        if src[i] < lx {
            lx = src[i];
        }
        if src[i + 1] < ly {
            ly = src[i + 1];
        }
        if src[i + 2] < lz {
            lz = src[i + 2];
        }
        i += 3;
    }
    [pick(given, 0, lx), pick(given, 1, ly), pick(given, 2, lz)]
}

/// Lays out the walk's steps as runs of smooth outline (smoothRuns). A joint turning by less than 30° joins two segments.
#[allow(clippy::too_many_arguments)]
fn smooth_runs(
    vx: &[f64],
    vy: &[f64],
    step_e: &[usize],
    step_from: &[usize],
    step_to: &[usize],
    closed: bool,
    d0: &mut [f64],
    fx: &mut [f64],
    fy: &mut [f64],
    dir_x: &mut [f64],
    dir_y: &mut [f64],
    smooth: &mut [u8],
) {
    let smooth_cos = js::cos(std::f64::consts::PI / 6.0);
    let l = step_e.len();
    let mut dxs = vec![0.0f64; l];
    let mut dys = vec![0.0f64; l];
    let mut lens = vec![0.0f64; l];
    for i in 0..l {
        let f = step_from[i];
        let g = step_to[i];
        let ex = vx[g] - vx[f];
        let ey = vy[g] - vy[f];
        let len = js::hypot2(ex, ey);
        lens[i] = len;
        dxs[i] = ex / len;
        dys[i] = ey / len;
    }
    let turn_smooth = |a: usize, b: usize| -> bool { dxs[a] * dxs[b] + dys[a] * dys[b] > smooth_cos };
    // a closed loop that is not smooth all the way round starts at a sharp joint, so no run crosses the start
    let mut start = 0;
    if closed {
        for i in 0..l {
            if !turn_smooth((i + l - 1) % l, i) {
                start = i;
                break;
            }
        }
    }
    let idx: Vec<usize> = (0..l).map(|k| (start + k) % l).collect();
    let mut k = 0;
    while k < l {
        let mut end = k;
        while end + 1 < l && turn_smooth(idx[end], idx[end + 1]) {
            end += 1;
        }
        let on_run = end > k;
        let mut acc = 0.0;
        for m in k..=end {
            let i = idx[m];
            let e = step_e[i];
            let f = step_from[i];
            d0[e] = acc;
            fx[e] = vx[f];
            fy[e] = vy[f];
            dir_x[e] = dxs[i];
            dir_y[e] = dys[i];
            smooth[e] = if on_run { 1 } else { 0 };
            acc += lens[i];
        }
        k = end + 1;
    }
}

/// For each triangle, the edge vector of its flat face's longest boundary edge (faceEdgeVectors). NaN where a triangle is
/// level or degenerate, or its face has no boundary edge.
fn face_edge_vectors(src: &[f64], n: usize) -> Vec<f64> {
    let mut out = vec![f64::NAN; n * 3];
    let (mut x0, mut y0, mut z0) = (f64::INFINITY, f64::INFINITY, f64::INFINITY);
    let (mut x1, mut y1, mut z1) = (f64::NEG_INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    let mut i = 0;
    while i < n * 9 {
        x0 = js::min(x0, src[i]);
        y0 = js::min(y0, src[i + 1]);
        z0 = js::min(z0, src[i + 2]);
        x1 = js::max(x1, src[i]);
        y1 = js::max(y1, src[i + 1]);
        z1 = js::max(z1, src[i + 2]);
        i += 3;
    }
    let tol = 1e-6 * js::hypot3(x1 - x0, y1 - y0, z1 - z0);
    if !(tol > 0.0) {
        return out;
    }

    let mut gid = vec![-1i32; n];
    let mut groups: HashMap<[u64; 4], usize> = HashMap::new();
    let mut group_count = 0usize;
    for t in 0..n {
        let i = 9 * t;
        let (e1x, e1y, e1z) = (src[i + 3] - src[i], src[i + 4] - src[i + 1], src[i + 5] - src[i + 2]);
        let (e2x, e2y, e2z) = (src[i + 6] - src[i], src[i + 7] - src[i + 1], src[i + 8] - src[i + 2]);
        let n_x = e1y * e2z - e1z * e2y;
        let n_y = e1z * e2x - e1x * e2z;
        let n_z = e1x * e2y - e1y * e2x;
        let len = js::hypot3(n_x, n_y, n_z);
        let big = js::max_of(&[
            e1x * e1x + e1y * e1y + e1z * e1z,
            e2x * e2x + e2y * e2y + e2z * e2z,
            js::pow(e2x - e1x, 2.0) + js::pow(e2y - e1y, 2.0) + js::pow(e2z - e1z, 2.0),
        ]);
        if !(len > 1e-12 * big) || n_z.abs() > LEVEL_NZ * len {
            continue;
        }
        // the normal's sign is fixed by its first non-zero component in the order z, y, x
        let flip = if n_z.abs() > 1e-9 * len {
            if n_z < 0.0 {
                -1.0
            } else {
                1.0
            }
        } else if n_y.abs() > 1e-9 * len {
            if n_y < 0.0 {
                -1.0
            } else {
                1.0
            }
        } else if n_x < 0.0 {
            -1.0
        } else {
            1.0
        };
        let nx = (flip * n_x) / len;
        let ny = (flip * n_y) / len;
        let nz = (flip * n_z) / len;
        let d = nx * src[i] + ny * src[i + 1] + nz * src[i + 2];
        let key = [
            js::map_key(js::round(nx * 1e4)),
            js::map_key(js::round(ny * 1e4)),
            js::map_key(js::round(nz * 1e4)),
            js::map_key(js::round(d / tol)),
        ];
        let g = match groups.get(&key) {
            Some(&g) => g,
            None => {
                let g = group_count;
                groups.insert(key, g);
                group_count += 1;
                g
            }
        };
        gid[t] = g as i32;
    }

    // a face of one triangle has that triangle's own longest edge, which the caller takes; no edge keys needed
    let mut size = vec![0i32; group_count];
    for t in 0..n {
        if gid[t] >= 0 {
            size[gid[t] as usize] += 1;
        }
    }
    let pk = |x: f64, y: f64, z: f64| -> [u64; 3] {
        [js::map_key(js::round(x / tol)), js::map_key(js::round(y / tol)), js::map_key(js::round(z / tol))]
    };
    // the edges of each face in the order they were first met, with their count and their signed vector
    let mut edge_index: HashMap<(usize, [u64; 3], [u64; 3]), usize> = HashMap::new();
    let mut edges: Vec<(usize, usize, V3)> = Vec::new();
    for t in 0..n {
        let g = gid[t];
        if g < 0 || size[g as usize] < 2 {
            continue;
        }
        let g = g as usize;
        let i = 9 * t;
        for k in 0..3 {
            let a = i + 3 * k;
            let b = i + 3 * ((k + 1) % 3);
            let p = pk(src[a], src[a + 1], src[a + 2]);
            let q = pk(src[b], src[b + 1], src[b + 2]);
            let (lo, hi) = if p <= q { (p, q) } else { (q, p) };
            match edge_index.get(&(g, lo, hi)) {
                Some(&e) => edges[e].1 += 1,
                None => {
                    edge_index.insert((g, lo, hi), edges.len());
                    edges.push((g, 1, signed_edge(src[b] - src[a], src[b + 1] - src[a + 1], src[b + 2] - src[a + 2])));
                }
            }
        }
    }
    let mut best: Vec<Option<V3>> = vec![None; group_count];
    for (g, count, v) in &edges {
        if *count != 1 || !(js::hypot3(v[0], v[1], v[2]) > 0.0) {
            continue;
        }
        let take = match best[*g] {
            None => true,
            Some(cur) => longer_edge(*v, cur),
        };
        if take {
            best[*g] = Some(*v);
        }
    }
    for t in 0..n {
        let g = gid[t];
        let Some(v) = (if g >= 0 { best[g as usize] } else { None }) else { continue };
        out[3 * t] = v[0];
        out[3 * t + 1] = v[1];
        out[3 * t + 2] = v[2];
    }
    out
}

/// 1 when triangle t's unit normal has n.z above 0.999 (an up-facing cap), −1 below −0.999, else 0. A degenerate
/// triangle is 0. A t that is not a whole triangle index is 0 too (the TypeScript reads undefined corners there).
pub fn cap_of(tris: &[f64], t: f64) -> i32 {
    let i = 9.0 * t;
    if i < 0.0 || i + 8.0 >= tris.len() as f64 || t.fract() != 0.0 {
        return 0;
    }
    let i = i as usize;
    let (e1x, e1y, e1z) = (tris[i + 3] - tris[i], tris[i + 4] - tris[i + 1], tris[i + 5] - tris[i + 2]);
    let (e2x, e2y, e2z) = (tris[i + 6] - tris[i], tris[i + 7] - tris[i + 1], tris[i + 8] - tris[i + 2]);
    let n_x = e1y * e2z - e1z * e2y;
    let n_y = e1z * e2x - e1x * e2z;
    let n_z = e1x * e2y - e1y * e2x;
    let len = js::hypot3(n_x, n_y, n_z);
    let big = js::max_of(&[
        e1x * e1x + e1y * e1y + e1z * e1z,
        e2x * e2x + e2y * e2y + e2z * e2z,
        js::pow(e2x - e1x, 2.0) + js::pow(e2y - e1y, 2.0) + js::pow(e2z - e1z, 2.0),
    ]);
    if !(len > 1e-12 * big) {
        return 0;
    }
    let nz = n_z / len;
    if nz > LEVEL_NZ {
        return 1;
    }
    if nz < -LEVEL_NZ {
        return -1;
    }
    0
}
