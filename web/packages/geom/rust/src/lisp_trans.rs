//! The CAD plug-in LISP point input's coordinate change (src/lispInput.ts, TRANS in features/cadplugins/lisp/builtins/input.ts),
//! as geom module 62: op 6201 transPoint. Input: one Float64Array of the point, from and to (3 numbers each, unused slots
//! 0), and a Float64Array of two flags (1 when the system is given, 0 when it is the world). The object coordinate system of
//! a normal is ocsAxes (Math.hypot as js::hypot3, the same operations in the same order as the TypeScript's `*Ts` bodies).
//! Output: the point as a Float64Array of three. A non-finite number is handed to the TypeScript.

use rodeo_format::{js, wasm, Value};

type V3 = [f64; 3];

fn cross(a: V3, b: V3) -> V3 {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

/// ocsAxes(n): the x and y axes of the object coordinate system of normal n, and its normal (unit length).
fn ocs_axes(n: V3) -> (V3, V3, V3) {
    let len = js::hypot3(n[0], n[1], n[2]);
    let nn: V3 = [n[0] / len, n[1] / len, n[2] / len];
    let small = nn[0].abs() < 1.0 / 64.0 && nn[1].abs() < 1.0 / 64.0;
    let ax0 = cross(if small { [0.0, 1.0, 0.0] } else { [0.0, 0.0, 1.0] }, nn);
    let al = js::hypot3(ax0[0], ax0[1], ax0[2]);
    let ax: V3 = [ax0[0] / al, ax0[1] / al, ax0[2] / al];
    (ax, cross(nn, ax), nn)
}

/// ocsToWorld(p, n)
fn ocs_to_world(p: V3, n: V3) -> V3 {
    let (ax, ay, nn) = ocs_axes(n);
    let at = |i: usize| ax[i] * p[0] + ay[i] * p[1] + nn[i] * p[2];
    [at(0), at(1), at(2)]
}

/// worldToOcs(p, n)
fn world_to_ocs(p: V3, n: V3) -> V3 {
    let (ax, ay, nn) = ocs_axes(n);
    [
        p[0] * ax[0] + p[1] * ax[1] + p[2] * ax[2],
        p[0] * ay[0] + p[1] * ay[1] + p[2] * ay[2],
        p[0] * nn[0] + p[1] * nn[1] + p[2] * nn[2],
    ]
}

fn v3(f: &[f64], at: usize) -> V3 {
    [f[at], f[at + 1], f[at + 2]]
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => {
            // transPoint(p, from, to): the point in the world, then into `to` (the world when a flag is 0)
            let f = match input.at(0) {
                Value::F64s(f) if f.len() == 9 => f,
                _ => return Err(wasm::to_typescript("a point and two systems as 9 numbers")),
            };
            let flags = match input.at(1) {
                Value::F64s(f) if f.len() == 2 => f,
                _ => return Err(wasm::to_typescript("two flags")),
            };
            if !f.iter().all(|x| x.is_finite()) {
                return Err(wasm::to_typescript("a number that is not finite"));
            }
            let p = v3(f, 0);
            let world = if flags[0] != 0.0 { ocs_to_world(p, v3(f, 3)) } else { p };
            let out = if flags[1] != 0.0 { world_to_ocs(world, v3(f, 6)) } else { world };
            Ok(Value::F64s(out.to_vec()))
        }
        _ => Err(format!("no operation {}", 6200 + own)),
    }
}

/// The fast lane's form of this module's number-only operations (lib.rs `fast`): op 1 transPoint, the point, the two systems
/// and the two flags as eleven numbers in, the three numbers out. Not finite gives false, so the TypeScript body answers.
pub fn fast(own: u32, input: &[f64], out: &mut Vec<f64>) -> bool {
    match own {
        1 if input.len() == 11 && input[..9].iter().all(|x| x.is_finite()) => {
            let p = v3(input, 0);
            let world = if input[9] != 0.0 { ocs_to_world(p, v3(input, 3)) } else { p };
            let res = if input[10] != 0.0 { world_to_ocs(world, v3(input, 6)) } else { world };
            out.extend_from_slice(&res);
            true
        }
        _ => false,
    }
}
