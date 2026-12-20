//! The colour table the DXF writer needs: read.ts's aciColor, as dxf's reader (tables.rs) has it.

use rodeo_format::js;
use std::sync::OnceLock;

const BLACK: f64 = 0x000000 as f64;

/// read.ts's aciColors: AutoCAD's 256 index colours as 0xRRGGBB.
fn aci_colors() -> Vec<f64> {
    let mut out: Vec<f64> = [0x000000, 0xff0000, 0xffff00, 0x00ff00, 0x00ffff, 0x0000ff, 0xff00ff, 0xffffff, 0x808080, 0xc0c0c0].iter().map(|&c| c as f64).collect();
    // 10 to 249: 24 hues 15 degrees apart, each at five brightnesses, at full and at half saturation
    let values = [1.0, 0.8, 0.6, 0.5, 0.3];
    for i in 10..250 {
        let j = (i - 10) % 10;
        let hue = ((i - 10) / 10) as f64 * 15.0;
        let sat = if j % 2 == 0 { 1.0 } else { 0.5 };
        out.push(hsv(hue, sat, 255.0 * values[j >> 1]));
    }
    out.extend([0x333333, 0x505050, 0x696969, 0x828282, 0xbebebe, 0xffffff].iter().map(|&c| c as f64));
    out
}

/// read.ts's hsv: a colour from a hue in degrees, a saturation and a value, each channel rounded down.
fn hsv(h: f64, s: f64, v: f64) -> f64 {
    let ch = |n: f64| -> f64 {
        let k = js::rem(n + h / 60.0, 6.0);
        (v - v * s * js::max(0.0, js::min_of(&[k, 4.0 - k, 1.0]))).floor()
    };
    let (r, g, b) = (ch(5.0) as i64, ch(3.0) as i64, ch(1.0) as i64);
    ((r << 16) | (g << 8) | b) as f64
}

static ACI: OnceLock<Vec<f64>> = OnceLock::new();

fn aci_table() -> &'static [f64] {
    ACI.get_or_init(aci_colors)
}

/// read.ts's aciColor: an index colour as 0xRRGGBB; 7 is black on paper, and an index with no colour is black.
pub fn aci_color(index: f64) -> f64 {
    if index == 7.0 {
        return BLACK;
    }
    let n = js::round(index).abs();
    let table = aci_table();
    if n >= 0.0 && n < table.len() as f64 {
        table[n as usize]
    } else {
        BLACK
    }
}
