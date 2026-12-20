//! venueSection.ts's lightingSection, the beams of its focused instruments, step for step (the same float operations in the
//! same order as the TypeScript body, which still runs without stage.wasm as beamsOfTs): module 51, op 5101, every focused
//! instrument in one call. Each beam's lens and focus in the section's frame, the two ends of its beam (at the floor, or
//! at the cone's reach), the front row's visibility of it, and which borders' cloth cuts it (each border's cloth tested up
//! its height at CLOTH_SAMPLES steps) are the loops here. The TypeScript writes the lines, the circles, the names and the
//! flags' text.
//!
//! Input: one Float64Array: the stage frame's x, y and upDeg; whether there is a front-row sightline (1 or 0), its eye's x
//! and y and its far point's x and y; the count of instruments, then each one's at x, at y (drawing), its height, its focus
//! x, y and z, and its field in degrees; then the count of borders, then each one's upMm, the cloth's top and bottom.
//!
//! Output: per instrument, in order: the lens (across-up, height), the focus (up, height), the two beam ends (x, y each),
//! whether the front row sees it (1 or 0), then the count and the indexes (in the border list) of the borders that cut it.

use rodeo_format::js;
use rodeo_format::Value;

/** CLOTH_SAMPLES: points tested up a border's cloth for a beam's cone */
const CLOTH_SAMPLES: usize = 100;

/** toStage(frame, p).up and .across: a drawing point in stage terms, as (across, up). */
fn to_stage(x: f64, y: f64, fx: f64, fy: f64, up_deg: f64) -> (f64, f64) {
    let t = (up_deg * std::f64::consts::PI) / 180.0;
    let ux = js::cos(t);
    let uy = js::sin(t);
    let dx = x - fx;
    let dy = y - fy;
    (dx * uy - dy * ux, dx * ux + dy * uy)
}

/** beams(...): the numbers of every focused instrument's beam, as the output describes. */
fn beams(f: &[f64]) -> Value {
    let g = |i: usize| f.get(i).copied().unwrap_or(f64::NAN);
    let (fx, fy, up_deg) = (g(0), g(1), g(2));
    let has_sight = g(3) != 0.0;
    let eye = (g(4), g(5));
    let over = (g(6), g(7));
    let n = g(8) as usize;
    let mut at_i = 9;
    let mut out: Vec<f64> = Vec::new();
    // the borders follow the instruments; read them after the instruments are known
    let instruments: Vec<[f64; 7]> = (0..n)
        .map(|k| {
            let b = at_i + 7 * k;
            [g(b), g(b + 1), g(b + 2), g(b + 3), g(b + 4), g(b + 5), g(b + 6)]
        })
        .collect();
    at_i += 7 * n;
    let nb = g(at_i) as usize;
    at_i += 1;
    let borders: Vec<[f64; 3]> = (0..nb)
        .map(|k| {
            let b = at_i + 3 * k;
            [g(b), g(b + 1), g(b + 2)]
        })
        .collect();

    for ins in &instruments {
        let [dx_mm, dy_mm, height, focus_x, focus_y, focus_z, field_deg] = *ins;
        // the lens and the focus, in the section's frame (x up the stage, y the height)
        let at = (to_stage(dx_mm, dy_mm, fx, fy, up_deg).1, height);
        let focus = (to_stage(focus_x, focus_y, fx, fy, up_deg).1, focus_z);
        let dx = focus.0 - at.0;
        let dz = focus.1 - at.1;
        let axis = js::atan2(dz, dx);
        let half = (field_deg * std::f64::consts::PI) / 360.0;
        // the beam's two ends: at the floor when it points down, else at 1.5 times its throw
        let ends: Vec<(f64, f64)> = [axis - half, axis + half]
            .iter()
            .map(|&e| {
                let c = js::cos(e);
                let sn = js::sin(e);
                if sn < -1e-9 {
                    let t = at.1 / -sn;
                    (at.0 + t * c, 0.0)
                } else {
                    let t = js::hypot2(dx, dz) * 1.5;
                    (at.0 + t * c, at.1 + t * sn)
                }
            })
            .collect();
        let reach = js::max_of(
            &ends
                .iter()
                .map(|e| js::hypot2(e.0 - at.0, e.1 - at.1))
                .collect::<Vec<f64>>(),
        );
        // a point (x, z) is in the cone when it is within the reach and within the half-angle of the axis, above the floor
        let in_cone = |x: f64, z: f64| -> bool {
            if z < 0.0 || js::hypot2(x - at.0, z - at.1) > reach {
                return false;
            }
            let a = js::atan2(z - at.1, x - at.0);
            let turn = js::atan2(js::sin(a - axis), js::cos(a - axis));
            turn.abs() <= half
        };
        // the borders whose cloth reaches into the cone
        let mut cut: Vec<usize> = Vec::new();
        for (j, bd) in borders.iter().enumerate() {
            let (up, top, bottom) = (bd[0], bd[1], bd[2]);
            let mut hit = false;
            let mut i = 0usize;
            while i <= CLOTH_SAMPLES && !hit {
                hit = in_cone(up, bottom + ((top - bottom) * i as f64) / CLOTH_SAMPLES as f64);
                i += 1;
            }
            if hit {
                cut.push(j);
            }
        }
        // the front row sees it when it is on the stage side and below the sightline past the proscenium
        let seen = if has_sight && at.0 > 0.0 {
            let slope = (over.1 - eye.1) / (over.0 - eye.0);
            let ray = eye.1 + (at.0 - eye.0) * slope;
            at.1 < ray
        } else {
            false
        };
        out.push(at.0);
        out.push(at.1);
        out.push(focus.0);
        out.push(focus.1);
        out.push(ends[0].0);
        out.push(ends[0].1);
        out.push(ends[1].0);
        out.push(ends[1].1);
        out.push(if seen { 1.0 } else { 0.0 });
        out.push(cut.len() as f64);
        out.extend(cut.iter().map(|&j| j as f64));
    }
    Value::F64s(out)
}

/** The module's operations of this file: called by lib.rs for the ops 5101 and up. */
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    let f = input
        .at(0)
        .nums()
        .ok_or_else(|| "the beams' numbers are numbers".to_string())?;
    match own {
        1 => Ok(beams(&f)),
        _ => Err(format!("no operation {own} in venueSection")),
    }
}
