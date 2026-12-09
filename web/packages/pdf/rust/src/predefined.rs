//! pdfCMap.ts: the predefined CMaps (the code-to-CID tables a composite font names by its /Encoding), parsed from their
//! texts. The TypeScript fetches each file and hands its text over; a name whose text is not given reads as null (the
//! file the source can't give). parseCMap, rawOf, bytesOf, preference, japan1Unicode, embeddedCMap, predefinedCMap and
//! collectionCharacters, with the TypeScript's keys (a byte run's value plus 2^32 for each byte past the first).

use std::cell::RefCell;
use std::rc::Rc;

use crate::file::NumMap;
use rodeo_format::js;

/// The predefined CMaps Rodeo carries, by name (PREDEFINED_CMAPS).
pub const PREDEFINED_CMAPS: [&str; 6] = ["90ms-RKSJ-H", "UniJIS-UTF16-H", "UniJIS-UCS2-H", "UniJIS-UTF32-H", "GBK-EUC-H", "UniGB-UCS2-H"];

const BYTE_SPAN: f64 = 4294967296.0;

/// rawOf: the value of a key without its byte count (`key % 2^32`).
pub fn raw_of(key: f64) -> f64 {
    js::rem(key, BYTE_SPAN)
}

/// bytesOf: a code's byte count, from its key (`floor(key / 2^32) + 1`).
pub fn bytes_of(key: f64) -> f64 {
    (key / BYTE_SPAN).floor() + 1.0
}

/// One code space range: the lower and upper bounds, byte by byte (their lengths may differ, as the text gives them).
struct Space {
    lo: Vec<u8>,
    hi: Vec<u8>,
}

/// A CMap parsed from its text: its code space ranges (shortest first) and its CIDs by key, in the order they were set.
pub struct Parsed {
    spaces: Vec<Space>,
    shortest: usize,
    cids: NumMap<f64>,
}

/// A CMap as Rodeo reads it: a parsed text, or an embedded CMap stream that names a predefined one with `usecmap`.
pub enum CMap {
    Parsed(Parsed),
    Embedded { own: Parsed, base: Rc<CMap> },
}

/// keyOf: the bytes read big-endian, plus 2^32 for each byte past the first (an empty run gives -2^32).
fn key_of(bytes: &[u8]) -> f64 {
    let v = bytes.iter().fold(0.0f64, |v, &b| v * 256.0 + b as f64);
    v + (bytes.len() as f64 - 1.0) * BYTE_SPAN
}

fn find(t: &[char], pat: &[char], from: usize) -> Option<usize> {
    if pat.is_empty() || t.len() < pat.len() {
        return None;
    }
    (from..=t.len() - pat.len()).find(|&i| t[i..i + pat.len()] == pat[..])
}

/// The bodies between each `begin` and the `end` after it, as text.
fn sections(t: &[char], begin: &str, end: &str) -> Vec<Vec<char>> {
    let b_pat: Vec<char> = begin.chars().collect();
    let e_pat: Vec<char> = end.chars().collect();
    let mut out = Vec::new();
    let mut at = 0;
    loop {
        let Some(a) = find(t, &b_pat, at) else { return out };
        let Some(b) = find(t, &e_pat, a) else { return out };
        out.push(t[a + b_pat.len()..b].to_vec());
        at = b + e_pat.len();
    }
}

/// `<hex>` at `i` (a '<'): the bytes its digit pairs give (a trailing odd digit is dropped), and the index after '>'.
fn hex_at(t: &[char], i: usize) -> Option<(Vec<u8>, usize)> {
    if t.get(i) != Some(&'<') {
        return None;
    }
    let mut j = i + 1;
    while j < t.len() && t[j].is_ascii_hexdigit() {
        j += 1;
    }
    if j == i + 1 || t.get(j) != Some(&'>') {
        return None;
    }
    let digits: Vec<u32> = t[i + 1..j].iter().map(|c| c.to_digit(16).unwrap_or(0)).collect();
    let bytes = digits.chunks_exact(2).map(|p| (p[0] * 16 + p[1]) as u8).collect();
    Some((bytes, j + 1))
}

fn skip_space(t: &[char], mut i: usize) -> usize {
    while i < t.len() && js::is_space(t[i]) {
        i += 1;
    }
    i
}

/// A decimal run at `i` (`\d+`): its digits and the index after them.
fn digits_at(t: &[char], i: usize) -> Option<(String, usize)> {
    let mut j = i;
    while j < t.len() && t[j].is_ascii_digit() {
        j += 1;
    }
    if j == i {
        None
    } else {
        Some((t[i..j].iter().collect(), j))
    }
}

/// Every `<hex>\s*<hex>` in a body, as (lo, hi).
fn hex_pairs(body: &[char]) -> Vec<(Vec<u8>, Vec<u8>)> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < body.len() {
        if let Some((lo, j)) = hex_at(body, i) {
            if let Some((hi, end)) = hex_at(body, skip_space(body, j)) {
                out.push((lo, hi));
                i = end;
                continue;
            }
        }
        i += 1;
    }
    out
}

/// Every `<hex>\s*<hex>\s+(\d+)` in a body: (lo, hi, cid digits).
fn range_matches(body: &[char]) -> Vec<(Vec<u8>, Vec<u8>, String)> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < body.len() {
        if let Some((lo, j)) = hex_at(body, i) {
            if let Some((hi, e)) = hex_at(body, skip_space(body, j)) {
                let s = skip_space(body, e);
                if s > e {
                    if let Some((d, end)) = digits_at(body, s) {
                        out.push((lo, hi, d));
                        i = end;
                        continue;
                    }
                }
            }
        }
        i += 1;
    }
    out
}

/// Every `<hex>\s+(\d+)` in a body: (bytes, cid digits).
fn char_matches(body: &[char]) -> Vec<(Vec<u8>, String)> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < body.len() {
        if let Some((b, j)) = hex_at(body, i) {
            let s = skip_space(body, j);
            if s > j {
                if let Some((d, end)) = digits_at(body, s) {
                    out.push((b, d));
                    i = end;
                    continue;
                }
            }
        }
        i += 1;
    }
    out
}

/// parseCMap(text): the code space ranges and the CIDs of a CMap's text.
pub fn parse_cmap(text: &str) -> Parsed {
    let t: Vec<char> = text.chars().collect();
    let mut spaces: Vec<Space> = Vec::new();
    let mut cids: NumMap<f64> = NumMap::default();
    for body in sections(&t, "begincodespacerange", "endcodespacerange") {
        for (lo, hi) in hex_pairs(&body) {
            // a range with no bytes at all (a lone hex digit) can't read a code: it is left out, so every code is at least
            // one byte (the TypeScript looped forever on one)
            if !lo.is_empty() {
                spaces.push(Space { lo, hi });
            }
        }
    }
    for body in sections(&t, "begincidrange", "endcidrange") {
        for (lo_b, hi_b, d) in range_matches(&body) {
            if lo_b.len() != hi_b.len() || lo_b.len() > 4 {
                continue;
            }
            let first = key_of(&lo_b);
            let last = key_of(&hi_b);
            let cid = js::to_number(&d);
            // a range is capped at 65,536 codes, so a damaged one can't fill the map
            let mut k = first;
            while k <= last && k - first < 0x10000 as f64 {
                cids.set(k, cid + (k - first));
                k += 1.0;
            }
        }
    }
    for body in sections(&t, "begincidchar", "endcidchar") {
        for (b, d) in char_matches(&body) {
            if b.len() <= 4 {
                cids.set(key_of(&b), js::to_number(&d));
            }
        }
    }
    // the shortest byte count first, as the spec reads codes (a stable sort, as Array.prototype.sort)
    spaces.sort_by_key(|s| s.lo.len());
    let shortest = spaces.first().map_or(2, |s| s.lo.len());
    Parsed { spaces, shortest, cids }
}

impl Parsed {
    /// The keys of a string's codes, read by the code space ranges (the shortest range each byte run fits).
    pub fn codes(&self, s: &[u8]) -> Vec<f64> {
        let mut out = Vec::new();
        let mut i = 0;
        while i < s.len() {
            let mut n = self.shortest;
            for k in 1..=4 {
                if self.fits(s, i, k) {
                    n = k;
                    break;
                }
            }
            // a run that fits no range is read at the shortest length, so the rest of the string still lines up
            if i + n > s.len() {
                break;
            }
            out.push(key_of(&s[i..i + n]));
            i += n;
        }
        out
    }

    fn fits(&self, bytes: &[u8], at: usize, n: usize) -> bool {
        self.spaces.iter().any(|sp| {
            sp.lo.len() == n
                && at + n <= bytes.len()
                && (0..n).all(|k| match sp.hi.get(k) {
                    Some(&h) => bytes[at + k] >= sp.lo[k] && bytes[at + k] <= h,
                    None => false,
                })
        })
    }

    /// The CID of a key, 0 (notdef) when the CMap maps it to none.
    pub fn cid(&self, key: f64) -> f64 {
        self.cids.get(key).copied().unwrap_or(0.0)
    }

    /// Every key the CMap maps, with its CID, in the order they were set.
    pub fn entries(&self) -> Vec<(f64, f64)> {
        self.cids.iter().map(|(k, &c)| (k, c)).collect()
    }
}

impl CMap {
    pub fn codes(&self, s: &[u8]) -> Vec<f64> {
        match self {
            CMap::Parsed(p) => p.codes(s),
            CMap::Embedded { base, .. } => base.codes(s),
        }
    }

    pub fn cid(&self, key: f64) -> f64 {
        match self {
            CMap::Parsed(p) => p.cid(key),
            CMap::Embedded { own, base } => {
                // `own.cid(key) || base.cid(key)`: a 0 (or NaN) CID of the stream's own falls through to the base
                let c = own.cid(key);
                if c != 0.0 && !c.is_nan() {
                    c
                } else {
                    base.cid(key)
                }
            }
        }
    }

    pub fn entries(&self) -> Vec<(f64, f64)> {
        match self {
            CMap::Parsed(p) => p.entries(),
            CMap::Embedded { own, base } => {
                let mut e = own.entries();
                e.extend(base.entries());
                e
            }
        }
    }
}

/// preference(u): compatibility ideographs and radicals come last, so the same CID takes its unified character.
fn preference(u: f64) -> f64 {
    let compat = (u >= 0x2e80 as f64 && u <= 0x2fdf as f64) || (u >= 0xf900 as f64 && u <= 0xfaff as f64) || (u >= 0xfe30 as f64 && u <= 0xfe4f as f64);
    (if compat { 0x100000 as f64 } else { 0.0 }) + u
}

/// japan1Unicode(unicodeMaps): each CID's preferred code point, in the order the CIDs were first set.
pub fn japan1_unicode(maps: &[&CMap]) -> NumMap<f64> {
    let mut out: NumMap<f64> = NumMap::default();
    for m in maps {
        for (key, cid) in m.entries() {
            if cid == 0.0 {
                continue;
            }
            let u = raw_of(key);
            let better = match out.get(cid) {
                None => true,
                Some(&have) => preference(u) < preference(have),
            };
            if better {
                out.set(cid, u);
            }
        }
    }
    out
}

thread_local! {
    /// The predefined CMaps parsed so far, by name, with the text each was parsed from: a page's fonts take a CMap from here
    /// while its file's text is the same (a file's text for a name does not change, so it is parsed once, not per page).
    static PARSED: RefCell<Vec<(String, String, Rc<CMap>)>> = const { RefCell::new(Vec::new()) };
    /// The collections' character tables built so far, by Ordering, with the CMaps each was built from.
    static COLLECTED: RefCell<Vec<(String, Vec<Rc<CMap>>, Rc<NumMap<f64>>)>> = const { RefCell::new(Vec::new()) };
    /// The predefined CMaps a font named that the texts given to this call lacked (see document.rs: the module asks for
    /// them, and read.ts fetches them and calls again). Names are the six of PREDEFINED_CMAPS, each kept once.
    static NEEDED: RefCell<Vec<String>> = const { RefCell::new(Vec::new()) };
}

/// Forgets the names asked for so far.
pub fn clear_needs() {
    NEEDED.with(|n| n.borrow_mut().clear());
}

/// The names asked for since the last clear, in the order they were first needed.
pub fn take_needs() -> Vec<String> {
    NEEDED.with(|n| std::mem::take(&mut *n.borrow_mut()))
}

/// The files a CMap source gives, as (name, text) pairs; the first pair with a name is the one a Map's get reads. A text
/// of None is a file the source can't give: it reads as absent, and is not asked for again.
pub type Texts = [(String, Option<String>)];

/// The text a name has in `texts`. A name `texts` doesn't mention at all is noted as needed (see take_needs) and reads as
/// absent for now.
fn text_of<'a>(texts: &'a Texts, name: &str) -> Option<&'a str> {
    match texts.iter().find(|(n, _)| n == name) {
        Some((_, Some(t))) => Some(t.as_str()),
        Some((_, None)) => None,
        None => {
            NEEDED.with(|n| {
                let mut n = n.borrow_mut();
                if !n.iter().any(|x| x == name) {
                    n.push(name.to_string());
                }
            });
            None
        }
    }
}

/// predefinedCMap(name): the CMap a name of PREDEFINED_CMAPS names, parsed from its text in `texts`; None for a name
/// Rodeo doesn't carry or a file `texts` doesn't give.
pub fn predefined_cmap(name: &str, texts: &Texts) -> Option<Rc<CMap>> {
    if !PREDEFINED_CMAPS.contains(&name) {
        return None;
    }
    let text = text_of(texts, name)?;
    PARSED.with(|p| {
        let mut p = p.borrow_mut();
        if let Some((_, t, cm)) = p.iter().find(|(n, _, _)| n == name) {
            if t == text {
                return Some(Rc::clone(cm));
            }
        }
        let cm = Rc::new(CMap::Parsed(parse_cmap(text)));
        p.retain(|(n, _, _)| n != name);
        p.push((name.to_string(), text.to_string(), Rc::clone(&cm)));
        Some(cm)
    })
}

/// The text of a stream's bytes as the TypeScript's latin1 string (one character a byte).
pub fn latin1_text(bytes: &[u8]) -> String {
    bytes.iter().map(|&b| b as char).collect()
}

/// The `/Name usecmap` of an embedded CMap's text: the first `/name` (letters, digits, `_` and `-`) followed by whitespace
/// and `usecmap`, as the TypeScript's regex finds it.
fn use_cmap_name(t: &[char]) -> Option<String> {
    let name_char = |c: char| c.is_ascii_alphanumeric() || c == '_' || c == '-';
    let word: Vec<char> = "usecmap".chars().collect();
    for i in 0..t.len() {
        if t[i] != '/' {
            continue;
        }
        let mut j = i + 1;
        while j < t.len() && name_char(t[j]) {
            j += 1;
        }
        if j == i + 1 || j >= t.len() || !js::is_space(t[j]) {
            continue;
        }
        let k = skip_space(t, j);
        if t.len() >= k + word.len() && t[k..k + word.len()] == word[..] {
            return Some(t[i + 1..j].iter().collect());
        }
    }
    None
}

/// embeddedCMap(text): an embedded CMap stream's text as a CMap. With `usecmap` the stream takes the predefined CMap it
/// names as its base; None when that CMap is one Rodeo doesn't carry (or its text isn't given).
pub fn embedded_cmap(text: &str, texts: &Texts) -> Option<Rc<CMap>> {
    let t: Vec<char> = text.chars().collect();
    let own = parse_cmap(text);
    let Some(name) = use_cmap_name(&t) else {
        return Some(Rc::new(CMap::Parsed(own)));
    };
    let base = predefined_cmap(&name, texts)?;
    Some(Rc::new(CMap::Embedded { own, base }))
}

/// collectionCharacters(ordering): a collection's CID-to-Unicode table, from the Unicode CMaps its Ordering names; None
/// for an ordering with no Unicode CMap, or when none of them can be read.
pub fn collection_characters(ordering: &str, texts: &Texts) -> Option<Rc<NumMap<f64>>> {
    let names: &[&str] = match ordering {
        "Japan1" => &["UniJIS-UCS2-H", "UniJIS-UTF32-H"],
        "GB1" => &["UniGB-UCS2-H"],
        _ => return None,
    };
    let maps: Vec<Rc<CMap>> = names.iter().filter_map(|n| predefined_cmap(n, texts)).collect();
    if maps.is_empty() {
        return None;
    }
    // the table is built once for the same maps (predefined_cmap gives the same CMap while its text is the same)
    COLLECTED.with(|c| {
        let mut c = c.borrow_mut();
        let same = |held: &Vec<Rc<CMap>>| held.len() == maps.len() && held.iter().zip(maps.iter()).all(|(a, b)| Rc::ptr_eq(a, b));
        if let Some((_, _, table)) = c.iter().find(|(o, held, _)| o == ordering && same(held)) {
            return Some(Rc::clone(table));
        }
        let refs: Vec<&CMap> = maps.iter().map(|m| &**m).collect();
        let table = Rc::new(japan1_unicode(&refs));
        c.retain(|(o, _, _)| o != ordering);
        c.push((ordering.to_string(), maps.clone(), Rc::clone(&table)));
        Some(table)
    })
}
