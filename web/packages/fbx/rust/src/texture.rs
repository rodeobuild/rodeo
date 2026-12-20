//! fbxTexture.ts: a Texture record's placement (Translation, Rotation, Scaling and the pivots they turn about), as the
//! 2D map a UV goes through to reach the picture, following ufbx's rule step for step.

use crate::math::V3;
use rodeo_format::js;

/// One Texture record's placement, as its Properties70 gives it (zeros and ones where it does not).
#[derive(Clone, Copy, Debug)]
pub struct Placement {
    pub translation: V3,
    /// degrees, Euler XYZ
    pub rotation: V3,
    pub scaling: V3,
    pub rotation_pivot: V3,
    pub scaling_pivot: V3,
}

type M3 = [f64; 9];

const IDENTITY: M3 = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0];

/// The placement's rotation matrix for Euler XYZ degrees: the X turn first, then Y, then Z (R = Rz · Ry · Rx).
fn euler_xyz(deg: V3) -> M3 {
    let rad = std::f64::consts::PI / 180.0;
    let a = deg[0] * rad;
    let b = deg[1] * rad;
    let c = deg[2] * rad;
    let (ca, sa) = (js::cos(a), js::sin(a));
    let (cb, sb) = (js::cos(b), js::sin(b));
    let (cc, sc) = (js::cos(c), js::sin(c));
    let rx: M3 = [1.0, 0.0, 0.0, 0.0, ca, -sa, 0.0, sa, ca];
    let ry: M3 = [cb, 0.0, sb, 0.0, 1.0, 0.0, -sb, 0.0, cb];
    let rz: M3 = [cc, -sc, 0.0, sc, cc, 0.0, 0.0, 0.0, 1.0];
    mul3(&rz, &mul3(&ry, &rx))
}

fn mul3(a: &M3, b: &M3) -> M3 {
    let mut out = [0.0; 9];
    for r in 0..3 {
        for c in 0..3 {
            out[3 * r + c] = a[3 * r] * b[c] + a[3 * r + 1] * b[3 + c] + a[3 * r + 2] * b[6 + c];
        }
    }
    out
}

fn apply(m: &M3, v: V3) -> V3 {
    [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]]
}

/// The texture-to-UV map as ufbx builds it: sub the scaling pivot, scale, add it back; sub the rotation pivot, turn,
/// add it back; then add the translation. Each operation acts on the result so far.
fn texture_to_uv(p: &Placement) -> (V3, M3) {
    let mut tr: V3 = [0.0, 0.0, 0.0];
    let mut rot: M3 = IDENTITY;
    let mut scale: V3 = [1.0, 1.0, 1.0];
    let add = |tr: &mut V3, v: V3| *tr = [tr[0] + v[0], tr[1] + v[1], tr[2] + v[2]];
    let sub = |tr: &mut V3, v: V3| *tr = [tr[0] - v[0], tr[1] - v[1], tr[2] - v[2]];
    sub(&mut tr, p.scaling_pivot);
    // mulScale
    tr = [tr[0] * p.scaling[0], tr[1] * p.scaling[1], tr[2] * p.scaling[2]];
    scale = [scale[0] * p.scaling[0], scale[1] * p.scaling[1], scale[2] * p.scaling[2]];
    add(&mut tr, p.scaling_pivot);
    sub(&mut tr, p.rotation_pivot);
    // mulRotate
    let d = p.rotation;
    if !(d[0] == 0.0 && d[1] == 0.0 && d[2] == 0.0) {
        let q = euler_xyz(d);
        rot = mul3(&q, &rot);
        tr = apply(&q, tr);
    }
    add(&mut tr, p.rotation_pivot);
    add(&mut tr, p.translation);
    // the linear part is R · diag(S): column j of R scaled by S[j]
    let lin: M3 = [
        rot[0] * scale[0],
        rot[1] * scale[1],
        rot[2] * scale[2],
        rot[3] * scale[0],
        rot[4] * scale[1],
        rot[5] * scale[2],
        rot[6] * scale[0],
        rot[7] * scale[1],
        rot[8] * scale[2],
    ];
    (tr, lin)
}

/// Whether a placement moves nothing: no translation, no turn and unit scale (ufbx's identity test).
pub fn is_identity_placement(p: &Placement) -> bool {
    let zero = |v: V3| v[0] == 0.0 && v[1] == 0.0 && v[2] == 0.0;
    let one = |v: V3| v[0] == 1.0 && v[1] == 1.0 && v[2] == 1.0;
    zero(p.translation) && zero(p.rotation) && one(p.scaling)
}

/// The map from a UV coordinate to the texture coordinate the picture is sampled at: the inverse of the texture-to-UV
/// map. None when the placement is the identity, or when it cannot be inverted.
#[derive(Clone, Copy, Debug)]
pub struct UvMap {
    tr: V3,
    i00: f64,
    i01: f64,
    i10: f64,
    i11: f64,
}

impl UvMap {
    pub fn apply(&self, u: f64, v: f64) -> [f64; 2] {
        let du = u - self.tr[0];
        let dv = v - self.tr[1];
        [self.i00 * du + self.i01 * dv, self.i10 * du + self.i11 * dv]
    }
}

pub fn uv_to_texture_map(p: &Placement) -> Option<UvMap> {
    if is_identity_placement(p) {
        return None;
    }
    let (tr, lin) = texture_to_uv(p);
    let b00 = lin[0];
    let b01 = lin[1];
    let b10 = lin[3];
    let b11 = lin[4];
    let det = b00 * b11 - b01 * b10;
    if !det.is_finite() || det.abs() < 1e-12 {
        return None;
    }
    Some(UvMap { tr, i00: b11 / det, i01: -b01 / det, i10: -b10 / det, i11: b00 / det })
}
