//! The Hatch editor's preview (module 44, op 4401 segments), ported step for step from ../src/hatchPreview.ts, which keeps
//! the TypeScript body (segmentsTs). The editor's paintHatch (web/src/app/hatchEditor.ts) draws the segments on a canvas;
//! the lines it works out are here.
//!
//! Input: the hatch's families packed as hatchLines.ts packs them, FAMILY_STRIDE (7) numbers each: base.x, base.y,
//! offset.x, offset.y, period.x, period.y, dash. Output (F64s): the span of the preview tile first, or -1 when no family has
//! a usable spacing (the editor draws the ground and stops). Then for each family in order: its segment count n, then n
//! segments of four numbers (x0, y0, x1, y1). A family left out (no period, spacing at or under MIN_SPACING, or the segment
//! budget spent) gives a count of 0. The budget is MAX_SEGMENTS across the whole preview.

use rodeo_format::js;
use rodeo_format::Value;

/// Below this gap (world units) a family is not drawn (MIN_SPACING in hatchEditor.ts).
const MIN_SPACING: f64 = 1e-4;
/// Most segments drawn across the whole preview (MAX_SEGMENTS in hatchEditor.ts).
const MAX_SEGMENTS: usize = 40000;
const STRIDE: usize = 7;

pub fn call(own: u32, input: Value) -> Result<Value, String> {
    let v = input.nums().ok_or("the hatch preview's numbers")?;
    match own {
        1 => Ok(Value::F64s(segments(&v))),
        _ => Err(format!("no operation {}", 4400 + own)),
    }
}

fn segments(v: &[f64]) -> Vec<f64> {
    let nf = v.len() / STRIDE;
    let fam = |i: usize| &v[STRIDE * i..STRIDE * i + STRIDE];
    // the gap between a family's lines: the distance of its offset's perpendicular to the period (0 with no period)
    let gaps: Vec<f64> = (0..nf)
        .map(|i| {
            let f = fam(i);
            let len = js::hypot(&[f[4], f[5]]);
            if len > 0.0 {
                ((f[3] * f[4] - f[2] * f[5]) / len).abs()
            } else {
                0.0
            }
        })
        .collect();
    let usable: Vec<f64> = gaps.iter().copied().filter(|&g| g > MIN_SPACING).collect();
    if usable.is_empty() {
        return vec![-1.0];
    }
    // enough of it to see the pattern: eight of the closest lines across, more for wider levels
    let least = js::min_of(&usable);
    let span = js::min(40.0 * least, js::max(8.0 * least, js::max_of(&usable)));
    let corners = [(0.0, 0.0), (span, 0.0), (span, span), (0.0, span)];
    let mut out = vec![span];
    let mut segs = 0usize;
    for i in 0..nf {
        let f = fam(i);
        let (bx, by, ox, oy, px, py, dash) = (f[0], f[1], f[2], f[3], f[4], f[5], f[6]);
        let len = js::hypot(&[px, py]);
        let gap = gaps[i];
        if !(len > 0.0) || gap <= MIN_SPACING || segs >= MAX_SEGMENTS {
            out.push(0.0);
            continue;
        }
        let (ux, uy) = (px / len, py / len);
        let signed = oy * ux - ox * uy;
        let mut lo = f64::INFINITY;
        let mut hi = f64::NEG_INFINITY;
        for &(cx, cy) in &corners {
            let v = ((cy - by) * ux - (cx - bx) * uy) / signed;
            lo = js::min(lo, v);
            hi = js::max(hi, v);
        }
        let on = dash * len;
        let mut coords: Vec<f64> = Vec::new();
        let mut j = lo.ceil();
        while j <= hi && segs < MAX_SEGMENTS {
            let x = bx + j * ox;
            let y = by + j * oy;
            let mut t0 = f64::INFINITY;
            let mut t1 = f64::NEG_INFINITY;
            for &(cx, cy) in &corners {
                let t = (cx - x) * ux + (cy - y) * uy;
                t0 = js::min(t0, t);
                t1 = js::max(t1, t);
            }
            if dash >= 1.0 {
                coords.extend_from_slice(&[x + t0 * ux, y + t0 * uy, x + t1 * ux, y + t1 * uy]);
                segs += 1;
            } else if !(on <= 0.0) {
                let mut n = (t0 / len).floor();
                while n * len <= t1 && segs < MAX_SEGMENTS {
                    let a = js::max(t0, n * len);
                    let e = js::min(t1, n * len + on);
                    if !(e <= a) {
                        coords.extend_from_slice(&[x + a * ux, y + a * uy, x + e * ux, y + e * uy]);
                        segs += 1;
                    }
                    n += 1.0;
                }
            }
            j += 1.0;
        }
        out.push((coords.len() / 4) as f64);
        out.extend_from_slice(&coords);
    }
    out
}
