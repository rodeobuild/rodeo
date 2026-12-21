//! siteModelShapes.ts's surface reads in Rust (module 44, ops 4401 to 4403): flowArrows (the arrows down a surface's
//! slope, op 4401), labelsAlong (where a line of clicks crosses a surface's contours, op 4402) and surfaceElement (the
//! vertices nearest a place, for the sculpt and label tools, op 4403). Each does what its TypeScript does step for step,
//! so the values are the same to the bit. The height of a surface at a place is the same grid lookup as heightLookup
//! (site_model.rs's Ground), and a surface with no grid to look in goes back as to_typescript.

use crate::site_model::{contour_lines, Ground};
use crate::terrain_chain::{draped_faces, nearest_on};
use crate::{indices, points2, points3};
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;
use rodeo_geom::geom::{point_in_polygon, P};

/// flowArrows' cap on the arrows it draws (MAX_ARROWS in the TypeScript).
const MAX_ARROWS: f64 = 2500.0;

/// The flat Float64Array a number list crosses as (the arguments that are not points).
fn f64s(v: &Value) -> Result<Vec<f64>, String> {
    match v {
        Value::F64s(f) => Ok(f.clone()),
        Value::Nums(n) => Ok(n.clone()),
        _ => Err("the list must be a Float64Array".into()),
    }
}

/// The surface's points and triangles at input 0 and 1, and its grid to look in.
fn ground_at(input: &Value) -> Result<Ground, String> {
    let points = points3(input.at(0))?;
    let triangles = indices(input.at(1), points.len())?;
    Ground::new(points, triangles).ok_or_else(|| to_typescript("the surface has no grid to look in"))
}

/// flowArrows (op 4401): input [surface points, triangles, [x0, y0, x1, y1, wanted, scaled]]. The answer is the
/// segments, four numbers each (from x, from y, to x, to y), in the order the TypeScript pushes them.
fn flow_arrows(input: &Value) -> Result<Value, String> {
    let g = ground_at(input)?;
    let p = f64s(input.at(2))?;
    if p.len() != 6 {
        return Err("the arrows take six numbers".into());
    }
    let (x0, y0, x1, y1) = (p[0], p[1], p[2], p[3]);
    let (wanted, scaled) = (p[4], p[5] != 0.0);
    let area = (x1 - x0) * (y1 - y0);
    let spacing = js::max(wanted, (area / MAX_ARROWS).sqrt());
    let mut out: Vec<f64> = Vec::new();
    // a spacing that does not advance (zero, or NaN) draws nothing; the TypeScript answers the same
    if !(spacing > 0.0) {
        return Ok(Value::F64s(out));
    }
    let reach = spacing / 4.0;
    let mut x = x0 + spacing / 2.0;
    while x < x1 {
        let mut y = y0 + spacing / 2.0;
        while y < y1 {
            let e = g.at(x + reach, y);
            let w = g.at(x - reach, y);
            let n = g.at(x, y + reach);
            let s = g.at(x, y - reach);
            if let (Some(e), Some(w), Some(n), Some(s)) = (e, w, n, s) {
                let dx = (w - e) / (2.0 * reach);
                let dy = (s - n) / (2.0 * reach);
                let slope = js::hypot(&[dx, dy]);
                if !(slope < 0.001) {
                    let length = spacing * (if scaled { 0.2 + 0.5 * js::min(1.0, slope / 0.33) } else { 0.5 });
                    let ux = dx / slope;
                    let uy = dy / slope;
                    let from = (x - (ux * length) / 2.0, y - (uy * length) / 2.0);
                    let to = (x + (ux * length) / 2.0, y + (uy * length) / 2.0);
                    let head = js::min(length * 0.35, spacing * 0.12);
                    let h1 = (to.0 + head * (-ux * 0.87 - uy * 0.5), to.1 + head * (-uy * 0.87 + ux * 0.5));
                    let h2 = (to.0 + head * (-ux * 0.87 + uy * 0.5), to.1 + head * (-uy * 0.87 - ux * 0.5));
                    out.extend_from_slice(&[from.0, from.1, to.0, to.1]);
                    out.extend_from_slice(&[to.0, to.1, h1.0, h1.1]);
                    out.extend_from_slice(&[to.0, to.1, h2.0, h2.1]);
                }
            }
            y += spacing;
        }
        x += spacing;
    }
    Ok(Value::F64s(out))
}

/// labelsAlong (op 4402): input [surface points, triangles, levels (Float64Array), clicks (points, pairs)]. The answer is
/// the labels, three numbers each (x, y, the level), in the order the TypeScript pushes them.
fn labels_along(input: &Value) -> Result<Value, String> {
    let points = points3(input.at(0))?;
    let triangles = indices(input.at(1), points.len())?;
    let levels = f64s(input.at(2))?;
    let clicks = points2(input.at(3))?;
    let mut out: Vec<f64> = Vec::new();
    for &z in &levels {
        for (pts, closed) in contour_lines(&points, &triangles, z) {
            // a closed line is walked back to its first point, as the TypeScript does
            let mut line: Vec<[f64; 2]> = pts;
            if closed && !line.is_empty() {
                let first = line[0];
                line.push(first);
            }
            for i in 0..line.len().saturating_sub(1) {
                let (a, b) = (line[i], line[i + 1]);
                for j in 0..clicks.len().saturating_sub(1) {
                    let (c, d) = (clicks[j], clicks[j + 1]);
                    let across = (b[0] - a[0]) * (d[1] - c[1]) - (b[1] - a[1]) * (d[0] - c[0]);
                    if across == 0.0 {
                        continue;
                    }
                    let t = ((c[0] - a[0]) * (d[1] - c[1]) - (c[1] - a[1]) * (d[0] - c[0])) / across;
                    let u = ((c[0] - a[0]) * (b[1] - a[1]) - (c[1] - a[1]) * (b[0] - a[0])) / across;
                    // a contour's corner is the end of one piece and the start of the next: count it once
                    if t >= 0.0 && t < 1.0 && u >= 0.0 && u <= 1.0 {
                        out.extend_from_slice(&[a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, z]);
                    }
                }
            }
        }
    }
    Ok(Value::F64s(out))
}

/// surfaceElement (op 4403): input [surface points, triangles, [x, y, near]]. The answer is the vertices, two numbers
/// each (x, y): one, two or three of them, as the TypeScript returns them.
fn surface_element(input: &Value) -> Result<Value, String> {
    let points = points3(input.at(0))?;
    let triangles = indices(input.at(1), points.len())?;
    let q = f64s(input.at(2))?;
    if q.len() != 3 {
        return Err("the place takes three numbers".into());
    }
    let p = P { x: q[0], y: q[1] };
    let near = q[2];
    let mut out: Vec<f64> = Vec::new();
    let mut t = 0;
    while t < triangles.len() {
        let corners: Vec<P> = (0..3)
            .map(|c| {
                let v = points[triangles[t + c]];
                P { x: v[0], y: v[1] }
            })
            .collect();
        let reach = |c: &P| js::hypot(&[c.x - p.x, c.y - p.y]) <= near;
        if !point_in_polygon(p, &corners) && !corners.iter().any(reach) {
            t += 3;
            continue;
        }
        if let Some(close) = corners.iter().copied().find(|c| reach(c)) {
            return Ok(Value::F64s(vec![close.x, close.y]));
        }
        for i in 0..3 {
            let (a, b) = (corners[i], corners[(i + 1) % 3]);
            if nearest_on(p, &[a, b], false).off <= near / 2.0 {
                return Ok(Value::F64s(vec![a.x, a.y, b.x, b.y]));
            }
        }
        for c in &corners {
            out.extend_from_slice(&[c.x, c.y]);
        }
        return Ok(Value::F64s(out));
    }
    Ok(Value::F64s(out))
}

/// drapedFaces (op 4404): input [surface points, triangles, ring (points, pairs), [lift]]. The answer is the faces, nine
/// numbers each (x, y, z + lift for the three corners).
fn drape(input: &Value) -> Result<Value, String> {
    let points = points3(input.at(0))?;
    let triangles = indices(input.at(1), points.len())?;
    let ring: Vec<P> = points2(input.at(2))?.into_iter().map(|p| P { x: p[0], y: p[1] }).collect();
    let lift = f64s(input.at(3))?.first().copied().ok_or("the lift is a number")?;
    Ok(Value::F64s(draped_faces(&points, &triangles, &ring, lift)?))
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => flow_arrows(input),
        2 => labels_along(input),
        3 => surface_element(input),
        4 => drape(input),
        _ => Err(format!("no surface pick operation {own}")),
    }
}
