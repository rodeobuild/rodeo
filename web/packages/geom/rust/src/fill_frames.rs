//! The hatch and tile frames of the 2D redraw (module 68, op 6800 frames), step for step with ../src/fillFrames.ts, which
//! keeps the TypeScript body (framesTs). renderer.ts's drawObject paints every filled object's hatch and tile; each needs
//! hatchFrame or tileFrame, then sourceBox over the visible part of the shape. The renderer hands the module one record
//! per object for the whole layer pass, and reads the answers back.
//!
//! Input: records of RECORD (23) numbers each, in this order:
//!   0 isTile (0 hatch, 1 tile), 1 hasMap (the fill mapping fits the bounds, 0 or 1), 2 k,
//!   3 origin.x, 4 origin.y, 5 map.u.x, 6 map.u.y, 7 map.v.x, 8 map.v.y,
//!   9 tile.u.x, 10 tile.u.y, 11 tile.v.x, 12 tile.v.y (0 for a hatch),
//!   13 bbox.x0, 14 bbox.y0, 15 bbox.x1, 16 bbox.y1,
//!   17 cull.x0, 18 cull.y0, 19 cull.x1, 20 cull.y1, 21 dx, 22 dy.
//! Output: OUT (11) numbers per record: status (1 when the visible part is not empty and the box exists, else 0),
//! the frame's six numbers a, b, c, d, e, f, then the box's x0, y0, x1, y1 (valid when status is 1).
//!
//! Math.hypot with two arguments goes through js::hypot2, Math.min and Math.max through js::min and js::max, Math.abs by
//! f64::abs (the same bits), and the comparisons keep the TypeScript's NaN behaviour.

use rodeo_format::js;
use rodeo_format::Value;

pub const RECORD: usize = 23;
pub const OUT: usize = 11;

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        0 => frames(input),
        _ => Err(format!("no operation {}", 6800 + own)),
    }
}

#[derive(Clone, Copy)]
struct Affine {
    a: f64,
    b: f64,
    c: f64,
    d: f64,
    e: f64,
    f: f64,
}

/// hatchFrame / tileFrame: the frame of a record, or the plain k frame when the mapping is absent or unusable.
fn frame(r: &[f64]) -> Affine {
    let k = r[2];
    let plain = Affine { a: k, b: 0.0, c: 0.0, d: k, e: 0.0, f: 0.0 };
    if r[1] == 0.0 {
        return plain;
    }
    let (ox, oy) = (r[3], r[4]);
    if r[0] == 0.0 {
        // hatchFrame
        let ux = r[5] - ox;
        let uy = r[6] - oy;
        let vx = r[7] - ox;
        let vy = r[8] - oy;
        let lu = js::hypot2(ux, uy);
        let lv = js::hypot2(vx, vy);
        if lu > 0.0 && lv > 0.0 && (ux * vy - uy * vx).abs() > 1e-6 * lu * lv {
            return Affine {
                a: (k * ux) / lu,
                b: (k * uy) / lu,
                c: (k * vx) / lv,
                d: (k * vy) / lv,
                e: ox,
                f: oy,
            };
        }
        return plain;
    }
    // tileFrame: the tile's more nearly horizontal repeat takes the first axis
    let tu = (r[9], r[10]);
    let tv = (r[11], r[12]);
    let (rx, ry) = if tu.0.abs() >= tv.0.abs() { (tu, tv) } else { (tv, tu) };
    let uu = (r[5] - ox, r[6] - oy);
    let vv = (r[7] - ox, r[8] - oy);
    let det = rx.0 * ry.1 - ry.0 * rx.1;
    let span = uu.0 * vv.1 - vv.0 * uu.1;
    if det.abs() > 0.0 && span.abs() > 1e-6 * js::hypot2(uu.0, uu.1) * js::hypot2(vv.0, vv.1) {
        let a = (uu.0 * ry.1 - vv.0 * rx.1) / det;
        let c = (vv.0 * rx.0 - uu.0 * ry.0) / det;
        let b = (uu.1 * ry.1 - vv.1 * rx.1) / det;
        let d = (vv.1 * rx.0 - uu.1 * ry.0) / det;
        let hx = (rx.0 + ry.0) / 2.0;
        let hy = (rx.1 + ry.1) / 2.0;
        return Affine {
            a,
            b,
            c,
            d,
            e: ox + a * hx + c * hy,
            f: oy + b * hx + d * hy,
        };
    }
    plain
}

/// sourceBox: the bounds, in the source's coordinates, of what m maps into the box; None when m is singular.
fn source_box(m: &Affine, b: [f64; 4]) -> Option<[f64; 4]> {
    let det = m.a * m.d - m.b * m.c;
    if !(det.abs() > 0.0) {
        return None;
    }
    let mut out = [f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY];
    let corners = [(b[0], b[1]), (b[2], b[1]), (b[2], b[3]), (b[0], b[3])];
    for (x, y) in corners {
        let u = x - m.e;
        let v = y - m.f;
        let sx = (m.d * u - m.c * v) / det;
        let sy = (m.a * v - m.b * u) / det;
        out[0] = js::min(out[0], sx);
        out[1] = js::min(out[1], sy);
        out[2] = js::max(out[2], sx);
        out[3] = js::max(out[3], sy);
    }
    Some(out)
}

fn frames(input: &Value) -> Result<Value, String> {
    let v = input.nums().ok_or("the frame records are numbers")?;
    if v.len() % RECORD != 0 {
        return Err(rodeo_format::wasm::to_typescript("the frame records do not line up"));
    }
    let n = v.len() / RECORD;
    let mut out = vec![0.0f64; n * OUT];
    for i in 0..n {
        let r = &v[RECORD * i..RECORD * i + RECORD];
        let fr = frame(r);
        let o = OUT * i;
        out[o + 1] = fr.a;
        out[o + 2] = fr.b;
        out[o + 3] = fr.c;
        out[o + 4] = fr.d;
        out[o + 5] = fr.e;
        out[o + 6] = fr.f;
        // the visible part of the shape: its bounds, cut to the cull shifted back by the move
        let b = [r[13], r[14], r[15], r[16]];
        let vx0 = js::max(b[0], r[17] - r[21]);
        let vy0 = js::max(b[1], r[18] - r[22]);
        let vx1 = js::min(b[2], r[19] - r[21]);
        let vy1 = js::min(b[3], r[20] - r[22]);
        if vx0 >= vx1 || vy0 >= vy1 {
            continue;
        }
        if let Some(bx) = source_box(&fr, [vx0, vy0, vx1, vy1]) {
            out[o] = 1.0;
            out[o + 7] = bx[0];
            out[o + 8] = bx[1];
            out[o + 9] = bx[2];
            out[o + 10] = bx[3];
        }
    }
    Ok(Value::F64s(out))
}
