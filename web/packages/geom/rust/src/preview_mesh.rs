//! The converter page's and the chat viewer's preview (src/previewMesh.ts in ../src, the editor file that calls it): the
//! triangles a preview draws, clustered to a grid when a model has more than the limit, and a drawing's point clouds
//! placed by their matrices, every n-th kept past the limit. Geom module 73, ops 7301 to 7306. The same float operations
//! in the same order as the TypeScript's `*Ts` bodies, so the values are the same to the bit.
//!
//! Meshes: the triangles are held in the module between calls (a plan, then the positions and the colours, then free),
//! so the input crosses once and each answer is written straight into the array the caller made (its byte length known
//! from the plan), with no copy of the input held twice.
//!   7301 planMeshes(meshes: an array of Uint8Array, each a mesh's usable triangles as Float32 bytes, nine floats a
//!        triangle; colours: flat r, g, b per mesh (0 to 1); limit): holds them; answers {triangles, simplified}, or null
//!        when nothing is to draw. A limit that is not a whole number is handed to the TypeScript.
//!   7302 previewPositions(): the answer's positions, nine floats a triangle (F32s).
//!   7303 previewColours(): the answer's colours, nine floats a triangle (F32s).
//!   7304 freePreview(): lets the held triangles go.
//! Clouds: one call for the points and one for the colours, each cloud on its own:
//!   7305 cloudPoints(xyz: Float32 bytes, matrix: 12 numbers, stride, count): the first count points placed by the
//!        matrix, every stride-th kept, x y z a point (F32s).
//!   7306 cloudColours(rgb: Uint8 bytes, stride, count): every stride-th of the first count points' three bytes (Uint8).

use rodeo_format::js;
use rodeo_format::wasm::{hold, release, to_typescript};
use rodeo_format::value::Obj;
use rodeo_format::Value;
use std::cell::RefCell;

type Res<T> = Result<T, String>;

/// the first grid's cell, as a share of the model's longest side: far finer than a picture shows
const FIRST_CELL: f64 = 1.0 / 4096.0;
/// the most times the grid is made twice as coarse before it fits (2^40 cells is past any model's size)
const DOUBLINGS: usize = 40;
/// the halvings between the last grid that didn't fit and the first that did, to keep as much detail as fits
const HALVINGS: usize = 4;

/// What a plan decided, and what the positions and colours are made from.
#[derive(Clone, Copy)]
enum Mode {
    /// every triangle, as it is
    Fit,
    /// the first `count` triangles, as they are (a grid that keeps none, or none that fits: TypeScript's fallback)
    First(usize),
    /// the triangles on a grid from `origin` of `cell`, each corner at its cell's middle
    Snapped { origin: [f64; 3], cell: f64, count: usize },
}

/// The held plan: each mesh's bytes (nine floats a triangle), its colour, and the mode.
struct Held {
    meshes: Vec<Vec<u8>>,
    rgb: Vec<f64>,
    counts: Vec<usize>,
    mode: Mode,
}

thread_local! {
    static HELD: RefCell<Option<Held>> = const { RefCell::new(None) };
}

fn float_at(bytes: &[u8], i: usize) -> f64 {
    let b = &bytes[4 * i..4 * i + 4];
    f32::from_bits(u32::from_le_bytes([b[0], b[1], b[2], b[3]])) as f64
}

/// The nine floats of triangle `t` (a 36-byte chunk), as f64.
#[inline(always)]
fn corners(t: &[u8]) -> [f64; 9] {
    let mut v = [0.0f64; 9];
    for (k, out) in v.iter_mut().enumerate() {
        let b = &t[4 * k..4 * k + 4];
        *out = f32::from_bits(u32::from_le_bytes([b[0], b[1], b[2], b[3]])) as f64;
    }
    v
}

/// Calls `each(mesh, cells)` for each triangle that keeps three cells of the grid, in order, with its corners' cell
/// indices (the nine values as the TypeScript's `Math.floor`s give them). Stops once `each` answers false.
fn each_kept(meshes: &[Vec<u8>], origin: [f64; 3], cell: f64, mut each: impl FnMut(usize, &[f64; 9]) -> bool) {
    let [x0, y0, z0] = origin;
    let per = 1.0 / cell;
    let o = [x0, y0, z0, x0, y0, z0, x0, y0, z0];
    for (m, bytes) in meshes.iter().enumerate() {
        for t in bytes.chunks_exact(36) {
            let v = corners(t);
            let mut c = [0.0f64; 9];
            for k in 0..9 {
                c[k] = ((v[k] - o[k]) * per).floor();
            }
            // two corners in one cell: the triangle shrinks to a line or a point
            let (ax, ay, az) = (c[0], c[1], c[2]);
            let (bx, by, bz) = (c[3], c[4], c[5]);
            let (cx, cy, cz) = (c[6], c[7], c[8]);
            if (ax == bx && ay == by && az == bz) || (ax == cx && ay == cy && az == cz) || (bx == cx && by == cy && bz == cz) {
                continue;
            }
            if !each(m, &c) {
                return;
            }
        }
    }
}

/// The count of kept triangles, or a count past `limit` as soon as there are more than that (the caller only asks
/// whether it is past the limit, or reads it when it is not; the two give the same decisions).
fn kept_count(meshes: &[Vec<u8>], origin: [f64; 3], cell: f64, limit: f64) -> usize {
    let mut n = 0usize;
    each_kept(meshes, origin, cell, |_, _| {
        n += 1;
        (n as f64) <= limit
    });
    n
}

/// The snapped grid of the meshes' triangles for `limit`, as the TypeScript's snapped(): the finest grid whose kept
/// triangles fit, found by doubling then halving. None when the model has no size or no grid keeps a triangle.
fn snapped(meshes: &[Vec<u8>], limit: f64) -> Option<Mode> {
    let (mut x0, mut y0, mut z0) = (f64::INFINITY, f64::INFINITY, f64::INFINITY);
    let (mut x1, mut y1, mut z1) = (f64::NEG_INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    for bytes in meshes {
        // the points: each triangle's three corners, in order (the TypeScript's loop over every third float)
        for t in bytes.chunks_exact(36) {
            let v = corners(t);
            for p in 0..3 {
                let (x, y, z) = (v[3 * p], v[3 * p + 1], v[3 * p + 2]);
            if x < x0 {
                x0 = x;
            }
            if x > x1 {
                x1 = x;
            }
            if y < y0 {
                y0 = y;
            }
            if y > y1 {
                y1 = y;
            }
            if z < z0 {
                z0 = z;
            }
            if z > z1 {
                z1 = z;
            }
            }
        }
    }
    let side = js::max_of(&[x1 - x0, y1 - y0, z1 - z0]);
    if !(side > 0.0) || !side.is_finite() {
        return None;
    }
    let origin = [x0, y0, z0];

    let mut cell = side * FIRST_CELL;
    let mut count = kept_count(meshes, origin, cell, limit);
    if count as f64 > limit {
        // the last grid too fine to fit and the first that fits: doubled until one fits, then halved between the two
        let mut fine = cell;
        cell *= 2.0;
        count = kept_count(meshes, origin, cell, limit);
        for _ in 0..DOUBLINGS {
            if !(count as f64 > limit) {
                break;
            }
            fine = cell;
            cell *= 2.0;
            count = kept_count(meshes, origin, cell, limit);
        }
        for _ in 0..HALVINGS {
            let mid = (fine + cell) / 2.0;
            let n = kept_count(meshes, origin, mid, limit);
            if n as f64 > limit {
                fine = mid;
            } else {
                cell = mid;
                count = n;
            }
        }
    }
    if count == 0 || count as f64 > limit {
        return None;
    }
    Some(Mode::Snapped { origin, cell, count })
}

/// The first `count` triangles of the meshes in order, as they are (TypeScript's firstTriangles).
fn first_triangles_count(counts: &[usize], count: usize) -> Vec<(usize, usize)> {
    let mut runs = Vec::new();
    let mut done = 0usize;
    for (m, &n_all) in counts.iter().enumerate() {
        if done >= count {
            break;
        }
        let n = n_all.min(count - done);
        runs.push((m, n));
        done += n;
    }
    runs
}

fn plan_meshes(input: Value) -> Res<Value> {
    // the input's values are moved in, not copied: the rooms are the module's own bytes from here on
    let mut items = match input {
        Value::Arr(a) => a,
        _ => return Err(to_typescript("preview arguments are not a list")),
    };
    if items.len() < 3 {
        return Err(to_typescript("preview arguments are short"));
    }
    let limit_v = items.pop().unwrap_or(Value::Undefined);
    let rgb_v = items.pop().unwrap_or(Value::Undefined);
    let rooms_v = items.pop().unwrap_or(Value::Undefined);
    let limit = limit_v.as_f64().unwrap_or(f64::NAN);
    if !(limit >= 0.0) || limit.fract() != 0.0 {
        return Err(to_typescript("a preview limit that is not a whole number"));
    }
    let rooms = match rooms_v {
        Value::Arr(a) => a,
        _ => return Err(to_typescript("preview meshes are not a list")),
    };
    let mut meshes: Vec<Vec<u8>> = Vec::with_capacity(rooms.len().min(1 << 16));
    for r in rooms {
        match r {
            Value::Bytes(b) => meshes.push(b),
            _ => return Err(to_typescript("preview mesh is not bytes")),
        }
    }
    let rgb = rgb_v.nums().unwrap_or_default();
    if rgb.len() < 3 * meshes.len() {
        return Err(to_typescript("preview colours are short"));
    }
    let counts: Vec<usize> = meshes.iter().map(|b| b.len() / 36).collect();
    let total: usize = counts.iter().sum();
    if total == 0 {
        drop_held();
        return Ok(Value::Null);
    }
    let mode = if total as f64 <= limit {
        Mode::Fit
    } else {
        match snapped(&meshes, limit) {
            Some(m) => m,
            None => Mode::First(limit as usize),
        }
    };
    let (triangles, simplified) = match mode {
        Mode::Fit => (total, false),
        Mode::First(c) => (c, true),
        Mode::Snapped { count, .. } => (count, true),
    };
    // a plan replaces the one held before it (the held count stays one)
    let replaced = HELD.with(|h| h.borrow_mut().replace(Held { meshes, rgb, counts, mode }).is_some());
    if !replaced {
        hold(1);
    }
    Ok(Obj::new().set("triangles", triangles).set("simplified", simplified).into())
}

/// Lets the held plan go, if there is one.
fn drop_held() {
    if HELD.with(|h| h.borrow_mut().take().is_some()) {
        release(1);
    }
}

/// Runs `f` on the held plan; a call with nothing held is handed to the TypeScript.
fn with_held<T>(f: impl FnOnce(&Held) -> T) -> Res<T> {
    HELD.with(|h| match h.borrow().as_ref() {
        Some(held) => Ok(f(held)),
        None => Err(to_typescript("no preview held")),
    })
}

fn positions_of(held: &Held) -> Vec<f32> {
    match held.mode {
        Mode::Fit | Mode::First(_) => {
            let limit = match held.mode {
                Mode::First(c) => c,
                _ => usize::MAX,
            };
            let runs = first_triangles_count(&held.counts, limit);
            let total: usize = runs.iter().map(|r| r.1).sum();
            let mut out = Vec::with_capacity(total * 9);
            for (m, n) in runs {
                let bytes = &held.meshes[m];
                for i in 0..n * 9 {
                    out.push(float_at(bytes, i) as f32);
                }
            }
            out
        }
        Mode::Snapped { origin, cell, count } => {
            let mut out = Vec::with_capacity(count * 9);
            let [x0, y0, z0] = origin;
            each_kept(&held.meshes, origin, cell, |_, c| {
                for k in 0..9 {
                    let o = match k % 3 {
                        0 => x0,
                        1 => y0,
                        _ => z0,
                    };
                    out.push((o + (c[k] + 0.5) * cell) as f32);
                }
                true
            });
            out
        }
    }
}

fn colours_of(held: &Held) -> Vec<f32> {
    match held.mode {
        Mode::Fit | Mode::First(_) => {
            let limit = match held.mode {
                Mode::First(c) => c,
                _ => usize::MAX,
            };
            let runs = first_triangles_count(&held.counts, limit);
            let total: usize = runs.iter().map(|r| r.1).sum();
            let mut out = Vec::with_capacity(total * 9);
            for (m, n) in runs {
                let (r, g, b) = (held.rgb[3 * m] as f32, held.rgb[3 * m + 1] as f32, held.rgb[3 * m + 2] as f32);
                for _ in 0..n * 3 {
                    out.push(r);
                    out.push(g);
                    out.push(b);
                }
            }
            out
        }
        Mode::Snapped { origin, cell, count } => {
            let mut out = Vec::with_capacity(count * 9);
            each_kept(&held.meshes, origin, cell, |m, _| {
                let (r, g, b) = (held.rgb[3 * m] as f32, held.rgb[3 * m + 1] as f32, held.rgb[3 * m + 2] as f32);
                for _ in 0..3 {
                    out.push(r);
                    out.push(g);
                    out.push(b);
                }
                true
            });
            out
        }
    }
}

/// cloudPoints: the cloud's first `count` points placed by its matrix, every stride-th kept, as the TypeScript does it
/// (m[9] + x * m[0] + y * m[3] + z * m[6], and so on, in that order), each stored as a Float32.
fn cloud_points(xyz: &Value, m: &[f64], stride: usize, count: usize) -> Res<Value> {
    let bytes = match xyz {
        Value::Bytes(b) => b,
        _ => return Err(to_typescript("cloud points are not bytes")),
    };
    if m.len() < 12 || bytes.len() < 12 * count {
        return Err(to_typescript("a cloud shorter than its count"));
    }
    let mut out: Vec<f32> = Vec::with_capacity(count.div_ceil(stride) * 3);
    let mut i = 0usize;
    while i < count {
        let x = float_at(bytes, 3 * i);
        let y = float_at(bytes, 3 * i + 1);
        let z = float_at(bytes, 3 * i + 2);
        out.push((m[9] + x * m[0] + y * m[3] + z * m[6]) as f32);
        out.push((m[10] + x * m[1] + y * m[4] + z * m[7]) as f32);
        out.push((m[11] + x * m[2] + y * m[5] + z * m[8]) as f32);
        i += stride;
    }
    Ok(Value::F32s(out))
}

/// cloudColours: every stride-th of the first `count` points' three bytes.
fn cloud_colours(rgb: &Value, stride: usize, count: usize) -> Res<Value> {
    let bytes = match rgb {
        Value::Bytes(b) => b,
        _ => return Err(to_typescript("cloud colours are not bytes")),
    };
    if bytes.len() < 3 * count {
        return Err(to_typescript("cloud colours shorter than its count"));
    }
    let mut out: Vec<u8> = Vec::with_capacity(count.div_ceil(stride) * 3);
    let mut i = 0usize;
    while i < count {
        out.push(bytes[3 * i]);
        out.push(bytes[3 * i + 1]);
        out.push(bytes[3 * i + 2]);
        i += stride;
    }
    Ok(Value::Bytes(out))
}

fn stride_of(v: &Value) -> Res<usize> {
    let stride = v.as_f64().unwrap_or(f64::NAN);
    if !(stride >= 1.0) || stride.fract() != 0.0 {
        return Err(to_typescript("a stride that is not a whole number"));
    }
    Ok(stride as usize)
}

fn count_of(v: &Value) -> Res<usize> {
    let n = v.as_f64().unwrap_or(f64::NAN);
    if !(n >= 0.0) || n.fract() != 0.0 {
        return Err(to_typescript("a count that is not a whole number"));
    }
    Ok(n as usize)
}

pub fn call(own: u32, input: Value) -> Res<Value> {
    match own {
        1 => plan_meshes(input),
        2 => with_held(positions_of).map(Value::F32s),
        3 => with_held(colours_of).map(Value::F32s),
        4 => {
            drop_held();
            Ok(Value::Num(1.0))
        }
        5 => {
            // [xyz, matrix, stride, count]
            let m = input.at(1).nums().unwrap_or_default();
            cloud_points(input.at(0), &m, stride_of(input.at(2))?, count_of(input.at(3))?)
        }
        6 => {
            // [rgb, stride, count]
            cloud_colours(input.at(0), stride_of(input.at(1))?, count_of(input.at(2))?)
        }
        _ => Err(format!("no operation {own}")),
    }
}
