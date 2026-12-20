//! read.ts's matrix and vector helpers: 4 × 4 matrices row by row, applied to column vectors, as read.ts computes them.

use rodeo_format::js;

pub type V3 = [f64; 3];
pub type M4 = [f64; 16];

pub const I4: M4 = [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0];

pub fn cross(a: V3, b: V3) -> V3 {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

pub fn dot(a: V3, b: V3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

pub fn neg(a: V3) -> V3 {
    [-a[0], -a[1], -a[2]]
}

/// a · b, both 4 × 4 row by row
pub fn mul4(a: &M4, b: &M4) -> M4 {
    let mut out = [0.0; 16];
    for r in 0..4 {
        for c in 0..4 {
            let mut v = 0.0;
            for k in 0..4 {
                v += a[4 * r + k] * b[4 * k + c];
            }
            out[4 * r + c] = v;
        }
    }
    out
}

/// The product of several matrices, left to right (read.ts's chain: reduce from the identity).
pub fn chain(ms: &[M4]) -> M4 {
    let mut acc = I4;
    for m in ms {
        acc = mul4(&acc, m);
    }
    acc
}

/// The determinant of a matrix's 3 × 3 part.
pub fn det3(m: &M4) -> f64 {
    m[0] * (m[5] * m[10] - m[6] * m[9]) - m[1] * (m[4] * m[10] - m[6] * m[8]) + m[2] * (m[4] * m[9] - m[5] * m[8])
}

/// The three rows applied to a world matrix, as a 3 × 4 affine map flattened row by row.
pub fn apply_rows(rows: &[V3], w: &M4) -> [f64; 12] {
    let mut out = [0.0; 12];
    let mut i = 0;
    for q in rows {
        for c in 0..4 {
            out[i] = q[0] * w[c] + q[1] * w[4 + c] + q[2] * w[8 + c];
            i += 1;
        }
    }
    out
}

pub fn translate(v: V3) -> M4 {
    [1.0, 0.0, 0.0, v[0], 0.0, 1.0, 0.0, v[1], 0.0, 0.0, 1.0, v[2], 0.0, 0.0, 0.0, 1.0]
}

pub fn scale_of(v: V3) -> M4 {
    [v[0], 0.0, 0.0, 0.0, 0.0, v[1], 0.0, 0.0, 0.0, 0.0, v[2], 0.0, 0.0, 0.0, 0.0, 1.0]
}

/// A rotation about one axis by an angle in radians (right-handed).
fn rot_axis(axis: char, a: f64) -> M4 {
    let c = js::cos(a);
    let s = js::sin(a);
    match axis {
        'X' => [1.0, 0.0, 0.0, 0.0, 0.0, c, -s, 0.0, 0.0, s, c, 0.0, 0.0, 0.0, 0.0, 1.0],
        'Y' => [c, 0.0, s, 0.0, 0.0, 1.0, 0.0, 0.0, -s, 0.0, c, 0.0, 0.0, 0.0, 0.0, 1.0],
        _ => [c, -s, 0.0, 0.0, s, c, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0],
    }
}

/// Euler angles in degrees, applied in the order's letters: "XYZ" is Rz · Ry · Rx, so x turns first.
pub fn euler(deg: V3, order: &str) -> M4 {
    let mut m = I4;
    for axis in order.chars() {
        let i = match axis {
            'X' => 0,
            'Y' => 1,
            _ => 2,
        };
        m = mul4(&rot_axis(axis, (deg[i] * std::f64::consts::PI) / 180.0), &m);
    }
    m
}

/// The rotation part of a rotation matrix, transposed: its inverse.
pub fn transpose3(m: &M4) -> M4 {
    [m[0], m[4], m[8], 0.0, m[1], m[5], m[9], 0.0, m[2], m[6], m[10], 0.0, 0.0, 0.0, 0.0, 1.0]
}

/// A matrix's rotation and scale part, with its translation taken out.
pub fn linear_of(m: &M4) -> M4 {
    [m[0], m[1], m[2], 0.0, m[4], m[5], m[6], 0.0, m[8], m[9], m[10], 0.0, 0.0, 0.0, 0.0, 1.0]
}

/// The inverse of an affine matrix, or None when its 3 × 3 part is singular (a zero scale).
pub fn inv_affine(m: &M4) -> Option<M4> {
    let d = det3(m);
    if !d.is_finite() || d.abs() < 1e-300 {
        return None;
    }
    let e = |r: usize, c: usize| m[4 * r + c];
    let b = [
        (e(1, 1) * e(2, 2) - e(1, 2) * e(2, 1)) / d,
        (e(0, 2) * e(2, 1) - e(0, 1) * e(2, 2)) / d,
        (e(0, 1) * e(1, 2) - e(0, 2) * e(1, 1)) / d,
        (e(1, 2) * e(2, 0) - e(1, 0) * e(2, 2)) / d,
        (e(0, 0) * e(2, 2) - e(0, 2) * e(2, 0)) / d,
        (e(0, 2) * e(1, 0) - e(0, 0) * e(1, 2)) / d,
        (e(1, 0) * e(2, 1) - e(1, 1) * e(2, 0)) / d,
        (e(0, 1) * e(2, 0) - e(0, 0) * e(2, 1)) / d,
        (e(0, 0) * e(1, 1) - e(0, 1) * e(1, 0)) / d,
    ];
    let t = [e(0, 3), e(1, 3), e(2, 3)];
    let bt: Vec<f64> = (0..3).map(|r| -(b[3 * r] * t[0] + b[3 * r + 1] * t[1] + b[3 * r + 2] * t[2])).collect();
    Some([b[0], b[1], b[2], bt[0], b[3], b[4], b[5], bt[1], b[6], b[7], b[8], bt[2], 0.0, 0.0, 0.0, 1.0])
}

/// A matrix as text that tells the same placements apart, to a part in a billion (read.ts's key).
pub fn key(m: &M4) -> String {
    let mut s = String::new();
    for (i, v) in m.iter().enumerate() {
        if i > 0 {
            s.push(' ');
        }
        if v.abs() < 1e-12 {
            s.push('0');
        } else {
            s.push_str(&js::num_to_string(crate::jsx::to_precision9(*v)));
        }
    }
    s
}

/// The frame's translation part of a placement matrix, and the column for `i` of the rows.
pub fn col3(m: &M4, c: usize) -> V3 {
    [m[c], m[4 + c], m[8 + c]]
}
