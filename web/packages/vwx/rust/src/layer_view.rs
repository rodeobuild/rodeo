//! layerView.ts: a design layer's saved view (readLayerView, writeLayerView). Offsets as the TypeScript gives them:
//! the 3 × 3 matrix at +0x168, the origin t at +0x1b0, the projection byte at +0x1c8, the render mode at +0x1ca and a
//! perspective's eye distance at +0x1cc.
//! PLAN_VIEW is a constant the editor takes from the TypeScript; it has no bytes to read.

use crate::legacy::R;

const MATRIX: usize = 0x168;
const ORIGIN: usize = 0x1b0;
const PROJECTION: usize = 0x1c8;
const RENDER_MODE: usize = 0x1ca;
const DISTANCE: usize = 0x1cc;
const NEAR: usize = 0x1d4;
const END: usize = RENDER_MODE + 1;
const SCALE: usize = 0xf8;
const NORMAL_DISTANCE: f64 = 247.904;

const PLAN: u8 = 6;
const ORTHOGONAL: u8 = 0;
const PERSPECTIVE: u8 = 1;

/// A view as the TypeScript reads it: the projection's name, the render mode, the axes and the view point.
#[derive(Debug, Clone, PartialEq)]
pub struct LayerView {
    pub projection: &'static str,
    pub render_mode: u8,
    pub right: [f64; 3],
    pub up: [f64; 3],
    pub toward: [f64; 3],
    pub at: [f64; 3],
}

fn f64_at(d: &[u8], at: usize) -> f64 {
    let mut a = [0u8; 8];
    a.copy_from_slice(&d[at..at + 8]);
    f64::from_le_bytes(a)
}

fn dot(a: &[f64; 3], b: &[f64; 3]) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

/// How far a perspective's eye is from the plane it is drawn on; 0 when the record gives none.
fn eye_distance(d: &[u8]) -> f64 {
    let v = if d.len() >= DISTANCE + 8 { f64_at(d, DISTANCE) } else { 0.0 };
    if v.is_finite() && v > 0.0 { v } else { 0.0 }
}

/// A layer record's view, or None when the record is too short to hold one or its matrix is not finite.
pub fn read_layer_view(d: &[u8]) -> Option<LayerView> {
    if d.len() < END {
        return None;
    }
    let m: [f64; 9] = std::array::from_fn(|k| f64_at(d, MATRIX + 8 * k));
    if !m.iter().all(|x| x.is_finite()) {
        return None;
    }
    let column = |j: usize| [m[j], m[3 + j], m[6 + j]];
    let t: [f64; 3] = std::array::from_fn(|k| f64_at(d, ORIGIN + 8 * k));
    let p = d[PROJECTION];
    let back = if p == PERSPECTIVE { eye_distance(d) } else { 0.0 };
    // -M·t and back to a perspective's eye, summed in the TypeScript's order
    let at = |i: usize| {
        let v = -(m[3 * i] * t[0] + m[3 * i + 1] * t[1] + m[3 * i + 2] * t[2]);
        if back > 0.0 { v + m[3 * i + 2] * back } else { v }
    };
    Some(LayerView {
        projection: match p {
            PLAN => "plan",
            ORTHOGONAL => "orthogonal",
            PERSPECTIVE => "perspective",
            _ => "other",
        },
        render_mode: d[RENDER_MODE],
        right: column(0),
        up: column(1),
        toward: column(2),
        at: [at(0), at(1), at(2)],
    })
}

/// writeLayerView: a copy of the record holding `view`. `projection` is the name the caller gave (None when it was not
/// a string); `render_mode` and `at` are the numbers given; `axes` are right, up and toward. The TypeScript's checks
/// and messages are kept in their order.
pub fn write_layer_view(d: &[u8], projection: Option<&str>, render_mode: f64, axes: &[[f64; 3]; 3], at: &[f64; 3]) -> R<Vec<u8>> {
    if d.len() < END {
        return Err("this layer's record is too short to hold a view".to_string());
    }
    let unit = |a: &[f64; 3]| a.iter().all(|x| x.is_finite()) && (dot(a, a) - 1.0).abs() < 1e-6;
    let [right, up, toward] = axes;
    if !(axes.iter().all(unit))
        || dot(right, up).abs() > 1e-6
        || dot(right, toward).abs() > 1e-6
        || dot(up, toward).abs() > 1e-6
    {
        return Err("a view's axes must be unit length and at right angles".to_string());
    }
    // PROJECTIONS[name]: an unknown name gives undefined, which a Uint8Array keeps as 0; `other` gives null and throws
    let code: u8 = match projection {
        Some("plan") => PLAN,
        Some("orthogonal") => ORTHOGONAL,
        Some("perspective") => PERSPECTIVE,
        Some("other") => return Err("only Top/Plan, orthogonal and perspective views are written".to_string()),
        _ => 0,
    };
    let is_int_mode = render_mode.fract() == 0.0 && (0.0..=255.0).contains(&render_mode);
    if !is_int_mode || !at.iter().all(|x| x.is_finite()) {
        return Err("no such render mode or view point".to_string());
    }
    let mut out = d.to_vec();
    for i in 0..3 {
        for j in 0..3 {
            out[MATRIX + 8 * (3 * i + j)..MATRIX + 8 * (3 * i + j) + 8].copy_from_slice(&axes[j][i].to_le_bytes());
        }
    }
    let mut back = 0.0;
    if code == PERSPECTIVE && d.len() >= NEAR + 8 {
        // the distance a layer in perspective has stays; one that wasn't takes the normal one for its scale
        back = if d[PROJECTION] == PERSPECTIVE { eye_distance(d) } else { 0.0 };
        if back == 0.0 {
            let scale = f64_at(d, SCALE);
            back = NORMAL_DISTANCE * if scale.is_finite() && scale > 0.0 { scale } else { 1.0 };
            out[DISTANCE..DISTANCE + 8].copy_from_slice(&back.to_le_bytes());
            out[NEAR..NEAR + 8].copy_from_slice(&(0.99 * back).to_le_bytes());
        }
    }
    // t = −Mᵀ·at, M's columns being the axes; a Top/Plan view keeps the origin at 0, a perspective's plane is before its eye
    for (k, axis) in axes.iter().enumerate() {
        let t = if projection == Some("plan") { 0.0 } else { -dot(axis, at) };
        let v = if k == 2 && back > 0.0 { t + back } else { t };
        out[ORIGIN + 8 * k..ORIGIN + 8 * k + 8].copy_from_slice(&v.to_le_bytes());
    }
    out[PROJECTION] = code;
    out[RENDER_MODE] = render_mode as u8;
    Ok(out)
}
