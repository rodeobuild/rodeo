//! The freehand stroke's simplification (src/app/tools/freehand.ts, through geom's freehand.ts), as geom module 36: op 3601
//! simplifyPath, Ramer-Douglas-Peucker over the pointer path. The same comparisons in the same order as the TypeScript's
//! simplifyPathTs: a span's furthest point beyond the tolerance is kept (the first of equal furthest points), then both halves
//! are split in turn. The kept points come back in their order along the path.

use crate::geom::{dist_to_segment, P};
use rodeo_format::Value;

/// simplifyPath: drops the points that lie within `tolerance` (document units) of the path through their neighbours. The
/// first and last points are kept.
pub fn simplify_path(pts: &[P], tolerance: f64) -> Vec<P> {
    let n = pts.len();
    if n < 3 {
        return pts.to_vec();
    }
    let mut keep = vec![false; n];
    keep[0] = true;
    keep[n - 1] = true;
    let mut spans: Vec<(usize, usize)> = vec![(0, n - 1)];
    while let Some((i, j)) = spans.pop() {
        let mut worst: Option<usize> = None;
        let mut worst_dist = tolerance;
        for k in (i + 1)..j {
            let d = dist_to_segment(pts[k], pts[i], pts[j]);
            if d > worst_dist {
                worst = Some(k);
                worst_dist = d;
            }
        }
        if let Some(w) = worst {
            keep[w] = true;
            spans.push((i, w));
            spans.push((w, j));
        }
    }
    pts.iter().zip(keep.iter()).filter(|(_, &k)| k).map(|(p, _)| *p).collect()
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // simplifyPath(flat points x, y pairs, tolerance): the kept points, flat
        1 => {
            let flat = input.at(0).nums().unwrap_or_default();
            let pts: Vec<P> = flat.chunks_exact(2).map(|c| P { x: c[0], y: c[1] }).collect();
            let tolerance = input.at(1).as_f64().unwrap_or(f64::NAN);
            let kept = simplify_path(&pts, tolerance);
            let mut out = Vec::with_capacity(kept.len() * 2);
            for p in kept {
                out.push(p.x);
                out.push(p.y);
            }
            Ok(Value::Nums(out))
        }
        _ => Err(format!("no operation {own} in freehand")),
    }
}
