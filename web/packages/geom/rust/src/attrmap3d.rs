//! The Attribute Mapping tool's 3D arithmetic (src/attrmapCalc.ts's routed calls, attrmap3dMath.ts), as geom module 41:
//! op 4101 frameOf, 4102 coords, 4103 uvOf, 4104 dragChange (the commit of a move, scale or turn drag), 4105 tileFromHit
//! (the picked tile: frame, uvs of the point and its tile index). The same float operations in the same order as the
//! TypeScript's `*Ts` bodies, with js:: for Math functions.

use rodeo_format::js;
use rodeo_format::Value;

type V3 = [f64; 3];
type V2 = [f64; 2];

/// MIN_FACTOR and MAX_FACTOR: the scale drag's factor is kept within these
const MIN_FACTOR: f64 = 0.01;
const MAX_FACTOR: f64 = 100.0;
/// STEP: the turn drag under Shift snaps to this many radians (PI / 12)
const STEP: f64 = std::f64::consts::PI / 12.0;

#[derive(Clone, Copy)]
struct Frame {
    p0: V3,
    u0: f64,
    v0: f64,
    a: V3,
    b: V3,
}

/// The placement as the part stores it: offsets in mm, scale, rotation in degrees, and the flip flag (1 or 0).
#[derive(Clone, Copy)]
struct Placement {
    offset_u: f64,
    offset_v: f64,
    scale: f64,
    rotation: f64,
    flip: bool,
}

fn dot(a: &V3, b: &V3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

fn sub(a: &V3, b: &V3) -> V3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

fn times(a: &V3, k: f64) -> V3 {
    [a[0] * k, a[1] * k, a[2] * k]
}

fn length(a: &V3) -> f64 {
    js::hypot3(a[0], a[1], a[2])
}

fn rad(d: f64) -> f64 {
    (d * std::f64::consts::PI) / 180.0
}

fn deg(r: f64) -> f64 {
    let d = (r * 180.0) / std::f64::consts::PI;
    ((d % 360.0) + 360.0) % 360.0
}

/// frameOf(P, UV): None where the uvs don't give a plane.
fn frame_of(p: &[V3; 3], uv: &[V2; 3]) -> Option<Frame> {
    let e1 = sub(&p[1], &p[0]);
    let e2 = sub(&p[2], &p[0]);
    let du1 = uv[1][0] - uv[0][0];
    let dv1 = uv[1][1] - uv[0][1];
    let du2 = uv[2][0] - uv[0][0];
    let dv2 = uv[2][1] - uv[0][1];
    let det = du1 * dv2 - dv1 * du2;
    if !(det.abs() > 1e-9) {
        return None;
    }
    let inv = 1.0 / det;
    let a = times(&sub(&times(&e1, dv2), &times(&e2, dv1)), inv);
    let b = times(&sub(&times(&e2, du1), &times(&e1, du2)), inv);
    Some(Frame { p0: p[0], u0: uv[0][0], v0: uv[0][1], a, b })
}

/// coords(w, A, B): the (s, t) with w = s·A + t·B, None when A and B are parallel.
fn coords(w: &V3, a: &V3, b: &V3) -> Option<V2> {
    let aa = dot(a, a);
    let ab = dot(a, b);
    let bb = dot(b, b);
    let det = aa * bb - ab * ab;
    if !(det.abs() > 1e-12 * aa * bb) {
        return None;
    }
    let wa = dot(w, a);
    let wb = dot(w, b);
    Some([(bb * wa - ab * wb) / det, (aa * wb - ab * wa) / det])
}

/// cornerAt(f, a, b): P0 + (a − u0)·A + (b − v0)·B
fn corner_at(f: &Frame, a: f64, b: f64) -> V3 {
    let da = a - f.u0;
    let db = b - f.v0;
    [
        f.p0[0] + (f.a[0] * da + f.b[0] * db),
        f.p0[1] + (f.a[1] * da + f.b[1] * db),
        f.p0[2] + (f.a[2] * da + f.b[2] * db),
    ]
}

/// uvOf(f, Q)
fn uv_of(f: &Frame, q: &V3) -> Option<V2> {
    let c = coords(&sub(q, &f.p0), &f.a, &f.b)?;
    Some([f.u0 + c[0], f.v0 + c[1]])
}

/// tileSize(p, s): W across and Hh up, in surface mm
fn tile_size(p: &Placement, image_size: f64, aspect: f64) -> (f64, f64) {
    let w = image_size * p.scale;
    (w, w * aspect)
}

fn flip_sign(p: &Placement) -> f64 {
    if p.flip {
        -1.0
    } else {
        1.0
    }
}

/// cornerOffset(p, s, k, l): the surface offset of tile corner (k, l) under the placement
fn corner_offset(p: &Placement, image_size: f64, aspect: f64, k: f64, l: f64) -> (f64, f64) {
    let (w, hh) = tile_size(p, image_size, aspect);
    let f = flip_sign(p);
    let r = rad(p.rotation);
    let c = js::cos(r);
    let sn = js::sin(r);
    (f * w * k * c - hh * l * sn, f * w * k * sn + hh * l * c)
}

/// turnAngle(p, s, alpha, beta)
fn turn_angle(p: &Placement, image_size: f64, aspect: f64, alpha: f64, beta: f64) -> f64 {
    let (w, hh) = tile_size(p, image_size, aspect);
    let f = flip_sign(p);
    f * js::atan2(beta * hh, alpha * w)
}

/// moveOffsets(p, s, du, dv)
fn move_offsets(p: &Placement, image_size: f64, aspect: f64, du: f64, dv: f64) -> (f64, f64) {
    let (w, hh) = tile_size(p, image_size, aspect);
    let f = flip_sign(p);
    let r = rad(p.rotation);
    let c = js::cos(r);
    let sn = js::sin(r);
    (p.offset_u + f * w * du * c - hh * dv * sn, p.offset_v + f * w * du * sn + hh * dv * c)
}

/// scaleAbout(p, s, k, l, f): (scale, offsetU, offsetV)
fn scale_about(p: &Placement, image_size: f64, aspect: f64, k: f64, l: f64, f: f64) -> (f64, f64, f64) {
    let (a, b) = corner_offset(p, image_size, aspect, k, l);
    (p.scale * f, p.offset_u + a * (1.0 - f), p.offset_v + b * (1.0 - f))
}

/// turnAbout(p, s, k, l, delta): (rotation, offsetU, offsetV)
fn turn_about(p: &Placement, image_size: f64, aspect: f64, k: f64, l: f64, delta: f64) -> (f64, f64, f64) {
    let (before_a, before_b) = corner_offset(p, image_size, aspect, k, l);
    let turned = Placement { rotation: p.rotation + (delta * 180.0) / std::f64::consts::PI, ..*p };
    let (turned_a, turned_b) = corner_offset(&turned, image_size, aspect, k, l);
    (deg(rad(p.rotation) + delta), p.offset_u + before_a - turned_a, p.offset_v + before_b - turned_b)
}

/// snapDirection(alpha, beta, step)
fn snap_direction(alpha: f64, beta: f64, step: f64) -> V2 {
    let r = js::hypot2(alpha, beta);
    let t = js::round(js::atan2(beta, alpha) / step) * step;
    [r * js::cos(t), r * js::sin(t)]
}

fn read_v3(v: &Value) -> Option<V3> {
    let n = v.nums()?;
    if n.len() < 3 {
        return None;
    }
    Some([n[0], n[1], n[2]])
}

fn read_frame(v: &Value) -> Option<Frame> {
    let n = v.nums()?;
    if n.len() < 11 {
        return None;
    }
    Some(Frame { p0: [n[0], n[1], n[2]], u0: n[3], v0: n[4], a: [n[5], n[6], n[7]], b: [n[8], n[9], n[10]] })
}

/// dragChange(kind, frame, k, l, placement, size, at, grab, shift): the offsets and the scale or rotation a drag commits,
/// as [offsetU, offsetV, value] (value is the scale for a scale drag, the rotation for a turn, 0 for a move), or None when
/// the drag commits nothing.
fn drag_change(
    kind: u32,
    frame: &Frame,
    k: f64,
    l: f64,
    p: &Placement,
    image_size: f64,
    aspect: f64,
    at: &V3,
    grab: &V3,
    shift: bool,
) -> Option<[f64; 3]> {
    if kind == 0 {
        let c = coords(&sub(at, grab), &frame.a, &frame.b)?;
        if c[0].abs() < 1e-9 && c[1].abs() < 1e-9 {
            return None;
        }
        let (ou, ov) = move_offsets(p, image_size, aspect, c[0], c[1]);
        return Some([ou, ov, 0.0]);
    }
    if kind == 1 {
        let c0 = corner_at(frame, k, l);
        let c2 = corner_at(frame, k + 1.0, l + 1.0);
        let span = length(&sub(&c2, &c0));
        let raw = if span > 0.0 { length(&sub(at, &c0)) / span } else { 1.0 };
        let f = js::min(MAX_FACTOR, js::max(MIN_FACTOR, raw));
        if (f - 1.0).abs() < 1e-9 {
            return None;
        }
        let (s, ou, ov) = scale_about(p, image_size, aspect, k, l, f);
        return Some([ou, ov, s]);
    }
    // turn: the pointer's direction in the tile's (u, v) basis, snapped under Shift
    let c = coords(&sub(at, &corner_at(frame, k, l)), &frame.a, &frame.b)?;
    let target = if shift { snap_direction(c[0], c[1], STEP) } else { c };
    let delta = turn_angle(p, image_size, aspect, target[0], target[1]);
    if delta.abs() < 1e-12 {
        return None;
    }
    let (rot, ou, ov) = turn_about(p, image_size, aspect, k, l, delta);
    Some([ou, ov, rot])
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // frameOf(P, UV): the frame as [P0 x y z, u0, v0, A x y z, B x y z], or null
        1 => {
            let p = input.at(0).nums().unwrap_or_default();
            let uv = input.at(1).nums().unwrap_or_default();
            if p.len() < 9 || uv.len() < 6 {
                return Ok(Value::Null);
            }
            let pts = [[p[0], p[1], p[2]], [p[3], p[4], p[5]], [p[6], p[7], p[8]]];
            let uvs = [[uv[0], uv[1]], [uv[2], uv[3]], [uv[4], uv[5]]];
            Ok(match frame_of(&pts, &uvs) {
                Some(f) => Value::Nums(vec![
                    f.p0[0], f.p0[1], f.p0[2], f.u0, f.v0, f.a[0], f.a[1], f.a[2], f.b[0], f.b[1], f.b[2],
                ]),
                None => Value::Null,
            })
        }
        // coords(w, A, B): [s, t] or null
        2 => {
            let (Some(w), Some(a), Some(b)) = (read_v3(input.at(0)), read_v3(input.at(1)), read_v3(input.at(2))) else {
                return Ok(Value::Null);
            };
            Ok(match coords(&w, &a, &b) {
                Some(c) => Value::Nums(vec![c[0], c[1]]),
                None => Value::Null,
            })
        }
        // uvOf(frame, Q): [u, v] or null
        3 => {
            let (Some(f), Some(q)) = (read_frame(input.at(0)), read_v3(input.at(1))) else {
                return Ok(Value::Null);
            };
            Ok(match uv_of(&f, &q) {
                Some(c) => Value::Nums(vec![c[0], c[1]]),
                None => Value::Null,
            })
        }
        // dragChange(kind 0 move / 1 scale / 2 turn, frame, [k, l], [offsetU, offsetV, scale, rotation, flip 1|0],
        //            [imageSize, aspect], at, grab, shift 1|0): [offsetU, offsetV, value] or null
        4 => {
            let kind = input.at(0).as_f64().unwrap_or(f64::NAN);
            let Some(frame) = read_frame(input.at(1)) else {
                return Ok(Value::Null);
            };
            let kl = input.at(2).nums().unwrap_or_default();
            let pl = input.at(3).nums().unwrap_or_default();
            let sz = input.at(4).nums().unwrap_or_default();
            let (Some(at), Some(grab)) = (read_v3(input.at(5)), read_v3(input.at(6))) else {
                return Ok(Value::Null);
            };
            let shift = input.at(7).as_f64().unwrap_or(0.0) != 0.0;
            if kl.len() < 2 || pl.len() < 5 || sz.len() < 2 {
                return Ok(Value::Null);
            }
            let p = Placement {
                offset_u: pl[0],
                offset_v: pl[1],
                scale: pl[2],
                rotation: pl[3],
                flip: pl[4] != 0.0,
            };
            let code = if kind == 0.0 {
                0
            } else if kind == 1.0 {
                1
            } else if kind == 2.0 {
                2
            } else {
                return Err(format!("no drag kind {kind}"));
            };
            Ok(match drag_change(code, &frame, kl[0], kl[1], &p, sz[0], sz[1], &at, &grab, shift) {
                Some(c) => Value::Nums(c.to_vec()),
                None => Value::Null,
            })
        }
        // tileFromHit(corners 9, uvs 6, point 3): [P0 x y z, u0, v0, A x y z, B x y z, k, l] or null
        5 => {
            let c = input.at(0).nums().unwrap_or_default();
            let uv = input.at(1).nums().unwrap_or_default();
            let Some(point) = read_v3(input.at(2)) else {
                return Ok(Value::Null);
            };
            if c.len() < 9 || uv.len() < 6 {
                return Ok(Value::Null);
            }
            let pts = [[c[0], c[1], c[2]], [c[3], c[4], c[5]], [c[6], c[7], c[8]]];
            let uvs = [[uv[0], uv[1]], [uv[2], uv[3]], [uv[4], uv[5]]];
            let Some(frame) = frame_of(&pts, &uvs) else {
                return Ok(Value::Null);
            };
            let Some(at) = uv_of(&frame, &point) else {
                return Ok(Value::Null);
            };
            let k = at[0].floor();
            let l = at[1].floor();
            Ok(Value::Nums(vec![
                frame.p0[0], frame.p0[1], frame.p0[2], frame.u0, frame.v0, frame.a[0], frame.a[1], frame.a[2],
                frame.b[0], frame.b[1], frame.b[2], k, l,
            ]))
        }
        _ => Err(format!("no operation {own} in the attribute mapping maths")),
    }
}

/// The fast lane's form of op 4104 dragChange (lib.rs `fast`): the drag kind, the frame (its origin, u, v, A and B: eleven
/// numbers), k, l, the placement's five numbers, the image size and aspect, `at`, `grab` and the shift flag: twenty-eight
/// numbers in; the commit's offsetU, offsetV and value out, none for null.
pub fn fast(own: u32, input: &[f64], out: &mut Vec<f64>) -> bool {
    match own {
        4 if input.len() == 28 => {
            let code = match input[0] {
                k if k == 0.0 => 0,
                k if k == 1.0 => 1,
                k if k == 2.0 => 2,
                _ => return false,
            };
            let frame = Frame {
                p0: [input[1], input[2], input[3]],
                u0: input[4],
                v0: input[5],
                a: [input[6], input[7], input[8]],
                b: [input[9], input[10], input[11]],
            };
            let p = Placement { offset_u: input[14], offset_v: input[15], scale: input[16], rotation: input[17], flip: input[18] != 0.0 };
            let at: V3 = [input[21], input[22], input[23]];
            let grab: V3 = [input[24], input[25], input[26]];
            let shift = input[27] != 0.0;
            if let Some(c) = drag_change(code, &frame, input[12], input[13], &p, input[19], input[20], &at, &grab, shift) {
                out.extend_from_slice(&c);
            }
            true
        }
        _ => false,
    }
}
