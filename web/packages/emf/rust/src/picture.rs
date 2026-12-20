//! vwx's helveticaWidth (helvetica.ts), pictureShow (pictureFit.ts) and drawPicture (pictureRaster.ts), step for step, for
//! the turned pictures and the texts' widths that read.ts draws. pictureShow is called with no inverted clip here, so the
//! inverted branch is not ported: the readers never pass one.

use crate::types::P;
use rodeo_codecs::png::encode_png;
use rodeo_format::js;

/// Math.floor and Math.ceil (exact in Rust, so no JavaScript helper is needed)
mod fl {
    pub fn ceil(x: f64) -> f64 {
        x.ceil()
    }
    pub fn floor(x: f64) -> f64 {
        x.floor()
    }
}

const HELVETICA_WIDTHS: [u16; 95] = [
    278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];

const HELVETICA_BOLD_WIDTHS: [u16; 95] = [
    278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584,
];

/// Width of a line set in Helvetica (or Helvetica-Bold), in ems. The text is UTF-16 units: a surrogate pair is one
/// character (and past 126, so 556), and a lone surrogate is one too.
pub fn helvetica_width(units: &[u16], bold: bool) -> f64 {
    let widths = if bold { &HELVETICA_BOLD_WIDTHS } else { &HELVETICA_WIDTHS };
    let mut w = 0.0;
    let mut k = 0;
    while k < units.len() {
        let c = units[k];
        let pair = (0xd800..0xdc00).contains(&c) && k + 1 < units.len() && (0xdc00..0xe000).contains(&units[k + 1]);
        w += if (32..=126).contains(&c) { widths[(c - 32) as usize] as f64 } else { 556.0 };
        k += if pair { 2 } else { 1 };
    }
    w / 1000.0
}

/// A rectangle in page points: its low and high x and y.
#[derive(Clone, Copy, Debug)]
pub struct Box4 {
    pub x0: f64,
    pub y0: f64,
    pub x1: f64,
    pub y1: f64,
}

/// The low and high corners of the box round some points (Math.min and Math.max over them, as JavaScript gives).
fn bounds_of(points: &[P]) -> Box4 {
    let xs: Vec<f64> = points.iter().map(|p| p.x).collect();
    let ys: Vec<f64> = points.iter().map(|p| p.y).collect();
    Box4 { x0: js::min_of(&xs), y0: js::min_of(&ys), x1: js::max_of(&xs), y1: js::max_of(&ys) }
}

/// Even-odd containment of a point in a polygon (pictureFit.ts's insideEvenOdd).
fn inside_even_odd(p: P, poly: &[P]) -> bool {
    let mut inside = false;
    let n = poly.len();
    let mut j = n.wrapping_sub(1);
    for i in 0..n {
        let a = poly[i];
        let b = poly[j];
        if (a.y > p.y) != (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x {
            inside = !inside;
        }
        j = i;
    }
    inside
}

/// True when two polygons share some area (pictureFit.ts's polygonsOverlap).
fn polygons_overlap(a: &[P], b: &[P]) -> bool {
    let cross = |p: P, q: P, r: P| (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
    for i in 0..a.len() {
        let p1 = a[i];
        let p2 = a[(i + 1) % a.len()];
        for j in 0..b.len() {
            let q1 = b[j];
            let q2 = b[(j + 1) % b.len()];
            let d1 = cross(q1, q2, p1);
            let d2 = cross(q1, q2, p2);
            let d3 = cross(p1, p2, q1);
            let d4 = cross(p1, p2, q2);
            if d1 * d2 < 0.0 && d3 * d4 < 0.0 {
                return true;
            }
        }
    }
    probes(a).iter().any(|&p| inside_even_odd(p, b)) || probes(b).iter().any(|&p| inside_even_odd(p, a))
}

/// A polygon's vertices, its edge midpoints and its centre (the sums taken in order, as reduce takes them).
fn probes(poly: &[P]) -> Vec<P> {
    let mut out: Vec<P> = poly.to_vec();
    for i in 0..poly.len() {
        let p = poly[i];
        let q = poly[(i + 1) % poly.len()];
        out.push(P { x: (p.x + q.x) / 2.0, y: (p.y + q.y) / 2.0 });
    }
    let n = poly.len() as f64;
    let mut sx = 0.0;
    let mut sy = 0.0;
    for p in poly {
        sx += p.x;
    }
    for p in poly {
        sy += p.y;
    }
    out.push(P { x: sx / n, y: sy / n });
    out
}

/// The rectangle a picture is placed as when it is redrawn: the box of its corners, cut to the box of its clip, or
/// None when the clip leaves none of it (pictureShow's "clipped away").
pub fn picture_show(corners: &[P], clip: Option<&[P]>) -> Option<Box4> {
    let bx = bounds_of(corners);
    let clip = match clip {
        None => return Some(bx),
        Some(c) => c,
    };
    if !polygons_overlap(corners, clip) {
        return None;
    }
    let cb = bounds_of(clip);
    let show = Box4 { x0: js::max(bx.x0, cb.x0), y0: js::max(bx.y0, cb.y0), x1: js::min(bx.x1, cb.x1), y1: js::min(bx.y1, cb.y1) };
    let tol = 1e-9 * js::max_of(&[1.0, bx.x1 - bx.x0, bx.y1 - bx.y0]);
    if !(show.x1 - show.x0 > tol && show.y1 - show.y0 > tol) {
        return None;
    }
    Some(show)
}

/// The canvas a picture is redrawn on (pictureFit.ts's pictureCanvas, with its default caps and no inverted clip).
pub struct Canvas {
    pub width: usize,
    pub height: usize,
    pub affine: [f64; 6],
    pub clip: Option<Vec<P>>,
}

/// The canvas for a picture of `pixels_wide` by `pixels_high` pixels; None where pictureCanvas gives "clipped away" or null.
pub fn picture_canvas(corners: &[P], clip: Option<&[P]>, pixels_wide: f64, pixels_high: f64) -> Option<Canvas> {
    const MAX_SIDE: f64 = 4096.0;
    const MAX_PIXELS: f64 = 16_000_000.0;
    if !(pixels_wide >= 1.0 && pixels_high >= 1.0) {
        return None;
    }
    let show = picture_show(corners, clip)?;
    let (c0, c1, c3) = (corners[0], corners[1], corners[3]);
    let u = P { x: c1.x - c0.x, y: c1.y - c0.y };
    let v = P { x: c3.x - c0.x, y: c3.y - c0.y };
    let lu = js::hypot2(u.x, u.y);
    let lv = js::hypot2(v.x, v.y);
    if !(lu > 0.0 && lv > 0.0) {
        return None;
    }
    let w0 = show.x1 - show.x0;
    let h0 = show.y1 - show.y0;
    let dense = js::max(pixels_wide / lu, pixels_high / lv);
    let f = js::min_of(&[1.0, MAX_SIDE / (js::max(w0, h0) * dense), (MAX_PIXELS / (w0 * h0 * dense * dense)).sqrt()]);
    let k = dense * f;
    let width = js::max(1.0, js::round(w0 * k));
    let height = js::max(1.0, js::round(h0 * k));
    let sx = width / w0;
    let sy = height / h0;
    let w = pixels_wide;
    let h = pixels_high;
    let affine = [(sx * u.x) / w, (-sy * u.y) / w, (-sx * v.x) / h, (sy * v.y) / h, sx * (c0.x + v.x - show.x0), sy * (show.y1 - c0.y - v.y)];
    let to_canvas = |p: P| P { x: sx * (p.x - show.x0), y: sy * (show.y1 - p.y) };
    Some(Canvas {
        width: width as usize,
        height: height as usize,
        affine,
        clip: clip.map(|c| c.iter().map(|&p| to_canvas(p)).collect()),
    })
}

/// True when (x, y) lies inside the polygon by the non-zero winding rule.
fn inside_non_zero(x: f64, y: f64, poly: &[P]) -> bool {
    let mut winding: i64 = 0;
    let n = poly.len();
    for i in 0..n {
        let p = poly[i];
        let q = poly[(i + 1) % n];
        let side = (q.x - p.x) * (y - p.y) - (x - p.x) * (q.y - p.y);
        if p.y <= y {
            if q.y > y && side > 0.0 {
                winding += 1;
            }
        } else if q.y <= y && side < 0.0 {
            winding -= 1;
        }
    }
    winding != 0
}

/// A picture as RGBA, rows top down (straight alpha): width, height and the pixels.
pub struct Rgba<'a> {
    pub width: usize,
    pub height: usize,
    pub rgba: &'a [u8],
}

/// The share of pixel (x, y) whose points are inside, on 256 points (a 16 by 16 grid, each row and column skewed).
fn coverage(inside: &dyn Fn(f64, f64) -> bool, x: f64, y: f64) -> f64 {
    let mut n = 0u32;
    for j in 0..16 {
        for i in 0..16 {
            let px = x + (i as f64 + 0.5 + (j as f64 - 7.5) / 32.0) / 16.0;
            let py = y + (j as f64 + 0.5 + (i as f64 - 7.5) / 64.0) / 16.0;
            if inside(px, py) {
                n += 1;
            }
        }
    }
    n as f64 / 256.0
}

/// One of the four pixels a sample mixes: its weight, alpha-weighted, into the running sums (clamped to the edge).
fn add_tap(pic: &Rgba, x: i64, y: i64, weight: f64, sums: &mut [f64; 4]) {
    if weight <= 0.0 {
        return;
    }
    let xc = js::min(js::max(x as f64, 0.0), (pic.width as f64) - 1.0) as usize;
    let yc = js::min(js::max(y as f64, 0.0), (pic.height as f64) - 1.0) as usize;
    let k = 4 * (yc * pic.width + xc);
    let w = weight * pic.rgba[k + 3] as f64;
    sums[0] += w * pic.rgba[k] as f64;
    sums[1] += w * pic.rgba[k + 1] as f64;
    sums[2] += w * pic.rgba[k + 2] as f64;
    sums[3] += w;
}

/// A picture drawn into a PNG: the file's bytes and its size in pixels.
pub struct Raster {
    pub bytes: Vec<u8>,
    pub width: usize,
    pub height: usize,
}

/// Draws a picture into a PNG of the canvas's size (pictureRaster.ts's rasterPicture, with no inverted clip). None where
/// the affine has no inverse.
pub fn raster_picture(pic: &Rgba, canvas: &Canvas) -> Option<Raster> {
    let [a, b, c, d, e, f] = canvas.affine;
    let det = a * d - b * c;
    if !det.is_finite() || det.abs() < 1e-12 {
        return None;
    }
    let (width, height) = (canvas.width, canvas.height);
    let wdt = pic.width as f64;
    let hgt = pic.height as f64;
    let mut out = vec![0u8; width * height * 4];
    let clip = canvas.clip.as_deref();
    let inside = |px: f64, py: f64| -> bool {
        let dx = px - e;
        let dy = py - f;
        let u = (d * dx - c * dy) / det;
        let v = (-b * dx + a * dy) / det;
        u >= 0.0 && u <= wdt && v >= 0.0 && v <= hgt && clip.map_or(true, |cl| inside_non_zero(px, py, cl))
    };
    let corners = [P { x: 0.0, y: 0.0 }, P { x: wdt, y: 0.0 }, P { x: wdt, y: hgt }, P { x: 0.0, y: hgt }].map(|q| P { x: a * q.x + c * q.y + e, y: b * q.x + d * q.y + f });
    let mut on_edge = vec![0u8; width * height];
    let mut mark_edge = |p: P, q: P| {
        let steps = fl::ceil(4.0 * js::hypot2(q.x - p.x, q.y - p.y)) + 1.0;
        let mut k = 0.0;
        while k <= steps {
            let sx = p.x + ((q.x - p.x) * k) / steps;
            let sy = p.y + ((q.y - p.y) * k) / steps;
            let mut ty = fl::floor(sy - 0.5);
            while ty <= fl::floor(sy + 0.5) {
                if ty >= 0.0 && ty < height as f64 {
                    let mut tx = fl::floor(sx - 0.5);
                    while tx <= fl::floor(sx + 0.5) {
                        if tx >= 0.0 && tx < width as f64 {
                            on_edge[ty as usize * width + tx as usize] = 1;
                        }
                        tx += 1.0;
                    }
                }
                ty += 1.0;
            }
            k += 1.0;
        }
    };
    let mut rings: Vec<&[P]> = vec![&corners];
    let clip_ring;
    if let Some(cl) = clip {
        clip_ring = cl.to_vec();
        rings.push(&clip_ring);
    }
    for ring in &rings {
        for i in 0..ring.len() {
            mark_edge(ring[i], ring[(i + 1) % ring.len()]);
        }
    }
    for y in 0..height {
        for x in 0..width {
            let fx = x as f64;
            let fy = y as f64;
            let cover = if on_edge[y * width + x] != 0 {
                coverage(&inside, fx, fy)
            } else if inside(fx + 0.5, fy + 0.5) {
                1.0
            } else {
                0.0
            };
            if cover <= 0.0 {
                continue;
            }
            let dx = fx + 0.5 - e;
            let dy = fy + 0.5 - f;
            let u = js::min(js::max((d * dx - c * dy) / det, 0.0), wdt);
            let v = js::min(js::max((-b * dx + a * dy) / det, 0.0), hgt);
            let gx = u - 0.5;
            let gy = v - 0.5;
            let x0 = fl::floor(gx);
            let y0 = fl::floor(gy);
            let tx = gx - x0;
            let ty = gy - y0;
            let mut tap = [0.0f64; 4];
            let (x0i, y0i) = (x0 as i64, y0 as i64);
            add_tap(pic, x0i, y0i, (1.0 - tx) * (1.0 - ty), &mut tap);
            add_tap(pic, x0i + 1, y0i, tx * (1.0 - ty), &mut tap);
            add_tap(pic, x0i, y0i + 1, (1.0 - tx) * ty, &mut tap);
            add_tap(pic, x0i + 1, y0i + 1, tx * ty, &mut tap);
            let alpha = tap[3];
            if alpha <= 0.0 {
                continue;
            }
            let o = 4 * (y * width + x);
            out[o] = js::round(tap[0] / alpha) as u8;
            out[o + 1] = js::round(tap[1] / alpha) as u8;
            out[o + 2] = js::round(tap[2] / alpha) as u8;
            out[o + 3] = js::round(alpha * cover) as u8;
        }
    }
    Some(Raster { bytes: encode_png(width, height, 4, &out), width, height })
}

/// drawPicture: the picture drawn on the canvas pictureCanvas gives for its corners and clip; None where it has no area.
pub fn draw_picture(pic: &Rgba, corners: &[P], clip: Option<&[P]>) -> Option<Raster> {
    let g = picture_canvas(corners, clip, pic.width as f64, pic.height as f64)?;
    raster_picture(pic, &g)
}
