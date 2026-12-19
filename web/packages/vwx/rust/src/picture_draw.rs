//! pictureRaster.ts and the geometry of pictureFit.ts that drawPicture needs, in Rust (ops 1424 to 1426). The pixel core
//! only: the PNG is encoded in the TypeScript (encodePng, @rodeo.build/codecs), so the module returns RGBA pixels.
//!
//!   1424 rasterPicture(rgba, picW, picH, width, height, affine, clip, inverted) -> rgba | null
//!   1425 cutPicture(rgba, picW, picH, left, top, right, bottom, flipX, flipY)  -> { width, height, rgba } | null
//!   1426 drawPicture(rgba, picW, picH, corners, clip, inverted)                 -> { width, height, rgba } | null
//!
//! drawPicture's canvas (pictureCanvas) is ported here with its pictureShow and polygon helpers (boundsOf,
//! polygonsOverlap, insideEvenOdd). Math is kept in the TypeScript's order to the bit; Math.hypot is js::hypot2 and
//! Math.round is js::round. A picture or corner that is not a number or a list is handed to the TypeScript.

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

type R<T> = Result<T, String>;

const CANVAS_MAX_SIDE: f64 = 4096.0;
const CANVAS_MAX_PIXELS: f64 = 16_000_000.0;

#[derive(Clone, Copy)]
struct Pt {
    x: f64,
    y: f64,
}

#[derive(Clone, Copy)]
struct Bx {
    x0: f64,
    y0: f64,
    x1: f64,
    y1: f64,
}

/// A decoded picture: its size and 8-bit RGBA rows, top down.
struct Src<'a> {
    w: f64,
    h: f64,
    rgba: &'a [u8],
}

struct Canvas {
    width: f64,
    height: f64,
    affine: [f64; 6],
    clip: Option<Vec<Pt>>,
    inverted: bool,
}

fn num(v: &Value) -> R<f64> {
    v.as_f64().ok_or_else(|| to_typescript("a number that is not a number"))
}

fn flag(v: &Value) -> bool {
    matches!(v, Value::Bool(true))
}

fn pts_of(v: &Value) -> R<Option<Vec<Pt>>> {
    match v {
        Value::Null | Value::Undefined => Ok(None),
        Value::Arr(items) => {
            let mut out = Vec::with_capacity(items.len().min(1 << 16));
            for p in items {
                let x = p.get("x").as_f64().ok_or_else(|| to_typescript("a point without an x"))?;
                let y = p.get("y").as_f64().ok_or_else(|| to_typescript("a point without a y"))?;
                out.push(Pt { x, y });
            }
            Ok(Some(out))
        }
        _ => Err(to_typescript("points that are not a list")),
    }
}

fn corners_of(v: &Value) -> R<Vec<Pt>> {
    match pts_of(v)? {
        Some(p) if p.len() == 4 => Ok(p),
        _ => Err(to_typescript("corners that are not four points")),
    }
}

fn bytes_arg(v: &Value) -> R<&[u8]> {
    v.as_bytes().ok_or_else(|| to_typescript("pixels that are not bytes"))
}

/// Math.min and Math.max over a list, as the TypeScript's spread calls give (Infinity for none).
fn min_xy(points: &[Pt], pick: fn(&Pt) -> f64) -> f64 {
    points.iter().fold(f64::INFINITY, |m, p| js::min(m, pick(p)))
}

fn max_xy(points: &[Pt], pick: fn(&Pt) -> f64) -> f64 {
    points.iter().fold(f64::NEG_INFINITY, |m, p| js::max(m, pick(p)))
}

/// boundsOf: the low and high corners of the box round some points.
fn bounds_of(points: &[Pt]) -> Bx {
    Bx {
        x0: min_xy(points, |p| p.x),
        y0: min_xy(points, |p| p.y),
        x1: max_xy(points, |p| p.x),
        y1: max_xy(points, |p| p.y),
    }
}

/// insideEvenOdd: even-odd containment of a point in a polygon.
fn inside_even_odd(p: Pt, poly: &[Pt]) -> bool {
    let n = poly.len();
    let mut inside = false;
    for i in 0..n {
        let j = if i == 0 { n - 1 } else { i - 1 };
        let a = poly[i];
        let b = poly[j];
        if (a.y > p.y) != (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x {
            inside = !inside;
        }
    }
    inside
}

/// polygonsOverlap: true when two polygons share some area (proper edge crossings, then the probes of each).
fn polygons_overlap(a: &[Pt], b: &[Pt]) -> bool {
    let cross = |p: Pt, q: Pt, r: Pt| (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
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

/// The probes of a polygon: its corners, each edge's middle, and the corners' mean.
fn probes(poly: &[Pt]) -> Vec<Pt> {
    let n = poly.len();
    let mut out: Vec<Pt> = poly.to_vec();
    for i in 0..n {
        let p = poly[i];
        let q = poly[(i + 1) % n];
        out.push(Pt { x: (p.x + q.x) / 2.0, y: (p.y + q.y) / 2.0 });
    }
    let sx = poly.iter().fold(0.0, |s, p| s + p.x);
    let sy = poly.iter().fold(0.0, |s, p| s + p.y);
    out.push(Pt { x: sx / n as f64, y: sy / n as f64 });
    out
}

/// pictureShow: the part of the picture that shows, or None when the clip leaves nothing ("clipped away").
fn picture_show(corners: &[Pt], clip: Option<&[Pt]>, inverted: bool) -> Option<Bx> {
    let bx = bounds_of(corners);
    let Some(clip) = clip else { return Some(bx) };
    if inverted {
        let cp = [Pt { x: bx.x0, y: bx.y0 }, Pt { x: bx.x1, y: bx.y0 }, Pt { x: bx.x1, y: bx.y1 }, Pt { x: bx.x0, y: bx.y1 }];
        return if cp.iter().all(|&p| inside_even_odd(p, clip)) { None } else { Some(bx) };
    }
    if !polygons_overlap(corners, clip) {
        return None;
    }
    let cb = bounds_of(clip);
    let show = Bx {
        x0: js::max(bx.x0, cb.x0),
        y0: js::max(bx.y0, cb.y0),
        x1: js::min(bx.x1, cb.x1),
        y1: js::min(bx.y1, cb.y1),
    };
    let tol = 1e-9 * js::max(js::max(1.0, bx.x1 - bx.x0), bx.y1 - bx.y0);
    if !(show.x1 - show.x0 > tol && show.y1 - show.y0 > tol) {
        return None;
    }
    Some(show)
}

/// pictureCanvas with the default caps: the canvas a picture is redrawn on, or None (null, or clipped away).
fn picture_canvas(corners: &[Pt], clip: Option<&[Pt]>, pixels_wide: f64, pixels_high: f64, inverted: bool) -> Option<Canvas> {
    if !(pixels_wide >= 1.0 && pixels_high >= 1.0) {
        return None;
    }
    let show = picture_show(corners, clip, inverted)?;
    let c0 = corners[0];
    let c1 = corners[1];
    let c3 = corners[3];
    let u = Pt { x: c1.x - c0.x, y: c1.y - c0.y };
    let v = Pt { x: c3.x - c0.x, y: c3.y - c0.y };
    let lu = js::hypot2(u.x, u.y);
    let lv = js::hypot2(v.x, v.y);
    if !(lu > 0.0 && lv > 0.0) {
        return None;
    }
    let w0 = show.x1 - show.x0;
    let h0 = show.y1 - show.y0;
    let dense = js::max(pixels_wide / lu, pixels_high / lv);
    let f = js::min(
        js::min(1.0, CANVAS_MAX_SIDE / (js::max(w0, h0) * dense)),
        (CANVAS_MAX_PIXELS / (w0 * h0 * dense * dense)).sqrt(),
    );
    let k = dense * f;
    let width = js::max(1.0, js::round(w0 * k));
    let height = js::max(1.0, js::round(h0 * k));
    let sx = width / w0;
    let sy = height / h0;
    let w = pixels_wide;
    let h = pixels_high;
    let affine = [
        (sx * u.x) / w,
        (-sy * u.y) / w,
        (-sx * v.x) / h,
        (sy * v.y) / h,
        sx * (c0.x + v.x - show.x0),
        sy * (show.y1 - c0.y - v.y),
    ];
    let to_canvas = |p: Pt| Pt { x: sx * (p.x - show.x0), y: sy * (show.y1 - p.y) };
    let clip_out = clip.map(|c| c.iter().map(|&p| to_canvas(p)).collect());
    Some(Canvas { width, height, affine, clip: clip_out, inverted })
}

/// inside_non_zero: true when (x, y) lies inside the polygon by the non-zero winding rule.
fn inside_non_zero(x: f64, y: f64, poly: &[Pt]) -> bool {
    let n = poly.len();
    let mut winding: i64 = 0;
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

/// A canvas pixel's byte as a Uint8Array stores a number: NaN and infinities are 0, else the value modulo 256.
fn to_u8(v: f64) -> u8 {
    if !v.is_finite() {
        0
    } else {
        (js::to_uint32(v) & 0xff) as u8
    }
}

/// addTap: one of the four pixels a sample mixes, its weight times alpha into the running sums (clamped to the edge).
fn add_tap(src: &Src, x: f64, y: f64, weight: f64, sums: &mut [f64; 4]) {
    if weight <= 0.0 {
        return;
    }
    let xc = js::min(js::max(x, 0.0), src.w - 1.0);
    let yc = js::min(js::max(y, 0.0), src.h - 1.0);
    let k = 4 * (yc as usize * src.w as usize + xc as usize);
    let w = weight * src.rgba[k + 3] as f64;
    sums[0] += w * src.rgba[k] as f64;
    sums[1] += w * src.rgba[k + 1] as f64;
    sums[2] += w * src.rgba[k + 2] as f64;
    sums[3] += w;
}

/// coverage: the share of pixel (x, y) whose 256 skewed points are inside.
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

/// rasterPicture's pixel core: the RGBA pixels of a `width` by `height` canvas, or None when the affine has no inverse.
fn raster(src: &Src, width: usize, height: usize, affine: &[f64; 6], clip: Option<&[Pt]>, inverted: bool) -> Option<Vec<u8>> {
    let [a, b, c, d, e, f] = *affine;
    let det = a * d - b * c;
    if !det.is_finite() || det.abs() < 1e-12 {
        return None;
    }
    let w_pic = src.w;
    let h_pic = src.h;
    let mut out = vec![0u8; width * height * 4];
    let inside = |px: f64, py: f64| -> bool {
        let dx = px - e;
        let dy = py - f;
        let u = (d * dx - c * dy) / det;
        let v = (-b * dx + a * dy) / det;
        u >= 0.0 && u <= w_pic && v >= 0.0 && v <= h_pic && (clip.map_or(true, |p| inside_non_zero(px, py, p) != inverted))
    };
    // the pixels the picture's edges and the clip's pass through, each measured
    let corners: [Pt; 4] = [
        Pt { x: a * 0.0 + c * 0.0 + e, y: b * 0.0 + d * 0.0 + f },
        Pt { x: a * w_pic + c * 0.0 + e, y: b * w_pic + d * 0.0 + f },
        Pt { x: a * w_pic + c * h_pic + e, y: b * w_pic + d * h_pic + f },
        Pt { x: a * 0.0 + c * h_pic + e, y: b * 0.0 + d * h_pic + f },
    ];
    let mut on_edge = vec![0u8; width * height];
    let mark_edge = |on_edge: &mut Vec<u8>, p: Pt, q: Pt| {
        let steps = (4.0 * js::hypot2(q.x - p.x, q.y - p.y)).ceil() + 1.0;
        let mut k = 0.0;
        while k <= steps {
            let sx = p.x + ((q.x - p.x) * k) / steps;
            let sy = p.y + ((q.y - p.y) * k) / steps;
            let ty0 = (sy - 0.5).floor();
            let ty1 = (sy + 0.5).floor();
            let tx0 = (sx - 0.5).floor();
            let tx1 = (sx + 0.5).floor();
            let mut ty = ty0;
            while ty <= ty1 {
                if ty >= 0.0 && (ty as usize) < height {
                    let mut tx = tx0;
                    while tx <= tx1 {
                        if tx >= 0.0 && (tx as usize) < width {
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
    let mut rings: Vec<&[Pt]> = vec![&corners[..]];
    if let Some(c) = clip {
        rings.push(c);
    }
    for ring in rings {
        for i in 0..ring.len() {
            mark_edge(&mut on_edge, ring[i], ring[(i + 1) % ring.len()]);
        }
    }
    for y in 0..height {
        for x in 0..width {
            let cover = if on_edge[y * width + x] != 0 {
                coverage(&inside, x as f64, y as f64)
            } else if inside(x as f64 + 0.5, y as f64 + 0.5) {
                1.0
            } else {
                0.0
            };
            if cover <= 0.0 {
                continue;
            }
            let dx = x as f64 + 0.5 - e;
            let dy = y as f64 + 0.5 - f;
            let u = js::min(js::max((d * dx - c * dy) / det, 0.0), w_pic);
            let v = js::min(js::max((-b * dx + a * dy) / det, 0.0), h_pic);
            let fx = u - 0.5;
            let fy = v - 0.5;
            let x0 = fx.floor();
            let y0 = fy.floor();
            let tx = fx - x0;
            let ty = fy - y0;
            let mut tap = [0.0f64; 4];
            add_tap(src, x0, y0, (1.0 - tx) * (1.0 - ty), &mut tap);
            add_tap(src, x0 + 1.0, y0, tx * (1.0 - ty), &mut tap);
            add_tap(src, x0, y0 + 1.0, (1.0 - tx) * ty, &mut tap);
            add_tap(src, x0 + 1.0, y0 + 1.0, tx * ty, &mut tap);
            let alpha = tap[3];
            if alpha <= 0.0 {
                continue;
            }
            let o = 4 * (y * width + x);
            out[o] = to_u8(js::round(tap[0] / alpha));
            out[o + 1] = to_u8(js::round(tap[1] / alpha));
            out[o + 2] = to_u8(js::round(tap[2] / alpha));
            out[o + 3] = to_u8(js::round(alpha * cover));
        }
    }
    Some(out)
}

/// cutPicture's geometry and pixels: a part of the picture at its own size, capped, mirrored where the fit says.
fn cut(src: &Src, left: f64, top: f64, right: f64, bottom: f64, flip_x: bool, flip_y: bool) -> Option<(usize, usize, Vec<u8>)> {
    let sx = left * src.w;
    let sy = top * src.h;
    let sw = (right - left) * src.w;
    let sh = (bottom - top) * src.h;
    if !(sw > 0.0 && sh > 0.0) {
        return None;
    }
    let mut width = js::max(1.0, js::round(sw));
    let mut height = js::max(1.0, js::round(sh));
    let f = js::min(
        js::min(1.0, CANVAS_MAX_SIDE / js::max(width, height)),
        (CANVAS_MAX_PIXELS / (width * height)).sqrt(),
    );
    if f < 1.0 {
        width = js::max(1.0, js::round(width * f));
        height = js::max(1.0, js::round(height * f));
    }
    let kx = width / sw;
    let ky = height / sh;
    let affine = [
        if flip_x { -kx } else { kx },
        0.0,
        0.0,
        if flip_y { -ky } else { ky },
        if flip_x { width + sx * kx } else { -sx * kx },
        if flip_y { height + sy * ky } else { -sy * ky },
    ];
    let w = width as usize;
    let h = height as usize;
    raster(src, w, h, &affine, None, false).map(|out| (w, h, out))
}

pub fn call(op: u32, input: &Value) -> R<Value> {
    match op {
        1424 => {
            let src = Src { w: num(input.at(1))?, h: num(input.at(2))?, rgba: bytes_arg(input.at(0))? };
            let width = num(input.at(3))? as usize;
            let height = num(input.at(4))? as usize;
            let affine_v = input.at(5).nums().ok_or_else(|| to_typescript("an affine that is not numbers"))?;
            if affine_v.len() != 6 {
                return Err(to_typescript("an affine of other than six numbers"));
            }
            let affine = [affine_v[0], affine_v[1], affine_v[2], affine_v[3], affine_v[4], affine_v[5]];
            let clip = pts_of(input.at(6))?;
            Ok(match raster(&src, width, height, &affine, clip.as_deref(), flag(input.at(7))) {
                Some(out) => Value::Bytes(out),
                None => Value::Null,
            })
        }
        1425 => {
            let src = Src { w: num(input.at(1))?, h: num(input.at(2))?, rgba: bytes_arg(input.at(0))? };
            let cut_out = cut(
                &src,
                num(input.at(3))?,
                num(input.at(4))?,
                num(input.at(5))?,
                num(input.at(6))?,
                flag(input.at(7)),
                flag(input.at(8)),
            );
            Ok(match cut_out {
                Some((w, h, out)) => Obj::new().set("width", w as f64).set("height", h as f64).set("rgba", Value::Bytes(out)).into(),
                None => Value::Null,
            })
        }
        1426 => {
            let src = Src { w: num(input.at(1))?, h: num(input.at(2))?, rgba: bytes_arg(input.at(0))? };
            let corners = corners_of(input.at(3))?;
            let clip = pts_of(input.at(4))?;
            let inverted = flag(input.at(5));
            let canvas = picture_canvas(&corners, clip.as_deref(), src.w, src.h, inverted);
            let drawn = match canvas {
                None => None,
                Some(g) => raster(&src, g.width as usize, g.height as usize, &g.affine, g.clip.as_deref(), g.inverted)
                    .map(|out| (g.width as usize, g.height as usize, out)),
            };
            Ok(match drawn {
                Some((w, h, out)) => Obj::new().set("width", w as f64).set("height", h as f64).set("rgba", Value::Bytes(out)).into(),
                None => Value::Null,
            })
        }
        _ => Err(format!("no picture op {op}")),
    }
}
