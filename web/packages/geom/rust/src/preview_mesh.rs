//! The converter page's and the chat viewer's preview (src/previewMesh.ts in ../src): the triangles of a model that is more
//! than the limit, clustered onto a grid, and a drawing's point clouds placed by their matrices (every stride-th kept).
//! Geom module 73, ops 7301 to 7306. The same float operations in the same order as the TypeScript's bodies, so the values
//! are the same to the bit.
//!
//! The TypeScript drives it a chunk at a time (a few tens of thousands of triangles): each call gets one chunk of one
//! mesh's triangles, as Float32 bytes, nine floats a triangle, and gives back what the grid pass needs. Nothing is held
//! between calls, so the module never holds the model: its memory is one chunk and its answer.
//!   7301 bounds(triangles bytes): the box of the chunk's corners: x0, y0, z0, x1, y1, z1 (infinities when it has none).
//!   7302 kept(triangles bytes, origin, cell): how many of the chunk's triangles keep three cells of the grid.
//!   7303 snapPositions(triangles bytes, origin, cell): the kept triangles' positions (each corner at its cell's middle),
//!        nine floats a triangle (F32s).
//!   7304 snapColours(triangles bytes, origin, cell, rgb): each kept triangle's vertex colour, nine floats a triangle (F32s).
//!   7305 cloudPoints(xyz bytes, matrix (12 numbers), stride, base): the points of a chunk of a cloud, placed by the matrix,
//!        every stride-th of the cloud's own points kept (base is the chunk's first point in the cloud), F32s x y z.
//!   7306 cloudColours(rgb bytes, stride, base): the same points' three bytes each (Uint8).

use rodeo_format::js;
use rodeo_format::value::Obj;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

type Res<T> = Result<T, String>;

/// The nine floats of triangle `t` (a 36-byte chunk), as f64 (a Float32 widens to f64 exactly).
#[inline(always)]
fn corners(t: &[u8]) -> [f64; 9] {
    let mut v = [0.0f64; 9];
    for (k, out) in v.iter_mut().enumerate() {
        let b = &t[4 * k..4 * k + 4];
        *out = f32::from_bits(u32::from_le_bytes([b[0], b[1], b[2], b[3]])) as f64;
    }
    v
}

/// The float at index `i` of Float32 bytes.
#[inline(always)]
fn float_at(bytes: &[u8], i: usize) -> f64 {
    let b = &bytes[4 * i..4 * i + 4];
    f32::from_bits(u32::from_le_bytes([b[0], b[1], b[2], b[3]])) as f64
}

/// Calls `each(cells)` for each triangle of the chunk that keeps three cells of the grid, in order, with its nine corners'
/// cell indices (the TypeScript's `Math.floor`s of each corner's offset from the origin, times 1/cell).
fn each_kept(tris: &[u8], origin: [f64; 3], cell: f64, mut each: impl FnMut(&[f64; 9])) {
    let [x0, y0, z0] = origin;
    let per = 1.0 / cell;
    let o = [x0, y0, z0, x0, y0, z0, x0, y0, z0];
    for t in tris.chunks_exact(36) {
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
        each(&c);
    }
}

/// The box of a chunk's corners, the TypeScript's running min and max in its order (a NaN corner counts for nothing).
fn bounds(tris: &[u8]) -> [f64; 6] {
    let (mut x0, mut y0, mut z0) = (f64::INFINITY, f64::INFINITY, f64::INFINITY);
    let (mut x1, mut y1, mut z1) = (f64::NEG_INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    for t in tris.chunks_exact(36) {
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
    [x0, y0, z0, x1, y1, z1]
}

fn nums3(v: &Value) -> Res<[f64; 3]> {
    let n = v.nums().unwrap_or_default();
    if n.len() < 3 {
        return Err(to_typescript("a grid origin of fewer than three numbers"));
    }
    Ok([n[0], n[1], n[2]])
}

fn cell_of(v: &Value) -> Res<f64> {
    v.as_f64().ok_or_else(|| to_typescript("a grid cell that is not a number"))
}

fn tris_of(v: &Value) -> Res<&[u8]> {
    match v {
        Value::Bytes(b) if b.len() % 36 == 0 => Ok(b.as_slice()),
        _ => Err(to_typescript("preview triangles are not whole Float32 triangles")),
    }
}

/// The kept triangles' positions (each corner at its cell's middle), nine floats a triangle.
fn snap_positions(tris: &[u8], origin: [f64; 3], cell: f64) -> Value {
    let [x0, y0, z0] = origin;
    let n = tris.len() / 36;
    let mut p: Vec<f32> = Vec::with_capacity(n * 9);
    let o = [x0, y0, z0, x0, y0, z0, x0, y0, z0];
    each_kept(tris, origin, cell, |cells| {
        for k in 0..9 {
            p.push((o[k] + (cells[k] + 0.5) * cell) as f32);
        }
    });
    Value::F32s(p)
}

/// The kept triangles' colours, each vertex the mesh's (red, green, blue as f32), nine floats a triangle.
fn snap_colours(tris: &[u8], origin: [f64; 3], cell: f64, rgb: [f64; 3]) -> Value {
    let n = tris.len() / 36;
    let mut c: Vec<f32> = Vec::with_capacity(n * 9);
    let (r, g, b) = (rgb[0] as f32, rgb[1] as f32, rgb[2] as f32);
    each_kept(tris, origin, cell, |_| {
        for _ in 0..3 {
            c.push(r);
            c.push(g);
            c.push(b);
        }
    });
    Value::F32s(c)
}

/// The points of a chunk of a cloud, from its first point `base`: every stride-th point of the cloud is kept (the points
/// whose index in the cloud is a multiple of stride), placed by the matrix as the TypeScript does it.
fn cloud_points(xyz: &[u8], m: &[f64], stride: usize, base: usize) -> Value {
    let n = xyz.len() / 12;
    let mut out: Vec<f32> = Vec::with_capacity(n.div_ceil(stride) * 3);
    let first = (stride - base % stride) % stride;
    let mut j = first;
    while j < n {
        let x = float_at(xyz, 3 * j);
        let y = float_at(xyz, 3 * j + 1);
        let z = float_at(xyz, 3 * j + 2);
        out.push((m[9] + x * m[0] + y * m[3] + z * m[6]) as f32);
        out.push((m[10] + x * m[1] + y * m[4] + z * m[7]) as f32);
        out.push((m[11] + x * m[2] + y * m[5] + z * m[8]) as f32);
        j += stride;
    }
    Value::F32s(out)
}

fn cloud_colours(rgb: &[u8], stride: usize, base: usize) -> Value {
    let n = rgb.len() / 3;
    let mut out: Vec<u8> = Vec::with_capacity(n.div_ceil(stride) * 3);
    let first = (stride - base % stride) % stride;
    let mut j = first;
    while j < n {
        out.push(rgb[3 * j]);
        out.push(rgb[3 * j + 1]);
        out.push(rgb[3 * j + 2]);
        j += stride;
    }
    Value::Bytes(out)
}

fn whole(v: &Value) -> Res<usize> {
    let n = v.as_f64().unwrap_or(f64::NAN);
    if !(n >= 0.0) || n.fract() != 0.0 || n > 1e15 {
        return Err(to_typescript("a count that is not a whole number"));
    }
    Ok(n as usize)
}

pub fn call(own: u32, input: Value) -> Res<Value> {
    match own {
        1 => {
            let tris = tris_of(input.at(0))?;
            let b = bounds(tris);
            Ok(Value::Nums(b.to_vec()))
        }
        2 => {
            let tris = tris_of(input.at(0))?;
            let origin = nums3(input.at(1))?;
            let cell = cell_of(input.at(2))?;
            let mut n = 0usize;
            each_kept(tris, origin, cell, |_| n += 1);
            Ok(Value::Num(n as f64))
        }
        3 => {
            let tris = tris_of(input.at(0))?;
            let origin = nums3(input.at(1))?;
            let cell = cell_of(input.at(2))?;
            Ok(snap_positions(tris, origin, cell))
        }
        4 => {
            let tris = tris_of(input.at(0))?;
            let origin = nums3(input.at(1))?;
            let cell = cell_of(input.at(2))?;
            let rgb = nums3(input.at(3))?;
            Ok(snap_colours(tris, origin, cell, rgb))
        }
        5 => {
            // [xyz, matrix, stride, base]
            let xyz = match input.at(0) {
                Value::Bytes(b) if b.len() % 12 == 0 => b.as_slice(),
                _ => return Err(to_typescript("cloud points are not whole points")),
            };
            let m = input.at(1).nums().unwrap_or_default();
            if m.len() < 12 {
                return Err(to_typescript("a cloud matrix of fewer than 12 numbers"));
            }
            let stride = whole(input.at(2))?.max(1);
            let base = whole(input.at(3))?;
            Ok(cloud_points(xyz, &m, stride, base))
        }
        6 => {
            // [rgb, stride, base]
            let rgb = match input.at(0) {
                Value::Bytes(b) if b.len() % 3 == 0 => b.as_slice(),
                _ => return Err(to_typescript("cloud colours are not whole points")),
            };
            let stride = whole(input.at(1))?.max(1);
            let base = whole(input.at(2))?;
            Ok(cloud_colours(rgb, stride, base))
        }
        _ => Err(format!("no operation {own}")),
    }
}
