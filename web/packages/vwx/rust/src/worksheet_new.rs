//! worksheetNew.ts in Rust (ops 1413, 1414): the byte templates for a worksheet and a database row's block.
//!
//!   1413 blockTemplate(body, order, objects) -> [block, order list, objects list]   (Uint8Array x 3)
//!   1414 blankWorksheetTemplate() -> { sheet, children: [type-62 record, type-112 print child] }
//!
//! Every byte is a constant, as in worksheetNew.ts: the header runs, the print body and the cell format are the same
//! hex strings. Lengths are written as little-endian u64s, the next mark and the saved pointer placeholder as in the
//! TypeScript (records.ts's NEXT_MARK, 0x10000). The TypeScript throws if the cell format is not 148 bytes; it is a
//! constant here, so that cannot happen.

use rodeo_format::{Obj, Value};

use crate::worksheet::{ROW_PLAIN, SHEET_TABLE, WORKSHEET};

type R<T> = Result<T, String>;

/// records.ts's NEXT_MARK.
const NEXT_MARK: u64 = 0x0579_2ca4;
/// Saved pointer placeholder: nonzero, so instantiate gives the copy a fresh address.
const POINTER_PLACEHOLDER: u64 = 0x1_0000;
const COLUMN: u16 = 1;
const CHILD_CONTENTS: u8 = 0x3e;
const CHILD_PRINT: u8 = 0x70;
const BLOCK: u8 = 60;
const BLOCK_ORDER: u8 = 61;
const BLOCK_OBJECTS: u8 = 124;
/// A worksheet's format and result sizes (worksheet.ts's FORMAT_SIZE, RESULT_SIZE).
const FORMAT_SIZE: usize = 0x6a;
const RESULT_SIZE: usize = 34;

/// HEADER_RUNS in worksheetNew.ts: [offset, hex].
const HEADER_RUNS: [(usize, &str); 2] = [
    (0x50, "020000000e000101000101010001"),
    (
        0x68,
        "ffffffffffffefffffffffffffffef7fffffffffffffef7fffffffffffffefff000000002000a0009b01c3036b05030096000a0000000d00820001000100000001000100000001000400000001000100000064000000e0000200030048004800480048",
    ),
];

/// PRINT_BODY in worksheetNew.ts: the 86 bytes after a print child's header.
const PRINT_BODY: &str = "030000006400b5ffffffb5ffffff990c0000ab0900000000000000000000f20b0000600900002c012c01010064000100ffff000000010000000000000000000000000000000000000000000000000000000000000000";

/// CELL_FORMAT in worksheetNew.ts: a plain text cell's format (106 bytes).
const CELL_FORMAT: &str = "0500010000000c00010000030300000000000000000000000000000000010001010102000200020000000101009a0200020000000101009a0a00020000000101009a0a00020000000101009a000020002000000000000000000002000000020e000000000000f03f0101";

fn hex_bytes(hex: &str) -> Vec<u8> {
    (0..hex.len() / 2).map(|i| u8::from_str_radix(&hex[2 * i..2 * i + 2], 16).unwrap_or(0)).collect()
}

fn set_u16(d: &mut [u8], at: usize, v: u16) {
    d[at..at + 2].copy_from_slice(&v.to_le_bytes());
}

fn set_u32(d: &mut [u8], at: usize, v: u32) {
    d[at..at + 4].copy_from_slice(&v.to_le_bytes());
}

fn set_u64(d: &mut [u8], at: usize, v: u64) {
    d[at..at + 8].copy_from_slice(&v.to_le_bytes());
}

/// header in worksheetNew.ts: a record header of 0x50 bytes.
fn header(length: u64, ty: u8, flags: u8, parent_type: u8, pointer: bool, next: bool) -> Vec<u8> {
    let mut d = vec![0u8; 0x50];
    set_u64(&mut d, 0, length);
    if next {
        set_u64(&mut d, 0x08, NEXT_MARK);
    }
    if pointer {
        set_u64(&mut d, 0x10, POINTER_PLACEHOLDER);
    }
    d[0x19] = ty;
    d[0x1f] = flags;
    d[0x2f] = parent_type;
    d[0x38] = 1;
    d
}

/// sheetRecord in worksheetNew.ts.
fn sheet_record() -> Vec<u8> {
    let sh = SHEET_TABLE as usize;
    let mut head = vec![0u8; sh];
    head[..0x50].copy_from_slice(&header(0, WORKSHEET as u8, 0x41, 0x11, true, true));
    for (at, hex) in HEADER_RUNS {
        let b = hex_bytes(hex);
        head[at..at + b.len()].copy_from_slice(&b);
    }
    head[0x8c] = 0x00;
    set_u16(&mut head, 0xc0, 1);
    set_u16(&mut head, 0xc2, 1);
    for (i, w) in [1u16, 1, 0, 1, 1, 0, 1, 1, 0].into_iter().enumerate() {
        set_u16(&mut head, 0xa8 + 2 * i, w);
    }
    set_u16(&mut head, 0xba, 100);
    // the grid: column, row, cell, and the end entry
    let n = 1 + 1 * (1 + 1) + 1;
    let mut table = vec![0u8; 8 * n];
    let mut col_item = vec![0u8; 6];
    set_u16(&mut col_item, 0, COLUMN);
    set_u16(&mut col_item, 2, 72);
    let mut row_item = vec![0u8; 8];
    set_u16(&mut row_item, 0, ROW_PLAIN);
    set_u16(&mut row_item, 2, 18);
    set_u16(&mut row_item, 6, 1);
    let mut cell_item = hex_bytes(CELL_FORMAT);
    cell_item.extend(std::iter::repeat(0u8).take(6 + RESULT_SIZE + 2));
    debug_assert_eq!(cell_item.len(), FORMAT_SIZE + 6 + RESULT_SIZE + 2);
    let mut at = sh + table.len();
    let base = sh - 8;
    let items = [col_item, row_item, cell_item];
    for (i, item) in items.iter().enumerate() {
        set_u32(&mut table, 8 * i + 4, (at - base) as u32);
        at += item.len();
    }
    set_u32(&mut table, 8 * (n - 1) + 4, (at - base) as u32);
    let mut out = head;
    out.extend_from_slice(&table);
    for item in &items {
        out.extend_from_slice(item);
    }
    let len = out.len() as u64;
    set_u64(&mut out, 0, len);
    out
}

/// contentsRecord in worksheetNew.ts: a type-62 child, 82 bytes.
fn contents_record() -> Vec<u8> {
    let mut d = header(0, CHILD_CONTENTS, 0x40, WORKSHEET as u8, false, true);
    d.extend_from_slice(&[0, 0]);
    let len = d.len() as u64;
    set_u64(&mut d, 0, len);
    d
}

/// printRecord in worksheetNew.ts: a type-112 print child, 166 bytes.
fn print_record() -> Vec<u8> {
    let mut d = header(0, CHILD_PRINT, 0x41, WORKSHEET as u8, false, false);
    d.extend(hex_bytes(PRINT_BODY));
    let len = d.len() as u64;
    set_u64(&mut d, 0, len);
    d
}

fn bytes(v: Vec<u8>) -> Value {
    Value::Bytes(v)
}

/// blockTemplate in worksheetNew.ts.
fn block_template(body: &[u8], order: &[u8], objects: &[u8]) -> Vec<Vec<u8>> {
    let mut block = header(0, BLOCK, 0x41, 0x12, true, true);
    block.extend_from_slice(body);
    let mut list = header(0, BLOCK_ORDER, 0x40, 0x12, false, true);
    list.extend_from_slice(order);
    let mut objs = header(0, BLOCK_OBJECTS, 0x40, 0x12, false, false);
    objs.extend_from_slice(objects);
    // no GUID on the objects list
    objs[0x38] = 0;
    for d in [&mut block, &mut list, &mut objs] {
        let len = d.len() as u64;
        set_u64(d, 0, len);
    }
    vec![block, list, objs]
}

pub fn call(op: u32, input: &Value) -> R<Value> {
    match op {
        1413 => {
            let part = |i: usize| -> R<&[u8]> {
                match input.at(i) {
                    Value::Bytes(b) => Ok(b.as_slice()),
                    _ => Err(rodeo_format::wasm::to_typescript("a body that is not bytes")),
                }
            };
            let out = block_template(part(0)?, part(1)?, part(2)?);
            Ok(Value::Arr(out.into_iter().map(bytes).collect()))
        }
        1414 => {
            let children = vec![bytes(contents_record()), bytes(print_record())];
            Ok(Value::from(Obj::new().set("sheet", bytes(sheet_record())).set("children", Value::Arr(children))))
        }
        _ => Err(format!("no operation {op}")),
    }
}
