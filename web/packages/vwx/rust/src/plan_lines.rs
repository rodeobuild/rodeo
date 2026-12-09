//! planLines.ts's `placedPlanLines`: a mesh's plan lines (four numbers a line) where they lie on the layer. No placement
//! gives the lines themselves; with one, a placed copy (an odd last number is left at 0, as a Float64Array has it).

use crate::types::Affine;

/// None where the object has no plan lines (undefined in the TypeScript).
pub fn placed_plan_lines(lines: Option<&[f64]>, place: Option<&Affine>) -> Option<Vec<f64>> {
    let (lines, m) = match (lines, place) {
        (Some(l), Some(m)) => (l, m),
        (l, _) => return l.map(|l| l.to_vec()),
    };
    let mut out = vec![0.0; lines.len()];
    let mut i = 0;
    while i + 1 < lines.len() {
        let (x, y) = (lines[i], lines[i + 1]);
        out[i] = m.a * x + m.c * y + m.e;
        out[i + 1] = m.b * x + m.d * y + m.f;
        i += 2;
    }
    Some(out)
}
