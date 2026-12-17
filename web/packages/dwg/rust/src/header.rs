//! The header section (read.ts's headerOf and readHeader, the string stream, headerVariablesOf and dwgHeaderOf) and the
//! R2007 handle stream (dwgR2007Handles.ts's r2007HeaderHandles), step for step.

use crate::bits::{Bits, Text};
use crate::bytes::{u32 as u32_at, R};
use crate::file::File;
use crate::header_items::HEADER_ITEMS;
use rodeo_format::wasm::is_to_typescript;
use std::borrow::Cow;
use std::collections::HashMap;

/// A header variable's value: a number, a text, or a point (read.ts's DwgHeaderValue).
#[derive(Clone, Debug, PartialEq)]
pub enum HV {
    Num(f64),
    Text(String),
    P2(f64, f64),
    P3(f64, f64, f64),
}

/// The header item names, each one's canonical row in HEADER_ITEMS (a name listed for several release ranges has one
/// slot: its first row). Built once per module, so a header's variables find their place without a table of their own.
struct ItemSlots {
    first: HashMap<&'static str, u32, crate::records::FxBuild>,
    /// each row's canonical row (the first row with its name), so a set by row needs no name lookup
    canon: Vec<u32>,
}

fn item_slots() -> &'static ItemSlots {
    static SLOTS: std::sync::OnceLock<ItemSlots> = std::sync::OnceLock::new();
    SLOTS.get_or_init(|| {
        let mut first: HashMap<&'static str, u32, crate::records::FxBuild> = HashMap::with_capacity_and_hasher(HEADER_ITEMS.len(), Default::default());
        for (row, (name, _, _, _)) in HEADER_ITEMS.iter().enumerate() {
            first.entry(*name).or_insert(row as u32);
        }
        let canon = HEADER_ITEMS.iter().map(|(name, _, _, _)| first[*name]).collect();
        ItemSlots { first, canon }
    })
}

const NO_SLOT: u32 = u32::MAX;

/// A Map of header variables: keys in the order they were first set, a key set again keeps its place. A name the header's
/// item list has is found by its canonical slot (`slot`, the list's position of each item, grown on first use); any other
/// name is searched for in the list (none of the reader's names is one). The list keeps the names as static texts.
#[derive(Clone, Debug, Default)]
pub struct Vars {
    pub list: Vec<(Cow<'static, str>, HV)>,
    slot: Vec<u32>,
}

impl Vars {
    /// Room for the header's variables (about 230 in a current release): no table regrows while the header is read.
    pub fn with_room() -> Vars {
        Vars { list: Vec::with_capacity(256), slot: vec![NO_SLOT; HEADER_ITEMS.len()] }
    }

    pub fn set<N: Into<Cow<'static, str>>>(&mut self, name: N, value: HV) {
        let name = name.into();
        match item_slots().first.get(&*name) {
            Some(&k) => {
                let k = k as usize;
                if self.slot.len() < HEADER_ITEMS.len() {
                    self.slot.resize(HEADER_ITEMS.len(), NO_SLOT);
                }
                let p = self.slot[k];
                if p != NO_SLOT {
                    self.list[p as usize].1 = value;
                } else {
                    self.slot[k] = self.list.len() as u32;
                    self.list.push((name, value));
                }
            }
            None => match self.list.iter().position(|(n, _)| *n == name) {
                Some(p) => self.list[p].1 = value,
                None => self.list.push((name, value)),
            },
        }
    }

    /// `set` for a name of HEADER_ITEMS, given its row there: the same place `set(name, value)` gives it, without the lookup.
    pub fn set_row(&mut self, row: usize, name: &'static str, value: HV) {
        let k = item_slots().canon[row] as usize;
        if self.slot.len() < HEADER_ITEMS.len() {
            self.slot.resize(HEADER_ITEMS.len(), NO_SLOT);
        }
        let p = self.slot[k];
        if p != NO_SLOT {
            self.list[p as usize].1 = value;
        } else {
            self.slot[k] = self.list.len() as u32;
            self.list.push((Cow::Borrowed(name), value));
        }
    }

    pub fn get(&self, name: &str) -> Option<&HV> {
        match item_slots().first.get(name) {
            Some(&k) => match self.slot.get(k as usize) {
                Some(&p) if p != NO_SLOT => Some(&self.list[p as usize].1),
                _ => None,
            },
            None => self.list.iter().find(|(n, _)| *n == name).map(|(_, v)| v),
        }
    }
}

/// read.ts's Header: $INSUNITS, $LTSCALE, every variable, where the reader stopped, and the section itself.
#[derive(Clone, Debug)]
pub struct Header {
    pub insunits: f64,
    pub ltscale: f64,
    pub variables: Vars,
    pub end_bit: f64,
    pub section: Vec<u8>,
}

/// The header items one release holds, in the order they are read (dwgHeader.ts's headerItemsFor).
pub fn header_items_for(v: u32) -> impl Iterator<Item = (&'static str, &'static str)> {
    HEADER_ITEMS
        .iter()
        .filter(move |(_, _, from, to)| v >= *from && v <= *to)
        .map(|(name, kind, _, _)| (*name, *kind))
}

/// header_items_for, with each item's row in HEADER_ITEMS (for `Vars::set_row`).
pub fn header_rows_for(v: u32) -> impl Iterator<Item = (usize, &'static str, &'static str)> {
    HEADER_ITEMS
        .iter()
        .enumerate()
        .filter(move |(_, (_, _, from, to))| v >= *from && v <= *to)
        .map(|(row, (name, kind, _, _))| (row, *name, *kind))
}

/// stringStream(buf, flagPos, f): the string stream of R2007 on, or None when the flag bit is clear.
pub fn string_stream(buf: &[u8], flag_pos: f64, v: u32, text: Text) -> Option<Bits<'_>> {
    let mut r = Bits::new(buf, flag_pos as i64, v, text);
    if r.bit() == 0 {
        return None;
    }
    let mut p = flag_pos - 16.0;
    r.pos = p as i64;
    let mut size = (r.rs() as i64) & 0xffff;
    if size & 0x8000 != 0 {
        p -= 16.0;
        r.pos = p as i64;
        size = (size & 0x7fff) + ((r.rs() as i64) & 0xffff) * 0x8000;
    }
    Some(Bits::new(buf, (p - size as f64) as i64, v, text))
}

/// The state readHeader keeps while it walks the header: the data stream, the string stream and the handles' cursor.
struct Reader<'a, 'o> {
    m: Bits<'a>,
    strings: Option<Bits<'a>>,
    late: bool,
    out: &'o mut Header,
    v: u32,

}

impl Reader<'_, '_> {
    /// text(): the data stream's text before R2007, the string stream's from it
    fn text(&mut self) -> R<String> {
        if self.late {
            match self.strings.as_mut() {
                Some(s) => s.tu(),
                None => Ok(String::new()),
            }
        } else {
            self.m.tv()
        }
    }

    /// CMC: an index, and from R2004 a flagged colour, a flag byte and a book name and a name.
    fn cmc(&mut self) -> R<f64> {
        let index = self.m.bs();
        if self.v < 1018 {
            return Ok(index);
        }
        let value = (self.m.bl() as i64) as u32;
        let named = self.m.byte();
        if named & 1 != 0 {
            self.text()?;
        }
        if named & 2 != 0 {
            self.text()?;
        }
        let kind = value >> 24;
        Ok(if kind == 0xc0 {
            256.0
        } else if kind == 0xc1 {
            0.0
        } else if kind == 0xc3 {
            (value & 0xff) as f64
        } else {
            index
        })
    }
}

/// headerOf(f, sec): the variables and where the reader stopped; what was read before a damaged item stands. A text in a
/// code page only the TypeScript decodes is handed over (Err), as readHeader's text is read by the TypeScript there.
pub fn header_of(f: &File, sec: &[u8]) -> R<Header> {
    let mut out = Header { insunits: 0.0, ltscale: 1.0, variables: Vars::with_room(), end_bit: 0.0, section: sec.to_vec() };
    if let Err(e) = read_header(f, sec, &mut out) {
        if is_to_typescript(&e) {
            return Err(e);
        }
    }
    Ok(out)
}

fn read_header(f: &File, sec: &[u8], out: &mut Header) -> R<()> {
    let v = f.v;
    let mut m = Bits::new(sec, 16 * 8, v, f.text);
    m.rl(); // the section's size
    if (v >= 1024 && f.maint > 3) || v >= 1032 {
        m.rl(); // an extra long before R2018's layout and from R2018
    }
    let late = v >= 1021;
    // from R2007 the first data item is the size of the data stream in bits, which places the string stream's flag bit
    let mut strings: Option<Bits> = None;
    let mut data_size_at: f64 = -1.0;
    if late {
        data_size_at = m.pos as f64;
        let bits = m.rl();
        strings = string_stream(sec, data_size_at + bits - 1.0, v, f.text);
    }
    let mut rd = Reader { m, strings, late, out, v };
    if v >= 1027 {
        let bll = rd.m.bll();
        rd.out.variables.set("REQUIREDVERSIONS", HV::Num(bll));
    }
    let mut cpsn_type: f64 = 0.0;
    for (row, name, kind) in header_rows_for(v) {
        // from R2007 the text and handles are in streams of their own; HANDSEED is the one handle in the data stream
        let in_data = !late || name == "HANDSEED";
        match kind {
            "B" => {
                let x = rd.m.bit() as f64;
                rd.out.variables.set_row(row, name, HV::Num(x));
            }
            "BS" => {
                let n = rd.m.bs();
                if name == "CEPSNTYPE" {
                    cpsn_type = n;
                }
                rd.out.variables.set_row(row, name, HV::Num(n));
            }
            "BL" => {
                let x = rd.m.bl();
                rd.out.variables.set_row(row, name, HV::Num(x));
            }
            "BD" => {
                let x = rd.m.bd();
                rd.out.variables.set_row(row, name, HV::Num(x));
            }
            "RC" => {
                let x = rd.m.byte() as f64;
                rd.out.variables.set_row(row, name, HV::Num(x));
            }
            "3BD" => {
                let p = rd.m.bd3();
                rd.out.variables.set_row(row, name, HV::P3(p.x, p.y, p.z));
            }
            "2RD" => {
                let (x, y) = rd.m.rd2();
                rd.out.variables.set_row(row, name, HV::P2(x, y));
            }
            "TV" | "T" => {
                let s = rd.text()?;
                rd.out.variables.set_row(row, name, HV::Text(s));
            }
            "H" => {
                // CPSNID is there only when CEPSNTYPE is 3
                if name == "CPSNID_IF_CEPSNTYPE_3" {
                    if cpsn_type == 3.0 && in_data {
                        let h = rd.m.handle(0.0)?;
                        rd.out.variables.set("CPSNID", HV::Num(h));
                    }
                } else if in_data {
                    let h = rd.m.handle(0.0)?;
                    rd.out.variables.set_row(row, name, HV::Num(h));
                }
            }
            "CMC" => {
                let x = rd.cmc()?;
                rd.out.variables.set_row(row, name, HV::Num(x));
            }
            _ => {}
        }
    }
    // from R2007 the object handles are in a stream of their own after the data stream; a damaged stream leaves them
    // out, as the data stream's reading left them out before
    if late {
        if let Ok(hs) = r2007_header_handles(sec, Some(cpsn_type), v, data_size_at) {
            for (name, value) in hs.handles {
                rd.out.variables.set(name, HV::Num(value));
            }
        }
    }
    let out = rd.out;
    let pos = rd.m.pos;
    if let Some(HV::Num(insunits)) = out.variables.get("INSUNITS") {
        if *insunits >= 0.0 && *insunits <= 24.0 {
            out.insunits = *insunits;
        }
    }
    out.end_bit = pos as f64;
    if let Some(HV::Num(ltscale)) = out.variables.get("LTSCALE") {
        if *ltscale > 0.0 && ltscale.is_finite() {
            out.ltscale = *ltscale;
        }
    }
    Ok(())
}

/// The handle variables of a header section from R2007 on (dwgR2007Handles.ts): each by name, and where the stream
/// starts and ends and how many handles were relative.
pub struct HeaderHandles {
    pub handles: Vec<(String, f64)>,
    pub start: f64,
    pub end: f64,
    pub relative: u32,
}

/// The plain bit reader over the header section, MSB first (dwgR2007Handles.ts's HandleBits).
struct HandleBits<'a> {
    buf: &'a [u8],
    pos: i64,
}

impl HandleBits<'_> {
    fn bit(&mut self) -> R<u32> {
        let p = self.pos;
        self.pos += 1;
        let idx = crate::bits::byte_index(p);
        if idx >= self.buf.len() as i64 {
            return Err("the handle stream runs past the header".to_string());
        }
        // a negative index reads undefined, which is 0 in the bit operations
        let v = if idx < 0 { 0 } else { self.buf[idx as usize] as u32 };
        Ok((v >> (7 - (p & 7))) & 1)
    }

    fn byte(&mut self) -> R<u32> {
        let mut v: u32 = 0;
        for _ in 0..8 {
            v = v * 2 + self.bit()?;
        }
        Ok(v)
    }

    /// RL, little endian, unsigned, for the data stream's size in bits
    fn rl(&mut self) -> R<f64> {
        let mut v = 0.0;
        for k in 0..4 {
            v += self.byte()? as f64 * 256f64.powi(k);
        }
        Ok(v)
    }
}

/// r2007HeaderHandles(sec, cepsnType, version, dataSizeBit). `cepsn` is CEPSNTYPE (None when the TypeScript passes
/// undefined, which is never the case in the reader). Throws (Err) when the stream runs past the section.
pub fn r2007_header_handles(sec: &[u8], cepsn: Option<f64>, version: u32, data_size_bit: f64) -> R<HeaderHandles> {
    let mut r = HandleBits { buf: sec, pos: data_size_bit as i64 };
    let data_bits = r.rl()?;
    // the string stream's flag is the data stream's last bit, and the handles begin on the bit after it
    let start = data_size_bit + data_bits;
    let mut s = HandleBits { buf: sec, pos: start as i64 };
    let mut handles: Vec<(String, f64)> = Vec::new();
    let mut relative = 0u32;
    for (name, kind) in header_items_for(version) {
        if kind != "H" || name == "HANDSEED" {
            continue;
        }
        if name == "CPSNID_IF_CEPSNTYPE_3" && cepsn != Some(3.0) {
            continue;
        }
        let form = s.byte()?;
        let code = form >> 4;
        let mut n = 0.0f64;
        for _ in 0..(form & 0x0f) {
            n = n * 256.0 + s.byte()? as f64;
        }
        if code > 5 {
            if code != 6 && code != 8 && code != 0xa && code != 0xc {
                return Err(format!("a header handle ({name}) has an unknown code {code}"));
            }
            relative += 1;
            continue;
        }
        let key = if name == "CPSNID_IF_CEPSNTYPE_3" { "CPSNID".to_string() } else { name.to_string() };
        if let Some(e) = handles.iter_mut().find(|(k, _)| *k == key) {
            e.1 = n;
        } else {
            handles.push((key, n));
        }
    }
    Ok(HeaderHandles { handles, start, end: s.pos as f64, relative })
}

/// headerVariablesOf(v, sec, maint): the variables and where the reader stopped, for a header section of its own
/// (read with windows-1252 text, as dwgHeaderOf's file has it).
pub fn header_variables_of(v: u32, sec: &[u8], maint: u32) -> R<Header> {
    let f = File { bytes: &[], v, maint, text: Text::Win1252 };
    header_of(&f, sec)
}

/// Reads one u32 from a section (for tests and probes): the same bytes as the reader's.
pub fn read_u32(b: &[u8], p: i64) -> u32 {
    u32_at(b, p)
}
