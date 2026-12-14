//! @rodeo.build/worksheet in Rust: the reader (../src/read.ts) step for step, so it gives the TypeScript's sheets
//! exactly, faster. Built to WebAssembly as ../worksheet.wasm (`npx tsx scripts/rust.ts build worksheet`), where the
//! operations are: 0 readWorksheetFile([fileName, bytes]), 1 readXlsx([bytes]), 2 parseDelimited([text, sep]),
//! 3 csvSeparator([text]), 4 decodeText([bytes]), 5 parseDif([text]), 6 readSylk([text]), 7 cellOf([text]); the writers
//! (write.rs): 8 delimitedText([rows, format]), 9 difText([rows, title]), 10 sylkText([rows]), 11 windows1252([text]),
//! 12 xlsxWorkbook([name, rows, merges, time, date]); 13 isPlainNumber([text]); 14 formattedRows([rows, grid]),
//! 15 formattedWorkbook([name, rows, grid, time, date]); the flat forms (flat.rs): 16 parseDelimitedFlat([text, sep]) →
//! { s, e, rows, extra }, 17 delimitedTextFlat([text, cells, format]), 18 difTextFlat([text, cells, title]),
//! 19 sylkTextFlat([text, cells]), whose text is the rows' cells joined by NUL, the rows by U+0001, and `cells` each row's count;
//! the lean forms (cells.rs), made to win on a first call: 20 parseCells([text, sep, part]) → a Uint32Array of offsets,
//! 21 delimitedCells([text, cells, format]) → text, `cells` a Uint32Array, 22 parseFileCells([text, sep, part]) → [offsets,
//! numbers] (20's with cellOf's numbers, for readWorksheetFile's CSV and TSV), 23 plainFlags([texts, count]) → a
//! Uint8Array, isPlainNumber of each of `count` texts joined by NUL (for formattedRows).
//! As an rlib, the same functions are public for Rust programs.

pub mod cells;
pub mod flat;
pub mod jsx;
pub mod read;
pub mod scan;
pub mod write;
pub mod xlsx;

use rodeo_format::Value;

/// The module's operations, for @rodeo.build/format's wasm.ts (the list at the top of this file). Operations 20 and 21
/// are matched here and the rest in `others`, so that their first call compiles this small function, not every
/// operation's argument handling.
pub fn call(op: u32, input: Value) -> Result<Value, String> {
    match op {
        20 => match (input.at(0).as_str(), input.at(1).as_str()) {
            (Some(text), Some(sep)) => Ok(cells::parse_cells(text, sep, input.at(2).as_bool() == Some(true))),
            // a text the module does not carry as a string (a lone surrogate) is the TypeScript's to read
            _ => Err(rodeo_format::wasm::to_typescript("a text the module does not carry")),
        },
        22 => match (input.at(0).as_str(), input.at(1).as_str()) {
            (Some(text), Some(sep)) => Ok(cells::parse_file_cells(text, sep, input.at(2).as_bool() == Some(true))),
            _ => Err(rodeo_format::wasm::to_typescript("a text the module does not carry")),
        },
        23 => match (input.at(0).as_str(), input.at(1).as_f64()) {
            (Some(text), Some(count)) => cells::plain_flags(text, count),
            _ => Err(rodeo_format::wasm::to_typescript("texts the module does not carry")),
        },
        21 => match (input.at(0).as_str(), input.at(1), input.at(2).as_str()) {
            (Some(text), Value::U32s(counts), Some(format)) => cells::delimited_cells(text, counts, format),
            _ => Err(rodeo_format::wasm::to_typescript("cells the module does not carry")),
        },
        _ => others(op, input),
    }
}

#[inline(never)]
fn others(op: u32, input: Value) -> Result<Value, String> {
    let s = |i: usize| input.at(i).as_str().unwrap_or("");
    let b = |i: usize| input.at(i).as_bytes().unwrap_or(&[]);
    match op {
        0 => read::read_worksheet_file(s(0), b(1)),
        1 => xlsx::read_xlsx_value(b(0)),
        2 => Ok(read::parse_delimited_value(s(0), s(1))),
        3 => Ok(Value::Str(read::csv_separator(s(0)).to_string())),
        4 => Ok(Value::Str(read::decode_text(b(0)))),
        5 => read::parse_dif_value(s(0)),
        6 => read::read_sylk_value(s(0)),
        7 => Ok(read::cell_of(s(0)).unwrap_or(Value::Null)),
        8..=12 | 14 | 15 => write::call(op, &input),
        16 => {
            // a text the module does not carry as a string (a lone surrogate) is the TypeScript's to read
            let text = input.at(0).as_str().ok_or_else(|| rodeo_format::wasm::to_typescript("a text the module does not carry"))?;
            flat::parse_flat(text, s(1))
        }
        17..=19 => flat::call(op, &input),
        13 => match input.at(0).as_str() {
            Some(text) => Ok(Value::Bool(read::is_plain_number(text))),
            None => Err(rodeo_format::wasm::to_typescript("a text the module does not carry")),
        },
        _ => Err(format!("no operation {op}")),
    }
}

rodeo_format::exports!(call);
