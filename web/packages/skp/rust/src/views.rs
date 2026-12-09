//! skpViews.ts, step for step: a saved view (or the model's own camera) as MeshView, in millimetres, z up. The camera
//! is read as JavaScript reads it: a missing or non-number field is undefined, which gives NaN in the arithmetic and
//! fails the comparisons the TypeScript makes (so the defaults apply).

use rodeo_format::{js, Obj, Value};

/// millimetres in an inch
const MM: f64 = 25.4;
/// the window's width over its height, which the file does not give
const ASPECT: f64 = 4.0 / 3.0;
/// the near plane, in millimetres, where a perspective view's frustum is measured
const NEAR: f64 = 10.0;

type V3 = [f64; 3];

fn sub(a: V3, b: V3) -> V3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
fn dot(a: V3, b: V3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
fn cross(a: V3, b: V3) -> V3 {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}
fn scale(a: V3, k: f64) -> V3 {
    [a[0] * k, a[1] * k, a[2] * k]
}
fn length(a: V3) -> f64 {
    js::hypot3(a[0], a[1], a[2])
}
fn unit(a: V3) -> Option<V3> {
    let n = length(a);
    if n > 1e-12 {
        Some(scale(a, 1.0 / n))
    } else {
        None
    }
}

/// JavaScript's truthiness for the values a camera holds
pub(crate) fn truthy(v: &Value) -> bool {
    match v {
        Value::Undefined | Value::Null => false,
        Value::Bool(b) => *b,
        Value::Num(n) => *n != 0.0 && !n.is_nan(),
        Value::Str(s) => !s.is_empty(),
        Value::Str16(s) => !s.is_empty(),
        _ => true,
    }
}

/// A value as the arithmetic reads it: a number, or NaN for undefined and anything else not a number.
pub(crate) fn num_of(v: &Value) -> f64 {
    v.as_f64().unwrap_or(f64::NAN)
}

/// `list[i]` for a number list held as Nums, F64s or an array: its number, NaN past the end or not a number.
fn item(list: &Value, i: usize) -> f64 {
    match list {
        Value::Nums(a) | Value::F64s(a) => a.get(i).copied().unwrap_or(f64::NAN),
        Value::Arr(a) => a.get(i).and_then(|v| v.as_f64()).unwrap_or(f64::NAN),
        _ => f64::NAN,
    }
}

/// skpView(name, cam): `name` is the view's name; `cam` holds eye, target, up, fov, parallel and orthoHeight.
/// Null where the file gives it no eye or target, or the eye and target coincide.
pub fn skp_view(name: &Value, cam: &Value) -> Value {
    let eye = cam.get("eye");
    let target = cam.get("target");
    if !truthy(eye) || !truthy(target) {
        return Value::Null;
    }
    let at: V3 = [item(eye, 0) * MM, item(eye, 1) * MM, item(eye, 2) * MM];
    let look: V3 = [item(target, 0) * MM, item(target, 1) * MM, item(target, 2) * MM];
    let Some(direction) = unit(sub(look, at)) else {
        return Value::Null;
    };
    // the up vector made square to the way it looks, else z up
    let up_value = cam.get("up");
    let given: V3 = if truthy(up_value) { [item(up_value, 0), item(up_value, 1), item(up_value, 2)] } else { [0.0, 0.0, 1.0] };
    let up = unit(sub(given, scale(direction, dot(given, direction)))).unwrap_or([0.0, 0.0, 1.0]);
    let right = unit(cross(direction, up)).unwrap_or([1.0, 0.0, 0.0]);
    let (projection, half_w, half_h) = if truthy(cam.get("parallel")) {
        // a parallel view's extent is its visible height, across by the window's shape
        let half = (num_of(cam.get("orthoHeight")) * MM) / 2.0;
        ("parallel", half * ASPECT, half)
    } else {
        let fov = num_of(cam.get("fov"));
        let fov = if fov > 0.0 && fov < 180.0 { fov } else { 35.0 };
        // the field of view is measured up the window's height
        let half = NEAR * js::tan((fov * std::f64::consts::PI) / 360.0);
        ("perspective", half * ASPECT, half)
    };
    let frustum = Obj::new()
        .set("left", -half_w)
        .set("right", half_w)
        .set("bottom", -half_h)
        .set("top", half_h)
        .set("near", NEAR);
    Obj::new()
        .set("name", name.clone())
        .set("projection", projection)
        .set("location", Value::Nums(at.to_vec()))
        .set("direction", Value::Nums(direction.to_vec()))
        .set("up", Value::Nums(up.to_vec()))
        .set("right", Value::Nums(right.to_vec()))
        .set("frustum", frustum)
        .set("target", Value::Nums(look.to_vec()))
        .into()
}
