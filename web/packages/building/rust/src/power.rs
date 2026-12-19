//! powerShapes.ts's distributor and componentGlyph, step for step (the same float operations in the same order as the
//! TypeScript), module 19. distributor (op 1901) is a distributor's drawing as one call: the rectangle, its numbered outputs
//! and their texts, the ID and name over it, and the output-length circle; flat lists, with the texts' strings in a list.
//! componentGlyph (op 1902) is a component's base and top as one call (a protector's box, or the drum of 48 points). The TS
//! turner is computed once, as the TypeScript does. Math.min and Math.max are js::min_of and js::max_of; String(n) is
//! js::num_to_string. A field that is not a number (or a string) is handed to the TypeScript.

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};
use std::f64::consts::PI;

/** MAX_OUTPUTS: most output sockets a distributor draws */
const MAX_OUTPUTS: f64 = 48.0;
/** COMPONENT_MM / 2 */
const HALF: f64 = 50.0;
/** DRUM_STEPS: points round a drum */
const DRUM_STEPS: usize = 48;

#[derive(Clone, Copy, Debug)]
struct P {
    x: f64,
    y: f64,
}

fn at(x: f64, y: f64) -> P {
    P { x, y }
}

/** turner(angle): a turn of `angle` radians about the origin, its sine and cosine taken once. */
struct Turner {
    c: f64,
    s: f64,
}

impl Turner {
    fn new(angle: f64) -> Turner {
        Turner { c: js::cos(angle), s: js::sin(angle) }
    }
    fn turn(&self, x: f64, y: f64) -> P {
        at(x * self.c - y * self.s, x * self.s + y * self.c)
    }
}

/** distributor(d, textSize, angle) in the TypeScript: the drawing, or the message the TypeScript gives. */
fn distributor(width: f64, depth: f64, outputs: f64, id: &str, name: &str, output_length: Option<f64>, text_size: f64, angle: f64) -> Value {
    if !(width > 0.0 && depth > 0.0) {
        return Value::from("Set the distributor's Width and Depth over 0.");
    }
    if !(outputs >= 0.0 && outputs <= MAX_OUTPUTS) {
        return Value::from(format!("Give it from 0 to {} outputs.", js::num_to_string(MAX_OUTPUTS)));
    }
    if let Some(l) = output_length {
        if !(l > 0.0) {
            return Value::from("Set the Output Length over 0, or turn Draw Output Lengths off.");
        }
    }
    let turn = Turner::new(angle);
    let w = width / 2.0;
    let h = depth / 2.0;
    let outline = [turn.turn(-w, -h), turn.turn(w, -h), turn.turn(w, h), turn.turn(-w, h)];
    // the circles: each output's, then the output length's round the middle
    let mut circles: Vec<f64> = Vec::new();
    let mut texts: Vec<f64> = Vec::new();
    let mut labels: Vec<String> = Vec::new();
    // the sockets in a row along it, each numbered
    let pitch = width / js::max_of(&[1.0, outputs]);
    let r = js::min_of(&[pitch, depth]) * 0.35;
    let mut i = 0.0;
    while i < outputs {
        let centre = turn.turn(-w + pitch * (i + 0.5), 0.0);
        circles.extend([centre.x, centre.y, r]);
        texts.extend([centre.x, centre.y, r]);
        labels.push(js::num_to_string(i + 1.0));
        i += 1.0;
    }
    // the ID and name stacked over it, level on the page, clear of it whichever way it's turned
    let reach = (w * js::sin(angle)).abs() + (h * js::cos(angle)).abs();
    // the name and the ID, each trimmed as JavaScript trims, the blanks left out
    let lines: Vec<&str> = [js::trim(name), js::trim(id)].into_iter().filter(|s| !s.is_empty()).collect();
    for (k, text) in lines.iter().enumerate() {
        texts.extend([0.0, reach + text_size * (0.9 + 1.3 * k as f64), text_size]);
        labels.push(text.to_string());
    }
    if let Some(l) = output_length {
        circles.extend([0.0, 0.0, l]);
    }
    Value::from(
        Obj::new()
            .set("outline", Value::Nums(outline.iter().flat_map(|q| [q.x, q.y]).collect()))
            .set("circles", Value::Nums(circles))
            .set("texts", Value::Nums(texts))
            .set("labels", Value::Arr(labels.into_iter().map(Value::from).collect())),
    )
}

/** componentGlyph(kind, sx, sy, angle) in the TypeScript: the base and the top, flat. */
fn component_glyph(protector: bool, sx: f64, sy: f64, angle: f64) -> Value {
    let turn = Turner::new(angle);
    let box4 = |x0: f64, y0: f64, x1: f64, y1: f64| -> Vec<f64> {
        [turn.turn(x0, y0), turn.turn(x1, y0), turn.turn(x1, y1), turn.turn(x0, y1)].iter().flat_map(|q| [q.x, q.y]).collect()
    };
    if protector {
        // a narrow box standing up, its cap across the top
        let bw = HALF * 0.34 * sx;
        let bd = HALF * 0.34 * sy;
        return Value::from(Obj::new().set("base", Value::Nums(box4(-bw, -bd, bw, bd))).set("top", Value::Nums(box4(-bw * 0.7, -bd * 0.45, bw * 0.7, bd * 0.45))));
    }
    let mut drum: Vec<f64> = Vec::with_capacity(DRUM_STEPS * 2);
    for i in 0..DRUM_STEPS {
        let g = (2.0 * PI * i as f64) / DRUM_STEPS as f64;
        let q = turn.turn(HALF * 0.8 * sx * js::cos(g), HALF * 0.8 * sy * js::sin(g));
        drum.push(q.x);
        drum.push(q.y);
    }
    Value::from(Obj::new().set("base", Value::Nums(box4(-HALF * sx, -HALF * sy, HALF * sx, HALF * sy))).set("top", Value::Nums(drum)))
}

/** A number field; anything else is handed to the TypeScript. */
fn num(v: &Value) -> Result<f64, String> {
    match v {
        Value::Num(n) => Ok(*n),
        _ => Err(to_typescript("a power figure is not a number")),
    }
}

/** A string field; anything else is handed to the TypeScript. */
fn text(v: &Value) -> Result<&str, String> {
    v.as_str().ok_or_else(|| to_typescript("a distributor's ID or name is not a string"))
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // distributor(width, depth, outputs, id, name, outputLength, textSize, angle); outputLength null for none
        1 => {
            let width = num(input.at(0))?;
            let depth = num(input.at(1))?;
            let outputs = num(input.at(2))?;
            let id = text(input.at(3))?;
            let name = text(input.at(4))?;
            let output_length = match input.at(5) {
                Value::Null => None,
                v => Some(num(v)?),
            };
            let text_size = num(input.at(6))?;
            let angle = num(input.at(7))?;
            Ok(distributor(width, depth, outputs, id, name, output_length, text_size, angle))
        }
        // componentGlyph(kind, sx, sy, angle)
        2 => {
            let protector = input.at(0).as_str() == Some("protector");
            let sx = num(input.at(1))?;
            let sy = num(input.at(2))?;
            let angle = num(input.at(3))?;
            Ok(component_glyph(protector, sx, sy, angle))
        }
        _ => Err(format!("no operation {own}")),
    }
}
