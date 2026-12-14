//! write.ts's dwgFromDxf (operation 2): an AutoCAD 2000 DXF text to a DWG 2000 file and its report. The gathering of the
//! save time and the two GUIDs is the caller's (Env): the module has no clock or randomness, and the TypeScript passes
//! the same values to its own fallback. Step for step with write.ts's dwgFromDxf, from parseDxf to assemble.

use std::collections::{HashMap, HashSet};

use rodeo_format::{js, Obj, Value};

use crate::write_bits::{object_bytes, Vec3, HANDLE_HARD_POINTER, HANDLE_SOFT_POINTER, R};
use crate::write_dxf::{handle_of, parse_dxf, DxfParts, Pair, Rec};

use crate::write_header::{assemble, Env};
use crate::write_objects::{
    encode_units, object_data, object_handles, plot_of, put_default_dictionary, put_dictionary, put_layout, unit_encodable, units_of,
    Counts, Encoder, Fresh, PLOT_LAYOUT, PLOT_MODEL, T_MLINESTYLE, T_PLACEHOLDER, upper,
};
use crate::write_tables::{blocks_of, encoded_record, tables_of, vport_object, write_block_ends, write_tables, BlockParts, Tables};

/// The result of the writer: the file's bytes and what it wrote and left out.
pub struct Written {
    pub bytes: Vec<u8>,
    pub written: Counts,
    pub skipped: Counts,
}

/// A Map.set on a list keyed by text: an existing key keeps its place and takes the new value.
fn map_set<T>(list: &mut Vec<(String, T)>, key: String, value: T) {
    match list.iter_mut().find(|(k, _)| *k == key) {
        Some(slot) => slot.1 = value,
        None => list.push((key, value)),
    }
}

/// The DXF's root (named objects) dictionary: the DICTIONARY whose owner is 0.
fn root_of<'d, 'a>(dxf: &'d DxfParts<'a>) -> Option<&'d Rec<'a>> {
    dxf.section("OBJECTS").iter().find(|r| r.ty == "DICTIONARY" && r.handle(330.0) == 0.0)
}

/// The DXF LAYOUT object whose paper space block record is `block`, or None.
fn layout_rec_of<'d, 'a>(dxf: &'d DxfParts<'a>, block: f64) -> Option<&'d Rec<'a>> {
    if block == 0.0 {
        return None;
    }
    dxf.section("OBJECTS").iter().find(|r| r.ty == "LAYOUT" && r.all(330.0).last().map(|t| handle_of(t)) == Some(block))
}

/// A sheet's paper space block name: `*PAPER_SPACE` or `*PAPER_SPACE` followed by digits.
fn is_later_layout(name: &str) -> bool {
    match name.strip_prefix("*PAPER_SPACE") {
        Some(rest) => !rest.is_empty() && rest.bytes().all(|b| b.is_ascii_digit()),
        None => false,
    }
}

/// The paper space block records of the drawing's sheets in tab order (sheetBlocksOf).
fn sheet_blocks_of(dxf: &DxfParts) -> Vec<(String, f64)> {
    let mut found: Vec<(String, f64)> = Vec::new();
    for r in dxf.section("TABLES") {
        if r.ty != "BLOCK_RECORD" {
            continue;
        }
        let name = upper(r.first(2.0).unwrap_or(""));
        if name == "*PAPER_SPACE" || is_later_layout(&name) {
            let h = r.handle(5.0);
            map_set(&mut found, name, h);
        }
    }
    if !found.iter().any(|(k, _)| k == "*PAPER_SPACE") {
        found.push(("*PAPER_SPACE".to_string(), 0.0));
    }
    let order = |name: &str| -> f64 {
        if name == "*PAPER_SPACE" {
            0.0
        } else {
            js::to_number(&name["*PAPER_SPACE".len()..]) + 1.0
        }
    };
    let mut keyed: Vec<((String, f64), f64)> = found.into_iter().map(|e| {
        let o = order(&e.0);
        (e, o)
    }).collect();
    js::sort_by(&mut keyed, |a, b| a.1 - b.1);
    keyed.into_iter().map(|(e, _)| e).collect()
}

/// The handles the writer adds beyond the DXF's, above every handle the DXF holds (freshHandles).
fn fresh_handles(dxf: &DxfParts) -> Fresh {
    let mut top = 0.0f64;
    let mut scan = |pairs: &[Pair]| {
        for p in pairs {
            if p.code == 5.0 || (p.code >= 330.0 && p.code <= 369.0) {
                top = js::max(top, handle_of(p.value));
            }
        }
    };
    for (_, recs) in &dxf.sections {
        for r in recs {
            scan(&r.pairs);
        }
    }
    for (_, pairs) in &dxf.header {
        scan(pairs);
    }
    let mut next = top;
    let mut take = || {
        next += 1.0;
        next
    };
    let layout_model = take();
    let dict_layout = take();
    let dict_mline = take();
    let mline = take();
    let dict_plot_settings = take();
    let dict_plot_style = take();
    let plot_normal = take();
    let vp_ent_hdr = take();
    let sheets = sheet_blocks_of(dxf).into_iter().map(|(name, record)| (name, record, take())).collect();
    Fresh { layout_model, dict_layout, dict_mline, mline, dict_plot_settings, dict_plot_style, plot_normal, vp_ent_hdr, sheets }
}

/// point2 (write.ts): a 2D point from a header variable's codes 10 and 20, or the default.
fn point2(dxf: &DxfParts, name: &str, dflt: [f64; 2]) -> [f64; 2] {
    match dxf.header_get(name) {
        None => dflt,
        Some(ps) => {
            let v = |code: f64, d: f64| match ps.iter().find(|p| p.code == code) {
                Some(p) => js::to_number(p.value),
                None => d,
            };
            [v(10.0, dflt[0]), v(20.0, dflt[1])]
        }
    }
}

/// writeLayoutObjects: the Model and each sheet's layout, their dictionary, the STANDARD mline style and the plot names.
fn write_layout_objects(dxf: &DxfParts, enc: &mut Encoder, fresh: &Fresh, model_block: f64) -> R<()> {
    let root = root_of(dxf);
    let root_handle = root.map(|r| r.handle(5.0)).unwrap_or(0.0);
    let lim = [point2(dxf, "$LIMMIN", [0.0, 0.0]), point2(dxf, "$LIMMAX", [12.0, 9.0])];
    put_layout(enc, fresh.layout_model, fresh.dict_layout, "Model", 0.0, PLOT_MODEL, model_block, lim)?;
    let mut entries: Vec<(String, f64)> = vec![("Model".to_string(), fresh.layout_model)];
    for (i, (_, record, layout)) in fresh.sheets.iter().enumerate() {
        let rec = layout_rec_of(dxf, *record);
        let default = if i == 0 { "Layout1".to_string() } else { format!("Layout{}", i + 1) };
        let name = match rec.and_then(|r| r.all(1.0).last().copied()) {
            Some(n) if !n.is_empty() => n.to_string(),
            _ => default,
        };
        let i1 = (i + 1) as f64;
        let tab = match rec {
            Some(r) => r.num(71.0, i1),
            None => i1,
        };
        let limits = match rec {
            Some(r) => [[r.num(10.0, 0.0), r.num(20.0, 0.0)], [r.num(11.0, 0.0), r.num(21.0, 0.0)]],
            None => lim,
        };
        put_layout(enc, *layout, fresh.dict_layout, &name, tab, plot_of(rec, PLOT_LAYOUT), *record, limits)?;
        entries.push((name, *layout));
    }
    put_dictionary(enc, fresh.dict_layout, root_handle, &entries)?;
    // STANDARD: a 2-line mline style (offsets 0.5 and -0.5, colour by layer), its angles 90 degrees, its lines' line types null
    let mut d = object_data()?;
    d.tv("STANDARD")?;
    d.tv("")?;
    d.bs(0.0)?;
    d.bs(256.0)?;
    d.bd(std::f64::consts::PI / 2.0)?;
    d.bd(std::f64::consts::PI / 2.0)?;
    // each line: its offset, its colour, and before R2018 its line type as an index (32767 is BYLAYER)
    d.rc(2.0);
    d.bd(0.5)?;
    d.bs(256.0)?;
    d.bs(32767.0)?;
    d.bd(-0.5)?;
    d.bs(256.0)?;
    d.bs(32767.0)?;
    enc.put(fresh.mline, "MLINESTYLE", object_bytes(T_MLINESTYLE, fresh.mline, false, &d, &object_handles(fresh.dict_mline)?)?);
    put_dictionary(enc, fresh.dict_mline, root_handle, &[("STANDARD".to_string(), fresh.mline)])?;
    put_dictionary(enc, fresh.dict_plot_settings, root_handle, &[])?;
    // ACAD_PLOTSTYLENAME: the plot style name Normal, a placeholder that is also the dictionary's default
    put_default_dictionary(enc, fresh.dict_plot_style, root_handle, &[("Normal".to_string(), fresh.plot_normal)], fresh.plot_normal)?;
    let placeholder = object_bytes(T_PLACEHOLDER, fresh.plot_normal, false, &object_data()?, &object_handles(fresh.dict_plot_style)?)?;
    enc.put(fresh.plot_normal, "ACDBPLACEHOLDER", placeholder);
    Ok(())
}

/// writeDictionaries: each DICTIONARY of the OBJECTS section with the entries that were written, and the root's additions.
fn write_dictionaries(dxf: &DxfParts, enc: &mut Encoder, fresh: &Fresh) -> R<()> {
    let root = root_of(dxf);
    let root_names: Vec<String> = root.map(|r| r.all(3.0).iter().map(|n| upper(n)).collect()).unwrap_or_default();
    let dxf_layouts = match root {
        None => 0.0,
        Some(r) => {
            let targets = r.all(350.0);
            match root_names.iter().position(|n| n == "ACAD_LAYOUT").and_then(|i| targets.get(i)) {
                Some(t) => handle_of(t),
                None => 0.0,
            }
        }
    };
    let dics: Vec<&Rec> = dxf
        .section("OBJECTS")
        .iter()
        .filter(|r| r.ty == "DICTIONARY" && (dxf_layouts == 0.0 || r.handle(5.0) != dxf_layouts))
        .collect();
    let dic_handles: HashSet<u64> = dics.iter().map(|r| js::map_key(r.handle(5.0))).collect();
    for dic in &dics {
        let h = dic.handle(5.0);
        let names = dic.all(3.0);
        let targets: Vec<f64> = dic.all(350.0).iter().map(|t| handle_of(t)).collect();
        let is_root = root.is_some_and(|r| std::ptr::eq(r, *dic));
        let mut entries: Vec<(String, f64)> = Vec::new();
        for (k, n) in names.iter().enumerate() {
            if is_root && upper(n) == "ACAD_LAYOUT" {
                entries.push((n.to_string(), fresh.dict_layout));
                continue;
            }
            let t = targets.get(k).copied().unwrap_or(0.0);
            // a target is written by now or is one of the dictionaries, all of which are written in this loop
            if enc.has(t) || dic_handles.contains(&js::map_key(t)) {
                entries.push((n.to_string(), t));
            } else {
                enc.skip("dictionary entry");
            }
        }
        if is_root {
            // the named objects the writer adds, unless the DXF already names one
            let named: HashSet<String> = names.iter().map(|n| upper(n)).collect();
            for (n, t) in [
                ("ACAD_LAYOUT", fresh.dict_layout),
                ("ACAD_MLINESTYLE", fresh.dict_mline),
                ("ACAD_PLOTSETTINGS", fresh.dict_plot_settings),
                ("ACAD_PLOTSTYLENAME", fresh.dict_plot_style),
            ] {
                if !named.contains(n) {
                    entries.push((n.to_string(), t));
                }
            }
        }
        put_dictionary(enc, h, dic.handle(330.0), &entries)?;
    }
    Ok(())
}

/// countSkips: the units of a list that are left out, with their VERTEX and SEQEND records.
fn count_skips(list: &[&Rec], blocks: &HashMap<String, f64>, enc: &mut Encoder) {
    for u in units_of(list) {
        if unit_encodable(&u, blocks) {
            continue;
        }
        enc.skip(u.head.ty);
        for k in &u.kids {
            enc.skip(k.ty);
        }
        if let Some(end) = u.end {
            enc.skip(end.ty);
        }
    }
}

/// dwgFromDxf: the DWG 2000 file of an AutoCAD 2000 DXF text, with its report.
pub fn dwg_from_dxf(text: &str, env: &Env) -> R<Written> {
    let mut enc = Encoder::default();
    let dxf = parse_dxf(text)?;
    let tables: Tables = tables_of(&dxf);
    let blocks: Vec<(String, BlockParts)> = blocks_of(&dxf);
    let entities: Vec<&Rec> = dxf.section("ENTITIES").iter().collect();
    let model_entities: Vec<&Rec> = entities.iter().copied().filter(|e| e.num(67.0, 0.0) != 1.0).collect();
    let paper_entities: Vec<&Rec> = entities.iter().copied().filter(|e| e.num(67.0, 0.0) == 1.0).collect();
    let block_list = |name: &str| -> Option<&BlockParts> { blocks.iter().find(|(k, _)| k == name).map(|(_, p)| p) };
    let mut block_handles: HashMap<String, f64> = HashMap::new();
    for r in tables.entries_of("BLOCK_RECORD") {
        block_handles.insert(upper(r.first(2.0).unwrap_or("")), r.handle(5.0));
    }
    let layer0 = tables.layers.get("0").copied().unwrap_or(0.0);
    let fresh = fresh_handles(&dxf);

    // the symbol table entries first; the handles they hold are the references the rest make
    write_tables(&tables, &mut enc, fresh.plot_normal)?;
    for r in tables.entries_of("VPORT") {
        if encoded_record("VPORT", r) {
            vport_object(r, tables.control("VPORT"), &mut enc)?;
        }
    }
    put_viewport_header_control(&mut enc, fresh.vp_ent_hdr)?;

    // the INSERTs that place each block, by block name
    let mut lists: Vec<&[&Rec]> = vec![&model_entities, &paper_entities];
    for (_, parts) in &blocks {
        lists.push(&parts.entities);
    }
    let mut placed: HashMap<String, Vec<f64>> = HashMap::new();
    for list in &lists {
        for u in units_of(list) {
            if u.head.ty != "INSERT" || !unit_encodable(&u, &block_handles) {
                continue;
            }
            let name = upper(u.head.first(2.0).unwrap_or(""));
            placed.entry(name).or_default().push(u.head.handle(5.0));
        }
    }

    // each block record: model and paper space hold the ENTITIES of their space (modes 2 and 1), a block its own (mode 0)
    for r in tables.entries_of("BLOCK_RECORD") {
        let name = upper(r.first(2.0).unwrap_or(""));
        let record = r.handle(5.0);
        let parts = block_list(&name);
        let space: Option<(f64, &Vec<&Rec>)> = if name == "*MODEL_SPACE" {
            Some((2.0, &model_entities))
        } else if name == "*PAPER_SPACE" {
            Some((1.0, &paper_entities))
        } else {
            None
        };
        let list: Vec<&Rec> = match (space, parts) {
            (Some((_, l)), _) => l.clone(),
            (None, Some(p)) => p.entities.clone(),
            (None, None) => Vec::new(),
        };
        let units: Vec<_> = units_of(&list).into_iter().filter(|u| unit_encodable(u, &block_handles)).collect();
        let list_handles: Vec<f64> = units.iter().map(|u| u.head.handle(5.0)).collect();
        let inserts: Vec<f64> = placed.get(&name).cloned().unwrap_or_default();
        // the layout of model space and of each sheet's paper space; a block has none
        let layout = if name == "*MODEL_SPACE" {
            fresh.layout_model
        } else {
            fresh.sheets.iter().find(|s| s.0 == name).map(|s| s.2).unwrap_or(0.0)
        };
        let mut d = object_data()?;
        crate::write_objects::table_entry_head(&mut d, r.first(2.0).unwrap_or(""))?;
        // an anonymous block (a dimension's *D block) has group 70's bit 1
        d.bit(js::to_int32(r.num(70.0, 0.0)) & 1 != 0); // anonymous
        d.bit(false); // has attributes
        // an external reference's block (its BLOCK's group 70 bit 4, bit 8 when overlaid) keeps its file's path (its group 1)
        let xflags = parts.map(|p| js::to_int32(p.block.num(70.0, 0.0))).unwrap_or(0);
        d.bit(xflags & 4 != 0); // xref
        d.bit(xflags & 8 != 0); // overlaid
        d.bit(false); // xref loaded
        d.bd3(Vec3::new(0.0, 0.0, 0.0))?;
        d.tv(match parts {
            Some(p) if xflags & 4 != 0 => p.block.first(1.0).unwrap_or(""),
            _ => "",
        })?; // xref path
        // the R2000 tail: one non-zero RC for each INSERT that places the block, then a 0 terminator, the description and the preview size
        for _ in &inserts {
            d.rc(1.0);
        }
        d.rc(0.0);
        d.tv("")?;
        d.bl(0.0)?;
        let mut hs = object_handles(tables.control("BLOCK_RECORD"))?;
        hs.h(HANDLE_HARD_POINTER, 0.0)?;
        hs.h(crate::write_bits::HANDLE_HARD_OWNER, parts.map(|p| p.block.handle(5.0)).unwrap_or(0.0))?;
        hs.h(HANDLE_SOFT_POINTER, list_handles.first().copied().unwrap_or(0.0))?;
        hs.h(HANDLE_SOFT_POINTER, list_handles.last().copied().unwrap_or(0.0))?;
        hs.h(crate::write_bits::HANDLE_HARD_OWNER, parts.map(|p| p.end.handle(5.0)).unwrap_or(0.0))?;
        for i in &inserts {
            hs.h(HANDLE_SOFT_POINTER, *i)?;
        }
        hs.h(HANDLE_HARD_POINTER, layout)?;
        enc.put(record, "BLOCK_HEADER", object_bytes(49.0, record, false, &d, &hs)?);
        let mode = space.map(|s| s.0).unwrap_or(0.0);
        if let Some(p) = parts {
            write_block_ends(&mut enc, p, record, mode, layer0, &name)?;
        }
        encode_units(&mut enc, &units, mode, record, &tables, &block_handles, layer0)?;
    }

    write_layout_objects(&dxf, &mut enc, &fresh, block_handles.get("*MODEL_SPACE").copied().unwrap_or(0.0))?;
    write_dictionaries(&dxf, &mut enc, &fresh)?;
    // what stage 1 leaves out is counted by type, in the model space, the paper space and the blocks
    for list in &lists {
        count_skips(list, &block_handles, &mut enc);
    }
    let bytes = assemble(&dxf, &enc, &tables, fresh.vp_ent_hdr, env)?;
    Ok(Written { bytes, written: enc.written, skipped: enc.skipped })
}

/// The VPORT_ENTITY_HEADER_CONTROL object: empty.
fn put_viewport_header_control(enc: &mut Encoder, h: f64) -> R<()> {
    let bytes = object_bytes(crate::write_objects::T_VPORT_ENTITY_HEADER_CONTROL, h, false, &object_data()?, &object_handles(0.0)?)?;
    enc.put(h, "VPORT_ENTITY_HEADER_CONTROL", bytes);
    Ok(())
}

/// Reads operation 2's input: [text, now, fingerprint GUID, version GUID].
pub fn env_of(input: &Value) -> Env {
    Env {
        now: input.at(1).as_f64().unwrap_or(0.0),
        fingerprint: input.at(2).as_str().unwrap_or("").to_string(),
        version: input.at(3).as_str().unwrap_or("").to_string(),
    }
}

/// The result as a value: { bytes, report: { written, skipped } }, the keys in the order each was counted.
pub fn written_value(w: Written) -> Value {
    let counts = |c: &Counts| -> Value {
        let mut o = Obj::new();
        for (k, n) in &c.list {
            o = o.set(k.clone(), *n);
        }
        o.into()
    };
    Obj::new()
        .set("bytes", Value::Bytes(w.bytes))
        .set("report", Obj::new().set("written", counts(&w.written)).set("skipped", counts(&w.skipped)))
        .into()
}

/// Operation 2: dwgFromDxf([text, now, fingerprint, version]) -> { bytes, report }.
pub fn call(input: &Value) -> Result<Value, String> {
    let text = input.at(0).as_str().unwrap_or("");
    let env = env_of(input);
    let w = dwg_from_dxf(text, &env)?;
    Ok(written_value(w))
}

