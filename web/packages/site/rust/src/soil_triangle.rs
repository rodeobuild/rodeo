//! The soil texture triangle's geometry (packages/site/src/studies/soilTriangle.ts's soilFrameTs), module 34, op 3401: each
//! class's centroid, its chord width at the centroid's height (raw; the TypeScript takes 85 per cent), and its outline on paper;
//! the grid's segments and tick marks; and the samples' points. The labels, the legend and the colours stay in TypeScript.
//!
//! Input: [base, step, tick, samples (Float64Array: sand and clay of each sample, as pairs)].
//! Output Float64Array: the twelve classes, each: centroid sand, centroid clay, the centroid's point (x, y), its chord
//! width, its corner count, then the corners' points (x, y each); then the grid segments' count and each segment's two
//! points; then the tick marks' count and each tick's two points; then the samples' count and each sample's point.
//! plot is plotOf (sand, clay, base) and the centroid and chord are centroidOf and chordWidth, to the bit.

use rodeo_format::wasm::to_typescript;
use rodeo_format::{js, Value};

/// The USDA classes' corners as [sand, clay] per cent, in the order of CLASSES (names stay in TypeScript).
const CLASS_CORNERS: [&[(f64, f64)]; 12] = [
    &[(100.0, 0.0), (85.0, 0.0), (90.0, 10.0)],
    &[(85.0, 0.0), (70.0, 0.0), (85.0, 15.0), (90.0, 10.0)],
    &[(70.0, 0.0), (50.0, 0.0), (43.0, 7.0), (52.0, 7.0), (52.0, 20.0), (80.0, 20.0), (85.0, 15.0)],
    &[(52.0, 7.0), (43.0, 7.0), (23.0, 27.0), (45.0, 27.0), (52.0, 20.0)],
    &[(50.0, 0.0), (20.0, 0.0), (8.0, 12.0), (0.0, 12.0), (0.0, 27.0), (23.0, 27.0)],
    &[(20.0, 0.0), (0.0, 0.0), (0.0, 12.0), (8.0, 12.0)],
    &[(80.0, 20.0), (52.0, 20.0), (45.0, 27.0), (45.0, 35.0), (65.0, 35.0)],
    &[(45.0, 27.0), (20.0, 27.0), (20.0, 40.0), (45.0, 40.0)],
    &[(20.0, 27.0), (0.0, 27.0), (0.0, 40.0), (20.0, 40.0)],
    &[(65.0, 35.0), (45.0, 35.0), (45.0, 55.0)],
    &[(20.0, 40.0), (0.0, 40.0), (0.0, 60.0)],
    &[(45.0, 40.0), (20.0, 40.0), (0.0, 60.0), (0.0, 100.0), (45.0, 55.0)],
];

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => frame(input),
        _ => Err(format!("no operation {own} in soil_triangle")),
    }
}

fn number(input: &Value, i: usize) -> Result<f64, String> {
    input.at(i).as_f64().ok_or_else(|| to_typescript("a soil input is not a number"))
}

/// plotOf: a point of the triangle for `sand` and `clay` per cent (silt the rest), on a triangle `base` wide.
fn plot(sand: f64, clay: f64, base: f64) -> (f64, f64) {
    let sqrt3_2 = 3.0f64.sqrt() / 2.0;
    let silt = 100.0 - sand - clay;
    (base * ((silt + clay / 2.0) / 100.0), base * sqrt3_2 * (clay / 100.0))
}

/// centroidOf: the area centre of a polygon given in [sand, clay].
fn centroid(corners: &[(f64, f64)]) -> (f64, f64) {
    let mut a = 0.0;
    let mut cx = 0.0;
    let mut cy = 0.0;
    for i in 0..corners.len() {
        let (x0, y0) = corners[i];
        let (x1, y1) = corners[(i + 1) % corners.len()];
        let cross = x0 * y1 - x1 * y0;
        a += cross;
        cx += (x0 + x1) * cross;
        cy += (y0 + y1) * cross;
    }
    (cx / (3.0 * a), cy / (3.0 * a))
}

/// chordWidth: the width of a polygon across the horizontal line at height `y`, between its outermost crossings.
fn chord(poly: &[(f64, f64)], y: f64) -> f64 {
    let mut xs: Vec<f64> = Vec::new();
    for i in 0..poly.len() {
        let (ax, ay) = poly[i];
        let (bx, by) = poly[(i + 1) % poly.len()];
        if (ay > y) != (by > y) {
            xs.push(ax + ((bx - ax) * (y - ay)) / (by - ay));
        }
    }
    if xs.len() < 2 {
        0.0
    } else {
        js::max_of(&xs) - js::min_of(&xs)
    }
}

fn frame(input: &Value) -> Result<Value, String> {
    let base = number(input, 0)?;
    let step = number(input, 1)?;
    let tick = number(input, 2)?;
    let samples = match input.at(3) {
        Value::F64s(f) => f,
        _ => return Err(to_typescript("the samples must be a Float64Array")),
    };
    if samples.len() % 2 != 0 || !(step > 0.0) {
        return Err(to_typescript("the samples come in pairs and the step is positive"));
    }
    let p = |s: f64, c: f64| plot(s, c, base);
    let mut out: Vec<f64> = Vec::new();
    for corners in CLASS_CORNERS {
        let (cs, cc) = centroid(corners);
        let (px, py) = p(cs, cc);
        let poly: Vec<(f64, f64)> = corners.iter().map(|&(s, c)| p(s, c)).collect();
        out.push(cs);
        out.push(cc);
        out.push(px);
        out.push(py);
        out.push(chord(&poly, py));
        out.push(corners.len() as f64);
        for (x, y) in poly {
            out.push(x);
            out.push(y);
        }
    }
    // the grid: every step's share one way (three lines per step below 100), then the ticks along the three sides
    let mut segs: Vec<(f64, f64, f64, f64)> = Vec::new();
    let mut k = step;
    while k < 100.0 {
        let (a0, a1) = p(k, 0.0);
        let (b0, b1) = p(k, 100.0 - k);
        segs.push((a0, a1, b0, b1));
        let (a0, a1) = p(100.0 - k, k);
        let (b0, b1) = p(0.0, k);
        segs.push((a0, a1, b0, b1));
        let (a0, a1) = p(100.0 - k, 0.0);
        let (b0, b1) = p(0.0, 100.0 - k);
        segs.push((a0, a1, b0, b1));
        k += step;
    }
    out.push(segs.len() as f64);
    for (a0, a1, b0, b1) in segs {
        out.extend_from_slice(&[a0, a1, b0, b1]);
    }
    let mut ticks: Vec<(f64, f64, f64, f64)> = Vec::new();
    let mut k = 0.0;
    while k <= 100.0 {
        let (bx, by) = p(k, 0.0);
        let (lx, ly) = p(100.0 - k, k);
        let (rx, ry) = p(0.0, 100.0 - k);
        ticks.push((bx, by, bx, by - tick));
        ticks.push((lx, ly, lx - tick, ly));
        ticks.push((rx, ry, rx + tick, ry));
        k += step;
    }
    out.push(ticks.len() as f64);
    for (a0, a1, b0, b1) in ticks {
        out.extend_from_slice(&[a0, a1, b0, b1]);
    }
    let pts = samples.chunks_exact(2).map(|c| p(c[0], c[1])).collect::<Vec<_>>();
    out.push(pts.len() as f64);
    for (x, y) in pts {
        out.push(x);
        out.push(y);
    }
    Ok(Value::F64s(out))
}
