//! ConnectCAD's circuit ends and fingerprint (../../src/circuitJoins.ts), step for step: module 15, ops 1514 to 1516
//! (dispatched from ccad_shapes.rs). socketEnd is slotEnd in the device's frame, turned by the device's angle and moved
//! to its place, with the same operations in the same order as the TypeScript (the turn uses js::cos and js::sin, as
//! circuit_redraw.rs does). endText joins a name and an adapter's host socket with dashes, the empty names left out.
//! circuitDrawnFingerprint builds the list the editor always hashed, the JSON of it (json.rs, as JavaScript writes it),
//! and FNV-1a over its UTF-16 units, as building's fingerprint.
//! A text that is not a string, a number that is not a number, or a value of another kind is handed to the TypeScript.
//!
//! Inputs (Obj): socketEnd {w, h, side ("L", "R", "T" or else B), slot, pitch, at [x, y], angle}; endText {device,
//! socket, hostSocket (text or null)}; circuitDrawnFingerprint {source, destination (null or {tip [x,y], out [x,y], tag,
//! name, socketName, socketTag, host (null or {tag, name, socketName, socketTag})}), corners, points, nodes (flat
//! numbers), hops ([{id, radius, down (boolean), run (flat)}]), pitch, texts (five strings)}.
//! Outputs: socketEnd flat [tip x, tip y, out x, out y]; endText and the fingerprint text.

use crate::ccad_shapes::slot_end;
use rodeo_format::js;
use rodeo_format::json::{self, J};
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

type P = (f64, f64);

fn hand(why: &str) -> String {
    to_typescript(why)
}

/// ccadShapes.ts's turn as circuitRedraw.ts has it: the angle in radians from degrees, then js::cos and js::sin.
fn turn(p: P, deg: f64) -> P {
    let t = (deg * std::f64::consts::PI) / 180.0;
    (p.0 * js::cos(t) - p.1 * js::sin(t), p.0 * js::sin(t) + p.1 * js::cos(t))
}

fn num(v: &Value, why: &str) -> Result<f64, String> {
    v.as_f64().ok_or_else(|| hand(why))
}

fn text_units(v: &Value, why: &str) -> Result<Vec<u16>, String> {
    match v {
        Value::Str(s) => Ok(s.encode_utf16().collect()),
        Value::Str16(u) => Ok(u.clone()),
        _ => Err(hand(why)),
    }
}

fn pair(v: &Value, why: &str) -> Result<P, String> {
    let n = v.nums().ok_or_else(|| hand(why))?;
    if n.len() != 2 {
        return Err(hand(why));
    }
    Ok((n[0], n[1]))
}

/// The pairs of a flat list of numbers, as a count-free list of points.
fn points(v: &Value, why: &str) -> Result<Vec<P>, String> {
    let n = v.nums().ok_or_else(|| hand(why))?;
    if n.len() % 2 != 0 {
        return Err(hand(why));
    }
    Ok(n.chunks_exact(2).map(|c| (c[0], c[1])).collect())
}

fn socket_end_op(input: &Value) -> Result<Value, String> {
    let w = num(input.get("w"), "the box width is a number")?;
    let h = num(input.get("h"), "the box height is a number")?;
    let slot = num(input.get("slot"), "the slot is a number")?;
    let pitch = num(input.get("pitch"), "the pitch is a number")?;
    let angle = num(input.get("angle"), "the angle is a number")?;
    let at = pair(input.get("at"), "the place is two numbers")?;
    let side = match input.get("side").as_str() {
        Some("L") => 0,
        Some("R") => 1,
        Some("T") => 2,
        Some(_) => 3,
        None => return Err(hand("the side is text")),
    };
    let e = slot_end(w, h, side, slot, pitch);
    let q = turn(e.tip, angle);
    let out = turn(e.out, angle);
    Ok(Value::Nums(vec![at.0 + q.0, at.1 + q.1, out.0, out.1]))
}

/// endText's join: the device, " : ", then the socket, or the host socket and the socket joined by "-" with the empty ones left out.
fn end_text_op(input: &Value) -> Result<Value, String> {
    let device = text_units(input.get("device"), "the device's name is text")?;
    let socket = text_units(input.get("socket"), "the socket's name is text")?;
    let host = match input.get("hostSocket") {
        Value::Null => None,
        v => Some(text_units(v, "the host socket's name is text")?),
    };
    let mut out: Vec<u16> = device;
    out.extend(" : ".encode_utf16());
    match host {
        None => out.extend(socket),
        Some(h) => {
            let parts: Vec<Vec<u16>> = [h, socket].into_iter().filter(|p| !p.is_empty()).collect();
            for (i, p) in parts.into_iter().enumerate() {
                if i > 0 {
                    out.push(b'-' as u16);
                }
                out.extend(p);
            }
        }
    }
    Ok(js::string_from_utf16(&out))
}

/// One end: its tip and way out, the device's tag and name, the socket's name and tag, and the host (its tag, name,
/// socket name and socket tag) when it is an adapter's.
struct EndIn {
    tip: P,
    out: P,
    tag: Vec<u16>,
    name: Vec<u16>,
    socket_name: Vec<u16>,
    socket_tag: Vec<u16>,
    host: Option<[Vec<u16>; 4]>,
}

fn end_in(v: &Value) -> Result<Option<EndIn>, String> {
    if matches!(v, Value::Null) {
        return Ok(None);
    }
    let host = match v.get("host") {
        Value::Null => None,
        h => Some([
            text_units(h.get("tag"), "a host's tag is text")?,
            text_units(h.get("name"), "a host's name is text")?,
            text_units(h.get("socketName"), "a host socket's name is text")?,
            text_units(h.get("socketTag"), "a host socket's tag is text")?,
        ]),
    };
    Ok(Some(EndIn {
        tip: pair(v.get("tip"), "a tip is two numbers")?,
        out: pair(v.get("out"), "a way out is two numbers")?,
        tag: text_units(v.get("tag"), "a tag is text")?,
        name: text_units(v.get("name"), "a name is text")?,
        socket_name: text_units(v.get("socketName"), "a socket's name is text")?,
        socket_tag: text_units(v.get("socketTag"), "a socket's tag is text")?,
        host,
    }))
}

/// ccadShapes-free rounding of the fingerprint: Math.round(v * 1000) / 1000.
fn r3(x: f64) -> f64 {
    js::round(x * 1000.0) / 1000.0
}

/// The points flat and rounded, as the fingerprint's pts writes them.
fn flat_j(ps: &[P]) -> J {
    J::Arr(ps.iter().flat_map(|p| [J::Num(r3(p.0)), J::Num(r3(p.1))]).collect())
}

fn end_j(e: &Option<EndIn>) -> J {
    match e {
        None => J::Null,
        Some(e) => {
            let host = match &e.host {
                None => J::Null,
                Some(h) => J::Arr(h.iter().map(|u| J::Str(u.clone())).collect()),
            };
            J::Arr(vec![flat_j(&[e.tip, e.out]), J::Str(e.tag.clone()), J::Str(e.name.clone()), J::Str(e.socket_name.clone()), J::Str(e.socket_tag.clone()), host])
        }
    }
}

fn fingerprint_op(input: &Value) -> Result<Value, String> {
    let source = end_in(input.get("source"))?;
    let destination = end_in(input.get("destination"))?;
    let corners = points(input.get("corners"), "the corners are pairs of numbers")?;
    let pts = points(input.get("points"), "the points are pairs of numbers")?;
    let nodes = points(input.get("nodes"), "the nodes are pairs of numbers")?;
    let pitch = num(input.get("pitch"), "the pitch is a number")?;
    let mut hop_js = Vec::new();
    for h in input.get("hops").as_arr().unwrap_or(&[]) {
        let id = text_units(h.get("id"), "a hop's id is text")?;
        let radius = num(h.get("radius"), "a hop's radius is a number")?;
        let down = h.get("down").as_bool().ok_or_else(|| hand("a hop's down is a boolean"))?;
        let run = points(h.get("run"), "a hop's run is pairs of numbers")?;
        hop_js.push(J::Arr(vec![J::Str(id), J::Num(radius), J::Bool(down), flat_j(&run)]));
    }
    let texts = input.get("texts").as_arr().ok_or_else(|| hand("the writings are text"))?;
    let mut text_js = Vec::with_capacity(texts.len());
    for t in texts {
        text_js.push(J::Str(text_units(t, "a writing is text")?));
    }
    let mut items = vec![end_j(&source), end_j(&destination), flat_j(&corners), flat_j(&pts)];
    if !nodes.is_empty() {
        items.push(flat_j(&nodes));
    }
    if !hop_js.is_empty() {
        items.push(J::Arr(hop_js));
    }
    items.push(J::Num(pitch));
    items.push(J::Arr(text_js));
    let mut text: Vec<u16> = Vec::new();
    json::stringify(&J::Arr(items), &mut text);
    // building's fingerprint: FNV-1a over the UTF-16 units, as unsigned hex
    let mut hash: u32 = 0x811c_9dc5;
    for u in text {
        hash ^= u as u32;
        hash = hash.wrapping_mul(0x0100_0193);
    }
    Ok(Value::Str(format!("{:x}", hash)))
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // socketEnd: (box, side, slot, pitch, place, angle)
        14 => socket_end_op(input),
        // endText: (device, socket, host socket or null)
        15 => end_text_op(input),
        // circuitDrawnFingerprint: (the drawn facts, see the head of this file)
        16 => fingerprint_op(input),
        _ => Err(format!("no operation {own} in circuit_joins")),
    }
}
