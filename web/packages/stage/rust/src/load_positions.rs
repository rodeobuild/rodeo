//! loadPositions.ts's positionsOf, step for step (the same float operations in the same order as the TypeScript bodies,
//! which still run without stage.wasm as positionsOfTs and its helpers): module 50, op 5001, every position in one call.
//! The axis of each position's instruments (the principal axis of their points, its direction from the stage frame), the
//! distances along it, the batten's length, its hoists and the instruments' order along the batten are the loops here.
//! The TypeScript groups the fixtures by name, sorts the names (naturalCompare), reads the stored limits and rebuilds the
//! objects.
//!
//! Input: one Float64Array: the frame's x, y and upDeg, the group count, then for each position (in the TypeScript's order):
//! its instrument count m, whether it is NO_POSITION (1 or 0), the stored batten length (0 for not set), the stored hoist
//! count s and the s hoist positions, then the m instruments' points x, y and their weights.
//!
//! Output: for each position, in order: its batten length, its instruments' total weight, the count and values of its
//! hoists (as supportsMm is built: none for NO_POSITION; else the set within the length, sorted; else [0, length]), then the
//! m instruments in the order they hang, each as its index in the position's own list and its offset along the batten.

use rodeo_format::js;
use rodeo_format::Value;

/** END_MARGIN_MM: the batten runs this far past its outermost instrument at each end, mm. */
const END_MARGIN_MM: f64 = 500.0;

/** The stage frame: where the centre line crosses the plaster line, and the upstage direction in degrees. */
#[derive(Clone, Copy)]
struct Frame {
    x: f64,
    y: f64,
    up_deg: f64,
}

/** toStage(f, p): a drawing point in stage terms (across, up). */
fn to_stage(f: Frame, px: f64, py: f64) -> (f64, f64) {
    let t = (f.up_deg * std::f64::consts::PI) / 180.0;
    let ux = js::cos(t);
    let uy = js::sin(t);
    let dx = px - f.x;
    let dy = py - f.y;
    (dx * uy - dy * ux, dx * ux + dy * uy)
}

/** fromStage(f, s): the drawing point of a stage point (across, up). */
fn from_stage(f: Frame, across: f64, up: f64) -> (f64, f64) {
    let t = (f.up_deg * std::f64::consts::PI) / 180.0;
    let ux = js::cos(t);
    let uy = js::sin(t);
    (f.x + up * ux + across * uy, f.y + up * uy - across * ux)
}

/** acrossAngle(frame): the drawing direction of stage left, radians. */
fn across_angle(f: Frame) -> f64 {
    let a = from_stage(f, 0.0, 0.0);
    let b = from_stage(f, 1000.0, 0.0);
    js::atan2(b.1 - a.1, b.0 - a.0)
}

/** alongOf(points, frame): each point's distance along the line through them, mm, from the stage-right end. */
fn along_of(pts: &[(f64, f64)], f: Frame) -> Vec<f64> {
    let n = pts.len() as f64;
    let mx = pts.iter().fold(0.0, |s, p| s + p.0) / n;
    let my = pts.iter().fold(0.0, |s, p| s + p.1) / n;
    let mut sxx = 0.0;
    let mut syy = 0.0;
    let mut sxy = 0.0;
    for p in pts {
        let dx = p.0 - mx;
        let dy = p.1 - my;
        sxx += dx * dx;
        syy += dy * dy;
        sxy += dx * dy;
    }
    let angle = if sxx + syy < 1e-6 {
        across_angle(f)
    } else {
        0.5 * js::atan2(2.0 * sxy, sxx - syy)
    };
    let mut dx = js::cos(angle);
    let mut dy = js::sin(angle);
    // run so that moving along the line takes it toward stage left
    let a = to_stage(f, mx, my);
    let b = to_stage(f, mx + dx, my + dy);
    let across = b.0 - a.0;
    if across < -1e-9 || (across.abs() <= 1e-9 && b.1 - a.1 < 0.0) {
        dx = -dx;
        dy = -dy;
    }
    let t: Vec<f64> = pts
        .iter()
        .map(|p| (p.0 - mx) * dx + (p.1 - my) * dy)
        .collect();
    let lo = js::min_of(&t);
    t.iter().map(|v| v - lo).collect()
}

/** One position as read from the input. */
struct Group {
    pts: Vec<(f64, f64)>,
    weights: Vec<f64>,
    no_position: bool,
    length_limit: f64,
    supports: Vec<f64>,
}

/** positionOf's numbers for every position, in the order given. */
fn positions(f: &[f64]) -> Value {
    let g = |i: usize| f.get(i).copied().unwrap_or(f64::NAN);
    let frame = Frame {
        x: g(0),
        y: g(1),
        up_deg: g(2),
    };
    let groups_n = g(3) as usize;
    let mut at = 4;
    let mut groups: Vec<Group> = Vec::with_capacity(groups_n);
    for _ in 0..groups_n {
        let m = g(at) as usize;
        let no_position = g(at + 1) != 0.0;
        let length_limit = g(at + 2);
        let s = g(at + 3) as usize;
        let supports: Vec<f64> = (0..s).map(|k| g(at + 4 + k)).collect();
        at += 4 + s;
        let pts: Vec<(f64, f64)> = (0..m).map(|k| (g(at + 2 * k), g(at + 2 * k + 1))).collect();
        at += 2 * m;
        let weights: Vec<f64> = (0..m).map(|k| g(at + k)).collect();
        at += m;
        groups.push(Group {
            pts,
            weights,
            no_position,
            length_limit,
            supports,
        });
    }

    let mut out: Vec<f64> = Vec::new();
    for grp in &groups {
        let along = along_of(&grp.pts, frame);
        let span = js::max_of(&along);
        // lengthMm: the stored length when set, else the instruments' span and both margins
        let length = if grp.length_limit > 0.0 {
            grp.length_limit
        } else {
            span + 2.0 * END_MARGIN_MM
        };
        // the hangs in order along the batten (a stable sort by offset)
        let offsets: Vec<f64> = along.iter().map(|a| a + END_MARGIN_MM).collect();
        let mut order: Vec<usize> = (0..offsets.len()).collect();
        js::sort_by(&mut order, |&a, &b| offsets[a] - offsets[b]);
        // the hoists: none for NO_POSITION; else those within the batten, in order; else at its two ends
        let supports: Vec<f64> = if grp.no_position {
            Vec::new()
        } else {
            let mut set: Vec<f64> = grp
                .supports
                .iter()
                .copied()
                .filter(|&mm| mm >= 0.0 && mm <= length)
                .collect();
            js::sort_by(&mut set, |&a, &b| a - b);
            if set.is_empty() {
                vec![0.0, length]
            } else {
                set
            }
        };
        let instrument_kg = grp.weights.iter().fold(0.0, |s, w| s + w);
        out.push(length);
        out.push(instrument_kg);
        out.push(supports.len() as f64);
        out.extend(supports);
        for k in order {
            out.push(k as f64);
            out.push(offsets[k]);
        }
    }
    Value::F64s(out)
}

/** The module's operations of this file: called by lib.rs for the ops 5001 and up. */
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    let f = input
        .at(0)
        .nums()
        .ok_or_else(|| "the positions are numbers".to_string())?;
    match own {
        1 => Ok(positions(&f)),
        _ => Err(format!("no operation {own} in loadPositions")),
    }
}
