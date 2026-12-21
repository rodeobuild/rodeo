//! A CAD plug-in guest polyline's bulges as Rodeo's through points (src/guestBulge.ts, bulgedVertices in
//! features/cadplugins/guestDoc.ts), as geom module 64: op 6401 bulgedVertices, its fast form (guest_bulge::fast, the same op
//! number on the fast lane).
//! Input (numbers): n, the points' x and y (2n; the z is not read), then three numbers for each bulged edge that bulges a
//! through point, in edge order: the edge's first point index i, its bulge b, and the distance d from the point to the next
//! (the TypeScript's Math.hypot, the same value). The TypeScript decides which edges bulge (|b| at least EPS, not the last
//! edge of an open polyline, d at least EPS), so the module does not test them again. Output: x y for each such edge, in
//! the same order: the through point the edge's arc passes through. The TypeScript writes the corners and the kinds, so
//! the answer carries only the through points. The same float operations in the same order as the TypeScript's `*Ts`
//! body. A non-finite number, or an index outside the points, is handed to the TypeScript.

use rodeo_format::{wasm, Value};

/// the through points of the bulged edges, x y each, in the order the input gives them (see the module doc).
fn through_into(xy: &[f64], edges: &[f64], out: &mut Vec<f64>) {
    let n = xy.len() / 2;
    out.clear();
    out.resize(2 * (edges.len() / 3), 0.0);
    for (rec, e) in out.chunks_exact_mut(2).zip(edges.chunks_exact(3)) {
        let i = e[0] as usize;
        let j = (i + 1) % n;
        let (px, py) = (xy[2 * i], xy[2 * i + 1]);
        let (qx, qy) = (xy[2 * j], xy[2 * j + 1]);
        let dx = qx - px;
        let dy = qy - py;
        let sag = (e[1] * e[2]) / 2.0;
        rec[0] = (px + qx) / 2.0 + (sag * dy) / e[2];
        rec[1] = (py + qy) / 2.0 - (sag * dx) / e[2];
    }
}

/// The general form is not used: the editor calls the fast form (the same op number on the fast lane).
pub fn call(own: u32, _input: &Value) -> Result<Value, String> {
    match own {
        1 => Err(wasm::to_typescript("bulgedVertices runs on the fast lane")),
        _ => Err(format!("no operation {}", 6400 + own)),
    }
}

/// The fast form (op 6401 on the fast lane): the numbers as described above, 1 + 2n + 3k of them for n points and k bulged
/// edges; false for any other shape, an index outside the points or a non-finite number, which the TypeScript then does.
pub fn fast(own: u32, input: &[f64], out: &mut Vec<f64>) -> bool {
    if own != 1 || input.is_empty() || !input.iter().all(|x| x.is_finite()) {
        return false;
    }
    let n = input[0];
    if n < 0.0 || n.fract() != 0.0 {
        return false;
    }
    let n = n as usize;
    if input.len() < 1 + 2 * n || (input.len() - 1 - 2 * n) % 3 != 0 {
        return false;
    }
    let (xy, edges) = input[1..].split_at(2 * n);
    if edges.chunks_exact(3).any(|e| e[0] < 0.0 || e[0] >= n as f64 || e[2] == 0.0) {
        return false;
    }
    through_into(xy, edges, out);
    true
}
