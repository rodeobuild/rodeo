//! The formula probe operations (340 to 419): each exported function of formula/names.ts, text.ts, tokens.ts (and the
//! engine and database, when ported) put to the check (src/vwxFormulaWasm.check.ts). The input is an array, its items
//! the function's arguments in order, as lib.rs's list above.
//!
//!  340  functionName(t)                 names.ts  -> string | undefined
//!  341  functionToken(name)             names.ts  -> number | undefined
//!  342  keywordName(t)                  names.ts  -> string | undefined
//!  343  keywordToken(name)              names.ts  -> number | undefined
//!  344  operatorSymbol(t)               names.ts  -> string | undefined
//!  345  operatorToken(sym)              names.ts  -> number | undefined
//!  346  anyOperatorSymbol(t)            names.ts  -> string | undefined
//!  347  anyOperatorToken(sym)           names.ts  -> number | undefined
//!  348  anyFunctionName(t)              names.ts  -> string | undefined
//!  349  anyFunctionToken(name)          names.ts  -> number | undefined
//!  350  hex4(t)                         names.ts  -> string
//!  351  cellText(row, col, absR, absC)  text.ts   -> string
//!  352  fromExtended(bytes)             tokens.ts -> number
//!  360  parse(text, ctx)                text.ts   -> node tree (ctx: {names, fields, at})
//!  361  toText(tree, at)                text.ts   -> string
//!  362  decode(bytes)                   tokens.ts -> node tree
//!  363  encode(tree)                    tokens.ts -> Uint8Array
//!  364  unwritable(tree)                tokens.ts -> string | null
//!  365  evaluate(tree, env)             engine.ts -> value (env: {cells?, sheets?, at?, object?}, tables; see below)
//!  366  evaluateSheet(cells, base, env) engine.ts -> [[row, col, value]...] in the Map's order
//!  367  unsupported(tree, column, provides) engine.ts -> string | null
//!  368  matchCriteria(index, criteria, opt)  database.ts -> {objects: [ord...], unsupported}
//!  369  databaseRow(index, criteria, columns, units, opt) database.ts -> {subrows, order, orderKnown, header, unsupported}
//!  370  compareValues(a, b)             database.ts -> number (the natural order of a sort)
//!  371  fieldValue(field, units, names) database.ts -> value | undefined
//!  372  sheetValues(sheet)              recalcSheet's plain path: decode + evaluateSheet, COUNT over the index -> [[row, col, value]...]
//!  373  databaseRows(sheet)             every database row: criteria decoded, matched, columns worked out -> [null | {unsupported, result}]
//!  374  parseBatch(list)                parse(text, ctx) for a list of texts against one ctx -> [tree | {error}...]
//!
//! The index (database.ts's ObjectIndex, read from the drawing by the TypeScript): {objects: [{layerName, records: [{name,
//! parametric, fields: [{name, kind, value, code}]}]}], units, names: [[index, name]...]}; an object's ord is its place.
//! opt for 368 is {unnamed?: [[token, bool]...]}, for 369 {rank?: [[[ord...], rank]...]}; columns are null or
//! {formula, summarize, sort: "none" | "ascending" | "descending", precedence, sum}.

// The engine's tables (formula_engine.rs): a cell table is [[row, col, value]...]; env.cells absent means no cell reads;
// env.sheets is [[name, cells]...]; env.at is [row, col]; env.object is {fields: [[rec, field, value]...], count,
// calls: [[fn, [args...], value]...]} (a field or call missing from its table is undefined). A value is a number,
// text, true or false, null, or {error: "#VALUE!"}. provides is [[fn, "cell" | "column"]...].

use crate::formula_ast::{text_value, units_of, Node, ParseCtx};
use crate::formula_database as db;
use crate::formula_engine::{self as eng, Sheets, Universe, Val};
use crate::formula_names as n;
use crate::formula_text::{cell_text, parse, to_text};
use crate::formula_tokens::{decode, encode, from_extended, unwritable};
use rodeo_format::{Obj, Value};

fn arg(input: &Value, i: usize) -> &Value {
    input.at(i)
}

fn num(v: &Value) -> f64 {
    v.as_f64().unwrap_or(f64::NAN)
}

fn opt_str(s: Option<&str>) -> Value {
    match s {
        Some(s) => Value::Str(s.to_string()),
        None => Value::Undefined,
    }
}

fn opt_num(t: Option<f64>) -> Value {
    match t {
        Some(t) => Value::Num(t),
        None => Value::Undefined,
    }
}

fn name_arg(v: &Value) -> Result<String, String> {
    let u = units_of(v);
    String::from_utf16(&u).map_err(|_| rodeo_format::wasm::to_typescript("a name with a lone surrogate"))
}

fn ctx_of(v: &Value) -> ParseCtx {
    let mut ctx = ParseCtx::default();
    if let Value::Arr(names) = v.get("names") {
        for pair in names {
            if let Value::Arr(p) = pair {
                ctx.names.insert(units_of(&p[0]), num(&p[1]));
            }
        }
    }
    if let Value::Arr(fields) = v.get("fields") {
        for f in fields {
            if let Value::Arr(p) = f {
                ctx.fields.insert((units_of(&p[0]), units_of(&p[1])), (num(&p[2]), num(&p[3])));
            }
        }
    }
    // a plain number[] crosses packed
    if let Some(at) = v.get("at").nums() {
        if at.len() >= 2 {
            ctx.at = Some((at[0], at[1]));
        }
    }
    ctx
}

/// the cell a print is for: {row, col} (undefined when the print has none)
fn at_of(v: &Value) -> Option<(f64, f64)> {
    match v {
        Value::Obj(_) => Some((num(v.get("row")), num(v.get("col")))),
        _ => None,
    }
}

/// The module's formula operations (see the list above).
pub fn call(op: u32, input: &Value) -> Result<Value, String> {
    Ok(match op {
        340 => opt_str(n::function_name(num(arg(input, 0)))),
        341 => opt_num(n::function_token(&name_arg(arg(input, 0))?)?),
        342 => opt_str(n::keyword_name(num(arg(input, 0)))),
        343 => opt_num(n::keyword_token(&name_arg(arg(input, 0))?)?),
        344 => opt_str(n::operator_symbol(num(arg(input, 0)))),
        345 => opt_num(n::operator_token(&name_arg(arg(input, 0))?)?),
        346 => opt_str(n::any_operator_symbol(num(arg(input, 0)))),
        347 => opt_num(n::any_operator_token(&name_arg(arg(input, 0))?)?),
        348 => opt_str(n::any_function_name(num(arg(input, 0)))),
        349 => opt_num(n::any_function_token(&name_arg(arg(input, 0))?)?),
        350 => Value::Str(n::hex4(num(arg(input, 0)))?),
        351 => text_value(&cell_text(
            num(arg(input, 0)),
            num(arg(input, 1)),
            matches!(arg(input, 2), Value::Bool(true)),
            matches!(arg(input, 3), Value::Bool(true)),
        )?),
        352 => Value::Num(from_extended(arg(input, 0).as_bytes().ok_or("argument 0 is not bytes")?)?),
        360 => {
            let text = units_of(arg(input, 0));
            let ctx = ctx_of(arg(input, 1));
            parse(&text, &ctx)?.to_value()
        }
        361 => text_value(&to_text(&Node::from_value(arg(input, 0))?, at_of(arg(input, 1)))?),
        362 => decode(arg(input, 0).as_bytes().ok_or("argument 0 is not bytes")?)?.to_value(),
        363 => Value::Bytes(encode(&Node::from_value(arg(input, 0))?)?),
        364 => match unwritable(&Node::from_value(arg(input, 0))?)? {
            Some(s) => Value::Str(s),
            None => Value::Null,
        },
        365 => {
            let node = Node::from_value(arg(input, 0))?;
            let env = arg(input, 1);
            let base = cells_of(env.get("cells"))?;
            let sheets = sheets_of(env.get("sheets"))?;
            let at = at_pair(env.get("at"));
            let object = object_of(env.get("object"))?;
            eng::to_value(&eng::evaluate(&node, base.as_ref(), sheets.as_ref(), at, object.as_ref().map(|o| o as &dyn eng::ObjectAccess), None)?)
        }
        366 => {
            let mut cells: Vec<((f64, f64), Node)> = Vec::new();
            for t in items(arg(input, 0)) {
                let t = items(&t);
                cells.push(((num_at(&t, 0), num_at(&t, 1)), Node::from_value(t.get(2).unwrap_or(&Value::Undefined))?));
            }
            let refs: Vec<((f64, f64), &Node)> = cells.iter().map(|(p, n)| (*p, n)).collect();
            let base = cells_of(arg(input, 1))?.unwrap_or_default();
            let env = arg(input, 2);
            let sheets = sheets_of(env.get("sheets"))?;
            let object = object_of(env.get("object"))?;
            let out = eng::evaluate_sheet(&refs, &base, sheets.as_ref(), object.as_ref().map(|o| o as &dyn eng::ObjectAccess), None)?;
            Value::Arr(out.iter().map(|((r, c), v)| Value::Arr(vec![Value::Num(*r), Value::Num(*c), eng::to_value(v)])).collect())
        }
        367 => {
            let node = Node::from_value(arg(input, 0))?;
            let column = matches!(arg(input, 1), Value::Bool(true));
            let pairs: Vec<(f64, bool)> = items(arg(input, 2))
                .iter()
                .map(|p| {
                    let p = items(p);
                    (num_at(&p, 0), matches!(p.get(1), Some(Value::Str(s)) if s == "column"))
                })
                .collect();
            let provides = move |fun: f64, col: bool| pairs.iter().any(|(f, c)| *f == fun && *c == col);
            match eng::unsupported(&node, column, &provides)? {
                Some(s) => Value::Str(s),
                None => Value::Null,
            }
        }
        368 => {
            let index = index_of(arg(input, 0))?;
            let criteria = Node::from_value(arg(input, 1))?;
            let opt = criteria_opt(arg(input, 2));
            let m = db::match_criteria(&index, &criteria, &opt)?;
            Obj::new()
                .set("objects", Value::Nums(m.objects.iter().map(|&o| o as f64).collect()))
                .set("unsupported", m.unsupported.map(Value::Str).unwrap_or(Value::Null))
                .into()
        }
        369 => {
            let index = index_of(arg(input, 0))?;
            let criteria = Node::from_value(arg(input, 1))?;
            let columns = columns_of(arg(input, 2))?;
            let units = str_of(arg(input, 3))?;
            let opt = row_opt(arg(input, 4));
            let r = db::database_row(&index, &criteria, &columns, &units, &opt)?;
            db_row_value(&r)
        }
        370 => {
            let a = eng::from_value(arg(input, 0)).unwrap_or(Val::Null);
            let b = eng::from_value(arg(input, 1)).unwrap_or(Val::Null);
            Value::Num(db::compare_natural(&a, &b)?)
        }
        371 => {
            let f = field_of(arg(input, 0));
            let units = str_of(arg(input, 1))?;
            let names = names_of(arg(input, 2));
            match db::field_value(&f, &units, &names)? {
                Some(v) => eng::to_value(&v),
                None => Value::Undefined,
            }
        }
        372 => sheet_values(arg(input, 0))?,
        373 => database_rows(arg(input, 0))?,
        374 => parse_batch(arg(input, 0))?,
        _ => return Err(format!("no formula operation {op}")),
    })
}

/// A database row's result as ops 369 and 373 give it: its subrows (values, objects), order, orderKnown, header, unsupported.
fn db_row_value(r: &db::DbRow) -> Value {
    Obj::new()
        .set(
            "subrows",
            Value::Arr(
                r.subrows
                    .iter()
                    .map(|s| {
                        Obj::new()
                            .set("values", Value::Arr(s.values.iter().map(eng::to_value).collect()))
                            .set("objects", Value::Nums(s.objects.iter().map(|&o| o as f64).collect()))
                            .into()
                    })
                    .collect(),
            ),
        )
        .set("order", Value::Nums(r.order.iter().map(|&o| o as f64).collect()))
        .set("orderKnown", r.order_known)
        .set("header", Value::Arr(r.header.iter().map(eng::to_value).collect()))
        .set("unsupported", Value::Arr(r.unsupported.iter().map(|u| u.clone().map(Value::Str).unwrap_or(Value::Null)).collect()))
        .into()
}

const COUNT_FN: f64 = 0x02c7 as f64;
const DATABASE_FN: f64 = 0x029a as f64;

/// COUNT(criteria) in a plain cell: the objects the criteria select (worksheetLive.ts's plainEnv criteriaCall).
struct PlainCriteria<'a> {
    index: &'a db::Index,
}

impl eng::CriteriaAccess for PlainCriteria<'_> {
    fn call(&self, fun: f64, args: &[Node]) -> Result<Option<Val>, String> {
        if fun != COUNT_FN || args.len() != 1 {
            return Ok(None);
        }
        let criteria = Node::Call { fnid: DATABASE_FN, args: vec![args[0].clone()], empty: None };
        let m = db::match_criteria(self.index, &criteria, &db::CriteriaOpt { unnamed: None })?;
        Ok(if m.unsupported.is_some() { None } else { Some(Val::Num(m.objects.len() as f64)) })
    }
}

/// A formula's tokens decoded, or None where the TypeScript's `decoded` gives null (tokens it can't read). A hand-off passes on.
fn decode_or_skip(v: &Value) -> Result<Option<Node>, String> {
    match v.as_bytes() {
        Some(b) => match decode(b) {
            Ok(n) => Ok(Some(n)),
            Err(e) if rodeo_format::wasm::is_to_typescript(&e) => Err(e),
            Err(_) => Ok(None),
        },
        None => Ok(None),
    }
}

/// Op 372: one worksheet's plain formula cells, decoded and worked out as recalcSheet's plain path does (evaluateSheet with
/// the sheet's stored values, the other worksheets' stored values, COUNT over the index). Input: {cells: [[row, col, tokens]],
/// base: [[row, col, value]], sheets: [[name, [[row, col, value]...]]], index}. Output: [[row, col, value]] in the Map's order.
fn sheet_values(input: &Value) -> Result<Value, String> {
    let mut nodes: Vec<((f64, f64), Node)> = Vec::new();
    for t in items(input.get("cells")) {
        let t = items(&t);
        let tokens = t.get(2).unwrap_or(&Value::Undefined);
        if let Some(node) = decode_or_skip(tokens)? {
            nodes.push(((num_at(&t, 0), num_at(&t, 1)), node));
        }
    }
    let refs: Vec<((f64, f64), &Node)> = nodes.iter().map(|(p, n)| (*p, n)).collect();
    let base = cells_of(input.get("base"))?.unwrap_or_default();
    let sheets = sheets_of(input.get("sheets"))?;
    let index = index_of(input.get("index"))?;
    let crit = PlainCriteria { index: &index };
    let missing = Some(eng::err_value("#OBJ!"));
    let out = eng::evaluate_sheet_with(&refs, &base, sheets.as_ref(), None, Some(&crit), missing)?;
    Ok(Value::Arr(out.iter().map(|((r, c), v)| Value::Arr(vec![Value::Num(*r), Value::Num(*c), eng::to_value(v)])).collect()))
}

/// Op 373: every database row of one worksheet: its criteria decoded and matched, and (when matched) its columns worked out.
/// Input: {index, rows: [{criteria: tokens, columns: [null | {formula: tokens or tree, summarize, sort, precedence, sum}]}]}.
/// Output per row: null where its criteria can't be read, else {unsupported (the match's), result (null, or ops 369's value)}.
fn database_rows(input: &Value) -> Result<Value, String> {
    let index = index_of(input.get("index"))?;
    let mut out = Vec::new();
    for row in items(input.get("rows")) {
        let Some(criteria) = decode_or_skip(row.get("criteria"))? else {
            out.push(Value::Null);
            continue;
        };
        let m = db::match_criteria(&index, &criteria, &db::CriteriaOpt { unnamed: None })?;
        let result = if m.unsupported.is_some() {
            Value::Null
        } else {
            let columns = columns_of(row.get("columns"))?;
            db_row_value(&db::database_row(&index, &criteria, &columns, &index.units, &db::RowOpt { rank: None })?)
        };
        out.push(
            Obj::new()
                .set("unsupported", m.unsupported.map(Value::Str).unwrap_or(Value::Null))
                .set("result", result)
                .into(),
        );
    }
    Ok(Value::Arr(out))
}

/// Op 374: a list of formula texts parsed against one name table and field table (the document's, copied in once for the
/// whole list). Input: {ctx: {names, fields}, items: [[text, at]]}. Output per item: the tree, or {error: message}.
fn parse_batch(input: &Value) -> Result<Value, String> {
    let mut ctx = ctx_of(input.get("ctx"));
    let mut out = Vec::new();
    for item in items(input.get("items")) {
        let item = items(&item);
        let text = units_of(item.first().unwrap_or(&Value::Undefined));
        ctx.at = at_pair(item.get(1).unwrap_or(&Value::Undefined));
        out.push(match parse(&text, &ctx) {
            Ok(n) => n.to_value(),
            Err(e) if rodeo_format::wasm::is_to_typescript(&e) => return Err(e),
            Err(e) => Obj::new().set("error", e).into(),
        });
    }
    Ok(Value::Arr(out))
}

/// A list's items: an array's, or a plain number list's (packed, so `.at` doesn't index it).
pub fn items(v: &Value) -> Vec<Value> {
    match v {
        Value::Arr(a) => a.clone(),
        Value::Nums(n) => n.iter().map(|&x| Value::Num(x)).collect(),
        _ => Vec::new(),
    }
}

/// A cell table: [[row, col, value]...]; absent (undefined) is no table at all, and null is an empty one.
fn cells_of(v: &Value) -> Result<Option<Universe>, String> {
    if v.is_undefined() {
        return Ok(None);
    }
    let mut u = Universe::default();
    for t in items(v) {
        let t = items(&t);
        let val = eng::from_value(t.get(2).unwrap_or(&Value::Undefined)).unwrap_or(Val::Null);
        u.set(num_at(&t, 0), num_at(&t, 1), val);
    }
    Ok(Some(u))
}

/// [[name, cells]...] as the other sheets.
fn sheets_of(v: &Value) -> Result<Option<Sheets>, String> {
    if v.is_undefined() {
        return Ok(None);
    }
    let mut out = Sheets::new();
    for pair in items(v) {
        let p = items(&pair);
        let name = units_of(p.first().unwrap_or(&Value::Undefined));
        let u = cells_of(p.get(1).unwrap_or(&Value::Undefined))?.unwrap_or_default();
        out.insert(name, u);
    }
    Ok(Some(out))
}

fn num_at(list: &[Value], i: usize) -> f64 {
    list.get(i).map(num).unwrap_or(f64::NAN)
}

fn at_pair(v: &Value) -> Option<(f64, f64)> {
    let a = items(v);
    if a.len() >= 2 {
        Some((num_at(&a, 0), num_at(&a, 1)))
    } else {
        None
    }
}

/// The object table (see the header), or None when the env has none.
struct TableObject {
    fields: Vec<((Vec<u16>, Vec<u16>), Val)>,
    count: f64,
    calls: Vec<(f64, Vec<Val>, Val)>,
}

impl eng::ObjectAccess for TableObject {
    fn field(&self, rec: &[u16], field: &[u16]) -> Result<Option<Val>, String> {
        Ok(self.fields.iter().find(|((r, f), _)| r == rec && f == field).map(|(_, v)| v.clone()))
    }
    fn count(&self) -> f64 {
        self.count
    }
    fn call(&self, fun: f64, args: &[Val]) -> Result<Option<Val>, String> {
        Ok(self.calls.iter().find(|(f, a, _)| *f == fun && a.as_slice() == args).map(|(_, _, v)| v.clone()))
    }
}

fn object_of(v: &Value) -> Result<Option<TableObject>, String> {
    if v.is_undefined() {
        return Ok(None);
    }
    let mut fields = Vec::new();
    for t in items(v.get("fields")) {
        let t = items(&t);
        let val = eng::from_value(t.get(2).unwrap_or(&Value::Undefined));
        if let Some(val) = val {
            fields.push(((units_of(t.first().unwrap_or(&Value::Undefined)), units_of(t.get(1).unwrap_or(&Value::Undefined))), val));
        }
    }
    let mut calls = Vec::new();
    for t in items(v.get("calls")) {
        let t = items(&t);
        let args: Vec<Val> = items(t.get(1).unwrap_or(&Value::Undefined)).iter().map(|x| eng::from_value(x).unwrap_or(Val::Null)).collect();
        calls.push((num_at(&t, 0), args, eng::from_value(t.get(2).unwrap_or(&Value::Undefined)).unwrap_or(Val::Null)));
    }
    Ok(Some(TableObject { fields, count: num(v.get("count")), calls }))
}

/// database.ts's ObjectIndex as the probe takes it (see the header).
fn index_of(v: &Value) -> Result<db::Index, String> {
    let mut objects = Vec::new();
    for o in items(v.get("objects")) {
        let mut records = Vec::new();
        for r in items(o.get("records")) {
            let mut fields = Vec::new();
            for f in items(r.get("fields")) {
                fields.push(field_of(&f));
            }
            records.push(db::RecIn { name: str_of(r.get("name"))?, parametric: matches!(r.get("parametric"), Value::Bool(true)), fields });
        }
        objects.push(db::ObjIn { layer_name: str_of(o.get("layerName"))?, records });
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
    Ok(db::Index { objects, units, names })
}

/// A record field as the probe takes it: {name, kind, value, code}.
fn field_of(f: &Value) -> db::FieldIn {
    let kind = match f.get("kind") {
        Value::Str(s) => Some(s.clone()),
        _ => None,
    };
    db::FieldIn {
        name: str_of(f.get("name")).unwrap_or_default(),
        kind,
        value: eng::from_value(f.get("value")).unwrap_or(Val::Null),
        code: num(f.get("code")),
    }
}

fn names_of(v: &Value) -> Vec<(f64, String)> {
    items(v)
        .iter()
        .map(|pair| {
            let p = items(pair);
            (num_at(&p, 0), str_of(p.get(1).unwrap_or(&Value::Undefined)).unwrap_or_default())
        })
        .collect()
}

fn str_of(v: &Value) -> Result<String, String> {
    match v {
        Value::Str(s) => Ok(s.clone()),
        _ => Err(rodeo_format::wasm::to_typescript("a name that isn't text")),
    }
}

fn criteria_opt(v: &Value) -> db::CriteriaOpt {
    let unnamed = match v.get("unnamed") {
        Value::Undefined => None,
        list => Some(
            items(list)
                .iter()
                .map(|t| {
                    let t = items(t);
                    (num_at(&t, 0), matches!(t.get(1), Some(Value::Bool(true))))
                })
                .collect(),
        ),
    };
    db::CriteriaOpt { unnamed }
}

fn row_opt(v: &Value) -> db::RowOpt {
    let rank = match v.get("rank") {
        Value::Undefined => None,
        list => Some(
            items(list)
                .iter()
                .map(|t| {
                    let t = items(t);
                    let ords: Vec<f64> = items(t.first().unwrap_or(&Value::Undefined)).iter().map(num).collect();
                    (ords, num_at(&t, 1))
                })
                .collect(),
        ),
    };
    db::RowOpt { rank }
}

fn columns_of(v: &Value) -> Result<Vec<Option<db::ColumnDef>>, String> {
    let mut out = Vec::new();
    for c in items(v) {
        if matches!(c, Value::Null | Value::Undefined) {
            out.push(None);
            continue;
        }
        let sort = match c.get("sort") {
            Value::Str(s) if s == "ascending" => db::Sort::Ascending,
            Value::Str(s) if s == "descending" => db::Sort::Descending,
            _ => db::Sort::None,
        };
        // a column's formula is its tokens (decoded here; undecodable tokens give no column) or a tree (a text header cell)
        let formula = match c.get("formula").as_bytes() {
            Some(_) => match decode_or_skip(c.get("formula"))? {
                Some(n) => n,
                None => {
                    out.push(None);
                    continue;
                }
            },
            None => Node::from_value(c.get("formula"))?,
        };
        out.push(Some(db::ColumnDef {
            formula,
            summarize: matches!(c.get("summarize"), Value::Bool(true)),
            sort,
            precedence: num(c.get("precedence")),
            sum: matches!(c.get("sum"), Value::Bool(true)),
        }));
    }
    Ok(out)
}
