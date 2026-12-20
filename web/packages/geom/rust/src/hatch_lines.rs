//! The hatch and tile generation of the 2D redraw, step for step with ../src/hatchLines.ts. Module 80 holds the hatch
//! lines: `visible` (op 8000, the lines of drawHatch inside the visible box, family by family) and `clipped` (op 8001,
//! the Hatch tool's cut of each family to an outline). Module 81 holds the tile cells: `cells` (op 8100, the origins of
//! drawTile's repeats). Each gives the TypeScript body's answer element for element, with the same arithmetic: Math.hypot
//! through js::hypot2, Math.min and Math.max through js::min and js::max, Math.cos and Math.sin through js::cos and
//! js::sin, and the sort through js::sort_by (V8's own sort).

use rodeo_format::js;
use rodeo_format::Value;

/// Numbers per packed family: base.x, base.y, offset.x, offset.y, period.x, period.y, dash.
const FAMILY_STRIDE: usize = 7;
/// Most hatch segments drawn for one object in one frame (MAX_HATCH_SEGMENTS).
const MAX_HATCH_SEGMENTS: f64 = 20000.0;
/// Most lines of one family counted across a visible box (MAX_FAMILY_LINES).
const MAX_FAMILY_LINES: f64 = 20000.0;
/// Most tile repeats drawn for one object in one frame (MAX_TILE_CELLS).
const MAX_TILE_CELLS: f64 = 4000.0;
/// Most steps (lines and dashes) the clipped cut takes for one call; past it the call is refused, as a too-big cut is.
const MAX_CLIP_STEPS: f64 = 10_000_000.0;

/// Module 80's operations, by own op (op 8000 + own).
pub fn call(own: u32, input: Value) -> Result<Value, String> {
    match own {
        0 => visible(&input),
        1 => clipped(&input),
        _ => Err(format!("no operation {}", 8000 + own)),
    }
}

/// Module 81's operations, by own op (op 8100 + own).
pub fn call_tiles(own: u32, input: Value) -> Result<Value, String> {
    match own {
        0 => cells(&input),
        _ => Err(format!("no operation {}", 8100 + own)),
    }
}

/// visibleHatchLines: input [box (x0, y0, x1, y1), families (7 each), [s, minGapPx, maxSegs]].
/// Answer [ends (4 per segment), counts (per family: -1 when left out)].
fn visible(input: &Value) -> Result<Value, String> {
    let bx = input.at(0).nums().ok_or("the box is numbers")?;
    let fams = input.at(1).nums().ok_or("the families are numbers")?;
    let params = input.at(2).nums().ok_or("the parameters are numbers")?;
    if bx.len() != 4 || fams.len() % FAMILY_STRIDE != 0 || params.len() != 3 {
        return Err(rodeo_format::wasm::to_typescript("the flat hatch does not line up"));
    }
    let (x0, y0, x1, y1) = (bx[0], bx[1], bx[2], bx[3]);
    let corners = [x0, y0, x1, y0, x1, y1, x0, y1];
    let (s, min_gap, max_segs) = (params[0], params[1], params[2]);
    let n = fams.len() / FAMILY_STRIDE;
    let mut ends: Vec<f64> = Vec::new();
    let mut counts: Vec<f64> = Vec::new();
    let mut segs = 0.0f64;
    for f in 0..n {
        let o = f * FAMILY_STRIDE;
        let (bxv, byv) = (fams[o], fams[o + 1]);
        let (ox, oy) = (fams[o + 2], fams[o + 3]);
        let (px, py) = (fams[o + 4], fams[o + 5]);
        let dash = fams[o + 6];
        let len = js::hypot2(px, py);
        if !(len > 0.0) {
            counts.push(-1.0);
            continue;
        }
        let ux = px / len;
        let uy = py / len;
        // spacing between neighbouring lines, across them
        let gap = oy * ux - ox * uy;
        // a family whose lines lie on each other (gap 0) has no line range to walk: left out, as one packed closer than minGapPx
        if gap == 0.0 || gap.abs() * s < min_gap {
            counts.push(-1.0);
            continue;
        }
        // lines j whose across-coordinate falls inside the visible box
        let mut lo = f64::INFINITY;
        let mut hi = f64::NEG_INFINITY;
        for i in (0..8).step_by(2) {
            let v = ((corners[i + 1] - byv) * ux - (corners[i] - bxv) * uy) / gap;
            lo = js::min(lo, v);
            hi = js::max(hi, v);
        }
        // a family with more lines than the box can hold at its spacing (a gap near zero) is left out, as one packed
        // closer than minGapPx: the redraw never has so many lines, and the loop would not end
        if (hi.floor() - lo.ceil()) > MAX_FAMILY_LINES {
            counts.push(-1.0);
            continue;
        }
        let on = dash * len;
        let mut count = 0.0f64;
        let mut j = lo.ceil();
        while j <= hi && segs < max_segs {
            let jc = j;
            j += 1.0;
            let qx = bxv + jc * ox;
            let qy = byv + jc * oy;
            let mut t0 = f64::INFINITY;
            let mut t1 = f64::NEG_INFINITY;
            for i in (0..8).step_by(2) {
                let t = (corners[i] - qx) * ux + (corners[i + 1] - qy) * uy;
                t0 = js::min(t0, t);
                t1 = js::max(t1, t);
            }
            if dash >= 1.0 {
                ends.extend_from_slice(&[qx + t0 * ux, qy + t0 * uy, qx + t1 * ux, qy + t1 * uy]);
                segs += 1.0;
                count += 1.0;
                continue;
            }
            if on <= 0.0 {
                continue;
            }
            let mut m = (t0 / len).floor();
            while m * len <= t1 && segs < max_segs {
                let mc = m;
                m += 1.0;
                let a = js::max(t0, mc * len);
                let e = js::min(t1, mc * len + on);
                if e <= a {
                    continue;
                }
                ends.extend_from_slice(&[qx + a * ux, qy + a * uy, qx + e * ux, qy + e * uy]);
                segs += 1.0;
                count += 1.0;
            }
        }
        counts.push(count);
    }
    Ok(Value::Arr(vec![Value::F64s(ends), Value::F64s(counts)]))
}

/// clippedHatchLines: input [outline (x, y pairs), families (7 each), origin (x, y), [angle, scale, max]].
/// Answer [ends (4 per piece), family index per piece], or null when the cut is refused (more than `max` pieces, a
/// family with more lines than `max`, or more than MAX_CLIP_STEPS steps).
fn clipped(input: &Value) -> Result<Value, String> {
    let outline = input.at(0).nums().ok_or("the outline is numbers")?;
    let fams = input.at(1).nums().ok_or("the families are numbers")?;
    let origin = input.at(2).nums().ok_or("the origin is numbers")?;
    let params = input.at(3).nums().ok_or("the parameters are numbers")?;
    if outline.len() % 2 != 0 || fams.len() % FAMILY_STRIDE != 0 || origin.len() != 2 || params.len() != 3 {
        return Err(rodeo_format::wasm::to_typescript("the flat outline does not line up"));
    }
    let (angle, scale, max) = (params[0], params[1], params[2]);
    let t = (angle * std::f64::consts::PI) / 180.0;
    let cos = js::cos(t);
    let sin = js::sin(t);
    // turn: (x cos - y sin) * scale, (x sin + y cos) * scale
    let turn = |x: f64, y: f64| -> (f64, f64) { ((x * cos - y * sin) * scale, (x * sin + y * cos) * scale) };
    let m = outline.len() / 2;
    let mut out = Clip { ends: Vec::new(), family: Vec::new() };
    let mut steps = 0.0f64;
    let n = fams.len() / FAMILY_STRIDE;
    for f in 0..n {
        let o = f * FAMILY_STRIDE;
        let dash = fams[o + 6];
        let (along_x, along_y) = turn(fams[o + 4], fams[o + 5]);
        let period = js::hypot2(along_x, along_y);
        if !(period > 0.0) || !(dash > 0.0) {
            continue;
        }
        let ux = along_x / period;
        let uy = along_y / period;
        let nx = -uy;
        let ny = ux;
        let (off_x, off_y) = turn(fams[o + 2], fams[o + 3]);
        // how far apart the lines lie, across them
        let step = off_x * nx + off_y * ny;
        if !(step.abs() > 1e-9) {
            continue;
        }
        let (base_x, base_y) = turn(fams[o], fams[o + 1]);
        let p0x = origin[0] + base_x;
        let p0y = origin[1] + base_y;
        let mut lo = f64::INFINITY;
        let mut hi = f64::NEG_INFINITY;
        for i in 0..m {
            let k = ((outline[2 * i] - p0x) * nx + (outline[2 * i + 1] - p0y) * ny) / step;
            lo = js::min(lo, k);
            hi = js::max(hi, k);
        }
        if hi.floor() - lo.ceil() > max {
            return Ok(Value::Null);
        }
        let piece_len = js::min(1.0, dash) * period;
        let mut k = lo.ceil();
        while k <= hi.floor() {
            let kc = k;
            k += 1.0;
            steps += 1.0;
            if steps > MAX_CLIP_STEPS {
                return Ok(Value::Null);
            }
            // line k runs through q along u; its dashes start at q
            let qx = p0x + kc * off_x;
            let qy = p0y + kc * off_y;
            let mut at: Vec<f64> = Vec::new();
            for i in 0..m {
                let j = (i + 1) % m;
                let (ax, ay) = (outline[2 * i], outline[2 * i + 1]);
                let (bx, by) = (outline[2 * j], outline[2 * j + 1]);
                let sa = (ax - qx) * nx + (ay - qy) * ny;
                let sb = (bx - qx) * nx + (by - qy) * ny;
                // an edge crosses when its ends lie on different sides (a point on the line counts as below it)
                if (sa > 0.0) == (sb > 0.0) {
                    continue;
                }
                let r = sa / (sa - sb);
                at.push((ax + (bx - ax) * r - qx) * ux + (ay + (by - ay) * r - qy) * uy);
            }
            js::sort_by(&mut at, |x: &f64, y: &f64| *x - *y);
            let mut p = 0;
            while p + 1 < at.len() {
                let s0 = at[p];
                let s1 = at[p + 1];
                p += 2;
                if dash >= 1.0 {
                    if !out.piece(qx, qy, ux, uy, s0, s1, f, max) {
                        return Ok(Value::Null);
                    }
                    continue;
                }
                let mut c = (s0 / period).floor();
                while c * period < s1 {
                    let cc = c;
                    c += 1.0;
                    steps += 1.0;
                    if steps > MAX_CLIP_STEPS {
                        return Ok(Value::Null);
                    }
                    if !out.piece(qx, qy, ux, uy, js::max(s0, cc * period), js::min(s1, cc * period + piece_len), f, max) {
                        return Ok(Value::Null);
                    }
                }
            }
        }
    }
    Ok(Value::Arr(vec![Value::F64s(out.ends), Value::F64s(out.family)]))
}

/// The pieces of a clipped cut, in order.
struct Clip {
    ends: Vec<f64>,
    family: Vec<f64>,
}

impl Clip {
    /// One piece from s0 to s1 along the line through q (direction u), unless it is too short to draw; false when the
    /// pieces are full (max).
    #[allow(clippy::too_many_arguments)]
    fn piece(&mut self, qx: f64, qy: f64, ux: f64, uy: f64, s0: f64, s1: f64, f: usize, max: f64) -> bool {
        if !(s1 - s0 > 1e-9) {
            return true;
        }
        if (self.family.len() as f64) >= max {
            return false;
        }
        self.ends.extend_from_slice(&[qx + ux * s0, qy + uy * s0, qx + ux * s1, qy + uy * s1]);
        self.family.push(f as f64);
        true
    }
}

/// tileCellOrigins: input [box (x0, y0, x1, y1), u (x, y), v (x, y), frame (a, b, c, d, e, f)].
/// Answer: the origin (e, f) of each repeat, row by row (i outer, j inner), at most MAX_TILE_CELLS.
fn cells(input: &Value) -> Result<Value, String> {
    let bx = input.at(0).nums().ok_or("the box is numbers")?;
    let uv = input.at(1).nums().ok_or("u is numbers")?;
    let vv = input.at(2).nums().ok_or("v is numbers")?;
    let fr = input.at(3).nums().ok_or("the frame is numbers")?;
    if bx.len() != 4 || uv.len() != 2 || vv.len() != 2 || fr.len() != 6 {
        return Err(rodeo_format::wasm::to_typescript("the flat tile does not line up"));
    }
    let (ux, uy) = (uv[0], uv[1]);
    let (vx, vy) = (vv[0], vv[1]);
    let (fa, fb, fc, fd, fe, ff) = (fr[0], fr[1], fr[2], fr[3], fr[4], fr[5]);
    let corners = [bx[0], bx[1], bx[2], bx[1], bx[2], bx[3], bx[0], bx[3]];
    let det = ux * vy - vx * uy;
    let mut i0 = f64::INFINITY;
    let mut i1 = f64::NEG_INFINITY;
    let mut j0 = f64::INFINITY;
    let mut j1 = f64::NEG_INFINITY;
    for n in (0..8).step_by(2) {
        let i = (vy * corners[n] - vx * corners[n + 1]) / det;
        let j = (ux * corners[n + 1] - uy * corners[n]) / det;
        i0 = js::min(i0, i);
        i1 = js::max(i1, i);
        j0 = js::min(j0, j);
        j1 = js::max(j1, j);
    }
    let mut out: Vec<f64> = Vec::new();
    let mut cells = 0.0f64;
    let mut i = i0.floor() - 1.0;
    while i <= i1.ceil() + 1.0 && cells < MAX_TILE_CELLS {
        let ic = i;
        i += 1.0;
        let mut j = j0.floor() - 1.0;
        while j <= j1.ceil() + 1.0 && cells < MAX_TILE_CELLS {
            let jc = j;
            j += 1.0;
            cells += 1.0;
            let sx = ic * ux + jc * vx;
            let sy = ic * uy + jc * vy;
            out.push(fe + fa * sx + fc * sy);
            out.push(ff + fb * sx + fd * sy);
        }
    }
    Ok(Value::F64s(out))
}
