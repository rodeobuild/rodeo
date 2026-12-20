//! ../src/tekla-container.ts in Rust: the container of a .db1 (its "Xsteel" header, its tables split at each
//! delimiter, each table's descriptors and records), step for step, with the same refusals and messages.

use rodeo_codecs::gzip::gunzip;
use rodeo_format::{Obj, Value};

const END: [u8; 4] = [0x66, 0xc0, 0xce, 0xdb];
const FOOT: [u8; 4] = [0x4f, 0x61, 0xbc, 0x00];

/// One table: its place, tuple size, descriptors, row counts and the tuple bytes of each visible record.
pub struct Table<'a> {
    pub index: usize,
    pub tuple: u64,
    pub desc: Vec<u32>,
    pub rows: u64,
    pub visible: u64,
    pub records: Vec<&'a [u8]>,
}

pub struct Container<'a> {
    pub product: String,
    pub format: String,
    pub uuid: String,
    pub tables: Vec<Table<'a>>,
}

fn u32_at(b: &[u8], at: usize) -> u32 {
    u32::from_le_bytes([b[at], b[at + 1], b[at + 2], b[at + 3]])
}

/// `endsWith(b, magic, at)`: whether the magic bytes are at `at` (false when that is before the start or past the end).
fn ends_with(b: &[u8], magic: &[u8], at: isize) -> bool {
    if at < 0 {
        return false;
    }
    let at = at as usize;
    if at + magic.len() > b.len() {
        return false;
    }
    b[at..at + magic.len()] == *magic
}

fn index_of_magic(b: &[u8], magic: &[u8], from: usize) -> Option<usize> {
    let mut i = from;
    while i + magic.len() <= b.len() {
        if b[i] == magic[0] && ends_with(b, magic, i as isize) {
            return Some(i);
        }
        i += 1;
    }
    None
}

struct Head {
    product: String,
    format: String,
    uuid: String,
}

/// The global header: "Xsteel", a kind byte in 0x80 to 0x8F, a space, the format (digits and dots), then optionally a space and a UUID.
fn read_header(b: &[u8]) -> Result<Head, String> {
    let product = rodeo_format::js::latin1(&b[..b.len().min(6)]);
    if product != "Xsteel" || b.len() < 16 {
        return Err("the file does not start with the Xsteel header".into());
    }
    let kind = b[6];
    if !(0x80..=0x8f).contains(&kind) || b[7] != 0x20 {
        return Err("the Xsteel kind marker is not one Tekla writes".into());
    }
    let mut at = 8;
    let mut dots = 0;
    while at < b.len() && (b[at].is_ascii_digit() || b[at] == 0x2e) {
        if b[at] == 0x2e {
            dots += 1;
        }
        at += 1;
    }
    if dots != 1 || at == 8 {
        return Err("the Xsteel internal format is not a version number".into());
    }
    let format = rodeo_format::js::latin1(&b[8..at]);
    let mut uuid = String::new();
    if b.get(at) == Some(&0x20) && at + 37 <= b.len() {
        let cand = &b[at + 1..at + 37];
        if is_uuid(cand) {
            uuid = rodeo_format::js::latin1(cand);
        }
    }
    Ok(Head { product, format, uuid })
}

/// /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i over 36 bytes.
fn is_uuid(c: &[u8]) -> bool {
    c.len() == 36
        && c.iter().enumerate().all(|(i, &ch)| match i {
            8 | 13 | 18 | 23 => ch == b'-',
            _ => ch.is_ascii_hexdigit(),
        })
}

/// One table section: from the byte after the previous delimiter to the one after its own.
fn read_section(s: &[u8], index: usize, footer: usize) -> Option<Table<'_>> {
    if s.len() < footer + 8 {
        return None;
    }
    let tuple = u32_at(s, 0) as u64;
    let fields = u32_at(s, 4) as u64;
    let header = 8 + 4 * fields;
    let record_size = 1 + tuple + 8;
    let content_end = (s.len() - footer) as u64;
    if header > content_end || record_size == 0 || fields > 1_000_000 {
        return None;
    }
    let body = content_end - header;
    if body % record_size != 0 {
        return None;
    }
    let mut desc: Vec<u32> = Vec::new();
    for i in 0..fields as usize {
        desc.push(u32_at(s, 8 + 4 * i));
    }
    if desc.iter().any(|&d| d > 255) {
        return None;
    }
    let rows = body / record_size;
    let mut records: Vec<&[u8]> = Vec::new();
    let mut visible = 0u64;
    for r in 0..rows {
        let at = (header + r * record_size) as usize;
        if s[at] & 0x08 == 0 {
            visible += 1;
            records.push(&s[at + 1..at + 1 + tuple as usize]);
        }
    }
    Some(Table { index, tuple, desc, rows, visible, records })
}

/// The 8.95-era table: a 13-, 9- or 5-byte footer, each tried in turn, as the SDK does.
fn read_delimited(s: &[u8], index: usize) -> Option<Table<'_>> {
    let n = s.len();
    let mut candidates: Vec<usize> = Vec::new();
    if n >= 13 && s[n - 13] == 0 && ends_with(s, &FOOT, n as isize - 12) && ends_with(s, &END, n as isize - 4) {
        candidates.push(13);
    }
    if n >= 9 && s[n - 9] == 0 && ends_with(s, &END, n as isize - 4) {
        candidates.push(9);
    }
    if n >= 5 && s[n - 5] == 0 && ends_with(s, &END, n as isize - 4) {
        candidates.push(5);
    }
    for size in candidates {
        if let Some(t) = read_section(s, index, size) {
            return Some(t);
        }
    }
    None
}

/// The gzip-inflated payload when the file is gzip-wrapped, else None (the file's own bytes are the payload).
pub fn inflated(bytes: &[u8]) -> Result<Option<Vec<u8>>, String> {
    if bytes.len() >= 2 && bytes[0] == 0x1f && bytes[1] == 0x8b {
        Ok(Some(gunzip(bytes)?))
    } else {
        Ok(None)
    }
}

/// readTeklaContainer on the payload (already inflated when the file was gzip-wrapped; see `inflated`).
pub fn read_container(raw: &[u8]) -> Result<Container<'_>, String> {
    let head = read_header(raw)?;
    let mut cuts: Vec<usize> = Vec::new();
    let mut at = index_of_magic(raw, &END, 0);
    while let Some(i) = at {
        cuts.push(i + 4);
        at = index_of_magic(raw, &END, i + 4);
    }
    if cuts.len() < 2 {
        return Err("the Tekla database has no table delimiters".into());
    }
    let mut tables: Vec<Table> = Vec::new();
    for i in 1..cuts.len() {
        let s = &raw[cuts[i - 1]..cuts[i]];
        let t = match read_delimited(s, tables.len()) {
            Some(t) => t,
            None => return Err(format!("table {} of the Tekla database has an unknown layout", tables.len())),
        };
        tables.push(t);
    }
    let trailing = &raw[cuts[cuts.len() - 1]..];
    let n = trailing.len();
    if n >= 5 && trailing[n - 5] == 0 && ends_with(trailing, &FOOT, n as isize - 4) {
        let t = match read_section(trailing, tables.len(), 5) {
            Some(t) => t,
            None => return Err("the last Tekla table has an unknown layout".into()),
        };
        tables.push(t);
    } else {
        return Err("the Tekla database's last table has an unknown footer".into());
    }
    Ok(Container { product: head.product, format: head.format, uuid: head.uuid, tables })
}

/// The container as the TypeScript object: { product, format, uuid, tables: [{ index, tuple, desc, rows, visible, records }] }.
pub fn container_value(c: &Container) -> Value {
    let tables: Vec<Value> = c
        .tables
        .iter()
        .map(|t| {
            Obj::new()
                .set("index", t.index)
                .set("tuple", t.tuple as f64)
                .set("desc", Value::Nums(t.desc.iter().map(|&d| d as f64).collect()))
                .set("rows", t.rows as f64)
                .set("visible", t.visible as f64)
                .set("records", Value::Arr(t.records.iter().map(|r| Value::Bytes(r.to_vec())).collect()))
                .into()
        })
        .collect();
    Obj::new().set("product", c.product.as_str()).set("format", c.format.as_str()).set("uuid", c.uuid.as_str()).set("tables", Value::Arr(tables)).into()
}
