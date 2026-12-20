//! worksheet.ts in Rust: worksheets (type 18) and their images on sheet layers (type 56), step for step from
//! ../../src/worksheet.ts (its layout is written at the top of that file): the grid and its table, each cell's format
//! and value, the formatted text (formatNumber), the merged ranges, a cell written in place (writeWorksheetCell), a
//! worksheet made anew (newWorksheetRecord), and the image's place (readWorksheetImage, writeWorksheetImage).
//!
//! Positions in a record are u64 (a table offset is a u32 plus a base, which a usize on WebAssembly can't hold); `ix`
//! turns one into a usize, and a position past the end is one no slice holds, so a DataView read there gives the
//! RangeError. A typed array's element past its end reads as undefined (`rd8` gives None) and a write there is ignored
//! (jsx::put8). Text read from the file is decoded as TextDecoder does (js::decode_utf16_keep_bom: a BOM kept, a lone
//! surrogate as U+FFFD), the way codecs' readUtf16 decodes it.

use crate::dview;
use crate::jsx::{fill_zero, put8, put_byte, set_num, slice_clamped, to_exponential};
use crate::shape::{arr_of, nums_of, prop_of, shape_guard}; use crate::types::{num, opt_num, truthy};
use rodeo_format::js;
use rodeo_format::{Obj, Value};

pub const WORKSHEET: u32 = 18;
pub const WORKSHEET_IMAGE: u32 = 56;
pub const DATABASE_BLOCK: u32 = 60;
pub const DATABASE_ORDER: u32 = 61;
pub const DATABASE_OBJECTS: u32 = 124;

pub const SHEET_COUNTS: u64 = 0xc0;
pub const SHEET_TABLE: u64 = 0x22a;
pub const BLOCK_COUNTS: u64 = 0x8c;
pub const BLOCK_TABLE: u64 = 0x98;

pub const ROW_PLAIN: u16 = 2;
pub const ROW_DATABASE: u16 = 4;
pub const ROW_SUBROW: u16 = 3;
const COLUMN: u16 = 1;

pub const FORMAT_SIZE: u64 = 0x6a;
/// bytes of cached result between a worksheet cell's length and its text or tokens
pub const RESULT_SIZE: usize = 34;

pub const KIND_TEXT: u8 = 0;
pub const KIND_FORMULA: u8 = 1;
pub const KIND_NUMBER: u8 = 2;
pub const RESULT_REAL: u8 = 0;
pub const RESULT_TEXT: u8 = 5;
pub const RESULT_INT: u8 = 7;

const IMAGE_BOUNDS: usize = 0x68;
const IMAGE_SHEET: usize = 0x8c;
pub const IMAGE_FRAME: usize = 0x90;
const IMAGE_SCALE: usize = 0xb0;

const SHEET_SELECTION: usize = 0xa8;
const SELECTION_WORDS: [u16; 9] = [1, 1, 0, 1, 1, 0, 1, 1, 0];

/// A position as an index: past what a usize holds, it is past any record's end.
pub fn ix(p: u64) -> usize {
    usize::try_from(p).unwrap_or(usize::MAX)
}

/// `d[p]` for a typed array: None past the end.
pub fn rd8(d: &[u8], p: u64) -> Option<u8> {
    d.get(ix(p)).copied()
}

pub fn rd16(d: &[u8], p: u64) -> Result<u16, String> {
    dview::u16(d, ix(p))
}

pub fn rd32(d: &[u8], p: u64) -> Result<u32, String> {
    dview::u32(d, ix(p))
}

pub fn rdi32(d: &[u8], p: u64) -> Result<i32, String> {
    dview::i32(d, ix(p))
}

pub fn rdf64(d: &[u8], p: u64) -> Result<f64, String> {
    dview::f64(d, ix(p))
}

/// A record as the TypeScript's Rec gives it: its type, its data, and the records it holds. Its name index is the
/// u16 at +0x1a of its data (Rec.nameIndex), read where it is used, as the TypeScript reads it.
pub struct RecIn<'a> {
    pub ty: u32,
    pub data: &'a [u8],
    pub children: Vec<RecIn<'a>>,
}

impl<'a> RecIn<'a> {
    pub fn from_value(v: &'a Value) -> RecIn<'a> {
        RecIn {
            ty: num(prop_of(v, "type")) as u32,
            data: prop_of(v, "data").as_bytes().unwrap_or(&[]),
            children: arr_of(prop_of(v, "children")).iter().map(RecIn::from_value).collect(),
        }
    }

    /// Rec.nameIndex: the u16 at +0x1a of the data.
    pub fn name_index(&self) -> Result<u64, String> {
        Ok(rd16(self.data, 0x1a)? as u64)
    }
}

/// `names.get(index) ?? ""` for a Map of name indices to names (a Value::Map), the name as it was given.
fn name_of(names: &Value, index: u64) -> Value {
    let want = index as f64;
    for (k, v) in names.entries() {
        if num(k) == want {
            return v.clone();
        }
    }
    Value::Str(String::new())
}

// ---- the grid -------------------------------------------------------------------------------------------------------

#[derive(Clone, Copy)]
pub struct Grid<'a> {
    pub d: &'a [u8],
    pub cols: u64,
    pub rows: u64,
    pub table: u64,
}

/// gridAt: the counts at `counts` (u16 columns, u16 rows) and the table at `table`, when the record holds them and its
/// last entry ends the record. None when it can't be read.
pub fn grid_at(d: &[u8], counts: u64, table: u64) -> Option<Grid<'_>> {
    let len = d.len() as u64;
    if counts + 4 > len {
        return None;
    }
    let cols = dview::u16(d, ix(counts)).ok()? as u64;
    let rows = dview::u16(d, ix(counts + 2)).ok()? as u64;
    let n = cols + rows * (cols + 1) + 1;
    if table + 8 * n > len {
        return None;
    }
    // the last entry points at the end of the record
    let last = dview::u32(d, ix(table + 8 * (n - 1) + 4)).ok()? as u64;
    if table - 8 + last != len {
        return None;
    }
    Some(Grid { d, cols, rows, table })
}

/// itemAt: the byte offset of entry i's item, or None when the entry is empty.
pub fn item_at(g: &Grid, i: u64) -> Result<Option<u64>, String> {
    // (read in place when it is in the record, as grid_at made sure every entry is; rd32 for its error otherwise)
    let at = g.table + 8 * i + 4;
    let k = ix(at);
    let off = match g.d.get(k..k.wrapping_add(4)) {
        Some(b) if k.checked_add(4).is_some() => u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as u64,
        _ => rd32(g.d, at)? as u64,
    };
    Ok(if off == 0 { None } else { Some(g.table - 8 + off) })
}

pub fn row_at(g: &Grid, r: u64) -> Result<Option<u64>, String> {
    item_at(g, g.cols + r * (g.cols + 1))
}

pub fn cell_at(g: &Grid, r: u64, c: u64) -> Result<Option<u64>, String> {
    let p = item_at(g, g.cols + r * (g.cols + 1) + 1 + c)?;
    Ok(p.filter(|&p| p + FORMAT_SIZE + 6 <= g.d.len() as u64))
}

#[derive(Clone, Copy)]
pub struct Merge {
    pub top: u16,
    pub bottom: u16,
    pub left: u16,
    pub right: u16,
}

#[derive(Clone, Copy)]
pub struct Format {
    pub align: u8,
    pub size: u16,
    pub style: u16,
    pub number: u8,
    pub accuracy: u8,
    pub wrap: bool,
    pub fill: Option<u16>,
    pub merge: Option<Merge>,
}

/// formatAt: a cell's 0x6a bytes of format (the cell is in range: cellAt checked it).
fn format_at(d: &[u8], p: u64) -> Result<Format, String> {
    let b = |k: u64| rd8(d, p + k).unwrap_or(0);
    Ok(Format {
        align: b(0x02),
        size: rd16(d, p + 0x06)?,
        style: rd16(d, p + 0x08)?,
        number: b(0x0a),
        accuracy: b(0x0b),
        wrap: b(0x0d) == 1,
        fill: if b(0x1b) != 0 { Some(rd16(d, p + 0x1c)?) } else { None },
        merge: if b(0x11) != 0 {
            Some(Merge { top: rd16(d, p + 0x12)?, bottom: rd16(d, p + 0x14)?, left: rd16(d, p + 0x16)?, right: rd16(d, p + 0x18)? })
        } else {
            None
        },
    })
}

/// A cell's shown value: its text, or a number (a cached result, or a number cell).
#[derive(Clone, Debug)]
pub enum Val {
    Num(f64),
    Text(String),
}

fn decode_text(bytes: &[u8]) -> String {
    js::decode_utf16_keep_bom(bytes, false)
}

/// sheetValue: a worksheet cell's value, its text or its cached result.
fn sheet_value(d: &[u8], p: u64) -> Result<Val, String> {
    let kind = rd8(d, p + FORMAT_SIZE).unwrap_or(255);
    let len = rd32(d, p + FORMAT_SIZE + 2)? as u64;
    let result = p + FORMAT_SIZE + 6;
    if kind == KIND_TEXT as u8 {
        let at = result + RESULT_SIZE as u64;
        return Ok(Val::Text(if len != 0 && at + 2 * len <= d.len() as u64 { decode_text(&d[ix(at)..ix(at + 2 * len)]) } else { String::new() }));
    }
    if kind != KIND_FORMULA && kind != KIND_NUMBER {
        return Ok(Val::Text(String::new()));
    }
    match rd8(d, result) {
        Some(RESULT_INT) => Ok(Val::Num(rdi32(d, result + 2)? as f64)),
        Some(RESULT_REAL) => {
            let v = rdf64(d, result + 2)?;
            Ok(if v.is_finite() { Val::Num(v) } else { Val::Text(String::new()) })
        }
        _ => Ok(Val::Text(String::new())),
    }
}

/// blockValue: a database subrow cell's cached result.
fn block_value(d: &[u8], p: u64) -> Result<Val, String> {
    let kind = rd8(d, p + FORMAT_SIZE).unwrap_or(255);
    let at = p + FORMAT_SIZE + 2;
    if kind == RESULT_TEXT {
        let len = rd32(d, at)? as u64;
        return Ok(Val::Text(if len != 0 && at + 4 + 2 * len <= d.len() as u64 { decode_text(&d[ix(at + 4)..ix(at + 4 + 2 * len)]) } else { String::new() }));
    }
    if kind == RESULT_INT {
        return Ok(Val::Num(rdi32(d, at)? as f64));
    }
    if kind == RESULT_REAL {
        let v = rdf64(d, at)?;
        return Ok(if v.is_finite() { Val::Num(v) } else { Val::Text(String::new()) });
    }
    Ok(Val::Text(String::new()))
}

// ---- number text ----------------------------------------------------------------------------------------------------

fn gcd(a: f64, b: f64) -> f64 {
    if b != 0.0 && !b.is_nan() {
        gcd(b, js::rem(a, b))
    } else {
        a
    }
}

/// feetInches: inches rounded to 1/denom as a worksheet shows them: 23'7 1/2", 1 3/4", 3/4".
fn feet_inches(inches: f64, feet: bool, denom: f64) -> String {
    let sign = if inches < 0.0 { "-" } else { "" };
    let units = js::round(inches.abs() * denom);
    let ft = if feet { js::trunc(units / (12.0 * denom)) } else { 0.0 };
    let rest = units - ft * 12.0 * denom;
    let whole = js::trunc(rest / denom);
    let part = rest - whole * denom;
    let g = gcd(part, denom);
    let frac = if part != 0.0 { format!("{}/{}", js::num_to_string(part / g), js::num_to_string(denom / g)) } else { String::new() };
    let inch = if !frac.is_empty() {
        if whole != 0.0 {
            format!("{} {}", js::num_to_string(whole), frac)
        } else {
            frac
        }
    } else {
        js::num_to_string(whole)
    };
    if ft != 0.0 && !ft.is_nan() {
        format!("{}{}'{}\"", sign, js::num_to_string(ft), inch)
    } else {
        format!("{}{}\"", sign, inch)
    }
}

/// v to at most `places` decimals, without trailing zeros: String(Number(v.toFixed(places))).
fn plain(v: f64, places: u32) -> String {
    js::num_to_string(js::to_number(&js::to_fixed(v, places)))
}

/// formatNumber: a cached number as its cell's number format shows it, in the document's units. `accuracy` is decimal
/// places, or for fractions the power of two of the denominator.
pub fn format_number(v: f64, format: u32, accuracy: u32, units: &str) -> String {
    format_number_in(v, format, accuracy, UnitsKind::of(units))
}

/// What formatNumber reads of the drawing's units: whether they are feet, and whether imperial (feet or inches).
#[derive(Clone, Copy)]
pub struct UnitsKind {
    feet: bool,
    imperial: bool,
}

impl UnitsKind {
    pub fn of(units: &str) -> UnitsKind {
        let u = units.to_lowercase();
        let feet = u.contains("feet") || u.contains("foot");
        UnitsKind { feet, imperial: feet || u.contains("inch") }
    }
}

/// format_number with the units read once (UnitsKind::of), for a sheet's every number.
pub fn format_number_in(v: f64, format: u32, accuracy: u32, k: UnitsKind) -> String {
    let (feet, imperial) = (k.feet, k.imperial);
    let places = accuracy.min(10);
    let denom = (1u64 << accuracy.min(8)) as f64;
    match format {
        1 => js::num_to_string(js::round(v)),
        2 => js::to_fixed(v, places),
        3 => to_exponential(v, places),
        4 => {
            let s = feet_inches(v, false, denom);
            s[..s.len() - 1].to_string()
        }
        5 => {
            if imperial {
                feet_inches(if feet { v * 12.0 } else { v }, feet, denom)
            } else {
                plain(v, places)
            }
        }
        6 => format!("{}°", plain(v, places)),
        11 => format!("{} {}", plain(v, places), if imperial { "sq ft" } else { "m²" }),
        12 => format!("{} {}", plain(v, places), if imperial { "cu ft" } else { "m³" }),
        _ => plain(v, 3),
    }
}

/// format_number_in written onto `out`: the same text, with no String of its own for the formats a sheet's numbers mostly
/// use (the whole number, the fixed decimals, the plain number) and for the rest through format_number_in.
pub fn push_number_in(out: &mut String, v: f64, format: u32, accuracy: u32, k: UnitsKind) {
    let places = accuracy.min(10);
    match format {
        1 => push_whole_or_num(out, js::round(v)),
        2 => js::push_fixed(out, v, places),
        5 if !k.imperial => plain_into(out, v, places),
        6 => {
            plain_into(out, v, places);
            out.push('°');
        }
        11 => {
            plain_into(out, v, places);
            out.push_str(if k.imperial { " sq ft" } else { " m²" });
        }
        12 => {
            plain_into(out, v, places);
            out.push_str(if k.imperial { " cu ft" } else { " m³" });
        }
        0 | 7..=10 | 13..=u32::MAX => plain_into(out, v, 3),
        _ => out.push_str(&format_number_in(v, format, accuracy, k)),
    }
}

/// plain(v, places) onto `out`: String(Number(v.toFixed(places))). A whole number (below 1e15) is its digits, as the
/// fixed text reads back to it; any other value takes the fixed text, read back in the same buffer.
fn plain_into(out: &mut String, v: f64, places: u32) {
    if v.fract() == 0.0 && v.abs() < 1e15 {
        return push_integer(out, v as i64);
    }
    let start = out.len();
    js::push_fixed(out, v, places);
    let n = js::to_number(&out[start..]);
    out.truncate(start);
    js::push_num(out, n);
}

/// js::push_num, with a whole number below 1e15 written as its digits here (no float formatting).
fn push_whole_or_num(out: &mut String, v: f64) {
    if v.fract() == 0.0 && v.abs() < 1e15 {
        push_integer(out, v as i64);
    } else {
        js::push_num(out, v);
    }
}

/// The decimal digits of a whole number (-0 is "0", as the number is).
fn push_integer(out: &mut String, n: i64) {
    let mut digits = [0u8; 20];
    let mut at = digits.len();
    let mut m = n.unsigned_abs();
    loop {
        at -= 1;
        digits[at] = b'0' + (m % 10) as u8;
        m /= 10;
        if m == 0 {
            break;
        }
    }
    if n < 0 {
        out.push('-');
    }
    for &d in &digits[at..] {
        out.push(d as char);
    }
}

/// `formatNumber` with the format and accuracy as the cell's bytes give them.
fn number_text(v: f64, f: &Format, units: &str) -> String {
    format_number(v, f.number as u32, f.accuracy as u32, units)
}

// ---- the cells as the sheet shows them -----------------------------------------------------------------------------

#[derive(Clone)]
pub struct WsCell {
    /// display row and column (database rows expanded, their header rows left out)
    pub row: i64,
    pub col: i64,
    pub row_span: i64,
    pub col_span: i64,
    pub text: String,
    pub align: &'static str,
    pub size: f64,
    pub bold: bool,
    pub italic: bool,
    pub wrap: bool,
    pub fill: Option<u16>,
}

fn cell_of(row: i64, col: i64, value: &Val, f: &Format, units: &str) -> WsCell {
    let (text, numeric) = match value {
        Val::Num(v) => (number_text(*v, f, units), true),
        Val::Text(s) => (s.clone(), false),
    };
    let align = match f.align {
        1 => "left",
        2 => "right",
        3 => "center",
        _ => {
            if numeric {
                "right"
            } else {
                "left"
            }
        }
    };
    WsCell {
        row,
        col,
        row_span: 1,
        col_span: 1,
        text,
        align,
        size: if f.size > 0 && f.size < 1000 { f.size as f64 } else { 10.0 },
        bold: f.style & 1 != 0,
        italic: f.style & 2 != 0,
        wrap: f.wrap,
        fill: f.fill,
    }
}

/// subrowOrder: subrow numbers (0-based) in display order: the block's sort list when it is a permutation, else the
/// plain order.
fn subrow_order(block: &RecIn, n: u64) -> Vec<u64> {
    let plain_order: Vec<u64> = (0..n).collect();
    let list = match block.children.iter().find(|c| c.ty == DATABASE_ORDER) {
        Some(c) => c.data,
        None => return plain_order,
    };
    if list.len() < 0x54 || rd32(list, 0x50).unwrap_or(0) as u64 != n + 1 || 0x54 + 2 * n > list.len() as u64 {
        return plain_order;
    }
    let order: Vec<i64> = (0..n).map(|i| rd16(list, 0x54 + 2 * i).unwrap_or(0) as i64 - 1).collect();
    let mut seen = vec![false; n as usize];
    for &i in &order {
        if i < 0 || i as u64 >= n || seen[i as usize] {
            return plain_order;
        }
        seen[i as usize] = true;
    }
    order.into_iter().map(|i| i as u64).collect()
}

/// Covered cells of merged ranges, by a sweep over the rows (the same set as laying every range's cells out and
/// collecting them, less each range's own origin, without the enumeration a range's size would make). `cells` are
/// (row, col) of the display grid; a range is (top, bottom, left, right) exclusive at the bottom and right, and
/// `origin` the index of its own cell. Returns, per cell, whether another range covers it.
pub fn covered_cells(cells: &[(i64, i64)], ranges: &[(i64, i64, i64, i64, usize)], cols: i64) -> Vec<bool> {
    let width = (cols + 2) as usize;
    // a Fenwick tree over the columns: a range adds +1 at its left and -1 at its right; a point's count is the prefix sum
    let mut tree = vec![0i64; width + 1];
    let add = |tree: &mut Vec<i64>, at: i64, v: i64| {
        let mut i = at as usize + 1;
        while i <= width {
            tree[i] += v;
            i += i & i.wrapping_neg();
        }
    };
    let prefix = |tree: &Vec<i64>, at: i64| -> i64 {
        let mut i = at as usize + 1;
        let mut s = 0;
        while i > 0 {
            s += tree[i];
            i -= i & i.wrapping_neg();
        }
        s
    };
    // events: (row, sign, range): a range is active from its top row up to its bottom row (exclusive)
    let mut events: Vec<(i64, i64, usize)> = Vec::with_capacity(ranges.len() * 2);
    for (k, r) in ranges.iter().enumerate() {
        events.push((r.0, 1, k));
        events.push((r.1, -1, k));
    }
    events.sort_by_key(|e| e.0);
    let mut by_row: Vec<usize> = (0..cells.len()).collect();
    by_row.sort_by_key(|&i| cells[i].0);
    // a range's origin is the index of its own cell
    let mut is_origin = vec![false; cells.len()];
    for r in ranges {
        if r.4 < cells.len() {
            is_origin[r.4] = true;
        }
    }
    let mut out = vec![false; cells.len()];
    let mut e = 0usize;
    for &i in &by_row {
        let row = cells[i].0;
        while e < events.len() && events[e].0 <= row {
            let (_, sign, k) = events[e];
            let r = ranges[k];
            add(&mut tree, r.2, sign);
            add(&mut tree, r.3, -sign);
            e += 1;
        }
        let count = prefix(&tree, cells[i].1);
        out[i] = count - if is_origin[i] { 1 } else { 0 } > 0;
    }
    out
}

pub struct WsGrid {
    pub name: Value,
    pub col_widths: Vec<f64>,
    pub row_heights: Vec<f64>,
    pub cells: Vec<WsCell>,
}

fn ws_cell_value(c: &WsCell) -> Value {
    Obj::new()
        .set("row", c.row as f64)
        .set("col", c.col as f64)
        .set("rowSpan", c.row_span as f64)
        .set("colSpan", c.col_span as f64)
        .set("text", c.text.as_str())
        .set("align", c.align)
        .set("size", c.size)
        .set("bold", c.bold)
        .set("italic", c.italic)
        .set("wrap", c.wrap)
        .set("fill", c.fill.map_or(Value::Null, |f| Value::Num(f as f64)))
        .into()
}

pub fn ws_grid_value(w: &WsGrid) -> Value {
    Obj::new()
        .set("name", w.name.clone())
        .set("colWidths", Value::Nums(w.col_widths.clone()))
        .set("rowHeights", Value::Nums(w.row_heights.clone()))
        .set("cells", Value::Arr(w.cells.iter().map(ws_cell_value).collect()))
        .into()
}

/// Numbers a cell takes in read_worksheet_flat's answer
const GRID_CELL: usize = 9;

/// A grid cell's value as read_worksheet_flat reads it: a number, a text's UTF-16 bytes (some), or an empty text
/// (sheet_value's and block_value's values with no text decoded).
fn block_value_raw(d: &[u8], p: u64) -> Result<Raw<'_>, String> {
    let kind = rd8(d, p + FORMAT_SIZE).unwrap_or(255);
    let at = p + FORMAT_SIZE + 2;
    if kind == RESULT_TEXT {
        let len = rd32(d, at)? as u64;
        return Ok(if len != 0 && at + 4 + 2 * len <= d.len() as u64 { Raw::Utf16(&d[ix(at + 4)..ix(at + 4 + 2 * len)]) } else { Raw::Empty });
    }
    if kind == RESULT_INT {
        return Ok(Raw::Num(rdi32(d, at)? as f64));
    }
    if kind == RESULT_REAL {
        let v = rdf64(d, at)?;
        return Ok(if v.is_finite() { Raw::Num(v) } else { Raw::Empty });
    }
    Ok(Raw::Empty)
}

/// One cell of read_worksheet_flat: its numbers onto `cells` (span 1 by 1, the text's length last) and its text onto
/// `text` (a UTF-16 text decoded as js::decode_utf16_keep_bom decodes it, a number as format_number writes it).
fn push_grid_cell(cells: &mut Vec<f64>, text: &mut String, row: f64, col: f64, value: &Raw, f: &Format, k: UnitsKind) {
    let (len, numeric) = match *value {
        Raw::Utf16(b) => {
            text.extend(char::decode_utf16(b.chunks_exact(2).map(|u| u16::from_le_bytes([u[0], u[1]]))).map(|c| c.unwrap_or('\u{fffd}')));
            (b.len() / 2, false)
        }
        Raw::Num(v) => {
            let start = text.len();
            push_number_in(text, v, f.number as u32, f.accuracy as u32, k);
            (js::utf16_len(&text[start..]), true)
        }
        Raw::Empty => (0, false),
    };
    // cell_of's align: left 0, center 1, right 2 (ALIGNS)
    let align = match f.align {
        1 => 0.0,
        2 => 2.0,
        3 => 1.0,
        _ => {
            if numeric {
                2.0
            } else {
                0.0
            }
        }
    };
    let size = if f.size > 0 && f.size < 1000 { f.size as f64 } else { 10.0 };
    let flags = (f.style & 1 != 0) as u8 | ((f.style & 2 != 0) as u8) << 1 | (f.wrap as u8) << 2;
    cells.extend_from_slice(&[row, col, 1.0, 1.0, align, size, flags as f64, f.fill.map_or(-1.0, |x| x as f64), len as f64]);
}

/// The cells' aligns by the flat answer's number
pub const ALIGNS: [&str; 3] = ["left", "center", "right"];

/// readWorksheet's grid flat, for model.ts's gridOfFlat (op 1133): numbers [columns, rows, the column widths, the row
/// heights, the name's length, the cell count, then per cell row, col, rowSpan, colSpan, align (ALIGNS), size, 1 bold +
/// 2 italic + 4 wrap, fill (-1 for none), its text's length], every length in UTF-16 units, and the name then every
/// cell's text joined; null when read_worksheet reads none. `name` is the worksheet's name when the record's name index
/// is `key` (as name_of finds it in a name table that holds `key`'s name alone). The cells' texts are written straight
/// into the joined text (no String or WsCell a cell: one object a cell crossing cost more than readWorksheet takes, and
/// a String a cell was most of read_worksheet's time).
pub fn read_worksheet_flat(rec: &RecIn, key: u32, name: &str, units: &str) -> Result<Value, String> {
    Ok(match grid_flat(rec, key, name, units)? {
        Some(f) => Value::Arr(vec![Value::F64s(f.nums), Value::Str(f.text)]),
        None => Value::Null,
    })
}

/// read_worksheet_flat's answer before it is a Value, with each kept cell's text's start (bytes) in `text`.
pub struct GridFlat {
    pub nums: Vec<f64>,
    pub text: String,
    /// where the cells start in `nums`
    pub cells_at: usize,
    pub starts: Vec<u32>,
}

/// worksheetRows (op 1129) from read_worksheet_flat's walk: the grid's rows of texts, every row as wide as the grid;
/// None when there is no grid, Some(None) when a cell lies left of column 0 (the TypeScript sets such a cell as an
/// array property, for the TypeScript to read).
pub fn worksheet_rows(rec: &RecIn, units: &str) -> Result<Option<Option<Vec<Vec<String>>>>, String> {
    // the rows hold no name: no name read
    let Some(f) = grid_flat(rec, u32::MAX, "", units)? else {
        return Ok(None);
    };
    let width = f.nums[0] as usize;
    let rows = f.nums[1] as usize;
    let mut out: Vec<Vec<String>> = vec![vec![String::new(); width]; rows];
    for (i, &start) in f.starts.iter().enumerate() {
        let at = f.cells_at + GRID_CELL * i;
        let (row, col) = (f.nums[at], f.nums[at + 1]);
        if row < 0.0 || row as usize >= rows {
            continue;
        }
        if col < 0.0 {
            return Ok(Some(None));
        }
        if (col as usize) < width {
            let end = f.starts.get(i + 1).map_or(f.text.len(), |&e| e as usize);
            out[row as usize][col as usize] = f.text[start as usize..end].to_string();
        }
    }
    Ok(Some(Some(out)))
}

fn grid_flat(rec: &RecIn, key: u32, name: &str, units: &str) -> Result<Option<GridFlat>, String> {
    if rec.ty != WORKSHEET {
        return Ok(None);
    }
    let d = rec.data;
    let Some(g) = grid_at(d, SHEET_COUNTS, SHEET_TABLE) else {
        return Ok(None);
    };
    let name = if rec.name_index()? == key as u64 { name } else { "" };
    let k = UnitsKind::of(units);
    let mut col_widths = Vec::with_capacity(g.cols as usize);
    for c in 0..g.cols {
        let mut w = 0.0;
        if let Some(p) = item_at(&g, c)? {
            if rd16(d, p)? == COLUMN {
                w = rd16(d, p + 2)? as f64;
            }
        }
        col_widths.push(w);
    }
    let mut blocks: std::collections::HashMap<u64, &RecIn> = std::collections::HashMap::new();
    for b in &rec.children {
        if b.ty == DATABASE_BLOCK {
            blocks.insert(js::map_key(b.name_index()? as f64), b);
        }
    }
    let slots = (g.cols * g.rows) as usize;
    let mut text = String::with_capacity(name.len() + 8 * slots);
    text.push_str(name);
    let mut cells: Vec<f64> = Vec::with_capacity(GRID_CELL * slots);
    // each cell's text's start in `text` (bytes), for leaving out the cells merged ranges cover
    let mut starts: Vec<u32> = Vec::with_capacity(slots);
    let mut row_heights: Vec<f64> = Vec::with_capacity(g.rows as usize);
    let mut last: Vec<i64> = Vec::with_capacity(g.rows as usize);
    let mut merged: Vec<(usize, Merge)> = Vec::new();
    for r in 0..g.rows {
        let head = row_at(&g, r)?;
        let kind = match head {
            None => ROW_PLAIN,
            Some(h) => rd16(d, h)?,
        };
        if kind == ROW_DATABASE && head.is_some() {
            let h = head.unwrap_or(0);
            let block_name = rd32(d, h + 8)? as u64;
            let block = blocks.get(&js::map_key(block_name as f64)).copied();
            let bg = block.and_then(|b| grid_at(b.data, BLOCK_COUNTS, BLOCK_TABLE));
            if let (Some(bg), Some(block)) = (bg, block) {
                let mut formats: Vec<Option<Format>> = Vec::with_capacity(g.cols as usize);
                for c in 0..g.cols {
                    formats.push(match cell_at(&g, r, c)? {
                        None => None,
                        Some(p) => Some(format_at(d, p)?),
                    });
                }
                for s in subrow_order(block, bg.rows) {
                    let sh = row_at(&bg, s)?;
                    let at = row_heights.len() as f64;
                    row_heights.push(match sh {
                        None => 0.0,
                        Some(sh) => rd16(bg.d, sh + 2)? as f64,
                    });
                    for c in 0..bg.cols.min(g.cols) {
                        let Some(p) = cell_at(&bg, s, c)? else { continue };
                        let Some(f) = formats[c as usize] else { continue };
                        let value = block_value_raw(bg.d, p)?;
                        if matches!(value, Raw::Empty) && f.fill.is_none() {
                            continue;
                        }
                        starts.push(text.len() as u32);
                        push_grid_cell(&mut cells, &mut text, at, c as f64, &value, &f, k);
                    }
                }
            }
        } else {
            let at = row_heights.len() as f64;
            row_heights.push(match head {
                None => 0.0,
                Some(h) => rd16(d, h + 2)? as f64,
            });
            for c in 0..g.cols {
                let Some(p) = cell_at(&g, r, c)? else { continue };
                let f = format_at(d, p)?;
                let value = sheet_value_raw(d, p)?;
                if matches!(value, Raw::Empty) && f.fill.is_none() {
                    continue;
                }
                starts.push(text.len() as u32);
                push_grid_cell(&mut cells, &mut text, at, c as f64, &value, &f, k);
                if let Some(m) = f.merge {
                    if m.top as u64 == r + 1 && m.left as u64 == c + 1 {
                        merged.push((starts.len() - 1, m));
                    }
                }
            }
        }
        last.push(row_heights.len() as i64 - 1);
    }
    let count = starts.len();
    // merged ranges cover the cells under them (read_worksheet's spans and covered cells)
    let mut covered: Option<Vec<bool>> = None;
    if !merged.is_empty() {
        let mut ranges: Vec<(i64, i64, i64, i64, usize)> = Vec::with_capacity(merged.len());
        for &(idx, m) in &merged {
            let bottom = (m.bottom.max(m.top) as i64).min(g.rows as i64) - 1;
            let right = (m.right.max(m.left) as i64).min(g.cols as i64) - 1;
            let at = GRID_CELL * idx;
            let (row, col) = (cells[at] as i64, cells[at + 1] as i64);
            let last_row = if bottom >= 0 && (bottom as usize) < last.len() { last[bottom as usize] } else { i64::MIN / 4 };
            let row_span = (last_row - row + 1).max(1);
            let col_span = right - col + 1;
            cells[at + 2] = row_span as f64;
            cells[at + 3] = col_span as f64;
            ranges.push((row, row + row_span, col, col + col_span, idx));
        }
        let positions: Vec<(i64, i64)> = (0..count).map(|i| (cells[GRID_CELL * i] as i64, cells[GRID_CELL * i + 1] as i64)).collect();
        let cover = covered_cells(&positions, &ranges, g.cols as i64);
        if cover.iter().any(|&c| c) {
            covered = Some(cover);
        }
    }
    let kept = covered.as_ref().map_or(count, |c| c.iter().filter(|&&x| !x).count());
    let mut nums = Vec::with_capacity(4 + col_widths.len() + row_heights.len() + GRID_CELL * kept);
    nums.push(col_widths.len() as f64);
    nums.push(row_heights.len() as f64);
    nums.extend_from_slice(&col_widths);
    nums.extend_from_slice(&row_heights);
    nums.push(js::utf16_len(name) as f64);
    nums.push(kept as f64);
    let cells_at = nums.len();
    let (text, starts) = match covered {
        None => {
            nums.extend_from_slice(&cells);
            (text, starts)
        }
        Some(cover) => {
            // the kept cells' texts joined again, in order
            let mut out = String::with_capacity(text.len());
            let mut kept_starts = Vec::with_capacity(kept);
            out.push_str(name);
            for i in 0..count {
                if cover[i] {
                    continue;
                }
                let end = if i + 1 < count { starts[i + 1] as usize } else { text.len() };
                kept_starts.push(out.len() as u32);
                out.push_str(&text[starts[i] as usize..end]);
                nums.extend_from_slice(&cells[GRID_CELL * i..GRID_CELL * (i + 1)]);
            }
            (out, kept_starts)
        }
    };
    Ok(Some(GridFlat { nums, text, cells_at, starts }))
}

/// readWorksheet: the grid a worksheet shows on a sheet, with database rows expanded into their cached subrows. `units`
/// is the document's unit name. None when the record can't be read.
pub fn read_worksheet(rec: &RecIn, names: &Value, units: &str) -> Result<Option<WsGrid>, String> {
    if rec.ty != WORKSHEET {
        return Ok(None);
    }
    let d = rec.data;
    let g = match grid_at(d, SHEET_COUNTS, SHEET_TABLE) {
        Some(g) => g,
        None => return Ok(None),
    };
    let mut col_widths = Vec::new();
    for c in 0..g.cols {
        let mut w = 0.0;
        if let Some(p) = item_at(&g, c)? {
            if rd16(d, p)? == COLUMN {
                w = rd16(d, p + 2)? as f64;
            }
        }
        col_widths.push(w);
    }
    // the blocks by name index (the last one of a name wins, as Map.set does)
    let mut blocks: std::collections::HashMap<u64, &RecIn> = std::collections::HashMap::new();
    for b in &rec.children {
        if b.ty == DATABASE_BLOCK {
            blocks.insert(js::map_key(b.name_index()? as f64), b);
        }
    }

    let mut row_heights: Vec<f64> = Vec::new();
    let mut cells: Vec<WsCell> = Vec::new();
    // the display row of each worksheet row's last line (-1 before any)
    let mut last: Vec<i64> = Vec::new();
    // merged cells: (index into cells, merge)
    let mut merged: Vec<(usize, Merge)> = Vec::new();
    for r in 0..g.rows {
        let head = row_at(&g, r)?;
        let kind = match head {
            None => ROW_PLAIN,
            Some(h) => rd16(d, h)?,
        };
        if kind == ROW_DATABASE && head.is_some() {
            let h = head.unwrap_or(0);
            // the header row is hidden; its cells give each column's format
            let block_name = rd32(d, h + 8)? as u64;
            let block = blocks.get(&js::map_key(block_name as f64)).copied();
            let bg = block.and_then(|b| grid_at(b.data, BLOCK_COUNTS, BLOCK_TABLE));
            if let (Some(bg), Some(block)) = (bg, block) {
                let mut formats: Vec<Option<Format>> = Vec::with_capacity(g.cols as usize);
                for c in 0..g.cols {
                    formats.push(match cell_at(&g, r, c)? {
                        None => None,
                        Some(p) => Some(format_at(d, p)?),
                    });
                }
                for s in subrow_order(block, bg.rows) {
                    let sh = row_at(&bg, s)?;
                    let at = row_heights.len() as i64;
                    row_heights.push(match sh {
                        None => 0.0,
                        Some(sh) => rd16(bg.d, sh + 2)? as f64,
                    });
                    for c in 0..bg.cols.min(g.cols) {
                        let p = match cell_at(&bg, s, c)? {
                            Some(p) => p,
                            None => continue,
                        };
                        let f = match &formats[c as usize] {
                            Some(f) => *f,
                            None => continue,
                        };
                        let value = block_value(bg.d, p)?;
                        if matches!(&value, Val::Text(t) if t.is_empty()) && f.fill.is_none() {
                            continue;
                        }
                        cells.push(cell_of(at, c as i64, &value, &f, units));
                    }
                }
            }
        } else {
            let at = row_heights.len() as i64;
            row_heights.push(match head {
                None => 0.0,
                Some(h) => rd16(d, h + 2)? as f64,
            });
            for c in 0..g.cols {
                let p = match cell_at(&g, r, c)? {
                    Some(p) => p,
                    None => continue,
                };
                let f = format_at(d, p)?;
                let value = sheet_value(d, p)?;
                if matches!(&value, Val::Text(t) if t.is_empty()) && f.fill.is_none() {
                    continue;
                }
                cells.push(cell_of(at, c as i64, &value, &f, units));
                if let Some(m) = f.merge {
                    if m.top as u64 == r + 1 && m.left as u64 == c + 1 {
                        merged.push((cells.len() - 1, m));
                    }
                }
            }
        }
        last.push(row_heights.len() as i64 - 1);
    }

    // merged ranges cover the cells under them
    let mut ranges: Vec<(i64, i64, i64, i64, usize)> = Vec::with_capacity(merged.len());
    for &(idx, m) in &merged {
        let bottom = (m.bottom.max(m.top) as i64).min(g.rows as i64) - 1;
        let right = (m.right.max(m.left) as i64).min(g.cols as i64) - 1;
        let (row, col) = (cells[idx].row, cells[idx].col);
        let last_row = if bottom >= 0 && (bottom as usize) < last.len() { last[bottom as usize] } else { i64::MIN / 4 };
        let row_span = (last_row - row + 1).max(1);
        let col_span = right - col + 1;
        cells[idx].row_span = row_span;
        cells[idx].col_span = col_span;
        ranges.push((row, row + row_span, col, col + col_span, idx));
    }
    let positions: Vec<(i64, i64)> = cells.iter().map(|c| (c.row, c.col)).collect();
    let covered = if ranges.is_empty() { vec![false; cells.len()] } else { covered_cells(&positions, &ranges, g.cols as i64) };
    let kept: Vec<WsCell> = cells.into_iter().zip(covered).filter(|(_, c)| !c).map(|(cell, _)| cell).collect();
    Ok(Some(WsGrid { name: name_of(names, rec.name_index()?), col_widths, row_heights, cells: kept }))
}

/// readWorksheetContents: a worksheet's cells as stored, with each plain row's text, numbers and formula results.
pub fn read_worksheet_contents(rec: &RecIn, names: &Value, units: &str) -> Result<Option<Value>, String> {
    let mut cells = Vec::new();
    let Some(sheet) = contents_walk(rec, units, |row, col, kind, shown, value| {
        let display = match shown {
            Shown::Utf16(b) => decode_text(b),
            Shown::Num { v, format, accuracy, k } => format_number_in(v, format, accuracy, k),
            Shown::Text(t) => t,
        };
        cells.push(
            Obj::new()
                .set("row", row as f64)
                .set("col", col as f64)
                .set("kind", KIND_NAMES[kind as usize])
                .set("display", display.as_str())
                .set("value", value.map_or(Value::Null, Value::Num))
                .into(),
        );
    })?
    else {
        return Ok(None);
    };
    Ok(Some(
        Obj::new()
            .set("index", sheet.index as f64)
            .set("name", name_of(names, rec.name_index()?))
            .set("cols", sheet.cols as f64)
            .set("rows", sheet.rows as f64)
            .set("database", Value::Arr(sheet.database.iter().map(|&b| Value::Bool(b)).collect()))
            .set("cells", Value::Arr(cells))
            .into(),
    ))
}

/// readWorksheetContents flat, for held_reads.rs's op 1132 (one object a cell, or a typed array a field, cost more to
/// cross than the TypeScript takes to read them): [numbers, text], the numbers [index, cols, rows, the name's length,
/// the row count, a 1 or 0 a row for database rows, the cell count, then a cell's row, col, kind (0 text, 1 number,
/// 2 formula), 1 when it has a value, its value (else 0) and its display's length], every length in UTF-16 units, and
/// the text the name and then every cell's display joined; null when it is not a readable worksheet. A text cell is
/// decoded straight into the joined text (no String a cell: their allocations were most of the module's time).
pub fn read_worksheet_contents_flat(rec: &RecIn, key: u32, name: &str, units: &str) -> Result<Value, String> {
    // name_of(names, rec.name_index()) for the name table that holds `key`'s name alone: `name` (empty when it has
    // none) when the record is that name's, else empty
    let name = if rec.name_index()? == key as u64 { name } else { "" };
    let name_len = js::utf16_len(name);
    // sized from the grid's slots (a cell at most each), so the cells and the joined text grow once
    let slots = grid_at(rec.data, SHEET_COUNTS, SHEET_TABLE).map_or(0, |g| (g.cols * g.rows) as usize);
    let mut text = String::with_capacity(name.len() + 16 * slots);
    text.push_str(name);
    let mut cells: Vec<f64> = Vec::with_capacity(6 * slots);
    let mut count = 0usize;
    let Some(sheet) = contents_walk(rec, units, |row, col, kind, shown, value| {
        let len = match shown {
            Shown::Utf16(b) => {
                // as js::decode_utf16_keep_bom decodes it (each unpaired surrogate U+FFFD, one unit as it was):
                // the text's length in units is its bytes' half
                text.extend(char::decode_utf16(b.chunks_exact(2).map(|u| u16::from_le_bytes([u[0], u[1]]))).map(|c| c.unwrap_or('\u{fffd}')));
                b.len() / 2
            }
            Shown::Num { v, format, accuracy, k } => {
                let start = text.len();
                push_number_in(&mut text, v, format, accuracy, k);
                js::utf16_len(&text[start..])
            }
            Shown::Text(t) => {
                text.push_str(&t);
                js::utf16_len(&t)
            }
        };
        cells.extend_from_slice(&[row as f64, col as f64, kind as f64, value.is_some() as u8 as f64, value.unwrap_or(0.0), len as f64]);
        count += 1;
    })?
    else {
        return Ok(Value::Null);
    };
    let mut nums = Vec::with_capacity(6 + sheet.database.len() + cells.len());
    nums.extend_from_slice(&[sheet.index as f64, sheet.cols as f64, sheet.rows as f64, name_len as f64, sheet.database.len() as f64]);
    nums.extend(sheet.database.iter().map(|&b| b as u8 as f64));
    nums.push(count as f64);
    nums.extend_from_slice(&cells);
    Ok(Value::Arr(vec![Value::F64s(nums), Value::Str(text)]))
}

/// SheetCell's kinds, by the flat answer's kind number
const KIND_NAMES: [&str; 3] = ["text", "number", "formula"];

/// What a cell shows, as contents_walk finds it: a text cell's UTF-16 (never empty), or a number's text.
enum Shown<'d> {
    Utf16(&'d [u8]),
    /// a number, shown as format_number_in gives it (its consumer formats it: onto its own text, or into a String)
    Num { v: f64, format: u32, accuracy: u32, k: UnitsKind },
    Text(String),
}

/// What readWorksheetContents reads besides its cells.
struct Sheet {
    index: u16,
    cols: u64,
    rows: u64,
    database: Vec<bool>,
}

/// readWorksheetContents' reading, for its two answers: each cell it keeps, in its order, to `cell` (row, col, kind 0
/// text 1 number 2 formula, what it shows, its value), and then the rest; None when it is not a readable worksheet.
fn contents_walk<'d>(rec: &RecIn<'d>, units: &str, mut cell: impl FnMut(u64, u64, u8, Shown<'d>, Option<f64>)) -> Result<Option<Sheet>, String> {
    if rec.ty != WORKSHEET {
        return Ok(None);
    }
    let d: &'d [u8] = rec.data;
    let g = match grid_at(d, SHEET_COUNTS, SHEET_TABLE) {
        Some(g) => g,
        None => return Ok(None),
    };
    let mut database = Vec::with_capacity(g.rows as usize);
    // (the units read once, not for every number: a lowercase copy and three searches a cell)
    let kind_of_units = UnitsKind::of(units);
    for r in 0..g.rows {
        let head = row_at(&g, r)?;
        let db = match head {
            Some(h) => rd16(d, h)? == ROW_DATABASE,
            None => false,
        };
        database.push(db);
        for c in 0..g.cols {
            let p = match cell_at(&g, r, c)? {
                Some(p) => p,
                None => continue,
            };
            let kind = rd8(d, p + FORMAT_SIZE).unwrap_or(255);
            if kind != KIND_TEXT && kind != KIND_NUMBER && kind != KIND_FORMULA {
                continue;
            }
            let value = sheet_value_raw(d, p)?;
            // the format's number and accuracy: format_at's other fields are not read here, and its reads all lie
            // within 0x1e bytes of the cell (format_at, for its error, when they do not)
            let (number, accuracy) = if p.checked_add(0x1e).is_some_and(|e| e <= d.len() as u64) {
                (d[ix(p + 0x0a)], d[ix(p + 0x0b)])
            } else {
                let f = format_at(d, p)?;
                (f.number, f.accuracy)
            };
            let (shown, numeric) = match value {
                Raw::Num(v) => (Shown::Num { v, format: number as u32, accuracy: accuracy as u32, k: kind_of_units }, Some(v)),
                Raw::Utf16(b) => (Shown::Utf16(b), None),
                Raw::Empty => {
                    // an empty text: a text cell is left out, a number or formula cell shows ""
                    if kind == KIND_TEXT {
                        continue;
                    }
                    (Shown::Text(String::new()), None)
                }
            };
            let kind = if kind == KIND_TEXT {
                0
            } else if kind == KIND_NUMBER {
                1
            } else {
                2
            };
            cell(r, c, kind, shown, numeric);
        }
    }
    Ok(Some(Sheet { index: rd16(d, 0x1a)?, cols: g.cols, rows: g.rows, database }))
}

/// sheet_value's value without decoding a text: a number, a text's UTF-16 bytes (some), or an empty text.
enum Raw<'d> {
    Num(f64),
    Utf16(&'d [u8]),
    Empty,
}

/// sheet_value, a text left as its bytes (Raw).
fn sheet_value_raw(d: &[u8], p: u64) -> Result<Raw<'_>, String> {
    let kind = rd8(d, p + FORMAT_SIZE).unwrap_or(255);
    let len = rd32(d, p + FORMAT_SIZE + 2)? as u64;
    let result = p + FORMAT_SIZE + 6;
    if kind == KIND_TEXT as u8 {
        let at = result + RESULT_SIZE as u64;
        return Ok(if len != 0 && at + 2 * len <= d.len() as u64 { Raw::Utf16(&d[ix(at)..ix(at + 2 * len)]) } else { Raw::Empty });
    }
    if kind != KIND_FORMULA && kind != KIND_NUMBER {
        return Ok(Raw::Empty);
    }
    match rd8(d, result) {
        Some(RESULT_INT) => Ok(Raw::Num(rdi32(d, result + 2)? as f64)),
        Some(RESULT_REAL) => {
            let v = rdf64(d, result + 2)?;
            Ok(if v.is_finite() { Raw::Num(v) } else { Raw::Empty })
        }
        _ => Ok(Raw::Empty),
    }
}

// ---- writing cells --------------------------------------------------------------------------------------------------

/// A value to write into a cell: a number, or a string as its UTF-16 code units (a lone surrogate kept, as the
/// TypeScript's code point walk keeps it).
#[derive(Clone)]
pub enum WVal {
    Num(f64),
    Text(Vec<u16>),
}

impl WVal {
    pub fn from_value(v: &Value) -> WVal {
        match v {
            Value::Str16(u) => WVal::Text(u.clone()),
            Value::Str(s) => WVal::Text(s.encode_utf16().collect()),
            other => WVal::Num(num(other)),
        }
    }
}

/// extended: v as an 80-bit x87 extended float: a 64-bit mantissa with its integer bit, then the sign and exponent.
pub fn extended(v: f64) -> Result<[u8; 10], String> {
    let mut out = [0u8; 10];
    if v == 0.0 {
        return Ok(out);
    }
    let bits = v.to_bits();
    let sign = (bits >> 63) as u16;
    let exp = ((bits >> 52) & 0x7ff) as i64;
    let frac = bits & 0xf_ffff_ffff_ffff;
    if exp == 0 || exp == 0x7ff {
        return Err("number out of range".into());
    }
    let mantissa: u64 = (1u64 << 63) | (frac << 11);
    out[..8].copy_from_slice(&mantissa.to_le_bytes());
    let e = (sign << 15) | ((exp - 1023 + 16383) as u16);
    out[8..10].copy_from_slice(&e.to_le_bytes());
    Ok(out)
}

/// cellValue: a cell's value part: kind, spare, length, the cached result (kept from `old` when it is the same kind),
/// then the text or the 14 number bytes (0x065a, the x87 float, 0x0690).
pub fn cell_value(value: &WVal, old: Option<&[u8]>) -> Result<Vec<u8>, String> {
    let kind = match value {
        WVal::Num(_) => KIND_NUMBER,
        WVal::Text(_) => KIND_TEXT,
    };
    let mut head = vec![0u8; 6 + RESULT_SIZE];
    if let Some(old) = old {
        let n = head.len();
        if old.len() >= n && old[0] == kind {
            head.copy_from_slice(&old[..n]);
        }
    }
    head[0] = kind;
    match value {
        WVal::Num(v) => {
            if !v.is_finite() {
                return Err("number out of range".into());
            }
            let mut out = vec![0u8; 6 + RESULT_SIZE + 14];
            out[..head.len()].copy_from_slice(&head);
            set_num(&mut out, 2, 4, 14.0)?;
            out[6] = RESULT_REAL;
            out[8..16].copy_from_slice(&v.to_le_bytes());
            let tokens = 6 + RESULT_SIZE;
            set_num(&mut out, tokens, 2, 0x065a as f64)?;
            out[tokens + 2..tokens + 12].copy_from_slice(&extended(*v)?);
            set_num(&mut out, tokens + 12, 2, 0x0690 as f64)?;
            Ok(out)
        }
        WVal::Text(units) => {
            let mut out = vec![0u8; head.len() + (2 * units.len()).max(2)];
            out[..head.len()].copy_from_slice(&head);
            set_num(&mut out, 2, 4, units.len() as f64)?;
            for (i, &u) in units.iter().enumerate() {
                set_num(&mut out, head.len() + 2 * i, 2, u as f64)?;
            }
            Ok(out)
        }
    }
}

/// writeWorksheetCell: a worksheet record with one plain row's cell set to `value` (row and column 0-based): its format
/// kept, or for an empty cell copied from the nearest cell in its column (else any), unmerged. The items after it move
/// and the table follows them.
pub fn write_worksheet_cell(d: &[u8], row: f64, col: f64, value: &WVal) -> Result<Vec<u8>, String> {
    let g = grid_at(d, SHEET_COUNTS, SHEET_TABLE).ok_or_else(|| "this worksheet can't be read".to_string())?;
    if !(row >= 0.0 && row < g.rows as f64 && col >= 0.0 && col < g.cols as f64) {
        return Err("no such cell".into());
    }
    let (row, col) = (row as u64, col as u64);
    if let Some(h) = row_at(&g, row)? {
        if rd16(d, h)? == ROW_DATABASE {
            return Err("database rows can't be edited here".into());
        }
    }
    let n = g.cols + g.rows * (g.cols + 1) + 1;
    let entry = g.cols + row * (g.cols + 1) + 1 + col;
    let base = g.table - 8;
    let own = cell_at(&g, row, col)?;
    if let Some(o) = own {
        if rd8(d, o + FORMAT_SIZE) == Some(KIND_FORMULA) {
            return Err("formula cells can't be edited yet".into());
        }
    }
    let format: Vec<u8>;
    let at: u64;
    let end: u64;
    let flags: f64;
    let old: Option<Vec<u8>>;
    match own {
        Some(o) => {
            format = slice_clamped(d, ix(o), ix(o + FORMAT_SIZE));
            at = o;
            // the cell runs to the next item
            let mut e = d.len() as u64;
            for i in 0..n {
                if let Some(p) = item_at(&g, i)? {
                    if p > o && p < e {
                        e = p;
                    }
                }
            }
            end = e;
            flags = rd32(d, g.table + 8 * entry)? as f64;
            old = Some(slice_clamped(d, ix(o + FORMAT_SIZE), ix(end)));
        }
        None => {
            let mut from: Option<u64> = None;
            let mut k = 1u64;
            while k < g.rows && from.is_none() {
                for r in [row as i64 - k as i64, row as i64 + k as i64] {
                    if r < 0 || r >= g.rows as i64 || from.is_some() {
                        continue;
                    }
                    let h = row_at(&g, r as u64)?;
                    let db = match h {
                        Some(h) => rd16(d, h)? == ROW_DATABASE,
                        None => false,
                    };
                    if !db {
                        from = cell_at(&g, r as u64, col)?;
                    }
                }
                k += 1;
            }
            let mut i = g.cols;
            while i < n - 1 && from.is_none() {
                if (i - g.cols) % (g.cols + 1) != 0 {
                    from = item_at(&g, i)?;
                }
                i += 1;
            }
            let from = from.ok_or_else(|| "this worksheet has no cell to copy a format from".to_string())?;
            let mut f = slice_clamped(d, ix(from), ix(from + FORMAT_SIZE));
            fill_zero(&mut f, 0x11, 0x1a);
            format = f;
            // a cell goes before the next one in the table, or at the end
            let mut a = d.len() as u64;
            let mut i = entry + 1;
            while i < n - 1 {
                if let Some(p) = item_at(&g, i)? {
                    a = p;
                    break;
                }
                i += 1;
            }
            at = a;
            end = a;
            let mut source = 0u64;
            for i in 0..n {
                if item_at(&g, i)? == Some(from) {
                    source = i;
                }
            }
            flags = rd32(d, g.table + 8 * source)? as f64;
            old = None;
        }
    }
    let cv = cell_value(value, old.as_deref())?;
    let mut item = format;
    item.extend_from_slice(&cv);
    let mut out = Vec::with_capacity(d.len() + item.len());
    out.extend_from_slice(&d[..ix(at).min(d.len())]);
    out.extend_from_slice(&item);
    out.extend_from_slice(&d[ix(end).min(d.len())..]);
    let delta = item.len() as i64 - (end as i64 - at as i64);
    for i in 0..n {
        if i == entry {
            continue;
        }
        let off = rd32(d, g.table + 8 * i + 4)? as u64;
        if off != 0 && base + off >= end {
            set_num(&mut out, ix(g.table + 8 * i + 4), 4, (off as i64 + delta) as f64)?;
        }
    }
    set_num(&mut out, ix(g.table + 8 * entry), 4, flags)?;
    set_num(&mut out, ix(g.table + 8 * entry + 4), 4, (at - base) as f64)?;
    let len = out.len() as u64;
    out[..8].copy_from_slice(&len.to_le_bytes());
    Ok(out)
}

/// A cell of a worksheet made anew (NewSheetCell): its value and how it shows; fields as the TypeScript has them, with
/// absent ones undefined.
pub struct NCell {
    pub value: WVal,
    pub bold: bool,
    pub align: Option<String>,
    pub format: Option<f64>,
    pub accuracy: Option<f64>,
}

pub struct NewSheet {
    pub widths: Vec<f64>,
    pub row_height: f64,
    /// per row: a cell (or null, which is None) for each column the row gives
    pub rows: Vec<Vec<Option<NCell>>>,
    /// merged ranges as (from row, from column, to row, to column), 0-based and inclusive
    pub merges: Option<Vec<[f64; 4]>>,
}

impl NewSheet {
    pub fn from_value(v: &Value) -> NewSheet {
        let rows = arr_of(prop_of(v, "rows"))
            .iter()
            .map(|line| {
                arr_of(line)
                    .iter()
                    .map(|c| match c {
                        Value::Undefined | Value::Null => None,
                        c => Some(NCell {
                            value: WVal::from_value(prop_of(c, "value")),
                            bold: truthy(prop_of(c, "bold")),
                            align: prop_of(c, "align").as_str().map(|s| s.to_string()),
                            format: opt_num(prop_of(c, "format")),
                            accuracy: opt_num(prop_of(c, "accuracy")),
                        }),
                    })
                    .collect()
            })
            .collect();
        let merges = match prop_of(v, "merges") {
            Value::Undefined | Value::Null => None,
            m => Some(
                arr_of(m)
                    .iter()
                    .map(|x| {
                        let from = prop_of(x, "from");
                        let to = prop_of(x, "to");
                        [num(prop_of(from, "row")), num(prop_of(from, "col")), num(prop_of(to, "row")), num(prop_of(to, "col"))]
                    })
                    .collect(),
            ),
        };
        NewSheet { widths: nums_of(prop_of(v, "widths")), row_height: num(prop_of(v, "rowHeight")), rows, merges }
    }
}

/// One item of a new record: its table entry's offset, then the item, which the next one follows.
fn add_item(table: &mut [u8], entry: u64, item: Vec<u8>, at: &mut u64, items_out: &mut Vec<Vec<u8>>) -> Result<(), String> {
    set_num(table, (8 * entry + 4) as usize, 4, (*at - (SHEET_TABLE - 8)) as f64)?;
    *at += item.len() as u64;
    items_out.push(item);
    Ok(())
}

const SHEET_ALIGN: [(&str, u8); 3] = [("left", 1), ("right", 2), ("center", 3)];

fn align_code(a: &str) -> u8 {
    SHEET_ALIGN.iter().find(|(k, _)| *k == a).map(|(_, v)| *v).unwrap_or(0)
}

/// newWorksheetRecord: a worksheet record laid out anew from `src`, another worksheet: its header kept but for the
/// counts and the selection (A1), then the sheet's columns and plain rows. Each cell takes the format of a plain text
/// cell of `src`, unmerged and unfilled, with its own alignment, weight and number format. Items follow the table in
/// its order, every entry's flags 0.
pub fn new_worksheet_record(src: &[u8], sheet: &NewSheet) -> Result<Vec<u8>, String> {
    let g = grid_at(src, SHEET_COUNTS, SHEET_TABLE).ok_or_else(|| "the worksheet to copy can't be read".to_string())?;
    let cols = sheet.widths.len() as u64;
    let rows = sheet.rows.len() as u64;
    if cols < 1 || rows < 1 || cols > 0xfff || rows > 0xffff {
        return Err("a worksheet needs from 1 to 4095 columns and 1 to 65535 rows".into());
    }
    if sheet.rows.iter().any(|r| r.len() as u64 > cols) {
        return Err("a row has more cells than the worksheet has columns".into());
    }
    let mut plain_rows: Vec<u64> = Vec::new();
    for r in 0..g.rows {
        if let Some(p) = row_at(&g, r)? {
            if rd16(src, p)? == ROW_PLAIN {
                plain_rows.push(p);
            }
        }
    }
    // a text cell of a plain row, or any cell
    let mut from: Option<u64> = None;
    let mut r = 0u64;
    while r < g.rows && from.is_none() {
        let head = row_at(&g, r)?;
        let skip = match head {
            None => true,
            Some(h) => rd16(src, h)? != ROW_PLAIN,
        };
        if !skip {
            let mut c = 0u64;
            while c < g.cols && from.is_none() {
                if let Some(p) = cell_at(&g, r, c)? {
                    if rd8(src, p + FORMAT_SIZE) == Some(KIND_TEXT) {
                        from = Some(p);
                    }
                }
                c += 1;
            }
        }
        r += 1;
    }
    let mut r = 0u64;
    while r < g.rows && from.is_none() {
        let mut c = 0u64;
        while c < g.cols && from.is_none() {
            from = cell_at(&g, r, c)?;
            c += 1;
        }
        r += 1;
    }
    let from = from.ok_or_else(|| "the worksheet to copy has no cell to copy a format from".to_string())?;
    let mut format = slice_clamped(src, ix(from), ix(from + FORMAT_SIZE));
    // unmerged, unfilled, not wrapped
    fill_zero(&mut format, 0x11, 0x1a);
    fill_zero(&mut format, 0x1b, 0x1e);
    put_byte(&mut format, 0x0d, 0);

    let n = cols + rows * (cols + 1) + 1;
    let mut table = vec![0u8; (8 * n) as usize];
    let mut items_out: Vec<Vec<u8>> = Vec::new();
    let mut at: u64 = SHEET_TABLE + 8 * n;
    let mut left: u64 = 0;
    for (c, &w) in sheet.widths.iter().enumerate() {
        let mut item = vec![0u8; 6];
        set_num(&mut item, 0, 2, COLUMN as f64)?;
        set_num(&mut item, 2, 2, js::max(1.0, js::round(w)))?;
        set_num(&mut item, 4, 2, left as f64)?;
        left += rd16(&item, 2)? as u64;
        add_item(&mut table, c as u64, item, &mut at, &mut items_out)?;
    }
    let height = js::max(1.0, js::round(sheet.row_height));
    // rows' and columns' places are u16 points
    if left > 0xffff || (rows as f64) * height > 0xffff as f64 {
        return Err("the worksheet would be more than 65535 points wide or tall".into());
    }
    // each cell of a merged range carries the range (1-based top, bottom, left and right), the covered cells too
    let mut merge_at: std::collections::HashMap<(u64, u64), [f64; 4]> = std::collections::HashMap::new();
    for m in sheet.merges.iter().flatten() {
        let top = js::max(0.0, m[0]);
        let left_col = js::max(0.0, m[1]);
        let bottom = js::min(rows as f64 - 1.0, m[2]);
        let right = js::min(cols as f64 - 1.0, m[3]);
        if bottom < top || right < left_col || (bottom == top && right == left_col) {
            continue;
        }
        let mut r = top;
        while r <= bottom {
            let mut c = left_col;
            while c <= right {
                merge_at.insert((r as u64, c as u64), [top + 1.0, bottom + 1.0, left_col + 1.0, right + 1.0]);
                c += 1.0;
            }
            r += 1.0;
        }
    }
    for (r, line) in sheet.rows.iter().enumerate() {
        let r = r as u64;
        let entry = cols + r * (cols + 1);
        // the row's last word is the first plain row's (1 in most samples)
        let mut item = vec![0u8; 8];
        set_num(&mut item, 0, 2, ROW_PLAIN as f64)?;
        set_num(&mut item, 2, 2, height)?;
        set_num(&mut item, 4, 2, (r as f64) * height)?;
        let w = match plain_rows.first() {
            Some(&p) => rd16(src, p + 6)? as f64,
            None => 1.0,
        };
        set_num(&mut item, 6, 2, w)?;
        add_item(&mut table, entry, item, &mut at, &mut items_out)?;
        for c in 0..cols {
            let merge = merge_at.get(&(r, c)).copied();
            // a covered cell of a merged range is written empty, to hold the range
            let cell: Option<NCell> = match line.get(c as usize).and_then(|x| x.as_ref()) {
                Some(x) => Some(NCell { value: x.value.clone(), bold: x.bold, align: x.align.clone(), format: x.format, accuracy: x.accuracy }),
                None => {
                    if merge.is_some() {
                        Some(NCell { value: WVal::Text(Vec::new()), bold: false, align: None, format: None, accuracy: None })
                    } else {
                        None
                    }
                }
            };
            let cell = match cell {
                Some(cell) => cell,
                None => continue,
            };
            let mut f = slice_clamped(&format, 0, format.len());
            put8(&mut f, 0x02, cell.align.as_deref().map(|a| align_code(a) as f64).unwrap_or(0.0));
            set_num(&mut f, 0x08, 2, if cell.bold { 1.0 } else { 0.0 })?;
            let is_num = matches!(cell.value, WVal::Num(_));
            put8(&mut f, 0x0a, if is_num { cell.format.unwrap_or(0.0) } else { 0.0 });
            put8(&mut f, 0x0b, js::max(0.0, js::min(10.0, js::round(cell.accuracy.unwrap_or(3.0)))));
            if let Some(m) = merge {
                put_byte(&mut f, 0x11, 1);
                for (i, v) in m.iter().enumerate() {
                    set_num(&mut f, 0x12 + 2 * i, 2, *v)?;
                }
            }
            let mut item = f;
            item.extend_from_slice(&cell_value(&cell.value, None)?);
            add_item(&mut table, entry + 1 + c, item, &mut at, &mut items_out)?;
        }
    }
    set_num(&mut table, (8 * (n - 1) + 4) as usize, 4, (at - (SHEET_TABLE - 8)) as f64)?;

    let mut out = Vec::with_capacity(at as usize);
    out.extend_from_slice(&src[..(SHEET_TABLE as usize).min(src.len())]);
    out.extend_from_slice(&table);
    for it in &items_out {
        out.extend_from_slice(it);
    }
    set_num(&mut out, SHEET_COUNTS as usize, 2, cols as f64)?;
    set_num(&mut out, SHEET_COUNTS as usize + 2, 2, rows as f64)?;
    for (i, w) in SELECTION_WORDS.iter().enumerate() {
        set_num(&mut out, SHEET_SELECTION + 2 * i, 2, *w as f64)?;
    }
    let len = out.len() as u64;
    out[..8].copy_from_slice(&len.to_le_bytes());
    Ok(out)
}

// ---- the worksheet image --------------------------------------------------------------------------------------------

/// boxAt: four f64 at `at` (top, left, bottom, right) as x0, y0, x1, y1; None when one is not finite.
fn box_at(d: &[u8], at: usize) -> Result<Option<[f64; 4]>, String> {
    let v: Vec<f64> = [0usize, 8, 16, 24].iter().map(|&k| dview::f64(d, at + k)).collect::<Result<_, _>>()?;
    let (top, left, bottom, right) = (v[0], v[1], v[2], v[3]);
    if ![top, left, bottom, right].iter().all(|x| x.is_finite()) {
        return Ok(None);
    }
    Ok(Some([js::min(left, right), js::min(top, bottom), js::max(left, right), js::max(top, bottom)]))
}

fn bbox_value(b: [f64; 4]) -> Value {
    Obj::new().set("x0", b[0]).set("y0", b[1]).set("x1", b[2]).set("y1", b[3]).into()
}

/// readWorksheetImage: a worksheet image on a sheet layer (type 56), or None when the record can't be read.
pub fn read_worksheet_image(d: &[u8]) -> Result<Option<Value>, String> {
    if d.len() < IMAGE_SCALE + 8 {
        return Ok(None);
    }
    let bounds = box_at(d, IMAGE_BOUNDS)?;
    let frame = box_at(d, IMAGE_FRAME)?;
    let boxed = frame.or(bounds);
    let scale = rdf64(d, IMAGE_SCALE as u64)?;
    let (bounds, boxed) = match (bounds, boxed) {
        (Some(b), Some(x)) => (b, x),
        _ => return Ok(None),
    };
    if !(scale > 0.0 && scale < 1e6) {
        return Ok(None);
    }
    Ok(Some(
        Obj::new()
            .set("box", bbox_value(boxed))
            .set("bounds", bbox_value(bounds))
            .set("worksheet", rd32(d, IMAGE_SHEET as u64)? as f64)
            .set("scale", scale)
            .into(),
    ))
}

fn set_f64(d: &mut [u8], at: usize, v: f64) -> Result<(), String> {
    match at.checked_add(8) {
        Some(end) if end <= d.len() => {
            d[at..end].copy_from_slice(&v.to_le_bytes());
            Ok(())
        }
        _ => Err(rodeo_format::js::DATAVIEW_OUTSIDE.into()),
    }
}

/// writeWorksheetImage: the image's place written into its record: the top left corner (mm), the size of the whole grid
/// (mm), the worksheet's name index and the scale. Bounds and frame are the same box.
pub fn write_worksheet_image(d: &mut [u8], worksheet: f64, top: (f64, f64), width: f64, height: f64, scale: f64) -> Result<(), String> {
    for at in [IMAGE_BOUNDS, IMAGE_FRAME] {
        set_f64(d, at, top.1)?;
        set_f64(d, at + 8, top.0)?;
        set_f64(d, at + 16, top.1 - height)?;
        set_f64(d, at + 24, top.0 + width)?;
    }
    set_num(d, IMAGE_SHEET, 4, worksheet)?;
    set_f64(d, IMAGE_SCALE, scale)
}

// ---- the probe operations (260 to 279) -------------------------------------------------------------------------------

/// The operations this module answers (the probe ops of worksheet.ts's exports, checked by src/vwxWorksheetWasm.check.ts):
///   260 gridAt(d, which)          which 0: the sheet's grid, 1: a block's           -> {d, cols, rows, table} | null
///   261 itemAt(d, which, i)                                                          -> number | null
///   262 rowAt(d, which, r)                                                           -> number | null
///   263 cellAt(d, which, r, c)                                                       -> number | null
///   264 formatNumber(v, format, accuracy, units)                                    -> string
///   265 readWorksheet(rec, names, units)                                            -> {name, colWidths, rowHeights, cells} | null
///   266 readWorksheetContents(rec, names, units)                                    -> {index, name, cols, rows, database, cells} | null
///   267 extended(v)                                                                 -> Uint8Array(10)
///   268 writeWorksheetCell(d, row, col, value)                                      -> Uint8Array
///   269 newWorksheetRecord(src, sheet)                                              -> Uint8Array
///   270 readWorksheetImage(d)                                                       -> {box, bounds, worksheet, scale} | null
///   271 writeWorksheetImage(d, worksheet, topLeft, width, height, scale)            -> Uint8Array
fn call_inner(op: u32, input: &Value) -> Result<Value, String> {
    let arg = |i: usize| input.at(i);
    let bytes = |i: usize| arg(i).as_bytes().unwrap_or(&[]);
    let which = |i: usize| if num(arg(i)) == 0.0 { (SHEET_COUNTS, SHEET_TABLE) } else { (BLOCK_COUNTS, BLOCK_TABLE) };
    Ok(match op {
        260 => {
            let d = bytes(0);
            match grid_at(d, which(1).0, which(1).1) {
                Some(g) => Obj::new().set("d", Value::Bytes(d.to_vec())).set("cols", g.cols as f64).set("rows", g.rows as f64).set("table", g.table as f64).into(),
                None => Value::Null,
            }
        }
        261 => {
            let d = bytes(0);
            match grid_at(d, which(1).0, which(1).1) {
                Some(g) => item_at(&g, num(arg(2)) as u64)?.map_or(Value::Null, |p| Value::Num(p as f64)),
                None => Value::Null,
            }
        }
        262 => {
            let d = bytes(0);
            match grid_at(d, which(1).0, which(1).1) {
                Some(g) => row_at(&g, num(arg(2)) as u64)?.map_or(Value::Null, |p| Value::Num(p as f64)),
                None => Value::Null,
            }
        }
        263 => {
            let d = bytes(0);
            match grid_at(d, which(1).0, which(1).1) {
                Some(g) => cell_at(&g, num(arg(2)) as u64, num(arg(3)) as u64)?.map_or(Value::Null, |p| Value::Num(p as f64)),
                None => Value::Null,
            }
        }
        264 => {
            let units = arg(3).as_str().unwrap_or("");
            Value::Str(format_number(num(arg(0)), num(arg(1)) as u32, num(arg(2)) as u32, units))
        }
        265 => {
            let rec = RecIn::from_value(arg(0));
            let units = arg(2).as_str().unwrap_or("");
            match read_worksheet(&rec, arg(1), units)? {
                Some(w) => ws_grid_value(&w),
                None => Value::Null,
            }
        }
        266 => {
            let rec = RecIn::from_value(arg(0));
            let units = arg(2).as_str().unwrap_or("");
            read_worksheet_contents(&rec, arg(1), units)?.unwrap_or(Value::Null)
        }
        267 => Value::Bytes(extended(num(arg(0)))?.to_vec()),
        268 => Value::Bytes(write_worksheet_cell(bytes(0), num(arg(1)), num(arg(2)), &WVal::from_value(arg(3)))?),
        269 => Value::Bytes(new_worksheet_record(bytes(0), &NewSheet::from_value(arg(1)))?),
        270 => read_worksheet_image(bytes(0))?.unwrap_or(Value::Null),
        271 => {
            let mut d = bytes(0).to_vec();
            let top = arg(2);
            write_worksheet_image(&mut d, num(arg(1)), (num(prop_of(top, "x")), num(prop_of(top, "y"))), num(arg(3)), num(arg(4)), num(arg(5)))?;
            Value::Bytes(d)
        }
        _ => return Err(format!("no worksheet operation {op}")),
    })
}

/// The probe operations, guarded: an input the TypeScript throws on goes to the TypeScript (shape.rs).
pub fn call(op: u32, input: &Value) -> Result<Value, String> {
    shape_guard(|| call_inner(op, input))
}
