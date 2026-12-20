//! parseLas (../src/read.ts) in Rust, step for step: the public header, the variable-length and extended records, the
//! point records in their format (0 to 10) with their scale and offset, the warnings and the header's fields. Every
//! message and every key is the TypeScript's, in its order. The LAZ path and readLasFile stay in TypeScript.

use crate::copc::copc_info;
use crate::vlr::{class_lookup, extra_bytes_descriptions, f64le, find_vert, i32le, u16le, u32le, u64f, vlr_text, wkt_linear_unit, Rec};
use rodeo_format::js::{self, num_to_string as s};
use rodeo_format::{Obj, Value};
use std::collections::HashMap;

/// The smallest point record each point data format takes (formats 0 to 10).
const MIN_RECORD: [usize; 11] = [20, 28, 26, 34, 57, 63, 30, 36, 38, 59, 67];

/// The GeoTIFF key directory and ASCII records (user LASF_Projection), the WKT coordinate system (2112), the math
/// transform (2111).
const GEO_KEYS: u16 = 34735;
const GEO_ASCII: u16 = 34737;
const WKT_RECORD: u16 = 2112;
const MATH_WKT: u16 = 2111;
/// The GeoTIFF keys read here.
const KEY_MODEL: u16 = 1024;
const KEY_CITATION: u16 = 1026;
const KEY_GEOGRAPHIC: u16 = 2048;
const KEY_DATUM: u16 = 2050;
const KEY_PROJECTED: u16 = 3072;
const KEY_LINEAR_UNITS: u16 = 3076;
const KEY_VERTICAL_UNITS: u16 = 4099;

/// A length unit: metres per unit, and its name.
#[derive(Clone)]
pub struct Unit {
    pub m: f64,
    pub name: String,
}

/// The EPSG unit codes Rodeo knows (GEO_LINEAR_UNITS).
fn geo_unit(code: u16) -> Option<Unit> {
    let (m, name) = match code {
        9001 => (1.0, "metres"),
        9002 => (0.3048, "feet"),
        9003 => (1200.0 / 3937.0, "US survey feet"),
        9036 => (1000.0, "kilometres"),
        _ => return None,
    };
    Some(Unit { m, name: name.to_string() })
}

/// Whether a record is one the header reads (readRecord in parseLas): the rest are counted as not read.
fn read_record(r: &Rec) -> bool {
    (r.user == "LASF_Projection" && matches!(r.id, GEO_KEYS | 34736 | GEO_ASCII | WKT_RECORD | MATH_WKT))
        || (r.user == "LASF_Spec" && matches!(r.id, 0 | 3 | 4))
        || (r.user == "copc" && matches!(r.id, 1 | 1000))
}

/// The GeoTIFF keys of a key directory: the values by key ID (later keys of an ID overwrite), and the citation text.
struct Geo {
    values: HashMap<u16, u16>,
    citation: Option<String>,
}

/// geoKeysOf
fn geo_keys_of(keys: &[u8], ascii: Option<&[u8]>) -> Geo {
    let mut values = HashMap::new();
    let mut citation = None;
    if keys.len() < 8 {
        return Geo { values, citation };
    }
    let num_keys = u16le(keys, 6) as usize;
    let mut k = 0;
    while k < num_keys && 8 + k * 8 + 8 <= keys.len() {
        let at = 8 + k * 8;
        let id = u16le(keys, at);
        let location = u16le(keys, at + 2);
        let value = u16le(keys, at + 6);
        if location != 0 {
            if let Some(a) = ascii {
                if id == KEY_CITATION && location == GEO_ASCII {
                    citation = Some(vlr_text(a, value as usize, 256));
                }
            }
        } else if value != 32767 {
            values.insert(id, value);
        }
        k += 1;
    }
    Geo { values, citation }
}

/// geoKeyRecords: the GeoTIFF keys of a file's records, or None when it has none.
fn geo_key_records(records: &[Rec]) -> Option<Geo> {
    let keys = records.iter().find(|r| r.user == "LASF_Projection" && r.id == GEO_KEYS)?;
    let ascii = records.iter().find(|r| r.user == "LASF_Projection" && r.id == GEO_ASCII).map(|r| r.data);
    Some(geo_keys_of(keys.data, ascii))
}

/// horizontalPart: the part of a WKT text before its vertical system, which holds the horizontal one.
fn horizontal_part(wkt: &str) -> &str {
    match find_vert(wkt) {
        Some(v) => &wkt[..v],
        None => wkt,
    }
}

/// linearUnit: the length unit of x and y, from the WKT's first length UNIT, else the GeoTIFF ProjLinearUnitsGeoKey.
fn linear_unit(records: &[Rec]) -> Option<Unit> {
    if let Some(w) = records.iter().find(|r| r.user == "LASF_Projection" && r.id == WKT_RECORD) {
        let all = vlr_text(w.data, 0, w.data.len());
        return wkt_linear_unit(horizontal_part(&all)).map(|(m, name)| Unit { m, name });
    }
    let code = geo_key_records(records)?.values.get(&KEY_LINEAR_UNITS).copied()?;
    geo_unit(code)
}

/// verticalUnit: the unit of heights, from the WKT's vertical system, else the GeoTIFF VerticalUnitsGeoKey (4099).
fn vertical_unit(records: &[Rec]) -> Option<Unit> {
    if let Some(w) = records.iter().find(|r| r.user == "LASF_Projection" && r.id == WKT_RECORD) {
        let all = vlr_text(w.data, 0, w.data.len());
        let v = find_vert(&all)?;
        return wkt_linear_unit(&all[v..]).map(|(m, name)| Unit { m, name });
    }
    let code = geo_key_records(records)?.values.get(&KEY_VERTICAL_UNITS).copied()?;
    geo_unit(code)
}

/// findCrs: the coordinate system the file names: its WKT record, else a summary of its GeoTIFF keys.
fn find_crs(records: &[Rec], warnings: &mut Vec<String>) -> Option<String> {
    if let Some(w) = records.iter().find(|r| r.user == "LASF_Projection" && r.id == WKT_RECORD) {
        let t = vlr_text(w.data, 0, w.data.len());
        return if t.is_empty() { None } else { Some(t) };
    }
    let geo = geo_key_records(records)?;
    if let Some(p) = geo.values.get(&KEY_PROJECTED) {
        return Some(format!("EPSG:{}", s(*p as f64)));
    }
    if let Some(g) = geo.values.get(&KEY_GEOGRAPHIC) {
        return Some(format!("EPSG:{}", s(*g as f64)));
    }
    if let Some(c) = geo.citation.as_ref().filter(|c| !c.is_empty()) {
        return Some(format!("GeoTIFF: {c}"));
    }
    warnings.push("the GeoTIFF coordinate keys name no EPSG code".to_string());
    None
}

/// The header fields and records that describe the points, read from the file's own header and records (headerFields).
fn header_fields(bytes: &[u8], records: &[Rec], minor: u8, declared_bounds: &[f64; 6], unit: Option<&Unit>, vunit: Option<&Unit>) -> Obj {
    let global_encoding = u16le(bytes, 6);
    let returns: Vec<f64> = if minor >= 4 {
        (0..15).map(|i| u64f(bytes, 255 + i * 8)).collect()
    } else {
        (0..5).map(|i| u32le(bytes, 111 + i * 4) as f64).collect()
    };
    let day = u16le(bytes, 90);
    let year = u16le(bytes, 92);
    let extra = match records.iter().find(|r| r.user == "LASF_Spec" && r.id == 4) {
        Some(r) => extra_bytes_descriptions(r.data),
        None => Value::Arr(Vec::new()),
    };
    let mut h = Obj::new()
        .set("sourceId", u16le(bytes, 4) as f64)
        .set("standardGpsTime", (global_encoding & 1) != 0)
        .set("wktCrs", (global_encoding & 16) != 0)
        .set("pointsByReturn", returns)
        .set("declaredBounds", declared_bounds.to_vec())
        .set("extraBytes", extra);
    if let Some(g) = guid(bytes, 8) {
        h = h.set("projectId", g);
    }
    let system = vlr_text(bytes, 26, 32);
    if !system.is_empty() {
        h = h.set("systemId", system);
    }
    let software = vlr_text(bytes, 58, 32);
    if !software.is_empty() {
        h = h.set("software", software);
    }
    if day != 0 || year != 0 {
        h = h.set("created", Obj::new().set("day", day as f64).set("year", year as f64));
    }
    if let Some(u) = unit {
        h = h.set("linearUnit", u.name.as_str());
    }
    if let Some(u) = vunit {
        h = h.set("verticalUnit", u.name.as_str());
    }
    if let Some(geo) = geo_key_records(records) {
        let mut g = Obj::new();
        let num = |k: u16| geo.values.get(&k).map(|v| *v as f64);
        g = g.set_opt("model", num(KEY_MODEL));
        g = g.set_opt("projected", num(KEY_PROJECTED));
        g = g.set_opt("geographic", num(KEY_GEOGRAPHIC));
        g = g.set_opt("datum", num(KEY_DATUM));
        g = g.set_opt("citation", geo.citation.clone());
        h = h.set("geoKeys", g);
    }
    if let Some(r) = records.iter().find(|r| r.user == "LASF_Spec" && r.id == 0) {
        h = h.set("classNames", class_lookup(r.data));
    }
    if let Some(r) = records.iter().find(|r| r.user == "LASF_Spec" && r.id == 3) {
        h = h.set("textArea", vlr_text(r.data, 0, r.data.len()));
    }
    if let Some(r) = records.iter().find(|r| r.user == "LASF_Projection" && r.id == MATH_WKT) {
        h = h.set("mathWkt", vlr_text(r.data, 0, r.data.len()));
    }
    // (a LASzip record's `laz` is never set here: parse_las refuses any file with a LASzip record first)
    if let Some(c) = copc_info(records) {
        h = h.set("copc", c);
    }
    h
}

/// guid: a GUID as its text (the first three fields little-endian, the last eight bytes as they are), or None when all zero.
fn guid(bytes: &[u8], at: usize) -> Option<String> {
    if bytes[at..at + 16].iter().all(|&b| b == 0) {
        return None;
    }
    let tail: String = bytes[at + 8..at + 16].iter().map(|b| format!("{b:02x}")).collect();
    Some(format!(
        "{:08x}-{:04x}-{:04x}-{}-{}",
        u32le(bytes, at),
        u16le(bytes, at + 4),
        u16le(bytes, at + 6),
        &tail[..4],
        &tail[4..]
    ))
}

/// The UNIT record for the names of a file's unread records: `"user" id`, with the user as "(no user)" when empty.
fn unread_key(r: &Rec) -> String {
    let user = if r.user.is_empty() { "(no user)" } else { r.user.as_str() };
    format!("\"{}\" {}", user, r.id)
}

/// Parses a LAS file (1.0 to 1.4, point formats 0 to 10) into the point cloud parseLas gives: its version, count,
/// positions (in the file's own units with its scale and offset, z in the vertical unit scaled to the horizontal one),
/// intensities, classes, the colours scaled to 8 bits when the file has any, the warnings and the header. Refuses a
/// file it cannot read with the TypeScript's message.
pub fn parse_las(bytes: &[u8]) -> Result<Value, String> {
    let n = bytes.len();
    if n < 227 {
        return Err(format!("not a LAS file: {n} bytes is shorter than the 227-byte public header"));
    }
    if &bytes[0..4] != b"LASF" {
        return Err("not a LAS file: there is no LASF signature at its start".to_string());
    }
    let major = bytes[24];
    let minor = bytes[25];
    if major != 1 || minor > 4 {
        return Err(format!("LAS {major}.{minor} is not a version Rodeo reads (LAS 1.0 to 1.4)"));
    }
    let header_size = u16le(bytes, 94) as usize;
    let min_header = if minor >= 4 {
        375
    } else if minor >= 3 {
        235
    } else {
        227
    };
    if header_size < min_header || header_size > n {
        return Err(format!(
            "LAS {major}.{minor} header says {header_size} bytes; a {major}.{minor} header is {min_header} bytes and the file is {n}"
        ));
    }
    let format_byte = bytes[104];
    if format_byte & 0x80 != 0 {
        return Err("this LAS file is compressed (LAZ): read it with readLasFile, which decodes LAZ".to_string());
    }
    let format = (format_byte & 0x3f) as usize;
    if format > 10 {
        return Err(format!("LAS point data format {format} is not one of the formats 0 to 10"));
    }
    let record_length = u16le(bytes, 105) as usize;
    let legacy_count = u32le(bytes, 107) as f64;
    let offset_to_points = u32le(bytes, 96) as f64;
    let vlr_count = u32le(bytes, 100) as u64;
    let scale = [f64le(bytes, 131), f64le(bytes, 139), f64le(bytes, 147)];
    let offset = [f64le(bytes, 155), f64le(bytes, 163), f64le(bytes, 171)];
    for &sc in &scale {
        if !sc.is_finite() || sc == 0.0 {
            return Err(format!("LAS scale factor {} is zero or not a number", s(sc)));
        }
    }
    for &o in &offset {
        if !o.is_finite() {
            return Err("LAS offset is not a number".to_string());
        }
    }

    // The variable-length records follow the header: 54 bytes of header each, then their data. A record that runs
    // past the end stops the list there; the points are still found from the header's offset.
    let mut records: Vec<Rec> = Vec::new();
    let mut damaged: Vec<String> = Vec::new();
    let mut at = header_size;
    for i in 0..vlr_count {
        if at + 54 > n || at + 54 + u16le(bytes, at + 20) as usize > n {
            damaged.push(format!(
                "the header declares {vlr_count} variable-length records but only {i} fit in the file; the rest are skipped"
            ));
            break;
        }
        let len = u16le(bytes, at + 20) as usize;
        records.push(Rec { user: vlr_text(bytes, at + 2, 16), id: u16le(bytes, at + 18), data: &bytes[at + 54..at + 54 + len] });
        at += 54 + len;
    }
    // The extended records at the end of a 1.4 file: a 60-byte header each, with a 64-bit length.
    if minor >= 4 {
        let evlr_at = u64f(bytes, 235);
        let evlr_count = u32le(bytes, 243) as f64;
        let mut e = evlr_at;
        let mut i = 0.0;
        while i < evlr_count && evlr_at > 0.0 {
            if e + 60.0 > n as f64 {
                return Err("the file ends inside its extended variable-length records".to_string());
            }
            let eu = e as usize;
            let len = u64f(bytes, eu + 20);
            if e + 60.0 + len > n as f64 {
                return Err("an extended variable-length record runs past the end of the file".to_string());
            }
            let lu = len as usize;
            records.push(Rec { user: vlr_text(bytes, eu + 2, 16), id: u16le(bytes, eu + 18), data: &bytes[eu + 60..eu + 60 + lu] });
            e += 60.0 + len;
            i += 1.0;
        }
    }
    if records.iter().any(|r| r.user == "laszip encoded") {
        return Err("this LAS file is compressed (LAZ, a LASzip record is in it): read it with readLasFile, which decodes LAZ".to_string());
    }

    let declared = if minor >= 4 && u64f(bytes, 247) > 0.0 { u64f(bytes, 247) } else { legacy_count };
    if offset_to_points < header_size as f64 || offset_to_points > n as f64 {
        return Err(format!(
            "the header puts the points at byte {}, past the {n} bytes of the file: the file is short or truncated",
            s(offset_to_points)
        ));
    }
    // A file cut short keeps the whole points it holds; the header's count is not trusted past the end.
    let held = ((n as f64 - offset_to_points) / record_length as f64).floor();
    let count = js::min(declared, held);
    if record_length < MIN_RECORD[format] {
        return Err(format!(
            "point data format {format} needs at least {} bytes per point; the header says {record_length}",
            MIN_RECORD[format]
        ));
    }
    let points_at = offset_to_points as usize;
    let cnt = count as usize;

    let mut warnings: Vec<String> = damaged;
    if count < declared {
        warnings.push(format!("the header says {} points but the file holds {}; the rest are missing", s(declared), s(count)));
    }
    let version = format!("LAS {major}.{minor}");
    let crs = find_crs(&records, &mut warnings);
    let unit = linear_unit(&records);
    let vunit = vertical_unit(&records);
    let horizontal_m = unit.as_ref().map_or(1.0, |u| u.m);
    let z_factor = match &vunit {
        Some(v) => v.m / horizontal_m,
        None => 1.0,
    };
    if let Some(u) = &unit {
        if u.m != 1.0 {
            warnings.push(format!("lengths in {}, from the coordinate system", u.name));
        }
    }
    if let Some(v) = &vunit {
        if z_factor != 1.0 {
            let to = unit.as_ref().map_or("metres", |u| u.name.as_str());
            warnings.push(format!("heights in {} scaled to {} to match x and y", v.name, to));
        }
    }
    // The records not used, counted by user ID and record ID, in the order they first appear.
    let mut unread: Vec<(String, usize)> = Vec::new();
    let mut unread_at: HashMap<String, usize> = HashMap::new();
    for r in &records {
        if read_record(r) {
            continue;
        }
        let key = unread_key(r);
        match unread_at.get(&key) {
            Some(&i) => unread[i].1 += 1,
            None => {
                unread_at.insert(key.clone(), unread.len());
                unread.push((key, 1));
            }
        }
    }
    if !unread.is_empty() {
        let total: usize = unread.iter().map(|(_, n)| n).sum();
        let listed: Vec<String> = unread.iter().take(5).map(|(k, n)| if *n > 1 { format!("{k} x{n}") } else { k.clone() }).collect();
        warnings.push(format!(
            "{total} variable-length records not read (user and record ID): {}{}",
            listed.join(", "),
            if unread.len() > 5 { ", ..." } else { "" }
        ));
    }
    if record_length > MIN_RECORD[format] {
        warnings.push(format!(
            "{} extra bytes per point skipped (extra bytes are not read)",
            record_length - MIN_RECORD[format]
        ));
    }
    let waveform = matches!(format, 4 | 5 | 9 | 10);
    if waveform && cnt > 0 {
        warnings.push(format!("waveform packets (point format {format}) skipped on {cnt} points"));
    }
    if matches!(format, 8 | 10) && cnt > 0 {
        warnings.push(format!("near-infrared values (point format {format}) read past, not kept"));
    }
    if cnt == 0 {
        warnings.push("the file has no points".to_string());
    }

    let mut xyz = vec![0.0f64; cnt * 3];
    let mut intensity = vec![0u16; cnt];
    let mut classification = vec![0u8; cnt];
    let rgb_at: Option<usize> = match format {
        2 => Some(20),
        3 | 5 => Some(28),
        7 | 8 | 10 => Some(30),
        _ => None,
    };
    let mut rgb16: Option<Vec<u16>> = rgb_at.map(|_| vec![0u16; cnt * 3]);
    let mut max_channel: u16 = 0;
    let legacy = format <= 5;
    // The extremes of the points in the file's own units (before the unit change), for the declared bounds check.
    let mut lo = [f64::INFINITY; 3];
    let mut hi = [f64::NEG_INFINITY; 3];
    for i in 0..cnt {
        let p = points_at + i * record_length;
        let raw = [
            i32le(bytes, p) as f64 * scale[0] + offset[0],
            i32le(bytes, p + 4) as f64 * scale[1] + offset[1],
            i32le(bytes, p + 8) as f64 * scale[2] + offset[2],
        ];
        for a in 0..3 {
            if raw[a] < lo[a] {
                lo[a] = raw[a];
            }
            if raw[a] > hi[a] {
                hi[a] = raw[a];
            }
        }
        xyz[i * 3] = raw[0];
        xyz[i * 3 + 1] = raw[1];
        xyz[i * 3 + 2] = raw[2] * z_factor;
        intensity[i] = u16le(bytes, p + 12);
        classification[i] = if legacy { bytes[p + 15] & 0x1f } else { bytes[p + 16] };
        if let (Some(at_rgb), Some(r16)) = (rgb_at, rgb16.as_mut()) {
            for c in 0..3 {
                let v = u16le(bytes, p + at_rgb + c * 2);
                r16[i * 3 + c] = v;
                if v > max_channel {
                    max_channel = v;
                }
            }
        }
    }

    // The declared bounds against the points: they should agree to a millimetre, else the file's header is wrong.
    let declared_bounds = [
        f64le(bytes, 179),
        f64le(bytes, 187),
        f64le(bytes, 195),
        f64le(bytes, 203),
        f64le(bytes, 211),
        f64le(bytes, 219),
    ];
    if cnt > 0 && cnt as f64 == declared {
        let names = ["max X", "min X", "max Y", "min Y", "max Z", "min Z"];
        let axis_of = [0usize, 0, 1, 1, 2, 2];
        let mut worst = 0.0f64;
        let mut worst_name = "";
        for k in 0..6 {
            let seen = if k % 2 == 0 { hi[axis_of[k]] } else { lo[axis_of[k]] };
            let d = (declared_bounds[k] - seen).abs() * horizontal_m * 1000.0;
            if d > worst {
                worst = d;
                worst_name = names[k];
            }
        }
        if worst > 1.0 {
            warnings.push(format!("the header's bounds differ from the points by up to {} mm ({worst_name})", js::to_fixed(worst, 1)));
        }
    }

    let header = header_fields(bytes, &records, minor, &declared_bounds, unit.as_ref(), vunit.as_ref());
    let mut cloud = Obj::new()
        .set("version", version)
        .set("count", count)
        .set("xyz", Value::F64s(xyz))
        .set("intensity", Value::U16s(intensity))
        .set("classification", Value::Bytes(classification))
        .set("mm", 1000.0 * horizontal_m)
        .set("warnings", Value::from(warnings))
        .set("header", header);
    if let Some(c) = crs {
        cloud.put("crs", c);
    }
    if let Some(r16) = rgb16 {
        // Most writers scale colour to 0..65535, some to 0..255: a file whose largest value is 255 or less is taken
        // as 8-bit; anything else is scaled by its own largest value so its brightest reads 255.
        let factor = if max_channel <= 255 { 1.0 } else { 255.0 / max_channel as f64 };
        let rgb: Vec<u8> = r16.iter().map(|&v| js::min(255.0, js::round(v as f64 * factor)) as u8).collect();
        cloud.put("rgb", Value::Bytes(rgb));
    }
    Ok(Value::Obj(cloud.0))
}
