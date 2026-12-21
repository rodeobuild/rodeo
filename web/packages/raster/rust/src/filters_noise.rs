//! ../../src/filters/noise.ts, step for step: the Noise menu's whole-picture passes (module 31). Operations (op % 100).
//! Pictures are straight RGBA bytes; the answer is RGBA bytes written with the Uint8ClampedArray rules (NaN and below to
//! 0, above 255 to 255, halves to the even whole number). Where the TypeScript writes only some of a picture's bytes
//! (Dust & Scratches, Despeckle, Add Noise, Reduce Noise leave alpha alone), the destination's bytes come in first:
//!   1 medianPicture(rgba, w, h, r)                  Median: the median of each channel over the (2r+1)² square.
//!   2 despeckle(dst, rgba, w, h)                    Despeckle: a speck (more than 40 from its 3 × 3 median) takes it.
//!   3 dustPicture(dst, rgba, w, h, r, threshold)    Dust & Scratches: a pixel off its median by more than threshold.
//!   4 addNoise(dst, rgba, w, h, amount, gaussian, mono)  Add Noise: hash noise from the pixel position, fixed seeds.
//!   5 reduceNoise(dst, rgba, w, h, strength, preserve, colour, sharpen) Reduce Noise: bilateral brightness, chroma mix.
//! The Float32Array buffers of Reduce Noise are kept as f32 (each store rounds), sums are f64.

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

/// clamp255 (filters/convolve.ts): v < 0 ? 0 : v > 255 ? 255 : v (NaN stays NaN).
fn clamp255(v: f64) -> f64 {
    if v < 0.0 {
        0.0
    } else if v > 255.0 {
        255.0
    } else {
        v
    }
}

/// hash01 (filters/convolve.ts): a number in [0, 1) from a pixel position and a seed, Math.imul and all.
fn hash01(x: f64, y: f64, seed: f64) -> f64 {
    let xi = js::to_int32(x);
    let yi = js::to_int32(y);
    let si = js::to_int32(seed);
    let mut h = xi
        .wrapping_mul(374761393)
        .wrapping_add(yi.wrapping_mul(668265263))
        .wrapping_add(si.wrapping_mul(1442695041));
    h = (h ^ ((h as u32) >> 13) as i32).wrapping_mul(1274126177);
    h ^= ((h as u32) >> 16) as i32;
    (h as u32) as f64 / 4294967296.0
}

/// gauss01 (filters/convolve.ts): a standard normal number from a position and a seed (Box–Muller over two hashes).
fn gauss01(x: f64, y: f64, seed: f64) -> f64 {
    let u1 = js::max(1e-9, hash01(x, y, seed));
    let u2 = hash01(x, y, seed + 101.0);
    (-2.0 * js::log(u1)).sqrt() * js::cos(2.0 * std::f64::consts::PI * u2)
}

/// The sliding histogram of medianPicture: per channel, 256 counts, the rank's value m and the count below it.
struct Window {
    hist: Vec<i32>,
    m: [i32; 4],
    below: [i32; 4],
    rank: f64,
}

impl Window {
    fn rebalance(&mut self, c: usize) {
        let base = c * 256;
        while self.m[c] < 255 && ((self.below[c] + self.hist[base + self.m[c] as usize]) as f64) <= self.rank {
            self.below[c] += self.hist[base + self.m[c] as usize];
            self.m[c] += 1;
        }
        while (self.below[c] as f64) > self.rank {
            self.m[c] -= 1;
            self.below[c] -= self.hist[base + self.m[c] as usize];
        }
    }

    /// change(col, y, delta): the column's pixels in the window's rows enter (delta 1) or leave (delta -1).
    fn change(&mut self, s: &[u8], w: usize, h: usize, col: f64, y: f64, r: f64, delta: i32) {
        let mut i = -r;
        while i <= r {
            let row = js::min(h as f64 - 1.0, js::max(0.0, y + i));
            let p = (row as usize * w + col as usize) * 4;
            for c in 0..4 {
                let v = s[p + c] as usize;
                self.hist[c * 256 + v] += delta;
                if (v as i32) < self.m[c] {
                    self.below[c] += delta;
                }
            }
            i += 1.0;
        }
    }
}

/// medianPicture (noise.ts): the median of each channel (alpha too) over the (2r+1)² square round every pixel, edges
/// repeated, as the picture's bytes.
pub fn median_picture(s: &[u8], w: usize, h: usize, r: f64) -> Vec<u8> {
    let count = (2.0 * r + 1.0) * (2.0 * r + 1.0);
    let rank = (count - 1.0) / 2.0;
    let mut win = Window { hist: vec![0i32; 256 * 4], m: [0; 4], below: [0; 4], rank };
    let mut out = vec![0u8; s.len()];
    let wf = w as f64;
    for y in 0..h {
        let yf = y as f64;
        win.hist.iter_mut().for_each(|v| *v = 0);
        win.m = [0; 4];
        win.below = [0; 4];
        let mut j = -r;
        while j <= r {
            let col = js::min(wf - 1.0, js::max(0.0, j));
            win.change(s, w, h, col, yf, r, 1);
            j += 1.0;
        }
        for c in 0..4 {
            win.rebalance(c);
        }
        for x in 0..w {
            let xf = x as f64;
            if x > 0 {
                let leave = js::max(0.0, xf - 1.0 - r);
                let enter = js::min(wf - 1.0, xf + r);
                win.change(s, w, h, leave, yf, r, -1);
                win.change(s, w, h, enter, yf, r, 1);
                for c in 0..4 {
                    win.rebalance(c);
                }
            }
            let o = (y * w + x) * 4;
            for c in 0..4 {
                out[o + c] = clamp8(win.m[c] as f64);
            }
        }
    }
    out
}

/// despeckle (noise.ts): a pixel whose colour differs from its 3 × 3 median by more than 40 takes the median.
pub fn despeckle(dst: &[u8], s: &[u8], w: usize, h: usize) -> Vec<u8> {
    let med = median_picture(s, w, h, 1.0);
    let mut d = dst.to_vec();
    for i in (0..s.len()).step_by(4) {
        let diff = js::max(
            js::max((s[i] as f64 - med[i] as f64).abs(), (s[i + 1] as f64 - med[i + 1] as f64).abs()),
            (s[i + 2] as f64 - med[i + 2] as f64).abs(),
        );
        if diff <= 40.0 {
            continue;
        }
        d[i] = med[i];
        d[i + 1] = med[i + 1];
        d[i + 2] = med[i + 2];
    }
    d
}

/// dustPicture (noise.ts): a pixel whose colour differs from its median by more than `t` takes the median.
pub fn dust_picture(dst: &[u8], s: &[u8], w: usize, h: usize, r: f64, t: f64) -> Vec<u8> {
    let med = median_picture(s, w, h, r);
    let mut d = dst.to_vec();
    for i in (0..s.len()).step_by(4) {
        let diff = js::max(
            js::max((s[i] as f64 - med[i] as f64).abs(), (s[i + 1] as f64 - med[i + 1] as f64).abs()),
            (s[i + 2] as f64 - med[i + 2] as f64).abs(),
        );
        if !(diff > t) {
            continue;
        }
        d[i] = med[i];
        d[i + 1] = med[i + 1];
        d[i + 2] = med[i + 2];
    }
    d
}

/// addNoise (noise.ts): random specks of `amount` percent (uniform, or Gaussian with half the amplitude), one shared
/// across the colour when `mono`; alpha is left as the destination has it.
pub fn add_noise(dst: &[u8], s: &[u8], w: usize, amount: f64, gaussian: bool, mono: bool) -> Vec<u8> {
    let amp = (amount / 100.0) * 255.0;
    let draw = |x: f64, y: f64, c: f64| -> f64 {
        if gaussian {
            gauss01(x, y, 7.0 + c * 1009.0) * amp * 0.5
        } else {
            (hash01(x, y, 7.0 + c * 1009.0) * 2.0 - 1.0) * amp
        }
    };
    let mut d = dst.to_vec();
    let wf = w as f64;
    for p in 0..s.len() / 4 {
        let i = p * 4;
        let x = (p % w) as f64;
        let y = ((p as f64) / wf).floor();
        let shared = if mono { draw(x, y, 0.0) } else { 0.0 };
        for c in 0..3 {
            let n = if mono { shared } else { draw(x, y, c as f64) };
            d[i + c] = clamp8(clamp255(s[i + c] as f64 + n));
        }
    }
    d
}

/// reduceNoise (noise.ts): a 5 × 5 bilateral on brightness (Float32 storage), a 3 × 3 chroma average mixed in by
/// `colour`, and a little sharpening back. Alpha is left as the destination has it.
pub fn reduce_noise(dst: &[u8], s: &[u8], w: usize, h: usize, strength: f64, preserve: f64, colour: f64, sharpen: f64) -> Vec<u8> {
    let n = w * h;
    let mut yy_ = vec![0f32; n];
    let mut cb_ = vec![0f32; n];
    let mut cr_ = vec![0f32; n];
    for p in 0..n {
        let i = p * 4;
        let r = s[i] as f64;
        let g = s[i + 1] as f64;
        let b = s[i + 2] as f64;
        yy_[p] = (0.299 * r + 0.587 * g + 0.114 * b) as f32;
        cb_[p] = (-0.1687 * r - 0.3313 * g + 0.5 * b) as f32;
        cr_[p] = (0.5 * r - 0.4187 * g - 0.0813 * b) as f32;
    }
    let keep = 1.0 - preserve / 200.0;
    let colour = colour / 100.0;
    let sharpen = sharpen / 100.0;
    let sigma_r = 2.0 + strength * 4.0;
    let wm = w as f64 - 1.0;
    let hm = h as f64 - 1.0;
    // the spatial weights depend on the offset alone: the 25 of them are worked out once, in the TypeScript's order
    // (j outer, i inner), and each pixel's range weight multiplies its one
    let mut spatial = [0f64; 25];
    for j in -2i32..=2 {
        for i in -2i32..=2 {
            spatial[((j + 2) * 5 + (i + 2)) as usize] = js::exp(-((i * i + j * j) as f64) / 8.0);
        }
    }
    // the clamped columns of each x and column offset (5 per x), and the rows of the window's five lines for each y
    let mut xi = vec![0usize; w * 5];
    for x in 0..w {
        for ii in 0..5 {
            xi[x * 5 + ii] = js::min(wm, js::max(0.0, x as f64 + (ii as f64 - 2.0))) as usize;
        }
    }
    let mut ys = vec![0f32; n];
    let mut rows = [0usize; 5];
    for y in 0..h {
        for jj in 0..5 {
            rows[jj] = js::min(hm, js::max(0.0, y as f64 + (jj as f64 - 2.0))) as usize * w;
        }
        for x in 0..w {
            let c = y * w + x;
            let yc = yy_[c] as f64;
            let mut acc = 0f64;
            let mut wsum = 0f64;
            for jj in 0..5 {
                let row = rows[jj];
                for ii in 0..5 {
                    let q = row + xi[x * 5 + ii];
                    let yq = yy_[q] as f64;
                    let dy = yq - yc;
                    let wt = js::exp(-(dy * dy) / (2.0 * sigma_r * sigma_r)) * spatial[jj * 5 + ii];
                    acc += yq * wt;
                    wsum += wt;
                }
            }
            ys[c] = (acc / wsum) as f32;
        }
    }
    let boxed = |arr: &[f32], x: usize, y: usize| -> f64 {
        let mut acc = 0f64;
        for j in -1i32..=1 {
            for i in -1i32..=1 {
                let row = js::min(hm, js::max(0.0, y as f64 + j as f64)) as usize;
                let col = js::min(wm, js::max(0.0, x as f64 + i as f64)) as usize;
                acc += arr[row * w + col] as f64;
            }
        }
        acc / 9.0
    };
    let mix_y = (strength / 10.0) * keep;
    let mut ybase = vec![0f32; n];
    for c in 0..n {
        ybase[c] = (yy_[c] as f64 + mix_y * (ys[c] as f64 - yy_[c] as f64)) as f32;
    }
    let mut ysharp = vec![0f32; n];
    for y in 0..h {
        for x in 0..w {
            let c = y * w + x;
            let detail = ybase[c] as f64 - boxed(&ybase, x, y);
            ysharp[c] = (ybase[c] as f64 + sharpen * detail) as f32;
        }
    }
    let mut d = dst.to_vec();
    for p in 0..n {
        let x = p % w;
        let y = p / w;
        let cb = cb_[p] as f64 + colour * (boxed(&cb_, x, y) - cb_[p] as f64);
        let cr = cr_[p] as f64 + colour * (boxed(&cr_, x, y) - cr_[p] as f64);
        let yv = ysharp[p] as f64;
        let i = p * 4;
        d[i] = clamp8(clamp255(yv + 1.402 * cr));
        d[i + 1] = clamp8(clamp255(yv - 0.344136 * cb - 0.714136 * cr));
        d[i + 2] = clamp8(clamp255(yv + 1.772 * cb));
    }
    d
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
    let (dst_v, src_v) = if own == 1 { (None, input.at(0)) } else { (Some(input.at(0)), input.at(1)) };
    let base = if own == 1 { 0 } else { 1 };
    let s = bytes_of(src_v)?;
    let w = num(input.at(base + 1)) as usize;
    let h = num(input.at(base + 2)) as usize;
    if s.len() != w * h * 4 {
        return Err("noise: the picture's size differs from its width and height".into());
    }
    let dst = match dst_v {
        Some(v) => {
            let d = bytes_of(v)?;
            if d.len() != s.len() {
                return Err("noise: the destination's size differs from the picture".into());
            }
            d
        }
        None => s,
    };
    match own {
        1 => Ok(Value::Bytes(median_picture(s, w, h, num(input.at(3))))),
        2 => Ok(Value::Bytes(despeckle(dst, s, w, h))),
        3 => Ok(Value::Bytes(dust_picture(dst, s, w, h, num(input.at(4)), num(input.at(5))))),
        4 => Ok(Value::Bytes(add_noise(dst, s, w, num(input.at(4)), num(input.at(5)) != 0.0, num(input.at(6)) != 0.0))),
        5 => Ok(Value::Bytes(reduce_noise(
            dst,
            s,
            w,
            h,
            num(input.at(4)),
            num(input.at(5)),
            num(input.at(6)),
            num(input.at(7)),
        ))),
        _ => Err(format!("no operation {own} in noise")),
    }
}
