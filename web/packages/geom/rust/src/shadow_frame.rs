//! The shadow box of the 2D redraw (renderer.ts drawShadow, module 71, op 7100 shadow), step for step with
//! ../src/shadowFrame.ts, which keeps the TypeScript body (shadowFrameTs). drawShadow gathers the members' bounds
//! (scene reads, in TypeScript) and asks where the shadow's canvas lies: the members' corners moved by the drag and
//! the canvas transform, the reach of a shadow past those, cut to the canvas.
//!
//! Input: HEAD (15) numbers, then four numbers per member bounds (x0, y0, x1, y1), in this order:
//!   0 a, 1 b, 2 c, 3 d, 4 e, 5 f (the canvas transform), 6 v.x, 7 v.y (shadowOffset), 8 blur (device px),
//!   9 canvas width, 10 canvas height, 11 SHADOW_PAD_PX, 12 SHADOW_MAX_PX, 13 dx, 14 dy (the move, 0 when none).
//! Output: OUT (7) numbers: status (1 when the shadow canvas is drawn, 0 when drawShadow returns), then x0, y0, x1, y1
//! (the clipped box, floored and ceiled as the TypeScript does), then w and h. Valid when status is 1.
//!
//! Math.hypot with two arguments goes through js::hypot2, Math.min and Math.max through js::min and js::max, Math.floor
//! and Math.ceil by f64::floor and f64::ceil (exact), and the comparisons keep the TypeScript's NaN behaviour.

use rodeo_format::js;
use rodeo_format::Value;

pub const HEAD: usize = 15;
pub const OUT: usize = 7;

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        0 => shadow(input),
        _ => Err(format!("no operation {}", 7100 + own)),
    }
}

/// The fast lane (2026-12-21): the same numbers as the general call, written into `out` (the TypeScript body answers when
/// this returns false, a malformed input).
pub fn fast(own: u32, input: &[f64], out: &mut Vec<f64>) -> bool {
    if own != 0 {
        return false;
    }
    match shadow_box(input) {
        Ok(answer) => {
            out.extend_from_slice(&answer);
            true
        }
        Err(_) => false,
    }
}

fn shadow(input: &Value) -> Result<Value, String> {
    let v = input.nums().ok_or("the shadow input is numbers")?;
    Ok(Value::F64s(shadow_box(&v)?))
}

/// The shadow box for input `v` (see the header): OUT numbers, the same whether the general call or the fast lane asks.
fn shadow_box(v: &[f64]) -> Result<Vec<f64>, String> {
    if v.len() < HEAD || (v.len() - HEAD) % 4 != 0 {
        return Err(rodeo_format::wasm::to_typescript("the shadow boxes do not line up"));
    }
    let (a, b, c, d, e, f) = (v[0], v[1], v[2], v[3], v[4], v[5]);
    let (vx, vy, blur) = (v[6], v[7], v[8]);
    let (cw, ch, pad, max_px) = (v[9], v[10], v[11], v[12]);
    let (dx, dy) = (v[13], v[14]);
    let mut out = vec![0.0f64; OUT];

    // the members' bounds on the canvas: their corners moved by the drag, then through the canvas transform
    let mut bounds: Option<[f64; 4]> = None;
    for m in v[HEAD..].chunks_exact(4) {
        for (x, y) in [(m[0], m[1]), (m[2], m[1]), (m[0], m[3]), (m[2], m[3])] {
            let px = a * (x + dx) + c * (y + dy) + e;
            let py = b * (x + dx) + d * (y + dy) + f;
            bounds = Some(match bounds {
                None => [px, py, px, py],
                Some([x0, y0, x1, y1]) => [js::min(x0, px), js::min(y0, py), js::max(x1, px), js::max(y1, py)],
            });
        }
    }
    let Some([bx0, by0, bx1, by1]) = bounds else {
        return Ok(out);
    };

    // as far beyond its edges as a shadow could reach into the canvas
    let ox = a * vx + c * vy;
    let oy = b * vx + d * vy;
    let reach = js::hypot2(ox, oy) + 3.0 * blur + pad;
    let x0 = js::max(bx0 - pad, -reach).floor();
    let y0 = js::max(by0 - pad, -reach).floor();
    let x1 = js::min(bx1 + pad, cw + reach).ceil();
    let y1 = js::min(by1 + pad, ch + reach).ceil();
    let w = x1 - x0;
    let h = y1 - y0;
    if w <= 0.0 || h <= 0.0 || w > max_px || h > max_px {
        return Ok(out);
    }
    out[0] = 1.0;
    out[1] = x0;
    out[2] = y0;
    out[3] = x1;
    out[4] = y1;
    out[5] = w;
    out[6] = h;
    Ok(out)
}
