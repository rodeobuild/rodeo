//! The drawing's colour nearest each PDF or DXF colour (../src/palette.ts, operation 254): the palette is flat
//! [index, r, g, b] quads (channels 0 to 255), each colour flat [r, g, b] (channels 0 to 1). Each channel is rounded as
//! Math.round does, then the squared distance to every palette colour is taken in palette order; the first one
//! nearest wins (a strict less-than, so ties and NaN keep the earlier or index 0, as the TypeScript does).
use rodeo_format::js;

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
