//! yearExport.ts in Rust: a .vwx as Rodeo saves it made the file Vectorworks writes with File > Export > Export Vectorworks
//! <year>, step for step (the year rules by record type, the header, the notes), so a Save for an older year runs here with
//! only the file crossing in and out (the container's chunks read and written in this module, container.rs).
//!
//! Operations (the input is an array, its items the operation's arguments in order):
//!   1140 exportForYear [bytes, year]                -> {bytes, notes}; only a drawing from a later year than `year` (one
//!        with records to change): any other, and every case the TypeScript throws for, is handed to the TypeScript
//!   1141 recordsForYear [records, from, to]          -> {records, unfit: [[type, n]], undetermined: [[type, n]],
//!        flaggedPlugins}: the records as the year below's, with what YearReport hears (its maps' entries in order)
//!   1142 fileYear [bytes]                            -> number | null
//!   1143 madeHeader [header]                         -> bytes | null
//!   1144 headerForYear [header, year]                -> bytes (for a year Vectorworks has a format number for)
//!
//! A typed array read past its end is undefined in the TypeScript: in a bitwise read (u16At, u32At) that is 0, and in a
//! comparison it is false; both are kept here (at_or_0, and Option where a byte is compared). The rules' guards keep every
//! cut and insert inside the body; one that would not is handed to the TypeScript, where the typed array would throw.

use crate::container::{read_container, write_container};
use rodeo_format::wasm::to_typescript;
use rodeo_format::{Obj, Value};

type R<T> = Result<T, String>;

/// where the header keeps its format number, a u16 big-endian (232 for Vectorworks 2027)
const FORMAT_AT: usize = 0x36;
/// the header's version text
const STAMP_AT: usize = 0x0e;
const STAMP_END: usize = 0x20;
/// "BUILD: <n>" and the byte before the settings block's count, both zero in an exported file
const BUILD_AT: usize = 0x60;
const BUILD_END: usize = 0x90;
/// a settings byte that is 7 from 2026 and 0 before
const SETTING_2026: usize = 0xa58;
/// a record's header: its body starts here
const HEAD: usize = 0x50;
const TYPE_AT: usize = 0x19;

/// The format number each year's files carry (FORMAT_OF), in the TypeScript's key order (ascending); 2020's is the
/// onoken sample's, a native 2020 save.
const FORMAT_OF: [(i64, u32); 13] = [
    (2013, 175),
    (2016, 186),
    (2017, 191),
    (2018, 195),
    (2019, 199),
    (2020, 203),
    (2021, 210),
    (2022, 214),
    (2023, 217),
    (2024, 220),
    (2025, 223),
    (2026, 228),
    (2027, 232),
];

/// info.ts's VWX_EXPORT_YEARS.
const EXPORT_YEARS: [i64; 4] = [2023, 2024, 2025, 2026];
/// The newest year whose layout is known.
const NEWEST: f64 = 2027.0;

fn format_of(year: i64) -> Option<u32> {
    FORMAT_OF.iter().find(|(y, _)| *y == year).map(|(_, f)| *f)
}

/// A whole year as an i64, for a number that is one.
fn whole_year(y: f64) -> Option<i64> {
    if y.is_finite() && y.fract() == 0.0 && y.abs() < 1e15 {
        Some(y as i64)
    } else {
        None
    }
}

/// yearOfFormat: the year whose files carry format number `format`.
pub fn year_of_format(format: u32) -> Option<f64> {
    FORMAT_OF.iter().find(|(_, f)| *f == format).map(|(y, _)| *y as f64)
}

/// fileYear: the year whose layout a saved file's bytes are in, from its format number, or from its version stamp
/// (`/^VW[\d.]+ VW(\d+)\./`, the year 1995 plus the number) where that is 0.
pub fn file_year(bytes: &[u8]) -> Option<f64> {
    if bytes.len() < FORMAT_AT + 2 {
        return None;
    }
    let n = ((bytes[FORMAT_AT] as u32) << 8) | bytes[FORMAT_AT + 1] as u32;
    if n != 0 {
        return year_of_format(n);
    }
    let mut stamp: Vec<u8> = Vec::new();
    for &b in &bytes[STAMP_AT..STAMP_END] {
        if b == 0 {
            break;
        }
        stamp.push(b);
    }
    saved_version(&stamp).map(|v| 1995.0 + v)
}

/// The number the stamp's second "VW" gives: "VW", one or more digits or points, " VW", one or more digits, then a point.
fn saved_version(s: &[u8]) -> Option<f64> {
    if !s.starts_with(b"VW") {
        return None;
    }
    let mut p = 2;
    let run = s[p..].iter().take_while(|&&c| c.is_ascii_digit() || c == b'.').count();
    if run == 0 {
        return None;
    }
    p += run;
    if !s[p..].starts_with(b" VW") {
        return None;
    }
    p += 3;
    let digits = s[p..].iter().take_while(|c| c.is_ascii_digit()).count();
    if digits == 0 || s.get(p + digits) != Some(&b'.') {
        return None;
    }
    // Number of a run of ASCII digits: the nearest double, as Rust's parse gives it
    std::str::from_utf8(&s[p..p + digits]).ok()?.parse::<f64>().ok()
}

/// madeHeader: the header of a drawing Rodeo started before 2026-12-05 (format number 0) made a Vectorworks one.
pub fn made_header(header: &[u8]) -> Option<Vec<u8>> {
    if header.len() <= SETTING_2026 || header[FORMAT_AT] != 0 || header[FORMAT_AT + 1] != 0 {
        return None;
    }
    let year = whole_year(file_year(header)?)?;
    format_of(year)?;
    let mut out = header_for_year(header, year);
    if year >= 2026 && out[SETTING_2026] == 0 {
        out[SETTING_2026] = 7;
    }
    Some(out)
}

/// headerForYear: the container header as Vectorworks writes it on a file exported for `year` (a year with a format
/// number). Writes past the header's end are dropped, as a typed array drops them.
pub fn header_for_year(header: &[u8], year: i64) -> Vec<u8> {
    let mut out = header.to_vec();
    let format = format_of(year).unwrap_or(0);
    let n = out.len();
    let fill = |out: &mut Vec<u8>, from: usize, to: usize| {
        for b in &mut out[from.min(n)..to.min(n)] {
            *b = 0;
        }
    };
    fill(&mut out, STAMP_AT, STAMP_END);
    let stamp = format!("VectorWorks {format}");
    for (i, c) in stamp.bytes().enumerate() {
        if STAMP_AT + i < n {
            out[STAMP_AT + i] = c;
        }
    }
    if FORMAT_AT < n {
        out[FORMAT_AT] = (format >> 8) as u8;
    }
    if FORMAT_AT + 1 < n {
        out[FORMAT_AT + 1] = (format & 0xff) as u8;
    }
    if n >= BUILD_END {
        fill(&mut out, BUILD_AT, BUILD_END);
    }
    if year < 2026 && n > SETTING_2026 {
        out[SETTING_2026] = 0;
    }
    out
}

// ---- the rules' byte helpers -------------------------------------------------------------------------

/// A byte, 0 past the end (a bitwise read of undefined).
fn at_or_0(b: &[u8], p: usize) -> u32 {
    b.get(p).copied().unwrap_or(0) as u32
}

fn u16_at(b: &[u8], p: usize) -> u32 {
    at_or_0(b, p) | (at_or_0(b, p + 1) << 8)
}

fn u32_at(b: &[u8], p: usize) -> u32 {
    at_or_0(b, p) | (at_or_0(b, p + 1) << 8) | (at_or_0(b, p + 2) << 16) | (at_or_0(b, p + 3) << 24)
}

/// `body` without the `count` bytes at `at`; where the TypeScript's typed arrays would throw, the TypeScript's.
fn without(body: &[u8], at: usize, count: usize) -> R<Vec<u8>> {
    if count > body.len() || at > body.len() - count {
        return Err(to_typescript("a cut past a record's end is the TypeScript's to refuse"));
    }
    let mut out = Vec::with_capacity(body.len() - count);
    out.extend_from_slice(&body[..at]);
    out.extend_from_slice(&body[at + count..]);
    Ok(out)
}

/// `body` with `count` zero bytes put in at `at`.
fn with_zeros(body: &[u8], at: usize, count: usize) -> R<Vec<u8>> {
    if at > body.len() {
        return Err(to_typescript("an insert past a record's end is the TypeScript's to refuse"));
    }
    let mut out = Vec::with_capacity(body.len() + count);
    out.extend_from_slice(&body[..at]);
    out.resize(at + count, 0);
    out.extend_from_slice(&body[at..]);
    Ok(out)
}

/// Whether the `count` bytes at `at` are all there and all zero.
fn zeros(b: &[u8], at: usize, count: usize) -> bool {
    at + count <= b.len() && b[at..at + count].iter().all(|&x| x == 0)
}

/// Whether a `u32 length + UTF-16` text sits at `at`: an even length that fits, and no zero character.
fn text_at(b: &[u8], at: usize) -> bool {
    if at + 4 > b.len() {
        return false;
    }
    let len = u32_at(b, at) as usize;
    if len % 2 != 0 || len > 2048 || at + 4 + len > b.len() {
        return false;
    }
    let mut p = at + 4;
    while p < at + 4 + len {
        if b[p] == 0 && b[p + 1] == 0 {
            return false;
        }
        p += 2;
    }
    true
}

// ---- the rules -----------------------------------------------------------------------------------------

const LAYER_GROWN: usize = 0x1ac;
const LAYER_KIND: usize = 0x1ec;

fn layer_at(body: &[u8], shift: usize) -> bool {
    if body.len() <= LAYER_KIND + shift + 0x5a {
        return false;
    }
    let kind = body[LAYER_KIND + shift];
    (1..=3).contains(&kind) && text_at(body, LAYER_KIND + shift + 0x56)
}

fn layer_for_2025(body: &[u8]) -> R<Option<Vec<u8>>> {
    if layer_at(body, 16) && !layer_at(body, 18) {
        with_zeros(body, LAYER_GROWN + 18 + 16, 2).map(Some)
    } else {
        Ok(None)
    }
}

fn layer_for_2024(body: &[u8]) -> R<Option<Vec<u8>>> {
    if layer_at(body, 18) && zeros(body, LAYER_GROWN, 18) {
        without(body, LAYER_GROWN, 18).map(Some)
    } else {
        Ok(None)
    }
}

const VIEW_GROWN: usize = 0xe0;

fn view_for_2025(body: &[u8]) -> R<Option<Vec<u8>>> {
    if zeros(body, VIEW_GROWN, 18) && body.len() >= VIEW_GROWN + 18 + 12 {
        without(body, VIEW_GROWN + 18 + 8, 4).map(Some)
    } else {
        Ok(None)
    }
}

fn view_for_2024(body: &[u8]) -> R<Option<Vec<u8>>> {
    if zeros(body, VIEW_GROWN, 18) && body.len() >= VIEW_GROWN + 18 + 8 {
        without(body, VIEW_GROWN, 18).map(Some)
    } else {
        Ok(None)
    }
}

const COMPONENT_BLOCK: usize = 296;
const COMPONENT_NUMBER: usize = 0x80;

fn components_for_2025(body: &[u8]) -> R<Option<Vec<u8>>> {
    if body.len() < 4 {
        return Ok(None);
    }
    let count = u16_at(body, 0) as usize;
    if body.len() != 2 + COMPONENT_BLOCK * count + 2 || u16_at(body, body.len() - 2) as usize != count {
        return Ok(None);
    }
    let mut out = without(body, body.len() - 2, 2)?;
    for k in (0..count).rev() {
        out = without(&out, 2 + COMPONENT_BLOCK * k + COMPONENT_NUMBER, 2)?;
    }
    Ok(Some(out))
}

// components again, for 2022 (69): 2023 keeps each component block at 294 bytes, 2022 at 284; the 2022 block is the
// 2023 block with the 10 bytes from +0x82 taken out (nine zeros after a first byte). A block whose nine bytes after
// the first aren't zero is left as it is (yearExport.ts's componentsFor2022).
const COMPONENT_BLOCK_2023: usize = 294;
const COMPONENT_CUT_AT: usize = 0x82;
const COMPONENT_CUT: usize = 10;

fn components_for_2022(body: &[u8]) -> R<Option<Vec<u8>>> {
    if body.len() < 2 {
        return Ok(None);
    }
    let count = u16_at(body, 0) as usize;
    if body.len() != 2 + COMPONENT_BLOCK_2023 * count {
        return Ok(None);
    }
    let mut out = Vec::with_capacity(2 + (COMPONENT_BLOCK_2023 - COMPONENT_CUT) * count);
    out.extend_from_slice(&body[0..2]);
    for k in 0..count {
        let block = &body[2 + COMPONENT_BLOCK_2023 * k..2 + COMPONENT_BLOCK_2023 * (k + 1)];
        if !zeros(block, COMPONENT_CUT_AT + 1, COMPONENT_CUT - 1) {
            return Ok(None);
        }
        out.extend_from_slice(&without(block, COMPONENT_CUT_AT, COMPONENT_CUT)?);
    }
    Ok(Some(out))
}

const VIEWPORT_LIST: usize = 0x2e8;

fn viewport_list_at(body: &[u8], at: usize) -> bool {
    at + 6 <= body.len() && u16_at(body, at) == 0 && body.len() == at + 6 + 8 * (u16_at(body, at + 2) as usize + u16_at(body, at + 4) as usize)
}

fn viewport_for_2025(body: &[u8]) -> R<Option<Vec<u8>>> {
    if viewport_list_at(body, VIEWPORT_LIST + 28) {
        without(body, 0xe0, 6).map(Some)
    } else {
        Ok(None)
    }
}

fn viewport_for_2024(body: &[u8]) -> R<Option<Vec<u8>>> {
    if viewport_list_at(body, VIEWPORT_LIST + 22) && zeros(body, 0x27c, 18) {
        without(body, 0x27c, 18).map(Some)
    } else {
        Ok(None)
    }
}

fn viewport_for_2023(body: &[u8]) -> R<Option<Vec<u8>>> {
    if viewport_list_at(body, VIEWPORT_LIST + 4) && zeros(body, VIEWPORT_LIST, 4) {
        without(body, VIEWPORT_LIST, 4).map(Some)
    } else {
        Ok(None)
    }
}

const STYLE_TAIL: usize = 64;

/// textBefore: where the text that ends `tail` bytes before the end starts, or None. The TypeScript's loop runs while
/// `end - 4 - len >= 0x40` in doubles, so an end below 0x44 runs no step.
fn text_before(body: &[u8], tail: usize) -> Option<usize> {
    let end = body.len() as i64 - tail as i64;
    let mut len: i64 = 0;
    while end - 4 - len >= 0x40 && len <= 2048 {
        let at = (end - 4 - len) as usize;
        if u32_at(body, at) as i64 == len {
            return Some(at);
        }
        len += 2;
    }
    None
}

fn style_for_2026(body: &[u8]) -> R<Option<Vec<u8>>> {
    if !zeros(body, 0x28, 4) || !text_at(body, 0x35) || u32_at(body, 0x35) == 0 || text_before(body, STYLE_TAIL + 2).is_none() {
        return Ok(None);
    }
    let out = without(body, 0x28, 4)?;
    let cut = (out.len() + 7).checked_sub(STYLE_TAIL + 2).ok_or_else(|| to_typescript("a style too short"))?;
    without(&out, cut, 1).map(Some)
}

fn style_for_2025(body: &[u8]) -> R<Option<Vec<u8>>> {
    // body[0x2e] > 1 is false for a byte past the end (undefined), as is === 0
    let b2e = body.get(0x2e).copied();
    if b2e.is_some_and(|b| b > 1) || !text_at(body, 0x31) || u32_at(body, 0x31) == 0 || text_before(body, STYLE_TAIL + 1).is_none() {
        return Ok(None);
    }
    let mut out = with_zeros(body, 0x2f, 1)?;
    out[0x2e] = if b2e == Some(0) { 1 } else { 0 };
    let cut = (out.len() + 6).checked_sub(STYLE_TAIL + 1).ok_or_else(|| to_typescript("a style too short"))?;
    without(&out, cut, 1).map(Some)
}

fn style_for_2023(body: &[u8]) -> R<Option<Vec<u8>>> {
    let second = text_before(body, STYLE_TAIL);
    let first = u32_at(body, 0x32) as usize;
    match second {
        Some(second) if text_at(body, 0x32) && first != 0 && second >= 0x32 + 4 + first => {
            let out = without(body, second, 4 + u32_at(body, second) as usize)?;
            without(&out, 0x30, 2 + 4 + first).map(Some)
        }
        _ => Ok(None),
    }
}

/// 2027's fields at `at` as 2026 has them: B and C before A and D.
fn fields_for_2026(body: &[u8], at: usize) -> R<Vec<u8>> {
    if at + 18 > body.len() {
        return Err(to_typescript("fields past a record's end"));
    }
    let mut out = body.to_vec();
    out[at..at + 9].copy_from_slice(&body[at + 9..at + 18]);
    out[at + 9..at + 18].copy_from_slice(&body[at..at + 9]);
    Ok(out)
}

/// 2026's fields at `at` as 2025 has them: B's low byte again and 10 zero bytes where A and D were.
fn fields_for_2025(body: &[u8], at: usize) -> R<Vec<u8>> {
    let mut out = with_zeros(&without(body, at + 9, 9)?, at + 9, 11)?;
    out[at + 9] = body[at];
    Ok(out)
}

/// 2024's fields at `at` as 2023 has them: B a u32. None when B doesn't fit one.
fn fields_for_2023(body: &[u8], at: usize) -> R<Option<Vec<u8>>> {
    if zeros(body, at + 4, 4) {
        without(body, at + 4, 4).map(Some)
    } else {
        Ok(None)
    }
}

const SYMBOL_FIELDS: usize = 0x112;
const MATERIAL_EXTRA: usize = 0xd2;
const MATERIAL_2027: usize = 225;

fn material_for_2025(body: &[u8]) -> R<Option<Vec<u8>>> {
    if body.len() == MATERIAL_2027 && u16_at(body, MATERIAL_EXTRA) == 2 {
        without(body, MATERIAL_EXTRA, 2).map(Some)
    } else {
        Ok(None)
    }
}

fn symbol_for_2026(body: &[u8]) -> R<Option<Vec<u8>>> {
    if body.len() == 292 {
        fields_for_2026(body, SYMBOL_FIELDS).map(Some)
    } else {
        Ok(None)
    }
}

fn symbol_for_2025(body: &[u8]) -> R<Option<Vec<u8>>> {
    if body.len() == 292 {
        fields_for_2025(body, SYMBOL_FIELDS).map(Some)
    } else {
        Ok(None)
    }
}

fn symbol_for_2023(body: &[u8]) -> R<Option<Vec<u8>>> {
    if body.len() == 294 {
        fields_for_2023(body, SYMBOL_FIELDS)
    } else {
        Ok(None)
    }
}

const PLUGIN_FLAGS: usize = 0x118;
const PLUGIN_FIELDS: usize = 0x127;
const PLUGIN_SIZE: usize = 353;

fn plugin_for_2026(body: &[u8]) -> R<Option<Vec<u8>>> {
    if body.len() >= PLUGIN_SIZE {
        fields_for_2026(body, PLUGIN_FIELDS).map(Some)
    } else {
        Ok(None)
    }
}

fn plugin_for_2025(body: &[u8]) -> R<Option<Vec<u8>>> {
    if body.len() >= PLUGIN_SIZE {
        with_zeros(&fields_for_2025(body, PLUGIN_FIELDS)?, PLUGIN_FLAGS + 3, 1).map(Some)
    } else {
        Ok(None)
    }
}

fn plugin_for_2023(body: &[u8]) -> R<Option<Vec<u8>>> {
    let made = if body.len() >= PLUGIN_SIZE + 3 { fields_for_2023(body, PLUGIN_FIELDS + 1)? } else { None };
    match made {
        Some(m) => without(&m, PLUGIN_FLAGS + 3, 1).map(Some),
        None => Ok(None),
    }
}

/// Whether a plug-in object has any of its seven flags set (2026 and 2027 layout).
fn plugin_flagged(body: &[u8]) -> bool {
    body.len() >= PLUGIN_SIZE && !zeros(body, PLUGIN_FLAGS, 7)
}

// default wall, slab and roof styles, for 2022 and 2021 (102, 107, 127): a style is taken down only when it is the
// default body in both years, byte for byte; any other is left as it is and counted (yearExport.ts's defaultStyle).

/// sparse: a body of `len` bytes, zero but at the listed offsets.
fn sparse<const N: usize>(def: &(usize, [(usize, u8); N])) -> Vec<u8> {
    let mut out = vec![0u8; def.0];
    for &(at, v) in def.1.iter() {
        out[at] = v;
    }
    out
}

/// defaultStyle: `to` when the body is `from`, else none.
fn default_style<const A: usize, const B: usize>(body: &[u8], from: &(usize, [(usize, u8); A]), to: &(usize, [(usize, u8); B])) -> R<Option<Vec<u8>>> {
    Ok(if body == sparse(from).as_slice() { Some(sparse(to)) } else { None })
}

const WALL_2023: (usize, [(usize, u8); 27]) = (683, [(0x10, 0xc0), (0x11, 0x62), (0x12, 0x40), (0x13, 0x01), (0x17, 0x02), (0x1b, 0x02), (0x1d, 0x01), (0x1e, 0x01), (0x20, 0x01), (0x21, 0x01), (0x22, 0x01), (0x24, 0x01), (0x30, 0x01), (0x8b, 0x01), (0xe5, 0x01), (0x199, 0x01), (0x19a, 0x02), (0x1c8, 0x01), (0x1e2, 0x01), (0x1f4, 0x01), (0x20e, 0x01), (0x24c, 0x01), (0x24e, 0x01), (0x24f, 0xff), (0x250, 0xff), (0x25f, 0x01), (0x263, 0x01)]);
const WALL_2022: (usize, [(usize, u8); 18]) = (450, [(0x10, 0xc0), (0x11, 0x62), (0x12, 0x40), (0x13, 0x01), (0x17, 0x02), (0x1b, 0x02), (0x1d, 0x01), (0x1e, 0x01), (0x20, 0x01), (0x21, 0x01), (0x22, 0x01), (0x24, 0x01), (0x30, 0x01), (0x8b, 0x01), (0xe5, 0x01), (0x199, 0x01), (0x19e, 0x01), (0x1a2, 0x01)]);
const ROOF_2023: (usize, [(usize, u8); 42]) = (771, [(0x10, 0xc0), (0x11, 0x62), (0x12, 0x40), (0x13, 0x01), (0x17, 0x02), (0x1b, 0x02), (0x1d, 0x01), (0x1e, 0x01), (0x20, 0x01), (0x21, 0x01), (0x22, 0x01), (0x24, 0x01), (0x30, 0x01), (0x8b, 0x01), (0xe5, 0x01), (0x199, 0x01), (0x19a, 0x02), (0x1c8, 0x01), (0x1e2, 0x01), (0x1f4, 0x01), (0x20e, 0x01), (0x24c, 0x01), (0x24e, 0x01), (0x251, 0x03), (0x25d, 0x01), (0x260, 0xfd), (0x261, 0xff), (0x275, 0x01), (0x277, 0x01), (0x27a, 0xfd), (0x27b, 0xff), (0x28f, 0x01), (0x291, 0x01), (0x294, 0xfd), (0x295, 0xff), (0x2ab, 0x01), (0x2ae, 0xfd), (0x2af, 0xff), (0x2c3, 0x03), (0x2ce, 0x40), (0x2cf, 0x8f), (0x2d0, 0x40)]);
const ROOF_2022: (usize, [(usize, u8); 34]) = (534, [(0x10, 0xc0), (0x11, 0x62), (0x12, 0x40), (0x13, 0x01), (0x17, 0x02), (0x1b, 0x02), (0x1d, 0x01), (0x1e, 0x01), (0x20, 0x01), (0x21, 0x01), (0x22, 0x01), (0x24, 0x01), (0x30, 0x01), (0x8b, 0x01), (0xe5, 0x01), (0x199, 0x01), (0x19c, 0x01), (0x19f, 0xfd), (0x1a0, 0xff), (0x1b3, 0x01), (0x1b5, 0x01), (0x1b8, 0xfd), (0x1b9, 0xff), (0x1cc, 0x01), (0x1ce, 0x01), (0x1d1, 0xfd), (0x1d2, 0xff), (0x1e7, 0x01), (0x1ea, 0xfd), (0x1eb, 0xff), (0x1fe, 0x03), (0x209, 0x40), (0x20a, 0x8f), (0x20b, 0x40)]);
const WALL_2021: (usize, [(usize, u8); 17]) = (74, [(0x0c, 0xcc), (0x0d, 0xcc), (0x0e, 0xcc), (0x0f, 0xcc), (0x10, 0xcc), (0x11, 0x0c), (0x12, 0x63), (0x13, 0x40), (0x14, 0x01), (0x18, 0x02), (0x1c, 0x02), (0x1e, 0x01), (0x1f, 0x01), (0x21, 0x01), (0x22, 0x01), (0x23, 0x01), (0x25, 0x01)]);

fn wall_for_2022(body: &[u8]) -> R<Option<Vec<u8>>> {
    default_style(body, &WALL_2023, &WALL_2022)
}
fn roof_for_2022(body: &[u8]) -> R<Option<Vec<u8>>> {
    default_style(body, &ROOF_2023, &ROOF_2022)
}
fn wall_for_2021(body: &[u8]) -> R<Option<Vec<u8>>> {
    default_style(body, &WALL_2022, &WALL_2021)
}

// symbol definitions (16) and plug-in objects (86), 2022 to 2021: the 2022 body cut to the 2021 length with two flag
// bytes zeroed (yearExport.ts's symbolFor2021 and pluginFor2021)
fn cut_and_clear(body: &[u8], from: usize, to: usize, clear: usize) -> R<Option<Vec<u8>>> {
    if body.len() != from {
        return Ok(None);
    }
    let mut out = body[..to].to_vec();
    out[clear] = 0;
    out[clear + 1] = 0;
    Ok(Some(out))
}
fn symbol_for_2021(body: &[u8]) -> R<Option<Vec<u8>>> {
    cut_and_clear(body, 356, 266, 252)
}
fn plugin_for_2021(body: &[u8]) -> R<Option<Vec<u8>>> {
    cut_and_clear(body, 378, 280, 264)
}

// walls (68): yearExport.ts's wallFor2026, wallFor2025 and wallFor2023, and what they are measured on
const WALL_STYLE: usize = 0xa7;
const WALL_FLAGS: usize = WALL_STYLE + 9;
const WALL_SETTINGS: usize = WALL_FLAGS + 12;
/// the settings before their four lists, each a u16 count and 22 bytes a layer with 2 between two lists
const WALL_LISTS: usize = 557;
const WALL_LAYER: usize = 22;
const STYLE_TEXTS: usize = 10;
/// what a break holds after its name: a cap, and a half or a peak
const CAP_REST: usize = 587;
const HALF_REST: usize = 579;
/// three flags of a cap that a drawing saved for 2023 has at 0
const CAP_FLAGS: [usize; 3] = [0, 361, 542];

fn wall_for_2026(body: &[u8]) -> R<Option<Vec<u8>>> {
    if body.len() <= WALL_SETTINGS + 5 || !zeros(body, WALL_STYLE + 5, 8) || body[WALL_FLAGS + 4] != 1 || body[WALL_FLAGS + 5] != 1 || body[WALL_FLAGS + 6] != 0 {
        return Ok(None);
    }
    Ok(Some(without(&without(body, WALL_FLAGS + 6, 1)?, WALL_STYLE + 9, 4)?))
}
fn wall_for_2025(body: &[u8]) -> R<Option<Vec<u8>>> {
    if body.len() <= WALL_SETTINGS || body[WALL_FLAGS] != 1 || body[WALL_FLAGS + 1] != 1 {
        return Ok(None);
    }
    let mut out = body.to_vec();
    out[WALL_FLAGS..WALL_FLAGS + 2].fill(0);
    Ok(Some(out))
}

/// The length of a wall's settings at `at`, where its four lists agree on how many layers it has.
fn wall_settings(body: &[u8], at: usize) -> Option<usize> {
    let mut p = at + WALL_LISTS;
    if p + 2 > body.len() {
        return None;
    }
    let layers = u16_at(body, p);
    for list in 0..4 {
        if p + 2 > body.len() || u16_at(body, p) != layers {
            return None;
        }
        p += 2 + WALL_LAYER * layers as usize + if list < 3 { 2 } else { 0 };
    }
    (p <= body.len()).then(|| p - at)
}

/// A wall's body read past, and what is left of it: the runs between the names dropped, and the caps' flags in what they make.
struct WallCut<'a> {
    body: &'a [u8],
    out: Vec<u8>,
    from: usize,
    p: usize,
    cleared: Vec<usize>,
}
impl WallCut<'_> {
    /// Leaves out the `head` bytes at p and the text after them.
    fn drop_name(&mut self, head: usize) -> Option<()> {
        if !text_at(self.body, self.p + head) {
            return None;
        }
        self.out.extend_from_slice(&self.body[self.from..self.p]);
        self.p += head + 4 + u32_at(self.body, self.p + head) as usize;
        self.from = self.p;
        Some(())
    }
    fn run(&mut self) -> Option<()> {
        self.drop_name(2)?;
        self.p += wall_settings(self.body, self.p)?;
        self.drop_name(0)?;
        for _ in 0..STYLE_TEXTS {
            if !text_at(self.body, self.p) {
                return None;
            }
            self.p += 4 + u32_at(self.body, self.p) as usize;
        }
        if self.p + 2 > self.body.len() {
            return None;
        }
        let breaks = u16_at(self.body, self.p);
        self.p += 2;
        for _ in 0..breaks {
            if self.p + 24 > self.body.len() {
                return None;
            }
            let kind = self.body[self.p + 10];
            self.p += 20;
            self.drop_name(0)?;
            match kind {
                1 => self.p += wall_settings(self.body, self.p)? + 20,
                4 => {
                    // the run from the name's end starts where what is kept so far ends
                    for flag in CAP_FLAGS {
                        self.cleared.push(self.out.len() + flag);
                    }
                    self.p += CAP_REST;
                }
                2 | 3 => self.p += HALF_REST,
                _ => return None,
            }
        }
        if self.p != self.body.len() {
            return None;
        }
        self.out.extend_from_slice(&self.body[self.from..]);
        for &q in &self.cleared {
            self.out[q] = 0;
        }
        Some(())
    }
}
fn wall_for_2023(body: &[u8]) -> R<Option<Vec<u8>>> {
    if body.len() < WALL_SETTINGS + 2 || u16_at(body, WALL_SETTINGS) != 1 {
        return Ok(None);
    }
    let mut cut = WallCut { body, out: Vec::with_capacity(body.len()), from: 0, p: WALL_SETTINGS, cleared: Vec::new() };
    Ok(cut.run().map(|_| cut.out))
}

type Rule = fn(&[u8]) -> R<Option<Vec<u8>>>;

const STYLES: [u8; 3] = [102, 107, 127];

/// STEPS: the rule that takes a record of `ty` from the layout of year + 1 to `year`'s.
fn rule_of(year: i64, ty: u8) -> Option<Rule> {
    let style = STYLES.contains(&ty);
    match year {
        2026 => match ty {
            16 => Some(symbol_for_2026),
            68 => Some(wall_for_2026),
            86 => Some(plugin_for_2026),
            _ if style => Some(style_for_2026),
            _ => None,
        },
        2025 => match ty {
            16 => Some(symbol_for_2025),
            19 => Some(material_for_2025),
            31 => Some(layer_for_2025),
            43 => Some(view_for_2025),
            68 => Some(wall_for_2025),
            69 => Some(components_for_2025),
            86 => Some(plugin_for_2025),
            122 => Some(viewport_for_2025),
            _ if style => Some(style_for_2025),
            _ => None,
        },
        2024 => match ty {
            31 => Some(layer_for_2024),
            43 => Some(view_for_2024),
            122 => Some(viewport_for_2024),
            _ => None,
        },
        2023 => match ty {
            16 => Some(symbol_for_2023),
            68 => Some(wall_for_2023),
            86 => Some(plugin_for_2023),
            122 => Some(viewport_for_2023),
            _ if style => Some(style_for_2023),
            _ => None,
        },
        // 2022 has its own components (69), and the default wall, slab and roof styles
        2022 => match ty {
            69 => Some(components_for_2022),
            102 | 107 => Some(wall_for_2022),
            127 => Some(roof_for_2022),
            _ => None,
        },
        // 2021: symbol definitions, plug-in objects and the default wall style
        2021 => match ty {
            16 => Some(symbol_for_2021),
            86 => Some(plugin_for_2021),
            102 => Some(wall_for_2021),
            _ => None,
        },
        _ => None,
    }
}

/// UNDETERMINED: by the year a step leads to, the types whose step has no rule, and their names in the notes.
const UNDETERMINED: [(i64, &[(u8, &str)]); 3] = [
    (2022, &[(68, "wall"), (16, "symbol definition"), (86, "plug-in object"), (19, "material")]),
    (2021, &[(68, "wall"), (19, "material"), (107, "slab style"), (127, "wall style"), (43, "view settings")]),
    (
        2020,
        &[(3, "type 3 record"), (16, "symbol definition"), (31, "layer"), (43, "view settings"), (54, "symbol library"), (57, "class list"), (65, "type 65 record"), (69, "component list"), (78, "type 78 record"), (84, "solid"), (86, "plug-in object"), (122, "viewport")],
    ),
];

/// The name of `ty` when the step to `year` has no rule for it.
fn undetermined(year: i64, ty: u8) -> Option<&'static str> {
    UNDETERMINED.iter().find(|(y, _)| *y == year).and_then(|(_, types)| types.iter().find(|(t, _)| *t == ty)).map(|(_, name)| *name)
}

/// The first step (the highest year) from `from` down to `to` with no rule for `ty`.
fn first_undetermined(ty: u8, from: i64, to: i64) -> Option<(i64, &'static str)> {
    let mut year = from - 1;
    while year >= to {
        if let Some(name) = undetermined(year, ty) {
            return Some((year, name));
        }
        year -= 1;
    }
    None
}

/// YearReport: counts by type in the order first counted, and the plug-ins with flags.
#[derive(Default)]
pub struct Report {
    pub unfit: Vec<(u8, u32)>,
    pub undetermined: Vec<(u8, u32)>,
    pub flagged_plugins: u32,
}

fn bump(m: &mut Vec<(u8, u32)>, ty: u8) {
    match m.iter_mut().find(|(t, _)| *t == ty) {
        Some((_, n)) => *n += 1,
        None => m.push((ty, 1)),
    }
}

/// recordsForYear: records in the layout of year `from` as the layout of year `to`. A record changed is a new buffer;
/// one left is borrowed as it is.
pub fn records_for_year<'a>(records: &[std::borrow::Cow<'a, [u8]>], from: i64, to: i64, report: &mut Report) -> R<Vec<std::borrow::Cow<'a, [u8]>>> {
    for rec in records {
        let Some(ty) = rec.get(TYPE_AT).copied() else { continue };
        // counted once per record, however many of its steps have no rule
        if first_undetermined(ty, from, to).is_some() {
            bump(&mut report.undetermined, ty);
        }
    }
    let mut out: Vec<std::borrow::Cow<'a, [u8]>> = records.to_vec();
    let mut left = vec![false; out.len()];
    let mut year = from - 1;
    while year >= to {
        if matches!(year, 2021..=2026) {
            for (rec, left) in out.iter_mut().zip(left.iter_mut()) {
                let Some(&ty) = rec.get(TYPE_AT) else { continue };
                let Some(rule) = rule_of(year, ty) else { continue };
                // rec.subarray(HEAD): empty for a record shorter than its header (no rule takes an empty body)
                let body: &[u8] = rec.get(HEAD..).unwrap_or(&[]);
                let Some(made) = rule(body)? else {
                    // counted once, however many of its steps it doesn't fit
                    if !*left {
                        bump(&mut report.unfit, ty);
                    }
                    *left = true;
                    continue;
                };
                if year == 2025 && ty == 86 && plugin_flagged(body) {
                    report.flagged_plugins += 1;
                }
                let mut wide = Vec::with_capacity(HEAD + made.len());
                wide.extend_from_slice(&rec[..HEAD.min(rec.len())]);
                wide.resize(HEAD, 0);
                wide.extend_from_slice(&made);
                let size = wide.len() as u32;
                wide[0..4].copy_from_slice(&size.to_le_bytes());
                *rec = std::borrow::Cow::Owned(wide);
            }
        }
        year -= 1;
    }
    Ok(out)
}

/// cut: the record stream in records; a size that doesn't fit is the TypeScript's to throw for.
fn cut(raw: &[u8]) -> R<Vec<std::borrow::Cow<'_, [u8]>>> {
    let mut out = Vec::new();
    let mut p = 0usize;
    while p < raw.len() {
        let size = if p + 4 <= raw.len() { u32_at(raw, p) as usize } else { 0 };
        if size < HEAD || p + size > raw.len() {
            return Err(to_typescript("a record that doesn't fit the drawing is the TypeScript's to report"));
        }
        out.push(std::borrow::Cow::Borrowed(&raw[p..p + size]));
        p += size;
    }
    Ok(out)
}

/// "3 walls" / "1 wall".
fn counted(n: u32, word: &str) -> String {
    if n == 1 {
        format!("1 {word}")
    } else {
        format!("{n} {word}s")
    }
}

/// exportForYear for a drawing from a later year than `year`: the bytes and the notes.
pub fn export_for_year(bytes: &[u8], year_v: f64) -> R<(Vec<u8>, Vec<String>)> {
    let Some(year) = whole_year(year_v).filter(|y| EXPORT_YEARS.contains(y)) else {
        return Err(to_typescript("a year Rodeo doesn't write is the TypeScript's to refuse"));
    };
    let from_v = file_year(bytes).ok_or_else(|| to_typescript("a drawing that doesn't say its year is the TypeScript's to refuse"))?;
    if from_v > NEWEST || from_v <= year as f64 {
        return Err(to_typescript("a drawing with nothing to change, or too new, is the TypeScript's"));
    }
    let from = whole_year(from_v).ok_or_else(|| to_typescript("a year that is not whole"))?;
    let c = read_container(bytes).map_err(|_| to_typescript("a container the module does not read is the TypeScript's"))?;
    let Value::Obj(fields) = c else { return Err(to_typescript("a container that is not an object")) };
    let mut header: Option<Vec<u8>> = None;
    let mut raw: Option<Vec<u8>> = None;
    for (k, v) in fields {
        match (k.as_ref(), v) {
            ("header", Value::Bytes(b)) => header = Some(b),
            ("raw", Value::Bytes(b)) => raw = Some(b),
            _ => {}
        }
    }
    let (Some(header), Some(raw)) = (header, raw) else { return Err(to_typescript("a container without its header or records")) };
    let mut report = Report::default();
    let records = records_for_year(&cut(&raw)?, from, year, &mut report)?;
    let mut joined = Vec::with_capacity(records.iter().map(|r| r.len()).sum());
    for r in &records {
        joined.extend_from_slice(r);
    }
    drop(records);
    let mut notes = Vec::new();
    for (ty, n) in &report.undetermined {
        // the records stay in the layout of the year their first unknown step leads from: the drawing's own, or the year after
        let first = first_undetermined(*ty, from, year);
        let left = first.map(|(f, _)| f + 1).unwrap_or(from);
        let name = first.map(|(_, name)| name.to_string()).unwrap_or_else(|| format!("type {ty} record"));
        notes.push(format!("{} {} Vectorworks {left} layout, which Vectorworks {year} may not read", counted(*n, &name), if *n == 1 { "keeps its" } else { "keep their" }));
    }
    let unfit: u32 = report.unfit.iter().map(|(_, n)| n).sum();
    if unfit > 0 {
        let one = unfit == 1;
        notes.push(format!(
            "{} {} not laid out as Vectorworks {from} lays {} out and {}",
            counted(unfit, "record"),
            if one { "was" } else { "were" },
            if one { "it" } else { "them" },
            if one { "was left as it was" } else { "were left as they were" }
        ));
    }
    if report.flagged_plugins > 0 {
        let n = report.flagged_plugins;
        notes.push(format!(
            "{} had {} flags placed for Vectorworks 2025 and before by a rule that is not checked against Vectorworks",
            counted(n, "plug-in object"),
            if n == 1 { "its" } else { "their" }
        ));
    }
    let out = write_container(&header_for_year(&header, year), &joined)?;
    Ok((out, notes))
}

fn bytes_of(v: &Value) -> R<&[u8]> {
    v.as_bytes().ok_or_else(|| to_typescript("an input that is not bytes"))
}

fn pairs(m: &[(u8, u32)]) -> Value {
    Value::Arr(m.iter().map(|(t, n)| Value::Arr(vec![Value::Num(*t as f64), Value::Num(*n as f64)])).collect())
}

pub fn call(op: u32, input: &Value) -> R<Value> {
    match op {
        1140 => {
            let (bytes, notes) = export_for_year(bytes_of(input.at(0))?, input.at(1).as_f64().unwrap_or(f64::NAN))?;
            Ok(Obj::new().set("bytes", Value::Bytes(bytes)).set("notes", Value::Arr(notes.into_iter().map(Value::Str).collect())).into())
        }
        1141 => {
            let Value::Arr(items) = input.at(0) else { return Err(to_typescript("records that are not a list")) };
            let records: Vec<std::borrow::Cow<'_, [u8]>> = items.iter().map(|r| bytes_of(r).map(std::borrow::Cow::Borrowed)).collect::<R<_>>()?;
            let from = whole_year(input.at(1).as_f64().unwrap_or(f64::NAN)).ok_or_else(|| to_typescript("a year that is not whole"))?;
            let to = whole_year(input.at(2).as_f64().unwrap_or(f64::NAN)).ok_or_else(|| to_typescript("a year that is not whole"))?;
            let mut report = Report::default();
            let out = records_for_year(&records, from, to, &mut report)?;
            Ok(Obj::new()
                .set("records", Value::Arr(out.into_iter().map(|r| Value::Bytes(r.into_owned())).collect()))
                .set("unfit", pairs(&report.unfit))
                .set("undetermined", pairs(&report.undetermined))
                .set("flaggedPlugins", report.flagged_plugins as f64)
                .into())
        }
        1142 => Ok(match file_year(bytes_of(input.at(0))?) {
            Some(y) => Value::Num(y),
            None => Value::Null,
        }),
        1143 => Ok(match made_header(bytes_of(input.at(0))?) {
            Some(h) => Value::Bytes(h),
            None => Value::Null,
        }),
        1144 => {
            let year = whole_year(input.at(1).as_f64().unwrap_or(f64::NAN)).filter(|y| format_of(*y).is_some());
            let Some(year) = year else { return Err(to_typescript("a year with no format number")) };
            Ok(Value::Bytes(header_for_year(bytes_of(input.at(0))?, year)))
        }
        _ => Err(format!("no operation {op}")),
    }
}
