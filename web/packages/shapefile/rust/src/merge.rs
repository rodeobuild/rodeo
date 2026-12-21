//! mergeRings (src/mergeRings.ts in the package; the editor's mergedPolygons in src/app/shapefileExport.ts): which of a
//! group's rings are outlines and which are holes, step for step as the TypeScript does it, to the bit.

use rodeo_format::js;

/// geom's pointInPolygonTs (the even-odd crossing test), on one ring.
fn inside(px: f64, py: f64, ring: &[(f64, f64)]) -> bool {
    let mut inside = false;
    let n = ring.len();
    let mut j = n.wrapping_sub(1);
    for i in 0..n {
        let a = ring[i];
        let b = ring[j];
        if (a.1 > py) != (b.1 > py) && px < ((b.0 - a.0) * (py - a.1)) / (b.1 - a.1) + a.0 {
            inside = !inside;
        }
        j = i;
    }
    inside
}

/// The area of a ring by the shoelace formula, as mergedPolygons' `area` gives it.
fn area(ring: &[(f64, f64)]) -> f64 {
    let n = ring.len();
    let mut a = 0.0;
    for i in 0..n {
        let p = ring[i];
        let q = ring[(i + 1) % n];
        a = a + p.0 * q.1 - q.0 * p.1;
    }
    a.abs() / 2.0
}

/// The rings as flat x, y pairs (`xy`) with each ring's point count (`counts`). Returns one entry per polygon, in ring
/// order: its outline's ring index first, then the indexes of its holes in ring order.
pub fn merge_rings(xy: &[f64], counts: &[u32]) -> Vec<Vec<usize>> {
    let pts: Vec<(f64, f64)> = xy.chunks_exact(2).map(|c| (c[0], c[1])).collect();
    let mut rings: Vec<&[(f64, f64)]> = Vec::with_capacity(counts.len());
    let mut at = 0usize;
    for &c in counts {
        let c = c as usize;
        rings.push(&pts[at..at + c]);
        at += c;
    }
    let n = rings.len();
    let areas: Vec<f64> = rings.iter().map(|r| area(r)).collect();
    // a larger ring holds a smaller one when most of the smaller one's corners lie inside it
    let holds = |a: usize, b: usize| -> bool {
        if !(areas[a] > areas[b]) {
            return false;
        }
        let rb = rings[b];
        let count = rb.iter().filter(|p| inside(p.0, p.1, rings[a])).count();
        count * 2 > rb.len()
    };
    let mut holders: Vec<Vec<usize>> = Vec::with_capacity(n);
    for i in 0..n {
        holders.push((0..n).filter(|&j| j != i && holds(j, i)).collect());
    }
    let polys: Vec<usize> = (0..n).filter(|&i| holders[i].len() % 2 == 0).collect();
    let mut owned: Vec<Vec<usize>> = vec![Vec::new(); n];
    for i in 0..n {
        if holders[i].len() % 2 == 0 {
            continue;
        }
        let mut cands: Vec<usize> = polys.iter().copied().filter(|p| holders[i].contains(p)).collect();
        js::sort_by(&mut cands, |a: &usize, b: &usize| areas[*a] - areas[*b]);
        if let Some(&owner) = cands.first() {
            owned[owner].push(i);
        }
    }
    polys
        .iter()
        .map(|&p| {
            let mut out = Vec::with_capacity(1 + owned[p].len());
            out.push(p);
            out.extend_from_slice(&owned[p]);
            out
        })
        .collect()
}
