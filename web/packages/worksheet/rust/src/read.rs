//! read.ts step for step: cellOf, decodeText, windows1252Text, csvSeparator, parseDelimited, parseDif, readSylk and
//! readWorksheetFile (the workbook is in xlsx.rs). A cell is a Value: an object {value, bold?, align?} or null.

use rodeo_format::{js, text, Obj, Value};

use crate::jsx::decode_utf8_fatal;

/// A cell's value: text or a number.
pub enum Val {
    Str(String),
    Num(f64),
}

impl From<Val> for Value {
    fn from(v: Val) -> Value {
        match v {
            Val::Str(s) => Value::Str(s),
            Val::Num(n) => Value::Num(n),
        }
    }
}

/// An ImportedCell as an object: its value, then its format keys in the order given.
pub fn cell_obj(v: Val, fmt: &[(&'static str, Value)]) -> Value {
    let mut o = Obj::new().set("value", v);
    for (k, x) in fmt {
        o.put(k, x.clone());
    }
    o.into()
}

/// `[0-9]` for \d.
fn has_digit(t: &str) -> bool {
    t.bytes().any(|c| c.is_ascii_digit())
}

/// PLAIN_NUMBER: ^[-+]?(0|[1-9]\d*)?(\.\d+)?(e[-+]?\d+)?$ (case-insensitive). The pattern is deterministic: the integer
/// part is "0", or a run of digits from 1 to 9, and what follows is a fraction, an exponent, or the end.
fn plain_number_shape(t: &str) -> bool {
    let b = t.as_bytes();
    let mut i = 0;
    if i < b.len() && (b[i] == b'-' || b[i] == b'+') {
        i += 1;
    }
    if i < b.len() && b[i] == b'0' {
        i += 1;
    } else if i < b.len() && (b'1'..=b'9').contains(&b[i]) {
        while i < b.len() && b[i].is_ascii_digit() {
            i += 1;
        }
    }
    if i < b.len() && b[i] == b'.' {
        let start = i + 1;
        let mut j = start;
        while j < b.len() && b[j].is_ascii_digit() {
            j += 1;
        }
        if j == start {
            return false;
        }
        i = j;
    }
    if i < b.len() && (b[i] == b'e' || b[i] == b'E') {
        let mut j = i + 1;
        if j < b.len() && (b[j] == b'-' || b[j] == b'+') {
            j += 1;
        }
        let start = j;
        while j < b.len() && b[j].is_ascii_digit() {
            j += 1;
        }
        if j == start {
            return false;
        }
        i = j;
    }
    i == b.len()
}

/// isPlainNumber(v): a plain number (see PLAIN_NUMBER) that is finite and keeps at most 15 significant digits.
pub fn is_plain_number(v: &str) -> bool {
    plain_number(v).is_some()
}

/// String.prototype.trim, without looking at the text when its first and last bytes are ASCII and not white space
/// (most cells): a JavaScript white space is ASCII (tab to carriage return, space) or not ASCII at all.
fn trim_quick(v: &str) -> &str {
    let b = v.as_bytes();
    match (b.first(), b.last()) {
        (Some(&f), Some(&l)) if f < 0x80 && l < 0x80 && !matches!(f, 9..=13 | b' ') && !matches!(l, 9..=13 | b' ') => v,
        _ => js::trim(v),
    }
}

/// The number a cell's text stands for when isPlainNumber(text) holds (Number(text.trim()), which cellOf gives),
/// in one pass over it: PLAIN_NUMBER's shape (plain_number_shape), a digit in it, at most 15 significant digits (the
/// mantissa's, its point and leading zeros left out), then the parse, finite. A text of that shape is a decimal
/// JavaScript's Number and Rust's parse both round correctly, to the same double.
pub fn plain_number(v: &str) -> Option<f64> {
    let t = trim_quick(v);
    let b = t.as_bytes();
    if !plain_number_shape(t) {
        return None;
    }
    // the mantissa: up to an exponent's e
    let end = b.iter().position(|&c| c == b'e' || c == b'E').unwrap_or(b.len());
    let mut significant = 0usize;
    let mut leading = true;
    for &c in &b[..end] {
        if c.is_ascii_digit() {
            if leading && c == b'0' {
                continue;
            }
            leading = false;
            significant += 1;
        }
    }
    if significant > 15 || !has_digit(t) {
        return None;
    }
    // ".5" and "+.5" are Number's; the shape has a digit before the point or after it
    let x: f64 = t.parse().ok()?;
    x.is_finite().then_some(x)
}

/// A cell with no format, in the compact form the sheets carry (index.ts makes it {value}): a plain number, a text, or
/// null for an empty text. A text cell that is empty is no cell of this form: it is the object {value: ""}, which
/// `Value::Str("")` stands for after the expansion.
pub fn cell_compact(text: &str) -> Value {
    if text.is_empty() {
        return Value::Null;
    }
    if let Some(x) = plain_number(text) {
        return Value::Num(x);
    }
    Value::Str(text.to_string())
}

/// cell_compact for a text the caller gives up: no copy of it.
pub fn cell_compact_owned(text: String) -> Value {
    if text.is_empty() {
        return Value::Null;
    }
    if let Some(x) = plain_number(&text) {
        return Value::Num(x);
    }
    Value::Str(text)
}

/// A cell as the object cellOf returns it: {value}, or null when the text is empty.
pub fn cell_of(text: &str) -> Option<Value> {
    if text.is_empty() {
        return None;
    }
    Some(cell_obj(Val::from_text(text), &[]))
}

impl Val {
    /// The value of a text cell's text: a plain number, else the text.
    pub fn from_text(text: &str) -> Val {
        if let Some(x) = plain_number(text) {
            Val::Num(x)
        } else {
            Val::Str(text.to_string())
        }
    }
}

/// A cell with a format, or without one: the compact form when there is none.
pub fn cell_value(v: Val, fmt: &[(&'static str, Value)]) -> Value {
    if fmt.is_empty() {
        return v.into();
    }
    cell_obj(v, fmt)
}

/// decodeText(bytes): UTF-16 when a byte order mark says so (the mark is dropped by the decoder over the rest), else
/// UTF-8 with one byte order mark dropped (the decoder's, and one more by the replace), else Windows-1252.
pub fn decode_text(bytes: &[u8]) -> String {
    if bytes.len() >= 2 && bytes[0] == 0xff && bytes[1] == 0xfe {
        return js::decode_utf16(&bytes[2..], false);
    }
    if bytes.len() >= 2 && bytes[0] == 0xfe && bytes[1] == 0xff {
        return js::decode_utf16(&bytes[2..], true);
    }
    match decode_utf8_fatal(bytes) {
        Some(s) => s.strip_prefix('\u{feff}').unwrap_or(s.as_str()).to_string(),
        None => text::decode_latin1(bytes),
    }
}

/// csvSeparator(text): semicolons when the first line has more of them than commas, outside quotes.
pub fn csv_separator(t: &str) -> &'static str {
    let mut commas = 0u64;
    let mut semis = 0u64;
    let mut quoted = false;
    for ch in t.chars() {
        if ch == '"' {
            quoted = !quoted;
        } else if !quoted && (ch == '\n' || ch == '\r') {
            break;
        } else if !quoted && ch == ',' {
            commas += 1;
        } else if !quoted && ch == ';' {
            semis += 1;
        }
    }
    if semis > commas {
        ";"
    } else {
        ","
    }
}

/// The separator as a single character, when JavaScript's `ch === sep` can match one (a BMP character).
pub(crate) fn single_unit(sep: &str) -> Option<char> {
    let mut it = sep.chars();
    match (it.next(), it.next()) {
        (Some(c), None) if (c as u32) < 0x10000 => Some(c),
        _ => None,
    }
}

/// parseDelimited(text, sep): the rows; a quoted value holds separators, line breaks and doubled quotes.
pub fn parse_delimited(t: &str, sep: &str) -> Vec<Vec<String>> {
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
    let mut rows: Vec<Vec<String>> = Vec::new();
    let mut row: Vec<String> = Vec::new();
    let mut value = String::new();
    let mut i = 0;
    while i < n {
        let ch = t[i..].chars().next().unwrap_or('\0');
        let clen = ch.len_utf8();
        if ch == '"' && value.is_empty() {
            i += 1;
            loop {
                match b[i.min(n)..].iter().position(|&c| c == b'"') {
                    None => {
                        value.push_str(&t[i..]);
                        i = n;
                        break;
                    }
                    Some(o) => {
                        let q = i + o;
                        value.push_str(&t[i..q]);
                        i = q + 1;
                        if i < n && b[i] == b'"' {
                            value.push('"');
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
            row.push(std::mem::take(&mut value));
            i += clen;
        } else if ch == '\r' || ch == '\n' {
            row.push(std::mem::take(&mut value));
            rows.push(std::mem::take(&mut row));
            i += if ch == '\r' && i + 1 < n && b[i + 1] == b'\n' { 2 } else { 1 };
        } else {
            // the search starts after the character taken, which is never a stop, so it always moves on
            let from = i + clen;
            let end = b[from.min(n)..].iter().position(|c| stop.contains(c)).map(|o| from + o).unwrap_or(n);
            value.push_str(&t[i..end]);
            i = end;
        }
    }
    if !value.is_empty() || !row.is_empty() {
        row.push(value);
        rows.push(row);
    }
    rows
}

/// parseDelimited as the operation returns it: arrays of text.
pub fn parse_delimited_value(t: &str, sep: &str) -> Value {
    Value::Arr(
        parse_delimited(t, sep)
            .into_iter()
            .map(|r| Value::Arr(r.into_iter().map(Value::Str).collect()))
            .collect(),
    )
}

/// The text of a DIF value: the quotes around it and each doubled quote.
fn unquote(s: &str) -> String {
    let t = js::trim(s);
    if t.len() >= 2 && t.starts_with('"') && t.ends_with('"') {
        t[1..t.len() - 1].replace("\"\"", "\"")
    } else {
        t.to_string()
    }
}

/// JavaScript's message for reading `trim` of undefined, which the TypeScript throws where a DIF value has no number.
const UNDEFINED_TRIM: &str = "Cannot read properties of undefined (reading 'trim')";

/// parseDif(text): the rows of a DIF file's DATA section.
pub fn parse_dif(t: &str) -> Result<Vec<Vec<Value>>, String> {
    let lines = js::split_lines(t);
    let mut i = lines
        .iter()
        .position(|l| js::trim(l) == "DATA")
        .ok_or_else(|| "this isn't a DIF file: it has no DATA section".to_string())?;
    i += 3;
    let mut rows: Vec<Vec<Value>> = Vec::new();
    let mut row: Option<usize> = None;
    while i + 1 < lines.len() {
        let mut parts = lines[i].split(',');
        let kind = parts.next().unwrap_or("");
        let num = parts.next();
        let str_ = lines[i + 1];
        i += 2;
        let k = js::to_number(kind);
        if k == -1.0 {
            if js::trim(str_) == "EOD" {
                break;
            }
            if js::trim(str_) == "BOT" {
                rows.push(Vec::new());
                row = Some(rows.len() - 1);
            }
            continue;
        }
        let Some(ri) = row else { continue };
        if k == 0.0 {
            let flag = js::trim(str_);
            if flag == "V" {
                let nm = num.ok_or_else(|| UNDEFINED_TRIM.to_string())?;
                rows[ri].push(cell_compact(js::trim(nm)));
            } else if flag == "TRUE" || flag == "FALSE" {
                rows[ri].push(Value::Str(flag.to_string()));
            } else {
                rows[ri].push(Value::Null);
            }
        } else if k == 1.0 {
            rows[ri].push(cell_compact_owned(unquote(str_)));
        }
    }
    Ok(rows)
}

/// parseDif as the operation returns it.
pub fn parse_dif_value(t: &str) -> Result<Value, String> {
    Ok(Value::Arr(parse_dif(t)?.into_iter().map(Value::Arr).collect()))
}

/// The fields of a SYLK line: split at each single semicolon (one not beside another), a doubled one made one.
fn sylk_fields(line: &str) -> Vec<String> {
    let b = line.as_bytes();
    let mut out = Vec::new();
    let mut last = 0;
    for (i, &c) in b.iter().enumerate() {
        if c == b';' && (i == 0 || b[i - 1] != b';') && (i + 1 == b.len() || b[i + 1] != b';') {
            out.push(line[last..i].replace(";;", ";"));
            last = i + 1;
        }
    }
    out.push(line[last..].replace(";;", ";"));
    out
}

/// Sets `key` in an ordered list, as an object's key is set: in place when it is there.
fn fmt_put(list: &mut Vec<(&'static str, Value)>, key: &'static str, v: Value) {
    if let Some(slot) = list.iter_mut().find(|(k, _)| *k == key) {
        slot.1 = v;
    } else {
        list.push((key, v));
    }
}

/// readSylk(text): the cells (rows) and the column widths in points.
pub fn read_sylk(t: &str) -> Result<(Vec<Vec<Value>>, Vec<Option<f64>>), String> {
    let lines = js::split_lines(t);
    if !lines.first().is_some_and(|l| l.starts_with("ID")) {
        return Err("this isn't a SYLK file: it doesn't start with ID".to_string());
    }
    let mut rows: Vec<Vec<Value>> = Vec::new();
    let mut widths: Vec<Option<f64>> = Vec::new();
    let mut formats: std::collections::HashMap<(u32, u32), Vec<(&'static str, Value)>> = std::collections::HashMap::new();
    let mut y: u32 = 1;
    let mut x: u32 = 1;
    for line in lines {
        if line == "E" {
            break;
        }
        let fields = sylk_fields(line);
        let kind = fields[0].as_str();
        if kind != "C" && kind != "F" {
            continue;
        }
        let mut value: Option<String> = None;
        let mut format: Vec<(&'static str, Value)> = Vec::new();
        let mut bad_place = false;
        for f in &fields[1..] {
            let first = f.chars().next();
            if first == Some('Y') || first == Some('X') {
                let v = js::to_number(&f[1..]);
                if v == 0.0 || v.is_nan() {
                    continue;
                }
                let cap = if first == Some('Y') { 1048576.0 } else { 16384.0 };
                if v.trunc() != v || v < 1.0 || v > cap {
                    bad_place = true;
                } else if first == Some('Y') {
                    y = v as u32;
                } else {
                    x = v as u32;
                }
            } else if first == Some('K') && kind == "C" {
                value = Some(f[1..].to_string());
            } else if kind == "F" && first == Some('F') {
                match f.chars().last() {
                    Some('L') => fmt_put(&mut format, "align", Value::Str("left".into())),
                    Some('C') => fmt_put(&mut format, "align", Value::Str("center".into())),
                    Some('R') => fmt_put(&mut format, "align", Value::Str("right".into())),
                    _ => {}
                }
            } else if kind == "F" && first == Some('S') {
                if f[1..].contains('D') {
                    fmt_put(&mut format, "bold", Value::Bool(true));
                }
            } else if kind == "F" && first == Some('W') {
                let parts: Vec<f64> = js::split_ws(js::trim(&f[1..])).iter().map(|p| js::to_number(p)).collect();
                if let (Some(&a), Some(&bb), Some(&chars)) = (parts.first(), parts.get(1), parts.get(2)) {
                    if a.is_finite() && bb.is_finite() && chars.is_finite() {
                        let pts = width_points(chars);
                        let mut c = js::max(1.0, a);
                        while c <= js::min(bb, 4096.0) {
                            if c.trunc() == c {
                                let idx = c as usize - 1;
                                if widths.len() <= idx {
                                    widths.resize(idx + 1, None);
                                }
                                widths[idx] = Some(pts);
                            }
                            c += 1.0;
                        }
                    }
                }
            }
        }
        if bad_place {
            continue;
        }
        if kind == "F" {
            if !format.is_empty() {
                formats.insert((y, x), format);
            }
            continue;
        }
        let Some(v) = value else { continue };
        let cell = if v.starts_with('"') {
            let s = &v;
            let start = 1usize;
            let end = if s.len() >= 2 && s.ends_with('"') { s.len() - 1 } else { s.len() };
            Value::Str(s[start.min(end)..end].to_string())
        } else if v == "TRUE" || v == "FALSE" {
            Value::Str(v.clone())
        } else {
            cell_compact_owned(v.clone())
        };
        while rows.len() < y as usize {
            rows.push(Vec::new());
        }
        let row = &mut rows[y as usize - 1];
        while row.len() < x as usize - 1 {
            row.push(Value::Null);
        }
        // a formatted cell is {value, ...format}; an empty one stays null, as before
        let cell = match (cell, formats.get(&(y, x))) {
            (Value::Null, _) => Value::Null,
            (c, Some(f)) => {
                let mut o = Obj::new().set("value", c);
                for (k, v) in f {
                    o.put(k, v.clone());
                }
                o.into()
            }
            (c, None) => c,
        };
        let at = x as usize - 1;
        if at < row.len() {
            row[at] = cell;
        } else {
            row.push(cell);
        }
    }
    Ok((rows, widths))
}

/// The SYLK value as the operation returns it: rows and widths.
pub fn read_sylk_value(t: &str) -> Result<Value, String> {
    let (rows, widths) = read_sylk(t)?;
    Ok(Obj::new()
        .set("rows", Value::Arr(rows.into_iter().map(Value::Arr).collect()))
        .set("widths", widths_value(&widths))
        .into())
}

/// widths as a JavaScript array: a number, or undefined where no width is set (a hole reads undefined too).
pub fn widths_value(w: &[Option<f64>]) -> Value {
    Value::Arr(w.iter().map(|x| x.map(Value::Num).unwrap_or(Value::Undefined)).collect())
}

/// points for an Excel column width in characters (Calibri 11's digit, 7 px, and 5 px of padding).
pub fn width_points(chars: f64) -> f64 {
    js::round((js::trunc(chars * 7.0 + 5.0) * 3.0) / 4.0)
}

/// readWorksheetFile(fileName, bytes): the sheets a file holds, by its extension (or its first bytes).
pub fn read_worksheet_file(file_name: &str, bytes: &[u8]) -> Result<Value, String> {
    let ext = file_ext(file_name).to_lowercase();
    let base = strip_ext(file_name);
    let zip = bytes.len() >= 2 && bytes[0] == 0x50 && bytes[1] == 0x4b;
    if ext == "xlsx" || ext == "xlsm" || zip {
        return crate::xlsx::read_xlsx_value(bytes);
    }
    if ext == "xls" || (bytes.len() >= 2 && bytes[0] == 0xd0 && bytes[1] == 0xcf) {
        return Err("Excel 97–2004 workbooks (.xls) can't be read yet: save it from Excel as an .xlsx workbook, or as CSV".to_string());
    }
    let t = decode_text(bytes);
    let sheet = |name: &str, rows: Value, widths: Value| -> Value { Obj::new().set("name", name).set("rows", rows).set("widths", widths).into() };
    let plain = |rows: Vec<Vec<String>>| -> Value {
        Value::Arr(rows.into_iter().map(|r| Value::Arr(r.into_iter().map(cell_compact_owned).collect())).collect())
    };
    if ext == "dif" || regex_dif_header(&t) {
        let rows = parse_dif(&t)?;
        return Ok(Value::Arr(vec![sheet(&base, Value::Arr(rows.into_iter().map(Value::Arr).collect()), Value::Arr(vec![]))]));
    }
    if ext == "slk" || ext == "sylk" || t.starts_with("ID;") {
        let (rows, widths) = read_sylk(&t)?;
        return Ok(Value::Arr(vec![sheet(&base, Value::Arr(rows.into_iter().map(Value::Arr).collect()), widths_value(&widths))]));
    }
    if ext == "csv" {
        let rows = plain(parse_delimited(&t, csv_separator(&t)));
        return Ok(Value::Arr(vec![sheet(&base, rows, Value::Arr(vec![]))]));
    }
    let rows = plain(parse_delimited(&t, "\t"));
    Ok(Value::Arr(vec![sheet(&base, rows, Value::Arr(vec![]))]))
}

/// /^TABLE\r?\n0,1/ on the text.
fn regex_dif_header(t: &str) -> bool {
    let Some(rest) = t.strip_prefix("TABLE") else { return false };
    let rest = match rest.strip_prefix("\r\n") {
        Some(r) => r,
        None => match rest.strip_prefix('\n') {
            Some(r) => r,
            None => return false,
        },
    };
    rest.starts_with("0,1")
}

/// The extension a name ends with, per /\.([^.]+)$/: the text after its last dot, when there is text after it.
fn file_ext(name: &str) -> &str {
    match name.rfind('.') {
        Some(p) if p + 1 < name.len() && !name[p + 1..].contains('.') => &name[p + 1..],
        _ => "",
    }
}

/// The name without its extension, per replace(/\.[^.]+$/, "").
fn strip_ext(name: &str) -> String {
    match name.rfind('.') {
        Some(p) if p + 1 < name.len() && !name[p + 1..].contains('.') => name[..p].to_string(),
        _ => name.to_string(),
    }
}
