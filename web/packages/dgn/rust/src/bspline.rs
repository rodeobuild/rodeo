//! The B-spline basis as dgnCurves.ts and dgnSurfaces.ts use it: FindSpan and BasisFuns (the NURBS book's), with the
//! basis in a fixed array (the order is at most 17, so a degree is at most 16).

/// The most basis functions any span needs: the order's maximum is 17 (a four-bit order field plus 2), so 17 values.
pub const MAX_BASIS: usize = 17;

/// FindSpan: the knot span that holds t; t at the end takes the last span.
pub fn find_span(knots: &[f64], degree: usize, pole_count: usize, t: f64) -> usize {
    if t >= knots[pole_count] {
        return pole_count - 1;
    }
    let mut lo = degree;
    let mut hi = pole_count;
    let mut mid = (lo + hi) >> 1;
    while t < knots[mid] || t >= knots[mid + 1] {
        if t < knots[mid] {
            hi = mid;
        } else {
            lo = mid;
        }
        mid = (lo + hi) >> 1;
    }
    mid
}

/// BasisFuns: the non-zero basis functions at t for the span, in the first degree + 1 entries of the result.
pub fn basis_funs(knots: &[f64], span: usize, t: f64, degree: usize) -> [f64; MAX_BASIS] {
    let mut n = [0.0f64; MAX_BASIS];
    let mut left = [0.0f64; MAX_BASIS];
    let mut right = [0.0f64; MAX_BASIS];
    n[0] = 1.0;
    for j in 1..=degree {
        left[j] = t - knots[span + 1 - j];
        right[j] = knots[span + j] - t;
        let mut saved = 0.0;
        for r in 0..j {
            let denom = right[r + 1] + left[j - r];
            let temp = if denom == 0.0 { 0.0 } else { n[r] / denom };
            n[r] = saved + right[r + 1] * temp;
            saved = left[j - r] * temp;
        }
        n[j] = saved;
    }
    n
}
