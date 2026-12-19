//! alignPlaneShapes.ts in Rust (module 13, ops 1303 to 1305): the fitting of the 3D Modeling set's Align Plane. A frame is
//! its origin and two axes (nine numbers); an alignment is an axis (or none), an angle in degrees, a centre and a move.
//! Each port runs the TypeScript's operations in the same order with the same float operations, so its values are the
//! same to the bit (Math.hypot is js::hypot3 or hypot2, Math.min, Math.max and Math.sign their JavaScript semantics,
//! Math.acos, Math.atan2 and Math.sqrt their engine functions). A turn's axis, its angle and the centre are read back as
//! the TypeScript's object: `axis` null is a flag of 0.
//!
//! Ops: 1303 alignFrames(from frame, to frame): the turn and move that put one frame on another.
//! 1304 faceOnPlane(point and normal, to frame): the least turn that lays a face on a plane, and the move square to it.
//! 1305 frameOfPoints(three points): the frame three points set, or no numbers when they set none.
//! The alignment comes back as eleven numbers: [flag, axis x, y, z, degrees, centre x, y, z, move x, y, z].

use rodeo_format::js;
use rodeo_format::Value;

type V3 = [f64; 3];
const PI: f64 = std::f64::consts::PI;
/// an angle this small (radians) is no turn (NO_TURN)
const NO_TURN: f64 = 1e-9;

fn sub(a: V3, b: V3) -> V3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
fn scale(a: V3, k: f64) -> V3 {
    [a[0] * k, a[1] * k, a[2] * k]
}
fn dot(a: V3, b: V3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
fn cross(a: V3, b: V3) -> V3 {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}
/// Math.hypot(...a)
fn hyp(a: V3) -> f64 {
    js::hypot3(a[0], a[1], a[2])
}
/// a scaled to length 1: scale(a, 1 / (Math.hypot(...a) || 1))
fn unit(a: V3) -> V3 {
    let h = hyp(a);
    let h = if h == 0.0 || h.is_nan() { 1.0 } else { h };
    scale(a, 1.0 / h)
}

/// A plane with axes on it: x and y unit and square, x × y up from it
#[derive(Clone, Copy)]
struct Frame {
    origin: V3,
    x: V3,
    y: V3,
}

/// A turn about `centre` (none when `axis` is None), then a move
struct Alignment {
    axis: Option<V3>,
    deg: f64,
    centre: V3,
    move_: V3,
}

fn up_of(f: &Frame) -> V3 {
    cross(f.x, f.y)
}

/// The frame three points set (frameOfPoints): the first its origin, its x axis toward the second, its y axis square
/// to that toward the third. None when they lie in a line or two meet.
fn frame_of_points(a: V3, b: V3, c: V3) -> Option<Frame> {
    let ab = sub(b, a);
    let span = js::max(hyp(ab), hyp(sub(c, a)));
    if !(span > 0.0) {
        return None;
    }
    let x = unit(ab);
    let ac = sub(c, a);
    let off = sub(ac, scale(x, dot(ac, x)));
    // the third point off the line by a ten-thousandth of the span at least
    if hyp(ab) < span * 1e-4 || hyp(off) < span * 1e-4 {
        return None;
    }
    Some(Frame { origin: a, x, y: unit(off) })
}

/// The axis and angle of turn of rows `r` (axisAngle); Ok(None) when it doesn't turn. Err where the TypeScript throws
/// (a NaN diagonal on the half-turn path, where indexOf finds no largest).
fn axis_angle(r: &[[f64; 3]; 3]) -> Result<Option<(V3, f64)>, String> {
    let c = js::min(1.0, js::max(-1.0, (r[0][0] + r[1][1] + r[2][2] - 1.0) / 2.0));
    let angle = js::acos(c);
    if angle < NO_TURN {
        return Ok(None);
    }
    let skew: V3 = [r[2][1] - r[1][2], r[0][2] - r[2][0], r[1][0] - r[0][1]];
    // near a half turn the skew part fades: the axis is read from the diagonal instead
    if hyp(skew) < 1e-6 {
        let k: [f64; 3] = [0, 1, 2].map(|i| js::max(0.0, (r[i][i] + 1.0) / 2.0).sqrt());
        let m = js::max_of(&k);
        let i = match k.iter().position(|&v| v == m) {
            Some(i) => i,
            None => return Err("no largest diagonal: the TypeScript throws here".into()),
        };
        let axis: V3 = [0, 1, 2].map(|j| if j == i { k[i] } else { (r[i][j] + r[j][i]) / (4.0 * k[i]) });
        return Ok(Some((unit(axis), (angle * 180.0) / PI)));
    }
    Ok(Some((unit(skew), (angle * 180.0) / PI)))
}

/// an axis within a whisker of z is z, so that the turn is one in plan, which every object takes
fn cleaned(axis: V3) -> V3 {
    if js::hypot2(axis[0], axis[1]) < 1e-9 {
        let s = js::sign(axis[2]);
        [0.0, 0.0, if s == 0.0 || s.is_nan() { 1.0 } else { s }]
    } else {
        axis
    }
}

/// The turn about `from`'s origin and the move that put frame `from` on frame `to`, axis for axis (alignFrames).
fn align_frames(from: &Frame, to: &Frame) -> Result<Alignment, String> {
    let (fz, tz) = (up_of(from), up_of(to));
    // to's axes as columns times from's as rows
    let mut r = [[0.0f64; 3]; 3];
    for i in 0..3 {
        for j in 0..3 {
            r[i][j] = to.x[i] * from.x[j] + to.y[i] * from.y[j] + tz[i] * fz[j];
        }
    }
    let turn = axis_angle(&r)?;
    Ok(Alignment {
        axis: turn.map(|(a, _)| cleaned(a)),
        deg: turn.map_or(0.0, |(_, d)| d),
        centre: from.origin,
        move_: sub(to.origin, from.origin),
    })
}

/// The least turn, about `point`, that lays a face (through `point`, its outside along `normal`) on plane `to` facing
/// down into it, and the move square to the plane that brings it there (faceOnPlane).
fn face_on_plane(point: V3, normal: V3, to: &Frame) -> Alignment {
    let n = unit(normal);
    let up = up_of(to);
    let down = scale(up, -1.0);
    let axis = cross(n, down);
    let (s, c) = (hyp(axis), dot(n, down));
    let mut turn: Option<(V3, f64)> = None;
    if s > NO_TURN {
        turn = Some((unit(axis), (js::atan2(s, c) * 180.0) / PI));
    } else if c < 0.0 {
        // facing up: a half turn about the plane's x axis, which lies along the face then
        turn = Some((unit(sub(to.x, scale(n, dot(to.x, n)))), 180.0));
    }
    Alignment {
        axis: turn.map(|(a, _)| cleaned(a)),
        deg: turn.map_or(0.0, |(_, d)| d),
        centre: point,
        move_: scale(up, -dot(sub(point, to.origin), up)),
    }
}

fn v3_of(p: &[f64]) -> Result<V3, String> {
    if p.len() != 3 {
        return Err("a point is three numbers".into());
    }
    Ok([p[0], p[1], p[2]])
}

fn frame_of(p: &[f64]) -> Result<Frame, String> {
    if p.len() != 9 {
        return Err("a frame is nine numbers".into());
    }
    Ok(Frame { origin: v3_of(&p[0..3])?, x: v3_of(&p[3..6])?, y: v3_of(&p[6..9])? })
}

fn floats(v: &Value) -> Result<Vec<f64>, String> {
    v.nums().ok_or_else(|| "expected a list of numbers".to_string())
}

/// The alignment as its eleven numbers (see the header).
fn alignment_out(a: Alignment) -> Value {
    let (flag, ax) = match a.axis {
        Some(ax) => (1.0, ax),
        None => (0.0, [0.0; 3]),
    };
    Value::Nums(vec![
        flag, ax[0], ax[1], ax[2], a.deg, a.centre[0], a.centre[1], a.centre[2], a.move_[0], a.move_[1], a.move_[2],
    ])
}

/// The module's operations of this file (see the header).
pub fn call(own: u32, input: Value) -> Result<Value, String> {
    match own {
        3 => {
            // 1303 alignFrames(from frame, to frame)
            let from = frame_of(&floats(input.at(0))?)?;
            let to = frame_of(&floats(input.at(1))?)?;
            Ok(alignment_out(align_frames(&from, &to)?))
        }
        4 => {
            // 1304 faceOnPlane(point and normal, to frame)
            let pn = floats(input.at(0))?;
            if pn.len() != 6 {
                return Err("a point and a normal are six numbers".into());
            }
            let to = frame_of(&floats(input.at(1))?)?;
            Ok(alignment_out(face_on_plane(v3_of(&pn[0..3])?, v3_of(&pn[3..6])?, &to)))
        }
        5 => {
            // 1305 frameOfPoints(three points, nine numbers)
            let p = floats(input.at(0))?;
            if p.len() != 9 {
                return Err("three points are nine numbers".into());
            }
            match frame_of_points(v3_of(&p[0..3])?, v3_of(&p[3..6])?, v3_of(&p[6..9])?) {
                Some(f) => Ok(Value::Nums(vec![f.origin[0], f.origin[1], f.origin[2], f.x[0], f.x[1], f.x[2], f.y[0], f.y[1], f.y[2]])),
                None => Ok(Value::Nums(Vec::new())),
            }
        }
        _ => Err(format!("no operation 13{:02}", own)),
    }
}
