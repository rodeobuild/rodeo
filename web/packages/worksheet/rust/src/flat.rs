//! The flat forms of the text readers and writers (operations 16 to 19), for a whole sheet. The strings of a sheet are
//! what cost: a string per cell crossing either way costs more than the work (parseDelimited, delimitedText and the
//! rest, measured). So the text crosses once, and the cells go the other way as offsets into it, which the TypeScript
//! takes with slice (its own strings, as cheap as the TypeScript's parser makes them), or as the lengths of each row's
//! cells into a text with the cells joined. A text whose shape the module can't read exactly as the TypeScript joined it
//! is handed to the TypeScript, so a stray separator in a cell can't change a sheet.
//!
//! Operations: 16 parseDelimitedFlat([text, sep]) → { s, e, rows, extra } (see parse_flat); 17 delimitedTextFlat([text,
//! cells, format]), 18 difTextFlat([text, cells, title]), 19 sylkTextFlat([text, cells]): the rows' cells joined by NUL,
//! the rows by U+0001, and `cells` the count in each row.

use crate::read::single_unit;
use crate::write::{delimited_text, dif_text, sylk_text};
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

type R<T> = Result<T, String>;

/// The `s` of a cell whose text is in `extra` (its `e` is that index), for a value made of more than one piece.
const EXTRA: u32 = u32::MAX;

/// A UTF-16 offset of a byte offset in the text, moving forward only: the parse asks in order.
struct Units<'a> {
    t: &'a str,
    ascii: bool,
    byte: usize,
    unit: usize,
}

impl Units<'_> {
    fn at(&mut self, b: usize) -> u32 {
        if self.ascii {
            return b as u32;
        }
        for c in self.t[self.byte..b].chars() {
            self.unit += c.len_utf16();
        }
        self.byte = b;
        self.unit as u32
    }
}

/// The cells being read: each cell's text is one slice of the input, [vs, ve), until a piece is not next to the slice
/// (a doubled quote, or text after a closing quote), when its text is built in `multi`.
struct Cells<'a> {
    t: &'a str,
    units: Units<'a>,
    s: Vec<u32>,
    e: Vec<u32>,
    rows: Vec<u32>,
    extra: Vec<String>,
    vs: usize,
    ve: usize,
    multi: Option<String>,
    in_row: u32,
}

impl Cells<'_> {
    /// `value === ""` in parseDelimited.
    fn empty(&self) -> bool {
        self.multi.is_none() && self.vs == self.ve
    }

    /// `value += text.slice(a, b)`.
    fn piece(&mut self, a: usize, b: usize) {
        if a == b {
            return;
        }
        if let Some(m) = &mut self.multi {
            m.push_str(&self.t[a..b]);
        } else if self.vs == self.ve {
            self.vs = a;
            self.ve = b;
        } else if a == self.ve {
            self.ve = b;
        } else {
            let mut m = self.t[self.vs..self.ve].to_string();
            m.push_str(&self.t[a..b]);
            self.multi = Some(m);
        }
    }

    /// `value += c` for a quote that was doubled.
    fn literal(&mut self, c: char) {
        if self.multi.is_none() {
            self.multi = Some(self.t[self.vs..self.ve].to_string());
        }
        if let Some(m) = &mut self.multi {
            m.push(c);
        }
    }

    /// row.push(value); value = "".
    fn finish_cell(&mut self) {
        self.in_row += 1;
        if let Some(m) = self.multi.take() {
            self.s.push(EXTRA);
            self.e.push(self.extra.len() as u32);
            self.extra.push(m);
        } else if self.vs == self.ve {
            self.s.push(0);
            self.e.push(0);
        } else {
            let a = self.units.at(self.vs);
            let b = self.units.at(self.ve);
            self.s.push(a);
            self.e.push(b);
        }
        self.vs = 0;
        self.ve = 0;
    }

    /// rows.push(row); row = [].
    fn finish_row(&mut self) {
        self.rows.push(self.in_row);
        self.in_row = 0;
    }
}

/// parseDelimited(text, sep) in offsets: cell k of the rows is the text from s[k] to e[k] (UTF-16 units, as slice takes
/// them), or extra[e[k]] where s[k] is EXTRA; `rows` gives each row's cell count. The same rows as read.rs's
/// parse_delimited, cell for cell.
pub fn parse_flat(t: &str, sep: &str) -> R<Value> {
    let b = t.as_bytes();
    let n = b.len();
    let sep_char = single_unit(sep);
    let stop: &[u8] = if sep == "\t" {
        b"\t\r\n"
    } else if sep == ";" {
        b";\r\n"
    } else {
        b",\r\n"
    };
    let mut c = Cells {
        t,
        units: Units { t, ascii: t.is_ascii(), byte: 0, unit: 0 },
        s: Vec::new(),
        e: Vec::new(),
        rows: Vec::new(),
        extra: Vec::new(),
        vs: 0,
        ve: 0,
        multi: None,
        in_row: 0,
    };
    let mut i = 0;
    while i < n {
        let ch = t[i..].chars().next().unwrap_or('\0');
        let clen = ch.len_utf8();
        if ch == '"' && c.empty() {
            // a quoted value, to its closing quote
            i += 1;
            loop {
                match b[i.min(n)..].iter().position(|&x| x == b'"') {
                    None => {
                        c.piece(i, n);
                        i = n;
                        break;
                    }
                    Some(o) => {
                        let q = i + o;
                        c.piece(i, q);
                        i = q + 1;
                        if i < n && b[i] == b'"' {
                            c.literal('"');
                            i += 1;
                        } else {
                            break;
                        }
                    }
                }
            }
            continue;
        }
        if sep_char == Some(ch) {
            c.finish_cell();
            i += clen;
        } else if ch == '\r' || ch == '\n' {
            c.finish_cell();
            c.finish_row();
            i += if ch == '\r' && i + 1 < n && b[i + 1] == b'\n' { 2 } else { 1 };
        } else {
            let from = i + clen;
            let end = b[from.min(n)..].iter().position(|x| stop.contains(x)).map(|o| from + o).unwrap_or(n);
            c.piece(i, end);
            i = end;
        }
    }
    if !c.empty() || c.in_row > 0 {
        c.finish_cell();
        c.finish_row();
    }
    Ok(Obj::new()
        .set("s", Value::U32s(c.s))
        .set("e", Value::U32s(c.e))
        .set("rows", Value::U32s(c.rows))
        .set("extra", Value::Arr(c.extra.into_iter().map(Value::Str).collect()))
        .into())
}

/// The rows of a flat writer input, each cell borrowed from `text`. The TypeScript joined the cells of each row by NUL
/// and the rows by U+0001, and `cells` is each row's count: a stray separator in a cell gives a row more pieces than
/// its count, or one more row, and the input is then the TypeScript's to write.
fn rows_of<'a>(text: &'a str, cells: &[f64]) -> R<Vec<Vec<&'a str>>> {
    let mismatch = || to_typescript("a sheet's cells the module does not read as the TypeScript joined them");
    if cells.is_empty() {
        return if text.is_empty() { Ok(Vec::new()) } else { Err(mismatch()) };
    }
    let mut pieces = text.split('\u{1}');
    let mut rows = Vec::with_capacity(cells.len().min(1 << 20));
    for &count in cells {
        let row_text = pieces.next().ok_or_else(mismatch)?;
        if count == 0.0 {
            if !row_text.is_empty() {
                return Err(mismatch());
            }
            rows.push(Vec::new());
            continue;
        }
        // the count is no more cells than the row's text has pieces for (a NUL each): reserved at most that
        let mut row: Vec<&str> = Vec::with_capacity((count as usize).min(row_text.len() + 1));
        row.extend(row_text.split('\0'));
        if row.len() as f64 != count {
            return Err(mismatch());
        }
        rows.push(row);
    }
    if pieces.next().is_some() {
        return Err(mismatch());
    }
    Ok(rows)
}

/// The text and cell counts a flat writer takes from its input.
fn flat_input(input: &Value) -> R<(&str, Vec<f64>)> {
    let text = input.at(0).as_str().ok_or_else(|| to_typescript("a text the module does not carry"))?;
    let cells = input.at(1).nums().ok_or_else(|| to_typescript("cell counts the module does not carry"))?;
    Ok((text, cells))
}

/// Operations 17 to 19: the writers of write.rs over the rows of a flat input.
pub fn call(op: u32, input: &Value) -> R<Value> {
    let (text, cells) = flat_input(input)?;
    let rows = rows_of(text, &cells)?;
    match op {
        17 => {
            let format = input.at(2).as_str().ok_or_else(|| to_typescript("a format the module does not carry"))?;
            Ok(Value::Str(delimited_text(&rows, format)))
        }
        18 => {
            let title = input.at(2).as_str().ok_or_else(|| to_typescript("a title the module does not carry"))?;
            Ok(Value::Str(dif_text(&rows, title)))
        }
        _ => Ok(Value::Str(sylk_text(&rows))),
    }
}
