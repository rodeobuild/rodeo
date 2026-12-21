//! The marks of a ground material inside an outline (packages/site/src/ground.ts's patternSegsTs, the segments that
//! patternMarks wraps in one strokes item), module 40, op 4001.
//!
//! Input: [pattern (its index in ground.ts's PATTERNS: 0 none, 1 dots, 2 dashes, 3 dotdash, 4 rings, 5 cobbles, 6 peat,
//! 7 roots, 8 brick, 9 beds, 10 laminae, 11 crosses, 12 hatch, 13 rubble, 14 ripples, 15 wedges), outline (Float64Array of
//! x, y pairs), spacing (mm on paper), seed]. Output Float64Array: the segments, four numbers each (x0, y0, x1, y1), in the
//! order the TypeScript pushes them; an empty array for no marks. An outline, spacing or seed that is not finite, or a
//! spacing not above 0, is handed back to the TypeScript body. Math functions go through rodeo_format::js.

use rodeo_format::wasm::to_typescript;
use rodeo_format::{js, Value};
use std::cmp::Ordering;

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => marks(input),
        _ => Err(format!("no operation {own} in ground_hatch")),
    }
}

type P = (f64, f64);

fn number(input: &Value, i: usize) -> Result<f64, String> {
    input
        .at(i)
        .as_f64()
        .filter(|x| x.is_finite())
        .ok_or_else(|| to_typescript("a ground hatch input is not a finite number"))
}

/// The outline's points, read from the flat pairs; an outline that is not finite is handed back.
fn points(input: &Value) -> Result<Vec<P>, String> {
    let f = match input.at(1) {
        Value::F64s(f) => f,
        _ => return Err(to_typescript("the outline must be a Float64Array")),
    };
    if f.len() % 2 != 0 {
        return Err(to_typescript("the outline comes in pairs"));
    }
    let out: Vec<P> = f.chunks_exact(2).map(|c| (c[0], c[1])).collect();
    if out.iter().any(|p| !p.0.is_finite() || !p.1.is_finite()) {
        return Err(to_typescript("a ground hatch point is not finite"));
    }
    Ok(out)
}

/// inside(p, ring): the even-odd test, as ground.ts's inside.
fn inside(p: P, ring: &[P]) -> bool {
    let mut hit = false;
    let n = ring.len();
    let mut j = n - 1;
    for i in 0..n {
        let a = ring[i];
        let b = ring[j];
        if (a.1 > p.1) != (b.1 > p.1) && p.0 < ((b.0 - a.0) * (p.1 - a.1)) / (b.1 - a.1) + a.0 {
            hit = !hit;
        }
        j = i;
    }
    hit
}

/// spans(ring, y): the stretches of the level line at height y that lie inside the ring, as [x0, x1] pairs.
fn spans(ring: &[P], y: f64) -> Vec<(f64, f64)> {
    let mut xs: Vec<f64> = Vec::new();
    let n = ring.len();
    let mut j = n - 1;
    for i in 0..n {
        let a = ring[i];
        let b = ring[j];
        if (a.1 > y) != (b.1 > y) {
            xs.push(a.0 + ((b.0 - a.0) * (y - a.1)) / (b.1 - a.1));
        }
        j = i;
    }
    xs.sort_by(|p, q| p.partial_cmp(q).unwrap_or(Ordering::Equal));
    let mut out = Vec::new();
    let mut i = 0;
    while i + 1 < xs.len() {
        if xs[i + 1] - xs[i] > 1e-6 {
            out.push((xs[i], xs[i + 1]));
        }
        i += 2;
    }
    out
}

/// hash(i, j, k): a repeatable number from 0 to 1 for a cell of a grid (ground.ts's hash, the same integer maths).
fn hash(i: f64, j: f64, k: f64) -> f64 {
    let mut h = js::to_int32(i * 374761393.0 + j * 668265263.0 + k * 2147483647.0);
    h = (h ^ ((h as u32 >> 13) as i32)).wrapping_mul(1274126177);
    ((h ^ ((h as u32 >> 16) as i32)) as u32 as f64) / 4294967296.0
}

/// Pushes one segment (x0, y0, x1, y1).
fn seg(segs: &mut Vec<f64>, a: P, b: P) {
    segs.push(a.0);
    segs.push(a.1);
    segs.push(b.0);
    segs.push(b.1);
}

/// dot(x, y): a short horizontal stroke, the mark of a grain.
fn dot(segs: &mut Vec<f64>, x: f64, y: f64) {
    seg(segs, (x - 0.13, y), (x + 0.13, y));
}

/// ring(x, y, rad, r, sides): a wobbly closed loop of `sides` strokes.
fn ring(segs: &mut Vec<f64>, x: f64, y: f64, rad: f64, r: &dyn Fn(f64) -> f64, sides: usize) {
    let sf = sides as f64;
    let pts: Vec<P> = (0..sides)
        .map(|i| {
            let t = (i as f64 / sf) * 2.0 * std::f64::consts::PI + r(7.0) * 3.0;
            let k = rad * (0.78 + 0.44 * r(10.0 + i as f64));
            (x + k * js::cos(t), y + k * 0.8 * js::sin(t))
        })
        .collect();
    for i in 0..sides {
        seg(segs, pts[i], pts[(i + 1) % sides]);
    }
}

struct Area {
    ring: Vec<P>,
    x0: f64,
    x1: f64,
    y0: f64,
    y1: f64,
    seed: f64,
}

impl Area {
    /// scatter(dx, dy, jitter, mark): calls `mark` at the points of a staggered, jittered grid of pitch (dx, dy) that fall
    /// inside the outline, well clear of its edge.
    fn scatter(&self, segs: &mut Vec<f64>, dx: f64, dy: f64, jitter: f64, mark: &mut dyn FnMut(&mut Vec<f64>, f64, f64, &dyn Fn(f64) -> f64)) {
        let rows = ((self.y1 - self.y0) / dy).ceil();
        let cols = ((self.x1 - self.x0) / dx).ceil() + 1.0;
        let jmax = js::max(1.0, rows);
        let mut j = 0.0;
        while j < jmax {
            let mut i = 0.0;
            while i < cols {
                let (ii, jj, seed) = (i, j, self.seed);
                let r = move |k: f64| hash(ii, jj, seed * 31.0 + k);
                let x = self.x0 + (i + (if j % 2.0 != 0.0 { 0.5 } else { 0.0 }) + (r(1.0) - 0.5) * jitter) * dx;
                let y = if rows <= 1.0 { (self.y0 + self.y1) / 2.0 } else { self.y1 - (j + 0.5 + (r(2.0) - 0.5) * jitter) * dy };
                let m = js::min(dx, dy) * 0.3;
                if inside((x, y), &self.ring) && inside((x - m, y), &self.ring) && inside((x + m, y), &self.ring) {
                    mark(segs, x, y, &r);
                }
                i += 1.0;
            }
            j += 1.0;
        }
    }

    /// levels(dy, dash): level lines every dy, each cut to the outline, drawn whole or as dashes. Returns their heights.
    fn levels(&self, segs: &mut Vec<f64>, dy: f64, dash: Option<(f64, f64)>) -> Vec<f64> {
        let mut ys = Vec::new();
        let mut y = self.y1 - dy * 0.6;
        let mut j = 0.0;
        while y > self.y0 + dy * 0.2 {
            ys.push(y);
            for (a, b) in spans(&self.ring, y) {
                match dash {
                    None => seg(segs, (a, y), (b, y)),
                    Some((on, off)) => {
                        let mut x = a + (if j % 2.0 != 0.0 { on * 0.6 } else { 0.0 }) + hash(j, 0.0, self.seed) * off;
                        while x < b {
                            seg(segs, (x, y), (js::min(b, x + on), y));
                            x += on + off;
                        }
                    }
                }
            }
            y -= dy;
            j += 1.0;
        }
        ys
    }

    /// hatch(angle, gap): parallel lines `gap` apart at `angle` degrees, cut to the outline.
    fn hatch(&self, segs: &mut Vec<f64>, angle: f64, gap: f64) {
        let t = (angle * std::f64::consts::PI) / 180.0;
        let c = js::cos(t);
        let n = js::sin(t);
        let turned: Vec<P> = self.ring.iter().map(|p| (p.0 * c + p.1 * n, -p.0 * n + p.1 * c)).collect();
        let lo = js::min_of(&turned.iter().map(|p| p.1).collect::<Vec<f64>>());
        let hi = js::max_of(&turned.iter().map(|p| p.1).collect::<Vec<f64>>());
        let mut y = (lo / gap).ceil() * gap + gap * 0.5;
        while y < hi {
            for (a, b) in spans(&turned, y) {
                seg(segs, (a * c - y * n, a * n + y * c), (b * c - y * n, b * n + y * c));
            }
            y += gap;
        }
    }
}

const PATTERNS: usize = 16;

fn marks(input: &Value) -> Result<Value, String> {
    let code = number(input, 0)?;
    if code < 0.0 || code >= PATTERNS as f64 || code.fract() != 0.0 {
        return Err(to_typescript("an unknown ground pattern"));
    }
    let code = code as usize;
    let outline = points(input)?;
    let spacing = number(input, 2)?;
    let seed = number(input, 3)?;
    if code == 0 || outline.len() < 3 {
        return Ok(Value::F64s(Vec::new()));
    }
    if !(spacing > 0.0) {
        return Err(to_typescript("the spacing is not above 0"));
    }
    let xs: Vec<f64> = outline.iter().map(|p| p.0).collect();
    let ys: Vec<f64> = outline.iter().map(|p| p.1).collect();
    let x0 = js::min_of(&xs);
    let x1 = js::max_of(&xs);
    let y0 = js::min_of(&ys);
    let y1 = js::max_of(&ys);
    if x1 - x0 < spacing * 0.6 || y1 - y0 < spacing * 0.35 {
        return Ok(Value::F64s(Vec::new()));
    }
    let mut segs: Vec<f64> = Vec::new();
    // a large outline gets wider-spaced marks, so that no layer is more than a few thousand of them
    let s = spacing * js::max(1.0, (((x1 - x0) * (y1 - y0)) / (spacing * spacing) / 2500.0).sqrt());
    let a = Area { ring: outline, x0, x1, y0, y1, seed };
    let sg = &mut segs;
    match code {
        1 => a.scatter(sg, s * 0.62, s * 0.62, 0.9, &mut |g, x, y, _| dot(g, x, y)),
        2 => a.scatter(sg, s * 1.5, s * 0.62, 0.25, &mut |g, x, y, _| seg(g, (x - s * 0.33, y), (x + s * 0.33, y))),
        3 => a.scatter(sg, s * 1.1, s * 0.7, 0.4, &mut |g, x, y, r| {
            if r(3.0) < 0.45 {
                seg(g, (x - s * 0.24, y), (x + s * 0.24, y));
            } else {
                dot(g, x, y);
            }
        }),
        4 => a.scatter(sg, s * 1.05, s * 0.95, 0.7, &mut |g, x, y, r| ring(g, x, y, s * (0.16 + 0.16 * r(4.0)), r, 7)),
        5 => a.scatter(sg, s * 2.3, s * 1.7, 0.6, &mut |g, x, y, r| ring(g, x, y, s * (0.42 + 0.34 * r(4.0)), r, 8)),
        6 => a.scatter(sg, s * 1.5, s * 0.7, 0.35, &mut |g, x, y, r| {
            seg(g, (x - s * 0.36, y), (x + s * 0.36, y));
            if r(3.0) < 0.6 {
                seg(g, (x, y), (x, y + s * 0.2));
            }
        }),
        7 => a.scatter(sg, s * 1.15, s * 0.85, 0.8, &mut |g, x, y, r| {
            if r(3.0) < 0.4 {
                seg(g, (x - s * 0.14, y + s * 0.2), (x, y));
                seg(g, (x, y), (x + s * 0.14, y + s * 0.2));
            } else {
                dot(g, x, y);
            }
        }),
        8 => {
            let ys = a.levels(sg, s * 1.1, None);
            for (j, &y) in ys.iter().enumerate() {
                let below = ys.get(j + 1).copied().unwrap_or(y - s * 1.1);
                let jj = (j as f64) % 2.0;
                for (l, r) in spans(&a.ring, (y + below) / 2.0) {
                    let off = jj * s * 1.4;
                    let mut x = ((l - off) / (s * 2.8)).ceil() * s * 2.8 + off;
                    while x < r {
                        if x > l && inside((x, below + 0.05), &a.ring) {
                            seg(sg, (x, y), (x, below));
                        }
                        x += s * 2.8;
                    }
                }
            }
        }
        9 => {
            a.levels(sg, s * 1.25, None);
            a.scatter(sg, s * 0.9, s * 1.25, 0.7, &mut |g, x, y, _| dot(g, x, y));
        }
        10 => {
            a.levels(sg, s * 0.5, Some((s * 1.9, s * 0.5)));
        }
        11 => a.scatter(sg, s * 1.35, s * 1.2, 0.7, &mut |g, x, y, r| {
            let t = r(3.0) * std::f64::consts::PI;
            let k = s * 0.2;
            let (c, sn) = (js::cos(t), js::sin(t));
            seg(g, (x - k * c, y - k * sn), (x + k * c, y + k * sn));
            seg(g, (x + k * sn, y - k * c), (x - k * sn, y + k * c));
        }),
        12 => a.hatch(sg, 55.0, s * 0.95),
        13 => {
            a.hatch(sg, 45.0, s * 1.5);
            a.scatter(sg, s * 1.7, s * 1.4, 0.8, &mut |g, x, y, r| ring(g, x, y, s * (0.2 + 0.2 * r(4.0)), r, 3));
        }
        14 => {
            a.levels(sg, s * 0.75, Some((s * 2.4, s * 0.9)));
        }
        15 => a.scatter(sg, s * 1.3, s * 1.15, 0.8, &mut |g, x, y, r| {
            if r(3.0) < 0.35 {
                ring(g, x, y, s * 0.22, r, 3);
            } else {
                dot(g, x, y);
            }
        }),
        _ => {}
    }
    Ok(Value::F64s(segs))
}
