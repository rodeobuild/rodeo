//! The picture view's grid lines (src/view.ts's linesIn, editor features/agents/picture/view.ts), step for step: the grid
//! lines across canvas px x0..x1, y0..y1 every `step` px, at whole multiples of it, the x lines first (each one's position
//! built by adding `step` to the last, as the TypeScript does). Operation 1 here (551 in the module's list).
//!
//! Input: [x0, y0, x1, y1, step]. Output: a flat list of pairs [axis, at], axis 0 for an x line and 1 for a y line.
//! A step that does not advance (zero, negative, NaN), or a bound that is not finite, gives no lines: the TypeScript
//! returns none too, so no input can hang either body.

use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;

/// The grid lines of the view, as flat pairs [axis, at] (0 for x, 1 for y).
pub fn lines_in(x0: f64, y0: f64, x1: f64, y1: f64, step: f64) -> Vec<f64> {
    let mut out = Vec::new();
    lines_into(&mut out, x0, y0, x1, y1, step);
    out
}

/// As lines_in, the pairs appended to `out` (the fast lane writes its answer straight there).
pub fn lines_into(out: &mut Vec<f64>, x0: f64, y0: f64, x1: f64, y1: f64, step: f64) {
    if ![x0, y0, x1, y1].iter().all(|v| v.is_finite()) || !(step > 0.0) {
        return;
    }
    let mut v = ((x0 + 1.0) / step).ceil() * step;
    while v < x1 {
        out.push(0.0);
        out.push(v);
        let next = v + step;
        if next == v {
            break;
        }
        v = next;
    }
    let mut v = ((y0 + 1.0) / step).ceil() * step;
    while v < y1 {
        out.push(1.0);
        out.push(v);
        let next = v + step;
        if next == v {
            break;
        }
        v = next;
    }
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => {
            let num = |i: usize| input.at(i).as_f64().ok_or_else(|| to_typescript("the grid needs five numbers"));
            let (x0, y0, x1, y1, step) = (num(0)?, num(1)?, num(2)?, num(3)?, num(4)?);
            Ok(Value::F64s(lines_in(x0, y0, x1, y1, step)))
        }
        _ => Err(format!("no operation {}", own + 550)),
    }
}

/// The fast lane (lib.rs fast, op 551): the five numbers in, the pairs out, as `call` gives them.
pub fn fast_lines(input: &[f64], out: &mut Vec<f64>) -> bool {
    if input.len() != 5 {
        return false;
    }
    lines_into(out, input[0], input[1], input[2], input[3], input[4]);
    true
}
