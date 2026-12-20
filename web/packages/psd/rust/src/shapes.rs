//! shapes.ts for the reader: the outline of a vector mask's subpath (each curve flattened to 16 points), the area a mask
//! covers (polygon-clipping, as the TypeScript runs it), and the coverage of a box's pixels inside it.

use crate::vector::{Knot, Subpath, VectorMask};
use rodeo_format::{js, polyclip, wasm::to_typescript};

/// Points per cubic curve.
const STEPS: usize = 16;

pub type Px = (f64, f64);

/// bezier: a cubic Bezier at t, from a through the controls c1 and c2 to b.
fn bezier(a: Px, c1: Px, c2: Px, b: Px, t: f64) -> Px {
    let u = 1.0 - t;
    let w0 = u * u * u;
    let w1 = 3.0 * u * u * t;
    let w2 = 3.0 * u * t * t;
    let w3 = t * t * t;
    (w0 * a.0 + w1 * c1.0 + w2 * c2.0 + w3 * b.0, w0 * a.1 + w1 * c1.1 + w2 * c2.1 + w3 * b.1)
}

/// outlineOf: a subpath's knots as an outline of points; a straight segment is its end only, a closed one goes back to the
/// first knot and drops the repeated first point.
pub fn outline_of(knots: &[Knot], closed: bool) -> Vec<Px> {
    let n = knots.len();
    let mut pts: Vec<Px> = Vec::new();
    if n == 0 {
        return pts;
    }
    pts.push((knots[0].anchor[0], knots[0].anchor[1]));
    let segments = if closed { n } else { n - 1 };
    for j in 0..segments {
        let k = &knots[j];
        let next = &knots[(j + 1) % n];
        let a = (k.anchor[0], k.anchor[1]);
        let b = (next.anchor[0], next.anchor[1]);
        let c1 = (k.leaving[0], k.leaving[1]);
        let c2 = (next.preceding[0], next.preceding[1]);
        let straight = c1.0 == a.0 && c1.1 == a.1 && c2.0 == b.0 && c2.1 == b.1;
        if straight {
            pts.push(b);
            continue;
        }
        for s in 1..=STEPS {
            pts.push(bezier(a, c1, c2, b, s as f64 / STEPS as f64));
        }
    }
    if closed && pts.len() > 1 {
        let a = pts[0];
        let z = pts[pts.len() - 1];
        if (a.0 - z.0).abs() < 1e-9 && (a.1 - z.1).abs() < 1e-9 {
            pts.pop();
        }
    }
    pts
}

/// canvasRing: the canvas as a ring (its four corners).
fn canvas_ring(w: f64, h: f64) -> Vec<[f64; 2]> {
    vec![[0.0, 0.0], [w, 0.0], [w, h], [0.0, h]]
}

/// regionOf: the area a vector mask covers, as polygons (each its outer ring, then the holes inside it, in canvas pixels).
/// The subpaths combine in their order, each by its path operation, each filled as closed; an inverted mask covers what the
/// paths leave out of the canvas. Empty when there is no area. A clipping that fails hands the file to the TypeScript.
pub fn region_of(vm: &VectorMask, w: f64, h: f64) -> Result<polyclip::MultiPoly, String> {
    let clip_err = |_: String| to_typescript("polygon clipping failed");
    let mut acc: Option<polyclip::MultiPoly> = None;
    for sp in &vm.subpaths {
        let ring: Vec<[f64; 2]> = outline_of(&sp.knots, true).into_iter().map(|p| [p.0, p.1]).collect();
        if ring.len() < 3 {
            continue;
        }
        let part: polyclip::MultiPoly = vec![vec![ring]];
        acc = Some(match acc {
            None => part,
            Some(a) => {
                let r = if sp.operation == 2.0 {
                    polyclip::difference(&a, &[part])
                } else if sp.operation == 3.0 {
                    polyclip::intersection(&a, &[part])
                } else if sp.operation == 0.0 {
                    polyclip::xor(&a, &[part])
                } else {
                    polyclip::union(&a, &[part])
                };
                r.map_err(clip_err)?
            }
        });
    }
    let Some(mut acc) = acc else {
        return Ok(Vec::new());
    };
    if vm.inverted {
        let canvas: polyclip::MultiPoly = vec![vec![canvas_ring(w, h)]];
        acc = polyclip::difference(&canvas, &[acc]).map_err(clip_err)?;
    }
    Ok(acc)
}

/// coverageOf: the coverage (0 or 1) of each pixel of a w × h box at (left, top) inside the regions, read at each pixel's
/// centre: even-odd over every ring; row by row, the edges a row crosses are sorted and each pair fills the pixels between.
pub fn coverage_of(regions: &polyclip::MultiPoly, left: f64, top: f64, w: usize, h: usize) -> Vec<u8> {
    let mut out = vec![0u8; w * h];
    let mut edges: Vec<(Px, Px)> = Vec::new();
    for poly in regions {
        for ring in poly {
            for i in 0..ring.len() {
                let a = ring[i];
                let b = ring[(i + 1) % ring.len()];
                edges.push(((a[0], a[1]), (b[0], b[1])));
            }
        }
    }
    for y in 0..h {
        let yc = top + y as f64 + 0.5;
        let mut xs: Vec<f64> = Vec::new();
        for (a, b) in &edges {
            if (a.1 <= yc) != (b.1 <= yc) {
                xs.push(a.0 + ((yc - a.1) * (b.0 - a.0)) / (b.1 - a.1));
            }
        }
        js::sort_by(&mut xs, |p, q| p - q);
        let mut i = 0;
        while i + 1 < xs.len() {
            let from = js::max(0.0, (xs[i] - left - 0.5).ceil());
            let to = js::min(w as f64 - 1.0, (xs[i + 1] - left - 0.5).ceil() - 1.0);
            let mut x = from;
            while x <= to {
                out[y * w + x as usize] = 1;
                x += 1.0;
            }
            i += 2;
        }
    }
    out
}

/// The outlines of a subpath, for callers that want the point list (Subpath knots).
pub fn subpath_outline(sp: &Subpath) -> Vec<Px> {
    outline_of(&sp.knots, sp.closed)
}
