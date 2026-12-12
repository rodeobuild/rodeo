//! recalcSheet, recalcRow, the plain cells worked out (evaluatePlain), the previews (previewPending, evaluateCell): the
//! worksheetLive.ts functions of the same names, step for step (see worksheet_live.rs for the shared helpers).

use super::*;
use crate::formula_engine::CriteriaAccess;
use crate::worksheet_db::{Cell, CVal, Row};
use crate::worksheet_items::{BlockNext, BlockSubrowValues, Cached, SheetItems};

/// The plain cells' COUNT(criteria) (plainEnv's criteriaCall).
pub(crate) struct PlainCriteria<'a, 's> {
    pub live: &'a Live<'s>,
}

impl CriteriaAccess for PlainCriteria<'_, '_> {
    fn call(&self, fun: f64, args: &[Node]) -> R<Option<Val>> {
        if fun != COUNT_FN || args.len() != 1 {
            return Ok(None);
        }
        let criteria = Node::Call { fnid: DATABASE_FN, args: vec![args[0].clone()], empty: None };
        let m = db::match_criteria(&self.live.index()?.index, &criteria, &db::CriteriaOpt { unnamed: None })?;
        Ok(if m.unsupported.is_some() { None } else { Some(Val::Num(m.objects.len() as f64)) })
    }
}

/// `close` in worksheetLive.ts: equal, or within rounding (the file's own digits are then kept).
pub(crate) fn close(a: f64, b: f64) -> bool {
    a == b || (a - b).abs() <= 1e-9 * js::max(js::max(1.0, a.abs()), b.abs())
}

/// `cachedResult` as setCachedResult takes a worked-out Val: a number or a truth value; anything else is `Other`.
fn cached_of_val(v: &Val) -> Cached {
    match v {
        Val::Num(n) => Cached::Num(*n),
        Val::Bool(b) => Cached::Bool(*b),
        _ => Cached::Other,
    }
}

/// A cell value as a block cell holds it (CVal: text or a number).
fn cval_value(v: &CVal) -> Value {
    match v {
        CVal::Num(n) => Value::Num(*n),
        CVal::Text(u) => text_value(u),
    }
}

/// The base of an evaluation: every stored value of the sheet (`values` overriding), the positions a range reads: the
/// numbers the sheet holds and the cells given values.
fn base_universe(s: &SheetItems, values: &OrdMap<Val>) -> Universe {
    let mut u = Universe::default();
    for r in 0..s.rows {
        for c in 0..s.cols {
            let v = stored_value(cell_item(s, r as f64, c as f64));
            if !matches!(v, Val::Null) {
                u.cells.insert(key_of(r as f64, c as f64), v);
            }
        }
    }
    for ((r, c), v) in &values.items {
        u.cells.insert(key_of(*r, *c), v.clone());
    }
    let held = numbers_held(s).into_iter();
    let given = values.items.iter().map(|(p, _)| *p);
    u.positions = unique_positions(held.chain(given));
    u
}

/// evaluatePlain: every plain formula cell worked out, the sheet as it stands but for `formulas` (cells given a formula)
/// and `values` (cells given a value, whatever they held). Results in the order the engine works them out.
pub(crate) fn evaluate_plain(rec: &LiveRec, ctx: &mut Live, kept: &Kept, formulas: &OrdMap<Node>, values: &OrdMap<Val>) -> R<Vec<((f64, f64), Val)>> {
    let Some(s) = wi::read_sheet(&rec.data)? else { return Ok(Vec::new()) };
    let mut nodes: OrdMap<Node> = OrdMap::new();
    for r in 0..s.rows {
        let rf = r as f64;
        if is_database_row(&s, rf) {
            continue;
        }
        for c in 0..s.cols {
            let cf = c as f64;
            if values.has(rf, cf) {
                continue;
            }
            let n: Option<Node> = match kept.get(&key_of(rf, cf)) {
                Some(text) => match parse_at(text, ctx.parse()?, (rf, cf)) {
                    Ok(n) => Some(n),
                    Err(e) if is_to_ts(&e) => return Err(e),
                    Err(_) => None,
                },
                None => match decoded(tokens_of(cell_item(&s, rf, cf)))? {
                    Some(n) => {
                        if eng::unsupported(&n, false, &provided)?.is_some() {
                            None
                        } else {
                            Some(n)
                        }
                    }
                    None => None,
                },
            };
            if let Some(n) = n {
                nodes.set(rf, cf, n);
            }
        }
    }
    for ((r, c), n) in &formulas.items {
        nodes.set(*r, *c, n.clone());
    }
    let base = base_universe(&s, values);
    if nodes.items.iter().any(|(_, n)| reads_sheet(n)) {
        ctx.ready_sheets()?;
    }
    let refs: Vec<((f64, f64), &Node)> = nodes.items.iter().map(|(p, n)| (*p, n)).collect();
    let crit = PlainCriteria { live: &*ctx };
    eng::evaluate_sheet_with(&refs, &base, Some(&ctx.sheets), None, Some(&crit), ctx.missing.clone())
}

/// evaluateCell and previewPending: the values of `pending` (a list of [row, col, entry], the entry a {value} or a
/// {formula}), as the Map of "row,col" to value, in the order they were given.
pub(crate) fn preview_pending(rec: &LiveRec, ctx: &mut Live, kept: &Kept, pending: &Value) -> R<Value> {
    let mut formulas: OrdMap<Node> = OrdMap::new();
    let mut values: OrdMap<Val> = OrdMap::new();
    for t in items(pending) {
        let t = items(&t);
        let (r, c) = (num_at(&t, 0), num_at(&t, 1));
        let entry = t.get(2).unwrap_or(&Value::Undefined);
        if !entry.get("value").is_undefined() {
            // a value: an empty text is an empty cell
            let v = match entry.get("value") {
                Value::Str(s) if s.is_empty() => Val::Null,
                other => val_of(other),
            };
            values.set(r, c, v);
        } else if let Value::Str(f) = entry.get("formula") {
            match parse_at(&text_units(f), ctx.parse()?, (r, c)) {
                Ok(n) => formulas.set(r, c, n),
                Err(e) if is_to_ts(&e) => return Err(e),
                Err(_) => {}
            }
        } else {
            return hand_off("a pending entry that is neither a value nor a formula");
        }
    }
    let all = evaluate_plain(rec, ctx, kept, &formulas, &values)?;
    let mut out: Vec<(Value, Value)> = Vec::new();
    for ((r, c), _) in &formulas.items {
        if let Some((_, v)) = all.iter().find(|((x, y), _)| key_of(*x, *y) == key_of(*r, *c)) {
            let key = format!("{},{}", js::num_to_string(*r), js::num_to_string(*c));
            out.push((Value::Str(key), eng::to_value(v)));
        }
    }
    Ok(Value::Map(out))
}

/// One database row worked out again: its sheet, its block's three bodies and its line heights.
pub(crate) struct RowOut {
    pub body: Vec<u8>,
    pub order: Vec<u8>,
    pub objects: Vec<u8>,
    pub heights: Vec<f64>,
}

/// recalcRow: a database row's lines worked out again from the engine, the header row's cached totals set in the sheet
/// (`s` is changed in place: the caller keeps no older copy of it). None where the row's criteria can't be followed (the
/// row keeps the lines the file holds), and then `s` is not changed.
pub(crate) fn recalc_row(s: &mut SheetItems, row: &Row, ctx: &Live) -> R<Option<RowOut>> {
    let Some(criteria) = decoded(Some(&row.criteria))? else { return Ok(None) };
    let (defs, _) = engine_columns(s, row)?;
    let live_index = ctx.index()?;
    let index = &live_index.index;
    let matched = db::match_criteria(index, &criteria, &db::CriteriaOpt { unnamed: None })?;
    if matched.unsupported.is_some() {
        return Ok(None);
    }
    // the lines the file shows: each subrow's objects by their name indexes, and which subrow each key is
    let mut old_refs: Vec<Vec<f64>> = vec![Vec::new(); row.subrows.len()];
    for o in &row.objects {
        if let Some(i) = js::index_of(o.subrow, old_refs.len()) {
            old_refs[i].push(o.reference);
        }
    }
    let mut old_by_key: HashMap<String, usize> = HashMap::new();
    for (i, refs) in old_refs.iter().enumerate() {
        if !refs.is_empty() && refs.iter().all(|r| *r != 0.0) {
            old_by_key.insert(key_text(refs), i);
        }
    }
    // lines whose sort columns are equal keep the order the file shows them in
    let mut place: HashMap<u64, usize> = HashMap::new();
    for (i, sub) in row.order.iter().enumerate() {
        place.insert(js::map_key(*sub), i);
    }
    let rank_of = |objects: &[usize]| -> Option<f64> {
        let names: Vec<f64> = objects.iter().map(|&o| live_index.name_index.get(o).copied().unwrap_or(f64::NAN)).collect();
        if !names.iter().all(|n| *n != 0.0) {
            return None;
        }
        let old = *old_by_key.get(&key_text(&names))?;
        place.get(&js::map_key(old as f64)).map(|&i| i as f64)
    };
    let sort_any = defs.iter().any(|d| d.as_ref().is_some_and(|d| d.sort != db::Sort::None));
    let first = db::database_row(index, &criteria, &defs, &ctx.units, &db::RowOpt { rank: None })?;
    let result = if sort_any && first.order_known {
        let table: Vec<(Vec<f64>, f64)> = first
            .subrows
            .iter()
            .filter_map(|sr| rank_of(&sr.objects).map(|rk| (sr.objects.iter().map(|&o| o as f64).collect(), rk)))
            .collect();
        db::database_row(index, &criteria, &defs, &ctx.units, &db::RowOpt { rank: Some(table) })?
    } else {
        first
    };
    // each subrow: its values (the engine's where it works them out, else the file's), its refs and its old line
    struct Sub {
        values: Vec<Value>,
        refs: Vec<f64>,
        old: Option<usize>,
    }
    let mut subs: Vec<Sub> = Vec::new();
    for sr in &result.subrows {
        let refs: Vec<f64> = sr.objects.iter().map(|&o| live_index.refs.get(o).copied().unwrap_or(f64::NAN)).collect();
        if live_index.allots && refs.contains(&0.0) {
            return Err(wasm::to_typescript("a database row lists an object with no name index (refOf allots one)"));
        }
        let old = old_by_key.get(&key_text(&refs)).copied();
        let mut values: Vec<Value> = Vec::new();
        for (c, v) in sr.values.iter().enumerate() {
            let has_def = defs.get(c).is_some_and(|d| d.is_some());
            let supported = matches!(result.unsupported.get(c), Some(None));
            if has_def && supported {
                values.push(block_value(v));
                continue;
            }
            let was: Option<&Cell> = old.and_then(|o| row.subrows.get(o)).and_then(|sub| sub.cells.get(c)).and_then(|x| x.as_ref());
            values.push(match was {
                Some(w) if w.raw.is_none() => cval_value(&w.value),
                Some(_) => Value::Str(String::new()),
                None => Value::Null,
            });
        }
        subs.push(Sub { values, refs, old });
    }
    // a number close to the file's own number keeps the file's digits
    for (i, sr) in subs.iter_mut().enumerate() {
        for c in 0..sr.values.len() {
            let Value::Num(v) = sr.values[c] else { continue };
            let was: Option<&Cell> = row.subrows.get(i).and_then(|s| s.cells.get(c)).and_then(|x| x.as_ref());
            if let Some(w) = was {
                if w.raw.is_none() {
                    if let CVal::Num(wv) = w.value {
                        if close(v, wv) {
                            sr.values[c] = Value::Num(wv);
                        }
                    }
                }
            }
        }
    }
    // the display order: the engine's; where it can't say, the file's while the lines are the file's, else the stored order
    let mut order: Vec<usize> = (0..subs.len()).collect();
    if result.order_known {
        order = result.order.clone();
    } else if subs.len() == row.subrows.len() && subs.iter().all(|s| s.old.is_some()) {
        let mut now: HashMap<u64, usize> = HashMap::new();
        for (i, s) in subs.iter().enumerate() {
            now.insert(js::map_key(s.old.unwrap_or(0) as f64), i);
        }
        let kept: Vec<Option<usize>> = row.order.iter().map(|o| now.get(&js::map_key(*o)).copied()).collect();
        let distinct: HashSet<usize> = kept.iter().flatten().copied().collect();
        if kept.iter().all(|k| k.is_some()) && distinct.len() == subs.len() {
            order = kept.into_iter().flatten().collect();
        }
    }
    let height = row.subrows.first().map(|s| s.height).unwrap_or(row.height);
    let format = wi::subrow_format();
    let next = BlockNext {
        block: row.block,
        cols: s.cols as usize,
        subrow_height: height,
        first_top: row.top + row.height,
        formats: defs.iter().map(|_| Some(format.clone())).collect(),
        int_columns: None,
        subrows: subs
            .iter()
            .enumerate()
            .map(|(i, sr)| BlockSubrowValues {
                values: sr.values.clone(),
                refs: sr.refs.clone(),
                height: Some(row.subrows.get(i).map(|s| s.height).unwrap_or(height)),
                w: None,
            })
            .collect(),
        order: order.iter().map(|&o| o as f64).collect(),
    };
    let heights: Vec<f64> = (0..subs.len()).map(|i| row.subrows.get(i).map(|s| s.height).unwrap_or(height)).collect();
    let (body, order_rec, objects) = wi::build_block(Some(row), &next)?;
    // the header row: how many lines, and each column's total (or, for text, how many lines have some)
    let hi = js::index_of(row.row, s.row_heads.len()).ok_or_else(|| wasm::to_typescript("a database row without a head entry"))?;
    if let Some(head) = s.row_heads[hi].item.clone() {
        if u16_at(&head, 12) as usize != subs.len() {
            let mut item = head;
            let n = subs.len() as u32;
            item[12] = n as u8;
            item[13] = (n >> 8) as u8;
            let flags = s.row_heads[hi].flags;
            s.row_heads[hi] = wi::Entry { flags, item: Some(item) };
        }
    }
    for (c, d) in defs.iter().enumerate() {
        if d.is_none() {
            continue;
        }
        if !matches!(result.unsupported.get(c), Some(None)) {
            continue;
        }
        let h = match result.header.get(c) {
            Some(Val::Num(h)) => *h,
            _ => continue,
        };
        if tokens_of(must_cell_item(s, row.row, c as f64)?).is_none() {
            continue;
        }
        if subs.iter().any(|sr| match sr.values.get(c) {
            Some(Value::Str(t)) => !t.is_empty(),
            Some(Value::Str16(u)) => !u.is_empty(),
            _ => false,
        }) {
            continue;
        }
        if let Some((kind, value)) = row.columns.get(c).and_then(|col| col.result) {
            if kind != RESULT_TEXT_KIND && close(value, h) {
                continue;
            }
        }
        wi::set_cached_result_in(s, row.row, c as f64, &Cached::Num(h))?;
    }
    Ok(Some(RowOut { body, order: order_rec, objects, heights }))
}

/// recalcSheet: the worksheet with its cached values worked out again. Returns the record (None when nothing changed),
/// whether a formula reads another worksheet, and the blocks whose lines changed (by name index).
pub(crate) fn recalc_sheet_value(rec: &LiveRec, ctx: &mut Live, kept: &Kept) -> R<Value> {
    let out = recalc_sheet(rec, ctx, kept)?;
    let blocks_v: Vec<(Value, Value)> = out
        .blocks
        .into_iter()
        .map(|(k, (body, order, objects))| {
            (Value::Num(k), Obj::new().set("body", Value::Bytes(body)).set("order", Value::Bytes(order)).set("objects", Value::Bytes(objects)).into())
        })
        .collect();
    Ok(Obj::new()
        .set("data", out.data.map_or(Value::Null, Value::Bytes))
        .set("blocks", Value::Map(blocks_v))
        .set("readsSheets", out.reads)
        .into())
}

/// recalcSheet's result (RecalcResult): the worksheet's new bytes (None when nothing in it changed), the blocks whose
/// lines changed by name index with their three bodies, and whether a formula reads another worksheet's cell.
pub(crate) struct SheetOut {
    pub data: Option<Vec<u8>>,
    pub blocks: Vec<(f64, (Vec<u8>, Vec<u8>, Vec<u8>))>,
    pub reads: bool,
}

/// recalcSheet: the worksheet `rec` worked out with `ctx` and the formulas the caller holds.
pub(crate) fn recalc_sheet(rec: &LiveRec, ctx: &mut Live, kept: &Kept) -> R<SheetOut> {
    let Some(start) = wi::read_sheet(&rec.data)? else {
        return Ok(SheetOut { data: None, blocks: Vec::new(), reads: false });
    };
    let mut s = start;
    let had = sheet_blocks_map(rec);
    let rows = wdb::read_database_rows(&rec.data, &had)?;
    let mut heights: Vec<(f64, Vec<f64>)> = Vec::new();
    let mut blocks: Vec<(f64, (Vec<u8>, Vec<u8>, Vec<u8>))> = Vec::new();
    for row in &rows {
        map_set(&mut heights, row.row, row.subrows.iter().map(|x| x.height).collect());
        let Some(next) = recalc_row(&mut s, row, &*ctx)? else { continue };
        map_set(&mut heights, row.row, next.heights.clone());
        let old = had.get(&js::map_key(row.block));
        let same = match old {
            Some(o) => {
                same_bytes(body_of(o.data), &next.body)
                    && o.order.is_some_and(|ob| same_bytes(body_of(ob), &next.order))
                    && o.objects.is_some_and(|ob| same_bytes(body_of(ob), &next.objects))
            }
            None => false,
        };
        if !same {
            map_set(&mut blocks, row.block, (next.body, next.order, next.objects));
        }
    }
    if !rows.is_empty() {
        s = wi::retop(&s, &heights)?;
    }

    // plain rows: the file's formula cells, and the ones the caller holds
    let mut nodes: OrdMap<Node> = OrdMap::new();
    let mut from_file: HashSet<Key> = HashSet::new();
    for r in 0..s.rows {
        let rf = r as f64;
        if is_database_row(&s, rf) {
            continue;
        }
        for c in 0..s.cols {
            let cf = c as f64;
            let key = key_of(rf, cf);
            if let Some(text) = kept.get(&key) {
                match parse_at(text, ctx.parse()?, (rf, cf)) {
                    Ok(n) => nodes.set(rf, cf, n),
                    Err(e) if is_to_ts(&e) => return Err(e),
                    Err(_) => {}
                }
                continue;
            }
            if let Some(n) = decoded(tokens_of(cell_item(&s, rf, cf)))? {
                if eng::unsupported(&n, false, &provided)?.is_none() {
                    nodes.set(rf, cf, n);
                    from_file.insert(key);
                }
            }
        }
    }
    if !nodes.items.is_empty() {
        let base = base_universe(&s, &OrdMap::new());
        if nodes.items.iter().any(|(_, n)| reads_sheet(n)) {
            ctx.ready_sheets()?;
        }
        let refs: Vec<((f64, f64), &Node)> = nodes.items.iter().map(|(p, n)| (*p, n)).collect();
        let crit = PlainCriteria { live: &*ctx };
        let values = eng::evaluate_sheet_with(&refs, &base, Some(&ctx.sheets), None, Some(&crit), ctx.missing.clone())?;
        for ((r, c), v) in values {
            if let Val::Err(e) = &v {
                if e == NO_RULE {
                    continue;
                }
            }
            let was = stored_value(must_cell_item(&s, r, c)?);
            if let (Val::Num(x), Val::Num(w)) = (&v, &was) {
                if close(*x, *w) {
                    continue;
                }
            }
            if from_file.contains(&key_of(r, c)) {
                wi::set_cached_result_in(&mut s, r, c, &cached_of_val(&v))?;
            } else {
                wi::plain_value_in(&mut s, r, c, &wval_of(&v))?;
            }
        }
    }
    let data = wi::lay_sheet(&s)?;
    let reads = nodes.items.iter().any(|(_, n)| reads_sheet(n));
    let changed = !same_bytes(&data, &rec.data);
    Ok(SheetOut { data: if changed { Some(data) } else { None }, blocks, reads })
}
