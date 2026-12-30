//! libparts.ts's readers (../../src/libparts.ts), step for step: guidText, the element references and frames, the library
//! part references, the library part files (readGsm, gsmScript), the packed library's files, folders and headers, and
//! the GDL parameter lists (gdl_params.rs). readLibParts itself is in libparts_read.rs.
//!
//! Names are UTF-16 units, as the TypeScript's strings are, and go out with `text_value`. A key or name that JavaScript
//! lowercases is lowercased here by `lower_units`; a lone surrogate there hands the read to the TypeScript (to_typescript),
//! since Rust's lowercase cannot give JavaScript's for it.

use crate::objects::{byte, chain_layout, guid_at, hex_of, i32 as i32_at, u16, u32, utf16_at, Cursor, Guid, Objects, Utf16, OBJECT_DATA};
use rodeo_format::{js, Value};
use std::collections::{HashMap, HashSet};

pub type R<T> = Result<T, String>;

/// A GUID's 16 bytes from its 32-digit text (the links' keys and the classes' GUIDs), at compile time.
pub const fn guid(text: &str) -> Guid {
    crate::objects::g(text)
}

// ---- classes and links ----------------------------------------------------------------------------------------

pub const CLS_DOOR: &str = "8976f0d8fa9cbe4faeb40a60b8e667ee";
pub const CLS_WINDOW: &str = "a061f1934e4cf74da1004fd0e8c4f1e1";
pub const CLS_SKYLIGHT: &str = "6ef0a954293e304888803cf85eb0ad27";
pub const CLS_SYMB: &str = "c3ceefdbbf1b6748b8b3c4f7c859df61";
pub const CLS_LIGHT: &str = "558b2a3448736a48850b1eb1bed031fc";
pub const CLS_REFERENCE: &str = "3da3fc2b38bde349bf6d52ac8b850b9f";
pub const CLS_PERSISTENT: &str = "be1d4f9e62936f459b2f6abb72028bbc";
pub const CLS_USER_PARAMS: &str = "7d22db11e4dbaf4588b66fddea993f71";
pub const CLS_CURRENT_PARAMS: &str = "cde72b806ce1004bbcc54bdc0d287cc6";
pub const CLS_PROGRAM_PARAMS: &str = "14321661fac7a841bbe6817da0323144";
pub const CLS_HEADER: &str = "3f36a8a2aa0de249a404070b263ff699";
pub const CLS_SYMBOL_HEADER: &str = "5db0c05c1ca1624db29da3897814a203";
pub const CLS_EMBEDDED: &str = "93a4ef5691439649a0561f18c2e4efdf";
pub const CLS_CONTENT: &str = "2cf8aa6f31c18b4fb1d99706144935dd";
pub const CLS_FOLDER: &str = "447de985bf0dc64298c86a15dc4eda93";
pub const CLS_REFERENCE21: &str = "517528e9625eb742a364e6cbbd577440";

/// DatabaseLibraryContainerLibPartContent's class (not in the readLibParts set: its files are large).
pub const CONTENT_CLASS: &str = CLS_CONTENT;

/// The names the problems are counted under (CLASS_NAME in libparts.ts).
pub fn class_name(cls: &str) -> &'static str {
    match cls {
        CLS_DOOR => "Door",
        CLS_WINDOW => "Wind",
        CLS_SKYLIGHT => "VBElem::Skylight",
        CLS_SYMB => "Symb",
        CLS_LIGHT => "Light",
        CLS_REFERENCE => "VBElem::LibPartReference",
        CLS_PERSISTENT => "VBElem::PersistentLibPartID",
        CLS_USER_PARAMS => "VBElem::UserGDLParamList",
        CLS_CURRENT_PARAMS => "VBElem::CurrentGDLParamList",
        CLS_PROGRAM_PARAMS => "VBElem::ProgramGDLParamList",
        CLS_HEADER => "DatabaseLibraryContainerLibPartHeader",
        CLS_SYMBOL_HEADER => "DatabaseLibraryContainerSymbolHeader",
        CLS_EMBEDDED => "LM::EmbeddedLibItem",
        CLS_CONTENT => "DatabaseLibraryContainerLibPartContent",
        CLS_FOLDER => "DatabaseLibraryContainerFolder",
        CLS_REFERENCE21 => "VBElem::LibPartReference (Archicad 21)",
        _ => "",
    }
}

pub const LINK_DOOR_WALL: Guid = guid("02fe6b1f0cd6ae409ac8c3953ce12814");
pub const LINK_WINDOW_WALL: Guid = guid("e67943c5d0af9a4b9887af5baeeccf84");
pub const LINK_SKYLIGHT_ROOF: Guid = guid("57ad135b9577b5429762c3037113fa83");
pub const LINK_OPENING_STORY: Guid = guid("fa4c2e430499ca45a76b1b944ffc4041");
pub const LINK_SKYLIGHT_STORY: Guid = guid("9328e0696afc5043afee158ef7726ebe");
pub const LINK_OBJECT_STORY: Guid = guid("0312b67984ae884da9c620ead705e0bc");
pub const LINK_OPENING_PART: Guid = guid("461c2f67f364f5418a4affdfd86bcbfd");
pub const LINK_OBJECT_PART: Guid = guid("3e459f182eea384eafe9660d1d25afc6");
pub const LINK_MARKER: Guid = guid("f9c22af4fbbebe4789c9595aacc3089d");
pub const LINK_GROUP: Guid = guid("80b955a819fd60458bc17a2b82c4f5aa");
pub const LINK_DATABASE: Guid = guid("0b279bbd4703cf4d92cfd2d872117ba1");
pub const LINK_USER_PARAMS: Guid = guid("a4f0eb76efc23f48a1a828d3adde99a0");
pub const LINK_CURRENT_PARAMS: Guid = guid("588778494a52594789accec113bc37f1");
pub const LINK_PROGRAM_PARAMS: Guid = guid("1c08998a590f7a45854e7200720c14e1");
pub const LINK_HEADER_CONTENT: Guid = guid("efc2d99a176b014e884fdd0e18593724");
pub const LINK_HEADER_FOLDER: Guid = guid("7321ff8ec53d944c8deaca68fe12b2dd");
/// Archicad 21's links (LINK21 in libparts.ts).
pub const LINK21_PART: Guid = guid("fdb0fbe56fd5484c8ca5bba5559f096f");
pub const LINK21_USER_PARAMS: Guid = guid("925001bb235b78418570738020b3662a");
pub const LINK21_CURRENT_PARAMS: Guid = guid("b2c801539c7b8f4d8bdeced10b6623db");

/// References from a Symb to the element that generated it (OWNER_LINKS in libparts.ts).
pub const OWNER_LINKS: &[(Guid, &str)] = &[
    (LINK_MARKER, "opening"),
    (guid("d4f1c2304cec4c439e65ef83c3648eac"), "curtain wall panel"),
    (guid("a5ec7f132c5849419afbbf7d41c705ac"), "curtain wall panel"),
    (guid("ea790f301310b843b81808c210849f4b"), "curtain wall frame"),
    (guid("b438d6f28a589a41a4f0e0d80b902934"), "curtain wall frame"),
    (guid("8c952a6fcc8cf14c875e25cd40b50c41"), "curtain wall"),
    (guid("755c6bb58e2e5649b6db2bcc6f77cde0"), "curtain wall"),
    (guid("d687a74b54d83c4ea1fed9d126721bb7"), "stair part"),
    (guid("382c50615e11ba488491fbccad008f5d"), "stair"),
    (guid("d1d250935c71fa4284e2faa5862a710e"), "stair"),
    (guid("4b92923679225144be33e45556f0b7a3"), "railing panel"),
    (guid("388df0f4a1986342a9d09e8bf80cd91d"), "railing panel"),
    (guid("b4b779ec7025184c98b18142f82bde35"), "rail"),
    (guid("9d1b6a9a10ec164c80a9ee204a5a35ac"), "railing post"),
    (guid("b100982d1d59ab488ecd9c721cf7d68b"), "railing post"),
    (guid("762bb3615c98fe41a29e2d7e4acb7e72"), "rail end"),
    (guid("b3336e2662792448a423a8b5eeea383c"), "railing connection"),
    (guid("9d87050b26672842b0f15d64f44cc2e3"), "railing finish"),
    (guid("08799140ae67de469b7e3dbb4530d8d8"), "section segment"),
    (guid("eb2cb2861038e84b94ee1d81e01a033a"), "section segment"),
    (guid("d610890faccaec4c8cf7b20a99484b5b"), "section segment"),
    (guid("2fa5063e46a91c49b752b2aae53c321e"), "section segment"),
];

/// Archicad's library part subtypes (SUBTYPE), as the text GUIDs read give them.
pub const SUBTYPE_DOOR: &str = "11E85B84-8DD1-491B-A2FE-337454A91545";
pub const SUBTYPE_WINDOW: &str = "4ABD0A6E-634B-4931-B3AA-9BEE01F35CDF";
pub const SUBTYPE_SKYLIGHT: &str = "5921D56A-82F2-4253-BD84-6091E5717DC4";
pub const SUBTYPE_LAMP: &str = "51A838E5-0F40-4F6D-A658-CF2845581749";
pub const SUBTYPE_GENERAL_OBJECT: &str = "F938E33A-329D-4A36-BE3E-85E126820996";

/// The kind of a library part from its subtypes or ancestry (kindOf in libparts.ts): the first of door, window, skylight,
/// lamp, object that a GUID names; None when none does.
pub fn kind_of(guids: &[String]) -> Option<&'static str> {
    let has = |s: &str| guids.iter().any(|g| g == s);
    if has(SUBTYPE_DOOR) {
        Some("door")
    } else if has(SUBTYPE_WINDOW) {
        Some("window")
    } else if has(SUBTYPE_SKYLIGHT) {
        Some("skylight")
    } else if has(SUBTYPE_LAMP) {
        Some("lamp")
    } else if has(SUBTYPE_GENERAL_OBJECT) {
        Some("object")
    } else {
        None
    }
}

// ---- small readers ----------------------------------------------------------------------------------------

/// `d[i] === v` in JavaScript: false past either end (where the value is undefined).
#[inline]
pub fn is(d: &[u8], i: i64, v: u8) -> bool {
    i >= 0 && (i as usize) < d.len() && d[i as usize] == v
}

/// `d[i] !== 0` in JavaScript: true past either end (where the value is undefined).
#[inline]
pub fn ne0(d: &[u8], i: i64) -> bool {
    crate::construction::ne0(d, i)
}

const UPPER: &[u8; 16] = b"0123456789ABCDEF";

/// guidText(d, o): a 16-byte GUID as Windows writes it (u32, u16, u16 little-endian, then 8 bytes), upper case. The
/// first 8 bytes must be there (TypeScript's `d[i].toString` throws past the end); the rest read as 00.
pub fn guid_text(d: &[u8], o: i64) -> R<String> {
    if o < 0 || o + 8 > d.len() as i64 {
        return Err("guidText past the end".to_string());
    }
    let mut s = String::with_capacity(36);
    let rev = |s: &mut String, a: i64, n: i64| {
        for i in (a..a + n).rev() {
            let x = byte(d, i) as usize;
            s.push(UPPER[x >> 4] as char);
            s.push(UPPER[x & 15] as char);
        }
    };
    let h = |s: &mut String, a: i64, n: i64| {
        for i in a..a + n {
            let x = byte(d, i) as usize;
            s.push(UPPER[x >> 4] as char);
            s.push(UPPER[x & 15] as char);
        }
    };
    rev(&mut s, o, 4);
    s.push('-');
    rev(&mut s, o + 4, 2);
    s.push('-');
    rev(&mut s, o + 6, 2);
    s.push('-');
    h(&mut s, o + 8, 2);
    s.push('-');
    h(&mut s, o + 10, 6);
    Ok(s)
}

/// A GUID of a references list as the text the TypeScript keeps (lower case, objects.ts's hex).
pub fn guid_hex(g: &Guid) -> String {
    hex_of(g)
}

/// The text of an optional GUID, or null.
pub fn opt_hex(g: Option<Guid>) -> Value {
    match g {
        Some(g) => Value::Str(guid_hex(&g)),
        None => Value::Null,
    }
}

/// JavaScript's toLowerCase on UTF-16 units (jsx::to_lower: a lone surrogate stays as it is, as in JavaScript).
pub fn lower_units(u: &[u16]) -> Vec<u16> {
    crate::jsx::to_lower(u)
}

/// String.prototype.trim on UTF-16 units.
pub fn trim_units(u: &[u16]) -> Vec<u16> {
    let is_space = |c: &u16| char::from_u32(*c as u32).is_some_and(js::is_space);
    let start = u.iter().position(|c| !is_space(c)).unwrap_or(u.len());
    let end = u.iter().rposition(|c| !is_space(c)).map_or(start, |e| e + 1);
    u[start..end.max(start)].to_vec()
}

/// Whether the units end with ".lcf" (/\.lcf$/i): ASCII letters in any case.
fn ends_with_lcf(u: &[u16]) -> bool {
    let n = u.len();
    n >= 4 && u[n - 4] == b'.' as u16 && [u[n - 3], u[n - 2], u[n - 1]].iter().zip(b"lcf").all(|(c, t)| *c < 128 && (*c as u8).to_ascii_lowercase() == *t)
}

/// Whether the units hold `text` in ASCII letters of any case, from `at` on.
fn ascii_ci_at(u: &[u16], at: usize, text: &str) -> bool {
    u.len() >= at + text.len() && u[at..].iter().zip(text.bytes()).all(|(c, t)| *c < 128 && (*c as u8).to_ascii_lowercase() == t.to_ascii_lowercase())
}

// ---- element links ---------------------------------------------------------------------------------------

/// One entry of a payload's references: its tag (0x11 or 0x12 for one, 0x01 or 0x02 for a list), its reference type and
/// its GUIDs.
#[derive(Clone)]
pub struct LinkEntry {
    pub tag: u32,
    pub key: Guid,
    pub refs: Vec<Guid>,
}

/// The references at the end of a payload and where their u32 length is.
#[derive(Clone)]
pub struct Links {
    pub at: i64,
    pub entries: Vec<LinkEntry>,
}

fn parse_links(d: &[u8], mut p: i64) -> Option<Vec<LinkEntry>> {
    let len = d.len() as i64;
    let mut out = Vec::new();
    while p < len {
        let tag = byte(d, p);
        if tag == 0 {
            return if p + 1 == len { Some(out) } else { None };
        }
        if p + 17 > len {
            return None;
        }
        let key = guid_at(d, p + 1);
        if tag == 0x11 || tag == 0x12 {
            if p + 33 > len {
                return None;
            }
            out.push(LinkEntry { tag, key, refs: vec![guid_at(d, p + 17)] });
            p += 33;
        } else if tag == 0x01 || tag == 0x02 {
            if p + 21 > len {
                return None;
            }
            let n = u32(d, p + 17) as i64;
            if p + 21 + 16 * n > len {
                return None;
            }
            let refs = (0..n).map(|i| guid_at(d, p + 21 + 16 * i)).collect();
            out.push(LinkEntry { tag, key, refs });
            p += 21 + 16 * n;
        } else {
            return None;
        }
    }
    None
}

/// The references at the end of a payload, found from the end (linksOf).
pub fn links_of(d: &[u8]) -> Option<Links> {
    let len = d.len() as i64;
    let mut p = len - 7;
    while p >= OBJECT_DATA {
        if byte(d, p + 4) == 1 && byte(d, p + 5) == 0 && u32(d, p) as i64 + p + 4 == len {
            if let Some(entries) = parse_links(d, p + 6) {
                return Some(Links { at: p, entries });
            }
        }
        p -= 1;
    }
    None
}

/// The first GUID of the first entry with a reference type (one(links, key)).
pub fn one(l: &Links, key: Guid) -> Option<Guid> {
    l.entries.iter().find(|e| e.key == key && !e.refs.is_empty()).map(|e| e.refs[0])
}

/// The common frame of an element payload (frameOf in libparts.ts).
#[derive(Clone)]
pub struct Frame {
    /// the attribute index of the layer (an i32 from 25 to 29, a u16 in 21)
    pub layer: i64,
    pub version: u32,
    pub f: i64,
    pub s: i64,
    pub block_end: i64,
    pub links: Links,
    /// an Archicad 22 element read by frame_21's layout (see layout_22_of)
    pub is22: bool,
    /// an Archicad 22 Symb's ID (see layout_22_of)
    pub id22: Option<Vec<u16>>,
}

/// frameOf: the element's frame from the class version chain (Archicad 25 to 29).
pub fn frame_of(d: &[u8]) -> R<Frame> {
    let len = d.len() as i64;
    let mut p = OBJECT_DATA;
    let mut i = 0;
    loop {
        if i >= 8 || p + 2 > len {
            return Err("no class version chain".to_string());
        }
        let hi = byte(d, p + 1);
        p += 2;
        if hi == 1 {
            break;
        }
        if hi != 0 {
            return Err("no class version chain".to_string());
        }
        i += 1;
    }
    let block_end = p + 4 + u32(d, p) as i64;
    if block_end > len {
        return Err("element block runs past the object".to_string());
    }
    let mut c = Cursor::new(d, (p + 4) as usize);
    if c.u16()? != 1 || c.u16()? != 1 {
        return Err("no element header".to_string());
    }
    let v = c.u16()?;
    let version: u32;
    if v == 9 {
        let w = c.u16()?;
        if w != 0x82 && w != 0x83 {
            return Err("unknown element header".to_string());
        }
        version = chain_layout(d, c.at as i64 + 4, block_end);
    } else if v == 7 {
        if c.u16()? != 4 || c.u16()? != 0x82 {
            return Err("unknown element header".to_string());
        }
        version = 25;
    } else {
        return Err("unknown element header".to_string());
    }
    c.skip(4)?;
    if guid_at(d, c.at as i64) != guid_at(d, 0) {
        return Err("no class GUID in the element header".to_string());
    }
    c.skip(16)?;
    let n = c.u16()? as i64;
    c.skip(2 * n as usize)?;
    let e = c.at as i64;
    let mut f = if version == 29 {
        e + 0x62 + 4 * n
    } else if version == 28 {
        e + 4 + u32(d, e) as i64
    } else {
        e
    };
    if !is(d, f + 1, 1) || !is(d, f + 2, 0) {
        let mut found = None;
        let mut k = e;
        while k < e + 0x100 && k + 3 < block_end {
            if is(d, k + 1, 1) && is(d, k + 2, 0) {
                found = Some(k);
                break;
            }
            k += 1;
        }
        f = found.ok_or("no element data")?;
    }
    let links = links_of(d).ok_or("no references")?;
    if links.at < block_end {
        return Err("no references".to_string());
    }
    Ok(Frame { layer: i32_at(d, f + 3) as i64, version, f, s: if version == 25 { 10 } else { 0 }, block_end, links, is22: false, id22: None })
}

/// idSpan21: the element's first UTF-16 string of two or more characters, when it ends in its first section.
fn id_span_21(d: &[u8]) -> Option<Utf16> {
    let end = 39 + u32(d, 35) as i64;
    let mut p = OBJECT_DATA;
    while p < end {
        if let Some(s) = utf16_at(d, p) {
            if s.text.len() >= 2 && s.end <= end {
                return Some(s);
            }
        }
        p += 1;
    }
    None
}

/// frame21: the frame of an Archicad 21 element (a Symb, or a door); None when the bytes are not that layout.
fn frame_21(d: &[u8], symb: bool) -> Option<Frame> {
    let len = d.len() as i64;
    let first = 39 + u32(d, 35) as i64;
    if first > len || first < 100 {
        return None;
    }
    let at = if symb { 43 } else { 45 };
    if !is(d, at, 4) || !is(d, at + 1, 1) {
        return None;
    }
    let links = links_of(d)?;
    if links.at < first {
        return None;
    }
    let id = id_span_21(d);
    if let Some(id) = &id {
        if id.end > first {
            return None;
        }
    }
    // an Archicad 22 Symb with a string of two or more characters near its chain end takes Archicad 21's field base from
    // it; the others from their length (frameOf in libparts.ts, inWindow)
    let l22 = layout_22_of(d);
    let in_window = match (&l22, &id) {
        (Some(l), Some(i)) => i.end - 16 >= l.e + 11 && i.end - 16 <= l.e + 40,
        _ => false,
    };
    let q = match (&l22, symb) {
        (Some(l), true) => {
            if in_window {
                id.as_ref().map(|i| i.end - 16).unwrap_or(l.q)
            } else {
                l.q
            }
        }
        _ => match &id {
            Some(id) => id.end - 16,
            None => {
                if symb {
                    89
                } else {
                    93
                }
            }
        },
    };
    let block_end = if symb { first } else { first - 116 };
    let layer = match &l22 {
        Some(l) => l.layer,
        None => u16(d, if symb { 61 } else { 62 }) as i64,
    };
    let id22 = l22.as_ref().map(|l| if in_window { id.as_ref().map(|i| i.text.clone()).unwrap_or_default() } else { l.id.clone() });
    Some(Frame { layer, version: 21, f: q, s: 0, block_end, links, is22: l22.is_some(), id22 })
}

/// An Archicad 22 element's layout from its class chain's end e (layoutOf22 in libparts.ts): the layer is the u16 at e + 1,
/// a Symb's ID is a u32 length and that many UTF-16 characters at e + 25 (+29), and its field base is e + 13 + 2n.
pub struct Layout22 {
    pub layer: i64,
    pub e: i64,
    pub id: Vec<u16>,
    pub q: i64,
}

/// layout22Of: null unless the element's class chain is 22's (base byte 0x81) and its ID fits.
pub fn layout_22_of(d: &[u8]) -> Option<Layout22> {
    let len = d.len() as i64;
    let mut at: i64 = 39;
    while at <= 120 && at + 18 <= len {
        if (0..16).all(|i| d[(at + i) as usize] == d[i as usize]) {
            if chain_layout(d, at, len) != 22 {
                return None;
            }
            let e = at + 18 + 2 * u16(d, at + 16) as i64;
            if e + 29 > len {
                return None;
            }
            let n = u32(d, e + 25) as i64;
            if n > 64 || e + 29 + 2 * n > len {
                return None;
            }
            let id: Vec<u16> = (0..n).map(|i| u16(d, e + 29 + 2 * i) as u16).collect();
            return Some(Layout22 { layer: u16(d, e + 1) as i64, e, id, q: e + 13 + 2 * n });
        }
        at += 1;
    }
    None
}

/// frameFor: Archicad 25 to 29's frame, or Archicad 21's when those don't read it.
pub fn frame_for(d: &[u8], symb: bool) -> R<Frame> {
    match frame_of(d) {
        Ok(f) => Ok(f),
        Err(e) => frame_21(d, symb).ok_or(e),
    }
}

/// idAt: the ID string at `o`, which must end 9 bytes before the block does.
pub fn id_at(d: &[u8], o: i64, block_end: i64) -> R<Vec<u16>> {
    match utf16_at(d, o) {
        Some(id) if id.end + 9 == block_end => Ok(id.text),
        _ => Err("no ID where expected".to_string()),
    }
}

/// idOf21: the Archicad 21 element's ID, "" when none.
pub fn id_of_21(d: &[u8]) -> Vec<u16> {
    id_span_21(d).map(|s| s.text).unwrap_or_default()
}

/// finite(...): every number is finite, else an error.
pub fn finite(v: &[f64]) -> R<()> {
    if v.iter().all(|x| x.is_finite()) {
        Ok(())
    } else {
        Err("a number is not finite".to_string())
    }
}

// ---- library part references --------------------------------------------------------------------------------

/// What a VBElem::LibPartReference holds (readLibPartReference's, plus its links).
pub struct LibPartReference {
    pub file_name: Vec<u16>,
    pub name: Vec<u16>,
    pub main: String,
    pub revision: String,
    pub subtype: String,
    pub library: Vec<u16>,
    pub links: Links,
}

/// referenceOf: a VBElem::LibPartReference of Archicad 25 to 29.
pub fn reference_of(d: &[u8]) -> R<LibPartReference> {
    let mut c = Cursor::new(d, OBJECT_DATA as usize);
    if c.u16()? != 1 {
        return Err("not a library part reference".to_string());
    }
    c.skip(10)?;
    // the last u16 of those 10 bytes is 2 from Archicad 24 on and 1 in 23, whose reference has no name string: the name
    // is the file name without ".gsm" (as in 24 and 26 for all 257 references of a 23 and a 26 file)
    let named = u16(d, OBJECT_DATA + 10) != 1;
    let main = c.at as i64;
    c.skip(32)?;
    let file_name = c.utf16()?;
    let name = if named {
        c.utf16()?
    } else {
        let units = &file_name;
        let gsm: Vec<u16> = ".gsm".encode_utf16().collect();
        let cut = units.len().checked_sub(gsm.len()).filter(|&i| {
            units[i..].iter().zip(gsm.iter()).all(|(&a, &b)| a == b || (a < 128 && (a as u8).to_ascii_lowercase() as u16 == b))
        });
        match cut {
            Some(i) => units[..i].to_vec(),
            None => units.clone(),
        }
    };
    let subtype = c.at as i64;
    c.skip(32)?;
    let library = c.utf16()?;
    let links = links_of(d).ok_or("no references")?;
    if links.at < c.at as i64 {
        return Err("no references".to_string());
    }
    Ok(LibPartReference {
        file_name,
        name,
        main: guid_text(d, main)?,
        revision: guid_text(d, main + 16)?,
        subtype: guid_text(d, subtype)?,
        library,
        links,
    })
}

/// referenceOf21: an Archicad 21 reference: its file name and its library, the first two strings of the object.
pub fn reference_of_21(d: &[u8]) -> R<LibPartReference> {
    let mut strings: Vec<Vec<u16>> = Vec::new();
    let mut p = OBJECT_DATA;
    while p < d.len() as i64 && strings.len() < 2 {
        if let Some(s) = utf16_at(d, p) {
            if s.text.len() >= 3 {
                let end = s.end;
                strings.push(s.text);
                p = end - 1;
            }
        }
        p += 1;
    }
    let links = links_of(d);
    let links = match (strings.len() < 2, links) {
        (false, Some(l)) => l,
        _ => return Err("not a library part reference (Archicad 21)".to_string()),
    };
    let file_name = strings[0].clone();
    let name = if ends_with_gsm(&file_name) { file_name[..file_name.len() - 4].to_vec() } else { file_name.clone() };
    Ok(LibPartReference { file_name, name, main: String::new(), revision: String::new(), subtype: String::new(), library: strings[1].clone(), links })
}

/// /\.gsm$/i on units.
fn ends_with_gsm(u: &[u16]) -> bool {
    let n = u.len();
    n >= 4 && u[n - 4] == b'.' as u16 && ascii_ci_at(u, n - 3, "gsm")
}

// ---- library part files ---------------------------------------------------------------------------------------

#[derive(Clone)]
pub struct GsmSection {
    pub name: String,
    pub offset: i64,
    pub length: i64,
}

#[derive(Clone)]
pub struct GsmFile {
    pub version: u32,
    pub signature: String,
    pub main: String,
    pub revision: String,
    pub sections: Vec<GsmSection>,
    pub ancestry: Vec<String>,
}

/// readGsm: a library part file (.gsm) laid out from its start; None when it isn't one.
pub fn read_gsm(file: &[u8]) -> Option<GsmFile> {
    let len = file.len() as i64;
    if len < 0x80 {
        return None;
    }
    let magic = (file[0], file[1]);
    if magic != (b'W', b'W') && magic != (b'm', b'm') {
        return None;
    }
    if &file[0x30..0x34] != b"DAEH" {
        return None;
    }
    let count = u32(file, 0x24) as i64;
    let dir = u32(file, 0x34) as i64;
    if dir + 16 * count > len {
        return None;
    }
    let mut sections = Vec::new();
    for i in 0..count {
        let q = dir + 16 * i;
        let offset = u32(file, q + 4) as i64;
        let length = u32(file, q + 8) as i64;
        if offset + length > len {
            return None;
        }
        let name: String = (q..q + 4).rev().map(|j| file[j as usize] as char).collect();
        sections.push(GsmSection { name, offset, length });
    }
    let mut ancestry = Vec::new();
    if let Some(ancs) = sections.iter().find(|s| s.name == "ANCS") {
        if ancs.length >= 0x30 {
            let n = u32(file, ancs.offset + 0x14) as i64;
            if 0x30 + 32 * n <= ancs.length {
                for i in 0..n {
                    ancestry.push(guid_text(file, ancs.offset + 0x30 + 32 * i).ok()?);
                }
            }
        }
    }
    Some(GsmFile {
        version: u16(file, 2),
        signature: file[0x28..0x2c].iter().map(|&b| b as char).collect(),
        main: guid_text(file, 0x48).ok()?,
        revision: guid_text(file, 0x58).ok()?,
        sections,
        ancestry,
    })
}

/// gsmScript: a script section's text (UTF-8, a byte order mark dropped); None when the part has none.
pub fn gsm_script(file: &[u8], gsm: &GsmFile, name: &str) -> Option<String> {
    let s = gsm.sections.iter().find(|x| x.name == name)?;
    if s.length < 16 {
        return None;
    }
    let mut from = s.offset + 16;
    if is(file, from, 0xef) && is(file, from + 1, 0xbb) && is(file, from + 2, 0xbf) {
        from += 3;
    }
    let len = file.len() as i64;
    let end = s.offset + s.length;
    // subarray(from, end): both ends clamped to the file, and empty when the end is before the start
    let (a, b) = (from.clamp(0, len), end.clamp(0, len));
    let bytes: &[u8] = if b < a { &[] } else { &file[a as usize..b as usize] };
    let text = js::decode_utf8(bytes);
    // the lines end with a line feed; those of a script written on an old Mac, which has none, with a carriage return
    Some(if text.contains('\n') { text } else { text.replace('\r', "\n") })
}

/// gsmLocked: whether the part's author locked its scripts with a password, which leaves them unreadable to every program but
/// Archicad: the lowest bit of the u16 at 0x0e of each script section's header.
pub fn gsm_locked(file: &[u8], gsm: &GsmFile) -> bool {
    gsm.sections.iter().any(|s| matches!(s.name.as_str(), "1DSC" | "2DSC" | "3DSC") && s.length >= 16 && file.get(s.offset as usize + 14).is_some_and(|b| b & 1 == 1))
}

/// A file of the packed library, or of the embedded library (readLibraryFiles' LibraryFile).
pub struct LibFile<'a> {
    pub guid: Guid,
    pub file_name: Vec<u16>,
    /// the MIME type (the file's own text for a packed file, mimeOf's for an embedded one)
    pub mime: Vec<u16>,
    pub bytes: &'a [u8],
    pub gsm: Option<GsmFile>,
    pub library: Option<Vec<u16>>,
    /// the compact GSM bytes made when the file was streamed (stream_content); None when it is read from `bytes`
    pub owned_gsm: Option<Vec<u8>>,
}

/// A packed-library file the gather did not keep as an object: its content was read as it was gathered (`stream_content`), so
/// the gathered class is not held in memory. What read_library_files and packed_library take from its object, made at once.
#[derive(Clone)]
pub struct StreamedContent {
    pub guid: Guid,
    /// the number of kept (classed) content objects gathered before it: its place among them (read_library_files' order)
    pub after: usize,
    pub file_name: Vec<u16>,
    pub mime: Vec<u16>,
    pub gsm: Option<GsmFile>,
    pub owned_gsm: Option<Vec<u8>>,
    /// the file's bytes, kept for an image (the pictures are read from them); None otherwise
    pub bytes: Option<Vec<u8>>,
}

/// The streamed form of a content object's payload `d`, or None when it must be kept as an object: when its links can be read by
/// the readers that scan every object would see a different scan (see below), or when its file does not read (the problem is counted
/// from the object then).
pub fn stream_content(d: &[u8], guid: Guid, after: usize) -> Option<StreamedContent> {
    // the two readers that scan every object take an object's links only when it has an element or building-material link (tag
    // 0x11 to one item, classifications) or the storey of a referee (one(links, LINK_OBJECT_STORY), the library read): a file with
    // either is kept, so those scans see it as they did
    let classed = crate::classifications::links_of(d).iter().any(|l| {
        l.tag == 0x11 && (l.typ == crate::classifications::LINK_ELEMENT || l.typ == crate::classifications::LINK_BUILDING_MATERIAL)
    });
    if classed || links_of(d).map_or(false, |l| one(&l, LINK_OBJECT_STORY).is_some()) {
        return None;
    }
    let (file_name, mime, bytes) = read_content_bytes(d).ok()?;
    let gsm = read_gsm(bytes);
    let owned_gsm = gsm.as_ref().map(|g| compact_gsm(bytes, g));
    let is_image = String::from_utf16(&mime).map_or(false, |m| m.starts_with("image/"));
    let kept = if is_image { Some(bytes.to_vec()) } else { None };
    Some(StreamedContent { guid, after, file_name, mime, gsm, owned_gsm, bytes: kept })
}

/// readContent: a DatabaseLibraryContainerLibPartContent object's file name, MIME type text and bytes.
fn read_content_bytes(d: &[u8]) -> R<(Vec<u16>, Vec<u16>, &[u8])> {
    let mut c = Cursor::new(d, OBJECT_DATA as usize);
    if c.u16()? != 1 {
        return Err("not a library file".to_string());
    }
    c.skip(3)?;
    let file_name = c.utf16()?;
    let mime = c.utf16()?;
    c.skip(4 + 4 + 16 + 4)?;
    let size = c.u32()? as usize;
    if c.at + size > d.len() {
        return Err("library file runs past the object".to_string());
    }
    Ok((file_name, mime, &d[c.at..c.at + size]))
}

/// mimeOf: an embedded file's type, from its first bytes, else from its name.
pub fn mime_of(name: &[u16], b: &[u8]) -> &'static str {
    if is(b, 0, 0xff) && is(b, 1, 0xd8) {
        return "image/jpeg";
    }
    if is(b, 0, 0x89) && is(b, 1, 0x50) && is(b, 2, 0x4e) && is(b, 3, 0x47) {
        return "image/png";
    }
    if (is(b, 0, 0x49) && is(b, 1, 0x49) && is(b, 2, 0x2a)) || (is(b, 0, 0x4d) && is(b, 1, 0x4d) && is(b, 3, 0x2a)) {
        return "image/tiff";
    }
    if is(b, 0, 0x47) && is(b, 1, 0x49) && is(b, 2, 0x46) {
        return "image/gif";
    }
    if is(b, 0, 0x42) && is(b, 1, 0x4d) {
        return "image/bmp";
    }
    // /\.([a-z0-9]+)$/ on the lower-cased name: the extension after its last dot, all lower-case letters and digits
    let lower = crate::jsx::lower_str(&String::from_utf16_lossy(name));
    let ext = lower.rfind('.').map(|i| &lower[i + 1..]).filter(|e| !e.is_empty() && e.bytes().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit()));
    match ext {
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("png") => "image/png",
        Some("tif") | Some("tiff") => "image/tiff",
        _ => "application/octet-stream",
    }
}

/// readEmbedded: an LM::EmbeddedLibItem's path (folder names, the item's own name last) and its file (None for a folder).
pub fn read_embedded(d: &[u8]) -> R<(Vec<Vec<u16>>, Option<&[u8]>)> {
    let mut c = Cursor::new(d, OBJECT_DATA as usize);
    if c.u16()? != 3 {
        return Err("not an embedded library item".to_string());
    }
    c.skip(2 + 2 + 4 + 4 + 4)?;
    if c.u16()? != 0x0101 {
        return Err("not an embedded library item".to_string());
    }
    c.skip(4)?;
    if c.u16()? != 0x0201 {
        return Err("not an embedded library item".to_string());
    }
    c.skip(4)?;
    let depth = c.u32()?;
    if !(1..=64).contains(&depth) {
        return Err("not an embedded library item".to_string());
    }
    let mut path = Vec::new();
    for _ in 0..depth {
        if c.u16()? != 0x0102 {
            return Err("not an embedded library item".to_string());
        }
        c.skip(4)?;
        path.push(c.utf16()?);
    }
    c.skip(4)?;
    if c.u32()? == 0 {
        return Ok((path, None));
    }
    c.skip(1 + 4)?;
    let size = c.u32()? as usize;
    if c.at + size > d.len() {
        return Err("embedded file runs past the object".to_string());
    }
    Ok((path, Some(&d[c.at..c.at + size])))
}

// ---- folders, headers and the packed library's files --------------------------------------------------------

/// A folder of the packed library (DatabaseLibraryContainerFolder): its name and the folder it is in.
#[derive(Clone)]
pub struct LibraryFolder {
    pub name: Vec<u16>,
    pub parent: Option<Guid>,
}

/// The folders by GUID, in Map order (a repeated GUID keeps its first place and takes the last value).
pub struct Folders {
    pub list: Vec<(Guid, LibraryFolder)>,
    pub index: HashMap<Guid, usize>,
}

impl Folders {
    pub fn get(&self, g: &Guid) -> Option<&LibraryFolder> {
        self.index.get(g).map(|&i| &self.list[i].1)
    }
}

fn folder_of(d: &[u8]) -> R<Option<(Vec<u16>, Option<Guid>)>> {
    let mut c = Cursor::new(d, OBJECT_DATA as usize);
    if c.u16()? != 1 || c.u16()? != 1 || c.u16()? != 3 || c.u8()? != 0 {
        return Ok(None);
    }
    let name = c.utf16()?;
    let parent = links_of(d).and_then(|l| l.entries.iter().find(|e| e.key == LINK_HEADER_FOLDER && e.tag == 0x12).map(|e| e.refs[0]));
    Ok(Some((name, parent)))
}

/// readLibraryFolders: the packed library's folders from their objects. A folder that doesn't read is left out.
pub fn read_library_folders(objects: &Objects) -> Folders {
    let mut out = Folders { list: Vec::new(), index: HashMap::new() };
    for o in objects.get(CLS_FOLDER) {
        if let Ok(Some((name, parent))) = folder_of(o.data) {
            let f = LibraryFolder { name, parent };
            match out.index.get(&o.guid) {
                Some(&i) => out.list[i].1 = f,
                None => {
                    out.index.insert(o.guid, out.list.len());
                    out.list.push((o.guid, f));
                }
            }
        }
    }
    out
}

/// libraryOf: the packed library a file in `folder` belongs to: the folder names from the root down to the first .lcf
/// (or the top folder's name), joined by " / ". None when the folder isn't known.
pub fn library_of(folder: Option<Guid>, folders: &Folders) -> Option<Vec<u16>> {
    let mut path: Vec<Vec<u16>> = Vec::new();
    let mut seen: HashSet<Guid> = HashSet::new();
    let mut f = folder;
    while let Some(id) = f {
        let Some(fold) = folders.get(&id) else { break };
        if seen.contains(&id) {
            break;
        }
        seen.insert(id);
        let name = trim_units(&fold.name);
        if !name.is_empty() {
            path.insert(0, name);
        }
        f = fold.parent;
    }
    if path.is_empty() {
        return None;
    }
    let lcf = path.iter().position(|n| ends_with_lcf(n));
    let take = match lcf {
        Some(i) => i + 1,
        None => 1,
    };
    let mut out: Vec<u16> = Vec::new();
    for (i, n) in path[..take].iter().enumerate() {
        if i > 0 {
            out.extend(" / ".encode_utf16());
        }
        out.extend_from_slice(n);
    }
    Some(out)
}

/// A file of the packed library as its header lists it.
pub struct LibraryHeader {
    pub header: Guid,
    pub file_name: Vec<u16>,
    pub gdl: bool,
    pub content: Option<Guid>,
    pub folder: Option<Guid>,
}

fn header_of(d: &[u8], gdl: bool) -> R<LibraryHeader> {
    let mut c = Cursor::new(d, OBJECT_DATA as usize);
    if c.u16()? != 1 || c.u16()? != 1 {
        return Err("not a library file header".to_string());
    }
    if gdl && c.u16()? != 1 {
        return Err("not a library file header".to_string());
    }
    if c.u16()? != 3 || c.u8()? != 0 {
        return Err("not a library file header".to_string());
    }
    let file_name = c.utf16()?;
    let links = links_of(d).ok_or("no references")?;
    if links.at < c.at as i64 {
        return Err("no references".to_string());
    }
    Ok(LibraryHeader { header: [0; 16], file_name, gdl, content: one(&links, LINK_HEADER_CONTENT), folder: one(&links, LINK_HEADER_FOLDER) })
}

/// readLibraryHeaders: the packed library's file list, from its headers (the GDL ones first, then the others).
pub fn read_library_headers(objects: &Objects) -> (Vec<LibraryHeader>, Vec<(&'static str, u64)>) {
    let mut headers = Vec::new();
    let mut problems: Vec<(&'static str, u64)> = Vec::new();
    for (cls, gdl) in [(CLS_SYMBOL_HEADER, true), (CLS_HEADER, false)] {
        for o in objects.get(cls) {
            match header_of(o.data, gdl) {
                Ok(mut h) => {
                    h.header = o.guid;
                    headers.push(h);
                }
                Err(_) => add_problem(&mut problems, class_name(cls)),
            }
        }
    }
    (headers, problems)
}

/// Counts one problem under `name`, in the order the names first come.
pub fn add_problem(problems: &mut Vec<(&'static str, u64)>, name: &'static str) {
    add_problems(problems, name, 1);
}

pub fn add_problems(problems: &mut Vec<(&'static str, u64)>, name: &'static str, n: u64) {
    match problems.iter_mut().find(|(k, _)| *k == name) {
        Some(e) => e.1 += n,
        None => problems.push((name, n)),
    }
}

/// readLibraryFiles: the packed library's files (DatabaseLibraryContainerLibPartContent objects), then the embedded library's
/// (the project's own library parts, and its images), with their problems.
pub fn read_library_files<'a>(objects: &Objects<'a>) -> (Vec<LibFile<'a>>, Vec<(&'static str, u64)>) {
    let mut files: Vec<LibFile<'a>> = Vec::new();
    let mut problems: Vec<(&'static str, u64)> = Vec::new();
    let folders = read_library_folders(objects);
    let mut library_of_content: HashMap<Guid, Vec<u16>> = HashMap::new();
    let (headers, _) = read_library_headers(objects);
    for h in &headers {
        let lib = match h.content {
            Some(_) => library_of(h.folder, &folders),
            None => None,
        };
        if let (Some(c), Some(lib)) = (h.content, lib) {
            library_of_content.insert(c, lib);
        }
    }
    // the kept content objects, and the streamed ones in the places they were gathered at (among the kept)
    let streamed = objects.streamed();
    let mut next = 0;
    let push_streamed = |files: &mut Vec<LibFile<'a>>, f: &'a StreamedContent| {
        files.push(LibFile {
            guid: f.guid,
            file_name: f.file_name.clone(),
            mime: f.mime.clone(),
            bytes: f.bytes.as_deref().unwrap_or(&[]),
            gsm: f.gsm.clone(),
            library: library_of_content.get(&f.guid).cloned(),
            owned_gsm: f.owned_gsm.clone(),
        })
    };
    for (i, o) in objects.get(CONTENT_CLASS).iter().enumerate() {
        while next < streamed.len() && streamed[next].after <= i {
            push_streamed(&mut files, &streamed[next]);
            next += 1;
        }
        match read_content_bytes(o.data) {
            Ok((file_name, mime, bytes)) => {
                files.push(LibFile { guid: o.guid, file_name, mime, bytes, gsm: read_gsm(bytes), library: library_of_content.get(&o.guid).cloned(), owned_gsm: None });

            }
            Err(_) => add_problem(&mut problems, class_name(CLS_CONTENT)),
        }
    }
    for f in &streamed[next..] {
        push_streamed(&mut files, f);
    }
    for o in objects.get(CLS_EMBEDDED) {
        match read_embedded(o.data) {
            Ok((path, Some(bytes))) => {
                let gsm = read_gsm(bytes);
                let file_name = path.last().cloned().unwrap_or_default();
                let mime = if gsm.is_some() { "model/vnd.gs-gdl" } else { mime_of(&file_name, bytes) }.encode_utf16().collect();
                files.push(LibFile { guid: o.guid, file_name, mime, bytes, gsm, library: None, owned_gsm: None });
            }
            Ok((_, None)) => {}
            Err(_) => add_problem(&mut problems, class_name(CLS_EMBEDDED)),
        }
    }
    (files, problems)
}

/// The GSM sections the readers after the library read take from a library part: ANCS (the ancestry read_gsm reads), PARD (the
/// parameters), the 1DSC, 2DSC and 3DSC scripts (gsm_script) and 3DBN (the binary 3D model BINARY draws). No other section is read after the library read.
const KEPT_SECTIONS: [&str; 6] = ["ANCS", "PARD", "1DSC", "2DSC", "3DSC", "3DBN"];

/// A library file as the readers after the library read take it (see `owned_library`): its GUID, name and library, and for a
/// library part its GSM file compacted (`compact_gsm`). Owned, so the gathered class it was read from can be freed.
pub struct OwnedLibFile {
    pub guid: Guid,
    pub file_name: Vec<u16>,
    pub library: Option<Vec<u16>>,
    /// the compact GSM bytes of a library part (None for a file that is not one)
    pub gsm: Option<Vec<u8>>,
}

/// A GSM file of only the sections the readers after the library read take (KEPT_SECTIONS): the file's first 0x80 bytes (the
/// magic, version, signature, the main and revision GUIDs), a directory of the kept sections in the file's order, then their
/// bytes. Each section's bytes and directory entry are the file's own (only the offset moves), so read_gsm, read_pard and
/// gsm_script give the same values for those sections as for the whole file.
pub fn compact_gsm(file: &[u8], gsm: &GsmFile) -> Vec<u8> {
    let dir = u32(file, 0x34) as i64;
    // the directory index of each section: read_gsm reads the directory in order, one section per entry
    let kept: Vec<(usize, &GsmSection)> = gsm.sections.iter().enumerate().filter(|(_, s)| KEPT_SECTIONS.contains(&s.name.as_str())).collect();
    let data_at = 0x80 + 16 * kept.len();
    let mut out: Vec<u8> = Vec::with_capacity(data_at + kept.iter().map(|(_, s)| s.length as usize).sum::<usize>());
    out.extend_from_slice(&file[..0x80]);
    out[0x24..0x28].copy_from_slice(&(kept.len() as u32).to_le_bytes());
    out[0x34..0x38].copy_from_slice(&0x80u32.to_le_bytes());
    let mut offset = data_at;
    for (i, s) in &kept {
        let q = (dir + 16 * *i as i64) as usize;
        let mut entry = file[q..q + 16].to_vec();
        entry[4..8].copy_from_slice(&(offset as u32).to_le_bytes());
        out.extend_from_slice(&entry);
        offset += s.length as usize;
    }
    for (_, s) in &kept {
        let (a, b) = (s.offset as usize, (s.offset + s.length) as usize);
        out.extend_from_slice(&file[a..b]);
    }
    out
}

/// A library file as the library read takes it (read_lib_parts' links): its GUID and its GSM file, without its bytes.
pub struct LinkFile {
    pub guid: Guid,
    pub gsm: Option<GsmFile>,
}

/// The packed library's files for the library read (read_lib_parts_with): the files' links and the problems their read counted.
pub struct LibLinks {
    pub files: Vec<LinkFile>,
    pub problems: Vec<(&'static str, u64)>,
}

/// The packed library, read once: the links the library read takes, and the owned library the readers after the library read
/// take (`owned`: None when the file has no library content, as readArchicad's `library` is then absent).
pub struct PackedLibrary {
    pub links: LibLinks,
    pub owned: Option<Vec<OwnedLibFile>>,
}

/// read_library_files, as the library read's links (no bytes kept).
pub fn library_links(objects: &Objects) -> LibLinks {
    let (files, problems) = read_library_files(objects);
    LibLinks { files: files.into_iter().map(|f| LinkFile { guid: f.guid, gsm: f.gsm }).collect(), problems }
}

/// The packed library, read once (see PackedLibrary). The owned files' bytes are copies of the kept sections only, so the
/// gathered class they were read from can be freed once this is made.
pub fn packed_library(objects: &Objects) -> PackedLibrary {
    let (files, problems) = read_library_files(objects);
    let has_content = !objects.get(CONTENT_CLASS).is_empty() || !objects.streamed().is_empty();
    let mut owned: Vec<OwnedLibFile> = Vec::new();
    let mut links: Vec<LinkFile> = Vec::with_capacity(files.len());
    for f in files {
        let LibFile { guid, file_name, bytes, gsm, library, owned_gsm, .. } = f;
        if has_content {
            let owned_gsm = match owned_gsm {
                Some(compact) => Some(compact),
                None => gsm.as_ref().map(|g| compact_gsm(bytes, g)),
            };
            owned.push(OwnedLibFile { guid, file_name, library, gsm: owned_gsm });
        }
        links.push(LinkFile { guid, gsm });
    }
    PackedLibrary { links: LibLinks { files: links, problems }, owned: if has_content { Some(owned) } else { None } }
}

/// The owned library alone (see packed_library).
pub fn owned_library(objects: &Objects) -> Option<Vec<OwnedLibFile>> {
    packed_library(objects).owned
}

