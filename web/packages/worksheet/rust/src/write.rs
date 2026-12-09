//! @rodeo.build/worksheet's writers in Rust (../src/delimited.ts and ../src/xlsx.ts): the delimited text (tab, comma or
//! semicolon), DIF, SYLK, Windows-1252 and the XLSX workbook, step for step, so the bytes and text are the TypeScript's to
//! the bit. The TypeScript keeps the gather: the sheet's name (sheetName), the cells with their bold and alignment
//! (formattedRows), and the zip's clock (the time and date zipFiles would write, from the current moment).
//!
//! Operations: 8 delimitedText(rows, format) → text; 9 difText(rows, title) → text; 10 sylkText(rows) → text;
//! 11 windows1252(text) → { bytes, lost }; 12 xlsxWorkbook(name, rows, merges, time, date) → bytes.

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

/// Rows of text cells (delimited, DIF, SYLK).
fn text_rows(v: &Value) -> R<Vec<Vec<String>>> {
    let rows = items(v).ok_or_else(|| to_typescript("rows the module does not carry as a list"))?;
    rows.into_iter()
        .map(|row| {
            let cells = items(row).ok_or_else(|| to_typescript("a row the module does not carry as a list"))?;
            cells
                .into_iter()
                .map(|c| c.as_str().map(str::to_string).ok_or_else(|| to_typescript("a cell the module does not carry as text")))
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

/// Line breaks and tabs made spaces, each run one space (replace(/[\t\r\n]+/g, " ")).
fn one_line(v: &str) -> String {
    let mut out = String::with_capacity(v.len());
    let mut in_run = false;
    for c in v.chars() {
        if c == '\t' || c == '\r' || c == '\n' {
            if !in_run {
                out.push(' ');
                in_run = true;
            }
        } else {
            out.push(c);
            in_run = false;
        }
    }
    out
}

/// The text quoted, its quotes doubled.
fn quote(v: &str) -> String {
    format!("\"{}\"", one_line(v).replace('"', "\"\""))
}

fn delimited_text(rows: &[Vec<String>], format: &str) -> String {
    let sep = if format == "tab" {
        "\t"
    } else if format == "comma" {
        ","
    } else {
        ";"
    };
    let value = |v: &str| -> String {
        if format == "tab" {
            let one = one_line(v);
            if one.starts_with('"') {
                format!("\"{}\"", one.replace('"', "\"\""))
            } else {
                one
            }
        } else if v.contains(sep) || v.contains(['"', '\r', '\n']) {
            format!("\"{}\"", v.replace('"', "\"\""))
        } else {
            v.to_string()
        }
    };
    let (kept, _) = trimmed(rows, |v: &String| v.is_empty());
    let mut out = String::new();
    for row in kept {
        let cells: Vec<String> = row.iter().map(|v| value(v)).collect();
        out.push_str(&cells.join(sep));
        out.push_str("\r\n");
    }
    out
}

fn number_text(v: &str) -> String {
    js::num_to_string(js::to_number(js::trim(v)))
}

fn dif_text(rows: &[Vec<String>], title: &str) -> String {
    let (kept, cols) = trimmed(rows, |v: &String| v.is_empty());
    let mut out: Vec<String> = vec![
        "TABLE".into(),
        "0,1".into(),
        quote(title),
        "VECTORS".into(),
        format!("0,{cols}"),
        "\"\"".into(),
        "TUPLES".into(),
        format!("0,{}", kept.len()),
        "\"\"".into(),
        "DATA".into(),
        "0,0".into(),
        "\"\"".into(),
    ];
    for row in kept {
        out.push("-1,0".into());
        out.push("BOT".into());
        for c in 0..cols {
            let v = row.get(c).map(String::as_str).unwrap_or("");
            if !v.is_empty() && is_plain_number(v) {
                out.push(format!("0,{}", number_text(v)));
                out.push("V".into());
            } else {
                out.push("1,0".into());
                out.push(quote(v));
            }
        }
    }
    out.push("-1,0".into());
    out.push("EOD".into());
    out.join("\r\n") + "\r\n"
}

fn sylk_text(rows: &[Vec<String>]) -> String {
    let (kept, cols) = trimmed(rows, |v: &String| v.is_empty());
    let mut out: Vec<String> = vec!["ID;PRodeo".into(), format!("B;Y{};X{}", kept.len().max(1), cols.max(1))];
    for (r, row) in kept.iter().enumerate() {
        for (c, v) in row.iter().enumerate() {
            if v.is_empty() {
                continue;
            }
            let value = if is_plain_number(v) {
                number_text(v)
            } else {
                format!("\"{}\"", one_line(v).replace(';', ";;"))
            };
            out.push(format!("C;Y{};X{};K{}", r + 1, c + 1, value));
        }
    }
    out.push("E".into());
    out.join("\r\n") + "\r\n"
}

/// Windows-1252's characters in 0x80–0x9F, by their byte (write.ts's CP1252_HIGH).
const CP1252_HIGH: [char; 32] = [
    '€', '\u{81}', '‚', 'ƒ', '„', '…', '†', '‡', 'ˆ', '‰', 'Š', '‹', 'Œ', '\u{8d}', 'Ž', '\u{8f}', '\u{90}', '‘', '’', '“', '”', '•', '–', '—', '˜', '™', 'š', '›', 'œ', '\u{9d}', 'ž', 'Ÿ',
];

fn windows_1252(text: &str) -> (Vec<u8>, usize) {
    let mut bytes = Vec::with_capacity(text.len());
    let mut lost = 0;
    for ch in text.chars() {
        let code = ch as u32;
        let high = CP1252_HIGH.iter().position(|&h| h == ch).filter(|_| !matches!(ch, '\u{81}' | '\u{8d}' | '\u{8f}' | '\u{90}' | '\u{9d}'));
        if code < 0x80 || (0xa0..=0xff).contains(&code) {
            bytes.push(code as u8);
        } else if let Some(i) = high {
            bytes.push(0x80 + i as u8);
        } else {
            bytes.push(0x3f);
            lost += 1;
        }
    }
    (bytes, lost)
}

/// Text for XML: the control characters XML forbids left out, then the markup characters escaped.
fn xml_text(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        let n = c as u32;
        let forbidden = n <= 0x08 || n == 0x0b || n == 0x0c || (0x0e..=0x1f).contains(&n) || n == 0xfffe || n == 0xffff;
        if forbidden {
            continue;
        }
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            _ => out.push(c),
        }
    }
    out
}

/// The column's letters: A to Z, then AA, AB and on.
fn column_name(col: usize) -> String {
    let mut s = String::new();
    let mut n = col as u64 + 1;
    while n > 0 {
        s.insert(0, (b'A' + ((n - 1) % 26) as u8) as char);
        n = (n - 1) / 26;
    }
    s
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

/// The sheet's XML: the rows (trailing empty ones left out), empty cells left out, merged ranges after the data.
fn sheet_xml(rows: &[Vec<Cell>], merges: &[Merge], styles: &mut Styles) -> String {
    let (kept, _) = trimmed(rows, |c: &Cell| c.text.is_empty());
    let mut widths: Vec<Option<usize>> = Vec::new();
    let mut out = String::new();
    for (r, row) in kept.iter().enumerate() {
        let mut cells = String::new();
        for (c, cell) in row.iter().enumerate() {
            let v = cell.text.as_str();
            if v.is_empty() {
                continue;
            }
            let longest = longest_line(v);
            if widths.len() <= c {
                widths.resize(c + 1, None);
            }
            widths[c] = Some(widths[c].unwrap_or(0).max(longest));
            let reference = format!("{}{}", column_name(c), r + 1);
            let s = styles.of(cell);
            let style = if s > 0 { format!(" s=\"{s}\"") } else { String::new() };
            if is_plain_number(v) {
                cells.push_str(&format!("<c r=\"{reference}\"{style}><v>{}</v></c>", js::num_to_string(js::to_number(v))));
            } else {
                let space = if starts_or_ends_with_space(v) || v.contains('\n') { " xml:space=\"preserve\"" } else { "" };
                cells.push_str(&format!("<c r=\"{reference}\"{style} t=\"inlineStr\"><is><t{space}>{}</t></is></c>", xml_text(v)));
            }
        }
        if !cells.is_empty() {
            out.push_str(&format!("<row r=\"{}\">{cells}</row>", r + 1));
        }
    }
    let mut cols = String::new();
    for (c, w) in widths.iter().enumerate() {
        if let Some(w) = w {
            let width = 60.min(8.max(w + 2));
            cols.push_str(&format!("<col min=\"{0}\" max=\"{0}\" width=\"{width}\" customWidth=\"1\"/>", c + 1));
        }
    }
    let merged = if merges.is_empty() {
        String::new()
    } else {
        let list: String = merges
            .iter()
            .map(|m| format!("<mergeCell ref=\"{}{}:{}{}\"/>", column_name(m.from.1), m.from.0 + 1, column_name(m.to.1), m.to.0 + 1))
            .collect();
        format!("<mergeCells count=\"{}\">{list}</mergeCells>", merges.len())
    };
    let cols_xml = if cols.is_empty() { String::new() } else { format!("<cols>{cols}</cols>") };
    format!("{XML_HEAD}<worksheet xmlns=\"{MAIN}\">{cols_xml}<sheetData>{out}</sheetData>{merged}</worksheet>")
}

/// The longest of a value's lines, split as /\r?\n/ splits, in UTF-16 units (l.length).
fn longest_line(v: &str) -> usize {
    let pieces: Vec<&str> = v.split('\n').collect();
    let last = pieces.len() - 1;
    pieces
        .iter()
        .enumerate()
        .map(|(i, p)| {
            let line = if i < last { p.strip_suffix('\r').unwrap_or(p) } else { p };
            js::utf16_len(line)
        })
        .fold(0, usize::max)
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
