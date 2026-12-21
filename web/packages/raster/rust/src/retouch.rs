//! ../../src/paint/retouchHeal.ts, step for step: the repair modes' pixel passes (module 37). Operations (op % 100).
//! Pictures are straight RGBA bytes; a dab goes over the window of the picture it touches (the dab's box, and for the
//! healing brush the box its source is read from), and each answer is the window's bytes after the pass. Every colour
//! store goes through clamp8 (a Uint8ClampedArray), a mask or hole value through the Uint8Array rules.
//!   1 spotDab(raster, before, hole, mask, ww, wh, ox, oy, W, H, cx, cy, size, hardness, 0, 0, hasMask)
//!       answer: the window's raster bytes (4 a pixel), then its hole bytes (1 a pixel).
//!   2 healDab(raster, before, hole, mask, ww, wh, ox, oy, W, H, cx, cy, size, hardness, dx, dy, hasMask)
//!       answer: as 1.
//!   3 redEye(before, raster, mask, W, H, x, y, pupil, darken, hasMask)
//!       answer: an object { bytes: the whole raster, box: [x, y, w, h] or [] when nothing changed }.
//!   4 movedMask(mask, W, H, ox, oy)                  answer: the mask moved, a pixel selected where the one (ox, oy) away was.
//!   5 shiftedEdge(raster, W, H, ox, oy)              answer: the picture moved by (ox, oy), its edges repeated.

use rodeo_format::js;
use rodeo_format::Value;

/// A Uint8ClampedArray store.
fn clamp8(v: f64) -> u8 {
    if v.is_nan() || v <= 0.0 {
        0
    } else if v >= 255.0 {
        255
    } else {
        v.round_ties_even() as u8
    }
}

/// tipWeight (paint/dab.ts): how much a round tip covers a point d pixels from its middle.
fn tip_weight(d: f64, radius: f64, hardness: f64) -> f64 {
    if radius <= 0.5 {
        return if d <= 0.5 { 1.0 } else { 0.0 };
    }
    if d >= radius {
        return 0.0;
    }
    let core = radius * js::min(1.0, js::max(0.0, hardness / 100.0));
    if d <= core {
        return 1.0;
    }
    let t = (d - core) / (radius - core);
    1.0 - t * t * (3.0 - 2.0 * t)
}

/// forDab's box inside a w × h picture, inclusive; None when it covers nothing.
fn dab_box(w: usize, h: usize, cx: f64, cy: f64, size: f64) -> Option<(i64, i64, i64, i64)> {
    let radius = js::max(0.5, size / 2.0);
    let x0 = js::max(0.0, (cx - radius).floor());
    let y0 = js::max(0.0, (cy - radius).floor());
    let x1 = js::min(w as f64 - 1.0, (cx + radius).ceil());
    let y1 = js::min(h as f64 - 1.0, (cy + radius).ceil());
    if x1 < x0 || y1 < y0 {
        return None;
    }
    Some((x0 as i64, y0 as i64, x1 as i64, y1 as i64))
}

/// A window of the picture: its top-left (ox, oy) and its width; the pixel (x, y) is at (y - oy) * ww + (x - ox).
struct Win {
    ox: i64,
    oy: i64,
    ww: usize,
}

impl Win {
    fn at(&self, x: i64, y: i64) -> usize {
        ((y - self.oy) as usize) * self.ww + (x - self.ox) as usize
    }
}

/// forDab: calls `f(window index, weight, x, y)` for each pixel the tip covers inside the picture and the mask.
#[allow(clippy::too_many_arguments)]
fn for_dab(pw: usize, ph: usize, win: &Win, cx: f64, cy: f64, size: f64, hardness: f64, mask: Option<&[u8]>, mut f: impl FnMut(usize, f64, i64, i64)) {
    let Some((x0, y0, x1, y1)) = dab_box(pw, ph, cx, cy, size) else {
        return;
    };
    let radius = js::max(0.5, size / 2.0);
    for y in y0..=y1 {
        for x in x0..=x1 {
            let mut w = tip_weight(js::hypot2(x as f64 + 0.5 - cx, y as f64 + 0.5 - cy), radius, hardness);
            if w <= 0.0 {
                continue;
            }
            let wi = win.at(x, y);
            if let Some(m) = mask {
                w *= m[wi] as f64 / 255.0;
                if w <= 0.0 {
                    continue;
                }
            }
            f(wi, w, x, y);
        }
    }
}

/// Spot Healing Brush and Remove's dab: the spot is marked in the hole (its strongest coverage) and tinted darker.
fn spot_dab(raster: &mut [u8], before: &[u8], hole: &mut [u8], mask: Option<&[u8]>, win: &Win, pw: usize, ph: usize, cx: f64, cy: f64, size: f64, hardness: f64) {
    for_dab(pw, ph, win, cx, cy, size, hardness, mask, |wi, w, _x, _y| {
        let c = js::max(hole[wi] as f64, js::round(w * 255.0)) as u8;
        hole[wi] = c;
        // the spot shows through a dark tint while it is painted
        let k = 1.0 - 0.5 * (c as f64 / 255.0);
        let i = wi * 4;
        raster[i] = clamp8(before[i] as f64 * k);
        raster[i + 1] = clamp8(before[i + 1] as f64 * k);
        raster[i + 2] = clamp8(before[i + 2] as f64 * k);
        raster[i + 3] = before[i + 3];
    });
}

/// The Healing Brush's dab: the colour under it moves towards the picture (dx, dy) away, read from `before` with its
/// edges repeated, by the strongest coverage so far.
#[allow(clippy::too_many_arguments)]
fn heal_dab(raster: &mut [u8], before: &[u8], hole: &mut [u8], mask: Option<&[u8]>, win: &Win, pw: usize, ph: usize, cx: f64, cy: f64, size: f64, hardness: f64, dx: f64, dy: f64) {
    let wf = pw as f64;
    let hf = ph as f64;
    for_dab(pw, ph, win, cx, cy, size, hardness, mask, |wi, cov, x, y| {
        let c = js::max(hole[wi] as f64, js::round(cov * 255.0)) as u8;
        hole[wi] = c;
        let sx = js::min(wf - 1.0, js::max(0.0, js::round(x as f64 + dx)));
        let sy = js::min(hf - 1.0, js::max(0.0, js::round(y as f64 + dy)));
        let s = win.at(sx as i64, sy as i64) * 4;
        let t = c as f64 / 255.0;
        let i = wi * 4;
        for k in 0..3 {
            let b = before[i + k] as f64;
            raster[i + k] = clamp8(b + (before[s + k] as f64 - b) * t);
        }
        raster[i + 3] = before[i + 3];
    });
}

/// Red Eye's click: the red pupil round (x, y) is found, its pixels joined to it selected within the pupil size, the
/// edge softened, and the colour blended. Changes `raster` in place; returns the box changed, if any.
#[allow(clippy::too_many_arguments)]
fn red_eye(before: &[u8], raster: &mut [u8], mask: Option<&[u8]>, w: usize, h: usize, x: f64, y: f64, pupil: f64, darken: f64) -> Option<[f64; 4]> {
    let cx = x.floor();
    let cy = y.floor();
    if cx < 0.0 || cy < 0.0 || cx >= w as f64 || cy >= h as f64 {
        return None;
    }
    let (cxi, cyi) = (cx as i64, cy as i64);
    let wi = w as i64;
    let hi = h as i64;
    let reach = js::max(3.0, 0.05 * js::min(w as f64, h as f64));
    let is_red = |p: usize| -> bool {
        let i = p * 4;
        before[i] >= 40 && before[i] as f64 > 1.5 * js::max(before[i + 1] as f64, before[i + 2] as f64)
    };
    // the red pixel to start from: the click, or the nearest red one within reach
    let mut seed: i64 = -1;
    let mut k: i64 = 0;
    while (k as f64) <= reach && seed < 0 {
        let mut yy = cyi - k;
        while yy <= cyi + k && seed < 0 {
            for xx in (cxi - k)..=(cxi + k) {
                if xx < 0 || yy < 0 || xx >= wi || yy >= hi {
                    continue;
                }
                if js::hypot2(xx as f64 - cx, yy as f64 - cy) > reach || !is_red((yy * wi + xx) as usize) {
                    continue;
                }
                seed = yy * wi + xx;
                break;
            }
            yy += 1;
        }
        k += 1;
    }
    if seed < 0 {
        return None;
    }
    // the red pixels joined to the seed (four ways), within reach of the click
    let ok = |p: usize| -> bool { is_red(p) && js::hypot2((p % w) as f64 - cx, (p / w) as f64 - cy) <= reach };
    let mut region = vec![false; w * h];
    let mut stack = vec![seed as usize];
    region[seed as usize] = true;
    while let Some(p) = stack.pop() {
        let px = p % w;
        let py = p / w;
        let cand = [
            if px > 0 { Some(p - 1) } else { None },
            if px + 1 < w { Some(p + 1) } else { None },
            if py > 0 { Some(p - w) } else { None },
            if py + 1 < h { Some(p + w) } else { None },
        ];
        for q in cand.into_iter().flatten() {
            if region[q] || !ok(q) {
                continue;
            }
            region[q] = true;
            stack.push(q);
        }
    }
    let limit = (reach * pupil) / 50.0;
    let mut m = vec![0u8; w * h];
    let (mut x0, mut y0, mut x1, mut y1) = (w, h, -1i64, -1i64);
    for p in 0..w * h {
        if !region[p] || js::hypot2((p % w) as f64 - cx, (p / w) as f64 - cy) > limit {
            continue;
        }
        m[p] = 255;
        let px = p % w;
        let py = p / w;
        x0 = x0.min(px);
        y0 = y0.min(py);
        x1 = x1.max(px as i64);
        y1 = y1.max(py as i64);
    }
    if x1 < 0 {
        return None;
    }
    crate::flood::soften(&mut m, w, h);
    let dk = darken / 100.0;
    for p in 0..w * h {
        if m[p] == 0 {
            continue;
        }
        let mut cov = m[p] as f64 / 255.0;
        if let Some(mk) = mask {
            cov *= mk[p] as f64 / 255.0;
        }
        let i = p * 4;
        let red = before[i] as f64;
        let green = before[i + 1] as f64;
        let blue = before[i + 2] as f64;
        let target = ((green + blue) / 2.0) * (1.0 - dk);
        raster[i] = clamp8(before[i] as f64 + (target - red) * cov);
        raster[i + 1] = clamp8(before[i + 1] as f64 + (green * (1.0 - dk) - green) * cov);
        raster[i + 2] = clamp8(before[i + 2] as f64 + (blue * (1.0 - dk) - blue) * cov);
        raster[i + 3] = before[i + 3];
    }
    let (x0, y0) = (x0 as f64, y0 as f64);
    Some([x0, y0, x1 as f64 - x0 + 1.0, y1 as f64 - y0 + 1.0])
}

/// movedMask (retouchHeal.ts): the mask moved by (ox, oy) whole pixels.
fn moved_mask(m: &[u8], w: usize, h: usize, ox: i64, oy: i64) -> Vec<u8> {
    let mut out = vec![0u8; w * h];
    for y in 0..h as i64 {
        let sy = y - oy;
        if sy < 0 || sy >= h as i64 {
            continue;
        }
        for x in 0..w as i64 {
            let sx = x - ox;
            if sx < 0 || sx >= w as i64 {
                continue;
            }
            out[y as usize * w + x as usize] = m[sy as usize * w + sx as usize];
        }
    }
    out
}

/// shiftedEdge (retouchHeal.ts): the picture moved by (ox, oy), the edges repeated.
fn shifted_edge(r: &[u8], w: usize, h: usize, ox: i64, oy: i64) -> Vec<u8> {
    let mut out = vec![0u8; r.len()];
    for y in 0..h as i64 {
        let sy = (y + oy).clamp(0, h as i64 - 1) as usize;
        for x in 0..w as i64 {
            let sx = (x + ox).clamp(0, w as i64 - 1) as usize;
            let s = (sy * w + sx) * 4;
            let i = (y as usize * w + x as usize) * 4;
            out[i..i + 4].copy_from_slice(&r[s..s + 4]);
        }
    }
    out
}

fn bytes_of(v: &Value) -> Result<&[u8], String> {
    match v {
        Value::Bytes(b) => Ok(b),
        _ => Err("a Uint8Array was expected".into()),
    }
}

fn num(v: &Value) -> f64 {
    v.as_f64().unwrap_or(f64::NAN)
}

pub fn call(own: u32, input: Value) -> Result<Value, String> {
    let a = |i: usize| num(input.at(i));
    match own {
        1 | 2 => {
            let ww = a(4) as usize;
            let wh = a(5) as usize;
            let win = Win { ox: a(6) as i64, oy: a(7) as i64, ww };
            let (pw, ph) = (a(8) as usize, a(9) as usize);
            let n = ww * wh;
            let has_mask = a(16) != 0.0;
            let mut raster = bytes_of(input.at(0))?.to_vec();
            let before = bytes_of(input.at(1))?;
            let mut hole = bytes_of(input.at(2))?.to_vec();
            let mask_bytes = bytes_of(input.at(3))?;
            if raster.len() != n * 4 || before.len() != n * 4 || hole.len() != n || (has_mask && mask_bytes.len() != n) {
                return Err("retouch: a window's size differs from its width and height".into());
            }
            let mask = if has_mask { Some(mask_bytes) } else { None };
            if own == 1 {
                spot_dab(&mut raster, before, &mut hole, mask, &win, pw, ph, a(10), a(11), a(12), a(13));
            } else {
                heal_dab(&mut raster, before, &mut hole, mask, &win, pw, ph, a(10), a(11), a(12), a(13), a(14), a(15));
            }
            raster.extend_from_slice(&hole);
            Ok(Value::Bytes(raster))
        }
        3 => {
            let before = bytes_of(input.at(0))?;
            let mut raster = bytes_of(input.at(1))?.to_vec();
            let (w, h) = (a(3) as usize, a(4) as usize);
            let has_mask = a(9) != 0.0;
            let mask_bytes = bytes_of(input.at(2))?;
            if before.len() != w * h * 4 || raster.len() != before.len() || (has_mask && mask_bytes.len() != w * h) {
                return Err("redEye: the picture's size differs from its width and height".into());
            }
            let mask = if has_mask { Some(mask_bytes) } else { None };
            let box_ = red_eye(before, &mut raster, mask, w, h, a(5), a(6), a(7), a(8));
            let nums = match box_ {
                Some(b) => vec![b[0], b[1], b[2], b[3]],
                None => Vec::new(),
            };
            Ok(Value::obj().set("bytes", Value::Bytes(raster)).set("box", Value::Nums(nums)).into())
        }
        4 => {
            let m = bytes_of(input.at(0))?;
            let (w, h) = (a(1) as usize, a(2) as usize);
            if m.len() != w * h {
                return Err("movedMask: the mask's size differs from its width and height".into());
            }
            Ok(Value::Bytes(moved_mask(m, w, h, a(3) as i64, a(4) as i64)))
        }
        5 => {
            let r = bytes_of(input.at(0))?;
            let (w, h) = (a(1) as usize, a(2) as usize);
            if r.len() != w * h * 4 {
                return Err("shiftedEdge: the picture's size differs from its width and height".into());
            }
            Ok(Value::Bytes(shifted_edge(r, w, h, a(3) as i64, a(4) as i64)))
        }
        _ => Err(format!("no operation {own} in retouch")),
    }
}
