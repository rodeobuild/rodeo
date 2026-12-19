//! hyperlinkQr (../../src/hyperlinkShapes.ts) step for step: the QR code's modules (encode), merged into rectangles
//! (rects), then each rectangle's five points and the bridges walked back, all in mm about the centre. The TypeScript
//! builds the point objects from the numbers this gives, and its back square stays in TypeScript.

use crate::encode::qr_modules;
use crate::rects::module_rects;

/// The dark points as x, y pairs after the code's size n; [0] alone when the text is too long for a QR code.
/// `width` is the image width in mm, `quiet` the light margin in modules.
pub fn hyperlink_points(bytes: &[u8], width: f64, quiet: f64) -> Vec<f64> {
    let cells = qr_modules(bytes);
    if cells.is_empty() {
        return vec![0.0];
    }
    let n = (cells.len() as f64).sqrt().round() as usize;
    let lens = vec![n as f64; n];
    let rects = module_rects(&cells, &lens);
    let nf = n as f64;
    let k = width / (nf + 2.0 * quiet);
    // module (x, y), rows from the top, to the drawing, y up
    let at = |x: f64, y: f64| -> (f64, f64) { ((x - nf / 2.0) * k, (nf / 2.0 - y) * k) };
    let mut out: Vec<f64> = Vec::with_capacity(1 + rects.len() / 4 * 10);
    out.push(nf);
    let mut corners: Vec<(f64, f64)> = Vec::with_capacity(rects.len() / 4);
    for r in rects.chunks_exact(4) {
        let (x, y, w, h) = (r[0], r[1], r[2], r[3]);
        let c = at(x, y);
        corners.push(c);
        // dark.push(c, at(x, y + h), at(x + w, y + h), at(x + w, y), c)
        push_pt(&mut out, c);
        push_pt(&mut out, at(x, y + h));
        push_pt(&mut out, at(x + w, y + h));
        push_pt(&mut out, at(x + w, y));
        push_pt(&mut out, c);
    }
    // back along the bridges to the first rectangle: corners.slice(0, -1).reverse()
    let keep = corners.len().saturating_sub(1);
    for &c in corners[..keep].iter().rev() {
        push_pt(&mut out, c);
    }
    out
}

fn push_pt(out: &mut Vec<f64>, p: (f64, f64)) {
    out.push(p.0);
    out.push(p.1);
}
