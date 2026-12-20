//! write.ts's symbol tables and block records: the TABLES section read into its controls and entries (tablesOf), the
//! BLOCKS section (blocksOf), the control objects and the table entries the writer encodes (writeTables), the block
//! record's BLOCK and ENDBLK (writeBlockEnds) and the VPORT record *Active (vportObject).

use std::collections::HashMap;

use rodeo_format::js;

use crate::write_bits::{object_bytes, BitWriter, Vec3, R};
use crate::write_dxf::{DxfParts, Rec};
use crate::write_entities::{deg, UP};
use crate::write_objects::{
    dim_style_object, entity_data, entity_handles, line_type_of, line_weight_index, object_data, object_handles, table_entry_head, upper,
    Common, Encoder, T_APPID, T_BLOCK, T_ENDBLK, T_LAYER, T_LTYPE, T_STYLE, T_VPORT, WEIGHT_BY_LAYER,
};

/// The symbol tables: each control's handle, each table's entries, and the handles of layers, line types and styles by name.
pub struct Tables<'d, 'a> {
    pub controls: Vec<(&'a str, f64)>,
    pub entries: Vec<(&'a str, Vec<&'d Rec<'a>>)>,
    pub layers: HashMap<String, f64>,
    pub ltypes: HashMap<String, f64>,
    pub styles: HashMap<String, f64>,
}

impl<'d, 'a> Tables<'d, 'a> {
    /// `controls.get(name) ?? 0`.
    pub fn control(&self, name: &str) -> f64 {
        self.controls.iter().find(|(k, _)| *k == name).map(|(_, h)| *h).unwrap_or(0.0)
    }

    /// `entries.get(name) ?? []`.
    pub fn entries_of(&self, name: &str) -> &[&'d Rec<'a>] {
        self.entries.iter().find(|(k, _)| *k == name).map(|(_, v)| v.as_slice()).unwrap_or(&[])
    }
}

/// A Map.set on a list keyed by text: an existing key keeps its place and takes the new value.
fn map_set<'a, T>(list: &mut Vec<(&'a str, T)>, key: &'a str, value: T) {
    match list.iter_mut().find(|(k, _)| *k == key) {
        Some(slot) => slot.1 = value,
        None => list.push((key, value)),
    }
}

/// Reads the TABLES section into its controls and entries (tablesOf).
pub fn tables_of<'d, 'a>(dxf: &'d DxfParts<'a>) -> Tables<'d, 'a> {
    let mut controls: Vec<(&'a str, f64)> = Vec::new();
    let mut entries: Vec<(&'a str, Vec<&'d Rec<'a>>)> = Vec::new();
    let mut current: &'a str = "";
    for r in dxf.section("TABLES") {
        if r.ty == "TABLE" {
            current = r.first(2.0).unwrap_or("");
            map_set(&mut controls, current, r.handle(5.0));
            map_set(&mut entries, current, Vec::new());
        } else if r.ty == "ENDTAB" {
            current = "";
        } else if !current.is_empty() {
            if let Some((_, list)) = entries.iter_mut().find(|(k, _)| *k == current) {
                list.push(r);
            }
        }
    }
    let by_name = |table: &str| -> HashMap<String, f64> {
        let mut m = HashMap::new();
        if let Some((_, list)) = entries.iter().find(|(k, _)| *k == table) {
            for r in list {
                m.insert(upper(r.first(2.0).unwrap_or("")), r.handle(5.0));
            }
        }
        m
    };
    let layers = by_name("LAYER");
    let ltypes = by_name("LTYPE");
    let styles = by_name("STYLE");
    Tables { controls, entries, layers, ltypes, styles }
}

/// A block as the DXF gives it: its BLOCK record, its ENDBLK and the entities between them.
pub struct BlockParts<'d, 'a> {
    pub block: &'d Rec<'a>,
    pub end: &'d Rec<'a>,
    pub entities: Vec<&'d Rec<'a>>,
}

/// The BLOCK and ENDBLK of each block name in the BLOCKS section, in the order a Map gives them (blocksOf).
pub fn blocks_of<'d, 'a>(dxf: &'d DxfParts<'a>) -> Vec<(String, BlockParts<'d, 'a>)> {
    let mut out: Vec<(String, BlockParts)> = Vec::new();
    let mut open: Option<(&'d Rec<'a>, Vec<&'d Rec<'a>>)> = None;
    for r in dxf.section("BLOCKS") {
        if r.ty == "BLOCK" {
            open = Some((r, Vec::new()));
        } else if r.ty == "ENDBLK" && open.is_some() {
            if let Some((block, entities)) = open.take() {
                let name = upper(block.first(2.0).unwrap_or(""));
                let parts = BlockParts { block, end: r, entities };
                match out.iter_mut().find(|(k, _)| *k == name) {
                    Some(slot) => slot.1 = parts,
                    None => out.push((name, parts)),
                }
            }
        } else if let Some((_, list)) = open.as_mut() {
            list.push(r);
        }
    }
    out
}

/// encodedRecord: the VPORT record *Active only (the other tables' records are all encoded).
pub fn encoded_record(table: &str, r: &Rec) -> bool {
    table != "VPORT" || upper(r.first(2.0).unwrap_or("")) == "*ACTIVE"
}

/// Writes the control objects and the table entries the writer encodes; the others are counted as left out (writeTables).
pub fn write_tables(tables: &Tables, enc: &mut Encoder, plot_normal: f64) -> R<()> {
    let ltypes = &tables.ltypes;
    let control_of = |name: &str| tables.control(name);
    let controls: [(&str, f64); 9] = [
        ("BLOCK_RECORD", 48.0),
        ("LAYER", 50.0),
        ("STYLE", 52.0),
        ("LTYPE", 56.0),
        ("APPID", 66.0),
        ("VIEW", 60.0),
        ("UCS", 62.0),
        ("VPORT", 64.0),
        ("DIMSTYLE", 68.0),
    ];
    for (table, ty) in controls {
        let h = control_of(table);
        if h == 0.0 {
            continue;
        }
        let records = tables.entries_of(table);
        for r in records {
            if !encoded_record(table, r) {
                enc.skip(&format!("{} table entry", table));
            }
        }
        let hard_owned = |name: &str| {
            (table == "BLOCK_RECORD" && (name == "*MODEL_SPACE" || name == "*PAPER_SPACE")) || (table == "LTYPE" && (name == "BYBLOCK" || name == "BYLAYER"))
        };
        let mut soft: Vec<f64> = Vec::new();
        let mut hard: Vec<f64> = Vec::new();
        for r in records.iter().filter(|x| encoded_record(table, x)) {
            let name = upper(r.first(2.0).unwrap_or(""));
            let handle = if table == "DIMSTYLE" { r.handle(105.0) } else { r.handle(5.0) };
            if hard_owned(&name) {
                hard.push(handle);
            } else {
                soft.push(handle);
            }
        }
        if table == "BLOCK_RECORD" {
            soft.push(0.0);
        }
        // VPORT_CONTROL lists a null soft owner first, then *Active
        if table == "VPORT" {
            soft.insert(0, 0.0);
        }
        let mut d = object_data()?;
        // DIMSTYLE_CONTROL holds its count as a BS and then a RC of further hard handles (none)
        if table == "DIMSTYLE" {
            d.bs(soft.len() as f64)?;
            d.rc(0.0);
        } else {
            d.bl(soft.len() as f64)?;
        }
        let mut hs = object_handles(0.0)?;
        for x in &soft {
            hs.h(crate::write_bits::HANDLE_SOFT_OWNER, *x)?;
        }
        for x in &hard {
            hs.h(crate::write_bits::HANDLE_HARD_OWNER, *x)?;
        }
        enc.put(h, "control", object_bytes(ty, h, false, &d, &hs)?);
    }
    for r in tables.entries_of("LTYPE") {
        let h = r.handle(5.0);
        let dashes: Vec<f64> = r.all(49.0).iter().map(|v| js::to_number(v)).collect();
        let mut d = object_data()?;
        table_entry_head(&mut d, r.first(2.0).unwrap_or(""))?;
        d.tv(r.first(3.0).unwrap_or(""))?;
        d.bd(r.num(40.0, 0.0))?;
        d.rc(65.0);
        d.rc(dashes.len() as f64);
        for len in &dashes {
            d.bd(*len)?;
            d.bs(0.0)?;
            d.rd(0.0);
            d.rd(0.0);
            d.bd(1.0)?;
            d.bd(0.0)?;
            d.bs(0.0)?;
        }
        let mut hs = object_handles(control_of("LTYPE"))?;
        hs.h(crate::write_bits::HANDLE_HARD_POINTER, 0.0)?;
        enc.put(h, "LTYPE", object_bytes(T_LTYPE, h, false, &d, &hs)?);
    }
    for r in tables.entries_of("LAYER") {
        let h = r.handle(5.0);
        let colour = r.num(62.0, 7.0);
        let flags70 = js::to_int32(r.num(70.0, 0.0));
        let (_, lt_handle) = line_type_of(r.first(6.0), ltypes);
        let mut flags = 0x10;
        if flags70 & 1 != 0 {
            flags |= 1;
        }
        if colour < 0.0 {
            flags |= 2;
        }
        if flags70 & 4 != 0 {
            flags |= 8;
        }
        flags |= (js::to_int32(line_weight_index(r)) & 0x1f) << 5;
        let mut d = object_data()?;
        table_entry_head(&mut d, r.first(2.0).unwrap_or(""))?;
        d.bs(flags as f64)?;
        let colour_index = (js::to_int32(colour.abs()) & 0xff) as f64;
        d.bs(if colour_index == 0.0 { 7.0 } else { colour_index })?;
        // the layer's handles as AutoCAD gives them: no external reference, the plot style name (Normal), the line type
        let mut hs = object_handles(control_of("LAYER"))?;
        hs.h(crate::write_bits::HANDLE_HARD_POINTER, 0.0)?;
        hs.h(crate::write_bits::HANDLE_HARD_POINTER, plot_normal)?;
        hs.h(crate::write_bits::HANDLE_HARD_POINTER, lt_handle)?;
        enc.put(h, "LAYER", object_bytes(T_LAYER, h, false, &d, &hs)?);
    }
    for r in tables.entries_of("STYLE") {
        let h = r.handle(5.0);
        let mut d = object_data()?;
        table_entry_head(&mut d, r.first(2.0).unwrap_or(""))?;
        d.bit(false);
        d.bit(js::to_int32(r.num(70.0, 0.0)) & 4 != 0);
        d.bd(r.num(40.0, 0.0))?;
        d.bd(r.num(41.0, 1.0))?;
        d.bd(r.num(50.0, 0.0) * deg())?;
        d.rc(r.num(71.0, 0.0));
        d.bd(r.num(42.0, 0.0))?;
        d.tv(r.first(3.0).unwrap_or("txt"))?;
        d.tv(r.first(4.0).unwrap_or(""))?;
        let mut hs = object_handles(control_of("STYLE"))?;
        hs.h(crate::write_bits::HANDLE_HARD_POINTER, 0.0)?;
        enc.put(h, "STYLE", object_bytes(T_STYLE, h, false, &d, &hs)?);
    }
    for r in tables.entries_of("APPID") {
        let h = r.handle(5.0);
        let mut d = object_data()?;
        table_entry_head(&mut d, r.first(2.0).unwrap_or(""))?;
        d.rc(0.0);
        let mut hs = object_handles(control_of("APPID"))?;
        hs.h(crate::write_bits::HANDLE_HARD_POINTER, 0.0)?;
        enc.put(h, "APPID", object_bytes(T_APPID, h, false, &d, &hs)?);
    }
    for r in tables.entries_of("DIMSTYLE") {
        dim_style_object(r, tables, enc, control_of("DIMSTYLE"))?;
    }
    Ok(())
}

/// writeBlockEnds: a block's BLOCK entity (its name) and its ENDBLK, both in the block's record.
pub fn write_block_ends(enc: &mut Encoder, parts: &BlockParts, record: f64, mode: f64, layer0: f64, name: &str) -> R<()> {
    let common = |h: f64| Common {
        handle: h,
        mode,
        owner: record,
        layer: layer0,
        colour: 256.0,
        line_type: 0.0,
        line_type_flag: 0.0,
        line_weight: WEIGHT_BY_LAYER,
        invisible: 0.0,
        prev: 0.0,
        next: 0.0,
    };
    let bh = parts.block.handle(5.0);
    let eh = parts.end.handle(5.0);
    let c1 = common(bh);
    let mut d1 = entity_data(&c1, false)?;
    let mut body = BitWriter::new();
    body.tv(name)?;
    d1.append(&body);
    enc.put(bh, "BLOCK", object_bytes(T_BLOCK, bh, true, &d1, &entity_handles(&c1, false)?)?);
    let c2 = common(eh);
    enc.put(eh, "ENDBLK", object_bytes(T_ENDBLK, eh, true, &entity_data(&c2, false)?, &entity_handles(&c2, false)?)?);
    Ok(())
}

/// vportObject: the VPORT record *Active, in the R2000 field order sample_2000's *Active decodes to.
pub fn vport_object(r: &Rec, owner: f64, enc: &mut Encoder) -> R<()> {
    let h = r.handle(5.0);
    let mut d = object_data()?;
    table_entry_head(&mut d, r.first(2.0).unwrap_or(""))?;
    let height = r.num(40.0, 100.0);
    d.bd(height)?;
    d.bd(r.num(41.0, 1.0) * height)?; // the stored value is the aspect ratio times the height
    d.rd2(r.num(12.0, 0.0), r.num(22.0, 0.0));
    d.bd3(r.vec(17.0, Vec3::new(0.0, 0.0, 0.0)))?;
    d.bd3(r.vec(16.0, UP))?;
    d.bd(r.num(51.0, 0.0))?;
    d.bd(r.num(42.0, 50.0))?;
    d.bd(r.num(43.0, 0.0))?;
    d.bd(r.num(44.0, 0.0))?;
    let mode = js::to_int32(r.num(71.0, 0.0));
    for k in (0..4).rev() {
        d.bit_n(((mode >> k) & 1) as f64); // the view mode, four bits
    }
    d.rc(0.0); // render mode
    d.rd2(r.num(10.0, 0.0), r.num(20.0, 0.0));
    d.rd2(r.num(11.0, 1.0), r.num(21.0, 1.0));
    d.bit_n(((mode >> 3) & 1) as f64); // UCS follow
    d.bs(r.num(72.0, 1000.0))?; // circle zoom
    d.bit_n(r.num(73.0, 1.0)); // fast zoom
    // the UCS icon: the DXF's 1 and 2 are swapped against the file's
    let icon = r.num(74.0, 3.0);
    let u = if icon == 1.0 {
        2.0
    } else if icon == 2.0 {
        1.0
    } else {
        icon
    };
    let u32v = js::to_int32(u);
    d.bit_n((u32v & 1) as f64);
    d.bit_n(((u32v >> 1) & 1) as f64);
    d.bit_n(r.num(76.0, 0.0)); // grid mode
    d.rd2(r.num(15.0, 1.0), r.num(25.0, 1.0));
    d.bit_n(r.num(75.0, 0.0)); // snap mode
    d.bit_n(r.num(77.0, 0.0)); // snap style
    d.bs(r.num(78.0, 0.0))?; // snap isometric pair
    d.bd(r.num(50.0, 0.0))?; // snap angle
    d.rd2(r.num(13.0, 0.0), r.num(23.0, 0.0));
    d.rd2(r.num(14.0, 1.0), r.num(24.0, 1.0));
    d.bit(false); // UCS at origin
    d.bit(true); // UCS on in the viewport
    d.bd3(r.vec(110.0, Vec3::new(0.0, 0.0, 0.0)))?;
    d.bd3(r.vec(111.0, Vec3::new(1.0, 0.0, 0.0)))?;
    d.bd3(r.vec(112.0, Vec3::new(0.0, 1.0, 0.0)))?;
    d.bd(r.num(146.0, 0.0))?; // UCS elevation
    d.bs(r.num(79.0, 0.0))?; // UCS orthographic view
    let mut hs = object_handles(owner)?;
    hs.h(crate::write_bits::HANDLE_HARD_POINTER, 0.0)?;
    hs.h(crate::write_bits::HANDLE_HARD_POINTER, 0.0)?;
    hs.h(crate::write_bits::HANDLE_HARD_POINTER, 0.0)?;
    enc.put(h, "VPORT", object_bytes(T_VPORT, h, false, &d, &hs)?);
    Ok(())
}

