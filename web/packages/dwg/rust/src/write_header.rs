//! write.ts's header and file: the header variables' values (the defaults, the DXF's, the handles this file holds, the
//! save time and the drawing's two GUIDs), headerData, the classes, the second header, and assemble, which lays out the
//! fixed header, the locators, the sections, the objects, the object map and the measurement.

use std::collections::HashMap;

use rodeo_format::js;

use crate::header_items::HEADER_ITEMS;
use crate::write_bits::{
    crc16, object_map_bytes, section_bytes, BitWriter, Vec3, CLASSES_END, CLASSES_START, CRC_SEED, FILE_HEADER_END, HANDLE_HARD_OWNER,
    HANDLE_HARD_POINTER, HANDLE_SOFT_POINTER, HEADER_END, HEADER_START, IMAGE_START, R,
};
use crate::write_defaults::{Dv, HEADER_DEFAULTS};
use crate::write_dxf::{handle_of, DxfParts};
use crate::write_objects::Encoder;
use crate::write_tables::Tables;

/// The file's second header place (0x61) and the sample's second header bytes (AC1015 sample_2000.dwg, 0x61 to 0xdc).
pub const SECOND_AT: usize = 0x61;
const CODE_PAGE: u32 = 30;
const MAINTENANCE: u8 = 0x0f;
const SECOND_HEADER_HEX: &str = "ff7701190000000f000000ffffffff0c0002000000000016002e0016002e000400650505009308000001000000000000000000000000000000000000000000417425002af8580441742500bdbc5a049e0000000000000000000b000000010000000000000000000e000000000000000f0000000000000000000000";

/// The classes the file declares: number, C++ name and DXF name.
const CLASSES: [(f64, &str, &str); 4] = [
    (500.0, "AcDbDictionaryWithDefault", "ACDBDICTIONARYWDFLT"),
    (501.0, "AcDbPlaceHolder", "ACDBPLACEHOLDER"),
    (502.0, "AcDbLayout", "LAYOUT"),
    (503.0, "AcDbDictionaryVar", "DICTIONARYVAR"),
];

/// The save time and the drawing's two GUIDs, given by the caller (the module has no clock or randomness).
pub struct Env {
    /// Date.now() when the file is written, in milliseconds
    pub now: f64,
    /// the fingerprint and version GUIDs, in braces and upper case
    pub fingerprint: String,
    pub version: String,
}

/// A header variable's value: a number, a text, or a point.
#[derive(Clone, Debug)]
pub enum Hv {
    N(f64),
    S(String),
    P(Vec3),
}

fn put_long(b: &mut [u8], at: usize, v: f64) {
    b[at..at + 4].copy_from_slice(&js::to_uint32(v).to_le_bytes());
}

/// The day number and milliseconds of a save time, as the header's date pairs hold them.
fn julian_pair(now: f64) -> (f64, f64) {
    ((now / 86_400_000.0).floor() + 2_440_588.0, js::rem(now, 86_400_000.0))
}

/// headerValues: the defaults, then the DXF's header points and integers, the handles and the times.
pub fn header_values(dxf: &DxfParts, handseed: f64, handles: &HashMap<String, f64>, env: &Env) -> HashMap<String, Hv> {
    let mut out: HashMap<String, Hv> = HashMap::new();
    for (name, v) in HEADER_DEFAULTS {
        let hv = match v {
            Dv::N(x) => Hv::N(*x),
            Dv::S(s) => Hv::S(s.to_string()),
            Dv::P(x, y, z) => Hv::P(Vec3::new(*x, *y, *z)),
        };
        out.insert(name.to_string(), hv);
    }
    let point = |name: &str| -> Option<Vec3> {
        let ps = dxf.header_get(name)?;
        let v = |code: f64| -> f64 {
            match ps.iter().find(|p| p.code == code) {
                Some(p) => js::to_number(p.value),
                None => 0.0,
            }
        };
        Some(Vec3::new(v(10.0), v(20.0), v(30.0)))
    };
    let int = |name: &str| -> Option<f64> {
        let v = dxf.header_get(name)?.iter().find(|p| p.code == 70.0)?.value;
        Some(js::to_number(v))
    };
    if let Some(p) = point("$EXTMIN") {
        out.insert("EXTMIN".into(), Hv::P(p));
    }
    if let Some(p) = point("$EXTMAX") {
        out.insert("EXTMAX".into(), Hv::P(p));
    }
    if let Some(p) = point("$INSBASE") {
        out.insert("INSBASE".into(), Hv::P(p));
    }
    if let Some(u) = int("$INSUNITS") {
        out.insert("INSUNITS".into(), Hv::N(u));
    }
    if let Some(m) = int("$MEASUREMENT") {
        out.insert("MEASUREMENT".into(), Hv::N(m));
    }
    out.insert("HANDSEED".into(), Hv::N(handseed));
    let (days, ms) = julian_pair(env.now);
    for t in ["TDCREATE", "TDUPDATE"] {
        out.insert(format!("{t}_DAYS"), Hv::N(days));
        out.insert(format!("{t}_MS"), Hv::N(ms));
    }
    for t in ["TDINDWG", "TDUSRTIMER"] {
        out.insert(format!("{t}_DAYS"), Hv::N(0.0));
        out.insert(format!("{t}_MS"), Hv::N(0.0));
    }
    out.insert("FINGERPRINTGUID".into(), Hv::S(env.fingerprint.clone()));
    out.insert("VERSIONGUID".into(), Hv::S(env.version.clone()));
    for (name, h) in handles {
        out.insert(name.clone(), Hv::N(*h));
    }
    out
}

/// headerHandleCode: the table controls and the named dictionary are hard owners, HANDSEED has code 0, the rest hard pointers.
fn header_handle_code(name: &str) -> f64 {
    if name == "HANDSEED" {
        return 0.0;
    }
    if name.ends_with("_CONTROL") || name == "DICTIONARY_NAMED_OBJECTS" {
        return HANDLE_HARD_OWNER;
    }
    HANDLE_HARD_POINTER
}

/// headerData: each variable of the release's list, in ODA's order, written in its own type.
pub fn header_data(values: &HashMap<String, Hv>) -> R<BitWriter> {
    let number_of = |name: &str| -> f64 {
        match values.get(name) {
            Some(Hv::N(x)) => *x,
            _ => 0.0,
        }
    };
    let text_of = |name: &str| -> String {
        match values.get(name) {
            Some(Hv::S(s)) => s.clone(),
            _ => String::new(),
        }
    };
    let point_of = |name: &str| -> Vec3 {
        match values.get(name) {
            Some(Hv::P(p)) => *p,
            _ => Vec3::new(0.0, 0.0, 0.0),
        }
    };
    let mut d = BitWriter::new();
    for &(name, kind, from, to) in HEADER_ITEMS {
        if !(1015.0 >= from as f64 && 1015.0 <= to as f64) {
            continue;
        }
        let unknown = name.starts_with("UNKNOWN");
        let n = if unknown { 0.0 } else { number_of(name) };
        match kind {
            "B" => d.bit_n(n),
            "BS" | "CMC" => d.bs(n)?,
            "BL" => d.bl(n)?,
            "BD" => d.bd(n)?,
            "RC" => d.rc(n),
            "3BD" => d.bd3(if unknown { Vec3::new(0.0, 0.0, 0.0) } else { point_of(name) })?,
            "2RD" => {
                let p = if unknown { Vec3::new(0.0, 0.0, 0.0) } else { point_of(name) };
                d.rd2(p.x, p.y);
            }
            "TV" | "T" => d.tv(&if unknown { String::new() } else { text_of(name) })?,
            "H" => {
                // CPSNID is in the header only when CEPSNTYPE is 3
                if name == "CPSNID_IF_CEPSNTYPE_3" {
                    if number_of("CEPSNTYPE") == 3.0 {
                        d.h(HANDLE_SOFT_POINTER, 0.0)?;
                    }
                } else {
                    d.h(header_handle_code(name), if unknown { 0.0 } else { n })?;
                }
            }
            other => {
                return Err(format!("the header item {} has a kind stage 1 does not write ({})", name, other));
            }
        }
    }
    Ok(d)
}

/// The classes section's data.
fn classes_data() -> R<Vec<u8>> {
    let mut d = BitWriter::new();
    for (num, cpp, dxf_name) in CLASSES {
        d.bs(num)?;
        d.bs(0.0)?;
        d.tv("ObjectDBX Classes")?;
        d.tv(cpp)?;
        d.tv(dxf_name)?;
        d.bit(false);
        d.bs(crate::write_objects::OBJECT_CLASS_ID)?;
    }
    Ok(d.finish())
}

/// The sample's second header (AC1015 sample_2000.dwg), with its two date pairs set to the save time.
pub fn second_header(now: f64) -> R<Vec<u8>> {
    let mut bytes: Vec<u8> = (0..SECOND_HEADER_HEX.len() / 2)
        .map(|k| u8::from_str_radix(&SECOND_HEADER_HEX[2 * k..2 * k + 2], 16).unwrap_or(0))
        .collect();
    let (days, ms) = julian_pair(now);
    let mut pair = [0u8; 8];
    put_long(&mut pair, 0, days);
    put_long(&mut pair, 4, ms);
    // the first date pair (TDCREATE) and the second (TDUPDATE) both begin with the sample's Julian day
    let days_bytes = [0x41u8, 0x74, 0x25, 0x00];
    let mut found = 0;
    let mut k = 0;
    while k + 4 <= bytes.len() && found < 2 {
        if bytes[k..k + 4] == days_bytes {
            if k + 8 > bytes.len() {
                return Err("offset is out of bounds".to_string());
            }
            bytes[k..k + 8].copy_from_slice(&pair);
            found += 1;
            k += 7;
        }
        k += 1;
    }
    Ok(bytes)
}

/// The handles the header names: the named dictionaries, the table controls, the current layer, style and line types.
pub fn header_handles(dxf: &DxfParts, enc: &Encoder, tables: &Tables, vp_ent_hdr: f64) -> HashMap<String, f64> {
    let mut handles: HashMap<String, f64> = HashMap::new();
    let objects = dxf.section("OBJECTS");
    let root = objects.iter().find(|r| r.ty == "DICTIONARY" && r.handle(330.0) == 0.0);
    if let Some(root) = root {
        handles.insert("DICTIONARY_NAMED_OBJECTS".into(), root.handle(5.0));
        let group = objects.iter().find(|r| r.ty == "DICTIONARY" && r.handle(330.0) == root.handle(5.0));
        if let Some(group) = group {
            if enc.has(group.handle(5.0)) {
                handles.insert("DICTIONARY_ACAD_GROUP".into(), group.handle(5.0));
            }
        }
    }
    for (name, control) in &tables.controls {
        handles.insert(format!("{name}_CONTROL"), *control);
    }
    handles.insert("LINETYPE_CONTROL".into(), tables.control("LTYPE"));
    handles.insert("VIEWPORT_ENTITY_HEADER_CONTROL".into(), vp_ent_hdr);
    let current = dxf.header_get("$CLAYER").and_then(|ps| ps.iter().find(|p| p.code == 8.0)).map(|p| crate::write_objects::upper(&p.value)).unwrap_or_else(|| "0".to_string());
    handles.insert("CLAYER".into(), tables.layers.get(current.as_str()).or_else(|| tables.layers.get("0")).copied().unwrap_or(0.0));
    handles.insert("TEXTSTYLE".into(), tables.styles.get("STANDARD").copied().unwrap_or(0.0));
    // the current dimension style and its text style: the Standard entries
    let standard_dim = tables
        .entries_of("DIMSTYLE")
        .iter()
        .find(|r| crate::write_objects::upper(r.first(2.0).unwrap_or("")) == "STANDARD");
    handles.insert("DIMSTYLE".into(), standard_dim.map(|r| r.handle(105.0)).unwrap_or(0.0));
    handles.insert("DIMTXSTY".into(), tables.styles.get("STANDARD").copied().unwrap_or(0.0));
    handles.insert("CELTYPE".into(), tables.ltypes.get("BYLAYER").copied().unwrap_or(0.0));
    handles.insert("LTYPE_BYLAYER".into(), tables.ltypes.get("BYLAYER").copied().unwrap_or(0.0));
    handles.insert("LTYPE_BYBLOCK".into(), tables.ltypes.get("BYBLOCK").copied().unwrap_or(0.0));
    handles.insert("LTYPE_CONTINUOUS".into(), tables.ltypes.get("CONTINUOUS").copied().unwrap_or(0.0));
    let spaces = tables.entries_of("BLOCK_RECORD");
    let first_nonzero = |name: &str| -> f64 {
        spaces
            .iter()
            .map(|r| if r.first(2.0) == Some(name) { r.handle(5.0) } else { 0.0 })
            .find(|h| *h != 0.0)
            .unwrap_or(0.0)
    };
    handles.insert("BLOCK_RECORD_MODEL_SPACE".into(), first_nonzero("*Model_Space"));
    handles.insert("BLOCK_RECORD_PAPER_SPACE".into(), first_nonzero("*Paper_Space"));
    handles
}

/// The file: its fixed header with the locators, the second copy of the header, the preview, the header, the classes,
/// the objects, the object map and the measurement. Returns the bytes.
pub fn assemble(dxf: &DxfParts, enc: &Encoder, tables: &Tables, vp_ent_hdr: f64, env: &Env) -> R<Vec<u8>> {
    let mut max_handle = 0.0f64;
    for (h, _) in &enc.objects {
        max_handle = js::max(max_handle, *h);
    }
    let seed_text = dxf.header_get("$HANDSEED").and_then(|ps| ps.iter().find(|p| p.code == 5.0)).map(|p| p.value);
    let seed = match seed_text {
        Some(t) if !t.is_empty() => handle_of(t),
        _ => 0.0,
    };
    let handseed = js::max(max_handle, seed) + 1.0;
    let handles = header_handles(dxf, enc, tables, vp_ent_hdr);

    let header_section = section_bytes(&HEADER_START, &header_data(&header_values(dxf, handseed, &handles, env))?.finish(), &HEADER_END);
    let classes = section_bytes(&CLASSES_START, &classes_data()?, &CLASSES_END);
    let second = second_header(env.now)?;
    let mut preview: Vec<u8> = IMAGE_START.to_vec();
    preview.extend_from_slice(&[1, 0, 0, 0, 0]);

    let header_at = SECOND_AT + second.len() + preview.len();
    let classes_at = header_at + header_section.len();
    let mut at = classes_at + classes.len();
    let mut sorted: Vec<&(f64, Vec<u8>)> = enc.objects.iter().collect();
    sorted.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
    let mut offsets: Vec<(f64, f64)> = Vec::with_capacity(sorted.len());
    for (h, bytes) in &sorted {
        offsets.push((*h, at as f64));
        at += bytes.len();
    }
    let map_at = at;
    let map = object_map_bytes(&offsets);
    at += map.len();
    let measure_value = dxf.header_get("$MEASUREMENT").and_then(|ps| ps.iter().find(|p| p.code == 70.0)).map(|p| p.value);
    let measurement = [0u8, 0, if measure_value == Some("1") { 1 } else { 0 }, 0];

    let mut fixed = vec![0u8; SECOND_AT];
    fixed[..6].copy_from_slice(b"AC1015");
    fixed[0x0b] = MAINTENANCE;
    fixed[0x0c] = 0x01;
    put_long(&mut fixed, 0x0d, (SECOND_AT + second.len()) as f64);
    fixed[0x11] = 0x19;
    fixed[0x13] = (CODE_PAGE & 0xff) as u8;
    fixed[0x14] = (CODE_PAGE >> 8) as u8;
    put_long(&mut fixed, 0x15, 6.0);
    let locators: [(u8, f64, f64); 6] = [
        (0, header_at as f64, header_section.len() as f64),
        (1, classes_at as f64, classes.len() as f64),
        (2, map_at as f64, map.len() as f64),
        (3, 0.0, 0.0),
        (4, at as f64, measurement.len() as f64),
        (5, SECOND_AT as f64, second.len() as f64),
    ];
    for (k, (n, seek, size)) in locators.iter().enumerate() {
        let p = 0x19 + k * 9;
        fixed[p] = *n;
        put_long(&mut fixed, p + 1, *seek);
        put_long(&mut fixed, p + 5, *size);
    }
    let crc_at = 0x19 + locators.len() * 9;
    let file_crc = crc16(&fixed[..crc_at], CRC_SEED);
    fixed[crc_at] = (file_crc & 0xff) as u8;
    fixed[crc_at + 1] = (file_crc >> 8) as u8;
    fixed[crc_at + 2..crc_at + 2 + FILE_HEADER_END.len()].copy_from_slice(&FILE_HEADER_END);

    let mut out: Vec<u8> = Vec::new();
    out.extend_from_slice(&fixed);
    out.extend_from_slice(&second);
    out.extend_from_slice(&preview);
    out.extend_from_slice(&header_section);
    out.extend_from_slice(&classes);
    for (_, bytes) in &sorted {
        out.extend_from_slice(bytes);
    }
    out.extend_from_slice(&map);
    out.extend_from_slice(&measurement);
    Ok(out)
}
