//! hopOver.ts's straightPieces (module 16, op 1601) and hopArc (op 1602), step for step (the same float operations in the same
//! order as the TypeScript bodies, straightPiecesTs and hopArcTs, which still run without stage.wasm). hopPoints and
//! hopRefusal are here too, for ccad_shapes.rs's hopped (module 15). hopVertices and withHop build the shapes (objects) and
//! stay in TypeScript.
//!
//! The vertices cross as three numbers each: x, y, and the kind (0 corner, 1 bezier, 2 arc, 3 through, 4 cubic). A piece
//! answers as five numbers: its index, then the two ends. The arc answers as x, y pairs, steps + 1 of them.

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

/// hopOver.ts's EPS (a tighter one than ccadShapes' 1e-6)
const EPS: f64 = 1e-9;
/// the most steps an arc is given; a larger count is handed to the TypeScript
const MAX_STEPS: f64 = 100_000.0;
const CORNER: u8 = 0;

pub type P = (f64, f64);

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // straightPieces: (the vertices, three numbers each)
        1 => straight_pieces(input),
        // hopArc: (the hop's three points, six numbers; steps)
        2 => arc(input),
        _ => Err(format!("no operation {own} in hop_over")),
    }
}

fn hand(why: &str) -> String {
    to_typescript(why)
}

/// hopOver.ts's hopPoints: the hop's three points over `at` on the piece from `a` to `b`, rising (or left on an upright
/// piece) unless `down`.
pub fn hop_points(a: P, b: P, at: P, radius: f64, down: bool) -> [P; 3] {
    let len = js::hypot2(b.0 - a.0, b.1 - a.1);
    let d = ((b.0 - a.0) / len, (b.1 - a.1) / len);
    let mut n = (-d.1, d.0);
    let up = n.1 > EPS || (n.1.abs() <= EPS && n.0 < 0.0);
    if up == down {
        n = (-n.0, -n.1);
    }
    [
        (at.0 - radius * d.0, at.1 - radius * d.1),
        (at.0 + radius * n.0, at.1 + radius * n.1),
        (at.0 + radius * d.0, at.1 + radius * d.1),
    ]
}

/// hopOver.ts's hopRefusal: true where a hop can't go over `at` (it must keep clear of the piece's ends).
pub fn hop_refusal(a: P, b: P, at: P, radius: f64) -> bool {
    let from_a = js::hypot2(at.0 - a.0, at.1 - a.1);
    let from_b = js::hypot2(at.0 - b.0, at.1 - b.1);
    js::min(from_a, from_b) < radius - EPS
}

fn straight_pieces(input: &Value) -> Result<Value, String> {
    let flat = input.nums().ok_or_else(|| hand("the vertices are numbers"))?;
    if flat.len() % 3 != 0 || flat.iter().any(|x| !x.is_finite()) {
        return Err(hand("vertices of three finite numbers"));
    }
    let mut verts: Vec<(P, u8)> = Vec::with_capacity(flat.len() / 3);
    for c in flat.chunks_exact(3) {
        let kind = c[2];
        if !(kind == 0.0 || kind == 1.0 || kind == 2.0 || kind == 3.0 || kind == 4.0) {
            return Err(hand("a known vertex kind"));
        }
        verts.push(((c[0], c[1]), kind as u8));
    }
    let mut out: Vec<f64> = Vec::new();
    for i in 0..verts.len().saturating_sub(1) {
        let (a, ka) = verts[i];
        let (b, kb) = verts[i + 1];
        if ka == CORNER && kb == CORNER && js::hypot2(b.0 - a.0, b.1 - a.1) > EPS {
            out.extend_from_slice(&[i as f64, a.0, a.1, b.0, b.1]);
        }
    }
    Ok(Value::F64s(out))
}

fn arc(input: &Value) -> Result<Value, String> {
    let hop = input.at(0).nums().ok_or_else(|| hand("the hop is numbers"))?;
    let steps = input.at(1).as_f64().ok_or_else(|| hand("steps is a number"))?;
    if hop.len() != 6 || hop.iter().any(|x| !x.is_finite()) {
        return Err(hand("a hop of three finite points"));
    }
    if !steps.is_finite() || steps < 1.0 || steps.fract() != 0.0 || steps > MAX_STEPS {
        return Err(hand("a whole number of steps from 1 to 100,000"));
    }
    let h0 = (hop[0], hop[1]);
    let h1 = (hop[2], hop[3]);
    let h2 = (hop[4], hop[5]);
    let c = ((h0.0 + h2.0) / 2.0, (h0.1 + h2.1) / 2.0);
    let u = (h0.0 - c.0, h0.1 - c.1);
    let v = (h1.0 - c.0, h1.1 - c.1);
    let n = steps as usize;
    let mut out: Vec<f64> = Vec::with_capacity(2 * (n + 1));
    for k in 0..=n {
        let a = (k as f64 / steps) * std::f64::consts::PI;
        let cos = js::cos(a);
        let sin = js::sin(a);
        out.push(c.0 + u.0 * cos + v.0 * sin);
        out.push(c.1 + u.1 * cos + v.1 * sin);
    }
    Ok(Value::F64s(out))
}
