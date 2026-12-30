//! Vectorworks 2013 bodies of the document's own records (name table, classes, layers, fonts and the like) as their 2018+
//! bodies, step for step from ../../src/legacyDoc.ts. legacy.rs calls doc_body for every 2013 record but terminators.
//! Reads and writes are checked (legacy.rs): anything the TypeScript would read past a body's end is handed over.

use crate::legacy::{enc16, f64_at, i16_at, mac_roman, put, put_f64, put_i16, put_u16, put_u32, put_u8, sub, sub_from, u16_at, u32_at, u8_at, units_of, zeros, Conv, Js, R};

/// where the 2013 body starts in its record, and the 2018+ body in its own
const OLD: usize = 0x28;
const NEW: usize = 0x50;

/// a 2013 record offset as its body offset
fn o(x: usize) -> usize {
    x - OLD
}

/// a 2018+ record offset as its body offset
fn w(x: usize) -> usize {
    x - NEW
}

/// `newBody(size)`: a 2018+ body for a record of `size` bytes in all, zeroed.
fn new_body(size: usize) -> R<Vec<u8>> {
    zeros(size as i64 - NEW as i64)
}

/// putText: the UTF-16 string `s` written at `at` as a u32 byte length and its bytes; returns the offset after it.
fn put_text(out: &mut [u8], at: usize, s: &[u16]) -> R<usize> {
    let bytes = enc16(s);
    put_u32(out, at, bytes.len() as u32)?;
    put(out, at + 4, &bytes)?;
    Ok(at + 4 + bytes.len())
}

// ---- name table (55) -----------------------------------------------------------------------------

/// The 2013 name table's count at body +0x08 and its entries from +0x50 (record +0x30 and +0x78).
const NT_COUNT: usize = 0x08;
const NT_FIRST: usize = 0x50;
/// The most bytes an entry's variable block holds (see nameEntries).
const NT_MAX_BLOCK: i64 = 64;
/// an entry when the table is laid out whole: a u32 index, then a 64-byte slot
const NT_ENTRY: usize = 68;

struct NameStart {
    at: usize,
    index: u32,
    end: usize,
}

/// The 2013 name table's entries, read exactly (legacyDoc.ts nameEntries): the one run of entry starts that begins at
/// +0x50, holds exactly the count, and runs to the end of the body; or the whole 68-byte entries when the body is that
/// size. Errors as the TypeScript's `throw new Error`.
pub fn name_entries(body: &[u8]) -> R<Vec<(u32, Js)>> {
    let count = u32_at(body, NT_COUNT)?;
    if count > 0 && body.len() as u64 == NT_FIRST as u64 + NT_ENTRY as u64 * count as u64 {
        if let Some(whole) = whole_entries(body, count as usize)? {
            return Ok(whole);
        }
    }
    let mut starts: Vec<NameStart> = Vec::new();
    let mut q = NT_FIRST;
    while q + 5 <= body.len() {
        let index = u32_at(body, q)?;
        let len = body[q + 4] as usize;
        if !(index < 1 || index > 0xffff || len < 1 || q + 5 + len > body.len()) {
            let printable = (0..len).all(|k| {
                let c = body[q + 5 + k];
                c >= 0x80 || (0x20..0x7f).contains(&c)
            });
            if printable {
                starts.push(NameStart { at: q, index, end: q + 5 + len });
            }
        }
        q += 1;
    }
    if count == 0 {
        return Ok(Vec::new());
    }
    let count = count as usize;
    if count > starts.len() {
        return Err(format!("the name table has {count} entries, but only {} entry starts", starts.len()));
    }
    let gap_ok = |gap: i64| gap >= 0 && gap <= NT_MAX_BLOCK;
    let succ: Vec<Vec<usize>> = (0..starts.len())
        .map(|i| {
            let s = &starts[i];
            let mut out = Vec::new();
            let mut j = i + 1;
            while j < starts.len() && (starts[j].at as i64 - s.end as i64) <= NT_MAX_BLOCK {
                if gap_ok(starts[j].at as i64 - s.end as i64) {
                    out.push(j);
                }
                j += 1;
            }
            out
        })
        .collect();
    // levels[k - 1][i]: the number of ways to read k entries from start i to the end of the body, capped at 2
    let first0: Vec<u8> = starts.iter().map(|s| if gap_ok(body.len() as i64 - s.end as i64) { 1 } else { 0 }).collect();
    let mut levels: Vec<Vec<u8>> = vec![first0];
    for k in 2..=count {
        let prev = &levels[k - 2];
        let next: Vec<u8> = (0..starts.len())
            .map(|i| {
                let w: u32 = succ[i].iter().map(|&j| prev[j] as u32).sum();
                w.min(2) as u8
            })
            .collect();
        levels.push(next);
    }
    let first = starts.iter().position(|s| s.at == NT_FIRST);
    let total = match first {
        None => 0,
        Some(f) => levels[count - 1][f],
    };
    if total == 0 {
        return Err(format!("the name table does not read as {count} entries"));
    }
    if total > 1 {
        return Err(format!("the name table reads as more than one run of {count} entries"));
    }
    let mut out: Vec<(u32, Js)> = Vec::new();
    let mut i = first.unwrap_or(0);
    let mut k = count;
    while k >= 1 {
        let s = &starts[i];
        out.push((s.index, mac_roman(sub(body, s.at + 5, s.end))));
        if k == 1 {
            break;
        }
        i = *succ[i].iter().find(|&&j| levels[k - 2][j] > 0).ok_or_else(|| "the name table does not read as entries".to_string())?;
        k -= 1;
    }
    Ok(out)
}

/// The entries of a table of `count` 68-byte entries, or None when one doesn't read as an index and a name.
fn whole_entries(body: &[u8], count: usize) -> R<Option<Vec<(u32, Js)>>> {
    let mut out = Vec::with_capacity(count.min(body.len() / NT_ENTRY + 1));
    for k in 0..count {
        let at = NT_FIRST + NT_ENTRY * k;
        let index = u32_at(body, at)?;
        let len = u8_at(body, at + 4)? as usize;
        if index < 1 || index > 0xffff || len < 1 || len > NT_ENTRY - 5 {
            return Ok(None);
        }
        out.push((index, mac_roman(sub(body, at + 5, at + 5 + len))));
    }
    Ok(Some(out))
}

/// nameTableBody: a 2013 name table's body as the 2018+ one: the same first 8 bytes, the count, then each entry as a
/// u32 index, a u32 byte length and UTF-16.
pub fn name_table_body(body: &[u8]) -> R<Vec<u8>> {
    let entries = name_entries(body)?;
    let mut size = 0x0c;
    for (_, name) in &entries {
        size += 8 + 2 * name.len();
    }
    let mut out = zeros(size as i64)?;
    put(&mut out, 0, sub(body, 0, 8))?;
    put_u32(&mut out, 8, entries.len() as u32)?;
    let mut at = 0x0c;
    for (index, name) in &entries {
        put_u32(&mut out, at, *index)?;
        let bytes = enc16(name);
        put_u32(&mut out, at + 4, bytes.len() as u32)?;
        put(&mut out, at + 8, &bytes)?;
        at += 8 + bytes.len();
    }
    Ok(out)
}

// ---- classes (94) and the class list (57) --------------------------------------------------------

/// a 2018+ class record is 188 bytes (its text style at +0xb8 ends it)
const CLASS_SIZE: usize = 0xbc;

fn class_body(old: &[u8]) -> R<Vec<u8>> {
    let mut out = new_body(CLASS_SIZE)?;
    put_u16(&mut out, w(0x52), u16_at(old, o(0x2a))?)?; // fill foreground
    put_u16(&mut out, w(0x54), u16_at(old, o(0x2c))?)?; // fill background
    put_u16(&mut out, w(0x56), u16_at(old, o(0x2e))?)?; // pen foreground
    put_u16(&mut out, w(0x58), u16_at(old, o(0x30))?)?; // pen background
    put_u32(&mut out, w(0x5a), u32_at(old, o(0x32))?)?; // line style (i32)
    put_u8(&mut out, w(0x5e), u8_at(old, o(0x36))?)?; // line weight, mils
    put_u16(&mut out, w(0x60), u8_at(old, o(0x38))? as u16)?; // fill pattern (a u8 in 2013, an i16 here)
    put_u8(&mut out, w(0x65), u8_at(old, o(0x3d))?)?; // fill opacity
    put_u8(&mut out, w(0x66), u8_at(old, o(0x3e))?)?; // pen opacity
    put(&mut out, w(0x68), sub(old, o(0x40), o(0x40) + 10))?; // start line marker
    put(&mut out, w(0x72), sub(old, o(0x4a), o(0x4a) + 10))?; // end line marker
    put_i16(&mut out, w(0xb6), i16_at(old, o(0x6e))?)?; // visibility
    Ok(out)
}

/// The class list (57): a zeroed list record as blank.ts makes one.
fn class_list_body() -> R<Vec<u8>> {
    new_body(0x9c)
}

// ---- layers (31) ---------------------------------------------------------------------------------

fn layer_body(old: &[u8]) -> R<Vec<u8>> {
    let kind = u8_at(old, o(0x236))?;
    let name_len = u8_at(old, o(0x9c))? as usize;
    let mut name = mac_roman(sub(old, o(0x9c) + 1, o(0x9c) + 1 + name_len));
    if name.is_empty() {
        name = units_of(if kind == 2 { "Sheet" } else { "Design Layer" });
    }
    let (title_len, title) = if kind == 2 {
        let tl = u8_at(old, o(0x27c))? as usize;
        (tl, mac_roman(sub(old, o(0x27c) + 1, o(0x27c) + 1 + tl)))
    } else {
        (0, Vec::new())
    };
    let _ = title_len;
    let name_bytes = enc16(&name).len();
    let title_bytes = enc16(&title).len();
    // the layer's fixed part (to +0x292), then the name, the title and a 0 trailer
    let size = 0x292 + 4 + name_bytes + 4 + title_bytes + 4;
    let mut out = new_body(size)?;
    put_i16(&mut out, w(0xd8), i16_at(old, o(0xdc))?)?;
    put_u16(&mut out, w(0xf4), u16_at(old, o(0xf8))?)?;
    put_f64(&mut out, w(0xf8), f64_at(old, o(0xfc))?)?;
    for k in 0..9 {
        put_f64(&mut out, w(0x168) + 8 * k, f64_at(old, o(0x16c) + 8 * k)?)?;
    }
    for k in 0..3 {
        put_f64(&mut out, w(0x1b0) + 8 * k, f64_at(old, o(0x1b4) + 8 * k)?)?;
    }
    put_u8(&mut out, w(0x1c8), u8_at(old, o(0x1cc))?)?;
    put_u8(&mut out, w(0x1ca), u8_at(old, o(0x1ce))?)?;
    for k in 0..2 {
        put_f64(&mut out, w(0x1cc) + 8 * k, f64_at(old, o(0x1d0) + 8 * k)?)?;
    }
    put_f64(&mut out, w(0x1fc), f64_at(old, o(0x200))?)?;
    put_u8(&mut out, w(0x23c), kind)?;
    put_f64(&mut out, w(0x246), f64_at(old, o(0x240))?)?;
    put_f64(&mut out, w(0x24e), f64_at(old, o(0x248))?)?;
    let at = put_text(&mut out, w(0x292), &name)?;
    put_text(&mut out, at, &title)?;
    Ok(out)
}

// ---- font list (74) ------------------------------------------------------------------------------

/// 2013 font entries are 262 bytes (u16 0, u16 id, u8 length, 8-bit name); 2018+ entries 518 (fonts.ts).
const FONT_OLD: usize = 262;
const FONT_NEW: usize = 518;

fn font_body(old: &[u8]) -> R<Vec<u8>> {
    let n = u16_at(old, 0)? as usize;
    let mut out = zeros(2 + FONT_NEW as i64 * n as i64)?;
    put_u16(&mut out, 0, n as u16)?;
    for i in 0..n {
        let src = 2 + FONT_OLD * i;
        let dst = 2 + FONT_NEW * i;
        let len = (u8_at(old, src + 4)? as usize).min(254);
        put_u16(&mut out, dst + 2, u16_at(old, src + 2)?)?;
        let bytes = enc16(&mac_roman(sub(old, src + 5, src + 5 + len)));
        put(&mut out, dst + 4, &bytes)?;
        put_u8(&mut out, dst + 516, 1)?;
    }
    Ok(out)
}

// ---- record formats (47) -------------------------------------------------------------------------

/// 2013 field entries are 70 bytes; 2018+ are 136. The head is 0x10 bytes in 2018+ and 0x0c in 2013.
const FIELD_OLD: usize = 70;
const FIELD_NEW: usize = 136;
const FIELDS_OLD: usize = 0x0c;
const FIELDS_NEW: usize = 0x10;

fn format_body(old: &[u8]) -> R<Vec<u8>> {
    // as many fields as the body holds, whatever its count says
    let fit = (old.len() as i64 - FIELDS_OLD as i64).div_euclid(FIELD_OLD as i64).max(0);
    let n = (u16_at(old, 0)? as i64).min(fit) as usize;
    let mut out = zeros(FIELDS_NEW as i64 + FIELD_NEW as i64 * n as i64)?;
    put_u16(&mut out, 0, n as u16)?;
    put_u16(&mut out, 8, u16_at(old, 0x30 - OLD)?)?; // 1 for a plug-in's parameters, 0 for a data record
    put_u16(&mut out, 0x0a, u16_at(old, 0x32 - OLD)?)?; // flags
    for i in 0..n {
        let src = FIELDS_OLD + FIELD_OLD * i;
        let dst = FIELDS_NEW + FIELD_NEW * i;
        put_u16(&mut out, dst, u16_at(old, src)?)?;
        put_u16(&mut out, dst + 2, u16_at(old, src + 2)?)?;
        put_u16(&mut out, dst + 6, u16_at(old, src + 4)?)?;
        let len = (u8_at(old, src + 6)? as usize).min(63);
        let bytes = enc16(&mac_roman(sub(old, src + 7, src + 7 + len)));
        put(&mut out, dst + 8, &bytes)?;
    }
    Ok(out)
}

// ---- the dispatcher ------------------------------------------------------------------------------

/// The 2018+ body (from +0x50) for a 2013 record of type `typ` whose body (from +0x28) is `body`.
pub fn doc_body(typ: u8, body: &[u8]) -> R<Conv> {
    Ok(match typ {
        55 => Conv::Bytes(name_table_body(body)?),
        94 => Conv::Bytes(class_body(body)?),
        57 => Conv::Bytes(class_list_body()?),
        31 => Conv::Bytes(layer_body(body)?),
        80 => Conv::Bytes(sub(body, 0, 1536).to_vec()),
        74 => Conv::Bytes(font_body(body)?),
        47 => Conv::Bytes(format_body(body)?),
        33 | 48 => Conv::Null,
        _ => Conv::Undefined,
    })
}

#[allow(dead_code)]
fn unused_sub_from(b: &[u8]) -> &[u8] {
    sub_from(b, 0)
}
