//! The V7 element walk and the VAX number readers, as dgnViews.ts's scan, u16, vax32 and vaxDouble. A byte past the
//! end reads as 0, as `undefined` does in `b[o] | b[o + 1] << 8`.

use rodeo_format::js;

/// `b[o]` as an unsigned byte, 0 past the end (JavaScript's undefined in a bit operation).
pub fn byte(b: &[u8], o: usize) -> u32 {
    b.get(o).copied().unwrap_or(0) as u32
}

/// A 16-bit little-endian word.
pub fn u16(b: &[u8], o: usize) -> u32 {
    byte(b, o) | (byte(b, o + 1) << 8)
}

/// A little-endian 32-bit integer (`| 0`: an i32), missing bytes past the end read as 0.
pub fn le32(b: &[u8], o: usize) -> i32 {
    (byte(b, o) | (byte(b, o + 1) << 8) | (byte(b, o + 2) << 16) | (byte(b, o + 3) << 24)) as i32
}

/// A VAX middle-endian 32-bit integer (`| 0`: an i32).
pub fn vax32(b: &[u8], o: usize) -> i32 {
    let (b0, b1, b2, b3) = (byte(b, o) as i32, byte(b, o + 1) as i32, byte(b, o + 2) as i32, byte(b, o + 3) as i32);
    (b0 << 16) | (b1 << 24) | b2 | (b3 << 8)
}

/// A VAX D-float (dgnViews.ts vaxDouble).
pub fn vax_double(b: &[u8], o: usize) -> f64 {
    let exponent = ((byte(b, o + 1) & 0x7f) << 1) | (byte(b, o) >> 7);
    if exponent == 0 {
        return 0.0;
    }
    let sign = if byte(b, o + 1) & 0x80 != 0 { -1.0 } else { 1.0 };
    let fraction = (byte(b, o) & 0x7f) as f64 * 2f64.powi(48)
        + u16(b, o + 2) as f64 * 2f64.powi(32)
        + u16(b, o + 4) as f64 * 2f64.powi(16)
        + u16(b, o + 6) as f64;
    sign * (0.5 + fraction / js::pow(2.0, 56.0)) * js::pow(2.0, exponent as f64 - 128.0)
}

/// One element of the stream (dgnViews.ts Element).
#[derive(Clone, Copy, Debug)]
pub struct Element {
    pub at: usize,
    pub end: usize,
    pub ty: u32,
    pub level: u32,
    pub complex: bool,
    pub deleted: bool,
}

/// Walks the element headers in file order (dgnViews.ts scan). A last element cut short by the end is left out.
pub fn scan(b: &[u8]) -> Vec<Element> {
    let mut out = Vec::new();
    let mut at = 0usize;
    while at + 4 <= b.len() {
        if b[at] == 0xff && b[at + 1] == 0xff {
            break;
        }
        let end = at + 4 + 2 * u16(b, at + 2) as usize;
        if end > b.len() {
            break;
        }
        out.push(Element {
            at,
            end,
            ty: (b[at + 1] & 0x7f) as u32,
            level: (b[at] & 0x3f) as u32,
            complex: b[at] & 0x80 != 0,
            deleted: b[at + 1] & 0x80 != 0,
        });
        at = end;
    }
    out
}
