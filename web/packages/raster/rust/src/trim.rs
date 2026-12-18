//! Two pixel scans from the raster package, step for step: imageMath.ts's trimRect (the rows and columns of background
//! cut from each side asked for) and types.ts's maskBounds (the smallest box holding every pixel of a mask above 0).
//! Module 9, operations 908 and 909 (lib.rs routes module 9 here for operation 8). Each answer is a list of numbers,
//! its first a flag: trimRect gives [1, x, y, w, h] for a rectangle and [0] when everything is background;
//! maskBounds gives [1, x, y, w, h] or [0].

use rodeo_format::Value;

/// trimRect: `based` 0 is transparent (alpha 0 is background), 1 the colour of the top-left pixel, 2 the bottom-right's.
/// The sides are asked for in the order top, bottom, left, right, each as far as it goes (a side not asked for stays 0).
pub fn trim_rect(d: &[u8], w: usize, h: usize, based: u32, top: bool, bottom: bool, left: bool, right: bool) -> Option<[usize; 4]> {
    let at = |x: usize, y: usize| (y * w + x) * 4;
    let reference = match based {
        1 => Some(at(0, 0)),
        2 => Some(at(w - 1, h - 1)),
        _ => None,
    };
    let is_bg = |x: usize, y: usize| {
        let o = at(x, y);
        match reference {
            None => d[o + 3] == 0,
            Some(r) => d[o] == d[r] && d[o + 1] == d[r + 1] && d[o + 2] == d[r + 2] && d[o + 3] == d[r + 3],
        }
    };
    let row_bg = |y: usize| (0..w).all(|x| is_bg(x, y));
    let col_bg = |x: usize| (0..h).all(|y| is_bg(x, y));
    let (mut t, mut b, mut l, mut r) = (0usize, 0usize, 0usize, 0usize);
    if top {
        while t < h && row_bg(t) {
            t += 1;
        }
    }
    if bottom {
        while b < h - t && row_bg(h - 1 - b) {
            b += 1;
        }
    }
    if left {
        while l < w && col_bg(l) {
            l += 1;
        }
    }
    if right {
        while r < w - l && col_bg(w - 1 - r) {
            r += 1;
        }
    }
    let ww = w as i64 - l as i64 - r as i64;
    let hh = h as i64 - t as i64 - b as i64;
    if ww <= 0 || hh <= 0 {
        return None;
    }
    Some([l, t, ww as usize, hh as usize])
}

/// maskBounds: the smallest box holding every byte of the w × h mask above 0, or None when nothing is selected.
pub fn mask_bounds(m: &[u8], w: usize, h: usize) -> Option<[usize; 4]> {
    let (mut x0, mut y0) = (w, h);
    let (mut x1, mut y1): (Option<usize>, Option<usize>) = (None, None);
    for y in 0..h {
        for x in 0..w {
            if m[y * w + x] == 0 {
                continue;
            }
            x0 = x0.min(x);
            y0 = y0.min(y);
            x1 = Some(x1.map_or(x, |v: usize| v.max(x)));
            y1 = Some(y1.map_or(y, |v: usize| v.max(y)));
        }
    }
    match (x1, y1) {
        (Some(x1), Some(y1)) => Some([x0, y0, x1 - x0 + 1, y1 - y0 + 1]),
        _ => None,
    }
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

fn flagged(found: Option<[usize; 4]>) -> Value {
    match found {
        Some([x, y, w, h]) => Value::F64s(vec![1.0, x as f64, y as f64, w as f64, h as f64]),
        None => Value::F64s(vec![0.0]),
    }
}

pub fn call(own: u32, input: Value) -> Result<Value, String> {
    let w = num(input.at(1)) as usize;
    let h = num(input.at(2)) as usize;
    let flag = |i: usize| matches!(input.at(i), Value::Bool(true));
    match own {
        8 => Ok(flagged(trim_rect(
            bytes_of(input.at(0))?,
            w,
            h,
            num(input.at(3)) as u32,
            flag(4),
            flag(5),
            flag(6),
            flag(7),
        ))),
        9 => Ok(flagged(mask_bounds(bytes_of(input.at(0))?, w, h))),
        _ => Err(format!("no operation {own} in trim")),
    }
}
