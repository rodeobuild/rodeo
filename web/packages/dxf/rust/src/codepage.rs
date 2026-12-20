//! The text of a code page, as TextDecoder gives it for the code pages a DWG or a DXF names (read.ts's CODE_PAGES, and
//! MULTIBYTE_PAGES for a \M+ escape): the one-byte pages, Shift_JIS, Big5, EUC-KR and GBK, and UTF-16LE.
//!
//! The tables (codepage_tables.rs) hold only the characters the Encoding Standard's index (WHATWG, as encoding_rs 0.8.44
//! has it) and Node's TextDecoder give alike, for one byte or two bytes. Everything else is not in them, so `decode`
//! gives None and the caller hands the text to the TypeScript, whose engine decodes it: an invalid sequence, a
//! character one engine lacks (EUC-KR's CP949 extension, Big5's HKSCS, the 101 GBK codes the engines disagree on),
//! a byte one engine maps and the other does not (0x80 in most of them, 0x5C in Shift_JIS), a four-byte GBK sequence.
//! So a string is decoded here only when every byte is one both engines read the same way, and then it is exactly what
//! TextDecoder gives: a one-byte page is a table lookup, a two-byte code is found by its lead's mask and a rank.
//!
//! Lone surrogates, a stray byte at the end and a byte order mark are the TypeScript's (None), as are the labels TextDecoder
//! does not know (ibm437 and so on: read.ts gives those windows-1252, which the caller keeps).

use crate::codepage_tables::{BIG5, EUC_KR, GBK, SHIFT_JIS, SINGLE};

/// The labels of the one-byte tables, then the four two-byte pages' (their own one-byte tables are the last four).
pub const SINGLE_LABELS: [&str; 24] = [
    "iso-8859-1", "iso-8859-2", "iso-8859-3", "iso-8859-4", "iso-8859-5", "iso-8859-6", "iso-8859-7", "iso-8859-8",
    "iso-8859-9", "ibm866", "windows-1250", "windows-1251", "windows-1253", "windows-1254", "windows-1255",
    "windows-1256", "windows-1257", "windows-1258", "windows-874", "macintosh", "shift_jis", "big5", "euc-kr", "gbk",
];

/// The one-byte tables' entry for a byte no character is read from.
const NONE: u16 = 0xffff;

/// The code pages decoded here (the labels with a table; windows-1252 is the caller's own, see bits.rs).
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Codec {
    /// one byte a character, by SINGLE_LABELS' index (below 20)
    Single(u8),
    /// two bytes (a lead and a trail) for a character, by the index of shift_jis, big5, euc-kr, gbk (0 to 3); a byte
    /// that is not a lead is one byte, from the table of the label's index 20 + this
    Multi(u8),
    /// UTF-16LE
    Utf16Le,
}

/// A two-byte page: for each lead byte (ascending), a 256-bit mask of the trails that give a character, and the
/// characters of the lead's row in trail order. The character of (lead, trail) is cps[first[i] + rank], rank being the
/// set bits of the lead's mask below the trail.
pub struct Pairs {
    pub leads: &'static [u8],
    pub first: &'static [u16],
    pub masks: &'static [[u64; 4]],
    pub cps: &'static [u16],
}

/// The codec of a label TextDecoder takes and this module decodes, else None (windows-1252, the unknown labels).
pub fn codec_of_label(label: &str) -> Option<Codec> {
    if label == "utf-16le" {
        return Some(Codec::Utf16Le);
    }
    let i = SINGLE_LABELS.iter().position(|l| *l == label)?;
    Some(if i < 20 { Codec::Single(i as u8) } else { Codec::Multi((i - 20) as u8) })
}

/// The text of `bytes` in the codec, or None where the TypeScript's engine decides (see the module's notes). Never a
/// U+FFFD: an input that would give one is None.
pub fn decode(codec: Codec, bytes: &[u8]) -> Option<String> {
    match codec {
        Codec::Single(k) => decode_single(&SINGLE[k as usize], bytes),
        Codec::Multi(k) => decode_multi(k as usize, bytes),
        Codec::Utf16Le => decode_utf16le(bytes),
    }
}

fn decode_single(table: &[u16; 256], bytes: &[u8]) -> Option<String> {
    let mut out = String::with_capacity(bytes.len());
    for &b in bytes {
        let cp = table[b as usize];
        if cp == NONE {
            return None;
        }
        out.push(char::from_u32(cp as u32)?);
    }
    Some(out)
}

/// Whether a byte starts a two-byte code in the page (read.ts's engines agree: Shift_JIS's lead ranges, the others' 0x81
/// to 0xFE).
fn is_lead(k: usize, b: u8) -> bool {
    if k == 0 {
        (0x81..=0x9f).contains(&b) || (0xe0..=0xfc).contains(&b)
    } else {
        (0x81..=0xfe).contains(&b)
    }
}

fn pairs_of(k: usize) -> &'static Pairs {
    match k {
        0 => &SHIFT_JIS,
        1 => &BIG5,
        2 => &EUC_KR,
        _ => &GBK,
    }
}

/// The character of a lead and a trail, or None when the code gives none both engines read.
fn pair_char(p: &Pairs, lead: u8, trail: u8) -> Option<char> {
    let i = p.leads.binary_search(&lead).ok()?;
    let m = &p.masks[i];
    let word = (trail >> 6) as usize;
    let bit = (trail & 63) as u32;
    if (m[word] >> bit) & 1 == 0 {
        return None;
    }
    let mut rank: u32 = 0;
    for w in &m[..word] {
        rank += w.count_ones();
    }
    rank += (m[word] & ((1u64 << bit) - 1)).count_ones();
    char::from_u32(p.cps[p.first[i] as usize + rank as usize] as u32)
}

fn decode_multi(k: usize, bytes: &[u8]) -> Option<String> {
    let single = &SINGLE[20 + k];
    let pairs = pairs_of(k);
    let mut out = String::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let b = bytes[i];
        if b < 0x80 || !is_lead(k, b) {
            let cp = single[b as usize];
            if cp == NONE {
                return None;
            }
            out.push(char::from_u32(cp as u32)?);
            i += 1;
        } else {
            // a lead with no trail after it is a sequence the engines refuse, as is a pair outside the table
            let trail = *bytes.get(i + 1)?;
            out.push(pair_char(pairs, b, trail)?);
            i += 2;
        }
    }
    Some(out)
}

fn decode_utf16le(bytes: &[u8]) -> Option<String> {
    // an odd last byte is U+FFFD, and a byte order mark is taken off by TextDecoder: both the TypeScript's to give
    if bytes.len() % 2 == 1 || (bytes.len() >= 2 && bytes[0] == 0xff && bytes[1] == 0xfe) {
        return None;
    }
    let units: Vec<u16> = bytes.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
    String::from_utf16(&units).ok()
}
