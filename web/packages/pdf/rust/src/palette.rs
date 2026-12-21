//! The drawing's colour nearest each PDF or DXF colour (../src/palette.ts, operation 254): the palette is flat
//! [index, r, g, b] quads (channels 0 to 255), each colour flat [r, g, b] (channels 0 to 1). Each channel is rounded as
//! Math.round does, then the squared distance to every palette colour is taken in palette order; the first one
//! nearest wins (a strict less-than, so ties and NaN keep the earlier or index 0, as the TypeScript does).
//!
//! Held palettes (ops 256, 257, 259, 2026-12-21): a palette can stay in the module under a key, one key per palette
//! object, so a colour sends three numbers and the key, not the palette again. A key the module does not hold answers -1
//! (the caller holds it again and asks once more); a renewed module holds none. The answer is `nearest`'s, to the bit.
use std::cell::RefCell;
use std::collections::HashMap;

use rodeo_format::js;
use rodeo_format::wasm;

/// Keys are sequential whole numbers: one multiply spreads them (no SipHash per call).
#[derive(Default)]
struct KeyHasher(u64);

impl std::hash::Hasher for KeyHasher {
    fn finish(&self) -> u64 {
        self.0
    }
    fn write(&mut self, bytes: &[u8]) {
        for &b in bytes {
            self.0 = (self.0 ^ b as u64).wrapping_mul(0x0100_0000_01b3);
        }
    }
    fn write_u64(&mut self, k: u64) {
        self.0 = k.wrapping_mul(0x9E37_79B9_7F4A_7C15);
    }
}

thread_local! {
    static HELD: RefCell<HashMap<u64, Vec<f64>, std::hash::BuildHasherDefault<KeyHasher>>> = RefCell::new(HashMap::default());
}

/// The index nearest one colour in a flat palette: the loop of `nearest`, for one colour, with no list made.
fn nearest_one(palette: &[f64], c: &[f64]) -> f64 {
    let r = js::round(c[0] * 255.0);
    let g = js::round(c[1] * 255.0);
    let b = js::round(c[2] * 255.0);
    let mut d = f64::INFINITY;
    let mut best = 0.0;
    for p in palette.chunks_exact(4) {
        let dr = p[1] - r;
        let dg = p[2] - g;
        let db = p[3] - b;
        let e = dr * dr + dg * dg + db * db;
        if e < d {
            d = e;
            best = p[0];
        }
    }
    best
}

/// The palette index nearest each colour, one per colour (0 when the palette is empty or no distance is a number).
pub fn nearest(palette: &[f64], colours: &[f64]) -> Vec<f64> {
    let mut out = Vec::with_capacity(colours.len() / 3);
    for c in colours.chunks_exact(3) {
        let r = js::round(c[0] * 255.0);
        let g = js::round(c[1] * 255.0);
        let b = js::round(c[2] * 255.0);
        let mut d = f64::INFINITY;
        let mut best = 0.0;
        for p in palette.chunks_exact(4) {
            let dr = p[1] - r;
            let dg = p[2] - g;
            let db = p[3] - b;
            let e = dr * dr + dg * dg + db * db;
            if e < d {
                d = e;
                best = p[0];
            }
        }
        out.push(best);
    }
    out
}

fn key_of(k: f64) -> Option<u64> {
    if k >= 0.0 && k.fract() == 0.0 && k < 9.0e15 {
        Some(k as u64)
    } else {
        None
    }
}

/// 256 hold(key, palette): keeps the palette's flat quads under key, replacing what is kept there. Answer 1 (0 for a key
/// that is not a whole number, which the TypeScript never sends).
pub fn hold(key: f64, palette: &[f64]) -> f64 {
    let Some(k) = key_of(key) else { return 0.0 };
    HELD.with(|h| {
        let mut h = h.borrow_mut();
        if let Some(slot) = h.get_mut(&k) {
            slot.clear();
            slot.extend_from_slice(palette);
        } else {
            h.insert(k, palette.to_vec());
            wasm::hold(1);
        }
    });
    1.0
}

/// 257 drop(key): lets the palette under key go. Answer 1 when it was kept, else 0.
pub fn drop_palette(key: f64) -> f64 {
    let Some(k) = key_of(key) else { return 0.0 };
    let gone = HELD.with(|h| h.borrow_mut().remove(&k).is_some());
    if gone {
        wasm::release(1);
    }
    if gone { 1.0 } else { 0.0 }
}

/// 259 heldNearest(key, [r, g, b]): the held palette's index nearest one colour (channels 0 to 1), or -1 when key is
/// not held. The same maths as `nearest`.
pub fn held_nearest(key: f64, colour: &[f64]) -> f64 {
    let Some(k) = key_of(key) else { return -1.0 };
    if colour.len() < 3 {
        return 0.0;
    }
    HELD.with(|h| match h.borrow().get(&k) {
        None => -1.0,
        Some(palette) => nearest_one(palette, colour),
    })
}

/// The fast lane of 256: input [key, the palette's flat quads...], answer [1] (as `hold`).
pub fn fast_hold(input: &[f64], out: &mut Vec<f64>) -> bool {
    if input.is_empty() {
        return false;
    }
    out.push(hold(input[0], &input[1..]));
    true
}

/// The fast lane of 259: input [key, r, g, b], answer [index] (or [-1] when key is not held). Always answers.
pub fn fast_held_nearest(input: &[f64], out: &mut Vec<f64>) -> bool {
    if input.len() < 4 {
        return false;
    }
    out.push(held_nearest(input[0], &input[1..4]));
    true
}
