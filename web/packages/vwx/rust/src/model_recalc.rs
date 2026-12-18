//! The session's recalculateWorksheets on a held drawing (slice 14; operation 1093, dispatched here from lib.rs).
//!
//!   1093 recalcWorksheets [heldId, units, kept, only|null]  -> {sets: [[record, bytes]...], changed: [nameIndex...]}
//!        works out every worksheet (or those whose name index is in `only`) as edit.ts's recalculateWorksheets does,
//!        those that read other worksheets once more after the others, and answers the records it changed (each with
//!        its new bytes, by record index, in order) and the worksheets that changed, in the order they first changed.
//!        `units` is the drawing's unit name (DocumentInfo.units, from the header) and `kept` the formulas the editor
//!        holds, [[nameIndex, [[row, col, text]...]]...]. Nothing else crosses: the recalculation's context is built here
//!        from the held records, as edit.ts's recalcContext builds it from the Model, each part when it is first read
//!        (worksheet_live.rs's LiveSource), as the TypeScript's callbacks read it:
//!          - the formula engine's object index (database.ts's objectIndex), when a database row or a COUNT reads it:
//!            the objects Model.objects lists on each layer that have a record (model_index.rs's walk, which lists what
//!            the visitor lists without reading shapes or expansions), each with Model.rec's record (the last one added
//!            under its id), its name index, its layer's name and recordsOf's records, with their field type codes as
//!            formatsOf reads them;
//!          - the parse context (Model.formulaContext), when a held formula is parsed: layer names and the name table,
//!            and formatDef's fields;
//!          - the other worksheets' cells by name (sheetCell), each time a worksheet whose formulas read them is worked
//!            out, from the worksheets as this recalculation has left them; #OBJ! for a name that is no worksheet.
//!        refOf answers an object's own name index; one with none (the editor allots it a fresh one in its plan) hands
//!        the whole recalculation to the TypeScript.
//!
//!   1184 checkWorksheetFormula [heldId, text, row, col]  -> {error} | {why}: Model.checkWorksheetFormula (formulaCheck)
//!        on the held drawing, the parse's names and record fields read from its Doc once (parse_context, kept with it)
//!
//!   1183 worksheetLive [heldId, units, nameIndex, kept]  -> WorksheetLive | null
//!        Model.worksheetLive on the held drawing: readLive of the worksheet `nameIndex` (the last record under it, as
//!        Model.worksheets keeps it; null when there is none or it can't be read), its database rows matched against the
//!        object index above (database_index), built only when the worksheet has a database row (the only reader of it);
//!        `kept` the formulas the editor holds for it, [[row, col, text]...].

use crate::formula_ast::{units_of, ParseCtx, Units};
use crate::formula_database as db;
use crate::formula_engine::{Sheets, Universe, Val};
use crate::model_doc::{with_doc, Doc};
use crate::model_gather::guid_at;
use crate::model_index::walks_of;
use crate::params::{read_format, read_values, record_format, RecVal, RECORD, RECORD_FORMAT};
use crate::formula_ops::items;
use crate::types::num;
use crate::worksheet::{DATABASE_BLOCK, DATABASE_OBJECTS, DATABASE_ORDER, WORKSHEET};
use crate::worksheet_items as wi;
use crate::worksheet_live::{cell_item, kept_of, read_live, recalc_sheet, sheet_blocks_map, stored_value, Kept, Live, LiveIndex, LiveRec, LiveSource};
use crate::worksheet_db as wdb;
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};
use std::cell::RefCell;
use std::collections::{HashMap, HashSet};

type R<T> = Result<T, String>;

/// Rec.nameIndex
const NAME_AT: usize = 0x1a;
/// where a database block's records' bodies start (recalculateWorksheets' withBody)
const BODY_AT: usize = 0x50;

fn name_index(d: &[u8]) -> R<u32> {
    match d.get(NAME_AT..NAME_AT + 2) {
        Some(b) => Ok(u16::from_le_bytes([b[0], b[1]]) as u32),
        None => Err(to_typescript("a record too short for its name index")),
    }
}

/// layerName(r): the layer's name, or "Layer n" by its place among the layers.
fn layer_name(doc: &Doc, k: usize) -> String {
    crate::model_tree::layer_texts(doc.tree.data[doc.layer_recs[k]]).name.unwrap_or_else(|| format!("Layer {}", k + 1))
}

/// formatsOf: each record format's field type codes by lower-case field name, by its lower-case name (the first format
/// record under a name).
fn formats_of(doc: &Doc) -> R<HashMap<String, HashMap<String, f64>>> {
    let t = &doc.tree;
    let mut out: HashMap<String, HashMap<String, f64>> = HashMap::new();
    for i in 0..t.data.len() {
        if t.ty(i) != RECORD_FORMAT {
            continue;
        }
        let n = name_index(t.data[i])?;
        if n == 0 {
            continue;
        }
        let Some(name) = doc.name_of.get(&n) else { continue };
        let key = name.to_lowercase();
        if out.contains_key(&key) {
            continue;
        }
        let fmt = read_format(t.data[i]).map_err(|_| to_typescript("a record format that can't be read"))?;
        out.insert(key, fmt.fields.iter().map(|f| (f.name.to_lowercase(), f.ty as f64)).collect());
    }
    Ok(out)
}

/// recordsOf(r) as the formula engine's index reads it: each record attached to the object whose format is known and
/// whose values fit it, with its fields' type codes.
fn records_of(doc: &Doc, r: usize, codes: &HashMap<String, HashMap<String, f64>>) -> R<Vec<db::RecIn>> {
    let t = &doc.tree;
    let formats = doc.formats.as_ref().map_err(|_| to_typescript("a record format that can't be read"))?;
    let mut out = Vec::new();
    for &c in t.children(r) {
        if t.ty(c) != RECORD {
            continue;
        }
        let format = record_format(t.data[c]).map_err(|_| to_typescript("a record too short for its format"))? as u32;
        let Some(fmt) = formats.get(&format) else { continue };
        let Some(values) = read_values(t.data[c], fmt).map_err(|_| to_typescript("a record that can't be read"))? else { continue };
        let name = doc.name_of.get(&format).cloned().unwrap_or_else(|| format!("#{format}"));
        let own = codes.get(&name.to_lowercase());
        let mut fields = Vec::with_capacity(values.len());
        for f in values {
            let value = match f.value {
                RecVal::Str(s) => Val::Text(s.encode_utf16().collect()),
                RecVal::Num(x) => Val::Num(x),
                RecVal::Bool(b) => Val::Bool(b),
                RecVal::Other(_) => return Err(to_typescript("a record value that is not a string, number or boolean")),
            };
            let code = own.and_then(|m| m.get(&f.name.to_lowercase())).copied().unwrap_or(0.0);
            fields.push(db::FieldIn { name: f.name, kind: Some(f.kind.name().to_string()), value, code });
        }
        out.push(db::RecIn { name, parametric: fmt.parametric, fields });
    }
    Ok(out)
}

/// The formula engine's object index (objectIndex over the Model), each object's refOf its own name index.
fn database_index(doc: &Doc, units: &str) -> R<LiveIndex> {
    let t = &doc.tree;
    let walks = walks_of(doc)?;
    // Model.objects(layer id) answers the last layer under an id: two layers with one id go to the TypeScript
    let mut ids = HashSet::new();
    for &l in &doc.layer_recs {
        if !ids.insert(guid_at(t.data[l])) {
            return Err(to_typescript("two layers with one id"));
        }
    }
    // Model.rec(id): the layer under its id as its walk starts, then each object the walk adds (the last one wins)
    let mut rec_of: HashMap<[u8; 16], u32> = HashMap::new();
    for (k, adds) in walks.iter().enumerate() {
        rec_of.insert(guid_at(t.data[doc.layer_recs[k]]), doc.layer_recs[k] as u32);
        for &(_, r) in adds {
            rec_of.insert(guid_at(t.data[r as usize]), r);
        }
    }
    let codes = formats_of(doc)?;
    let mut objects = Vec::new();
    let mut names = Vec::new();
    for (k, adds) in walks.iter().enumerate() {
        let layer_name = crate::model_tree::layer_texts(t.data[doc.layer_recs[k]]).name.unwrap_or_default();
        for &(listed, c) in adds {
            if !listed {
                continue;
            }
            let r = rec_of[&guid_at(t.data[c as usize])] as usize;
            names.push(name_index(t.data[r])? as f64);
            objects.push(db::ObjIn { layer_name: layer_name.clone(), records: records_of(doc, r, &codes)? });
        }
    }
    let table = doc.name_order_map().into_iter().map(|(k, v)| (num(&k), if let Value::Str(s) = v { s } else { String::new() })).collect();
    let refs = names.clone();
    Ok(LiveIndex { index: db::Index { objects, units: units.to_string(), names: table }, name_index: names, refs, allots: true })
}

/// formulaContext: names (each layer's by its name, then the name table's) and formatDef's fields by record name.
pub(crate) fn parse_context(doc: &Doc) -> R<ParseCtx> {
    // formulaContext's byName: the layers' names, then the name table's in its order (each index once), a later one of a
    // name winning; read from the Doc's own lists (no Value of the names made)
    let t = &doc.tree;
    let mut ctx = ParseCtx::default();
    ctx.names.reserve(doc.layer_recs.len() + doc.name_of.len());
    for k in 0..doc.layer_recs.len() {
        let n = name_index(t.data[doc.layer_recs[k]])?;
        if n != 0 {
            ctx.names.insert(layer_name(doc, k).encode_utf16().collect(), n as f64);
        }
    }
    let mut seen = std::collections::HashSet::with_capacity(doc.name_of.len());
    for (k, _) in &doc.name_order {
        if seen.insert(*k) {
            let name = doc.name_of.get(k).map_or("", String::as_str);
            ctx.names.insert(name.encode_utf16().collect(), *k as f64);
        }
    }
    // each name's record format's fields (the first field of a name winning, as fields.find does)
    let formats = doc.formats.as_ref().map_err(|_| to_typescript("a record format that can't be read"))?;
    let mut fields = Vec::new();
    for (name, &i) in &ctx.names {
        if let Some(fmt) = formats.get(&(i as u32)) {
            for f in &fmt.fields {
                fields.push(((name.clone(), f.name.encode_utf16().collect::<Units>()), (f.ty as f64, f.off as f64)));
            }
        }
    }
    for (key, v) in fields {
        ctx.fields.entry(key).or_insert(v);
    }
    Ok(ctx)
}

/// A worksheet's cells as sheetCell reads them (cellValueAt): every cell's stored value.
fn universe_of(data: &[u8]) -> R<Universe> {
    let mut u = Universe::default();
    let s = wi::read_sheet(data).map_err(|_| to_typescript("a worksheet that can't be read"))?;
    if let Some(s) = s {
        for r in 0..s.rows {
            for c in 0..s.cols {
                let v = stored_value(cell_item(&s, r as f64, c as f64));
                if !matches!(v, Val::Null) {
                    u.set(r as f64, c as f64, v);
                }
            }
        }
    }
    Ok(u)
}

/// The recalculation's records: the held drawing's, with what it has changed so far (the plan's `cur`).
struct Plan<'d, 'a, 'l> {
    doc: &'d Doc<'a, 'l>,
    cur: RefCell<HashMap<usize, Vec<u8>>>,
}

impl Plan<'_, '_, '_> {
    /// p.cur(i), copied out
    fn cur_vec(&self, i: usize) -> Vec<u8> {
        match self.cur.borrow().get(&i) {
            Some(d) => d.clone(),
            None => self.doc.tree.data[i].to_vec(),
        }
    }

    fn with_cur<T>(&self, i: usize, f: impl FnOnce(&[u8]) -> T) -> T {
        match self.cur.borrow().get(&i) {
            Some(d) => f(d),
            None => f(self.doc.tree.data[i]),
        }
    }

    /// view(r): a worksheet and everything under it as the plan has it now.
    fn view(&self, i: usize) -> R<LiveRec> {
        let data = self.cur_vec(i);
        Ok(LiveRec {
            ty: self.doc.tree.ty(i) as f64,
            name_index: name_index(&data)? as f64,
            data,
            children: self.doc.tree.children(i).iter().map(|&c| self.view(c)).collect::<R<Vec<_>>>()?,
        })
    }

    /// withBody: the record's first 0x50 bytes with `body` after them, its length written at +0.
    fn set_body(&self, i: usize, body: &[u8]) -> R<()> {
        let mut d = self.with_cur(i, |old| old[..old.len().min(BODY_AT)].to_vec());
        d.extend_from_slice(body);
        if d.len() < 8 {
            return Err(to_typescript("a block record too short for its length"));
        }
        let n = d.len() as u64;
        d[..8].copy_from_slice(&n.to_le_bytes());
        self.cur.borrow_mut().insert(i, d);
        Ok(())
    }
}

/// What the recalculation reads of the drawing, when it first reads it (edit.ts's recalcContext).
struct Source<'p, 'd, 'a, 'l> {
    plan: &'p Plan<'d, 'a, 'l>,
    units: String,
    /// sheetCell's worksheets by name (the last one under a name)
    by_name: Vec<(Units, usize)>,
}

impl LiveSource for Source<'_, '_, '_, '_> {
    fn index(&self) -> R<LiveIndex> {
        database_index(self.plan.doc, &self.units)
    }

    fn parse(&self) -> R<ParseCtx> {
        parse_context(self.plan.doc)
    }

    fn sheets(&self) -> R<Sheets> {
        let mut out = Sheets::new();
        for (name, r) in &self.by_name {
            out.insert(name.clone(), self.plan.with_cur(*r, universe_of)?);
        }
        Ok(out)
    }
}

fn first_child(doc: &Doc, parent: usize, f: impl Fn(usize) -> R<bool>) -> R<Option<usize>> {
    for &c in doc.tree.children(parent) {
        if f(c)? {
            return Ok(Some(c));
        }
    }
    Ok(None)
}

/// recalculateWorksheets' loop: the records it changes and the worksheets that changed.
fn recalc_all(doc: &Doc, units: &str, kept: &HashMap<u32, Kept>, only: Option<&[f64]>) -> R<(Vec<(usize, Vec<u8>)>, Vec<u32>)> {
    let t = &doc.tree;
    // Model.worksheets: by name index, each in the place its name index first came, the last record under it
    let mut sheets: Vec<(u32, usize)> = Vec::new();
    let mut place: HashMap<u32, usize> = HashMap::new();
    for i in 0..t.data.len() {
        if t.ty(i) == WORKSHEET {
            let n = name_index(t.data[i])?;
            match place.get(&n) {
                Some(&k) => sheets[k].1 = i,
                None => {
                    place.insert(n, sheets.len());
                    sheets.push((n, i));
                }
            }
        }
    }
    let mut by_name: Vec<(Units, usize)> = Vec::new();
    for &(n, r) in &sheets {
        if let Some(name) = doc.name_of.get(&n) {
            let name: Units = name.encode_utf16().collect();
            match by_name.iter_mut().find(|(k, _)| *k == name) {
                Some(slot) => slot.1 = r,
                None => by_name.push((name, r)),
            }
        }
    }
    let plan = Plan { doc, cur: RefCell::new(HashMap::new()) };
    let source = Source { plan: &plan, units: units.to_string(), by_name };
    let mut ctx = Live::from_source(&source, units.to_string(), Some(Val::Err("#OBJ!".to_string())));
    let mut changed: Vec<u32> = Vec::new();
    let none = Kept::new();
    // works one worksheet out into the plan; true when it reads other worksheets' cells
    let mut apply = |n: u32, r: usize, ctx: &mut Live| -> R<bool> {
        let view = plan.view(r)?;
        let res = recalc_sheet(&view, ctx, kept.get(&n).unwrap_or(&none))?;
        let mut touched = false;
        if let Some(d) = res.data {
            plan.cur.borrow_mut().insert(r, d);
            touched = true;
        }
        for (block, (body, order, objects)) in &res.blocks {
            let b = first_child(doc, r, |c| Ok(t.ty(c) == DATABASE_BLOCK && name_index(t.data[c])? as f64 == *block))?;
            let Some(b) = b else { continue };
            let o = first_child(doc, b, |c| Ok(t.ty(c) == DATABASE_ORDER))?;
            let ob = first_child(doc, b, |c| Ok(t.ty(c) == DATABASE_OBJECTS))?;
            let (Some(o), Some(ob)) = (o, ob) else { continue };
            plan.set_body(b, body)?;
            plan.set_body(o, order)?;
            plan.set_body(ob, objects)?;
            touched = true;
        }
        if touched && !changed.contains(&n) {
            changed.push(n);
        }
        Ok(res.reads)
    };
    let list: Vec<(u32, usize)> = sheets.iter().copied().filter(|(n, _)| only.is_none_or(|o| o.contains(&(*n as f64)))).collect();
    let mut again = Vec::new();
    for &(n, r) in &list {
        if apply(n, r, &mut ctx)? {
            again.push((n, r));
        }
    }
    for &(n, r) in &again {
        apply(n, r, &mut ctx)?;
    }
    drop(ctx);
    let mut sets: Vec<(usize, Vec<u8>)> = plan.cur.into_inner().into_iter().collect();
    sets.sort_by_key(|(i, _)| *i);
    Ok((sets, changed))
}

/// The module's operation 1093 (see the doc comment).
pub fn call(op: u32, input: &Value) -> R<Value> {
    let id = input.at(0).as_f64().ok_or("the held id is not a number")?;
    if op == 1183 {
        return worksheet_live_op(id, input);
    }
    if op == 1184 {
        // Model.checkWorksheetFormula: formulaCheck of the text at [row, col], with the Doc's parse context (kept with it)
        let text = units_of(input.at(1));
        let at = (num(input.at(2)), num(input.at(3)));
        return with_doc(id, |doc| {
            let mut slot = doc.memo.parse_ctx.borrow_mut();
            let ctx = match slot.get_or_insert_with(|| parse_context(doc)) {
                Ok(c) => c,
                Err(e) => return Err(e.clone()),
            };
            ctx.at = Some(at);
            crate::worksheet_live::formula_check(&text, ctx)
        });
    }
    if op != 1093 {
        return Err(format!("no worksheet recalculation operation {op}"));
    }
    let units = match input.at(1) {
        Value::Str(s) => s.clone(),
        _ => return Err(to_typescript("no drawing units")),
    };
    let mut kept: HashMap<u32, Kept> = HashMap::new();
    for pair in items(input.at(2)) {
        let p = items(&pair);
        kept.insert(p.first().map(num).unwrap_or(f64::NAN) as u32, kept_of(p.get(1).unwrap_or(&Value::Undefined)));
    }
    let only: Option<Vec<f64>> = match input.at(3) {
        Value::Undefined | Value::Null => None,
        v => Some(items(v).iter().map(num).collect()),
    };
    with_doc(id, |doc| {
        let (sets, changed) = recalc_all(doc, &units, &kept, only.as_deref())?;
        Ok(Obj::new()
            .set("sets", Value::Arr(sets.into_iter().map(|(i, d)| Value::Arr(vec![Value::Num(i as f64), Value::Bytes(d)])).collect()))
            .set("changed", Value::Nums(changed.into_iter().map(|n| n as f64).collect()))
            .into())
    })
}

/// Operation 1183, Model.worksheetLive (see the doc comment).
fn worksheet_live_op(id: f64, input: &Value) -> R<Value> {
    let units = match input.at(1) {
        Value::Str(s) => s.clone(),
        _ => return Err(to_typescript("no drawing units")),
    };
    let index = input.at(2).as_f64().ok_or("the worksheet's name index is not a number")?;
    let kept = kept_of(input.at(3));
    with_doc(id, |doc| {
        // Model.worksheets.get(index): the last worksheet record under the name index (kept with the Doc)
        if index.fract() != 0.0 || !(0.0..=u32::MAX as f64).contains(&index) {
            return Ok(Value::Null);
        }
        let Some(r) = crate::model_index::worksheet_of_name(doc, index as u32)? else { return Ok(Value::Null) };
        // readLive's first step: a worksheet it can't read is null, before anything else is read
        if wi::read_sheet(doc.tree.data[r])?.is_none() {
            return Ok(Value::Null);
        }
        let plan = Plan { doc, cur: RefCell::new(HashMap::new()) };
        let view = plan.view(r)?;
        let rows = wdb::read_database_rows(&view.data, &sheet_blocks_map(&view))?;
        let index = if rows.is_empty() { None } else { Some(live_index_in(doc, &units)?) };
        Ok(read_live(&view, index.as_deref(), &kept)?.unwrap_or(Value::Null))
    })
}

/// database_index of the Doc in `units`, kept with the Doc (its memo's live_index) while the units stay the same.
fn live_index_in(doc: &Doc, units: &str) -> R<std::rc::Rc<LiveIndex>> {
    if let Some((u, ix)) = doc.memo.live_index.borrow().as_ref() {
        if u == units {
            return Ok(ix.clone());
        }
    }
    let ix = std::rc::Rc::new(database_index(doc, units)?);
    *doc.memo.live_index.borrow_mut() = Some((units.to_string(), ix.clone()));
    Ok(ix)
}
