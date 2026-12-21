//! quantise (op 12): the picture's colours cut down to a palette by median cut, step for step as ../src/quantise.ts's
//! quantiseTs (pngQuantise.ts's quantise). The colours are told apart by a key (5 bits each of red, green and blue, 4 of
//! alpha); the entries are numbered in the order their keys first appear, which is the order the TypeScript's Map gives
//! and the order the boxes start in, so the palette comes out the same. The key Map is a table of 2^19 indices here.

use rodeo_format::{js, wasm::to_typescript, Obj, Value};
use std::cmp::Ordering;

/// Keys are below 2^19: 5 bits of red at 14, green at 9, blue at 4, and 4 bits of alpha.
const KEY_SPACE: usize = 1 << 19;
const NONE: u32 = u32::MAX;

/// keyOf: what a colour is told apart by (0 for a clear pixel, whatever its colour; nonzero alpha never reads as 0).
fn key_of(r: u32, g: u32, b: u32, a: u32) -> usize {
    if a == 0 {
        return 0;
    }
    (((r >> 3) << 14) | ((g >> 3) << 9) | ((b >> 3) << 4) | (a >> 4).max(1)) as usize
}

/// The palette (four bytes a colour, red, green, blue, alpha) and one palette index a pixel.
pub struct Indexed {
    pub palette: Vec<u8>,
    pub indices: Vec<u8>,
}

/// quantise: the picture's colours cut down to at most `max` (median cut), fully clear pixels staying one exact clear colour.
pub fn quantise(rgba: &[u8], width: usize, height: usize, max: f64) -> Indexed {
    let n = width * height;
    // one entry for each distinct key, with the sums of its colours so the palette gets true averages
    let mut entry_of = vec![NONE; KEY_SPACE];
    let mut count: Vec<f64> = Vec::new();
    let mut sum: [Vec<f64>; 4] = [Vec::new(), Vec::new(), Vec::new(), Vec::new()];
    let mut pixel_entry: Vec<u32> = vec![0; n];
    for (i, px) in rgba[..n * 4].chunks_exact(4).enumerate() {
        let (r, g, b, a) = (px[0] as u32, px[1] as u32, px[2] as u32, px[3] as u32);
        let k = key_of(r, g, b, a);
        let mut e = entry_of[k];
        if e == NONE {
            e = count.len() as u32;
            entry_of[k] = e;
            count.push(0.0);
            for s in sum.iter_mut() {
                s.push(0.0);
            }
        }
        let e = e as usize;
        count[e] += 1.0;
        if a != 0 {
            sum[0][e] += r as f64;
            sum[1][e] += g as f64;
            sum[2][e] += b as f64;
            sum[3][e] += a as f64;
        }
        pixel_entry[i] = e as u32;
    }
    let clear: Option<usize> = if entry_of[0] == NONE { None } else { Some(entry_of[0] as usize) };
    let mean = |e: usize, c: usize| -> f64 { js::round(sum[c][e] / count[e]) };
    // boxes of entries; the clear colour stays out of them, with a palette place of its own
    let mut boxes: Vec<Vec<usize>> = vec![(0..count.len()).filter(|&e| Some(e) != clear).collect()];
    let room = js::max(1.0, max - if clear.is_some() { 1.0 } else { 0.0 });
    // the channel with the widest spread of means in a box, and that spread (the first channel on a tie; −1 at the start)
    let spread = |bx: &[usize]| -> (usize, f64) {
        let mut best = (0usize, -1.0f64);
        for c in 0..4 {
            let mut lo = 255.0f64;
            let mut hi = 0.0f64;
            for &e in bx {
                let v = mean(e, c);
                if v < lo {
                    lo = v;
                }
                if v > hi {
                    hi = v;
                }
            }
            if hi - lo > best.1 {
                best = (c, hi - lo);
            }
        }
        best
    };
    while (boxes.len() as f64) < room {
        // the box that is most spread out, which has two entries or more to part
        let mut pick: Option<usize> = None;
        let mut pick_range = 0.0f64;
        let mut pick_channel = 0usize;
        for (b, bx) in boxes.iter().enumerate() {
            if bx.len() < 2 {
                continue;
            }
            let (c, range) = spread(bx);
            if range > pick_range {
                pick = Some(b);
                pick_range = range;
                pick_channel = c;
            }
        }
        let Some(pick) = pick else { break };
        // stable, as the TypeScript's sort is: equal means keep their order
        let mut sorted = boxes[pick].clone();
        sorted.sort_by(|&p, &q| mean(p, pick_channel).partial_cmp(&mean(q, pick_channel)).unwrap_or(Ordering::Equal));
        // part it where half of its pixels lie on each side
        let total: f64 = sorted.iter().map(|&e| count[e]).sum();
        let mut run = 0.0f64;
        let mut at = 1usize;
        for i in 0..sorted.len() - 1 {
            run += count[sorted[i]];
            at = i + 1;
            if run * 2.0 >= total {
                break;
            }
        }
        let second = sorted.split_off(at);
        boxes.splice(pick..pick + 1, [sorted, second]);
    }
    boxes.retain(|b| !b.is_empty());
    let first = if clear.is_some() { 1 } else { 0 };
    let mut palette = vec![0u8; (first + boxes.len()) * 4];
    let mut palette_of = vec![0usize; count.len()];
    for (bi, bx) in boxes.iter().enumerate() {
        let mut pop = 0.0f64;
        let mut s = [0.0f64; 4];
        for &e in bx {
            pop += count[e];
            for (c, total) in s.iter_mut().enumerate() {
                *total += sum[c][e];
            }
            palette_of[e] = first + bi;
        }
        for c in 0..4 {
            // a Uint8Array store: the rounded mean, as a byte
            palette[(first + bi) * 4 + c] = js::round(s[c] / pop) as u8;
        }
    }
    let indices: Vec<u8> = pixel_entry.iter().map(|&e| palette_of[e as usize] as u8).collect();
    Indexed { palette, indices }
}

/// Op 12: { rgba (bytes, width × height × 4), w, h, max }. Gives { palette, indices } as the TypeScript's Indexed. A picture
/// whose bytes are shorter than its size goes back to the TypeScript.
pub fn quantise_op(input: &Value) -> Result<Value, String> {
    let bad = || to_typescript("the picture is not its size in RGBA bytes");
    let whole = |x: Option<f64>| x.filter(|v| v.is_finite() && *v >= 0.0 && v.fract() == 0.0).map(|v| v as usize).ok_or_else(bad);
    let w = whole(input.get("w").as_f64())?;
    let h = whole(input.get("h").as_f64())?;
    let rgba = input.get("rgba").as_bytes().ok_or_else(bad)?;
    if rgba.len() < w * h * 4 {
        return Err(bad());
    }
    let max = input.get("max").as_f64().ok_or_else(|| to_typescript("the palette size is not a number"))?;
    let q = quantise(rgba, w, h, max);
    Ok(Obj::new().set("palette", Value::Bytes(q.palette)).set("indices", Value::Bytes(q.indices)).into())
}
