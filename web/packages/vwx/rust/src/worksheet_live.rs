//! ../../src/worksheetLive.ts in Rust (slice 13b). Operations 1040 to 1058 (see `call`). The functions are split over this
//! file (the readers, the index and context, readLive, the engine's columns), worksheet_live_recalc.rs (recalcSheet, the
//! plain cells worked out, the previews) and worksheet_live_edit.rs (the writes, the formula checks).
//!
//! The TypeScript's callbacks come in as data (the lead's interface): `ctx.index` is the formula engine's index with each
//! object's `nameIndex` (the record's +0x1a, rank's key) and `ref` (refOf's answer for that object, by ord); `ctx.sheets`
//! are the other worksheets' cells as [[name, [[row, col, value]...]]] and `ctx.missing` is what sheetCell answers for a
//! name not among them (the editor says #OBJ!).

#[path = "worksheet_live_edit.rs"]
mod edit;
#[path = "worksheet_live_recalc.rs"]
mod recalc;

pub(crate) use edit::*;
pub(crate) use recalc::*;

use crate::formula_ast::{text_value, units_of, Node, ParseCtx, Units};
use crate::formula_database as db;
use crate::formula_engine::{self as eng, key_of, Key, Sheets, Universe, Val};
use crate::formula_ops::items;
use crate::formula_text::{parse, to_text};
use crate::formula_tokens::decode;
use crate::held_doc;
use crate::shape::{arr_of, prop_of, shape_guard};
use crate::types::num;
use crate::worksheet::{WVal, DATABASE_BLOCK, DATABASE_OBJECTS, DATABASE_ORDER, FORMAT_SIZE, KIND_FORMULA, KIND_NUMBER, KIND_TEXT, RESULT_INT, RESULT_REAL, RESULT_SIZE, ROW_DATABASE};
use crate::worksheet_db::{self as wdb, BlockRecords, Row};
use crate::worksheet_items::{self as wi, SheetItems};
use rodeo_format::{js, wasm, Obj, Value};
use std::collections::{HashMap, HashSet};

pub(crate) type R<T> = Result<T, String>;

/// COUNT (0x02c7) and DATABASE (0x029a)
pub(crate) const COUNT_FN: f64 = 0x02c7 as f64;
pub(crate) const DATABASE_FN: f64 = 0x029a as f64;
/// the flags of a database header cell, and the bits a column's flags set
pub(crate) const HEADER_CELL: i32 = 0x4;
const SORTED: i32 = 0x10;
const SUMMARIZE: i32 = 0x8;
const SUM: i32 = 0x40;
/// the token a text header cell's constant node carries
pub(crate) const CONSTANT_TOKEN: f64 = 0x065b as f64;
/// what the engine answers for a formula it has no rule for: never written into a cell
pub(crate) const NO_RULE: &str = "#OPCODE?";
/// the cell-kind a sheet's header cell of a column carries when it holds text (toText's kind 5)
const RESULT_TEXT_KIND: f64 = 5.0;

/// The module's operations 1040 to 1058 (builtins::call forwards them here; shape_guard hands an input the TypeScript
/// would throw on to the TypeScript).
pub fn call(op: u32, input: &Value) -> R<Value> {
    shape_guard(|| call_inner(op, input))
}

fn arg(input: &Value, i: usize) -> &Value {
    input.at(i)
}

fn call_inner(op: u32, input: &Value) -> R<Value> {
    Ok(match op {
        1040 => {
            let rec = LiveRec::from_value(arg(input, 0));
            let index = match arg(input, 1) {
                Value::Undefined | Value::Null => None,
                v => Some(index_of_value(v)?),
            };
            let kept = kept_of(arg(input, 2));
            read_live(&rec, index.as_ref(), &kept)?.unwrap_or(Value::Null)
        }
        1041 => {
            let rec = LiveRec::from_value(arg(input, 0));
            let mut ctx = live_of(arg(input, 1))?;
            let kept = kept_of(arg(input, 2));
            recalc_sheet_value(&rec, &mut ctx, &kept)?
        }
        1042 => {
            let data = bytes_arg(arg(input, 0))?;
            let s = wi::read_sheet(data)?;
            match s {
                Some(s) => eng::to_value(&stored_value(cell_item(&s, num(arg(input, 1)), num(arg(input, 2))))),
                None => Value::Null,
            }
        }
        1043 => {
            let rec = LiveRec::from_value(arg(input, 0));
            let mut ctx = live_of(arg(input, 1))?;
            let kept = kept_of(arg(input, 2));
            let (row, col) = (num(arg(input, 3)), num(arg(input, 4)));
            let node = Node::from_value(arg(input, 5))?;
            let mut formulas = OrdMap::new();
            formulas.set(row, col, node);
            let got = evaluate_plain(&rec, &mut ctx, &kept, &formulas, &OrdMap::new())?;
            eng::to_value(&got.iter().find(|((r, c), _)| key_of(*r, *c) == key_of(row, col)).map(|(_, v)| v.clone()).unwrap_or(Val::Null))
        }
        1044 => {
            let rec = LiveRec::from_value(arg(input, 0));
            let mut ctx = live_of(arg(input, 1))?;
            let kept = kept_of(arg(input, 2));
            preview_pending(&rec, &mut ctx, &kept, arg(input, 3))?
        }
        1045 => {
            let data = bytes_arg(arg(input, 0))?;
            let value = match arg(input, 3) {
                Value::Num(n) => wi_wval_num(*n),
                v => wi_wval_text(&units_of(v)),
            };
            Value::Bytes(with_plain(data, num(arg(input, 1)), num(arg(input, 2)), value)?)
        }
        1046 => {
            let text = units_of(arg(input, 0));
            let mut ctx = parse_ctx_of(arg(input, 1));
            ctx.at = at_of(arg(input, 2));
            let f = formula_tokens(&text, &mut ctx)?;
            Obj::new()
                .set("node", f.node.to_value())
                .set("tokens", f.tokens.map_or(Value::Null, Value::Bytes))
                .set("why", f.why.map_or(Value::Null, Value::Str))
                .into()
        }
        1047 => {
            let data = bytes_arg(arg(input, 0))?;
            let tokens = bytes_arg(arg(input, 3))?;
            Value::Bytes(with_formula(data, num(arg(input, 1)), num(arg(input, 2)), tokens, arg(input, 4))?)
        }
        1048 => {
            let data = bytes_arg(arg(input, 0))?;
            let mut ctx = parse_ctx_of(arg(input, 4));
            Value::Bytes(with_database_row(data, num(arg(input, 1)), num(arg(input, 2)), arg(input, 3), &mut ctx)?)
        }
        1049 => {
            let data = bytes_arg(arg(input, 0))?;
            let mut ctx = parse_ctx_of(arg(input, 3));
            let index = index_of_value(arg(input, 4))?;
            match database_row_problem(data, num(arg(input, 1)), arg(input, 2), &mut ctx, &index)? {
                Some(s) => Value::Str(s),
                None => Value::Null,
            }
        }
        1050 => {
            let text = units_of(arg(input, 0));
            let mut ctx = parse_ctx_of(arg(input, 1));
            ctx.at = at_of(arg(input, 2));
            formula_check(&text, &mut ctx)?
        }
        1051 => {
            let (body, order, objects) = empty_block(num(arg(input, 0)), num(arg(input, 1)))?;
            Obj::new().set("body", Value::Bytes(body)).set("order", Value::Bytes(order)).set("objects", Value::Bytes(objects)).into()
        }
        1052 => {
            let data = bytes_arg(arg(input, 0))?;
            let s = wi::read_sheet(data)?;
            Value::Bool(match s {
                Some(s) => tokens_of(cell_item(&s, num(arg(input, 1)), num(arg(input, 2)))).is_some(),
                None => false,
            })
        }
        1053 => match plain_unsupported(&Node::from_value(arg(input, 0))?)? {
            Some(s) => Value::Str(s),
            None => Value::Null,
        },
        1054 => {
            let rec = LiveRec::from_value(arg(input, 0));
            let mut out = Vec::new();
            for (k, b) in sheet_blocks(&rec) {
                out.push((Value::Num(k), block_records_value(&b)));
            }
            Value::Map(out)
        }
        1055 => match tokens_of(opt_bytes(arg(input, 0))) {
            Some(t) => Value::Bytes(t.to_vec()),
            None => Value::Null,
        },
        1056 => eng::to_value(&stored_value(opt_bytes(arg(input, 0)))),
        1057 => {
            let rec = LiveRec::from_value(arg(input, 0));
            let s = wi::read_sheet(&rec.data)?.ok_or_else(|| wasm::to_typescript("the worksheet can't be read"))?;
            let row = num(arg(input, 1));
            let dbs = wdb::read_database_rows(&rec.data, &sheet_blocks_map(&rec))?;
            let found = dbs.iter().find(|r| r.row == row).ok_or_else(|| "no database row at that row".to_string())?;
            let (defs, constant) = engine_columns(&s, found)?;
            let defs_v: Vec<Value> = defs
                .iter()
                .map(|d| match d {
                    None => Value::Null,
                    Some(d) => Obj::new()
                        .set("formula", d.formula.to_value())
                        .set("summarize", d.summarize)
                        .set("sort", sort_str(d.sort))
                        .set("precedence", d.precedence)
                        .set("sum", d.sum)
                        .into(),
                })
                .collect();
            Obj::new().set("defs", Value::Arr(defs_v)).set("constant", Value::Arr(constant.iter().map(|b| Value::Bool(*b)).collect())).into()
        }
        1058 => Value::Bool(reads_sheet(&Node::from_value(arg(input, 0))?)),
        1060 => {
            // setLive [id, ctx]: keeps the drawing's index, units, parse context and the other sheets' cells with the held drawing
            held_doc::set_live(num(arg(input, 0)), live_of(arg(input, 1))?)?;
            Value::Null
        }
        1061 => {
            // recalcHeld [record, id, kept]: recalcSheet with the context kept with the held drawing (none copied in)
            let rec = LiveRec::from_value(arg(input, 0));
            let kept = kept_of(arg(input, 2));
            held_doc::with_live(num(arg(input, 1)), |ctx: &mut Live<'static>| recalc_sheet_value(&rec, ctx, &kept))?
        }
        1062 => {
            // readLiveHeld [record, id, kept]: readLive with the index kept with the held drawing (none copied in)
            let rec = LiveRec::from_value(arg(input, 0));
            let kept = kept_of(arg(input, 2));
            held_doc::with_live(num(arg(input, 1)), |ctx: &mut Live<'static>| read_live(&rec, Some(ctx.index()?), &kept))?.unwrap_or(Value::Null)
        }
        _ => return Err(format!("no worksheet live operation {op}")),
    })
}

// ---- inputs ----------------------------------------------------------------------------------------------------------

/// The bytes a probe passes (an absent value is an empty list, as the record reader gives it).
pub(crate) fn bytes_arg(v: &Value) -> R<&[u8]> {
    match v.as_bytes() {
        Some(b) => Ok(b),
        None => Err(wasm::to_typescript("an argument that is not bytes")),
    }
}

fn opt_bytes(v: &Value) -> Option<&[u8]> {
    v.as_bytes()
}

/// The input's text as units, or the TypeScript's problem (a name that isn't text goes to the TypeScript).
fn str_units(v: &Value) -> R<Units> {
    match v {
        Value::Str(_) | Value::Str16(_) => Ok(units_of(v)),
        _ => Err(wasm::to_typescript("text is not a string")),
    }
}

fn str_of(v: &Value) -> R<String> {
    match v {
        Value::Str(s) => Ok(s.clone()),
        _ => Err(wasm::to_typescript("a name that isn't text")),
    }
}

fn num_at(list: &[Value], i: usize) -> f64 {
    list.get(i).map(num).unwrap_or(f64::NAN)
}

fn at_of(v: &Value) -> Option<(f64, f64)> {
    let a = items(v);
    if a.len() >= 2 {
        Some((num_at(&a, 0), num_at(&a, 1)))
    } else {
        None
    }
}

/// JavaScript's truth for a value read from the probe.
pub(crate) fn truthy(v: &Value) -> bool {
    match v {
        Value::Bool(b) => *b,
        Value::Num(n) => *n != 0.0 && !n.is_nan(),
        Value::Str(s) => !s.is_empty(),
        Value::Str16(u) => !u.is_empty(),
        Value::Undefined | Value::Null => false,
        _ => true,
    }
}

/// `x ?? default` for a number: a number as it is, else the default (null and undefined alike).
fn or_num(v: &Value, d: f64) -> f64 {
    match v {
        Value::Undefined | Value::Null => d,
        other => num(other),
    }
}

/// The parse context (formula/text.ts's ParseContext: names, fields; `at` is set per call).
pub(crate) fn parse_ctx_of(v: &Value) -> ParseCtx {
    let mut ctx = ParseCtx::default();
    for pair in items(v.get("names")) {
        let p = items(&pair);
        ctx.names.insert(units_of(p.first().unwrap_or(&Value::Undefined)), num_at(&p, 1));
    }
    for f in items(v.get("fields")) {
        let p = items(&f);
        ctx.fields.insert((units_of(p.first().unwrap_or(&Value::Undefined)), units_of(p.get(1).unwrap_or(&Value::Undefined))), (num_at(&p, 2), num_at(&p, 3)));
    }
    ctx
}

/// The database row's formula cells the caller holds (`kept`): [[row, col, text]...].
pub(crate) type Kept = HashMap<Key, Units>;

pub(crate) fn kept_of(v: &Value) -> Kept {
    let mut out = HashMap::new();
    for t in items(v) {
        let t = items(&t);
        out.insert(key_of(num_at(&t, 0), num_at(&t, 1)), units_of(t.get(2).unwrap_or(&Value::Undefined)));
    }
    out
}

/// One record as the probe gives it: its type, name index, bytes and children (sheetBlocks reads the blocks' children).
pub(crate) struct LiveRec {
    pub ty: f64,
    pub name_index: f64,
    pub data: Vec<u8>,
    pub children: Vec<LiveRec>,
}

impl LiveRec {
    pub(crate) fn from_value(v: &Value) -> LiveRec {
        LiveRec {
            ty: num(prop_of(v, "type")),
            name_index: num(prop_of(v, "nameIndex")),
            data: prop_of(v, "data").as_bytes().unwrap_or(&[]).to_vec(),
            children: arr_of(prop_of(v, "children")).iter().map(LiveRec::from_value).collect(),
        }
    }
}

/// database.ts's ObjectIndex with each object's name index and refOf answer, by ord.
pub(crate) struct LiveIndex {
    pub index: db::Index,
    pub name_index: Vec<f64>,
    pub refs: Vec<f64>,
    /// refOf allots a name index to an object with none (the editor's recalcContext, which writes it into its plan):
    /// a database row listing such an object goes to the TypeScript
    pub allots: bool,
}

/// The index as the probe gives it (the formula ops' shape, with `nameIndex` and `ref` on each object).
pub(crate) fn index_of_value(v: &Value) -> R<LiveIndex> {
    let mut objects = Vec::new();
    let mut name_index = Vec::new();
    let mut refs = Vec::new();
    for o in items(v.get("objects")) {
        let mut records = Vec::new();
        for r in items(o.get("records")) {
            let mut fields = Vec::new();
            for f in items(r.get("fields")) {
                fields.push(db::FieldIn {
                    name: str_of(f.get("name")).unwrap_or_default(),
                    kind: match f.get("kind") {
                        Value::Str(s) => Some(s.clone()),
                        _ => None,
                    },
                    value: eng::from_value(f.get("value")).unwrap_or(Val::Null),
                    code: num(f.get("code")),
                });
            }
            records.push(db::RecIn { name: str_of(r.get("name"))?, parametric: matches!(r.get("parametric"), Value::Bool(true)), fields });
        }
        objects.push(db::ObjIn { layer_name: str_of(o.get("layerName"))?, records });
        name_index.push(num(o.get("nameIndex")));
        refs.push(num(o.get("ref")));
    }
    let units = match v.get("units") {
        Value::Undefined => String::new(),
        u => str_of(u)?,
    };
    let mut names = Vec::new();
    for pair in items(v.get("names")) {
        let p = items(&pair);
        names.push((num_at(&p, 0), str_of(p.get(1).unwrap_or(&Value::Undefined))?));
    }
    Ok(LiveIndex { index: db::Index { objects, units, names }, name_index, refs, allots: false })
}

/// The recalculation's context (RecalcContext): the index, the units name, the parse context, the other worksheets'
/// cells and what sheetCell answers for a missing worksheet. Given whole (the probes, setLive), or read from a `source`
/// when first asked for, as the TypeScript's callbacks read the drawing (the module's own recalculation, model_recalc.rs):
/// the index when a database row or a COUNT reads it, the parse context when a held formula is parsed, and the other
/// worksheets' cells each time a sheet whose formulas read them is worked out.
pub(crate) struct Live<'s> {
    index: std::cell::OnceCell<LiveIndex>,
    pub units: String,
    parse: std::cell::OnceCell<ParseCtx>,
    pub sheets: Sheets,
    pub missing: Option<Val>,
    source: Option<&'s dyn LiveSource>,
}

/// Where a context's parts come from when first read.
pub(crate) trait LiveSource {
    fn index(&self) -> R<LiveIndex>;
    fn parse(&self) -> R<ParseCtx>;
    /// the other worksheets' cells as they stand now
    fn sheets(&self) -> R<Sheets>;
}

impl<'s> Live<'s> {
    /// A context given whole.
    pub(crate) fn given(index: LiveIndex, units: String, parse: ParseCtx, sheets: Sheets, missing: Option<Val>) -> Live<'static> {
        Live { index: index.into(), units, parse: parse.into(), sheets, missing, source: None }
    }

    /// A context read from `source` as it is asked for.
    pub(crate) fn from_source(source: &'s dyn LiveSource, units: String, missing: Option<Val>) -> Live<'s> {
        Live { index: Default::default(), units, parse: Default::default(), sheets: Sheets::new(), missing, source: Some(source) }
    }

    pub(crate) fn index(&self) -> R<&LiveIndex> {
        if self.index.get().is_none() {
            let src = self.source.ok_or_else(|| "no object index".to_string())?;
            let _ = self.index.set(src.index()?);
        }
        Ok(self.index.get().expect("set above"))
    }

    pub(crate) fn parse(&mut self) -> R<&mut ParseCtx> {
        if self.parse.get().is_none() {
            let src = self.source.ok_or_else(|| "no parse context".to_string())?;
            let _ = self.parse.set(src.parse()?);
        }
        Ok(self.parse.get_mut().expect("set above"))
    }

    /// The other worksheets' cells read again from the source (given whole: kept as they are).
    pub(crate) fn ready_sheets(&mut self) -> R<()> {
        if let Some(src) = self.source {
            self.sheets = src.sheets()?;
        }
        Ok(())
    }
}

pub(crate) fn live_of(v: &Value) -> R<Live<'static>> {
    let index = index_of_value(v.get("index"))?;
    let units = match v.get("units") {
        Value::Undefined => String::new(),
        u => str_of(u)?,
    };
    let parse = parse_ctx_of(v.get("parse"));
    let mut sheets = Sheets::new();
    for pair in items(v.get("sheets")) {
        let p = items(&pair);
        let name = units_of(p.first().unwrap_or(&Value::Undefined));
        let mut u = Universe::default();
        for t in items(p.get(1).unwrap_or(&Value::Undefined)) {
            let t = items(&t);
            let val = eng::from_value(t.get(2).unwrap_or(&Value::Undefined)).unwrap_or(Val::Null);
            u.set(num_at(&t, 0), num_at(&t, 1), val);
        }
        sheets.insert(name, u);
    }
    let missing = eng::from_value(v.get("missing"));
    Ok(Live::given(index, units, parse, sheets, missing))
}

// ---- the sheet's cells -------------------------------------------------------------------------------------------------

/// `s.cells[r]?.[c]?.item ?? null`: the item of a cell, None where the grid has none (or r or c is not a whole index).
pub(crate) fn cell_item(s: &SheetItems, r: f64, c: f64) -> Option<&[u8]> {
    let ri = js::index_of(r, s.cells.len())?;
    let line = &s.cells[ri];
    let ci = js::index_of(c, line.len())?;
    line[ci].item.as_deref()
}

/// `s.cells[r]![c]!.item` where the TypeScript takes it as there: a missing cell is a TypeError there, so the call goes
/// to the TypeScript.
pub(crate) fn must_cell_item(s: &SheetItems, r: f64, c: f64) -> R<Option<&[u8]>> {
    let ri = js::index_of(r, s.cells.len());
    let ci = ri.and_then(|ri| js::index_of(c, s.cells[ri].len()));
    match (ri, ci) {
        (Some(_), Some(_)) => Ok(cell_item(s, r, c)),
        _ => Err(wasm::to_typescript("a cell past the worksheet's grid")),
    }
}

/// `s.rowHeads[r]`, the row's head entry (None where there is none).
pub(crate) fn row_head(s: &SheetItems, r: f64) -> Option<&wi::Entry> {
    js::index_of(r, s.row_heads.len()).map(|i| &s.row_heads[i])
}

/// u16 and u32 reads as the TypeScript's bytes.ts gives them (a byte past the end counts as 0 in the bit operations).
pub(crate) fn u16_at(b: &[u8], i: usize) -> u16 {
    (b.get(i).copied().unwrap_or(0) as u16) | ((b.get(i + 1).copied().unwrap_or(0) as u16) << 8)
}

pub(crate) fn u32_at(b: &[u8], i: usize) -> u32 {
    (b.get(i).copied().unwrap_or(0) as u32)
        | ((b.get(i + 1).copied().unwrap_or(0) as u32) << 8)
        | ((b.get(i + 2).copied().unwrap_or(0) as u32) << 16)
        | ((b.get(i + 3).copied().unwrap_or(0) as u32) << 24)
}

/// isDatabaseRow: the row's head is a database row's.
pub(crate) fn is_database_row(s: &SheetItems, row: f64) -> bool {
    match row_head(s, row).and_then(|e| e.item.as_deref()) {
        Some(head) => u16_at(head, 0) == ROW_DATABASE,
        None => false,
    }
}

/// tokensOf: a formula cell's tokens (a slice of the item), or None when the item isn't a formula cell.
pub(crate) fn tokens_of(item: Option<&[u8]>) -> Option<&[u8]> {
    let item = item?;
    let fs = FORMAT_SIZE as usize;
    let result_end = fs + 6 + RESULT_SIZE;
    if item.len() < result_end || item[fs] != KIND_FORMULA {
        return None;
    }
    let len = u32_at(item, fs + 2) as usize;
    if result_end + len <= item.len() {
        Some(&item[result_end..result_end + len])
    } else {
        None
    }
}

/// decoded: the tokens' tree, None when there are no tokens or they don't decode. A hand-off passes on.
pub(crate) fn decoded(tokens: Option<&[u8]>) -> R<Option<Node>> {
    let Some(t) = tokens else { return Ok(None) };
    match decode(t) {
        Ok(n) => Ok(Some(n)),
        Err(e) if wasm::is_to_typescript(&e) => Err(e),
        Err(_) => Ok(None),
    }
}

/// storedValue: a cell's text, its number, or a formula's cached number (Null for a text result or nothing).
pub(crate) fn stored_value(item: Option<&[u8]>) -> Val {
    let Some(item) = item else { return Val::Null };
    let fs = FORMAT_SIZE as usize;
    let result = fs + 6;
    if item.len() < result + RESULT_SIZE {
        return Val::Null;
    }
    let kind = item[fs];
    if kind == KIND_TEXT {
        let len = u32_at(item, fs + 2) as usize;
        let at = result + RESULT_SIZE;
        if len != 0 && (at as u64 + 2 * len as u64) <= item.len() as u64 {
            let units: Units = (0..len).map(|i| u16::from_le_bytes([item[at + 2 * i], item[at + 2 * i + 1]])).collect();
            return Val::Text(units);
        }
        return Val::Null;
    }
    if kind != KIND_NUMBER && kind != KIND_FORMULA {
        return Val::Null;
    }
    if item[result] == RESULT_INT {
        return Val::Num(u32_at(item, result + 2) as i32 as f64);
    }
    if item[result] == RESULT_REAL {
        let v = f64::from_le_bytes(item[result + 2..result + 10].try_into().unwrap_or([0; 8]));
        return if v.is_finite() { Val::Num(v) } else { Val::Null };
    }
    Val::Null
}

/// numbersHeld: the cells that hold a number, row-major (the only ones a range reads into a SUM, AVERAGE, MIN or MAX).
pub(crate) fn numbers_held(s: &SheetItems) -> Vec<(f64, f64)> {
    let mut out = Vec::new();
    for r in 0..s.rows {
        for c in 0..s.cols {
            if let Val::Num(_) = stored_value(cell_item(s, r as f64, c as f64)) {
                out.push((r as f64, c as f64));
            }
        }
    }
    out
}

/// readsSheet: the formula reads another worksheet's cell.
pub(crate) fn reads_sheet(n: &Node) -> bool {
    match n {
        Node::Sheet { .. } => true,
        Node::Call { args, .. } => args.iter().any(reads_sheet),
        Node::If { test, then, els } => reads_sheet(test) || reads_sheet(then) || reads_sheet(els),
        Node::Op { a, b, .. } => reads_sheet(a) || reads_sheet(b),
        Node::Post { a, .. } | Node::Paren { a } | Node::Neg { a } => reads_sheet(a),
        Node::Set { items, .. } => items.iter().any(reads_sheet),
        _ => false,
    }
}

/// sheetBlocks: the worksheet's blocks by name index (a later block of the same name index replaces an earlier one).
pub(crate) fn sheet_blocks(rec: &LiveRec) -> Vec<(f64, BlockRecords<'_>)> {
    let mut out: Vec<(f64, BlockRecords<'_>)> = Vec::new();
    for b in &rec.children {
        if b.ty != DATABASE_BLOCK as f64 {
            continue;
        }
        let order = b.children.iter().find(|c| c.ty == DATABASE_ORDER as f64).map(|c| c.data.as_slice());
        let objects = b.children.iter().find(|c| c.ty == DATABASE_OBJECTS as f64).map(|c| c.data.as_slice());
        let key = b.name_index;
        let rec = BlockRecords { data: &b.data, order, objects };
        match out.iter_mut().find(|(k, _)| js::map_key(*k) == js::map_key(key)) {
            Some(slot) => slot.1 = rec,
            None => out.push((key, rec)),
        }
    }
    out
}

fn block_records_value(b: &BlockRecords<'_>) -> Value {
    Obj::new()
        .set("data", Value::Bytes(b.data.to_vec()))
        .set("order", b.order.map_or(Value::Null, |o| Value::Bytes(o.to_vec())))
        .set("objects", b.objects.map_or(Value::Null, |o| Value::Bytes(o.to_vec())))
        .into()
}

/// Sort text as the TypeScript names it.
pub(crate) fn sort_str(s: db::Sort) -> &'static str {
    match s {
        db::Sort::None => "none",
        db::Sort::Ascending => "ascending",
        db::Sort::Descending => "descending",
    }
}

pub(crate) fn sort_of(s: &str) -> db::Sort {
    match s {
        "ascending" => db::Sort::Ascending,
        "descending" => db::Sort::Descending,
        _ => db::Sort::None,
    }
}

/// The `provides` of a plain cell: only COUNT, which the criteria give (plainEnv's criteriaCall).
pub(crate) fn provided(fun: f64, column: bool) -> bool {
    fun == COUNT_FN && !column
}

/// `unsupported(node, "cell", provided)`: why a plain cell's formula isn't worked out, or None when it is.
pub(crate) fn plain_unsupported(node: &Node) -> R<Option<String>> {
    eng::unsupported(node, false, &provided)
}

/// The engine's column definitions of a database row (null where a header cell is empty or can't be read), and which of
/// them are text headers every line repeats.
pub(crate) fn engine_columns(s: &SheetItems, row: &Row) -> R<(Vec<Option<db::ColumnDef>>, Vec<bool>)> {
    let mut constant = Vec::new();
    let mut defs = Vec::new();
    for (c, col) in row.columns.iter().enumerate() {
        let item = cell_item(s, row.row, c as f64);
        constant.push(false);
        let Some(item) = item else {
            defs.push(None);
            continue;
        };
        let mut formula = decoded(tokens_of(Some(item)))?;
        if formula.is_none() && item.get(FORMAT_SIZE as usize) == Some(&KIND_TEXT) {
            // a text header cell: every line shows it
            match stored_value(Some(item)) {
                Val::Text(v) => {
                    formula = Some(Node::Str { v, rf: 0.0, tok: CONSTANT_TOKEN });
                    constant[c] = true;
                }
                _ => {
                    defs.push(None);
                    continue;
                }
            }
        }
        defs.push(formula.map(|f| db::ColumnDef {
            formula: f,
            summarize: col.summarize,
            sort: sort_of(col.sort),
            precedence: col.precedence,
            sum: col.sum,
        }));
    }
    Ok((defs, constant))
}

// ---- readLive -----------------------------------------------------------------------------------------------------------

/// readLive: the worksheet's formulas and database rows as text. None where the worksheet can't be read.
pub(crate) fn read_live(rec: &LiveRec, index: Option<&LiveIndex>, kept: &Kept) -> R<Option<Value>> {
    let Some(s) = wi::read_sheet(&rec.data)? else { return Ok(None) };
    let mut formulas: Vec<Value> = Vec::new();
    for r in 0..s.rows {
        if is_database_row(&s, r as f64) {
            continue;
        }
        for c in 0..s.cols {
            let (rf, cf) = (r as f64, c as f64);
            if let Some(text) = kept.get(&key_of(rf, cf)) {
                formulas.push(
                    Obj::new()
                        .set("row", rf)
                        .set("col", cf)
                        .set("text", text_value(text))
                        .set("kept", true)
                        .set("note", Value::Null)
                        .into(),
                );
                continue;
            }
            let Some(tokens) = tokens_of(cell_item(&s, rf, cf)) else { continue };
            match decoded(Some(tokens))? {
                Some(node) => {
                    let text = to_text(&node, Some((rf, cf)))?;
                    let note = eng::unsupported(&node, false, &provided)?;
                    formulas.push(
                        Obj::new()
                            .set("row", rf)
                            .set("col", cf)
                            .set("text", text_value(&text))
                            .set("kept", false)
                            .set("note", note.map_or(Value::Null, Value::Str))
                            .into(),
                    );
                }
                None => formulas.push(
                    Obj::new()
                        .set("row", rf)
                        .set("col", cf)
                        .set("text", "")
                        .set("kept", false)
                        .set("note", "Rodeo can't read this formula")
                        .into(),
                ),
            }
        }
    }
    let mut database: Vec<Value> = Vec::new();
    for row in wdb::read_database_rows(&rec.data, &sheet_blocks_map(rec))? {
        let criteria = decoded(Some(&row.criteria))?;
        let (defs, constant) = engine_columns(&s, &row)?;
        let matched = match (&criteria, index) {
            (Some(cr), Some(ix)) => Some(db::match_criteria(&ix.index, cr, &db::CriteriaOpt { unnamed: None })?),
            _ => None,
        };
        let result = match (&criteria, index, &matched) {
            (Some(cr), Some(ix), Some(m)) if m.unsupported.is_none() => {
                Some(db::database_row(&ix.index, cr, &defs, &ix.index.units, &db::RowOpt { rank: None })?)
            }
            _ => None,
        };
        let note: Value = match (&criteria, &matched) {
            (None, _) => Value::Str("Rodeo can't read these criteria".to_string()),
            (Some(_), Some(m)) => m.unsupported.clone().map_or(Value::Null, Value::Str),
            (Some(_), None) => Value::Null,
        };
        let mut columns: Vec<Value> = Vec::new();
        for (c, d) in defs.iter().enumerate() {
            columns.push(match d {
                None => Value::Null,
                Some(d) => {
                    let text = if constant[c] {
                        match &d.formula {
                            Node::Str { v, .. } => text_value(v),
                            _ => Value::Str(String::new()),
                        }
                    } else {
                        text_value(&to_text(&d.formula, Some((row.row, c as f64)))?)
                    };
                    let unsupported = match &result {
                        Some(r) => r.unsupported.get(c).cloned().flatten(),
                        None => None,
                    };
                    Obj::new()
                        .set("text", text)
                        .set("constant", constant[c])
                        .set("summarize", d.summarize)
                        .set("sort", sort_str(d.sort))
                        .set("precedence", d.precedence)
                        .set("sum", d.sum)
                        .set("note", unsupported.map_or(Value::Null, Value::Str))
                        .into()
                }
            });
        }
        database.push(
            Obj::new()
                .set("row", row.row)
                .set("criteria", match &criteria {
                    Some(cr) => text_value(&to_text(cr, None)?),
                    None => Value::Str(String::new()),
                })
                .set("note", note)
                .set("columns", Value::Arr(columns))
                .set("subrows", row.subrows.len() as f64)
                .into(),
        );
    }
    Ok(Some(Obj::new().set("formulas", Value::Arr(formulas)).set("database", Value::Arr(database)).into()))
}

/// sheetBlocks as a map keyed the way readDatabaseRows looks blocks up.
pub(crate) fn sheet_blocks_map(rec: &LiveRec) -> HashMap<u64, BlockRecords<'_>> {
    sheet_blocks(rec).into_iter().map(|(k, b)| (js::map_key(k), b)).collect()
}

// ---- small shared helpers for the recalc and edit files --------------------------------------------------------------

/// Map.set on an ordered list of pairs: a key already there keeps its place and takes the new value.
pub(crate) fn map_set<V>(list: &mut Vec<(f64, V)>, key: f64, value: V) {
    let k = js::map_key(key);
    match list.iter_mut().find(|(x, _)| js::map_key(*x) == k) {
        Some(slot) => slot.1 = value,
        None => list.push((key, value)),
    }
}

/// An ordered map of cell positions to values (a JavaScript Map keyed "row,col"): keys keep their first place.
pub(crate) struct OrdMap<V> {
    pub items: Vec<((f64, f64), V)>,
    at: HashMap<Key, usize>,
}

impl<V> OrdMap<V> {
    pub(crate) fn new() -> OrdMap<V> {
        OrdMap { items: Vec::new(), at: HashMap::new() }
    }
    pub(crate) fn set(&mut self, r: f64, c: f64, v: V) {
        let k = key_of(r, c);
        match self.at.get(&k) {
            Some(&i) => self.items[i].1 = v,
            None => {
                self.at.insert(k, self.items.len());
                self.items.push(((r, c), v));
            }
        }
    }
    pub(crate) fn has(&self, r: f64, c: f64) -> bool {
        self.at.contains_key(&key_of(r, c))
    }
}

/// A set of positions, first occurrence kept.
pub(crate) fn unique_positions(list: impl IntoIterator<Item = (f64, f64)>) -> Vec<(f64, f64)> {
    let mut seen: HashSet<Key> = HashSet::new();
    let mut out = Vec::new();
    for (r, c) in list {
        if seen.insert(key_of(r, c)) {
            out.push((r, c));
        }
    }
    out
}

/// A key list's text as keyOf makes it: the numbers sorted ascending, joined with commas.
pub(crate) fn key_text(refs: &[f64]) -> String {
    let mut v: Vec<f64> = refs.to_vec();
    js::sort_by(&mut v, |a, b| a - b);
    v.iter().map(|x| js::num_to_string(*x)).collect::<Vec<_>>().join(",")
}

/// The value a cell's stored Val gives as a block or plain cell's Value (the TypeScript's blockValue).
pub(crate) fn block_value(v: &Val) -> Value {
    match v {
        Val::Null => Value::Null,
        Val::Bool(b) => Value::Str(if *b { "True".into() } else { "False".into() }),
        Val::Num(n) => Value::Num(*n),
        Val::Text(u) => text_value(u),
        Val::Err(e) => Value::Str(e.clone()),
    }
}

/// A plain cell's value as plainValue takes it: a number, or text (a number, bool, empty, error: as the TypeScript gives).
pub(crate) fn wval_of(v: &Val) -> WVal {
    match v {
        Val::Num(n) => WVal::Num(*n),
        Val::Null => WVal::Text(Vec::new()),
        Val::Bool(b) => WVal::Text(if *b { "True" } else { "False" }.encode_utf16().collect()),
        Val::Text(u) => WVal::Text(u.clone()),
        Val::Err(e) => WVal::Text(e.encode_utf16().collect()),
    }
}

pub(crate) fn wi_wval_num(n: f64) -> WVal {
    WVal::Num(n)
}

pub(crate) fn wi_wval_text(u: &[u16]) -> WVal {
    WVal::Text(u.to_vec())
}

/// `Cached` as setCachedResult and setFormulaCell take a Value (a number, a truth value, or a `{textResult}`).
pub(crate) fn cached_of(v: &Value) -> wi::Cached {
    match v {
        Value::Num(n) => wi::Cached::Num(*n),
        Value::Bool(b) => wi::Cached::Bool(*b),
        Value::Obj(_) => match v.get("textResult") {
            Value::Undefined => wi::Cached::Other,
            t => wi::Cached::TextResult(num(t)),
        },
        _ => wi::Cached::Other,
    }
}

/// The Val a Value (an evaluation's result) is, for the engine's tables.
pub(crate) fn val_of(v: &Value) -> Val {
    eng::from_value(v).unwrap_or(Val::Null)
}

/// `subarray(0x50)` of a block record's bytes (empty where the record is shorter).
pub(crate) fn body_of(b: &[u8]) -> &[u8] {
    if b.len() > 0x50 {
        &b[0x50..]
    } else {
        &[]
    }
}

pub(crate) fn same_bytes(a: &[u8], b: &[u8]) -> bool {
    a == b
}

pub(crate) fn text_units(s: &str) -> Units {
    s.encode_utf16().collect()
}

/// parse(text, ctx) with the cell the formula sits in as `at`.
pub(crate) fn parse_at(text: &[u16], ctx: &mut ParseCtx, at: (f64, f64)) -> R<Node> {
    ctx.at = Some(at);
    parse(text, ctx)
}

/// A message the TypeScript should read itself (the module's hand-off, see rodeo_format::wasm).
pub(crate) fn is_to_ts(e: &str) -> bool {
    wasm::is_to_typescript(e)
}

pub(crate) fn hand_off<T>(why: &str) -> R<T> {
    Err(wasm::to_typescript(why))
}
