//! MicroStation V7 B-spline curves, as dgnCurves.ts reads and samples them (the header, its knot, pole and weight
//! elements). Knots and weights are integers over 2^31 - 1.

use crate::bspline::{basis_funs, find_span};
use crate::views::{u16, vax32, Element};

/// Knots and weights are stored over 2^31 - 1.
const KNOT_SCALE: f64 = 2147483647.0;

/// The element chain of one curve, after its header.
pub struct Kids<'a> {
    pub pole: &'a Element,
    pub knot: Option<&'a Element>,
    pub weight: Option<&'a Element>,
}

/// A curve ready to sample (dgnCurves.ts BsplineCurve).
pub struct Curve {
    pub poles: Vec<Vec<f64>>,
    pub weights: Option<Vec<f64>>,
    pub knots: Vec<f64>,
    pub degree: usize,
    pub closed: bool,
}

/// readBsplineCurve: the curve, or the reason it is not read (the text the TypeScript returns).
pub fn read_bspline_curve(b: &[u8], header: &Element, kids: &Kids, dimension: usize) -> Result<Curve, &'static str> {
    let flags = u16(b, header.at + 40) as usize;
    let order = (flags & 0xf) + 2;
    let rational = flags & 0x40 != 0;
    let closed = flags & 0x80 != 0;
    let pole_count = u16(b, header.at + 42) as usize;
    let knot_count = u16(b, header.at + 44) as usize;
    if pole_count < order {
        return Err("fewer poles than the order");
    }
    if u16(b, kids.pole.at + 36) as usize != pole_count {
        return Err("pole count disagrees with the header");
    }
    let size = dimension * 4;
    if kids.pole.end - kids.pole.at < 38 + pole_count * size {
        return Err("pole element short");
    }
    let mut poles: Vec<Vec<f64>> = Vec::with_capacity(pole_count);
    for i in 0..pole_count {
        let o = kids.pole.at + 38 + i * size;
        poles.push(if dimension == 3 {
            vec![vax32(b, o) as f64, vax32(b, o + 4) as f64, vax32(b, o + 8) as f64]
        } else {
            vec![vax32(b, o) as f64, vax32(b, o + 4) as f64]
        });
    }
    let mut weights: Option<Vec<f64>> = None;
    if rational {
        let w_el = kids.weight.ok_or("rational without weights")?;
        if w_el.end - w_el.at < 36 + pole_count * 4 {
            return Err("weight element short");
        }
        let mut ws = Vec::with_capacity(pole_count);
        for i in 0..pole_count {
            let w = vax32(b, w_el.at + 36 + i * 4) as f64 / KNOT_SCALE;
            if !(w > 0.0) || !w.is_finite() {
                return Err("weight not positive");
            }
            ws.push(w);
        }
        weights = Some(ws);
    }
    let p = order - 1;
    if knot_count == 0 {
        // uniform: no stored knots (see dgnCurves.ts for why an open curve is clamped and a closed one repeats its poles)
        if closed {
            let n = pole_count;
            let total = n + p;
            let ext_poles: Vec<Vec<f64>> = (0..total).map(|i| poles[i % n].clone()).collect();
            let ext_weights = weights.as_ref().map(|w| (0..total).map(|i| w[i % n]).collect());
            let knots: Vec<f64> = (0..n + p + order).map(|i| i as f64).collect();
            return Ok(Curve { poles: ext_poles, weights: ext_weights, knots, degree: p, closed: true });
        }
        let spans = (pole_count - p) as f64;
        let mut knots: Vec<f64> = vec![0.0; order];
        for i in 0..pole_count - order {
            knots.push((i + 1) as f64 / spans);
        }
        knots.extend(std::iter::repeat(1.0).take(order));
        return Ok(Curve { poles, weights, knots, degree: p, closed: false });
    }
    if closed {
        return Err("closed non-uniform curve (not read)");
    }
    // non-uniform, open: the stored knots are the interior ones, with the order repeated at each end
    if knot_count != pole_count - order {
        return Err("knot count disagrees with the header");
    }
    let k_el = match kids.knot {
        Some(k) if k.end - k.at >= 36 + knot_count * 4 => k,
        _ => return Err("knot element short"),
    };
    let mut interior: Vec<f64> = Vec::with_capacity(knot_count);
    for i in 0..knot_count {
        let k = vax32(b, k_el.at + 36 + i * 4) as f64 / KNOT_SCALE;
        if !k.is_finite() || k < 0.0 || k > 1.0 {
            return Err("knot outside 0 to 1");
        }
        if let Some(&last) = interior.last() {
            if k < last {
                return Err("knots out of order");
            }
        }
        interior.push(k);
    }
    let mut knots: Vec<f64> = vec![0.0; order];
    knots.extend(interior);
    knots.extend(std::iter::repeat(1.0).take(order));
    Ok(Curve { poles, weights, knots, degree: p, closed: false })
}

/// sampleBspline: the curve as a polyline of UOR points (the last is the end; a closed curve's start is not repeated).
/// The basis is a fixed array and each point's sums are in fixed arrays: only the output points allocate.
pub fn sample_bspline(c: &Curve) -> Vec<Vec<f64>> {
    let n = c.poles.len();
    let p = c.degree;
    let k = &c.knots;
    let dim = c.poles[0].len();
    let lo = k[p];
    let hi = k[n];
    let per_span = 12;
    let mut spans = 0usize;
    for s in p..n {
        if k[s] < k[s + 1] {
            spans += 1;
        }
    }
    let cap = 4000usize.min(16usize.max(spans * per_span));
    let end = hi;
    let mut out: Vec<Vec<f64>> = Vec::with_capacity(cap + 1);
    for s in 0..=cap {
        let t = if s == cap { end } else { lo + ((end - lo) * s as f64) / cap as f64 };
        let span = find_span(k, p, n, t);
        let bf = basis_funs(k, span, t, p);
        let mut acc = [0.0f64; 3];
        let mut wsum = 0.0;
        for j in 0..=p {
            let i = span + j - p;
            let w = match &c.weights {
                Some(ws) => ws[i],
                None => 1.0,
            };
            let f = bf[j] * w;
            wsum += f;
            let pole = &c.poles[i];
            for d in 0..dim {
                acc[d] += f * pole[d];
            }
        }
        out.push((0..dim).map(|d| acc[d] / wsum).collect());
    }
    if c.closed && out.len() > 1 {
        out.pop();
    }
    out
}
