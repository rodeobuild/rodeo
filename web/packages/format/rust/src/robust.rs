//! robust-predicates 3.0.3's orient2d (Vladimir Agafonkin, after Jonathan Shewchuk's predicates), step for step as
//! esm/orient2d.js and esm/util.js run it, so polygon-clipping's sign decisions (and so its output) are the same to the
//! bit. The adaptive path's expansions are kept exactly: the same two-product tails, the same two-two differences, and
//! the same fast-expansion sums (zero components dropped), in the same order. Rust never fuses a multiply and an add,
//! so each operation rounds as JavaScript's does.
//!
//! Unlicense: This is free and unencumbered software released into the public domain (the notice robust-predicates
//! carries). Shewchuk's predicates are in the public domain.

const EPSILON: f64 = 1.1102230246251565e-16;
const SPLITTER: f64 = 134217729.0;
const RESULTERRBOUND: f64 = (3.0 + 8.0 * EPSILON) * EPSILON;
const CCWERRBOUND_A: f64 = (3.0 + 16.0 * EPSILON) * EPSILON;
const CCWERRBOUND_B: f64 = (2.0 + 12.0 * EPSILON) * EPSILON;
const CCWERRBOUND_C: f64 = (9.0 + 64.0 * EPSILON) * EPSILON * EPSILON;

/// `e[i]`, and 0 past the end (where JavaScript reads undefined, which the sum never uses).
fn at(e: &[f64], i: usize) -> f64 {
    e.get(i).copied().unwrap_or(0.0)
}

/// util.js's `sum`: fast_expansion_sum_zeroelim. Writes the sum's components into `h` (cleared first), returns the
/// count written.
fn sum(elen: usize, e: &[f64], flen: usize, f: &[f64], h: &mut Vec<f64>) -> usize {
    h.clear();
    let mut enow = at(e, 0);
    let mut fnow = at(f, 0);
    let mut eindex = 0usize;
    let mut findex = 0usize;
    let mut q;
    if (fnow > enow) == (fnow > -enow) {
        q = enow;
        eindex += 1;
        enow = at(e, eindex);
    } else {
        q = fnow;
        findex += 1;
        fnow = at(f, findex);
    }
    if eindex < elen && findex < flen {
        let mut qnew;
        let mut hh;
        if (fnow > enow) == (fnow > -enow) {
            qnew = enow + q;
            hh = q - (qnew - enow);
            eindex += 1;
            enow = at(e, eindex);
        } else {
            qnew = fnow + q;
            hh = q - (qnew - fnow);
            findex += 1;
            fnow = at(f, findex);
        }
        q = qnew;
        if hh != 0.0 {
            h.push(hh);
        }
        while eindex < elen && findex < flen {
            let bvirt;
            if (fnow > enow) == (fnow > -enow) {
                qnew = q + enow;
                bvirt = qnew - q;
                hh = q - (qnew - bvirt) + (enow - bvirt);
                eindex += 1;
                enow = at(e, eindex);
            } else {
                qnew = q + fnow;
                bvirt = qnew - q;
                hh = q - (qnew - bvirt) + (fnow - bvirt);
                findex += 1;
                fnow = at(f, findex);
            }
            q = qnew;
            if hh != 0.0 {
                h.push(hh);
            }
        }
    }
    while eindex < elen {
        let qnew = q + enow;
        let bvirt = qnew - q;
        let hh = q - (qnew - bvirt) + (enow - bvirt);
        eindex += 1;
        enow = at(e, eindex);
        q = qnew;
        if hh != 0.0 {
            h.push(hh);
        }
    }
    while findex < flen {
        let qnew = q + fnow;
        let bvirt = qnew - q;
        let hh = q - (qnew - bvirt) + (fnow - bvirt);
        findex += 1;
        fnow = at(f, findex);
        q = qnew;
        if hh != 0.0 {
            h.push(hh);
        }
    }
    if q != 0.0 || h.is_empty() {
        h.push(q);
    }
    h.len()
}

/// util.js's `estimate`: the components added in order.
fn estimate(e: &[f64]) -> f64 {
    let mut q = e[0];
    for &x in &e[1..] {
        q += x;
    }
    q
}

/// The low part of a product: `s1` is `x * y` rounded, and this is what it dropped (Dekker's split, as orient2d.js
/// writes each one out).
fn product_tail(x: f64, y: f64, p: f64) -> f64 {
    let c = SPLITTER * x;
    let ahi = c - (c - x);
    let alo = x - ahi;
    let c = SPLITTER * y;
    let bhi = c - (c - y);
    let blo = y - bhi;
    alo * blo - (p - ahi * bhi - alo * bhi - ahi * blo)
}

/// The difference of two products, `a1 + a0 - (b1 + b0)`, as four components (orient2d.js's B, C1, C2 and D blocks).
fn two_two_diff(s1: f64, s0: f64, t1: f64, t0: f64) -> [f64; 4] {
    let mut i = s0 - t0;
    let mut bvirt = s0 - i;
    let u0 = s0 - (i + bvirt) + (bvirt - t0);
    let j = s1 + i;
    bvirt = j - s1;
    let z0 = s1 - (j - bvirt) + (i - bvirt);
    i = z0 - t1;
    bvirt = z0 - i;
    let u1 = z0 - (i + bvirt) + (bvirt - t1);
    let u3 = j + i;
    bvirt = u3 - j;
    let u2 = j - (u3 - bvirt) + (i - bvirt);
    [u0, u1, u2, u3]
}

fn orient2dadapt(ax: f64, ay: f64, bx: f64, by: f64, cx: f64, cy: f64, detsum: f64) -> f64 {
    let acx = ax - cx;
    let bcx = bx - cx;
    let acy = ay - cy;
    let bcy = by - cy;

    let s1 = acx * bcy;
    let s0 = product_tail(acx, bcy, s1);
    let t1 = acy * bcx;
    let t0 = product_tail(acy, bcx, t1);
    let b = two_two_diff(s1, s0, t1, t0);

    let mut det = estimate(&b);
    let mut errbound = CCWERRBOUND_B * detsum;
    if det >= errbound || -det >= errbound {
        return det;
    }

    let mut bvirt = ax - acx;
    let acxtail = ax - (acx + bvirt) + (bvirt - cx);
    bvirt = bx - bcx;
    let bcxtail = bx - (bcx + bvirt) + (bvirt - cx);
    bvirt = ay - acy;
    let acytail = ay - (acy + bvirt) + (bvirt - cy);
    bvirt = by - bcy;
    let bcytail = by - (bcy + bvirt) + (bvirt - cy);

    if acxtail == 0.0 && acytail == 0.0 && bcxtail == 0.0 && bcytail == 0.0 {
        return det;
    }

    errbound = CCWERRBOUND_C * detsum + RESULTERRBOUND * det.abs();
    det += (acx * bcytail + bcy * acxtail) - (acy * bcxtail + bcx * acytail);
    if det >= errbound || -det >= errbound {
        return det;
    }

    let mut c1 = Vec::with_capacity(8);
    {
        let s1 = acxtail * bcy;
        let s0 = product_tail(acxtail, bcy, s1);
        let t1 = acytail * bcx;
        let t0 = product_tail(acytail, bcx, t1);
        let u = two_two_diff(s1, s0, t1, t0);
        sum(4, &b, 4, &u, &mut c1);
    }
    let c1len = c1.len();

    let mut c2 = Vec::with_capacity(12);
    {
        let s1 = acx * bcytail;
        let s0 = product_tail(acx, bcytail, s1);
        let t1 = acy * bcxtail;
        let t0 = product_tail(acy, bcxtail, t1);
        let u = two_two_diff(s1, s0, t1, t0);
        sum(c1len, &c1, 4, &u, &mut c2);
    }
    let c2len = c2.len();

    let mut d = Vec::with_capacity(16);
    {
        let s1 = acxtail * bcytail;
        let s0 = product_tail(acxtail, bcytail, s1);
        let t1 = acytail * bcxtail;
        let t0 = product_tail(acytail, bcxtail, t1);
        let u = two_two_diff(s1, s0, t1, t0);
        sum(c2len, &c2, 4, &u, &mut d);
    }
    d[d.len() - 1]
}

/// orient2d(a, b, c): the sign of the determinant of the three points, exact (robust-predicates' orient2d): positive
/// when c is to the left of a -> b.
pub fn orient2d(ax: f64, ay: f64, bx: f64, by: f64, cx: f64, cy: f64) -> f64 {
    let detleft = (ay - cy) * (bx - cx);
    let detright = (ax - cx) * (by - cy);
    let det = detleft - detright;
    let detsum = (detleft + detright).abs();
    if det.abs() >= CCWERRBOUND_A * detsum {
        return det;
    }
    -orient2dadapt(ax, ay, bx, by, cx, cy, detsum)
}
