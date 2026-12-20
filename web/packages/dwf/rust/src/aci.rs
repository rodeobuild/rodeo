//! dxf/src/read.ts's aciColor (AutoCAD's index colours as 0xRRGGBB), step for step: entry k is the one aciColors() gives at
//! index k. dxf has no Rust of its own, so the table's few lines are here.

use rodeo_format::js;

const FIXED_LOW: [f64; 10] = [0x000000 as f64, 0xff0000 as f64, 0xffff00 as f64, 0x00ff00 as f64, 0x00ffff as f64, 0x0000ff as f64, 0xff00ff as f64, 0xffffff as f64, 0x808080 as f64, 0xc0c0c0 as f64];
const FIXED_HIGH: [f64; 6] = [0x333333 as f64, 0x505050 as f64, 0x696969 as f64, 0x828282 as f64, 0xbebebe as f64, 0xffffff as f64];

/// hsv(h, s, v): each channel rounded down, as Math.floor gives it.
fn hsv(h: f64, s: f64, v: f64) -> f64 {
    let ch = |n: f64| -> f64 {
        let k = js::rem(n + h / 60.0, 6.0);
        let m = js::max(0.0, js::min_of(&[k, 4.0 - k, 1.0]));
        (v - v * s * m).floor()
    };
    let c5 = ch(5.0);
    let c3 = ch(3.0);
    let c1 = ch(1.0);
    (((c5 as u32) << 16) | ((c3 as u32) << 8) | (c1 as u32)) as f64
}

/// ACI entry k (0 to 255): the colour aciColors() puts at that index.
fn entry(k: usize) -> f64 {
    if k < 10 {
        FIXED_LOW[k]
    } else if k < 250 {
        let i = k - 10;
        let j = i % 10;
        let values = [1.0, 0.8, 0.6, 0.5, 0.3];
        let h = ((i as f64) / 10.0).floor() * 15.0;
        let s = if j % 2 == 0 { 1.0 } else { 0.5 };
        hsv(h, s, 255.0 * values[j >> 1])
    } else {
        FIXED_HIGH[k - 250]
    }
}

/// dxf's aciColor(index): 7 is black on paper, and an index past the table is black.
pub fn aci_color(index: f64) -> f64 {
    if index == 7.0 {
        return 0.0;
    }
    let k = js::round(index).abs();
    if k < 256.0 {
        entry(k as usize)
    } else {
        0.0
    }
}
