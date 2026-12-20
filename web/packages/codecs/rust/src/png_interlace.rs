//! ../../src/pngInterlace.ts in Rust, step for step: the Adam7 pass table, the Paeth predictor, unfilterRows (the five
//! row filters undone, PNG 9.2 to 9.4) and adam7Rows (the seven passes put back in place, PNG 8.2). png.rs decodes and
//! encodes with them; their operations are png.rs's (903 unfilterRows, 904 adam7Rows).

/// The starting column, starting row, column step and row step of each of a PNG's seven Adam7 passes (PNG 8.2).
pub const ADAM7: [[u64; 4]; 7] = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]];

/// The Paeth predictor (PNG 9.4): the one of a, b and c nearest to a + b - c, ties in that order.
pub fn paeth(a: i32, b: i32, c: i32) -> i32 {
    let p = a + b - c;
    let pa = (p - a).abs();
    let pb = (p - b).abs();
    let pc = (p - c).abs();
    if pa <= pb && pa <= pc {
        a
    } else if pb <= pc {
        b
    } else {
        c
    }
}

/// The bytes of a non-interlaced image's rows, with each row's filter undone. `raw` holds, for each row, its filter byte
/// and then its bytes; the result is the rows' bytes alone, `stride` to a row. Errors for a filter byte it does not know.
/// `channels` and `depth` are a PNG's (1 to 4 channels, depth 1 to 16): png.rs checks them before calling.
pub fn unfilter_rows(raw: &[u8], width: usize, height: usize, channels: usize, depth: usize) -> Result<Vec<u8>, String> {
    let (w, h, c, d) = (width as u64, height as u64, channels as u64, depth as u64);
    let stride = (w * c * d).div_ceil(8);
    let bpp = (c * d).div_ceil(8).max(1);
    if (raw.len() as u128) < (stride as u128 + 1) * h as u128 {
        return Err("the PNG's pixels are short".to_string());
    }
    let stride = stride as usize;
    let bpp = bpp as usize;
    let mut out = vec![0u8; stride * height];
    for y in 0..height {
        let f = raw[y * (stride + 1)];
        if f > 4 {
            return Err("a PNG row has a bad filter".to_string());
        }
        let src = y * (stride + 1) + 1;
        let at = y * stride;
        for x in 0..stride {
            let v = raw[src + x];
            let left = if x >= bpp { out[at + x - bpp] } else { 0 };
            let up = if y > 0 { out[at - stride + x] } else { 0 };
            let corner = if x >= bpp && y > 0 { out[at - stride + x - bpp] } else { 0 };
            out[at + x] = match f {
                0 => v,
                1 => v.wrapping_add(left),
                2 => v.wrapping_add(up),
                3 => v.wrapping_add(((left as u32 + up as u32) >> 1) as u8),
                _ => v.wrapping_add(paeth(left as i32, up as i32, corner as i32) as u8),
            };
        }
    }
    Ok(out)
}

/// The rows of an Adam7 interlaced image, as the rows of a whole image: each pass is its own filtered rows (a pass with
/// no pixels has none, and is skipped), and each pixel goes back to its place in the picture. The result has the layout
/// unfilter_rows gives a whole image: `stride` bytes to a row, with the samples packed as the PNG packs them.
pub fn adam7_rows(raw: &[u8], width: usize, height: usize, channels: usize, depth: usize) -> Result<Vec<u8>, String> {
    let (w, h) = (width as u64, height as u64);
    let bits = (channels * depth) as u64;
    let stride = (w * bits).div_ceil(8);
    let total = stride as u128 * h as u128;
    // a picture this size is not allocated here: the TypeScript decides (it may throw its own error)
    assert!(total < 1u128 << 32, "too large");
    let mut out = vec![0u8; total as usize];
    let stride = stride as usize;
    let mut at: usize = 0;
    for [x0, y0, dx, dy] in ADAM7 {
        let pw = if w > x0 { (w - x0).div_ceil(dx) } else { 0 };
        let ph = if h > y0 { (h - y0).div_ceil(dy) } else { 0 };
        if pw == 0 || ph == 0 {
            continue;
        }
        let pstride = (pw * bits).div_ceil(8);
        let need = (pstride as u128 + 1) * ph as u128;
        if at as u128 + need > raw.len() as u128 {
            return Err("the PNG's pixels are short".to_string());
        }
        let need = need as usize;
        let rows = unfilter_rows(&raw[at..at + need], pw as usize, ph as usize, channels, depth)?;
        at += need;
        let pstride = pstride as usize;
        for j in 0..ph as usize {
            let line = &rows[j * pstride..(j + 1) * pstride];
            let y = (y0 + j as u64 * dy) as usize;
            for i in 0..pw as usize {
                let x = x0 as usize + i * dx as usize;
                if depth < 8 {
                    // a sample below 8 bits: its bits go to their place in the row, high bits first
                    let per = 8 / depth;
                    let byte = line.get(i / per).copied().unwrap_or(0) as u32;
                    let v = (byte >> (8 - depth * ((i % per) + 1))) & ((1u32 << depth) - 1);
                    out[y * stride + x / per] |= (v << (8 - depth * ((x % per) + 1))) as u8;
                } else {
                    let bytes = depth * channels / 8;
                    for k in 0..bytes {
                        out[y * stride + x * bytes + k] = line.get(i * bytes + k).copied().unwrap_or(0);
                    }
                }
            }
        }
    }
    Ok(out)
}
