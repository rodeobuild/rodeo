//! The matrices (column-major 4 × 4, as the spec's transforms are) and the WGS 84 maths of read.ts, step for step, so
//! they give its numbers to the bit. `applyPoint`, `ecefOf`, `geodeticOf` and `enuMatrix` are public for the other
//! readers that place points (i3s uses them).

use rodeo_format::js;

/// A column-major 4 × 4 matrix.
pub type Mat = [f64; 16];

/// The identity.
pub const I4: Mat = [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0];
/// glTF's y-up to 3D Tiles' z-up: a rotation of pi/2 about x, so (x, y, z) goes to (x, -z, y).
pub const Y_TO_Z: Mat = [1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, -1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0];
/// WGS 84.
pub const A_AXIS: f64 = 6378137.0;
pub const E2: f64 = 0.0066943799901413165;

/// `mul(a, b)`: a after b.
pub fn mul(a: &Mat, b: &Mat) -> Mat {
    let mut o = [0.0f64; 16];
    for c in 0..4 {
        for r in 0..4 {
            let mut s = 0.0;
            for k in 0..4 {
                s += a[k * 4 + r] * b[c * 4 + k];
            }
            o[c * 4 + r] = s;
        }
    }
    o
}

pub fn translation(x: f64, y: f64, z: f64) -> Mat {
    [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, x, y, z, 1.0]
}

/// The point m puts (x, y, z) at.
pub fn apply_point(m: &Mat, x: f64, y: f64, z: f64) -> [f64; 3] {
    [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]]
}

/// A rotation whose columns are the three given vectors (unit, mutually perpendicular).
pub fn columns(c0: [f64; 3], c1: [f64; 3], c2: [f64; 3]) -> Mat {
    [c0[0], c0[1], c0[2], 0.0, c1[0], c1[1], c1[2], 0.0, c2[0], c2[1], c2[2], 0.0, 0.0, 0.0, 0.0, 1.0]
}

pub fn cross(a: [f64; 3], b: [f64; 3]) -> [f64; 3] {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

/// `v / (Math.hypot(v) || 1)`: a zero or NaN length counts as 1.
pub fn unit(v: [f64; 3]) -> [f64; 3] {
    let h = js::hypot3(v[0], v[1], v[2]);
    let l = if h == 0.0 || h.is_nan() { 1.0 } else { h };
    [v[0] / l, v[1] / l, v[2] / l]
}

pub fn magnitude(v: [f64; 3]) -> f64 {
    js::hypot3(v[0], v[1], v[2])
}

/// WGS 84 longitude, latitude (radians) and height (metres) as ECEF metres.
pub fn ecef_of(lon: f64, lat: f64, h: f64) -> [f64; 3] {
    let sl = js::sin(lat);
    let n = A_AXIS / f64::sqrt(1.0 - E2 * sl * sl);
    [(n + h) * js::cos(lat) * js::cos(lon), (n + h) * js::cos(lat) * js::sin(lon), (n * (1.0 - E2) + h) * sl]
}

/// ECEF metres as longitude and latitude (radians).
pub fn geodetic_of(x: f64, y: f64, z: f64) -> (f64, f64) {
    let lon = js::atan2(y, x);
    let p = js::hypot(&[x, y]);
    let mut lat = js::atan2(z, p * (1.0 - E2));
    for _ in 0..6 {
        let sl = js::sin(lat);
        let n = A_AXIS / f64::sqrt(1.0 - E2 * sl * sl);
        lat = js::atan2(z + E2 * n * sl, p);
    }
    (lon, lat)
}

/// The east, north and up unit vectors (ECEF) at a longitude and latitude (radians).
fn enu_axes(lon: f64, lat: f64) -> ([f64; 3], [f64; 3], [f64; 3]) {
    let sl = js::sin(lat);
    let cl = js::cos(lat);
    (
        [-js::sin(lon), js::cos(lon), 0.0],
        [-sl * js::cos(lon), -sl * js::sin(lon), cl],
        [cl * js::cos(lon), cl * js::sin(lon), sl],
    )
}

/// ECEF to local east-north-up at `r` (ECEF metres), as a matrix: x east, y north, z up.
pub fn enu_matrix(r: [f64; 3]) -> Mat {
    let (lon, lat) = geodetic_of(r[0], r[1], r[2]);
    let (east, north, up) = enu_axes(lon, lat);
    let d = |v: [f64; 3]| -(v[0] * r[0] + v[1] * r[1] + v[2] * r[2]);
    [east[0], north[0], up[0], 0.0, east[1], north[1], up[1], 0.0, east[2], north[2], up[2], 0.0, d(east), d(north), d(up), 1.0]
}

/// An instance's orientation at an ECEF point: x east, y up, z = east x up (the spec's right, up and forward).
pub fn enu_basis(p: [f64; 3]) -> Mat {
    let (lon, lat) = geodetic_of(p[0], p[1], p[2]);
    let (east, _north, up) = enu_axes(lon, lat);
    columns(east, up, cross(east, up))
}

/// An oct-encoded unit vector (the spec's NORMAL_*_OCT32P: two uint16 per vector, [0, 65535] mapped to [-1, 1]).
pub fn oct_decode(u: f64, v: f64) -> [f64; 3] {
    let mut x = (u / 65535.0) * 2.0 - 1.0;
    let mut y = (v / 65535.0) * 2.0 - 1.0;
    let z = 1.0 - x.abs() - y.abs();
    if z < 0.0 {
        let ox = x;
        x = (1.0 - y.abs()) * (if ox >= 0.0 { 1.0 } else { -1.0 });
        y = (1.0 - ox.abs()) * (if y >= 0.0 { 1.0 } else { -1.0 });
    }
    unit([x, y, z])
}
