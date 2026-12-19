//! spaceLabel.ts's layout of a label's lines, step for step (the same float operations in the same order as the TypeScript's
//! labelLayoutTs): op 601 labelLayout. Each line gets its centre height, its height on paper times the scale, its
//! underline (for the name, when asked), its number box (for the number, when asked) and its text's anchor, all turned by
//! the label's text rotation about the label's point. The TypeScript builds the shapes from these numbers.
//!
//! The lines are a Float64Array of (mm, chars, role) in threes, role 0 none, 1 name, 2 number; the point is [x, y]. A value
//! that is not finite, or a role that is none of those, is handed to the TypeScript (to_typescript).

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

const H_LEFT: f64 = 1.0;
const H_RIGHT: f64 = 3.0;
/// the number box's margin round the number, on paper, mm
const BOX_MARGIN_MM: f64 = 0.8;
/// estimated width of a character, in text heights (text width is not measured here)
const CHAR_WIDTH: f64 = 0.6;
/// a line's cell is its height on paper times this, so the lines stack with room between them
const LINE_SPACING: f64 = 1.3;

#[derive(Clone, Copy)]
struct P {
    x: f64,
    y: f64,
}

/// turnAbout: degrees about `at`, counter-clockwise.
fn turn_about(p: P, at: P, degrees: f64) -> P {
    let t = (degrees * std::f64::consts::PI) / 180.0;
    let c = js::cos(t);
    let n = js::sin(t);
    let dx = p.x - at.x;
    let dy = p.y - at.y;
    P { x: at.x + dx * c - dy * n, y: at.y + dx * n + dy * c }
}

fn pt_value(p: P) -> Value {
    Value::from(Obj::new().set("x", p.x).set("y", p.y))
}

/// labelLayout's lines, each as { cy, h, underline, box, at }.
fn layout(lines: &[(f64, f64, f64)], at: P, turn: f64, h_align: f64, scale: f64, underline_name: bool, show_box: bool) -> Vec<Value> {
    let rotate = |p: P| turn_about(p, at, turn);
    // each line has a cell of its height times LINE_SPACING, the cells stacked from above `at` to below it
    let gaps: Vec<f64> = lines.iter().map(|l| l.0 * scale * LINE_SPACING).collect();
    let mut sum = 0.0;
    for g in &gaps {
        sum = sum + g;
    }
    let mut y = at.y + sum / 2.0;
    let mut out = Vec::with_capacity(lines.len());
    for (i, &(mm, chars, role)) in lines.iter().enumerate() {
        let h = mm * scale;
        let cy = y - gaps[i] / 2.0;
        y -= gaps[i];
        // the text's width, from its anchor: estimated, as text is not measured here
        let w = CHAR_WIDTH * h * chars;
        let x0 = if h_align == H_LEFT {
            at.x
        } else if h_align == H_RIGHT {
            at.x - w
        } else {
            at.x - w / 2.0
        };
        let x1 = x0 + w;
        // just under the text's box, as wide as the text
        let underline = if role == 1.0 && underline_name {
            Value::Arr(vec![pt_value(rotate(P { x: x0, y: cy - h / 2.0 })), pt_value(rotate(P { x: x1, y: cy - h / 2.0 }))])
        } else {
            Value::Null
        };
        // a closed polyline round the number, the margin on paper round the estimated text box
        let box_value = if role == 2.0 && show_box {
            let m = BOX_MARGIN_MM * scale;
            let (bx0, bx1, by0, by1) = (x0 - m, x1 + m, cy - h / 2.0 - m, cy + h / 2.0 + m);
            Value::Arr(vec![
                pt_value(rotate(P { x: bx0, y: by0 })),
                pt_value(rotate(P { x: bx1, y: by0 })),
                pt_value(rotate(P { x: bx1, y: by1 })),
                pt_value(rotate(P { x: bx0, y: by1 })),
            ])
        } else {
            Value::Null
        };
        out.push(Value::from(
            Obj::new()
                .set("cy", cy)
                .set("h", h)
                .set("underline", underline)
                .set("box", box_value)
                .set("at", pt_value(rotate(P { x: at.x, y: cy }))),
        ));
    }
    out
}

fn finite(xs: &[f64]) -> Result<(), String> {
    if xs.iter().all(|x| x.is_finite()) {
        Ok(())
    } else {
        Err(to_typescript("a label's number is not finite"))
    }
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // labelLayout(lines, at, turn, hAlign, scale, underlineName, showBox)
        1 => {
            let flat = input.at(0).nums().ok_or("the lines are a list of numbers")?;
            if flat.len() % 3 != 0 {
                return Err("the lines come in threes".into());
            }
            finite(&flat)?;
            let lines: Vec<(f64, f64, f64)> = flat.chunks_exact(3).map(|c| (c[0], c[1], c[2])).collect();
            if lines.iter().any(|l| !(l.2 == 0.0 || l.2 == 1.0 || l.2 == 2.0)) {
                return Err(to_typescript("a line's role is none, name or number"));
            }
            let at = input.at(1).nums().ok_or("the point is two numbers")?;
            if at.len() != 2 {
                return Err("the point is two numbers".into());
            }
            let turn = input.at(2).as_f64().ok_or("the turn is a number")?;
            let h_align = input.at(3).as_f64().ok_or("the alignment is a number")?;
            let scale = input.at(4).as_f64().ok_or("the scale is a number")?;
            finite(&[turn, h_align, scale])?;
            finite(&at)?;
            let underline = input.at(5).as_bool().ok_or("the underline flag is a boolean")?;
            let show_box = input.at(6).as_bool().ok_or("the box flag is a boolean")?;
            Ok(Value::Arr(layout(&lines, P { x: at[0], y: at[1] }, turn, h_align, scale, underline, show_box)))
        }
        _ => Err(format!("no operation {own}")),
    }
}
