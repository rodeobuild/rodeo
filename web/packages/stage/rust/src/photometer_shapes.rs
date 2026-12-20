//! photometerShapes.ts's gridPoints, step for step (the same float operations in the same order as gridPointsTs): module
//! 20, op 2001. The whole grid of readings in one call, as a flat list of x, y, z for each reading (the TypeScript
//! rebuilds the objects). A count that is not finite (a spacing of 0 gives Infinity) gives no readings, in both bodies.
//! A number that is not finite is handed to the TypeScript (finite).

use std::f64::consts::PI;

use rodeo_format::js;
use rodeo_format::Value;

use crate::detail::finite;

/** How many readings fit along a width at a spacing: Math.floor(width / spacing + 1e-9) + 1. */
fn count_along(width: f64, spacing: f64) -> f64 {
    (width / spacing + 1e-9).floor() + 1.0
}

/** Math.tan((deg * Math.PI) / 180). */
fn tan_deg(deg: f64) -> f64 {
    js::tan((deg * PI) / 180.0)
}

/** gridPoints(g) for g = [widthX, widthY, spacingX, spacingY, elevation, tiltX, tiltY], as x, y, z triples. */
pub fn grid_points(g: &[f64]) -> Result<Vec<f64>, String> {
    finite(g)?;
    let (width_x, width_y, spacing_x, spacing_y, elevation, tilt_x, tilt_y) = (g[0], g[1], g[2], g[3], g[4], g[5], g[6]);
    let nx = count_along(width_x, spacing_x);
    let ny = count_along(width_y, spacing_y);
    if !nx.is_finite() || !ny.is_finite() {
        return Ok(Vec::new());
    }
    let mut out = Vec::new();
    let mut j = 0.0;
    while j < ny {
        let y = (j - (ny - 1.0) / 2.0) * spacing_y;
        let mut i = 0.0;
        while i < nx {
            let x = (i - (nx - 1.0) / 2.0) * spacing_x;
            let z = elevation + (x + width_x / 2.0) * tan_deg(tilt_x) + (y + width_y / 2.0) * tan_deg(tilt_y);
            out.extend_from_slice(&[x, y, z]);
            i += 1.0;
        }
        j += 1.0;
    }
    Ok(out)
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // gridPoints(spec): the spec's seven numbers
        1 => {
            let g = input.at(0).nums().ok_or("the grid is seven numbers")?;
            if g.len() != 7 {
                return Err("the grid is seven numbers".into());
            }
            Ok(Value::from(grid_points(&g)?))
        }
        _ => Err(format!("no operation {own} in photometerShapes")),
    }
}
