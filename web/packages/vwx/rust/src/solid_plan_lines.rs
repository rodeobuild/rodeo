//! solidPlanLines.ts in Rust, number for number: the edges of a solid's bodies from above, four numbers a line, from the
//! polylines its body records keep (bodyWire.ts: section 0 the points, sections 13 and 14 the runs of them).

use crate::dview::{f64 as rf64, u16 as ru16, u32 as ru32};
use crate::encode::body_sections;
use rodeo_format::js;
use std::collections::HashSet;

const POINTS: u16 = 0;
const RUNS: [u16; 2] = [13, 14];

/// A coordinate's place: thousandths of a mm, with -0 as 0.
fn place(v: f64) -> f64 {
    js::round(v * 1000.0) + 0.0
}

/// solidPlanLines: `to` places the points first (a placement's axes and origin). None when no body has edges to read.
pub fn solid_plan_lines(bodies: &[&[u8]], to: Option<&[f64; 12]>) -> Result<Option<Vec<f64>>, String> {
    let mut out: Vec<f64> = Vec::new();
    let mut met: HashSet<[u64; 4]> = HashSet::new();
    let mut read = false;
    for d in bodies {
        let Some(secs) = body_sections(d)? else { continue };
        let Some(&(_, from, to_end)) = secs.iter().find(|s| s.0 == POINTS) else { continue };
        let n = to_end.saturating_sub(from) / 24;
        for id in RUNS {
            let Some(&(_, start, end)) = secs.iter().find(|s| s.0 == id) else { continue };
            let mut p = start;
            while p + 6 <= end {
                let count = ru16(d, p as usize)? as u64;
                let first = ru32(d, p as usize + 2)? as u64;
                p += 6;
                if count < 2 || first + count > n {
                    continue;
                }
                read = true;
                let (mut px, mut py) = (f64::NAN, f64::NAN);
                for k in 0..count {
                    let o = (from + 24 * (first + k)) as usize;
                    let (x, y, z) = (rf64(d, o)?, rf64(d, o + 8)?, rf64(d, o + 16)?);
                    let (qx, qy) = match to {
                        Some(m) => (x * m[0] + y * m[3] + z * m[6] + m[9], x * m[1] + y * m[4] + z * m[7] + m[10]),
                        None => (x, y),
                    };
                    let (ax, ay, bx, by) = (place(px), place(py), place(qx), place(qy));
                    if (ax + ay + bx + by).is_finite() && (ax != bx || ay != by) {
                        let turn = ax > bx || (ax == bx && ay > by);
                        let key = if turn { [bx, by, ax, ay] } else { [ax, ay, bx, by] };
                        if met.insert(key.map(f64::to_bits)) {
                            out.extend_from_slice(&[px, py, qx, qy]);
                        }
                    }
                    (px, py) = (qx, qy);
                }
            }
        }
    }
    Ok(if read { Some(out) } else { None })
}
