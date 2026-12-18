//! worksheet.ts and worksheetLive.ts in Rust (ops 1411, 1412): two checks on a worksheet record's bytes.
//!
//!   1411 sheetEntriesFilled(d) -> number   (worksheet.ts): the table entries that hold an item, or 0 when the record
//!        is not a worksheet table (gridAt gives null)
//!   1412 isFormulaCell(d, row, col) -> boolean   (worksheetLive.ts): whether plain cell (row, col) holds a formula
//!
//! Both read the grid through worksheet.rs's grid_at, and 1412 reads the cells through worksheet_items.rs's read_sheet
//! and worksheet_live.rs's tokens_of, as the TypeScript does. A read_sheet that fails hands over to the TypeScript.

use rodeo_format::Value;

use crate::worksheet::{grid_at, rd32, SHEET_COUNTS, SHEET_TABLE};
use crate::worksheet_items::read_sheet;
use crate::worksheet_live::tokens_of;

type R<T> = Result<T, String>;

/// sheetEntriesFilled in worksheet.ts.
fn sheet_entries_filled(d: &[u8]) -> R<f64> {
    let Some(g) = grid_at(d, SHEET_COUNTS, SHEET_TABLE) else {
        return Ok(0.0);
    };
    let n = g.cols + g.rows * (g.cols + 1) + 1;
    let mut filled = 0u64;
    for i in 0..n {
        if rd32(d, g.table + 8 * i + 4)? != 0 {
            filled += 1;
        }
    }
    Ok(filled as f64)
}

/// isFormulaCell in worksheetLive.ts: readSheet, then the item of cells[row][col] read as a formula's tokens.
fn is_formula_cell(d: &[u8], row: f64, col: f64) -> R<bool> {
    let Some(s) = read_sheet(d)? else {
        return Ok(false);
    };
    // a JavaScript array read at a fraction, a negative or a past-the-end index is undefined
    let index = |x: f64, len: usize| -> Option<usize> {
        if x.is_finite() && x >= 0.0 && x == x.trunc() && (x as usize) < len {
            Some(x as usize)
        } else {
            None
        }
    };
    let Some(r) = index(row, s.cells.len()) else {
        return Ok(false);
    };
    let Some(c) = index(col, s.cells[r].len()) else {
        return Ok(false);
    };
    Ok(tokens_of(s.cells[r][c].item.as_deref()).is_some())
}

pub fn call(op: u32, input: &Value) -> R<Value> {
    match op {
        1411 => {
            let d = match input.at(0) {
                Value::Bytes(b) => b,
                _ => return Err(rodeo_format::wasm::to_typescript("a record that is not bytes")),
            };
            Ok(Value::Num(sheet_entries_filled(d)?))
        }
        1412 => {
            let d = match input.at(0) {
                Value::Bytes(b) => b,
                _ => return Err(rodeo_format::wasm::to_typescript("a record that is not bytes")),
            };
            let row = match input.at(1) {
                Value::Num(x) => *x,
                _ => return Err(rodeo_format::wasm::to_typescript("a row that is not a number")),
            };
            let col = match input.at(2) {
                Value::Num(x) => *x,
                _ => return Err(rodeo_format::wasm::to_typescript("a column that is not a number")),
            };
            Ok(Value::Bool(is_formula_cell(d, row, col)?))
        }
        _ => Err(format!("no operation {op}")),
    }
}
