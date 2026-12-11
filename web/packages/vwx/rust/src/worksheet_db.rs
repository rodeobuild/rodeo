//! worksheetDb.ts in Rust: the database rows of worksheets (the header row of each, a type-4 row in the worksheet record),
//! their blocks (a type-60 child: the subrows), and the block's type-61 (order) and type-124 (objects) children. Step for
//! step from ../../src/worksheetDb.ts, whose facts and layouts are written at its top.
//!
//! The cell text is UTF-16 code units, kept as they are (a lone surrogate too, as worksheetDb's utf16 keeps it: no
//! decoder), and a cell's value is a number or such text. The TypeScript's `end()` of a raw cell (the next item's start)
//! is answered from one sorted list of the block's item starts instead of a scan of all entries per cell: the same
//! position, with a cell count times the entry count no longer spent (see worksheetDb.ts, readBlock).

use crate::jsx::{put8, set_bytes, set_num, slice_clamped};
use crate::shape::{arr_of, prop_of, shape_guard}; use crate::types::{num};
use crate::worksheet::{cell_at, grid_at, row_at, rd16, rd32, rd8, rdf64, rdi32, ix, BLOCK_COUNTS, BLOCK_TABLE, FORMAT_SIZE, ROW_DATABASE, SHEET_COUNTS, SHEET_TABLE};
use rodeo_format::js;
use rodeo_format::{Obj, Value};

/// bytes before a record's body (length u64, type, name index, class ...)
pub const RECORD_HEADER: u64 = 0x50;
/// a database row's header bytes before its criteria
const ROW_HEAD: usize = 18;
/// a subrow's header bytes before its first cell
const SUBROW_HEAD: usize = 12;
const SUBROW_KIND: u16 = 3;
const SORTED: i32 = 0x10;
const SUMMARIZE: i32 = 0x8;
const SUM: i32 = 0x40;
const CELL_REAL: u8 = 0;
const CELL_TEXT: u8 = 5;
const CELL_INT: u8 = 7;

/// A cell's value: text (UTF-16 code units, as they are), or a number.
#[derive(Clone, Debug, PartialEq)]
pub enum CVal {
    Text(Vec<u16>),
    Num(f64),
}

impl CVal {
    fn to_value(&self) -> Value {
        match self {
            CVal::Text(u) => js::string_from_utf16(u),
            CVal::Num(n) => Value::Num(*n),
        }
    }

    pub fn from_value(v: &Value) -> CVal {
        match v {
            Value::Str16(u) => CVal::Text(u.clone()),
            Value::Str(s) => CVal::Text(s.encode_utf16().collect()),
            other => CVal::Num(num(other)),
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Cell {
    /// the 0x6a format bytes; byte 1 is uninitialised (kept from the model)
    pub format: Vec<u8>,
    pub value: CVal,
    pub int: bool,
    /// the byte after the kind (uninitialised; kept from the model)
    pub spare: f64,
    pub flags: f64,
    /// text cells: the 2 bytes after the UTF-16 text (uninitialised; kept from the model)
    pub tail: Vec<u8>,
    /// cells of an undecoded layout (kind 4): their bytes, written back as they are
    pub raw: Option<Vec<u8>>,
}

impl Cell {
    pub fn to_value(&self) -> Value {
        Obj::new()
            .set("format", Value::Bytes(self.format.clone()))
            .set("value", self.value.to_value())
            .set("int", self.int)
            .set("spare", self.spare)
            .set("flags", self.flags)
            .set("tail", Value::Bytes(self.tail.clone()))
            .set("raw", self.raw.clone().map_or(Value::Null, Value::Bytes))
            .into()
    }

    pub fn from_value(v: &Value) -> Option<Cell> {
        if matches!(v, Value::Undefined | Value::Null) {
            return None;
        }
        Some(Cell {
            format: prop_of(v, "format").as_bytes().unwrap_or(&[]).to_vec(),
            value: CVal::from_value(prop_of(v, "value")),
            int: matches!(prop_of(v, "int"), Value::Bool(true)),
            spare: num(prop_of(v, "spare")),
            flags: num(prop_of(v, "flags")),
            tail: prop_of(v, "tail").as_bytes().unwrap_or(&[]).to_vec(),
            raw: prop_of(v, "raw").as_bytes().map(|b| b.to_vec()),
        })
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Subrow {
    /// the 12 header bytes as read
    pub head: Vec<u8>,
    pub height: f64,
    pub top: f64,
    pub w: f64,
    /// u32 at +8: 0xffffffff for a subrow holding several objects, 0 for one object
    pub group: f64,
    /// the subrow's table entry flags
    pub flags: f64,
    /// one per column, None where the cell is empty
    pub cells: Vec<Option<Cell>>,
}

impl Subrow {
    fn to_value(&self) -> Value {
        Obj::new()
            .set("head", Value::Bytes(self.head.clone()))
            .set("height", self.height)
            .set("top", self.top)
            .set("w", self.w)
            .set("group", self.group)
            .set("flags", self.flags)
            .set("cells", Value::Arr(self.cells.iter().map(|c| c.as_ref().map_or(Value::Null, |c| c.to_value())).collect()))
            .into()
    }

    fn from_value(v: &Value) -> Subrow {
        Subrow {
            head: prop_of(v, "head").as_bytes().unwrap_or(&[]).to_vec(),
            height: num(prop_of(v, "height")),
            top: num(prop_of(v, "top")),
            w: num(prop_of(v, "w")),
            group: num(prop_of(v, "group")),
            flags: num(prop_of(v, "flags")),
            cells: arr_of(prop_of(v, "cells")).iter().map(Cell::from_value).collect(),
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Column {
    pub flags: f64,
    pub summarize: bool,
    pub sort: &'static str,
    pub precedence: f64,
    pub sum: bool,
    /// the header cell's cached result: its kind and the number at +2, or None
    pub result: Option<(f64, f64)>,
}

/// columnOf: a header cell's flags and cached result, read as the column's sort, summary and sum.
pub fn column_of(flags: f64, result: Option<(f64, f64)>) -> Column {
    let f = js::to_int32(flags);
    let sorted = f & SORTED != 0;
    Column {
        flags,
        summarize: f & SUMMARIZE != 0,
        sort: if sorted { "ascending" } else { "none" },
        precedence: if sorted { (js::to_uint32(flags) >> 16) as f64 } else { 0.0 },
        sum: f & SUM != 0,
        result,
    }
}

impl Column {
    fn to_value(&self) -> Value {
        Obj::new()
            .set("flags", self.flags)
            .set("summarize", self.summarize)
            .set("sort", self.sort)
            .set("precedence", self.precedence)
            .set("sum", self.sum)
            .set(
                "result",
                match self.result {
                    Some((k, v)) => Obj::new().set("kind", k).set("value", v).into(),
                    None => Value::Null,
                },
            )
            .into()
    }

    fn from_value(v: &Value) -> Column {
        let result = match prop_of(v, "result") {
            Value::Undefined | Value::Null => None,
            r => Some((num(prop_of(r, "kind")), num(prop_of(r, "value")))),
        };
        column_of(num(prop_of(v, "flags")), result)
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Object {
    /// 0-based subrow
    pub subrow: f64,
    /// the object record's +0x1a name index (0 for an unnamed object)
    pub reference: f64,
    /// always 7 in the samples
    pub tag: f64,
}

impl Object {
    fn to_value(&self) -> Value {
        Obj::new().set("tag", self.tag).set("subrow", self.subrow).set("ref", self.reference).into()
    }

    fn from_value(v: &Value) -> Object {
        Object { subrow: num(prop_of(v, "subrow")), reference: num(prop_of(v, "ref")), tag: num(prop_of(v, "tag")) }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Row {
    /// 0-based worksheet row
    pub row: f64,
    pub height: f64,
    pub top: f64,
    /// the header's 4th u16
    pub w: f64,
    /// name index of the block (a type-60 child of the worksheet)
    pub block: f64,
    /// the criteria: the formula's token bytes (DATABASE(...))
    pub criteria: Vec<u8>,
    /// the row's table entry flags (6 or 0 in the samples)
    pub row_flags: f64,
    pub columns: Vec<Column>,
    pub subrows: Vec<Subrow>,
    /// 0-based subrow indices in display order
    pub order: Vec<f64>,
    pub objects: Vec<Object>,
    /// the block's bytes +0x50..+0x97 as read (its cols and rows are set from the model)
    pub block_head: Vec<u8>,
    /// the block's column table entries' flags
    pub block_column_flags: Vec<f64>,
}

impl Row {
    fn to_value(&self) -> Value {
        Obj::new()
            .set("row", self.row)
            .set("height", self.height)
            .set("top", self.top)
            .set("w", self.w)
            .set("block", self.block)
            .set("criteria", Value::Bytes(self.criteria.clone()))
            .set("rowFlags", self.row_flags)
            .set("columns", Value::Arr(self.columns.iter().map(|c| c.to_value()).collect()))
            .set("subrows", Value::Arr(self.subrows.iter().map(|s| s.to_value()).collect()))
            .set("order", Value::Nums(self.order.clone()))
            .set("objects", Value::Arr(self.objects.iter().map(|o| o.to_value()).collect()))
            .set("blockHead", Value::Bytes(self.block_head.clone()))
            .set("blockColumnFlags", Value::Nums(self.block_column_flags.clone()))
            .into()
    }

    pub fn from_value(v: &Value) -> Row {
        Row {
            row: num(prop_of(v, "row")),
            height: num(prop_of(v, "height")),
            top: num(prop_of(v, "top")),
            w: num(prop_of(v, "w")),
            block: num(prop_of(v, "block")),
            criteria: prop_of(v, "criteria").as_bytes().unwrap_or(&[]).to_vec(),
            row_flags: num(prop_of(v, "rowFlags")),
            columns: arr_of(prop_of(v, "columns")).iter().map(Column::from_value).collect(),
            subrows: arr_of(prop_of(v, "subrows")).iter().map(Subrow::from_value).collect(),
            order: prop_of(v, "order").nums().unwrap_or_default(),
            objects: arr_of(prop_of(v, "objects")).iter().map(Object::from_value).collect(),
            block_head: prop_of(v, "blockHead").as_bytes().unwrap_or(&[]).to_vec(),
            block_column_flags: prop_of(v, "blockColumnFlags").nums().unwrap_or_default(),
        }
    }
}

/// A block's records: its type-60 data, and its type-61 and type-124 children (None when absent).
pub struct BlockRecords<'a> {
    pub data: &'a [u8],
    pub order: Option<&'a [u8]>,
    pub objects: Option<&'a [u8]>,
}

/// utf16: UTF-16 code units from `at` (no BOM handling, a lone surrogate kept); a read past the data is a RangeError.
fn utf16(d: &[u8], at: u64, units: u64) -> Result<Vec<u16>, String> {
    let mut out = Vec::with_capacity(units.min(1 << 20) as usize);
    for k in 0..units {
        out.push(rd16(d, at + 2 * k)?);
    }
    Ok(out)
}

/// readCell: a block cell at p (its entry flags given). `end` answers the next item's start, for a raw cell.
fn read_cell(d: &[u8], p: u64, flags: f64, end: impl Fn() -> u64) -> Result<Cell, String> {
    let format = slice_clamped(d, ix(p), ix(p + FORMAT_SIZE));
    let kind = rd8(d, p + FORMAT_SIZE);
    let spare = rd8(d, p + FORMAT_SIZE + 1).unwrap_or(0) as f64;
    let at = p + FORMAT_SIZE + 2;
    let none = Vec::new();
    match kind {
        Some(CELL_TEXT) => {
            let units = rd32(d, at)? as u64;
            let tail_at = at + 4 + 2 * units;
            let value = utf16(d, at + 4, units)?;
            Ok(Cell { format, value: CVal::Text(value), int: false, spare, flags, tail: slice_clamped(d, ix(tail_at), ix(tail_at + 2)), raw: None })
        }
        Some(CELL_REAL) => Ok(Cell { format, value: CVal::Num(rdf64(d, at)?), int: false, spare, flags, tail: none, raw: None }),
        Some(CELL_INT) => Ok(Cell { format, value: CVal::Num(rdi32(d, at)? as f64), int: true, spare, flags, tail: none, raw: None }),
        _ => Ok(Cell { format, value: CVal::Text(Vec::new()), int: false, spare, flags, tail: none, raw: Some(slice_clamped(d, ix(p), ix(end()))) }),
    }
}

/// A block's parts as read: its header, its column entries' flags, and its subrows.
pub struct BlockRead {
    pub block_head: Vec<u8>,
    pub column_flags: Vec<f64>,
    pub subrows: Vec<Subrow>,
}

/// readBlock: a block's subrows and column entries, as read; None when the block can't be read.
pub fn read_block(data: &[u8]) -> Result<Option<BlockRead>, String> {
    let g = match grid_at(data, BLOCK_COUNTS, BLOCK_TABLE) {
        Some(g) => g,
        None => return Ok(None),
    };
    let block_head = slice_clamped(data, ix(RECORD_HEADER), ix(BLOCK_TABLE));
    let mut column_flags = Vec::new();
    for c in 0..g.cols {
        column_flags.push(rd32(data, g.table + 8 * c)? as f64);
    }
    // every item's start, sorted: a raw cell's item ends at the first start after it (or the record's end)
    let n = g.cols + g.rows * (g.cols + 1) + 1;
    let len = data.len() as u64;
    let mut starts: Vec<u64> = Vec::new();
    for i in 0..n {
        let off = rd32(data, g.table + 8 * i + 4)? as u64;
        if off != 0 {
            starts.push(g.table - 8 + off);
        }
    }
    starts.sort_unstable();
    let end_after = |p: u64| -> u64 {
        let k = starts.partition_point(|&s| s <= p);
        match starts.get(k) {
            Some(&s) if s < len => s,
            _ => len,
        }
    };
    let mut subrows: Vec<Subrow> = Vec::new();
    for s in 0..g.rows {
        let sh = match row_at(&g, s)? {
            Some(sh) => sh,
            None => return Ok(None),
        };
        if rd16(data, sh)? != SUBROW_KIND {
            return Ok(None);
        }
        let e = g.cols + s * (g.cols + 1);
        let mut cells: Vec<Option<Cell>> = Vec::with_capacity(g.cols as usize);
        for c in 0..g.cols {
            let p = match cell_at(&g, s, c)? {
                Some(p) => p,
                None => {
                    cells.push(None);
                    continue;
                }
            };
            let flags = rd32(data, g.table + 8 * (e + 1 + c))? as f64;
            cells.push(Some(read_cell(data, p, flags, || end_after(p))?));
        }
        subrows.push(Subrow {
            head: slice_clamped(data, ix(sh), ix(sh + SUBROW_HEAD as u64)),
            height: rd16(data, sh + 2)? as f64,
            top: rd16(data, sh + 4)? as f64,
            w: rd16(data, sh + 6)? as f64,
            group: rd32(data, sh + 8)? as f64,
            flags: rd32(data, g.table + 8 * e)? as f64,
            cells,
        });
    }
    Ok(Some(BlockRead { block_head, column_flags: column_flags, subrows }))
}

/// readOrder: subrow numbers (0-based) in display order from a type-61 record.
pub fn read_order(list: &[u8], rows: u64) -> Result<Vec<f64>, String> {
    let n = rd32(list, RECORD_HEADER)? as f64 - 1.0;
    if n != rows as f64 {
        return Ok((0..rows).map(|i| i as f64).collect());
    }
    let mut out = Vec::with_capacity(n as usize);
    for i in 0..n as u64 {
        out.push(rd16(list, RECORD_HEADER + 4 + 2 * i)? as f64 - 1.0);
    }
    Ok(out)
}

/// readObjects: the objects of a type-124 record, in the order stored.
pub fn read_objects(list: &[u8]) -> Result<Vec<Object>, String> {
    let n = rd16(list, RECORD_HEADER)? as u64;
    let mut out = Vec::with_capacity(n as usize);
    for i in 0..n {
        let q = RECORD_HEADER + 2 + 8 * i;
        out.push(Object { tag: rd16(list, q)? as f64, subrow: rd16(list, q + 2)? as f64 - 1.0, reference: rd32(list, q + 4)? as f64 });
    }
    Ok(out)
}

/// readDatabaseRows: the database rows of a worksheet record, each with its block (from `blocks`, keyed by the block's
/// name index). A row whose block is missing is left out.
pub fn read_database_rows(sheet: &[u8], blocks: &std::collections::HashMap<u64, BlockRecords>) -> Result<Vec<Row>, String> {
    let g = match grid_at(sheet, SHEET_COUNTS, SHEET_TABLE) {
        Some(g) => g,
        None => return Ok(Vec::new()),
    };
    let mut out = Vec::new();
    for r in 0..g.rows {
        let h = match row_at(&g, r)? {
            Some(h) => h,
            None => continue,
        };
        if rd16(sheet, h)? != ROW_DATABASE {
            continue;
        }
        let block_name = rd32(sheet, h + 8)? as f64;
        let block = match blocks.get(&js::map_key(block_name)) {
            Some(b) => b,
            None => continue,
        };
        let parsed = match read_block(block.data)? {
            Some(p) => p,
            None => continue,
        };
        let e = g.cols + r * (g.cols + 1);
        let mut columns = Vec::with_capacity(g.cols as usize);
        for c in 0..g.cols {
            let p = match cell_at(&g, r, c)? {
                Some(p) => p,
                None => {
                    columns.push(column_of(0.0, None));
                    continue;
                }
            };
            let rk = rd8(sheet, p + FORMAT_SIZE + 6);
            let value = if rk == Some(CELL_INT) { rdi32(sheet, p + FORMAT_SIZE + 8)? as f64 } else { rdf64(sheet, p + FORMAT_SIZE + 8)? };
            let flags = rd32(sheet, g.table + 8 * (e + 1 + c))? as f64;
            let result = match rk {
                Some(k) if k == CELL_REAL || k == CELL_TEXT || k == CELL_INT => Some((k as f64, value)),
                _ => None,
            };
            columns.push(column_of(flags, result));
        }
        let criteria_length = rd32(sheet, h + 14)? as u64;
        let subrow_count = parsed.subrows.len() as u64;
        out.push(Row {
            row: r as f64,
            height: rd16(sheet, h + 2)? as f64,
            top: rd16(sheet, h + 4)? as f64,
            w: rd16(sheet, h + 6)? as f64,
            block: rd32(sheet, h + 8)? as f64,
            criteria: slice_clamped(sheet, ix(h + ROW_HEAD as u64), ix(h + ROW_HEAD as u64 + criteria_length)),
            row_flags: rd32(sheet, g.table + 8 * e)? as f64,
            columns,
            order: match block.order {
                Some(o) => read_order(o, subrow_count)?,
                None => (0..subrow_count).map(|i| i as f64).collect(),
            },
            objects: match block.objects {
                Some(o) => read_objects(o)?,
                None => Vec::new(),
            },
            subrows: parsed.subrows,
            block_head: parsed.block_head,
            block_column_flags: parsed.column_flags,
        });
    }
    Ok(out)
}

/// databaseRowHeader: the worksheet row's header bytes: 18 bytes, then the criteria.
pub fn database_row_header(row: &Row) -> Result<Vec<u8>, String> {
    let mut out = vec![0u8; ROW_HEAD + row.criteria.len()];
    set_num(&mut out, 0, 2, ROW_DATABASE as f64)?;
    set_num(&mut out, 2, 2, row.height)?;
    set_num(&mut out, 4, 2, row.top)?;
    set_num(&mut out, 6, 2, row.w)?;
    set_num(&mut out, 8, 4, row.block)?;
    set_num(&mut out, 12, 2, row.subrows.len() as f64)?;
    set_num(&mut out, 14, 4, row.criteria.len() as f64)?;
    set_bytes(&mut out, ROW_HEAD, &row.criteria)?;
    Ok(out)
}

/// subrowHeader: a subrow's 12 header bytes.
pub fn subrow_header(s: &Subrow) -> Result<Vec<u8>, String> {
    let mut out = vec![0u8; SUBROW_HEAD];
    set_num(&mut out, 0, 2, SUBROW_KIND as f64)?;
    set_num(&mut out, 2, 2, s.height)?;
    set_num(&mut out, 4, 2, s.top)?;
    set_num(&mut out, 6, 2, s.w)?;
    set_num(&mut out, 8, 4, s.group)?;
    Ok(out)
}

/// cellBytes: a cell's bytes: format, kind, spare, and its value (text: u32 chars, UTF-16, 2 tail bytes; a number: f64,
/// or i32 for an int cell, which is then 0x72 bytes).
pub fn cell_bytes(c: &Cell) -> Result<Vec<u8>, String> {
    if let Some(raw) = &c.raw {
        return Ok(raw.clone());
    }
    let fmt = FORMAT_SIZE as usize;
    match &c.value {
        CVal::Text(units) => {
            let mut out = vec![0u8; fmt + 6 + 2 * units.len() + 2];
            set_bytes(&mut out, 0, &c.format)?;
            out[fmt] = CELL_TEXT;
            put8(&mut out, fmt + 1, c.spare);
            set_num(&mut out, fmt + 2, 4, units.len() as f64)?;
            for (i, &u) in units.iter().enumerate() {
                set_num(&mut out, fmt + 6 + 2 * i, 2, u as f64)?;
            }
            let tail_at = fmt + 6 + 2 * units.len();
            out[tail_at] = c.tail.first().copied().unwrap_or(0);
            out[tail_at + 1] = c.tail.get(1).copied().unwrap_or(0);
            Ok(out)
        }
        CVal::Num(v) => {
            let mut out = vec![0u8; fmt + 2 + 8];
            set_bytes(&mut out, 0, &c.format)?;
            out[fmt] = if c.int { CELL_INT } else { CELL_REAL };
            put8(&mut out, fmt + 1, c.spare);
            if c.int {
                set_num(&mut out, fmt + 2, 4, *v)?;
            } else {
                out[fmt + 2..fmt + 10].copy_from_slice(&v.to_le_bytes());
            }
            Ok(if c.int { out[..fmt + 6].to_vec() } else { out })
        }
    }
}

/// blockBody: the block record's bytes from +0x50 on: its header (72 bytes, cols and rows from the model), the entry
/// table, then the items in entry order (per row: subrow header, then its cells). Offsets in the table are from the
/// table's start minus 8, as the worksheet's are.
pub fn block_body(row: &Row) -> Result<Vec<u8>, String> {
    let cols = row.columns.len() as u64;
    let rows = row.subrows.len() as u64;
    let n = cols + rows * (cols + 1) + 1;
    let table_at = BLOCK_TABLE;
    let mut entries = vec![0u8; (8 * n) as usize];
    let mut items_out: Vec<Vec<u8>> = Vec::new();
    let mut at = table_at + 8 * n;
    let mut place = |entry: u64, flags: f64, bytes: Option<Vec<u8>>, entries: &mut Vec<u8>| -> Result<(), String> {
        set_num(entries, (8 * entry) as usize, 4, flags)?;
        if let Some(b) = bytes {
            set_num(entries, (8 * entry + 4) as usize, 4, (at - (table_at - 8)) as f64)?;
            at += b.len() as u64;
            items_out.push(b);
        }
        Ok(())
    };
    for c in 0..cols {
        place(c, row.block_column_flags.get(c as usize).copied().unwrap_or(0.0), None, &mut entries)?;
    }
    for (r, s) in row.subrows.iter().enumerate() {
        let r = r as u64;
        let e = cols + r * (cols + 1);
        place(e, s.flags, Some(subrow_header(s)?), &mut entries)?;
        for c in 0..cols {
            let cell = s.cells.get(c as usize).and_then(|x| x.as_ref());
            let flags = cell.map_or(0.0, |x| x.flags);
            let bytes = match cell {
                Some(x) => Some(cell_bytes(x)?),
                None => None,
            };
            place(e + 1 + c, flags, bytes, &mut entries)?;
        }
    }
    place(n - 1, 0.0, None, &mut entries)?;
    set_num(&mut entries, (8 * (n - 1) + 4) as usize, 4, (at - (table_at - 8)) as f64)?;
    // the record bytes up to the table, then the table and items, as one buffer from +0x50
    let mut out = vec![0u8; (at - RECORD_HEADER) as usize];
    let mut head = row.block_head.clone();
    set_num(&mut head, (BLOCK_COUNTS - RECORD_HEADER) as usize, 2, cols as f64)?;
    set_num(&mut head, (BLOCK_COUNTS + 2 - RECORD_HEADER) as usize, 2, rows as f64)?;
    set_bytes(&mut out, 0, &head)?;
    set_bytes(&mut out, (table_at - RECORD_HEADER) as usize, &entries)?;
    let mut pos = (table_at + 8 * n - RECORD_HEADER) as usize;
    for it in &items_out {
        set_bytes(&mut out, pos, it)?;
        pos += it.len();
    }
    Ok(out)
}

/// blockRecord: a whole type-60 record: the template's 0x50-byte header (length rewritten) and the body.
pub fn block_record(row: &Row, template: &[u8]) -> Result<Vec<u8>, String> {
    let body = block_body(row)?;
    let mut out = vec![0u8; RECORD_HEADER as usize + body.len()];
    let head = slice_clamped(template, 0, RECORD_HEADER as usize);
    set_bytes(&mut out, 0, &head)?;
    set_bytes(&mut out, RECORD_HEADER as usize, &body)?;
    let len = out.len() as u64;
    out[..8].copy_from_slice(&len.to_le_bytes());
    Ok(out)
}

/// orderBody: a type-61 record's body from +0x50: u32 n + 1, then n u16 1-based subrow numbers.
pub fn order_body(order: &[f64]) -> Result<Vec<u8>, String> {
    let mut out = vec![0u8; 4 + 2 * order.len()];
    set_num(&mut out, 0, 4, order.len() as f64 + 1.0)?;
    for (i, &s) in order.iter().enumerate() {
        set_num(&mut out, 4 + 2 * i, 2, s + 1.0)?;
    }
    Ok(out)
}

/// objectsBody: a type-124 record's body from +0x50: u16 n, then n entries of u16 tag, u16 subrow (1-based), u32 ref.
pub fn objects_body(objects: &[Object]) -> Result<Vec<u8>, String> {
    let mut out = vec![0u8; 2 + 8 * objects.len()];
    set_num(&mut out, 0, 2, objects.len() as f64)?;
    for (i, o) in objects.iter().enumerate() {
        set_num(&mut out, 2 + 8 * i, 2, o.tag)?;
        set_num(&mut out, 4 + 8 * i, 2, o.subrow + 1.0)?;
        set_num(&mut out, 6 + 8 * i, 4, o.reference)?;
    }
    Ok(out)
}

// ---- the probe operations (280 to 299) --------------------------------------------------------------------------------

/// The operations this module answers (the probe ops of worksheetDb.ts's exports):
///   280 readBlock(data)                       -> {blockHead, columnFlags, subrows} | null
///   281 readOrder(list, rows)                 -> number[]
///   282 readObjects(list)                     -> {tag, subrow, ref}[]
///   283 readDatabaseRows(sheet, blocks)       -> Row[]   (blocks: a Map of name index to {data, order, objects})
///   284 databaseRowHeader(row)                -> Uint8Array
///   285 subrowHeader(subrow)                  -> Uint8Array
///   286 cellBytes(cell)                       -> Uint8Array
///   287 blockBody(row)                        -> Uint8Array
///   288 blockRecord(row, template)            -> Uint8Array
///   289 orderBody(order)                      -> Uint8Array
///   290 objectsBody(objects)                  -> Uint8Array
fn call_inner(op: u32, input: &Value) -> Result<Value, String> {
    let arg = |i: usize| input.at(i);
    let bytes = |i: usize| arg(i).as_bytes().unwrap_or(&[]);
    Ok(match op {
        280 => match read_block(bytes(0))? {
            Some(b) => Obj::new()
                .set("blockHead", Value::Bytes(b.block_head))
                .set("columnFlags", Value::Nums(b.column_flags))
                .set("subrows", Value::Arr(b.subrows.iter().map(|s| s.to_value()).collect()))
                .into(),
            None => Value::Null,
        },
        281 => Value::Nums(read_order(bytes(0), num(arg(1)) as u64)?),
        282 => Value::Arr(read_objects(bytes(0))?.iter().map(|o| o.to_value()).collect()),
        283 => {
            let mut blocks = std::collections::HashMap::new();
            for (k, v) in arg(1).entries() {
                let key = js::map_key(num(k));
                let order = prop_of(v, "order").as_bytes();
                let objects = prop_of(v, "objects").as_bytes();
                blocks.insert(key, BlockRecords { data: prop_of(v, "data").as_bytes().unwrap_or(&[]), order, objects });
            }
            Value::Arr(read_database_rows(bytes(0), &blocks)?.iter().map(|r| r.to_value()).collect())
        }
        284 => Value::Bytes(database_row_header(&Row::from_value(arg(0)))?),
        285 => Value::Bytes(subrow_header(&Subrow::from_value(arg(0)))?),
        286 => match Cell::from_value(arg(0)) {
            Some(c) => Value::Bytes(cell_bytes(&c)?),
            None => return Err("a cell is not an object".into()),
        },
        287 => Value::Bytes(block_body(&Row::from_value(arg(0)))?),
        288 => Value::Bytes(block_record(&Row::from_value(arg(0)), bytes(1))?),
        289 => Value::Bytes(order_body(&arg(0).nums().unwrap_or_default())?),
        290 => {
            let objs: Vec<Object> = arr_of(arg(0)).iter().map(Object::from_value).collect();
            Value::Bytes(objects_body(&objs)?)
        }
        _ => return Err(format!("no worksheet database operation {op}")),
    })
}

/// The probe operations, guarded: an input the TypeScript throws on goes to the TypeScript (shape.rs).
pub fn call(op: u32, input: &Value) -> Result<Value, String> {
    shape_guard(|| call_inner(op, input))
}
