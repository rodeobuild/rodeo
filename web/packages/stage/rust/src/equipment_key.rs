//! equipmentKeyShapes.ts's keyDrawing, the geometry of the table, step for step (the same float operations in the same order
//! as the TypeScript body): module 31, op 3101, in one call. The rows' words stay in TypeScript: the widths need only each
//! text's length (UTF-16, as `.length`), and the TypeScript words the texts and builds the objects from the positions here.
//!
//! keyDrawing(codes, count, height, corner, swatch, border): codes as four numbers per row (the kind: 0 title, 1 headers,
//! 2 item, 3 total, 4 section, 5 summary, 6 note; then the lengths and flags the row needs: a, b, c, see the TypeScript),
//! the row count, the text height, the corner (0 tl, 1 bl, 2 tr, 3 br), swatch (1 or 0), border (1 or 0).
//! Output: the width, the height, the left, name and right columns' x, then each row's middle y (the corner moved); the
//! rules as their two end points (x, y each); the border flag, then its four corners; the glyphs as the row, x, y; the
//! swatches as the row and their four corners.

use rodeo_format::js;
use rodeo_format::Value;

use crate::cable_shapes::{code_in, flag};
use crate::detail::{finite, num_arg, P};

/** equipmentKeyShapes' CHAR_WIDTH, ROW, PAD and TITLE */
const CHAR_WIDTH: f64 = 0.62;
const ROW: f64 = 1.7;
const PAD: f64 = 0.7;
const TITLE: f64 = 1.25;

fn at(x: f64, y: f64) -> P {
    P { x, y }
}

/** widthOf(text, h): a text's length times its height and the character width. */
fn width_of(len: f64, h: f64) -> f64 {
    len * h * CHAR_WIDTH
}

/** One row: its kind and the three numbers the widths and thumbnails need. */
#[derive(Clone, Copy)]
struct Row {
    kind: u8,
    a: f64,
    b: f64,
    c: f64,
}

/** keyDrawing's geometry: the table's size, its columns, each row's middle, the rules, border, glyphs and swatches. */
struct Table {
    width: f64,
    tall: f64,
    left: f64,
    name: f64,
    right: f64,
    mids: Vec<f64>,
    lines: Vec<[P; 2]>,
    border: Option<[P; 4]>,
    glyphs: Vec<(usize, P)>,
    swatches: Vec<(usize, [P; 4])>,
}

fn key_drawing(rows: &[Row], height: f64, corner: u8, swatch: bool, border: bool) -> Table {
    // the widths: the thumbnails' column, the names and the counts, and the title
    let thumbs = rows.iter().any(|r| r.kind == 2 && r.c == 1.0) || (swatch && rows.iter().any(|r| r.kind == 5 && r.c == 1.0));
    let thumb_w = if thumbs { height * 3.0 } else { 0.0 };
    let mut name_w = 0.0;
    let mut count_w = width_of(5.0, height);
    let mut whole_w = 0.0;
    for r in rows {
        match r.kind {
            0 => whole_w = js::max(whole_w, width_of(r.a, height * TITLE)),
            1 => name_w = js::max(name_w, width_of(11.0, height)),
            2 | 5 | 6 => {
                name_w = js::max(name_w, width_of(r.a, height));
                count_w = js::max(count_w, width_of(r.b, height));
            }
            3 => {
                name_w = js::max(name_w, width_of(5.0, height));
                count_w = js::max(count_w, width_of(r.a, height));
            }
            4 => name_w = js::max(name_w, width_of(r.a, height)),
            _ => {}
        }
    }
    let pad = height * PAD;
    let gap = height * 2.0;
    let inner = js::max(thumb_w + name_w + gap + count_w, whole_w);
    let width = inner + 2.0 * pad;
    let row_h = height * ROW;
    let tall = rows.iter().fold(0.0, |acc, r| acc + if r.kind == 0 { row_h * TITLE } else { row_h }) + 2.0 * pad;
    // the top left corner's frame, then moved to the corner asked for
    let dx = if corner == 2 || corner == 3 { -width } else { 0.0 };
    let dy = if corner == 1 || corner == 3 { tall } else { 0.0 };
    let pt = |x: f64, y: f64| at(x + dx, y + dy);
    let left = pad;
    let name = pad + thumb_w;
    let right = width - pad;
    let rule = |y: f64| -> [P; 2] { [pt(pad, y), pt(width - pad, y)] };
    let mut y = -pad;
    let mut mids = Vec::with_capacity(rows.len());
    let mut lines = Vec::new();
    let mut glyphs = Vec::new();
    let mut swatches = Vec::new();
    for (k, r) in rows.iter().enumerate() {
        let h = if r.kind == 0 { row_h * TITLE } else { row_h };
        let mid = y - h / 2.0;
        mids.push(pt(0.0, mid).y);
        match r.kind {
            0 | 1 => lines.push(rule(y - h)),
            2 => {
                if r.c == 1.0 {
                    glyphs.push((k, pt(left + thumb_w / 2.0, mid)));
                }
            }
            3 | 4 | 6 => lines.push(rule(y)),
            5 => {
                if r.c == 1.0 && swatch {
                    let s = height * 0.6;
                    let cx = left + thumb_w / 2.0;
                    swatches.push((k, [pt(cx - s, mid - s), pt(cx + s, mid - s), pt(cx + s, mid + s), pt(cx - s, mid + s)]));
                }
            }
            _ => {}
        }
        y -= h;
    }
    let border = if border { Some([pt(0.0, 0.0), pt(width, 0.0), pt(width, -tall), pt(0.0, -tall)]) } else { None };
    Table { width, tall, left: pt(left, 0.0).x, name: pt(name, 0.0).x, right: pt(right, 0.0).x, mids, lines, border, glyphs, swatches }
}

/** keyDrawing(codes, count, height, corner, swatch, border): module 31, op 3101. */
pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    match own {
        1 => {
            let codes = input.at(0).nums().ok_or_else(|| rodeo_format::wasm::to_typescript("the rows are not a list of numbers"))?;
            finite(&codes)?;
            let count = num_arg(input.at(1), "the row count")? as usize;
            let height = num_arg(input.at(2), "the text height")?;
            let corner = code_in(input.at(3), "the corner", 3.0)?;
            let swatch = flag(input.at(4), "the swatch")?;
            let border = flag(input.at(5), "the border")?;
            if codes.len() < 4 * count {
                return Err(rodeo_format::wasm::to_typescript("fewer row codes than rows"));
            }
            let rows: Vec<Row> = (0..count)
                .map(|k| {
                    let c = &codes[4 * k..4 * k + 4];
                    Row { kind: c[0] as u8, a: c[1], b: c[2], c: c[3] }
                })
                .collect();
            let t = key_drawing(&rows, height, corner, swatch, border);
            let mut out: Vec<f64> = vec![t.width, t.tall, t.left, t.name, t.right, t.mids.len() as f64];
            out.extend(t.mids.iter().copied());
            out.push(t.lines.len() as f64);
            for l in &t.lines {
                out.extend([l[0].x, l[0].y, l[1].x, l[1].y]);
            }
            match t.border {
                Some(b) => {
                    out.push(1.0);
                    for p in b {
                        out.extend([p.x, p.y]);
                    }
                }
                None => {
                    out.push(0.0);
                    out.extend([0.0; 8]);
                }
            }
            out.push(t.glyphs.len() as f64);
            for (k, p) in &t.glyphs {
                out.extend([*k as f64, p.x, p.y]);
            }
            out.push(t.swatches.len() as f64);
            for (k, ps) in &t.swatches {
                out.push(*k as f64);
                for p in ps {
                    out.extend([p.x, p.y]);
                }
            }
            Ok(Value::from(out))
        }
        _ => Err(format!("no operation {own} in equipment_key")),
    }
}
