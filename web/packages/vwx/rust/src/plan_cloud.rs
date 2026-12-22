//! planClouds.ts's per-point loops in Rust (ops 1442 to 1445), for a cloud in plan. A cloud's plan points (at most 1M x and
//! y, with their three colour bytes) are held in the module under a key, so a redraw or a hit test sends only the cloud's
//! matrix and the view, and gets back the pixels or the answer.
//!
//!   1442 planCloudHold(room [key, at, n])   holds the n points at byte `at` of the room: n f32 x, y pairs, then n × 3 bytes
//!        of colour. The room is copied once (the TypeScript frees it after). Replaces what was held under the key.
//!   1443 planCloudHit([key, a, b, c, d, e, f, px, py, tol])  -> 1 when a held point lies within tol of (px, py), else 0;
//!        -1 when the key holds nothing (the caller holds the cloud again and asks once more).
//!   1444 planCloudPixels([key, A, B, C, D, E, F, left, top, w, h, side]) -> Bytes of w × h × 4 (RGBA per pixel, the
//!        pixel written as planClouds.ts's little-endian Uint32), or -1 when the key holds nothing.
//!   1445 planCloudDrop([key])                 frees what is held under the key.
//!
//! The arithmetic follows drawCloud and cloudHit step for step, in the same order, so the answers are the TypeScript's
//! to the bit. Math.round is js::round. A point whose device x or y is not a number is skipped, as the TypeScript skips
//! it (its comparisons are false, so no pixel is written).

use crate::fast_map::FxHashMap as HashMap;
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;
use std::cell::RefCell;

type R<T> = Result<T, String>;

/// One cloud's plan points: x, y per point (f32, as the Float32Array holds them) and three colour bytes a point.
struct Held {
    xy: Vec<f32>,
    rgb: Vec<u8>,
}

thread_local! {
    static HELD: RefCell<HashMap<u64, Held>> = RefCell::new(HashMap::default());
}

fn num(v: &Value, what: &str) -> R<f64> {
    v.as_f64().ok_or_else(|| to_typescript(what))
}

fn key_of(v: &Value) -> R<u64> {
    let k = num(v, "the key is not a number")?;
    if !(k >= 0.0 && k.fract() == 0.0 && k < 9.0e15) {
        return Err(to_typescript("the key is not a whole number"));
    }
    Ok(k as u64)
}

/// planCloudHold (op 1442): copies the room's points into the module under `key`.
///
/// # Safety
/// The TypeScript wrote n f32 pairs then n × 3 colour bytes at `at` before the call and does not touch the room during it.
fn hold(input: &Value) -> R<Value> {
    let key = key_of(input.at(0))?;
    let at = num(input.at(1), "the room is not a number")? as usize;
    let n = num(input.at(2), "the count is not a number")? as usize;
    if n == 0 {
        HELD.with(|h| h.borrow_mut().insert(key, Held { xy: Vec::new(), rgb: Vec::new() }));
        return Ok(Value::Num(1.0));
    }
    if at == 0 || at % 4 != 0 {
        return Err(to_typescript("the room is empty or not aligned to 4 bytes"));
    }
    // SAFETY: see the function's safety note; the room holds 2n f32s then 3n bytes, from an aligned address
    let (xy, rgb) = unsafe {
        (
            std::slice::from_raw_parts(at as *const f32, 2 * n).to_vec(),
            std::slice::from_raw_parts((at + 8 * n) as *const u8, 3 * n).to_vec(),
        )
    };
    HELD.with(|h| h.borrow_mut().insert(key, Held { xy, rgb }));
    Ok(Value::Num(1.0))
}

fn nums(input: &Value, count: usize) -> R<Vec<f64>> {
    let mut out = Vec::with_capacity(count);
    for i in 0..count {
        out.push(num(input.at(i), "a plan cloud argument is not a number")?);
    }
    Ok(out)
}

/// cloudHit (op 1443): whether a held point lies within `tol` of (px, py), by the same arithmetic as cloudHit.
fn hit(input: &Value) -> R<Value> {
    let key = key_of(input.at(0))?;
    let v = nums(input, 10)?;
    let (a, b, c, d, e, f) = (v[1], v[2], v[3], v[4], v[5], v[6]);
    let (px, py, tol) = (v[7], v[8], v[9]);
    let t2 = tol * tol;
    let found = HELD.with(|h| {
        let h = h.borrow();
        let Some(held) = h.get(&key) else { return None };
        let mut hit = false;
        for p in held.xy.chunks_exact(2) {
            let (x, y) = (p[0] as f64, p[1] as f64);
            let dx = a * x + c * y + e - px;
            let dy = b * x + d * y + f - py;
            if dx * dx + dy * dy <= t2 {
                hit = true;
                break;
            }
        }
        Some(hit)
    });
    Ok(Value::Num(match found {
        None => -1.0,
        Some(true) => 1.0,
        Some(false) => 0.0,
    }))
}

/// drawCloud's pixel loop (op 1444): the window's RGBA bytes, the points written side × side device pixels square.
fn pixels(input: &Value) -> R<Value> {
    let key = key_of(input.at(0))?;
    let v = nums(input, 12)?;
    let (pa, pb, pc, pd, pe, pf) = (v[1], v[2], v[3], v[4], v[5], v[6]);
    let (left, top, w, h, side) = (v[7], v[8], v[9], v[10], v[11]);
    if !(w >= 0.0 && h >= 0.0 && w.fract() == 0.0 && h.fract() == 0.0 && side.fract() == 0.0 && side >= 0.0) {
        return Err(to_typescript("the window is not whole pixels"));
    }
    let (w, h) = (w as i64, h as i64);
    let half = (side as i64) >> 1;
    let side = side as i64;
    let out = HELD.with(|hd| {
        let hd = hd.borrow();
        let held = hd.get(&key)?;
        let mut px = vec![0u8; (w * h * 4) as usize];
        for (i, p) in held.xy.chunks_exact(2).enumerate() {
            let (x, y) = (p[0] as f64, p[1] as f64);
            let fx = js::round(pa * x + pc * y + pe);
            let fy = js::round(pb * x + pd * y + pf);
            if !fx.is_finite() || !fy.is_finite() {
                continue;
            }
            let sx = fx as i64 - left as i64 - half;
            let sy = fy as i64 - top as i64 - half;
            if sx + side <= 0 || sy + side <= 0 || sx >= w || sy >= h {
                continue;
            }
            let (r, g, b) = (held.rgb[i * 3], held.rgb[i * 3 + 1], held.rgb[i * 3 + 2]);
            for yy in sy.max(0)..(sy + side).min(h) {
                let row = yy * w;
                for xx in sx.max(0)..(sx + side).min(w) {
                    let o = ((row + xx) * 4) as usize;
                    px[o] = r;
                    px[o + 1] = g;
                    px[o + 2] = b;
                    px[o + 3] = 0xff;
                }
            }
        }
        Some(px)
    });
    Ok(match out {
        None => Value::Num(-1.0),
        Some(px) => Value::Bytes(px),
    })
}

fn drop_held(input: &Value) -> R<Value> {
    let key = key_of(input.at(0))?;
    HELD.with(|h| h.borrow_mut().remove(&key));
    Ok(Value::Num(1.0))
}

pub fn call(op: u32, input: &Value) -> R<Value> {
    match op {
        1442 => hold(input),
        1443 => hit(input),
        1444 => pixels(input),
        1445 => drop_held(input),
        _ => Err(format!("no operation {op}")),
    }
}
