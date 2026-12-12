//! The writes of worksheetLive.ts (withPlain, withFormula, withDatabaseRow), the formula checks (formulaTokens,
//! formulaCheck, databaseRowProblem) and emptyBlock, step for step (see worksheet_live.rs for the shared helpers).

use super::*;
use crate::formula_tokens::{encode, unwritable};
use crate::worksheet::WVal;
use crate::worksheet_items::{BlockNext, ColumnDef as ItemColumnDef, DatabaseDef, Entry, Like};

const FORMAT: usize = FORMAT_SIZE as usize;

/// What formulaTokens gives: the tree, its tokens (None when it can't be written), and why it can't.
pub(crate) struct FormulaTokens {
    pub node: Node,
    pub tokens: Option<Vec<u8>>,
    pub why: Option<String>,
}

/// formulaTokens: a formula as typed, ready for a plain cell (`ctx.at` is the cell it sits in).
pub(crate) fn formula_tokens(text: &[u16], ctx: &mut ParseCtx) -> R<FormulaTokens> {
    let node = parse(text, ctx)?;
    let why = unwritable(&node)?;
    let tokens = match why {
        Some(_) => None,
        None => Some(encode(&node)?),
    };
    Ok(FormulaTokens { node, tokens, why })
}

/// formulaCheck: `error` when the text isn't a formula Rodeo works out, else `why` (what stops it being saved as a formula).
pub(crate) fn formula_check(text: &[u16], ctx: &mut ParseCtx) -> R<Value> {
    let node = match parse(text, ctx) {
        Ok(n) => n,
        Err(e) if is_to_ts(&e) => return Err(e),
        Err(e) => return Ok(Obj::new().set("error", e).into()),
    };
    let why = unwritable(&node)?;
    if why.is_none() {
        encode(&node)?;
    }
    match plain_unsupported(&node)? {
        Some(no) if !no.is_empty() => Ok(Obj::new().set("error", no).into()),
        _ => Ok(Obj::new().set("why", why.map_or(Value::Null, Value::Str)).into()),
    }
}

/// The worksheet, or the TypeScript's message for one that can't be read.
fn sheet_or_err(data: &[u8]) -> R<SheetItems> {
    wi::read_sheet(data)?.ok_or_else(|| "this worksheet can't be read".to_string())
}

/// withPlain: the worksheet record with a plain row's cell holding `value` as text or a number, whatever it held (a formula too).
pub(crate) fn with_plain(data: &[u8], row: f64, col: f64, value: WVal) -> R<Vec<u8>> {
    let mut s = sheet_or_err(data)?;
    if is_database_row(&s, row) {
        return Err("a database row's cells are set with the row".to_string());
    }
    let ri = js::index_of(row, s.cells.len());
    let ci = ri.and_then(|ri| js::index_of(col, s.cells[ri].len()));
    if let (Some(ri), Some(ci)) = (ri, ci) {
        if let Some(cur) = s.cells[ri][ci].item.clone() {
            if cur.get(FORMAT) == Some(&KIND_FORMULA) {
                // the formula goes: an empty text cell in its format, which plain cells' flags (0) go with
                let mut item = vec![0u8; FORMAT + 6 + RESULT_SIZE + 2];
                let n = FORMAT.min(cur.len());
                item[..n].copy_from_slice(&cur[..n]);
                s.cells[ri][ci] = Entry { flags: 0.0, item: Some(item) };
            }
        }
    }
    wi::plain_value_in(&mut s, row, col, &value)?;
    wi::lay_sheet(&s)
}

/// withFormula: the worksheet record with a plain row's cell made a formula cell holding `tokens` and its value now.
pub(crate) fn with_formula(data: &[u8], row: f64, col: f64, tokens: &[u8], value: &Value) -> R<Vec<u8>> {
    let mut s = sheet_or_err(data)?;
    if is_database_row(&s, row) {
        return Err("a database row's cells are set with the row".to_string());
    }
    let like = Like { number_format: Value::Undefined, accuracy: Value::Undefined, flags: Value::Undefined };
    wi::set_formula_cell_in(&mut s, row, col, tokens, &cached_of(value), &like)?;
    wi::lay_sheet(&s)
}

/// criteriaNode: the criteria as a DATABASE call, whether typed with it or without.
fn criteria_node(text: &[u16], ctx: &mut ParseCtx) -> R<Node> {
    let n = parse(text, ctx)?;
    Ok(match n {
        Node::Call { fnid, .. } if fnid == DATABASE_FN => n,
        other => Node::Call { fnid: DATABASE_FN, args: vec![other], empty: None },
    })
}

/// columnFlags: a header cell's flags from its column (the sort's precedence in the high word).
fn column_flags(c: &Value) -> f64 {
    let sorted = matches!(c.get("sort"), Value::Str(s) if s == "ascending");
    let mut f: i32 = HEADER_CELL;
    if truthy(c.get("summarize")) {
        f |= SUMMARIZE;
    }
    if sorted {
        f |= SORTED;
    }
    if truthy(c.get("sum")) {
        f |= SUM;
    }
    if sorted {
        let prec = js::max(1.0, or_num(c.get("precedence"), 1.0));
        f |= js::to_int32(prec).wrapping_shl(16);
    }
    f as f64
}

/// A spec's number as JavaScript's Number reads it, for a typed array's assignment (null is 0).
fn number_js(v: &Value) -> f64 {
    match v {
        Value::Null => 0.0,
        other => num(other),
    }
}

/// `typed[i] = v` on a Uint8Array: the value's ToUint8, past the end ignored.
fn put_u8(item: &mut [u8], i: usize, v: f64) {
    if let Some(x) = item.get_mut(i) {
        *x = js::to_uint32(v) as u8;
    }
}

/// withDatabaseRow: the worksheet record with row `row` made a database row of `spec` and block `block`, with no lines
/// yet (recalcSheet fills them in). Errors (FormulaError's messages) as the TypeScript throws them.
pub(crate) fn with_database_row(data: &[u8], row: f64, block: f64, spec: &Value, ctx: &mut ParseCtx) -> R<Vec<u8>> {
    let s = sheet_or_err(data)?;
    let spec_cols = items(spec.get("columns"));
    if spec_cols.len() > s.cols as usize {
        return Err("the row has more columns than the worksheet".to_string());
    }
    let criteria_text = str_units(spec.get("criteria"))?;
    let criteria = criteria_node(&criteria_text, ctx)?;
    if let Some(why) = unwritable(&criteria)? {
        return Err(why);
    }
    let mut columns: Vec<Option<ItemColumnDef>> = Vec::new();
    for c in 0..s.cols as usize {
        let col = spec_cols.get(c).unwrap_or(&Value::Undefined);
        if matches!(col, Value::Undefined | Value::Null) {
            columns.push(None);
            continue;
        }
        let text = str_units(col.get("text"))?;
        let as_text = String::from_utf16(&text).map_err(|_| wasm::to_typescript("a column's text with a lone surrogate"))?;
        if js::trim(&as_text).is_empty() {
            columns.push(None);
            continue;
        }
        let node = parse_at(&text, ctx, (row, c as f64))?;
        if let Some(no) = unwritable(&node)? {
            return Err(no);
        }
        if matches!(col.get("sort"), Value::Str(x) if x == "descending") {
            return Err("a column sorted descending can't be saved yet (no file seen holds one)".to_string());
        }
        columns.push(Some(ItemColumnDef { tokens: encode(&node)?, flags: column_flags(col), cached: 0.0, text_kind: false }));
    }
    let was = if is_database_row(&s, row) { row_head(&s, row).and_then(|e| e.item.clone()) } else { None };
    let subrows = was.as_ref().map_or(0.0, |w| u16_at(w, 12) as f64);
    let criteria_bytes = encode(&criteria)?;
    let next = wi::set_database_row(&s, row, &DatabaseDef { block, criteria: criteria_bytes, subrows, columns, row_flags: None })?;
    // its lines are drawn in the header cells' formats. A new header cell copies a cell of its column (the
    // heading above, as a rule): its font and size stay, its weight, alignment and number format start plain.
    // Then how each column's numbers show, where the spec says.
    let mut next = next;
    let ri = js::index_of(row, next.cells.len()).ok_or_else(|| wasm::to_typescript("a database row past the grid"))?;
    for c in 0..next.cells[ri].len() {
        let col = spec_cols.get(c).unwrap_or(&Value::Undefined);
        let col_present = !matches!(col, Value::Undefined | Value::Null);
        let fresh = must_cell_item(&s, row, c as f64)?.is_none();
        let e_item = next.cells[ri][c].item.clone();
        let Some(mut item) = e_item else { continue };
        if !col_present {
            continue;
        }
        let format_set = !matches!(col.get("format"), Value::Undefined);
        let accuracy_set = !matches!(col.get("accuracy"), Value::Undefined);
        if !fresh && !format_set && !accuracy_set {
            continue;
        }
        if fresh {
            put_u8(&mut item, 2, 0.0);
            put_u8(&mut item, 8, 0.0);
            put_u8(&mut item, 9, 0.0);
            put_u8(&mut item, 10, 0.0);
            put_u8(&mut item, 11, 3.0);
        }
        if format_set {
            put_u8(&mut item, 10, number_js(col.get("format")));
        }
        if accuracy_set {
            let a = js::max(0.0, js::min(10.0, js::round(number_js(col.get("accuracy")))));
            put_u8(&mut item, 11, a);
        }
        let flags = next.cells[ri][c].flags;
        next.cells[ri][c] = Entry { flags, item: Some(item) };
    }
    wi::lay_sheet(&next)
}

/// databaseRowProblem: why `spec` can't be made a database row of this worksheet, or None when it can.
pub(crate) fn database_row_problem(data: &[u8], row: f64, spec: &Value, ctx: &mut ParseCtx, index: &LiveIndex) -> R<Option<String>> {
    match with_database_row(data, row, 1.0, spec, ctx) {
        Err(e) if is_to_ts(&e) => return Err(e),
        Err(e) => return Ok(Some(e)),
        Ok(_) => {}
    }
    let text = str_units(spec.get("criteria"))?;
    let criteria = match criteria_node(&text, ctx) {
        Ok(c) => c,
        Err(e) if is_to_ts(&e) => return Err(e),
        Err(e) => return Ok(Some(e)),
    };
    match db::match_criteria(&index.index, &criteria, &db::CriteriaOpt { unnamed: None }) {
        Ok(m) => Ok(m.unsupported),
        Err(e) if is_to_ts(&e) => Err(e),
        Err(e) => Ok(Some(e)),
    }
}

/// emptyBlock: an empty block's three record bodies: what a new database row starts with.
pub(crate) fn empty_block(block: f64, cols: f64) -> R<(Vec<u8>, Vec<u8>, Vec<u8>)> {
    if !(cols.fract() == 0.0 && (0.0..=65536.0).contains(&cols)) {
        return Err(wasm::to_typescript("a block's column count the module doesn't take"));
    }
    let n = cols as usize;
    let next = BlockNext {
        block,
        cols: n,
        subrow_height: 0.0,
        first_top: 0.0,
        formats: vec![None; n],
        int_columns: None,
        subrows: Vec::new(),
        order: Vec::new(),
    };
    wi::build_block(None, &next)
}
