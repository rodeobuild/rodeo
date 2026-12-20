//! noteShapes.ts's redlineTag and generalNotes, step for step (the same float operations in the same order, the js:: maths,
//! so the same values to the bit). Module 22: op 2201 redlineTag (the tag's point, the nearest outline point, the separator's
//! end, the texts' x and the line pitch; the TypeScript places the texts), op 2202 generalNotes (the title's underline, and
//! the notes' rows laid out in columns: which column and row each text takes; the TypeScript places each text from the
//! wrapped lines it kept). wrapText stays in TypeScript: it splits strings.
//!
//! 2201 input: the offset, left (0 or 1), the separator's length, the height, LINE_PITCH, then the outline's points in pairs.
//! Output: point x and y, nearest x and y, end x and y, the texts' x, the pitch; or null for an outline with no size.
//!
//! 2202 input, sixteen numbers then the rows: at x and y, width, indent, spacing, columns, gutter, breakAcross (0 or 1),
//! align (0 left, 1 centre, 2 right), the title height, the height, the title given (0 or 1), the title's length, LINE_PITCH,
//! CHAR_WIDTH, the note count; then for each note its row count and one flag per row (1 when the row has text).
//! Output: the underline given (0 or 1), its end x, its y, the item count, then each item as kind (0 a mark, 1 a body text),
//! note, row, x, y. A spacing of more than 1000 blank rows is refused (null) in both bodies. A non-finite number, or a
//! count that is not a whole number, is handed back to the TypeScript.

use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use rodeo_format::Value;
use rodeo_geom::geom::{dist, P};

/** The most blank rows between notes (MAX_GAP in noteShapes.ts). */
const MAX_GAP: f64 = 1000.0;

fn hand_off<T>(what: &str) -> Result<T, String> {
    Err(to_typescript(what))
}

fn finite(v: &[f64]) -> Result<(), String> {
    if v.iter().all(|x| x.is_finite()) {
        Ok(())
    } else {
        hand_off("a number is not finite")
    }
}

fn whole(x: f64) -> Result<usize, String> {
    if x >= 0.0 && x.fract() == 0.0 {
        Ok(x as usize)
    } else {
        hand_off("a count is not a whole number")
    }
}

/** redlineTag in noteShapes.ts. */
pub fn redline_tag(v: &[f64]) -> Result<Option<[f64; 8]>, String> {
    if v.len() < 5 || (v.len() - 5) % 2 != 0 {
        return hand_off("the redline is five numbers and the outline's points");
    }
    finite(v)?;
    let (offset, left, length, height, line_pitch) = (v[0], v[1] != 0.0, v[2], v[3], v[4]);
    let outline: Vec<P> = v[5..].chunks_exact(2).map(|c| P { x: c[0], y: c[1] }).collect();
    if outline.len() < 3 || !(height > 0.0) || !(length > 0.0) {
        return Ok(None);
    }
    let xs: Vec<f64> = outline.iter().map(|p| p.x).collect();
    let ys: Vec<f64> = outline.iter().map(|p| p.y).collect();
    let point = P {
        x: if left { js::min_of(&xs) - offset } else { js::max_of(&xs) + offset },
        y: js::max_of(&ys) + offset,
    };
    let near = outline.iter().fold(outline[0], |best, &p| if dist(p, point) < dist(best, point) { p } else { best });
    let end = P { x: point.x + (if left { -length } else { length }), y: point.y };
    let pitch = line_pitch * height;
    let x = point.x + (if left { -0.3 * height } else { 0.3 * height });
    Ok(Some([point.x, point.y, near.x, near.y, end.x, end.y, x, pitch]))
}

/** One wrapped row of a note: its note, its place in the note, and whether it has text. */
#[derive(Clone, Copy)]
struct Row {
    note: usize,
    k: usize,
    text: bool,
}

/** generalNotes in noteShapes.ts: the title's underline and the rows packed into columns, as the flat list described above. */
pub fn general_notes(v: &[f64]) -> Result<Option<Vec<f64>>, String> {
    if v.len() < 16 {
        return hand_off("the notes block is sixteen numbers and the rows");
    }
    finite(&v[..16])?;
    let (ax, ay, width, indent, spacing, columns, gutter) = (v[0], v[1], v[2], v[3], v[4], v[5], v[6]);
    let break_across = v[7] != 0.0;
    let align = v[8];
    let (th, height, title_given, title_len, line_pitch, char_width) = (v[9], v[10], v[11] != 0.0, v[12], v[13], v[14]);
    let note_count = whole(v[15])?;

    // the rows of each note, from the flags the TypeScript sent
    let mut blocks: Vec<Vec<Row>> = Vec::with_capacity(note_count);
    let mut i = 16;
    for note in 0..note_count {
        if i >= v.len() {
            return hand_off("the rows run out");
        }
        let n = whole(v[i])?;
        i += 1;
        if i + n > v.len() {
            return hand_off("the rows run out");
        }
        blocks.push((0..n).map(|k| Row { note, k, text: v[i + k] != 0.0 }).collect());
        i += n;
    }

    let body = width - indent;
    let gap = js::max(0.0, js::round(spacing));
    if note_count == 0 || !(body > 0.0) || !(height > 0.0) || !(columns >= 1.0) || gap > MAX_GAP {
        return Ok(None);
    }
    let pitch = line_pitch * height;
    let mut top = ay;
    let mut under_end = 0.0;
    let mut under_y = 0.0;
    if title_given {
        let under = top - th - 0.25 * th;
        under_end = ax + js::min(width, char_width * th * title_len);
        under_y = under;
        top = under - 0.6 * pitch;
    }

    // every row the notes take, with `spacing` blank rows between notes
    let total = blocks.iter().fold(0.0, |s, b| s + b.len() as f64) + gap * (note_count as f64 - 1.0);
    let depth = (total / columns).ceil();
    let mut cols: Vec<Vec<Option<Row>>> = vec![Vec::new()];
    for block in &blocks {
        let mut ci = cols.len() - 1;
        // a whole note moves on when it would overrun the column; one broken across moves on row by row
        if !break_across && !cols[ci].is_empty() && (cols.len() as f64) < columns && (cols[ci].len() as f64) + gap + (block.len() as f64) > depth {
            cols.push(Vec::new());
            ci = cols.len() - 1;
        }
        if !cols[ci].is_empty() {
            let mut g = 0.0;
            while g < gap {
                cols[ci].push(None);
                g += 1.0;
            }
        }
        for row in block {
            if break_across && (cols[ci].len() as f64) >= depth && (cols.len() as f64) < columns {
                cols.push(Vec::new());
                ci = cols.len() - 1;
            }
            cols[ci].push(Some(*row));
        }
    }

    let mut items: Vec<f64> = Vec::new();
    let mut count = 0.0;
    for (c, col) in cols.iter().enumerate() {
        let x0 = ax + (c as f64) * (width + gutter);
        for (k, slot) in col.iter().enumerate() {
            let Some(row) = slot else { continue };
            let y = top - pitch / 2.0 - (k as f64) * pitch;
            if row.k == 0 {
                items.extend_from_slice(&[0.0, row.note as f64, 0.0, x0, y]);
                count += 1.0;
            }
            if row.text {
                let x = if align == 0.0 {
                    x0 + indent
                } else if align == 2.0 {
                    x0 + width
                } else {
                    x0 + indent + body / 2.0
                };
                items.extend_from_slice(&[1.0, row.note as f64, row.k as f64, x, y]);
                count += 1.0;
            }
        }
    }
    let mut out = vec![if title_given { 1.0 } else { 0.0 }, under_end, under_y, count];
    out.extend(items);
    Ok(Some(out))
}

pub fn call(own: u32, input: &Value) -> Result<Value, String> {
    let v = input.at(0).nums().ok_or_else(|| to_typescript("the input is a list of numbers"))?;
    match own {
        1 => Ok(match redline_tag(&v)? {
            Some(o) => Value::F64s(o.to_vec()),
            None => Value::Null,
        }),
        2 => Ok(match general_notes(&v)? {
            Some(o) => Value::F64s(o),
            None => Value::Null,
        }),
        _ => Err(format!("no note layout operation {own}")),
    }
}
