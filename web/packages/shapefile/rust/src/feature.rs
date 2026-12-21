//! The numbers of a shape's feature (../src/feature.ts, operations 14 and 15; the editor's shapefileExport.ts featureOf):
//! an arc sampled into points (arcPoint at each step, the angle in degrees as the TypeScript takes it), and a polyline's
//! points with each one equal to the point before it dropped. Math.sin and Math.cos come from js:: so they match V8.
use rodeo_format::js;

/// The points of an arc: `n` steps round a sweep of `sweep` degrees from `start`, the ellipse `rx` by `ry` about (cx, cy);
/// a whole turn takes its first `n` points, a part one more (n + 1), as featureOf does. Flat x, y pairs.
pub fn arc_samples(cx: f64, cy: f64, rx: f64, ry: f64, start: f64, sweep: f64, n: f64, full: bool) -> Vec<f64> {
    let last = if full { n - 1.0 } else { n };
    let mut out = Vec::new();
    let mut i = 0.0;
    while i <= last {
        let deg = start + (sweep * i) / n;
        let a = (deg * std::f64::consts::PI) / 180.0;
        out.push(cx + rx * js::cos(a));
        out.push(cy + ry * js::sin(a));
        i += 1.0;
    }
    out
}

/// The points of a flat x, y list with each one equal to the point before it (as it was, not as dropped) left out:
/// the first point stays, and a point stays when either coordinate differs from its predecessor (NaN always differs).
pub fn distinct_points(xy: &[f64]) -> Vec<f64> {
    let n = xy.len() / 2;
    let mut out = Vec::with_capacity(xy.len());
    for i in 0..n {
        let x = xy[2 * i];
        let y = xy[2 * i + 1];
        if i == 0 || x != xy[2 * i - 2] || y != xy[2 * i - 1] {
            out.push(x);
            out.push(y);
        }
    }
    out
}
