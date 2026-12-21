//! The label placement of the Tide Forces study (packages/site/src/studies... kinds/tideForces.ts's label, its clearOf and
//! insideSea), module 41, op 4101: the first spot, of the turns and gaps the TypeScript tries in turn, where a line of text
//! is clear of the picture's discs, its pulls, the sea, the dots on the bulges and the other texts already placed.
//!
//! Input: [centre x, centre y, re (the Earth's radius, paper mm), R (the sea's mean radius), M, S (the pulls in metres),
//! a (the phase angle, degrees), w (the text's width), h (its height), anchor x, anchor y, prefer (degrees), gap (mm),
//! discs (Float64Array: x, y, r per disc), boxes (x0, y0, x1, y1 per placed text), dots (x, y per point), segs (x0, y0,
//! x1, y1 per pull line)].
//! Output Float64Array: [found (1 or 0), at x, at y, align (0 left, 1 centre, 2 right), valign (0 top, 1 middle, 2 bottom)];
//! found 0 means no spot is clear, and the other numbers are 0. A value that is not finite is handed back to the TypeScript.
//! Math functions go through rodeo_format::js; Math.hypot is js::hypot.

use rodeo_format::wasm::to_typescript;
use rodeo_format::{js, Value};

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => place(input),
        _ => Err(format!("no operation {own} in tide_label")),
    }
}

const RAD: f64 = std::f64::consts::PI / 180.0;
const EXAGGERATION: f64 = 0.34;
const MARGIN: f64 = 0.4;

fn number(input: &Value, i: usize) -> Result<f64, String> {
    let x = input
        .at(i)
        .as_f64()
        .ok_or_else(|| to_typescript("a tide label input is not a number"))?;
    if !x.is_finite() {
        return Err(to_typescript("a tide label input is not finite"));
    }
    Ok(x)
}

fn floats(input: &Value, i: usize, per: usize) -> Result<Vec<f64>, String> {
    match input.at(i) {
        Value::F64s(f) if f.len() % per == 0 && f.iter().all(|x| x.is_finite()) => Ok(f.clone()),
        _ => Err(to_typescript("a tide label list is not a finite Float64Array of the right size")),
    }
}

/// seaFactor(M, S, a, theta) of seaOutline.ts.
fn sea_factor(m_pull: f64, s_pull: f64, a: f64, theta: f64) -> f64 {
    let m = m_pull / (m_pull + s_pull);
    let s = s_pull / (m_pull + s_pull);
    1.0 + EXAGGERATION * (m * js::cos(2.0 * (theta - a) * RAD) + s * js::cos(2.0 * theta * RAD))
}

/// Everything a placement looks at: the picture's centre and sea, and what is drawn so far.
struct Scene {
    cx: f64,
    cy: f64,
    re: f64,
    big_r: f64,
    m_pull: f64,
    s_pull: f64,
    a: f64,
    discs: Vec<[f64; 3]>,
    boxes: Vec<[f64; 4]>,
    dots: Vec<(f64, f64)>,
    segs: Vec<[f64; 4]>,
}

impl Scene {
    /// insideSea: the point is within the Earth, or within the sea's outline at its angle.
    fn inside_sea(&self, px: f64, py: f64) -> bool {
        let dx = px - self.cx;
        let dy = py - self.cy;
        let r = js::hypot(&[dx, dy]);
        if r < self.re {
            return true;
        }
        let theta = js::atan2(dy, dx) / RAD;
        r < self.big_r * sea_factor(self.m_pull, self.s_pull, self.a, theta)
    }

    /// clearOf: the box lies clear of the other texts, the discs, the sea, the dots and the pull lines.
    fn clear_of(&self, b: [f64; 4]) -> bool {
        let m = MARGIN;
        let [bx0, by0, bx1, by1] = b;
        for o in &self.boxes {
            if bx0 < o[2] + m && o[0] < bx1 + m && by0 < o[3] + m && o[1] < by1 + m {
                return false;
            }
        }
        for d in &self.discs {
            let nx = js::max(bx0, js::min(d[0], bx1));
            let ny = js::max(by0, js::min(d[1], by1));
            if js::hypot(&[nx - d[0], ny - d[1]]) < d[2] + m {
                return false;
            }
        }
        let mx = (bx0 + bx1) / 2.0;
        let my = (by0 + by1) / 2.0;
        let probes = [(bx0, by0), (bx1, by0), (bx0, by1), (bx1, by1), (mx, by0), (mx, by1), (bx0, my), (bx1, my), (mx, my)];
        if probes.iter().any(|&(x, y)| self.inside_sea(x, y)) {
            return false;
        }
        for &(x, y) in &self.dots {
            if x > bx0 - m && x < bx1 + m && y > by0 - m && y < by1 + m {
                return false;
            }
        }
        for s in &self.segs {
            let (ax, ay, cx, cy) = (s[0], s[1], s[2], s[3]);
            for i in 0..=16 {
                let i = i as f64;
                let qx = ax + ((cx - ax) * i) / 16.0;
                let qy = ay + ((cy - ay) * i) / 16.0;
                if qx > bx0 - m && qx < bx1 + m && qy > by0 - m && qy < by1 + m {
                    return false;
                }
            }
        }
        true
    }
}

/// boxOf: the box a line of text takes, as draw.ts measures it (the width is w, the height h).
fn box_of(w: f64, h: f64, x: f64, y: f64, align: u8, valign: u8) -> [f64; 4] {
    let dx = match align {
        1 => -w / 2.0,
        2 => -w,
        _ => 0.0,
    };
    let dy = match valign {
        0 => -h,
        1 => -h / 2.0,
        _ => 0.0,
    };
    [x + dx, y + dy, x + dx + w, y + dy + h]
}

fn place(input: &Value) -> Result<Value, String> {
    let discs = floats(input, 13, 3)?;
    let boxes = floats(input, 14, 4)?;
    let dots = floats(input, 15, 2)?;
    let segs = floats(input, 16, 4)?;
    let scene = Scene {
        cx: number(input, 0)?,
        cy: number(input, 1)?,
        re: number(input, 2)?,
        big_r: number(input, 3)?,
        m_pull: number(input, 4)?,
        s_pull: number(input, 5)?,
        a: number(input, 6)?,
        discs: discs.chunks_exact(3).map(|c| [c[0], c[1], c[2]]).collect(),
        boxes: boxes.chunks_exact(4).map(|c| [c[0], c[1], c[2], c[3]]).collect(),
        dots: dots.chunks_exact(2).map(|c| (c[0], c[1])).collect(),
        segs: segs.chunks_exact(4).map(|c| [c[0], c[1], c[2], c[3]]).collect(),
    };
    let w = number(input, 7)?;
    let h = number(input, 8)?;
    let ax = number(input, 9)?;
    let ay = number(input, 10)?;
    let prefer = number(input, 11)?;
    let gap = number(input, 12)?;

    // the turns: 0, then 20, -20, 40, -40 ... 180, -180 degrees off the preferred direction
    let mut turns = vec![0.0];
    for k in 1..=9 {
        turns.push(20.0 * k as f64);
        turns.push(-20.0 * k as f64);
    }
    for extra in [0.0, 1.5, 3.0, 5.5, 8.0, 11.0, 15.0] {
        for o in &turns {
            let beta = prefer + o;
            let cb = js::cos(beta * RAD);
            let sb = js::sin(beta * RAD);
            let align: u8 = if cb > 0.3 {
                0
            } else if cb < -0.3 {
                2
            } else {
                1
            };
            let valign: u8 = if sb > 0.3 {
                2
            } else if sb < -0.3 {
                0
            } else {
                1
            };
            let d = gap + extra;
            let (x, y) = (ax + cb * d, ay + sb * d);
            let b = box_of(w, h, x, y, align, valign);
            if scene.clear_of(b) {
                return Ok(Value::F64s(vec![1.0, x, y, align as f64, valign as f64]));
            }
        }
    }
    Ok(Value::F64s(vec![0.0, 0.0, 0.0, 0.0, 0.0]))
}
