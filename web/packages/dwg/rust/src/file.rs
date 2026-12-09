//! The file and its sections (read.ts: fileOf, sectionsOf, sections15, sections18, sections21, systemPage, systemPage21,
//! deinterleave, alignTo8) and the two decompressors (decompress18, copyPiece, decompress21), step for step.

use crate::bytes::{at, i32, latin1, u32, u64, utf16, R};
use crate::bits::Text;
use rodeo_format::js;
use rodeo_format::wasm::to_typescript;
use std::borrow::Cow;

/// A section, or a page, larger than this is given to the TypeScript (the module's memory is 4 GB at most)
pub const MAX_BUFFER: f64 = 2147483648.0;

/// The sections the reader asks for by name (read.ts's WANTED)
pub const WANTED: &[&str] = &[
    "AcDb:Header",
    "AcDb:Classes",
    "AcDb:Handles",
    "AcDb:AcDbObjects",
    "AcDb:AcDsPrototype_1b",
    "AcDb:SummaryInfo",
    "AcDb:Preview",
    "AcDb:AppInfo",
    "AcDb:AuxHeader",
    "AcDb:AppInfoHistory",
    "AcDb:RevHistory",
    "AcDb:Template",
    "AcDb:FileDepList",
    "AcDb:ObjFreeSpace",
    "AcDb:XrefManifest",
];

/// The code pages the drawing names (read.ts's CODE_PAGES): the label TextDecoder takes, by the page number.
pub const CODE_PAGES: &[&str] = &[
    "windows-1252", "windows-1252", "iso-8859-1", "iso-8859-2", "iso-8859-3", "iso-8859-4", "iso-8859-5",
    "iso-8859-6", "iso-8859-7", "iso-8859-8", "iso-8859-9", "ibm437", "ibm850", "ibm852", "ibm855", "ibm857",
    "ibm860", "ibm861", "ibm863", "ibm864", "ibm865", "ibm869", "shift_jis", "macintosh", "big5", "euc-kr",
    "johab", "ibm866", "windows-1250", "windows-1251", "windows-1252", "gbk", "windows-1253", "windows-1254",
    "windows-1255", "windows-1256", "windows-1257", "windows-874", "shift_jis", "gbk", "euc-kr", "big5",
    "johab", "utf-16le", "windows-1258",
];

/// What `new TextDecoder(label)` gives in JavaScript for a code page's label, where the label has no decoder of
/// its own (not a WHATWG label) the TypeScript falls back to windows-1252. windows-1252 and its aliases read the same
/// here; the other WHATWG encodings are the engine's.
pub fn text_of_label(label: &str) -> Text {
    match label {
        "windows-1252" | "iso-8859-1" => Text::Win1252,
        "iso-8859-2" | "iso-8859-3" | "iso-8859-4" | "iso-8859-5" | "iso-8859-6" | "iso-8859-7" | "iso-8859-8"
        | "iso-8859-9" | "shift_jis" | "macintosh" | "big5" | "euc-kr" | "ibm866" | "windows-1250" | "windows-1251"
        | "windows-1253" | "windows-1254" | "windows-1255" | "windows-1256" | "windows-1257" | "windows-1258"
        | "gbk" | "windows-874" | "utf-16le" => Text::Engine,
        _ => Text::Win1252,
    }
}

/// The file: its bytes, the release's number (1012 for AC1012), the maintenance byte and how its text decodes.
pub struct File<'a> {
    pub bytes: &'a [u8],
    pub v: u32,
    pub maint: u32,
    pub text: Text,
}

/// fileOf(bytes, code): the file's release, or the message the TypeScript throws for a file it cannot read.
pub fn file_of<'a>(bytes: &'a [u8], code: &str) -> R<File<'a>> {
    if let Some(release) = older_release(code) {
        return Err(format!(
            "it is an AutoCAD {release} drawing ({code}); Rodeo reads DWG files from AutoCAD 2.10 to 2018, not this early, so save it as DXF or as a newer DWG"
        ));
    }
    let digits = match code.strip_prefix("AC") {
        Some(d) if d.len() == 4 && d.bytes().all(|c| c.is_ascii_digit()) => d,
        _ => return Err("it is not an AutoCAD DWG drawing".to_string()),
    };
    let v: u32 = digits.parse().unwrap_or(0);
    if v < 1012 {
        return Err("it is not an AutoCAD DWG drawing".to_string());
    }
    if v > 1032 {
        return Err(format!("it is a DWG file ({code}) from a release after AutoCAD 2018, whose layout Rodeo has not seen; save it as DXF or as an AutoCAD 2018 DWG"));
    }
    if !matches!(v, 1012 | 1014 | 1015 | 1018 | 1021 | 1024 | 1027 | 1032) {
        return Err(format!("its version ({code}) is not one AutoCAD released"));
    }
    let page = (at(bytes, 0x13) | (at(bytes, 0x14) << 8)) as usize;
    let label = CODE_PAGES.get(page).copied().unwrap_or("windows-1252");
    Ok(File { bytes, v, maint: at(bytes, 0x0b), text: text_of_label(label) })
}

/// The pre-R13 release a code names that read.ts refuses with its own message (OLDER), if any.
fn older_release(code: &str) -> Option<&'static str> {
    match code {
        "MC0.0" => Some("1.1"),
        "AC1.2" => Some("1.2"),
        "AC1.50" => Some("2.0"),
        "AC1001" => Some("2.2"),
        _ => None,
    }
}

/// The named sections of an R2004 or 2007 file, in the order the map gives them (a Map: a name set twice keeps its
/// first place and its last value).
pub type Named = Vec<(String, Vec<u8>)>;

pub fn named_set(named: &mut Named, name: String, data: Vec<u8>) {
    if let Some(e) = named.iter_mut().find(|(n, _)| *n == name) {
        e.1 = data;
    } else {
        named.push((name, data));
    }
}

pub fn named_get<'n>(named: &'n Named, name: &str) -> Option<&'n [u8]> {
    named.iter().find(|(n, _)| n == name).map(|(_, d)| d.as_slice())
}

/// sectionsOf(f): the sections the reader uses. `acis` is the AcDsPrototype_1b section's bytes as the file gives them
/// (the TypeScript decodes them further in acisOfSection, which is not ported here).
pub struct Sections<'a> {
    pub header: Option<Cow<'a, [u8]>>,
    pub classes: Option<Cow<'a, [u8]>>,
    pub handles: Cow<'a, [u8]>,
    pub objects: Cow<'a, [u8]>,
    pub acis: Option<Vec<u8>>,
    pub info: Named,
}

pub fn sections_of<'a>(f: &File<'a>) -> R<Sections<'a>> {
    if f.v <= 1015 {
        return sections15(f);
    }
    let named = if f.v == 1021 { sections21(f)? } else { sections18(f)? };
    let handles = named_get(&named, "AcDb:Handles").map(|d| d.to_vec());
    let objects = named_get(&named, "AcDb:AcDbObjects").map(|d| d.to_vec());
    let (Some(handles), Some(objects)) = (handles, objects) else {
        return Err("the drawing has no object map, so it cannot be read".to_string());
    };
    let header = named_get(&named, "AcDb:Header").map(|d| d.to_vec());
    let classes = named_get(&named, "AcDb:Classes").map(|d| d.to_vec());
    let acis = named_get(&named, "AcDb:AcDsPrototype_1b").map(|d| d.to_vec());
    Ok(Sections {
        header: header.map(Cow::Owned),
        classes: classes.map(Cow::Owned),
        handles: Cow::Owned(handles),
        objects: Cow::Owned(objects),
        acis,
        info: named,
    })
}

/// R13 to 2000: a table of section locators after the version, each a number, an offset and a size.
fn sections15<'a>(f: &File<'a>) -> R<Sections<'a>> {
    let b = f.bytes;
    let count = u32(b, 0x15);
    let mut at_map: Vec<(u32, &'a [u8])> = Vec::new();
    let mut i: u32 = 0;
    while i < count && i < 16 {
        let p = 0x19 + i as i64 * 9;
        let seeker = u32(b, p + 1) as f64;
        let size = u32(b, p + 5) as f64;
        if (p as usize) < b.len() && seeker < b.len() as f64 {
            let kind = b[p as usize] as u32;
            let data = js::subarray(b, seeker, seeker + size);
            if let Some(e) = at_map.iter_mut().find(|(k, _)| *k == kind) {
                e.1 = data;
            } else {
                at_map.push((kind, data));
            }
        }
        i += 1;
    }
    let get = |k: u32| at_map.iter().find(|(x, _)| *x == k).map(|(_, d)| Cow::Borrowed(*d));
    let Some(handles) = get(2) else {
        return Err("the drawing has no object map, so it cannot be read".to_string());
    };
    Ok(Sections { header: get(0), classes: get(1), handles, objects: Cow::Borrowed(b), acis: None, info: Vec::new() })
}

/// R2004 and 2010 on: an encrypted header points to a map of pages, and a map of sections lists each one's pages.
fn sections18(f: &File) -> R<Named> {
    let b = f.bytes;
    // the header at 0x80 is XORed with a fixed pseudo-random sequence
    let mut head = [0u8; 0x6c];
    let mut seed: u32 = 1;
    for (i, h) in head.iter_mut().enumerate() {
        seed = seed.wrapping_mul(0x343fd).wrapping_add(0x269ec3);
        *h = (at(b, 0x80 + i as i64) ^ ((seed >> 16) & 0xff)) as u8;
    }
    if &head[..11] != b"AcFssFcAJMB" {
        return Err("the drawing's file header is damaged".to_string());
    }
    let page_map_at = u32(&head, 0x54) as f64 + 256.0;
    let section_map_id = u32(&head, 0x5c);

    // page number -> where the page starts; pages follow one another from 0x100
    let page_map = system_page(b, page_map_at)?;
    let mut pages: Vec<(u32, f64)> = Vec::new();
    let mut at_page: f64 = 256.0;
    let mut p = 0usize;
    while p + 8 <= page_map.len() {
        let number = i32(&page_map, p as i64);
        let size = u32(&page_map, p as i64 + 4) as f64;
        p += 8;
        if number >= 0 {
            let key = number as u32;
            if let Some(e) = pages.iter_mut().find(|(k, _)| *k == key) {
                e.1 = at_page;
            } else {
                pages.push((key, at_page));
            }
        } else {
            p += 16; // a gap: parent, left, right, 0
        }
        at_page += size;
    }
    let Some(map_at) = pages.iter().find(|(k, _)| *k == section_map_id).map(|(_, a)| *a) else {
        return Err("the drawing's section map is missing".to_string());
    };
    let map = system_page(b, map_at)?;
    let page_at = |n: u32| pages.iter().find(|(k, _)| *k == n).map(|(_, a)| *a);

    let mut out: Named = Vec::new();
    let count = u32(&map, 0) as u64;
    let mut p: usize = 0x14;
    let mut s: u64 = 0;
    while s < count && p + 0x60 <= map.len() {
        let size = u64(&map, p as i64);
        let page_count = u32(&map, p as i64 + 8) as u64;
        let max_page = u32(&map, p as i64 + 12) as f64;
        let compressed = u32(&map, p as i64 + 20) == 2;
        let encrypted = u32(&map, p as i64 + 28) == 1;
        let name = latin1(&js::subarray(&map, (p + 32) as f64, (p + 96) as f64).to_vec());
        p += 96;
        let mut list: Vec<(u32, f64, f64)> = Vec::new();
        let mut i: u64 = 0;
        while i < page_count && p + 16 <= map.len() {
            list.push((u32(&map, p as i64), u32(&map, p as i64 + 4) as f64, u64(&map, p as i64 + 8)));
            i += 1;
            p += 16;
        }
        s += 1;
        if !WANTED.contains(&name.as_str()) {
            continue;
        }
        if encrypted {
            return Err("the drawing is password protected".to_string());
        }
        if size > MAX_BUFFER || max_page > MAX_BUFFER {
            return Err(to_typescript("a section larger than the module takes"));
        }
        let mut data = vec![0u8; size as usize];
        // the last page can unpack to more than the section's size says, so each page unpacks whole first
        let mut page = vec![0u8; max_page as usize];
        for &(pg_id, _unused_size, pg_offset) in &list {
            let Some(start) = page_at(pg_id) else { continue };
            if pg_offset >= size {
                continue;
            }
            // each data page has a 32-byte header, XORed with a mask from its position
            let mask = 0x4164536bu32 ^ (start as u32);
            let comp_size = u32(b, start as i64 + 8) ^ mask;
            let n = (size - pg_offset).min(max_page);
            let dst = pg_offset as usize;
            if compressed {
                decompress18(b, start + 32.0, comp_size as f64, &mut page)?;
                let k = n as usize;
                data[dst..dst + k].copy_from_slice(&page[..k]);
            } else {
                let k = (comp_size as f64).min(n) as usize;
                let src = js::subarray(b, start + 32.0, start + 32.0 + k as f64);
                data[dst..dst + src.len()].copy_from_slice(src);
            }
        }
        named_set(&mut out, name, data);
    }
    Ok(out)
}

/// A system page of an R2004 file (the page map or the section map): a 20-byte header and compressed data.
pub fn system_page(b: &[u8], at_page: f64) -> R<Vec<u8>> {
    let at_i = at_page as i64;
    let size = u32(b, at_i + 4) as f64;
    let comp_size = u32(b, at_i + 8) as f64;
    if size > MAX_BUFFER {
        return Err(to_typescript("a system page larger than the module takes"));
    }
    let mut out = vec![0u8; size as usize];
    decompress18(b, at_i as f64 + 20.0, comp_size, &mut out)?;
    Ok(out)
}

/// R2007: the header at 0x80 and every page are interleaved Reed-Solomon blocks (read here without the correction) of
/// data compressed in a scheme of their own, and the maps count from 0x480.
fn sections21(f: &File) -> R<Named> {
    let b = f.bytes;
    let mut decoded = vec![0u8; 3 * 239];
    deinterleave(js::subarray(b, 0x80 as f64, (0x80 + 0x400) as f64), &mut decoded, 3, 239);
    let compr_len = i32(&decoded, 24) as f64;
    let mut meta = vec![0u8; 0x110];
    if compr_len > 0.0 {
        decompress21(&decoded, 32, compr_len, &mut meta)?;
    } else {
        let n = (0x110 as f64).min(-compr_len);
        let src = js::subarray(&decoded, 32.0, 32.0 + n);
        meta[..src.len()].copy_from_slice(src);
    }
    let field = |at_m: usize| u64(&meta, at_m as i64);

    // page id -> offset from 0x480 and size
    let page_map = system_page21(b, field(0x38), field(0x50), field(0x58), field(0x18), 239)?;
    let mut pages: Vec<(u64, f64, f64)> = Vec::new();
    let mut offset = 0.0;
    let mut p = 0usize;
    while p + 16 <= page_map.len() {
        let size = u64(&page_map, p as i64);
        let key = (i64_of(&page_map, p as i64 + 8)).abs();
        let key_bits = (key + 0.0).to_bits();
        if let Some(e) = pages.iter_mut().find(|(k, _, _)| *k == key_bits) {
            e.1 = offset;
            e.2 = size;
        } else {
            pages.push((key_bits, offset, size));
        }
        offset += size;
        p += 16;
    }
    let map_key = field(0xc0);
    let Some(&(_, map_offset, _)) = pages.iter().find(|(k, _, _)| *k == (map_key + 0.0).to_bits()) else {
        return Err("the drawing's section map is missing".to_string());
    };
    let map = system_page21(b, map_offset, field(0xb0), field(0xc8), field(0xd8), 239)?;
    let page_of = |id: f64| pages.iter().find(|(k, _, _)| *k == (id + 0.0).to_bits()).map(|(_, o, s)| (*o, *s));

    let mut out: Named = Vec::new();
    let mut p: f64 = 0.0;
    let map_len = map.len() as f64;
    while p + 64.0 <= map_len {
        let size = u64(&map, p as i64);
        let encoding = u64(&map, p as i64 + 0x30);
        let name_length = u64(&map, p as i64 + 0x20);
        let page_count = u64(&map, p as i64 + 0x38);
        p += 64.0;
        let raw_name = utf16(js::subarray(&map, p, p + name_length))?;
        let name: String = raw_name.chars().filter(|&c| c != '\0').collect();
        p += name_length;
        let mut list: Vec<(f64, f64, f64, f64)> = Vec::new();
        let mut i: f64 = 0.0;
        while i < page_count && p + 56.0 <= map_len {
            let pi = p as i64;
            list.push((u64(&map, pi), u64(&map, pi + 16), u64(&map, pi + 24), u64(&map, pi + 32)));
            // (offset, page id, full size, compressed size), each a number
            i += 1.0;
            p += 56.0;
        }
        if !WANTED.contains(&name.as_str()) {
            continue;
        }
        if size > MAX_BUFFER {
            return Err(to_typescript("a section larger than the module takes"));
        }
        let mut data = vec![0u8; size as usize];
        for &(pg_offset, pg_id, pg_full, pg_comp) in &list {
            let Some((where_off, where_size)) = page_of(pg_id) else { continue };
            if pg_offset >= size {
                continue;
            }
            let raw_start = 0x480 as f64 + where_off;
            let raw_slice = js::subarray(b, raw_start, raw_start + where_size);
            let mut raw: Cow<[u8]> = Cow::Borrowed(raw_slice);
            if encoding == 4.0 {
                let blocks = (align8(pg_comp) / 251.0).ceil();
                if blocks * 251.0 > MAX_BUFFER {
                    return Err(to_typescript("a page larger than the module takes"));
                }
                let mut plain = vec![0u8; (blocks * 251.0) as usize];
                deinterleave(raw_slice, &mut plain, blocks as usize, 251);
                raw = Cow::Owned(plain);
            }
            let end = size.min(pg_offset + pg_full);
            let dst_len = (end - pg_offset).max(0.0) as usize;
            let dst_at = pg_offset as usize;
            if pg_comp != pg_full {
                decompress21_to(&raw[..], 0.0, pg_comp, &mut data[dst_at..dst_at + dst_len])?;
            } else {
                let k = dst_len.min(raw.len());
                data[dst_at..dst_at + k].copy_from_slice(&raw[..k]);
            }
        }
        named_set(&mut out, name, data);
    }
    Ok(out)
}

fn i64_of(b: &[u8], p: i64) -> f64 {
    crate::bytes::i64(b, p)
}

/// An R2007 system page: Reed-Solomon blocks of `block` bytes holding `comp` compressed bytes, `factor` times over.
fn system_page21(b: &[u8], offset: f64, comp: f64, full: f64, factor: f64, block: usize) -> R<Vec<u8>> {
    let total = align8(comp) * factor;
    let blocks = (total / block as f64).ceil();
    if total > MAX_BUFFER || full > MAX_BUFFER {
        return Err(to_typescript("a system page larger than the module takes"));
    }
    let mut plain = vec![0u8; total as usize];
    deinterleave(js::subarray(b, 0x480 as f64 + offset, 0x480 as f64 + offset + blocks * 255.0), &mut plain, blocks as usize, block);
    let mut out = vec![0u8; full as usize];
    decompress21(&plain, 0, comp, &mut out)?;
    Ok(out)
}

pub fn align8(n: f64) -> f64 {
    ((n + 7.0) / 8.0).floor() * 8.0
}

/// Undoes the interleaving of Reed-Solomon (255, k) blocks: byte j of block i is at i + j * blocks.
pub fn deinterleave(src: &[u8], out: &mut [u8], blocks: usize, block: usize) {
    let mut o = 0usize;
    let mut i = 0usize;
    while i < blocks && o < out.len() {
        let n = block.min(out.len() - o);
        let mut s = i;
        for _ in 0..n {
            out[o] = src.get(s).copied().unwrap_or(0);
            o += 1;
            s += blocks;
        }
        i += 1;
    }
}

/// The LZ77 variant of R2004 and 2010 on, from src[at] for `size` bytes into out. The data ends at `size` or at the
/// bytes there are, whichever is first; past it the stream reads as its end code.
pub fn decompress18(src: &[u8], at: f64, size: f64, out: &mut [u8]) -> R<()> {
    let end = (at + size).min(src.len() as f64);
    let mut s = Stream18 { src, i: at, end, o: 0, out };
    s.run()
}

/// The R2004 decompressor's state: the source position, its end and the output written so far.
struct Stream18<'s, 'o> {
    src: &'s [u8],
    i: f64,
    end: f64,
    o: usize,
    out: &'o mut [u8],
}

impl Stream18<'_, '_> {
    fn next(&mut self) -> u32 {
        if self.i < self.end {
            let v = self.src[self.i as usize] as u32;
            self.i += 1.0;
            v
        } else {
            0x11
        }
    }

    fn literal(&mut self, n: u32) -> R<u32> {
        if self.o + n as usize > self.out.len() || self.i + n as f64 > self.end {
            return Err("a compressed page runs past its end".to_string());
        }
        let k = n as usize;
        let from = self.i as usize;
        let dst = self.o;
        self.out[dst..dst + k].copy_from_slice(&self.src[from..from + k]);
        self.i += n as f64;
        self.o += k;
        Ok(self.next())
    }

    /// a length with an escape: a zero byte adds 0xFF, the first non-zero byte ends it
    fn long_count(&mut self, low: u32, bits: u32) -> u32 {
        if low != 0 {
            return low;
        }
        let mut n = bits;
        let mut b = self.next();
        while b == 0 && self.i < self.end {
            n += 0xff;
            b = self.next();
        }
        n + b
    }

    fn run(&mut self) -> R<()> {
        let mut op = self.next();
        if op > 0x11 {
            op = self.literal(op - 17)?;
        }
        if op & 0xf0 == 0 {
            let n = self.long_count(op & 0x0f, 0x0f) + 3;
            op = self.literal(n)?;
        }
        while op != 0x11 {
            let count: i64;
            let offset: i64;
            let lit: u32;
            if op < 0x10 || op >= 0x40 {
                count = (op >> 4) as i64 - 1;
                let op2 = self.next();
                offset = (((op >> 2) & 3) | (op2 << 2)) as i64 + 1;
                lit = op & 3;
            } else if op < 0x20 {
                count = self.long_count(op & 7, 7) as i64 + 2;
                let b1 = self.next();
                let hi = self.next();
                offset = (((op & 8) as i64) << 11) + (((b1 >> 2) | (hi << 6)) as i64) + 0x4000;
                lit = b1 & 3;
            } else {
                count = self.long_count(op & 0x1f, 0x1f) as i64 + 2;
                let b1 = self.next();
                let hi = self.next();
                offset = (((b1 >> 2) | (hi << 6)) as i64) + 1;
                lit = b1 & 3;
            }
            if offset > self.o as i64 || self.o as i64 + count > self.out.len() as i64 {
                return Err("a compressed page points outside itself".to_string());
            }
            for _ in 0..count.max(0) {
                let o = self.o;
                self.out[o] = self.out[o - offset as usize];
                self.o += 1;
            }
            if lit == 0 {
                op = self.next();
                if op & 0xf0 == 0 {
                    let n = self.long_count(op & 0x0f, 0x0f) + 3;
                    op = self.literal(n)?;
                }
            } else {
                op = self.literal(lit)?;
            }
        }
        Ok(())
    }
}

/// How R2007 copies a literal run's last bytes (see read.ts TAIL_COPIES): for each length below 32, pieces of
/// (source offset, destination offset, length).
pub const TAIL_COPIES: &[&[(usize, usize, usize)]] = &[
    &[],
    &[(0, 0, 1)],
    &[(0, 0, 2)],
    &[(0, 0, 3)],
    &[(0, 0, 4)],
    &[(4, 0, 1), (0, 1, 4)],
    &[(5, 0, 1), (1, 1, 4), (0, 5, 1)],
    &[(5, 0, 2), (1, 2, 4), (0, 6, 1)],
    &[(0, 0, 8)],
    &[(8, 0, 1), (0, 1, 8)],
    &[(9, 0, 1), (1, 1, 8), (0, 9, 1)],
    &[(9, 0, 2), (1, 2, 8), (0, 10, 1)],
    &[(8, 0, 4), (0, 4, 8)],
    &[(12, 0, 1), (8, 1, 4), (0, 5, 8)],
    &[(13, 0, 1), (9, 1, 4), (1, 5, 8), (0, 13, 1)],
    &[(13, 0, 2), (9, 2, 4), (1, 6, 8), (0, 14, 1)],
    &[(0, 0, 16)],
    &[(9, 0, 8), (8, 8, 1), (0, 9, 8)],
    &[(17, 0, 1), (1, 1, 16), (0, 17, 1)],
    &[(16, 0, 3), (0, 3, 16)],
    &[(16, 0, 4), (8, 4, 8), (0, 12, 8)],
    &[(20, 0, 1), (16, 1, 4), (8, 5, 8), (0, 13, 8)],
    &[(20, 0, 2), (16, 2, 4), (8, 6, 8), (0, 14, 8)],
    &[(20, 0, 3), (16, 3, 4), (8, 7, 8), (0, 15, 8)],
    &[(16, 0, 8), (0, 8, 16)],
    &[(17, 0, 8), (16, 8, 1), (0, 9, 16)],
    &[(25, 0, 1), (17, 1, 8), (16, 9, 1), (0, 10, 16)],
    &[(25, 0, 2), (17, 2, 8), (16, 10, 1), (0, 11, 16)],
    &[(24, 0, 4), (16, 4, 8), (8, 12, 8), (0, 20, 8)],
    &[(28, 0, 1), (24, 1, 4), (16, 5, 8), (8, 13, 8), (0, 21, 8)],
    &[(28, 0, 2), (24, 2, 4), (16, 6, 8), (8, 14, 8), (0, 22, 8)],
    &[(30, 0, 1), (26, 1, 4), (18, 5, 8), (10, 13, 8), (2, 21, 8), (0, 29, 2)],
];

/// One piece of an R2007 literal copy (see TAIL_COPIES).
pub fn copy_piece(src: &[u8], s: usize, out: &mut [u8], d: usize, n: usize) {
    if n <= 3 {
        for k in 0..n {
            out[d + k] = src[s + n - 1 - k];
        }
    } else if n == 16 {
        out[d..d + 8].copy_from_slice(&src[s + 8..s + 16]);
        out[d + 8..d + 16].copy_from_slice(&src[s..s + 8]);
    } else {
        out[d..d + n].copy_from_slice(&src[s..s + n]);
    }
}

/// decompress21's own state (the closure's variables in read.ts).
struct Stream21<'s> {
    src: &'s [u8],
    end: i64,
    i: i64,
    op: u32,
    len: i64,
    back: i64,
}

fn rd(src: &[u8], end: i64, k: i64) -> R<u32> {
    if k >= end || k < 0 {
        return Err("a compressed page runs past its end".to_string());
    }
    Ok(src[k as usize] as u32)
}

impl Stream21<'_> {
    fn byte(&mut self) -> R<u32> {
        let v = rd(self.src, self.end, self.i)?;
        self.i += 1;
        Ok(v)
    }

    fn instruction(&mut self) -> R<()> {
        match self.op >> 4 {
            0 => {
                self.len = (self.op & 0x0f) as i64 + 0x13;
                self.back = self.byte()? as i64;
                self.op = self.byte()?;
                self.len += ((self.op >> 3) & 0x10) as i64;
                self.back += (((self.op & 0x78) << 5) + 1) as i64;
            }
            1 => {
                self.len = (self.op & 0x0f) as i64 + 3;
                self.back = self.byte()? as i64;
                self.op = self.byte()?;
                self.back += (((self.op & 0xf8) << 5) + 1) as i64;
            }
            2 => {
                let lo = rd(self.src, self.end, self.i)?;
                let hi = rd(self.src, self.end, self.i + 1)?;
                self.back = (lo | (hi << 8)) as i64;
                self.i += 2;
                self.len = (self.op & 7) as i64;
                if self.op & 8 == 0 {
                    self.op = self.byte()?;
                    self.len += (self.op & 0xf8) as i64;
                } else {
                    self.back += 1;
                    let x = self.byte()?;
                    self.len += (x << 3) as i64;
                    self.op = self.byte()?;
                    self.len += (((self.op & 0xf8) << 8) + 0x100) as i64;
                }
            }
            _ => {
                self.len = (self.op >> 4) as i64;
                self.back = (self.op & 0x0f) as i64;
                self.op = self.byte()?;
                self.back += (((self.op & 0xf8) << 1) + 1) as i64;
            }
        }
        Ok(())
    }
}

/// The compression of R2007 files, from src[at] for `size` bytes into out (read.ts's decompress21).
pub fn decompress21(src: &[u8], at: i64, size: f64, out: &mut [u8]) -> R<()> {
    let end = (at as f64 + size).min(src.len() as f64) as i64;
    decompress21_run(src, at, end, out)
}

/// Same, for a destination that is a part of a larger buffer.
pub fn decompress21_to(src: &[u8], at: f64, size: f64, out: &mut [u8]) -> R<()> {
    decompress21(src, at as i64, size, out)
}

fn decompress21_run(src: &[u8], at: i64, end: i64, out: &mut [u8]) -> R<()> {
    let mut i = at;
    let mut o: i64 = 0;
    if at + 1 >= end {
        return Ok(());
    }
    let op = src[at as usize] as u32;
    i += 1;
    let mut st = Stream21 { src, end, i, op, len: 0, back: 0 };
    if op & 0xf0 == 0x20 {
        st.i += 3;
        st.len = (rd(src, end, st.i - 1)? & 7) as i64;
    }
    let out_len = out.len() as i64;
    while st.i < end {
        // a literal run
        if st.len == 0 {
            st.len = st.op as i64 + 8;
            if st.len == 0x17 {
                let mut n = st.byte()? as i64;
                st.len += n;
                if n == 0xff {
                    loop {
                        let lo = rd(src, end, st.i)? as i64;
                        let hi = rd(src, end, st.i + 1)? as i64;
                        n = lo | (hi << 8);
                        st.i += 2;
                        st.len += n;
                        if n != 0xffff {
                            break;
                        }
                    }
                }
            }
        }
        let len = st.len;
        if o + len > out_len || st.i + len > src.len() as i64 {
            return Err("a compressed page runs past its end".to_string());
        }
        let mut s = st.i as usize;
        let mut d = o as usize;
        let mut left = len;
        while left >= 32 {
            for (from, to) in [(24usize, 0usize), (28, 4), (16, 8), (20, 12), (8, 16), (12, 20), (0, 24), (4, 28)] {
                out[d + to..d + to + 4].copy_from_slice(&src[s + from..s + from + 4]);
            }
            left -= 32;
            s += 32;
            d += 32;
        }
        for &(from, to, n) in TAIL_COPIES[left as usize] {
            copy_piece(src, s + from, out, d + to, n);
        }
        st.i += len;
        o += len;
        if st.i >= end {
            break;
        }
        // then copies from earlier output, as long as the instructions run on
        st.len = 0;
        st.op = rd(src, end, st.i)?;
        st.i += 1;
        st.instruction()?;
        loop {
            if st.back > o || o + st.len > out_len {
                return Err("a compressed page points outside itself".to_string());
            }
            for _ in 0..st.len {
                let oi = o as usize;
                out[oi] = out[(o - st.back) as usize];
                o += 1;
            }
            st.len = (st.op & 7) as i64;
            if st.len != 0 || st.i >= end {
                break;
            }
            st.op = rd(src, end, st.i)?;
            st.i += 1;
            if st.op >> 4 == 0 {
                break;
            }
            if st.op >> 4 == 15 {
                st.op &= 15;
            }
            st.instruction()?;
        }
    }
    Ok(())
}
