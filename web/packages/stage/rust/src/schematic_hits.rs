//! stage/src/schematicHits.ts's hit tests, step for step (the same float operations in the same order as the TypeScript
//! bodies, which still run without stage.wasm as deviceHitTs and nearestSocketTs): module 58, ops 5801 and 5802.
//!
//! The devices and sockets are read from the drawing in TypeScript; what crosses is numbers. A socket's side is a code:
//! 0 L, 1 R, 2 T, 3 B (anything else is B, as slotEnd treats it).
//!
//! - deviceHit (5801): the devices in the drawing's order, 7 numbers each (at x, at y, angle, box width, box height, pitch,
//!   socket count), then each device's sockets in order, 2 numbers each (side code, slot), then the point (x, y). Gives
//!   [device index, socket index] for the topmost device under the point (socket index -1 when it is on the device but on
//!   no socket), or [-1, -1].
//! - nearestSocket (5802): the pitch, then the candidates in order, 5 numbers each (the adapter's near point x and y on
//!   that socket's side, the socket's tip x and y, 1 when it may take the adapter). Gives the index of the nearest
//!   candidate within half a pitch (the first when tied), or -1.

use rodeo_format::js;
use rodeo_format::Value;

use crate::held_lists;

/** HEADER_ROWS in ccadShapes.ts */
const HEADER_ROWS: f64 = 1.0;

/** slotEnd: a socket's tip and the way out, in the device's own frame */
fn slot_end(width: f64, height: f64, side: f64, slot: f64, pitch: f64) -> ((f64, f64), (f64, f64)) {
    let y = -(HEADER_ROWS + slot + 0.5) * pitch;
    let x = (slot + 0.5) * pitch;
    if side == 0.0 {
        ((0.0, y), (-1.0, 0.0))
    } else if side == 1.0 {
        ((width, y), (1.0, 0.0))
    } else if side == 2.0 {
        ((x, 0.0), (0.0, 1.0))
    } else {
        ((x, -height), (0.0, -1.0))
    }
}

/** toLocal's turn: p turned by `deg` degrees (turn in toWorld and toLocal) */
fn turn(p: (f64, f64), deg: f64) -> (f64, f64) {
    let t = (deg * std::f64::consts::PI) / 180.0;
    (p.0 * js::cos(t) - p.1 * js::sin(t), p.0 * js::sin(t) + p.1 * js::cos(t))
}

/** socketAt: the socket a point of the device's frame is on, the nearest of those it is on (the first when tied), or none */
fn socket_at(socks: &[f64], width: f64, height: f64, pitch: f64, p: (f64, f64)) -> Option<usize> {
    let mut best: Option<(usize, f64)> = None;
    for k in 0..socks.len() / 2 {
        let (side, slot) = (socks[2 * k], socks[2 * k + 1]);
        let (tip, out) = slot_end(width, height, side, slot, pitch);
        let across = (p.0 - tip.0) * out.0 + (p.1 - tip.1) * out.1;
        let along = ((p.0 - tip.0) * out.1 - (p.1 - tip.1) * out.0).abs();
        if along > pitch / 2.0 || across > pitch || across < -3.0 * pitch {
            continue;
        }
        let d = across.abs() + along;
        if best.map_or(true, |(_, bd)| d < bd) {
            best = Some((k, d));
        }
    }
    best.map(|(k, _)| k)
}

/** deviceHit: the topmost device under the point (the drawing's last one first), and its socket there */
fn device_hit(devices: &[f64], socks: &[f64], p: (f64, f64)) -> (f64, f64) {
    let n = devices.len() / 7;
    let mut starts = Vec::with_capacity(n);
    let mut at = 0usize;
    for d in 0..n {
        starts.push(at);
        at += devices[7 * d + 6] as usize;
    }
    for d in (0..n).rev() {
        let (ax, ay, angle) = (devices[7 * d], devices[7 * d + 1], devices[7 * d + 2]);
        let (width, height, pitch) = (devices[7 * d + 3], devices[7 * d + 4], devices[7 * d + 5]);
        let count = devices[7 * d + 6] as usize;
        let own = &socks[2 * starts[d]..2 * (starts[d] + count)];
        let q = turn((p.0 - ax, p.1 - ay), -angle);
        if let Some(k) = socket_at(own, width, height, pitch, q) {
            return (d as f64, k as f64);
        }
        if q.0 >= 0.0 && q.0 <= width && q.1 <= 0.0 && q.1 >= -height {
            return (d as f64, -1.0);
        }
    }
    (-1.0, -1.0)
}

/** nearestSocket: the nearest candidate within half a pitch of its near point, the first of those tied */
fn nearest_socket(pitch: f64, cands: &[f64]) -> f64 {
    let mut best: Option<(usize, f64)> = None;
    for k in 0..cands.len() / 5 {
        if cands[5 * k + 4] == 0.0 {
            continue;
        }
        let gap = js::hypot(&[cands[5 * k] - cands[5 * k + 2], cands[5 * k + 1] - cands[5 * k + 3]]);
        if gap <= pitch / 2.0 && best.map_or(true, |(_, bg)| gap < bg) {
            best = Some((k, gap));
        }
    }
    best.map_or(-1.0, |(k, _)| k as f64)
}

/** The held devices (fast lane, 2026-12-21, held_lists.rs module 66): the list is [devices, sockets, the devices (7 each),
 * the sockets (2 each)], kept under its key. 5803 deviceHitHeld: [key, x, y]; answers [device index + 1, socket index + 1]
 * (0 for none, so -1 is left for a key the module does not hold), as deviceHit's 5801 answers them. */
pub fn fast(own: u32, input: &[f64], out: &mut Vec<f64>) -> bool {
    match own {
        // nearestSocket (5802): the pitch, then 5 numbers a candidate; the index, as the general call gives it
        2 if !input.is_empty() && (input.len() - 1) % 5 == 0 => {
            out.push(nearest_socket(input[0], &input[1..]));
            true
        }
        3 if input.len() == 3 => {
            let got = held_lists::with(input[0], |list| {
                let (n, m) = (list[0] as usize, list[1] as usize);
                let devices = &list[2..2 + 7 * n];
                let socks = &list[2 + 7 * n..2 + 7 * n + 2 * m];
                let (d, k) = device_hit(devices, socks, (input[1], input[2]));
                (d + 1.0, k + 1.0)
            });
            let (d, k) = got.unwrap_or((held_lists::NOT_HELD, held_lists::NOT_HELD));
            out.push(d);
            out.push(k);
            true
        }
        _ => false,
    }
}

/** The module's operations for schematicHits.ts (module 58). */
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    let nums = |i: usize, what: &str| input.at(i).nums().ok_or_else(|| format!("the {what} are numbers"));
    match own {
        1 => {
            let devices = nums(0, "devices")?;
            let socks = nums(1, "sockets")?;
            let p = nums(2, "point")?;
            let (d, k) = device_hit(&devices, &socks, (p[0], p[1]));
            Ok(Value::F64s(vec![d, k]))
        }
        2 => {
            let pitch = nums(0, "pitch")?.first().copied().unwrap_or(f64::NAN);
            let cands = nums(1, "candidates")?;
            Ok(Value::Num(nearest_socket(pitch, &cands)))
        }
        _ => Err(format!("no operation {own} in schematicHits")),
    }
}
