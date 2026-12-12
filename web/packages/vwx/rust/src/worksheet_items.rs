//! worksheetItems.ts in Rust: worksheet records as their table entries, each with its item's bytes, so that a worksheet can
//! be rewritten as a model: formula cells set, database rows made and unmade, rows and columns inserted and deleted,
//! cached results refreshed. Step for step from ../../src/worksheetItems.ts, whose layout is written at its top. Every
//! operation returns a new SheetItems (none mutates its input), and lay_sheet writes the record again.
//!
//! The formula engine is not here: a formula cell's tokens are opaque bytes, and ./formula/ast.ts's only use in this file
//! is its Value type (number, text, truth value, nothing, or an error), which `Cached` takes. Entry flags are numbers as
//! the TypeScript holds them (a caller's flags need not be u32), and are written as their ToUint32 bits.

use crate::jsx::{fill_zero, put8, put_byte, set_bytes, set_num, slice_clamped};
use crate::shape::{arr_of, prop_of, shape_guard}; use crate::types::{num};
use crate::worksheet::{grid_at, rd16, rd32, FORMAT_SIZE, KIND_FORMULA, RESULT_INT, RESULT_REAL, RESULT_SIZE, RESULT_TEXT, ROW_DATABASE, ROW_PLAIN, SHEET_COUNTS, SHEET_TABLE, WVal};
use crate::worksheet_db::{block_body, column_of, objects_body, order_body, Cell, CVal, Column, Object, Row, Subrow};
use rodeo_format::js;
use rodeo_format::{Obj, Value};

const COLUMN: u16 = 1;
/// entry flags of a formula cell on a plain row when it is new (every plain formula cell in the files)
pub const PLAIN_FORMULA_FLAGS: f64 = 4.0;
/// entry flags of a new database row (most database rows in the files)
pub const DATABASE_ROW_FLAGS: f64 = 6.0;
/// the tag of every object entry in the files
const OBJECT_TAG: f64 = 7.0;
/// a subrow's group word when it holds several objects
const GROUP_MANY: f64 = 4294967295.0;
/// the cell's merged byte, then the merged range's top, bottom, left and right (1-based)
const MERGED: usize = 0x11;
const MERGE_TOP: usize = 0x12;
const MERGE_LEFT: usize = 0x16;
const MERGE_END: usize = 0x1a;
const BLOCK_HEAD: usize = 72;
const SHEET_BASE: u64 = SHEET_TABLE - 8;
/// a new block's header: its first 16 bytes (measured in the files, see worksheetItems.ts)
const BLOCK_HEAD_START: [u8; 16] = [2, 0, 0, 0, 2, 0, 0, 1, 0, 1, 1, 1, 0, 1, 0, 0];

/// One entry of the table: its flags, and its item's bytes (None for an empty entry).
#[derive(Clone, Debug, PartialEq)]
pub struct Entry {
    pub flags: f64,
    pub item: Option<Vec<u8>>,
}

impl Entry {
    fn empty() -> Entry {
        Entry { flags: 0.0, item: None }
    }

    fn to_value(&self) -> Value {
        Obj::new().set("flags", self.flags).set("item", self.item.clone().map_or(Value::Null, Value::Bytes)).into()
    }

    fn from_value(v: &Value) -> Entry {
        Entry { flags: num(prop_of(v, "flags")), item: prop_of(v, "item").as_bytes().map(|b| b.to_vec()) }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct SheetItems {
    /// bytes 0 to SHEET_TABLE, with the counts at +0xc0 (set again by lay_sheet)
    pub head: Vec<u8>,
    pub cols: u64,
    pub rows: u64,
    pub columns: Vec<Entry>,
    pub row_heads: Vec<Entry>,
    /// [row][column]
    pub cells: Vec<Vec<Entry>>,
}

impl SheetItems {
    fn to_value(&self) -> Value {
        Obj::new()
            .set("head", Value::Bytes(self.head.clone()))
            .set("cols", self.cols as f64)
            .set("rows", self.rows as f64)
            .set("columns", Value::Arr(self.columns.iter().map(|e| e.to_value()).collect()))
            .set("rowHeads", Value::Arr(self.row_heads.iter().map(|e| e.to_value()).collect()))
            .set("cells", Value::Arr(self.cells.iter().map(|l| Value::Arr(l.iter().map(|e| e.to_value()).collect())).collect()))
            .into()
    }

    fn from_value(v: &Value) -> SheetItems {
        SheetItems {
            head: prop_of(v, "head").as_bytes().unwrap_or(&[]).to_vec(),
            cols: num(prop_of(v, "cols")) as u64,
            rows: num(prop_of(v, "rows")) as u64,
            columns: arr_of(prop_of(v, "columns")).iter().map(Entry::from_value).collect(),
            row_heads: arr_of(prop_of(v, "rowHeads")).iter().map(Entry::from_value).collect(),
            cells: arr_of(prop_of(v, "cells")).iter().map(|l| arr_of(l).iter().map(Entry::from_value).collect()).collect(),
        }
    }
}

/// A cached result as setFormulaCell and setCachedResult take it: a Value, or a database header cell's text result (its
/// number at +2).
#[derive(Clone, Debug, PartialEq)]
pub enum Cached {
    Num(f64),
    Bool(bool),
    TextResult(f64),
    /// text, empty, undefined or an error: stored as kind 5 with 0 at +2
    Other,
}

impl Cached {
    fn from_value(v: &Value) -> Cached {
        match v {
            Value::Num(n) => Cached::Num(*n),
            Value::Bool(b) => Cached::Bool(*b),
            Value::Obj(_) => match prop_of(v, "textResult") {
                Value::Undefined => Cached::Other,
                t => Cached::TextResult(num(t)),
            },
            _ => Cached::Other,
        }
    }
}

/// `like` as the TypeScript passes it (FormulaLike): each field left out is undefined.
pub struct Like {
    pub number_format: Value,
    pub accuracy: Value,
    pub flags: Value,
}

impl Like {
    fn from_value(v: &Value) -> Like {
        Like { number_format: prop_of(v, "numberFormat").clone(), accuracy: prop_of(v, "accuracy").clone(), flags: prop_of(v, "flags").clone() }
    }
}

/// A database header cell's definition (ColumnDef).
pub struct ColumnDef {
    pub tokens: Vec<u8>,
    pub flags: f64,
    pub cached: f64,
    pub text_kind: bool,
}

/// A database row's definition (DatabaseDef).
pub struct DatabaseDef {
    pub block: f64,
    pub criteria: Vec<u8>,
    pub subrows: f64,
    pub columns: Vec<Option<ColumnDef>>,
    pub row_flags: Option<f64>,
}

impl DatabaseDef {
    fn from_value(v: &Value) -> DatabaseDef {
        DatabaseDef {
            block: num(prop_of(v, "block")),
            criteria: prop_of(v, "criteria").as_bytes().unwrap_or(&[]).to_vec(),
            subrows: num(prop_of(v, "subrows")),
            columns: arr_of(prop_of(v, "columns"))
                .iter()
                .map(|c| match c {
                    Value::Undefined | Value::Null => None,
                    c => Some(ColumnDef {
                        tokens: prop_of(c, "tokens").as_bytes().unwrap_or(&[]).to_vec(),
                        flags: num(prop_of(c, "flags")),
                        cached: num(prop_of(c, "cached")),
                        text_kind: matches!(prop_of(c, "textKind"), Value::Bool(true)),
                    }),
                })
                .collect(),
            row_flags: match prop_of(v, "rowFlags") {
                Value::Undefined | Value::Null => None,
                r => Some(num(r)),
            },
        }
    }
}

/// A subrow as the block gives it (BlockSubrowValues).
pub struct BlockSubrowValues {
    pub values: Vec<Value>,
    pub refs: Vec<f64>,
    pub height: Option<f64>,
    pub w: Option<f64>,
}

/// A database block to build (BlockNext).
pub struct BlockNext {
    pub block: f64,
    pub cols: usize,
    pub subrow_height: f64,
    pub first_top: f64,
    pub formats: Vec<Option<Vec<u8>>>,
    pub int_columns: Option<Vec<bool>>,
    pub subrows: Vec<BlockSubrowValues>,
    pub order: Vec<f64>,
}

impl BlockNext {
    fn from_value(v: &Value) -> BlockNext {
        BlockNext {
            block: num(prop_of(v, "block")),
            cols: num(prop_of(v, "cols")) as usize,
            subrow_height: num(prop_of(v, "subrowHeight")),
            first_top: num(prop_of(v, "firstTop")),
            formats: arr_of(prop_of(v, "formats"))
                .iter()
                .map(|f| match f {
                    Value::Undefined | Value::Null => None,
                    f => f.as_bytes().map(|b| b.to_vec()),
                })
                .collect(),
            int_columns: match prop_of(v, "intColumns") {
                Value::Undefined | Value::Null => None,
                l => Some(arr_of(l).iter().map(|b| matches!(b, Value::Bool(true))).collect()),
            },
            subrows: arr_of(prop_of(v, "subrows"))
                .iter()
                .map(|s| BlockSubrowValues {
                    values: arr_of(prop_of(s, "values")).to_vec(),
                    refs: prop_of(s, "refs").nums().unwrap_or_default(),
                    height: match prop_of(s, "height") {
                        Value::Undefined | Value::Null => None,
                        h => Some(num(h)),
                    },
                    w: match prop_of(s, "w") {
                        Value::Undefined | Value::Null => None,
                        w => Some(num(w)),
                    },
                })
                .collect(),
            order: prop_of(v, "order").nums().unwrap_or_default(),
        }
    }
}

// ---- helpers --------------------------------------------------------------------------------------------------------

fn set_f64_at(d: &mut [u8], at: usize, v: f64) -> Result<(), String> {
    match at.checked_add(8) {
        Some(end) if end <= d.len() => {
            d[at..end].copy_from_slice(&v.to_le_bytes());
            Ok(())
        }
        _ => Err(rodeo_format::js::DATAVIEW_OUTSIDE.into()),
    }
}

fn entry_count(cols: u64, rows: u64) -> u64 {
    cols + rows * (cols + 1) + 1
}

fn row_entry(cols: u64, r: u64) -> u64 {
    cols + r * (cols + 1)
}

/// `Number.isInteger(x) && x >= lo && x < hi` style checks, for the places the TypeScript checks with them.
fn is_int(x: f64) -> bool {
    x.is_finite() && x.fract() == 0.0
}

fn check_row(s: &SheetItems, row: f64) -> Result<usize, String> {
    if !(is_int(row) && row >= 0.0 && row < s.rows as f64) {
        return Err("no such row".into());
    }
    Ok(row as usize)
}

fn check_cell(s: &SheetItems, row: f64, col: f64) -> Result<(usize, usize), String> {
    let r = check_row(s, row)?;
    if !(is_int(col) && col >= 0.0 && col < s.cols as f64) {
        return Err("no such column".into());
    }
    Ok((r, col as usize))
}

fn is_database_head(e: &Entry) -> Result<bool, String> {
    Ok(match &e.item {
        Some(it) => rd16(it, 0)? == ROW_DATABASE,
        None => false,
    })
}

fn with_cell(s: &SheetItems, row: usize, col: usize, e: Entry) -> SheetItems {
    let mut next = s.clone();
    next.cells[row][col] = e;
    next
}

fn with_row_head(s: &SheetItems, row: usize, e: Entry) -> SheetItems {
    let mut next = s.clone();
    next.row_heads[row] = e;
    next
}

/// A new record's entry-by-entry table: entries, items in order, the record's bytes from SHEET_TABLE.
fn concat(parts: &[&[u8]]) -> Vec<u8> {
    let mut out = Vec::with_capacity(parts.iter().map(|p| p.len()).sum());
    for p in parts {
        out.extend_from_slice(p);
    }
    out
}

/// readSheet: a worksheet record's entries; None when the record can't be read or its items overlap.
pub fn read_sheet(d: &[u8]) -> Result<Option<SheetItems>, String> {
    let g = match grid_at(d, SHEET_COUNTS, SHEET_TABLE) {
        Some(g) => g,
        None => return Ok(None),
    };
    let (cols, rows) = (g.cols, g.rows);
    let n = entry_count(cols, rows);
    let mut starts: Vec<u64> = Vec::new();
    for i in 0..n - 1 {
        let off = rd32(d, SHEET_TABLE + 8 * i + 4)? as u64;
        if off != 0 {
            starts.push(SHEET_BASE + off);
        }
    }
    starts.sort_unstable();
    for k in 0..starts.len() {
        if starts[k] < SHEET_TABLE + 8 * n || starts[k] >= d.len() as u64 {
            return Ok(None);
        }
        if k > 0 && starts[k] == starts[k - 1] {
            return Ok(None);
        }
    }
    let len = d.len() as u64;
    let entry = |i: u64| -> Result<Entry, String> {
        let flags = rd32(d, SHEET_TABLE + 8 * i)? as f64;
        let off = rd32(d, SHEET_TABLE + 8 * i + 4)? as u64;
        if off == 0 {
            return Ok(Entry { flags, item: None });
        }
        let at = SHEET_BASE + off;
        // the item runs to the next item (the sorted starts), or the record's end
        let k = starts.partition_point(|&s| s <= at);
        let end = starts.get(k).copied().unwrap_or(len);
        Ok(Entry { flags, item: Some(slice_clamped(d, crate::worksheet::ix(at), crate::worksheet::ix(end))) })
    };
    let mut columns = Vec::with_capacity(cols as usize);
    for c in 0..cols {
        columns.push(entry(c)?);
    }
    let mut row_heads = Vec::with_capacity(rows as usize);
    let mut cells = Vec::with_capacity(rows as usize);
    for r in 0..rows {
        let e = row_entry(cols, r);
        row_heads.push(entry(e)?);
        let mut line = Vec::with_capacity(cols as usize);
        for c in 0..cols {
            line.push(entry(e + 1 + c)?);
        }
        cells.push(line);
    }
    Ok(Some(SheetItems { head: slice_clamped(d, 0, SHEET_TABLE as usize), cols, rows, columns, row_heads, cells }))
}

/// laySheet: the record's bytes: head, table, then the items in entry order, the end entry last.
pub fn lay_sheet(s: &SheetItems) -> Result<Vec<u8>, String> {
    if s.head.len() != SHEET_TABLE as usize {
        return Err("the head must be the record's first SHEET_TABLE bytes".into());
    }
    if s.columns.len() as u64 != s.cols || s.row_heads.len() as u64 != s.rows || s.cells.len() as u64 != s.rows {
        return Err("the model's counts disagree with its entries".into());
    }
    if s.cells.iter().any(|line| line.len() as u64 != s.cols) {
        return Err("every row has one cell entry per column".into());
    }
    let mut parts: Vec<&Entry> = s.columns.iter().collect();
    for r in 0..s.rows as usize {
        parts.push(&s.row_heads[r]);
        parts.extend(s.cells[r].iter());
    }
    let n = entry_count(s.cols, s.rows);
    let mut table = vec![0u8; (8 * n) as usize];
    let mut items_out: Vec<&[u8]> = Vec::new();
    let mut at = SHEET_TABLE + 8 * n;
    for (i, e) in parts.iter().enumerate() {
        let i = i as u64;
        set_num(&mut table, (8 * i) as usize, 4, e.flags)?;
        if let Some(it) = &e.item {
            set_num(&mut table, (8 * i + 4) as usize, 4, (at - SHEET_BASE) as f64)?;
            items_out.push(it);
            at += it.len() as u64;
        }
    }
    set_num(&mut table, (8 * (n - 1) + 4) as usize, 4, (at - SHEET_BASE) as f64)?;
    let mut head = s.head.clone();
    set_num(&mut head, SHEET_COUNTS as usize, 2, s.cols as f64)?;
    set_num(&mut head, SHEET_COUNTS as usize + 2, 2, s.rows as f64)?;
    let mut parts_out: Vec<&[u8]> = vec![head.as_slice(), table.as_slice()];
    parts_out.extend(items_out);
    let mut out = concat(&parts_out);
    let len = out.len() as u64;
    out[..8].copy_from_slice(&len.to_le_bytes());
    Ok(out)
}

/// `resultBytes`: a cached result's 34 bytes: the kind, then the value at +2. `old` keeps the bytes a refresh doesn't change.
fn result_bytes(cached: &Cached, old: &[u8]) -> Result<Vec<u8>, String> {
    let mut out = slice_clamped(old, 0, RESULT_SIZE);
    match cached {
        Cached::Num(v) => {
            if !v.is_finite() {
                return Err("number out of range".into());
            }
            if out.first() == Some(&RESULT_INT) && v.fract() == 0.0 && v.abs() <= 0x7fff_ffff as f64 {
                put_byte(&mut out, 0, RESULT_INT);
                set_num(&mut out, 2, 4, *v)?;
            } else {
                put_byte(&mut out, 0, RESULT_REAL);
                set_f64_at(&mut out, 2, *v)?;
            }
            Ok(out)
        }
        Cached::Bool(b) => result_bytes(&Cached::Num(if *b { 1.0 } else { 0.0 }), old),
        Cached::TextResult(t) => {
            put_byte(&mut out, 0, RESULT_TEXT);
            set_f64_at(&mut out, 2, *t)?;
            Ok(out)
        }
        Cached::Other => {
            put_byte(&mut out, 0, RESULT_TEXT);
            set_f64_at(&mut out, 2, 0.0)?;
            Ok(out)
        }
    }
}

/// The 0x6a format of the nearest cell in the column (plain rows first, then any), unmerged, with its flags.
fn format_source(s: &SheetItems, row: usize, col: usize) -> Result<(Vec<u8>, f64), String> {
    let take = |e: &Entry| -> (Vec<u8>, f64) {
        let it = e.item.as_ref().expect("an entry with an item");
        let mut format = slice_clamped(it, 0, FORMAT_SIZE as usize);
        fill_zero(&mut format, MERGED, MERGE_END);
        (format, e.flags)
    };
    for k in 1..s.rows as i64 {
        for r in [row as i64 - k, row as i64 + k] {
            if r < 0 || r >= s.rows as i64 {
                continue;
            }
            if is_database_head(&s.row_heads[r as usize])? {
                continue;
            }
            let e = &s.cells[r as usize][col];
            if e.item.is_some() {
                return Ok(take(e));
            }
        }
    }
    for line in &s.cells {
        for e in line {
            if e.item.is_some() {
                return Ok(take(e));
            }
        }
    }
    Err("this worksheet has no cell to copy a format from".into())
}

/// setFormulaCell: makes a cell a formula cell. Its format is kept if the cell exists, else copied from the nearest cell
/// of its column (unmerged). A formula cell on a plain row is entry flags 4 when new; a database header cell's flags are
/// passed in `like`. An existing formula cell keeps its spare byte and the result bytes the new result doesn't set.
pub fn set_formula_cell(s: &SheetItems, row: f64, col: f64, tokens: &[u8], cached: &Cached, like: &Like) -> Result<SheetItems, String> {
    let mut next = s.clone();
    set_formula_cell_in(&mut next, row, col, tokens, cached, like)?;
    Ok(next)
}

/// setFormulaCell on `s` itself (the TypeScript's copy of the grid is made where the caller keeps the old one): nothing
/// changes when it fails.
pub fn set_formula_cell_in(s: &mut SheetItems, row: f64, col: f64, tokens: &[u8], cached: &Cached, like: &Like) -> Result<(), String> {
    let (r, c) = check_cell(s, row, col)?;
    let n = tokens.len();
    if n < 2 || tokens[n - 2] != 0x90 || tokens[n - 1] != 0x06 {
        return Err("formula tokens end 0x90 0x06".into());
    }
    let cur = s.cells[r][c].clone();
    let in_db = is_database_head(&s.row_heads[r])?;
    let mut spare = 0u8;
    let mut old = vec![0u8; RESULT_SIZE];
    let mut format: Vec<u8>;
    let mut flags: f64;
    match &cur.item {
        Some(item) => {
            format = slice_clamped(item, 0, FORMAT_SIZE as usize);
            flags = cur.flags;
            if item.get(FORMAT_SIZE as usize) == Some(&KIND_FORMULA) {
                spare = item.get(FORMAT_SIZE as usize + 1).copied().unwrap_or(0);
                old = slice_clamped(item, FORMAT_SIZE as usize + 6, FORMAT_SIZE as usize + 6 + RESULT_SIZE);
            }
        }
        None => {
            let (f, _) = format_source(s, r, c)?;
            format = f;
            flags = if in_db { 0.0 } else { PLAIN_FORMULA_FLAGS };
        }
    }
    if !matches!(like.flags, Value::Undefined) {
        flags = num(&like.flags);
    }
    if !matches!(like.number_format, Value::Undefined) {
        put8(&mut format, 0x0a, num(&like.number_format));
    }
    if !matches!(like.accuracy, Value::Undefined) {
        put8(&mut format, 0x0b, num(&like.accuracy));
    }
    let mut value = vec![0u8; 6 + RESULT_SIZE + n];
    value[0] = KIND_FORMULA;
    value[1] = spare;
    set_num(&mut value, 2, 4, n as f64)?;
    set_bytes(&mut value, 6, &result_bytes(cached, &old)?)?;
    set_bytes(&mut value, 6 + RESULT_SIZE, tokens)?;
    let item = concat(&[format.as_slice(), value.as_slice()]);
    s.cells[r][c] = Entry { flags, item: Some(item) };
    Ok(())
}

/// setCachedResult: only the cached result of an existing formula cell changes.
pub fn set_cached_result(s: &SheetItems, row: f64, col: f64, cached: &Cached) -> Result<SheetItems, String> {
    let mut next = s.clone();
    set_cached_result_in(&mut next, row, col, cached)?;
    Ok(next)
}

/// setCachedResult on `s` itself: nothing changes when it fails.
pub fn set_cached_result_in(s: &mut SheetItems, row: f64, col: f64, cached: &Cached) -> Result<(), String> {
    let (r, c) = check_cell(s, row, col)?;
    let cur = s.cells[r][c].clone();
    let mut item = match &cur.item {
        Some(it) if it.get(FORMAT_SIZE as usize) == Some(&KIND_FORMULA) => it.clone(),
        _ => return Err("not a formula cell".into()),
    };
    let at = FORMAT_SIZE as usize + 6;
    let result = result_bytes(cached, &slice_clamped(&item, at, at + RESULT_SIZE))?;
    set_bytes(&mut item, at, &result)?;
    s.cells[r][c] = Entry { flags: cur.flags, item: Some(item) };
    Ok(())
}

/// setDatabaseRow: makes worksheet row `row` a database row: a plain row with no cells (or a database row already), its
/// height, top and w kept, its header 18 bytes and criteria, and each column's header cell. Columns given null lose their
/// cell. The block itself is the caller's (buildBlock).
pub fn set_database_row(s: &SheetItems, row: f64, def: &DatabaseDef) -> Result<SheetItems, String> {
    let r = check_row(s, row)?;
    if def.columns.len() as u64 != s.cols {
        return Err("one column definition per column".into());
    }
    let head = s.row_heads[r].clone();
    let head_item = match &head.item {
        Some(h) => h.clone(),
        None => return Err("this row has no header".into()),
    };
    let kind = rd16(&head_item, 0)?;
    let was_db = kind == ROW_DATABASE;
    if kind != ROW_PLAIN && !was_db {
        return Err("only a plain row or a database row can hold a database".into());
    }
    if !was_db && s.cells[r].iter().any(|e| e.item.is_some()) {
        return Err("the row has cells: a database row must be a plain row with no cells".into());
    }
    let mut hb = vec![0u8; 18 + def.criteria.len()];
    set_num(&mut hb, 0, 2, ROW_DATABASE as f64)?;
    set_num(&mut hb, 2, 2, rd16(&head_item, 2)? as f64)?;
    set_num(&mut hb, 4, 2, rd16(&head_item, 4)? as f64)?;
    set_num(&mut hb, 6, 2, rd16(&head_item, 6)? as f64)?;
    set_num(&mut hb, 8, 4, def.block)?;
    set_num(&mut hb, 12, 2, def.subrows)?;
    set_num(&mut hb, 14, 4, def.criteria.len() as f64)?;
    set_bytes(&mut hb, 18, &def.criteria)?;
    let row_flags = match def.row_flags {
        Some(f) => f,
        None => {
            if was_db {
                head.flags
            } else {
                DATABASE_ROW_FLAGS
            }
        }
    };
    let mut next = with_row_head(s, r, Entry { flags: row_flags, item: Some(hb) });
    for (c, col) in def.columns.iter().enumerate() {
        match col {
            Some(col) => {
                let cached = if col.text_kind { Cached::TextResult(col.cached) } else { Cached::Num(col.cached) };
                let like = Like { number_format: Value::Undefined, accuracy: Value::Undefined, flags: Value::Num(col.flags) };
                next = set_formula_cell(&next, row, c as f64, &col.tokens, &cached, &like)?;
            }
            None => {
                // the cell goes; its entry keeps its flags (an empty entry can carry some: 4 in the files)
                let flags = next.cells[r][c].flags;
                next = with_cell(&next, r, c, Entry { flags, item: None });
            }
        }
    }
    Ok(next)
}

/// deletedBlocks: the name indices of the blocks of the database rows in [at, at + count): the caller removes them.
pub fn deleted_blocks(s: &SheetItems, at: f64, count: f64) -> Result<Vec<f64>, String> {
    let mut out = Vec::new();
    let end = js::min(s.rows as f64, at + count);
    let mut r = at;
    while r < end {
        let e = &s.row_heads[r as usize];
        if is_database_head(e)? {
            out.push(rd32(e.item.as_ref().expect("a database head has an item"), 8)? as f64);
        }
        r += 1.0;
    }
    Ok(out)
}

/// The width of a new plain row: the first plain row's w (1 when there is none).
fn plain_w(s: &SheetItems) -> Result<u16, String> {
    for e in &s.row_heads {
        if let Some(it) = &e.item {
            if rd16(it, 0)? == ROW_PLAIN {
                return rd16(it, 6);
            }
        }
    }
    Ok(1)
}

/// shiftTop: an item's top (u16 at +4) moved by delta; past the u16 range it is refused.
fn shift_top(item: &[u8], delta: f64) -> Result<Vec<u8>, String> {
    let mut out = item.to_vec();
    let top = rd16(&out, 4)? as f64 + delta;
    if top < 0.0 || top > 0xffff as f64 {
        return Err("the rows are more than 65535 points tall".into());
    }
    set_num(&mut out, 4, 2, top)?;
    Ok(out)
}

/// remapMerges: each merged cell's range end (u16 at `at` and `at + 2`) through `map`; a range that vanishes is unmerged.
fn remap_merges(cells: &mut [Vec<Entry>], at: usize, map: &dyn Fn(f64, bool) -> f64) -> Result<(), String> {
    for line in cells.iter_mut() {
        for e in line.iter_mut() {
            let item = match &mut e.item {
                Some(it) => it,
                None => continue,
            };
            // `item[MERGED] === 0` is false past the end (undefined), so the TypeScript goes on
            if item.get(MERGED) == Some(&0) {
                continue;
            }
            let first = map(rd16(item, at as u64)? as f64, false);
            let last = map(rd16(item, at as u64 + 2)? as f64, true);
            if first < 1.0 || last < first {
                fill_zero(item, MERGED, MERGE_END);
            } else {
                set_num(item, at, 2, first)?;
                set_num(item, at + 2, 2, last)?;
            }
        }
    }
    Ok(())
}

fn insert_map(at: f64, count: f64) -> impl Fn(f64, bool) -> f64 {
    move |x, _| if x > at { x + count } else { x }
}

fn delete_map(at: f64, count: f64) -> impl Fn(f64, bool) -> f64 {
    move |x, last| {
        if x <= at {
            x
        } else if x > at + count {
            x - count
        } else if last {
            at
        } else {
            at + 1.0
        }
    }
}

/// insertRows: plain empty rows before row `at` (0 to rows); the rows after move down by their heights.
pub fn insert_rows(s: &SheetItems, at: f64, count: f64, height: f64) -> Result<SheetItems, String> {
    if !(is_int(at) && at >= 0.0 && at <= s.rows as f64) || !(count >= 1.0) || !(height >= 1.0 && height <= 0xffff as f64) {
        return Err("no such place for rows".into());
    }
    let w = plain_w(s)?;
    let at_u = at as usize;
    let mut base: f64 = 0.0;
    if at_u < s.rows as usize && s.row_heads[at_u].item.is_some() {
        base = rd16(s.row_heads[at_u].item.as_ref().expect("an item"), 4)? as f64;
    } else if s.rows > 0 {
        if let Some(last) = &s.row_heads[s.rows as usize - 1].item {
            base = rd16(last, 4)? as f64 + rd16(last, 2)? as f64;
        }
    }
    let mut news: Vec<Entry> = Vec::new();
    for i in 0..count as usize {
        let mut item = vec![0u8; 8];
        set_num(&mut item, 0, 2, ROW_PLAIN as f64)?;
        set_num(&mut item, 2, 2, height)?;
        set_num(&mut item, 4, 2, base + i as f64 * height)?;
        set_num(&mut item, 6, 2, w as f64)?;
        news.push(Entry { flags: 0.0, item: Some(item) });
    }
    let mut shifted: Vec<Entry> = Vec::with_capacity(s.row_heads.len());
    for (r, e) in s.row_heads.iter().enumerate() {
        match &e.item {
            Some(it) if r >= at_u => shifted.push(Entry { flags: e.flags, item: Some(shift_top(it, count * height)?) }),
            _ => shifted.push(e.clone()),
        }
    }
    let mut row_heads = shifted[..at_u].to_vec();
    row_heads.extend(news);
    row_heads.extend_from_slice(&shifted[at_u..]);
    let blank = vec![Entry::empty(); s.cols as usize];
    let mut cells: Vec<Vec<Entry>> = s.cells[..at_u].to_vec();
    for _ in 0..count as usize {
        cells.push(blank.clone());
    }
    cells.extend_from_slice(&s.cells[at_u..]);
    let rows_map = insert_map(at, count);
    remap_merges(&mut cells, MERGE_TOP, &|x, l| rows_map(x, l))?;
    Ok(SheetItems { head: s.head.clone(), cols: s.cols, rows: s.rows + count as u64, columns: s.columns.clone(), row_heads, cells })
}

/// deleteRows: rows [at, at + count) go. Rows after them move up by the removed heights: a database row's subrows count
/// too, from `heights` (by row, before the change).
pub fn delete_rows(s: &SheetItems, at: f64, count: f64, heights: &[(f64, Vec<f64>)]) -> Result<SheetItems, String> {
    if !(is_int(at) && at >= 0.0 && count >= 1.0 && at + count <= s.rows as f64) {
        return Err("no such rows".into());
    }
    let mut removed = 0.0;
    for r in at as usize..(at + count) as usize {
        let e = &s.row_heads[r];
        if let Some(it) = &e.item {
            removed += rd16(it, 2)? as f64;
        }
        if is_database_head(e)? {
            if let Some((_, hs)) = heights.iter().find(|(k, _)| *k == r as f64) {
                for h in hs {
                    removed += h;
                }
            }
        }
    }
    let (lo, hi) = (at as usize, (at + count) as usize);
    let mut row_heads: Vec<Entry> = Vec::new();
    for (r, e) in s.row_heads.iter().enumerate() {
        if r >= lo && r < hi {
            continue;
        }
        let i = row_heads.len();
        match &e.item {
            Some(it) if i >= lo => row_heads.push(Entry { flags: e.flags, item: Some(shift_top(it, -removed)?) }),
            _ => row_heads.push(e.clone()),
        }
    }
    let mut cells: Vec<Vec<Entry>> = s.cells.iter().enumerate().filter(|(r, _)| *r < lo || *r >= hi).map(|(_, l)| l.clone()).collect();
    let map = delete_map(at, count);
    remap_merges(&mut cells, MERGE_TOP, &|x, l| map(x, l))?;
    Ok(SheetItems { head: s.head.clone(), cols: s.cols, rows: s.rows - count as u64, columns: s.columns.clone(), row_heads, cells })
}

/// relayoutColumns: column lefts, the widths before each column.
fn relayout_columns(s: &mut SheetItems) -> Result<(), String> {
    let mut left: f64 = 0.0;
    for e in s.columns.iter_mut() {
        if let Some(it) = &mut e.item {
            if left > 0xffff as f64 {
                return Err("the columns are more than 65535 points wide".into());
            }
            set_num(it, 4, 2, left)?;
            left += rd16(it, 2)? as f64;
        }
    }
    Ok(())
}

/// insertColumns: plain empty columns before column `at`, each `width` points.
pub fn insert_columns(s: &SheetItems, at: f64, count: f64, width: f64) -> Result<SheetItems, String> {
    if !(is_int(at) && at >= 0.0 && at <= s.cols as f64) || !(count >= 1.0) || !(width >= 1.0 && width <= 0xffff as f64) {
        return Err("no such place for columns".into());
    }
    let at_u = at as usize;
    let mut news: Vec<Entry> = Vec::new();
    for _ in 0..count as usize {
        let mut item = vec![0u8; 6];
        set_num(&mut item, 0, 2, COLUMN as f64)?;
        set_num(&mut item, 2, 2, width)?;
        news.push(Entry { flags: 0.0, item: Some(item) });
    }
    let mut columns = s.columns[..at_u].to_vec();
    columns.extend(news);
    columns.extend_from_slice(&s.columns[at_u..]);
    let mut cells: Vec<Vec<Entry>> = Vec::with_capacity(s.cells.len());
    for line in &s.cells {
        let mut l = line[..at_u].to_vec();
        for _ in 0..count as usize {
            l.push(Entry::empty());
        }
        l.extend_from_slice(&line[at_u..]);
        cells.push(l);
    }
    let cols_map = insert_map(at, count);
    remap_merges(&mut cells, MERGE_LEFT, &|x, _| cols_map(x, false))?;
    let mut out = SheetItems { head: s.head.clone(), cols: s.cols + count as u64, rows: s.rows, columns, row_heads: s.row_heads.clone(), cells };
    relayout_columns(&mut out)?;
    Ok(out)
}

/// deleteColumns: columns [at, at + count) go.
pub fn delete_columns(s: &SheetItems, at: f64, count: f64) -> Result<SheetItems, String> {
    if !(is_int(at) && at >= 0.0 && count >= 1.0 && at + count <= s.cols as f64) {
        return Err("no such columns".into());
    }
    let (lo, hi) = (at as usize, (at + count) as usize);
    let columns: Vec<Entry> = s.columns.iter().enumerate().filter(|(c, _)| *c < lo || *c >= hi).map(|(_, e)| e.clone()).collect();
    let mut cells: Vec<Vec<Entry>> = s.cells.iter().map(|line| line.iter().enumerate().filter(|(c, _)| *c < lo || *c >= hi).map(|(_, e)| e.clone()).collect()).collect();
    let map = delete_map(at, count);
    remap_merges(&mut cells, MERGE_LEFT, &|x, l| map(x, l))?;
    let mut out = SheetItems { head: s.head.clone(), cols: s.cols - count as u64, rows: s.rows, columns, row_heads: s.row_heads.clone(), cells };
    relayout_columns(&mut out)?;
    Ok(out)
}

/// A value part as a cell holds it: kind, spare, length, result (kept when the kind is the same), then the text or the
/// 14 number bytes. The same bytes worksheet.ts's cellValue writes.
fn plain_value_bytes(value: &WVal, old: Option<&[u8]>) -> Result<Vec<u8>, String> {
    crate::worksheet::cell_value(value, old)
}

/// plainValue: a plain cell set to a text or a number, as writeWorksheetCell does, on the model. Formula cells are refused.
pub fn plain_value(s: &SheetItems, row: f64, col: f64, value: &WVal) -> Result<SheetItems, String> {
    let mut next = s.clone();
    plain_value_in(&mut next, row, col, value)?;
    Ok(next)
}

/// plainValue on `s` itself: nothing changes when it fails.
pub fn plain_value_in(s: &mut SheetItems, row: f64, col: f64, value: &WVal) -> Result<(), String> {
    let (r, c) = check_cell(s, row, col)?;
    if is_database_head(&s.row_heads[r])? {
        return Err("database rows can't be edited here".into());
    }
    let cur = s.cells[r][c].clone();
    if let Some(it) = &cur.item {
        if it.get(FORMAT_SIZE as usize) == Some(&KIND_FORMULA) {
            return Err("formula cells can't be edited here".into());
        }
    }
    let (format, flags, old): (Vec<u8>, f64, Option<Vec<u8>>) = match &cur.item {
        Some(it) => (slice_clamped(it, 0, FORMAT_SIZE as usize), cur.flags, Some(slice_clamped(it, FORMAT_SIZE as usize, it.len()))),
        None => {
            let (f, fl) = format_source(s, r, c)?;
            (f, fl, None)
        }
    };
    let bytes = plain_value_bytes(value, old.as_deref())?;
    s.cells[r][c] = Entry { flags, item: Some(concat(&[format.as_slice(), bytes.as_slice()])) };
    Ok(())
}

/// subrowFormat: the one format every subrow cell of the public demo files has, byte 1 aside (uninitialised there, 0 here).
/// It is not the header cell's format: a worksheet image draws each subrow cell in its header cell's.
pub fn subrow_format() -> Vec<u8> {
    const HEX: &str = "06000000ffff0a0000000003000000000000000000000000000000000001000101010200000000000000000100000000000000000001000000000000000000010000000000000000000100000000200020000000000000000000020100000200000000000000f03f0001";
    let mut out = vec![0u8; FORMAT_SIZE as usize];
    for (i, o) in out.iter_mut().enumerate() {
        *o = u8::from_str_radix(HEX.get(2 * i..2 * i + 2).unwrap_or("00"), 16).unwrap_or(0);
    }
    out
}

/// blockCell: a value as a block cell: reuses the old cell when the value is the same, else a new one (i32 when `int`
/// and whole). None for null and for any object.
fn block_cell(v: &Value, old: Option<&Cell>, format: Option<&[u8]>, int: bool) -> Result<Option<Cell>, String> {
    let old_text = |c: &Cell| matches!(c.value, CVal::Text(_));
    match v {
        Value::Null | Value::Obj(_) | Value::Arr(_) | Value::Bytes(_) | Value::Nums(_) | Value::F32s(_) | Value::F64s(_) | Value::U16s(_) | Value::U32s(_) | Value::I32s(_) | Value::Map(_) => Ok(None),
        Value::Undefined => Err(rodeo_format::wasm::to_typescript("an undefined value in a block cell")),
        Value::Str(_) | Value::Str16(_) => {
            let units = CVal::from_value(v);
            if let Some(o) = old {
                if o.raw.is_some() && matches!(&units, CVal::Text(u) if u.is_empty()) {
                    return Ok(Some(o.clone()));
                }
                if o.raw.is_none() && o.value == units {
                    return Ok(Some(o.clone()));
                }
            }
            let fmt = match format.map(|f| f.to_vec()).or_else(|| old.map(|o| o.format.clone())) {
                Some(f) => f,
                None => return Err("no format for a new cell".into()),
            };
            let tail = match old {
                Some(o) if o.raw.is_none() && old_text(o) => o.tail.clone(),
                _ => vec![0u8; 2],
            };
            Ok(Some(Cell {
                format: fmt,
                value: units,
                int: false,
                spare: old.map_or(0.0, |o| o.spare),
                flags: old.map_or(0.0, |o| o.flags),
                tail,
                raw: None,
            }))
        }
        _ => {
            let n = match v {
                Value::Bool(b) => {
                    if *b {
                        1.0
                    } else {
                        0.0
                    }
                }
                other => num(other),
            };
            if let Some(o) = old {
                if o.raw.is_none() && matches!(o.value, CVal::Num(x) if x == n) {
                    return Ok(Some(o.clone()));
                }
            }
            let fmt = match format.map(|f| f.to_vec()).or_else(|| old.map(|o| o.format.clone())) {
                Some(f) => f,
                None => return Err("no format for a new cell".into()),
            };
            let as_int = int && is_int(n) && n.abs() <= 0x7fff_ffff as f64;
            Ok(Some(Cell {
                format: fmt,
                value: CVal::Num(n),
                int: as_int,
                spare: old.map_or(0.0, |o| o.spare),
                flags: old.map_or(0.0, |o| o.flags),
                tail: Vec::new(),
                raw: None,
            }))
        }
    }
}

/// defaultBlockHead: a new block's header: its first 16 bytes, then zeros with the four empty-bounds f64 (±DBL_MAX).
fn default_block_head() -> Vec<u8> {
    let mut head = vec![0u8; BLOCK_HEAD];
    head[..16].copy_from_slice(&BLOCK_HEAD_START);
    let signs = [-1.0f64, 1.0, 1.0, -1.0];
    for (i, at) in [0x18usize, 0x20, 0x28, 0x30].iter().enumerate() {
        head[*at..*at + 8].copy_from_slice(&(signs[i] * f64::MAX).to_le_bytes());
    }
    head
}

/// buildBlock: a database block's record bodies from the model. With `prev` (the block as read), each subrow takes its
/// old height, w, cells and flags at its index, so the same values give the same bytes; without it, the given heights and
/// w (or the defaults) are used.
pub fn build_block(prev: Option<&Row>, next: &BlockNext) -> Result<(Vec<u8>, Vec<u8>, Vec<u8>), String> {
    let cols = next.cols;
    if next.formats.len() != cols {
        return Err("one format per column".into());
    }
    let int_col: Vec<bool> = (0..cols)
        .map(|c| match next.int_columns.as_ref().and_then(|l| l.get(c)) {
            Some(&b) => b,
            None => prev.is_some_and(|p| p.subrows.iter().any(|x| x.cells.get(c).and_then(|cc| cc.as_ref()).is_some_and(|cc| cc.int))),
        })
        .collect();
    let mut subrows: Vec<Subrow> = Vec::with_capacity(next.subrows.len());
    let mut top = next.first_top;
    for (i, sr) in next.subrows.iter().enumerate() {
        if sr.values.len() != cols {
            return Err("each subrow has one value per column".into());
        }
        let old = prev.and_then(|p| p.subrows.get(i));
        let height = sr.height.or(old.map(|o| o.height)).unwrap_or(next.subrow_height);
        let w = sr.w.or(old.map(|o| o.w)).or(prev.and_then(|p| p.subrows.first()).map(|s| s.w)).unwrap_or(0.0);
        if top > 0xffff as f64 {
            return Err("the subrows are more than 65535 points tall".into());
        }
        let mut cells: Vec<Option<Cell>> = Vec::with_capacity(cols);
        for (c, v) in sr.values.iter().enumerate() {
            let old_cell = old.and_then(|o| o.cells.get(c)).and_then(|x| x.as_ref());
            cells.push(block_cell(v, old_cell, next.formats[c].as_deref(), int_col[c])?);
        }
        subrows.push(Subrow {
            head: vec![0u8; 12],
            height,
            top,
            w,
            group: if sr.refs.len() > 1 { GROUP_MANY } else { 0.0 },
            flags: old.map_or(0.0, |o| o.flags),
            cells,
        });
        top += height;
    }
    let row = Row {
        row: -1.0,
        height: 0.0,
        top: 0.0,
        w: 0.0,
        block: next.block,
        criteria: Vec::new(),
        row_flags: 0.0,
        columns: (0..cols).map(|_| column_of(0.0, None)).collect::<Vec<Column>>(),
        subrows,
        order: next.order.clone(),
        objects: Vec::new(),
        block_head: match prev {
            Some(p) => p.block_head.clone(),
            None => default_block_head(),
        },
        block_column_flags: match prev {
            Some(p) if p.block_column_flags.len() == cols => p.block_column_flags.clone(),
            _ => vec![0.0; cols],
        },
    };
    let mut objects: Vec<Object> = Vec::new();
    for (i, sr) in next.subrows.iter().enumerate() {
        for &r in &sr.refs {
            objects.push(Object { subrow: i as f64, reference: r, tag: OBJECT_TAG });
        }
    }
    Ok((block_body(&row)?, order_body(&next.order)?, objects_body(&objects)?))
}

// ---- the probe operations (300 to 313) -------------------------------------------------------------------------------

/// The operations this module answers (the probe ops of worksheetItems.ts's exports):
///   300 readSheet(d)                          -> SheetItems | null
///   301 laySheet(s)                           -> Uint8Array
///   302 retop(s, subrowHeights)               -> SheetItems
///   303 setFormulaCell(s, row, col, tokens, cached, like)  -> SheetItems
///   304 setCachedResult(s, row, col, cached) -> SheetItems
///   305 setDatabaseRow(s, row, def)           -> SheetItems
///   306 deletedBlocks(s, at, count)           -> number[]
///   307 insertRows(s, at, count, height)      -> SheetItems
///   308 deleteRows(s, at, count, subrowHeights) -> SheetItems
///   309 insertColumns(s, at, count, width)    -> SheetItems
///   310 deleteColumns(s, at, count)           -> SheetItems
///   311 plainValue(s, row, col, value)        -> SheetItems
///   312 subrowFormat()                        -> Uint8Array
///   313 buildBlock(prev, next)                -> {body, order, objects}
fn call_inner(op: u32, input: &Value) -> Result<Value, String> {
    let arg = |i: usize| input.at(i);
    let heights = |v: &Value| -> Vec<(f64, Vec<f64>)> { v.entries().into_iter().map(|(k, h)| (num(k), h.nums().unwrap_or_default())).collect() };
    Ok(match op {
        300 => match read_sheet(arg(0).as_bytes().unwrap_or(&[]))? {
            Some(s) => s.to_value(),
            None => Value::Null,
        },
        301 => Value::Bytes(lay_sheet(&SheetItems::from_value(arg(0)))?),
        302 => {
            // retop: a row's top is the heights above it, a database row's subrows' included
            let s = SheetItems::from_value(arg(0));
            let hs = heights(arg(1));
            retop(&s, &hs)?.to_value()
        }
        303 => {
            let s = SheetItems::from_value(arg(0));
            let cached = Cached::from_value(arg(4));
            let tokens = arg(3).as_bytes().unwrap_or(&[]).to_vec();
            set_formula_cell(&s, num(arg(1)), num(arg(2)), &tokens, &cached, &Like::from_value(arg(5)))?.to_value()
        }
        304 => {
            let s = SheetItems::from_value(arg(0));
            set_cached_result(&s, num(arg(1)), num(arg(2)), &Cached::from_value(arg(3)))?.to_value()
        }
        305 => {
            let s = SheetItems::from_value(arg(0));
            set_database_row(&s, num(arg(1)), &DatabaseDef::from_value(arg(2)))?.to_value()
        }
        306 => Value::Nums(deleted_blocks(&SheetItems::from_value(arg(0)), num(arg(1)), num(arg(2)))?),
        307 => insert_rows(&SheetItems::from_value(arg(0)), num(arg(1)), num(arg(2)), num(arg(3)))?.to_value(),
        308 => delete_rows(&SheetItems::from_value(arg(0)), num(arg(1)), num(arg(2)), &heights(arg(3)))?.to_value(),
        309 => insert_columns(&SheetItems::from_value(arg(0)), num(arg(1)), num(arg(2)), num(arg(3)))?.to_value(),
        310 => delete_columns(&SheetItems::from_value(arg(0)), num(arg(1)), num(arg(2)))?.to_value(),
        311 => {
            let s = SheetItems::from_value(arg(0));
            plain_value(&s, num(arg(1)), num(arg(2)), &WVal::from_value(arg(3)))?.to_value()
        }
        312 => Value::Bytes(subrow_format()),
        313 => {
            let prev = match arg(0) {
                Value::Undefined | Value::Null => None,
                p => Some(Row::from_value(p)),
            };
            let (body, order, objects) = build_block(prev.as_ref(), &BlockNext::from_value(arg(1)))?;
            Obj::new().set("body", Value::Bytes(body)).set("order", Value::Bytes(order)).set("objects", Value::Bytes(objects)).into()
        }
        _ => return Err(format!("no worksheet items operation {op}")),
    })
}

/// retop: each row's top is the heights above it (a plain row's height, a database row's plus its subrows'), then the
/// columns' lefts follow.
pub fn retop(s: &SheetItems, subrow_heights: &[(f64, Vec<f64>)]) -> Result<SheetItems, String> {
    let mut top: f64 = 0.0;
    let mut row_heads: Vec<Entry> = Vec::with_capacity(s.row_heads.len());
    for (r, e) in s.row_heads.iter().enumerate() {
        let it = match &e.item {
            None => {
                row_heads.push(e.clone());
                continue;
            }
            Some(it) => it,
        };
        let mut item = it.clone();
        if top > 0xffff as f64 {
            return Err("the rows are more than 65535 points tall".into());
        }
        set_num(&mut item, 4, 2, top)?;
        top += rd16(&item, 2)? as f64;
        if is_database_head(e)? {
            if let Some((_, hs)) = subrow_heights.iter().find(|(k, _)| *k == r as f64) {
                for h in hs {
                    top += h;
                }
            }
        }
        row_heads.push(Entry { flags: e.flags, item: Some(item) });
    }
    let mut out = SheetItems { head: s.head.clone(), cols: s.cols, rows: s.rows, columns: s.columns.clone(), row_heads, cells: s.cells.clone() };
    relayout_columns(&mut out)?;
    Ok(out)
}

/// The probe operations, guarded: an input the TypeScript throws on goes to the TypeScript (shape.rs).
pub fn call(op: u32, input: &Value) -> Result<Value, String> {
    shape_guard(|| call_inner(op, input))
}
