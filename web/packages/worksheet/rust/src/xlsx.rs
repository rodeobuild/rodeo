//! readXlsx (read.ts's Excel workbook reader) step for step: the workbook's relationships, shared strings, styles
//! (bold, alignment, the date formats), each sheet's cells, merges and widths, and the dates as text.

use std::collections::HashMap;

use rodeo_codecs::unzip::{unzip, Zip};
use rodeo_format::{js, Obj, Value};

use crate::read::{cell_value, width_points, widths_value, Val};
use crate::scan::{attrs, elements, item_text, unescape, Attrs};

/// Excel's last column and row: a cell or row past them is no real file's, so it is left out.
const MAX_COLUMNS: f64 = 16384.0;
const MAX_ROWS: f64 = 1048576.0;

/// Number(s) of an attribute that may be missing: undefined is NaN.
fn num_undef(s: Option<&str>) -> f64 {
    match s {
        Some(s) => js::to_number(s),
        None => f64::NAN,
    }
}

/// Number(s ?? default): a missing attribute reads as the default.
fn num_or(s: Option<&str>, default: f64) -> f64 {
    match s {
        Some(s) => js::to_number(s),
        None => default,
    }
}

/// /^(1|true)$/ on an attribute.
fn one_or_true(s: Option<&str>) -> bool {
    matches!(s, Some("1") | Some("true"))
}

/// A style of the workbook's cellXfs.
struct Style {
    bold: bool,
    align: Option<&'static str>,
    date: bool,
}

/// One sheet as read.
pub struct Sheet {
    name: String,
    rows: Vec<Vec<Value>>,
    widths: Vec<Option<f64>>,
    uncalculated: u64,
    hidden_rows: u64,
    merges: Vec<[f64; 4]>,
    hidden: bool,
}

/// The zip's files by name, read as read.ts's text() reads them: UTF-8 with a byte order mark dropped, None when the
/// file is not there.
struct Files<'a> {
    zip: &'a Zip<'a>,
    index: HashMap<String, usize>,
}

impl<'a> Files<'a> {
    fn new(zip: &'a Zip<'a>) -> Files<'a> {
        let index = zip.names().into_iter().enumerate().map(|(i, n)| (n.to_string(), i)).collect();
        Files { zip, index }
    }

    fn text(&self, path: &str) -> Result<Option<String>, String> {
        match self.index.get(path) {
            Some(&i) => Ok(Some(js::decode_utf8(&self.zip.read_at(i)?))),
            None => Ok(None),
        }
    }

    fn text_or_empty(&self, path: &str) -> Result<String, String> {
        Ok(self.text(path)?.unwrap_or_default())
    }
}

/// normalise(path): the parts joined, `.` and empty parts dropped, each `..` taking one back.
fn normalise(path: &str) -> String {
    let mut out: Vec<&str> = Vec::new();
    for part in path.split('/') {
        if part == ".." {
            out.pop();
        } else if part != "." && !part.is_empty() {
            out.push(part);
        }
    }
    out.join("/")
}

/// The folder of a path, with its slash ("" for none).
fn folder_of(path: &str) -> &str {
    match path.rfind('/') {
        Some(p) => &path[..p + 1],
        None => "",
    }
}

/// A part's relationships: each Id to the part it names, resolved against the part's folder.
fn rels_of(files: &Files, path: &str) -> Result<HashMap<String, String>, String> {
    let dir = folder_of(path);
    let rels = files.text_or_empty(&format!("{dir}_rels/{}.rels", &path[dir.len()..]))?;
    let mut out = HashMap::new();
    for r in elements(&rels, "Relationship") {
        let a = attrs(r.tag);
        let (Some(id), Some(target)) = (a.get("Id"), a.get("Target")) else { continue };
        if id.is_empty() || target.is_empty() {
            continue;
        }
        let resolved = match target.strip_prefix('/') {
            Some(t) => t.to_string(),
            None => normalise(&format!("{dir}{target}")),
        };
        out.insert(id.to_string(), resolved);
    }
    Ok(out)
}

/// Excel's built-in date and time formats.
const DATE_FORMATS: [f64; 12] = [14.0, 15.0, 16.0, 17.0, 18.0, 19.0, 20.0, 21.0, 22.0, 45.0, 46.0, 47.0];

/// The number format code without quoted text, bracketed parts and escaped characters
/// (code.replace(/"[^"]*"|\[[^\]]*\]|\\./g, "")).
fn strip_code(code: &str) -> String {
    let b = code.as_bytes();
    let mut out = String::new();
    let mut last = 0;
    let mut i = 0;
    while i < b.len() {
        let end = match b[i] {
            b'"' => b[i + 1..].iter().position(|&c| c == b'"').map(|o| i + 1 + o + 1),
            b'[' => b[i + 1..].iter().position(|&c| c == b']').map(|o| i + 1 + o + 1),
            b'\\' => {
                let rest = &code[i + 1..];
                match rest.chars().next() {
                    Some(c) if !matches!(c, '\n' | '\r' | '\u{2028}' | '\u{2029}') => Some(i + 1 + c.len_utf8()),
                    _ => None,
                }
            }
            _ => None,
        };
        match end {
            Some(e) => {
                out.push_str(&code[last..i]);
                last = e;
                i = e;
            }
            None => i += 1,
        }
    }
    out.push_str(&code[last..]);
    out
}

/// isDateCode(code): a d, m, y, h or s outside quotes and brackets, and something other than digit marks.
fn is_date_code(code: &str) -> bool {
    let bare = strip_code(code);
    let has_letter = bare.bytes().any(|c| b"dmyhsDMYHS".contains(&c));
    let only_marks = bare.chars().all(|c| matches!(c, '#' | '0' | '.' | ',' | '%') || js::is_space(c));
    has_letter && !only_marks
}

/// The days from 1970-01-01 to a date (proleptic Gregorian), and back.
fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + doe - 719468
}

fn civil_from_days(z: i64) -> (i64, i64, i64) {
    let z = z + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (if m <= 2 { y + 1 } else { y }, m, d)
}

/// The milliseconds at a date's midnight UTC.
fn ms_of(y: i64, m: i64, d: i64) -> f64 {
    (days_from_civil(y, m, d) * 86_400_000) as f64
}

/// A time of day (ms within a day, inclusive of 86,400,000): "14:30", or "14:30:15" with seconds.
fn time_text(ms: f64) -> String {
    let t = ms as i64;
    let h = (t / 3_600_000) % 24;
    let m = (t / 60_000) % 60;
    let s = (t / 1000) % 60;
    if s != 0 {
        format!("{h:02}:{m:02}:{s:02}")
    } else {
        format!("{h:02}:{m:02}")
    }
}

/// dateText(serial, date1904): a date serial as "2026-11-01", "2026-11-01 14:30" or "14:30:15". The 1900 system counts
/// 1900-02-29 as serial 60; from 61 on it counts from 1899-12-30. An invalid date reads "NaN-NaN-NaN", as JavaScript's
/// Date gives.
fn date_text(serial: f64, date1904: bool) -> String {
    let whole = serial.floor();
    let fraction = js::round((serial - whole) * 86_400_000.0);
    if serial >= 0.0 && serial < 1.0 {
        return time_text(fraction);
    }
    let base = if date1904 {
        ms_of(1904, 1, 1)
    } else if whole < 60.0 {
        ms_of(1899, 12, 31)
    } else {
        ms_of(1899, 12, 30)
    };
    let t = base + whole * 86_400_000.0;
    let day = if t.is_nan() || t.abs() > 8.64e15 {
        "NaN-NaN-NaN".to_string()
    } else {
        let (y, m, d) = civil_from_days((t / 86_400_000.0).floor() as i64);
        format!("{y}-{m:02}-{d:02}")
    };
    let shown = if !date1904 && whole == 60.0 { "1900-02-29".to_string() } else { day };
    if fraction == 0.0 {
        shown
    } else {
        format!("{shown} {}", time_text(fraction))
    }
}

/// refOf(ref): the 0-based column and the 1-based row of a reference such as "AB12", per /^([A-Z]+)(\d+)$/i.
fn ref_of(s: &str) -> Option<(f64, f64)> {
    let b = s.as_bytes();
    let letters = b.iter().take_while(|c| c.is_ascii_alphabetic()).count();
    if letters == 0 {
        return None;
    }
    let digits = &b[letters..];
    if digits.is_empty() || !digits.iter().all(u8::is_ascii_digit) {
        return None;
    }
    let mut col = 0.0;
    for &c in &b[..letters] {
        col = col * 26.0 + (c.to_ascii_uppercase() - 64) as f64;
    }
    Some((col - 1.0, js::to_number(&s[letters..])))
}

/// styles[n] for a number n, as JavaScript indexes an array.
fn style_at(styles: &[Style], n: f64) -> Option<&Style> {
    js::index_of(n, styles.len()).map(|i| &styles[i])
}

/// The workbook's styles: each cellXfs entry's bold, alignment and whether it shows a date.
fn read_styles(xml: &str) -> Vec<Style> {
    let mut codes: HashMap<u64, String> = HashMap::new();
    for f in elements(xml, "numFmt") {
        let a = attrs(f.tag);
        codes.insert(js::map_key(num_undef(a.get("numFmtId"))), a.get("formatCode").unwrap_or("").to_string());
    }
    let fonts_xml = elements(xml, "fonts").next().map(|e| e.body).unwrap_or("");
    let bold: Vec<bool> = elements(fonts_xml, "font")
        .map(|f| {
            elements(f.body, "b").any(|b| {
                let val = attrs(b.tag).get("val").map(str::to_string);
                !matches!(val.as_deref(), Some("0") | Some("false"))
            })
        })
        .collect();
    let xfs_xml = elements(xml, "cellXfs").next().map(|e| e.body).unwrap_or("");
    let mut styles = Vec::new();
    for xf in elements(xfs_xml, "xf") {
        let a = attrs(xf.tag);
        let fmt = num_or(a.get("numFmtId"), 0.0);
        let align_tag = elements(xf.body, "alignment").next().map(|e| e.tag);
        let horizontal = align_tag.and_then(|t| attrs(t).get("horizontal").map(str::to_string));
        let align = match horizontal.as_deref() {
            Some("left") => Some("left"),
            Some("right") => Some("right"),
            Some("center") | Some("centerContinuous") => Some("center"),
            _ => None,
        };
        let date = DATE_FORMATS.contains(&fmt)
            || codes.get(&js::map_key(fmt)).is_some_and(|code| is_date_code(code));
        let bold_here = js::at(&bold, num_or(a.get("fontId"), 0.0)).unwrap_or(false);
        styles.push(Style { bold: bold_here, align, date });
    }
    styles
}

/// One sheet's cells, widths and merges (readSheet).
fn read_sheet(name: String, xml: &str, shared: &[String], styles: &[Style], date1904: bool) -> Sheet {
    let mut widths: Vec<Option<f64>> = Vec::new();
    let cols_xml = elements(xml, "cols").next().map(|e| e.body).unwrap_or("");
    for c in elements(cols_xml, "col") {
        let a = attrs(c.tag);
        let w = num_undef(a.get("width"));
        if !w.is_finite() {
            continue;
        }
        let pts = if one_or_true(a.get("hidden")) { None } else { Some(width_points(w)) };
        // a run of columns, kept to the first few thousand; whole columns only
        let last = js::min(num_undef(a.get("max")), 4096.0);
        let mut i = js::max(num_undef(a.get("min")), 1.0);
        while i <= last {
            if i.trunc() == i {
                let idx = i as usize - 1;
                if widths.len() <= idx {
                    widths.resize(idx + 1, None);
                }
                widths[idx] = pts;
            }
            i += 1.0;
        }
    }

    let mut rows: Vec<Vec<Value>> = Vec::new();
    let data = elements(xml, "sheetData").next().map(|e| e.body).unwrap_or("");
    let mut r = 0.0f64;
    let mut uncalculated = 0u64;
    let mut hidden_rows = 0u64;
    for row in elements(data, "row") {
        let ra = attrs(row.tag);
        r = match ra.get("r") {
            Some(s) if !s.is_empty() => js::to_number(s),
            _ => r + 1.0,
        };
        if one_or_true(ra.get("hidden")) {
            hidden_rows += 1;
        }
        let mut line: Vec<Value> = Vec::new();
        let mut c = -1.0f64;
        for cell in elements(row.body, "c") {
            let a = attrs(cell.tag);
            let col = match a.get("r") {
                Some(s) if !s.is_empty() => ref_of(s).map(|(col, _)| col),
                _ => None,
            };
            c = col.unwrap_or(c + 1.0);
            let style = style_at(styles, num_or(a.get("s"), 0.0));
            let raw: Option<String> = elements(cell.body, "v").next().map(|v| unescape(v.body).into_owned());
            let value: Option<Val> = match a.get("t") {
                Some("s") => raw.as_ref().map(|raw| {
                    let i = js::index_of(js::to_number(raw), shared.len());
                    Val::Str(i.map(|i| shared[i].clone()).unwrap_or_default())
                }),
                Some("inlineStr") => {
                    let body = elements(cell.body, "is").next().map(|e| e.body).unwrap_or("");
                    Some(Val::Str(item_text(body)))
                }
                Some("str") | Some("e") | Some("d") => raw.clone().map(Val::Str),
                Some("b") => raw.as_ref().map(|raw| Val::Str(if raw == "1" { "TRUE" } else { "FALSE" }.to_string())),
                _ => match raw.as_deref() {
                    Some(raw) if !raw.is_empty() => {
                        let n = js::to_number(raw);
                        if !n.is_finite() {
                            Some(Val::Str(raw.to_string()))
                        } else if style.is_some_and(|s| s.date) {
                            Some(Val::Str(date_text(n, date1904)))
                        } else {
                            Some(Val::Num(n))
                        }
                    }
                    _ => None,
                },
            };
            let empty = match &value {
                None => true,
                Some(Val::Str(s)) => s.is_empty(),
                Some(Val::Num(_)) => false,
            };
            if empty {
                if raw.as_deref().is_none_or(str::is_empty) && elements(cell.body, "f").next().is_some() {
                    uncalculated += 1;
                }
                continue;
            }
            // a column past Excel's last is left out
            if c >= MAX_COLUMNS {
                continue;
            }
            let mut fmt: Vec<(&'static str, Value)> = Vec::new();
            if let Some(s) = style {
                if s.bold {
                    fmt.push(("bold", Value::Bool(true)));
                }
                if let Some(al) = s.align {
                    fmt.push(("align", Value::Str(al.to_string())));
                }
            }
            let built = cell_value(value.unwrap_or(Val::Str(String::new())), &fmt);
            let idx = c as usize;
            while line.len() < idx {
                line.push(Value::Null);
            }
            if idx < line.len() {
                line[idx] = built;
            } else {
                line.push(built);
            }
        }
        if line.is_empty() {
            continue;
        }
        // a row number that is no whole row of the sheet is left out
        if !(r.trunc() == r && r >= 1.0 && r <= MAX_ROWS) {
            continue;
        }
        while (rows.len() as f64) < r - 1.0 {
            rows.push(Vec::new());
        }
        let idx = r as usize - 1;
        if idx < rows.len() {
            rows[idx] = line;
        } else {
            rows.push(line);
        }
    }

    let mut merges: Vec<[f64; 4]> = Vec::new();
    for m in elements(xml, "mergeCell") {
        let rf = attrs(m.tag).get("ref").unwrap_or("").to_string();
        let mut parts = rf.split(':');
        let from = parts.next().unwrap_or("");
        let to = parts.next().unwrap_or(from);
        let Some((ac, ar)) = ref_of(from) else { continue };
        let Some((bc, br)) = ref_of(to) else { continue };
        merges.push([ar - 1.0, ac, br - 1.0, bc]);
    }
    Sheet { name, rows, widths, uncalculated, hidden_rows, merges, hidden: false }
}

/// An Excel workbook's sheets, each with its values as last calculated (readXlsx).
pub fn read_xlsx(bytes: &[u8]) -> Result<Vec<Sheet>, String> {
    let zip = unzip(bytes)?;
    let files = Files::new(&zip);
    let root = files.text_or_empty("_rels/.rels")?;
    let mut main_target: Option<String> = None;
    for r in elements(&root, "Relationship") {
        let a = attrs(r.tag);
        if a.get("Type").unwrap_or("").ends_with("/officeDocument") {
            main_target = a.get("Target").map(str::to_string);
            break;
        }
    }
    let book_path = match main_target {
        Some(t) if !t.is_empty() => normalise(t.strip_prefix('/').unwrap_or(&t)),
        _ => "xl/workbook.xml".to_string(),
    };
    let Some(book) = files.text(&book_path)? else {
        return Err("this workbook has no workbook part: is it an .xlsx file?".to_string());
    };
    let rels = rels_of(&files, &book_path)?;
    let date1904 = elements(&book, "workbookPr").any(|w| one_or_true(attrs(w.tag).get("date1904")));
    let dir = folder_of(&book_path).to_string();
    let rel_of_type = |kind: &str| -> Result<Option<String>, String> {
        let book_rels = files.text_or_empty(&format!("{dir}_rels/{}.rels", &book_path[dir.len()..]))?;
        for r in elements(&book_rels, "Relationship") {
            let a = attrs(r.tag);
            if a.get("Type").unwrap_or("").ends_with(&format!("/{kind}")) {
                return Ok(match a.get("Target") {
                    Some(t) if !t.is_empty() => Some(match t.strip_prefix('/') {
                        Some(s) => s.to_string(),
                        None => normalise(&format!("{dir}{t}")),
                    }),
                    _ => None,
                });
            }
        }
        Ok(None)
    };

    let shared: Vec<String> = match rel_of_type("sharedStrings")? {
        Some(p) => {
            let xml = files.text_or_empty(&p)?;
            elements(&xml, "si").map(|si| item_text(si.body)).collect()
        }
        None => Vec::new(),
    };

    let styles: Vec<Style> = match rel_of_type("styles")? {
        Some(p) => {
            let xml = files.text_or_empty(&p)?;
            if xml.is_empty() {
                Vec::new()
            } else {
                read_styles(&xml)
            }
        }
        None => Vec::new(),
    };

    let mut sheets: Vec<Sheet> = Vec::new();
    for s in elements(&book, "sheet") {
        let a: Attrs = attrs(s.tag);
        let path = a.get("id").filter(|id| !id.is_empty()).and_then(|id| rels.get(id)).filter(|p| !p.is_empty());
        let Some(path) = path else { continue };
        let Some(xml) = files.text(path)? else { continue };
        let name = match a.get("name") {
            Some(n) if !n.is_empty() => n.to_string(),
            _ => format!("Sheet{}", sheets.len() + 1),
        };
        let mut sheet = read_sheet(name, &xml, &shared, &styles, date1904);
        if matches!(a.get("state"), Some("hidden") | Some("veryHidden")) {
            sheet.hidden = true;
        }
        sheets.push(sheet);
    }
    if sheets.is_empty() {
        return Err("this workbook has no worksheets".to_string());
    }
    Ok(sheets)
}

/// The sheets as the operation returns them: plain objects with the keys read.ts sets, in its order.
fn sheet_value(s: Sheet) -> Value {
    let pos = |row: f64, col: f64| Obj::new().set("row", row).set("col", col);
    let merges = if s.merges.is_empty() {
        None
    } else {
        Some(Value::Arr(
            s.merges
                .iter()
                .map(|m| Obj::new().set("from", pos(m[0], m[1])).set("to", pos(m[2], m[3])).into())
                .collect(),
        ))
    };
    Obj::new()
        .set("name", s.name)
        .set("rows", Value::Arr(s.rows.into_iter().map(Value::Arr).collect()))
        .set("widths", widths_value(&s.widths))
        .set_opt("uncalculated", (s.uncalculated > 0).then_some(s.uncalculated as f64))
        .set_opt("hiddenRows", (s.hidden_rows > 0).then_some(s.hidden_rows as f64))
        .set_opt("merges", merges)
        .set_opt("hidden", s.hidden.then_some(true))
        .into()
}

/// readXlsx as the operation returns it: the array of sheets.
pub fn read_xlsx_value(bytes: &[u8]) -> Result<Value, String> {
    Ok(Value::Arr(read_xlsx(bytes)?.into_iter().map(sheet_value).collect()))
}
