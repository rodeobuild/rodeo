//! The 4 × 4 matrices of ../src/read.ts (row-major, applied to column vectors), step for step.

use rodeo_format::js;

/// A 4 × 4 matrix, row-major.
pub type M4 = [f64; 16];

/// `arr[i] ?? d`: the item, or the default past the end.
pub fn or_at(v: &[f64], i: usize, d: f64) -> f64 {
    v.get(i).copied().unwrap_or(d)
}

pub fn i4() -> M4 {
    [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0]
}

pub fn mul(a: &M4, b: &M4) -> M4 {
    let mut out = [0.0; 16];
    for r in 0..4 {
        for c in 0..4 {
            let mut s = 0.0;
            for k in 0..4 {
                s += a[r * 4 + k] * b[k * 4 + c];
            }
            out[r * 4 + c] = s;
        }
    }
    out
}

pub fn trans_m(x: f64, y: f64, z: f64) -> M4 {
    [1.0, 0.0, 0.0, x, 0.0, 1.0, 0.0, y, 0.0, 0.0, 1.0, z, 0.0, 0.0, 0.0, 1.0]
}

pub fn scale_m(x: f64, y: f64, z: f64) -> M4 {
    [x, 0.0, 0.0, 0.0, 0.0, y, 0.0, 0.0, 0.0, 0.0, z, 0.0, 0.0, 0.0, 0.0, 1.0]
}

/// A rotation of `angle` radians about the axis (x, y, z), by Rodrigues' formula (identity for a zero axis).
pub fn rot_m(x: f64, y: f64, z: f64, angle: f64) -> M4 {
    let len = js::hypot3(x, y, z);
    if len < 1e-12 || angle == 0.0 {
        return i4();
    }
    let ax = x / len;
    let ay = y / len;
    let az = z / len;
    let c = js::cos(angle);
    let s = js::sin(angle);
    let t = 1.0 - c;
    [
        t * ax * ax + c,
        t * ax * ay - s * az,
        t * ax * az + s * ay,
        0.0,
        t * ax * ay + s * az,
        t * ay * ay + c,
        t * ay * az - s * ax,
        0.0,
        t * ax * az - s * ay,
        t * ay * az + s * ax,
        t * az * az + c,
        0.0,
        0.0,
        0.0,
        0.0,
        1.0,
    ]
}

/// A point through a matrix.
pub fn at(m: &M4, x: f64, y: f64, z: f64) -> [f64; 3] {
    [
        m[0] * x + m[1] * y + m[2] * z + m[3],
        m[4] * x + m[5] * y + m[6] * z + m[7],
        m[8] * x + m[9] * y + m[10] * z + m[11],
    ]
}

/// The determinant of a matrix's 3 × 3 part.
pub fn det3(m: &M4) -> f64 {
    m[0] * (m[5] * m[10] - m[6] * m[9]) - m[1] * (m[4] * m[10] - m[6] * m[8]) + m[2] * (m[4] * m[9] - m[5] * m[8])
}

/// A VRML transform: T · C · R · SR · S · SR⁻¹ · C⁻¹ (read.ts's composeM).
pub fn compose_m(t: &[f64], c: &[f64], r: &[f64], so: &[f64], s: &[f64]) -> M4 {
    let rot = rot_m(or_at(r, 0, 0.0), or_at(r, 1, 0.0), or_at(r, 2, 0.0), or_at(r, 3, 0.0));
    let sor = rot_m(or_at(so, 0, 0.0), or_at(so, 1, 0.0), or_at(so, 2, 0.0), or_at(so, 3, 0.0));
    let sor_inv = rot_m(or_at(so, 0, 0.0), or_at(so, 1, 0.0), or_at(so, 2, 0.0), -or_at(so, 3, 0.0));
    let cx = or_at(c, 0, 0.0);
    let cy = or_at(c, 1, 0.0);
    let cz = or_at(c, 2, 0.0);
    let mut m = trans_m(or_at(t, 0, 0.0), or_at(t, 1, 0.0), or_at(t, 2, 0.0));
    m = mul(&m, &trans_m(cx, cy, cz));
    m = mul(&m, &rot);
    m = mul(&m, &sor);
    m = mul(&m, &scale_m(or_at(s, 0, 1.0), or_at(s, 1, 1.0), or_at(s, 2, 1.0)));
    m = mul(&m, &sor_inv);
    mul(&m, &trans_m(-cx, -cy, -cz))
}

/// The rotation that turns the y axis onto a unit direction.
pub fn turn_y(d: &[f64; 3]) -> M4 {
    let [dx, dy, dz] = *d;
    let ax = dz;
    let az = -dx;
    let len = js::hypot2(ax, az);
    if len < 1e-9 {
        return if dy >= 0.0 { i4() } else { rot_m(1.0, 0.0, 0.0, std::f64::consts::PI) };
    }
    rot_m(ax, 0.0, az, js::acos(js::max(-1.0, js::min(1.0, dy))))
}
