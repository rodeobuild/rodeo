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
        // gridFromClicks(a, b, c, edge): the four clicks' points (six numbers) and the edge flag (1 or 0). Output: the centre
        // x, y, the angle, widthX and widthY; or 0 alone for no grid
        2 => {
            let f = input.at(0).nums().ok_or("the clicks are numbers")?;
            if f.len() != 7 {
                return Err("the clicks are six numbers and the edge flag".into());
            }
            Ok(match grid_from_clicks((f[0], f[1]), (f[2], f[3]), (f[4], f[5]), f[6] != 0.0) {
                Some(g) => Value::F64s(g.to_vec()),
                None => Value::F64s(vec![0.0]),
            })
        }
        // inDrawing(at, angle, p): the object at (x, y) turned by angle, and the point (x, y) of its own frame: two numbers
        3 => {
            let f = input.at(0).nums().ok_or("the frame is numbers")?;
            if f.len() != 5 {
                return Err("the frame is five numbers".into());
            }
            let t = (f[2] * PI) / 180.0;
            let (c, s) = (js::cos(t), js::sin(t));
            Ok(Value::F64s(vec![f[0] + f[3] * c - f[4] * s, f[1] + f[3] * s + f[4] * c]))
        }
        _ => Err(format!("no operation {own} in photometerShapes")),
    }
}

/// photometerShapes.ts's gridFromClicks: the grid from three clicks, the first two through its centre (centre line) or
/// along its edge, the third setting its width. Returns the centre, the angle in degrees and the two widths; None for a
/// grid with no size.
fn grid_from_clicks(a: (f64, f64), b: (f64, f64), c: (f64, f64), edge: bool) -> Option<[f64; 5]> {
    let width_x = js::hypot2(b.0 - a.0, b.1 - a.1);
    if width_x < 1.0 {
        return None;
    }
    let ux = (b.0 - a.0) / width_x;
    let uy = (b.1 - a.1) / width_x;
    let off = (c.0 - a.0) * -uy + (c.1 - a.1) * ux;
    let width_y = if edge { off.abs() } else { 2.0 * off.abs() };
    if width_y < 1.0 {
        return None;
    }
    let mid = ((a.0 + b.0) / 2.0, (a.1 + b.1) / 2.0);
    let centre = if edge { (mid.0 - (uy * off) / 2.0, mid.1 + (ux * off) / 2.0) } else { mid };
    let angle = (js::atan2(uy, ux) * 180.0) / PI;
    Some([centre.0, centre.1, angle, width_x, width_y])
}

/// The fast lane's form of this module's number-only operations (lib.rs `fast`): op 2 gridFromClicks (seven numbers in;
/// the five answer numbers, or one 0 for no grid) and op 3 inDrawing (five numbers in, two out). The same maths as `call`.
pub fn fast(own: u32, input: &[f64], out: &mut Vec<f64>) -> bool {
    match own {
        2 if input.len() == 7 => {
            match grid_from_clicks((input[0], input[1]), (input[2], input[3]), (input[4], input[5]), input[6] != 0.0) {
                Some(g) => out.extend_from_slice(&g),
                None => out.push(0.0),
            }
            true
        }
        3 if input.len() == 5 => {
            let t = (input[2] * PI) / 180.0;
            let (c, s) = (js::cos(t), js::sin(t));
            out.extend_from_slice(&[input[0] + input[3] * c - input[4] * s, input[1] + input[3] * s + input[4] * c]);
            true
        }
        _ => false,
    }
}
