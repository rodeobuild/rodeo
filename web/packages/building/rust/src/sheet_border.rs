//! sheetBorderShapes.ts's sheet border, step for step (the same float operations in the same order as sheetBorderTs):
//! op 701 sheetBorder(sheet). The sheet is the object the TypeScript takes. Its numbers (width, height, across, down, the
//! four margins, labelSize, markerLength) and its title block's factor must be numbers, and its title block's texts
//! strings; anything else is handed to the TypeScript (to_typescript), which does the work and says what it says. Its
//! flags are read by JavaScript's truth, its choices by strict equality with the strings, as the TypeScript reads them.

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

/// ZONE_MM: a zone's length along the frame when the count is left to Rodeo, mm.
const ZONE_MM: f64 = 50.0;
/// MAX_ZONES: most zones along a side.
const MAX_ZONES: f64 = 100.0;
/// CROP_MM: a crop mark's arm either side of the sheet's corner, mm.
const CROP_MM: f64 = 10.0;
const BLOCK_LEFT: f64 = 110.0;
const BLOCK_RIGHT: f64 = 60.0;
const BLOCK_ROW: f64 = 14.0;
const CAPTION: f64 = 1.8;
const VALUE: f64 = 3.5;
const BIG: f64 = 5.0;

/// zoneLetter's letters: A to Z without I and O.
const LETTERS: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZ";

#[derive(Clone, Copy)]
struct P {
    x: f64,
    y: f64,
}

fn at(x: f64, y: f64) -> P {
    P { x, y }
}

fn rect(x0: f64, y0: f64, x1: f64, y1: f64) -> Vec<P> {
    vec![at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1)]
}

fn pt_value(p: P) -> Value {
    Value::from(Obj::new().set("x", p.x).set("y", p.y))
}

fn ring_value(ring: &[P]) -> Value {
    Value::Arr(ring.iter().map(|p| pt_value(*p)).collect())
}

fn text_value(anchor: P, text: &str, height: f64, justify: &str) -> Value {
    Value::from(
        Obj::new()
            .set("at", pt_value(anchor))
            .set("text", text)
            .set("height", height)
            .set("justify", justify),
    )
}

/// zoneLetter(i): A to Z without I and O, then AA, AB and on.
fn zone_letter(i: f64) -> String {
    let len = LETTERS.len() as f64;
    let mut s = String::new();
    let mut n = i;
    loop {
        s.insert(0, LETTERS[(n % len) as usize] as char);
        n = (n / len).floor() - 1.0;
        if !(n >= 0.0) {
            break;
        }
    }
    s
}

/// JavaScript's truth for the flags the sheet carries.
fn truthy(v: &Value) -> bool {
    match v {
        Value::Undefined | Value::Null => false,
        Value::Bool(b) => *b,
        Value::Num(n) => *n != 0.0 && !n.is_nan(),
        Value::Str(s) => !s.is_empty(),
        Value::Str16(u) => !u.is_empty(),
        _ => true,
    }
}

fn num_of(v: &Value) -> Result<f64, String> {
    match v {
        Value::Num(n) => Ok(*n),
        _ => Err(to_typescript("a sheet's number is not a number")),
    }
}

fn text_of(v: &Value) -> Result<String, String> {
    match v {
        Value::Str(s) => Ok(s.clone()),
        _ => Err(to_typescript("a title block's text is not a string")),
    }
}

struct Title {
    factor: f64,
    project: String,
    sheet_title: String,
    drawn_by: String,
    date: String,
    scale: String,
    sheet_number: String,
}

struct Sheet {
    width: f64,
    height: f64,
    fit_outer: bool,
    /// left, right, top, bottom
    margins: [f64; 4],
    across: f64,
    down: f64,
    letters_from_top: bool,
    numbers_from_left: bool,
    label_size: f64,
    marker_length: f64,
    show_grids: bool,
    extensions: bool,
    crop_outline: bool,
    crop_marks: bool,
    hide_border: bool,
    title: Option<Title>,
}

fn title_of(v: &Value) -> Result<Title, String> {
    if !matches!(v, Value::Obj(_)) {
        return Err(to_typescript("the title block is not an object"));
    }
    Ok(Title {
        factor: num_of(v.get("factor"))?,
        project: text_of(v.get("project"))?,
        sheet_title: text_of(v.get("sheetTitle"))?,
        drawn_by: text_of(v.get("drawnBy"))?,
        date: text_of(v.get("date"))?,
        scale: text_of(v.get("scale"))?,
        sheet_number: text_of(v.get("sheetNumber"))?,
    })
}

fn sheet_of(v: &Value) -> Result<Sheet, String> {
    let m = v.get("margins");
    let title = v.get("titleBlock");
    let crop = v.get("crop").as_str();
    Ok(Sheet {
        width: num_of(v.get("width"))?,
        height: num_of(v.get("height"))?,
        fit_outer: v.get("fit").as_str() == Some("outer"),
        margins: [
            num_of(m.get("left"))?,
            num_of(m.get("right"))?,
            num_of(m.get("top"))?,
            num_of(m.get("bottom"))?,
        ],
        across: num_of(v.get("across"))?,
        down: num_of(v.get("down"))?,
        letters_from_top: v.get("lettersFrom").as_str() == Some("top"),
        numbers_from_left: v.get("numbersFrom").as_str() == Some("left"),
        label_size: num_of(v.get("labelSize"))?,
        marker_length: num_of(v.get("markerLength"))?,
        show_grids: truthy(v.get("showGrids")),
        extensions: truthy(v.get("extensions")),
        crop_outline: crop == Some("outline") || crop == Some("both"),
        crop_marks: crop == Some("crops") || crop == Some("both"),
        hide_border: truthy(v.get("hideBorder")),
        title: if truthy(title) { Some(title_of(title)?) } else { None },
    })
}

/// A title block's cell: its caption at its top left, its value under it (only when the value has text in it,
/// or always for a linked cell, a space when empty, so the text exists to take the link).
fn cell(texts: &mut Vec<Value>, k: f64, row: f64, x: f64, top: f64, caption: &str, value: &str, big: bool, linked: bool) {
    let pad = 1.5 * k;
    texts.push(text_value(at(x + pad, top - pad - (CAPTION * k) / 2.0), caption, CAPTION * k, "left"));
    let trimmed = js::trim(value);
    let shown = if trimmed.is_empty() && linked { " " } else { trimmed };
    if !shown.is_empty() {
        let height = (if big { BIG } else { VALUE }) * k;
        texts.push(text_value(at(x + pad, top - row / 2.0 - CAPTION * k * 0.4), shown, height, "left"));
    }
}

fn plan(heavy: &[Vec<P>], outlines: &[Vec<P>], lines: &[Vec<P>], texts: Vec<Value>) -> Value {
    Value::from(
        Obj::new()
            .set("heavy", Value::Arr(heavy.iter().map(|r| ring_value(r)).collect()))
            .set("outlines", Value::Arr(outlines.iter().map(|r| ring_value(r)).collect()))
            .set("lines", Value::Arr(lines.iter().map(|r| ring_value(r)).collect()))
            .set("texts", Value::Arr(texts)),
    )
}

/// sheetBorder(s): the plan, or the message the TypeScript gives for a sheet it cannot draw.
fn sheet_border(s: &Sheet) -> Value {
    let [ml, mr, mt, mb] = s.margins;
    if !s.margins.iter().all(|v| *v >= 0.0) {
        return Value::from("Set the margins to 0 or more.");
    }
    if !(s.width > 0.0 && s.height > 0.0) {
        return Value::from("Set the sheet's Width and Height over 0.");
    }
    // the sheet's outside edge and the frame inside its margins
    let outer_w = if s.fit_outer { s.width } else { s.width + ml + mr };
    let outer_h = if s.fit_outer { s.height } else { s.height + mt + mb };
    let x0 = -outer_w / 2.0;
    let y0 = -outer_h / 2.0;
    let x1 = outer_w / 2.0;
    let y1 = outer_h / 2.0;
    let fx0 = x0 + ml;
    let fx1 = x1 - mr;
    let fy0 = y0 + mb;
    let fy1 = y1 - mt;
    if !(fx1 > fx0 && fy1 > fy0) {
        return Value::from("The margins leave no room for the drawing.");
    }
    let across = if s.across > 0.0 { js::round(s.across) } else { js::max(1.0, js::round((fx1 - fx0) / ZONE_MM)) };
    let down = if s.down > 0.0 { js::round(s.down) } else { js::max(1.0, js::round((fy1 - fy0) / ZONE_MM)) };
    if across > MAX_ZONES || down > MAX_ZONES {
        return Value::from("Keep each side to 100 zones or fewer.");
    }
    let mut heavy: Vec<Vec<P>> = Vec::new();
    let mut outlines: Vec<Vec<P>> = Vec::new();
    let mut lines: Vec<Vec<P>> = Vec::new();
    let mut texts: Vec<Value> = Vec::new();
    if let Some(t) = &s.title {
        let k = t.factor;
        if !(k > 0.0) {
            return Value::from("Set the title block's Scale Factor over 0.");
        }
        let w = (BLOCK_LEFT + BLOCK_RIGHT) * k;
        let h = BLOCK_ROW * 4.0 * k;
        if w > fx1 - fx0 || h > fy1 - fy0 {
            return Value::from("The title block is bigger than the drawing frame: make its Scale Factor smaller.");
        }
        let bx = fx1 - w;
        let by = fy0;
        heavy.push(rect(bx, by, fx1, by + h));
        let row = BLOCK_ROW * k;
        let split = bx + BLOCK_LEFT * k;
        for r in 1..4 {
            let rf = r as f64;
            lines.push(vec![at(bx, by + row * rf), at(fx1, by + row * rf)]);
        }
        lines.push(vec![at(split, by), at(split, by + row * 2.0)]);
        cell(&mut texts, k, row, bx, by + row * 4.0, "PROJECT", &t.project, true, true);
        cell(&mut texts, k, row, bx, by + row * 3.0, "SHEET TITLE", &t.sheet_title, false, true);
        cell(&mut texts, k, row, bx, by + row * 2.0, "DRAWN BY", &t.drawn_by, false, false);
        cell(&mut texts, k, row, split, by + row * 2.0, "DATE", &t.date, false, false);
        cell(&mut texts, k, row, bx, by + row, "SCALE", &t.scale, false, false);
        cell(&mut texts, k, row, split, by + row, "SHEET", &t.sheet_number, true, true);
    }
    if s.hide_border {
        return plan(&heavy, &outlines, &lines, texts);
    }
    heavy.push(rect(fx0, fy0, fx1, fy1));
    if s.extensions {
        // the frame's lines run on through the margins to the sheet's edge
        lines.push(vec![at(x0, fy0), at(fx0, fy0)]);
        lines.push(vec![at(fx1, fy0), at(x1, fy0)]);
        lines.push(vec![at(x0, fy1), at(fx0, fy1)]);
        lines.push(vec![at(fx1, fy1), at(x1, fy1)]);
        lines.push(vec![at(fx0, y0), at(fx0, fy0)]);
        lines.push(vec![at(fx0, fy1), at(fx0, y1)]);
        lines.push(vec![at(fx1, y0), at(fx1, fy0)]);
        lines.push(vec![at(fx1, fy1), at(fx1, y1)]);
    }
    if s.show_grids {
        let step_x = (fx1 - fx0) / across;
        let step_y = (fy1 - fy0) / down;
        // a marker reaches out from the frame, no further than the margin
        let reach = |margin: f64| js::min(s.marker_length, margin);
        // across and down are whole numbers from 0 to MAX_ZONES here
        let n_across = across as i64;
        let n_down = down as i64;
        for i in 1..n_across {
            let x = fx0 + step_x * (i as f64);
            if reach(mt) > 0.0 {
                lines.push(vec![at(x, fy1), at(x, fy1 + reach(mt))]);
            }
            if reach(mb) > 0.0 {
                lines.push(vec![at(x, fy0), at(x, fy0 - reach(mb))]);
            }
        }
        for j in 1..n_down {
            let y = fy0 + step_y * (j as f64);
            if reach(ml) > 0.0 {
                lines.push(vec![at(fx0, y), at(fx0 - reach(ml), y)]);
            }
            if reach(mr) > 0.0 {
                lines.push(vec![at(fx1, y), at(fx1 + reach(mr), y)]);
            }
        }
        for i in 0..n_across {
            let x = fx0 + step_x * ((i as f64) + 0.5);
            let label = if s.numbers_from_left { (i + 1).to_string() } else { (n_across - i).to_string() };
            if mt > 0.0 {
                texts.push(text_value(at(x, fy1 + mt / 2.0), &label, s.label_size, "centre"));
            }
            if mb > 0.0 {
                texts.push(text_value(at(x, fy0 - mb / 2.0), &label, s.label_size, "centre"));
            }
        }
        for j in 0..n_down {
            let y = fy1 - step_y * ((j as f64) + 0.5);
            let index = if s.letters_from_top { j as f64 } else { (n_down - 1 - j) as f64 };
            let label = zone_letter(index);
            if ml > 0.0 {
                texts.push(text_value(at(fx0 - ml / 2.0, y), &label, s.label_size, "centre"));
            }
            if mr > 0.0 {
                texts.push(text_value(at(fx1 + mr / 2.0, y), &label, s.label_size, "centre"));
            }
        }
    }
    if s.crop_outline {
        outlines.push(rect(x0, y0, x1, y1));
    }
    if s.crop_marks {
        for (cx, cy) in [(x0, y0), (x1, y0), (x1, y1), (x0, y1)] {
            // a cross on the sheet's corner
            lines.push(vec![at(cx - CROP_MM, cy), at(cx + CROP_MM, cy)]);
            lines.push(vec![at(cx, cy - CROP_MM), at(cx, cy + CROP_MM)]);
        }
    }
    plan(&heavy, &outlines, &lines, texts)
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        // sheetBorder(sheet)
        1 => Ok(sheet_border(&sheet_of(input.at(0))?)),
        _ => Err(format!("no operation {own}")),
    }
}
