//! A CAD plug-in guest polyline's bulges as Rodeo's vertices (src/guestBulge.ts, bulgedVertices in features/cadplugins/guestDoc.ts),
//! as geom module 64: op 6401 bulgedVertices, its fast form (guest_bulge::fast, the same op number on the fast lane).
//! Input (numbers, n points): the points' x and y (2n, the z is not read), the bulges (n, 0 where none), the distance from
//! each point to the next (n, from the TypeScript's Math.hypot, which the module would otherwise ask the engine for: the
//! same value), and the closed flag (1 or 0). Output: the count, then x y kind for each output point (kind 0 corner, 1
//! through), the records as triples, written as they are made. The same float operations in the same order as the
//! TypeScript's `*Ts` body. A non-finite number is handed to the TypeScript.

use rodeo_format::{wasm, Value};

/// the tolerance below which a bulge, or an edge, counts as none (guestDoc.ts EPS)
const EPS: f64 = 1e-9;

/// The vertices, appended to `out` as the count, then x y kind for each output point. `xy` is x y per point, `bulges` one
/// per point, `dist` the edge length from each point to the next (Math.hypot of the edge; unused where the edge has no bulge).
fn bulged_into(xy: &[f64], bulges: &[f64], dist: &[f64], closed: bool, out: &mut Vec<f64>) {
    let n = bulges.len();
    // at most two records a point (a corner, then a through point for a bulged edge), written by index into an answer
    // made full size once: a push per number cost a capacity check each
    out.clear();
    out.resize(1 + 6 * n, 0.0);
    let mut count = 0usize;
    // the points as pairs and the edges' fields in step, so the loop reads by iterator (no index check per number)
    let mut at = 1usize;
    for (i, ((p, &b), &d)) in xy.chunks_exact(2).zip(bulges.iter()).zip(dist.iter()).enumerate() {
        let (px, py) = (p[0], p[1]);
        let rec = &mut out[at..at + 3];
        rec[0] = px;
        rec[1] = py;
        rec[2] = 0.0;
        at += 3;
        count += 1;
        if b.abs() < EPS || (!closed && i == n - 1) || d < EPS {
            continue;
        }
        let j = (i + 1) % n;
        let (qx, qy) = (xy[2 * j], xy[2 * j + 1]);
        let dx = qx - px;
        let dy = qy - py;
        let sag = (b * d) / 2.0;
        let rec = &mut out[at..at + 3];
        rec[0] = (px + qx) / 2.0 + (sag * dy) / d;
        rec[1] = (py + qy) / 2.0 - (sag * dx) / d;
        rec[2] = 1.0;
        at += 3;
        count += 1;
    }
    out.truncate(1 + 3 * count);
    out[0] = count as f64;
}

/// The general form is not used: the editor calls the fast form (the same op number on the fast lane).
pub fn call(own: u32, _input: &Value) -> Result<Value, String> {
    match own {
        1 => Err(wasm::to_typescript("bulgedVertices runs on the fast lane")),
        _ => Err(format!("no operation {}", 6400 + own)),
    }
}

/// The fast form (op 6401 on the fast lane): the numbers as described above, 4n + 1 of them for n points; false for any
/// other shape or a non-finite number, which the TypeScript then does.
pub fn fast(own: u32, input: &[f64], out: &mut Vec<f64>) -> bool {
    if own != 1 || input.is_empty() || (input.len() - 1) % 4 != 0 {
        return false;
    }
    let n = (input.len() - 1) / 4;
    let (xy, rest) = input.split_at(2 * n);
    let (bulges, rest) = rest.split_at(n);
    let (dist, closed) = rest.split_at(n);
    if !input.iter().all(|x| x.is_finite()) {
        return false;
    }
    bulged_into(xy, bulges, dist, closed[0] != 0.0, out);
    true
}
