//! @rodeo.build/worksheet's writers in Rust (../src/delimited.ts and ../src/xlsx.ts): the delimited text (tab, comma or
//! semicolon), DIF, SYLK, Windows-1252 and the XLSX workbook, step for step, so the bytes and text are the TypeScript's to
//! the bit. The TypeScript keeps the gather: the sheet's name (sheetName), the cells with their bold and alignment
//! (formattedRows), and the zip's clock (the time and date zipFiles would write, from the current moment).
//!
//! Operations: 8 delimitedText(rows, format) → text; 9 difText(rows, title) → text; 10 sylkText(rows) → text;
//! 11 windows1252(text) → { bytes, lost }; 12 xlsxWorkbook(name, rows, merges, time, date) → bytes;
//! 14 formattedRows(rows, grid) → { rows, merges }; 15 formattedWorkbook(name, rows, grid, time, date) → bytes (14, then 12).

use crate::read::is_plain_number;
use rodeo_codecs::zip::zip_files;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{js, Obj, Value};

type R<T> = Result<T, String>;

const MAIN: &str = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL: &str = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PKG_REL: &str = "http://schemas.openxmlformats.org/package/2006/relationships";
const XML_HEAD: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n";

/// The module's operations (write.ts's names, the numbers in lib.rs).
pub fn call(op: u32, input: &Value) -> R<Value> {
    match op {
        8 => {
            let rows = text_rows(input.at(0))?;
            let format = input.at(1).as_str().ok_or_else(|| to_typescript("a format the module does not carry"))?;
            Ok(Value::Str(delimited_text(&rows, format)))
        }
        9 => {
            let rows = text_rows(input.at(0))?;
            let title = input.at(1).as_str().ok_or_else(|| to_typescript("a title the module does not carry"))?;
            Ok(Value::Str(dif_text(&rows, title)))
        }
        10 => Ok(Value::Str(sylk_text(&text_rows(input.at(0))?))),
        11 => {
            let text = input.at(0).as_str().ok_or_else(|| to_typescript("a text the module does not carry"))?;
            let (bytes, lost) = windows_1252(text);
            Ok(Obj::new().set("bytes", Value::Bytes(bytes)).set("lost", lost as f64).into())
        }
        12 => {
            let name = input.at(0).as_str().ok_or_else(|| to_typescript("a sheet name the module does not carry"))?;
            let rows = cell_rows(input.at(1))?;
            let merges = merges_of(input.at(2))?;
            let time = js::to_uint32(num(input.at(3))?) as u16;
            let date = js::to_uint32(num(input.at(4))?) as u16;
            Ok(Value::Bytes(xlsx_workbook(name, &rows, &merges, time, date)))
        }
        14 => formatted_rows(input.at(0), input.at(1)),
        15 => {
            let name = input.at(0).as_str().ok_or_else(|| to_typescript("a sheet name the module does not carry"))?;
            let time = js::to_uint32(num(input.at(3))?) as u16;
            let date = js::to_uint32(num(input.at(4))?) as u16;
            formatted_workbook(name, input.at(1), input.at(2), time, date)
        }
        _ => Err(format!("no operation {op}")),
    }
}

/// The items of a list as the TypeScript gives it: an array, or a packed number list when it is empty.
fn items(v: &Value) -> Option<Vec<&Value>> {
    match v {
        Value::Arr(items) => Some(items.iter().collect()),
        Value::Nums(n) if n.is_empty() => Some(Vec::new()),
        _ => None,
    }
}

fn num(v: &Value) -> R<f64> {
    v.as_f64().ok_or_else(|| to_typescript("a number the module does not carry"))
}

/// Rows of text cells (delimited, DIF, SYLK), each cell borrowed from the input.
fn text_rows(v: &Value) -> R<Vec<Vec<&str>>> {
    let rows = items(v).ok_or_else(|| to_typescript("rows the module does not carry as a list"))?;
    rows.into_iter()
        .map(|row| {
            let cells = items(row).ok_or_else(|| to_typescript("a row the module does not carry as a list"))?;
            cells
                .into_iter()
                .map(|c| c.as_str().ok_or_else(|| to_typescript("a cell the module does not carry as text")))
                .collect()
        })
        .collect()
}

/// A cell for the workbook: its text, bold and alignment (ExportCell; a plain string is a cell with neither).
struct Cell {
    text: String,
    bold: bool,
    align: Option<String>,
}

fn cell_rows(v: &Value) -> R<Vec<Vec<Cell>>> {
    let rows = items(v).ok_or_else(|| to_typescript("rows the module does not carry as a list"))?;
    rows.into_iter()
        .map(|row| {
            let cells = items(row).ok_or_else(|| to_typescript("a row the module does not carry as a list"))?;
            cells.into_iter().map(cell_of).collect()
        })
        .collect()
}

fn cell_of(v: &Value) -> R<Cell> {
    match v {
        Value::Str(s) => Ok(Cell { text: s.clone(), bold: false, align: None }),
        Value::Obj(_) => {
            let text = v.get("text").as_str().ok_or_else(|| to_typescript("a cell's text the module does not carry"))?.to_string();
            let bold = match v.get("bold") {
                Value::Bool(b) => *b,
                Value::Undefined | Value::Null => false,
                _ => return Err(to_typescript("a cell's bold the module does not carry")),
            };
            let align = match v.get("align") {
                Value::Str(s) if !s.is_empty() => Some(s.clone()),
                Value::Str(_) | Value::Undefined | Value::Null => None,
                _ => return Err(to_typescript("a cell's alignment the module does not carry")),
            };
            Ok(Cell { text, bold, align })
        }
        _ => Err(to_typescript("a cell the module does not carry")),
    }
}

/// A merged range: 0-based, inclusive, top left and bottom right.
struct Merge {
    from: (usize, usize),
    to: (usize, usize),
}

fn merges_of(v: &Value) -> R<Vec<Merge>> {
    let list = items(v).ok_or_else(|| to_typescript("merges the module does not carry as a list"))?;
    let index = |v: &Value| -> R<usize> {
        let n = num(v)?;
        if n >= 0.0 && n.fract() == 0.0 && n < 1e9 {
            Ok(n as usize)
        } else {
            Err(to_typescript("a merge's position the module does not carry"))
        }
    };
    list.into_iter()
        .map(|m| {
            let at = |k: &str| -> R<(usize, usize)> {
                let p = m.get(k);
                Ok((index(p.get("row"))?, index(p.get("col"))?))
            };
            Ok(Merge { from: at("from")?, to: at("to")? })
        })
        .collect()
}

/// The rows up to the last that holds a value, and how many columns the widest of them has.
fn trimmed<T>(rows: &[Vec<T>], is_empty: impl Fn(&T) -> bool) -> (&[Vec<T>], usize) {
    let mut end = rows.len();
    while end > 0 && rows[end - 1].iter().all(&is_empty) {
        end -= 1;
    }
    let kept = &rows[..end];
    let cols = kept.iter().map(|r| r.len()).fold(0, usize::max);
    (kept, cols)
}

/// Whether a byte is a tab or a line break (all ASCII, so a slice cut at one is a character boundary).
fn is_break(b: u8) -> bool {
    b == b'\t' || b == b'\r' || b == b'\n'
}

/// Line breaks and tabs made spaces, each run one space (replace(/[\t\r\n]+/g, " ")), written onto `out`: the text
/// between the runs is copied as it is.
fn push_one_line(out: &mut String, v: &str) {
    let b = v.as_bytes();
    let mut start = 0;
    let mut i = 0;
    while i < b.len() {
        if is_break(b[i]) {
            out.push_str(&v[start..i]);
            out.push(' ');
            while i < b.len() && is_break(b[i]) {
                i += 1;
            }
            start = i;
        } else {
            i += 1;
        }
    }
    out.push_str(&v[start..]);
}

/// The text with each `"` doubled and its line breaks and tabs made spaces, written onto `out` (no quotes around it):
/// one_line(v).replace(/"/g, '""'), in pieces between the characters that change.
fn push_doubled(out: &mut String, v: &str) {
    let b = v.as_bytes();
    let mut start = 0;
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'"' {
            out.push_str(&v[start..i]);
            out.push_str("\"\"");
            i += 1;
            start = i;
        } else if is_break(b[i]) {
            out.push_str(&v[start..i]);
            out.push(' ');
            i += 1;
            while i < b.len() && is_break(b[i]) {
                i += 1;
            }
            start = i;
        } else {
            i += 1;
        }
    }
    out.push_str(&v[start..]);
}

/// The text quoted with its quotes doubled, its line breaks and tabs made spaces, written onto `out`
/// (`"${one_line(v).replace(/"/g, '""')}"`).
fn push_quoted(out: &mut String, v: &str) {
    out.push('"');
    push_doubled(out, v);
    out.push('"');
}

/// A SYLK text value written onto `out`: one line, its semicolons doubled, quoted.
fn push_sylk_text(out: &mut String, v: &str) {
    out.push('"');
    let b = v.as_bytes();
    let mut start = 0;
    let mut i = 0;
    while i < b.len() {
        if b[i] == b';' {
            out.push_str(&v[start..i]);
            out.push_str(";;");
            i += 1;
            start = i;
        } else if is_break(b[i]) {
            out.push_str(&v[start..i]);
            out.push(' ');
            i += 1;
            while i < b.len() && is_break(b[i]) {
                i += 1;
            }
            start = i;
        } else {
            i += 1;
        }
    }
    out.push_str(&v[start..]);
    out.push('"');
}

/// A whole number written onto `out` in decimal, without a format! for it.
fn push_index(out: &mut String, mut n: usize) {
    let mut buf = [0u8; 20];
    let mut i = buf.len();
    loop {
        i -= 1;
        buf[i] = b'0' + (n % 10) as u8;
        n /= 10;
        if n == 0 {
            break;
        }
    }
    out.push_str(std::str::from_utf8(&buf[i..]).unwrap_or(""));
}

/// The rows as delimited text, streamed: each value written straight onto the text (its line breaks and tabs made
/// spaces for tab-delimited text; quoted where it holds the separator, a quote or a line break for CSV).
pub(crate) fn delimited_text(rows: &[Vec<&str>], format: &str) -> String {
    let sep = if format == "tab" {
        "\t"
    } else if format == "comma" {
        ","
    } else {
        ";"
    };
    let tab = format == "tab";
    let sep_byte = sep.as_bytes()[0];
    let (kept, _) = trimmed(rows, |v: &&str| v.is_empty());
    // the text's size as it is before quoting, reserved once (the quoted values grow it a little)
    let size: usize = kept.iter().map(|r| r.iter().map(|c| c.len() + 1).sum::<usize>() + 2).sum();
    let mut out = String::with_capacity(size + size / 8);
    for row in kept {
        for (j, v) in row.iter().enumerate() {
            if j > 0 {
                out.push_str(sep);
            }
            if tab {
                // a tab-delimited value that starts with a quote is quoted too, or the reader takes it as quoted
                if v.starts_with('"') {
                    push_quoted(&mut out, v);
                } else {
                    push_one_line(&mut out, v);
                }
            } else if v.bytes().any(|c| c == sep_byte || c == b'"' || c == b'\r' || c == b'\n') {
                // the separator is one ASCII byte; a quote is doubled and the value quoted
                out.push('"');
                let b = v.as_bytes();
                let mut start = 0;
                for (i, &c) in b.iter().enumerate() {
                    if c == b'"' {
                        out.push_str(&v[start..=i]);
                        out.push('"');
                        start = i + 1;
                    }
                }
                out.push_str(&v[start..]);
                out.push('"');
            } else {
                out.push_str(v);
            }
        }
        out.push_str("\r\n");
    }
    out
}

fn number_text(v: &str) -> String {
    js::num_to_string(js::to_number(js::trim(v)))
}

/// The rows as DIF, streamed (see the TypeScript's difText for the layout).
pub(crate) fn dif_text(rows: &[Vec<&str>], title: &str) -> String {
    let (kept, cols) = trimmed(rows, |v: &&str| v.is_empty());
    let mut out = String::new();
    out.push_str("TABLE\r\n0,1\r\n");
    push_quoted(&mut out, title);
    out.push_str("\r\nVECTORS\r\n0,");
    push_index(&mut out, cols);
    out.push_str("\r\n\"\"\r\nTUPLES\r\n0,");
    push_index(&mut out, kept.len());
    out.push_str("\r\n\"\"\r\nDATA\r\n0,0\r\n\"\"\r\n");
    for row in kept {
        out.push_str("-1,0\r\nBOT\r\n");
        for c in 0..cols {
            let v = row.get(c).copied().unwrap_or("");
            if !v.is_empty() && is_plain_number(v) {
                out.push_str("0,");
                out.push_str(&number_text(v));
                out.push_str("\r\nV\r\n");
            } else {
                out.push_str("1,0\r\n");
                push_quoted(&mut out, v);
                out.push_str("\r\n");
            }
        }
    }
    out.push_str("-1,0\r\nEOD\r\n");
    out
}

/// The rows as SYLK, streamed (see the TypeScript's sylkText).
pub(crate) fn sylk_text(rows: &[Vec<&str>]) -> String {
    let (kept, cols) = trimmed(rows, |v: &&str| v.is_empty());
    let mut out = String::new();
    out.push_str("ID;PRodeo\r\nB;Y");
    push_index(&mut out, kept.len().max(1));
    out.push_str(";X");
    push_index(&mut out, cols.max(1));
    out.push_str("\r\n");
    for (r, row) in kept.iter().enumerate() {
        for (c, v) in row.iter().enumerate() {
            if v.is_empty() {
                continue;
            }
            out.push_str("C;Y");
            push_index(&mut out, r + 1);
            out.push_str(";X");
            push_index(&mut out, c + 1);
            out.push_str(";K");
            if is_plain_number(v) {
                out.push_str(&number_text(v));
            } else {
                push_sylk_text(&mut out, v);
            }
            out.push_str("\r\n");
        }
    }
    out.push_str("E\r\n");
    out
}

/// Windows-1252's characters in 0x80–0x9F, by their byte (write.ts's CP1252_HIGH).
const CP1252_HIGH: [char; 32] = [
    '€', '\u{81}', '‚', 'ƒ', '„', '…', '†', '‡', 'ˆ', '‰', 'Š', '‹', 'Œ', '\u{8d}', 'Ž', '\u{8f}', '\u{90}', '‘', '’', '“', '”', '•', '–', '—', '˜', '™', 'š', '›', 'œ', '\u{9d}', 'ž', 'Ÿ',
];

/// The text in Windows-1252 (write.ts's windows1252): ASCII and U+00A0–U+00FF as their own byte, the characters of
/// CP1252_HIGH (less the five it leaves undefined) as 0x80 and their place, any other character `?` and counted lost.
/// Runs of ASCII are copied whole, eight bytes a step; only a character from U+0100 is looked up in the table.
fn windows_1252(text: &str) -> (Vec<u8>, usize) {
    const HI: u64 = 0x8080_8080_8080_8080;
    let b = text.as_bytes();
    let mut bytes = Vec::with_capacity(b.len());
    let mut lost = 0;
    let mut i = 0;
    while i < b.len() {
        let start = i;
        while i + 8 <= b.len() {
            let mut w = [0u8; 8];
            w.copy_from_slice(&b[i..i + 8]);
            if u64::from_le_bytes(w) & HI != 0 {
                break;
            }
            i += 8;
        }
        while i < b.len() && b[i] < 0x80 {
            i += 1;
        }
        bytes.extend_from_slice(&b[start..i]);
        let Some(ch) = text[i..].chars().next() else { break };
        i += ch.len_utf8();
        let code = ch as u32;
        if (0xa0..=0xff).contains(&code) {
            bytes.push(code as u8);
        } else if let Some(k) = (code >= 0x100).then(|| CP1252_HIGH.iter().position(|&h| h == ch)).flatten() {
            bytes.push(0x80 + k as u8);
        } else {
            // U+0080–U+009F (the five CP1252_HIGH leaves undefined among them) and every other character
            bytes.push(0x3f);
            lost += 1;
        }
    }
    (bytes, lost)
}

/// Text for XML: the control characters XML forbids left out, then the markup characters escaped.
fn xml_text(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    xml_text_into(&mut out, s);
    out
}

/// xml_text onto `out`. The runs of characters that need no change are copied whole (each change is ASCII, or one of
/// U+FFFE and U+FFFF, which are left out).
fn xml_text_into(out: &mut String, s: &str) {
    let b = s.as_bytes();
    let mut from = 0;
    let mut i = 0;
    while i < b.len() {
        let x = b[i];
        // U+FFFE and U+FFFF are EF BF BE and EF BF BF
        let skip = if x == 0xef && i + 2 < b.len() && b[i + 1] == 0xbf && (b[i + 2] == 0xbe || b[i + 2] == 0xbf) {
            3
        } else if x <= 0x08 || x == 0x0b || x == 0x0c || (0x0e..=0x1f).contains(&x) {
            1
        } else {
            0
        };
        let entity = match x {
            b'&' => "&amp;",
            b'<' => "&lt;",
            b'>' => "&gt;",
            b'"' => "&quot;",
            _ => "",
        };
        if skip == 0 && entity.is_empty() {
            i += 1;
            continue;
        }
        out.push_str(&s[from..i]);
        if skip > 0 {
            i += skip;
        } else {
            out.push_str(entity);
            i += 1;
        }
        from = i;
    }
    out.push_str(&s[from..]);
}

/// The column's letters onto `out`: A to Z, then AA, AB and on.
fn push_column(out: &mut String, col: usize) {
    let mut buf = [0u8; 16];
    let mut i = buf.len();
    let mut n = col as u64 + 1;
    while n > 0 {
        i -= 1;
        buf[i] = b'A' + ((n - 1) % 26) as u8;
        n = (n - 1) / 26;
    }
    out.push_str(std::str::from_utf8(&buf[i..]).unwrap_or(""));
}

/// The cell formats used, one per (bold, alignment) pair, in the order first met (index 0 is the default).
#[derive(Default)]
struct Styles {
    list: Vec<(bool, Option<String>)>,
}

impl Styles {
    fn of(&mut self, cell: &Cell) -> usize {
        if !cell.bold && cell.align.is_none() {
            return 0;
        }
        let key = (cell.bold, cell.align.clone());
        match self.list.iter().position(|k| *k == key) {
            Some(i) => i + 1,
            None => {
                self.list.push(key);
                self.list.len()
            }
        }
    }

    fn xml(&self) -> String {
        let mut xfs = vec!["<xf numFmtId=\"0\" fontId=\"0\" fillId=\"0\" borderId=\"0\" xfId=\"0\"/>".to_string()];
        for (bold, align) in &self.list {
            let alignment = align.as_ref().map(|a| format!("<alignment horizontal=\"{a}\"/>")).unwrap_or_default();
            let mut xf = format!("<xf numFmtId=\"0\" fontId=\"{}\" fillId=\"0\" borderId=\"0\" xfId=\"0\"", if *bold { 1 } else { 0 });
            if *bold {
                xf.push_str(" applyFont=\"1\"");
            }
            if align.is_some() {
                xf.push_str(" applyAlignment=\"1\"");
            }
            if alignment.is_empty() {
                xf.push_str("/>");
            } else {
                xf.push_str(&format!(">{alignment}</xf>"));
            }
            xfs.push(xf);
        }
        format!(
            "{XML_HEAD}<styleSheet xmlns=\"{MAIN}\">\
             <fonts count=\"2\"><font><sz val=\"11\"/><name val=\"Calibri\"/></font><font><b/><sz val=\"11\"/><name val=\"Calibri\"/></font></fonts>\
             <fills count=\"2\"><fill><patternFill patternType=\"none\"/></fill><fill><patternFill patternType=\"gray125\"/></fill></fills>\
             <borders count=\"1\"><border><left/><right/><top/><bottom/><diagonal/></border></borders>\
             <cellStyleXfs count=\"1\"><xf numFmtId=\"0\" fontId=\"0\" fillId=\"0\" borderId=\"0\"/></cellStyleXfs>\
             <cellXfs count=\"{}\">{}</cellXfs>\
             <cellStyles count=\"1\"><cellStyle name=\"Normal\" xfId=\"0\" builtinId=\"0\"/></cellStyles>\
             </styleSheet>",
            xfs.len(),
            xfs.concat()
        )
    }
}

/// The sheet's XML: the rows (trailing empty ones left out), empty cells left out, merged ranges after the data. The
/// rows are written straight onto one String (a row with no cell is taken back off it), with no String per cell.
fn sheet_xml(rows: &[Vec<Cell>], merges: &[Merge], styles: &mut Styles) -> String {
    let (kept, _) = trimmed(rows, |c: &Cell| c.text.is_empty());
    let mut widths: Vec<Option<usize>> = Vec::new();
    let mut out = String::new();
    for (r, row) in kept.iter().enumerate() {
        let row_start = out.len();
        out.push_str("<row r=\"");
        push_index(&mut out, r + 1);
        out.push_str("\">");
        let mut any = false;
        for (c, cell) in row.iter().enumerate() {
            let v = cell.text.as_str();
            if v.is_empty() {
                continue;
            }
            any = true;
            let longest = longest_line(v);
            if widths.len() <= c {
                widths.resize(c + 1, None);
            }
            widths[c] = Some(widths[c].unwrap_or(0).max(longest));
            out.push_str("<c r=\"");
            push_column(&mut out, c);
            push_index(&mut out, r + 1);
            out.push('"');
            let s = styles.of(cell);
            if s > 0 {
                out.push_str(" s=\"");
                push_index(&mut out, s);
                out.push('"');
            }
            if is_plain_number(v) {
                out.push_str("><v>");
                js::push_num(&mut out, js::to_number(v));
                out.push_str("</v></c>");
            } else {
                out.push_str(" t=\"inlineStr\"><is><t");
                if starts_or_ends_with_space(v) || v.contains('\n') {
                    out.push_str(" xml:space=\"preserve\"");
                }
                out.push('>');
                xml_text_into(&mut out, v);
                out.push_str("</t></is></c>");
            }
        }
        if any {
            out.push_str("</row>");
        } else {
            out.truncate(row_start);
        }
    }
    let mut cols = String::new();
    for (c, w) in widths.iter().enumerate() {
        if let Some(w) = w {
            let width = 60.min(8.max(w + 2));
            cols.push_str("<col min=\"");
            push_index(&mut cols, c + 1);
            cols.push_str("\" max=\"");
            push_index(&mut cols, c + 1);
            cols.push_str("\" width=\"");
            push_index(&mut cols, width);
            cols.push_str("\" customWidth=\"1\"/>");
        }
    }
    let mut merged = String::new();
    if !merges.is_empty() {
        merged.push_str("<mergeCells count=\"");
        push_index(&mut merged, merges.len());
        merged.push_str("\">");
        for m in merges {
            merged.push_str("<mergeCell ref=\"");
            push_column(&mut merged, m.from.1);
            push_index(&mut merged, m.from.0 + 1);
            merged.push(':');
            push_column(&mut merged, m.to.1);
            push_index(&mut merged, m.to.0 + 1);
            merged.push_str("\"/>");
        }
        merged.push_str("</mergeCells>");
    }
    let mut xml = String::with_capacity(XML_HEAD.len() + MAIN.len() + cols.len() + out.len() + merged.len() + 96);
    xml.push_str(XML_HEAD);
    xml.push_str("<worksheet xmlns=\"");
    xml.push_str(MAIN);
    xml.push_str("\">");
    if !cols.is_empty() {
        xml.push_str("<cols>");
        xml.push_str(&cols);
        xml.push_str("</cols>");
    }
    xml.push_str("<sheetData>");
    xml.push_str(&out);
    xml.push_str("</sheetData>");
    xml.push_str(&merged);
    xml.push_str("</worksheet>");
    xml
}

/// The longest of a value's lines, split as /\r?\n/ splits, in UTF-16 units (l.length).
fn longest_line(v: &str) -> usize {
    // every piece but the last ended at a \n, and loses a \r before it
    let mut longest = 0;
    let mut rest = v;
    while let Some(k) = rest.find('\n') {
        let line = &rest[..k];
        longest = longest.max(js::utf16_len(line.strip_suffix('\r').unwrap_or(line)));
        rest = &rest[k + 1..];
    }
    longest.max(js::utf16_len(rest))
}

/// /^\s|\s$/: the first or the last character is JavaScript whitespace.
fn starts_or_ends_with_space(v: &str) -> bool {
    v.chars().next().is_some_and(js::is_space) || v.chars().next_back().is_some_and(js::is_space)
}

/// The XLSX workbook (xlsxWorkbook's zip): the parts in the TypeScript's order, zipped with the clock's time and date.
fn xlsx_workbook(name: &str, rows: &[Vec<Cell>], merges: &[Merge], time: u16, date: u16) -> Vec<u8> {
    let mut styles = Styles::default();
    // the sheet is written first, so the styles it uses are known when styles.xml is
    let sheet = sheet_xml(rows, merges, &mut styles);
    let files: Vec<(&str, String)> = vec![
        (
            "[Content_Types].xml",
            format!(
                "{XML_HEAD}<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\">\
                 <Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/>\
                 <Default Extension=\"xml\" ContentType=\"application/xml\"/>\
                 <Override PartName=\"/xl/workbook.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml\"/>\
                 <Override PartName=\"/xl/worksheets/sheet1.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml\"/>\
                 <Override PartName=\"/xl/styles.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml\"/>\
                 </Types>"
            ),
        ),
        ("_rels/.rels", format!("{XML_HEAD}<Relationships xmlns=\"{PKG_REL}\"><Relationship Id=\"rId1\" Type=\"{REL}/officeDocument\" Target=\"xl/workbook.xml\"/></Relationships>")),
        (
            "xl/workbook.xml",
            format!("{XML_HEAD}<workbook xmlns=\"{MAIN}\" xmlns:r=\"{REL}\"><sheets><sheet name=\"{}\" sheetId=\"1\" r:id=\"rId1\"/></sheets></workbook>", xml_text(name)),
        ),
        (
            "xl/_rels/workbook.xml.rels",
            format!(
                "{XML_HEAD}<Relationships xmlns=\"{PKG_REL}\">\
                 <Relationship Id=\"rId1\" Type=\"{REL}/worksheet\" Target=\"worksheets/sheet1.xml\"/>\
                 <Relationship Id=\"rId2\" Type=\"{REL}/styles\" Target=\"styles.xml\"/>\
                 </Relationships>"
            ),
        ),
        ("xl/styles.xml", styles.xml()),
        ("xl/worksheets/sheet1.xml", sheet),
    ];
    let parts: Vec<(&str, &[u8])> = files.iter().map(|(path, text)| (*path, text.as_bytes())).collect();
    zip_files(&parts, false, time, date)
}

/// A cell of formattedRows: its text as the rows gave it, or the ExportCell the TypeScript builds for it.
enum Entry {
    Plain(String),
    Fancy { text: String, bold: bool, align: Option<Align> },
}

/// The `align` a formatted cell carries: undefined (the TypeScript sets the key with no value), or a string.
enum Align {
    Undef,
    Str(String),
}

/// JavaScript's truthiness for a bold flag (`c.bold ? ... : ...`), for the values a grid gives it.
fn truthy(v: &Value) -> R<bool> {
    match v {
        Value::Bool(b) => Ok(*b),
        Value::Undefined | Value::Null => Ok(false),
        Value::Num(n) => Ok(!(*n == 0.0 || n.is_nan())),
        Value::Str(s) => Ok(!s.is_empty()),
        _ => Err(to_typescript("a cell's bold the module does not carry")),
    }
}

/// A span as a number: undefined is NaN in the arithmetic, and false in every comparison, as JavaScript has it.
fn span(v: &Value) -> R<f64> {
    match v {
        Value::Num(n) => Ok(*n),
        Value::Undefined => Ok(f64::NAN),
        _ => Err(to_typescript("a span the module does not carry")),
    }
}

/// The index an array holds at `v`: an integer from 0 to len (-0 is 0), else None (`arr[v]` is no element).
fn index_of(v: f64, len: usize) -> Option<usize> {
    if v.is_finite() && v.fract() == 0.0 && v >= 0.0 && v < len as f64 {
        Some(v as usize)
    } else {
        None
    }
}

/// formattedRows(rows, grid) (write.ts): the rows copied, each cell of the grid that is in them given its bold and its
/// alignment where that differs from the general one (numbers right, text left), and each merged range (raw numbers, as
/// the TypeScript has them: from, then to).
fn formatted(rows: &Value, grid: &Value) -> R<(Vec<Vec<Entry>>, Vec<[f64; 4]>)> {
    let row_list = items(rows).ok_or_else(|| to_typescript("rows the module does not carry as a list"))?;
    let mut out: Vec<Vec<Entry>> = Vec::with_capacity(row_list.len().min(1 << 20));
    for row in row_list {
        let cells = items(row).ok_or_else(|| to_typescript("a row the module does not carry as a list"))?;
        let mut copy = Vec::with_capacity(cells.len().min(1 << 20));
        for c in cells {
            let text = c.as_str().ok_or_else(|| to_typescript("a cell the module does not carry as text"))?;
            copy.push(Entry::Plain(text.to_string()));
        }
        out.push(copy);
    }
    let cells = items(grid.get("cells")).ok_or_else(|| to_typescript("cells the module does not carry as a list"))?;
    let mut merges: Vec<[f64; 4]> = Vec::new();
    for c in cells {
        let row = match c.get("row") {
            Value::Num(n) => *n,
            _ => return Err(to_typescript("a cell's row the module does not carry")),
        };
        let col = match c.get("col") {
            Value::Num(n) => *n,
            _ => return Err(to_typescript("a cell's column the module does not carry")),
        };
        // out[c.row] is missing for a row that is not an index: the cell is left out, its merge too
        let Some(r) = index_of(row, out.len()) else {
            continue;
        };
        let len = out[r].len();
        // c.col >= out[c.row].length leaves it out
        if col >= len as f64 {
            continue;
        }
        // a column that is no index would set a property on the row, not a cell: the TypeScript's own result is read
        let Some(k) = index_of(col, len) else {
            return Err(to_typescript("a cell's column the module does not carry as an index"));
        };
        let text = c.get("text").as_str().ok_or_else(|| to_typescript("a cell's text the module does not carry"))?;
        // isPlainNumber(c.text) ? "right" : "left", and c.align !== that
        let general = if is_plain_number(text) { "right" } else { "left" };
        let bold = truthy(c.get("bold"))?;
        let align = match c.get("align") {
            Value::Undefined => Some(Align::Undef),
            Value::Str(s) if s == general => None,
            Value::Str(s) => Some(Align::Str(s.clone())),
            _ => return Err(to_typescript("a cell's alignment the module does not carry")),
        };
        if bold || align.is_some() {
            out[r][k] = Entry::Fancy { text: text.to_string(), bold, align };
        }
        let row_span = span(c.get("rowSpan"))?;
        let col_span = span(c.get("colSpan"))?;
        if row_span > 1.0 || col_span > 1.0 {
            merges.push([row, col, row + row_span - 1.0, col + col_span - 1.0]);
        }
    }
    Ok((out, merges))
}

/// An entry as the TypeScript returns it: its text, or {text, bold?, align?} in that key order.
fn entry_value(e: Entry) -> Value {
    match e {
        Entry::Plain(s) => Value::Str(s),
        Entry::Fancy { text, bold, align } => {
            let mut o = Obj::new().set("text", text);
            if bold {
                o = o.set("bold", true);
            }
            match align {
                None => {}
                Some(Align::Undef) => o = o.set("align", Value::Undefined),
                Some(Align::Str(s)) => o = o.set("align", s),
            }
            o.into()
        }
    }
}

/// operation 14: formattedRows(rows, grid) → { rows, merges }.
fn formatted_rows(rows: &Value, grid: &Value) -> R<Value> {
    let (entries, merges) = formatted(rows, grid)?;
    let rows_out: Vec<Value> = entries.into_iter().map(|row| Value::Arr(row.into_iter().map(entry_value).collect())).collect();
    let merges_out: Vec<Value> = merges
        .iter()
        .map(|m| {
            let from = Obj::new().set("row", m[0]).set("col", m[1]);
            let to = Obj::new().set("row", m[2]).set("col", m[3]);
            Obj::new().set("from", from).set("to", to).into()
        })
        .collect();
    Ok(Obj::new().set("rows", Value::Arr(rows_out)).set("merges", Value::Arr(merges_out)).into())
}

/// The merged ranges as the workbook writer reads them: whole numbers from 0; anything else is the TypeScript's to write.
fn merges_from(list: &[[f64; 4]]) -> R<Vec<Merge>> {
    let index = |n: f64| -> R<usize> {
        if n >= 0.0 && n.fract() == 0.0 && n < 1e9 {
            Ok(n as usize)
        } else {
            Err(to_typescript("a merge's position the module does not carry"))
        }
    };
    list.iter()
        .map(|m| Ok(Merge { from: (index(m[0])?, index(m[1])?), to: (index(m[2])?, index(m[3])?) }))
        .collect()
}

/// An entry as the workbook writer's cell: an empty alignment is no alignment (`!cell.align` in xlsx.ts).
fn entry_cell(e: Entry) -> Cell {
    match e {
        Entry::Plain(text) => Cell { text, bold: false, align: None },
        Entry::Fancy { text, bold, align } => Cell {
            text,
            bold,
            align: match align {
                Some(Align::Str(s)) if !s.is_empty() => Some(s),
                _ => None,
            },
        },
    }
}

/// operation 15: formattedRows then the workbook in one call: formattedWorkbook(name, rows, grid, time, date) → bytes.
fn formatted_workbook(name: &str, rows: &Value, grid: &Value, time: u16, date: u16) -> R<Value> {
    let (entries, merges) = formatted(rows, grid)?;
    let cells: Vec<Vec<Cell>> = entries.into_iter().map(|row| row.into_iter().map(entry_cell).collect()).collect();
    let merges = merges_from(&merges)?;
    Ok(Value::Bytes(xlsx_workbook(name, &cells, &merges, time, date)))
}
